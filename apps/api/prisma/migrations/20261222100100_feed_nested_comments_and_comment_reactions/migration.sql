-- Migration: feed_nested_comments_and_comment_reactions (B3-14 / UC-21 mở rộng)
-- Mở rộng bảng Comment (binh_luan) hỗ trợ trả lời lồng nhau (parentCommentId, depth <= 2, updatedAt)
-- và bổ sung bảng CommentReaction cho cảm xúc trên bình luận với ràng buộc unique (commentId, accountId).

ALTER TABLE "Comment"
  ADD COLUMN IF NOT EXISTS "parentCommentId" TEXT,
  ADD COLUMN IF NOT EXISTS "depth" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE "Comment"
  DROP CONSTRAINT IF EXISTS "chk_comment_depth_range";
ALTER TABLE "Comment"
  ADD CONSTRAINT "chk_comment_depth_range" CHECK ("depth" >= 0 AND "depth" <= 2);

ALTER TABLE "Comment"
  DROP CONSTRAINT IF EXISTS "chk_comment_no_self_parent";
ALTER TABLE "Comment"
  ADD CONSTRAINT "chk_comment_no_self_parent" CHECK ("parentCommentId" IS NULL OR "parentCommentId" <> "id");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_namespace n ON n.oid = c.connamespace
    WHERE c.conname = 'Comment_parentCommentId_fkey'
      AND n.nspname = current_schema()
  ) THEN
    ALTER TABLE "Comment"
      ADD CONSTRAINT "Comment_parentCommentId_fkey"
      FOREIGN KEY ("parentCommentId") REFERENCES "Comment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS "Comment_postId_status_createdAt_id_idx"
  ON "Comment"("postId", "status", "createdAt", "id");

CREATE INDEX IF NOT EXISTS "Comment_postId_parentCommentId_status_createdAt_id_idx"
  ON "Comment"("postId", "parentCommentId", "status", "createdAt", "id");

CREATE INDEX IF NOT EXISTS "Comment_parentCommentId_status_createdAt_id_idx"
  ON "Comment"("parentCommentId", "status", "createdAt", "id");

CREATE TABLE IF NOT EXISTS "CommentReaction" (
  "id" TEXT NOT NULL,
  "commentId" TEXT NOT NULL,
  "accountId" TEXT NOT NULL,
  "kind" TEXT NOT NULL DEFAULT 'LIKE',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "CommentReaction_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "CommentReaction_commentId_accountId_key"
  ON "CommentReaction"("commentId", "accountId");

CREATE INDEX IF NOT EXISTS "CommentReaction_commentId_kind_idx"
  ON "CommentReaction"("commentId", "kind");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_namespace n ON n.oid = c.connamespace
    WHERE c.conname = 'CommentReaction_commentId_fkey'
      AND n.nspname = current_schema()
  ) THEN
    ALTER TABLE "CommentReaction"
      ADD CONSTRAINT "CommentReaction_commentId_fkey"
      FOREIGN KEY ("commentId") REFERENCES "Comment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_namespace n ON n.oid = c.connamespace
    WHERE c.conname = 'CommentReaction_accountId_fkey'
      AND n.nspname = current_schema()
  ) THEN
    ALTER TABLE "CommentReaction"
      ADD CONSTRAINT "CommentReaction_accountId_fkey"
      FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END
$$;
