import { api, isMockMode } from './api';

export type MediaPurpose = 'AVATAR' | 'PORTRAIT' | 'POST_MEDIA' | 'VOUCHER' | 'CHAT_ATTACHMENT';
export type MediaKind = 'IMAGE' | 'VIDEO' | 'DOCUMENT';

export interface PresignUploadResponse {
  mediaId: string;
  kind: MediaKind;
  storageKey: string;
  uploadUrl: string;
  expiresInSeconds: number;
  maxBytes: number;
}

export interface MediaAssetView {
  id: string;
  clanId: string | null;
  uploaderId: string;
  kind: MediaKind;
  status: 'PENDING' | 'READY' | 'DELETED';
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  durationSec: number | null;
  createdAt: string;
  url: string;
  thumbnailUrl: string | null;
  expiresInSeconds: number;
}

export const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const ALLOWED_VIDEO_TYPES = ['video/mp4', 'video/webm'] as const;
export const ALLOWED_DOCUMENT_TYPES = ['application/pdf'] as const;
export const ALLOWED_CHAT_DOCUMENT_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/plain',
  'application/zip',
] as const;
export const ALLOWED_CHAT_ATTACHMENT_TYPES = [
  ...ALLOWED_IMAGE_TYPES,
  ...ALLOWED_VIDEO_TYPES,
  ...ALLOWED_CHAT_DOCUMENT_TYPES,
] as const;
export const ALLOWED_VOUCHER_TYPES = [...ALLOWED_IMAGE_TYPES, ...ALLOWED_DOCUMENT_TYPES] as const;
export const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024; // 5MB
export const MAX_DOCUMENT_SIZE_BYTES = 10 * 1024 * 1024; // 10MB
export const MAX_CHAT_DOCUMENT_SIZE_BYTES = 25 * 1024 * 1024; // 25MB
export const MAX_VIDEO_SIZE_BYTES = 100 * 1024 * 1024; // 100MB
export const CHAT_ATTACHMENT_ACCEPT = [
  ...ALLOWED_IMAGE_TYPES,
  ...ALLOWED_VIDEO_TYPES,
  ...ALLOWED_CHAT_DOCUMENT_TYPES,
  '.pdf',
  '.docx',
  '.xlsx',
  '.pptx',
  '.txt',
  '.zip',
].join(',');

export function validateImageFile(file: File): string | null {
  if (!(ALLOWED_IMAGE_TYPES as readonly string[]).includes(file.type)) {
    return 'Chỉ hỗ trợ ảnh định dạng JPEG, PNG hoặc WebP.';
  }
  if (file.size <= 0) {
    return 'Tệp ảnh trống hoặc không hợp lệ.';
  }
  if (file.size > MAX_IMAGE_SIZE_BYTES) {
    return 'Ảnh vượt quá giới hạn tối đa 5MB. Vui lòng chọn ảnh nhỏ hơn.';
  }
  return null;
}

export function validateVideoFile(file: File): string | null {
  if (!(ALLOWED_VIDEO_TYPES as readonly string[]).includes(file.type)) {
    return 'Chỉ hỗ trợ video định dạng MP4 hoặc WebM.';
  }
  if (file.size <= 0) {
    return 'Tệp video trống hoặc không hợp lệ.';
  }
  if (file.size > MAX_VIDEO_SIZE_BYTES) {
    return 'Video vượt quá giới hạn tối đa 100MB. Vui lòng chọn video nhỏ hơn.';
  }
  return null;
}

export function validatePostMediaFile(file: File): string | null {
  if ((ALLOWED_IMAGE_TYPES as readonly string[]).includes(file.type)) {
    return validateImageFile(file);
  }
  if ((ALLOWED_VIDEO_TYPES as readonly string[]).includes(file.type)) {
    return validateVideoFile(file);
  }
  return 'Chỉ hỗ trợ ảnh (JPEG, PNG, WebP) hoặc video (MP4, WebM).';
}

