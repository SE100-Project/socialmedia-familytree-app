# ADR 0009: Xử lý lỗi dữ liệu theo phiếu hỗ trợ (UC-39, FR-47)

- **Trạng thái**: Đề xuất — chờ nhóm xác nhận
- **Người đề xuất**: BE-1 (Huỳnh Long Bảo Khanh)
- **Ngày lập**: 2026-12-25
- **Mã task**: B1-17 (phần UC-39; UC-40 đã có từ PR #23)
- **Liên quan**: [ADR-0004](./0004-open-business-rules.md), [support.md](../support.md)

## Bối cảnh

EL-23, EL-28 và BP-14 để ngỏ phạm vi can thiệp của Kỹ thuật viên (KTV) và người chấp thuận. Phương án tạm dùng chỉ nêu: KTV xử lý theo yêu cầu có lý do và nhật ký; không duyệt thu, ghi chi hoặc đổi quan hệ huyết thống.

## Quyết định đề xuất

| # | Điểm | Chọn | Đánh đổi |
|---|---|---|---|
| 1 | Người xác nhận | Trưởng chi của hồ sơ liên quan, hoặc Trưởng họ | Khớp phạm vi quản lý hồ sơ hiện có. |
| 2 | Phiếu do Trưởng họ gửi | Chuyển thẳng tới KTV | Không có cấp cao hơn để xác nhận; vẫn cần KTV là người khác thực hiện. |
| 3 | Kiêm nhiệm | Người gửi và người xác nhận không được xử lý phiếu đó | Họ chỉ có một KTV kiêm Trưởng chi thì cần Trưởng họ xác nhận thay. |
| 4 | Dữ liệu KTV được sửa | Họ tên, ngày sinh, ngày mất, loại lịch của hồ sơ **Đã mất** | Hồ sơ còn sống đi theo luồng cập nhật thường. |
| 5 | Lỗi liên kết tài khoản | Gửi và theo dõi được bằng phiếu, **chưa có** thao tác sửa | Gỡ hoặc đổi liên kết ảnh hưởng vai trò và phiên đăng nhập, cần nhóm chốt quy tắc trước. |
| 6 | Tệp minh chứng | Chưa hỗ trợ, mô tả bằng chữ | BP-14 có nhắc minh chứng. Làm sau khi chốt ai được xem. |
| 7 | Bàn giao giữa các KTV | Không lấy được phiếu người khác đang xử lý, trừ khi người đó bị khóa hoặc hết vai trò. Phiếu ở `NEEDS_FURTHER` thì KTV nào cũng nhận tiếp được | Muốn bàn giao chủ động thì KTV hiện tại chuyển phiếu về `NEEDS_FURTHER`. |
| 8 | Người chưa liên kết hồ sơ | Chưa gửi được phiếu | Họ chưa thuộc dòng họ nào nên chưa xác định được người xác nhận. |
