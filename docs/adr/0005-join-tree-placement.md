# ADR-0005: Nối quan hệ phả hệ ngay khi gia nhập, gốc cây cố định và xử lý hồ sơ chờ xếp vị trí

- **Trạng thái:** Đề xuất — chờ nhóm xác nhận
- **Ngày đề xuất:** 22/12/2026
- **Phạm vi:** UC-04 (Xin gia nhập), UC-05 (Duyệt gia nhập), UC-06 (Mời thành viên), UC-07 (Khởi tạo dòng họ), UC-16 (Xem cây gia phả)
- **Liên quan:** `docs/adr/0002-account-profile-link-and-roles.md`, `docs/adr/0003-recursive-cte-tree-query.md`, `apps/api/prisma/schema.prisma`, `apps/api/src/join/`, `apps/api/src/genealogy/`, `apps/api/src/tree/`

---

## 1. Bối cảnh

Trước thay đổi này, luồng gia nhập dòng họ (UC-04/05), khởi tạo dòng họ (UC-07) và dựng cây gia phả (UC-16) tồn tại bốn điểm đứt gãy:

1. **Hồ sơ mới gia nhập bị tách rời khỏi cây:** Khi duyệt yêu cầu gia nhập và tạo hồ sơ mới, hệ thống chỉ tạo `MemberProfile` và liên kết `AccountProfileLink`, không tạo quan hệ (`Relationship`) với người thân nào. Thành viên mới mở cây gia phả không thấy mình trên sơ đồ và quản trị viên phải thao tác thêm một vòng đề nghị phả hệ riêng.
2. **Thiếu gốc cây cố định:** `TreeService` đoán gốc cây theo hồ sơ đời nhỏ nhất và số hậu duệ. Khi dòng họ có nhiều cụm rời (chẳng hạn cụm cha–con chưa nối về thủy tổ) hoặc mới khởi tạo (Cụ Tổ và người khởi tạo chưa nối nhau), việc đếm `unconnectedCount` chỉ đếm hồ sơ không có bất kỳ quan hệ nào nên bỏ sót các cụm rời; đồng thời thêm cha/mẹ cho thủy tổ không cập nhật gốc cây một cách có kiểm soát.
3. **Bế tắc phê duyệt theo BR-12 cho Trưởng họ ở cấp toàn họ:** Quy tắc BR-12 yêu cầu người đề nghị không được tự duyệt. Trước đây, khi Trưởng họ gửi đề nghị phả hệ ở cấp họ (ví dụ nối hồ sơ ở chi chưa có Trưởng chi, hồ sơ thuộc toàn họ hoặc nối liên chi), **không có ai khác đủ quyền duyệt được**, vì cấp họ chỉ duy nhất Trưởng họ có thẩm quyền.
4. **Người thân khác chi khi Trưởng chi duyệt:** Khi yêu cầu gia nhập được định tuyến về Trưởng chi nhưng người thân trên cây lại ở chi khác hoặc chưa thuộc chi, Trưởng chi không đủ quyền tạo quan hệ ngoài phạm vi chi mình (NFR-01) và trước đây thiếu luồng chuyển cấp rõ ràng lên Trưởng họ.

---

## 2. Định nghĩa chuẩn hóa

- **Gốc cây cố định:** `Clan.rootProfileId` (khóa ngoại tới `MemberProfile`, `ON DELETE SET NULL`).
- **Đã có vị trí (`PLACED`):** Hồ sơ đi tới được gốc cây qua các quan hệ `active` (`PARENT_CHILD` hoặc `SPOUSE`, không xét chiều), tính bằng một truy vấn Recursive CTE dùng `UNION` (`TreeRepository.getConnectedProfileIds`).
- **Chờ xếp vị trí (`WAITING`):** Hồ sơ có trạng thái khác `REMOVED` và chưa thuộc tập đã có vị trí (luôn tính theo gốc cố định của dòng họ, không phụ thuộc `rootId` trong query).
- **Quan hệ xếp vị trí (`PlacementRelation`):** `CHILD_OF` (là con của), `PARENT_OF` (là cha/mẹ của), `SPOUSE_OF` (là vợ/chồng của) người thân được chọn.

