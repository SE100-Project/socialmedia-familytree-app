import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service';
import { JwtAuthGuard } from './auth.guard';
import { TokenRevocationService } from './token-revocation.service';

function makeContext(authorization?: string) {
  const req: { headers: Record<string, string | undefined>; user?: unknown } = {
    headers: authorization !== undefined ? { authorization } : {},
  };
  const ctx = {
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
  return { ctx, req };
}

describe('JwtAuthGuard', () => {
  let jwt: { verifyAsync: jest.Mock };
  let prisma: { account: { findUnique: jest.Mock } };
  let tokenRevocation: { isRevoked: jest.Mock };
  let guard: JwtAuthGuard;

  beforeEach(() => {
    jwt = { verifyAsync: jest.fn() };
    prisma = { account: { findUnique: jest.fn() } };
    tokenRevocation = { isRevoked: jest.fn().mockResolvedValue(false) };
    guard = new JwtAuthGuard(
      jwt as unknown as JwtService,
      prisma as unknown as PrismaService,
      tokenRevocation as unknown as TokenRevocationService,
    );
  });

  it('từ chối JWT hỏng chữ ký hoặc hết hạn trước khi truy vấn bảng thu hồi token', async () => {
    jwt.verifyAsync.mockRejectedValueOnce(new Error('invalid signature'));
    const { ctx } = makeContext('Bearer garbage.jwt.token');

    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
    expect(tokenRevocation.isRevoked).not.toHaveBeenCalled();
    expect(prisma.account.findUnique).not.toHaveBeenCalled();
  });

  it('từ chối token thiếu sub trước khi truy vấn bảng thu hồi token', async () => {
    jwt.verifyAsync.mockResolvedValueOnce({ purpose: 'register-verify' });
    const { ctx } = makeContext('Bearer register-token');

    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
    expect(tokenRevocation.isRevoked).not.toHaveBeenCalled();
    expect(prisma.account.findUnique).not.toHaveBeenCalled();
  });

  it('từ chối JWT hợp lệ nhưng đã bị thu hồi và không nạp tài khoản từ DB', async () => {
    jwt.verifyAsync.mockResolvedValueOnce({ sub: 'acc-1', sv: 1 });
    tokenRevocation.isRevoked.mockResolvedValueOnce(true);
    const { ctx } = makeContext('Bearer revoked-valid-token');

    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
    expect(tokenRevocation.isRevoked).toHaveBeenCalledWith('revoked-valid-token');
    expect(prisma.account.findUnique).not.toHaveBeenCalled();
  });

  it('gắn req.user khi JWT hợp lệ, chưa thu hồi và tài khoản đang ACTIVE', async () => {
    jwt.verifyAsync.mockResolvedValueOnce({ sub: 'acc-1', sv: 2 });
    prisma.account.findUnique.mockResolvedValueOnce({
      id: 'acc-1',
      accountCode: 'ACC001',
      displayName: 'Nguyễn A',
      phone: '0901000001',
      email: 'a@example.com',
      status: 'ACTIVE',
      gender: null,
      birthDate: null,
      sessionVersion: 2,
      profile: { id: 'prof-1', clanId: 'clan-1', fullName: 'Nguyễn Văn A' },
      accountProfileLinks: [{ clanId: 'clan-1', profileId: 'prof-1' }],
      roles: [],
    });
    const { ctx, req } = makeContext('Bearer valid-token');

    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(req.user).toMatchObject({
      id: 'acc-1',
      displayName: 'Nguyễn Văn A',
      profileId: 'prof-1',
      clanId: 'clan-1',
    });
  });
});
