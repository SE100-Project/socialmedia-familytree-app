import { Mic, MicOff, Phone, PhoneOff, Video, VideoOff } from 'lucide-react';
import { useCallback, useRef } from 'react';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { useT } from '../../lib/i18n';
import { getInitials } from '../../lib/text';
import { useCall } from '../../lib/use-webrtc-call';
import { Avatar } from '../ui';
import '../../styles/calling.css';

function formatCallDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function CallOverlay() {
  const t = useT();
  const call = useCall();
  const stageRef = useRef<HTMLDivElement | null>(null);

  const isOpen = call.status !== 'IDLE';
  useFocusTrap({
    isOpen,
    containerRef: stageRef,
    onEscape: () => {
      if (call.status === 'INCOMING') call.rejectCall();
    },
  });

  const attachRemoteMedia = useCallback(
    (node: HTMLMediaElement | null) => {
      if (node && node.srcObject !== call.remoteStream) {
        node.srcObject = call.remoteStream;
      }
    },
    [call.remoteStream],
  );

  const attachLocalVideo = useCallback(
    (node: HTMLVideoElement | null) => {
      if (node && node.srcObject !== call.localStream) {
        node.srcObject = call.localStream;
      }
    },
    [call.localStream],
  );

  if (!isOpen || !call.peer) return null;

  const isVideo = call.kind === 'VIDEO';
  const statusLabel =
    call.status === 'INCOMING'
      ? isVideo
        ? t('Cuộc gọi video đến')
        : t('Cuộc gọi thoại đến')
      : call.status === 'OUTGOING'
        ? t('Đang gọi...')
        : call.status === 'CONNECTING'
          ? t('Đang kết nối...')
          : formatCallDuration(call.elapsedSec);

  return (
    <div
      className="call-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={call.peer.fullName}
    >
      <div className="call-stage" ref={stageRef}>
        {isVideo && call.remoteStream && (
          <video ref={attachRemoteMedia} autoPlay playsInline className="call-remote-video" />
        )}
        {!isVideo && call.remoteStream && <audio ref={attachRemoteMedia} autoPlay />}
        {isVideo && call.localStream && !call.cameraOff && (
          <video ref={attachLocalVideo} autoPlay muted playsInline className="call-local-pip" />
        )}

        <div className="call-header">
          {(!isVideo || !call.remoteStream) && (
            <Avatar
              src={call.peer.avatarUrl}
              name={call.peer.fullName}
              fallbackText={getInitials(call.peer.fullName)}
              size={88}
              tone="hoe"
              decorative
            />
          )}
          <h2 className="call-peer-name">{call.peer.fullName}</h2>
          <div className="call-status-line" aria-live="polite">
            {statusLabel}
          </div>
        </div>

        <div className="call-controls call-controls-scrim">
          {call.status === 'INCOMING' ? (
            <>
              <button
                type="button"
                className="call-btn is-end"
                aria-label={t('Từ chối cuộc gọi')}
                onClick={call.rejectCall}
              >
                <PhoneOff size={24} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="call-btn is-accept"
                aria-label={t('Nhận cuộc gọi')}
                onClick={() => void call.acceptCall()}
              >
                <Phone size={24} aria-hidden="true" />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className={`call-btn${call.micMuted ? ' is-toggled' : ''}`}
                aria-label={call.micMuted ? t('Bật micro') : t('Tắt micro')}
                onClick={call.toggleMic}
              >
                {call.micMuted ? <MicOff size={22} aria-hidden="true" /> : <Mic size={22} aria-hidden="true" />}
              </button>
              {isVideo && (
                <button
                  type="button"
                  className={`call-btn${call.cameraOff ? ' is-toggled' : ''}`}
                  aria-label={call.cameraOff ? t('Bật camera') : t('Tắt camera')}
                  onClick={call.toggleCamera}
                >
                  {call.cameraOff ? <VideoOff size={22} aria-hidden="true" /> : <Video size={22} aria-hidden="true" />}
                </button>
              )}
              <button
                type="button"
                className="call-btn is-end"
                aria-label={t('Kết thúc cuộc gọi')}
                onClick={call.endCall}
              >
                <PhoneOff size={24} aria-hidden="true" />
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
