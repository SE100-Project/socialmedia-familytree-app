import { MessageCircle } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { ChatPanel, type ChatMessageItem } from '../components/messaging/ChatPanel';
import { ConversationList } from '../components/messaging/ConversationList';
import { GroupInfoDrawer } from '../components/messaging/GroupInfoDrawer';
import { MessageSearchPanel } from '../components/messaging/MessageSearchPanel';
import { NewConversationDialog } from '../components/messaging/NewConversationDialog';
import { Button, useToast } from '../components/ui';
import { useT } from '../lib/i18n';
import { isPureTechSupport, useMe } from '../lib/me';
import {
  messagingApi,
  type ConversationDetail,
  type ConversationSummary,
  type MessageView,
} from '../lib/messaging-api';
import { useChatSocket } from '../lib/use-chat-socket';
import { useCall } from '../lib/use-webrtc-call';
import '../styles/messages.css';

const DRAFTS_STORAGE_KEY = 'giapha:msg-drafts';

function loadSavedDrafts(): Record<string, string> {
  try {
    const raw = window.sessionStorage.getItem(DRAFTS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, string>;
    }
    return {};
  } catch {
    return {};
  }
}

export function MessagesPage() {
  const { conversationId } = useParams<{ conversationId?: string }>();
  const navigate = useNavigate();
  const t = useT();
  const { user, loading: loadingMe } = useMe();
  const { show } = useToast();
  const chat = useChatSocket();
  const call = useCall();

  const myAccountId = user?.id ?? '';
  const canUseChat = Boolean(user?.profileId) && !isPureTechSupport(user);

  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [activeConv, setActiveConv] = useState<ConversationDetail | null>(null);
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>(loadSavedDrafts);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [newDialogOpen, setNewDialogOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [openingDirectId, setOpeningDirectId] = useState<string | null>(null);
  const [typingByUser, setTypingByUser] = useState<Record<string, string>>({});
  const typingTimersRef = useRef<Record<string, number>>({});

  const {
    onlineIds,
    offlineIds,
    setActiveConversationId,
    setUnreadTotal,
    syncMutedConversations,
    setConversationMutedUntil,
    onMessageNew,
    onMessageRecalled,
    onMessageReaction,
    onConversationRead,
    onTypingUpdate,
    sendMessageWs,
    markReadWs,
    emitTypingStart,
    emitTypingStop,
  } = chat;

  const loadConversations = useCallback(async () => {
    try {
      const res = await messagingApi.listConversations();
      setConversations(res.items);
      syncMutedConversations(res.items);
      setUnreadTotal(res.totalUnreadCount);
    } catch (err) {
      show('error', (err as Error).message || t('Không tải được danh sách hội thoại'));
    } finally {
      setLoadingList(false);
    }
  }, [setUnreadTotal, show, syncMutedConversations, t]);

  useEffect(() => {
    if (!canUseChat) return;
    void loadConversations();
  }, [canUseChat, loadConversations]);

  useEffect(() => {
    setActiveConversationId(conversationId ?? null);
    return () => setActiveConversationId(null);
  }, [conversationId, setActiveConversationId]);

  useEffect(() => {
    setTypingByUser({});
    setSearchOpen(false);
    setInfoOpen(false);

    if (!canUseChat || !conversationId) {
      setActiveConv(null);
      setMessages([]);
      setNextCursor(null);
      return;
    }

    let cancelled = false;
    setLoadingMessages(true);
    void Promise.all([
      messagingApi.getConversationDetail(conversationId),
      messagingApi.listMessages(conversationId),
    ])
      .then(([detail, msgPage]) => {
        if (cancelled) return;
        setActiveConv(detail);
        setMessages(msgPage.items);
        setNextCursor(msgPage.nextCursor);
        const latestId = msgPage.items[msgPage.items.length - 1]?.id;
        markReadWs(conversationId, latestId);
        setConversations((prev) =>
          prev.map((c) => (c.id === conversationId ? { ...c, unreadCount: 0 } : c)),
        );
      })
      .catch((err) => {
        if (cancelled) return;
        show('error', (err as Error).message || t('Không mở được cuộc hội thoại'));
        navigate('/messages', { replace: true });
      })
      .finally(() => {
        if (!cancelled) setLoadingMessages(false);
      });

    return () => {
      cancelled = true;
    };
  }, [canUseChat, conversationId, markReadWs, navigate, show, t]);

  // Đăng ký sự kiện thời gian thực từ Socket.IO
  useEffect(() => {
    const offNew = onMessageNew((msg) => {
      setConversations((prev) => {
        const exists = prev.some((c) => c.id === msg.conversationId);
        if (!exists) {
          void loadConversations();
          return prev;
        }
        const updated = prev.map((c) => {
          if (c.id !== msg.conversationId) return c;
          const isCurrent = msg.conversationId === conversationId;
          return {
            ...c,
            lastMessageAt: msg.createdAt,
            unreadCount:
              isCurrent || msg.senderId === myAccountId ? 0 : c.unreadCount + 1,
            lastMessage: {
              id: msg.id,
              type: msg.type,
              senderId: msg.senderId,
              content: msg.content,
              hasAttachments: msg.attachments.length > 0,
              recalledAt: msg.recalledAt,
              deletedByModAt: msg.deletedByModAt,
              createdAt: msg.createdAt,
            },
          };
        });
        return updated.sort(
          (a, b) =>
            new Date(b.lastMessageAt ?? b.createdAt).getTime() -
            new Date(a.lastMessageAt ?? a.createdAt).getTime(),
        );
      });

      if (msg.conversationId === conversationId) {
        setMessages((prev) => {
          if (prev.some((m) => m.id === msg.id)) {
            return prev.filter(
              (m) =>
                m.id === msg.id ||
                !(m.deliveryStatus && m.clientMessageId && msg.clientMessageId && m.clientMessageId === msg.clientMessageId),
            );
          }
          if (msg.clientMessageId) {
            const optIdx = prev.findIndex(
              (m) => m.clientMessageId === msg.clientMessageId,
            );
            if (optIdx >= 0) {
              const next = [...prev];
              next[optIdx] = msg;
              return next;
            }
          }
          return [...prev, msg];
        });
        if (msg.senderId !== myAccountId) {
          markReadWs(conversationId, msg.id);
        }
      }
    });

    const offRecalled = onMessageRecalled((payload) => {
      if (payload.conversationId !== conversationId) return;
      const text =
        payload.kind === 'MODERATED'
          ? t('Tin nhắn đã bị quản trị viên gỡ')
          : t('Tin nhắn đã được thu hồi');
      setMessages((prev) =>
        prev.map((m) =>
          m.id === payload.messageId
            ? {
                ...m,
                content: text,
                attachments: [],
                reactions: [],
                recalledAt: payload.recalledAt,
                deletedByModAt: payload.deletedByModAt,
              }
            : m,
        ),
      );
    });

    const offReaction = onMessageReaction((payload) => {
      if (payload.conversationId !== conversationId) return;
      setMessages((prev) =>
        prev.map((m) => {
          if (m.id !== payload.messageId) return m;
          const nextReactions = payload.reactions.map((r) => {
            const existing = m.reactions.find((x) => x.emoji === r.emoji);
            const isActorEmoji =
              Boolean(payload.actorAccountId) &&
              payload.actorAccountId === myAccountId &&
              payload.emoji === r.emoji &&
              payload.reacted !== undefined;
            return {
              emoji: r.emoji,
              count: r.count,
              reactedByMe: isActorEmoji ? Boolean(payload.reacted) : (existing?.reactedByMe ?? false),
            };
          });
          return { ...m, reactions: nextReactions };
        }),
      );
    });

    const offRead = onConversationRead((payload) => {
      if (payload.conversationId !== conversationId) return;
      setActiveConv((prev) =>
        prev
          ? {
              ...prev,
              members: prev.members.map((m) =>
                m.accountId === payload.accountId
                  ? { ...m, lastReadAt: payload.lastReadAt, lastReadMsgId: payload.lastReadMsgId }
                  : m,
              ),
            }
          : prev,
      );
    });

    const offTyping = onTypingUpdate((payload) => {
      if (payload.conversationId !== conversationId || payload.accountId === myAccountId) return;
      if (typingTimersRef.current[payload.accountId]) {
        window.clearTimeout(typingTimersRef.current[payload.accountId]);
      }
      if (!payload.isTyping) {
        setTypingByUser((prev) => {
          const next = { ...prev };
          delete next[payload.accountId];
          return next;
        });
        return;
      }
      setTypingByUser((prev) => ({ ...prev, [payload.accountId]: payload.displayName }));
      typingTimersRef.current[payload.accountId] = window.setTimeout(() => {
        setTypingByUser((prev) => {
          const next = { ...prev };
          delete next[payload.accountId];
          return next;
        });
      }, 5000);
    });

    return () => {
      offNew();
      offRecalled();
      offReaction();
      offRead();
      offTyping();
    };
  }, [
    conversationId,
    loadConversations,
    markReadWs,
    myAccountId,
    onConversationRead,
    onMessageNew,
    onMessageReaction,
    onMessageRecalled,
    onTypingUpdate,
    t,
  ]);

  async function handleLoadOlder() {
    if (!conversationId || !nextCursor || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const page = await messagingApi.listMessages(conversationId, { cursor: nextCursor });
      setMessages((prev) => {
        const existingIds = new Set(prev.map((m) => m.id));
        const older = page.items.filter((m) => !existingIds.has(m.id));
        return [...older, ...prev];
      });
      setNextCursor(page.nextCursor);
    } finally {
      setLoadingOlder(false);
    }
  }

  const handleDraftChange = useCallback((convId: string, value: string) => {
    setDrafts((prev) => {
      const next = { ...prev };
      if (value.trim()) next[convId] = value;
      else delete next[convId];
      try {
        window.sessionStorage.setItem(DRAFTS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Bỏ qua lỗi bộ nhớ phiên
      }
      return next;
    });
  }, []);

  async function dispatchSend(
    targetConvId: string,
    optimisticId: string,
    sendPayload: {
      content?: string;
      replyToId?: string;
      mediaAssetIds?: string[];
      clientMessageId: string;
    },
  ) {
    try {
      const ack = await sendMessageWs({
        conversationId: targetConvId,
        ...sendPayload,
      });
      if (!ack.ok) {
        show('error', ack.message || t('Không gửi được tin nhắn'));
        setMessages((prev) =>
          prev.map((m) =>
            m.id === optimisticId ? { ...m, deliveryStatus: 'failed' } : m,
          ),
        );
        return;
      }
      setMessages((prev) => {
        const alreadyHasReal = prev.some((m) => m.id === ack.message.id);
        if (alreadyHasReal) {
          return prev.filter(
            (m) =>
              m.id !== optimisticId &&
              !(
                m.id !== ack.message.id &&
                m.clientMessageId &&
                m.clientMessageId === ack.message.clientMessageId
              ),
          );
        }
        const idx = prev.findIndex(
          (m) =>
            m.id === optimisticId ||
            Boolean(m.clientMessageId && m.clientMessageId === ack.message.clientMessageId),
        );
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = ack.message;
          return next;
        }
        return [...prev, ack.message];
      });
    } catch (err) {
      show('error', (err as Error).message || t('Không gửi được tin nhắn'));
      setMessages((prev) =>
        prev.map((m) =>
          m.id === optimisticId ? { ...m, deliveryStatus: 'failed' } : m,
        ),
      );
    }
  }

  async function handleSend(payload: {
    content?: string;
    replyToId?: string;
    mediaAssetIds?: string[];
  }): Promise<boolean> {
    if (!conversationId) return false;
    const clientMessageId =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `cid-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const optimisticId = `optimistic-${clientMessageId}`;
    const replyTarget = payload.replyToId
      ? messages.find((m) => m.id === payload.replyToId)
      : undefined;

    const optimisticMsg: ChatMessageItem = {
      id: optimisticId,
      conversationId,
      senderId: myAccountId,
      senderName: user?.displayName ?? null,
      senderAvatarUrl: user?.avatarUrl ?? user?.portraitUrl ?? null,
      type: 'TEXT',
      clientMessageId,
      content: payload.content ?? null,
      replyTo: replyTarget
        ? {
            id: replyTarget.id,
            senderId: replyTarget.senderId,
            senderName: replyTarget.senderName,
            content: replyTarget.content,
            recalled: Boolean(replyTarget.recalledAt || replyTarget.deletedByModAt),
          }
        : null,
      callMeta: null,
      attachments: [],
      reactions: [],
      recalledAt: null,
      deletedByModAt: null,
      createdAt: new Date().toISOString(),
      deliveryStatus: 'sending',
      retryPayload: {
        ...payload,
        clientMessageId,
      },
    };

    setMessages((prev) => [...prev, optimisticMsg]);
    handleDraftChange(conversationId, '');
    void dispatchSend(conversationId, optimisticId, {
      ...payload,
      clientMessageId,
    });
    return true;
  }

  function handleRetryMessage(failedMsg: ChatMessageItem) {
    if (!failedMsg.retryPayload || !conversationId) return;
    setMessages((prev) =>
      prev.map((m) =>
        m.id === failedMsg.id ? { ...m, deliveryStatus: 'sending' } : m,
      ),
    );
    void dispatchSend(conversationId, failedMsg.id, failedMsg.retryPayload);
  }

  async function handleReact(messageId: string, emoji: string) {
    try {
      const res = await messagingApi.toggleMessageReaction(messageId, emoji);
      setMessages((prev) =>
        prev.map((m) => (m.id === messageId ? { ...m, reactions: res.reactions } : m)),
      );
    } catch (err) {
      show('error', (err as Error).message);
    }
  }

  async function handleRecall(messageId: string) {
    try {
      const updated = await messagingApi.recallOrModerateMessage(messageId);
      setMessages((prev) => prev.map((m) => (m.id === messageId ? updated : m)));
    } catch (err) {
      show('error', (err as Error).message);
    }
  }

  async function handleUnblock() {
    if (!activeConv?.peer) return;
    try {
      await messagingApi.unblockUser(activeConv.peer.accountId);
      const updated = await messagingApi.getConversationDetail(activeConv.id);
      setActiveConv(updated);
    } catch (err) {
      show('error', (err as Error).message);
    }
  }

  async function handleJumpToMessage(messageId: string) {
    if (!conversationId) return;
    try {
      const page = await messagingApi.listMessages(conversationId, {
        aroundMessageId: messageId,
      });
      setMessages(page.items);
      setNextCursor(page.nextCursor);
      setSearchOpen(false);
    } catch (err) {
      show('error', (err as Error).message);
    }
  }

  async function handleStartDirectFromSearch(accountId: string): Promise<boolean> {
    if (openingDirectId) return false;
    setOpeningDirectId(accountId);
    try {
      const conv = await messagingApi.openDirectConversation({ targetAccountId: accountId });
      setActiveConv(conv);
      void loadConversations();
      navigate(`/messages/${conv.id}`);
      return true;
    } catch (err) {
      show('error', (err as Error).message || t('Không mở được cuộc trò chuyện'));
      return false;
    } finally {
      setOpeningDirectId(null);
    }
  }

  if (!loadingMe && !canUseChat) {
    return <Navigate to={isPureTechSupport(user) ? '/tech' : '/'} replace />;
  }

  return (
    <div className={`msg-layout${conversationId ? ' has-active-thread' : ''}`}>
      <ConversationList
        conversations={conversations}
        activeId={conversationId ?? null}
        onlineIds={onlineIds}
        offlineIds={offlineIds}
        drafts={drafts}
        loading={loadingList}
        onSelect={(id) => navigate(`/messages/${id}`)}
        onOpenNew={() => setNewDialogOpen(true)}
        onStartDirect={handleStartDirectFromSearch}
        openingDirectId={openingDirectId}
      />

      {activeConv ? (
        <div className="msg-panel-host">
          <ChatPanel
            key={activeConv.id}
            conversation={activeConv}
            myAccountId={myAccountId}
            messages={messages}
            hasOlder={Boolean(nextCursor)}
            loadingMessages={loadingMessages}
            loadingOlder={loadingOlder}
            onlineIds={onlineIds}
            offlineIds={offlineIds}
            connected={chat.connected}
            draft={drafts[activeConv.id] ?? ''}
            onDraftChange={(val) => handleDraftChange(activeConv.id, val)}
            typingNames={Object.values(typingByUser)}
            onBackMobile={() => navigate('/messages')}
            onToggleSearch={() => {
              setSearchOpen((v) => !v);
              setInfoOpen(false);
            }}
            onToggleInfo={() => {
              setInfoOpen((v) => !v);
              setSearchOpen(false);
            }}
            searchOpen={searchOpen}
            infoOpen={infoOpen}
            onLoadOlder={() => void handleLoadOlder()}
            onSend={handleSend}
            onRetryMessage={handleRetryMessage}
            onReact={(id, emoji) => void handleReact(id, emoji)}
            onRecall={(id) => void handleRecall(id)}
            onUnblock={() => void handleUnblock()}
            onStartCall={(kind) => {
              if (!activeConv.peer) return;
              void call.startCall({
                conversationId: activeConv.id,
                peer: {
                  accountId: activeConv.peer.accountId,
                  fullName: activeConv.peer.fullName,
                  avatarUrl: activeConv.peer.avatarUrl,
                },
                kind,
              });
            }}
            callDisabled={call.status !== 'IDLE'}
            onTypingStart={() => activeConv && emitTypingStart(activeConv.id)}
            onTypingStop={() => activeConv && emitTypingStop(activeConv.id)}
          />

          {searchOpen && (
            <MessageSearchPanel
              conversationId={activeConv.id}
              onJumpToMessage={(id) => void handleJumpToMessage(id)}
              onClose={() => setSearchOpen(false)}
            />
          )}

          {infoOpen && (
            <GroupInfoDrawer
              conversation={activeConv}
              myAccountId={myAccountId}
              messages={messages}
              onUpdated={(updated) => {
                setActiveConv(updated);
                setConversationMutedUntil(updated.id, updated.mutedUntil);
                setConversations((prev) =>
                  prev.map((c) =>
                    c.id === updated.id
                      ? { ...c, name: updated.name, onlyAdminsCanPost: updated.onlyAdminsCanPost, mutedUntil: updated.mutedUntil }
                      : c,
                  ),
                );
              }}
              onLeftOrArchived={() => {
                setInfoOpen(false);
                void loadConversations();
                navigate('/messages', { replace: true });
              }}
              onClose={() => setInfoOpen(false)}
            />
          )}
        </div>
      ) : (
        <section className="msg-main">
          <div className="msg-empty-pane">
            <MessageCircle size={40} aria-hidden="true" />
            <strong>{t('Chọn một hội thoại để bắt đầu')}</strong>
            <span>{t('Nhắn tin riêng, nhóm chi phái hoặc cả dòng họ tại đây.')}</span>
            <Button onClick={() => setNewDialogOpen(true)}>{t('Tin nhắn mới')}</Button>
          </div>
        </section>
      )}

      <NewConversationDialog
        isOpen={newDialogOpen}
        onClose={() => setNewDialogOpen(false)}
        onOpened={(conv) => {
          setNewDialogOpen(false);
          setActiveConv(conv);
          void loadConversations();
          navigate(`/messages/${conv.id}`);
        }}
      />
    </div>
  );
}
