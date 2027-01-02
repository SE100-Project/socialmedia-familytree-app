# ADR 0004: Quy tắc nghiệp vụ còn mở (UC-09, UC-23, UC-32, UC-35, UC-41)

- **Trạng thái**: Điểm 1–4 đã áp dụng trong mã, điểm 5 còn là đề xuất; cả 5 điểm chờ nhóm xác nhận đủ (xem [Tình trạng áp dụng](#tình-trạng-áp-dụng))
- **Người đề xuất**: BE-1 (Huỳnh Long Bảo Khanh)
- **Ngày lập**: 2026-12-22
- **Mã task**: B1-11 (P0, Sprint 3)
- **Use case liên quan**: UC-09, UC-23, UC-32, UC-35, UC-41
- **Liên quan**: [schema.prisma](../../apps/api/prisma/schema.prisma), [ADR-0002](./0002-account-profile-link-and-roles.md), [ADR-0003](./0003-recursive-cte-tree-query.md), [database.md](../database.md), [architecture.md](../architecture.md)

---

## Bối cảnh chung

Trong tiến độ Sprint 3, đầu việc **B1-11 (P0)** cần làm rõ 5 quy tắc nghiệp vụ còn mở để gỡ chặn cho các đầu việc triển khai phụ thuộc: `B1-14`, `B1-16`, `B1-17` (BE-1); `B2-11`, `B2-12` (BE-2); `B3-06`, `B3-08` (BE-3), đồng thời làm cơ sở đồng bộ tài liệu OOAD ở `B1-00`.

ADR này chỉ ghi nhận **đề xuất tài liệu hóa quy tắc nghiệp vụ** và đối chiếu với lược đồ hiện tại (`apps/api/prisma/schema.prisma` cùng các migration); không thay đổi mã nguồn hay schema CSDL trong phạm vi ADR này. Phần chi tiết bên dưới mô tả mã nguồn tại ngày 24/12/2026: những chỗ ghi "hiện chưa có", "hiện chặn tạm" của điểm 1–4 nay đã được làm.

---

## Bảng tóm tắt 5 điểm

| # | Điểm (UC) | Quyết định đề xuất | Người cần xác nhận | Trạng thái | Ngày xác nhận |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 1 | Kế nhiệm Trưởng họ (UC-09) | Các Trưởng chi thống nhất ngoài hệ thống; KTV thực hiện chuyển quyền và ghi căn cứ khi Trưởng họ cũ `DECEASED`, người kế nhiệm `ALIVE` có tài khoản `ACTIVE` liên kết hồ sơ cùng họ, có đồng ý của **quá nửa (> 50%)** số Trưởng chi đương nhiệm (tính theo chi đang có Trưởng chi). Không làm bỏ phiếu trực tuyến; giữ `ElectionSession`/`ElectionVote` trong schema nhưng chưa dùng. Dòng họ không còn Trưởng chi nào: KTV chuyển quyền theo biên bản họp họ qua nhánh ngoại lệ `fallbackNoBranchHeads`. | Nhóm 7 (BE-1, BE-2, BE-3, FE-1, FE-2) | Đã áp dụng, chờ xác nhận đủ | |
| 2 | Quyền kiểm duyệt của KTV (UC-23) | KTV **không** được ẩn/xóa nội dung. Chỉ Trưởng họ (toàn họ) và Trưởng chi (chi mình) được kiểm duyệt, bắt buộc lý do và audit. Tác giả vẫn tự sửa/xóa bài của mình. | Nhóm 7 (BE-1, BE-2, BE-3, FE-1, FE-2) | Đã xác nhận & áp dụng | 2026-12-30 |
| 3 | Chi vượt số dư (UC-32) | **Chặn**, trả `409`. Kiểm tra số dư trong cùng transaction có khóa dòng `Fund`. Sai phiếu dùng bút toán đảo (`reversesId`), không sửa/xóa; người quản lý quỹ đó được lập bút toán đảo, bắt buộc lý do và audit. Đảo khoản **thu** làm số dư âm cũng bị chặn (`409`). Không đảo bút toán đảo; khoản **chi** sai được điều chỉnh trong một bước. Khoản chi bắt buộc có chứng từ và người thụ hưởng. | Nhóm 7 (BE-1, BE-2, BE-3, FE-1, FE-2) | Đã áp dụng, chờ xác nhận đủ | |
| 4 | Hộ gia đình (UC-35) | Bản đầu **chỉ báo cáo theo cá nhân**; ghi rõ báo cáo theo hộ là phần chưa làm của UC-35. Không suy hộ từ địa chỉ, chi hay quan hệ. Báo cáo theo hộ để sau khi khách hàng định nghĩa hộ. | Nhóm 7 (BE-1, BE-2, BE-3, FE-1, FE-2) | Đã áp dụng, chờ xác nhận đủ | |
| 5 | Xuất/xóa dữ liệu cá nhân (UC-41) | Chủ hồ sơ tự sửa trường được phép và được xuất dữ liệu **của chính mình**. Yêu cầu xóa: ẩn/ẩn danh dữ liệu cá nhân, **không xóa cứng** phả hệ, giao dịch, audit. Trưởng họ đang đương nhiệm không tự xóa được (`409`). | Nhóm 7 (BE-1, BE-2, BE-3, FE-1, FE-2) | Đề xuất, mới làm một phần | |

### Phản hồi rà soát

| Thành viên | Ý kiến | Ngày | Nguồn |
| :--- | :--- | :--- | :--- |
| BE-2 (SealKhoa) | Đồng ý cả 5 đề xuất, kèm yêu cầu bổ sung cho UC-09, UC-32, UC-35 và UC-41 (đã đưa vào bản này, một số điểm điều chỉnh theo mã nguồn và hồ sơ OOAD) | 2026-12-23 | Bình luận tại [PR #51](https://github.com/SE100-Project/socialmedia-familytree-app/pull/51) |
| BE-2 (SealKhoa), lần 2 | Đồng ý các điểm BE-1 đã điều chỉnh. Bổ sung cách xử lý UC-14 khi chỉ có một Trưởng chi, người nhận thông báo, chuỗi điều chỉnh khoản chi và cột người thụ hưởng (đã đưa vào bản này). Đề nghị chốt luôn nhánh ngoại lệ khi mẫu số = 0 (đưa vào ở lần 3) | 2026-12-23 | Bình luận tại [PR #51](https://github.com/SE100-Project/socialmedia-familytree-app/pull/51) |
| BE-2 (SealKhoa), lần 3 | Dẫn hai câu trả lời của khách hàng và đề nghị chốt nhánh `fallbackNoBranchHeads` khi mẫu số = 0, kèm điều kiện kích hoạt (đã đưa vào mục UC-09; BE-1 bổ sung cách tính khi Trưởng họ cũ kiêm Trưởng chi và việc tạo lịch giỗ) | 2026-12-23 | Bình luận tại [PR #51](https://github.com/SE100-Project/socialmedia-familytree-app/pull/51) |
| BE-2 (SealKhoa), lần 4 | Xác nhận chốt phía BE-2 cho toàn bộ ADR; đồng ý cách ghi nguồn khách hàng, loại vai trò Trưởng chi của Trưởng họ cũ khỏi mẫu số và việc tạo lịch giỗ; bổ sung điều kiện phát sự kiện qua đời và phạm vi người nhận thông báo ở nhánh ngoại lệ (đã đưa vào bản này) | 2026-12-24 | Bình luận tại [PR #51](https://github.com/SE100-Project/socialmedia-familytree-app/pull/51) |
| BE-3 (nxrthstxr) | Đồng ý điều kiện phát `genealogy.member.deceased` và việc không đưa `evidenceNote` vào thông báo ở nhánh ngoại lệ UC-09; bổ sung điều kiện hồ sơ `ALIVE` khi lấy người nhận, điều kiện gửi email ở T09-20 và tiêu đề email cho `CLAN_HEAD_TRANSFERRED` (đã đưa vào bản này); chưa nêu ý kiến về UC-23, UC-32, UC-35, UC-41 | 2026-12-24 | Bình luận tại [PR #51](https://github.com/SE100-Project/socialmedia-familytree-app/pull/51) |
| FE-1 (DavidHHH2404) | Đã approve và xác nhận đồng ý UC-41; đã làm hoặc duyệt phần áp dụng của UC-09, UC-23, UC-32, UC-35 | 2026-12-25 đến 2026-12-29 | PR [#63](https://github.com/SE100-Project/socialmedia-familytree-app/pull/63), [#70](https://github.com/SE100-Project/socialmedia-familytree-app/pull/70), [#73](https://github.com/SE100-Project/socialmedia-familytree-app/pull/73), [#74](https://github.com/SE100-Project/socialmedia-familytree-app/pull/74), [#111](https://github.com/SE100-Project/socialmedia-familytree-app/pull/111), [#118](https://github.com/SE100-Project/socialmedia-familytree-app/pull/118) |
| FE-2 (Pkhang16) | Đã approve xác nhận đồng ý UC-23, UC-32, UC-35, UC-41; đã duyệt màn hình kế nhiệm Trưởng họ (UC-09) | 2026-12-27 đến 2026-12-30 | PR [#74](https://github.com/SE100-Project/socialmedia-familytree-app/pull/74), [#118](https://github.com/SE100-Project/socialmedia-familytree-app/pull/118) |

### Tình trạng áp dụng

Tính đến 30/12/2026. Đồng ý với một điểm là bình luận/approve tại PR #51 hoặc PR #118, hoặc đã làm hay duyệt PR áp dụng điểm đó.

| Điểm (UC) | Đã merge | Đã đồng ý | Còn chờ | Ca kiểm thử tự động |
| :--- | :--- | :--- | :--- | :--- |
| 1. UC-09 | [#67](https://github.com/SE100-Project/socialmedia-familytree-app/pull/67) (API), [#74](https://github.com/SE100-Project/socialmedia-familytree-app/pull/74) (giao diện) | BE-1, BE-2, FE-1, FE-2 | BE-3 (mới nêu ý kiến về phần thông báo) | T09-1 đến T09-20: `apps/api/src/genealogy/succession.postgres.spec.ts` |
| 2. UC-23 | [#63](https://github.com/SE100-Project/socialmedia-familytree-app/pull/63) (API) | BE-1, BE-2, BE-3, FE-1, FE-2 | — | T23-1 đến T23-5: `apps/api/src/feed/feed-moderation.spec.ts` |
| 3. UC-32 | [#60](https://github.com/SE100-Project/socialmedia-familytree-app/pull/60) (ràng buộc CSDL), [#67](https://github.com/SE100-Project/socialmedia-familytree-app/pull/67) (API), [#70](https://github.com/SE100-Project/socialmedia-familytree-app/pull/70) (giao diện) | BE-1, BE-2, FE-1, FE-2 | BE-3 | T32-1 đến T32-14: `apps/api/src/funds/expenses.postgres.spec.ts` |
| 4. UC-35 | [#73](https://github.com/SE100-Project/socialmedia-familytree-app/pull/73) (API), [#111](https://github.com/SE100-Project/socialmedia-familytree-app/pull/111) (giao diện) | BE-1, BE-2, FE-1, FE-2 | BE-3 | T35-1 đến T35-5: `apps/api/src/reports/reports.postgres.spec.ts` |
| 5. UC-41 | [#40](https://github.com/SE100-Project/socialmedia-familytree-app/pull/40) (tự sửa & 7 trường riêng tư), `GET /api/profiles/me/export` & `POST /api/profiles/me/anonymize` + UI `MyProfilePrivacyCard` | BE-1, BE-2, FE-1, FE-2 | BE-3 | T41-1 đến T41-6: `apps/api/src/genealogy/profile-detail.spec.ts` |

---

## Chi tiết từng điểm đề xuất

### 1. Kế nhiệm Trưởng họ (UC-09)

- **Trạng thái**: Đã áp dụng, chờ nhóm xác nhận đủ
- **Người cần xác nhận**: Nhóm 7 (trọng tâm BE-1, BE-2 phụ trách `B2-12`)
- **Ngày xác nhận**:
- **Căn cứ**: `GL-22`, `BP-06`, `EL-09`, `EL-23`, `FR-12`, `B2-12`

#### Bối cảnh
Hiện có mâu thuẫn giữa tài liệu nghiệp vụ (không làm bỏ phiếu trực tuyến; `B2-12` mô tả KTV chuyển quyền và ghi căn cứ) và lược đồ Prisma (có sẵn hai bảng `ElectionSession` và `ElectionVote`). Ngoài ra, tài liệu nghiệp vụ chỉ nêu các Trưởng chi "thống nhất" mà chưa nêu ngưỡng tỷ lệ cụ thể; đề xuất chọn ngưỡng "quá nửa" (do BE-1 đề xuất ngày 2026-12-22) để một người phản đối hoặc vắng mặt không khiến dòng họ thiếu Trưởng họ, trong khi dòng họ có 2 chi vẫn cần cả hai chi đồng ý.

Khách hàng đã trả lời trên diễn đàn (ảnh chụp do BE-2 gửi tại [PR #51](https://github.com/SE100-Project/socialmedia-familytree-app/pull/51)):
- Trả lời ngày 2026-09-18, câu 1: khi Trưởng họ mất thì các Trưởng chi biểu quyết, hoặc tốt hơn là thêm vai trò Kỹ thuật viên để chọn người kế nhiệm **theo ý kiến thống nhất của các Trưởng chi**. Vai trò này có thể mở rộng để can thiệp kỹ thuật vào dữ liệu khi sửa lỗi.
- Một trả lời khác (ảnh không hiện ngày): chi có thể trống Trưởng chi, khi đó Trưởng họ xử lý yêu cầu của chi. Nhóm được đề xuất và thực hiện cách xử lý khác nếu tốt hơn.
- Khách hàng **chưa trả lời trực tiếp** trường hợp dòng họ không còn Trưởng chi nào. Nhánh ngoại lệ ở dưới là đề xuất của nhóm, dựa trên việc khách hàng cho phép nhóm tự đề xuất cách xử lý.

#### Quyết định đề xuất
- Các Trưởng chi thống nhất **ngoài hệ thống**; Kỹ thuật viên (KTV) là người thực hiện thao tác chuyển quyền và ghi nhận căn cứ trên hệ thống.
- KTV phải có vai trò `TECH_SUPPORT` hiệu lực ở **đúng dòng họ đó**; KTV của dòng họ khác bị từ chối (`403`).
- Điều kiện bắt buộc để chuyển quyền:
  1. Trưởng họ cũ đã được ghi nhận qua đời theo UC-14 (hồ sơ `DECEASED`), và dòng họ không còn `CLAN_HEAD` hiệu lực nào của người chưa `DECEASED` (nếu còn: `409`). Riêng nhánh ngoại lệ bên dưới cho phép ghi nhận qua đời ngay trong cùng transaction.
  2. Người kế nhiệm có trạng thái hồ sơ là `ALIVE`, có tài khoản ở trạng thái `ACTIVE` đã liên kết hồ sơ trong **cùng dòng họ**.
  3. Có căn cứ đồng ý của **quá nửa số Trưởng chi đương nhiệm**:
     - Tính theo chi: mỗi chi đang có Trưởng chi hiệu lực là 1 ý kiến; chi khuyết Trưởng chi không tính vào mẫu số. Vai trò Trưởng chi do **chính Trưởng họ cũ** nắm giữ cũng không tính (UC-08 hiện cho phép Trưởng họ kiêm Trưởng chi).
     - Tỷ lệ đồng ý phải **lớn hơn 50%** (đúng một nửa là chưa đủ; ví dụ 2/4 là chưa đủ, 2/2 ở họ có 2 chi mới đủ).
     - KTV ghi rõ danh sách chi nào đã đồng ý (`agreedBranchIds`). Hệ thống khử trùng danh sách; mỗi chi phải thuộc đúng dòng họ và đang có Trưởng chi hiệu lực, sai thì trả `400`.
     - Nếu chưa đủ quá nửa hoặc kết quả hòa: **chưa thực hiện chuyển quyền** (`409`). Nếu dòng họ không còn Trưởng chi nào đương nhiệm (mẫu số = 0) thì theo nhánh ngoại lệ bên dưới.
- **Nhánh ngoại lệ khi không còn Trưởng chi nào (mẫu số = 0)**, kể cả khi dòng họ chưa có chi:
  - Lý do: chỉ Trưởng họ bổ nhiệm được Trưởng chi (UC-08), và không còn ai duyệt được ghi nhận qua đời của Trưởng họ (UC-14), nên dòng họ sẽ bế tắc.
  - KTV gửi `fallbackNoBranchHeads = true`. Hệ thống tự tính mẫu số trong transaction và chỉ tiếp tục khi bằng 0; còn Trưởng chi thì trả `400`. Mẫu số = 0 mà không gửi cờ thì trả `409`, kèm hướng dẫn dùng nhánh này.
  - Bắt buộc `evidenceNote` ghi căn cứ là biên bản họp họ; bỏ trống thì trả `400`. Nhánh này không dùng `agreedBranchIds`.
  - Nếu Trưởng họ cũ chưa được ghi nhận qua đời, KTV gửi kèm ngày mất và loại lịch (thiếu thì trả `400`). Hệ thống ghi nhận qua đời, khóa tài khoản, đóng vai trò cũ và chuyển quyền trong **cùng một transaction**. Nếu hồ sơ đã `DECEASED` thì chỉ chuyển quyền.
  - Điều kiện của người kế nhiệm và yêu cầu KTV thuộc đúng dòng họ giữ nguyên.
  - Nhánh này không có người duyệt thứ hai như `BR-12`, nên phải đánh dấu rõ trên `AuditLog`. KTV không được ghi nhận qua đời ngoài nhánh này. Các giới hạn khác của KTV không đổi: không ẩn/xóa nội dung (UC-23), không ghi hay sửa sổ quỹ.
- Người kế nhiệm **được phép đang là Trưởng chi**. Khi đó hệ thống đóng vai trò `BRANCH_HEAD` cũ của người này trong cùng transaction và ghi `AuditLog`; mẫu số được tính **trước** khi đóng. Chi đó trở thành chi khuyết Trưởng chi, yêu cầu của chi do Trưởng họ xử lý (`BR-02`) cho tới khi có Trưởng chi mới.
- Sau khi chuyển quyền, ở luồng thường hệ thống thông báo cho người kế nhiệm và các Trưởng chi đang hiệu lực; ở nhánh ngoại lệ, thông báo cho **mọi thành viên có hồ sơ `ALIVE` và tài khoản `ACTIVE` trong dòng họ** (gồm người kế nhiệm), trừ tài khoản Trưởng họ cũ và tài khoản chỉ có vai trò KTV, vì nhánh này không có người duyệt thứ hai.
- Không xây dựng luồng bỏ phiếu trực tuyến; hai bảng `ElectionSession` và `ElectionVote` giữ nguyên trong `schema.prisma` nhưng chưa sử dụng.

#### Điều kiện tiên quyết ở UC-14
Theo UC-14 (bước 5 và 5a), `BP-05` và `BP-06`, ghi nhận qua đời của Trưởng họ phải thu hồi quyền cũ trước, sau đó mới chuyển quyền theo UC-09. Mã nguồn hiện **chặn tạm** việc này để chờ UC-09 (PR #25), nên điều kiện `DECEASED` ở trên **hiện chưa thể đạt**. `B2-12` cần xử lý trước:
- Gỡ chặn ghi nhận qua đời cho `CLAN_HEAD` đang đương nhiệm ở lúc tạo yêu cầu (`ProfileUpdateRequestService.prepareMarkDeceasedInTx`) và lúc duyệt (`ProfileService.applyDeathRecordInTx`). Giữ nguyên chặn **xóa mềm** hồ sơ Trưởng họ đang đương nhiệm.
- Bước thu hồi vai trò trong `applyDeathRecordInTx` hiện loại trừ `CLAN_HEAD`; cần đóng cả `CLAN_HEAD` (`validTo = now`) kèm `AuditLog`, cùng transaction với khóa tài khoản.
- Người duyệt yêu cầu ghi nhận qua đời của Trưởng họ là **một Trưởng chi đương nhiệm bất kỳ trong dòng họ, khác người tạo yêu cầu** (`BR-12`) và khác chính người được ghi nhận qua đời. Cần sửa định tuyến (`resolveRoutingInTx`) và bước kiểm quyền duyệt theo chi (`assertApproverCanManageBranches`), vì hiện yêu cầu bị chuyển về `CLAN_HEAD` (chính người đã mất) khi hồ sơ không thuộc chi nào hoặc chi khuyết Trưởng chi.
- Khi dòng họ chỉ có **đúng một** Trưởng chi đương nhiệm (không tính Trưởng họ kiêm Trưởng chi), người đó không được tạo yêu cầu ghi nhận qua đời cho Trưởng họ (`409`), vì `BR-12` sẽ khiến không còn ai duyệt. Thông báo lỗi hướng dẫn để một thành viên khác tạo, Trưởng chi này duyệt.
- Thông báo có yêu cầu mới gửi trực tiếp tới **mọi Trưởng chi đương nhiệm có tài khoản `ACTIVE`, trừ người tạo yêu cầu**. Không dùng `NotificationService.resolveApproverIds` với `branchId = null` cho trường hợp này, vì hàm đó trả về chính Trưởng họ đang được ghi nhận qua đời.
- Khi dòng họ không còn Trưởng chi nào đương nhiệm, không ai duyệt được yêu cầu này; KTV ghi nhận qua đời theo nhánh ngoại lệ ở trên.
- Từ lúc UC-14 được duyệt tới khi UC-09 hoàn tất, dòng họ tạm thời không có Trưởng họ; các yêu cầu cấp dòng họ giữ trạng thái `PENDING`.

#### Ràng buộc kỹ thuật (theo `schema.prisma` và migrations)
- `RoleAssignment`: vai trò sử dụng enum `RoleType` (`CLAN_HEAD`, `BRANCH_HEAD`, `TECH_SUPPORT`), kèm `clanId`, `branchId`, `validFrom`, `validTo`.
  - Vai trò hiệu lực được xác định bằng `validTo IS NULL`.
  - Ràng buộc DB hiện có (migration `20261221000000_integrity_constraints`): partial unique index `uq_role_clan_head_active` trên `RoleAssignment ("clanId") WHERE type = 'CLAN_HEAD' AND "validTo" IS NULL` và `uq_role_branch_head_active` trên `RoleAssignment ("branchId") WHERE type = 'BRANCH_HEAD' AND "validTo" IS NULL`.
  - Khi chuyển quyền trong cùng transaction: phải đảm bảo mọi bản ghi `CLAN_HEAD` cũ của dòng họ đã có `validTo` trước khi tạo bản ghi `CLAN_HEAD` mới; `uq_role_clan_head_active` bảo đảm hai thao tác chuyển quyền đồng thời chỉ cho tối đa một bản ghi `CLAN_HEAD` hiệu lực.
- Cách xác định Trưởng họ cũ: dòng họ phải có bản ghi `CLAN_HEAD` tiền nhiệm (`409` nếu chưa từng có); lấy bản ghi `CLAN_HEAD` gần nhất của dòng họ (`validTo DESC NULLS FIRST, validFrom DESC`), rồi kiểm tra hồ sơ liên kết (`MemberProfile.accountId` hoặc `AccountProfileLink`). Hồ sơ đã được ghi nhận qua đời sau đó bị xóa mềm (`status = REMOVED` nhưng vẫn còn `deathDate`) vẫn được chấp nhận là đã qua đời để không làm kẹt kế nhiệm; nếu dữ liệu cũ có hồ sơ đã qua đời nhưng vai trò còn `validTo IS NULL` thì đóng vai trò đó trong cùng transaction kèm `AuditLog`.
- `MemberProfile`: kiểm tra `status = MemberStatus.DECEASED` với Trưởng họ cũ và `status = MemberStatus.ALIVE`, `clanId` trùng dòng họ, `accountId != null` (kèm đối chiếu `AccountProfileLink` theo [ADR-0002](./0002-account-profile-link-and-roles.md)) với người kế nhiệm. Không làm thay đổi `Relationship` và `MemberProfile.generation`.
- `Account`: kiểm tra `status = AccountStatus.ACTIVE` đối với tài khoản người kế nhiệm; kiểm tra người thao tác có vai trò `RoleType.TECH_SUPPORT` hiệu lực của đúng `clanId`.
- `PolicyService.isTechSupport(user)` hiện **chưa nhận `clanId`**; `B2-12` cần thêm tham số tùy chọn `isTechSupport(user, clanId?)`. Khi không truyền `clanId` phải giữ hành vi cũ, vì các luồng gia nhập, lời mời và khởi tạo dòng họ đang dùng hàm này để chặn KTV của mọi dòng họ.
- Khóa đồng thời: dùng chung khóa `acquireTxAdvisoryLock(tx, 'branch_head', clanId)` với UC-08 để tập Trưởng chi (mẫu số) không đổi giữa chừng; sau đó gọi `acquireProfileLifecycleLocks` một lần cho cả hồ sơ Trưởng họ cũ và hồ sơ người kế nhiệm.
- `Branch` + `RoleAssignment`: mẫu số = số `Branch` thuộc `clanId` hiện có bản ghi `RoleAssignment` loại `BRANCH_HEAD` còn hiệu lực (`validTo IS NULL` hoặc `validTo > now`) với tài khoản đang ở trạng thái `Account.status = ACTIVE` (đồng bộ với UC-14 để tránh bế tắc khi Trưởng chi bị khóa tài khoản; loại chi không có Trưởng chi hiệu lực và chi do chính tài khoản Trưởng họ cũ làm Trưởng chi).
- `ElectionSession` & `ElectionVote`: giữ nguyên trong schema, không đọc/ghi trong luồng UC-09 bản đầu.
- Thông báo: gọi `NotificationService.notifyInTx` trong cùng transaction chuyển quyền (xem [notifications.md](../notifications.md)), không phát domain event riêng. Hiện **chưa có** mã loại thông báo và `refType` cho chuyển quyền; `B2-12` thêm loại `CLAN_HEAD_TRANSFERRED` và `refType` `ROLE_ASSIGNMENT` vào `notification.types.ts` (gồm `NOTIFICATION_TYPES`, `NOTIFICATION_REF_TYPES`, `buildNotificationContent()` và một `case` trong `getEmailSubject()` để email không dùng tiêu đề mặc định chung) và tài liệu thông báo. Gửi kèm email (`email: true`) vì đây là thay đổi quản trị cấp dòng họ; `email: true` chỉ tạo email khi tài khoản có `email` và SMTP đã được cấu hình, còn thông báo trong ứng dụng luôn được tạo. Nội dung thông báo chỉ nêu việc chuyển quyền và mã tham chiếu, không chứa `evidenceNote` (`FR-48`).
- Người nhận thông báo ở nhánh ngoại lệ: gộp `MemberProfile.accountId` và `AccountProfileLink` của dòng họ với điều kiện `MemberProfile.status = ALIVE` (áp dụng cho cả hồ sơ lấy qua `MemberProfile.accountId` lẫn hồ sơ `profile` của `AccountProfileLink`), khử trùng, loại tài khoản Trưởng họ cũ và chỉ lấy tài khoản `ACTIVE` (tài khoản chỉ có vai trò KTV không nằm trong tập này), cũng gửi kèm email (`email: true`). Cần lọc `ALIVE` vì `ProfileService.applySoftDeleteInTx` chuyển hồ sơ sang `REMOVED` nhưng chưa khóa `Account` và chưa gỡ liên kết, nên chỉ lọc `Account.status = ACTIVE` thì tài khoản của hồ sơ đã xóa mềm vẫn nhận thông báo.
- Nhánh ngoại lệ dùng lại `ProfileService.applyDeathRecordInTx` (sau khi gỡ chặn ở UC-14) với `actorId` là KTV. Sau khi commit chỉ phát sự kiện `genealogy.member.deceased` (như luồng duyệt UC-14 để tạo lịch giỗ UC-15) khi nhánh này thực sự chuyển hồ sơ Trưởng họ cũ từ `ALIVE` sang `DECEASED`; hồ sơ đã `DECEASED` từ trước thì không phát lại.
- **Lưu ý đối chiếu schema**: `RoleAssignment` hiện không có cột riêng lưu căn cứ chuyển quyền hay danh sách `branchId` đồng ý; do đó căn cứ và danh sách chi đồng ý cần được ghi đầy đủ vào `AuditLog` (`reason`, `before`, `after`, `actorId` — được bảo vệ chỉ-thêm bởi trigger `trg_audit_log_append_only`). Với nhánh ngoại lệ, `evidenceNote` lưu vào `reason` và `after` có `mode: 'NO_ACTIVE_BRANCH_HEADS_FALLBACK'`.

#### Hệ quả cho task phụ thuộc
- **`B2-12` (BE-2)** và giao diện liên quan **`F1-16`**: hoàn thành điều kiện tiên quyết ở UC-14 nêu trên; triển khai API/service chuyển quyền Trưởng họ cho `TECH_SUPPORT` đúng dòng họ với kiểm tra điều kiện hồ sơ/tài khoản, kiểm tra `agreedBranchIds` và ngưỡng `> 50%` theo danh sách chi có `BRANCH_HEAD` hiệu lực, đóng `BRANCH_HEAD` cũ của người kế nhiệm (nếu có), ghi `AuditLog` chứa rõ các chi đồng ý, gửi thông báo, triển khai nhánh ngoại lệ khi mẫu số = 0, và không xây UI/API phiên bầu trên `ElectionSession`/`ElectionVote`.
- **`B1-00` (BE-1)**: sau khi nhóm xác nhận, cập nhật `BP-06`, `GL-22`, `EL-23` và UC-09 trong hồ sơ OOAD (hiện ghi trường hợp không còn Trưởng chi là chờ khách hàng xác nhận), bổ sung ngoại lệ ghi nhận qua đời của KTV vào [ADR-0002](./0002-account-profile-link-and-roles.md) mục 4, và báo khách hàng cách xử lý nhóm đã chọn.
- Không cần tạo migration xóa hay sửa `ElectionSession`/`ElectionVote` ở giai đoạn hiện tại.

#### Ca kiểm thử

| Mã | Đầu vào / Kịch bản | Kết quả mong đợi |
| :-: | :--- | :--- |
| T09-1 | Trưởng họ cũ có `MemberProfile.status = ALIVE`, KTV gửi yêu cầu chuyển quyền | Trả `409 Conflict`; không thay đổi `RoleAssignment` |
| T09-2 | Người kế nhiệm chưa liên kết tài khoản (`MemberProfile.accountId = null`) hoặc `Account.status = LOCKED` | Từ chối; không thay đổi `RoleAssignment` |
| T09-3 | Dòng họ có 4 chi đang có Trưởng chi hiệu lực; KTV ghi nhận 2 chi đồng ý (2/4 = 50%) | Trả `409 Conflict` vì đúng một nửa chưa lớn hơn 50% |
| T09-4 | Dòng họ có 4 chi đang có Trưởng chi hiệu lực; KTV ghi nhận 3 chi đồng ý (3/4 = 75%) với Trưởng họ cũ `DECEASED` và người kế nhiệm hợp lệ | Chuyển quyền thành công; tạo `CLAN_HEAD` mới và ghi `AuditLog` gồm 3 chi đồng ý |
| T09-5 | Dòng họ có 5 chi, trong đó 2 chi khuyết Trưởng chi (mẫu số = 3); KTV ghi nhận 2/3 chi đang có Trưởng chi đồng ý (> 50%) | Chuyển quyền thành công; chi khuyết Trưởng chi không tính vào mẫu số |
| T09-6 | Dòng họ không còn chi nào có Trưởng chi hiệu lực (mẫu số = 0); KTV không gửi `fallbackNoBranchHeads` | Trả `409 Conflict` kèm hướng dẫn dùng nhánh ngoại lệ; không thay đổi `RoleAssignment` |
| T09-7 | Hai yêu cầu chuyển quyền hợp lệ chạy đồng thời trên cùng dòng họ | Chỉ một yêu cầu thành công; còn đúng một `CLAN_HEAD` có `validTo IS NULL` (bảo vệ bởi `uq_role_clan_head_active`); toàn bộ `Relationship` và `MemberProfile.generation` không đổi |
| T09-8 | KTV chỉ có vai trò `TECH_SUPPORT` ở dòng họ khác gửi yêu cầu chuyển quyền | Trả `403 Forbidden`; không thay đổi `RoleAssignment` |
| T09-9 | `agreedBranchIds` chứa chi lặp lại; hoặc chứa chi thuộc dòng họ khác, chi khuyết Trưởng chi | Chi lặp lại chỉ tính một ý kiến; chi khác họ hoặc khuyết Trưởng chi thì trả `400 Bad Request` |
| T09-10 | Người kế nhiệm hợp lệ đang là Trưởng chi của một chi | Chuyển quyền thành công; `BRANCH_HEAD` cũ có `validTo` trong cùng transaction và có `AuditLog`; mẫu số vẫn tính chi đó |
| T09-11 | Trưởng chi khác người tạo duyệt yêu cầu ghi nhận qua đời của Trưởng họ đang đương nhiệm (UC-14) | Hồ sơ `DECEASED`, tài khoản `LOCKED`, `CLAN_HEAD` có `validTo`, có `AuditLog`; sau đó UC-09 thực hiện được |
| T09-12 | Chuyển quyền thành công; và trường hợp transaction bị rollback | Thành công: người kế nhiệm và các Trưởng chi đang hiệu lực có thông báo; rollback: không có thông báo nào được tạo |
| T09-13 | Dòng họ có đúng một Trưởng chi đương nhiệm; người này tự tạo yêu cầu ghi nhận qua đời của Trưởng họ | Trả `409 Conflict`; thành viên khác tạo yêu cầu thì Trưởng chi này duyệt được |
| T09-14 | Tạo yêu cầu ghi nhận qua đời của Trưởng họ khi dòng họ có nhiều Trưởng chi, trong đó một người có tài khoản `LOCKED` | Các Trưởng chi có tài khoản `ACTIVE` (trừ người tạo) nhận thông báo; Trưởng họ đang được ghi nhận qua đời và tài khoản `LOCKED` không nhận |
| T09-15 | Mẫu số = 0 (kể cả dòng họ chưa có chi), Trưởng họ cũ đã `DECEASED`; KTV gửi `fallbackNoBranchHeads = true` kèm `evidenceNote`, người kế nhiệm hợp lệ | Chuyển quyền thành công; `AuditLog` có `evidenceNote` và `mode: 'NO_ACTIVE_BRANCH_HEADS_FALLBACK'`; không phát lại `genealogy.member.deceased` |
| T09-16 | Dòng họ còn ít nhất một Trưởng chi hiệu lực (không phải Trưởng họ cũ); KTV gửi `fallbackNoBranchHeads = true` | Trả `400 Bad Request`; không thay đổi `RoleAssignment` |
| T09-17 | Mẫu số = 0, hồ sơ Trưởng họ cũ còn `ALIVE`; KTV gửi cờ, `evidenceNote`, ngày mất và loại lịch; và trường hợp transaction lỗi giữa chừng | Thành công: hồ sơ cũ `DECEASED`, tài khoản cũ `LOCKED`, `CLAN_HEAD` cũ có `validTo`, có `CLAN_HEAD` mới, phát `genealogy.member.deceased` đúng một lần và có lịch giỗ; lỗi: không thay đổi nào được lưu |
| T09-18 | Mẫu số = 0, KTV gửi cờ nhưng bỏ trống `evidenceNote`; hoặc Trưởng họ cũ chưa `DECEASED` mà thiếu ngày mất hay loại lịch | Trả `400 Bad Request`; không thay đổi hồ sơ và `RoleAssignment` |
| T09-19 | Trưởng chi hiệu lực duy nhất chính là Trưởng họ cũ, chưa được ghi nhận qua đời | Mẫu số = 0; nhánh ngoại lệ thực hiện được và vai trò `BRANCH_HEAD` đó cũng được đóng |
| T09-20 | Nhánh ngoại lệ thành công; dòng họ có thành viên `ACTIVE`, thành viên `LOCKED`, thành viên có hồ sơ `REMOVED` nhưng tài khoản còn `ACTIVE`, thành viên vừa có `accountId` vừa có `AccountProfileLink`, và một tài khoản chỉ có vai trò KTV | Mỗi thành viên có hồ sơ `ALIVE` và tài khoản `ACTIVE` (gồm người kế nhiệm) nhận đúng một thông báo `IN_APP`, kèm một email khi tài khoản có `email` và SMTP đã cấu hình; tài khoản `LOCKED`, tài khoản của hồ sơ `REMOVED`, Trưởng họ cũ và KTV không nhận; nội dung thông báo không chứa `evidenceNote` |

---

### 2. Quyền kiểm duyệt của KTV (UC-23)

- **Trạng thái**: Đã xác nhận & áp dụng
- **Người cần xác nhận**: Nhóm 7 (trọng tâm BE-1, BE-3 phụ trách `B3-08`)
- **Ngày xác nhận**: 2026-12-30
- **Căn cứ**: `BP-08`, [ADR-0002](./0002-account-profile-link-and-roles.md) mục 4

#### Bối cảnh
Theo [ADR-0002](./0002-account-profile-link-and-roles.md) mục 4 và `BP-08`, Kỹ thuật viên (`TECH_SUPPORT`) là vai trò vận hành kỹ thuật, không có hồ sơ phả hệ và không có quyền truy cập hay sửa dữ liệu nghiệp vụ dòng họ. Tuy nhiên, trong hồ sơ OOAD cũ, dòng `SH-05` vẫn còn câu chữ nêu KTV "hỗ trợ xử lý bài viết không phù hợp", gây mâu thuẫn với `BP-08`. Đề xuất bám theo `BP-08` và sẽ cập nhật đồng bộ lại dòng `SH-05` trong đầu việc `B1-00`.

#### Quyết định đề xuất
- KTV (`TECH_SUPPORT`) **không** được ẩn hoặc xóa nội dung (bài viết, bình luận) trên bảng tin.
- Chỉ **Trưởng họ** (phạm vi toàn họ) và **Trưởng chi** (phạm vi chi mình quản lý) được thực hiện kiểm duyệt ẩn/xóa nội dung; thao tác kiểm duyệt **bắt buộc có lý do** và **ghi nhật ký kiểm toán (`AuditLog`)**.
- **Tác giả** bài viết vẫn có quyền tự sửa/xóa bài viết của chính mình.

#### Ràng buộc kỹ thuật (theo `schema.prisma` và migrations)
- `Post`: các cột `id`, `clanId`, `branchId` (`null` = bài toàn họ, khác `null` = bài thuộc chi), `authorId`, `status` (`ContentStatus`: `PUBLISHED`, `HIDDEN`, `DELETED`).
- `Comment`: các cột `id`, `postId`, `authorId`, `status` (`ContentStatus`: `PUBLISHED`, `HIDDEN`, `DELETED`).
- `RoleAssignment`: chỉ `RoleType.CLAN_HEAD` (đúng `clanId`) và `RoleType.BRANCH_HEAD` (đúng `branchId` của `Post`, không bao gồm bài toàn họ `branchId = null` hay bài thuộc chi khác) có quyền kiểm duyệt. `PolicyService.canModeratePost(user, postClanId, postBranchId, authorAccountId)` hiện đã phản ánh đúng phạm vi này và không cấp quyền cho `TECH_SUPPORT`.
- `AuditLog`: ghi trong cùng transaction với cập nhật trạng thái `Post`/`Comment`, lưu `actorId`, `reason`, `before`, `after`.
- **Lưu ý đối chiếu schema**:
  - `Post` và `Comment` hiện không có cột riêng lưu lý do kiểm duyệt hay người/thời điểm kiểm duyệt; thông tin này được lưu tại `AuditLog`.
  - `AuditLog.reason` là `String?` (cho phép `NULL` ở tầng DB), nên quy tắc "bắt buộc lý do" phải được kiểm tra nghiêm ngặt ở tầng DTO/Service trước khi cập nhật.

#### Hệ quả cho task phụ thuộc
- **`B3-08` (BE-3)** (ghim, kiểm duyệt, sửa/xóa nội dung): tái sử dụng `PolicyService.canModeratePost`, tách rõ nhánh tác giả tự sửa/xóa với nhánh quản trị viên kiểm duyệt (nhánh kiểm duyệt bắt buộc `reason` không rỗng và ghi `AuditLog`), chặn `TECH_SUPPORT` bằng `403`.
- **`B1-17` (BE-1)** (hỗ trợ và tra cứu audit, UC-39, UC-40 — liên quan gián tiếp): không cung cấp thao tác cho KTV ẩn hoặc xóa nội dung thông qua luồng hỗ trợ.
- **`B1-00` (BE-1)**: sửa lại mô tả dòng `SH-05` trong hồ sơ OOAD để thống nhất với `BP-08` sau khi nhóm xác nhận.

#### Ca kiểm thử

| Mã | Đầu vào / Kịch bản | Kết quả mong đợi |
| :-: | :--- | :--- |
| T23-1 | Tài khoản có vai trò `TECH_SUPPORT` gọi API ẩn hoặc xóa bài viết | Trả `403 Forbidden`; `Post.status` không đổi |
| T23-2 | Tài khoản `BRANCH_HEAD` của Chi A gọi API ẩn bài viết thuộc Chi B (hoặc bài toàn họ `branchId = null`) | Trả `403 Forbidden`; `Post.status` không đổi |
| T23-3 | Trưởng họ hoặc Trưởng chi đúng phạm vi gọi API ẩn bài viết nhưng bỏ trống `reason` | Trả `400 Bad Request`; `Post.status` không đổi |
| T23-4 | Trưởng họ (toàn họ) hoặc Trưởng chi (đúng chi mình) ẩn bài viết kèm `reason` hợp lệ | Thành công; `Post.status` chuyển sang `HIDDEN` và sinh bản ghi `AuditLog` có `actorId` và `reason` |
| T23-5 | Tác giả gọi API tự sửa hoặc tự xóa bài viết của chính mình | Được phép thực hiện theo luồng tác giả |

---

### 3. Chi vượt số dư (UC-32)

- **Trạng thái**: Đã áp dụng, chờ nhóm xác nhận đủ
- **Người cần xác nhận**: Nhóm 7 (trọng tâm BE-1, BE-2 phụ trách `B2-11`)
- **Ngày xác nhận**:
- **Căn cứ**: `EL-29`, `FR-37`, `BP-12`, `NFR-07`

#### Bối cảnh
Tài liệu yêu cầu không cho phép sửa/xóa giao dịch quỹ đã ghi sổ và phải điều chỉnh bằng bút toán đảo, nhưng chưa làm rõ: (1) khi chi vượt số dư có chặn hoàn toàn hay chỉ cảnh báo, (2) ai được lập bút toán đảo, và (3) nếu đảo một khoản **thu** làm số dư quỹ xuống âm thì xử lý thế nào. Trong đó, việc quy định người quản lý quỹ đó được lập bút toán đảo và chặn đảo khoản thu làm số dư âm là đề xuất mới để nhóm rà soát và xác nhận.

#### Quyết định đề xuất
- **Chặn** mọi khoản chi vượt quá số dư hiện tại của quỹ, trả về HTTP `409 Conflict` và không tạo giao dịch.
- Việc tính và kiểm tra số dư phải thực hiện trong **cùng một transaction** có **khóa dòng `Fund`** để tránh vượt số dư khi có nhiều thao tác chi/đảo đồng thời.
- Khi ghi sai phiếu: **không sửa, không xóa** giao dịch đã ghi sổ; bắt buộc lập **bút toán đảo** trỏ tới giao dịch gốc qua `reversesId`.
- **Người quản lý quỹ đó** là người có quyền lập bút toán đảo, **bắt buộc có lý do** và **ghi nhật ký kiểm toán (`AuditLog`)**.
- Lập bút toán đảo cho một khoản **thu** (`INCOME`) nếu khiến số dư quỹ bị âm cũng **bị chặn (`409 Conflict`)**.
- **Không được đảo một bút toán đảo** (giao dịch có `reversesId` khác `null`): trả `400`.
- Mỗi khoản chi phải có **ít nhất 1 chứng từ** (`FR-37`, `BP-12`); bút toán đảo không bắt buộc chứng từ mới.
- Mỗi khoản chi phải có **người thụ hưởng** (`FR-37`): chỉ lưu tên cá nhân hoặc đơn vị, tối đa 150 ký tự, không lưu số điện thoại hay số tài khoản; bỏ trống thì trả `400`. Khoản thu và bút toán đảo để trống. Được sửa người thụ hưởng khi điều chỉnh một bước.
- **Điều chỉnh một bước, chỉ áp dụng cho khoản chi**: trong cùng một transaction, tạo bút toán đảo và khoản chi thay thế, cả hai liên kết với giao dịch gốc (`NFR-10`). Số dư được kiểm tra **sau cả hai bút toán**; nếu âm thì trả `409` và không tạo bút toán nào. Bắt buộc lý do và `AuditLog`.
- Khoản chi thay thế vẫn được điều chỉnh tiếp (gốc → thay thế 1 → thay thế 2). Mỗi giao dịch chỉ có tối đa một bản thay thế trực tiếp; màn hình và API lịch sử phải duyệt theo cả chuỗi, không chỉ một cấp.
- Khoản thu từ đóng góp bị ghi sai: chỉ lập bút toán đảo, không điều chỉnh một bước; thành viên gửi yêu cầu đóng góp mới. `ContributionRequest` gốc giữ `APPROVED`. Lý do: `contributionRequestId` là `@unique` nên khoản thu thay thế sẽ mất liên kết với người đóng góp và làm sai báo cáo UC-35.

#### Ràng buộc kỹ thuật (theo `schema.prisma` và migrations)
- `Fund`: các cột `id`, `clanId`, `branchId` (`null` khi `scope = FundScope.CLAN`, khác `null` khi `scope = FundScope.BRANCH`), `scope`, `name`, `openingBalance` (`Decimal(18, 0)`).
  - Không có cột số dư lưu sẵn trên `Fund`; trong transaction cần khóa dòng quỹ (`SELECT id, "openingBalance" FROM "Fund" WHERE id = $1 FOR UPDATE`) rồi tính số dư từ `openingBalance` cộng tổng `INCOME` trừ tổng `EXPENSE` trên `FundTransaction`.
  - Mọi luồng ghi `FundTransaction` (`B1-14`, `B1-15`, `B2-11`) dùng chung cách khóa dòng `Fund` này.
  - Quyền quản lý quỹ đối chiếu qua `PolicyService.canManageFund(user, fund.clanId, fund.branchId)` (quỹ `CLAN`: `CLAN_HEAD`; quỹ `BRANCH`: `CLAN_HEAD` hoặc `BRANCH_HEAD` của chi đó).
- `FundTransaction`: các cột `id`, `fundId`, `type` (`TransactionType.INCOME | EXPENSE`), `amount` (`Decimal(18, 0)`), `occurredAt`, `description`, `contributionRequestId` (`@unique`), `reversesId` (`String?`), `createdById`, `createdAt`.
  - Bút toán đảo giữ nguyên giao dịch gốc và tạo một bản ghi `FundTransaction` mới cùng `fundId`, mang loại ngược chiều với giao dịch gốc (`EXPENSE` để đảo `INCOME`, `INCOME` để đảo `EXPENSE`) và gán `reversesId = original.id`.
  - `AuditLog`: ghi lý do đảo (`reason`) và thông tin giao dịch gốc/bút toán đảo trong cùng transaction (`NFR-07`).
- **Migration ràng buộc quỹ do BE-1 thực hiện ở `B1-14`, merge trước `B2-11`** (không sửa schema trong ADR này; các mục dưới đây hiện đều **chưa có**):
  - `FundTransaction.reversesId`: thêm `@unique` và khóa ngoại tự tham chiếu tới `FundTransaction.id` (`ON DELETE RESTRICT`).
  - Thêm cột `adjustmentOfId` (`String?`, `@unique`, khóa ngoại tự tham chiếu `ON DELETE RESTRICT`) để khoản chi thay thế trỏ về giao dịch gốc. `@unique` của PostgreSQL cho phép nhiều giá trị `NULL`, nên không cần partial unique index riêng cho hai cột trên.
  - Thêm cột `beneficiaryName` (`String?`) lưu người thụ hưởng, không gộp vào `description`. Cột cho phép `NULL` nên không ảnh hưởng dữ liệu cũ; việc bắt buộc với khoản chi kiểm tra ở DTO/Service.
  - `CHECK (amount > 0)` trên `FundTransaction`.
  - Trigger chỉ-thêm `trg_fund_transaction_append_only`, dùng lại hàm `fn_append_only()` đã có.
  - Chuyển lệnh xóa `FundTransaction` trong `apps/api/prisma/seed.ts` vào transaction có lối thoát `app.allow_append_only_purge`; test dọn dữ liệu qua `withAppendOnlyPurge`.
- **Lưu ý đối chiếu schema**:
  - Ràng buộc DB ở trên là lớp bảo vệ cuối; tầng Service vẫn phải kiểm tra trùng đảo và số tiền dương trong transaction đang khóa dòng `Fund` để trả đúng mã lỗi.
  - `FundTransaction` chưa có cột `reason` tách biệt với `description`; lý do đảo lưu bắt buộc trong `AuditLog.reason` (và có thể ghi kèm trong `description`).

#### Hệ quả cho task phụ thuộc
- **`B2-11` (BE-2)** (khoản chi và điều chỉnh giao dịch bằng giao dịch đảo, phối hợp **`B1-14`**): bắt buộc dùng khóa dòng `Fund` (`FOR UPDATE`) cho cả tạo khoản chi lẫn lập bút toán đảo khoản thu; không cung cấp API sửa/xóa `FundTransaction`; kiểm tra quyền bằng `PolicyService.canManageFund`; từ chối `409` khi số dư âm hoặc khi giao dịch đã bị đảo trước đó; từ chối `400` khi thiếu `reason`, thiếu chứng từ khoản chi, thiếu người thụ hưởng của khoản chi hoặc khi đảo một bút toán đảo; hỗ trợ điều chỉnh khoản chi một bước bằng `reversesId` và `adjustmentOfId`.
- **`B1-14` (BE-1)** (quản lý quỹ và đợt huy động, UC-28, UC-29): cung cấp quỹ (`Fund`), cách tính số dư nhất quán và migration ràng buộc quỹ nêu trên để `B1-15`, `B2-11` sử dụng.
- **`B1-15` (BE-1)** (gửi và duyệt đóng góp, UC-30, UC-31): khi duyệt đóng góp phải khóa dòng `Fund` cùng cách trước khi tạo giao dịch thu.
- **`B1-16` (BE-1)** (báo cáo tài chính và đóng góp, UC-34, UC-35): cần tính toán nhất quán với cơ chế bút toán đảo `reversesId`.

#### Ca kiểm thử

| Mã | Đầu vào / Kịch bản | Kết quả mong đợi |
| :-: | :--- | :--- |
| T32-1 | Tạo khoản chi có `amount` bằng đúng số dư hiện tại của `Fund` | Thành công; tạo `FundTransaction` loại `EXPENSE`, số dư mới bằng `0` |
| T32-2 | Tạo khoản chi có `amount` lớn hơn số dư hiện tại của `Fund` | Trả `409 Conflict`; không tạo bản ghi `FundTransaction` |
| T32-3 | Hai yêu cầu chi chạy đồng thời trên cùng `Fund`, từng khoản đều nhỏ hơn số dư nhưng tổng hai khoản vượt số dư | Chỉ một yêu cầu thành công, yêu cầu còn lại trả `409 Conflict`; số dư không âm |
| T32-4 | Người quản lý quỹ lập bút toán đảo kèm lý do cho một giao dịch hợp lệ | Tạo bản ghi `FundTransaction` mới có `reversesId` trỏ về giao dịch gốc; giao dịch gốc giữ nguyên không bị sửa/xóa; ghi `AuditLog` có `reason` |
| T32-5 | Người quản lý quỹ lập bút toán đảo cho một khoản **thu** (`INCOME`) nhưng số dư quỹ hiện tại nhỏ hơn số tiền khoản thu đó | Trả `409 Conflict`; không tạo giao dịch đảo vì làm số dư âm |
| T32-6 | Lập bút toán đảo nhưng bỏ trống lý do | Trả `400 Bad Request`; không tạo giao dịch đảo |
| T32-7 | Gửi yêu cầu đảo hai lần cho cùng một `FundTransaction` (tuần tự hoặc đồng thời) | Chỉ một bút toán đảo được tạo thành công; yêu cầu còn lại trả `409 Conflict` |
| T32-8 | Lập bút toán đảo cho một giao dịch vốn là bút toán đảo (`reversesId` khác `null`) | Trả `400 Bad Request`; không tạo giao dịch |
| T32-9 | Tạo khoản chi không kèm chứng từ | Trả `400 Bad Request`; không tạo giao dịch |
| T32-10 | Điều chỉnh một khoản chi hợp lệ kèm lý do và chứng từ | Tạo đủ bút toán đảo (`reversesId`) và khoản chi thay thế (`adjustmentOfId`) cùng trỏ về giao dịch gốc; giao dịch gốc không đổi; ghi `AuditLog` có `reason` |
| T32-11 | Điều chỉnh một khoản chi với số tiền mới làm số dư sau cùng âm | Trả `409 Conflict`; không tạo bút toán đảo lẫn khoản chi thay thế |
| T32-12 | Duyệt đóng góp và tạo khoản chi đồng thời trên cùng `Fund` | Hai thao tác được xử lý tuần tự theo khóa dòng `Fund`; số dư khớp sổ giao dịch và không âm |
| T32-13 | Tạo khoản chi bỏ trống người thụ hưởng hoặc dài quá 150 ký tự | Trả `400 Bad Request`; không tạo giao dịch |
| T32-14 | Điều chỉnh một khoản chi thay thế thêm lần nữa; sau đó thử điều chỉnh lại giao dịch gốc | Lần đầu thành công, lịch sử trả đủ chuỗi gốc → thay thế 1 → thay thế 2; lần sau trả `409 Conflict` vì giao dịch gốc đã bị đảo |

---

### 4. Hộ gia đình (UC-35)

- **Trạng thái**: Đã áp dụng, chờ nhóm xác nhận đủ
- **Người cần xác nhận**: Nhóm 7 (trọng tâm BE-1 phụ trách `B1-16`)
- **Ngày xác nhận**:
- **Căn cứ**: `EL-24`, `FR-41`

#### Bối cảnh
UC-35 có nhắc tới nhu cầu thống kê đóng góp theo cá nhân và theo hộ gia đình, nhưng hiện chưa có định nghĩa nghiệp vụ về "hộ gia đình" từ khách hàng và trong `schema.prisma` cũng không tồn tại thực thể hay trường dữ liệu nào đại diện cho hộ gia đình. Việc tự suy đoán hộ gia đình từ địa chỉ, chi nhánh hay quan hệ hôn nhân/cha-con dễ gây sai lệch dữ liệu tài chính.

#### Quyết định đề xuất
- Bản đầu **chỉ triển khai báo cáo đóng góp theo cá nhân**; ghi rõ trong tài liệu và giao diện/hợp đồng API rằng báo cáo theo hộ gia đình là phần **chưa làm** của UC-35 ở bản đầu.
- Chỉ tính `ContributionRequest` đã `APPROVED`, bù trừ theo `reversesId` của giao dịch thu tương ứng. Bút toán đảo của khoản **chi** cũng mang loại `INCOME` nhưng không phải đóng góp, nên không được tính.
- **Không** tự suy diễn hộ gia đình từ địa chỉ, chi (`Branch`) hay quan hệ phả hệ (`Relationship`).
- Báo cáo theo hộ gia đình sẽ thực hiện ở giai đoạn sau, khi khách hàng đưa ra định nghĩa chính thức về hộ gia đình.

#### Ràng buộc kỹ thuật (theo `schema.prisma` và migrations)
- `ContributionRequest`: gồm `id`, `campaignId`, `requesterId`, `amount` (`Decimal(18, 0)`), `transferredAt`, `status` (`RequestStatus`: `PENDING`, `APPROVED`, `REJECTED`, `CANCELLED`). Trigger `trg_contribution_status_transition` đảm bảo trạng thái chỉ chuyển từ `PENDING` sang `APPROVED` hoặc `REJECTED`.
- `FundTransaction`: gồm `id`, `fundId`, `type` (`INCOME`/`EXPENSE`), `amount`, `contributionRequestId` (`@unique` — mỗi yêu cầu đóng góp đã duyệt sinh tối đa 1 giao dịch thu), `reversesId`, `createdById`.
- `Campaign`: gồm `id`, `fundId`, `name`, `startAt`, `endAt`.
- `MemberProfile` và `Branch`: không có model `Household` hay cột `householdId` — khớp với phạm vi chỉ báo cáo theo cá nhân ở bản đầu.
- **Lưu ý đối chiếu schema**:
  - `ContributionRequest.requesterId` và `FundTransaction.createdById` hiện là cột `String` chưa khai báo FK trực tiếp sang `Account` trong `schema.prisma`.
  - Các giao dịch thu (`FundTransaction` loại `INCOME`) không gắn với `ContributionRequest` (`contributionRequestId IS NULL`) hiện chỉ có `createdById` (người ghi sổ), chưa có cột riêng định danh người đóng góp; báo cáo đóng góp cá nhân UC-35 cần bám vào `ContributionRequest` đã `APPROVED` liên kết `FundTransaction` và bù trừ đúng các bút toán đảo (`reversesId`).

#### Hệ quả cho task phụ thuộc
- **`B1-16` (BE-1)** (báo cáo tài chính và đóng góp, UC-34, UC-35) và màn hình báo cáo tương ứng: chỉ cung cấp tham số tổng hợp theo cá nhân (và theo quỹ/đợt/khoảng thời gian nếu thuộc phạm vi task), từ chối rõ hoặc không hỗ trợ tham số nhóm theo hộ ở bản đầu.
- Không thêm bảng `Household` hay cột hộ gia đình vào `schema.prisma` khi chưa có định nghĩa từ khách hàng.

#### Ca kiểm thử

| Mã | Đầu vào / Kịch bản | Kết quả mong đợi |
| :-: | :--- | :--- |
| T35-1 | Có các `ContributionRequest` ở trạng thái `PENDING` và `REJECTED` cùng các khoản `APPROVED` | Báo cáo chỉ tính các khoản `APPROVED`; các khoản `PENDING` và `REJECTED` không được cộng vào tổng |
| T35-2 | Một giao dịch thu từ khoản đóng góp đã duyệt sau đó bị đảo bằng bút toán có `reversesId` | Tổng báo cáo phản ánh đúng sau khi bù trừ bút toán đảo, không bị tính thừa |
| T35-3 | Nhiều cá nhân đóng góp nhiều khoản đã duyệt trong cùng quỹ/đợt | Tổng theo từng cá nhân khớp chính xác với tổng các khoản đã duyệt (sau bù trừ đảo nếu có) của cá nhân đó |
| T35-4 | Client gửi yêu cầu nhóm báo cáo theo hộ gia đình | Không được hỗ trợ ở bản đầu (trả lỗi/phản hồi rõ chưa hỗ trợ nhóm theo hộ); tuyệt đối không tự gom nhóm theo địa chỉ, chi hay quan hệ |
| T35-5 | Quỹ có một khoản chi bị đảo (sinh giao dịch `INCOME` có `reversesId`) | Tổng đóng góp theo cá nhân không đổi |

---

### 5. Xuất và xóa dữ liệu cá nhân (UC-41)

- **Trạng thái**: Đề xuất, mới làm một phần
- **Người cần xác nhận**: Nhóm 7 (trọng tâm BE-1, BE-3 phụ trách `B3-06`)
- **Ngày xác nhận**:
- **Căn cứ**: `EL-26`, `NFR-11`, `NFR-10`, `BR-13`

#### Bối cảnh
Hệ thống cần bảo đảm quyền kiểm soát dữ liệu cá nhân của chủ hồ sơ (tự cập nhật trường được phép, xuất dữ liệu của mình, yêu cầu xóa dữ liệu cá nhân), đồng thời không được phá vỡ tính toàn vẹn của cây gia phả (`BR-13` — giữ nút cầu nối và quan hệ thế hệ), sổ quỹ tài chính và nhật ký kiểm toán chỉ-thêm (`NFR-10`).

#### Quyết định đề xuất
- **Chủ hồ sơ** được tự sửa các trường thông tin được phép và được **xuất dữ liệu cá nhân của chính mình** (không được xuất dữ liệu cá nhân của người khác).
- Đối với **yêu cầu xóa dữ liệu cá nhân**: thực hiện **ẩn hoặc ẩn danh** dữ liệu cá nhân; **không xóa cứng** dữ liệu phả hệ (hồ sơ cầu nối và quan hệ), giao dịch tài chính và nhật ký kiểm toán (`AuditLog`).
- **Trưởng họ đang đương nhiệm** không tự xóa dữ liệu cá nhân được: trả `409`, vì hồ sơ chuyển `REMOVED` sẽ làm UC-09 không thể thực hiện.
- Với thành viên khác (gồm Trưởng chi), khi xử lý yêu cầu xóa phải thực hiện trong một transaction: ẩn danh dữ liệu, chuyển hồ sơ sang `REMOVED`, đóng mọi `RoleAssignment` đang hiệu lực và khóa tài khoản (`LOCKED`).

#### Ràng buộc kỹ thuật (theo `schema.prisma` và migrations)
- `Account`: gồm `id`, `displayName`, `phone` (`@unique`, không cho phép `NULL`), `email` (`String? @unique`), `gender`, `birthDate`, `avatarMediaId`, `status` (`AccountStatus`: `ACTIVE`, `LOCKED`).
- `MemberProfile`: gồm `id`, `clanId`, `branchId`, `accountId` (`String? @unique`), `fullName` (không cho phép `NULL`), `gender` (không cho phép `NULL`), `phone`, `email`, `address`, `hometown` (`String?`, thông tin liên hệ trên hồ sơ, tách với `Account.phone`/`Account.email` dùng đăng nhập), `bio`, `birthDate`, `deathDate`, `status` (`MemberStatus`: `ALIVE`, `DECEASED`, `REMOVED`), `generation`, `version` (khóa lạc quan), `portraitMediaId`.
  - Theo `BR-13` và [ADR-0003](./0003-recursive-cte-tree-query.md): khi hồ sơ chuyển sang ẩn danh/xóa mềm (`REMOVED`), các cạnh `Relationship` giữ nguyên để không làm đứt nhánh con cháu và tầng hiển thị che thông tin cá nhân thành `"Khuyết danh"`.
- `PrivacySetting`: gồm `profileId` (`@unique`) và 7 trường phạm vi hiển thị (`VisibilityScope`: `PRIVATE`, `BRANCH`, `CLAN`): `phoneScope`, `emailScope`, `addressScope` (mặc định `BRANCH`) và `hometownScope`, `birthDateScope`, `bioScope`, `avatarScope` (mặc định `CLAN`).
- `FundTransaction`, `ContributionRequest`, `ApprovalDecision`, `AuditLog`: giữ nguyên bản ghi (trong đó `AuditLog` và `ApprovalDecision` có trigger chỉ-thêm `trg_audit_log_append_only`, `trg_approval_decision_append_only` ở tầng DB).
- **Lưu ý đối chiếu schema**:
  - Schema hiện **chưa có bảng/trạng thái riêng** để lưu và theo dõi yêu cầu xóa/ẩn danh dữ liệu cá nhân (ví dụ quy trình chờ xử lý hay mốc thời gian ẩn danh).
  - Do `Account.phone` là `NOT NULL` + `@unique`, còn `MemberProfile.fullName` và `MemberProfile.gender` là `NOT NULL`, khi ẩn danh mà không xóa cứng bản ghi không thể gán `NULL` cho các cột này; tầng triển khai cần dùng giá trị ẩn danh hợp lệ (bảo đảm duy nhất với `Account.phone`) kết hợp che dữ liệu ở tầng truy vấn/hiển thị. Riêng các cột liên hệ mới của `MemberProfile` (`phone`, `email`, `address`, `hometown`) đều cho phép `NULL` nên xóa trắng được khi ẩn danh.
  - `ProfileService.applySoftDeleteInTx` đã chặn Trưởng họ đang đương nhiệm nhưng trả `400`, chỉ đóng vai trò `BRANCH_HEAD` và chưa khóa tài khoản. `B3-06` cần kiểm tra trước để trả `409` và bổ sung hai phần còn thiếu.
  - Chưa có cơ chế thu hồi token theo tài khoản. `JwtAuthGuard` kiểm tra `Account.status` ở mỗi request, nên đặt `LOCKED` làm token cũ mất hiệu lực ngay ở request kế tiếp.

#### Hệ quả cho task phụ thuộc
- **`B3-06` (BE-3)** (thông tin cá nhân và quyền riêng tư, UC-11, UC-18, UC-41):
  - PR #40 đã có phần tự sửa thông tin cá nhân trên hồ sơ (`PATCH /api/profiles/me`) và cấu hình 7 trường riêng tư (`GET /api/profiles/me/privacy`, `PUT /api/profiles/me/privacy`, kèm lọc hiển thị trên các endpoint đọc hồ sơ); phần còn thiếu là xuất dữ liệu cá nhân và xử lý yêu cầu xóa/ẩn danh.
  - API xuất dữ liệu chỉ trả về dữ liệu gắn với `user.id` / `user.profileId` của chính người đang đăng nhập; mọi truy cập tới tài khoản/hồ sơ khác trả `403`.
  - Luồng xóa dữ liệu cá nhân chỉ ẩn/ẩn danh thông tin định danh, tuyệt đối không `DELETE` các bảng `MemberProfile`, `Relationship`, `FundTransaction`, `ContributionRequest`, `ApprovalDecision`, `AuditLog`.
  - Chặn Trưởng họ đang đương nhiệm (`409`); với người khác, đóng vai trò và khóa tài khoản trong cùng transaction ẩn danh.

#### Ca kiểm thử

| Mã | Đầu vào / Kịch bản | Kết quả mong đợi |
| :-: | :--- | :--- |
| T41-1 | Chủ hồ sơ yêu cầu xuất dữ liệu cá nhân của chính mình | Thành công; trả về gói dữ liệu cá nhân thuộc tài khoản/hồ sơ của chính người dùng đó |
| T41-2 | Người dùng A yêu cầu xuất dữ liệu cá nhân của người dùng B (khác `accountId`/`profileId`) | Trả `403 Forbidden`; không lộ dữ liệu của người dùng B |
| T41-3 | Chủ hồ sơ gửi yêu cầu xóa dữ liệu cá nhân (đã có quan hệ trên cây và có lịch sử đóng góp/audit) | Dữ liệu cá nhân định danh bị ẩn/ẩn danh; nút cầu nối trên cây (`MemberProfile`, `Relationship`), giao dịch quỹ (`FundTransaction`/`ContributionRequest`) và `AuditLog` vẫn còn nguyên, không bị xóa cứng |
| T41-4 | Chủ hồ sơ tự cập nhật các trường cá nhân được phép của chính mình | Thành công; không cho phép tự sửa trường của hồ sơ khác |
| T41-5 | Trưởng họ đang đương nhiệm gửi yêu cầu xóa dữ liệu cá nhân | Trả `409 Conflict`; hồ sơ, vai trò và tài khoản không đổi |
| T41-6 | Yêu cầu xóa dữ liệu cá nhân của một Trưởng chi được xử lý | Dữ liệu được ẩn danh; `BRANCH_HEAD` có `validTo`; tài khoản `LOCKED`; token cũ bị từ chối (`401`) ở request kế tiếp |

---

## Câu hỏi còn mở

Trừ mục 1, các nội dung sau chưa có trong bảng quyết định đề xuất và cần nhóm / khách hàng làm rõ thêm trước hoặc song song quá trình triển khai chi tiết:

1. **UC-09 — Không còn Trưởng chi nào đương nhiệm**: đã chuyển thành quyết định đề xuất (nhánh ngoại lệ khi mẫu số = 0 ở mục UC-09). Giữ số thứ tự để khớp với các trích dẫn tại PR #51.
2. **UC-09 — Kết quả hòa kéo dài**: Cách xử lý khi ý kiến giữa các Trưởng chi bị hòa kéo dài (ví dụ tỷ lệ đúng 50/50, hoặc dòng họ có 2 chi nhưng chỉ 1 chi đồng ý)? BE-1 và BE-2 thống nhất hệ thống từ chối (`409`); vẫn cần khách hàng cho biết cách xử lý khi hòa kéo dài.
3. **UC-35 — Định nghĩa hộ gia đình**: Khách hàng định nghĩa "hộ gia đình" như thế nào (cấu trúc thành viên trong hộ, trường hợp kết hôn/tách hộ, một cá nhân thuộc một hay nhiều hộ) để làm cơ sở thiết kế dữ liệu và báo cáo theo hộ ở giai đoạn sau?
4. **UC-41 — Thời hạn và quy trình xử lý yêu cầu xóa**: Thời hạn xử lý (SLA) đối với yêu cầu xóa/ẩn danh dữ liệu cá nhân là bao lâu, và cần bước phê duyệt/xác minh nào hay không? Danh sách cụ thể các trường chủ hồ sơ được phép tự sửa và định dạng tệp xuất dữ liệu?
5. **UC-41 — Đối chiếu pháp lý Việt Nam**: Đối chiếu chi tiết quy định bảo vệ dữ liệu cá nhân hiện hành tại Việt Nam đối với dữ liệu lịch sử nằm trong bảng chỉ-thêm (`AuditLog.before`/`after`) và bản sao lưu hệ thống.
6. **UC-09 / UC-41 — Trưởng họ còn sống muốn thôi giữ vai trò**: UC-09 và `FR-12` chỉ quy định chuyển quyền khi Trưởng họ qua đời. Trưởng họ còn sống muốn thôi giữ vai trò, hoặc muốn xóa dữ liệu cá nhân, thì chuyển quyền theo quy trình nào?
