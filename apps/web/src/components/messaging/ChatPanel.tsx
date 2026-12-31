import {
  ArrowDown,
  ArrowLeft,
  Copy,
  Download,
  FileText,
  Info,
  Phone,
  PhoneCall,
  PhoneMissed,
  Reply,
  RotateCcw,
  Search,
  SmilePlus,
  Trash2,
  Video,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useT } from '../../lib/i18n';
import {
  CHAT_REACTION_EMOJIS,
  formatFileSize,
  type ConversationDetail,
  type MessageView,
} from '../../lib/messaging-api';
import { getInitials } from '../../lib/text';
import type { CallKind } from '../../lib/use-webrtc-call';
import { PhotoViewer } from '../feed/PhotoViewer';
import type { LightboxItem } from '../feed/PostContentRenderer';
import { Avatar, Button, useToast } from '../ui';
import { MessageComposer } from './MessageComposer';

const GROUP_WINDOW_MS = 5 * 60 * 1000;
const NEAR_BOTTOM_PX = 120;
const URL_SPLIT_REGEX = /(https?:\/\/[^\s<>'"]+)/g;

export interface ChatMessageItem extends MessageView {
  deliveryStatus?: 'sending' | 'failed';
  retryPayload?: {
    content?: string;
    replyToId?: string;
    mediaAssetIds?: string[];
    clientMessageId: string;
  };
}

function renderLinkedContent(text: string): ReactNode {
  const parts = text.split(URL_SPLIT_REGEX);
  if (parts.length === 1) return text;
  return parts.map((part, idx) => {
    if (idx % 2 === 0) return part;
    const match = part.match(/^(.*?)([.,!?;)\]]*)$/);
    const rawUrl = match?.[1] ?? part;
    const trailing = match?.[2] ?? '';
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return part;
      }
      return (
        <span key={`u-${idx}`}>
          <a
            href={rawUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="msg-link"
          >
            {rawUrl}
          </a>
          {trailing}
        </span>
      );
    } catch {
      return part;
    }
  });
}

export interface ChatPanelProps {
  conversation: ConversationDetail;
  myAccountId: string;
  messages: ChatMessageItem[];
  hasOlder: boolean;
  loadingMessages: boolean;
  loadingOlder: boolean;
  onlineIds: ReadonlySet<string>;
  offlineIds?: ReadonlySet<string>;
  connected?: boolean;
  draft?: string;
  onDraftChange?: (value: string) => void;
  typingNames: string[];
  onBackMobile: () => void;
  onToggleSearch: () => void;
  onToggleInfo: () => void;
  searchOpen: boolean;
  infoOpen: boolean;
  onLoadOlder: () => void;
  onSend: (payload: {
    content?: string;
    replyToId?: string;
    mediaAssetIds?: string[];
  }) => Promise<boolean>;
  onRetryMessage?: (msg: ChatMessageItem) => void;
  onReact: (messageId: string, emoji: string) => void;
  onRecall: (messageId: string) => void;
  onUnblock: () => void;
  onStartCall?: (kind: CallKind) => void;
  callDisabled?: boolean;
  onTypingStart: () => void;
  onTypingStop: () => void;
}

