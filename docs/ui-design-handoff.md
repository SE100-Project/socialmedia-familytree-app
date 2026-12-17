# Handoff: Định hướng chỉnh sửa giao diện Gia Phả Số

## Mục đích tài liệu

Tài liệu này tổng hợp yêu cầu và định hướng giao diện từ cuộc trò chuyện **“Xem nhánh bảo mật và gia nhập”** để một AI IDE khác có thể tiếp tục làm việc. Cần phân biệt rõ: các tính năng F1-09 được mô tả là đã làm ở nhánh tính năng; còn redesign tổng thể là kế hoạch sau khi hoàn thiện các PR chức năng, chưa được triển khai trong cuộc trò chuyện được dẫn chiếu.

## Trạng thái công việc và nhánh

- Trong cuộc trò chuyện gốc, người dùng yêu cầu kiểm tra nhánh `feature/s3-web-account-join-approval`.
- Tóm tắt trong cuộc trò chuyện cho biết phần F1-09 (mật khẩu/TOTP) đang ở working tree, chưa commit; các thay đổi UI tổng thể mới là định hướng, chưa code.
- Cuộc trò chuyện sau đó ghi nhận đã tạo `codex/fix-login-register-navigation` từ `develop`, nhưng chưa chỉnh sửa code; nguyên nhân chuyển trang được xác định là máy lag và người dùng chưa yêu cầu thực hiện redesign.
- Workspace được kiểm tra khi tạo tài liệu hiện đang ở nhánh `feature/uc06-web-invite-join`, tracking `origin/feature/uc06-web-invite-join`; working tree sạch. Đây là trạng thái workspace hiện tại, không phải nhánh mà cuộc trò chuyện ban đầu yêu cầu xem.
- Không tự suy ra các commit/nhánh trên chứa cùng một trạng thái code. Trước khi code tiếp, AI IDE cần xác nhận đúng nhánh/PR với người dùng hoặc kiểm tra Git history và các nhánh liên quan.

## Những gì được ghi nhận đã làm

Theo phần tóm tắt trong cuộc trò chuyện gốc, ở giai đoạn F1-09 — UC-03:

- Nối API đổi mật khẩu và TOTP: `/auth/change-password`, `/auth/totp/setup`, `/auth/totp/verify-setup`, `/auth/forgot-password/verify-totp`, `/auth/reset-password`.
- Bổ sung mock handlers tương ứng; tránh ghi `secret` và `resetToken` vào log.
- Trang `/account` có form đổi mật khẩu, validation tiếng Việt, xử lý lỗi xác thực/tài khoản khóa; khu vực thiết lập Google Authenticator cho phép ẩn/hiện secret và xác minh mã sáu chữ số.
- Trang `/forgot-password` có luồng xác thực danh tính + TOTP, đặt mật khẩu mới bằng `resetToken`, thông báo token hết hạn/tài khoản khóa và cho xác thực lại.
- Gắn liên kết “Quên mật khẩu?” ở Login và tab Bảo mật ở `/account` trong AppShell.
- Cuộc trò chuyện báo `typecheck`, `test` (5/5) và `build` đều thành công tại thời điểm đó. Đây là kết quả được báo trong chat cũ, không phải kết quả vừa chạy lại trên workspace hiện tại.

## Phạm vi chức năng kế tiếp trong kế hoạch cũ

Đây là các hạng mục được lên kế hoạch, không khẳng định đã hoàn thành:

1. **F1-10 / UC-06 — Mời gia nhập:** trưởng họ/trưởng chi chọn tài khoản chưa liên kết cùng hồ sơ `ALIVE` chưa có chủ; gửi lời mời; người được mời chấp nhận/từ chối; sau chấp nhận đồng bộ `/auth/me`. Nếu hồ sơ đã liên kết, cần giải thích xung đột. Khi backend chưa sẵn sàng, có thể triển khai Mock Mode theo contract đã thống nhất.
2. **F1-11 / UC-10, 12, 13, 14 — Đề nghị cập nhật/ghi nhận qua đời:** gửi đề nghị kèm minh chứng; theo dõi trạng thái; màn duyệt so sánh trước/sau; lý do từ chối bắt buộc; người tạo không thể tự duyệt (`BR-12`); cây không đổi khi đang chờ; hiển thị xung đột rõ ràng. Backend tương ứng được ghi nhận là chưa có trên `develop` tại thời điểm cuộc trò chuyện.

