import { Injectable } from '@nestjs/common';
import * as crypto from 'crypto';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Kho thu hồi JWT chia sẻ bền vững trên PostgreSQL (FR-02 / NFR-02).
 * - Chỉ lưu SHA-256 hash của token (không lưu token rõ).
 * - Hoạt động đồng bộ giữa nhiều API instance sau load balancer và giữ trạng thái sau restart.
 * - Tự động dọn bản ghi đã vượt quá thời điểm hết hạn (`expiresAt`).
 */
@Injectable()
export class TokenRevocationService {
  private lastPruneAt = 0;

  constructor(private readonly prisma: PrismaService) {}

  private hashToken(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  async pruneExpired(now = new Date()): Promise<number> {
    const res = await this.prisma.revokedToken.deleteMany({
      where: { expiresAt: { lte: now } },
    });
    this.lastPruneAt = now.getTime();
    return res.count;
  }

  async revoke(token: string, expUnixSeconds?: number): Promise<void> {
    if (!token) return;
    const now = new Date();
    const expiresAtMs =
      typeof expUnixSeconds === 'number' && Number.isFinite(expUnixSeconds)
        ? expUnixSeconds * 1000
        : now.getTime() + 15 * 60 * 1000;

    if (expiresAtMs <= now.getTime()) return;

    const tokenHash = this.hashToken(token);
    const expiresAt = new Date(expiresAtMs);

    await this.prisma.revokedToken.upsert({
      where: { tokenHash },
      create: { tokenHash, expiresAt },
      update: { expiresAt },
    });

    // Dọn định kỳ các bản ghi hết hạn tối đa mỗi 60 giây để tránh phình bảng
    if (now.getTime() - this.lastPruneAt >= 60_000) {
      await this.pruneExpired(now).catch(() => undefined);
    }
  }

  /** Kiểm tra nhiều token bằng một truy vấn, trả về các token đã bị thu hồi. */
  async findRevokedTokens(tokens: string[]): Promise<Set<string>> {
    const tokenByHash = new Map(tokens.map((token) => [this.hashToken(token), token]));
    const rows = await this.prisma.revokedToken.findMany({
      where: { tokenHash: { in: Array.from(tokenByHash.keys()) }, expiresAt: { gt: new Date() } },
      select: { tokenHash: true },
    });
    return new Set(rows.map((row) => tokenByHash.get(row.tokenHash)!));
  }

  async isRevoked(token: string): Promise<boolean> {
    if (!token) return false;
    const tokenHash = this.hashToken(token);
    const row = await this.prisma.revokedToken.findUnique({
      where: { tokenHash },
      select: { expiresAt: true },
    });

    if (!row) return false;
    if (row.expiresAt <= new Date()) {
      await this.prisma.revokedToken
        .deleteMany({ where: { tokenHash, expiresAt: { lte: new Date() } } })
        .catch(() => undefined);
      return false;
    }
    return true;
  }
}
