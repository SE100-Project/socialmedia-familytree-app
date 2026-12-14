-- Migration: join_request_backfill_unique_and_clan
-- 1. Thêm cột targetClanId trên JoinRequest để đẩy toàn bộ lọc phạm vi (NFR-01) và phân trang xuống DB, loại bỏ N+1.
-- 2. Backfill targetBranchId và targetClanId cho các bản ghi JoinRequest cũ tạo trước migration (đặc biệt PENDING) theo BR-02.
-- 3. Dọn các yêu cầu PENDING trùng (nếu có) và tạo partial unique index chống race condition mỗi tài khoản tối đa 1 yêu cầu PENDING.

-- 1. AlterTable: add targetClanId
ALTER TABLE "JoinRequest" ADD COLUMN "targetClanId" TEXT;

-- AddForeignKey
ALTER TABLE "JoinRequest"
ADD CONSTRAINT "JoinRequest_targetClanId_fkey"
FOREIGN KEY ("targetClanId") REFERENCES "Clan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 2a. Backfill targetBranchId cho dữ liệu cũ chưa có targetBranchId (chỉ áp dụng khi đủ dữ liệu xác định chi theo BR-02)
-- Trường hợp BY_CLAN_CODE có targetProfileId -> lấy branchId của hồ sơ đích
UPDATE "JoinRequest" jr
SET "targetBranchId" = mp."branchId"
FROM "MemberProfile" mp
WHERE jr."targetBranchId" IS NULL
  AND jr."kind" = 'BY_CLAN_CODE'
  AND jr."targetProfileId" IS NOT NULL
  AND mp."id" = jr."targetProfileId"
  AND mp."branchId" IS NOT NULL;

-- Trường hợp BY_ACCOUNT_CODE không có targetProfileId -> lấy branchId của người thân
-- đồng bộ với JoinService: ưu tiên AccountProfileLink (linkedAt ASC LIMIT 1), fallback sang MemberProfile.accountId
WITH resolved_no_target AS (
  SELECT
    jr."id",
    COALESCE(
      (
        SELECT apl_mp."branchId"
        FROM "AccountProfileLink" apl
        JOIN "MemberProfile" apl_mp ON apl_mp."id" = apl."profileId"
        WHERE apl."accountId" = rel_acc."id"
        ORDER BY apl."linkedAt" ASC
        LIMIT 1
      ),
      rel_mp."branchId"
    ) AS "resolvedBranchId"
  FROM "JoinRequest" jr
  JOIN "Account" rel_acc
    ON UPPER(BTRIM(rel_acc."accountCode")) = UPPER(BTRIM(jr."referenceCode"))
  LEFT JOIN "MemberProfile" rel_mp
    ON rel_mp."accountId" = rel_acc."id"
  WHERE jr."targetBranchId" IS NULL
    AND jr."kind" = 'BY_ACCOUNT_CODE'
    AND jr."targetProfileId" IS NULL
)
UPDATE "JoinRequest" jr
SET "targetBranchId" = resolved_no_target."resolvedBranchId"
FROM resolved_no_target
WHERE jr."id" = resolved_no_target."id"
  AND resolved_no_target."resolvedBranchId" IS NOT NULL;

-- Trường hợp BY_ACCOUNT_CODE có targetProfileId:
-- Đồng bộ với JoinService (BR-02): ưu tiên AccountProfileLink rồi fallback MemberProfile.accountId để lấy chi người thân.
-- Chỉ gán targetBranchId = target_mp."branchId" khi người thân CÓ chi và cùng chi với hồ sơ đích;
-- nếu người thân chưa có chi (NULL) hoặc khác chi với hồ sơ đích (liên chi BR-02) -> giữ NULL để định tuyến lên Trưởng họ.
WITH resolved AS (
  SELECT
    jr."id",
    target_mp."branchId" AS "targetBranchId",
    COALESCE(
      (
        SELECT apl_mp."branchId"
        FROM "AccountProfileLink" apl
        JOIN "MemberProfile" apl_mp ON apl_mp."id" = apl."profileId"
        WHERE apl."accountId" = rel_acc."id"
        ORDER BY apl."linkedAt" ASC
        LIMIT 1
      ),
      rel_mp."branchId"
    ) AS "relativeBranchId"
  FROM "JoinRequest" jr
  JOIN "MemberProfile" target_mp
    ON target_mp."id" = jr."targetProfileId"
  LEFT JOIN "Account" rel_acc
    ON UPPER(BTRIM(rel_acc."accountCode")) = UPPER(BTRIM(jr."referenceCode"))
  LEFT JOIN "MemberProfile" rel_mp
    ON rel_mp."accountId" = rel_acc."id"
  WHERE jr."targetBranchId" IS NULL
    AND jr."kind" = 'BY_ACCOUNT_CODE'
    AND jr."targetProfileId" IS NOT NULL
    AND target_mp."branchId" IS NOT NULL
)
UPDATE "JoinRequest" jr
SET "targetBranchId" = resolved."targetBranchId"
FROM resolved
WHERE jr."id" = resolved."id"
  AND resolved."relativeBranchId" IS NOT NULL
  AND resolved."relativeBranchId" = resolved."targetBranchId";

