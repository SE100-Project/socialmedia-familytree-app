import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  AccountStatus,
  CalendarType,
  Gender,
  MemberProfile,
  MemberStatus,
  RoleType,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  GENEALOGY_DEATH_DATE_UPDATED_EVENT,
  GenealogyDomainEventBus,
  MemberDeceasedEvent,
} from './death-record.events';
import {
  assertDateNotFutureVietnam,
  getTodayVietnamDateKey,
  parseStrictIsoDate,
} from './genealogy.helpers';
import { ProfileService } from './profile.service';

const CLAN_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_CLAN_ID = '99999999-9999-4999-8999-999999999999';
const BRANCH_1_ID = '22222222-2222-4222-8222-222222222221';
const BRANCH_2_ID = '22222222-2222-4222-8222-222222222222';

function makeUser(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    id: 'acc-1',
    profileId: 'prof-actor',
    clanId: CLAN_ID,
    profileLinks: [{ clanId: CLAN_ID, profileId: 'prof-actor' }],
    roles: [{ type: RoleType.CLAN_HEAD, clanId: CLAN_ID, branchId: null }],
    ...overrides,
  };
}

function makeStatefulPrismaMock() {
  const branches = new Map<string, { id: string; clanId: string; name: string }>([
    [BRANCH_1_ID, { id: BRANCH_1_ID, clanId: CLAN_ID, name: 'Chi Trưởng' }],
    [BRANCH_2_ID, { id: BRANCH_2_ID, clanId: CLAN_ID, name: 'Chi Thứ' }],
  ]);

  const profiles = new Map<string, MemberProfile>();
  const accountStatuses = new Map<string, AccountStatus>();
  const links: Array<{ id: string; accountId: string; clanId: string; profileId: string }> = [];
  const roleAssignments: Array<{
    id: string;
    accountId: string;
    type: RoleType;
    clanId: string;
    branchId: string | null;
    validFrom: Date;
    validTo: Date | null;
  }> = [];

  let seq = 1;
  let tick = 1_700_000_000_000;
  const nextTime = () => new Date((tick += 1000));

  const createTxClient = () => {
    const client: any = {
      branch: {
        findUnique: jest.fn(
          async ({ where }: { where: { id: string } }) => branches.get(where.id) ?? null,
        ),
      },
      memberProfile: {
        create: jest.fn(async ({ data }: { data: any }) => {
          const now = nextTime();
          const row: MemberProfile = {
            id: `prof-${seq++}`,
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
          profiles.set(row.id, row);
          return { ...row };
        }),
        findUnique: jest.fn(async ({ where }: { where: { id?: string; accountId?: string } }) => {
          if (where.id) {
            const p = profiles.get(where.id);
            return p ? { ...p } : null;
          }
          if (where.accountId) {
            for (const p of profiles.values()) {
              if (p.accountId === where.accountId) return { ...p };
            }
          }
          return null;
        }),
        findUniqueOrThrow: jest.fn(async ({ where }: { where: { id: string } }) => {
          const p = profiles.get(where.id);
          if (!p) throw new Error('Not found');
          return { ...p };
        }),
        findMany: jest.fn(async ({ where, take }: { where: any; take?: number }) => {
          let list = Array.from(profiles.values()).filter((p) => {
            if (where.clanId && p.clanId !== where.clanId) return false;
            if (where.id?.not && p.id === where.id.not) return false;
            if (where.id?.notIn && where.id.notIn.includes(p.id)) return false;
            if (where.branchId !== undefined && p.branchId !== where.branchId) return false;
            if (where.generation !== undefined && p.generation !== where.generation) return false;
            if (where.accountId === null && p.accountId !== null) return false;
            if (where.accountProfileLink === null && links.some((l) => l.profileId === p.id)) {
              return false;
            }
            if (where.birthDate instanceof Date) {
              if (
                !p.birthDate ||
                p.birthDate.toISOString().slice(0, 10) !==
                  where.birthDate.toISOString().slice(0, 10)
              ) {
                return false;
              }
            }
            if (where.status !== undefined) {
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
            if (where.fullName?.equals) {
              if (p.fullName.toLowerCase() !== String(where.fullName.equals).toLowerCase()) {
                return false;
              }
            }
            if (where.fullName?.contains) {
              if (
                !p.fullName.toLowerCase().includes(String(where.fullName.contains).toLowerCase())
              ) {
                return false;
              }
            }
            return true;
          });
          if (take) list = list.slice(0, take);
          return list.map((p) => ({ ...p }));
        }),
        updateMany: jest.fn(async ({ where, data }: { where: any; data: any }) => {
          const current = profiles.get(where.id);
          if (!current) return { count: 0 };
          if (where.clanId && current.clanId !== where.clanId) return { count: 0 };
          if (where.status !== undefined) {
            if (
              typeof where.status === 'object' &&
              where.status !== null &&
              'not' in where.status
            ) {
              if (current.status === where.status.not) return { count: 0 };
            } else if (current.status !== where.status) {
              return { count: 0 };
            }
          }
          if (where.version !== undefined && current.version !== where.version) {
            return { count: 0 };
          }
          if (
            where.updatedAt &&
            current.updatedAt.getTime() !== new Date(where.updatedAt).getTime()
          ) {
            return { count: 0 };
          }
          const nextVersion =
            data.version && typeof data.version === 'object' && 'increment' in data.version
              ? current.version + Number(data.version.increment)
              : (data.version ?? current.version);
          const updated: MemberProfile = {
            ...current,
            ...data,
            version: nextVersion,
            updatedAt: nextTime(),
          };
          profiles.set(where.id, updated);
          return { count: 1 };
        }),
        delete: jest.fn(),
        deleteMany: jest.fn(),
      },
      account: {
        updateMany: jest.fn(async ({ where, data }: { where: any; data: any }) => {
          const current = accountStatuses.get(where.id) ?? AccountStatus.ACTIVE;
          if (where.status && current !== where.status) {
            return { count: 0 };
          }
          if (data.status) {
            accountStatuses.set(where.id, data.status);
          }
          return { count: 1 };
        }),
      },
      accountProfileLink: {
        findFirst: jest.fn(async ({ where }: { where: any }) => {
          return (
            links.find(
              (l) =>
                (!where.profileId || l.profileId === where.profileId) &&
                (!where.clanId || l.clanId === where.clanId) &&
                (!where.accountId || l.accountId === where.accountId),
            ) ?? null
          );
        }),
      },
      relationship: {
        findMany: jest.fn(async () => []),
      },
      roleAssignment: {
        findFirst: jest.fn(async ({ where }: { where: any }) => {
          return (
            roleAssignments.find((r) => {
              if (where.clanId && r.clanId !== where.clanId) return false;
              if (where.accountId && r.accountId !== where.accountId) return false;
              if (where.type) {
                if (typeof where.type === 'object' && 'not' in where.type) {
                  if (r.type === where.type.not) return false;
                } else if (r.type !== where.type) {
                  return false;
                }
              }
              if (where.validTo === null && r.validTo !== null) return false;
              if (where.OR && !(r.validTo === null || r.validTo > new Date())) return false;
              return true;
            }) ?? null
          );
        }),
        findMany: jest.fn(async ({ where }: { where: any }) =>
          roleAssignments.filter((r) => {
            if (where.clanId && r.clanId !== where.clanId) return false;
            if (where.accountId && r.accountId !== where.accountId) return false;
            if (where.type) {
              if (typeof where.type === 'object' && 'not' in where.type) {
                if (r.type === where.type.not) return false;
              } else if (r.type !== where.type) {
                return false;
              }
            }
            if (where.OR && !(r.validTo === null || r.validTo > new Date())) return false;
            return true;
          }),
        ),
        updateMany: jest.fn(async ({ where, data }: { where: any; data: any }) => {
          let count = 0;
          for (const r of roleAssignments) {
            const typeMatches =
              !where.type ||
              (typeof where.type === 'object' && 'not' in where.type
                ? r.type !== where.type.not
                : r.type === where.type);
            const idMatches = !where.id?.in || where.id.in.includes(r.id);
            const activeMatches =
              (where.validTo === null ? r.validTo === null : true) &&
              (!where.OR || r.validTo === null || r.validTo > new Date());
            if (
              idMatches &&
              (!where.clanId || r.clanId === where.clanId) &&
              (!where.accountId || r.accountId === where.accountId) &&
              typeMatches &&
              (!where.branchId || r.branchId === where.branchId) &&
              activeMatches
            ) {
              Object.assign(r, data);
              count++;
            }
          }
          return { count };
        }),
      },
      $transaction: jest.fn(async (cb: (tx: any) => Promise<any>) => {
        // Snapshot map để mô phỏng rollback khi callback ném lỗi
        const backup = new Map(Array.from(profiles.entries()).map(([k, v]) => [k, { ...v }]));
        try {
          return await cb(client);
        } catch (err) {
          profiles.clear();
          for (const [k, v] of backup.entries()) {
            profiles.set(k, v);
          }
          throw err;
        }
      }),
    };
    return client;
  };

  const prisma = createTxClient();
  return { prisma, profiles, roleAssignments, accountStatuses, links };
}

describe('ProfileService (B2-03 & B2-05)', () => {
  let service: ProfileService;
  let prisma: ReturnType<typeof makeStatefulPrismaMock>['prisma'];
  let profiles: Map<string, MemberProfile>;
  let roleAssignments: ReturnType<typeof makeStatefulPrismaMock>['roleAssignments'];
  let accountStatuses: Map<string, AccountStatus>;
  let links: ReturnType<typeof makeStatefulPrismaMock>['links'];
  let auditMock: { log: jest.Mock };
  let domainEvents: GenealogyDomainEventBus;

  beforeEach(() => {
    const state = makeStatefulPrismaMock();
    prisma = state.prisma;
    profiles = state.profiles;
    roleAssignments = state.roleAssignments;
    accountStatuses = state.accountStatuses;
    links = state.links;
    auditMock = { log: jest.fn().mockResolvedValue(undefined) };
    domainEvents = new GenealogyDomainEventBus();

    service = new ProfileService(
      prisma as unknown as PrismaService,
      new PolicyService(),
      auditMock as unknown as AuditService,
      domainEvents,
    );
  });

  it('cho phép CLAN_HEAD tạo hồ sơ và ghi audit CREATE_PROFILE', async () => {
    const clanHead = makeUser();

    const created = await service.createProfile(clanHead, {
      branchId: BRANCH_1_ID,
      fullName: 'Nguyễn Minh Quân',
      gender: Gender.MALE,
      generation: 4,
      birthDate: '2000-01-10',
    });

    expect(created.clanId).toBe(CLAN_ID);
    expect(created.branchId).toBe(BRANCH_1_ID);
    expect(created.status).toBe(MemberStatus.ALIVE);
    expect(auditMock.log).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: clanHead.id,
        action: 'CREATE_PROFILE',
        entityType: 'MEMBER_PROFILE',
        entityId: created.id,
        before: null,
        after: expect.objectContaining({ fullName: 'Nguyễn Minh Quân' }),
      }),
    );
  });

  it('kiểm soát phạm vi chi: BRANCH_HEAD chỉ tạo/sửa được chi mình, không được đụng chi khác hay đổi sang chi khác', async () => {
    const clanHead = makeUser();
    const branch1Head = makeUser({
      id: 'acc-b1',
      roles: [{ type: RoleType.BRANCH_HEAD, clanId: CLAN_ID, branchId: BRANCH_1_ID }],
    });
    const plainMember = makeUser({
      id: 'acc-mem',
      roles: [],
    });

    // Thường dân bị từ chối
    await expect(
      service.createProfile(plainMember, {
        branchId: BRANCH_1_ID,
        fullName: 'Người A',
        gender: Gender.MALE,
      }),
    ).rejects.toThrow(ForbiddenException);

    // BRANCH_HEAD chi 1 tạo ở chi 2 -> 403
    await expect(
      service.createProfile(branch1Head, {
        branchId: BRANCH_2_ID,
        fullName: 'Người chi 2',
        gender: Gender.FEMALE,
      }),
    ).rejects.toThrow(ForbiddenException);

    // BRANCH_HEAD chi 1 tạo ở chi 1 -> OK
    const p1 = await service.createProfile(branch1Head, {
      branchId: BRANCH_1_ID,
      fullName: 'Người chi 1',
      gender: Gender.MALE,
    });
    expect(p1.branchId).toBe(BRANCH_1_ID);

    // Tạo hồ sơ thuộc chi 2 bởi CLAN_HEAD
    const p2 = await service.createProfile(clanHead, {
      branchId: BRANCH_2_ID,
      fullName: 'Người ở chi 2',
      gender: Gender.FEMALE,
    });

    // BRANCH_HEAD chi 1 sửa hồ sơ ở chi 2 -> 403
    await expect(
      service.updateProfile(branch1Head, p2.id, {
        expectedUpdatedAt: p2.updatedAt.toISOString(),
        fullName: 'Sửa trái phép',
      }),
    ).rejects.toThrow(ForbiddenException);

    // BRANCH_HEAD chi 1 cố tình chuyển hồ sơ chi 1 sang chi 2 -> 403
    await expect(
      service.updateProfile(branch1Head, p1.id, {
        expectedUpdatedAt: p1.updatedAt.toISOString(),
        branchId: BRANCH_2_ID,
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('khóa lạc quan: hai phiên cùng đọc một updatedAt, người lưu sau bị báo 409 Conflict và không ghi đè', async () => {
    const clanHead = makeUser();
    const initial = await service.createProfile(clanHead, {
      branchId: BRANCH_1_ID,
      fullName: 'Nguyễn Văn Ban Đầu',
      gender: Gender.MALE,
      generation: 3,
    });

    const staleTimestamp = initial.updatedAt.toISOString();

    // Người dùng A sửa trước thành công -> updatedAt tăng lên
    const updatedByA = await service.updateProfile(clanHead, initial.id, {
      expectedUpdatedAt: staleTimestamp,
      fullName: 'Nguyễn Văn Đã Sửa Bởi A',
    });
    expect(updatedByA.fullName).toBe('Nguyễn Văn Đã Sửa Bởi A');
    expect(updatedByA.updatedAt.getTime()).toBeGreaterThan(initial.updatedAt.getTime());

    auditMock.log.mockClear();

    // Người dùng B gửi lên với timestamp cũ -> 409 ConflictException
    await expect(
      service.updateProfile(clanHead, initial.id, {
        expectedUpdatedAt: staleTimestamp,
        fullName: 'Nguyễn Văn Ghi Đè B',
      }),
    ).rejects.toThrow(ConflictException);

    // Dữ liệu giữ nguyên bản của A và không ghi audit sai
    const stored = await service.getProfileById(clanHead, initial.id);
    expect(stored.fullName).toBe('Nguyễn Văn Đã Sửa Bởi A');
    expect(auditMock.log).not.toHaveBeenCalled();

    // Audit của A có đủ before và after
    const updatedByC = await service.updateProfile(clanHead, initial.id, {
      expectedUpdatedAt: stored.updatedAt.toISOString(),
      bio: 'Cập nhật tiểu sử mới',
    });
    expect(auditMock.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'UPDATE_PROFILE',
        entityId: initial.id,
        before: expect.objectContaining({ fullName: 'Nguyễn Văn Đã Sửa Bởi A', bio: null }),
        after: expect.objectContaining({ bio: 'Cập nhật tiểu sử mới' }),
      }),
    );
    expect(updatedByC.bio).toBe('Cập nhật tiểu sử mới');
  });

  it('xóa mềm chuyển status = REMOVED, giữ nguyên bản ghi trên cây và chặn xóa cứng hay sửa lại hồ sơ đã xóa', async () => {
    const clanHead = makeUser();
    const created = await service.createProfile(clanHead, {
      branchId: BRANCH_1_ID,
      fullName: 'Nguyễn Văn Cần Xóa Mềm',
      gender: Gender.MALE,
    });

    const removed = await service.softDeleteProfile(clanHead, created.id);
    expect(removed.status).toBe(MemberStatus.REMOVED);
    expect(profiles.has(created.id)).toBe(true);
    expect(prisma.memberProfile.delete).not.toHaveBeenCalled();
    expect(prisma.memberProfile.deleteMany).not.toHaveBeenCalled();

    expect(auditMock.log).toHaveBeenLastCalledWith(
      expect.objectContaining({
        action: 'SOFT_DELETE_PROFILE',
        entityId: created.id,
        before: expect.objectContaining({ status: MemberStatus.ALIVE }),
        after: expect.objectContaining({ status: MemberStatus.REMOVED }),
      }),
    );

    // Không cho sửa hồ sơ đã REMOVED
    await expect(
      service.updateProfile(clanHead, created.id, {
        expectedUpdatedAt: removed.updatedAt.toISOString(),
        fullName: 'Tên mới',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('chặn xóa mềm hồ sơ Trưởng họ đang đương nhiệm và không cho xem hồ sơ dòng họ khác', async () => {
    const clanHead = makeUser();
    const headProfile = await service.createProfile(clanHead, {
      branchId: BRANCH_1_ID,
      fullName: 'Trưởng họ Đương Nhiệm',
      gender: Gender.MALE,
    });
    const stored = profiles.get(headProfile.id)!;
    profiles.set(headProfile.id, { ...stored, accountId: clanHead.id });
    roleAssignments.push({
      id: 'role-1',
      accountId: clanHead.id,
      type: RoleType.CLAN_HEAD,
      clanId: CLAN_ID,
      branchId: null,
      validFrom: new Date(),
      validTo: null,
    });

    await expect(service.softDeleteProfile(clanHead, headProfile.id)).rejects.toThrow(
      BadRequestException,
    );

    const otherClanUser = makeUser({
      clanId: OTHER_CLAN_ID,
      profileLinks: [{ clanId: OTHER_CLAN_ID, profileId: 'prof-other' }],
      roles: [],
    });
    await expect(service.getProfileById(otherClanUser, headProfile.id)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('kiểm tra ngày sinh/ngày mất và mở createUnlinkedProfile dùng được trong transaction ngoài (B2-05)', async () => {
    const clanHead = makeUser();
    await expect(
      service.createProfile(clanHead, {
        branchId: BRANCH_1_ID,
        fullName: 'Sai ngày',
        gender: Gender.MALE,
        status: MemberStatus.DECEASED,
        birthDate: '1980-05-01',
        deathDate: '1970-01-01',
      }),
    ).rejects.toThrow(BadRequestException);

    // Cùng ngày dương lịch UTC (giờ khác nhau) vẫn hợp lệ theo @db.Date
    const sameDayDeceased = await service.createProfile(clanHead, {
      branchId: BRANCH_1_ID,
      fullName: 'Mất cùng ngày sinh',
      gender: Gender.MALE,
      status: MemberStatus.DECEASED,
      birthDate: '1980-05-01T15:00:00.000Z',
      deathDate: '1980-05-01T01:00:00.000Z',
    });
    expect(sameDayDeceased.status).toBe(MemberStatus.DECEASED);

    const unlinked = await service.createUnlinkedProfile({
      clanId: CLAN_ID,
      branchId: BRANCH_2_ID,
      fullName: 'Hồ sơ cầu nối chưa liên kết',
      gender: Gender.FEMALE,
      generation: 3,
    });
    expect(unlinked.accountId).toBeNull();
    expect(unlinked.branchId).toBe(BRANCH_2_ID);
  });

  it('kiểm tra quyền chi trước trạng thái REMOVED (403 trước 400), optimistic lock 409 khi xóa mềm và thu hồi vai trò BRANCH_HEAD', async () => {
    const clanHead = makeUser();
    const branch1Head = makeUser({
      id: 'acc-bh-1',
      profileId: 'prof-bh-1',
      roles: [{ type: RoleType.BRANCH_HEAD, clanId: CLAN_ID, branchId: BRANCH_1_ID }],
    });

    const removedChi2 = await service.createProfile(clanHead, {
      branchId: BRANCH_2_ID,
      fullName: 'Thành viên Chi 2 đã xóa',
      gender: Gender.MALE,
    });
    await service.softDeleteProfile(clanHead, removedChi2.id);

    // BRANCH_HEAD Chi 1 không được leak trạng thái REMOVED của hồ sơ Chi 2 -> luôn nhận 403
    await expect(
      service.updateProfile(branch1Head, removedChi2.id, {
        expectedUpdatedAt: removedChi2.updatedAt.toISOString(),
        fullName: 'Đổi tên',
      }),
    ).rejects.toThrow(ForbiddenException);
    await expect(service.softDeleteProfile(branch1Head, removedChi2.id)).rejects.toThrow(
      ForbiddenException,
    );

    const branch2HeadProfile = await service.createProfile(clanHead, {
      branchId: BRANCH_2_ID,
      fullName: 'Trưởng Chi 2',
      gender: Gender.MALE,
    });
    profiles.set(branch2HeadProfile.id, {
      ...profiles.get(branch2HeadProfile.id)!,
      accountId: 'acc-bh-2',
    });
    roleAssignments.push({
      id: 'role-bh-2',
      accountId: 'acc-bh-2',
      type: RoleType.BRANCH_HEAD,
      clanId: CLAN_ID,
      branchId: BRANCH_2_ID,
      validFrom: new Date(),
      validTo: null,
    });

    await expect(
      service.softDeleteProfile(clanHead, branch2HeadProfile.id, '2020-01-01T00:00:00.000Z'),
    ).rejects.toThrow(ConflictException);

    const deleted = await service.softDeleteProfile(
      clanHead,
      branch2HeadProfile.id,
      branch2HeadProfile.updatedAt.toISOString(),
    );
    expect(deleted.status).toBe(MemberStatus.REMOVED);
    const revokedRole = roleAssignments.find((r) => r.id === 'role-bh-2')!;
    expect(revokedRole.validTo).toBeInstanceOf(Date);
  });

  it('chặn bypass UC-14 (ALIVE <-> DECEASED) qua updateProfile, tự thu hồi BRANCH_HEAD khi chuyển chi và thực thi đầy đủ qua applyDeathRecordInTx', async () => {
    const clanHead = makeUser();
    const headProfile = await service.createProfile(clanHead, {
      branchId: BRANCH_1_ID,
      fullName: 'Trưởng họ Đương nhiệm',
      gender: Gender.MALE,
    });
    profiles.set(headProfile.id, {
      ...profiles.get(headProfile.id)!,
      accountId: clanHead.id,
    });
    roleAssignments.push({
      id: 'role-clan-head-active',
      accountId: clanHead.id,
      type: RoleType.CLAN_HEAD,
      clanId: CLAN_ID,
      branchId: null,
      validFrom: new Date(),
      validTo: null,
    });

    // Chặn đánh dấu Đã mất trực tiếp qua updateProfile (bắt buộc qua UC-14)
    await expect(
      service.updateProfile(clanHead, headProfile.id, {
        expectedUpdatedAt: headProfile.updatedAt.toISOString(),
        status: MemberStatus.DECEASED,
        deathDate: '2026-10-01',
      }),
    ).rejects.toThrow(BadRequestException);

    // Theo UC-14 / ADR-0004 (B2-12): applyDeathRecordInTx cho phép đánh dấu Đã mất Trưởng họ đương nhiệm,
    // khóa tài khoản và thu hồi vai trò CLAN_HEAD (chặn xóa mềm vẫn giữ nguyên).
    const headDeath = await prisma.$transaction((tx: any) =>
      service.applyDeathRecordInTx(tx, {
        clanId: CLAN_ID,
        profileId: headProfile.id,
        actorId: clanHead.id,
        deathDate: '2026-10-01',
        deathCalendar: CalendarType.SOLAR,
        expectedUpdatedAt: headProfile.updatedAt,
      }),
    );
    expect(headDeath.profile.status).toBe(MemberStatus.DECEASED);
    expect(headDeath.revokedRoleIds).toContain('role-clan-head-active');
    expect(roleAssignments.find((r) => r.id === 'role-clan-head-active')?.validTo).not.toBeNull();

    // Trưởng chi chuyển sang chi khác -> tự thu hồi quyền BRANCH_HEAD chi cũ
    const bhMoveProfile = await service.createProfile(clanHead, {
      branchId: BRANCH_2_ID,
      fullName: 'Trưởng Chi 2 Chuyển Chi',
      gender: Gender.MALE,
    });
    profiles.set(bhMoveProfile.id, {
      ...profiles.get(bhMoveProfile.id)!,
      accountId: 'acc-bh-move',
    });
    roleAssignments.push({
      id: 'role-bh-move',
      accountId: 'acc-bh-move',
      type: RoleType.BRANCH_HEAD,
      clanId: CLAN_ID,
      branchId: BRANCH_2_ID,
      validFrom: new Date(),
      validTo: null,
    });

    const moved = await service.updateProfile(clanHead, bhMoveProfile.id, {
      expectedUpdatedAt: bhMoveProfile.updatedAt.toISOString(),
      branchId: BRANCH_1_ID,
    });
    expect(moved.branchId).toBe(BRANCH_1_ID);
    expect(roleAssignments.find((r) => r.id === 'role-bh-move')!.validTo).toBeInstanceOf(Date);

    // Trưởng chi không thể bị đánh dấu Đã mất trực tiếp qua updateProfile
    const bhDeceasedProfile = await service.createProfile(clanHead, {
      branchId: BRANCH_1_ID,
      fullName: 'Trưởng Chi 1 Qua Đời',
      gender: Gender.MALE,
    });
    profiles.set(bhDeceasedProfile.id, {
      ...profiles.get(bhDeceasedProfile.id)!,
      accountId: 'acc-bh-dec',
    });
    roleAssignments.push({
      id: 'role-bh-dec',
      accountId: 'acc-bh-dec',
      type: RoleType.BRANCH_HEAD,
      clanId: CLAN_ID,
      branchId: BRANCH_1_ID,
      validFrom: new Date(),
      validTo: null,
    });

    accountStatuses.set('acc-bh-dec', AccountStatus.ACTIVE);
    await expect(
      service.updateProfile(clanHead, bhDeceasedProfile.id, {
        expectedUpdatedAt: bhDeceasedProfile.updatedAt.toISOString(),
        status: MemberStatus.DECEASED,
        deathDate: '2026-10-01',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(accountStatuses.get('acc-bh-dec')).toBe(AccountStatus.ACTIVE);

    // Ghi nhận qua đời qua applyDeathRecordInTx (UC-14) -> khóa TK + thu hồi vai trò
    const deathResult = await prisma.$transaction((tx: any) =>
      service.applyDeathRecordInTx(tx, {
        clanId: CLAN_ID,
        profileId: bhDeceasedProfile.id,
        actorId: clanHead.id,
        deathDate: '2026-10-01',
        deathCalendar: CalendarType.SOLAR,
        reason: 'Xác nhận gia đình',
        expectedUpdatedAt: bhDeceasedProfile.updatedAt,
      }),
    );
    expect(deathResult.profile.status).toBe(MemberStatus.DECEASED);
    expect(roleAssignments.find((r) => r.id === 'role-bh-dec')!.validTo).toBeInstanceOf(Date);
    expect(accountStatuses.get('acc-bh-dec')).toBe(AccountStatus.LOCKED);

    // Chặn chuyển ngược DECEASED -> ALIVE qua updateProfile
    await expect(
      service.updateProfile(clanHead, bhDeceasedProfile.id, {
        expectedUpdatedAt: deathResult.profile.updatedAt.toISOString(),
        status: MemberStatus.ALIVE,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('detects suspected duplicate profiles by fullName and prioritizes exact birthDate matches (UC-10 Fig. 15)', async () => {
    const clanHead = makeUser();
    const p1 = await service.createProfile(clanHead, {
      branchId: BRANCH_1_ID,
      fullName: 'Nguyễn Minh Tâm',
      gender: Gender.MALE,
      birthDate: '1985-04-12',
    });
    const p2 = await service.createProfile(clanHead, {
      branchId: BRANCH_2_ID,
      fullName: 'Nguyễn Minh Tâm',
      gender: Gender.MALE,
      birthDate: '1992-08-20',
    });
    const pRemoved = await service.createProfile(clanHead, {
      branchId: BRANCH_2_ID,
      fullName: 'Nguyễn Minh Tâm',
      gender: Gender.MALE,
      birthDate: '1992-08-20',
    });
    await service.softDeleteProfile(clanHead, pRemoved.id);

    const matches = await service.findPotentialDuplicates(clanHead, {
      fullName: 'nguyễn minh tâm',
      birthDate: '1992-08-20',
    });
    expect(matches.map((m) => m.id)).toEqual([p2.id, p1.id]);

    const excludingP2 = await service.findPotentialDuplicates(clanHead, {
      fullName: 'Nguyễn Minh Tâm',
      excludeProfileId: p2.id,
    });
    expect(excludingP2.map((m) => m.id)).toEqual([p1.id]);
  });

  it('filters unlinked active profiles for join approval linking (B2-05 / UC-05 / UI-08)', async () => {
    const clanHead = makeUser();
    const unlinkedAlive = await service.createProfile(clanHead, {
      branchId: BRANCH_1_ID,
      fullName: 'Nguyễn Chưa Liên Kết',
      gender: Gender.MALE,
      generation: 4,
    });
    const linkedAlive = await service.createProfile(clanHead, {
      branchId: BRANCH_1_ID,
      fullName: 'Nguyễn Đã Có Tài Khoản',
      gender: Gender.FEMALE,
      generation: 4,
    });
    profiles.set(linkedAlive.id, {
      ...profiles.get(linkedAlive.id)!,
      accountId: 'acc-already-linked',
    });
    const unlinkedRemoved = await service.createProfile(clanHead, {
      branchId: BRANCH_1_ID,
      fullName: 'Nguyễn Đã Xóa Mềm',
      gender: Gender.MALE,
      generation: 4,
    });
    await service.softDeleteProfile(clanHead, unlinkedRemoved.id);

    const res = await service.listProfiles(clanHead, {
      branchId: BRANCH_1_ID,
      unlinkedOnly: true,
    });
    expect(res.items.map((p) => p.id)).toEqual([unlinkedAlive.id]);
  });

  it('locks AccountProfileLink-only accounts, revokes BRANCH_HEAD and CLAN_HEAD on death, blocks soft-delete on CLAN_HEAD, writes UC-14 audit logs, and emits post-commit death_date_updated on direct deathDate edit', async () => {
    const clanHead = makeUser();

    // 1. Link-only CLAN_HEAD (accountId = null on MemberProfile, linked via AccountProfileLink)
    const linkOnlyClanHeadProfile = await service.createProfile(clanHead, {
      branchId: BRANCH_1_ID,
      fullName: 'Trưởng Họ Link Only',
      gender: Gender.MALE,
      generation: 2,
    });
    links.push({
      id: 'link-ch',
      accountId: 'acc-ch-link-only',
      clanId: CLAN_ID,
      profileId: linkOnlyClanHeadProfile.id,
    });
    roleAssignments.push({
      id: 'role-ch-link-only',
      accountId: 'acc-ch-link-only',
      type: RoleType.CLAN_HEAD,
      clanId: CLAN_ID,
      branchId: null,
      validFrom: new Date(),
      validTo: null,
    });

    // Xóa mềm Trưởng họ đương nhiệm vẫn bị chặn
    await expect(service.softDeleteProfile(clanHead, linkOnlyClanHeadProfile.id)).rejects.toThrow(
      BadRequestException,
    );

    // Ghi nhận qua đời cho Trưởng họ link-only (UC-14 / ADR-0004): khóa tài khoản & thu hồi CLAN_HEAD
    const chDeath = await prisma.$transaction((tx: any) =>
      service.applyDeathRecordInTx(tx, {
        clanId: CLAN_ID,
        profileId: linkOnlyClanHeadProfile.id,
        actorId: clanHead.id,
        deathDate: '2026-10-05',
        deathCalendar: CalendarType.SOLAR,
        expectedUpdatedAt: linkOnlyClanHeadProfile.updatedAt,
      }),
    );
    expect(chDeath.profile.status).toBe(MemberStatus.DECEASED);
    expect(chDeath.revokedRoleIds).toContain('role-ch-link-only');
    expect(roleAssignments.find((r) => r.id === 'role-ch-link-only')?.validTo).not.toBeNull();

    // 2. Link-only BRANCH_HEAD marked DECEASED via applyDeathRecordInTx -> locks account, revokes role, emits 3 audit logs
    const linkOnlyBhProfile = await service.createProfile(clanHead, {
      branchId: BRANCH_1_ID,
      fullName: 'Trưởng Chi Link Only',
      gender: Gender.MALE,
      generation: 3,
    });
    links.push({
      id: 'link-bh',
      accountId: 'acc-bh-link-only',
      clanId: CLAN_ID,
      profileId: linkOnlyBhProfile.id,
    });
    accountStatuses.set('acc-bh-link-only', AccountStatus.ACTIVE);
    roleAssignments.push({
      id: 'role-bh-link-only',
      accountId: 'acc-bh-link-only',
      type: RoleType.BRANCH_HEAD,
      clanId: CLAN_ID,
      branchId: BRANCH_1_ID,
      validFrom: new Date(),
      validTo: null,
    });

    auditMock.log.mockClear();
    const deathRes = await prisma.$transaction((tx: any) =>
      service.applyDeathRecordInTx(tx, {
        clanId: CLAN_ID,
        profileId: linkOnlyBhProfile.id,
        actorId: clanHead.id,
        deathDate: '2026-10-05',
        deathCalendar: CalendarType.LUNAR,
        reason: 'Xác nhận gia tộc',
        expectedUpdatedAt: linkOnlyBhProfile.updatedAt,
      }),
    );

    expect(deathRes.profile.status).toBe(MemberStatus.DECEASED);
    expect(accountStatuses.get('acc-bh-link-only')).toBe(AccountStatus.LOCKED);
    expect(roleAssignments.find((r) => r.id === 'role-bh-link-only')!.validTo).toBeInstanceOf(Date);
    expect(auditMock.log).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        action: 'LOCK_ACCOUNT',
        entityType: 'ACCOUNT',
        entityId: 'acc-bh-link-only',
        reason: 'Xác nhận gia tộc',
        before: { status: AccountStatus.ACTIVE },
        after: {
          status: AccountStatus.LOCKED,
          clanId: CLAN_ID,
          branchId: BRANCH_1_ID,
          triggerProfileId: linkOnlyBhProfile.id,
        },
      }),
    );
    expect(auditMock.log).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        action: 'REVOKE_ROLE_ON_DEATH',
        entityType: 'ROLE_ASSIGNMENT',
        entityId: 'role-bh-link-only',
        reason: 'Xác nhận gia tộc',
      }),
    );
    expect(auditMock.log).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        action: 'MARK_DECEASED',
        entityType: 'MEMBER_PROFILE',
        entityId: linkOnlyBhProfile.id,
        reason: 'Xác nhận gia tộc',
      }),
    );

    // 3. Sửa ngày mất trên hồ sơ đã DECEASED qua updateProfile -> kiểm tra ngày chặt & phát death_date_updated không có burialPlace
    const emitted: MemberDeceasedEvent[] = [];
    const unsubscribe = domainEvents.onMemberDeceased((ev) => {
      emitted.push(ev);
    });
    try {
      await expect(
        service.updateProfile(clanHead, linkOnlyBhProfile.id, {
          expectedUpdatedAt: deathRes.profile.updatedAt.toISOString(),
          deathDate: '2026-02-30',
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.updateProfile(clanHead, linkOnlyBhProfile.id, {
          expectedUpdatedAt: deathRes.profile.updatedAt.toISOString(),
          deathDate: '2099-01-01',
        }),
      ).rejects.toThrow(BadRequestException);

      expect(emitted).toHaveLength(0);

      const edited = await service.updateProfile(clanHead, linkOnlyBhProfile.id, {
        expectedUpdatedAt: deathRes.profile.updatedAt.toISOString(),
        deathDate: '2026-10-06',
        deathCalendar: CalendarType.SOLAR,
      });
      expect(edited.deathCalendar).toBe(CalendarType.SOLAR);
      expect(emitted).toHaveLength(1);
      expect(emitted[0]).toMatchObject({
        eventType: GENEALOGY_DEATH_DATE_UPDATED_EVENT,
        clanId: CLAN_ID,
        branchId: BRANCH_1_ID,
        profileId: linkOnlyBhProfile.id,
        deathDate: '2026-10-06',
        deathCalendar: CalendarType.SOLAR,
        previousDeathDate: '2026-10-05',
        previousDeathCalendar: CalendarType.LUNAR,
        requestId: null,
        approverId: clanHead.id,
      });
      expect(emitted[0].burialPlace).toBeUndefined();
      expect('burialPlace' in emitted[0]).toBe(false);
    } finally {
      unsubscribe();
    }
  });

  it('so sánh ngày mất theo múi giờ Việt Nam Asia/Ho_Chi_Minh (00:00–06:59 sáng giờ VN không bị báo nhầm ngày tương lai)', () => {
    // 2026-12-15T18:30:00.000Z = 2026-12-16 01:30:00 giờ Việt Nam (UTC+7), trong khi UTC vẫn là 2026-12-15
    const earlyMorningVietnam = new Date('2026-12-15T18:30:00.000Z');
    expect(getTodayVietnamDateKey(earlyMorningVietnam)).toBe('2026-12-16');

    expect(() =>
      assertDateNotFutureVietnam(
        parseStrictIsoDate('2026-12-16', 'Ngày mất'),
        'Ngày mất',
        earlyMorningVietnam,
      ),
    ).not.toThrow();

    expect(() =>
      assertDateNotFutureVietnam(
        parseStrictIsoDate('2026-12-17', 'Ngày mất'),
        'Ngày mất',
        earlyMorningVietnam,
      ),
    ).toThrow(BadRequestException);
  });

  it('returns exact birthDate duplicate match even when more than 10 profiles share the same fullName (Zelrious #3)', async () => {
    const clanHead = makeUser();
    for (let i = 1; i <= 12; i++) {
      await service.createProfile(clanHead, {
        branchId: BRANCH_1_ID,
        fullName: 'Nguyễn Văn Trùng Tên',
        gender: Gender.MALE,
        generation: 2,
        birthDate: `197${i % 10}-01-0${(i % 9) + 1}`,
      });
    }

    const exactTarget = await service.createProfile(clanHead, {
      branchId: BRANCH_2_ID,
      fullName: 'Nguyễn Văn Trùng Tên',
      gender: Gender.MALE,
      generation: 5,
      birthDate: '1999-12-25',
    });

    const results = await service.findPotentialDuplicates(clanHead, {
      fullName: 'nguyễn văn trùng tên',
      birthDate: '1999-12-25',
    });

    expect(results).toHaveLength(10);
    expect(results[0].id).toBe(exactTarget.id);
  });

  it('so sánh ngày mất âm lịch theo ngày dương quy đổi khi tạo và khi chỉ cập nhật deathDate', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-06-01T00:00:00.000Z'));
    try {
      const clanHead = makeUser();

      const lunarDeceased = await service.createProfile(clanHead, {
        branchId: BRANCH_1_ID,
        fullName: 'Nguyễn Văn Mất Âm Lịch',
        gender: Gender.MALE,
        status: MemberStatus.DECEASED,
        birthDate: '2026-01-10',
        deathDate: '2025-12-15',
        deathCalendar: CalendarType.LUNAR,
      });
      expect(lunarDeceased.status).toBe(MemberStatus.DECEASED);
      expect(lunarDeceased.deathCalendar).toBe(CalendarType.LUNAR);

      await expect(
        service.createProfile(clanHead, {
          branchId: BRANCH_1_ID,
          fullName: 'Nguyễn Văn Mất Dương Lịch Sai',
          gender: Gender.MALE,
          status: MemberStatus.DECEASED,
          birthDate: '2026-01-10',
          deathDate: '2025-12-15',
          deathCalendar: CalendarType.SOLAR,
        }),
      ).rejects.toThrow(BadRequestException);

      // Cập nhật chỉ deathDate cho hồ sơ đang lưu deathCalendar = LUNAR -> dùng lịch đang lưu
      const updated = await service.updateProfile(clanHead, lunarDeceased.id, {
        expectedUpdatedAt: lunarDeceased.updatedAt.toISOString(),
        deathDate: '2025-12-16',
      });
      expect(updated.deathCalendar).toBe(CalendarType.LUNAR);
      expect(updated.deathDate?.toISOString().slice(0, 10)).toBe('2025-12-16');

      // 10/11/2025 âm lịch (= 2025-12-29 dương lịch < 2026-01-10) -> bị từ chối
      await expect(
        service.updateProfile(clanHead, lunarDeceased.id, {
          expectedUpdatedAt: updated.updatedAt.toISOString(),
          deathDate: '2025-11-10',
        }),
      ).rejects.toThrow(BadRequestException);
    } finally {
      jest.useRealTimers();
    }
  });

  it('chặn ngày mất âm lịch có chuỗi <= hôm nay nhưng quy đổi dương lịch vượt quá hôm nay', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-30T05:00:00.000Z'));
    try {
      const clanHead = makeUser();
      await expect(
        service.createProfile(clanHead, {
          branchId: BRANCH_1_ID,
          fullName: 'Nguyễn Văn Mất Âm Tương Lai',
          gender: Gender.MALE,
          status: MemberStatus.DECEASED,
          birthDate: '1980-01-01',
          // 15/12/2026 âm lịch = 2027-01-22 dương lịch (> 2026-12-30)
          deathDate: '2026-12-15',
          deathCalendar: CalendarType.LUNAR,
        }),
      ).rejects.toThrow(new BadRequestException('Ngày mất không được lớn hơn ngày hiện tại'));
    } finally {
      jest.useRealTimers();
    }
  });
});
