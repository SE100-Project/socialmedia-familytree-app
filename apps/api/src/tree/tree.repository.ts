import { BadRequestException, Injectable } from '@nestjs/common';
import { MemberStatus, Prisma, RelationType } from '@prisma/client';
import type { Gender } from '@prisma/client';
import { ANONYMOUS_MEMBER_NAME } from '../common/member-names';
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

export interface UnplacedProfileRow {
  id: string;
  fullName: string;
  gender: Gender;
  generation: number | null;
  branchId: string | null;
  branchName: string | null;
  hasAccount: boolean;
}

export interface PlacementSummary {
  connectedProfiles: number;
  unconnectedCount: number;
  viewerConnected: boolean;
}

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
 *   - Bảo toàn nút đã xoá mềm (`status = REMOVED`) xuyên suốt tầng đệ quy theo BR-13 để không làm
 *     đứt gãy thế hệ con cháu còn sống và giữ `isAncestor` nhất quán với trigger DB `fn_check_ancestor_cycle`;
 *     khi trả kết quả `TreeMemberNode[]`, `toNodes` che `fullName` thành `'Khuyết danh'` với nút `REMOVED`.
 *   - Bảo toàn ranh giới dòng họ (`clanId`): có thể truyền `clanId` tường minh để kiểm tra ngay ở nút gốc,
 *     đồng thời luôn lan truyền `clan_id` qua từng bước (`p/c."clanId" = a/d.clan_id`) để chặn cạnh chéo dòng họ.
 *   - Dùng mảng `path TEXT[]` (`NOT (id = ANY(path))`) kết hợp giới hạn `maxDepth` để chống vòng lặp vô hạn.
 *   - Giữ WorkTable đệ quy gọn nhẹ (chỉ mang `id`, `clan_id`, `depth`, `path`): bước đệ quy chỉ `INNER JOIN "MemberProfile"`
 *     để kiểm tra phòng thủ `clanId`, sau đó khử trùng lặp DAG bằng `DISTINCT ON (id)` rồi mới `JOIN "MemberProfile"`
 *     ở `SELECT` cuối để lấy đầy đủ thuộc tính hồ sơ cần trả ra.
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
   * Lưu ý bảo trì: giữ cấu trúc điều kiện lọc (`active`, `clanId`, `path`, không lọc `REMOVED` theo BR-13)
   * đối xứng với {@link getDescendants}.
   *
   * @param profileId ID hồ sơ gốc (được trim trước khi truy vấn)
   * @param maxDepth  số đời tối đa (`>= 1`; 1 = chỉ cha/mẹ). Mặc định {@link DEFAULT_TREE_DEPTH},
   *                  kẹp trần tại {@link MAX_TREE_DEPTH}; ném `BadRequestException` nếu `< 1` hoặc không nguyên.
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
   * Lưu ý bảo trì: giữ cấu trúc điều kiện lọc (`active`, `clanId`, `path`, không lọc `REMOVED` theo BR-13)
   * đối xứng với {@link getAncestors}.
   *
   * @param profileId ID hồ sơ gốc (được trim trước khi truy vấn)
   * @param maxDepth  số đời tối đa (`>= 1`; 1 = chỉ con trực tiếp). Mặc định {@link DEFAULT_TREE_DEPTH},
   *                  kẹp trần tại {@link MAX_TREE_DEPTH}; ném `BadRequestException` nếu `< 1` hoặc không nguyên.
   * @param clanId    (tuỳ chọn) lọc cưỡng bức theo dòng họ ngay tại nút gốc (ADR-0002).
   */
  async getDescendants(
    profileId: string,
    maxDepth?: number,
    clanId?: string,
  ): Promise<TreeMemberNode[]> {
    const normalizedProfileId = this.assertId(profileId, 'profileId');
    return this.queryDescendantsByAnchor(
      Prisma.sql`m."id" = ${normalizedProfileId}`,
      Prisma.empty,
      maxDepth,
      clanId,
    );
  }

  /**
   * Lấy toàn bộ hậu duệ của một tập hồ sơ gốc (`rootIds`, ví dụ cặp vợ/chồng ở hộ gốc)
   * trong **1 truy vấn PostgreSQL Recursive CTE duy nhất** (`WHERE m."id" = ANY(...::text[])`),
   * tránh chạy trùng lặp CTE cho từng thành viên cùng hộ.
   *
   * Giữ nguyên toàn bộ bất biến của {@link getDescendants}:
   *   - Chỉ đi theo cạnh `PARENT_CHILD` còn hiệu lực (`active = true`), không đi theo `SPOUSE`.
   *   - Bảo toàn ranh giới `clanId`, giữ nút `REMOVED` làm cầu nối (BR-13) và che tên thành `'Khuyết danh'`.
   *   - Khử trùng lặp DAG với độ sâu ngắn nhất (`DISTINCT ON (id) ORDER BY id, depth ASC`) và loại bỏ các nút gốc trong `rootIds`.
   */
  async getDescendantsForRoots(
    rootIds: readonly string[],
    maxDepth?: number,
    clanId?: string,
  ): Promise<TreeMemberNode[]> {
    if (!Array.isArray(rootIds) || rootIds.length === 0) {
      return [];
    }

    const normalizedRootIds = Array.from(
      new Set(rootIds.map((id) => this.assertId(id, 'rootIds'))),
    );
    return this.queryDescendantsByAnchor(
      Prisma.sql`m."id" = ANY(${normalizedRootIds}::text[])`,
      Prisma.sql`AND NOT (id = ANY(${normalizedRootIds}::text[]))`,
      maxDepth,
      clanId,
    );
  }

  /**
   * Helper dùng chung phần thân Recursive CTE cho {@link getDescendants} và {@link getDescendantsForRoots},
   * tránh lặp SQL trong khi vẫn giữ nguyên hoàn toàn câu truy vấn & tham số binding của từng phương thức.
   */
  private async queryDescendantsByAnchor(
    anchorFilter: Prisma.Sql,
    extraUniqueFilter: Prisma.Sql,
    maxDepth?: number,
    clanId?: string,
  ): Promise<TreeMemberNode[]> {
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
        WHERE ${anchorFilter}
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
          ${extraUniqueFilter}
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
   * trong cùng dòng họ, chỉ tính các quan hệ `PARENT_CHILD` còn hiệu lực (`active = true`),
   * bao gồm cả nút trung gian đã xoá mềm (`status = REMOVED`) để đồng bộ tuyệt đối với
   * trigger DB `fn_check_ancestor_cycle` và BR-13.
   *
   * Dừng mở rộng nhánh ngay khi chạm `ancestorId` (`AND NOT (a.id = ...)`) để giảm số dòng duyệt.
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
   * Trả về tập ID mọi hồ sơ trong `clanId` đi tới được `rootId` qua các quan hệ `active`
   * (`PARENT_CHILD` hoặc `SPOUSE`, không xét chiều).
   *
   * Dùng một truy vấn Recursive CTE với `UNION` để tự khử trùng lặp và dừng an toàn trên đồ thị có chu trình.
   * Giữ nút `REMOVED` làm cầu nối theo BR-13 để không làm đứt liên thông của các đời sau.
   */
  async getConnectedProfileIds(
    clanId: string,
    rootId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<Set<string>> {
    const normalizedClanId = this.assertId(clanId, 'clanId');
    const normalizedRootId = this.assertId(rootId, 'rootId');
    const db = tx ?? this.prisma;

    const rows = await db.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      WITH RECURSIVE connected AS (
        SELECT m."id" AS id
        FROM "MemberProfile" m
        WHERE m."id" = ${normalizedRootId}
          AND m."clanId" = ${normalizedClanId}

        UNION

        SELECT next_m."id" AS id
        FROM connected c
        INNER JOIN "Relationship" r
          ON r."active" = true
         AND r."type" IN ('PARENT_CHILD'::"RelationType", 'SPOUSE'::"RelationType")
         AND (r."fromId" = c.id OR r."toId" = c.id)
        INNER JOIN "MemberProfile" next_m
          ON next_m."id" = CASE WHEN r."fromId" = c.id THEN r."toId" ELSE r."fromId" END
         AND next_m."clanId" = ${normalizedClanId}
      )
      SELECT id FROM connected
    `);

    return new Set(rows.map((row) => row.id));
  }

  /**
   * Đếm số hồ sơ chờ xếp vị trí (không `REMOVED` và không đi tới được `rootId`) bằng `NOT EXISTS`
   * trên Recursive CTE thay cho `id NOT IN (...)` để tránh phình bind parameter ở dòng họ lớn.
   * Giữ nút `REMOVED` làm cầu nối bên trong CTE theo BR-13.
   */
  async countUnplacedProfiles(
    clanId: string,
    rootId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<number> {
    const normalizedClanId = this.assertId(clanId, 'clanId');
    const normalizedRootId = this.assertId(rootId, 'rootId');
    const db = tx ?? this.prisma;

    const rows = await db.$queryRaw<Array<{ count: number }>>(Prisma.sql`
      WITH RECURSIVE connected AS (
        SELECT m."id" AS id
        FROM "MemberProfile" m
        WHERE m."id" = ${normalizedRootId}
          AND m."clanId" = ${normalizedClanId}

        UNION

        SELECT next_m."id" AS id
        FROM connected c
        INNER JOIN "Relationship" r
          ON r."active" = true
         AND r."type" IN ('PARENT_CHILD'::"RelationType", 'SPOUSE'::"RelationType")
         AND (r."fromId" = c.id OR r."toId" = c.id)
        INNER JOIN "MemberProfile" next_m
          ON next_m."id" = CASE WHEN r."fromId" = c.id THEN r."toId" ELSE r."fromId" END
         AND next_m."clanId" = ${normalizedClanId}
      )
      SELECT COUNT(*)::int AS count
      FROM "MemberProfile" m
      WHERE m."clanId" = ${normalizedClanId}
        AND m."status" <> 'REMOVED'::"MemberStatus"
        AND NOT EXISTS (SELECT 1 FROM connected c WHERE c.id = m."id")
    `);

    return Number(rows[0]?.count ?? 0);
  }

  /**
   * Tổng hợp trong **1 truy vấn Recursive CTE duy nhất** các chỉ số vị trí cho `GET /api/tree`:
   * - `connectedProfiles`: số hồ sơ đi tới được `rootId` (giữ nút `REMOVED` làm cầu nối theo BR-13).
   * - `unconnectedCount`: số hồ sơ không `REMOVED` chưa nối tới `rootId` (dùng `NOT EXISTS`).
   * - `viewerConnected`: hồ sơ người xem (`viewerProfileId`) có nằm trong thành phần liên thông với `rootId` không.
   *
   * Tránh chạy lặp 2 Recursive CTE và tránh chuyển toàn bộ danh sách ID (5.000+ dòng) về Node.js RAM.
   */
  async getPlacementSummary(
    clanId: string,
    rootId: string,
    viewerProfileId: string | null,
    tx?: Prisma.TransactionClient,
  ): Promise<PlacementSummary> {
    const normalizedClanId = this.assertId(clanId, 'clanId');
    const normalizedRootId = this.assertId(rootId, 'rootId');
    const normalizedViewerId =
      viewerProfileId !== null ? this.assertId(viewerProfileId, 'viewerProfileId') : null;
    const db = tx ?? this.prisma;

    const viewerCheckSql =
      normalizedViewerId !== null
        ? Prisma.sql`EXISTS (SELECT 1 FROM connected c WHERE c.id = ${normalizedViewerId})`
        : Prisma.sql`FALSE`;

    const rows = await db.$queryRaw<
      Array<{ connectedProfiles: number; unconnectedCount: number; viewerConnected: boolean }>
    >(Prisma.sql`
      WITH RECURSIVE connected AS (
        SELECT m."id" AS id
        FROM "MemberProfile" m
        WHERE m."id" = ${normalizedRootId}
          AND m."clanId" = ${normalizedClanId}

        UNION

        SELECT next_m."id" AS id
        FROM connected c
        INNER JOIN "Relationship" r
          ON r."active" = true
         AND r."type" IN ('PARENT_CHILD'::"RelationType", 'SPOUSE'::"RelationType")
         AND (r."fromId" = c.id OR r."toId" = c.id)
        INNER JOIN "MemberProfile" next_m
          ON next_m."id" = CASE WHEN r."fromId" = c.id THEN r."toId" ELSE r."fromId" END
         AND next_m."clanId" = ${normalizedClanId}
      )
      SELECT
        (SELECT COUNT(*)::int FROM connected) AS "connectedProfiles",
        (
          SELECT COUNT(*)::int
          FROM "MemberProfile" m
          WHERE m."clanId" = ${normalizedClanId}
            AND m."status" <> 'REMOVED'::"MemberStatus"
            AND NOT EXISTS (SELECT 1 FROM connected c WHERE c.id = m."id")
        ) AS "unconnectedCount",
        ${viewerCheckSql} AS "viewerConnected"
    `);

    const row = rows[0];
    return {
      connectedProfiles: Number(row?.connectedProfiles ?? 0),
      unconnectedCount: Number(row?.unconnectedCount ?? 0),
      viewerConnected: Boolean(row?.viewerConnected),
    };
  }

  /**
   * Lấy danh sách hồ sơ chờ xếp vị trí phân trang cursor bằng `NOT EXISTS` trên Recursive CTE
   * thay cho `id NOT IN (...)`. `AccountProfileLink.profileId` có ràng buộc `@unique` nên `LEFT JOIN`
   * không làm nhân bản dòng. Trả tối đa `limit + 1` dòng để service xác định `nextCursor`.
   */
  async listUnplacedProfiles(
    params: {
      clanId: string;
      rootId: string;
      managedBranchIds: string[] | null;
      cursor: { id: string; createdAt: Date } | null;
      limit: number;
    },
    tx?: Prisma.TransactionClient,
  ): Promise<UnplacedProfileRow[]> {
    const normalizedClanId = this.assertId(params.clanId, 'clanId');
    const normalizedRootId = this.assertId(params.rootId, 'rootId');
    if (!Number.isInteger(params.limit) || params.limit < 1) {
      throw new BadRequestException('limit phải là số nguyên dương (>= 1)');
    }
    if (params.managedBranchIds !== null && params.managedBranchIds.length === 0) {
      return [];
    }
    const db = tx ?? this.prisma;
    const safeLimit = params.limit + 1;
    const branchFilter =
      params.managedBranchIds !== null
        ? Prisma.sql`AND m."branchId" = ANY(${params.managedBranchIds}::text[])`
        : Prisma.empty;
    const cursorCreatedAtUtc = params.cursor
      ? Prisma.sql`(${params.cursor.createdAt.toISOString()}::timestamptz AT TIME ZONE 'UTC')`
      : null;
    const cursorFilter =
      params.cursor !== null && cursorCreatedAtUtc !== null
        ? Prisma.sql`AND (m."createdAt" < ${cursorCreatedAtUtc} OR (m."createdAt" = ${cursorCreatedAtUtc} AND m."id" < ${params.cursor.id}))`
        : Prisma.empty;

    const rows = await db.$queryRaw<
      Array<{
        id: string;
        fullName: string;
        gender: string;
        generation: number | null;
        branchId: string | null;
        branchName: string | null;
        hasAccount: boolean;
      }>
    >(Prisma.sql`
      WITH RECURSIVE connected AS (
        SELECT m."id" AS id
        FROM "MemberProfile" m
        WHERE m."id" = ${normalizedRootId}
          AND m."clanId" = ${normalizedClanId}

        UNION

        SELECT next_m."id" AS id
        FROM connected c
        INNER JOIN "Relationship" r
          ON r."active" = true
         AND r."type" IN ('PARENT_CHILD'::"RelationType", 'SPOUSE'::"RelationType")
         AND (r."fromId" = c.id OR r."toId" = c.id)
        INNER JOIN "MemberProfile" next_m
          ON next_m."id" = CASE WHEN r."fromId" = c.id THEN r."toId" ELSE r."fromId" END
         AND next_m."clanId" = ${normalizedClanId}
      )
      SELECT
        m."id" AS id,
        m."fullName" AS "fullName",
        m."gender"::text AS gender,
        m."generation" AS generation,
        m."branchId" AS "branchId",
        b."name" AS "branchName",
        (m."accountId" IS NOT NULL OR apl."id" IS NOT NULL) AS "hasAccount"
      FROM "MemberProfile" m
      LEFT JOIN "Branch" b ON b."id" = m."branchId"
      LEFT JOIN "AccountProfileLink" apl ON apl."profileId" = m."id"
      WHERE m."clanId" = ${normalizedClanId}
        AND m."status" <> 'REMOVED'::"MemberStatus"
        AND NOT EXISTS (SELECT 1 FROM connected c WHERE c.id = m."id")
        ${branchFilter}
        ${cursorFilter}
      ORDER BY m."createdAt" DESC, m."id" DESC
      LIMIT ${safeLimit}
    `);

    return rows.map((row) => ({
      id: row.id,
      fullName: row.fullName,
      gender: row.gender as Gender,
      generation: row.generation,
      branchId: row.branchId,
      branchName: row.branchName,
      hasAccount: Boolean(row.hasAccount),
    }));
  }

  /**
   * Xác định ID hồ sơ gốc của dòng họ: ưu tiên `Clan.rootProfileId`,
   * fallback sang cách đoán hiện có cho dữ liệu cũ chưa có gốc cố định.
   */
  async resolveClanRootProfileId(
    clanId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<string | null> {
    const normalizedClanId = this.assertId(clanId, 'clanId');
    const db = tx ?? this.prisma;

    const clan = db.clan
      ? await db.clan.findUnique({
          where: { id: normalizedClanId },
          select: { rootProfileId: true },
        })
      : null;

    if (clan?.rootProfileId) {
      const existingRoot = await db.memberProfile.findFirst({
        where: { id: clan.rootProfileId, clanId: normalizedClanId },
        select: { id: true },
      });
      if (existingRoot) {
        return existingRoot.id;
      }
    }

    const orderBy = [
      { generation: 'asc' as const },
      { createdAt: 'asc' as const },
      { id: 'asc' as const },
    ];
    const hasNoParentInClan = {
      none: {
        type: RelationType.PARENT_CHILD,
        active: true,
        from: { clanId: normalizedClanId },
      },
    };
    const hasChildInClan = {
      some: {
        type: RelationType.PARENT_CHILD,
        active: true,
        to: { clanId: normalizedClanId },
      },
    };
    const hasParentInClan = {
      some: {
        type: RelationType.PARENT_CHILD,
        active: true,
        from: { clanId: normalizedClanId },
      },
    };

    const progenitor = await db.memberProfile.findFirst({
      where: {
        clanId: normalizedClanId,
        relationsTo: hasNoParentInClan,
        relationsFrom: hasChildInClan,
        AND: [
          {
            relationsFrom: {
              none: {
                type: RelationType.SPOUSE,
                active: true,
                to: { clanId: normalizedClanId, relationsTo: hasParentInClan },
              },
            },
          },
          {
            relationsTo: {
              none: {
                type: RelationType.SPOUSE,
                active: true,
                from: { clanId: normalizedClanId, relationsTo: hasParentInClan },
              },
            },
          },
        ],
      },
      select: { id: true },
      orderBy,
    });
    if (progenitor) return progenitor.id;

    const rootWithChildren = await db.memberProfile.findFirst({
      where: {
        clanId: normalizedClanId,
        relationsTo: hasNoParentInClan,
        relationsFrom: hasChildInClan,
      },
      select: { id: true },
      orderBy,
    });
    if (rootWithChildren) return rootWithChildren.id;

    const orphanRoot = await db.memberProfile.findFirst({
      where: {
        clanId: normalizedClanId,
        relationsTo: hasNoParentInClan,
      },
      select: { id: true },
      orderBy,
    });
    if (orphanRoot) return orphanRoot.id;

    const fallback = await db.memberProfile.findFirst({
      where: { clanId: normalizedClanId },
      select: { id: true },
      orderBy,
    });
    return fallback?.id ?? null;
  }

  /**
   * Chuẩn hoá dữ liệu thô từ Prisma thành `TreeMemberNode`, chống trùng phòng thủ
   * và che `fullName` thành `'Khuyết danh'` cho hồ sơ đã xoá mềm (`REMOVED`, BR-13).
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
    if (!Number.isInteger(value) || value < 1) {
      throw new BadRequestException('maxDepth phải là số nguyên dương (>= 1)');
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
