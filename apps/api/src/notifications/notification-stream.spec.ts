import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { AddressInfo } from 'node:net';
import { INestApplication, Logger, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { AccountStatus, NotificationChannel } from '@prisma/client';
import type { Response as ExpressResponse } from 'express';
import { AuthModule } from '../auth/auth.module';
import { TokenRevocationService } from '../auth/token-revocation.service';
import { HttpExceptionFilter } from '../common/http-exception.filter';
import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationService } from './notification.service';
import {
  NOTIFICATION_STREAM_AUTH_CHECK_MS_TOKEN,
  NOTIFICATION_STREAM_PING_MS_TOKEN,
  NotificationStreamService,
} from './notification-stream.service';
import { NOTIFICATION_REF_TYPES, NOTIFICATION_TYPES } from './notification.types';
import { NotificationsModule } from './notifications.module';

interface ParsedSseEvent {
  event: string;
  data: { unreadCount: number; latestAt: string | null };
}

class SseTestClient {
  readonly status: number;
  readonly headers: Headers;
  readonly events: ParsedSseEvent[] = [];
  readonly rawComments: string[] = [];
  retryMs: number | null = null;
  closed = false;

  private readonly controller: AbortController;
  private readonly reader: ReadableStreamDefaultReader<Uint8Array> | null;
  private readonly waiters: Array<() => void> = [];
  private readonly closeWaiters: Array<() => void> = [];
  private readLoopPromise: Promise<void> | null = null;

  private constructor(
    status: number,
    headers: Headers,
    controller: AbortController,
    reader: ReadableStreamDefaultReader<Uint8Array> | null,
  ) {
    this.status = status;
    this.headers = headers;
    this.controller = controller;
    this.reader = reader;
    if (reader) {
      this.readLoopPromise = this.pump();
    } else {
      this.closed = true;
    }
  }

  static async connect(url: string, token?: string): Promise<SseTestClient> {
    const controller = new AbortController();
    const headers: Record<string, string> = {
      Accept: 'text/event-stream',
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const response = await fetch(url, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });

    const reader =
      response.ok && response.body ? response.body.getReader() : null;
    if (!response.ok) {
      await response.text().catch(() => undefined);
    }

    return new SseTestClient(response.status, response.headers, controller, reader);
  }

  private notifyWaiters(): void {
    const list = this.waiters.splice(0, this.waiters.length);
    for (const fn of list) {
      fn();
    }
  }

  private markClosed(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.notifyWaiters();
    const list = this.closeWaiters.splice(0, this.closeWaiters.length);
    for (const fn of list) {
      fn();
    }
  }

  private async pump(): Promise<void> {
    if (!this.reader) {
      this.markClosed();
      return;
    }
    const decoder = new TextDecoder();
    let buffer = '';

    try {
      while (true) {
        const { done, value } = await this.reader.read();
        if (done) {
          break;
        }
        buffer += decoder.decode(value, { stream: true });
        buffer = buffer.replace(/\r\n/g, '\n');

        let sepIndex = buffer.indexOf('\n\n');
        while (sepIndex !== -1) {
          const block = buffer.slice(0, sepIndex);
          buffer = buffer.slice(sepIndex + 2);
          this.parseBlock(block);
          sepIndex = buffer.indexOf('\n\n');
        }
      }
    } catch {
      // Abort hoặc server đóng luồng
    } finally {
      this.markClosed();
    }
  }

  private parseBlock(block: string): void {
    const lines = block.split('\n');
    let eventName = 'message';
    const dataLines: string[] = [];

    for (const line of lines) {
      if (line.startsWith(':')) {
        this.rawComments.push(line);
      } else if (line.startsWith('retry:')) {
        const ms = Number(line.slice('retry:'.length).trim());
        if (Number.isFinite(ms)) {
          this.retryMs = ms;
        }
      } else if (line.startsWith('event:')) {
        eventName = line.slice('event:'.length).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice('data:'.length).trim());
      }
    }

