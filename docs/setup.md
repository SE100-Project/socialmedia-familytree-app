# Hướng dẫn cài đặt và chạy dự án

**Dự án:** Mạng xã hội Cây gia phả — Nhóm 7  
**Yêu cầu:** Git, Docker Desktop (đang chạy), pgAdmin 4 (tùy chọn)

Các lệnh dưới đây chạy trong **Command Prompt**, tại thư mục gốc của dự án *(trên PowerShell, macOS hoặc Linux thì dùng `cp` thay cho `copy`)*. Cấu hình chi tiết, đổi cổng và xem log: [docker.md](./docker.md).

---

## 1. Lấy mã nguồn

```cmd
git clone <repo-url>
cd socialmedia-familytree-app
```

---

## 2. Tạo file cấu hình môi trường

```cmd
copy .env.docker.example .env.docker
```

File mẫu chạy được ngay trên máy cá nhân. Nếu máy đã cài PostgreSQL thì cổng 5432 bị chiếm, đổi `DB_PORT=5433` trong `.env.docker`.

---

## 3. Chạy ứng dụng

```cmd
docker compose --env-file .env.docker up -d --build
```

Lần đầu mất vài phút để tải image và thư viện. API tự tạo các bảng (schema `public`) bằng Prisma migration trước khi khởi động. Theo dõi tới khi cột `Status` của `api` là `healthy`:

```cmd
docker compose --env-file .env.docker ps
```

| Dịch vụ | URL |
|---------|-----|
| Web | http://localhost:5173 |
| API | http://localhost:3000/api |
| Swagger (thử API) | http://localhost:3000/api/docs |
| Health check | http://localhost:3000/api/health |
| Mailpit (hộp thư test) | http://localhost:8025 |

---

## 4. Nạp dữ liệu mẫu

> Lệnh này **xóa toàn bộ dữ liệu đang có** rồi nạp lại từ đầu.

```cmd
docker compose --env-file .env.docker exec api pnpm db:seed
```

Đăng nhập bằng số điện thoại hoặc email, mật khẩu đều là `Dev@123456`:

| Số điện thoại | Email | Vai trò |
|---------------|-------|---------|
| 0901000001 | truongho@giapha.vn | Trưởng họ |
| 0901000002 | truongchi@giapha.vn | Trưởng chi |
| 0901000003 | thanhvien@giapha.vn | Thành viên |
| 0901000004 | kythuatvien@giapha.vn | Kỹ thuật viên |

---

## 5. Kết nối pgAdmin (tùy chọn)

Mở pgAdmin → right-click **Servers** → **Register** → **Server**:

| Trường | Giá trị |
|--------|---------|
| Name | `Gia pha Dev` |
| Host | `localhost` |
| Port | Theo `DB_PORT` trong `.env.docker` |
| Database | `giapha` |
| Username | `giapha` |
| Password | `giapha` |

Các bảng của ứng dụng nằm ở `Databases → giapha → Schemas → public → Tables`. Ý nghĩa từng bảng: [database.md](./database.md).

---

## 6. Các lệnh thường dùng

```cmd
:: Xem log API
docker compose --env-file .env.docker logs -f api

:: Mở psql trực tiếp trong container
docker compose --env-file .env.docker exec db psql -U giapha -d giapha

:: Dừng container, GIỮ dữ liệu
docker compose --env-file .env.docker down

:: Dừng container và XÓA SẠCH dữ liệu (tạo lại từ đầu)
docker compose --env-file .env.docker down -v
```

---

## 7. Sau khi `git pull`

Có migration mới thì khởi động lại API để tự áp dụng:

```cmd
docker compose --env-file .env.docker restart api
```

`pnpm-lock.yaml` thay đổi thì cập nhật thư viện trước khi khởi động lại, theo [docker.md](./docker.md#các-lệnh-thường-dùng). Nếu có thay đổi ở `schema.prisma` hoặc `Dockerfile`, chạy lại:

```cmd
docker compose --env-file .env.docker up -d --build
```

---

## 8. Xử lý lỗi thường gặp

**Port bị chiếm:**
```
Error: bind: An attempt was made to access a socket in a way forbidden
```
→ Đổi `DB_PORT` trong `.env.docker` sang `5433` hoặc `5434`.

**Không tìm thấy `.env.docker`:**
```
couldn't find env file: .env.docker
```
→ Chạy lại bước 2.

**Đăng nhập tài khoản mẫu báo sai mật khẩu:**  
→ Chưa nạp dữ liệu mẫu, chạy bước 4.
