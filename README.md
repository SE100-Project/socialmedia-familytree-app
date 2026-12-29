# socialmedia-familytree-app

Mạng xã hội nội bộ và quản lý cây gia phả dòng họ (Nhóm 7).

Hướng dẫn chạy PostgreSQL, Mailpit và ứng dụng trên máy cá nhân: [docs/docker.md](docs/docker.md).

Sao lưu, phục hồi CSDL và kho ảnh: [docs/backup.md](docs/backup.md).

Triển khai bản demo, giám sát và quay lại bản cũ: [docs/deployment.md](docs/deployment.md).

## Kiểm thử E2E Frontend (Playwright)

Cài trình duyệt Chromium một lần rồi chạy smoke E2E (tự khởi chạy Vite ở chế độ `mock` tại cổng `4174`, có thể đổi qua biến `E2E_PORT`):

```bash
pnpm --filter web exec playwright install chromium
pnpm --filter web test:e2e
```
