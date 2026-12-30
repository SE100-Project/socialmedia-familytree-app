import { randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  NotFoundException,
} from '@nestjs/common';
import {
  ContentStatus,
  MediaKind,
  MediaStatus,
  MemberStatus,
  Prisma,
  RequestStatus,
  RoleType,
  VisibilityScope,
} from '@prisma/client';
import sharp from 'sharp';
import { AuthUser } from '../auth/auth.guard';
import { PrismaService } from '../prisma/prisma.service';
import { MAX_IMAGE_BYTES } from './dto';
import { MAX_PENDING_UPLOAD_BYTES, MAX_PENDING_UPLOADS, MediaService } from './media.service';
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
      updateMany: jest.Mock;
      aggregate: jest.Mock;
    };
    memberProfile: {
      findUnique: jest.Mock;
      findFirst: jest.Mock;
    };
    profileUpdateRequest: {
      count: jest.Mock;
    };
    conversationMember: {
      findFirst: jest.Mock;
    };
    $queryRaw: jest.Mock;
    $transaction: jest.Mock;
  };
  let storage: {
    presignPutObject: jest.Mock;
    presignGetObject: jest.Mock;
    headObject: jest.Mock;
    getObjectBuffer: jest.Mock;
    getObjectRange: jest.Mock;
    putObjectBuffer: jest.Mock;
    deleteObject: jest.Mock;
  };

  beforeEach(() => {
    prisma = {
      mediaAsset: {
        create: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        aggregate: jest.fn().mockResolvedValue({ _count: { _all: 0 }, _sum: { sizeBytes: null } }),
      },
      memberProfile: {
        findUnique: jest.fn().mockResolvedValue({ branchId: 'branch-a' }),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      profileUpdateRequest: {
        count: jest.fn().mockResolvedValue(0),
      },
      conversationMember: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      $queryRaw: jest.fn().mockResolvedValue([]),
      $transaction: jest.fn(),
    };
    prisma.$transaction.mockImplementation((cb: (tx: typeof prisma) => Promise<unknown>) =>
      cb(prisma),
    );
    storage = {
      presignPutObject: jest.fn().mockResolvedValue('http://localhost:9000/signed-put'),
      presignGetObject: jest
        .fn()
        .mockImplementation(({ key }: { key: string }) =>
          Promise.resolve(`http://localhost:9000/signed-get/${key}`),
        ),
      headObject: jest.fn(),
      getObjectBuffer: jest.fn(),
      getObjectRange: jest.fn(),
      putObjectBuffer: jest.fn().mockResolvedValue(undefined),
      deleteObject: jest.fn().mockResolvedValue(true),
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

    it.each([
      ['đủ số tệp', { _count: { _all: MAX_PENDING_UPLOADS }, _sum: { sizeBytes: 10 } }],
      [
        'tệp mới làm vượt tổng dung lượng',
        { _count: { _all: 1 }, _sum: { sizeBytes: MAX_PENDING_UPLOAD_BYTES - 1023 } },
      ],
    ])('chặn 429 khi tệp dở dang đã %s', async (_name, pending) => {
      prisma.mediaAsset.aggregate.mockResolvedValue(pending);

      const error = await service
        .presignUpload(makeUser(), {
          fileName: 'a.jpg',
          mimeType: 'image/jpeg',
          sizeBytes: 1024,
        })
        .catch((err: HttpException) => err);

      expect((error as HttpException).getStatus()).toBe(429);
      expect(storage.presignPutObject).not.toHaveBeenCalled();
      expect(prisma.mediaAsset.create).not.toHaveBeenCalled();
    });

    it('vẫn nhận tệp khi vừa chạm đúng hạn mức dung lượng', async () => {
      prisma.mediaAsset.aggregate.mockResolvedValue({
        _count: { _all: MAX_PENDING_UPLOADS - 1 },
        _sum: { sizeBytes: MAX_PENDING_UPLOAD_BYTES - 1024 },
      });
      prisma.mediaAsset.create.mockImplementation(({ data }) => Promise.resolve(data));

      await expect(
        service.presignUpload(makeUser(), {
          fileName: 'a.jpg',
          mimeType: 'image/jpeg',
          sizeBytes: 1024,
        }),
      ).resolves.toMatchObject({ kind: MediaKind.IMAGE });
    });
  });

  describe('completeUpload: tệp hỏng và thao tác cùng lúc', () => {
    const pending = (overrides: Record<string, unknown> = {}) => ({
      id: 'media-x',
      clanId: 'clan-1',
      uploaderId: 'acc-1',
      kind: MediaKind.IMAGE,
      status: MediaStatus.PENDING,
      storageKey: 'clans/clan-1/2026-12/media-x.jpg',
      thumbnailKey: null,
      fileName: 'x.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 1000,
      width: null,
      height: null,
      durationSec: null,
      createdAt: new Date(),
      ...overrides,
    });

    const makeImage = (width: number, height: number) =>
      sharp({ create: { width, height, channels: 3, background: '#a03010' } });

    const upload = (body: Buffer, overrides: Record<string, unknown> = {}) => {
      prisma.mediaAsset.findUnique.mockResolvedValue(pending(overrides));
      storage.headObject.mockResolvedValue({ contentLength: body.byteLength, contentType: null });
      storage.getObjectBuffer.mockResolvedValue(body);
    };

    const expectRejected = (expectedKey = 'clans/clan-1/2026-12/media-x.jpg') => {
      expect(prisma.mediaAsset.updateMany).toHaveBeenCalledWith({
        where: { id: 'media-x', status: MediaStatus.PENDING },
        data: { status: MediaStatus.DELETED },
      });
      expect(storage.deleteObject).toHaveBeenCalledWith(expectedKey);
      expect(prisma.mediaAsset.update).not.toHaveBeenCalled();
      expect(storage.putObjectBuffer).not.toHaveBeenCalled();
    };

    it('từ chối ảnh nhẹ nhưng quá nhiều điểm ảnh, đánh dấu DELETED', async () => {
      // 6400 x 6400 = 40,96 triệu điểm ảnh, một màu nên tệp chỉ vài trăm KB
      const body = await makeImage(6400, 6400).png({ compressionLevel: 9 }).toBuffer();
      expect(body.byteLength).toBeLessThan(MAX_IMAGE_BYTES);
      upload(body);

      await expect(service.completeUpload(makeUser(), 'media-x')).rejects.toThrow(
        /độ phân giải quá lớn \(tối đa 40 triệu điểm ảnh\)/,
      );
      expectRejected();
    });

    it('từ chối ảnh bị cắt cụt, đánh dấu DELETED', async () => {
      const full = await sharp(randomBytes(400 * 400 * 3), {
        raw: { width: 400, height: 400, channels: 3 },
      })
        .jpeg()
        .toBuffer();
      upload(full.subarray(0, Math.floor(full.byteLength / 2)));

      await expect(service.completeUpload(makeUser(), 'media-x')).rejects.toThrow(
        /Ảnh bị hỏng hoặc tải lên chưa đủ/,
      );
      expectRejected();
    });

    it('từ chối tệp giả PDF, đánh dấu DELETED', async () => {
      upload(Buffer.from('khong phai pdf'), {
        kind: MediaKind.DOCUMENT,
        mimeType: 'application/pdf',
      });
      storage.getObjectRange.mockResolvedValue(Buffer.from('khong'));

      await expect(service.completeUpload(makeUser(), 'media-x')).rejects.toThrow(/PDF/);
      expectRejected();
    });

    it('chấp nhận tệp DOCX hợp lệ (ZIP magic bytes) cho CHAT_ATTACHMENT', async () => {
      const docxMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      upload(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]), {
        kind: MediaKind.DOCUMENT,
        mimeType: docxMime,
        fileName: 'giay-to.docx',
        storageKey: 'clans/clan-1/2026-12/media-x.docx',
      });
      storage.getObjectRange.mockResolvedValue(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
      prisma.mediaAsset.update.mockImplementation(({ data }) =>
        Promise.resolve({ ...pending(), kind: MediaKind.DOCUMENT, mimeType: docxMime, ...data }),
      );

      const res = await service.completeUpload(makeUser(), 'media-x', {
        purpose: 'CHAT_ATTACHMENT',
      });
      expect(res.status).toBe(MediaStatus.READY);
    });

    it('từ chối tệp ZIP/DOCX giả mạo không có chữ ký PK', async () => {
      const zipMime = 'application/zip';
      upload(Buffer.from('not-a-zip'), {
        kind: MediaKind.DOCUMENT,
        mimeType: zipMime,
        storageKey: 'clans/clan-1/2026-12/media-x.zip',
      });
      storage.getObjectRange.mockResolvedValue(Buffer.from('not-'));

      await expect(
        service.completeUpload(makeUser(), 'media-x', { purpose: 'CHAT_ATTACHMENT' }),
      ).rejects.toThrow(BadRequestException);
      expectRejected('clans/clan-1/2026-12/media-x.zip');
    });

    it('từ chối tệp TXT chứa byte NUL hoặc UTF-8 lỗi', async () => {
      upload(Buffer.from([0x61, 0x00, 0x62]), {
        kind: MediaKind.DOCUMENT,
        mimeType: 'text/plain',
        storageKey: 'clans/clan-1/2026-12/media-x.txt',
      });
      storage.getObjectRange.mockResolvedValue(Buffer.from([0x61, 0x00, 0x62]));

      await expect(
        service.completeUpload(makeUser(), 'media-x', { purpose: 'CHAT_ATTACHMENT' }),
      ).rejects.toThrow(BadRequestException);
      expectRejected('clans/clan-1/2026-12/media-x.txt');
    });

    it('chặn tệp thực tế lớn hơn sizeBytes đã ký khi presign (chống bypass giới hạn 10MB của VOUCHER)', async () => {
      prisma.mediaAsset.findUnique.mockResolvedValue(
        pending({
          kind: MediaKind.DOCUMENT,
          mimeType: 'application/pdf',
          sizeBytes: 10 * 1024 * 1024,
          storageKey: 'clans/clan-1/2026-12/media-x.pdf',
        }),
      );
      storage.headObject.mockResolvedValue({
        contentLength: 15 * 1024 * 1024,
        contentType: 'application/pdf',
      });

      await expect(
        service.completeUpload(makeUser(), 'media-x', { purpose: 'CHAT_ATTACHMENT' }),
      ).rejects.toThrow(BadRequestException);
      expectRejected('clans/clan-1/2026-12/media-x.pdf');
    });

    it('kho không lưu được thumbnail thì vẫn giữ ảnh gốc', async () => {
      upload(await makeImage(40, 40).jpeg().toBuffer());
      storage.putObjectBuffer.mockRejectedValue(new Error('S3 lỗi'));
      prisma.mediaAsset.update.mockImplementation(({ data }) =>
        Promise.resolve({ ...pending(), ...data }),
      );

      const res = await service.completeUpload(makeUser(), 'media-x');

      expect(res.status).toBe(MediaStatus.READY);
      expect(res.thumbnailUrl).toBeNull();
      expect(storage.deleteObject).not.toHaveBeenCalled();
    });

    describe('dòng không còn PENDING lúc ghi kết quả', () => {
      beforeEach(async () => {
        upload(await makeImage(40, 40).jpeg().toBuffer());
        prisma.mediaAsset.update.mockRejectedValue(
          new Prisma.PrismaClientKnownRequestError('not found', {
            code: 'P2025',
            clientVersion: 'test',
          }),
        );
      });

      it('yêu cầu xác nhận khác đã xong thì trả kết quả đó', async () => {
        prisma.mediaAsset.findUnique
          .mockResolvedValueOnce(pending())
          .mockResolvedValueOnce(pending({ status: MediaStatus.READY }));

        const res = await service.completeUpload(makeUser(), 'media-x');

        expect(res.status).toBe(MediaStatus.READY);
        expect(storage.deleteObject).not.toHaveBeenCalled();
      });

      it('tệp vừa bị xóa thì trả 404 và dọn thumbnail vừa tạo', async () => {
        prisma.mediaAsset.findUnique
          .mockResolvedValueOnce(pending())
          .mockResolvedValueOnce(pending({ status: MediaStatus.DELETED }));

        await expect(service.completeUpload(makeUser(), 'media-x')).rejects.toThrow(
          NotFoundException,
        );
        expect(storage.deleteObject).toHaveBeenCalledWith(
          'clans/clan-1/2026-12/media-x.thumb.webp',
        );
      });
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

    it('chấp nhận video MP4 có chữ ký ftyp hợp lệ và chuyển trạng thái sang READY', async () => {
      const mp4Header = Buffer.from([
        0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02,
        0x00,
      ]);
      const pendingVideo = {
        id: 'media-mp4-ok',
        clanId: 'clan-1',
        uploaderId: 'acc-1',
        kind: MediaKind.VIDEO,
        status: MediaStatus.PENDING,
        storageKey: 'clans/clan-1/2026-12/media-mp4-ok.mp4',
        thumbnailKey: null,
        fileName: 'le-gio.mp4',
        mimeType: 'video/mp4',
        sizeBytes: 2048000,
        width: null,
        height: null,
        durationSec: null,
        createdAt: new Date(),
      };
      prisma.mediaAsset.findUnique.mockResolvedValue(pendingVideo);
      storage.headObject.mockResolvedValue({
        contentLength: 2048000,
        contentType: 'video/mp4',
      });
      storage.getObjectRange.mockResolvedValue(mp4Header);
      prisma.mediaAsset.update.mockImplementation(({ data }) =>
        Promise.resolve({ ...pendingVideo, ...data }),
      );

      const res = await service.completeUpload(makeUser(), 'media-mp4-ok', { durationSec: 30 });

      expect(storage.getObjectRange).toHaveBeenCalledWith(
        'clans/clan-1/2026-12/media-mp4-ok.mp4',
        0,
        15,
      );
      expect(storage.deleteObject).not.toHaveBeenCalled();
      expect(res.status).toBe(MediaStatus.READY);
      expect(res.durationSec).toBe(30);
    });

    it('chặn video MP4 giả mạo (không có chữ ký ftyp), trả 400 và xóa object trên kho', async () => {
      prisma.mediaAsset.findUnique.mockResolvedValue({
        id: 'media-mp4-fake',
        clanId: 'clan-1',
        uploaderId: 'acc-1',
        kind: MediaKind.VIDEO,
        status: MediaStatus.PENDING,
        storageKey: 'clans/clan-1/2026-12/media-mp4-fake.mp4',
        fileName: 'fake.mp4',
        mimeType: 'video/mp4',
        sizeBytes: 1024,
      });
      storage.headObject.mockResolvedValue({ contentLength: 1024, contentType: 'video/mp4' });
      storage.getObjectRange.mockResolvedValue(Buffer.from('0123456789abcdef'));

      await expect(service.completeUpload(makeUser(), 'media-mp4-fake')).rejects.toThrow(
        new BadRequestException('Nội dung tệp không đúng định dạng video được hỗ trợ (MP4, WebM)'),
      );
      expect(storage.deleteObject).toHaveBeenCalledWith('clans/clan-1/2026-12/media-mp4-fake.mp4');
      expect(prisma.mediaAsset.update).not.toHaveBeenCalled();
    });

    it('chấp nhận video WebM có chữ ký EBML hợp lệ và chuyển trạng thái sang READY', async () => {
      const webmHeader = Buffer.from([
        0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81, 0x01, 0x42, 0xf2,
        0x81,
      ]);
      const pendingVideo = {
        id: 'media-webm-ok',
        clanId: 'clan-1',
        uploaderId: 'acc-1',
        kind: MediaKind.VIDEO,
        status: MediaStatus.PENDING,
        storageKey: 'clans/clan-1/2026-12/media-webm-ok.webm',
        thumbnailKey: null,
        fileName: 'hop-ho.webm',
        mimeType: 'video/webm',
        sizeBytes: 4096000,
        width: null,
        height: null,
        durationSec: null,
        createdAt: new Date(),
      };
      prisma.mediaAsset.findUnique.mockResolvedValue(pendingVideo);
      storage.headObject.mockResolvedValue({
        contentLength: 4096000,
        contentType: 'video/webm',
      });
      storage.getObjectRange.mockResolvedValue(webmHeader);
      prisma.mediaAsset.update.mockImplementation(({ data }) =>
        Promise.resolve({ ...pendingVideo, ...data }),
      );

      const res = await service.completeUpload(makeUser(), 'media-webm-ok', { durationSec: 45 });

      expect(storage.getObjectRange).toHaveBeenCalledWith(
        'clans/clan-1/2026-12/media-webm-ok.webm',
        0,
        15,
      );
      expect(storage.deleteObject).not.toHaveBeenCalled();
      expect(res.status).toBe(MediaStatus.READY);
      expect(res.durationSec).toBe(45);
    });

    it('chặn video WebM giả mạo (sai chữ ký EBML), trả 400 và xóa object trên kho', async () => {
      prisma.mediaAsset.findUnique.mockResolvedValue({
        id: 'media-webm-fake',
        clanId: 'clan-1',
        uploaderId: 'acc-1',
        kind: MediaKind.VIDEO,
        status: MediaStatus.PENDING,
        storageKey: 'clans/clan-1/2026-12/media-webm-fake.webm',
        fileName: 'fake.webm',
        mimeType: 'video/webm',
        sizeBytes: 2048,
      });
      storage.headObject.mockResolvedValue({ contentLength: 2048, contentType: 'video/webm' });
      storage.getObjectRange.mockResolvedValue(Buffer.from('not-a-webm-video'));

      await expect(service.completeUpload(makeUser(), 'media-webm-fake')).rejects.toThrow(
        new BadRequestException('Nội dung tệp không đúng định dạng video được hỗ trợ (MP4, WebM)'),
      );
      expect(storage.deleteObject).toHaveBeenCalledWith(
        'clans/clan-1/2026-12/media-webm-fake.webm',
      );
      expect(prisma.mediaAsset.update).not.toHaveBeenCalled();
    });

    it('chặn video MP4 quá ngắn (< 8 byte), trả 400 và xóa object mà không gọi getObjectRange', async () => {
      prisma.mediaAsset.findUnique.mockResolvedValue({
        id: 'media-mp4-tiny',
        clanId: 'clan-1',
        uploaderId: 'acc-1',
        kind: MediaKind.VIDEO,
        status: MediaStatus.PENDING,
        storageKey: 'clans/clan-1/2026-12/media-mp4-tiny.mp4',
        fileName: 'tiny.mp4',
        mimeType: 'video/mp4',
        sizeBytes: 7,
      });
      storage.headObject.mockResolvedValue({ contentLength: 7, contentType: 'video/mp4' });

      await expect(service.completeUpload(makeUser(), 'media-mp4-tiny')).rejects.toThrow(
        new BadRequestException('Nội dung tệp không đúng định dạng video được hỗ trợ (MP4, WebM)'),
      );
      expect(storage.getObjectRange).not.toHaveBeenCalled();
      expect(storage.deleteObject).toHaveBeenCalledWith('clans/clan-1/2026-12/media-mp4-tiny.mp4');
      expect(prisma.mediaAsset.update).not.toHaveBeenCalled();
    });

    it('chặn video WebM quá ngắn (< 4 byte), trả 400 và xóa object mà không gọi getObjectRange', async () => {
      prisma.mediaAsset.findUnique.mockResolvedValue({
        id: 'media-webm-tiny',
        clanId: 'clan-1',
        uploaderId: 'acc-1',
        kind: MediaKind.VIDEO,
        status: MediaStatus.PENDING,
        storageKey: 'clans/clan-1/2026-12/media-webm-tiny.webm',
        fileName: 'tiny.webm',
        mimeType: 'video/webm',
        sizeBytes: 3,
      });
      storage.headObject.mockResolvedValue({ contentLength: 3, contentType: 'video/webm' });

      await expect(service.completeUpload(makeUser(), 'media-webm-tiny')).rejects.toThrow(
        new BadRequestException('Nội dung tệp không đúng định dạng video được hỗ trợ (MP4, WebM)'),
      );
      expect(storage.getObjectRange).not.toHaveBeenCalled();
      expect(storage.deleteObject).toHaveBeenCalledWith(
        'clans/clan-1/2026-12/media-webm-tiny.webm',
      );
      expect(prisma.mediaAsset.update).not.toHaveBeenCalled();
    });

    it('giới hạn endInclusive = actualSize - 1 khi video ngắn hơn 16 byte', async () => {
      const shortMp4 = Buffer.from([0x00, 0x00, 0x00, 0x0a, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73]);
      const pendingVideo = {
        id: 'media-mp4-short',
        clanId: 'clan-1',
        uploaderId: 'acc-1',
        kind: MediaKind.VIDEO,
        status: MediaStatus.PENDING,
        storageKey: 'clans/clan-1/2026-12/media-mp4-short.mp4',
        thumbnailKey: null,
        fileName: 'short.mp4',
        mimeType: 'video/mp4',
        sizeBytes: shortMp4.length,
        width: null,
        height: null,
        durationSec: null,
        createdAt: new Date(),
      };
      prisma.mediaAsset.findUnique.mockResolvedValue(pendingVideo);
      storage.headObject.mockResolvedValue({
        contentLength: shortMp4.length,
        contentType: 'video/mp4',
      });
      storage.getObjectRange.mockResolvedValue(shortMp4);
      prisma.mediaAsset.update.mockImplementation(({ data }) =>
        Promise.resolve({ ...pendingVideo, ...data }),
      );

      const res = await service.completeUpload(makeUser(), 'media-mp4-short');

      expect(storage.getObjectRange).toHaveBeenCalledWith(
        'clans/clan-1/2026-12/media-mp4-short.mp4',
        0,
        9,
      );
      expect(res.status).toBe(MediaStatus.READY);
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

    it('cho thành viên có hồ sơ ở họ đó xem tệp dù đó không phải họ chính', async () => {
      prisma.mediaAsset.findUnique.mockResolvedValue({
        id: 'media-other-clan',
        clanId: 'clan-2',
        uploaderId: 'acc-2',
        kind: MediaKind.IMAGE,
        status: MediaStatus.READY,
        storageKey: 'clans/clan-2/2026-12/a.jpg',
        thumbnailKey: null,
        mimeType: 'image/jpeg',
      });
      const linkedTo = (clanId: string) =>
        makeUser({ clanId: 'clan-1', profileLinks: [{ clanId, profileId: 'prof-2' }] });

      await expect(
        service.getSignedDownloadUrl(linkedTo('clan-2'), 'media-other-clan'),
      ).resolves.toMatchObject({ mimeType: 'image/jpeg' });
      await expect(
        service.getSignedDownloadUrl(linkedTo('clan-3'), 'media-other-clan'),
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

    it('chặn 403 khi ảnh chân dung đặt avatarScope = PRIVATE với thành viên khác và cho phép chủ hồ sơ / Trưởng họ', async () => {
      prisma.mediaAsset.findUnique.mockResolvedValue({
        id: 'media-priv',
        clanId: 'clan-1',
        uploaderId: 'acc-1',
        kind: MediaKind.IMAGE,
        status: MediaStatus.READY,
        storageKey: 'clans/clan-1/2026-12/media-priv.jpg',
        thumbnailKey: null,
        mimeType: 'image/jpeg',
        profilePortrait: {
          id: 'prof-1',
          clanId: 'clan-1',
          branchId: 'branch-a',
          accountId: 'acc-owner',
          status: MemberStatus.ALIVE,
          privacy: { avatarScope: VisibilityScope.PRIVATE },
        },
        accountAvatar: null,
      });

      await expect(
        service.getSignedDownloadUrl(
          makeUser({
            id: 'acc-other',
            profileId: 'prof-other',
            profileLinks: [{ clanId: 'clan-1', profileId: 'prof-other' }],
            clanId: 'clan-1',
            roles: [],
          }),
          'media-priv',
        ),
      ).rejects.toThrow(ForbiddenException);

      // Chủ hồ sơ vẫn xem được
      const ownerRes = await service.getSignedDownloadUrl(
        makeUser({ id: 'acc-owner', clanId: 'clan-1' }),
        'media-priv',
      );
      expect(ownerRes.url).toContain('media-priv.jpg');

      // Trưởng họ vẫn xem được
      const headRes = await service.getSignedDownloadUrl(
        makeUser({
          id: 'acc-head',
          clanId: 'clan-1',
          roles: [{ type: RoleType.CLAN_HEAD, clanId: 'clan-1', branchId: null }],
        }),
        'media-priv',
      );
      expect(headRes.url).toContain('media-priv.jpg');
    });

    it('kiểm soát avatarScope = BRANCH theo chi của người xem', async () => {
      prisma.mediaAsset.findUnique.mockResolvedValue({
        id: 'media-branch',
        clanId: 'clan-1',
        uploaderId: 'acc-1',
        kind: MediaKind.IMAGE,
        status: MediaStatus.READY,
        storageKey: 'clans/clan-1/2026-12/media-branch.jpg',
        thumbnailKey: null,
        mimeType: 'image/jpeg',
        profilePortrait: {
          id: 'prof-1',
          clanId: 'clan-1',
          branchId: 'branch-a',
          accountId: 'acc-owner',
          status: MemberStatus.ALIVE,
          privacy: { avatarScope: VisibilityScope.BRANCH },
        },
        accountAvatar: null,
      });
      // Thành viên khác chi bị chặn 403
      prisma.memberProfile.findFirst.mockResolvedValueOnce({ branchId: 'branch-b' });
      await expect(
        service.getSignedDownloadUrl(
          makeUser({
            id: 'acc-b',
            profileId: 'prof-b',
            profileLinks: [{ clanId: 'clan-1', profileId: 'prof-b' }],
            clanId: 'clan-1',
            roles: [],
          }),
          'media-branch',
        ),
      ).rejects.toThrow(ForbiddenException);

      // Thành viên cùng chi được phép xem
      prisma.memberProfile.findFirst.mockResolvedValueOnce({ branchId: 'branch-a' });
      const res = await service.getSignedDownloadUrl(
        makeUser({
          id: 'acc-a',
          profileId: 'prof-a',
          profileLinks: [{ clanId: 'clan-1', profileId: 'prof-a' }],
          clanId: 'clan-1',
          roles: [],
        }),
        'media-branch',
      );
      expect(res.url).toContain('media-branch.jpg');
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
    it('trả 404 nếu tệp không tồn tại hoặc đã DELETED', async () => {
      prisma.$queryRaw.mockResolvedValueOnce([]);
      await expect(service.deleteMedia(makeUser(), 'media-missing')).rejects.toThrow(
        NotFoundException,
      );

      prisma.$queryRaw.mockResolvedValueOnce([
        {
          id: 'media-deleted',
          uploaderId: 'acc-1',
          status: MediaStatus.DELETED,
          storageKey: 'clans/clan-1/2026-12/media-deleted.jpg',
          thumbnailKey: null,
        },
      ]);
      await expect(service.deleteMedia(makeUser(), 'media-deleted')).rejects.toThrow(
        NotFoundException,
      );
      expect(prisma.mediaAsset.findUnique).not.toHaveBeenCalled();
      expect(storage.deleteObject).not.toHaveBeenCalled();
    });

    it('chặn người khác xóa tệp (403) và cho chủ tệp xóa tệp không dùng ở đâu (cả bản gốc lẫn thumbnail)', async () => {
      prisma.$queryRaw.mockResolvedValue([
        {
          id: 'media-6',
          uploaderId: 'acc-1',
          status: MediaStatus.READY,
          storageKey: 'clans/clan-1/2026-12/media-6.jpg',
          thumbnailKey: 'clans/clan-1/2026-12/media-6.thumb.webp',
          createdAt: new Date(Date.now() - 60 * 60 * 1000),
        },
      ]);
      prisma.mediaAsset.findUnique.mockResolvedValue({
        accountAvatar: null,
        profilePortrait: null,
        _count: { attachments: 0 },
      });

      await expect(service.deleteMedia(makeUser({ id: 'acc-other' }), 'media-6')).rejects.toThrow(
        ForbiddenException,
      );
      expect(prisma.mediaAsset.findUnique).not.toHaveBeenCalled();

      prisma.mediaAsset.update.mockResolvedValue({});
      const res = await service.deleteMedia(makeUser({ id: 'acc-1' }), 'media-6');

      expect(res.success).toBe(true);
      expect(prisma.$transaction).toHaveBeenCalledTimes(2);
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
      expect(storage.deleteObject).toHaveBeenCalledWith('clans/clan-1/2026-12/media-6.jpg');
      expect(storage.deleteObject).toHaveBeenCalledWith('clans/clan-1/2026-12/media-6.thumb.webp');
    });

    it('chặn xóa tệp đang được dùng làm ảnh đại diện (409), không đổi trạng thái và không xóa object', async () => {
      prisma.$queryRaw.mockResolvedValue([
        {
          id: 'media-avatar',
          uploaderId: 'acc-1',
          status: MediaStatus.READY,
          storageKey: 'clans/clan-1/2026-12/media-avatar.jpg',
          thumbnailKey: 'clans/clan-1/2026-12/media-avatar.thumb.webp',
        },
      ]);
      prisma.mediaAsset.findUnique.mockResolvedValue({
        accountAvatar: { id: 'acc-1' },
        profilePortrait: null,
        _count: { attachments: 0 },
      });

      await expect(service.deleteMedia(makeUser({ id: 'acc-1' }), 'media-avatar')).rejects.toThrow(
        ConflictException,
      );
      await expect(service.deleteMedia(makeUser({ id: 'acc-1' }), 'media-avatar')).rejects.toThrow(
        /ảnh đại diện/,
      );
      expect(prisma.mediaAsset.update).not.toHaveBeenCalled();
      expect(storage.deleteObject).not.toHaveBeenCalled();
    });

    it('chặn xóa tệp đang được dùng làm ảnh chân dung (409), không đổi trạng thái và không xóa object', async () => {
      prisma.$queryRaw.mockResolvedValue([
        {
          id: 'media-portrait',
          uploaderId: 'acc-1',
          status: MediaStatus.READY,
          storageKey: 'clans/clan-1/2026-12/media-portrait.jpg',
          thumbnailKey: null,
        },
      ]);
      prisma.mediaAsset.findUnique.mockResolvedValue({
        accountAvatar: null,
        profilePortrait: { id: 'prof-1' },
        _count: { attachments: 0 },
      });

      await expect(
        service.deleteMedia(makeUser({ id: 'acc-1' }), 'media-portrait'),
      ).rejects.toThrow(ConflictException);
      await expect(
        service.deleteMedia(makeUser({ id: 'acc-1' }), 'media-portrait'),
      ).rejects.toThrow(/ảnh chân dung/);
      expect(prisma.mediaAsset.update).not.toHaveBeenCalled();
      expect(storage.deleteObject).not.toHaveBeenCalled();
    });

    it('chặn xóa tệp đang gắn với bài viết hoặc chứng từ (409), không đổi trạng thái và không xóa object', async () => {
      prisma.$queryRaw.mockResolvedValue([
        {
          id: 'media-att',
          uploaderId: 'acc-1',
          status: MediaStatus.READY,
          storageKey: 'clans/clan-1/2026-12/media-att.jpg',
          thumbnailKey: null,
        },
      ]);
      prisma.mediaAsset.findUnique.mockResolvedValue({
        accountAvatar: null,
        profilePortrait: null,
        _count: { attachments: 1 },
      });

      await expect(service.deleteMedia(makeUser({ id: 'acc-1' }), 'media-att')).rejects.toThrow(
        ConflictException,
      );
      await expect(service.deleteMedia(makeUser({ id: 'acc-1' }), 'media-att')).rejects.toThrow(
        /bài viết hoặc chứng từ/,
      );
      expect(prisma.mediaAsset.update).not.toHaveBeenCalled();
      expect(storage.deleteObject).not.toHaveBeenCalled();
    });

    it('chặn xóa tệp đang được đề xuất trong yêu cầu cập nhật hồ sơ PENDING (409), không đổi trạng thái và không xóa object', async () => {
      prisma.$queryRaw.mockResolvedValue([
        {
          id: 'media-pending-req',
          uploaderId: 'acc-1',
          status: MediaStatus.READY,
          storageKey: 'clans/clan-1/2026-12/media-pending-req.jpg',
          thumbnailKey: 'clans/clan-1/2026-12/media-pending-req.thumb.webp',
        },
      ]);
      prisma.mediaAsset.findUnique.mockResolvedValue({
        accountAvatar: null,
        profilePortrait: null,
        _count: { attachments: 0 },
      });
      prisma.profileUpdateRequest.count.mockResolvedValue(1);

      await expect(
        service.deleteMedia(makeUser({ id: 'acc-1' }), 'media-pending-req'),
      ).rejects.toThrow(ConflictException);
      await expect(
        service.deleteMedia(makeUser({ id: 'acc-1' }), 'media-pending-req'),
      ).rejects.toThrow(/yêu cầu cập nhật hồ sơ đang chờ duyệt/);
      expect(prisma.profileUpdateRequest.count).toHaveBeenCalledWith({
        where: {
          status: RequestStatus.PENDING,
          OR: [
            { proposed: { path: ['portraitMediaId'], equals: 'media-pending-req' } },
            { proposed: { path: ['profile', 'portraitMediaId'], equals: 'media-pending-req' } },
          ],
        },
      });
      expect(prisma.mediaAsset.update).not.toHaveBeenCalled();
      expect(storage.deleteObject).not.toHaveBeenCalled();
    });

    it('chặn xóa tệp khi ảnh nằm ở proposed.profile.portraitMediaId của yêu cầu PENDING (409)', async () => {
      const nestedMediaId = 'media-pending-nested';
      const pendingNestedRequest = {
        status: RequestStatus.PENDING,
        proposed: {
          operation: 'CREATE_PROFILE',
          profile: {
            fullName: 'Nguyễn Văn B',
            portraitMediaId: nestedMediaId,
          },
        },
      };

      prisma.$queryRaw.mockResolvedValue([
        {
          id: nestedMediaId,
          uploaderId: 'acc-1',
          status: MediaStatus.READY,
          storageKey: 'clans/clan-1/2026-12/media-pending-nested.jpg',
          thumbnailKey: null,
        },
      ]);
      prisma.mediaAsset.findUnique.mockResolvedValue({
        accountAvatar: null,
        profilePortrait: null,
        _count: { attachments: 0 },
      });
      prisma.profileUpdateRequest.count.mockImplementation(
        ({
          where,
        }: {
          where: {
            status: RequestStatus;
            OR?: Array<{ proposed: { path: string[]; equals: string } }>;
          };
        }) => {
          if (where.status !== pendingNestedRequest.status) return Promise.resolve(0);
          const matched = (where.OR ?? []).some((clause) => {
            let current: unknown = pendingNestedRequest.proposed;
            for (const segment of clause.proposed.path) {
              if (!current || typeof current !== 'object') return false;
              current = (current as Record<string, unknown>)[segment];
            }
            return current === clause.proposed.equals;
          });
          return Promise.resolve(matched ? 1 : 0);
        },
      );

      await expect(service.deleteMedia(makeUser({ id: 'acc-1' }), nestedMediaId)).rejects.toThrow(
        ConflictException,
      );
      await expect(service.deleteMedia(makeUser({ id: 'acc-1' }), nestedMediaId)).rejects.toThrow(
        /yêu cầu cập nhật hồ sơ đang chờ duyệt/,
      );
      expect(prisma.mediaAsset.update).not.toHaveBeenCalled();
      expect(storage.deleteObject).not.toHaveBeenCalled();
    });
  });

  describe('CHAT_ATTACHMENT: presign, phân quyền tải và Content-Disposition', () => {
    it('cho phép presign tệp DOCX/XLSX/TXT/ZIP <= 25MB với purpose CHAT_ATTACHMENT', async () => {
      prisma.mediaAsset.create.mockImplementation(({ data }) => Promise.resolve(data));

      const res = await service.presignUpload(makeUser(), {
        fileName: 'bao-cao.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        sizeBytes: 25 * 1024 * 1024,
        purpose: 'CHAT_ATTACHMENT',
      });

      expect(res.kind).toBe(MediaKind.DOCUMENT);
      expect(res.storageKey).toMatch(/\.xlsx$/);
    });

    it('chặn tệp DOCX với purpose VOUCHER và chặn tài liệu > 10MB với VOUCHER', async () => {
      await expect(
        service.presignUpload(makeUser(), {
          fileName: 'chung-tu.docx',
          mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          sizeBytes: 1024,
          purpose: 'VOUCHER',
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.presignUpload(makeUser(), {
          fileName: 'chung-tu.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 10 * 1024 * 1024 + 1,
          purpose: 'VOUCHER',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('cho thành viên hội thoại tải DOCUMENT kèm Content-Disposition: attachment', async () => {
      prisma.mediaAsset.findUnique.mockResolvedValue({
        id: 'doc-1',
        clanId: 'clan-1',
        uploaderId: 'acc-sender',
        kind: MediaKind.DOCUMENT,
        status: MediaStatus.READY,
        storageKey: 'clans/clan-1/2026-12/doc-1.pdf',
        thumbnailKey: null,
        fileName: 'Gia phả.pdf',
        mimeType: 'application/pdf',
        financialVouchers: [],
        attachments: [],
        conversationAvatar: null,
        messageAttachments: [
          {
            message: {
              conversationId: 'conv-1',
              recalledAt: null,
              deletedByModAt: null,
            },
          },
        ],
      });
      prisma.conversationMember.findFirst.mockResolvedValue({ id: 'mem-1' });

      const res = await service.getSignedDownloadUrl(makeUser({ id: 'acc-viewer' }), 'doc-1');

      expect(res.mimeType).toBe('application/pdf');
      expect(storage.presignGetObject).toHaveBeenCalledWith(
        expect.objectContaining({
          key: 'clans/clan-1/2026-12/doc-1.pdf',
          responseContentDisposition: expect.stringMatching(/^attachment;/),
        }),
      );
    });

    it('chặn người ngoài hội thoại tải tệp đính kèm chat và ẩn tệp của tin đã thu hồi', async () => {
      prisma.mediaAsset.findUnique.mockResolvedValue({
        id: 'doc-2',
        clanId: 'clan-1',
        uploaderId: 'acc-sender',
        kind: MediaKind.DOCUMENT,
        status: MediaStatus.READY,
        storageKey: 'clans/clan-1/2026-12/doc-2.zip',
        thumbnailKey: null,
        fileName: 'archive.zip',
        mimeType: 'application/zip',
        financialVouchers: [],
        attachments: [],
        conversationAvatar: null,
        messageAttachments: [
          {
            message: {
              conversationId: 'conv-1',
              recalledAt: null,
              deletedByModAt: null,
            },
          },
        ],
      });
      prisma.conversationMember.findFirst.mockResolvedValue(null);

      await expect(
        service.getSignedDownloadUrl(makeUser({ id: 'acc-outsider' }), 'doc-2'),
      ).rejects.toThrow(ForbiddenException);

      prisma.mediaAsset.findUnique.mockResolvedValue({
        id: 'doc-3',
        clanId: 'clan-1',
        uploaderId: 'acc-sender',
        kind: MediaKind.DOCUMENT,
        status: MediaStatus.READY,
        storageKey: 'clans/clan-1/2026-12/doc-3.pdf',
        thumbnailKey: null,
        fileName: 'recalled.pdf',
        mimeType: 'application/pdf',
        financialVouchers: [],
        attachments: [],
        conversationAvatar: null,
        messageAttachments: [
          {
            message: {
              conversationId: 'conv-1',
              recalledAt: new Date(),
              deletedByModAt: null,
            },
          },
        ],
      });

      await expect(
        service.getSignedDownloadUrl(makeUser({ id: 'acc-sender' }), 'doc-3'),
      ).rejects.toThrow(NotFoundException);
    });
  });
});
