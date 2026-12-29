# Chạy project bằng Docker Compose

Compose chạy toàn bộ môi trường phát triển: PostgreSQL, Mailpit, MinIO (lưu trữ ảnh/video), API NestJS và Web Vite. Source code được mount vào container để API/Web tự reload khi chỉnh sửa.

## Khởi động trên Windows

Cài và mở Docker Desktop, sau đó mở PowerShell tại thư mục gốc project:

```powershell
Copy-Item .env.docker.example .env.docker
notepad .env.docker
```

File mẫu dùng credential dành cho máy cá nhân. Đổi `POSTGRES_PASSWORD` và `JWT_ACCESS_SECRET` nếu dùng trên máy dùng chung. Không commit `.env.docker`.

> Nếu máy đã có volume `pgdata` tạo từ cấu hình `.env.docker` cũ, hãy giữ nguyên file `.env.docker` cũ hoặc chạy `docker compose --env-file .env.docker down -v` rồi khởi động lại (lệnh này xóa dữ liệu cục bộ); nếu chép `.env.docker` mới mà giữ volume cũ, API sẽ lỗi đăng nhập DB (`P1000`) dù container `db` vẫn báo `healthy`.

Đặt `CLAN_SETUP_CODE` nếu muốn chỉ người có mã mới khởi tạo được dòng họ đầu tiên. Mọi môi trường ngoài `development`/`test` (kể cả khi chưa đặt `NODE_ENV` hoặc `NODE_ENV=production`) bắt buộc phải đặt, nếu không thì không ai khởi tạo được ([ADR-0011](./adr/0011-clan-setup-and-password-recovery.md)).

Đặt `TOTP_ENCRYPTION_KEY` là khóa mã hóa bí mật Google Authenticator. Khi phát triển có thể để trống (dùng khóa mẫu); bản triển khai thật bắt buộc phải có, dài từ 32 ký tự và khác `JWT_ACCESS_SECRET`.

Khởi động các container:

```powershell
docker compose --env-file .env.docker config
docker compose --env-file .env.docker up -d --build
docker compose --env-file .env.docker ps
```

Hoặc sau khi đã tạo `.env.docker`, chạy `pnpm docker:up`; dừng bằng `pnpm docker:down`. Nếu chỉ muốn bật PostgreSQL, Mailpit và MinIO để chạy API/Web trực tiếp trên máy, dùng `pnpm db:up` (dừng bằng `pnpm db:down`).

Lần đầu Docker cần tải image và cài package, nên thời gian chạy sẽ lâu hơn. Xem log nếu một service chưa sẵn sàng:

```powershell
docker compose --env-file .env.docker logs -f api web db
```

Compose đợi PostgreSQL healthy, sau đó API đồng bộ schema từ `apps/api/prisma/schema.prisma` bằng `prisma migrate deploy` rồi khởi động NestJS. Web chỉ khởi động sau khi API trả trạng thái healthy.

## Truy cập ứng dụng

- Web: [http://localhost:5173](http://localhost:5173)
- API: [http://localhost:3000/api](http://localhost:3000/api)
- Swagger (chỉ mở khi `NODE_ENV` là `development` hoặc `test`): [http://localhost:3000/api/docs](http://localhost:3000/api/docs)
- Kiểm tra API và database: [http://localhost:3000/api/health](http://localhost:3000/api/health)
- Hộp thư thử nghiệm Mailpit: [http://localhost:8025](http://localhost:8025)
- SMTP: `localhost:1025`
- MinIO S3 API: [http://localhost:9000](http://localhost:9000) (bucket mặc định `giapha-media`, tự khởi tạo bởi service `minio-init`)
- MinIO Console: [http://localhost:9001](http://localhost:9001) (tài khoản theo `STORAGE_ACCESS_KEY` / `STORAGE_SECRET_KEY` trong `.env.docker`)
- PostgreSQL: `localhost:5432`, database/user/password theo `.env.docker` (mặc định `giapha` / `giapha` / `giapha`)

Các port chỉ bind vào `127.0.0.1`. Nếu port đang bận, đổi `DB_PORT`, `SMTP_PORT`, `MAILPIT_UI_PORT`, `MINIO_PORT`, `MINIO_CONSOLE_PORT`, `API_PORT` hoặc `WEB_PORT` trong `.env.docker`, rồi chạy lại Compose.

## Các lệnh thường dùng

```powershell
# Trạng thái
docker compose --env-file .env.docker ps

# Theo dõi log
docker compose --env-file .env.docker logs -f api

# Mở psql bên trong container PostgreSQL
docker compose --env-file .env.docker exec db psql -U giapha -d giapha

# Dừng các container, giữ dữ liệu database
docker compose --env-file .env.docker down
```

PostgreSQL lưu dữ liệu trong volume `pgdata`; lệnh `down` giữ nguyên volume. Chỉ thêm `-v` khi muốn xóa database phát triển và tạo lại từ đầu:

```powershell
docker compose --env-file .env.docker down -v
```

Khi `pnpm-lock.yaml` đổi, cập nhật thư viện trong container đang chạy (thư viện nằm trong volume nên build lại image là chưa đủ):

```powershell
docker compose --env-file .env.docker exec -e CI=true api pnpm install --frozen-lockfile
```

## Ghi chú về migration

Project đã thiết lập thư mục migration Prisma tại `apps/api/prisma/migrations`. Cấu hình khởi động API sử dụng `prisma migrate deploy` để tự động cập nhật schema và các ràng buộc bảo mật (Google OIDC, TOTP, case-insensitive email). Khi có thay đổi schema mới, hãy tạo migration bằng `pnpm --filter api exec prisma migrate dev --name <ten_migration>`.

## Image cho máy chủ thật

Bản demo hiện chạy trên Vercel và Render, không dùng các image này: xem [deployment.md](./deployment.md).

`docker-compose.yml` chỉ dành cho máy phát triển. Máy chủ thật dùng ba image, đều không chạy bằng quyền root, build từ thư mục gốc:

```powershell
docker build -f apps/api/Dockerfile --target migrate -t giapha-migrate .
docker build -f apps/api/Dockerfile -t giapha-api .
docker build -f apps/web/Dockerfile -t giapha-web .
```

| Image | Việc | Cổng | Biến môi trường |
|---|---|---|---|
| `giapha-migrate` | Áp dụng migration rồi thoát; chạy trước mỗi lần cập nhật API | — | `DATABASE_URL` |
| `giapha-api` | API NestJS | 3000 | Như `.env.example`; thiếu biến bắt buộc thì không khởi động và ghi rõ lý do vào log |
| `giapha-web` | nginx phục vụ giao diện, chuyển `/api` sang API | 8080 | `API_UPSTREAM` (mặc định `http://api:3000`) |

- Đặt HTTPS ở lớp phía trước `giapha-web`. Không mở cổng 3000 của API ra ngoài.
- `TRUST_PROXY` của API là số lớp proxy phía trước: `1` nếu chỉ có `giapha-web`, `2` nếu còn một proxy HTTPS phía trước nữa. Đặt sai thì giới hạn đăng nhập theo IP tính nhầm người.
- Biến `VITE_*` được gắn cứng lúc build web, ví dụ `--build-arg VITE_ENABLE_INVITATIONS=false`.
- Không chạy `prisma db seed` trên máy chủ thật: lệnh này xóa dữ liệu.

Kiểm tra ba image với PostgreSQL tạm (CI cũng chạy lệnh này, trên Windows chạy trong Git Bash):

```bash
bash docker/smoke-test.sh giapha-api giapha-migrate giapha-web
```
