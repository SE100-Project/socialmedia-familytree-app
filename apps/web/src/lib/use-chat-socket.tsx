import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { io, type Socket } from 'socket.io-client';
import { useToast } from '../components/ui';
import { getToken, isMockMode, onAuthChange } from './api';
import { useT } from './i18n';
import { isPureTechSupport, useMe } from './me';
import {
  messagingApi,
  type MessageView,
} from './messaging-api';

export interface TypingUpdatePayload {
  conversationId: string;
  accountId: string;
  displayName: string;
  isTyping: boolean;
}

export interface MessageRecalledPayload {
  conversationId: string;
  messageId: string;
  kind: 'RECALLED' | 'MODERATED';
  recalledAt: string | null;
  deletedByModAt: string | null;
}

export interface MessageReactionPayload {
  conversationId: string;
  messageId: string;
  actorAccountId?: string;
  emoji?: string;
  reacted?: boolean;
  reactions: Array<{ emoji: string; count: number; reactedByMe?: boolean }>;
}

export interface ConversationReadPayload {
  conversationId: string;
  accountId: string;
  lastReadAt: string;
  lastReadMsgId: string | null;
}

export type WsSendAck =
  | { ok: true; message: MessageView }
  | { ok: false; code: string; message: string };

interface ChatSocketContextValue {
  connected: boolean;
  unreadConversations: number;
  unreadMessages: number;
  onlineIds: ReadonlySet<string>;
  offlineIds: ReadonlySet<string>;
  setActiveConversationId: (id: string | null) => void;
  setUnreadTotal: (unreadMessages: number, unreadConversations?: number) => void;
  syncMutedConversations: (items: Array<{ id: string; mutedUntil: string | null }>) => void;
  setConversationMutedUntil: (conversationId: string, mutedUntil: string | null) => void;
  refreshUnreadCount: () => Promise<void>;
  onMessageNew: (cb: (message: MessageView) => void) => () => void;
  onMessageRecalled: (cb: (payload: MessageRecalledPayload) => void) => () => void;
  onMessageReaction: (cb: (payload: MessageReactionPayload) => void) => () => void;
  onConversationRead: (cb: (payload: ConversationReadPayload) => void) => () => void;
  onTypingUpdate: (cb: (payload: TypingUpdatePayload) => void) => () => void;
  sendMessageWs: (payload: {
    conversationId: string;
    content?: string;
    replyToId?: string;
    mediaAssetIds?: string[];
    clientMessageId?: string;
  }) => Promise<WsSendAck>;
  markReadWs: (conversationId: string, lastReadMessageId?: string) => void;
  emitTypingStart: (conversationId: string) => void;
  emitTypingStop: (conversationId: string) => void;
  onSocketEvent: <T = unknown>(event: string, cb: (payload: T) => void) => () => void;
  emitSocketEvent: <TAck = unknown>(
    event: string,
    payload: Record<string, unknown>,
    withAck?: boolean,
  ) => Promise<TAck | null>;
}

const ChatSocketContext = createContext<ChatSocketContextValue | null>(null);

function resolveSocketBaseUrl(): string {
  const configured = (import.meta.env.VITE_WS_URL as string | undefined)?.trim();
  if (configured) return configured.replace(/\/+$/, '');
  return typeof window !== 'undefined' ? window.location.origin : '';
}

