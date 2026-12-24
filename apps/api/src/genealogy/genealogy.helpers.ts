import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Prisma, RelationType } from '@prisma/client';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';

export enum PlacementRelation {
  CHILD_OF = 'CHILD_OF',
  PARENT_OF = 'PARENT_OF',
  SPOUSE_OF = 'SPOUSE_OF',
}

/**
 * Ánh xạ `PlacementRelation` (quan hệ của `profileId` đối với `relativeProfileId`)
 * sang cạnh `Relationship` (`type`, `fromId`, `toId`).
 */
export function mapPlacementRelationToEdge(
  profileId: string,
  relation: PlacementRelation,
  relativeProfileId: string,
): { type: RelationType; fromId: string; toId: string } {
  switch (relation) {
    case PlacementRelation.CHILD_OF:
      return {
        type: RelationType.PARENT_CHILD,
        fromId: relativeProfileId,
        toId: profileId,
      };
    case PlacementRelation.PARENT_OF:
      return {
        type: RelationType.PARENT_CHILD,
        fromId: profileId,
        toId: relativeProfileId,
      };
    case PlacementRelation.SPOUSE_OF:
      return {
        type: RelationType.SPOUSE,
        fromId: relativeProfileId,
        toId: profileId,
      };
  }
}

/**
 * Tính đời của hồ sơ mới/được nối dựa trên đời của người thân:
 * - CHILD_OF: đời người thân + 1
 * - SPOUSE_OF: cùng đời người thân
 * - PARENT_OF: đời người thân - 1 (nếu < 1 thì để trống / null)
 */
export function computeGenerationFromRelative(
  relation: PlacementRelation,
  relativeGeneration: number | null,
): number | null {
  if (relativeGeneration === null) {
    return null;
  }
  switch (relation) {
    case PlacementRelation.CHILD_OF:
      return relativeGeneration + 1;
    case PlacementRelation.SPOUSE_OF:
      return relativeGeneration;
    case PlacementRelation.PARENT_OF:
      return relativeGeneration - 1 >= 1 ? relativeGeneration - 1 : null;
  }
}

/**
 * Đồng bộ `generation` của hồ sơ hiện có trước khi nối quan hệ với người thân
 * (dùng chung cho `JoinService.approveJoinRequest` và `ProfileUpdateRequestService.placeProfile` nhánh `DIRECT`):
 * - Người thân chưa có đời (`relativeGeneration === null`): giữ nguyên đời cũ, không cập nhật.
 * - Hồ sơ chưa có quan hệ `active` nào: đặt đời theo `computeGenerationFromRelative` (tăng `version` nếu đổi).
 * - Hồ sơ đã có ít nhất một quan hệ `active`: chỉ điền khi đời hiện tại đang trống (`null`)
 *   và đời tính được khác `null` (tăng `version`).
 */
export async function syncProfileGenerationBeforePlacementInTx(
  tx: Prisma.TransactionClient,
  params: {
    profileId: string;
    currentGeneration: number | null;
    relation: PlacementRelation;
    relativeGeneration: number | null;
  },
): Promise<number | null> {
  const { profileId, currentGeneration, relation, relativeGeneration } = params;
  if (relativeGeneration === null) {
    return currentGeneration;
  }

  const computedGeneration = computeGenerationFromRelative(relation, relativeGeneration);
  const activeRelCount = await tx.relationship.count({
    where: {
      active: true,
      OR: [{ fromId: profileId }, { toId: profileId }],
    },
  });

  let nextGeneration = currentGeneration;
  if (activeRelCount === 0) {
    nextGeneration = computedGeneration;
  } else if (currentGeneration === null && computedGeneration !== null) {
    nextGeneration = computedGeneration;
  }

  if (nextGeneration !== currentGeneration) {
    await tx.memberProfile.update({
      where: { id: profileId },
      data: {
        generation: nextGeneration,
        version: { increment: 1 },
      },
    });
  }

  return nextGeneration;
}

/**
 * Chuẩn hóa tên loại đối tượng ghi vào AuditLog (đồng bộ UPPER_SNAKE_CASE với `AuditService` và `JoinService`).
 */
export const AUDIT_ENTITY_TYPES = {
  CLAN: 'CLAN',
  BRANCH: 'BRANCH',
  MEMBER_PROFILE: 'MEMBER_PROFILE',
  PRIVACY_SETTING: 'PRIVACY_SETTING',
  RELATIONSHIP: 'RELATIONSHIP',
  PROFILE_UPDATE_REQUEST: 'PROFILE_UPDATE_REQUEST',
  ROLE_ASSIGNMENT: 'ROLE_ASSIGNMENT',
  ACCOUNT: 'ACCOUNT',
} as const;

/**
 * Xác thực người dùng là thành viên đã liên kết hồ sơ (không phải KTV) và trả về `clanId` hiện tại.
 */
