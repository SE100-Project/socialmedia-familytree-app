import { BadRequestException, Injectable } from '@nestjs/common';
import { MemberStatus, Prisma } from '@prisma/client';
import type { Gender } from '@prisma/client';
import type { TreeAncestorChecker } from '../genealogy/tree-ancestor.port';
import { PrismaService } from '../prisma/prisma.service';
import type { TreeMemberNode } from './tree.types';

/** Độ sâu mặc định khi caller không truyền `maxDepth` (đủ cho ~10 đời). */
export const DEFAULT_TREE_DEPTH = 10;

/** Trần độ sâu: luôn có giới hạn, tránh truy vấn bùng nổ nếu caller truyền số lớn. */
export const MAX_TREE_DEPTH = 100;

/** Tên hiển thị thay thế cho hồ sơ đã xoá mềm (`status = REMOVED`) theo BR-13. */
export const ANONYMOUS_MEMBER_NAME = 'Khuyết danh';

/**
 * Chốt an toàn cho `isAncestor` — phòng trường hợp mảng `path` bị vô hiệu bởi
 * sửa đổi truy vấn sau này. Với dữ liệu hợp lệ, `path` đã đủ để dừng đệ quy.
 */
const ANCESTOR_SAFETY_DEPTH = 1000;

interface TreeRow {
  id: string;
  fullName: string;
  gender: string;
  status: string;
  generation: number | null;
  clanId: string;
  branchId: string | null;
  depth: number;
}

/**
 * Truy vấn cây gia phả bằng PostgreSQL Recursive CTE (`WITH RECURSIVE`) qua `prisma.$queryRaw`
 * (B3-01 / UC-16, tuân theo thiết kế tại `docs/adr/0003-recursive-cte-tree-query.md` và `adr-tree-cte.md`).
 *
 * Nguyên tắc chung của cả 3 truy vấn:
 *   - Chỉ duyệt quan hệ `PARENT_CHILD` còn hiệu lực (`active = true`); không đi theo `SPOUSE`.
 *   - Bảo toàn hồ sơ đã xoá mềm (`status = REMOVED`) trong quá trình duyệt và kết quả (BR-13):
 *     nút `REMOVED` giữ vai trò cầu nối để không làm đứt nhánh con cháu/tổ tiên còn sống và giúp
 *     `isAncestor` nhất quán hoàn toàn với DB trigger `fn_check_ancestor_cycle`; `fullName` của nút
 *     `REMOVED` được che thành {@link ANONYMOUS_MEMBER_NAME} (`'Khuyết danh'`) ở {@link toNodes}.
 *   - Bảo toàn ranh giới dòng họ (`clanId`): có thể truyền `clanId` tường minh để kiểm tra ngay ở nút gốc,
 *     đồng thời luôn `INNER JOIN "MemberProfile"` trong bước đệ quy để lan truyền và đối chiếu `clan_id`
 *     (`p/c."clanId" = a/d.clan_id`), chặn mọi cạnh chéo dòng họ.
 *   - Dùng mảng `path TEXT[]` (`NOT (id = ANY(path))`) kết hợp giới hạn `maxDepth` để chống vòng lặp vô hạn.
 *   - Giữ WorkTable đệ quy gọn nhẹ (chỉ mang `id`, `clan_id`, `depth`, `path`), khử trùng lặp DAG bằng
 *     `DISTINCT ON (id)` trong SQL rồi mới `INNER JOIN "MemberProfile"` ở `SELECT` cuối để tải đầy đủ
 *     các cột hiển thị (`fullName`, `gender`, `status`, `generation`, `branchId`).
 *
 * Lưu ý bảo trì: `getAncestors` và `getDescendants` có cấu trúc SQL đối xứng (giữ tách biệt để tránh
 * nối chuỗi SQL động mất an toàn với `Prisma.sql`). Mọi thay đổi điều kiện lọc/ranh giới cần được
 * cập nhật đồng bộ ở cả 2 chiều (và rà soát lại `isAncestor`).
 *
 * `depth` trả ra = số đời tính từ hồ sơ gốc (1 = cha/mẹ hoặc con trực tiếp).
 * Hồ sơ gốc không nằm trong kết quả của `getAncestors` và `getDescendants`.
 */
