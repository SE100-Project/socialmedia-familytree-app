import {
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OAuth2Client, TokenPayload } from 'google-auth-library';
import { isDevOrTestEnv } from '../common/runtime-env';

export interface GoogleIdentity {
  sub: string;
  email: string | null;
}

const MOCK_TOKEN_PREFIX = 'mock_google_id_token_';
const GOOGLE_CERTS_TIMEOUT_MS = 10_000;
/** google-auth-library báo lỗi không tải được khóa công khai của Google bằng tiền tố này. */
const CERTS_UNAVAILABLE_PREFIX = 'Failed to retrieve verification certificates';

/**
 * Xác minh Google ID Token (CSDL v1.2 §6.2): chữ ký, hạn dùng, nơi phát hành, `aud` và `email_verified`.
 * Thiếu GOOGLE_CLIENT_ID thì từ chối hẳn, vì thư viện bỏ qua bước kiểm `aud` khi không có giá trị để so.
 */
@Injectable()
export class GoogleTokenVerifier {
  private readonly logger = new Logger(GoogleTokenVerifier.name);
  private client: OAuth2Client | null = null;

  constructor(private readonly config: ConfigService) {}

  async verify(idToken: string): Promise<GoogleIdentity> {
    // Token giả lập chỉ dùng khi NODE_ENV được khai báo tường minh là development hoặc test
    if (isDevOrTestEnv() && idToken.startsWith(MOCK_TOKEN_PREFIX)) {
      const parts = idToken.split('_');
      return {
        sub: parts[4] || 'mock-google-sub-12345',
        email: (parts[5] || 'googleuser@gmail.com').toLowerCase(),
      };
    }

    const clientId = this.config.get<string>('GOOGLE_CLIENT_ID')?.trim();
    if (!clientId) {
      throw new ServiceUnavailableException('Máy chủ chưa bật đăng nhập bằng Google');
    }

    const payload = await this.readVerifiedPayload(idToken, clientId);
    if (!payload?.sub) {
      throw new UnauthorizedException('Google ID Token không hợp lệ hoặc đã hết hạn');
    }
    if (payload.email_verified !== true) {
      throw new UnauthorizedException('Email của tài khoản Google này chưa được xác minh');
    }
    return { sub: payload.sub, email: payload.email?.toLowerCase() ?? null };
  }

  private async readVerifiedPayload(
    idToken: string,
    clientId: string,
  ): Promise<TokenPayload | undefined> {
    this.client ??= new OAuth2Client({
      transporterOptions: { timeout: GOOGLE_CERTS_TIMEOUT_MS },
    });
    try {
      const ticket = await this.client.verifyIdToken({ idToken, audience: clientId });
      return ticket.getPayload();
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      if (message.startsWith(CERTS_UNAVAILABLE_PREFIX)) {
        this.logger.warn('Không tải được khóa công khai của Google để xác minh token');
        throw new ServiceUnavailableException(
          'Chưa kết nối được với Google. Vui lòng thử lại sau.',
        );
      }
      // Không ghi `message`: thư viện chép nguyên token và email vào nội dung lỗi
      throw new UnauthorizedException('Google ID Token không hợp lệ hoặc đã hết hạn');
    }
  }
}
