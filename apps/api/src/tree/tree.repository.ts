import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Gender } from '@prisma/client';
import type { TreeAncestorChecker } from '../genealogy/tree-ancestor.port';
import { PrismaService } from '../prisma/prisma.service';
import type { TreeMemberNode } from './tree.types';

/** Độ sâu mặc định khi caller không truyền `maxDepth` (đủ cho ~10 đời). */
export const DEFAULT_TREE_DEPTH = 10;

/** Trần độ sâu: luôn có giới hạn, tránh truy vấn bùng nổ nếu caller truyền số lớn. */
export const MAX_TREE_DEPTH = 100;

/**
 * Chốt an toàn cho `isAncestor` — phòng trường hợp mảng `path` bị vô hiệu bởi
 * sửa đổi truy vấn sau này. Với dữ liệu hợp lệ, `path` đã đủ để dừng đệ quy.
 */
const ANCESTOR_SAFETY_DEPTH = 1000;

interface TreeRow {
  id: string;
  fullName: string;
  gender: string;
  generation: number | null;
  clanId: string;
  depth: number;
}

/**
 * Truy vấn cây gia phả bằng PostgreSQL Recursive CTE (B3-00, ADR tree-cte).
 *
 * Nguyên tắc chung của cả 3 truy vấn:
 *   - Chỉ đi theo quan hệ `PARENT_CHILD` đang `active = true`
 *     (`CHA_CON`/`ME_CON` trong báo cáo CSDL đều lưu là `PARENT_CHILD`;
 *     cha hay mẹ phân biệt bằng `gender` của hồ sơ nguồn).
 *   - `path TEXT[]` mang theo đường đi: gặp lại hồ sơ đã thăm thì cắt nhánh,
 *     nên dữ liệu có vòng cũng không lặp vô hạn.
 *   - `clanId` được lan truyền từ hồ sơ gốc xuống từng bước (`c."clanId" = d.clan_id`)
 *     để không bao giờ đi sang dòng họ khác, kể cả khi dữ liệu quan hệ bị lỗi.
 *   - `UNION ALL` thay cho `UNION`: rẻ hơn và `path` đã đảm bảo không lặp.
 *
 * `depth` trả ra = số đời tính từ hồ sơ gốc (1 = cha/mẹ hoặc con trực tiếp).
 * Hồ sơ gốc không nằm trong kết quả của cả hai hàm duyệt.
 */
@Injectable()
export class TreeRepository implements TreeAncestorChecker {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Lấy các đời tổ tiên của `profileId` (cha/mẹ, ông/bà, ...), gần trước xa sau.
   *
   * @param maxDepth số đời tối đa (1 = chỉ cha/mẹ). Mặc định {@link DEFAULT_TREE_DEPTH},
   *                 kẹp trong [1, {@link MAX_TREE_DEPTH}].
   */
  async getAncestors(profileId: string, maxDepth?: number): Promise<TreeMemberNode[]> {
    this.assertId(profileId, 'profileId');
    const depth = this.normalizeDepth(maxDepth);

    const rows = await this.prisma.$queryRaw<TreeRow[]>(Prisma.sql`
      WITH RECURSIVE ancestors AS (
        SELECT
          m."id"           AS id,
          m."fullName"     AS "fullName",
          m."gender"::text AS gender,
          m."generation"   AS generation,
          m."clanId"       AS clan_id,
          0::int           AS depth,
          ARRAY[m."id"]::text[] AS path
        FROM "MemberProfile" m
        WHERE m."id" = ${profileId}

        UNION ALL

        SELECT
          p."id",
          p."fullName",
          p."gender"::text,
          p."generation",
          p."clanId",
          a.depth + 1,
          a.path || p."id"
        FROM ancestors a
        JOIN "Relationship" r
          ON r."toId" = a.id
         AND r."type" = 'PARENT_CHILD'
         AND r."active" = true
        JOIN "MemberProfile" p
          ON p."id" = r."fromId"
         AND p."clanId" = a.clan_id
        WHERE a.depth < ${depth}
          AND NOT (p."id" = ANY(a.path))
      )
      SELECT id, "fullName", gender, generation, clan_id AS "clanId", depth
      FROM ancestors
      WHERE depth >= 1
      ORDER BY depth, "fullName"
    `);

    return this.toNodes(rows);
  }

