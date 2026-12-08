# ADR 0002: Liên kết Tài khoản ↔ Hồ sơ, Phạm vi Dòng họ & Vai trò (RoleType)

- **Trạng thái**: Chấp thuận (Bản đầu / Sprint 0–2)
- **Người đề xuất**: BE-1 (Huỳnh Long Bảo Khanh)
- **Liên quan**: `schema.prisma`, `JwtAuthGuard`, `PolicyService`, `JoinService`, `docs/db-review.md`

---

## Bối cảnh

Trong quá trình rà soát tài liệu thiết kế (CRC, OOAD) và schema CSDL v1.2, nhóm phát hiện các điểm chưa thống nhất cần chốt sớm để BE-1, BE-2, BE-3 và FE-1, FE-2 triển khai đồng bộ:

1. **Phạm vi bản đầu**: Hệ thống phục vụ 1 dòng họ hay nhiều dòng họ?
2. **Nguồn chân lý của schema**: `apps/api/prisma/schema.prisma` (kèm migrations) hay `scripts/khoi_tao_database.sql`?
3. **Liên kết Tài khoản ↔ Hồ sơ phả hệ**: Đang tồn tại đồng thời cột `MemberProfile.accountId` (1-1) và bảng trung gian `AccountProfileLink` (N-N).
4. **Vai trò thành viên thường (`MEMBER`)**: Trong tài liệu CRC có nhắc tới "gán vai trò MEMBER", nhưng enum `RoleType` trong schema chỉ gồm `CLAN_HEAD`, `BRANCH_HEAD`, `TECH_SUPPORT`.

---

## Quyết định

### 1. Phạm vi bản đầu: 1 dòng họ, mọi truy vấn vẫn lọc theo `clanId`
- Bản đầu (Sprint 0–2) vận hành với **1 dòng họ**.
- Tuy nhiên, mọi truy vấn nghiệp vụ và kiểm tra quyền trong `PolicyService` / `GenealogyService` / `TreeService` / `FeedService` **vẫn bắt buộc lọc theo `clanId`** để sẵn sàng mở rộng đa dòng họ về sau mà không phải viết lại kiến trúc.

### 2. Nguồn chân lý của CSDL: `schema.prisma` và Prisma Migrations
- `apps/api/prisma/schema.prisma` và thư mục `apps/api/prisma/migrations/` là **nguồn chân lý duy nhất** cho cấu trúc CSDL (theo `docs/db-review.md`).
- Các script SQL thuần (nếu có) chỉ mang tính tham khảo.
- Mọi Pull Request thay đổi `schema.prisma` bắt buộc có **ít nhất 2 người review** (BE-1 và BE-2).

### 3. Liên kết Tài khoản ↔ Hồ sơ: Dùng `MemberProfile.accountId` cho bản đầu, giữ `AccountProfileLink` cho tương lai
- `JwtAuthGuard` và `GET /api/auth/me` sử dụng `MemberProfile.accountId` làm liên kết chính để xác định `profileId` và `clanId` trong bản đầu.
- Khi duyệt gia nhập (`JoinService.approveJoinRequest`), hệ thống cập nhật **cả** `MemberProfile.accountId` và tạo bản ghi tương ứng trong `AccountProfileLink` để dữ liệu nhất quán khi mở rộng hỗ trợ nhiều dòng họ sau này.

### 4. `RoleType` không có `MEMBER`
- `RoleType` chỉ gồm 3 vai trò quản trị/kỹ thuật:
  - `CLAN_HEAD`: Trưởng họ (quản lý toàn họ và mọi chi).
  - `BRANCH_HEAD`: Trưởng chi (chỉ quản lý chi được phân công).
  - `TECH_SUPPORT`: Kỹ thuật viên hệ thống (không có hồ sơ phả hệ, không có quyền truy cập/sửa dữ liệu nghiệp vụ dòng họ).
- **Thành viên thường** không phải là một giá trị trong `RoleType`, mà được xác định bởi trạng thái **tài khoản đã liên kết với một `MemberProfile`** (`user.profileId !== null`).
- Tài khoản chưa có hồ sơ (`user.profileId === null`) khi gọi các API dữ liệu nội bộ sẽ bị `PolicyService.assertMember()` / `assertLinkedMember()` từ chối với HTTP `403 Forbidden`.
