-- B3-13 (UC-19 extended): Hỗ trợ bài viết nhiều ảnh (sortOrder, caption, thumbnailUrl)
-- và khung nội dung nhúng (embedType, embedPayload) trên bảng Post & Attachment.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'PostEmbedType') THEN
    CREATE TYPE "PostEmbedType" AS ENUM ('NORMAL', 'MEMORIAL', 'EVENT', 'FUNDRAISING', 'SHARE');
  END IF;
END
$$;

ALTER TABLE "Post"
  ADD COLUMN IF NOT EXISTS "embedType" "PostEmbedType" NOT NULL DEFAULT 'NORMAL',
  ADD COLUMN IF NOT EXISTS "embedPayload" JSONB;

ALTER TABLE "Attachment"
  ADD COLUMN IF NOT EXISTS "sortOrder" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "caption" TEXT,
  ADD COLUMN IF NOT EXISTS "thumbnailUrl" TEXT;

CREATE INDEX IF NOT EXISTS "Post_clanId_status_createdAt_idx"
  ON "Post"("clanId", "status", "createdAt");

CREATE INDEX IF NOT EXISTS "Attachment_postId_sortOrder_idx"
  ON "Attachment"("postId", "sortOrder");
