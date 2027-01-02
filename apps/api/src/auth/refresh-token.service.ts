import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { AccountStatus } from '@prisma/client';
import * as crypto from 'crypto';
import { PrismaService } from '../prisma/prisma.service';

export const DEFAULT_REFRESH_TOKEN_TTL_DAYS = 30;
const MIN_REFRESH_TOKEN_TTL_DAYS = 1;
const MAX_REFRESH_TOKEN_TTL_DAYS = 90;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export interface RefreshTokenMeta {
  ipAddress?: string;
  userAgent?: string;
  familyId?: string;
}

export interface IssuedRefreshToken {
  id: string;
  rawToken: string;
  familyId: string;
  expiresAt: Date;
  ttlMs: number;
}

export interface RotatedRefreshToken {
  account: {
    id: string;
    accountCode: string;
    phone: string;
    email: string | null;
    status: AccountStatus;
    sessionVersion: number;
  };
  rawToken: string;
  expiresAt: Date;
  ttlMs: number;
}

/** Đọc TTL refresh token (ngày) từ JWT_REFRESH_TTL_DAYS, kẹp trong khoảng [1, 90]. */
export function resolveRefreshTokenTtlDays(raw = process.env.JWT_REFRESH_TTL_DAYS): number {
  const parsed = Number.parseInt(raw?.trim() ?? '', 10);
  if (!Number.isFinite(parsed) || Number.isNaN(parsed)) {
    return DEFAULT_REFRESH_TOKEN_TTL_DAYS;
  }
  return Math.min(MAX_REFRESH_TOKEN_TTL_DAYS, Math.max(MIN_REFRESH_TOKEN_TTL_DAYS, parsed));
}

/** Băm refresh token bằng SHA-256 hex trước khi lưu hoặc tra cứu trong CSDL. */
export function hashRefreshToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

/**
 * Dịch vụ quản lý Refresh Token dài hạn có xoay vòng (rotation) và phát hiện dùng lại token cũ.
 * Chỉ lưu hash SHA-256 trong PostgreSQL, tuyệt đối không ghi log token rõ.
 */
@Injectable()
export class RefreshTokenService {
  private readonly logger = new Logger(RefreshTokenService.name);

  constructor(private readonly prisma: PrismaService) {}

  private getTtlMs(): number {
    return resolveRefreshTokenTtlDays() * MS_PER_DAY;
  }

  private generateRawToken(): string {
    return crypto.randomBytes(48).toString('base64url');
  }

  async issue(accountId: string, meta?: RefreshTokenMeta): Promise<IssuedRefreshToken> {
    const rawToken = this.generateRawToken();
    const tokenHash = hashRefreshToken(rawToken);
    const familyId = meta?.familyId?.trim() || crypto.randomUUID();
    const ttlMs = this.getTtlMs();
    const expiresAt = new Date(Date.now() + ttlMs);

    const created = await this.prisma.refreshToken.create({
      data: {
        accountId,
        familyId,
        tokenHash,
        expiresAt,
        ipAddress: meta?.ipAddress ?? null,
        userAgent: meta?.userAgent ?? null,
      },
      select: { id: true, familyId: true, expiresAt: true },
    });

    return {
      id: created.id,
      rawToken,
      familyId: created.familyId,
      expiresAt: created.expiresAt,
      ttlMs,
    };
  }

  private async revokeFamilyAndBumpSession(
    accountId: string,
    familyId: string,
    now: Date,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.refreshToken.updateMany({
        where: { familyId, revokedAt: null },
        data: { revokedAt: now },
      });
      await tx.account.update({
        where: { id: accountId },
        data: { sessionVersion: { increment: 1 } },
      });
    });
  }

  async rotate(
    rawToken: string,
    meta?: Pick<RefreshTokenMeta, 'ipAddress' | 'userAgent'>,
  ): Promise<RotatedRefreshToken> {
    const normalized = rawToken.trim();
    if (!normalized) {
      throw new UnauthorizedException('Phiên làm mới không hợp lệ hoặc đã hết hạn');
    }

    const tokenHash = hashRefreshToken(normalized);
    const existing = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: {
        account: {
          select: {
            id: true,
            accountCode: true,
            phone: true,
            email: true,
            status: true,
            sessionVersion: true,
          },
        },
      },
    });

    const now = new Date();
    if (!existing || existing.expiresAt <= now) {
      throw new UnauthorizedException('Phiên làm mới không hợp lệ hoặc đã hết hạn');
    }

    // Phát hiện dùng lại refresh token đã thu hồi: hủy cả chuỗi family và tăng sessionVersion
    if (existing.revokedAt !== null) {
      await this.revokeFamilyAndBumpSession(existing.accountId, existing.familyId, now);
      this.logger.warn(
        `Phát hiện dùng lại refresh token đã thu hồi (accountId=${existing.accountId}, familyId=${existing.familyId})`,
      );
      throw new UnauthorizedException('Phát hiện sử dụng lại phiên cũ, vui lòng đăng nhập lại');
    }

    if (existing.account.status !== AccountStatus.ACTIVE) {
      throw new UnauthorizedException('Tài khoản đã bị khóa hoặc không tồn tại');
    }

    const nextRawToken = this.generateRawToken();
    const nextTokenHash = hashRefreshToken(nextRawToken);
    const ttlMs = this.getTtlMs();
    const nextExpiresAt = new Date(now.getTime() + ttlMs);

    const outcome = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.refreshToken.updateMany({
        where: { id: existing.id, revokedAt: null },
        data: { revokedAt: now },
      });
      if (claimed.count === 0) {
        return { conflict: true as const };
      }

      const next = await tx.refreshToken.create({
        data: {
          accountId: existing.accountId,
          familyId: existing.familyId,
          tokenHash: nextTokenHash,
          expiresAt: nextExpiresAt,
          ipAddress: meta?.ipAddress ?? null,
          userAgent: meta?.userAgent ?? null,
        },
        select: { id: true, expiresAt: true },
      });

      await tx.refreshToken.update({
        where: { id: existing.id },
        data: { replacedById: next.id },
      });

      return { conflict: false as const, nextExpiresAt: next.expiresAt };
    });

    // Thực hiện thu hồi ngoài transaction trên để không bị rollback khi ném UnauthorizedException
    if (outcome.conflict) {
      await this.revokeFamilyAndBumpSession(existing.accountId, existing.familyId, now);
      this.logger.warn(
        `Phát hiện tranh chấp xoay vòng refresh token (accountId=${existing.accountId}, familyId=${existing.familyId})`,
      );
      throw new UnauthorizedException('Phiên làm mới đã được sử dụng, vui lòng đăng nhập lại');
    }

    return {
      account: existing.account,
      rawToken: nextRawToken,
      expiresAt: outcome.nextExpiresAt,
      ttlMs,
    };
  }

  async revokeByRawToken(rawToken: string): Promise<void> {
    const normalized = rawToken.trim();
    if (!normalized) return;

    await this.prisma.refreshToken.updateMany({
      where: { tokenHash: hashRefreshToken(normalized), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async revokeAllForAccount(accountId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { accountId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
}
