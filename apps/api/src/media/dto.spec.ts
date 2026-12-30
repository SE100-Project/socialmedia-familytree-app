import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { PresignUploadDto, sanitizeFileName } from './dto';

describe('PresignUploadDto.fileName', () => {
  it.each([
    ['chan-dung-ong-noi.jpg', 'chan-dung-ong-noi.jpg'],
    ['  Ảnh   giỗ tổ.jpg ', 'Ảnh giỗ tổ.jpg'],
    ['../../etc/passwd', 'passwd'],
    ['C:\\Users\\an\\anh.png', 'anh.png'],
    ['bien-lai\r\nX-Header: 1.pdf', 'bien-laiX-Header: 1.pdf'],
    // U+202E đổi chiều chữ: hiển thị thành "anhexe.jpg" dù đuôi thật là .exe
    ['anh\u202Egpj.exe', 'anhgpj.exe'],
    ['Ảnh.jpg'.normalize('NFD'), 'Ảnh.jpg'.normalize('NFC')],
  ])('%j thành %j', (input, expected) => {
    expect(sanitizeFileName(input)).toBe(expected);
  });

  it('báo lỗi khi tên chỉ gồm ký tự bị loại bỏ', () => {
    const dto = plainToInstance(PresignUploadDto, {
      fileName: 'thu-muc/\u200B',
      mimeType: 'image/jpeg',
      sizeBytes: 10,
    });
    expect(validateSync(dto).map((error) => error.property)).toEqual(['fileName']);
  });

  it('chấp nhận định dạng tệp tài liệu CHAT_ATTACHMENT và chặn định dạng nguy hiểm', () => {
    const valid = plainToInstance(PresignUploadDto, {
      fileName: 'gia-pha.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      sizeBytes: 2048,
      purpose: 'CHAT_ATTACHMENT',
    });
    expect(validateSync(valid)).toEqual([]);

    const dangerous = plainToInstance(PresignUploadDto, {
      fileName: 'evil.svg',
      mimeType: 'image/svg+xml',
      sizeBytes: 100,
      purpose: 'CHAT_ATTACHMENT',
    });
    expect(validateSync(dangerous).map((error) => error.property)).toContain('mimeType');
  });
});
