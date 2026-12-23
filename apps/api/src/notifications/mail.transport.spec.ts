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

  it('send() báo SMTP_NOT_CONFIGURED khi chưa cấu hình SMTP', async () => {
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
});
