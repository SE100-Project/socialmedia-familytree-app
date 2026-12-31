# Kiến trúc & phân công

## Phân lớp (khớp DD-01, DD-06 của nhóm)
```
Web (React)  ──REST/JSON──▶  Controller  ▶  Service (nghiệp vụ, phân quyền theo phạm vi)  ▶  Prisma/Repository  ▶  PostgreSQL
                                   │                       └─▶ AuditService (FR-46)  └─▶ NotificationService (FR-48)
                          Scheduler (cron): giỗ tự động, nhắc sự kiện, gửi email outbox
```

## Ánh xạ use case → module (`apps/api/src/<module>`)
| Module | Use case | Trạng thái |
|---|---|---|
| `auth` | UC-01, 02, 03, 41 | đã có: đăng ký (kèm `displayName`, `gender`, `birthDate`), đăng nhập (SĐT/email, Google), đăng xuất thu hồi token, đổi mật khẩu (đăng xuất thiết bị khác), TOTP, khôi phục mật khẩu bằng TOTP hoặc email ([ADR-0011](./adr/0011-clan-setup-and-password-recovery.md)) |
| `join` + `invitations` (yêu cầu/lời mời gia nhập, liên kết hồ sơ) | UC-04, 05, 06 | đã có: yêu cầu gia nhập & duyệt/liên kết hồ sơ (UC-04, 05) và lời mời gia nhập (`invitations`, UC-06) |
| `genealogy` (dòng họ, chi, hồ sơ, quan hệ, yêu cầu cập nhật, qua đời, chuyển quyền) | UC-07–15 | đã có: dòng họ, chi, hồ sơ, quan hệ, kế nhiệm Trưởng họ (UC-09), yêu cầu cập nhật phả hệ & ghi nhận qua đời (UC-07–14); lịch giỗ tự động (UC-15) ở module `events` |
| `tree` (đọc cây, tra cứu, chi tiết hồ sơ; CTE) | UC-16, 17, 18, 37 | đã có: API đọc cây (Recursive CTE), tìm kiếm và chi tiết hồ sơ theo phạm vi (UC-16, 17, 18) |
| `feed` (bài, bình luận, cảm xúc, ghim, kiểm duyệt) | UC-19–24, 38 | đã có nền tảng bài viết, bình luận, cảm xúc (`FeedService`) |
| `media` (tải lên & quản lý ảnh/video nội bộ) | NFR-08 (dùng chung) | đã có nền tảng media/ảnh (`MediaAsset`, avatar, chân dung, đính kèm — PR #44, #45) |
| `events` + `notifications` + `event-reminders` | UC-25, 26, 27 (+ UC-15 sinh giỗ) | đã có `events` (quản lý sự kiện, lịch âm/dương Việt Nam, sinh giỗ tự động UC-15), `notifications` (UC-27 / FR-48: thông báo trong app + email outbox — xem `docs/notifications.md`) và `event-reminders` (nhắc sự kiện/lịch giỗ mốc T-7/T-1, đối chiếu hủy/đổi ngày, kiểm tra trước khi gửi email và che tên BR-13) |
| `funds` | UC-28–33 | đã có quỹ, đợt huy động, đóng góp và khoản chi/đảo/điều chỉnh (UC-28–32) — xem [funds.md](./funds.md); chưa có sổ thu chi tổng hợp (UC-33) |
| `reports` | UC-34, 35, 36 | đã có báo cáo tài chính theo quỹ, đóng góp theo cá nhân và nhân khẩu/biến động theo phạm vi, xuất CSV (UC-34, 35, 36) — xem [reports.md](./reports.md); chưa có nhóm theo hộ gia đình |
| `audit` + `support` | UC-39, 40 | đã có `AuditService` ghi nhật ký chỉ-thêm và API tra cứu nhật ký (`AuditQueryService`, UC-40 — PR #23); `support`: phiếu hỗ trợ và sửa hồ sơ Đã mất theo phiếu (UC-39) — xem [support.md](./support.md) |

Thứ tự gợi ý (theo mức ưu tiên "Bắt buộc" ở P2_05): **auth → genealogy + join + tree + audit → feed + events/notifications → funds + reports**.
Lát cắt dọc đầu tiên nên là *UC-07 Khởi tạo phả hệ → UC-08 → UC-10 → UC-16 xem cây*: chạm đủ DB, phân quyền, audit và UI cây, giúp lộ rủi ro sớm.

## Phân công gợi ý cho 5 người (chia theo module dọc, mỗi người làm cả BE+FE)
| TV | Phụ trách | Use case |
|---|---|---|
| 1 | Danh tính, phân quyền, gia nhập, audit nền | UC-01–06, 09, 40, 41 |
| 2 | Phả hệ — ghi (tạo/sửa/duyệt/qua đời) | UC-07, 08, 10–15 |
| 3 | Phả hệ — đọc & UI cây, báo cáo nhân khẩu, layout/UI kit chung | UC-16–18, 36, 37 |
| 4 | Bảng tin, sự kiện, thông báo, lịch âm | UC-19–27, 38 |
| 5 | Quỹ, báo cáo tài chính, hỗ trợ kỹ thuật | UC-28–35, 39 |
Đây chỉ là đề xuất — nhóm tự chốt theo thế mạnh. Điền `CODEOWNERS` sau khi chốt.

## Nguyên tắc phân quyền (NFR-01) — nơi dễ sai nhất
- Quyền = `RoleAssignment` (loại + phạm vi chi/họ), không suy từ quan hệ huyết thống.
- Mỗi Service nhận `AuthUser` và kiểm `phạm vi` của **đối tượng bị tác động** (chi của hồ sơ/bài/quỹ), không chỉ kiểm vai trò.
- Nên tập trung vào một `PolicyService` (ví dụ `canManageBranch(user, branchId)`) để tránh mỗi nơi tự viết một kiểu, và viết test bảng cho nó trước.
- Chưa duyệt gia nhập ⇒ không có `MemberProfile` ⇒ mọi API dữ liệu nội bộ trả 403.
- Duyệt: người duyệt ≠ người tạo; duyệt trùng đồng thời chỉ tạo 1 kết quả (update có điều kiện `status = PENDING` trong transaction).
- Các quy tắc nghiệp vụ còn mở cho kế nhiệm Trưởng họ (UC-09), giới hạn kiểm duyệt của KTV (UC-23), chặn chi vượt số dư và bút toán đảo (UC-32), phạm vi báo cáo theo cá nhân chưa gồm hộ gia đình (UC-35) và xuất/ẩn danh dữ liệu cá nhân (UC-41) xem tại [ADR-0004](./adr/0004-open-business-rules.md) (*Đề xuất — chờ nhóm xác nhận*).
