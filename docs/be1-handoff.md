# Tài liệu Bàn giao & Hợp đồng Nền tảng Backend (BE-1)

- **Người phụ trách**: Huỳnh Long Bảo Khanh (`BE-1`)
- **Phạm vi**: Sprint 0, Sprint 1 (`B1-05`), Sprint 2 (`B1-06`, `B1-07`, `B1-08`)
- **Nhánh tích hợp**: `develop`
- **Bảng phân công chính thức**: [docs/project-resources.md](./project-resources.md) ([Google Sheets](https://docs.google.com/spreadsheets/d/1MncHoCpJvd4tp0uGFFiehhDrRRwHQqum/edit?gid=1428512053#gid=1428512053))

---

## 1. Trạng thái hoàn thành các task BE-1

| Mã | Nội dung | Trạng thái | Tệp chính |
| :--- | :--- | :--- | :--- |
| `B1-00` | Rà soát mã UC & hoàn thiện các sheet trong `Biểu mẫu OOAD_Nhóm 7.xlsx` | **Xong** | `CHANGELOG.md`, `docs/adr/0002-account-profile-link-and-roles.md` |
| `B1-01` | `PolicyService` (phân quyền theo vai trò & phạm vi chi, chặn `TECH_SUPPORT` & chưa có hồ sơ, hỗ trợ `clanId` theo ADR-0002) | **Xong** | `apps/api/src/auth/policy.service.ts`, `policy.service.spec.ts` |
| `B1-02` | `AuditService` (`log({ actorId, action, entityType, entityId, before, after, reason, tx })`, không ném lỗi) | **Xong** (`@Global()` module) | `apps/api/src/audit/audit.service.ts`, `audit.module.ts` |
| `B1-03` | `.github`: CI workflow, PR template, `CODEOWNERS` | **Xong** (đã merge PR #10) | `.github/workflows/ci.yml`, `.github/CODEOWNERS`, `.github/pull_request_template.md` |
| `B1-04` | Chuẩn API: `HttpExceptionFilter`, phân trang cursor, tài liệu quy ước | **Xong** | `apps/api/src/common/http-exception.filter.ts`, `pagination.dto.ts`, `docs/api-conventions.md` |
| `B1-05` | Hoàn thiện Auth: `GET /api/auth/me` (`profileId`, `clanId`, `profileLinks`, `roles[]`), `POST /api/auth/logout` thu hồi JWT bền vững trên PostgreSQL (`RevokedToken`), rate-limit atomic + TTL theo SĐT/Email/IP (`LoginRateLimit`), Swagger DTO, test `LOCKED` và email trống | **Xong** | `apps/api/src/auth/auth.controller.ts`, `auth.guard.ts`, `auth.service.ts`, `token-revocation.service.ts`, `login-rate-limit.service.ts`, `dto.ts`, `auth.service.spec.ts` |
| `B1-06` | `POST /api/join-requests` (mã gia phả / mã tài khoản, lưu bền vững `targetBranchId`, chặn trùng, chặn KTV, định tuyến BR-02) + `GET /api/join-requests/me` | **Xong** | `apps/api/src/join/join.service.ts`, `join.controller.ts`, `join.service.spec.ts` |
| `B1-07` | `GET /api/join-requests` (lọc theo quyền + `targetBranchId` + `status`/`clanId`/`branchId`), `POST /:id/approve`, `/reject`, `/cancel` (atomic `PENDING`, chống race condition đồng thời, siết phạm vi chi NFR-01) | **Xong** | `apps/api/src/join/join.service.ts`, `join.service.spec.ts` |
| `B1-08` | Liên kết hồ sơ khi duyệt gia nhập: bắt buộc chọn đúng một phương án hợp lệ (`profileId` hoặc `newProfileData` đầy đủ, không đoán mặc định), gọi `ProfileService.createUnlinkedProfile()` (`B2-05`), đồng bộ `MemberProfile.accountId` + `AccountProfileLink`, ghi audit, kiểm chứng `/auth/me` | **Xong** | `apps/api/src/join/join.module.ts`, `join.service.ts`, `join.service.spec.ts` |
| `B1-19` | Sao lưu CSDL và tệp, phục hồi có đối chiếu, diễn tập tự động | Xong phần mã; chờ nơi cất bản sao lưu để bật lịch | `apps/api/scripts/backup/`, `.github/workflows/backup.yml`, `docs/backup.md` |

---

## 2. Hợp đồng & Cách sử dụng cho các thành viên khác

### Dành cho BE-2 và BE-3 (NestJS Modules & Services)

1. **Bảo vệ endpoint & lấy thông tin người dùng**:
   - Import `AuthModule` vào module nghiệp vụ (`GenealogyModule`, `TreeModule`, `FeedModule`). Module mà `AuthModule` cũng dùng tới (`MediaModule`, `AuditModule`, `NotificationsModule`) thì import `AuthGuardsModule` để không tạo vòng phụ thuộc; không dùng `forwardRef`.
   - Gắn `@UseGuards(JwtAuthGuard)` và `@ApiBearerAuth()` lên controller/route.
   - Dùng `@CurrentUser() user: AuthUser` để lấy `{ id, accountCode, phone, email, status, profileId, clanId, profileLinks, roles }`.

2. **Kiểm tra quyền (`PolicyService`)**:
   - Inject `PolicyService` (đã export từ `AuthModule`):
     - `assertMember(user, clanId?)` / `assertLinkedMember(user, clanId?)`: Bắt buộc đã có hồ sơ (`403` nếu chưa liên kết hoặc là `TECH_SUPPORT`).
     - `isClanHead(user, clanId?)` / `canManageClan(user, clanId?)`
     - `isBranchHead(user, branchId)`
     - `canManageBranch(user, clanId, branchId)` / `assertCanManageBranch(user, clanId, branchId)`
     - `canManageMember(user, memberClanId, memberBranchId)` / `assertCanManageMember(...)`
     - `canManageFund(user, fundClanId, fundBranchId)`
     - `canModeratePost(user, postClanId, postBranchId, authorAccountId)`

3. **Ghi nhật ký kiểm toán (`AuditService`)**:
   - `AuditModule` đã gắn `@Global()`, chỉ cần inject `AuditService` ở bất kỳ service nào.
   - Hỗ trợ truyền `tx` (`Prisma.TransactionClient`) để ghi nguyên tử cùng giao dịch nghiệp vụ; `AuditService.log()` **không bao giờ ném lỗi**.

4. **Chuẩn lỗi & phân trang**:
   - `HttpExceptionFilter` toàn cục trả về `{ statusCode, error, code, message, timestamp, path }` (xem `docs/api-conventions.md`).
   - Dùng `CursorPaginationDto` và `PaginatedResult<T>` từ `apps/api/src/common/pagination.dto.ts`.

### Dành cho FE-1 và FE-2

- **Swagger UI**: `http://localhost:3000/api/docs`.
- **`GET /api/auth/me`**: Trả về `{ id, accountCode, phone, email, status, profileId, clanId, profileLinks, roles }`.
- **`POST /api/auth/logout`**: Thu hồi JWT hiện tại ngay ở server (`FR-02` / `NFR-02`); gửi lại token đó ở request kế tiếp sẽ trả `401`.
- **Join Requests (`/api/join-requests`)**:
  - `POST /api/join-requests`: Gửi yêu cầu gia nhập (`BY_CLAN_CODE` hoặc `BY_ACCOUNT_CODE`). Bắt buộc gửi `declaredRelation` không rỗng cho cả hai phương thức (quan hệ với người thân theo `FR-04` khi dùng `BY_ACCOUNT_CODE`, vai vế/vị trí đề nghị theo `FR-05` khi dùng `BY_CLAN_CODE`). Với `BY_ACCOUNT_CODE`, nếu `branchId` hoặc `targetProfileId` thuộc chi khác với chi của người thân thì yêu cầu liên chi được định tuyến lên Trưởng họ (`BR-02`, `targetBranchId = null`).
  - `GET /api/join-requests/me`: Lấy danh sách yêu cầu gia nhập của chính người dùng đang đăng nhập (kèm `routing` và `decision` / lý do từ chối) phục vụ màn hình Onboarding (`F1-04`) và trang theo dõi trạng thái (`F1-07`).
  - `GET /api/join-requests?status=&clanId=&branchId=`: Hàng đợi duyệt theo phạm vi cho Trưởng họ / Trưởng chi (`F1-08`).
  - `POST /api/join-requests/:id/approve`: Duyệt & liên kết hồ sơ có sẵn (`profileId`) hoặc tạo mới (`newProfileData`).
  - `POST /api/join-requests/:id/reject`: Từ chối (bắt buộc `reason`).
  - `POST /api/join-requests/:id/cancel`: Người gửi tự hủy khi còn `PENDING` (`FR-52`).

### Vận hành: kiểm tra sống và log

- `GET /api/health/live`: tiến trình còn chạy, không hỏi CSDL; trên Render có thêm `commit` đang chạy. `GET /api/health/ready`: CSDL trả lời trong 2 giây, ngược lại `503`. `GET /api/health` giữ lại, giống `ready`.
- Mỗi phản hồi có header `x-request-id`. Khi `NODE_ENV` không phải `development`/`test`, log là JSON từng dòng, có `requestId` và một dòng tổng kết cho mỗi yêu cầu (`route` là mẫu đường dẫn, không có mã thật; `forwardedHops` là số chặng proxy, dùng để chọn `TRUST_PROXY`). Triển khai và quay lại bản cũ: [deployment.md](./deployment.md).
- Tác vụ nền mới nếu không cần chạy ở mọi tiến trình API thì bọc bằng `runAsLeader` (`apps/api/src/common/leader-lock.ts`). Hàng đợi email không dùng vì đã nhận từng thư bằng `SKIP LOCKED`.

### Vận hành: IP client cho giới hạn đăng nhập (`NFR-02`)

- API không tự đọc header `X-Forwarded-For`; IP dùng cho giới hạn đăng nhập là `req.ip` của Express.
- Biến môi trường `TRUST_PROXY` (xem `.env.example`): để trống khi API nhận kết nối trực tiếp; khi chạy sau reverse proxy thì đặt số hop (vd `1`) hoặc đúng IP/dải IP proxy tin cậy (vd `loopback`, `172.30.0.20`). Giá trị `true` bị từ chối vì cho phép giả mạo IP.
- Trong Docker Compose (`docker-compose.yml`), Vite proxy (`apps/web/vite.config.ts`) bật `xfwd: true` để chuyển tiếp `X-Forwarded-For`, container `web` được gắn IP cố định (`WEB_PROXY_IP`, mặc định `172.30.0.20`) trên mạng `app_net` (`DOCKER_SUBNET`, mặc định `172.30.0.0/24`), và `api` cấu hình `TRUST_PROXY=172.30.0.20` để chỉ tin đúng proxy `web`. Nhờ vậy mỗi IP client thật có bộ đếm rate-limit riêng (20 lần sai / 15 phút) và kết nối trực tiếp tới cổng API không thể giả mạo `X-Forwarded-For`.
