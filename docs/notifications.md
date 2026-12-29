# Hệ thống Thông báo & Email Outbox (UC-27 / FR-48)

Tài liệu mô tả thiết kế module `notifications` (`apps/api/src/notifications/`), hợp đồng API phục vụ Frontend (**F1-13**), cơ chế hàng đợi gửi email outbox và hướng dẫn tích hợp cho các module nghiệp vụ khác.

---

## 1. Bảng loại thông báo (`NOTIFICATION_TYPES`)

Mọi thông báo được lưu nguyên tử trong cùng transaction nghiệp vụ với bảng dữ liệu đích và `AuditLog` (NFR-07). Nội dung (`content`) chỉ chứa mã yêu cầu rút gọn (`#XXXXXXXX`), loại và trạng thái — **tuyệt đối không** đưa SĐT, email, địa chỉ hay lý do từ chối vào `content` hoặc `lastError`.

| `type` | Khi nào phát sinh | Người nhận | `refType` | Gửi Email |
|---|---|---|---|---|
| `JOIN_REQUEST_CREATED` | Gửi yêu cầu gia nhập (UC-04) | Người duyệt đúng phạm vi (Trưởng chi còn hiệu lực và tài khoản `ACTIVE`; nếu chi trống / không gắn chi / Trưởng chi hết hạn hoặc bị khóa thì Trưởng họ còn hiệu lực và `ACTIVE`) | `JOIN_REQUEST` | Không |
| `JOIN_REQUEST_APPROVED` | Phê duyệt yêu cầu gia nhập (UC-05) | Người gửi yêu cầu | `JOIN_REQUEST` | Có |
| `JOIN_REQUEST_REJECTED` | Từ chối yêu cầu gia nhập (UC-05) | Người gửi yêu cầu | `JOIN_REQUEST` | Có |
| `JOIN_REQUEST_ESCALATED` | Chuyển cấp yêu cầu gia nhập lên Trưởng họ (UC-05) | Trưởng họ còn hiệu lực và tài khoản `ACTIVE` (loại trừ người gửi yêu cầu theo BR-12) | `JOIN_REQUEST` | Không |
| `INVITATION_RECEIVED` | Tạo lời mời gia nhập (UC-06) | Người được mời | `INVITATION` | Có |
| `INVITATION_ACCEPTED` | Người được mời chấp nhận lời mời (UC-06) | Người gửi lời mời | `INVITATION` | Không |
| `INVITATION_DECLINED` | Người được mời từ chối lời mời (UC-06) | Người gửi lời mời | `INVITATION` | Không |
| `PROFILE_REQUEST_CREATED` | Tạo yêu cầu cập nhật phả hệ, gồm ghi nhận qua đời `MARK_DECEASED` (UC-12, UC-14) | Người duyệt theo `routing.branchId` (loại trừ người tạo) | `PROFILE_UPDATE_REQUEST` | Không |
| `PROFILE_REQUEST_ESCALATED` | Chuyển cấp yêu cầu phả hệ lên Trưởng họ (UC-13) | Trưởng họ còn hiệu lực (loại trừ **người tạo yêu cầu** theo BR-12) | `PROFILE_UPDATE_REQUEST` | Không |
| `PROFILE_REQUEST_APPROVED` | Phê duyệt yêu cầu cập nhật phả hệ (UC-13, UC-14) | Người tạo yêu cầu | `PROFILE_UPDATE_REQUEST` | Không |
| `PROFILE_REQUEST_REJECTED` | Từ chối yêu cầu cập nhật phả hệ (UC-13, UC-14) | Người tạo yêu cầu | `PROFILE_UPDATE_REQUEST` | Không |
| `EVENT_REMINDER` | Nhắc sự kiện / lịch giỗ trước 7 ngày (`T7`) và 1 ngày (`T1`) (UC-25, UC-26, UC-27) | Thành viên hợp lệ đúng phạm vi sự kiện (xem mục 4) | `EVENT` | Có |
| `EVENT_CANCELLED` | Sự kiện đã được nhắc bị hủy (UC-25, UC-27) | Giao của người đã được báo và người nhận hợp lệ hiện tại | `EVENT` | Có |
| `EVENT_RESCHEDULED` | Sự kiện đã được nhắc thay đổi ngày diễn ra (UC-25, UC-15, UC-27) | Giao của người đã được báo và người nhận hợp lệ hiện tại | `EVENT` | Có |
| `SUPPORT_TICKET_CREATED` | Gửi phiếu hỗ trợ (UC-39) | Trưởng chi của chi liên quan, không có thì Trưởng họ | `SUPPORT_TICKET` | Không |
| `SUPPORT_TICKET_CONFIRMED` | Phiếu được xác nhận | Người gửi và các KTV của dòng họ | `SUPPORT_TICKET` | Không |
| `SUPPORT_TICKET_NEEDS_FURTHER` | Phiếu cần xử lý thêm | Người gửi | `SUPPORT_TICKET` | Không |
| `SUPPORT_TICKET_SUPPLEMENTED` | Người gửi bổ sung thông tin | KTV đang xử lý | `SUPPORT_TICKET` | Không |
| `SUPPORT_TICKET_RESOLVED` | Phiếu xử lý xong | Người gửi | `SUPPORT_TICKET` | Không |
| `SUPPORT_TICKET_REJECTED` | Phiếu bị từ chối | Người gửi | `SUPPORT_TICKET` | Không |
| `CONTRIBUTION_CREATED` | Gửi yêu cầu ghi nhận đóng góp (UC-30) | Người quản lý quỹ (loại trừ người gửi); Trưởng họ góp quỹ toàn họ thì báo mọi Trưởng chi | `CONTRIBUTION_REQUEST` | Không |
| `CONTRIBUTION_APPROVED` | Xác nhận đóng góp (UC-31) | Người gửi yêu cầu | `CONTRIBUTION_REQUEST` | Có |
| `CONTRIBUTION_REJECTED` | Từ chối đóng góp (UC-31) | Người gửi yêu cầu | `CONTRIBUTION_REQUEST` | Có |
| `POST_COMMENTED` | Có bình luận mới trong bài viết (UC-21) | Tác giả bài viết | `POST` | Không |
| `COMMENT_REPLIED` | Có trả lời cho một bình luận (UC-21) | Tác giả bình luận cha; nếu cũng là tác giả bài thì chỉ nhận loại này | `POST` | Không |
| `POST_REACTED` | Có người bày tỏ cảm xúc lần đầu về bài viết (UC-21) | Tác giả bài viết | `POST` | Không |
| `COMMENT_REACTED` | Có người bày tỏ cảm xúc lần đầu về bình luận (UC-21) | Tác giả bình luận | `POST` | Không |
| `POST_MENTIONED` | Dành cho nhắc tên (B3-16), chưa phát sinh | Người được nhắc | `POST` | Không |
| `POST_SHARED` | Dành cho chia sẻ (B3-15), chưa phát sinh | Tác giả bài gốc | `POST` | Không |
| `CLAN_HEAD_TRANSFERRED` | Chuyển giao quyền Trưởng họ (UC-09 / B2-12) | Luồng thường: người kế nhiệm và các Trưởng chi đương nhiệm; nhánh ngoại lệ: mọi thành viên `ALIVE` + tài khoản `ACTIVE` (trừ Trưởng họ cũ và KTV chỉ có vai trò KTV) | `ROLE_ASSIGNMENT` | Có |

