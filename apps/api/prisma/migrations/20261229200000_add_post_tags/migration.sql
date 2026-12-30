-- B3-18: Bảng gắn thẻ thành viên trong bài viết / ảnh đính kèm (PostTag)
-- Hỗ trợ xác nhận (APPROVED), từ chối / gỡ thẻ hiệu lực ngay (REMOVED), kèm đầy đủ FK index và partial unique index.

CREATE TYPE "PostTagStatus" AS ENUM ('PENDING', 'APPROVED', 'REMOVED');

CREATE TABLE "PostTag" (
    "id" TEXT NOT NULL,
    "postId" TEXT NOT NULL,
    "postMediaId" TEXT,
    "taggedProfileId" TEXT NOT NULL,
    "taggedById" TEXT NOT NULL,
    "removedById" TEXT,
    "status" "PostTagStatus" NOT NULL DEFAULT 'PENDING',
    "respondedAt" TIMESTAMP(3),
    "removedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PostTag_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PostTag_postId_status_idx" ON "PostTag"("postId", "status");
CREATE INDEX "PostTag_postMediaId_idx" ON "PostTag"("postMediaId");
CREATE INDEX "PostTag_taggedProfileId_status_createdAt_idx" ON "PostTag"("taggedProfileId", "status", "createdAt");
CREATE INDEX "PostTag_taggedById_idx" ON "PostTag"("taggedById");
CREATE INDEX "PostTag_removedById_idx" ON "PostTag"("removedById");

-- Chống trùng thẻ đang chờ duyệt hoặc đã xác nhận trên cùng bài viết / cùng ảnh (cho phép gắn lại nếu đã REMOVED)
CREATE UNIQUE INDEX "PostTag_post_profile_active_key"
    ON "PostTag"("postId", "taggedProfileId")
    WHERE "postMediaId" IS NULL AND "status" <> 'REMOVED'::"PostTagStatus";

CREATE UNIQUE INDEX "PostTag_media_profile_active_key"
    ON "PostTag"("postId", "postMediaId", "taggedProfileId")
    WHERE "postMediaId" IS NOT NULL AND "status" <> 'REMOVED'::"PostTagStatus";

ALTER TABLE "PostTag" ADD CONSTRAINT "PostTag_postId_fkey"
    FOREIGN KEY ("postId") REFERENCES "Post"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PostTag" ADD CONSTRAINT "PostTag_postMediaId_fkey"
    FOREIGN KEY ("postMediaId") REFERENCES "Attachment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PostTag" ADD CONSTRAINT "PostTag_taggedProfileId_fkey"
    FOREIGN KEY ("taggedProfileId") REFERENCES "MemberProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PostTag" ADD CONSTRAINT "PostTag_taggedById_fkey"
    FOREIGN KEY ("taggedById") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PostTag" ADD CONSTRAINT "PostTag_removedById_fkey"
    FOREIGN KEY ("removedById") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;
