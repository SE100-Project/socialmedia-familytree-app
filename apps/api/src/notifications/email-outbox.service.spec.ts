import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { Logger } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import {
  AccountStatus,
  NotificationChannel,
  PrismaClient,
  RequestStatus,
} from '@prisma/client';
import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';
import { acquireEmailOutboxTestLock } from '../prisma/testing/email-outbox-lock';
import {
  EMAIL_OUTBOX_BACKOFF_MINUTES,
  EmailOutboxService,
} from './email-outbox.service';
import {
  MailTransport,
  SendPlainTextMailInput,
  SendPlainTextMailOptions,
} from './mail.transport';
import { NOTIFICATION_REF_TYPES, NOTIFICATION_TYPES } from './notification.types';

function buildSingleConnectionUrl(baseUrl: string): string {
  const parsed = new URL(baseUrl);
  parsed.searchParams.set('connection_limit', '1');
  return parsed.toString();
}

function buildNestedLoopPlannerUrl(baseUrl: string): string {
  const parsed = new URL(baseUrl);
  parsed.searchParams.set('connection_limit', '1');
  parsed.searchParams.set(
    'options',
    '-c enable_hashjoin=off -c enable_mergejoin=off -c enable_material=off',
  );
  return parsed.toString();
}

describe('EmailOutboxService PostgreSQL Integration Test (UC-27)', () => {
  let releaseOutboxLock: (() => Promise<void>) | null = null;
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let configService: ConfigService;
  let outbox: EmailOutboxService;

  const mockMailTransport = {
    isConfigured: jest.fn(() => true),
    send: jest.fn<Promise<void>, [SendPlainTextMailInput, SendPlainTextMailOptions?]>(),
    discardTransporter: jest.fn(),
    onModuleDestroy: jest.fn(),
  };

  let activeAccId: string;
  let activeEmail: string;
  let senderAccId: string;
  let lockedAccId: string;
  let noEmailAccId: string;
  let invalidEmailAccId: string;
  const createdAccountIds: string[] = [];
  const createdInvitationIds: string[] = [];
  const runSuffix = `${Date.now().toString().slice(-5)}${Math.floor(Math.random() * 90 + 10)}`;

  beforeAll(async () => {
    releaseOutboxLock = await acquireEmailOutboxTestLock();
    try {
      moduleRef = await Test.createTestingModule({
        imports: [
          ConfigModule.forRoot({
            isGlobal: true,
            load: [
              () => ({
                NODE_ENV: 'test',
                WEB_ORIGIN: 'http://localhost:5173/some-ignored-path',
                EMAIL_OUTBOX_INTERVAL_SECONDS: '30',
              }),
            ],
          }),
          PrismaModule,
        ],
        providers: [
          EmailOutboxService,
          {
            provide: MailTransport,
            useValue: mockMailTransport,
          },
        ],
      }).compile();

      prisma = moduleRef.get(PrismaService);
      configService = moduleRef.get(ConfigService);
      outbox = moduleRef.get(EmailOutboxService);

      activeEmail = `outbox_active_${runSuffix}@example.com`;
      const activeAcc = await prisma.account.create({
        data: {
          accountCode: `OBA${runSuffix}`,
          phone: `0931${runSuffix.slice(0, 6)}`,
          email: activeEmail,
          passwordHash: 'hashed',
          status: AccountStatus.ACTIVE,
        },
      });
      const senderAcc = await prisma.account.create({
        data: {
          accountCode: `OBS${runSuffix}`,
          phone: `0935${runSuffix.slice(0, 6)}`,
          email: `outbox_sender_${runSuffix}@example.com`,
          passwordHash: 'hashed',
          status: AccountStatus.ACTIVE,
        },
      });
      const lockedAcc = await prisma.account.create({
        data: {
          accountCode: `OBL${runSuffix}`,
          phone: `0932${runSuffix.slice(0, 6)}`,
          email: `outbox_locked_${runSuffix}@example.com`,
          passwordHash: 'hashed',
          status: AccountStatus.LOCKED,
        },
      });
      const noEmailAcc = await prisma.account.create({
        data: {
          accountCode: `OBN${runSuffix}`,
          phone: `0933${runSuffix.slice(0, 6)}`,
          email: null,
          passwordHash: 'hashed',
          status: AccountStatus.ACTIVE,
        },
      });
      const invalidEmailAcc = await prisma.account.create({
        data: {
          accountCode: `OBI${runSuffix}`,
          phone: `0934${runSuffix.slice(0, 6)}`,
          email: `khong-hop-le-${runSuffix}`,
          passwordHash: 'hashed',
          status: AccountStatus.ACTIVE,
        },
      });

      activeAccId = activeAcc.id;
      senderAccId = senderAcc.id;
      lockedAccId = lockedAcc.id;
      noEmailAccId = noEmailAcc.id;
      invalidEmailAccId = invalidEmailAcc.id;
      createdAccountIds.push(activeAccId, senderAccId, lockedAccId, noEmailAccId, invalidEmailAccId);
    } catch (err) {
      await releaseOutboxLock();
      releaseOutboxLock = null;
      throw err;
    }
  }, 120_000);

  beforeEach(async () => {
    jest.clearAllMocks();
    mockMailTransport.isConfigured.mockReturnValue(true);
    mockMailTransport.send.mockResolvedValue(undefined);
    await prisma.notification.deleteMany({
      where: { accountId: { in: createdAccountIds } },
    });
    if (createdInvitationIds.length > 0) {
      await prisma.invitation.deleteMany({
        where: { id: { in: createdInvitationIds } },
      });
      createdInvitationIds.length = 0;
    }
  });

  afterAll(async () => {
    try {
      if (prisma) {
        await prisma.notification.deleteMany({
          where: { accountId: { in: createdAccountIds } },
        });
        if (createdInvitationIds.length > 0) {
          await prisma.invitation.deleteMany({
            where: { id: { in: createdInvitationIds } },
          });
        }
        await prisma.invitation.deleteMany({
          where: {
            OR: [{ senderId: { in: createdAccountIds } }, { targetId: { in: createdAccountIds } }],
          },
        });
        await prisma.account.deleteMany({
          where: { id: { in: createdAccountIds } },
        });
      }
      if (moduleRef) {
        await moduleRef.close();
      }
    } finally {
      await releaseOutboxLock?.();
      releaseOutboxLock = null;
    }
  });

  it('hai processBatch chạy song song trên 30 email -> mỗi email được gửi đúng một lần', async () => {
    const baseTime = new Date('2026-12-23T09:00:00.000Z');
    await prisma.notification.createMany({
      data: Array.from({ length: 30 }, (_, idx) => ({
        accountId: activeAccId,
        channel: NotificationChannel.EMAIL,
        type: NOTIFICATION_TYPES.JOIN_REQUEST_APPROVED,
        content: `Thông báo số ${idx + 1}`,
        createdAt: new Date(baseTime.getTime() + idx * 1000),
      })),
    });
    const createdRows = await prisma.notification.findMany({
      where: { accountId: activeAccId, channel: NotificationChannel.EMAIL },
      select: { id: true },
    });

    const sentMessageIds: string[] = [];
    mockMailTransport.send.mockImplementation(async (payload) => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      sentMessageIds.push(payload.messageId);
    });

    const now = new Date('2026-12-23T09:05:00.000Z');
    const [batch1, batch2] = await Promise.all([
      outbox.processBatch(now),
      outbox.processBatch(now),
    ]);

    expect(batch1.claimed + batch2.claimed).toBe(30);
    expect(batch1.sent + batch2.sent).toBe(30);
    expect(sentMessageIds).toHaveLength(30);
    expect(new Set(sentMessageIds).size).toBe(30);

    const expectedMessageIds = new Set(createdRows.map((r) => `<${r.id}@giapha.local>`));
    for (const msgId of sentMessageIds) {
      expect(expectedMessageIds.has(msgId)).toBe(true);
    }

    const remainingPending = await prisma.notification.count({
      where: {
        accountId: activeAccId,
        channel: NotificationChannel.EMAIL,
        sentAt: null,
      },
    });
    expect(remainingPending).toBe(0);
  }, 30_000);

  it('20 email gửi chậm + worker thứ hai chạy với now trễ hơn 6 phút trong lúc worker một đang gửi -> không id nào gửi hai lần', async () => {
    const baseTime = new Date('2026-12-23T09:30:00.000Z');
    await prisma.notification.createMany({
      data: Array.from({ length: 20 }, (_, idx) => ({
        accountId: activeAccId,
        channel: NotificationChannel.EMAIL,
        type: NOTIFICATION_TYPES.JOIN_REQUEST_APPROVED,
        content: `Email lô chậm số ${idx + 1}`,
        createdAt: new Date(baseTime.getTime() + idx * 1000),
      })),
    });
    const createdRows = await prisma.notification.findMany({
      where: { accountId: activeAccId, channel: NotificationChannel.EMAIL },
      select: { id: true },
    });

    // Mô phỏng đồng hồ đơn điệu trôi 35 giây cho mỗi email gửi chậm (độ trễ thật chỉ 10ms/email)
    let simulatedMonotonicMs = 0;
    const perfSpy = jest.spyOn(performance, 'now').mockImplementation(() => simulatedMonotonicMs);

    const t0 = new Date('2026-12-23T09:35:00.000Z');
    const sentMessageIds: string[] = [];
    let worker2Promise: Promise<unknown> | null = null;
    let sendStarted = 0;

    mockMailTransport.send.mockImplementation(async (payload) => {
      sendStarted += 1;
      // Khi worker 1 đã chạy qua hơn 6 phút mô phỏng (~11 email * 35s = 385s) và đang gửi email #11,
      // kích hoạt worker 2 chạy song song với now = t0 + 6 phút.
      if (sendStarted === 11 && !worker2Promise) {
        worker2Promise = outbox.processBatch(new Date(t0.getTime() + 6 * 60 * 1000));
      }
      simulatedMonotonicMs += 35_000;
      await new Promise((resolve) => setTimeout(resolve, 10));
      sentMessageIds.push(payload.messageId);
    });

    try {
      const worker1Result = await outbox.processBatch(t0);
      expect(worker2Promise).not.toBeNull();
      await worker2Promise;

      expect(worker1Result.claimed).toBeGreaterThan(0);
      expect(sentMessageIds).toHaveLength(20);
      expect(new Set(sentMessageIds).size).toBe(20);

      const rowsAfter = await prisma.notification.findMany({
        where: { id: { in: createdRows.map((r) => r.id) } },
      });
      expect(rowsAfter.every((r) => r.sentAt !== null && r.attempts === 1)).toBe(true);
    } finally {
      perfSpy.mockRestore();
    }
  }, 30_000);

  it('SMTP thành công nhưng lần ghi sentAt đầu tiên lỗi -> SMTP chỉ gọi 1 lần, cuối cùng sentAt có giá trị', async () => {
    const row = await prisma.notification.create({
      data: {
        accountId: activeAccId,
        channel: NotificationChannel.EMAIL,
        type: NOTIFICATION_TYPES.JOIN_REQUEST_APPROVED,
        content: 'Email gửi thành công nhưng DB chập chờn khi ghi sentAt',
      },
    });

    const originalUpdateMany = prisma.notification.updateMany.bind(prisma.notification);
    let sentAtUpdateAttempt = 0;
    const updateManySpy = jest
      .spyOn(prisma.notification, 'updateMany')
      .mockImplementation((args: Parameters<typeof prisma.notification.updateMany>[0]) => {
        if (args?.data && 'sentAt' in args.data && args.data.sentAt !== undefined) {
          sentAtUpdateAttempt += 1;
          if (sentAtUpdateAttempt === 1) {
            return Promise.reject(new Error('DB transient write error')) as ReturnType<
              typeof prisma.notification.updateMany
            >;
          }
        }
        return originalUpdateMany(args);
      });

    try {
      const t0 = new Date('2026-12-23T09:50:00.000Z');
      const res = await outbox.processBatch(t0);
      expect(res.sent).toBe(1);
      expect(res.retried).toBe(0);
      expect(mockMailTransport.send).toHaveBeenCalledTimes(1);
      expect(sentAtUpdateAttempt).toBe(2);

      const updated = await prisma.notification.findUniqueOrThrow({ where: { id: row.id } });
      expect(updated.sentAt).not.toBeNull();
      expect(updated.lastError).toBeNull();
      expect(updated.failedAt).toBeNull();
      expect(updated.attempts).toBe(1);

      // Chạy thêm một lượt sau đó cũng không được gửi lại
      const nextRes = await outbox.processBatch(new Date(t0.getTime() + 10 * 60 * 1000));
      expect(nextRes.claimed).toBe(0);
      expect(mockMailTransport.send).toHaveBeenCalledTimes(1);
    } finally {
      updateManySpy.mockRestore();
    }
  });

  it('ghi sentAt lỗi cả 3 lần sau khi SMTP thành công -> ghi logger.error kèm id và không đổi lịch thử lại', async () => {
    const row = await prisma.notification.create({
      data: {
        accountId: activeAccId,
        channel: NotificationChannel.EMAIL,
        type: NOTIFICATION_TYPES.JOIN_REQUEST_APPROVED,
        content: 'Email không ghi được sentAt sau 3 lần',
      },
    });

    const originalUpdateMany = prisma.notification.updateMany.bind(prisma.notification);
    let sentAtWrites = 0;
    const updateManySpy = jest
      .spyOn(prisma.notification, 'updateMany')
      .mockImplementation((args: Parameters<typeof prisma.notification.updateMany>[0]) => {
        if (args?.data && 'sentAt' in args.data && args.data.sentAt !== undefined) {
          sentAtWrites += 1;
          return Promise.reject(new Error('DB down')) as ReturnType<
            typeof prisma.notification.updateMany
          >;
        }
        return originalUpdateMany(args);
      });
    const errorLogSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    try {
      const t0 = new Date('2026-12-23T09:55:00.000Z');
      const res = await outbox.processBatch(t0);
      expect(res.sent).toBe(1);
      expect(res.retried).toBe(0);
      expect(sentAtWrites).toBe(3);
      expect(mockMailTransport.send).toHaveBeenCalledTimes(1);
      expect(errorLogSpy).toHaveBeenCalledWith(expect.stringContaining(row.id));

      // Không được rơi vào nhánh retry backoff 1 phút hay ghi lastError
      const updated = await prisma.notification.findUniqueOrThrow({ where: { id: row.id } });
      expect(updated.lastError).toBeNull();
      expect(updated.nextAttemptAt!.getTime() - t0.getTime()).toBeGreaterThanOrEqual(
        5 * 60 * 1000,
      );
    } finally {
      updateManySpy.mockRestore();
      errorLogSpy.mockRestore();
    }
  });

  it('PrismaClient với phiên TimeZone=Asia/Ho_Chi_Minh -> hạn giữ đúng 5 phút và dòng hẹn thử lại 1 phút sau không bị nhận ngay', async () => {
    const tzPrisma = new PrismaClient({
      datasources: {
        db: { url: buildSingleConnectionUrl(process.env.DATABASE_URL!) },
      },
    });
    await tzPrisma.$connect();

    try {
      await tzPrisma.$executeRawUnsafe("SET TIME ZONE 'Asia/Ho_Chi_Minh'");

      const tzOutbox = new EmailOutboxService(
        tzPrisma as unknown as PrismaService,
        mockMailTransport as unknown as MailTransport,
        configService,
      );

      const row = await tzPrisma.notification.create({
        data: {
          accountId: activeAccId,
          channel: NotificationChannel.EMAIL,
          type: NOTIFICATION_TYPES.JOIN_REQUEST_APPROVED,
          content: 'Kiểm tra lệch múi giờ Asia/Ho_Chi_Minh',
        },
      });

      const t0 = new Date('2026-12-23T10:15:00.000Z');
      let observedLeaseDeltaMs = -1;

      mockMailTransport.send.mockImplementationOnce(async () => {
        const leasedRow = await tzPrisma.notification.findUniqueOrThrow({ where: { id: row.id } });
        observedLeaseDeltaMs = leasedRow.nextAttemptAt!.getTime() - t0.getTime();
        throw Object.assign(new Error('Temporary SMTP failure'), { code: 'ETIMEDOUT' });
      });

      const res1 = await tzOutbox.processBatch(t0);
      expect(res1.retried).toBe(1);
      // Hạn giữ đúng ~5 phút (300_000 ms), tuyệt đối không bị lệch +7 giờ (425 phút)
      expect(observedLeaseDeltaMs).toBeGreaterThanOrEqual(5 * 60 * 1000);
      expect(observedLeaseDeltaMs).toBeLessThan(5 * 60 * 1000 + 5_000);

      // Sau 30 giây (chưa đủ backoff 1 phút) -> không được nhận lại ngay
      const tooEarly = await tzOutbox.processBatch(new Date(t0.getTime() + 30_000));
      expect(tooEarly.claimed).toBe(0);

      // Sau 65 giây (qua hạn backoff 1 phút) -> nhận lại và gửi thành công
      mockMailTransport.send.mockResolvedValueOnce(undefined);
      const onTime = await tzOutbox.processBatch(new Date(t0.getTime() + 65_000));
      expect(onTime.claimed).toBe(1);
      expect(onTime.sent).toBe(1);

      const doneRow = await tzPrisma.notification.findUniqueOrThrow({ where: { id: row.id } });
      expect(doneRow.sentAt).not.toBeNull();
      expect(doneRow.lastError).toBeNull();
    } finally {
      await tzPrisma.$disconnect();
    }
  }, 30_000);

  it('worker cũ hoàn tất muộn không ghi đè kết quả của worker đã nhận lại', async () => {
    const row = await prisma.notification.create({
      data: {
        accountId: activeAccId,
        channel: NotificationChannel.EMAIL,
        type: NOTIFICATION_TYPES.JOIN_REQUEST_APPROVED,
        content: 'Kiểm tra chống ghi đè giữa worker cũ và worker mới',
      },
    });

    let releaseStaleWorker!: (err: Error) => void;
    let callIdx = 0;
    mockMailTransport.send.mockImplementation(() => {
      callIdx += 1;
      if (callIdx === 1) {
        return new Promise<void>((_resolve, reject) => {
          releaseStaleWorker = reject;
        });
      }
      return Promise.resolve();
    });

    const t0 = new Date('2026-12-23T10:30:00.000Z');
    const worker1Promise = outbox.processBatch(t0);

    // Chờ worker 1 nhận việc và dừng ở mockMailTransport.send
    while (callIdx < 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }

    // Worker 2 chạy sau khi hết hạn giữ 5 phút -> nhận lại (attempts = 2) và gửi thành công
    const t2 = new Date(t0.getTime() + 6 * 60 * 1000);
    const worker2Res = await outbox.processBatch(t2);
    expect(worker2Res.sent).toBe(1);

    const afterWorker2 = await prisma.notification.findUniqueOrThrow({ where: { id: row.id } });
    expect(afterWorker2.attempts).toBe(2);
    expect(afterWorker2.sentAt).not.toBeNull();
    expect(afterWorker2.lastError).toBeNull();

    // Worker 1 hoàn tất muộn với lỗi -> KHÔNG được ghi đè sentAt / lastError / nextAttemptAt
    releaseStaleWorker(Object.assign(new Error('Late failure'), { code: 'ECONNECTION' }));
    await worker1Promise;

    const afterStaleWorker = await prisma.notification.findUniqueOrThrow({ where: { id: row.id } });
    expect(afterStaleWorker.attempts).toBe(2);
    expect(afterStaleWorker.sentAt?.getTime()).toBe(afterWorker2.sentAt?.getTime());
    expect(afterStaleWorker.lastError).toBeNull();
    expect(afterStaleWorker.failedAt).toBeNull();
  });

  it('gửi quá thời gian -> lưu SMTP_SEND_TIMEOUT và hẹn thử lại sau 1 phút', async () => {
    const fastTimeoutOutbox = new EmailOutboxService(
      prisma,
      mockMailTransport as unknown as MailTransport,
      configService,
      40,
    );

    const row = await prisma.notification.create({
      data: {
        accountId: activeAccId,
        channel: NotificationChannel.EMAIL,
        type: NOTIFICATION_TYPES.JOIN_REQUEST_APPROVED,
        content: 'Email bị treo SMTP vượt giới hạn thời gian',
      },
    });

    // Mô phỏng SMTP treo không bao giờ phản hồi
    mockMailTransport.send.mockImplementationOnce(() => new Promise<void>(() => undefined));

    const t0 = new Date('2026-12-23T10:45:00.000Z');
    const res = await fastTimeoutOutbox.processBatch(t0);
    expect(res.retried).toBe(1);
    expect(mockMailTransport.discardTransporter).toHaveBeenCalledTimes(1);

    const updated = await prisma.notification.findUniqueOrThrow({ where: { id: row.id } });
    expect(updated.attempts).toBe(1);
    expect(updated.sentAt).toBeNull();
    expect(updated.failedAt).toBeNull();
    expect(updated.lastError).toBe('SMTP_SEND_TIMEOUT');
    expect(updated.nextAttemptAt!.getTime()).toBeGreaterThanOrEqual(t0.getTime() + 60_000);
    expect(updated.nextAttemptAt!.getTime()).toBeLessThan(t0.getTime() + 65_000);
  });

  it('lời mời bị hủy hoặc không còn PENDING trước khi gửi -> đặt failedAt + SKIPPED_STALE và không gọi SMTP', async () => {
    const cancelledInv = await prisma.invitation.create({
      data: {
        senderId: senderAccId,
        targetId: activeAccId,
        status: RequestStatus.CANCELLED,
      },
    });
    const pendingInv = await prisma.invitation.create({
      data: {
        senderId: senderAccId,
        targetId: activeAccId,
        status: RequestStatus.PENDING,
      },
    });
    createdInvitationIds.push(cancelledInv.id, pendingInv.id);

    const cancelledNotif = await prisma.notification.create({
      data: {
        accountId: activeAccId,
        channel: NotificationChannel.EMAIL,
        type: NOTIFICATION_TYPES.INVITATION_RECEIVED,
        content: 'Lời mời đã bị hủy trước khi gửi',
        refType: NOTIFICATION_REF_TYPES.INVITATION,
        refId: cancelledInv.id,
      },
    });
    const missingInvNotif = await prisma.notification.create({
      data: {
        accountId: activeAccId,
        channel: NotificationChannel.EMAIL,
        type: NOTIFICATION_TYPES.INVITATION_RECEIVED,
        content: 'Lời mời không còn tồn tại',
        refType: NOTIFICATION_REF_TYPES.INVITATION,
        refId: randomUUID(),
      },
    });
    const pendingNotif = await prisma.notification.create({
      data: {
        accountId: activeAccId,
        channel: NotificationChannel.EMAIL,
        type: NOTIFICATION_TYPES.INVITATION_RECEIVED,
        content: 'Lời mời vẫn còn PENDING',
        refType: NOTIFICATION_REF_TYPES.INVITATION,
        refId: pendingInv.id,
      },
    });

    const t0 = new Date('2026-12-23T10:55:00.000Z');
    const res = await outbox.processBatch(t0);
    expect(res.claimed).toBe(3);
    expect(res.skipped).toBe(2);
    expect(res.sent).toBe(1);
    expect(mockMailTransport.send).toHaveBeenCalledTimes(1);
    expect(mockMailTransport.send.mock.calls[0][0].messageId).toBe(
      `<${pendingNotif.id}@giapha.local>`,
    );

    for (const staleId of [cancelledNotif.id, missingInvNotif.id]) {
      const staleRow = await prisma.notification.findUniqueOrThrow({ where: { id: staleId } });
      expect(staleRow.sentAt).toBeNull();
      expect(staleRow.failedAt).not.toBeNull();
      expect(staleRow.lastError).toBe('SKIPPED_STALE');
    }

    const sentRow = await prisma.notification.findUniqueOrThrow({ where: { id: pendingNotif.id } });
    expect(sentRow.sentAt).not.toBeNull();
    expect(sentRow.failedAt).toBeNull();
    expect(sentRow.lastError).toBeNull();
  });

  it('lỗi tạm thời rồi thành công: đặt backoff 1 phút, xóa lastError khi gửi thành công và chỉ gắn trang chủ WEB_ORIGIN', async () => {
    const row = await prisma.notification.create({
      data: {
        accountId: activeAccId,
        channel: NotificationChannel.EMAIL,
        type: NOTIFICATION_TYPES.JOIN_REQUEST_APPROVED,
        content: 'Yêu cầu gia nhập (#ABCD1234) của bạn đã được phê duyệt.',
      },
    });

    // Lần 1: lỗi SMTP kèm thông điệp chứa địa chỉ email người nhận -> lastError phải ẩn hoàn toàn email
    const smtpErr = Object.assign(
      new Error(`421 Temporary failure delivering to <${activeEmail}>`),
      { code: 'ETIMEDOUT', responseCode: 421 },
    );
    mockMailTransport.send.mockRejectedValueOnce(smtpErr);

    const t0 = new Date('2026-12-23T11:00:00.000Z');
    const res1 = await outbox.processBatch(t0);
    expect(res1.retried).toBe(1);

    const afterFail1 = await prisma.notification.findUniqueOrThrow({ where: { id: row.id } });
    expect(afterFail1.attempts).toBe(1);
    expect(afterFail1.sentAt).toBeNull();
    expect(afterFail1.failedAt).toBeNull();
    expect(afterFail1.lastError).toBe('ETIMEDOUT_421');
    expect(afterFail1.lastError).not.toContain(activeEmail);
    expect(afterFail1.nextAttemptAt!.getTime()).toBeGreaterThanOrEqual(t0.getTime() + 60_000);
    expect(afterFail1.nextAttemptAt!.getTime()).toBeLessThan(t0.getTime() + 65_000);

    // Chưa đến hạn 1 phút -> không claim
    const resTooEarly = await outbox.processBatch(new Date(t0.getTime() + 30_000));
    expect(resTooEarly.claimed).toBe(0);

    // Đúng hạn -> gửi thành công
    mockMailTransport.send.mockResolvedValueOnce(undefined);
    const t1 = new Date(afterFail1.nextAttemptAt!.getTime());
    const res2 = await outbox.processBatch(t1);
    expect(res2.sent).toBe(1);

    const afterSuccess = await prisma.notification.findUniqueOrThrow({ where: { id: row.id } });
    expect(afterSuccess.attempts).toBe(2);
    expect(afterSuccess.sentAt!.getTime()).toBeGreaterThanOrEqual(t1.getTime());
    expect(afterSuccess.failedAt).toBeNull();
    expect(afterSuccess.lastError).toBeNull();

    // Kiểm tra payload gửi SMTP: messageId đúng định dạng, chỉ kèm origin trang chủ không tự bịa route
    const lastCall = mockMailTransport.send.mock.calls[1][0];
    expect(lastCall.messageId).toBe(`<${row.id}@giapha.local>`);
    expect(lastCall.subject).toBe('[Gia phả] Yêu cầu gia nhập đã được phê duyệt');
    expect(lastCall.text).toContain(row.content);
    expect(lastCall.text).toContain('http://localhost:5173');
    expect(lastCall.text).not.toContain('some-ignored-path');
  });

  it('5 lần lỗi liên tiếp -> lùi 1, 5, 15, 60 phút rồi lần thứ 5 đặt failedAt và dừng hẳn', async () => {
    const row = await prisma.notification.create({
      data: {
        accountId: activeAccId,
        channel: NotificationChannel.EMAIL,
        type: NOTIFICATION_TYPES.JOIN_REQUEST_REJECTED,
        content: 'Yêu cầu gia nhập (#9999AAAA) của bạn đã bị từ chối.',
      },
    });

    mockMailTransport.send.mockRejectedValue(
      Object.assign(new Error(`550 Mailbox unavailable for ${activeEmail}`), {
        code: 'EENVELOPE',
        responseCode: 550,
      }),
    );

    let current = new Date('2026-12-23T11:30:00.000Z');
    for (let attempt = 1; attempt <= 4; attempt++) {
      const res = await outbox.processBatch(current);
      expect(res.retried).toBe(1);

      const updated = await prisma.notification.findUniqueOrThrow({ where: { id: row.id } });
      expect(updated.attempts).toBe(attempt);
      expect(updated.failedAt).toBeNull();
      expect(updated.lastError).toBe('EENVELOPE_550');
      expect(updated.lastError).not.toContain(activeEmail);

      const expectedMinutes = EMAIL_OUTBOX_BACKOFF_MINUTES[attempt - 1];
      const deltaMs = updated.nextAttemptAt!.getTime() - current.getTime();
      expect(deltaMs).toBeGreaterThanOrEqual(expectedMinutes * 60 * 1000);
      expect(deltaMs).toBeLessThan(expectedMinutes * 60 * 1000 + 5_000);
      current = new Date(updated.nextAttemptAt!.getTime());
    }

    // Lần thứ 5 thất bại -> đặt failedAt, dừng thử lại
    const res5 = await outbox.processBatch(current);
    expect(res5.failed).toBe(1);

    const finalRow = await prisma.notification.findUniqueOrThrow({ where: { id: row.id } });
    expect(finalRow.attempts).toBe(5);
    expect(finalRow.sentAt).toBeNull();
    expect(finalRow.failedAt!.getTime()).toBeGreaterThanOrEqual(current.getTime());
    expect(finalRow.lastError).toBe('EENVELOPE_550');

    // Gọi lại sau 1 ngày -> không claim nữa
    const afterStop = await outbox.processBatch(new Date(current.getTime() + 24 * 60 * 60 * 1000));
    expect(afterStop.claimed).toBe(0);
    expect(mockMailTransport.send).toHaveBeenCalledTimes(5);
  }, 30_000);

  it('tài khoản bị khóa, mất email hoặc email sai -> đặt failedAt + SKIPPED_RECIPIENT và không gọi SMTP', async () => {
    const [rLocked, rNoEmail, rInvalid] = await Promise.all([
      prisma.notification.create({
        data: {
          accountId: lockedAccId,
          channel: NotificationChannel.EMAIL,
          type: NOTIFICATION_TYPES.JOIN_REQUEST_APPROVED,
          content: 'Tài khoản bị khóa',
        },
      }),
      prisma.notification.create({
        data: {
          accountId: noEmailAccId,
          channel: NotificationChannel.EMAIL,
          type: NOTIFICATION_TYPES.JOIN_REQUEST_APPROVED,
          content: 'Tài khoản mất email',
        },
      }),
      prisma.notification.create({
        data: {
          accountId: invalidEmailAccId,
          channel: NotificationChannel.EMAIL,
          type: NOTIFICATION_TYPES.JOIN_REQUEST_APPROVED,
          content: 'Tài khoản email sai định dạng',
        },
      }),
    ]);

    const now = new Date('2026-12-23T12:00:00.000Z');
    const res = await outbox.processBatch(now);
    expect(res.skipped).toBe(3);
    expect(mockMailTransport.send).not.toHaveBeenCalled();

    for (const id of [rLocked.id, rNoEmail.id, rInvalid.id]) {
      const updated = await prisma.notification.findUniqueOrThrow({ where: { id } });
      expect(updated.sentAt).toBeNull();
      expect(updated.failedAt!.getTime()).toBeGreaterThanOrEqual(now.getTime());
      expect(updated.lastError).toBe('SKIPPED_RECIPIENT');
    }
  });

  it('hết hạn giữ sau khi tiến trình chết ở lần thử cuối (attempts = 5) -> đặt failedAt và ATTEMPTS_EXHAUSTED', async () => {
    const leaseExpiredAt = new Date('2026-12-23T13:00:00.000Z');
    const crashedRow = await prisma.notification.create({
      data: {
        accountId: activeAccId,
        channel: NotificationChannel.EMAIL,
        type: NOTIFICATION_TYPES.JOIN_REQUEST_APPROVED,
        content: 'Dòng bị tiến trình chết ở lần thứ 5',
        attempts: 5,
        nextAttemptAt: leaseExpiredAt,
        sentAt: null,
        failedAt: null,
      },
    });

    // Trước khi hết hạn giữ -> chưa đánh dấu hết lượt
    const beforeExpire = await outbox.processBatch(new Date(leaseExpiredAt.getTime() - 10_000));
    expect(beforeExpire.exhausted).toBe(0);

    // Sau khi hết hạn giữ -> đánh dấu failedAt + ATTEMPTS_EXHAUSTED
    const afterExpireTime = new Date(leaseExpiredAt.getTime() + 1000);
    const afterExpire = await outbox.processBatch(afterExpireTime);
    expect(afterExpire.exhausted).toBe(1);
    expect(mockMailTransport.send).not.toHaveBeenCalled();

    const updated = await prisma.notification.findUniqueOrThrow({ where: { id: crashedRow.id } });
    expect(updated.failedAt!.getTime()).toBeGreaterThanOrEqual(afterExpireTime.getTime());
    expect(updated.lastError).toBe('ATTEMPTS_EXHAUSTED');
  });

  it('một email lỗi không làm dừng các email còn lại trong cùng lô và không nhận lại dòng vừa lỗi trong cùng processBatch', async () => {
    const r1 = await prisma.notification.create({
      data: {
        accountId: activeAccId,
        channel: NotificationChannel.EMAIL,
        type: NOTIFICATION_TYPES.JOIN_REQUEST_APPROVED,
        content: 'Email 1 lỗi',
        createdAt: new Date('2026-12-23T14:00:01.000Z'),
      },
    });
    const r2 = await prisma.notification.create({
      data: {
        accountId: activeAccId,
        channel: NotificationChannel.EMAIL,
        type: NOTIFICATION_TYPES.JOIN_REQUEST_APPROVED,
        content: 'Email 2 thành công',
        createdAt: new Date('2026-12-23T14:00:02.000Z'),
      },
    });

    mockMailTransport.send.mockImplementation(async (payload) => {
      if (payload.messageId === `<${r1.id}@giapha.local>`) {
        throw Object.assign(new Error('Connection refused'), { code: 'ECONNECTION' });
      }
    });

    const now = new Date('2026-12-23T14:05:00.000Z');
    const res = await outbox.processBatch(now);
    expect(res.claimed).toBe(2);
    expect(res.retried).toBe(1);
    expect(res.sent).toBe(1);

    const row1 = await prisma.notification.findUniqueOrThrow({ where: { id: r1.id } });
    const row2 = await prisma.notification.findUniqueOrThrow({ where: { id: r2.id } });
    expect(row1.sentAt).toBeNull();
    expect(row1.attempts).toBe(1);
    expect(row1.lastError).toBe('ECONNECTION');
    expect(row2.sentAt!.getTime()).toBeGreaterThanOrEqual(now.getTime());
    expect(row2.lastError).toBeNull();
  });

  it('EVENT_* khi chưa đăng ký bước kiểm tra trước khi gửi -> coi là lỗi tạm, hẹn thử lại và không gửi SMTP', async () => {
    const eventId = randomUUID();
    const row = await prisma.notification.create({
      data: {
        accountId: activeAccId,
        channel: NotificationChannel.EMAIL,
        type: NOTIFICATION_TYPES.EVENT_REMINDER,
        content: 'Còn 7 ngày: "Họp họ" vào ngày 30/12/2026 (22/11 Âm lịch).',
        refType: NOTIFICATION_REF_TYPES.EVENT,
        refId: eventId,
        dedupeKey: `EVENT_REMINDER:${eventId}:2026-12-30:T7:${activeAccId}:EMAIL`,
      },
    });

    const t0 = new Date('2026-12-23T14:15:00.000Z');
    const res = await outbox.processBatch(t0);
    expect(res.claimed).toBe(1);
    expect(res.retried).toBe(1);
    expect(res.sent).toBe(0);
    expect(res.skipped).toBe(0);
    expect(mockMailTransport.send).not.toHaveBeenCalled();

    const after = await prisma.notification.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.sentAt).toBeNull();
    expect(after.failedAt).toBeNull();
    expect(after.attempts).toBe(1);
    expect(after.lastError).toBe('PRE_SEND_CHECK_MISSING');
    expect(after.nextAttemptAt!.getTime()).toBeGreaterThanOrEqual(t0.getTime() + 60_000);
  });

  it('registerPreSendCheck truyền đủ dedupeKey và hỗ trợ SKIPPED_EVENT_CHANGED / SKIPPED_SCOPE', async () => {
    const eventId = randomUUID();
    const receivedInputs: Array<{
      id: string;
      accountId: string;
      type: string;
      refId: string | null;
      dedupeKey: string | null;
    }> = [];

    const unregister = outbox.registerPreSendCheck(
      [NOTIFICATION_TYPES.EVENT_REMINDER, NOTIFICATION_TYPES.EVENT_CANCELLED],
      (input) => {
        receivedInputs.push({
          id: input.id,
          accountId: input.accountId,
          type: input.type,
          refId: input.refId,
          dedupeKey: input.dedupeKey,
        });
        if (input.type === NOTIFICATION_TYPES.EVENT_REMINDER) {
          return 'SKIPPED_EVENT_CHANGED';
        }
        return 'SKIPPED_SCOPE';
      },
    );

    try {
      const rReminder = await prisma.notification.create({
        data: {
          accountId: activeAccId,
          channel: NotificationChannel.EMAIL,
          type: NOTIFICATION_TYPES.EVENT_REMINDER,
          content: 'Nhắc sự kiện',
          refType: NOTIFICATION_REF_TYPES.EVENT,
          refId: eventId,
          dedupeKey: `EVENT_REMINDER:${eventId}:2026-12-30:T7:${activeAccId}:EMAIL`,
        },
      });
      const rCancelled = await prisma.notification.create({
        data: {
          accountId: activeAccId,
          channel: NotificationChannel.EMAIL,
          type: NOTIFICATION_TYPES.EVENT_CANCELLED,
          content: 'Hủy sự kiện',
          refType: NOTIFICATION_REF_TYPES.EVENT,
          refId: eventId,
          dedupeKey: `EVENT_CANCELLED:${eventId}:2026-12-30:${activeAccId}:EMAIL`,
        },
      });

      const now = new Date('2026-12-23T14:25:00.000Z');
      const res = await outbox.processBatch(now);
      expect(res.claimed).toBe(2);
      expect(res.skipped).toBe(2);
      expect(res.sent).toBe(0);
      expect(mockMailTransport.send).not.toHaveBeenCalled();

      expect(receivedInputs).toEqual(
        expect.arrayContaining([
          {
            id: rReminder.id,
            accountId: activeAccId,
            type: NOTIFICATION_TYPES.EVENT_REMINDER,
            refId: eventId,
            dedupeKey: `EVENT_REMINDER:${eventId}:2026-12-30:T7:${activeAccId}:EMAIL`,
          },
          {
            id: rCancelled.id,
            accountId: activeAccId,
            type: NOTIFICATION_TYPES.EVENT_CANCELLED,
            refId: eventId,
            dedupeKey: `EVENT_CANCELLED:${eventId}:2026-12-30:${activeAccId}:EMAIL`,
          },
        ]),
      );

      const row1 = await prisma.notification.findUniqueOrThrow({ where: { id: rReminder.id } });
      const row2 = await prisma.notification.findUniqueOrThrow({ where: { id: rCancelled.id } });
      expect(row1.failedAt).not.toBeNull();
      expect(row1.lastError).toBe('SKIPPED_EVENT_CHANGED');
      expect(row2.failedAt).not.toBeNull();
      expect(row2.lastError).toBe('SKIPPED_SCOPE');
    } finally {
      unregister();
    }
  });

  it('hồi quy Nested Loop Semi Join: với enable_hashjoin/mergejoin/material=off vẫn gửi đủ 10 email, mỗi dòng attempts = 1, không trùng', async () => {
    const plannerPrisma = new PrismaClient({
      datasources: {
        db: { url: buildNestedLoopPlannerUrl(process.env.DATABASE_URL!) },
      },
    });
    await plannerPrisma.$connect();

    try {
      const plannerOutbox = new EmailOutboxService(
        plannerPrisma as unknown as PrismaService,
        mockMailTransport as unknown as MailTransport,
        configService,
      );

      // Cập nhật thống kê lúc bảng ít dòng (trước khi chèn 10 email) để tái hiện chính xác kế hoạch Nested Loop Semi Join trên câu SQL cũ
      await plannerPrisma.$executeRawUnsafe('ANALYZE "Notification"');

      const baseTime = new Date('2026-12-23T15:00:00.000Z');
      await plannerPrisma.notification.createMany({
        data: Array.from({ length: 10 }, (_, idx) => ({
          accountId: activeAccId,
          channel: NotificationChannel.EMAIL,
          type: NOTIFICATION_TYPES.JOIN_REQUEST_APPROVED,
          content: `Hồi quy CTE email số ${idx + 1}`,
          createdAt: new Date(baseTime.getTime() + idx * 1000),
        })),
      });

      const createdRows = await plannerPrisma.notification.findMany({
        where: { accountId: activeAccId, channel: NotificationChannel.EMAIL },
        select: { id: true },
      });
      expect(createdRows).toHaveLength(10);

      const sentMessageIds: string[] = [];
      mockMailTransport.send.mockImplementation(async (payload) => {
        sentMessageIds.push(payload.messageId);
      });

      const now = new Date('2026-12-23T15:05:00.000Z');
      const res = await plannerOutbox.processBatch(now);

      expect(res.claimed).toBe(10);
      expect(res.sent).toBe(10);
      expect(sentMessageIds).toHaveLength(10);
      expect(new Set(sentMessageIds).size).toBe(10);

      const afterRows = await plannerPrisma.notification.findMany({
        where: { id: { in: createdRows.map((r) => r.id) } },
        select: { id: true, attempts: true, sentAt: true, failedAt: true },
      });
      expect(
        afterRows.every((r) => r.attempts === 1 && r.sentAt !== null && r.failedAt === null),
      ).toBe(true);
    } finally {
      await plannerPrisma.$disconnect();
    }
  }, 30_000);
});
