import { useQuery } from '@tanstack/react-query';
import {
  Cake,
  Camera,
  Eye,
  GitBranch,
  Globe,
  Home,
  Info,
  Landmark,
  Lock,
  Mail,
  MapPin,
  Network,
  Pencil,
  Phone,
  Plus,
  User,
  Users,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { PostContentRenderer } from '../components/feed/PostContentRenderer';
import { ProfileDetailDrawer } from '../components/genealogy/ProfileDetailDrawer';
import { ProfilePrivacyDrawer } from '../components/genealogy/ProfilePrivacyDrawer';
import { Avatar, Button, Modal, Spinner, useToast } from '../components/ui';
import { feedApi } from '../lib/feed-api';
import { genealogyApi, type Gender } from '../lib/genealogy-api';
import { useMe } from '../lib/me';
import {
  profileDetailApi,
  type SensitiveFieldView,
  type VisibilityScope,
} from '../lib/profile-detail-api';
import { getInitials } from '../lib/text';
import { formatRelativeTime } from '../lib/feed-format';
import '../styles/profile-page.css';

type ProfileTab = 'about' | 'posts' | 'relatives';

function MarriageRingsIcon({ size = 20 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      <circle cx="12" cy="12" r="11" fill="#EBB125" />
      <circle cx="9.2" cy="12" r="4.1" stroke="#14244B" strokeWidth="2.5" />
      <circle cx="14.8" cy="12" r="4.1" stroke="#14244B" strokeWidth="2.5" />
    </svg>
  );
}

function formatDate(iso: string | null | undefined): string {
  if (!iso) return 'Chưa cập nhật';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const day = String(d.getUTCDate()).padStart(2, '0');
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const year = d.getUTCFullYear();
  return `${day}/${month}/${year}`;
}

function formatGender(gender: Gender | null): string {
  if (gender === 'MALE') return 'Nam';
  if (gender === 'FEMALE') return 'Nữ';
  if (gender === 'OTHER') return 'Khác';
  return 'Chưa rõ';
}

function ScopeIndicator({
  scope,
  showLabel = false,
}: {
  scope: VisibilityScope | null | undefined;
  showLabel?: boolean;
}) {
  if (!scope) return null;
  const Icon = scope === 'PRIVATE' ? Lock : scope === 'BRANCH' ? Users : Globe;
  const label =
    scope === 'PRIVATE' ? 'Chỉ mình tôi' : scope === 'BRANCH' ? 'Trong chi' : 'Cả họ';
  return (
    <span className="ml-privacy-tag" title={label}>
      <Icon size={14} aria-hidden="true" />
      {showLabel && <span>{label}</span>}
    </span>
  );
}

function renderValueOrMasked(
  field: SensitiveFieldView | undefined,
  fallbackValue: string | null | undefined,
  forcePreviewHidden = false,
  formatFn?: (val: string) => string,
) {
  if (forcePreviewHidden) {
    return (
      <span className="ml-masked-text">
        <Lock size={14} aria-hidden="true" />
        <span>Đã ẩn theo cài đặt riêng tư</span>
      </span>
    );
  }
  if (field) {
    if (field.state === 'HIDDEN_BY_PRIVACY') {
      return (
        <span className="ml-masked-text">
          <Lock size={14} aria-hidden="true" />
          <span>{field.hiddenMessage ?? 'Đã ẩn theo cài đặt riêng tư'}</span>
        </span>
      );
    }
    if (field.state === 'VISIBLE' && field.value) {
      return <span>{formatFn ? formatFn(field.value) : field.value}</span>;
    }
    return <span style={{ color: 'var(--text-secondary)' }}>Chưa cập nhật</span>;
  }
  if (fallbackValue?.trim()) {
    return <span>{formatFn ? formatFn(fallbackValue.trim()) : fallbackValue.trim()}</span>;
  }
  return <span style={{ color: 'var(--text-secondary)' }}>Chưa cập nhật</span>;
}

/**
 * Trang cá nhân thành viên theo thiết kế Men Lam 2026 (C14 · Bài viết, C46 · Giới thiệu)
 * kết hợp ngăn kéo C15 (Sửa liên hệ và quyền riêng tư — F2-05) và C07 (Ngăn kéo hồ sơ người thân).
 */
export function ProfilePage() {
  const { profileId: paramProfileId } = useParams<{ profileId?: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useMe();
  const toast = useToast();
  const navigate = useNavigate();

  const targetProfileId = paramProfileId ?? user?.profileId ?? null;
  const isOwnProfile = Boolean(user?.profileId && targetProfileId === user.profileId);

  const [activeTab, setActiveTab] = useState<ProfileTab>('posts');
  const [privacyDrawerOpen, setPrivacyDrawerOpen] = useState(false);

  useEffect(() => {
    if (isOwnProfile && searchParams.get('privacy') === '1') {
      setPrivacyDrawerOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete('privacy');
      setSearchParams(next, { replace: true });
    }
  }, [isOwnProfile, searchParams, setSearchParams]);
  const [drawerRelativeId, setDrawerRelativeId] = useState<string | null>(null);
  const [viewAsOther, setViewAsOther] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<{ url: string; caption?: string | null } | null>(
    null,
  );

  const detailQuery = useQuery({
    queryKey: ['profile-detail', 'page', targetProfileId],
    queryFn: () =>
      profileDetailApi.getProfileDetail(targetProfileId!, {
        profileId: user?.profileId ?? null,
      }),
    enabled: Boolean(targetProfileId),
  });

  const privacyQuery = useQuery({
    queryKey: ['my-profile-privacy', targetProfileId],
    queryFn: () => profileDetailApi.getMyPrivacySettings(),
    enabled: isOwnProfile && Boolean(targetProfileId),
  });

  const allProfilesQuery = useQuery({
    queryKey: ['profiles', 'all'],
    queryFn: () => genealogyApi.listProfiles({ limit: 100 }),
  });

  const detail = detailQuery.data;
  const privacy = privacyQuery.data;
  const showPostsTab = Boolean(detail?.hasAccount && !detail?.isAnonymous);
  const effectiveTab: ProfileTab = !showPostsTab && activeTab === 'posts' ? 'about' : activeTab;

  const postsQuery = useQuery({
    queryKey: ['feed', 'profile-posts', targetProfileId],
    queryFn: () => feedApi.listPosts({ scope: 'ALL', limit: 30 }),
    enabled: effectiveTab === 'posts' && showPostsTab,
  });

  const memberPosts = useMemo(() => {
    const items = postsQuery.data?.items ?? [];
    if (!detail) return [];
    return items.filter((p) => {
      if (p.author?.profileId) return p.author.profileId === detail.id;
      return !detail.isAnonymous && p.authorName === detail.displayName;
    });
  }, [postsQuery.data?.items, detail]);

  if (!targetProfileId) {
    return (
      <div className="card">
        <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
          Tài khoản chưa liên kết hồ sơ thành viên trong dòng họ.
        </p>
      </div>
    );
  }

  if (detailQuery.isLoading) {
    return <Spinner fullPage />;
  }

  if (detailQuery.isError || !detail) {
    return (
      <div role="alert" className="alert alert-error stack-sm">
        <span>
          {(detailQuery.error as Error)?.message ?? 'Không thể tải thông tin trang cá nhân.'}
        </span>
        <div>
          <Button size="sm" variant="secondary" onClick={() => void detailQuery.refetch()}>
            Thử tải lại
          </Button>
        </div>
      </div>
    );
  }

  const totalMembers = allProfilesQuery.data?.items.length;
  const primarySpouse = detail.relations.spouses[0] ?? null;

  const resolveDisplayScope = (
    ownScope: VisibilityScope | undefined,
    field: SensitiveFieldView | undefined,
  ): VisibilityScope | null => {
    if (isOwnProfile) return ownScope ?? field?.scope ?? null;
    return field?.state === 'VISIBLE' ? field.scope : null;
  };

  const phoneScope = resolveDisplayScope(privacy?.phoneScope, detail.contact.phone);
  const emailScope = resolveDisplayScope(
    privacy?.emailScope,
    detail.contact.email ?? detail.personalFields?.email,
  );
  const addressScope = resolveDisplayScope(privacy?.addressScope, detail.contact.address);
  const hometownScope = resolveDisplayScope(
    privacy?.hometownScope,
    detail.personalFields?.hometown,
  );
  const birthDateScope = resolveDisplayScope(
    privacy?.birthDateScope,
    detail.personalFields?.birthDate,
  );
  const bioScope = resolveDisplayScope(privacy?.bioScope, detail.personalFields?.bio);
  const avatarScope = resolveDisplayScope(
    privacy?.avatarScope,
    detail.personalFields?.portraitMediaId,
  );

  const shouldMaskInPreview = (scope: VisibilityScope | null) =>
    viewAsOther && isOwnProfile && scope !== null && scope !== 'CLAN';

  const rawAvatarSrc = detail.portraitUrl ?? (isOwnProfile ? (user?.avatarUrl ?? null) : null);
  const avatarSrc = shouldMaskInPreview(avatarScope) ? null : rawAvatarSrc;
  const avatarText = detail.isAnonymous ? '?' : getInitials(detail.displayName);

  const relativeCards = [
    ...detail.relations.parents.map((r) => ({ ...r, roleLabel: 'Cha / Mẹ' })),
    ...detail.relations.spouses.map((r) => ({ ...r, roleLabel: 'Vợ / Chồng' })),
    ...detail.relations.children.map((r) => ({ ...r, roleLabel: 'Con' })),
  ];

  const renderIntroSidebarCard = () => (
    <section className="ml-card">
      <div className="ml-card-head">
        <h2 className="ml-card-title">Giới thiệu</h2>
        {isOwnProfile && (
          <Button size="sm" variant="ghost" onClick={() => setPrivacyDrawerOpen(true)}>
            Sửa
          </Button>
        )}
      </div>

      <p className="ml-bio-text">
        {renderValueOrMasked(detail.personalFields?.bio, detail.bio, shouldMaskInPreview(bioScope))}
      </p>

      <div className="ml-info-list">
        <div className="ml-info-row">
          <span className="ml-info-row-left">
            <MapPin size={16} className="ml-info-icon" aria-hidden="true" />
            <span>
              {renderValueOrMasked(
                detail.contact.address,
                null,
                shouldMaskInPreview(addressScope),
                (v) => `Sống ở ${v}`,
              )}
            </span>
          </span>
          <ScopeIndicator scope={addressScope} />
        </div>

        <div className="ml-info-row">
          <span className="ml-info-row-left">
            <Home size={16} className="ml-info-icon" aria-hidden="true" />
            <span>
              {renderValueOrMasked(
                detail.personalFields?.hometown,
                detail.hometown,
                shouldMaskInPreview(hometownScope),
                (v) => `Quê ${v}`,
              )}
            </span>
          </span>
          <ScopeIndicator scope={hometownScope} />
        </div>

        <div className="ml-info-row">
          <span className="ml-info-row-left">
            <Cake size={16} className="ml-info-icon" aria-hidden="true" />
            <span>
              {renderValueOrMasked(
                detail.personalFields?.birthDate,
                detail.birthDate,
                shouldMaskInPreview(birthDateScope),
                (v) => `Sinh ${formatDate(v)}`,
              )}
            </span>
          </span>
          <ScopeIndicator scope={birthDateScope} />
        </div>

        <div className="ml-info-row">
          <span className="ml-info-row-left">
            <Phone size={16} className="ml-info-icon" aria-hidden="true" />
            <span>
              {renderValueOrMasked(detail.contact.phone, null, shouldMaskInPreview(phoneScope))}
            </span>
          </span>
          <ScopeIndicator scope={phoneScope} />
        </div>
      </div>
    </section>
  );

  return (
    <div className="ml-profile-page">
      {/* Header Band (C14 / C46) */}
      <section className="ml-profile-header-card">
        <div className="ml-cover-wrap">
          <div className="ml-cover-pattern" />
          {isOwnProfile && (
            <button
              type="button"
              className="ml-cover-btn"
              onClick={() => navigate('/account')}
            >
              <Camera size={15} aria-hidden="true" />
              <span>Đổi ảnh đại diện</span>
            </button>
          )}
        </div>

        <div className="ml-identity-row">
          <div className="ml-identity-left">
            <div className="ml-avatar-hero-wrap">
              <div className={`ml-avatar-hero${isOwnProfile ? '' : ' is-relative'}`}>
                {avatarSrc ? <img src={avatarSrc} alt={detail.displayName} /> : avatarText}
              </div>
              {isOwnProfile && (
                <button
                  type="button"
                  className="ml-avatar-cam-badge"
                  aria-label="Đổi ảnh đại diện"
                  title="Đổi ảnh đại diện"
                  onClick={() => navigate('/account')}
                >
                  <Camera size={15} aria-hidden="true" />
                </button>
              )}
            </div>

            <div style={{ minWidth: 0 }}>
              <h1 className="ml-profile-name">{detail.displayName}</h1>
              <p className="ml-profile-sub">
                {[
                  detail.generation != null ? `Đời ${detail.generation}` : null,
                  detail.branchName,
                  totalMembers ? `${totalMembers} người trong họ` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>

              {primarySpouse && (
                <div className="ml-relation-inline">
                  <MarriageRingsIcon size={20} />
                  <span>Kết hôn với {primarySpouse.displayName}</span>
                </div>
              )}
            </div>
          </div>

          <div className="ml-profile-actions">
            {isOwnProfile && (
              <>
                <Button size="sm" onClick={() => navigate('/')}>
                  <Plus size={15} aria-hidden="true" />
                  Đăng bài
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setPrivacyDrawerOpen(true)}
                >
                  <Pencil size={14} aria-hidden="true" />
                  Sửa trang
                </Button>
                <Button
                  size="sm"
                  variant={viewAsOther ? 'primary' : 'secondary'}
                  aria-pressed={viewAsOther}
                  title={
                    viewAsOther
                      ? 'Đang xem như người chi khác (bấm để quay lại)'
                      : 'Xem trang như người chi khác'
                  }
                  onClick={() => {
                    const next = !viewAsOther;
                    setViewAsOther(next);
                    toast.show(
                      'info',
                      next
                        ? 'Đang xem trước góc nhìn của người chi khác (chỉ hiện trường Toàn họ).'
                        : 'Đã quay lại góc nhìn Chủ hồ sơ.',
                    );
                  }}
                >
                  <Eye size={15} aria-hidden="true" />
                </Button>
              </>
            )}
          </div>
        </div>

        <div className="ml-tabs" role="tablist" aria-label={showPostsTab ? 'Các mục trang cá nhân' : 'Các mục hồ sơ phả hệ'}>
          {(
            [
              ...(showPostsTab ? ([['posts', 'Bài viết']] as const) : []),
              ['about', 'Giới thiệu'],
              ['relatives', `Người thân (${relativeCards.length})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={effectiveTab === key}
              className={`ml-tab${effectiveTab === key ? ' is-active' : ''}`}
              onClick={() => setActiveTab(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </section>

      {/* TAB C46: Giới thiệu */}
      {effectiveTab === 'about' && (
        <div className="ml-main-grid">
          <aside className="stack-md">
            {renderIntroSidebarCard()}

            <section className="ml-card">
              <div className="ml-card-head">
                <h2 className="ml-card-title">Vị trí trong họ</h2>
              </div>
              <div className="ml-info-list" style={{ marginBottom: 14 }}>
                <div className="ml-info-row">
                  <span className="ml-info-row-left">
                    <GitBranch size={16} className="ml-info-icon" aria-hidden="true" />
                    <span>
                      {[
                        detail.generation != null ? `Đời ${detail.generation}` : null,
                        detail.branchName ?? 'Gia tộc',
                      ]
                        .filter(Boolean)
                        .join(', ')}
                    </span>
                  </span>
                </div>
                {detail.relations.parents.length > 0 && (
                  <div className="ml-info-row">
                    <span className="ml-info-row-left">
                      <Users size={16} className="ml-info-icon" aria-hidden="true" />
                      <span>
                        Con của {detail.relations.parents.map((p) => p.displayName).join(', ')}
                      </span>
                    </span>
                  </div>
                )}
                {detail.relations.children.length > 0 && (
                  <div className="ml-info-row">
                    <span className="ml-info-row-left">
                      <Landmark size={16} className="ml-info-icon" aria-hidden="true" />
                      <span>
                        Có {detail.relations.children.length} người con trên cây gia phả
                      </span>
                    </span>
                  </div>
                )}
              </div>
              <Link to="/tree" className="ui-btn ui-btn--secondary ui-btn--sm ui-btn--full">
                <Network size={15} aria-hidden="true" />
                Xem trên cây
              </Link>
            </section>
          </aside>

          <section className="ml-card">
            <h2 className="ml-detail-section-title">Liên hệ</h2>

            <div className="ml-detail-row">
              <div className="ml-detail-row-left">
                <div className="ml-icon-well">
                  <Phone size={18} aria-hidden="true" />
                </div>
                <div>
                  <div className="ml-detail-val">
                    {renderValueOrMasked(
                      detail.contact.phone,
                      null,
                      shouldMaskInPreview(phoneScope),
                    )}
                  </div>
                  <div className="ml-detail-lbl">Điện thoại</div>
                </div>
              </div>
              <ScopeIndicator scope={phoneScope} showLabel />
            </div>

            <div className="ml-detail-row">
              <div className="ml-detail-row-left">
                <div className="ml-icon-well">
                  <Mail size={18} aria-hidden="true" />
                </div>
                <div>
                  <div className="ml-detail-val">
                    {renderValueOrMasked(
                      detail.contact.email ?? detail.personalFields?.email,
                      null,
                      shouldMaskInPreview(emailScope),
                    )}
                  </div>
                  <div className="ml-detail-lbl">Email</div>
                </div>
              </div>
              <ScopeIndicator scope={emailScope} showLabel />
            </div>

            <div className="ml-detail-row">
              <div className="ml-detail-row-left">
                <div className="ml-icon-well">
                  <MapPin size={18} aria-hidden="true" />
                </div>
                <div>
                  <div className="ml-detail-val">
                    {renderValueOrMasked(
                      detail.contact.address,
                      null,
                      shouldMaskInPreview(addressScope),
                    )}
                  </div>
                  <div className="ml-detail-lbl">Địa chỉ</div>
                </div>
              </div>
              <ScopeIndicator scope={addressScope} showLabel />
            </div>

            <div className="ml-divider" />

            <h2 className="ml-detail-section-title">Thông tin gốc</h2>

            <div className="ml-detail-row">
              <div className="ml-detail-row-left">
                <div className="ml-icon-well">
                  <User size={18} aria-hidden="true" />
                </div>
                <div>
                  <div className="ml-detail-val">{detail.displayName}</div>
                  <div className="ml-detail-lbl">Họ và tên</div>
                </div>
              </div>
              <ScopeIndicator scope="CLAN" showLabel />
            </div>

            <div className="ml-detail-row">
              <div className="ml-detail-row-left">
                <div className="ml-icon-well">
                  <Users size={18} aria-hidden="true" />
                </div>
                <div>
                  <div className="ml-detail-val">{formatGender(detail.gender)}</div>
                  <div className="ml-detail-lbl">Giới tính</div>
                </div>
              </div>
              <ScopeIndicator scope="CLAN" showLabel />
            </div>

            <div className="ml-detail-row">
              <div className="ml-detail-row-left">
                <div className="ml-icon-well">
                  <Cake size={18} aria-hidden="true" />
                </div>
                <div>
                  <div className="ml-detail-val">
                    {renderValueOrMasked(
                      detail.personalFields?.birthDate,
                      detail.birthDate,
                      shouldMaskInPreview(birthDateScope),
                      formatDate,
                    )}
                  </div>
                  <div className="ml-detail-lbl">Ngày sinh</div>
                </div>
              </div>
              <ScopeIndicator scope={birthDateScope} showLabel />
            </div>

            <div className="ml-detail-row">
              <div className="ml-detail-row-left">
                <div className="ml-icon-well">
                  <Home size={18} aria-hidden="true" />
                </div>
                <div>
                  <div className="ml-detail-val">
                    {renderValueOrMasked(
                      detail.personalFields?.hometown,
                      detail.hometown,
                      shouldMaskInPreview(hometownScope),
                    )}
                  </div>
                  <div className="ml-detail-lbl">Quê quán</div>
                </div>
              </div>
              <ScopeIndicator scope={hometownScope} showLabel />
            </div>

            <div className="ml-info-callout">
              <Info size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                <div className="ml-info-callout-title">
                  Họ tên, ngày sinh và quan hệ do Trưởng chi quản lý
                </div>
                <div className="ml-info-callout-sub">
                  Thấy sai? Gửi đề nghị sửa để Trưởng chi duyệt.
                </div>
              </div>
            </div>

            <div className="row-wrap" style={{ gap: 10 }}>
              {isOwnProfile && (
                <Button variant="secondary" onClick={() => setPrivacyDrawerOpen(true)}>
                  <Pencil size={15} aria-hidden="true" />
                  Sửa liên hệ và quyền xem
                </Button>
              )}
              <Link to="/update-requests" className="ui-btn ui-btn--ghost ui-btn--md">
                Gửi đề nghị sửa
              </Link>
            </div>
          </section>
        </div>
      )}

      {/* TAB C14: Bài viết */}
      {effectiveTab === 'posts' && showPostsTab && (
        <div className="ml-main-grid">
          <aside className="stack-md">
            {renderIntroSidebarCard()}

            <section className="ml-card">
              <div className="ml-card-head">
                <h2 className="ml-card-title">Người thân</h2>
                <Button size="sm" variant="ghost" onClick={() => setActiveTab('relatives')}>
                  Xem tất cả
                </Button>
              </div>
              {relativeCards.length === 0 ? (
                <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--text-secondary)' }}>
                  Chưa ghi nhận người thân trực hệ.
                </p>
              ) : (
                <div className="ml-relatives-grid">
                  {relativeCards.slice(0, 6).map((rel) => (
                    <button
                      key={rel.id}
                      type="button"
                      className="ml-relative-tile"
                      onClick={() => setDrawerRelativeId(rel.id)}
                    >
                      <Avatar name={rel.displayName} size="md" decorative />
                      <div className="ml-relative-name">{rel.displayName}</div>
                      <div className="ml-relative-role">{rel.roleLabel}</div>
                    </button>
                  ))}
                </div>
              )}
            </section>
          </aside>

          <div className="stack-md">
            {postsQuery.isLoading ? (
              <Spinner />
            ) : postsQuery.isError ? (
              <div role="alert" className="alert alert-error stack-sm">
                <span>
                  {(postsQuery.error as Error)?.message ?? 'Không thể tải danh sách bài viết.'}
                </span>
                <div>
                  <Button size="sm" variant="secondary" onClick={() => void postsQuery.refetch()}>
                    Thử tải lại
                  </Button>
                </div>
              </div>
            ) : memberPosts.length === 0 ? (
              <section className="ml-card" style={{ textAlign: 'center', color: 'var(--text-secondary)' }}>
                Chưa có bài viết nào của {detail.displayName}.
              </section>
            ) : (
              memberPosts.map((post) => (
                <article key={post.id} className="ml-card stack-sm">
                  <div className="feed-post-author">
                    <Avatar
                      src={post.author?.avatarUrl ?? null}
                      name={post.authorName}
                      size="md"
                      decorative
                    />
                    <div>
                      <div className="feed-post-name">{post.authorName}</div>
                      <div className="feed-post-meta">
                        <span>{formatRelativeTime(new Date(post.createdAt).getTime())}</span>
                        {post.branchName && (
                          <>
                            <span>·</span>
                            <span>{post.branchName}</span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                  <PostContentRenderer
                    post={post}
                    onOpenLightbox={(items, idx) =>
                      setLightboxImage({
                        url: items[idx]?.url ?? '',
                        caption: items[idx]?.caption,
                      })
                    }
                  />
                </article>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB: Người thân */}
      {effectiveTab === 'relatives' && (
        <section className="ml-card">
          <div className="ml-card-head">
            <h2 className="ml-card-title">Người thân trực hệ</h2>
          </div>
          {relativeCards.length === 0 ? (
            <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
              Chưa ghi nhận quan hệ trực hệ trên cây gia phả.
            </p>
          ) : (
            <div className="ml-relatives-grid">
              {relativeCards.map((rel) => (
                <button
                  key={rel.id}
                  type="button"
                  className="ml-relative-tile"
                  onClick={() => setDrawerRelativeId(rel.id)}
                >
                  <Avatar name={rel.displayName} size="md" decorative />
                  <div className="ml-relative-name">{rel.displayName}</div>
                  <div className="ml-relative-role">
                    {rel.roleLabel}
                    {rel.generation != null ? ` · Đời ${rel.generation}` : ''}
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      {/* C15 Slide-over Drawer */}
      <ProfilePrivacyDrawer
        isOpen={privacyDrawerOpen}
        onClose={() => setPrivacyDrawerOpen(false)}
        initialDetail={detail}
      />

      {/* C07 Relative Detail Drawer */}
      <ProfileDetailDrawer
        profileId={drawerRelativeId}
        onClose={() => setDrawerRelativeId(null)}
        onNavigateProfile={(id) => setDrawerRelativeId(id)}
      />

      {/* Lightbox */}
      <Modal
        isOpen={Boolean(lightboxImage)}
        onClose={() => setLightboxImage(null)}
        title="Xem ảnh"
        footer={
          <Button variant="secondary" onClick={() => setLightboxImage(null)}>
            Đóng
          </Button>
        }
      >
        {lightboxImage && (
          <div className="stack-sm">
            <img
              src={lightboxImage.url}
              alt={lightboxImage.caption ?? 'Ảnh bài viết'}
              className="lightbox-image"
            />
            {lightboxImage.caption && (
              <p style={{ fontSize: '0.92rem', color: 'var(--text-secondary)' }}>
                {lightboxImage.caption}
              </p>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
