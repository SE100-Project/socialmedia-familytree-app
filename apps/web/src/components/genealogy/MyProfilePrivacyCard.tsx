import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { ApiError } from '../../lib/api';
import { getTodayVietnamDateKey } from '../../lib/date';
import { useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { useMe } from '../../lib/me';
import {
  profileDetailApi,
  type ProfilePrivacySettingsView,
  type UpdateMyPrivacyPayload,
  type VisibilityScope,
} from '../../lib/profile-detail-api';
import { Button, Dialog, FormField, HelpTip, Input, Spinner, useToast } from '../ui';

const SCOPE_OPTIONS: ReadonlyArray<{ value: VisibilityScope; label: string }> = [
  { value: 'PRIVATE', label: 'Chỉ mình tôi' },
  { value: 'BRANCH', label: 'Trong chi' },
  { value: 'CLAN', label: 'Toàn họ' },
];

const PRIVACY_FIELDS: ReadonlyArray<{ key: keyof UpdateMyPrivacyPayload; label: string }> = [
  { key: 'phoneScope', label: 'Số điện thoại' },
  { key: 'addressScope', label: 'Địa chỉ hiện tại' },
  { key: 'emailScope', label: 'Email liên hệ' },
  { key: 'hometownScope', label: 'Quê quán' },
  { key: 'birthDateScope', label: 'Ngày sinh' },
  { key: 'bioScope', label: 'Tiểu sử' },
  { key: 'avatarScope', label: 'Ảnh chân dung' },
];

function formatError(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return 'Không thể lưu thay đổi. Vui lòng thử lại.';
}

/**
 * F2-05 (UC-11, UC-18, UC-41):
 * - Form thành viên tự sửa các trường cá nhân được phép trên hồ sơ phả hệ (`PATCH /profiles/me`).
 * - Cài đặt phạm vi hiển thị riêng tư cho SĐT, địa chỉ và các trường cá nhân (`GET/PUT /profiles/me/privacy`).
 * Sau khi lưu, tự làm mới `profile-detail` để ngăn chi tiết trên cây gia phả cập nhật ngay theo DTO che trường.
 */
export function MyProfilePrivacyCard() {
  const t = useT();
  const { user, refreshMe, logout } = useMe();
  const toast = useToast();
  const queryClient = useQueryClient();
  const profileId = user?.profileId ?? null;

  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [hometown, setHometown] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [bio, setBio] = useState('');
  const [profileError, setProfileError] = useState('');
  const [isConflict, setIsConflict] = useState(false);

  const [privacyForm, setPrivacyForm] = useState<UpdateMyPrivacyPayload>({
    phoneScope: 'BRANCH',
    addressScope: 'BRANCH',
    emailScope: 'BRANCH',
    hometownScope: 'CLAN',
    birthDateScope: 'CLAN',
    bioScope: 'CLAN',
    avatarScope: 'CLAN',
  });
  const [privacyError, setPrivacyError] = useState('');
  const [exportingData, setExportingData] = useState(false);
  const [anonymizeOpen, setAnonymizeOpen] = useState(false);
  const [anonymizeReason, setAnonymizeReason] = useState('');
  const [anonymizeError, setAnonymizeError] = useState('');

  const detailQuery = useQuery({
    queryKey: ['profile-detail', 'self-edit', profileId],
    queryFn: () =>
      profileDetailApi.getProfileDetail(profileId!, {
        profileId,
      }),
    enabled: Boolean(profileId),
  });

  const privacyQuery = useQuery({
    queryKey: ['my-profile-privacy', profileId],
    queryFn: () => profileDetailApi.getMyPrivacySettings(),
    enabled: Boolean(profileId),
  });

  useEffect(() => {
    const d = detailQuery.data;
    if (!d) return;
    setPhone(d.contact.phone.value ?? d.personalFields?.phone.value ?? '');
    setEmail(d.contact.email?.value ?? d.personalFields?.email.value ?? '');
    setAddress(d.contact.address.value ?? d.personalFields?.address.value ?? '');
    setHometown(d.hometown ?? d.personalFields?.hometown.value ?? '');
    const rawBirth = d.birthDate ?? d.personalFields?.birthDate.value ?? '';
    setBirthDate(rawBirth ? rawBirth.slice(0, 10) : '');
    setBio(d.bio ?? d.personalFields?.bio.value ?? '');
    setIsConflict(false);
  }, [detailQuery.data]);

  useEffect(() => {
    const p = privacyQuery.data;
    if (!p) return;
    setPrivacyForm({
      phoneScope: p.phoneScope,
      addressScope: p.addressScope,
      emailScope: p.emailScope,
      hometownScope: p.hometownScope,
      birthDateScope: p.birthDateScope,
      bioScope: p.bioScope,
      avatarScope: p.avatarScope,
    });
  }, [privacyQuery.data]);

  const saveProfileMutation = useMutation({
    mutationFn: () => {
      if (typeof detailQuery.data?.version !== 'number') {
        throw new Error('Thiếu phiên bản hồ sơ, vui lòng tải lại trước khi lưu.');
      }
      const normalizedPhone = phone.replace(/\s+/g, '') || null;
      return profileDetailApi.updateMyProfile({
        expectedVersion: detailQuery.data.version,
        phone: normalizedPhone,
        email: email.trim() || null,
        address: address.trim() || null,
        hometown: hometown.trim() || null,
        birthDate: birthDate.trim() || null,
        bio: bio.trim() || null,
      });
    },
    onSuccess: () => {
      setProfileError('');
      setIsConflict(false);
      toast.show('success', t('Đã lưu hồ sơ trên cây gia phả.'));
      void queryClient.invalidateQueries({ queryKey: ['profile-detail'] });
      void queryClient.invalidateQueries({ queryKey: ['profiles'] });
      void refreshMe();
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status === 409) {
        setIsConflict(true);
      }
      setProfileError(formatError(err));
    },
  });

  const savePrivacyMutation = useMutation({
    mutationFn: () => profileDetailApi.updateMyPrivacySettings(privacyForm),
    onSuccess: (updated: ProfilePrivacySettingsView) => {
      setPrivacyError('');
      queryClient.setQueryData(['my-profile-privacy', profileId], updated);
      toast.show('success', t('Đã lưu quyền riêng tư.'));
      void queryClient.invalidateQueries({ queryKey: ['profile-detail'] });
      void queryClient.invalidateQueries({ queryKey: ['profiles'] });
    },
    onError: (err) => {
      setPrivacyError(formatError(err));
    },
  });

  const anonymizeMutation = useMutation({
    mutationFn: () =>
      profileDetailApi.anonymizeMyPersonalData({
        confirm: true,
        ...(anonymizeReason.trim() ? { reason: anonymizeReason.trim() } : {}),
      }),
    onSuccess: (res) => {
      setAnonymizeError('');
      setAnonymizeOpen(false);
      toast.show('success', translateServerMessage(t, res.message));
      void logout();
    },
    onError: (err) => {
      setAnonymizeError(formatError(err));
    },
  });

  async function handleExportPersonalData() {
    setExportingData(true);
    try {
      const data = await profileDetailApi.exportMyPersonalData();
      const fileName = `du-lieu-ca-nhan-${getTodayVietnamDateKey()}.json`;
      const blob = new Blob([JSON.stringify(data, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = fileName;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      toast.show('success', t('Đã tải xuống {file}', { file: fileName }));
    } catch (err) {
      toast.show('error', translateServerMessage(t, formatError(err)));
    } finally {
      setExportingData(false);
    }
  }

  if (!profileId) return null;

  function onSaveProfile(e: FormEvent) {
    e.preventDefault();
    setProfileError('');
    const normalizedPhone = phone.replace(/\s+/g, '');
    if (normalizedPhone && !/^\+?[0-9]{8,15}$/.test(normalizedPhone)) {
      setProfileError('Số điện thoại phải gồm 8–15 chữ số (có thể bắt đầu bằng dấu +).');
      return;
    }
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setProfileError('Email không đúng định dạng.');
      return;
    }
    saveProfileMutation.mutate();
  }

  function onSavePrivacy(e: FormEvent) {
    e.preventDefault();
    setPrivacyError('');
    savePrivacyMutation.mutate();
  }

  return (
    <section id="profile-privacy" className="rq-card" aria-labelledby="my-profile-title">
      <h2 id="my-profile-title" className="rq-card-title">
        {t('Hồ sơ và quyền riêng tư')}
      </h2>

      <div className="ac-section">
        <div className="ac-section-head">
          <h3 className="ac-section-title">{t('Hồ sơ trên cây gia phả')}</h3>
          <HelpTip label={t('Về hồ sơ trên cây gia phả')}>
            {t('Họ tên, chi, đời và quan hệ chỉ đổi được qua đề nghị cập nhật.')}
          </HelpTip>
        </div>
        {detailQuery.isLoading ? (
          <Spinner />
        ) : detailQuery.isError ? (
          <div role="alert" className="alert alert-error ac-load-error">
            <span>{translateServerMessage(t, formatError(detailQuery.error))}</span>
            <Button size="sm" variant="secondary" onClick={() => void detailQuery.refetch()}>
              {t('Thử lại')}
            </Button>
          </div>
        ) : (
          <form onSubmit={onSaveProfile} noValidate className="ac-form">
            <div className="ac-fields">
              <FormField label={t('Số điện thoại liên hệ')} htmlFor="my-profile-phone">
                <Input
                  id="my-profile-phone"
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                />
              </FormField>
              <FormField label={t('Email liên hệ')} htmlFor="my-profile-email">
                <Input
                  id="my-profile-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </FormField>
              <FormField label={t('Địa chỉ hiện tại')} htmlFor="my-profile-address">
                <Input
                  id="my-profile-address"
                  maxLength={500}
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                />
              </FormField>
              <FormField label={t('Quê quán')} htmlFor="my-profile-hometown">
                <Input
                  id="my-profile-hometown"
                  maxLength={300}
                  value={hometown}
                  onChange={(e) => setHometown(e.target.value)}
                />
              </FormField>
              <FormField label={t('Ngày sinh')} htmlFor="my-profile-birthdate">
                <Input
                  id="my-profile-birthdate"
                  type="date"
                  min="1900-01-01"
                  max={getTodayVietnamDateKey()}
                  value={birthDate}
                  onChange={(e) => setBirthDate(e.target.value)}
                />
              </FormField>
              <div className="is-wide">
                <FormField label={t('Tiểu sử')} htmlFor="my-profile-bio">
                  <textarea
                    id="my-profile-bio"
                    className="ui-input"
                    rows={3}
                    maxLength={1000}
                    value={bio}
                    onChange={(e) => setBio(e.target.value)}
                  />
                </FormField>
              </div>
            </div>

            {profileError && (
              <div role="alert" className="alert alert-error ac-load-error">
                <span>{translateServerMessage(t, profileError)}</span>
                {isConflict && (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => void detailQuery.refetch()}
                  >
                    {t('Tải bản mới nhất')}
                  </Button>
                )}
              </div>
            )}

            <div className="ac-form-end">
              <Button type="submit" isLoading={saveProfileMutation.isPending}>
                {t('Lưu hồ sơ cá nhân')}
              </Button>
            </div>
          </form>
        )}
      </div>

      <div className="ac-section">
        <div className="ac-section-head">
          <h3 className="ac-section-title">{t('Ai được xem')}</h3>
        </div>
        {privacyQuery.isLoading ? (
          <Spinner />
        ) : privacyQuery.isError ? (
          <div role="alert" className="alert alert-error ac-load-error">
            <span>{translateServerMessage(t, formatError(privacyQuery.error))}</span>
            <Button size="sm" variant="secondary" onClick={() => void privacyQuery.refetch()}>
              {t('Thử lại')}
            </Button>
          </div>
        ) : (
          <form onSubmit={onSavePrivacy} className="ac-form">
            <ul className="ac-privacy">
              {PRIVACY_FIELDS.map((field) => (
                <li key={field.key}>
                  <label htmlFor={`privacy-${field.key}`}>{t(field.label)}</label>
                  <select
                    id={`privacy-${field.key}`}
                    className="select-input"
                    aria-label={t('Phạm vi hiển thị {field}', { field: t(field.label) })}
                    value={privacyForm[field.key] ?? 'BRANCH'}
                    disabled={savePrivacyMutation.isPending}
                    onChange={(e) =>
                      setPrivacyForm((prev) => ({
                        ...prev,
                        [field.key]: e.target.value as VisibilityScope,
                      }))
                    }
                  >
                    {SCOPE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {t(opt.label)}
                      </option>
                    ))}
                  </select>
                </li>
              ))}
            </ul>

            {privacyError && (
              <p role="alert" className="alert alert-error">
                {translateServerMessage(t, privacyError)}
              </p>
            )}

            <div className="ac-form-end">
              <Button type="submit" isLoading={savePrivacyMutation.isPending}>
                {t('Lưu cài đặt riêng tư')}
              </Button>
            </div>
          </form>
        )}
      </div>

      <div className="ac-section">
        <div className="ac-section-head">
          <h3 className="ac-section-title">{t('Dữ liệu cá nhân')}</h3>
        </div>
        <p className="muted-text">
          {t(
            'Bạn có thể tải bản sao dữ liệu cá nhân của chính mình hoặc yêu cầu ẩn danh và khóa tài khoản. Nút cầu nối trên cây gia phả, lịch sử giao dịch sổ quỹ và nhật ký kiểm toán vẫn được giữ nguyên.',
          )}
        </p>
        <div className="ac-form-end" style={{ flexWrap: 'wrap', gap: 10, justifyContent: 'flex-start' }}>
          <Button
            type="button"
            variant="secondary"
            isLoading={exportingData}
            onClick={() => void handleExportPersonalData()}
          >
            {t('Tải dữ liệu cá nhân (JSON)')}
          </Button>
          <Button
            type="button"
            variant="danger"
            onClick={() => {
              setAnonymizeError('');
              setAnonymizeReason('');
              setAnonymizeOpen(true);
            }}
          >
            {t('Yêu cầu ẩn danh dữ liệu')}
          </Button>
        </div>
      </div>

      <Dialog
        isOpen={anonymizeOpen}
        onClose={() => !anonymizeMutation.isPending && setAnonymizeOpen(false)}
        title={t('Xác nhận ẩn danh dữ liệu cá nhân')}
        size="md"
        footer={
          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            <Button
              type="button"
              variant="secondary"
              disabled={anonymizeMutation.isPending}
              onClick={() => setAnonymizeOpen(false)}
            >
              {t('Hủy')}
            </Button>
            <Button
              type="button"
              variant="danger"
              isLoading={anonymizeMutation.isPending}
              onClick={() => anonymizeMutation.mutate()}
            >
              {t('Xác nhận ẩn danh và khóa tài khoản')}
            </Button>
          </div>
        }
      >
        <div className="ac-form">
          <p className="muted-text">
            {t(
              'Hồ sơ sẽ chuyển sang Khuyết danh, các thông tin liên hệ bị xóa và tài khoản bị khóa ngay. Nút cầu nối trên cây gia phả (BR-13), giao dịch sổ quỹ và nhật ký kiểm toán không bị xóa cứng. Trưởng họ đang đương nhiệm cần chuyển quyền trước.',
            )}
          </p>
          <FormField label={t('Lý do (không bắt buộc)')} htmlFor="uc41-anonymize-reason">
            <Input
              id="uc41-anonymize-reason"
              maxLength={300}
              value={anonymizeReason}
              disabled={anonymizeMutation.isPending}
              placeholder={t('Ví dụ: Không còn sử dụng nền tảng')}
              onChange={(e) => setAnonymizeReason(e.target.value)}
            />
          </FormField>
          {anonymizeError && (
            <p role="alert" className="alert alert-error">
              {translateServerMessage(t, anonymizeError)}
            </p>
          )}
        </div>
      </Dialog>
    </section>
  );
}
