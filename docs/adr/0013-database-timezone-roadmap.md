# ADR 0013: Chuẩn múi giờ CSDL và lộ trình chuyển `TIMESTAMP(3)` sang `TIMESTAMPTZ(3)`

- **Trạng thái**: Đề xuất — áp dụng quy ước ngắn hạn ngay; lộ trình dài hạn thực hiện sau PR 1C và PR 3B
- **Người đề xuất**: BE-2 (Đặng Đăng Khoa)
- **Ngày lập**: 2026-12-27
- **Liên quan**: [ADR-0002](./0002-account-profile-link-and-roles.md), [database.md](../database.md), PR 2B

## Bối cảnh

Trong schema `public`, Prisma 6 mặc định ánh xạ kiểu `DateTime` thành `TIMESTAMP(3)` (`timestamp without time zone`) và lưu giá trị theo UTC. Trong khi đó, thiết kế tham khảo `docs/sql/tao_csdl_gia_pha_v1_2.sql` dùng `TIMESTAMPTZ`.

Hệ quả thực tế:
- Khi viết raw SQL (`$queryRaw` / `$executeRaw`) so sánh cột `TIMESTAMP(3)` với tham số `Date` (được driver gửi dưới dạng `timestamptz`), PostgreSQL sẽ diễn giải theo múi giờ phiên làm việc (`TimeZone`). Nếu phiên chạy ở `Asia/Ho_Chi_Minh` (UTC+7), các phép so sánh/ghi sẽ bị lệch 7 giờ.
- Để tránh lỗi này, nhiều nơi trong codebase đã phải ép kiểu thủ công sang UTC:
  - `apps/api/src/auth/login-rate-limit.service.ts:11` (`${value}::timestamptz AT TIME ZONE 'UTC'`)
  - `apps/api/src/notifications/email-outbox.service.ts:82` (`${date.toISOString()}::timestamptz AT TIME ZONE 'UTC'`)
  - `apps/api/src/notifications/post-visibility.helper.ts:230` (`${now.toISOString()}::timestamptz AT TIME ZONE 'UTC'`)
  - `apps/api/src/audit/audit-query.service.ts:125,128` (`${fromDate.toISOString()}::timestamp`, `${toDate.toISOString()}::timestamp`)
  - `apps/api/src/reports/engagement-report.service.ts` (`(b."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Ho_Chi_Minh'` và `${periodStart.toISOString()}/${periodEndExclusive.toISOString()}::timestamptz AT TIME ZONE 'UTC'`)
- Ngoài ra, `apps/api/src/media/media-cleanup.service.ts` còn 4 chỗ chưa chuẩn UTC (đã sửa ở PR 1C):
  - Dòng `128`, `158`, `173`: so sánh trực tiếp `m."createdAt" < ${cutoff}` chưa ép kiểu UTC.
  - Dòng `170`: `"updatedAt" = now()` ghi theo múi giờ phiên thay vì UTC (`now() AT TIME ZONE 'UTC'`).
- Một số vị trí khác so sánh trực tiếp giữa hai cột cùng kiểu `TIMESTAMP(3)` trong SQL (ví dụ `invitations.service.ts:388,390`, `audit-query.service.ts:142,144`) nên không phụ thuộc múi giờ phiên.

## Quyết định ngắn hạn (áp dụng ngay trong Đợt 2–3)

1. **Giữ nguyên `TIMESTAMP(3)` lưu UTC** trên toàn bộ 35 model trong giai đoạn PR 2B để:
   - Không gây xung đột merge trên `schema.prisma` và migration với **PR 1C** (`AuditLog`, `Notification`, `MediaAsset`) và **PR 3B** (expression index `Post`).
   - Không làm gãy 4 luồng raw SQL đang ép UTC tường minh và không cần cửa sổ bảo trì rewrite toàn bộ bảng.
2. **Chuẩn hóa cấu hình múi giờ vận hành:**
   - Thêm tham số `options=-c%20TimeZone%3DUTC` vào `DATABASE_URL` (ví dụ `postgresql://...?schema=public&options=-c%20TimeZone%3DUTC`) để ép múi giờ phiên làm việc về UTC (đồng bộ vào `docker-compose.yml` / `.env*` ở PR 5C).
   - **Không** dựa vào `PGTZ=UTC` hay `TZ=UTC`: thực nghiệm trên PostgreSQL 16 cho thấy Prisma vẫn giữ nguyên `TimeZone` của CSDL (ví dụ `Asia/Ho_Chi_Minh`) dù đặt `PGTZ=UTC TZ=UTC`, và container `postgres:16-alpine` đã khởi tạo volume giữ nguyên `TimeZone` trong file cấu hình.
3. **Quy ước viết raw SQL trong giai đoạn này:**
   - Mọi tham số mốc thời gian (`Date`) truyền vào `$queryRaw` / `$executeRaw` để so sánh hoặc ghi vào cột `TIMESTAMP(3)` bắt buộc phải ép UTC tường minh: `(${date.toISOString()}::timestamptz AT TIME ZONE 'UTC')`.
   - **Bàn giao PR 1C (`@Zelrious`):** sửa đủ 4 chỗ trong `apps/api/src/media/media-cleanup.service.ts` — dòng `128`, `158`, `173` (`m."createdAt" < ${cutoff}`) và dòng `170` (`"updatedAt" = now()` → `now() AT TIME ZONE 'UTC'`).
