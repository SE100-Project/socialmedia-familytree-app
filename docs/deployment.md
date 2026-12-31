# Triển khai, giám sát và quay lại bản cũ

## Bản demo gồm những gì

| Phần            | Nơi chạy                                                                | Cấu hình               |
| --------------- | ----------------------------------------------------------------------- | ---------------------- |
| Web             | Vercel, `https://socialmedia-familytree-app.vercel.app`                 | `apps/web/vercel.json` |
| API             | Render, gói miễn phí, `https://socialmedia-familytree-app.onrender.com` | `render.yaml`          |
| CSDL và kho ảnh | Theo `DATABASE_URL` và `STORAGE_*` đặt trên Render                      | —                      |

Người dùng chỉ vào địa chỉ web. Vercel chuyển `/api` sang Render nên cả hai cùng HTTPS và cùng một địa chỉ.

`render.yaml` chỉ tự áp dụng khi dịch vụ được tạo từ Blueprint. Dịch vụ tạo tay thì phải nhập các giá trị trong file này ở trang **Settings** và **Environment** của Render.

## Biến môi trường trên Render

Bí mật chỉ đặt trên Render, không ghi vào kho mã. Danh sách đầy đủ và ý nghĩa ở `.env.example`.

| Biến                                                                                            | Thiếu thì sao                                                                                       |
| ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `NODE_ENV=production`, `DATABASE_URL`, `JWT_ACCESS_SECRET`, `TOTP_ENCRYPTION_KEY`, `WEB_ORIGIN` | API không khởi động, log ghi tên biến còn thiếu hoặc sai                                            |
| `CLAN_SETUP_CODE`                                                                               | Không ai khởi tạo được dòng họ                                                                      |
| `RESEND_API_KEY`, `EMAIL_FROM`                                                                  | Không đăng ký được, không gửi email khôi phục mật khẩu và email thông báo                           |
| `TRUST_PROXY`                                                                                   | Mọi người dùng bị tính chung một địa chỉ IP: vài người nhập sai mật khẩu là cả nhóm bị chặn 15 phút |
| `GOOGLE_CLIENT_ID`                                                                              | Đăng nhập Google trả `503`. Web cần thêm `VITE_GOOGLE_CLIENT_ID` trên Vercel                        |
| `STORAGE_*`                                                                                     | Không tải được ảnh, video, chứng từ                                                                 |
| `VITE_WS_URL` *(trên Vercel, trỏ về URL Render API)*                                            | Kết nối realtime Socket.IO `/chat` dùng chung origin web nếu để trống (Vercel rewrite không proxy WebSocket bền vững) |
| `REDIS_URL`, `TURN_URLS`, `TURN_USERNAME`, `TURN_SECRET` *(tùy chọn)*                           | Mặc định chạy 1 instance bộ nhớ và STUN miễn phí; chỉ cần khi scale nhiều tiến trình hoặc gọi xuyên NAT/4G khắt khe |

- **Email:** gói miễn phí của Render chặn cổng SMTP 25, 465, 587 nên phải dùng Resend. `EMAIL_FROM` phải thuộc tên miền đã xác minh trên Resend. Nếu chỉ có `RESEND_API_KEY` thì chỉ gửi được mã đăng ký tới email của chủ tài khoản Resend.
- **Đổi `TOTP_ENCRYPTION_KEY`** làm mọi Google Authenticator đã liên kết mất hiệu lực. **Đổi `JWT_ACCESS_SECRET`** đăng xuất tất cả mọi người.

### Chọn giá trị `TRUST_PROXY`

1. Mở trang web demo và đăng nhập.
2. Trong log của Render, tìm dòng `"route":"/api/auth/login"` vừa ghi và đọc số ở `forwardedHops`.
3. Đặt `TRUST_PROXY` bằng đúng số đó. Không có `forwardedHops` thì để trống.

Làm lại khi đổi nơi chạy web hoặc thêm một lớp proxy. Người gọi thẳng địa chỉ Render vẫn có thể giả IP; khi đó giới hạn theo từng tài khoản (5 lần sai trong 15 phút) vẫn chặn việc dò mật khẩu.

