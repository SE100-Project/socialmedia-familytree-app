import { useCallback, useRef, useState } from 'react';
import type { FeedPostView, FeedReactionKind } from '../../lib/feed-api';
import { useT } from '../../lib/i18n';
import { Dialog } from '../ui';
import { PostCard } from './PostCard';
import { PostCommentsPanel } from './PostCommentsPanel';
import type { LightboxItem, PostEmbedRendererRegistry } from './PostContentRenderer';
import './feed.css';

export interface PostDialogProps {
  post: FeedPostView | null;
  onClose: () => void;
  isOwn: boolean;
  isSaved: boolean;
  reactionPending: boolean;
  embedRenderers?: PostEmbedRendererRegistry;
  meAccountId?: string | null;
  meAvatarUrl?: string | null;
  meName?: string | null;
  onReact: (kind: FeedReactionKind | null) => void;
  onToggleSave: () => void;
  onOpenPhoto: (items: LightboxItem[], index: number) => void;
  onCommentAdded: () => void;
  onMediaLoaded?: (key: string) => void;
  onMediaError?: (key: string) => void;
}

export function PostDialog({
  post,
  onClose,
  isOwn,
  isSaved,
  reactionPending,
  embedRenderers,
  meAccountId,
  meAvatarUrl,
  meName,
  onReact,
  onToggleSave,
  onOpenPhoto,
  onCommentAdded,
  onMediaLoaded,
  onMediaError,
}: PostDialogProps) {
  const t = useT();
  const [composerSlot, setComposerSlot] = useState<HTMLDivElement | null>(null);
  const commentInputRef = useRef<HTMLInputElement | null>(null);

  const focusCommentInput = useCallback(() => {
    commentInputRef.current?.focus();
  }, []);

  return (
    <Dialog
      isOpen={Boolean(post)}
      onClose={onClose}
      title={post ? t('Bài của {name}', { name: post.authorName }) : ''}
      size="lg"
      footer={<div ref={setComposerSlot} className="fd-cmt-slot" />}
    >
      {post && (
        <>
          <PostCard
            post={post}
            variant="dialog"
            isOwn={isOwn}
            isSaved={isSaved}
            reactionPending={reactionPending}
            embedRenderers={embedRenderers}
            onReact={onReact}
            onOpenComments={focusCommentInput}
            onToggleSave={onToggleSave}
            onOpenPhoto={onOpenPhoto}
            onMediaLoaded={onMediaLoaded}
            onMediaError={onMediaError}
          />
          <PostCommentsPanel
            postId={post.id}
            postStatus={post.status}
            composerSlot={composerSlot}
            composerInputRef={commentInputRef}
            meAccountId={meAccountId}
            meAvatarUrl={meAvatarUrl}
            meName={meName}
            onCommentAdded={onCommentAdded}
          />
        </>
      )}
    </Dialog>
  );
}
