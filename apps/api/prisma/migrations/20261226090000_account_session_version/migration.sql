-- FR-02 / NFR-02: đổi hoặc đặt lại mật khẩu làm mất hiệu lực mọi phiên đăng nhập đã cấp trước đó.
-- Token đang lưu hành chưa có số phiên được coi là phiên bản 0 nên không bị đăng xuất khi triển khai.
ALTER TABLE "Account" ADD COLUMN "sessionVersion" INTEGER NOT NULL DEFAULT 0;
