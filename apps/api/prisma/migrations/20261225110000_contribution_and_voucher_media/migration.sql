-- Migration: contribution_and_voucher_media (B1-15 / UC-30, UC-31, FR-36)
--   1. MediaKind: thêm DOCUMENT (PDF) cho chứng từ
--   2. ContributionRequest: nội dung chuyển tiền, đồng ý hiện tên, số tiền dương
--   3. FinancialVoucher: nối tệp media thật, mỗi tệp chỉ làm chứng từ một lần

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
CREATE UNIQUE INDEX "FinancialVoucher_mediaAssetId_key" ON "FinancialVoucher"("mediaAssetId");
ALTER TABLE "FinancialVoucher" ADD CONSTRAINT "FinancialVoucher_mediaAssetId_fkey"
  FOREIGN KEY ("mediaAssetId") REFERENCES "MediaAsset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
