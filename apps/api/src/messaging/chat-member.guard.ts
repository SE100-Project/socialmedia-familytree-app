import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { MemberStatus, RoleType } from '@prisma/client';
import { AuthUser } from '../auth/auth.guard';
import { PrismaService } from '../prisma/prisma.service';
import { CHAT_ERROR_CODES, throwChatForbidden } from './messaging.errors';

export interface ChatMemberContext {
  accountId: string;
  clanId: string;
  profileId: string;
  branchId: string | null;
  fullName: string;
  isClanHead: boolean;
  headBranchIds: string[];
}

export async function resolveChatMember(
  prisma: PrismaService,
  user: AuthUser,
): Promise<ChatMemberContext> {
  const candidateClanId = user.clanId ?? user.profileLinks[0]?.clanId ?? null;
  const candidateProfileId = user.profileId ?? user.profileLinks[0]?.profileId ?? null;

  if (!candidateProfileId) {
    throwChatForbidden(
      CHAT_ERROR_CODES.CHAT_FORBIDDEN_ROLE,
      'Tài khoản chưa liên kết với hồ sơ thành viên trong dòng họ để sử dụng nhắn tin',
    );
  }

  const profile = await prisma.memberProfile.findFirst({
    where: {
      ...(candidateProfileId ? { id: candidateProfileId } : {}),
      ...(candidateClanId ? { clanId: candidateClanId } : {}),
      status: { not: MemberStatus.REMOVED },
      OR: [
        { accountId: user.id },
        { accountProfileLink: { is: { accountId: user.id } } },
      ],
    },
    select: {
      id: true,
      clanId: true,
      branchId: true,
      fullName: true,
      status: true,
    },
  });

  if (!profile) {
    // Chặn kỹ thuật viên thuần và tài khoản có hồ sơ đã bị gỡ khỏi cây phả hệ
    throwChatForbidden(
      CHAT_ERROR_CODES.CHAT_FORBIDDEN_ROLE,
      'Tài khoản kỹ thuật viên hoặc hồ sơ đã bị gỡ không thể sử dụng tính năng nhắn tin dòng họ',
    );
  }

  const clanRoles = user.roles.filter((r) => r.clanId === profile.clanId);
  const isClanHead = clanRoles.some((r) => r.type === RoleType.CLAN_HEAD);
  const headBranchIds = clanRoles
    .filter((r): r is { type: RoleType; clanId: string; branchId: string } =>
      r.type === RoleType.BRANCH_HEAD && Boolean(r.branchId),
    )
    .map((r) => r.branchId);

  return {
    accountId: user.id,
    clanId: profile.clanId,
    profileId: profile.id,
    branchId: profile.branchId,
    fullName: profile.fullName,
    isClanHead,
    headBranchIds,
  };
}

@Injectable()
export class ChatMemberGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<{ user?: AuthUser; chatMember?: ChatMemberContext }>();
    if (!req.user) {
      throw new UnauthorizedException();
    }
    req.chatMember = await resolveChatMember(this.prisma, req.user);
    return true;
  }
}

export const CurrentChatMember = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): ChatMemberContext => {
    const req = ctx.switchToHttp().getRequest<{ chatMember?: ChatMemberContext }>();
    if (!req.chatMember) {
      throw new UnauthorizedException();
    }
    return req.chatMember;
  },
);
