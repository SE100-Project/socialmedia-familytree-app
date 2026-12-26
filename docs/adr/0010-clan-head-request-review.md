# ADR 0010: Duyệt yêu cầu phả hệ do chính Trưởng họ gửi (UC-13, BR-12)

- **Trạng thái**: Đề xuất — chờ nhóm xác nhận
- **Người đề xuất**: BE-1 (Huỳnh Long Bảo Khanh)
- **Ngày lập**: 2026-12-26
- **Liên quan**: [ADR-0002](./0002-account-profile-link-and-roles.md), [ADR-0005](./0005-join-tree-placement.md) mục 4.2, [ADR-0008](./0008-contributions.md)

## Bối cảnh

Mọi thay đổi hồ sơ và quan hệ phải qua duyệt (BR-01), và người gửi không được tự duyệt (BR-12, có trigger chặn ở CSDL). Yêu cầu cấp toàn họ chỉ Trưởng họ duyệt được. Vì vậy yêu cầu cấp toàn họ do chính Trưởng họ gửi chờ mãi, không ai xử lý được. ADR-0005 chỉ gỡ riêng thao tác xếp vị trí hồ sơ đang chờ.

| Phương án | Được | Mất |
|---|---|---|
| **1. Một Trưởng chi bất kỳ duyệt thay** (đã triển khai) | Vẫn có hai người chịu trách nhiệm; Trưởng chi hiểu gia phả | Không dùng được khi dòng họ chưa có Trưởng chi |
| 2. Kỹ thuật viên duyệt | Luôn có người duyệt | Kỹ thuật viên can thiệp phả hệ, trái ADR-0002 |
| 3. Trưởng họ tự duyệt, có ghi nhật ký | Nhanh | Phá BR-12, phải sửa trigger |
| 4. Giữ nguyên | Không phải làm gì | Trưởng họ phải nhờ người khác gửi hộ |

## Quyết định đề xuất

- **Khi nào áp dụng:** người gửi đang là Trưởng họ, không có Trưởng họ nào khác đang hoạt động, và yêu cầu thuộc cấp toàn họ hoặc thuộc chi không có Trưởng chi nào khác đang hoạt động. Chi có Trưởng chi thì Trưởng chi đó duyệt như cũ. Cùng một quy tắc với đóng góp ở ADR-0008 (`ClanHeadApprovalProxy`).
- **Ai duyệt:** bất kỳ Trưởng chi đang hoạt động nào, trừ người gửi. Người xử lý trước thắng, người sau nhận `409`. Yêu cầu báo mất một Trưởng chi thì chính người đó không duyệt, không từ chối được, không nhận thông báo và không được tính là người duyệt.
- **Phạm vi thay đổi:** người duyệt thay được duyệt thay đổi ngoài chi mình, vì phạm vi là của Trưởng họ đã đề nghị.
- **Đổi gốc cây:** cần Trưởng họ đề nghị hoặc duyệt. Trưởng họ đề nghị thì Trưởng chi duyệt được; người khác đề nghị thì vẫn phải là Trưởng họ duyệt.
- **Riêng tư:** người duyệt không được xem ngày sinh, tiểu sử hoặc chân dung thì không thấy giá trị đề nghị và nhận `403` khi duyệt, như quy tắc hiện có. Cần một Trưởng chi xem được trường đó, hoặc chính chủ hồ sơ tự sửa. Chính chủ tự gửi, kể cả Trưởng họ sửa hồ sơ của mình, thì người duyệt thấy giá trị mới vì phải biết mình đang duyệt gì; giá trị hiện tại vẫn bị che.
- **Đổi Trưởng họ, bổ nhiệm hoặc miễn nhiệm Trưởng chi đúng lúc đang duyệt:** quyền duyệt thay được đọc lại trong transaction, sau khi lấy khóa `branch_head` (chung với UC-08, UC-09) và khóa các dòng vai trò.
- **Nhật ký:** quyết định có `reviewedForClanHead: true`.
- **Tài khoản bị khóa:** Trưởng chi bị khóa tài khoản không được tính là người duyệt, nên yêu cầu của chi đó chuyển lên cấp toàn họ ngay khi gửi, với mọi người gửi.
- **Chưa có Trưởng chi:** yêu cầu vẫn gửi được, `routing.noReviewer = true` để giao diện hướng dẫn bổ nhiệm Trưởng chi. Bổ nhiệm xong thì người đó thấy yêu cầu trong hộp duyệt, nhưng không nhận thông báo cho yêu cầu cũ.
