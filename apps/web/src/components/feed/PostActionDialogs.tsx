import { useEffect, useId, useState, type FormEvent } from 'react';
import {
  FEED_POST_CATEGORIES,
  type FeedPostCategory,
  type FeedPostScope,
  type FeedPostView,
} from '../../lib/feed-api';
import { useT } from '../../lib/i18n';
import { Button, Dialog, FormField } from '../ui';
import { getCategoryOptionLabel, getScopeOptionLabel } from './feed-labels';
import { renderTextWithMentions } from './PostContentRenderer';

export interface EditPostDialogProps {
  post: FeedPostView | null;
  isSubmitting: boolean;
  onClose: () => void;
  onSubmit: (payload: { content: string; category: FeedPostCategory }) => void;
}

export function EditPostDialog({ post, isSubmitting, onClose, onSubmit }: EditPostDialogProps) {
  const t = useT();
  const contentId = useId();
  const categoryId = useId();
  const [content, setContent] = useState('');
  const [category, setCategory] = useState<FeedPostCategory>('KY_NIEM_GIA_DINH');

  useEffect(() => {
    if (!post) return;
    setContent(post.content ?? '');
    const matchCat = FEED_POST_CATEGORIES.includes(post.category as FeedPostCategory)
      ? (post.category as FeedPostCategory)
      : 'KY_NIEM_GIA_DINH';
    setCategory(matchCat);
  }, [post]);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = content.trim();
    if (!trimmed || isSubmitting) return;
    onSubmit({ content: trimmed, category });
  }

  return (
    <Dialog
      isOpen={Boolean(post)}
      onClose={onClose}
      title={t('Chỉnh sửa bài viết')}
      size="md"
      footer={
        <>
          <Button type="button" variant="secondary" disabled={isSubmitting} onClick={onClose}>
            {t('Hủy')}
          </Button>
          <Button
            type="submit"
            form="edit-post-form"
            variant="primary"
            isLoading={isSubmitting}
            disabled={!content.trim() || isSubmitting}
          >
            {t('Lưu thay đổi')}
          </Button>
        </>
      }
    >
      <form id="edit-post-form" className="fd-compose-form" onSubmit={handleSubmit}>
        <FormField label={t('Chuyên mục')} htmlFor={categoryId}>
          <select
            id={categoryId}
            className="select-input"
            value={category}
            disabled={isSubmitting}
            onChange={(e) => setCategory(e.target.value as FeedPostCategory)}
          >
            {FEED_POST_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {getCategoryOptionLabel(cat, t)}
              </option>
            ))}
          </select>
        </FormField>

        <FormField label={t('Nội dung')} htmlFor={contentId}>
          <textarea
            id={contentId}
            className="fd-compose-textarea"
            rows={5}
            value={content}
            disabled={isSubmitting}
            onChange={(e) => setContent(e.target.value)}
          />
        </FormField>
      </form>
    </Dialog>
  );
}

export type ModeratePostAction = 'hide' | 'delete';

export interface ModeratePostDialogProps {
  target: { post: FeedPostView; action: ModeratePostAction; requireReason: boolean } | null;
  isSubmitting: boolean;
  onClose: () => void;
  onConfirm: (reason?: string) => void;
}

export function ModeratePostDialog({
  target,
  isSubmitting,
  onClose,
  onConfirm,
}: ModeratePostDialogProps) {
  const t = useT();
  const reasonId = useId();
  const [reason, setReason] = useState('');

  useEffect(() => {
    setReason('');
  }, [target]);

  if (!target) return null;

  const isHide = target.action === 'hide';
  const title = isHide ? t('Ẩn bài viết') : t('Xóa bài viết');
  const trimmedReason = reason.trim();
  const canConfirm = !isSubmitting && (!target.requireReason || trimmedReason.length > 0);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!canConfirm) return;
    onConfirm(trimmedReason || undefined);
  }

  return (
    <Dialog
      isOpen={Boolean(target)}
      onClose={onClose}
      title={title}
      size="md"
      footer={
        <>
          <Button type="button" variant="secondary" disabled={isSubmitting} onClick={onClose}>
            {t('Hủy')}
          </Button>
          <Button
            type="submit"
            form="moderate-post-form"
            variant="danger"
            isLoading={isSubmitting}
            disabled={!canConfirm}
          >
            {isHide ? t('Xác nhận ẩn') : t('Xác nhận xóa')}
          </Button>
        </>
      }
    >
      <form id="moderate-post-form" className="fd-compose-form" onSubmit={handleSubmit}>
        <p className="fd-modal-desc">
          {isHide
            ? t('Bài viết sẽ được ẩn khỏi bảng tin dòng họ và ghi lại trong nhật ký.')
            : t('Bạn có chắc muốn xóa bài viết này khỏi bảng tin?')}
        </p>
        {target.requireReason && (
          <FormField label={t('Lý do (bắt buộc)')} htmlFor={reasonId}>
            <textarea
              id={reasonId}
              className="fd-compose-textarea"
              rows={3}
              maxLength={500}
              value={reason}
              disabled={isSubmitting}
              placeholder={t('Nhập lý do kiểm duyệt…')}
              onChange={(e) => setReason(e.target.value)}
            />
          </FormField>
        )}
      </form>
    </Dialog>
  );
}

