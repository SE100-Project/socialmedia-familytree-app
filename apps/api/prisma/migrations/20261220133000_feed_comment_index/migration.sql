-- B3-05 (UC-21): Bổ sung composite index tối ưu phân trang bình luận GET /api/posts/:id/comments.

CREATE INDEX IF NOT EXISTS "Comment_postId_status_createdAt_id_idx"
  ON "Comment"("postId", "status", "createdAt", "id");
