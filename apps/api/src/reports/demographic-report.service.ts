import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CalendarType,
  Gender,
  MemberStatus,
  Prisma,
  RelationType,
  RoleType,
  VisibilityScope,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import {
  getTodayVietnamDateKey,
  resolveMemberClanId,
  toUtcDateKey,
} from '../genealogy/genealogy.helpers';
import { ANONYMOUS_PROFILE_NAME } from '../genealogy/profile-privacy.mapper';
import { convertLunarToSolar } from '../events/lunar-calendar';
import { PrismaService } from '../prisma/prisma.service';
import { CsvCell, toCsv } from './csv';
import {
  DEMOGRAPHIC_GENDER_BUCKETS,
  DemographicBirthItemDto,
  DemographicBranchGroupDto,
  DemographicGenderBucketDto,
  DemographicGenderGroupDto,
  DemographicGenerationGroupDto,
  DemographicMarriageItemDto,
  DemographicMarriageSpouseDto,
  DemographicMonthChangeDto,
  DemographicReportDto,
  DemographicReportQueryDto,
  DemographicScopeDto,
  DemographicStatusFilterDto,
} from './demographic-report.dto';
import { formatDateKey, formatTimestamp, ReportFile } from './report-file';
import { REPORT_AUDIT_ENTITY_TYPE } from './report-scope.service';

const MAX_JSON_CHANGE_ITEMS = 500;
const MAX_EXPORT_CHANGE_ITEMS = 5000;

const UNASSIGNED_BRANCH_LABEL = 'Chưa phân chi';
const UNKNOWN_GENERATION_LABEL = 'Chưa rõ thế hệ';

const GENDER_LABELS: Record<DemographicGenderBucketDto, string> = {
  MALE: 'Nam',
  FEMALE: 'Nữ',
  OTHER: 'Khác',
  UNKNOWN: 'Chưa rõ',
};

const STATUS_FILTER_LABELS: Record<DemographicStatusFilterDto, string> = {
  ALL: 'Tất cả (còn sống & đã mất)',
  ALIVE: 'Còn sống',
  DECEASED: 'Đã mất',
};

const COUNTING_RULE =
  'Tổng nhân khẩu đếm theo hồ sơ thành viên chính thức (kể cả chưa có tài khoản), không đếm tài khoản và không đếm yêu cầu đang chờ duyệt. ' +
  'Hồ sơ đã xóa mềm/khuyết danh (REMOVED) được tách riêng theo BR-13, không cộng vào tổng chính thức và được che tên trong danh sách kết hôn. ' +
  'Biến động mới sinh tính theo ngày sinh thực tế (birthDate), mới kết hôn tính theo ngày kết hôn của quan hệ vợ/chồng đang hiệu lực (Relationship SPOUSE.startDate), qua đời tính theo ngày mất (deathDate) — không dùng ngày tạo tài khoản. ' +
  'Danh sách mới sinh và thống kê theo tháng (byMonth.birthCount) của Trưởng chi che hồ sơ có birthDateScope = PRIVATE; số ẩn được báo riêng ở hiddenBirthCount; ngày mất âm lịch được quy đổi sang dương lịch trước khi xét năm. ' +
  'Các bản ghi chưa có ngày được đếm riêng ở mục thiếu ngày và không gán vào năm báo cáo.';

const SPOUSE_SELECT = {
  id: true,
  fullName: true,
  gender: true,
  generation: true,
  branchId: true,
  status: true,
  branch: { select: { name: true } },
} satisfies Prisma.MemberProfileSelect;

type SpouseRecord = Prisma.MemberProfileGetPayload<{ select: typeof SPOUSE_SELECT }>;

interface ResolvedDemographicScope {
  clanId: string;
  scope: DemographicScopeDto;
  branchId: string | null;
  branchName: string | null;
  scopeLabel: string;
  managedBranchIds: string[];
  targetBranchIds: string[] | null;
  /** Chi đại diện ghi vào AuditLog (null khi xem toàn họ hoặc gộp nhiều chi). */
  auditBranchId: string | null;
}

interface BranchAccumulator {
  branchId: string | null;
  branchName: string;
  count: number;
  maleCount: number;
  femaleCount: number;
  otherCount: number;
  aliveCount: number;
  deceasedCount: number;
  linkedAccountCount: number;
}

function normalizeGenderBucket(gender: Gender | null | undefined): DemographicGenderBucketDto {
  if (gender === Gender.MALE || gender === Gender.FEMALE || gender === Gender.OTHER) {
    return gender;
  }
  return 'UNKNOWN';
}

function roundPercent(count: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((count * 1000) / total) / 10;
}

function mapSpouseDto(profile: SpouseRecord): DemographicMarriageSpouseDto {
  if (profile.status === MemberStatus.REMOVED) {
    return {
      profileId: null,
      fullName: ANONYMOUS_PROFILE_NAME,
      gender: null,
      generation: null,
      branchId: null,
      branchName: null,
      status: MemberStatus.REMOVED,
      isAnonymous: true,
    };
  }

  return {
    profileId: profile.id,
    fullName: profile.fullName,
    gender: profile.gender,
    generation: profile.generation ?? null,
    branchId: profile.branchId ?? null,
    branchName: profile.branch?.name ?? null,
    status: profile.status,
    isAnonymous: false,
  };
}

