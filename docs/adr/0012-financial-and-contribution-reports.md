# ADR 0012: Báo cáo tài chính và đóng góp (UC-34, UC-35)

- **Trạng thái**: Đề xuất — chờ nhóm xác nhận
- **Người đề xuất**: BE-1 (Huỳnh Long Bảo Khanh)
- **Ngày lập**: 2026-12-26
- **Mã task**: B1-16
- **Liên quan**: [ADR-0004](./0004-open-business-rules.md) mục 4, [ADR-0008](./0008-contributions.md), [reports.md](../reports.md)

FR-40 và FR-41 để ngỏ bốn điểm: ai được xuất, định dạng tệp, số dư đầu và cuối kỳ, khái niệm hộ gia đình. Hộ gia đình đã có đề xuất ở ADR-0004 mục 4 (bản đầu chỉ theo cá nhân). Ba điểm còn lại đề xuất ở đây.

## 1. Ai xem và xuất được

**Người quản lý quỹ:** Trưởng họ với mọi quỹ, Trưởng chi với quỹ chi mình. UC-34 và UC-35 chỉ nêu hai vai trò này. Ai xem được thì xuất được.

Báo cáo đóng góp có tên và số tiền từng người, kể cả người không đồng ý hiện tên trong danh sách ghi nhận. Người quản lý vốn đã thấy thông tin này khi đối chiếu biên lai, nên báo cáo không mở thêm quyền. Thành viên thường nhận `403`. Mỗi lần xuất tệp đều ghi nhật ký; Kỹ thuật viên không xem được nhật ký này.

## 2. Định dạng tệp

| Phương án | Được | Mất |
|---|---|---|
| **1. CSV** (đã triển khai) | Không thêm thư viện; mở được bằng Excel, Google Sheets | Không có định dạng, biểu đồ, nhiều trang tính |
| 2. XLSX | Trình bày đẹp, giữ kiểu số | Thêm dependency |
| 3. PDF | Hợp để in, ký | Thêm dependency và phông tiếng Việt; không tính lại được |

Tham số `format` đã có sẵn, thêm định dạng sau này không đổi đường dẫn.

## 3. Số dư đầu kỳ, cuối kỳ và bút toán đảo

- Giao dịch thuộc kỳ theo **ngày phát sinh** (`occurredAt`): ngày chuyển tiền với khoản thu, ngày chi với khoản chi, ngày lập với bút toán đảo.
- Số dư đầu kỳ = `openingBalance` của quỹ + mọi giao dịch trước kỳ. Số dư cuối kỳ = đầu kỳ + tổng thu − tổng chi.
- Tổng thu, tổng chi khớp sổ, gồm cả bút toán đảo; phần do đảo được tách riêng để người đọc không nhầm là thu, chi thật.
- Báo cáo đóng góp thì bỏ hẳn khoản đã bị đảo, vì câu hỏi là "ai đã đóng góp bao nhiêu".

**Hệ quả:** hệ thống chưa có khóa sổ. Xác nhận muộn một khoản chuyển tháng trước sẽ làm báo cáo tháng trước thay đổi. Tệp xuất vì vậy ghi thời điểm xuất.
