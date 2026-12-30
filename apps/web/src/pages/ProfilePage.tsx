import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { formatFeedError } from '../components/feed/feed-labels';
import { PhotoViewer } from '../components/feed/PhotoViewer';
import { PostComposerDialog } from '../components/feed/PostComposerDialog';
import type { LightboxItem } from '../components/feed/PostContentRenderer';
import { PostDialog } from '../components/feed/PostDialog';
import { usePostActions } from '../components/feed/use-post-actions';
import { usePostComposer } from '../components/feed/use-post-composer';
import { useSavedPosts } from '../components/feed/use-saved-posts';
import { ProfileDetailDrawer } from '../components/genealogy/ProfileDetailDrawer';
import { ProfilePrivacyDrawer } from '../components/genealogy/ProfilePrivacyDrawer';
import { getUserAvatarText, getUserDisplayName } from '../components/layout/navigation';
import {
  buildRelativeCards,
  extractProfilePhotos,
  getHiddenPreviewLabels,
  getProfileScopes,
  isMaskedInPreview,
  type ProfilePhotoItem,
  type ProfileTabKey,
} from '../components/profile/profile-fields';
import { ProfileAboutTab } from '../components/profile/ProfileAboutTab';
import { ProfileHeader } from '../components/profile/ProfileHeader';
import { ProfilePhotosTab } from '../components/profile/ProfilePhotosTab';
import { ProfilePostsTab } from '../components/profile/ProfilePostsTab';
import { ProfileRelativesTab } from '../components/profile/ProfileRelativesTab';
import { ViewAsBar } from '../components/profile/ViewAsBar';
import { Button, Spinner, tabPanelProps } from '../components/ui';
import { feedApi, type FeedPostView } from '../lib/feed-api';
import { genealogyApi } from '../lib/genealogy-api';
import { useT } from '../lib/i18n';
import { translateServerMessage } from '../lib/i18n/server-messages';
import { useMe } from '../lib/me';
import { profileDetailApi } from '../lib/profile-detail-api';
import './profile-page.css';

