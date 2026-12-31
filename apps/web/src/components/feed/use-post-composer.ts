import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { isMockMode } from '../../lib/api';
import {
  feedApi,
  type FeedPostCategory,
  type FeedPostScope,
  type FeedPostView,
} from '../../lib/feed-api';
import { useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import {
  ALLOWED_VIDEO_TYPES,
  mediaApi,
  UploadAbortedError,
  validatePostMediaFile,
} from '../../lib/media-api';
import { useToast } from '../ui';
import { invalidateFeedCaches } from './feed-cache';
import { formatFeedError } from './feed-labels';
import { extractMentionedProfileIds } from './use-mention-picker';

export const MAX_COMPOSER_MEDIA_ITEMS = 10;
export const MAX_COMPOSER_VIDEOS = 1;
export const MAX_COMPOSER_CAPTION_LENGTH = 300;

export interface ComposerMediaDraft {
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

export interface ComposerNoticeItem {
  fileName?: string;
  message: string;
  params?: Record<string, string | number>;
}

export function usePostComposer(
  options: { onPosted?: (post: FeedPostView) => void; isDialogOpen?: boolean } = {},
) {
  const { onPosted, isDialogOpen = true } = options;
  const queryClient = useQueryClient();
  const toast = useToast();
  const t = useT();
  const onPostedRef = useRef(onPosted);
  onPostedRef.current = onPosted;
  const isDialogOpenRef = useRef(isDialogOpen);
  isDialogOpenRef.current = isDialogOpen;
  const tRef = useRef(t);
  tRef.current = t;

  const [content, setContent] = useState('');
  const [scope, setScope] = useState<FeedPostScope>('TOAN_HO');
  const [category, setCategory] = useState<FeedPostCategory>('KHONG_CHUYEN_MUC');
  const [media, setMedia] = useState<ComposerMediaDraft[]>([]);
  const [mediaNotices, setMediaNotices] = useState<ComposerNoticeItem[]>([]);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const mediaRef = useRef<ComposerMediaDraft[]>([]);
  const uploadControllersRef = useRef<Map<string, AbortController>>(new Map());

  useEffect(() => {
    mediaRef.current = media;
  }, [media]);

  useEffect(() => {
    const controllers = uploadControllersRef.current;
    return () => {
      for (const controller of controllers.values()) {
        controller.abort();
      }
      controllers.clear();
      for (const item of mediaRef.current) {
        if (item.previewUrl?.startsWith('blob:')) {
          URL.revokeObjectURL(item.previewUrl);
        }
      }
    };
  }, []);

  const isUploadingMedia = media.some((item) => item.status === 'uploading');
  const hasMediaError = media.some((item) => item.status === 'error');
  const hasDraft = Boolean(content.trim() || media.length > 0);

  const startMediaUpload = useCallback((localId: string, file: File) => {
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
          setMedia((prev) =>
            prev.map((item) => (item.localId === localId ? { ...item, progress: pct } : item)),
          );
        },
        controller.signal,
      )
      .then((uploaded) => {
        uploadControllersRef.current.delete(localId);
        if (!mediaRef.current.some((item) => item.localId === localId)) {
          if (!isMockMode()) {
            void mediaApi.deleteMedia(uploaded.id).catch(() => {});
          }
          return;
        }
        setMedia((prev) =>
          prev.map((item) =>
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
          ),
        );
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
          uploadErr instanceof TypeError ||
          (uploadErr instanceof Error && uploadErr.message === 'Failed to fetch')
            ? formatFeedError(uploadErr)
            : uploadErr instanceof Error && uploadErr.message
              ? uploadErr.message
              : 'Không thể tải tệp lên. Vui lòng thử lại.';
        setMedia((prev) =>
          prev.map((item) =>
            item.localId === localId ? { ...item, status: 'error', error: msg } : item,
          ),
        );
      });
  }, []);

  const onSelectMedia = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(e.target.files ?? []);
      e.target.value = '';
      if (files.length === 0) return;
      setMediaNotices([]);

      const currentCount = mediaRef.current.length;
      let currentVideos = mediaRef.current.filter((m) => m.kind === 'VIDEO').length;
      let remainingSlots = MAX_COMPOSER_MEDIA_ITEMS - currentCount;
      const notices: ComposerNoticeItem[] = [];

      if (remainingSlots <= 0) {
        setMediaNotices([
          {
            message: 'Mỗi bài viết tối đa {max} tệp đính kèm.',
            params: { max: MAX_COMPOSER_MEDIA_ITEMS },
          },
        ]);
        return;
      }

      for (const file of files) {
        if (remainingSlots <= 0) {
          notices.push({
            message: 'Đã đạt giới hạn tối đa {max} tệp đính kèm.',
            params: { max: MAX_COMPOSER_MEDIA_ITEMS },
          });
          break;
        }
        const err = validatePostMediaFile(file);
        if (err) {
          notices.push({ fileName: file.name, message: err });
          continue;
        }
        const isVideo = (ALLOWED_VIDEO_TYPES as readonly string[]).includes(file.type);
        if (isVideo) {
          if (currentVideos >= MAX_COMPOSER_VIDEOS) {
            notices.push({
              message: 'Mỗi bài viết chỉ hỗ trợ tối đa {max} video.',
              params: { max: MAX_COMPOSER_VIDEOS },
            });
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
        setMedia((prev) => [...prev, draft]);
        startMediaUpload(localId, file);
      }

      if (notices.length > 0) {
        setMediaNotices(notices);
      }
    },
    [startMediaUpload],
  );

  const onRetryMedia = useCallback(
    (localId: string) => {
      const target = mediaRef.current.find((item) => item.localId === localId);
      if (!target || target.status !== 'error') return;
      setMedia((prev) =>
        prev.map((item) =>
          item.localId === localId
            ? { ...item, status: 'uploading', progress: 0, error: undefined }
            : item,
        ),
      );
      startMediaUpload(localId, target.file);
    },
    [startMediaUpload],
  );

  const onMoveMedia = useCallback((localId: string, delta: -1 | 1) => {
    setMedia((prev) => {
      const idx = prev.findIndex((item) => item.localId === localId);
      if (idx < 0) return prev;
      const nextIdx = idx + delta;
      if (nextIdx < 0 || nextIdx >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(idx, 1);
      next.splice(nextIdx, 0, moved);
      return next;
    });
  }, []);

  const onRemoveMedia = useCallback((localId: string) => {
    const controller = uploadControllersRef.current.get(localId);
    if (controller) {
      controller.abort();
      uploadControllersRef.current.delete(localId);
    }
    const target = mediaRef.current.find((item) => item.localId === localId);
    setMedia((prev) => prev.filter((item) => item.localId !== localId));
    if (target?.previewUrl?.startsWith('blob:')) {
      URL.revokeObjectURL(target.previewUrl);
    }
    if (target?.mediaId && !isMockMode()) {
      void mediaApi.deleteMedia(target.mediaId).catch(() => {});
    }
  }, []);

  const onUpdateCaption = useCallback((localId: string, caption: string) => {
    setMedia((prev) =>
      prev.map((entry) => (entry.localId === localId ? { ...entry, caption } : entry)),
    );
  }, []);

  const createPostMutation = useMutation({
    mutationFn: () => {
      const readyMedia = mediaRef.current
        .filter((item) => item.status === 'ready' && item.mediaId)
        .map((item, idx) => ({
          mediaId: item.mediaId!,
          sortOrder: idx,
          ...(item.caption.trim() ? { caption: item.caption.trim() } : {}),
        }));
      const trimmedContent = content.trim();
      const mentionedProfileIds = extractMentionedProfileIds(trimmedContent);
      return feedApi.createPost({
        content: trimmedContent,
        scope,
        category,
        ...(mentionedProfileIds.length > 0 ? { mentionedProfileIds } : {}),
        ...(readyMedia.length > 0 ? { mediaItems: readyMedia } : {}),
      });
    },
    onMutate: () => {
      setSubmitError(null);
    },
    onSuccess: (createdPost) => {
      for (const item of mediaRef.current) {
        if (item.previewUrl?.startsWith('blob:')) {
          URL.revokeObjectURL(item.previewUrl);
        }
      }
      setContent('');
      setCategory('KHONG_CHUYEN_MUC');
      setMedia([]);
      setMediaNotices([]);
      setSubmitError(null);
      toast.show('success', t('Đã đăng bài'));
      invalidateFeedCaches(queryClient);
      onPostedRef.current?.(createdPost);
    },
    onError: (err) => {
      const formatted = formatFeedError(err);
      setSubmitError(formatted);
      if (!isDialogOpenRef.current) {
        toast.show('error', translateServerMessage(tRef.current, formatted));
      }
    },
  });

  const canSubmit =
    !createPostMutation.isPending &&
    Boolean(content.trim()) &&
    !isUploadingMedia &&
    !hasMediaError;

  const submit = useCallback(() => {
    if (
      createPostMutation.isPending ||
      !content.trim() ||
      isUploadingMedia ||
      hasMediaError
    ) {
      return;
    }
    createPostMutation.mutate();
  }, [createPostMutation, content, isUploadingMedia, hasMediaError]);

  const syncScopeIfEmpty = useCallback((nextScope: FeedPostScope) => {
    if (!content.trim() && mediaRef.current.length === 0) {
      setScope(nextScope);
    }
  }, [content]);

  return {
    content,
    setContent,
    scope,
    setScope,
    category,
    setCategory,
    media,
    mediaNotices,
    clearMediaNotices: useCallback(() => setMediaNotices([]), []),
    submitError,
    clearSubmitError: useCallback(() => setSubmitError(null), []),
    isUploadingMedia,
    hasMediaError,
    isSubmitting: createPostMutation.isPending,
    hasDraft,
    canSubmit,
    onSelectMedia,
    onRetryMedia,
    onMoveMedia,
    onRemoveMedia,
    onUpdateCaption,
    submit,
    syncScopeIfEmpty,
  };
}

export type PostComposerState = ReturnType<typeof usePostComposer>;