---

## 3. Các quyết định kiến trúc

### Quyết định 1: Phương án A — Nối quan hệ ngay trong bước duyệt gia nhập và khởi tạo dòng họ

- **Xin gia nhập (UC-04):** Bổ sung khai báo quan hệ có cấu trúc (`relationKind`: `CHILD_OF`, `PARENT_OF`, `SPOUSE_OF`, `OTHER`), `relativeName` (bắt buộc khi `BY_CLAN_CODE` với quan hệ có cấu trúc) và `relativeProfileId` (server tự xác định khi `BY_ACCOUNT_CODE`, không trả về cho người xin).
- **Duyệt gia nhập (UC-05):** `POST /api/join-requests/:id/approve` yêu cầu trường `placement` (`{ mode: 'CONNECT', relation, relativeProfileId }` hoặc `{ mode: 'UNDETERMINED' }`), chỉ được bỏ qua khi duyệt vào hồ sơ có sẵn **đã có vị trí**.
  - Khi `CONNECT`, hệ thống gọi `RelationshipService.applyCreateRelationshipInTx` trong **cùng một transaction** với tạo/liên kết hồ sơ, cập nhật yêu cầu, tạo `ApprovalDecision` và ghi `AuditLog`. Mọi lỗi kiểm trùng, vòng lặp tổ tiên hay phân quyền sẽ rollback toàn bộ giao dịch.
  - Đời (`generation`) khi `CONNECT` được tính tự động từ người thân (con = +1, vợ/chồng = bằng, cha/mẹ = −1; nhỏ hơn 1 thì để trống), bỏ qua giá trị `generation` client gửi. Hồ sơ có sẵn mà không tính được đời thì giữ đời cũ.
  - Khi nối một cụm rời, đời được lan truyền tới các hồ sơ thiếu đời trong cụm, không ghi đè đời đã có. Chỉ suy ngược từ con lên cha/mẹ khi cụm đã nối vào cây.
  - Thứ tự khóa trong transaction: gọi `acquireProfileLifecycleLocks` cho hồ sơ đích và người thân **trước** `SELECT ... FOR UPDATE` trên `Account` và `MemberProfile` để tránh khóa chéo (deadlock) với luồng xóa mềm.
- **Khởi tạo dòng họ (UC-07):** `POST /api/clans` luôn gán `Clan.rootProfileId = ancestorProfile.id`, đồng thời cho phép người khởi tạo khai báo `relationToAncestor` (`CHILD`, `DESCENDANT` kèm tối đa 20 `intermediates`, hoặc `UNKNOWN`).
- **Chuyển gốc khi bổ sung tổ tiên (UC-16):** Khi `applyCreateRelationshipInTx` tạo quan hệ `PARENT_CHILD` mà người con đang là `Clan.rootProfileId`, hệ thống chuyển gốc sang người cha/mẹ trong cùng transaction và ghi `AuditLog` `CHANGE_TREE_ROOT`.
  - **Đổi gốc phải do Trưởng họ đề nghị hoặc duyệt.** Trưởng chi tự thực hiện, hoặc duyệt đề nghị của người khác Trưởng họ, nhận `403` và cần chuyển cấp; điều kiện kiểm tra ở `applyCreateRelationshipInTx` nên áp dụng cho mọi luồng. Đề nghị do Trưởng họ gửi thì Trưởng chi duyệt được ([ADR-0010](./0010-clan-head-request-review.md)).
  - **Đời khi đổi gốc:** nếu gốc cũ là đời 1, gốc mới nhận đời 1 và mọi hồ sơ đã có đời trong dòng họ lùi một đời; số hồ sơ bị đổi ghi ở `shiftedProfiles` trong nhật ký. *Cần cả nhóm xác nhận vì thay đổi số đời đang hiển thị của toàn họ.*

