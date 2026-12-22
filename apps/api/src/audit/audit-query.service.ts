import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, RoleType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../auth/auth.guard';
import { ListAuditLogsQueryDto } from './dto';

/**
 * Các loại thực thể kỹ thuật / phân quyền mà Kỹ thuật viên (TECH_SUPPORT) được phép tra cứu
 * trong phạm vi dòng họ được phân công theo UC-40 & NFR-01.
 */
export const TECH_SUPPORT_AUDIT_ENTITY_TYPES = [
  'ACCOUNT',
  'ROLE_ASSIGNMENT',
  'SUPPORT_TICKET',
  'CLAN',
  'SYSTEM',
] as const;

/**
 * Thông tin định danh tối thiểu của người thực hiện thao tác (không trả phone/email để bảo vệ PrivacySetting).
 */
const ACTOR_SUMMARY_SELECT = {
  id: true,
  accountCode: true,
} as const;

const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const SENSITIVE_KEY_PATTERN =
  /(password|secret|token|apikey|api_key|privatekey|private_key|authorization|cookie)/i;

const REDACTED_PLACEHOLDER = '[REDACTED]';

interface AuditLogRow {
  id: string;
  entityType: string;
  entityId: string;
  action: string;
  before: Prisma.JsonValue | null;
  after: Prisma.JsonValue | null;
  actorId: string | null;
  reason: string | null;
  at: Date;
}

interface ExtractedAuditRoles {
  managedClanIds: string[];
  managedBranchIds: string[];
  techClanIds: string[];
}

/**
 * Ẩn đệ quy các trường nhạy cảm (passwordHash, secretEncrypted, tokenHash, totpSecret, resetToken,
 * accessToken, refreshToken...) trong JSON before/after trước khi trả ra API tra cứu nhật ký.
 */
export function redactAuditPayload(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined || depth > 20) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactAuditPayload(item, depth + 1));
  }
  if (typeof value === 'object') {
    const input = value as Record<string, unknown>;
    const sanitized: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(input)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        sanitized[key] = REDACTED_PLACEHOLDER;
      } else {
        sanitized[key] = redactAuditPayload(val, depth + 1);
      }
    }
    return sanitized;
  }
  return value;
}

