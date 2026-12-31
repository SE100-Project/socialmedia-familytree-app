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
import { useToast } from '../components/ui';
import { callsApi } from './calls-api';
import { useT } from './i18n';
import { useMe } from './me';
import { useChatSocket } from './use-chat-socket';

export type CallKind = 'AUDIO' | 'VIDEO';
export type CallStatus = 'IDLE' | 'OUTGOING' | 'INCOMING' | 'CONNECTING' | 'ACTIVE';

export interface CallPeerInfo {
  accountId: string;
  fullName: string;
  avatarUrl: string | null;
}

interface CallContextValue {
  status: CallStatus;
  callId: string | null;
  conversationId: string | null;
  kind: CallKind;
  peer: CallPeerInfo | null;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  micMuted: boolean;
  cameraOff: boolean;
  elapsedSec: number;
  startCall: (params: { conversationId: string; peer: CallPeerInfo; kind: CallKind }) => Promise<void>;
  acceptCall: () => Promise<void>;
  rejectCall: () => void;
  endCall: () => void;
  toggleMic: () => void;
  toggleCamera: () => void;
}

const CallContext = createContext<CallContextValue | null>(null);

function formatEndReasonToast(reason: string, t: (s: string) => string): string {
  switch (reason) {
    case 'MISSED':
      return t('Cuộc gọi nhỡ');
    case 'REJECTED':
      return t('Người nhận đã từ chối cuộc gọi');
    case 'CANCELLED':
      return t('Cuộc gọi đã hủy');
    case 'BUSY':
      return t('Người dùng đang bận trong cuộc gọi khác');
    case 'FAILED':
      return t('Không thể thiết lập kết nối cuộc gọi');
    default:
      return t('Cuộc gọi đã kết thúc');
  }
}

