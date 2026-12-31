# Tài liệu Cơ sở dữ liệu — Gia phả dòng họ

**Nguồn chuẩn:** `apps/api/prisma/schema.prisma` + `apps/api/prisma/migrations/` (schema `public`)  
**Cập nhật lần cuối:** 2026-12-30  
**Liên quan:** [ADR-0002](./adr/0002-account-profile-link-and-roles.md), [ADR-0013](./adr/0013-database-timezone-roadmap.md), [ADR-0014](./adr/0014-divorce-status.md), [ADR-0015](./adr/0015-messaging-and-webrtc-calling.md), [db-review.md](./db-review.md), [messaging-and-calling.md](./messaging-and-calling.md), `apps/api/prisma/seed.ts`

---

## 1. Tổng quan

Dự án dùng **PostgreSQL 16**. Theo [ADR-0002](./adr/0002-account-profile-link-and-roles.md), **Prisma schema và các migration là nguồn chuẩn duy nhất** của cấu trúc CSDL. Mọi tài liệu khác (Báo cáo CSDL, Thiết kế dữ liệu, biểu mẫu OOAD) phải được sửa cho khớp với Prisma khi có mâu thuẫn.

| Schema    | Vai trò                                                                                  | Nguồn tạo                                                             |
| --------- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `public`  | **Schema ứng dụng (chuẩn)** — NestJS kết nối qua Prisma `?schema=public`                 | `apps/api/prisma/migrations/`                                         |
| `gia_pha` | Thiết kế tham khảo lịch sử (Báo cáo CSDL v1.2, tên tiếng Việt) — ứng dụng **không** dùng | `docs/archive/khoi_tao_database.sql`, `docs/sql/tao_csdl_gia_pha_v1_2.sql` |

Quy ước của schema `public`:

- Tên model/field tiếng Anh (camelCase), chú thích tiếng Việt trong `schema.prisma`.
- Khóa chính `String` UUID (`@default(uuid())`).
- Thời gian `DateTime` (Prisma sinh `TIMESTAMP(3)` lưu UTC; lộ trình chuyển sang `@db.Timestamptz(3)` và quy ước raw SQL xem [ADR-0013](./adr/0013-database-timezone-roadmap.md)), ngày không kèm giờ dùng `@db.Date`.
- Tiền `Decimal(18,0)` (VNĐ không có phần lẻ).
- Partial index, CHECK constraint và trigger không mô tả được trong `schema.prisma` → chỉ nằm trong migration (xem mục 4).

---

## 2. Các bảng (42 model)

