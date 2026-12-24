-- Migration: support_tickets (B1-17 / UC-39, FR-47)
--   Phiếu hỗ trợ và diễn biến xử lý. Diễn biến là bảng chỉ-thêm (NFR-10).

CREATE TYPE "SupportTicketCategory" AS ENUM ('PROFILE_DATA', 'ACCOUNT_LINK', 'SYSTEM_ERROR', 'OTHER');

CREATE TYPE "SupportTicketStatus" AS ENUM ('PENDING', 'CONFIRMED', 'IN_PROGRESS', 'NEEDS_FURTHER', 'RESOLVED', 'REJECTED', 'CANCELLED');

CREATE TABLE "SupportTicket" (
    "id" TEXT NOT NULL,
    "clanId" TEXT NOT NULL,
    "branchId" TEXT,
    "requesterId" TEXT NOT NULL,
    "category" "SupportTicketCategory" NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "targetProfileId" TEXT,
    "status" "SupportTicketStatus" NOT NULL DEFAULT 'PENDING',
    "confirmedById" TEXT,
    "assigneeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupportTicket_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SupportTicketEntry" (
    "id" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupportTicketEntry_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SupportTicket_clanId_status_createdAt_idx" ON "SupportTicket"("clanId", "status", "createdAt");

CREATE INDEX "SupportTicket_requesterId_createdAt_idx" ON "SupportTicket"("requesterId", "createdAt");

CREATE INDEX "SupportTicketEntry_ticketId_createdAt_idx" ON "SupportTicketEntry"("ticketId", "createdAt");

ALTER TABLE "SupportTicket" ADD CONSTRAINT "SupportTicket_clanId_fkey" FOREIGN KEY ("clanId") REFERENCES "Clan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SupportTicket" ADD CONSTRAINT "SupportTicket_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SupportTicket" ADD CONSTRAINT "SupportTicket_requesterId_fkey" FOREIGN KEY ("requesterId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SupportTicket" ADD CONSTRAINT "SupportTicket_confirmedById_fkey" FOREIGN KEY ("confirmedById") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SupportTicket" ADD CONSTRAINT "SupportTicket_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SupportTicket" ADD CONSTRAINT "SupportTicket_targetProfileId_fkey" FOREIGN KEY ("targetProfileId") REFERENCES "MemberProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SupportTicketEntry" ADD CONSTRAINT "SupportTicketEntry_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "SupportTicket"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SupportTicketEntry" ADD CONSTRAINT "SupportTicketEntry_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TRIGGER trg_support_ticket_entry_append_only
  BEFORE UPDATE OR DELETE ON "SupportTicketEntry"
  FOR EACH ROW
  EXECUTE FUNCTION fn_append_only();
