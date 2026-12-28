# Lưu trữ và Bảo vệ Tệp Media (Media Storage)

Tài liệu mô tả kiến trúc, luồng tải tệp, kiểm tra nội dung, phân quyền truy cập và chính sách dọn dẹp tệp media trong module `apps/api/src/media/` (lưu trên Object Storage tương thích S3 như MinIO ở môi trường local và Cloudflare R2 / AWS S3 ở production).

---

## 1. Luồng tải và truy cập tệp (`presign → PUT → complete → get url`)

Tất cả tệp media đều lưu trong **private bucket** (không mở public read). API không làm proxy truyền binary trực tiếp mà cấp URL ký tạm thời (Presigned URL) cho trình duyệt làm việc trực tiếp với Object Storage:

1. **Xin URL tải lên (`POST /api/media/presign-upload`)**:
   - Client gửi `fileName`, `mimeType`, `sizeBytes` và tùy chọn `purpose` (`AVATAR` | `PORTRAIT` | `POST_MEDIA` | `VOUCHER`, mặc định `POST_MEDIA`).
   - Server kiểm tra định dạng, giới hạn dung lượng và sự phù hợp với `purpose`. `fileName` được bỏ phần thư mục và ký tự ẩn trước khi lưu.
   - Mỗi tài khoản có tối đa **100 tệp** và **2 GB** ở trạng thái `PENDING` trong 24 giờ; vượt thì trả `429 Too Many Requests`.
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
| `IMAGE` | `image/jpeg`, `image/png`, `image/webp` | `.jpg`, `.png`, `.webp` | **5 MB** (`5.242.880` byte) | `AVATAR`, `PORTRAIT`, `POST_MEDIA`, `VOUCHER` |
| `VIDEO` | `video/mp4`, `video/webm` | `.mp4`, `.webm` | **100 MB** (`104.857.600` byte) | `POST_MEDIA` |
| `DOCUMENT` | `application/pdf` | `.pdf` | **10 MB** (`10.485.760` byte) | `VOUCHER` |

---

## 3. Kiểm tra nội dung thực tế (Magic Bytes) và sinh Thumbnail

### Kiểm tra ảnh (`MediaKind.IMAGE`)
- Khi xác nhận tải lên, server tải buffer ảnh từ Object Storage và đọc metadata bằng **`sharp`**.
- Nếu tệp hỏng, bị cắt cụt, quá **40 triệu điểm ảnh** hoặc định dạng thực tế (`metadata.format`) không nằm trong `jpeg`, `png`, `webp` → từ chối.

Mọi loại tệp bị từ chối ở bước này đều được chuyển sang `DELETED`, xóa object khỏi Object Storage và trả `400 Bad Request`.

### Kiểm tra chữ ký video (`MediaKind.VIDEO`)
- Để tránh tải toàn bộ tệp video dung lượng lớn vào bộ nhớ API, server kiểm tra độ dài tối thiểu trước (`< 8` byte đối với `video/mp4`, `< 4` byte đối với `video/webm` → xóa object và trả `400 Bad Request` ngay mà không gọi `getObjectRange`), sau đó đọc tối đa **16 byte đầu tiên** qua `GetObjectCommand` với header `Range: bytes=0-<endInclusive>` (`endInclusive = Math.min(15, actualSize - 1)` qua `StorageClient.getObjectRange`):
  - `video/mp4`: byte 4–7 phải là chuỗi ASCII **`ftyp`**.
  - `video/webm`: byte 0–3 phải là chữ ký EBML **`0x1A 0x45 0xDF 0xA3`**.
- Nếu sai chữ ký → server xóa object khỏi Object Storage và trả `400 Bad Request` với thông báo: *"Nội dung tệp không đúng định dạng video được hỗ trợ (MP4, WebM)"*.
- **Lưu ý giới hạn kiểm tra**: chữ ký `0x1A 0x45 0xDF 0xA3` là header **EBML** dùng chung cho cả WebM lẫn Matroska (MKV); mức kiểm tra 16 byte đầu chỉ nhằm chặn tệp giả mạo đổi đuôi (spoofing), **không** xác thực đầy đủ cấu trúc container hay codec bên trong tệp video.

