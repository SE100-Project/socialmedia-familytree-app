import {
  ArrowLeft,
  ArrowRight,
  Image,
  ImagePlus,
  RotateCcw,
  Video,
  X,
} from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, type FormEvent } from 'react';
import {
  FEED_POST_CATEGORIES,
  type FeedPostCategory,
  type FeedPostScope,
} from '../../lib/feed-api';
import { useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { Avatar, Button, Dialog, FormField } from '../ui';
import { getCategoryOptionLabel, getScopeOptionLabel } from './feed-labels';
import { formatDurationBadge } from './PostContentRenderer';
import { useMentionPicker } from './use-mention-picker';
import {
  MAX_COMPOSER_CAPTION_LENGTH,
  MAX_COMPOSER_MEDIA_ITEMS,
  type PostComposerState,
} from './use-post-composer';
import './feed.css';

export interface PostComposerDialogProps {
  isOpen: boolean;
  onClose: () => void;
  composer: PostComposerState;
  authorName: string;
  authorAvatarUrl?: string | null;
  authorFallbackText?: string;
  branchName?: string | null;
  autoPickMedia?: boolean;
  onAutoPickHandled?: () => void;
}

export function PostComposerDialog({
  isOpen,
  onClose,
  composer,
  authorName,
  authorAvatarUrl,
  authorFallbackText,
  branchName,
  autoPickMedia = false,
  onAutoPickHandled,
}: PostComposerDialogProps) {
  const t = useT();
  const scopeId = useId();
  const categoryId = useId();
  const contentId = useId();
  const mentionListId = useId();

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const mediaInputRef = useRef<HTMLInputElement>(null);

  const mentionPicker = useMentionPicker({
    value: composer.content,
    onChange: composer.setContent,
    scope: composer.scope,
    enabled: isOpen && !composer.isSubmitting,
  });

  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el || !isOpen) return;
    el.style.height = 'auto';
    const nextHeight = Math.min(320, Math.max(104, el.scrollHeight));
    el.style.height = `${nextHeight}px`;
  }, [composer.content, isOpen]);

  useEffect(() => {
    if (!isOpen || !autoPickMedia) return;
    onAutoPickHandled?.();
    const timer = window.setTimeout(() => {
      mediaInputRef.current?.click();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [isOpen, autoPickMedia, onAutoPickHandled]);

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    composer.submit();
  }

  const submitLabel = composer.isUploadingMedia
    ? t('Đang tải tệp...')
    : composer.hasMediaError
      ? t('Có tệp lỗi')
      : t('Đăng bài');

  const mediaNoticeText = composer.mediaNotices
    .map((item) => {
      const msg = item.params
        ? t(item.message, item.params)
        : translateServerMessage(t, item.message);
      return item.fileName ? `${item.fileName}: ${msg}` : msg;
    })
    .join(' ');

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title={t('Viết bài')}
      size="md"
      initialFocusRef={textareaRef}
      footer={
        <>
          <Button
            type="button"
            variant="secondary"
            className="fd-compose-later"
            onClick={onClose}
          >
            {t('Để sau')}
          </Button>
          <Button
            type="button"
            variant="primary"
            isLoading={composer.isSubmitting}
            disabled={!composer.canSubmit}
            title={
              composer.hasMediaError
                ? t('Vui lòng thử lại hoặc gỡ các tệp lỗi trước khi đăng bài')
                : undefined
            }
            onClick={composer.submit}
          >
            {submitLabel}
          </Button>
        </>
      }
    >
      <form className="fd-compose-form" onSubmit={onSubmit}>
        <div className="fd-compose-author">
          <Avatar
            src={authorAvatarUrl ?? null}
            name={authorName}
            fallbackText={authorFallbackText}
            size={48}
            tone="hoe"
            decorative
          />
          <span className="fd-compose-author-name">{authorName}</span>
        </div>

        <div className="fd-compose-selects">
          <FormField label={t('Ai xem được')} htmlFor={scopeId}>
            <select
              id={scopeId}
              className="select-input"
              value={composer.scope}
              disabled={composer.isSubmitting}
              onChange={(e) => composer.setScope(e.target.value as FeedPostScope)}
            >
              <option value="TOAN_HO">{getScopeOptionLabel('TOAN_HO', branchName, t)}</option>
              <option value="TRONG_CHI">{getScopeOptionLabel('TRONG_CHI', branchName, t)}</option>
            </select>
          </FormField>

          <FormField label={t('Chuyên mục')} htmlFor={categoryId}>
            <select
              id={categoryId}
              className="select-input"
              value={composer.category}
              disabled={composer.isSubmitting}
              onChange={(e) => composer.setCategory(e.target.value as FeedPostCategory)}
            >
              {FEED_POST_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {getCategoryOptionLabel(cat, t)}
                </option>
              ))}
            </select>
          </FormField>
        </div>

        <FormField label={t('Nội dung')} htmlFor={contentId}>
          <div className="fd-mention-wrap">
            <textarea
              id={contentId}
              ref={textareaRef}
              className="fd-compose-textarea"
              value={composer.content}
              disabled={composer.isSubmitting}
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={mentionPicker.isOpen}
              aria-controls={mentionPicker.isOpen ? mentionListId : undefined}
              aria-activedescendant={
                mentionPicker.isOpen && mentionPicker.candidates[mentionPicker.activeIndex]
                  ? `${mentionListId}-opt-${mentionPicker.activeIndex}`
                  : undefined
              }
              onChange={(e) => {
                composer.setContent(e.target.value);
                mentionPicker.handleCursorChange(e.target.value, e.target.selectionStart);
              }}
              onClick={(e) =>
                mentionPicker.handleCursorChange(e.currentTarget.value, e.currentTarget.selectionStart)
              }
              onKeyDown={mentionPicker.handleKeyDown}
            />
            {mentionPicker.isOpen && (
              <div
                id={mentionListId}
                className="fd-mention-menu"
                role="listbox"
                aria-label={t('Gợi ý nhắc tên')}
              >
                {mentionPicker.isLoading && mentionPicker.candidates.length === 0 ? (
                  <div className="fd-mention-empty">{t('Đang tìm thành viên…')}</div>
                ) : (
                  mentionPicker.candidates.map((candidate, idx) => {
                    const isActive = idx === mentionPicker.activeIndex;
                    return (
                      <button
                        key={candidate.profileId}
                        id={`${mentionListId}-opt-${idx}`}
                        type="button"
                        role="option"
                        aria-selected={isActive}
                        className={`fd-mention-item${isActive ? ' is-active' : ''}`}
                        onMouseEnter={() => mentionPicker.setActiveIndex(idx)}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => mentionPicker.selectCandidate(candidate)}
                      >
                        <span className="fd-mention-name">{candidate.fullName}</span>
                        {(candidate.branchName || candidate.generation != null) && (
                          <span className="fd-mention-meta">
                            {[
                              candidate.generation != null
                                ? t('Đời {generation}', { generation: candidate.generation })
                                : null,
                              candidate.branchName,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        )}
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </div>
        </FormField>

        {mediaNoticeText && (
          <div role="alert" className="fd-compose-alert">
            <span className="fd-compose-alert-text">{mediaNoticeText}</span>
            <button
              type="button"
              className="fd-compose-alert-close"
              aria-label={t('Đóng thông báo lỗi tệp')}
              onClick={composer.clearMediaNotices}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        )}

        <input
          ref={mediaInputRef}
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp,video/mp4,video/webm"
          className="visually-hidden"
          tabIndex={-1}
          aria-hidden="true"
          aria-label={t('Chọn ảnh hoặc video đính kèm')}
          onChange={composer.onSelectMedia}
        />

        {composer.media.length === 0 ? (
          <button
            type="button"
            className="fd-compose-pick-btn"
            disabled={composer.isSubmitting}
            onClick={() => mediaInputRef.current?.click()}
          >
            <Image size={20} className="fd-compose-pick-icon" aria-hidden="true" />
            <span>{t('Ảnh hoặc video')}</span>
          </button>
        ) : (
          <div
            className="fd-compose-media-grid"
            aria-label={t('Danh sách ảnh và video đính kèm')}
          >
            {composer.media.map((item, idx) => {
              const durationLabel = formatDurationBadge(item.durationSec);
              return (
                <div key={item.localId} className="fd-compose-media-item">
                  <div className="fd-compose-media-tile">
                    {item.previewUrl ? (
                      item.kind === 'VIDEO' ? (
                        <video src={item.previewUrl} muted preload="metadata" playsInline />
                      ) : (
                        <img src={item.previewUrl} alt={item.fileName} />
                      )
                    ) : (
                      <div className="fd-compose-media-fallback">{item.fileName}</div>
                    )}

                    <button
                      type="button"
                      className="fd-compose-media-remove"
                      aria-label={
                        item.status === 'uploading'
                          ? t('Hủy tải lên {name}', { name: item.fileName })
                          : t('Gỡ {name}', { name: item.fileName })
                      }
                      title={item.status === 'uploading' ? t('Hủy tải lên') : t('Gỡ tệp')}
                      onClick={() => composer.onRemoveMedia(item.localId)}
                    >
                      <X size={16} aria-hidden="true" />
                    </button>

                    {item.kind === 'VIDEO' && (
                      <span className="fd-compose-media-badge">
                        <Video size={12} aria-hidden="true" />
                        {durationLabel ?? t('Video')}
                      </span>
                    )}

                    {composer.media.length > 1 && (
                      <div
                        className="fd-compose-media-order"
                        role="group"
                        aria-label={t('Sắp xếp thứ tự tệp')}
                      >
                        <button
                          type="button"
                          className="fd-compose-order-btn"
                          aria-label={t('Di chuyển {name} lên trước', { name: item.fileName })}
                          title={t('Di chuyển lên trước')}
                          disabled={idx === 0 || composer.isSubmitting}
                          onClick={() => composer.onMoveMedia(item.localId, -1)}
                        >
                          <ArrowLeft size={14} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="fd-compose-order-btn"
                          aria-label={t('Di chuyển {name} ra sau', { name: item.fileName })}
                          title={t('Di chuyển ra sau')}
                          disabled={idx === composer.media.length - 1 || composer.isSubmitting}
                          onClick={() => composer.onMoveMedia(item.localId, 1)}
                        >
                          <ArrowRight size={14} aria-hidden="true" />
                        </button>
                      </div>
                    )}
                  </div>

                  {item.status === 'uploading' && (
                    <div className="fd-compose-progress-wrap">
                      <div
                        className="fd-compose-progress-track"
                        role="progressbar"
                        aria-valuenow={item.progress}
                        aria-valuemin={0}
                        aria-valuemax={100}
                      >
                        <div
                          className="fd-compose-progress-bar"
                          style={{ transform: `scaleX(${item.progress / 100})` }}
                        />
                      </div>
                      <span className="fd-compose-progress-pct">{item.progress}%</span>
                    </div>
                  )}

                  {item.status === 'error' ? (
                    <div className="fd-compose-media-error">
                      <span>
                        {translateServerMessage(t, item.error ?? 'Tải lên thất bại')}
                      </span>
                      <button
                        type="button"
                        className="fd-compose-retry-btn"
                        onClick={() => composer.onRetryMedia(item.localId)}
                      >
                        <RotateCcw size={12} aria-hidden="true" />
                        <span>{t('Thử lại')}</span>
                      </button>
                    </div>
                  ) : item.status === 'ready' ? (
                    <input
                      type="text"
                      className="fd-compose-caption"
                      maxLength={MAX_COMPOSER_CAPTION_LENGTH}
                      placeholder={t('Chú thích')}
                      aria-label={t('Chú thích cho {name}', { name: item.fileName })}
                      value={item.caption}
                      disabled={composer.isSubmitting}
                      onChange={(e) => composer.onUpdateCaption(item.localId, e.target.value)}
                    />
                  ) : null}
                </div>
              );
            })}

            {composer.media.length < MAX_COMPOSER_MEDIA_ITEMS && (
              <button
                type="button"
                className="fd-compose-add-tile"
                disabled={composer.isSubmitting}
                onClick={() => mediaInputRef.current?.click()}
              >
                <ImagePlus size={24} aria-hidden="true" />
                <span>{t('Thêm ảnh')}</span>
              </button>
            )}
          </div>
        )}

        {composer.submitError && (
          <div role="alert" className="fd-compose-alert">
            <span className="fd-compose-alert-text">
              {translateServerMessage(t, composer.submitError)}
            </span>
          </div>
        )}
      </form>
    </Dialog>
  );
}
