# Nhật ký thay đổi (Changelog)

Tất cả các thay đổi quan trọng của dự án Hệ thống Mạng xã hội nội bộ và Quản lý Cây gia phả dòng họ được ghi nhận tại đây.

---

## [2026-12-29] - Tình trạng 5 quy tắc nghiệp vụ còn mở (B1-11)

- [ADR-0004](docs/adr/0004-open-business-rules.md) ghi rõ điểm nào đã có trong mã, ai đã đồng ý, còn chờ ai và ca kiểm thử tương ứng.
- UC-09 có thêm ca kiểm thử: lỗi giữa chừng thì hoàn tác hết, từ chối chi của dòng họ khác, nhật ký ghi đủ căn cứ, quan hệ và số đời không đổi.
- `docs/setup.md` hướng dẫn nạp dữ liệu mẫu cho đúng CSDL của ứng dụng; trước đây hướng dẫn tạo lược đồ `gia_pha` mà ứng dụng không dùng.

---

## [2026-12-28] - Sao lưu và phục hồi (B1-19)

- `pnpm --filter api backup` sao lưu CSDL cùng ảnh, video, chứng từ vào thư mục hoặc bucket riêng; `backup:restore` phục hồi vào CSDL trống rồi đối chiếu nội dung từng bảng và số dư quỹ. Cách dùng: [docs/backup.md](docs/backup.md).
- Workflow `Sao lưu` chạy mỗi đêm và phục hồi thử bản vừa lưu. **Chưa chạy** cho tới khi nhóm chọn nơi cất và cấu hình theo hướng dẫn.
- PR đổi migration, module media hoặc script sao lưu sẽ tự diễn tập phục hồi trên PostgreSQL 16 và 18.

---

## [2026-12-28] - Triển khai và giám sát bản demo (B1-18)

### Cần làm trên Render sau khi merge

- Đặt `EMAIL_FROM` thuộc tên miền đã xác minh trên Resend, `TRUST_PROXY` và `GOOGLE_CLIENT_ID`; đổi Health Check Path thành `/api/health/live` và Auto-Deploy thành chờ CI đạt. Cách làm: [docs/deployment.md](docs/deployment.md).

### API & Web

- Email khôi phục mật khẩu và email thông báo gửi được qua Resend như mã đăng ký; gói miễn phí của Render chặn cổng SMTP. Gửi lại sau khi mất kết nối không tạo thư trùng.
- Có cả SMTP và `RESEND_API_KEY` mà thiếu `EMAIL_FROM` thì mã đăng ký gửi qua SMTP (trước đây vẫn gửi qua Resend).
- `GET /api/health/live` trả thêm commit đang chạy trên Render; log mỗi yêu cầu có số chặng proxy `forwardedHops`; bỏ header `X-Powered-By`.
- Vercel gửi các header bảo mật như bản nginx; tệp cũ trong `/assets/` không còn thì trả `404` thay vì trang chủ.

### Giám sát

- Workflow `Demo uptime` kiểm tra demo 3 giờ một lần, tự mở và đóng issue khi gián đoạn. `scripts/check-deploy.sh` dùng để kiểm tra sau khi triển khai hoặc quay lại bản cũ.

---

## [2026-12-27] - Docker cho máy chủ thật và kiểm tra tự động (PR 1D)

### Docker

