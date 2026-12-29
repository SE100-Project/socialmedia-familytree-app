-- Migration: relationship_end_reason (UC-10, UC-12, UC-13; ADR-0014)
-- Lưu trạng thái ly hôn trên quan hệ vợ chồng trong khi giữ active = true để không gỡ người cũ khỏi cây.

-- CreateEnum
CREATE TYPE "RelationshipEndReason" AS ENUM ('DIVORCED');

-- AlterTable: Relationship
ALTER TABLE "Relationship"
  ADD COLUMN "endReason" "RelationshipEndReason",
  ADD COLUMN "endDate" DATE;

-- Chỉ quan hệ vợ chồng mới có lý do kết thúc hôn nhân
ALTER TABLE "Relationship" ADD CONSTRAINT "chk_relationship_end_reason_spouse"
  CHECK ("endReason" IS NULL OR "type" = 'SPOUSE');

-- Chỉ có ngày kết thúc hôn nhân khi đã có lý do kết thúc
ALTER TABLE "Relationship" ADD CONSTRAINT "chk_relationship_end_date_reason"
  CHECK ("endDate" IS NULL OR "endReason" IS NOT NULL);

-- Ngày kết thúc hôn nhân không được trước ngày kết hôn
ALTER TABLE "Relationship" ADD CONSTRAINT "chk_relationship_end_date_order"
  CHECK ("endDate" IS NULL OR "startDate" IS NULL OR "endDate" >= "startDate");
