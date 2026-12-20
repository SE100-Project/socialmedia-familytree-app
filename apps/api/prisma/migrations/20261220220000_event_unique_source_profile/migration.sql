-- B2-09 (UC-15): Bảo vệ ở tầng DB mỗi hồ sơ chỉ có tối đa 1 lịch giỗ trong 1 dòng họ.
-- Bước 1: Dọn sạch các bản ghi trùng (clanId, sourceProfileId) nếu đã tồn tại trước khi thêm ràng buộc,
-- ưu tiên giữ bản ghi đang hoạt động (cancelled = false) và id nhỏ nhất.
WITH ranked AS (
  SELECT
    "id",
    ROW_NUMBER() OVER (
      PARTITION BY "clanId", "sourceProfileId"
      ORDER BY "cancelled" ASC, "id" ASC
    ) AS rn
  FROM "Event"
  WHERE "sourceProfileId" IS NOT NULL
)
DELETE FROM "Event"
WHERE "id" IN (SELECT "id" FROM ranked WHERE rn > 1);

-- Bước 2: Tạo unique index trên ("clanId", "sourceProfileId").
-- Trong PostgreSQL, nhiều hàng có "sourceProfileId" IS NULL (sự kiện thường) vẫn hợp lệ bình thường,
-- còn các lịch giỗ ("sourceProfileId" IS NOT NULL) bị chặn trùng tuyệt đối ở tầng CSDL.
CREATE UNIQUE INDEX IF NOT EXISTS "Event_clanId_sourceProfileId_key"
  ON "Event"("clanId", "sourceProfileId");