### Quyết định 2: Cho phép Trưởng họ nối trực tiếp hồ sơ chờ khi không còn ai khác đủ quyền duyệt

- Bổ sung endpoint `POST /api/relationships/place` `{ profileId, relation, relativeProfileId, reason }` (chỉ cho Trưởng họ/Trưởng chi quản lý được cả hai hồ sơ; `reason` bắt buộc; hồ sơ đích phải đang chờ xếp vị trí, ngược lại trả `409`; người thân phải đã có vị trí trên cây, ngược lại trả `400`).
- Định nghĩa **"có người khác đủ quyền duyệt"**: hai hồ sơ cùng thuộc một chi (`branchId != null`) và chi đó có `BRANCH_HEAD` đang hiệu lực, tài khoản `ACTIVE`, khác người gọi. Riêng thao tác nối cha/mẹ cho gốc cây luôn coi là không có người khác, vì Trưởng chi không được đổi gốc. Hồ sơ đang chờ là của một Trưởng chi cũng vậy, vì yêu cầu về hồ sơ đó luôn được định tuyến lên Trưởng họ.
- Khi người gọi là **Trưởng họ** và **không có người khác đủ quyền duyệt**: hệ thống nối trực tiếp trong transaction, ghi `AuditLog` `PLACE_PROFILE_DIRECT` kèm lý do và cờ `br12Exception: true`, trả `{ mode: 'DIRECT' }`.
- Trong mọi trường hợp còn lại (Trưởng chi thực hiện, hoặc hai hồ sơ cùng chi có Trưởng chi khác đủ quyền duyệt): hệ thống tạo đề nghị `ADD_RELATIVE` (`CREATE_RELATIONSHIP`) qua `ProfileUpdateRequestService.createRequest`, trả `{ mode: 'REQUEST', requestId }`.
- Điều kiện kiểm tra Trưởng chi chạy bên trong transaction sau khi giữ khóa advisory `branch_head` của dòng họ để tránh bỏ sót Trưởng chi vừa được bổ nhiệm đồng thời.

### Quyết định 3: Người thân ở chi khác hoặc chưa thuộc chi do Trưởng họ duyệt

- Khi duyệt gia nhập với `CONNECT`, người duyệt phải thỏa `PolicyService.canManageMember` cho cả hồ sơ đích lẫn hồ sơ người thân (kiểm tra lại trong transaction sau khi khóa).
- Nếu Trưởng chi chọn người thân thuộc chi khác hoặc chưa thuộc chi, API trả `403` kèm hướng dẫn chuyển lên Trưởng họ.
- Bổ sung `POST /api/join-requests/:id/escalate` (bắt buộc lý do) để Trưởng chi chuyển yêu cầu lên Trưởng họ (`targetBranchId = null`), ghi `AuditLog` `ESCALATE_JOIN_REQUEST` và gửi thông báo `JOIN_REQUEST_ESCALATED`. Trả `409` nếu dòng họ không có Trưởng họ `ACTIVE` nào khác người gửi, vì khi đó không ai duyệt được (BR-12). Trên giao diện, Trưởng chi chỉ thấy hồ sơ thuộc chi mình trong bộ chọn người thân và thấy nút "Chuyển lên Trưởng họ"; Trưởng họ không thấy nút chuyển cấp này.
- Khi Trưởng họ duyệt và chọn tạo hồ sơ mới (đặc biệt sau khi yêu cầu được chuyển cấp có `targetScope.branchId = null`), giao diện cho phép chọn **"Chi của hồ sơ mới"** (`newProfileData.branchId`, tải đủ mọi chi của dòng họ). Lựa chọn *"Không thuộc chi nào (toàn họ)"* chỉ xuất hiện khi `targetScope.branchId` là `null` vì backend coi bỏ trống `newProfileData.branchId` là giữ theo chi của yêu cầu; mặc định điền theo chi của yêu cầu (nếu có), nếu không và đang chọn `CONNECT` thì theo chi của người thân được chọn (giữ nguyên khi người duyệt đã tự đổi), còn lại để toàn họ. Nếu lỗi tải danh sách chi, giao diện báo lỗi cạnh ô và chặn gửi để tránh âm thầm tạo hồ sơ không thuộc chi.