## Yêu cầu sản phẩm và UX

### Nền tảng riêng tư cho một gia tộc

- Đây là nền tảng nội bộ, khép kín cho một gia tộc; **không có chế độ công khai ra Internet**.
- Các trang nội bộ phải được bảo vệ bởi `MemberGuard`; người dùng phải được duyệt hoặc được mời/liên kết hợp lệ trước khi truy cập.
- Dùng tiếng Việt thân thiện, dễ hiểu với nhiều thế hệ, đặc biệt là người lớn tuổi. Tránh thuật ngữ kỹ thuật không cần thiết và trạng thái mơ hồ.
- Tách biệt tương tác xã hội thông thường với thay đổi dữ liệu phả hệ. Bài đăng/bình luận có thể theo quyền thành viên; dữ liệu cây cần đi qua đề nghị và phê duyệt để tránh sửa sai.

### Bố cục tổng thể mong muốn

- Lấy trải nghiệm Facebook Web làm tham chiếu về sự quen thuộc, không sao chép nhận diện thương hiệu.
- Topbar cố định gồm tìm kiếm và điều hướng trung tâm; nền ứng dụng xám nhạt; nội dung dạng card trắng.
- Desktop có thể dùng bố cục 2–3 cột tùy trang; màn hình nhỏ chuyển thành một cột, mục tiêu tối thiểu khoảng `380px`.
- Ưu tiên thao tác rõ ràng, dễ tìm; các nút/tương tác đủ lớn cho người cao tuổi. Tránh dồn quá nhiều chức năng vào một màn hình.
- Làm Light Mode trước; Dark Mode là giai đoạn sau.

### Hệ màu và thành phần gợi ý

Các giá trị sau là gợi ý trong cuộc trò chuyện, chưa phải design tokens đã được chốt:

| Vai trò | Giá trị gợi ý |
|---|---|
| Nền ứng dụng | `#F0F2F5` |
| Card / topbar | `#FFFFFF` |
| Chữ chính | `#1C1E21` |
| Chữ phụ | `#65676B` |
| Đường phân cách | `#E4E6EB` |
| Hover | `#F2F2F2` |
| Xanh kiểu Facebook (tham chiếu) | `#1877F2` |
| Xanh ngọc thương hiệu được cân nhắc | `#087F6B` |
| Thành công / cảnh báo | `#16A34A` / `#DC2626` |

- Cân nhắc xanh ngọc đậm `#087F6B` làm màu nhận diện chính vì gợi cây cối, cội nguồn và phát triển qua thế hệ; cần thống nhất với người dùng trước khi chọn.
- Font gợi ý: Be Vietnam Pro hoặc Inter; ưu tiên khả năng đọc tiếng Việt.
- Dùng Lucide thống nhất, không dùng emoji làm icon giao diện.
- Card bo góc khoảng 12–16px, avatar tròn, bóng nhẹ, chuyển trạng thái ngắn và tiết chế.
- Kiểm tra độ tương phản, focus bàn phím, kích thước vùng chạm và responsive; không hy sinh khả năng truy cập để lấy hiệu ứng trang trí.

## Định hướng các màn hình

### Đăng nhập, đăng ký, quên mật khẩu và onboarding

- Làm mới theo cùng design system; giữ luồng nghiệp vụ hiện có, đặc biệt xác thực, mời/liên kết hồ sơ và trạng thái chờ duyệt.
- Copy tiếng Việt rõ ràng, hướng dẫn bước tiếp theo; lỗi cần nói nguyên nhân và cách khắc phục.
- Không tạo cảm giác người dùng có thể đăng ký để vào một mạng xã hội công khai. Giải thích đây là không gian gia đình và yêu cầu tham gia/được duyệt.
- Đây là công việc giai đoạn sau khi thống nhất design system; không được hiểu là đã được triển khai chỉ vì có nhắc trong kế hoạch.

### AppShell và điều hướng

- Xây dựng topbar cố định, tìm kiếm và điều hướng dễ nhận diện; bố cục sidebar/nội dung thích ứng desktop và mobile.
- Giữ mục tiêu đến nhanh các vùng chính: bảng tin, cây gia phả, hồ sơ, lời mời/yêu cầu và quản trị (tùy quyền).
- Trên mobile, tránh ép bố cục nhiều cột; ưu tiên nội dung chính và điều hướng dễ chạm.