| Model Prisma                                                           | Khái niệm (Báo cáo CSDL)     | Mục đích                                                                                                                               |
| ---------------------------------------------------------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **Tài khoản, dòng họ, phả hệ (9 bảng)**                                |                              |                                                                                                                                        |
| `Clan`                                                                 | `dong_ho`                    | Dòng họ; `clanCode` là mã gia phả dùng khi xin gia nhập                                                                                |
| `Branch`                                                               | `chi`                        | Chi trong dòng họ; tên chi duy nhất trong dòng họ                                                                                      |
| `MemberProfile`                                                        | `ho_so_thanh_vien`           | Người trên cây (có thể chưa có tài khoản, đã mất, xóa mềm); hỗ trợ ảnh chân dung `portraitMediaId` → `MediaAsset`                      |
| `Account`                                                              | `tai_khoan`                  | Danh tính đăng nhập nội bộ (`LOCAL`) hoặc Google (`GOOGLE`); kèm thông tin tự khai `displayName`, `gender`, `birthDate`, `avatarMediaId`; `sessionVersion` tăng khi đổi mật khẩu để đăng xuất các phiên cũ |
| `TotpCredential`                                                       | `xac_thuc_totp`              | Bí mật TOTP (Google Authenticator) mã hóa AES-256-GCM, chống replay bằng `lastTimeStep`                                                |
| `AccountProfileLink`                                                   | `tai_khoan_ho_so`            | Liên kết tài khoản ↔ hồ sơ theo dòng họ                                                                                                |
| `RoleAssignment`                                                       | `vai_tro_phan_quyen`         | Vai trò quản trị (`CLAN_HEAD`, `BRANCH_HEAD`, `TECH_SUPPORT`) theo phạm vi và thời gian hiệu lực                                       |
| `Relationship`                                                         | `quan_he_pha_he`             | Cạnh của cây: `PARENT_CHILD` (from = cha/mẹ, to = con) hoặc `SPOUSE`; có `endReason`, `endDate` để ghi nhận ly hôn trong khi vẫn giữ `active = true` ([ADR-0014](./adr/0014-divorce-status.md)) |
| `PrivacySetting`                                                       | `cau_hinh_rieng_tu`          | Phạm vi hiển thị SĐT và địa chỉ của chủ hồ sơ                                                                                          |
| **Gia nhập, phê duyệt, kiểm toán (6 bảng)**                            |                              |                                                                                                                                        |
| `JoinRequest`                                                          | `yeu_cau_gia_nhap`           | Yêu cầu xin gia nhập bằng mã gia phả / mã tài khoản người thân (`targetClanId`, `targetBranchId`, `targetProfileId`)                   |
| `Invitation`                                                           | `loi_moi_gia_nhap`           | Lời mời liên kết tài khoản với hồ sơ có sẵn                                                                                            |
| `ProfileUpdateRequest`                                                 | `yeu_cau_cap_nhat_pha_he`    | Đề nghị thay đổi phả hệ / ghi nhận qua đời chờ duyệt                                                                                   |
| `RequestMessage`                                                       | `trao_doi_yeu_cau`           | Trao đổi/bổ sung minh chứng cho yêu cầu cập nhật                                                                                       |
| `ApprovalDecision`                                                     | `quyet_dinh_duyet`           | Quyết định duyệt/từ chối (gia nhập, cập nhật phả hệ, đóng góp) — **chỉ-thêm**                                                          |
| `AuditLog`                                                             | `nhat_ky_thay_doi`           | Nhật ký kiểm toán trước/sau — **chỉ-thêm**                                                                                             |
| **Bảng tin, media, sự kiện, thông báo (9 bảng)**                       |                              |                                                                                                                                        |
| `Post`                                                                 | `bai_viet`                   | Bài viết toàn họ (`branchId = null`) hoặc trong chi                                                                                    |
| `PostTag`                                                              | —                            | Gắn thẻ thành viên trên bài viết hoặc ảnh đính kèm, có luồng xác nhận/gỡ thẻ (B3-18)                                                   |
| `Attachment`                                                           | `tep_dinh_kem`               | Tệp đính kèm bài viết / yêu cầu đóng góp / giao dịch quỹ; liên kết tùy chọn `mediaAssetId` → `MediaAsset`                              |
| `MediaAsset`                                                           | —                            | Kho tệp ảnh/video nội bộ trên Object Storage (S3/MinIO/R2) kiểm soát quyền theo dòng họ; dùng cho avatar, chân dung, đính kèm          |
| `Comment`                                                              | `binh_luan`                  | Bình luận bài viết                                                                                                                     |
| `CommentReaction`                                                      | —                            | Cảm xúc trên bình luận; mỗi tài khoản 1 cảm xúc / bình luận                                                                            |
| `Reaction`                                                             | `cam_xuc`                    | Cảm xúc; mỗi tài khoản 1 cảm xúc / bài                                                                                                 |
| `Event`                                                                | `su_kien`                    | Sự kiện toàn họ/chi, gồm lịch giỗ (`sourceProfileId`, `recurringYearly`)                                                               |
| `Notification`                                                         | `thong_bao`                  | Thông báo trong app (`IN_APP`) hoặc email outbox (`EMAIL`), có `dedupeKey`, `attempts`, `nextAttemptAt`, `failedAt`, `lastError` (`sentAt` chỉ có nghĩa với `EMAIL`) |
| **Kế nhiệm và tài chính (8 bảng)**                                     |                              |                                                                                                                                        |
| `ElectionSession`                                                      | `phien_chon_truong_ho`       | Phiên lấy ý kiến kế nhiệm Trưởng họ                                                                                                    |
| `ElectionVote`                                                         | `phieu_bau_truong_ho`        | Phiếu của Trưởng chi; mỗi chi 1 phiếu / phiên                                                                                          |
| `PasswordResetRequest`                                                 | `yeu_cau_khoi_phuc_mat_khau` | Phiên khôi phục mật khẩu (token băm, có hạn)                                                                                           |
| `Fund`                                                                 | `quy`                        | Quỹ toàn họ (`CLAN`) hoặc quỹ chi (`BRANCH`); `code` duy nhất trong dòng họ, `version` khóa lạc quan                                                                                       |
| `Campaign`                                                             | `dot_dong_gop`               | Đợt huy động đóng góp: `targetAmount`, `startAt`–`endAt`, `closedAt`; trạng thái suy ra, không lưu                                                                                                       |
| `ContributionRequest`                                                  | `yeu_cau_dong_gop`           | Khai báo đóng góp chờ đối chiếu                                                                                                        |
| `FundTransaction`                                                      | `giao_dich_quy`              | Giao dịch thu/chi đã hoàn tất; bảng chỉ-thêm; điều chỉnh bằng bút toán đảo (`reversesId`) và khoản chi thay thế (`adjustmentOfId`)                                                           |
| `FinancialVoucher`                                                     | `chung_tu`                   | Chứng từ của giao dịch / yêu cầu đóng góp                                                                                              |
| **Hỗ trợ kỹ thuật (2 bảng — bổ sung ngoài Báo cáo CSDL v1.2)** | | |
| `SupportTicket` | — | Phiếu hỗ trợ: loại lỗi, lý do, trạng thái, người xác nhận, KTV xử lý (UC-39) |
| `SupportTicketEntry` | — | Diễn biến phiếu, chỉ-thêm |
| **Bảo mật phiên (2 bảng — bổ sung ngoài Báo cáo CSDL v1.2)**           |                              |                                                                                                                                        |
| `RevokedToken`                                                         | —                            | Hash JWT đã đăng xuất (FR-02 / NFR-02)                                                                                                 |
| `LoginRateLimit`                                                       | —                            | Bộ đếm giới hạn đăng nhập sai chia sẻ giữa các instance (NFR-02)                                                                       |
| **Nhắn tin & nhật ký cuộc gọi (6 bảng — ADR-0015)**                    |                              |                                                                                                                                        |
| `Conversation`                                                         | —                            | Hội thoại `DIRECT` (1–1), `CLAN` (toàn họ), `BRANCH` (theo chi), `GROUP` (nhóm tự tạo); cờ `onlyAdminsCanPost`                         |
| `ConversationMember`                                                   | —                            | Thành viên hội thoại, vai trò (`OWNER`/`ADMIN`/`MEMBER`), con trỏ đã đọc `lastReadAt`/`lastReadMsgId`, tắt thông báo `mutedUntil`     |
| `Message`                                                              | —                            | Tin nhắn `TEXT`/`SYSTEM`/`CALL_LOG`, `clientMessageId` chống trùng, `replyToId`, `callMeta`, thu hồi/gỡ kiểm duyệt                     |
| `MessageAttachment`                                                    | —                            | Liên kết tin nhắn với `MediaAsset` (ảnh, video, tệp tài liệu `PDF`/`DOCX`/`XLSX`/`PPTX`/`TXT`/`ZIP`)                                  |
| `MessageReaction`                                                      | —                            | Cảm xúc trên tin nhắn (tập cố định 👍 ❤️ 😂 😮 😢 🙏)                                                                                 |
| `UserBlock`                                                            | —                            | Chặn 1–1 trong phạm vi `clanId` (ngăn nhắn DM và gọi 1–1)                                                                              |

