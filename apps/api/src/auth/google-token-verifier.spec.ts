import { createSign, generateKeyPairSync } from 'node:crypto';
import { Logger, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OAuth2Client } from 'google-auth-library';
import { GoogleTokenVerifier } from './google-token-verifier.service';

const CLIENT_ID = 'giapha-test.apps.googleusercontent.com';
const KID = 'khoa-thu-nghiem';

const google = generateKeyPairSync('rsa', { modulusLength: 2048 });
const attacker = generateKeyPairSync('rsa', { modulusLength: 2048 });

function signToken(claims: Record<string, unknown> = {}, key = google.privateKey): string {
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const body = [
    encode({ alg: 'RS256', typ: 'JWT', kid: KID }),
    encode({
      iss: 'https://accounts.google.com',
      aud: CLIENT_ID,
      sub: '1122334455',
      email: 'ThanhVien@Example.Test',
      email_verified: true,
      iat: now - 10,
      exp: now + 600,
      ...claims,
    }),
  ].join('.');
  return `${body}.${createSign('RSA-SHA256').update(body).sign(key).toString('base64url')}`;
}

function verifier(clientId: string | undefined = CLIENT_ID): GoogleTokenVerifier {
  return new GoogleTokenVerifier({ get: () => clientId } as unknown as ConfigService);
}

describe('GoogleTokenVerifier: xác minh Google ID Token', () => {
  const previousEnv = process.env.NODE_ENV;
  let certs: jest.SpyInstance;

  beforeEach(() => {
    // Khóa công khai tự sinh thay cho khóa tải từ Google; phần kiểm chữ ký và claim vẫn là của thư viện
    certs = jest.spyOn(OAuth2Client.prototype, 'getFederatedSignonCertsAsync').mockResolvedValue({
      certs: { [KID]: google.publicKey.export({ type: 'spki', format: 'pem' }).toString() },
      format: 'PEM',
    } as never);
  });

  afterEach(() => {
    process.env.NODE_ENV = previousEnv;
    jest.restoreAllMocks();
  });

  it('chấp nhận token đúng ứng dụng, email đã xác minh', async () => {
    await expect(verifier().verify(signToken())).resolves.toEqual({
      sub: '1122334455',
      email: 'thanhvien@example.test',
    });
  });

  it.each([
    ['cấp cho ứng dụng khác', { aud: 'ung-dung-khac.apps.googleusercontent.com' }],
    ['không có aud', { aud: undefined }],
    ['nơi phát hành lạ', { iss: 'https://ke-gia-mao.example.test' }],
    ['đã hết hạn', { iat: 1_700_000_000, exp: 1_700_000_600 }],
    ['email chưa xác minh', { email_verified: false }],
    ['thiếu email_verified', { email_verified: undefined }],
    ['email_verified là chuỗi', { email_verified: 'true' }],
  ])('từ chối token %s', async (_name, claims) => {
    await expect(verifier().verify(signToken(claims))).rejects.toThrow(UnauthorizedException);
  });

  it('từ chối token ký bằng khóa khác và chuỗi không phải token', async () => {
    await expect(verifier().verify(signToken({}, attacker.privateKey))).rejects.toThrow(
      UnauthorizedException,
    );
    await expect(verifier().verify('khong-phai-token')).rejects.toThrow(UnauthorizedException);
  });

  it.each([undefined, '', '   '])(
    'thiếu GOOGLE_CLIENT_ID (%p) thì trả 503, không xác minh token mà bỏ qua aud',
    async (clientId) => {
      const target = new GoogleTokenVerifier({ get: () => clientId } as unknown as ConfigService);
      await expect(target.verify(signToken())).rejects.toThrow(ServiceUnavailableException);
      expect(certs).not.toHaveBeenCalled();
    },
  );

  it('không gọi được Google thì trả 503 và không ghi token ra log', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    certs.mockRejectedValue(new Error('Failed to retrieve verification certificates: timeout'));
    const token = signToken();
    await expect(verifier().verify(token)).rejects.toThrow(ServiceUnavailableException);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(token);
  });

  it('token giả lập chỉ dùng được khi NODE_ENV là development hoặc test', async () => {
    const mock = 'mock_google_id_token_sub-thu_NguoiThu@example.test';
    for (const env of ['development', 'test']) {
      process.env.NODE_ENV = env;
      await expect(verifier().verify(mock)).resolves.toEqual({
        sub: 'sub-thu',
        email: 'nguoithu@example.test',
      });
    }
    for (const env of ['production', 'staging', undefined]) {
      if (env === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = env;
      await expect(verifier().verify(mock)).rejects.toThrow(UnauthorizedException);
    }
  });
});
