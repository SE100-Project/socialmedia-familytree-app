import { QueryClientContext } from '@tanstack/react-query';
import { Camera, Trash2, Upload } from 'lucide-react';
import { ChangeEvent, useContext, useRef, useState } from 'react';
import { ApiError } from '../../lib/api';
import { authApi } from '../../lib/auth-api';
import { useMe } from '../../lib/me';
import { mediaApi, validateImageFile } from '../../lib/media-api';
import { Avatar, Button, useToast } from '../ui';

export function AccountAvatarCard() {
  const { user, refreshMe } = useMe();
  const toast = useToast();
  const queryClient = useContext(QueryClientContext);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [uploading, setUploading] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState('');

  const displayName = user?.displayName ?? user?.personalInfo?.displayName ?? user?.phone ?? 'Thành viên';
  const effectiveSrc = user?.avatarUrl ?? user?.portraitUrl ?? null;
  const usingPortraitFallback = !user?.avatarUrl && Boolean(user?.portraitUrl);

  async function onSelectFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setError('');
    const validationErr = validateImageFile(file);
    if (validationErr) {
      setError(validationErr);
      return;
    }

    setUploading(true);
    try {
      const uploaded = await mediaApi.uploadImage(file, 'AVATAR');
      const res = await authApi.updateAvatar(uploaded.id);
      await refreshMe();
      await queryClient?.invalidateQueries({ queryKey: ['feed-posts'] });
      toast.show('success', res.message || 'Đã cập nhật ảnh đại diện tài khoản.');
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : err instanceof Error && err.message
            ? err.message
            : 'Không thể tải ảnh đại diện. Vui lòng thử lại.';
      setError(msg);
    } finally {
      setUploading(false);
    }
  }

  async function onRemoveAvatar() {
    setError('');
    setRemoving(true);
    try {
      const res = await authApi.updateAvatar(null);
      await refreshMe();
      await queryClient?.invalidateQueries({ queryKey: ['feed-posts'] });
      toast.show('info', res.message || 'Đã gỡ ảnh đại diện tài khoản.');
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : err instanceof Error && err.message
            ? err.message
            : 'Không thể gỡ ảnh đại diện. Vui lòng thử lại.';
      setError(msg);
    } finally {
      setRemoving(false);
    }
  }

  return (
    <section className="card stack-md" aria-labelledby="account-avatar-title">
      <div className="section-head">
        <span className="section-head-icon" aria-hidden="true">
          <Camera size={18} />
        </span>
        <div>
          <h2 id="account-avatar-title" className="card-title">
            Ảnh đại diện tài khoản
          </h2>
          <p className="section-head-desc">
            Hiển thị trên bảng tin, bình luận và thanh điều hướng. Độc lập với ảnh chân dung trên
            cây gia phả — bạn có thể đổi bất cứ lúc nào mà không cần chờ duyệt.
          </p>
        </div>
      </div>

      <div className="avatar-upload-row">
        <Avatar src={effectiveSrc} name={displayName} size="xl" />

        <div className="stack-sm" style={{ flex: 1, minWidth: 0 }}>
          <div className="row-wrap">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="visually-hidden"
              aria-label="Chọn ảnh đại diện tài khoản"
              onChange={(e) => void onSelectFile(e)}
            />
            <Button
              type="button"
              variant="secondary"
              isLoading={uploading}
              disabled={removing}
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload size={15} aria-hidden="true" />
              {user?.avatarUrl ? 'Đổi ảnh đại diện' : 'Tải ảnh đại diện'}
            </Button>

            {user?.avatarUrl && (
              <Button
                type="button"
                variant="ghost"
                isLoading={removing}
                disabled={uploading}
                onClick={() => void onRemoveAvatar()}
              >
                <Trash2 size={15} aria-hidden="true" />
                Gỡ ảnh
              </Button>
            )}
          </div>

          <span className="stat-hint">
            Hỗ trợ JPEG, PNG, WebP (tối đa 5MB).
            {usingPortraitFallback
              ? ' Hiện đang tạm dùng ảnh chân dung hồ sơ làm ảnh hiển thị.'
              : ''}
          </span>
        </div>
      </div>

      {error && (
        <div role="alert" className="alert alert-error">
          {error}
        </div>
      )}
    </section>
  );
}
