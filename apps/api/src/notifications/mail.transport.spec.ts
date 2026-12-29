import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer from 'nodemailer';
import { MailTransport, MailTransportError } from './mail.transport';

jest.mock('nodemailer', () => ({
  __esModule: true,
  default: {
    createTransport: jest.fn(),
  },
}));

function makeConfig(values: Record<string, string | number | boolean | undefined>): ConfigService {
  return {
    get: jest.fn((key: string) => values[key]),
  } as unknown as ConfigService;
}

describe('MailTransport (UC-27)', () => {
  const sendMailMock = jest.fn();
  const closeMock = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    (nodemailer.createTransport as jest.Mock).mockReturnValue({
      sendMail: sendMailMock,
      close: closeMock,
    });
  });

  it('isConfigured() trả false khi thiếu SMTP_HOST / SMTP_PORT / SMTP_FROM hoặc cổng không hợp lệ', () => {
    expect(new MailTransport(makeConfig({})).isConfigured()).toBe(false);
    expect(
      new MailTransport(
        makeConfig({ SMTP_HOST: 'localhost', SMTP_PORT: 'abc', SMTP_FROM: 'a@giapha.local' }),
      ).isConfigured(),
    ).toBe(false);
    expect(
      new MailTransport(
        makeConfig({ SMTP_HOST: 'localhost', SMTP_PORT: '0', SMTP_FROM: 'a@giapha.local' }),
      ).isConfigured(),
    ).toBe(false);
    expect(
      new MailTransport(
        makeConfig({ SMTP_HOST: 'localhost', SMTP_PORT: 1025, SMTP_FROM: 'Gia phả <no-reply@giapha.local>' }),
      ).isConfigured(),
    ).toBe(true);
  });

  it('send() cấu hình disableFileAccess, disableUrlAccess, timeout 10 giây, văn bản thuần và to dạng object', async () => {
    sendMailMock.mockResolvedValue({ messageId: '<1@giapha.local>' });
    const transport = new MailTransport(
      makeConfig({
        SMTP_HOST: 'localhost',
        SMTP_PORT: 1025,
        SMTP_FROM: 'Gia phả <no-reply@giapha.local>',
        SMTP_SECURE: 'false',
      }),
    );

    await transport.send({
      to: 'member@example.com',
      subject: '[Gia phả] Thông báo',
      text: 'Nội dung thuần túy',
      messageId: '<notif-1@giapha.local>',
    });

    expect(nodemailer.createTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        host: 'localhost',
        port: 1025,
        secure: false,
        connectionTimeout: 10_000,
        socketTimeout: 10_000,
        disableFileAccess: true,
        disableUrlAccess: true,
      }),
    );

    expect(sendMailMock).toHaveBeenCalledWith({
      from: 'Gia phả <no-reply@giapha.local>',
      to: { name: '', address: 'member@example.com' },
      subject: '[Gia phả] Thông báo',
      text: 'Nội dung thuần túy',
      messageId: '<notif-1@giapha.local>',
      disableFileAccess: true,
      disableUrlAccess: true,
    });
    expect(sendMailMock.mock.calls[0][0]).not.toHaveProperty('html');

    transport.onModuleDestroy();
    expect(closeMock).toHaveBeenCalledTimes(1);
  });

  it('send() từ chối địa chỉ email không hợp lệ hoặc nhiều địa chỉ trước khi gọi SMTP', async () => {
    const transport = new MailTransport(
      makeConfig({
        SMTP_HOST: 'localhost',
        SMTP_PORT: 1025,
        SMTP_FROM: 'Gia phả <no-reply@giapha.local>',
      }),
    );

    const invalidAddresses = [
      '',
      'khong-phai-email',
      'a@example.com,b@example.com',
      'a@example.com;b@example.com',
      'a@example.com\r\nBcc: evil@example.com',
      'Name <a@example.com>',
    ];

    for (const addr of invalidAddresses) {
      await expect(
        transport.send({
          to: addr,
          subject: 'Test',
          text: 'Body',
          messageId: '<x@giapha.local>',
        }),
      ).rejects.toMatchObject({
        code: 'INVALID_RECIPIENT_EMAIL',
      });
    }

    expect(sendMailMock).not.toHaveBeenCalled();
  });

  it('send() báo lỗi khi chưa cấu hình kênh gửi nào', async () => {
    const transport = new MailTransport(makeConfig({}));
    await expect(
      transport.send({
        to: 'valid@example.com',
        subject: 'Test',
        text: 'Body',
        messageId: '<x@giapha.local>',
      }),
    ).rejects.toBeInstanceOf(MailTransportError);
  });

  it('send() quá thời gian -> ném SMTP_SEND_TIMEOUT, đóng/bỏ transporter cũ và không tạo unhandled rejection', async () => {
    const firstClose = jest.fn();
    const secondClose = jest.fn();
    let rejectLateSend!: (err: Error) => void;

    const firstSendMail = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectLateSend = reject;
        }),
    );
    const secondSendMail = jest.fn().mockResolvedValue({ messageId: '<2@giapha.local>' });

    (nodemailer.createTransport as jest.Mock)
      .mockReturnValueOnce({ sendMail: firstSendMail, close: firstClose })
      .mockReturnValueOnce({ sendMail: secondSendMail, close: secondClose });

    const transport = new MailTransport(
      makeConfig({
        SMTP_HOST: 'localhost',
        SMTP_PORT: 1025,
        SMTP_FROM: 'Gia phả <no-reply@giapha.local>',
      }),
      40,
    );

    await expect(
      transport.send({
        to: 'member@example.com',
        subject: 'Test timeout',
        text: 'Body',
        messageId: '<timeout-1@giapha.local>',
      }),
    ).rejects.toMatchObject({
      name: 'MailTransportError',
      code: 'SMTP_SEND_TIMEOUT',
    });

    // Transporter bị treo phải bị đóng và bỏ khỏi cache
    expect(firstClose).toHaveBeenCalledTimes(1);

    // Giả lập socket cũ bị reject muộn sau khi close -> không được gây unhandledRejection
    rejectLateSend(new Error('Socket closed after timeout'));
    await new Promise((resolve) => setTimeout(resolve, 15));

    // Lần gửi tiếp theo phải tạo transporter mới thay vì tái sử dụng transporter đã treo
    await transport.send({
      to: 'member@example.com',
      subject: 'Test recovery',
      text: 'Body',
      messageId: '<recovery-2@giapha.local>',
    });
    expect(nodemailer.createTransport).toHaveBeenCalledTimes(2);
    expect(secondSendMail).toHaveBeenCalledTimes(1);

    transport.onModuleDestroy();
    expect(secondClose).toHaveBeenCalledTimes(1);
  });

  describe('Resend qua HTTPS', () => {
    const RESEND = {
      RESEND_API_KEY: 'khoa-thu-nghiem',
      EMAIL_FROM: 'Gia phả <no-reply@giapha.example>',
    };
    const SMTP = { SMTP_HOST: 'localhost', SMTP_PORT: 1025, SMTP_FROM: 'a@giapha.local' };
    const MESSAGE = {
      to: 'member@example.com',
      subject: '[Gia phả] Thông báo',
      text: 'Nội dung thuần túy',
      messageId: '<notif-1@giapha.local>',
    };
    let fetchMock: jest.SpyInstance<Promise<Response>, Parameters<typeof fetch>>;

    beforeEach(() => {
      fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"id":"1"}'));
    });
    afterEach(() => jest.restoreAllMocks());

    const keyOf = (call: number) =>
      (fetchMock.mock.calls[call][1]!.headers as Record<string, string>)['Idempotency-Key'];

    it('có tên miền gửi đã xác minh thì dùng Resend, kể cả khi SMTP cũng được cấu hình', async () => {
      const transport = new MailTransport(makeConfig({ ...SMTP, ...RESEND }));
      expect(transport.isConfigured()).toBe(true);
      await transport.send(MESSAGE);

      expect(sendMailMock).not.toHaveBeenCalled();
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe('https://api.resend.com/emails');
      expect(init!.headers).toMatchObject({ Authorization: 'Bearer khoa-thu-nghiem' });
      expect(JSON.parse(init!.body as string)).toEqual({
        from: RESEND.EMAIL_FROM,
        to: ['member@example.com'],
        subject: MESSAGE.subject,
        text: MESSAGE.text,
      });
    });

    it('gửi lại cùng một thư giữ nguyên khóa chống trùng, đổi người nhận hoặc thư thì đổi khóa', async () => {
      const transport = new MailTransport(makeConfig(RESEND));
      for (const change of [{}, {}, { to: 'other@example.com' }, { messageId: '<2@giapha.local>' }]) {
        fetchMock.mockResolvedValueOnce(new Response('{}'));
        await transport.send({ ...MESSAGE, ...change });
      }
      expect(keyOf(1)).toBe(keyOf(0));
      expect(new Set([0, 2, 3].map(keyOf)).size).toBe(3);
    });

    it.each([
      ['chỉ có khóa', undefined],
      ['địa chỉ dùng thử', 'Gia Pha So <onboarding@resend.dev>'],
    ])('%s: chưa coi là gửi được cho mọi người, ưu tiên SMTP nếu có', async (_name, from) => {
      const trial = { RESEND_API_KEY: 'khoa-thu-nghiem', EMAIL_FROM: from };
      const transport = new MailTransport(makeConfig(trial));
      expect(transport.isConfigured()).toBe(false);
      expect(transport.hasChannel()).toBe(true);
      await transport.send(MESSAGE);
      expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string).from).toContain('@resend.dev');

      sendMailMock.mockResolvedValue({});
      const withSmtp = new MailTransport(makeConfig({ ...SMTP, ...trial }));
      expect(withSmtp.isConfigured()).toBe(true);
      await withSmtp.send(MESSAGE);
      expect(sendMailMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('khóa chỉ có khoảng trắng coi như chưa cấu hình', () => {
      const transport = new MailTransport(makeConfig({ ...RESEND, RESEND_API_KEY: '   ' }));
      expect(transport.hasChannel()).toBe(false);
    });

    it('bị từ chối, mất mạng, quá giờ: báo mã lỗi ngắn, không kèm địa chỉ người nhận hay khóa', async () => {
      const transport = new MailTransport(makeConfig(RESEND));
      const failure = async (timeoutMs?: number) => {
        const err = await transport.send(MESSAGE, { timeoutMs }).catch((e: unknown) => e);
        expect(err).toBeInstanceOf(MailTransportError);
        expect(JSON.stringify([err, String(err)])).not.toMatch(/member@example|khoa-thu-nghiem/);
        return (err as MailTransportError).code;
      };

      fetchMock.mockResolvedValueOnce(
        new Response('{"message":"member@example.com bị từ chối"}', { status: 403 }),
      );
      await expect(failure()).resolves.toBe('RESEND_403');

      fetchMock.mockRejectedValueOnce(new TypeError('fetch failed member@example.com'));
      await expect(failure()).resolves.toBe('RESEND_NETWORK_ERROR');

      fetchMock.mockImplementationOnce(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason));
          }),
      );
      await expect(failure(20)).resolves.toBe('RESEND_SEND_TIMEOUT');
    });

    it('máy chủ thật cảnh báo lúc khởi động khi chưa gửi được cho mọi người', () => {
      const previous = process.env.NODE_ENV;
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      try {
        process.env.NODE_ENV = 'production';
        new MailTransport(makeConfig(RESEND)).onModuleInit();
        expect(warn).not.toHaveBeenCalled();
        new MailTransport(makeConfig({ RESEND_API_KEY: 'khoa-thu-nghiem' })).onModuleInit();
        new MailTransport(makeConfig({})).onModuleInit();
        expect(warn.mock.calls.map(([message]) => message)).toEqual([
          expect.stringContaining('tên miền đã xác minh'),
          expect.stringContaining('Chưa cấu hình gửi email'),
        ]);
      } finally {
        process.env.NODE_ENV = previous;
      }
    });
  });
});