### Kiểm tra PDF (`MediaKind.DOCUMENT`)
- 5 byte đầu phải là `%PDF-`; sai thì xóa object và trả `400`. Không sinh thumbnail và không quét mã độc.

### Sinh ảnh thu nhỏ (Thumbnail)
- Áp dụng tự động cho ảnh hợp lệ trong bước `completeUpload`, xuất định dạng **`image/webp`** (`quality: 82`), tự động xoay theo hướng EXIF (`.rotate()`), lưu cùng đường dẫn với hậu tố `.thumb.webp`:
  - `AVATAR` và `PORTRAIT`: cắt vuông **`256 × 256 px`** (`fit: 'cover'`, `position: 'attention'`).
  - `POST_MEDIA`: thu gọn giữ tỉ lệ tối đa **`800 × 800 px`** (`fit: 'inside'`, `withoutEnlargement: true`).
- Nếu tạo được thumbnail nhưng không lưu được lên Object Storage, hệ thống chỉ ghi log cảnh báo và vẫn giữ ảnh gốc ở trạng thái `READY` (`thumbnailKey = null`).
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
   - Tệp gắn `clanId`: chỉ thành viên thuộc cùng dòng họ (họ chính `user.clanId`, hoặc bất kỳ họ nào có hồ sơ liên kết trong `profileLinks`) hoặc chính người tải lên mới được lấy URL đọc; thành viên dòng họ khác bị chặn `403 Forbidden`.
   - Tệp cá nhân (`clanId = null`, ví dụ người dùng chưa vào họ): chỉ chính `uploaderId` mới được truy cập (`403 Forbidden` với tài khoản khác).
2. **Hồ sơ đã xóa mềm — `MemberStatus.REMOVED` (BR-13)**:
   - Nếu tệp là ảnh chân dung của hồ sơ `REMOVED` (`profilePortrait.status === REMOVED`) hoặc là ảnh đại diện của tài khoản gắn với hồ sơ `REMOVED` (`accountAvatar.profile.status === REMOVED`), API không bao giờ cấp URL đọc và trả `404 Not Found`.
