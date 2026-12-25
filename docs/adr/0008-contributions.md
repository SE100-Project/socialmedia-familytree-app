# ADR 0008: Gửi và đối chiếu đóng góp (UC-30, UC-31, FR-36)

- **Trạng thái**: Đề xuất — chờ nhóm xác nhận
- **Người đề xuất**: BE-1 (Huỳnh Long Bảo Khanh)
- **Ngày lập**: 2026-12-25
- **Mã task**: B1-15 (P0)
- **Liên quan**: [ADR-0004](./0004-open-business-rules.md) mục 3, [ADR-0007](./0007-funds-and-campaigns.md), [funds.md](../funds.md)

## Điểm còn bế tắc: Trưởng họ đóng góp vào quỹ toàn họ

Quỹ toàn họ chỉ do Trưởng họ quản lý (BR-10), và không ai được tự duyệt (BR-12, có trigger chặn ở CSDL). Vì vậy yêu cầu của chính Trưởng họ vào quỹ toàn họ **không có người xử lý** và nằm ở `PENDING` cho đến khi có Trưởng họ mới. Bản này giữ nguyên hai quy tắc, chưa mở ngoại lệ.

| Phương án | Đánh đổi |
|---|---|
| A. Cho một Trưởng chi bất kỳ xác nhận riêng trường hợp này | Không cần thêm vai trò, nhưng là ngoại lệ của BR-10 |
| B. Thêm vai trò thủ quỹ | Tách bạch nhất, nhưng đổi mô hình vai trò và màn hình phân quyền |
| C. Giữ nguyên | Không phải làm gì, nhưng đóng góp của Trưởng họ không vào sổ được |

Đề xuất chọn A.

**Ý kiến nhóm:** BE-2 đồng ý phương án A khi review PR #61, chỉ cho Trưởng chi đang hoạt động. Khi triển khai cần mở quyền xem yêu cầu và biên lai cho Trưởng chi đúng trường hợp này, và chốt cách xử lý khi dòng họ chưa có Trưởng chi. **Chưa triển khai trong B1-15**, chờ các thành viên còn lại xác nhận.

## Quyết định đề xuất

| # | Điểm | Chọn | Đánh đổi |
|---|---|---|---|
| 1 | Đóng góp không gắn đợt | Chưa hỗ trợ, `campaignId` bắt buộc | Khớp lược đồ và SSD-03. UC-30 bước 2a để ngỏ. |
| 2 | Thời gian nhận | Ngày chuyển phải nằm trong thời gian đợt; đợt hết hạn vẫn nhận khai báo muộn cho đến khi đóng | Người quản lý phải chủ động đóng đợt để chốt sổ. |
| 3 | Ngày ghi sổ | `FundTransaction.occurredAt` là ngày chuyển tiền; `createdAt` là lúc xác nhận | Báo cáo theo kỳ phản ánh ngày tiền về, nên kỳ cũ có thể tăng khi xác nhận muộn. |
| 4 | Vinh danh | Mặc định không hiện tên; người gửi tự đồng ý và rút lại được; không hiện số tiền | Danh sách có thể ít người. An toàn cho dữ liệu cá nhân (NFR-11). |
| 5 | Quyền xem biên lai | Biên lai đóng góp: chỉ người gửi và người quản lý quỹ. Chứng từ khoản chi: ai xem được quỹ thì xem được | Thành viên khác không xem được biên lai cá nhân. Kỹ thuật viên không xem được cả hai loại. |
| 6 | Dùng lại biên lai | Mỗi tệp chỉ làm biên lai cho một yêu cầu đóng góp; hóa đơn khoản chi dùng lại được | Chặn được cùng một tệp, không phát hiện được hai ảnh chụp khác nhau của cùng một biên lai. |
| 7 | Hủy yêu cầu đã gửi | Chưa hỗ trợ | Trigger hiện chỉ cho `PENDING → APPROVED/REJECTED`. Gửi nhầm thì người quản lý từ chối. |
