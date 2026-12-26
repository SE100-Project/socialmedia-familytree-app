# Báo cáo tài chính và đóng góp (`apps/api/src/reports`)

UC-34 và UC-35. Báo cáo nhân khẩu (UC-36) thuộc B2-13, chưa có. Quyết định đang chờ nhóm xác nhận: [ADR-0012](./adr/0012-financial-and-contribution-reports.md).

## 1. API

Chỉ người quản lý quỹ gọi được: Trưởng họ với mọi quỹ, Trưởng chi với quỹ chi mình. Bỏ trống `fundId` thì lấy mọi quỹ người gọi quản lý. Xem được quỹ nhưng không quản lý trả `403`; quỹ không xem được trả `404`. Cả hai đều ghi `FUND_ACCESS_DENIED` (BR-10).

| `GET` | Tham số | Trả về |
|---|---|---|
| `/api/reports/financial` | `from`, `to` (bắt buộc), `fundId` | Số dư đầu kỳ, tổng thu, tổng chi, số dư cuối kỳ của từng quỹ |
| `/api/reports/financial/export` | như trên, `format=csv` | Tệp CSV |
| `/api/reports/contributions` | `fundId`, `campaignId`, `contributorId`, `from`, `to`, `groupBy=person` | Tổng và số khoản của từng người |
| `/api/reports/contributions/items` | như trên, `cursor`, `limit` | Từng khoản, kèm mã đóng góp và mã giao dịch để đối chiếu |
| `/api/reports/contributions/export` | như trên (không phân trang), `format=csv` | Tệp CSV gồm tổng hợp và chi tiết |

`from`, `to` dạng `YYYY-MM-DD` theo giờ Việt Nam, tính cả hai đầu. Tiền là số nguyên VND.

## 2. Quy tắc tính

- **Tài chính:** khớp sổ giao dịch, gồm cả bút toán đảo. `incomeFromReversals` và `expenseFromReversals` là phần do đảo; muốn hiện thu, chi thật thì lấy tổng trừ phần này. Mỗi quỹ tính riêng, không cộng gộp.
- **Đóng góp:** chỉ khoản đã xác nhận và chưa bị đảo. Bút toán đảo của khoản chi cũng mang loại `INCOME` nhưng không phải đóng góp nên không tính.
- Khoản đóng góp bị đảo biến mất khỏi báo cáo đóng góp, còn trong báo cáo tài chính thì nó vẫn ở kỳ gốc và bút toán đảo nằm ở kỳ lập bút toán.
- Hồ sơ đã gỡ hiện "Khuyết danh", không kèm chi và đời (BR-13); số tiền vẫn nằm trong tổng.
- Danh sách xếp theo tên. Không xếp hạng người đóng góp.
- **Chưa hỗ trợ hộ gia đình:** `groupBy` khác `person` trả `400` ([ADR-0004](./adr/0004-open-business-rules.md) mục 4).

## 3. Tệp CSV

UTF-8 có BOM để Excel đọc đúng tiếng Việt. Đầu tệp ghi bộ lọc, kỳ và thời điểm xuất. Ô chữ bắt đầu bằng `=`, `+`, `-`, `@` (kể cả sau khoảng trắng) được thêm dấu nháy đơn để Excel không chạy như công thức.

Gọi API cần header `Authorization`, nên giao diện tải bằng `fetch` rồi lưu `Blob`, không dùng thẻ liên kết trực tiếp. Lọc theo một người không có khoản nào trong phạm vi báo cáo thì đầu tệp chỉ ghi mã đã nhập, không ghi tên.

Mỗi lần xuất ghi nhật ký `EXPORT_FINANCIAL_REPORT` hoặc `EXPORT_CONTRIBUTION_REPORT` kèm bộ lọc, `entityType` là `REPORT`. Trưởng họ xem được mọi bản ghi, Trưởng chi xem được bản ghi về quỹ chi mình; Kỹ thuật viên không xem được. Người làm Trưởng chi của nhiều chi mà xuất gộp mọi quỹ thì chỉ Trưởng họ xem được bản ghi đó.
