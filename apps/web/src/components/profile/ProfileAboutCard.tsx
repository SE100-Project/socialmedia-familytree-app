import { Cake, Home, MapPin, Phone } from 'lucide-react';
import { useT } from '../../lib/i18n';
import type { ProfileDetailView } from '../../lib/profile-detail-api';
import {
  formatProfileDate,
  isMaskedInPreview,
  resolveFieldText,
  ScopeBadge,
  type ProfileScopes,
} from './profile-fields';

export interface ProfileAboutCardProps {
  detail: ProfileDetailView;
  scopes: ProfileScopes;
  isOwnProfile: boolean;
  viewAsOther: boolean;
  onEdit?: () => void;
}

export function ProfileAboutCard({
  detail,
  scopes,
  isOwnProfile,
  viewAsOther,
  onEdit,
}: ProfileAboutCardProps) {
  const t = useT();
  const showEmptyPlaceholders = isOwnProfile && !viewAsOther;

  const bioVal = resolveFieldText(
    detail.personalFields?.bio,
    detail.bio,
    isMaskedInPreview(viewAsOther, isOwnProfile, scopes.bio),
  );
  const addressVal = resolveFieldText(
    detail.contact.address,
    null,
    isMaskedInPreview(viewAsOther, isOwnProfile, scopes.address),
  );
  const hometownVal = resolveFieldText(
    detail.personalFields?.hometown,
    detail.hometown,
    isMaskedInPreview(viewAsOther, isOwnProfile, scopes.hometown),
  );
  const birthDateRaw = resolveFieldText(
    detail.personalFields?.birthDate,
    detail.birthDate,
    isMaskedInPreview(viewAsOther, isOwnProfile, scopes.birthDate),
  );
  const birthDateVal = birthDateRaw ? formatProfileDate(birthDateRaw) : null;
  const phoneVal = resolveFieldText(
    detail.contact.phone,
    null,
    isMaskedInPreview(viewAsOther, isOwnProfile, scopes.phone),
  );

  const rows = [
    {
      key: 'address',
      icon: MapPin,
      value: addressVal ? t('Sống ở {place}', { place: addressVal }) : null,
      emptyText: t('Chưa có địa chỉ'),
      scope: scopes.address,
    },
    {
      key: 'hometown',
      icon: Home,
      value: hometownVal ? t('Quê {place}', { place: hometownVal }) : null,
      emptyText: t('Chưa có quê quán'),
      scope: scopes.hometown,
    },
    {
      key: 'birthDate',
      icon: Cake,
      value: birthDateVal ? t('Sinh {date}', { date: birthDateVal }) : null,
      emptyText: t('Chưa có ngày sinh'),
      scope: scopes.birthDate,
    },
    {
      key: 'phone',
      icon: Phone,
      value: phoneVal,
      emptyText: t('Chưa có số điện thoại'),
      scope: scopes.phone,
    },
  ];

  const visibleRows = showEmptyPlaceholders ? rows : rows.filter((row) => Boolean(row.value));
  const showBio = showEmptyPlaceholders || Boolean(bioVal);
  const nothingToShow = !showBio && visibleRows.length === 0;

  return (
    <section className="pf-card">
      <div className="pf-card-head">
        <h2 className="pf-card-title">{t('Giới thiệu')}</h2>
        {showEmptyPlaceholders && onEdit && (
          <button type="button" className="pf-card-link-btn" onClick={onEdit}>
            {t('Sửa')}
          </button>
        )}
      </div>

      {nothingToShow ? (
        <p className="pf-bio pf-muted">{t('Chưa có thông tin.')}</p>
      ) : (
        <>
          {showBio && (
            <p className={`pf-bio${bioVal ? '' : ' pf-muted'}`}>
              {bioVal ?? t('Chưa có lời giới thiệu')}
            </p>
          )}

          {showBio && visibleRows.length > 0 && <hr className="pf-divider" />}

          {visibleRows.length > 0 && (
            <div className="pf-info-list">
              {visibleRows.map((row) => {
                const Icon = row.icon;
                return (
                  <div key={row.key} className="pf-info-row">
                    <span className="pf-info-left">
                      <Icon size={20} className="pf-info-icon" aria-hidden="true" />
                      <span className={row.value ? undefined : 'pf-muted'}>
                        {row.value ?? row.emptyText}
                      </span>
                    </span>
                    <ScopeBadge scope={row.scope} t={t} />
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </section>
  );
}