export function validateVoucherFile(file: File): string | null {
  if ((ALLOWED_IMAGE_TYPES as readonly string[]).includes(file.type)) {
    return validateImageFile(file);
  }
  if ((ALLOWED_DOCUMENT_TYPES as readonly string[]).includes(file.type)) {
    if (file.size <= 0) {
      return 'Tệp PDF trống hoặc không hợp lệ.';
    }
    if (file.size > MAX_DOCUMENT_SIZE_BYTES) {
      return 'Tệp PDF vượt quá giới hạn tối đa 10MB. Vui lòng chọn tệp nhỏ hơn.';
    }
    return null;
  }
  return 'Chứng từ chỉ hỗ trợ ảnh (JPEG, PNG, WebP) tối đa 5MB hoặc tệp PDF tối đa 10MB.';
}

export function validateChatAttachmentFile(file: File): string | null {
  if ((ALLOWED_IMAGE_TYPES as readonly string[]).includes(file.type)) {
    return validateImageFile(file);
  }
  if ((ALLOWED_VIDEO_TYPES as readonly string[]).includes(file.type)) {
    return validateVideoFile(file);
  }
  if ((ALLOWED_CHAT_DOCUMENT_TYPES as readonly string[]).includes(file.type)) {
    if (file.size <= 0) {
      return 'Tệp tài liệu trống hoặc không hợp lệ.';
    }
    if (file.size > MAX_CHAT_DOCUMENT_SIZE_BYTES) {
      return 'Tệp tài liệu vượt quá giới hạn tối đa 25MB.';
    }
    return null;
  }
  return 'Chỉ hỗ trợ ảnh (JPEG, PNG, WebP), video (MP4, WebM) hoặc tệp PDF, DOCX, XLSX, PPTX, TXT, ZIP.';
}

export interface MockMediaMeta {
  url: string;
  kind: MediaKind;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  durationSec: number | null;
}

const mockMediaUrlRegistry = new Map<string, string>();
const mockMediaMetaRegistry = new Map<string, MockMediaMeta>();

export function getMockMediaUrl(mediaId: string): string | null {
  return mockMediaUrlRegistry.get(mediaId) ?? null;
}

export function getMockMediaMeta(mediaId: string): MockMediaMeta | null {
  return mockMediaMetaRegistry.get(mediaId) ?? null;
}

export function clearMockMediaRegistry() {
  mockMediaUrlRegistry.clear();
  mockMediaMetaRegistry.clear();
}

function readFileAsDataUrl(file: File): Promise<string> {
  if (typeof FileReader === 'undefined') {
    return Promise.resolve(`mock://media/${encodeURIComponent(file.name)}`);
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Không đọc được tệp đã chọn.'));
    reader.readAsDataURL(file);
  });
}

function readVideoDurationSec(file: File): Promise<number | null> {
  if (
    typeof document === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const video = document.createElement('video');
    let settled = false;
    const finish = (duration: number | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(objectUrl);
      resolve(duration);
    };
    const timer = window.setTimeout(() => finish(null), 5000);
    video.preload = 'metadata';
    video.onloadedmetadata = () => {
      const raw = Number.isFinite(video.duration) && video.duration > 0 ? Math.round(video.duration) : null;
      const secs = raw !== null && raw <= 86400 ? raw : null;
      finish(secs);
    };
    video.onerror = () => finish(null);
    video.src = objectUrl;
  });
}

export class UploadAbortedError extends Error {
  constructor() {
    super('Đã hủy tải tệp lên.');
    this.name = 'AbortError';
  }
}

const DEFAULT_UPLOAD_INACTIVITY_TIMEOUT_MS = 45_000;
const DEFAULT_IMAGE_UPLOAD_TIMEOUT_MS = 60_000;

