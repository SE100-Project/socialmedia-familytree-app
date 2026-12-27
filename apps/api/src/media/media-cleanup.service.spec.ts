import { randomUUID } from 'node:crypto';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import {
  Gender,
  MediaKind,
  MediaStatus,
  MemberStatus,
  PrismaClient,
  ProfileRequestType,
  RequestStatus,
} from '@prisma/client';
import { AuditModule } from '../audit/audit.module';
import { AuditService } from '../audit/audit.service';
import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';
import { MediaCleanupService } from './media-cleanup.service';
import { lockMediaForAttach } from './media-lock';
import { MediaModule } from './media.module';
import { StorageClient } from './storage.client';

describe('MediaCleanupService Integration Test (B1-13)', () => {
  let moduleRef: TestingModule;
  let cleanupService: MediaCleanupService;
  let prisma: PrismaService;

  const deletedKeys: string[] = [];
  const failingKeys = new Set<string>();
  const mockStorage = {
    deleteObject: jest.fn(async (key: string) => {
      if (failingKeys.has(key)) return false;
      deletedKeys.push(key);
      return true;
    }),
  };

  let clanId: string;
  let accountId: string;
  let profileId: string;
  let postId: string;
  let attachmentId: string;

  let pendingOldId: string;
  let pendingRecentId: string;
  let readyOrphanOldId: string;
  let readyOrphanRecentId: string;
  let readyAvatarOldId: string;
  let readyPortraitOldId: string;
  let readyAttachmentOldId: string;
  let readyPendingRequestOldId: string;
  let readyNestedPendingRequestOldId: string;
  let readyRejectedRequestOldId: string;

  let pendingOldKey: string;
  let readyOrphanOldKey: string;
  let readyOrphanOldThumbKey: string;
  let readyRejectedRequestOldKey: string;
  let testKeyPrefix: string;

  const testStartedAt = new Date();
  const createdAccountIds: string[] = [];
  const createdMediaIds: string[] = [];
  const createdProfileRequestIds: string[] = [];

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [
            () => ({
              JWT_ACCESS_SECRET: 'test-jwt-secret-media-cleanup-12345678',
              MEDIA_CLEANUP_INTERVAL_MINUTES: 0,
            }),
          ],
        }),
        PrismaModule,
        AuditModule,
        MediaModule,
      ],
    })
      .overrideProvider(StorageClient)
      .useValue(mockStorage)
      .compile();

    await moduleRef.init();
    cleanupService = moduleRef.get<MediaCleanupService>(MediaCleanupService);
    prisma = moduleRef.get<PrismaService>(PrismaService);

    const suffix = randomUUID().replace(/-/g, '').slice(0, 8);
    testKeyPrefix = `test-cleanup/${suffix}`;

    const clan = await prisma.clan.create({
      data: {
        clanCode: `CLAN-CLN-${suffix.toUpperCase()}`,
        name: `Dòng họ test dọn media ${suffix}`,
      },
    });
    clanId = clan.id;

    const numericPart = String(Math.floor(1000000 + Math.random() * 8999999));
    const account = await prisma.account.create({
      data: {
        accountCode: `CLN${suffix.slice(0, 5).toUpperCase()}`,
        displayName: 'Tài khoản test dọn media',
        phone: `098${numericPart}`,
        passwordHash: 'hash-test',
        status: 'ACTIVE',
      },
    });
    accountId = account.id;
    createdAccountIds.push(accountId);

    const profile = await prisma.memberProfile.create({
      data: {
        clanId,
        fullName: 'Thành viên test dọn media',
        gender: Gender.MALE,
        status: MemberStatus.ALIVE,
      },
    });
    profileId = profile.id;

    const post = await prisma.post.create({
      data: {
        clanId,
        authorId: accountId,
        category: 'TIN_TUC',
        content: 'Bài viết test giữ tệp đính kèm không bị dọn',
      },
    });
    postId = post.id;

    const now = new Date();
    const oldDate = new Date(now.getTime() - 25 * 60 * 60 * 1000);
    const recentDate = new Date(now.getTime() - 1 * 60 * 60 * 1000);

    const createMedia = async (params: {
      name: string;
      status: MediaStatus;
      createdAt: Date;
      thumbnailKey?: string | null;
    }) => {
      const storageKey = `${testKeyPrefix}/${params.name}.jpg`;
      const asset = await prisma.mediaAsset.create({
        data: {
          clanId,
          uploaderId: accountId,
          kind: MediaKind.IMAGE,
          status: params.status,
          storageKey,
          thumbnailKey: params.thumbnailKey ?? null,
          fileName: `${params.name}.jpg`,
          mimeType: 'image/jpeg',
          sizeBytes: 10240,
          createdAt: params.createdAt,
        },
      });
      createdMediaIds.push(asset.id);
      return asset;
    };

    const pendingOld = await createMedia({
      name: 'pending-old',
      status: MediaStatus.PENDING,
      createdAt: oldDate,
    });
    pendingOldId = pendingOld.id;
    pendingOldKey = pendingOld.storageKey;

    const pendingRecent = await createMedia({
      name: 'pending-recent',
      status: MediaStatus.PENDING,
      createdAt: recentDate,
    });
    pendingRecentId = pendingRecent.id;

    readyOrphanOldThumbKey = `${testKeyPrefix}/ready-orphan-old.thumb.webp`;
    const readyOrphanOld = await createMedia({
      name: 'ready-orphan-old',
      status: MediaStatus.READY,
      createdAt: oldDate,
      thumbnailKey: readyOrphanOldThumbKey,
    });
    readyOrphanOldId = readyOrphanOld.id;
    readyOrphanOldKey = readyOrphanOld.storageKey;

    const readyOrphanRecent = await createMedia({
      name: 'ready-orphan-recent',
      status: MediaStatus.READY,
      createdAt: recentDate,
      thumbnailKey: `${testKeyPrefix}/ready-orphan-recent.thumb.webp`,
    });
    readyOrphanRecentId = readyOrphanRecent.id;

    const readyAvatarOld = await createMedia({
      name: 'ready-avatar-old',
      status: MediaStatus.READY,
      createdAt: oldDate,
    });
    readyAvatarOldId = readyAvatarOld.id;
    await prisma.account.update({
      where: { id: accountId },
      data: { avatarMediaId: readyAvatarOldId },
    });

    const readyPortraitOld = await createMedia({
      name: 'ready-portrait-old',
      status: MediaStatus.READY,
      createdAt: oldDate,
    });
    readyPortraitOldId = readyPortraitOld.id;
    await prisma.memberProfile.update({
      where: { id: profileId },
      data: { portraitMediaId: readyPortraitOldId },
    });

    const readyAttachmentOld = await createMedia({
      name: 'ready-attachment-old',
      status: MediaStatus.READY,
      createdAt: oldDate,
    });
    readyAttachmentOldId = readyAttachmentOld.id;
    const attachment = await prisma.attachment.create({
      data: {
        fileName: 'ready-attachment-old.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 10240,
        storageKey: readyAttachmentOld.storageKey,
        postId,
        mediaAssetId: readyAttachmentOldId,
      },
    });
    attachmentId = attachment.id;

    const readyPendingRequestOld = await createMedia({
      name: 'ready-pending-request-old',
      status: MediaStatus.READY,
      createdAt: oldDate,
    });
    readyPendingRequestOldId = readyPendingRequestOld.id;
    const pendingProfileRequest = await prisma.profileUpdateRequest.create({
      data: {
        clanId,
        requesterId: accountId,
        type: ProfileRequestType.EDIT_PROFILE,
        subjectId: profileId,
        proposed: { portraitMediaId: readyPendingRequestOldId },
        status: RequestStatus.PENDING,
      },
    });
    createdProfileRequestIds.push(pendingProfileRequest.id);

    const readyNestedPendingRequestOld = await createMedia({
      name: 'ready-nested-pending-request-old',
      status: MediaStatus.READY,
      createdAt: oldDate,
    });
    readyNestedPendingRequestOldId = readyNestedPendingRequestOld.id;
    const nestedPendingProfileRequest = await prisma.profileUpdateRequest.create({
      data: {
        clanId,
        requesterId: accountId,
        type: ProfileRequestType.ADD_RELATIVE,
        subjectId: null,
        proposed: {
          operation: 'CREATE_PROFILE',
          profile: {
            fullName: 'Test',
            portraitMediaId: readyNestedPendingRequestOldId,
          },
        },
        status: RequestStatus.PENDING,
      },
    });
    createdProfileRequestIds.push(nestedPendingProfileRequest.id);

    const readyRejectedRequestOld = await createMedia({
      name: 'ready-rejected-request-old',
      status: MediaStatus.READY,
      createdAt: oldDate,
    });
    readyRejectedRequestOldId = readyRejectedRequestOld.id;
    readyRejectedRequestOldKey = readyRejectedRequestOld.storageKey;
    const rejectedProfileRequest = await prisma.profileUpdateRequest.create({
      data: {
        clanId,
        requesterId: accountId,
        type: ProfileRequestType.EDIT_PROFILE,
        subjectId: profileId,
        proposed: { portraitMediaId: readyRejectedRequestOldId },
        status: RequestStatus.REJECTED,
      },
    });
    createdProfileRequestIds.push(rejectedProfileRequest.id);
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT set_config('app.allow_append_only_purge', 'on', true)`;
        await tx.auditLog.deleteMany({
          where: {
            action: 'MEDIA_CLEANUP',
            entityType: 'MEDIA_ASSET',
            entityId: 'batch',
            at: { gte: testStartedAt },
          },
        });
      });
      if (createdProfileRequestIds.length > 0) {
        await prisma.profileUpdateRequest.deleteMany({
          where: { id: { in: createdProfileRequestIds } },
        });
      }
      if (attachmentId) {
        await prisma.attachment.deleteMany({ where: { id: attachmentId } });
      }
      if (postId) {
        await prisma.post.deleteMany({ where: { id: postId } });
      }
      if (createdAccountIds.length > 0) {
        await prisma.account.updateMany({
          where: { id: { in: createdAccountIds } },
          data: { avatarMediaId: null },
        });
      }
      if (profileId) {
        await prisma.memberProfile.updateMany({
          where: { id: profileId },
          data: { portraitMediaId: null },
        });
        await prisma.memberProfile.deleteMany({ where: { id: profileId } });
      }
      if (createdMediaIds.length > 0) {
        await prisma.mediaAsset.deleteMany({ where: { id: { in: createdMediaIds } } });
      }
      if (createdAccountIds.length > 0) {
        await prisma.account.deleteMany({ where: { id: { in: createdAccountIds } } });
      }
      if (clanId) {
        await prisma.clan.deleteMany({ where: { id: clanId } });
      }
    }
    if (moduleRef) {
      await moduleRef.close();
    }
  });

  it('chỉ dọn tệp PENDING quá hạn và READY mồ côi quá hạn, xóa object/thumbnail, ghi audit và idempotent khi chạy lại', async () => {
    const runTime = new Date();
    const beforeAuditTime = new Date(runTime.getTime() - 1000);

    const firstResult = await cleanupService.cleanupOrphans(runTime);
    expect(firstResult.pendingExpired).toBeGreaterThanOrEqual(1);
    expect(firstResult.unreferenced).toBeGreaterThanOrEqual(2);

    // Kiểm tra trạng thái từng tệp dữ liệu test
    const assetsAfter = await prisma.mediaAsset.findMany({
      where: { id: { in: createdMediaIds } },
      select: { id: true, status: true },
    });
    const statusById = new Map(assetsAfter.map((item) => [item.id, item.status]));

    expect(statusById.get(pendingOldId)).toBe(MediaStatus.DELETED);
    expect(statusById.get(readyOrphanOldId)).toBe(MediaStatus.DELETED);
    expect(statusById.get(readyRejectedRequestOldId)).toBe(MediaStatus.DELETED);
    expect(statusById.get(pendingRecentId)).toBe(MediaStatus.PENDING);
    expect(statusById.get(readyOrphanRecentId)).toBe(MediaStatus.READY);
    expect(statusById.get(readyAvatarOldId)).toBe(MediaStatus.READY);
    expect(statusById.get(readyPortraitOldId)).toBe(MediaStatus.READY);
    expect(statusById.get(readyAttachmentOldId)).toBe(MediaStatus.READY);
    expect(statusById.get(readyPendingRequestOldId)).toBe(MediaStatus.READY);
    expect(statusById.get(readyNestedPendingRequestOldId)).toBe(MediaStatus.READY);

    // Chỉ xóa object và thumbnail của 3 tệp bị dọn trong bộ dữ liệu test
    const deletedTestKeys = deletedKeys.filter((key) => key.startsWith(`${testKeyPrefix}/`));
    expect(deletedTestKeys).toHaveLength(4);
    expect(deletedTestKeys).toEqual(
      expect.arrayContaining([
        pendingOldKey,
        readyOrphanOldKey,
        readyOrphanOldThumbKey,
        readyRejectedRequestOldKey,
      ]),
    );

    // Có dòng audit MEDIA_CLEANUP mới chứa đủ 3 id test bị dọn
    const auditRows = await prisma.auditLog.findMany({
      where: {
        action: 'MEDIA_CLEANUP',
        entityType: 'MEDIA_ASSET',
        entityId: 'batch',
        at: { gte: beforeAuditTime },
      },
    });
    expect(auditRows.length).toBeGreaterThanOrEqual(1);
    expect(auditRows[0].actorId).toBeNull();
    const afterPayload = auditRows[0].after as {
      pendingExpired: number;
      unreferenced: number;
      ids: string[];
    };
    const deletedTestIdsInAudit = afterPayload.ids.filter((id) => createdMediaIds.includes(id));
    expect(deletedTestIdsInAudit).toHaveLength(3);
    expect(deletedTestIdsInAudit).toEqual(
      expect.arrayContaining([pendingOldId, readyOrphanOldId, readyRejectedRequestOldId]),
    );

    // Chạy lại lần 2 → không dọn thêm id dữ liệu test nào và không xóa thêm object của dữ liệu test
    const deletedTestKeysBeforeSecond = deletedKeys.filter((key) =>
      key.startsWith(`${testKeyPrefix}/`),
    ).length;
    await cleanupService.cleanupOrphans(runTime);

    const assetsAfterSecond = await prisma.mediaAsset.findMany({
      where: { id: { in: createdMediaIds } },
      select: { id: true, status: true },
    });
    const statusAfterSecondById = new Map(assetsAfterSecond.map((item) => [item.id, item.status]));
    expect(statusAfterSecondById.get(pendingOldId)).toBe(MediaStatus.DELETED);
    expect(statusAfterSecondById.get(readyOrphanOldId)).toBe(MediaStatus.DELETED);
    expect(statusAfterSecondById.get(readyRejectedRequestOldId)).toBe(MediaStatus.DELETED);
    expect(statusAfterSecondById.get(pendingRecentId)).toBe(MediaStatus.PENDING);
    expect(statusAfterSecondById.get(readyOrphanRecentId)).toBe(MediaStatus.READY);
    expect(statusAfterSecondById.get(readyAvatarOldId)).toBe(MediaStatus.READY);
    expect(statusAfterSecondById.get(readyPortraitOldId)).toBe(MediaStatus.READY);
    expect(statusAfterSecondById.get(readyAttachmentOldId)).toBe(MediaStatus.READY);
    expect(statusAfterSecondById.get(readyPendingRequestOldId)).toBe(MediaStatus.READY);
    expect(statusAfterSecondById.get(readyNestedPendingRequestOldId)).toBe(MediaStatus.READY);

    const deletedTestKeysAfterSecond = deletedKeys.filter((key) =>
      key.startsWith(`${testKeyPrefix}/`),
    );
    expect(deletedTestKeysAfterSecond).toHaveLength(deletedTestKeysBeforeSecond);
  });

  describe('xóa lại tệp còn sót trên kho lưu trữ', () => {
    const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60 * 1000);

    async function createDeleted(name: string, createdAt: Date) {
      const storageKey = `${testKeyPrefix}/${name}.jpg`;
      const asset = await prisma.mediaAsset.create({
        data: {
          clanId,
          uploaderId: accountId,
          kind: MediaKind.IMAGE,
          status: MediaStatus.DELETED,
          storageKey,
          fileName: `${name}.jpg`,
          mimeType: 'image/jpeg',
          sizeBytes: 10240,
          createdAt,
        },
      });
      createdMediaIds.push(asset.id);
      return asset;
    }

    const purgedAt = async (id: string) =>
      (await prisma.mediaAsset.findUniqueOrThrow({ where: { id } })).storagePurgedAt;

    it('kho lỗi thì lượt sau xóa lại, xóa xong thì không đụng tới nữa', async () => {
      const asset = await createDeleted('retry', minutesAgo(60));

      failingKeys.add(asset.storageKey);
      await cleanupService.purgeDeletedObjects();
      expect(await purgedAt(asset.id)).toBeNull();

      failingKeys.clear();
      await cleanupService.purgeDeletedObjects();
      expect(await purgedAt(asset.id)).not.toBeNull();

      await cleanupService.purgeDeletedObjects();
      expect(deletedKeys.filter((key) => key === asset.storageKey)).toHaveLength(1);
    });

    it('chờ URL tải lên hết hạn rồi mới chốt là đã xóa', async () => {
      const asset = await createDeleted('early', minutesAgo(3));

      await cleanupService.purgeDeletedObjects();
      expect(deletedKeys).not.toContain(asset.storageKey);

      await cleanupService.purgeDeletedObjects(new Date(Date.now() + 10 * 60 * 1000));
      expect(deletedKeys).toContain(asset.storageKey);
      expect(await purgedAt(asset.id)).not.toBeNull();
    });

    it('kho hỏng hẳn thì dừng sớm và nhường lượt sau cho tệp khác', async () => {
      const assets = [];
      for (let i = 0; i < 5; i += 1) assets.push(await createDeleted(`down-${i}`, minutesAgo(60)));
      const ids = assets.map((asset) => asset.id);
      // Đưa 5 tệp lên đầu hàng để không lẫn với dữ liệu của test khác
      for (const [i, id] of ids.entries()) {
        await prisma.mediaAsset.update({ where: { id }, data: { updatedAt: new Date(i + 1) } });
      }
      assets.forEach((asset) => failingKeys.add(asset.storageKey));

      mockStorage.deleteObject.mockClear();
      await cleanupService.purgeDeletedObjects();
      expect(mockStorage.deleteObject).toHaveBeenCalledTimes(3);

      const queue = await prisma.mediaAsset.findMany({
        where: { id: { in: ids } },
        orderBy: { updatedAt: 'asc' },
        select: { id: true },
      });
      expect(queue.slice(0, 2).map((row) => row.id)).toEqual(ids.slice(3));
      failingKeys.clear();
    });
  });

  it('phiên CSDL ở múi giờ Việt Nam vẫn dọn đúng mốc 24 giờ', async () => {
    const url = new URL(process.env.DATABASE_URL!);
    url.searchParams.set('options', '-c TimeZone=Asia/Ho_Chi_Minh');
    const tzPrisma = new PrismaClient({ datasourceUrl: url.toString() });
    const tzCleanup = new MediaCleanupService(
      tzPrisma as unknown as PrismaService,
      mockStorage as unknown as StorageClient,
      new ConfigService(),
      new AuditService(tzPrisma as unknown as PrismaService),
    );
    const createPending = async (name: string, ageHours: number) => {
      const asset = await prisma.mediaAsset.create({
        data: {
          clanId,
          uploaderId: accountId,
          kind: MediaKind.IMAGE,
          status: MediaStatus.PENDING,
          storageKey: `${testKeyPrefix}/tz-${name}.jpg`,
          fileName: `tz-${name}.jpg`,
          mimeType: 'image/jpeg',
          sizeBytes: 1024,
          createdAt: new Date(Date.now() - ageHours * 60 * 60 * 1000),
        },
      });
      createdMediaIds.push(asset.id);
      return asset.id;
    };

    try {
      const [zone] = await tzPrisma.$queryRaw<Array<{ TimeZone: string }>>`SHOW TIME ZONE`;
      expect(zone.TimeZone).toBe('Asia/Ho_Chi_Minh');
      // Lệch 7 giờ thì tệp 20 giờ tuổi đã bị coi là quá hạn
      const recentId = await createPending('moi', 20);
      const oldId = await createPending('cu', 25);

      await tzCleanup.cleanupOrphans();

      const recent = await prisma.mediaAsset.findUniqueOrThrow({ where: { id: recentId } });
      const old = await prisma.mediaAsset.findUniqueOrThrow({ where: { id: oldId } });
      expect(recent.status).toBe(MediaStatus.PENDING);
      expect(old.status).toBe(MediaStatus.DELETED);
      expect(Math.abs(old.updatedAt.getTime() - Date.now())).toBeLessThan(60_000);
    } finally {
      await tzPrisma.$disconnect();
    }
  });

  it('tuần tự hóa giữa lockMediaForAttach (FOR SHARE) và cleanupOrphans (FOR UPDATE SKIP LOCKED)', async () => {
    const suffix = randomUUID().replace(/-/g, '').slice(0, 8);
    const numericPart = String(Math.floor(1000000 + Math.random() * 8999999));

    const lockAccount = await prisma.account.create({
      data: {
        accountCode: `LCK${suffix.slice(0, 5).toUpperCase()}`,
        displayName: 'Tài khoản test khóa media',
        phone: `097${numericPart}`,
        passwordHash: 'hash-test',
        status: 'ACTIVE',
      },
    });
    createdAccountIds.push(lockAccount.id);

    const oldDate = new Date(Date.now() - 25 * 60 * 60 * 1000);
    const lockMediaKey = `${testKeyPrefix}/lock-race-${suffix}.jpg`;
    const lockMediaThumbKey = `${testKeyPrefix}/lock-race-${suffix}.thumb.webp`;
    const lockMedia = await prisma.mediaAsset.create({
      data: {
        clanId,
        uploaderId: lockAccount.id,
        kind: MediaKind.IMAGE,
        status: MediaStatus.READY,
        storageKey: lockMediaKey,
        thumbnailKey: lockMediaThumbKey,
        fileName: `lock-race-${suffix}.jpg`,
        mimeType: 'image/jpeg',
        sizeBytes: 10240,
        createdAt: oldDate,
      },
    });
    createdMediaIds.push(lockMedia.id);

    let resolveLockAcquired!: () => void;
    const lockAcquiredPromise = new Promise<void>((resolve) => {
      resolveLockAcquired = resolve;
    });
    let resolveReleaseLock!: () => void;
    const releaseLockPromise = new Promise<void>((resolve) => {
      resolveReleaseLock = resolve;
    });

    const txAPromise = prisma.$transaction(
      async (tx) => {
        const locked = await lockMediaForAttach(tx, lockMedia.id);
        expect(locked).not.toBeNull();
        expect(locked?.id).toBe(lockMedia.id);
        expect(locked?.status).toBe(MediaStatus.READY);

        resolveLockAcquired();
        await releaseLockPromise;

        await tx.account.update({
          where: { id: lockAccount.id },
          data: { avatarMediaId: lockMedia.id },
        });
      },
      { timeout: 15000 },
    );

    try {
      // Đợi transaction A giữ khóa FOR SHARE trên tệp READY mồ côi cũ
      await lockAcquiredPromise;

      // Chạy cleanupOrphans trong lúc A giữ khóa → SKIP LOCKED bỏ qua tệp này
      await cleanupService.cleanupOrphans(new Date());

      const assetDuringLock = await prisma.mediaAsset.findUnique({
        where: { id: lockMedia.id },
        select: { status: true },
      });
      expect(assetDuringLock?.status).toBe(MediaStatus.READY);
      expect(deletedKeys).not.toContain(lockMediaKey);
      expect(deletedKeys).not.toContain(lockMediaThumbKey);

      // Cho transaction A gắn avatar và commit
      resolveReleaseLock();
      await txAPromise;

      // Chạy cleanup lần nữa sau khi đã gắn avatar → vẫn không bị dọn
      await cleanupService.cleanupOrphans(new Date());

      const assetAfterCommit = await prisma.mediaAsset.findUnique({
        where: { id: lockMedia.id },
        select: { status: true },
      });
      expect(assetAfterCommit?.status).toBe(MediaStatus.READY);
      expect(deletedKeys).not.toContain(lockMediaKey);
      expect(deletedKeys).not.toContain(lockMediaThumbKey);
    } finally {
      resolveReleaseLock();
      await txAPromise.catch(() => undefined);
    }
  });
});