export function CallProvider({ children }: { children: ReactNode }) {
  const { user } = useMe();
  const { connected, onSocketEvent, emitSocketEvent } = useChatSocket();
  const { show } = useToast();
  const t = useT();

  const [status, setStatus] = useState<CallStatus>('IDLE');
  const [callId, setCallId] = useState<string | null>(null);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [kind, setKind] = useState<CallKind>('AUDIO');
  const [peer, setPeer] = useState<CallPeerInfo | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [micMuted, setMicMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const queuedIceRef = useRef<RTCIceCandidateInit[]>([]);
  const callIdRef = useRef<string | null>(null);
  const kindRef = useRef<CallKind>('AUDIO');
  const statusRef = useRef<CallStatus>('IDLE');
  const sessionTokenRef = useRef(0);
  const startingRef = useRef(false);
  const acceptingRef = useRef(false);
  const prevUserIdRef = useRef<string | null>(user?.id ?? null);
  const prevConnectedRef = useRef<boolean>(connected);

  callIdRef.current = callId;
  kindRef.current = kind;
  statusRef.current = status;

  const cleanup = useCallback(() => {
    sessionTokenRef.current += 1;
    startingRef.current = false;
    acceptingRef.current = false;
    if (pcRef.current) {
      pcRef.current.onicecandidate = null;
      pcRef.current.ontrack = null;
      pcRef.current.onconnectionstatechange = null;
      pcRef.current.oniceconnectionstatechange = null;
      pcRef.current.close();
      pcRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => track.stop());
      localStreamRef.current = null;
    }
    queuedIceRef.current = [];
    callIdRef.current = null;
    statusRef.current = 'IDLE';
    setLocalStream(null);
    setRemoteStream(null);
    setMicMuted(false);
    setCameraOff(false);
    setElapsedSec(0);
    setCallId(null);
    setConversationId(null);
    setPeer(null);
    setStatus('IDLE');
  }, []);

  // Dọn tài nguyên media/PC khi CallProvider unmount
  useEffect(() => () => cleanup(), [cleanup]);

  // Khi socket nối lại sau rớt mạng ngắn, chủ động gửi call:resume kèm callId đang gọi
  useEffect(() => {
    const wasConnected = prevConnectedRef.current;
    prevConnectedRef.current = connected;
    if (!wasConnected && connected && callIdRef.current && statusRef.current !== 'IDLE') {
      void emitSocketEvent('call:resume', { callId: callIdRef.current });
    }
  }, [connected, emitSocketEvent]);

  // Dọn cuộc gọi khi đăng xuất hoặc đổi tài khoản
  useEffect(() => {
    const nextUserId = user?.id ?? null;
    if (prevUserIdRef.current !== nextUserId) {
      prevUserIdRef.current = nextUserId;
      const activeId = callIdRef.current;
      if (activeId) {
        const ev = statusRef.current === 'OUTGOING' ? 'call:cancel' : 'call:end';
        void emitSocketEvent(ev, { callId: activeId });
      }
      cleanup();
    }
  }, [cleanup, emitSocketEvent, user?.id]);

  const acquireMedia = useCallback(
    async (callKind: CallKind): Promise<MediaStream | null> => {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        show('error', t('Trình duyệt không hỗ trợ gọi thoại hoặc video'));
        return null;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: callKind === 'VIDEO',
        });
        return stream;
      } catch {
        show('error', t('Vui lòng cấp quyền micro/camera để thực hiện cuộc gọi'));
        return null;
      }
    },
    [show, t],
  );

  const createPeerConnection = useCallback(
    async (activeCallId: string, expectedToken: number): Promise<RTCPeerConnection | null> => {
      if (sessionTokenRef.current !== expectedToken || callIdRef.current !== activeCallId) {
        return null;
      }
      const cfg = await callsApi.getIceServers();
      if (sessionTokenRef.current !== expectedToken || callIdRef.current !== activeCallId) {
        return null;
      }
      const pc = new RTCPeerConnection({ iceServers: cfg.iceServers });

      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((track) => {
          pc.addTrack(track, localStreamRef.current!);
        });
      }

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          void emitSocketEvent('call:ice-candidate', {
            callId: activeCallId,
            candidate: ev.candidate.toJSON(),
          });
        }
      };

      pc.ontrack = (ev) => {
        const [stream] = ev.streams;
        if (stream) setRemoteStream(stream);
      };

      pc.onconnectionstatechange = () => {
        if (sessionTokenRef.current !== expectedToken) return;
        if (pc.connectionState === 'connected') {
          setStatus('ACTIVE');
        } else if (pc.connectionState === 'failed') {
          void emitSocketEvent('call:end', { callId: activeCallId });
          show('error', t('Không thể thiết lập kết nối cuộc gọi'));
          cleanup();
        }
      };

      pc.oniceconnectionstatechange = () => {
        if (sessionTokenRef.current !== expectedToken) return;
        if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
          setStatus('ACTIVE');
        }
      };

      pcRef.current = pc;
      return pc;
    },
    [cleanup, emitSocketEvent, show, t],
  );

  const flushQueuedIce = useCallback(async (pc: RTCPeerConnection) => {
    const queue = queuedIceRef.current.splice(0);
    for (const candidate of queue) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {
        /* bỏ qua candidate lỗi/cũ */
      }
    }
  }, []);

  useEffect(() => {
    if (status !== 'ACTIVE') return;
    const timer = window.setInterval(() => setElapsedSec((prev) => prev + 1), 1000);
    return () => window.clearInterval(timer);
  }, [status]);

  useEffect(() => {
    const offIncoming = onSocketEvent<{
      callId: string;
      conversationId: string;
      kind: CallKind;
      caller: CallPeerInfo;
    }>('call:incoming', (data) => {
      if (statusRef.current !== 'IDLE' || startingRef.current) return;
      callIdRef.current = data.callId;
      kindRef.current = data.kind;
      statusRef.current = 'INCOMING';
      setCallId(data.callId);
      setConversationId(data.conversationId);
      setKind(data.kind);
      setPeer(data.caller);
      setStatus('INCOMING');
    });

    const offAccepted = onSocketEvent<{ callId: string }>('call:accepted', async (data) => {
      if (data.callId !== callIdRef.current) return;
      const token = sessionTokenRef.current;
      statusRef.current = 'CONNECTING';
      setStatus('CONNECTING');
      try {
        const pc = await createPeerConnection(data.callId, token);
        if (!pc || sessionTokenRef.current !== token) return;
        const offer = await pc.createOffer();
        if (sessionTokenRef.current !== token) return;
        await pc.setLocalDescription(offer);
        if (sessionTokenRef.current !== token) return;
        void emitSocketEvent('call:offer', { callId: data.callId, sdp: offer });
      } catch {
        if (sessionTokenRef.current === token) {
          void emitSocketEvent('call:end', { callId: data.callId });
          show('error', t('Không thể thiết lập kết nối cuộc gọi'));
          cleanup();
        }
      }
    });

    const offOffer = onSocketEvent<{ callId: string; sdp: RTCSessionDescriptionInit }>(
      'call:offer',
      async (data) => {
        if (data.callId !== callIdRef.current) return;
        const token = sessionTokenRef.current;
        statusRef.current = 'CONNECTING';
        setStatus('CONNECTING');
        try {
          const pc = pcRef.current ?? (await createPeerConnection(data.callId, token));
          if (!pc || sessionTokenRef.current !== token) return;
          await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
          if (sessionTokenRef.current !== token) return;
          await flushQueuedIce(pc);
          const answer = await pc.createAnswer();
          if (sessionTokenRef.current !== token) return;
          await pc.setLocalDescription(answer);
          if (sessionTokenRef.current !== token) return;
          void emitSocketEvent('call:answer', { callId: data.callId, sdp: answer });
        } catch {
          if (sessionTokenRef.current === token) {
            void emitSocketEvent('call:end', { callId: data.callId });
            show('error', t('Không thể thiết lập kết nối cuộc gọi'));
            cleanup();
          }
        }
      },
    );

    const offAnswer = onSocketEvent<{ callId: string; sdp: RTCSessionDescriptionInit }>(
      'call:answer',
      async (data) => {
        if (data.callId !== callIdRef.current || !pcRef.current) return;
        const token = sessionTokenRef.current;
        try {
          await pcRef.current.setRemoteDescription(new RTCSessionDescription(data.sdp));
          if (sessionTokenRef.current !== token) return;
          await flushQueuedIce(pcRef.current);
        } catch {
          if (sessionTokenRef.current === token) {
            void emitSocketEvent('call:end', { callId: data.callId });
            show('error', t('Không thể thiết lập kết nối cuộc gọi'));
            cleanup();
          }
        }
      },
    );

    const offIce = onSocketEvent<{ callId: string; candidate: RTCIceCandidateInit }>(
      'call:ice-candidate',
      async (data) => {
        if (data.callId !== callIdRef.current || !data.candidate) return;
        const pc = pcRef.current;
        if (!pc || !pc.remoteDescription) {
          queuedIceRef.current.push(data.candidate);
          return;
        }
        try {
          await pc.addIceCandidate(new RTCIceCandidate(data.candidate));
        } catch {
          /* bỏ qua */
        }
      },
    );

    const offHandled = onSocketEvent<{ callId: string }>('call:handled', (data) => {
      if (data.callId === callIdRef.current) {
        cleanup();
      }
    });

    const offEnded = onSocketEvent<{ callId: string; reason: string }>('call:ended', (data) => {
      if (data.callId === callIdRef.current) {
        show('info', formatEndReasonToast(data.reason, t));
        cleanup();
      }
    });

    const offBusy = onSocketEvent<{ callId: string }>('call:busy', () => {
      show('info', t('Người dùng đang bận trong cuộc gọi khác'));
      cleanup();
    });

    const offError = onSocketEvent<{ message?: string }>('call:error', (data) => {
      show('error', data?.message || t('Không thể thực hiện cuộc gọi'));
      cleanup();
    });

    const offResumed = onSocketEvent<{ callId: string; rejoinedAccountId?: string }>(
      'call:resumed',
      async (data) => {
        if (data.callId !== callIdRef.current) return;
        const pc = pcRef.current;
        const token = sessionTokenRef.current;
        if (pc && pc.localDescription?.type === 'offer' && pc.signalingState === 'stable') {
          try {
            const offer = await pc.createOffer({ iceRestart: true });
            if (sessionTokenRef.current !== token) return;
            await pc.setLocalDescription(offer);
            if (sessionTokenRef.current !== token) return;
            void emitSocketEvent('call:offer', { callId: data.callId, sdp: offer });
          } catch {
            /* giữ nguyên trạng thái nếu ICE restart không khả dụng */
          }
        }
      },
    );

    return () => {
      offIncoming();
      offAccepted();
      offOffer();
      offAnswer();
      offIce();
      offHandled();
      offEnded();
      offBusy();
      offError();
      offResumed();
    };
  }, [cleanup, createPeerConnection, emitSocketEvent, flushQueuedIce, onSocketEvent, show, t]);

  const startCall = useCallback(
    async (params: { conversationId: string; peer: CallPeerInfo; kind: CallKind }) => {
      if (statusRef.current !== 'IDLE' || startingRef.current) return;
      startingRef.current = true;
      const token = ++sessionTokenRef.current;
      statusRef.current = 'OUTGOING';
      kindRef.current = params.kind;
      setConversationId(params.conversationId);
      setPeer(params.peer);
      setKind(params.kind);
      setStatus('OUTGOING');

      try {
        const stream = await acquireMedia(params.kind);
        if (sessionTokenRef.current !== token) {
          stream?.getTracks().forEach((track) => track.stop());
          return;
        }
        if (!stream) {
          cleanup();
          return;
        }
        localStreamRef.current = stream;
        setLocalStream(stream);

        const ack = await emitSocketEvent<{ ok: boolean; callId?: string; message?: string }>(
          'call:invite',
          {
            conversationId: params.conversationId,
            calleeId: params.peer.accountId,
            kind: params.kind,
          },
          true,
        );
        if (sessionTokenRef.current !== token) {
          if (ack?.ok && ack.callId) {
            void emitSocketEvent('call:cancel', { callId: ack.callId });
          }
          return;
        }
        if (!ack || !ack.ok || !ack.callId) {
          if (ack?.message) show('error', ack.message);
          cleanup();
          return;
        }
        callIdRef.current = ack.callId;
        setCallId(ack.callId);
      } finally {
        if (sessionTokenRef.current === token) {
          startingRef.current = false;
        }
      }
    },
    [acquireMedia, cleanup, emitSocketEvent, show],
  );

  const acceptCall = useCallback(async () => {
    const activeId = callIdRef.current;
    if (!activeId || acceptingRef.current) return;
    acceptingRef.current = true;
    const token = sessionTokenRef.current;

    try {
      const stream = await acquireMedia(kindRef.current);
      if (sessionTokenRef.current !== token || callIdRef.current !== activeId) {
        stream?.getTracks().forEach((track) => track.stop());
        return;
      }
      if (!stream) {
        void emitSocketEvent('call:reject', { callId: activeId });
        cleanup();
        return;
      }
      localStreamRef.current = stream;
      setLocalStream(stream);

      const ack = await emitSocketEvent<{ ok: boolean }>(
        'call:accept',
        { callId: activeId },
        true,
      );
      if (sessionTokenRef.current !== token || callIdRef.current !== activeId) {
        if (ack?.ok) {
          void emitSocketEvent('call:end', { callId: activeId });
        }
        return;
      }
      if (!ack?.ok) {
        cleanup();
        return;
      }
      statusRef.current = 'CONNECTING';
      setStatus('CONNECTING');
    } finally {
      if (sessionTokenRef.current === token) {
        acceptingRef.current = false;
      }
    }
  }, [acquireMedia, cleanup, emitSocketEvent]);

  const rejectCall = useCallback(() => {
    if (callIdRef.current) {
      void emitSocketEvent('call:reject', { callId: callIdRef.current });
    }
    cleanup();
  }, [cleanup, emitSocketEvent]);

  const endCall = useCallback(() => {
    const activeId = callIdRef.current;
    if (activeId) {
      const ev = statusRef.current === 'OUTGOING' ? 'call:cancel' : 'call:end';
      void emitSocketEvent(ev, { callId: activeId });
    }
    cleanup();
  }, [cleanup, emitSocketEvent]);

  const toggleMic = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const nextMuted = !micMuted;
    stream.getAudioTracks().forEach((track) => {
      track.enabled = !nextMuted;
    });
    setMicMuted(nextMuted);
  }, [micMuted]);

  const toggleCamera = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const nextOff = !cameraOff;
    stream.getVideoTracks().forEach((track) => {
      track.enabled = !nextOff;
    });
    setCameraOff(nextOff);
  }, [cameraOff]);

  const value = useMemo<CallContextValue>(
    () => ({
      status,
      callId,
      conversationId,
      kind,
      peer,
      localStream,
      remoteStream,
      micMuted,
      cameraOff,
      elapsedSec,
      startCall,
      acceptCall,
      rejectCall,
      endCall,
      toggleMic,
      toggleCamera,
    }),
    [
      status,
      callId,
      conversationId,
      kind,
      peer,
      localStream,
      remoteStream,
      micMuted,
      cameraOff,
      elapsedSec,
      startCall,
      acceptCall,
      rejectCall,
      endCall,
      toggleMic,
      toggleCamera,
    ],
  );

  return <CallContext.Provider value={value}>{children}</CallContext.Provider>;
}

const FALLBACK_CALL: CallContextValue = {
  status: 'IDLE',
  callId: null,
  conversationId: null,
  kind: 'AUDIO',
  peer: null,
  localStream: null,
  remoteStream: null,
  micMuted: false,
  cameraOff: false,
  elapsedSec: 0,
  startCall: async () => {},
  acceptCall: async () => {},
  rejectCall: () => {},
  endCall: () => {},
  toggleMic: () => {},
  toggleCamera: () => {},
};

export function useCall(): CallContextValue {
  return useContext(CallContext) ?? FALLBACK_CALL;
}
