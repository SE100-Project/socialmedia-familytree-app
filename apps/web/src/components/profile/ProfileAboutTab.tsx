import {
  Cake,
  Flower2,
  GitBranch,
  Home,
  Info,
  Landmark,
  Mail,
  MapPin,
  Network,
  Pencil,
  Phone,
  User,
  Users,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { useT } from '../../lib/i18n';
import type { ProfileDetailView } from '../../lib/profile-detail-api';
import { Button } from '../ui';
import { ProfileAboutCard } from './ProfileAboutCard';
import {
  formatProfileDate,
  formatProfileGender,
  isMaskedInPreview,
  resolveFieldText,
  ScopeBadge,
  type ProfileScopes,
} from './profile-fields';

export interface ProfileAboutTabProps {
  detail: ProfileDetailView;
  scopes: ProfileScopes;
  isOwnProfile: boolean;
  viewAsOther: boolean;
  onEditPrivacy: () => void;
}

export function ProfileAboutTab({
  detail,
  scopes,
  isOwnProfile,
  viewAsOther,
  onEditPrivacy,
}: ProfileAboutTabProps) {
  const t = useT();
  const showEmptyPlaceholders = isOwnProfile && !viewAsOther;

  const phoneVal = resolveFieldText(
    detail.contact.phone,
    null,
    isMaskedInPreview(viewAsOther, isOwnProfile, scopes.phone),
  );
  const emailVal = resolveFieldText(
    detail.contact.email ?? detail.personalFields?.email,
    null,
    isMaskedInPreview(viewAsOther, isOwnProfile, scopes.email),
  );
  const addressVal = resolveFieldText(
    detail.contact.address,
    null,
    isMaskedInPreview(viewAsOther, isOwnProfile, scopes.address),
  );
  const birthDateRaw = resolveFieldText(
    detail.personalFields?.birthDate,
    detail.birthDate,
    isMaskedInPreview(viewAsOther, isOwnProfile, scopes.birthDate),
  );
  const birthDateVal = birthDateRaw ? formatProfileDate(birthDateRaw) : null;
  const hometownVal = resolveFieldText(
    detail.personalFields?.hometown,
    detail.hometown,
    isMaskedInPreview(viewAsOther, isOwnProfile, scopes.hometown),
  );

  const contactRows = [
    { key: 'phone', icon: Phone, label: t('Điện thoại'), value: phoneVal, scope: scopes.phone },
    { key: 'email', icon: Mail, label: t('Email'), value: emailVal, scope: scopes.email },
    { key: 'address', icon: MapPin, label: t('Địa chỉ'), value: addressVal, scope: scopes.address },
  ];
  const visibleContactRows = showEmptyPlaceholders
    ? contactRows
    : contactRows.filter((row) => Boolean(row.value));

  const isDeceased = detail.status === 'DECEASED';
  const deathDateFormatted = isDeceased ? formatProfileDate(detail.deathDate) : '';
  const deathDateVal = isDeceased
    ? deathDateFormatted
      ? detail.deathCalendar === 'LUNAR'
        ? t('{date}, âm lịch', { date: deathDateFormatted })
        : deathDateFormatted
      : t('Đã mất')
    : null;

  const coreRows = [
    {
      key: 'fullName',
      icon: User,
      label: t('Họ và tên'),
      value: detail.displayName,
      scope: 'CLAN' as const,
      alwaysShow: true,
    },
    {
      key: 'gender',
      icon: Users,
      label: t('Giới tính'),
      value: formatProfileGender(detail.gender, t),
      scope: 'CLAN' as const,
      alwaysShow: true,
    },
    {
      key: 'birthDate',
      icon: Cake,
      label: t('Ngày sinh'),
      value: birthDateVal,
      scope: scopes.birthDate,
      alwaysShow: false,
    },
    ...(isDeceased
      ? [
          {
            key: 'deathDate',
            icon: Flower2,
            label: t('Ngày mất'),
            value: deathDateVal,
            scope: 'CLAN' as const,
            alwaysShow: true,
          },
        ]
      : []),
    {
      key: 'hometown',
      icon: Home,
      label: t('Quê quán'),
      value: hometownVal,
      scope: scopes.hometown,
      alwaysShow: false,
    },
  ];
  const visibleCoreRows = coreRows.filter(
    (row) => row.alwaysShow || showEmptyPlaceholders || Boolean(row.value),
  );

  const positionLine = [
    detail.generation != null ? t('Đời {generation}', { generation: detail.generation }) : null,
    detail.branchName?.trim() || null,
  ]
    .filter(Boolean)
    .join(', ');

  const childrenCount = detail.relations.children.length;

  return (
    <div className="pf-cols">
      <div className="pf-col-left">
        <ProfileAboutCard
          detail={detail}
          scopes={scopes}
          isOwnProfile={isOwnProfile}
          viewAsOther={viewAsOther}
          onEdit={onEditPrivacy}
        />

        <section className="pf-card">
          <div className="pf-card-head">
            <h2 className="pf-card-title">{t('Vị trí trong họ')}</h2>
          </div>

          <div className="pf-info-list">
            {positionLine && (
              <div className="pf-info-row">
                <span className="pf-info-left">
                  <GitBranch size={20} className="pf-info-icon" aria-hidden="true" />
                  <span>{positionLine}</span>
                </span>
              </div>
            )}

            {detail.relations.parents.length > 0 && (
              <div className="pf-info-row">
                <span className="pf-info-left">
                  <Users size={20} className="pf-info-icon" aria-hidden="true" />
                  <span>
                    {t('Con của {names}', {
                      names: detail.relations.parents.map((p) => p.displayName).join(', '),
                    })}
                  </span>
                </span>
              </div>
            )}

            {childrenCount > 0 && (
              <div className="pf-info-row">
                <span className="pf-info-left">
                  <Landmark size={20} className="pf-info-icon" aria-hidden="true" />
                  <span>
                    {childrenCount === 1
                      ? t('Có 1 người con trên cây')
                      : t('Có {count} người con trên cây', { count: childrenCount })}
                  </span>
                </span>
              </div>
            )}
          </div>

          <div>
            <Link to="/tree" className="ui-btn ui-btn--secondary ui-btn--sm">
              <Network size={16} aria-hidden="true" />
              <span>{t('Xem trên cây')}</span>
            </Link>
          </div>
        </section>
      </div>

      <section className="pf-about-detail">
        {visibleContactRows.length > 0 && (
          <>
            <div className="pf-detail-group">
              <h2 className="pf-detail-heading">{t('Liên hệ')}</h2>
              {visibleContactRows.map((row) => {
                const Icon = row.icon;
                return (
                  <div key={row.key} className="pf-detail-row">
                    <div className="pf-detail-left">
                      <span className="pf-icon-well" aria-hidden="true">
                        <Icon size={20} />
                      </span>
                      <div>
                        <div className={`pf-detail-val${row.value ? '' : ' pf-muted'}`}>
                          {row.value ?? t('Chưa cập nhật')}
                        </div>
                        <div className="pf-detail-lbl">{row.label}</div>
                      </div>
                    </div>
                    <ScopeBadge scope={row.scope} t={t} showLabel />
                  </div>
                );
              })}
            </div>
            <hr className="pf-divider" />
          </>
        )}

        <div className="pf-detail-group">
          <h2 className="pf-detail-heading">{t('Thông tin gốc')}</h2>
          {visibleCoreRows.map((row) => {
            const Icon = row.icon;
            return (
              <div key={row.key} className="pf-detail-row">
                <div className="pf-detail-left">
                  <span className="pf-icon-well" aria-hidden="true">
                    <Icon size={20} />
                  </span>
                  <div>
                    <div className={`pf-detail-val${row.value ? '' : ' pf-muted'}`}>
                      {row.value ?? t('Chưa cập nhật')}
                    </div>
                    <div className="pf-detail-lbl">{row.label}</div>
                  </div>
                </div>
                <ScopeBadge scope={row.scope} t={t} showLabel />
              </div>
            );
          })}
        </div>

        <div className="pf-callout">
          <Info size={18} aria-hidden="true" />
          <span>{t('Họ tên, ngày sinh và quan hệ do Trưởng chi quản lý')}</span>
        </div>

        <div className="pf-about-actions">
          {showEmptyPlaceholders && (
            <Button type="button" variant="secondary" onClick={onEditPrivacy}>
              <Pencil size={16} aria-hidden="true" />
              <span>{t('Sửa liên hệ và quyền xem')}</span>
            </Button>
          )}
          <Link to="/update-requests" className="ui-btn ui-btn--ghost ui-btn--md">
            {t('Gửi đề nghị sửa')}
          </Link>
        </div>
      </section>
    </div>
  );
}
