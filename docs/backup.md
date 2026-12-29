# Sao lưu và phục hồi

## Mục tiêu

Theo NFR-06, các số dưới đây là đề xuất, **chờ nhóm chốt**:

| Điểm cần chốt      | Đề xuất                                                                            |
| ------------------ | ---------------------------------------------------------------------------------- |
| Mất dữ liệu tối đa | 24 giờ (sao lưu mỗi đêm lúc 02:37)                                                 |
| Thời gian phục hồi | 4 giờ                                                                              |
| Số bản giữ lại     | 14 (`BACKUP_KEEP`)                                                                 |
| Nơi cất            | Bucket riêng tư, khác nhà cung cấp hoặc ít nhất khác tài khoản với CSDL và kho ảnh |
| Người phụ trách    | BE-1 xem kết quả hằng ngày và diễn tập trước mỗi lần nghiệm thu                    |

## Bản sao lưu gồm gì

- Toàn bộ CSDL và mọi ảnh, video, chứng từ đang dùng. Tệp không đổi nội dung nên mỗi lần chỉ chép tệp mới.
- Số dòng, mã kiểm tra của từng bảng, số dư từng quỹ và mã SHA-256 của từng tệp, dùng để đối chiếu khi phục hồi.

**Không có trong bản sao lưu:** các biến môi trường. Phải cất riêng `TOTP_ENCRYPTION_KEY`; mất khóa này thì phục hồi xong mọi người vẫn phải thiết lập lại Google Authenticator.

Bản sao lưu chứa thông tin cá nhân, mã băm mật khẩu và chứng từ. Không để trong kho mã, GitHub artifacts hay thư mục chia sẻ công khai. Tệp người dùng đã xóa còn nằm trong bản sao lưu tới khi các bản chứa nó được dọn.

## Bật lịch sao lưu cho demo

Workflow **Sao lưu** đã có sẵn nhưng chỉ chạy sau khi làm đủ các bước sau.

1. Tạo tài khoản chỉ đọc. Đăng nhập CSDL bằng đúng tài khoản trong `DATABASE_URL` của API rồi chạy:

```sql
CREATE ROLE giapha_sao_luu LOGIN PASSWORD '<mật khẩu ngẫu nhiên>';
GRANT USAGE ON SCHEMA public TO giapha_sao_luu;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO giapha_sao_luu;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO giapha_sao_luu;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO giapha_sao_luu;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON SEQUENCES TO giapha_sao_luu;
```

2. Tạo bucket riêng tư để cất bản sao lưu, kèm một khóa chỉ dùng được cho bucket đó. Kho ảnh của ứng dụng chỉ cần thêm một khóa chỉ đọc.
3. Trên GitHub: **Settings → Environments → New environment**, đặt tên `backup`. Ở **Deployment branches** chọn _Selected branches_ và chỉ thêm `develop`, để nhánh khác không đọc được bí mật.
4. Thêm các secret vào environment `backup`:

| Secret                                                                        | Giá trị                                                                              |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `DATABASE_URL`                                                                | Tài khoản `giapha_sao_luu`, địa chỉ kết nối **trực tiếp** (Neon: không có `-pooler`) |
| `STORAGE_ENDPOINT`, `_BUCKET`, `_REGION`, `_ACCESS_KEY`, `_SECRET_KEY`        | Kho ảnh của ứng dụng, khóa chỉ đọc                                                   |
| `BACKUP_STORAGE_ENDPOINT`, `_BUCKET`, `_REGION`, `_ACCESS_KEY`, `_SECRET_KEY` | Bucket cất bản sao lưu, khóa đọc và ghi                                              |

5. Ở **Settings → Secrets and variables → Actions → Variables**, thêm `BACKUP_ENABLED` = `true`.
6. Vào **Actions → Sao lưu → Run workflow** để chạy thử ngay.

Mỗi lượt chạy sao lưu xong thì phục hồi thử CSDL vào một PostgreSQL tạm và đối chiếu. Lượt chạy lỗi thì GitHub gửi email cho người sửa lịch chạy gần nhất. Nhật ký chạy là công khai: script chỉ in số lượng, không in số tiền, địa chỉ máy chủ được che.

GitHub tự tắt lịch chạy khi kho mã không có hoạt động trong 60 ngày; bật lại ở trang **Actions**.

## Sao lưu trên máy cá nhân

Cần Docker đang chạy. `apps/api/.env` cho biết CSDL và kho ảnh nguồn. Chọn thư mục nằm ngoài kho mã:

```powershell
$env:BACKUP_DIR = "D:\sao-luu-gia-pha"
pnpm --filter api backup
```

