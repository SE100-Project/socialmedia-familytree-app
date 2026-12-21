import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MediaStatus } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { StorageClient } from './storage.client';

export const MEDIA_ORPHAN_GRACE_HOURS = 24;
export const MEDIA_CLEANUP_BATCH = 100;

const DEFAULT_CLEANUP_INTERVAL_MINUTES = 60;

interface CandidateIdRow {
  id: string;
}

interface DeletedMediaAssetRow {
  id: string;
  storageKey: string;
  thumbnailKey: string | null;
}

export interface MediaCleanupResult {
  pendingExpired: number;
  unreferenced: number;
}

@Injectable()
export class MediaCleanupService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MediaCleanupService.name);
  private timer: NodeJS.Timeout | null = null;
  private isRunning = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageClient,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
  ) {}

  onModuleInit(): void {
    const nodeEnv = this.config.get<string>('NODE_ENV') ?? process.env.NODE_ENV;
    if (nodeEnv === 'test') {
      return;
    }

    const rawInterval = this.config.get<string | number>('MEDIA_CLEANUP_INTERVAL_MINUTES');
    const intervalMinutes =
      rawInterval === undefined || rawInterval === null || String(rawInterval).trim() === ''
        ? DEFAULT_CLEANUP_INTERVAL_MINUTES
        : Number(rawInterval);

    if (!Number.isFinite(intervalMinutes) || intervalMinutes <= 0) {
      return;
    }

    const intervalMs = Math.floor(intervalMinutes * 60 * 1000);
    this.timer = setInterval(() => {
      void this.runScheduledCleanup();
    }, intervalMs);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async cleanupOrphans(now = new Date()): Promise<MediaCleanupResult> {
    const cutoff = new Date(now.getTime() - MEDIA_ORPHAN_GRACE_HOURS * 60 * 60 * 1000);

    const [pendingCandidates, readyCandidates] = await Promise.all([
      this.findOrphanCandidateIds(MediaStatus.PENDING, cutoff),
      this.findOrphanCandidateIds(MediaStatus.READY, cutoff),
    ]);

    const deletedPending = await this.markOrphansDeleted(
      pendingCandidates,
      MediaStatus.PENDING,
      cutoff,
    );
    const deletedReady = await this.markOrphansDeleted(readyCandidates, MediaStatus.READY, cutoff);

    const deletedAssets = [...deletedPending, ...deletedReady];
    const pendingExpired = deletedPending.length;
    const unreferenced = deletedReady.length;
    const deletedIds: string[] = [];

    for (const asset of deletedAssets) {
      deletedIds.push(asset.id);
      await this.safeDeleteAssetObjects(asset);
    }

    if (pendingExpired + unreferenced > 0) {
      await this.audit.log({
        actorId: null,
        action: 'MEDIA_CLEANUP',
        entityType: 'MEDIA_ASSET',
        entityId: 'batch',
        after: {
          pendingExpired,
          unreferenced,
          ids: deletedIds,
        },
      });
    }

    return { pendingExpired, unreferenced };
  }

  /**
   * Chọn tối đa MEDIA_CLEANUP_BATCH ứng viên quá hạn cho một trạng thái,
   * loại sẵn các tệp đang được tham chiếu để không chiếm chỗ trong lô 100.
   *
   * Phải loại cả các tệp nằm trong ProfileUpdateRequest ở trạng thái PENDING
   * (proposed->>'portraitMediaId'): khi yêu cầu cập nhật hồ sơ chưa được duyệt,
   * ảnh chân dung đề xuất chưa gắn vào MemberProfile.portraitMediaId nên nếu dọn
   * sau 24 giờ sẽ làm hỏng yêu cầu đang chờ duyệt.
   */
  private async findOrphanCandidateIds(status: MediaStatus, cutoff: Date): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<CandidateIdRow[]>`
      SELECT m."id"
      FROM "MediaAsset" m
      WHERE m."status" = ${status}::"MediaStatus"
        AND m."createdAt" < ${cutoff}
        AND NOT EXISTS (SELECT 1 FROM "Account" a WHERE a."avatarMediaId" = m."id")
        AND NOT EXISTS (SELECT 1 FROM "MemberProfile" p WHERE p."portraitMediaId" = m."id")
        AND NOT EXISTS (SELECT 1 FROM "Attachment" t WHERE t."mediaAssetId" = m."id")
        AND NOT EXISTS (
          SELECT 1
          FROM "ProfileUpdateRequest" r
          WHERE r."status" = 'PENDING'::"RequestStatus"
            AND r."proposed"->>'portraitMediaId' = m."id"
        )
      ORDER BY m."createdAt" ASC
      LIMIT ${MEDIA_CLEANUP_BATCH}
    `;

    return rows.map((row) => row.id);
  }

  /**
   * Đánh dấu DELETED nguyên tử bằng UPDATE ... RETURNING với đầy đủ điều kiện NOT EXISTS
   * (bao gồm cả yêu cầu cập nhật hồ sơ PENDING lưu portraitMediaId trong JSON) để chống
   * race condition nếu tệp vừa được gắn tham chiếu hoặc bị xóa đồng thời.
   */
  private async markOrphansDeleted(
    candidateIds: string[],
    expectedStatus: MediaStatus,
    cutoff: Date,
  ): Promise<DeletedMediaAssetRow[]> {
    if (candidateIds.length === 0) {
      return [];
    }

    return this.prisma.$queryRaw<DeletedMediaAssetRow[]>`
      UPDATE "MediaAsset" m
      SET "status" = 'DELETED'::"MediaStatus", "updatedAt" = now()
      WHERE m."id" = ANY(${candidateIds}::text[])
        AND m."status" = ${expectedStatus}::"MediaStatus"
        AND m."createdAt" < ${cutoff}
        AND NOT EXISTS (SELECT 1 FROM "Account" a WHERE a."avatarMediaId" = m."id")
        AND NOT EXISTS (SELECT 1 FROM "MemberProfile" p WHERE p."portraitMediaId" = m."id")
        AND NOT EXISTS (SELECT 1 FROM "Attachment" t WHERE t."mediaAssetId" = m."id")
        AND NOT EXISTS (
          SELECT 1
          FROM "ProfileUpdateRequest" r
          WHERE r."status" = 'PENDING'::"RequestStatus"
            AND r."proposed"->>'portraitMediaId' = m."id"
        )
      RETURNING m."id", m."storageKey", m."thumbnailKey"
    `;
  }

  private async runScheduledCleanup(): Promise<void> {
    if (this.isRunning) {
      this.logger.warn('Bỏ qua lượt dọn tệp media mồ côi vì lượt trước chưa hoàn tất');
      return;
    }

    this.isRunning = true;
    try {
      const result = await this.cleanupOrphans();
      if (result.pendingExpired > 0 || result.unreferenced > 0) {
        this.logger.log(
          `Đã dọn tệp media mồ côi: ${result.pendingExpired} PENDING hết hạn, ${result.unreferenced} READY không còn tham chiếu`,
        );
      }
    } catch (err) {
      this.logger.warn(`Lỗi khi chạy lịch dọn tệp media mồ côi: ${(err as Error).message}`);
    } finally {
      this.isRunning = false;
    }
  }

  private async safeDeleteAssetObjects(asset: {
    storageKey: string;
    thumbnailKey: string | null;
  }): Promise<void> {
    await this.safeDeleteObject(asset.storageKey);
    if (asset.thumbnailKey) {
      await this.safeDeleteObject(asset.thumbnailKey);
    }
  }

  private async safeDeleteObject(key: string): Promise<void> {
    try {
      await this.storage.deleteObject(key);
    } catch (err) {
      this.logger.warn(
        `Không xóa được object ${key} trong lượt dọn tệp mồ côi: ${(err as Error).message}`,
      );
    }
  }
}
