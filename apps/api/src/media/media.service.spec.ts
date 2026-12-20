import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ContentStatus, MediaKind, MediaStatus, MemberStatus, RoleType } from '@prisma/client';
import sharp from 'sharp';
import { AuthUser } from '../auth/auth.guard';
import { PrismaService } from '../prisma/prisma.service';
import { MAX_IMAGE_BYTES } from './dto';
import { MediaService } from './media.service';
import { StorageClient } from './storage.client';

function makeUser(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    id: 'acc-1',
    accountCode: 'ACC00001',
    displayName: 'Nguyễn Văn A',
    phone: '0901000001',
    email: null,
    status: 'ACTIVE',
    profileId: 'prof-1',
    clanId: 'clan-1',
    roles: [],
    profileLinks: [],
    ...overrides,
  } as AuthUser;
}

describe('MediaService', () => {
  let service: MediaService;
  let prisma: {
    mediaAsset: {
      create: jest.Mock;
      findUnique: jest.Mock;
      update: jest.Mock;
    };
    memberProfile: {
      findUnique: jest.Mock;
    };
  };
  let storage: {
    presignPutObject: jest.Mock;
    presignGetObject: jest.Mock;
    headObject: jest.Mock;
    getObjectBuffer: jest.Mock;
    putObjectBuffer: jest.Mock;
    deleteObject: jest.Mock;
  };

  beforeEach(() => {
    prisma = {
      mediaAsset: {
        create: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      memberProfile: {
        findUnique: jest.fn().mockResolvedValue({ branchId: 'branch-a' }),
      },
    };
    storage = {
      presignPutObject: jest.fn().mockResolvedValue('http://localhost:9000/signed-put'),
      presignGetObject: jest
        .fn()
        .mockImplementation(({ key }: { key: string }) =>
          Promise.resolve(`http://localhost:9000/signed-get/${key}`),
        ),
      headObject: jest.fn(),
      getObjectBuffer: jest.fn(),
      putObjectBuffer: jest.fn().mockResolvedValue(undefined),
      deleteObject: jest.fn().mockResolvedValue(undefined),
    };
    service = new MediaService(
      prisma as unknown as PrismaService,
      storage as unknown as StorageClient,
    );
  });

  describe('presignUpload', () => {
    it('tạo MediaAsset PENDING và trả Presigned PUT URL hợp lệ cho ảnh trong dòng họ', async () => {
      prisma.mediaAsset.create.mockImplementation(({ data }) => Promise.resolve(data));

      const res = await service.presignUpload(makeUser(), {
        fileName: 'avatar.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 102400,
        purpose: 'PORTRAIT',
      });

      expect(res.kind).toBe(MediaKind.IMAGE);
      expect(res.uploadUrl).toBe('http://localhost:9000/signed-put');
      expect(res.storageKey).toMatch(/^clans\/clan-1\/\d{4}-\d{2}\/.+\.jpg$/);
      expect(prisma.mediaAsset.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            clanId: 'clan-1',
            uploaderId: 'acc-1',
            status: MediaStatus.PENDING,
          }),
        }),
      );
    });

    it('chặn video cho mục đích AVATAR hoặc PORTRAIT', async () => {
      await expect(
        service.presignUpload(makeUser(), {
          fileName: 'clip.mp4',
          mimeType: 'video/mp4',
          sizeBytes: 1024 * 1024,
          purpose: 'PORTRAIT',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('chặn ảnh vượt quá giới hạn 5MB', async () => {
      await expect(
        service.presignUpload(makeUser(), {
          fileName: 'huge.png',
          mimeType: 'image/png',
          sizeBytes: MAX_IMAGE_BYTES + 1,
          purpose: 'POST_MEDIA',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('completeUpload', () => {
    it('báo lỗi 400 nếu tệp chưa thực sự tồn tại trên kho lưu trữ', async () => {
      prisma.mediaAsset.findUnique.mockResolvedValue({
        id: 'media-1',
        clanId: 'clan-1',
        uploaderId: 'acc-1',
        kind: MediaKind.IMAGE,
        status: MediaStatus.PENDING,
        storageKey: 'clans/clan-1/2026-12/media-1.jpg',
        fileName: 'a.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 1000,
      });
      storage.headObject.mockResolvedValue(null);

      await expect(service.completeUpload(makeUser(), 'media-1')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('chặn tệp giả mạo ảnh (không phải JPEG/PNG/WebP thật) và tự xóa object trên kho', async () => {
      prisma.mediaAsset.findUnique.mockResolvedValue({
        id: 'media-spoof',
        clanId: 'clan-1',
        uploaderId: 'acc-1',
        kind: MediaKind.IMAGE,
        status: MediaStatus.PENDING,
        storageKey: 'clans/clan-1/2026-12/media-spoof.jpg',
        fileName: 'fake.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 32,
      });
      storage.headObject.mockResolvedValue({ contentLength: 32, contentType: 'image/jpeg' });
      storage.getObjectBuffer.mockResolvedValue(Buffer.from('<script>alert(1)</script>'));

      await expect(service.completeUpload(makeUser(), 'media-spoof')).rejects.toThrow(
        BadRequestException,
      );
      expect(storage.deleteObject).toHaveBeenCalledWith('clans/clan-1/2026-12/media-spoof.jpg');
    });

    it('sinh thumbnail WebP bằng sharp, đánh dấu READY và trả URL đọc tạm thời', async () => {
      const tinyPng = await sharp({
        create: { width: 40, height: 40, channels: 3, background: { r: 120, g: 80, b: 40 } },
      })
        .png()
        .toBuffer();

      const pendingAsset = {
        id: 'media-2',
        clanId: 'clan-1',
        uploaderId: 'acc-1',
        kind: MediaKind.IMAGE,
        status: MediaStatus.PENDING,
        storageKey: 'clans/clan-1/2026-12/media-2.png',
        thumbnailKey: null,
        fileName: 'chan-dung.png',
        mimeType: 'image/png',
        sizeBytes: tinyPng.byteLength,
        width: null,
        height: null,
        durationSec: null,
        createdAt: new Date(),
      };
      prisma.mediaAsset.findUnique.mockResolvedValue(pendingAsset);
      storage.headObject.mockResolvedValue({
        contentLength: tinyPng.byteLength,
        contentType: 'image/png',
      });
      storage.getObjectBuffer.mockResolvedValue(tinyPng);
      prisma.mediaAsset.update.mockImplementation(({ data }) =>
        Promise.resolve({ ...pendingAsset, ...data }),
      );

      const res = await service.completeUpload(makeUser(), 'media-2', { purpose: 'PORTRAIT' });

      expect(res.status).toBe(MediaStatus.READY);
      expect(res.width).toBe(40);
      expect(res.height).toBe(40);
      expect(storage.putObjectBuffer).toHaveBeenCalledWith(
        'clans/clan-1/2026-12/media-2.thumb.webp',
        expect.any(Buffer),
        'image/webp',
      );
      expect(res.thumbnailUrl).toContain('media-2.thumb.webp');
    });
  });

  describe('getSignedDownloadUrl', () => {
    it('chặn thành viên khác dòng họ truy cập tệp nội bộ (403)', async () => {
      prisma.mediaAsset.findUnique.mockResolvedValue({
        id: 'media-3',
        clanId: 'clan-1',
        uploaderId: 'acc-1',
        kind: MediaKind.IMAGE,
        status: MediaStatus.READY,
        storageKey: 'clans/clan-1/2026-12/media-3.jpg',
        thumbnailKey: 'clans/clan-1/2026-12/media-3.thumb.webp',
        mimeType: 'image/jpeg',
        profilePortrait: null,
        accountAvatar: null,
      });

      await expect(
        service.getSignedDownloadUrl(
          makeUser({ id: 'acc-outsider', clanId: 'clan-other' }),
          'media-3',
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('chặn trả URL ảnh cho hồ sơ đã xóa mềm REMOVED (BR-13)', async () => {
      prisma.mediaAsset.findUnique.mockResolvedValue({
        id: 'media-4',
        clanId: 'clan-1',
        uploaderId: 'acc-1',
        kind: MediaKind.IMAGE,
        status: MediaStatus.READY,
        storageKey: 'clans/clan-1/2026-12/media-4.jpg',
        thumbnailKey: null,
        mimeType: 'image/jpeg',
        profilePortrait: { id: 'prof-removed', status: MemberStatus.REMOVED },
        accountAvatar: null,
      });

      await expect(
        service.getSignedDownloadUrl(makeUser({ id: 'acc-2', clanId: 'clan-1' }), 'media-4'),
      ).rejects.toThrow(NotFoundException);
    });

    it('cho phép thành viên cùng dòng họ lấy URL thumbnail WebP', async () => {
      prisma.mediaAsset.findUnique.mockResolvedValue({
        id: 'media-5',
        clanId: 'clan-1',
        uploaderId: 'acc-1',
        kind: MediaKind.IMAGE,
        status: MediaStatus.READY,
        storageKey: 'clans/clan-1/2026-12/media-5.jpg',
        thumbnailKey: 'clans/clan-1/2026-12/media-5.thumb.webp',
        mimeType: 'image/jpeg',
        profilePortrait: { id: 'prof-1', status: MemberStatus.ALIVE },
        accountAvatar: null,
      });

      const res = await service.getSignedDownloadUrl(
        makeUser({ id: 'acc-2', clanId: 'clan-1' }),
        'media-5',
        'thumb',
      );

      expect(res.mimeType).toBe('image/webp');
      expect(res.url).toContain('media-5.thumb.webp');
    });

    it('chặn truy cập trực tiếp ảnh đính kèm bài viết TRONG_CHI của chi khác (403) và bài đã ẩn/xóa (404) (B3-13)', async () => {
      prisma.memberProfile.findUnique.mockResolvedValue({ branchId: 'branch-a' });
      prisma.mediaAsset.findUnique.mockResolvedValue({
        id: 'media-branch-b',
        clanId: 'clan-1',
        uploaderId: 'acc-b',
        kind: MediaKind.IMAGE,
        status: MediaStatus.READY,
        storageKey: 'clans/clan-1/2026-12/media-branch-b.jpg',
        thumbnailKey: 'clans/clan-1/2026-12/media-branch-b.thumb.webp',
        mimeType: 'image/jpeg',
        profilePortrait: null,
        accountAvatar: null,
        attachments: [
          {
            post: {
              id: 'post-b',
              clanId: 'clan-1',
              branchId: 'branch-b',
              status: ContentStatus.PUBLISHED,
            },
          },
        ],
      });

      // Thành viên chi A không được tải ảnh thuộc bài chi B
      await expect(
        service.getSignedDownloadUrl(makeUser({ id: 'acc-a', clanId: 'clan-1' }), 'media-branch-b'),
      ).rejects.toThrow(ForbiddenException);

      // Trưởng họ được xem ảnh bài chi B khi bài đang PUBLISHED
      const headRes = await service.getSignedDownloadUrl(
        makeUser({
          id: 'acc-head',
          clanId: 'clan-1',
          roles: [{ type: RoleType.CLAN_HEAD, clanId: 'clan-1', branchId: null }],
        }),
        'media-branch-b',
      );
      expect(headRes.url).toContain('media-branch-b.jpg');

      // Bài viết đã ẩn (HIDDEN) -> chặn 404 kể cả Trưởng họ
      prisma.mediaAsset.findUnique.mockResolvedValue({
        id: 'media-hidden-post',
        clanId: 'clan-1',
        uploaderId: 'acc-a',
        kind: MediaKind.IMAGE,
        status: MediaStatus.READY,
        storageKey: 'clans/clan-1/2026-12/hidden.jpg',
        thumbnailKey: null,
        mimeType: 'image/jpeg',
        profilePortrait: null,
        accountAvatar: null,
        attachments: [
          {
            post: {
              id: 'post-hidden',
              clanId: 'clan-1',
              branchId: null,
              status: ContentStatus.HIDDEN,
            },
          },
        ],
      });

      await expect(
        service.getSignedDownloadUrl(
          makeUser({
            id: 'acc-head',
            clanId: 'clan-1',
            roles: [{ type: RoleType.CLAN_HEAD, clanId: 'clan-1', branchId: null }],
          }),
          'media-hidden-post',
        ),
      ).rejects.toThrow(NotFoundException);

      // TECH_SUPPORT và tài khoản chưa liên kết hồ sơ KHÔNG được tải ảnh bài viết TOAN_HO (403)
      prisma.mediaAsset.findUnique.mockResolvedValue({
        id: 'media-public-post',
        clanId: 'clan-1',
        uploaderId: 'acc-a',
        kind: MediaKind.IMAGE,
        status: MediaStatus.READY,
        storageKey: 'clans/clan-1/2026-12/public.jpg',
        thumbnailKey: null,
        mimeType: 'image/jpeg',
        profilePortrait: null,
        accountAvatar: null,
        attachments: [
          {
            post: {
              id: 'post-public',
              clanId: 'clan-1',
              branchId: null,
              status: ContentStatus.PUBLISHED,
            },
          },
        ],
      });

      await expect(
        service.getSignedDownloadUrl(
          makeUser({
            id: 'acc-tech',
            clanId: 'clan-1',
            profileId: null,
            profileLinks: [],
            roles: [{ type: RoleType.TECH_SUPPORT, clanId: 'clan-1', branchId: null }],
          }),
          'media-public-post',
        ),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        service.getSignedDownloadUrl(
          makeUser({
            id: 'acc-unlinked',
            clanId: 'clan-1',
            profileId: null,
            profileLinks: [],
            roles: [],
          }),
          'media-public-post',
        ),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('deleteMedia', () => {
    it('chặn người khác xóa tệp (403) và cho chủ tệp xóa cả bản gốc lẫn thumbnail', async () => {
      prisma.mediaAsset.findUnique.mockResolvedValue({
        id: 'media-6',
        uploaderId: 'acc-1',
        status: MediaStatus.READY,
        storageKey: 'clans/clan-1/2026-12/media-6.jpg',
        thumbnailKey: 'clans/clan-1/2026-12/media-6.thumb.webp',
      });

      await expect(service.deleteMedia(makeUser({ id: 'acc-other' }), 'media-6')).rejects.toThrow(
        ForbiddenException,
      );

      prisma.mediaAsset.update.mockResolvedValue({});
      const res = await service.deleteMedia(makeUser({ id: 'acc-1' }), 'media-6');

      expect(res.success).toBe(true);
      expect(storage.deleteObject).toHaveBeenCalledWith('clans/clan-1/2026-12/media-6.jpg');
      expect(storage.deleteObject).toHaveBeenCalledWith('clans/clan-1/2026-12/media-6.thumb.webp');
    });
  });
});
