import { Check, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { useT } from '../../lib/i18n';
import {
  messagingApi,
  type ChatMemberView,
  type ConversationDetail,
} from '../../lib/messaging-api';
import { getInitials } from '../../lib/text';
import { Avatar, Button, useToast } from '../ui';

export interface NewConversationDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onOpened: (conv: ConversationDetail) => void;
}

export function NewConversationDialog({
  isOpen,
  onClose,
  onOpened,
}: NewConversationDialogProps) {
  const t = useT();
  const { show } = useToast();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const [mode, setMode] = useState<'direct' | 'group'>('direct');
  const [groupName, setGroupName] = useState('');
  const [search, setSearch] = useState('');
  const [members, setMembers] = useState<ChatMemberView[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useFocusTrap({ isOpen, containerRef: dialogRef, onEscape: onClose });

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setLoading(true);
    const timer = window.setTimeout(() => {
      void messagingApi
        .searchChatMembers(search, 30)
        .then((res) => {
          if (active) setMembers(res.items);
        })
        .catch(() => {
          if (active) setMembers([]);
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }, 150);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [isOpen, search]);

  if (!isOpen) return null;

  function togglePick(accountId: string) {
    if (mode === 'direct') {
      setSelectedIds([accountId]);
      return;
    }
    setSelectedIds((prev) =>
      prev.includes(accountId) ? prev.filter((id) => id !== accountId) : [...prev, accountId],
    );
  }

  async function handleConfirm() {
    if (selectedIds.length === 0) return;
    setSubmitting(true);
    try {
      const conv =
        mode === 'direct'
          ? await messagingApi.openDirectConversation({ targetAccountId: selectedIds[0]! })
          : await messagingApi.createGroupConversation({
              name: groupName.trim(),
              memberAccountIds: selectedIds,
            });
      setGroupName('');
      setSelectedIds([]);
      setSearch('');
      onOpened(conv);
    } catch (err) {
      show('error', (err as Error).message || t('Không thể tạo hội thoại'));
    } finally {
      setSubmitting(false);
    }
  }

  const canSubmit =
    !submitting &&
    selectedIds.length > 0 &&
    (mode === 'direct' || Boolean(groupName.trim()));

  return (
    <div
      className="msg-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={t('Tin nhắn mới')}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="msg-modal" ref={dialogRef}>
        <div className="msg-modal-head">
          <strong>{t('Tin nhắn mới')}</strong>
          <button type="button" className="msg-icon-btn" aria-label={t('Đóng')} onClick={onClose}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="msg-modal-body">
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className={`msg-filter-chip${mode === 'direct' ? ' is-active' : ''}`}
              onClick={() => {
                setMode('direct');
                setSelectedIds((prev) => prev.slice(0, 1));
              }}
            >
              {t('Nhắn 1–1')}
            </button>
            <button
              type="button"
              className={`msg-filter-chip${mode === 'group' ? ' is-active' : ''}`}
              onClick={() => setMode('group')}
            >
              {t('Tạo nhóm')}
            </button>
          </div>

          {mode === 'group' && (
            <input
              type="text"
              className="msg-field-input"
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              placeholder={t('Tên nhóm (vd: Ban tổ chức Giỗ Tổ)')}
              aria-label={t('Tên nhóm')}
            />
          )}

          <input
            type="search"
            className="msg-field-input"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('Tìm thành viên trong dòng họ...')}
            aria-label={t('Tìm thành viên')}
          />

          <div className="msg-pick-list">
            {loading && <div className="msg-panel-sub">{t('Đang tìm thành viên...')}</div>}
            {!loading && members.length === 0 && (
              <div className="msg-panel-sub">{t('Không tìm thấy thành viên phù hợp.')}</div>
            )}
            {members.map((m) => {
              const selected = selectedIds.includes(m.accountId);
              return (
                <button
                  key={m.accountId}
                  type="button"
                  className={`msg-pick-item${selected ? ' is-selected' : ''}`}
                  onClick={() => togglePick(m.accountId)}
                >
                  <div className="msg-member-info">
                    <Avatar
                      src={m.avatarUrl}
                      name={m.fullName}
                      fallbackText={getInitials(m.fullName)}
                      size={36}
                      tone="lam"
                      decorative
                    />
                    <div style={{ minWidth: 0 }}>
                      <div className="msg-conv-name">{m.fullName}</div>
                      <div className="msg-panel-sub">
                        {[
                          m.generation != null ? t('Đời {generation}', { generation: m.generation }) : null,
                          m.branchName,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    </div>
                  </div>
                  {selected && <Check size={18} aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        </div>

        <div className="msg-modal-foot">
          <Button variant="secondary" onClick={onClose}>
            {t('Hủy')}
          </Button>
          <Button disabled={!canSubmit} onClick={() => void handleConfirm()}>
            {mode === 'direct' ? t('Mở trò chuyện') : t('Tạo nhóm')}
          </Button>
        </div>
      </div>
    </div>
  );
}