function putFileWithProgress(
  url: string,
  file: File,
  onProgress?: (percent: number) => void,
  signal?: AbortSignal,
  inactivityTimeoutMs = DEFAULT_UPLOAD_INACTIVITY_TIMEOUT_MS,
): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new UploadAbortedError());
  }

  if (typeof XMLHttpRequest === 'undefined') {
    const controller = new AbortController();
    let timedOut = false;
    const onCallerAbort = () => controller.abort(signal?.reason);
    signal?.addEventListener('abort', onCallerAbort, { once: true });
    // Fetch không có tiến độ upload từng gói nên dùng hạn mức theo dung lượng (tối thiểu inactivityTimeoutMs, ~200 KB/s)
    const fetchTimeoutMs = Math.max(inactivityTimeoutMs, Math.ceil((file.size / 200_000) * 1000));
    const timer =
      fetchTimeoutMs > 0 && Number.isFinite(fetchTimeoutMs)
        ? globalThis.setTimeout(() => {
            timedOut = true;
            controller.abort();
          }, fetchTimeoutMs)
        : null;

    return fetch(url, {
      method: 'PUT',
      headers: { 'Content-Type': file.type },
      body: file,
      signal: controller.signal,
    })
      .then((res) => {
        if (!res.ok) {
          throw new Error('Không thể tải tệp lên kho lưu trữ. Vui lòng thử lại.');
        }
        onProgress?.(100);
      })
      .catch((err) => {
        if (timedOut) {
          throw new Error('Tải tệp lên quá thời gian chờ. Vui lòng kiểm tra kết nối mạng và thử lại.');
        }
        if (signal?.aborted) {
          throw new UploadAbortedError();
        }
        throw err;
      })
      .finally(() => {
        if (timer !== null) globalThis.clearTimeout(timer);
        signal?.removeEventListener('abort', onCallerAbort);
      });
  }

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let inactivityTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
    let timedOut = false;

    const clearInactivityTimer = () => {
      if (inactivityTimer !== null) {
        globalThis.clearTimeout(inactivityTimer);
        inactivityTimer = null;
      }
    };
    const resetInactivityTimer = () => {
      clearInactivityTimer();
      if (inactivityTimeoutMs > 0 && Number.isFinite(inactivityTimeoutMs)) {
        inactivityTimer = globalThis.setTimeout(() => {
          timedOut = true;
          xhr.abort();
        }, inactivityTimeoutMs);
      }
    };

    const onAbort = () => {
      clearInactivityTimer();
      xhr.abort();
    };
    const cleanup = () => {
      clearInactivityTimer();
      signal?.removeEventListener('abort', onAbort);
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    xhr.open('PUT', url, true);
    xhr.setRequestHeader('Content-Type', file.type);
    xhr.upload.onprogress = (event) => {
      resetInactivityTimer();
      if (event.lengthComputable && event.total > 0) {
        const pct = Math.min(99, Math.max(0, Math.round((event.loaded / event.total) * 100)));
        onProgress?.(pct);
      }
    };
    xhr.onload = () => {
      cleanup();
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(100);
        resolve();
      } else {
        reject(new Error('Không thể tải tệp lên kho lưu trữ. Vui lòng thử lại.'));
      }
    };
    xhr.onerror = () => {
      cleanup();
      reject(new Error('Lỗi kết nối khi tải tệp lên kho lưu trữ. Vui lòng thử lại.'));
    };
    xhr.onabort = () => {
      cleanup();
      if (timedOut) {
        reject(
          new Error('Kết nối tải tệp bị gián đoạn quá lâu. Vui lòng kiểm tra mạng và thử lại.'),
        );
      } else {
        reject(new UploadAbortedError());
      }
    };
    resetInactivityTimer();
    xhr.send(file);
  });
}