@Injectable()
export class TreeRepository implements TreeAncestorChecker {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Lấy các đời tổ tiên của `profileId` (cha/mẹ, ông/bà, cụ, ...), gần trước xa sau.
   *
   * Cấu trúc SQL đối xứng với {@link getDescendants} — khi chỉnh điều kiện lọc/ranh giới,
   * cần cập nhật đồng bộ cả hai hàm.
   *
   * @param profileId ID hồ sơ gốc (tự động trim khoảng trắng đầu/cuối)
   * @param maxDepth  số đời tối đa (số nguyên `>= 1`, `1` = chỉ cha/mẹ). Mặc định
   *                  {@link DEFAULT_TREE_DEPTH}, kẹp trần tại {@link MAX_TREE_DEPTH}.
   * @param clanId    (tuỳ chọn) lọc cưỡng bức theo dòng họ ngay tại nút gốc (ADR-0002).
   */
  async getAncestors(
    profileId: string,
    maxDepth?: number,
    clanId?: string,
  ): Promise<TreeMemberNode[]> {
    const normalizedProfileId = this.assertId(profileId, 'profileId');
    const normalizedClanId = clanId !== undefined ? this.assertId(clanId, 'clanId') : undefined;
    const depth = this.normalizeDepth(maxDepth);
    const clanFilter =
      normalizedClanId !== undefined
        ? Prisma.sql`AND m."clanId" = ${normalizedClanId}`
        : Prisma.empty;

    const rows = await this.prisma.$queryRaw<TreeRow[]>(Prisma.sql`
      WITH RECURSIVE ancestors AS (
        SELECT
          m."id"                AS id,
          m."clanId"            AS clan_id,
          0::int                AS depth,
          ARRAY[m."id"]::text[] AS path
        FROM "MemberProfile" m
        WHERE m."id" = ${normalizedProfileId}
          ${clanFilter}

        UNION ALL

        SELECT
          p."id"           AS id,
          p."clanId"       AS clan_id,
          a.depth + 1      AS depth,
          a.path || p."id" AS path
        FROM ancestors a
        INNER JOIN "Relationship" r
          ON r."toId" = a.id
         AND r."type" = 'PARENT_CHILD'::"RelationType"
         AND r."active" = true
        INNER JOIN "MemberProfile" p
          ON p."id" = r."fromId"
         AND p."clanId" = a.clan_id
        WHERE a.depth < ${depth}
          AND NOT (p."id" = ANY(a.path))
      ),
      unique_ancestors AS (
        SELECT DISTINCT ON (id)
          id,
          depth
        FROM ancestors
        WHERE depth >= 1
        ORDER BY id, depth ASC
      )
      SELECT
        m."id"           AS id,
        m."fullName"     AS "fullName",
        m."gender"::text AS gender,
        m."status"::text AS status,
        m."generation"   AS generation,
        m."clanId"       AS "clanId",
        m."branchId"     AS "branchId",
        ua.depth         AS depth
      FROM unique_ancestors ua
      INNER JOIN "MemberProfile" m
        ON m."id" = ua.id
      ORDER BY ua.depth ASC, m."fullName" ASC
    `);

    return this.toNodes(rows);
  }

  /**
   * Lấy các đời hậu duệ của `profileId` (con, cháu, chắt, ...), gần trước xa sau.
   *
   * Luôn có giới hạn độ sâu (`maxDepth`) và mảng `path TEXT[]` chống vòng lặp vô hạn.
   * Cấu trúc SQL đối xứng với {@link getAncestors} — khi chỉnh điều kiện lọc/ranh giới,
   * cần cập nhật đồng bộ cả hai hàm.
   *
   * @param profileId ID hồ sơ gốc (tự động trim khoảng trắng đầu/cuối)
   * @param maxDepth  số đời tối đa (số nguyên `>= 1`, `1` = chỉ con trực tiếp). Mặc định
   *                  {@link DEFAULT_TREE_DEPTH}, kẹp trần tại {@link MAX_TREE_DEPTH}.
   * @param clanId    (tuỳ chọn) lọc cưỡng bức theo dòng họ ngay tại nút gốc (ADR-0002).
   */
  async getDescendants(
    profileId: string,
    maxDepth?: number,
    clanId?: string,
  ): Promise<TreeMemberNode[]> {
    const normalizedProfileId = this.assertId(profileId, 'profileId');
    const normalizedClanId = clanId !== undefined ? this.assertId(clanId, 'clanId') : undefined;
    const depth = this.normalizeDepth(maxDepth);
    const clanFilter =
      normalizedClanId !== undefined
        ? Prisma.sql`AND m."clanId" = ${normalizedClanId}`
        : Prisma.empty;

    const rows = await this.prisma.$queryRaw<TreeRow[]>(Prisma.sql`
      WITH RECURSIVE descendants AS (
        SELECT
          m."id"                AS id,
          m."clanId"            AS clan_id,
          0::int                AS depth,
          ARRAY[m."id"]::text[] AS path
        FROM "MemberProfile" m
        WHERE m."id" = ${normalizedProfileId}
          ${clanFilter}

        UNION ALL

        SELECT
          c."id"           AS id,
          c."clanId"       AS clan_id,
          d.depth + 1      AS depth,
          d.path || c."id" AS path
        FROM descendants d
        INNER JOIN "Relationship" r
          ON r."fromId" = d.id
         AND r."type" = 'PARENT_CHILD'::"RelationType"
         AND r."active" = true
        INNER JOIN "MemberProfile" c
          ON c."id" = r."toId"
         AND c."clanId" = d.clan_id
        WHERE d.depth < ${depth}
          AND NOT (c."id" = ANY(d.path))
      ),
      unique_descendants AS (
        SELECT DISTINCT ON (id)
          id,
          depth
        FROM descendants
        WHERE depth >= 1
        ORDER BY id, depth ASC
      )
      SELECT
        m."id"           AS id,
        m."fullName"     AS "fullName",
        m."gender"::text AS gender,
        m."status"::text AS status,
        m."generation"   AS generation,
        m."clanId"       AS "clanId",
        m."branchId"     AS "branchId",
        ud.depth         AS depth
      FROM unique_descendants ud
      INNER JOIN "MemberProfile" m
        ON m."id" = ud.id
      ORDER BY ud.depth ASC, m."fullName" ASC
    `);

    return this.toNodes(rows);
  }

