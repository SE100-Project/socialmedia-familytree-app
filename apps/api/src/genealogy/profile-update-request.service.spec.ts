import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  AccountStatus,
  ApprovalDecision,
  Branch,
  CalendarType,
  Gender,
  MediaKind,
  MediaStatus,
  MemberProfile,
  MemberStatus,
  ProfileRequestType,
  ProfileUpdateRequest,
  Relationship,
  RelationshipEndReason,
  RelationType,
  RequestMessage,
  RequestStatus,
  RoleAssignment,
  RoleType,
  VisibilityScope,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { NotificationService } from '../notifications/notification.service';
import { NOTIFICATION_REF_TYPES, NOTIFICATION_TYPES } from '../notifications/notification.types';
import { PrismaService } from '../prisma/prisma.service';
import {
  GENEALOGY_DEATH_DATE_UPDATED_EVENT,
  GENEALOGY_MEMBER_DECEASED_EVENT,
  GenealogyDomainEventBus,
  MemberDeceasedEvent,
} from './death-record.events';
import { ProfileUpdateRequestService } from './profile-update-request.service';
import { ProfileService } from './profile.service';
import { RelationshipService } from './relationship.service';
import { TreeAncestorChecker } from './tree-ancestor.port';

interface InMemoryStore {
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
  updateRequests: ProfileUpdateRequest[];
  decisions: ApprovalDecision[];
  messages: RequestMessage[];
  auditLogs: Array<{
    id: string;
    actorId: string | null;
    action: string;
    entityType: string;
    entityId: string;
    before: unknown;
    after: unknown;
    reason: string | null;
    createdAt: Date;
  }>;
  accountStatuses: Map<string, AccountStatus>;
  privacySettings: Map<
    string,
    {
      id: string;
      profileId: string;
      phoneScope: VisibilityScope;
      emailScope: VisibilityScope;
      addressScope: VisibilityScope;
      hometownScope: VisibilityScope;
      birthDateScope: VisibilityScope;
      bioScope: VisibilityScope;
      avatarScope: VisibilityScope;
    }
  >;
  mediaAssets: Array<{
    id: string;
    clanId: string | null;
    uploaderId: string;
    kind: MediaKind;
    status: MediaStatus;
    accountAvatarId?: string | null;
  }>;
}

