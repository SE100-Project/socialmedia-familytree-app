# Lưu trữ và Bảo vệ Tệp Media (Media Storage)

Tài liệu mô tả kiến trúc, luồng tải tệp, kiểm tra nội dung, phân quyền truy cập và chính sách dọn dẹp tệp media trong module `apps/api/src/media/` (lưu trên Object Storage tương thích S3 như MinIO ở môi trường local và Cloudflare R2 / AWS S3 ở production).

---

## 1. Luồng tải và truy cập tệp (`presign → PUT → complete → get url`)

Tất cả tệp media đều lưu trong **private bucket** (không mở public read). API không làm proxy truyền binary trực tiếp mà cấp URL ký tạm thời (Presigned URL) cho trình duyệt làm việc trực tiếp với Object Storage:

1. **Xin URL tải lên (`POST /api/media/presign-upload`)**:
   - Client gửi `fileName`, `mimeType`, `sizeBytes` và tùy chọn `purpose` (`AVATAR` | `PORTRAIT` | `POST_MEDIA`, mặc định `POST_MEDIA`).
   - Server kiểm tra định dạng, giới hạn dung lượng và sự phù hợp với `purpose`.
   - Server tạo bản ghi `MediaAsset` trạng thái `PENDING` với `storageKey` theo phạm vi (`clans/{clanId}/{YYYY-MM}/{id}.{ext}` hoặc `personal/{userId}/{YYYY-MM}/{id}.{ext}`) và trả về `mediaId`, `uploadUrl` (Presigned PUT URL).
2. **Tải thẳng lên Object Storage (`PUT <uploadUrl>`)**:
   - Client gửi `HTTP PUT` trực tiếp tới `uploadUrl` với đúng `Content-Type` và `Content-Length` đã đăng ký.
3. **Xác nhận hoàn tất (`POST /api/media/:id/complete`)**:
   - Chỉ chính người tải lên (`uploaderId === user.id`) mới được gọi.
   - Server kiểm tra object đã tồn tại (`HeadObject`), đối chiếu dung lượng thực tế (`> 0` và không vượt giới hạn), kiểm tra chữ ký nội dung thực tế của tệp và sinh ảnh thu nhỏ (nếu là ảnh).
   - Bản ghi `MediaAsset` chuyển sang `READY` và trả về thông tin tệp kèm `url`, `thumbnailUrl` tạm thời.
4. **Lấy URL đọc tệp (`GET /api/media/:id/url?variant=original|thumb`)**:
   - Server kiểm tra trạng thái `READY` và toàn bộ quy tắc quyền truy cập rồi cấp Presigned GET URL ngắn hạn.
   - Khi `variant=thumb` và tệp có `thumbnailKey`, trả về URL ảnh thu nhỏ WebP (`mimeType: image/webp`); ngược lại trả về tệp gốc.

---

## 2. Định dạng và giới hạn dung lượng

| Loại (`MediaKind`) | MIME được hỗ trợ | Đuôi tệp | Dung lượng tối đa | Mục đích (`purpose`) cho phép |
| :--- | :--- | :--- | :--- | :--- |
| `IMAGE` | `image/jpeg`, `image/png`, `image/webp` | `.jpg`, `.png`, `.webp` | **5 MB** (`5.242.880` byte) | `AVATAR`, `PORTRAIT`, `POST_MEDIA` |
| `VIDEO` | `video/mp4`, `video/webm` | `.mp4`, `.webm` | **100 MB** (`104.857.600` byte) | `POST_MEDIA` (chặn `AVATAR`, `PORTRAIT`) |

---

## 3. Kiểm tra nội dung thực tế (Magic Bytes) và sinh Thumbnail

### Kiểm tra ảnh (`MediaKind.IMAGE`)
- Khi xác nhận tải lên, server tải buffer ảnh từ Object Storage và đọc metadata bằng **`sharp`**.
- Nếu tệp hỏng hoặc định dạng thực tế (`metadata.format`) không nằm trong `jpeg`, `png`, `webp` → server tự xóa object khỏi Object Storage và trả `400 Bad Request`.

### Kiểm tra chữ ký video (`MediaKind.VIDEO`)
- Để tránh tải toàn bộ tệp video dung lượng lớn vào bộ nhớ API, server chỉ đọc **16 byte đầu tiên** qua `GetObjectCommand` với header `Range: bytes=0-15` (`StorageClient.getObjectRange`):
  - `video/mp4`: byte 4–7 phải là chuỗi ASCII **`ftyp`**.
  - `video/webm`: byte 0–3 phải là chữ ký EBML **`0x1A 0x45 0xDF 0xA3`**.
