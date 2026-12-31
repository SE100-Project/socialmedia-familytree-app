import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import {
  AccountStatus,
  ApprovalDecision,
  Branch,
  Clan,
  Gender,
  MemberProfile,
  MemberStatus,
  ProfileRequestType,
  ProfileUpdateRequest,
  Relationship,
  RelationType,
  RequestMessage,
  RequestStatus,
  RoleAssignment,
  RoleType,
} from '@prisma/client';
import { AuditModule } from '../audit/audit.module';
import { AuthUser } from '../auth/auth.guard';
import { ConversationSyncService } from '../messaging/conversation-sync.service';
import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';
import { CreateBranchDto, CreateClanDto, ListProfilesQueryDto, UpdateBranchDto } from './dto';
import {
  BranchesController,
  ClansController,
  ProfilesController,
  RelationshipsController,
} from './genealogy.controller';
import { GenealogyModule } from './genealogy.module';
import { ProfileUpdateRequestsController } from './profile-update-request.controller';
import {
  ApproveProfileUpdateRequestDto,
  CreateProfileUpdateRequestDto,
} from './profile-update-request.dto';
import { ProfileService } from './profile.service';
import { TREE_ANCESTOR_CHECKER, TreeAncestorChecker } from './tree-ancestor.port';

interface VerticalSliceStore {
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
    createdAt: Date;
  }>;
  accountStatuses: Map<string, AccountStatus>;
}