    if (dataLines.length > 0) {
      const payload = JSON.parse(dataLines.join('\n')) as {
        unreadCount: number;
        latestAt: string | null;
      };
      this.events.push({ event: eventName, data: payload });
    }
    this.notifyWaiters();
  }

  async waitForEvent(
    predicate: (ev: ParsedSseEvent, index: number) => boolean,
    timeoutMs = 3000,
  ): Promise<ParsedSseEvent> {
    const findMatch = () => {
      for (let i = 0; i < this.events.length; i += 1) {
        if (predicate(this.events[i], i)) {
          return this.events[i];
        }
      }
      return null;
    };

    const immediate = findMatch();
    if (immediate) {
      return immediate;
    }

    return new Promise<ParsedSseEvent>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(
          new Error(
            `Hết thời gian chờ sự kiện SSE (${timeoutMs}ms). Đã nhận: ${JSON.stringify(this.events)}`,
          ),
        );
      }, timeoutMs);
      timer.unref();

      const check = () => {
        const matched = findMatch();
        if (matched) {
          clearTimeout(timer);
          resolve(matched);
          return;
        }
        if (this.closed) {
          clearTimeout(timer);
          reject(
            new Error(
              `Luồng SSE đã đóng trước khi nhận sự kiện mong đợi. Đã nhận: ${JSON.stringify(this.events)}`,
            ),
          );
          return;
        }
        this.waiters.push(check);
      };

      this.waiters.push(check);
    });
  }

  async waitForComment(expected: string, timeoutMs = 3000): Promise<void> {
    if (this.rawComments.includes(expected)) {
      return;
    }
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Hết thời gian chờ dòng ${expected} (${timeoutMs}ms)`));
      }, timeoutMs);
      timer.unref();

      const check = () => {
        if (this.rawComments.includes(expected)) {
          clearTimeout(timer);
          resolve();
          return;
        }
        if (this.closed) {
          clearTimeout(timer);
          reject(new Error(`Luồng SSE đã đóng trước khi nhận ${expected}`));
          return;
        }
        this.waiters.push(check);
      };
      this.waiters.push(check);
    });
  }

  async waitForClose(timeoutMs = 3000): Promise<void> {
    if (this.closed) {
      return;
    }
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Luồng SSE không đóng sau ${timeoutMs}ms`));
      }, timeoutMs);
      timer.unref();

      this.closeWaiters.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  async close(): Promise<void> {
    this.controller.abort();
    if (this.reader) {
      await this.reader.cancel().catch(() => undefined);
    }
    await this.readLoopPromise?.catch(() => undefined);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    t.unref();
  });
}

async function waitUntil(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) {
      return;
    }
    await sleep(20);
  }
  if (!predicate()) {
    throw new Error(`Điều kiện không đạt sau ${timeoutMs}ms`);
  }
}

