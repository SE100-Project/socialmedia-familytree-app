import { Search, X } from 'lucide-react';
import { FormEvent, useState } from 'react';
import { useT } from '../../lib/i18n';
import { messagingApi, type MessageSearchHit } from '../../lib/messaging-api';
import { Button } from '../ui';

export interface MessageSearchPanelProps {
  conversationId: string;
  onJumpToMessage: (messageId: string) => void;
  onClose: () => void;
}

export function MessageSearchPanel({
  conversationId,
  onJumpToMessage,
  onClose,
}: MessageSearchPanelProps) {
  const t = useT();
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<MessageSearchHit[]>([]);
  const [searched, setSearched] = useState(false);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const q = query.trim();
    if (!q) return;
    setLoading(true);
    try {
      const res = await messagingApi.searchMessages({ q, conversationId });
      setHits(res.items);
      setSearched(true);
    } finally {
      setLoading(false);
    }
  }

  return (
    <aside className="msg-drawer" aria-label={t('Tìm trong hội thoại')}>
      <div className="msg-drawer-head">
        <strong>{t('Tìm trong hội thoại')}</strong>
        <button type="button" className="msg-icon-btn" aria-label={t('Đóng')} onClick={onClose}>
          <X size={18} aria-hidden="true" />
        </button>
      </div>
      <div className="msg-drawer-body">
        <form onSubmit={(e) => void onSubmit(e)} style={{ display: 'flex', gap: 8 }}>
          <input
            type="search"
            className="msg-field-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('Nhập từ khóa...')}
            aria-label={t('Từ khóa tìm kiếm')}
          />
          <Button type="submit" size="sm" disabled={loading || !query.trim()}>
            <Search size={16} aria-hidden="true" />
          </Button>
        </form>

        {loading && <div className="msg-panel-sub">{t('Đang tìm kiếm...')}</div>}
        {!loading && searched && hits.length === 0 && (
          <div className="msg-panel-sub">{t('Không tìm thấy tin nhắn nào.')}</div>
        )}
        {hits.map((hit) => (
          <button
            key={hit.messageId}
            type="button"
            className="msg-search-hit"
            onClick={() => onJumpToMessage(hit.messageId)}
          >
            <strong>{hit.senderName ?? t('Thành viên')}</strong>
            <span>{hit.snippet}</span>
            <span className="msg-conv-time">
              {new Date(hit.createdAt).toLocaleString('vi-VN', {
                day: '2-digit',
                month: '2-digit',
                hour: '2-digit',
                minute: '2-digit',
              })}
            </span>
          </button>
        ))}
      </div>
    </aside>
  );
}
