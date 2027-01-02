import { performance } from 'node:perf_hooks';
import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AccountStatus, NotificationChannel, Prisma, RequestStatus } from '@prisma/client';
import { parseWebOrigins } from '../common/web-origins';
import { PrismaService } from '../prisma/prisma.service';
import {
  DEFAULT_SMTP_SEND_TIMEOUT_MS,
  MailTransport,
  MailTransportError,
} from './mail.transport';
import { getEmailSubject, isSingleValidEmail, NOTIFICATION_TYPES } from './notification.types';

export const EMAIL_OUTBOX_BATCH_SIZE = 20;
export const EMAIL_OUTBOX_MAX_ATTEMPTS = 5;
export const EMAIL_OUTBOX_LEASE_MINUTES = 5;
export const EMAIL_OUTBOX_BACKOFF_MINUTES = [1, 5, 15, 60] as const;
export const EMAIL_OUTBOX_SEND_TIMEOUT_MS = Symbol('EMAIL_OUTBOX_SEND_TIMEOUT_MS');

const DEFAULT_EMAIL_OUTBOX_INTERVAL_SECONDS = 30;
const MAX_LAST_ERROR_LENGTH = 200;
const SENT_AT_PERSIST_MAX_ATTEMPTS = 3;
const SENT_AT_PERSIST_RETRY_BASE_MS = 50;

export type EmailOutboxSkipReason =
  | 'SKIPPED_RECIPIENT'
  | 'SKIPPED_STALE'
  | 'SKIPPED_EVENT_CHANGED'
  | 'SKIPPED_SCOPE';

export interface EmailPreSendCheckInput {
  id: string;
  accountId: string;
  type: string;
  refId: string | null;
  dedupeKey: string | null;
  content?: string;
  now?: Date;
}

export type EmailPreSendCheck = (
  row: EmailPreSendCheckInput,
) => Promise<EmailOutboxSkipReason | null> | EmailOutboxSkipReason | null;

interface ClaimedEmailRow {
  id: string;
  accountId: string;
  type: string;
  content: string;
  refId: string | null;
  dedupeKey: string | null;
  attempts: number;
}

export interface EmailOutboxBatchResult {
  claimed: number;
  sent: number;
  retried: number;
  failed: number;
  skipped: number;
  exhausted: number;
}

/**
 * Tạo đồng hồ đơn điệu neo tại mốc đầu `baseNow`:
 * thời điểm hiện tại = `baseNow` + thời gian đơn điệu đã trôi qua kể từ đầu lô.
 */
function createMonotonicBatchClock(baseNow: Date): () => Date {
  const baseMs = baseNow.getTime();
  const startMonotonicMs = performance.now();
  return () => {
    const elapsedMs = Math.max(0, Math.round(performance.now() - startMonotonicMs));
    return new Date(baseMs + elapsedMs);
  };
}

/**
 * Chuyển mốc thời gian JS (UTC) sang biểu thức SQL `timestamp without time zone` theo UTC,
 * tránh lệ thuộc biến TimeZone của phiên PostgreSQL khi chạy `$queryRaw` / `$executeRaw`.
 */