3. **Phạm vi bài viết / chi và giới hạn ảnh trên mỗi bài viết *(khi PR #46 được merge)***:
   - Kiểm soát truy cập media đính kèm theo phạm vi bài viết / chi nhánh (không để thành viên chi khác đọc tệp của bài viết nội bộ chi hoặc bài viết đã ẩn/xóa) và giới hạn tối đa **10 ảnh/bài viết** được bổ sung bởi **PR #46** *(áp dụng đầy đủ khi PR #46 được merge vào `develop`)*.
4. **Chứng từ tài chính** (`FinancialVoucher.mediaAssetId`): không theo quy tắc cùng dòng họ. Biên lai đóng góp chỉ người tải lên, người quản lý quỹ và Trưởng chi xử lý thay (ADR-0008) lấy được URL đọc; chứng từ khoản chi thì mọi thành viên xem được quỹ đều lấy được; tệp dùng cho cả hai theo quy tắc của biên lai. PDF chưa gắn vào chứng từ nào chỉ người tải lên xem được. Chứng từ không xóa được và không bị lượt dọn tệp mồ côi xóa.
5. **Chặn xóa tệp đang được sử dụng (`DELETE /api/media/:id`)**:
   - Chỉ chính người tải lên (`uploaderId === user.id`) mới được xóa (`403 Forbidden` nếu là người khác).
   - Thực thi trong `prisma.$transaction`: khóa dòng `MediaAsset` bằng `SELECT ... FOR UPDATE`, sau đó kiểm tra các nơi tham chiếu — **ảnh đại diện** (`Account.avatarMediaId`), **ảnh chân dung** (`MemberProfile.portraitMediaId`), **bài viết / chứng từ** (`Attachment.mediaAssetId`), hoặc **yêu cầu cập nhật hồ sơ đang chờ duyệt** (`ProfileUpdateRequest` trạng thái `PENDING` ở cả hai đường dẫn JSON `proposed->>'portraitMediaId'` và `proposed->'profile'->>'portraitMediaId'`).
   - Nếu đang được sử dụng ở ít nhất một nơi → API trả về **`409 Conflict`** kèm thông báo tiếng Việt nêu rõ nơi tệp đang được dùng và hướng dẫn gỡ tệp khỏi nơi sử dụng trước khi xóa. Trạng thái bản ghi và object trên kho lưu trữ được giữ nguyên.
   - Tệp không còn tham chiếu ở đâu: chuyển trạng thái sang `DELETED` trong cùng transaction, và chỉ sau khi transaction commit mới xóa cả tệp gốc lẫn thumbnail (nếu có) trên Object Storage.

---

## 6. Quy ước khi gắn media

Để đóng race condition giữa luồng gắn tham chiếu và luồng xóa/dọn tệp mồ côi (`MediaService.deleteMedia` và `MediaCleanupService`), module `apps/api/src/media/media-lock.ts` cung cấp helper `lockMediaForAttach(tx, mediaId)`:

- **Bắt buộc gọi trong cùng transaction với lệnh ghi tham chiếu**: mọi luồng gắn một `MediaAsset` vào bản ghi nghiệp vụ (ảnh đại diện, ảnh chân dung, tệp đính kèm bài viết, yêu cầu cập nhật hồ sơ) phải gọi `lockMediaForAttach(tx, mediaId)` (`SELECT ... FROM "MediaAsset" WHERE "id" = $1 FOR SHARE`), sau đó kiểm tra `status === READY` (cùng quyền sở hữu / `kind`) trên dòng vừa khóa rồi mới ghi tham chiếu vào bảng đích. Chỉ ký Presigned URL (`resolveSignedUrls`) sau khi transaction commit.
- **Cơ chế tuần tự hóa**:
  - Hai luồng cùng gắn một tệp tuần tự hóa bằng khóa advisory `media_attach` theo `mediaId`, lấy trước khi khóa dòng.
  - Luồng gắn giữ khóa dòng `FOR SHARE`.
  - `MediaService.deleteMedia` lấy khóa `FOR UPDATE` nên sẽ chờ luồng gắn commit rồi mới đếm tham chiếu (hoặc ngược lại, luồng gắn chờ xóa commit và thấy trạng thái `DELETED`).
  - `MediaCleanupService.markOrphansDeleted` lấy khóa `FOR UPDATE SKIP LOCKED` nên bỏ qua các tệp đang trong quá trình gắn tham chiếu, tránh dọn nhầm tệp vừa được gắn.
- **Tình trạng áp dụng**:
  - Đã áp dụng cho `AuthService.updateAvatar` (`apps/api/src/auth/auth.service.ts`).
  - Các luồng gắn media ở module `feed` (**PR #46** — đính kèm bài viết) và `genealogy` (**PR #48** — ảnh chân dung hồ sơ và yêu cầu cập nhật hồ sơ) chưa chỉnh sửa trong PR này và **cần gọi `lockMediaForAttach`** trong transaction gắn tham chiếu khi tích hợp.

---

## 7. Chính sách dọn tệp mồ côi (`MediaCleanupService`)

Hệ thống tích hợp bộ dọn dẹp tự động `MediaCleanupService` (không dùng thư viện scheduler ngoài, dùng timer native có `.unref()` để không cản trở tiến trình tắt máy chủ):

- **Thời gian ân hạn (`MEDIA_ORPHAN_GRACE_HOURS`)**: **24 giờ** tính từ `createdAt`.
- **Kích thước mỗi lô (`MEDIA_CLEANUP_BATCH`)**: tối đa **100 tệp/lượt** cho mỗi nhóm:
  1. **Nhóm `PENDING` hết hạn**: tệp đã xin presign nhưng không hoàn tất tải lên sau hơn 24 giờ (`status = PENDING`, `createdAt < now - 24h`) và không có tham chiếu đang hoạt động.
  2. **Nhóm `READY` không còn tham chiếu**: tệp đã tải lên hơn 24 giờ nhưng không gắn với `Account.avatarMediaId`, `MemberProfile.portraitMediaId`, bất kỳ `Attachment.mediaAssetId` nào, và không nằm trong `ProfileUpdateRequest` ở trạng thái `PENDING` ở cả hai đường dẫn JSON (`proposed->>'portraitMediaId'` và `proposed->'profile'->>'portraitMediaId'`) — bảo vệ ảnh chân dung đề xuất trong yêu cầu đang chờ duyệt khỏi bị dọn nhầm sau 24 giờ (tệp chỉ được dọn sau khi yêu cầu bị từ chối/hủy và không còn nơi nào khác tham chiếu).
- **Chống xóa nhầm khi có thao tác đồng thời**:
  - Điều kiện SQL kiểm tra không còn tham chiếu được gom vào một hàm dùng chung `unreferencedMediaSql()` tại `apps/api/src/media/media-lock.ts` để bước lọc ứng viên và bước đánh dấu xóa không lệch nhau.
  - Bước chọn ứng viên loại sẵn các tệp đang tham chiếu (kể cả yêu cầu cập nhật hồ sơ `PENDING`) để không chiếm chỗ trong lô 100.
  - Bước cập nhật sang `DELETED` chạy trong `prisma.$transaction`: trước tiên khóa các dòng ứng viên bằng `SELECT m."id" FROM "MediaAsset" m WHERE ... FOR UPDATE SKIP LOCKED` (bỏ qua dòng đang bị luồng gắn media giữ khóa `FOR SHARE` hoặc đang được lượt dọn khác xử lý), sau đó chạy `UPDATE "MediaAsset" m SET "status" = 'DELETED', "updatedAt" = now() WHERE m."id" = ANY(<lockedIds>) ... AND <unreferencedMediaSql()> RETURNING m."id"`, dùng cho số đếm và danh sách `ids` trong nhật ký kiểm toán.
- **Xóa object và xóa lại khi lỗi** (`purgeDeletedObjects`):
  - Sau khi đánh dấu, mỗi lượt xóa object gốc và thumbnail của tối đa **300** dòng `DELETED` có `storagePurgedAt IS NULL`, xóa xong thì ghi `storagePurgedAt`. Tệp xóa không được giữ `NULL` và được thử lại ở lượt sau, kể cả tệp do người dùng tự xóa.
  - Chỉ ghi `storagePurgedAt` khi URL tải lên chắc chắn đã hết hạn (10 phút từ `createdAt`), vì trước đó người dùng còn `PUT` lại được.
  - Lỗi 3 tệp liên tiếp thì dừng, coi như Object Storage đang hỏng.
- **Lưu ý hiệu năng**:
  - Subquery kiểm tra `ProfileUpdateRequest` ở trạng thái `PENDING` hiện chưa có index riêng theo cột `status` (bảng hiện chỉ có `@@index([branchId, status])`). Khi lượng bản ghi `ProfileUpdateRequest` tăng lớn, đề xuất bổ sung partial index theo `status = 'PENDING'` (ví dụ `CREATE INDEX ... ON "ProfileUpdateRequest" ("createdAt") WHERE "status" = 'PENDING'`) ở một migration sau (không thay đổi schema/migration trong PR này).
- **Cấu hình chu kỳ (`MEDIA_CLEANUP_INTERVAL_MINUTES`)**:
  - Mặc định **`60` phút**. Đặt **`0`** để tắt lịch chạy nền; lịch cũng tự động không khởi chạy khi `NODE_ENV=test`.
  - Khi chạy nhiều tiến trình API, chỉ một tiến trình dọn tại một thời điểm (`runAsLeader`).
  - Có cờ chống chạy chồng hai lượt nếu lượt trước chưa kết thúc và bắt mọi ngoại lệ ở mức `logger.warn` để không làm sập ứng dụng.
- **Ghi nhật ký kiểm toán (`AuditLog`)**:
  - Khi một lượt dọn có ít nhất 1 tệp bị chuyển sang `DELETED`, hệ thống ghi một bản ghi audit:
    - `actorId`: `null` (tác vụ hệ thống)
    - `action`: `'MEDIA_CLEANUP'`
    - `entityType`: `'MEDIA_ASSET'`
    - `entityId`: `'batch'`
    - `after`: `{ pendingExpired, unreferenced, ids }`
