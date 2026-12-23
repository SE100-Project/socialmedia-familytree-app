-- Migration: feed_post_media_album_and_embed (B3-13 / UC-19 mở rộng)
-- Bổ sung khung nội dung nhúng (embedType, embedPayload) trên bảng Post (bai_viet)
-- và thứ tự sắp xếp + chú thích (sortOrder, caption) cùng chỉ mục truy vấn cho bảng Attachment (tep_dinh_kem).

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE t.typname = 'PostEmbedType'
      AND n.nspname = current_schema()
  ) THEN
    CREATE TYPE "PostEmbedType" AS ENUM ('NORMAL', 'MEMORIAL', 'EVENT', 'FUNDRAISING', 'SHARE');
  END IF;
END
$$;

ALTER TABLE "Post"
  ADD COLUMN IF NOT EXISTS "embedType" "PostEmbedType" NOT NULL DEFAULT 'NORMAL',
  ADD COLUMN IF NOT EXISTS "embedPayload" JSONB;

ALTER TABLE "Attachment"
  ADD COLUMN IF NOT EXISTS "sortOrder" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "caption" TEXT;

ALTER TABLE "Attachment"
  DROP CONSTRAINT IF EXISTS "chk_attachment_sort_order_non_negative";
ALTER TABLE "Attachment"
  ADD CONSTRAINT "chk_attachment_sort_order_non_negative" CHECK ("sortOrder" >= 0);

CREATE INDEX IF NOT EXISTS "Attachment_postId_sortOrder_createdAt_idx"
  ON "Attachment"("postId", "sortOrder", "createdAt");

-- Chống race condition (TOCTOU): mỗi MediaAsset chỉ được đính kèm tối đa 1 bài viết
CREATE UNIQUE INDEX IF NOT EXISTS "Attachment_mediaAssetId_post_unique"
  ON "Attachment"("mediaAssetId")
  WHERE "postId" IS NOT NULL AND "mediaAssetId" IS NOT NULL;