Chi tiết field và quan hệ xem trực tiếp `apps/api/prisma/schema.prisma`.

---

## 3. Enum (30 enum)

| Enum                  | Giá trị                                                                                      | Ghi chú                                                                       |
| --------------------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `AccountStatus`       | `ACTIVE`, `LOCKED`                                                                           | Chưa liên kết hồ sơ không phải trạng thái tài khoản, mà là `profileId = null` |
| `MediaKind`           | `IMAGE`, `VIDEO`, `DOCUMENT`                                                                 | Loại tệp trong `MediaAsset` (ảnh, video, chứng từ PDF & tệp tài liệu chat)    |
| `MediaStatus`         | `PENDING`, `READY`, `DELETED`                                                                | Vòng đời tệp tải lên trên Object Storage                                      |
| `AuthType`            | `LOCAL`, `GOOGLE`                                                                            |                                                                               |
| `RoleType`            | `CLAN_HEAD`, `BRANCH_HEAD`, `TECH_SUPPORT`                                                   | Không có `MEMBER` (ADR-0002)                                                  |
| `Gender`              | `MALE`, `FEMALE`, `OTHER`                                                                    | Dùng cho cả `MemberProfile` và thông tin tự khai trên `Account`               |
| `MemberStatus`        | `ALIVE`, `DECEASED`, `REMOVED`                                                               | `REMOVED` = xóa mềm, hiển thị "Khuyết danh" (BR-13)                           |
| `CalendarType`        | `SOLAR`, `LUNAR`                                                                             |                                                                               |
| `RelationType`        | `PARENT_CHILD`, `SPOUSE`                                                                     | Cha/mẹ phân biệt qua `gender` của hồ sơ                                       |
| `RelationshipEndReason` | `DIVORCED`                                                                                 | Lý do hôn nhân kết thúc khi quan hệ `SPOUSE` vẫn giữ `active = true` trên cây ([ADR-0014](./adr/0014-divorce-status.md)) |
| `VisibilityScope`     | `PRIVATE`, `BRANCH`, `CLAN`                                                                  | Mặc định `BRANCH`                                                             |
| `RequestStatus`       | `PENDING`, `APPROVED`, `REJECTED`, `CANCELLED`                                               | Dùng chung cho gia nhập, lời mời, cập nhật phả hệ, đóng góp                   |
| `JoinRequestKind`     | `BY_ACCOUNT_CODE`, `BY_CLAN_CODE`                                                            |                                                                               |
| `JoinRelationKind`    | `CHILD_OF`, `PARENT_OF`, `SPOUSE_OF`, `OTHER`                                                | Quan hệ người xin gia nhập khai báo                                           |
| `ProfileRequestType`  | `ADD_CHILD`, `ADD_SPOUSE`, `MARK_DECEASED`, `EDIT_PROFILE`, `ADD_RELATIVE`, `REMOVE_PROFILE` |                                                                               |
| `ContentStatus`       | `PUBLISHED`, `HIDDEN`, `DELETED`                                                             | Bài viết và bình luận                                                         |
| `PostEmbedType`       | `NORMAL`, `MEMORIAL`, `EVENT`, `FUNDRAISING`, `SHARE`                                        | Loại nhúng/thẻ bài viết                                                       |
| `PostTagStatus`       | `PENDING`, `APPROVED`, `REMOVED`                                                             | Trạng thái gắn thẻ thành viên trên bài viết/ảnh (B3-18)                       |
| `NotificationChannel` | `IN_APP`, `EMAIL`                                                                            |                                                                               |
| `FundScope`           | `CLAN`, `BRANCH`                                                                             |                                                                               |
| `TransactionType`     | `INCOME`, `EXPENSE`                                                                          |                                                                               |
| `ElectionStatus`      | `OPEN`, `CLOSED`, `CANCELLED`                                                                |                                                                               |
| `VoteChoice`          | `AGREE`, `DISAGREE`, `ABSTAIN`                                                               |                                                                               |
| `SupportTicketCategory` | `PROFILE_DATA`, `ACCOUNT_LINK`, `SYSTEM_ERROR`, `OTHER`                                    | Phân loại phiếu hỗ trợ kỹ thuật                                               |
| `SupportTicketStatus` | `PENDING`, `CONFIRMED`, `IN_PROGRESS`, `NEEDS_FURTHER`, `RESOLVED`, `REJECTED`, `CANCELLED`  | Vòng đời phiếu hỗ trợ                                                         |
| `ConversationType`    | `DIRECT`, `CLAN`, `BRANCH`, `GROUP`                                                          | Loại hội thoại nhắn tin nội bộ dòng họ (ADR-0015)                             |
| `ConversationMemberRole` | `OWNER`, `ADMIN`, `MEMBER`                                                                | Vai trò thành viên trong hội thoại                                            |
| `MessageType`         | `TEXT`, `SYSTEM`, `CALL_LOG`                                                                 | Loại tin nhắn (thường, hệ thống, nhật ký cuộc gọi)                            |
| `CallKind`            | `AUDIO`, `VIDEO`                                                                             | Loại cuộc gọi thoại/video 1–1                                                 |
| `CallEndReason`       | `COMPLETED`, `MISSED`, `REJECTED`, `CANCELLED`, `BUSY`, `FAILED`                             | Lý do kết thúc cuộc gọi 1–1                                                   |

