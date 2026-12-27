import { MemberStatus } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';

export const ANONYMOUS_MEMBER_NAME = 'Khuyết danh';

type MemberNameClient = Pick<PrismaService, 'accountProfileLink' | 'memberProfile'>;

export interface MemberNameProfile {
  fullName: string;
  status: MemberStatus;
}

/** Hiển thị tên hồ sơ; hồ sơ đã xóa mềm trả về "Khuyết danh" (BR-13). */
export function formatMemberName(profile: MemberNameProfile): string {
  return profile.status === MemberStatus.REMOVED ? ANONYMOUS_MEMBER_NAME : profile.fullName;
}

/**
 * Nạp tên hiển thị theo hồ sơ trong một dòng họ cho danh sách `accountIds`.
 * Ưu tiên liên kết `AccountProfileLink`, fallback về `MemberProfile.accountId` cho dữ liệu cũ (ADR-0002).
 */
export async function loadMemberNames(
  prisma: MemberNameClient,
  clanId: string,
  accountIds: readonly string[],
): Promise<Map<string, string>> {
  const uniqueAccountIds = Array.from(new Set(accountIds));
  if (uniqueAccountIds.length === 0) return new Map();

  const where = { clanId, accountId: { in: uniqueAccountIds } };
  const profileFields = { fullName: true, status: true } as const;
  const [links, ownProfiles] = await Promise.all([
    prisma.accountProfileLink.findMany({
      where,
      select: { accountId: true, profile: { select: profileFields } },
    }),
    prisma.memberProfile.findMany({
      where,
      select: { accountId: true, ...profileFields },
    }),
  ]);

  return new Map([
    ...ownProfiles.map((own) => [own.accountId!, formatMemberName(own)] as const),
    ...links.map((link) => [link.accountId, formatMemberName(link.profile)] as const),
  ]);
}

/**
 * Biến thể đa dòng họ: trả về `Map` có khóa `${clanId}:${accountId}`.
 * Dùng cho các màn hình quản trị/hỗ trợ gom bản ghi từ nhiều dòng họ cùng lúc.
 */
export async function loadMemberNamesByClan(
  prisma: MemberNameClient,
  clanIds: readonly string[],
  accountIds: readonly string[],
): Promise<Map<string, string>> {
  const uniqueClanIds = Array.from(new Set(clanIds));
  const uniqueAccountIds = Array.from(new Set(accountIds));
  if (uniqueClanIds.length === 0 || uniqueAccountIds.length === 0) return new Map();

  const where = {
    clanId: { in: uniqueClanIds },
    accountId: { in: uniqueAccountIds },
  };
  const profileFields = { fullName: true, status: true } as const;
  const [links, ownProfiles] = await Promise.all([
    prisma.accountProfileLink.findMany({
      where,
      select: { accountId: true, clanId: true, profile: { select: profileFields } },
    }),
    prisma.memberProfile.findMany({
      where,
      select: { accountId: true, clanId: true, ...profileFields },
    }),
  ]);

  return new Map([
    ...ownProfiles.map((own) => [`${own.clanId}:${own.accountId}`, formatMemberName(own)] as const),
    ...links.map(
      (link) => [`${link.clanId}:${link.accountId}`, formatMemberName(link.profile)] as const,
    ),
  ]);
}
