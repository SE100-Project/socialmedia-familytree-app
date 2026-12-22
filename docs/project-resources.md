# Tài nguyên Dự án — Nhóm 7

Tài liệu tổng hợp các nguồn tài nguyên chính thức của dự án **Hệ thống Mạng xã hội Nội bộ và Quản lý Cây Gia phả Dòng họ** (SE100 — Nhóm 7).

---

## 1. Bảng phân công & Theo dõi Tiến độ (Live Task Board)

| Hạng mục | Thông tin |
| :--- | :--- |
| **Tài liệu chính thức** | **`Phân công Project.xlsx`** — bảng phân công toàn dự án (41 UC, Sprint 0–7) |
| **Liên kết** | https://docs.google.com/spreadsheets/d/1DayZMuGA8sL4TT4xw9W5McYFFBWNhvTK/edit?gid=126735277 |
| **Drive File ID** | `1DayZMuGA8sL4TT4xw9W5McYFFBWNhvTK` |
| **Các tab chính** | `Tổng quan`, `Phân công` (các cột: Người thực hiện, Phần việc chính, Nội dung, Mốc, Deadline, Trạng thái, UC, CRC, Phụ thuộc, Nhánh Git gợi ý, Mã người, Sprint, Minh chứng, Người rà soát) |
| **Thư mục Drive nhóm** | https://drive.google.com/drive/folders/1aYt7lQJV3dvBEDYTu1kkUj2NNjDL2Y1s |
| **Cách đọc tệp** | Tệp ở định dạng `.xlsx` lưu trên Google Drive, nên đọc bằng Google Drive (read file content theo file ID) |
| **Lưu ý bản cũ** | `phan-cong-giai-doan-1.xlsx` (`1MncHoCpJvd4tp0uGFFiehhDrRRwHQqum`) là **bản cũ giai đoạn 1, không dùng làm nguồn** |

---

## 2. Phân công Thành viên (Sprint 0–7)

| Mã | Thành viên | Vai trò | Phạm vi chính |
| :--- | :--- | :--- | :--- |
| **BE-1** | Huỳnh Long Bảo Khanh | Backend nền tảng | `PolicyService`, `AuditService`, `AuditQueryService`, CI/CODEOWNERS, chuẩn API, Auth (`/auth/me`, rate limit), Xin gia nhập & Duyệt gia nhập (`JoinService`), Lời mời (`InvitationsService`), lưu trữ tệp/ảnh/chứng từ (B1-13, phần còn thiếu trên nền `MediaService`), đối chiếu OOAD/ADR |
| **BE-2** | Đặng Đăng Khoa | Backend phả hệ (ghi) | Dữ liệu mẫu (`seed.ts`), khởi tạo dòng họ (`ClanService`), chi (`BranchService`), hồ sơ (`ProfileService` + `createUnlinkedProfile`), quan hệ (`RelationshipService`), yêu cầu cập nhật & ghi nhận qua đời (`ProfileUpdateRequestService`), test lát cắt dọc |
| **BE-3** | Hà Khải Vinh | Backend phả hệ (đọc) & cộng đồng | Truy vấn cây (`TreeRepository` Recursive CTE), chi tiết hồ sơ theo quyền riêng tư, tìm kiếm, bảng tin (`FeedService`: bài viết, bình luận, cảm xúc) |
| **FE-1** | Huỳnh Gia Khang | Frontend khung & quy trình | AppShell, UI Kit, đăng nhập/đăng ký, onboarding, form dòng họ/chi/hồ sơ/quan hệ, xin gia nhập, hộp duyệt, nền tảng media/ảnh (`MediaService`, avatar — PR #44, #45) |
| **FE-2** | Lương Phúc Khang | Frontend cây & cộng đồng | Trang cây gia phả, ngăn kéo chi tiết hồ sơ, tìm kiếm thành viên, bảng tin |

---

## 3. Tài liệu Kỹ thuật trong Repository

- [CONTRIBUTING.md](../CONTRIBUTING.md): Quy ước nhánh (`main` / `develop` / `feature/*`), Conventional Commits, Pull Request và Definition of Done.
- [docs/architecture.md](./architecture.md): Kiến trúc Modular Monolith, ánh xạ Use Case → Module và nguyên tắc phân quyền NFR-01.
- [docs/api-conventions.md](./api-conventions.md): Quy ước `/api`, chuẩn phản hồi lỗi, phân trang cursor và hợp đồng `GET /api/auth/me`.
- [docs/database.md](./database.md) & [docs/db-review.md](./db-review.md): Thiết kế CSDL theo Prisma schema `public`, 32 model (nguồn chuẩn, ADR-0002); CSDL v1.2 là tài liệu thiết kế gốc và báo cáo rà soát.
- [docs/setup.md](./setup.md) & [docs/docker.md](./docker.md): Hướng dẫn cài đặt môi trường Docker / PostgreSQL / Mailpit / API / Web.
- [docs/adr/0001-tech-stack.md](./adr/0001-tech-stack.md): ADR lựa chọn tech stack.
- [docs/adr/0002-account-profile-link-and-roles.md](./adr/0002-account-profile-link-and-roles.md): ADR chốt liên kết Tài khoản ↔ Hồ sơ, phạm vi dòng họ và `RoleType`.
- [docs/adr/0004-open-business-rules.md](./adr/0004-open-business-rules.md): ADR đề xuất quy tắc nghiệp vụ còn mở (UC-09, UC-23, UC-32, UC-35, UC-41 — *Đề xuất — chờ nhóm xác nhận*).
- [docs/be1-handoff.md](./be1-handoff.md): Tài liệu bàn giao và hợp đồng tích hợp Backend nền tảng (BE-1).