function dayKey(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

function formatDateDivider(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString('vi-VN', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
}

function formatMsgTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
}

function formatCallLogDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function isSameMessageGroup(a: MessageView | undefined, b: MessageView | undefined): boolean {
  if (!a || !b) return false;
  if (a.type !== 'TEXT' || b.type !== 'TEXT') return false;
  if (a.recalledAt || a.deletedByModAt || b.recalledAt || b.deletedByModAt) return false;
  if (a.senderId !== b.senderId) return false;
  if (dayKey(a.createdAt) !== dayKey(b.createdAt)) return false;
  const diff = Math.abs(new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return diff <= GROUP_WINDOW_MS;
}

export function ChatPanel({
  conversation,
  myAccountId,
  messages,
  hasOlder,
  loadingMessages,
  loadingOlder,
  onlineIds,
  offlineIds,
  connected = true,
  draft,
  onDraftChange,
  typingNames,
  onBackMobile,
  onToggleSearch,
  onToggleInfo,
  searchOpen,
  infoOpen,
  onLoadOlder,
  onSend,
  onRetryMessage,
  onReact,
  onRecall,
  onUnblock,
  onStartCall,
  callDisabled,
  onTypingStart,
  onTypingStop,
}: ChatPanelProps) {
  const t = useT();
  const { show } = useToast();
  const [replyTo, setReplyTo] = useState<MessageView | null>(null);
  const [emojiPickerFor, setEmojiPickerFor] = useState<string | null>(null);
  const [confirmRecallId, setConfirmRecallId] = useState<string | null>(null);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [showDisconnectedBanner, setShowDisconnectedBanner] = useState(false);
  const [showJumpToBottom, setShowJumpToBottom] = useState(false);
  const [unseenBelowCount, setUnseenBelowCount] = useState(0);
  const threadRef = useRef<HTMLDivElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const lastMsgIdRef = useRef<string | null>(null);
  const isNearBottomRef = useRef(true);

  useEffect(() => {
    if (!confirmRecallId) return;
    const timer = window.setTimeout(() => setConfirmRecallId(null), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmRecallId]);

  const memberByAccountId = useMemo(() => {
    const map = new Map<string, ConversationDetail['members'][number]>();
    for (const member of conversation.members) {
      map.set(member.accountId, member);
    }
    return map;
  }, [conversation.members]);

  useEffect(() => {
    if (connected) {
      setShowDisconnectedBanner(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setShowDisconnectedBanner(true);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [connected]);

  useEffect(() => {
    const latest = messages[messages.length - 1];
    const latestId = latest?.id ?? null;
    if (!latestId || latestId === lastMsgIdRef.current) return;

    const prevLastId = lastMsgIdRef.current;
    lastMsgIdRef.current = latestId;

    const isInitial = prevLastId === null;
    const isFromMe = latest?.senderId === myAccountId;
    if (isInitial || isFromMe || isNearBottomRef.current) {
      endRef.current?.scrollIntoView?.({ behavior: 'auto' });
      isNearBottomRef.current = true;
      setShowJumpToBottom(false);
      setUnseenBelowCount(0);
    } else {
      setShowJumpToBottom(true);
      setUnseenBelowCount((prev) => prev + 1);
    }
  }, [messages, myAccountId]);

  const { chatImages, imageIndexById } = useMemo(() => {
    const list: { id: string; item: LightboxItem }[] = [];
    const indexMap = new Map<string, number>();
    for (const msg of messages) {
      if (msg.recalledAt || msg.deletedByModAt) continue;
      for (const att of msg.attachments) {
        if (att.kind !== 'IMAGE') continue;
        indexMap.set(att.id, list.length);
        list.push({
          id: att.id,
          item: {
            mediaKey: att.id,
            url: att.url,
            thumbUrl: att.thumbnailUrl ?? undefined,
            caption: att.fileName,
          },
        });
      }
    }
    return { chatImages: list, imageIndexById: indexMap };
  }, [messages]);

  function handleThreadScroll() {
    const el = threadRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distance < NEAR_BOTTOM_PX;
    isNearBottomRef.current = nearBottom;
    if (nearBottom) {
      setShowJumpToBottom(false);
      setUnseenBelowCount(0);
    } else {
      setShowJumpToBottom(true);
    }
  }

  function handleJumpToBottom() {
    endRef.current?.scrollIntoView?.({ behavior: 'smooth' });
    isNearBottomRef.current = true;
    setShowJumpToBottom(false);
    setUnseenBelowCount(0);
  }

  const title = conversation.name ?? conversation.peer?.fullName ?? t('Thành viên');
  const isPeerOnline =
    conversation.type === 'DIRECT' && conversation.peer
      ? onlineIds.has(conversation.peer.accountId)
        ? true
        : offlineIds?.has(conversation.peer.accountId)
          ? false
          : Boolean(conversation.peer.isOnline)
      : false;
  const peerLineage =
    conversation.type === 'DIRECT' && conversation.peer
      ? [
          conversation.peer.generation != null
            ? t('Đời {generation}', { generation: conversation.peer.generation })
            : null,
          conversation.peer.branchName,
        ]
          .filter(Boolean)
          .join(' · ')
      : '';
  const statusLabel = isPeerOnline ? t('Đang hoạt động') : t('Ngoại tuyến');
  const subtitle =
    conversation.type === 'DIRECT'
      ? peerLineage
        ? `${statusLabel} · ${peerLineage}`
        : statusLabel
      : t('{count} thành viên', { count: conversation.memberCount });

  const canModerate = conversation.myRole === 'OWNER' || conversation.myRole === 'ADMIN';
  const disabledAdminOnly = conversation.onlyAdminsCanPost && !canModerate;

  const latestMine = [...messages].reverse().find((m) => m.senderId === myAccountId);
  const seenByOthers =
    latestMine &&
    conversation.members.some(
      (m) =>
        m.accountId !== myAccountId &&
        m.lastReadAt &&
        new Date(m.lastReadAt).getTime() >= new Date(latestMine.createdAt).getTime(),
    );

  return (
    <section className="msg-main" aria-label={title}>
      <header className="msg-panel-head">
        <div className="msg-panel-head-left">
          <button
            type="button"
            className="msg-icon-btn msg-back-btn"
            aria-label={t('Quay lại danh sách hội thoại')}
            onClick={onBackMobile}
          >
            <ArrowLeft size={20} aria-hidden="true" />
          </button>
          <div className="msg-avatar-box">
            <Avatar
              src={conversation.avatarUrl}
              name={title}
              fallbackText={getInitials(title)}
              size={40}
              tone={conversation.type === 'DIRECT' ? 'lam' : 'hoe'}
              decorative
            />
            {isPeerOnline && <span className="msg-online-dot" aria-hidden="true" />}
          </div>
          <div className="msg-panel-title-wrap">
            <h2 className="msg-panel-title">{title}</h2>
            <div className="msg-panel-sub">{subtitle}</div>
          </div>
        </div>

        <div className="msg-panel-actions">
          {conversation.type === 'DIRECT' && conversation.peer && onStartCall && (
            <>
              <button
                type="button"
                className="msg-icon-btn"
                aria-label={t('Gọi thoại')}
                title={t('Gọi thoại')}
                disabled={callDisabled || Boolean(conversation.blockStatus?.isBlocked)}
                onClick={() => onStartCall('AUDIO')}
              >
                <Phone size={19} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="msg-icon-btn"
                aria-label={t('Gọi video')}
                title={t('Gọi video')}
                disabled={callDisabled || Boolean(conversation.blockStatus?.isBlocked)}
                onClick={() => onStartCall('VIDEO')}
              >
                <Video size={20} aria-hidden="true" />
              </button>
            </>
          )}
          <button
            type="button"
            className={`msg-icon-btn${searchOpen ? ' is-active' : ''}`}
            aria-label={t('Tìm trong hội thoại')}
            title={t('Tìm trong hội thoại')}
            onClick={onToggleSearch}
          >
            <Search size={20} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={`msg-icon-btn${infoOpen ? ' is-active' : ''}`}
            aria-label={t('Thông tin hội thoại')}
            title={t('Thông tin hội thoại')}
            onClick={onToggleInfo}
          >
            <Info size={20} aria-hidden="true" />
          </button>
        </div>
      </header>

      {showDisconnectedBanner && (
        <div className="msg-conn-banner" role="status" aria-live="polite">
          {t('Đang kết nối lại máy chủ tin nhắn...')}
        </div>
      )}

      <div className="msg-thread-wrap" ref={threadRef} onScroll={handleThreadScroll}>
        {hasOlder && (
          <div className="msg-load-more">
            <Button size="sm" variant="secondary" disabled={loadingOlder} onClick={onLoadOlder}>
              {loadingOlder ? t('Đang tải...') : t('Tải tin nhắn cũ hơn')}
            </Button>
          </div>
        )}

        {loadingMessages && messages.length === 0 && (
          <div className="msg-empty-pane">{t('Đang tải tin nhắn...')}</div>
        )}

        {!loadingMessages && messages.length === 0 && (
          <div className="msg-empty-pane">
            {t('Chưa có tin nhắn nào. Hãy gửi lời chào đầu tiên!')}
          </div>
        )}

        {messages.map((msg, idx) => {
          const prev = messages[idx - 1];
          const next = messages[idx + 1];
          const showDate = !prev || dayKey(prev.createdAt) !== dayKey(msg.createdAt);
          const isMine = msg.senderId === myAccountId;
          const isHidden = Boolean(msg.recalledAt || msg.deletedByModAt);
          const canDelete = msg.type === 'TEXT' && !isHidden && (isMine || canModerate);
          const groupedWithPrev = isSameMessageGroup(prev, msg);
          const groupedWithNext = isSameMessageGroup(msg, next);
          const isGroupStart = !groupedWithPrev;
          const isGroupEnd = !groupedWithNext;
          const groupClass =
            isGroupStart && isGroupEnd
              ? ''
              : isGroupStart
                ? ' is-group-start'
                : isGroupEnd
                  ? ' is-group-end'
                  : ' is-group-mid';

          if (msg.type === 'CALL_LOG') {
            const meta = (msg.callMeta ?? {}) as {
              kind?: CallKind;
              status?: string;
              durationSec?: number;
            };
            const isVideoCall = meta.kind === 'VIDEO';
            const isMissed =
              meta.status === 'MISSED' ||
              meta.status === 'REJECTED' ||
              meta.status === 'BUSY' ||
              meta.status === 'FAILED';
            const callLabel =
              meta.status === 'COMPLETED'
                ? `${isVideoCall ? t('Cuộc gọi video') : t('Cuộc gọi thoại')} · ${formatCallLogDuration(meta.durationSec ?? 0)}`
                : meta.status === 'REJECTED'
                  ? t('Cuộc gọi bị từ chối')
                  : meta.status === 'BUSY'
                    ? t('Máy bận')
                    : meta.status === 'CANCELLED'
                      ? t('Cuộc gọi đã hủy')
                      : t('Cuộc gọi nhỡ');

            return (
              <div key={msg.id} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {showDate && (
                  <div className="msg-date-divider">{formatDateDivider(msg.createdAt)}</div>
                )}
                <div className={`msg-call-log${isMissed ? ' is-missed' : ''}`}>
                  {isMissed ? (
                    <PhoneMissed size={16} aria-hidden="true" />
                  ) : isVideoCall ? (
                    <Video size={16} aria-hidden="true" />
                  ) : (
                    <PhoneCall size={16} aria-hidden="true" />
                  )}
                  <span>{callLabel}</span>
                  <span>{formatMsgTime(msg.createdAt)}</span>
                  {conversation.type === 'DIRECT' &&
                    conversation.peer &&
                    onStartCall &&
                    !conversation.blockStatus?.isBlocked && (
                      <button
                        type="button"
                        className="msg-call-log-btn"
                        disabled={callDisabled}
                        onClick={() => onStartCall(isVideoCall ? 'VIDEO' : 'AUDIO')}
                      >
                        {t('Gọi lại')}
                      </button>
                    )}
                </div>
              </div>
            );
          }

          return (
            <div
              key={msg.id}
              className={`msg-thread-item${groupedWithPrev ? ' is-grouped-prev' : ''}`}
            >
              {showDate && (
                <div className="msg-date-divider">{formatDateDivider(msg.createdAt)}</div>
              )}

              <div
                className={`msg-row ${isMine ? 'is-mine' : 'is-other'}${groupClass}${emojiPickerFor === msg.id || confirmRecallId === msg.id ? ' has-picker-open' : ''}${msg.deliveryStatus === 'sending' ? ' is-sending' : ''}${msg.deliveryStatus === 'failed' ? ' is-failed' : ''}`}
              >
                {!isMine &&
                  (isGroupEnd ? (
                    <Avatar
                      src={msg.senderAvatarUrl}
                      name={msg.senderName ?? t('Thành viên')}
                      fallbackText={getInitials(msg.senderName ?? '?')}
                      size={30}
                      tone="lam"
                      decorative
                    />
                  ) : (
                    <span className="msg-avatar-spacer" aria-hidden="true" />
                  ))}

                <div className="msg-bubble-col">
                  {!isMine && conversation.type !== 'DIRECT' && isGroupStart && (() => {
                    const member = msg.senderId ? memberByAccountId.get(msg.senderId) : undefined;
                    const lineageParts: string[] = [];
                    if (member?.generation != null) {
                      lineageParts.push(t('Đời {generation}', { generation: member.generation }));
                    }
                    if (conversation.type !== 'BRANCH' && member?.branchName) {
                      lineageParts.push(member.branchName);
                    }
                    return (
                      <span className="msg-sender-name">
                        {msg.senderName ?? t('Thành viên')}
                        {lineageParts.length > 0 && (
                          <span className="msg-sender-lineage"> · {lineageParts.join(' · ')}</span>
                        )}
                      </span>
                    );
                  })()}

                  {(msg.content || isHidden || msg.replyTo) && (
                    <div className={`msg-bubble${isHidden ? ' is-recalled' : ''}`}>
                      {msg.replyTo && !isHidden && (
                        <div className="msg-reply-quote">
                          <Reply size={13} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
                          <span>
                            <strong>{msg.replyTo.senderName ?? t('Thành viên')}: </strong>
                            <span>{msg.replyTo.content ?? t('Tệp đính kèm')}</span>
                          </span>
                        </div>
                      )}
                      {msg.content
                        ? isHidden
                          ? msg.content
                          : renderLinkedContent(msg.content)
                        : null}
                    </div>
                  )}

                  {!isHidden && msg.attachments.length > 0 && (
                    <div className="msg-att-grid">
                      {msg.attachments.map((att) => {
                        if (att.kind === 'IMAGE') {
                          const imgIdx = imageIndexById.get(att.id) ?? 0;
                          return (
                            <button
                              key={att.id}
                              type="button"
                              className="msg-att-img-btn"
                              aria-label={t('Xem ảnh {name}', { name: att.fileName })}
                              onClick={() => setLightboxIndex(imgIdx)}
                            >
                              <img
                                src={att.thumbnailUrl ?? att.url}
                                alt={att.fileName}
                                className="msg-att-img"
                                loading="lazy"
                              />
                            </button>
                          );
                        }
                        if (att.kind === 'VIDEO') {
                          return (
                            <video
                              key={att.id}
                              src={att.url}
                              controls
                              preload="metadata"
                              className="msg-att-video"
                            />
                          );
                        }
                        return (
                          <a
                            key={att.id}
                            href={att.url}
                            download={att.fileName}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="msg-file-card"
                          >
                            <span className="msg-file-icon" aria-hidden="true">
                              <FileText size={18} />
                            </span>
                            <div className="msg-file-info">
                              <div className="msg-file-name">{att.fileName}</div>
                              <div className="msg-file-size">{formatFileSize(att.sizeBytes)}</div>
                            </div>
                            <Download size={16} aria-hidden="true" />
                          </a>
                        );
                      })}
                    </div>
                  )}

                  {!isHidden && msg.reactions.length > 0 && (
                    <div className="msg-reactions">
                      {msg.reactions.map((r) => (
                        <button
                          key={r.emoji}
                          type="button"
                          className={`msg-reaction-pill${r.reactedByMe ? ' is-mine' : ''}`}
                          onClick={() => onReact(msg.id, r.emoji)}
                        >
                          {r.emoji} {r.count}
                        </button>
                      ))}
                    </div>
                  )}

                  <div className={`msg-meta-row${isGroupEnd ? '' : ' is-compact'}`}>
                    {msg.deliveryStatus === 'sending' ? (
                      <span>{t('Đang gửi...')}</span>
                    ) : msg.deliveryStatus === 'failed' ? (
                      <>
                        <span className="msg-failed-note">{t('Gửi lỗi')}</span>
                        {onRetryMessage && (
                          <button
                            type="button"
                            className="msg-retry-btn"
                            onClick={() => onRetryMessage(msg)}
                          >
                            <RotateCcw size={12} aria-hidden="true" />
                            <span>{t('Thử lại')}</span>
                          </button>
                        )}
                      </>
                    ) : (
                      <>
                        {isGroupEnd && <span>{formatMsgTime(msg.createdAt)}</span>}
                        {!isHidden && msg.type === 'TEXT' && (
                          <div className="msg-actions-bar">
                            <button
                              type="button"
                              className="msg-action-mini"
                              aria-label={t('Trả lời tin nhắn')}
                              title={t('Trả lời tin nhắn')}
                              onClick={() => setReplyTo(msg)}
                            >
                              <Reply size={14} aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              className="msg-action-mini"
                              aria-label={t('Thả cảm xúc')}
                              title={t('Thả cảm xúc')}
                              onClick={() =>
                                setEmojiPickerFor((prevId) => (prevId === msg.id ? null : msg.id))
                              }
                            >
                              <SmilePlus size={14} aria-hidden="true" />
                            </button>
                            {msg.content && (
                              <button
                                type="button"
                                className="msg-action-mini"
                                aria-label={t('Sao chép tin nhắn')}
                                title={t('Sao chép tin nhắn')}
                                onClick={() => {
                                  if (!msg.content || !navigator.clipboard?.writeText) return;
                                  void navigator.clipboard
                                    .writeText(msg.content)
                                    .then(() => show('success', t('Đã sao chép tin nhắn')))
                                    .catch(() => {});
                                }}
                              >
                                <Copy size={14} aria-hidden="true" />
                              </button>
                            )}
                            {canDelete &&
                              (confirmRecallId === msg.id ? (
                                <button
                                  type="button"
                                  className="msg-recall-confirm-btn"
                                  aria-label={isMine ? t('Xác nhận thu hồi') : t('Xác nhận gỡ')}
                                  onClick={() => {
                                    setConfirmRecallId(null);
                                    onRecall(msg.id);
                                  }}
                                >
                                  {isMine ? t('Xác nhận thu hồi') : t('Xác nhận gỡ')}
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  className="msg-action-mini"
                                  aria-label={isMine ? t('Thu hồi tin nhắn') : t('Gỡ tin nhắn')}
                                  title={isMine ? t('Thu hồi tin nhắn') : t('Gỡ tin nhắn')}
                                  onClick={() => setConfirmRecallId(msg.id)}
                                >
                                  <Trash2 size={14} aria-hidden="true" />
                                </button>
                              ))}
                          </div>
                        )}
                      </>
                    )}
                  </div>

                  {emojiPickerFor === msg.id && !isHidden && (
                    <div className="msg-emoji-bar" role="toolbar" aria-label={t('Chọn cảm xúc')}>
                      {CHAT_REACTION_EMOJIS.map((emoji) => (
                        <button
                          key={emoji}
                          type="button"
                          className="msg-emoji-btn"
                          onClick={() => {
                            onReact(msg.id, emoji);
                            setEmojiPickerFor(null);
                          }}
                        >
                          {emoji}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}

        {seenByOthers && <div className="msg-seen-note">{t('Đã xem')}</div>}
        <div ref={endRef} />
      </div>

      {showJumpToBottom && (
        <button
          type="button"
          className="msg-jump-bottom-btn"
          onClick={handleJumpToBottom}
        >
          <ArrowDown size={15} aria-hidden="true" />
          <span>
            {unseenBelowCount > 0
              ? t('{count} tin nhắn mới', { count: unseenBelowCount })
              : t('Cuộn xuống cuối')}
          </span>
        </button>
      )}

      {typingNames.length > 0 && (
        <div className="msg-typing-note" aria-live="polite">
          {t('{names} đang gõ...', { names: typingNames.join(', ') })}
        </div>
      )}

      <MessageComposer
        disabledAdminOnly={disabledAdminOnly}
        blockStatus={conversation.blockStatus}
        replyTo={replyTo}
        draft={draft}
        onDraftChange={onDraftChange}
        onCancelReply={() => setReplyTo(null)}
        onUnblock={onUnblock}
        onSend={onSend}
        onTypingStart={onTypingStart}
        onTypingStop={onTypingStop}
      />

      <PhotoViewer
        isOpen={lightboxIndex !== null}
        items={chatImages.map((entry) => entry.item)}
        index={lightboxIndex ?? 0}
        fallbackTitle={title}
        onChangeIndex={setLightboxIndex}
        onClose={() => setLightboxIndex(null)}
      />
    </section>
  );
}
