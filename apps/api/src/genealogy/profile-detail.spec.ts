import 'reflect-metadata';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import {
  CalendarType,
  Gender,
  MediaStatus,
  MemberStatus,
  RelationshipEndReason,
  RelationType,
  RoleType,
  VisibilityScope,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { MediaService } from '../media/media.service';
import { PrismaService } from '../prisma/prisma.service';
import { UpdateMyPersonalInfoDto, UpdateMyPrivacySettingsDto } from './dto';
import { evaluateSensitiveField } from './profile-privacy.mapper';
import { ProfileService } from './profile.service';

describe('ProfileService Personal Self-Update & 7-Field Privacy (B3-06 / UC-11, UC-18, UC-41)', () => {
  const clanId = '11111111-1111-4111-8111-111111111111';
  const otherClanId = '99999999-9999-4999-8999-999999999999';
  const branchA = '22222222-2222-4222-8222-222222222222';
  const branchB = '33333333-3333-4333-8333-333333333333';
  const targetId = '44444444-4444-4444-8444-444444444444';
  const viewerProfileId = '55555555-5555-4555-8555-555555555555';
  const parentId = '66666666-6666-4666-8666-666666666666';
  const motherId = '66666666-6666-4666-8666-666666666667';
  const spouseId = '77777777-7777-4777-8777-777777777777';
  const childId = '88888888-8888-4888-8888-888888888888';
  const portraitMediaId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

  const now = new Date('2026-01-01T00:00:00.000Z');

  const ownerUser: AuthUser = {
    id: 'acc-owner',
    profileId: targetId,
    clanId,
    profileLinks: [{ clanId, profileId: targetId }],
    roles: [],
  };

  const clanHeadUser: AuthUser = {
    id: 'acc-clan-head',
    profileId: viewerProfileId,
    clanId,
    profileLinks: [{ clanId, profileId: viewerProfileId }],
    roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }],
  };

  const branchHeadAUser: AuthUser = {
    id: 'acc-branch-head-a',
    profileId: viewerProfileId,
    clanId,
    profileLinks: [{ clanId, profileId: viewerProfileId }],
    roles: [{ type: RoleType.BRANCH_HEAD, clanId, branchId: branchA }],
  };

  const sameBranchUser: AuthUser = {
    id: 'acc-same-branch',
    profileId: viewerProfileId,
    clanId,
    profileLinks: [{ clanId, profileId: viewerProfileId }],
    roles: [],
  };

  const otherBranchUser: AuthUser = {
    id: 'acc-other-branch',
    profileId: viewerProfileId,
    clanId,
    profileLinks: [{ clanId, profileId: viewerProfileId }],
    roles: [],
  };

  const unlinkedUser: AuthUser = {
    id: 'acc-unlinked',
    profileId: null,
    clanId: null,
    profileLinks: [],
    roles: [],
  };

  function createBaseTarget() {
    return {
      id: targetId,
      clanId,
      branchId: branchA,
      accountId: 'acc-owner',
      fullName: 'Nguyễn Văn An',
      gender: Gender.MALE,
      phone: '0909123456' as string | null,
      email: 'an.nguyen@giapha.vn' as string | null,
      address: '123 Lê Lợi, Q.1, TP.HCM' as string | null,
      hometown: 'Đặng Giang, Hải Phòng',
      portraitMediaId: portraitMediaId as string | null,
      bio: 'Kỹ sư phần mềm',
      birthDate: new Date('1988-05-10T00:00:00.000Z'),
      deathDate: null as Date | null,
      deathCalendar: null as CalendarType | null,
      status: MemberStatus.ALIVE as MemberStatus,
      generation: 3,
      version: 1,
      createdAt: now,
      updatedAt: now,
      branch: { name: 'Chi Trưởng' },
      account: { id: 'acc-owner', phone: '0909123456', email: 'an.nguyen@giapha.vn' },
      privacy: null as null | {
        id: string;
        profileId: string;
        phoneScope: VisibilityScope;
        emailScope: VisibilityScope;
        addressScope: VisibilityScope;
        hometownScope: VisibilityScope;
        birthDateScope: VisibilityScope;
        bioScope: VisibilityScope;
        avatarScope: VisibilityScope;
        updatedAt: Date;
      },
    };
  }

  function makeStatefulService(opts?: {
    targetOverrides?: Partial<ReturnType<typeof createBaseTarget>> & {
      portraitMedia?: { storageKey: string; thumbnailKey: string | null; status: MediaStatus } | null;
      account?: {
        avatarMedia?: { storageKey: string; thumbnailKey: string | null; status: MediaStatus } | null;
      } | null;
    };
    viewerBranchId?: string | null;
    relationships?: unknown[];
    media?: Partial<Pick<MediaService, 'resolveSignedUrls' | 'resolvePreferredSignedUrl'>>;
  }) {
    let targetState: ReturnType<typeof createBaseTarget> | null = opts?.targetOverrides
      ? { ...createBaseTarget(), ...opts.targetOverrides }
      : createBaseTarget();

    const makeClient = () => {
      const client: any = {
        $executeRaw: jest.fn().mockResolvedValue(1),
        memberProfile: {
          findUnique: jest.fn().mockImplementation(async ({ where }: { where: { id: string } }) => {
            if (where.id === targetId) return targetState ? { ...targetState } : null;
            if (where.id === viewerProfileId) {
              return { id: viewerProfileId, branchId: opts?.viewerBranchId ?? null };
            }
            return null;
          }),
          findUniqueOrThrow: jest
            .fn()
            .mockImplementation(async ({ where }: { where: { id: string } }) => {
              if (where.id === targetId && targetState) return { ...targetState };
              throw new Error('Not found');
            }),
          findMany: jest
            .fn()
            .mockImplementation(async () => (targetState ? [{ ...targetState }] : [])),
          updateMany: jest
            .fn()
            .mockImplementation(async ({ where, data }: { where: any; data: any }) => {
              if (!targetState || where.id !== targetState.id) return { count: 0 };
              if (where.clanId && targetState.clanId !== where.clanId) return { count: 0 };
              if (where.version !== undefined && targetState.version !== where.version) {
                return { count: 0 };
              }
              if (
                where.updatedAt &&
                targetState.updatedAt.getTime() !== new Date(where.updatedAt).getTime()
              ) {
                return { count: 0 };
              }
              if (where.status !== undefined) {
                if (
                  typeof where.status === 'object' &&
                  where.status !== null &&
                  'not' in where.status
                ) {
                  if (targetState.status === where.status.not) return { count: 0 };
                } else if (targetState.status !== where.status) {
                  return { count: 0 };
                }
              }
              const nextVersion =
                data.version && typeof data.version === 'object' && 'increment' in data.version
                  ? targetState.version + Number(data.version.increment)
                  : targetState.version;
              targetState = {
                ...targetState,
                ...data,
                version: nextVersion,
                updatedAt: new Date(targetState.updatedAt.getTime() + 1000),
              };
              return { count: 1 };
            }),
        },
        privacySetting: {
          upsert: jest
            .fn()
            .mockImplementation(async ({ create, update }: { create: any; update: any }) => {
              if (!targetState) throw new Error('No target');
              const updatedAt = new Date('2026-02-01T00:00:00.000Z');
              const saved = targetState.privacy
                ? { ...targetState.privacy, ...update, updatedAt }
                : { id: 'priv-1', ...create, updatedAt };
              targetState = { ...targetState, privacy: saved };
              return { ...saved };
            }),
        },
        relationship: {
          findMany: jest.fn().mockResolvedValue(opts?.relationships ?? []),
        },
      };
      client.$transaction = jest.fn(async (cb: (tx: any) => Promise<unknown>) => cb(client));
      return client;
    };

    const prisma = makeClient() as unknown as PrismaService;
    const audit = { log: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService;
    const service = new ProfileService(
      prisma,
      new PolicyService(),
      audit,
      undefined,
      opts?.media as MediaService | undefined,
    );
    return {
      service,
      prisma,
      audit,
      setTargetNull: () => {
        targetState = null;
      },
      getTargetState: () => targetState,
    };
  }

  // ───────────────────────── UC-11: Tự cập nhật trường cá nhân (PATCH /profiles/me) ─────────────────────────

  describe('PATCH /api/profiles/me (UC-11) — tự cập nhật trường cá nhân, khóa lạc quan & audit', () => {
    it('cho phép thành viên tự cập nhật 6 trường cá nhân text/date, tăng version và ghi audit', async () => {
      const { service, audit } = makeStatefulService({ viewerBranchId: branchA });

      const updated = await service.updateMyProfile(ownerUser, {
        expectedVersion: 1,
        phone: '+84912345678',
        email: 'new.an@giapha.vn',
        address: '456 Hai Bà Trưng, Q.3, TP.HCM',
        hometown: 'Nam Định',
        birthDate: '1989-07-20',
        bio: 'Tiểu sử mới tự cập nhật',
      });

      expect(updated.version).toBe(2);
      expect(updated.isOwner).toBe(true);
      expect(updated.phone).toBe('+84912345678');
      expect(updated.email).toBe('new.an@giapha.vn');
      expect(updated.address).toBe('456 Hai Bà Trưng, Q.3, TP.HCM');
      expect(updated.hometown).toBe('Nam Định');
      expect(updated.bio).toBe('Tiểu sử mới tự cập nhật');
      expect(updated.portraitMediaId).toBe(portraitMediaId);
      expect(updated.personalFields.phone.value).toBe('+84912345678');
      expect(updated.personalFields.hometown.value).toBe('Nam Định');
      expect(updated.personalFields.birthDate.value).toBe('1989-07-20');
      expect(updated.personalFields.portraitMediaId.value).toBe(portraitMediaId);

      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: ownerUser.id,
          action: 'UPDATE_MY_PROFILE',
          entityType: 'MEMBER_PROFILE',
          entityId: targetId,
          before: expect.objectContaining({ phone: '0909123456', version: 1 }),
          after: expect.objectContaining({ phone: '+84912345678', version: 2 }),
        }),
      );
    });

    it('chặn xung đột khóa lạc quan (expectedVersion cũ -> 409 Conflict) và không ghi audit', async () => {
      const { service, audit } = makeStatefulService({
        targetOverrides: { version: 3 },
        viewerBranchId: branchA,
      });

      await expect(
        service.updateMyProfile(ownerUser, {
          expectedVersion: 2,
          bio: 'Ghi đè bản cũ',
        }),
      ).rejects.toThrow(ConflictException);
      expect(audit.log).not.toHaveBeenCalled();
    });

    it('từ chối tài khoản chưa liên kết (403), payload trống (400), ngày sinh tương lai (400) và hồ sơ REMOVED/DECEASED (400)', async () => {
      const { service } = makeStatefulService();

      await expect(
        service.updateMyProfile(unlinkedUser, { expectedVersion: 1, bio: 'abc' }),
      ).rejects.toThrow(ForbiddenException);

      await expect(service.updateMyProfile(ownerUser, { expectedVersion: 1 })).rejects.toThrow(
        BadRequestException,
      );

      await expect(
        service.updateMyProfile(ownerUser, { expectedVersion: 1, birthDate: '2999-01-01' }),
      ).rejects.toThrow(BadRequestException);

      const { service: removedSvc } = makeStatefulService({
        targetOverrides: { status: MemberStatus.REMOVED },
      });
      await expect(
        removedSvc.updateMyProfile(ownerUser, { expectedVersion: 1, bio: 'abc' }),
      ).rejects.toThrow(BadRequestException);

      const { service: deceasedSvc } = makeStatefulService({
        targetOverrides: { status: MemberStatus.DECEASED },
      });
      await expect(
        deceasedSvc.updateMyProfile(ownerUser, { expectedVersion: 1, bio: 'abc' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('ValidationPipe chặn trường phả hệ cấm tự sửa (fullName, branchId, status) và avatarUrl tự do', async () => {
      const pipe = new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      });

      await expect(
        pipe.transform(
          { expectedVersion: 1, fullName: 'Đổi Tên Trái Phép' },
          { type: 'body', metatype: UpdateMyPersonalInfoDto },
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        pipe.transform(
          { expectedVersion: 1, avatarUrl: 'https://evil.example/avatar.png' },
          { type: 'body', metatype: UpdateMyPersonalInfoDto },
        ),
      ).rejects.toThrow(BadRequestException);

      const valid = await pipe.transform(
        { expectedVersion: '1', phone: '  0909123456  ', email: 'an@giapha.vn' },
        { type: 'body', metatype: UpdateMyPersonalInfoDto },
      );
      expect(valid).toMatchObject({
        expectedVersion: 1,
        phone: '0909123456',
        email: 'an@giapha.vn',
      });
    });
  });

  // ───────────────────────── UC-41: GET/PUT /api/profiles/me/privacy ─────────────────────────

  describe('GET & PUT /api/profiles/me/privacy (UC-41) — 7 trường cá nhân', () => {
    it('GET trả mặc định cho đủ 7 trường khi chưa có bản ghi PrivacySetting', async () => {
      const { service } = makeStatefulService();
      const settings = await service.getMyPrivacySettings(ownerUser);

      expect(settings.profileId).toBe(targetId);
      expect(settings.fields).toEqual({
        SO_DIEN_THOAI: VisibilityScope.BRANCH,
        EMAIL: VisibilityScope.BRANCH,
        DIA_CHI: VisibilityScope.BRANCH,
        QUE_QUAN: VisibilityScope.CLAN,
        NGAY_SINH: VisibilityScope.CLAN,
        TIEU_SU: VisibilityScope.CLAN,
        ANH_DAI_DIEN: VisibilityScope.CLAN,
      });
    });

    it('PUT hỗ trợ cả mã CHI_TOI/TRONG_CHI/TOAN_HO lẫn PRIVATE/BRANCH/CLAN cho 7 trường và ghi audit', async () => {
      const pipe = new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      });

      const dto = (await pipe.transform(
        {
          phoneScope: 'CHI_TOI',
          emailScope: 'TRONG_CHI',
          fields: {
            DIA_CHI: 'CHI_TOI',
            QUE_QUAN: 'TRONG_CHI',
            NGAY_SINH: 'CHI_TOI',
            TIEU_SU: 'TOAN_HO',
            ANH_DAI_DIEN: 'TRONG_CHI',
          },
        },
        { type: 'body', metatype: UpdateMyPrivacySettingsDto },
      )) as UpdateMyPrivacySettingsDto;

      const { service, prisma, audit } = makeStatefulService();
      const updated = await service.updateMyPrivacySettings(ownerUser, dto);

      expect(updated.fields).toEqual({
        SO_DIEN_THOAI: VisibilityScope.PRIVATE,
        EMAIL: VisibilityScope.BRANCH,
        DIA_CHI: VisibilityScope.PRIVATE,
        QUE_QUAN: VisibilityScope.BRANCH,
        NGAY_SINH: VisibilityScope.PRIVATE,
        TIEU_SU: VisibilityScope.CLAN,
        ANH_DAI_DIEN: VisibilityScope.BRANCH,
      });
      expect(updated.updatedAt).not.toBeNull();
      // Đảm bảo khóa vòng đời hồ sơ (acquireProfileLifecycleLocks) được gọi trong transaction
      expect((prisma as any).$executeRaw).toHaveBeenCalled();
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: ownerUser.id,
          action: 'UPDATE_PRIVACY_SETTINGS',
          entityType: 'PRIVACY_SETTING',
          before: expect.objectContaining({
            clanId,
            branchId: branchA,
            profileId: targetId,
          }),
          after: {
            clanId,
            branchId: branchA,
            profileId: targetId,
            fields: updated.fields,
          },
        }),
      );

      // GET lại sau khi PUT trả đúng cấu hình mới
      const reloaded = await service.getMyPrivacySettings(ownerUser);
      expect(reloaded.fields).toEqual(updated.fields);
    });

    it('từ chối tài khoản chưa liên kết (403) và payload rỗng/scope sai (400)', async () => {
      const { service } = makeStatefulService();

      await expect(service.getMyPrivacySettings(unlinkedUser)).rejects.toThrow(ForbiddenException);
      await expect(
        service.updateMyPrivacySettings(unlinkedUser, { phoneScope: VisibilityScope.PRIVATE }),
      ).rejects.toThrow(ForbiddenException);
      await expect(service.updateMyPrivacySettings(ownerUser, {})).rejects.toThrow(
        BadRequestException,
      );
      await expect(
        service.updateMyPrivacySettings(ownerUser, { phoneScope: 'INVALID' as VisibilityScope }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  // ───────────────────────── Đồng nhất lọc 7 trường trên mọi API trả hồ sơ ─────────────────────────

  describe('Bộ lọc 7 trường cá nhân dùng chung cho GET /profiles, GET /profiles/:id, GET /profiles/:id/detail', () => {
    const custom7FieldPrivacy = {
      id: 'priv-7',
      profileId: targetId,
      phoneScope: VisibilityScope.PRIVATE,
      emailScope: VisibilityScope.BRANCH,
      addressScope: VisibilityScope.PRIVATE,
      hometownScope: VisibilityScope.BRANCH,
      birthDateScope: VisibilityScope.PRIVATE,
      bioScope: VisibilityScope.CLAN,
      avatarScope: VisibilityScope.BRANCH,
      updatedAt: now,
    };

    it('chủ hồ sơ và Trưởng họ xem đủ cả 7 trường (kể cả PRIVATE)', async () => {
      const { service } = makeStatefulService({
        targetOverrides: { privacy: custom7FieldPrivacy },
        viewerBranchId: branchB,
      });

      for (const viewer of [ownerUser, clanHeadUser]) {
        const byId = await service.getProfileById(viewer, targetId);
        expect(byId.phone).toBe('0909123456');
        expect(byId.email).toBe('an.nguyen@giapha.vn');
        expect(byId.address).toBe('123 Lê Lợi, Q.1, TP.HCM');
        expect(byId.hometown).toBe('Đặng Giang, Hải Phòng');
        expect(byId.birthDate).toEqual(new Date('1988-05-10T00:00:00.000Z'));
        expect(byId.bio).toBe('Kỹ sư phần mềm');
        expect(byId.portraitMediaId).toBe(portraitMediaId);
      }
    });

    it('thành viên cùng chi & Trưởng chi thấy BRANCH/CLAN, bị che PRIVATE ở cả top-level và personalFields trên mọi API', async () => {
      const { service } = makeStatefulService({
        targetOverrides: { privacy: custom7FieldPrivacy },
        viewerBranchId: branchA,
      });

      for (const viewer of [sameBranchUser, branchHeadAUser]) {
        const byId = await service.getProfileById(viewer, targetId);
        const detail = await service.getProfileDetail(viewer, targetId);
        const listed = (await service.listProfiles(viewer, {})).items[0];

        // BRANCH & CLAN -> nhìn thấy
        expect(byId.email).toBe('an.nguyen@giapha.vn');
        expect(byId.hometown).toBe('Đặng Giang, Hải Phòng');
        expect(byId.bio).toBe('Kỹ sư phần mềm');
        expect(byId.portraitMediaId).toBe(portraitMediaId);

        // PRIVATE -> bị che triệt để trên cả 3 API (không lọt trong JSON)
        for (const payload of [byId, detail, listed]) {
          expect(payload.birthDate).toBeNull();
          expect(payload.contact.phone).toMatchObject({
            state: 'HIDDEN_BY_PRIVACY',
            value: null,
            isPrivate: true,
          });
          expect(payload.contact.address).toMatchObject({
            state: 'HIDDEN_BY_PRIVACY',
            value: null,
            isPrivate: true,
          });
          expect(payload.personalFields.birthDate).toMatchObject({
            state: 'HIDDEN_BY_PRIVACY',
            value: null,
            isPrivate: true,
          });
          const raw = JSON.stringify(payload);
          expect(raw).not.toContain('0909123456');
          expect(raw).not.toContain('123 Lê Lợi');
          expect(raw).not.toContain('1988-05-10');
        }
      }
    });

    it('thành viên khác chi chỉ thấy CLAN (bio), bị che toàn bộ 6 trường BRANCH & PRIVATE', async () => {
      const { service } = makeStatefulService({
        targetOverrides: { privacy: custom7FieldPrivacy },
        viewerBranchId: branchB,
      });

      const byId = await service.getProfileById(otherBranchUser, targetId);
      const listed = (await service.listProfiles(otherBranchUser, {})).items[0];

      for (const payload of [byId, listed]) {
        expect(payload.bio).toBe('Kỹ sư phần mềm');
        expect(payload.phone).toBeNull();
        expect(payload.email).toBeNull();
        expect(payload.address).toBeNull();
        expect(payload.hometown).toBeNull();
        expect(payload.birthDate).toBeNull();
        expect(payload.portraitMediaId).toBeNull();

        const raw = JSON.stringify(payload);
        expect(raw).not.toContain('0909123456');
        expect(raw).not.toContain('an.nguyen@giapha.vn');
        expect(raw).not.toContain('123 Lê Lợi');
        expect(raw).not.toContain('Đặng Giang');
        expect(raw).not.toContain('1988-05-10');
        expect(raw).not.toContain(portraitMediaId);
      }
    });

    it('che toàn bộ 7 trường cá nhân của hồ sơ REMOVED (BR-13) nhưng giữ quan hệ cầu nối', async () => {
      const { service, setTargetNull } = makeStatefulService({
        targetOverrides: { status: MemberStatus.REMOVED, privacy: custom7FieldPrivacy },
        viewerBranchId: branchA,
        relationships: [
          {
            type: RelationType.PARENT_CHILD,
            fromId: parentId,
            toId: targetId,
            from: {
              id: parentId,
              fullName: 'Cụ Tổ',
              gender: Gender.MALE,
              status: MemberStatus.DECEASED,
              generation: 2,
              branchId: branchA,
              branch: { name: 'Chi Trưởng' },
            },
            to: { ...createBaseTarget(), status: MemberStatus.REMOVED },
          },
        ],
      });

      const detail = await service.getProfileDetail(clanHeadUser, targetId);
      expect(detail.displayName).toBe('Khuyết danh');
      expect(detail.isAnonymous).toBe(true);
      expect(detail.bio).toBeNull();
      expect(detail.hometown).toBeNull();
      expect(detail.portraitMediaId).toBeNull();
      expect(detail.birthDate).toBeNull();
      expect(detail.contact.phone.value).toBeNull();
      expect(detail.contact.email.value).toBeNull();
      expect(detail.contact.address.value).toBeNull();
      expect(detail.relations.parents).toHaveLength(1);
      expect(detail.relations.parents[0].displayName).toBe('Cụ Tổ');

      setTargetNull();
      await expect(service.getProfileDetail(clanHeadUser, targetId)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('không lộ email/SĐT đăng nhập (Account) khi thành viên chưa tự khai phone/email trên hồ sơ (Review PR #40)', async () => {
      const { service } = makeStatefulService({
        targetOverrides: {
          phone: null,
          email: null,
          account: {
            id: 'acc-owner',
            phone: '0988777666',
            email: 'secret-login@giapha.vn',
          },
        },
        viewerBranchId: branchA,
      });

      for (const viewer of [sameBranchUser, branchHeadAUser, clanHeadUser, ownerUser]) {
        const byId = await service.getProfileById(viewer, targetId);
        expect(byId.phone).toBeNull();
        expect(byId.email).toBeNull();
        expect(byId.contact.phone).toMatchObject({ state: 'NOT_PROVIDED', value: null });
        expect(byId.contact.email).toMatchObject({ state: 'NOT_PROVIDED', value: null });
        const raw = JSON.stringify(byId);
        expect(raw).not.toContain('0988777666');
        expect(raw).not.toContain('secret-login@giapha.vn');
      }
    });

    it('Trưởng chi sửa hồ sơ có birthDate/bio đặt PRIVATE không làm mất giá trị thật trong DB và không được ghi đè trái phép (Review PR #40)', async () => {
      const privateBirthAndBio = {
        ...custom7FieldPrivacy,
        birthDateScope: VisibilityScope.PRIVATE,
        bioScope: VisibilityScope.PRIVATE,
      };
      const { service, getTargetState } = makeStatefulService({
        targetOverrides: { privacy: privateBirthAndBio },
        viewerBranchId: branchA,
      });

      // Trưởng chi tải danh sách: birthDate và bio đều bị che thành null (isPrivate = true)
      const listed = (await service.listProfiles(branchHeadAUser, {})).items[0];
      expect(listed.birthDate).toBeNull();
      expect(listed.bio).toBeNull();
      expect(listed.personalFields.birthDate.isPrivate).toBe(true);
      expect(listed.personalFields.bio.isPrivate).toBe(true);
      expect('accountId' in listed).toBe(false);

      // Form quản trị gửi kèm birthDate: null và bio: null từ dữ liệu đã che khi sửa generation
      await service.updateProfile(branchHeadAUser, targetId, {
        expectedUpdatedAt: listed.updatedAt.toISOString(),
        fullName: 'Nguyễn Văn An (Cập nhật đời)',
        generation: 4,
        birthDate: null,
        bio: null,
      });

      // Giá trị thật của birthDate và bio trong DB được bảo toàn nguyên vẹn!
      const afterInDb = getTargetState()!;
      expect(afterInDb.fullName).toBe('Nguyễn Văn An (Cập nhật đời)');
      expect(afterInDb.generation).toBe(4);
      expect(afterInDb.birthDate).toEqual(new Date('1988-05-10T00:00:00.000Z'));
      expect(afterInDb.bio).toBe('Kỹ sư phần mềm');

      // Nếu Trưởng chi cố tình gửi giá trị mới khác rỗng lên trường PRIVATE -> chặn 403
      await expect(
        service.updateProfile(branchHeadAUser, targetId, {
          expectedUpdatedAt: afterInDb.updatedAt.toISOString(),
          birthDate: '1990-01-01',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('chặn tìm kiếm theo tên trên hồ sơ REMOVED (status=REMOVED + search -> 400) và đồng nhất profileLinks cho chủ hồ sơ (Review PR #40)', async () => {
      const { service, prisma } = makeStatefulService({ viewerBranchId: branchA });

      await expect(
        service.listProfiles(clanHeadUser, {
          status: MemberStatus.REMOVED,
          search: 'Nguyễn',
        }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.memberProfile.findMany).not.toHaveBeenCalled();

      // Chủ hồ sơ liên kết đa họ qua profileLinks (user.profileId trỏ sang hồ sơ họ khác) vẫn nhận diện đúng profileId theo clanId
      const multiClanOwner: AuthUser = {
        id: 'acc-multi-clan-owner',
        profileId: 'prof-in-other-clan',
        clanId,
        profileLinks: [
          { clanId: '99999999-9999-4999-8999-999999999999', profileId: 'prof-in-other-clan' },
          { clanId, profileId: targetId },
        ],
        roles: [],
      };
      const detail = await service.getProfileDetail(multiClanOwner, targetId);
      expect(detail.isOwner).toBe(true);
    });

    it('khôi phục PR #38: từ chối tài khoản chưa liên kết (403) và hồ sơ khác dòng họ (404)', async () => {
      const { service } = makeStatefulService({
        targetOverrides: { clanId: otherClanId },
        viewerBranchId: branchA,
      });

      await expect(service.getProfileById(unlinkedUser, targetId)).rejects.toThrow(
        ForbiddenException,
      );
      await expect(service.getProfileDetail(unlinkedUser, targetId)).rejects.toThrow(
        ForbiddenException,
      );
      await expect(service.listProfiles(unlinkedUser, {})).rejects.toThrow(ForbiddenException);
      await expect(service.getProfileById(clanHeadUser, targetId)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('khôi phục PR #38: lọc chỉ 7 trường non-sensitive ở loadProfileRelationships và ẩn danh người thân REMOVED trong relations', async () => {
      const { service, prisma } = makeStatefulService({
        viewerBranchId: branchA,
        relationships: [
          {
            type: RelationType.PARENT_CHILD,
            fromId: parentId,
            toId: targetId,
            from: {
              id: parentId,
              fullName: 'Nguyễn Phúc Thịnh',
              status: MemberStatus.DECEASED,
              gender: Gender.MALE,
              generation: 2,
              branchId: branchA,
              branch: { name: 'Chi Trưởng' },
            },
            to: {
              id: targetId,
              fullName: 'Nguyễn Văn An',
              status: MemberStatus.ALIVE,
              gender: Gender.MALE,
              generation: 3,
              branchId: branchA,
              branch: { name: 'Chi Trưởng' },
            },
          },
          {
            type: RelationType.PARENT_CHILD,
            fromId: motherId,
            toId: targetId,
            from: {
              id: motherId,
              fullName: 'Tên Mẹ Đã Xóa Mềm',
              status: MemberStatus.REMOVED,
              gender: Gender.FEMALE,
              generation: 2,
              branchId: branchA,
              branch: { name: 'Chi Trưởng' },
            },
            to: {
              id: targetId,
              fullName: 'Nguyễn Văn An',
              status: MemberStatus.ALIVE,
              gender: Gender.MALE,
              generation: 3,
              branchId: branchA,
              branch: { name: 'Chi Trưởng' },
            },
          },
          {
            type: RelationType.SPOUSE,
            fromId: targetId,
            toId: spouseId,
            from: {
              id: targetId,
              fullName: 'Nguyễn Văn An',
              status: MemberStatus.ALIVE,
              gender: Gender.MALE,
              generation: 3,
              branchId: branchA,
              branch: { name: 'Chi Trưởng' },
            },
            to: {
              id: spouseId,
              fullName: 'Hoàng Thị Cúc',
              status: MemberStatus.ALIVE,
              gender: Gender.FEMALE,
              generation: 3,
              branchId: branchA,
              branch: { name: 'Chi Trưởng' },
            },
          },
          {
            type: RelationType.PARENT_CHILD,
            fromId: targetId,
            toId: childId,
            from: {
              id: targetId,
              fullName: 'Nguyễn Văn An',
              status: MemberStatus.ALIVE,
              gender: Gender.MALE,
              generation: 3,
              branchId: branchA,
              branch: { name: 'Chi Trưởng' },
            },
            to: {
              id: childId,
              fullName: 'Nguyễn Văn Dũng',
              status: MemberStatus.ALIVE,
              gender: Gender.MALE,
              generation: 4,
              branchId: branchA,
              branch: { name: 'Chi Trưởng' },
            },
          },
        ],
      });

      const byId = await service.getProfileById(sameBranchUser, targetId);

      // Kiểm tra relationship.findMany chỉ select 7 trường phi nhạy cảm (không include toàn bộ cột)
      const relCall = (prisma.relationship.findMany as jest.Mock).mock.calls[0][0];
      expect(relCall.include).toBeUndefined();
      expect(relCall.select.from.select).toEqual({
        id: true,
        fullName: true,
        status: true,
        gender: true,
        generation: true,
        branchId: true,
        branch: { select: { name: true } },
      });

      expect(byId.relations.parents).toHaveLength(2);
      const removedMother = byId.relations.parents.find((p) => p.id === motherId);
      expect(removedMother).toEqual({
        id: motherId,
        displayName: 'Khuyết danh',
        status: MemberStatus.REMOVED,
        isAnonymous: true,
        isDivorced: false,
        gender: null,
        generation: 2,
        branchId: branchA,
        branchName: 'Chi Trưởng',
      });
      expect(JSON.stringify(byId)).not.toContain('Tên Mẹ Đã Xóa Mềm');
      expect(byId.relations.spouses[0].displayName).toBe('Hoàng Thị Cúc');
      expect(byId.relations.children[0].displayName).toBe('Nguyễn Văn Dũng');
    });

    it('khôi phục PR #38: sinh sự kiện ngày giỗ cho hồ sơ DECEASED', async () => {
      const { service } = makeStatefulService({
        targetOverrides: {
          status: MemberStatus.DECEASED,
          deathDate: new Date('2010-04-05T00:00:00.000Z'),
          deathCalendar: CalendarType.LUNAR,
        },
        viewerBranchId: branchA,
      });

      const detail = await service.getProfileDetail(sameBranchUser, targetId);
      expect(detail.events).toEqual([
        {
          id: `anniversary-${targetId}`,
          title: 'Ngày giỗ Nguyễn Văn An',
          dateLabel: '05/04 (Âm lịch)',
          calendarType: CalendarType.LUNAR,
          kind: 'ANNIVERSARY',
        },
      ]);
    });

    it('khôi phục PR #38: listProfiles loại trừ REMOVED khi search không truyền status và giữ status=ALIVE khi truyền kèm search', async () => {
      const { service, prisma } = makeStatefulService({ viewerBranchId: branchA });

      await service.listProfiles(sameBranchUser, { search: 'Nguyễn' });
      expect((prisma.memberProfile.findMany as jest.Mock).mock.calls[0][0].where).toMatchObject({
        clanId,
        status: { not: MemberStatus.REMOVED },
        fullName: { contains: 'Nguyễn', mode: 'insensitive' },
      });

      (prisma.memberProfile.findMany as jest.Mock).mockClear();

      await service.listProfiles(sameBranchUser, {
        status: MemberStatus.ALIVE,
        search: 'Nguyễn',
      });
      expect((prisma.memberProfile.findMany as jest.Mock).mock.calls[0][0].where).toMatchObject({
        clanId,
        status: MemberStatus.ALIVE,
        fullName: { contains: 'Nguyễn', mode: 'insensitive' },
      });
    });

    it('khôi phục PR #38: evaluateSensitiveField luôn kiểm tra quyền xem trước khi kiểm tra giá trị rỗng', () => {
      const policy = new PolicyService();
      const hiddenEmpty = evaluateSensitiveField(
        null,
        VisibilityScope.PRIVATE,
        branchA,
        false,
        true,
        {
          user: otherBranchUser,
          clanId,
          viewerBranchId: branchB,
          policy,
        },
      );
      expect(hiddenEmpty).toMatchObject({
        state: 'HIDDEN_BY_PRIVACY',
        value: null,
        isPrivate: true,
        scope: VisibilityScope.PRIVATE,
      });
    });
  });

  describe('Ảnh chân dung trên GET /api/profiles/:id/detail (portraitUrl, avatarScope, BR-13, chịu lỗi storage)', () => {
    const portraitMedia = {
      storageKey: 'clans/c1/portraits/an.jpg',
      thumbnailKey: 'clans/c1/portraits/an.thumb.webp',
      status: MediaStatus.READY,
    };

    it('trả portraitUrl khi hồ sơ còn hiển thị và ẩn về null khi hồ sơ REMOVED (BR-13)', async () => {
      const resolveSignedUrls = jest.fn().mockResolvedValue({
        url: 'https://signed.local/an.jpg',
        thumbnailUrl: 'https://signed.local/an.thumb.webp',
        expiresInSeconds: 1800,
      });

      const alive = makeStatefulService({
        targetOverrides: { portraitMediaId: 'media-portrait-1', portraitMedia },
        viewerBranchId: branchA,
        media: { resolveSignedUrls },
      });
      const aliveDetail = await alive.service.getProfileDetail(ownerUser, targetId);
      expect(aliveDetail.portraitUrl).toBe('https://signed.local/an.jpg');

      const removed = makeStatefulService({
        targetOverrides: {
          status: MemberStatus.REMOVED,
          portraitMediaId: 'media-portrait-1',
          portraitMedia,
        },
        viewerBranchId: branchA,
        media: { resolveSignedUrls },
      });
      const removedDetail = await removed.service.getProfileDetail(clanHeadUser, targetId);
      expect(removedDetail.isAnonymous).toBe(true);
      expect(removedDetail.portraitUrl).toBeNull();
      expect(resolveSignedUrls).toHaveBeenCalledTimes(1);
    });

    it('ẩn cả portraitMediaId và portraitUrl (không ký URL) khi avatarScope = PRIVATE với thành viên khác', async () => {
      const resolveSignedUrls = jest.fn().mockResolvedValue({
        url: 'https://signed.local/an.jpg',
        thumbnailUrl: 'https://signed.local/an.thumb.webp',
        expiresInSeconds: 1800,
      });

      const { service } = makeStatefulService({
        targetOverrides: {
          portraitMediaId: 'media-portrait-1',
          portraitMedia,
          privacy: {
            id: 'priv-1',
            profileId: targetId,
            phoneScope: VisibilityScope.CLAN,
            emailScope: VisibilityScope.CLAN,
            addressScope: VisibilityScope.CLAN,
            hometownScope: VisibilityScope.CLAN,
            birthDateScope: VisibilityScope.CLAN,
            bioScope: VisibilityScope.CLAN,
            avatarScope: VisibilityScope.PRIVATE,
            updatedAt: new Date('2026-01-01T00:00:00.000Z'),
          },
        },
        viewerBranchId: branchA,
        media: { resolveSignedUrls },
      });

      const forOther = await service.getProfileDetail(sameBranchUser, targetId);
      expect(forOther.portraitMediaId).toBeNull();
      expect(forOther.personalFields.portraitMediaId.isPrivate).toBe(true);
      expect(forOther.portraitUrl).toBeNull();
      expect(resolveSignedUrls).not.toHaveBeenCalled();

      const forOwner = await service.getProfileDetail(ownerUser, targetId);
      expect(forOwner.portraitMediaId).toBe('media-portrait-1');
      expect(forOwner.portraitUrl).toBe('https://signed.local/an.jpg');
      expect(resolveSignedUrls).toHaveBeenCalledTimes(1);
    });

    it('không làm sập GET /profiles/:id/detail khi Storage/MinIO lỗi ký URL', async () => {
      const resolveSignedUrls = jest.fn().mockRejectedValue(new Error('Storage offline'));
      const { service } = makeStatefulService({
        targetOverrides: { portraitMediaId: 'media-portrait-1', portraitMedia },
        viewerBranchId: branchA,
        media: { resolveSignedUrls },
      });

      const detail = await service.getProfileDetail(ownerUser, targetId);
      expect(detail.id).toBe(targetId);
      expect(detail.portraitUrl).toBeNull();
    });
  });

  describe('Trạng thái ly hôn trên chi tiết hồ sơ (ADR-0014)', () => {
    const divorcedSpouseId = '77777777-7777-4777-8777-777777777778';

    it('trả đúng spouses[].isDivorced, xếp vợ/chồng đang hôn nhân trước người đã ly hôn và luôn false cho cha mẹ/con hoặc hồ sơ REMOVED', async () => {
      const targetNode = {
        id: targetId,
        fullName: 'Nguyễn Văn An',
        status: MemberStatus.ALIVE,
        gender: Gender.MALE,
        generation: 3,
        branchId: branchA,
        branch: { name: 'Chi Trưởng' },
      };

      const { service, prisma } = makeStatefulService({
        viewerBranchId: branchA,
        relationships: [
          {
            type: RelationType.PARENT_CHILD,
            fromId: parentId,
            toId: targetId,
            endReason: null,
            from: {
              id: parentId,
              fullName: 'Nguyễn Phúc Thịnh',
              status: MemberStatus.DECEASED,
              gender: Gender.MALE,
              generation: 2,
              branchId: branchA,
              branch: { name: 'Chi Trưởng' },
            },
            to: targetNode,
          },
          // Cố tình đặt vợ đã ly hôn đứng trước vợ đang hôn nhân trong kết quả DB
          {
            type: RelationType.SPOUSE,
            fromId: targetId,
            toId: divorcedSpouseId,
            endReason: RelationshipEndReason.DIVORCED,
            from: targetNode,
            to: {
              id: divorcedSpouseId,
              fullName: 'Trần Thị Cũ',
              status: MemberStatus.ALIVE,
              gender: Gender.FEMALE,
              generation: 3,
              branchId: branchA,
              branch: { name: 'Chi Trưởng' },
            },
          },
          {
            type: RelationType.SPOUSE,
            fromId: targetId,
            toId: spouseId,
            endReason: null,
            from: targetNode,
            to: {
              id: spouseId,
              fullName: 'Hoàng Thị Cúc',
              status: MemberStatus.ALIVE,
              gender: Gender.FEMALE,
              generation: 3,
              branchId: branchA,
              branch: { name: 'Chi Trưởng' },
            },
          },
          {
            type: RelationType.PARENT_CHILD,
            fromId: targetId,
            toId: childId,
            endReason: null,
            from: targetNode,
            to: {
              id: childId,
              fullName: 'Nguyễn Văn Dũng',
              status: MemberStatus.ALIVE,
              gender: Gender.MALE,
              generation: 4,
              branchId: branchA,
              branch: { name: 'Chi Trưởng' },
            },
          },
        ],
      });

      const detail = await service.getProfileDetail(sameBranchUser, targetId);

      // loadProfileRelationships phải select thêm endReason
      const relCall = (prisma.relationship.findMany as jest.Mock).mock.calls[0][0];
      expect(relCall.select.endReason).toBe(true);

      expect(detail.relations.parents[0].isDivorced).toBe(false);
      expect(detail.relations.children[0].isDivorced).toBe(false);
      expect(detail.relations.spouses.map((s) => s.id)).toEqual([spouseId, divorcedSpouseId]);
      expect(detail.relations.spouses[0]).toMatchObject({
        id: spouseId,
        displayName: 'Hoàng Thị Cúc',
        isDivorced: false,
      });
      expect(detail.relations.spouses[1]).toMatchObject({
        id: divorcedSpouseId,
        displayName: 'Trần Thị Cũ',
        isDivorced: true,
      });

      // Khi vợ đã ly hôn là REMOVED -> isDivorced phải là false (BR-13)
      const { service: svcRemovedSpouse } = makeStatefulService({
        viewerBranchId: branchA,
        relationships: [
          {
            type: RelationType.SPOUSE,
            fromId: targetId,
            toId: divorcedSpouseId,
            endReason: RelationshipEndReason.DIVORCED,
            from: targetNode,
            to: {
              id: divorcedSpouseId,
              fullName: 'Trần Thị Đã Xóa',
              status: MemberStatus.REMOVED,
              gender: Gender.FEMALE,
              generation: 3,
              branchId: branchA,
              branch: { name: 'Chi Trưởng' },
            },
          },
        ],
      });
      const detailRemovedSpouse = await svcRemovedSpouse.getProfileDetail(sameBranchUser, targetId);
      expect(detailRemovedSpouse.relations.spouses[0]).toMatchObject({
        id: divorcedSpouseId,
        displayName: 'Khuyết danh',
        isAnonymous: true,
        isDivorced: false,
      });

      // Khi chính hồ sơ chủ là REMOVED -> mọi spouses[].isDivorced phải là false (BR-13)
      const { service: svcRemovedTarget } = makeStatefulService({
        targetOverrides: { status: MemberStatus.REMOVED },
        viewerBranchId: branchA,
        relationships: [
          {
            type: RelationType.SPOUSE,
            fromId: targetId,
            toId: divorcedSpouseId,
            endReason: RelationshipEndReason.DIVORCED,
            from: { ...targetNode, status: MemberStatus.REMOVED },
            to: {
              id: divorcedSpouseId,
              fullName: 'Trần Thị Cũ',
              status: MemberStatus.ALIVE,
              gender: Gender.FEMALE,
              generation: 3,
              branchId: branchA,
              branch: { name: 'Chi Trưởng' },
            },
          },
        ],
      });
      const detailRemovedTarget = await svcRemovedTarget.getProfileDetail(clanHeadUser, targetId);
      expect(detailRemovedTarget.relations.spouses[0].isDivorced).toBe(false);
    });

    it('fallback sang account.avatarMedia khi portraitMediaId rỗng, tôn trọng avatarScope và ẩn với REMOVED', async () => {
      const accountAvatar = {
        storageKey: 'avatars/user-avatar.webp',
        thumbnailKey: 'avatars/user-avatar.thumb.webp',
        status: MediaStatus.READY,
      };
      const baseAccount = { ...createBaseTarget().account, avatarMedia: accountAvatar };
      const makePrivacy = (avatarScope: VisibilityScope) => ({
        id: 'priv-avatar-test',
        profileId: targetId,
        phoneScope: VisibilityScope.BRANCH,
        emailScope: VisibilityScope.BRANCH,
        addressScope: VisibilityScope.PRIVATE,
        hometownScope: VisibilityScope.CLAN,
        birthDateScope: VisibilityScope.CLAN,
        bioScope: VisibilityScope.CLAN,
        avatarScope,
        updatedAt: now,
      });
      const resolvePreferredSignedUrl = jest
        .fn()
        .mockResolvedValue('https://signed.local/user-avatar.webp');

      // CLAN scope + portraitMediaId = null -> fallback sang account.avatarMedia
      const { service: svcClan } = makeStatefulService({
        targetOverrides: {
          portraitMediaId: null,
          portraitMedia: null,
          account: baseAccount,
          privacy: makePrivacy(VisibilityScope.CLAN),
        },
        viewerBranchId: branchB,
        media: { resolvePreferredSignedUrl },
      });
      const detailClan = await svcClan.getProfileDetail(otherBranchUser, targetId);
      expect(detailClan.portraitUrl).toBe('https://signed.local/user-avatar.webp');

      // PRIVATE scope + portraitMediaId = null -> người khác không thấy account.avatarMedia
      resolvePreferredSignedUrl.mockClear();
      const { service: svcPrivate } = makeStatefulService({
        targetOverrides: {
          portraitMediaId: null,
          portraitMedia: null,
          account: baseAccount,
          privacy: makePrivacy(VisibilityScope.PRIVATE),
        },
        viewerBranchId: branchA,
        media: { resolvePreferredSignedUrl },
      });
      const detailPrivate = await svcPrivate.getProfileDetail(sameBranchUser, targetId);
      expect(detailPrivate.portraitUrl).toBeNull();
      expect(resolvePreferredSignedUrl).not.toHaveBeenCalled();

      // REMOVED + account.avatarMedia -> luôn trả null
      const { service: svcRemoved } = makeStatefulService({
        targetOverrides: {
          status: MemberStatus.REMOVED,
          portraitMediaId: null,
          portraitMedia: null,
          account: baseAccount,
        },
        viewerBranchId: branchA,
        media: { resolvePreferredSignedUrl },
      });
      const detailRemoved = await svcRemoved.getProfileDetail(clanHeadUser, targetId);
      expect(detailRemoved.portraitUrl).toBeNull();
    });
  });

  describe('UC-41: Xuất & Ẩn/ẩn danh dữ liệu cá nhân (T41-1..T41-6)', () => {
    function makePrivacyExportMocks(options?: {
      profileStatus?: MemberStatus;
      activeRoles?: Array<{ type: RoleType; clanId: string; branchId: string | null }>;
    }) {
      const profileStatus = options?.profileStatus ?? MemberStatus.ALIVE;
      const activeRoles = options?.activeRoles ?? [];
      const baseProfile = {
        ...createBaseTarget(),
        status: profileStatus,
        phone: '0909123456',
        email: 'an.nguyen@giapha.vn',
        address: '123 Lê Lợi',
        hometown: 'Nam Định',
        bio: 'Tiểu sử thử nghiệm',
        birthDate: new Date('1995-03-10T00:00:00.000Z'),
        clan: { id: clanId, name: 'Họ Nguyễn', clanCode: 'CLAN-01' },
        branch: { name: 'Chi Trưởng' },
        privacy: null,
        createdAt: now,
        updatedAt: now,
      };
      const accountRecord = {
        id: 'acc-owner',
        accountCode: 'ACC00010',
        displayName: 'Nguyễn Văn An',
        phone: '0909123456',
        email: 'an.nguyen@giapha.vn',
        authType: 'LOCAL',
        status: 'ACTIVE',
        gender: Gender.MALE,
        birthDate: new Date('1995-03-10T00:00:00.000Z'),
        createdAt: now,
      };
      const audit = { log: jest.fn().mockResolvedValue(undefined) };
      const roleFindFirst = jest.fn().mockImplementation(async ({ where }: { where: { type?: RoleType } }) => {
        if (!where?.type) return activeRoles[0] ?? null;
        return activeRoles.find((r) => r.type === where.type) ?? null;
      });
      const roleUpdateMany = jest.fn().mockResolvedValue({ count: activeRoles.length });
      const profileUpdateMany = jest.fn().mockResolvedValue({ count: 1 });
      const accountUpdate = jest.fn().mockResolvedValue({ ...accountRecord, status: 'LOCKED' });
      const profileDelete = jest.fn();
      const relationshipDeleteMany = jest.fn();
      const fundTxDeleteMany = jest.fn();
      const auditDeleteMany = jest.fn();

      const tx = {
        $executeRaw: jest.fn().mockResolvedValue(1),
        memberProfile: {
          findUnique: jest.fn().mockResolvedValue(baseProfile),
          updateMany: profileUpdateMany,
          delete: profileDelete,
        },
        roleAssignment: {
          findFirst: roleFindFirst,
          updateMany: roleUpdateMany,
        },
        account: {
          update: accountUpdate,
        },
        relationship: { deleteMany: relationshipDeleteMany },
        fundTransaction: { deleteMany: fundTxDeleteMany },
        auditLog: { deleteMany: auditDeleteMany },
      };

      const prisma = {
        $transaction: jest.fn((fn: (client: typeof tx) => unknown) => fn(tx)),
        memberProfile: {
          findUnique: jest.fn().mockResolvedValue(baseProfile),
        },
        account: {
          findUnique: jest.fn().mockResolvedValue(accountRecord),
        },
        roleAssignment: {
          findMany: jest.fn().mockResolvedValue(
            activeRoles.map((r) => ({ ...r, validFrom: now, validTo: null })),
          ),
        },
        post: { count: jest.fn().mockResolvedValue(3) },
        comment: { count: jest.fn().mockResolvedValue(5) },
        contributionRequest: { count: jest.fn().mockResolvedValue(2) },
      } as unknown as PrismaService;

      const service = new ProfileService(
        prisma,
        new PolicyService(),
        audit as unknown as AuditService,
      );

      return {
        service,
        audit,
        roleUpdateMany,
        profileUpdateMany,
        accountUpdate,
        profileDelete,
        relationshipDeleteMany,
        fundTxDeleteMany,
        auditDeleteMany,
      };
    }

    it('T41-1: chủ hồ sơ xuất dữ liệu cá nhân của chính mình (không lộ mật khẩu) và ghi audit', async () => {
      const { service, audit } = makePrivacyExportMocks();
      const result = await service.exportMyPersonalData(ownerUser);

      expect(result.profile.id).toBe(targetId);
      expect(result.account?.id).toBe('acc-owner');
      expect((result.account as Record<string, unknown>)['passwordHash']).toBeUndefined();
      expect(result.privacy.phoneScope).toBe(VisibilityScope.BRANCH);
      expect(result.summary).toEqual({ postCount: 3, commentCount: 5, contributionCount: 2 });
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: 'acc-owner',
          action: 'EXPORT_PERSONAL_DATA',
          entityId: targetId,
        }),
      );
    });

    it('T41-2: chặn xuất dữ liệu cá nhân của người khác hoặc tài khoản chưa liên kết (403)', async () => {
      const { service } = makePrivacyExportMocks();

      await expect(
        service.exportMyPersonalData(ownerUser, { profileId: viewerProfileId }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.exportMyPersonalData(unlinkedUser)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('T41-3: ẩn danh dữ liệu cá nhân thành viên thường mà KHÔNG xóa cứng cây/quỹ/audit', async () => {
      const {
        service,
        audit,
        profileUpdateMany,
        accountUpdate,
        profileDelete,
        relationshipDeleteMany,
        fundTxDeleteMany,
        auditDeleteMany,
      } = makePrivacyExportMocks();

      await expect(
        service.anonymizeMyPersonalData(ownerUser, { confirm: false }),
      ).rejects.toBeInstanceOf(BadRequestException);

      const res = await service.anonymizeMyPersonalData(ownerUser, {
        confirm: true,
        reason: 'Rời khỏi nền tảng',
      });

      expect(res.profileStatus).toBe(MemberStatus.REMOVED);
      expect(res.accountStatus).toBe('LOCKED');
      expect(res.preservedRecords).toEqual({
        genealogyNodeAndEdges: true,
        financialTransactions: true,
        auditLogs: true,
      });
      expect(profileUpdateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: MemberStatus.REMOVED,
            fullName: 'Khuyết danh',
            phone: null,
            email: null,
            address: null,
            hometown: null,
            bio: null,
          }),
        }),
      );
      expect(accountUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: 'LOCKED',
            email: null,
            sessionVersion: { increment: 1 },
          }),
        }),
      );
      expect(profileDelete).not.toHaveBeenCalled();
      expect(relationshipDeleteMany).not.toHaveBeenCalled();
      expect(fundTxDeleteMany).not.toHaveBeenCalled();
      expect(auditDeleteMany).not.toHaveBeenCalled();
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: 'acc-owner',
          action: 'ANONYMIZE_PERSONAL_DATA',
          entityId: targetId,
        }),
      );
    });

    it('T41-5: Trưởng họ đang đương nhiệm tự yêu cầu xóa bị chặn 409 Conflict', async () => {
      const { service, profileUpdateMany, accountUpdate, roleUpdateMany } = makePrivacyExportMocks({
        activeRoles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }],
      });

      await expect(
        service.anonymizeMyPersonalData(ownerUser, { confirm: true }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(profileUpdateMany).not.toHaveBeenCalled();
      expect(accountUpdate).not.toHaveBeenCalled();
      expect(roleUpdateMany).not.toHaveBeenCalled();
    });

    it('T41-6: Trưởng chi ẩn danh sẽ đóng vai trò BRANCH_HEAD, khóa tài khoản và tăng sessionVersion', async () => {
      const { service, roleUpdateMany, accountUpdate } = makePrivacyExportMocks({
        activeRoles: [{ type: RoleType.BRANCH_HEAD, clanId, branchId: branchA }],
      });

      const res = await service.anonymizeMyPersonalData(ownerUser, { confirm: true });

      expect(res.revokedRoleCount).toBe(1);
      expect(roleUpdateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ validTo: expect.any(Date) }),
        }),
      );
      expect(accountUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: 'LOCKED',
            sessionVersion: { increment: 1 },
          }),
        }),
      );
    });
  });
});
