# Quỹ dòng họ (`apps/api/src/funds`)

Phân hệ là **sổ ghi nhận thu chi**; tiền được chuyển ngoài hệ thống. Tiền tệ duy nhất là VND, số nguyên. Quy tắc đang chờ nhóm xác nhận: [ADR-0004 mục 3](./adr/0004-open-business-rules.md), [ADR-0007](./adr/0007-funds-and-campaigns.md) và [ADR-0008](./adr/0008-contributions.md).

## 1. Quyền

| | Quỹ toàn họ (`CLAN`) | Quỹ chi (`BRANCH`) |
|---|---|---|
| Xem quỹ, số dư, đợt huy động | Mọi thành viên đã liên kết hồ sơ | Người trong chi, Trưởng chi đó, Trưởng họ |
| Tạo, sửa quỹ; tạo, sửa, đóng đợt | Trưởng họ | Trưởng chi đó, Trưởng họ |
| Gửi yêu cầu đóng góp | Mọi thành viên đã liên kết hồ sơ | Người xem được quỹ chi |
| Đối chiếu đóng góp, xem biên lai | Trưởng họ; yêu cầu của chính Trưởng họ thì một Trưởng chi (mục 5) | Trưởng chi đó, Trưởng họ; Trưởng họ góp vào quỹ của chi chưa có Trưởng chi thì một Trưởng chi khác |

Không ai xử lý được yêu cầu của chính mình (BR-12). Quỹ ngoài phạm vi xem trả `404`; xem được nhưng không quản lý được trả `403`. Mọi thao tác quản lý bị từ chối trong cùng dòng họ đều ghi `AuditLog` với hành động `FUND_ACCESS_DENIED` (BR-10).

## 2. API

| Phương thức | Đường dẫn | Ghi chú |
|---|---|---|
| `GET` | `/api/funds?scope=&branchId=&cursor=&limit=` | Kèm số dư |
| `POST` | `/api/funds` | `code`, `name`, `purpose`, `scope`, `branchId` (khi `BRANCH`) |
| `GET` / `PATCH` | `/api/funds/:id` | `PATCH` cần `expectedVersion`; không đổi được phạm vi |
| `GET` | `/api/campaigns?fundId=&status=&cursor=&limit=` | `status`: `UPCOMING`, `OPEN`, `ENDED`, `CLOSED` |
| `POST` | `/api/campaigns` | `fundId`, `name`, `purpose?`, `audience?`, `targetAmount`, `startDate`, `endDate` |
| `GET` / `PATCH` | `/api/campaigns/:id` | `PATCH` cần `expectedVersion`; đợt đã đóng trả `409` |
| `POST` | `/api/campaigns/:id/close` | `reason` bắt buộc khi đóng trước ngày kết thúc; không mở lại được |
| `POST` | `/api/contributions` | Xem mục 5 |
| `GET` | `/api/contributions?scope=&status=&fundId=&campaignId=&cursor=&limit=` | `scope`: `mine` (mặc định) hoặc `managed` |
| `GET` | `/api/contributions/:id` | Người gửi hoặc người được xử lý yêu cầu; người khác nhận `404` |
| `POST` | `/api/contributions/:id/approve` | Ghi một khoản thu |
| `POST` | `/api/contributions/:id/reject` | `reason` bắt buộc |
| `PATCH` | `/api/contributions/:id/honor-consent` | Chỉ người gửi |
| `GET` | `/api/contributions/honors?campaignId=&cursor=&limit=` | Danh sách ghi nhận đóng góp |
| `POST` | `/api/fund-transactions/expenses` | Ghi khoản chi kèm chứng từ & người thụ hưởng; hỗ trợ header `Idempotency-Key` |
| `GET` | `/api/fund-transactions/:id` | Chi tiết giao dịch quỹ và chứng từ (chỉ người xem được quỹ) |
| `GET` | `/api/fund-transactions/:id/history` | Chuỗi lịch sử đảo / điều chỉnh của giao dịch |
| `POST` | `/api/fund-transactions/:id/reverse` | Lập bút toán đảo giao dịch (`reason` bắt buộc; không đảo bút toán đảo) |
| `POST` | `/api/fund-transactions/:id/adjust` | Điều chỉnh khoản chi một bước (bút toán đảo + khoản chi thay thế trong 1 transaction) |

- Gửi `balance` hoặc `openingBalance` bị từ chối `400`: số dư chỉ hình thành từ giao dịch.
- `409` khi trùng mã quỹ hoặc `expectedVersion` đã cũ; giao diện cần tải lại rồi cho người dùng nhập lại.
- `startDate`, `endDate` dạng `YYYY-MM-DD` theo giờ Việt Nam, tính cả ngày kết thúc.
- `canManage` cho biết có hiện nút quản lý hay không.

## 3. Số dư và cách ghi sổ

Số dư = `openingBalance` + tổng thu − tổng chi, tính bằng `getFundTotals`. Bút toán đảo là giao dịch ngược chiều nên tự bù trừ. Tiến độ đợt (`raisedAmount`) chỉ cộng khoản đóng góp đã duyệt và chưa bị đảo.

Mọi luồng ghi `FundTransaction` (xác nhận đóng góp, B2-11) phải làm trong một transaction, theo thứ tự:

```ts
await this.prisma.$transaction(async (tx) => {
  const fund = await lockFundInTx(tx, fundId); // khóa dòng quỹ TRƯỚC khi tính số dư
  const { balance } = (await getFundTotals(tx, [fund])).get(fund.id)!;
  // kiểm tra số dư, tạo FundTransaction, ghi AuditLog với cùng tx
});
```

