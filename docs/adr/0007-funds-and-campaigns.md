# ADR 0007: Quỹ và đợt huy động (UC-28, UC-29)

- **Trạng thái**: Đề xuất — chờ nhóm xác nhận
- **Người đề xuất**: BE-1 (Huỳnh Long Bảo Khanh)
- **Ngày lập**: 2026-12-25
- **Mã task**: B1-14 (P1, Sprint 5)
- **Liên quan**: [ADR-0004](./0004-open-business-rules.md) mục 3, [funds.md](../funds.md)

## Bối cảnh

Đặc tả FR-32, FR-33 để ngỏ: cách nhập số dư đầu, ai là người quản lý quỹ, xử lý đợt hết hạn và phạm vi xem. Các task đóng góp, khoản chi và sổ quỹ đều cần các điểm này.

## Quyết định đề xuất

| # | Điểm | Chọn | Đánh đổi |
|---|---|---|---|
| 1 | Số dư đầu | Quỹ mới luôn bắt đầu từ 0, API không nhận số dư | Đúng BR-09. Quỹ có sẵn tiền phải ghi bằng giao dịch có chứng từ; luồng đó chưa có và cần nhóm chốt ở B1-15 hoặc B2-11. |
| 2 | Người quản lý quỹ | Suy ra từ vai trò, không lưu tên người trên quỹ | Đổi Trưởng chi thì quyền tự chuyển theo. Không giao được quỹ cho một người không giữ vai trò. |
| 3 | Trưởng họ với quỹ chi | Được xem và quản lý | Theo `PolicyService.canManageFund` đã có, để chi chưa có Trưởng chi vẫn hoạt động. BR-10 chỉ nêu Trưởng chi, nên cần xác nhận. |
| 4 | Phạm vi xem | Quỹ toàn họ: cả họ; quỹ chi: trong chi | Theo phương án tạm ở EL-24. |
| 5 | Đổi phạm vi quỹ | Không cho | Tránh sổ của chi này lộ sang người xem khác. |
| 6 | Trạng thái đợt | Suy ra từ ngày và `closedAt` | Không cần tác vụ định kỳ và không bị lệch khi qua ngày. |
| 7 | Đóng đợt | Không mở lại; đóng sớm phải có lý do | Cần vận động tiếp thì tạo đợt mới. Đợt hết hạn nhưng chưa đóng thì vẫn gia hạn được. |
| 8 | Đối tượng tham gia | Chỉ là mô tả | Không dùng để chặn đóng góp vì chưa có định nghĩa nhóm đối tượng. |

## Hệ quả

- Migration `20261225100000_fund_and_campaign` gồm các ràng buộc sổ quỹ mà ADR-0004 giao cho B1-14, nên phải merge trước B2-11.
- Migration dừng nếu dữ liệu cũ có giao dịch số tiền không dương, giao dịch bị đảo hai lần, hoặc quỹ có phạm vi không khớp chi. Quỹ cũ chưa có mã được gán `QUY-<id>`.
