-- Migration: contribution_and_voucher_media (B1-15 / UC-30, UC-31, FR-36)
--   1. MediaKind: thêm DOCUMENT (PDF) cho chứng từ
--   2. ContributionRequest: nội dung chuyển tiền, đồng ý hiện tên, số tiền dương
--   3. FinancialVoucher: nối tệp media thật, mỗi tệp chỉ làm biên lai cho một yêu cầu đóng góp

-- [1] Giá trị mới không được dùng trong chính migration này
ALTER TYPE "MediaKind" ADD VALUE IF NOT EXISTS 'DOCUMENT';

-- [2] ContributionRequest
ALTER TABLE "ContributionRequest"
  ADD COLUMN "transferContent" TEXT,
  ADD COLUMN "honorConsent" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ContributionRequest" ADD CONSTRAINT "chk_contribution_amount_positive"
  CHECK ("amount" > 0);

-- [3] FinancialVoucher
ALTER TABLE "FinancialVoucher" ADD COLUMN "mediaAssetId" TEXT;
CREATE INDEX "FinancialVoucher_mediaAssetId_idx" ON "FinancialVoucher"("mediaAssetId");
CREATE UNIQUE INDEX "uq_voucher_contribution_media" ON "FinancialVoucher"("mediaAssetId")
  WHERE "contributionRequestId" IS NOT NULL;
-- Một hóa đơn dùng được cho nhiều khoản chi, nhưng không gắn lặp vào cùng một khoản
CREATE UNIQUE INDEX "uq_voucher_transaction_media" ON "FinancialVoucher"("fundTransactionId", "mediaAssetId")
  WHERE "fundTransactionId" IS NOT NULL AND "mediaAssetId" IS NOT NULL;
ALTER TABLE "FinancialVoucher" ADD CONSTRAINT "FinancialVoucher_mediaAssetId_fkey"
  FOREIGN KEY ("mediaAssetId") REFERENCES "MediaAsset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
