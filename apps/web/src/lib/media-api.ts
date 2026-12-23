import { api, isMockMode } from './api';

export type MediaPurpose = 'AVATAR' | 'PORTRAIT' | 'POST_MEDIA';

export interface PresignUploadResponse {
  mediaId: string;
  kind: 'IMAGE' | 'VIDEO';
  storageKey: string;
  uploadUrl: string;
  expiresInSeconds: number;
  maxBytes: number;
}

export interface MediaAssetView {
  id: string;
  clanId: string | null;
  uploaderId: string;
  kind: 'IMAGE' | 'VIDEO';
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
export const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024; // 5MB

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

const mockMediaUrlRegistry = new Map<string, string>();

export function getMockMediaUrl(mediaId: string): string | null {
  return mockMediaUrlRegistry.get(mediaId) ?? null;
}

export function clearMockMediaRegistry() {
  mockMediaUrlRegistry.clear();
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Không đọc được tệp ảnh.'));
    reader.readAsDataURL(file);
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

    const putRes = await fetch(presigned.uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': file.type },
      body: file,
    });
    if (!putRes.ok) {
      throw new Error('Không thể tải ảnh lên kho lưu trữ. Vui lòng thử lại.');
    }

    return this.completeUpload(presigned.mediaId, { purpose });
  },
};