> **Thông báo bảng tin** được gộp theo bài hoặc bình luận (mục 6.1), `refId` luôn là mã bài viết. Không tự báo cho chính mình; người nhận phải `ACTIVE` và còn quyền xem bài. Khi đọc, nếu bài đã ẩn/xóa hoặc người đọc không còn quyền xem thì `content` thành `Nội dung này không còn hiển thị.` và `refId = null`, không sửa CSDL.

> **Lưu ý:** Hủy yêu cầu gia nhập, hủy lời mời gia nhập và hủy yêu cầu cập nhật phả hệ **không** tạo thông báo. Tiêu đề email của các loại `EVENT_*` là tiêu đề chung, không chứa tên sự kiện; nội dung không chứa mô tả sự kiện hay lý do hủy. Khi đọc thông báo (`GET /api/notifications`, `PATCH /api/notifications/:id/read`), các dòng `refType = EVENT` thuộc lịch giỗ của hồ sơ `REMOVED` được che tên động thành `Thông báo về ngày giỗ (Khuyết danh).` (BR-13) mà không sửa dữ liệu trong CSDL.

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

### 2.5. Kênh thời gian thực (SSE — B1-20)
`GET /api/notifications/stream`

Trả luồng `text/event-stream`. Token chỉ đọc từ header `Authorization`, không nhận qua URL. `EventSource` của trình duyệt không gửi được header này nên client phải đọc luồng bằng `fetch`.