  /**
   * Lấy các đời hậu duệ của `profileId` (con, cháu, chắt, ...), gần trước xa sau.
   *
   * Luôn có giới hạn độ sâu: nếu caller không truyền, dùng {@link DEFAULT_TREE_DEPTH};
   * nếu truyền, kẹp trong [1, {@link MAX_TREE_DEPTH}]. Kèm `path` để dữ liệu có vòng
   * vẫn dừng đúng.
   *
   * @param maxDepth số đời tối đa (1 = chỉ con trực tiếp).
   */
  async getDescendants(profileId: string, maxDepth?: number): Promise<TreeMemberNode[]> {
    this.assertId(profileId, 'profileId');
    const depth = this.normalizeDepth(maxDepth);

    const rows = await this.prisma.$queryRaw<TreeRow[]>(Prisma.sql`
      WITH RECURSIVE descendants AS (
        SELECT
          m."id"           AS id,
          m."fullName"     AS "fullName",
          m."gender"::text AS gender,
          m."generation"   AS generation,
          m."clanId"       AS clan_id,
          0::int           AS depth,
          ARRAY[m."id"]::text[] AS path
        FROM "MemberProfile" m
        WHERE m."id" = ${profileId}

        UNION ALL

        SELECT
          c."id",
          c."fullName",
          c."gender"::text,
          c."generation",
          c."clanId",
          d.depth + 1,
          d.path || c."id"
        FROM descendants d
        JOIN "Relationship" r
          ON r."fromId" = d.id
         AND r."type" = 'PARENT_CHILD'
         AND r."active" = true
        JOIN "MemberProfile" c
          ON c."id" = r."toId"
         AND c."clanId" = d.clan_id
        WHERE d.depth < ${depth}
          AND NOT (c."id" = ANY(d.path))
      )
      SELECT id, "fullName", gender, generation, clan_id AS "clanId", depth
      FROM descendants
      WHERE depth >= 1
      ORDER BY depth, "fullName"
    `);

    return this.toNodes(rows);
  }

  /**
   * Kiểm tra `ancestorId` có phải tổ tiên của `descendantId` (cùng dòng họ, còn hiệu lực).
   *
   * Đây là implementation của port `TREE_ANCESTOR_CHECKER` (B3-01) để module
   * `genealogy` chặn vòng khi thêm quan hệ cha–con:
   * `if (await checker.isAncestor(childId, parentId)) throw ...`.
   */
  async isAncestor(
    ancestorId: string,
    descendantId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<boolean> {
    this.assertId(ancestorId, 'ancestorId');
    this.assertId(descendantId, 'descendantId');
    // Một hồ sơ không là tổ tiên của chính nó; tránh cả một vòng gọi DB vô ích.
    if (ancestorId === descendantId) return false;

    const db = tx ?? this.prisma;
    const rows = await db.$queryRaw<Array<{ isAncestor: boolean }>>(Prisma.sql`
      WITH RECURSIVE ancestors AS (
        SELECT
          m."id"     AS id,
          m."clanId" AS clan_id,
          1::int     AS depth,
          ARRAY[m."id"]::text[] AS path
        FROM "MemberProfile" m
        WHERE m."id" = ${descendantId}

        UNION ALL

        SELECT
          p."id",
          p."clanId",
          a.depth + 1,
          a.path || p."id"
        FROM ancestors a
        JOIN "Relationship" r
          ON r."toId" = a.id
         AND r."type" = 'PARENT_CHILD'
         AND r."active" = true
        JOIN "MemberProfile" p
          ON p."id" = r."fromId"
         AND p."clanId" = a.clan_id
        WHERE a.depth < ${ANCESTOR_SAFETY_DEPTH}
          AND NOT (p."id" = ANY(a.path))
      )
      SELECT EXISTS (
        SELECT 1 FROM ancestors WHERE id = ${ancestorId} AND depth > 1
      ) AS "isAncestor"
    `);

    return rows[0]?.isAncestor === true;
  }

  /** Chuẩn hoá dữ liệu thô của Prisma thành node có kiểu rõ ràng, bỏ trùng nếu có. */
  private toNodes(rows: TreeRow[]): TreeMemberNode[] {
    const seen = new Set<string>();
    const nodes: TreeMemberNode[] = [];
    for (const row of rows) {
      // Có hôn nhân cận huyết, một hồ sơ có thể tới được bằng 2 nhánh:
      // giữ lần xuất hiện đầu tiên (depth nhỏ nhất vì đã ORDER BY depth).
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      nodes.push({
        id: row.id,
        fullName: row.fullName,
        gender: row.gender as Gender,
        generation: row.generation,
        clanId: row.clanId,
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
    return Math.min(Math.max(value, 1), MAX_TREE_DEPTH);
  }

  private assertId(value: string, field: string): void {
    if (typeof value !== 'string' || value.trim().length === 0) {
      throw new BadRequestException(`${field} không được để trống`);
    }
  }
}
