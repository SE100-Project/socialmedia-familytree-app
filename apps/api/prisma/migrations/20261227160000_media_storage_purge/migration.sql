-- PR 1C (P1): ghi nhận tệp đã xóa khỏi kho lưu trữ để lượt dọn xóa lại những tệp còn sót,
-- và index cho các câu quét của MediaCleanupService.
-- Các dòng DELETED có sẵn nhận NULL nên được xóa lại một lần ở những lượt dọn đầu tiên
-- (xóa một object không còn tồn tại vẫn thành công).
ALTER TABLE "MediaAsset" ADD COLUMN "storagePurgedAt" TIMESTAMP(3);

CREATE INDEX "MediaAsset_status_createdAt_idx" ON "MediaAsset"("status", "createdAt");

CREATE INDEX "MediaAsset_status_storagePurgedAt_updatedAt_idx"
  ON "MediaAsset"("status", "storagePurgedAt", "updatedAt");