```
retry: 5000

event: notifications
data: {"unreadCount":3,"latestAt":"2026-12-25T02:00:00.000Z"}

: ping
```

- Luồng chỉ báo **có thay đổi**, không chứa nội dung. Nhận tín hiệu thì cập nhật badge bằng `unreadCount` và tải lại `GET /api/notifications`.
- Máy chủ gửi một tín hiệu ngay khi mở, nên nối lại sau khi mất mạng không bỏ sót thông báo. Tín hiệu tới trễ tối đa khoảng `NOTIFICATION_STREAM_POLL_MS` (mặc định 2 giây).
- `: ping` mỗi 25 giây để giữ kết nối; client bỏ qua dòng này.
- Mỗi tài khoản tối đa 5 kết nối; mở thêm thì kết nối cũ nhất bị đóng. Tab bị đóng luồng theo cách này nên lùi dần thời gian nối lại hoặc chuyển sang hỏi định kỳ, để các tab không đóng lẫn nhau liên tục.
- Mỗi 30 giây máy chủ kiểm lại phiên: token hết hạn, bị thu hồi hoặc tài khoản không còn `ACTIVE` thì luồng đóng.
- **Lỗi:** `401` phiên không hợp lệ (không tự nối lại); `503` kênh đang tắt.
- **Dự phòng:** khi nhận `503` hoặc nối lại thất bại nhiều lần, gọi `GET /api/notifications/unread-count` mỗi 30 giây.
- Thông báo gộp được đưa lên đầu khi có người mới tương tác, nên có thể xuất hiện lại ở trang khác khi đang cuộn. Client bỏ trùng theo `id` và tải lại từ trang đầu khi có tín hiệu.

Đoạn mã tham khảo cho F1-19:

```ts
async function readNotificationStream(
  token: string,
  signal: AbortSignal,
  onSignal: (data: { unreadCount: number; latestAt: string | null }) => void,
) {
  const res = await fetch('/api/notifications/stream', {
    headers: { Authorization: `Bearer ${token}` },
    signal,
  });
  if (!res.ok || !res.body) throw new Error(String(res.status));

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return; // máy chủ đóng luồng: chờ rồi nối lại
    buffer += value;
    let end = buffer.indexOf('\n\n');
    while (end !== -1) {
      const data = buffer
        .slice(0, end)
        .split('\n')
        .find((line) => line.startsWith('data: '));
      if (data) onSignal(JSON.parse(data.slice(6)));
      buffer = buffer.slice(end + 2);
      end = buffer.indexOf('\n\n');
    }
  }
}
```

---

## 3. Cơ chế Email Outbox (`EmailOutboxService` & `MailTransport`)

