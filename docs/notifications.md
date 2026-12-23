# Hệ thống Thông báo & Email Outbox (UC-27 / FR-48)

Tài liệu mô tả thiết kế module `notifications` (`apps/api/src/notifications/`), hợp đồng API phục vụ Frontend (**F1-13**), cơ chế hàng đợi gửi email outbox và hướng dẫn tích hợp cho các module nghiệp vụ khác.

---

## 1. Bảng loại thông báo (`NOTIFICATION_TYPES`)

Mọi thông báo được lưu nguyên tử trong cùng transaction nghiệp vụ với bảng dữ liệu đích và `AuditLog` (NFR-07). Nội dung (`content`) chỉ chứa mã yêu cầu rút gọn (`#XXXXXXXX`), loại và trạng thái — **tuyệt đối không** đưa SĐT, email, địa chỉ hay lý do từ chối vào `content` hoặc `lastError`.

| `type` | Khi nào phát sinh | Người nhận | `refType` | Gửi Email |
|---|---|---|---|---|
| `JOIN_REQUEST_CREATED` | Gửi yêu cầu gia nhập (UC-04) | Người duyệt đúng phạm vi (Trưởng chi còn hiệu lực; nếu chi trống / không gắn chi / Trưởng chi hết hạn thì Trưởng họ) | `JOIN_REQUEST` | Không |
| `JOIN_REQUEST_APPROVED` | Phê duyệt yêu cầu gia nhập (UC-05) | Người gửi yêu cầu | `JOIN_REQUEST` | Có |
| `JOIN_REQUEST_REJECTED` | Từ chối yêu cầu gia nhập (UC-05) | Người gửi yêu cầu | `JOIN_REQUEST` | Có |
| `INVITATION_RECEIVED` | Tạo lời mời gia nhập (UC-06) | Người được mời | `INVITATION` | Có |
| `INVITATION_ACCEPTED` | Người được mời chấp nhận lời mời (UC-06) | Người gửi lời mời | `INVITATION` | Không |
| `INVITATION_DECLINED` | Người được mời từ chối lời mời (UC-06) | Người gửi lời mời | `INVITATION` | Không |
| `PROFILE_REQUEST_CREATED` | Tạo yêu cầu cập nhật phả hệ, gồm ghi nhận qua đời `MARK_DECEASED` (UC-12, UC-14) | Người duyệt theo `routing.branchId` (loại trừ người tạo) | `PROFILE_UPDATE_REQUEST` | Không |
| `PROFILE_REQUEST_ESCALATED` | Chuyển cấp yêu cầu phả hệ lên Trưởng họ (UC-13) | Trưởng họ còn hiệu lực (loại trừ **người tạo yêu cầu** theo BR-12) | `PROFILE_UPDATE_REQUEST` | Không |
| `PROFILE_REQUEST_APPROVED` | Phê duyệt yêu cầu cập nhật phả hệ (UC-13, UC-14) | Người tạo yêu cầu | `PROFILE_UPDATE_REQUEST` | Không |
| `PROFILE_REQUEST_REJECTED` | Từ chối yêu cầu cập nhật phả hệ (UC-13, UC-14) | Người tạo yêu cầu | `PROFILE_UPDATE_REQUEST` | Không |

