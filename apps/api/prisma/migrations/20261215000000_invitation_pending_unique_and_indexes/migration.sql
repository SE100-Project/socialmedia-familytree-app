-- Migration: invitation_pending_unique_and_indexes (UC-06 / NFR-07 / NFR-10)
-- 1. Dọn lời mời PENDING trùng trên cùng một targetProfileId (nếu có trước migration), giữ lại bản mới nhất.
WITH ranked AS (
  SELECT
    "id",
    ROW_NUMBER() OVER (
      PARTITION BY "targetProfileId"
      ORDER BY "createdAt" DESC, "id" DESC
    ) AS rn
  FROM "Invitation"
  WHERE "status" = 'PENDING'
    AND "targetProfileId" IS NOT NULL
)
UPDATE "Invitation"
SET "status" = 'CANCELLED'
WHERE "id" IN (SELECT "id" FROM ranked WHERE rn > 1);

-- 2. Partial unique index chống race condition: mỗi hồ sơ đích chỉ có tối đa 1 lời mời PENDING.
CREATE UNIQUE INDEX IF NOT EXISTS "Invitation_one_pending_per_target_profile"
ON "Invitation" ("targetProfileId")
WHERE "status" = 'PENDING' AND "targetProfileId" IS NOT NULL;

-- 3. Indexes tối ưu truy vấn danh sách lời mời quản lý (SQL JOIN MemberProfile) và danh sách lời mời cá nhân.
CREATE INDEX IF NOT EXISTS "Invitation_targetProfileId_status_createdAt_idx"
ON "Invitation" ("targetProfileId", "status", "createdAt" DESC, "id" DESC);

CREATE INDEX IF NOT EXISTS "Invitation_targetId_status_createdAt_idx"
ON "Invitation" ("targetId", "status", "createdAt" DESC, "id" DESC);
