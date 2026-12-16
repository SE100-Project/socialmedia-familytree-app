-- AlterTable: Add optional displayName to Account for registration & onboarding UX (UC-01, UC-04, UC-05)
ALTER TABLE "Account" ADD COLUMN IF NOT EXISTS "displayName" TEXT;
