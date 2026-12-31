import { useQuery } from '@tanstack/react-query';
import {
  Baby,
  ChevronRight,
  Copy,
  EyeOff,
  Flower2,
  Heart,
  HeartCrack,
  Lock,
  MessageCircle,
  MoreHorizontal,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import type { CalendarType, Gender } from '../../lib/genealogy-api';
import { useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { isClanHead, isPureTechSupport, useMe } from '../../lib/me';
import { messagingApi } from '../../lib/messaging-api';
import {
  profileDetailApi,
  type ProfileRelationItem,
  type SensitiveFieldView,
  type VisibilityScope,
} from '../../lib/profile-detail-api';
import { TreeSymbol } from '../tree/TreeSymbols';
import {
  Avatar,
  Button,
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuSeparator,
  Spinner,
  useDropdownMenu,
  useToast,
} from '../ui';
import {
  extractRequestError,
  formatIsoDateDMY,
  formatRequestErrorDisplay,
} from './requests/request-model';
import './profile-detail-drawer.css';

export interface ProfileDetailDrawerProps {
  profileId: string | null;
  onClose: () => void;
  onNavigateProfile: (profileId: string) => void;
}

type RelationItemWithOptionalGender = ProfileRelationItem & { gender?: Gender | null };

function formatGender(gender: Gender | null, t: (s: string) => string): string | null {
  if (gender === 'MALE') return t('Nam');
  if (gender === 'FEMALE') return t('Nữ');
  if (gender === 'OTHER') return t('Khác');
  return null;
}

function formatCalendar(cal: CalendarType | null, t: (s: string) => string): string {
  if (cal === 'LUNAR') return t('Âm lịch');
  if (cal === 'SOLAR') return t('Dương lịch');
  return '';
}

function formatOwnerScope(scope: VisibilityScope | null, t: (s: string) => string): string | null {
  if (scope === 'BRANCH') return t('Trong chi');
  if (scope === 'PRIVATE') return t('Chỉ mình tôi');
  return null;
}

function renderSensitiveRowValue(
  field: SensitiveFieldView | undefined,
  isOwner: boolean,
  t: (text: string, params?: Record<string, string | number>) => string,
  formatValue?: (raw: string) => string,
): ReactNode | null {
  if (!field) return null;
  if (field.state === 'HIDDEN_BY_PRIVACY') {
    const title = field.hiddenMessage ? translateServerMessage(t, field.hiddenMessage) : undefined;
    return (
      <span className="pdr-private" title={title}>
        <Lock size={15} aria-hidden="true" className="pdr-private-icon" />
        <span>{t('Không công khai')}</span>
      </span>
    );
  }
  if (field.state === 'VISIBLE' && field.value) {
    const displayed = formatValue ? formatValue(field.value) : field.value;
    const scopeLabel = isOwner ? formatOwnerScope(field.scope, t) : null;
    return (
      <span className="pdr-value-wrap">
        <span>{displayed}</span>
        {scopeLabel && <span className="pdr-scope-pill">{scopeLabel}</span>}
      </span>
    );
  }
  return null;
}

function RelationRow({
  subtitle,
  item,
  onNavigate,
}: {
  subtitle: string;
  item: ProfileRelationItem;
  onNavigate: (id: string) => void;
}) {
  const t = useT();
  const displayName = item.isAnonymous ? t('Khuyết danh') : item.displayName;

  return (
    <button
      type="button"
      className="pdr-rel-btn"
      onClick={() => onNavigate(item.id)}
    >
      <Avatar
        name={displayName}
        fallbackText={item.isAnonymous ? '?' : undefined}
        size={36}
        tone="lam"
        className={
          item.isAnonymous
            ? 'pdr-avatar-removed'
            : item.status === 'DECEASED'
              ? 'pdr-avatar-deceased'
              : undefined
        }
        decorative
      />
      <span className="pdr-rel-copy">
        <span className="pdr-rel-name">{displayName}</span>
        <span className="pdr-rel-sub">
          {item.isDivorced && <TreeSymbol kind="divorced" size={20} />}
          {subtitle}
        </span>
      </span>
      <ChevronRight size={18} aria-hidden="true" className="pdr-rel-arrow" />
    </button>
  );
}

function DrawerMenuItem({
  icon,
  tone,
  onSelect,
  children,
}: {
  icon?: ReactNode;
  tone?: 'default' | 'danger';
  onSelect: () => void;
  children: ReactNode;
}) {
  const menu = useDropdownMenu();
  return (
    <DropdownMenuItem
      icon={icon}
      tone={tone}
      onSelect={() => {
        menu?.close();
        onSelect();
      }}
    >
      {children}
    </DropdownMenuItem>
  );
}

export function ProfileDetailDrawer({
  profileId,
  onClose,
  onNavigateProfile,
}: ProfileDetailDrawerProps) {
  const { user } = useMe();
  const t = useT();
  const toast = useToast();
  const navigate = useNavigate();
  const clanHead = isClanHead(user);
  const canUseChat = Boolean(user?.profileId) && !isPureTechSupport(user);
  const [openingChat, setOpeningChat] = useState(false);

  const viewerKey = `${user?.id ?? 'anon'}:${user?.clanId ?? 'none'}`;
  const panelRef = useRef<HTMLElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const previousProfileIdRef = useRef<string | null>(null);

  useFocusTrap({
    isOpen: Boolean(profileId),
    containerRef: panelRef,
    initialFocusRef: closeBtnRef,
    onEscape: onClose,
    lockScroll: true,
  });

  useEffect(() => {
    const prev = previousProfileIdRef.current;
    previousProfileIdRef.current = profileId;
    if (!profileId || !prev || prev === profileId) return;
    const rafId = window.requestAnimationFrame(() => {
      closeBtnRef.current?.focus();
    });
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [profileId]);

  const detailQuery = useQuery({
    queryKey: ['profile-detail', viewerKey, profileId],
    queryFn: () =>
      profileDetailApi.getProfileDetail(profileId!, {
        profileId: user?.profileId ?? null,
        isClanHead: clanHead,
      }),
    enabled: Boolean(profileId),
  });

  if (!profileId) return null;

  const detail = detailQuery.data;

  function goTo(to: string) {
    onClose();
    navigate(to);
  }

  async function copyProfileId(id: string) {
    try {
      await navigator.clipboard.writeText(id);
      toast.show('success', t('Đã sao chép mã hồ sơ.'));
    } catch {
      toast.show('info', t('Mã hồ sơ: {id}', { id }));
    }
  }

  const infoRows: Array<{ key: string; label: string; value: ReactNode }> = [];
  if (detail && !detail.isAnonymous) {
    const genderVal = formatGender(detail.gender, t);
    if (genderVal) {
      infoRows.push({ key: 'gender', label: t('Giới tính'), value: genderVal });
    }

    const birthVal = detail.personalFields?.birthDate
      ? renderSensitiveRowValue(detail.personalFields.birthDate, detail.isOwner, t, formatIsoDateDMY)
      : detail.birthDate
        ? formatIsoDateDMY(detail.birthDate)
        : null;
    if (birthVal) {
      infoRows.push({ key: 'birthDate', label: t('Ngày sinh'), value: birthVal });
    }

    const hometownVal = detail.personalFields?.hometown
      ? renderSensitiveRowValue(detail.personalFields.hometown, detail.isOwner, t)
      : detail.hometown
        ? detail.hometown
        : null;
    if (hometownVal) {
      infoRows.push({ key: 'hometown', label: t('Quê quán'), value: hometownVal });
    }

    if (detail.status === 'DECEASED' && detail.deathDate) {
      const calLabel = formatCalendar(detail.deathCalendar, t);
      const deathText = calLabel
        ? `${formatIsoDateDMY(detail.deathDate)} (${calLabel})`
        : formatIsoDateDMY(detail.deathDate);
      infoRows.push({ key: 'deathDate', label: t('Ngày mất'), value: deathText });
    }

    const bioVal = detail.personalFields?.bio
      ? renderSensitiveRowValue(detail.personalFields.bio, detail.isOwner, t)
      : detail.bio
        ? detail.bio
        : null;
    if (bioVal) {
      infoRows.push({ key: 'bio', label: t('Tiểu sử'), value: bioVal });
    }

    const phoneVal = renderSensitiveRowValue(detail.contact.phone, detail.isOwner, t);
    if (phoneVal) {
      infoRows.push({ key: 'phone', label: t('Điện thoại'), value: phoneVal });
    }

    const emailField = detail.contact.email ?? detail.personalFields?.email;
    const emailVal = renderSensitiveRowValue(emailField, detail.isOwner, t);
    if (emailVal) {
      infoRows.push({ key: 'email', label: t('Email'), value: emailVal });
    }

    const addressVal = renderSensitiveRowValue(detail.contact.address, detail.isOwner, t);
    if (addressVal) {
      infoRows.push({ key: 'address', label: t('Địa chỉ'), value: addressVal });
    }
  }

  const parents = (detail?.relations.parents ?? []) as RelationItemWithOptionalGender[];
  const spouses = detail?.relations.spouses ?? [];
  const children = detail?.relations.children ?? [];
  const hasAnyRelation = parents.length > 0 || spouses.length > 0 || children.length > 0;

  const metaParts = detail
    ? [
        detail.generation != null
          ? t('Đời {generation}', { generation: detail.generation })
          : null,
        detail.branchName,
      ].filter(Boolean)
    : [];

  const showProfileLink = Boolean(detail && !detail.isAnonymous && (detail.isOwner || detail.hasAccount));
  const canProposeHide = Boolean(
    detail && !detail.isAnonymous && !(clanHead && detail.id === user?.profileId),
  );

  const drawerNode = (
    <div
      className="pdr-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside
        ref={panelRef}
        className="pdr-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pdr-heading"
        tabIndex={-1}
      >
        <header className="pdr-top">
          <span className="pdr-top-label">{t('Hồ sơ')}</span>
          <button
            ref={closeBtnRef}
            type="button"
            className="pdr-close"
            aria-label={t('Đóng chi tiết hồ sơ')}
            onClick={onClose}
          >
            <X size={22} aria-hidden="true" />
          </button>
        </header>

        <div className="pdr-body">
          {detailQuery.isLoading ? (
            <div className="pdr-state">
              <h2 id="pdr-heading" className="visually-hidden">
                {t('Đang tải hồ sơ…')}
              </h2>
              <Spinner />
              <p role="status" className="pdr-muted">
                {t('Đang tải chi tiết hồ sơ…')}
              </p>
            </div>
          ) : detailQuery.isError ? (
            <div className="pdr-state">
              <h2 id="pdr-heading" className="visually-hidden">
                {t('Không tải được hồ sơ')}
              </h2>
              <p role="alert" className="pdr-muted">
                {formatRequestErrorDisplay(extractRequestError(detailQuery.error), t)}
              </p>
              <Button type="button" variant="primary" onClick={() => void detailQuery.refetch()}>
                {t('Thử lại')}
              </Button>
            </div>
          ) : detail ? (
            <>
              <div className="pdr-identity">
                <Avatar
                  src={!detail.isAnonymous ? (detail.portraitUrl ?? null) : null}
                  name={detail.isAnonymous ? t('Khuyết danh') : detail.displayName}
                  fallbackText={detail.isAnonymous ? '?' : undefined}
                  size={72}
                  tone={!detail.isAnonymous && detail.isOwner ? 'hoe' : 'lam'}
                  className={
                    detail.isAnonymous
                      ? 'pdr-avatar-removed'
                      : detail.status === 'DECEASED'
                        ? 'pdr-avatar-deceased'
                        : undefined
                  }
                  decorative
                />
                <div className="pdr-identity-copy">
                  <h2 id="pdr-heading" className="pdr-name">
                    {detail.isAnonymous ? t('Khuyết danh') : detail.displayName}
                  </h2>
                  {metaParts.length > 0 && <p className="pdr-meta">{metaParts.join(', ')}</p>}
                  <div className="pdr-badges">
                    {detail.isAnonymous ? (
                      <span className="badge badge-muted">{t('Khuyết danh')}</span>
                    ) : detail.status === 'DECEASED' ? (
                      <span className="badge badge-muted">{t('Đã mất')}</span>
                    ) : (
                      <span className="badge badge-success">{t('Còn sống')}</span>
                    )}
                    {detail.isOwner && (
                      <span className="badge badge-brand">{t('Hồ sơ của bạn')}</span>
                    )}
                  </div>
                </div>
              </div>

              {detail.isAnonymous ? (
                <p className="pdr-anonymous-note">{t('Thông tin người này đã được ẩn.')}</p>
              ) : infoRows.length > 0 ? (
                <section className="pdr-section" aria-label={t('Thông tin')}>
                  <dl className="pdr-dl">
                    {infoRows.map((row) => (
                      <div key={row.key} className="pdr-row">
                        <dt>{row.label}</dt>
                        <dd>{row.value}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
              ) : null}

              <section className="pdr-section" aria-label={t('Người thân')}>
                <h3 className="pdr-section-title">{t('Người thân')}</h3>
                {hasAnyRelation ? (
                  <div className="pdr-rel-list">
                    {parents.map((item) => {
                      const subtitle =
                        item.generation != null
                          ? item.gender === 'MALE'
                            ? t('Cha, đời {generation}', { generation: item.generation })
                            : item.gender === 'FEMALE'
                              ? t('Mẹ, đời {generation}', { generation: item.generation })
                              : t('Cha hoặc mẹ, đời {generation}', { generation: item.generation })
                          : item.gender === 'MALE'
                            ? t('Cha')
                            : item.gender === 'FEMALE'
                              ? t('Mẹ')
                              : t('Cha hoặc mẹ');
                      return (
                        <RelationRow
                          key={`parent-${item.id}`}
                          subtitle={subtitle}
                          item={item}
                          onNavigate={onNavigateProfile}
                        />
                      );
                    })}
                    {spouses.map((item) => (
                      <RelationRow
                        key={`spouse-${item.id}`}
                        subtitle={
                          item.generation != null
                            ? item.isDivorced
                              ? t('Đã ly hôn, đời {generation}', { generation: item.generation })
                              : t('Vợ hoặc chồng, đời {generation}', {
                                  generation: item.generation,
                                })
                            : item.isDivorced
                              ? t('Đã ly hôn')
                              : t('Vợ hoặc chồng')
                        }
                        item={item}
                        onNavigate={onNavigateProfile}
                      />
                    ))}
                    {children.map((item) => (
                      <RelationRow
                        key={`child-${item.id}`}
                        subtitle={
                          item.generation != null
                            ? t('Con, đời {generation}', { generation: item.generation })
                            : t('Người con')
                        }
                        item={item}
                        onNavigate={onNavigateProfile}
                      />
                    ))}
                  </div>
                ) : (
                  <p className="pdr-muted">{t('Chưa có người thân trên cây')}</p>
                )}
              </section>

              {detail.events.length > 0 && (
                <section className="pdr-section" aria-label={t('Sự kiện')}>
                  <h3 className="pdr-section-title">{t('Sự kiện')}</h3>
                  <div className="pdr-event-list">
                    {detail.events.map((ev) => (
                      <div key={ev.id} className="pdr-event-item">
                        <span className="pdr-event-title">{ev.title}</span>
                        <span className="badge badge-warning">
                          {ev.dateLabel}
                          {ev.calendarType ? ` (${formatCalendar(ev.calendarType, t)})` : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </>
          ) : null}
        </div>

        {detail && !detail.isAnonymous && (
          <footer className={showProfileLink ? 'pdr-footer pdr-footer--split' : 'pdr-footer'}>
            {showProfileLink && (
              <Button
                type="button"
                variant="primary"
                size="lg"
                className="pdr-footer-primary"
                onClick={() =>
                  goTo(
                    detail.isOwner ? '/profile' : `/profile/${encodeURIComponent(detail.id)}`,
                  )
                }
              >
                {detail.isOwner ? t('Trang cá nhân của tôi') : t('Mở trang cá nhân')}
              </Button>
            )}

            <Button
              type="button"
              variant="secondary"
              size="lg"
              className={showProfileLink ? 'pdr-footer-secondary' : 'pdr-footer-primary'}
              onClick={() =>
                goTo(`/update-requests/new?type=edit&subject=${encodeURIComponent(detail.id)}`)
              }
            >
              {t('Đề nghị sửa')}
            </Button>

            <DropdownMenu
              align="end"
              label={t('Thao tác khác')}
              panelClassName="pdr-menu-up"
              trigger={(props) => (
                <button
                  {...props}
                  type="button"
                  className="pdr-more-btn"
                  aria-label={t('Thao tác khác')}
                >
                  <MoreHorizontal size={20} aria-hidden="true" />
                </button>
              )}
            >
              <DrawerMenuItem
                icon={<Baby size={16} />}
                onSelect={() =>
                  goTo(`/update-requests/new?type=child&subject=${encodeURIComponent(detail.id)}`)
                }
              >
                {t('Thêm con')}
              </DrawerMenuItem>
              <DrawerMenuItem
                icon={<Heart size={16} />}
                onSelect={() =>
                  goTo(`/update-requests/new?type=spouse&subject=${encodeURIComponent(detail.id)}`)
                }
              >
                {t('Thêm vợ hoặc chồng')}
              </DrawerMenuItem>
              {spouses.some((s) => !s.isAnonymous) && (
                <DrawerMenuItem
                  icon={<HeartCrack size={16} />}
                  onSelect={() =>
                    goTo(
                      `/update-requests/new?type=marriage&subject=${encodeURIComponent(detail.id)}`,
                    )
                  }
                >
                  {t('Cập nhật hôn nhân')}
                </DrawerMenuItem>
              )}
              {canUseChat && !detail.isOwner && detail.hasAccount && detail.status !== 'REMOVED' && (
                <DrawerMenuItem
                  icon={<MessageCircle size={16} />}
                  onSelect={() => {
                    if (openingChat) return;
                    setOpeningChat(true);
                    void messagingApi
                      .openDirectConversation({ targetProfileId: detail.id })
                      .then((conv) => {
                        onClose();
                        navigate(`/messages/${conv.id}`);
                      })
                      .catch((err) => {
                        toast.show('error', (err as Error).message || t('Không mở được cuộc trò chuyện'));
                      })
                      .finally(() => setOpeningChat(false));
                  }}
                >
                  {t('Nhắn tin')}
                </DrawerMenuItem>
              )}
              {detail.status === 'ALIVE' && (
                <DrawerMenuItem
                  icon={<Flower2 size={16} />}
                  onSelect={() =>
                    goTo(
                      `/update-requests/new?type=death&subject=${encodeURIComponent(detail.id)}`,
                    )
                  }
                >
                  {t('Ghi nhận đã mất')}
                </DrawerMenuItem>
              )}
              {canProposeHide && (
                <DrawerMenuItem
                  icon={<EyeOff size={16} />}
                  tone="danger"
                  onSelect={() =>
                    goTo(`/update-requests/new?type=hide&subject=${encodeURIComponent(detail.id)}`)
                  }
                >
                  {t('Đề nghị ẩn hồ sơ')}
                </DrawerMenuItem>
              )}
              <DropdownMenuSeparator />
              <DrawerMenuItem
                icon={<Copy size={16} />}
                onSelect={() => void copyProfileId(detail.id)}
              >
                {t('Sao chép mã hồ sơ')}
              </DrawerMenuItem>
            </DropdownMenu>
          </footer>
        )}
      </aside>
    </div>
  );

  if (typeof document === 'undefined') return drawerNode;
  return createPortal(drawerNode, document.body);
}
