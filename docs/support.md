# Phiếu hỗ trợ (`apps/api/src/support`, UC-39)

Kỹ thuật viên (KTV) chỉ can thiệp dữ liệu khi có phiếu đã được người có thẩm quyền xác nhận. Quy tắc đang chờ nhóm xác nhận: [ADR-0009](./adr/0009-support-tickets.md).

## 1. Trạng thái

| Từ | Thao tác (`POST /api/support-tickets/:id/…`) | Đến | Ai làm |
|---|---|---|---|
| — | `POST /api/support-tickets` | `PENDING` (Trưởng họ gửi: `CONFIRMED`) | Thành viên đã liên kết hồ sơ |
| `PENDING` | `confirm` | `CONFIRMED` | Trưởng chi của chi liên quan hoặc Trưởng họ, không phải người gửi |
| `PENDING` | `reject` | `REJECTED` | Như trên |
| `PENDING`, `CONFIRMED` | `cancel` | `CANCELLED` | Người gửi |
| `CONFIRMED`, `NEEDS_FURTHER` | `accept` | `IN_PROGRESS` | KTV của dòng họ, không phải người gửi hoặc người xác nhận |
| `IN_PROGRESS` | `accept` | `IN_PROGRESS` | KTV khác, chỉ khi KTV đang xử lý đã bị khóa hoặc hết vai trò |
| `IN_PROGRESS` | `needs-further` | `NEEDS_FURTHER` | KTV đang xử lý |
| `NEEDS_FURTHER` | `supplement` | `NEEDS_FURTHER` | Người gửi |
| `IN_PROGRESS` | `resolve`, `reject` | `RESOLVED`, `REJECTED` | KTV đang xử lý |

`reject`, `needs-further`, `supplement`, `resolve` bắt buộc `{ "note": "…" }`. Giao diện dựa vào `availableActions` để hiện nút; tên trùng với đường dẫn. Hai thao tác đồng thời trên cùng trạng thái: một thao tác nhận `409`.

Chi liên quan lấy theo hồ sơ được chọn (`targetProfileId`), nếu không có thì theo hồ sơ người gửi. Phiếu chưa xác nhận không hiện với KTV (`404`).

## 2. Đọc phiếu

- `GET /api/support-tickets?scope=mine|managed|technical&status=&cursor=&limit=`
- Con trỏ không hợp lệ hoặc ngoài phạm vi được xem trả `400`.
- `GET /api/support-tickets/:id`: có `entries` (diễn biến) và `availableActions`.

## 3. Sửa hồ sơ Đã mất

`POST /api/support-tickets/:id/profile-correction` khi phiếu `IN_PROGRESS` và hồ sơ ở trạng thái `DECEASED`:

```json
{ "deathDate": "2001-05-05", "note": "Theo giấy chứng tử", "expectedUpdatedAt": "<correctableProfile.updatedAt>" }
```

- Chỉ nhận `fullName`, `birthDate`, `deathDate`, `deathCalendar`. Trường khác bị từ chối `400`: KTV không đổi được quan hệ huyết thống, chi, đời, giới tính, trạng thái sống, thu chi quỹ.
- Đi qua `ProfileService.applyProfileUpdateInTx`, nên giữ nguyên kiểm tra ngày, khóa lạc quan và đồng bộ lịch giỗ.
- Ghi hai dòng `AuditLog` có giá trị trước/sau: `UPDATE_PROFILE` trên hồ sơ và `SUPPORT_PROFILE_CORRECTION` trên phiếu, kèm căn cứ trong `reason`.
- Sửa nhầm thì sửa lại bằng một lần mới; không xóa nhật ký.
