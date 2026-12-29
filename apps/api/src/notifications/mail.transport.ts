import { createHash } from 'node:crypto';
import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import { isDevOrTestEnv } from '../common/runtime-env';
import { isSingleValidEmail } from './notification.types';

const SMTP_SOCKET_TIMEOUT_MS = 10_000;
const RESEND_EMAILS_URL = 'https://api.resend.com/emails';
/** Địa chỉ dùng thử của Resend: chỉ gửi được tới email của chủ tài khoản Resend. */
const RESEND_TRIAL_FROM = 'Gia Pha So <onboarding@resend.dev>';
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

type MailChannel =
  | { kind: 'resend'; apiKey: string; from: string; trial: boolean }
  | { kind: 'smtp'; smtp: SmtpConfig };

/**
 * Nơi duy nhất gửi email của hệ thống, chỉ gửi văn bản thuần và không ghi địa chỉ email hay khóa ra log.
 * - Có RESEND_API_KEY và EMAIL_FROM: gửi qua Resend bằng HTTPS (gói miễn phí của Render chặn cổng SMTP).
 * - Có SMTP_HOST/SMTP_PORT/SMTP_FROM: gửi qua Nodemailer, timeout kết nối và socket 10 giây.
 * - Chỉ có RESEND_API_KEY: gửi bằng địa chỉ dùng thử của Resend.
 * Tổng thời gian mỗi lần gửi tối đa 60 giây.
 */
@Injectable()
export class MailTransport implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MailTransport.name);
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

  onModuleInit(): void {
    if (isDevOrTestEnv() || this.isConfigured()) return;
    this.logger.warn(
      this.hasChannel()
        ? 'EMAIL_FROM chưa dùng tên miền đã xác minh trên Resend: chỉ gửi được mã đăng ký tới email của chủ tài khoản Resend.'
        : 'Chưa cấu hình gửi email (RESEND_API_KEY và EMAIL_FROM, hoặc SMTP_*): không nhận đăng ký mới, không gửi email.',
    );
  }

  /** Gửi được email tới mọi người dùng. */
  isConfigured(): boolean {
    const channel = this.resolveChannel();
    return channel !== null && !(channel.kind === 'resend' && channel.trial);
  }

  /** Có kênh để thử gửi, kể cả địa chỉ dùng thử của Resend. Chỉ dùng khi người gọi báo ngay được lỗi gửi. */
  hasChannel(): boolean {
    return this.resolveChannel() !== null;
  }

  /**
   * Gửi một email văn bản thuần đến đúng một địa chỉ đã kiểm tra bằng isEmail.
   * Quá thời gian thì ném MailTransportError('SMTP_SEND_TIMEOUT') hoặc ('RESEND_SEND_TIMEOUT').
   */
  async send(input: SendPlainTextMailInput, options?: SendPlainTextMailOptions): Promise<void> {
    const channel = this.resolveChannel();
    if (!channel) {
      throw new MailTransportError('MAIL_NOT_CONFIGURED', 'Chưa cấu hình gửi email');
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

    const message = { ...input, to: trimmedTo };
    if (channel.kind === 'resend') {
      await this.sendViaResend(channel, message, effectiveTimeoutMs);
    } else {
      await this.sendViaSmtp(channel.smtp, message, effectiveTimeoutMs);
    }
  }

  private async sendViaResend(
    channel: { apiKey: string; from: string },
    message: SendPlainTextMailInput,
    timeoutMs: number,
  ): Promise<void> {
    const body = JSON.stringify({
      from: channel.from,
      to: [message.to],
      subject: message.subject,
      text: message.text,
    });
    // Gửi lại cùng một thư (mất phản hồi, quá giờ) thì Resend nhận ra và không gửi trùng trong 24 giờ
    const idempotencyKey = createHash('sha256')
      .update(message.messageId)
      .update(body)
      .digest('hex');

    let res: Response;
    try {
      res = await fetch(RESEND_EMAILS_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${channel.apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey,
        },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw (err as { name?: unknown } | null)?.name === 'TimeoutError'
        ? new MailTransportError(
            'RESEND_SEND_TIMEOUT',
            'Quá thời gian tối đa khi gửi email qua Resend',
          )
        : new MailTransportError('RESEND_NETWORK_ERROR', 'Không kết nối được tới Resend');
    }
    // Không đọc nội dung phản hồi vì có thể chứa địa chỉ người nhận
    await res.body?.cancel().catch(() => undefined);
    if (!res.ok) {
      throw new MailTransportError(`RESEND_${res.status}`, 'Resend từ chối gửi email');
    }
  }

  private async sendViaSmtp(
    smtp: SmtpConfig,
    message: SendPlainTextMailInput,
    timeoutMs: number,
  ): Promise<void> {
    const transporter = this.getOrCreateTransporter(smtp);
    const sendPromise = transporter.sendMail({
      from: smtp.from,
      to: { name: '', address: message.to },
      subject: message.subject,
      text: message.text,
      messageId: message.messageId,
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
          }, timeoutMs);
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

  private resolveChannel(): MailChannel | null {
    const apiKey = this.readTrimmed('RESEND_API_KEY');
    const from = this.readTrimmed('EMAIL_FROM');
    const verifiedFrom = from !== '' && !/@resend\.dev>?$/i.test(from);
    if (apiKey && verifiedFrom) {
      return { kind: 'resend', apiKey, from, trial: false };
    }
    const smtp = this.resolveSmtpConfig();
    if (smtp) {
      return { kind: 'smtp', smtp };
    }
    return apiKey ? { kind: 'resend', apiKey, from: from || RESEND_TRIAL_FROM, trial: true } : null;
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
