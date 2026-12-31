import { Paperclip, Send, X } from 'lucide-react';
import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
} from 'react';
import { useT } from '../../lib/i18n';
import {
  CHAT_ATTACHMENT_ACCEPT,
  mediaApi,
  type MediaAssetView,
} from '../../lib/media-api';
import type { BlockStatus, MessageView } from '../../lib/messaging-api';
import { Button, useToast } from '../ui';

const MAX_ATTACHMENTS = 10;

export interface MessageComposerProps {
  disabledAdminOnly: boolean;
  blockStatus: BlockStatus | null;
  replyTo: MessageView | null;
  draft?: string;
  onDraftChange?: (value: string) => void;
  onCancelReply: () => void;
  onUnblock?: () => void;
  onSend: (payload: { content?: string; replyToId?: string; mediaAssetIds?: string[] }) => Promise<boolean>;
  onTypingStart: () => void;
  onTypingStop: () => void;
}

export function MessageComposer({
  disabledAdminOnly,
  blockStatus,
  replyTo,
  draft,
  onDraftChange,
  onCancelReply,
  onUnblock,
  onSend,
  onTypingStart,
  onTypingStop,
}: MessageComposerProps) {
  const t = useT();
  const { show } = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const dragDepthRef = useRef(0);
  const [content, setContent] = useState(draft ?? '');
  const [attachments, setAttachments] = useState<MediaAssetView[]>([]);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    if (!content) {
      el.style.height = '';
      return;
    }
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [content]);

  if (blockStatus?.isBlocked) {
    return (
      <div className="msg-composer">
        <div className="msg-composer-banner">
          <span>{t('Không thể gửi tin nhắn hoặc gọi cho người dùng này')}</span>
          {blockStatus.blockedByMe && onUnblock && (
            <Button size="sm" variant="secondary" onClick={onUnblock}>
              {t('Bỏ chặn')}
            </Button>
          )}
        </div>
      </div>
    );
  }

  if (disabledAdminOnly) {
    return (
      <div className="msg-composer">
        <div className="msg-composer-banner">
          <span>{t('Chỉ quản trị viên mới có thể gửi tin nhắn trong phòng này.')}</span>
        </div>
      </div>
    );
  }

  async function uploadFiles(files: File[]) {
    if (files.length === 0) return;

    const remaining = MAX_ATTACHMENTS - attachments.length;
    if (remaining <= 0) {
      show('error', t('Mỗi tin nhắn tối đa 10 tệp đính kèm'));
      return;
    }

    setUploading(true);
    try {
      for (const file of files.slice(0, remaining)) {
        const asset = await mediaApi.uploadChatAttachment(file);
        setAttachments((prev) => [...prev, asset]);
      }
    } catch (err) {
      show('error', (err as Error).message || t('Không tải lên được tệp đính kèm'));
    } finally {
      setUploading(false);
    }
  }

  async function handleFilesSelected(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    await uploadFiles(files);
  }

  function handlePaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const data = e.clipboardData;
    if (!data) return;
    const directFiles = Array.from(data.files ?? []);
    const itemFiles =
      directFiles.length > 0
        ? directFiles
        : Array.from(data.items ?? [])
            .filter((item) => item.kind === 'file')
            .map((item) => item.getAsFile())
            .filter((f): f is File => Boolean(f));
    if (itemFiles.length === 0) return;
    e.preventDefault();
    void uploadFiles(itemFiles);
  }

  function hasDraggedFiles(e: DragEvent<HTMLDivElement>): boolean {
    const types = e.dataTransfer?.types;
    return Boolean(types && Array.from(types).includes('Files'));
  }

  function handleDragEnter(e: DragEvent<HTMLDivElement>) {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setIsDragging(true);
  }

  function handleDragOver(e: DragEvent<HTMLDivElement>) {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  }

  function handleDragLeave(e: DragEvent<HTMLDivElement>) {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setIsDragging(false);
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDragging(false);
    const files = Array.from(e.dataTransfer?.files ?? []);
    if (files.length > 0) void uploadFiles(files);
  }

  async function handleSubmit() {
    const trimmed = content.trim();
    if ((!trimmed && attachments.length === 0) || sending || uploading) return;

    setSending(true);
    onTypingStop();
    const ok = await onSend({
      content: trimmed || undefined,
      replyToId: replyTo?.id,
      mediaAssetIds: attachments.length > 0 ? attachments.map((a) => a.id) : undefined,
    });
    setSending(false);
    if (ok) {
      setContent('');
      onDraftChange?.('');
      setAttachments([]);
      onCancelReply();
    }
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSubmit();
    }
  }

  const canSend = (Boolean(content.trim()) || attachments.length > 0) && !uploading && !sending;

  return (
    <div
      className={`msg-composer${isDragging ? ' is-dragging' : ''}`}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {isDragging && (
        <div className="msg-drop-hint" role="status">
          {t('Thả ảnh hoặc tệp vào đây để đính kèm')}
        </div>
      )}
      {replyTo && (
        <div className="msg-composer-banner">
          <span>
            {t('Đang trả lời {name}:', { name: replyTo.senderName ?? t('Thành viên') })}{' '}
            {replyTo.content ?? t('Tệp đính kèm')}
          </span>
          <button
            type="button"
            className="msg-action-mini"
            aria-label={t('Hủy trả lời')}
            onClick={onCancelReply}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      )}

      {attachments.length > 0 && (
        <div className="msg-pending-list">
          {attachments.map((att) => (
            <div key={att.id} className="msg-pending-chip">
              <span>{att.fileName}</span>
              <button
                type="button"
                className="msg-action-mini"
                aria-label={t('Gỡ tệp {name}', { name: att.fileName })}
                onClick={() => setAttachments((prev) => prev.filter((item) => item.id !== att.id))}
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="msg-composer-row">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          accept={CHAT_ATTACHMENT_ACCEPT}
          onChange={(e) => void handleFilesSelected(e)}
        />
        <button
          type="button"
          className="msg-icon-btn"
          aria-label={t('Đính kèm ảnh, video hoặc tệp')}
          title={t('Đính kèm ảnh, video hoặc tệp')}
          disabled={uploading || attachments.length >= MAX_ATTACHMENTS}
          onClick={() => fileInputRef.current?.click()}
        >
          <Paperclip size={20} aria-hidden="true" />
        </button>

        <textarea
          ref={textareaRef}
          className="msg-composer-input"
          rows={1}
          value={content}
          placeholder={uploading ? t('Đang tải tệp lên...') : t('Nhập tin nhắn...')}
          aria-label={t('Nội dung tin nhắn')}
          onChange={(e) => {
            const next = e.target.value;
            setContent(next);
            onDraftChange?.(next);
            if (next.trim()) onTypingStart();
            else onTypingStop();
          }}
          onPaste={handlePaste}
          onKeyDown={handleKeyDown}
        />

        <button
          type="button"
          className="msg-send-btn"
          aria-label={t('Gửi tin nhắn')}
          disabled={!canSend}
          onClick={() => void handleSubmit()}
        >
          <Send size={18} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
