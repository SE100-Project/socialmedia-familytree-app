import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, Shield, UserPen } from 'lucide-react';
import { FormEvent, useEffect, useState } from 'react';
import { ApiError } from '../../lib/api';
import { useMe } from '../../lib/me';
import {
  profileDetailApi,
  type ProfilePrivacySettingsView,
  type UpdateMyPrivacyPayload,
  type VisibilityScope,
} from '../../lib/profile-detail-api';
import { Button, FormField, Input, Spinner, useToast } from '../ui';

const SCOPE_OPTIONS: ReadonlyArray<{ value: VisibilityScope; label: string }> = [
  { value: 'PRIVATE', label: 'Chỉ mình tôi' },
  { value: 'BRANCH', label: 'Trong chi' },
  { value: 'CLAN', label: 'Toàn họ' },
];

const PRIVACY_FIELDS: ReadonlyArray<{
  key: keyof UpdateMyPrivacyPayload;
  label: string;
  hint: string;
}> = [
  { key: 'phoneScope', label: 'Số điện thoại', hint: 'Kiểm soát ai thấy SĐT của bạn trên cây gia phả' },
  { key: 'addressScope', label: 'Địa chỉ hiện tại', hint: 'Kiểm soát ai thấy địa chỉ nơi ở của bạn' },
  { key: 'emailScope', label: 'Email liên hệ', hint: 'Phạm vi hiển thị email cá nhân trong hồ sơ' },
  { key: 'hometownScope', label: 'Quê quán', hint: 'Phạm vi hiển thị quê quán trên ngăn chi tiết' },
  { key: 'birthDateScope', label: 'Ngày sinh', hint: 'Phạm vi hiển thị ngày tháng năm sinh' },
  { key: 'bioScope', label: 'Tiểu sử', hint: 'Phạm vi hiển thị giới thiệu bản thân' },
  { key: 'avatarScope', label: 'Ảnh chân dung / đại diện', hint: 'Phạm vi hiển thị ảnh đại diện trên hồ sơ' },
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
  const { user, refreshMe } = useMe();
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
      toast.show('success', 'Đã cập nhật thông tin cá nhân trên hồ sơ phả hệ.');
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
      toast.show('success', 'Đã lưu cài đặt quyền riêng tư. Phạm vi xem có hiệu lực ngay.');
      void queryClient.invalidateQueries({ queryKey: ['profile-detail'] });
      void queryClient.invalidateQueries({ queryKey: ['profiles'] });
    },
    onError: (err) => {
      setPrivacyError(formatError(err));
    },
  });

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
    <div id="profile-privacy" className="stack-md">
      {/* Phần 1: Tự cập nhật hồ sơ phả hệ (UC-11) */}
      <section className="card stack-md" aria-labelledby="my-profile-edit-title">
        <div className="section-head">
          <span className="section-head-icon" aria-hidden="true">
            <UserPen size={18} />
          </span>
          <div style={{ flex: 1 }}>
            <h2 id="my-profile-edit-title" className="card-title">
              Hồ sơ thành viên trên cây gia phả
            </h2>
            <p className="section-head-desc">
              Bạn có thể tự cập nhật thông tin liên hệ và tiểu sử cá nhân. Các trường phả hệ (họ
              tên, chi, thế hệ, quan hệ) chỉ thay đổi qua đề nghị phê duyệt.
            </p>
          </div>
        </div>

        {detailQuery.isLoading ? (
          <Spinner />
        ) : detailQuery.isError ? (
          <div role="alert" className="alert alert-error stack-xs">
            <span>{formatError(detailQuery.error)}</span>
            <div>
              <Button size="sm" variant="secondary" onClick={() => void detailQuery.refetch()}>
                Thử tải lại
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={onSaveProfile} noValidate className="stack-md">
            <div className="grid-2">
              <FormField label="Số điện thoại liên hệ" htmlFor="my-profile-phone">
                <Input
                  id="my-profile-phone"
                  type="tel"
                  placeholder="Ví dụ: 0901234567"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                />
              </FormField>

              <FormField label="Email liên hệ" htmlFor="my-profile-email">
                <Input
                  id="my-profile-email"
                  type="email"
                  placeholder="name@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </FormField>

              <FormField label="Địa chỉ hiện tại" htmlFor="my-profile-address">
                <Input
                  id="my-profile-address"
                  maxLength={500}
                  placeholder="Số nhà, đường, quận/huyện, tỉnh/thành"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                />
              </FormField>

              <FormField label="Quê quán" htmlFor="my-profile-hometown">
                <Input
                  id="my-profile-hometown"
                  maxLength={300}
                  placeholder="Ví dụ: Đặng Giang, Hải Phòng"
                  value={hometown}
                  onChange={(e) => setHometown(e.target.value)}
                />
              </FormField>

              <FormField label="Ngày sinh" htmlFor="my-profile-birthdate">
                <Input
                  id="my-profile-birthdate"
                  type="date"
                  min="1900-01-01"
                  max={new Date().toISOString().slice(0, 10)}
                  value={birthDate}
                  onChange={(e) => setBirthDate(e.target.value)}
                />
              </FormField>
            </div>

            <FormField label="Tiểu sử cá nhân" htmlFor="my-profile-bio">
              <textarea
                id="my-profile-bio"
                className="ui-input"
                rows={3}
                maxLength={1000}
                placeholder="Giới thiệu ngắn về bản thân, công việc hoặc kỷ niệm với gia tộc..."
                value={bio}
                onChange={(e) => setBio(e.target.value)}
              />
            </FormField>

            {profileError && (
              <div role="alert" className="alert alert-error stack-xs">
                <span>{profileError}</span>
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

            <div className="form-actions form-actions--plain">
              <Button type="submit" isLoading={saveProfileMutation.isPending}>
                Lưu hồ sơ cá nhân
              </Button>
            </div>
          </form>
        )}
      </section>

      {/* Phần 2: Cài đặt riêng tư (UC-41) */}
      <section className="card stack-md" aria-labelledby="my-privacy-settings-title">
        <div className="section-head">
          <span className="section-head-icon" aria-hidden="true">
            <Lock size={18} />
          </span>
          <div style={{ flex: 1 }}>
            <h2 id="my-privacy-settings-title" className="card-title">
              Cài đặt quyền riêng tư hồ sơ
            </h2>
            <p className="section-head-desc">
              Chọn ai được xem Số điện thoại, Địa chỉ và các trường cá nhân của bạn trên cây gia
              phả. Thay đổi có hiệu lực ngay sau khi lưu.
            </p>
          </div>
          <span className="badge badge-brand">
            <Shield size={13} aria-hidden="true" />
            Bảo vệ dữ liệu
          </span>
        </div>

        {privacyQuery.isLoading ? (
          <Spinner />
        ) : privacyQuery.isError ? (
          <div role="alert" className="alert alert-error stack-xs">
            <span>{formatError(privacyQuery.error)}</span>
            <div>
              <Button size="sm" variant="secondary" onClick={() => void privacyQuery.refetch()}>
                Thử tải lại
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={onSavePrivacy} className="stack-md">
            <div className="privacy-settings-list">
              {PRIVACY_FIELDS.map((field) => {
                const currentVal = privacyForm[field.key] ?? 'BRANCH';
                return (
                  <div key={field.key} className="privacy-setting-row">
                    <div className="privacy-setting-info">
                      <label htmlFor={`privacy-${field.key}`} className="privacy-setting-label">
                        {field.label}
                      </label>
                      <span className="privacy-setting-hint">{field.hint}</span>
                    </div>
                    <select
                      id={`privacy-${field.key}`}
                      className="ui-input privacy-setting-select"
                      aria-label={`Phạm vi hiển thị ${field.label}`}
                      value={currentVal}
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
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                );
              })}
            </div>

            {privacyError && (
              <div role="alert" className="alert alert-error">
                {privacyError}
              </div>
            )}

            <div className="form-actions form-actions--plain">
              <Button type="submit" isLoading={savePrivacyMutation.isPending}>
                Lưu cài đặt riêng tư
              </Button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