export interface SharePostDialogProps {
  post: FeedPostView | null;
  branchName?: string | null;
  isSubmitting: boolean;
  onClose: () => void;
  onSubmit: (payload: { message?: string; scope: FeedPostScope; branchId?: string }) => void;
}

export function SharePostDialog({
  post,
  branchName,
  isSubmitting,
  onClose,
  onSubmit,
}: SharePostDialogProps) {
  const t = useT();
  const messageId = useId();
  const scopeId = useId();
  const [message, setMessage] = useState('');
  const [scope, setScope] = useState<FeedPostScope>('TOAN_HO');

  useEffect(() => {
    if (!post) return;
    setMessage('');
    setScope(post.scope);
  }, [post]);

  if (!post) return null;

  const lockedToBranch = post.scope === 'TRONG_CHI';

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (isSubmitting) return;
    const effectiveScope = lockedToBranch ? 'TRONG_CHI' : scope;
    onSubmit({
      message: message.trim() || undefined,
      scope: effectiveScope,
      ...(effectiveScope === 'TRONG_CHI' && post?.branchId ? { branchId: post.branchId } : {}),
    });
  }

  return (
    <Dialog
      isOpen={Boolean(post)}
      onClose={onClose}
      title={t('Chia sẻ bài viết')}
      size="md"
      footer={
        <>
          <Button type="button" variant="secondary" disabled={isSubmitting} onClick={onClose}>
            {t('Hủy')}
          </Button>
          <Button
            type="submit"
            form="share-post-form"
            variant="primary"
            isLoading={isSubmitting}
            disabled={isSubmitting}
          >
            {t('Chia sẻ')}
          </Button>
        </>
      }
    >
      <form id="share-post-form" className="fd-compose-form" onSubmit={handleSubmit}>
        <FormField label={t('Ai xem được')} htmlFor={scopeId}>
          <select
            id={scopeId}
            className="select-input"
            value={lockedToBranch ? 'TRONG_CHI' : scope}
            disabled={isSubmitting || lockedToBranch}
            onChange={(e) => setScope(e.target.value as FeedPostScope)}
          >
            {!lockedToBranch && (
              <option value="TOAN_HO">{getScopeOptionLabel('TOAN_HO', branchName, t)}</option>
            )}
            <option value="TRONG_CHI">
              {getScopeOptionLabel('TRONG_CHI', post.branchName ?? branchName, t)}
            </option>
          </select>
        </FormField>

        {lockedToBranch && (
          <p className="fd-modal-desc">
            {t('Bài viết nội bộ chi chỉ có thể chia sẻ trong cùng chi.')}
          </p>
        )}

        <FormField label={t('Lời nhắn kèm theo (không bắt buộc)')} htmlFor={messageId}>
          <textarea
            id={messageId}
            className="fd-compose-textarea"
            rows={3}
            value={message}
            disabled={isSubmitting}
            placeholder={t('Viết đôi lời khi chia sẻ…')}
            onChange={(e) => setMessage(e.target.value)}
          />
        </FormField>

        <div className="fd-embed fd-embed--share">
          <p className="fd-embed-meta">{post.authorName}</p>
          {post.content && <p className="fd-embed-desc">{renderTextWithMentions(post.content)}</p>}
        </div>
      </form>
    </Dialog>
  );
}
