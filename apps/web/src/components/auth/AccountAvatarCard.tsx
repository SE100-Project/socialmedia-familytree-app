import { QueryClientContext } from '@tanstack/react-query';
import { Trash2, Upload } from 'lucide-react';
import { useContext, useRef, useState, type ChangeEvent } from 'react';
import { authApi } from '../../lib/auth-api';
import { useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { useMe } from '../../lib/me';
import { mediaApi, validateImageFile } from '../../lib/media-api';
import { Avatar, Button, HelpTip, useToast } from '../ui';

export function AccountAvatarCard() {
  const t = useT();
  const { user, refreshMe } = useMe();
  const toast = useToast();
  const queryClient = useContext(QueryClientContext);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [uploading, setUploading] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState('');

  const displayName =
    user?.displayName ?? user?.personalInfo?.displayName ?? user?.phone ?? t('Thành viên');

  function describe(err: unknown, fallback: string): string {
    return translateServerMessage(t, err instanceof Error && err.message ? err.message : fallback);
  }

  async function onSelectFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setError('');
    const validationErr = validateImageFile(file);
    if (validationErr) {
      setError(t(validationErr));
      return;
    }

    setUploading(true);
    try {
      const uploaded = await mediaApi.uploadImage(file, 'AVATAR');
      const res = await authApi.updateAvatar(uploaded.id);
      await refreshMe();
      await Promise.all([
        queryClient?.invalidateQueries({ queryKey: ['feed'] }),
        queryClient?.invalidateQueries({ queryKey: ['tree'] }),
        queryClient?.invalidateQueries({ queryKey: ['profile-detail'] }),
      ]);
      toast.show(
        'success',
        translateServerMessage(t, res.message || 'Đã cập nhật ảnh đại diện tài khoản.'),
      );
    } catch (err) {
      setError(describe(err, 'Không thể tải ảnh đại diện. Vui lòng thử lại.'));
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
      await Promise.all([
        queryClient?.invalidateQueries({ queryKey: ['feed'] }),
        queryClient?.invalidateQueries({ queryKey: ['tree'] }),
        queryClient?.invalidateQueries({ queryKey: ['profile-detail'] }),
      ]);
      toast.show('info', translateServerMessage(t, res.message || 'Đã gỡ ảnh đại diện tài khoản.'));
    } catch (err) {
      setError(describe(err, 'Không thể gỡ ảnh đại diện. Vui lòng thử lại.'));
    } finally {
      setRemoving(false);
    }
  }

  return (
    <section className="rq-card rq-card--aside" aria-labelledby="account-avatar-title">
      <div className="ac-section-head">
        <h2 id="account-avatar-title" className="ac-section-title">
          {t('Ảnh đại diện')}
        </h2>
        <HelpTip label={t('Về ảnh đại diện')}>
          {t('Ảnh JPEG, PNG hoặc WebP, tối đa 5 MB. Ảnh này khác ảnh chân dung trên cây gia phả.')}
        </HelpTip>
      </div>
      <div className="ac-avatar-row">
        <Avatar src={user?.avatarUrl ?? user?.portraitUrl ?? null} name={displayName} size="xl" />
        <div className="ac-avatar-actions">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="visually-hidden"
            tabIndex={-1}
            aria-label={t('Chọn ảnh đại diện tài khoản')}
            onChange={(e) => void onSelectFile(e)}
          />
          <Button
            type="button"
            size="sm"
            variant="secondary"
            isLoading={uploading}
            disabled={removing}
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={16} aria-hidden="true" />
            {user?.avatarUrl ? t('Đổi ảnh') : t('Tải ảnh lên')}
          </Button>
          {user?.avatarUrl && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              isLoading={removing}
              disabled={uploading}
              onClick={() => void onRemoveAvatar()}
            >
              <Trash2 size={16} aria-hidden="true" />
              {t('Gỡ ảnh')}
            </Button>
          )}
        </div>
      </div>
      {error && (
        <p role="alert" className="alert alert-error ac-alert">
          {error}
        </p>
      )}
    </section>
  );
}
