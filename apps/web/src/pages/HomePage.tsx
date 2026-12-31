import { ChevronDown, ListFilter } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ClanOverviewCard } from '../components/feed/ClanOverviewCard';
import { ComposerCard } from '../components/feed/ComposerCard';
import {
  canModerateFeedPost,
  formatFeedError,
  getCategoryOptionLabel,
  getScopeOptionLabel,
  isSystemGeneratedPost,
  matchesPostCategory,
} from '../components/feed/feed-labels';
import { FeedEmptyState, FeedErrorState, FeedSkeleton } from '../components/feed/FeedStates';
import { PhotoViewer } from '../components/feed/PhotoViewer';
import {
  EditPostDialog,
  ModeratePostDialog,
  SharePostDialog,
  type ModeratePostAction,
} from '../components/feed/PostActionDialogs';
import { PostCard } from '../components/feed/PostCard';
import { PostComposerDialog } from '../components/feed/PostComposerDialog';
import type { LightboxItem, PostEmbedRendererRegistry } from '../components/feed/PostContentRenderer';
import { PostDialog } from '../components/feed/PostDialog';
import { useFeedPosts } from '../components/feed/use-feed-posts';
import { usePostActions } from '../components/feed/use-post-actions';
import { usePostComposer } from '../components/feed/use-post-composer';
import { useSavedPosts } from '../components/feed/use-saved-posts';
import '../components/feed/feed.css';
import { getUserAvatarText, getUserDisplayName } from '../components/layout/navigation';
import { Button, Tabs, tabPanelProps } from '../components/ui';
import {
  FEED_POST_CATEGORIES,
  type FeedPostCategory,
  type FeedPostScope,
  type FeedPostView,
} from '../lib/feed-api';
import { useT } from '../lib/i18n';
import { translateServerMessage } from '../lib/i18n/server-messages';
import { useMe } from '../lib/me';
import { useCreateIntent } from '../lib/use-create-intent';
import { useMyProfile } from '../lib/use-my-profile';

export {
  FEED_ERROR_RETRY_BASE_MS,
  FEED_ERROR_RETRY_MAX_MS,
  FEED_SIGNED_URL_STALE_TIME_MS,
  getFeedRefetchIntervalMs,
  getFeedSignedUrlStaleTime,
  getRemainingSignedUrlMs,
  type FeedPostsPage,
} from '../components/feed/feed-refresh';