## Phục hồi khi có sự cố

1. **Dừng API** để không ai ghi thêm dữ liệu.
2. Tạo một **CSDL trống mới**. Script từ chối CSDL đã có bảng, nên CSDL cũ luôn còn nguyên để đối chứng.
3. Đặt biến trong PowerShell. Nơi cất dùng `BACKUP_STORAGE_*` như bảng trên, hoặc `BACKUP_DIR`:

```powershell
$env:RESTORE_DATABASE_URL = "postgresql://..."
$env:RESTORE_STORAGE_ENDPOINT = "https://..."
$env:RESTORE_STORAGE_BUCKET = "..."
$env:RESTORE_STORAGE_ACCESS_KEY = "..."
$env:RESTORE_STORAGE_SECRET_KEY = "..."
```

`RESTORE_STORAGE_*` có thể là chính kho ảnh đang dùng: script chỉ thêm tệp còn thiếu, không ghi đè và không xóa.

4. Xem các bản đang có rồi phục hồi. Không ghi `--from` thì lấy bản mới nhất:

```powershell
pnpm --filter api backup:restore --list
pnpm --filter api backup:restore --from 20261228T142442Z
```

5. Chỉ đi tiếp khi thấy dòng **Đối chiếu khớp**. Có lệch thì script liệt kê từng điểm và thoát với mã 1.
6. Thư chưa gửi trong bản sao lưu có thể đã được gửi sau lúc sao lưu. Để không gửi lặp, chạy trên CSDL mới:

```sql
UPDATE "Notification"
SET "failedAt" = now() AT TIME ZONE 'UTC', "lastError" = 'RESTORED_FROM_BACKUP'
WHERE "channel" = 'EMAIL' AND "sentAt" IS NULL AND "failedAt" IS NULL;
```

7. Đổi `DATABASE_URL` của API sang CSDL mới, giữ nguyên `TOTP_ENCRYPTION_KEY`, rồi mở lại API. Migration mới hơn bản sao lưu tự chạy khi triển khai.
8. Đăng nhập, mở cây gia phả, một quỹ và một chứng từ. Báo cho dòng họ biết mốc giờ của bản sao lưu để nhập lại phần còn thiếu.

## Diễn tập

Chạy trọn vòng trên PostgreSQL và MinIO tạm, khoảng một phút, không đụng tới dữ liệu có sẵn:

```powershell
pnpm --filter api build
pnpm --filter api backup:drill
```

Diễn tập tạo khoản chi, bút toán đảo, chứng từ và ảnh qua API; sao lưu; phục hồi sang nơi khác; mở API trên bản phục hồi rồi so cây, sổ quỹ, chứng từ với trước đó. Sau đó thử các tình huống lỗi: CSDL đích có dữ liệu, bản sao lưu bị hỏng, tệp bị mất, dọn bản cũ. PR đổi migration, module media hoặc script sao lưu cũng tự chạy phần này.

Diễn tập với bản sao lưu thật thì theo các bước ở mục trên, với hai điều **bắt buộc**:

- `RESTORE_STORAGE_*` và `STORAGE_*` của API trỏ vào **bucket riêng**. API mở trên CSDL cũ mà dùng kho ảnh thật thì lượt dọn tệp có thể xóa ảnh người dùng vừa tải lên.
- Đặt `EMAIL_OUTBOX_INTERVAL_SECONDS=0` để không gửi thư tới người dùng thật.

### Nhật ký diễn tập

| Ngày       | Dữ liệu                                                                           | Nơi                             | Kết quả                                                                                                  |
| ---------- | --------------------------------------------------------------------------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------- |
| 2026-12-28 | Dữ liệu mẫu: 20 hồ sơ, 30 quan hệ, 3 giao dịch, 2 chứng từ, 3 dòng nhật ký, 5 tệp | Máy cá nhân, PostgreSQL 16      | Đạt. Cây, sổ quỹ, chứng từ đọc lại giống trước. Từ lúc bắt đầu phục hồi đến lúc đăng nhập được: 7–8 giây |
| 2026-12-28 | Dữ liệu sinh thêm: 3.020 hồ sơ, 100.000 dòng nhật ký, 201 tệp (260 MB)            | Máy cá nhân, PostgreSQL 16 → 17 | Đạt. Sao lưu lần đầu 9,3 giây, lần sau 3,9 giây; phục hồi và đối chiếu 8,8 giây                          |

Các số trên đo trong cùng một máy. Phục hồi thật còn phụ thuộc tốc độ mạng và thời gian tạo CSDL, đổi biến môi trường, nên cần đo lại một lần với demo.
