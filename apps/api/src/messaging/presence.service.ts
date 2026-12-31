import { Injectable } from '@nestjs/common';

export const MAX_SOCKETS_PER_USER = 10;

@Injectable()
export class PresenceService {
  private readonly socketsByAccount = new Map<string, Set<string>>();
  private readonly clanByAccount = new Map<string, string>();
  private readonly lastSeenByAccount = new Map<string, Date>();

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
    return { becameOnline: !wasOnline, count: set.size };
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
}
