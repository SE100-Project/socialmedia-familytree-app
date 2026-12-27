import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { FormEvent, useEffect, useState } from 'react';
import { ApiError } from '../../lib/api';
import { useMe } from '../../lib/me';
import {
  profileDetailApi,
  type ProfileDetailView,
  type UpdateMyPrivacyPayload,
  type VisibilityScope,
} from '../../lib/profile-detail-api';
import '../../styles/profile-page.css';
import { Button, FormField, Input, Spinner, useToast } from '../ui';

const SCOPE_OPTIONS: ReadonlyArray<{ value: VisibilityScope; label: string }> = [
  { value: 'PRIVATE', label: 'Chỉ mình tôi' },
  { value: 'BRANCH', label: 'Chi' },
  { value: 'CLAN', label: 'Toàn họ' },
];

const PRIVACY_FIELDS: ReadonlyArray<{ key: keyof UpdateMyPrivacyPayload; label: string }> = [
  { key: 'phoneScope', label: 'Điện thoại' },
  { key: 'emailScope', label: 'Email' },
  { key: 'addressScope', label: 'Địa chỉ' },
  { key: 'hometownScope', label: 'Quê quán' },
  { key: 'birthDateScope', label: 'Ngày sinh' },
  { key: 'bioScope', label: 'Giới thiệu' },
  { key: 'avatarScope', label: 'Ảnh đại diện' },
];

function formatError(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return 'Không thể lưu thay đổi. Vui lòng thử lại.';
}

export interface ProfilePrivacyDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  initialDetail?: ProfileDetailView | null;
}

/**
 * C15 · Sửa liên hệ và quyền riêng tư (F2-05 — UC-11, UC-41)
 * Ngăn kéo trượt bên phải theo thiết kế Men Lam 2026:
 * - Form tự sửa SĐT, Email, Địa chỉ, Quê quán, Giới thiệu (`PATCH /profiles/me`).
 * - Bộ chọn 3 mức dạng pill (`Chỉ mình tôi` | `Chi` | `Toàn họ`) cho 7 trường (`PUT /profiles/me/privacy`).
 */
