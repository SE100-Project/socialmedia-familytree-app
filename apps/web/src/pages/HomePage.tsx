import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  FileEdit,
  FolderTree,
  Heart,
  ImagePlus,
  Link2,
  Lock,
  MessageCircle,
  Network,
  Pin,
  RotateCcw,
  Send,
  Shield,
  Smile,
  Sparkles,
  Tag,
  ThumbsUp,
  UserCheck,
  Users,
  Video,
  X,
} from 'lucide-react';
import { ChangeEvent, FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  applyOptimisticReaction,
  PostCommentsPanel,
} from '../components/feed/PostCommentsPanel';
import {
  formatDurationBadge,
  PostContentRenderer,
  type LightboxItem,
  type PostEmbedRendererRegistry,
} from '../components/feed/PostContentRenderer';
import { Avatar, Button, Modal, Spinner, Tabs, tabPanelProps, useToast } from '../components/ui';
import { ApiError, api, isMockMode } from '../lib/api';
import {
  FEED_POST_CATEGORIES,
  FEED_POST_CATEGORY_LABELS,
  feedApi,
  type FeedPostCategory,
  type FeedPostScope,
  type FeedPostView,
  type FeedReactionKind,
} from '../lib/feed-api';
import { genealogyApi, type PaginatedResult } from '../lib/genealogy-api';
import { profileDetailApi } from '../lib/profile-detail-api';
import {
  ALLOWED_VIDEO_TYPES,
  mediaApi,
  UploadAbortedError,
  validatePostMediaFile,
} from '../lib/media-api';
import {
  canViewAuditLogs,
  formatRoleLabel,
  getManagedBranchIds,
  isClanHead,
  useMe,
} from '../lib/me';
import { formatRelativeTime, REACTION_LABELS, type FamilyStory } from '../lib/feed-format';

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

const MAX_COMPOSER_MEDIA_ITEMS = 10;
const MAX_COMPOSER_VIDEOS = 1;
// Presigned URL media có hạn 30 phút -> làm mới định kỳ sau 20 phút
export const FEED_SIGNED_URL_STALE_TIME_MS = 20 * 60 * 1000;
const MIN_FEED_REFETCH_INTERVAL_MS = 1_000;
export const FEED_ERROR_RETRY_BASE_MS = 60 * 1000;
export const FEED_ERROR_RETRY_MAX_MS = 5 * 60 * 1000;
const MAX_MEDIA_ERROR_REFETCHES = 2;
const MEDIA_ERROR_REFETCH_COOLDOWN_MS = 3_000;

export type FeedPostsPage = PaginatedResult<FeedPostView> & {
  fetchedAt: number;
};

export function getRemainingSignedUrlMs(
  data: InfiniteData<FeedPostsPage, string | undefined> | undefined,
  now = Date.now(),
  ttlMs = FEED_SIGNED_URL_STALE_TIME_MS,
): number {
  const pages = data?.pages;
  if (!pages || pages.length === 0) return ttlMs;
  let oldestFetchedAt = Infinity;
  for (const page of pages) {
    if (typeof page.fetchedAt === 'number' && page.fetchedAt < oldestFetchedAt) {
      oldestFetchedAt = page.fetchedAt;
    }
  }
  if (!Number.isFinite(oldestFetchedAt)) return ttlMs;
  const elapsed = Math.max(0, now - oldestFetchedAt);
  return Math.max(0, ttlMs - elapsed);
}

export function getFeedSignedUrlStaleTime(
  data: InfiniteData<FeedPostsPage, string | undefined> | undefined,
  dataUpdatedAt: number,
  now = Date.now(),
  ttlMs = FEED_SIGNED_URL_STALE_TIME_MS,
): number {
  const remaining = getRemainingSignedUrlMs(data, now, ttlMs);
  if (remaining <= 0) return 0;
  const sinceDataUpdated = dataUpdatedAt > 0 ? Math.max(0, now - dataUpdatedAt) : 0;
  return sinceDataUpdated + remaining;
}

export function getFeedRefetchIntervalMs(
  data: InfiniteData<FeedPostsPage, string | undefined> | undefined,
  options?: { isError?: boolean; consecutiveErrors?: number; now?: number; ttlMs?: number },
): number {
  if (options?.isError) {
    const attempts = Math.max(1, options.consecutiveErrors ?? 1);
    const backoff = FEED_ERROR_RETRY_BASE_MS * 2 ** (attempts - 1);
    return Math.min(FEED_ERROR_RETRY_MAX_MS, backoff);
  }
  const remaining = getRemainingSignedUrlMs(data, options?.now, options?.ttlMs);
  return remaining > 0 ? remaining : MIN_FEED_REFETCH_INTERVAL_MS;
}

interface ComposerMediaDraft {
  localId: string;
  file: File;
  fileName: string;
  kind: 'IMAGE' | 'VIDEO';
  previewUrl: string | null;
  progress: number;
  status: 'uploading' | 'ready' | 'error';
  error?: string;
  mediaId?: string;
  durationSec?: number | null;
  caption: string;
}

