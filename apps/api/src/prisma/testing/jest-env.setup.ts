/**
 * File setup chạy trước mỗi worker Jest:
 * tắt SMTP mặc định (ghi đè biến từ .env cục bộ) để các spec ngoài phạm vi
 * email outbox (join, invitations, genealogy, auth...) không tạo dòng EMAIL
 * chen vào hàng đợi toàn cục khi Jest chạy nhiều worker song song.
 * Các spec cần kiểm thử SMTP/outbox tự cấp cấu hình giả hoặc mock MailTransport.
 */
if (process.env.JEST_WORKER_ID !== undefined || process.env.NODE_ENV === 'test') {
  process.env.SMTP_HOST = '';
}