4. **Cột ngày thuần giữ nguyên `@db.Date`:**
   - `MemberProfile.birthDate`, `MemberProfile.deathDate`, `Account.birthDate`, `Relationship.startDate`, `Event.solarDate` biểu diễn ngày lịch (không kèm giờ) nên giữ `@db.Date`, không đổi sang `TIMESTAMPTZ`.

## Lộ trình chuyển sang `@db.Timestamptz(3)` (dài hạn — 1 PR chuyên biệt)

Chỉ thực hiện **sau khi PR 1C và PR 3B đã merge vào `develop`**, gom vào **một PR nguyên tử duy nhất**:

1. **Schema Prisma:** thêm `@db.Timestamptz(3)` cho tất cả cột `DateTime` biểu diễn mốc thời điểm (giữ nguyên `@db.Date` cho các cột ngày thuần nêu trên).
2. **Migration SQL (bảo toàn dữ liệu UTC cũ):**
   - Mọi lệnh đổi kiểu cột **bắt buộc** có mệnh đề `USING "<col>" AT TIME ZONE 'UTC'`:
     ```sql
     ALTER TABLE "<Table>"
       ALTER COLUMN "<col>" TYPE TIMESTAMPTZ(3)
       USING "<col>" AT TIME ZONE 'UTC';
     ```
   - Không dùng `ALTER COLUMN TYPE TIMESTAMPTZ(3)` trần (thiếu `USING`), vì PostgreSQL sẽ diễn giải dữ liệu UTC cũ theo múi giờ phiên (nếu là `Asia/Ho_Chi_Minh` sẽ bị lệch **-7 giờ** vĩnh viễn).
3. **Cập nhật raw SQL trong cùng một PR (bắt buộc):**
   - Gỡ ép kiểu `AT TIME ZONE 'UTC'` và `::timestamp` tại 7 file:
     - `apps/api/src/auth/login-rate-limit.service.ts:11`
     - `apps/api/src/notifications/email-outbox.service.ts:82`
     - `apps/api/src/notifications/post-visibility.helper.ts:230`
     - `apps/api/src/audit/audit-query.service.ts:125,128`
     - `apps/api/src/media/media-cleanup.service.ts` (`toUtcTimestampSql` và `now() AT TIME ZONE 'UTC'`)
     - `apps/api/src/tree/tree.repository.ts` (`listUnplacedProfiles` cursor `createdAt`)
     - `apps/api/src/reports/engagement-report.service.ts` (`queryEngagementRows` biên khoảng `createdAt` và quy đổi `Asia/Ho_Chi_Minh`)
   - Chuyển sang so sánh/ghi trực tiếp bằng `${date.toISOString()}::timestamptz` hoặc tham số `Date`.
   - **Lý do không được tách PR:** nếu đổi cột sang `TIMESTAMPTZ(3)` mà giữ nguyên `AT TIME ZONE 'UTC'` (trả về `timestamp without time zone`), PostgreSQL sẽ gán lại múi giờ phiên khi ép ngược vào `TIMESTAMPTZ(3)` và gây lỗi lệch **-7 giờ ngược dấu** trên phiên `Asia/Ho_Chi_Minh`.
4. **Cửa sổ bảo trì & kiểm chứng trước khi lên production:**
   - `ALTER COLUMN ... TYPE TIMESTAMPTZ(3)` giữ khóa `ACCESS EXCLUSIVE` khi rewrite bảng; chạy trong cửa sổ bảo trì ngắn và sao lưu CSDL trước khi chạy `prisma migrate deploy`.
   - Kiểm chứng trên PostgreSQL 16 thật rằng 4 trigger append-only (`AuditLog`, `ApprovalDecision`, `FundTransaction`, `SupportTicketEntry`) không chặn `ALTER COLUMN TYPE`.
   - Chạy toàn bộ Postgres integration specs, đặc biệt kiểm tra test ép phiên `SET TIME ZONE 'Asia/Ho_Chi_Minh'` tại `apps/api/src/notifications/email-outbox.service.spec.ts:398`.
   - Sau khi chuyển xong, có thể xác nhận mọi `createdAt`/`at`/`nextAttemptAt`/`expiresAt` vẫn trùng khớp chính xác từng mili giây với dữ liệu trước migration.

## Rủi ro nếu không tuân thủ lộ trình

| Rủi ro | Hậu quả | Cách tránh |
| --- | --- | --- |
| Migration thiếu `USING "<col>" AT TIME ZONE 'UTC'` | Lệch -7 giờ toàn bộ mốc thời gian lịch sử trên DB đặt TZ Việt Nam | Bắt buộc review SQL có `USING ... AT TIME ZONE 'UTC'` cho mọi cột |
| Đổi schema tách rời PR gỡ `AT TIME ZONE 'UTC'` | Lệch -7 giờ ngược dấu ở rate-limit, email outbox, audit log | Bắt buộc gộp chung trong 1 PR nguyên tử |
| Chuyển nhầm cột `@db.Date` sang `TIMESTAMPTZ(3)` | Lệch ngày sinh/ngày mất/ngày giỗ do múi giờ | Giữ `@db.Date` cho 5 cột ngày lịch |