---

## 4. Danh sách migration và ràng buộc chỉ có trong migration

### 4.1. Toàn bộ 30 migration trên schema `public`

| #  | Migration                                             | Nội dung chính                                                                                                          |
| -- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| 1  | `20261022000000_init_schema`                          | Khởi tạo 29 bảng nền tảng, 17 enum, `uq_account_email_ci`, `chk_account_auth_credentials`                               |
| 2  | `20261025044238_db_review_fixes`                      | Trigger chống vòng tổ tiên, chống tự duyệt, chuyển trạng thái đóng góp; `chk_attachment_single_parent`; FK `RESTRICT` trên `MemberProfile.branchId`; bổ sung index hiệu năng |
| 3  | `20261209073000_join_branch_and_auth_security`        | Thêm `JoinRequest.targetBranchId` + FK/index; thêm bảng `RevokedToken`, `LoginRateLimit`                                |
| 4  | `20261214000000_join_request_backfill_unique_and_clan`| Thêm `JoinRequest.targetClanId`, backfill `targetBranchId`/`targetClanId`, partial unique index `JoinRequest_one_pending_per_requester`, index phân trang |
| 5  | `20261215000000_invitation_pending_unique_and_indexes`| Partial unique index `Invitation_one_pending_per_target_profile` và 2 composite index truy vấn danh sách lời mời        |
| 6  | `20261216160000_add_account_display_name`             | Thêm cột tùy chọn `Account.displayName`                                                                                 |
| 7  | `20261216170000_account_gender_birthdate`             | Thêm cột tự khai `Account.gender`, `Account.birthDate`                                                                  |
| 8  | `20261220130000_feed_post_index_and_categories`       | Chuẩn hóa chuyên mục bài viết cũ sang `KY_NIEM_GIA_DINH`; thêm index `Post_clanId_status_pinned_createdAt_id_idx`       |
| 9  | `20261220133000_feed_comment_index`                   | Thêm index `Comment_postId_status_createdAt_id_idx` phục vụ phân trang bình luận                                        |
| 10 | `20261220150000_add_media_assets`                     | Thêm enum `MediaKind`, `MediaStatus`; bảng `MediaAsset`; cột `Account.avatarMediaId`, `MemberProfile.portraitMediaId`, `Attachment.mediaAssetId` |
| 11 | `20261220153000_profile_personal_info_and_privacy_7_fields` | Mở rộng thông tin cá nhân trên `MemberProfile` và 7 phạm vi riêng tư trên `PrivacySetting`                        |
| 12 | `20261220220000_event_unique_source_profile`          | Kiểm tra trùng `(clanId, sourceProfileId)` và thêm unique index `Event_clanId_sourceProfileId_key` cho lịch giỗ         |
| 13 | `20261221000000_integrity_constraints`                | Pre-check trùng vai trò hiệu lực; `uq_role_clan_head_active`, `uq_role_branch_head_active`; trigger chuyển trạng thái `JoinRequest`/`ProfileUpdateRequest`; trigger chỉ-thêm `AuditLog`/`ApprovalDecision` |
| 14 | `20261222100000_feed_post_media_album_and_embed`      | Album ảnh/video trên bài viết (`Attachment.sortOrder`, `caption`), `Post.embedType`/`embedPayload`, `Attachment_mediaAssetId_post_unique` |
| 15 | `20261222100100_feed_nested_comments_and_comment_reactions` | Bình luận nhiều cấp (`parentCommentId`, `depth`), bảng `CommentReaction` và các composite index bình luận          |
| 16 | `20261223090000_notification_outbox`                  | Thêm `dedupeKey` (unique), `attempts`, `nextAttemptAt`, `failedAt`, `lastError` trên `Notification`; cập nhật partial index `Notification_email_pending_idx` theo `("nextAttemptAt", "createdAt") WHERE channel = 'EMAIL' AND "sentAt" IS NULL AND "failedAt" IS NULL` |
| 17 | `20261225090000_clan_root_and_join_relation` | `Clan.rootProfileId`; enum `JoinRelationKind`; `relationKind`, `relativeName`, `relativeProfileId` trên `JoinRequest` |
| 18 | `20261225100000_fund_and_campaign` | Mã, mục đích, `version` cho `Fund`; mục tiêu, đối tượng, `closedAt`, `version` cho `Campaign`; `adjustmentOfId`, `beneficiaryName` cho `FundTransaction`; các ràng buộc sổ quỹ ở mục 4.2 |
| 19 | `20261225110000_contribution_and_voucher_media` | `MediaKind.DOCUMENT`; `ContributionRequest.transferContent`, `honorConsent`; `FinancialVoucher.mediaAssetId` (FK `RESTRICT`; duy nhất trong các biên lai đóng góp, và trong từng giao dịch quỹ) |
| 20 | `20261225120000_support_tickets` | Enum `SupportTicketCategory`, `SupportTicketStatus`; bảng `SupportTicket`, `SupportTicketEntry` (UC-39) |
| 21 | `20261226090000_account_session_version` | Thêm `Account.sessionVersion` (mặc định 0) để vô hiệu các phiên cũ khi đổi/đặt lại mật khẩu |
| 22 | `20261227100000_add_missing_fk_indexes` | Bổ sung 19 FK index còn thiếu (đã đồng bộ kèm drift index và `MemberProfile.branch` `onDelete: Restrict` vào `schema.prisma`) |
| 23 | `20261227150000_add_post_share_target_index` | Partial expression index `Post_clanId_share_targetPostId_published_idx` trên `Post("clanId", ("embedPayload"->>'targetPostId'))` cho bài chia sẻ `PUBLISHED` (PR 3B) |
| 24 | `20261227160000_media_storage_purge` | Thêm `MediaAsset.storagePurgedAt` để xóa lại tệp còn sót trên kho lưu trữ; index `(status, createdAt)` và `(status, storagePurgedAt, updatedAt)` |
| 25 | `20261227170000_audit_log_scope` | `AuditLog.clanIds`, `branchIds` và trigger tính phạm vi, kèm tính lại cho các dòng đã có; index tra cứu `AuditLog` (UC-40); index `Notification` cho kênh thời gian thực |
| 26 | `20261229190000_add_post_system_event_unique_idx` | Partial unique expression index `Post_clanId_system_embed_eventId_key` trên `Post("clanId", "embedType", ("embedPayload"->>'eventId'))` cho bài hệ thống `EVENT`/`MEMORIAL` (B3-17 Phần 1) |
| 27 | `20261229193000_add_post_system_campaign_unique_idx` | Partial unique expression index `Post_clanId_system_embed_campaignId_key` trên `Post("clanId", "embedType", ("embedPayload"->>'campaignId'))` cho thẻ đợt huy động hệ thống `FUNDRAISING` (B3-17 Phần 2) |
| 28 | `20261229200000_add_post_tags` | Enum `PostTagStatus` (`PENDING`, `APPROVED`, `REMOVED`), bảng `PostTag` (`postId`, `postMediaId`, `taggedProfileId`, `taggedById`, `removedById`, `status`, `respondedAt`, `removedAt`), 5 FK index và 2 partial unique index chống trùng thẻ hiệu lực (B3-18) |
| 29 | `20261230090000_relationship_end_reason` | Thêm enum `RelationshipEndReason`, cột `Relationship.endReason`, `Relationship.endDate` và 3 ràng buộc CHECK cho trạng thái ly hôn ([ADR-0014](./adr/0014-divorce-status.md)) |
| 30 | `20261230150000_add_messaging` | Thêm 5 enum và 6 bảng nhắn tin & nhật ký cuộc gọi (`Conversation`, `ConversationMember`, `Message`, `MessageAttachment`, `MessageReaction`, `UserBlock`) theo ADR-0015 |

