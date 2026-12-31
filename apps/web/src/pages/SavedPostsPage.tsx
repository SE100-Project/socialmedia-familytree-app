import { useCallback, useMemo, useState } from 'react';
import { ClanOverviewCard } from '../components/feed/ClanOverviewCard';
import { formatFeedError } from '../components/feed/feed-labels';
import { FeedEmptyState, FeedErrorState, FeedSkeleton } from '../components/feed/FeedStates';
import { PhotoViewer } from '../components/feed/PhotoViewer';
import { PostCard } from '../components/feed/PostCard';
import type { LightboxItem } from '../components/feed/PostContentRenderer';
import { PostDialog } from '../components/feed/PostDialog';
import { useFeedPosts } from '../components/feed/use-feed-posts';
import { usePostActions } from '../components/feed/use-post-actions';
import { useSavedPosts } from '../components/feed/use-saved-posts';
import '../components/feed/feed.css';
import { getUserDisplayName } from '../components/layout/navigation';
import { Button, HelpTip } from '../components/ui';
import type { FeedPostView } from '../lib/feed-api';
import { useT } from '../lib/i18n';
import { translateServerMessage } from '../lib/i18n/server-messages';
import { useMe } from '../lib/me';
import { useMyProfile } from '../lib/use-my-profile';

export function SavedPostsPage() {
  const t = useT();
  const { user } = useMe();
  const myProfileQuery = useMyProfile();
  const myProfile = myProfileQuery.data ?? null;

  const { savedPostIds, savedCount, isSaved, toggleSave } = useSavedPosts();
  const { feedQuery, loadedPosts, requestMediaRefresh, markMediaLoaded } = useFeedPosts({
    scope: 'ALL',
    enabled: savedCount > 0,
  });
  const { reactToPost, isReactingPost, incrementCommentCount } = usePostActions();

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

  const savedPosts = useMemo(
    () => loadedPosts.filter((post) => savedPostIds.has(post.id)),
    [loadedPosts, savedPostIds],
  );

  const loadedPostIds = useMemo(() => new Set(loadedPosts.map((post) => post.id)), [loadedPosts]);

  const unloadedSavedCount = useMemo(() => {
    let count = 0;
    for (const id of savedPostIds) {
      if (!loadedPostIds.has(id)) count += 1;
    }
    return count;
  }, [savedPostIds, loadedPostIds]);

  const isOwnPost = useCallback(
    (post: FeedPostView) =>
      Boolean(
        user &&
          (post.authorId === user.id ||
            (user.profileId && post.author?.profileId === user.profileId)),
      ),
    [user],
  );

  const avatarUrl = user?.avatarUrl ?? user?.portraitUrl ?? null;
  const authorDisplayName = getUserDisplayName(user, t, myProfile?.displayName);

  const dialogPost = activeDialogPost
    ? (loadedPosts.find((p) => p.id === activeDialogPost.postId) ?? activeDialogPost.fallback)
    : null;

  const photoPost = activePhoto
    ? (loadedPosts.find((p) => p.id === activePhoto.postId) ?? activePhoto.fallbackPost)
    : null;

  const countLabel = savedCount === 1 ? t('1 bài') : t('{count} bài', { count: savedCount });

  return (
    <div className="fd-layout">
      <section className="fd-main" aria-label={t('Bài đã lưu')}>
        <header className="fd-saved-head">
          <h1 className="fd-saved-title">{t('Bài đã lưu')}</h1>
          <div className="fd-saved-sub">
            <span>{countLabel}</span>
            <HelpTip label={t('Bài đã lưu nằm ở đâu?')}>
              {t('Danh sách này chỉ lưu trên trình duyệt đang dùng.')}
            </HelpTip>
          </div>
        </header>

        {savedCount === 0 ? (
          <FeedEmptyState
            title={t('Chưa lưu bài nào')}
            actionLabel={t('Về bảng tin')}
            actionTo="/"
          />
        ) : feedQuery.isLoading ? (
          <FeedSkeleton />
        ) : feedQuery.isError && !feedQuery.data ? (
          <FeedErrorState
            message={translateServerMessage(t, formatFeedError(feedQuery.error))}
            onRetry={() => void feedQuery.refetch()}
          />
        ) : savedPosts.length === 0 ? (
          feedQuery.hasNextPage ? (
            <div className="fd-state-card">
              <p className="fd-state-desc">
                {t('Các bài viết bạn đã lưu nằm ở những trang cũ hơn chưa tải tới.')}
              </p>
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
                {t('Tải thêm bài viết')}
              </Button>
            </div>
          ) : (
            <FeedEmptyState
              title={t('Bài đã lưu có thể đã bị ẩn hoặc xóa.')}
              actionLabel={t('Về bảng tin')}
              actionTo="/"
            />
          )
        ) : (
          <div className="fd-list">
            {savedPosts.map((post) => (
              <PostCard
                key={post.id}
                post={post}
                isOwn={isOwnPost(post)}
                isSaved={isSaved(post.id)}
                reactionPending={isReactingPost(post.id)}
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
                onMediaLoaded={markMediaLoaded}
                onMediaError={requestMediaRefresh}
              />
            ))}

            {feedQuery.hasNextPage && unloadedSavedCount > 0 && (
              <div className="fd-load-more">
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
                  {t('Tải thêm bài viết')}
                </Button>
              </div>
            )}
          </div>
        )}
      </section>

      <aside className="fd-aside" aria-label={t('Tổng quan gia phả')}>
        <ClanOverviewCard />
      </aside>

      <PostDialog
        post={dialogPost}
        onClose={() => setActiveDialogPost(null)}
        isOwn={dialogPost ? isOwnPost(dialogPost) : false}
        isSaved={dialogPost ? isSaved(dialogPost.id) : false}
        reactionPending={dialogPost ? isReactingPost(dialogPost.id) : false}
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
        onMediaLoaded={markMediaLoaded}
        onMediaError={requestMediaRefresh}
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
        onMediaLoaded={markMediaLoaded}
        onMediaError={requestMediaRefresh}
      />
    </div>
  );
}
