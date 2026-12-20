-- B2-09 (UC-15): Bảo vệ ở tầng DB mỗi hồ sơ chỉ có tối đa 1 lịch giỗ trong 1 dòng họ.
-- Bước 1: Kiểm tra dữ liệu trùng (clanId, sourceProfileId) trước khi áp dụng unique index.
-- KHÔNG tự động DELETE để tránh mất vĩnh viễn tiêu đề, địa điểm hoặc mô tả đã được quản lý cập nhật.
DO $$
DECLARE
  v_dup_count INTEGER;
  v_dup_samples TEXT;
BEGIN
  SELECT COUNT(*)
  INTO v_dup_count
  FROM (
    SELECT 1
    FROM "Event"
    WHERE "sourceProfileId" IS NOT NULL
    GROUP BY "clanId", "sourceProfileId"
    HAVING COUNT(*) > 1
  ) all_dups;

  IF v_dup_count > 0 THEN
    SELECT string_agg(sample.summary, ', ')
    INTO v_dup_samples
    FROM (
      SELECT
        format(
          '(clanId=%s, sourceProfileId=%s, count=%s)',
          "clanId",
          "sourceProfileId",
          COUNT(*)
        ) AS summary
      FROM "Event"
      WHERE "sourceProfileId" IS NOT NULL
      GROUP BY "clanId", "sourceProfileId"
      HAVING COUNT(*) > 1
      ORDER BY "clanId", "sourceProfileId"
      LIMIT 10
    ) sample;

    RAISE EXCEPTION
      'Cannot create unique index Event_clanId_sourceProfileId_key: found % duplicate (clanId, sourceProfileId) group(s) [sample: %]. Please review and merge/resolve duplicate memorial events manually without losing title/location/description before re-running this migration.',
      v_dup_count,
      v_dup_samples;
  END IF;
END $$;

-- Bước 2: Tạo unique index trên ("clanId", "sourceProfileId").
-- Trong PostgreSQL, nhiều hàng có "sourceProfileId" IS NULL (sự kiện thường) vẫn hợp lệ bình thường,
-- còn các lịch giỗ ("sourceProfileId" IS NOT NULL) bị chặn trùng tuyệt đối ở tầng CSDL.
CREATE UNIQUE INDEX IF NOT EXISTS "Event_clanId_sourceProfileId_key"
  ON "Event"("clanId", "sourceProfileId");