### 4.2. Ràng buộc, partial index và trigger chỉ có trong migration

Ngoài `@unique` / `@@unique` / `@@index` khai báo trong `schema.prisma`, các migration tạo thêm các đối tượng sau:

| Đối tượng                                                                                                    | Bảng                                  | Tác dụng                                                                                  | Migration                                              |
| ------------------------------------------------------------------------------------------------------------ | ------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `uq_account_email_ci`                                                                                        | `Account`                             | Email duy nhất không phân biệt hoa thường (`WHERE email IS NOT NULL`)                     | `20261022000000_init_schema`                           |
| `chk_account_auth_credentials`                                                                               | `Account`                             | `LOCAL` bắt buộc `passwordHash`; `GOOGLE` bắt buộc `googleSub`, không có mật khẩu         | `20261022000000_init_schema`                           |
| `trg_contribution_status_transition`                                                                         | `ContributionRequest`                 | Chỉ cho phép `PENDING → APPROVED/REJECTED`                                                | `20261025044238_db_review_fixes`                       |
| `trg_relationship_no_cycle`                                                                                  | `Relationship`                        | Hai hồ sơ cùng dòng họ; chặn vòng tổ tiên (dùng `pg_advisory_xact_lock` theo `clanId`)    | `20261025044238_db_review_fixes`                       |
| `trg_approval_no_self`                                                                                       | `ApprovalDecision`                    | Người tạo yêu cầu không được tự duyệt (BR-12)                                             | `20261025044238_db_review_fixes`                       |
| `chk_attachment_single_parent`                                                                               | `Attachment`                          | Tệp thuộc đúng 1 trong 3: `postId`, `contributionRequestId`, `fundTransactionId`          | `20261025044238_db_review_fixes`                       |
| `Notification_unread_idx`, `Event_clanId_solarDate_active_idx`, `Post_feed_idx`                                | nhiều bảng                            | Partial index tối ưu truy vấn (các index B-tree thường đã đồng bộ vào `schema.prisma` từ PR 2B) | `20261025044238_db_review_fixes`                       |
| `Notification_email_pending_idx`                                                                             | `Notification`                        | Partial index hàng đợi email outbox trên `("nextAttemptAt", "createdAt") WHERE channel = 'EMAIL' AND "sentAt" IS NULL AND "failedAt" IS NULL` | `20261223090000_notification_outbox`                   |
| `JoinRequest_one_pending_per_requester`                                                                      | `JoinRequest`                         | Mỗi tài khoản tối đa 1 yêu cầu gia nhập `PENDING` (`WHERE status = 'PENDING'`)            | `20261214000000_join_request_backfill_unique_and_clan` |
| `Invitation_one_pending_per_target_profile`                                                                  | `Invitation`                          | Mỗi hồ sơ đích tối đa 1 lời mời `PENDING` (`WHERE status = 'PENDING' AND targetProfileId IS NOT NULL`); 2 composite index giảm dần đã đồng bộ vào `schema.prisma` từ PR 2B | `20261215000000_invitation_pending_unique_and_indexes` |
| `uq_role_clan_head_active`                                                                                   | `RoleAssignment`                      | Tối đa 1 `CLAN_HEAD` hiệu lực (`validTo IS NULL`) / dòng họ                               | `20261221000000_integrity_constraints`                 |
| `uq_role_branch_head_active`                                                                                 | `RoleAssignment`                      | Tối đa 1 `BRANCH_HEAD` hiệu lực (`validTo IS NULL`) / chi                                 | `20261221000000_integrity_constraints`                 |
| `trg_join_request_status_transition`, `trg_profile_update_request_status_transition`                         | `JoinRequest`, `ProfileUpdateRequest` | Chỉ cho phép `PENDING → APPROVED/REJECTED/CANCELLED`                                      | `20261221000000_integrity_constraints`                 |
| `trg_audit_log_append_only`, `trg_approval_decision_append_only`                                             | `AuditLog`, `ApprovalDecision`        | Chặn mọi `UPDATE`/`DELETE` theo dòng (chỉ-thêm)                                           | `20261221000000_integrity_constraints`                 |
| `trg_fund_transaction_append_only`, `chk_fund_transaction_amount_positive` | `FundTransaction` | Chặn sửa/xóa giao dịch đã ghi sổ; số tiền phải dương | `20261225100000_fund_and_campaign` |
| `chk_fund_scope_branch` | `Fund` | Quỹ `CLAN` không có chi, quỹ `BRANCH` phải có chi | `20261225100000_fund_and_campaign` |
| `chk_campaign_target_positive`, `chk_campaign_dates` | `Campaign` | Mục tiêu dương; kết thúc sau bắt đầu | `20261225100000_fund_and_campaign` |
| `chk_contribution_amount_positive` | `ContributionRequest` | Số tiền phải dương | `20261225110000_contribution_and_voucher_media` |
| `trg_support_ticket_entry_append_only` | `SupportTicketEntry` | Chặn sửa/xóa diễn biến phiếu hỗ trợ | `20261225120000_support_tickets` |
| `Post_clanId_share_targetPostId_published_idx` | `Post` | Partial expression index trên `("clanId", ("embedPayload"->>'targetPostId')) WHERE status = 'PUBLISHED' AND "embedType" = 'SHARE' AND "embedPayload"->>'targetPostId' IS NOT NULL` tối ưu đếm lượt chia sẻ bài viết | `20261227150000_add_post_share_target_index` |
| `Post_clanId_system_embed_eventId_key` | `Post` | Partial unique expression index trên `("clanId", "embedType", ("embedPayload"->>'eventId')) WHERE "embedType" IN ('EVENT', 'MEMORIAL') AND ("embedPayload"->>'systemGenerated') = 'true' AND ("embedPayload"->>'eventId') IS NOT NULL` đảm bảo mỗi nguồn sự kiện/lịch giỗ chỉ có 1 bài hệ thống | `20261229190000_add_post_system_event_unique_idx` |
| `Post_clanId_system_embed_campaignId_key` | `Post` | Partial unique expression index trên `("clanId", "embedType", ("embedPayload"->>'campaignId')) WHERE "embedType" = 'FUNDRAISING' AND ("embedPayload"->>'systemGenerated') = 'true' AND ("embedPayload"->>'campaignId') IS NOT NULL` đảm bảo mỗi đợt huy động chỉ có 1 thẻ hệ thống | `20261229193000_add_post_system_campaign_unique_idx` |
| `trg_audit_log_set_scope` | `AuditLog` | Tính `clanIds`, `branchIds` lúc ghi (hàm `fn_audit_log_scope`), ghi đè giá trị tự gán | `20261227170000_audit_log_scope` |
| `PostTag_post_profile_active_key`, `PostTag_media_profile_active_key` | `PostTag` | Partial unique index chống trùng thẻ đang hiệu lực (`status <> 'REMOVED'`) trên cùng bài viết (`postMediaId IS NULL`) hoặc cùng ảnh (`postMediaId IS NOT NULL`), vẫn cho phép tác giả gắn lại nếu đã gỡ nhầm | `20261229200000_add_post_tags` |
| `chk_relationship_end_reason_spouse` | `Relationship` | Chỉ quan hệ `SPOUSE` mới có `endReason` (`"endReason" IS NULL OR "type" = 'SPOUSE'`) | `20261230090000_relationship_end_reason` |
| `chk_relationship_end_date_reason` | `Relationship` | Chỉ có `endDate` khi đã có `endReason` (`"endDate" IS NULL OR "endReason" IS NOT NULL`) | `20261230090000_relationship_end_reason` |
| `chk_relationship_end_date_order` | `Relationship` | Ngày kết thúc hôn nhân không được trước ngày kết hôn (`"endDate" IS NULL OR "startDate" IS NULL OR "endDate" >= "startDate"`) | `20261230090000_relationship_end_reason` |

