# ADR 0014: Ghi nhận trạng thái ly hôn trên quan hệ vợ chồng (UC-10, UC-12, UC-13)

- **Trạng thái**: Đề xuất — chờ nhóm xác nhận
- **Người đề xuất**: BE-1 (Huỳnh Long Bảo Khanh)
- **Ngày lập**: 2026-12-30
- **Liên quan**: [ADR-0002](./0002-account-profile-link-and-roles.md), [ADR-0003](./0003-recursive-cte-tree-query.md), [database.md](../database.md)

## Bối cảnh

Trước đây bảng `Relationship` chỉ có cột `active` (`Boolean`). Khi muốn ghi nhận hai vợ chồng đã ly hôn, cách duy nhất là đặt `active = false` (`DEACTIVATE_RELATIONSHIP`). Cách làm này gây ba vấn đề:

1. Người vợ hoặc chồng cũ bị tách khỏi thành phần liên thông của cây gia phả, rơi vào danh sách "hồ sơ chờ xếp vị trí" dù vẫn thuộc lịch sử dòng họ.
2. Con chung của hai người bị mất hiển thị một bên cha/mẹ trên cây khi mở rộng từ hộ gia đình.
3. Dữ liệu không phân biệt được giữa quan hệ **đang kết hôn**, **đã ly hôn**, và **quan hệ nhập nhầm bị gỡ bỏ**.

## Các phương án đã cân nhắc

| Phương án | Ưu điểm | Nhược điểm |
| --- | --- | --- |
| **1. Giữ `active = true`, thêm `endReason` (`RelationshipEndReason`) và `endDate` trên `Relationship`** *(chọn)* | Người đã ly hôn vẫn giữ vị trí trên cây và con chung giữ đủ cha/mẹ; toàn bộ truy vấn Recursive CTE, đếm vị trí (`connectedProfiles`/`unplaced`) và tính đời không phải sửa; phân biệt rạch ròi với gỡ quan hệ nhập nhầm (`active = false`); dễ mở rộng và khôi phục khi tái hôn hoặc ghi nhầm | Cần thêm 3 ràng buộc `CHECK` ở CSDL để bảo đảm chỉ `SPOUSE` có `endReason`, có `endDate` khi đã có `endReason` và `endDate >= startDate`; tầng đọc cây/hồ sơ cần xét thêm `endReason` (kèm che khi `REMOVED` theo BR-13) |
| 2. Dùng `active = false` kèm cột lý do (`endReason`), sửa mọi truy vấn cây/liên thông đọc thêm cạnh `active = false` có lý do `DIVORCED` | Tái sử dụng cột `active` theo nghĩa "hôn nhân còn hiệu lực" | Phải sửa toàn bộ Recursive CTE trong `TreeRepository`, truy vấn đếm vị trí, danh sách chờ xếp, kiểm tra trùng/vòng lặp, và dễ phát sinh lỗi bỏ sót điều kiện lọc giữa cạnh "ly hôn" với cạnh "gỡ nhầm" |
| 3. Thêm giá trị `EX_SPOUSE` vào enum `RelationType` | Không cần thêm cột mới cho lý do kết thúc | Đụng ràng buộc `@@unique([type, fromId, toId])` và dễ phát sinh hai cạnh song song cho cùng một cặp; phải cập nhật mọi nhánh `switch`/`if` kiểm tra `RelationType.SPOUSE` trên toàn codebase và phía frontend; vẫn cần thêm cột `endDate` riêng |

## Quyết định

1. **Mô hình dữ liệu (chọn phương án 1):**
   - Thêm enum `RelationshipEndReason` với giá trị `DIVORCED`.
   - Thêm hai cột tùy chọn `endReason: RelationshipEndReason?` và `endDate: DateTime? @db.Date` trên `Relationship`. `endReason = null` nghĩa là hôn nhân đang hiệu lực.
   - Giữ `active = true` khi ghi nhận ly hôn; `active = false` (`DEACTIVATE_RELATIONSHIP`) giữ nguyên nghĩa gỡ quan hệ ghi nhầm. Khi bật lại cạnh đã gỡ (`active = false -> true`), đặt lại `endReason = null, endDate = null`.
   - Không lưu riêng trạng thái góa: góa được suy ra từ `MemberStatus.DECEASED` của hồ sơ.
   - Bảo vệ toàn vẹn bằng 3 ràng buộc `CHECK` trong migration `20261230090000_relationship_end_reason`:
     - `chk_relationship_end_reason_spouse`: `"endReason" IS NULL OR "type" = 'SPOUSE'`
     - `chk_relationship_end_date_reason`: `"endDate" IS NULL OR "endReason" IS NOT NULL`
     - `chk_relationship_end_date_order`: `"endDate" IS NULL OR "startDate" IS NULL OR "endDate" >= "startDate"`

2. **Quy trình phê duyệt và hoàn tác (BR-01, BR-12):**
   - Không mở đường sửa trực tiếp: ghi nhận ly hôn và khôi phục hôn nhân (tái hôn giữa hai người hoặc sửa ghi nhầm ly hôn) đều đi qua `ProfileUpdateRequest` loại `ADD_RELATIVE` với hai thao tác tường minh `operation = 'RECORD_DIVORCE'` và `operation = 'RESTORE_MARRIAGE'`.
   - Dùng chung hàm kiểm tra điều kiện giữa lúc gửi đề nghị và lúc duyệt trong transaction (`assertCanRecordDivorce`, `assertCanRestoreMarriage`, `assertStartDateNotAfterEndDate`), cập nhật có điều kiện (`updateMany`) sau khi khóa hai đầu hồ sơ để chống ghi đồng thời, và ghi `AuditLog` (`RECORD_DIVORCE`, `RESTORE_MARRIAGE`) với đầy đủ `endReason`, `endDate`.
   - Nếu hai người đã ly hôn mà có yêu cầu tạo lại cạnh `SPOUSE` mới, trả `409` hướng dẫn gửi đề nghị khôi phục hôn nhân. Quan hệ cha/mẹ – con giữa hai người từng là vợ chồng vẫn bị chặn.

3. **Hiển thị trên cây, chi tiết hồ sơ và bảo mật xóa mềm (BR-13):**
   - API cây (`TreeMemberDto`, `TreeGraphEdgeDto`) và chi tiết hồ sơ (`ProfileRelationItemDto`) bổ sung cờ `isDivorced: boolean`; vợ/chồng đang hôn nhân được xếp trước người đã ly hôn.
   - Khi một trong hai hồ sơ ở trạng thái `REMOVED` ("Khuyết danh"), không làm lộ thông tin ly hôn: `isDivorced = false` trên cây/hồ sơ và `endReason = null, endDate = null` trên `GET /api/relationships`.

## Hệ quả

- **Không thay đổi `TreeRepository` và các truy vấn CTE:** toàn bộ đệ quy hậu duệ/tổ tiên, đếm vị trí `connectedProfiles`/`unconnectedCount` và tính đời hoạt động nguyên vẹn mà không phát sinh truy vấn phụ.
- **Tương thích ngược dữ liệu cũ:** mọi cạnh `SPOUSE` hiện có tự động nhận `endReason = NULL, endDate = NULL` (đang hôn nhân), không cần backfill.
- **Cần sinh lại Prisma Client** sau khi áp dụng migration `20261230090000_relationship_end_reason`.
- **Phía giao diện:** nhánh giao diện riêng sẽ sử dụng cờ `isDivorced` trên cây/chi tiết hồ sơ và thao tác `RECORD_DIVORCE` / `RESTORE_MARRIAGE` để dựng màn hình đề nghị và ký hiệu trực quan.
