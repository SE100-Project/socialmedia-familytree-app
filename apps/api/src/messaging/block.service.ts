import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AccountStatus, MemberStatus } from '@prisma/client';
import { MediaService } from '../media/media.service';
import { PrismaService } from '../prisma/prisma.service';
import { ChatMemberContext } from './chat-member.guard';

export interface BlockStatus {
  isBlocked: boolean;
  blockedByMe: boolean;
  blockedByOther: boolean;
}

export interface BlockedUserView {
  accountId: string;
  fullName: string;
  avatarUrl: string | null;
  branchName: string | null;
  blockedAt: Date;
}

@Injectable()
export class BlockService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly media: MediaService,
  ) {}

  async getBlockStatus(
    clanId: string,
    viewerId: string,
    otherId: string,
  ): Promise<BlockStatus> {
    if (viewerId === otherId) {
      return { isBlocked: false, blockedByMe: false, blockedByOther: false };
    }
    const rows = await this.prisma.userBlock.findMany({
      where: {
        clanId,
        OR: [
          { blockerId: viewerId, blockedId: otherId },
          { blockerId: otherId, blockedId: viewerId },
        ],
      },
      select: { blockerId: true, blockedId: true },
    });
    const blockedByMe = rows.some((r) => r.blockerId === viewerId && r.blockedId === otherId);
    const blockedByOther = rows.some((r) => r.blockerId === otherId && r.blockedId === viewerId);
    return {
      isBlocked: blockedByMe || blockedByOther,
      blockedByMe,
      blockedByOther,
    };
  }

  async listBlocks(ctx: ChatMemberContext): Promise<{ items: BlockedUserView[] }> {
    const blocks = await this.prisma.userBlock.findMany({
      where: { clanId: ctx.clanId, blockerId: ctx.accountId },
      orderBy: { createdAt: 'desc' },
      include: {
        blocked: {
          select: {
            id: true,
            displayName: true,
            avatarMedia: { select: { storageKey: true, thumbnailKey: true, status: true } },
            profile: {
              select: {
                fullName: true,
                clanId: true,
                branch: { select: { name: true } },
                portraitMedia: { select: { storageKey: true, thumbnailKey: true, status: true } },
              },
            },
          },
        },
      },
    });

    const items = await Promise.all(
      blocks.map(async (b) => {
        const avatarAsset = b.blocked.avatarMedia ?? b.blocked.profile?.portraitMedia ?? null;
        const avatarUrl = await this.media.resolvePreferredSignedUrl(avatarAsset, 'thumb');
        const profile = b.blocked.profile?.clanId === ctx.clanId ? b.blocked.profile : null;
        return {
          accountId: b.blockedId,
          fullName: profile?.fullName ?? b.blocked.displayName ?? 'Thành viên',
          avatarUrl,
          branchName: profile?.branch?.name ?? null,
          blockedAt: b.createdAt,
        };
      }),
    );

    return { items };
  }

  async blockUser(ctx: ChatMemberContext, targetAccountId: string): Promise<{ blocked: true }> {
    if (targetAccountId === ctx.accountId) {
      throw new BadRequestException('Bạn không thể tự chặn chính mình');
    }
    const target = await this.prisma.memberProfile.findFirst({
      where: {
        clanId: ctx.clanId,
        status: { not: MemberStatus.REMOVED },
        OR: [
          { accountId: targetAccountId },
          { accountProfileLink: { is: { accountId: targetAccountId } } },
        ],
        account: { is: { status: AccountStatus.ACTIVE } },
      },
      select: { id: true },
    });
    if (!target) {
      throw new NotFoundException('Không tìm thấy thành viên hợp lệ trong dòng họ');
    }
    await this.prisma.userBlock.upsert({
      where: {
        blockerId_blockedId: {
          blockerId: ctx.accountId,
          blockedId: targetAccountId,
        },
      },
      update: {},
      create: {
        clanId: ctx.clanId,
        blockerId: ctx.accountId,
        blockedId: targetAccountId,
      },
    });
    return { blocked: true };
  }

  async unblockUser(
    ctx: ChatMemberContext,
    targetAccountId: string,
  ): Promise<{ blocked: false }> {
    await this.prisma.userBlock.deleteMany({
      where: {
        clanId: ctx.clanId,
        blockerId: ctx.accountId,
        blockedId: targetAccountId,
      },
    });
    return { blocked: false };
  }
}
