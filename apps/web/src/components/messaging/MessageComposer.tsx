import { Paperclip, Send, X } from 'lucide-react';
import { useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';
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
  onCancelReply,
  onUnblock,
  onSend,
  onTypingStart,
  onTypingStop,
}: MessageComposerProps) {
  const t = useT();
  const { show } = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [content, setContent] = useState('');
  const [attachments, setAttachments] = useState<MediaAssetView[]>([]);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);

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

  async function handleFilesSelected(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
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
    <div className="msg-composer">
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
          className="msg-composer-input"
          rows={1}
          value={content}
          placeholder={uploading ? t('Đang tải tệp lên...') : t('Nhập tin nhắn...')}
          aria-label={t('Nội dung tin nhắn')}
          onChange={(e) => {
            setContent(e.target.value);
            if (e.target.value.trim()) onTypingStart();
            else onTypingStop();
          }}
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
