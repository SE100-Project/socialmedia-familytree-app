import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AccountStatus,
  Branch,
  CalendarType,
  Clan,
  Gender,
  MemberProfile,
  MemberStatus,
  Prisma,
  Relationship,
  RelationshipEndReason,
  RelationType,
  RoleAssignment,
  RoleType,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateBranchDto,
  CreateClanDto,
  CreateProfileDto,
  CreateRelationshipDto,
  CreatorRelationToAncestor,
  ListProfilesQueryDto,
  SoftDeleteProfileQueryDto,
  UpdateBranchDto,
} from './dto';
import { BranchService } from './branch.service';
import { ClanService } from './clan.service';
import { GenealogyService } from './genealogy.service';
import { ProfileService } from './profile.service';
import { RelationshipService } from './relationship.service';
import { StubTreeAncestorChecker, TreeAncestorChecker } from './tree-ancestor.port';

/** Mô phỏng toán tử `{ increment: n }` của Prisma. */
function applyIncrements(row: any, data: any): any {
  return Object.fromEntries(
    Object.entries(data).map(([key, value]: [string, any]) => [
      key,
      typeof value?.increment === 'number' ? row[key] + value.increment : value,
    ]),
  );
}

/** So khớp một nhánh OR khi đọc quan hệ, gồm cả `{ in }` và lọc hồ sơ đầu kia đang thiếu đời. */
function matchesEdgeCondition(rel: any, from: any, to: any, cond: any): boolean {
  const idMatches = (id: string, filter: any) =>
    filter === undefined || (filter?.in ? filter.in.includes(id) : id === filter);
  if (!idMatches(rel.fromId, cond.fromId) || !idMatches(rel.toId, cond.toId)) return false;
  if (cond.type && rel.type !== cond.type) return false;
  if (cond.from?.generation === null && from?.generation !== null) return false;
  if (cond.to?.generation === null && to?.generation !== null) return false;
  return true;
}

interface InMemoryStore {
  clans: Clan[];
  branches: Branch[];
  profiles: MemberProfile[];
  links: Array<{
    id: string;
    accountId: string;
    clanId: string;
    profileId: string;
    linkedAt: Date;
  }>;
  roles: RoleAssignment[];
  relationships: Relationship[];
  accountStatuses: Map<string, AccountStatus>;
}

function makeGenealogyMockDb() {
  let seq = 1;
  let tick = 1_700_000_000_000;
  const nextId = (prefix: string) => `${prefix}-${seq++}`;
  const nextDate = () => new Date((tick += 1000));
  const activeLocks = new Map<string, Promise<void>>();

  const store: InMemoryStore = {
    clans: [],
    branches: [],
    profiles: [],
    links: [],
    roles: [],
    relationships: [],
    accountStatuses: new Map<string, AccountStatus>(),
  };

  let failOnRoleAssignmentCreate = false;

  const prisma: any = {
    clan: {
      count: jest.fn(async () => store.clans.length),
      create: jest.fn(async ({ data }: any) => {
        const row: Clan = {
          id: nextId('clan'),
          clanCode: data.clanCode,
          name: data.name,
          rootProfileId: data.rootProfileId ?? null,
          createdAt: nextDate(),
        };
        store.clans.push(row);
        return { ...row };
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const idx = store.clans.findIndex((c) => c.id === where.id);
        if (idx === -1) throw new Error('Clan not found');
        store.clans[idx] = { ...store.clans[idx], ...data };
        return { ...store.clans[idx] };
      }),
      findUnique: jest.fn(
        async ({ where }: any) => store.clans.find((c) => c.id === where.id) ?? null,
      ),
    },
    branch: {
      findFirst: jest.fn(async ({ where }: any) => {
        return (
          store.branches.find((b) => {
            if (where.clanId && b.clanId !== where.clanId) return false;
            if (where.id?.not && b.id === where.id.not) return false;
            if (where.name?.equals) {
              return b.name.toLowerCase() === String(where.name.equals).toLowerCase();
            }
            return true;
          }) ?? null
        );
      }),
      findUnique: jest.fn(
        async ({ where }: any) => store.branches.find((b) => b.id === where.id) ?? null,
      ),
      findMany: jest.fn(async ({ where }: any) =>
        store.branches.filter((b) => {
          if (where?.clanId && b.clanId !== where.clanId) return false;
          if (where?.name?.contains) {
            if (!b.name.toLowerCase().includes(String(where.name.contains).toLowerCase())) {
              return false;
            }
          }
          return true;
        }),
      ),
      create: jest.fn(async ({ data }: any) => {
        const row: Branch = {
          id: nextId('branch'),
          clanId: data.clanId,
          name: data.name,
        };
        store.branches.push(row);
        return { ...row };
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const idx = store.branches.findIndex((b) => b.id === where.id);
        if (idx === -1) throw new Error('Branch not found');
        store.branches[idx] = { ...store.branches[idx], ...data };
        return { ...store.branches[idx] };
      }),
    },
    memberProfile: {
      create: jest.fn(async ({ data }: any) => {
        const now = nextDate();
        const row: MemberProfile = {
          id: nextId('prof'),
          clanId: data.clanId,
          branchId: data.branchId ?? null,
          accountId: data.accountId ?? null,
          fullName: data.fullName,
          gender: data.gender,
          phone: data.phone ?? null,
          email: data.email ?? null,
          address: data.address ?? null,
          hometown: data.hometown ?? null,
          bio: data.bio ?? null,
          birthDate: data.birthDate ?? null,
          deathDate: data.deathDate ?? null,
          deathCalendar: data.deathCalendar ?? null,
          status: data.status ?? MemberStatus.ALIVE,
          generation: data.generation ?? null,
          version: data.version ?? 1,
          portraitMediaId: data.portraitMediaId ?? null,
          createdAt: now,
          updatedAt: now,
        };
        store.profiles.push(row);
        return { ...row };
      }),
      findUnique: jest.fn(async ({ where, include }: any) => {
        const match = store.profiles.find(
          (p) =>
            (where.id && p.id === where.id) || (where.accountId && p.accountId === where.accountId),
        );
        if (!match) return null;
        const result: any = { ...match };
        if (include?.accountProfileLink) {
          const link = store.links.find((l) => l.profileId === match.id) ?? null;
          result.accountProfileLink = link
            ? {
                ...link,
                ...(include.accountProfileLink?.include?.account
                  ? {
                      account: {
                        id: link.accountId,
                        status: store.accountStatuses.get(link.accountId) ?? AccountStatus.ACTIVE,
                      },
                    }
                  : {}),
              }
            : null;
        }
        if (include?.account) {
          result.account = match.accountId
            ? {
                id: match.accountId,
                status: store.accountStatuses.get(match.accountId) ?? AccountStatus.ACTIVE,
              }
            : null;
        }
        return result;
      }),
      findMany: jest.fn(async ({ where }: any) => {
        return store.profiles.filter((p) => {
          if (where.id?.in && !where.id.in.includes(p.id)) return false;
          if (where.clanId && p.clanId !== where.clanId) return false;
          if (where.generation?.not === null && p.generation === null) return false;
          if (where.accountId?.in && (!p.accountId || !where.accountId.in.includes(p.accountId))) {
            return false;
          }
          return true;
        });
      }),
      findUniqueOrThrow: jest.fn(async ({ where }: any) => {
        const match = store.profiles.find((p) => p.id === where.id);
        if (!match) throw new Error('Profile not found');
        return { ...match };
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        let count = 0;
        for (let i = 0; i < store.profiles.length; i++) {
          const p = store.profiles[i];
          if (
            (where.id?.not ? p.id !== where.id.not : p.id === where.id) &&
            (!where.clanId || p.clanId === where.clanId) &&
            (where.generation?.not !== null || p.generation !== null) &&
            (!where.status?.not || p.status !== where.status.not)
          ) {
            store.profiles[i] = { ...p, ...applyIncrements(p, data), updatedAt: nextDate() };
            count++;
          }
        }
        return { count };
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const idx = store.profiles.findIndex((p) => p.id === where.id);
        if (idx === -1) throw new Error('Profile not found');
        store.profiles[idx] = {
          ...store.profiles[idx],
          ...applyIncrements(store.profiles[idx], data),
          updatedAt: nextDate(),
        };
        return { ...store.profiles[idx] };
      }),
      count: jest.fn(
        async ({ where }: any) =>
          store.profiles.filter(
            (p) =>
              (!where?.clanId || p.clanId === where.clanId) &&
              (!where?.branchId || p.branchId === where.branchId) &&
              (!where?.status?.not || p.status !== where.status.not),
          ).length,
      ),
    },
    account: {
      updateMany: jest.fn(async ({ where, data }: any) => {
        const current = store.accountStatuses.get(where.id) ?? AccountStatus.ACTIVE;
        if (where.status && current !== where.status) {
          return { count: 0 };
        }
        if (data.status) {
          store.accountStatuses.set(where.id, data.status);
        }
        return { count: 1 };
      }),
    },
    accountProfileLink: {
      findFirst: jest.fn(
        async ({ where }: any) =>
          store.links.find(
            (l) =>
              (!where.accountId || l.accountId === where.accountId) &&
              (!where.profileId || l.profileId === where.profileId) &&
              (!where.clanId || l.clanId === where.clanId),
          ) ?? null,
      ),
      findMany: jest.fn(async ({ where, include }: any) => {
        const matched = store.links.filter((l) => {
          if (where?.clanId && l.clanId !== where.clanId) return false;
          if (where?.accountId?.in && !where.accountId.in.includes(l.accountId)) return false;
          return true;
        });
        return matched.map((l) => ({
          ...l,
          ...(include?.profile
            ? { profile: store.profiles.find((p) => p.id === l.profileId) ?? null }
            : {}),
        }));
      }),
      create: jest.fn(async ({ data }: any) => {
        const row = { id: nextId('link'), ...data, linkedAt: nextDate() };
        store.links.push(row);
        return { ...row };
      }),
    },
    roleAssignment: {
      create: jest.fn(async ({ data }: any) => {
        if (failOnRoleAssignmentCreate) {
          throw new Error('Injected DB failure mid-transaction');
        }
        const row: RoleAssignment = {
          id: nextId('role'),
          accountId: data.accountId,
          type: data.type,
          clanId: data.clanId,
          branchId: data.branchId ?? null,
          validFrom: nextDate(),
          validTo: null,
        };
        store.roles.push(row);
        return { ...row };
      }),
      findFirst: jest.fn(async ({ where }: any) => {
        return (
          store.roles.find((r) => {
            const branchMatches =
              where.branchId === undefined
                ? true
                : typeof where.branchId === 'object' &&
                    where.branchId !== null &&
                    'not' in where.branchId
                  ? r.branchId !== null && r.branchId !== where.branchId.not
                  : r.branchId === where.branchId;
            return (
              r.clanId === where.clanId &&
              branchMatches &&
              r.type === where.type &&
              (where.accountId?.in
                ? where.accountId.in.includes(r.accountId)
                : r.accountId === where.accountId) &&
              (where.validTo === null ? r.validTo === null : true)
            );
          }) ?? null
        );
      }),
      findMany: jest.fn(async ({ where }: any) =>
        store.roles.filter((r) => {
          if (where.clanId && r.clanId !== where.clanId) return false;
          if (where.branchId?.in && (!r.branchId || !where.branchId.in.includes(r.branchId)))
            return false;
          if (where.type && r.type !== where.type) return false;
          if (where.validTo === null && r.validTo !== null) return false;
          return true;
        }),
      ),
      updateMany: jest.fn(async ({ where, data }: any) => {
        let count = 0;
        for (let i = 0; i < store.roles.length; i++) {
          const r = store.roles[i];
          if (
            r.clanId === where.clanId &&
            r.branchId === where.branchId &&
            r.type === where.type &&
            (where.validTo === null ? r.validTo === null : true) &&
            (!where.accountId?.not || r.accountId !== where.accountId.not)
          ) {
            store.roles[i] = { ...r, ...data };
            count++;
          }
        }
        return { count };
      }),
    },
    relationship: {
      findUnique: jest.fn(async ({ where, include }: any) => {
        const match = store.relationships.find((rel) => rel.id === where.id);
        if (!match) return null;
        const result: any = { ...match };
        if (include?.from) {
          result.from = store.profiles.find((p) => p.id === match.fromId) ?? null;
        }
        if (include?.to) {
          result.to = store.profiles.find((p) => p.id === match.toId) ?? null;
        }
        return result;
      }),
      findUniqueOrThrow: jest.fn(async ({ where }: any) => {
        const match = store.relationships.find((rel) => rel.id === where.id);
        if (!match) throw new Error('Relationship not found');
        return { ...match };
      }),
      findFirst: jest.fn(async ({ where }: any) => {
        return (
          store.relationships.find((rel) => {
            if (where.type && rel.type !== where.type) return false;
            if (where.active !== undefined && rel.active !== where.active) return false;
            if (where.OR) {
              return where.OR.some(
                (cond: any) => rel.fromId === cond.fromId && rel.toId === cond.toId,
              );
            }
            return rel.fromId === where.fromId && rel.toId === where.toId;
          }) ?? null
        );
      }),
      findMany: jest.fn(async ({ where, include }: any) => {
        return store.relationships
          .filter((rel) => {
            const from = store.profiles.find((p) => p.id === rel.fromId);
            const to = store.profiles.find((p) => p.id === rel.toId);
            if (where?.active !== undefined && rel.active !== where.active) return false;
            if (where?.from?.clanId && from?.clanId !== where.from.clanId) return false;
            if (where?.to?.clanId && to?.clanId !== where.to.clanId) return false;
            if (where?.OR) {
              return where.OR.some((c: any) => matchesEdgeCondition(rel, from, to, c));
            }
            return true;
          })
          .map((rel) => {
            const row: any = { ...rel };
            if (include?.from) {
              row.from = store.profiles.find((p) => p.id === rel.fromId) ?? null;
            }
            if (include?.to) {
              row.to = store.profiles.find((p) => p.id === rel.toId) ?? null;
            }
            return row;
          });
      }),
      create: jest.fn(async ({ data }: any) => {
        const row: Relationship = {
          id: nextId('rel'),
          type: data.type,
          fromId: data.fromId,
          toId: data.toId,
          startDate: data.startDate ?? null,
          endReason: data.endReason ?? null,
          endDate: data.endDate ?? null,
          active: data.active ?? true,
        };
        store.relationships.push(row);
        return { ...row };
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const idx = store.relationships.findIndex((rel) => rel.id === where.id);
        if (idx === -1) throw new Error('Relationship not found');
        store.relationships[idx] = { ...store.relationships[idx], ...data };
        return { ...store.relationships[idx] };
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        let count = 0;
        for (let i = 0; i < store.relationships.length; i++) {
          const rel = store.relationships[i];
          if (
            (!where.id || rel.id === where.id) &&
            (where.active === undefined || rel.active === where.active) &&
            (where.endReason === undefined || rel.endReason === where.endReason)
          ) {
            store.relationships[i] = { ...rel, ...data };
            count++;
          }
        }
        return { count };
      }),
    },
    $executeRaw: jest.fn(async () => 1),
    $transaction: jest.fn(async (cb: (tx: any) => Promise<any>) => {
      const takeSnapshot = (): InMemoryStore => ({
        clans: store.clans.map((x) => ({ ...x })),
        branches: store.branches.map((x) => ({ ...x })),
        profiles: store.profiles.map((x) => ({ ...x })),
        links: store.links.map((x) => ({ ...x })),
        roles: store.roles.map((x) => ({ ...x })),
        relationships: store.relationships.map((x) => ({ ...x })),
        accountStatuses: new Map(store.accountStatuses),
      });

      let snapshot = takeSnapshot();
      let txMutated = false;
      const heldLocks: Array<() => void> = [];
      const ownedKeys = new Set<string>();

      const wrapWriteDelegate = (delegate: any) => ({
        ...delegate,
        ...(delegate.create
          ? {
              create: async (...args: any[]) => {
                const res = await delegate.create(...args);
                txMutated = true;
                return res;
              },
            }
          : {}),
        ...(delegate.update
          ? {
              update: async (...args: any[]) => {
                const res = await delegate.update(...args);
                txMutated = true;
                return res;
              },
            }
          : {}),
        ...(delegate.updateMany
          ? {
              updateMany: async (...args: any[]) => {
                const res = await delegate.updateMany(...args);
                if (res?.count > 0) txMutated = true;
                return res;
              },
            }
          : {}),
      });

      const txClient: any = {
        ...prisma,
        clan: wrapWriteDelegate(prisma.clan),
        branch: wrapWriteDelegate(prisma.branch),
        memberProfile: wrapWriteDelegate(prisma.memberProfile),
        account: wrapWriteDelegate(prisma.account),
        accountProfileLink: wrapWriteDelegate(prisma.accountProfileLink),
        roleAssignment: wrapWriteDelegate(prisma.roleAssignment),
        relationship: wrapWriteDelegate(prisma.relationship),
        $executeRaw: jest.fn(async (_strings: TemplateStringsArray, ...values: unknown[]) => {
          const lockKey = values.map((v) => String(v)).join(':');
          if (!ownedKeys.has(lockKey)) {
            while (activeLocks.has(lockKey)) {
              await activeLocks.get(lockKey);
            }
            let release!: () => void;
            const lockPromise = new Promise<void>((resolve) => {
              release = resolve;
            });
            activeLocks.set(lockKey, lockPromise);
            ownedKeys.add(lockKey);
            heldLocks.push(() => {
              if (activeLocks.get(lockKey) === lockPromise) {
                activeLocks.delete(lockKey);
              }
              release();
            });
            // Refresh snapshot after lock acquisition so prior committed concurrent tx state is preserved.
            snapshot = takeSnapshot();
            await Promise.resolve();
          }
          return 1;
        }),
      };

      try {
        return await cb(txClient);
      } catch (err) {
        if (txMutated) {
          store.clans = snapshot.clans;
          store.branches = snapshot.branches;
          store.profiles = snapshot.profiles;
          store.links = snapshot.links;
          store.roles = snapshot.roles;
          store.relationships = snapshot.relationships;
          store.accountStatuses = snapshot.accountStatuses;
        }
        throw err;
      } finally {
        for (const release of heldLocks) {
          release();
        }
      }
    }),
  };

  return {
    prisma,
    getStore: () => store,
    setFailOnRoleCreate: (v: boolean) => {
      failOnRoleAssignmentCreate = v;
    },
  };
}

