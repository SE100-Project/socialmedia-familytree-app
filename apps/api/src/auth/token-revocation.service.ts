import { Injectable } from '@nestjs/common';
import * as crypto from 'crypto';

/**
 * Lưu danh sách hash của JWT đã đăng xuất cho tới khi token hết hạn tự nhiên (FR-02 / NFR-02).
 * Không lưu token dạng rõ trong bộ nhớ hay log.
 */
@Injectable()
export class TokenRevocationService {
  private readonly revoked = new Map<string, number>();

  private hashToken(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  private pruneExpired(now = Date.now()): void {
    for (const [key, expiresAtMs] of this.revoked.entries()) {
      if (expiresAtMs <= now) {
        this.revoked.delete(key);
      }
    }
  }

  revoke(token: string, expUnixSeconds?: number): void {
    if (!token) return;
    const now = Date.now();
    if (this.revoked.size > 1000) {
      this.pruneExpired(now);
    }
    const expiresAtMs =
      typeof expUnixSeconds === 'number' && Number.isFinite(expUnixSeconds)
        ? expUnixSeconds * 1000
        : now + 15 * 60 * 1000;
    if (expiresAtMs > now) {
      this.revoked.set(this.hashToken(token), expiresAtMs);
    }
  }

  isRevoked(token: string): boolean {
    if (!token) return false;
    const key = this.hashToken(token);
    const expiresAtMs = this.revoked.get(key);
    if (!expiresAtMs) return false;
    if (expiresAtMs <= Date.now()) {
      this.revoked.delete(key);
      return false;
    }
    return true;
  }

  clear(): void {
    this.revoked.clear();
  }
}
