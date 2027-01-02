import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import * as crypto from 'crypto';
import { PRESENCE_STORE, PresenceStore, RedisPresenceStore } from './presence-store';

export const MAX_SOCKETS_PER_USER = 10;

@Injectable()
export class PresenceService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PresenceService.name);
  private readonly instanceId = crypto.randomUUID();
  private readonly socketsByAccount = new Map<string, Set<string>>();
  private readonly clanByAccount = new Map<string, string>();
  private readonly lastSeenByAccount = new Map<string, Date>();
  private store?: PresenceStore;

  constructor(@Optional() @Inject(PRESENCE_STORE) store?: PresenceStore) {
    this.store = store;
  }

  async onModuleInit(): Promise<void> {
    if (!this.store && process.env.NODE_ENV !== 'test') {
      const redisUrl = process.env.REDIS_URL?.trim();
      if (redisUrl) {
        this.store = new RedisPresenceStore(redisUrl);
      }
    }
    if (this.store?.connect) {
      await this.store.connect();
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.store?.disconnect) {
      await this.store.disconnect();
    }
  }

  canRegisterSocket(accountId: string): boolean {
    return this.getSocketCount(accountId) < MAX_SOCKETS_PER_USER;
  }

  getSocketCount(accountId: string): number {
    return this.socketsByAccount.get(accountId)?.size ?? 0;
  }

  registerSocket(
    clanId: string,
    accountId: string,
    socketId: string,
  ): { becameOnline: boolean; count: number } {
    let set = this.socketsByAccount.get(accountId);
    const wasOnline = Boolean(set && set.size > 0);
    if (!set) {
      set = new Set<string>();
      this.socketsByAccount.set(accountId, set);
    }
    set.add(socketId);
    this.clanByAccount.set(accountId, clanId);

    const becameOnline = !wasOnline;
    if (becameOnline && this.store) {
      void this.store.setOnline(clanId, accountId, this.instanceId).catch((err) => {
        this.logger.warn(
          `Lỗi đồng bộ setOnline (accountId=${accountId}): ${err instanceof Error ? err.message : String(err)}`,
        );
      });
    }

    return { becameOnline, count: set.size };
  }

  unregisterSocket(
    accountId: string,
    socketId: string,
  ): { becameOffline: boolean; lastSeenAt: Date | null; clanId: string | null } {
    const clanId = this.clanByAccount.get(accountId) ?? null;
    const set = this.socketsByAccount.get(accountId);
    if (!set) {
      return { becameOffline: false, lastSeenAt: null, clanId };
    }
    set.delete(socketId);
    if (set.size > 0) {
      return { becameOffline: false, lastSeenAt: null, clanId };
    }
    this.socketsByAccount.delete(accountId);
    const lastSeenAt = new Date();
    this.lastSeenByAccount.set(accountId, lastSeenAt);

    if (clanId && this.store) {
      void this.store.setOffline(clanId, accountId, this.instanceId, lastSeenAt).catch((err) => {
        this.logger.warn(
          `Lỗi đồng bộ setOffline (accountId=${accountId}): ${err instanceof Error ? err.message : String(err)}`,
        );
      });
    }

    return { becameOffline: true, lastSeenAt, clanId };
  }

  isOnline(accountId: string): boolean {
    return this.getSocketCount(accountId) > 0;
  }

  getLastSeenAt(accountId: string): Date | null {
    return this.lastSeenByAccount.get(accountId) ?? null;
  }

  getOnlineAccountIdsInClan(clanId: string): string[] {
    const online: string[] = [];
    for (const [accountId, sockets] of this.socketsByAccount.entries()) {
      if (sockets.size > 0 && this.clanByAccount.get(accountId) === clanId) {
        online.push(accountId);
      }
    }
    return online;
  }

  async getOnlineAccountIdsInClanAsync(clanId: string): Promise<string[]> {
    const merged = new Set<string>(this.getOnlineAccountIdsInClan(clanId));
    if (this.store) {
      try {
        const remote = await this.store.getOnlineAccountIdsInClan(clanId);
        for (const accountId of remote) {
          merged.add(accountId);
        }
      } catch (err) {
        this.logger.warn(
          `Không thể đọc danh sách online từ presence store (clanId=${clanId}): ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    return [...merged];
  }
}
