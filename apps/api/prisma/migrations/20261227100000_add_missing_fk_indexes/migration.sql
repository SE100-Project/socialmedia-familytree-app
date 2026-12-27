-- PR 2B (P2): Bổ sung 19 index khóa ngoại (FK) còn thiếu để tối ưu JOIN, tra cứu theo người/chi/hồ sơ
-- và tránh sequential scan khi kiểm tra ràng buộc RESTRICT / SET NULL lúc xóa bản ghi cha.
-- Dùng CREATE INDEX IF NOT EXISTS để migration idempotent; giữ nguyên partial/expression indexes ở các migration cũ.

-- Attachment (hai FK loại trừ nhau theo chk_attachment_single_parent nên tách riêng từng index)
CREATE INDEX IF NOT EXISTS "Attachment_contributionRequestId_idx"
  ON "Attachment"("contributionRequestId");
CREATE INDEX IF NOT EXISTS "Attachment_fundTransactionId_idx"
  ON "Attachment"("fundTransactionId");

-- ElectionSession
CREATE INDEX IF NOT EXISTS "ElectionSession_selectedCandidateId_idx"
  ON "ElectionSession"("selectedCandidateId");
CREATE INDEX IF NOT EXISTS "ElectionSession_confirmedById_idx"
  ON "ElectionSession"("confirmedById");

-- ElectionVote
CREATE INDEX IF NOT EXISTS "ElectionVote_voterAccountId_idx"
  ON "ElectionVote"("voterAccountId");
CREATE INDEX IF NOT EXISTS "ElectionVote_candidateProfileId_idx"
  ON "ElectionVote"("candidateProfileId");
CREATE INDEX IF NOT EXISTS "ElectionVote_branchId_idx"
  ON "ElectionVote"("branchId");

-- Event
CREATE INDEX IF NOT EXISTS "Event_branchId_idx"
  ON "Event"("branchId");

-- Invitation
CREATE INDEX IF NOT EXISTS "Invitation_senderId_idx"
  ON "Invitation"("senderId");

-- Reaction & CommentReaction
CREATE INDEX IF NOT EXISTS "Reaction_accountId_idx"
  ON "Reaction"("accountId");
CREATE INDEX IF NOT EXISTS "CommentReaction_accountId_idx"
  ON "CommentReaction"("accountId");

-- RequestMessage
CREATE INDEX IF NOT EXISTS "RequestMessage_accountId_idx"
  ON "RequestMessage"("accountId");

-- SupportTicket & SupportTicketEntry
CREATE INDEX IF NOT EXISTS "SupportTicket_branchId_idx"
  ON "SupportTicket"("branchId");
CREATE INDEX IF NOT EXISTS "SupportTicket_assigneeId_idx"
  ON "SupportTicket"("assigneeId");
CREATE INDEX IF NOT EXISTS "SupportTicket_confirmedById_idx"
  ON "SupportTicket"("confirmedById");
CREATE INDEX IF NOT EXISTS "SupportTicket_targetProfileId_idx"
  ON "SupportTicket"("targetProfileId");
CREATE INDEX IF NOT EXISTS "SupportTicketEntry_actorId_idx"
  ON "SupportTicketEntry"("actorId");

-- ProfileUpdateRequest
CREATE INDEX IF NOT EXISTS "ProfileUpdateRequest_subjectId_idx"
  ON "ProfileUpdateRequest"("subjectId");

-- FundTransaction
CREATE INDEX IF NOT EXISTS "FundTransaction_createdById_idx"
  ON "FundTransaction"("createdById");
