import { createHmac } from 'node:crypto';
import { ForbiddenException } from '@nestjs/common';
import { CallEndReason, CallKind, MessageType } from '@prisma/client';
import { ChatMemberContext } from '../messaging/chat-member.guard';
import { PrismaService } from '../prisma/prisma.service';
import {
  CALL_CONNECTING_TIMEOUT_MS,
  CALL_DISCONNECT_GRACE_MS,
  CallRegistryService,
} from './call-registry.service';
import { CallController } from './call.controller';

const ctxA: ChatMemberContext = {
  accountId: 'acc-1',
  clanId: 'clan-1',
  profileId: 'prof-1',
  branchId: 'branch-1',
  fullName: 'Nguyễn A',
  isClanHead: false,
  headBranchIds: [],
};

describe('CallingModule', () => {
  const prisma = {
    conversation: {
      findFirst: jest.fn(),
      update: jest.fn(),
    },
    userBlock: {
      findFirst: jest.fn(),
    },
    message: {
      create: jest.fn(),
    },
  };
  let registry: CallRegistryService;
  let controller: CallController;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    prisma.conversation.findFirst.mockResolvedValue({
      id: 'conv-1',
      members: [{ accountId: 'acc-1' }, { accountId: 'acc-2' }],
    });
    prisma.userBlock.findFirst.mockResolvedValue(null);
    prisma.message.create.mockImplementation(({ data }) =>
      Promise.resolve({
        id: 'log-1',
        conversationId: data.conversationId,
        senderId: data.senderId,
        type: data.type,
        callMeta: data.callMeta,
        createdAt: new Date(),
        sender: { id: 'acc-1', displayName: 'Nguyễn A', profile: null },
      }),
    );
    prisma.conversation.update.mockResolvedValue({});
    registry = new CallRegistryService(prisma as unknown as PrismaService);
    controller = new CallController(registry);
  });

  afterEach(() => {
    registry.onModuleDestroy();
    jest.useRealTimers();
    delete process.env.TURN_URLS;
    delete process.env.TURN_SECRET;
    delete process.env.STUN_URLS;
  });

  it('hoàn thành luồng invite -> accept -> relay -> markActive -> end và ghi CALL_LOG', async () => {
    const res = await registry.initiateCall({
      ctx: ctxA,
      conversationId: 'conv-1',
      calleeId: 'acc-2',
      callerSocketId: 'sock-a',
      kind: CallKind.VIDEO,
      onTimeout: jest.fn(),
    });
    expect(res.busy).toBe(false);
    if (res.busy) return;

    const callId = res.session.callId;
    registry.acceptCall(callId, 'acc-2', 'sock-b');
    expect(registry.getRelayPeerSocketId(callId, 'sock-a')).toBe('sock-b');
    expect(registry.getRelayPeerSocketId(callId, 'sock-b')).toBe('sock-a');
    expect(registry.getRelayPeerSocketId(callId, 'sock-intruder')).toBeNull();

    registry.markActive(callId, 'acc-1');
    jest.advanceTimersByTime(12_000);

    const ended = await registry.terminateCall(callId, 'acc-1');
    expect(ended.reason).toBe(CallEndReason.COMPLETED);
    expect(ended.durationSec).toBe(12);
    expect(prisma.message.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: MessageType.CALL_LOG,
          callMeta: expect.objectContaining({ status: CallEndReason.COMPLETED, durationSec: 12 }),
        }),
      }),
    );
  });

  it('tự hủy MISSED sau 45 giây nếu không ai bắt máy', async () => {
    const onTimeout = jest.fn();
    const res = await registry.initiateCall({
      ctx: ctxA,
      conversationId: 'conv-1',
      calleeId: 'acc-2',
      callerSocketId: 'sock-a',
      kind: CallKind.AUDIO,
      onTimeout,
    });
    expect(res.busy).toBe(false);

    await jest.advanceTimersByTimeAsync(45_000);

    expect(onTimeout).toHaveBeenCalledWith(
      expect.objectContaining({ reason: CallEndReason.MISSED, durationSec: 0 }),
    );
  });

  it('trả BUSY khi 1 trong 2 đang trong cuộc gọi khác và chặn CALL_BLOCKED khi có UserBlock', async () => {
    await registry.initiateCall({
      ctx: ctxA,
      conversationId: 'conv-1',
      calleeId: 'acc-2',
      callerSocketId: 'sock-a',
      kind: CallKind.AUDIO,
      onTimeout: jest.fn(),
    });
    const busy = await registry.initiateCall({
      ctx: ctxA,
      conversationId: 'conv-1',
      calleeId: 'acc-2',
      callerSocketId: 'sock-a2',
      kind: CallKind.AUDIO,
      onTimeout: jest.fn(),
    });
    expect(busy.busy).toBe(true);

    prisma.userBlock.findFirst.mockResolvedValue({ id: 'blk-1' });
    await expect(
      registry.initiateCall({
        ctx: ctxA,
        conversationId: 'conv-1',
        calleeId: 'acc-2',
        callerSocketId: 'sock-a',
        kind: CallKind.AUDIO,
        onTimeout: jest.fn(),
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('kết thúc cuộc gọi sau grace period 10s khi mất socket', async () => {
    const onEnded = jest.fn();
    const res = await registry.initiateCall({
      ctx: ctxA,
      conversationId: 'conv-1',
      calleeId: 'acc-2',
      callerSocketId: 'sock-a',
      kind: CallKind.AUDIO,
      onTimeout: jest.fn(),
    });
    if (res.busy) return;
    registry.acceptCall(res.session.callId, 'acc-2', 'sock-b');
    registry.markActive(res.session.callId, 'acc-1');
    registry.handleSocketDisconnect('sock-a', onEnded);

    await jest.advanceTimersByTimeAsync(CALL_DISCONNECT_GRACE_MS);

    expect(onEnded).toHaveBeenCalledWith(
      expect.objectContaining({ reason: CallEndReason.COMPLETED }),
    );
  });

  it('CallController trả STUN mặc định và sinh HMAC TURN credential khi có TURN_SECRET', () => {
    const defaultCfg = controller.getIceServers(ctxA);
    expect(defaultCfg.iceServers).toHaveLength(1);
    expect(defaultCfg.ringTimeoutMs).toBe(45_000);

    process.env.TURN_URLS = 'turn:turn.example.com:3478';
    process.env.TURN_SECRET = 'super-secret-hmac';
    const turnCfg = controller.getIceServers(ctxA);
    expect(turnCfg.iceServers).toHaveLength(2);
    const turnServer = turnCfg.iceServers[1];
    expect(turnServer).toMatchObject({
      urls: ['turn:turn.example.com:3478'],
      username: expect.stringMatching(/^\d+:acc-1$/),
      credential: expect.any(String),
    });
    const expectedCredential = createHmac('sha1', 'super-secret-hmac')
      .update(turnServer.username!)
      .digest('base64');
    expect(turnServer.credential).toBe(expectedCredential);
  });

  it('tự kết thúc FAILED nếu kẹt ở CONNECTING quá 30 giây', async () => {
    const onTimeout = jest.fn();
    const res = await registry.initiateCall({
      ctx: ctxA,
      conversationId: 'conv-1',
      calleeId: 'acc-2',
      callerSocketId: 'sock-a',
      kind: CallKind.VIDEO,
      onTimeout: jest.fn(),
    });
    if (res.busy) return;
    registry.acceptCall(res.session.callId, 'acc-2', 'sock-b', onTimeout);

    await jest.advanceTimersByTimeAsync(CALL_CONNECTING_TIMEOUT_MS);

    expect(onTimeout).toHaveBeenCalledWith(
      expect.objectContaining({ reason: CallEndReason.FAILED, durationSec: 0 }),
    );
    expect(registry.getSession(res.session.callId)).toBeNull();
  });

  it('hủy disconnectTimer và gắn socket mới khi nối lại trong 10 giây', async () => {
    const onEnded = jest.fn();
    const res = await registry.initiateCall({
      ctx: ctxA,
      conversationId: 'conv-1',
      calleeId: 'acc-2',
      callerSocketId: 'sock-a',
      kind: CallKind.AUDIO,
      onTimeout: jest.fn(),
    });
    if (res.busy) return;
    registry.acceptCall(res.session.callId, 'acc-2', 'sock-b');
    registry.markActive(res.session.callId, 'acc-1');

    registry.handleSocketDisconnect('sock-a', onEnded);
    await jest.advanceTimersByTimeAsync(4_000);

    const resumed = registry.rebindAccountSocket('acc-1', 'sock-a-new');
    expect(resumed?.callerSocketId).toBe('sock-a-new');
    expect(registry.getRelayPeerSocketId(res.session.callId, 'sock-a-new')).toBe('sock-b');
    expect(registry.getRelayPeerSocketId(res.session.callId, 'sock-b')).toBe('sock-a-new');

    await jest.advanceTimersByTimeAsync(CALL_DISCONNECT_GRACE_MS);
    expect(onEnded).not.toHaveBeenCalled();
  });

  it('mở tab thứ 2 khi socket đang gọi vẫn còn kết nối KHÔNG cướp cuộc gọi của tab đang gọi', async () => {
    const res = await registry.initiateCall({
      ctx: ctxA,
      conversationId: 'conv-1',
      calleeId: 'acc-2',
      callerSocketId: 'sock-a',
      kind: CallKind.VIDEO,
      onTimeout: jest.fn(),
    });
    if (res.busy) return;
    registry.acceptCall(res.session.callId, 'acc-2', 'sock-b');
    registry.markActive(res.session.callId, 'acc-1');

    // Tab thứ hai của A và B mở khi tab đầu vẫn đang kết nối
    expect(registry.rebindAccountSocket('acc-1', 'sock-a-tab2')).toBeNull();
    expect(registry.rebindAccountSocket('acc-2', 'sock-b-tab2')).toBeNull();

    // Tín hiệu vẫn đi đúng giữa sock-a và sock-b
    expect(registry.getRelayPeerSocketId(res.session.callId, 'sock-a')).toBe('sock-b');
    expect(registry.getRelayPeerSocketId(res.session.callId, 'sock-b')).toBe('sock-a');
    expect(registry.getRelayPeerSocketId(res.session.callId, 'sock-a-tab2')).toBeNull();

    // Tab gọi chủ động gửi call:resume kèm callId vẫn rebind được
    const explicit = registry.rebindAccountSocket('acc-1', 'sock-a-tab2', res.session.callId);
    expect(explicit?.callerSocketId).toBe('sock-a-tab2');
  });

  it('tách disconnectTimer riêng cho hai bên: B quay lại không hủy timer của A', async () => {
    const onEnded = jest.fn();
    const res = await registry.initiateCall({
      ctx: ctxA,
      conversationId: 'conv-1',
      calleeId: 'acc-2',
      callerSocketId: 'sock-a',
      kind: CallKind.AUDIO,
      onTimeout: jest.fn(),
    });
    if (res.busy) return;
    registry.acceptCall(res.session.callId, 'acc-2', 'sock-b');
    registry.markActive(res.session.callId, 'acc-1');

    registry.handleSocketDisconnect('sock-a', onEnded);
    registry.handleSocketDisconnect('sock-b', onEnded);

    await jest.advanceTimersByTimeAsync(4_000);
    // Chỉ B quay lại
    expect(registry.rebindAccountSocket('acc-2', 'sock-b-new')?.calleeSocketId).toBe('sock-b-new');

    // Hết 10s kể từ lúc A mất kết nối -> cuộc gọi vẫn phải kết thúc
    await jest.advanceTimersByTimeAsync(CALL_DISCONNECT_GRACE_MS);
    expect(onEnded).toHaveBeenCalledTimes(1);
    expect(onEnded).toHaveBeenCalledWith(
      expect.objectContaining({ reason: CallEndReason.COMPLETED }),
    );
    expect(registry.getSession(res.session.callId)).toBeNull();
  });

  it('khi persistCallLog lỗi DB lúc timeout vẫn giải phóng session và gọi onTimeout', async () => {
    prisma.message.create.mockRejectedValueOnce(new Error('DB temporarily unavailable'));
    const onTimeout = jest.fn();
    const res = await registry.initiateCall({
      ctx: ctxA,
      conversationId: 'conv-1',
      calleeId: 'acc-2',
      callerSocketId: 'sock-a',
      kind: CallKind.AUDIO,
      onTimeout,
    });
    if (res.busy) return;

    await jest.advanceTimersByTimeAsync(45_000);

    expect(registry.getSession(res.session.callId)).toBeNull();
    expect(onTimeout).toHaveBeenCalledWith(
      expect.objectContaining({
        callId: res.session.callId,
        reason: CallEndReason.MISSED,
        callLogMessage: null,
      }),
    );
  });

  it('chặn gọi quá 5 lần trong 60 giây với mã CALL_RATE_LIMITED', async () => {
    for (let i = 0; i < 5; i++) {
      const res = await registry.initiateCall({
        ctx: ctxA,
        conversationId: 'conv-1',
        calleeId: 'acc-2',
        callerSocketId: `sock-a-${i}`,
        kind: CallKind.AUDIO,
        onTimeout: jest.fn(),
      });
      expect(res.busy).toBe(false);
      if (!res.busy) {
        await registry.terminateCall(res.session.callId, 'acc-1', CallEndReason.CANCELLED);
      }
    }

    await expect(
      registry.initiateCall({
        ctx: ctxA,
        conversationId: 'conv-1',
        calleeId: 'acc-2',
        callerSocketId: 'sock-a-6',
        kind: CallKind.AUDIO,
        onTimeout: jest.fn(),
      }),
    ).rejects.toThrow(ForbiddenException);
  });
});