-- 2b. Backfill targetClanId cho toàn bộ bản ghi hiện có
-- Ưu tiên từ targetBranchId
UPDATE "JoinRequest" jr
SET "targetClanId" = b."clanId"
FROM "Branch" b
WHERE jr."targetClanId" IS NULL
  AND jr."targetBranchId" IS NOT NULL
  AND b."id" = jr."targetBranchId";

-- Tiếp theo từ targetProfileId
UPDATE "JoinRequest" jr
SET "targetClanId" = mp."clanId"
FROM "MemberProfile" mp
WHERE jr."targetClanId" IS NULL
  AND jr."targetProfileId" IS NOT NULL
  AND mp."id" = jr."targetProfileId";

-- Tiếp theo từ BY_CLAN_CODE
UPDATE "JoinRequest" jr
SET "targetClanId" = c."id"
FROM "Clan" c
WHERE jr."targetClanId" IS NULL
  AND jr."kind" = 'BY_CLAN_CODE'
  AND UPPER(BTRIM(c."clanCode")) = UPPER(BTRIM(jr."referenceCode"));

-- Tiếp theo từ BY_ACCOUNT_CODE (ưu tiên AccountProfileLink, fallback MemberProfile)
UPDATE "JoinRequest" jr
SET "targetClanId" = COALESCE(
  (
    SELECT apl."clanId"
    FROM "AccountProfileLink" apl
    WHERE apl."accountId" = rel_acc."id"
    ORDER BY apl."linkedAt" ASC
    LIMIT 1
  ),
  rel_mp."clanId"
)
FROM "Account" rel_acc
LEFT JOIN "MemberProfile" rel_mp ON rel_mp."accountId" = rel_acc."id"
WHERE jr."targetClanId" IS NULL
  AND jr."kind" = 'BY_ACCOUNT_CODE'
  AND UPPER(BTRIM(rel_acc."accountCode")) = UPPER(BTRIM(jr."referenceCode"));

-- 3. Dọn yêu cầu PENDING trùng của cùng một tài khoản (nếu tồn tại trước migration), giữ lại bản mới nhất
WITH ranked AS (
  SELECT
    "id",
    ROW_NUMBER() OVER (PARTITION BY "requesterId" ORDER BY "createdAt" DESC, "id" DESC) AS rn
  FROM "JoinRequest"
  WHERE "status" = 'PENDING'
)
UPDATE "JoinRequest"
SET "status" = 'CANCELLED'
WHERE "id" IN (SELECT "id" FROM ranked WHERE rn > 1);

-- 4. Tạo partial unique index chống race condition: mỗi tài khoản chỉ có tối đa 1 yêu cầu PENDING
CREATE UNIQUE INDEX "JoinRequest_one_pending_per_requester"
ON "JoinRequest" ("requesterId")
WHERE "status" = 'PENDING';

-- 5. Indexes phục vụ lọc theo phạm vi dòng họ/chi và phân trang
CREATE INDEX "JoinRequest_targetClanId_status_createdAt_idx"
ON "JoinRequest" ("targetClanId", "status", "createdAt");

CREATE INDEX "JoinRequest_requesterId_createdAt_idx"
ON "JoinRequest" ("requesterId", "createdAt");
