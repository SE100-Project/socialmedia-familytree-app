import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../components/ui';
import { mediaApi } from '../lib/media-api';
import { messagingApi, type ConversationDetail, type ConversationSummary, type MessageView } from '../lib/messaging-api';
import { MessagesPage } from './MessagesPage';

const sendMessageWs = vi.fn();
const markReadWs = vi.fn();
const startCall = vi.fn();
const mockChatSocket = {
  connected: true,
  unreadConversations: 0,
  unreadMessages: 0,
  onlineIds: new Set(['acc-2']),
  offlineIds: new Set<string>(),
  setActiveConversationId: vi.fn(),
  setUnreadTotal: vi.fn(),
  syncMutedConversations: vi.fn(),
  setConversationMutedUntil: vi.fn(),
  refreshUnreadCount: vi.fn().mockResolvedValue(undefined),
  onMessageNew: () => () => {},
  onMessageRecalled: () => () => {},
  onMessageReaction: () => () => {},
  onConversationRead: () => () => {},
  onTypingUpdate: () => () => {},
  sendMessageWs,
  markReadWs,
  emitTypingStart: vi.fn(),
  emitTypingStop: vi.fn(),
};

vi.mock('../lib/me', () => ({
  useMe: () => ({
    user: {
      id: 'acc-1',
      accountCode: 'ACC001',
      profileId: 'prof-1',
      clanId: 'clan-1',
      roles: [],
      displayName: 'Nguyễn A',
    },
    loading: false,
  }),
  isPureTechSupport: () => false,
}));

vi.mock('../lib/use-chat-socket', () => ({
  useChatSocket: () => mockChatSocket,
}));

const mockCall = {
  status: 'IDLE' as const,
  callId: null,
  conversationId: null,
  kind: 'AUDIO' as const,
  peer: null,
  localStream: null,
  remoteStream: null,
  micMuted: false,
  cameraOff: false,
  elapsedSec: 0,
  startCall,
  acceptCall: vi.fn(),
  rejectCall: vi.fn(),
  endCall: vi.fn(),
  toggleMic: vi.fn(),
  toggleCamera: vi.fn(),
};

vi.mock('../lib/use-webrtc-call', () => ({
  useCall: () => mockCall,
}));

const sampleConv: ConversationSummary = {
  id: 'conv-1',
  clanId: 'clan-1',
  type: 'DIRECT',
  name: 'Nguyễn B',
  avatarUrl: null,
  branchId: null,
  onlyAdminsCanPost: false,
  myRole: 'MEMBER',
  mutedUntil: null,
  lastReadAt: null,
  lastReadMsgId: null,
  unreadCount: 1,
  memberCount: 2,
  peer: {
    accountId: 'acc-2',
    fullName: 'Nguyễn B',
    avatarUrl: null,
    generation: 3,
    branchName: 'Chi Nhất',
    isOnline: true,
  },
  lastMessage: {
    id: 'm1',
    type: 'TEXT',
    senderId: 'acc-2',
    content: 'Gửi tài liệu nhé',
    hasAttachments: true,
    recalledAt: null,
    deletedByModAt: null,
    createdAt: '2026-12-30T08:00:00.000Z',
  },
  lastMessageAt: '2026-12-30T08:00:00.000Z',
  createdAt: '2026-12-30T07:00:00.000Z',
};

const sampleDetail: ConversationDetail = {
  ...sampleConv,
  members: [
    {
      accountId: 'acc-1',
      fullName: 'Nguyễn A',
      avatarUrl: null,
      generation: 3,
      branchName: 'Chi Nhất',
      role: 'MEMBER',
    },
    {
      accountId: 'acc-2',
      fullName: 'Nguyễn B',
      avatarUrl: null,
      generation: 3,
      branchName: 'Chi Nhất',
      role: 'MEMBER',
      isOnline: true,
    },
  ],
  blockStatus: { isBlocked: false, blockedByMe: false, blockedByOther: false },
};

