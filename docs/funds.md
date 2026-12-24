# Quỹ dòng họ (`apps/api/src/funds`)

Phân hệ là **sổ ghi nhận thu chi**; tiền được chuyển ngoài hệ thống. Tiền tệ duy nhất là VND, số nguyên. Quy tắc đang chờ nhóm xác nhận: [ADR-0004 mục 3](./adr/0004-open-business-rules.md) và [ADR-0007](./adr/0007-funds-and-campaigns.md).

## 1. Quyền

| | Quỹ toàn họ (`CLAN`) | Quỹ chi (`BRANCH`) |
|---|---|---|
| Xem quỹ, số dư, đợt huy động | Mọi thành viên đã liên kết hồ sơ | Người trong chi, Trưởng chi đó, Trưởng họ |
| Tạo, sửa quỹ; tạo, sửa, đóng đợt | Trưởng họ | Trưởng chi đó, Trưởng họ |

Quỹ ngoài phạm vi xem trả `404`; xem được nhưng không quản lý được trả `403`. Mọi thao tác quản lý bị từ chối trong cùng dòng họ đều ghi `AuditLog` với hành động `FUND_ACCESS_DENIED` (BR-10).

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

- Gửi `balance` hoặc `openingBalance` bị từ chối `400`: số dư chỉ hình thành từ giao dịch.
- `409` khi trùng mã quỹ hoặc `expectedVersion` đã cũ; giao diện cần tải lại rồi cho người dùng nhập lại.
- `startDate`, `endDate` dạng `YYYY-MM-DD` theo giờ Việt Nam, tính cả ngày kết thúc.
- `canManage` cho biết có hiện nút quản lý hay không.

## 3. Số dư và cách ghi sổ

Số dư = `openingBalance` + tổng thu − tổng chi, tính bằng `getFundTotals`. Bút toán đảo là giao dịch ngược chiều nên tự bù trừ. Tiến độ đợt (`raisedAmount`) chỉ cộng khoản đóng góp đã duyệt và chưa bị đảo.

Mọi luồng ghi `FundTransaction` (B1-15, B2-11) phải làm trong một transaction, theo thứ tự:

```ts
await this.prisma.$transaction(async (tx) => {
  const fund = await lockFundInTx(tx, fundId); // khóa dòng quỹ TRƯỚC khi tính số dư
  const { balance } = (await getFundTotals(tx, [fund])).get(fund.id)!;
  // kiểm tra số dư, tạo FundTransaction, ghi AuditLog với cùng tx
});
```

`FundTransaction` là bảng chỉ-thêm: `UPDATE` và `DELETE` bị trigger chặn.

## 4. Sự kiện cho bảng tin (B3-17)

`FundDomainEventBus.onEvent(listener)` nhận `funds.campaign.created`, `.updated`, `.closed` sau khi transaction đã commit. `entityId` là mã đợt, dùng để giữ mỗi đợt một thẻ; `branchId` là phạm vi tối đa của bài đăng. Đợt tự hết hạn (`ENDED`) không phát sự kiện: thẻ so `endDate` với ngày hiện tại.

Bus chạy trong tiến trình và không lưu lại; nếu tiến trình dừng ngay sau khi commit thì sự kiện bị mất, nên bên nhận cần có lượt đối chiếu định kỳ.
