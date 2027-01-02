import 'reflect-metadata';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  ValidationPipe,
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
import { PrismaService } from '../prisma/prisma.service';
import {
  DemographicReportQueryDto,
  ExportDemographicReportQueryDto,
} from './demographic-report.dto';
import { DemographicReportService } from './demographic-report.service';
import { REPORT_AUDIT_ENTITY_TYPE } from './report-scope.service';

interface MockBranch {
  id: string;
  clanId: string;
  name: string;
}

interface MockProfile {
  id: string;
  clanId: string;
  branchId: string | null;
  accountId: string | null;
  hasProfileLink: boolean;
  fullName: string;
  gender: Gender;
  birthDate: Date | null;
  deathDate: Date | null;
  deathCalendar?: CalendarType | null;
  generation: number | null;
  status: MemberStatus;
  createdAt: Date;
  privacy?: {
    phoneScope: VisibilityScope;
    emailScope: VisibilityScope;
    addressScope: VisibilityScope;
    hometownScope: VisibilityScope;
    birthDateScope: VisibilityScope;
    bioScope: VisibilityScope;
    avatarScope: VisibilityScope;
    updatedAt: Date;
  } | null;
}

interface MockRelationship {
  id: string;
  type: RelationType;
  fromId: string;
  toId: string;
  startDate: Date | null;
  active: boolean;
}

function matchProfileWhere(
  profile: MockProfile,
  where: any,
): boolean {
  if (!where) return true;
  if (where.id !== undefined) {
    if (typeof where.id === 'string' && profile.id !== where.id) return false;
    if (Array.isArray(where.id?.in) && !where.id.in.includes(profile.id)) return false;
    if (Array.isArray(where.id?.notIn) && where.id.notIn.includes(profile.id)) return false;
  }
  if (where.clanId !== undefined && profile.clanId !== where.clanId) return false;
  if (where.accountId !== undefined) {
    if (where.accountId === null) {
      if (profile.accountId !== null) return false;
    } else if (typeof where.accountId === 'string') {
      if (profile.accountId !== where.accountId) return false;
    } else if (where.accountId?.not !== undefined) {
      if (profile.accountId === where.accountId.not) return false;
    }
  }
  if (where.deathCalendar !== undefined) {
    const cal = profile.deathCalendar ?? null;
    if (where.deathCalendar === null) {
      if (cal !== null) return false;
    } else if (typeof where.deathCalendar === 'string') {
      if (cal !== where.deathCalendar) return false;
    }
  }
  if (where.privacy?.is !== undefined) {
    const p = profile.privacy ?? null;
    if (where.privacy.is === null) {
      if (p !== null) return false;
    } else {
      if (!p) return false;
      const scopeCond = where.privacy.is.birthDateScope;
      if (scopeCond !== undefined) {
        if (typeof scopeCond === 'string' && p.birthDateScope !== scopeCond) return false;
        if (scopeCond?.not !== undefined && p.birthDateScope === scopeCond.not) return false;
      }
    }
  }
  if (where.branchId !== undefined) {
    if (where.branchId === null) {
      if (profile.branchId !== null) return false;
    } else if (typeof where.branchId === 'string') {
      if (profile.branchId !== where.branchId) return false;
    } else if (Array.isArray(where.branchId?.in)) {
      if (!where.branchId.in.includes(profile.branchId)) return false;
    }
  }
  if (where.status !== undefined) {
    if (typeof where.status === 'string') {
      if (profile.status !== where.status) return false;
    } else if (Array.isArray(where.status?.in)) {
      if (!where.status.in.includes(profile.status)) return false;
    }
  }
  if (where.birthDate !== undefined) {
    if (where.birthDate === null) {
      if (profile.birthDate !== null) return false;
    } else {
      if (!profile.birthDate) return false;
      const t = profile.birthDate.getTime();
      if (where.birthDate.gte && t < where.birthDate.gte.getTime()) return false;
      if (where.birthDate.lt && t >= where.birthDate.lt.getTime()) return false;
    }
  }
  if (where.deathDate !== undefined) {
    if (where.deathDate === null) {
      if (profile.deathDate !== null) return false;
    } else {
      if (!profile.deathDate) return false;
      const t = profile.deathDate.getTime();
      if (where.deathDate.gte && t < where.deathDate.gte.getTime()) return false;
      if (where.deathDate.lt && t >= where.deathDate.lt.getTime()) return false;
    }
  }
  if (Array.isArray(where.AND)) {
    if (!where.AND.every((clause: any) => matchProfileWhere(profile, clause))) return false;
  }
  if (Array.isArray(where.OR)) {
    const anyMatch = where.OR.some((clause: any) => {
      if (clause.accountId?.not === null) return profile.accountId !== null;
      if (clause.accountProfileLink?.isNot === null) return profile.hasProfileLink;
      return matchProfileWhere(profile, clause);
    });
    if (!anyMatch) return false;
  }
  return true;
}

function matchRelWhere(
  rel: MockRelationship,
  where: any,
  profileMap: Map<string, MockProfile>,
): boolean {
  if (!where) return true;
  if (where.type !== undefined && rel.type !== where.type) return false;
  if (where.active !== undefined && rel.active !== where.active) return false;
  const from = profileMap.get(rel.fromId);
  const to = profileMap.get(rel.toId);
  if (!from || !to) return false;
  if (where.from && !matchProfileWhere(from, where.from)) return false;
  if (where.to && !matchProfileWhere(to, where.to)) return false;
  if (where.startDate !== undefined) {
    if (where.startDate === null) {
      if (rel.startDate !== null) return false;
    } else {
      if (!rel.startDate) return false;
      const t = rel.startDate.getTime();
      if (where.startDate.gte && t < where.startDate.gte.getTime()) return false;
      if (where.startDate.lt && t >= where.startDate.lt.getTime()) return false;
    }
  }
  if (Array.isArray(where.OR)) {
    const anyMatch = where.OR.some((clause: any) => matchRelWhere(rel, clause, profileMap));
    if (!anyMatch) return false;
  }
  return true;
}

