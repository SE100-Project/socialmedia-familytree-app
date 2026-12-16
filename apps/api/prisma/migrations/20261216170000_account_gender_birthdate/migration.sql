-- AlterTable: Thông tin cá nhân tự khai của tài khoản (giới tính, ngày sinh), đi cùng displayName.
-- Nullable để không ảnh hưởng tài khoản đã tồn tại; giao diện đăng ký yêu cầu giới tính.
ALTER TABLE "Account" ADD COLUMN "gender" "Gender";
ALTER TABLE "Account" ADD COLUMN "birthDate" DATE;