---

## 4. Các ngoại lệ quy tắc nghiệp vụ

### 4.1. Hai ngoại lệ có kiểm soát của BR-01 (thay đổi phả hệ phải qua đề nghị duyệt)

1. **Duyệt yêu cầu gia nhập (UC-05):** Bản thân yêu cầu gia nhập đã đi qua bước phê duyệt của Trưởng chi/Trưởng họ (và tuân thủ BR-12: người duyệt khác người xin). Việc nối quan hệ ngay trong cùng giao dịch phê duyệt giúp hồ sơ vừa gia nhập có vị trí hợp lệ ngay lập tức, tránh sinh hồ sơ mồ côi.
2. **Khởi tạo dòng họ (UC-07):** Hệ thống lúc này chưa có thành viên hay người duyệt nào khác; việc nối chuỗi Cụ Tổ → các đời trung gian → người khởi tạo là một phần nguyên tử của giao dịch khởi tạo dòng họ.

### 4.2. Ngoại lệ có kiểm soát của BR-12 (người tạo đề nghị không tự duyệt)

- **Lý do:** Đề nghị cấp họ (hồ sơ toàn họ, liên chi, hoặc chi chưa có Trưởng chi) do chính Trưởng họ gửi trước đây **không ai duyệt được**, vì ở cấp này chỉ duy nhất Trưởng họ có thẩm quyền phê duyệt.
- **Điều kiện giới hạn ngoại lệ:**
  - Chỉ áp dụng cho thao tác xếp vị trí hồ sơ đang chờ (`POST /api/relationships/place`, tức hồ sơ chưa nối tới gốc cây).
  - Chỉ áp dụng khi người gọi là `CLAN_HEAD` và không tồn tại Trưởng chi hiệu lực (`ACTIVE`, khác người gọi) quản lý chung chi của cả hai hồ sơ.
  - Bắt buộc nhập lý do (`reason`), ghi nhật ký kiểm toán `PLACE_PROFILE_DIRECT` kèm cờ `br12Exception: true` để truy vết minh bạch (FR-46).

---

## 5. Giới hạn đã biết

- `totalProfiles` đếm cả hồ sơ `REMOVED`, còn `unconnectedCount` thì không. Frontend không được giả định `connectedProfiles + unconnectedCount === totalProfiles`.
- **Phạm vi vẽ của sơ đồ cây gia phả:** Cây gia phả hiện chỉ vẽ **hậu duệ của nút gốc** (`PARENT_CHILD` xuôi từ gốc) và **vợ/chồng của họ** (`SPOUSE`).
- Do tập "đã có vị trí" tính theo đồ thị vô hướng từ gốc cây, các trường hợp đặc biệt sau được tính là **đã có vị trí (`PLACED`)** nhưng **chưa hiển thị trên sơ đồ cây hiện tại**:
  - Người được nối làm **cha/mẹ của dâu/rể** (bên thông gia không phải hậu duệ của gốc).
  - **Cha/mẹ thứ hai** của một hậu duệ nhưng chưa có cạnh vợ/chồng (`SPOUSE`) nối với người cha/mẹ đã nằm trên cây.
- Các trường hợp này vẫn được giữ đầy đủ trong bảng `Relationship` và `ProfileDetailDrawer` (ngăn kéo chi tiết hồ sơ); việc mở rộng hiển thị đa gốc / thông gia sẽ được cân nhắc ở các giai đoạn sau nếu dòng họ có nhu cầu.