export function ChatSocketProvider({ children }: { children: ReactNode }) {
  const { user } = useMe();
  const { show } = useToast();
  const t = useT();
  const tRef = useRef(t);
  tRef.current = t;

  const canUseChat = Boolean(user?.profileId) && !isPureTechSupport(user);
  const [connected, setConnected] = useState(false);
  const [unreadConversations, setUnreadConversations] = useState(0);
  const [unreadMessages, setUnreadMessages] = useState(0);
  const [onlineIds, setOnlineIds] = useState<Set<string>>(() => new Set());
  const [offlineIds, setOfflineIds] = useState<Set<string>>(() => new Set());

  const socketRef = useRef<Socket | null>(null);
  const activeConvRef = useRef<string | null>(null);
  const mutedUntilByConvRef = useRef<Map<string, number>>(new Map());
  const userIdRef = useRef<string | null>(user?.id ?? null);
  userIdRef.current = user?.id ?? null;

  const messageNewListeners = useRef(new Set<(msg: MessageView) => void>());
  const recalledListeners = useRef(new Set<(p: MessageRecalledPayload) => void>());
  const reactionListeners = useRef(new Set<(p: MessageReactionPayload) => void>());
  const readListeners = useRef(new Set<(p: ConversationReadPayload) => void>());
  const typingListeners = useRef(new Set<(p: TypingUpdatePayload) => void>());
  const rawListeners = useRef(new Map<string, Set<(payload: unknown) => void>>());

  const refreshUnreadCount = useCallback(async () => {
    if (!canUseChat || isMockMode()) return;
    try {
      const counts = await messagingApi.getUnreadCount();
      setUnreadConversations(counts.unreadConversations);
      setUnreadMessages(counts.unreadMessages);
    } catch {
      /* giữ nguyên badge hiện tại nếu mất mạng thoáng qua */
    }
  }, [canUseChat]);

  const setActiveConversationId = useCallback((id: string | null) => {
    activeConvRef.current = id;
  }, []);

  const setUnreadTotal = useCallback((nextMessages: number, nextConvs?: number) => {
    setUnreadMessages(Math.max(0, nextMessages));
    if (nextConvs !== undefined) setUnreadConversations(Math.max(0, nextConvs));
  }, []);

  const setConversationMutedUntil = useCallback(
    (conversationId: string, mutedUntil: string | null) => {
      if (!mutedUntil) {
        mutedUntilByConvRef.current.delete(conversationId);
        return;
      }
      const ms = new Date(mutedUntil).getTime();
      if (Number.isFinite(ms) && ms > Date.now()) {
        mutedUntilByConvRef.current.set(conversationId, ms);
      } else {
        mutedUntilByConvRef.current.delete(conversationId);
      }
    },
    [],
  );

  const syncMutedConversations = useCallback(
    (items: Array<{ id: string; mutedUntil: string | null }>) => {
      const next = new Map<string, number>();
      const now = Date.now();
      for (const item of items) {
        if (!item.mutedUntil) continue;
        const ms = new Date(item.mutedUntil).getTime();
        if (Number.isFinite(ms) && ms > now) {
          next.set(item.id, ms);
        }
      }
      mutedUntilByConvRef.current = next;
    },
    [],
  );

  useEffect(() => {
    if (!canUseChat) {
      setUnreadConversations(0);
      setUnreadMessages(0);
      setOnlineIds(new Set());
      setOfflineIds(new Set());
      setConnected(false);
      socketRef.current?.disconnect();
      socketRef.current = null;
      return;
    }

    if (isMockMode()) return;

    void refreshUnreadCount();
    void messagingApi
      .listConversations({ limit: 50 })
      .then((res) => {
        syncMutedConversations(res.items);
      })
      .catch(() => {
        /* không chặn kết nối socket nếu chưa nạp được danh sách mute */
      });

    const token = getToken();
    if (!token) return;

    const socket = io(`${resolveSocketBaseUrl()}/chat`, {
      auth: { token },
      transports: ['websocket', 'polling'],
      autoConnect: true,
    });
    socketRef.current = socket;

    socket.on('connect', () => setConnected(true));
    socket.on('disconnect', () => setConnected(false));
    socket.on('connect_error', (err: Error) => {
      setConnected(false);
      const code = err?.message?.trim().toUpperCase() ?? '';
      if (code === 'UNAUTHORIZED' || code === 'TOKEN_EXPIRED' || code === '401') {
        // Dừng vòng lặp tự kết nối lại khi token không còn hợp lệ
        socket.disconnect();
      }
    });

    socket.on('message:new', (data: { message?: MessageView }) => {
      const msg = data?.message;
      if (!msg) return;
      messageNewListeners.current.forEach((cb) => cb(msg));
      if (msg.senderId !== userIdRef.current && msg.conversationId !== activeConvRef.current) {
        setUnreadMessages((prev) => prev + 1);
        void refreshUnreadCount();
        const mutedUntilMs = mutedUntilByConvRef.current.get(msg.conversationId) ?? 0;
        if (mutedUntilMs <= Date.now()) {
          const translateNow = tRef.current;
          show(
            'info',
            translateNow('Tin nhắn mới từ {name}', {
              name: msg.senderName ?? translateNow('Thành viên'),
            }),
          );
        }
      }
    });

    socket.on('message:recalled', (payload: MessageRecalledPayload) => {
      recalledListeners.current.forEach((cb) => cb(payload));
    });

    socket.on('message:reaction', (payload: MessageReactionPayload) => {
      reactionListeners.current.forEach((cb) => cb(payload));
    });

    socket.on('conversation:read', (payload: ConversationReadPayload) => {
      readListeners.current.forEach((cb) => cb(payload));
    });

    socket.on('unread:update', (payload: { totalUnreadCount?: number }) => {
      if (typeof payload?.totalUnreadCount === 'number') {
        setUnreadMessages(Math.max(0, payload.totalUnreadCount));
        void refreshUnreadCount();
      }
    });

    socket.on('typing:update', (payload: TypingUpdatePayload) => {
      typingListeners.current.forEach((cb) => cb(payload));
    });

    socket.on('presence:update', (payload: { accountId: string; isOnline: boolean }) => {
      if (!payload?.accountId) return;
      if (payload.isOnline) {
        setOnlineIds((prev) => {
          const next = new Set(prev);
          next.add(payload.accountId);
          return next;
        });
        setOfflineIds((prev) => {
          if (!prev.has(payload.accountId)) return prev;
          const next = new Set(prev);
          next.delete(payload.accountId);
          return next;
        });
      } else {
        setOnlineIds((prev) => {
          if (!prev.has(payload.accountId)) return prev;
          const next = new Set(prev);
          next.delete(payload.accountId);
          return next;
        });
        setOfflineIds((prev) => {
          const next = new Set(prev);
          next.add(payload.accountId);
          return next;
        });
      }
    });

    const callEvents = [
      'call:incoming',
      'call:ringing',
      'call:accepted',
      'call:handled',
      'call:offer',
      'call:answer',
      'call:ice-candidate',
      'call:ended',
      'call:busy',
      'call:error',
      'call:resumed',
    ];
    for (const ev of callEvents) {
      socket.on(ev, (payload: unknown) => {
        rawListeners.current.get(ev)?.forEach((cb) => cb(payload));
      });
    }

    const offAuth = onAuthChange((change) => {
      const latest = getToken();
      if (!latest) {
        socket.disconnect();
        return;
      }
      socket.auth = { token: latest };
      if (change.sameAccount && socket.connected) {
        socket.emit('auth:refresh', { token: latest });
      } else {
        socket.disconnect().connect();
      }
    });

    return () => {
      offAuth();
      socket.disconnect();
      if (socketRef.current === socket) {
        socketRef.current = null;
      }
      setConnected(false);
      setOnlineIds(new Set());
      setOfflineIds(new Set());
    };
  }, [canUseChat, refreshUnreadCount, show, syncMutedConversations]);

  const onMessageNew = useCallback((cb: (message: MessageView) => void) => {
    messageNewListeners.current.add(cb);
    return () => {
      messageNewListeners.current.delete(cb);
    };
  }, []);

  const onMessageRecalled = useCallback((cb: (payload: MessageRecalledPayload) => void) => {
    recalledListeners.current.add(cb);
    return () => {
      recalledListeners.current.delete(cb);
    };
  }, []);

  const onMessageReaction = useCallback((cb: (payload: MessageReactionPayload) => void) => {
    reactionListeners.current.add(cb);
    return () => {
      reactionListeners.current.delete(cb);
    };
  }, []);

  const onConversationRead = useCallback((cb: (payload: ConversationReadPayload) => void) => {
    readListeners.current.add(cb);
    return () => {
      readListeners.current.delete(cb);
    };
  }, []);

  const onTypingUpdate = useCallback((cb: (payload: TypingUpdatePayload) => void) => {
    typingListeners.current.add(cb);
    return () => {
      typingListeners.current.delete(cb);
    };
  }, []);

  const sendMessageWs = useCallback(
    async (payload: {
      conversationId: string;
      content?: string;
      replyToId?: string;
      mediaAssetIds?: string[];
      clientMessageId?: string;
    }): Promise<WsSendAck> => {
      const socket = socketRef.current;
      if (!socket || !socket.connected) {
        const message = await messagingApi.sendMessage(payload.conversationId, {
          content: payload.content,
          replyToId: payload.replyToId,
          mediaAssetIds: payload.mediaAssetIds,
          clientMessageId: payload.clientMessageId,
        });
        return { ok: true, message };
      }

      return new Promise<WsSendAck>((resolve) => {
        socket.timeout(10_000).emit('message:send', payload, (err: unknown, ack: WsSendAck) => {
          if (err || !ack) {
            resolve({
              ok: false,
              code: 'WS_TIMEOUT',
              message: t('Mất kết nối tạm thời, vui lòng thử lại'),
            });
            return;
          }
          resolve(ack);
        });
      });
    },
    [t],
  );

  const markReadWs = useCallback((conversationId: string, lastReadMessageId?: string) => {
    const socket = socketRef.current;
    if (socket?.connected) {
      socket.emit('conversation:read', { conversationId, lastReadMessageId });
    } else {
      void messagingApi.markConversationRead(conversationId, lastReadMessageId).then((res) => {
        setUnreadMessages(res.totalUnreadCount);
      }).catch(() => {});
    }
  }, []);

  const emitTypingStart = useCallback((conversationId: string) => {
    if (socketRef.current?.connected) {
      socketRef.current.emit('typing:start', { conversationId });
    }
  }, []);

  const emitTypingStop = useCallback((conversationId: string) => {
    if (socketRef.current?.connected) {
      socketRef.current.emit('typing:stop', { conversationId });
    }
  }, []);

  const onSocketEvent = useCallback(<T = unknown,>(event: string, cb: (payload: T) => void) => {
    let set = rawListeners.current.get(event);
    if (!set) {
      set = new Set();
      rawListeners.current.set(event, set);
    }
    const wrapped = cb as (payload: unknown) => void;
    set.add(wrapped);
    return () => {
      rawListeners.current.get(event)?.delete(wrapped);
    };
  }, []);

  const emitSocketEvent = useCallback(
    <TAck = unknown,>(
      event: string,
      payload: Record<string, unknown>,
      withAck = false,
    ): Promise<TAck | null> => {
      const socket = socketRef.current;
      if (!socket?.connected) return Promise.resolve(null);
      if (!withAck) {
        socket.emit(event, payload);
        return Promise.resolve(null);
      }
      return new Promise<TAck | null>((resolve) => {
        socket.timeout(10_000).emit(event, payload, (err: unknown, ack: TAck) => {
          resolve(err ? null : ack);
        });
      });
    },
    [],
  );

  const value = useMemo<ChatSocketContextValue>(
    () => ({
      connected,
      unreadConversations,
      unreadMessages,
      onlineIds,
      offlineIds,
      setActiveConversationId,
      setUnreadTotal,
      syncMutedConversations,
      setConversationMutedUntil,
      refreshUnreadCount,
      onMessageNew,
      onMessageRecalled,
      onMessageReaction,
      onConversationRead,
      onTypingUpdate,
      sendMessageWs,
      markReadWs,
      emitTypingStart,
      emitTypingStop,
      onSocketEvent,
      emitSocketEvent,
    }),
    [
      connected,
      unreadConversations,
      unreadMessages,
      onlineIds,
      offlineIds,
      setActiveConversationId,
      setUnreadTotal,
      syncMutedConversations,
      setConversationMutedUntil,
      refreshUnreadCount,
      onMessageNew,
      onMessageRecalled,
      onMessageReaction,
      onConversationRead,
      onTypingUpdate,
      sendMessageWs,
      markReadWs,
      emitTypingStart,
      emitTypingStop,
      onSocketEvent,
      emitSocketEvent,
    ],
  );

  return <ChatSocketContext.Provider value={value}>{children}</ChatSocketContext.Provider>;
}

const FALLBACK_CTX: ChatSocketContextValue = {
  connected: false,
  unreadConversations: 0,
  unreadMessages: 0,
  onlineIds: new Set<string>(),
  offlineIds: new Set<string>(),
  setActiveConversationId: () => {},
  setUnreadTotal: () => {},
  syncMutedConversations: () => {},
  setConversationMutedUntil: () => {},
  refreshUnreadCount: async () => {},
  onMessageNew: () => () => {},
  onMessageRecalled: () => () => {},
  onMessageReaction: () => () => {},
  onConversationRead: () => () => {},
  onTypingUpdate: () => () => {},
  sendMessageWs: async (payload) => {
    const message = await messagingApi.sendMessage(payload.conversationId, payload);
    return { ok: true, message };
  },
  markReadWs: () => {},
  emitTypingStart: () => {},
  emitTypingStop: () => {},
  onSocketEvent: () => () => {},
  emitSocketEvent: async () => null,
};

export function useChatSocket(): ChatSocketContextValue {
  return useContext(ChatSocketContext) ?? FALLBACK_CTX;
}

export function useUnreadMessagesCount(): number {
  return useChatSocket().unreadMessages;
}
