# Báo cáo tài chính, đóng góp, nhân khẩu và tương tác (`apps/api/src/reports`)

UC-34, UC-35, UC-36 và UC-38. Quyết định tài chính/đóng góp đang chờ nhóm xác nhận: [ADR-0012](./adr/0012-financial-and-contribution-reports.md).

## 1. API

Các API tài chính/chứng từ chỉ người quản lý quỹ gọi được: Trưởng họ với mọi quỹ, Trưởng chi với quỹ chi mình. Bỏ trống `fundId` thì lấy mọi quỹ người gọi quản lý. Xem được quỹ nhưng không quản lý trả `403`; quỹ không xem được trả `404`. Cả hai trường hợp tài chính ghi `FUND_ACCESS_DENIED` (BR-10). Báo cáo nhân khẩu `demographics` dùng riêng quyền Trưởng họ/Trưởng chi của phạm vi nhân khẩu.

| `GET` | Tham số | Trả về |
|---|---|---|
| `/api/reports/financial` | `from`, `to` (bắt buộc), `fundId` | Số dư đầu kỳ, tổng thu, tổng chi, số dư cuối kỳ của từng quỹ |
| `/api/reports/financial/export` | như trên, `format=csv` | Tệp CSV |
| `/api/reports/contributions` | `fundId`, `campaignId`, `contributorId`, `from`, `to`, `groupBy=person` | Tổng và số khoản của từng người |
| `/api/reports/contributions/items` | như trên, `cursor`, `limit` | Từng khoản, kèm mã đóng góp và mã giao dịch để đối chiếu |
| `/api/reports/contributions/export` | như trên (không phân trang), `format=csv` | Tệp CSV gồm tổng hợp và chi tiết |
| `/api/reports/demographics` | `scope` (`CLAN`/`BRANCH`), `branchId`, `status` (`ALL`/`ALIVE`/`DECEASED`), `year` (1900–2200) | Tổng nhân khẩu theo hồ sơ, phân bố giới tính/thế hệ/chi phái, biến động mới sinh/mới kết hôn trong năm và số bản ghi thiếu ngày |
| `/api/reports/demographics/export` | như trên, `format=csv` | Tệp CSV gồm tổng quan, các bảng phân bố và danh sách mới sinh/mới kết hôn |
| `/api/reports/engagement` | `year` hoặc `fromMonth`/`toMonth` (YYYY-MM, năm 1900–2200, tối đa 24 tháng), `scope` (`ALL`/`TOAN_HO`/`TRONG_CHI`), `branchId` | Số bài, bình luận, cảm xúc theo tháng và theo chuyên mục (kèm `categoryLabel`, `countingRule`, `note` BR-11) |

`from`, `to` dạng `YYYY-MM-DD` theo giờ Việt Nam, tính cả hai đầu. Tiền là số nguyên VND.

## 2. Quy tắc tính

- **Tài chính:** khớp sổ giao dịch, gồm cả bút toán đảo. `incomeFromReversals` và `expenseFromReversals` là phần do đảo; muốn hiện thu, chi thật thì lấy tổng trừ phần này. Mỗi quỹ tính riêng, không cộng gộp.
- **Đóng góp:** chỉ khoản đã xác nhận và chưa bị đảo. Bút toán đảo của khoản chi cũng mang loại `INCOME` nhưng không phải đóng góp nên không tính.
- Khoản đóng góp bị đảo biến mất khỏi báo cáo đóng góp, còn trong báo cáo tài chính thì nó vẫn ở kỳ gốc và bút toán đảo nằm ở kỳ lập bút toán.
- Hồ sơ đã gỡ hiện "Khuyết danh", không kèm chi và đời (BR-13); số tiền vẫn nằm trong tổng.
- Danh sách xếp theo tên. Không xếp hạng người đóng góp.
- **Chưa hỗ trợ hộ gia đình:** `groupBy` khác `person` trả `400` ([ADR-0004](./adr/0004-open-business-rules.md) mục 4).
- **Nhân khẩu và biến động (UC-36 / FR-42, FR-43):** chỉ Trưởng họ (toàn họ hoặc theo từng chi) và Trưởng chi (trong phạm vi chi mình quản lý). Đọc trong một transaction `RepeatableRead`. Đếm **hồ sơ thành viên chính thức** (kể cả chưa có tài khoản), không đếm tài khoản và không đếm yêu cầu đang chờ duyệt. Hồ sơ đã gỡ (`REMOVED`) luôn tách riêng ở `removedCount` và được che thành "Khuyết danh" trong danh sách kết hôn (BR-13). Biến động mới sinh tính theo `MemberProfile.birthDate`, mới kết hôn tính theo `Relationship(SPOUSE, active = true).startDate`, qua đời tính theo `deathDate` (không dùng `createdAt`); bản ghi thiếu ngày được thống kê riêng.