function createInMemoryHarness() {
  let tick = 1_760_000_000_000;
  const nextDate = () => new Date((tick += 1000));

  const store: InMemoryStore = {
    branches: [],
    profiles: [],
    links: [],
    roles: [],
    relationships: [],
    updateRequests: [],
    decisions: [],
    messages: [],
    auditLogs: [],
    accountStatuses: new Map(),
    privacySettings: new Map(),
    mediaAssets: [],
  };

  const prisma: any = {
    mediaAsset: {
      findUnique: jest.fn(async ({ where }: any) => {
        const asset = store.mediaAssets.find((m) => m.id === where.id);
        if (!asset) return null;
        const linkedProfile = store.profiles.find((p) => p.portraitMediaId === asset.id) ?? null;
        return {
          ...asset,
          profilePortrait: linkedProfile ? { id: linkedProfile.id } : null,
          accountAvatar: asset.accountAvatarId ? { id: asset.accountAvatarId } : null,
        };
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const idx = store.mediaAssets.findIndex((m) => m.id === where.id);
        if (idx === -1) throw new Error('MediaAsset not found');
        store.mediaAssets[idx] = { ...store.mediaAssets[idx], ...data };
        return { ...store.mediaAssets[idx] };
      }),
    },
    branch: {
      findUnique: jest.fn(
        async ({ where }: any) => store.branches.find((b) => b.id === where.id) ?? null,
      ),
    },
    clan: {
      findUnique: jest.fn(async () => null),
    },
    memberProfile: {
      create: jest.fn(async ({ data }: any) => {
        const now = nextDate();
        const row: MemberProfile = {
          id: randomUUID(),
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
      findUnique: jest.fn(async ({ where }: any) => {
        const match = store.profiles.find((p) => p.id === where.id);
        return match ? { ...match } : null;
      }),
      findUniqueOrThrow: jest.fn(async ({ where }: any) => {
        const match = store.profiles.find((p) => p.id === where.id);
        if (!match) throw new Error('Profile not found');
        return { ...match };
      }),
      findMany: jest.fn(async ({ where }: any) =>
        store.profiles
          .filter((p) => {
            if (where?.id?.in && !where.id.in.includes(p.id)) return false;
            if (where?.clanId && p.clanId !== where.clanId) return false;
            if (where?.accountId?.in && (!p.accountId || !where.accountId.in.includes(p.accountId))) {
              return false;
            }
            if (where?.generation?.not === null && p.generation === null) return false;
            return true;
          })
          .map((p) => ({ ...p })),
      ),
      update: jest.fn(async ({ where, data }: any) => {
        const idx = store.profiles.findIndex((p) => p.id === where.id);
        if (idx === -1) throw new Error('Profile not found');
        store.profiles[idx] = { ...store.profiles[idx], ...data, updatedAt: nextDate() };
        return { ...store.profiles[idx] };
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        let count = 0;
        for (let i = 0; i < store.profiles.length; i++) {
          const p = store.profiles[i];
          const updatedMatches =
            !where.updatedAt || p.updatedAt.getTime() === new Date(where.updatedAt).getTime();
          const statusMatches =
            where.status === undefined
              ? true
              : typeof where.status === 'object' && where.status !== null && 'not' in where.status
                ? p.status !== where.status.not
                : p.status === where.status;
          if (
            p.id === where.id &&
            (!where.clanId || p.clanId === where.clanId) &&
            statusMatches &&
            updatedMatches
          ) {
            const nextVersion =
              data.version && typeof data.version === 'object' && 'increment' in data.version
                ? p.version + Number(data.version.increment)
                : (data.version ?? p.version);
            store.profiles[i] = { ...p, ...data, version: nextVersion, updatedAt: nextDate() };
            count++;
          }
        }
        return { count };
      }),
    },
    privacySetting: {
      findUnique: jest.fn(async ({ where }: any) => {
        if (where.profileId) {
          return store.privacySettings.get(where.profileId) ?? null;
        }
        return null;
      }),
      findMany: jest.fn(async ({ where }: any) => {
        const ids: string[] | undefined = where?.profileId?.in;
        const all = Array.from(store.privacySettings.values());
        return ids ? all.filter((p) => ids.includes(p.profileId)) : all;
      }),
    },
    account: {
      updateMany: jest.fn(async ({ where, data }: any) => {
        const cur = store.accountStatuses.get(where.id) ?? AccountStatus.ACTIVE;
        if (where.status && cur !== where.status) return { count: 0 };
        if (data.status) store.accountStatuses.set(where.id, data.status);
        return { count: 1 };
      }),
    },
    accountProfileLink: {
      findFirst: jest.fn(
        async ({ where }: any) =>
          store.links.find(
            (l) =>
              (!where.profileId || l.profileId === where.profileId) &&
              (!where.clanId || l.clanId === where.clanId),
          ) ?? null,
      ),
      findMany: jest.fn(async ({ where }: any) =>
        store.links
          .filter((l) => {
            if (where?.clanId && l.clanId !== where.clanId) return false;
            if (where?.accountId?.in && !where.accountId.in.includes(l.accountId)) return false;
            return true;
          })
          .flatMap((l) => {
            const profile = store.profiles.find((p) => p.id === l.profileId);
            if (!profile) return [];
            return [
              {
                accountId: l.accountId,
                clanId: l.clanId,
                profile: { fullName: profile.fullName, status: profile.status },
              },
            ];
          }),
      ),
    },
    roleAssignment: {
      findFirst: jest.fn(async ({ where }: any) => {
        return (
          store.roles.find((r) => {
            if (where.clanId && r.clanId !== where.clanId) return false;
            if (where.accountId && r.accountId !== where.accountId) return false;
            if (where.type && r.type !== where.type) return false;
            if (where.validTo === null && r.validTo !== null) return false;
            if (where.OR) {
              const active = r.validTo === null || r.validTo > new Date();
              if (!active) return false;
            }
            return true;
          }) ?? null
        );
      }),
      findMany: jest.fn(async ({ where }: any) =>
        store.roles.filter((r) => {
          if (where.clanId && r.clanId !== where.clanId) return false;
          if (where.accountId && r.accountId !== where.accountId) return false;
          if (where.branchId !== undefined && r.branchId !== where.branchId) return false;
          if (where.type) {
            if (typeof where.type === 'object' && 'not' in where.type) {
              if (r.type === where.type.not) return false;
            } else if (r.type !== where.type) {
              return false;
            }
          }
          if (where.OR) {
            const active = r.validTo === null || r.validTo > new Date();
            if (!active) return false;
          }
          return true;
        }),
      ),
      updateMany: jest.fn(async ({ where, data }: any) => {
        let count = 0;
        for (let i = 0; i < store.roles.length; i++) {
          const r = store.roles[i];
          const idMatches = !where.id?.in || where.id.in.includes(r.id);
          const typeMatches =
            !where.type ||
            (typeof where.type === 'object' && 'not' in where.type
              ? r.type !== where.type.not
              : r.type === where.type);
          const activeMatches =
            (where.validTo === null ? r.validTo === null : true) &&
            (!where.OR || r.validTo === null || r.validTo > new Date());
          if (
            idMatches &&
            (!where.clanId || r.clanId === where.clanId) &&
            (!where.accountId || r.accountId === where.accountId) &&
            typeMatches &&
            (where.branchId === undefined || r.branchId === where.branchId) &&
            activeMatches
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
        const rel = store.relationships.find((r) => r.id === where.id);
        if (!rel) return null;
        const out: any = { ...rel };
        if (include?.from) out.from = store.profiles.find((p) => p.id === rel.fromId) ?? null;
        if (include?.to) out.to = store.profiles.find((p) => p.id === rel.toId) ?? null;
        return out;
      }),
      findUniqueOrThrow: jest.fn(async ({ where }: any) => {
        const rel = store.relationships.find((r) => r.id === where.id);
        if (!rel) throw new Error('Relationship not found');
        return { ...rel };
      }),
      findFirst: jest.fn(async ({ where }: any) => {
        return (
          store.relationships.find((rel) => {
            if (where.type && rel.type !== where.type) return false;
            if (where.active !== undefined && rel.active !== where.active) return false;
            if (where.OR) {
              return where.OR.some((c: any) => rel.fromId === c.fromId && rel.toId === c.toId);
            }
            return rel.fromId === where.fromId && rel.toId === where.toId;
          }) ?? null
        );
      }),
      create: jest.fn(async ({ data }: any) => {
        const row: Relationship = {
          id: randomUUID(),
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
      findMany: jest.fn(async ({ where }: any) =>
        store.relationships.filter((rel) => {
          if (where.active !== undefined && rel.active !== where.active) return false;
          const generationOf = (id: string) =>
            store.profiles.find((p) => p.id === id)?.generation ?? null;
          return where.OR.some((cond: any) => {
            if (cond.type && rel.type !== cond.type) return false;
            return cond.fromId
              ? cond.fromId.in.includes(rel.fromId) && generationOf(rel.toId) === null
              : cond.toId.in.includes(rel.toId) && generationOf(rel.fromId) === null;
          });
        }),
      ),
      update: jest.fn(async ({ where, data }: any) => {
        const idx = store.relationships.findIndex((r) => r.id === where.id);
        if (idx === -1) throw new Error('Relationship not found');
        store.relationships[idx] = { ...store.relationships[idx], ...data };
        return { ...store.relationships[idx] };
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        let count = 0;
        for (let i = 0; i < store.relationships.length; i++) {
          const r = store.relationships[i];
          if (
            (!where.id || r.id === where.id) &&
            (where.active === undefined || r.active === where.active) &&
            (where.endReason === undefined || r.endReason === where.endReason)
          ) {
            store.relationships[i] = { ...r, ...data };
            count++;
          }
        }
        return { count };
      }),
    },
    profileUpdateRequest: {
      create: jest.fn(async ({ data, include }: any) => {
        const row: ProfileUpdateRequest = {
          id: randomUUID(),
          clanId: data.clanId,
          branchId: data.branchId ?? null,
          requesterId: data.requesterId,
          type: data.type,
          subjectId: data.subjectId ?? null,
          before: data.before === undefined ? null : data.before,
          proposed: data.proposed,
          reason: data.reason ?? null,
          status: data.status ?? RequestStatus.PENDING,
          createdAt: nextDate(),
        };
        store.updateRequests.push(row);
        return attachRequestRelations(row, include);
      }),
      findUnique: jest.fn(async ({ where, include }: any) => {
        const match = store.updateRequests.find((r) => r.id === where.id);
        return match ? attachRequestRelations(match, include) : null;
      }),
      findUniqueOrThrow: jest.fn(async ({ where }: any) => {
        const match = store.updateRequests.find((r) => r.id === where.id);
        if (!match) throw new Error('Request not found');
        return { ...match };
      }),
      findFirst: jest.fn(async ({ where }: any) => {
        const match = store.updateRequests.find((r) => matchesRequestWhere(r, where));
        return match ? { ...match } : null;
      }),
      findMany: jest.fn(async ({ where, include, take, cursor, skip }: any) => {
        let rows = store.updateRequests
          .filter((r) => matchesRequestWhere(r, where))
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        if (cursor?.id) {
          const idx = rows.findIndex((r) => r.id === cursor.id);
          if (idx >= 0) rows = rows.slice(idx + (skip ?? 0));
        }
        if (take) rows = rows.slice(0, take);
        return rows.map((r) => attachRequestRelations(r, include));
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        let count = 0;
        for (let i = 0; i < store.updateRequests.length; i++) {
          const r = store.updateRequests[i];
          if (matchesRequestWhere(r, where)) {
            store.updateRequests[i] = { ...r, ...data };
            count++;
          }
        }
        return { count };
      }),
    },
    approvalDecision: {
      create: jest.fn(async ({ data }: any) => {
        if (
          data.profileUpdateRequestId &&
          store.decisions.some((d) => d.profileUpdateRequestId === data.profileUpdateRequestId)
        ) {
          throw new Error('Duplicate decision');
        }
        const row: ApprovalDecision = {
          id: randomUUID(),
          approverId: data.approverId,
          approved: data.approved,
          reason: data.reason ?? null,
          decidedAt: nextDate(),
          joinRequestId: data.joinRequestId ?? null,
          profileUpdateRequestId: data.profileUpdateRequestId ?? null,
          contributionRequestId: data.contributionRequestId ?? null,
        };
        store.decisions.push(row);
        return { ...row };
      }),
    },
    requestMessage: {
      create: jest.fn(async ({ data }: any) => {
        const row: RequestMessage = {
          id: randomUUID(),
          requestId: data.requestId,
          accountId: data.accountId,
          content: data.content,
          createdAt: nextDate(),
        };
        store.messages.push(row);
        return { ...row };
      }),
    },
    auditLog: {
      create: jest.fn(async ({ data }: any) => {
        const row = {
          id: randomUUID(),
          actorId: data.actorId ?? null,
          action: data.action,
          entityType: data.entityType,
          entityId: data.entityId,
          before: data.before ?? null,
          after: data.after ?? null,
          reason: data.reason ?? null,
          createdAt: nextDate(),
        };
        store.auditLogs.push(row);
        return { ...row };
      }),
    },
    $executeRaw: jest.fn(async () => 1),
    $queryRaw: jest.fn(async () => []),
    $transaction: jest.fn(async (cb: (tx: any) => Promise<any>) => {
      const snapshot: InMemoryStore = {
        branches: store.branches.map((x) => ({ ...x })),
        profiles: store.profiles.map((x) => ({ ...x })),
        links: store.links.map((x) => ({ ...x })),
        roles: store.roles.map((x) => ({ ...x })),
        relationships: store.relationships.map((x) => ({ ...x })),
        updateRequests: store.updateRequests.map((x) => ({ ...x })),
        decisions: store.decisions.map((x) => ({ ...x })),
        messages: store.messages.map((x) => ({ ...x })),
        auditLogs: store.auditLogs.map((x) => ({ ...x })),
        accountStatuses: new Map(store.accountStatuses),
        privacySettings: new Map(
          Array.from(store.privacySettings.entries()).map(([k, v]) => [k, { ...v }]),
        ),
        mediaAssets: store.mediaAssets.map((x) => ({ ...x })),
      };
      try {
        return await cb(prisma);
      } catch (err) {
        Object.assign(store, snapshot);
        throw err;
      }
    }),
  };

  function matchesRequestWhere(r: ProfileUpdateRequest, where: any): boolean {
    if (!where) return true;
    if (where.id !== undefined) {
      if (typeof where.id === 'object' && where.id !== null) {
        if ('in' in where.id && !where.id.in.includes(r.id)) return false;
        if ('notIn' in where.id && where.id.notIn.includes(r.id)) return false;
      } else if (r.id !== where.id) {
        return false;
      }
    }
    if (where.clanId && r.clanId !== where.clanId) return false;
    if (where.branchId !== undefined) {
      if (typeof where.branchId === 'object' && where.branchId !== null && 'in' in where.branchId) {
        if (!r.branchId || !where.branchId.in.includes(r.branchId)) return false;
      } else if (r.branchId !== where.branchId) {
        return false;
      }
    }
    if (where.requesterId !== undefined) {
      if (
        typeof where.requesterId === 'object' &&
        where.requesterId !== null &&
        'not' in where.requesterId
      ) {
        if (r.requesterId === where.requesterId.not) return false;
      } else if (r.requesterId !== where.requesterId) {
        return false;
      }
    }
    if (where.subjectId !== undefined && r.subjectId !== where.subjectId) return false;
    if (where.status !== undefined && r.status !== where.status) return false;
    if (where.type !== undefined) {
      if (typeof where.type === 'object' && where.type !== null && 'in' in where.type) {
        if (!where.type.in.includes(r.type)) return false;
      } else if (r.type !== where.type) {
        return false;
      }
    }
    if (where.proposed && typeof where.proposed === 'object' && Array.isArray(where.proposed.path)) {
      let cur: any = r.proposed;
      for (const seg of where.proposed.path) {
        if (cur && typeof cur === 'object' && !Array.isArray(cur) && seg in cur) {
          cur = cur[seg];
        } else {
          cur = undefined;
          break;
        }
      }
      if (cur !== where.proposed.equals) return false;
    }
    if (where.AND) {
      const conds = Array.isArray(where.AND) ? where.AND : [where.AND];
      if (!conds.every((sub: any) => matchesRequestWhere(r, sub))) return false;
    }
    if (where.OR) {
      if (!where.OR.some((sub: any) => matchesRequestWhere(r, sub))) return false;
    }
    return true;
  }

  function attachRequestRelations(row: ProfileUpdateRequest, include: any) {
    const out: any = { ...row };
    if (include?.decision) {
      out.decision = store.decisions.find((d) => d.profileUpdateRequestId === row.id) ?? null;
    }
    if (include?.messages) {
      out.messages = store.messages
        .filter((m) => m.requestId === row.id)
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    }
    return out;
  }

  const ancestorChecker: TreeAncestorChecker = {
    async isAncestor(ancestorId: string, descendantId: string): Promise<boolean> {
      const parentsOf = new Map<string, string[]>();
      for (const rel of store.relationships) {
        if (rel.type !== RelationType.PARENT_CHILD || !rel.active) continue;
        const list = parentsOf.get(rel.toId) ?? [];
        list.push(rel.fromId);
        parentsOf.set(rel.toId, list);
      }
      const visited = new Set<string>();
      const queue = [...(parentsOf.get(descendantId) ?? [])];
      while (queue.length > 0) {
        const cur = queue.shift()!;
        if (cur === ancestorId) return true;
        if (visited.has(cur)) continue;
        visited.add(cur);
        for (const p of parentsOf.get(cur) ?? []) queue.push(p);
      }
      return false;
    },
  };

  const policy = new PolicyService();
  const audit = new AuditService(prisma as PrismaService);
  const profileService = new ProfileService(prisma as PrismaService, policy, audit);
  const relationshipService = new RelationshipService(
    prisma as PrismaService,
    policy,
    audit,
    ancestorChecker,
  );
  const domainEvents = new GenealogyDomainEventBus();
  const notifications = {
    resolveApproverIds: jest.fn(async (_tx: unknown, params: { clanId: string; branchId: string | null; excludeAccountId?: string | null }) => {
      const now = new Date();
      if (params.branchId) {
        const branchHeads = store.roles
          .filter(
            (r) =>
              r.clanId === params.clanId &&
              r.branchId === params.branchId &&
              r.type === RoleType.BRANCH_HEAD &&
              (r.validTo === null || r.validTo > now) &&
              r.accountId !== params.excludeAccountId,
          )
          .map((r) => r.accountId);
        if (branchHeads.length > 0) return Array.from(new Set(branchHeads));
      }
      const clanHeads = store.roles
        .filter(
          (r) =>
            r.clanId === params.clanId &&
            r.type === RoleType.CLAN_HEAD &&
            (r.validTo === null || r.validTo > now) &&
            r.accountId !== params.excludeAccountId,
        )
        .map((r) => r.accountId);
      return Array.from(new Set(clanHeads));
    }),
    notifyInTx: jest.fn(async (_tx: unknown, _params: { content: string }) => ({ created: 1 })),
  };
  const service = new ProfileUpdateRequestService(
    prisma as PrismaService,
    policy,
    audit,
    profileService,
    relationshipService,
    domainEvents,
    notifications as unknown as NotificationService,
  );

  return { store, prisma, service, profileService, relationshipService, domainEvents, notifications };
}

describe('ProfileUpdateRequestService (B2-07: UC-10, UC-12, UC-13)', () => {
  const clanId = randomUUID();
  const branchA = randomUUID();
  const branchB = randomUUID(); // chi chưa có Trưởng chi (BR-02)

  let harness: ReturnType<typeof createInMemoryHarness>;
  let clanHead: AuthUser;
  let branchHeadA: AuthUser;
  let memberA: AuthUser;
  let memberB: AuthUser;
  let ancestorProfile: MemberProfile;
  let profileA: MemberProfile;
  let profileB: MemberProfile;

  beforeEach(async () => {
    harness = createInMemoryHarness();
    const { store, profileService } = harness;

    store.branches.push(
      { id: branchA, clanId, name: 'Chi Trưởng' },
      { id: branchB, clanId, name: 'Chi Thứ' },
    );

    const clanHeadAccId = randomUUID();
    const branchHeadAAccId = randomUUID();
    const memberAAccId = randomUUID();
    const memberBAccId = randomUUID();

    ancestorProfile = await profileService.createUnlinkedProfile({
      clanId,
      branchId: null,
      fullName: 'Cụ Tổ Đời 1',
      gender: Gender.MALE,
      status: MemberStatus.DECEASED,
      generation: 1,
    });

    const clanHeadProfile = await profileService.createUnlinkedProfile({
      clanId,
      branchId: null,
      accountId: clanHeadAccId,
      fullName: 'Trưởng Họ',
      gender: Gender.MALE,
      generation: 3,
    });

    const bhAProfile = await profileService.createUnlinkedProfile({
      clanId,
      branchId: branchA,
      accountId: branchHeadAAccId,
      fullName: 'Trưởng Chi A',
      gender: Gender.MALE,
      generation: 3,
    });

    profileA = await profileService.createUnlinkedProfile({
      clanId,
      branchId: branchA,
      accountId: memberAAccId,
      fullName: 'Thành Viên Chi A',
      gender: Gender.MALE,
      birthDate: '1990-01-01',
      generation: 4,
    });

    profileB = await profileService.createUnlinkedProfile({
      clanId,
      branchId: branchB,
      accountId: memberBAccId,
      fullName: 'Thành Viên Chi B',
      gender: Gender.FEMALE,
      birthDate: '1992-05-10',
      generation: 4,
    });

    store.roles.push(
      {
        id: randomUUID(),
        accountId: clanHeadAccId,
        type: RoleType.CLAN_HEAD,
        clanId,
        branchId: null,
        validFrom: new Date(),
        validTo: null,
      },
      {
        id: randomUUID(),
        accountId: branchHeadAAccId,
        type: RoleType.BRANCH_HEAD,
        clanId,
        branchId: branchA,
        validFrom: new Date(),
        validTo: null,
      },
    );

    clanHead = {
      id: clanHeadAccId,
      profileId: clanHeadProfile.id,
      clanId,
      profileLinks: [{ clanId, profileId: clanHeadProfile.id }],
      roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }],
    };

    branchHeadA = {
      id: branchHeadAAccId,
      profileId: bhAProfile.id,
      clanId,
      profileLinks: [{ clanId, profileId: bhAProfile.id }],
      roles: [{ type: RoleType.BRANCH_HEAD, clanId, branchId: branchA }],
    };

    memberA = {
      id: memberAAccId,
      profileId: profileA.id,
      clanId,
      profileLinks: [{ clanId, profileId: profileA.id }],
      roles: [],
    };

    memberB = {
      id: memberBAccId,
      profileId: profileB.id,
      clanId,
      profileLinks: [{ clanId, profileId: profileB.id }],
      roles: [],
    };
  });

  it('UC-12/13 (BR-01): tạo yêu cầu EDIT_PROFILE giữ nguyên cây khi PENDING và chỉ áp dụng khi Trưởng chi duyệt', async () => {
    const { service, store } = harness;

    const req = await service.createRequest(memberA, {
      type: ProfileRequestType.EDIT_PROFILE,
      subjectId: profileA.id,
      proposed: {
        fullName: 'Thành Viên Chi A Mới',
        bio: 'Cập nhật tiểu sử',
        expectedUpdatedAt: profileA.updatedAt.toISOString(),
      },
      reason: 'Bổ sung tiểu sử chính xác theo gia phả giấy',
    });

    expect(req.status).toBe(RequestStatus.PENDING);
    expect(req.branchId).toBe(branchA);
    expect(req.routing.routedToRole).toBe(RoleType.BRANCH_HEAD);
    expect(req.routing.escalated).toBe(false);

    // Cây chính thức CHƯA thay đổi trước khi duyệt (BR-01)
    expect(store.profiles.find((p) => p.id === profileA.id)?.fullName).toBe('Thành Viên Chi A');

    // Chặn gửi trùng yêu cầu EDIT_PROFILE khi còn PENDING
    await expect(
      service.createRequest(memberA, {
        type: ProfileRequestType.EDIT_PROFILE,
        subjectId: profileA.id,
        proposed: { bio: 'Gửi trùng' },
        reason: 'Gửi lại lần 2',
      }),
    ).rejects.toThrow(ConflictException);

    // Chặn tự duyệt (BR-12)
    await expect(service.approveRequest(memberA, req.id, {})).rejects.toThrow(BadRequestException);

    // Thành viên chi khác không có quyền duyệt (403)
    await expect(service.approveRequest(memberB, req.id, {})).rejects.toThrow(ForbiddenException);

    // Trao đổi bổ sung minh chứng giữa người duyệt và người gửi
    const askMsg = await service.addMessage(branchHeadA, req.id, {
      content: 'Vui lòng gửi thêm thông tin xác nhận',
      requestAdditionalInfo: true,
    });
    expect(askMsg.content).toContain('[Yêu cầu bổ sung]');
    await service.addMessage(memberA, req.id, { content: 'Đã đối chiếu trang 12 sổ gia phả' });

    // Người ngoài không được xem yêu cầu chi tiết
    await expect(service.getRequestById(memberB, req.id)).rejects.toThrow(ForbiddenException);

    // Trưởng chi A phê duyệt -> áp dụng thay đổi + ApprovalDecision + AuditLog trong 1 transaction
    const approved = await service.approveRequest(branchHeadA, req.id, {
      reason: 'Thông tin chính xác',
    });

    expect(approved.request.status).toBe(RequestStatus.APPROVED);
    expect(approved.decision.approved).toBe(true);
    expect(approved.decision.approverId).toBe(branchHeadA.id);
    expect(approved.applied.profile?.fullName).toBe('Thành Viên Chi A Mới');
    expect(store.profiles.find((p) => p.id === profileA.id)?.fullName).toBe(
      'Thành Viên Chi A Mới',
    );
    expect(store.auditLogs.some((a) => a.action === 'APPROVE_PROFILE_UPDATE_REQUEST')).toBe(true);
    expect(store.auditLogs.some((a) => a.action === 'UPDATE_PROFILE')).toBe(true);
  });

  it('định tuyến và chuyển cấp tự động đúng phạm vi (BR-02 chi khuyết Trưởng chi, liên chi, Trưởng chi tự tạo BR-12)', async () => {
    const { service } = harness;

    // 1. Chi B không có Trưởng chi -> tự động chuyển cấp lên Trưởng họ (branchId = null)
    const reqNoHead = await service.createRequest(memberB, {
      type: ProfileRequestType.EDIT_PROFILE,
      subjectId: profileB.id,
      proposed: { bio: 'Chi B chưa có Trưởng chi' },
      reason: 'Cập nhật hồ sơ chi B',
    });
    expect(reqNoHead.branchId).toBeNull();
    expect(reqNoHead.routing.escalationReason).toBe('NO_ACTIVE_BRANCH_HEAD');
    await expect(service.approveRequest(branchHeadA, reqNoHead.id, {})).rejects.toThrow(
      ForbiddenException,
    );

    // 2. Trưởng chi A tự tạo yêu cầu trên Chi A -> tự động chuyển cấp lên Trưởng họ (BR-12)
    const reqByBranchHead = await service.createRequest(branchHeadA, {
      type: ProfileRequestType.ADD_CHILD,
      subjectId: profileA.id,
      proposed: {
        profile: { fullName: 'Con Của A', gender: Gender.MALE },
      },
      reason: 'Trưởng chi đề nghị thêm con cho thành viên A',
    });
    expect(reqByBranchHead.branchId).toBeNull();
    expect(reqByBranchHead.routing.escalationReason).toBe('REQUESTER_IS_BRANCH_HEAD');
    // Trưởng chi A không được tự duyệt
    await expect(service.approveRequest(branchHeadA, reqByBranchHead.id, {})).rejects.toThrow(
      BadRequestException,
    );
    // Trưởng họ duyệt thành công và tạo cả hồ sơ con lẫn quan hệ PARENT_CHILD
    const resChild = await service.approveRequest(clanHead, reqByBranchHead.id, {});
    expect(resChild.applied.profile?.fullName).toBe('Con Của A');
    expect(resChild.applied.profile?.generation).toBe(5);
    expect(resChild.applied.relationship?.type).toBe(RelationType.PARENT_CHILD);

    // 3. Yêu cầu liên chi (kết hôn giữa profileA ở chi A và profileB ở chi B) -> chuyển cấp Trưởng họ
    const reqCrossBranch = await service.createRequest(memberA, {
      type: ProfileRequestType.ADD_SPOUSE,
      subjectId: profileA.id,
      proposed: {
        targetProfileId: profileB.id,
        startDate: '2020-02-02',
      },
      reason: 'Cập nhật quan hệ kết hôn liên chi',
    });
    expect(reqCrossBranch.branchId).toBeNull();
    expect(reqCrossBranch.routing.escalationReason).toBe('CROSS_BRANCH');
    await expect(service.approveRequest(branchHeadA, reqCrossBranch.id, {})).rejects.toThrow(
      ForbiddenException,
    );
    const resSpouse = await service.approveRequest(clanHead, reqCrossBranch.id, {});
    expect(resSpouse.applied.relationship?.type).toBe(RelationType.SPOUSE);
  });

  it('hỗ trợ chuyển cấp thủ công (escalate), từ chối có lý do (reject) và hủy yêu cầu (FR-52 cancel)', async () => {
    const { service, store } = harness;

    // 1. Escalate: Trưởng chi A chuyển yêu cầu lên Trưởng họ -> sau đó chỉ Trưởng họ duyệt được
    const reqEsc = await service.createRequest(memberA, {
      type: ProfileRequestType.REMOVE_PROFILE,
      subjectId: profileA.id,
      proposed: {},
      reason: 'Đề nghị xóa mềm hồ sơ trùng',
    });
    expect(reqEsc.branchId).toBe(branchA);

    const escalated = await service.escalateRequest(branchHeadA, reqEsc.id, {
      reason: 'Cần Trưởng họ xác nhận trước khi xóa mềm',
    });
    expect(escalated.request.branchId).toBeNull();
    expect(escalated.routing.routedToRole).toBe(RoleType.CLAN_HEAD);
    await expect(service.approveRequest(branchHeadA, reqEsc.id, {})).rejects.toThrow(
      ForbiddenException,
    );

    // Trưởng họ từ chối bắt buộc có lý do -> hồ sơ vẫn ALIVE
    await expect(service.rejectRequest(clanHead, reqEsc.id, { reason: '   ' })).rejects.toThrow(
      BadRequestException,
    );
    const rejected = await service.rejectRequest(clanHead, reqEsc.id, {
      reason: 'Hồ sơ này là chính chủ, không phải bản trùng',
    });
    expect(rejected.request.status).toBe(RequestStatus.REJECTED);
    expect(rejected.decision.approved).toBe(false);
    expect(store.profiles.find((p) => p.id === profileA.id)?.status).toBe(MemberStatus.ALIVE);

    // 2. Cancel (FR-52): Chỉ người tạo được hủy khi còn PENDING
    const reqCancel = await service.createRequest(memberA, {
      type: ProfileRequestType.EDIT_PROFILE,
      subjectId: profileA.id,
      proposed: { bio: 'Nháp' },
      reason: 'Thử gửi rồi hủy',
    });
    await expect(service.cancelRequest(branchHeadA, reqCancel.id)).rejects.toThrow(
      ForbiddenException,
    );
    const cancelled = await service.cancelRequest(memberA, reqCancel.id);
    expect(cancelled.request.status).toBe(RequestStatus.CANCELLED);

    // Đã hủy -> không thể duyệt hay hủy lại
    await expect(service.approveRequest(branchHeadA, reqCancel.id, {})).rejects.toThrow(
      ConflictException,
    );
  });

  it('hoàn tác transaction khi xung đột phiên bản (409) và chỉ cho 1 lượt duyệt thành công khi chạy đồng thời', async () => {
    const { service, store, profileService } = harness;

    const reqEdit = await service.createRequest(memberA, {
      type: ProfileRequestType.EDIT_PROFILE,
      subjectId: profileA.id,
      proposed: {
        bio: 'Tiểu sử mới',
        expectedUpdatedAt: profileA.updatedAt.toISOString(),
      },
      reason: 'Sửa tiểu sử',
    });

    // Giả lập hồ sơ bị thay đổi trước khi duyệt -> xung đột optimistic lock 409 & rollback yêu cầu về PENDING
    await profileService.updateProfile(clanHead, profileA.id, {
      expectedUpdatedAt: profileA.updatedAt.toISOString(),
      bio: 'Bản cập nhật xen ngang',
    });

    await expect(service.approveRequest(branchHeadA, reqEdit.id, {})).rejects.toThrow(
      ConflictException,
    );
    expect(store.updateRequests.find((r) => r.id === reqEdit.id)?.status).toBe(
      RequestStatus.PENDING,
    );
    expect(store.decisions.filter((d) => d.profileUpdateRequestId === reqEdit.id)).toHaveLength(0);

    // Hai lượt duyệt đồng thời trên cùng yêu cầu hợp lệ -> chỉ 1 lượt thành công
    const reqAdd = await service.createRequest(memberA, {
      type: ProfileRequestType.ADD_RELATIVE,
      proposed: {
        operation: 'CREATE_PROFILE',
        profile: { fullName: 'Họ Hàng Mới', gender: Gender.FEMALE, branchId: branchA },
      },
      reason: 'Thêm hồ sơ người thân mới vào chi A',
    });

    const settled = await Promise.allSettled([
      service.approveRequest(branchHeadA, reqAdd.id, { reason: 'Duyệt 1' }),
      service.approveRequest(clanHead, reqAdd.id, { reason: 'Duyệt 2' }),
    ]);

    const fulfilled = settled.filter((s) => s.status === 'fulfilled');
    const rejected = settled.filter((s) => s.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(ConflictException);
    expect(store.decisions.filter((d) => d.profileUpdateRequestId === reqAdd.id)).toHaveLength(1);
  });

  it('hỗ trợ sửa/kết thúc quan hệ qua ADD_RELATIVE, chặn vòng tổ tiên sớm và chặn MARK_DECEASED qua EDIT_PROFILE', async () => {
    const { service, relationshipService, store } = harness;

    // Tạo quan hệ ban đầu để thử UPDATE_RELATIONSHIP và DEACTIVATE_RELATIONSHIP qua luồng duyệt
    const rel = await relationshipService.createRelationship(clanHead, {
      type: RelationType.PARENT_CHILD,
      fromId: ancestorProfile.id,
      toId: profileA.id,
    });

    // Chặn vòng tổ tiên ngay từ lúc gửi yêu cầu (profileA -> ancestorProfile)
    await expect(
      service.createRequest(memberA, {
        type: ProfileRequestType.ADD_CHILD,
        subjectId: profileA.id,
        proposed: { targetProfileId: ancestorProfile.id },
        reason: 'Thử nối vòng ngược về cụ tổ',
      }),
    ).rejects.toThrow(BadRequestException);

    // Chặn dùng EDIT_PROFILE để chuyển DECEASED
    await expect(
      service.createRequest(memberA, {
        type: ProfileRequestType.EDIT_PROFILE,
        subjectId: profileA.id,
        proposed: { status: MemberStatus.DECEASED, deathDate: '2026-01-01' },
        reason: 'Dùng nhầm loại yêu cầu',
      }),
    ).rejects.toThrow(BadRequestException);

    // Sửa startDate quan hệ qua luồng duyệt
    const reqUpdateRel = await service.createRequest(memberA, {
      type: ProfileRequestType.ADD_RELATIVE,
      proposed: {
        operation: 'UPDATE_RELATIONSHIP',
        relationshipId: rel.id,
        startDate: '1990-01-01',
      },
      reason: 'Bổ sung ngày bắt đầu quan hệ',
    });
    const approvedUpdate = await service.approveRequest(clanHead, reqUpdateRel.id, {});
    expect(approvedUpdate.applied.relationship?.startDate).toBeInstanceOf(Date);

    // Kết thúc quan hệ qua luồng duyệt
    const reqDeactivateRel = await service.createRequest(memberA, {
      type: ProfileRequestType.ADD_RELATIVE,
      proposed: {
        operation: 'DEACTIVATE_RELATIONSHIP',
        relationshipId: rel.id,
      },
      reason: 'Kết thúc quan hệ nhập nhầm',
    });
    const approvedDeactivate = await service.approveRequest(clanHead, reqDeactivateRel.id, {});
    expect(approvedDeactivate.applied.relationship?.active).toBe(false);

    // MARK_DECEASED không khóa tài khoản khi còn PENDING, chỉ khóa sau khi duyệt
    const reqDeath = await service.createRequest(branchHeadA, {
      type: ProfileRequestType.MARK_DECEASED,
      subjectId: profileA.id,
      proposed: {
        deathDate: '2026-06-01',
        deathCalendar: CalendarType.LUNAR,
      },
      reason: 'Ghi nhận qua đời',
    });
    expect(store.accountStatuses.get(memberA.id)).toBeUndefined();
    await service.approveRequest(clanHead, reqDeath.id, {});
    expect(store.accountStatuses.get(memberA.id)).toBe(AccountStatus.LOCKED);

    // Kiểm tra listRequests theo scope (mine / inbox / all) và phân quyền
    await expect(service.listRequests(memberA, { scope: 'inbox' })).rejects.toThrow(
      ForbiddenException,
    );
    const myRequests = await service.listRequests(memberA, { scope: 'mine' });
    expect(myRequests.items.length).toBeGreaterThanOrEqual(2);
    expect(myRequests.items.every((r) => r.requesterId === memberA.id)).toBe(true);

    // NotFound cho ID không tồn tại
    await expect(service.getRequestById(clanHead, randomUUID())).rejects.toThrow(NotFoundException);
  });

  it('PR #24 review fixes: ẩn phone/email ở RequestMessage.author, kiểm tra quyền trước trong escalateRequest, select tối giản khi dedup và đồng bộ chặn trùng PENDING', async () => {
    const { service, prisma, relationshipService } = harness;

    // 1. Tạo yêu cầu cấp họ (Chi B chưa có Trưởng chi -> branchId = null)
    const clanLevelReq = await service.createRequest(memberB, {
      type: ProfileRequestType.EDIT_PROFILE,
      subjectId: profileB.id,
      proposed: { bio: 'Cập nhật ở chi chưa có Trưởng chi' },
      reason: 'Kiểm tra thứ tự quyền escalate và ẩn PII author',
    });
    expect(clanLevelReq.branchId).toBeNull();

    // 2. escalateRequest: kiểm tra quyền (403) trước khi kiểm tra !req.branchId (400)
    await expect(
      service.escalateRequest(memberA, clanLevelReq.id, {
        reason: 'Thành viên thường gọi escalate',
      }),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      service.escalateRequest(branchHeadA, clanLevelReq.id, {
        reason: 'Trưởng chi A gọi escalate',
      }),
    ).rejects.toThrow(ForbiddenException);
    // Trưởng họ có quyền review yêu cầu cấp họ -> nhận 400 vì đã thuộc thẩm quyền Trưởng họ
    await expect(
      service.escalateRequest(clanHead, clanLevelReq.id, { reason: 'Trưởng họ gọi escalate' }),
    ).rejects.toThrow(BadRequestException);

    // 3. listRequests & getRequestById chỉ select { id, accountCode } cho messages.author (không lộ phone/email)
    prisma.profileUpdateRequest.findUnique.mockClear();
    prisma.profileUpdateRequest.findMany.mockClear();
    await service.getRequestById(memberB, clanLevelReq.id);
    expect(prisma.profileUpdateRequest.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          messages: expect.objectContaining({
            include: { author: { select: { id: true, accountCode: true } } },
          }),
        }),
      }),
    );

    await service.listRequests(memberB, { scope: 'mine' });
    expect(prisma.profileUpdateRequest.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          messages: expect.objectContaining({
            include: { author: { select: { id: true, accountCode: true } } },
          }),
        }),
      }),
    );

    // 4. Thống nhất chặn trùng PENDING giữa EDIT_PROFILE, REMOVE_PROFILE, MARK_DECEASED
    // Đang có EDIT_PROFILE PENDING trên profileB -> chặn cả REMOVE_PROFILE và MARK_DECEASED
    await expect(
      service.createRequest(memberB, {
        type: ProfileRequestType.REMOVE_PROFILE,
        subjectId: profileB.id,
        proposed: {},
        reason: 'Không được tạo REMOVE_PROFILE khi đang có EDIT_PROFILE chờ duyệt',
      }),
    ).rejects.toThrow(ConflictException);
    await expect(
      service.createRequest(memberB, {
        type: ProfileRequestType.MARK_DECEASED,
        subjectId: profileB.id,
        proposed: { deathDate: '2026-08-01' },
        reason: 'Không được tạo MARK_DECEASED khi đang có EDIT_PROFILE chờ duyệt',
      }),
    ).rejects.toThrow(ConflictException);

    // Hủy EDIT_PROFILE -> tạo REMOVE_PROFILE PENDING -> chặn cả EDIT_PROFILE và MARK_DECEASED
    await service.cancelRequest(memberB, clanLevelReq.id);
    const pendingRemove = await service.createRequest(memberB, {
      type: ProfileRequestType.REMOVE_PROFILE,
      subjectId: profileB.id,
      proposed: {},
      reason: 'Thử xóa mềm profileB',
    });
    await expect(
      service.createRequest(memberB, {
        type: ProfileRequestType.EDIT_PROFILE,
        subjectId: profileB.id,
        proposed: { bio: 'Sửa khi đang có REMOVE_PROFILE' },
        reason: 'Phải bị chặn trùng',
      }),
    ).rejects.toThrow(ConflictException);
    await expect(
      service.createRequest(memberB, {
        type: ProfileRequestType.MARK_DECEASED,
        subjectId: profileB.id,
        proposed: { deathDate: '2026-08-02' },
        reason: 'Phải bị chặn trùng',
      }),
    ).rejects.toThrow(ConflictException);

    // Hủy REMOVE_PROFILE -> tạo MARK_DECEASED PENDING -> chặn cả EDIT_PROFILE và REMOVE_PROFILE
    await service.cancelRequest(memberB, pendingRemove.id);
    await service.createRequest(memberB, {
      type: ProfileRequestType.MARK_DECEASED,
      subjectId: profileB.id,
      proposed: { deathDate: '2026-08-03' },
      reason: 'Thử ghi nhận qua đời profileB',
    });
    await expect(
      service.createRequest(memberB, {
        type: ProfileRequestType.EDIT_PROFILE,
        subjectId: profileB.id,
        proposed: { bio: 'Sửa khi đang có MARK_DECEASED' },
        reason: 'Phải bị chặn trùng',
      }),
    ).rejects.toThrow(ConflictException);
    await expect(
      service.createRequest(memberB, {
        type: ProfileRequestType.REMOVE_PROFILE,
        subjectId: profileB.id,
        proposed: {},
        reason: 'Xóa khi đang có MARK_DECEASED',
      }),
    ).rejects.toThrow(ConflictException);

    // 5. assertNoDuplicatePendingInTx đẩy lọc JSONB xuống SQL bằng findFirst + select: { id: true } (không tải toàn bộ PENDING)
    prisma.profileUpdateRequest.findFirst.mockClear();
    prisma.profileUpdateRequest.findMany.mockClear();
    const rel = await relationshipService.createRelationship(clanHead, {
      type: RelationType.PARENT_CHILD,
      fromId: ancestorProfile.id,
      toId: profileA.id,
    });
    await service.createRequest(memberA, {
      type: ProfileRequestType.ADD_RELATIVE,
      proposed: {
        operation: 'UPDATE_RELATIONSHIP',
        relationshipId: rel.id,
        startDate: '1991-01-01',
      },
      reason: 'Kiểm tra findFirst select tối giản trong dedup relationshipId',
    });
    expect(prisma.profileUpdateRequest.findMany).not.toHaveBeenCalled();
    expect(prisma.profileUpdateRequest.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        select: { id: true },
        where: expect.objectContaining({
          proposed: { path: ['relationshipId'], equals: rel.id },
        }),
      }),
    );

    prisma.profileUpdateRequest.findFirst.mockClear();
    prisma.profileUpdateRequest.findMany.mockClear();
    await service.createRequest(memberA, {
      type: ProfileRequestType.ADD_SPOUSE,
      subjectId: profileA.id,
      proposed: { targetProfileId: profileB.id },
      reason: 'Kiểm tra findFirst select tối giản trong dedup relationshipPair',
    });
    expect(prisma.profileUpdateRequest.findMany).not.toHaveBeenCalled();
    expect(prisma.profileUpdateRequest.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        select: { id: true },
        where: expect.objectContaining({
          OR: expect.any(Array),
        }),
      }),
    );

    await service.createRequest(memberA, {
      type: ProfileRequestType.EDIT_PROFILE,
      subjectId: profileA.id,
      proposed: { bio: 'Kiểm tra select id trong findFirst dedup' },
      reason: 'Kiểm tra select tối giản trong dedup profile',
    });
    expect(prisma.profileUpdateRequest.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        select: { id: true },
      }),
    );
  });

  it('PR #24 Zelrious review fixes: validate subjectId & relationDirection, ghi AuditLog.reason, chuyển cấp khi nhắm vào Trưởng chi, sync generation & chặn deathCalendar khi ALIVE', async () => {
    const { service, relationshipService, store } = harness;

    // 1. Validate subjectId ở ADD_RELATIVE (CREATE_RELATIONSHIP / UPDATE_RELATIONSHIP / DEACTIVATE_RELATIONSHIP)
    const bogusSubjectId = randomUUID();
    await expect(
      service.createRequest(memberA, {
        type: ProfileRequestType.ADD_RELATIVE,
        subjectId: bogusSubjectId,
        proposed: {
          operation: 'CREATE_RELATIONSHIP',
          relationship: {
            type: RelationType.SPOUSE,
            fromId: profileA.id,
            toId: profileB.id,
          },
        },
        reason: 'subjectId không khớp fromId/toId',
      }),
    ).rejects.toThrow(BadRequestException);

    // subjectId khớp toId -> hợp lệ
    const relCreateReq = await service.createRequest(memberA, {
      type: ProfileRequestType.ADD_RELATIVE,
      subjectId: profileB.id,
      proposed: {
        operation: 'CREATE_RELATIONSHIP',
        relationship: {
          type: RelationType.SPOUSE,
          fromId: profileA.id,
          toId: profileB.id,
        },
      },
      reason: 'subjectId khớp toId hợp lệ',
    });
    expect(relCreateReq.subjectId).toBe(profileB.id);
    await service.cancelRequest(memberA, relCreateReq.id);

    const existingRel = await relationshipService.createRelationship(clanHead, {
      type: RelationType.PARENT_CHILD,
      fromId: ancestorProfile.id,
      toId: profileA.id,
    });
    await expect(
      service.createRequest(memberA, {
        type: ProfileRequestType.ADD_RELATIVE,
        subjectId: bogusSubjectId,
        proposed: {
          operation: 'UPDATE_RELATIONSHIP',
          relationshipId: existingRel.id,
          startDate: '1990-01-01',
        },
        reason: 'subjectId không thuộc quan hệ',
      }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.createRequest(memberA, {
        type: ProfileRequestType.ADD_RELATIVE,
        subjectId: bogusSubjectId,
        proposed: {
          operation: 'DEACTIVATE_RELATIONSHIP',
          relationshipId: existingRel.id,
        },
        reason: 'subjectId không thuộc quan hệ khi hủy',
      }),
    ).rejects.toThrow(BadRequestException);

    // 2. Validate tường minh relationDirection trong ADD_RELATIVE (CREATE_PROFILE)
    await expect(
      service.createRequest(memberA, {
        type: ProfileRequestType.ADD_RELATIVE,
        subjectId: profileA.id,
        proposed: {
          operation: 'CREATE_PROFILE',
          profile: { fullName: 'Bố Mới', gender: Gender.MALE, branchId: branchA },
          relationType: RelationType.PARENT_CHILD,
          relationDirection: 'NEW_TO_SUBJCT', // cố tình sai chính tả
        },
        reason: 'Kiểm tra chặn sai chính tả relationDirection',
      }),
    ).rejects.toThrow(BadRequestException);

    // 3. ADD_RELATIVE (CREATE_PROFILE + relationType) trả về applied.profile.generation đã đồng bộ từ DB
    const reqSyncGen = await service.createRequest(memberA, {
      type: ProfileRequestType.ADD_RELATIVE,
      subjectId: profileA.id, // generation = 4
      proposed: {
        operation: 'CREATE_PROFILE',
        profile: { fullName: 'Con Mới Đồng Bộ Đời', gender: Gender.FEMALE, branchId: branchA },
        relationType: RelationType.PARENT_CHILD,
        relationDirection: 'SUBJECT_TO_NEW',
      },
      reason: 'Thêm con chưa nhập đời để kiểm tra đồng bộ generation',
    });
    const approvedSyncGen = await service.approveRequest(branchHeadA, reqSyncGen.id, {
      reason: 'Duyệt thêm con đồng bộ đời',
    });
    expect(approvedSyncGen.applied.profile?.generation).toBe(5);

    // 4. Truyền reason vào trường top-level của AuditLog (create / escalate / approve / reject)
    expect(
      store.auditLogs.find(
        (a) => a.action === 'CREATE_PROFILE_UPDATE_REQUEST' && a.entityId === reqSyncGen.id,
      )?.reason,
    ).toBe('Thêm con chưa nhập đời để kiểm tra đồng bộ generation');
    expect(
      store.auditLogs.find(
        (a) => a.action === 'APPROVE_PROFILE_UPDATE_REQUEST' && a.entityId === reqSyncGen.id,
      )?.reason,
    ).toBe('Duyệt thêm con đồng bộ đời');

    const reqAuditEscRej = await service.createRequest(memberA, {
      type: ProfileRequestType.EDIT_PROFILE,
      subjectId: profileA.id,
      proposed: { bio: 'Kiểm tra audit reason' },
      reason: 'Lý do gửi sửa',
    });
    await service.escalateRequest(branchHeadA, reqAuditEscRej.id, { reason: 'Lý do chuyển cấp' });
    await service.rejectRequest(clanHead, reqAuditEscRej.id, { reason: 'Lý do từ chối' });
    expect(
      store.auditLogs.find(
        (a) => a.action === 'ESCALATE_PROFILE_UPDATE_REQUEST' && a.entityId === reqAuditEscRej.id,
      )?.reason,
    ).toBe('Lý do chuyển cấp');
    expect(
      store.auditLogs.find(
        (a) => a.action === 'REJECT_PROFILE_UPDATE_REQUEST' && a.entityId === reqAuditEscRej.id,
      )?.reason,
    ).toBe('Lý do từ chối');

    // 5. Tự động chuyển cấp lên Trưởng họ khi REMOVE_PROFILE / MARK_DECEASED nhắm vào hồ sơ Trưởng chi đang đương nhiệm
    const bhAProfileId = branchHeadA.profileId!;
    const reqRemoveBh = await service.createRequest(memberA, {
      type: ProfileRequestType.REMOVE_PROFILE,
      subjectId: bhAProfileId,
      proposed: {},
      reason: 'Đề nghị xóa mềm hồ sơ Trưởng chi A',
    });
    expect(reqRemoveBh.branchId).toBeNull();
    expect(reqRemoveBh.routing.routedToRole).toBe(RoleType.CLAN_HEAD);
    expect(reqRemoveBh.routing.escalationReason).toBe('TARGET_IS_BRANCH_HEAD');
    // Trưởng chi A không được tự duyệt yêu cầu nhắm vào chính mình
    await expect(service.approveRequest(branchHeadA, reqRemoveBh.id, {})).rejects.toThrow(
      ForbiddenException,
    );
    await service.cancelRequest(memberA, reqRemoveBh.id);

    const reqDeathBh = await service.createRequest(memberA, {
      type: ProfileRequestType.MARK_DECEASED,
      subjectId: bhAProfileId,
      proposed: { deathDate: '2026-09-01' },
      reason: 'Ghi nhận qua đời Trưởng chi A',
    });
    expect(reqDeathBh.branchId).toBeNull();
    expect(reqDeathBh.routing.escalationReason).toBe('TARGET_IS_BRANCH_HEAD');
    await service.cancelRequest(memberA, reqDeathBh.id);

    // 6. assertNotActiveClanHeadInTx nhất quán với validTo > now (chặn khi vai trò còn hạn tương lai)
    const clanHeadRole = store.roles.find((r) => r.type === RoleType.CLAN_HEAD)!;
    clanHeadRole.validTo = new Date(Date.now() + 86_400_000);
    await expect(
      service.createRequest(memberA, {
        type: ProfileRequestType.REMOVE_PROFILE,
        subjectId: clanHead.profileId!,
        proposed: {},
        reason: 'Thử xóa Trưởng họ có validTo ở tương lai',
      }),
    ).rejects.toThrow(BadRequestException);

    // 7. Chặn EDIT_PROFILE đặt deathCalendar khác null trên hồ sơ ALIVE
    await expect(
      service.createRequest(memberA, {
        type: ProfileRequestType.EDIT_PROFILE,
        subjectId: profileA.id,
        proposed: { deathCalendar: CalendarType.LUNAR },
        reason: 'Đặt lịch ngày mất cho người còn sống',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('B2-08 (UC-14): ghi nhận qua đời qua luồng duyệt — không khóa khi PENDING, thu hồi mọi vai trò + khóa tài khoản + giữ cây + audit + phát sự kiện lịch giỗ sau commit', async () => {
    const { service, store, relationshipService, domainEvents } = harness;
    const emittedEvents: MemberDeceasedEvent[] = [];
    const unsubscribe = domainEvents.onMemberDeceased((ev) => {
      emittedEvents.push(ev);
    });

    try {
      // Dựng quan hệ cây xung quanh Trưởng chi A (cha-con + vợ-chồng) để chứng minh cây được giữ nguyên
      const relParent = await relationshipService.createRelationship(clanHead, {
        type: RelationType.PARENT_CHILD,
        fromId: ancestorProfile.id,
        toId: branchHeadA.profileId!,
      });
      const relChild = await relationshipService.createRelationship(clanHead, {
        type: RelationType.PARENT_CHILD,
        fromId: branchHeadA.profileId!,
        toId: profileA.id,
      });

      // Gán thêm 1 vai trò có hạn ở tương lai (validTo > now) cho Trưởng chi A để kiểm tra thu hồi toàn bộ vai trò
      const extraRoleId = randomUUID();
      store.roles.push({
        id: extraRoleId,
        accountId: branchHeadA.id,
        type: RoleType.TECH_SUPPORT,
        clanId,
        branchId: null,
        validFrom: new Date(),
        validTo: new Date(Date.now() + 86_400_000),
      });
      store.accountStatuses.set(branchHeadA.id, AccountStatus.ACTIVE);

      // 1. Validate ngày mất không hợp lệ (2026-02-30), ở tương lai, hoặc trường lạ
      await expect(
        service.createDeathRecordRequest(memberA, {
          profileId: branchHeadA.profileId!,
          deathDate: '2026-02-30',
          deathCalendar: CalendarType.SOLAR,
          reason: 'Ngày không tồn tại trong lịch',
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.createDeathRecordRequest(memberA, {
          profileId: branchHeadA.profileId!,
          deathDate: '2099-01-01',
          deathCalendar: CalendarType.SOLAR,
          reason: 'Ngày mất ở tương lai',
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.createRequest(memberA, {
          type: ProfileRequestType.MARK_DECEASED,
          subjectId: profileA.id,
          proposed: { deathDate: '2026-05-01', unknownField: 'bad' },
          reason: 'Chứa trường lạ',
        }),
      ).rejects.toThrow(BadRequestException);

      // 2. Gửi yêu cầu ghi nhận qua đời hợp lệ -> PENDING: KHÔNG khóa TK, KHÔNG thu hồi vai trò, KHÔNG phát sự kiện
      const deathReq = await service.createDeathRecordRequest(memberA, {
        profileId: branchHeadA.profileId!,
        deathDate: '2026-06-15',
        deathCalendar: CalendarType.LUNAR,
        burialPlace: '  Nghĩa trang gia tộc Chi Trưởng  ',
        reason: 'Gia đình báo tin buồn kèm giấy chứng tử',
      });

      expect(deathReq.type).toBe(ProfileRequestType.MARK_DECEASED);
      expect(deathReq.status).toBe(RequestStatus.PENDING);
      expect(deathReq.branchId).toBeNull();
      expect(deathReq.routing.escalationReason).toBe('TARGET_IS_BRANCH_HEAD');
      expect((deathReq.proposed as Record<string, unknown>).burialPlace).toBe(
        'Nghĩa trang gia tộc Chi Trưởng',
      );

      // Xác minh 100% bất biến khi còn PENDING
      expect(store.profiles.find((p) => p.id === branchHeadA.profileId)?.status).toBe(
        MemberStatus.ALIVE,
      );
      expect(store.accountStatuses.get(branchHeadA.id)).toBe(AccountStatus.ACTIVE);
      expect(
        store.roles.filter(
          (r) => r.accountId === branchHeadA.id && (r.validTo === null || r.validTo > new Date()),
        ),
      ).toHaveLength(2);
      expect(emittedEvents).toHaveLength(0);

      // Liệt kê danh sách yêu cầu ghi nhận qua đời qua listDeathRecordRequests
      const listed = await service.listDeathRecordRequests(clanHead, { scope: 'inbox' });
      expect(listed.items.map((r) => r.id)).toContain(deathReq.id);

      // 3. Chặn gửi lặp đồng thời khi đang PENDING (409)
      await expect(
        service.createDeathRecordRequest(memberA, {
          profileId: branchHeadA.profileId!,
          deathDate: '2026-06-15',
          deathCalendar: CalendarType.LUNAR,
          reason: 'Gửi lặp khi còn chờ duyệt',
        }),
      ).rejects.toThrow(ConflictException);

      // 4. Đăng ký thêm 1 listener bị lỗi (sync throw) để kiểm chứng lỗi subscriber không làm sập phê duyệt
      const unsubBroken = domainEvents.onMemberDeceased(() => {
        throw new Error('Downstream memorial listener failed');
      });

      // 5. Trưởng họ phê duyệt -> khóa TK, thu hồi cả 2 vai trò, giữ nguyên quan hệ cây, ghi đủ audit, phát 1 sự kiện
      const approved = await service.approveRequest(clanHead, deathReq.id, {
        reason: 'Đã xác minh giấy chứng tử hợp lệ',
      });
      unsubBroken();

      expect(approved.request.status).toBe(RequestStatus.APPROVED);
      expect(approved.applied.profile?.status).toBe(MemberStatus.DECEASED);
      expect(approved.applied.profile?.deathCalendar).toBe(CalendarType.LUNAR);
      expect(approved.applied.lockedAccountId).toBe(branchHeadA.id);
      expect(approved.applied.revokedRoleIds).toHaveLength(2);
      expect(store.accountStatuses.get(branchHeadA.id)).toBe(AccountStatus.LOCKED);
      expect(
        store.roles.every(
          (r) => r.accountId !== branchHeadA.id || (r.validTo !== null && r.validTo <= new Date()),
        ),
      ).toBe(true);

      // Cấu trúc cây gia phả (nút + cạnh) được giữ nguyên
      expect(store.relationships.find((r) => r.id === relParent.id)?.active).toBe(true);
      expect(store.relationships.find((r) => r.id === relChild.id)?.active).toBe(true);

      // AuditLog ghi đầy đủ LOCK_ACCOUNT, REVOKE_ROLE_ON_DEATH (2 vai trò), MARK_DECEASED, APPROVE_PROFILE_UPDATE_REQUEST
      expect(
        store.auditLogs.some(
          (a) =>
            a.action === 'LOCK_ACCOUNT' &&
            a.entityType === 'ACCOUNT' &&
            a.entityId === branchHeadA.id,
        ),
      ).toBe(true);
      expect(
        store.auditLogs.filter(
          (a) => a.action === 'REVOKE_ROLE_ON_DEATH' && a.entityType === 'ROLE_ASSIGNMENT',
        ),
      ).toHaveLength(2);
      expect(
        store.auditLogs.some(
          (a) =>
            a.action === 'MARK_DECEASED' &&
            a.entityType === 'MEMBER_PROFILE' &&
            a.entityId === branchHeadA.profileId,
        ),
      ).toBe(true);

      // Phát đúng 1 sự kiện nghiệp vụ cho lịch giỗ (UC-15 / B2-09)
      expect(emittedEvents).toHaveLength(1);
      expect(emittedEvents[0]).toMatchObject({
        eventType: GENEALOGY_MEMBER_DECEASED_EVENT,
        eventId: deathReq.id,
        clanId,
        branchId: branchA,
        profileId: branchHeadA.profileId,
        deathDate: '2026-06-15',
        deathCalendar: CalendarType.LUNAR,
        burialPlace: 'Nghĩa trang gia tộc Chi Trưởng',
        lockedAccountId: branchHeadA.id,
        requestId: deathReq.id,
        approverId: clanHead.id,
      });

      // 6. Không cho phép gửi lại ghi nhận qua đời cho hồ sơ đã mất
      await expect(
        service.createDeathRecordRequest(memberA, {
          profileId: branchHeadA.profileId!,
          deathDate: '2026-06-15',
          reason: 'Gửi lặp sau khi đã mất',
        }),
      ).rejects.toThrow(BadRequestException);

      // 7. Chặn chuyển ngược DECEASED -> ALIVE qua EDIT_PROFILE (PR #25 review #4)
      const updatedBhProfile = store.profiles.find((p) => p.id === branchHeadA.profileId)!;
      await expect(
        service.createRequest(memberA, {
          type: ProfileRequestType.EDIT_PROFILE,
          subjectId: branchHeadA.profileId!,
          proposed: {
            status: MemberStatus.ALIVE,
            expectedUpdatedAt: updatedBhProfile.updatedAt.toISOString(),
          },
          reason: 'Thử chuyển ngược Đã mất sang Còn sống',
        }),
      ).rejects.toThrow(BadRequestException);

      // 8. Sửa ngày mất của hồ sơ đã mất qua EDIT_PROFILE -> phát GENEALOGY_DEATH_DATE_UPDATED_EVENT KHÔNG truyền burialPlace
      const fixDateReq = await service.createRequest(memberA, {
        type: ProfileRequestType.EDIT_PROFILE,
        subjectId: branchHeadA.profileId!,
        proposed: {
          deathDate: '2026-06-16',
          deathCalendar: CalendarType.SOLAR,
          expectedUpdatedAt: updatedBhProfile.updatedAt.toISOString(),
        },
        reason: 'Đính chính ngày mất dương lịch',
      });
      await service.approveRequest(clanHead, fixDateReq.id, { reason: 'Xác nhận đính chính' });

      expect(emittedEvents).toHaveLength(2);
      expect(emittedEvents[1]).toMatchObject({
        eventType: GENEALOGY_DEATH_DATE_UPDATED_EVENT,
        eventId: fixDateReq.id,
        profileId: branchHeadA.profileId,
        deathDate: '2026-06-16',
        deathCalendar: CalendarType.SOLAR,
        previousDeathDate: '2026-06-15',
        previousDeathCalendar: CalendarType.LUNAR,
        requestId: fixDateReq.id,
      });
      expect(emittedEvents[1].burialPlace).toBeUndefined();
      expect('burialPlace' in emittedEvents[1]).toBe(false);

      // 9. TARGET_IS_BRANCH_HEAD kiểm tra trên toàn clanId (hồ sơ ở Chi A nhưng giữ vai trò Trưởng Chi B -> chuyển thẳng Trưởng họ)
      store.roles.push({
        id: 'role-cross-branch-head',
        accountId: memberA.id,
        clanId,
        branchId: branchB,
        type: RoleType.BRANCH_HEAD,
        validFrom: new Date('2026-01-01T00:00:00.000Z'),
        validTo: null,
      });
      // Đảm bảo Chi A có một Trưởng chi đang hoạt động khác để kiểm chứng định tuyến không rơi vào Trưởng chi A
      store.roles.push({
        id: 'role-branch-a-acting-head',
        accountId: 'acc-branch-a-acting-head',
        clanId,
        branchId: branchA,
        type: RoleType.BRANCH_HEAD,
        validFrom: new Date('2026-01-01T00:00:00.000Z'),
        validTo: null,
      });
      const crossBranchDeathReq = await service.createDeathRecordRequest(memberB, {
        profileId: profileA.id,
        deathDate: '2026-06-20',
        reason: 'Ghi nhận qua đời Trưởng chi giữ vai trò ở chi khác',
      });
      expect(crossBranchDeathReq.branchId).toBeNull();
      expect(crossBranchDeathReq.routing.routedToRole).toBe(RoleType.CLAN_HEAD);
      expect(crossBranchDeathReq.routing.escalationReason).toBe('TARGET_IS_BRANCH_HEAD');
      await service.cancelRequest(memberB, crossBranchDeathReq.id);
    } finally {
      unsubscribe();
    }
  });

  it('B2-08 (UC-14): kiểm thử từ chối/hủy/xung đột rollback và duyệt đồng thời — không khóa nhầm tài khoản và không phát sự kiện trùng', async () => {
    const { service, store, profileService, domainEvents } = harness;
    const emittedEvents: MemberDeceasedEvent[] = [];
    const unsubscribe = domainEvents.onMemberDeceased((ev) => {
      emittedEvents.push(ev);
    });

    try {
      store.accountStatuses.set(memberA.id, AccountStatus.ACTIVE);
      store.accountStatuses.set(memberB.id, AccountStatus.ACTIVE);

      // 1. Từ chối yêu cầu ghi nhận qua đời -> tài khoản vẫn ACTIVE, hồ sơ vẫn ALIVE, 0 sự kiện
      const reqReject = await service.createDeathRecordRequest(branchHeadA, {
        profileId: profileA.id,
        deathDate: '2026-04-01',
        reason: 'Tin chưa kiểm chứng',
      });
      await service.rejectRequest(clanHead, reqReject.id, { reason: 'Thông tin không chính xác' });
      expect(store.accountStatuses.get(memberA.id)).toBe(AccountStatus.ACTIVE);
      expect(store.profiles.find((p) => p.id === profileA.id)?.status).toBe(MemberStatus.ALIVE);
      expect(emittedEvents).toHaveLength(0);

      // 2. Xung đột phiên bản (409) khi duyệt MARK_DECEASED -> rollback sạch, KHÔNG khóa TK, 0 sự kiện
      const freshA = store.profiles.find((p) => p.id === profileA.id)!;
      const reqConflict = await service.createDeathRecordRequest(memberB, {
        profileId: profileA.id,
        deathDate: '2026-04-05',
        expectedUpdatedAt: freshA.updatedAt.toISOString(),
        reason: 'Kiểm thử rollback khi xung đột',
      });
      await profileService.updateProfile(clanHead, profileA.id, {
        expectedUpdatedAt: freshA.updatedAt.toISOString(),
        bio: 'Cập nhật xen ngang',
      });
      await expect(service.approveRequest(clanHead, reqConflict.id, {})).rejects.toThrow(
        ConflictException,
      );
      expect(store.accountStatuses.get(memberA.id)).toBe(AccountStatus.ACTIVE);
      expect(store.profiles.find((p) => p.id === profileA.id)?.status).toBe(MemberStatus.ALIVE);
      expect(emittedEvents).toHaveLength(0);

      // Hủy yêu cầu xung đột -> tạo yêu cầu mới và chạy 2 lượt duyệt đồng thời
      await service.cancelRequest(memberB, reqConflict.id);
      const reqConcurrent = await service.createDeathRecordRequest(memberB, {
        profileId: profileA.id,
        deathDate: '2026-04-06',
        deathCalendar: CalendarType.SOLAR,
        reason: 'Kiểm thử 2 lượt duyệt đồng thời UC-14',
      });

      const settled = await Promise.allSettled([
        service.approveRequest(branchHeadA, reqConcurrent.id, { reason: 'Trưởng chi duyệt' }),
        service.approveRequest(clanHead, reqConcurrent.id, { reason: 'Trưởng họ duyệt' }),
      ]);
      expect(settled.filter((s) => s.status === 'fulfilled')).toHaveLength(1);
      expect(settled.filter((s) => s.status === 'rejected')).toHaveLength(1);
      expect(
        (settled.find((s) => s.status === 'rejected') as PromiseRejectedResult).reason,
      ).toBeInstanceOf(ConflictException);
      expect(store.accountStatuses.get(memberA.id)).toBe(AccountStatus.LOCKED);
      expect(emittedEvents).toHaveLength(1);

      // 3. Đua approve và cancel trên profileB: chỉ 1 bên thành công; kiểm tính nhất quán sự kiện & trạng thái
      const reqRaceCancel = await service.createDeathRecordRequest(memberA, {
        profileId: profileB.id,
        deathDate: '2026-04-07',
        reason: 'Đua duyệt và hủy UC-14',
      });
      const raceRes = await Promise.allSettled([
        service.cancelRequest(memberA, reqRaceCancel.id),
        service.approveRequest(clanHead, reqRaceCancel.id, {}),
      ]);
      expect(raceRes.filter((s) => s.status === 'fulfilled')).toHaveLength(1);
      const cancelWon = raceRes[0].status === 'fulfilled';
      if (cancelWon) {
        expect(store.accountStatuses.get(memberB.id)).toBe(AccountStatus.ACTIVE);
        expect(emittedEvents).toHaveLength(1);
      } else {
        expect(store.accountStatuses.get(memberB.id)).toBe(AccountStatus.LOCKED);
        expect(emittedEvents).toHaveLength(2);
      }
    } finally {
      unsubscribe();
    }
  });

  it('UC-12/UC-13: chặn đề nghị và phê duyệt ghi đè birthDate/bio đặt PRIVATE (CHI_TOI) nhưng bảo toàn dữ liệu khi gửi null kèm trường khác', async () => {
    const { store, service, profileService } = createInMemoryHarness();
    const branchA = {
      id: randomUUID(),
      clanId,
      name: 'Chi Trưởng',
      headId: null,
      createdAt: new Date(),
    };
    store.branches.push(branchA);

    const clanHeadProfileId = randomUUID();
    const clanHead: AuthUser = {
      id: randomUUID(),
      clanId,
      profileId: clanHeadProfileId,
      profileLinks: [{ clanId, profileId: clanHeadProfileId }],
      roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }],
    };
    const branchHeadAProfileId = randomUUID();
    const branchHeadA: AuthUser = {
      id: randomUUID(),
      clanId,
      profileId: branchHeadAProfileId,
      profileLinks: [{ clanId, profileId: branchHeadAProfileId }],
      roles: [{ type: RoleType.BRANCH_HEAD, clanId, branchId: branchA.id }],
    };
    store.roles.push({
      id: randomUUID(),
      accountId: branchHeadA.id,
      clanId,
      branchId: branchA.id,
      type: RoleType.BRANCH_HEAD,
      validFrom: new Date(),
      validTo: null,
    });
    const memberOtherProfileId = randomUUID();
    const memberOther: AuthUser = {
      id: randomUUID(),
      clanId,
      profileId: memberOtherProfileId,
      profileLinks: [{ clanId, profileId: memberOtherProfileId }],
      roles: [],
    };
    const ownerAccountId = randomUUID();

    const target = await profileService.createUnlinkedProfile({
      clanId,
      branchId: branchA.id,
      accountId: ownerAccountId,
      fullName: 'Nguyễn Văn An',
      gender: Gender.MALE,
      birthDate: '1988-05-10',
      bio: 'Tiểu sử riêng tư của An',
      generation: 3,
    });

    const storedTarget = store.profiles.find((p) => p.id === target.id)!;
    storedTarget.phone = '0909888777';
    storedTarget.email = 'private-an@giapha.vn';
    storedTarget.address = 'Số 99 Đường Bí Mật, Q.1';
    storedTarget.hometown = 'Hải Phòng (Riêng tư)';
    storedTarget.portraitMediaId = randomUUID();

    store.privacySettings.set(target.id, {
      id: randomUUID(),
      profileId: target.id,
      phoneScope: VisibilityScope.PRIVATE,
      emailScope: VisibilityScope.PRIVATE,
      addressScope: VisibilityScope.PRIVATE,
      hometownScope: VisibilityScope.PRIVATE,
      birthDateScope: VisibilityScope.PRIVATE,
      bioScope: VisibilityScope.PRIVATE,
      avatarScope: VisibilityScope.PRIVATE,
    });

    // 1. Thành viên khác đề nghị ghi đè birthDate PRIVATE bằng giá trị mới -> 403 Forbidden
    await expect(
      service.createRequest(memberOther, {
        type: ProfileRequestType.EDIT_PROFILE,
        subjectId: target.id,
        proposed: {
          birthDate: '1991-01-01',
        },
        reason: 'Thử sửa ngày sinh riêng tư',
      }),
    ).rejects.toThrow(ForbiddenException);

    // 2. Thành viên khác gửi form sửa generation kèm birthDate: null và bio: null từ dữ liệu đã che
    // -> Hệ thống lọc bỏ birthDate/bio khỏi proposed, che khỏi snapshot before, vẫn tạo đề nghị hợp lệ cho generation
    const req = await service.createRequest(memberOther, {
      type: ProfileRequestType.EDIT_PROFILE,
      subjectId: target.id,
      proposed: {
        generation: 4,
        birthDate: null,
        bio: null,
      },
      reason: 'Đính chính đời từ 3 lên 4',
    });

    const proposedObj = req.proposed as Record<string, unknown>;
    const beforeObj = req.before as Record<string, unknown>;
    expect(proposedObj.generation).toBe(4);
    expect(proposedObj.birthDate).toBeUndefined();
    expect(proposedObj.bio).toBeUndefined();
    expect(beforeObj.birthDate).toBeNull();
    expect(beforeObj.bio).toBeNull();

    // Trưởng chi duyệt -> generation đổi thành 4; response applied.profile trả cho Trưởng chi PHẢI che cả 7 trường PRIVATE thành null,
    // trong khi dữ liệu thật trong DB (store.profiles) vẫn được bảo toàn nguyên vẹn!
    const approved = await service.approveRequest(branchHeadA, req.id, {
      reason: 'Đã đối chiếu gia phả',
    });
    expect(approved.applied.profile?.generation).toBe(4);
    expect(approved.applied.profile?.phone).toBeNull();
    expect(approved.applied.profile?.email).toBeNull();
    expect(approved.applied.profile?.address).toBeNull();
    expect(approved.applied.profile?.hometown).toBeNull();
    expect(approved.applied.profile?.birthDate).toBeNull();
    expect(approved.applied.profile?.bio).toBeNull();
    expect(approved.applied.profile?.portraitMediaId).toBeNull();
    const rawApproved = JSON.stringify(approved.applied.profile);
    expect(rawApproved).not.toContain('0909888777');
    expect(rawApproved).not.toContain('private-an@giapha.vn');
    expect(rawApproved).not.toContain('Đường Bí Mật');
    expect(rawApproved).not.toContain('Tiểu sử riêng tư của An');

    const dbTargetAfterEdit = store.profiles.find((p) => p.id === target.id)!;
    expect(dbTargetAfterEdit.generation).toBe(4);
    expect(dbTargetAfterEdit.birthDate).toEqual(new Date('1988-05-10T00:00:00.000Z'));
    expect(dbTargetAfterEdit.bio).toBe('Tiểu sử riêng tư của An');
    expect(dbTargetAfterEdit.phone).toBe('0909888777');

    // 3. Kịch bản chủ hồ sơ bật PRIVATE SAU khi yêu cầu đã tạo (trước khi duyệt): Trưởng chi duyệt -> 403
    store.privacySettings.set(target.id, {
      id: randomUUID(),
      profileId: target.id,
      phoneScope: VisibilityScope.BRANCH,
      emailScope: VisibilityScope.BRANCH,
      addressScope: VisibilityScope.BRANCH,
      hometownScope: VisibilityScope.CLAN,
      birthDateScope: VisibilityScope.CLAN,
      bioScope: VisibilityScope.CLAN,
      avatarScope: VisibilityScope.CLAN,
    });
    const reqBeforePrivate = await service.createRequest(memberOther, {
      type: ProfileRequestType.EDIT_PROFILE,
      subjectId: target.id,
      proposed: { bio: 'Ghi đè tiểu sử mới' },
      reason: 'Bổ sung tiểu sử',
    });
    store.privacySettings.set(target.id, {
      id: randomUUID(),
      profileId: target.id,
      phoneScope: VisibilityScope.PRIVATE,
      emailScope: VisibilityScope.PRIVATE,
      addressScope: VisibilityScope.PRIVATE,
      hometownScope: VisibilityScope.PRIVATE,
      birthDateScope: VisibilityScope.PRIVATE,
      bioScope: VisibilityScope.PRIVATE,
      avatarScope: VisibilityScope.PRIVATE,
    });
    await expect(
      service.approveRequest(branchHeadA, reqBeforePrivate.id, { reason: 'Thử duyệt' }),
    ).rejects.toThrow(ForbiddenException);
    // Trưởng họ vẫn có quyền duyệt và xem đủ trường PRIVATE trên applied.profile
    const headApproved = await service.approveRequest(clanHead, reqBeforePrivate.id, {
      reason: 'Trưởng họ xác nhận',
    });
    expect(headApproved.applied.profile?.bio).toBe('Ghi đè tiểu sử mới');
    expect(headApproved.applied.profile?.phone).toBe('0909888777');

    // 4. Trưởng chi duyệt MARK_DECEASED và REMOVE_PROFILE: applied.profile cũng không lộ trường PRIVATE và ẩn danh khi REMOVED, đồng thời tăng version
    const versionBeforeDeath = store.profiles.find((p) => p.id === target.id)!.version;
    const reqDeath = await service.createDeathRecordRequest(memberOther, {
      profileId: target.id,
      deathDate: '2026-04-01',
      deathCalendar: CalendarType.SOLAR,
      reason: 'Ghi nhận qua đời kiểm thử che trường PRIVATE',
    });
    expect((reqDeath.before as Record<string, unknown>).birthDate).toBeNull();
    expect((reqDeath.before as Record<string, unknown>).bio).toBeNull();
    const deathApproved = await service.approveRequest(branchHeadA, reqDeath.id, {
      reason: 'Trưởng chi duyệt ghi nhận qua đời',
    });
    expect(deathApproved.applied.profile?.status).toBe(MemberStatus.DECEASED);
    expect(deathApproved.applied.profile?.phone).toBeNull();
    expect(deathApproved.applied.profile?.email).toBeNull();
    expect(deathApproved.applied.profile?.birthDate).toBeNull();
    expect(deathApproved.applied.profile?.bio).toBeNull();
    expect(deathApproved.applied.profile?.portraitMediaId).toBeNull();
    expect(store.profiles.find((p) => p.id === target.id)!.version).toBe(versionBeforeDeath + 1);

    const versionBeforeRemove = store.profiles.find((p) => p.id === target.id)!.version;
    const reqRemove = await service.createRequest(memberOther, {
      type: ProfileRequestType.REMOVE_PROFILE,
      subjectId: target.id,
      proposed: {},
      reason: 'Đề nghị xóa mềm kiểm thử ẩn danh applied.profile',
    });
    const removeApproved = await service.approveRequest(branchHeadA, reqRemove.id, {
      reason: 'Trưởng chi duyệt xóa mềm',
    });
    expect(removeApproved.applied.profile?.status).toBe(MemberStatus.REMOVED);
    expect(removeApproved.applied.profile?.fullName).toBe('Khuyết danh');
    expect(removeApproved.applied.profile?.phone).toBeNull();
    expect(removeApproved.applied.profile?.birthDate).toBeNull();
    expect(removeApproved.applied.profile?.bio).toBeNull();
    expect(removeApproved.applied.profile?.accountId).toBeNull();
    expect(store.profiles.find((p) => p.id === target.id)!.version).toBe(versionBeforeRemove + 1);
  });

  it('UC-12/UC-13: tôn trọng phạm vi BRANCH (TRONG_CHI) khi thành viên chi khác gửi đề nghị EDIT_PROFILE (không lộ beforeSnapshot và không xóa mất birthDate/bio)', async () => {
    const { store, service, profileService } = createInMemoryHarness();
    const branchA = {
      id: randomUUID(),
      clanId,
      name: 'Chi Trưởng',
      headId: null,
      createdAt: new Date(),
    };
    const branchB = {
      id: randomUUID(),
      clanId,
      name: 'Chi Thứ',
      headId: null,
      createdAt: new Date(),
    };
    store.branches.push(branchA, branchB);

    const branchHeadAProfile = await profileService.createUnlinkedProfile({
      clanId,
      branchId: branchA.id,
      fullName: 'Trưởng Chi A',
      gender: Gender.MALE,
      generation: 3,
    });
    const branchHeadA: AuthUser = {
      id: randomUUID(),
      clanId,
      profileId: branchHeadAProfile.id,
      profileLinks: [{ clanId, profileId: branchHeadAProfile.id }],
      roles: [{ type: RoleType.BRANCH_HEAD, clanId, branchId: branchA.id }],
    };
    store.roles.push({
      id: randomUUID(),
      accountId: branchHeadA.id,
      clanId,
      branchId: branchA.id,
      type: RoleType.BRANCH_HEAD,
      validFrom: new Date(),
      validTo: null,
    });

    const memberBProfile = await profileService.createUnlinkedProfile({
      clanId,
      branchId: branchB.id,
      fullName: 'Thành Viên Chi B',
      gender: Gender.FEMALE,
      generation: 4,
    });
    const memberB: AuthUser = {
      id: randomUUID(),
      clanId,
      profileId: memberBProfile.id,
      profileLinks: [{ clanId, profileId: memberBProfile.id }],
      roles: [],
    };

    const targetBranchA = await profileService.createUnlinkedProfile({
      clanId,
      branchId: branchA.id,
      accountId: randomUUID(),
      fullName: 'Nguyễn Văn Chi A',
      gender: Gender.MALE,
      birthDate: '1985-08-20',
      bio: 'Tiểu sử nội bộ Chi A',
      generation: 3,
    });

    store.privacySettings.set(targetBranchA.id, {
      id: randomUUID(),
      profileId: targetBranchA.id,
      phoneScope: VisibilityScope.BRANCH,
      emailScope: VisibilityScope.BRANCH,
      addressScope: VisibilityScope.BRANCH,
      hometownScope: VisibilityScope.CLAN,
      birthDateScope: VisibilityScope.BRANCH,
      bioScope: VisibilityScope.BRANCH,
      avatarScope: VisibilityScope.CLAN,
    });

    // Thành viên Chi B cố tình đề nghị sửa bio đặt BRANCH của thành viên Chi A -> 403
    await expect(
      service.createRequest(memberB, {
        type: ProfileRequestType.EDIT_PROFILE,
        subjectId: targetBranchA.id,
        proposed: { bio: 'Ghi đè từ Chi B' },
        reason: 'Sửa tiểu sử từ chi khác',
      }),
    ).rejects.toThrow(ForbiddenException);

    // Thành viên Chi B gửi đề nghị sửa generation kèm birthDate: null, bio: null từ form đã che
    const req = await service.createRequest(memberB, {
      type: ProfileRequestType.EDIT_PROFILE,
      subjectId: targetBranchA.id,
      proposed: {
        generation: 4,
        birthDate: null,
        bio: null,
      },
      reason: 'Đề nghị chỉnh đời',
    });

    // Response 201 Created: beforeSnapshot KHÔNG rò rỉ birthDate/bio của Chi A sang Chi B; proposed đã lọc bỏ birthDate/bio
    const beforeObj = req.before as Record<string, unknown>;
    const proposedObj = req.proposed as Record<string, unknown>;
    expect(beforeObj.birthDate).toBeNull();
    expect(beforeObj.bio).toBeNull();
    expect(JSON.stringify(req)).not.toContain('1985-08-20');
    expect(JSON.stringify(req)).not.toContain('Tiểu sử nội bộ Chi A');
    expect(proposedObj.generation).toBe(4);
    expect(proposedObj.birthDate).toBeUndefined();
    expect(proposedObj.bio).toBeUndefined();

    // Trưởng chi A duyệt -> generation đổi thành 4, birthDate & bio thật của thành viên Chi A KHÔNG bị xóa thành null!
    // Đồng thời Trưởng chi A được phép xem trường BRANCH nên applied.profile trả đúng birthDate & bio
    const approved = await service.approveRequest(branchHeadA, req.id, {
      reason: 'Trưởng chi A xác nhận',
    });
    expect(approved.applied.profile?.generation).toBe(4);
    expect(approved.applied.profile?.birthDate).toEqual(new Date('1985-08-20T00:00:00.000Z'));
    expect(approved.applied.profile?.bio).toBe('Tiểu sử nội bộ Chi A');

    const dbAfter = store.profiles.find((p) => p.id === targetBranchA.id)!;
    expect(dbAfter.birthDate).toEqual(new Date('1985-08-20T00:00:00.000Z'));
    expect(dbAfter.bio).toBe('Tiểu sử nội bộ Chi A');
  });

  it('trả đúng requesterName ở listRequests và getRequestById, ưu tiên liên kết, ẩn danh khi REMOVED/mất liên kết và chỉ nạp tên một lần', async () => {
    const { service, store, prisma, profileService } = harness;

    // 1. memberA có cả MemberProfile.accountId ("Thành Viên Chi A") lẫn AccountProfileLink -> ưu tiên tên liên kết
    const linkedProfileA = await profileService.createUnlinkedProfile({
      clanId,
      branchId: branchA,
      fullName: 'Tên Liên Kết Ưu Tiên A',
      gender: Gender.MALE,
      generation: 4,
    });
    store.links.push({
      id: randomUUID(),
      accountId: memberA.id,
      clanId,
      profileId: linkedProfileA.id,
      linkedAt: new Date(),
    });

    // 2. Người gửi có hồ sơ sẽ chuyển sang REMOVED -> phải là "Khuyết danh"
    const removedAccId = randomUUID();
    const removedProfile = await profileService.createUnlinkedProfile({
      clanId,
      branchId: branchA,
      accountId: removedAccId,
      fullName: 'Người Gửi Đã Xóa Mềm',
      gender: Gender.MALE,
      generation: 4,
    });
    store.links.push({
      id: randomUUID(),
      accountId: removedAccId,
      clanId,
      profileId: removedProfile.id,
      linkedAt: new Date(),
    });
    const removedUser: AuthUser = {
      id: removedAccId,
      profileId: removedProfile.id,
      clanId,
      profileLinks: [{ clanId, profileId: removedProfile.id }],
      roles: [],
    };

    // 3. Người gửi không còn liên kết hồ sơ trong DB -> phải là "Khuyết danh"
    const unlinkedAccId = randomUUID();
    const unlinkedUser: AuthUser = {
      id: unlinkedAccId,
      profileId: randomUUID(),
      clanId,
      profileLinks: [{ clanId, profileId: randomUUID() }],
      roles: [],
    };

    const reqA = await service.createRequest(memberA, {
      type: ProfileRequestType.ADD_RELATIVE,
      proposed: {
        operation: 'CREATE_PROFILE',
        profile: { fullName: 'Hồ Sơ Con Một', gender: Gender.MALE, branchId: branchA },
      },
      reason: 'Đề nghị của A',
    });
    expect(reqA.requesterName).toBeUndefined();

    const reqB = await service.createRequest(memberB, {
      type: ProfileRequestType.ADD_RELATIVE,
      proposed: {
        operation: 'CREATE_PROFILE',
        profile: { fullName: 'Hồ Sơ Con Hai', gender: Gender.FEMALE, branchId: branchB },
      },
      reason: 'Đề nghị của B',
    });
    const reqRemoved = await service.createRequest(removedUser, {
      type: ProfileRequestType.ADD_RELATIVE,
      proposed: {
        operation: 'CREATE_PROFILE',
        profile: { fullName: 'Hồ Sơ Con Ba', gender: Gender.MALE, branchId: branchA },
      },
      reason: 'Đề nghị của người sắp xóa mềm',
    });
    const reqUnlinked = await service.createRequest(unlinkedUser, {
      type: ProfileRequestType.ADD_RELATIVE,
      proposed: {
        operation: 'CREATE_PROFILE',
        profile: { fullName: 'Hồ Sơ Con Bốn', gender: Gender.FEMALE, branchId: branchA },
      },
      reason: 'Đề nghị của người mất liên kết',
    });

    // Đánh dấu hồ sơ của removedUser là REMOVED sau khi đã gửi đề nghị
    const removedIdx = store.profiles.findIndex((p) => p.id === removedProfile.id);
    store.profiles[removedIdx] = { ...store.profiles[removedIdx], status: MemberStatus.REMOVED };

    // Danh sách nhiều đề nghị chỉ gọi accountProfileLink.findMany đúng 1 lần
    prisma.accountProfileLink.findMany.mockClear();
    const listed = await service.listRequests(clanHead, { scope: 'inbox' });
    expect(prisma.accountProfileLink.findMany).toHaveBeenCalledTimes(1);

    const byId = new Map(listed.items.map((item) => [item.id, item]));
    expect(byId.get(reqA.id)?.requesterName).toBe('Tên Liên Kết Ưu Tiên A');
    expect(byId.get(reqB.id)?.requesterName).toBe('Thành Viên Chi B');
    expect(byId.get(reqRemoved.id)?.requesterName).toBe('Khuyết danh');
    expect(byId.get(reqUnlinked.id)?.requesterName).toBe('Khuyết danh');

    // Chi tiết đề nghị (getRequestById) trả đúng requesterName cho từng trường hợp
    expect((await service.getRequestById(clanHead, reqA.id)).requesterName).toBe(
      'Tên Liên Kết Ưu Tiên A',
    );
    expect((await service.getRequestById(clanHead, reqB.id)).requesterName).toBe(
      'Thành Viên Chi B',
    );
    expect((await service.getRequestById(clanHead, reqRemoved.id)).requesterName).toBe(
      'Khuyết danh',
    );
    expect((await service.getRequestById(clanHead, reqUnlinked.id)).requesterName).toBe(
      'Khuyết danh',
    );
  });

  it('UC-12/UC-13: listRequests & getRequestById lọc lại req.before theo PrivacySetting hiện hành của người xem và ẩn danh khi hồ sơ đã REMOVED', async () => {
    const { store, service, profileService } = createInMemoryHarness();
    const branchA = {
      id: randomUUID(),
      clanId,
      name: 'Chi Trưởng',
      headId: null,
      createdAt: new Date(),
    };
    store.branches.push(branchA);

    const clanHeadProfile = await profileService.createUnlinkedProfile({
      clanId,
      branchId: branchA.id,
      fullName: 'Trưởng Họ',
      gender: Gender.MALE,
      generation: 3,
    });
    const clanHead: AuthUser = {
      id: randomUUID(),
      clanId,
      profileId: clanHeadProfile.id,
      profileLinks: [{ clanId, profileId: clanHeadProfile.id }],
      roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }],
    };

    const branchHeadAProfile = await profileService.createUnlinkedProfile({
      clanId,
      branchId: branchA.id,
      fullName: 'Trưởng Chi A',
      gender: Gender.MALE,
      generation: 3,
    });
    const branchHeadA: AuthUser = {
      id: randomUUID(),
      clanId,
      profileId: branchHeadAProfile.id,
      profileLinks: [{ clanId, profileId: branchHeadAProfile.id }],
      roles: [{ type: RoleType.BRANCH_HEAD, clanId, branchId: branchA.id }],
    };
    store.roles.push({
      id: randomUUID(),
      accountId: branchHeadA.id,
      clanId,
      branchId: branchA.id,
      type: RoleType.BRANCH_HEAD,
      validFrom: new Date(),
      validTo: null,
    });

    const ownerAccountId = randomUUID();
    const ownerProfile = await profileService.createUnlinkedProfile({
      clanId,
      branchId: branchA.id,
      accountId: ownerAccountId,
      fullName: 'Nguyễn Văn Riêng Tư',
      gender: Gender.MALE,
      birthDate: '1992-03-14',
      bio: 'Tiểu sử bí mật chỉ chủ hồ sơ thấy',
      generation: 4,
    });
    const ownerUser: AuthUser = {
      id: ownerAccountId,
      clanId,
      profileId: ownerProfile.id,
      profileLinks: [{ clanId, profileId: ownerProfile.id }],
      roles: [],
    };

    store.privacySettings.set(ownerProfile.id, {
      id: randomUUID(),
      profileId: ownerProfile.id,
      phoneScope: VisibilityScope.PRIVATE,
      emailScope: VisibilityScope.PRIVATE,
      addressScope: VisibilityScope.PRIVATE,
      hometownScope: VisibilityScope.CLAN,
      birthDateScope: VisibilityScope.PRIVATE,
      bioScope: VisibilityScope.PRIVATE,
      avatarScope: VisibilityScope.CLAN,
    });

    // 1. Chính chủ hồ sơ (ownerUser) gửi đề nghị sửa họ tên -> lưu before gốc trong DB và định tuyến sang Trưởng chi A
    const ownerReq = await service.createRequest(ownerUser, {
      type: ProfileRequestType.EDIT_PROFILE,
      subjectId: ownerProfile.id,
      proposed: { fullName: 'Nguyễn Văn Riêng Tư Đính Chính' },
      reason: 'Đính chính tên trên gia phả',
    });
    expect(ownerReq.branchId).toBe(branchA.id);
    // Chủ hồ sơ vẫn thấy before của chính mình
    expect((ownerReq.before as Record<string, unknown>).bio).toBe(
      'Tiểu sử bí mật chỉ chủ hồ sơ thấy',
    );

    // Trưởng chi A đọc hàng đợi qua listRequests & getRequestById -> req.before PHẢI che birthDate & bio thành null!
    const inboxForBranchHead = await service.listRequests(branchHeadA, { scope: 'inbox' });
    const inboxItem = inboxForBranchHead.items.find((r) => r.id === ownerReq.id)!;
    expect(inboxItem).toBeDefined();
    expect((inboxItem.before as Record<string, unknown>).birthDate).toBeNull();
    expect((inboxItem.before as Record<string, unknown>).bio).toBeNull();
    expect(JSON.stringify(inboxItem)).not.toContain('1992-03-14');
    expect(JSON.stringify(inboxItem)).not.toContain('Tiểu sử bí mật chỉ chủ hồ sơ thấy');

    const detailForBranchHead = await service.getRequestById(branchHeadA, ownerReq.id);
    expect((detailForBranchHead.before as Record<string, unknown>).birthDate).toBeNull();
    expect((detailForBranchHead.before as Record<string, unknown>).bio).toBeNull();
    expect(JSON.stringify(detailForBranchHead)).not.toContain('1992-03-14');
    expect(JSON.stringify(detailForBranchHead)).not.toContain('Tiểu sử bí mật chỉ chủ hồ sơ thấy');

    // Trưởng họ đọc lại vẫn thấy đủ birthDate & bio theo ma trận quyền
    const detailForClanHead = await service.getRequestById(clanHead, ownerReq.id);
    expect((detailForClanHead.before as Record<string, unknown>).bio).toBe(
      'Tiểu sử bí mật chỉ chủ hồ sơ thấy',
    );

    // Trưởng chi A duyệt -> cả request.before lẫn applied.profile đều che trường PRIVATE
    const approvedByBranchHead = await service.approveRequest(branchHeadA, ownerReq.id, {
      reason: 'Đã xác minh',
    });
    expect((approvedByBranchHead.request.before as Record<string, unknown>).birthDate).toBeNull();
    expect((approvedByBranchHead.request.before as Record<string, unknown>).bio).toBeNull();
    expect(approvedByBranchHead.applied.profile?.birthDate).toBeNull();
    expect(approvedByBranchHead.applied.profile?.bio).toBeNull();

    // 2. Trưởng họ tạo đề nghị sửa đời trên hồ sơ A -> Trưởng chi A đọc lại và từ chối đều không lộ PRIVATE
    const headReq = await service.createRequest(clanHead, {
      type: ProfileRequestType.EDIT_PROFILE,
      subjectId: ownerProfile.id,
      proposed: { generation: 5 },
      reason: 'Trưởng họ đề nghị chỉnh đời',
    });
    const headReqForBranchHead = await service.getRequestById(branchHeadA, headReq.id);
    expect((headReqForBranchHead.before as Record<string, unknown>).birthDate).toBeNull();
    expect((headReqForBranchHead.before as Record<string, unknown>).bio).toBeNull();

    const rejected = await service.rejectRequest(branchHeadA, headReq.id, {
      reason: 'Đời 4 là chính xác',
    });
    expect((rejected.request.before as Record<string, unknown>).birthDate).toBeNull();
    expect((rejected.request.before as Record<string, unknown>).bio).toBeNull();

    // 3. Nếu hồ sơ đích sau đó bị chuyển sang REMOVED -> đọc lại lịch sử yêu cầu phải ẩn danh cả với Trưởng họ (BR-13)
    const storedOwner = store.profiles.find((p) => p.id === ownerProfile.id)!;
    storedOwner.status = MemberStatus.REMOVED;

    const historicalForClanHead = await service.getRequestById(clanHead, ownerReq.id);
    expect((historicalForClanHead.before as Record<string, unknown>).fullName).toBe('Khuyết danh');
    expect((historicalForClanHead.before as Record<string, unknown>).birthDate).toBeNull();
    expect((historicalForClanHead.before as Record<string, unknown>).bio).toBeNull();
    expect((historicalForClanHead.before as Record<string, unknown>).gender).toBeNull();
  });

  it('UC-12 & UC-13: tạo và duyệt đề nghị EDIT_PROFILE / ADD_RELATIVE với portraitMediaId (gắn mới, gỡ về null, giữ uploaderId của người đề nghị)', async () => {
    const { store, service } = harness;
    const portraitEditId = randomUUID();
    const portraitNewProfileId = randomUUID();
    store.mediaAssets.push(
      {
        id: portraitEditId,
        clanId: null, // Ảnh chưa gắn clanId do requester tải lên -> tự gắn clanId khi tạo đề nghị
        uploaderId: memberA.id,
        kind: MediaKind.IMAGE,
        status: MediaStatus.READY,
      },
      {
        id: portraitNewProfileId,
        clanId,
        uploaderId: memberA.id,
        kind: MediaKind.IMAGE,
        status: MediaStatus.READY,
      },
    );

    // 1. Thành viên tạo đề nghị EDIT_PROFILE gắn ảnh chân dung mới -> Trưởng họ duyệt
    const editReq = await service.createRequest(memberA, {
      type: ProfileRequestType.EDIT_PROFILE,
      subjectId: profileA.id,
      reason: 'Bổ sung ảnh chân dung rõ nét',
      proposed: {
        expectedUpdatedAt: profileA.updatedAt.toISOString(),
        portraitMediaId: portraitEditId,
      },
    });
    expect(store.mediaAssets.find((m) => m.id === portraitEditId)?.clanId).toBe(clanId);

    await service.approveRequest(clanHead, editReq.id, { reason: 'Ảnh hợp lệ' });
    const updatedAfterAttach = store.profiles.find((p) => p.id === profileA.id)!;
    expect(updatedAfterAttach.portraitMediaId).toBe(portraitEditId);

    // 2. Thành viên đề nghị gỡ ảnh chân dung (portraitMediaId = null) -> Trưởng họ duyệt
    const removePortraitReq = await service.createRequest(memberA, {
      type: ProfileRequestType.EDIT_PROFILE,
      subjectId: profileA.id,
      reason: 'Gỡ ảnh cũ để thay ảnh khác',
      proposed: {
        expectedUpdatedAt: updatedAfterAttach.updatedAt.toISOString(),
        portraitMediaId: null,
      },
    });
    await service.approveRequest(clanHead, removePortraitReq.id, { reason: 'Đồng ý gỡ' });
    expect(store.profiles.find((p) => p.id === profileA.id)?.portraitMediaId).toBeNull();

    // 3. Tạo và duyệt đề nghị ADD_RELATIVE (hồ sơ mới) kèm portraitMediaId
    const addReq = await service.createRequest(memberA, {
      type: ProfileRequestType.ADD_RELATIVE,
      reason: 'Thêm hồ sơ thành viên mới kèm ảnh chân dung',
      proposed: {
        fullName: 'Nguyễn Văn Cháu',
        gender: Gender.MALE,
        branchId: branchA,
        portraitMediaId: portraitNewProfileId,
      },
    });
    await service.approveRequest(clanHead, addReq.id, { reason: 'Duyệt hồ sơ mới' });
    const createdProfile = store.profiles.find((p) => p.fullName === 'Nguyễn Văn Cháu');
    expect(createdProfile?.portraitMediaId).toBe(portraitNewProfileId);
  });

  it('UC-12/UC-13 + avatarScope PRIVATE: chặn người khác đề nghị đổi ảnh chân dung, bảo toàn ảnh khi gửi null kèm trường khác và ẩn portraitMediaId trong req.before', async () => {
    const { store, service } = harness;
    const existingPortraitId = randomUUID();
    const newPortraitId = randomUUID();

    store.mediaAssets.push(
      {
        id: existingPortraitId,
        clanId,
        uploaderId: memberA.id,
        kind: MediaKind.IMAGE,
        status: MediaStatus.READY,
      },
      {
        id: newPortraitId,
        clanId,
        uploaderId: memberB.id,
        kind: MediaKind.IMAGE,
        status: MediaStatus.READY,
      },
    );

    // Gắn ảnh chân dung hiện có cho profileA và đặt avatarScope = PRIVATE
    const targetIdx = store.profiles.findIndex((p) => p.id === profileA.id);
    store.profiles[targetIdx] = { ...store.profiles[targetIdx], portraitMediaId: existingPortraitId };
    store.privacySettings.set(profileA.id, {
      id: 'priv-avatar-a',
      profileId: profileA.id,
      phoneScope: VisibilityScope.CLAN,
      emailScope: VisibilityScope.CLAN,
      addressScope: VisibilityScope.CLAN,
      hometownScope: VisibilityScope.CLAN,
      birthDateScope: VisibilityScope.CLAN,
      bioScope: VisibilityScope.CLAN,
      avatarScope: VisibilityScope.PRIVATE,
    });

    // 1. Thành viên khác (memberB) không được đề nghị đổi sang ảnh chân dung mới -> 403
    await expect(
      service.createRequest(memberB, {
        type: ProfileRequestType.EDIT_PROFILE,
        subjectId: profileA.id,
        reason: 'Đề nghị đổi ảnh chân dung riêng tư',
        proposed: {
          expectedUpdatedAt: store.profiles[targetIdx].updatedAt.toISOString(),
          portraitMediaId: newPortraitId,
        },
      }),
    ).rejects.toThrow(ForbiddenException);

    // 2. Thành viên khác gửi portraitMediaId: null kèm trường fullName -> bỏ qua portraitMediaId, ẩn portraitMediaId trong before và bảo toàn ảnh cũ khi duyệt
    const req = await service.createRequest(memberB, {
      type: ProfileRequestType.EDIT_PROFILE,
      subjectId: profileA.id,
      reason: 'Sửa tên hiển thị',
      proposed: {
        expectedUpdatedAt: store.profiles[targetIdx].updatedAt.toISOString(),
        fullName: 'Thành Viên Chi A Mới',
        portraitMediaId: null,
      },
    });
    expect((req.before as Record<string, unknown>).portraitMediaId).toBeNull();
    expect((req.proposed as Record<string, unknown>).portraitMediaId).toBeUndefined();

    // Trưởng chi A đọc yêu cầu cũng bị ẩn before.portraitMediaId (vì avatarScope = PRIVATE)
    const detailForBranchHead = await service.getRequestById(branchHeadA, req.id);
    expect((detailForBranchHead.before as Record<string, unknown>).portraitMediaId).toBeNull();

    // Trưởng họ duyệt -> ảnh chân dung cũ vẫn được bảo toàn nguyên vẹn
    await service.approveRequest(clanHead, req.id, { reason: 'Duyệt sửa tên' });
    const afterApprove = store.profiles.find((p) => p.id === profileA.id)!;
    expect(afterApprove.fullName).toBe('Thành Viên Chi A Mới');
    expect(afterApprove.portraitMediaId).toBe(existingPortraitId);

    // 3. Snapshot lồng nhau (before.subject trong ADD_CHILD) cũng phải che portraitMediaId khi avatarScope = PRIVATE
    const addChildReq = await service.createRequest(memberB, {
      type: ProfileRequestType.ADD_CHILD,
      subjectId: profileA.id,
      reason: 'Thêm con cho hồ sơ có ảnh riêng tư',
      proposed: {
        profile: {
          fullName: 'Con Của Thành Viên A',
          gender: Gender.MALE,
        },
      },
    });
    const nestedBeforeOnCreate = (addChildReq.before as Record<string, Record<string, unknown>>)
      .subject;
    expect(nestedBeforeOnCreate.portraitMediaId).toBeNull();

    // Khi Trưởng chi A đọc lại yêu cầu qua getRequestById, nested before.subject.portraitMediaId vẫn bị che
    const fetchedByBranchHead = await service.getRequestById(branchHeadA, addChildReq.id);
    const nestedBeforeOnRead = (
      fetchedByBranchHead.before as Record<string, Record<string, unknown>>
    ).subject;
    expect(nestedBeforeOnRead.portraitMediaId).toBeNull();
  });

  it('UC-27: gọi NotificationService cho create/escalate/approve/reject (kể cả MARK_DECEASED) và không thông báo khi hủy', async () => {
    const { service, profileService, notifications } = harness;
    const target = await profileService.createUnlinkedProfile({
      clanId,
      branchId: branchA,
      fullName: 'Nguyễn Văn Thông Báo',
      gender: Gender.MALE,
      generation: 3,
      birthDate: '1970-01-01',
    });

    notifications.resolveApproverIds.mockClear();
    notifications.notifyInTx.mockClear();

    // 1. Tạo yêu cầu ghi nhận qua đời -> định tuyến Chi A, excludeAccountId = người tạo
    const deathReq = await service.createDeathRecordRequest(memberA, {
      profileId: target.id,
      deathDate: '2025-05-01',
      deathCalendar: CalendarType.SOLAR,
      reason: 'Ghi nhận qua đời thử thông báo',
    });
    expect(notifications.resolveApproverIds).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        clanId,
        branchId: branchA,
        excludeAccountId: memberA.id,
      }),
    );
    expect(notifications.notifyInTx).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        type: NOTIFICATION_TYPES.PROFILE_REQUEST_CREATED,
        recipientIds: [branchHeadA.id],
        refType: NOTIFICATION_REF_TYPES.PROFILE_UPDATE_REQUEST,
        refId: deathReq.id,
        dedupeScope: deathReq.id,
        email: false,
      }),
    );

    // 2. Chuyển cấp lên Trưởng họ -> branchId = null, excludeAccountId = người tạo (BR-12)
    notifications.resolveApproverIds.mockClear();
    notifications.notifyInTx.mockClear();
    await service.escalateRequest(branchHeadA, deathReq.id, {
      reason: 'Cần Trưởng họ xác minh thêm',
    });
    expect(notifications.resolveApproverIds).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        clanId,
        branchId: null,
        excludeAccountId: memberA.id,
      }),
    );
    expect(notifications.notifyInTx).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        type: NOTIFICATION_TYPES.PROFILE_REQUEST_ESCALATED,
        recipientIds: [clanHead.id],
        refType: NOTIFICATION_REF_TYPES.PROFILE_UPDATE_REQUEST,
        refId: deathReq.id,
        email: false,
      }),
    );

    // 3. Từ chối -> gửi tới người tạo và không đưa lý do từ chối vào content
    notifications.notifyInTx.mockClear();
    const privateRejectionReason = 'Thiếu giấy chứng tử mật 0909888777';
    await service.rejectRequest(clanHead, deathReq.id, {
      reason: privateRejectionReason,
    });
    expect(notifications.notifyInTx).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        type: NOTIFICATION_TYPES.PROFILE_REQUEST_REJECTED,
        recipientIds: [memberA.id],
        refType: NOTIFICATION_REF_TYPES.PROFILE_UPDATE_REQUEST,
        refId: deathReq.id,
        email: false,
      }),
    );
    const rejectedPayload = notifications.notifyInTx.mock.calls[0][1] as { content: string };
    expect(rejectedPayload.content).not.toContain(privateRejectionReason);

    // 4. Tạo yêu cầu mới rồi hủy -> cancelRequest không gọi notifyInTx
    const cancelTargetReq = await service.createRequest(memberA, {
      type: ProfileRequestType.EDIT_PROFILE,
      subjectId: target.id,
      proposed: { fullName: 'Nguyễn Văn Tạm Đổi' },
      reason: 'Thử hủy yêu cầu',
    });
    notifications.notifyInTx.mockClear();
    await service.cancelRequest(memberA, cancelTargetReq.id);
    expect(notifications.notifyInTx).not.toHaveBeenCalled();

    // 5. Tạo yêu cầu mới rồi duyệt -> PROFILE_REQUEST_APPROVED
    const approveTargetReq = await service.createRequest(memberA, {
      type: ProfileRequestType.EDIT_PROFILE,
      subjectId: target.id,
      proposed: { fullName: 'Nguyễn Văn Đã Duyệt' },
      reason: 'Thử duyệt yêu cầu',
    });
    notifications.notifyInTx.mockClear();
    await service.approveRequest(branchHeadA, approveTargetReq.id, { reason: 'Đồng ý' });
    expect(notifications.notifyInTx).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        type: NOTIFICATION_TYPES.PROFILE_REQUEST_APPROVED,
        recipientIds: [memberA.id],
        refType: NOTIFICATION_REF_TYPES.PROFILE_UPDATE_REQUEST,
        refId: approveTargetReq.id,
        email: false,
      }),
    );
  });

  it('UC-14: đề nghị ghi nhận qua đời với ngày mất âm lịch 2025-12-15 cho người sinh 2026-01-10 thì tạo được, với lịch dương thì bị từ chối', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-06-01T00:00:00.000Z'));
    try {
      const { service, profileService } = harness;
      const target = await profileService.createUnlinkedProfile({
        clanId,
        branchId: branchA,
        fullName: 'Nguyễn Văn Sinh Đầu Năm 2026',
        gender: Gender.MALE,
        birthDate: '2026-01-10',
        generation: 4,
      });

      await expect(
        service.createDeathRecordRequest(memberA, {
          profileId: target.id,
          deathDate: '2025-12-15',
          deathCalendar: CalendarType.SOLAR,
          reason: 'Thử ghi nhận ngày mất dương lịch nhỏ hơn ngày sinh',
        }),
      ).rejects.toThrow(BadRequestException);

      const lunarReq = await service.createDeathRecordRequest(memberA, {
        profileId: target.id,
        deathDate: '2025-12-15',
        deathCalendar: CalendarType.LUNAR,
        reason: 'Ghi nhận qua đời theo ngày âm lịch cuối năm',
      });
      expect(lunarReq.type).toBe(ProfileRequestType.MARK_DECEASED);
      expect(lunarReq.status).toBe(RequestStatus.PENDING);
      expect((lunarReq.proposed as Record<string, unknown>).deathDate).toBe('2025-12-15');
      expect((lunarReq.proposed as Record<string, unknown>).deathCalendar).toBe(CalendarType.LUNAR);

      const approved = await service.approveRequest(branchHeadA, lunarReq.id, {
        reason: 'Xác nhận ngày mất âm lịch hợp lệ',
      });
      expect(approved.applied.profile?.status).toBe(MemberStatus.DECEASED);
      expect(approved.applied.profile?.deathCalendar).toBe(CalendarType.LUNAR);
    } finally {
      jest.useRealTimers();
    }
  });

  it('chặn họ và tên chứa số hoặc ký tự đặc biệt khi tạo và sửa hồ sơ', async () => {
    const { service } = harness;
    await expect(
      service.createRequest(memberA, {
        type: ProfileRequestType.ADD_CHILD,
        subjectId: profileA.id,
        proposed: { profile: { fullName: '1233', gender: Gender.MALE } },
        reason: 'Thử đặt tên bằng số',
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.createRequest(memberA, {
        type: ProfileRequestType.EDIT_PROFILE,
        subjectId: profileA.id,
        proposed: { fullName: 'Nguyễn @An!' },
        reason: 'Thử đặt tên chứa ký tự đặc biệt',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('UC-14: chặn đề nghị ghi nhận qua đời với ngày mất âm lịch quy đổi dương lịch ở tương lai', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-30T05:00:00.000Z'));
    try {
      const { service, profileService } = harness;
      const target = await profileService.createUnlinkedProfile({
        clanId,
        branchId: branchA,
        fullName: 'Nguyễn Văn Âm Tương Lai',
        gender: Gender.MALE,
        birthDate: '1980-01-01',
        generation: 4,
      });

      await expect(
        service.createDeathRecordRequest(memberA, {
          profileId: target.id,
          // 15/12/2026 âm lịch = 2027-01-22 dương lịch (> 2026-12-30)
          deathDate: '2026-12-15',
          deathCalendar: CalendarType.LUNAR,
          reason: 'Thử gửi ngày mất âm lịch quy đổi sang tương lai',
        }),
      ).rejects.toThrow(new BadRequestException('Ngày mất không được lớn hơn ngày hiện tại'));
    } finally {
      jest.useRealTimers();
    }
  });

  describe('UC-10 / UC-12 / UC-13 (ADR-0014): Ghi nhận ly hôn & khôi phục hôn nhân', () => {
    it('gửi và duyệt RECORD_DIVORCE (có ngày & không ngày), giữ active = true, khôi phục RESTORE_MARRIAGE và ghi đủ AuditLog before/after', async () => {
      const { service, profileService, relationshipService, store } = harness;

      const spouseA = await profileService.createUnlinkedProfile({
        clanId,
        branchId: branchA,
        fullName: 'Vợ Thành Viên A',
        gender: Gender.FEMALE,
        generation: 4,
      });
      const spouseRel = await relationshipService.createRelationship(clanHead, {
        type: RelationType.SPOUSE,
        fromId: profileA.id,
        toId: spouseA.id,
        startDate: '2018-06-01',
      });

      // 1. Gửi đề nghị ghi nhận ly hôn CÓ ngày -> khi PENDING chưa thay đổi quan hệ
      const divorceReq = await service.createRequest(memberA, {
        type: ProfileRequestType.ADD_RELATIVE,
        subjectId: profileA.id,
        proposed: {
          operation: 'RECORD_DIVORCE',
          relationshipId: spouseRel.id,
          endDate: '2023-09-15',
        },
        reason: 'Ghi nhận ly hôn có ngày cụ thể',
      });
      expect(divorceReq.status).toBe(RequestStatus.PENDING);
      expect(divorceReq.branchId).toBe(branchA);
      expect(divorceReq.proposed).toEqual({
        operation: 'RECORD_DIVORCE',
        relationshipId: spouseRel.id,
        endDate: '2023-09-15',
      });
      expect((divorceReq.before as { relationship: Record<string, unknown> }).relationship).toMatchObject({
        id: spouseRel.id,
        endReason: null,
        endDate: null,
        active: true,
      });
      expect(store.relationships.find((r) => r.id === spouseRel.id)?.endReason).toBeNull();

      // Người gửi không tự duyệt được (BR-12)
      await expect(service.approveRequest(memberA, divorceReq.id, {})).rejects.toThrow(
        BadRequestException,
      );

      // Chặn đề nghị trùng trên cùng quan hệ khi đang PENDING
      await expect(
        service.createRequest(memberA, {
          type: ProfileRequestType.ADD_RELATIVE,
          proposed: {
            operation: 'RECORD_DIVORCE',
            relationshipId: spouseRel.id,
          },
          reason: 'Gửi trùng ly hôn',
        }),
      ).rejects.toThrow(ConflictException);
      await expect(
        service.createRequest(memberA, {
          type: ProfileRequestType.ADD_RELATIVE,
          proposed: {
            operation: 'DEACTIVATE_RELATIONSHIP',
            relationshipId: spouseRel.id,
          },
          reason: 'Gửi trùng gỡ quan hệ',
        }),
      ).rejects.toThrow(ConflictException);

      // Trưởng chi A duyệt -> active vẫn true, endReason = DIVORCED, endDate = 2023-09-15
      const approvedDivorce = await service.approveRequest(branchHeadA, divorceReq.id, {
        reason: 'Xác nhận ly hôn',
      });
      expect(approvedDivorce.applied.relationship?.active).toBe(true);
      expect(approvedDivorce.applied.relationship?.endReason).toBe(RelationshipEndReason.DIVORCED);
      expect(approvedDivorce.applied.relationship?.endDate?.toISOString().slice(0, 10)).toBe(
        '2023-09-15',
      );

      // Kiểm tra nhật ký RECORD_DIVORCE có đủ before/after (endReason, endDate)
      const divorceAudit = store.auditLogs.find(
        (a) => a.action === 'RECORD_DIVORCE' && a.entityId === spouseRel.id,
      );
      expect(divorceAudit).toBeDefined();
      expect(divorceAudit?.before).toMatchObject({
        id: spouseRel.id,
        endReason: null,
        endDate: null,
        active: true,
      });
      expect(divorceAudit?.after).toMatchObject({
        id: spouseRel.id,
        endReason: RelationshipEndReason.DIVORCED,
        active: true,
      });
      expect((divorceAudit?.after as Record<string, unknown>).endDate).toBe(
        '2023-09-15T00:00:00.000Z',
      );

      // Không thể tạo lại quan hệ SPOUSE khi đã ly hôn -> 409 đúng câu hướng dẫn khôi phục hôn nhân
      await expect(
        service.createRequest(memberA, {
          type: ProfileRequestType.ADD_SPOUSE,
          subjectId: profileA.id,
          proposed: { targetProfileId: spouseA.id },
          reason: 'Thử tạo lại cạnh vợ chồng đã ly hôn',
        }),
      ).rejects.toThrow(
        new ConflictException(
          'Hai người đã ly hôn. Nếu tái hôn, hãy gửi đề nghị khôi phục hôn nhân.',
        ),
      );

      // UPDATE_RELATIONSHIP với startDate sau endDate -> 400
      await expect(
        service.createRequest(memberA, {
          type: ProfileRequestType.ADD_RELATIVE,
          proposed: {
            operation: 'UPDATE_RELATIONSHIP',
            relationshipId: spouseRel.id,
            startDate: '2024-01-01',
          },
          reason: 'Đặt ngày kết hôn sau ngày ly hôn',
        }),
      ).rejects.toThrow(new BadRequestException('Ngày kết hôn không được sau ngày ly hôn'));

      // UPDATE_RELATIONSHIP hợp lệ (startDate <= endDate) ghi nhật ký có đủ endReason/endDate trong before
      const updateStartReq = await service.createRequest(memberA, {
        type: ProfileRequestType.ADD_RELATIVE,
        proposed: {
          operation: 'UPDATE_RELATIONSHIP',
          relationshipId: spouseRel.id,
          startDate: '2017-01-01',
        },
        reason: 'Sửa ngày kết hôn hợp lệ',
      });
      await service.approveRequest(branchHeadA, updateStartReq.id, {});
      const updateAudit = store.auditLogs.find(
        (a) => a.action === 'UPDATE_RELATIONSHIP' && a.entityId === spouseRel.id,
      );
      expect(updateAudit?.before).toMatchObject({
        endReason: RelationshipEndReason.DIVORCED,
        endDate: '2023-09-15T00:00:00.000Z',
      });

      // 2. Gửi và duyệt RESTORE_MARRIAGE -> đặt endReason & endDate về null
      const restoreReq = await service.createRequest(memberA, {
        type: ProfileRequestType.ADD_RELATIVE,
        proposed: {
          operation: 'RESTORE_MARRIAGE',
          relationshipId: spouseRel.id,
        },
        reason: 'Hai người tái hôn',
      });
      expect(restoreReq.proposed).toEqual({
        operation: 'RESTORE_MARRIAGE',
        relationshipId: spouseRel.id,
      });
      expect((restoreReq.before as { relationship: Record<string, unknown> }).relationship).toMatchObject({
        endReason: RelationshipEndReason.DIVORCED,
        endDate: '2023-09-15T00:00:00.000Z',
      });

      const approvedRestore = await service.approveRequest(branchHeadA, restoreReq.id, {
        reason: 'Xác nhận tái hôn',
      });
      expect(approvedRestore.applied.relationship?.active).toBe(true);
      expect(approvedRestore.applied.relationship?.endReason).toBeNull();
      expect(approvedRestore.applied.relationship?.endDate).toBeNull();

      const restoreAudit = store.auditLogs.find(
        (a) => a.action === 'RESTORE_MARRIAGE' && a.entityId === spouseRel.id,
      );
      expect(restoreAudit?.before).toMatchObject({
        endReason: RelationshipEndReason.DIVORCED,
        endDate: '2023-09-15T00:00:00.000Z',
      });
      expect(restoreAudit?.after).toMatchObject({
        endReason: null,
        endDate: null,
        active: true,
      });

      // 3. Gửi và duyệt RECORD_DIVORCE KHÔNG ngày (endDate bỏ trống -> null)
      const divorceNoDateReq = await service.createRequest(memberA, {
        type: ProfileRequestType.ADD_RELATIVE,
        proposed: {
          operation: 'RECORD_DIVORCE',
          relationshipId: spouseRel.id,
        },
        reason: 'Ghi nhận ly hôn không rõ ngày',
      });
      expect(divorceNoDateReq.proposed).toEqual({
        operation: 'RECORD_DIVORCE',
        relationshipId: spouseRel.id,
        endDate: null,
      });
      const approvedNoDate = await service.approveRequest(branchHeadA, divorceNoDateReq.id, {});
      expect(approvedNoDate.applied.relationship?.active).toBe(true);
      expect(approvedNoDate.applied.relationship?.endReason).toBe(RelationshipEndReason.DIVORCED);
      expect(approvedNoDate.applied.relationship?.endDate).toBeNull();

      // DEACTIVATE_RELATIONSHIP ghi đủ endReason/endDate trong before
      const deactivateReq = await service.createRequest(memberA, {
        type: ProfileRequestType.ADD_RELATIVE,
        proposed: {
          operation: 'DEACTIVATE_RELATIONSHIP',
          relationshipId: spouseRel.id,
        },
        reason: 'Gỡ quan hệ để kiểm tra audit before',
      });
      await service.approveRequest(branchHeadA, deactivateReq.id, {});
      const deactivateAudit = store.auditLogs.find(
        (a) => a.action === 'DEACTIVATE_RELATIONSHIP' && a.entityId === spouseRel.id,
      );
      expect(deactivateAudit?.before).toMatchObject({
        endReason: RelationshipEndReason.DIVORCED,
        endDate: null,
        active: true,
      });
    });

    it('kiểm tra đủ 5 lỗi ở mục 2, ngày tương lai, operation không hợp lệ, phạm vi Trưởng chi và trạng thái đổi giữa lúc gửi và lúc duyệt', async () => {
      const { service, profileService, relationshipService, prisma, store } = harness;

      const spouseA = await profileService.createUnlinkedProfile({
        clanId,
        branchId: branchA,
        fullName: 'Vợ A Chi A',
        gender: Gender.FEMALE,
        generation: 4,
      });
      const spouseB = await profileService.createUnlinkedProfile({
        clanId,
        branchId: branchB,
        fullName: 'Chồng B Chi B',
        gender: Gender.MALE,
        generation: 4,
      });

      const parentChildRel = await relationshipService.createRelationship(clanHead, {
        type: RelationType.PARENT_CHILD,
        fromId: ancestorProfile.id,
        toId: profileA.id,
      });
      const spouseRelA = await relationshipService.createRelationship(clanHead, {
        type: RelationType.SPOUSE,
        fromId: profileA.id,
        toId: spouseA.id,
        startDate: '2020-05-10',
      });
      const spouseRelB = await relationshipService.createRelationship(clanHead, {
        type: RelationType.SPOUSE,
        fromId: profileB.id,
        toId: spouseB.id,
      });

      // Lỗi 1: Không phải SPOUSE -> 400
      await expect(
        service.createRequest(memberA, {
          type: ProfileRequestType.ADD_RELATIVE,
          proposed: {
            operation: 'RECORD_DIVORCE',
            relationshipId: parentChildRel.id,
          },
          reason: 'Thử ly hôn trên quan hệ cha con',
        }),
      ).rejects.toThrow(new BadRequestException('Chỉ ghi nhận ly hôn cho quan hệ vợ chồng'));

      // Lỗi 4: endDate sớm hơn startDate -> 400
      await expect(
        service.createRequest(memberA, {
          type: ProfileRequestType.ADD_RELATIVE,
          proposed: {
            operation: 'RECORD_DIVORCE',
            relationshipId: spouseRelA.id,
            endDate: '2019-12-31',
          },
          reason: 'Ngày ly hôn trước ngày kết hôn',
        }),
      ).rejects.toThrow(new BadRequestException('Ngày ly hôn không được trước ngày kết hôn'));

      // Ngày tương lai -> 400
      await expect(
        service.createRequest(memberA, {
          type: ProfileRequestType.ADD_RELATIVE,
          proposed: {
            operation: 'RECORD_DIVORCE',
            relationshipId: spouseRelA.id,
            endDate: '2099-01-01',
          },
          reason: 'Ngày ly hôn tương lai',
        }),
      ).rejects.toThrow(BadRequestException);

      // Lỗi 5: Chưa ly hôn mà gửi RESTORE_MARRIAGE -> 409
      await expect(
        service.createRequest(memberA, {
          type: ProfileRequestType.ADD_RELATIVE,
          proposed: {
            operation: 'RESTORE_MARRIAGE',
            relationshipId: spouseRelA.id,
          },
          reason: 'Thử khôi phục hôn nhân đang hiệu lực',
        }),
      ).rejects.toThrow(new ConflictException('Hai người đang có quan hệ hôn nhân'));

      // operation không hợp lệ -> 400 liệt kê đủ 6 giá trị
      await expect(
        service.createRequest(memberA, {
          type: ProfileRequestType.ADD_RELATIVE,
          proposed: {
            operation: 'UNKNOWN_OP',
            relationshipId: spouseRelA.id,
          },
          reason: 'Thử operation không hợp lệ',
        }),
      ).rejects.toThrow(
        new BadRequestException(
          'operation phải là CREATE_PROFILE, CREATE_RELATIONSHIP, UPDATE_RELATIONSHIP, DEACTIVATE_RELATIONSHIP, RECORD_DIVORCE hoặc RESTORE_MARRIAGE',
        ),
      );

      // Trưởng chi A không được duyệt đề nghị ly hôn ở Chi B (ngoài phạm vi) -> 403
      const branchBReq = await service.createRequest(memberB, {
        type: ProfileRequestType.ADD_RELATIVE,
        proposed: {
          operation: 'RECORD_DIVORCE',
          relationshipId: spouseRelB.id,
        },
        reason: 'Ly hôn ở Chi B',
      });
      await expect(service.approveRequest(branchHeadA, branchBReq.id, {})).rejects.toThrow(
        ForbiddenException,
      );
      await service.cancelRequest(memberB, branchBReq.id);

      // Trạng thái đổi giữa lúc gửi và lúc duyệt (1): đã bị ghi nhận ly hôn trước khi duyệt -> 409 & rollback về PENDING
      const pendingDivorce = await service.createRequest(memberA, {
        type: ProfileRequestType.ADD_RELATIVE,
        proposed: {
          operation: 'RECORD_DIVORCE',
          relationshipId: spouseRelA.id,
          endDate: '2024-01-01',
        },
        reason: 'Đề nghị ly hôn',
      });
      await prisma.$transaction((tx: any) =>
        relationshipService.applyRecordDivorceInTx(tx, {
          clanId,
          relationshipId: spouseRelA.id,
          actorId: clanHead.id,
          endDate: new Date('2024-01-01T00:00:00.000Z'),
        }),
      );
      await expect(service.approveRequest(branchHeadA, pendingDivorce.id, {})).rejects.toThrow(
        new ConflictException('Quan hệ này đã được ghi nhận ly hôn'),
      );
      expect(store.updateRequests.find((r) => r.id === pendingDivorce.id)?.status).toBe(
        RequestStatus.PENDING,
      );
      await service.cancelRequest(memberA, pendingDivorce.id);

      // Lỗi 3: Đã ly hôn rồi mà gửi RECORD_DIVORCE nữa -> 409
      await expect(
        service.createRequest(memberA, {
          type: ProfileRequestType.ADD_RELATIVE,
          proposed: {
            operation: 'RECORD_DIVORCE',
            relationshipId: spouseRelA.id,
          },
          reason: 'Ghi nhận ly hôn lần hai',
        }),
      ).rejects.toThrow(new ConflictException('Quan hệ này đã được ghi nhận ly hôn'));

      // Trạng thái đổi giữa lúc gửi và lúc duyệt (2): RESTORE_MARRIAGE nhưng trước khi duyệt đã bị khôi phục -> 409 & rollback
      const pendingRestore = await service.createRequest(memberA, {
        type: ProfileRequestType.ADD_RELATIVE,
        proposed: {
          operation: 'RESTORE_MARRIAGE',
          relationshipId: spouseRelA.id,
        },
        reason: 'Đề nghị khôi phục',
      });
      await prisma.$transaction((tx: any) =>
        relationshipService.applyRestoreMarriageInTx(tx, {
          clanId,
          relationshipId: spouseRelA.id,
          actorId: clanHead.id,
        }),
      );
      await expect(service.approveRequest(branchHeadA, pendingRestore.id, {})).rejects.toThrow(
        new ConflictException('Hai người đang có quan hệ hôn nhân'),
      );
      expect(store.updateRequests.find((r) => r.id === pendingRestore.id)?.status).toBe(
        RequestStatus.PENDING,
      );
      await service.cancelRequest(memberA, pendingRestore.id);

      // Lỗi 2: active = false -> 400 (cả lúc gửi lẫn khi trạng thái đổi sang active = false giữa lúc gửi và duyệt)
      const pendingBeforeDeactivate = await service.createRequest(memberA, {
        type: ProfileRequestType.ADD_RELATIVE,
        proposed: {
          operation: 'RECORD_DIVORCE',
          relationshipId: spouseRelA.id,
        },
        reason: 'Đề nghị ly hôn trước khi quan hệ bị gỡ',
      });
      await relationshipService.deactivateRelationship(clanHead, spouseRelA.id);
      await expect(
        service.approveRequest(branchHeadA, pendingBeforeDeactivate.id, {}),
      ).rejects.toThrow(new BadRequestException('Quan hệ phả hệ đã được kết thúc trước đó'));
      await service.cancelRequest(memberA, pendingBeforeDeactivate.id);

      await expect(
        service.createRequest(memberA, {
          type: ProfileRequestType.ADD_RELATIVE,
          proposed: {
            operation: 'RECORD_DIVORCE',
            relationshipId: spouseRelA.id,
          },
          reason: 'Thử ly hôn quan hệ đã gỡ',
        }),
      ).rejects.toThrow(new BadRequestException('Quan hệ phả hệ đã được kết thúc trước đó'));
    });

    it('che BR-13 trong before.relationship (endReason/endDate) khi một trong hai hồ sơ đã chuyển sang REMOVED', async () => {
      const { service, profileService, relationshipService, store } = harness;

      const spouseMasked = await profileService.createUnlinkedProfile({
        clanId,
        branchId: branchA,
        fullName: 'Người phối ngẫu cần ẩn',
        gender: Gender.FEMALE,
        generation: 4,
      });
      const spouseRel = await relationshipService.createRelationship(clanHead, {
        type: RelationType.SPOUSE,
        fromId: profileA.id,
        toId: spouseMasked.id,
        startDate: '2016-01-01',
      });
      await harness.prisma.$transaction((tx: any) =>
        relationshipService.applyRecordDivorceInTx(tx, {
          clanId,
          relationshipId: spouseRel.id,
          actorId: clanHead.id,
          endDate: new Date('2021-07-15T00:00:00.000Z'),
        }),
      );

      const restoreReq = await service.createRequest(memberA, {
        type: ProfileRequestType.ADD_RELATIVE,
        subjectId: profileA.id,
        proposed: {
          operation: 'RESTORE_MARRIAGE',
          relationshipId: spouseRel.id,
        },
        reason: 'Đề nghị khôi phục hôn nhân',
      });

      // Trước khi xóa mềm: lịch sử giữ nguyên endReason/endDate
      const beforeMask = await service.getRequestById(clanHead, restoreReq.id);
      expect(
        (beforeMask.before as { relationship: Record<string, unknown> }).relationship,
      ).toMatchObject({
        endReason: RelationshipEndReason.DIVORCED,
        endDate: '2021-07-15T00:00:00.000Z',
      });

      // Sau khi một đầu chuyển sang REMOVED: listRequests & getRequestById đều che về null
      const storedSpouse = store.profiles.find((p) => p.id === spouseMasked.id)!;
      storedSpouse.status = MemberStatus.REMOVED;

      const detailAfterMask = await service.getRequestById(clanHead, restoreReq.id);
      expect(
        (detailAfterMask.before as { relationship: Record<string, unknown> }).relationship,
      ).toMatchObject({
        endReason: null,
        endDate: null,
      });

      const listAfterMask = await service.listRequests(clanHead, {
        type: ProfileRequestType.ADD_RELATIVE,
      });
      const listed = listAfterMask.items.find((r) => r.id === restoreReq.id)!;
      expect(
        (listed.before as { relationship: Record<string, unknown> }).relationship,
      ).toMatchObject({
        endReason: null,
        endDate: null,
      });
    });
  });
});