- Bảng `Notification` dùng chung cho cả `IN_APP` và `EMAIL` (quy ước: cột `sentAt` chỉ có nghĩa với dòng `EMAIL`).
- Partial index `Notification_email_pending_idx` trên `("nextAttemptAt", "createdAt") WHERE channel = 'EMAIL' AND "sentAt" IS NULL AND "failedAt" IS NULL` giúp worker quét nhanh hàng đợi đang chờ.
- **Vòng đời worker:** dùng `setInterval` + `.unref()` + cờ `isRunning` chống chạy chồng lượt; tự động tắt khi `NODE_ENV=test` hoặc `EMAIL_OUTBOX_INTERVAL_SECONDS=0`.
- **Quy trình `processBatch(now)`:**
  - Dùng đồng hồ đơn điệu neo tại mốc đầu `now` (`thời điểm thực tế = now + thời gian đơn điệu đã trôi`) để `sentAt`, `failedAt`, hạn giữ và lịch backoff phản ánh đúng thời điểm xử lý từng dòng. Mọi tham số thời gian trong SQL thô đều ép chuẩn UTC (`(${date.toISOString()}::timestamptz AT TIME ZONE 'UTC')`) để không bị lệch múi giờ phiên PostgreSQL.
  1. Thu hồi các dòng quá hạn giữ ở lần thử cuối (`attempts >= 5`, `sentAt IS NULL`, `failedAt IS NULL`, `nextAttemptAt <= now`) → đặt `failedAt`, `lastError = 'ATTEMPTS_EXHAUSTED'`.
  2. Vòng lặp tối đa **20** lượt, mỗi lượt nhận **từng dòng một** bằng một câu SQL nguyên tử dùng CTE `MATERIALIZED` (`WITH picked AS MATERIALIZED (SELECT "id" ... ORDER BY "createdAt" ASC, "id" ASC LIMIT 1 FOR UPDATE SKIP LOCKED) UPDATE "Notification" AS n SET "attempts" = n."attempts" + 1, "nextAttemptAt" = leaseUntil FROM picked WHERE n."id" = picked."id" RETURNING n."id", n."accountId", n."type", n."content", n."refId", n."dedupeKey", n."attempts"`), nhằm tránh kế hoạch `Nested Loop Semi Join` của PostgreSQL đánh giá lại `LIMIT 1` cho từng dòng ngoài; loại trừ các ID đã xử lý trong cùng lượt `processBatch` và dừng ngay khi hết dòng. Câu lệnh commit xong rồi mới gửi email, **không giữ transaction khi gọi mạng**.
  3. Xử lý độc lập từng email (mọi cập nhật trạng thái sau khi nhận đều dùng `updateMany` có điều kiện `{ id, attempts: row.attempts, sentAt: null, failedAt: null }` để worker cũ hoàn tất muộn không ghi đè worker đã nhận lại):
     - Đọc lại `Account`: nếu không còn `ACTIVE`, mất email hoặc không vượt qua kiểm tra một địa chỉ hợp lệ (`isEmail`) → đặt `failedAt`, `lastError = 'SKIPPED_RECIPIENT'`.
     - Với `INVITATION_RECEIVED`: đọc lại `Invitation` theo `refId`; nếu không tồn tại hoặc không còn `PENDING` → đặt `failedAt`, `lastError = 'SKIPPED_STALE'`, không gửi.
     - Chạy các bước kiểm tra mở rộng đăng ký qua `registerPreSendCheck(types, check)`. Với các loại `EVENT_*`, nếu **chưa có** bước kiểm tra nào đăng ký thì coi như lỗi tạm (`PRE_SEND_CHECK_MISSING`) và đi theo nhánh thử lại, không gửi email. Các mã bỏ qua bổ sung:
       - `SKIPPED_EVENT_CHANGED`: khóa sai định dạng, sự kiện không còn tồn tại, đã hủy (đối với nhắc/đổi ngày), không còn diễn ra đúng ngày trong khóa, email nhắc chờ qua ngày mới (giờ Việt Nam khác ngày mốc nhắc), hoặc hồ sơ nguồn đã `REMOVED` (áp dụng cho cả ba loại `EVENT_REMINDER`, `EVENT_CANCELLED`, `EVENT_RESCHEDULED`).
       - `SKIPPED_SCOPE`: người nhận không còn thuộc tập `resolveEventRecipients` hiện tại (ví dụ sự kiện thu hẹp từ toàn họ sang chi nhánh, hồ sơ đổi trạng thái, vai trò hết hạn).
     - Gửi văn bản thuần qua `MailTransport`: Resend bằng HTTPS khi có `RESEND_API_KEY` và `EMAIL_FROM`, ngược lại SMTP (`disableFileAccess: true`, `disableUrlAccess: true`, timeout kết nối/socket 10 giây, **giới hạn tổng thời gian gửi 60 giây** nhỏ hơn hạn giữ 5 phút — quá hạn sẽ đóng/bỏ transporter hiện tại và ném `MailTransportError('MAIL_SEND_TIMEOUT')`, `to: { name: '', address }`, `messageId: <{notification.id}@giapha.local>`). Nội dung gồm `content` kèm đường dẫn trang chủ `WEB_ORIGIN` (chỉ origin, không tự ghép route).
     - Tách riêng khối gửi email và khối ghi `sentAt`: khi thư đã được nhận, thử ghi `sentAt` tối đa **3 lần** cách nhau ngắn; nếu DB vẫn lỗi sẽ ghi `logger.error` kèm `id` và **không** rơi vào nhánh lỗi gửi/backoff hay đổi `nextAttemptAt`.
     - Khi gửi thất bại → lưu mã lỗi ngắn (ví dụ `RESEND_403`; tối đa 200 ký tự, không chứa địa chỉ email) vào `lastError`; lùi `nextAttemptAt` theo lịch **1, 5, 15, 60 phút** tính từ thời điểm lỗi cho các lần thử 1..4; lần thứ 5 lỗi → đặt `failedAt` và ngừng thử lại.

