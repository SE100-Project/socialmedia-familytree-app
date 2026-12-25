-- Migration: clan_root_and_join_relation (UC-04, UC-05, UC-07, UC-16)
-- 1. Thêm gốc cây cố định Clan.rootProfileId -> MemberProfile (ON DELETE SET NULL, UNIQUE).
-- 2. Thêm enum JoinRelationKind và các cột khai báo quan hệ có cấu trúc trên JoinRequest.
-- 3. Backfill Clan.rootProfileId từ AuditLog(action = 'INIT_CLAN', after->>'ancestorProfileId')
--    chỉ khi hồ sơ tồn tại và cùng clanId; dòng họ không có dữ liệu này giữ NULL.

-- CreateEnum
CREATE TYPE "JoinRelationKind" AS ENUM ('CHILD_OF', 'PARENT_OF', 'SPOUSE_OF', 'OTHER');

-- AlterTable: Clan
ALTER TABLE "Clan"
  ADD COLUMN "rootProfileId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Clan_rootProfileId_key" ON "Clan"("rootProfileId");

-- AddForeignKey
ALTER TABLE "Clan"
  ADD CONSTRAINT "Clan_rootProfileId_fkey"
  FOREIGN KEY ("rootProfileId") REFERENCES "MemberProfile"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- AlterTable: JoinRequest
ALTER TABLE "JoinRequest"
  ADD COLUMN "relationKind" "JoinRelationKind",
  ADD COLUMN "relativeName" TEXT,
  ADD COLUMN "relativeProfileId" TEXT;

-- CreateIndex
CREATE INDEX "JoinRequest_relativeProfileId_idx" ON "JoinRequest"("relativeProfileId");

-- AddForeignKey
ALTER TABLE "JoinRequest"
  ADD CONSTRAINT "JoinRequest_relativeProfileId_fkey"
  FOREIGN KEY ("relativeProfileId") REFERENCES "MemberProfile"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill Clan.rootProfileId từ AuditLog INIT_CLAN (chỉ khi hồ sơ tồn tại và cùng clanId)
UPDATE "Clan" c
SET "rootProfileId" = src.ancestor_id
FROM (
  SELECT DISTINCT ON (a."entityId")
    a."entityId" AS clan_id,
    (a."after"->>'ancestorProfileId') AS ancestor_id
  FROM "AuditLog" a
  INNER JOIN "MemberProfile" mp
    ON mp."id" = (a."after"->>'ancestorProfileId')
   AND mp."clanId" = a."entityId"
  WHERE a."action" = 'INIT_CLAN'
    AND a."after" IS NOT NULL
    AND (a."after"->>'ancestorProfileId') IS NOT NULL
  ORDER BY a."entityId", a."at" ASC, a."id" ASC
) src
WHERE c."id" = src.clan_id
  AND c."rootProfileId" IS NULL;
