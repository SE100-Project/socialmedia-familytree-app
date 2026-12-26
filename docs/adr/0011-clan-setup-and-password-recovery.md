# ADR 0011: Mã khởi tạo dòng họ và khôi phục mật khẩu qua email (UC-03, UC-07)

- **Trạng thái**: Đề xuất — chờ nhóm xác nhận
- **Người đề xuất**: BE-1 (Huỳnh Long Bảo Khanh)
- **Ngày lập**: 2026-12-26

## 1. Ai được khởi tạo dòng họ

Hệ thống chỉ có một dòng họ và người khởi tạo trở thành Trưởng họ. Trước đây, khi hệ thống còn trống, bất kỳ ai đăng ký tài khoản trước cũng khởi tạo được.

| Phương án | Được | Mất |
|---|---|---|
| **1. Mã khởi tạo đặt trong cấu hình máy chủ** (đã triển khai) | Chỉ người được giao mã khởi tạo được; không cần giao diện quản trị | Người triển khai phải đặt và giao mã |
| 2. Kỹ thuật viên tạo dòng họ rồi chỉ định Trưởng họ | Có người kiểm soát | Kỹ thuật viên can thiệp phả hệ, trái [ADR-0002](./0002-account-profile-link-and-roles.md) |
| 3. Giữ nguyên | Không phải làm gì | Người lạ có thể chiếm quyền Trưởng họ |

Quy tắc:

- Biến môi trường `CLAN_SETUP_CODE`. Có giá trị thì `POST /api/clans` bắt buộc `setupCode` đúng, sai nhận `403`; mỗi tài khoản sai 5 lần thì chờ 15 phút.
- Để trống khi phát triển thì không hỏi mã. Để trống khi `NODE_ENV` khác `development`/`test` (kể cả chưa đặt) thì **không ai khởi tạo được**, để quên cấu hình không thành lỗ hổng.
- `GET /api/clans/init-status` trả thêm `requiresSetupCode` để giao diện hiện ô nhập mã.
- Dòng họ đã khởi tạo thì mã không còn tác dụng.

## 2. Khôi phục mật khẩu khi chưa bật Google Authenticator

Trước đây chỉ khôi phục được bằng Google Authenticator. Người chưa bật thì mất tài khoản, vì không ai có quyền đặt lại mật khẩu hộ.

| Phương án | Được | Mất |
|---|---|---|
| **1. Liên kết dùng một lần gửi qua email** (đã triển khai) | Người dùng tự làm; dùng lại SMTP sẵn có | Tài khoản không khai báo email vẫn không khôi phục được |
| 2. Trưởng họ hoặc Kỹ thuật viên đặt lại hộ | Không cần email | Người khác vào được tài khoản cá nhân |
| 3. OTP qua SMS | Ai cũng có số điện thoại | Tốn phí, thêm nhà cung cấp |

Quy tắc:

- `POST /api/auth/forgot-password/request-email` luôn trả cùng một nội dung, không cho biết tài khoản hay email có tồn tại hay không. Chưa cấu hình SMTP thì trả `503` cho mọi người.
- Liên kết có hiệu lực 15 phút, dùng một lần; liên kết mới thay liên kết cũ. Token nằm sau dấu `#` nên không lọt vào log truy cập. Email gửi thẳng, không qua hàng đợi, để CSDL chỉ giữ hash của token.
- Mỗi tài khoản nhận tối đa 3 email trong 15 phút.
- Khôi phục bằng Google Authenticator nay cũng giới hạn 5 lần sai trong 15 phút. Mã chỉ có 6 số, trước đây thử bao nhiêu lần cũng được.

**Hạn chế:** tài khoản tạo thẳng qua `POST /api/auth/register` có email chưa được xác minh; nếu email đó là của người khác thì chủ email nhận được liên kết đặt lại mật khẩu. Đường này nay chỉ mở ở `development`/`test`; đăng ký trên máy chủ thật luôn qua mã xác minh. Tài khoản đã tạo trước đó không được kiểm tra lại.

## 3. Đăng xuất thiết bị khác khi đổi mật khẩu

- Đổi hoặc đặt lại mật khẩu làm mọi phiên đã cấp hết hiệu lực ngay, kể cả kênh thông báo thời gian thực. Người đổi mật khẩu lộ thường muốn đúng điều này.
- `Account.sessionVersion` tăng mỗi lần đổi; access token mang số phiên `sv` và bị từ chối khi khác số hiện tại. Token cấp trước khi triển khai được coi là phiên bản 0 nên không ai bị đăng xuất lúc cập nhật.
- `POST /api/auth/change-password` trả `accessToken` mới để phiên đang dùng không bị gián đoạn.
- Đổi mật khẩu cũng hủy các liên kết khôi phục chưa dùng.

## 4. Thiết lập Google Authenticator

- `POST /api/auth/totp/setup` bắt buộc `currentPassword`, kể cả lần đầu. Nếu không, ai có được phiên đăng nhập (máy dùng chung, token bị lấy) chỉ cần gắn ứng dụng của họ vào là đặt lại được mật khẩu và chiếm tài khoản. Sai mật khẩu nhận `400` và khóa đang dùng không đổi.
- Nhập sai mật khẩu hiện tại 5 lần thì chờ 15 phút, tính chung cho đổi mật khẩu và thiết lập Google Authenticator.
- Mỗi mã 6 số chỉ dùng được một lần, kể cả khi nhiều yêu cầu gửi cùng lúc.
- Bí mật được mã hóa bằng `TOTP_ENCRYPTION_KEY`, tách khỏi khóa ký token để đổi khóa ký token không làm hỏng Google Authenticator. Dữ liệu cũ mã hóa bằng `JWT_ACCESS_SECRET` vẫn đọc được và được mã hóa lại ở lần dùng kế tiếp; vì vậy chỉ đổi `JWT_ACCESS_SECRET` sau khi dữ liệu cũ đã chuyển xong, nếu không người dùng phải thiết lập lại.