/**
 * Bộ kiểm tra tổ tiên trên đồ thị `store.relationships` mô phỏng `TreeRepository.isAncestor` (B3-01).
 */
function makeInMemoryAncestorChecker(getStore: () => InMemoryStore): TreeAncestorChecker {
  return {
    async isAncestor(ancestorId: string, descendantId: string): Promise<boolean> {
      const edges = getStore().relationships.filter(
        (r) => r.type === RelationType.PARENT_CHILD && r.active,
      );
      const parentsOf = new Map<string, string[]>();
      for (const e of edges) {
        const list = parentsOf.get(e.toId) ?? [];
        list.push(e.fromId);
        parentsOf.set(e.toId, list);
      }
      const visited = new Set<string>();
      const queue = [...(parentsOf.get(descendantId) ?? [])];
      while (queue.length > 0) {
        const current = queue.shift()!;
        if (current === ancestorId) return true;
        if (visited.has(current)) continue;
        visited.add(current);
        for (const p of parentsOf.get(current) ?? []) {
          queue.push(p);
        }
      }
      return false;
    },
  };
}

function unlinkedUser(id: string, isTechSupport = false): AuthUser {
  return {
    id,
    profileId: null,
    clanId: null,
    profileLinks: [],
    roles: isTechSupport ? [{ type: RoleType.TECH_SUPPORT, clanId: 'any', branchId: null }] : [],
  };
}

function memberUser(
  id: string,
  clanId: string,
  profileId: string,
  roles: AuthUser['roles'] = [],
): AuthUser {
  return {
    id,
    profileId,
    clanId,
    profileLinks: [{ clanId, profileId }],
    roles,
  };
}

function buildGenealogyFacade(
  prisma: PrismaService,
  policy: PolicyService,
  audit: AuditService,
  profileService: ProfileService,
  ancestorChecker: TreeAncestorChecker,
): GenealogyService {
  const relationshipService = new RelationshipService(prisma, policy, audit, ancestorChecker);
  return new GenealogyService(
    new ClanService(prisma, policy, audit, profileService, relationshipService),
    new BranchService(prisma, policy, audit),
    relationshipService,
  );
}

