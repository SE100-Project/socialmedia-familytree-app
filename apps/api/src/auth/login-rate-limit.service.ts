import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

export interface RateLimitEntry {
  key: string;
  maxAttempts: number;
}

/**
 * Bộ đếm giới hạn tần suất đăng nhập chia sẻ trên PostgreSQL (NFR-02).
 * - Dùng `INSERT ... ON CONFLICT DO UPDATE` nguyên tử để chống race condition giữa nhiều API node.
 * - Mọi bản ghi (kể cả dưới ngưỡng 5 lần) đều có `windowEndsAt` (TTL 15 phút) và được dọn định kỳ.
 * - Hỗ trợ đồng thời giới hạn theo định danh/tài khoản (5 lần) và theo IP client (20 lần).
 */
@Injectable()
export class LoginRateLimitService {
  static readonly IDENTIFIER_MAX_ATTEMPTS = 5;
  static readonly IP_MAX_ATTEMPTS = 20;
  static readonly WINDOW_MS = 15 * 60 * 1000;
  static readonly BLOCK_MS = 15 * 60 * 1000;

  private lastPruneAt = 0;

  constructor(private readonly prisma: PrismaService) {}

  async assertAllowed(keys: string[], now = new Date()): Promise<void> {
    const uniqueKeys = [...new Set(keys.filter(Boolean))];
    if (uniqueKeys.length === 0) return;

    const records = await this.prisma.loginRateLimit.findMany({
      where: { key: { in: uniqueKeys } },
    });

    let maxRemainingMinutes = 0;
    for (const rec of records) {
      if (rec.blockedUntil && rec.blockedUntil > now) {
        const remainingMinutes = Math.max(
          1,
          Math.ceil((rec.blockedUntil.getTime() - now.getTime()) / 60_000),
        );
        if (remainingMinutes > maxRemainingMinutes) {
          maxRemainingMinutes = remainingMinutes;
        }
      }
    }

    if (maxRemainingMinutes > 0) {
      throw new HttpException(
        `Bạn đã nhập sai mật khẩu quá số lần cho phép. Vui lòng thử lại sau ${maxRemainingMinutes} phút.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  async recordFailure(entries: RateLimitEntry[], now = new Date()): Promise<void> {
    const deduped = new Map<string, number>();
    for (const entry of entries) {
      if (!entry.key) continue;
      const existing = deduped.get(entry.key);
      deduped.set(
        entry.key,
        existing !== undefined ? Math.min(existing, entry.maxAttempts) : entry.maxAttempts,
      );
    }

    if (deduped.size === 0) return;

    const windowEndsAt = new Date(now.getTime() + LoginRateLimitService.WINDOW_MS);
    const blockEndsAt = new Date(now.getTime() + LoginRateLimitService.BLOCK_MS);

    for (const [key, maxAttempts] of deduped.entries()) {
      const initialBlockedUntil = 1 >= maxAttempts ? blockEndsAt : null;

      await this.prisma.$executeRaw`
        INSERT INTO "LoginRateLimit" ("key", "attempts", "windowEndsAt", "blockedUntil", "updatedAt")
        VALUES (${key}, 1, ${windowEndsAt}, ${initialBlockedUntil}, ${now})
        ON CONFLICT ("key") DO UPDATE SET
          "attempts" = CASE
            WHEN "LoginRateLimit"."windowEndsAt" <= ${now}
              AND ("LoginRateLimit"."blockedUntil" IS NULL OR "LoginRateLimit"."blockedUntil" <= ${now})
            THEN 1
            ELSE "LoginRateLimit"."attempts" + 1
          END,
          "windowEndsAt" = CASE
            WHEN "LoginRateLimit"."windowEndsAt" <= ${now}
              AND ("LoginRateLimit"."blockedUntil" IS NULL OR "LoginRateLimit"."blockedUntil" <= ${now})
            THEN ${windowEndsAt}
            ELSE "LoginRateLimit"."windowEndsAt"
          END,
          "blockedUntil" = CASE
            WHEN (
              CASE
                WHEN "LoginRateLimit"."windowEndsAt" <= ${now}
                  AND ("LoginRateLimit"."blockedUntil" IS NULL OR "LoginRateLimit"."blockedUntil" <= ${now})
                THEN 1
                ELSE "LoginRateLimit"."attempts" + 1
              END
            ) >= ${maxAttempts}
            THEN ${blockEndsAt}
            ELSE NULL
          END,
          "updatedAt" = ${now}
      `;
    }

    // Dọn định kỳ các bản ghi đã hết cửa sổ TTL (bao gồm cả các key chưa chạm ngưỡng 5 lần)
    if (now.getTime() - this.lastPruneAt >= 60_000) {
      await this.pruneExpired(now).catch(() => undefined);
    }
  }

  async reset(keys: string[]): Promise<void> {
    const uniqueKeys = [...new Set(keys.filter(Boolean))];
    if (uniqueKeys.length === 0) return;

    await this.prisma.loginRateLimit.deleteMany({
      where: { key: { in: uniqueKeys } },
    });
  }

  async pruneExpired(now = new Date()): Promise<number> {
    const res = await this.prisma.loginRateLimit.deleteMany({
      where: {
        windowEndsAt: { lte: now },
        OR: [{ blockedUntil: null }, { blockedUntil: { lte: now } }],
      },
    });
    this.lastPruneAt = now.getTime();
    return res.count;
  }
}
