# Tài nguyên Dự án — Nhóm 7

Tài liệu tổng hợp các nguồn tài nguyên chính thức của dự án **Hệ thống Mạng xã hội Nội bộ và Quản lý Cây Gia phả Dòng họ** (SE100 — Nhóm 7).

---

## 1. Bảng phân công & Theo dõi Tiến độ (Live Task Board)

| Hạng mục | Thông tin |
| :--- | :--- |
| **Tài liệu** | Bảng phân công giai đoạn 1 (`phan-cong-giai-doan-1.xlsx`) — nguồn cập nhật task chính thức cho Sprint 0–2 và các giai đoạn tiếp theo |
| **Liên kết Google Sheets** | https://docs.google.com/spreadsheets/d/1MncHoCpJvd4tp0uGFFiehhDrRRwHQqum/edit?gid=1428512053#gid=1428512053 |
| **Spreadsheet / Drive ID** | `1MncHoCpJvd4tp0uGFFiehhDrRRwHQqum` |
| **Các sheet chính** | `Tổng quan`, `Phân công`, `Chốt Sprint 0`, `Phụ thuộc giữa người`, `Phạm vi và ưu tiên`, `Đối chiếu UC và OOAD` |

---

## 2. Phân công Thành viên (Giai đoạn cơ bản Sprint 0–2)

| Mã | Thành viên | Vai trò | Phạm vi chính |
| :--- | :--- | :--- | :--- |
| **BE-1** | Huỳnh Long Bảo Khanh | Backend nền tảng | `PolicyService`, `AuditService`, CI/CODEOWNERS, chuẩn API, Auth (`/auth/me`, rate limit), Xin gia nhập & Duyệt gia nhập (`JoinService`), đối chiếu OOAD/ADR |
| **BE-2** | Đặng Đăng Khoa | Backend phả hệ (ghi) | Dữ liệu mẫu (`seed.ts`), khởi tạo dòng họ (`ClanService`), chi (`BranchService`), hồ sơ (`ProfileService` + `createUnlinkedProfile`), quan hệ (`RelationshipService`), test lát cắt dọc |
| **BE-3** | Hà Khải Vinh | Backend phả hệ (đọc) & cộng đồng | Spike & truy vấn cây (`TreeRepository` Recursive CTE), chi tiết hồ sơ theo quyền riêng tư, tìm kiếm, bảng tin (`FeedService`: bài viết, bình luận, cảm xúc) |
| **FE-1** | Huỳnh Gia Khang | Frontend khung & quy trình | AppShell, UI Kit, đăng nhập/đăng ký, onboarding, form dòng họ/chi/hồ sơ/quan hệ, xin gia nhập, hộp duyệt |
| **FE-2** | Lương Phúc Khang | Frontend cây & cộng đồng | Spike & trang cây gia phả, ngăn kéo chi tiết hồ sơ, tìm kiếm thành viên, bảng tin |

---

## 3. Tài liệu Kỹ thuật trong Repository

- [CONTRIBUTING.md](../CONTRIBUTING.md): Quy ước nhánh (`main` / `develop` / `feature/*`), Conventional Commits, Pull Request và Definition of Done.
- [docs/architecture.md](./architecture.md): Kiến trúc Modular Monolith, ánh xạ Use Case → Module và nguyên tắc phân quyền NFR-01.
- [docs/api-conventions.md](./api-conventions.md): Quy ước `/api`, chuẩn phản hồi lỗi, phân trang cursor và hợp đồng `GET /api/auth/me`.
- [docs/database.md](./database.md) & [docs/db-review.md](./db-review.md): Thiết kế CSDL v1.2 (29 bảng) và báo cáo rà soát.
- [docs/setup.md](./setup.md) & [docs/docker.md](./docker.md): Hướng dẫn cài đặt môi trường Docker / PostgreSQL / Mailpit / API / Web.
- [docs/adr/0001-tech-stack.md](./adr/0001-tech-stack.md): ADR lựa chọn tech stack.
- [docs/adr/0002-account-profile-link-and-roles.md](./adr/0002-account-profile-link-and-roles.md): ADR chốt liên kết Tài khoản ↔ Hồ sơ, phạm vi dòng họ và `RoleType`.
- [docs/be1-handoff.md](./be1-handoff.md): Tài liệu bàn giao và hợp đồng tích hợp Backend nền tảng (BE-1).