/**
 * B2-13 (UC-36 / FR-42, FR-43, US-35, SSD-11):
 * Báo cáo nhân khẩu và biến động mới sinh / mới kết hôn theo phạm vi quyền, trạng thái sống và năm.
 * - Đọc toàn bộ trong một transaction `RepeatableRead` để đảm bảo số liệu nhất quán (Ngoại lệ E3).
 * - Đếm hồ sơ thành viên chính thức (kể cả chưa có tài khoản), tách riêng tài khoản và hồ sơ `REMOVED` (BR-13).
 * - Mới sinh dùng `MemberProfile.birthDate`, mới kết hôn dùng `Relationship(SPOUSE).startDate`,
 *   không dùng `createdAt`; bản ghi thiếu ngày thống kê riêng.
 */
@Injectable()
export class DemographicReportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PolicyService,
    private readonly audit: AuditService,
  ) {}

  async getReport(
    user: AuthUser,
    query: DemographicReportQueryDto = {},
  ): Promise<DemographicReportDto> {
    return (await this.build(user, query, MAX_JSON_CHANGE_ITEMS)).report;
  }

  async exportCsv(
    user: AuthUser,
    query: DemographicReportQueryDto = {},
  ): Promise<ReportFile> {
    const { scope, report } = await this.build(user, query, MAX_EXPORT_CHANGE_ITEMS);

    await this.audit.log({
      actorId: user.id,
      action: 'EXPORT_DEMOGRAPHIC_REPORT',
      entityType: REPORT_AUDIT_ENTITY_TYPE,
      entityId: scope.clanId,
      after: {
        clanId: scope.clanId,
        branchId: scope.auditBranchId,
        scope: scope.scope,
        status: report.statusFilter,
        year: report.year,
        format: 'csv',
        totalProfiles: report.summary.totalProfiles,
        birthCount: report.changes.birthCount,
        marriageCount: report.changes.marriageCount,
      },
    });

    const rows: CsvCell[][] = [
      ['Báo cáo nhân khẩu và biến động'],
      ['Phạm vi', report.scopeLabel],
      ['Trạng thái sống', STATUS_FILTER_LABELS[report.statusFilter]],
      ['Năm báo cáo', report.year],
      ['Thời điểm xuất', formatTimestamp(report.generatedAt)],
      ['Quy tắc tính', report.countingRule],
      [],
      ['Tổng quan nhân khẩu', 'Số lượng'],
      ['Tổng hồ sơ chính thức (khớp bộ lọc)', report.summary.totalProfiles],
      ['Hồ sơ còn sống (trong tập lọc)', report.summary.aliveCount],
      ['Hồ sơ đã mất (trong tập lọc)', report.summary.deceasedCount],
      ['Hồ sơ đã liên kết tài khoản', report.summary.linkedAccountCount],
      ['Hồ sơ chưa có tài khoản', report.summary.unlinkedProfileCount],
      ['Hồ sơ chưa rõ thế hệ', report.summary.unknownGenerationCount],
      ['Hồ sơ đã xóa mềm / khuyết danh (toàn phạm vi)', report.summary.removedCount],
      ['Số chi phái trong phạm vi', report.summary.branchCount],
      ['Đời cao nhất', report.summary.maxGeneration],
      [],
      ['Phân bố theo giới tính', 'Số lượng', 'Còn sống', 'Đã mất', 'Tỷ lệ (%)'],
      ...report.byGender.map((g) => [g.label, g.count, g.aliveCount, g.deceasedCount, g.percentage]),
      [],
      ['Phân bố theo thế hệ', 'Tổng', 'Nam', 'Nữ', 'Khác', 'Còn sống', 'Đã mất'],
      ...report.byGeneration.map((gen) => [
        gen.label,
        gen.count,
        gen.maleCount,
        gen.femaleCount,
        gen.otherCount,
        gen.aliveCount,
        gen.deceasedCount,
      ]),
      [],
      [
        'Phân bố theo chi phái',
        'Tổng',
        'Nam',
        'Nữ',
        'Khác',
        'Còn sống',
        'Đã mất',
        'Có tài khoản',
        'Chưa tài khoản',
      ],
      ...report.byBranch.map((br) => [
        br.branchName,
        br.count,
        br.maleCount,
        br.femaleCount,
        br.otherCount,
        br.aliveCount,
        br.deceasedCount,
        br.linkedAccountCount,
        br.unlinkedProfileCount,
      ]),
      [],
      [`Tổng hợp biến động năm ${report.year}`, 'Số lượng'],
      ['Mới sinh trong năm', report.changes.birthCount],
      ['Mới sinh bị che theo quyền riêng tư ngày sinh', report.changes.hiddenBirthCount],
      ['Mới kết hôn trong năm', report.changes.marriageCount],
      ['Qua đời trong năm', report.changes.deathCount],
      ['Hồ sơ chưa có ngày sinh', report.changes.missingBirthDateCount],
      ['Quan hệ vợ/chồng chưa có ngày kết hôn', report.changes.missingMarriageDateCount],
      ['Hồ sơ đã mất chưa có ngày mất', report.changes.missingDeathDateCount],
      [],
      ['Biến động theo tháng', 'Mới sinh', 'Mới kết hôn'],
      ...report.changes.byMonth.map((m) => [m.label, m.birthCount, m.marriageCount]),
      [],
      [
        `Danh sách mới sinh năm ${report.year}${report.changes.birthsTruncated ? ` (hiển thị tối đa ${MAX_EXPORT_CHANGE_ITEMS} dòng)` : ''}`,
      ],
      ['Họ tên', 'Giới tính', 'Ngày sinh', 'Thế hệ', 'Chi', 'Trạng thái', 'Có tài khoản'],
      ...report.changes.births.map((item) => [
        item.fullName,
        GENDER_LABELS[normalizeGenderBucket(item.gender)],
        formatDateKey(item.birthDate),
        item.generation === null ? UNKNOWN_GENERATION_LABEL : `Đời ${item.generation}`,
        item.branchName ?? UNASSIGNED_BRANCH_LABEL,
        item.status === MemberStatus.ALIVE ? 'Còn sống' : 'Đã mất',
        item.hasAccount ? 'Có' : 'Chưa',
      ]),
      [],
      [
        `Danh sách mới kết hôn năm ${report.year}${report.changes.marriagesTruncated ? ` (hiển thị tối đa ${MAX_EXPORT_CHANGE_ITEMS} dòng)` : ''}`,
      ],
      ['Ngày kết hôn', 'Vợ / Chồng 1', 'Chi 1', 'Thế hệ 1', 'Vợ / Chồng 2', 'Chi 2', 'Thế hệ 2'],
      ...report.changes.marriages.map((item) => [
        formatDateKey(item.marriageDate),
        item.spouseA.fullName,
        item.spouseA.isAnonymous ? '' : (item.spouseA.branchName ?? UNASSIGNED_BRANCH_LABEL),
        item.spouseA.isAnonymous
          ? ''
          : item.spouseA.generation === null
            ? UNKNOWN_GENERATION_LABEL
            : `Đời ${item.spouseA.generation}`,
        item.spouseB.fullName,
        item.spouseB.isAnonymous ? '' : (item.spouseB.branchName ?? UNASSIGNED_BRANCH_LABEL),
        item.spouseB.isAnonymous
          ? ''
          : item.spouseB.generation === null
            ? UNKNOWN_GENERATION_LABEL
            : `Đời ${item.spouseB.generation}`,
      ]),
    ];

    return {
      fileName: `bao-cao-nhan-khau_${report.year}.csv`,
      content: toCsv(rows),
    };
  }

  private async resolveManagedBranchScope(
    clanId: string,
    managedBranchIds: string[],
  ): Promise<ResolvedDemographicScope> {
    if (managedBranchIds.length === 1) {
      const branch = await this.prisma.branch.findUnique({
        where: { id: managedBranchIds[0] },
        select: { id: true, clanId: true, name: true },
      });
      if (!branch || branch.clanId !== clanId) {
        throw new NotFoundException('Không tìm thấy chi phái trong dòng họ');
      }
      return {
        clanId,
        scope: 'BRANCH',
        branchId: branch.id,
        branchName: branch.name,
        scopeLabel: branch.name,
        managedBranchIds,
        targetBranchIds: [branch.id],
        auditBranchId: branch.id,
      };
    }

    return {
      clanId,
      scope: 'BRANCH',
      branchId: null,
      branchName: null,
      scopeLabel: 'Các chi được quản lý',
      managedBranchIds,
      targetBranchIds: managedBranchIds,
      auditBranchId: null,
    };
  }

  private async resolveScope(
    user: AuthUser,
    query: DemographicReportQueryDto,
  ): Promise<ResolvedDemographicScope> {
    const clanId = resolveMemberClanId(this.policy, user);
    const isClanHead = this.policy.isClanHead(user, clanId);
    const managedBranchIds = Array.from(
      new Set(
        user.roles
          .filter((r) => r.clanId === clanId && r.type === RoleType.BRANCH_HEAD && r.branchId)
          .map((r) => r.branchId!),
      ),
    );

    if (!isClanHead && managedBranchIds.length === 0) {
      throw new ForbiddenException(
        'Chỉ Trưởng họ hoặc Trưởng chi mới có quyền xem báo cáo nhân khẩu và biến động',
      );
    }

    if (query.scope === 'CLAN') {
      if (query.branchId !== undefined) {
        throw new BadRequestException(
          'Không được truyền branchId khi lọc phạm vi Toàn họ (CLAN)',
        );
      }
      if (!isClanHead) {
        throw new ForbiddenException(
          'Trưởng chi chỉ được xem báo cáo nhân khẩu trong phạm vi chi mình quản lý',
        );
      }
      return {
        clanId,
        scope: 'CLAN',
        branchId: null,
        branchName: null,
        scopeLabel: 'Toàn họ',
        managedBranchIds,
        targetBranchIds: null,
        auditBranchId: null,
      };
    }

    if (query.branchId) {
      const branch = await this.prisma.branch.findUnique({
        where: { id: query.branchId },
        select: { id: true, clanId: true, name: true },
      });
      if (!branch || branch.clanId !== clanId) {
        throw new NotFoundException('Không tìm thấy chi phái trong dòng họ');
      }
      if (!isClanHead && !managedBranchIds.includes(branch.id)) {
        throw new ForbiddenException('Bạn không có quyền xem báo cáo nhân khẩu của chi khác');
      }
      return {
        clanId,
        scope: 'BRANCH',
        branchId: branch.id,
        branchName: branch.name,
        scopeLabel: branch.name,
        managedBranchIds,
        targetBranchIds: [branch.id],
        auditBranchId: branch.id,
      };
    }

    if (query.scope === 'BRANCH') {
      if (isClanHead) {
        throw new BadRequestException('Vui lòng chọn branchId khi lọc phạm vi theo chi (BRANCH)');
      }
      return this.resolveManagedBranchScope(clanId, managedBranchIds);
    }

    // Mặc định (không truyền scope & branchId)
    if (isClanHead) {
      return {
        clanId,
        scope: 'CLAN',
        branchId: null,
        branchName: null,
        scopeLabel: 'Toàn họ',
        managedBranchIds,
        targetBranchIds: null,
        auditBranchId: null,
      };
    }

    return this.resolveManagedBranchScope(clanId, managedBranchIds);
  }

  private async build(
    user: AuthUser,
    query: DemographicReportQueryDto,
    maxChangeItems: number,
  ): Promise<{ scope: ResolvedDemographicScope; report: DemographicReportDto }> {
    const scope = await this.resolveScope(user, query);
    const isClanHead = this.policy.isClanHead(user, scope.clanId);
    const viewerOwnedProfileIds = Array.from(
      new Set(
        [
          user.profileId ?? null,
          ...user.profileLinks.filter((l) => l.clanId === scope.clanId).map((l) => l.profileId),
        ].filter((id): id is string => Boolean(id)),
      ),
    );
    const statusFilter: DemographicStatusFilterDto = query.status ?? 'ALL';
    const yearDefaulted = query.year === undefined;
    const year = query.year ?? Number(getTodayVietnamDateKey().slice(0, 4));

    // Cột birthDate, deathDate, Relationship.startDate là @db.Date nên luôn so sánh biên UTC 00:00.
    const yearStart = new Date(Date.UTC(year, 0, 1));
    const yearEndExclusive = new Date(Date.UTC(year + 1, 0, 1));
    const lunarDeathWindowStart = new Date(Date.UTC(year - 1, 0, 1));
    const yearStartKey = toUtcDateKey(yearStart);
    const yearEndKey = toUtcDateKey(yearEndExclusive);

    const scopeProfileBaseWhere: Prisma.MemberProfileWhereInput = {
      clanId: scope.clanId,
      ...(scope.targetBranchIds ? { branchId: { in: scope.targetBranchIds } } : {}),
    };

    const activeStatuses: MemberStatus[] =
      statusFilter === 'ALIVE'
        ? [MemberStatus.ALIVE]
        : statusFilter === 'DECEASED'
          ? [MemberStatus.DECEASED]
          : [MemberStatus.ALIVE, MemberStatus.DECEASED];

    const filteredProfileWhere: Prisma.MemberProfileWhereInput = {
      ...scopeProfileBaseWhere,
      status: { in: activeStatuses },
    };

    const visibleBirthWhere: Prisma.MemberProfileWhereInput = isClanHead
      ? {
          ...filteredProfileWhere,
          birthDate: { gte: yearStart, lt: yearEndExclusive },
        }
      : {
          ...filteredProfileWhere,
          birthDate: { gte: yearStart, lt: yearEndExclusive },
          OR: [
            { privacy: { is: null } },
            { privacy: { is: { birthDateScope: { not: VisibilityScope.PRIVATE } } } },
            { accountId: user.id },
            ...(viewerOwnedProfileIds.length > 0 ? [{ id: { in: viewerOwnedProfileIds } }] : []),
          ],
        };

    const marriageBaseWhere: Prisma.RelationshipWhereInput = {
      type: RelationType.SPOUSE,
      active: true,
      from: { clanId: scope.clanId },
      to: { clanId: scope.clanId },
      OR: [{ from: filteredProfileWhere }, { to: filteredProfileWhere }],
    };

    const statusSqlList = Prisma.join(
      activeStatuses.map((status) => Prisma.sql`${status}::"MemberStatus"`),
    );
    const branchFilterSql = (alias: 'mp' | 'pf' | 'pt') =>
      scope.targetBranchIds
        ? Prisma.sql`AND ${Prisma.raw(alias)}."branchId" IN (${Prisma.join(scope.targetBranchIds)})`
        : Prisma.empty;
    const profileMatchSql = (alias: 'pf' | 'pt') =>
      Prisma.sql`(${Prisma.raw(alias)}."clanId" = ${scope.clanId} AND ${Prisma.raw(alias)}."status" IN (${statusSqlList}) ${branchFilterSql(alias)})`;
    const birthPrivacySql = isClanHead
      ? Prisma.empty
      : viewerOwnedProfileIds.length > 0
        ? Prisma.sql`AND (ps."profileId" IS NULL OR ps."birthDateScope" <> 'PRIVATE'::"VisibilityScope" OR mp."accountId" = ${user.id} OR mp."id" IN (${Prisma.join(viewerOwnedProfileIds)}))`
        : Prisma.sql`AND (ps."profileId" IS NULL OR ps."birthDateScope" <> 'PRIVATE'::"VisibilityScope" OR mp."accountId" = ${user.id})`;
    const missingDeathDateAggSql =
      statusFilter === 'ALIVE'
        ? Prisma.sql`0::int`
        : Prisma.sql`COUNT(*) FILTER (WHERE mp."status" = 'DECEASED'::"MemberStatus" AND mp."deathDate" IS NULL)::int`;
    const hiddenBirthConditionSql =
      viewerOwnedProfileIds.length > 0
        ? Prisma.sql`ps."birthDateScope" = 'PRIVATE'::"VisibilityScope" AND (mp."accountId" IS NULL OR mp."accountId" <> ${user.id}) AND mp."id" NOT IN (${Prisma.join(viewerOwnedProfileIds)})`
        : Prisma.sql`ps."birthDateScope" = 'PRIVATE'::"VisibilityScope" AND (mp."accountId" IS NULL OR mp."accountId" <> ${user.id})`;
    const hiddenBirthAggSql = isClanHead
      ? Prisma.sql`0::int`
      : Prisma.sql`COUNT(*) FILTER (WHERE mp."birthDate" >= ${yearStart}::date AND mp."birthDate" < ${yearEndExclusive}::date AND ${hiddenBirthConditionSql})::int`;

    const snapshot = await this.prisma.$transaction(
      async (tx) => {
        const branches = await tx.branch.findMany({
          where: {
            clanId: scope.clanId,
            ...(scope.targetBranchIds ? { id: { in: scope.targetBranchIds } } : {}),
          },
          select: { id: true, name: true },
          orderBy: { name: 'asc' },
        });

        const scopeStatusGroups = await tx.memberProfile.groupBy({
          by: ['status'],
          where: scopeProfileBaseWhere,
          _count: { _all: true },
        });

        const profileBreakdownGroups = await tx.memberProfile.groupBy({
          by: ['branchId', 'generation', 'gender', 'status'],
          where: filteredProfileWhere,
          _count: { _all: true },
        });

        const linkedAccountGroups = await tx.memberProfile.groupBy({
          by: ['branchId'],
          where: {
            ...filteredProfileWhere,
            OR: [{ accountId: { not: null } }, { accountProfileLink: { isNot: null } }],
          },
          _count: { _all: true },
        });

        const [profileChangeCountRow] = await tx.$queryRaw<
          Array<{
            missingBirthDateCount: number;
            missingDeathDateCount: number;
            hiddenBirthCount: number;
          }>
        >(Prisma.sql`
          SELECT
            COUNT(*) FILTER (WHERE mp."birthDate" IS NULL)::int AS "missingBirthDateCount",
            ${missingDeathDateAggSql} AS "missingDeathDateCount",
            ${hiddenBirthAggSql} AS "hiddenBirthCount"
          FROM "MemberProfile" mp
          LEFT JOIN "PrivacySetting" ps ON ps."profileId" = mp."id"
          WHERE mp."clanId" = ${scope.clanId}
            AND mp."status" IN (${statusSqlList})
            ${branchFilterSql('mp')}
        `);

        const missingBirthDateCount = Number(profileChangeCountRow?.missingBirthDateCount ?? 0);
        const missingDeathDateCount = Number(profileChangeCountRow?.missingDeathDateCount ?? 0);
        const hiddenBirthCount = Number(profileChangeCountRow?.hiddenBirthCount ?? 0);

        const deathRows =
          statusFilter === 'ALIVE'
            ? []
            : await tx.memberProfile.findMany({
                where: {
                  ...filteredProfileWhere,
                  status: MemberStatus.DECEASED,
                  OR: [
                    {
                      AND: [
                        { OR: [{ deathCalendar: CalendarType.SOLAR }, { deathCalendar: null }] },
                        { deathDate: { gte: yearStart, lt: yearEndExclusive } },
                      ],
                    },
                    {
                      deathCalendar: CalendarType.LUNAR,
                      deathDate: { gte: lunarDeathWindowStart, lt: yearEndExclusive },
                    },
                  ],
                },
                select: {
                  id: true,
                  deathDate: true,
                  deathCalendar: true,
                },
                orderBy: [{ deathDate: 'asc' }, { id: 'asc' }],
              });

        const birthMonthSqlRows = await tx.$queryRaw<Array<{ month: number; count: number }>>(
          Prisma.sql`
            SELECT EXTRACT(MONTH FROM mp."birthDate")::int AS month, COUNT(*)::int AS count
            FROM "MemberProfile" mp
            LEFT JOIN "PrivacySetting" ps ON ps."profileId" = mp."id"
            WHERE mp."clanId" = ${scope.clanId}
              AND mp."status" IN (${statusSqlList})
              ${branchFilterSql('mp')}
              AND mp."birthDate" >= ${yearStart}::date
              AND mp."birthDate" < ${yearEndExclusive}::date
              ${birthPrivacySql}
            GROUP BY 1
          `,
        );

        const birthRows = await tx.memberProfile.findMany({
          where: visibleBirthWhere,
          select: {
            id: true,
            fullName: true,
            gender: true,
            birthDate: true,
            generation: true,
            branchId: true,
            status: true,
            accountId: true,
            accountProfileLink: { select: { id: true } },
            branch: { select: { name: true } },
          },
          orderBy: [{ birthDate: 'asc' }, { fullName: 'asc' }, { id: 'asc' }],
          take: maxChangeItems + 1,
        });

        const missingMarriageSqlRows = await tx.$queryRaw<Array<{ count: number }>>(
          Prisma.sql`
            SELECT COUNT(DISTINCT (LEAST(r."fromId", r."toId"), GREATEST(r."fromId", r."toId")))::int AS count
            FROM "Relationship" r
            INNER JOIN "MemberProfile" pf ON pf."id" = r."fromId"
            INNER JOIN "MemberProfile" pt ON pt."id" = r."toId"
            WHERE r."type" = 'SPOUSE'::"RelationType"
              AND r."active" = true
              AND r."startDate" IS NULL
              AND pf."clanId" = ${scope.clanId}
              AND pt."clanId" = ${scope.clanId}
              AND (${profileMatchSql('pf')} OR ${profileMatchSql('pt')})
          `,
        );

        const marriageMonthSqlRows = await tx.$queryRaw<Array<{ month: number; count: number }>>(
          Prisma.sql`
            SELECT EXTRACT(MONTH FROM sub."startDate")::int AS month, COUNT(*)::int AS count
            FROM (
              SELECT DISTINCT ON (LEAST(r."fromId", r."toId"), GREATEST(r."fromId", r."toId"))
                r."startDate"
              FROM "Relationship" r
              INNER JOIN "MemberProfile" pf ON pf."id" = r."fromId"
              INNER JOIN "MemberProfile" pt ON pt."id" = r."toId"
              WHERE r."type" = 'SPOUSE'::"RelationType"
                AND r."active" = true
                AND r."startDate" >= ${yearStart}::date
                AND r."startDate" < ${yearEndExclusive}::date
                AND pf."clanId" = ${scope.clanId}
                AND pt."clanId" = ${scope.clanId}
                AND (${profileMatchSql('pf')} OR ${profileMatchSql('pt')})
              ORDER BY LEAST(r."fromId", r."toId"), GREATEST(r."fromId", r."toId"), r."startDate" ASC, r."id" ASC
            ) sub
            GROUP BY 1
          `,
        );

        const marriageRows = await tx.relationship.findMany({
          where: {
            ...marriageBaseWhere,
            startDate: { gte: yearStart, lt: yearEndExclusive },
          },
          select: {
            id: true,
            startDate: true,
            from: { select: SPOUSE_SELECT },
            to: { select: SPOUSE_SELECT },
          },
          orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
          take: maxChangeItems * 2 + 1,
        });

        return {
          branches,
          scopeStatusGroups,
          profileBreakdownGroups,
          linkedAccountGroups,
          missingBirthDateCount,
          missingDeathDateCount,
          deathRows,
          hiddenBirthCount,
          birthMonthSqlRows,
          birthRows,
          missingMarriageDateCount: Number(missingMarriageSqlRows[0]?.count ?? 0),
          marriageMonthSqlRows,
          marriageRows,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );

    // 1. Tổng toàn phạm vi (không phụ thuộc statusFilter)
    let scopeAlive = 0;
    let scopeDeceased = 0;
    let scopeRemoved = 0;
    for (const row of snapshot.scopeStatusGroups) {
      if (row.status === MemberStatus.ALIVE) scopeAlive += row._count._all;
      else if (row.status === MemberStatus.DECEASED) scopeDeceased += row._count._all;
      else if (row.status === MemberStatus.REMOVED) scopeRemoved += row._count._all;
    }

    // 2. Tổng hợp giới tính, thế hệ và chi phái từ groupBy
    let totalProfiles = 0;
    let aliveCount = 0;
    let deceasedCount = 0;
    let maxGeneration = 0;
    let unknownGenerationCount = 0;

    const genderBuckets = new Map<
      DemographicGenderBucketDto,
      { count: number; aliveCount: number; deceasedCount: number }
    >();
    for (const bucket of DEMOGRAPHIC_GENDER_BUCKETS) {
      genderBuckets.set(bucket, { count: 0, aliveCount: 0, deceasedCount: 0 });
    }

    const generationBuckets = new Map<
      number | null,
      {
        generation: number | null;
        count: number;
        maleCount: number;
        femaleCount: number;
        otherCount: number;
        aliveCount: number;
        deceasedCount: number;
      }
    >();

    const branchBuckets = new Map<string | null, BranchAccumulator>();
    for (const branch of snapshot.branches) {
      branchBuckets.set(branch.id, {
        branchId: branch.id,
        branchName: branch.name,
        count: 0,
        maleCount: 0,
        femaleCount: 0,
        otherCount: 0,
        aliveCount: 0,
        deceasedCount: 0,
        linkedAccountCount: 0,
      });
    }

    for (const row of snapshot.profileBreakdownGroups) {
      const count = row._count._all;
      const isAlive = row.status === MemberStatus.ALIVE;
      const isDeceased = row.status === MemberStatus.DECEASED;
      const genderBucket = normalizeGenderBucket(row.gender);

      totalProfiles += count;
      if (isAlive) aliveCount += count;
      if (isDeceased) deceasedCount += count;

      const gAcc = genderBuckets.get(genderBucket)!;
      gAcc.count += count;
      if (isAlive) gAcc.aliveCount += count;
      if (isDeceased) gAcc.deceasedCount += count;

      const genKey = row.generation ?? null;
      if (genKey === null) {
        unknownGenerationCount += count;
      } else if (genKey > maxGeneration) {
        maxGeneration = genKey;
      }
      let genAcc = generationBuckets.get(genKey);
      if (!genAcc) {
        genAcc = {
          generation: genKey,
          count: 0,
          maleCount: 0,
          femaleCount: 0,
          otherCount: 0,
          aliveCount: 0,
          deceasedCount: 0,
        };
        generationBuckets.set(genKey, genAcc);
      }
      genAcc.count += count;
      if (row.gender === Gender.MALE) genAcc.maleCount += count;
      else if (row.gender === Gender.FEMALE) genAcc.femaleCount += count;
      else genAcc.otherCount += count;
      if (isAlive) genAcc.aliveCount += count;
      if (isDeceased) genAcc.deceasedCount += count;

      const brKey = row.branchId ?? null;
      let brAcc = branchBuckets.get(brKey);
      if (!brAcc) {
        brAcc = {
          branchId: brKey,
          branchName: brKey === null ? UNASSIGNED_BRANCH_LABEL : brKey,
          count: 0,
          maleCount: 0,
          femaleCount: 0,
          otherCount: 0,
          aliveCount: 0,
          deceasedCount: 0,
          linkedAccountCount: 0,
        };
        branchBuckets.set(brKey, brAcc);
      }
      brAcc.count += count;
      if (row.gender === Gender.MALE) brAcc.maleCount += count;
      else if (row.gender === Gender.FEMALE) brAcc.femaleCount += count;
      else brAcc.otherCount += count;
      if (isAlive) brAcc.aliveCount += count;
      if (isDeceased) brAcc.deceasedCount += count;
    }

    let linkedAccountCount = 0;
    for (const row of snapshot.linkedAccountGroups) {
      const count = row._count._all;
      linkedAccountCount += count;
      const brKey = row.branchId ?? null;
      const brAcc = branchBuckets.get(brKey);
      if (brAcc) {
        brAcc.linkedAccountCount += count;
      }
    }

    const byGender: DemographicGenderGroupDto[] = DEMOGRAPHIC_GENDER_BUCKETS.map((gender) => {
      const bucket = genderBuckets.get(gender)!;
      return {
        gender,
        label: GENDER_LABELS[gender],
        count: bucket.count,
        aliveCount: bucket.aliveCount,
        deceasedCount: bucket.deceasedCount,
        percentage: roundPercent(bucket.count, totalProfiles),
      };
    });

    const byGeneration: DemographicGenerationGroupDto[] = Array.from(generationBuckets.values())
      .sort((a, b) => {
        if (a.generation === null) return 1;
        if (b.generation === null) return -1;
        return a.generation - b.generation;
      })
      .map((item) => ({
        ...item,
        label: item.generation === null ? UNKNOWN_GENERATION_LABEL : `Đời ${item.generation}`,
      }));

    const byBranch: DemographicBranchGroupDto[] = Array.from(branchBuckets.values())
      .sort((a, b) => {
        if (a.branchId === null) return 1;
        if (b.branchId === null) return -1;
        return a.branchName.localeCompare(b.branchName, 'vi');
      })
      .map((item) => ({
        branchId: item.branchId,
        branchName: item.branchName,
        count: item.count,
        maleCount: item.maleCount,
        femaleCount: item.femaleCount,
        otherCount: item.otherCount,
        aliveCount: item.aliveCount,
        deceasedCount: item.deceasedCount,
        linkedAccountCount: item.linkedAccountCount,
        unlinkedProfileCount: Math.max(item.count - item.linkedAccountCount, 0),
      }));

    // 3. Biến động mới sinh & mới kết hôn trong năm
    const births: DemographicBirthItemDto[] = snapshot.birthRows
      .filter((row) => row.birthDate !== null)
      .slice(0, maxChangeItems)
      .map((row) => ({
        profileId: row.id,
        fullName: row.fullName,
        gender: row.gender,
        birthDate: toUtcDateKey(row.birthDate!),
        generation: row.generation ?? null,
        branchId: row.branchId ?? null,
        branchName: row.branch?.name ?? null,
        status: row.status,
        hasAccount: row.accountId !== null || row.accountProfileLink !== null,
      }));

    const seenMarriagePairs = new Set<string>();
    const allDeduplicatedMarriages: DemographicMarriageItemDto[] = [];
    for (const row of snapshot.marriageRows) {
      if (!row.startDate) continue;
      const canonicalPair = [row.from.id, row.to.id].sort().join(':');
      if (seenMarriagePairs.has(canonicalPair)) continue;
      seenMarriagePairs.add(canonicalPair);
      allDeduplicatedMarriages.push({
        relationshipId: row.id,
        marriageDate: toUtcDateKey(row.startDate),
        spouseA: mapSpouseDto(row.from),
        spouseB: mapSpouseDto(row.to),
      });
    }
    const marriages = allDeduplicatedMarriages.slice(0, maxChangeItems);

    let deathCount = 0;
    for (const row of snapshot.deathRows) {
      if (!row.deathDate) continue;
      let solarDeathDateKey: string;
      if (row.deathCalendar === CalendarType.LUNAR) {
        const lunarYear = row.deathDate.getUTCFullYear();
        const lunarMonth = row.deathDate.getUTCMonth() + 1;
        const lunarDay = row.deathDate.getUTCDate();
        let converted = convertLunarToSolar(lunarDay, lunarMonth, lunarYear, false);
        if (!converted && lunarDay === 30) {
          converted = convertLunarToSolar(29, lunarMonth, lunarYear, false);
        }
        if (!converted) continue;
        solarDeathDateKey = converted;
      } else {
        solarDeathDateKey = toUtcDateKey(row.deathDate);
      }
      if (solarDeathDateKey >= yearStartKey && solarDeathDateKey < yearEndKey) {
        deathCount += 1;
      }
    }

    const monthBirthCounts = Array.from({ length: 12 }, () => 0);
    let visibleBirthTotal = 0;
    for (const row of snapshot.birthMonthSqlRows) {
      const monthIdx = Number(row.month) - 1;
      const count = Number(row.count);
      if (monthIdx >= 0 && monthIdx < 12) {
        monthBirthCounts[monthIdx] += count;
        visibleBirthTotal += count;
      }
    }

    const monthMarriageCounts = Array.from({ length: 12 }, () => 0);
    let marriageCount = 0;
    for (const row of snapshot.marriageMonthSqlRows) {
      const monthIdx = Number(row.month) - 1;
      const count = Number(row.count);
      if (monthIdx >= 0 && monthIdx < 12) {
        monthMarriageCounts[monthIdx] += count;
        marriageCount += count;
      }
    }

    const birthCount = visibleBirthTotal + snapshot.hiddenBirthCount;
    const birthsTruncated = visibleBirthTotal > maxChangeItems;
    const marriagesTruncated = marriageCount > maxChangeItems;

    const byMonth: DemographicMonthChangeDto[] = Array.from({ length: 12 }, (_, idx) => {
      const mm = String(idx + 1).padStart(2, '0');
      return {
        month: `${year}-${mm}`,
        label: `${mm}/${year}`,
        birthCount: monthBirthCounts[idx],
        marriageCount: monthMarriageCounts[idx],
      };
    });

    const report: DemographicReportDto = {
      clanId: scope.clanId,
      scope: scope.scope,
      scopeLabel: scope.scopeLabel,
      branchId: scope.branchId,
      branchName: scope.branchName,
      managedBranchIds: scope.managedBranchIds,
      statusFilter,
      year,
      yearDefaulted,
      scopeTotals: {
        totalOfficial: scopeAlive + scopeDeceased,
        aliveCount: scopeAlive,
        deceasedCount: scopeDeceased,
        removedCount: scopeRemoved,
      },
      summary: {
        totalProfiles,
        aliveCount,
        deceasedCount,
        removedCount: scopeRemoved,
        linkedAccountCount,
        unlinkedProfileCount: Math.max(totalProfiles - linkedAccountCount, 0),
        branchCount: snapshot.branches.length,
        maxGeneration,
        unknownGenerationCount,
      },
      byGender,
      byGeneration,
      byBranch,
      changes: {
        year,
        yearDefaulted,
        birthCount,
        hiddenBirthCount: snapshot.hiddenBirthCount,
        marriageCount,
        deathCount,
        missingBirthDateCount: snapshot.missingBirthDateCount,
        missingMarriageDateCount: snapshot.missingMarriageDateCount,
        missingDeathDateCount: snapshot.missingDeathDateCount,
        birthsTruncated,
        marriagesTruncated,
        byMonth,
        births,
        marriages,
      },
      countingRule: COUNTING_RULE,
      generatedAt: new Date().toISOString(),
    };

    return { scope, report };
  }
}
