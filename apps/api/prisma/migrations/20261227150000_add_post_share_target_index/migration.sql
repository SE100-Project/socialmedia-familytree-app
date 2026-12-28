-- PR 3B (P2): Partial expression index cho tra cứu & đếm lượt chia sẻ bài viết (SHARE)
-- Phục vụ aggregateShareCountsForPosts và thông báo gộp POST_SHARED trong FeedService.
CREATE INDEX IF NOT EXISTS "Post_clanId_share_targetPostId_published_idx"
  ON "Post" ("clanId", ("embedPayload"->>'targetPostId'))
  WHERE "embedType" = 'SHARE'::"PostEmbedType"
    AND "status" = 'PUBLISHED'::"ContentStatus";
