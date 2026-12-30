import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CallOverlay } from './CallOverlay';

const acceptCall = vi.fn();
const rejectCall = vi.fn();
const endCall = vi.fn();
const toggleMic = vi.fn();
const toggleCamera = vi.fn();

const mockState: Record<string, unknown> = {
  status: 'INCOMING',
  callId: 'call-1',
  conversationId: 'conv-1',
  kind: 'VIDEO',
  peer: { accountId: 'acc-2', fullName: 'Nguyễn Văn B', avatarUrl: null },
  localStream: null,
  remoteStream: null,
  micMuted: false,
  cameraOff: false,
  elapsedSec: 75,
  startCall: vi.fn(),
  acceptCall,
  rejectCall,
  endCall,
  toggleMic,
  toggleCamera,
};

vi.mock('../../lib/use-webrtc-call', () => ({
  useCall: () => mockState,
}));

describe('CallOverlay', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('hiển thị màn hình cuộc gọi video đến với nút Nhận và Từ chối', () => {
    mockState.status = 'INCOMING';
    mockState.kind = 'VIDEO';
    render(<CallOverlay />);

    expect(screen.getByText('Nguyễn Văn B')).toBeTruthy();
    expect(screen.getByText('Cuộc gọi video đến')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Nhận cuộc gọi' }));
    expect(acceptCall).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Từ chối cuộc gọi' }));
    expect(rejectCall).toHaveBeenCalledTimes(1);
  });

  it('hiển thị đồng hồ tabular-nums và các nút bật/tắt mic, cam, kết thúc khi ACTIVE', () => {
    mockState.status = 'ACTIVE';
    mockState.kind = 'VIDEO';
    mockState.elapsedSec = 75;
    render(<CallOverlay />);

    expect(screen.getByText('01:15')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Tắt micro' }));
    expect(toggleMic).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Tắt camera' }));
    expect(toggleCamera).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Kết thúc cuộc gọi' }));
    expect(endCall).toHaveBeenCalledTimes(1);
  });
});
