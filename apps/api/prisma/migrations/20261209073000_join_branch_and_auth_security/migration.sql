-- Migration: join_branch_and_auth_security
-- 1. Lưu bền vững targetBranchId trên JoinRequest để định tuyến/lọc hàng đợi Trưởng chi chính xác (BR-02 / NFR-01)
-- 2. Thêm bảng RevokedToken cho thu hồi JWT khi đăng xuất chia sẻ giữa nhiều API instance (FR-02 / NFR-02)
-- 3. Thêm bảng LoginRateLimit cho giới hạn tần suất đăng nhập atomic + TTL chia sẻ giữa nhiều API instance (NFR-02)

-- AlterTable
ALTER TABLE "JoinRequest" ADD COLUMN "targetBranchId" TEXT;

-- CreateTable
CREATE TABLE "RevokedToken" (
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RevokedToken_pkey" PRIMARY KEY ("tokenHash")
);

-- CreateTable
CREATE TABLE "LoginRateLimit" (
    "key" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "windowEndsAt" TIMESTAMP(3) NOT NULL,
    "blockedUntil" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LoginRateLimit_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "JoinRequest_targetBranchId_status_idx" ON "JoinRequest"("targetBranchId", "status");

-- CreateIndex
CREATE INDEX "RevokedToken_expiresAt_idx" ON "RevokedToken"("expiresAt");

-- CreateIndex
CREATE INDEX "LoginRateLimit_windowEndsAt_idx" ON "LoginRateLimit"("windowEndsAt");

-- CreateIndex
CREATE INDEX "LoginRateLimit_blockedUntil_idx" ON "LoginRateLimit"("blockedUntil");

-- AddForeignKey
ALTER TABLE "JoinRequest" ADD CONSTRAINT "JoinRequest_targetBranchId_fkey" FOREIGN KEY ("targetBranchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
