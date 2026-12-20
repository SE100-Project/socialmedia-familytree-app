import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  CalendarType,
  Gender,
  MemberStatus,
  RelationType,
  RoleType,
  VisibilityScope,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { PrismaService } from '../prisma/prisma.service';
import { evaluateSensitiveField } from './profile-privacy.mapper';
import { ProfileService } from './profile.service';

describe('ProfileService Privacy & Search (B3-03 / UC-17, UC-18)', () => {
  const clanId = '11111111-1111-4111-8111-111111111111';
  const otherClanId = '99999999-9999-4999-8999-999999999999';
  const branchA = '22222222-2222-4222-8222-222222222222';
  const branchB = '33333333-3333-4333-8333-333333333333';
  const targetId = '44444444-4444-4444-8444-444444444444';
  const viewerProfileId = '55555555-5555-4555-8555-555555555555';
  const fatherId = '66666666-6666-4666-8666-666666666666';
  const motherId = '66666666-6666-4666-8666-666666666667';
  const spouseId = '77777777-7777-4777-8777-777777777777';
  const childId = '88888888-8888-4888-8888-888888888888';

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

  const baseTarget = {
    id: targetId,
    clanId,
    branchId: branchA,
    accountId: 'acc-owner',
    fullName: 'Nguyễn Văn An',
    gender: Gender.MALE,
    bio: 'Kỹ sư xây dựng tại TP.HCM',
    birthDate: new Date('1980-05-10T00:00:00.000Z'),
    deathDate: null,
    deathCalendar: null,
    status: MemberStatus.ALIVE,
    generation: 3,
    createdAt: now,
    updatedAt: now,
    branch: { name: 'Chi Trưởng' },
    account: { id: 'acc-owner', phone: '0909123456' },
    privacy: {
      phoneScope: VisibilityScope.BRANCH,
      addressScope: VisibilityScope.PRIVATE,
    },
  };

  function makeService(opts: {
    targetProfile?: Record<string, unknown> | null;
    listRows?: Array<Record<string, unknown>>;
    viewerBranchId?: string | null;
    relationships?: unknown[];
  }) {
    const findManyMock = jest.fn().mockResolvedValue(opts.listRows ?? []);
    const prisma = {
      memberProfile: {
        findUnique: jest.fn().mockImplementation(async ({ where }: { where: { id: string } }) => {
          if (where.id === targetId) return opts.targetProfile ?? null;
          if (where.id === viewerProfileId) {
            return { id: viewerProfileId, branchId: opts.viewerBranchId ?? null };
          }
          return null;
        }),
        findMany: findManyMock,
      },
      relationship: {
        findMany: jest.fn().mockResolvedValue(opts.relationships ?? []),
      },
    } as unknown as PrismaService;

    const audit = { log: jest.fn() } as unknown as AuditService;
    return { service: new ProfileService(prisma, new PolicyService(), audit), findManyMock };
  }

  // ───────────────────────── Ma trận quyền xem (UC-18) ─────────────────────────

  describe('Ma trận quyền xem trên GET /api/profiles/:id và GET /api/profiles/:id/detail', () => {
    it('chủ hồ sơ xem được đầy đủ cả trường PRIVATE và BRANCH', async () => {
      const { service } = makeService({ targetProfile: baseTarget, viewerBranchId: branchA });

      const profile = await service.getProfileById(ownerUser, targetId);
      expect(profile.isOwner).toBe(true);
      expect(profile.contact.phone).toMatchObject({
        state: 'VISIBLE',
        value: '0909123456',
        isPrivate: false,
      });
      expect(profile.contact.address).toMatchObject({
        state: 'NOT_PROVIDED',
        value: null,
        isPrivate: false,
      });
      expect('accountId' in profile).toBe(false);
      expect(profile.hasAccount).toBe(true);
      expect(profile.updatedAt).toEqual(now);

      const detail = await service.getProfileDetail(ownerUser, targetId);
      expect(detail.isOwner).toBe(true);
      expect(detail.contact.phone.value).toBe('0909123456');
      expect(detail.contact.address.state).toBe('NOT_PROVIDED');
    });

    it('Trưởng họ (isClanHead) dù ở chi khác vẫn xem được đầy đủ cả trường PRIVATE và BRANCH', async () => {
      const { service } = makeService({ targetProfile: baseTarget, viewerBranchId: branchB });

      const profile = await service.getProfileById(clanHeadUser, targetId);
      expect(profile.isOwner).toBe(false);
      expect(profile.contact.phone).toMatchObject({
        state: 'VISIBLE',
        value: '0909123456',
        isPrivate: false,
      });
      expect(profile.contact.address).toMatchObject({
        state: 'NOT_PROVIDED',
        value: null,
        isPrivate: false,
      });

      const detail = await service.getProfileDetail(clanHeadUser, targetId);
      expect(detail.contact.phone.value).toBe('0909123456');
      expect(detail.contact.address.state).toBe('NOT_PROVIDED');
    });

    it('Trưởng chi của chi đó xem được BRANCH và CLAN nhưng bị che trường PRIVATE (không rò rỉ giá trị thật)', async () => {
      const { service } = makeService({ targetProfile: baseTarget, viewerBranchId: branchB });

      const profile = await service.getProfileById(branchHeadAUser, targetId);
      expect(profile.contact.phone).toMatchObject({
        state: 'VISIBLE',
        value: '0909123456',
        isPrivate: false,
      });
      expect(profile.contact.address).toMatchObject({
        state: 'HIDDEN_BY_PRIVACY',
        value: null,
        isPrivate: true,
      });
    });

    it('thành viên cùng chi xem được BRANCH và CLAN nhưng bị che trường PRIVATE', async () => {
      const { service } = makeService({ targetProfile: baseTarget, viewerBranchId: branchA });

      const profile = await service.getProfileById(sameBranchUser, targetId);
      expect(profile.contact.phone).toMatchObject({
        state: 'VISIBLE',
        value: '0909123456',
        isPrivate: false,
      });
      expect(profile.contact.address).toMatchObject({
        state: 'HIDDEN_BY_PRIVACY',
        value: null,
        isPrivate: true,
      });

      const detail = await service.getProfileDetail(sameBranchUser, targetId);
      expect(detail.contact.phone.state).toBe('VISIBLE');
      expect(detail.contact.phone.value).toBe('0909123456');
      expect(detail.contact.address.state).toBe('HIDDEN_BY_PRIVACY');
      expect(detail.contact.address.value).toBeNull();
    });

    it('thành viên khác chi chỉ xem được trường CLAN, bị che cả BRANCH lẫn PRIVATE', async () => {
      const clanPhoneTarget = {
        ...baseTarget,
        privacy: {
          phoneScope: VisibilityScope.CLAN,
          addressScope: VisibilityScope.BRANCH,
        },
      };
      const { service: svcClan } = makeService({
        targetProfile: clanPhoneTarget,
        viewerBranchId: branchB,
      });
      const resClan = await svcClan.getProfileById(otherBranchUser, targetId);
      expect(resClan.contact.phone).toMatchObject({
        state: 'VISIBLE',
        value: '0909123456',
        isPrivate: false,
      });
      expect(resClan.contact.address).toMatchObject({
        state: 'HIDDEN_BY_PRIVACY',
        value: null,
        isPrivate: true,
      });

      // Khi phoneScope = BRANCH và addressScope = PRIVATE => cả hai đều bị che với thành viên khác chi
      const { service: svcHidden } = makeService({
        targetProfile: baseTarget,
        viewerBranchId: branchB,
      });
      const resHidden = await svcHidden.getProfileById(otherBranchUser, targetId);
      expect(resHidden.contact.phone).toMatchObject({
        state: 'HIDDEN_BY_PRIVACY',
        value: null,
        isPrivate: true,
      });
      expect(resHidden.contact.address).toMatchObject({
        state: 'HIDDEN_BY_PRIVACY',
        value: null,
        isPrivate: true,
      });
      expect(JSON.stringify(resHidden)).not.toContain('0909123456');
    });

    it('từ chối tài khoản chưa liên kết hồ sơ (403) và hồ sơ khác dòng họ (404)', async () => {
      const { service } = makeService({ targetProfile: baseTarget, viewerBranchId: branchA });
      await expect(service.getProfileById(unlinkedUser, targetId)).rejects.toThrow(
        ForbiddenException,
      );
      await expect(service.getProfileDetail(unlinkedUser, targetId)).rejects.toThrow(
        ForbiddenException,
      );
      await expect(service.listProfiles(unlinkedUser, {})).rejects.toThrow(ForbiddenException);

      const { service: otherClanSvc } = makeService({
        targetProfile: { ...baseTarget, clanId: otherClanId },
        viewerBranchId: branchA,
      });
      await expect(otherClanSvc.getProfileById(clanHeadUser, targetId)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  // ───────────────────────── Hồ sơ Khuyết danh & Quan hệ trực hệ ─────────────────────────

  describe('Hồ sơ Khuyết danh (REMOVED / BR-13) và quan hệ trực hệ', () => {
    it('che toàn bộ thông tin cá nhân của hồ sơ REMOVED (kể cả với Trưởng họ) nhưng giữ ID, chi, thế hệ và quan hệ trực hệ', async () => {
      const removedTarget = { ...baseTarget, status: MemberStatus.REMOVED };
      const { service } = makeService({
        targetProfile: removedTarget,
        viewerBranchId: branchA,
        relationships: [
          {
            type: RelationType.PARENT_CHILD,
            fromId: fatherId,
            toId: targetId,
            from: {
              id: fatherId,
              fullName: 'Cụ Nguyễn Phúc Thịnh',
              gender: Gender.MALE,
              status: MemberStatus.DECEASED,
              generation: 2,
              branchId: branchA,
              branch: { name: 'Chi Trưởng' },
            },
            to: removedTarget,
          },
          {
            type: RelationType.PARENT_CHILD,
            fromId: motherId,
            toId: targetId,
            from: {
              id: motherId,
              fullName: 'Bà Bị Xóa Mềm',
              gender: Gender.FEMALE,
              status: MemberStatus.REMOVED,
              generation: 2,
              branchId: branchA,
              branch: { name: 'Chi Trưởng' },
            },
            to: removedTarget,
          },
          {
            type: RelationType.SPOUSE,
            fromId: targetId,
            toId: spouseId,
            from: removedTarget,
            to: {
              id: spouseId,
              fullName: 'Hoàng Thị Cúc',
              gender: Gender.FEMALE,
              status: MemberStatus.ALIVE,
              generation: 3,
              branchId: branchA,
              branch: { name: 'Chi Trưởng' },
            },
          },
          {
            type: RelationType.PARENT_CHILD,
            fromId: targetId,
            toId: childId,
            from: removedTarget,
            to: {
              id: childId,
              fullName: 'Nguyễn Văn Dũng',
              gender: Gender.MALE,
              status: MemberStatus.ALIVE,
              generation: 4,
              branchId: branchA,
              branch: { name: 'Chi Trưởng' },
            },
          },
        ],
      });

      const res = await service.getProfileById(clanHeadUser, targetId);

      expect(res.id).toBe(targetId);
      expect(res.status).toBe(MemberStatus.REMOVED);
      expect(res.isAnonymous).toBe(true);
      expect(res.isOwner).toBe(false);
      expect(res.fullName).toBe('Khuyết danh');
      expect(res.displayName).toBe('Khuyết danh');
      expect(res.generation).toBe(3);
      expect(res.branchId).toBe(branchA);
      expect(res.branchName).toBe('Chi Trưởng');
      expect(res.gender).toBeNull();
      expect(res.bio).toBeNull();
      expect(res.birthDate).toBeNull();
      expect(res.deathDate).toBeNull();
      expect(res.deathCalendar).toBeNull();
      expect('accountId' in res).toBe(false);
      expect(res.hasAccount).toBe(false);
      expect(res.contact.phone.value).toBeNull();
      expect(res.contact.address.value).toBeNull();

      // Tuyệt đối không rò rỉ dữ liệu nhạy cảm của nút REMOVED trong JSON
      const rawJson = JSON.stringify(res);
      expect(rawJson).not.toContain('Nguyễn Văn An');
      expect(rawJson).not.toContain('Kỹ sư xây dựng');
      expect(rawJson).not.toContain('0909123456');
      expect(rawJson).not.toContain('Bà Bị Xóa Mềm');

      // Quan hệ trực hệ đầy đủ (cha, mẹ khuyết danh, vợ, con)
      expect(res.relations.parents).toHaveLength(2);
      expect(res.relations.parents[0]).toMatchObject({
        id: fatherId,
        displayName: 'Cụ Nguyễn Phúc Thịnh',
        gender: Gender.MALE,
        isAnonymous: false,
      });
      expect(res.relations.parents[1]).toMatchObject({
        id: motherId,
        displayName: 'Khuyết danh',
        gender: null,
        isAnonymous: true,
      });
      expect(res.relations.spouses).toHaveLength(1);
      expect(res.relations.spouses[0].displayName).toBe('Hoàng Thị Cúc');
      expect(res.relations.children).toHaveLength(1);
      expect(res.relations.children[0].displayName).toBe('Nguyễn Văn Dũng');
    });

    it('sinh sự kiện ngày giỗ cho hồ sơ đã mất', async () => {
      const { service } = makeService({
        targetProfile: {
          ...baseTarget,
          status: MemberStatus.DECEASED,
          deathDate: new Date('2020-08-15T00:00:00.000Z'),
          deathCalendar: CalendarType.LUNAR,
        },
        viewerBranchId: branchA,
      });

      const detail = await service.getProfileDetail(sameBranchUser, targetId);
      expect(detail.events).toHaveLength(1);
      expect(detail.events[0].dateLabel).toContain('15/08');
      expect(detail.events[0].dateLabel).toContain('Âm lịch');
    });
  });

  // ───────────────────────── Tìm kiếm GET /api/profiles (UC-17) ─────────────────────────

  describe('GET /api/profiles — lọc riêng tư & khuyết danh trong kết quả tìm kiếm', () => {
    const removedRow = {
      ...baseTarget,
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      fullName: 'Tên Bí Mật Đã Xóa',
      bio: 'Tiểu sử bí mật',
      status: MemberStatus.REMOVED,
      account: { id: 'acc-rem', phone: '0999888777' },
    };

    it('áp dụng ma trận quyền riêng tư trên từng item trong { items, nextCursor } và không rò rỉ SĐT qua API tìm kiếm', async () => {
      const { service } = makeService({
        listRows: [baseTarget, removedRow],
        viewerBranchId: branchB,
      });

      // Thành viên khác chi: SĐT BRANCH và địa chỉ PRIVATE đều bị che; hồ sơ REMOVED ẩn danh hoàn toàn
      const otherBranchRes = await service.listProfiles(otherBranchUser, { limit: 20 });
      expect(otherBranchRes.items).toHaveLength(2);
      expect(otherBranchRes.nextCursor).toBeNull();
      expect(otherBranchRes.items[0].contact.phone).toMatchObject({
        state: 'HIDDEN_BY_PRIVACY',
        value: null,
        isPrivate: true,
      });
      expect(otherBranchRes.items[0].contact.address).toMatchObject({
        state: 'HIDDEN_BY_PRIVACY',
        value: null,
        isPrivate: true,
      });
      expect(otherBranchRes.items[1]).toMatchObject({
        id: removedRow.id,
        fullName: 'Khuyết danh',
        displayName: 'Khuyết danh',
        isAnonymous: true,
        gender: null,
        bio: null,
        hasAccount: false,
      });
      expect('accountId' in otherBranchRes.items[0]).toBe(false);
      expect('accountId' in otherBranchRes.items[1]).toBe(false);

      const serialized = JSON.stringify(otherBranchRes);
      expect(serialized).not.toContain('0909123456');
      expect(serialized).not.toContain('0999888777');
      expect(serialized).not.toContain('Tên Bí Mật Đã Xóa');
      expect(serialized).not.toContain('Tiểu sử bí mật');
      expect(serialized).not.toContain('acc-owner');

      // Trưởng họ: xem được SĐT của hồ sơ bình thường, nhưng hồ sơ REMOVED vẫn ẩn danh
      const clanHeadRes = await service.listProfiles(clanHeadUser, { limit: 20 });
      expect(clanHeadRes.items[0].contact.phone.value).toBe('0909123456');
      expect(clanHeadRes.items[0].contact.address.state).toBe('NOT_PROVIDED');
      expect(clanHeadRes.items[1].fullName).toBe('Khuyết danh');
      expect(clanHeadRes.items[1].contact.phone.value).toBeNull();
    });

    it('loại trừ hồ sơ REMOVED khỏi truy vấn tìm theo tên (search) và chặn status=REMOVED đi kèm search để không dò được tên thật', async () => {
      const { service, findManyMock } = makeService({
        listRows: [baseTarget],
        viewerBranchId: branchA,
      });

      await service.listProfiles(sameBranchUser, {
        search: 'Nguyễn',
        generation: 3,
        branchId: branchA,
      });

      expect(findManyMock).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            clanId,
            branchId: branchA,
            generation: 3,
            status: { not: MemberStatus.REMOVED },
            fullName: { contains: 'Nguyễn', mode: 'insensitive' },
          }),
        }),
      );

      findManyMock.mockClear();
      await expect(
        service.listProfiles(clanHeadUser, {
          status: MemberStatus.REMOVED,
          search: 'Tên Bí Mật',
        }),
      ).rejects.toThrow(BadRequestException);
      expect(findManyMock).not.toHaveBeenCalled();

      // Vẫn cho phép lọc status=ALIVE kết hợp search bình thường
      await service.listProfiles(sameBranchUser, {
        status: MemberStatus.ALIVE,
        search: 'Nguyễn',
      });
      expect(findManyMock).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: MemberStatus.ALIVE,
            fullName: { contains: 'Nguyễn', mode: 'insensitive' },
          }),
        }),
      );
    });

    it('evaluateSensitiveField luôn kiểm tra quyền xem trước khi kiểm tra giá trị rỗng', () => {
      const viewerCtx = {
        user: otherBranchUser,
        clanId,
        viewerBranchId: branchB,
        policy: new PolicyService(),
      };
      const hiddenEmpty = evaluateSensitiveField(
        null,
        VisibilityScope.PRIVATE,
        branchA,
        false,
        true,
        viewerCtx,
      );
      expect(hiddenEmpty).toMatchObject({
        state: 'HIDDEN_BY_PRIVACY',
        value: null,
        isPrivate: true,
      });

      const hiddenNonEmpty = evaluateSensitiveField(
        '123 Lê Lợi, Q.1',
        VisibilityScope.PRIVATE,
        branchA,
        false,
        true,
        viewerCtx,
      );
      expect(hiddenNonEmpty).toMatchObject({
        state: 'HIDDEN_BY_PRIVACY',
        value: null,
        isPrivate: true,
      });
      expect(JSON.stringify(hiddenNonEmpty)).not.toContain('123 Lê Lợi');
    });
  });
});