`FundTransaction` là bảng chỉ-thêm: `UPDATE` và `DELETE` bị trigger chặn.

## 4. Sự kiện cho bảng tin (B3-17)

`FundDomainEventBus.onEvent(listener)` nhận `funds.campaign.created`, `.updated`, `.closed` sau khi transaction đã commit. `entityId` là mã đợt, dùng để giữ mỗi đợt một thẻ; `branchId` là phạm vi tối đa của bài đăng. `funds.contribution.approved` phát khi một khoản đóng góp được xác nhận; `honorConsent = false` thì không được hiện tên người đóng góp. `funds.contribution.honor-changed` phát khi người đóng góp đổi lựa chọn sau khi khoản đã được xác nhận: `false` thì phải gỡ tên đã hiện; nếu nhận nhiều sự kiện của cùng `entityId`, lấy theo `occurredAt` mới nhất. Đợt tự hết hạn (`ENDED`) không phát sự kiện: thẻ so `endDate` với ngày hiện tại.

Bus chạy trong tiến trình và không lưu lại; nếu tiến trình dừng ngay sau khi commit thì sự kiện bị mất, nên bên nhận cần có lượt đối chiếu định kỳ.

## 5. Đóng góp và biên lai (UC-30, UC-31)

1. Tải biên lai theo luồng `presign → PUT → complete` trong [media-storage.md](./media-storage.md) với `purpose: "VOUCHER"`: ảnh tối đa 5 MB hoặc PDF tối đa 10 MB.
2. Gửi `POST /api/contributions`:

```json
{
  "campaignId": "…",
  "amount": 500000,
  "transferredDate": "2027-01-05",
  "transferContent": "NGUYEN VAN A ung ho khuyen hoc",
  "receiptMediaIds": ["…"],
  "honorConsent": true
}
```

3. Yêu cầu ở trạng thái `PENDING`, số dư chưa đổi, người quản lý quỹ nhận thông báo. `id` là mã tra cứu.
4. Người quản lý xem biên lai qua `GET /api/media/:mediaId/url`, rồi xác nhận hoặc từ chối. Người gửi nhận thông báo.

- Trưởng họ gửi đóng góp vào quỹ toàn họ, hoặc quỹ của chi không có Trưởng chi khác: mọi Trưởng chi đang hoạt động nhận thông báo, thấy yêu cầu trong `scope=managed` và một người xử lý thay ([ADR-0008](./adr/0008-contributions.md)). Giao diện dựa vào `canReview` để hiện nút.
- Bấm lặp hoặc hai người cùng xử lý: chỉ một lần thành công, các lần còn lại nhận `409`.
- Mỗi tệp chỉ làm biên lai cho một yêu cầu (`409` khi dùng lại); tệp đang làm ảnh đại diện, chân dung hoặc ảnh bài viết cũng bị từ chối (`409`), và ngược lại chứng từ không dùng lại làm các loại ảnh đó được. Gửi lại sau khi bị từ chối thì phải tải tệp lên lại.
- Ngày chuyển phải nằm trong thời gian đợt và không ở tương lai. Đợt hết hạn nhưng chưa đóng vẫn nhận; đợt đã đóng trả `409`. Yêu cầu gửi trước khi đóng vẫn xác nhận được.
- Danh sách ghi nhận chỉ gồm khoản đã xác nhận, chưa bị đảo và người đóng góp đồng ý; không có số tiền, không xếp hạng.
- Khoản chi (B2-11) dùng lại `FinancialVoucher.mediaAssetId`: mọi thành viên xem được quỹ thì xem được chứng từ khoản chi, và một hóa đơn dùng được cho nhiều khoản chi của cùng quỹ. Biên lai đóng góp không dùng lại được cho khoản chi (`409`). Chặn xóa và dọn tệp đã tính cả chứng từ gắn với `FundTransaction`.

## 6. Khoản chi, bút toán đảo và điều chỉnh (UC-32 / B2-11)

- Mọi thao tác ghi chi, đảo giao dịch và điều chỉnh đều gọi `lockFundInTx` (`FOR UPDATE`) trước khi tính số dư.
- **Chi vượt số dư:** chặn `409 Conflict`; đảo khoản **thu** làm âm số dư cũng chặn `409`.
- **Chống gửi lặp:** hỗ trợ header `Idempotency-Key` (hoặc trường `idempotencyKey` trong body) cho `POST /api/fund-transactions/expenses`; cùng khóa và cùng dữ liệu sẽ trả lại giao dịch đã tạo mà không trừ tiền hai lần, cùng khóa nhưng khác dữ liệu trả `409`.
- **Người thụ hưởng (`beneficiaryName`) và chứng từ (`voucherMediaIds`):** bắt buộc cho khoản chi và khoản chi thay thế (tối đa 150 ký tự, tối thiểu 1 chứng từ).
- **Điều chỉnh một bước:** chỉ áp dụng cho khoản chi; tạo bút toán đảo (`reversesId`) và khoản chi thay thế (`adjustmentOfId`) trong cùng transaction sau khi kiểm tra số dư cuối không âm. `GET /api/fund-transactions/:id/history` duyệt đủ cả chuỗi (`gốc → thay thế 1 → thay thế 2 → ...`).
- **Không sửa/xóa cứng:** không cung cấp API `PATCH`/`DELETE` cho `FundTransaction`.