- Nếu sai chữ ký → server xóa object khỏi Object Storage và trả `400 Bad Request` với thông báo: *"Nội dung tệp không đúng định dạng video được hỗ trợ (MP4, WebM)"*.

### Sinh ảnh thu nhỏ (Thumbnail)
- Áp dụng tự động cho ảnh hợp lệ trong bước `completeUpload`, xuất định dạng **`image/webp`** (`quality: 82`), tự động xoay theo hướng EXIF (`.rotate()`), lưu cùng đường dẫn với hậu tố `.thumb.webp`:
  - `AVATAR` và `PORTRAIT`: cắt vuông **`256 × 256 px`** (`fit: 'cover'`, `position: 'attention'`).
  - `POST_MEDIA`: thu gọn giữ tỉ lệ tối đa **`800 × 800 px`** (`fit: 'inside'`, `withoutEnlargement: true`).
- Nếu bước tạo thumbnail gặp lỗi ngoài ý muốn, hệ thống chỉ ghi log cảnh báo và vẫn giữ ảnh gốc ở trạng thái `READY` (`thumbnailKey = null`).
- Video hiện chưa sinh thumbnail phía server.

---

## 4. Thời hạn hiệu lực của Presigned URL (TTL)

| Loại URL | Thời hạn (TTL) | Mục đích |
| :--- | :--- | :--- |
| **Presigned PUT URL** (`uploadUrl`) | **5 phút** (`300` giây) | Trình duyệt tải trực tiếp tệp mới lên Object Storage |
| **Presigned GET URL** (`url`, `thumbnailUrl`) | **30 phút** (`1800` giây) | Hiển thị/tải xuống tệp nội bộ cho thành viên có quyền |

---

## 5. Quy tắc phân quyền truy cập & ràng buộc sử dụng

1. **Phạm vi dòng họ (nội bộ gia tộc)**:
   - Tệp gắn `clanId`: chỉ thành viên thuộc cùng dòng họ (`user.clanId === asset.clanId`) hoặc chính người tải lên mới được lấy URL đọc; thành viên dòng họ khác bị chặn `403 Forbidden`.
   - Tệp cá nhân (`clanId = null`, ví dụ người dùng chưa vào họ): chỉ chính `uploaderId` mới được truy cập (`403 Forbidden` với tài khoản khác).
2. **Hồ sơ đã xóa mềm — `MemberStatus.REMOVED` (BR-13)**:
   - Nếu tệp là ảnh chân dung của hồ sơ `REMOVED` (`profilePortrait.status === REMOVED`) hoặc là ảnh đại diện của tài khoản gắn với hồ sơ `REMOVED` (`accountAvatar.profile.status === REMOVED`), API không bao giờ cấp URL đọc và trả `404 Not Found`.