**Phạm vi xem nhật ký (UC-40):** `clanIds`, `branchIds` được chốt tại lúc ghi. Nơi ghi nhật ký không cần truyền, nhưng phải ghi **sau** khi đã lưu dữ liệu liên quan trong cùng transaction. Thêm `entityType` mới thì phải có `clanId`/`branchId` trong `before`/`after`, hoặc thêm một nhánh vào `fn_audit_log_scope` bằng migration mới; nếu không, Trưởng họ và Trưởng chi sẽ không thấy dòng đó.

**Lối thoát chỉ-thêm cho seed/test:** trong một transaction gọi `SELECT set_config('app.allow_append_only_purge', 'on', true)` (hoặc dùng helper `withAppendOnlyPurge` trong `apps/api/src/prisma/testing/append-only-purge.ts`) rồi mới xóa. Tham số `is_local = true` bảo đảm lối thoát tự động tắt khi kết thúc transaction. **Cấm dùng trong code nghiệp vụ.**

**Khi chuyển Trưởng họ/Trưởng chi:** phải đặt `validTo` cho vai trò cũ **trước** khi tạo vai trò mới trong cùng transaction (như `BranchService` đang làm), nếu không sẽ vi phạm partial unique index.

---

## 5. Quy tắc nghiệp vụ được bảo vệ ở tầng DB

