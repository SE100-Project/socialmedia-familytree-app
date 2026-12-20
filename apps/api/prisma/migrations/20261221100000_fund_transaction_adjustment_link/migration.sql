-- Keep replacement transactions linked to the transaction they adjust so history can show the full entry.
ALTER TABLE "FundTransaction"
  ADD COLUMN "adjustmentOfId" TEXT;

CREATE INDEX "FundTransaction_adjustmentOfId_idx"
  ON "FundTransaction"("adjustmentOfId");

ALTER TABLE "FundTransaction"
  ADD CONSTRAINT "FundTransaction_adjustmentOfId_fkey"
  FOREIGN KEY ("adjustmentOfId") REFERENCES "FundTransaction"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