## 3. Tệp CSV

UTF-8 có BOM để Excel đọc đúng tiếng Việt. Đầu tệp ghi bộ lọc, kỳ và thời điểm xuất. Ô chữ bắt đầu bằng `=`, `+`, `-`, `@` (kể cả sau khoảng trắng) được thêm dấu nháy đơn để Excel không chạy như công thức.

Gọi API cần header `Authorization`, nên giao diện tải bằng `fetch` rồi lưu `Blob`, không dùng thẻ liên kết trực tiếp. Lọc theo một người không có khoản nào trong phạm vi báo cáo thì đầu tệp chỉ ghi mã đã nhập, không ghi tên.

Mỗi lần xuất ghi nhật ký `EXPORT_FINANCIAL_REPORT`, `EXPORT_CONTRIBUTION_REPORT` hoặc `EXPORT_DEMOGRAPHIC_REPORT` kèm bộ lọc, `entityType` là `REPORT`. Trưởng họ xem được mọi bản ghi, Trưởng chi xem được bản ghi về phạm vi chi mình; Kỹ thuật viên không xem được. Người làm Trưởng chi của nhiều chi mà xuất gộp nhiều chi/quỹ thì chỉ Trưởng họ xem được bản ghi đó.

## 4. Thống kê tương tác bảng tin (UC-38)

- **Phạm vi truy cập:** chỉ Trưởng họ (`CLAN_HEAD`: toàn họ, `TOAN_HO`, hoặc từng chi) và Trưởng chi (`BRANCH_HEAD`: chỉ các chi mình quản lý; `scope=TOAN_HO` hoặc chi ngoài phạm vi trả `403`). Thành viên thường và Kỹ thuật viên nhận `403`. Chi không tồn tại hoặc thuộc dòng họ khác trả `404`.
- **Tham số thời gian:** không truyền đồng thời `year` cùng `fromMonth`/`toMonth`. Nếu chỉ truyền một đầu `fromMonth` hoặc `toMonth`, hệ thống thống kê đúng 1 tháng đó. Miền năm hợp lệ là `1900–2200`, khoảng tối đa 24 tháng (mặc định 6 tháng gần nhất theo giờ Việt Nam).
- **Quy tắc tính (khớp `v_tuong_tac_bai_viet`):** chỉ tính bài viết `PUBLISHED`, bình luận `PUBLISHED` và lượt cảm xúc trên các bài viết đó; bài viết/bình luận đã chỉnh sửa vẫn được tính 1 lần; loại trừ bài viết/bình luận `HIDDEN` hoặc `DELETED`. Mọi tháng trống trong khoảng truy vấn được điền `0`.
- **Chuyên mục (`byCategory`):** chuẩn hóa mã qua `normalizePostCategoryInput`, gộp dữ liệu cũ lẫn mã chuẩn và trả kèm `categoryLabel` tiếng Việt.
- **BR-11:** chỉ trả số liệu mô tả trung lập kèm `countingRule` và `note`; không chấm điểm hay xếp hạng mức độ gắn kết.
