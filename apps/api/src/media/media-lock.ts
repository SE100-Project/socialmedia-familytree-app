import { ConflictException } from '@nestjs/common';
import { MediaKind, MediaStatus, Prisma, RequestStatus } from '@prisma/client';
import { acquireTxAdvisoryLock } from '../genealogy/genealogy.helpers';

export interface LockedMediaAsset {
  id: string;
  status: MediaStatus;
  kind: MediaKind;
  uploaderId: string;
  clanId: string | null;
  storageKey: string;
  thumbnailKey: string | null;
  /** Đang là chứng từ tài chính (`FinancialVoucher`). */
  isVoucher?: boolean;
}

/**
 * Khóa dòng MediaAsset ở mức FOR SHARE trong transaction gắn tham chiếu.
 *
 * Mọi luồng gắn media vào bản ghi (avatar, ảnh chân dung, bài viết, yêu cầu cập nhật hồ sơ)
 * phải gọi hàm này TRONG cùng transaction với lệnh ghi tham chiếu và kiểm tra `status === READY`
 * sau khi khóa; nhờ vậy thao tác xóa/dọn (`FOR UPDATE` / `FOR UPDATE SKIP LOCKED`) và thao tác
 * gắn tham chiếu (`FOR SHARE`) tuần tự hóa với nhau, tránh xóa nhầm tệp vừa được gắn.
 *
 * `FOR SHARE` không chặn hai luồng gắn cùng một tệp, nên khóa advisory theo `mediaId` trước:
 * luồng sau đợi luồng trước commit rồi mới đọc, và thấy tệp đã được dùng ở đâu.
 */
export async function lockMediaForAttach(
  tx: Prisma.TransactionClient,
  mediaId: string,
): Promise<LockedMediaAsset | null> {
  await acquireTxAdvisoryLock(tx, 'media_attach', mediaId);
  const rows = await tx.$queryRaw<LockedMediaAsset[]>`
    SELECT "id", "status", "kind", "uploaderId", "clanId", "storageKey", "thumbnailKey",
      EXISTS (SELECT 1 FROM "FinancialVoucher" v WHERE v."mediaAssetId" = "MediaAsset"."id") AS "isVoucher"
    FROM "MediaAsset"
    WHERE "id" = ${mediaId}
    FOR SHARE
  `;
  return rows[0] ?? null;
}

/**
 * Chứng từ tài chính có quyền xem riêng, nên không dùng lại làm ảnh đại diện, chân dung hay ảnh bài viết.
 */
export function assertNotVoucher(media: LockedMediaAsset | null): void {
  if (media?.isVoucher) {
    throw new ConflictException(
      'Tệp này đang được dùng làm chứng từ tài chính, vui lòng tải ảnh khác lên',
    );
  }
}

/**
 * Mệnh đề SQL dùng chung kiểm tra dòng `MediaAsset` (alias `m`) không còn tham chiếu ở bất kỳ
 * bảng nào, bao gồm cả `ProfileUpdateRequest` trạng thái `PENDING` ở hai đường dẫn JSON
 * `proposed->>'portraitMediaId'` (phẳng) và `proposed->'profile'->>'portraitMediaId'` (lồng).
 */
export function unreferencedMediaSql(): Prisma.Sql {
  return Prisma.sql`
    NOT EXISTS (SELECT 1 FROM "Account" a WHERE a."avatarMediaId" = m."id")
    AND NOT EXISTS (SELECT 1 FROM "MemberProfile" p WHERE p."portraitMediaId" = m."id")
    AND NOT EXISTS (SELECT 1 FROM "Attachment" t WHERE t."mediaAssetId" = m."id")
    AND NOT EXISTS (SELECT 1 FROM "FinancialVoucher" v WHERE v."mediaAssetId" = m."id")
    AND NOT EXISTS (SELECT 1 FROM "MessageAttachment" ma WHERE ma."mediaAssetId" = m."id")
    AND NOT EXISTS (SELECT 1 FROM "Conversation" c WHERE c."avatarMediaId" = m."id")
    AND NOT EXISTS (
      SELECT 1
      FROM "ProfileUpdateRequest" r
      WHERE r."status" = 'PENDING'::"RequestStatus"
        AND (
          r."proposed"->>'portraitMediaId' = m."id"
          OR r."proposed"->'profile'->>'portraitMediaId' = m."id"
        )
    )
  `;
}

/**
 * Điều kiện Prisma tương đương để đếm `ProfileUpdateRequest` trạng thái `PENDING` đang tham chiếu
 * tới `mediaId` theo cả hai đường dẫn `proposed.portraitMediaId` và `proposed.profile.portraitMediaId`.
 */
export function pendingProfileRequestMediaWhere(
  mediaId: string,
): Prisma.ProfileUpdateRequestWhereInput {
  return {
    status: RequestStatus.PENDING,
    OR: [
      { proposed: { path: ['portraitMediaId'], equals: mediaId } },
      { proposed: { path: ['profile', 'portraitMediaId'], equals: mediaId } },
    ],
  };
}