export function ProfilePage() {
  const t = useT();
  const { profileId: paramProfileId } = useParams<{ profileId?: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useMe();

  const targetProfileId = paramProfileId ?? user?.profileId ?? null;
  const isOwnProfile = Boolean(user?.profileId && targetProfileId === user.profileId);

  const [activeTab, setActiveTab] = useState<ProfileTabKey>('posts');
  const [privacyDrawerOpen, setPrivacyDrawerOpen] = useState(false);
  const [drawerRelativeId, setDrawerRelativeId] = useState<string | null>(null);
  const [viewAsOther, setViewAsOther] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);
  const [autoPickMedia, setAutoPickMedia] = useState(false);
  const [activeDialogPost, setActiveDialogPost] = useState<{
    postId: string;
    fallback: FeedPostView;
  } | null>(null);
  const [activePhoto, setActivePhoto] = useState<{
    postId: string;
    fallbackPost: FeedPostView;
    items: LightboxItem[];
    index: number;
  } | null>(null);

  const eyeButtonRef = useRef<HTMLButtonElement | null>(null);
  const exitWrapRef = useRef<HTMLDivElement | null>(null);
  const viewAsTransitionRef = useRef<'enter' | 'exit' | null>(null);

  useEffect(() => {
    setViewAsOther(false);
    setActiveTab('posts');
  }, [targetProfileId]);

  useEffect(() => {
    if (isOwnProfile && searchParams.get('privacy') === '1') {
      setPrivacyDrawerOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete('privacy');
      setSearchParams(next, { replace: true });
    }
  }, [isOwnProfile, searchParams, setSearchParams]);

  useEffect(() => {
    if (viewAsOther && viewAsTransitionRef.current === 'enter') {
      viewAsTransitionRef.current = null;
      exitWrapRef.current?.querySelector('button')?.focus();
    } else if (!viewAsOther && viewAsTransitionRef.current === 'exit') {
      viewAsTransitionRef.current = null;
      eyeButtonRef.current?.focus();
    }
  }, [viewAsOther]);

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

  const clanStatsQuery = useQuery({
    queryKey: ['clan', 'stats'],
    queryFn: () => genealogyApi.getClanStats(),
  });

  const detail = detailQuery.data;
  const privacy = privacyQuery.data;
  const showSocialTabs = Boolean(detail && detail.hasAccount && !detail.isAnonymous);
  const effectiveTab: ProfileTabKey =
    detail && !showSocialTabs && (activeTab === 'posts' || activeTab === 'photos')
      ? 'about'
      : activeTab;

  const postsQuery = useQuery({
    queryKey: ['feed', 'profile-posts', targetProfileId],
    queryFn: () => feedApi.listPosts({ scope: 'ALL', limit: 30 }),
    enabled: Boolean(
      detail && showSocialTabs && (effectiveTab === 'posts' || effectiveTab === 'photos'),
    ),
  });

  const { reactToPost, isReactingPost, incrementCommentCount } = usePostActions();
  const { isSaved, toggleSave } = useSavedPosts();

  const composer = usePostComposer({
    isDialogOpen: composerOpen,
    onPosted: () => {
      setComposerOpen(false);
    },
  });

  const openComposer = useCallback((pickMedia = false) => {
    setAutoPickMedia(pickMedia);
    setComposerOpen(true);
  }, []);

  const memberPosts = useMemo(() => {
    const items = postsQuery.data?.items ?? [];
    if (!detail) return [];
    return items.filter((p) => {
      if (p.author?.profileId) return p.author.profileId === detail.id;
      return !detail.isAnonymous && p.authorName === detail.displayName;
    });
  }, [postsQuery.data?.items, detail]);

  const memberPhotos = useMemo(() => extractProfilePhotos(memberPosts), [memberPosts]);

  const isOwnPost = useCallback(
    (post: FeedPostView) =>
      Boolean(
        user &&
          (post.authorId === user.id ||
            (user.profileId && post.author?.profileId === user.profileId)),
      ),
    [user],
  );

  if (!targetProfileId) {
    return (
      <div className="pf-page">
        <div className="pf-wrap pf-body">
          <div className="pf-card">
            <p className="pf-bio pf-muted">
              {t('Tài khoản chưa liên kết hồ sơ thành viên trong dòng họ.')}
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (detailQuery.isLoading) {
    return <Spinner fullPage />;
  }

  if (detailQuery.isError || !detail) {
    const errText = translateServerMessage(
      t,
      detailQuery.error
        ? formatFeedError(detailQuery.error)
        : 'Không thể tải thông tin trang cá nhân.',
    );
    return (
      <div className="pf-page">
        <div className="pf-wrap pf-body">
          <div role="alert" className="alert alert-error stack-sm">
            <span>{errText}</span>
            <div>
              <Button size="sm" variant="secondary" onClick={() => void detailQuery.refetch()}>
                {t('Thử tải lại')}
              </Button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const scopes = getProfileScopes(detail, privacy, isOwnProfile);
  const rawAvatarSrc = detail.portraitUrl ?? (isOwnProfile ? (user?.avatarUrl ?? null) : null);
  const avatarSrc = isMaskedInPreview(viewAsOther, isOwnProfile, scopes.avatar)
    ? null
    : rawAvatarSrc;
  const relatives = buildRelativeCards(detail);
  const hiddenPreviewLabels = viewAsOther ? getHiddenPreviewLabels(scopes, t) : [];

  const meAvatarUrl = user?.avatarUrl ?? user?.portraitUrl ?? null;
  const meRealName = detail.displayName?.trim() || user?.displayName?.trim() || null;
  const meDisplayName = getUserDisplayName(user, t, isOwnProfile ? detail.displayName : undefined);
  const meFallbackText = getUserAvatarText(user, isOwnProfile ? detail.displayName : undefined);

  const postsErrorMessage = postsQuery.isError
    ? translateServerMessage(t, formatFeedError(postsQuery.error))
    : null;

  const dialogPost = activeDialogPost
    ? (memberPosts.find((p) => p.id === activeDialogPost.postId) ?? activeDialogPost.fallback)
    : null;

  const photoPost = activePhoto
    ? (memberPosts.find((p) => p.id === activePhoto.postId) ?? activePhoto.fallbackPost)
    : null;

  const handleOpenPhotoItem = (photo: ProfilePhotoItem) => {
    setActivePhoto({
      postId: photo.post.id,
      fallbackPost: photo.post,
      items: photo.items,
      index: photo.index,
    });
  };

  return (
    <div className="pf-page">
      {isOwnProfile && viewAsOther && (
        <ViewAsBar
          hiddenLabels={hiddenPreviewLabels}
          exitWrapRef={exitWrapRef}
          onExit={() => {
            viewAsTransitionRef.current = 'exit';
            setViewAsOther(false);
          }}
        />
      )}

      <ProfileHeader
        detail={detail}
        avatarSrc={avatarSrc}
        totalMembers={clanStatsQuery.data?.totalProfiles}
        isOwnProfile={isOwnProfile}
        viewAsOther={viewAsOther}
        showSocialTabs={showSocialTabs}
        activeTab={effectiveTab}
        eyeButtonRef={eyeButtonRef}
        onSelectTab={setActiveTab}
        onOpenComposer={() => openComposer(false)}
        onOpenPrivacy={() => setPrivacyDrawerOpen(true)}
        onEnterViewAs={() => {
          viewAsTransitionRef.current = 'enter';
          setViewAsOther(true);
        }}
      />

      <div className="pf-wrap pf-body" {...tabPanelProps('profile', effectiveTab)}>
        {effectiveTab === 'posts' && (
          <ProfilePostsTab
            detail={detail}
            scopes={scopes}
            isOwnProfile={isOwnProfile}
            viewAsOther={viewAsOther}
            meAvatarUrl={meAvatarUrl}
            meRealName={meRealName}
            meFallbackText={meFallbackText}
            hasComposerDraft={composer.hasDraft}
            relatives={relatives}
            photos={memberPhotos}
            posts={memberPosts}
            isLoadingPosts={postsQuery.isLoading}
            postsErrorMessage={postsErrorMessage}
            onRetryPosts={() => void postsQuery.refetch()}
            isSaved={isSaved}
            isReactingPost={isReactingPost}
            isOwnPost={isOwnPost}
            onOpenComposer={openComposer}
            onEditPrivacy={() => setPrivacyDrawerOpen(true)}
            onSeeAllRelatives={() => setActiveTab('relatives')}
            onSeeAllPhotos={() => setActiveTab('photos')}
            onSelectRelative={setDrawerRelativeId}
            onReact={reactToPost}
            onOpenComments={(post) => setActiveDialogPost({ postId: post.id, fallback: post })}
            onToggleSave={toggleSave}
            onOpenPhoto={(post, items, index) =>
              setActivePhoto({ postId: post.id, fallbackPost: post, items, index })
            }
          />
        )}

        {effectiveTab === 'about' && (
          <ProfileAboutTab
            detail={detail}
            scopes={scopes}
            isOwnProfile={isOwnProfile}
            viewAsOther={viewAsOther}
            onEditPrivacy={() => setPrivacyDrawerOpen(true)}
          />
        )}

        {effectiveTab === 'relatives' && (
          <ProfileRelativesTab
            relatives={relatives}
            isOwnProfile={isOwnProfile}
            viewAsOther={viewAsOther}
            onSelectRelative={setDrawerRelativeId}
          />
        )}

        {effectiveTab === 'photos' && (
          <ProfilePhotosTab
            photos={memberPhotos}
            isLoading={postsQuery.isLoading}
            errorMessage={postsErrorMessage}
            onRetry={() => void postsQuery.refetch()}
            onOpenPhoto={handleOpenPhotoItem}
          />
        )}
      </div>

      {isOwnProfile && (
        <>
          <PostComposerDialog
            isOpen={composerOpen}
            onClose={() => setComposerOpen(false)}
            composer={composer}
            authorName={meDisplayName}
            authorAvatarUrl={meAvatarUrl}
            authorFallbackText={meFallbackText}
            branchName={detail.branchName}
            autoPickMedia={autoPickMedia}
            onAutoPickHandled={() => setAutoPickMedia(false)}
          />

          <ProfilePrivacyDrawer
            isOpen={privacyDrawerOpen}
            onClose={() => setPrivacyDrawerOpen(false)}
            initialDetail={detail}
          />
        </>
      )}

      <ProfileDetailDrawer
        profileId={drawerRelativeId}
        onClose={() => setDrawerRelativeId(null)}
        onNavigateProfile={(id) => setDrawerRelativeId(id)}
      />

      <PostDialog
        post={dialogPost}
        onClose={() => setActiveDialogPost(null)}
        isOwn={dialogPost ? isOwnPost(dialogPost) : false}
        isSaved={dialogPost ? isSaved(dialogPost.id) : false}
        reactionPending={dialogPost ? isReactingPost(dialogPost.id) : false}
        meAccountId={user?.id ?? null}
        meAvatarUrl={meAvatarUrl}
        meName={meDisplayName}
        onReact={(kind) => {
          if (dialogPost) reactToPost(dialogPost.id, kind);
        }}
        onToggleSave={() => {
          if (dialogPost) toggleSave(dialogPost.id);
        }}
        onOpenPhoto={(items, index) => {
          if (!dialogPost) return;
          setActivePhoto({
            postId: dialogPost.id,
            fallbackPost: dialogPost,
            items,
            index,
          });
        }}
        onCommentAdded={() => {
          if (dialogPost) incrementCommentCount(dialogPost.id);
        }}
      />

      <PhotoViewer
        isOpen={Boolean(activePhoto)}
        post={photoPost}
        items={activePhoto?.items ?? []}
        index={activePhoto?.index ?? 0}
        onChangeIndex={(nextIndex) =>
          setActivePhoto((prev) => (prev ? { ...prev, index: nextIndex } : prev))
        }
        onClose={() => setActivePhoto(null)}
        isOwn={photoPost ? isOwnPost(photoPost) : false}
        reactionPending={photoPost ? isReactingPost(photoPost.id) : false}
        onReact={photoPost ? (kind) => reactToPost(photoPost.id, kind) : undefined}
        onOpenComments={
          photoPost
            ? () => setActiveDialogPost({ postId: photoPost.id, fallback: photoPost })
            : undefined
        }
      />
    </div>
  );
}
