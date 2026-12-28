-- PR 1C (P1): lưu sẵn phạm vi dòng họ / chi trên từng dòng AuditLog để UC-40 lọc bằng index,
-- thay cho 11 câu EXISTS và quét JSON before/after ở mỗi lần tra cứu.
--
-- Dùng mảng vì một dòng có thể thuộc nhiều chi (quan hệ giữa hai chi, chuyển hồ sơ sang chi khác)
-- hoặc nhiều họ (tài khoản có hồ sơ ở hai họ).
-- Phạm vi do trigger tính lúc ghi, nên mọi nơi ghi AuditLog không phải tự truyền.

ALTER TABLE "AuditLog"
  ADD COLUMN "clanIds"   TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "branchIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

CREATE OR REPLACE FUNCTION fn_audit_log_scope(
  p_entity_type TEXT,
  p_entity_id   TEXT,
  p_before      JSONB,
  p_after       JSONB,
  OUT clan_ids   TEXT[],
  OUT branch_ids TEXT[]
) LANGUAGE plpgsql STABLE AS $$
DECLARE
  -- Hồ sơ liên quan: thêm cả họ và chi của hồ sơ vào phạm vi
  v_profiles TEXT[] := '{}';
BEGIN
  clan_ids   := ARRAY[p_after->>'clanId',   p_before->>'clanId'];
  branch_ids := ARRAY[p_after->>'branchId', p_before->>'branchId'];

  CASE p_entity_type
    WHEN 'CLAN' THEN
      clan_ids := clan_ids || p_entity_id;

    WHEN 'BRANCH' THEN
      branch_ids := branch_ids || p_entity_id;

    WHEN 'MEMBER_PROFILE' THEN
      v_profiles := ARRAY[p_entity_id];

    WHEN 'PRIVACY_SETTING' THEN
      v_profiles := ARRAY(SELECT "profileId" FROM "PrivacySetting" WHERE "id" = p_entity_id);

    WHEN 'RELATIONSHIP' THEN
      v_profiles := ARRAY[
        p_after->>'fromId', p_after->>'toId', p_before->>'fromId', p_before->>'toId'
      ] || ARRAY(
        SELECT unnest(ARRAY["fromId", "toId"]) FROM "Relationship" WHERE "id" = p_entity_id
      );

    WHEN 'JOIN_REQUEST' THEN
      -- Hồ sơ đích và mã gia phả chỉ cho biết dòng họ; chi xử lý là targetBranchId
      -- (khi ESCALATE_JOIN_REQUEST, targetBranchId được đặt về NULL trước lúc ghi log nên đọc thêm từ before/after)
      clan_ids := clan_ids || ARRAY(
        SELECT unnest(ARRAY[jr."targetClanId", mp."clanId", c."id"])
        FROM "JoinRequest" jr
        LEFT JOIN "MemberProfile" mp ON mp."id" = jr."targetProfileId"
        LEFT JOIN "Clan" c ON UPPER(BTRIM(c."clanCode")) = UPPER(BTRIM(jr."referenceCode"))
        WHERE jr."id" = p_entity_id
      );
      branch_ids := branch_ids
        || ARRAY[p_after->>'targetBranchId', p_before->>'targetBranchId']
        || ARRAY(SELECT "targetBranchId" FROM "JoinRequest" WHERE "id" = p_entity_id);

    WHEN 'PROFILE_UPDATE_REQUEST' THEN
      clan_ids   := clan_ids   || ARRAY(SELECT "clanId"   FROM "ProfileUpdateRequest" WHERE "id" = p_entity_id);
      branch_ids := branch_ids || ARRAY(SELECT "branchId" FROM "ProfileUpdateRequest" WHERE "id" = p_entity_id);

    WHEN 'INVITATION' THEN
      v_profiles := ARRAY(SELECT "targetProfileId" FROM "Invitation" WHERE "id" = p_entity_id);

    WHEN 'ROLE_ASSIGNMENT' THEN
      clan_ids   := clan_ids   || ARRAY(SELECT "clanId"   FROM "RoleAssignment" WHERE "id" = p_entity_id);
      branch_ids := branch_ids || ARRAY(SELECT "branchId" FROM "RoleAssignment" WHERE "id" = p_entity_id);

    WHEN 'ACCOUNT' THEN
      v_profiles := ARRAY[p_after->>'triggerProfileId', p_before->>'triggerProfileId'] || ARRAY(
        SELECT "id" FROM "MemberProfile" WHERE "accountId" = p_entity_id
      );
      clan_ids := clan_ids
        || ARRAY(SELECT "clanId" FROM "AccountProfileLink" WHERE "accountId" = p_entity_id)
        || ARRAY(SELECT "clanId" FROM "RoleAssignment" WHERE "accountId" = p_entity_id);

    ELSE
      NULL; -- Loại khác luôn ghi clanId / branchId trong before / after
  END CASE;

  v_profiles := ARRAY(
    SELECT DISTINCT x FROM unnest(v_profiles) AS x WHERE x IS NOT NULL AND x <> ''
  );
  IF cardinality(v_profiles) > 0 THEN
    clan_ids   := clan_ids   || ARRAY(SELECT "clanId"   FROM "MemberProfile" WHERE "id" = ANY(v_profiles));
    branch_ids := branch_ids || ARRAY(SELECT "branchId" FROM "MemberProfile" WHERE "id" = ANY(v_profiles));
  END IF;

  -- Bỏ NULL, chuỗi rỗng và trùng lặp trên branch_ids trước khi tra bảng Branch
  branch_ids := ARRAY(
    SELECT DISTINCT x FROM unnest(branch_ids) AS x WHERE x IS NOT NULL AND x <> '' ORDER BY x
  );

  -- Trưởng họ xem được mọi chi trong họ
  IF cardinality(branch_ids) > 0 THEN
    clan_ids := clan_ids || ARRAY(SELECT "clanId" FROM "Branch" WHERE "id" = ANY(branch_ids));
  END IF;

  -- Bỏ NULL, chuỗi rỗng và trùng lặp
  clan_ids := ARRAY(
    SELECT DISTINCT x FROM unnest(clan_ids) AS x WHERE x IS NOT NULL AND x <> '' ORDER BY x
  );
