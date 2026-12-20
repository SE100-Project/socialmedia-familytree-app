-- B3-04 (UC-19, UC-20): Chuẩn hóa chuyên mục bài viết cũ (CHUNG, THONG_BAO -> KY_NIEM_GIA_DINH)
-- và bổ sung composite index tối ưu truy vấn bảng tin GET /api/posts.

UPDATE "Post"
SET "category" = 'KY_NIEM_GIA_DINH'
WHERE "category" IN ('CHUNG', 'THONG_BAO');

CREATE INDEX IF NOT EXISTS "Post_clanId_status_pinned_createdAt_id_idx"
  ON "Post"("clanId", "status", "pinned", "createdAt", "id");
