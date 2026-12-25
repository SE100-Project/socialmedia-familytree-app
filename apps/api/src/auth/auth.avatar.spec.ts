import 'reflect-metadata';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { MediaKind, MediaStatus, MemberStatus } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { MediaService } from '../media/media.service';
import { PrismaService } from '../prisma/prisma.service';
import { AuthController } from './auth.controller';
import { AuthUser } from './auth.guard';
import { AuthService } from './auth.service';
import { UpdateAvatarDto } from './dto';
import { LoginRateLimitService } from './login-rate-limit.service';
import { TokenRevocationService } from './token-revocation.service';

describe('Account Avatar (PATCH /api/auth/me/avatar & GET /api/auth/me)', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const otherUserId = '22222222-2222-4222-8222-222222222222';
  const validMediaId = '33333333-3333-4333-8333-333333333333';

  function createSut(options?: {
    account?: Record<string, unknown> | null;
    mediaAsset?: Record<string, unknown> | null;
    mediaUsage?: { profilePortrait?: { id: string } | null; _count?: { attachments: number } } | null;
    pendingProfileRequestCount?: number;
    resolveSignedUrls?: jest.Mock;
  }) {
    const prismaMock = {
      account: {
        findUnique: jest.fn().mockResolvedValue(
          options?.account !== undefined
            ? options.account
            : { id: userId, status: 'ACTIVE', avatarMedia: null, profile: null },
        ),
        update: jest.fn().mockResolvedValue({ id: userId }),
      },
      mediaAsset: {
        findUnique: jest.fn().mockResolvedValue(
          options?.mediaUsage !== undefined
            ? options.mediaUsage
            : { profilePortrait: null, _count: { attachments: 0 } },
        ),
      },
      profileUpdateRequest: {
        count: jest.fn().mockResolvedValue(options?.pendingProfileRequestCount ?? 0),
      },
      $queryRaw: jest.fn().mockResolvedValue(options?.mediaAsset ? [options.mediaAsset] : []),
      $transaction: jest.fn(),
    };
    prismaMock.$transaction.mockImplementation((cb: (tx: typeof prismaMock) => Promise<unknown>) =>
      cb(prismaMock),
    );
    const prisma = prismaMock as unknown as PrismaService;

    const media = {
      resolveSignedUrls:
        options?.resolveSignedUrls ??
        jest.fn().mockResolvedValue({
          url: 'https://signed.local/original.jpg',
          thumbnailUrl: 'https://signed.local/thumb.webp',
          expiresInSeconds: 1800,
        }),
    } as unknown as MediaService;

    const config = {
      get: jest.fn().mockReturnValue('test-totp-secret-key'),
      getOrThrow: jest.fn().mockReturnValue('test-jwt-secret'),
    } as unknown as ConfigService;

    const service = new AuthService(
      prisma,
      {} as JwtService,
      config,
      {} as TokenRevocationService,
      {} as LoginRateLimitService,
      media,
    );
    const controller = new AuthController(service);

    return { prisma, media, service, controller };
  }

  describe('UpdateAvatarDto validation', () => {
    it('từ chối body rỗng {} (mediaId === undefined) và chuỗi không phải UUID', async () => {
      const emptyDto = plainToInstance(UpdateAvatarDto, {});
      const emptyErrors = await validate(emptyDto);
      expect(emptyErrors.length).toBeGreaterThan(0);

      const invalidDto = plainToInstance(UpdateAvatarDto, { mediaId: 'khong-phai-uuid' });
      const invalidErrors = await validate(invalidDto);
      expect(invalidErrors.length).toBeGreaterThan(0);
    });

    it('chấp nhận UUID hợp lệ hoặc null tường minh', async () => {
      const nullDto = plainToInstance(UpdateAvatarDto, { mediaId: null });
      expect(await validate(nullDto)).toHaveLength(0);

      const uuidDto = plainToInstance(UpdateAvatarDto, { mediaId: validMediaId });
      expect(await validate(uuidDto)).toHaveLength(0);
    });
  });

  describe('PATCH /api/auth/me/avatar', () => {
    it('cập nhật ảnh đại diện thành công khi ảnh là IMAGE, READY và thuộc người dùng hiện tại', async () => {
      const { prisma, media, service } = createSut({
        mediaAsset: {
          id: validMediaId,
          uploaderId: userId,
          kind: MediaKind.IMAGE,
          status: MediaStatus.READY,
          storageKey: 'avatars/u1.jpg',
          thumbnailKey: 'avatars/u1.thumb.webp',
        },
      });

      const res = await service.updateAvatar(userId, { mediaId: validMediaId });

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
      expect(prisma.account.update).toHaveBeenCalledWith({
        where: { id: userId },
        data: { avatarMediaId: validMediaId },
      });
      expect(media.resolveSignedUrls).toHaveBeenCalledTimes(1);
      expect(res).toEqual({
        success: true,
        message: 'Đã cập nhật ảnh đại diện tài khoản',
        data: {
          avatarMediaId: validMediaId,
          avatarUrl: 'https://signed.local/thumb.webp',
        },
      });
    });

    it('gỡ ảnh đại diện thành công khi truyền tường minh mediaId: null', async () => {
      const { prisma, service } = createSut();

      const res = await service.updateAvatar(userId, { mediaId: null });

      expect(prisma.account.update).toHaveBeenCalledWith({
        where: { id: userId },
        data: { avatarMediaId: null },
      });
      expect(res).toEqual({
        success: true,
        message: 'Đã gỡ ảnh đại diện tài khoản',
        data: { avatarMediaId: null, avatarUrl: null },
      });
    });

    it('trả 400 khi thiếu trường mediaId (undefined)', async () => {
      const { prisma, service } = createSut();

      await expect(
        service.updateAvatar(userId, {} as UpdateAvatarDto),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.account.update).not.toHaveBeenCalled();
    });

    it('chặn 403 khi dùng mediaId do tài khoản khác tải lên', async () => {
      const { prisma, service } = createSut({
        mediaAsset: {
          id: validMediaId,
          uploaderId: otherUserId,
          kind: MediaKind.IMAGE,
          status: MediaStatus.READY,
          storageKey: 'avatars/other.jpg',
          thumbnailKey: null,
        },
      });

      await expect(service.updateAvatar(userId, { mediaId: validMediaId })).rejects.toThrow(
        ForbiddenException,
      );
      expect(prisma.account.update).not.toHaveBeenCalled();
    });

    it('chặn 400 khi tệp là VIDEO hoặc chưa READY (PENDING) hoặc không tồn tại', async () => {
      const videoSut = createSut({
        mediaAsset: {
          id: validMediaId,
          uploaderId: userId,
          kind: MediaKind.VIDEO,
          status: MediaStatus.READY,
          storageKey: 'videos/v1.mp4',
          thumbnailKey: null,
        },
      });
      await expect(
        videoSut.service.updateAvatar(userId, { mediaId: validMediaId }),
      ).rejects.toThrow(BadRequestException);

      const pendingSut = createSut({
        mediaAsset: {
          id: validMediaId,
          uploaderId: userId,
          kind: MediaKind.IMAGE,
          status: MediaStatus.PENDING,
          storageKey: 'avatars/pending.jpg',
          thumbnailKey: null,
        },
      });
      await expect(
        pendingSut.service.updateAvatar(userId, { mediaId: validMediaId }),
      ).rejects.toThrow(BadRequestException);

      const missingSut = createSut({ mediaAsset: null });
      await expect(
        missingSut.service.updateAvatar(userId, { mediaId: validMediaId }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('GET /api/auth/me (getAccountAvatarUrls)', () => {
    const authUser: AuthUser = {
      id: userId,
      accountCode: 'ACC-001',
      displayName: 'Nguyễn Văn A',
      phone: '0901000001',
      email: 'a@example.com',
      status: 'ACTIVE',
      profileId: 'prof-1',
      clanId: 'clan-1',
      profileLinks: [{ clanId: 'clan-1', profileId: 'prof-1' }],
      roles: [],
    };

    it('trả về cả avatarUrl và portraitUrl độc lập nhau trong GET /auth/me', async () => {
      const resolveSignedUrls = jest.fn().mockImplementation(async (asset: { storageKey: string }) => ({
        url: `https://signed.local/${asset.storageKey}`,
        thumbnailUrl: `https://signed.local/thumb-${asset.storageKey}`,
        expiresInSeconds: 1800,
      }));

      const { controller } = createSut({
        account: {
          avatarMedia: { storageKey: 'avatar.jpg', thumbnailKey: 'avatar.webp', status: MediaStatus.READY },
          profile: {
            status: MemberStatus.ALIVE,
            portraitMedia: {
              storageKey: 'portrait.jpg',
              thumbnailKey: 'portrait.webp',
              status: MediaStatus.READY,
            },
          },
        },
        resolveSignedUrls,
      });

      const me = await controller.me(authUser);
      expect(me.avatarUrl).toBe('https://signed.local/thumb-avatar.jpg');
      expect(me.portraitUrl).toBe('https://signed.local/thumb-portrait.jpg');
    });

    it('ẩn cả avatarUrl và portraitUrl về null khi hồ sơ REMOVED (BR-13)', async () => {
      const resolveSignedUrls = jest.fn();
      const { controller } = createSut({
        account: {
          avatarMedia: { storageKey: 'avatar.jpg', thumbnailKey: 'avatar.webp', status: MediaStatus.READY },
          profile: {
            status: MemberStatus.REMOVED,
            portraitMedia: {
              storageKey: 'portrait.jpg',
              thumbnailKey: 'portrait.webp',
              status: MediaStatus.READY,
            },
          },
        },
        resolveSignedUrls,
      });

      const me = await controller.me(authUser);
      expect(me.avatarUrl).toBeNull();
      expect(me.portraitUrl).toBeNull();
      expect(resolveSignedUrls).not.toHaveBeenCalled();
    });

    it('trả null và không ném 500 khi Storage/MinIO gặp lỗi lúc ký URL', async () => {
      const resolveSignedUrls = jest.fn().mockRejectedValue(new Error('Storage unreachable'));
      const { controller } = createSut({
        account: {
          avatarMedia: { storageKey: 'avatar.jpg', thumbnailKey: 'avatar.webp', status: MediaStatus.READY },
          profile: {
            status: MemberStatus.ALIVE,
            portraitMedia: {
              storageKey: 'portrait.jpg',
              thumbnailKey: 'portrait.webp',
              status: MediaStatus.READY,
            },
          },
        },
        resolveSignedUrls,
      });

      const me = await controller.me(authUser);
      expect(me.id).toBe(userId);
      expect(me.avatarUrl).toBeNull();
      expect(me.portraitUrl).toBeNull();
    });

    it('chặn 409 Conflict khi mediaId đang dùng làm chân dung hồ sơ, đính kèm bài viết hoặc nằm trong đề nghị chờ duyệt', async () => {
      const readyImg = {
        id: validMediaId,
        uploaderId: userId,
        kind: MediaKind.IMAGE,
        status: MediaStatus.READY,
        storageKey: 'avatar.jpg',
        thumbnailKey: 'avatar.webp',
      };

      const withPortrait = createSut({
        mediaAsset: readyImg,
        mediaUsage: { profilePortrait: { id: 'prof-1' }, _count: { attachments: 0 } },
      });
      await expect(
        withPortrait.service.updateAvatar(userId, { mediaId: validMediaId }),
      ).rejects.toThrow(ConflictException);

      const withAttachment = createSut({
        mediaAsset: readyImg,
        mediaUsage: { profilePortrait: null, _count: { attachments: 1 } },
      });
      await expect(
        withAttachment.service.updateAvatar(userId, { mediaId: validMediaId }),
      ).rejects.toThrow(ConflictException);

      const withPendingReq = createSut({
        mediaAsset: readyImg,
        pendingProfileRequestCount: 1,
      });
      await expect(
        withPendingReq.service.updateAvatar(userId, { mediaId: validMediaId }),
      ).rejects.toThrow(ConflictException);
    });
  });
});