## Triển khai bản mới

1. Merge vào `develop`. Vercel và Render tự triển khai; Render chờ CI đạt khi **Auto-Deploy** đặt là _After CI Checks Pass_.
2. Render chạy `prisma migrate deploy` rồi mới khởi động API. Migration lỗi thì bản cũ vẫn chạy tiếp.
3. Kiểm tra, trên Windows chạy trong Git Bash:

```bash
bash scripts/check-deploy.sh https://socialmedia-familytree-app.vercel.app <mã commit>
```

Lệnh kiểm tra trang web, API, CSDL và commit API đang chạy. Lần gọi đầu có thể mất hơn một phút vì API ngủ sau 15 phút không có truy cập.

**Migration phải chạy được với cả bản mã liền trước**, nếu không thì không quay lại được. Chỉ thêm bảng, thêm cột có giá trị mặc định hoặc cho phép trống. Xóa hay đổi tên cột thì tách sang lần phát hành sau, khi không còn mã nào dùng cột cũ.

## Quay lại bản cũ

Quay lại khi bản mới làm hỏng đăng nhập, xem cây hoặc ghi dữ liệu và chưa sửa được ngay.

1. **API:** Render → dịch vụ → **Deploys** → chọn lần triển khai trước → **Rollback**. Gói miễn phí chỉ giữ hai bản gần nhất. Render dùng lại biến môi trường của bản đó.
2. **Web:** Vercel → dự án → **Deployments** → **Instant Rollback**. Gói miễn phí chỉ quay lại được bản liền trước.
3. Chạy `scripts/check-deploy.sh` với mã commit của bản cũ.
4. Tạo PR revert vào `develop`. Merge xong thì bật lại tự triển khai, vì cả hai nơi đều tự tắt sau khi quay lại: Render ở **Settings → Auto-Deploy**, Vercel bằng cách **Promote** bản mới.

Quay lại bản cũ không đổi CSDL: migration đã chạy vẫn giữ nguyên. Không sửa bảng `_prisma_migrations` bằng tay. Dữ liệu bị ghi sai thì phục hồi từ bản sao lưu theo [docs/backup.md](backup.md).

### Nhật ký diễn tập

| Ngày       | Nơi                                              | Nội dung                                                                                  | Kết quả                                                                           |
| ---------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| 2026-12-28 | Máy cá nhân, bản build production, PostgreSQL 16 | CSDL đủ 25 migration; chạy bản mới, quay về `a654185` (22 migration), rồi lên lại bản mới | Đạt: cả ba lần khởi động được, đăng nhập và đọc nhật ký, thông báo, quỹ trả `200` |

## Giám sát

- Workflow **Demo uptime** kiểm tra demo 3 giờ một lần. Có lỗi thì mở issue "Bản demo đang gián đoạn", chạy lại bình thường thì tự đóng. Muốn nhận email, bấm **Watch → Custom → Issues** trên kho mã.
- Kiểm tra ngay (ví dụ trước giờ demo): **Actions → Demo uptime → Run workflow**. Việc này cũng đánh thức API.
- Không đặt lịch dày hơn khi còn dùng gói miễn phí: mỗi lần kiểm tra giữ API và CSDL thức thêm, dùng vào hạn mức giờ chạy hằng tháng.
- Khi API ngủ thì nhắc sự kiện, gửi email và dọn tệp cũng dừng, và chạy tiếp khi có người truy cập.

| Địa chỉ             | Ý nghĩa                                                                                                                          |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `/api/health/live`  | API còn chạy, kèm commit. Render dùng địa chỉ này; không kiểm tra CSDL để lúc CSDL gián đoạn API không bị khởi động lại liên tục |
| `/api/health/ready` | API và CSDL đều trả lời, ngược lại `503`                                                                                         |

Người dùng báo lỗi thì xin mã `x-request-id` trong phản hồi, rồi tìm mã đó trong log của Render.
