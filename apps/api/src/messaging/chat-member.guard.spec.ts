import { ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { MemberStatus, RoleType } from '@prisma/client';
import { AuthUser } from '../auth/auth.guard';
import { PrismaService } from '../prisma/prisma.service';
import { ChatMemberGuard, resolveChatMember } from './chat-member.guard';

function makeUser(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    id: 'acc-1',
    profileId: 'prof-1',
    clanId: 'clan-1',
    profileLinks: [],
    roles: [],
    ...overrides,
  } as AuthUser;
}

describe('ChatMemberGuard & resolveChatMember', () => {
  const prisma = {
    memberProfile: { findFirst: jest.fn() },
  };

  beforeEach(() => jest.clearAllMocks());

  it('từ chối tài khoản kỹ thuật viên thuần không gắn hồ sơ dòng họ', async () => {
    const user = makeUser({
      profileId: null,
      clanId: null,
      roles: [{ type: RoleType.TECH_SUPPORT, clanId: 'clan-1', branchId: null }],
    });

    await expect(resolveChatMember(prisma as unknown as PrismaService, user)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('từ chối khi hồ sơ đã bị REMOVED khỏi cây gia phả', async () => {
    prisma.memberProfile.findFirst.mockResolvedValue(null);

    await expect(
      resolveChatMember(prisma as unknown as PrismaService, makeUser()),
    ).rejects.toThrow(ForbiddenException);
  });

  it('cho phép thành viên hợp lệ và tính đúng quyền CLAN_HEAD / BRANCH_HEAD', async () => {
    prisma.memberProfile.findFirst.mockResolvedValue({
      id: 'prof-1',
      clanId: 'clan-1',
      branchId: 'branch-1',
      fullName: 'Nguyễn Văn A',
      status: MemberStatus.ALIVE,
    });

    const req: { user?: AuthUser; chatMember?: unknown } = {
      user: makeUser({
        roles: [
          { type: RoleType.CLAN_HEAD, clanId: 'clan-1', branchId: null },
          { type: RoleType.BRANCH_HEAD, clanId: 'clan-1', branchId: 'branch-2' },
        ],
      }),
    };
    const ctx = {
      switchToHttp: () => ({ getRequest: () => req }),
    } as unknown as ExecutionContext;

    const guard = new ChatMemberGuard(prisma as unknown as PrismaService);
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(req.chatMember).toEqual({
      accountId: 'acc-1',
      clanId: 'clan-1',
      profileId: 'prof-1',
      branchId: 'branch-1',
      fullName: 'Nguyễn Văn A',
      isClanHead: true,
      headBranchIds: ['branch-2'],
    });
  });

  it('ném 401 khi request chưa có user', async () => {
    const ctx = {
      switchToHttp: () => ({ getRequest: () => ({}) }),
    } as unknown as ExecutionContext;
    const guard = new ChatMemberGuard(prisma as unknown as PrismaService);
    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });
});