function formatFeedError(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return 'Không thể thực hiện thao tác trên bảng tin. Vui lòng thử lại.';
}

export function HomePage({ embedRenderers }: { embedRenderers?: PostEmbedRendererRegistry } = {}) {
  const { user } = useMe();
  const toast = useToast();
  const queryClient = useQueryClient();
  const canReviewJoinRequests = isClanHead(user) || getManagedBranchIds(user).length > 0;
  const showAuditLink = canViewAuditLogs(user);

  const [stories, setStories] = useState<FamilyStory[]>([]);

  useEffect(() => {
    if (import.meta.env.VITE_USE_MOCK !== 'true') return;
    let cancelled = false;
    void import('../mocks/social').then(({ activeStories, createInitialStories }) => {
      if (!cancelled) {
        setStories(activeStories(createInitialStories(), Date.now()));
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);
  const [composerText, setComposerText] = useState('');
  const [composerScope, setComposerScope] = useState<FeedPostScope>('TOAN_HO');
  const [composerCategory, setComposerCategory] = useState<FeedPostCategory>('KY_NIEM_GIA_DINH');
  const [composerMedia, setComposerMedia] = useState<ComposerMediaDraft[]>([]);
  const [composerMediaNotice, setComposerMediaNotice] = useState<string | null>(null);
  const mediaInputRef = useRef<HTMLInputElement>(null);
  const [loadMoreSentinel, setLoadMoreSentinel] = useState<HTMLDivElement | null>(null);
  const composerMediaRef = useRef<ComposerMediaDraft[]>([]);
  const uploadControllersRef = useRef<Map<string, AbortController>>(new Map());
  const mediaErrorRetryCountsRef = useRef<Map<string, number>>(new Map());
  const lastMediaErrorRefetchAtRef = useRef(0);
  const consecutiveFeedErrorsRef = useRef<Record<string, number>>({});
  const [scopeFilter, setScopeFilter] = useState<'ALL' | 'SAVED' | FeedPostScope>('ALL');
  const savedStorageKey = `gp_saved_posts_${user?.id ?? 'anon'}`;
  const [savedPostIds, setSavedPostIds] = useState<ReadonlySet<string>>(() => {
    try {
      const raw = localStorage.getItem(savedStorageKey);
      if (!raw) return new Set();
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed)
        ? new Set(parsed.filter((id): id is string => typeof id === 'string'))
        : new Set();
    } catch {
      return new Set();
    }
  });
  useEffect(() => {
    try {
      const raw = localStorage.getItem(savedStorageKey);
      if (!raw) {
        setSavedPostIds(new Set());
        return;
      }
      const parsed: unknown = JSON.parse(raw);
      setSavedPostIds(
        Array.isArray(parsed)
          ? new Set(parsed.filter((id): id is string => typeof id === 'string'))
          : new Set(),
      );
    } catch {
      setSavedPostIds(new Set());
    }
  }, [savedStorageKey]);
  const [openComments, setOpenComments] = useState<Record<string, boolean>>({});
  const [openReactionPostId, setOpenReactionPostId] = useState<string | null>(null);
  const [activeLightbox, setActiveLightbox] = useState<{
    postId?: string;
    title: string;
    items: LightboxItem[];
    index: number;
  } | null>(null);

  useEffect(() => {
    composerMediaRef.current = composerMedia;
  }, [composerMedia]);

  useEffect(() => {
    const controllers = uploadControllersRef.current;
    return () => {
      for (const controller of controllers.values()) {
        controller.abort();
      }
      controllers.clear();
      for (const item of composerMediaRef.current) {
        if (item.previewUrl?.startsWith('blob:')) {
          URL.revokeObjectURL(item.previewUrl);
        }
      }
    };
  }, []);

  useEffect(() => {
    if (!activeLightbox || activeLightbox.items.length <= 1) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') {
        setActiveLightbox((prev) =>
          prev
            ? { ...prev, index: (prev.index - 1 + prev.items.length) % prev.items.length }
            : prev,
        );
      } else if (e.key === 'ArrowRight') {
        setActiveLightbox((prev) =>
          prev ? { ...prev, index: (prev.index + 1) % prev.items.length } : prev,
        );
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeLightbox]);

  const health = useQuery({
    queryKey: ['health'],
    queryFn: () => api<{ status: string }>('/health'),
  });
  const clan = useQuery({
    queryKey: ['clan', 'current'],
    queryFn: () => genealogyApi.getCurrentClan(),
  });
  const clanStats = useQuery({
    queryKey: ['clan', 'stats'],
    queryFn: () => genealogyApi.getClanStats(),
  });
  const myProfileQuery = useQuery({
    queryKey: ['profile-detail', user?.profileId],
    queryFn: () =>
      profileDetailApi.getProfileDetail(user!.profileId!, {
        profileId: user!.profileId,
      }),
    enabled: Boolean(user?.profileId),
  });

  const apiScopeParam =
    scopeFilter === 'TOAN_HO' || scopeFilter === 'TRONG_CHI' ? scopeFilter : 'ALL';

  const feedQuery = useInfiniteQuery({
    queryKey: ['feed', 'posts', apiScopeParam],
    queryFn: async ({ pageParam }): Promise<FeedPostsPage> => {
      try {
        const page = await feedApi.listPosts({
          scope: apiScopeParam,
          cursor: pageParam,
          limit: 10,
        });
        consecutiveFeedErrorsRef.current[apiScopeParam] = 0;
        return { ...page, fetchedAt: Date.now() };
      } catch (err) {
        consecutiveFeedErrorsRef.current[apiScopeParam] =
          (consecutiveFeedErrorsRef.current[apiScopeParam] ?? 0) + 1;
        throw err;
      }
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    staleTime: (query) =>
      getFeedSignedUrlStaleTime(query.state.data, query.state.dataUpdatedAt),
    refetchInterval: (query) =>
      getFeedRefetchIntervalMs(query.state.data, {
        isError: query.state.status === 'error',
        consecutiveErrors: consecutiveFeedErrorsRef.current[apiScopeParam] ?? 1,
      }),
    refetchOnWindowFocus: true,
    refetchOnMount: (query) =>
      Date.now() - query.state.dataUpdatedAt > 30_000 ? 'always' : true,
  });

  const requestFeedMediaRefresh = useCallback(
    (mediaKey: string) => {
      if (feedQuery.isFetching) return;
      const attempts = mediaErrorRetryCountsRef.current.get(mediaKey) ?? 0;
      if (attempts >= MAX_MEDIA_ERROR_REFETCHES) return;
      const now = Date.now();
      if (now - lastMediaErrorRefetchAtRef.current < MEDIA_ERROR_REFETCH_COOLDOWN_MS) {
        return;
      }
      mediaErrorRetryCountsRef.current.set(mediaKey, attempts + 1);
      lastMediaErrorRefetchAtRef.current = now;
      void feedQuery.refetch();
    },
    [feedQuery],
  );

  const markFeedMediaLoaded = useCallback((mediaKey: string) => {
    mediaErrorRetryCountsRef.current.delete(mediaKey);
  }, []);

  const isUploadingComposerMedia = composerMedia.some((item) => item.status === 'uploading');
  const hasComposerMediaError = composerMedia.some((item) => item.status === 'error');

  const createPostMutation = useMutation({
    mutationFn: () => {
      const readyMedia = composerMedia
        .filter((item) => item.status === 'ready' && item.mediaId)
        .map((item, idx) => ({
          mediaId: item.mediaId!,
          sortOrder: idx,
          ...(item.caption.trim() ? { caption: item.caption.trim() } : {}),
        }));
      return feedApi.createPost({
        content: composerText.trim(),
        scope: composerScope,
        category: composerCategory,
        ...(readyMedia.length > 0 ? { mediaItems: readyMedia } : {}),
      });
    },
    onSuccess: (createdPost) => {
      for (const item of composerMedia) {
        if (item.previewUrl?.startsWith('blob:')) {
          URL.revokeObjectURL(item.previewUrl);
        }
      }
      setComposerText('');
      setComposerCategory('KY_NIEM_GIA_DINH');
      setComposerMedia([]);
      setComposerMediaNotice(null);
      // Nếu đang đứng ở tab lọc khác phạm vi bài vừa đăng (ví dụ đang ở tab "Chi của tôi" nhưng đăng "Toàn gia tộc"),
      // tự động chuyển tab để người dùng thấy ngay bài vừa đăng.
      if (
        scopeFilter === 'SAVED' ||
        (scopeFilter !== 'ALL' && scopeFilter !== createdPost.scope)
      ) {
        setScopeFilter(createdPost.scope);
      }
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
    onMutate: async ({ postId, kind }) => {
      await queryClient.cancelQueries({ queryKey: ['feed', 'posts'] });
      const previousEntries = queryClient.getQueriesData<
        InfiniteData<FeedPostsPage, string | undefined>
      >({ queryKey: ['feed', 'posts'] });
      queryClient.setQueriesData<InfiniteData<FeedPostsPage, string | undefined>>(
        { queryKey: ['feed', 'posts'] },
        (old) => {
          if (!old) return old;
          return {
            ...old,
            pages: old.pages.map((page) => ({
              ...page,
              items: page.items.map((post) => {
                if (post.id !== postId) return post;
                const optimistic = applyOptimisticReaction(post, kind);
                return { ...post, ...optimistic };
              }),
            })),
          };
        },
      );
      return { previousEntries };
    },
    onSuccess: (result) => {
      queryClient.setQueriesData<InfiniteData<FeedPostsPage, string | undefined>>(
        { queryKey: ['feed', 'posts'] },
        (old) => {
          if (!old) return old;
          return {
            ...old,
            pages: old.pages.map((page) => ({
              ...page,
              items: page.items.map((post) =>
                post.id === result.postId
                  ? {
                      ...post,
                      myReaction: result.myReaction,
                      reactionCount: result.reactionCount,
                      reactionCounts: result.reactionCounts,
                    }
                  : post,
              ),
            })),
          };
        },
      );
    },
    onError: (err, _vars, context) => {
      if (context?.previousEntries) {
        for (const [key, snapshot] of context.previousEntries) {
          queryClient.setQueryData(key, snapshot);
        }
      }
      toast.show('error', formatFeedError(err));
    },
  });

  const myProfile = myProfileQuery.data ?? null;
  const myBranchName = myProfile?.branchName ?? null;

  const authorDisplay =
    myProfile?.displayName ??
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
  const visibleStories = stories;

  const loadedPosts: FeedPostView[] = useMemo(
    () => feedQuery.data?.pages.flatMap((page) => page.items) ?? [],
    [feedQuery.data],
  );

  const loadedPostIds = useMemo(
    () => new Set(loadedPosts.map((post) => post.id)),
    [loadedPosts],
  );

  const unloadedSavedCount = useMemo(() => {
    let count = 0;
    for (const id of savedPostIds) {
      if (!loadedPostIds.has(id)) count += 1;
    }
    return count;
  }, [savedPostIds, loadedPostIds]);

  const visiblePosts =
    scopeFilter === 'SAVED' ? loadedPosts.filter((post) => savedPostIds.has(post.id)) : loadedPosts;

  const { hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = feedQuery;

  // Cuộn vô hạn tự động (F2-04): tải trang kế tiếp khi người dùng cuộn gần cuối danh sách.
  // Dùng callback ref (`loadMoreSentinel`) để observer luôn gắn đúng cả khi `feedQuery` tải xong trước `clan`/`profiles`.
  useEffect(() => {
    if (
      !loadMoreSentinel ||
      scopeFilter === 'SAVED' ||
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
  }, [
    loadMoreSentinel,
    scopeFilter,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    fetchNextPage,
  ]);

  function startMediaUpload(localId: string, file: File) {
    const prevController = uploadControllersRef.current.get(localId);
    if (prevController) {
      prevController.abort();
    }
    const controller = new AbortController();
    uploadControllersRef.current.set(localId, controller);

    void mediaApi
      .uploadPostMedia(
        file,
        (pct) => {
          setComposerMedia((prev) =>
            prev.map((item) => (item.localId === localId ? { ...item, progress: pct } : item)),
          );
        },
        controller.signal,
      )
      .then((uploaded) => {
        uploadControllersRef.current.delete(localId);
        setComposerMedia((prev) => {
          const exists = prev.some((item) => item.localId === localId);
          if (!exists) {
            if (!isMockMode()) {
              void mediaApi.deleteMedia(uploaded.id).catch(() => {});
            }
            return prev;
          }
          return prev.map((item) =>
            item.localId === localId
              ? {
                  ...item,
                  status: 'ready',
                  progress: 100,
                  error: undefined,
                  mediaId: uploaded.id,
                  durationSec: uploaded.durationSec,
                }
              : item,
          );
        });
      })
      .catch((uploadErr) => {
        uploadControllersRef.current.delete(localId);
        if (
          uploadErr instanceof UploadAbortedError ||
          (uploadErr instanceof Error && uploadErr.name === 'AbortError')
        ) {
          return;
        }
        const msg =
          uploadErr instanceof Error && uploadErr.message
            ? uploadErr.message
            : 'Không thể tải tệp lên. Vui lòng thử lại.';
        setComposerMedia((prev) =>
          prev.map((item) =>
            item.localId === localId ? { ...item, status: 'error', error: msg } : item,
          ),
        );
      });
  }

  function onSelectPostMedia(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;
    setComposerMediaNotice(null);

    const currentCount = composerMediaRef.current.length;
    let currentVideos = composerMediaRef.current.filter((m) => m.kind === 'VIDEO').length;
    let remainingSlots = MAX_COMPOSER_MEDIA_ITEMS - currentCount;
    const validationErrors: string[] = [];

    if (remainingSlots <= 0) {
      const msg = `Mỗi bài viết tối đa ${MAX_COMPOSER_MEDIA_ITEMS} tệp đính kèm.`;
      setComposerMediaNotice(msg);
      toast.show('error', msg);
      return;
    }

    for (const file of files) {
      if (remainingSlots <= 0) {
        const msg = `Đã đạt giới hạn tối đa ${MAX_COMPOSER_MEDIA_ITEMS} tệp đính kèm.`;
        validationErrors.push(msg);
        toast.show('error', msg);
        break;
      }
      const err = validatePostMediaFile(file);
      if (err) {
        const msg = `${file.name}: ${err}`;
        validationErrors.push(msg);
        toast.show('error', msg);
        continue;
      }
      const isVideo = (ALLOWED_VIDEO_TYPES as readonly string[]).includes(file.type);
      if (isVideo) {
        if (currentVideos >= MAX_COMPOSER_VIDEOS) {
          const msg = `Mỗi bài viết chỉ hỗ trợ tối đa ${MAX_COMPOSER_VIDEOS} video.`;
          validationErrors.push(msg);
          toast.show('error', msg);
          continue;
        }
        currentVideos++;
      }
      remainingSlots--;

      const localId = `draft-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const previewUrl =
        typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
          ? URL.createObjectURL(file)
          : null;

      const draft: ComposerMediaDraft = {
        localId,
        file,
        fileName: file.name,
        kind: isVideo ? 'VIDEO' : 'IMAGE',
        previewUrl,
        progress: 0,
        status: 'uploading',
        caption: '',
      };
      setComposerMedia((prev) => [...prev, draft]);
      startMediaUpload(localId, file);
    }

    if (validationErrors.length > 0) {
      setComposerMediaNotice(validationErrors.join(' '));
    }
  }

  function onRetryComposerMedia(localId: string) {
    const target = composerMediaRef.current.find((item) => item.localId === localId);
    if (!target || target.status !== 'error') return;
    setComposerMedia((prev) =>
      prev.map((item) =>
        item.localId === localId
          ? { ...item, status: 'uploading', progress: 0, error: undefined }
          : item,
      ),
    );
    startMediaUpload(localId, target.file);
  }

  function onMoveComposerMedia(localId: string, delta: -1 | 1) {
    setComposerMedia((prev) => {
      const idx = prev.findIndex((item) => item.localId === localId);
      if (idx < 0) return prev;
      const nextIdx = idx + delta;
      if (nextIdx < 0 || nextIdx >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(idx, 1);
      next.splice(nextIdx, 0, moved);
      return next;
    });
  }

  function onRemoveComposerMedia(localId: string) {
    const controller = uploadControllersRef.current.get(localId);
    if (controller) {
      controller.abort();
      uploadControllersRef.current.delete(localId);
    }
    const target = composerMediaRef.current.find((item) => item.localId === localId);
    setComposerMedia((prev) => prev.filter((item) => item.localId !== localId));
    if (target?.previewUrl?.startsWith('blob:')) {
      URL.revokeObjectURL(target.previewUrl);
    }
    if (target?.mediaId && !isMockMode()) {
      void mediaApi.deleteMedia(target.mediaId).catch(() => {});
    }
  }

  function onPublishPost(e: FormEvent) {
    e.preventDefault();
    if (
      createPostMutation.isPending ||
      !composerText.trim() ||
      isUploadingComposerMedia ||
      hasComposerMediaError
    ) {
      return;
    }
    createPostMutation.mutate();
  }

  function onToggleSave(postId: string) {
    setSavedPostIds((prev) => {
      const next = new Set(prev);
      if (next.has(postId)) next.delete(postId);
      else next.add(postId);
      try {
        localStorage.setItem(savedStorageKey, JSON.stringify([...next]));
      } catch {
        // Bỏ qua nếu trình duyệt chặn localStorage
      }
      return next;
    });
  }

  function handleScopeFilterChange(key: 'ALL' | 'SAVED' | FeedPostScope) {
    setScopeFilter(key);
    // Chỉ đồng bộ phạm vi soạn bài theo tab khi ô soạn còn trống để tránh đổi nhầm phạm vi bài đang viết dở
    if (
      (key === 'TOAN_HO' || key === 'TRONG_CHI') &&
      !composerText.trim() &&
      composerMedia.length === 0
    ) {
      setComposerScope(key);
    }
  }

  if (clan.isLoading) {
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

        {/* Stories 24h Strip (Demo highlights — chỉ tải ở chế độ mock) */}
        {import.meta.env.VITE_USE_MOCK === 'true' && visibleStories.length > 0 && (
          <div className="stories-strip" aria-label="Khoảnh khắc gia đình trong 24 giờ">
            {visibleStories.map((story) => (
              <button
                key={story.id}
                type="button"
                className="story-card"
                onClick={() =>
                  setActiveLightbox({
                    title: `${story.authorName} · ${formatRelativeTime(story.createdAt)}`,
                    items: [{ url: story.image, caption: story.caption }],
                    index: 0,
                  })
                }
              >
                <img src={story.image} alt={story.caption} loading="lazy" />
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

          {composerMediaNotice && (
            <div role="alert" className="composer-validation-error">
              <span>{composerMediaNotice}</span>
              <button
                type="button"
                className="icon-btn icon-btn--sm"
                aria-label="Đóng thông báo lỗi tệp"
                onClick={() => setComposerMediaNotice(null)}
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>
          )}

          {composerMedia.length > 0 && (
            <div className="composer-media-list" aria-label="Danh sách ảnh và video đính kèm">
              {composerMedia.map((item, idx) => {
                const durationLabel = formatDurationBadge(item.durationSec);
                return (
                  <div key={item.localId} className="composer-media-item">
                    <div className="composer-media-preview">
                      {item.previewUrl ? (
                        item.kind === 'VIDEO' ? (
                          <video src={item.previewUrl} muted preload="metadata" playsInline />
                        ) : (
                          <img src={item.previewUrl} alt={item.fileName} />
                        )
                      ) : (
                        <div
                          style={{
                            width: '100%',
                            height: '100%',
                            display: 'grid',
                            placeItems: 'center',
                            color: '#e5e7eb',
                            fontSize: '0.75rem',
                            padding: 8,
                            textAlign: 'center',
                          }}
                        >
                          {item.fileName}
                        </div>
                      )}

                      <span className="composer-media-order" aria-label={`Thứ tự ${idx + 1}`}>
                        #{idx + 1}
                      </span>

                      <button
                        type="button"
                        className="draft-image-remove"
                        aria-label={
                          item.status === 'uploading'
                            ? `Hủy tải lên ${item.fileName}`
                            : `Gỡ ${item.fileName}`
                        }
                        title={item.status === 'uploading' ? 'Hủy tải lên' : 'Gỡ tệp'}
                        onClick={() => onRemoveComposerMedia(item.localId)}
                      >
                        <X size={14} aria-hidden="true" />
                      </button>

                      {composerMedia.length > 1 && (
                        <div className="composer-media-controls" role="group" aria-label="Sắp xếp thứ tự tệp">
                          <button
                            type="button"
                            className="composer-media-ctrl-btn"
                            aria-label={`Di chuyển ${item.fileName} lên trước`}
                            title="Di chuyển lên trước"
                            disabled={idx === 0 || createPostMutation.isPending}
                            onClick={() => onMoveComposerMedia(item.localId, -1)}
                          >
                            <ArrowLeft size={12} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            className="composer-media-ctrl-btn"
                            aria-label={`Di chuyển ${item.fileName} ra sau`}
                            title="Di chuyển ra sau"
                            disabled={
                              idx === composerMedia.length - 1 || createPostMutation.isPending
                            }
                            onClick={() => onMoveComposerMedia(item.localId, 1)}
                          >
                            <ArrowRight size={12} aria-hidden="true" />
                          </button>
                        </div>
                      )}

                      {item.kind === 'VIDEO' && (
                        <span className="composer-media-badge">
                          <Video size={12} aria-hidden="true" />
                          {durationLabel ?? 'Video'}
                        </span>
                      )}
                    </div>

                    {item.status === 'uploading' && (
                      <div className="composer-media-progress-row">
                        <div
                          className="composer-media-progress"
                          role="progressbar"
                          aria-valuenow={item.progress}
                          aria-valuemin={0}
                          aria-valuemax={100}
                        >
                          <div
                            className="composer-media-progress-bar"
                            style={{ width: `${item.progress}%` }}
                          />
                        </div>
                        <span className="composer-media-progress-pct">{item.progress}%</span>
                      </div>
                    )}

                    {item.status === 'error' ? (
                      <div className="composer-media-error">
                        <span>{item.error ?? 'Tải lên thất bại'}</span>
                        <button
                          type="button"
                          className="composer-media-retry-btn"
                          onClick={() => onRetryComposerMedia(item.localId)}
                        >
                          <RotateCcw size={12} aria-hidden="true" />
                          Thử lại
                        </button>
                      </div>
                    ) : (
                      <input
                        type="text"
                        className="composer-media-caption"
                        maxLength={300}
                        placeholder="Chú thích (tùy chọn)..."
                        aria-label={`Chú thích cho ${item.fileName}`}
                        value={item.caption}
                        disabled={createPostMutation.isPending}
                        onChange={(e) => {
                          const nextCaption = e.target.value;
                          setComposerMedia((prev) =>
                            prev.map((entry) =>
                              entry.localId === item.localId
                                ? { ...entry, caption: nextCaption }
                                : entry,
                            ),
                          );
                        }}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <div className="feed-composer-footer">
            <div className="feed-composer-tools">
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

              <label className="feed-scope-select">
                <Tag size={14} aria-hidden="true" />
                <span>Chuyên mục:</span>
                <select
                  aria-label="Chuyên mục bài viết"
                  value={composerCategory}
                  onChange={(e) => setComposerCategory(e.target.value as FeedPostCategory)}
                >
                  {FEED_POST_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {FEED_POST_CATEGORY_LABELS[cat]}
                    </option>
                  ))}
                </select>
              </label>

              <input
                ref={mediaInputRef}
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp,video/mp4,video/webm"
                className="visually-hidden"
                aria-label="Chọn ảnh hoặc video đính kèm"
                onChange={onSelectPostMedia}
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={
                  createPostMutation.isPending || composerMedia.length >= MAX_COMPOSER_MEDIA_ITEMS
                }
                onClick={() => mediaInputRef.current?.click()}
              >
                <ImagePlus size={15} aria-hidden="true" />
                Ảnh / Video
              </Button>
            </div>

            <Button
              type="submit"
              size="sm"
              isLoading={createPostMutation.isPending}
              disabled={
                createPostMutation.isPending ||
                !composerText.trim() ||
                isUploadingComposerMedia ||
                hasComposerMediaError
              }
              title={
                hasComposerMediaError
                  ? 'Vui lòng thử lại hoặc gỡ các tệp lỗi trước khi đăng bài'
                  : undefined
              }
            >
              <Send size={15} aria-hidden="true" />
              {isUploadingComposerMedia
                ? 'Đang tải tệp...'
                : hasComposerMediaError
                  ? 'Có tệp lỗi'
                  : 'Đăng bài'}
            </Button>
          </div>
        </form>

        {/* Scope Filter Tabs */}
        <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
          <Tabs
            idPrefix="home-feed-scope"
            label="Lọc bài viết theo phạm vi"
            tabs={[
              { id: 'ALL', label: 'Tất cả' },
              { id: 'TOAN_HO', label: 'Toàn gia tộc' },
              { id: 'TRONG_CHI', label: 'Chi của tôi' },
              { id: 'SAVED', label: 'Đã lưu' },
            ]}
            value={scopeFilter}
            onChange={handleScopeFilterChange}
          />

          {isMockMode() && (
            <span className="badge badge-muted">
              <Sparkles size={13} aria-hidden="true" />
              Dữ liệu trải nghiệm
            </span>
          )}
        </div>

        {/* Feed Posts List (UC-20, UC-21) */}
        <div className="stack-md" {...tabPanelProps('home-feed-scope', scopeFilter)}>
          {scopeFilter === 'SAVED' && (
            <p className="page-subtitle" style={{ margin: 0, fontSize: '0.82rem' }}>
              Lưu ý: Danh sách bài đã lưu hiện được lưu tạm trên trình duyệt này.
            </p>
          )}
          {feedQuery.isLoading ? (
            <Spinner />
          ) : feedQuery.isError && !feedQuery.data ? (
            <div role="alert" className="alert alert-error stack-sm">
              <span>{formatFeedError(feedQuery.error)}</span>
              <div>
                <Button size="sm" variant="secondary" onClick={() => void feedQuery.refetch()}>
                  Thử tải lại
                </Button>
              </div>
            </div>
          ) : visiblePosts.length === 0 ? (
            scopeFilter === 'SAVED' && savedPostIds.size > 0 ? (
              <div
                className="card stack-sm"
                style={{ textAlign: 'center', color: 'var(--text-secondary)', alignItems: 'center' }}
              >
                <p style={{ margin: 0 }}>
                  {feedQuery.hasNextPage
                    ? 'Các bài viết bạn đã lưu nằm ở những trang cũ hơn chưa tải tới.'
                    : 'Không tìm thấy bài viết đã lưu trong danh sách hiện có (có thể bài đã bị ẩn hoặc xóa).'}
                </p>
                {feedQuery.hasNextPage && (
                  <>
                    {feedQuery.isFetchNextPageError && (
                      <p
                        role="alert"
                        style={{
                          margin: 0,
                          fontSize: '0.85rem',
                          color: 'var(--danger, #b91c1c)',
                        }}
                      >
                        {formatFeedError(feedQuery.error)}
                      </p>
                    )}
                    <Button
                      variant="secondary"
                      isLoading={feedQuery.isFetchingNextPage}
                      onClick={() => void feedQuery.fetchNextPage()}
                    >
                      Tải thêm bài viết
                    </Button>
                  </>
                )}
              </div>
            ) : (
              <div className="card" style={{ textAlign: 'center', color: 'var(--text-secondary)' }}>
                {scopeFilter === 'SAVED'
                  ? 'Bạn chưa lưu bài viết nào. Bấm nút Lưu bài trên bất kỳ bài viết nào để xem lại sau.'
                  : 'Chưa có bài viết nào trong phạm vi này. Hãy chia sẻ tin đầu tiên cùng gia đình!'}
              </div>
            )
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

                  <PostContentRenderer
                    post={post}
                    embedRenderers={embedRenderers}
                    onOpenLightbox={(items, idx) =>
                      setActiveLightbox({
                        postId: post.id,
                        title: `Ảnh của ${post.authorName}`,
                        items,
                        index: idx,
                      })
                    }
                    onMediaLoaded={markFeedMediaLoaded}
                    onMediaError={requestFeedMediaRefresh}
                  />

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
                        disabled={
                          reactionMutation.isPending &&
                          reactionMutation.variables?.postId === post.id
                        }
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
                                  reactionMutation.mutate({
                                    postId: post.id,
                                    kind: myReaction === key ? null : key,
                                  });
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
                      postStatus={post.status}
                      onCommentAdded={() => {
                        queryClient.setQueriesData<
                          InfiniteData<FeedPostsPage, string | undefined>
                        >({ queryKey: ['feed', 'posts'] }, (old) => {
                          if (!old) return old;
                          return {
                            ...old,
                            pages: old.pages.map((page) => ({
                              ...page,
                              items: page.items.map((item) =>
                                item.id === post.id
                                  ? { ...item, commentCount: item.commentCount + 1 }
                                  : item,
                              ),
                            })),
                          };
                        });
                      }}
                    />
                  )}
                </article>
              );
            })}

            {feedQuery.hasNextPage &&
              (scopeFilter !== 'SAVED' || unloadedSavedCount > 0) && (
                <div
                  ref={scopeFilter !== 'SAVED' ? setLoadMoreSentinel : undefined}
                  className="stack-xs"
                  style={{ textAlign: 'center', alignItems: 'center' }}
                >
                  {feedQuery.isFetchNextPageError && (
                    <p
                      role="alert"
                      style={{
                        margin: 0,
                        fontSize: '0.85rem',
                        color: 'var(--danger, #b91c1c)',
                      }}
                    >
                      {formatFeedError(feedQuery.error)}
                    </p>
                  )}
                  <Button
                    variant="secondary"
                    isLoading={feedQuery.isFetchingNextPage}
                    onClick={() => void feedQuery.fetchNextPage()}
                  >
                    {scopeFilter === 'SAVED' ? 'Tải thêm bài viết' : 'Xem thêm bài viết'}
                  </Button>
                </div>
              )}
          </>
        )}
        </div>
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

          <div className="feed-stat-list" aria-busy={clanStats.isLoading}>
            {clanStats.isError ? (
              <div className="stack-xs" role="alert">
                <span className="page-subtitle" style={{ margin: 0, fontSize: '0.84rem' }}>
                  Không tải được thống kê gia phả.
                </span>
                <Button size="sm" variant="secondary" onClick={() => void clanStats.refetch()}>
                  Thử lại
                </Button>
              </div>
            ) : (
              <>
                <div className="feed-stat-row">
                  <span>Tổng hồ sơ phả hệ</span>
                  <strong>{clanStats.isLoading ? '…' : (clanStats.data?.totalProfiles ?? 0)}</strong>
                </div>
                <div className="feed-stat-row">
                  <span>Còn sống / Đã mất</span>
                  <strong>
                    {clanStats.isLoading
                      ? '…'
                      : `${clanStats.data?.aliveCount ?? 0} / ${clanStats.data?.deceasedCount ?? 0}${(clanStats.data?.removedCount ?? 0) > 0 ? ` (+${clanStats.data!.removedCount})` : ''}`}
                  </strong>
                </div>
                <div className="feed-stat-row">
                  <span>Số chi phái</span>
                  <strong>{clanStats.isLoading ? '…' : (clanStats.data?.branchCount ?? 0)}</strong>
                </div>
                <div className="feed-stat-row">
                  <span>Quan hệ phả hệ</span>
                  <strong>
                    {clanStats.isLoading ? '…' : (clanStats.data?.relationshipCount ?? 0)}
                  </strong>
                </div>
                <div className="feed-stat-row">
                  <span>Số đời trên cây</span>
                  <strong>
                    {clanStats.isLoading ? '…' : clanStats.data?.maxGeneration || '—'}
                  </strong>
                </div>
              </>
            )}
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
        {activeLightbox && (() => {
          const livePost = activeLightbox.postId
            ? loadedPosts.find((p) => p.id === activeLightbox.postId)
            : undefined;
          const liveItems: LightboxItem[] = livePost
            ? (livePost.media ?? []).length > 0
              ? (livePost.media ?? [])
                  .filter((m) => m.kind === 'IMAGE' && (m.url || m.thumbnailUrl))
                  .map((m) => ({
                    mediaKey: `${livePost.id}:${m.id}`,
                    url: (m.url ?? m.thumbnailUrl)!,
                    thumbUrl: (m.thumbnailUrl ?? m.url)!,
                    caption: m.caption ?? livePost.content,
                    title: `Ảnh của ${livePost.authorName}`,
                  }))
              : (livePost.images ?? []).map((url, imgIdx) => ({
                  mediaKey: `${livePost.id}:img-${imgIdx}`,
                  url,
                  thumbUrl: url,
                  caption: livePost.content,
                  title: `Ảnh của ${livePost.authorName}`,
                }))
            : activeLightbox.items;
          const items = liveItems.length > 0 ? liveItems : activeLightbox.items;
          const safeIndex = Math.min(activeLightbox.index, Math.max(0, items.length - 1));
          const current = items[safeIndex];
          const hasMultiple = items.length > 1;
          if (!current) return null;
          return (
            <div className="stack-sm">
              <div className="lightbox-stage">
                <img
                  src={current.url}
                  alt={current.caption ?? activeLightbox.title}
                  className="lightbox-image"
                  onLoad={() => {
                    if (current.mediaKey) markFeedMediaLoaded(current.mediaKey);
                  }}
                  onError={() => {
                    if (current.mediaKey) requestFeedMediaRefresh(current.mediaKey);
                  }}
                />
                {hasMultiple && (
                  <>
                    <button
                      type="button"
                      className="lightbox-nav lightbox-nav--prev"
                      aria-label="Ảnh trước"
                      onClick={() =>
                        setActiveLightbox((prev) =>
                          prev
                            ? {
                                ...prev,
                                index: (prev.index - 1 + items.length) % items.length,
                              }
                            : prev,
                        )
                      }
                    >
                      <ChevronLeft size={20} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="lightbox-nav lightbox-nav--next"
                      aria-label="Ảnh tiếp theo"
                      onClick={() =>
                        setActiveLightbox((prev) =>
                          prev ? { ...prev, index: (prev.index + 1) % items.length } : prev,
                        )
                      }
                    >
                      <ChevronRight size={20} aria-hidden="true" />
                    </button>
                  </>
                )}
              </div>
              {hasMultiple && (
                <div className="lightbox-counter">
                  Ảnh {safeIndex + 1} / {items.length}
                </div>
              )}
              {current.caption && (
                <p style={{ fontSize: '0.92rem', color: 'var(--text-secondary)' }}>
                  {current.caption}
                </p>
              )}
            </div>
          );
        })()}
      </Modal>
    </div>
  );
}
