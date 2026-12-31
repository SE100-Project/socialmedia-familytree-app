-- B3-17 (Phần 2): Partial unique expression index đảm bảo mỗi đợt huy động quỹ (campaignId)
-- chỉ tạo duy nhất 1 bài viết hệ thống dạng thẻ (FUNDRAISING) trên bảng tin (idempotent & chống race condition).
-- Không ảnh hưởng bài viết thường do thành viên tự đăng kèm embed FUNDRAISING.
CREATE UNIQUE INDEX IF NOT EXISTS "Post_clanId_system_embed_campaignId_key"
  ON "Post" ("clanId", "embedType", ("embedPayload"->>'campaignId'))
  WHERE "embedType" = 'FUNDRAISING'::"PostEmbedType"
    AND ("embedPayload"->>'systemGenerated') = 'true'
    AND ("embedPayload"->>'campaignId') IS NOT NULL;
