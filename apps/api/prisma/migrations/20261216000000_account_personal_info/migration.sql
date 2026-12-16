-- Thông tin cá nhân tự khai của tài khoản (UC-01): độc lập với hồ sơ phả hệ.
-- Nullable để không ảnh hưởng tài khoản đã tồn tại; RegisterDto bắt buộc fullName + gender cho tài khoản mới.
ALTER TABLE "Account" ADD COLUMN "fullName" TEXT;
ALTER TABLE "Account" ADD COLUMN "gender" "Gender";
ALTER TABLE "Account" ADD COLUMN "birthDate" DATE;
