import { Camera, Eye, MessageCircle, Network, Pencil, Plus } from 'lucide-react';
import { useState, type RefObject } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useT } from '../../lib/i18n';
import { isPureTechSupport, useMe } from '../../lib/me';
import { messagingApi } from '../../lib/messaging-api';
import type { ProfileDetailView } from '../../lib/profile-detail-api';
import { getInitials } from '../../lib/text';
import { Avatar, Button, Tabs, useToast } from '../ui';
import { formatProfileDate, MarriageRingsIcon, type ProfileTabKey } from './profile-fields';

export interface ProfileHeaderProps {
  detail: ProfileDetailView;
  avatarSrc: string | null;
  totalMembers?: number;
  isOwnProfile: boolean;
  viewAsOther: boolean;
  showSocialTabs: boolean;
  activeTab: ProfileTabKey;
  eyeButtonRef?: RefObject<HTMLButtonElement | null>;
  onSelectTab: (tab: ProfileTabKey) => void;
  onOpenComposer: () => void;
  onOpenPrivacy: () => void;
  onEnterViewAs: () => void;
}

export function ProfileHeader({
  detail,
  avatarSrc,
  totalMembers,
  isOwnProfile,
  viewAsOther,
  showSocialTabs,
  activeTab,
  eyeButtonRef,
  onSelectTab,
  onOpenComposer,
  onOpenPrivacy,
  onEnterViewAs,
}: ProfileHeaderProps) {
  const t = useT();
  const navigate = useNavigate();
  const { user } = useMe();
  const { show } = useToast();
  const [openingChat, setOpeningChat] = useState(false);

  const canUseChat = Boolean(user?.profileId) && !isPureTechSupport(user);
  const canMessage =
    canUseChat && !isOwnProfile && detail.hasAccount && detail.status !== 'REMOVED' && !detail.isAnonymous;

  async function handleStartDirectChat() {
    setOpeningChat(true);
    try {
      const conv = await messagingApi.openDirectConversation({ targetProfileId: detail.id });
      navigate(`/messages/${conv.id}`);
    } catch (err) {
      show('error', (err as Error).message || t('Không mở được cuộc trò chuyện'));
    } finally {
      setOpeningChat(false);
    }
  }

  const showOwnerControls = isOwnProfile && !viewAsOther;
  const avatarText = detail.isAnonymous ? '?' : getInitials(detail.displayName);
  const avatarTone = isOwnProfile ? 'hoe' : 'lam';
  const primarySpouse = detail.relations.spouses.find((s) => !s.isDivorced) ?? null;

  const leftSub = [
    detail.generation != null ? t('Đời {generation}', { generation: detail.generation }) : null,
    detail.branchName?.trim() || null,
  ]
    .filter(Boolean)
    .join(', ');
  const formattedDeathDate =
    detail.status === 'DECEASED' ? formatProfileDate(detail.deathDate) : '';
  const rightSub =
    detail.status === 'DECEASED'
      ? formattedDeathDate
        ? t('Mất {date}', { date: formattedDeathDate })
        : t('Đã mất')
      : totalMembers && totalMembers > 0
        ? t('{count} người trong họ', { count: totalMembers })
        : null;
  const subtitle =
    leftSub && rightSub ? `${leftSub}. ${rightSub}` : leftSub || rightSub || '';

  const tabs = showSocialTabs
    ? [
        { id: 'posts' as ProfileTabKey, label: t('Bài viết') },
        { id: 'about' as ProfileTabKey, label: t('Giới thiệu') },
        { id: 'relatives' as ProfileTabKey, label: t('Người thân') },
        { id: 'photos' as ProfileTabKey, label: t('Ảnh') },
      ]
    : [
        { id: 'about' as ProfileTabKey, label: t('Giới thiệu') },
        { id: 'relatives' as ProfileTabKey, label: t('Người thân') },
      ];

  return (
    <header className="pf-head">
      <div className="pf-wrap">
        <div className="pf-cover">
          <svg
            className="pf-cover-svg"
            viewBox="0 0 1096 260"
            preserveAspectRatio="xMaxYMax slice"
            fill="none"
            aria-hidden="true"
          >
            <circle cx="940" cy="230" r="240" stroke="var(--bg-chrome-raised)" strokeWidth="14" />
            <circle cx="940" cy="230" r="180" stroke="var(--brand-fill)" strokeWidth="14" />
            <circle cx="940" cy="230" r="120" stroke="var(--brand-mid)" strokeWidth="14" />
            <circle cx="940" cy="230" r="32" fill="var(--gold)" />
          </svg>
        </div>

        <div className="pf-identity">
          <div className="pf-identity-left">
            <div className="pf-avatar-wrap">
              <span className="pf-avatar-desktop">
                <Avatar
                  src={avatarSrc}
                  name={detail.displayName}
                  fallbackText={avatarText}
                  size={104}
                  tone={avatarTone}
                  decorative
                />
              </span>
              <span className="pf-avatar-mobile">
                <Avatar
                  src={avatarSrc}
                  name={detail.displayName}
                  fallbackText={avatarText}
                  size={72}
                  tone={avatarTone}
                  decorative
                />
              </span>
              {showOwnerControls && (
                <button
                  type="button"
                  className="pf-avatar-cam"
                  aria-label={t('Đổi ảnh đại diện')}
                  title={t('Đổi ảnh đại diện')}
                  onClick={() => navigate('/account')}
                >
                  <Camera size={16} aria-hidden="true" />
                </button>
              )}
            </div>

            <div className="pf-identity-copy">
              <h1 className="pf-name">{detail.displayName}</h1>
              {subtitle && <p className="pf-sub">{subtitle}</p>}
              {primarySpouse && (
                <div className="pf-spouse">
                  <MarriageRingsIcon size={20} />
                  <span>{t('Kết hôn với {name}', { name: primarySpouse.displayName })}</span>
                </div>
              )}
            </div>
          </div>

          <div className="pf-head-actions">
            {showOwnerControls ? (
              <>
                <Button type="button" size="lg" variant="primary" onClick={onOpenComposer}>
                  <Plus size={18} aria-hidden="true" />
                  <span>{t('Đăng bài')}</span>
                </Button>
                <Button type="button" size="lg" variant="secondary" onClick={onOpenPrivacy}>
                  <Pencil size={18} aria-hidden="true" />
                  <span>{t('Sửa trang')}</span>
                </Button>
                <button
                  ref={eyeButtonRef}
                  type="button"
                  className="pf-eye-btn"
                  aria-label={t('Xem trang như người trong họ')}
                  title={t('Xem trang như người trong họ')}
                  onClick={onEnterViewAs}
                >
                  <Eye size={20} aria-hidden="true" />
                </button>
              </>
            ) : !isOwnProfile ? (
              <>
                {canMessage && (
                  <Button
                    type="button"
                    size="lg"
                    variant="secondary"
                    disabled={openingChat}
                    onClick={() => void handleStartDirectChat()}
                  >
                    <MessageCircle size={18} aria-hidden="true" />
                    <span>{t('Nhắn tin')}</span>
                  </Button>
                )}
                <Link to="/tree" className="ui-btn ui-btn--primary ui-btn--lg">
                  <Network size={18} aria-hidden="true" />
                  <span>{t('Xem trên cây')}</span>
                </Link>
              </>
            ) : null}
          </div>
        </div>

        <hr className="pf-head-divider" />

        <div className="pf-tabs">
          <Tabs<ProfileTabKey>
            idPrefix="profile"
            label={t('Các mục trang cá nhân')}
            tabs={tabs}
            value={activeTab}
            onChange={onSelectTab}
          />
        </div>
      </div>
    </header>
  );
}