function createVerticalSliceDb() {
  let tick = 1_750_000_000_000;
  const nextDate = () => new Date((tick += 1000));

  const store: VerticalSliceStore = {
    clans: [],
    branches: [],
    profiles: [],
    links: [],
    roles: [],
    relationships: [],
    updateRequests: [],
    decisions: [],
    messages: [],
    auditLogs: [],
    accountStatuses: new Map<string, AccountStatus>(),
  };

  const prisma: any = {
    $connect: jest.fn(),
    $disconnect: jest.fn(),
    clan: {
      count: jest.fn(async () => store.clans.length),
      create: jest.fn(async ({ data }: any) => {
        const row: Clan = {
          id: randomUUID(),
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
      findMany: jest.fn(async ({ where, take }: any) => {
        let rows = store.branches.filter((b) => {
          if (where?.clanId && b.clanId !== where.clanId) return false;
          if (where?.name?.contains) {
            if (!b.name.toLowerCase().includes(String(where.name.contains).toLowerCase())) {
              return false;
            }
          }
          return true;
        });
        if (take) rows = rows.slice(0, take);
        return rows.map((b) => ({ ...b }));
      }),
      create: jest.fn(async ({ data }: any) => {
        const row: Branch = {
          id: randomUUID(),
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
      findFirst: jest.fn(
        async ({ where }: any) =>
          store.profiles.find((p) => p.id === where.id && p.clanId === where.clanId) ?? null,
      ),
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
      findUniqueOrThrow: jest.fn(async ({ where }: any) => {
        const match = store.profiles.find((p) => p.id === where.id);
        if (!match) throw new Error('Profile not found');
        return { ...match };
      }),
      findMany: jest.fn(async ({ where, take }: any) => {
        let rows = store.profiles.filter((p) => {
          if (where?.id?.in && !where.id.in.includes(p.id)) return false;
          if (where?.id?.not && p.id === where.id.not) return false;
          if (where?.clanId && p.clanId !== where.clanId) return false;
          if (where?.branchId !== undefined && p.branchId !== where.branchId) return false;
          if (where?.generation?.not === null) {
            if (p.generation === null) return false;
          } else if (where?.generation !== undefined && p.generation !== where.generation) {
            return false;
          }
          if (where?.status !== undefined) {
            if (
              typeof where.status === 'object' &&
              where.status !== null &&
              'not' in where.status
            ) {
              if (p.status === where.status.not) return false;
            } else if (p.status !== where.status) {
              return false;
            }
          }
          if (where?.birthDate instanceof Date) {
            if (
              !p.birthDate ||
              p.birthDate.toISOString().slice(0, 10) !== where.birthDate.toISOString().slice(0, 10)
            ) {
              return false;
            }
          }
          if (where?.id?.notIn && where.id.notIn.includes(p.id)) {
            return false;
          }
          if (where?.accountId === null && p.accountId !== null) {
            return false;
          }
          if (where?.accountProfileLink === null && store.links.some((l) => l.profileId === p.id)) {
            return false;
          }
          if (where?.accountId?.in && (!p.accountId || !where.accountId.in.includes(p.accountId))) {
            return false;
          }
          if (where?.fullName?.equals) {
            if (p.fullName.toLowerCase() !== String(where.fullName.equals).toLowerCase()) {
              return false;
            }
          }
          if (where?.fullName?.contains) {
            if (!p.fullName.toLowerCase().includes(String(where.fullName.contains).toLowerCase())) {
              return false;
            }
          }
          return true;
        });
        if (take) rows = rows.slice(0, take);
        return rows.map((p) => ({ ...p }));
      }),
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
          const updatedAtMatches =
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
            updatedAtMatches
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
    privacySetting: {
      findUnique: jest.fn(async () => null),
      findMany: jest.fn(async () => []),
    },
    account: {
      findMany: jest.fn(async ({ where }: any) => {
        const ids: string[] = where?.id?.in ?? [];
        return ids
          .filter((id) => {
            const current = store.accountStatuses.get(id) ?? AccountStatus.ACTIVE;
            return !where?.status || current === where.status;
          })
          .map((id) => ({ id, email: null }));
      }),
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
        const row = { id: randomUUID(), ...data, linkedAt: nextDate() };
        store.links.push(row);
        return { ...row };
      }),
    },
    roleAssignment: {
      create: jest.fn(async ({ data }: any) => {
        const row: RoleAssignment = {
          id: randomUUID(),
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
            const activeMatches = where.OR
              ? r.validTo === null || r.validTo > new Date()
              : where.validTo === null
                ? r.validTo === null
                : true;
            return (
              r.clanId === where.clanId &&
              branchMatches &&
              r.type === where.type &&
              r.accountId === where.accountId &&
              activeMatches
            );
          }) ?? null
        );
      }),
      findMany: jest.fn(async ({ where }: any) =>
        store.roles.filter((r) => {
          if (where.clanId && r.clanId !== where.clanId) return false;
          if (where.accountId && r.accountId !== where.accountId) return false;
          if (where.branchId !== undefined) {
            if (typeof where.branchId === 'object' && where.branchId?.in) {
              if (!r.branchId || !where.branchId.in.includes(r.branchId)) return false;
            } else if (r.branchId !== where.branchId) {
              return false;
            }
          }
          if (where.type) {
            if (typeof where.type === 'object' && 'not' in where.type) {
              if (r.type === where.type.not) return false;
            } else if (r.type !== where.type) {
              return false;
            }
          }
          if (where.validTo === null && r.validTo !== null) return false;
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
            (where.branchId === undefined || r.branchId === where.branchId) &&
            typeMatches &&
            (!where.accountId ||
              (typeof where.accountId === 'string'
                ? r.accountId === where.accountId
                : !where.accountId.not || r.accountId !== where.accountId.not)) &&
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
              return where.OR.some((c: any) => rel.fromId === c.fromId && rel.toId === c.toId);
            }
            return rel.fromId === where.fromId && rel.toId === where.toId;
          }) ?? null
        );
      }),
      findMany: jest.fn(async ({ where }: any) =>
        store.relationships.filter((rel) => {
          const from = store.profiles.find((p) => p.id === rel.fromId);
          const to = store.profiles.find((p) => p.id === rel.toId);
          if (where?.active !== undefined && rel.active !== where.active) return false;
          if (where?.from?.clanId && from?.clanId !== where.from.clanId) return false;
          if (where?.to?.clanId && to?.clanId !== where.to.clanId) return false;
          if (where?.OR) {
            return where.OR.some((c: any) => {
              if (c.type && rel.type !== c.type) return false;
              if (c.fromId?.in) return c.fromId.in.includes(rel.fromId) && to?.generation == null;
              if (c.toId?.in) return c.toId.in.includes(rel.toId) && from?.generation == null;
              return rel.fromId === c.fromId || rel.toId === c.toId;
            });
          }
          return true;
        }),
      ),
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
            (where.active === undefined || rel.active === where.active)
          ) {
            store.relationships[i] = { ...rel, ...data };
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
        return {
          ...row,
          ...(include?.decision ? { decision: null } : {}),
          ...(include?.messages ? { messages: [] } : {}),
        };
      }),
      findUnique: jest.fn(async ({ where, include }: any) => {
        const row = store.updateRequests.find((r) => r.id === where.id);
        if (!row) return null;
        return {
          ...row,
          ...(include?.decision
            ? { decision: store.decisions.find((d) => d.profileUpdateRequestId === row.id) ?? null }
            : {}),
          ...(include?.messages
            ? { messages: store.messages.filter((m) => m.requestId === row.id) }
            : {}),
        };
      }),
      findUniqueOrThrow: jest.fn(async ({ where }: any) => {
        const row = store.updateRequests.find((r) => r.id === where.id);
        if (!row) throw new Error('ProfileUpdateRequest not found');
        return { ...row };
      }),
      findFirst: jest.fn(async ({ where }: any) => {
        return (
          store.updateRequests.find((r) => {
            if (where.clanId && r.clanId !== where.clanId) return false;
            if (where.subjectId && r.subjectId !== where.subjectId) return false;
            if (where.status && r.status !== where.status) return false;
            if (where.type?.in && !where.type.in.includes(r.type)) return false;
            return true;
          }) ?? null
        );
      }),
      findMany: jest.fn(async ({ where }: any) =>
        store.updateRequests.filter((r) => {
          if (where?.clanId && r.clanId !== where.clanId) return false;
          if (where?.status && r.status !== where.status) return false;
          if (where?.type?.in && !where.type.in.includes(r.type)) return false;
          if (typeof where?.type === 'string' && r.type !== where.type) return false;
          return true;
        }),
      ),
      updateMany: jest.fn(async ({ where, data }: any) => {
        let count = 0;
        for (let i = 0; i < store.updateRequests.length; i++) {
          const r = store.updateRequests[i];
          if (
            (!where.id || r.id === where.id) &&
            (!where.status || r.status === where.status) &&
            (where.branchId === undefined || r.branchId === where.branchId)
          ) {
            store.updateRequests[i] = { ...r, ...data };
            count++;
          }
        }
        return { count };
      }),
    },
    approvalDecision: {
      create: jest.fn(async ({ data }: any) => {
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
    notification: {
      createMany: jest.fn(async ({ data }: any) => ({
        count: Array.isArray(data) ? data.length : 0,
      })),
    },
    // Câu raw duy nhất của lát cắt này: các hồ sơ nối được tới gốc cây
    $queryRaw: jest.fn(async (sql: any) => {
      const rootId = sql.values.find((value: any) => store.profiles.some((p) => p.id === value));
      const connected = new Set<string>([rootId]);
      for (const id of connected) {
        for (const rel of store.relationships.filter((r) => r.active)) {
          if (rel.fromId === id) connected.add(rel.toId);
          if (rel.toId === id) connected.add(rel.fromId);
        }
      }
      return Array.from(connected, (id) => ({ id }));
    }),
    $executeRaw: jest.fn(async () => 1),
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
          createdAt: nextDate(),
        };
        store.auditLogs.push(row);
        return { ...row };
      }),
    },
    $transaction: jest.fn(async (cb: (tx: any) => Promise<any>) => {
      const snapshot: VerticalSliceStore = {
        clans: store.clans.map((x) => ({ ...x })),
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
      };
      try {
        return await cb(prisma);
      } catch (err) {
        Object.assign(store, snapshot);
        throw err;
      }
    }),
  };

  const ancestorChecker: TreeAncestorChecker = {
    async isAncestor(ancestorId: string, descendantId: string): Promise<boolean> {
      const parentsOf = new Map<string, string[]>();
      for (const rel of store.relationships) {
        if (rel.type !== RelationType.PARENT_CHILD || !rel.active) continue;
        const parents = parentsOf.get(rel.toId) ?? [];
        parents.push(rel.fromId);
        parentsOf.set(rel.toId, parents);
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

  return { prisma, store, ancestorChecker };
}

describe('B2-06 Vertical Slice: Khởi tạo dòng họ → Chi → Yêu cầu cập nhật & Duyệt (UC-12/13) → Dữ liệu cây & B2-05', () => {
  let moduleRef: TestingModule;
  let clansController: ClansController;
  let branchesController: BranchesController;
  let profilesController: ProfilesController;
  let relationshipsController: RelationshipsController;
  let updateRequestsController: ProfileUpdateRequestsController;
  let profileService: ProfileService;
  let db: ReturnType<typeof createVerticalSliceDb>;

  const pipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  });

  async function submitAndApprove(
    requester: AuthUser,
    approver: AuthUser,
    payload: Record<string, unknown>,
  ) {
    const createDto = await pipe.transform(payload, {
      type: 'body',
      metatype: CreateProfileUpdateRequestDto,
    });
    const created = await updateRequestsController.createRequest(requester, createDto);
    const approveDto = await pipe.transform(
      { reason: 'Phê duyệt lát cắt dọc' },
      { type: 'body', metatype: ApproveProfileUpdateRequestDto },
    );
    return updateRequestsController.approveRequest(approver, created.id, approveDto);
  }

  beforeEach(async () => {
    process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || 'vertical-slice-test-secret';
    db = createVerticalSliceDb();

    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        PrismaModule,
        AuditModule,
        GenealogyModule,
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(db.prisma)
      .overrideProvider(TREE_ANCESTOR_CHECKER)
      .useValue(db.ancestorChecker)
      .overrideProvider(ConversationSyncService)
      .useValue({
        registerGateway: jest.fn(),
        ensureClanRoom: jest.fn().mockResolvedValue(undefined),
        ensureBranchRoom: jest.fn().mockResolvedValue(undefined),
        syncAccountAutoRooms: jest.fn().mockResolvedValue(undefined),
        removeAccountFromAutoRooms: jest.fn().mockResolvedValue(undefined),
      })
      .compile();

    clansController = moduleRef.get(ClansController);
    branchesController = moduleRef.get(BranchesController);
    profilesController = moduleRef.get(ProfilesController);
    relationshipsController = moduleRef.get(RelationshipsController);
    updateRequestsController = moduleRef.get(ProfileUpdateRequestsController);
    profileService = moduleRef.get(ProfileService);
  });

  afterEach(async () => {
    await moduleRef.close();
  });

  it('chạy trọn vẹn lát cắt dọc UC-07 → UC-08 → UC-10 → dữ liệu cây (UC-16) + B2-05 createUnlinkedProfile + AuditLog', async () => {
    // 1. UC-07: Pre-check init-status (Fig. 13) then initialize clan via ValidationPipe + ClansController
    const founderAccount: AuthUser = {
      id: randomUUID(),
      profileId: null,
      clanId: null,
      profileLinks: [],
      roles: [],
    };

    const statusBeforeInit = await clansController.getInitStatus(founderAccount);
    expect(statusBeforeInit).toEqual({
      initialized: false,
      canInitialize: true,
      requiresSetupCode: false,
      reason: null,
    });

    const createClanDto = await pipe.transform(
      {
        name: '  Dòng họ Đặng Tộc  ',
        clanCode: 'CLAN-DANG-01',
        ancestor: {
          fullName: 'Đặng Thủy Tổ',
          gender: Gender.MALE,
          status: MemberStatus.DECEASED,
          birthDate: '1900-01-01',
          deathDate: '1975-06-15',
        },
        creator: {
          fullName: 'Đặng Đăng Khoa',
          gender: Gender.MALE,
          generation: 3,
        },
      },
      { type: 'body', metatype: CreateClanDto },
    );

    const initialized = await clansController.createClan(founderAccount, createClanDto);
    expect(initialized.clan.name).toBe('Dòng họ Đặng Tộc');
    expect(initialized.clan.clanCode).toBe('CLAN-DANG-01');
    expect(initialized.role).toBe(RoleType.CLAN_HEAD);

    const clanHead: AuthUser = {
      id: founderAccount.id,
      profileId: initialized.creatorProfile.id,
      clanId: initialized.clan.id,
      profileLinks: [{ clanId: initialized.clan.id, profileId: initialized.creatorProfile.id }],
      roles: [{ type: RoleType.CLAN_HEAD, clanId: initialized.clan.id, branchId: null }],
    };

    const currentClan = await clansController.getCurrentClan(clanHead);
    expect(currentClan.id).toBe(initialized.clan.id);

    // 2. UC-08: Tạo Chi Trưởng và Chi Thứ (không Trưởng chi), bổ nhiệm Trưởng chi cho Chi Trưởng
    const chiTruong = await branchesController.createBranch(
      clanHead,
      await pipe.transform({ name: '  Chi Trưởng  ' }, { type: 'body', metatype: CreateBranchDto }),
    );
    const chiThu = await branchesController.createBranch(
      clanHead,
      await pipe.transform({ name: 'Chi Thứ' }, { type: 'body', metatype: CreateBranchDto }),
    );
    expect(chiTruong.name).toBe('Chi Trưởng');
    expect(chiThu.branchHead).toBeNull();

    // Tạo hồ sơ đời 2 (cha), đời 3 (Trưởng chi 1) qua luồng duyệt UC-12/13 (B2-07 / BR-01)
    const memberSubmitter: AuthUser = {
      id: randomUUID(),
      profileId: initialized.creatorProfile.id,
      clanId: initialized.clan.id,
      profileLinks: [{ clanId: initialized.clan.id, profileId: initialized.creatorProfile.id }],
      roles: [],
    };

    const gen2Father = (
      await submitAndApprove(memberSubmitter, clanHead, {
        type: ProfileRequestType.ADD_RELATIVE,
        proposed: {
          operation: 'CREATE_PROFILE',
          profile: {
            branchId: chiTruong.id,
            fullName: 'Đặng Đời Hai',
            gender: Gender.MALE,
            generation: 2,
          },
        },
        reason: 'Thêm hồ sơ cha đời 2 vào Chi Trưởng',
      })
    ).applied.profile!;

    const branchHeadProfile = (
      await submitAndApprove(memberSubmitter, clanHead, {
        type: ProfileRequestType.ADD_RELATIVE,
        proposed: {
          operation: 'CREATE_PROFILE',
          profile: {
            branchId: chiTruong.id,
            fullName: 'Đặng Trưởng Chi',
            gender: Gender.MALE,
            generation: 3,
          },
        },
        reason: 'Thêm hồ sơ Trưởng chi đời 3 vào Chi Trưởng',
      })
    ).applied.profile!;

    // Liên kết tài khoản cho hồ sơ Trưởng chi (giống luồng sau UC-05)
    const branchHeadAccountId = randomUUID();
    db.store.profiles.find((p) => p.id === branchHeadProfile.id)!.accountId = branchHeadAccountId;
    db.store.links.push({
      id: randomUUID(),
      accountId: branchHeadAccountId,
      clanId: initialized.clan.id,
      profileId: branchHeadProfile.id,
      linkedAt: new Date(),
    });

    const assignedBranch = await branchesController.updateBranch(
      clanHead,
      chiTruong.id,
      await pipe.transform(
        { branchHeadProfileId: branchHeadProfile.id },
        { type: 'body', metatype: UpdateBranchDto },
      ),
    );
    expect(assignedBranch.branchHead?.profileId).toBe(branchHeadProfile.id);

    const branchHeadUser: AuthUser = {
      id: branchHeadAccountId,
      profileId: branchHeadProfile.id,
      clanId: initialized.clan.id,
      profileLinks: [{ clanId: initialized.clan.id, profileId: branchHeadProfile.id }],
      roles: [{ type: RoleType.BRANCH_HEAD, clanId: initialized.clan.id, branchId: chiTruong.id }],
    };

    // Trưởng chi không được sửa Chi Thứ -> 403
    await expect(
      branchesController.updateBranch(
        branchHeadUser,
        chiThu.id,
        await pipe.transform(
          { name: 'Đổi trái phép' },
          { type: 'body', metatype: UpdateBranchDto },
        ),
      ),
    ).rejects.toThrow(ForbiddenException);

    // 3. UC-10/12/13 Profiles: Thành viên đề nghị tạo cháu đời 4 (để trống generation), Trưởng chi duyệt;
    // sửa với optimistic lock + kiểm xung đột 409
    const gen4Child = (
      await submitAndApprove(memberSubmitter, branchHeadUser, {
        type: ProfileRequestType.ADD_RELATIVE,
        proposed: {
          operation: 'CREATE_PROFILE',
          profile: {
            branchId: chiTruong.id,
            fullName: 'Đặng Đời Bốn',
            gender: Gender.FEMALE,
          },
        },
        reason: 'Thêm hồ sơ cháu đời 4 thuộc Chi Trưởng',
      })
    ).applied.profile!;

    const staleUpdatedAt = gen4Child.updatedAt.toISOString();
    const updatedChild = (
      await submitAndApprove(memberSubmitter, branchHeadUser, {
        type: ProfileRequestType.EDIT_PROFILE,
        subjectId: gen4Child.id,
        proposed: {
          expectedUpdatedAt: staleUpdatedAt,
          bio: 'Cháu đời thứ 4 thuộc Chi Trưởng',
        },
        reason: 'Cập nhật tiểu sử cháu đời 4',
      })
    ).applied.profile!;
    expect(updatedChild.bio).toBe('Cháu đời thứ 4 thuộc Chi Trưởng');

    await expect(
      updateRequestsController.createRequest(
        memberSubmitter,
        await pipe.transform(
          {
            type: ProfileRequestType.EDIT_PROFILE,
            subjectId: gen4Child.id,
            proposed: { expectedUpdatedAt: staleUpdatedAt, fullName: 'Ghi đè cũ' },
            reason: 'Thử gửi với phiên bản cũ',
          },
          { type: 'body', metatype: CreateProfileUpdateRequestDto },
        ),
      ),
    ).rejects.toThrow(ConflictException);

    // 4. UC-10/12/13 Relationships: Nối 4 đời (Đời 1 -> Đời 2 -> Đời 3 -> Đời 4) qua luồng duyệt + chặn vòng 4 đời
    await submitAndApprove(memberSubmitter, clanHead, {
      type: ProfileRequestType.ADD_CHILD,
      subjectId: initialized.ancestorProfile.id,
      proposed: { targetProfileId: gen2Father.id },
      reason: 'Nối cụ tổ đời 1 -> cha đời 2',
    });
    await submitAndApprove(memberSubmitter, branchHeadUser, {
      type: ProfileRequestType.ADD_CHILD,
      subjectId: gen2Father.id,
      proposed: { targetProfileId: branchHeadProfile.id },
      reason: 'Nối cha đời 2 -> Trưởng chi đời 3',
    });
    await submitAndApprove(memberSubmitter, branchHeadUser, {
      type: ProfileRequestType.ADD_CHILD,
      subjectId: branchHeadProfile.id,
      proposed: { targetProfileId: gen4Child.id },
      reason: 'Nối Trưởng chi đời 3 -> cháu đời 4',
    });

    // Cháu đời 4 đã được tự động suy luận generation = 4
    const reloadedGen4 = await profilesController.getProfile(clanHead, gen4Child.id);
    expect(reloadedGen4.generation).toBe(4);

    // Thử đề nghị nối vòng 4 đời (Đời 4 -> Đời 1) -> bị chặn 400 ngay khi gửi yêu cầu
    await expect(
      updateRequestsController.createRequest(
        memberSubmitter,
        await pipe.transform(
          {
            type: ProfileRequestType.ADD_CHILD,
            subjectId: gen4Child.id,
            proposed: { targetProfileId: initialized.ancestorProfile.id },
            reason: 'Thử nối vòng ngược về cụ tổ',
          },
          { type: 'body', metatype: CreateProfileUpdateRequestDto },
        ),
      ),
    ).rejects.toThrow(BadRequestException);

    // 5. B2-05: BE-1 (JoinService) gọi createUnlinkedProfile trong transaction ngoài để tạo hồ sơ chưa có chủ
    const bridgeProfile = await db.prisma.$transaction(async (tx: any) =>
      profileService.createUnlinkedProfile(
        {
          clanId: initialized.clan.id,
          branchId: chiThu.id,
          fullName: 'Đặng Hồ Sơ Gia Nhập',
          gender: Gender.MALE,
          generation: 3,
        },
        tx,
      ),
    );
    expect(bridgeProfile.accountId).toBeNull();
    expect(bridgeProfile.branchId).toBe(chiThu.id);

    // 6. Xóa mềm 1 thành viên qua luồng duyệt (BR-13): giữ nút & quan hệ để cây hiển thị Khuyết danh
    const removedGen4 = (
      await submitAndApprove(memberSubmitter, branchHeadUser, {
        type: ProfileRequestType.REMOVE_PROFILE,
        subjectId: gen4Child.id,
        proposed: { expectedUpdatedAt: reloadedGen4.updatedAt.toISOString() },
        reason: 'Đề nghị xóa mềm hồ sơ cháu đời 4',
      })
    ).applied.profile!;
    expect(removedGen4.status).toBe(MemberStatus.REMOVED);

    // Kiểm tra lát cắt dữ liệu cây (nodes + edges) sẵn sàng cho UC-16
    const allProfiles = await profilesController.listProfiles(clanHead, { limit: 50 });
    const allEdges = await relationshipsController.listRelationships(clanHead, {});
    expect(allProfiles.items).toHaveLength(6);
    expect(
      allProfiles.items.some((p) => p.id === gen4Child.id && p.status === MemberStatus.REMOVED),
    ).toBe(true);
    expect(allEdges).toHaveLength(3);

    // 7. AuditService (FR-46) đã ghi đầy đủ nhật ký trong suốt lát cắt dọc
    const auditActions = db.store.auditLogs.map((a) => `${a.action}:${a.entityType}`);
    expect(auditActions).toEqual(
      expect.arrayContaining([
        'INIT_CLAN:CLAN',
        'CREATE_BRANCH:BRANCH',
        'UPDATE_BRANCH:BRANCH',
        'CREATE_PROFILE_UPDATE_REQUEST:PROFILE_UPDATE_REQUEST',
        'APPROVE_PROFILE_UPDATE_REQUEST:PROFILE_UPDATE_REQUEST',
        'CREATE_PROFILE:MEMBER_PROFILE',
        'UPDATE_PROFILE:MEMBER_PROFILE',
        'SOFT_DELETE_PROFILE:MEMBER_PROFILE',
        'CREATE_RELATIONSHIP:RELATIONSHIP',
      ]),
    );
  });

  it('kiểm chứng hợp đồng Sprint 2: PR #13 (B1-08/B2-05 unlinkedOnly + liên kết ADR-0002), PR #14 (init-status), và kết thúc quan hệ mềm', async () => {
    // 1. PR #14 OnboardingPage: init-status -> createClan -> init-status chuyển initialized = true
    const founderAccount: AuthUser = {
      id: randomUUID(),
      profileId: null,
      clanId: null,
      profileLinks: [],
      roles: [],
    };
    const techSupport: AuthUser = {
      id: randomUUID(),
      profileId: null,
      clanId: null,
      profileLinks: [],
      roles: [{ type: RoleType.TECH_SUPPORT, clanId: randomUUID(), branchId: null }],
    };

    expect(await clansController.getInitStatus(techSupport)).toMatchObject({
      initialized: false,
      canInitialize: false,
    });

    const initDto = await pipe.transform(
      {
        name: 'Dòng họ Nguyễn',
        clanCode: 'CLAN-NGUYEN-S2',
        ancestor: {
          fullName: 'Nguyễn Thủy Tổ',
          gender: Gender.MALE,
          status: MemberStatus.DECEASED,
        },
        creator: {
          fullName: 'Nguyễn Trưởng Họ',
          gender: Gender.MALE,
          generation: 3,
        },
      },
      { type: 'body', metatype: CreateClanDto },
    );
    const initResult = await clansController.createClan(founderAccount, initDto);

    const outsiderAccount: AuthUser = {
      id: randomUUID(),
      profileId: null,
      clanId: null,
      profileLinks: [],
      roles: [],
    };
    expect(await clansController.getInitStatus(outsiderAccount)).toMatchObject({
      initialized: true,
      canInitialize: false,
    });

    const clanHead: AuthUser = {
      id: founderAccount.id,
      profileId: initResult.creatorProfile.id,
      clanId: initResult.clan.id,
      profileLinks: [{ clanId: initResult.clan.id, profileId: initResult.creatorProfile.id }],
      roles: [{ type: RoleType.CLAN_HEAD, clanId: initResult.clan.id, branchId: null }],
    };

    const branch1 = await branchesController.createBranch(
      clanHead,
      await pipe.transform({ name: 'Chi Một' }, { type: 'body', metatype: CreateBranchDto }),
    );

    // 2. PR #13 JoinService (B1-08) gọi ProfileService.createUnlinkedProfile() trong transaction
    const unlinkedProfile = await db.prisma.$transaction(async (tx: any) =>
      profileService.createUnlinkedProfile(
        {
          clanId: initResult.clan.id,
          branchId: branch1.id,
          fullName: 'Nguyễn Thành Viên Mới',
          gender: Gender.FEMALE,
          generation: 4,
          status: MemberStatus.ALIVE,
        },
        tx,
      ),
    );

    // UI-08 Hộp duyệt lọc đúng hồ sơ chưa liên kết tài khoản (loại trừ Trưởng họ đã có tài khoản)
    const unlinkedQuery = await pipe.transform(
      { branchId: branch1.id, unlinkedOnly: 'true' },
      { type: 'query', metatype: ListProfilesQueryDto },
    );
    const candidatesBeforeLink = await profilesController.listProfiles(clanHead, unlinkedQuery);
    expect(candidatesBeforeLink.items.map((p) => p.id)).toEqual([unlinkedProfile.id]);

    // Mô phỏng bước liên kết ADR-0002 trong JoinService.approveJoinRequest
    const joinedAccountId = outsiderAccount.id;
    db.store.profiles.find((p) => p.id === unlinkedProfile.id)!.accountId = joinedAccountId;
    db.store.links.push({
      id: randomUUID(),
      accountId: joinedAccountId,
      clanId: initResult.clan.id,
      profileId: unlinkedProfile.id,
      linkedAt: new Date(),
    });

    const candidatesAfterLink = await profilesController.listProfiles(clanHead, unlinkedQuery);
    expect(candidatesAfterLink.items).toHaveLength(0);

    // 3. Tạo quan hệ vợ/chồng rồi kết thúc mềm qua luồng duyệt UC-12/13 -> biến mất khỏi danh sách hiệu lực & có AuditLog
    const joinedMember: AuthUser = {
      id: joinedAccountId,
      profileId: unlinkedProfile.id,
      clanId: initResult.clan.id,
      profileLinks: [{ clanId: initResult.clan.id, profileId: unlinkedProfile.id }],
      roles: [],
    };
    const spouseResult = await submitAndApprove(joinedMember, clanHead, {
      type: ProfileRequestType.ADD_SPOUSE,
      subjectId: unlinkedProfile.id,
      proposed: {
        profile: {
          branchId: branch1.id,
          fullName: 'Trần Rể Chi Một',
          gender: Gender.MALE,
          generation: 4,
        },
      },
      reason: 'Thêm hồ sơ chồng và quan hệ vợ/chồng',
    });
    const rel = spouseResult.applied.relationship!;

    const ended = (
      await submitAndApprove(joinedMember, clanHead, {
        type: ProfileRequestType.ADD_RELATIVE,
        proposed: {
          operation: 'DEACTIVATE_RELATIONSHIP',
          relationshipId: rel.id,
        },
        reason: 'Kết thúc quan hệ mềm qua duyệt',
      })
    ).applied.relationship!;
    expect(ended.active).toBe(false);
    expect(await relationshipsController.listRelationships(clanHead, {})).toHaveLength(0);
    expect(
      db.store.auditLogs.some(
        (a) => a.action === 'DEACTIVATE_RELATIONSHIP' && a.entityId === rel.id,
      ),
    ).toBe(true);

    // 4. Link-only Branch Head (accountId = null on profile, linked via AccountProfileLink) -> listBranches trả đúng tên & profileId
    const branch2 = await branchesController.createBranch(
      clanHead,
      await pipe.transform({ name: 'Chi Hai' }, { type: 'body', metatype: CreateBranchDto }),
    );
    const linkOnlyBhProfile = (
      await submitAndApprove(joinedMember, clanHead, {
        type: ProfileRequestType.ADD_RELATIVE,
        proposed: {
          operation: 'CREATE_PROFILE',
          profile: {
            branchId: branch2.id,
            fullName: 'Trưởng Chi Hai Link Only',
            gender: Gender.MALE,
            generation: 3,
          },
        },
        reason: 'Tạo hồ sơ Trưởng Chi Hai qua duyệt',
      })
    ).applied.profile!;
    const linkOnlyBhAccountId = randomUUID();
    db.store.accountStatuses.set(linkOnlyBhAccountId, AccountStatus.ACTIVE);
    db.store.links.push({
      id: randomUUID(),
      accountId: linkOnlyBhAccountId,
      clanId: initResult.clan.id,
      profileId: linkOnlyBhProfile.id,
      linkedAt: new Date(),
    });
    await branchesController.updateBranch(
      clanHead,
      branch2.id,
      await pipe.transform(
        { branchHeadProfileId: linkOnlyBhProfile.id },
        { type: 'body', metatype: UpdateBranchDto },
      ),
    );
    const listedBranches = await branchesController.listBranches(clanHead, { limit: 20 });
    const chiHaiView = listedBranches.items.find((b) => b.id === branch2.id);
    expect(chiHaiView?.branchHead).toEqual({
      accountId: linkOnlyBhAccountId,
      profileId: linkOnlyBhProfile.id,
      fullName: 'Trưởng Chi Hai Link Only',
    });

    // Đánh dấu link-only Trưởng Chi Hai là DECEASED qua luồng MARK_DECEASED -> thu hồi BRANCH_HEAD, khóa tài khoản & ghi LOCK_ACCOUNT:ACCOUNT
    const markedDeceased = (
      await submitAndApprove(joinedMember, clanHead, {
        type: ProfileRequestType.MARK_DECEASED,
        subjectId: linkOnlyBhProfile.id,
        proposed: {
          expectedUpdatedAt: linkOnlyBhProfile.updatedAt.toISOString(),
          deathDate: '2026-10-10',
        },
        reason: 'Ghi nhận qua đời Trưởng Chi Hai',
      })
    ).applied.profile!;
    expect(markedDeceased.status).toBe(MemberStatus.DECEASED);
    expect(db.store.accountStatuses.get(linkOnlyBhAccountId)).toBe(AccountStatus.LOCKED);
    expect(
      db.store.roles.find(
        (r) => r.accountId === linkOnlyBhAccountId && r.type === RoleType.BRANCH_HEAD,
      )?.validTo,
    ).toBeInstanceOf(Date);
    expect(
      db.store.auditLogs.some(
        (a) =>
          a.action === 'LOCK_ACCOUNT' &&
          a.entityType === 'ACCOUNT' &&
          a.entityId === linkOnlyBhAccountId,
      ),
    ).toBe(true);
  });
});
