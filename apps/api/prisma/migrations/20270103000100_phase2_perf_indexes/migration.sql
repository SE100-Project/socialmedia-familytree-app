-- Phase 2: Bổ sung các composite index phục vụ truy vấn phả hệ, sự kiện, nhân khẩu, tin nhắn và báo cáo đóng góp.
-- Dùng CREATE INDEX IF NOT EXISTS để migration idempotent.

-- Relationship: hỗ trợ CROSS JOIN LATERAL theo từng chiều cạnh active + type
CREATE INDEX IF NOT EXISTS "Relationship_fromId_active_type_idx"
  ON "Relationship"("fromId", "active", "type");
CREATE INDEX IF NOT EXISTS "Relationship_toId_active_type_idx"
  ON "Relationship"("toId", "active", "type");

-- Event: lọc sự kiện chưa hủy theo ngày dương lịch hoặc định kỳ hàng năm
CREATE INDEX IF NOT EXISTS "Event_clanId_cancelled_solarDate_idx"
  ON "Event"("clanId", "cancelled", "solarDate");
CREATE INDEX IF NOT EXISTS "Event_clanId_cancelled_recurringYearly_idx"
  ON "Event"("clanId", "cancelled", "recurringYearly");

-- MemberProfile: tối ưu thống kê nhân khẩu / mới sinh theo dòng họ, trạng thái và ngày sinh
CREATE INDEX IF NOT EXISTS "MemberProfile_clanId_status_birthDate_idx"
  ON "MemberProfile"("clanId", "status", "birthDate");

-- Message: tối ưu đếm tin nhắn chưa đọc theo hội thoại, người gửi và thời điểm tạo
CREATE INDEX IF NOT EXISTS "Message_conversationId_senderId_createdAt_idx"
  ON "Message"("conversationId", "senderId", "createdAt");

-- ContributionRequest: tối ưu lọc và phân trang báo cáo đóng góp theo trạng thái và ngày chuyển khoản
CREATE INDEX IF NOT EXISTS "ContributionRequest_status_transferredAt_id_idx"
  ON "ContributionRequest"("status", "transferredAt", "id");