export function HomePage({ embedRenderers }: { embedRenderers?: PostEmbedRendererRegistry } = {}) {
  const t = useT();
  const { user } = useMe();
  const myProfileQuery = useMyProfile();
  const myProfile = myProfileQuery.data ?? null;

  const [scopeFilter, setScopeFilter] = useState<'ALL' | FeedPostScope>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<FeedPostCategory | ''>('');
  const [composerOpen, setComposerOpen] = useState(false);
  const [autoPickMedia, setAutoPickMedia] = useState(false);
  const [loadMoreSentinel, setLoadMoreSentinel] = useState<HTMLDivElement | null>(null);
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
  const [editingPost, setEditingPost] = useState<FeedPostView | null>(null);
  const [moderatingPost, setModeratingPost] = useState<{
    post: FeedPostView;
    action: ModeratePostAction;
    requireReason: boolean;
  } | null>(null);
  const [sharingPost, setSharingPost] = useState<FeedPostView | null>(null);

  const { feedQuery, loadedPosts, posts, requestMediaRefresh, markMediaLoaded } = useFeedPosts({
    scope: scopeFilter,
    category: categoryFilter,
  });

  const {
    reactToPost,
    isReactingPost,
    incrementCommentCount,
    pinPost,
    editPost,
    isEditingPost,
    hidePost,
    isHidingPost,
    deletePost,
    isDeletingPost,
    sharePost,
    isSharingPost,
  } = usePostActions();
  const { isSaved, toggleSave } = useSavedPosts();

  const composer = usePostComposer({
    isDialogOpen: composerOpen,
    onPosted: (createdPost) => {
      setComposerOpen(false);
      if (scopeFilter !== 'ALL' && scopeFilter !== createdPost.scope) {
        setScopeFilter(createdPost.scope);
      }
      if (categoryFilter && !matchesPostCategory(createdPost, categoryFilter)) {
        setCategoryFilter('');
      }
    },
  });

  const openComposer = useCallback((pickMedia = false) => {
    setAutoPickMedia(pickMedia);
    setComposerOpen(true);
  }, []);

  useCreateIntent({
    ready: true,
    allowed: true,
    onOpen: () => openComposer(false),
  });

  const { hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = feedQuery;

  // Cuộn vô hạn tự động (F2-04): tải trang kế tiếp khi người dùng cuộn gần cuối danh sách.
  useEffect(() => {
    if (
      !loadMoreSentinel ||
      !hasNextPage ||
      isFetchingNextPage ||
      isFetchNextPageError ||
      typeof IntersectionObserver === 'undefined'
    ) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          void fetchNextPage();
        }
      },
      { rootMargin: '240px 0px' },
    );
    observer.observe(loadMoreSentinel);
    return () => observer.disconnect();
  }, [loadMoreSentinel, hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage]);

  function handleScopeFilterChange(nextScope: 'ALL' | FeedPostScope) {
    setScopeFilter(nextScope);
    if (nextScope === 'TOAN_HO' || nextScope === 'TRONG_CHI') {
      composer.syncScopeIfEmpty(nextScope);
    }
  }

  const avatarUrl = user?.avatarUrl ?? user?.portraitUrl ?? null;
  const realName = myProfile?.displayName?.trim() || user?.displayName?.trim() || null;
  const authorDisplayName = getUserDisplayName(user, t, myProfile?.displayName);
  const avatarFallback = getUserAvatarText(user, myProfile?.displayName);

  const isOwnPost = useCallback(
    (post: FeedPostView) =>
      Boolean(
        user &&
          (post.authorId === user.id ||
            (user.profileId && post.author?.profileId === user.profileId)),
      ),
    [user],
  );

  const dialogPost = activeDialogPost
    ? (loadedPosts.find((p) => p.id === activeDialogPost.postId) ?? activeDialogPost.fallback)
    : null;

  const photoPost = activePhoto
    ? (loadedPosts.find((p) => p.id === activePhoto.postId) ?? activePhoto.fallbackPost)
    : null;

  return (
    <div className="fd-layout">
      <section className="fd-main" aria-label={t('Bảng tin')}>
        <h1 className="visually-hidden">{t('Bảng tin')}</h1>

        <ComposerCard
          avatarUrl={avatarUrl}
          name={realName}
          fallbackText={avatarFallback}
          hasDraft={composer.hasDraft}
          onOpen={openComposer}
        />

        <div className="fd-filter">
          <div className="fd-filter-tabs">
            <Tabs
              idPrefix="home-feed-scope"
              label={t('Lọc bài viết theo phạm vi')}
              tabs={[
                { id: 'ALL', label: t('Tất cả') },
                { id: 'TOAN_HO', label: getScopeOptionLabel('TOAN_HO', myProfile?.branchName, t) },
                {
                  id: 'TRONG_CHI',
                  label: getScopeOptionLabel('TRONG_CHI', myProfile?.branchName, t),
                },
              ]}
              value={scopeFilter}
              onChange={handleScopeFilterChange}
            />
          </div>

          <div className="fd-cat-wrap">
            <ListFilter size={18} className="fd-cat-icon-left" aria-hidden="true" />
            <select
              className="fd-cat-select"
              aria-label={t('Chuyên mục')}
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as FeedPostCategory | '')}
            >
              <option value="">{t('Tất cả chuyên mục')}</option>
              {FEED_POST_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {getCategoryOptionLabel(cat, t)}
                </option>
              ))}
            </select>
            <ChevronDown size={16} className="fd-cat-icon-right" aria-hidden="true" />
          </div>
        </div>

        <div className="fd-list" {...tabPanelProps('home-feed-scope', scopeFilter)}>
          {feedQuery.isLoading ? (
            <FeedSkeleton />
          ) : feedQuery.isError && !feedQuery.data ? (
            <FeedErrorState
              message={translateServerMessage(t, formatFeedError(feedQuery.error))}
              onRetry={() => void feedQuery.refetch()}
            />
          ) : posts.length === 0 && !feedQuery.hasNextPage ? (
            categoryFilter ? (
              <FeedEmptyState
                title={t('Chưa có bài trong chuyên mục này')}
                actionLabel={t('Xem tất cả chuyên mục')}
                onAction={() => setCategoryFilter('')}
              />
            ) : (
              <FeedEmptyState
                title={t('Chưa có bài viết nào')}
                description={t('Kể câu chuyện đầu tiên để cả họ cùng đọc.')}
                actionLabel={t('Viết bài')}
                onAction={() => openComposer(false)}
              />
            )
          ) : (
            <>
              {posts.map((post) => {
                const own = isOwnPost(post);
                const canMod = canModerateFeedPost(user, post);
                const isSystemPost = isSystemGeneratedPost(post);
                const canDeletePost = isSystemPost ? canMod : own || canMod;
                return (
                  <PostCard
                    key={post.id}
                    post={post}
                    isOwn={own}
                    isSaved={isSaved(post.id)}
                    reactionPending={isReactingPost(post.id)}
                    canModerate={canMod}
                    embedRenderers={embedRenderers}
                    onReact={(kind) => reactToPost(post.id, kind)}
                    onOpenComments={() => setActiveDialogPost({ postId: post.id, fallback: post })}
                    onToggleSave={() => toggleSave(post.id)}
                    onOpenPhoto={(items, index) =>
                      setActivePhoto({
                        postId: post.id,
                        fallbackPost: post,
                        items,
                        index,
                      })
                    }
                    onPinToggle={
                      canMod
                        ? () => void pinPost({ postId: post.id, pinned: !post.pinned }).catch(() => {})
                        : undefined
                    }
                    onOfficialToggle={
                      canMod
                        ? () =>
                            void pinPost({ postId: post.id, official: !post.official }).catch(
                              () => {},
                            )
                        : undefined
                    }
                    onEdit={own && !isSystemPost ? () => setEditingPost(post) : undefined}
                    onHide={
                      canMod
                        ? () =>
                            setModeratingPost({ post, action: 'hide', requireReason: true })
                        : undefined
                    }
                    onDelete={
                      canDeletePost
                        ? () =>
                            setModeratingPost({
                              post,
                              action: 'delete',
                              requireReason: isSystemPost || (!own && canMod),
                            })
                        : undefined
                    }
                    onShare={() => setSharingPost(post)}
                    onMediaLoaded={markMediaLoaded}
                    onMediaError={requestMediaRefresh}
                  />
                );
              })}

              {feedQuery.hasNextPage && (
                <div ref={setLoadMoreSentinel} className="fd-load-more">
                  {feedQuery.isFetchNextPageError && (
                    <p role="alert" className="fd-load-more-err">
                      {translateServerMessage(t, formatFeedError(feedQuery.error))}
                    </p>
                  )}
                  <Button
                    variant="secondary"
                    isLoading={feedQuery.isFetchingNextPage}
                    onClick={() => void feedQuery.fetchNextPage()}
                  >
                    {t('Xem thêm bài viết')}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </section>

      <aside className="fd-aside" aria-label={t('Tổng quan gia phả')}>
        <ClanOverviewCard />
      </aside>

      <PostComposerDialog
        isOpen={composerOpen}
        onClose={() => setComposerOpen(false)}
        composer={composer}
        authorName={authorDisplayName}
        authorAvatarUrl={avatarUrl}
        authorFallbackText={avatarFallback}
        branchName={myProfile?.branchName}
        autoPickMedia={autoPickMedia}
        onAutoPickHandled={() => setAutoPickMedia(false)}
      />

      <PostDialog
        post={dialogPost}
        onClose={() => setActiveDialogPost(null)}
        isOwn={dialogPost ? isOwnPost(dialogPost) : false}
        isSaved={dialogPost ? isSaved(dialogPost.id) : false}
        reactionPending={dialogPost ? isReactingPost(dialogPost.id) : false}
        canModerate={dialogPost ? canModerateFeedPost(user, dialogPost) : false}
        embedRenderers={embedRenderers}
        meAccountId={user?.id ?? null}
        meAvatarUrl={avatarUrl}
        meName={authorDisplayName}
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
        onPinToggle={
          dialogPost && canModerateFeedPost(user, dialogPost)
            ? () =>
                void pinPost({ postId: dialogPost.id, pinned: !dialogPost.pinned }).catch(() => {})
            : undefined
        }
        onOfficialToggle={
          dialogPost && canModerateFeedPost(user, dialogPost)
            ? () =>
                void pinPost({ postId: dialogPost.id, official: !dialogPost.official }).catch(
                  () => {},
                )
            : undefined
        }
        onEdit={
          dialogPost && isOwnPost(dialogPost) && !isSystemGeneratedPost(dialogPost)
            ? () => setEditingPost(dialogPost)
            : undefined
        }
        onHide={
          dialogPost && canModerateFeedPost(user, dialogPost)
            ? () =>
                setModeratingPost({ post: dialogPost, action: 'hide', requireReason: true })
            : undefined
        }
        onDelete={
          dialogPost &&
          (isSystemGeneratedPost(dialogPost)
            ? canModerateFeedPost(user, dialogPost)
            : isOwnPost(dialogPost) || canModerateFeedPost(user, dialogPost))
            ? () =>
                setModeratingPost({
                  post: dialogPost,
                  action: 'delete',
                  requireReason:
                    isSystemGeneratedPost(dialogPost) ||
                    (!isOwnPost(dialogPost) && canModerateFeedPost(user, dialogPost)),
                })
            : undefined
        }
        onShare={dialogPost ? () => setSharingPost(dialogPost) : undefined}
        onMediaLoaded={markMediaLoaded}
        onMediaError={requestMediaRefresh}
      />

      <EditPostDialog
        post={editingPost}
        isSubmitting={isEditingPost}
        onClose={() => setEditingPost(null)}
        onSubmit={({ content, category }) => {
          if (!editingPost) return;
          void editPost({ postId: editingPost.id, content, category })
            .then(() => setEditingPost(null))
            .catch(() => {});
        }}
      />

      <ModeratePostDialog
        target={moderatingPost}
        isSubmitting={isHidingPost || isDeletingPost}
        onClose={() => setModeratingPost(null)}
        onConfirm={(reason) => {
          if (!moderatingPost) return;
          const op =
            moderatingPost.action === 'hide'
              ? hidePost({ postId: moderatingPost.post.id, reason })
              : deletePost({ postId: moderatingPost.post.id, reason });
          void op
            .then(() => {
              if (activeDialogPost?.postId === moderatingPost.post.id) {
                setActiveDialogPost(null);
              }
              setModeratingPost(null);
            })
            .catch(() => {});
        }}
      />

      <SharePostDialog
        post={sharingPost}
        branchName={myProfile?.branchName}
        isSubmitting={isSharingPost}
        onClose={() => setSharingPost(null)}
        onSubmit={({ message, scope, branchId }) => {
          if (!sharingPost) return;
          void sharePost({ postId: sharingPost.id, message, scope, branchId })
            .then(() => setSharingPost(null))
            .catch(() => {});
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
        onReact={
          photoPost
            ? (kind) => reactToPost(photoPost.id, kind)
            : undefined
        }
        onOpenComments={
          photoPost
            ? () => setActiveDialogPost({ postId: photoPost.id, fallback: photoPost })
            : undefined
        }
        onMediaLoaded={markMediaLoaded}
        onMediaError={requestMediaRefresh}
      />
    </div>
  );
}