### Giới hạn phân phối "ít nhất một lần" (At-least-once delivery)
Do gọi SMTP nằm ngoài transaction CSDL để tránh giữ khóa dài hạn, nếu tiến trình dừng đột ngột **sau khi** máy chủ SMTP đã chấp nhận thư nhưng **trước khi** cập nhật `sentAt` vào PostgreSQL, dòng email đó có thể được worker khác nhận lại khi hết hạn giữ 5 phút (trừ khi đã ở lần thử thứ 5). Để giảm thiểu trùng lặp hiển thị ở hộp thư người nhận, mọi lần gửi của cùng một thông báo đều giữ nguyên `Message-ID: <{notification.id}@giapha.local>`. Gửi qua Resend thì kèm `Idempotency-Key` cố định cho từng thư nên Resend không gửi trùng trong 24 giờ.

---

## 4. Nhắc sự kiện & đối chiếu hủy/đổi ngày (`EventRemindersModule`)

Module `apps/api/src/event-reminders/` tích hợp `EventsModule` và `NotificationsModule` (không tạo phụ thuộc vòng) để gửi nhắc sự kiện/lịch giỗ và theo dõi thay đổi lịch.

- **Giờ chạy & vòng đời:**
  - Dùng `setInterval` + `.unref()` + cờ `isRunning` chống chồng lượt; tự động tắt khi `NODE_ENV=test` hoặc `EVENT_REMINDER_INTERVAL_MINUTES=0` (mặc định `60` phút).
  - Chạy một lần sau khi khởi động ở `onApplicationBootstrap` (không chặn khởi động, bắt mọi lỗi).
  - Bước tạo nhắc chỉ chạy từ **07:00 giờ Việt Nam (`Asia/Ho_Chi_Minh`)** trở đi, quét theo ngày Việt Nam để không lệch ranh giới UTC. Lỗi được cô lập ở hai tầng: lỗi lấy danh sách ở một dòng họ được ghi log (`clanErrors`) và không chặn các dòng họ khác; lỗi khi phát nhắc một sự kiện được ghi log cảnh báo kèm `eventId` (không kèm tên sự kiện, đếm vào `eventErrors`) và không chặn các sự kiện đứng sau trong cùng dòng họ.
  - Các transaction tạo nhắc và đối chiếu đều cấu hình `{ maxWait: 10_000, timeout: 30_000 }` dùng chung (`EVENT_REMINDER_TX_OPTIONS`) để chịu được chờ khóa và dòng họ đông người.
- **Người nhận (`resolveEventRecipients`):**
  - Tài khoản `ACTIVE`, có hồ sơ liên kết thuộc đúng `clanId`. Hỗ trợ tài khoản liên kết nhiều dòng họ (ADR-0002): chỉ ưu tiên `MemberProfile.accountId` khi hồ sơ đó thuộc đúng `clanId`, nếu không thì lấy hồ sơ từ `AccountProfileLink` của `clanId`. Hồ sơ được chọn phải thuộc đúng `clanId` và ở trạng thái `ALIVE`.
  - Sự kiện toàn họ (`branchId = null`): toàn bộ thành viên thỏa điều kiện trên.
  - Sự kiện trong chi (`branchId != null`): thành viên có hồ sơ thuộc chi đó (theo hồ sơ thuộc đúng `clanId`), cộng Trưởng chi còn hiệu lực của chi đó và Trưởng họ còn hiệu lực của dòng họ (`validTo` là `null` hoặc `> now`), vẫn phải thỏa điều kiện hồ sơ ở trên.
