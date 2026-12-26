import {
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { AccountStatus, Prisma } from '@prisma/client';
import type { Response } from 'express';
import { AccessTokenPayload, isCurrentSession } from '../auth/access-token';
import { TokenRevocationService } from '../auth/token-revocation.service';
import { PrismaService } from '../prisma/prisma.service';

export const DEFAULT_NOTIFICATION_STREAM_POLL_MS = 2000;
export const DEFAULT_NOTIFICATION_STREAM_PING_MS = 25_000;
export const DEFAULT_NOTIFICATION_STREAM_AUTH_CHECK_MS = 30_000;
export const MAX_STREAM_CONNECTIONS_PER_ACCOUNT = 5;
export const SSE_RETRY_MS = 5000;

export const NOTIFICATION_STREAM_PING_MS_TOKEN = Symbol('NOTIFICATION_STREAM_PING_MS_TOKEN');
export const NOTIFICATION_STREAM_AUTH_CHECK_MS_TOKEN = Symbol(
  'NOTIFICATION_STREAM_AUTH_CHECK_MS_TOKEN',
);

export interface NotificationStreamSnapshot {
  totalCount: number;
  unreadCount: number;
  latestAt: string | null;
}

interface AggregatedSnapshotRow {
  accountId: string;
  totalCount: number;
  unreadCount: number;
  latestAt: Date | null;
}

interface StreamConnection {
  id: number;
  accountId: string;
  token: string;
  res: Response;
  lastSnapshot: NotificationStreamSnapshot;
  cleanup: () => void;
}

const EMPTY_SNAPSHOT: NotificationStreamSnapshot = {
  totalCount: 0,
  unreadCount: 0,
  latestAt: null,
};

function isSnapshotChanged(
  prev: NotificationStreamSnapshot,
  next: NotificationStreamSnapshot,
): boolean {
  return (
    prev.totalCount !== next.totalCount ||
    prev.unreadCount !== next.unreadCount ||
    prev.latestAt !== next.latestAt
  );
}

function formatSignalEvent(snapshot: NotificationStreamSnapshot): string {
  const payload = JSON.stringify({
    unreadCount: snapshot.unreadCount,
    latestAt: snapshot.latestAt,
  });
  return `event: notifications\ndata: ${payload}\n\n`;
}

/**
 * Dịch vụ kênh SSE thời gian thực cho thông báo trong ứng dụng (B1-20 / UC-27 mở rộng):
 * - Chỉ đẩy tín hiệu (`unreadCount`, `latestAt`), không đẩy nội dung.
 * - Một vòng quét chung cho cả tiến trình mỗi `NOTIFICATION_STREAM_POLL_MS` (mặc định 2000ms),
 *   chỉ chạy khi có kết nối, không chồng lượt, dùng `.unref()`.
 * - Mỗi lượt quét chỉ thực hiện đúng một câu truy vấn gộp cho mọi tài khoản đang nối.
 * - Giữ kết nối bằng `: ping` mỗi 25 giây; kiểm lại phiên đăng nhập mỗi 30 giây
 *   (token hết hạn, bị thu hồi, hoặc tài khoản không còn ACTIVE thì đóng).
 * - Tối đa 5 kết nối mỗi tài khoản; vượt ngưỡng thì đóng kết nối cũ nhất.
 */
@Injectable()
export class NotificationStreamService implements OnModuleDestroy {
  private readonly logger = new Logger(NotificationStreamService.name);

  private readonly pollMs: number;
  private readonly pingMs: number;
  private readonly authCheckMs: number;

  private readonly connectionsByAccount = new Map<string, StreamConnection[]>();
  private readonly allConnections = new Set<StreamConnection>();
  private nextConnectionId = 1;

  private pollTimer: NodeJS.Timeout | null = null;
  private pingTimer: NodeJS.Timeout | null = null;
  private authCheckTimer: NodeJS.Timeout | null = null;

  private isPolling = false;
  private isRevalidating = false;
  private isDestroyed = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly jwt: JwtService,
    @Optional() private readonly tokenRevocation?: TokenRevocationService,
    @Optional() @Inject(NOTIFICATION_STREAM_PING_MS_TOKEN) pingMs?: number,
    @Optional() @Inject(NOTIFICATION_STREAM_AUTH_CHECK_MS_TOKEN) authCheckMs?: number,
  ) {
    const rawPoll = this.config.get<string | number>('NOTIFICATION_STREAM_POLL_MS');
    if (rawPoll === undefined || rawPoll === null || String(rawPoll).trim() === '') {
      this.pollMs = DEFAULT_NOTIFICATION_STREAM_POLL_MS;
    } else {
      const parsed = Number(rawPoll);
      if (Number.isFinite(parsed) && parsed === 0) {
        this.pollMs = 0;
      } else if (Number.isFinite(parsed) && parsed > 0) {
        this.pollMs = Math.floor(parsed);
      } else {
        this.pollMs = DEFAULT_NOTIFICATION_STREAM_POLL_MS;
      }
    }

    this.pingMs =
      typeof pingMs === 'number' && Number.isFinite(pingMs) && pingMs > 0
        ? Math.floor(pingMs)
        : DEFAULT_NOTIFICATION_STREAM_PING_MS;

    this.authCheckMs =
      typeof authCheckMs === 'number' && Number.isFinite(authCheckMs) && authCheckMs > 0
        ? Math.floor(authCheckMs)
        : DEFAULT_NOTIFICATION_STREAM_AUTH_CHECK_MS;
  }

  isEnabled(): boolean {
    return this.pollMs > 0 && !this.isDestroyed;
  }

  getActiveConnectionCount(): number {
    return this.allConnections.size;
  }

  getAccountConnectionCount(accountId: string): number {
    return this.connectionsByAccount.get(accountId)?.length ?? 0;
  }

  /**
   * Mở luồng SSE cho một tài khoản đã xác thực qua `JwtAuthGuard`.
   * - Nếu `NOTIFICATION_STREAM_POLL_MS=0`, ném 503 trước khi gửi header để client chuyển sang polling.
   * - Gửi ngay `retry: 5000` và tín hiệu `event: notifications` ban đầu khi mở kết nối.
   */
  async openStream(accountId: string, token: string, res: Response): Promise<void> {
    if (!this.isEnabled()) {
      throw new ServiceUnavailableException(
        'Kênh thông báo thời gian thực hiện đang tạm tắt, vui lòng dùng phương án hỏi định kỳ.',
      );
    }

    // Client có thể ngắt trong lúc chờ DB, khi đó sự kiện `close` phát trước lúc đăng ký kết nối
    let aborted = false;
    const onEarlyClose = () => {
      aborted = true;
    };
    res.once('close', onEarlyClose);
    let snapshots: Map<string, NotificationStreamSnapshot>;
    try {
      snapshots = await this.queryAccountSnapshots([accountId]);
    } finally {
      res.off('close', onEarlyClose);
    }
    if (aborted || this.isDestroyed || res.closed || res.writableEnded || res.destroyed) {
      return;
    }

    const initialSnapshot = snapshots.get(accountId) ?? { ...EMPTY_SNAPSHOT };

    res.status(HttpStatus.OK);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const accountList = this.connectionsByAccount.get(accountId) ?? [];
    while (accountList.length >= MAX_STREAM_CONNECTIONS_PER_ACCOUNT) {
      const oldest = accountList[0];
      if (!oldest) {
        break;
      }
      this.closeConnection(oldest);
    }

    let connection!: StreamConnection;
    const onDisconnect = () => {
      this.unregisterConnection(connection);
    };

    connection = {
      id: this.nextConnectionId++,
      accountId,
      token,
      res,
      lastSnapshot: { ...initialSnapshot },
      cleanup: () => {
        res.off('close', onDisconnect);
        res.off('error', onDisconnect);
      },
    };

    res.on('close', onDisconnect);
    res.on('error', onDisconnect);

    const updatedList = this.connectionsByAccount.get(accountId) ?? [];
    updatedList.push(connection);
    this.connectionsByAccount.set(accountId, updatedList);
    this.allConnections.add(connection);

    const initialWritten = this.safeWrite(
      connection,
      `retry: ${SSE_RETRY_MS}\n\n${formatSignalEvent(initialSnapshot)}`,
    );
    if (!initialWritten) {
      return;
    }

    this.ensureTimersRunning();
  }

  /**
   * Thực hiện một lượt quét gộp cho tất cả tài khoản đang kết nối.
   * Lỗi DB chỉ ghi log và thử lại ở lượt sau, tuyệt đối không đóng kết nối.
   */
  async pollOnce(): Promise<void> {
    if (this.isPolling || this.isDestroyed || this.allConnections.size === 0) {
      return;
    }

    this.isPolling = true;
    try {
      const accountIds = Array.from(this.connectionsByAccount.keys());
      if (accountIds.length === 0) {
        return;
      }

      const snapshots = await this.queryAccountSnapshots(accountIds);
      if (this.isDestroyed) {
        return;
      }

      for (const accountId of accountIds) {
        const connections = this.connectionsByAccount.get(accountId);
        if (!connections || connections.length === 0) {
          continue;
        }

        const nextSnapshot = snapshots.get(accountId) ?? EMPTY_SNAPSHOT;
        // Sao chép mảng vì safeWrite có thể gỡ kết nối lỗi trong lúc lặp
        for (const conn of [...connections]) {
          if (!this.allConnections.has(conn)) {
            continue;
          }
          if (isSnapshotChanged(conn.lastSnapshot, nextSnapshot)) {
            conn.lastSnapshot = { ...nextSnapshot };
            this.safeWrite(conn, formatSignalEvent(nextSnapshot));
          }
        }
      }
    } catch (err) {
      this.logger.warn(
        `Lỗi truy vấn DB khi quét kênh thông báo SSE (sẽ thử lại ở lượt sau): ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    } finally {
      this.isPolling = false;
    }
  }

  /**
   * Gửi dòng giữ kết nối `: ping` tới tất cả kết nối đang mở.
   */
  sendPing(): void {
    if (this.isDestroyed || this.allConnections.size === 0) {
      return;
    }
    for (const conn of [...this.allConnections]) {
      this.safeWrite(conn, ': ping\n\n');
    }
  }

  /**
   * Kiểm lại toàn bộ kết nối đang mở: đóng ngay nếu token hết hạn, bị thu hồi,
   * mật khẩu đã đổi sau khi cấp token, hoặc tài khoản không còn ACTIVE.
   */
  async revalidateConnections(): Promise<void> {
    if (this.isRevalidating || this.isDestroyed || this.allConnections.size === 0) {
      return;
    }

    this.isRevalidating = true;
    try {
      const snapshot = Array.from(this.allConnections);
      const uniqueTokens = Array.from(new Set(snapshot.map((c) => c.token)));
      const invalidTokens = new Set<string>();
      const payloads = new Map<string, AccessTokenPayload>();

      for (const token of uniqueTokens) {
        try {
          payloads.set(token, await this.jwt.verifyAsync<AccessTokenPayload>(token));
        } catch {
          invalidTokens.add(token);
        }
      }

      const tokensToCheck = uniqueTokens.filter((token) => !invalidTokens.has(token));
      if (this.tokenRevocation && tokensToCheck.length > 0) {
        try {
          for (const token of await this.tokenRevocation.findRevokedTokens(tokensToCheck)) {
            invalidTokens.add(token);
          }
        } catch (err) {
          this.logger.warn(
            `Lỗi kiểm tra thu hồi token cho kênh SSE (sẽ thử lại ở lượt sau): ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
        }
      }

      const remainingAccountIds = Array.from(
        new Set(
          snapshot.filter((c) => !invalidTokens.has(c.token)).map((c) => c.accountId),
        ),
      );

      let activeAccountsById: Map<string, { sessionVersion?: number }> | null = null;
      if (remainingAccountIds.length > 0) {
        try {
          const activeAccounts = await this.prisma.account.findMany({
            where: {
              id: { in: remainingAccountIds },
              status: AccountStatus.ACTIVE,
            },
            select: { id: true, sessionVersion: true },
          });
          activeAccountsById = new Map(activeAccounts.map((a) => [a.id, a]));
        } catch (err) {
          this.logger.warn(
            `Lỗi kiểm tra trạng thái tài khoản cho kênh SSE (sẽ thử lại ở lượt sau): ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
        }
      }

      for (const conn of snapshot) {
        if (!this.allConnections.has(conn)) {
          continue;
        }
        const tokenInvalid = invalidTokens.has(conn.token);
        const account = activeAccountsById?.get(conn.accountId);
        const accountInactive = activeAccountsById !== null && !account;
        const payload = payloads.get(conn.token);
        const sessionEnded = !!account && !!payload && !isCurrentSession(payload, account);
        if (tokenInvalid || accountInactive || sessionEnded) {
          this.closeConnection(conn);
        }
      }
    } finally {
      this.isRevalidating = false;
    }
  }

  onModuleDestroy(): void {
    this.isDestroyed = true;
    this.stopTimers();

    const active = Array.from(this.allConnections);
    this.allConnections.clear();
    this.connectionsByAccount.clear();

    for (const conn of active) {
      conn.cleanup();
      try {
        if (!conn.res.writableEnded && !conn.res.destroyed) {
          conn.res.end();
        }
      } catch {
        // Bỏ qua lỗi socket khi ứng dụng đang tắt
      }
    }
  }

  private async queryAccountSnapshots(
    accountIds: readonly string[],
  ): Promise<Map<string, NotificationStreamSnapshot>> {
    const result = new Map<string, NotificationStreamSnapshot>();
    if (accountIds.length === 0) {
      return result;
    }

    const rows = await this.prisma.$queryRaw<AggregatedSnapshotRow[]>(Prisma.sql`
      SELECT
        "accountId",
        COUNT(*)::int AS "totalCount",
        COUNT(*) FILTER (WHERE "read" = false)::int AS "unreadCount",
        MAX("createdAt") AS "latestAt"
      FROM "Notification"
      WHERE "channel" = 'IN_APP'::"NotificationChannel"
        AND "accountId" = ANY(${[...accountIds]}::text[])
      GROUP BY "accountId"
    `);

    for (const row of rows) {
      result.set(row.accountId, {
        totalCount: Number(row.totalCount) || 0,
        unreadCount: Number(row.unreadCount) || 0,
        latestAt:
          row.latestAt instanceof Date
            ? row.latestAt.toISOString()
            : row.latestAt
              ? new Date(row.latestAt).toISOString()
              : null,
      });
    }

    return result;
  }

  private safeWrite(conn: StreamConnection, chunk: string): boolean {
    if (conn.res.writableEnded || conn.res.destroyed) {
      this.unregisterConnection(conn);
      return false;
    }
    try {
      conn.res.write(chunk);
      return true;
    } catch {
      this.unregisterConnection(conn);
      return false;
    }
  }

  private closeConnection(conn: StreamConnection): void {
    this.unregisterConnection(conn);
    try {
      if (!conn.res.writableEnded && !conn.res.destroyed) {
        conn.res.end();
      }
    } catch {
      // Bỏ qua lỗi khi đóng kết nối đã ngắt
    }
  }

  private unregisterConnection(conn: StreamConnection): void {
    if (!this.allConnections.has(conn)) {
      return;
    }

    this.allConnections.delete(conn);
    conn.cleanup();

    const list = this.connectionsByAccount.get(conn.accountId);
    if (list) {
      const idx = list.indexOf(conn);
      if (idx !== -1) {
        list.splice(idx, 1);
      }
      if (list.length === 0) {
        this.connectionsByAccount.delete(conn.accountId);
      }
    }

    if (this.allConnections.size === 0) {
      this.stopTimers();
    }
  }

  private ensureTimersRunning(): void {
    if (this.isDestroyed || this.allConnections.size === 0 || this.pollMs <= 0) {
      return;
    }

    if (!this.pollTimer) {
      this.pollTimer = setInterval(() => {
        void this.pollOnce();
      }, this.pollMs);
      this.pollTimer.unref();
    }

    if (!this.pingTimer) {
      this.pingTimer = setInterval(() => {
        this.sendPing();
      }, this.pingMs);
      this.pingTimer.unref();
    }

    if (!this.authCheckTimer) {
      this.authCheckTimer = setInterval(() => {
        void this.revalidateConnections();
      }, this.authCheckMs);
      this.authCheckTimer.unref();
    }
  }

  private stopTimers(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.authCheckTimer) {
      clearInterval(this.authCheckTimer);
      this.authCheckTimer = null;
    }
  }
}