- Thêm image cho máy chủ thật: `apps/api/Dockerfile` (API và image chạy migration) và `apps/web/Dockerfile` (nginx). Cài đúng theo lockfile, không chạy bằng quyền root. Cách dùng: [docs/docker.md](docs/docker.md#image-cho-máy-chủ-thật).
- `docker-compose.yml`: ghim phiên bản Mailpit, MinIO; API chờ tạo xong kho ảnh; thêm kiểm tra tình trạng cho `web`; nhận thêm `WEB_ORIGIN`, `RESEND_API_KEY`, `MEDIA_CLEANUP_INTERVAL_MINUTES`.
- `docker/Dockerfile.dev` cài theo lockfile; sửa mã nguồn không còn phải cài lại thư viện khi build.

### CI

- Build và chạy thử các image khi file Docker, lockfile hoặc migration thay đổi.
- CodeQL trên mọi PR; quét lỗ hổng thư viện khi thư viện đổi và mỗi thứ Hai; Dependabot mỗi tháng.
- GitHub Actions được ghim theo mã commit.

---

## [2026-12-26] - Chốt chặn `CLAN_SETUP_CODE` và `prisma/seed.ts` (PR 2A)

### API & Nghiệp vụ

- `CLAN_SETUP_CODE` chuyển sang fail-closed cho mọi môi trường ngoài `development`/`test` (dùng chung `isDevOrTestEnv()`).
- `prisma/seed.ts` chặn chạy khi `NODE_ENV=production`, đọc `TOTP_ENCRYPTION_KEY` (không fallback `JWT_ACCESS_SECRET`), bỏ hardcode secret RFC mẫu và chỉ tạo TOTP mẫu khi đặt `SEED_TOTP_SECRET` (khai báo trong `.env.example`).
- Đăng ký OTP: trả `503` sớm trước rate-limit khi thiếu kênh gửi; khi gửi lỗi `503`, chỉ hoàn lượt theo email (`reg:mail`) và giữ nguyên giới hạn theo IP (`reg:ip`); cắt khoảng trắng (`trim`) các biến môi trường `NODE_ENV`, `RESEND_API_KEY`, `EMAIL_FROM`, `REGISTER_OTP_DEV_PREVIEW`.

---

## [2026-12-26] - Siết xác thực và lớp HTTP của API (PR 1B)

### Cần làm trước khi triển khai

- Máy chủ thật phải đặt `TOTP_ENCRYPTION_KEY` (từ 32 ký tự, khác `JWT_ACCESS_SECRET`), thiếu thì API không khởi động. Máy phát triển không phải làm gì.

### API & Nghiệp vụ

- `POST /api/auth/totp/setup` bắt buộc `currentPassword`; giao diện hỏi mật khẩu trước khi tạo khóa Google Authenticator. Nhập sai mật khẩu hiện tại 5 lần thì chờ 15 phút, tính chung với đổi mật khẩu.
- Bí mật Google Authenticator dùng khóa mã hóa riêng; dữ liệu cũ tự chuyển sang khóa mới. Mỗi mã 6 số chỉ dùng được một lần, kể cả khi gửi đồng thời.
- `challengeToken` khi đăng ký được mã hóa, không còn đọc được số điện thoại, email và hash mật khẩu.
- Đăng nhập bằng số điện thoại/email không tồn tại tốn thời gian như khi sai mật khẩu, nên không dò được tài khoản qua thời gian phản hồi.
- Lỗi trùng dữ liệu, tham chiếu sai, không tìm thấy và tranh chấp giao dịch trả `409`/`400`/`404` thay vì `500`; nội dung quá lớn trả `413`. Query string không còn nằm trong log lỗi và trường `path`.
- Swagger chỉ mở ở `development`/`test`. `WEB_ORIGIN` nhận nhiều địa chỉ, cách nhau bằng dấu phẩy.
- `JWT_ACCESS_TTL` phải có đơn vị (`15m`, `1h`), sai thì API không khởi động.

---

## [2026-12-26] - Siết đăng ký, đăng nhập Google và khởi động máy chủ (PR 1A)

### Cần làm sau khi kéo mã về

- Thêm `NODE_ENV=development` và `REGISTER_OTP_DEV_PREVIEW=true` vào `apps/api/.env` (Docker: `.env.docker`), rồi chạy `pnpm install`. Thiếu `NODE_ENV` thì API không khởi động và báo rõ cách sửa; Docker Compose mặc định là `development`.

### API & Nghiệp vụ

- Mã xác minh đăng ký được gửi qua SMTP (hoặc Resend nếu có `RESEND_API_KEY`). Không gửi được thì trả `503`, không còn báo thành công. Mỗi email nhận tối đa 5 mã trong 15 phút.
- Hệ thống chưa gửi được tin nhắn SMS, nên trên máy chủ thật người đăng ký phải nhập email; thiếu email trả `400`.
- `devOtp` và mã trong log chỉ có khi `NODE_ENV` là `development`/`test` **và** `REGISTER_OTP_DEV_PREVIEW=true`.
- `challengeToken` không còn cho phép dò ra mã xác minh ở phía người dùng.
- `POST /api/auth/register` (tạo tài khoản không qua mã) chỉ mở ở `development`/`test`, nơi khác trả `403`.
- `POST /api/auth/google` xác minh token bằng `google-auth-library`: đúng `GOOGLE_CLIENT_ID`, email đã xác minh. Chưa đặt `GOOGLE_CLIENT_ID` thì trả `503`. Mỗi IP có tối đa 20 lượt thất bại trong 15 phút.
- API kiểm tra biến môi trường khi khởi động; production bắt buộc có `WEB_ORIGIN` và `JWT_ACCESS_SECRET` ngẫu nhiên từ 32 ký tự.
- Khi tắt máy chủ (`docker stop`, Ctrl+C), API chờ email khôi phục đang gửi, đóng kênh thông báo và kết nối CSDL.

---

## [2026-12-26] - Báo cáo tài chính và đóng góp (B1-16 / UC-34, UC-35)

### API & Nghiệp vụ

- `GET /api/reports/financial`: số dư đầu kỳ, tổng thu, tổng chi, số dư cuối kỳ của từng quỹ; phần do bút toán đảo được tách riêng.
- `GET /api/reports/contributions` và `/items`: tổng đóng góp theo từng cá nhân và từng khoản để đối chiếu; chỉ tính khoản đã xác nhận, chưa bị đảo.
- Cả hai xuất được CSV qua `/export`, có ghi nhật ký (`entityType: 'REPORT'`; Trưởng chi xem được nhật ký của quỹ chi mình, Kỹ thuật viên không xem được). Chỉ người quản lý quỹ xem và xuất được.
- Chưa hỗ trợ nhóm theo hộ gia đình (`400`).

### Tài liệu

- Thêm `docs/reports.md` và [ADR-0012](docs/adr/0012-financial-and-contribution-reports.md) (*Đề xuất — chờ nhóm xác nhận*); cập nhật `docs/architecture.md`.

---

## [2026-12-26] - Mã khởi tạo dòng họ & Khôi phục mật khẩu (UC-03, UC-07)

### CSDL

- Migration `20261226090000_account_session_version`: thêm `Account.sessionVersion`.

### API & Nghiệp vụ

- Khởi tạo dòng họ cần mã `CLAN_SETUP_CODE` đặt ở máy chủ. Môi trường production chưa đặt mã thì không ai khởi tạo được; máy phát triển để trống thì như cũ.
- Thêm `POST /api/auth/forgot-password/request-email`: gửi liên kết đặt lại mật khẩu dùng một lần qua email, không lộ tài khoản có tồn tại hay không.
- Đổi hoặc đặt lại mật khẩu đăng xuất mọi thiết bị khác; `change-password` trả `accessToken` mới cho phiên hiện tại.
- Khôi phục bằng Google Authenticator giới hạn 5 lần sai trong 15 phút và không còn báo tài khoản nào chưa kích hoạt.
- Production không còn chấp nhận token Google giả lập dùng khi phát triển.

### Giao diện

- Trang quên mật khẩu cho chọn email hoặc Google Authenticator; biểu mẫu khởi tạo dòng họ hỏi mã khi máy chủ yêu cầu.

### Tài liệu

- Thêm [ADR-0011](docs/adr/0011-clan-setup-and-password-recovery.md) (*Đề xuất — chờ nhóm xác nhận*).

---

## [2026-12-26] - Gỡ kẹt duyệt yêu cầu của Trưởng họ (UC-13, UC-31)

### API & Nghiệp vụ

- Yêu cầu phả hệ cấp toàn họ do chính Trưởng họ gửi không còn bị kẹt: một Trưởng chi bất kỳ đang hoạt động duyệt hoặc từ chối thay, có thông báo và `reviewedForClanHead: true` trong nhật ký. Trưởng họ vẫn không tự duyệt được (BR-12).
- Trưởng chi đang bị báo mất không tự duyệt, không tự từ chối và không được báo duyệt yêu cầu đó.
- Trưởng chi bị khóa tài khoản không còn được tính là người duyệt: yêu cầu mới của chi đó chuyển lên cấp toàn họ, yêu cầu cũ của Trưởng họ báo đúng khi chưa có người duyệt.
- Trưởng họ góp vào quỹ của chi chưa có Trưởng chi: một Trưởng chi khác xử lý thay. Hai luồng dùng chung `ClanHeadApprovalProxy`.
- Trưởng họ đề nghị thêm cha/mẹ cho gốc cây thì Trưởng chi duyệt được.
- Người duyệt không còn thấy giá trị đề nghị của ngày sinh, tiểu sử, chân dung khi chủ hồ sơ không cho họ xem trường đó.

### Giao diện

- Trang đề nghị phả hệ ghi đúng ai duyệt yêu cầu cấp toàn họ, và hướng dẫn bổ nhiệm Trưởng chi khi chưa có người duyệt.

### Tài liệu

- Thêm [ADR-0010](docs/adr/0010-clan-head-request-review.md) (*Đề xuất — chờ nhóm xác nhận*); cập nhật ADR-0005, ADR-0008, `docs/funds.md`.

---

## [2026-12-25] - Khoản chi, điều chỉnh giao dịch & Kế nhiệm Trưởng họ (B2-11 / UC-32, B2-12 / UC-09)

### API & Nghiệp vụ

- **Khoản chi & điều chỉnh giao dịch (`apps/api/src/funds/`, UC-32 / B2-11):**
  - Thêm `POST /api/fund-transactions/expenses`, `GET /api/fund-transactions/:id`, `GET /api/fund-transactions/:id/history`, `POST /api/fund-transactions/:id/reverse`, `POST /api/fund-transactions/:id/adjust`.
  - Khóa dòng `Fund` (`FOR UPDATE`) trước khi kiểm tra số dư; chặn chi vượt số dư và đảo khoản thu làm âm số dư (`409`); hỗ trợ `Idempotency-Key` chống trừ tiền hai lần khi retry.
  - Bắt buộc người thụ hưởng (`beneficiaryName`) và chứng từ (`FinancialVoucher.mediaAssetId`) cho khoản chi; chặn dùng lại biên lai đóng góp (`409`); cho phép điều chỉnh một bước nối chuỗi dài và tra cứu toàn bộ lịch sử.
- **Kế nhiệm Trưởng họ & điều kiện tiên quyết UC-14 (`apps/api/src/genealogy/`, UC-09 / B2-12):**
  - Mở rộng `PolicyService.isTechSupport(user, clanId?)` (giữ hành vi cũ khi không truyền `clanId`) và thêm loại thông báo `CLAN_HEAD_TRANSFERRED` (`ROLE_ASSIGNMENT`, có gửi email, không lộ `evidenceNote`).
  - Hoàn thiện điều kiện tiên quyết ở UC-14: gỡ chặn ghi nhận qua đời Trưởng họ đương nhiệm (giữ nguyên chặn xóa mềm), thu hồi cả `CLAN_HEAD` khi duyệt `MARK_DECEASED`, định tuyến tới các Trưởng chi đương nhiệm khác người tạo và chặn Trưởng chi duy nhất tự tạo yêu cầu (`409`).
  - Thêm `GET /api/clans/:clanId/succession-context` và `POST /api/clans/:clanId/transfer-clan-head` (`SuccessionService`) hỗ trợ cả luồng đồng thuận > 50% lẫn nhánh ngoại lệ `fallbackNoBranchHeads` khi mẫu số = 0.

### Kiểm thử & Tài liệu

- Bổ sung `expenses.postgres.spec.ts` (T32-1–T32-14, retry, RBAC, chứng từ) và `succession.postgres.spec.ts` (T09-1–T09-20).
- Cập nhật `docs/funds.md`, `docs/notifications.md` và `docs/architecture.md`.

---

## [2026-12-25] - Trưởng chi xử lý đóng góp của Trưởng họ vào quỹ toàn họ (UC-31)

### API & Nghiệp vụ

- Yêu cầu đóng góp của Trưởng họ vào quỹ toàn họ không còn bị kẹt: một Trưởng chi bất kỳ đang hoạt động xác nhận hoặc từ chối thay, có `br10Exception: true` trong nhật ký. Trưởng họ vẫn không tự duyệt được (BR-12).
- Trưởng chi nhận thông báo và xem được yêu cầu cùng biên lai khi đang chờ; xử lý xong thì chỉ người đã xử lý còn xem được.
- Quyền xử lý thay được kiểm tra lại trong transaction, nên đổi Trưởng họ đúng lúc đang duyệt không để lọt quyết định sai thẩm quyền. Không còn cảnh báo "không tìm thấy người duyệt" khi đã có Trưởng chi nhận thay.

### Tài liệu

- Cập nhật [ADR-0008](docs/adr/0008-contributions.md) theo phương án A, `docs/funds.md`, `docs/notifications.md`.

---

## [2026-12-25] - Phiếu hỗ trợ xử lý lỗi dữ liệu (B1-17 / UC-39)

### CSDL

- Migration `20261225120000_support_tickets`: thêm `SupportTicket` và `SupportTicketEntry` (diễn biến chỉ-thêm).

### API & Nghiệp vụ

- Thêm `/api/support-tickets`: thành viên gửi phiếu, Trưởng chi hoặc Trưởng họ xác nhận, Kỹ thuật viên tiếp nhận và xử lý; người gửi, người xác nhận và người xử lý luôn tách bạch.
- Kỹ thuật viên sửa được họ tên, ngày sinh, ngày mất của hồ sơ Đã mất theo phiếu, có giá trị trước/sau và căn cứ trong nhật ký; lịch giỗ được đồng bộ. Không sửa được quan hệ huyết thống, trạng thái sống hoặc dữ liệu quỹ.

### Kiểm thử & Tài liệu

- Bổ sung kiểm thử tích hợp cho phiếu hỗ trợ. Thêm `docs/support.md`, [ADR-0009](docs/adr/0009-support-tickets.md) (*Đề xuất — chờ nhóm xác nhận*); cập nhật tài liệu liên quan.

---

## [2026-12-25] - Gửi và đối chiếu đóng góp (B1-15 / UC-30, UC-31)

### CSDL

- Migration `20261225110000_contribution_and_voucher_media`: thêm `MediaKind.DOCUMENT`, nội dung chuyển tiền và sự đồng ý hiện tên trên `ContributionRequest`, nối `FinancialVoucher` với `MediaAsset`.

### API & Nghiệp vụ

- Thêm `/api/contributions`: gửi yêu cầu kèm biên lai, xác nhận, từ chối có lý do, danh sách ghi nhận đóng góp. Mỗi yêu cầu chỉ sinh một khoản thu, kể cả khi duyệt đồng thời (BR-08, BR-12).
- Media nhận PDF cho chứng từ (`purpose: VOUCHER`). Biên lai đóng góp chỉ người gửi và người quản lý quỹ xem được; chứng từ khoản chi mở cho người xem được quỹ. Chứng từ đang dùng không bị xóa hoặc dọn.
- Thêm thông báo gửi, xác nhận, từ chối đóng góp và sự kiện `funds.contribution.approved`, `funds.contribution.honor-changed` cho bảng tin (B3-17).

### Kiểm thử & Tài liệu

- Bổ sung kiểm thử tích hợp cho đóng góp và chứng từ. Thêm [ADR-0008](docs/adr/0008-contributions.md) (*Đề xuất — chờ nhóm xác nhận*); cập nhật `docs/funds.md`, `docs/media-storage.md`, `docs/database.md`, `docs/architecture.md`.

---

## [2026-12-25] - Thông báo thời gian thực & Thông báo từ bảng tin (B1-20 / UC-27)

### API & Nghiệp vụ

- Thêm `GET /api/notifications/stream` (SSE) và `NotificationStreamService`: chỉ đẩy tín hiệu `{ unreadCount, latestAt }`, một câu truy vấn gộp cho mọi kết nối mỗi 2 giây, tối đa 5 kết nối mỗi tài khoản, đóng luồng khi phiên hết hiệu lực hoặc tài khoản bị khóa. Kênh tắt thì trả `503` để client hỏi định kỳ.
- Bảng tin tạo thông báo khi có bình luận, trả lời và cảm xúc mới (`POST_COMMENTED`, `COMMENT_REPLIED`, `POST_REACTED`, `COMMENT_REACTED`), gộp theo bài hoặc bình luận, không nêu tên người hay trích nội dung. Chỉ gửi cho người còn quyền xem bài.
- Khai báo sẵn `POST_MENTIONED`, `POST_SHARED` và `notifyGroupedInTx` cho nhắc tên (B3-16) và chia sẻ (B3-15).
- Khi đọc thông báo của bài đã ẩn/xóa hoặc ngoài phạm vi, nội dung được che và `refId = null`.
- Tách quy tắc xem bài viết thành `post-visibility.helper.ts`, dùng chung cho bảng tin và thông báo.

### Kiểm thử, Cấu hình & Tài liệu

- Bổ sung kiểm thử tích hợp HTTP và PostgreSQL cho kênh SSE và thông báo bảng tin.
- Thêm biến `NOTIFICATION_STREAM_POLL_MS` vào `.env.example` và `docker-compose.yml`.
- Tạo [ADR-0006](docs/adr/0006-realtime-notifications.md) (*Đề xuất — chờ nhóm xác nhận*) và cập nhật `docs/notifications.md`.

---

## [2026-12-24] - Nối cây ngay khi gia nhập, gốc cây cố định & xếp vị trí hồ sơ chờ (UC-04, UC-05, UC-06, UC-07, UC-16)

### API & Cơ sở dữ liệu

- **Cơ sở dữ liệu & Migration `20261225090000_clan_root_and_join_relation` (`apps/api/prisma/`):**
  - Thêm cột `Clan.rootProfileId` (`String? @unique`, khóa ngoại tới `MemberProfile`, `ON DELETE SET NULL`, quan hệ `ClanRoot`) và backfill từ `AuditLog` (`action = 'INIT_CLAN'`, `after->>'ancestorProfileId'`) chỉ khi hồ sơ tồn tại và cùng `clanId`; dòng họ không có dữ liệu giữ `NULL`. Cập nhật `seed.ts` gán gốc cây cho dòng họ mẫu.
  - Thêm enum `JoinRelationKind` (`CHILD_OF`, `PARENT_OF`, `SPOUSE_OF`, `OTHER`) và 3 cột mới trên `JoinRequest`: `relationKind`, `relativeName`, `relativeProfileId` (khóa ngoại tới `MemberProfile`, `ON DELETE SET NULL`, kèm index `JoinRequest_relativeProfileId_idx`).
- **Xin gia nhập & Khởi tạo dòng họ (UC-04, UC-07):**
  - `POST /api/join-requests` (`CreateJoinRequestDto`): nhận thêm `relationKind?` (bỏ trống xem là `OTHER`) và `relativeName?` (tối đa 120 ký tự, bắt buộc khi `BY_CLAN_CODE` với `CHILD_OF`/`PARENT_OF`/`SPOUSE_OF`); tự lưu `relativeProfileId` khi `BY_ACCOUNT_CODE` và tự ghép `declaredRelation` nếu bỏ trống.
  - `POST /api/clans` (`ClanService.createClan`): luôn gán `Clan.rootProfileId` là Cụ Tổ; hỗ trợ `creator.relationToAncestor` (`CHILD`, `DESCENDANT`, `UNKNOWN`, mặc định `UNKNOWN`) và `creator.intermediates` (tối đa 20 đời trung gian khi `DESCENDANT`, trả `400` nếu thiếu với `DESCENDANT` hoặc gửi kèm `CHILD`/`UNKNOWN`).
- **Duyệt gia nhập & Chuyển cấp (UC-05):**
  - **Thay đổi phá vỡ tương thích:** `POST /api/join-requests/:id/approve` (`ApproveJoinRequestDto`) bắt buộc trường `placement` (`{ mode: 'CONNECT', relation, relativeProfileId }` hoặc `{ mode: 'UNDETERMINED' }`, thiếu trả `400`), trừ khi duyệt liên kết vào hồ sơ có sẵn đã có vị trí trên cây (khi đó bỏ qua `placement`).
  - Nhánh `CONNECT` kiểm tra quyền quản lý chi của người thân (`403` hướng dẫn chuyển lên Trưởng họ nếu ngoài phạm vi), nối quan hệ qua `RelationshipService.applyCreateRelationshipInTx` trong cùng transaction với tạo hồ sơ/liên kết tài khoản/quyết định/nhật ký (khóa `acquireProfileLifecycleLocks` trước `FOR UPDATE` trên `Account` và `MemberProfile`), trả thêm `placement` và `placed` trong response và `AuditLog.after`.
  - Tính đời từ người thân (`computeGenerationFromRelative`, `syncProfileGenerationBeforePlacementInTx`): `CHILD_OF` = đời + 1, `SPOUSE_OF` = cùng đời, `PARENT_OF` = đời − 1 (`< 1` để trống); bỏ qua `generation` client gửi khi tạo hồ sơ mới `CONNECT`; với hồ sơ có sẵn chỉ đặt lại đời khi chưa có quan hệ `active` nào, ngược lại chỉ điền khi đang trống (tăng `version` nếu đổi; giữ nguyên nếu người thân chưa có đời).
  - Bổ sung `POST /api/join-requests/:id/escalate` (bắt buộc `reason`): chuyển yêu cầu gia nhập `PENDING` từ cấp chi lên Trưởng họ (`targetBranchId = null`), ghi `AuditLog` (`ESCALATE_JOIN_REQUEST`) và gửi thông báo loại `JOIN_REQUEST_ESCALATED` (bổ sung trong `notification.types.ts` và `docs/notifications.md`).
  - Chặn duyệt và từ chối bằng phạm vi cũ tại hai chỗ (`JoinService.approveJoinRequest` và `JoinService.rejectJoinRequest`): ràng buộc điều kiện `targetClanId` và `targetBranchId` trong câu `updateMany` nguyên tử (`status = PENDING`), trả `409 Conflict` nếu phạm vi duyệt đã thay đổi (ví dụ vừa được chuyển cấp song song).
- **Cây gia phả & Nối hồ sơ đang chờ (UC-16):**
  - `TreeRepository.resolveClanRootProfileId` & `TreeService.resolveRootProfile`: ưu tiên `rootId` trong query, rồi `Clan.rootProfileId`, cuối cùng mới fallback cách đoán cũ; `RelationshipService.applyCreateRelationshipInTx` tự chuyển `Clan.rootProfileId` sang người cha/mẹ kèm `AuditLog` `CHANGE_TREE_ROOT` khi thêm cha/mẹ cho hồ sơ đang là gốc cây.
  - `GET /api/tree`: trả thêm `viewerPlacement` (`'PLACED' | 'WAITING' | null`); tính `connectedProfiles` và `unconnectedCount` dựa trên gốc dòng họ qua `TreeRepository.getConnectedProfileIds` (Recursive CTE dùng `UNION` theo cả `PARENT_CHILD` và `SPOUSE` `active`, không phụ thuộc `rootId` trong query), đếm mọi hồ sơ không `REMOVED` chưa nối tới gốc (kể cả cụm rời).
  - Bổ sung `GET /api/tree/unplaced` (khai báo trước `:profileId/children`, phân trang cursor): Trưởng họ thấy toàn họ, Trưởng chi thấy chi mình quản lý, người khác và KTV bị chặn `403`.
  - Bổ sung `POST /api/relationships/place` (`ProfileUpdateRequestService.placeProfile`): bắt buộc `reason`, chỉ cho Trưởng họ/Trưởng chi quản lý cả hai hồ sơ, chặn `409` nếu `profileId` đã có vị trí; dùng khóa `branch_head` kiểm tra có Trưởng chi `ACTIVE` khác người gọi cùng chi hay không — Trưởng họ khi không còn ai khác đủ quyền thì đồng bộ đời, nối trực tiếp (`mode: 'DIRECT'`, trả `relationship` và `placed` tính lại gốc sau khi nối), ghi `AuditLog` `PLACE_PROFILE_DIRECT` kèm `placed` và `br12Exception: true`; ngược lại tạo yêu cầu `ADD_RELATIVE` / `CREATE_RELATIONSHIP` (`mode: 'REQUEST', requestId`).

### Giao diện Web (`apps/web/`)

- **Xin gia nhập & Khởi tạo dòng họ (`OnboardingPage`):**
  - Form xin gia nhập hỗ trợ chọn loại quan hệ có cấu trúc (`CHILD_OF`, `PARENT_OF`, `SPOUSE_OF`, `OTHER`) và tên người thân (bắt buộc khi xin theo mã gia phả; tự ẩn khi xin theo mã tài khoản người thân; chọn "Khác" giữ mô tả bằng chữ tối đa 200 ký tự).
  - Form khởi tạo dòng họ bổ sung lựa chọn quan hệ với Cụ Tổ (`CHILD`, `DESCENDANT`, `UNKNOWN`), cho phép thêm/bớt tối đa 20 đời trung gian khi chọn `DESCENDANT` (chỉ gửi `intermediates` với `DESCENDANT`), và để `generation` tùy chọn khi chọn `UNKNOWN`.
- **Duyệt gia nhập & Mời thành viên (`JoinRequestsPage`, `components/Invitations.tsx`):**
  - Hiển thị quan hệ khai báo có cấu trúc trong danh sách và chi tiết yêu cầu.
  - Modal duyệt yêu cầu gia nhập bắt buộc chọn **"Nối vào cây"** (`CONNECT` kèm loại quan hệ, `ProfilePicker` điền sẵn từ yêu cầu và hiển thị đời dự kiến mà không gửi `generation`) hoặc **"Chưa xác định vị trí"** (`UNDETERMINED`); tự ẩn bước này khi hồ sơ có sẵn đã có vị trí theo `GET /tree/unplaced` (đọc đủ mọi trang; giữ nguyên bước chọn nếu chưa tải xong hoặc lỗi).
  - Tải đủ mọi trang hồ sơ cho các bộ chọn (không dừng ở 100 người); với Trưởng chi, bộ chọn người thân chỉ gồm hồ sơ chi mình kèm hướng dẫn chuyển cấp và nút **"Chuyển lên Trưởng họ"** (`POST /join-requests/:id/escalate`), còn Trưởng họ không thấy nút này.
  - Khi Trưởng họ duyệt và chọn **"Tạo hồ sơ mới"**, bổ sung ô chọn **"Chi của hồ sơ mới"** (`join-new-profile-branch`, tải đủ mọi trang chi của dòng họ) gửi `newProfileData.branchId`; chỉ hiện lựa chọn *"Không thuộc chi nào (toàn họ)"* (không gửi `branchId`) khi `targetScope.branchId = null`, mặc định theo chi yêu cầu → chi người thân khi nối cây (kèm gợi ý và giữ nguyên khi đã tự chọn) → toàn họ, đồng thời báo lỗi cạnh ô và chặn gửi khi chưa tải xong hoặc lỗi tải danh sách chi.
  - `SendInvitation`: cảnh báo khi chọn hồ sơ chưa có vị trí trên cây kèm nút mở hộp thoại nối ngay, đồng thời vẫn cho phép gửi lời mời.
- **Trang Cây gia phả & Hộp thoại nối chung (`FamilyTreePage`, `components/genealogy/PlaceProfileDialog.tsx`):**
  - Hiển thị thông báo `"Bạn đã gia nhập, đang chờ xếp vị trí trên cây."` cho thành viên có `viewerPlacement = WAITING`.
  - Hiển thị danh sách **"Chờ xếp vị trí"** cho Trưởng họ / Trưởng chi kèm nút **"Nối vào cây"**, mở `PlaceProfileDialog` dùng chung (`POST /relationships/place`), thông báo phân biệt kết quả `DIRECT` và `REQUEST` và tự động làm mới cả cây lẫn danh sách chờ sau khi nối.
- **API Client & Mock (`lib/genealogy-api.ts`, `lib/tree-api.ts`, `mocks/handlers.ts`):**
  - Đồng bộ đầy đủ kiểu dữ liệu, hàm tải đủ trang (`listAllProfiles`, `listAllUnplacedProfiles`), `escalateJoinRequest`, `placeProfile`, `getUnplacedProfiles` và mô phỏng mock cho các luật 400/403/409 và `DIRECT`/`REQUEST`.

### Tài liệu & Kiểm thử

- Tạo mới [docs/adr/0005-join-tree-placement.md](docs/adr/0005-join-tree-placement.md) (trạng thái *"Đề xuất — chờ nhóm xác nhận"*) ghi nhận 3 quyết định, hai ngoại lệ BR-01, ngoại lệ BR-12 (nêu rõ bế tắc đề nghị cấp họ do Trưởng họ gửi trước đây) và giới hạn hiển thị của sơ đồ cây.
- Bổ sung kiểm thử cho `OnboardingPage`, `JoinRequestsPage`, `FamilyTreePage`, `SendInvitation` và `mocks/handlers`.

### Điều chỉnh sau review

- Chỉ Trưởng họ đổi được gốc cây; Trưởng chi nhận `403`. Khi thêm đời trên gốc đang là đời 1, gốc mới nhận đời 1 và cả dòng họ lùi một đời.
- Không chuyển cấp được yêu cầu gia nhập khi không có Trưởng họ nào khác người gửi (`409`).
- `POST /relationships/place` bắt buộc người thân đã có vị trí trên cây; hộp thoại nối không còn liệt kê hồ sơ đang chờ.
- Nối cụm rời thì điền đời cho các hồ sơ thiếu đời trong cụm; không xóa đời cũ khi không tính được đời mới.
- Trưởng họ nối hồ sơ của một Trưởng chi thì nối trực tiếp, thay vì tạo yêu cầu không ai duyệt được. Duyệt yêu cầu nối hồ sơ chờ tính đời giống nối trực tiếp.
- `POST /join-requests` kiểm tra kiểu và độ dài của `relativeName`, `declaredRelation` với mọi loại quan hệ; không còn trả mã hồ sơ người thân cho người xin gia nhập qua `targetProfileId`.
- `GET /tree/unplaced` trả `400` với con trỏ không hợp lệ. Trưởng chi thấy số hồ sơ chờ nằm ngoài chi mình.

---

## [2026-12-25] - Quỹ và đợt huy động (B1-14 / UC-28, UC-29)

### CSDL

- Migration `20261225100000_fund_and_campaign`: thêm mã, mục đích, `version` cho `Fund`; đối tượng, mục tiêu, `closedAt`, `version` cho `Campaign`; `adjustmentOfId`, `beneficiaryName` và khóa ngoại tự tham chiếu cho `FundTransaction`. `FundTransaction` thành bảng chỉ-thêm, số tiền phải dương, mỗi giao dịch chỉ bị đảo một lần (ADR-0004 mục 3).

### API & Nghiệp vụ

- Thêm `FundsModule`: tạo, sửa, xem quỹ (`/api/funds`) và tạo, sửa, đóng, xem đợt huy động (`/api/campaigns`) theo phạm vi toàn họ hoặc chi.
- Số dư và tiến độ đợt luôn tính từ sổ giao dịch, không nhập tay (BR-09). Thao tác ngoài phạm vi bị từ chối và ghi nhật ký (BR-10).
- Phát sự kiện tạo, sửa, đóng đợt cho bảng tin (B3-17).

### Kiểm thử & Tài liệu

- Bổ sung kiểm thử tích hợp HTTP và PostgreSQL cho quỹ và đợt huy động.
- Thêm `docs/funds.md`, [ADR-0007](docs/adr/0007-funds-and-campaigns.md) (*Đề xuất — chờ nhóm xác nhận*); cập nhật `docs/database.md`, `docs/architecture.md`.

---

## [2026-12-23] - Nhắc sự kiện, Lịch giỗ & Đối chiếu Hủy/Đổi ngày (UC-25, UC-26, UC-27)

### API & Nghiệp vụ

- Mở rộng `NotificationsModule` (`apps/api/src/notifications/`):
  - Bổ sung loại thông báo `EVENT_REMINDER`, `EVENT_CANCELLED`, `EVENT_RESCHEDULED`, `NOTIFICATION_REF_TYPES.EVENT` và tiêu đề email tương ứng (không chứa tên sự kiện).
  - `EmailOutboxService`: bổ sung `registerPreSendCheck(types, check)`, trả về `dedupeKey` trong câu nhận việc SQL, hỗ trợ mã bỏ qua `SKIPPED_EVENT_CHANGED` và `SKIPPED_SCOPE`; mọi dòng `EVENT_*` chưa có bước kiểm tra đăng ký sẽ đi theo nhánh thử lại thay vì gửi. Sửa lỗi nhận nhiều email cùng lúc có từ đợt 1 trong `claimOneEmail` bằng cách chuyển câu nhận việc sang CTE `WITH picked AS MATERIALIZED (...) UPDATE "Notification" AS n ... FROM picked` (tránh kế hoạch `Nested Loop Semi Join` của PostgreSQL đánh giá lại `LIMIT 1 FOR UPDATE SKIP LOCKED` cho từng dòng ngoài).
  - `NotificationService`: che tên động cho thông báo `refType = EVENT` thuộc lịch giỗ của hồ sơ `REMOVED` (`Thông báo về ngày giỗ (Khuyết danh).`) tại `listNotifications` và `markAsRead` mà không sửa CSDL và không phát sinh truy vấn thêm khi trang không có dòng `EVENT` (BR-13).
  - `NotificationService.resolveApproverIds`: lọc chỉ nhận tài khoản `ACTIVE` ngay trong truy vấn vai trò, tự động chuyển sang Trưởng họ nếu Trưởng chi bị khóa (`LOCKED`).
- Tạo mới `EventRemindersModule` (`apps/api/src/event-reminders/`) và đăng ký vào `AppModule`:
  - `event-reminder.types.ts`: cặp hàm tạo/đọc khóa `dedupeScope`/`dedupeKey` bằng regex chặt và các hàm định dạng nội dung nhắc (`T7`/`T1`), hủy, đổi ngày (cắt tên 120 ký tự, bỏ ký tự xuống dòng, không lộ mô tả hay lý do hủy).
  - `EventReminderService` và `resolveEventRecipients`: lịch chạy định kỳ qua `setInterval` + `.unref()` (`EVENT_REMINDER_INTERVAL_MINUTES`, mặc định 60, tắt khi `0` hoặc `NODE_ENV=test`), chạy một lần khi `onApplicationBootstrap`, nhắc từ 07:00 giờ Việt Nam (mốc T-7 và T-1, tối đa 500 người nhận/transaction, cô lập lỗi theo cả dòng họ lẫn từng sự kiện với `eventErrors`, thời hạn transaction `maxWait: 10s, timeout: 30s`), đối chiếu hủy/đổi ngày qua cả `EVENT_DOMAIN_EVENT_BUS` lẫn quét định kỳ 60 ngày có khóa `pg_advisory_xact_lock`, và bước kiểm tra trước khi gửi email (hủy, đổi ngày, quá nửa đêm, thu hẹp phạm vi, hồ sơ `REMOVED`).
  - Hoàn thiện theo góp ý review PR #54: hỗ trợ tài khoản liên kết nhiều dòng họ trong `resolveEventRecipients` (chỉ ưu tiên `MemberProfile.accountId` khi cùng `clanId`, ngược lại dùng `AccountProfileLink` của `clanId`), bổ sung `createdAt` tùy chọn cho `notifyInTx` để giữ thứ tự đơn điệu khi đối chiếu dù lệch đồng hồ, và ngừng xếp hàng/gửi email cho mọi thông báo lịch giỗ có hồ sơ nguồn `REMOVED`.

### Kiểm thử, Cấu hình & Tài liệu

- Bổ sung kiểm thử đơn vị và tích hợp PostgreSQL cho `event-reminder.types`, `EventReminderService`, `EmailOutboxService` và `NotificationController` (BR-13).
- Thêm biến môi trường `EVENT_REMINDER_INTERVAL_MINUTES` vào `.env.example` và `docker-compose.yml` (service `api`).
- Cập nhật `docs/notifications.md` và `docs/architecture.md`.

---

## [2026-12-23] - Hệ thống Thông báo trong ứng dụng & Email Outbox (UC-27 / FR-48)

### CSDL

- Migration `20261223090000_notification_outbox`:
  - Bổ sung trên `Notification`: `dedupeKey` (unique), `attempts` (mặc định `0`), `nextAttemptAt`, `failedAt`, `lastError` (mã lỗi ngắn tối đa 200 ký tự, không chứa email).
  - Thay thế partial index `Notification_email_pending_idx` trên `("nextAttemptAt", "createdAt") WHERE channel = 'EMAIL' AND "sentAt" IS NULL AND "failedAt" IS NULL`, giữ nguyên `Notification_unread_idx`.

### API & Nghiệp vụ

- Tạo module `@Global()` `NotificationsModule` (`apps/api/src/notifications/`):
  - `NotificationService`: `notifyInTx` chống trùng lặp theo `dedupeKey` bằng `createMany({ skipDuplicates: true })`, lọc tài khoản `ACTIVE`, tạo dòng `EMAIL` khi `email = true` và SMTP đã cấu hình; `resolveApproverIds` định tuyến Trưởng chi / Trưởng họ còn hiệu lực theo BR-02 & BR-12.
  - `NotificationController` (`/api/notifications`, `JwtAuthGuard`, hỗ trợ cả tài khoản chưa gia nhập dòng họ): `GET /notifications` (phân trang keyset, parse `unread` đúng chuỗi `"false"`), `GET /notifications/unread-count`, `PATCH /notifications/:id/read` (idempotent, dòng `EMAIL` trả 404), `POST /notifications/read-all`.
  - `MailTransport` (bọc `nodemailer@10.6.11`, chỉ văn bản thuần, `disableFileAccess`/`disableUrlAccess`, timeout kết nối/socket 10s, giới hạn tổng thời gian gửi 60s ném `SMTP_SEND_TIMEOUT` và đóng/bỏ transporter bị treo, xác thực 1 địa chỉ email bằng `isEmail`) và `EmailOutboxService` (nhận và gửi từng dòng một qua `LIMIT 1 FOR UPDATE SKIP LOCKED` tối đa 20 lượt, đồng hồ đơn điệu và ép UTC trong SQL thô để chống lệch múi giờ phiên PostgreSQL, cập nhật có điều kiện theo `{ id, attempts, sentAt: null, failedAt: null }`, tách khối ghi `sentAt` có retry tối đa 3 lần, kiểm tra lại lời mời `INVITATION_RECEIVED` còn `PENDING` trước khi gửi với mã `SKIPPED_STALE`, backoff 1/5/15/60 phút, tối đa 5 lần, xử lý `SKIPPED_RECIPIENT` và `ATTEMPTS_EXHAUSTED`).
- Tích hợp `notifyInTx` ngay sau `audit.log` trong cùng transaction tại `JoinService` (bọc `createJoinRequest` trong `$transaction`), `InvitationsService`, và `ProfileUpdateRequestService` (gồm `MARK_DECEASED` và chuyển cấp lên Trưởng họ). Không thông báo khi hủy yêu cầu/lời mời.

### Kiểm thử & Tài liệu

- Bổ sung kiểm thử đơn vị và tích hợp PostgreSQL cho `MailTransport`, `NotificationService`, `NotificationController`, `EmailOutboxService` và mở rộng ca kiểm thử trong `join.service.spec.ts`, `invitations.service.spec.ts`, `profile-update-request.service.spec.ts`.
- Tạo `docs/notifications.md`, cập nhật `docs/database.md`, `docs/architecture.md`, `.env.example` và `docker-compose.yml`.

---

## [2026-12-22] - Đề xuất quy tắc nghiệp vụ còn mở (B1-11: UC-09, UC-23, UC-32, UC-35, UC-41)

### Tài liệu

- Tạo [ADR-0004](docs/adr/0004-open-business-rules.md) ghi nhận 5 đề xuất quy tắc nghiệp vụ còn mở (kế nhiệm Trưởng họ UC-09, quyền kiểm duyệt của KTV UC-23, chặn chi vượt số dư và bút toán đảo UC-32, báo cáo theo cá nhân chưa gồm hộ gia đình UC-35, xuất/ẩn danh dữ liệu cá nhân UC-41), kèm ràng buộc kỹ thuật theo `schema.prisma`, hệ quả cho các task phụ thuộc, ca kiểm thử tối thiểu và mục câu hỏi còn mở. Toàn bộ 5 điểm mang trạng thái **Đề xuất — chờ nhóm xác nhận**.
- Thêm liên kết tới `docs/adr/0004-open-business-rules.md` trong `docs/architecture.md` và `docs/project-resources.md`.
- Cập nhật ADR-0004 ngày 2026-12-23 theo rà soát của BE-2 (PR #51): điều kiện tiên quyết ở UC-14 cho kế nhiệm Trưởng họ, kiểm tra phạm vi KTV và danh sách chi đồng ý (UC-09); migration ràng buộc quỹ ở `B1-14`, chặn đảo bút toán đảo và điều chỉnh khoản chi một bước (UC-32); chặn Trưởng họ đang đương nhiệm tự xóa dữ liệu (UC-41). Trạng thái 5 điểm không đổi.
- Cập nhật ADR-0004 ngày 2026-12-23 theo góp ý lần 2 của BE-2 (PR #51): xử lý UC-14 khi chỉ có một Trưởng chi, người nhận thông báo và loại thông báo `CLAN_HEAD_TRANSFERRED` kèm email (UC-09); bắt buộc người thụ hưởng (`beneficiaryName`), chuỗi điều chỉnh khoản chi và `ON DELETE RESTRICT` trong migration `B1-14` (UC-32); ghi nhận đề nghị chốt nhánh mẫu số = 0 ở câu hỏi còn mở 1 chờ dẫn nguồn. Trạng thái 5 điểm không đổi.
- Cập nhật ADR-0004 ngày 2026-12-24 theo góp ý lần 3 của BE-2 (PR #51): chuyển trường hợp không còn Trưởng chi nào (mẫu số = 0) từ câu hỏi còn mở thành quyết định đề xuất của UC-09 (nhánh ngoại lệ `fallbackNoBranchHeads`), dẫn nguồn trả lời của khách hàng và thêm ca kiểm thử T09-15 đến T09-19. Trạng thái 5 điểm không đổi.
- Cập nhật ADR-0004 ngày 2026-12-24 theo góp ý lần 4 của BE-2 (PR #51): bổ sung phạm vi người nhận thông báo ở nhánh ngoại lệ UC-09 (mọi thành viên `ACTIVE` trong dòng họ kèm email, trừ Trưởng họ cũ và KTV, không chứa `evidenceNote`), điều kiện chỉ phát `genealogy.member.deceased` khi chuyển hồ sơ từ `ALIVE` sang `DECEASED`, cập nhật T09-15, T09-17 và thêm ca kiểm thử T09-20. Trạng thái 5 điểm không đổi.
- Cập nhật ADR-0004 ngày 2026-12-24 theo góp ý của BE-3 (PR #51): bổ sung điều kiện hồ sơ `ALIVE` khi lấy người nhận thông báo ở nhánh ngoại lệ UC-09 (tránh gửi tới hồ sơ `REMOVED` còn tài khoản `ACTIVE`), nêu rõ các điểm cần cập nhật trong `notification.types.ts` gồm tiêu đề email `getEmailSubject()` cho `CLAN_HEAD_TRANSFERRED`, làm rõ điều kiện tạo email (`email: true` khi có `email` và SMTP đã cấu hình) và cập nhật T09-20. Trạng thái 5 điểm không đổi.

---

## [2026-12-21] - Ràng buộc toàn vẹn CSDL & đồng bộ tài liệu theo Prisma

### CSDL

- Migration `20261221000000_integrity_constraints`:
  - Kiểm tra dữ liệu vai trò hiện có (`DO $$ ... $$`) trước khi tạo index: dừng và báo rõ `clanId`/`branchId` nếu tồn tại >1 `CLAN_HEAD` hoặc >1 `BRANCH_HEAD` đang hiệu lực (`validTo IS NULL`), không tự sửa dữ liệu.
  - Partial unique index `uq_role_clan_head_active`, `uq_role_branch_head_active`: tối đa 1 Trưởng họ hiệu lực / dòng họ và 1 Trưởng chi hiệu lực / chi.
  - Đã **bỏ** index trùng `uq_join_request_pending` vì ràng buộc "mỗi tài khoản tối đa 1 yêu cầu gia nhập `PENDING`" đã có ở `JoinRequest_one_pending_per_requester` (migration `20261214000000_join_request_backfill_unique_and_clan`).
  - Trigger `trg_join_request_status_transition`, `trg_profile_update_request_status_transition`: chỉ cho phép chuyển `PENDING → APPROVED/REJECTED/CANCELLED`.
  - Trigger chỉ-thêm `trg_audit_log_append_only`, `trg_approval_decision_append_only` cho `AuditLog` và `ApprovalDecision` (lối thoát `app.allow_append_only_purge` dùng `set_config(..., true)` chỉ dành cho seed/test).

### API & Kiểm thử

- Cập nhật `apps/api/prisma/seed.ts` dọn bảng chỉ-thêm trong transaction có bật lối thoát trước khi xóa các bảng tham chiếu FK.
- Thêm helper test `apps/api/src/prisma/testing/append-only-purge.ts` (`withAppendOnlyPurge`) và cập nhật các spec tích hợp (`audit-query.service.spec.ts`, `invitations.service.spec.ts`, `join.service.spec.ts`) dọn dữ liệu bảng chỉ-thêm qua helper này.
- Thêm `apps/api/src/prisma/integrity-constraints.spec.ts` kiểm thử toàn bộ ràng buộc toàn vẹn tầng DB.

### Tài liệu & Quản trị repo

- Viết lại `docs/database.md` theo Prisma (nguồn chuẩn ADR-0002, 32 model, 19 enum, 11 migration, đầy đủ partial index/trigger thực tế).
- Cập nhật trạng thái module trong `docs/architecture.md`; đồng bộ các sơ đồ `docs/diagrams/*.drawio`; thêm ghi chú lưu trữ cho `docs/db-review.md` và hai script SQL `gia_pha`.
- Cập nhật nguồn bảng phân công chính thức (`Phân công Project.xlsx`) trong `docs/project-resources.md`, `.agents/rules/project-resources.md` và cập nhật handle GitHub trong `.github/CODEOWNERS`.

---

## [2026-12-21] - Tăng cường bảo mật và dọn dẹp tệp Media (B1-13)

### 1. Kiểm tra chữ ký nội dung video khi xác nhận tải lên
* Bổ sung `StorageClient.getObjectRange(key, start, endInclusive)` đọc dải byte đầu tệp từ Object Storage qua `GetObjectCommand` (`Range: bytes=start-end`).
* Cập nhật `MediaService.completeUpload` cho `MediaKind.VIDEO`: từ chối sớm tệp quá ngắn (`< 8` byte với MP4 hoặc `< 4` byte với WebM mà không gọi `getObjectRange`), đọc tối đa 16 byte đầu (`endInclusive = Math.min(15, actualSize - 1)`) để kiểm tra chữ ký định dạng (`ftyp` tại byte 4–7 đối với `video/mp4`; header EBML `0x1A 0x45 0xDF 0xA3` tại byte 0–3 đối với `video/webm`). Tệp giả mạo bị xóa ngay khỏi Object Storage và trả `400 Bad Request`.

### 2. Chặn xóa tệp media đang được sử dụng & khóa dòng chống xung đột
* Tạo helper dùng chung `apps/api/src/media/media-lock.ts` cung cấp `lockMediaForAttach` (`SELECT ... FOR SHARE`) cùng mệnh đề kiểm tra không còn tham chiếu dùng chung giữa `MediaService` và `MediaCleanupService`.
* Cập nhật `MediaService.deleteMedia`: thực thi trong `prisma.$transaction`, khóa dòng `MediaAsset` bằng `SELECT ... FOR UPDATE`, sau đó kiểm tra tham chiếu tới `accountAvatar`, `profilePortrait`, `attachments` và `ProfileUpdateRequest` trạng thái `PENDING` ở cả hai đường dẫn JSON `proposed.portraitMediaId` lẫn `proposed.profile.portraitMediaId`; chỉ xóa object trên Object Storage sau khi transaction commit.
* Nếu tệp đang được dùng làm ảnh đại diện, ảnh chân dung, đính kèm bài viết/chứng từ hoặc yêu cầu cập nhật hồ sơ đang chờ duyệt, trả `409 Conflict` kèm thông báo hướng dẫn gỡ liên kết trước khi xóa; không đổi trạng thái và không xóa object.
* Cập nhật `AuthService.updateAvatar`: bọc bước kiểm tra và gán `avatarMediaId` trong `prisma.$transaction` dùng `lockMediaForAttach` (`FOR SHARE`) để tuần tự hóa với luồng xóa/dọn, chỉ ký Presigned URL sau khi transaction commit.

### 3. Dọn dẹp tệp media mồ côi tự động (`MediaCleanupService`)
* Triển khai `MediaCleanupService` dọn tệp `PENDING` quá 24 giờ và tệp `READY` quá 24 giờ không còn tham chiếu theo lô tối đa 100 tệp/nhóm; bước đánh dấu xóa chạy trong `prisma.$transaction` bằng khóa dòng `SELECT ... FOR UPDATE SKIP LOCKED` kết hợp câu lệnh SQL nguyên tử `UPDATE ... RETURNING` dùng chung mệnh đề không còn tham chiếu để tránh xóa nhầm khi có thao tác đồng thời.
* Bảo vệ ảnh chân dung đề xuất trong `ProfileUpdateRequest` ở trạng thái `PENDING` theo cả hai đường dẫn `proposed->>'portraitMediaId'` và `proposed->'profile'->>'portraitMediaId'`: chặn xóa `409 Conflict` ở `MediaService.deleteMedia` và loại trừ trong `MediaCleanupService`.
* Ghi nhật ký kiểm toán `MEDIA_CLEANUP` (`entityType: 'MEDIA_ASSET'`, `entityId: 'batch'`) qua `AuditService` mỗi lượt có tệp bị dọn.
* Cấu hình chu kỳ dọn định kỳ qua biến môi trường `MEDIA_CLEANUP_INTERVAL_MINUTES` (mặc định 60 phút, đặt 0 để tắt, tự tắt ở `NODE_ENV=test`, timer dùng `.unref()` và có cờ chống chạy chồng lượt).

### 4. Kiểm thử & Tài liệu
* Mở rộng unit test `apps/api/src/media/media.service.spec.ts` (kiểm chữ ký MP4/WebM hợp lệ, giả mạo & tệp ngắn dưới ngưỡng byte, chặn xóa 409 cho avatar/portrait/attachment và yêu cầu `PENDING` cả dạng phẳng lẫn lồng `proposed.profile.portraitMediaId`) và cập nhật `apps/api/src/auth/auth.avatar.spec.ts`.
* Bổ sung integration test trên PostgreSQL thật `apps/api/src/media/media-cleanup.service.spec.ts` (bao gồm `proposed.profile.portraitMediaId` và kịch bản tuần tự hóa `lockMediaForAttach` với `cleanupOrphans`).
* Tạo tài liệu kỹ thuật lưu trữ media tại `docs/media-storage.md` (gồm quy ước gọi `lockMediaForAttach` khi gắn media) và cập nhật `.env.example`.

---

## [2026-10-29] - Hoàn thiện Module Xác thực (Auth) & Hệ thống Phân quyền (Authorization)

### 1. Đồng bộ CSDL & Dữ liệu mẫu (Dev Seed)
* **CSDL**: Đồng bộ và deploy migration `20261025044238_db_review_fixes` vào PostgreSQL 16 (chạy qua Docker), định hình 29 model và 17 enum chuẩn CSDL v1.2.
* **Seed Script (`apps/api/prisma/seed.ts`)**:
  * Tự động hóa qua lệnh `pnpm prisma db seed`.
  * Khởi tạo **1 Dòng họ mẫu (Option A)**: *"Dòng họ Nguyễn Tộc Đặng Giang"* (`CLAN-NGUYEN-DG`).
  * Khởi tạo 2 Chi nhánh: *"Chi Trưởng"* và *"Chi Thứ"*.
  * Khởi tạo 4 Tài khoản mẫu với mật khẩu Argon2id `Dev@123456`:
    * Trưởng họ (`0901000001` / `truongho@giapha.vn` - `CLAN_HEAD`).
    * Trưởng chi (`0901000002` / `truongchi@giapha.vn` - `BRANCH_HEAD`).
    * Thành viên (`0901000003` / `thanhvien@giapha.vn`).
    * Kỹ thuật viên (`0901000004` / `kythuatvien@giapha.vn` - `TECH_SUPPORT`).
  * Khởi tạo Cây phả hệ đa thế hệ: 12 hồ sơ thành viên từ Đời 1 (Thủy tổ) đến Đời 4.
  * Thiết lập quan hệ Huyết thống (`PARENT_CHILD`) và quan hệ Hôn nhân Dâu/Rể (`SPOUSE`) hiển thị trực tiếp ngang hàng trên cây (Option 1).
  * Khởi tạo Quỹ Khuyến học (số dư ban đầu 15.000.000 VNĐ), bài viết ghim và cấu hình TOTP mã hóa.

### 2. Xác thực đa phương thức (Authentication)
* **Đăng ký nội bộ (UC-01)**: Bắt buộc SĐT (chuẩn hóa đầu số VN `+84/0`), email tùy chọn, băm mật khẩu Argon2id, sinh mã tài khoản duy nhất 8 ký tự.
* **Đăng nhập nội bộ (UC-02)**: Cho phép đăng nhập linh hoạt bằng cả **Số điện thoại** hoặc **Email**.
* **Đổi mật khẩu chủ động (UC-03 / FR-51)**: `POST /auth/change-password` xác minh mật khẩu cũ và cập nhật mật khẩu mới.
* **Bảo mật Google Authenticator (TOTP - CSDL v1.2 §6.2)**:
  * Xây dựng module native RFC 6238 (`apps/api/src/common/totp.ts`).
  * Mã hóa Secret Key hai chiều bằng thuật toán **AES-256-GCM** trước khi lưu vào bảng `TotpCredential`.
  * Chống tấn công phát lại (Anti-Replay Attack) bằng cơ chế kiểm soát `lastTimeStep`.
  * `POST /auth/totp/setup`: Sinh secret Base32 và URI `otpauth://` để frontend render mã QR Code.
  * `POST /auth/totp/verify-setup`: Xác thực mã OTP 6 số lần đầu để kích hoạt TOTP.
* **Quên mật khẩu & Khôi phục quyền truy cập (UC-03)**:
  * `POST /auth/forgot-password/verify-totp`: Xác minh mã OTP 6 số từ Google Authenticator ➔ Cấp `resetToken` bảo mật (hạn 15 phút) lưu trong bảng `PasswordResetRequest`.
  * `POST /auth/reset-password`: Đặt lại mật khẩu mới bằng `resetToken` trong một database transaction.
* **Đăng nhập Google Sign-In (CSDL v1.2 §6.2)**:
  * `POST /auth/google`: Xác thực claim `google_sub` (OpenID Connect).
  * Bắt buộc liên kết số điện thoại trong lần đầu đăng ký, lưu tài khoản với `authType: GOOGLE`, `passwordHash: null`.
  * Hỗ trợ mock token cho dev/test và tích hợp Google tokeninfo API cho production.

### 3. Phân quyền theo Vai trò & Phạm vi (Authorization - NFR-01 / FR-03)
* **Cập nhật `JwtAuthGuard`**: Luôn nạp lại tài khoản, danh sách `profileLinks` và các vai trò còn hiệu lực từ CSDL mỗi request.
* **Decorator `@Roles()` & `RolesGuard`**: Khai báo và chặn truy cập cấp endpoint cho các vai trò `CLAN_HEAD`, `BRANCH_HEAD`, `TECH_SUPPORT`.
* **Công cụ chính sách tập trung `PolicyService`**:
  * `isLinkedMember`: Chặn người dùng chưa duyệt gia nhập truy cập dữ liệu nội bộ (403 Forbidden).
  * `canManageBranch`: Trưởng họ quản lý mọi chi; Trưởng chi chỉ quản lý chi của mình.
  * `canManageMember`: Trưởng họ quản lý mọi hồ sơ (kể cả nút gốc Thủy tổ); Trưởng chi chỉ quản lý hồ sơ thuộc chi mình.
  * `canManageFund`: Phân quyền quỹ toàn họ vs quỹ chi.
  * `canModeratePost`: Kiểm duyệt bài viết theo phạm vi dòng họ / chi.

### 4. Kiểm thử & Môi trường
* Cấu hình file môi trường `apps/api/.env` kết nối PostgreSQL Docker port 5433 và khóa `JWT_ACCESS_SECRET`.
* Đạt 100% Passed trên toàn bộ 24 ca kiểm thử tự động (Unit test + Integration test):
  * `phone.spec.ts` (2 tests)
  * `totp.spec.ts` (5 tests)
  * `policy.service.spec.ts` (10 tests)
  * `auth.service.spec.ts` (7 tests)
* Biên dịch TypeScript `tsc --noEmit` thành công không cảnh báo.


### 4. Cơ sở hạ tầng Backend & Tiêu chuẩn API (Tasks BE-1: B1-00 -> B1-05)
* **Audit Trail tập trung (AuditService - FR-46)**:
  * Phương thức log({ actorId, action, entityType, entityId, before, after, tx }).
  * Đảm bảo nguyên tắc không bao giờ ném ngoại lệ làm gián đoạn luồng nghiệp vụ.
  * Hỗ trợ Prisma transaction client (tx) để cùng commit trong một giao dịch nguyên tử (NFR-07).
* **Bộ lọc ngoại lệ toàn cục (HttpExceptionFilter - NFR-08)**:
  * Chuẩn hóa mọi phản hồi lỗi về định dạng JSON nhất quán { statusCode, error, message, timestamp, path }.
  * Phục vụ trực tiếp cho frontend kit pi.ts.
* **Chuẩn phân trang Cursor (CursorPaginationDto & PaginatedResult<T>)**:
  * Định dạng { items, nextCursor } và tài liệu hướng dẫn quy ước tại docs/api-conventions.md.
* **Hoàn thiện hợp đồng GET /auth/me & Bảo vệ Brute-force (B1-05)**:
  * Bổ sung clanId, accountCode, phone, email, status, profileLinks, 
oles vào response của /auth/me.
  * Giới hạn tần suất đăng nhập (Rate Limiting / Brute-force protection): Tự động chặn và trả HTTP 429 (Too Many Requests) sau 5 lần thử sai liên tiếp trong 15 phút.
  * Kiểm tra tài khoản bị khóa (status = LOCKED): Ngăn chặn đăng nhập và trả thông báo rõ ràng; đồng thời JwtAuthGuard từ chối token ngay lập tức ở request kế tiếp khi tài khoản bị khóa giữa chừng (NFR-02).
* **Quy trình & CI/CD (.github)**:
  * Thiết lập GitHub Actions CI (.github/workflows/ci.yml), CODEOWNERS phân công theo bảng trách nhiệm nhóm, và mẫu Pull Request (pull_request_template.md).
* **Hồ sơ Thiết kế OOAD (Biểu mẫu OOAD_Nhóm 7.xlsx)**:
  * Cập nhật sheet P3D_01_CRC_ThietKeLop với toàn bộ 22 lớp thực thể (CL-01 đến CL-22) từ hồ sơ phân tích phả hệ.

### 5. Quản lý Yêu cầu Gia nhập & Liên kết Hồ sơ Phả hệ (Tasks BE-1: B1-06, B1-07, B1-08)
* **Gửi yêu cầu xin gia nhập (POST /api/join-requests - UC-04 / B1-06)**:
  * Hỗ trợ 2 phương thức: theo mã gia phả (BY_CLAN_CODE) hoặc theo mã tài khoản người thân (BY_ACCOUNT_CODE).
  * Phân biệt rõ thông báo lỗi giữa mã gia phả và mã tài khoản người thân không tồn tại.
  * Chặn yêu cầu gia nhập của tài khoản đã liên kết trong dòng họ hoặc tự nhập mã tài khoản của chính mình.
  * Chặn yêu cầu trùng lặp khi người dùng đang có một yêu cầu ở trạng thái Chờ duyệt (PENDING).
  * Tự động định tuyến người duyệt theo quy tắc nghiệp vụ BR-02: Chi chưa có Trưởng chi thì tự động chuyển tiếp lên Trưởng họ.
* **Quản lý hàng đợi & Xử lý yêu cầu (GET /api/join-requests, POST /api/join-requests/:id/reject, POST /api/join-requests/:id/cancel - UC-05, FR-52 / B1-07)**:
  * Lấy danh sách hàng đợi yêu cầu theo phạm vi: Trưởng họ xem toàn bộ dòng họ, Trưởng chi chỉ xem chi nhánh được phân công (NFR-01). Khách và thành viên thường bị chặn 403 Forbidden.
  * Người gửi yêu cầu có thể tự hủy yêu cầu của mình khi còn ở trạng thái PENDING (FR-52).
  * Từ chối yêu cầu gia nhập bắt buộc phải có lý do từ chối (BR-12 / UC-05).
  * Quy tắc BR-12: Người duyệt bắt buộc phải khác người tạo yêu cầu (approverId !== requesterId).
  * Chống xung đột đồng thời (Race condition / Concurrency): Cơ chế cập nhật có điều kiện status = PENDING trong database transaction đảm bảo nếu đồng thời hủy và duyệt thì chỉ duy nhất một bên thành công.
* **Phê duyệt & Liên kết hồ sơ phả hệ (POST /api/join-requests/:id/approve - UC-05 / B1-08)**:
  * Hỗ trợ liên kết với hồ sơ có sẵn chưa có chủ hoặc tự động tạo hồ sơ mới khi người dùng chưa có trên cây.
  * Kiểm tra xung đột liên kết BR-05 (1 tài khoản chỉ gắn 1 hồ sơ trong họ, 1 hồ sơ chỉ thuộc 1 tài khoản).
  * Thực hiện toàn vẹn trong một giao dịch cơ sở dữ liệu (prisma.): Cập nhật trạng thái APPROVED, tạo ApprovalDecision, cập nhật MemberProfile.accountId, tạo bản ghi bảng nối AccountProfileLink (CSDL v1.2 §3.5), và ghi nhật ký kiểm toán qua AuditService (FR-46).
  * Sau khi duyệt thành công, endpoint GET /api/auth/me của người dùng phản ánh ngay lập tức profileId, clanId và profileLinks.
