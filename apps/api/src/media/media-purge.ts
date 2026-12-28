import { Logger } from '@nestjs/common';
import { MediaStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { StorageClient } from './storage.client';

const logger = new Logger('MediaPurge');

export const UPLOAD_URL_TTL_SECONDS = 300; // 5 phút

/** Chờ thêm sau khi URL tải lên hết hạn, phòng yêu cầu PUT gửi sát giờ còn đang chạy. */
const UPLOAD_GRACE_SECONDS = 300;

export interface PurgeableMedia {
  id: string;
  storageKey: string;
  thumbnailKey: string | null;
  createdAt: Date;
}

/** Trước mốc này URL tải lên chắc chắn đã hết hạn, nên tệp đã xóa không thể xuất hiện lại. */
export function uploadClosedBefore(now: Date): Date {
  return new Date(now.getTime() - (UPLOAD_URL_TTL_SECONDS + UPLOAD_GRACE_SECONDS) * 1000);
}

/**
 * Xóa tệp gốc và thumbnail của một dòng đã chuyển sang DELETED. Không ném lỗi vì dòng đã đổi trạng thái:
 * chưa xóa được thì `storagePurgedAt` vẫn NULL và `MediaCleanupService` xóa lại ở lượt sau.
 */
export async function purgeMediaObjects(
  prisma: PrismaService,
  storage: StorageClient,
  asset: PurgeableMedia,
  now = new Date(),
): Promise<boolean> {
  const keys = [asset.storageKey, asset.thumbnailKey].filter((key): key is string => Boolean(key));
  const results = await Promise.all(keys.map((key) => storage.deleteObject(key)));
  if (!results.every(Boolean)) return false;

  // URL tải lên còn hạn thì người dùng vẫn PUT lại được: để NULL cho lượt dọn xóa thêm lần nữa
  if (asset.createdAt >= uploadClosedBefore(now)) return true;

  await prisma.mediaAsset
    .updateMany({
      where: { id: asset.id, status: MediaStatus.DELETED },
      data: { storagePurgedAt: now },
    })
    .catch((err: Error) =>
      logger.warn(`Đã xóa tệp ${asset.id} khỏi kho nhưng chưa ghi nhận được: ${err.message}`),
    );
  return true;
}
