import { BadRequestException, Injectable } from '@nestjs/common';

export const FEED_MEDIA_STORAGE = Symbol('FEED_MEDIA_STORAGE');

/**
 * Port trừu tượng hóa tầng lưu trữ ảnh/thumbnail (tích hợp StorageService từ B1-13).
 * Khi StorageService (B1-13) được merge, chỉ cần bind provider FEED_MEDIA_STORAGE
 * vào adapter tương ứng mà không thay đổi logic FeedService.
 */
export interface FeedMediaStoragePort {
  validateStorageKey(storageKey: string): string;
  validateThumbnailUrl(thumbnailUrl: string): string;
  resolveMediaUrl(storageKey: string): string;
  resolveThumbnailUrl(storageKey: string, explicitThumbnailUrl?: string | null): string;
}

const SAFE_HTTP_URL_PATTERN = /^https?:\/\/[^\s"'<>]+$/i;
const SAFE_RELATIVE_KEY_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9/_\-.]*$/;
const SAFE_RELATIVE_URL_PATTERN = /^\/[a-zA-Z0-9/_\-.?=&%]+$/;

@Injectable()
export class DefaultFeedMediaStorage implements FeedMediaStoragePort {
  private get publicBaseUrl(): string {
    const configured = process.env.STORAGE_PUBLIC_BASE_URL?.trim();
    if (configured) {
      return configured.replace(/\/+$/, '');
    }
    return '/api/storage/objects';
  }

  validateStorageKey(storageKey: string): string {
    const trimmed = storageKey.trim();
    if (!trimmed) {
      throw new BadRequestException('storageKey của tệp đính kèm không được để trống');
    }
    if (trimmed.includes('..') || trimmed.includes('\\') || /[\r\n\0]/.test(trimmed)) {
      throw new BadRequestException('storageKey chứa ký tự hoặc đường dẫn không hợp lệ');
    }
    if (/^(javascript|data|vbscript|file):/i.test(trimmed)) {
      throw new BadRequestException('storageKey không chấp nhận giao thức không an toàn');
    }
    if (SAFE_HTTP_URL_PATTERN.test(trimmed)) {
      return trimmed;
    }
    const normalized = trimmed.replace(/^\/+/, '');
    if (!SAFE_RELATIVE_KEY_PATTERN.test(normalized)) {
      throw new BadRequestException('storageKey không đúng định dạng cho phép');
    }
    return normalized;
  }

  validateThumbnailUrl(thumbnailUrl: string): string {
    const trimmed = thumbnailUrl.trim();
    if (!trimmed) {
      throw new BadRequestException('thumbnailUrl không được là chuỗi rỗng');
    }
    if (trimmed.includes('..') || trimmed.includes('\\') || /[\r\n\0]/.test(trimmed)) {
      throw new BadRequestException('thumbnailUrl chứa ký tự hoặc đường dẫn không hợp lệ');
    }
    if (/^(javascript|data|vbscript|file):/i.test(trimmed)) {
      throw new BadRequestException('thumbnailUrl không chấp nhận giao thức không an toàn');
    }
    if (SAFE_HTTP_URL_PATTERN.test(trimmed) || SAFE_RELATIVE_URL_PATTERN.test(trimmed)) {
      return trimmed;
    }
    const normalized = trimmed.replace(/^\/+/, '');
    if (SAFE_RELATIVE_KEY_PATTERN.test(normalized)) {
      return `${this.publicBaseUrl}/${normalized}`;
    }
    throw new BadRequestException('thumbnailUrl phải là đường dẫn hoặc URL http(s) hợp lệ');
  }

  resolveMediaUrl(storageKey: string): string {
    const trimmed = storageKey.trim();
    if (SAFE_HTTP_URL_PATTERN.test(trimmed)) {
      return trimmed;
    }
    const normalized = trimmed.replace(/^\/+/, '');
    return `${this.publicBaseUrl}/${normalized}`;
  }

  resolveThumbnailUrl(storageKey: string, explicitThumbnailUrl?: string | null): string {
    if (explicitThumbnailUrl && explicitThumbnailUrl.trim()) {
      return explicitThumbnailUrl.trim();
    }
    const baseUrl = this.resolveMediaUrl(storageKey);
    if (SAFE_HTTP_URL_PATTERN.test(storageKey.trim())) {
      return baseUrl;
    }
    const separator = baseUrl.includes('?') ? '&' : '?';
    return `${baseUrl}${separator}variant=thumbnail`;
  }
}
