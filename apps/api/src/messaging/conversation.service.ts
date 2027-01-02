import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  AccountStatus,
  ConversationMemberRole,
  ConversationType,
  MediaKind,
  MediaStatus,
  MemberStatus,
  Prisma,
} from '@prisma/client';
import { ANONYMOUS_MEMBER_NAME } from '../common/member-names';
import { assertNotVoucher, lockMediaForAttach } from '../media/media-lock';
import { MediaService } from '../media/media.service';
import { PrismaService } from '../prisma/prisma.service';
import { BlockService, BlockStatus } from './block.service';
import { ChatMemberContext } from './chat-member.guard';
import { ConversationSyncService } from './conversation-sync.service';
import { PresenceService } from './presence.service';
import {
  AddConversationMembersDto,
  CreateGroupConversationDto,
  ListConversationsQueryDto,
  MarkConversationReadDto,
  MuteConversationDto,
  OpenDirectConversationDto,
  SearchChatMembersQueryDto,
  UpdateConversationDto,
  UpdateConversationMemberRoleDto,
} from './dto';
import {
  buildDirectKey,
  decodeCursor,
  DEFAULT_CONVERSATION_LIMIT,
  DEFAULT_SEARCH_LIMIT,
  encodeCursor,
  MODERATED_MESSAGE_PLACEHOLDER,
  RECALLED_MESSAGE_PLACEHOLDER,
} from './messaging.constants';
import { CHAT_ERROR_CODES, throwChatBadRequest, throwChatForbidden } from './messaging.errors';

export interface ChatMemberView {
  accountId: string;
  fullName: string;
  avatarUrl: string | null;
  generation: number | null;
  branchName: string | null;
  role?: ConversationMemberRole;
  lastReadAt?: Date | null;
  lastReadMsgId?: string | null;
  isOnline?: boolean;
}

export interface ConversationLastMessagePreview {
  id: string;
  type: string;
  senderId: string | null;
  content: string | null;
  hasAttachments: boolean;
  recalledAt: Date | null;
  deletedByModAt: Date | null;
  createdAt: Date;
}

export interface ConversationSummary {
  id: string;
  clanId: string;
  type: ConversationType;
  name: string | null;
  avatarUrl: string | null;
  branchId: string | null;
  onlyAdminsCanPost: boolean;
  myRole: ConversationMemberRole;
  mutedUntil: Date | null;
  lastReadAt: Date | null;
  lastReadMsgId: string | null;
  unreadCount: number;
  memberCount: number;
  peer: ChatMemberView | null;
  lastMessage: ConversationLastMessagePreview | null;
  lastMessageAt: Date | null;
  createdAt: Date;
}

export interface ConversationDetail extends ConversationSummary {
  members: ChatMemberView[];
  blockStatus: BlockStatus | null;
}

const ACCOUNT_PROFILE_SELECT = {
  id: true,
  displayName: true,
  avatarMedia: { select: { storageKey: true, thumbnailKey: true, status: true } },
  profile: {
    select: {
      id: true,
      clanId: true,
      fullName: true,
      generation: true,
      status: true,
      branch: { select: { id: true, name: true } },
      portraitMedia: { select: { storageKey: true, thumbnailKey: true, status: true } },
    },
  },
} as const;

type AccountWithProfile = Prisma.AccountGetPayload<{ select: typeof ACCOUNT_PROFILE_SELECT }>;