const sampleMessage: MessageView = {
  id: 'm1',
  conversationId: 'conv-1',
  senderId: 'acc-2',
  senderName: 'Nguyễn B',
  senderAvatarUrl: null,
  type: 'TEXT',
  clientMessageId: null,
  content: 'Gửi tài liệu nhé',
  replyTo: null,
  callMeta: null,
  attachments: [
    {
      id: 'att-1',
      mediaAssetId: 'doc-1',
      kind: 'DOCUMENT',
      fileName: 'gia-pha-2026.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 2048,
      width: null,
      height: null,
      durationSec: null,
      url: 'https://example.com/gia-pha-2026.pdf',
      thumbnailUrl: null,
      sortOrder: 0,
    },
  ],
  reactions: [],
  recalledAt: null,
  deletedByModAt: null,
  createdAt: '2026-12-30T08:00:00.000Z',
};

function renderPage(initialEntry: string) {
  return render(
    <ToastProvider>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/messages" element={<MessagesPage />} />
          <Route path="/messages/:conversationId" element={<MessagesPage />} />
        </Routes>
      </MemoryRouter>
    </ToastProvider>,
  );
}

describe('MessagesPage', () => {
  afterEach(() => cleanup());

  beforeEach(() => {
    window.sessionStorage.clear();
    vi.restoreAllMocks();
    sendMessageWs.mockReset();
    markReadWs.mockReset();
    vi.spyOn(messagingApi, 'listConversations').mockResolvedValue({
      items: [sampleConv],
      nextCursor: null,
      totalUnreadCount: 1,
    });
    vi.spyOn(messagingApi, 'getConversationDetail').mockResolvedValue(sampleDetail);
    vi.spyOn(messagingApi, 'listMessages').mockResolvedValue({
      items: [sampleMessage],
      nextCursor: null,
      prevCursor: null,
    });
    vi.spyOn(messagingApi, 'searchChatMembers').mockResolvedValue({ items: [] });
  });

  it('hiển thị danh sách hội thoại, thẻ tải tệp tài liệu và gửi tin nhắn qua Socket.IO', async () => {
    sendMessageWs.mockResolvedValue({
      ok: true,
      message: { ...sampleMessage, id: 'm2', senderId: 'acc-1', content: 'Đã nhận được rồi', attachments: [] },
    });

    renderPage('/messages/conv-1');

    expect(await screen.findByText('gia-pha-2026.pdf')).toBeTruthy();
    const downloadLink = screen.getByRole('link', { name: /gia-pha-2026\.pdf/i });
    expect(downloadLink.getAttribute('download')).toBe('gia-pha-2026.pdf');

    const input = screen.getByLabelText('Nội dung tin nhắn');
    fireEvent.change(input, { target: { value: 'Đã nhận được rồi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi tin nhắn' }));

    await waitFor(() => {
      expect(sendMessageWs).toHaveBeenCalledWith(
        expect.objectContaining({ conversationId: 'conv-1', content: 'Đã nhận được rồi' }),
      );
    });
    expect(await screen.findByText('Đã nhận được rồi')).toBeTruthy();
  });

  it('khóa khung nhập khi phòng bật chế độ chỉ quản trị viên nhắn', async () => {
    vi.spyOn(messagingApi, 'getConversationDetail').mockResolvedValueOnce({
      ...sampleDetail,
      type: 'CLAN',
      onlyAdminsCanPost: true,
      myRole: 'MEMBER',
    });

    renderPage('/messages/conv-1');
    expect(
      await screen.findByText('Chỉ quản trị viên mới có thể gửi tin nhắn trong phòng này.'),
    ).toBeTruthy();
  });

  it('khóa khung nhập và hiện nút Bỏ chặn khi đang chặn 1-1', async () => {
    vi.spyOn(messagingApi, 'getConversationDetail').mockResolvedValueOnce({
      ...sampleDetail,
      blockStatus: { isBlocked: true, blockedByMe: true, blockedByOther: false },
    });
    renderPage('/messages/conv-1');
    expect(await screen.findByRole('button', { name: 'Bỏ chặn' })).toBeTruthy();
  });

  it('hiển thị bubble CALL_LOG và kích hoạt gọi thoại từ header / nút Gọi lại', async () => {
    startCall.mockReset();
    vi.spyOn(messagingApi, 'listMessages').mockResolvedValueOnce({
      items: [
        {
          ...sampleMessage,
          id: 'call-log-1',
          type: 'CALL_LOG',
          content: null,
          attachments: [],
          callMeta: {
            callId: 'c1',
            kind: 'AUDIO',
            status: 'MISSED',
            durationSec: 0,
            callerId: 'acc-2',
            calleeId: 'acc-1',
          },
        },
      ],
      nextCursor: null,
      prevCursor: null,
    });

    renderPage('/messages/conv-1');

    expect(await screen.findByText('Cuộc gọi nhỡ')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Gọi thoại' }));
    expect(startCall).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: 'conv-1', kind: 'AUDIO' }),
    );
  });

  it('mở dialog Tin nhắn mới', async () => {
    renderPage('/messages');
    const buttons = await screen.findAllByRole('button', { name: /Tin nhắn mới/i });
    expect(buttons.length).toBeGreaterThanOrEqual(1);
    fireEvent.click(buttons[0]!);
    expect(await screen.findByRole('dialog', { name: 'Tin nhắn mới' })).toBeTruthy();
  });

  it('tìm trực tiếp thành viên ở cột trái (lọc trùng 1-1 đã có) và mở cuộc trò chuyện ngay', async () => {
    const searchSpy = vi.spyOn(messagingApi, 'searchChatMembers').mockResolvedValue({
      items: [
        {
          accountId: 'acc-2',
          fullName: 'Nguyễn B',
          avatarUrl: null,
          generation: 3,
          branchName: 'Chi Nhất',
        },
        {
          accountId: 'acc-3',
          fullName: 'Nguyễn C',
          avatarUrl: null,
          generation: 4,
          branchName: 'Chi Hai',
        },
      ],
    });
    const openDirectSpy = vi.spyOn(messagingApi, 'openDirectConversation').mockResolvedValue({
      ...sampleDetail,
      id: 'conv-3',
      name: 'Nguyễn C',
      peer: {
        accountId: 'acc-3',
        fullName: 'Nguyễn C',
        avatarUrl: null,
        generation: 4,
        branchName: 'Chi Hai',
        isOnline: false,
      },
    });
    vi.spyOn(messagingApi, 'getConversationDetail').mockResolvedValueOnce({
      ...sampleDetail,
      id: 'conv-3',
      name: 'Nguyễn C',
      peer: {
        accountId: 'acc-3',
        fullName: 'Nguyễn C',
        avatarUrl: null,
        generation: 4,
        branchName: 'Chi Hai',
        isOnline: false,
      },
    });
    vi.spyOn(messagingApi, 'listMessages').mockResolvedValueOnce({
      items: [],
      nextCursor: null,
      prevCursor: null,
    });

    renderPage('/messages');
    await screen.findByText('Nguyễn B');

    const searchInput = screen.getByPlaceholderText('Tìm hội thoại hoặc thành viên...');
    fireEvent.change(searchInput, { target: { value: 'Nguyễn' } });

    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledWith('Nguyễn', 10);
    });
    expect(await screen.findByText('Thành viên')).toBeTruthy();
    expect(screen.getByText('Hội thoại')).toBeTruthy();
    expect(screen.getAllByText('Nguyễn B')).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: /Nguyễn C/i }));

    await waitFor(() => {
      expect(openDirectSpy).toHaveBeenCalledWith({ targetAccountId: 'acc-3' });
    });
    expect(await screen.findByRole('heading', { name: 'Nguyễn C' })).toBeTruthy();
  });

  it('mở lightbox PhotoViewer khi bấm vào ảnh đính kèm trong chat', async () => {
    vi.spyOn(messagingApi, 'listMessages').mockResolvedValueOnce({
      items: [
        {
          ...sampleMessage,
          id: 'img-msg-1',
          content: null,
          attachments: [
            {
              id: 'img-att-1',
              mediaAssetId: 'm-img-1',
              kind: 'IMAGE',
              fileName: 'anh-gio-to.jpg',
              mimeType: 'image/jpeg',
              sizeBytes: 4096,
              width: 800,
              height: 600,
              durationSec: null,
              url: 'https://example.com/anh-gio-to.jpg',
              thumbnailUrl: 'https://example.com/anh-gio-to-thumb.jpg',
              sortOrder: 0,
            },
          ],
        },
      ],
      nextCursor: null,
      prevCursor: null,
    });

    renderPage('/messages/conv-1');

    const imgBtn = await screen.findByRole('button', { name: 'Xem ảnh anh-gio-to.jpg' });
    fireEvent.click(imgBtn);
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });

  it('dán ảnh trực tiếp vào ô nhập tin nhắn để tải tệp đính kèm', async () => {
    const uploadSpy = vi.spyOn(mediaApi, 'uploadChatAttachment').mockResolvedValueOnce({
      id: 'asset-paste-1',
      fileName: 'clipboard.png',
      mimeType: 'image/png',
      sizeBytes: 1024,
      url: 'https://example.com/clipboard.png',
      kind: 'IMAGE',
      status: 'READY',
    } as never);

    renderPage('/messages/conv-1');
    const input = await screen.findByLabelText('Nội dung tin nhắn');
    const file = new File(['abc'], 'clipboard.png', { type: 'image/png' });

    fireEvent.paste(input, {
      clipboardData: {
        files: [file],
        items: [],
      },
    });

    await waitFor(() => {
      expect(uploadSpy).toHaveBeenCalledWith(file);
    });
    expect(await screen.findByText('clipboard.png')).toBeTruthy();
  });

  it('gom cụm các tin nhắn liên tiếp của cùng một người gửi trong 5 phút', async () => {
    vi.spyOn(messagingApi, 'listMessages').mockResolvedValueOnce({
      items: [
        {
          ...sampleMessage,
          id: 'g-1',
          senderId: 'acc-2',
          content: 'Tin đầu cụm',
          attachments: [],
          createdAt: '2026-12-30T08:00:00.000Z',
        },
        {
          ...sampleMessage,
          id: 'g-2',
          senderId: 'acc-2',
          content: 'Tin cuối cụm',
          attachments: [],
          createdAt: '2026-12-30T08:02:00.000Z',
        },
      ],
      nextCursor: null,
      prevCursor: null,
    });

    renderPage('/messages/conv-1');
    const firstBubble = await screen.findByText('Tin đầu cụm');
    const lastBubble = await screen.findByText('Tin cuối cụm');

    expect(firstBubble.closest('.msg-row')?.className).toContain('is-group-start');
    expect(lastBubble.closest('.msg-row')?.className).toContain('is-group-end');
    expect(screen.getAllByText(/15:02|08:02/)).toHaveLength(1);
    expect(screen.queryByText(/15:00|08:00/)).toBeNull();
  });

  it('gửi lạc quan: hiện Gửi lỗi + nút Thử lại khi lỗi mạng và gửi lại thành công', async () => {
    sendMessageWs
      .mockResolvedValueOnce({ ok: false, message: 'Mạng chập chờn' })
      .mockResolvedValueOnce({
        ok: true,
        message: {
          ...sampleMessage,
          id: 'm-retry-ok',
          senderId: 'acc-1',
          content: 'Tin thử lại',
          attachments: [],
        },
      });

    renderPage('/messages/conv-1');
    const input = await screen.findByLabelText('Nội dung tin nhắn');
    fireEvent.change(input, { target: { value: 'Tin thử lại' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi tin nhắn' }));

    expect(await screen.findByText('Gửi lỗi')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));

    await waitFor(() => {
      expect(sendMessageWs).toHaveBeenCalledTimes(2);
    });
    expect(screen.queryByText('Gửi lỗi')).toBeNull();
    expect(screen.getByText('Tin thử lại')).toBeTruthy();
  });

  it('lưu bản nháp theo từng hội thoại và hiển thị nhãn Bản nháp ở cột trái', async () => {
    const conv2: ConversationSummary = {
      ...sampleConv,
      id: 'conv-2',
      name: 'Nguyễn D',
      peer: {
        accountId: 'acc-4',
        fullName: 'Nguyễn D',
        avatarUrl: null,
        generation: 4,
        branchName: 'Chi Ba',
        isOnline: false,
      },
    };
    vi.spyOn(messagingApi, 'listConversations').mockResolvedValue({
      items: [sampleConv, conv2],
      nextCursor: null,
      totalUnreadCount: 0,
    });
    vi.spyOn(messagingApi, 'getConversationDetail').mockImplementation(async (id) => ({
      ...sampleDetail,
      id,
      name: id === 'conv-2' ? 'Nguyễn D' : 'Nguyễn B',
    }));

    renderPage('/messages/conv-1');
    const input = await screen.findByLabelText('Nội dung tin nhắn');
    fireEvent.change(input, { target: { value: 'Chưa gửi xong' } });

    fireEvent.click(screen.getByRole('button', { name: /Nguyễn D/i }));
    await screen.findByRole('heading', { name: 'Nguyễn D' });
    expect(await screen.findByText(/Bản nháp/)).toBeTruthy();
    expect(screen.getByText(/Chưa gửi xong/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Nguyễn B/i }));
    await screen.findByRole('heading', { name: 'Nguyễn B' });
    const restoredInput = screen.getByLabelText('Nội dung tin nhắn') as HTMLTextAreaElement;
    expect(restoredInput.value).toBe('Chưa gửi xong');
  });

  it('tự nhận diện link và yêu cầu xác nhận 2 bước khi thu hồi tin nhắn', async () => {
    const recallSpy = vi.spyOn(messagingApi, 'recallOrModerateMessage').mockResolvedValueOnce({
      ...sampleMessage,
      id: 'm-link',
      senderId: 'acc-1',
      content: 'Tin nhắn đã được thu hồi',
      attachments: [],
      recalledAt: '2026-12-30T08:10:00.000Z',
    });
    vi.spyOn(messagingApi, 'listMessages').mockResolvedValueOnce({
      items: [
        {
          ...sampleMessage,
          id: 'm-link',
          senderId: 'acc-1',
          content: 'Xem tại https://example.com/tai-lieu.',
          attachments: [],
        },
      ],
      nextCursor: null,
      prevCursor: null,
    });

    renderPage('/messages/conv-1');
    const link = await screen.findByRole('link', { name: 'https://example.com/tai-lieu' });
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');

    fireEvent.click(screen.getByRole('button', { name: 'Thu hồi tin nhắn' }));
    expect(recallSpy).not.toHaveBeenCalled();

    fireEvent.click(await screen.findByRole('button', { name: 'Xác nhận thu hồi' }));
    await waitFor(() => {
      expect(recallSpy).toHaveBeenCalledWith('m-link');
    });
  });

  it('hiển thị Đời · Chi trong phòng Toàn họ và mục Ảnh & Tệp đã gửi trong ngăn thông tin', async () => {
    vi.spyOn(messagingApi, 'getConversationDetail').mockResolvedValueOnce({
      ...sampleDetail,
      type: 'CLAN',
      name: 'Cả họ Nguyễn',
    });

    renderPage('/messages/conv-1');
    const lineageMatches = await screen.findAllByText(/Đời 3 · Chi Nhất/);
    expect(lineageMatches.some((el) => el.classList.contains('msg-sender-lineage'))).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Thông tin hội thoại' }));
    expect(await screen.findByText('Ảnh & Tệp đã gửi')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: /Tệp \(1\)/i }));
    expect(screen.getAllByText('gia-pha-2026.pdf').length).toBeGreaterThanOrEqual(2);
  });

  it('hiển thị Đời · Chi cho hội thoại 1-1 ở danh sách cột trái, tiêu đề và ngăn thông tin', async () => {
    renderPage('/messages/conv-1');

    expect(await screen.findByText('Đời 3 · Chi Nhất')).toBeTruthy();
    expect(screen.getByText(/Đang hoạt động · Đời 3 · Chi Nhất/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Thông tin hội thoại' }));
    expect((await screen.findAllByText('Đời 3 · Chi Nhất')).length).toBeGreaterThanOrEqual(2);
  });
});