Mã BR/FR theo sheet `P2_05_DacTaYeuCau` của biểu mẫu OOAD.

| Quy tắc                                                                    | Cơ chế                                                                                                     |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| BR-05 — Một hồ sơ liên kết tối đa một tài khoản                            | `MemberProfile.accountId @unique`, `AccountProfileLink.profileId @unique`, `@@unique([accountId, clanId])` |
| BR-08 — Mỗi yêu cầu đóng góp chỉ sinh 1 giao dịch thu                      | `FundTransaction.contributionRequestId @unique` + `trg_contribution_status_transition`                     |
| BR-12 — Người tạo không tự duyệt                                           | `trg_approval_no_self`                                                                                     |
| FR-04/FR-05 — Không gửi trùng yêu cầu gia nhập đang chờ                    | `JoinRequest_one_pending_per_requester` (+ kiểm tra ở `JoinService`)                                       |
| FR-07/FR-08 — Không gửi trùng lời mời đang chờ cho cùng một hồ sơ          | `Invitation_one_pending_per_target_profile` (+ khóa hàng ở `InvitationsService`)                           |
| FR-10/FR-12 — Một Trưởng họ / một Trưởng chi hiệu lực                      | `uq_role_clan_head_active`, `uq_role_branch_head_active`                                                   |
| FR-17 — Không tạo vòng tổ tiên, quan hệ cùng dòng họ                       | `trg_relationship_no_cycle`                                                                                |
| FR-46 / NFR-10 — Nhật ký và quyết định không bị sửa/xóa                    | `trg_audit_log_append_only`, `trg_approval_decision_append_only`                                           |
| FR-52 / NFR-07 — Hủy và duyệt loại trừ nhau, không quay lại trạng thái chờ | trigger chuyển trạng thái + cập nhật có điều kiện `status = PENDING` ở service                             |

