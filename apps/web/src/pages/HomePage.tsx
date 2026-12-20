import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query';
import {
  Bookmark,
  ClipboardList,
  FileEdit,
  FolderTree,
  Heart,
  Link2,
  Lock,
  MessageCircle,
  Network,
  Pin,
  Send,
  Shield,
  Smile,
  Sparkles,
  ThumbsUp,
  UserCheck,
  Users,
} from 'lucide-react';
import { FormEvent, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Avatar, Button, Modal, Spinner, useToast } from '../components/ui';
import { ApiError, api, isMockMode } from '../lib/api';
import {
  feedApi,
  type FeedCommentView,
  type FeedPostScope,
  type FeedPostView,
  type FeedReactionKind,
} from '../lib/feed-api';
import { genealogyApi, type PaginatedResult } from '../lib/genealogy-api';
import {
  canViewAuditLogs,
  formatRoleLabel,
  getManagedBranchIds,
  isClanHead,
  useMe,
} from '../lib/me';
import {
  activeStories,
  createInitialStories,
  formatRelativeTime,
  REACTION_LABELS,
  type FamilyStory,
} from '../mocks/social';

const SCOPE_META: Record<FeedPostScope, { label: string; icon: typeof Users }> = {
  TOAN_HO: { label: 'Toàn gia tộc', icon: Users },
  TRONG_CHI: { label: 'Chi của tôi', icon: FolderTree },
};

const REACTION_ICONS: Record<FeedReactionKind, typeof Heart> = {
  LOVE: Heart,
  LIKE: ThumbsUp,
  CARE: Sparkles,
  JOY: Smile,
};

function formatFeedError(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return 'Không thể thực hiện thao tác trên bảng tin. Vui lòng thử lại.';
}