export const mediaApi = {
  presignUpload(payload: {
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    purpose?: MediaPurpose;
  }) {
    return api<PresignUploadResponse>('/media/presign-upload', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  completeUpload(
    mediaId: string,
    payload: { width?: number; height?: number; durationSec?: number; purpose?: MediaPurpose } = {},
  ) {
    return api<MediaAssetView>(`/media/${encodeURIComponent(mediaId)}/complete`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getDownloadUrl(mediaId: string, variant: 'original' | 'thumb' = 'thumb') {
    return api<{ url: string; expiresInSeconds: number; mimeType: string }>(
      `/media/${encodeURIComponent(mediaId)}/url?variant=${variant}`,
    );
  },

  deleteMedia(mediaId: string) {
    return api<{ success: boolean; message: string }>(`/media/${encodeURIComponent(mediaId)}`, {
      method: 'DELETE',
    });
  },

  /**
   * Luồng tải ảnh 3 bước chuẩn: presign → PUT thẳng lên S3/MinIO → complete (tạo thumbnail WebP).
   * Ở chế độ mock: đọc DataURL để xem thử mượt mà không cần MinIO.
   */
  async uploadImage(file: File, purpose: MediaPurpose): Promise<MediaAssetView> {
    const err = validateImageFile(file);
    if (err) throw new Error(err);

    if (isMockMode()) {
      const dataUrl = await readFileAsDataUrl(file);
      const id = `mock-media-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      mockMediaUrlRegistry.set(id, dataUrl);
      mockMediaMetaRegistry.set(id, {
        url: dataUrl,
        kind: 'IMAGE',
        fileName: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        durationSec: null,
      });
      return {
        id,
        clanId: null,
        uploaderId: 'mock',
        kind: 'IMAGE',
        status: 'READY',
        fileName: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        width: null,
        height: null,
        durationSec: null,
        createdAt: new Date().toISOString(),
        url: dataUrl,
        thumbnailUrl: dataUrl,
        expiresInSeconds: 1800,
      };
    }

    const presigned = await this.presignUpload({
      fileName: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
      purpose,
    });

    const controller = new AbortController();
    let timedOut = false;
    const timer = globalThis.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, DEFAULT_IMAGE_UPLOAD_TIMEOUT_MS);

    let putRes: Response;
    try {
      putRes = await fetch(presigned.uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': file.type },
        body: file,
        signal: controller.signal,
      });
    } catch (err) {
      if (timedOut) {
        throw new Error('Tải ảnh lên quá thời gian chờ. Vui lòng kiểm tra kết nối mạng và thử lại.');
      }
      throw err;
    } finally {
      globalThis.clearTimeout(timer);
    }
    if (!putRes.ok) {
      throw new Error('Không thể tải ảnh lên kho lưu trữ. Vui lòng thử lại.');
    }

    return this.completeUpload(presigned.mediaId, { purpose });
  },

  /**
   * Luồng tải ảnh hoặc video đính kèm bài viết có báo tiến trình upload thực tế (XMLHttpRequest).
   */
  async uploadPostMedia(
    file: File,
    onProgress?: (percent: number) => void,
    signal?: AbortSignal,
  ): Promise<MediaAssetView> {
    const err = validatePostMediaFile(file);
    if (err) throw new Error(err);
    if (signal?.aborted) throw new UploadAbortedError();

    const isVideo = (ALLOWED_VIDEO_TYPES as readonly string[]).includes(file.type);
    const kind: 'IMAGE' | 'VIDEO' = isVideo ? 'VIDEO' : 'IMAGE';
    const durationSec = isVideo ? await readVideoDurationSec(file) : null;
    if (signal?.aborted) throw new UploadAbortedError();

    if (isMockMode()) {
      const url = isVideo
        ? typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
          ? URL.createObjectURL(file)
          : `mock://video/${encodeURIComponent(file.name)}`
        : await readFileAsDataUrl(file);
      if (signal?.aborted) throw new UploadAbortedError();
      const id = `mock-media-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      mockMediaUrlRegistry.set(id, url);
      mockMediaMetaRegistry.set(id, {
        url,
        kind,
        fileName: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        durationSec,
      });
      onProgress?.(100);
      return {
        id,
        clanId: null,
        uploaderId: 'mock',
        kind,
        status: 'READY',
        fileName: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        width: null,
        height: null,
        durationSec,
        createdAt: new Date().toISOString(),
        url,
        thumbnailUrl: isVideo ? null : url,
        expiresInSeconds: 1800,
      };
    }

    const presigned = await this.presignUpload({
      fileName: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
      purpose: 'POST_MEDIA',
    });
    if (signal?.aborted) throw new UploadAbortedError();

    await putFileWithProgress(presigned.uploadUrl, file, onProgress, signal);
    if (signal?.aborted) throw new UploadAbortedError();

    return this.completeUpload(presigned.mediaId, {
      purpose: 'POST_MEDIA',
      ...(durationSec !== null ? { durationSec } : {}),
    });
  },

  /**
   * Luồng tải biên lai / chứng từ tài chính (ảnh JPEG/PNG/WebP ≤ 5MB hoặc PDF ≤ 10MB)
   * với purpose VOUCHER. Có báo tiến trình upload thực tế qua XMLHttpRequest.
   */
  async uploadVoucher(
    file: File,
    onProgress?: (percent: number) => void,
    signal?: AbortSignal,
  ): Promise<MediaAssetView> {
    const err = validateVoucherFile(file);
    if (err) throw new Error(err);
    if (signal?.aborted) throw new UploadAbortedError();

    const isPdf = (ALLOWED_DOCUMENT_TYPES as readonly string[]).includes(file.type);
    const kind: MediaKind = isPdf ? 'DOCUMENT' : 'IMAGE';

    if (isMockMode()) {
      const url = isPdf
        ? typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
          ? URL.createObjectURL(file)
          : `mock://pdf/${encodeURIComponent(file.name)}`
        : await readFileAsDataUrl(file);
      if (signal?.aborted) throw new UploadAbortedError();
      const id = `mock-voucher-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      mockMediaUrlRegistry.set(id, url);
      mockMediaMetaRegistry.set(id, {
        url,
        kind,
        fileName: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        durationSec: null,
      });
      onProgress?.(100);
      return {
        id,
        clanId: null,
        uploaderId: 'mock',
        kind,
        status: 'READY',
        fileName: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        width: null,
        height: null,
        durationSec: null,
        createdAt: new Date().toISOString(),
        url,
        thumbnailUrl: isPdf ? null : url,
        expiresInSeconds: 1800,
      };
    }

    const presigned = await this.presignUpload({
      fileName: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
      purpose: 'VOUCHER',
    });
    if (signal?.aborted) throw new UploadAbortedError();

    await putFileWithProgress(presigned.uploadUrl, file, onProgress, signal);
    if (signal?.aborted) throw new UploadAbortedError();

    return this.completeUpload(presigned.mediaId, { purpose: 'VOUCHER' });
  },

  /**
   * Luồng tải ảnh, video hoặc tệp tài liệu (PDF, DOCX, XLSX, PPTX, TXT, ZIP ≤ 25MB) cho chat.
   */
  async uploadChatAttachment(
    file: File,
    onProgress?: (percent: number) => void,
    signal?: AbortSignal,
  ): Promise<MediaAssetView> {
    const err = validateChatAttachmentFile(file);
    if (err) throw new Error(err);
    if (signal?.aborted) throw new UploadAbortedError();

    const isImage = (ALLOWED_IMAGE_TYPES as readonly string[]).includes(file.type);
    const isVideo = (ALLOWED_VIDEO_TYPES as readonly string[]).includes(file.type);
    const kind: MediaKind = isImage ? 'IMAGE' : isVideo ? 'VIDEO' : 'DOCUMENT';

    if (isMockMode()) {
      const url = isImage
        ? await readFileAsDataUrl(file)
        : typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
          ? URL.createObjectURL(file)
          : `mock://chat/${encodeURIComponent(file.name)}`;
      if (signal?.aborted) throw new UploadAbortedError();
      const id = `mock-chat-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      mockMediaUrlRegistry.set(id, url);
      mockMediaMetaRegistry.set(id, {
        url,
        kind,
        fileName: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        durationSec: null,
      });
      onProgress?.(100);
      return {
        id,
        clanId: null,
        uploaderId: 'mock',
        kind,
        status: 'READY',
        fileName: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        width: null,
        height: null,
        durationSec: null,
        createdAt: new Date().toISOString(),
        url,
        thumbnailUrl: isImage ? url : null,
        expiresInSeconds: 1800,
      };
    }

    const presigned = await this.presignUpload({
      fileName: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
      purpose: 'CHAT_ATTACHMENT',
    });
    if (signal?.aborted) throw new UploadAbortedError();

    await putFileWithProgress(presigned.uploadUrl, file, onProgress, signal);
    if (signal?.aborted) throw new UploadAbortedError();

    return this.completeUpload(presigned.mediaId, { purpose: 'CHAT_ATTACHMENT' });
  },
};
