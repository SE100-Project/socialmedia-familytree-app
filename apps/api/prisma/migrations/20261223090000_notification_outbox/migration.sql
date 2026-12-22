-- Migration: notification_outbox (UC-27 / FR-48)
-- Bổ sung trường chống trùng lặp (dedupeKey) và hàng đợi gửi email outbox cho bảng Notification.
-- Quy ước: cột "sentAt" chỉ có nghĩa với các dòng channel = 'EMAIL'.

ALTER TABLE "Notification"
  ADD COLUMN "dedupeKey" TEXT,
  ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "nextAttemptAt" TIMESTAMP(3),
  ADD COLUMN "failedAt" TIMESTAMP(3),
  ADD COLUMN "lastError" TEXT;

CREATE UNIQUE INDEX "Notification_dedupeKey_key" ON "Notification"("dedupeKey");

-- Thay partial index hàng đợi email chờ gửi bằng index theo ("nextAttemptAt", "createdAt")
-- loại trừ dòng đã gửi (sentAt IS NOT NULL) và dòng đã bỏ cuộc/bỏ qua (failedAt IS NOT NULL).
-- Giữ nguyên partial index "Notification_unread_idx".
DROP INDEX IF EXISTS "Notification_email_pending_idx";

CREATE INDEX "Notification_email_pending_idx"
  ON "Notification"("nextAttemptAt", "createdAt")
  WHERE channel = 'EMAIL' AND "sentAt" IS NULL AND "failedAt" IS NULL;
