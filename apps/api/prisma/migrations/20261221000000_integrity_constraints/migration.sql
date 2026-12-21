-- Migration: integrity_constraints
-- Bổ sung các ràng buộc toàn vẹn ở tầng DB cho schema public (Prisma là nguồn chuẩn, ADR-0002).
-- Các quy tắc này có trong thiết kế CSDL v1.2 nhưng chưa có ở schema ứng dụng.
-- Tất cả thay đổi có thể chạy lại an toàn (IF NOT EXISTS / OR REPLACE / DROP ... IF EXISTS).
--
-- Thay đổi theo thứ tự:
--   1. Partial unique index: tối đa 1 Trưởng họ hiệu lực / dòng họ (FR-10, FR-12)
--   2. Partial unique index: tối đa 1 Trưởng chi hiệu lực / chi (FR-10)
--   3. Trigger chuyển trạng thái JoinRequest / ProfileUpdateRequest (BR-01, FR-52, NFR-07)
--   4. Trigger chỉ-thêm cho AuditLog và ApprovalDecision (FR-46, NFR-10, BR-12)
--
-- Ghi chú về ràng buộc "mỗi tài khoản 1 yêu cầu gia nhập PENDING":
-- Đã có sẵn ở partial unique index "JoinRequest_one_pending_per_requester"
-- (migration 20261214000000_join_request_backfill_unique_and_clan), nên không tạo trùng ở đây.
--
-- Lưu ý: Prisma schema không mô tả được partial index và trigger, nên các đối tượng
-- dưới đây chỉ tồn tại trong migration (giống uq_account_email_ci, trg_relationship_no_cycle...).

-- ============================================================
-- Kiểm tra dữ liệu vai trò hiện có trước khi tạo partial unique index
-- Không tự sửa dữ liệu; nếu có bản ghi trùng vai trò đang hiệu lực (validTo IS NULL)
-- thì dừng migration và báo rõ clanId/branchId cần kết thúc vai trò cũ.
-- ============================================================
DO $$
DECLARE
  dup_clans TEXT;
  dup_branches TEXT;
BEGIN
  SELECT string_agg(format('%s (%s vai tro)', "clanId", cnt), ', ' ORDER BY "clanId")
  INTO dup_clans
  FROM (
    SELECT "clanId", COUNT(*) AS cnt
    FROM "RoleAssignment"
    WHERE "type" = 'CLAN_HEAD' AND "validTo" IS NULL
    GROUP BY "clanId"
    HAVING COUNT(*) > 1
  ) t;

  IF dup_clans IS NOT NULL THEN
    RAISE EXCEPTION
      'Phat hien nhieu hon 1 CLAN_HEAD dang hieu luc (validTo IS NULL) tai clanId: %. Vui long ket thuc vai tro cu (cap nhat validTo) truoc khi chay lai migration.',
      dup_clans;
  END IF;

  SELECT string_agg(format('%s (%s vai tro)', "branchId", cnt), ', ' ORDER BY "branchId")
  INTO dup_branches
  FROM (
    SELECT "branchId", COUNT(*) AS cnt
    FROM "RoleAssignment"
    WHERE "type" = 'BRANCH_HEAD' AND "validTo" IS NULL AND "branchId" IS NOT NULL
    GROUP BY "branchId"
    HAVING COUNT(*) > 1
  ) t;

  IF dup_branches IS NOT NULL THEN
    RAISE EXCEPTION
      'Phat hien nhieu hon 1 BRANCH_HEAD dang hieu luc (validTo IS NULL) tai branchId: %. Vui long ket thuc vai tro cu (cap nhat validTo) truoc khi chay lai migration.',
      dup_branches;
  END IF;
END $$;

-- ============================================================
-- [1] Tối đa 1 Trưởng họ đang hiệu lực trong một dòng họ
-- Vai trò hiệu lực = validTo IS NULL. Khi chuyển quyền phải kết thúc
-- vai trò cũ (đặt validTo) trước khi tạo vai trò mới trong cùng transaction.
-- ============================================================
CREATE UNIQUE INDEX IF NOT EXISTS "uq_role_clan_head_active"
  ON "RoleAssignment" ("clanId")
  WHERE "type" = 'CLAN_HEAD' AND "validTo" IS NULL;

-- ============================================================
-- [2] Tối đa 1 Trưởng chi đang hiệu lực trong một chi
-- ============================================================
CREATE UNIQUE INDEX IF NOT EXISTS "uq_role_branch_head_active"
  ON "RoleAssignment" ("branchId")
  WHERE "type" = 'BRANCH_HEAD' AND "validTo" IS NULL;

-- ============================================================
-- [3] Chuyển trạng thái yêu cầu chỉ đi tiếp, không quay lại
-- PENDING -> APPROVED | REJECTED | CANCELLED là hợp lệ.
-- APPROVED, REJECTED, CANCELLED là trạng thái kết thúc.
-- (ContributionRequest dùng hàm riêng fn_check_contribution_status_transition
--  vì không có trạng thái CANCELLED.)
-- ============================================================
CREATE OR REPLACE FUNCTION fn_check_request_status_transition()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Không thay đổi trạng thái -> bỏ qua
  IF NEW.status = OLD.status THEN RETURN NEW; END IF;

  IF OLD.status = 'PENDING' AND NEW.status IN ('APPROVED', 'REJECTED', 'CANCELLED') THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION
    'Chuyen trang thai yeu cau khong hop le tren %: % -> % (id=%)',
    TG_TABLE_NAME, OLD.status, NEW.status, NEW.id;
END $$;

DROP TRIGGER IF EXISTS trg_join_request_status_transition ON "JoinRequest";
CREATE TRIGGER trg_join_request_status_transition
  BEFORE UPDATE OF status ON "JoinRequest"
  FOR EACH ROW
  EXECUTE FUNCTION fn_check_request_status_transition();

DROP TRIGGER IF EXISTS trg_profile_update_request_status_transition ON "ProfileUpdateRequest";
CREATE TRIGGER trg_profile_update_request_status_transition
  BEFORE UPDATE OF status ON "ProfileUpdateRequest"
  FOR EACH ROW
  EXECUTE FUNCTION fn_check_request_status_transition();

-- ============================================================
-- [4] Bảng chỉ-thêm (append-only): AuditLog và ApprovalDecision
-- Chặn mọi UPDATE/DELETE theo dòng.
-- Lối thoát DUY NHẤT dành cho seed/test dọn dữ liệu: trong một transaction gọi
--   SELECT set_config('app.allow_append_only_purge', 'on', true);
-- (is_local = true nên chỉ có hiệu lực tới hết transaction đó).
-- Không dùng lối thoát này trong code nghiệp vụ.
-- ============================================================
CREATE OR REPLACE FUNCTION fn_append_only()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('app.allow_append_only_purge', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  RAISE EXCEPTION
    'Bang % chi cho phep them moi, khong duoc % (id=%)',
    TG_TABLE_NAME, TG_OP, OLD.id;
END $$;

DROP TRIGGER IF EXISTS trg_audit_log_append_only ON "AuditLog";
CREATE TRIGGER trg_audit_log_append_only
  BEFORE UPDATE OR DELETE ON "AuditLog"
  FOR EACH ROW
  EXECUTE FUNCTION fn_append_only();

DROP TRIGGER IF EXISTS trg_approval_decision_append_only ON "ApprovalDecision";
CREATE TRIGGER trg_approval_decision_append_only
  BEFORE UPDATE OR DELETE ON "ApprovalDecision"
  FOR EACH ROW
  EXECUTE FUNCTION fn_append_only();