Các quy tắc **chưa** có ở DB (thực hiện ở tầng service khi làm use case tương ứng):

- BR-06 — Khóa tài khoản và kết thúc vai trò khi hồ sơ được xác nhận qua đời (đã thực hiện ở service UC-14 `ProfileUpdateRequestService`/`ProfileService`).
- BR-09 — Số dư quỹ tính từ giao dịch bằng `getFundTotals` (`apps/api/src/funds/fund-ledger.ts`), không có view `v_so_du_quy` ở schema `public`.
- FR-53 — Kiểm tra quyền xem trường riêng tư.

---

## 6. Khác biệt so với Báo cáo CSDL v1.2 (schema `gia_pha`)

| Nội dung                                                                   | Báo cáo CSDL v1.2                             | Prisma (chuẩn)                                                                                                      |
| -------------------------------------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Khóa chính / tên                                                           | BIGINT, snake_case tiếng Việt                 | UUID, tên tiếng Anh                                                                                                 |
| Số bảng / enum                                                             | 29 bảng, 28 enum                              | 36 model, 25 enum (thêm `MediaAsset`, `RevokedToken`, `LoginRateLimit`, `PostTag`...; không có bảng riêng cho từng trường riêng tư) |
| `dong_ho.trang_thai`, `ho_so_goc_id`                                       | có                                            | không có (dòng họ tồn tại = đã khởi tạo)                                                                            |
| Ảnh đại diện / ảnh chân dung                                               | cột đường dẫn trực tiếp                       | tách sang bảng `MediaAsset` (`Account.avatarMediaId`, `MemberProfile.portraitMediaId`, `Attachment.mediaAssetId`)   |
| Thông tin tự khai trên `Account`                                           | không có                                      | thêm `displayName`, `gender`, `birthDate` phục vụ đăng ký & đối chiếu khi duyệt gia nhập                            |
| `ho_so_thanh_vien.ma_thanh_vien`, SĐT, địa chỉ, quê quán, nơi an táng      | có                                            | chưa có                                                                                                             |
| Khóa lạc quan                                                              | cột `version`                                 | so khớp `updatedAt`                                                                                                 |
| Vai trò                                                                    | có `THANH_VIEN`                               | không có `MEMBER`; thành viên = có hồ sơ liên kết                                                                   |
| Quan hệ                                                                    | `CHA_CON`, `ME_CON`, `VO_CHONG`               | `PARENT_CHILD`, `SPOUSE`                                                                                            |
| Riêng tư                                                                   | 7 trường, mỗi trường 1 dòng                   | 2 cột `phoneScope`, `addressScope`                                                                                  |
| Trạng thái yêu cầu                                                         | có `CHO_BO_SUNG`                              | không có (trao đổi bổ sung lưu qua `RequestMessage`)                                                                |
| Quyết định duyệt                                                           | enum `DUYET/TU_CHOI`, chỉ gia nhập & cập nhật | `approved: Boolean`, thêm yêu cầu đóng góp                                                                          |
| View                                                                       | `v_so_du_quy`, `v_tuong_tac_bai_viet`         | không có                                                                                                            |
| Trigger qua đời                                                            | `trg_ho_so_qua_doi`                           | xử lý ở tầng service UC-14 (khóa tài khoản + thu hồi vai trò trong transaction)                                     |

---

## 7. Cài đặt và chạy

```bash
# Áp dụng migration (CI và môi trường dev)
pnpm --filter api exec prisma migrate deploy

# Nạp dữ liệu mẫu (xóa dữ liệu cũ rồi nạp lại)
pnpm db:seed
```

Dữ liệu mẫu (`apps/api/prisma/seed.ts`): dòng họ `CLAN-NGUYEN-DG`, 2 chi ("Chi Trưởng" có Trưởng chi, "Chi Thứ" chưa có), 4 tài khoản mật khẩu `Dev@123456`:

| SĐT          | Email                 | Vai trò               |
| ------------ | --------------------- | --------------------- |
| `0901000001` | truongho@giapha.vn    | `CLAN_HEAD`           |
| `0901000002` | truongchi@giapha.vn   | `BRANCH_HEAD`         |
| `0901000003` | thanhvien@giapha.vn   | Thành viên (có hồ sơ) |
| `0901000004` | kythuatvien@giapha.vn | `TECH_SUPPORT`        |

### Tham khảo: schema `gia_pha`

Chỉ dùng để đối chiếu thiết kế cũ trong DBeaver/pgAdmin, không phục vụ ứng dụng:

```bash
docker compose --env-file .env.docker exec -T db psql -U giapha -d giapha < docs/archive/khoi_tao_database.sql
docker compose --env-file .env.docker exec -T db psql -U giapha -d giapha < docs/archive/seed_dev.sql
```