@Injectable()
export class AuditQueryService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * UC-40 (FR-46, NFR-01, NFR-10): Tra cứu nhật ký thay đổi có bộ lọc & phân trang cursor.
   * - Hợp nhất phạm vi của toàn bộ vai trò người dùng đang giữ (CLAN_HEAD / BRANCH_HEAD / TECH_SUPPORT) bằng OR.
   * - Đẩy lọc phạm vi xuống SQL EXISTS (không tải danh sách MemberProfile.id vào RAM).
   * - Khớp đầy đủ các log thực tế kể cả khi JSON before/after không chứa clanId/branchId
   *   (RELATIONSHIP, JOIN_REQUEST, PROFILE_UPDATE_REQUEST, INVITATION, ACCOUNT LOCK_ACCOUNT, ROLE_ASSIGNMENT...).
   * - Redact đệ quy mọi trường nhạy cảm trong before/after trước khi trả về.
   */
  async listAuditLogs(user: AuthUser, query: ListAuditLogsQueryDto) {
    const scopeSql = await this.buildAccessScopeSql(user, {
      branchId: query.branchId,
      entityType: query.entityType,
    });

    const fromDate = this.parseDateBound(query.from, 'start');
    const toDate = this.parseDateBound(query.to, 'end');
    if (fromDate && toDate && fromDate.getTime() > toDate.getTime()) {
      throw new BadRequestException(
        'Thời điểm bắt đầu (from) không được lớn hơn thời điểm kết thúc (to)',
      );
    }

    const whereClauses: Prisma.Sql[] = [Prisma.sql`(${scopeSql})`];

    if (query.entityType?.trim()) {
      whereClauses.push(Prisma.sql`al."entityType" = ${query.entityType.trim().toUpperCase()}`);
    }
    if (query.entityId?.trim()) {
      whereClauses.push(Prisma.sql`al."entityId" = ${query.entityId.trim()}`);
    }
    if (query.action?.trim()) {
      whereClauses.push(Prisma.sql`al."action" = ${query.action.trim().toUpperCase()}`);
    }
    if (query.actorId?.trim()) {
      whereClauses.push(Prisma.sql`al."actorId" = ${query.actorId.trim()}`);
    }
    if (fromDate) {
      // Prisma lưu cột DateTime dưới dạng TIMESTAMP(3) không múi giờ (UTC) -> ép chuỗi ISO UTC sang ::timestamp để đồng nhất ở mọi timezone
      whereClauses.push(Prisma.sql`al."at" >= ${fromDate.toISOString()}::timestamp`);
    }
    if (toDate) {
      whereClauses.push(Prisma.sql`al."at" <= ${toDate.toISOString()}::timestamp`);
    }

    if (query.cursor?.trim()) {
      const cursorId = query.cursor.trim();
      const cursorRow = await this.prisma.auditLog.findUnique({
        where: { id: cursorId },
        select: { id: true },
      });
      if (!cursorRow) {
        return { items: [], nextCursor: null };
      }
      whereClauses.push(
        Prisma.sql`(
          al."at" < (SELECT c."at" FROM "AuditLog" c WHERE c."id" = ${cursorId})
          OR (
            al."at" = (SELECT c."at" FROM "AuditLog" c WHERE c."id" = ${cursorId})
            AND al."id" < ${cursorId}
          )
        )`,
      );
    }

    const limit = Math.min(Math.max(query.limit ?? 20, 1), 100);
    const rows = await this.prisma.$queryRaw<AuditLogRow[]>(Prisma.sql`
      SELECT
        al."id",
        al."entityType",
        al."entityId",
        al."action",
        al."before",
        al."after",
        al."actorId",
        al."reason",
        al."at"
      FROM "AuditLog" al
      WHERE ${Prisma.join(whereClauses, ' AND ')}
      ORDER BY al."at" DESC, al."id" DESC
      LIMIT ${limit + 1}
    `);

    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore ? pageRows[pageRows.length - 1].id : null;

    const actorMap = await this.loadActorSummaryMap(pageRows.map((row) => row.actorId));

    const items = pageRows.map((row) => this.formatAuditRow(row, actorMap));

    return { items, nextCursor };
  }

  /**
   * UC-40: Xem chi tiết một bản ghi nhật ký thay đổi (tối ưu O(1): kiểm tra quyền cơ bản -> findUnique 404 ->
   * kiểm tra phạm vi trực tiếp trên đúng 1 bản ghi bằng SQL EXISTS -> redact trường nhạy cảm).
   */
  async getAuditLogById(user: AuthUser, id: string) {
    // 1. Kiểm tra quyền cơ bản (không truy vấn DB nếu user không có vai trò quản lý / KTV)
    const roles = this.extractAuditRoles(user);

    // 2. Tra cứu trực tiếp bản ghi theo PK -> trả 404 ngay nếu không tồn tại
    const row = await this.prisma.auditLog.findUnique({
      where: { id },
    });
    if (!row) {
      throw new NotFoundException('Bản ghi nhật ký thay đổi không tồn tại');
    }

    // 3. Đánh giá phạm vi trên đúng 1 dòng AuditLog theo PK index (không tải toàn bộ chi/hồ sơ vào RAM)
    const scopeSql = this.buildCombinedRoleScopeSql(roles);
    const matched = await this.prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT al."id"
      FROM "AuditLog" al
      WHERE al."id" = ${id} AND (${scopeSql})
      LIMIT 1
    `);
    if (matched.length === 0) {
      throw new ForbiddenException('Bạn không có quyền xem bản ghi nhật ký ngoài phạm vi quản lý');
    }

    const actorMap = await this.loadActorSummaryMap([row.actorId]);
    return this.formatAuditRow(row, actorMap);
  }

  // ───────── HELPER METHODS ─────────

  private extractAuditRoles(user: AuthUser): ExtractedAuditRoles {
    const managedClanIds = Array.from(
      new Set(user.roles.filter((r) => r.type === RoleType.CLAN_HEAD).map((r) => r.clanId)),
    );
    const managedBranchIds = Array.from(
      new Set(
        user.roles
          .filter((r) => r.type === RoleType.BRANCH_HEAD && r.branchId)
          .map((r) => r.branchId as string),
      ),
    );
    const techClanIds = Array.from(
      new Set(user.roles.filter((r) => r.type === RoleType.TECH_SUPPORT).map((r) => r.clanId)),
    );

    if (managedClanIds.length === 0 && managedBranchIds.length === 0 && techClanIds.length === 0) {
      throw new ForbiddenException('Bạn không có quyền tra cứu nhật ký thay đổi (UC-40)');
    }

    return { managedClanIds, managedBranchIds, techClanIds };
  }

  private async buildAccessScopeSql(
    user: AuthUser,
    filter: { branchId?: string; entityType?: string },
  ): Promise<Prisma.Sql> {
    const roles = this.extractAuditRoles(user);
    const { managedClanIds, managedBranchIds, techClanIds } = roles;
    const isPureTech =
      managedClanIds.length === 0 && managedBranchIds.length === 0 && techClanIds.length > 0;

    if (isPureTech) {
      if (filter.branchId) {
        throw new ForbiddenException(
          'Kỹ thuật viên không có quyền lọc nhật ký theo chi nhánh nội bộ dòng họ (NFR-01)',
        );
      }
      if (filter.entityType) {
        const normalized = filter.entityType.trim().toUpperCase();
        if (!(TECH_SUPPORT_AUDIT_ENTITY_TYPES as readonly string[]).includes(normalized)) {
          throw new ForbiddenException(
            'Kỹ thuật viên chỉ được tra cứu nhật ký kỹ thuật, tài khoản và phân quyền hệ thống (NFR-01)',
          );
        }
      }
      return this.buildTechSupportScopeSql(techClanIds);
    }

    // Nếu người dùng lọc theo branchId cụ thể: cho phép nếu branch thuộc managedBranchIds HOẶC thuộc dòng họ managedClanIds
    if (filter.branchId?.trim()) {
      const requestedBranchId = filter.branchId.trim();
      let authorized = managedBranchIds.includes(requestedBranchId);

      if (!authorized && managedClanIds.length > 0) {
        const branch = await this.prisma.branch.findUnique({
          where: { id: requestedBranchId },
          select: { id: true, clanId: true },
        });
        if (branch && managedClanIds.includes(branch.clanId)) {
          authorized = true;
        }
      }

      if (!authorized) {
        throw new ForbiddenException(
          'Bạn không có quyền tra cứu nhật ký của chi nhánh ngoài phạm vi quản lý (NFR-01)',
        );
      }

      return this.buildBranchScopeSql([requestedBranchId]);
    }

    return this.buildCombinedRoleScopeSql(roles);
  }

  private buildCombinedRoleScopeSql(roles: ExtractedAuditRoles): Prisma.Sql {
    const predicates: Prisma.Sql[] = [];
    if (roles.managedClanIds.length > 0) {
      predicates.push(this.buildClanScopeSql(roles.managedClanIds));
    }
    if (roles.managedBranchIds.length > 0) {
      predicates.push(this.buildBranchScopeSql(roles.managedBranchIds));
    }
    if (roles.techClanIds.length > 0) {
      predicates.push(this.buildTechSupportScopeSql(roles.techClanIds));
    }
    return predicates.length === 1
      ? predicates[0]
      : Prisma.sql`(${Prisma.join(predicates, ' OR ')})`;
  }

  private buildClanScopeSql(clanIds: string[]): Prisma.Sql {
    return Prisma.sql`(
      al."after"->>'clanId' = ANY(${clanIds}::text[])
      OR al."before"->>'clanId' = ANY(${clanIds}::text[])
      OR EXISTS (
        SELECT 1 FROM "Branch" b
        WHERE b."clanId" = ANY(${clanIds}::text[])
          AND (b."id" = al."after"->>'branchId' OR b."id" = al."before"->>'branchId')
      )
      OR (al."entityType" = 'CLAN' AND al."entityId" = ANY(${clanIds}::text[]))
      OR (al."entityType" = 'BRANCH' AND EXISTS (
        SELECT 1 FROM "Branch" b
        WHERE b."id" = al."entityId" AND b."clanId" = ANY(${clanIds}::text[])
      ))
      OR (al."entityType" = 'MEMBER_PROFILE' AND EXISTS (
        SELECT 1 FROM "MemberProfile" mp
        WHERE mp."id" = al."entityId" AND mp."clanId" = ANY(${clanIds}::text[])
      ))
      OR (al."entityType" = 'PRIVACY_SETTING' AND EXISTS (
        SELECT 1
        FROM "PrivacySetting" ps
        JOIN "MemberProfile" mp ON mp."id" = ps."profileId"
        WHERE ps."id" = al."entityId" AND mp."clanId" = ANY(${clanIds}::text[])
      ))
      OR (al."entityType" = 'RELATIONSHIP' AND (
        EXISTS (
          SELECT 1
          FROM "Relationship" r
          JOIN "MemberProfile" mp_from ON mp_from."id" = r."fromId"
          JOIN "MemberProfile" mp_to ON mp_to."id" = r."toId"
          WHERE r."id" = al."entityId"
            AND (mp_from."clanId" = ANY(${clanIds}::text[]) OR mp_to."clanId" = ANY(${clanIds}::text[]))
        )
        OR EXISTS (
          SELECT 1 FROM "MemberProfile" mp
          WHERE mp."clanId" = ANY(${clanIds}::text[])
            AND mp."id" IN (
              al."after"->>'fromId',
              al."after"->>'toId',
              al."before"->>'fromId',
              al."before"->>'toId'
            )
        )
      ))
      OR (al."entityType" = 'JOIN_REQUEST' AND EXISTS (
        SELECT 1
        FROM "JoinRequest" jr
        LEFT JOIN "Branch" b ON b."id" = jr."targetBranchId"
        LEFT JOIN "MemberProfile" mp ON mp."id" = jr."targetProfileId"
        LEFT JOIN "Clan" c ON UPPER(BTRIM(c."clanCode")) = UPPER(BTRIM(jr."referenceCode"))
        WHERE jr."id" = al."entityId"
          AND (
            jr."targetClanId" = ANY(${clanIds}::text[])
            OR b."clanId" = ANY(${clanIds}::text[])
            OR mp."clanId" = ANY(${clanIds}::text[])
            OR c."id" = ANY(${clanIds}::text[])
          )
      ))
      OR (al."entityType" = 'PROFILE_UPDATE_REQUEST' AND EXISTS (
        SELECT 1 FROM "ProfileUpdateRequest" pur
        WHERE pur."id" = al."entityId" AND pur."clanId" = ANY(${clanIds}::text[])
      ))
      OR (al."entityType" = 'INVITATION' AND EXISTS (
        SELECT 1
        FROM "Invitation" inv
        JOIN "MemberProfile" mp ON mp."id" = inv."targetProfileId"
        WHERE inv."id" = al."entityId" AND mp."clanId" = ANY(${clanIds}::text[])
      ))
      OR (al."entityType" = 'ROLE_ASSIGNMENT' AND EXISTS (
        SELECT 1 FROM "RoleAssignment" ra
        WHERE ra."id" = al."entityId" AND ra."clanId" = ANY(${clanIds}::text[])
      ))
      OR (al."entityType" = 'ACCOUNT' AND (
        EXISTS (
          SELECT 1 FROM "MemberProfile" mp
          WHERE mp."clanId" = ANY(${clanIds}::text[])
            AND (
              mp."id" = al."after"->>'triggerProfileId'
              OR mp."id" = al."before"->>'triggerProfileId'
              OR mp."accountId" = al."entityId"
            )
        )
        OR EXISTS (
          SELECT 1 FROM "AccountProfileLink" apl
          WHERE apl."accountId" = al."entityId" AND apl."clanId" = ANY(${clanIds}::text[])
        )
        OR EXISTS (
          SELECT 1 FROM "RoleAssignment" ra
          WHERE ra."accountId" = al."entityId" AND ra."clanId" = ANY(${clanIds}::text[])
        )
      ))
    )`;
  }

  private buildBranchScopeSql(branchIds: string[]): Prisma.Sql {
    return Prisma.sql`(
      al."after"->>'branchId' = ANY(${branchIds}::text[])
      OR al."before"->>'branchId' = ANY(${branchIds}::text[])
      OR (al."entityType" = 'BRANCH' AND al."entityId" = ANY(${branchIds}::text[]))
      OR (al."entityType" = 'MEMBER_PROFILE' AND EXISTS (
        SELECT 1 FROM "MemberProfile" mp
        WHERE mp."id" = al."entityId" AND mp."branchId" = ANY(${branchIds}::text[])
      ))
      OR (al."entityType" = 'PRIVACY_SETTING' AND EXISTS (
        SELECT 1
        FROM "PrivacySetting" ps
        JOIN "MemberProfile" mp ON mp."id" = ps."profileId"
        WHERE ps."id" = al."entityId" AND mp."branchId" = ANY(${branchIds}::text[])
      ))
      OR (al."entityType" = 'RELATIONSHIP' AND (
        EXISTS (
          SELECT 1
          FROM "Relationship" r
          JOIN "MemberProfile" mp_from ON mp_from."id" = r."fromId"
          JOIN "MemberProfile" mp_to ON mp_to."id" = r."toId"
          WHERE r."id" = al."entityId"
            AND (mp_from."branchId" = ANY(${branchIds}::text[]) OR mp_to."branchId" = ANY(${branchIds}::text[]))
        )
        OR EXISTS (
          SELECT 1 FROM "MemberProfile" mp
          WHERE mp."branchId" = ANY(${branchIds}::text[])
            AND mp."id" IN (
              al."after"->>'fromId',
              al."after"->>'toId',
              al."before"->>'fromId',
              al."before"->>'toId'
            )
        )
      ))
      OR (al."entityType" = 'JOIN_REQUEST' AND EXISTS (
        SELECT 1 FROM "JoinRequest" jr
        WHERE jr."id" = al."entityId" AND jr."targetBranchId" = ANY(${branchIds}::text[])
      ))
      OR (al."entityType" = 'PROFILE_UPDATE_REQUEST' AND EXISTS (
        SELECT 1 FROM "ProfileUpdateRequest" pur
        WHERE pur."id" = al."entityId" AND pur."branchId" = ANY(${branchIds}::text[])
      ))
      OR (al."entityType" = 'INVITATION' AND EXISTS (
        SELECT 1
        FROM "Invitation" inv
        JOIN "MemberProfile" mp ON mp."id" = inv."targetProfileId"
        WHERE inv."id" = al."entityId" AND mp."branchId" = ANY(${branchIds}::text[])
      ))
      OR (al."entityType" = 'ROLE_ASSIGNMENT' AND EXISTS (
        SELECT 1 FROM "RoleAssignment" ra
        WHERE ra."id" = al."entityId" AND ra."branchId" = ANY(${branchIds}::text[])
      ))
      OR (al."entityType" = 'ACCOUNT' AND EXISTS (
        SELECT 1 FROM "MemberProfile" mp
        WHERE mp."branchId" = ANY(${branchIds}::text[])
          AND (
            mp."id" = al."after"->>'triggerProfileId'
            OR mp."id" = al."before"->>'triggerProfileId'
            OR mp."accountId" = al."entityId"
          )
      ))
    )`;
  }

  /**
   * Phạm vi tra cứu của Kỹ thuật viên (TECH_SUPPORT):
   * Chỉ giới hạn trong TECH_SUPPORT_AUDIT_ENTITY_TYPES VÀ phải thuộc các clanId được phân công (NFR-01).
   */
  private buildTechSupportScopeSql(techClanIds: string[]): Prisma.Sql {
    const allowedEntityTypes = [...TECH_SUPPORT_AUDIT_ENTITY_TYPES];
    return Prisma.sql`(
      al."entityType" = ANY(${allowedEntityTypes}::text[])
      AND (
        al."after"->>'clanId' = ANY(${techClanIds}::text[])
        OR al."before"->>'clanId' = ANY(${techClanIds}::text[])
        OR (al."entityType" = 'CLAN' AND al."entityId" = ANY(${techClanIds}::text[]))
        OR (al."entityType" = 'ROLE_ASSIGNMENT' AND EXISTS (
          SELECT 1 FROM "RoleAssignment" ra
          WHERE ra."id" = al."entityId" AND ra."clanId" = ANY(${techClanIds}::text[])
        ))
        OR (al."entityType" = 'ACCOUNT' AND (
          EXISTS (
            SELECT 1 FROM "MemberProfile" mp
            WHERE mp."clanId" = ANY(${techClanIds}::text[])
              AND (
                mp."id" = al."after"->>'triggerProfileId'
                OR mp."id" = al."before"->>'triggerProfileId'
                OR mp."accountId" = al."entityId"
              )
          )
          OR EXISTS (
            SELECT 1 FROM "AccountProfileLink" apl
            WHERE apl."accountId" = al."entityId" AND apl."clanId" = ANY(${techClanIds}::text[])
          )
          OR EXISTS (
            SELECT 1 FROM "RoleAssignment" ra
            WHERE ra."accountId" = al."entityId" AND ra."clanId" = ANY(${techClanIds}::text[])
          )
        ))
      )
    )`;
  }

  private parseDateBound(raw: string | undefined, bound: 'start' | 'end'): Date | undefined {
    const trimmed = raw?.trim();
    if (!trimmed) {
      return undefined;
    }
    const parsed = DATE_ONLY_REGEX.test(trimmed)
      ? new Date(bound === 'end' ? `${trimmed}T23:59:59.999Z` : `${trimmed}T00:00:00.000Z`)
      : new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException('Giá trị thời gian lọc (from/to) không hợp lệ');
    }
    return parsed;
  }

  private formatAuditRow(
    row: AuditLogRow,
    actorMap: Map<string, { id: string; accountCode: string }>,
  ) {
    return {
      ...row,
      before: redactAuditPayload(row.before),
      after: redactAuditPayload(row.after),
      actor: row.actorId ? (actorMap.get(row.actorId) ?? null) : null,
    };
  }

  private async loadActorSummaryMap(actorIds: Array<string | null>) {
    const uniqueIds = Array.from(
      new Set(actorIds.filter((id): id is string => typeof id === 'string' && id.length > 0)),
    );
    if (uniqueIds.length === 0) {
      return new Map<string, { id: string; accountCode: string }>();
    }

    const actors = await this.prisma.account.findMany({
      where: { id: { in: uniqueIds } },
      select: ACTOR_SUMMARY_SELECT,
    });

    return new Map(actors.map((a) => [a.id, a]));
  }
}