3. **Phạm vi bài viết / chi và giới hạn ảnh trên mỗi bài viết *(khi PR #46 được merge)***:
   - Kiểm soát truy cập media đính kèm theo phạm vi bài viết / chi nhánh (không để thành viên chi khác đọc tệp của bài viết nội bộ chi hoặc bài viết đã ẩn/xóa) và giới hạn tối đa **10 ảnh/bài viết** được bổ sung bởi **PR #46** *(áp dụng đầy đủ khi PR #46 được merge vào `develop`)*.
4. **Chặn xóa tệp đang được sử dụng (`DELETE /api/media/:id`)**:
   - Chỉ chính người tải lên (`uploaderId === user.id`) mới được xóa (`403 Forbidden` nếu là người khác).
   - Nếu tệp đang được tham chiếu ở ít nhất một nơi — **ảnh đại diện** (`Account.avatarMediaId`), **ảnh chân dung** (`MemberProfile.portraitMediaId`), **bài viết / chứng từ** (`Attachment.mediaAssetId`), hoặc **yêu cầu cập nhật hồ sơ đang chờ duyệt** (`ProfileUpdateRequest` trạng thái `PENDING` có `proposed->>'portraitMediaId'` trỏ tới tệp) — API trả về **`409 Conflict`** kèm thông báo tiếng Việt nêu rõ nơi tệp đang được dùng và hướng dẫn gỡ tệp khỏi nơi sử dụng trước khi xóa. Trạng thái bản ghi và object trên kho lưu trữ được giữ nguyên.
   - Tệp không còn tham chiếu ở đâu: chuyển trạng thái sang `DELETED` và xóa cả tệp gốc lẫn thumbnail (nếu có) trên Object Storage.

---

## 6. Chính sách dọn tệp mồ côi (`MediaCleanupService`)

Hệ thống tích hợp bộ dọn dẹp tự động `MediaCleanupService` (không dùng thư viện scheduler ngoài, dùng timer native có `.unref()` để không cản trở tiến trình tắt máy chủ):

- **Thời gian ân hạn (`MEDIA_ORPHAN_GRACE_HOURS`)**: **24 giờ** tính từ `createdAt`.
- **Kích thước mỗi lô (`MEDIA_CLEANUP_BATCH`)**: tối đa **100 tệp/lượt** cho mỗi nhóm:
  1. **Nhóm `PENDING` hết hạn**: tệp đã xin presign nhưng không hoàn tất tải lên sau hơn 24 giờ (`status = PENDING`, `createdAt < now - 24h`) và không có tham chiếu đang hoạt động.
  2. **Nhóm `READY` không còn tham chiếu**: tệp đã tải lên hơn 24 giờ nhưng không gắn với `Account.avatarMediaId`, `MemberProfile.portraitMediaId`, bất kỳ `Attachment.mediaAssetId` nào, và không nằm trong `ProfileUpdateRequest` ở trạng thái `PENDING` (`proposed->>'portraitMediaId'`) — bảo vệ ảnh chân dung đề xuất trong yêu cầu đang chờ duyệt khỏi bị dọn nhầm sau 24 giờ (tệp chỉ được dọn sau khi yêu cầu bị từ chối/hủy và không còn nơi nào khác tham chiếu).
- **Chống xóa nhầm khi có thao tác đồng thời**:
  - Bước chọn ứng viên loại sẵn các tệp đang tham chiếu (kể cả yêu cầu cập nhật hồ sơ `PENDING`) để không chiếm chỗ trong lô 100.
  - Bước cập nhật sang `DELETED` thực thi một câu lệnh SQL nguyên tử `UPDATE "MediaAsset" ... SET "status" = 'DELETED', "updatedAt" = now() ... RETURNING m."id", m."storageKey", m."thumbnailKey"` lặp lại đầy đủ điều kiện trạng thái cũ, mốc 24 giờ và toàn bộ điều kiện `NOT EXISTS` (`Account`, `MemberProfile`, `Attachment`, `ProfileUpdateRequest` `PENDING`) cho cả hai nhóm `PENDING` và `READY`. Nếu tệp vừa được gắn vào hồ sơ, bài viết hoặc yêu cầu chờ duyệt giữa hai truy vấn, bản ghi sẽ không bị chuyển sang `DELETED`.
  - Chỉ các dòng trả về từ `RETURNING` mới bị xóa object gốc và thumbnail khỏi Object Storage, đồng thời dùng trực tiếp cho số đếm và danh sách `ids` trong nhật ký kiểm toán. Lỗi khi xóa object chỉ ghi cảnh báo (`logger.warn`), không làm gián đoạn lô dọn dẹp.
- **Cấu hình chu kỳ (`MEDIA_CLEANUP_INTERVAL_MINUTES`)**:
  - Mặc định **`60` phút**. Đặt **`0`** để tắt lịch chạy nền; lịch cũng tự động không khởi chạy khi `NODE_ENV=test`.
  - Có cờ chống chạy chồng hai lượt nếu lượt trước chưa kết thúc và bắt mọi ngoại lệ ở mức `logger.warn` để không làm sập ứng dụng.
- **Ghi nhật ký kiểm toán (`AuditLog`)**:
  - Khi một lượt dọn có ít nhất 1 tệp bị chuyển sang `DELETED`, hệ thống ghi một bản ghi audit:
    - `actorId`: `null` (tác vụ hệ thống)
    - `action`: `'MEDIA_CLEANUP'`
    - `entityType`: `'MEDIA_ASSET'`
    - `entityId`: `'batch'`
    - `after`: `{ pendingExpired, unreferenced, ids }`

---

## 7. Chưa làm (Phạm vi chuyển tiếp)

- **Chứng từ tài chính (`FinancialVoucher` — chuyển sang `B1-15`)**:
  - Hiện bảng `FinancialVoucher` lưu cột `storageUrl` độc lập và module Quỹ dòng họ / Đóng góp / Chứng từ chưa được triển khai trong đợt này.
  - Việc tích hợp tải, phân quyền xem chứng từ thu/chi theo vai trò quản lý quỹ và cơ chế bảo lưu chứng từ kiểm toán bất biến sẽ được thực hiện đồng bộ ở đầu việc **B1-15** khi module tài chính sẵn sàng.
