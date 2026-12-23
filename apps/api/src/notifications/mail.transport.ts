import { Inject, Injectable, OnModuleDestroy, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import { isSingleValidEmail } from './notification.types';

const SMTP_SOCKET_TIMEOUT_MS = 10_000;
export const DEFAULT_SMTP_SEND_TIMEOUT_MS = 60_000;
export const MAIL_SEND_TIMEOUT_MS = Symbol('MAIL_SEND_TIMEOUT_MS');

export interface SendPlainTextMailInput {
  to: string;
  subject: string;
  text: string;
  messageId: string;
}

export interface SendPlainTextMailOptions {
  timeoutMs?: number;
}

export class MailTransportError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'MailTransportError';
  }
}

interface SmtpConfig {
  host: string;
  port: number;
  from: string;
  secure: boolean;
  user?: string;
  pass?: string;
}

/**
 * Lớp bọc Nodemailer chỉ gửi email văn bản thuần, tắt truy cập file/URL,
 * timeout kết nối và socket 10 giây, giới hạn tổng thời gian mỗi lần gửi 60 giây,
 * không ghi địa chỉ email hay mật khẩu ra log.
 */
@Injectable()
export class MailTransport implements OnModuleDestroy {
  private transporter: Transporter | null = null;
  private cachedConfigKey: string | null = null;
  private readonly defaultSendTimeoutMs: number;

  constructor(
    private readonly config: ConfigService,
    @Optional() @Inject(MAIL_SEND_TIMEOUT_MS) sendTimeoutMs?: number,
  ) {
    this.defaultSendTimeoutMs =
      typeof sendTimeoutMs === 'number' && Number.isFinite(sendTimeoutMs) && sendTimeoutMs > 0
        ? sendTimeoutMs
        : DEFAULT_SMTP_SEND_TIMEOUT_MS;
  }

  /**
   * Trả về true khi cấu hình SMTP tối thiểu (SMTP_HOST, SMTP_PORT hợp lệ, SMTP_FROM) đã sẵn sàng.
   */
  isConfigured(): boolean {
    return this.resolveSmtpConfig() !== null;
  }

  /**
   * Gửi một email văn bản thuần đến đúng một địa chỉ đã kiểm tra bằng isEmail.
   * Quá giới hạn tổng thời gian (mặc định 60 giây) sẽ đóng/bỏ transporter hiện tại
   * và ném MailTransportError('SMTP_SEND_TIMEOUT').
   */
  async send(input: SendPlainTextMailInput, options?: SendPlainTextMailOptions): Promise<void> {
    const smtp = this.resolveSmtpConfig();
    if (!smtp) {
      throw new MailTransportError('SMTP_NOT_CONFIGURED', 'Chưa cấu hình máy chủ SMTP');
    }

    const trimmedTo = typeof input.to === 'string' ? input.to.trim() : '';
    if (!isSingleValidEmail(trimmedTo)) {
      throw new MailTransportError(
        'INVALID_RECIPIENT_EMAIL',
        'Địa chỉ email người nhận không hợp lệ',
      );
    }

    const effectiveTimeoutMs =
      typeof options?.timeoutMs === 'number' &&
      Number.isFinite(options.timeoutMs) &&
      options.timeoutMs > 0
        ? options.timeoutMs
        : this.defaultSendTimeoutMs;

    const transporter = this.getOrCreateTransporter(smtp);
    const sendPromise = transporter.sendMail({
      from: smtp.from,
      to: { name: '', address: trimmedTo },
      subject: input.subject,
      text: input.text,
      messageId: input.messageId,
      disableFileAccess: true,
      disableUrlAccess: true,
    });

    // Chặn unhandled rejection nếu kết nối SMTP đóng/lỗi sau khi nhánh timeout đã kết thúc race
    void sendPromise.catch(() => undefined);

    let timeoutHandle: NodeJS.Timeout | null = null;
    try {
      await Promise.race([
        sendPromise,
        new Promise<never>((_, reject) => {
          timeoutHandle = setTimeout(() => {
            this.discardTransporter(transporter);
            reject(
              new MailTransportError(
                'SMTP_SEND_TIMEOUT',
                'Quá thời gian tối đa khi gửi email qua SMTP',
              ),
            );
          }, effectiveTimeoutMs);
          timeoutHandle.unref();
        }),
      ]);
    } finally {
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
      }
    }
  }

  /**
   * Đóng và hủy bỏ transporter đang giữ (dùng khi timeout hoặc hủy module).
   */
  discardTransporter(target?: Transporter): void {
    const toClose = target ?? this.transporter;
    if (toClose) {
      try {
        toClose.close();
      } catch {
        // Bỏ qua lỗi khi đóng kết nối đã treo
      }
    }
    if (!target || this.transporter === target) {
      this.transporter = null;
      this.cachedConfigKey = null;
    }
  }

  onModuleDestroy(): void {
    this.discardTransporter();
  }

  private resolveSmtpConfig(): SmtpConfig | null {
    const host = this.readTrimmed('SMTP_HOST');
    const portRaw = this.readTrimmed('SMTP_PORT');
    const from = this.readTrimmed('SMTP_FROM');

    if (!host || !portRaw || !from) {
      return null;
    }

    const port = Number(portRaw);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return null;
    }

    const secureRaw = this.readTrimmed('SMTP_SECURE')?.toLowerCase();
    const secure = secureRaw === 'true' || secureRaw === '1';

    const user = this.readTrimmed('SMTP_USER') || undefined;
    const pass = this.config.get<string>('SMTP_PASS') ?? undefined;

    return { host, port, from, secure, user, pass };
  }

  private readTrimmed(key: string): string {
    const val = this.config.get<string | number | boolean>(key);
    if (val === undefined || val === null) {
      return '';
    }
    return String(val).trim();
  }

  private getOrCreateTransporter(smtp: SmtpConfig): Transporter {
    const configKey = `${smtp.host}:${smtp.port}:${smtp.secure}:${smtp.user ?? ''}`;
    if (this.transporter && this.cachedConfigKey === configKey) {
      return this.transporter;
    }

    if (this.transporter) {
      this.discardTransporter(this.transporter);
    }

    this.transporter = nodemailer.createTransport({
      host: smtp.host,
      port: smtp.port,
      secure: smtp.secure,
      ...(smtp.user ? { auth: { user: smtp.user, pass: smtp.pass ?? '' } } : {}),
      connectionTimeout: SMTP_SOCKET_TIMEOUT_MS,
      greetingTimeout: SMTP_SOCKET_TIMEOUT_MS,
      socketTimeout: SMTP_SOCKET_TIMEOUT_MS,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
    this.cachedConfigKey = configKey;
    return this.transporter;
  }
}