function toUtcTimestampSql(date: Date): Prisma.Sql {
  return Prisma.sql`(${date.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const handle = setTimeout(resolve, ms);
    handle.unref();
  });
}

/**
 * Chuẩn hóa lỗi gửi email thành mã lỗi ngắn (tối đa 200 ký tự),
 * tuyệt đối không đưa thông điệp thô (có thể chứa địa chỉ email người nhận) vào lastError.
 */
function formatSafeErrorCode(err: unknown): string {
  if (err && typeof err === 'object') {
    const maybeErr = err as { code?: unknown; responseCode?: unknown; name?: unknown };
    const rawCode =
      typeof maybeErr.code === 'string'
        ? maybeErr.code.replace(/[^A-Za-z0-9_.:-]/g, '').slice(0, 64)
        : '';
    const rawResp =
      typeof maybeErr.responseCode === 'number' && Number.isInteger(maybeErr.responseCode)
        ? String(maybeErr.responseCode)
        : '';

    if (rawCode && rawResp) {
      return `${rawCode}_${rawResp}`.slice(0, MAX_LAST_ERROR_LENGTH);
    }
    if (rawCode) {
      return rawCode.slice(0, MAX_LAST_ERROR_LENGTH);
    }
    if (rawResp) {
      return `SMTP_${rawResp}`.slice(0, MAX_LAST_ERROR_LENGTH);
    }
    if (typeof maybeErr.name === 'string' && maybeErr.name !== 'Error') {
      const safeName = maybeErr.name.replace(/[^A-Za-z0-9_.:-]/g, '').slice(0, 64);
      if (safeName) {
        return safeName;
      }
    }
  }
  return 'SMTP_SEND_ERROR';
}

/**
 * Worker gửi email outbox định kỳ cho bảng Notification (channel = EMAIL).
 * - Nhận và xử lý TỪNG dòng một (tối đa 20 lượt, mỗi lượt LIMIT 1 FOR UPDATE SKIP LOCKED)
 *   với hạn giữ 5 phút tính từ thời điểm nhận dòng đó để lô chậm không bị hết hạn giữa chừng.
 * - Mọi câu lệnh cập nhật trạng thái sau khi nhận đều có điều kiện { id, attempts, sentAt: null, failedAt: null }.
 * - Tách riêng khối gửi email và khối ghi sentAt (thử lại tối đa 3 lần khi DB lỗi) để không gửi lặp thư.
 * - Giới hạn tổng thời gian mỗi lần gửi 60 giây (< hạn giữ 5 phút).
 */
@Injectable()
export class EmailOutboxService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(EmailOutboxService.name);
  private timer: NodeJS.Timeout | null = null;
  private isRunning = false;
  private activeBatch: Promise<void> | null = null;
  private readonly sendTimeoutMs: number;
  private readonly preSendChecks = new Map<string, EmailPreSendCheck[]>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly mailTransport: MailTransport,
    private readonly config: ConfigService,
    @Optional() @Inject(EMAIL_OUTBOX_SEND_TIMEOUT_MS) sendTimeoutMs?: number,
  ) {
    this.sendTimeoutMs =
      typeof sendTimeoutMs === 'number' && Number.isFinite(sendTimeoutMs) && sendTimeoutMs > 0
        ? sendTimeoutMs
        : DEFAULT_SMTP_SEND_TIMEOUT_MS;
  }

  onModuleInit(): void {
    const nodeEnv = this.config.get<string>('NODE_ENV') ?? process.env.NODE_ENV;
    if (nodeEnv === 'test') {
      return;
    }

    const rawInterval = this.config.get<string | number>('EMAIL_OUTBOX_INTERVAL_SECONDS');
    const intervalSeconds =
      rawInterval === undefined || rawInterval === null || String(rawInterval).trim() === ''
        ? DEFAULT_EMAIL_OUTBOX_INTERVAL_SECONDS
        : Number(rawInterval);

    if (!Number.isFinite(intervalSeconds) || intervalSeconds <= 0) {
      return;
    }

    const intervalMs = Math.floor(intervalSeconds * 1000);
    this.timer = setInterval(() => {
      void this.runScheduledBatch();
    }, intervalMs);
    this.timer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.activeBatch) {
      try {
        await this.activeBatch;
      } catch {
        // Lỗi của lượt đang chạy đã được ghi log trong runScheduledBatch
      }
    }
  }

  /**
   * Đăng ký bước kiểm tra nghiệp vụ trước khi gửi email cho các loại thông báo chỉ định.
   * Trả về hàm hủy đăng ký để phục vụ vòng đời module và kiểm thử.
   */
  registerPreSendCheck(types: string[], check: EmailPreSendCheck): () => void {
    const uniqueTypes = Array.from(new Set(types));
    for (const type of uniqueTypes) {
      const checks = this.preSendChecks.get(type) ?? [];
      checks.push(check);
      this.preSendChecks.set(type, checks);
    }

    return () => {
      for (const type of uniqueTypes) {
        const checks = this.preSendChecks.get(type);
        if (!checks) {
          continue;
        }
        const remaining = checks.filter((fn) => fn !== check);
        if (remaining.length === 0) {
          this.preSendChecks.delete(type);
        } else {
          this.preSendChecks.set(type, remaining);
        }
      }
    };
  }

  /**
   * Xử lý tối đa 20 email outbox đến hạn bằng cách nhận và gửi từng dòng một.
   * `now` là mốc đầu lô; thời điểm xử lý thực tế của từng dòng = `now` + thời gian đơn điệu đã trôi.
   */
  async processBatch(now = new Date()): Promise<EmailOutboxBatchResult> {
    const getCurrentTime = createMonotonicBatchClock(now);
    const startTime = getCurrentTime();

    // Thu hồi các dòng đã đủ 5 lần thử và quá hạn giữ nhưng chưa có sentAt (tiến trình chết ở lần cuối)
    const exhausted = await this.reapExhaustedRows(startTime);

    if (!this.mailTransport.isConfigured()) {
      return {
        claimed: 0,
        sent: 0,
        retried: 0,
        failed: 0,
        skipped: 0,
        exhausted,
      };
    }

    let claimed = 0;
    let sent = 0;
    let retried = 0;
    let failed = 0;
    let skipped = 0;
    const processedIds: string[] = [];

    for (let i = 0; i < EMAIL_OUTBOX_BATCH_SIZE; i += 1) {
      const claimTime = getCurrentTime();
      const row = await this.claimOneEmail(claimTime, processedIds);
      if (!row) {
        break;
      }

      processedIds.push(row.id);
      claimed += 1;

      const outcome = await this.deliverSingleEmail(row, getCurrentTime);
      if (outcome === 'sent') {
        sent += 1;
      } else if (outcome === 'skipped') {
        skipped += 1;
      } else if (outcome === 'failed') {
        failed += 1;
      } else {
        retried += 1;
      }
    }

    return {
      claimed,
      sent,
      retried,
      failed,
      skipped,
      exhausted,
    };
  }

  private async reapExhaustedRows(now: Date): Promise<number> {
    const nowUtcSql = toUtcTimestampSql(now);
    const count = await this.prisma.$executeRaw(Prisma.sql`
      UPDATE "Notification"
      SET "failedAt" = ${nowUtcSql},
          "lastError" = 'ATTEMPTS_EXHAUSTED'
      WHERE "channel" = 'EMAIL'::"NotificationChannel"
        AND "sentAt" IS NULL
        AND "failedAt" IS NULL
        AND "attempts" >= ${EMAIL_OUTBOX_MAX_ATTEMPTS}
        AND ("nextAttemptAt" IS NULL OR "nextAttemptAt" <= ${nowUtcSql})
    `);
    return Number(count);
  }

  private async claimOneEmail(
    claimTime: Date,
    excludeIds: string[],
  ): Promise<ClaimedEmailRow | null> {
    const leaseUntil = new Date(claimTime.getTime() + EMAIL_OUTBOX_LEASE_MINUTES * 60 * 1000);
    const claimUtcSql = toUtcTimestampSql(claimTime);
    const leaseUntilUtcSql = toUtcTimestampSql(leaseUntil);
    const excludeClause =
      excludeIds.length > 0
        ? Prisma.sql`AND NOT ("id" = ANY(${excludeIds}::text[]))`
        : Prisma.empty;

    // Dùng CTE MATERIALIZED để ép PostgreSQL chỉ chạy LIMIT 1 FOR UPDATE SKIP LOCKED đúng một lần;
    // viết WHERE "id" IN (SELECT ... LIMIT 1) có thể bị planner chọn Nested Loop Semi Join và đánh giá lại
    // subquery cho từng dòng ngoài, làm một câu UPDATE nhận và giữ hạn nhiều dòng cùng lúc.
    const rows = await this.prisma.$queryRaw<ClaimedEmailRow[]>(Prisma.sql`
      WITH picked AS MATERIALIZED (
        SELECT "id"
        FROM "Notification"
        WHERE "channel" = 'EMAIL'::"NotificationChannel"
          AND "sentAt" IS NULL
          AND "failedAt" IS NULL
          AND "attempts" < ${EMAIL_OUTBOX_MAX_ATTEMPTS}
          AND ("nextAttemptAt" IS NULL OR "nextAttemptAt" <= ${claimUtcSql})
          ${excludeClause}
        ORDER BY "createdAt" ASC, "id" ASC
        LIMIT 1
        FOR UPDATE SKIP LOCKED
      )
      UPDATE "Notification" AS n
      SET "attempts" = n."attempts" + 1,
          "nextAttemptAt" = ${leaseUntilUtcSql}
      FROM picked
      WHERE n."id" = picked."id"
      RETURNING n."id", n."accountId", n."type", n."content", n."refId", n."dedupeKey", n."attempts"
    `);

    return rows[0] ?? null;
  }

  private async deliverSingleEmail(
    row: ClaimedEmailRow,
    getCurrentTime: () => Date,
  ): Promise<'sent' | 'skipped' | 'retried' | 'failed'> {
    // 1. Kiểm tra lại người nhận và tính hợp lệ nghiệp vụ trước khi gửi email
    let recipientEmail: string;
    try {
      const account = await this.prisma.account.findUnique({
        where: { id: row.accountId },
        select: { id: true, status: true, email: true },
      });

      const trimmedEmail = account?.email?.trim() ?? '';
      if (
        !account ||
        account.status !== AccountStatus.ACTIVE ||
        !trimmedEmail ||
        !isSingleValidEmail(trimmedEmail)
      ) {
        await this.markSkipped(row, getCurrentTime(), 'SKIPPED_RECIPIENT');
        return 'skipped';
      }

      // Kiểm tra lại lời mời trước khi gửi: lời mời đã bị hủy/đã xử lý/không tồn tại thì bỏ qua
      if (row.type === NOTIFICATION_TYPES.INVITATION_RECEIVED) {
        const invitation = row.refId
          ? await this.prisma.invitation.findUnique({
              where: { id: row.refId },
              select: { id: true, status: true },
            })
          : null;
        if (!invitation || invitation.status !== RequestStatus.PENDING) {
          await this.markSkipped(row, getCurrentTime(), 'SKIPPED_STALE');
          return 'skipped';
        }
      }

      // Kiểm tra các bước đăng ký thêm (vd: sự kiện / lịch giỗ EVENT_*)
      const registeredChecks = this.preSendChecks.get(row.type) ?? [];
      if (row.type.startsWith('EVENT_') && registeredChecks.length === 0) {
        throw Object.assign(
          new Error(`Chưa đăng ký bước kiểm tra trước khi gửi cho loại ${row.type}`),
          { code: 'PRE_SEND_CHECK_MISSING' },
        );
      }
      for (const check of registeredChecks) {
        const skipReason = await check({
          id: row.id,
          accountId: row.accountId,
          type: row.type,
          refId: row.refId,
          dedupeKey: row.dedupeKey,
          content: row.content,
          now: getCurrentTime(),
        });
        if (skipReason) {
          await this.markSkipped(row, getCurrentTime(), skipReason);
          return 'skipped';
        }
      }

      recipientEmail = trimmedEmail;
    } catch (err) {
      return this.handleSendFailure(row, getCurrentTime(), err);
    }

    // 2. Khối gửi email (độc lập với khối ghi sentAt; quá 60s ném lỗi timeout)
    const subject = getEmailSubject(row.type);
    const text = this.buildEmailText(row.content);
    const messageId = `<${row.id}@giapha.local>`;

    try {
      await this.sendWithTimeout({
        to: recipientEmail,
        subject,
        text,
        messageId,
      });
    } catch (err) {
      return this.handleSendFailure(row, getCurrentTime(), err);
    }

    // 3. Khối ghi sentAt sau khi thư đã được nhận: lỗi DB ở đây KHÔNG được rơi vào nhánh lỗi gửi/backoff
    await this.persistSentAtWithRetry(row, getCurrentTime);
    return 'sent';
  }

  private async sendWithTimeout(payload: {
    to: string;
    subject: string;
    text: string;
    messageId: string;
  }): Promise<void> {
    const sendPromise = this.mailTransport.send(payload, { timeoutMs: this.sendTimeoutMs });
    // Tránh unhandled rejection nếu promise gốc reject sau khi timeout thắng race
    void sendPromise.catch(() => undefined);

    let timeoutHandle: NodeJS.Timeout | null = null;
    try {
      await Promise.race([
        sendPromise,
        new Promise<never>((_, reject) => {
          timeoutHandle = setTimeout(() => {
            this.mailTransport.discardTransporter?.();
            reject(
              new MailTransportError(
                'MAIL_SEND_TIMEOUT',
                'Quá thời gian tối đa khi gửi email',
              ),
            );
          }, this.sendTimeoutMs);
          timeoutHandle.unref();
        }),
      ]);
    } finally {
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
      }
    }
  }

  private async markSkipped(
    row: ClaimedEmailRow,
    at: Date,
    reasonCode: EmailOutboxSkipReason,
  ): Promise<void> {
    await this.prisma.notification.updateMany({
      where: {
        id: row.id,
        attempts: row.attempts,
        sentAt: null,
        failedAt: null,
      },
      data: {
        failedAt: at,
        lastError: reasonCode,
      },
    });
  }

  private async persistSentAtWithRetry(
    row: ClaimedEmailRow,
    getCurrentTime: () => Date,
  ): Promise<void> {
    const sentAt = getCurrentTime();
    for (let attempt = 1; attempt <= SENT_AT_PERSIST_MAX_ATTEMPTS; attempt += 1) {
      try {
        await this.prisma.notification.updateMany({
          where: {
            id: row.id,
            attempts: row.attempts,
            sentAt: null,
            failedAt: null,
          },
          data: {
            sentAt,
            lastError: null,
          },
        });
        return;
      } catch (err) {
        if (attempt < SENT_AT_PERSIST_MAX_ATTEMPTS) {
          await sleepMs(SENT_AT_PERSIST_RETRY_BASE_MS * attempt);
        } else {
          this.logger.error(
            `Email đã gửi thành công nhưng không thể ghi sentAt sau ${SENT_AT_PERSIST_MAX_ATTEMPTS} lần thử (id=${row.id}, attempts=${row.attempts}, code=${formatSafeErrorCode(err)})`,
          );
        }
      }
    }
  }

  private async handleSendFailure(
    row: ClaimedEmailRow,
    failedTime: Date,
    err: unknown,
  ): Promise<'retried' | 'failed'> {
    const errorCode = formatSafeErrorCode(err);
    const exhaustedNow = row.attempts >= EMAIL_OUTBOX_MAX_ATTEMPTS;

    try {
      if (exhaustedNow) {
        await this.prisma.notification.updateMany({
          where: {
            id: row.id,
            attempts: row.attempts,
            sentAt: null,
            failedAt: null,
          },
          data: {
            failedAt: failedTime,
            lastError: errorCode,
          },
        });
      } else {
        const backoffMinutes =
          EMAIL_OUTBOX_BACKOFF_MINUTES[row.attempts - 1] ??
          EMAIL_OUTBOX_BACKOFF_MINUTES[EMAIL_OUTBOX_BACKOFF_MINUTES.length - 1];
        const nextAttemptAt = new Date(failedTime.getTime() + backoffMinutes * 60 * 1000);
        await this.prisma.notification.updateMany({
          where: {
            id: row.id,
            attempts: row.attempts,
            sentAt: null,
            failedAt: null,
          },
          data: {
            nextAttemptAt,
            lastError: errorCode,
          },
        });
      }
    } catch {
      this.logger.warn(
        `Không thể cập nhật trạng thái lỗi cho email outbox (id=${row.id}, attempts=${row.attempts}, code=${errorCode})`,
      );
    }

    this.logger.warn(
      `Gửi email outbox thất bại (id=${row.id}, attempts=${row.attempts}/${EMAIL_OUTBOX_MAX_ATTEMPTS}, code=${errorCode})`,
    );
    return exhaustedNow ? 'failed' : 'retried';
  }

  private buildEmailText(content: string): string {
    const webOrigin = this.resolveHomepageUrl();
    if (!webOrigin) {
      return content;
    }
    return `${content}\n\nTruy cập hệ thống: ${webOrigin}`;
  }

  private resolveHomepageUrl(): string | null {
    const raw = parseWebOrigins(this.config.get<string>('WEB_ORIGIN'))[0];
    if (!raw) {
      return null;
    }
    try {
      // Chỉ giữ nguyên origin trang chủ, không tự ghép thêm route
      return new URL(raw).origin;
    } catch {
      return raw;
    }
  }

  private runScheduledBatch(): Promise<void> {
    if (this.isRunning) {
      this.logger.warn('Bỏ qua lượt gửi email outbox vì lượt trước chưa hoàn tất');
      return this.activeBatch ?? Promise.resolve();
    }

    this.isRunning = true;
    const batchPromise = (async () => {
      try {
        const result = await this.processBatch();
        if (result.claimed > 0 || result.exhausted > 0) {
          this.logger.log(
            `Xử lý email outbox: nhận=${result.claimed}, đã gửi=${result.sent}, hẹn thử lại=${result.retried}, thất bại=${result.failed}, bỏ qua=${result.skipped}, hết lượt=${result.exhausted}`,
          );
        }
      } catch (err) {
        this.logger.warn(`Lỗi khi chạy lượt email outbox: ${formatSafeErrorCode(err)}`);
      } finally {
        this.isRunning = false;
        this.activeBatch = null;
      }
    })();

    this.activeBatch = batchPromise;
    return batchPromise;
  }
}
