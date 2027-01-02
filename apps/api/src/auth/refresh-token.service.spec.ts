import { Logger, UnauthorizedException } from '@nestjs/common';
import { AccountStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  DEFAULT_REFRESH_TOKEN_TTL_DAYS,
  hashRefreshToken,
  RefreshTokenService,
  resolveRefreshTokenTtlDays,
} from './refresh-token.service';

describe('RefreshTokenService', () => {
  const prevTtlEnv = process.env.JWT_REFRESH_TTL_DAYS;
  const activeAccount = {
    id: 'acc-1',
    accountCode: 'ACC00001',
    phone: '0901000001',
    email: 'user@giapha.vn',
    status: AccountStatus.ACTIVE,
    sessionVersion: 2,
  };

  function createPrismaMock() {
    const tx = {
      refreshToken: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        create: jest.fn(),
        update: jest.fn().mockResolvedValue({}),
      },
      account: {
        update: jest.fn().mockResolvedValue({}),
      },
    };
    const prisma = {
      refreshToken: {
        create: jest.fn(),
        findUnique: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn().mockResolvedValue({}),
      },
      account: {
        update: jest.fn().mockResolvedValue({}),
      },
      $transaction: jest.fn(async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx)),
    };
    return { prisma, tx };
  }

  afterEach(() => {
    if (prevTtlEnv === undefined) delete process.env.JWT_REFRESH_TTL_DAYS;
    else process.env.JWT_REFRESH_TTL_DAYS = prevTtlEnv;
    jest.restoreAllMocks();
  });

  it('kẹp TTL refresh token theo JWT_REFRESH_TTL_DAYS trong khoảng [1, 90]', () => {
    expect(resolveRefreshTokenTtlDays(undefined)).toBe(DEFAULT_REFRESH_TOKEN_TTL_DAYS);
    expect(resolveRefreshTokenTtlDays('abc')).toBe(DEFAULT_REFRESH_TOKEN_TTL_DAYS);
    expect(resolveRefreshTokenTtlDays('0')).toBe(1);
    expect(resolveRefreshTokenTtlDays('-5')).toBe(1);
    expect(resolveRefreshTokenTtlDays('15')).toBe(15);
    expect(resolveRefreshTokenTtlDays('365')).toBe(90);
  });

  it('issue() chỉ lưu SHA-256 hash, không lưu raw token vào CSDL', async () => {
    const { prisma } = createPrismaMock();
    prisma.refreshToken.create.mockImplementation(async ({ data }) => ({
      id: 'rt-1',
      familyId: data.familyId,
      expiresAt: data.expiresAt,
    }));

    const service = new RefreshTokenService(prisma as unknown as PrismaService);
    const issued = await service.issue('acc-1', {
      ipAddress: '127.0.0.1',
      userAgent: 'JestAgent',
    });

    expect(issued.id).toBe('rt-1');
    expect(issued.rawToken.length).toBeGreaterThanOrEqual(40);
    expect(issued.familyId).toBeTruthy();

    const createArgs = prisma.refreshToken.create.mock.calls[0][0].data;
    expect(createArgs.tokenHash).toBe(hashRefreshToken(issued.rawToken));
    expect(createArgs.tokenHash).not.toBe(issued.rawToken);
    expect(createArgs.ipAddress).toBe('127.0.0.1');
    expect(createArgs.userAgent).toBe('JestAgent');
  });

  it('rotate() xoay vòng thành công sang token mới cùng familyId và gắn replacedById', async () => {
    const { prisma, tx } = createPrismaMock();
    const oldRaw = 'old-raw-refresh-token';
    prisma.refreshToken.findUnique.mockResolvedValue({
      id: 'rt-old',
      accountId: 'acc-1',
      familyId: 'fam-1',
      tokenHash: hashRefreshToken(oldRaw),
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: null,
      account: activeAccount,
    });
    tx.refreshToken.updateMany.mockResolvedValue({ count: 1 });
    tx.refreshToken.create.mockImplementation(async ({ data }) => ({
      id: 'rt-new',
      expiresAt: data.expiresAt,
    }));

    const service = new RefreshTokenService(prisma as unknown as PrismaService);
    const rotated = await service.rotate(oldRaw, { ipAddress: '10.0.0.2', userAgent: 'Browser' });

    expect(rotated.account).toEqual(activeAccount);
    expect(rotated.rawToken).not.toBe(oldRaw);
    expect(tx.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { id: 'rt-old', revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
    expect(tx.refreshToken.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          accountId: 'acc-1',
          familyId: 'fam-1',
          tokenHash: hashRefreshToken(rotated.rawToken),
          ipAddress: '10.0.0.2',
          userAgent: 'Browser',
        }),
      }),
    );
    expect(tx.refreshToken.update).toHaveBeenCalledWith({
      where: { id: 'rt-old' },
      data: { replacedById: 'rt-new' },
    });
  });

  it('rotate() từ chối token không tồn tại hoặc đã hết hạn', async () => {
    const { prisma } = createPrismaMock();
    const service = new RefreshTokenService(prisma as unknown as PrismaService);

    prisma.refreshToken.findUnique.mockResolvedValueOnce(null);
    await expect(service.rotate('missing-token')).rejects.toThrow(
      new UnauthorizedException('Phiên làm mới không hợp lệ hoặc đã hết hạn'),
    );

    prisma.refreshToken.findUnique.mockResolvedValueOnce({
      id: 'rt-exp',
      accountId: 'acc-1',
      familyId: 'fam-1',
      tokenHash: hashRefreshToken('expired-token'),
      expiresAt: new Date(Date.now() - 1000),
      revokedAt: null,
      account: activeAccount,
    });
    await expect(service.rotate('expired-token')).rejects.toThrow(
      new UnauthorizedException('Phiên làm mới không hợp lệ hoặc đã hết hạn'),
    );
  });

  it('rotate() phát hiện dùng lại token đã thu hồi: thu hồi cả family, tăng sessionVersion và không log token rõ', async () => {
    const { prisma, tx } = createPrismaMock();
    const reusedRaw = 'super-secret-reused-raw-token';
    const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    prisma.refreshToken.findUnique.mockResolvedValue({
      id: 'rt-reused',
      accountId: 'acc-1',
      familyId: 'fam-compromised',
      tokenHash: hashRefreshToken(reusedRaw),
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: new Date(Date.now() - 5000),
      account: activeAccount,
    });

    const service = new RefreshTokenService(prisma as unknown as PrismaService);
    await expect(service.rotate(reusedRaw)).rejects.toThrow(
      new UnauthorizedException('Phát hiện sử dụng lại phiên cũ, vui lòng đăng nhập lại'),
    );

    expect(tx.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { familyId: 'fam-compromised', revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
    expect(tx.account.update).toHaveBeenCalledWith({
      where: { id: 'acc-1' },
      data: { sessionVersion: { increment: 1 } },
    });
    expect(warnSpy).toHaveBeenCalled();
    expect(String(warnSpy.mock.calls[0][0])).toContain('acc-1');
    expect(String(warnSpy.mock.calls[0][0])).toContain('fam-compromised');
    expect(String(warnSpy.mock.calls[0][0])).not.toContain(reusedRaw);
  });

  it('rotate() xử lý tranh chấp đồng thời (count === 0): thu hồi family và tăng sessionVersion', async () => {
    const { prisma, tx } = createPrismaMock();
    const raceRaw = 'concurrent-race-token';
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    prisma.refreshToken.findUnique.mockResolvedValue({
      id: 'rt-race',
      accountId: 'acc-1',
      familyId: 'fam-race',
      tokenHash: hashRefreshToken(raceRaw),
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: null,
      account: activeAccount,
    });
    tx.refreshToken.updateMany
      .mockResolvedValueOnce({ count: 0 }) // claim token bị thua race
      .mockResolvedValueOnce({ count: 2 }); // revoke cả family ngoài transaction đầu

    const service = new RefreshTokenService(prisma as unknown as PrismaService);
    await expect(service.rotate(raceRaw)).rejects.toThrow(
      new UnauthorizedException('Phiên làm mới đã được sử dụng, vui lòng đăng nhập lại'),
    );

    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    expect(tx.refreshToken.create).not.toHaveBeenCalled();
    expect(tx.refreshToken.updateMany).toHaveBeenLastCalledWith({
      where: { familyId: 'fam-race', revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
    expect(tx.account.update).toHaveBeenCalledWith({
      where: { id: 'acc-1' },
      data: { sessionVersion: { increment: 1 } },
    });
  });

  it('rotate() từ chối tài khoản bị khóa', async () => {
    const { prisma } = createPrismaMock();
    prisma.refreshToken.findUnique.mockResolvedValue({
      id: 'rt-locked',
      accountId: 'acc-1',
      familyId: 'fam-1',
      tokenHash: hashRefreshToken('locked-token'),
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: null,
      account: { ...activeAccount, status: AccountStatus.LOCKED },
    });

    const service = new RefreshTokenService(prisma as unknown as PrismaService);
    await expect(service.rotate('locked-token')).rejects.toThrow(
      new UnauthorizedException('Tài khoản đã bị khóa hoặc không tồn tại'),
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('revokeByRawToken() và revokeAllForAccount() cập nhật đúng điều kiện', async () => {
    const { prisma } = createPrismaMock();
    const service = new RefreshTokenService(prisma as unknown as PrismaService);

    await service.revokeByRawToken('   ');
    expect(prisma.refreshToken.updateMany).not.toHaveBeenCalled();

    await service.revokeByRawToken('raw-to-revoke');
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { tokenHash: hashRefreshToken('raw-to-revoke'), revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });

    await service.revokeAllForAccount('acc-1');
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { accountId: 'acc-1', revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
  });
});
