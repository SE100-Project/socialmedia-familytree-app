# ADR 0015: Nhắn tin nội bộ dòng họ và gọi thoại/video 1–1 (WebRTC)

- **Trạng thái**: Đã duyệt triển khai — tách PR API vào `develop` và PR Web trên nhánh giao diện
- **Ngày lập**: 2026-12-30
- **Liên quan**: [messaging-and-calling.md](../messaging-and-calling.md); [ADR-0006 (Thông báo thời gian thực)](0006-realtime-notifications.md); [media-storage.md](../media-storage.md)

## Bối cảnh

Ứng dụng **Gia Phả Số** hiện mới có kênh SSE một chiều cho thông báo ([ADR-0006](0006-realtime-notifications.md)) và trao đổi theo ngữ cảnh (bình luận bài viết, tin nhắn đề nghị phả hệ, phiếu hỗ trợ). Để đáp ứng nhu cầu kết nối thường ngày trong dòng họ như các mạng xã hội hiện đại (Facebook/Instagram), hệ thống cần bổ sung:
1. Nhắn tin 1–1, nhóm tự động theo toàn họ/từng chi và nhóm tự tạo.
2. Gọi thoại và gọi video 1–1.

Bối cảnh là **đồ án môn học** (ưu tiên chi phí **0 đồng** khi chạy Docker local), đồng thời áp dụng kiến trúc thực tế sẵn sàng mở rộng production.

## Quyết định đề xuất

| Hạng mục | Quyết định chọn | Phương án cân nhắc khác | Lý do & đánh đổi |
|---|---|---|---|
| Giao thức realtime | **Socket.IO** trên namespace `/chat` của NestJS | SSE + HTTP POST, hoặc `ws` thuần | Hỗ trợ 2 chiều (tin nhắn, typing, presence, signaling WebRTC), tự reconnect, có room & ACK rõ ràng. Giữ nguyên SSE cho `NotificationBell` để không phá vỡ kiến trúc cũ. |
| Scale đa tiến trình | Mặc định **1 instance** (không bắt buộc Redis), mở sẵn hook `REDIS_URL` cho `@socket.io/redis-adapter` | Bắt buộc chạy Redis ngay từ đầu | Khớp `render.yaml` hiện tại và giữ Docker local gọn nhẹ, 0 chi phí; vẫn giữ được đường nâng cấp sạch khi chạy nhiều instance. |
| Xác thực WebSocket | JWT trong `handshake.auth.token` (dùng chung `JwtService`, `sessionVersion`, `AccountStatus.ACTIVE`) | Token trên query string URL | Tránh lộ token vào log proxy; tái sử dụng hoàn toàn chính sách thu hồi phiên của REST API. |
| Lưu trữ ảnh/video/tệp chat | Tái sử dụng **`MediaAsset`** (`purpose = CHAT_ATTACHMENT`, S3/MinIO/R2) với whitelist `IMAGE`/`VIDEO`/`DOCUMENT` (`PDF`, `DOCX`, `XLSX`, `PPTX`, `TXT`, `ZIP`), kiểm tra magic bytes và `Content-Disposition: attachment` | Truyền binary qua WebSocket hoặc bảng upload riêng | Không làm nghẽn kết nối WebSocket, tận dụng sẵn presigned URL, kiểm tra MIME/kích thước/chữ ký tệp và dọn rác tệp mồ côi trên MinIO/S3 sẵn có. |
| Gọi thoại & video | **WebRTC P2P** 1–1, signaling qua Socket.IO `/chat`, STUN miễn phí mặc định + TURN cấu hình qua env (`TURN_URLS`/`TURN_SECRET`) | SFU (LiveKit) hoặc WebRTC mesh cho gọi nhóm | Gọi 1–1 P2P đủ mượt, chi phí 0 đồng trên local và không cần thêm hạ tầng SFU; nếu sau này cần họp họ đông người mới bổ sung LiveKit. |
| Phòng nhóm toàn họ / chi | Đồng bộ tự động thành viên qua `ConversationSyncService` | Chỉ dùng nhóm tạo tay | Đúng đặc thù mạng xã hội gia phả: vào họ/chuyển chi là có ngay kênh trao đổi chung; Trưởng họ/Trưởng chi có quyền kiểm duyệt & bật chế độ chỉ quản trị viên nhắn. |
| Điểm báo tin chưa đọc | **Tách badge Tin nhắn riêng** trên `TopBar`/`MobileBar` | Gộp tin nhắn mới vào `NotificationBell` | Tránh làm loãng thông báo nghiệp vụ quan trọng (duyệt gia nhập, đóng góp quỹ, nhắc giỗ), đúng thói quen Facebook/Instagram. |
| An toàn & riêng tư | Giới hạn trong cùng `clanId`, loại trừ KTV thuần, hỗ trợ `UserBlock` 1–1 | Mở chat toàn hệ thống hoặc cho KTV vào nhóm họ | Bảo vệ dữ liệu nội bộ dòng họ; 1 helper kiểm tra `UserBlock` chặn đồng thời cả nhắn DM và gọi 1–1. |

## Hệ quả

- Thêm dependency có kiểm soát: backend thêm `@nestjs/websockets`, `@nestjs/platform-socket.io`, `socket.io` (và adapter Redis chỉ nạp khi có `REDIS_URL`); frontend thêm `socket.io-client`.
- Thêm 6 bảng mới (`Conversation`, `ConversationMember`, `Message`, `MessageAttachment`, `MessageReaction`, `UserBlock`) và 5 enum trong Prisma schema; tách gọn thành 1 migration ở Milestone 1A.
- `CallRegistryService` lưu trạng thái cuộc gọi đang đổ chuông/đàm thoại trong bộ nhớ (phù hợp mô hình 1 instance); nhật ký cuộc gọi (`CALL_LOG`) vẫn được lưu bền vững trong bảng `Message` của PostgreSQL.
- Trên Docker local cùng mạng/máy, WebRTC kết nối trực tiếp qua STUN miễn phí; để gọi xuyên mạng 4G/NAT khắt khe trong production cần cấu hình thêm `TURN_URLS` + `TURN_SECRET`.

## Điểm cần xác nhận trước khi triển khai Milestone 1A

1. Duyệt lược đồ Prisma (`Conversation`, `ConversationMember`, `Message`, `MessageAttachment`, `MessageReaction`, `UserBlock`) — có cần bổ sung trường nào cho báo cáo CSDL của nhóm không?
2. Xác nhận bắt đầu từ **Milestone 1A** (Prisma migration + `MessagingModule` REST API + Jest tests) trên nhánh `feat/messaging-and-calling`.
