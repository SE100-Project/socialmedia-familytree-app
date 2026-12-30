import { Bell, BellOff, LogOut, ShieldAlert, Trash2, UserMinus, X } from 'lucide-react';
import { useState } from 'react';
import { useT } from '../../lib/i18n';
import {
  messagingApi,
  type ConversationDetail,
} from '../../lib/messaging-api';
import { getInitials } from '../../lib/text';
import { Avatar, Button, useToast } from '../ui';

export interface GroupInfoDrawerProps {
  conversation: ConversationDetail;
  myAccountId: string;
  onUpdated: (conv: ConversationDetail) => void;
  onLeftOrArchived: () => void;
  onClose: () => void;
}

export function GroupInfoDrawer({
  conversation,
  myAccountId,
  onUpdated,
  onLeftOrArchived,
  onClose,
}: GroupInfoDrawerProps) {
  const t = useT();
  const { show } = useToast();
  const [busy, setBusy] = useState(false);

  const isAdmin = conversation.myRole === 'OWNER' || conversation.myRole === 'ADMIN';
  const isOwner = conversation.myRole === 'OWNER';
  const isMuted = Boolean(
    conversation.mutedUntil && new Date(conversation.mutedUntil).getTime() > Date.now(),
  );

  async function toggleMute() {
    setBusy(true);
    try {
      const next = isMuted ? null : new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
      const res = await messagingApi.muteConversation(conversation.id, next);
      onUpdated({ ...conversation, mutedUntil: res.mutedUntil });
    } catch (err) {
      show('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function toggleAdminOnly() {
    setBusy(true);
    try {
      const updated = await messagingApi.updateConversation(conversation.id, {
        onlyAdminsCanPost: !conversation.onlyAdminsCanPost,
      });
      onUpdated(updated);
    } catch (err) {
      show('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleBlockToggle() {
    if (!conversation.peer) return;
    setBusy(true);
    try {
      if (conversation.blockStatus?.blockedByMe) {
        await messagingApi.unblockUser(conversation.peer.accountId);
      } else {
        await messagingApi.blockUser(conversation.peer.accountId);
      }
      const updated = await messagingApi.getConversationDetail(conversation.id);
      onUpdated(updated);
    } catch (err) {
      show('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveMember(accountId: string) {
    setBusy(true);
    try {
      await messagingApi.removeOrLeaveConversationMember(conversation.id, accountId);
      if (accountId === myAccountId) {
        onLeftOrArchived();
        return;
      }
      const updated = await messagingApi.getConversationDetail(conversation.id);
      onUpdated(updated);
    } catch (err) {
      show('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleArchive() {
    setBusy(true);
    try {
      await messagingApi.archiveGroupConversation(conversation.id);
      onLeftOrArchived();
    } catch (err) {
      show('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <aside className="msg-drawer" aria-label={t('Thông tin hội thoại')}>
      <div className="msg-drawer-head">
        <strong>{t('Thông tin hội thoại')}</strong>
        <button type="button" className="msg-icon-btn" aria-label={t('Đóng')} onClick={onClose}>
          <X size={18} aria-hidden="true" />
        </button>
      </div>

      <div className="msg-drawer-body">
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
          <Avatar
            src={conversation.avatarUrl}
            name={conversation.name ?? t('Hội thoại')}
            fallbackText={getInitials(conversation.name ?? '?')}
            size={64}
            tone={conversation.type === 'DIRECT' ? 'lam' : 'hoe'}
            decorative
          />
          <strong>{conversation.name}</strong>
          <span className="msg-panel-sub">
            {t('{count} thành viên', { count: conversation.memberCount })}
          </span>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Button variant="secondary" disabled={busy} onClick={() => void toggleMute()}>
            {isMuted ? <Bell size={16} aria-hidden="true" /> : <BellOff size={16} aria-hidden="true" />}
            <span>{isMuted ? t('Bật thông báo') : t('Tắt thông báo')}</span>
          </Button>

          {conversation.type !== 'DIRECT' && isAdmin && (
            <Button variant="secondary" disabled={busy} onClick={() => void toggleAdminOnly()}>
              <ShieldAlert size={16} aria-hidden="true" />
              <span>
                {conversation.onlyAdminsCanPost
                  ? t('Cho phép mọi thành viên nhắn')
                  : t('Chỉ quản trị viên được nhắn')}
              </span>
            </Button>
          )}

          {conversation.type === 'DIRECT' && conversation.peer && (
            <Button variant="secondary" disabled={busy} onClick={() => void handleBlockToggle()}>
              <span className="msg-badge-danger">
                {conversation.blockStatus?.blockedByMe ? t('Bỏ chặn') : t('Chặn người dùng')}
              </span>
            </Button>
          )}

          {conversation.type === 'GROUP' && (
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => void handleRemoveMember(myAccountId)}
            >
              <LogOut size={16} aria-hidden="true" />
              <span>{t('Rời nhóm')}</span>
            </Button>
          )}

          {conversation.type === 'GROUP' && isOwner && (
            <Button variant="secondary" disabled={busy} onClick={() => void handleArchive()}>
              <Trash2 size={16} aria-hidden="true" />
              <span className="msg-badge-danger">{t('Giải tán nhóm')}</span>
            </Button>
          )}
        </div>

        <div>
          <strong>{t('Thành viên')}</strong>
          <div style={{ marginTop: 8 }}>
            {conversation.members.map((member) => (
              <div key={member.accountId} className="msg-member-row">
                <div className="msg-member-info">
                  <Avatar
                    src={member.avatarUrl}
                    name={member.fullName}
                    fallbackText={getInitials(member.fullName)}
                    size={34}
                    tone="lam"
                    decorative
                  />
                  <div style={{ minWidth: 0 }}>
                    <div className="msg-conv-name">{member.fullName}</div>
                    {member.role && member.role !== 'MEMBER' && (
                      <div className="msg-panel-sub">
                        {member.role === 'OWNER' ? t('Trưởng nhóm') : t('Quản trị viên')}
                      </div>
                    )}
                  </div>
                </div>
                {conversation.type === 'GROUP' &&
                  isAdmin &&
                  member.accountId !== myAccountId &&
                  member.role !== 'OWNER' && (
                    <button
                      type="button"
                      className="msg-action-mini"
                      disabled={busy}
                      aria-label={t('Mời {name} ra khỏi nhóm', { name: member.fullName })}
                      onClick={() => void handleRemoveMember(member.accountId)}
                    >
                      <UserMinus size={16} aria-hidden="true" />
                    </button>
                  )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </aside>
  );
}