END $$;

CREATE OR REPLACE FUNCTION fn_audit_log_set_scope()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  SELECT s.clan_ids, s.branch_ids
  INTO NEW."clanIds", NEW."branchIds"
  FROM fn_audit_log_scope(NEW."entityType", NEW."entityId", NEW."before", NEW."after") s;
  RETURN NEW;
END $$;

CREATE TRIGGER trg_audit_log_set_scope
  BEFORE INSERT ON "AuditLog"
  FOR EACH ROW
  EXECUTE FUNCTION fn_audit_log_set_scope();

-- Tính phạm vi cho các dòng đã có. AuditLog là bảng chỉ-thêm nên phải mở lối thoát của
-- fn_append_only (20261221000000_integrity_constraints) trong đúng khối lệnh này; chỉ ghi hai cột mới.
DO $$
BEGIN
  PERFORM set_config('app.allow_append_only_purge', 'on', true);
  UPDATE "AuditLog" al
  SET ("clanIds", "branchIds") = (
    SELECT s.clan_ids, s.branch_ids
    FROM fn_audit_log_scope(al."entityType", al."entityId", al."before", al."after") s
  );
  PERFORM set_config('app.allow_append_only_purge', 'off', true);
END $$;

CREATE INDEX "AuditLog_clanIds_idx"    ON "AuditLog" USING GIN ("clanIds");
CREATE INDEX "AuditLog_branchIds_idx"  ON "AuditLog" USING GIN ("branchIds");
CREATE INDEX "AuditLog_at_id_idx"      ON "AuditLog" ("at", "id");
CREATE INDEX "AuditLog_actorId_at_idx" ON "AuditLog" ("actorId", "at");
CREATE INDEX "AuditLog_action_at_idx"  ON "AuditLog" ("action", "at");
DROP INDEX "AuditLog_at_idx"; -- đã nằm trong (at, id)

-- Kênh thông báo thời gian thực đếm thông báo theo tài khoản (NotificationStreamService)
CREATE INDEX "Notification_channel_accountId_read_createdAt_idx"
  ON "Notification" ("channel", "accountId", "read", "createdAt");