  /**
   * Kiểm tra nhanh `ancestorId` có phải tổ tiên (trực tiếp hoặc gián tiếp) của `descendantId`
   * trong cùng dòng họ, chỉ tính các quan hệ `PARENT_CHILD` còn hiệu lực (`active = true`).
   *
   * Duyệt xuyên qua hồ sơ đã xoá mềm (`status = REMOVED`) để bảo toàn BR-13 và khớp với
   * DB trigger `fn_check_ancestor_cycle`, đồng thời dừng mở rộng nhánh ngay khi chạm `ancestorId`.
   *
   * Implement port `TreeAncestorChecker` (`TREE_ANCESTOR_CHECKER`) cho BE-2 (`RelationshipService`)
   * dùng chặn vòng lặp tổ tiên khi thêm quan hệ cha–con và hôn nhân trực hệ.
   */
  async isAncestor(
    ancestorId: string,
    descendantId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<boolean> {
    const normalizedAncestorId = this.assertId(ancestorId, 'ancestorId');
    const normalizedDescendantId = this.assertId(descendantId, 'descendantId');
    // Một hồ sơ không phải tổ tiên của chính nó; tránh 1 round-trip DB không cần thiết.
    if (normalizedAncestorId === normalizedDescendantId) return false;

    const db = tx ?? this.prisma;
    const rows = await db.$queryRaw<Array<{ isAncestor: boolean }>>(Prisma.sql`
      WITH RECURSIVE ancestors AS (
        SELECT
          m."id"                AS id,
          m."clanId"            AS clan_id,
          0::int                AS depth,
          ARRAY[m."id"]::text[] AS path
        FROM "MemberProfile" m
        WHERE m."id" = ${normalizedDescendantId}

        UNION ALL

        SELECT
          p."id"           AS id,
          p."clanId"       AS clan_id,
          a.depth + 1      AS depth,
          a.path || p."id" AS path
        FROM ancestors a
        INNER JOIN "Relationship" r
          ON r."toId" = a.id
         AND r."type" = 'PARENT_CHILD'::"RelationType"
         AND r."active" = true
        INNER JOIN "MemberProfile" p
          ON p."id" = r."fromId"
         AND p."clanId" = a.clan_id
        WHERE a.depth < ${ANCESTOR_SAFETY_DEPTH}
          AND NOT (a.id = ${normalizedAncestorId})
          AND NOT (p."id" = ANY(a.path))
      )
      SELECT EXISTS (
        SELECT 1
        FROM ancestors
        WHERE id = ${normalizedAncestorId}
          AND depth >= 1
      ) AS "isAncestor"
    `);

    return rows[0]?.isAncestor === true;
  }

  /**
   * Chuẩn hoá dữ liệu thô từ Prisma thành `TreeMemberNode`, chống trùng phòng thủ
   * và che `fullName` thành {@link ANONYMOUS_MEMBER_NAME} với hồ sơ `REMOVED` (BR-13).
   */
  private toNodes(rows: TreeRow[]): TreeMemberNode[] {
    const seen = new Set<string>();
    const nodes: TreeMemberNode[] = [];
    for (const row of rows) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      const status = row.status as MemberStatus;
      nodes.push({
        id: row.id,
        fullName: status === MemberStatus.REMOVED ? ANONYMOUS_MEMBER_NAME : row.fullName,
        gender: row.gender as Gender,
        status,
        generation: row.generation,
        clanId: row.clanId,
        branchId: row.branchId,
        depth: row.depth,
      });
    }
    return nodes;
  }

  private normalizeDepth(value: number | undefined): number {
    if (value === undefined) return DEFAULT_TREE_DEPTH;
    if (!Number.isInteger(value)) {
      throw new BadRequestException('maxDepth phải là số nguyên');
    }
    if (value < 1) {
      throw new BadRequestException('maxDepth phải lớn hơn hoặc bằng 1');
    }
    return Math.min(value, MAX_TREE_DEPTH);
  }

  private assertId(value: string, field: string): string {
    if (typeof value !== 'string') {
      throw new BadRequestException(`${field} không được để trống`);
    }
    const trimmed = value.trim();
    if (trimmed.length === 0) {
      throw new BadRequestException(`${field} không được để trống`);
    }
    return trimmed;
  }
}