### Trang chủ / mạng xã hội gia tộc

- Định hướng trang chủ thành News Feed gia đình thay vì chỉ là dashboard kỹ thuật.
- Có thể phát triển bài viết, ảnh, cảm xúc và bình luận; ưu tiên nội dung gia đình, không biến sản phẩm thành bản sao Facebook.
- Mỗi bài có phạm vi hiển thị rõ ràng: **Toàn gia tộc**, **Chi của tôi** (nếu có phân quyền phù hợp), hoặc **Chỉ mình tôi**. Không có lựa chọn Public.
- Khi chia sẻ bài, không được mở rộng quyền xem vượt quá bài gốc; backend phải kiểm tra quyền với bài viết, bình luận và ảnh.

### Hồ sơ cá nhân và cây gia phả

- Tạo kết nối dễ hiểu giữa hồ sơ thành viên, bài viết của họ và vị trí trên cây; ví dụ tab bài viết, giới thiệu, người thân, ảnh, gia phả.
- Đồng bộ ngôn ngữ hình ảnh giữa cây và các trang xã hội nhưng giữ cây là dữ liệu có cấu trúc, không trình bày như một feed thông thường.
- Mọi sửa đổi quan hệ/hồ sơ chung tiếp tục tuân theo quy trình xét duyệt; trạng thái chờ duyệt không làm thay đổi cây chính.

## Ý tưởng mở rộng đã được nêu

Đây là ý tưởng phát triển, không phải yêu cầu bắt buộc của lần redesign đầu:

- Kỷ niệm gia đình: “Ngày này năm xưa”, ảnh họp mặt theo năm, câu chuyện tổ tiên, album theo thế hệ, ngày cưới.
- Trang tưởng niệm cho người đã qua đời: ảnh, tiểu sử, câu chuyện con cháu, ngày giỗ, lời tưởng nhớ.
- Sự kiện gia tộc: giỗ tổ, họp mặt, cưới, mừng thọ, tảo mộ; phản hồi tham gia/có thể/không tham gia.

## Lộ trình đề xuất đã thống nhất trong cuộc trò chuyện

1. Hoàn thiện các PR chức năng F1-09, F1-10, F1-11.
2. Chốt design system: màu, typography, spacing, component và trạng thái.
3. Thiết kế lại Login, Register, Forgot Password và Onboarding.
4. Thiết kế lại AppShell, topbar, sidebar và responsive.
5. Chuyển trang chủ thành News Feed gia tộc.
6. Tích hợp bài viết, ảnh, cảm xúc và bình luận theo quyền riêng tư.
7. Đồng bộ giao diện cây gia phả, hồ sơ và quản trị.
8. Phát triển dần các tính năng đặc thù gia tộc.

Có thể làm giao diện qua Mock Mode trong khi chờ backend, nhưng cần giữ hợp đồng API/contract nhất quán và không giả vờ dữ liệu mock là dữ liệu đã lưu thật.

## Nguyên tắc khi AI IDE tiếp tục

- Trước khi chỉnh sửa, xác nhận nhánh đúng; workspace hiện tại là `feature/uc06-web-invite-join`, không phải nhánh yêu cầu xem ban đầu.
- Kiểm tra trạng thái code thực tế, PR đang mở và design system hiện có; không coi bản tóm tắt chat là bằng chứng code đã nằm trên nhánh hiện tại.
- Không triển khai redesign toàn app trước khi chức năng/PR hiện tại ổn định, trừ khi người dùng đổi thứ tự ưu tiên.
- Chốt màu chủ đạo (xanh dương hay xanh ngọc), layout điều hướng và phạm vi MVP với người dùng trước khi thay đổi diện rộng.
- Làm theo lát cắt nhỏ, dùng component/tokens dùng chung; giữ API, quyền truy cập và luồng nghiệp vụ hiện có.
- Kiểm tra responsive ở desktop và khoảng `380px`, trạng thái loading/empty/error/success, quyền thành viên và các luồng mời/duyệt.

## Tuyên ngôn sản phẩm

**Trải nghiệm sử dụng quen thuộc như mạng xã hội + dữ liệu và bản sắc của gia phả + quyền riêng tư của một cộng đồng gia đình khép kín.** Sản phẩm nên giúp các thế hệ chia sẻ cuộc sống, hiểu nguồn cội và gìn giữ thông tin gia đình mà không đánh đổi tính chính xác của cây hay quyền riêng tư.
