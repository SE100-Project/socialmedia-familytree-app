import { Injectable } from '@nestjs/common';
import {
  AccountStatus,
  ConversationMemberRole,
  ConversationType,
  MemberStatus,
  Prisma,
  RoleType,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ChatMemberContext } from './chat-member.guard';

type DbClient = Prisma.TransactionClient | PrismaService;

export interface ChatSocketRoomSync {
  joinUserSocketsToConversation(accountId: string, conversationId: string): void;
  leaveUserSocketsFromConversation(accountId: string, conversationId: string): void;
  disconnectAccountSockets(accountId: string, code?: string, message?: string): void;
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

@Injectable()
export class ConversationSyncService {
  private gateway?: ChatSocketRoomSync;

  constructor(private readonly prisma: PrismaService) {}

  registerGateway(gateway: ChatSocketRoomSync): void {
    this.gateway = gateway;
  }

  async ensureClanRoom(clanId: string, tx?: Prisma.TransactionClient) {
    const db: DbClient = tx ?? this.prisma;
    const clan = await db.clan.findUnique({
      where: { id: clanId },
      select: { id: true, name: true },
    });
    if (!clan) return null;

    await db.conversation.createMany({
      data: [
        {
          clanId,
          type: ConversationType.CLAN,
          clanRoomKey: clanId,
          name: `Cả họ ${clan.name}`,
        },
      ],
      skipDuplicates: true,
    });
    return db.conversation.findUnique({ where: { clanRoomKey: clanId } });
  }

  async ensureBranchRoom(clanId: string, branchId: string, tx?: Prisma.TransactionClient) {
    const db: DbClient = tx ?? this.prisma;
    const branch = await db.branch.findFirst({
      where: { id: branchId, clanId },
      select: { id: true, name: true },
    });
    if (!branch) return null;

    await db.conversation.createMany({
      data: [
        {
          clanId,
          branchId,
          type: ConversationType.BRANCH,
          name: branch.name,
        },
      ],
      skipDuplicates: true,
    });
    return db.conversation.findUnique({ where: { branchId } });
  }

  async syncBranchRoomName(
    clanId: string,
    branchId: string,
    name: string,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const db: DbClient = tx ?? this.prisma;
    await db.conversation.updateMany({
      where: { clanId, branchId, type: ConversationType.BRANCH },
      data: { name },
    });
  }

  async syncAccountAutoRooms(
    accountId: string,
    clanId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const db: DbClient = tx ?? this.prisma;
    const profile = await db.memberProfile.findFirst({
      where: {
        clanId,
        OR: [
          { accountId },
          { accountProfileLink: { is: { accountId } } },
        ],
      },
      select: {
        id: true,
        branchId: true,
        status: true,
      },
    });

    const account = await db.account.findUnique({
      where: { id: accountId },
      select: {
        id: true,
        status: true,
        roles: {
          where: {
            clanId,
            OR: [{ validTo: null }, { validTo: { gt: new Date() } }],
          },
          select: { type: true, branchId: true },
        },
      },
    });

    if (!account || account.status !== AccountStatus.ACTIVE || !profile || profile.status === MemberStatus.REMOVED) {
      await this.removeAccountFromAutoRooms(accountId, clanId, tx);
      return;
    }

    const isClanHead = account.roles.some((r) => r.type === RoleType.CLAN_HEAD);
    const branchHeadIds = new Set(
      account.roles
        .filter((r): r is { type: RoleType; branchId: string } => r.type === RoleType.BRANCH_HEAD && Boolean(r.branchId))
        .map((r) => r.branchId),
    );

    const clanRoom = await this.ensureClanRoom(clanId, tx);
    if (clanRoom) {
      const role = isClanHead ? ConversationMemberRole.ADMIN : ConversationMemberRole.MEMBER;
      await this.upsertAutoMember(db, clanRoom.id, accountId, role);
      this.gateway?.joinUserSocketsToConversation(accountId, clanRoom.id);
    }

    const activeBranchRoomIds: string[] = [];
    if (profile.branchId) {
      const branchRoom = await this.ensureBranchRoom(clanId, profile.branchId, tx);
      if (branchRoom) {
        activeBranchRoomIds.push(branchRoom.id);
        const isBranchAdmin = isClanHead || branchHeadIds.has(profile.branchId);
        const role = isBranchAdmin ? ConversationMemberRole.ADMIN : ConversationMemberRole.MEMBER;
        await this.upsertAutoMember(db, branchRoom.id, accountId, role);
        this.gateway?.joinUserSocketsToConversation(accountId, branchRoom.id);
      }
    }

    // Rời các phòng chi cũ mà tài khoản không còn thuộc về
    const staleBranchWhere: Prisma.ConversationMemberWhereInput = {
      accountId,
      leftAt: null,
      conversation: {
        clanId,
        type: ConversationType.BRANCH,
        ...(activeBranchRoomIds.length > 0 ? { id: { notIn: activeBranchRoomIds } } : {}),
      },
    };
    const staleMemberships = await db.conversationMember.findMany({
      where: staleBranchWhere,
      select: { conversationId: true },
    });
    if (staleMemberships.length > 0) {
      await db.conversationMember.updateMany({
        where: staleBranchWhere,
        data: { leftAt: new Date() },
      });
      for (const m of staleMemberships) {
        this.gateway?.leaveUserSocketsFromConversation(accountId, m.conversationId);
      }
    }
  }

  async removeAccountFromAutoRooms(
    accountId: string,
    clanId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const db: DbClient = tx ?? this.prisma;
    const where: Prisma.ConversationMemberWhereInput = {
      accountId,
      leftAt: null,
      conversation: {
        clanId,
        type: { in: [ConversationType.CLAN, ConversationType.BRANCH] },
      },
    };
    const activeMemberships = await db.conversationMember.findMany({
      where,
      select: { conversationId: true },
    });
    await db.conversationMember.updateMany({
      where,
      data: { leftAt: new Date() },
    });
    for (const m of activeMemberships) {
      this.gateway?.leaveUserSocketsFromConversation(accountId, m.conversationId);
    }
    this.gateway?.disconnectAccountSockets(
      accountId,
      'ACCOUNT_REMOVED',
      'Tài khoản hoặc hồ sơ không còn hoạt động trong dòng họ',
    );
  }

  private async upsertAutoMember(
    db: DbClient,
    conversationId: string,
    accountId: string,
    role: ConversationMemberRole,
  ): Promise<void> {
    try {
      await db.conversationMember.upsert({
        where: {
          conversationId_accountId: { conversationId, accountId },
        },
        update: { leftAt: null, role },
        create: { conversationId, accountId, role },
      });
    } catch (err) {
      if (isUniqueViolation(err)) {
        await db.conversationMember.update({
          where: {
            conversationId_accountId: { conversationId, accountId },
          },
          data: { leftAt: null, role },
        });
        return;
      }
      throw err;
    }
  }

  /**
   * Đảm bảo các dòng họ/chi đã seed trước khi triển khai tính năng vẫn có sẵn phòng CLAN/BRANCH.
   */
  async ensureAllClanRoomsForMember(ctx: ChatMemberContext): Promise<void> {
    await this.syncAccountAutoRooms(ctx.accountId, ctx.clanId);
  }
}
