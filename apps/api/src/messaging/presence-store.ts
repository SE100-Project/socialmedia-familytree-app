import { Logger } from '@nestjs/common';

export const PRESENCE_STORE = Symbol('PRESENCE_STORE');
export const DEFAULT_PRESENCE_TTL_SECONDS = 120;
const LAST_SEEN_TTL_SECONDS = 7 * 24 * 60 * 60;

/** Giao diện kho presence chia sẻ giữa nhiều instance (ví dụ Redis). */
export interface PresenceStore {
  connect?(): Promise<void>;
  disconnect?(): Promise<void>;
  setOnline(clanId: string, accountId: string, instanceId: string): Promise<void>;
  setOffline(
    clanId: string,
    accountId: string,
    instanceId: string,
    lastSeenAt: Date,
  ): Promise<void>;
  getOnlineAccountIdsInClan(clanId: string): Promise<string[]>;
  getLastSeenAt(accountId: string): Promise<Date | null>;
}

interface RedisClientLike {
  connect(): Promise<void>;
  quit(): Promise<void>;
  sAdd(key: string, value: string): Promise<number>;
  sRem(key: string, value: string): Promise<number>;
  sMembers(key: string): Promise<string[]>;
  expire(key: string, seconds: number): Promise<boolean>;
  set(key: string, value: string, options?: { EX?: number }): Promise<unknown>;
  get(key: string): Promise<string | null>;
  on?(event: string, listener: (err: unknown) => void): void;
}

function resolvePresenceTtlSeconds(raw = process.env.PRESENCE_TTL_SECONDS): number {
  const parsed = Number.parseInt(raw?.trim() ?? '', 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_PRESENCE_TTL_SECONDS;
  }
  return parsed;
}

/**
 * Kho presence dùng Redis qua dynamic import để không buộc cài thêm gói `redis`
 * khi chạy đơn lẻ. Nếu thiếu gói hoặc Redis lỗi thì tự hạ cấp về bộ nhớ cục bộ.
 */
export class RedisPresenceStore implements PresenceStore {
  private readonly logger = new Logger(RedisPresenceStore.name);
  private readonly ttlSeconds: number;
  private client: RedisClientLike | null = null;

  constructor(private readonly url: string, ttlSeconds = resolvePresenceTtlSeconds()) {
    this.ttlSeconds = ttlSeconds;
  }

  private clanOnlineKey(clanId: string): string {
    return `presence:clan:${clanId}:online`;
  }

  private accountInstancesKey(accountId: string): string {
    return `presence:account:${accountId}:instances`;
  }

  private lastSeenKey(accountId: string): string {
    return `presence:account:${accountId}:lastSeen`;
  }

  async connect(): Promise<void> {
    if (this.client) return;
    try {
      const mod = (await import('redis' as string)) as {
        createClient?: (opts: { url: string }) => RedisClientLike;
      };
      if (typeof mod?.createClient !== 'function') {
        this.logger.warn('Gói "redis" không cung cấp createClient; bỏ qua đồng bộ presence Redis.');
        return;
      }

      const client = mod.createClient({ url: this.url });
      client.on?.('error', (err) => {
        this.logger.warn(
          `Lỗi kết nối Redis presence: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
      await client.connect();
      this.client = client;
    } catch (err) {
      this.client = null;
      this.logger.warn(
        `Không thể khởi tạo Redis presence store; tiếp tục dùng bộ nhớ cục bộ (${err instanceof Error ? err.message : String(err)})`,
      );
    }
  }

  async disconnect(): Promise<void> {
    const active = this.client;
    this.client = null;
    if (!active) return;
    try {
      await active.quit();
    } catch (err) {
      this.logger.warn(
        `Lỗi đóng kết nối Redis presence: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async setOnline(clanId: string, accountId: string, instanceId: string): Promise<void> {
    if (!this.client) return;
    try {
      const instancesKey = this.accountInstancesKey(accountId);
      const clanKey = this.clanOnlineKey(clanId);
      await this.client.sAdd(instancesKey, instanceId);
      await this.client.expire(instancesKey, this.ttlSeconds);
      await this.client.sAdd(clanKey, accountId);
      await this.client.expire(clanKey, this.ttlSeconds);
    } catch (err) {
      this.logger.warn(
        `Không thể ghi trạng thái online lên Redis: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async setOffline(
    clanId: string,
    accountId: string,
    instanceId: string,
    lastSeenAt: Date,
  ): Promise<void> {
    if (!this.client) return;
    try {
      const instancesKey = this.accountInstancesKey(accountId);
      await this.client.sRem(instancesKey, instanceId);
      const remaining = await this.client.sMembers(instancesKey);
      if (remaining.length === 0) {
        await this.client.sRem(this.clanOnlineKey(clanId), accountId);
      }
      await this.client.set(this.lastSeenKey(accountId), lastSeenAt.toISOString(), {
        EX: LAST_SEEN_TTL_SECONDS,
      });
    } catch (err) {
      this.logger.warn(
        `Không thể ghi trạng thái offline lên Redis: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async getOnlineAccountIdsInClan(clanId: string): Promise<string[]> {
    if (!this.client) return [];
    try {
      return await this.client.sMembers(this.clanOnlineKey(clanId));
    } catch (err) {
      this.logger.warn(
        `Không thể đọc danh sách online từ Redis: ${err instanceof Error ? err.message : String(err)}`,
      );
      return [];
    }
  }

  async getLastSeenAt(accountId: string): Promise<Date | null> {
    if (!this.client) return null;
    try {
      const raw = await this.client.get(this.lastSeenKey(accountId));
      if (!raw) return null;
      const parsed = new Date(raw);
      return Number.isNaN(parsed.getTime()) ? null : parsed;
    } catch (err) {
      this.logger.warn(
        `Không thể đọc lastSeen từ Redis: ${err instanceof Error ? err.message : String(err)}`,
      );
      return null;
    }
  }
}