export function ProfilePrivacyDrawer({
  isOpen,
  onClose,
  initialDetail,
}: ProfilePrivacyDrawerProps) {
  const { user, refreshMe } = useMe();
  const toast = useToast();
  const queryClient = useQueryClient();
  const profileId = user?.profileId ?? null;

  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [hometown, setHometown] = useState('');
  const [bio, setBio] = useState('');
  const [privacyForm, setPrivacyForm] = useState<UpdateMyPrivacyPayload>({
    phoneScope: 'BRANCH',
    emailScope: 'PRIVATE',
    addressScope: 'BRANCH',
    hometownScope: 'CLAN',
    birthDateScope: 'CLAN',
    bioScope: 'CLAN',
    avatarScope: 'CLAN',
  });
  const [submitError, setSubmitError] = useState('');
  const [isConflict, setIsConflict] = useState(false);

  const detailQuery = useQuery({
    queryKey: ['profile-detail', 'c15-drawer', profileId],
    queryFn: () => profileDetailApi.getProfileDetail(profileId!, { profileId }),
    enabled: isOpen && Boolean(profileId),
    initialData: initialDetail ?? undefined,
  });

  const privacyQuery = useQuery({
    queryKey: ['my-profile-privacy', profileId],
    queryFn: () => profileDetailApi.getMyPrivacySettings(),
    enabled: isOpen && Boolean(profileId),
  });

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    const d = detailQuery.data;
    if (!d) return;
    setPhone(d.contact.phone.value ?? d.personalFields?.phone.value ?? '');
    setEmail(d.contact.email?.value ?? d.personalFields?.email.value ?? '');
    setAddress(d.contact.address.value ?? d.personalFields?.address.value ?? '');
    setHometown(d.hometown ?? d.personalFields?.hometown.value ?? '');
    setBio(d.bio ?? d.personalFields?.bio.value ?? '');
    setIsConflict(false);
  }, [detailQuery.data, isOpen]);

  useEffect(() => {
    const p = privacyQuery.data;
    if (!p) return;
    setPrivacyForm({
      phoneScope: p.phoneScope,
      emailScope: p.emailScope,
      addressScope: p.addressScope,
      hometownScope: p.hometownScope,
      birthDateScope: p.birthDateScope,
      bioScope: p.bioScope,
      avatarScope: p.avatarScope,
    });
  }, [privacyQuery.data, isOpen]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      await Promise.all([
        profileDetailApi.updateMyProfile({
          expectedVersion: detailQuery.data?.version ?? 1,
          phone: phone.trim() || null,
          email: email.trim() || null,
          address: address.trim() || null,
          hometown: hometown.trim() || null,
          bio: bio.trim() || null,
        }),
        profileDetailApi.updateMyPrivacySettings(privacyForm),
      ]);
    },
    onSuccess: () => {
      setSubmitError('');
      setIsConflict(false);
      toast.show('success', 'Đã lưu liên hệ và quyền riêng tư. Quyền xem có hiệu lực ngay.');
      void queryClient.invalidateQueries({ queryKey: ['profile-detail'] });
      void queryClient.invalidateQueries({ queryKey: ['my-profile-privacy'] });
      void queryClient.invalidateQueries({ queryKey: ['profiles'] });
      void refreshMe();
      onClose();
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status === 409) {
        setIsConflict(true);
      }
      setSubmitError(formatError(err));
    },
  });

  if (!isOpen || !profileId) return null;

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitError('');
    if (phone.trim() && !/^\+?[0-9\s]{8,18}$/.test(phone.trim())) {
      setSubmitError('Số điện thoại phải gồm 8–15 chữ số.');
      return;
    }
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setSubmitError('Email không đúng định dạng.');
      return;
    }
    saveMutation.mutate();
  }

  return (
    <div
      className="ml-drawer-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside
        className="ml-drawer-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="c15-drawer-title"
      >
        <header className="ml-drawer-header">
          <h2 id="c15-drawer-title" className="ml-drawer-title">
            Liên hệ và quyền riêng tư
          </h2>
          <button
            type="button"
            className="ml-drawer-close"
            aria-label="Đóng ngăn kéo liên hệ và quyền riêng tư"
            onClick={onClose}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </header>

        <form id="c15-privacy-form" onSubmit={onSubmit} noValidate className="ml-drawer-body">
          {detailQuery.isLoading || privacyQuery.isLoading ? (
            <Spinner />
          ) : (
            <div className="stack-sm">
              <FormField label="Số điện thoại" htmlFor="c15-phone">
                <Input
                  id="c15-phone"
                  type="tel"
                  placeholder="0912 345 678"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                />
              </FormField>

              <FormField label="Email liên hệ" htmlFor="c15-email">
                <Input
                  id="c15-email"
                  type="email"
                  placeholder="name@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </FormField>

              <FormField label="Địa chỉ" htmlFor="c15-address">
                <Input
                  id="c15-address"
                  maxLength={500}
                  placeholder="Cầu Giấy, Hà Nội"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                />
              </FormField>

              <FormField label="Quê quán" htmlFor="c15-hometown">
                <Input
                  id="c15-hometown"
                  maxLength={300}
                  placeholder="Đặng Giang, Hà Nội"
                  value={hometown}
                  onChange={(e) => setHometown(e.target.value)}
                />
              </FormField>

              <FormField label="Giới thiệu" htmlFor="c15-bio">
                <textarea
                  id="c15-bio"
                  className="ui-input"
                  rows={3}
                  maxLength={1000}
                  placeholder="Giới thiệu ngắn về bản thân..."
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                />
              </FormField>

              <div className="ml-divider" />

              <div>
                <h3 className="ml-detail-section-title" style={{ marginBottom: 4 }}>
                  Ai xem được
                </h3>
                <p style={{ margin: '0 0 10px', fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                  Trưởng họ và Trưởng chi luôn thấy để quản lý gia phả.
                </p>

                <div>
                  {PRIVACY_FIELDS.map((field) => {
                    const currentVal = privacyForm[field.key] ?? 'BRANCH';
                    return (
                      <div key={field.key} className="ml-scope-row">
                        <span className="ml-scope-label">{field.label}</span>
                        <div
                          className="ml-segmented"
                          role="radiogroup"
                          aria-label={`Phạm vi ${field.label}`}
                        >
                          {SCOPE_OPTIONS.map((opt) => (
                            <button
                              key={opt.value}
                              type="button"
                              role="radio"
                              aria-checked={currentVal === opt.value}
                              className={`ml-seg-btn${currentVal === opt.value ? ' is-active' : ''}`}
                              disabled={saveMutation.isPending}
                              onClick={() =>
                                setPrivacyForm((prev) => ({
                                  ...prev,
                                  [field.key]: opt.value,
                                }))
                              }
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {submitError && (
                <div role="alert" className="alert alert-error stack-xs">
                  <span>{submitError}</span>
                  {isConflict && (
                    <div>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => void detailQuery.refetch()}
                      >
                        Tải bản mới nhất
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </form>

        <footer className="ml-drawer-footer">
          <Button type="button" variant="secondary" onClick={onClose}>
            Hủy
          </Button>
          <Button
            type="submit"
            form="c15-privacy-form"
            isLoading={saveMutation.isPending}
          >
            Lưu thay đổi
          </Button>
        </footer>
      </aside>
    </div>
  );
}