describe('NotificationStreamService & SSE Endpoint Integration Test (B1-20: R1–R9)', () => {
  const JWT_SECRET = 'test-sse-stream-secret-1234567890';
  const runSuffix = `${Date.now().toString().slice(-5)}${Math.floor(Math.random() * 90 + 10)}`;

  let moduleRef: TestingModule;
  let app: INestApplication;
  let baseUrl: string;
  let prisma: PrismaService;
  let jwtService: JwtService;
  let tokenRevocation: TokenRevocationService;
  let notificationService: NotificationService;
  let streamService: NotificationStreamService;

  let accountAId: string;
  let accountBId: string;
  let tokenA: string;
  let tokenB: string;
  const createdAccountIds: string[] = [];
  const openClients: SseTestClient[] = [];

  async function openSse(token?: string, query = ''): Promise<SseTestClient> {
    const client = await SseTestClient.connect(
      `${baseUrl}/api/notifications/stream${query}`,
      token,
    );
    openClients.push(client);
    return client;
  }

  async function closeAllClients(): Promise<void> {
    const list = openClients.splice(0, openClients.length);
    await Promise.all(list.map((c) => c.close()));
    await waitUntil(() => streamService.getActiveConnectionCount() === 0, 2000);
  }

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [
            () => ({
              JWT_ACCESS_SECRET: JWT_SECRET,
              JWT_ACCESS_TTL: '15m',
              NOTIFICATION_STREAM_POLL_MS: '60',
            }),
          ],
        }),
        PrismaModule,
        AuthModule,
        NotificationsModule,
      ],
    })
      .overrideProvider(NOTIFICATION_STREAM_PING_MS_TOKEN)
      .useValue(120)
      .overrideProvider(NOTIFICATION_STREAM_AUTH_CHECK_MS_TOKEN)
      .useValue(120)
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.listen(0, '127.0.0.1');

    const address = app.getHttpServer().address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;

    prisma = moduleRef.get(PrismaService);
    jwtService = moduleRef.get(JwtService);
    tokenRevocation = moduleRef.get(TokenRevocationService);
    notificationService = moduleRef.get(NotificationService);
    streamService = moduleRef.get(NotificationStreamService);

    const [accA, accB] = await Promise.all([
      prisma.account.create({
        data: {
          accountCode: `SSEA${runSuffix}`,
          phone: `0931${runSuffix.slice(0, 6)}`,
          email: `sse_a_${runSuffix}@example.com`,
          passwordHash: 'hashed',
          status: AccountStatus.ACTIVE,
        },
      }),
      prisma.account.create({
        data: {
          accountCode: `SSEB${runSuffix}`,
          phone: `0932${runSuffix.slice(0, 6)}`,
          email: `sse_b_${runSuffix}@example.com`,
          passwordHash: 'hashed',
          status: AccountStatus.ACTIVE,
        },
      }),
    ]);

    accountAId = accA.id;
    accountBId = accB.id;
    createdAccountIds.push(accountAId, accountBId);

    tokenA = await jwtService.signAsync({ sub: accountAId });
    tokenB = await jwtService.signAsync({ sub: accountBId });
  }, 120_000);

  afterEach(async () => {
    await closeAllClients();
    await prisma.account.updateMany({
      where: { id: { in: createdAccountIds } },
      data: { status: AccountStatus.ACTIVE },
    });
    await prisma.notification.deleteMany({
      where: { accountId: { in: createdAccountIds } },
    });
  });

  afterAll(async () => {
    await closeAllClients().catch(() => undefined);
    if (prisma) {
      await prisma.notification.deleteMany({
        where: { accountId: { in: createdAccountIds } },
      });
      await prisma.account.deleteMany({
        where: { id: { in: createdAccountIds } },
      });
    }
    if (app) {
      await app.close();
    }
  });

  it('R1: gửi tín hiệu ngay khi mở, đẩy tín hiệu mới qua HTTP thật, đúng header/retry/: ping và từ chối token qua URL', async () => {
    // Không chấp nhận token qua URL query string
    const rejected = await openSse(undefined, `?token=${encodeURIComponent(tokenA)}`);
    expect(rejected.status).toBe(401);

    const clientA = await openSse(tokenA);
    expect(clientA.status).toBe(200);
    expect(clientA.headers.get('content-type')).toContain('text/event-stream');
    expect(clientA.headers.get('cache-control')).toBe('no-cache, no-transform');
    expect(clientA.headers.get('x-accel-buffering')).toBe('no');

    // Tín hiệu đầu tiên ngay khi mở
    const first = await clientA.waitForEvent((_, idx) => idx === 0);
    expect(first.event).toBe('notifications');
    expect(first.data).toEqual({ unreadCount: 0, latestAt: null });
    expect(clientA.retryMs).toBe(5000);

    // Dòng giữ kết nối : ping định kỳ
    await clientA.waitForComment(': ping');

    // Khi có thông báo mới được commit -> client nhận tín hiệu mới (chỉ tín hiệu, không chứa nội dung)
    const refId = randomUUID();
    await prisma.$transaction((tx) =>
      notificationService.notifyInTx(tx, {
        type: NOTIFICATION_TYPES.JOIN_REQUEST_APPROVED,
        recipientIds: [accountAId],
        content: 'Nội dung bí mật không được đẩy qua SSE',
        refType: NOTIFICATION_REF_TYPES.JOIN_REQUEST,
        refId,
        dedupeScope: refId,
      }),
    );

    const second = await clientA.waitForEvent((ev) => ev.data.unreadCount === 1);
    expect(second.event).toBe('notifications');
    expect(second.data.unreadCount).toBe(1);
    expect(typeof second.data.latestAt).toBe('string');
    expect(Object.keys(second.data).sort()).toEqual(['latestAt', 'unreadCount']);
  });

  it('R2: tài khoản A không nhận tín hiệu thông báo của tài khoản B', async () => {
    const clientA = await openSse(tokenA);
    const clientB = await openSse(tokenB);

    await clientA.waitForEvent((_, idx) => idx === 0);
    await clientB.waitForEvent((_, idx) => idx === 0);

    const refId = randomUUID();
    await prisma.$transaction((tx) =>
      notificationService.notifyInTx(tx, {
        type: NOTIFICATION_TYPES.INVITATION_RECEIVED,
        recipientIds: [accountBId],
        content: 'Thông báo chỉ dành cho B',
        refType: NOTIFICATION_REF_TYPES.INVITATION,
        refId,
        dedupeScope: refId,
      }),
    );

    const evB = await clientB.waitForEvent((ev) => ev.data.unreadCount === 1);
    expect(evB.data.unreadCount).toBe(1);

    // Chờ thêm vài chu kỳ quét: A vẫn chỉ có đúng 1 sự kiện ban đầu (unreadCount = 0)
    await sleep(220);
    expect(clientA.events).toHaveLength(1);
    expect(clientA.events[0].data.unreadCount).toBe(0);
  });

  it('R3: giao dịch rollback sau notifyInTx thì không có tín hiệu nào được đẩy', async () => {
    const clientA = await openSse(tokenA);
    await clientA.waitForEvent((_, idx) => idx === 0);

    const refId = randomUUID();
    await expect(
      prisma.$transaction(async (tx) => {
        await notificationService.notifyInTx(tx, {
          type: NOTIFICATION_TYPES.JOIN_REQUEST_APPROVED,
          recipientIds: [accountAId],
          content: 'Sẽ bị rollback',
          refType: NOTIFICATION_REF_TYPES.JOIN_REQUEST,
          refId,
          dedupeScope: refId,
        });
        throw new Error('ROLLBACK_SSE_TEST');
      }),
    ).rejects.toThrow('ROLLBACK_SSE_TEST');

    await sleep(220);
    expect(clientA.events).toHaveLength(1);
    expect(clientA.events[0].data).toEqual({ unreadCount: 0, latestAt: null });
  });

  it('R4: ngắt kết nối rồi nối lại — nhận tín hiệu mới nhất và GET /api/notifications trả danh sách đủ, không trùng', async () => {
    const ref1 = randomUUID();
    await prisma.$transaction((tx) =>
      notificationService.notifyInTx(tx, {
        type: NOTIFICATION_TYPES.JOIN_REQUEST_APPROVED,
        recipientIds: [accountAId],
        content: 'Thông báo #1',
        refType: NOTIFICATION_REF_TYPES.JOIN_REQUEST,
        refId: ref1,
        dedupeScope: ref1,
      }),
    );

    const client1 = await openSse(tokenA);
    const initial1 = await client1.waitForEvent((_, idx) => idx === 0);
    expect(initial1.data.unreadCount).toBe(1);

    // Ngắt kết nối
    await client1.close();
    await waitUntil(() => streamService.getAccountConnectionCount(accountAId) === 0);

    // Phát sinh 2 thông báo mới trong lúc mất kết nối
    const ref2 = randomUUID();
    const ref3 = randomUUID();
    await prisma.$transaction(async (tx) => {
      await notificationService.notifyInTx(tx, {
        type: NOTIFICATION_TYPES.INVITATION_RECEIVED,
        recipientIds: [accountAId],
        content: 'Thông báo #2',
        refType: NOTIFICATION_REF_TYPES.INVITATION,
        refId: ref2,
        dedupeScope: ref2,
      });
      await notificationService.notifyInTx(tx, {
        type: NOTIFICATION_TYPES.PROFILE_REQUEST_APPROVED,
        recipientIds: [accountAId],
        content: 'Thông báo #3',
        refType: NOTIFICATION_REF_TYPES.PROFILE_UPDATE_REQUEST,
        refId: ref3,
        dedupeScope: ref3,
      });
    });

    // Nối lại -> nhận ngay tín hiệu unreadCount = 3
    const client2 = await openSse(tokenA);
    const reconnected = await client2.waitForEvent((_, idx) => idx === 0);
    expect(reconnected.data.unreadCount).toBe(3);

    // Client gọi lại GET /api/notifications -> đủ 3 dòng, không trùng id
    const listRes = await fetch(`${baseUrl}/api/notifications`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    expect(listRes.status).toBe(200);
    const body = (await listRes.json()) as { items: Array<{ id: string; content: string }> };
    expect(body.items).toHaveLength(3);
    expect(new Set(body.items.map((i) => i.id)).size).toBe(3);
    expect(body.items.map((i) => i.content).sort()).toEqual([
      'Thông báo #1',
      'Thông báo #2',
      'Thông báo #3',
    ]);
  });

  it('R5: khóa tài khoản, thu hồi token hoặc hết hạn token -> luồng SSE tự đóng ở lượt kiểm tra', async () => {
    // 5a. Khóa tài khoản
    const clientLocked = await openSse(tokenA);
    await clientLocked.waitForEvent((_, idx) => idx === 0);
    await prisma.account.update({
      where: { id: accountAId },
      data: { status: AccountStatus.LOCKED },
    });
    await clientLocked.waitForClose(2000);
    expect(clientLocked.closed).toBe(true);

    // Mở khóa lại để thử 5b & 5c
    await prisma.account.update({
      where: { id: accountAId },
      data: { status: AccountStatus.ACTIVE },
    });

    // 5b. Thu hồi token
    const revocableToken = await jwtService.signAsync({ sub: accountAId, jti: randomUUID() });
    const clientRevoked = await openSse(revocableToken);
    await clientRevoked.waitForEvent((_, idx) => idx === 0);
    await tokenRevocation.revoke(revocableToken, Math.floor(Date.now() / 1000) + 300);
    await clientRevoked.waitForClose(2000);
    expect(clientRevoked.closed).toBe(true);

    // 5c. Token hết hạn
    const shortLivedToken = await jwtService.signAsync(
      { sub: accountAId, jti: randomUUID() },
      { expiresIn: '3s' }, // 1 giây có thể hết hạn trước khi kịp mở luồng
    );
    const clientExpired = await openSse(shortLivedToken);
    await clientExpired.waitForEvent((_, idx) => idx === 0);
    await clientExpired.waitForClose(6000);
    expect(clientExpired.closed).toBe(true);

    // 5d. Đổi mật khẩu: token cấp trước đó mang số phiên cũ
    const clientOldSession = await openSse(tokenA);
    await clientOldSession.waitForEvent((_, idx) => idx === 0);
    await prisma.account.update({ where: { id: accountAId }, data: { sessionVersion: 1 } });
    try {
      await clientOldSession.waitForClose(2000);
      expect(clientOldSession.closed).toBe(true);
    } finally {
      await prisma.account.update({ where: { id: accountAId }, data: { sessionVersion: 0 } });
    }
  });

  it('R5b: kiểm lại nhiều phiên chỉ dùng một truy vấn thu hồi token và chỉ đóng phiên bị thu hồi', async () => {
    const tokens = await Promise.all(
      [1, 2, 3].map(() => jwtService.signAsync({ sub: accountAId, jti: randomUUID() })),
    );
    const clients = await Promise.all(tokens.map((token) => openSse(token)));
    await Promise.all(clients.map((client) => client.waitForEvent((_, idx) => idx === 0)));
    const batch = jest.spyOn(tokenRevocation, 'findRevokedTokens');
    const single = jest.spyOn(tokenRevocation, 'isRevoked');
    await tokenRevocation.revoke(tokens[1], Math.floor(Date.now() / 1000) + 300);
    await clients[1].waitForClose(2000);
    expect(batch.mock.calls.some(([list]) => list.length === 3)).toBe(true);
    expect(single).not.toHaveBeenCalled();
    batch.mockRestore();
    single.mockRestore();
    expect(clients[0].closed).toBe(false);
    expect(clients[2].closed).toBe(false);
  });

  it('R5c: client ngắt trong lúc chờ truy vấn đầu tiên thì không được đăng ký', async () => {
    const res = Object.assign(new EventEmitter(), {
      writableEnded: false,
      destroyed: false,
      closed: false,
      status: jest.fn(),
      setHeader: jest.fn(),
      write: jest.fn(),
    });
    const opening = streamService.openStream(accountAId, tokenA, res as unknown as ExpressResponse);
    res.emit('close');
    await opening;
    expect(res.status).not.toHaveBeenCalled();
    expect(streamService.getAccountConnectionCount(accountAId)).toBe(0);
    expect(res.listenerCount('close')).toBe(0);
  });

  it('R6: vượt quá 5 kết nối mỗi tài khoản -> đóng kết nối cũ nhất và giữ tối đa 5 kết nối', async () => {
    const clients: SseTestClient[] = [];
    for (let i = 0; i < 5; i += 1) {
      const client = await openSse(tokenA);
      await client.waitForEvent((_, idx) => idx === 0);
      clients.push(client);
    }
    expect(streamService.getAccountConnectionCount(accountAId)).toBe(5);
    expect(clients.every((c) => !c.closed)).toBe(true);

    // Mở kết nối thứ 6 -> kết nối đầu tiên (cũ nhất) bị đóng
    const sixth = await openSse(tokenA);
    await sixth.waitForEvent((_, idx) => idx === 0);
    await clients[0].waitForClose(2000);

    expect(clients[0].closed).toBe(true);
    expect(clients.slice(1).every((c) => !c.closed)).toBe(true);
    expect(sixth.closed).toBe(false);
    expect(streamService.getAccountConnectionCount(accountAId)).toBe(5);
  });

  it('R7: đánh dấu đã đọc ở tab này -> tab kia nhận ngay tín hiệu số chưa đọc mới', async () => {
    const n1 = await prisma.notification.create({
      data: {
        accountId: accountAId,
        channel: NotificationChannel.IN_APP,
        type: NOTIFICATION_TYPES.JOIN_REQUEST_APPROVED,
        content: 'Thông báo tab 1',
        read: false,
      },
    });
    await prisma.notification.create({
      data: {
        accountId: accountAId,
        channel: NotificationChannel.IN_APP,
        type: NOTIFICATION_TYPES.INVITATION_RECEIVED,
        content: 'Thông báo tab 2',
        read: false,
      },
    });

    const tab1 = await openSse(tokenA);
    const tab2 = await openSse(tokenA);
    await tab1.waitForEvent((ev) => ev.data.unreadCount === 2);
    await tab2.waitForEvent((ev) => ev.data.unreadCount === 2);

    // Tab 1 đọc 1 thông báo qua HTTP
    const readRes = await fetch(`${baseUrl}/api/notifications/${n1.id}/read`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    expect(readRes.status).toBe(200);

    const tab2Update = await tab2.waitForEvent((ev) => ev.data.unreadCount === 1);
    expect(tab2Update.data.unreadCount).toBe(1);

    // Đọc tất cả -> tab 2 nhận unreadCount = 0
    const readAllRes = await fetch(`${baseUrl}/api/notifications/read-all`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    expect(readAllRes.status).toBe(200);

    const tab2Zero = await tab2.waitForEvent((ev) => ev.data.unreadCount === 0);
    expect(tab2Zero.data.unreadCount).toBe(0);
  });

  it('R8: nhiều kết nối vẫn 1 truy vấn/lượt; không kết nối thì không quét; lỗi DB một lượt không đóng kết nối; đóng app không treo', async () => {
    // 1. Nhiều kết nối (2 tài khoản x 2 tab = 4 kết nối) vẫn chỉ 1 câu $queryRaw mỗi lượt pollOnce
    const a1 = await openSse(tokenA);
    const a2 = await openSse(tokenA);
    const b1 = await openSse(tokenB);
    const b2 = await openSse(tokenB);
    await Promise.all([
      a1.waitForEvent((_, idx) => idx === 0),
      a2.waitForEvent((_, idx) => idx === 0),
      b1.waitForEvent((_, idx) => idx === 0),
      b2.waitForEvent((_, idx) => idx === 0),
    ]);
    expect(streamService.getActiveConnectionCount()).toBe(4);

    // Mỗi câu $queryRaw của vòng quét phải gộp đủ cả hai tài khoản (không tách theo kết nối hay tài khoản)
    const querySpy = jest.spyOn(prisma, '$queryRaw');
    try {
      await waitUntil(() => querySpy.mock.calls.length >= 3);
      for (const [query] of querySpy.mock.calls as unknown as Array<[{ values: unknown[] }]>) {
        expect(query.values).toHaveLength(1);
        expect([...(query.values[0] as string[])].sort()).toEqual([accountAId, accountBId].sort());
      }
    } finally {
      querySpy.mockRestore();
    }

    // 2. Lỗi DB một lượt: ghi log cảnh báo, không đóng kết nối, lượt sau tự hồi phục
    const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const failOnceSpy = jest
      .spyOn(prisma, '$queryRaw')
      .mockRejectedValueOnce(new Error('SIMULATED_DB_BLIP'));
    try {
      // Chờ vòng quét nền gặp lỗi: gọi thẳng pollOnce() sẽ thoát ngay nếu một lượt khác đang chạy
      await waitUntil(() =>
        warnSpy.mock.calls.some(([message]) => String(message).includes('SIMULATED_DB_BLIP')),
      );
      expect(a1.closed).toBe(false);
      expect(streamService.getActiveConnectionCount()).toBe(4);

      // Khôi phục DB -> phát thông báo mới -> a1 vẫn nhận được tín hiệu
      failOnceSpy.mockRestore();
      await prisma.notification.create({
        data: {
          accountId: accountAId,
          channel: NotificationChannel.IN_APP,
          type: NOTIFICATION_TYPES.JOIN_REQUEST_APPROVED,
          content: 'Hồi phục sau lỗi DB',
          read: false,
        },
      });
      const recovered = await a1.waitForEvent((ev) => ev.data.unreadCount === 1);
      expect(recovered.data.unreadCount).toBe(1);
    } finally {
      failOnceSpy.mockRestore();
      warnSpy.mockRestore();
    }

    // 3. Đóng hết kết nối -> không chạy thêm truy vấn nào khi không có kết nối
    await closeAllClients();
    expect(streamService.getActiveConnectionCount()).toBe(0);

    const idleSpy = jest.spyOn(prisma, '$queryRaw');
    try {
      await sleep(220);
      expect(idleSpy).not.toHaveBeenCalled();
    } finally {
      idleSpy.mockRestore();
    }

    // 4. Đóng ứng dụng riêng đang có kết nối SSE mở -> đóng nhanh, không treo
    const standaloneModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [
            () => ({
              JWT_ACCESS_SECRET: JWT_SECRET,
              NOTIFICATION_STREAM_POLL_MS: '100',
            }),
          ],
        }),
        PrismaModule,
        AuthModule,
        NotificationsModule,
      ],
    }).compile();

    const standaloneApp = standaloneModule.createNestApplication();
    standaloneApp.setGlobalPrefix('api');
    await standaloneApp.listen(0, '127.0.0.1');
    const standalonePort = (standaloneApp.getHttpServer().address() as AddressInfo).port;
    const hangingClient = await SseTestClient.connect(
      `http://127.0.0.1:${standalonePort}/api/notifications/stream`,
      tokenA,
    );
    await hangingClient.waitForEvent((_, idx) => idx === 0);

    const closeStart = Date.now();
    await standaloneApp.close();
    const closeElapsed = Date.now() - closeStart;
    await hangingClient.waitForClose(2000);
    await hangingClient.close();

    expect(hangingClient.closed).toBe(true);
    expect(closeElapsed).toBeLessThan(3000);
  });

  it('R9: NOTIFICATION_STREAM_POLL_MS=0 trả 503 và endpoint dự phòng unread-count vẫn hoạt động bình thường', async () => {
    const disabledModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [
            () => ({
              JWT_ACCESS_SECRET: JWT_SECRET,
              NOTIFICATION_STREAM_POLL_MS: '0',
            }),
          ],
        }),
        PrismaModule,
        AuthModule,
        NotificationsModule,
      ],
    }).compile();

    const disabledApp = disabledModule.createNestApplication();
    disabledApp.setGlobalPrefix('api');
    disabledApp.useGlobalFilters(new HttpExceptionFilter());
    await disabledApp.listen(0, '127.0.0.1');

    try {
      const port = (disabledApp.getHttpServer().address() as AddressInfo).port;
      const disabledBase = `http://127.0.0.1:${port}`;

      const streamRes = await fetch(`${disabledBase}/api/notifications/stream`, {
        headers: { Authorization: `Bearer ${tokenA}` },
      });
      expect(streamRes.status).toBe(503);

      // Phương án dự phòng GET /api/notifications/unread-count vẫn trả 200
      const fallbackRes = await fetch(`${disabledBase}/api/notifications/unread-count`, {
        headers: { Authorization: `Bearer ${tokenA}` },
      });
      expect(fallbackRes.status).toBe(200);
      expect(await fallbackRes.json()).toEqual({ count: 0 });
    } finally {
      await disabledApp.close();
    }
  });
});