@Injectable()
export class ConversationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly media: MediaService,
    private readonly sync: ConversationSyncService,
    private readonly blocks: BlockService,
    @Optional() private readonly presence?: PresenceService,
  ) {}

  async listConversations(
    ctx: ChatMemberContext,
    query: ListConversationsQueryDto = {},
  ): Promise<{
    items: ConversationSummary[];
    nextCursor: string | null;
    totalUnreadCount: number;
  }> {
    await this.sync.ensureAllClanRoomsForMember(ctx);

    const limit = query.limit ?? DEFAULT_CONVERSATION_LIMIT;
    const decoded = decodeCursor(query.cursor);

    const whereConversation: Prisma.ConversationWhereInput = {
      clanId: ctx.clanId,
      archivedAt: null,
      ...(query.type ? { type: query.type } : {}),
      members: {
        some: { accountId: ctx.accountId, leftAt: null },
      },
      ...(decoded
        ? decoded.createdAt.getTime() === 0
          ? { lastMessageAt: null, id: { lt: decoded.id } }
          : {
              OR: [
                { lastMessageAt: { lt: decoded.createdAt } },
                { lastMessageAt: decoded.createdAt, id: { lt: decoded.id } },
                { lastMessageAt: null },
              ],
            }
        : {}),
    };

    const rows = await this.prisma.conversation.findMany({
      where: whereConversation,
      orderBy: [{ lastMessageAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
      take: limit + 1,
      include: {
        avatarMedia: { select: { storageKey: true, thumbnailKey: true, status: true } },
        members: {
          where: { accountId: ctx.accountId, leftAt: null },
          take: 1,
          select: {
            accountId: true,
            role: true,
            mutedUntil: true,
            lastReadAt: true,
            lastReadMsgId: true,
          },
        },
        _count: {
          select: {
            members: { where: { leftAt: null } },
          },
        },
        messages: {
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 1,
          select: {
            id: true,
            type: true,
            senderId: true,
            content: true,
            recalledAt: true,
            deletedByModAt: true,
            createdAt: true,
            _count: { select: { attachments: true } },
          },
        },
      },
    });

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore
      ? encodeCursor(page[page.length - 1]!.lastMessageAt, page[page.length - 1]!.id)
      : null;

    const directConvIds = page
      .filter((conv) => conv.type === ConversationType.DIRECT)
      .map((conv) => conv.id);

    const [unreadCounts, directPeers] = await Promise.all([
      this.computeAllUnreadCounts(ctx.accountId, ctx.clanId),
      directConvIds.length > 0
        ? this.prisma.conversationMember.findMany({
            where: {
              conversationId: { in: directConvIds },
              accountId: { not: ctx.accountId },
              leftAt: null,
            },
            include: {
              account: { select: ACCOUNT_PROFILE_SELECT },
            },
          })
        : Promise.resolve([]),
    ]);

    const peerByConvId = new Map<string, AccountWithProfile>();
    for (const member of directPeers) {
      peerByConvId.set(member.conversationId, member.account);
    }

    const items = await Promise.all(
      page.map(async (conv) => {
        const myMembership = conv.members[0]!;
        const peerAccount =
          conv.type === ConversationType.DIRECT ? (peerByConvId.get(conv.id) ?? null) : null;
        const peer = peerAccount ? await this.toMemberView(ctx.clanId, peerAccount) : null;
        const avatarUrl = conv.avatarMedia
          ? await this.media.resolvePreferredSignedUrl(conv.avatarMedia, 'thumb')
          : peer?.avatarUrl ?? null;
        const latest = conv.messages[0] ?? null;

        return {
          id: conv.id,
          clanId: conv.clanId,
          type: conv.type,
          name: conv.type === ConversationType.DIRECT ? peer?.fullName ?? 'Thành viên' : conv.name,
          avatarUrl,
          branchId: conv.branchId,
          onlyAdminsCanPost: conv.onlyAdminsCanPost,
          myRole: this.resolveEffectiveRole(ctx, conv, myMembership.role),
          mutedUntil: myMembership.mutedUntil,
          lastReadAt: myMembership.lastReadAt,
          lastReadMsgId: myMembership.lastReadMsgId,
          unreadCount: unreadCounts.get(conv.id) ?? 0,
          memberCount: conv._count.members,
          peer,
          lastMessage: latest ? this.toLastMessagePreview(latest) : null,
          lastMessageAt: conv.lastMessageAt,
          createdAt: conv.createdAt,
        };
      }),
    );

    let totalUnreadCount = 0;
    for (const c of unreadCounts.values()) {
      if (c > 0) totalUnreadCount += c;
    }

    return {
      items,
      nextCursor,
      totalUnreadCount,
    };
  }

  async getUnreadCount(
    ctx: ChatMemberContext,
  ): Promise<{ unreadConversations: number; unreadMessages: number }> {
    const counts = await this.computeAllUnreadCounts(ctx.accountId, ctx.clanId);

    let unreadConversations = 0;
    let unreadMessages = 0;
    for (const c of counts.values()) {
      if (c > 0) {
        unreadConversations += 1;
        unreadMessages += c;
      }
    }

    return { unreadConversations, unreadMessages };
  }

  async openOrCreateDirect(
    ctx: ChatMemberContext,
    dto: OpenDirectConversationDto,
  ): Promise<ConversationDetail> {
    let targetAccountId = dto.targetAccountId;
    if (!targetAccountId && dto.targetProfileId) {
      const targetProfile = await this.prisma.memberProfile.findFirst({
        where: {
          id: dto.targetProfileId,
          clanId: ctx.clanId,
          status: { not: MemberStatus.REMOVED },
          accountId: { not: null },
          account: { is: { status: AccountStatus.ACTIVE } },
        },
        select: { accountId: true },
      });
      if (!targetProfile?.accountId) {
        throw new BadRequestException('Thành viên này chưa có tài khoản hoạt động để nhắn tin');
      }
      targetAccountId = targetProfile.accountId;
    }

    if (!targetAccountId) {
      throw new BadRequestException('Vui lòng cung cấp thành viên cần nhắn tin');
    }

    if (targetAccountId === ctx.accountId) {
      throw new BadRequestException('Bạn không thể tạo hội thoại 1–1 với chính mình');
    }

    await this.assertActiveClanAccountIds(ctx.clanId, [targetAccountId]);
    const directKey = buildDirectKey(ctx.clanId, ctx.accountId, targetAccountId);

    let conversation;
    try {
      conversation = await this.prisma.$transaction(async (tx) => {
        const existing = await tx.conversation.findUnique({ where: { directKey } });
        if (existing) {
          await tx.conversationMember.upsert({
            where: {
              conversationId_accountId: {
                conversationId: existing.id,
                accountId: ctx.accountId,
              },
            },
            update: { leftAt: null },
            create: {
              conversationId: existing.id,
              accountId: ctx.accountId,
              role: ConversationMemberRole.MEMBER,
            },
          });
          await tx.conversationMember.upsert({
            where: {
              conversationId_accountId: {
                conversationId: existing.id,
                accountId: targetAccountId,
              },
            },
            update: { leftAt: null },
            create: {
              conversationId: existing.id,
              accountId: targetAccountId,
              role: ConversationMemberRole.MEMBER,
            },
          });
          return existing;
        }

        return tx.conversation.create({
          data: {
            clanId: ctx.clanId,
            type: ConversationType.DIRECT,
            directKey,
            createdById: ctx.accountId,
            members: {
              create: [
                { accountId: ctx.accountId, role: ConversationMemberRole.MEMBER },
                { accountId: targetAccountId, role: ConversationMemberRole.MEMBER },
              ],
            },
          },
        });
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const existing = await this.prisma.conversation.findUnique({ where: { directKey } });
        if (existing) {
          await this.prisma.conversationMember.upsert({
            where: {
              conversationId_accountId: {
                conversationId: existing.id,
                accountId: ctx.accountId,
              },
            },
            update: { leftAt: null },
            create: {
              conversationId: existing.id,
              accountId: ctx.accountId,
              role: ConversationMemberRole.MEMBER,
            },
          });
          await this.prisma.conversationMember.upsert({
            where: {
              conversationId_accountId: {
                conversationId: existing.id,
                accountId: targetAccountId,
              },
            },
            update: { leftAt: null },
            create: {
              conversationId: existing.id,
              accountId: targetAccountId,
              role: ConversationMemberRole.MEMBER,
            },
          });
          conversation = existing;
        } else {
          throw err;
        }
      } else {
        throw err;
      }
    }

    return this.getConversationDetail(ctx, conversation.id);
  }

  async createGroup(
    ctx: ChatMemberContext,
    dto: CreateGroupConversationDto,
  ): Promise<ConversationDetail> {
    const memberIds = Array.from(
      new Set(dto.memberAccountIds.filter((id) => id !== ctx.accountId)),
    );
    if (memberIds.length === 0) {
      throw new BadRequestException('Nhóm cần có ít nhất 1 thành viên khác ngoài bạn');
    }

    await this.assertActiveClanAccountIds(ctx.clanId, memberIds);

    const created = await this.prisma.conversation.create({
      data: {
        clanId: ctx.clanId,
        type: ConversationType.GROUP,
        name: dto.name.trim(),
        createdById: ctx.accountId,
        members: {
          create: [
            { accountId: ctx.accountId, role: ConversationMemberRole.OWNER },
            ...memberIds.map((accountId) => ({
              accountId,
              role: ConversationMemberRole.MEMBER,
            })),
          ],
        },
      },
    });

    return this.getConversationDetail(ctx, created.id);
  }

  async getConversationDetail(
    ctx: ChatMemberContext,
    conversationId: string,
  ): Promise<ConversationDetail> {
    const conv = await this.prisma.conversation.findFirst({
      where: {
        id: conversationId,
        clanId: ctx.clanId,
        archivedAt: null,
      },
      include: {
        avatarMedia: { select: { storageKey: true, thumbnailKey: true, status: true } },
        members: {
          where: { leftAt: null },
          orderBy: { joinedAt: 'asc' },
          include: {
            account: { select: ACCOUNT_PROFILE_SELECT },
          },
        },
        messages: {
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 1,
          select: {
            id: true,
            type: true,
            senderId: true,
            content: true,
            recalledAt: true,
            deletedByModAt: true,
            createdAt: true,
            _count: { select: { attachments: true } },
          },
        },
      },
    });

    if (!conv) {
      throw new NotFoundException('Không tìm thấy cuộc hội thoại');
    }

    const myMembership = conv.members.find((m) => m.accountId === ctx.accountId);
    if (!myMembership) {
      throwChatForbidden(
        CHAT_ERROR_CODES.CHAT_NOT_MEMBER,
        'Bạn không thuộc cuộc hội thoại này',
      );
    }

    const members = await Promise.all(
      conv.members.map(async (m) => ({
        ...(await this.toMemberView(ctx.clanId, m.account)),
        role: this.resolveEffectiveRole(ctx, conv, m.role, m.accountId),
        lastReadAt: m.lastReadAt,
        lastReadMsgId: m.lastReadMsgId,
      })),
    );

    const peer =
      conv.type === ConversationType.DIRECT
        ? members.find((m) => m.accountId !== ctx.accountId) ?? null
        : null;

    const blockStatus =
      conv.type === ConversationType.DIRECT && peer
        ? await this.blocks.getBlockStatus(ctx.clanId, ctx.accountId, peer.accountId)
        : null;

    const avatarUrl = conv.avatarMedia
      ? await this.media.resolvePreferredSignedUrl(conv.avatarMedia, 'thumb')
      : peer?.avatarUrl ?? null;

    const unreadCounts = await this.computeUnreadCounts(ctx.accountId, ctx.clanId, [
      { id: conv.id, lastReadAt: myMembership.lastReadAt },
    ]);

    const latest = conv.messages[0] ?? null;

    return {
      id: conv.id,
      clanId: conv.clanId,
      type: conv.type,
      name: conv.type === ConversationType.DIRECT ? peer?.fullName ?? 'Thành viên' : conv.name,
      avatarUrl,
      branchId: conv.branchId,
      onlyAdminsCanPost: conv.onlyAdminsCanPost,
      myRole: this.resolveEffectiveRole(ctx, conv, myMembership.role),
      mutedUntil: myMembership.mutedUntil,
      lastReadAt: myMembership.lastReadAt,
      lastReadMsgId: myMembership.lastReadMsgId,
      unreadCount: unreadCounts.get(conv.id) ?? 0,
      memberCount: members.length,
      peer,
      lastMessage: latest ? this.toLastMessagePreview(latest) : null,
      lastMessageAt: conv.lastMessageAt,
      createdAt: conv.createdAt,
      members,
      blockStatus,
    };
  }

  async updateConversation(
    ctx: ChatMemberContext,
    conversationId: string,
    dto: UpdateConversationDto,
  ): Promise<ConversationDetail> {
    const { conv, role } = await this.requireActiveMembership(ctx, conversationId);

    if (conv.type === ConversationType.DIRECT) {
      throw new BadRequestException('Không thể chỉnh sửa cài đặt của hội thoại 1–1');
    }

    if (role !== ConversationMemberRole.OWNER && role !== ConversationMemberRole.ADMIN) {
      throwChatForbidden(
        CHAT_ERROR_CODES.CHAT_FORBIDDEN_ROLE,
        'Chỉ quản trị viên mới có quyền cập nhật hội thoại',
      );
    }

    if (
      (conv.type === ConversationType.CLAN || conv.type === ConversationType.BRANCH) &&
      (dto.name !== undefined || dto.avatarMediaId !== undefined)
    ) {
      throw new BadRequestException(
        'Phòng chung của họ/chi chỉ cho phép thay đổi chế độ chỉ quản trị viên nhắn',
      );
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        if (dto.avatarMediaId) {
          const locked = await lockMediaForAttach(tx, dto.avatarMediaId);
          assertNotVoucher(locked);
          if (
            !locked ||
            locked.status !== MediaStatus.READY ||
            locked.clanId !== ctx.clanId ||
            locked.uploaderId !== ctx.accountId ||
            locked.kind !== MediaKind.IMAGE
          ) {
            throwChatBadRequest(
              CHAT_ERROR_CODES.CHAT_MEDIA_INVALID,
              'Ảnh đại diện nhóm không hợp lệ, chưa sẵn sàng hoặc không thuộc quyền sở hữu của bạn',
            );
          }
        }

        await tx.conversation.update({
          where: { id: conversationId },
          data: {
            ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
            ...(dto.avatarMediaId !== undefined ? { avatarMediaId: dto.avatarMediaId } : {}),
            ...(dto.onlyAdminsCanPost !== undefined
              ? { onlyAdminsCanPost: dto.onlyAdminsCanPost }
              : {}),
          },
        });
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException('Ảnh này đang được dùng làm ảnh đại diện cho một nhóm khác');
      }
      throw err;
    }

    return this.getConversationDetail(ctx, conversationId);
  }

  async addMembers(
    ctx: ChatMemberContext,
    conversationId: string,
    dto: AddConversationMembersDto,
  ): Promise<ConversationDetail> {
    const { conv, role } = await this.requireActiveMembership(ctx, conversationId);
    if (conv.type !== ConversationType.GROUP) {
      throw new BadRequestException('Chỉ có thể thêm thành viên vào nhóm tự tạo');
    }
    if (role !== ConversationMemberRole.OWNER && role !== ConversationMemberRole.ADMIN) {
      throwChatForbidden(
        CHAT_ERROR_CODES.CHAT_FORBIDDEN_ROLE,
        'Chỉ quản trị viên mới có quyền thêm thành viên',
      );
    }

    await this.assertActiveClanAccountIds(ctx.clanId, dto.accountIds);

    await this.prisma.$transaction(async (tx) => {
      for (const accountId of dto.accountIds) {
        const existing = await tx.conversationMember.findUnique({
          where: {
            conversationId_accountId: { conversationId, accountId },
          },
        });
        if (existing) {
          if (existing.leftAt !== null) {
            await tx.conversationMember.update({
              where: {
                conversationId_accountId: { conversationId, accountId },
              },
              data: { leftAt: null, role: ConversationMemberRole.MEMBER },
            });
          }
        } else {
          await tx.conversationMember.create({
            data: {
              conversationId,
              accountId,
              role: ConversationMemberRole.MEMBER,
            },
          });
        }
      }
    });

    return this.getConversationDetail(ctx, conversationId);
  }

  async updateMemberRole(
    ctx: ChatMemberContext,
    conversationId: string,
    targetAccountId: string,
    dto: UpdateConversationMemberRoleDto,
  ): Promise<{ ok: true }> {
    const { conv, role } = await this.requireActiveMembership(ctx, conversationId);
    if (conv.type !== ConversationType.GROUP) {
      throw new BadRequestException('Chỉ có thể đổi vai trò thành viên trong nhóm tự tạo');
    }
    if (role !== ConversationMemberRole.OWNER) {
      throwChatForbidden(
        CHAT_ERROR_CODES.CHAT_FORBIDDEN_ROLE,
        'Chỉ Trưởng nhóm mới có quyền đổi vai trò thành viên',
      );
    }
    if (targetAccountId === ctx.accountId) {
      throw new BadRequestException('Không thể tự thay đổi vai trò của chính mình');
    }

    await this.prisma.$transaction(async (tx) => {
      const target = await tx.conversationMember.findUnique({
        where: {
          conversationId_accountId: {
            conversationId,
            accountId: targetAccountId,
          },
        },
      });
      if (!target || target.leftAt !== null) {
        throw new NotFoundException('Thành viên không còn trong nhóm');
      }

      if (dto.role === ConversationMemberRole.OWNER) {
        await tx.conversationMember.update({
          where: {
            conversationId_accountId: { conversationId, accountId: ctx.accountId },
          },
          data: { role: ConversationMemberRole.ADMIN },
        });
      }

      await tx.conversationMember.update({
        where: {
          conversationId_accountId: { conversationId, accountId: targetAccountId },
        },
        data: { role: dto.role },
      });
    });

    return { ok: true };
  }

  async removeOrLeaveMember(
    ctx: ChatMemberContext,
    conversationId: string,
    targetAccountId: string,
  ): Promise<{ ok: true }> {
    const { conv, role } = await this.requireActiveMembership(ctx, conversationId);
    if (conv.type !== ConversationType.GROUP) {
      throw new BadRequestException('Không thể rời hoặc mời ra khỏi hội thoại này');
    }

    const isSelf = targetAccountId === ctx.accountId;
    if (!isSelf && role !== ConversationMemberRole.OWNER && role !== ConversationMemberRole.ADMIN) {
      throwChatForbidden(
        CHAT_ERROR_CODES.CHAT_FORBIDDEN_ROLE,
        'Chỉ quản trị viên mới có quyền mời thành viên ra khỏi nhóm',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      const target = await tx.conversationMember.findUnique({
        where: {
          conversationId_accountId: { conversationId, accountId: targetAccountId },
        },
      });
      if (!target || target.leftAt !== null) {
        throw new NotFoundException('Thành viên không ở trong nhóm');
      }
      if (!isSelf && target.role === ConversationMemberRole.OWNER) {
        throwChatForbidden(
          CHAT_ERROR_CODES.CHAT_FORBIDDEN_ROLE,
          'Không thể mời Trưởng nhóm ra khỏi nhóm',
        );
      }

      await tx.conversationMember.update({
        where: {
          conversationId_accountId: { conversationId, accountId: targetAccountId },
        },
        data: { leftAt: new Date() },
      });

      if (isSelf && target.role === ConversationMemberRole.OWNER) {
        const successor = await tx.conversationMember.findFirst({
          where: {
            conversationId,
            leftAt: null,
            accountId: { not: ctx.accountId },
          },
          orderBy: [{ role: 'asc' }, { joinedAt: 'asc' }],
        });
        if (successor) {
          await tx.conversationMember.update({
            where: { id: successor.id },
            data: { role: ConversationMemberRole.OWNER },
          });
        } else {
          await tx.conversation.update({
            where: { id: conversationId },
            data: { archivedAt: new Date() },
          });
        }
      }
    });

    return { ok: true };
  }

  async archiveGroup(ctx: ChatMemberContext, conversationId: string): Promise<{ ok: true }> {
    const { conv, role } = await this.requireActiveMembership(ctx, conversationId);
    if (conv.type !== ConversationType.GROUP) {
      throw new BadRequestException('Chỉ có thể giải tán nhóm tự tạo');
    }
    if (role !== ConversationMemberRole.OWNER) {
      throwChatForbidden(
        CHAT_ERROR_CODES.CHAT_FORBIDDEN_ROLE,
        'Chỉ Trưởng nhóm mới có quyền giải tán nhóm',
      );
    }

    await this.prisma.conversation.update({
      where: { id: conversationId },
      data: { archivedAt: new Date() },
    });
    return { ok: true };
  }

  async markRead(
    ctx: ChatMemberContext,
    conversationId: string,
    dto: MarkConversationReadDto = {},
  ): Promise<{ lastReadAt: Date; lastReadMsgId: string | null; unreadCount: number; totalUnreadCount: number }> {
    const { membership } = await this.requireActiveMembership(ctx, conversationId);

    let targetLastReadAt = new Date();
    let targetLastReadMsgId: string | null = null;

    if (dto.lastReadMessageId) {
      const msg = await this.prisma.message.findFirst({
        where: { id: dto.lastReadMessageId, conversationId },
        select: { id: true, createdAt: true },
      });
      if (!msg) {
        throw new NotFoundException('Không tìm thấy tin nhắn trong hội thoại');
      }
      targetLastReadAt = msg.createdAt;
      targetLastReadMsgId = msg.id;
    } else {
      const latest = await this.prisma.message.findFirst({
        where: { conversationId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { id: true, createdAt: true },
      });
      if (latest) {
        targetLastReadAt = latest.createdAt;
        targetLastReadMsgId = latest.id;
      }
    }

    const currentLastReadAt = membership.lastReadAt;
    const currentLastReadMsgId = membership.lastReadMsgId;
    const shouldAdvance =
      !currentLastReadAt ||
      targetLastReadAt.getTime() > currentLastReadAt.getTime() ||
      (targetLastReadAt.getTime() === currentLastReadAt.getTime() &&
        Boolean(targetLastReadMsgId) &&
        targetLastReadMsgId !== currentLastReadMsgId);

    const effectiveLastReadAt = shouldAdvance ? targetLastReadAt : currentLastReadAt!;
    const effectiveLastReadMsgId = shouldAdvance ? targetLastReadMsgId : currentLastReadMsgId;

    if (shouldAdvance) {
      await this.prisma.conversationMember.update({
        where: {
          conversationId_accountId: { conversationId, accountId: ctx.accountId },
        },
        data: { lastReadAt: effectiveLastReadAt, lastReadMsgId: effectiveLastReadMsgId },
      });
    }

    const roomUnreadMap = await this.computeUnreadCounts(ctx.accountId, ctx.clanId, [
      { id: conversationId, lastReadAt: effectiveLastReadAt },
    ]);
    const { unreadMessages } = await this.getUnreadCount(ctx);
    return {
      lastReadAt: effectiveLastReadAt,
      lastReadMsgId: effectiveLastReadMsgId,
      unreadCount: roomUnreadMap.get(conversationId) ?? 0,
      totalUnreadCount: unreadMessages,
    };
  }

  async muteConversation(
    ctx: ChatMemberContext,
    conversationId: string,
    dto: MuteConversationDto,
  ): Promise<{ mutedUntil: Date | null }> {
    await this.requireActiveMembership(ctx, conversationId);
    const mutedUntil = dto.mutedUntil ? new Date(dto.mutedUntil) : null;
    await this.prisma.conversationMember.update({
      where: {
        conversationId_accountId: { conversationId, accountId: ctx.accountId },
      },
      data: { mutedUntil },
    });
    return { mutedUntil };
  }

  async searchClanMembers(
    ctx: ChatMemberContext,
    query: SearchChatMembersQueryDto = {},
  ): Promise<{ items: ChatMemberView[] }> {
    const limit = query.limit ?? DEFAULT_SEARCH_LIMIT;
    const q = query.q?.trim();

    const profiles = await this.prisma.memberProfile.findMany({
      where: {
        clanId: ctx.clanId,
        status: { not: MemberStatus.REMOVED },
        accountId: { not: null, notIn: [ctx.accountId] },
        account: { is: { status: AccountStatus.ACTIVE } },
        ...(q
          ? {
              fullName: { contains: q, mode: 'insensitive' },
            }
          : {}),
      },
      take: limit,
      orderBy: { fullName: 'asc' },
      select: {
        fullName: true,
        generation: true,
        branch: { select: { name: true } },
        portraitMedia: { select: { storageKey: true, thumbnailKey: true, status: true } },
        account: {
          select: {
            id: true,
            avatarMedia: { select: { storageKey: true, thumbnailKey: true, status: true } },
          },
        },
      },
    });

    const items = await Promise.all(
      profiles
        .filter((p) => Boolean(p.account))
        .map(async (p) => {
          const avatarAsset = p.account!.avatarMedia ?? p.portraitMedia ?? null;
          const avatarUrl = await this.media.resolvePreferredSignedUrl(avatarAsset, 'thumb');
          return {
            accountId: p.account!.id,
            fullName: p.fullName,
            avatarUrl,
            generation: p.generation,
            branchName: p.branch?.name ?? null,
            isOnline: this.presence?.isOnline(p.account!.id) ?? false,
          };
        }),
    );

    return { items };
  }

  async requireActiveMembership(ctx: ChatMemberContext, conversationId: string) {
    const conv = await this.prisma.conversation.findFirst({
      where: {
        id: conversationId,
        clanId: ctx.clanId,
        archivedAt: null,
      },
      select: {
        id: true,
        clanId: true,
        type: true,
        branchId: true,
        onlyAdminsCanPost: true,
      },
    });
    if (!conv) {
      throw new NotFoundException('Không tìm thấy cuộc hội thoại');
    }

    const membership = await this.prisma.conversationMember.findUnique({
      where: {
        conversationId_accountId: {
          conversationId,
          accountId: ctx.accountId,
        },
      },
      select: {
        id: true,
        role: true,
        leftAt: true,
        lastReadAt: true,
        lastReadMsgId: true,
      },
    });
    if (!membership || membership.leftAt !== null) {
      throwChatForbidden(
        CHAT_ERROR_CODES.CHAT_NOT_MEMBER,
        'Bạn không thuộc cuộc hội thoại này',
      );
    }

    return {
      conv,
      membership,
      role: this.resolveEffectiveRole(ctx, conv, membership.role),
    };
  }

  private resolveEffectiveRole(
    ctx: ChatMemberContext,
    conv: { type: ConversationType; branchId: string | null },
    storedRole: ConversationMemberRole,
    accountId: string = ctx.accountId,
  ): ConversationMemberRole {
    if (accountId !== ctx.accountId) return storedRole;
    if (conv.type === ConversationType.CLAN && ctx.isClanHead) {
      return ConversationMemberRole.ADMIN;
    }
    if (
      conv.type === ConversationType.BRANCH &&
      (ctx.isClanHead || (conv.branchId && ctx.headBranchIds.includes(conv.branchId)))
    ) {
      return ConversationMemberRole.ADMIN;
    }
    return storedRole;
  }

  private async assertActiveClanAccountIds(clanId: string, accountIds: string[]): Promise<void> {
    const uniqueIds = Array.from(new Set(accountIds));
    const found = await this.prisma.memberProfile.findMany({
      where: {
        clanId,
        status: { not: MemberStatus.REMOVED },
        accountId: { in: uniqueIds },
        account: { is: { status: AccountStatus.ACTIVE } },
      },
      select: { accountId: true },
    });
    const foundSet = new Set(found.map((f) => f.accountId).filter((id): id is string => Boolean(id)));
    const missing = uniqueIds.filter((id) => !foundSet.has(id));
    if (missing.length > 0) {
      throw new BadRequestException(
        'Một hoặc nhiều thành viên không hợp lệ hoặc không thuộc cùng dòng họ',
      );
    }
  }

  private async computeUnreadCounts(
    accountId: string,
    clanId: string,
    rooms: Array<{ id: string; lastReadAt: Date | null }>,
  ): Promise<Map<string, number>> {
    const result = new Map<string, number>();
    if (rooms.length === 0) return result;
    const roomIds = rooms.map((r) => r.id);

    const rows = await this.prisma.$queryRaw<
      Array<{ conversationId: string; unreadCount: number }>
    >(Prisma.sql`
      SELECT cm."conversationId" AS "conversationId", COUNT(m."id")::int AS "unreadCount"
      FROM "ConversationMember" cm
      INNER JOIN "Conversation" c ON c."id" = cm."conversationId"
      INNER JOIN "Message" m ON m."conversationId" = cm."conversationId"
      WHERE cm."accountId" = ${accountId}
        AND cm."leftAt" IS NULL
        AND c."clanId" = ${clanId}
        AND c."archivedAt" IS NULL
        AND cm."conversationId" = ANY(${roomIds}::text[])
        AND (m."senderId" IS NULL OR m."senderId" <> ${accountId})
        AND (cm."lastReadAt" IS NULL OR m."createdAt" > cm."lastReadAt")
      GROUP BY cm."conversationId"
    `);

    for (const row of rows) {
      result.set(row.conversationId, Number(row.unreadCount));
    }

    return result;
  }

  private async computeAllUnreadCounts(
    accountId: string,
    clanId: string,
  ): Promise<Map<string, number>> {
    const result = new Map<string, number>();

    const rows = await this.prisma.$queryRaw<
      Array<{ conversationId: string; unreadCount: number }>
    >(Prisma.sql`
      SELECT cm."conversationId" AS "conversationId", COUNT(m."id")::int AS "unreadCount"
      FROM "ConversationMember" cm
      INNER JOIN "Conversation" c ON c."id" = cm."conversationId"
      INNER JOIN "Message" m ON m."conversationId" = cm."conversationId"
      WHERE cm."accountId" = ${accountId}
        AND cm."leftAt" IS NULL
        AND c."clanId" = ${clanId}
        AND c."archivedAt" IS NULL
        AND (m."senderId" IS NULL OR m."senderId" <> ${accountId})
        AND (cm."lastReadAt" IS NULL OR m."createdAt" > cm."lastReadAt")
      GROUP BY cm."conversationId"
    `);

    for (const row of rows) {
      result.set(row.conversationId, Number(row.unreadCount));
    }

    return result;
  }

  private async toMemberView(clanId: string, account: AccountWithProfile): Promise<ChatMemberView> {
    const profile = account.profile?.clanId === clanId ? account.profile : null;
    if (profile?.status === MemberStatus.REMOVED) {
      return {
        accountId: account.id,
        fullName: ANONYMOUS_MEMBER_NAME,
        avatarUrl: null,
        generation: null,
        branchName: null,
        isOnline: false,
      };
    }
    const avatarAsset = account.avatarMedia ?? profile?.portraitMedia ?? null;
    const avatarUrl = await this.media.resolvePreferredSignedUrl(avatarAsset, 'thumb');
    return {
      accountId: account.id,
      fullName: profile?.fullName ?? account.displayName ?? 'Thành viên',
      avatarUrl,
      generation: profile?.generation ?? null,
      branchName: profile?.branch?.name ?? null,
      isOnline: this.presence?.isOnline(account.id) ?? false,
    };
  }

  private toLastMessagePreview(msg: {
    id: string;
    type: string;
    senderId: string | null;
    content: string | null;
    recalledAt: Date | null;
    deletedByModAt: Date | null;
    createdAt: Date;
    _count: { attachments: number };
  }): ConversationLastMessagePreview {
    if (msg.deletedByModAt) {
      return {
        id: msg.id,
        type: msg.type,
        senderId: msg.senderId,
        content: MODERATED_MESSAGE_PLACEHOLDER,
        hasAttachments: false,
        recalledAt: msg.recalledAt,
        deletedByModAt: msg.deletedByModAt,
        createdAt: msg.createdAt,
      };
    }
    if (msg.recalledAt) {
      return {
        id: msg.id,
        type: msg.type,
        senderId: msg.senderId,
        content: RECALLED_MESSAGE_PLACEHOLDER,
        hasAttachments: false,
        recalledAt: msg.recalledAt,
        deletedByModAt: msg.deletedByModAt,
        createdAt: msg.createdAt,
      };
    }
    return {
      id: msg.id,
      type: msg.type,
      senderId: msg.senderId,
      content: msg.content,
      hasAttachments: msg._count.attachments > 0,
      recalledAt: null,
      deletedByModAt: null,
      createdAt: msg.createdAt,
    };
  }
}
