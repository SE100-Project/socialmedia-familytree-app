import { MessageSquarePlus, Search } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useT } from '../../lib/i18n';
import {
  messagingApi,
  type ChatMemberView,
  type ConversationSummary,
} from '../../lib/messaging-api';
import { getInitials } from '../../lib/text';
import { Avatar, Button } from '../ui';

type FilterTab = 'all' | 'unread' | 'groups';

export interface ConversationListProps {
  conversations: ConversationSummary[];
  activeId: string | null;
  onlineIds: ReadonlySet<string>;
  offlineIds?: ReadonlySet<string>;
  drafts?: Record<string, string>;
  loading: boolean;
  onSelect: (id: string) => void;
  onOpenNew: () => void;
  onStartDirect?: (accountId: string) => boolean | void | Promise<boolean | void>;
  openingDirectId?: string | null;
}

function formatShortTime(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' });
}

export function ConversationList({
  conversations,
  activeId,
  onlineIds,
  offlineIds,
  drafts,
  loading,
  onSelect,
  onOpenNew,
  onStartDirect,
  openingDirectId,
}: ConversationListProps) {
  const t = useT();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterTab>('all');
  const [memberResults, setMemberResults] = useState<ChatMemberView[]>([]);
  const [searchingMembers, setSearchingMembers] = useState(false);

  const trimmedQuery = query.trim();

  useEffect(() => {
    if (!trimmedQuery || filter !== 'all' || !onStartDirect) {
      setMemberResults([]);
      setSearchingMembers(false);
      return;
    }

    let active = true;
    setSearchingMembers(true);
    const timer = window.setTimeout(() => {
      void messagingApi
        .searchChatMembers(trimmedQuery, 10)
        .then((res) => {
          if (active) setMemberResults(res.items);
        })
        .catch(() => {
          if (active) setMemberResults([]);
        })
        .finally(() => {
          if (active) setSearchingMembers(false);
        });
    }, 200);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [trimmedQuery, filter, onStartDirect]);

  const filtered = useMemo(() => {
    const q = trimmedQuery.toLowerCase();
    return conversations.filter((conv) => {
      if (filter === 'unread' && conv.unreadCount <= 0) return false;
      if (filter === 'groups' && conv.type === 'DIRECT') return false;
      if (q) {
        const name = (conv.name ?? conv.peer?.fullName ?? '').toLowerCase();
        const preview = (conv.lastMessage?.content ?? '').toLowerCase();
        return name.includes(q) || preview.includes(q);
      }
      return true;
    });
  }, [conversations, trimmedQuery, filter]);

  const suggestedMembers = useMemo(() => {
    if (!trimmedQuery || filter !== 'all' || !onStartDirect) return [];
    const existingDirectPeerIds = new Set(
      filtered
        .filter((conv) => conv.type === 'DIRECT' && conv.peer?.accountId)
        .map((conv) => conv.peer!.accountId),
    );
    return memberResults.filter((m) => !existingDirectPeerIds.has(m.accountId));
  }, [trimmedQuery, filter, onStartDirect, filtered, memberResults]);

  const showMemberSuggestions = suggestedMembers.length > 0;

  return (
    <aside className="msg-sidebar" aria-label={t('Danh sách hội thoại')}>
      <div className="msg-sidebar-head">
        <h1 className="msg-sidebar-title">{t('Tin nhắn')}</h1>
        <Button size="sm" variant="secondary" onClick={onOpenNew}>
          <MessageSquarePlus size={16} aria-hidden="true" />
          <span>{t('Tin nhắn mới')}</span>
        </Button>
      </div>

      <div className="msg-sidebar-search">
        <Search size={16} className="msg-sidebar-search-icon" aria-hidden="true" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('Tìm hội thoại hoặc thành viên...')}
          aria-label={t('Tìm hội thoại hoặc thành viên')}
        />
      </div>

      <div className="msg-filters" role="tablist" aria-label={t('Lọc hội thoại')}>
        <button
          type="button"
          role="tab"
          aria-selected={filter === 'all'}
          className={`msg-filter-chip${filter === 'all' ? ' is-active' : ''}`}
          onClick={() => setFilter('all')}
        >
          {t('Tất cả')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={filter === 'unread'}
          className={`msg-filter-chip${filter === 'unread' ? ' is-active' : ''}`}
          onClick={() => setFilter('unread')}
        >
          {t('Chưa đọc')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={filter === 'groups'}
          className={`msg-filter-chip${filter === 'groups' ? ' is-active' : ''}`}
          onClick={() => setFilter('groups')}
        >
          {t('Nhóm')}
        </button>
      </div>

      <div className="msg-conv-list">
        {loading && conversations.length === 0 && (
          <div className="msg-empty-pane">{t('Đang tải hội thoại...')}</div>
        )}
        {!loading && !trimmedQuery && filtered.length === 0 && (
          <div className="msg-empty-pane">{t('Chưa có hội thoại nào phù hợp.')}</div>
        )}
        {!loading &&
          Boolean(trimmedQuery) &&
          !searchingMembers &&
          filtered.length === 0 &&
          !showMemberSuggestions && (
            <div className="msg-empty-pane">
              {t('Không tìm thấy hội thoại hoặc thành viên phù hợp.')}
            </div>
          )}
        {showMemberSuggestions && filtered.length > 0 && (
          <div className="msg-list-section-label">{t('Hội thoại')}</div>
        )}
        {filtered.map((conv) => {
          const title = conv.name ?? conv.peer?.fullName ?? t('Thành viên');
          const isOnline =
            conv.type === 'DIRECT' && conv.peer
              ? onlineIds.has(conv.peer.accountId)
                ? true
                : offlineIds?.has(conv.peer.accountId)
                  ? false
                  : Boolean(conv.peer.isOnline)
              : false;
          const preview = conv.lastMessage
            ? conv.lastMessage.content || (conv.lastMessage.hasAttachments ? t('Đã gửi tệp đính kèm') : '')
            : t('Bắt đầu cuộc trò chuyện');
          const roomTag =
            conv.type === 'CLAN' ? t('Toàn họ') : conv.type === 'BRANCH' ? t('Chi') : null;
          const peerLineage =
            conv.type === 'DIRECT' && conv.peer
              ? [
                  conv.peer.generation != null
                    ? t('Đời {generation}', { generation: conv.peer.generation })
                    : null,
                  conv.peer.branchName,
                ]
                  .filter(Boolean)
                  .join(' · ')
              : '';

          return (
            <button
              key={conv.id}
              type="button"
              className={`msg-conv-item${activeId === conv.id ? ' is-active' : ''}`}
              onClick={() => onSelect(conv.id)}
              aria-current={activeId === conv.id ? 'page' : undefined}
            >
              <div className="msg-avatar-box">
                <Avatar
                  src={conv.avatarUrl}
                  name={title}
                  fallbackText={getInitials(title)}
                  size={44}
                  tone={conv.type === 'DIRECT' ? 'lam' : 'hoe'}
                  decorative
                />
                {isOnline && <span className="msg-online-dot" aria-hidden="true" />}
              </div>
              <div className="msg-conv-meta">
                <div className="msg-conv-top">
                  <span className="msg-conv-name">
                    {title}
                    {roomTag && <span className="msg-room-tag">{roomTag}</span>}
                  </span>
                  <span className="msg-conv-time">
                    {formatShortTime(conv.lastMessageAt ?? conv.createdAt)}
                  </span>
                </div>
                {peerLineage && <div className="msg-conv-lineage">{peerLineage}</div>}
                <div className="msg-conv-bottom">
                  {(() => {
                    const draftText = activeId !== conv.id ? drafts?.[conv.id]?.trim() : '';
                    if (draftText) {
                      return (
                        <span className="msg-conv-preview">
                          <span className="msg-draft-tag">{t('Bản nháp')}:</span> {draftText}
                        </span>
                      );
                    }
                    return (
                      <span
                        className={`msg-conv-preview${conv.unreadCount > 0 ? ' is-unread' : ''}`}
                      >
                        {preview}
                      </span>
                    );
                  })()}
                  {conv.unreadCount > 0 && (
                    <span className="msg-unread-pill" aria-label={t('{count} tin chưa đọc', { count: conv.unreadCount })}>
                      {conv.unreadCount > 99 ? '99+' : conv.unreadCount}
                    </span>
                  )}
                </div>
              </div>
            </button>
          );
        })}
        {Boolean(trimmedQuery) && searchingMembers && filtered.length === 0 && (
          <div className="msg-empty-pane">{t('Đang tìm thành viên...')}</div>
        )}
        {showMemberSuggestions && onStartDirect && (
          <>
            <div className="msg-list-section-label">{t('Thành viên dòng họ')}</div>
            {suggestedMembers.map((member) => {
              const subtitle =
                [
                  member.generation != null
                    ? t('Đời {generation}', { generation: member.generation })
                    : null,
                  member.branchName,
                ]
                  .filter(Boolean)
                  .join(' · ') || t('Nhắn tin trực tiếp');

              return (
                <button
                  key={member.accountId}
                  type="button"
                  className="msg-conv-item"
                  disabled={openingDirectId === member.accountId}
                  onClick={() => {
                    void Promise.resolve(onStartDirect(member.accountId)).then((opened) => {
                      if (opened !== false) setQuery('');
                    });
                  }}
                >
                  <div className="msg-avatar-box">
                    <Avatar
                      src={member.avatarUrl}
                      name={member.fullName}
                      fallbackText={getInitials(member.fullName)}
                      size={44}
                      tone="lam"
                      decorative
                    />
                  </div>
                  <div className="msg-conv-meta">
                    <div className="msg-conv-top">
                      <span className="msg-conv-name">{member.fullName}</span>
                    </div>
                    <div className="msg-conv-bottom">
                      <span className="msg-conv-preview">{subtitle}</span>
                    </div>
                  </div>
                </button>
              );
            })}
          </>
        )}
      </div>
    </aside>
  );
}
