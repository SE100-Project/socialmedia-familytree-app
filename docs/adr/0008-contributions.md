# ADR 0008: Gửi và đối chiếu đóng góp (UC-30, UC-31, FR-36)

- **Trạng thái**: Đề xuất — chờ nhóm xác nhận
- **Người đề xuất**: BE-1 (Huỳnh Long Bảo Khanh)
- **Ngày lập**: 2026-12-25
- **Mã task**: B1-15 (P0)
- **Liên quan**: [ADR-0004](./0004-open-business-rules.md) mục 3, [ADR-0007](./0007-funds-and-campaigns.md), [funds.md](../funds.md)

## Trưởng họ đóng góp khi không có ai khác duyệt

Quỹ toàn họ chỉ do Trưởng họ quản lý (BR-10), và không ai được tự duyệt (BR-12, có trigger chặn ở CSDL). Vì vậy yêu cầu của chính Trưởng họ vào quỹ toàn họ không có người xử lý nếu giữ nguyên cả hai quy tắc.

| Phương án | Đánh đổi |
|---|---|
| **A. Cho một Trưởng chi bất kỳ xử lý riêng trường hợp này** (đã triển khai) | Không cần thêm vai trò, nhưng là ngoại lệ của BR-10 |
| B. Thêm vai trò thủ quỹ | Tách bạch nhất, nhưng đổi mô hình vai trò và màn hình phân quyền |
| C. Giữ nguyên | Không phải làm gì, nhưng đóng góp của Trưởng họ không vào sổ được |

BE-2 đồng ý phương án A khi review PR #61; các thành viên còn lại xác nhận qua PR triển khai. Chi tiết:

- **Khi nào áp dụng:** người gửi đang là Trưởng họ, không có Trưởng họ nào khác đang hoạt động, và quỹ là quỹ toàn họ hoặc quỹ của chi không có Trưởng chi nào khác đang hoạt động (*phần quỹ chi: đề xuất 26/12/2026*). Đổi Trưởng họ thì Trưởng họ mới xử lý, ngoại lệ tự hết. Quỹ của chi có Trưởng chi và yêu cầu của thành viên khác giữ quy tắc cũ.
- **Ai xử lý:** bất kỳ Trưởng chi đang hoạt động nào của dòng họ, trừ người gửi. Người xử lý trước thắng, người sau nhận `409`.
- **Đổi Trưởng họ đúng lúc đang duyệt:** quyền xử lý thay được kiểm tra lại trong transaction ghi quyết định, có khóa vai trò. Trưởng họ đã đổi thì trả `403`, không ghi gì vào sổ.
- **Quyền xem:** các Trưởng chi xem được yêu cầu và biên lai khi còn `PENDING`. Xử lý xong thì chỉ người đã xử lý còn xem được.
- **Nhật ký:** quyết định có `br10Exception: true`.
- **Chưa có Trưởng chi (đề xuất):** yêu cầu vẫn gửi được và chờ ở `PENDING`; bổ nhiệm Trưởng chi xong thì người đó thấy trong danh sách cần xử lý, nhưng không nhận thông báo cho yêu cầu cũ. Không cho Trưởng họ tự duyệt trong lúc chờ, để giữ BR-12.
- **Yêu cầu phả hệ:** cùng quy tắc, xem [ADR-0010](./0010-clan-head-request-review.md).

## Quyết định đề xuất

| # | Điểm | Chọn | Đánh đổi |
|---|---|---|---|
| 1 | Đóng góp không gắn đợt | Chưa hỗ trợ, `campaignId` bắt buộc | Khớp lược đồ và SSD-03. UC-30 bước 2a để ngỏ. |
| 2 | Thời gian nhận | Ngày chuyển phải nằm trong thời gian đợt; đợt hết hạn vẫn nhận khai báo muộn cho đến khi đóng | Người quản lý phải chủ động đóng đợt để chốt sổ. |
| 3 | Ngày ghi sổ | `FundTransaction.occurredAt` là ngày chuyển tiền; `createdAt` là lúc xác nhận | Báo cáo theo kỳ phản ánh ngày tiền về, nên kỳ cũ có thể tăng khi xác nhận muộn. |
| 4 | Vinh danh | Mặc định không hiện tên; người gửi tự đồng ý và rút lại được; không hiện số tiền | Danh sách có thể ít người. An toàn cho dữ liệu cá nhân (NFR-11). |
| 5 | Quyền xem biên lai | Biên lai đóng góp: chỉ người gửi, người quản lý quỹ và Trưởng chi xử lý thay (mục trên). Chứng từ khoản chi: ai xem được quỹ thì xem được | Thành viên khác không xem được biên lai cá nhân. Kỹ thuật viên không xem được cả hai loại. |
| 6 | Dùng lại biên lai | Mỗi tệp chỉ làm biên lai cho một yêu cầu đóng góp; hóa đơn khoản chi dùng lại được | Chặn được cùng một tệp, không phát hiện được hai ảnh chụp khác nhau của cùng một biên lai. |
| 7 | Hủy yêu cầu đã gửi | Chưa hỗ trợ | Trigger hiện chỉ cho `PENDING → APPROVED/REJECTED`. Gửi nhầm thì người quản lý từ chối. |
