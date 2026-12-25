-- Migration: fund_and_campaign (B1-14 / UC-28, UC-29; ràng buộc sổ quỹ theo ADR-0004 mục 3)
--   1. Fund: mã quỹ, mục đích, khóa lạc quan, phạm vi khớp chi
--   2. Campaign: đối tượng, mục tiêu, thời điểm đóng, khóa lạc quan
--   3. FundTransaction: đảo / điều chỉnh / người thụ hưởng, số tiền dương, chỉ-thêm
-- Migration dừng nếu dữ liệu cũ vi phạm ràng buộc, không tự sửa số liệu.

-- [1] Fund
ALTER TABLE "Fund"
  ADD COLUMN "code" TEXT,
  ADD COLUMN "purpose" TEXT,
  ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Quỹ có từ trước chưa có mã: sinh từ id nên không trùng; người quản lý sửa lại được
UPDATE "Fund" SET "code" = 'QUY-' || upper(replace("id", '-', '')) WHERE "code" IS NULL;
ALTER TABLE "Fund" ALTER COLUMN "code" SET NOT NULL;

CREATE UNIQUE INDEX "Fund_clanId_code_key" ON "Fund"("clanId", "code");
CREATE INDEX "Fund_clanId_branchId_idx" ON "Fund"("clanId", "branchId");

ALTER TABLE "Fund" ADD CONSTRAINT "chk_fund_scope_branch"
  CHECK (("scope" = 'CLAN' AND "branchId" IS NULL) OR ("scope" = 'BRANCH' AND "branchId" IS NOT NULL));

-- ON DELETE SET NULL sẽ biến quỹ chi thành quỹ không có chi
ALTER TABLE "Fund" DROP CONSTRAINT "Fund_branchId_fkey";
ALTER TABLE "Fund" ADD CONSTRAINT "Fund_branchId_fkey"
  FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- [2] Campaign
ALTER TABLE "Campaign"
  ADD COLUMN "audience" TEXT,
  ADD COLUMN "targetAmount" DECIMAL(18,0),
  ADD COLUMN "closedAt" TIMESTAMP(3),
  ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE INDEX "Campaign_fundId_createdAt_idx" ON "Campaign"("fundId", "createdAt");

ALTER TABLE "Campaign" ADD CONSTRAINT "chk_campaign_target_positive"
  CHECK ("targetAmount" IS NULL OR "targetAmount" > 0);
ALTER TABLE "Campaign" ADD CONSTRAINT "chk_campaign_dates"
  CHECK ("startAt" IS NULL OR "endAt" IS NULL OR "endAt" > "startAt");

-- [3] FundTransaction
ALTER TABLE "FundTransaction"
  ADD COLUMN "adjustmentOfId" TEXT,
  ADD COLUMN "beneficiaryName" TEXT;

CREATE UNIQUE INDEX "FundTransaction_reversesId_key" ON "FundTransaction"("reversesId");
CREATE UNIQUE INDEX "FundTransaction_adjustmentOfId_key" ON "FundTransaction"("adjustmentOfId");

ALTER TABLE "FundTransaction" ADD CONSTRAINT "FundTransaction_reversesId_fkey"
  FOREIGN KEY ("reversesId") REFERENCES "FundTransaction"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "FundTransaction" ADD CONSTRAINT "FundTransaction_adjustmentOfId_fkey"
  FOREIGN KEY ("adjustmentOfId") REFERENCES "FundTransaction"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "FundTransaction" ADD CONSTRAINT "chk_fund_transaction_amount_positive"
  CHECK ("amount" > 0);

CREATE TRIGGER trg_fund_transaction_append_only
  BEFORE UPDATE OR DELETE ON "FundTransaction"
  FOR EACH ROW
  EXECUTE FUNCTION fn_append_only();