- **Khóa chống trùng (`dedupeScope`):**
  - `EVENT_REMINDER`: `{eventId}:{YYYY-MM-DD}:T7` hoặc `:T1`.
  - `EVENT_CANCELLED`: `{eventId}:{ngày đã báo}`.
  - `EVENT_RESCHEDULED`: `{eventId}:{ngày đã báo}>{ngày mới}:{ngày VN lúc báo}` (cho phép báo lại khi đổi `A→B→A→B` vào ngày khác).
- **Đối chiếu hủy / đổi ngày (`reconcileEvents`) & lịch giỗ hồ sơ `REMOVED`:**
  - Chạy định kỳ trong mỗi lượt `runOnce` (độc lập với bước tạo nhắc) và kích hoạt tức thời qua `EVENT_DOMAIN_EVENT_BUS` khi có sự kiện hủy sự kiện, cập nhật sự kiện hoặc cập nhật lịch giỗ.
  - Đọc dòng `IN_APP` mới nhất (`createdAt desc, id desc`) trong 60 ngày gần nhất của từng cặp `(accountId, eventId)`, chỉ xét ngày đã báo `>=` hôm nay (giờ Việt Nam). Kiểm tra ngày sự kiện bằng `projectOccurrencesInRange` (không dựa vào cột `Event.solarDate` cho sự kiện lặp).
  - Tuần tự hóa đồng thời bằng `acquireTxAdvisoryLock(tx, 'event_reminder', eventId)` cho cả bước tạo nhắc và bước đối chiếu. Khi ghi thông báo hủy/đổi ngày, tính `createdAt = new Date(Math.max(Date.now(), maxExistingCreatedAt + 1))` từ các dòng vừa đọc dưới khóa để bảo đảm dòng mới luôn xếp trên dòng cũ ngay cả khi trùng mili-giây hoặc lệch đồng hồ giữa các máy chủ.
  - Với lịch giỗ có hồ sơ nguồn đã `REMOVED`: chỉ tạo thông báo `IN_APP` với tên đã che (`Ngày giỗ (Khuyết danh)`), **không** xếp hàng gửi email (`email: false`); mọi email `EVENT_*` đã xếp hàng từ trước đó cũng bị bước kiểm tra trước khi gửi bỏ qua với mã `SKIPPED_EVENT_CHANGED`.
- **Giới hạn đã biết:**
  - Chỉ nhắc tại đúng hai mốc `T-7` và `T-1`; nếu dịch vụ ngừng hoàn toàn suốt cả ngày của mốc nhắc thì không bù ngược sang ngày hôm sau (email chờ qua nửa đêm cũng bị bỏ qua `SKIPPED_EVENT_CHANGED`).
  - Mỗi transaction ghi tối đa **500** người nhận; lịch sử đối chiếu giới hạn các thông báo trong vòng **60 ngày** gần nhất.
  - Sự kiện domain bus là in-process: nếu lỗi hoặc mất tiến trình ngay sau khi sửa/hủy sự kiện, lượt quét định kỳ tiếp theo sẽ tự đối chiếu bù.

---

## 5. Biến môi trường

| Biến | Mặc định | Mô tả |
|---|---|---|
| `RESEND_API_KEY`, `EMAIL_FROM` | *(trống)* | Có đủ hai biến và `EMAIL_FROM` thuộc tên miền đã xác minh trên Resend thì mọi email gửi qua Resend, không dùng SMTP. |
| `SMTP_HOST` | *(trống)* | Máy chủ SMTP. Nếu không dùng Resend và thiếu `SMTP_HOST`, `SMTP_PORT` hoặc `SMTP_FROM`, `MailTransport.isConfigured()` trả `false` và hệ thống sẽ không tạo dòng `EMAIL`. |
| `SMTP_PORT` | *(trống)* | Cổng SMTP hợp lệ (`1`–`65535`; dev với Mailpit là `1025`). |
| `SMTP_FROM` | *(trống)* | Địa chỉ người gửi hiển thị (VD: `Gia phả <no-reply@giapha.local>`). |
| `SMTP_USER` | *(tùy chọn)* | Tên đăng nhập SMTP (để trống với Mailpit cục bộ). |
| `SMTP_PASS` | *(tùy chọn)* | Mật khẩu SMTP (không bao giờ in ra log). |
| `SMTP_SECURE` | `false` | Đặt `true` nếu dùng TLS trực tiếp (thường cổng `465`). |
| `EMAIL_OUTBOX_INTERVAL_SECONDS` | `30` | Chu kỳ quét hàng đợi email outbox (giây). Đặt `0` để tắt worker định kỳ. |
| `EVENT_REMINDER_INTERVAL_MINUTES` | `60` | Chu kỳ quét nhắc sự kiện / lịch giỗ và đối chiếu hủy/đổi ngày (phút). Đặt `0` để tắt lịch định kỳ. |
| `NOTIFICATION_STREAM_POLL_MS` | `2000` | Chu kỳ quét thông báo mới cho kênh SSE (mili-giây). Đặt `0` để tắt kênh, API trả `503`. |
| `WEB_ORIGIN` | `http://localhost:5173` | Origin trang chủ gắn ở cuối email thông báo. |

