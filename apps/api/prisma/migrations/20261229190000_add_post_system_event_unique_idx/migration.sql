-- B3-17 (Phần 1): Partial unique expression index đảm bảo mỗi nguồn sự kiện / lịch giỗ
-- chỉ tạo duy nhất 1 bài viết hệ thống dạng thẻ trên bảng tin (idempotent & chống race condition).
-- Không ảnh hưởng bài viết thường do thành viên tự đăng kèm embed EVENT / MEMORIAL.
CREATE UNIQUE INDEX IF NOT EXISTS "Post_clanId_system_embed_eventId_key"
  ON "Post" ("clanId", "embedType", ("embedPayload"->>'eventId'))
  WHERE "embedType" IN ('EVENT'::"PostEmbedType", 'MEMORIAL'::"PostEmbedType")
    AND ("embedPayload"->>'systemGenerated') = 'true'
    AND ("embedPayload"->>'eventId') IS NOT NULL;
