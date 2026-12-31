# Đặc tả kỹ thuật & Kế hoạch triển khai: Nhắn tin và Gọi điện 1–1

- **Trạng thái:** Đã triển khai (GĐ1 M1A–M1C & GĐ2 M2A–M2C) — sẵn sàng kiểm thử end-to-end trên môi trường deploy
- **Nhánh làm việc:** Tách 2 PR — API + migration + docs trên `feat/messaging-and-calling-api` (PR #139 → `develop`); Web + nginx + E2E trên `feat/messaging-and-calling` (PR #138 → `ui/8-hoan-thien`)
- **Liên quan:** [ADR-0015](adr/0015-messaging-and-webrtc-calling.md), [ADR-0006 (SSE Notifications)](adr/0006-realtime-notifications.md), [notifications.md](notifications.md), [media-storage.md](media-storage.md)

---

## 1. Tổng quan & Phạm vi

Tài liệu mô tả kiến trúc, lược đồ dữ liệu, hợp đồng REST API, sự kiện Socket.IO, vòng đời cuộc gọi WebRTC 1–1, bố cục giao diện Men Lam và kế hoạch triển khai theo từng cột mốc cho tính năng **Nhắn tin & Gọi điện** của ứng dụng **Gia Phả Số**.

### Nguyên tắc thiết kế
- **Phù hợp đồ án (0 đồng hoàn toàn) nhưng kiến trúc chuẩn thực tế:** Chạy trọn vẹn trên Docker local với PostgreSQL + MinIO + STUN miễn phí, **không** bắt buộc dịch vụ trả phí hay Redis; mở sẵn hook cấu hình qua biến môi trường (`REDIS_URL`, `TURN_URLS`, `TURN_SECRET`) để nâng cấp lên môi trường production đa tiến trình mà không phải viết lại code.
- **Tái sử dụng tối đa hạ tầng sẵn có:** JWT (`JwtService` + `sessionVersion` + `AccountStatus.ACTIVE`), phân quyền theo `clanId`/`branchId`, lưu trữ ảnh, video và tệp tài liệu qua `MediaAsset` (S3/MinIO/R2), hệ thống token & component giao diện Men Lam.
- **Tách làm 2 giai đoạn độc lập:**
  - **Giai đoạn 1 (Nhắn tin):** Chat 1–1 (`DIRECT`), nhóm tự động (`CLAN` toàn họ, `BRANCH` từng chi), nhóm tự tạo (`GROUP`), văn bản, ảnh/video/tệp tài liệu (`MediaAsset`: `JPEG`/`PNG`/`WebP`, `MP4`/`WebM`, `PDF`/`DOCX`/`XLSX`/`PPTX`/`TXT`/`ZIP`), trả lời trích dẫn, thu hồi/kiểm duyệt, cảm xúc (reaction), đã xem/đang gõ/trực tuyến, tìm kiếm tin nhắn, chặn 1–1 (`UserBlock`).
  - **Giai đoạn 2 (Gọi điện 1–1):** Gọi thoại và video 1–1 qua WebRTC P2P, signaling chạy trực tiếp trên namespace Socket.IO `/chat`, đổ chuông + nhận/từ chối + tự hủy sau 45 giây + chặn trùng cuộc gọi (`BUSY`) + tự ghi nhật ký cuộc gọi (`CALL_LOG`) vào dòng thời gian chat.

### Ngoài phạm vi (Out of scope)
- Gọi nhóm nhiều người (3+ người cần SFU như LiveKit).
- Tin nhắn thoại (voice note), ghim tin nhắn.
- Khung chat popup nổi mini kiểu Messenger trên trang Bảng tin/Cây gia phả (sẽ có trang `/messages` chuyên biệt).
- Mã hóa đầu cuối (E2EE) cho tin nhắn.
- Gửi push notification Web Push khi đóng hẳn tab trình duyệt.

---

## 2. Kiến trúc tổng thể

```mermaid
flowchart LR
  subgraph Web["apps/web (React 19 + Men Lam)"]
    UI["Trang /messages & CallOverlay"]
    RESTClient["HTTP Client (Bearer JWT)"]
    WSClient["Socket.IO Client (/chat)"]
    RTC["WebRTC RTCPeerConnection"]
  end

  subgraph API["apps/api (NestJS 11 Modular Monolith)"]
    Auth["AuthModule (JWT + sessionVersion)"]
    Msg["MessagingModule (REST + ChatGateway)"]
    Call["CallingModule (Signaling + CallRegistry)"]
    Media["MediaModule (MediaAsset presign)"]
  end

  subgraph Infra["Hạ tầng"]
    DB[("PostgreSQL (Prisma)")]
    S3[("MinIO / S3 / R2")]
    Redis[("Redis Adapter (Tùy chọn: REDIS_URL)")]
    ICE["STUN miễn phí / TURN (Tùy chọn: TURN_*)"]
  end

  UI --> RESTClient --> Msg
  UI --> RESTClient --> Call
  UI --> RESTClient --> Media
  UI --> WSClient <--> Msg
  WSClient <--> Call
  Msg --> Auth
  Call --> Auth
  Msg --> DB
  Msg --> Media --> S3
  Call --> Msg
  Msg -. "Khi có REDIS_URL" .-> Redis
  RTC <--> ICE
  RTC <-. "Media P2P (Audio/Video)" .-> RTC
```

### Biến môi trường mới (tất cả đều tùy chọn khi chạy local)

| Biến | Mặc định | Mục đích |
|---|---|---|
| `REDIS_URL` | *(rỗng)* | Khi khai báo, bật `@socket.io/redis-adapter` để scale nhiều instance API. |
| `CHAT_TYPING_TTL_MS` | `5000` | Thời gian tự tắt trạng thái "đang gõ" phía client/server nếu không có tín hiệu mới. |
| `CALL_RING_TIMEOUT_MS` | `45000` | Thời gian chờ bắt máy tối đa trước khi server tự hủy và ghi `MISSED`. |
| `STUN_URLS` | `stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302` | Danh sách STUN server mặc định (miễn phí). |
| `TURN_URLS` | *(rỗng)* | Danh sách TURN server (vd `turn:turn.example.com:3478,turns:...`). |
| `TURN_USERNAME` | *(rỗng)* | Tài khoản TURN tĩnh (nếu không dùng secret HMAC). |
| `TURN_SECRET` | *(rỗng)* | Secret để sinh credential tạm theo chuẩn coturn/RFC (TTL 1 giờ) tại backend. |

---

## 3. Quy tắc nghiệp vụ & Phân quyền

### 3.1. Điều kiện tham gia hệ thống nhắn tin & gọi điện
Một tài khoản `Account` được phép truy cập `/api/messages/*`, `/api/calls/*` và kết nối namespace `/chat` khi thỏa đồng thời:
1. `account.status === ACTIVE` và token còn khớp `account.sessionVersion`.
2. Đã liên kết với một hồ sơ phả hệ trong dòng họ (`profile != null`, `profile.clanId != null`).
3. Hồ sơ chưa bị gỡ khỏi cây (`profile.status !== REMOVED`).
4. **Không phải Kỹ thuật viên thuần:** Tài khoản chỉ có vai trò `TECH_SUPPORT` và không gắn hồ sơ dòng họ bị từ chối `403`. (Tài khoản vừa là thành viên vừa là KTV vẫn dùng chat bình thường như thành viên.)
5. **Cô lập theo dòng họ:** Mọi truy vấn hội thoại, tin nhắn, tìm kiếm thành viên và cuộc gọi đều lọc cứng theo `viewer.clanId`.

### 3.2. Các loại hội thoại & đồng bộ tự động

| Loại | Quyền tạo | Thành viên | Quyền quản trị |
|---|---|---|---|
| `DIRECT` (1–1) | Bất kỳ thành viên hợp lệ nào nhắn cho người khác cùng `clanId` | Đúng 2 người (`directKey` duy nhất = `min(a,b):max(a,b)`) | Không có admin; mỗi bên tự thu hồi tin của mình và có thể Chặn (`UserBlock`). |
| `CLAN` (Toàn họ) | Tự động tạo 1 phòng / `Clan` (`clanId` duy nhất khi `type = CLAN`) | Tự đồng bộ mọi thành viên `ALIVE`/`DECEASED` có tài khoản `ACTIVE` trong họ | `CLAN_HEAD` đương nhiệm có vai trò `ADMIN`: xóa/ẩn tin vi phạm & bật/tắt `onlyAdminsCanPost`. |
| `BRANCH` (Theo chi) | Tự động tạo 1 phòng / `Branch` (`branchId` duy nhất khi `type = BRANCH`) | Tự đồng bộ mọi thành viên có tài khoản `ACTIVE` thuộc chi đó | `CLAN_HEAD` và `BRANCH_HEAD` của chi đó có vai trò `ADMIN`: xóa/ẩn tin vi phạm & bật/tắt `onlyAdminsCanPost`. |
| `GROUP` (Nhóm tự tạo) | Thành viên hợp lệ (tối thiểu 2 người khác hoặc tạo cùng ít nhất 1 thành viên) | Do `OWNER`/`ADMIN` thêm hoặc thành viên tự rời | Người tạo là `OWNER` (đổi tên, thêm/xóa thành viên, phong/hạ `ADMIN`, chuyển `OWNER`, bật `onlyAdminsCanPost`, giải tán nhóm). |

### 3.3. Điểm móc đồng bộ phòng tự động (`ConversationSyncService`)
Cập nhật thành viên phòng `CLAN` và `BRANCH` idempotent (an toàn khi gọi lặp) tại các sự kiện sau:
- **Khởi tạo dòng họ / tạo chi mới:** Đảm bảo tồn tại phòng `CLAN` / `BRANCH`.
- **Duyệt gia nhập (`JoinRequest` APPROVED) / chấp nhận lời mời:** Thêm tài khoản vào phòng `CLAN` và phòng `BRANCH` tương ứng (nếu có `branchId`).
- **Chuyển chi cho hồ sơ (`EDIT_PROFILE` đổi `branchId`):** Rời phòng `BRANCH` cũ (`leftAt = now()`), vào phòng `BRANCH` mới (`leftAt = null`).
- **Gỡ hồ sơ (`REMOVE_PROFILE`) / khóa tài khoản (`LOCKED`):** Đánh dấu `leftAt = now()` ở phòng tự động (giữ lịch sử đọc cũ không truy cập được khi tài khoản bị khóa / gỡ).
- **Chuyển giao vai trò (`CLAN_HEAD` / `BRANCH_HEAD`):** Cập nhật vai trò `ADMIN`/`MEMBER` trong `ConversationMember` của phòng `CLAN`/`BRANCH` tương ứng (hoặc kiểm tra vai trò động kết hợp với `RoleAssignment` còn hiệu lực).

### 3.4. Quyền xóa/thu hồi tin nhắn & Chế độ chỉ quản trị viên nhắn
- **Tự thu hồi (`RECALLED`):** Người gửi có thể thu hồi tin nhắn chữ/media của mình (đánh dấu `recalledAt`, xóa nội dung hiển thị thành `"Tin nhắn đã được thu hồi"`). Không áp dụng với `CALL_LOG`/`SYSTEM`.
- **Kiểm duyệt (`MODERATED`):** `ADMIN` của phòng `CLAN`/`BRANCH` (hoặc `OWNER`/`ADMIN` phòng `GROUP`) có quyền ẩn/xóa tin vi phạm của thành viên khác (`deletedByModAt`, `deletedByAccountId`), hiển thị `"Tin nhắn đã bị quản trị viên gỡ"`.
- **`onlyAdminsCanPost = true`:** Chỉ `OWNER`/`ADMIN` được gửi tin mới trong phòng đó; thành viên thường nhận lỗi `403` và khung soạn tin trên UI hiển thị thông báo chỉ quản trị viên mới gửi được tin.

### 3.5. Quy tắc Chặn (`UserBlock`) 1–1
- Khi `A` chặn `B`:
  - Trong hội thoại `DIRECT` giữa `A` và `B`, cả 2 vẫn xem được lịch sử cũ nhưng **không ai được gửi tin mới** (`403`, mã lỗi `CHAT_BLOCKED`).
  - **Không ai có thể khởi tạo cuộc gọi 1–1** tới người kia (`call:error` mã `CALL_BLOCKED`).
  - Với giao diện phía `B`, thông báo lỗi giữ trung lập (`"Không thể gửi tin nhắn hoặc gọi cho người dùng này"`). Phía `A` thấy rõ nút **"Bỏ chặn"**.
  - `UserBlock` **không** chặn việc đọc/nhắn chung trong nhóm `CLAN`, `BRANCH`, hoặc `GROUP`.

### 3.6. Bảo vệ Media, Tệp đính kèm & Tương thích `PrivacySetting`
- Chỉ chấp nhận `mediaAssetIds` có `status = READY`, `clanId = viewer.clanId`, `uploaderId = viewer.id`, và `kind IN (IMAGE, VIDEO, DOCUMENT)`. Tối đa **10 tệp/tin nhắn**.
- Mở rộng `MediaModule` thêm `purpose = 'CHAT_ATTACHMENT'` (giữ nguyên `VOUCHER` chỉ chấp nhận `IMAGE` + `application/pdf` ≤ 10 MB):
  - **Ảnh (`IMAGE`):** `image/jpeg`, `image/png`, `image/webp` — tối đa **5 MB**/tệp, ≤ 40 triệu pixel (tạo thumbnail WebP qua `sharp`).
  - **Video (`VIDEO`):** `video/mp4`, `video/webm` — tối đa **100 MB**/tệp.
  - **Tệp tài liệu (`DOCUMENT`, dùng với `CHAT_ATTACHMENT`):** `application/pdf` (`.pdf`), `application/vnd.openxmlformats-officedocument.wordprocessingml.document` (`.docx`), `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` (`.xlsx`), `application/vnd.openxmlformats-officedocument.presentationml.presentation` (`.pptx`), `text/plain` (`.txt`), `application/zip` (`.zip`) — tối đa **25 MB**/tệp. Cấm tuyệt đối tệp thực thi/script (`.exe`, `.bat`, `.sh`, `.html`, `.svg`, `.js`).
- **Kiểm tra an toàn khi `complete` & tải xuống:**
  - Xác minh chữ ký magic bytes phía backend (`%PDF-` cho PDF; chữ ký ZIP `PK\x03\x04` / `PK\x05\x06` cho DOCX/XLSX/PPTX/ZIP; UTF-8 hợp lệ không chứa NUL byte cho TXT) và làm sạch tên tệp (`sanitizeFileName`).
  - Presigned URL trả về cho `DOCUMENT` gắn `Content-Disposition: attachment` để trình duyệt tải về thay vì mở/thực thi trực tiếp.
- **Phân quyền đọc `MediaAsset`:** Mở rộng `MediaService` cho phép thành viên hiện tại (`leftAt = null`) của cuộc hội thoại có gắn `MessageAttachment` hoặc `Conversation.avatarMediaId` lấy presigned URL đọc tệp.
- Khi đọc hội thoại `DIRECT` hoặc hiển thị thành viên: chỉ trả `id`, `fullName`, `avatarUrl`/`portraitUrl`, `generation`, `branchName`, `isOnline` — **không** lộ `Account.phone`, `Account.email` hay địa chỉ cá nhân bị ẩn bởi `PrivacySetting`.

---

## 4. Thiết kế CSDL (Prisma Schema)

Bổ sung vào `apps/api/prisma/schema.prisma` (cùng 1 migration duy nhất cho GĐ1, dùng chung `CALL_LOG` cho GĐ2 để tránh phải migrate lặp).

### 4.1. Enums mới

```prisma
enum ConversationType {
  DIRECT
  CLAN
  BRANCH
  GROUP
}

enum ConversationMemberRole {
  OWNER
  ADMIN
  MEMBER
}

enum MessageType {
  TEXT
  SYSTEM
  CALL_LOG
}

enum CallKind {
  AUDIO
  VIDEO
}

enum CallEndReason {
  COMPLETED
  MISSED
  REJECTED
  CANCELLED
  BUSY
  FAILED
}
```

### 4.2. Models mới

```prisma
model Conversation {
  id                String           @id @default(uuid())
  clanId            String
  type              ConversationType
  /// Khóa duy nhất cho phòng 1-1: "<clanId>:<minAccountId>:<maxAccountId>"
  directKey         String?          @unique
  /// Khóa duy nhất cho phòng toàn họ (bằng clanId khi type = CLAN)
  clanRoomKey       String?          @unique
  /// Khóa duy nhất cho phòng chi (bằng branchId khi type = BRANCH)
  branchId          String?          @unique
  name              String?
  avatarMediaId     String?          @unique
  createdById       String?
  onlyAdminsCanPost Boolean          @default(false)
  lastMessageId     String?
  lastMessageAt     DateTime?
  createdAt         DateTime         @default(now())
  updatedAt         DateTime         @updatedAt
  archivedAt        DateTime?

  clan        Clan                 @relation(fields: [clanId], references: [id], onDelete: Cascade)
  branch      Branch?              @relation(fields: [branchId], references: [id], onDelete: SetNull)
  avatarMedia MediaAsset?          @relation("ConversationAvatar", fields: [avatarMediaId], references: [id], onDelete: SetNull)
  createdBy   Account?             @relation("ConversationCreator", fields: [createdById], references: [id], onDelete: SetNull)
  members     ConversationMember[]
  messages    Message[]

  @@index([clanId, lastMessageAt(sort: Desc)])
  @@index([clanId, type])
}

model ConversationMember {
  id             String                 @id @default(uuid())
  conversationId String
  accountId      String
  role           ConversationMemberRole @default(MEMBER)
  /// Con trỏ đã đọc để tính unreadCount và hiển thị avatar "Đã xem"
  lastReadAt     DateTime?
  lastReadMsgId  String?
  mutedUntil     DateTime?
  joinedAt       DateTime               @default(now())
  leftAt         DateTime?

  conversation Conversation @relation(fields: [conversationId], references: [id], onDelete: Cascade)
  account      Account      @relation(fields: [accountId], references: [id], onDelete: Cascade)

  @@unique([conversationId, accountId])
  @@index([accountId, leftAt])
  @@index([conversationId, leftAt])
}

model Message {
  id                 String      @id @default(uuid())
  conversationId     String
  senderId           String?
  type               MessageType @default(TEXT)
  /// Khóa chống trùng khi client gửi lại lúc mạng chập chờn
  clientMessageId    String?
  content            String?
  replyToId          String?
  /// Metadata có cấu trúc cho type = CALL_LOG: { callId, kind, status, durationSec, callerId, calleeId }
  callMeta           Json?
  recalledAt         DateTime?
  deletedByModAt     DateTime?
  deletedByAccountId String?
  createdAt          DateTime    @default(now())
  updatedAt          DateTime    @updatedAt

  conversation Conversation        @relation(fields: [conversationId], references: [id], onDelete: Cascade)
  sender       Account?            @relation("MessageSender", fields: [senderId], references: [id], onDelete: SetNull)
  deletedBy    Account?            @relation("MessageModerator", fields: [deletedByAccountId], references: [id], onDelete: SetNull)
  replyTo      Message?            @relation("MessageReply", fields: [replyToId], references: [id], onDelete: SetNull)
  replies      Message[]           @relation("MessageReply")
  attachments  MessageAttachment[]
  reactions    MessageReaction[]

  @@unique([conversationId, senderId, clientMessageId])
  @@index([conversationId, createdAt(sort: Desc), id(sort: Desc)])
}

model MessageAttachment {
  id           String   @id @default(uuid())
  messageId    String
  mediaAssetId String
  sortOrder    Int      @default(0)
  createdAt    DateTime @default(now())

  message    Message    @relation(fields: [messageId], references: [id], onDelete: Cascade)
  mediaAsset MediaAsset @relation(fields: [mediaAssetId], references: [id], onDelete: Restrict)

  @@unique([messageId, mediaAssetId])
  @@index([mediaAssetId])
}

model MessageReaction {
  id        String   @id @default(uuid())
  messageId String
  accountId String
  /// Tập cố định: 👍 ❤️ 😂 😮 😢 🙏 (validate ở DTO)
  emoji     String
  createdAt DateTime @default(now())

  message Message @relation(fields: [messageId], references: [id], onDelete: Cascade)
  account Account @relation(fields: [accountId], references: [id], onDelete: Cascade)

  @@unique([messageId, accountId, emoji])
  @@index([messageId])
}

model UserBlock {
  id        String   @id @default(uuid())
  clanId    String
  blockerId String
  blockedId String
  createdAt DateTime @default(now())

  clan    Clan    @relation(fields: [clanId], references: [id], onDelete: Cascade)
  blocker Account @relation("UserBlocksSent", fields: [blockerId], references: [id], onDelete: Cascade)
  blocked Account @relation("UserBlocksReceived", fields: [blockedId], references: [id], onDelete: Cascade)

  @@unique([blockerId, blockedId])
  @@index([blockedId])
  @@index([clanId])
}
```

### 4.3. Quan hệ bổ sung vào các model hiện có
- **`Clan`:** thêm `conversations Conversation[]`, `userBlocks UserBlock[]`.
- **`Branch`:** thêm `conversation Conversation?`.
- **`MediaAsset`:** thêm `conversationAvatar Conversation? @relation("ConversationAvatar")`, `messageAttachments MessageAttachment[]`.
- **`Account`:** thêm `createdConversations`, `conversationMemberships`, `sentMessages`, `moderatedMessages`, `messageReactions`, `blocksSent`, `blocksReceived`.

---

## 5. Hợp đồng REST API

Tất cả endpoint yêu cầu `Authorization: Bearer <token>` và guard kiểm tra thành viên hợp lệ (`ChatMemberGuard`). Phân trang dùng **cursor base64** (`{ createdAt, id }`) ổn định, sắp xếp mới nhất trước cho danh sách hội thoại và tin nhắn.

### 5.1. Hội thoại (`/api/messages/conversations`)

| Method & Path | Mô tả | Request / Query | Response chính |
|---|---|---|---|
| `GET /api/messages/conversations` | Danh sách hội thoại của tôi + `unreadCount` từng phòng + tổng `totalUnreadCount` | `?cursor=&limit=20&type=` | `{ items: ConversationSummary[], nextCursor, totalUnreadCount }` |
| `GET /api/messages/unread-count` | Lấy nhanh tổng số hội thoại / tin chưa đọc cho badge `TopBar` / `MobileBar` | — | `{ unreadConversations, unreadMessages }` |
| `POST /api/messages/conversations/direct` | Mở hoặc tạo phòng 1–1 (`DIRECT`) với 1 thành viên cùng họ | `{ targetAccountId }` | `ConversationDetail` (idempotent theo `directKey`) |
| `POST /api/messages/conversations/group` | Tạo nhóm tự chọn (`GROUP`) | `{ name, memberAccountIds: string[] }` | `201 ConversationDetail` |
| `GET /api/messages/conversations/:id` | Chi tiết hội thoại, danh sách thành viên, quyền hiện tại, trạng thái block | — | `ConversationDetail` |
| `PATCH /api/messages/conversations/:id` | Cập nhật tên / ảnh / `onlyAdminsCanPost` | `{ name?, avatarMediaId?, onlyAdminsCanPost? }` | `ConversationDetail` |
| `POST /api/messages/conversations/:id/members` | Thêm thành viên vào nhóm `GROUP` | `{ accountIds: string[] }` | `ConversationDetail` |
| `PATCH /api/messages/conversations/:id/members/:accountId` | Đổi vai trò `ADMIN`/`MEMBER` hoặc chuyển `OWNER` (`GROUP`) | `{ role }` | `{ ok: true }` |
| `DELETE /api/messages/conversations/:id/members/:accountId` | Rời nhóm (`accountId = me`) hoặc mời ra khỏi nhóm `GROUP` | — | `{ ok: true }` |
| `DELETE /api/messages/conversations/:id` | Giải tán nhóm `GROUP` (`OWNER` — soft archive `archivedAt`) | — | `{ ok: true }` |
| `POST /api/messages/conversations/:id/read` | Đánh dấu đã đọc tới tin nhắn mới nhất / chỉ định | `{ lastReadMessageId? }` | `{ lastReadAt, unreadCount: 0, totalUnreadCount }` |
| `PATCH /api/messages/conversations/:id/mute` | Tắt/bật thông báo hội thoại | `{ mutedUntil: string \| null }` | `{ mutedUntil }` |

### 5.2. Tin nhắn & Tìm kiếm (`/api/messages/...`)

| Method & Path | Mô tả | Request / Query | Response chính |
|---|---|---|---|
| `GET /api/messages/conversations/:id/messages` | Tải lịch sử tin nhắn (cursor) | `?cursor=&limit=30&aroundMessageId=` | `{ items: MessageView[], nextCursor, prevCursor? }` |
| `POST /api/messages/conversations/:id/messages` | Gửi tin nhắn mới (cũng dùng làm fallback khi WS mất kết nối) | `{ content?, replyToId?, mediaAssetIds?, clientMessageId? }` | `201 MessageView` (broadcast `message:new` qua Socket.IO) |
| `DELETE /api/messages/:messageId` | Thu hồi tin của mình hoặc quản trị viên gỡ tin vi phạm | — | `MessageView` (broadcast `message:recalled`) |
| `PUT /api/messages/:messageId/reactions` | Bật/tắt cảm xúc trên 1 tin nhắn | `{ emoji }` | `{ messageId, reactions }` (broadcast `message:reaction`) |
| `GET /api/messages/search` | Tìm kiếm tin nhắn trong các hội thoại tôi đang tham gia | `?q=&conversationId=&cursor=&limit=20` | `{ items: MessageSearchHit[], nextCursor }` |
| `GET /api/messages/members` | Tìm thành viên cùng họ để nhắn 1–1 / tạo nhóm | `?q=&limit=20` | `{ items: ChatMemberView[] }` |

> Ghi chú tìm kiếm: loại trừ tin đã thu hồi (`recalledAt != null`) và tin bị quản trị viên gỡ (`deletedByModAt != null`), chỉ tìm trong phạm vi `ConversationMember` có `leftAt = null`. Giai đoạn đầu dùng `ILIKE` + index `pg_trgm` (nếu có) hoặc PostgreSQL full-text `simple`.

### 5.3. Chặn 1–1 (`/api/messages/blocks`)

| Method & Path | Mô tả | Response |
|---|---|---|
| `GET /api/messages/blocks` | Danh sách tài khoản tôi đang chặn | `{ items: BlockedUserView[] }` |
| `POST /api/messages/blocks/:accountId` | Chặn 1–1 (ngăn nhắn DM & gọi điện 1–1) | `{ blocked: true }` |
| `DELETE /api/messages/blocks/:accountId` | Bỏ chặn | `{ blocked: false }` |

### 5.4. Cấu hình gọi điện (`/api/calls`)

| Method & Path | Mô tả | Response |
|---|---|---|
| `GET /api/calls/ice-servers` | Trả cấu hình `iceServers` cho `RTCPeerConnection` (STUN mặc định; tự ký HMAC TURN TTL 1h nếu có `TURN_SECRET`) | `{ iceServers: RTCIceServer[], ringTimeoutMs: number }` |

### 5.5. Mã lỗi chuẩn (Domain Error Codes)
Trả JSON chuẩn dự án kèm `code` để Frontend dịch sang tiếng Việt/Anh qua `translateServerMessage`:
- `CHAT_NOT_MEMBER` (`403`) — Không thuộc hội thoại.
- `CHAT_ADMIN_ONLY` (`403`) — Phòng đang bật chế độ chỉ quản trị viên nhắn.
- `CHAT_BLOCKED` (`403`) — Không thể gửi tin nhắn do trạng thái chặn 1–1.
- `CHAT_FORBIDDEN_ROLE` (`403`) — Kỹ thuật viên thuần hoặc không đủ quyền quản trị.
- `CHAT_EMPTY_MESSAGE` (`400`) — Tin nhắn không có nội dung lẫn tệp đính kèm.
- `CHAT_MEDIA_INVALID` (`400`) — Tệp đính kèm không hợp lệ / chưa `READY` / khác dòng họ.

---

## 6. Hợp đồng Realtime Socket.IO (Namespace `/chat`)

### 6.1. Xác thực & Room Layout
- **Handshake:** Client kết nối `io('/chat', { auth: { token: accessToken } })`. Server verify JWT qua `JwtService`, tra DB xác minh `Account.status === ACTIVE`, `sessionVersion` khớp, và tài khoản có hồ sơ hợp lệ (không phải KTV thuần). Sai → ngắt kết nối ngay với lỗi `UNAUTHORIZED`.
- **Token hết hạn:** Trước khi access token hết hạn (~15 phút), client gọi refresh rồi cập nhật token và kết nối lại (hoặc phát sự kiện `auth:refresh`).
- **Rooms:**
  - `user:<accountId>` — Kênh cá nhân để nhận thông báo hội thoại mới, cập nhật badge chưa đọc, và **signaling cuộc gọi 1–1** (hỗ trợ nhiều tab/thiết bị cùng tài khoản).
  - `conv:<conversationId>` — Tự động join cho tất cả hội thoại hiện có của user khi connect; khi user được thêm vào nhóm/phòng mới, server chủ động join socket trong `user:<accountId>` vào phòng đó.
- **Scale đa instance:** Khi `REDIS_URL` được khai báo, `ChatIoAdapter` gắn `@socket.io/redis-adapter`; ngược lại chạy adapter bộ nhớ mặc định (0 dependency chạy nền).

### 6.2. Sự kiện Nhắn tin (GĐ1)

| Chiều | Event | Payload | Ghi chú |
|---|---|---|---|
| C → S | `message:send` | `{ conversationId, content?, replyToId?, mediaAssetIds?, clientMessageId }` | Trả ACK `{ ok: true, message }` hoặc `{ ok: false, code, message }`; server ghi DB rồi phát `message:new` vào `conv:<id>`. |
| S → C | `message:new` | `{ message: MessageView, conversation: ConversationPreview }` | Phát cho `conv:<id>` và cập nhật danh sách/badge. |
| S → C | `message:recalled` | `{ conversationId, messageId, kind: 'RECALLED' \| 'MODERATED', recalledAt?, deletedByModAt? }` | Phát sau khi gọi `DELETE /api/messages/:messageId`. |
| S → C | `message:reaction` | `{ conversationId, messageId, reactions }` | Phát sau khi toggle cảm xúc. |
| C → S | `conversation:read` | `{ conversationId, lastReadMessageId? }` | Lưu `lastReadAt`, phát `conversation:read` vào `conv:<id>` và cập nhật badge riêng ở `user:<me>`. |
| S → C | `conversation:read` | `{ conversationId, accountId, lastReadAt, lastReadMsgId }` | Hiển thị trạng thái "Đã xem". |
| C → S | `typing:start` / `typing:stop` | `{ conversationId }` | Không lưu DB; rate-limit phía server (tối đa 1 lần / 2s), tự hết hạn phía client sau `5s`. |
| S → C | `typing:update` | `{ conversationId, accountId, displayName, isTyping }` | Không gửi ngược lại cho chính người gõ. |
| S → C | `presence:update` | `{ accountId, isOnline, lastSeenAt? }` | Quản lý theo tập `socketIds` của từng user trong `clanId` (mở 2 tab, đóng 1 tab vẫn `online`). |

### 6.3. Sự kiện Gọi điện 1–1 (GĐ2)

| Chiều | Event | Payload | Ghi chú |
|---|---|---|---|
| C → S | `call:invite` | `{ conversationId, calleeId, kind: 'AUDIO' \| 'VIDEO' }` | Server kiểm tra quyền DM, `UserBlock`, trạng thái bận (`BUSY`), tạo `callId`, đặt timer 45s. |
| S → C | `call:incoming` | `{ callId, conversationId, kind, caller: ChatMemberView, expiresAt }` | Phát tới mọi tab của `calleeId` (`user:<calleeId>`). |
| S → C | `call:ringing` | `{ callId, calleeOnline }` | Phản hồi cho `caller` kèm ACK `callId`. |
| C → S | `call:accept` | `{ callId }` | Gắn `calleeSocketId`, hủy timer 45s, báo các tab khác của callee đóng chuông (`call:handled`). |
| S → C | `call:accepted` | `{ callId, byAccountId }` | Báo caller bắt đầu tạo WebRTC SDP `offer`. |
| C → S | `call:reject` | `{ callId }` | Kết thúc cuộc gọi (`REJECTED`), ghi `CALL_LOG`. |
| C → S | `call:cancel` | `{ callId }` | Caller tắt máy khi đang đổ chuông (`CANCELLED`), ghi `CALL_LOG`. |
| C → S | `call:offer` / `call:answer` | `{ callId, sdp }` | Chuyển tiếp SDP giữa đúng cặp `callerSocketId` ↔ `calleeSocketId`. |
| C → S | `call:ice-candidate` | `{ callId, candidate }` | Chuyển tiếp ICE candidate giữa đúng cặp socket. |
| C → S | `call:end` | `{ callId }` | Kết thúc cuộc gọi (`COMPLETED`), tính `durationSec`, ghi `CALL_LOG`. |
| S → C | `call:ended` | `{ callId, reason: CallEndReason, durationSec }` | Báo cả 2 phía dọn `RTCPeerConnection` và track mic/cam. |
| S → C | `call:busy` | `{ callId, conversationId }` | Phát khi 1 trong 2 đang ở cuộc gọi khác; ghi `CALL_LOG` (`BUSY`). |
| S → C | `call:error` | `{ code, message, callId? }` | Ví dụ `CALL_BLOCKED`, `CALL_FORBIDDEN`, `CALL_NOT_FOUND`. |

### 6.4. Vòng đời cuộc gọi 1–1

```mermaid
stateDiagram-v2
  [*] --> IDLE
  IDLE --> RINGING: call:invite (hợp lệ, không chặn, không bận)
  IDLE --> ENDED: bận (BUSY) hoặc bị chặn (CALL_BLOCKED)
  RINGING --> CONNECTING: call:accept (hủy timer 45s)
  RINGING --> ENDED: call:reject (REJECTED) / call:cancel (CANCELLED) / timeout 45s (MISSED)
  CONNECTING --> ACTIVE: WebRTC ICE connected (bắt đầu tính giờ)
  CONNECTING --> ENDED: Lỗi kết nối / mất socket (FAILED)
  ACTIVE --> ENDED: call:end / mất socket > 10s (COMPLETED)
  ENDED --> [*]: Ghi CALL_LOG vào Conversation & giải phóng registry
```

**Xử lý đa tab & mất kết nối:**
- Nếu `callee` mở 2 tab: cả 2 đều đổ chuông; tab nào nhấn **Nhận** trước thì khóa `calleeSocketId` cho tab đó, server gửi `call:handled` để tab kia tự tắt chuông.
- Khi 1 trong 2 tab đang gọi bị `disconnect`: chờ grace period ngắn (10 giây) nếu mất mạng thoáng qua; quá hạn thì kết thúc cuộc gọi và ghi `CALL_LOG`.

---

## 7. Thiết kế Giao diện Men Lam (`apps/web`)

### 7.1. Điểm vào & Điều hướng
- **Route mới:** `/messages` và `/messages/:conversationId` (bảo vệ bởi guard thành viên hợp lệ, chặn KTV thuần và tài khoản chưa có `profileId`).
- **Badge riêng trên `TopBar` / `MobileBar`:** Icon `MessageCircle` kèm badge số hội thoại chưa đọc (độc lập với `NotificationBell`).
- **Nút hành động nhanh trên Hồ sơ:** Trên `ProfilePage` và `ProfileDetailDrawer`, nếu thành viên khác có tài khoản `ACTIVE` trong cùng dòng họ, hiển thị nút **Nhắn tin** (mở/tạo `DIRECT` rồi chuyển sang `/messages/:id`) và nút **Gọi** (mở DM và kích hoạt `call:invite`).

### 7.2. Bố cục trang `/messages`
- **Desktop (≥ 960px):** Bố cục 2 cột trong vùng nội dung chính (không lồng thẻ dư thừa):
  - **Cột trái (320–360px):** Tiêu đề, nút **Tin nhắn mới** (mở dialog tìm người hoặc tạo nhóm), ô tìm kiếm hội thoại/tin nhắn, filter chips (*Tất cả / Chưa đọc / Nhóm*), danh sách hội thoại (`CLAN`, `BRANCH` có nhãn nhận diện gọn, avatar, chấm online, preview tin cuối, thời gian `tabular-nums`, badge chưa đọc).
  - **Cột phải (`minmax(0, 1fr)`):** Header hội thoại (tên, trạng thái online/số thành viên, nút **Gọi thoại**, **Gọi video**, **Tìm trong chat**, **Thông tin/Cài đặt nhóm**), vùng tin nhắn cuộn ngược tải thêm (group theo ngày, bóng tin người gửi dùng `--brand-fill` / người nhận `--bg-subtle`, trích dẫn reply, ảnh/video grid mở `PhotoViewer`, thẻ tệp tài liệu gồm icon loại tệp, tên tệp đã sanitize, dung lượng `tabular-nums` và nút Tải xuống, reaction pills, chip `CALL_LOG`, nhãn "Đã xem" và "Đang gõ..."), khung soạn tin ở đáy (nút chọn ảnh, video và tệp tài liệu, preview reply, `textarea` Enter gửi / Shift+Enter xuống dòng, nút gửi ≥44px).
- **Mobile (< 960px):** Tách 2 màn hình riêng (`/messages` chỉ hiện danh sách; `/messages/:id` chỉ hiện khung chat kèm nút quay lại, ẩn `MobileBar` khi đang mở khung chat để nhường chỗ cho bàn phím và thanh nhập tin).

### 7.3. `CallOverlay` (GĐ2)
- Giao diện cuộc gọi phủ toàn màn hình (hoặc modal trung tâm trên desktop) trên nền `--bg-chrome`:
  - **Đổ chuông đến:** Avatar lớn, tên, loại cuộc gọi (Thoại / Video), 2 nút tròn ≥56px **Từ chối** (`--danger-fill`) và **Nhận** (`--success-fill`).
  - **Đang gọi / Đang kết nối / Trong cuộc gọi:** Video remote toàn khung (nếu video), PiP video local góc phải, bộ đếm thời gian `tabular-nums`, nút bật/tắt mic, bật/tắt cam, và nút kết thúc cuộc gọi đỏ.
  - Dùng `useFocusTrap`, hỗ trợ phím tắt `Escape` (từ chối/thu gọn khi hợp lý), và `aria-live="polite"` thông báo chuyển trạng thái.

### 7.4. Tiêu chuẩn chất lượng Men Lam (áp dụng ngay khi code)
- 100% màu từ `tokens.css` (tách rõ `--brand-primary` vs `--brand-fill`), không hard-code hex/`rgba`.
- Hỗ trợ đầy đủ cả **Light / Dark mode** và **`font-size-large`**.
- `font-variant-numeric: tabular-nums` cho giờ gửi tin, số tin chưa đọc, đồng hồ cuộc gọi.
- Tất cả nút/chip đạt **touch target ≥44×44px** trên thiết bị cảm ứng (`@media (pointer: coarse)` hoặc `::after`).
- `:hover` bọc trong `@media (hover: hover) and (pointer: fine)`; `:active` nhẹ (`scale(0.97)`); animation dùng `transform`/`opacity` với `var(--ease-out)` và tôn trọng `prefers-reduced-motion`.
- Mọi chuỗi giao diện đi qua `useT()` + cập nhật song ngữ trong `apps/web/src/lib/i18n/en.ts`.
- Thông báo tin nhắn mới khi đang ở ngoài phòng chat: hiển thị **toast nhẹ** (tối đa 1 toast gọn, không làm rác `NotificationBell`) + âm báo tùy chọn (tắt nếu người dùng tắt tiếng hội thoại).

---

## 8. Kế hoạch triển khai theo cột mốc (6 Milestones)

### Giai đoạn 1 — Nhắn tin

| Cột mốc | Trạng thái | Nội dung công việc | File / Module chính | Tiêu chí hoàn thành & Xác minh |
|---|---|---|---|---|
| **M1A — CSDL & REST API** | **Hoàn thành** (PR #139) | Thêm enums/models Prisma + migration; mở rộng `MediaModule` (`purpose = 'CHAT_ATTACHMENT'`, whitelist MIME `PDF`/`DOCX`/`XLSX`/`PPTX`/`TXT`/`ZIP` ≤ 25 MB, kiểm tra magic bytes, `Content-Disposition: attachment`, quyền đọc cho thành viên hội thoại); tạo `MessagingModule` (`ConversationService`, `ConversationSyncService`, `MessageService`, `BlockService`, `ChatMemberGuard`); gắn hook đồng bộ phòng `CLAN`/`BRANCH` vào `JoinModule`, `GenealogyModule`, `InvitationsModule`; viết Jest tests. | `apps/api/prisma/schema.prisma`, `apps/api/prisma/migrations/*_add_messaging/`, `apps/api/src/media/*`, `apps/api/src/messaging/*`, `apps/api/src/app.module.ts` | `prisma migrate dev` sạch; `pnpm --filter api typecheck` + `jest` pass toàn bộ case phân quyền, cô lập `clanId`, block, `onlyAdminsCanPost`, `clientMessageId` idempotency, đồng bộ chi/họ, kiểm tra upload & magic bytes cho `CHAT_ATTACHMENT`. |
| **M1B — Realtime Socket.IO** | **Hoàn thành** (PR #139) | Cài `@nestjs/websockets`, `@nestjs/platform-socket.io`, `socket.io` (+ tùy chọn `@socket.io/redis-adapter` khi có `REDIS_URL`); tạo `ChatGateway`, `PresenceService`, `ChatIoAdapter`; xác thực JWT + `sessionVersion`; phát sự kiện `message:new`, `recalled`, `reaction`, `read`, `typing`, `presence`. | `apps/api/package.json`, `apps/api/src/messaging/chat.gateway.ts`, `presence.service.ts`, `chat-io.adapter.ts`, `chat.gateway.spec.ts` | Jest gateway integration test pass: chặn token lỗi/KTV thuần, join đúng room, đa tab presence, broadcast tin nhắn & thu hồi & typing. |
| **M1C — Giao diện Men Lam `/messages`** | **Hoàn thành** (PR #138) | Cài `socket.io-client`; tạo `messaging-api.ts`, `useChatSocket`, `MessagesProvider` (badge toàn cục); dựng `MessagesPage`, `ConversationList`, `ChatPanel` (kèm thẻ tải tệp tài liệu), `MessageComposer` (chọn ảnh, video và tệp tài liệu), `NewConversationDialog`, `GroupInfoDrawer`, `MessageSearchPanel`; gắn badge `TopBar`/`MobileBar` & nút trên `ProfilePage`/`ProfileDetailDrawer`; cập nhật `en.ts`. | `apps/web/package.json`, `apps/web/src/lib/messaging-api.ts`, `apps/web/src/components/messaging/*`, `apps/web/src/pages/MessagesPage.tsx`, `TopBar.tsx`, `MobileBar.tsx`, `navigation.ts`, `ProfilePage.tsx`, `ProfileDetailDrawer.tsx`, `i18n/en.ts` | `pnpm --filter web typecheck`, `vitest run`, `vite build` xanh; đầy đủ light/dark, mobile split view, empty/loading/error states, A11y bàn phím. |

### Giai đoạn 2 — Gọi thoại & Video 1–1

| Cột mốc | Trạng thái | Nội dung công việc | File / Module chính | Tiêu chí hoàn thành & Xác minh |
|---|---|---|---|---|
| **M2A — Backend `CallingModule`** | **Hoàn thành** (PR #139) | Tạo `CallingModule` với `CallRegistryService` (quản lý cuộc gọi active in-memory, timeout 45s, `BUSY`, đa tab `call:handled`, grace period disconnect 10s), `CallController` (`GET /api/calls/ice-servers` với STUN mặc định + ký HMAC TURN nếu có `TURN_SECRET`), gắn handlers `call:*` vào `ChatGateway` và ghi `CALL_LOG` qua `MessageService`. | `apps/api/src/calling/*`, `apps/api/src/messaging/chat.gateway.ts`, `apps/api/src/app.module.ts`, `calling.spec.ts` | Jest test pass đủ luồng: `invite → accept → offer/answer/ice → end` (`COMPLETED`), `reject`, `cancel`, `timeout 45s` (`MISSED`), `BUSY`, `CALL_BLOCKED`, tạo đúng `CALL_LOG`. |
| **M2B — Frontend WebRTC & `CallOverlay`** | **Hoàn thành** (PR #138) | Tạo `useWebRtcCall` (quản lý `RTCPeerConnection`, `getUserMedia`, queue ICE candidate trước khi có remote SDP, mic/cam toggle, dọn track sạch khi kết thúc) và `CallOverlay` (Men Lam, focus trap, đồng hồ `tabular-nums`, trạng thái lỗi quyền mic/cam dễ hiểu); hiển thị bubble `CALL_LOG` trong `ChatPanel`; cập nhật `en.ts`. | `apps/web/src/lib/calls-api.ts`, `apps/web/src/components/calling/*`, `apps/web/src/components/messaging/ChatPanel.tsx`, `i18n/en.ts` | `typecheck`, `vitest run` (mock `RTCPeerConnection`/`MediaDevices`), `vite build` xanh. |
| **M2C — Hardening & E2E** | **Hoàn thành** (PR #138 & #139) | Bổ sung Playwright E2E (2–3 browser context nhắn tin 1–1/nhóm realtime, thu hồi, chặn, và signaling gọi thoại/từ chối/bận/nhật ký); kiểm tra lại `render.yaml`/`.env.example` và đồng bộ `docs/`. | `apps/web/e2e/messaging.spec.ts`, `apps/web/playwright.config.ts`, `.env.example`, `docs/messaging-and-calling.md` | Mock-mode CI bỏ qua gọn; chạy live với `E2E_LIVE_URL=http://localhost:5173 pnpm --filter web test:e2e e2e/messaging.spec.ts` pass trên stack Docker/local. |

### Checklist kiểm thử E2E & cấu hình sau merge

- **Chạy Playwright E2E live (khi stack API + Web + PostgreSQL đang chạy):**
  ```bash
  E2E_LIVE_URL=http://localhost:5173 pnpm --filter web test:e2e e2e/messaging.spec.ts
  ```
- **Vercel (Web):** Thêm biến môi trường `VITE_WS_URL` trỏ về URL Render API (ví dụ `https://socialmedia-familytree-app.onrender.com`) rồi redeploy.
- **Render (API):** Tự chạy `prisma migrate deploy` qua `DATABASE_URL` khi deploy bản mới; kiểm tra `/api/health/live` và `/api/health/ready`.
- **TURN (tùy chọn):** Khi cần gọi thoại/video xuyên mạng 4G/NAT khắt khe, khai báo thêm `TURN_URLS` và `TURN_SECRET` (hoặc `TURN_USERNAME`) trên Render. *(Lưu ý: `call.controller.ts` đang dùng HMAC-SHA256 để pass CodeQL; nếu kết nối coturn thật cần đổi lại chuẩn HMAC-SHA1 theo đặc tả coturn.)*

---

## 9. Rủi ro kỹ thuật & Biện pháp kiểm soát

| Rủi ro | Biện pháp |
|---|---|
| `ICE candidate` tới trước khi `setRemoteDescription` xong | Queue ICE candidate phía client, flush ngay sau khi áp dụng remote SDP. |
| Gửi đúp tin nhắn khi mạng lag / retry | Ràng buộc unique `[conversationId, senderId, clientMessageId]` + trả lại tin cũ nếu đã tồn tại. |
| Đổ chuông treo mãi khi caller tắt tab | Server giữ timer 45s + grace period disconnect 10s; cả 2 đều đảm bảo giải phóng `CallRegistry` và ghi `CALL_LOG`. |
| Gọi điện qua 4G/NAT khác mạng | Chạy local dùng STUN miễn phí (cùng LAN/máy); khi deploy thật chỉ cần điền `TURN_URLS` + `TURN_SECRET` trong env. |
| Rò rỉ file media giữa các dòng họ hoặc người không ở trong nhóm | Reuse `MediaAsset` kiểm tra `clanId`, `status = READY`, `uploaderId` khi gửi và chỉ cấp presigned URL cho thành viên hiện tại của hội thoại. |
| Tệp giả mạo đuôi / mã độc trong chat | Whitelist MIME + kiểm tra magic bytes khi `complete` + sanitize tên tệp + trả `Content-Disposition: attachment` khi tải. |
| Chặn gọi/nhắn không đồng nhất | Kiểm tra `UserBlock` tập trung tại 1 helper dùng chung giữa `MessageService` và `CallRegistryService`. |