---

## 6. Cách module khác gọi `NotificationService`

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

- `resolveApproverIds` chỉ tính các tài khoản đang `ACTIVE` (cùng điều kiện vai trò còn hiệu lực `validTo` là `null` hoặc `> now` và loại trừ người gửi theo BR-12); nếu Trưởng chi bị khóa (`LOCKED`) hoặc hết hạn thì tự động chuyển sang Trưởng họ đang `ACTIVE`.
- Khóa chống trùng lặp có dạng `"{type}:{dedupeScope}:{accountId}:{channel}"` và ghi bằng `createMany({ skipDuplicates: true })`, đảm bảo gọi lặp không làm hỏng transaction đang mở.
- Khi cần gửi thông báo kèm email (ví dụ kết quả phê duyệt quan trọng), truyền `email: true`. Hệ thống tự động bỏ qua tạo dòng `EMAIL` nếu chưa cấu hình gửi email hoặc tài khoản không có email.
- Tham số tùy chọn `createdAt?: Date` của `notifyInTx` cho phép ấn định cùng một mốc thời gian tạo cho mọi dòng `IN_APP` và `EMAIL` sinh ra (khi bỏ trống sẽ dùng thời gian mặc định của CSDL); dùng trong `reconcileSingleEvent` để bảo toàn thứ tự đọc dòng mới nhất.

### 6.1. Thông báo gộp cho bảng tin (B3-15, B3-16)

`notifyGroupedInTx` giữ **một dòng** cho mỗi cặp (loại, nhóm, người nhận). Lần đầu thì tạo; các lần sau cập nhật nội dung, đặt lại chưa đọc và đưa lên đầu. Hàm không kiểm quyền xem bài, nên nơi gọi phải lọc trước bằng `filterActivePostViewersInTx`.

```ts
const eligible = await filterActivePostViewersInTx(tx, post, [recipientId]);
if (recipientId !== actorId && eligible.has(recipientId)) {
  const type = NOTIFICATION_TYPES.POST_SHARED;
  // Khóa TRƯỚC khi đếm, nếu không hai người thao tác cùng lúc sẽ đếm thiếu
  await acquireNotificationGroupLocksInTx(tx, [
    buildGroupedNotificationDedupeKey(type, post.id, recipientId),
  ]);
  const actorCount = await countDistinctSharers(tx, post.id, recipientId); // nơi gọi tự viết
  await this.notifications.notifyGroupedInTx(tx, {
    type,
    recipientId,
    groupKey: post.id,
    refId: post.id,
    content: buildFeedNotificationContent(type, actorCount),
  });
}
```

- Một hành động có nhiều người nhận: truyền **tất cả** khóa vào một lần gọi `acquireNotificationGroupLocksInTx` để hàm tự sắp thứ tự, tránh deadlock.
- `reRaiseCooldownMs`: dòng đã đọc chỉ được đưa lên lại sau khoảng này kể từ `createdAt`. Cảm xúc dùng 10 phút để bật/tắt liên tục không làm phiền người nhận. Mốc tính là lúc dòng thông báo được đưa lên, không phải lúc đọc (không có cột `readAt`): nếu dòng đã đưa lên hơn 10 phút thì cảm xúc mới sẽ bật lại chưa đọc ngay cả khi người nhận vừa đọc xong.
- Nội dung không chứa tên người thao tác hay trích bài viết.