describe('DemographicReportService — B2-13 (UC-36 / FR-42, FR-43)', () => {
  const clanId = '11111111-1111-4111-8111-111111111111';
  const otherClanId = '99999999-9999-4999-8999-999999999999';
  const branchA = '22222222-2222-4222-8222-222222222221';
  const branchB = '22222222-2222-4222-8222-222222222222';
  const branchEmpty = '22222222-2222-4222-8222-222222222223';
  const otherClanBranch = '22222222-2222-4222-8222-222222222299';

  const clanHead: AuthUser = {
    id: 'acc-clan-head',
    profileId: 'prof-clan-head',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-clan-head' }],
    roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }],
  };

  const branchHeadA: AuthUser = {
    id: 'acc-bh-a',
    profileId: 'prof-bh-a',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-bh-a' }],
    roles: [{ type: RoleType.BRANCH_HEAD, clanId, branchId: branchA }],
  };

  const multiBranchHead: AuthUser = {
    id: 'acc-bh-multi',
    profileId: 'prof-bh-a',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-bh-a' }],
    roles: [
      { type: RoleType.BRANCH_HEAD, clanId, branchId: branchA },
      { type: RoleType.BRANCH_HEAD, clanId, branchId: branchEmpty },
    ],
  };

  const normalMember: AuthUser = {
    id: 'acc-member',
    profileId: 'prof-member',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-member' }],
    roles: [],
  };

  const techSupport: AuthUser = {
    id: 'acc-tech',
    profileId: null,
    clanId,
    profileLinks: [],
    roles: [{ type: RoleType.TECH_SUPPORT, clanId, branchId: null }],
  };

  const unlinkedUser: AuthUser = {
    id: 'acc-unlinked',
    profileId: null,
    clanId: null,
    profileLinks: [],
    roles: [],
  };

  const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

  function createDefaultData() {
    const branches: MockBranch[] = [
      { id: branchA, clanId, name: 'Chi Trưởng' },
      { id: branchB, clanId, name: 'Chi Thứ' },
      { id: branchEmpty, clanId, name: 'Chi Ba' },
      { id: otherClanBranch, clanId: otherClanId, name: 'Chi Họ Khác' },
    ];

    const profiles: MockProfile[] = [
      // Cụ tổ chưa phân chi, đã mất, không có ngày sinh/mất
      {
        id: 'p-root',
        clanId,
        branchId: null,
        accountId: null,
        hasProfileLink: false,
        fullName: 'Cụ Tổ',
        gender: Gender.MALE,
        birthDate: null,
        deathDate: null,
        generation: 1,
        status: MemberStatus.DECEASED,
        createdAt: d('2026-01-01'),
      },
      // Chi Trưởng: có TK qua accountId, sinh năm 1990 (createdAt 2026 -> không tính mới sinh 2026)
      {
        id: 'p-a-1',
        clanId,
        branchId: branchA,
        accountId: 'acc-a-1',
        hasProfileLink: false,
        fullName: 'Nguyễn Văn An',
        gender: Gender.MALE,
        birthDate: d('1990-03-10'),
        deathDate: null,
        generation: 2,
        status: MemberStatus.ALIVE,
        createdAt: d('2026-02-01'),
      },
      // Chi Trưởng: có TK chỉ qua AccountProfileLink, nữ, sinh 2026-04-15
      {
        id: 'p-a-2',
        clanId,
        branchId: branchA,
        accountId: null,
        hasProfileLink: true,
        fullName: '=HYPERLINK("x")',
        gender: Gender.FEMALE,
        birthDate: d('2026-04-15'),
        deathDate: null,
        generation: 3,
        status: MemberStatus.ALIVE,
        createdAt: d('2026-04-16'),
      },
      // Chi Trưởng: chưa có tài khoản, chưa rõ thế hệ, giới tính OTHER, thiếu ngày sinh
      {
        id: 'p-a-3',
        clanId,
        branchId: branchA,
        accountId: null,
        hasProfileLink: false,
        fullName: 'Trần Minh Khác',
        gender: Gender.OTHER,
        birthDate: null,
        deathDate: null,
        generation: null,
        status: MemberStatus.ALIVE,
        createdAt: d('2026-05-01'),
      },
      // Chi Trưởng: hồ sơ REMOVED (BR-13) sinh 2026 -> không được tính vào totalProfiles / births
      {
        id: 'p-a-removed',
        clanId,
        branchId: branchA,
        accountId: null,
        hasProfileLink: false,
        fullName: 'Tên Bị Ẩn BR13',
        gender: Gender.FEMALE,
        birthDate: d('2026-01-20'),
        deathDate: null,
        generation: 3,
        status: MemberStatus.REMOVED,
        createdAt: d('2026-01-21'),
      },
      // Chi Trưởng: DECEASED mất năm 2026
      {
        id: 'p-a-dec',
        clanId,
        branchId: branchA,
        accountId: null,
        hasProfileLink: false,
        fullName: 'Ông Nội',
        gender: Gender.MALE,
        birthDate: d('1940-06-01'),
        deathDate: d('2026-09-12'),
        generation: 2,
        status: MemberStatus.DECEASED,
        createdAt: d('2026-01-10'),
      },
      // Chi Thứ: còn sống, sinh 2026-11-05, chưa có tài khoản
      {
        id: 'p-b-1',
        clanId,
        branchId: branchB,
        accountId: null,
        hasProfileLink: false,
        fullName: 'Lê Bé B',
        gender: Gender.FEMALE,
        birthDate: d('2026-11-05'),
        deathDate: null,
        generation: 4,
        status: MemberStatus.ALIVE,
        createdAt: d('2026-11-06'),
      },
      // Chi Thứ: REMOVED thứ hai
      {
        id: 'p-b-removed',
        clanId,
        branchId: branchB,
        accountId: null,
        hasProfileLink: false,
        fullName: 'Tên Bị Ẩn Thứ Hai',
        gender: Gender.MALE,
        birthDate: d('1995-01-01'),
        deathDate: null,
        generation: 3,
        status: MemberStatus.REMOVED,
        createdAt: d('2026-01-01'),
      },
      // Dòng họ khác -> không bao giờ được lọt vào
      {
        id: 'p-other-clan',
        clanId: otherClanId,
        branchId: otherClanBranch,
        accountId: null,
        hasProfileLink: false,
        fullName: 'Người Họ Khác',
        gender: Gender.MALE,
        birthDate: d('2026-02-02'),
        deathDate: null,
        generation: 1,
        status: MemberStatus.ALIVE,
        createdAt: d('2026-02-02'),
      },
    ];

    const relationships: MockRelationship[] = [
      // Cặp 1: kết hôn 2026-06-20 giữa Chi Trưởng & Chi Thứ
      {
        id: 'rel-1',
        type: RelationType.SPOUSE,
        fromId: 'p-a-1',
        toId: 'p-b-1',
        startDate: d('2026-06-20'),
        active: true,
      },
      // Bản ghi ngược chiều trùng cặp 1 -> phải loại trùng
      {
        id: 'rel-1-dup',
        type: RelationType.SPOUSE,
        fromId: 'p-b-1',
        toId: 'p-a-1',
        startDate: d('2026-06-20'),
        active: true,
      },
      // Cặp 2: kết hôn 2026-08-08 giữa Chi Trưởng (p-a-3) và hồ sơ REMOVED (p-a-removed) -> che BR-13
      {
        id: 'rel-2',
        type: RelationType.SPOUSE,
        fromId: 'p-a-3',
        toId: 'p-a-removed',
        startDate: d('2026-08-08'),
        active: true,
      },
      // Cặp 3: cả hai đều REMOVED -> loại bỏ hoàn toàn
      {
        id: 'rel-3-both-removed',
        type: RelationType.SPOUSE,
        fromId: 'p-a-removed',
        toId: 'p-b-removed',
        startDate: d('2026-07-07'),
        active: true,
      },
      // Cặp 4: thiếu startDate -> tính vào missingMarriageDateCount
      {
        id: 'rel-4-no-date',
        type: RelationType.SPOUSE,
        fromId: 'p-a-2',
        toId: 'p-a-3',
        startDate: null,
        active: true,
      },
      // Cặp 5: inactive -> không tính
      {
        id: 'rel-5-inactive',
        type: RelationType.SPOUSE,
        fromId: 'p-a-1',
        toId: 'p-a-2',
        startDate: d('2026-03-03'),
        active: false,
      },
      // Quan hệ PARENT_CHILD -> không tính vào kết hôn
      {
        id: 'rel-6-parent',
        type: RelationType.PARENT_CHILD,
        fromId: 'p-root',
        toId: 'p-a-1',
        startDate: d('2026-01-01'),
        active: true,
      },
    ];

    return { branches, profiles, relationships };
  }

  function makeHarness(data = createDefaultData()) {
    const branchMap = new Map(data.branches.map((b) => [b.id, b]));
    const profileMap = new Map(data.profiles.map((p) => [p.id, p]));
    const transactionCalls: Array<{ options: unknown }> = [];

    const prisma: any = {
      branch: {
        findUnique: jest.fn(async ({ where }: any) => branchMap.get(where.id) ?? null),
        findMany: jest.fn(async ({ where }: any) =>
          data.branches
            .filter((b) => {
              if (where?.clanId && b.clanId !== where.clanId) return false;
              if (Array.isArray(where?.id?.in) && !where.id.in.includes(b.id)) return false;
              return true;
            })
            .sort((a, b) => a.name.localeCompare(b.name, 'vi')),
        ),
      },
      memberProfile: {
        count: jest.fn(async ({ where }: any) =>
          data.profiles.filter((p) => matchProfileWhere(p, where)).length,
        ),
        groupBy: jest.fn(async ({ by, where }: any) => {
          const matched = data.profiles.filter((p) => matchProfileWhere(p, where));
          const buckets = new Map<string, any>();
          for (const p of matched) {
            const keyObj: Record<string, unknown> = {};
            for (const field of by as string[]) {
              keyObj[field] = (p as any)[field];
            }
            const key = JSON.stringify(keyObj);
            const existing = buckets.get(key);
            if (existing) {
              existing._count._all += 1;
            } else {
              buckets.set(key, { ...keyObj, _count: { _all: 1 } });
            }
          }
          return Array.from(buckets.values());
        }),
        findMany: jest.fn(async ({ where, take }: any) => {
          const rows = data.profiles
            .filter((p) => matchProfileWhere(p, where))
            .sort((a, b) => {
              const ta = a.birthDate?.getTime() ?? 0;
              const tb = b.birthDate?.getTime() ?? 0;
              if (ta !== tb) return ta - tb;
              const cmp = a.fullName.localeCompare(b.fullName);
              if (cmp !== 0) return cmp;
              return a.id.localeCompare(b.id);
            })
            .slice(0, take ?? 5000);
          return rows.map((p) => ({
            id: p.id,
            fullName: p.fullName,
            gender: p.gender,
            birthDate: p.birthDate,
            deathDate: p.deathDate,
            deathCalendar: p.deathCalendar ?? null,
            generation: p.generation,
            branchId: p.branchId,
            status: p.status,
            accountId: p.accountId,
            accountProfileLink: p.hasProfileLink ? { id: `link-${p.id}` } : null,
            branch: p.branchId ? { name: branchMap.get(p.branchId)?.name ?? null } : null,
            privacy: p.privacy ?? null,
          }));
        }),
      },
      relationship: {
        count: jest.fn(async ({ where }: any) =>
          data.relationships.filter((r) => matchRelWhere(r, where, profileMap)).length,
        ),
        findMany: jest.fn(async ({ where, take }: any) => {
          const rows = data.relationships
            .filter((r) => matchRelWhere(r, where, profileMap))
            .sort((a, b) => {
              const ta = a.startDate?.getTime() ?? 0;
              const tb = b.startDate?.getTime() ?? 0;
              if (ta !== tb) return ta - tb;
              return a.id.localeCompare(b.id);
            })
            .slice(0, take ?? 5000);
          const mapSpouse = (id: string) => {
            const p = profileMap.get(id)!;
            return {
              id: p.id,
              fullName: p.fullName,
              gender: p.gender,
              generation: p.generation,
              branchId: p.branchId,
              status: p.status,
              branch: p.branchId ? { name: branchMap.get(p.branchId)?.name ?? null } : null,
            };
          };
          return rows.map((r) => ({
            id: r.id,
            startDate: r.startDate,
            fromId: r.fromId,
            toId: r.toId,
            from: mapSpouse(r.fromId),
            to: mapSpouse(r.toId),
          }));
        }),
      },
      $queryRaw: jest.fn(async (sqlObj: any) => {
        const text: string = Array.isArray(sqlObj?.strings) ? sqlObj.strings.join('?') : '';
        const values: any[] = Array.isArray(sqlObj?.values) ? sqlObj.values : [];
        const allBranchIds = new Set(data.branches.map((b) => b.id));
        const allProfileIds = new Set(data.profiles.map((p) => p.id));

        const extractStatuses = () => {
          const matched = values.filter(
            (v) => v === MemberStatus.ALIVE || v === MemberStatus.DECEASED,
          );
          return matched.length > 0 ? Array.from(new Set(matched)) : [MemberStatus.ALIVE, MemberStatus.DECEASED];
        };
        const extractBranchIds = () => {
          if (!text.includes('"branchId" IN')) return null;
          return Array.from(new Set(values.filter((v) => allBranchIds.has(v))));
        };
        const targetClanId =
          values.find((v) => v === clanId || v === otherClanId) ?? clanId;
        const statuses = extractStatuses();
        const targetBranchIds = extractBranchIds();

        const matchesFilteredProfile = (p: MockProfile) =>
          p.clanId === targetClanId &&
          statuses.includes(p.status) &&
          (!targetBranchIds || (p.branchId !== null && targetBranchIds.includes(p.branchId)));

        if (text.includes('"missingBirthDateCount"')) {
          const dates = values.filter((v) => v instanceof Date) as Date[];
          const start = dates[0]?.getTime() ?? 0;
          const end = dates[1]?.getTime() ?? Infinity;
          const countMissingDeath = text.includes('mp."deathDate" IS NULL');
          const countHiddenBirth = text.includes('ps."birthDateScope" = \'PRIVATE\'');
          let viewerAccId: string | null = null;
          let ownedProfileIds: string[] = [];
          if (countHiddenBirth) {
            const accountNeqIdx = text.indexOf('mp."accountId" <> ?');
            if (accountNeqIdx !== -1) {
              const prefix = text.slice(0, accountNeqIdx);
              const paramIndex = (prefix.match(/\?/g) ?? []).length;
              viewerAccId = values[paramIndex] ?? null;
            }
            if (text.includes('mp."id" NOT IN (')) {
              ownedProfileIds = values.filter(
                (v) => typeof v === 'string' && allProfileIds.has(v),
              );
            }
          }

          let missingBirthDateCount = 0;
          let missingDeathDateCount = 0;
          let hiddenBirthCount = 0;
          for (const p of data.profiles) {
            if (!matchesFilteredProfile(p)) continue;
            if (p.birthDate === null) missingBirthDateCount += 1;
            if (countMissingDeath && p.status === MemberStatus.DECEASED && p.deathDate === null) {
              missingDeathDateCount += 1;
            }
            if (countHiddenBirth && p.birthDate) {
              const t = p.birthDate.getTime();
              if (
                t >= start &&
                t < end &&
                p.privacy?.birthDateScope === VisibilityScope.PRIVATE &&
                (p.accountId === null || p.accountId !== viewerAccId) &&
                !ownedProfileIds.includes(p.id)
              ) {
                hiddenBirthCount += 1;
              }
            }
          }
          return [{ missingBirthDateCount, missingDeathDateCount, hiddenBirthCount }];
        }

        if (text.includes('FROM "MemberProfile" mp')) {
          const dates = values.filter((v) => v instanceof Date) as Date[];
          const start = dates[0]?.getTime() ?? 0;
          const end = dates[1]?.getTime() ?? Infinity;
          const hasPrivacyFilter = text.includes('ps."birthDateScope" <> \'PRIVATE\'');
          const accountEqIdx = text.indexOf('mp."accountId" = ?');
          let viewerAccId: string | null = null;
          let ownedProfileIds: string[] = [];
          if (hasPrivacyFilter && accountEqIdx !== -1) {
            const prefix = text.slice(0, accountEqIdx);
            const paramIndex = (prefix.match(/\?/g) ?? []).length;
            viewerAccId = values[paramIndex] ?? null;
            if (text.includes('mp."id" IN (')) {
              ownedProfileIds = values.filter((v) => typeof v === 'string' && allProfileIds.has(v));
            }
          }

          const counts = new Map<number, number>();
          for (const p of data.profiles) {
            if (!matchesFilteredProfile(p) || !p.birthDate) continue;
            const t = p.birthDate.getTime();
            if (t < start || t >= end) continue;
            if (hasPrivacyFilter && p.privacy?.birthDateScope === VisibilityScope.PRIVATE) {
              const isOwner =
                (viewerAccId !== null && p.accountId === viewerAccId) ||
                ownedProfileIds.includes(p.id);
              if (!isOwner) continue;
            }
            const month = p.birthDate.getUTCMonth() + 1;
            counts.set(month, (counts.get(month) ?? 0) + 1);
          }
          return Array.from(counts.entries()).map(([month, count]) => ({ month, count }));
        }

        if (text.includes('r."startDate" IS NULL')) {
          const pairs = new Set<string>();
          for (const r of data.relationships) {
            if (r.type !== RelationType.SPOUSE || !r.active || r.startDate !== null) continue;
            const pf = profileMap.get(r.fromId);
            const pt = profileMap.get(r.toId);
            if (!pf || !pt || pf.clanId !== targetClanId || pt.clanId !== targetClanId) continue;
            if (!matchesFilteredProfile(pf) && !matchesFilteredProfile(pt)) continue;
            pairs.add([r.fromId, r.toId].sort().join(':'));
          }
          return [{ count: pairs.size }];
        }

        if (text.includes('DISTINCT ON')) {
          const dates = values.filter((v) => v instanceof Date) as Date[];
          const start = dates[0]?.getTime() ?? 0;
          const end = dates[1]?.getTime() ?? Infinity;
          const sorted = data.relationships
            .filter((r) => {
              if (r.type !== RelationType.SPOUSE || !r.active || !r.startDate) return false;
              const t = r.startDate.getTime();
              if (t < start || t >= end) return false;
              const pf = profileMap.get(r.fromId);
              const pt = profileMap.get(r.toId);
              if (!pf || !pt || pf.clanId !== targetClanId || pt.clanId !== targetClanId) return false;
              return matchesFilteredProfile(pf) || matchesFilteredProfile(pt);
            })
            .sort((a, b) => {
              const dt = a.startDate!.getTime() - b.startDate!.getTime();
              return dt !== 0 ? dt : a.id.localeCompare(b.id);
            });
          const seenPairs = new Set<string>();
          const counts = new Map<number, number>();
          for (const r of sorted) {
            const pairKey = [r.fromId, r.toId].sort().join(':');
            if (seenPairs.has(pairKey)) continue;
            seenPairs.add(pairKey);
            const month = r.startDate!.getUTCMonth() + 1;
            counts.set(month, (counts.get(month) ?? 0) + 1);
          }
          return Array.from(counts.entries()).map(([month, count]) => ({ month, count }));
        }

        throw new Error(`Unexpected $queryRaw SQL in test mock: ${text}`);
      }),
      $transaction: jest.fn(async (fn: any, options?: unknown) => {
        transactionCalls.push({ options });
        return fn(prisma);
      }),
    };

    const audit = { log: jest.fn(async () => undefined) } as unknown as AuditService;
    const service = new DemographicReportService(
      prisma as PrismaService,
      new PolicyService(),
      audit,
    );
    return { service, prisma, audit, transactionCalls };
  }

  describe('Phân quyền và validate', () => {
    it('chặn thành viên thường, KTV và tài khoản chưa liên kết hồ sơ (403)', async () => {
      const { service } = makeHarness();
      await expect(service.getReport(normalMember, {})).rejects.toThrow(ForbiddenException);
      await expect(service.getReport(techSupport, {})).rejects.toThrow(ForbiddenException);
      await expect(service.getReport(unlinkedUser, {})).rejects.toThrow(ForbiddenException);
    });

    it('chặn Trưởng chi yêu cầu scope=CLAN hoặc chi khác (403); chi họ khác trả 404', async () => {
      const { service } = makeHarness();
      await expect(service.getReport(branchHeadA, { scope: 'CLAN' })).rejects.toThrow(
        ForbiddenException,
      );
      await expect(service.getReport(branchHeadA, { branchId: branchB })).rejects.toThrow(
        ForbiddenException,
      );
      await expect(service.getReport(branchHeadA, { branchId: otherClanBranch })).rejects.toThrow(
        NotFoundException,
      );
      await expect(
        service.getReport(clanHead, { scope: 'CLAN', branchId: branchA }),
      ).rejects.toThrow(BadRequestException);
      await expect(service.getReport(clanHead, { scope: 'BRANCH' })).rejects.toThrow(
        BadRequestException,
      );
    });

    it('ValidationPipe kiểm tra chặt enum, UUID, year và cho phép chuỗi rỗng fallback mặc định', async () => {
      const pipe = new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      });

      const validEmpty = await pipe.transform(
        { year: '  ', branchId: '', scope: '', status: '' },
        { type: 'query', metatype: DemographicReportQueryDto },
      );
      expect(validEmpty).toEqual({
        year: undefined,
        branchId: undefined,
        scope: undefined,
        status: undefined,
      });

      await expect(
        pipe.transform(
          { year: '1899' },
          { type: 'query', metatype: DemographicReportQueryDto },
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        pipe.transform(
          { year: '2026.5' },
          { type: 'query', metatype: DemographicReportQueryDto },
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        pipe.transform(
          { status: 'REMOVED' },
          { type: 'query', metatype: DemographicReportQueryDto },
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        pipe.transform(
          { format: 'xlsx' },
          { type: 'query', metatype: ExportDemographicReportQueryDto },
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('Tổng hợp nhân khẩu & biến động (FR-42, FR-43, BR-13)', () => {
    it('Trưởng họ xem toàn họ: đếm hồ sơ tách biệt tài khoản, tách REMOVED, che vợ/chồng REMOVED và chống đếm trùng', async () => {
      const { service, transactionCalls } = makeHarness();
      const report = await service.getReport(clanHead, { year: 2026 });

      expect(transactionCalls).toHaveLength(1);
      expect(transactionCalls[0].options).toEqual({
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      });

      expect(report.scope).toBe('CLAN');
      expect(report.scopeLabel).toBe('Toàn họ');
      expect(report.yearDefaulted).toBe(false);
      expect(report.scopeTotals).toEqual({
        totalOfficial: 6,
        aliveCount: 4,
        deceasedCount: 2,
        removedCount: 2,
      });
      expect(report.summary).toEqual({
        totalProfiles: 6,
        aliveCount: 4,
        deceasedCount: 2,
        removedCount: 2,
        linkedAccountCount: 2, // p-a-1 (accountId) + p-a-2 (accountProfileLink)
        unlinkedProfileCount: 4,
        branchCount: 3,
        maxGeneration: 4,
        unknownGenerationCount: 1, // p-a-3
      });

      // Giới tính: 3 nam (root, a-1, a-dec), 2 nữ (a-2, b-1), 1 khác (a-3), 0 chưa rõ
      expect(report.byGender).toEqual([
        { gender: 'MALE', label: 'Nam', count: 3, aliveCount: 1, deceasedCount: 2, percentage: 50 },
        {
          gender: 'FEMALE',
          label: 'Nữ',
          count: 2,
          aliveCount: 2,
          deceasedCount: 0,
          percentage: 33.3,
        },
        {
          gender: 'OTHER',
          label: 'Khác',
          count: 1,
          aliveCount: 1,
          deceasedCount: 0,
          percentage: 16.7,
        },
        {
          gender: 'UNKNOWN',
          label: 'Chưa rõ',
          count: 0,
          aliveCount: 0,
          deceasedCount: 0,
          percentage: 0,
        },
      ]);

      // Thế hệ: Đời 1..4 + Chưa rõ thế hệ ở cuối, tổng khớp totalProfiles
      expect(report.byGeneration.map((g) => g.label)).toEqual([
        'Đời 1',
        'Đời 2',
        'Đời 3',
        'Đời 4',
        'Chưa rõ thế hệ',
      ]);
      expect(report.byGeneration.reduce((sum, g) => sum + g.count, 0)).toBe(
        report.summary.totalProfiles,
      );

      // Chi phái: chi rỗng vẫn có dòng count=0, 'Chưa phân chi' nằm cuối
      expect(report.byBranch.map((b) => [b.branchName, b.count])).toEqual([
        ['Chi Ba', 0],
        ['Chi Thứ', 1],
        ['Chi Trưởng', 4],
        ['Chưa phân chi', 1],
      ]);

      // Biến động 2026: mới sinh chỉ tính birthDate trong 2026 (bỏ p-a-1 createdAt 2026 và bỏ p-a-removed)
      expect(report.changes.birthCount).toBe(2);
      expect(report.changes.births.map((b) => b.profileId)).toEqual(['p-a-2', 'p-b-1']);
      expect(report.changes.missingBirthDateCount).toBe(2); // p-root, p-a-3

      // Qua đời 2026: p-a-dec; thiếu ngày mất: p-root
      expect(report.changes.deathCount).toBe(1);
      expect(report.changes.missingDeathDateCount).toBe(1);

      // Kết hôn 2026: 2 cặp hợp lệ (rel-1 đã loại trùng rel-1-dup; rel-2 che p-a-removed; bỏ rel-3, rel-5, rel-6)
      expect(report.changes.marriageCount).toBe(2);
      expect(report.changes.missingMarriageDateCount).toBe(1); // rel-4-no-date
      const maskedMarriage = report.changes.marriages.find((m) => m.relationshipId === 'rel-2')!;
      expect(maskedMarriage.spouseB).toEqual({
        profileId: null,
        fullName: 'Khuyết danh',
        gender: null,
        generation: null,
        branchId: null,
        branchName: null,
        status: MemberStatus.REMOVED,
        isAnonymous: true,
      });

      // 12 tháng đủ và khớp
      expect(report.changes.byMonth).toHaveLength(12);
      expect(report.changes.byMonth[3]).toEqual({
        month: '2026-04',
        label: '04/2026',
        birthCount: 1,
        marriageCount: 0,
      });
      expect(report.changes.byMonth[5]).toEqual({
        month: '2026-06',
        label: '06/2026',
        birthCount: 0,
        marriageCount: 1,
      });
      expect(report.changes.byMonth[7]).toEqual({
        month: '2026-08',
        label: '08/2026',
        birthCount: 0,
        marriageCount: 1,
      });
      expect(report.changes.byMonth[10]).toEqual({
        month: '2026-11',
        label: '11/2026',
        birthCount: 1,
        marriageCount: 0,
      });
    });

    it('lọc status=DECEASED giữ nguyên scopeTotals toàn phạm vi và lọc nhất quán summary/births', async () => {
      const { service } = makeHarness();
      const report = await service.getReport(clanHead, { status: 'DECEASED', year: 2026 });

      expect(report.scopeTotals).toEqual({
        totalOfficial: 6,
        aliveCount: 4,
        deceasedCount: 2,
        removedCount: 2,
      });
      expect(report.summary.totalProfiles).toBe(2);
      expect(report.summary.aliveCount).toBe(0);
      expect(report.summary.deceasedCount).toBe(2);
      expect(report.changes.birthCount).toBe(0);
      expect(report.changes.deathCount).toBe(1);
    });

    it('Trưởng chi mặc định xem chi mình; Trưởng chi 2 chi gộp đúng 2 chi và ghi auditBranchId=null', async () => {
      const { service, audit } = makeHarness();
      const single = await service.getReport(branchHeadA, { year: 2026 });
      expect(single.scope).toBe('BRANCH');
      expect(single.branchId).toBe(branchA);
      expect(single.managedBranchIds).toEqual([branchA]);
      expect(single.summary.totalProfiles).toBe(4);
      expect(single.summary.removedCount).toBe(1);
      expect(single.byBranch.map((b) => b.branchName)).toEqual(['Chi Trưởng']);

      await service.exportCsv(multiBranchHead, { year: 2026 });
      const multi = await service.getReport(multiBranchHead, { branchId: branchA, year: 2026 });
      expect(multi.managedBranchIds).toEqual([branchA, branchEmpty]);
      expect((audit.log as jest.Mock).mock.calls[0][0]).toMatchObject({
        action: 'EXPORT_DEMOGRAPHIC_REPORT',
        entityType: REPORT_AUDIT_ENTITY_TYPE,
        entityId: clanId,
        after: expect.objectContaining({
          clanId,
          branchId: null,
          scope: 'BRANCH',
          year: 2026,
        }),
      });
    });

    it('Trưởng chi không nhận danh sách mới sinh hay tháng sinh của hồ sơ birthDateScope=PRIVATE; Trưởng họ và chủ hồ sơ vẫn xem được', async () => {
      const data = createDefaultData();
      const privateBirthProfile = data.profiles.find((p) => p.id === 'p-a-2')!;
      privateBirthProfile.privacy = {
        phoneScope: VisibilityScope.BRANCH,
        emailScope: VisibilityScope.BRANCH,
        addressScope: VisibilityScope.BRANCH,
        hometownScope: VisibilityScope.CLAN,
        birthDateScope: VisibilityScope.PRIVATE,
        bioScope: VisibilityScope.CLAN,
        avatarScope: VisibilityScope.CLAN,
        updatedAt: d('2026-01-01'),
      };
      const { service } = makeHarness(data);

      const branchReport = await service.getReport(branchHeadA, { year: 2026 });
      expect(branchReport.changes.hiddenBirthCount).toBe(1);
      expect(branchReport.changes.birthCount).toBe(1);
      expect(branchReport.changes.births.map((item) => item.profileId)).not.toContain('p-a-2');
      expect(branchReport.changes.byMonth.reduce((sum, m) => sum + m.birthCount, 0)).toBe(0);

      // Trưởng họ vẫn xem được đầy đủ
      const clanReport = await service.getReport(clanHead, { year: 2026 });
      expect(clanReport.changes.hiddenBirthCount).toBe(0);
      expect(clanReport.changes.births.map((item) => item.profileId)).toContain('p-a-2');
      expect(clanReport.changes.byMonth[3].birthCount).toBe(1); // p-a-2 sinh tháng 4

      // Chủ hồ sơ kiêm Trưởng chi vẫn xem được chính mình
      const ownerHead: AuthUser = {
        id: 'acc-owner-bh',
        profileId: 'p-a-2',
        clanId,
        profileLinks: [{ clanId, profileId: 'p-a-2' }],
        roles: [{ type: RoleType.BRANCH_HEAD, clanId, branchId: branchA }],
      };
      const ownerReport = await service.getReport(ownerHead, { year: 2026 });
      expect(ownerReport.changes.hiddenBirthCount).toBe(0);
      expect(ownerReport.changes.births.map((item) => item.profileId)).toContain('p-a-2');
      expect(ownerReport.changes.byMonth[3].birthCount).toBe(1);
    });

    it('cắt đúng giới hạn marriages khi vượt 500 cặp và vẫn đếm đủ marriageCount & byMonth', async () => {
      const data = createDefaultData();
      const extraCount = 550;
      for (let i = 0; i < extraCount; i += 1) {
        const idA = `p-m-a-${i}`;
        const idB = `p-m-b-${i}`;
        data.profiles.push(
          {
            id: idA,
            clanId,
            branchId: branchA,
            accountId: null,
            hasProfileLink: false,
            fullName: `Chồng ${i}`,
            gender: Gender.MALE,
            birthDate: d('1990-01-01'),
            deathDate: null,
            generation: 4,
            status: MemberStatus.ALIVE,
            createdAt: d('2026-01-01'),
          },
          {
            id: idB,
            clanId,
            branchId: branchB,
            accountId: null,
            hasProfileLink: false,
            fullName: `Vợ ${i}`,
            gender: Gender.FEMALE,
            birthDate: d('1992-01-01'),
            deathDate: null,
            generation: 4,
            status: MemberStatus.ALIVE,
            createdAt: d('2026-01-01'),
          },
        );
        const mm = String((i % 12) + 1).padStart(2, '0');
        const dd = String((i % 28) + 1).padStart(2, '0');
        data.relationships.push({
          id: `rel-bulk-${i}`,
          type: RelationType.SPOUSE,
          fromId: idA,
          toId: idB,
          startDate: d(`2026-${mm}-${dd}`),
          active: true,
        });
      }
      const { service } = makeHarness(data);

      const report = await service.getReport(clanHead, { year: 2026 });
      const expectedTotal = 2 + extraCount;
      expect(report.changes.marriageCount).toBe(expectedTotal);
      expect(report.changes.marriagesTruncated).toBe(true);
      expect(report.changes.marriages).toHaveLength(500);
      expect(report.changes.byMonth.reduce((sum, m) => sum + m.marriageCount, 0)).toBe(
        expectedTotal,
      );
    });

    it('không lỗi 400 khi có ngày mất âm lịch trước năm 1800 và quy đổi chính xác ngày mất âm lịch', async () => {
      const data = createDefaultData();
      // Cụ Thủy tổ mất âm lịch năm 1750 -> không được crash 400 khi xem năm 2026
      data.profiles.push({
        id: 'p-ancestor-1750',
        clanId,
        branchId: null,
        accountId: null,
        hasProfileLink: false,
        fullName: 'Cụ Thủy Tổ',
        gender: Gender.MALE,
        birthDate: null,
        deathDate: d('1750-05-15'),
        deathCalendar: CalendarType.LUNAR,
        generation: 0,
        status: MemberStatus.DECEASED,
        createdAt: d('2026-01-01'),
      });
      // Hồ sơ mất 20/12 âm lịch 2025 -> rơi vào 07/02/2026 dương lịch
      const deceased = data.profiles.find((p) => p.id === 'p-a-dec')!;
      deceased.deathCalendar = CalendarType.LUNAR;
      deceased.deathDate = d('2025-12-20');
      const { service } = makeHarness(data);

      const report2026 = await service.getReport(clanHead, { year: 2026 });
      const report2025 = await service.getReport(clanHead, { year: 2025 });

      expect(report2026.changes.deathCount).toBe(1);
      expect(report2025.changes.deathCount).toBe(0);
    });

    it('tài khoản kiêm CLAN_HEAD + BRANCH_HEAD nhận managedBranchIds nhất quán ở mọi scope', async () => {
      const dualHead: AuthUser = {
        id: 'acc-dual-head',
        profileId: 'prof-clan-head',
        clanId,
        profileLinks: [{ clanId, profileId: 'prof-clan-head' }],
        roles: [
          { type: RoleType.CLAN_HEAD, clanId, branchId: null },
          { type: RoleType.BRANCH_HEAD, clanId, branchId: branchA },
        ],
      };
      const { service } = makeHarness();

      const defaultReport = await service.getReport(dualHead, { year: 2026 });
      const clanReport = await service.getReport(dualHead, { scope: 'CLAN', year: 2026 });
      const branchReport = await service.getReport(dualHead, { branchId: branchA, year: 2026 });

      expect(defaultReport.managedBranchIds).toEqual([branchA]);
      expect(clanReport.managedBranchIds).toEqual([branchA]);
      expect(branchReport.managedBranchIds).toEqual([branchA]);
    });

    it('chi rỗng hoặc năm không có biến động trả 0 và danh sách rỗng; không truyền year tự mặc định theo giờ VN', async () => {
      const { service } = makeHarness();
      const report = await service.getReport(clanHead, { branchId: branchEmpty });

      expect(report.yearDefaulted).toBe(true);
      expect(report.summary.totalProfiles).toBe(0);
      expect(report.byGender.every((g) => g.percentage === 0 && g.count === 0)).toBe(true);
      expect(report.byGeneration).toEqual([]);
      expect(report.changes.births).toEqual([]);
      expect(report.changes.marriages).toEqual([]);
      expect(report.changes.byMonth).toHaveLength(12);
      expect(report.changes.byMonth.every((m) => m.birthCount === 0 && m.marriageCount === 0)).toBe(
        true,
      );
    });
  });

  describe('Xuất CSV và AuditLog', () => {
    it('xuất CSV có BOM, chống formula injection, che tên REMOVED và ghi nhật ký EXPORT_DEMOGRAPHIC_REPORT', async () => {
      const { service, audit } = makeHarness();
      const file = await service.exportCsv(branchHeadA, { year: 2026 });

      expect(file.fileName).toBe('bao-cao-nhan-khau_2026.csv');
      expect(file.content.startsWith('\uFEFF')).toBe(true);
      expect(file.content).toContain(`"'=HYPERLINK(""x"")"`);
      expect(file.content).toContain('Khuyết danh');
      expect(file.content).not.toContain('Tên Bị Ẩn BR13');

      expect((audit.log as jest.Mock).mock.calls).toHaveLength(1);
      expect((audit.log as jest.Mock).mock.calls[0][0]).toMatchObject({
        actorId: branchHeadA.id,
        action: 'EXPORT_DEMOGRAPHIC_REPORT',
        entityType: REPORT_AUDIT_ENTITY_TYPE,
        entityId: clanId,
        after: {
          clanId,
          branchId: branchA,
          scope: 'BRANCH',
          status: 'ALL',
          year: 2026,
          format: 'csv',
          totalProfiles: 4,
          birthCount: 1,
          marriageCount: 2,
        },
      });
    });
  });
});