function PostCommentsPanel({
  postId,
  onCommentAdded,
}: {
  postId: string;
  onCommentAdded: () => void;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState('');

  const commentsQuery = useInfiniteQuery({
    queryKey: ['feed', 'comments', postId],
    queryFn: ({ pageParam }) =>
      feedApi.listComments(postId, {
        cursor: pageParam,
        limit: 20,
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });

  const comments = useMemo(() => {
    const seen = new Set<string>();
    const merged: FeedCommentView[] = [];
    for (const page of commentsQuery.data?.pages ?? []) {
      for (const item of page.items) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          merged.push(item);
        }
      }
    }
    return merged;
  }, [commentsQuery.data]);

  const addCommentMutation = useMutation({
    mutationFn: (content: string) => feedApi.createComment(postId, content),
    onSuccess: (created: FeedCommentView) => {
      const current = queryClient.getQueryData<
        InfiniteData<PaginatedResult<FeedCommentView>, string | undefined>
      >(['feed', 'comments', postId]);
      const lastPage = current?.pages[current.pages.length - 1];

      if (!current || current.pages.length === 0 || lastPage?.nextCursor === null) {
        queryClient.setQueryData<
          InfiniteData<PaginatedResult<FeedCommentView>, string | undefined>
        >(['feed', 'comments', postId], (old) => {
          if (!old || old.pages.length === 0) {
            return {
              pages: [{ items: [created], nextCursor: null }],
              pageParams: [undefined],
            };
          }
          const lastIdx = old.pages.length - 1;
          const nextPages = old.pages.map((page, idx) =>
            idx === lastIdx
              ? {
                  ...page,
                  items: page.items.some((item) => item.id === created.id)
                    ? page.items
                    : [...page.items, created],
                }
              : page,
          );
          return { ...old, pages: nextPages };
        });
      } else {
        void queryClient.invalidateQueries({ queryKey: ['feed', 'comments', postId] });
      }
      setDraft('');
      onCommentAdded();
    },
    onError: (err) => {
      toast.show('error', formatFeedError(err));
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed) return;
    addCommentMutation.mutate(trimmed);
  }

  return (
    <div className="feed-comments">
      {commentsQuery.isLoading ? (
        <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
          Đang tải bình luận…
        </div>
      ) : commentsQuery.isError ? (
        <div role="alert" className="alert alert-error">
          {formatFeedError(commentsQuery.error)}
        </div>
      ) : comments.length === 0 ? (
        <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
          Chưa có bình luận nào. Hãy là người đầu tiên chia sẻ ý kiến!
        </div>
      ) : (
        <>
          {comments.map((comment) => (
            <div key={comment.id} className="feed-comment-item">
              <Avatar
                src={comment.authorAvatarUrl ?? null}
                name={comment.authorName}
                size="sm"
                decorative
              />
              <div className="feed-comment-bubble">
                <div className="feed-comment-author">
                  {comment.authorName}{' '}
                  <span style={{ fontWeight: 400, color: 'var(--text-secondary)' }}>
                    · {formatRelativeTime(new Date(comment.createdAt).getTime())}
                  </span>
                </div>
                <div>{comment.content}</div>
              </div>
            </div>
          ))}
          {commentsQuery.hasNextPage && (
            <div>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                isLoading={commentsQuery.isFetchingNextPage}
                onClick={() => void commentsQuery.fetchNextPage()}
              >
                Xem thêm bình luận
              </Button>
            </div>
          )}
        </>
      )}

      <form className="feed-comment-form" onSubmit={onSubmit}>
        <input
          type="text"
          className="ui-input"
          style={{ minHeight: 38, borderRadius: 999 }}
          placeholder="Viết bình luận gia đình..."
          aria-label="Viết bình luận"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          disabled={addCommentMutation.isPending}
        />
        <Button
          type="submit"
          size="sm"
          isLoading={addCommentMutation.isPending}
          disabled={!draft.trim()}
        >
          Gửi
        </Button>
      </form>
    </div>
  );
}

export function HomePage() {
  const { user } = useMe();
  const toast = useToast();
  const queryClient = useQueryClient();
  const canReviewJoinRequests = isClanHead(user) || getManagedBranchIds(user).length > 0;
  const showAuditLink = canViewAuditLogs(user);

  const [stories] = useState<FamilyStory[]>(() => createInitialStories());
  const [composerText, setComposerText] = useState('');
  const [composerScope, setComposerScope] = useState<FeedPostScope>('TOAN_HO');
  const [scopeFilter, setScopeFilter] = useState<'ALL' | 'SAVED' | FeedPostScope>('ALL');
  const [savedPostIds, setSavedPostIds] = useState<ReadonlySet<string>>(() => new Set());
  const [openComments, setOpenComments] = useState<Record<string, boolean>>({});
  const [openReactionPostId, setOpenReactionPostId] = useState<string | null>(null);
  const [activeLightbox, setActiveLightbox] = useState<{
    title: string;
    image: string;
    caption?: string;
  } | null>(null);

  const health = useQuery({
    queryKey: ['health'],
    queryFn: () => api<{ status: string }>('/health'),
  });
  const clan = useQuery({
    queryKey: ['clan', 'current'],
    queryFn: () => genealogyApi.getCurrentClan(),
  });
  const branches = useQuery({
    queryKey: ['branches'],
    queryFn: () => genealogyApi.listBranches(50),
  });
  const profiles = useQuery({
    queryKey: ['profiles', 'all'],
    queryFn: () => genealogyApi.listProfiles({ limit: 100 }),
  });
  const relationships = useQuery({
    queryKey: ['relationships'],
    queryFn: () => genealogyApi.listRelationships(),
  });

  const apiScopeParam =
    scopeFilter === 'TOAN_HO' || scopeFilter === 'TRONG_CHI' ? scopeFilter : 'ALL';

  const feedQuery = useInfiniteQuery({
    queryKey: ['feed', 'posts', apiScopeParam],
    queryFn: ({ pageParam }) =>
      feedApi.listPosts({
        scope: apiScopeParam,
        cursor: pageParam,
        limit: 10,
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });

  const createPostMutation = useMutation({
    mutationFn: () =>
      feedApi.createPost({
        content: composerText.trim(),
        scope: composerScope,
      }),
    onSuccess: () => {
      setComposerText('');
      toast.show('success', 'Đã đăng bài lên bảng tin gia đình!');
      void queryClient.invalidateQueries({ queryKey: ['feed', 'posts'] });
    },
    onError: (err) => {
      toast.show('error', formatFeedError(err));
    },
  });

  const reactionMutation = useMutation({
    mutationFn: ({ postId, kind }: { postId: string; kind: FeedReactionKind | null }) =>
      feedApi.putReaction(postId, kind),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['feed', 'posts'] });
    },
    onError: (err) => {
      toast.show('error', formatFeedError(err));
    },
  });

  const allProfiles = profiles.data?.items ?? [];
  const aliveCount = allProfiles.filter((p) => p.status === 'ALIVE').length;
  const deceasedCount = allProfiles.filter((p) => p.status === 'DECEASED').length;
  const removedCount = allProfiles.filter((p) => p.status === 'REMOVED').length;
  const maxGeneration = allProfiles.reduce((max, p) => Math.max(max, p.generation ?? 0), 0);

  const myProfile = useMemo(
    () => (user?.profileId ? (allProfiles.find((p) => p.id === user.profileId) ?? null) : null),
    [allProfiles, user?.profileId],
  );
  const myBranchName = useMemo(() => {
    if (!myProfile?.branchId) return null;
    return branches.data?.items.find((b) => b.id === myProfile.branchId)?.name ?? null;
  }, [branches.data?.items, myProfile?.branchId]);

  const authorDisplay =
    myProfile?.fullName ??
    user?.displayName ??
    user?.phone ??
    user?.email ??
    user?.accountCode ??
    'Thành viên gia tộc';
  const authorInitials = (() => {
    const parts = authorDisplay.trim().split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    }
    return authorDisplay.slice(0, 2).toUpperCase();
  })();
  const visibleStories = useMemo(() => activeStories(stories, Date.now()), [stories]);

  const loadedPosts: FeedPostView[] = useMemo(
    () => feedQuery.data?.pages.flatMap((page) => page.items) ?? [],
    [feedQuery.data],
  );

  const visiblePosts =
    scopeFilter === 'SAVED' ? loadedPosts.filter((post) => savedPostIds.has(post.id)) : loadedPosts;

  function onPublishPost(e: FormEvent) {
    e.preventDefault();
    if (!composerText.trim()) return;
    createPostMutation.mutate();
  }

  function onToggleSave(postId: string) {
    setSavedPostIds((prev) => {
      const next = new Set(prev);
      if (next.has(postId)) next.delete(postId);
      else next.add(postId);
      return next;
    });
  }

  if (clan.isLoading || profiles.isLoading) {
    return <Spinner fullPage />;
  }

  return (
    <div className="feed-layout">
      {/* Left Sidebar: Family Navigation Shortcuts */}
      <aside className="feed-sidebar feed-sidebar--left" aria-label="Lối tắt gia phả">
        <div className="card stack-sm" style={{ padding: 16 }}>
          <div className="row-wrap" style={{ gap: 10 }}>
            <Avatar
              src={user?.avatarUrl ?? user?.portraitUrl ?? null}
              fallbackText={authorInitials}
              size="md"
              decorative
            />
            <div style={{ minWidth: 0 }}>
              <div className="feed-post-name" style={{ overflowWrap: 'anywhere' }}>
                {authorDisplay}
              </div>
              <div className="row-wrap" style={{ gap: 6, marginTop: 4 }}>
                <span className="badge badge-brand">{formatRoleLabel(user)}</span>
                {myProfile?.generation != null && (
                  <span className="badge badge-muted">Đời {myProfile.generation}</span>
                )}
              </div>
              {myBranchName && (
                <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: 4 }}>
                  {myBranchName}
                </div>
              )}
            </div>
          </div>
          {clan.data?.clanCode && (
            <div className="feed-clan-code-box">
              <span>Mã gia phả</span>
              <strong>{clan.data.clanCode}</strong>
            </div>
          )}
        </div>

        <nav className="feed-nav-card" aria-label="Lối tắt nhanh">
          <Link to="/tree" className="feed-nav-item">
            <span className="feed-nav-icon" aria-hidden="true">
              <Network size={18} />
            </span>
            <span>Cây gia phả trực quan</span>
          </Link>
          <Link to="/profiles" className="feed-nav-item">
            <span className="feed-nav-icon" aria-hidden="true">
              <Users size={18} />
            </span>
            <span>Hồ sơ thành viên</span>
          </Link>
          <Link to="/branches" className="feed-nav-item">
            <span className="feed-nav-icon" aria-hidden="true">
              <FolderTree size={18} />
            </span>
            <span>Quản lý chi phái</span>
          </Link>
          <Link to="/relationships" className="feed-nav-item">
            <span className="feed-nav-icon" aria-hidden="true">
              <Link2 size={18} />
            </span>
            <span>Quan hệ &amp; Sơ đồ đời</span>
          </Link>
          <Link to="/update-requests" className="feed-nav-item">
            <span className="feed-nav-icon" aria-hidden="true">
              <FileEdit size={18} />
            </span>
            <span>Đề nghị cập nhật phả hệ</span>
          </Link>
          {canReviewJoinRequests && (
            <Link to="/join-requests" className="feed-nav-item">
              <span className="feed-nav-icon" aria-hidden="true">
                <UserCheck size={18} />
              </span>
              <span>Quản lý gia nhập</span>
            </Link>
          )}
          {showAuditLink && (
            <Link to="/audit-logs" className="feed-nav-item">
              <span className="feed-nav-icon" aria-hidden="true">
                <ClipboardList size={18} />
              </span>
              <span>Nhật ký hoạt động</span>
            </Link>
          )}
          <Link to="/account" className="feed-nav-item">
            <span className="feed-nav-icon" aria-hidden="true">
              <Shield size={18} />
            </span>
            <span>Bảo mật tài khoản</span>
          </Link>
        </nav>
      </aside>

      {/* Center Column: Clan Banner, Stories, Composer & Family Feed */}
      <section className="feed-main" aria-label="Bảng tin gia tộc">
        <div className="feed-clan-banner">
          <div>
            <h1>{clan.data?.name ?? 'Bảng tin Gia tộc'}</h1>
            <p>
              Không gian chia sẻ nội bộ của gia đình · Mọi thay đổi phả hệ đi qua quy trình phê
              duyệt.
            </p>
          </div>
          <Link to="/tree" className="ui-btn ui-btn--secondary ui-btn--md">
            <Network size={17} aria-hidden="true" />
            Xem Cây gia phả
          </Link>
        </div>

        {/* Stories 24h Strip (Demo highlights) */}
        {isMockMode() && visibleStories.length > 0 && (
          <div className="stories-strip" aria-label="Khoảnh khắc gia đình trong 24 giờ">
            {visibleStories.map((story) => (
              <button
                key={story.id}
                type="button"
                className="story-card"
                onClick={() =>
                  setActiveLightbox({
                    title: `${story.authorName} · ${formatRelativeTime(story.createdAt)}`,
                    image: story.image,
                    caption: story.caption,
                  })
                }
              >
                <img src={story.image} alt={story.caption} />
                <div className="story-card-scrim">
                  <span className="story-card-avatar" aria-hidden="true">
                    {story.authorInitials}
                  </span>
                  <span className="story-card-name">{story.authorName}</span>
                </div>
              </button>
            ))}
          </div>
        )}

        {/* Post Composer (UC-19) */}
        <form className="feed-composer" onSubmit={onPublishPost}>
          <div className="feed-composer-top">
            <Avatar
              src={user?.avatarUrl ?? user?.portraitUrl ?? null}
              fallbackText={authorInitials}
              size="md"
              decorative
            />
            <textarea
              className="feed-composer-textarea"
              aria-label="Viết chia sẻ với gia đình"
              placeholder="Chia sẻ tin vui, lịch họp mặt hoặc kỷ niệm gia đình..."
              value={composerText}
              onChange={(e) => setComposerText(e.target.value)}
              disabled={createPostMutation.isPending}
            />
          </div>

          <div className="feed-composer-footer">
            <label className="feed-scope-select">
              <Lock size={14} aria-hidden="true" />
              <span>Phạm vi:</span>
              <select
                aria-label="Phạm vi hiển thị bài viết"
                value={composerScope}
                onChange={(e) => setComposerScope(e.target.value as FeedPostScope)}
              >
                <option value="TOAN_HO">Toàn gia tộc</option>
                <option value="TRONG_CHI">Chi của tôi</option>
              </select>
            </label>

            <Button
              type="submit"
              size="sm"
              isLoading={createPostMutation.isPending}
              disabled={!composerText.trim()}
            >
              <Send size={15} aria-hidden="true" />
              Đăng bài
            </Button>
          </div>
        </form>

        {/* Scope Filter Tabs */}
        <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
          <div className="feed-filter-tabs" role="tablist" aria-label="Lọc bài viết theo phạm vi">
            {(
              [
                ['ALL', 'Tất cả'],
                ['TOAN_HO', 'Toàn gia tộc'],
                ['TRONG_CHI', 'Chi của tôi'],
                ['SAVED', 'Đã lưu'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={scopeFilter === key}
                className={`feed-filter-pill${scopeFilter === key ? ' active' : ''}`}
                onClick={() => setScopeFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>

          {isMockMode() && (
            <span className="badge badge-muted">
              <Sparkles size={13} aria-hidden="true" />
              Dữ liệu trải nghiệm
            </span>
          )}
        </div>

        {/* Feed Posts List (UC-20, UC-21) */}
        {feedQuery.isLoading ? (
          <Spinner />
        ) : feedQuery.isError ? (
          <div role="alert" className="alert alert-error stack-sm">
            <span>{formatFeedError(feedQuery.error)}</span>
            <div>
              <Button size="sm" variant="secondary" onClick={() => void feedQuery.refetch()}>
                Thử tải lại
              </Button>
            </div>
          </div>
        ) : visiblePosts.length === 0 ? (
          <div className="card" style={{ textAlign: 'center', color: 'var(--text-secondary)' }}>
            {scopeFilter === 'SAVED'
              ? 'Bạn chưa lưu bài viết nào. Bấm nút Lưu bài để xem lại sau.'
              : 'Chưa có bài viết nào trong phạm vi này. Hãy chia sẻ tin đầu tiên cùng gia đình!'}
          </div>
        ) : (
          <>
            {visiblePosts.map((post) => {
              const ScopeIcon = SCOPE_META[post.scope].icon;
              const commentsVisible = Boolean(openComments[post.id]);
              const myReaction = post.myReaction;
              const isSaved = savedPostIds.has(post.id);
              const ActiveReactionIcon = myReaction ? REACTION_ICONS[myReaction] : Heart;

              return (
                <article key={post.id} className="feed-post">
                  <div className="feed-post-header">
                    <div className="feed-post-author">
                      <Avatar
                        src={post.author?.avatarUrl ?? null}
                        name={post.authorName}
                        size="md"
                        decorative
                      />
                      <div style={{ minWidth: 0 }}>
                        <div className="feed-post-name">{post.authorName}</div>
                        <div className="feed-post-meta">
                          <span>{formatRelativeTime(new Date(post.createdAt).getTime())}</span>
                          {post.branchName && (
                            <>
                              <span>·</span>
                              <span>{post.branchName}</span>
                            </>
                          )}
                          {post.pinned && (
                            <>
                              <span>·</span>
                              <span
                                style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}
                              >
                                <Pin size={12} aria-hidden="true" />
                                Đã ghim
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <span className="badge badge-brand">
                      <ScopeIcon size={13} aria-hidden="true" />
                      {SCOPE_META[post.scope].label}
                    </span>
                  </div>

                  {post.content && <p className="feed-post-body">{post.content}</p>}

                  {post.images && post.images.length > 0 && (
                    <div className="post-images-grid">
                      {post.images.map((url, idx) => (
                        <button
                          key={idx}
                          type="button"
                          className="post-image-btn"
                          onClick={() =>
                            setActiveLightbox({
                              title: `Ảnh của ${post.authorName}`,
                              image: url,
                              caption: post.content,
                            })
                          }
                        >
                          <img
                            src={url}
                            alt={`Ảnh ${idx + 1} trong bài viết của ${post.authorName}`}
                          />
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="feed-post-stats">
                    <span>
                      {post.reactionCount > 0 ? `${post.reactionCount} cảm xúc` : 'Chưa có cảm xúc'}
                    </span>
                    <span>{post.commentCount} bình luận</span>
                  </div>

                  <div className="feed-post-actions feed-post-actions--3">
                    <div
                      className="reaction-wrap"
                      onBlur={(e) => {
                        if (!e.currentTarget.contains(e.relatedTarget)) {
                          setOpenReactionPostId(null);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') setOpenReactionPostId(null);
                      }}
                    >
                      <button
                        type="button"
                        className={`feed-action-btn${myReaction ? ' is-active' : ''}`}
                        style={{ width: '100%' }}
                        aria-expanded={openReactionPostId === post.id}
                        disabled={reactionMutation.isPending}
                        onClick={() =>
                          setOpenReactionPostId((prev) => (prev === post.id ? null : post.id))
                        }
                      >
                        <ActiveReactionIcon
                          size={17}
                          aria-hidden="true"
                          fill={myReaction === 'LOVE' ? 'currentColor' : 'none'}
                        />
                        <span>{myReaction ? REACTION_LABELS[myReaction] : 'Cảm xúc'}</span>
                      </button>

                      {openReactionPostId === post.id && (
                        <div className="reaction-popover" role="group" aria-label="Chọn cảm xúc">
                          {(Object.keys(REACTION_LABELS) as FeedReactionKind[]).map((key) => {
                            const RIcon = REACTION_ICONS[key];
                            return (
                              <button
                                key={key}
                                type="button"
                                className="reaction-chip"
                                aria-pressed={myReaction === key}
                                onClick={() => {
                                  setOpenReactionPostId(null);
                                  reactionMutation.mutate({ postId: post.id, kind: key });
                                }}
                              >
                                <RIcon size={14} aria-hidden="true" />
                                <span>{REACTION_LABELS[key]}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      className="feed-action-btn"
                      aria-expanded={commentsVisible}
                      onClick={() =>
                        setOpenComments((prev) => ({ ...prev, [post.id]: !prev[post.id] }))
                      }
                    >
                      <MessageCircle size={17} aria-hidden="true" />
                      <span>Bình luận</span>
                    </button>

                    <button
                      type="button"
                      className={`feed-action-btn${isSaved ? ' is-active' : ''}`}
                      aria-pressed={isSaved}
                      onClick={() => onToggleSave(post.id)}
                    >
                      <Bookmark
                        size={17}
                        aria-hidden="true"
                        fill={isSaved ? 'currentColor' : 'none'}
                      />
                      <span>{isSaved ? 'Đã lưu' : 'Lưu bài'}</span>
                    </button>
                  </div>

                  {commentsVisible && (
                    <PostCommentsPanel
                      postId={post.id}
                      onCommentAdded={() => {
                        void queryClient.invalidateQueries({ queryKey: ['feed', 'posts'] });
                      }}
                    />
                  )}
                </article>
              );
            })}

            {feedQuery.hasNextPage && scopeFilter !== 'SAVED' && (
              <div style={{ textAlign: 'center' }}>
                <Button
                  variant="secondary"
                  isLoading={feedQuery.isFetchingNextPage}
                  onClick={() => void feedQuery.fetchNextPage()}
                >
                  Xem thêm bài viết
                </Button>
              </div>
            )}
          </>
        )}
      </section>

      {/* Right Sidebar: Live Genealogy Overview & Privacy Status */}
      <aside className="feed-sidebar feed-sidebar--right" aria-label="Tổng quan gia phả">
        <div className="card stack-sm" style={{ padding: 16 }}>
          <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
            <h2 className="card-title" style={{ marginBottom: 0 }}>
              Tổng quan Gia phả
            </h2>
            <span className={`badge ${health.isError ? 'badge-danger' : 'badge-success'}`}>
              {health.isLoading
                ? 'Đang kiểm tra'
                : health.isError
                  ? 'Chưa kết nối'
                  : 'Đang hoạt động'}
            </span>
          </div>

          <div className="feed-stat-list">
            <div className="feed-stat-row">
              <span>Tổng hồ sơ phả hệ</span>
              <strong>{allProfiles.length}</strong>
            </div>
            <div className="feed-stat-row">
              <span>Còn sống / Đã mất</span>
              <strong>
                {aliveCount} / {deceasedCount}
                {removedCount > 0 ? ` (+${removedCount})` : ''}
              </strong>
            </div>
            <div className="feed-stat-row">
              <span>Số chi phái</span>
              <strong>{branches.data?.items.length ?? 0}</strong>
            </div>
            <div className="feed-stat-row">
              <span>Quan hệ phả hệ</span>
              <strong>{relationships.data?.length ?? 0}</strong>
            </div>
            <div className="feed-stat-row">
              <span>Số đời trên cây</span>
              <strong>{maxGeneration || '—'}</strong>
            </div>
          </div>

          <div className="stack-sm" style={{ marginTop: 6 }}>
            <Link to="/profiles" className="ui-btn ui-btn--secondary ui-btn--sm ui-btn--full">
              Tra cứu hồ sơ thành viên
            </Link>
            <Link to="/update-requests" className="ui-btn ui-btn--ghost ui-btn--sm ui-btn--full">
              Đề nghị cập nhật gia phả
            </Link>
            {showAuditLink && (
              <Link to="/audit-logs" className="ui-btn ui-btn--ghost ui-btn--sm ui-btn--full">
                Xem nhật ký hoạt động
              </Link>
            )}
          </div>
        </div>

        <div className="card stack-sm" style={{ padding: 16 }}>
          <div className="row-wrap" style={{ gap: 8 }}>
            <Lock size={16} color="var(--brand-primary)" aria-hidden="true" />
            <h2 className="card-title" style={{ marginBottom: 0, fontSize: '0.95rem' }}>
              Quyền riêng tư gia tộc
            </h2>
          </div>
          <p className="page-subtitle" style={{ marginTop: 0, fontSize: '0.84rem' }}>
            Không gian khép kín, không công khai ra ngoài. Bài viết chỉ hiển thị trong gia tộc hoặc
            chi phái được phép.
          </p>
        </div>
      </aside>

      {/* Photo & Story Lightbox */}
      <Modal
        isOpen={Boolean(activeLightbox)}
        onClose={() => setActiveLightbox(null)}
        title={activeLightbox?.title ?? 'Xem ảnh'}
        footer={
          <Button variant="secondary" onClick={() => setActiveLightbox(null)}>
            Đóng
          </Button>
        }
      >
        {activeLightbox && (
          <div className="stack-sm">
            <img
              src={activeLightbox.image}
              alt={activeLightbox.caption ?? activeLightbox.title}
              className="lightbox-image"
            />
            {activeLightbox.caption && (
              <p style={{ fontSize: '0.92rem', color: 'var(--text-secondary)' }}>
                {activeLightbox.caption}
              </p>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
