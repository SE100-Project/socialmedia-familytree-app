-- Migration: profile_personal_info_and_privacy_7_fields (B3-06 / UC-11, UC-18, UC-41)
-- Bổ sung các trường cá nhân tự cập nhật + cột version (khóa lạc quan) cho MemberProfile
-- và mở rộng PrivacySetting (cau_hinh_rieng_tu) đủ 7 trường cá nhân:
--   SO_DIEN_THOAI (phoneScope), EMAIL (emailScope), DIA_CHI (addressScope),
--   QUE_QUAN (hometownScope), NGAY_SINH (birthDateScope), TIEU_SU (bioScope),
--   ANH_DAI_DIEN (avatarScope).

ALTER TABLE "MemberProfile"
  ADD COLUMN IF NOT EXISTS "phone" TEXT,
  ADD COLUMN IF NOT EXISTS "email" TEXT,
  ADD COLUMN IF NOT EXISTS "address" TEXT,
  ADD COLUMN IF NOT EXISTS "hometown" TEXT,
  ADD COLUMN IF NOT EXISTS "avatarUrl" TEXT,
  ADD COLUMN IF NOT EXISTS "version" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "MemberProfile"
  DROP CONSTRAINT IF EXISTS "chk_member_profile_version_positive";
ALTER TABLE "MemberProfile"
  ADD CONSTRAINT "chk_member_profile_version_positive" CHECK ("version" > 0);

ALTER TABLE "PrivacySetting"
  ADD COLUMN IF NOT EXISTS "emailScope" "VisibilityScope" NOT NULL DEFAULT 'BRANCH',
  ADD COLUMN IF NOT EXISTS "hometownScope" "VisibilityScope" NOT NULL DEFAULT 'CLAN',
  ADD COLUMN IF NOT EXISTS "birthDateScope" "VisibilityScope" NOT NULL DEFAULT 'CLAN',
  ADD COLUMN IF NOT EXISTS "bioScope" "VisibilityScope" NOT NULL DEFAULT 'CLAN',
  ADD COLUMN IF NOT EXISTS "avatarScope" "VisibilityScope" NOT NULL DEFAULT 'CLAN';
