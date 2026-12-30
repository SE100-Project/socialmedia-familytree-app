import { describe, expect, it } from 'vitest';
import {
  MAX_CHAT_DOCUMENT_SIZE_BYTES,
  MAX_IMAGE_SIZE_BYTES,
  validateChatAttachmentFile,
} from './media-api';
import { formatFileSize } from './messaging-api';

describe('validateChatAttachmentFile', () => {
  it('chấp nhận ảnh, video và bộ tệp tài liệu PDF/DOCX/XLSX/PPTX/TXT/ZIP hợp lệ', () => {
    const validFiles = [
      new File(['a'], 'photo.jpg', { type: 'image/jpeg' }),
      new File(['a'], 'clip.mp4', { type: 'video/mp4' }),
      new File(['a'], 'doc.pdf', { type: 'application/pdf' }),
      new File(['a'], 'doc.docx', {
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      }),
      new File(['a'], 'sheet.xlsx', {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }),
      new File(['a'], 'deck.pptx', {
        type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      }),
      new File(['a'], 'note.txt', { type: 'text/plain' }),
      new File(['a'], 'pack.zip', { type: 'application/zip' }),
    ];

    for (const file of validFiles) {
      expect(validateChatAttachmentFile(file)).toBeNull();
    }
  });

  it('từ chối định dạng nguy hiểm và tệp vượt dung lượng tối đa', () => {
    expect(validateChatAttachmentFile(new File(['<svg/>'], 'evil.svg', { type: 'image/svg+xml' }))).not.toBeNull();
    expect(validateChatAttachmentFile(new File(['mz'], 'run.exe', { type: 'application/x-msdownload' }))).not.toBeNull();

    const hugeImg = new File([new Uint8Array(10)], 'huge.png', { type: 'image/png' });
    Object.defineProperty(hugeImg, 'size', { value: MAX_IMAGE_SIZE_BYTES + 1 });
    expect(validateChatAttachmentFile(hugeImg)).not.toBeNull();

    const hugePdf = new File([new Uint8Array(10)], 'huge.pdf', { type: 'application/pdf' });
    Object.defineProperty(hugePdf, 'size', { value: MAX_CHAT_DOCUMENT_SIZE_BYTES + 1 });
    expect(validateChatAttachmentFile(hugePdf)).not.toBeNull();
  });

  it('formatFileSize hiển thị đơn vị dễ đọc', () => {
    expect(formatFileSize(0)).toBe('0 B');
    expect(formatFileSize(512)).toBe('512 B');
    expect(formatFileSize(1536)).toBe('1.5 KB');
    expect(formatFileSize(2 * 1024 * 1024)).toBe('2.0 MB');
  });
});
