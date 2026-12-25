# ADR 0006: Thông báo thời gian thực (UC-27 mở rộng)

- **Trạng thái**: Đề xuất — chờ nhóm xác nhận
- **Người đề xuất**: BE-1 (Huỳnh Long Bảo Khanh)
- **Ngày lập**: 2026-12-25
- **Mã task**: B1-20 (P1, Sprint 4)
- **Liên quan**: [notifications.md](../notifications.md); F1-13, F1-19 (FE-1); B3-15, B3-16 (BE-3)

## Bối cảnh

Người đang mở ứng dụng cần thấy thông báo mới mà không tải lại trang. Thông báo được ghi trong cùng transaction với nghiệp vụ, API có thể chạy nhiều tiến trình, và phiên đăng nhập dùng JWT trong header `Authorization`.

## Quyết định đề xuất

| Điểm | Chọn | Phương án khác | Lý do và đánh đổi |
|---|---|---|---|
| Kênh | SSE | WebSocket | Chỉ cần một chiều từ máy chủ, chạy trên HTTP và guard sẵn có, không thêm thư viện. Nếu sau này có chat hai chiều thì phải xem lại. |
| Dữ liệu đẩy | Tín hiệu `{ unreadCount, latestAt }` | Đẩy nội dung thông báo | Nối lại không mất hay trùng, và nội dung luôn đi qua bước kiểm quyền khi đọc. Đổi lại client gọi thêm một request mỗi khi có tín hiệu. |
| Phát hiện thay đổi | Quét CSDL mỗi 2 giây, một câu gộp cho mọi kết nối | `LISTEN/NOTIFY`, hoặc đẩy từ mã nghiệp vụ | Chỉ thấy dữ liệu đã commit, đúng khi có nhiều tiến trình. `LISTEN/NOTIFY` cần thêm thư viện `pg` và một kết nối riêng. Đổi lại trễ tối đa khoảng 2 giây và có tải nền khi có người đang mở ứng dụng. |
| Xác thực | Header `Authorization`, client dùng `fetch` | Token trên URL với `EventSource` | Token trên URL dễ lọt vào log. Đổi lại client phải tự đọc luồng và tự nối lại. |
| Gộp | Một dòng cho mỗi (loại, bài hoặc bình luận, người nhận) | Mỗi hành động một dòng | Bài đông tương tác không làm ngập danh sách. Đổi lại không giữ lịch sử từng lượt. |

## Hệ quả

- Khóa tài khoản hoặc thu hồi phiên có hiệu lực với luồng đang mở sau tối đa khoảng 30 giây. Các API khác vẫn chặn ngay.
- Dòng gộp được đưa lên đầu khi có người mới, nên phân trang có thể gặp lại dòng đã thấy; client bỏ trùng theo `id`.
- Reverse proxy phía trước API không được đệm phản hồi của `/api/notifications/stream`, và thời gian chờ phải dài hơn 25 giây.
- Không đổi lược đồ CSDL, không thêm dependency.

## Cần nhóm xác nhận

1. FE-1: hợp đồng SSE và cách dự phòng ở mục 2.5 của `docs/notifications.md`.
2. BE-3: cách gộp, thời gian chờ 10 phút với cảm xúc, và hàm dùng chung cho B3-15, B3-16.
3. Cả nhóm: nội dung thông báo chỉ nêu số người, không nêu tên.
