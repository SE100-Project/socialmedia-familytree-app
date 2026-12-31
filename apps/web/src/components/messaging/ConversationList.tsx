import { MessageSquarePlus, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useT } from '../../lib/i18n';
import type { ConversationSummary } from '../../lib/messaging-api';
import { getInitials } from '../../lib/text';
import { Avatar, Button } from '../ui';

type FilterTab = 'all' | 'unread' | 'groups';

export interface ConversationListProps {
  conversations: ConversationSummary[];
  activeId: string | null;
  onlineIds: ReadonlySet<string>;
  offlineIds?: ReadonlySet<string>;
  loading: boolean;
  onSelect: (id: string) => void;
  onOpenNew: () => void;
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
  loading,
  onSelect,
  onOpenNew,
}: ConversationListProps) {
  const t = useT();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterTab>('all');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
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
  }, [conversations, query, filter]);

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
          placeholder={t('Tìm hội thoại...')}
          aria-label={t('Tìm hội thoại')}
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
        {!loading && filtered.length === 0 && (
          <div className="msg-empty-pane">{t('Chưa có hội thoại nào phù hợp.')}</div>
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
                <div className="msg-conv-bottom">
                  <span
                    className={`msg-conv-preview${conv.unreadCount > 0 ? ' is-unread' : ''}`}
                  >
                    {preview}
                  </span>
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
      </div>
    </aside>
  );
}