> **Lưu ý:** Hủy yêu cầu gia nhập, hủy lời mời gia nhập và hủy yêu cầu cập nhật phả hệ **không** tạo thông báo. Nhắc sự kiện / lịch giỗ (UC-25, UC-26) chưa tích hợp trong đợt này (chờ PR #47).

---

## 2. Hợp đồng REST API cho Frontend (F1-13)

Tất cả endpoint nằm dưới tiền tố `/api/notifications`, yêu cầu `Authorization: Bearer <token>` (`JwtAuthGuard`). **Tài khoản chưa gia nhập dòng họ (`profileId = null`) vẫn gọi được** để nhận kết quả duyệt gia nhập và lời mời.

Mọi truy vấn đều lọc cứng theo `accountId = user.id` và `channel = IN_APP`. Không bao giờ trả ra `dedupeKey`, `lastError`, `attempts`, `nextAttemptAt`, `failedAt`, `sentAt`.

### 2.1. Lấy danh sách thông báo
`GET /api/notifications?unread=true&cursor=<uuid>&limit=20`

- **Query params:**
  - `unread` *(tùy chọn, boolean)*: `true` chỉ lấy thông báo chưa đọc; `false` hoặc bỏ trống lấy toàn bộ thông báo `IN_APP`. Parse nghiêm ngặt chuỗi `"true"` / `"false"` (giá trị khác trả `400`).
  - `cursor` *(tùy chọn, UUID)*: ID của bản ghi cuối cùng trang trước. Nếu `cursor` không tồn tại, thuộc tài khoản khác hoặc là dòng `EMAIL` → trả **`400 Bad Request`**.
  - `limit` *(tùy chọn, 1–100, mặc định 20)*.
- **Sắp xếp:** `createdAt DESC, id DESC` (phân trang keyset ổn định ngay cả khi nhiều thông báo trùng `createdAt`).
- **Response `200 OK` (`PaginatedResult<NotificationItemDto>`):**
```json
{
  "items": [
    {
      "id": "40be3e41-4758-473e-84a8-665ccabeb24f",
      "type": "JOIN_REQUEST_APPROVED",
      "content": "Yêu cầu gia nhập (#40BE3E41) của bạn đã được phê duyệt.",
      "refType": "JOIN_REQUEST",
      "refId": "40be3e41-4758-473e-84a8-665ccabeb24f",
      "read": false,
      "createdAt": "2026-12-23T09:00:00.000Z"
    }
  ],
  "nextCursor": "40be3e41-4758-473e-84a8-665ccabeb24f"
}
```

### 2.2. Đếm thông báo chưa đọc
`GET /api/notifications/unread-count`

- **Response `200 OK`:**
```json
{ "count": 3 }
```

### 2.3. Đánh dấu một thông báo là đã đọc (idempotent)
`PATCH /api/notifications/:id/read`

- **Response `200 OK`:** Trả lại `NotificationItemDto` với `read: true`. Gọi lại trên thông báo đã đọc vẫn trả `200 OK`.
- **Lỗi:**
  - `400 Bad Request`: `:id` không đúng định dạng UUID.
  - `404 Not Found`: không tồn tại, thuộc tài khoản khác, hoặc là dòng `channel = EMAIL`.

### 2.4. Đánh dấu tất cả là đã đọc
`POST /api/notifications/read-all`

- **Response `200 OK`:**
```json
{ "updated": 5 }
```

---

## 3. Cơ chế Email Outbox (`EmailOutboxService` & `MailTransport`)

- Bảng `Notification` dùng chung cho cả `IN_APP` và `EMAIL` (quy ước: cột `sentAt` chỉ có nghĩa với dòng `EMAIL`).
- Partial index `Notification_email_pending_idx` trên `("nextAttemptAt", "createdAt") WHERE channel = 'EMAIL' AND "sentAt" IS NULL AND "failedAt" IS NULL` giúp worker quét nhanh hàng đợi đang chờ.
- **Vòng đời worker:** dùng `setInterval` + `.unref()` + cờ `isRunning` chống chạy chồng lượt; tự động tắt khi `NODE_ENV=test` hoặc `EMAIL_OUTBOX_INTERVAL_SECONDS=0`.
- **Quy trình `processBatch(now)`:**
  - Dùng đồng hồ đơn điệu neo tại mốc đầu `now` (`thời điểm thực tế = now + thời gian đơn điệu đã trôi`) để `sentAt`, `failedAt`, hạn giữ và lịch backoff phản ánh đúng thời điểm xử lý từng dòng. Mọi tham số thời gian trong SQL thô đều ép chuẩn UTC (`(${date.toISOString()}::timestamptz AT TIME ZONE 'UTC')`) để không bị lệch múi giờ phiên PostgreSQL.
  1. Thu hồi các dòng quá hạn giữ ở lần thử cuối (`attempts >= 5`, `sentAt IS NULL`, `failedAt IS NULL`, `nextAttemptAt <= now`) → đặt `failedAt`, `lastError = 'ATTEMPTS_EXHAUSTED'`.
  2. Vòng lặp tối đa **20** lượt, mỗi lượt nhận **từng dòng một** bằng một câu SQL nguyên tử (`UPDATE ... SET attempts = attempts + 1, "nextAttemptAt" = leaseUntil WHERE id IN (SELECT id ... ORDER BY "createdAt", "id" LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING "id", "accountId", "type", "content", "refId", "attempts"`), loại trừ các ID đã xử lý trong cùng lượt `processBatch` và dừng ngay khi hết dòng. Câu lệnh commit xong rồi mới gọi SMTP, **không giữ transaction khi gọi mạng**.
  3. Xử lý độc lập từng email (mọi cập nhật trạng thái sau khi nhận đều dùng `updateMany` có điều kiện `{ id, attempts: row.attempts, sentAt: null, failedAt: null }` để worker cũ hoàn tất muộn không ghi đè worker đã nhận lại):
     - Đọc lại `Account`: nếu không còn `ACTIVE`, mất email hoặc không vượt qua kiểm tra một địa chỉ hợp lệ (`isEmail`) → đặt `failedAt`, `lastError = 'SKIPPED_RECIPIENT'`.
     - Với `INVITATION_RECEIVED`: đọc lại `Invitation` theo `refId`; nếu không tồn tại hoặc không còn `PENDING` → đặt `failedAt`, `lastError = 'SKIPPED_STALE'`, không gọi SMTP.
     - Gửi văn bản thuần qua `MailTransport` (`disableFileAccess: true`, `disableUrlAccess: true`, timeout kết nối/socket 10 giây, **giới hạn tổng thời gian gửi 60 giây** nhỏ hơn hạn giữ 5 phút — quá hạn sẽ đóng/bỏ transporter hiện tại và ném `MailTransportError('SMTP_SEND_TIMEOUT')`, `to: { name: '', address }`, `messageId: <{notification.id}@giapha.local>`). Nội dung gồm `content` kèm đường dẫn trang chủ `WEB_ORIGIN` (chỉ origin, không tự ghép route).
     - Tách riêng khối gửi SMTP và khối ghi `sentAt`: khi SMTP đã nhận thư, thử ghi `sentAt` tối đa **3 lần** cách nhau ngắn; nếu DB vẫn lỗi sẽ ghi `logger.error` kèm `id` và **không** rơi vào nhánh lỗi gửi/backoff hay đổi `nextAttemptAt`.
     - Khi gửi SMTP thất bại → lưu mã lỗi ngắn (tối đa 200 ký tự, không chứa địa chỉ email) vào `lastError`; lùi `nextAttemptAt` theo lịch **1, 5, 15, 60 phút** tính từ thời điểm lỗi cho các lần thử 1..4; lần thứ 5 lỗi → đặt `failedAt` và ngừng thử lại.

### Giới hạn phân phối "ít nhất một lần" (At-least-once delivery)
Do gọi SMTP nằm ngoài transaction CSDL để tránh giữ khóa dài hạn, nếu tiến trình dừng đột ngột **sau khi** máy chủ SMTP đã chấp nhận thư nhưng **trước khi** cập nhật `sentAt` vào PostgreSQL, dòng email đó có thể được worker khác nhận lại khi hết hạn giữ 5 phút (trừ khi đã ở lần thử thứ 5). Để giảm thiểu trùng lặp hiển thị ở hộp thư người nhận, mọi lần gửi của cùng một thông báo đều giữ nguyên `Message-ID: <{notification.id}@giapha.local>`.

---

## 4. Biến môi trường

| Biến | Mặc định | Mô tả |
|---|---|---|
| `SMTP_HOST` | *(trống)* | Máy chủ SMTP. Nếu thiếu `SMTP_HOST`, `SMTP_PORT` hoặc `SMTP_FROM`, `MailTransport.isConfigured()` trả `false` và hệ thống sẽ không tạo dòng `EMAIL`. |
| `SMTP_PORT` | *(trống)* | Cổng SMTP hợp lệ (`1`–`65535`; dev với Mailpit là `1025`). |
| `SMTP_FROM` | *(trống)* | Địa chỉ người gửi hiển thị (VD: `Gia phả <no-reply@giapha.local>`). |
| `SMTP_USER` | *(tùy chọn)* | Tên đăng nhập SMTP (để trống với Mailpit cục bộ). |
| `SMTP_PASS` | *(tùy chọn)* | Mật khẩu SMTP (không bao giờ in ra log). |
| `SMTP_SECURE` | `false` | Đặt `true` nếu dùng TLS trực tiếp (thường cổng `465`). |
| `EMAIL_OUTBOX_INTERVAL_SECONDS` | `30` | Chu kỳ quét hàng đợi email outbox (giây). Đặt `0` để tắt worker định kỳ. |
| `WEB_ORIGIN` | `http://localhost:5173` | Origin trang chủ gắn ở cuối email thông báo. |

---

## 5. Cách module khác gọi `NotificationService`

`NotificationsModule` là module `@Global()`; các module nghiệp vụ nên import tường minh `NotificationsModule` để khai báo rõ phụ thuộc.

Gọi `notifyInTx` (và `resolveApproverIds` nếu cần định tuyến người duyệt) **ngay sau `audit.log` trong cùng `prisma.$transaction`**:

```ts
const approverIds = await this.notifications.resolveApproverIds(tx, {
  clanId,
  branchId: routing.branchId,
  excludeAccountId: requester.id,
  requestType: NOTIFICATION_TYPES.PROFILE_REQUEST_CREATED,
  requestId: created.id,
});

await this.notifications.notifyInTx(tx, {
  type: NOTIFICATION_TYPES.PROFILE_REQUEST_CREATED,
  recipientIds: approverIds,
  content: buildNotificationContent(
    NOTIFICATION_TYPES.PROFILE_REQUEST_CREATED,
    created.id,
    created.type,
  ),
  refType: NOTIFICATION_REF_TYPES.PROFILE_UPDATE_REQUEST,
  refId: created.id,
  dedupeScope: created.id,
  email: false,
});
```

- Khóa chống trùng lặp có dạng `"{type}:{dedupeScope}:{accountId}:{channel}"` và ghi bằng `createMany({ skipDuplicates: true })`, đảm bảo gọi lặp không làm hỏng transaction đang mở.
- Khi cần gửi thông báo kèm email (ví dụ kết quả phê duyệt quan trọng), truyền `email: true`. Hệ thống tự động bỏ qua tạo dòng `EMAIL` nếu SMTP chưa cấu hình hoặc tài khoản không có email.
