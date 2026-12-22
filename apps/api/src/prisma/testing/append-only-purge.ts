import { Prisma, PrismaClient } from '@prisma/client';

/**
 * Helper CHỈ DÙNG TRONG TEST / SEED để dọn dẹp dữ liệu trên các bảng chỉ-thêm
 * (`AuditLog`, `ApprovalDecision` — trigger `fn_append_only`, migration `20261221000000_integrity_constraints`).
 *
 * Cơ chế: mở transaction và gọi `set_config('app.allow_append_only_purge', 'on', true)`
 * với `is_local = true` nên lối thoát tự động tắt ngay khi kết thúc transaction.
 *
 * CẤM DÙNG TRONG CODE NGHIỆP VỤ (service/controller).
 */
export async function withAppendOnlyPurge<T>(
  prisma: Pick<PrismaClient, '$transaction'>,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.allow_append_only_purge', 'on', true)`;
    return fn(tx);
  });
}
