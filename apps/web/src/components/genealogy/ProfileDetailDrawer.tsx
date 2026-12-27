import { useQuery } from '@tanstack/react-query';
import { Lock } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import type { CalendarType, Gender } from '../../lib/genealogy-api';
import { isClanHead, useMe } from '../../lib/me';
import {
  profileDetailApi,
  type ProfileRelationItem,
  type SensitiveFieldView,
  type VisibilityScope,
} from '../../lib/profile-detail-api';
import { Avatar, Button, Spinner } from '../ui';
import './profile-detail-drawer.css';

export interface ProfileDetailDrawerProps {
  profileId: string | null;
  onClose: () => void;
  onNavigateProfile: (profileId: string) => void;
}

function getInitials(name: string, isAnonymous: boolean): string {
  if (isAnonymous) return '?';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function formatGender(gender: Gender | null): string {
  if (gender === 'MALE') return 'Nam';
  if (gender === 'FEMALE') return 'Nữ';
  if (gender === 'OTHER') return 'Khác';
  return 'Chưa rõ';
}

function formatDate(iso: string | null): string {
  if (!iso) return 'Chưa cập nhật';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const day = String(d.getUTCDate()).padStart(2, '0');
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const year = d.getUTCFullYear();
  return `${day}/${month}/${year}`;
}

function formatCalendar(cal: CalendarType | null): string {
  if (cal === 'LUNAR') return 'Âm lịch';
  if (cal === 'SOLAR') return 'Dương lịch';
  return '';
}

function formatScope(scope: VisibilityScope | null): string {
  if (scope === 'CLAN') return 'Toàn họ';
  if (scope === 'BRANCH') return 'Trong chi';
  if (scope === 'PRIVATE') return 'Chỉ mình tôi';
  return '';
}

function renderSensitiveField(field: SensitiveFieldView) {
  if (field.state === 'VISIBLE' && field.value) {
    return (
      <span>
        {field.value}
        {field.scope && (
          <span className="profile-drawer-scope-tag">{formatScope(field.scope)}</span>
        )}
      </span>
    );
  }
  if (field.state === 'HIDDEN_BY_PRIVACY') {
    return (
      <div className="profile-drawer-privacy-box" role="note">
        <Lock size={14} aria-hidden="true" style={{ flexShrink: 0 }} />
        <span>{field.hiddenMessage ?? 'Đã ẩn theo cài đặt riêng tư'}</span>
      </div>
    );
  }
  return <span className="profile-drawer-muted">Chưa cập nhật</span>;
}

function RelationGroup({
  label,
  items,
  onNavigate,
}: {
  label: string;
  items: readonly ProfileRelationItem[];
  onNavigate: (id: string) => void;
}) {
  if (items.length === 0) return null;
  return (
    <div className="profile-drawer-rel-group">
      <span className="profile-drawer-rel-label">{label}</span>
      <div className="profile-drawer-rel-list">
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            className="profile-drawer-rel-btn"
            onClick={() => onNavigate(item.id)}
          >
            <span>
              <strong>{item.displayName}</strong>
              {item.generation !== null ? ` · Đời ${item.generation}` : ''}
            </span>
            <span className="profile-drawer-muted">
              {item.isAnonymous ? 'Khuyết danh' : item.status === 'DECEASED' ? 'Đã mất' : 'Xem →'}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function ProfileDetailDrawer({
  profileId,
  onClose,
  onNavigateProfile,
}: ProfileDetailDrawerProps) {
  const { user } = useMe();
  const viewerKey = `${user?.id ?? 'anon'}:${user?.clanId ?? 'none'}`;
  const panelRef = useRef<HTMLElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!profileId) return;
    if (!previousFocusRef.current && document.activeElement instanceof HTMLElement) {
      previousFocusRef.current = document.activeElement;
    }
    const rafId = window.requestAnimationFrame(() => {
      closeBtnRef.current?.focus();
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCloseRef.current();
        return;
      }
      if (e.key === 'Tab' && panelRef.current) {
        const focusables = Array.from(
          panelRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (!panelRef.current.contains(document.activeElement)) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
          return;
        }
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [profileId]);

  useEffect(() => {
    if (profileId) return;
    if (previousFocusRef.current) {
      previousFocusRef.current.focus();
      previousFocusRef.current = null;
    }
  }, [profileId]);

  const detailQuery = useQuery({
    queryKey: ['profile-detail', viewerKey, profileId],
    queryFn: () =>
      profileDetailApi.getProfileDetail(profileId!, {
        profileId: user?.profileId ?? null,
        isClanHead: isClanHead(user),
      }),
    enabled: Boolean(profileId),
  });

  if (!profileId) return null;

  const detail = detailQuery.data;
  const avatarClass = [
    'profile-drawer-avatar',
    detail?.status === 'DECEASED' ? 'is-deceased' : '',
    detail?.isAnonymous ? 'is-removed' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const hasAnyRelation =
    detail &&
    (detail.relations.parents.length > 0 ||
      detail.relations.spouses.length > 0 ||
      detail.relations.children.length > 0);

  return (
    <div
      className="profile-drawer-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside
        ref={panelRef}
        className="profile-drawer-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="profile-drawer-heading"
      >
        <header className="profile-drawer-header">
          <div className="profile-drawer-identity">
            <Avatar
              src={detail && !detail.isAnonymous ? (detail.portraitUrl ?? null) : null}
              name={detail?.displayName ?? 'Thành viên'}
              fallbackText={detail ? getInitials(detail.displayName, detail.isAnonymous) : '…'}
              size="lg"
              className={avatarClass}
              decorative
            />
            <div className="profile-drawer-title-wrap">
              <h2 id="profile-drawer-heading" className="profile-drawer-title">
                {detail ? detail.displayName : 'Đang tải hồ sơ…'}
              </h2>
              {detail && (
                <div className="profile-drawer-badges">
                  <span className="badge badge-brand">Đời {detail.generation ?? '?'}</span>
                  {detail.branchName && (
                    <span className="badge badge-accent">{detail.branchName}</span>
                  )}
                  {detail.isAnonymous ? (
                    <span className="badge">Khuyết danh</span>
                  ) : detail.status === 'DECEASED' ? (
                    <span className="badge">Đã mất</span>
                  ) : (
                    <span className="badge badge-success">Còn sống</span>
                  )}
                  {detail.isOwner && <span className="badge badge-info">Hồ sơ của bạn</span>}
                </div>
              )}
            </div>
          </div>

          <button
            ref={closeBtnRef}
            type="button"
            className="profile-drawer-close"
            aria-label="Đóng chi tiết hồ sơ"
            onClick={onClose}
          >
            ×
          </button>
        </header>

        <div className="profile-drawer-body">
          {detailQuery.isLoading ? (
            <div className="family-tree-empty">
              <Spinner />
              <p role="status">Đang tải chi tiết hồ sơ…</p>
            </div>
          ) : detailQuery.isError ? (
            <div className="family-tree-empty">
              <p role="alert">
                {(detailQuery.error as Error)?.message || 'Không thể tải thông tin hồ sơ.'}
              </p>
              <Button onClick={() => void detailQuery.refetch()}>Thử lại</Button>
            </div>
          ) : detail ? (
            <>
              <section className="profile-drawer-section">
                <h3 className="profile-drawer-section-title">Thông tin nhân thân</h3>
                {detail.isAnonymous ? (
                  <div className="profile-drawer-anonymous-box">
                    Hồ sơ này đã được xóa mềm. Tên và thông tin cá nhân được ẩn thành{' '}
                    <strong>Khuyết danh</strong> để giữ nguyên liên kết phả hệ.
                  </div>
                ) : (
                  <dl className="profile-drawer-dl">
                    <div className="profile-drawer-row">
                      <dt>Giới tính</dt>
                      <dd>{formatGender(detail.gender)}</dd>
                    </div>
                    <div className="profile-drawer-row">
                      <dt>Ngày sinh</dt>
                      <dd>
                        {detail.personalFields?.birthDate
                          ? detail.personalFields.birthDate.state === 'VISIBLE' &&
                            detail.personalFields.birthDate.value
                            ? formatDate(detail.personalFields.birthDate.value)
                            : renderSensitiveField(detail.personalFields.birthDate)
                          : formatDate(detail.birthDate)}
                      </dd>
                    </div>
                    {(detail.personalFields?.hometown || detail.hometown) && (
                      <div className="profile-drawer-row">
                        <dt>Quê quán</dt>
                        <dd>
                          {detail.personalFields?.hometown
                            ? renderSensitiveField(detail.personalFields.hometown)
                            : detail.hometown}
                        </dd>
                      </div>
                    )}
                    {detail.status === 'DECEASED' && (
                      <div className="profile-drawer-row">
                        <dt>Ngày mất</dt>
                        <dd>
                          {formatDate(detail.deathDate)}
                          {detail.deathCalendar === 'LUNAR'
                            ? ' (Lịch giỗ âm lịch — theo ngày mất ghi nhận)'
                            : detail.deathCalendar
                              ? ` (${formatCalendar(detail.deathCalendar)})`
                              : ''}
                        </dd>
                      </div>
                    )}
                    <div className="profile-drawer-row">
                      <dt>Tài khoản</dt>
                      <dd>
                        {detail.hasAccount ? 'Đã liên kết tài khoản' : 'Chưa liên kết tài khoản'}
                      </dd>
                    </div>
                    <div className="profile-drawer-row">
                      <dt>Tiểu sử</dt>
                      <dd>
                        {detail.personalFields?.bio
                          ? renderSensitiveField(detail.personalFields.bio)
                          : detail.bio || <span className="profile-drawer-muted">Chưa có</span>}
                      </dd>
                    </div>
                  </dl>
                )}
              </section>

              <section className="profile-drawer-section">
                <div className="row-wrap" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                  <h3 className="profile-drawer-section-title" style={{ marginBottom: 0 }}>
                    Thông tin liên hệ &amp; Riêng tư
                  </h3>
                  {detail.isOwner ? (
                    <Link
                      to="/profile"
                      className="ui-btn ui-btn--ghost ui-btn--sm"
                      onClick={onClose}
                    >
                      Trang cá nhân &amp; riêng tư
                    </Link>
                  ) : (
                    <Link
                      to={`/profile/${encodeURIComponent(detail.id)}`}
                      className="ui-btn ui-btn--ghost ui-btn--sm"
                      onClick={onClose}
                    >
                      Xem trang cá nhân
                    </Link>
                  )}
                </div>
                <dl className="profile-drawer-dl">
                  <div className="profile-drawer-row">
                    <dt>Số điện thoại</dt>
                    <dd>{renderSensitiveField(detail.contact.phone)}</dd>
                  </div>
                  {(detail.contact.email || detail.personalFields?.email) && (
                    <div className="profile-drawer-row">
                      <dt>Email</dt>
                      <dd>
                        {renderSensitiveField(
                          detail.contact.email ?? detail.personalFields!.email,
                        )}
                      </dd>
                    </div>
                  )}
                  <div className="profile-drawer-row">
                    <dt>Địa chỉ</dt>
                    <dd>{renderSensitiveField(detail.contact.address)}</dd>
                  </div>
                </dl>
              </section>

              <section className="profile-drawer-section">
                <h3 className="profile-drawer-section-title">Quan hệ trực hệ</h3>
                {hasAnyRelation ? (
                  <>
                    <RelationGroup
                      label="Cha / Mẹ"
                      items={detail.relations.parents}
                      onNavigate={onNavigateProfile}
                    />
                    <RelationGroup
                      label="Vợ / Chồng"
                      items={detail.relations.spouses}
                      onNavigate={onNavigateProfile}
                    />
                    <RelationGroup
                      label="Con"
                      items={detail.relations.children}
                      onNavigate={onNavigateProfile}
                    />
                  </>
                ) : (
                  <p className="profile-drawer-muted">Chưa ghi nhận quan hệ trực hệ.</p>
                )}
              </section>

              <section className="profile-drawer-section">
                <h3 className="profile-drawer-section-title">Sự kiện liên quan</h3>
                {detail.events.length > 0 ? (
                  detail.events.map((ev) => (
                    <div key={ev.id} className="profile-drawer-event-item">
                      <span>{ev.title}</span>
                      <span className="badge badge-accent">
                        {ev.dateLabel}
                        {ev.calendarType ? ` (${formatCalendar(ev.calendarType)})` : ''}
                      </span>
                    </div>
                  ))
                ) : (
                  <p className="profile-drawer-muted">Chưa có sự kiện liên quan.</p>
                )}
              </section>
            </>
          ) : null}
        </div>
      </aside>
    </div>
  );
}
