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
});