export function resolveMemberClanId(policy: PolicyService, user: AuthUser): string {
  const clanId = user.clanId ?? user.profileLinks[0]?.clanId ?? null;
  policy.assertMember(user, clanId ?? undefined);
  if (!clanId) {
    throw new ForbiddenException('Tài khoản chưa liên kết với dòng họ nào');
  }
  return clanId;
}

/**
 * Chuyển chuỗi ISO 8601 sang `Date` (hoặc giữ nguyên `null`/`undefined`).
 */
export function parseOptionalDate(
  value: string | null | undefined,
  fieldLabel: string,
): Date | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new BadRequestException(`${fieldLabel} không hợp lệ`);
  }
  return parsed;
}

const STRICT_ISO_DATE_PREFIX = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/;

/**
 * Kiểm tra và chuẩn hóa chuỗi ngày ISO 8601 nghiêm ngặt (chặn ngày lịch không tồn tại như 2026-02-30
 * vốn bị `new Date()` tự động cuộn sang tháng sau).
 */
export function parseStrictIsoDate(value: string, fieldLabel: string): Date {
  const trimmed = value.trim();
  const match = STRICT_ISO_DATE_PREFIX.exec(trimmed);
  if (!match) {
    throw new BadRequestException(`${fieldLabel} phải đúng định dạng ISO 8601 (YYYY-MM-DD)`);
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const normalizedUtc = new Date(Date.UTC(year, month - 1, day));

  if (
    Number.isNaN(normalizedUtc.getTime()) ||
    normalizedUtc.getUTCFullYear() !== year ||
    normalizedUtc.getUTCMonth() !== month - 1 ||
    normalizedUtc.getUTCDate() !== day
  ) {
    throw new BadRequestException(`${fieldLabel} không phải ngày lịch hợp lệ`);
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw new BadRequestException(`${fieldLabel} không hợp lệ`);
  }

  return normalizedUtc;
}

/**
 * Chuẩn hóa giá trị `Date` thành khóa ngày `YYYY-MM-DD` (UTC) để so khớp cột `@db.Date` của PostgreSQL.
 */
export function toUtcDateKey(value: Date): string {
  return value.toISOString().slice(0, 10);
}

export const VIETNAM_TIME_ZONE = 'Asia/Ho_Chi_Minh';

const VIETNAM_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: VIETNAM_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * Trả về khóa ngày `YYYY-MM-DD` theo múi giờ Việt Nam (`Asia/Ho_Chi_Minh`, UTC+7)
 * để tránh lệch ngày trong khung 00:00–06:59 sáng giờ Việt Nam so với ngày UTC.
 */
export function getTodayVietnamDateKey(now: Date = new Date()): string {
  const parts = VIETNAM_DATE_FORMATTER.formatToParts(now);
  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;
  if (year && month && day) {
    return `${year}-${month}-${day}`;
  }
  return toUtcDateKey(now);
}

/**
 * Bảo đảm một giá trị ngày (`@db.Date`) không lớn hơn ngày hiện tại theo múi giờ Việt Nam (`Asia/Ho_Chi_Minh`).
 */
export function assertDateNotFutureVietnam(
  value: Date,
  fieldLabel = 'Ngày mất',
  now: Date = new Date(),
): void {
  if (toUtcDateKey(value) > getTodayVietnamDateKey(now)) {
    throw new BadRequestException(`${fieldLabel} không được lớn hơn ngày hiện tại`);
  }
}

/**
 * Kiểm tra lỗi ràng buộc duy nhất (P2002) của Prisma.
 */
export function isPrismaUniqueError(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

/**
 * Acquires a PostgreSQL transaction-scoped advisory lock using two 32-bit hashes
 * `(hashtext(namespace), hashtext(key))` so concurrent transactions serialize on logical invariants
 * without requiring schema changes or blocking unrelated clans/records.
 */
export async function acquireTxAdvisoryLock(
  tx: Prisma.TransactionClient,
  namespace: string,
  key: string,
): Promise<void> {
  if (typeof tx.$executeRaw === 'function') {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${namespace}::text), hashtext(${key}::text))`;
  }
}

/**
 * Acquires transaction-scoped `profile_lifecycle` advisory locks for one or more profile IDs
 * in deterministic ascending order to serialize soft-delete (`REMOVED`) against relationship
 * creation and deactivation without deadlock risk.
 */
export async function acquireProfileLifecycleLocks(
  tx: Prisma.TransactionClient,
  profileIds: string[],
): Promise<void> {
  const sortedUniqueIds = Array.from(new Set(profileIds)).sort();
  for (const profileId of sortedUniqueIds) {
    await acquireTxAdvisoryLock(tx, 'profile_lifecycle', profileId);
  }
}