describe('GenealogyService (B2-01, B2-02, B2-04)', () => {
  let db: ReturnType<typeof makeGenealogyMockDb>;
  let service: GenealogyService;
  let profileService: ProfileService;
  let relationshipService: RelationshipService;
  let auditMock: { log: jest.Mock };

  beforeEach(() => {
    db = makeGenealogyMockDb();
    auditMock = { log: jest.fn().mockResolvedValue(undefined) };
    const policy = new PolicyService();
    profileService = new ProfileService(
      db.prisma as unknown as PrismaService,
      policy,
      auditMock as unknown as AuditService,
    );
    const ancestorChecker = makeInMemoryAncestorChecker(db.getStore);
    relationshipService = new RelationshipService(
      db.prisma as unknown as PrismaService,
      policy,
      auditMock as unknown as AuditService,
      ancestorChecker,
    );
    service = new GenealogyService(
      new ClanService(
        db.prisma as unknown as PrismaService,
        policy,
        auditMock as unknown as AuditService,
        profileService,
        relationshipService,
      ),
      new BranchService(
        db.prisma as unknown as PrismaService,
        policy,
        auditMock as unknown as AuditService,
      ),
      relationshipService,
    );
  });

  describe('B2-01: Khởi tạo dòng họ (POST /clans - UC-07)', () => {
    it('tạo Clan, hồ sơ tổ tiên, hồ sơ người tạo, RoleAssignment CLAN_HEAD và audit trong một transaction; gọi lần hai báo lỗi', async () => {
      const creatorAccount = unlinkedUser('acc-founder');
      const result = await service.createClan(creatorAccount, {
        name: 'Dòng họ Nguyễn Văn',
        clanCode: 'CLAN-NV-01',
        ancestor: {
          fullName: 'Nguyễn Văn Tổ',
          gender: Gender.MALE,
          status: MemberStatus.DECEASED,
        },
        creator: {
          fullName: 'Nguyễn Văn An',
          gender: Gender.MALE,
          generation: 3,
        },
      });

      expect(result.clan.clanCode).toBe('CLAN-NV-01');
      expect(result.ancestorProfile.generation).toBe(1);
      expect(result.ancestorProfile.accountId).toBeNull();
      expect(result.creatorProfile.accountId).toBe('acc-founder');
      expect(result.role).toBe(RoleType.CLAN_HEAD);

      const state = db.getStore();
      expect(state.clans).toHaveLength(1);
      expect(state.profiles).toHaveLength(2);
      expect(state.links).toHaveLength(1);
      expect(state.roles).toHaveLength(1);
      expect(state.roles[0].type).toBe(RoleType.CLAN_HEAD);
      expect(auditMock.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'INIT_CLAN',
          entityType: 'CLAN',
          entityId: result.clan.id,
        }),
      );

      // Tài khoản trống khác có thể khởi tạo dòng họ độc lập, còn tài khoản đã gắn dòng họ thì bị từ chối
      const second = await service.createClan(unlinkedUser('acc-second'), {
        name: 'Dòng họ Thứ Hai',
        ancestor: { fullName: 'Tổ 2', gender: Gender.MALE },
        creator: { fullName: 'Người 2', gender: Gender.MALE },
      });
      expect(second.clan.id).not.toBe(result.clan.id);
      expect(second.role).toBe(RoleType.CLAN_HEAD);

      const clanHeadAsAuth = memberUser('acc-founder', result.clan.id, result.creatorProfile.id, [
        { type: RoleType.CLAN_HEAD, clanId: result.clan.id, branchId: null },
      ]);
      await expect(
        service.createClan(clanHeadAsAuth, {
          name: 'Dòng họ Lần Hai',
          ancestor: { fullName: 'Tổ 2', gender: Gender.MALE },
          creator: { fullName: 'Người 2', gender: Gender.MALE },
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('hoàn tác toàn bộ transaction nếu phát sinh lỗi giữa chừng', async () => {
      db.setFailOnRoleCreate(true);

      await expect(
        service.createClan(unlinkedUser('acc-rollback'), {
          name: 'Dòng họ Lỗi Giữa Chừng',
          ancestor: { fullName: 'Cụ Tổ', gender: Gender.MALE },
          creator: { fullName: 'Người Tạo', gender: Gender.MALE },
        }),
      ).rejects.toThrow('Injected DB failure mid-transaction');

      const state = db.getStore();
      expect(state.clans).toHaveLength(0);
      expect(state.profiles).toHaveLength(0);
      expect(state.links).toHaveLength(0);
      expect(state.roles).toHaveLength(0);
    });

    it('từ chối tài khoản TECH_SUPPORT khởi tạo dòng họ', async () => {
      await expect(
        service.createClan(unlinkedUser('acc-tech', true), {
          name: 'Họ Test',
          ancestor: { fullName: 'Tổ', gender: Gender.MALE },
          creator: { fullName: 'KTV', gender: Gender.MALE },
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('1.5: hỗ trợ CHILD, DESCENDANT với các đời trung gian, UNKNOWN mặc định và luôn gán Clan.rootProfileId = Cụ Tổ', async () => {
      // CHILD: nối Cụ Tổ -> người khởi tạo, đời 2
      const childInit = await service.createClan(unlinkedUser('acc-child-init'), {
        name: 'Dòng họ Con Trực Tiếp',
        clanCode: 'CLAN-CHILD-1',
        ancestor: { fullName: 'Cụ Tổ', gender: Gender.MALE },
        creator: {
          fullName: 'Con Trực Tiếp',
          gender: Gender.MALE,
          generation: 5,
          relationToAncestor: CreatorRelationToAncestor.CHILD,
        },
      });
      expect(childInit.clan.rootProfileId).toBe(childInit.ancestorProfile.id);
      expect(childInit.creatorProfile.generation).toBe(2);
      expect(db.getStore().relationships).toHaveLength(1);
      expect(db.getStore().relationships[0]).toMatchObject({
        type: RelationType.PARENT_CHILD,
        fromId: childInit.ancestorProfile.id,
        toId: childInit.creatorProfile.id,
      });

      // Reset store để kiểm thử DESCENDANT và validation
      db = makeGenealogyMockDb();
      const policy = new PolicyService();
      profileService = new ProfileService(
        db.prisma as unknown as PrismaService,
        policy,
        auditMock as unknown as AuditService,
      );
      relationshipService = new RelationshipService(
        db.prisma as unknown as PrismaService,
        policy,
        auditMock as unknown as AuditService,
        makeInMemoryAncestorChecker(db.getStore),
      );
      service = new GenealogyService(
        new ClanService(
          db.prisma as unknown as PrismaService,
          policy,
          auditMock as unknown as AuditService,
          profileService,
          relationshipService,
        ),
        new BranchService(
          db.prisma as unknown as PrismaService,
          policy,
          auditMock as unknown as AuditService,
        ),
        relationshipService,
      );

      // DESCENDANT thiếu intermediates -> 400
      await expect(
        service.createClan(unlinkedUser('acc-desc-err'), {
          name: 'Họ Thiếu Trung Gian',
          ancestor: { fullName: 'Cụ Tổ', gender: Gender.MALE },
          creator: {
            fullName: 'Hậu Duệ',
            gender: Gender.MALE,
            relationToAncestor: CreatorRelationToAncestor.DESCENDANT,
          },
        }),
      ).rejects.toThrow(BadRequestException);

      // CHILD hoặc UNKNOWN gửi intermediates -> 400
      await expect(
        service.createClan(unlinkedUser('acc-child-err'), {
          name: 'Họ Sai Tham Số',
          ancestor: { fullName: 'Cụ Tổ', gender: Gender.MALE },
          creator: {
            fullName: 'Con',
            gender: Gender.MALE,
            relationToAncestor: CreatorRelationToAncestor.CHILD,
            intermediates: [
              { fullName: 'Thừa', gender: Gender.MALE, status: MemberStatus.DECEASED },
            ],
          },
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.createClan(unlinkedUser('acc-unk-err'), {
          name: 'Họ Sai Tham Số 2',
          ancestor: { fullName: 'Cụ Tổ', gender: Gender.MALE },
          creator: {
            fullName: 'Chưa Rõ',
            gender: Gender.MALE,
            relationToAncestor: CreatorRelationToAncestor.UNKNOWN,
            intermediates: [
              { fullName: 'Thừa', gender: Gender.MALE, status: MemberStatus.DECEASED },
            ],
          },
        }),
      ).rejects.toThrow(BadRequestException);

      // DESCENDANT với 2 đời trung gian -> tạo chuỗi 4 đời (1..4) và gán rootProfileId = Cụ Tổ
      const descInit = await service.createClan(unlinkedUser('acc-desc-ok'), {
        name: 'Dòng họ Bốn Đời',
        clanCode: 'CLAN-DESC-4',
        ancestor: { fullName: 'Cụ Tổ Đời 1', gender: Gender.MALE },
        creator: {
          fullName: 'Cháu Đời 4',
          gender: Gender.MALE,
          relationToAncestor: CreatorRelationToAncestor.DESCENDANT,
          intermediates: [
            { fullName: 'Ông Đời 2', gender: Gender.MALE, status: MemberStatus.DECEASED },
            { fullName: 'Cha Đời 3', gender: Gender.MALE, status: MemberStatus.ALIVE },
          ],
        },
      });
      expect(descInit.clan.rootProfileId).toBe(descInit.ancestorProfile.id);
      expect(descInit.ancestorProfile.generation).toBe(1);
      expect(descInit.intermediateProfiles).toHaveLength(2);
      expect(descInit.intermediateProfiles![0].generation).toBe(2);
      expect(descInit.intermediateProfiles![1].generation).toBe(3);
      expect(descInit.creatorProfile.generation).toBe(4);
      expect(db.getStore().relationships).toHaveLength(3);
      expect(db.getStore().relationships.map((r) => [r.fromId, r.toId])).toEqual([
        [descInit.ancestorProfile.id, descInit.intermediateProfiles![0].id],
        [descInit.intermediateProfiles![0].id, descInit.intermediateProfiles![1].id],
        [descInit.intermediateProfiles![1].id, descInit.creatorProfile.id],
      ]);

      // UNKNOWN không gửi generation -> để trống (null), không tự gán 2
      db = makeGenealogyMockDb();
      profileService = new ProfileService(
        db.prisma as unknown as PrismaService,
        policy,
        auditMock as unknown as AuditService,
      );
      relationshipService = new RelationshipService(
        db.prisma as unknown as PrismaService,
        policy,
        auditMock as unknown as AuditService,
        makeInMemoryAncestorChecker(db.getStore),
      );
      service = new GenealogyService(
        new ClanService(
          db.prisma as unknown as PrismaService,
          policy,
          auditMock as unknown as AuditService,
          profileService,
          relationshipService,
        ),
        new BranchService(
          db.prisma as unknown as PrismaService,
          policy,
          auditMock as unknown as AuditService,
        ),
        relationshipService,
      );

      const unknownNoGen = await service.createClan(unlinkedUser('acc-unk-nogen'), {
        name: 'Dòng họ Chưa Rõ Đời',
        clanCode: 'CLAN-UNK-NULL',
        ancestor: { fullName: 'Cụ Tổ', gender: Gender.MALE },
        creator: {
          fullName: 'Người Tạo Chưa Rõ Đời',
          gender: Gender.MALE,
          relationToAncestor: CreatorRelationToAncestor.UNKNOWN,
        },
      });
      expect(unknownNoGen.clan.rootProfileId).toBe(unknownNoGen.ancestorProfile.id);
      expect(unknownNoGen.creatorProfile.generation).toBeNull();
      expect(db.getStore().relationships).toHaveLength(0);
    });

    it('1.2: applyCreateRelationshipInTx chuyển Clan.rootProfileId lên người cha/mẹ khi con đang là gốc và ghi CHANGE_TREE_ROOT', async () => {
      const init = await service.createClan(unlinkedUser('acc-root-promo'), {
        name: 'Dòng họ Nâng Gốc',
        clanCode: 'CLAN-PROMO',
        ancestor: { fullName: 'Cụ Tổ Cũ', gender: Gender.MALE },
        creator: { fullName: 'Trưởng Họ', gender: Gender.MALE },
      });
      const clanHead = memberUser('acc-root-promo', init.clan.id, init.creatorProfile.id, [
        { type: RoleType.CLAN_HEAD, clanId: init.clan.id, branchId: null },
      ]);
      const olderAncestor = await profileService.createProfile(clanHead, {
        fullName: 'Cụ Tổ Mới Cao Hơn',
        gender: Gender.MALE,
        status: MemberStatus.DECEASED,
      });

      auditMock.log.mockClear();
      const rel = await service.createRelationship(clanHead, {
        type: RelationType.PARENT_CHILD,
        fromId: olderAncestor.id,
        toId: init.ancestorProfile.id,
      });

      const updatedClan = db.getStore().clans.find((c) => c.id === init.clan.id)!;
      expect(updatedClan.rootProfileId).toBe(olderAncestor.id);
      expect(auditMock.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'CHANGE_TREE_ROOT',
          entityType: 'CLAN',
          entityId: init.clan.id,
          before: { rootProfileId: init.ancestorProfile.id },
          after: { rootProfileId: olderAncestor.id, relationshipId: rel.id, shiftedProfiles: 1 },
        }),
      );
    });

    it('reports init-status availability before showing the UC-07 form (Sequence Diagram Fig. 13)', async () => {
      const unlinked = unlinkedUser('acc-check');
      const tech = unlinkedUser('acc-tech', true);

      await expect(service.getInitStatus(unlinked)).resolves.toEqual({
        initialized: false,
        canInitialize: true,
        requiresSetupCode: false,
        reason: null,
      });
      await expect(service.getInitStatus(tech)).resolves.toMatchObject({
        initialized: false,
        canInitialize: false,
      });

      const created = await service.createClan(unlinked, {
        name: 'Dòng họ Kiểm Tra',
        ancestor: { fullName: 'Cụ Tổ', gender: Gender.MALE },
        creator: { fullName: 'Trưởng Họ', gender: Gender.MALE },
      });

      await expect(service.getInitStatus(unlinkedUser('acc-other'))).resolves.toEqual({
        initialized: true,
        canInitialize: true,
        requiresSetupCode: false,
        reason: null,
      });
      await expect(
        service.getInitStatus(
          memberUser('acc-check', created.clan.id, created.creatorProfile.id, [
            { type: RoleType.CLAN_HEAD, clanId: created.clan.id, branchId: null },
          ]),
        ),
      ).resolves.toMatchObject({
        initialized: true,
        canInitialize: false,
      });
    });
  });

  describe('CLAN_SETUP_CODE tùy chọn', () => {
    it.each(['production', 'staging', 'PRODUCTION', '', '   ', undefined])(
      'NODE_ENV=%p chưa đặt CLAN_SETUP_CODE vẫn cho khởi tạo dòng họ mới',
      async (nodeEnv) => {
        const previous = process.env.NODE_ENV;
        if (nodeEnv === undefined) {
          delete process.env.NODE_ENV;
        } else {
          process.env.NODE_ENV = nodeEnv;
        }
        try {
          const user = unlinkedUser(`acc-no-code-${nodeEnv ?? 'undef'}`);
          await expect(service.getInitStatus(user)).resolves.toEqual({
            initialized: false,
            canInitialize: true,
            requiresSetupCode: false,
            reason: null,
          });
          const created = await service.createClan(user, {
            name: 'Dòng họ Mở',
            ancestor: { fullName: 'Cụ Tổ', gender: Gender.MALE },
            creator: { fullName: 'Người Tạo', gender: Gender.MALE },
          });
          expect(created.role).toBe(RoleType.CLAN_HEAD);
        } finally {
          if (previous === undefined) {
            delete process.env.NODE_ENV;
          } else {
            process.env.NODE_ENV = previous;
          }
        }
      },
    );

    it.each(['development', ' development ', 'test', ' test '])(
      'NODE_ENV=%p không đặt CLAN_SETUP_CODE vẫn cho khởi tạo bình thường',
      async (nodeEnv) => {
        const previous = process.env.NODE_ENV;
        process.env.NODE_ENV = nodeEnv;
        try {
          const user = unlinkedUser(`acc-${nodeEnv}`);
          await expect(service.getInitStatus(user)).resolves.toEqual({
            initialized: false,
            canInitialize: true,
            requiresSetupCode: false,
            reason: null,
          });
          const created = await service.createClan(user, {
            name: `Dòng họ ${nodeEnv}`,
            ancestor: { fullName: 'Cụ Tổ', gender: Gender.MALE },
            creator: { fullName: 'Trưởng Họ', gender: Gender.MALE },
          });
          expect(created.role).toBe(RoleType.CLAN_HEAD);
        } finally {
          if (previous === undefined) {
            delete process.env.NODE_ENV;
          } else {
            process.env.NODE_ENV = previous;
          }
        }
      },
    );

    it.each(['production', 'staging', undefined])(
      'NODE_ENV=%p đã đặt CLAN_SETUP_CODE thì yêu cầu nhập đúng mã mới khởi tạo được',
      async (nodeEnv) => {
        const previous = process.env.NODE_ENV;
        if (nodeEnv === undefined) {
          delete process.env.NODE_ENV;
        } else {
          process.env.NODE_ENV = nodeEnv;
        }
        try {
          const setupCode = 'secret-setup-code-1234';
          const configMock = {
            get: (key: string) => (key === 'CLAN_SETUP_CODE' ? setupCode : undefined),
          } as unknown as ConfigService;
          const clanWithCode = new ClanService(
            db.prisma as unknown as PrismaService,
            new PolicyService(),
            auditMock as unknown as AuditService,
            profileService,
            relationshipService,
            configMock,
          );
          const user = unlinkedUser('acc-with-code');

          await expect(clanWithCode.getInitStatus(user)).resolves.toEqual({
            initialized: false,
            canInitialize: true,
            requiresSetupCode: true,
            reason: null,
          });
          await expect(
            clanWithCode.createClan(user, {
              name: 'Dòng họ Bảo Vệ',
              ancestor: { fullName: 'Cụ Tổ', gender: Gender.MALE },
              creator: { fullName: 'Người Khởi Tạo', gender: Gender.MALE },
            }),
          ).rejects.toThrow('Mã khởi tạo dòng họ không đúng');
          await expect(
            clanWithCode.createClan(user, {
              name: 'Dòng họ Bảo Vệ',
              setupCode: 'sai-ma',
              ancestor: { fullName: 'Cụ Tổ', gender: Gender.MALE },
              creator: { fullName: 'Người Khởi Tạo', gender: Gender.MALE },
            }),
          ).rejects.toThrow('Mã khởi tạo dòng họ không đúng');

          const created = await clanWithCode.createClan(user, {
            name: 'Dòng họ Bảo Vệ',
            setupCode,
            ancestor: { fullName: 'Cụ Tổ', gender: Gender.MALE },
            creator: { fullName: 'Người Khởi Tạo', gender: Gender.MALE },
          });
          expect(created.role).toBe(RoleType.CLAN_HEAD);
        } finally {
          if (previous === undefined) {
            delete process.env.NODE_ENV;
          } else {
            process.env.NODE_ENV = previous;
          }
        }
      },
    );
  });

  describe('B2-02: Quản lý chi (GET/POST/PATCH /branches - UC-08)', () => {
    it('chỉ CLAN_HEAD tạo/sửa chi; BRANCH_HEAD không tạo/sửa được chi kể cả chi mình hay chi khác', async () => {
      const init = await service.createClan(unlinkedUser('acc-head'), {
        name: 'Dòng họ Trần',
        ancestor: { fullName: 'Trần Thủy Tổ', gender: Gender.MALE },
        creator: { fullName: 'Trần Trưởng Họ', gender: Gender.MALE },
      });

      const clanId = init.clan.id;
      const clanHead = memberUser('acc-head', clanId, init.creatorProfile.id, [
        { type: RoleType.CLAN_HEAD, clanId, branchId: null },
      ]);

      // Tạo Chi 1 và Chi 2 (chi chưa có Trưởng chi vẫn tạo được)
      const chi1 = await service.createBranch(clanHead, { name: 'Chi Trưởng' });
      const chi2 = await service.createBranch(clanHead, { name: 'Chi Thứ' });
      expect(chi1.branchHead).toBeNull();
      expect(chi2.branchHead).toBeNull();

      // Trùng tên chi -> 409
      await expect(service.createBranch(clanHead, { name: 'chi trưởng' })).rejects.toThrow(
        ConflictException,
      );

      // Tạo hồ sơ đã liên kết tài khoản ở Chi 1 để bổ nhiệm làm Trưởng chi 1
      const b1Profile = await profileService.createProfile(clanHead, {
        branchId: chi1.id,
        fullName: 'Trần Văn Bình',
        gender: Gender.MALE,
        generation: 3,
      });
      const storedB1 = db.getStore().profiles.find((p) => p.id === b1Profile.id)!;
      storedB1.accountId = 'acc-branch-head-1';
      db.getStore().links.push({
        id: 'link-b1',
        accountId: 'acc-branch-head-1',
        clanId,
        profileId: b1Profile.id,
        linkedAt: new Date(),
      });

      // Ghi trước quan hệ để kiểm chứng BR-04 không thay đổi quan hệ huyết thống khi gán/bỏ Trưởng chi
      await service.createRelationship(clanHead, {
        type: RelationType.PARENT_CHILD,
        fromId: init.ancestorProfile.id,
        toId: b1Profile.id,
      });
      const relCountBefore = db.getStore().relationships.length;

      // CLAN_HEAD gán Trưởng chi 1
      const updatedChi1 = await service.updateBranch(clanHead, chi1.id, {
        branchHeadProfileId: b1Profile.id,
      });
      expect(updatedChi1.branchHead).toEqual({
        accountId: 'acc-branch-head-1',
        profileId: b1Profile.id,
        fullName: 'Trần Văn Bình',
      });

      // Đóng vai Trưởng chi 1 -> bị chặn 403 khi tạo chi mới hoặc sửa Chi 2 hay Chi 1
      const branchHead1 = memberUser('acc-branch-head-1', clanId, b1Profile.id, [
        { type: RoleType.BRANCH_HEAD, clanId, branchId: chi1.id },
      ]);
      await expect(service.createBranch(branchHead1, { name: 'Chi Lậu' })).rejects.toThrow(
        ForbiddenException,
      );
      await expect(
        service.updateBranch(branchHead1, chi2.id, { name: 'Sửa Chi Thứ' }),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        service.updateBranch(branchHead1, chi1.id, { name: 'Tự Đổi Tên' }),
      ).rejects.toThrow(ForbiddenException);

      // Trưởng chi xem được danh sách các chi qua GET /branches (bao gồm tìm kiếm theo tên chi UI-06)
      const listResult = await service.listBranches(branchHead1, { limit: 20 });
      expect(listResult.items).toHaveLength(2);
      const filteredBranches = await service.listBranches(branchHead1, {
        limit: 20,
        search: 'thứ',
      });
      expect(filteredBranches.items.map((b) => b.name)).toEqual(['Chi Thứ']);

      // CLAN_HEAD bỏ trống Trưởng chi (null) và đổi tên chi -> quan hệ huyết thống vẫn nguyên vẹn (BR-04)
      const clearedChi1 = await service.updateBranch(clanHead, chi1.id, {
        name: 'Chi Cả',
        branchHeadProfileId: null,
      });
      expect(clearedChi1.name).toBe('Chi Cả');
      expect(clearedChi1.branchHead).toBeNull();
      expect(db.getStore().relationships).toHaveLength(relCountBefore);
    });

    it('gắn branchId khi bổ nhiệm hồ sơ chưa thuộc chi, chặn tài khoản LOCKED và không đếm hồ sơ REMOVED vào memberCount', async () => {
      const init = await service.createClan(unlinkedUser('acc-b2-edge'), {
        name: 'Dòng họ Vũ',
        ancestor: { fullName: 'Vũ Tổ', gender: Gender.MALE },
        creator: { fullName: 'Vũ Trưởng Họ', gender: Gender.MALE },
      });
      const clanId = init.clan.id;
      const clanHead = memberUser('acc-b2-edge', clanId, init.creatorProfile.id, [
        { type: RoleType.CLAN_HEAD, clanId, branchId: null },
      ]);

      const chi = await service.createBranch(clanHead, { name: 'Chi Mới' });

      // Hồ sơ liên kết tài khoản LOCKED -> bị chặn BadRequestException
      const pLocked = await profileService.createProfile(clanHead, {
        branchId: chi.id,
        fullName: 'Vũ Bị Khóa',
        gender: Gender.MALE,
      });
      db.getStore().profiles.find((p) => p.id === pLocked.id)!.accountId = 'acc-locked';
      db.getStore().links.push({
        id: 'link-locked',
        accountId: 'acc-locked',
        clanId,
        profileId: pLocked.id,
        linkedAt: new Date(),
      });
      db.getStore().accountStatuses.set('acc-locked', AccountStatus.LOCKED);

      await expect(
        service.updateBranch(clanHead, chi.id, { branchHeadProfileId: pLocked.id }),
      ).rejects.toThrow(BadRequestException);

      // Xóa mềm pLocked -> memberCount không đếm hồ sơ REMOVED
      await profileService.softDeleteProfile(clanHead, pLocked.id);

      // Hồ sơ branchId = null, tài khoản ACTIVE -> tự gắn branchId khi làm Trưởng chi
      const pUnbranched = await profileService.createProfile(clanHead, {
        fullName: 'Vũ Chưa Có Chi',
        gender: Gender.MALE,
      });
      expect(pUnbranched.branchId).toBeNull();
      db.getStore().profiles.find((p) => p.id === pUnbranched.id)!.accountId = 'acc-bh-active';
      db.getStore().links.push({
        id: 'link-bh-active',
        accountId: 'acc-bh-active',
        clanId,
        profileId: pUnbranched.id,
        linkedAt: new Date(),
      });

      const assigned = await service.updateBranch(clanHead, chi.id, {
        branchHeadProfileId: pUnbranched.id,
      });
      expect(assigned.branchHead?.profileId).toBe(pUnbranched.id);
      expect(assigned.memberCount).toBe(1);
      expect(db.getStore().profiles.find((p) => p.id === pUnbranched.id)!.branchId).toBe(chi.id);

      // Không thể bổ nhiệm cùng tài khoản đang làm Trưởng chi ở chi khác (cũng như khi chuyển chi khác)
      const chiKhac = await service.createBranch(clanHead, { name: 'Chi Khác' });
      // Giả lập pUnbranched chưa gắn chi (hoặc trường hợp kiểm tra role BRANCH_HEAD chi khác) -> vẫn bị chặn bởi headElsewhere
      db.getStore().profiles.find((p) => p.id === pUnbranched.id)!.branchId = null;
      await expect(
        service.updateBranch(clanHead, chiKhac.id, { branchHeadProfileId: pUnbranched.id }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('B2-04: Quan hệ phả hệ (POST /relationships - UC-10)', () => {
    it('chặn tự tham chiếu, trùng lặp (cả SPOUSE hai chiều), và chặn vòng tổ tiên 3 đời A -> B -> C -> A', async () => {
      const init = await service.createClan(unlinkedUser('acc-rel-head'), {
        name: 'Dòng họ Lê',
        ancestor: { fullName: 'Lê Tổ (A)', gender: Gender.MALE },
        creator: { fullName: 'Lê Trưởng Họ', gender: Gender.MALE },
      });
      const clanId = init.clan.id;
      const clanHead = memberUser('acc-rel-head', clanId, init.creatorProfile.id, [
        { type: RoleType.CLAN_HEAD, clanId, branchId: null },
      ]);

      const chi = await service.createBranch(clanHead, { name: 'Chi Một' });
      const nodeA = init.ancestorProfile;
      const nodeB = await profileService.createProfile(clanHead, {
        branchId: chi.id,
        fullName: 'Lê Đời Hai (B)',
        gender: Gender.MALE,
        generation: 2,
      });
      const nodeC = await profileService.createProfile(clanHead, {
        branchId: chi.id,
        fullName: 'Lê Đời Ba (C)',
        gender: Gender.MALE,
        generation: 3,
      });
      const spouseB = await profileService.createProfile(clanHead, {
        branchId: chi.id,
        fullName: 'Vợ Ông B',
        gender: Gender.FEMALE,
        generation: 2,
      });

      // 1. Tự tham chiếu bị chặn
      await expect(
        service.createRelationship(clanHead, {
          type: RelationType.PARENT_CHILD,
          fromId: nodeB.id,
          toId: nodeB.id,
        }),
      ).rejects.toThrow(BadRequestException);

      // 2. Tạo chuỗi 3 đời: A -> B -> C
      await service.createRelationship(clanHead, {
        type: RelationType.PARENT_CHILD,
        fromId: nodeA.id,
        toId: nodeB.id,
      });
      await service.createRelationship(clanHead, {
        type: RelationType.PARENT_CHILD,
        fromId: nodeB.id,
        toId: nodeC.id,
      });

      // 3. Thử nối vòng 3 đời C -> A -> bị chặn BadRequestException (cháu không thể làm cha ông)
      await expect(
        service.createRelationship(clanHead, {
          type: RelationType.PARENT_CHILD,
          fromId: nodeC.id,
          toId: nodeA.id,
        }),
      ).rejects.toThrow(BadRequestException);

      // 4. Vòng trực tiếp 2 đời B -> A cũng bị chặn (ngay cả với StubTreeAncestorChecker trả false)
      await expect(
        service.createRelationship(clanHead, {
          type: RelationType.PARENT_CHILD,
          fromId: nodeB.id,
          toId: nodeA.id,
        }),
      ).rejects.toThrow(BadRequestException);

      // 5. Quan hệ PARENT_CHILD trùng lặp -> 409 ConflictException
      await expect(
        service.createRelationship(clanHead, {
          type: RelationType.PARENT_CHILD,
          fromId: nodeA.id,
          toId: nodeB.id,
        }),
      ).rejects.toThrow(ConflictException);

      // 6. Quan hệ SPOUSE trùng cả hai chiều (B, spouseB) và (spouseB, B) -> 409
      await service.createRelationship(clanHead, {
        type: RelationType.SPOUSE,
        fromId: nodeB.id,
        toId: spouseB.id,
      });
      await expect(
        service.createRelationship(clanHead, {
          type: RelationType.SPOUSE,
          fromId: nodeB.id,
          toId: spouseB.id,
        }),
      ).rejects.toThrow(ConflictException);
      await expect(
        service.createRelationship(clanHead, {
          type: RelationType.SPOUSE,
          fromId: spouseB.id,
          toId: nodeB.id,
        }),
      ).rejects.toThrow(ConflictException);

      // 7. Chặn quan hệ mâu thuẫn: cha/mẹ - con hoặc tổ tiên - hậu duệ không thể thành vợ/chồng; vợ/chồng không thể thành cha - con
      await expect(
        service.createRelationship(clanHead, {
          type: RelationType.SPOUSE,
          fromId: nodeA.id,
          toId: nodeB.id,
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.createRelationship(clanHead, {
          type: RelationType.SPOUSE,
          fromId: nodeA.id,
          toId: nodeC.id,
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.createRelationship(clanHead, {
          type: RelationType.PARENT_CHILD,
          fromId: nodeB.id,
          toId: spouseB.id,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('chặn quan hệ khác dòng họ, hồ sơ REMOVED, và kiểm phạm vi chi với BRANCH_HEAD', async () => {
      const init = await service.createClan(unlinkedUser('acc-rel-2'), {
        name: 'Dòng họ Phạm',
        ancestor: { fullName: 'Phạm Tổ', gender: Gender.MALE },
        creator: { fullName: 'Phạm Trưởng Họ', gender: Gender.MALE },
      });
      const clanId = init.clan.id;
      const clanHead = memberUser('acc-rel-2', clanId, init.creatorProfile.id, [
        { type: RoleType.CLAN_HEAD, clanId, branchId: null },
      ]);

      const chi1 = await service.createBranch(clanHead, { name: 'Chi 1' });
      const chi2 = await service.createBranch(clanHead, { name: 'Chi 2' });
      const p1 = await profileService.createProfile(clanHead, {
        branchId: chi1.id,
        fullName: 'Người Chi 1',
        gender: Gender.MALE,
      });
      const p2 = await profileService.createProfile(clanHead, {
        branchId: chi2.id,
        fullName: 'Người Chi 2',
        gender: Gender.FEMALE,
      });

      const branchHead1 = memberUser('acc-bh-1', clanId, p1.id, [
        { type: RoleType.BRANCH_HEAD, clanId, branchId: chi1.id },
      ]);

      // BRANCH_HEAD chi 1 không được nối người sang chi 2 -> 403
      await expect(
        service.createRelationship(branchHead1, {
          type: RelationType.SPOUSE,
          fromId: p1.id,
          toId: p2.id,
        }),
      ).rejects.toThrow(ForbiddenException);

      // Hồ sơ khác dòng họ -> 400
      db.getStore().profiles.push({
        id: 'prof-foreign',
        clanId: 'foreign-clan',
        branchId: null,
        accountId: null,
        fullName: 'Người Ngoại Tộc',
        gender: Gender.MALE,
        phone: null,
        email: null,
        address: null,
        hometown: null,
        bio: null,
        birthDate: null,
        deathDate: null,
        deathCalendar: null,
        status: MemberStatus.ALIVE,
        generation: 1,
        version: 1,
        portraitMediaId: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      await expect(
        service.createRelationship(clanHead, {
          type: RelationType.PARENT_CHILD,
          fromId: p1.id,
          toId: 'prof-foreign',
        }),
      ).rejects.toThrow(BadRequestException);

      // Hồ sơ đã xóa mềm -> 400
      await profileService.softDeleteProfile(clanHead, p2.id);
      await expect(
        service.createRelationship(clanHead, {
          type: RelationType.SPOUSE,
          fromId: p1.id,
          toId: p2.id,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('StubTreeAncestorChecker trả false tạm thời và DB trigger vòng tổ tiên được map sang BadRequestException', async () => {
      const stub = new StubTreeAncestorChecker();
      expect(await stub.isAncestor('a', 'b')).toBe(false);

      const serviceWithStub = buildGenealogyFacade(
        db.prisma as unknown as PrismaService,
        new PolicyService(),
        auditMock as unknown as AuditService,
        profileService,
        stub,
      );
      const init = await serviceWithStub.createClan(unlinkedUser('acc-stub'), {
        name: 'Dòng họ Hoàng',
        ancestor: { fullName: 'Hoàng Tổ', gender: Gender.MALE },
        creator: { fullName: 'Hoàng Con', gender: Gender.MALE },
      });
      const head = memberUser('acc-stub', init.clan.id, init.creatorProfile.id, [
        { type: RoleType.CLAN_HEAD, clanId: init.clan.id, branchId: null },
      ]);

      // Giả lập trigger trg_relationship_no_cycle (P0001) từ PostgreSQL ném lỗi vòng tổ tiên
      db.prisma.relationship.create.mockRejectedValueOnce(
        new Error('Quan hệ tạo vòng tổ tiên (P0001)'),
      );
      await expect(
        serviceWithStub.createRelationship(head, {
          type: RelationType.PARENT_CHILD,
          fromId: init.creatorProfile.id,
          toId: init.ancestorProfile.id,
        }),
      ).rejects.toThrow(BadRequestException);

      db.prisma.relationship.create.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('Raw trigger exception', {
          code: 'P2010',
          clientVersion: '6.0.0',
          meta: { code: 'P0001' },
        }),
      );
      await expect(
        serviceWithStub.createRelationship(head, {
          type: RelationType.PARENT_CHILD,
          fromId: init.creatorProfile.id,
          toId: init.ancestorProfile.id,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('tự suy ra generation còn trống cho con/vợ chồng, giữ nguyên generation có sẵn và chỉ trả quan hệ active', async () => {
      const init = await service.createClan(unlinkedUser('acc-gen-sync'), {
        name: 'Dòng họ Bùi',
        ancestor: { fullName: 'Bùi Tổ', gender: Gender.MALE },
        creator: { fullName: 'Bùi Trưởng Họ', gender: Gender.MALE, generation: 2 },
      });
      const clanId = init.clan.id;
      const clanHead = memberUser('acc-gen-sync', clanId, init.creatorProfile.id, [
        { type: RoleType.CLAN_HEAD, clanId, branchId: null },
      ]);
      const chi = await service.createBranch(clanHead, { name: 'Chi Một' });

      const parent = await profileService.createProfile(clanHead, {
        branchId: chi.id,
        fullName: 'Bùi Cha',
        gender: Gender.MALE,
        generation: 2,
      });
      const childNull = await profileService.createProfile(clanHead, {
        branchId: chi.id,
        fullName: 'Bùi Con Trống Đời',
        gender: Gender.MALE,
      });
      const childExplicit = await profileService.createProfile(clanHead, {
        branchId: chi.id,
        fullName: 'Bùi Con Sẵn Đời',
        gender: Gender.MALE,
        generation: 5,
      });
      const spouseNull = await profileService.createProfile(clanHead, {
        branchId: chi.id,
        fullName: 'Vợ Ông Cha',
        gender: Gender.FEMALE,
      });

      await service.createRelationship(clanHead, {
        type: RelationType.PARENT_CHILD,
        fromId: parent.id,
        toId: childNull.id,
      });
      await service.createRelationship(clanHead, {
        type: RelationType.PARENT_CHILD,
        fromId: parent.id,
        toId: childExplicit.id,
      });
      await service.createRelationship(clanHead, {
        type: RelationType.SPOUSE,
        fromId: parent.id,
        toId: spouseNull.id,
      });

      const profiles = db.getStore().profiles;
      expect(profiles.find((p) => p.id === childNull.id)!.generation).toBe(3);
      expect(profiles.find((p) => p.id === childExplicit.id)!.generation).toBe(5);
      expect(profiles.find((p) => p.id === spouseNull.id)!.generation).toBe(2);

      db.getStore().relationships.push({
        id: 'rel-inactive',
        type: RelationType.SPOUSE,
        fromId: parent.id,
        toId: childExplicit.id,
        startDate: null,
        endReason: null,
        endDate: null,
        active: false,
      });
      const activeList = await service.listRelationships(clanHead, {});
      expect(activeList).toHaveLength(3);
      expect(activeList.some((r) => r.id === 'rel-inactive')).toBe(false);
    });

    it('rejects assigning a LOCKED account as Branch Head even when linked only via AccountProfileLink (NFR-02 / BR-04)', async () => {
      const init = await service.createClan(unlinkedUser('acc-lock-head'), {
        name: 'Dòng họ Vũ',
        ancestor: { fullName: 'Vũ Tổ', gender: Gender.MALE },
        creator: { fullName: 'Vũ Trưởng Họ', gender: Gender.MALE },
      });
      const clanId = init.clan.id;
      const clanHead = memberUser('acc-lock-head', clanId, init.creatorProfile.id, [
        { type: RoleType.CLAN_HEAD, clanId, branchId: null },
      ]);
      const chi2 = await service.createBranch(clanHead, { name: 'Chi Hai' });

      const linkedOnlyProfile = await profileService.createProfile(clanHead, {
        branchId: chi2.id,
        fullName: 'Thành Viên Tài Khoản Bị Khóa',
        gender: Gender.MALE,
      });

      const lockedAccountId = 'acc-locked-via-link';
      db.getStore().accountStatuses.set(lockedAccountId, AccountStatus.LOCKED);
      db.getStore().links.push({
        id: 'link-locked-1',
        accountId: lockedAccountId,
        clanId,
        profileId: linkedOnlyProfile.id,
        linkedAt: new Date(),
      });

      await expect(
        service.updateBranch(clanHead, chi2.id, { branchHeadProfileId: linkedOnlyProfile.id }),
      ).rejects.toThrow(BadRequestException);
    });

    it('soft-deactivates active relationships with branch-scope RBAC, audit logging, and allows re-creating same edge (UC-10 / Data Model Table 8)', async () => {
      const init = await service.createClan(unlinkedUser('acc-deact-head'), {
        name: 'Dòng họ Đỗ',
        ancestor: { fullName: 'Đỗ Tổ', gender: Gender.MALE },
        creator: { fullName: 'Đỗ Trưởng Họ', gender: Gender.MALE },
      });
      const clanId = init.clan.id;
      const clanHead = memberUser('acc-deact-head', clanId, init.creatorProfile.id, [
        { type: RoleType.CLAN_HEAD, clanId, branchId: null },
      ]);
      const chi1 = await service.createBranch(clanHead, { name: 'Chi 1' });
      const chi2 = await service.createBranch(clanHead, { name: 'Chi 2' });

      const p1 = await profileService.createProfile(clanHead, {
        branchId: chi1.id,
        fullName: 'Ông A Chi 1',
        gender: Gender.MALE,
        generation: 2,
      });
      const p2 = await profileService.createProfile(clanHead, {
        branchId: chi1.id,
        fullName: 'Bà B Chi 1',
        gender: Gender.FEMALE,
        generation: 2,
      });
      const p3 = await profileService.createProfile(clanHead, {
        branchId: chi2.id,
        fullName: 'Ông C Chi 2',
        gender: Gender.MALE,
        generation: 2,
      });

      const branchHead1 = memberUser('acc-deact-bh1', clanId, p1.id, [
        { type: RoleType.BRANCH_HEAD, clanId, branchId: chi1.id },
      ]);

      const spouseRel = await service.createRelationship(branchHead1, {
        type: RelationType.SPOUSE,
        fromId: p1.id,
        toId: p2.id,
        startDate: '1995-05-01',
      });
      const crossBranchRel = await service.createRelationship(clanHead, {
        type: RelationType.PARENT_CHILD,
        fromId: p1.id,
        toId: p3.id,
      });

      // Trưởng chi 1 không được kết thúc quan hệ chạm tới hồ sơ Chi 2 -> 403
      await expect(service.deactivateRelationship(branchHead1, crossBranchRel.id)).rejects.toThrow(
        ForbiddenException,
      );

      // Trưởng chi 1 được vô hiệu hóa mềm quan hệ trong phạm vi Chi 1
      const deactivated = await service.deactivateRelationship(branchHead1, spouseRel.id);
      expect(deactivated.active).toBe(false);
      expect(auditMock.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'DEACTIVATE_RELATIONSHIP',
          entityType: 'RELATIONSHIP',
          entityId: spouseRel.id,
        }),
      );

      // Gọi vô hiệu hóa lần 2 -> 400
      await expect(service.deactivateRelationship(branchHead1, spouseRel.id)).rejects.toThrow(
        BadRequestException,
      );

      // Không còn xuất hiện trong danh sách quan hệ hiệu lực
      const activeEdges = await service.listRelationships(clanHead, {});
      expect(activeEdges.some((r) => r.id === spouseRel.id)).toBe(false);

      // Tạo lại đúng quan hệ vợ/chồng cùng chiều -> tái kích hoạt active = true thay vì vướng unique key
      const reactivated = await service.createRelationship(branchHead1, {
        type: RelationType.SPOUSE,
        fromId: p1.id,
        toId: p2.id,
        startDate: '2000-01-01',
      });
      expect(reactivated.id).toBe(spouseRel.id);
      expect(reactivated.active).toBe(true);
      expect(reactivated.startDate?.toISOString().slice(0, 10)).toBe('2000-01-01');
    });

    it('serializes concurrent createClan calls from the same account via advisory lock so only one succeeds', async () => {
      const sameUser = unlinkedUser('acc-race-same');
      const results = await Promise.allSettled([
        service.createClan(sameUser, {
          name: 'Dòng họ Thứ Nhất',
          ancestor: { fullName: 'Tổ 1', gender: Gender.MALE },
          creator: { fullName: 'Trưởng 1', gender: Gender.MALE },
        }),
        service.createClan(sameUser, {
          name: 'Dòng họ Thứ Hai',
          ancestor: { fullName: 'Tổ 2', gender: Gender.MALE },
          creator: { fullName: 'Trưởng 2', gender: Gender.MALE },
        }),
      ]);

      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0].reason).toBeInstanceOf(ConflictException);
      expect(db.getStore().clans).toHaveLength(1);
    });

    it('serializes concurrent case-insensitive createBranch/updateBranch names via advisory lock', async () => {
      const init = await service.createClan(unlinkedUser('acc-br-race'), {
        name: 'Dòng họ Trần',
        ancestor: { fullName: 'Trần Tổ', gender: Gender.MALE },
        creator: { fullName: 'Trần Trưởng Họ', gender: Gender.MALE },
      });
      const clanId = init.clan.id;
      const clanHead = memberUser('acc-br-race', clanId, init.creatorProfile.id, [
        { type: RoleType.CLAN_HEAD, clanId, branchId: null },
      ]);

      const createResults = await Promise.allSettled([
        service.createBranch(clanHead, { name: 'Chi Ba' }),
        service.createBranch(clanHead, { name: 'chi ba' }),
      ]);
      expect(createResults.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const createRejected = createResults.filter(
        (r): r is PromiseRejectedResult => r.status === 'rejected',
      );
      expect(createRejected).toHaveLength(1);
      expect(createRejected[0].reason).toBeInstanceOf(ConflictException);
      expect(db.getStore().branches).toHaveLength(1);

      const chi4 = await service.createBranch(clanHead, { name: 'Chi Bốn' });
      await expect(service.updateBranch(clanHead, chi4.id, { name: 'CHI BA' })).rejects.toThrow(
        ConflictException,
      );
    });

    it('hydrates BranchHead profileId and fullName in listBranches when linked only via AccountProfileLink', async () => {
      const init = await service.createClan(unlinkedUser('acc-bh-link'), {
        name: 'Dòng họ Hoàng',
        ancestor: { fullName: 'Hoàng Tổ', gender: Gender.MALE },
        creator: { fullName: 'Hoàng Trưởng Họ', gender: Gender.MALE },
      });
      const clanId = init.clan.id;
      const clanHead = memberUser('acc-bh-link', clanId, init.creatorProfile.id, [
        { type: RoleType.CLAN_HEAD, clanId, branchId: null },
      ]);
      const chi1 = await service.createBranch(clanHead, { name: 'Chi Một' });

      const linkOnlyProfile = await profileService.createProfile(clanHead, {
        branchId: chi1.id,
        fullName: 'Hoàng Minh Link',
        gender: Gender.MALE,
        generation: 3,
      });
      const linkOnlyAccountId = 'acc-link-only-bh';
      db.getStore().links.push({
        id: 'link-bh-only',
        accountId: linkOnlyAccountId,
        clanId,
        profileId: linkOnlyProfile.id,
        linkedAt: new Date(),
      });

      const updated = await service.updateBranch(clanHead, chi1.id, {
        branchHeadProfileId: linkOnlyProfile.id,
      });
      expect(updated.branchHead).toEqual({
        accountId: linkOnlyAccountId,
        profileId: linkOnlyProfile.id,
        fullName: 'Hoàng Minh Link',
      });

      const listed = await service.listBranches(clanHead, {});
      expect(listed.items[0].branchHead).toEqual({
        accountId: linkOnlyAccountId,
        profileId: linkOnlyProfile.id,
        fullName: 'Hoàng Minh Link',
      });
    });

    it('preserves original startDate when reactivating a relationship without startDate, validates cross-clan endpoints, blocks concurrent deactivate, and protects REMOVED nodes (BR-13)', async () => {
      const init = await service.createClan(unlinkedUser('acc-rel-hard'), {
        name: 'Dòng họ Bùi',
        ancestor: { fullName: 'Bùi Tổ', gender: Gender.MALE },
        creator: { fullName: 'Bùi Trưởng Họ', gender: Gender.MALE },
      });
      const clanId = init.clan.id;
      const clanHead = memberUser('acc-rel-hard', clanId, init.creatorProfile.id, [
        { type: RoleType.CLAN_HEAD, clanId, branchId: null },
      ]);
      const chi1 = await service.createBranch(clanHead, { name: 'Chi 1' });

      const p1 = await profileService.createProfile(clanHead, {
        branchId: chi1.id,
        fullName: 'Bùi A',
        gender: Gender.MALE,
        generation: 2,
      });
      const p2 = await profileService.createProfile(clanHead, {
        branchId: chi1.id,
        fullName: 'Lê B',
        gender: Gender.FEMALE,
        generation: 2,
      });

      const spouseRel = await service.createRelationship(clanHead, {
        type: RelationType.SPOUSE,
        fromId: p1.id,
        toId: p2.id,
        startDate: '1992-03-15',
      });

      // Concurrent deactivateRelationship: only one succeeds and writes one audit row
      auditMock.log.mockClear();
      const deactResults = await Promise.allSettled([
        service.deactivateRelationship(clanHead, spouseRel.id),
        service.deactivateRelationship(clanHead, spouseRel.id),
      ]);
      expect(deactResults.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const deactRejected = deactResults.filter(
        (r): r is PromiseRejectedResult => r.status === 'rejected',
      );
      expect(deactRejected).toHaveLength(1);
      expect(deactRejected[0].reason).toBeInstanceOf(BadRequestException);
      expect(
        auditMock.log.mock.calls.filter(([c]) => c.action === 'DEACTIVATE_RELATIONSHIP'),
      ).toHaveLength(1);

      // Reactivate without startDate -> preserves original 1992-03-15
      const reactivatedKeepDate = await service.createRelationship(clanHead, {
        type: RelationType.SPOUSE,
        fromId: p1.id,
        toId: p2.id,
      });
      expect(reactivatedKeepDate.active).toBe(true);
      expect(reactivatedKeepDate.startDate?.toISOString().slice(0, 10)).toBe('1992-03-15');

      // Direct applyDeactivateRelationshipInTx with bare Relationship missing endpoints reloads and rejects cross-clan
      const bareRelationship = { ...reactivatedKeepDate };
      await expect(
        db.prisma.$transaction((tx: any) =>
          relationshipService.applyDeactivateRelationshipInTx(tx, {
            clanId: 'other-clan-id',
            relationshipId: bareRelationship.id,
            actorId: clanHead.id,
            existing: bareRelationship as any,
          }),
        ),
      ).rejects.toThrow(NotFoundException);

      // Soft-delete one endpoint (REMOVED) -> deactivateRelationship must block to preserve Khuyết danh node connectivity (BR-13)
      await profileService.softDeleteProfile(clanHead, p2.id);
      await expect(service.deactivateRelationship(clanHead, spouseRel.id)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('serializes softDeleteProfile with deactivateRelationship via profile_lifecycle advisory locks (blocks interleaving)', async () => {
      const init = await service.createClan(unlinkedUser('acc-sync-head'), {
        name: 'Dòng họ Lý',
        ancestor: { fullName: 'Lý Tổ', gender: Gender.MALE },
        creator: { fullName: 'Lý Trưởng Họ', gender: Gender.MALE },
      });
      const clanId = init.clan.id;
      const clanHead = memberUser('acc-sync-head', clanId, init.creatorProfile.id, [
        { type: RoleType.CLAN_HEAD, clanId, branchId: null },
      ]);
      const chi1 = await service.createBranch(clanHead, { name: 'Chi 1' });

      const p1 = await profileService.createProfile(clanHead, {
        branchId: chi1.id,
        fullName: 'Lý A',
        gender: Gender.MALE,
        generation: 2,
      });
      const p2 = await profileService.createProfile(clanHead, {
        branchId: chi1.id,
        fullName: 'Trần B',
        gender: Gender.FEMALE,
        generation: 2,
      });
      const rel = await service.createRelationship(clanHead, {
        type: RelationType.SPOUSE,
        fromId: p1.id,
        toId: p2.id,
      });

      let markSoftDeleteReady!: () => void;
      const softDeleteReady = new Promise<void>((resolve) => {
        markSoftDeleteReady = resolve;
      });
      let releaseSoftDeleteCommit!: () => void;
      const softDeleteGate = new Promise<void>((resolve) => {
        releaseSoftDeleteCommit = resolve;
      });

      const softDeleteTxPromise = db.prisma.$transaction(async (tx: any) => {
        const deleted = await profileService.applySoftDeleteInTx(tx, {
          clanId,
          profileId: p1.id,
          actorId: clanHead.id,
        });
        markSoftDeleteReady();
        await softDeleteGate;
        return deleted;
      });

      await softDeleteReady;

      let deactivateSettled = false;
      const deactivatePromise = service.deactivateRelationship(clanHead, rel.id).finally(() => {
        deactivateSettled = true;
      });

      await new Promise((resolve) => setTimeout(resolve, 25));
      expect(deactivateSettled).toBe(false);

      releaseSoftDeleteCommit();
      const deletedProfile = await softDeleteTxPromise;
      expect(deletedProfile.status).toBe(MemberStatus.REMOVED);
      await expect(deactivatePromise).rejects.toThrow(BadRequestException);

      const activeEdges = await service.listRelationships(clanHead, {});
      expect(activeEdges.find((r) => r.id === rel.id)?.active).toBe(true);

      // Concurrent Promise.allSettled between softDeleteProfile and deactivateRelationship
      const p3 = await profileService.createProfile(clanHead, {
        branchId: chi1.id,
        fullName: 'Lý C',
        gender: Gender.MALE,
        generation: 3,
      });
      const p4 = await profileService.createProfile(clanHead, {
        branchId: chi1.id,
        fullName: 'Phạm D',
        gender: Gender.FEMALE,
        generation: 3,
      });
      const concRel = await service.createRelationship(clanHead, {
        type: RelationType.SPOUSE,
        fromId: p3.id,
        toId: p4.id,
      });

      const [softDeleteRes, deactivateRes] = await Promise.allSettled([
        profileService.softDeleteProfile(clanHead, p3.id),
        service.deactivateRelationship(clanHead, concRel.id),
      ]);
      expect(softDeleteRes.status).toBe('fulfilled');
      const reloadedP3 = await profileService.getProfileById(clanHead, p3.id);
      expect(reloadedP3.status).toBe(MemberStatus.REMOVED);

      if (deactivateRes.status === 'rejected') {
        expect(deactivateRes.reason).toBeInstanceOf(BadRequestException);
        expect(db.getStore().relationships.find((r) => r.id === concRel.id)?.active).toBe(true);
      } else {
        expect(db.getStore().relationships.find((r) => r.id === concRel.id)?.active).toBe(false);
      }
    });

    it('ADR-0014: listRelationships trả endReason/endDate (che khi REMOVED, không có trường lạ), chặn tạo lại cạnh SPOUSE đã ly hôn và đặt lại endReason/endDate về null khi bật lại cạnh đã gỡ', async () => {
      const init = await service.createClan(unlinkedUser('acc-divorce-list'), {
        name: 'Dòng họ Trịnh',
        ancestor: { fullName: 'Trịnh Tổ', gender: Gender.MALE },
        creator: { fullName: 'Trịnh Trưởng Họ', gender: Gender.MALE },
      });
      const clanId = init.clan.id;
      const clanHead = memberUser('acc-divorce-list', clanId, init.creatorProfile.id, [
        { type: RoleType.CLAN_HEAD, clanId, branchId: null },
      ]);
      const chi = await service.createBranch(clanHead, { name: 'Chi Một' });

      const husband = await profileService.createProfile(clanHead, {
        branchId: chi.id,
        fullName: 'Trịnh Văn A',
        gender: Gender.MALE,
        generation: 2,
      });
      const wife = await profileService.createProfile(clanHead, {
        branchId: chi.id,
        fullName: 'Nguyễn Thị B',
        gender: Gender.FEMALE,
        generation: 2,
      });
      const spouseRel = await service.createRelationship(clanHead, {
        type: RelationType.SPOUSE,
        fromId: husband.id,
        toId: wife.id,
        startDate: '2015-05-01',
      });

      const divorced = await db.prisma.$transaction((tx: any) =>
        relationshipService.applyRecordDivorceInTx(tx, {
          clanId,
          relationshipId: spouseRel.id,
          actorId: clanHead.id,
          endDate: new Date('2022-08-15T00:00:00.000Z'),
        }),
      );
      expect(divorced.active).toBe(true);
      expect(divorced.endReason).toBe(RelationshipEndReason.DIVORCED);
      expect(divorced.endDate?.toISOString().slice(0, 10)).toBe('2022-08-15');

      // listRelationships trả đúng endReason/endDate và không kèm trường lạ from/to
      const listed = await service.listRelationships(clanHead, {});
      expect(listed).toHaveLength(1);
      expect(listed[0]).toEqual({
        id: spouseRel.id,
        type: RelationType.SPOUSE,
        fromId: husband.id,
        toId: wife.id,
        startDate: spouseRel.startDate,
        endReason: RelationshipEndReason.DIVORCED,
        endDate: new Date('2022-08-15T00:00:00.000Z'),
        active: true,
      });
      expect('from' in listed[0]).toBe(false);
      expect('to' in listed[0]).toBe(false);

      // Tạo lại quan hệ SPOUSE cho cặp đã ly hôn -> 409 đúng câu hướng dẫn khôi phục hôn nhân (cả 2 chiều)
      await expect(
        service.createRelationship(clanHead, {
          type: RelationType.SPOUSE,
          fromId: husband.id,
          toId: wife.id,
        }),
      ).rejects.toThrow(
        new ConflictException(
          'Hai người đã ly hôn. Nếu tái hôn, hãy gửi đề nghị khôi phục hôn nhân.',
        ),
      );
      await expect(
        service.createRelationship(clanHead, {
          type: RelationType.SPOUSE,
          fromId: wife.id,
          toId: husband.id,
        }),
      ).rejects.toThrow(
        new ConflictException(
          'Hai người đã ly hôn. Nếu tái hôn, hãy gửi đề nghị khôi phục hôn nhân.',
        ),
      );

      // Quan hệ cha/mẹ - con giữa hai người từng là vợ chồng vẫn bị chặn
      await expect(
        service.createRelationship(clanHead, {
          type: RelationType.PARENT_CHILD,
          fromId: husband.id,
          toId: wife.id,
        }),
      ).rejects.toThrow(BadRequestException);

      // Gỡ cạnh đã ly hôn (active = false) rồi bật lại -> endReason và endDate về null
      await service.deactivateRelationship(clanHead, spouseRel.id);
      const reactivated = await service.createRelationship(clanHead, {
        type: RelationType.SPOUSE,
        fromId: husband.id,
        toId: wife.id,
      });
      expect(reactivated.id).toBe(spouseRel.id);
      expect(reactivated.active).toBe(true);
      expect(reactivated.endReason).toBeNull();
      expect(reactivated.endDate).toBeNull();

      // Ghi nhận ly hôn lại rồi xóa mềm một đầu -> listRelationships che endReason/endDate về null (BR-13)
      await db.prisma.$transaction((tx: any) =>
        relationshipService.applyRecordDivorceInTx(tx, {
          clanId,
          relationshipId: spouseRel.id,
          actorId: clanHead.id,
          endDate: new Date('2023-03-01T00:00:00.000Z'),
        }),
      );
      await profileService.softDeleteProfile(clanHead, wife.id);
      const listedAfterRemoved = await service.listRelationships(clanHead, {});
      expect(listedAfterRemoved).toHaveLength(1);
      expect(listedAfterRemoved[0].endReason).toBeNull();
      expect(listedAfterRemoved[0].endDate).toBeNull();
      expect('from' in listedAfterRemoved[0]).toBe(false);
      expect('to' in listedAfterRemoved[0]).toBe(false);
    });

    it('ADR-0014: assertCanRecordDivorce kiểm tra chéo endDate với birthDate/deathDate (cho phép DECEASED nếu endDate <= deathDate hoặc null)', () => {
      const baseRel = {
        type: RelationType.SPOUSE,
        active: true,
        startDate: new Date('2000-01-01T00:00:00.000Z'),
        endReason: null,
      };
      const husband = {
        birthDate: new Date('1975-06-15T00:00:00.000Z'),
        deathDate: new Date('2020-05-10T00:00:00.000Z'),
        deathCalendar: CalendarType.SOLAR,
        status: MemberStatus.DECEASED,
      };
      const wife = {
        birthDate: new Date('1980-03-20T00:00:00.000Z'),
        deathDate: null,
        deathCalendar: null,
        status: MemberStatus.ALIVE,
      };

      expect(() =>
        relationshipService.assertCanRecordDivorce(
          { ...baseRel, startDate: null },
          new Date('1979-12-31T00:00:00.000Z'),
          [husband, wife],
        ),
      ).toThrow(new BadRequestException('Ngày ly hôn không được trước ngày sinh của vợ hoặc chồng'));

      expect(() =>
        relationshipService.assertCanRecordDivorce(
          baseRel,
          new Date('2020-05-11T00:00:00.000Z'),
          [husband, wife],
        ),
      ).toThrow(new BadRequestException('Ngày ly hôn không được sau ngày mất của vợ hoặc chồng'));

      // Cho phép hồ sơ DECEASED khi endDate <= deathDate hoặc endDate === null
      expect(() =>
        relationshipService.assertCanRecordDivorce(
          baseRel,
          new Date('2020-05-10T00:00:00.000Z'),
          [husband, wife],
        ),
      ).not.toThrow();

      expect(() =>
        relationshipService.assertCanRecordDivorce(baseRel, null, [husband, wife]),
      ).not.toThrow();
    });
  });

  describe('DTO ValidationPipe kiểm tra hợp đồng API', () => {
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });

    it('chấp nhận DTO hợp lệ (kể cả branchHeadProfileId = null), trim khoảng trắng và từ chối trường lạ / chuỗi toàn khoảng trắng', async () => {
      const validClan = await pipe.transform(
        {
          name: 'Dòng họ Đặng',
          ancestor: { fullName: 'Đặng Cụ Tổ', gender: Gender.MALE },
          creator: { fullName: 'Đặng Đăng Khoa', gender: Gender.MALE, generation: 4 },
        },
        { type: 'body', metatype: CreateClanDto },
      );
      expect(validClan).toBeInstanceOf(CreateClanDto);

      const trimmedBranch = await pipe.transform(
        { name: '  Chi Mới  ' },
        { type: 'body', metatype: CreateBranchDto },
      );
      expect(trimmedBranch.name).toBe('Chi Mới');

      await expect(
        pipe.transform({ name: '   ' }, { type: 'body', metatype: CreateBranchDto }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        pipe.transform(
          { fullName: '   ', gender: Gender.MALE },
          { type: 'body', metatype: CreateProfileDto },
        ),
      ).rejects.toThrow(BadRequestException);

      const validSoftDeleteQuery = await pipe.transform(
        { expectedUpdatedAt: '2026-01-01T00:00:00.000Z' },
        { type: 'query', metatype: SoftDeleteProfileQueryDto },
      );
      expect(validSoftDeleteQuery.expectedUpdatedAt).toBe('2026-01-01T00:00:00.000Z');

      await expect(
        pipe.transform(
          { expectedUpdatedAt: 'not-a-date' },
          { type: 'query', metatype: SoftDeleteProfileQueryDto },
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        pipe.transform(
          { extraField: 'nope' },
          { type: 'query', metatype: SoftDeleteProfileQueryDto },
        ),
      ).rejects.toThrow(BadRequestException);

      const validClearHead = await pipe.transform(
        { branchHeadProfileId: null },
        { type: 'body', metatype: UpdateBranchDto },
      );
      expect(validClearHead.branchHeadProfileId).toBeNull();

      await expect(
        pipe.transform(
          { type: 'INVALID', fromId: 'not-uuid', toId: 'not-uuid' },
          { type: 'body', metatype: CreateRelationshipDto },
        ),
      ).rejects.toThrow(BadRequestException);

      const unlinkedQueryTrue = await pipe.transform(
        { unlinkedOnly: 'true' },
        { type: 'query', metatype: ListProfilesQueryDto },
      );
      expect(unlinkedQueryTrue.unlinkedOnly).toBe(true);

      const unlinkedQueryFalse = await pipe.transform(
        { unlinkedOnly: 'false' },
        { type: 'query', metatype: ListProfilesQueryDto },
      );
      expect(unlinkedQueryFalse.unlinkedOnly).toBe(false);

      await expect(
        pipe.transform(
          { unlinkedOnly: 'not-a-bool' },
          { type: 'query', metatype: ListProfilesQueryDto },
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
