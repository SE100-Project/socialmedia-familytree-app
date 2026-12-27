import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MediaStatus, Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { runAsLeader } from '../common/leader-lock';
import { PrismaService } from '../prisma/prisma.service';
import { unreferencedMediaSql } from './media-lock';
import { purgeMediaObjects, uploadClosedBefore } from './media-purge';
import { StorageClient } from './storage.client';

export const MEDIA_ORPHAN_GRACE_HOURS = 24;
export const MEDIA_CLEANUP_BATCH = 100;
/** Đủ cho cả hai nhóm vừa đánh dấu trong một lượt và phần còn sót của lượt trước. */
export const MEDIA_PURGE_BATCH = 300;
/** Lỗi liên tiếp chừng này lần thì coi như kho đang hỏng, để lượt sau làm tiếp. */
const MAX_CONSECUTIVE_PURGE_FAILURES = 3;

const DEFAULT_CLEANUP_INTERVAL_MINUTES = 60;

interface CandidateIdRow {
  id: string;
}

export interface MediaCleanupResult {
  pendingExpired: number;
  unreferenced: number;
}

/** Cột TIMESTAMP(3) lưu giờ UTC; truyền thẳng `Date` thì PostgreSQL đổi theo múi giờ của phiên (ADR-0013). */
function toUtcTimestampSql(date: Date): Prisma.Sql {
  return Prisma.sql`(${date.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;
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

    const pendingExpired = deletedPending.length;
    const unreferenced = deletedReady.length;

    if (pendingExpired + unreferenced > 0) {
      await this.audit.log({
        actorId: null,
        action: 'MEDIA_CLEANUP',
        entityType: 'MEDIA_ASSET',
        entityId: 'batch',
        after: {
          pendingExpired,
          unreferenced,
          ids: [...deletedPending, ...deletedReady],
        },
      });
    }

    await this.purgeDeletedObjects(now);

    return { pendingExpired, unreferenced };
  }

  /**
   * Xóa khỏi kho lưu trữ mọi tệp DELETED chưa xóa xong: vừa đánh dấu ở lượt này, lần trước kho bị lỗi,
   * hoặc bị xóa khi URL tải lên còn hạn. Tệp xóa hỏng được đẩy xuống cuối hàng để không chặn tệp khác.
   */
  async purgeDeletedObjects(now = new Date()): Promise<number> {
    const assets = await this.prisma.mediaAsset.findMany({
      where: {
        status: MediaStatus.DELETED,
        storagePurgedAt: null,
        createdAt: { lt: uploadClosedBefore(now) },
      },
      orderBy: { updatedAt: 'asc' },
      take: MEDIA_PURGE_BATCH,
      select: { id: true, storageKey: true, thumbnailKey: true, createdAt: true },
    });

    let purged = 0;
    let consecutiveFailures = 0;
    for (const asset of assets) {
      if (await purgeMediaObjects(this.prisma, this.storage, asset, now)) {
        purged += 1;
        consecutiveFailures = 0;
        continue;
      }
      await this.prisma.mediaAsset.updateMany({
        where: { id: asset.id },
        data: { updatedAt: new Date() },
      });
      consecutiveFailures += 1;
      if (consecutiveFailures >= MAX_CONSECUTIVE_PURGE_FAILURES) {
        this.logger.warn(
          `Kho lưu trữ đang lỗi, còn ${assets.length - purged} tệp chờ xóa ở lượt sau`,
        );
        break;
      }
    }
    return purged;
  }

  /**
   * Chọn tối đa MEDIA_CLEANUP_BATCH ứng viên quá hạn cho một trạng thái,
   * loại sẵn các tệp đang được tham chiếu để không chiếm chỗ trong lô 100.
   *
   * Phải loại cả các tệp nằm trong ProfileUpdateRequest ở trạng thái PENDING
   * (cả proposed->>'portraitMediaId' lẫn proposed->'profile'->>'portraitMediaId'):
   * khi yêu cầu cập nhật hồ sơ chưa được duyệt, ảnh chân dung đề xuất chưa gắn vào
   * MemberProfile.portraitMediaId nên nếu dọn sau 24 giờ sẽ làm hỏng yêu cầu đang chờ duyệt.
   */
  private async findOrphanCandidateIds(status: MediaStatus, cutoff: Date): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<CandidateIdRow[]>`
      SELECT m."id"
      FROM "MediaAsset" m
      WHERE m."status" = ${status}::"MediaStatus"
        AND m."createdAt" < ${toUtcTimestampSql(cutoff)}
        AND ${unreferencedMediaSql()}
      ORDER BY m."createdAt" ASC
      LIMIT ${MEDIA_CLEANUP_BATCH}
    `;

    return rows.map((row) => row.id);
  }

  /**
   * Đánh dấu DELETED nguyên tử trong transaction: khóa dòng ứng viên bằng
   * `FOR UPDATE SKIP LOCKED` (bỏ qua các dòng đang được luồng gắn media giữ khóa `FOR SHARE`),
   * sau đó `UPDATE ... RETURNING` với đầy đủ điều kiện `unreferencedMediaSql()` để chống
   * race condition xóa nhầm tệp vừa được gắn tham chiếu hoặc bị xóa đồng thời.
   */
  private async markOrphansDeleted(
    candidateIds: string[],
    expectedStatus: MediaStatus,
    cutoff: Date,
  ): Promise<string[]> {
    if (candidateIds.length === 0) {
      return [];
    }

    return this.prisma.$transaction(async (tx) => {
      const lockedRows = await tx.$queryRaw<CandidateIdRow[]>`
        SELECT m."id"
        FROM "MediaAsset" m
        WHERE m."id" = ANY(${candidateIds}::text[])
          AND m."status" = ${expectedStatus}::"MediaStatus"
          AND m."createdAt" < ${toUtcTimestampSql(cutoff)}
        ORDER BY m."id" ASC
        FOR UPDATE SKIP LOCKED
      `;

      const lockedIds = lockedRows.map((row) => row.id);
      if (lockedIds.length === 0) {
        return [];
      }

      const deletedRows = await tx.$queryRaw<CandidateIdRow[]>`
        UPDATE "MediaAsset" m
        SET "status" = 'DELETED'::"MediaStatus", "updatedAt" = now() AT TIME ZONE 'UTC'
        WHERE m."id" = ANY(${lockedIds}::text[])
          AND m."status" = ${expectedStatus}::"MediaStatus"
          AND m."createdAt" < ${toUtcTimestampSql(cutoff)}
          AND ${unreferencedMediaSql()}
        RETURNING m."id"
      `;
      return deletedRows.map((row) => row.id);
    });
  }

  private async runScheduledCleanup(): Promise<void> {
    if (this.isRunning) {
      this.logger.warn('Bỏ qua lượt dọn tệp media mồ côi vì lượt trước chưa hoàn tất');
      return;
    }

    this.isRunning = true;
    try {
      const run = await runAsLeader(this.prisma, 'media_cleanup', () => this.cleanupOrphans());
      if (run && (run.result.pendingExpired > 0 || run.result.unreferenced > 0)) {
        this.logger.log(
          `Đã dọn tệp media mồ côi: ${run.result.pendingExpired} PENDING hết hạn, ${run.result.unreferenced} READY không còn tham chiếu`,
        );
      }
    } catch (err) {
      this.logger.warn(`Lỗi khi chạy lịch dọn tệp media mồ côi: ${(err as Error).message}`);
    } finally {
      this.isRunning = false;
    }
  }
}
