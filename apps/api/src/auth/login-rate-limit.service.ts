import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Cột thời gian của Prisma là `timestamp` (không múi giờ) lưu giờ UTC, còn tham số `Date` trong raw SQL
 * được gửi dạng `timestamptz`. Quy đổi tường minh về UTC để so sánh/ghi không phụ thuộc múi giờ phiên
 * PostgreSQL (vd `Asia/Bangkok` làm lệch 7 giờ) và khớp với dữ liệu Prisma ORM đọc/ghi.
 */
function utcTimestamp(value: Date | null): Prisma.Sql {
  return Prisma.sql`(${value}::timestamptz AT TIME ZONE 'UTC')`;
}

export interface RateLimitEntry {
  key: string;
  maxAttempts: number;
}

/**
 * Bộ đếm giới hạn tần suất đăng nhập chia sẻ trên PostgreSQL (NFR-02).
 * - Dùng `INSERT ... ON CONFLICT DO UPDATE` nguyên tử để chống race condition giữa nhiều API node.
 * - Mọi bản ghi (kể cả dưới ngưỡng 5 lần) đều có `windowEndsAt` (TTL 15 phút) và được dọn định kỳ.
 * - Hỗ trợ đồng thời giới hạn theo định danh/tài khoản (5 lần) và theo IP client (20 lần).
 * - `reserveAttempt()` giữ lượt thử nguyên tử TRƯỚC khi kiểm tra mật khẩu, nên các request đồng thời
 *   không thể cùng vượt qua bước kiểm tra giới hạn rồi mới cập nhật bộ đếm.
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
      throw this.tooManyAttemptsMessage(maxRemainingMinutes);
    }
  }

  async recordFailure(entries: RateLimitEntry[], now = new Date()): Promise<void> {
    const deduped = this.dedupeEntries(entries);
    if (deduped.size === 0) return;

    const windowEndsAt = new Date(now.getTime() + LoginRateLimitService.WINDOW_MS);
    const blockEndsAt = new Date(now.getTime() + LoginRateLimitService.BLOCK_MS);
    const nowSql = utcTimestamp(now);
    const windowEndsAtSql = utcTimestamp(windowEndsAt);
    const blockEndsAtSql = utcTimestamp(blockEndsAt);

    for (const [key, maxAttempts] of deduped.entries()) {
      const initialBlockedUntilSql = utcTimestamp(1 >= maxAttempts ? blockEndsAt : null);

      await this.prisma.$executeRaw`
        INSERT INTO "LoginRateLimit" ("key", "attempts", "windowEndsAt", "blockedUntil", "updatedAt")
        VALUES (${key}, 1, ${windowEndsAtSql}, ${initialBlockedUntilSql}, ${nowSql})
        ON CONFLICT ("key") DO UPDATE SET
          "attempts" = CASE
            WHEN "LoginRateLimit"."windowEndsAt" <= ${nowSql}
              AND ("LoginRateLimit"."blockedUntil" IS NULL OR "LoginRateLimit"."blockedUntil" <= ${nowSql})
            THEN 1
            ELSE "LoginRateLimit"."attempts" + 1
          END,
          "windowEndsAt" = CASE
            WHEN "LoginRateLimit"."windowEndsAt" <= ${nowSql}
              AND ("LoginRateLimit"."blockedUntil" IS NULL OR "LoginRateLimit"."blockedUntil" <= ${nowSql})
            THEN ${windowEndsAtSql}
            ELSE "LoginRateLimit"."windowEndsAt"
          END,
          "blockedUntil" = CASE
            WHEN (
              CASE
                WHEN "LoginRateLimit"."windowEndsAt" <= ${nowSql}
                  AND ("LoginRateLimit"."blockedUntil" IS NULL OR "LoginRateLimit"."blockedUntil" <= ${nowSql})
                THEN 1
                ELSE "LoginRateLimit"."attempts" + 1
              END
            ) >= ${maxAttempts}
            THEN ${blockEndsAtSql}
            ELSE NULL
          END,
          "updatedAt" = ${nowSql}
      `;
    }

    // Dọn định kỳ các bản ghi đã hết cửa sổ TTL (bao gồm cả các key chưa chạm ngưỡng 5 lần)
    if (now.getTime() - this.lastPruneAt >= 60_000) {
      await this.pruneExpired(now).catch(() => undefined);
    }
  }

  /**
   * Giữ một lượt thử cho mọi key trong MỘT transaction, trước khi kiểm tra mật khẩu.
   * - Mỗi key được tăng nguyên tử bằng UPSERT; khóa dòng của PostgreSQL tuần tự hóa các request đồng thời.
   * - Key đang bị chặn không được tăng (mệnh đề `WHERE` của `DO UPDATE` không trả về dòng) → 429.
   * - Lượt thứ `maxAttempts` vẫn được thử và đặt `blockedUntil`; request đến sau bị chặn ngay.
   * - Ném 429 bên trong transaction để mọi key đã tăng trước đó được rollback.
   */
  async reserveAttempt(entries: RateLimitEntry[], now = new Date()): Promise<void> {
    const deduped = this.dedupeEntries(entries);
    if (deduped.size === 0) return;

    const windowEndsAt = new Date(now.getTime() + LoginRateLimitService.WINDOW_MS);
    const blockEndsAt = new Date(now.getTime() + LoginRateLimitService.BLOCK_MS);
    const nowSql = utcTimestamp(now);
    const windowEndsAtSql = utcTimestamp(windowEndsAt);
    const blockEndsAtSql = utcTimestamp(blockEndsAt);
    // Sắp xếp key để các transaction đồng thời luôn khóa dòng theo cùng thứ tự (tránh deadlock)
    const orderedKeys = [...deduped.keys()].sort();

    await this.prisma.$transaction(async (tx) => {
      for (const key of orderedKeys) {
        const maxAttempts = deduped.get(key)!;
        const initialBlockedUntilSql = utcTimestamp(1 >= maxAttempts ? blockEndsAt : null);

        const rows = await tx.$queryRaw<{ attempts: number }[]>`
          INSERT INTO "LoginRateLimit" ("key", "attempts", "windowEndsAt", "blockedUntil", "updatedAt")
          VALUES (${key}, 1, ${windowEndsAtSql}, ${initialBlockedUntilSql}, ${nowSql})
          ON CONFLICT ("key") DO UPDATE SET
            "attempts" = CASE
              WHEN "LoginRateLimit"."windowEndsAt" <= ${nowSql} THEN 1
              ELSE "LoginRateLimit"."attempts" + 1
            END,
            "windowEndsAt" = CASE
              WHEN "LoginRateLimit"."windowEndsAt" <= ${nowSql} THEN ${windowEndsAtSql}
              ELSE "LoginRateLimit"."windowEndsAt"
            END,
            "blockedUntil" = CASE
              WHEN (
                CASE
                  WHEN "LoginRateLimit"."windowEndsAt" <= ${nowSql} THEN 1
                  ELSE "LoginRateLimit"."attempts" + 1
                END
              ) >= ${maxAttempts}
              THEN ${blockEndsAtSql}
              ELSE NULL
            END,
            "updatedAt" = ${nowSql}
          WHERE "LoginRateLimit"."blockedUntil" IS NULL OR "LoginRateLimit"."blockedUntil" <= ${nowSql}
          RETURNING "attempts"
        `;

        const attempts = rows[0]?.attempts;
        if (attempts === undefined || Number(attempts) > maxAttempts) {
          const rec = await tx.loginRateLimit.findUnique({ where: { key } });
          throw this.tooManyAttempts(rec?.blockedUntil ?? blockEndsAt, now);
        }
      }
    });

    if (now.getTime() - this.lastPruneAt >= 60_000) {
      await this.pruneExpired(now).catch(() => undefined);
    }
  }

  /**
   * Trả lại một lượt đã giữ bởi `reserveAttempt()` (vd đăng nhập thành công không tính vào hạn mức IP).
   * Giảm nguyên tử `attempts` (không âm) và bỏ chặn nếu số lượt còn lại dưới ngưỡng.
   */
  async releaseAttempt(entries: RateLimitEntry[], now = new Date()): Promise<void> {
    const nowSql = utcTimestamp(now);
    for (const [key, maxAttempts] of this.dedupeEntries(entries).entries()) {
      await this.prisma.$executeRaw`
        UPDATE "LoginRateLimit" SET
          "attempts" = GREATEST("attempts" - 1, 0),
          "blockedUntil" = CASE
            WHEN GREATEST("attempts" - 1, 0) < ${maxAttempts} THEN NULL
            ELSE "blockedUntil"
          END,
          "updatedAt" = ${nowSql}
        WHERE "key" = ${key}
      `;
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

  private dedupeEntries(entries: RateLimitEntry[]): Map<string, number> {
    const deduped = new Map<string, number>();
    for (const entry of entries) {
      if (!entry.key) continue;
      const existing = deduped.get(entry.key);
      deduped.set(
        entry.key,
        existing !== undefined ? Math.min(existing, entry.maxAttempts) : entry.maxAttempts,
      );
    }
    return deduped;
  }

  private tooManyAttempts(blockedUntil: Date, now: Date): HttpException {
    const remainingMinutes = Math.max(
      1,
      Math.ceil((blockedUntil.getTime() - now.getTime()) / 60_000),
    );
    return this.tooManyAttemptsMessage(remainingMinutes);
  }

  private tooManyAttemptsMessage(remainingMinutes: number): HttpException {
    return new HttpException(
      `Bạn đã nhập sai mật khẩu quá số lần cho phép. Vui lòng thử lại sau ${remainingMinutes} phút.`,
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
