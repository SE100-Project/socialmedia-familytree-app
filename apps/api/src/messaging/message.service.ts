import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  ConversationMemberRole,
  ConversationType,
  MediaKind,
  MediaStatus,
  MemberStatus,
  MessageType,
  Prisma,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { ANONYMOUS_MEMBER_NAME } from '../common/member-names';
import { assertNotVoucher, lockMediaForAttach } from '../media/media-lock';
import { MediaService } from '../media/media.service';
import { PrismaService } from '../prisma/prisma.service';
import { BlockService } from './block.service';
import { ChatMemberContext } from './chat-member.guard';
import { ConversationService } from './conversation.service';
import {
  ListMessagesQueryDto,
  SearchMessagesQueryDto,
  SendMessageDto,
  ToggleReactionDto,
} from './dto';
import {
  decodeCursor,
  DEFAULT_MESSAGE_LIMIT,
  DEFAULT_SEARCH_LIMIT,
  encodeCursor,
  MAX_MESSAGE_ATTACHMENTS,
  MESSAGE_RATE_LIMIT_MAX,
  MESSAGE_RATE_LIMIT_WINDOW_MS,
  MODERATED_MESSAGE_PLACEHOLDER,
  RECALLED_MESSAGE_PLACEHOLDER,
} from './messaging.constants';
import { CHAT_ERROR_CODES, throwChatBadRequest, throwChatForbidden } from './messaging.errors';

export interface MessageAttachmentView {
  id: string;
  mediaAssetId: string;
  kind: MediaKind;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  durationSec: number | null;
  url: string;
  thumbnailUrl: string | null;
  sortOrder: number;
}

export interface MessageReactionSummary {
  emoji: string;
  count: number;
  reactedByMe: boolean;
}

export interface MessageReplyPreview {
  id: string;
  senderId: string | null;
  senderName: string | null;
  content: string | null;
  recalled: boolean;
}

export interface MessageView {
  id: string;
  conversationId: string;
  senderId: string | null;
  senderName: string | null;
  senderAvatarUrl: string | null;
  type: MessageType;
  clientMessageId: string | null;
  content: string | null;
  replyTo: MessageReplyPreview | null;
  callMeta: Prisma.JsonValue | null;
  attachments: MessageAttachmentView[];
  reactions: MessageReactionSummary[];
  recalledAt: Date | null;
  deletedByModAt: Date | null;
  createdAt: Date;
}

export interface MessageSearchHit {
  messageId: string;
  conversationId: string;
  conversationName: string | null;
  conversationType: ConversationType;
  senderId: string | null;
  senderName: string | null;
  snippet: string;
  createdAt: Date;
}

const MESSAGE_INCLUDE = {
  sender: {
    select: {
      id: true,
      displayName: true,
      avatarMedia: { select: { storageKey: true, thumbnailKey: true, status: true } },
      profile: {
        select: {
          clanId: true,
          fullName: true,
          status: true,
          portraitMedia: { select: { storageKey: true, thumbnailKey: true, status: true } },
        },
      },
    },
  },
  replyTo: {
    select: {
      id: true,
      senderId: true,
      content: true,
      recalledAt: true,
      deletedByModAt: true,
      sender: {
        select: {
          displayName: true,
          profile: { select: { clanId: true, fullName: true, status: true } },
        },
      },
    },
  },
  attachments: {
    orderBy: { sortOrder: 'asc' as const },
    include: {
      mediaAsset: {
        select: {
          id: true,
          kind: true,
          status: true,
          fileName: true,
          mimeType: true,
          sizeBytes: true,
          width: true,
          height: true,
          durationSec: true,
          storageKey: true,
          thumbnailKey: true,
        },
      },
    },
  },
  reactions: {
    select: {
      emoji: true,
      accountId: true,
    },
  },
} as const;

type HydratableMessage = Prisma.MessageGetPayload<{ include: typeof MESSAGE_INCLUDE }>;

@Injectable()
export class MessageService {
  private readonly recentSendTimestamps = new Map<string, number[]>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly media: MediaService,
    private readonly conversations: ConversationService,
    private readonly blocks: BlockService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  resetRateLimitForTest(): void {
    this.recentSendTimestamps.clear();
  }

  private assertSendRateLimit(accountId: string): void {
    const now = Date.now();
    const cutoff = now - MESSAGE_RATE_LIMIT_WINDOW_MS;
    if (this.recentSendTimestamps.size >= 500) {
      for (const [key, timestamps] of this.recentSendTimestamps) {
        const fresh = timestamps.filter((ts) => ts > cutoff);
        if (fresh.length === 0) {
          this.recentSendTimestamps.delete(key);
        } else if (fresh.length !== timestamps.length) {
          this.recentSendTimestamps.set(key, fresh);
        }
      }
    }
    const history = (this.recentSendTimestamps.get(accountId) ?? []).filter((ts) => ts > cutoff);
    if (history.length >= MESSAGE_RATE_LIMIT_MAX) {
      this.recentSendTimestamps.set(accountId, history);
      throw new HttpException(
        {
          code: CHAT_ERROR_CODES.CHAT_RATE_LIMITED,
          message: 'Bạn gửi tin nhắn quá nhanh, vui lòng thử lại sau ít giây',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    history.push(now);
    this.recentSendTimestamps.set(accountId, history);
  }

  async listMessages(
    ctx: ChatMemberContext,
    conversationId: string,
    query: ListMessagesQueryDto = {},
  ): Promise<{
    items: MessageView[];
    nextCursor: string | null;
    prevCursor: string | null;
  }> {
    await this.conversations.requireActiveMembership(ctx, conversationId);
    const limit = query.limit ?? DEFAULT_MESSAGE_LIMIT;

    if (query.aroundMessageId) {
      const anchor = await this.prisma.message.findFirst({
        where: { id: query.aroundMessageId, conversationId },
        select: { id: true, createdAt: true },
      });
      if (!anchor) {
        throw new NotFoundException('Không tìm thấy tin nhắn cần xem');
      }
      const half = Math.max(1, Math.floor(limit / 2));
      const [older, newer] = await Promise.all([
        this.prisma.message.findMany({
          where: {
            conversationId,
            OR: [
              { createdAt: { lt: anchor.createdAt } },
              { createdAt: anchor.createdAt, id: { lte: anchor.id } },
            ],
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: half + 1,
          include: MESSAGE_INCLUDE,
        }),
        this.prisma.message.findMany({
          where: {
            conversationId,
            OR: [
              { createdAt: { gt: anchor.createdAt } },
              { createdAt: anchor.createdAt, id: { gt: anchor.id } },
            ],
          },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          take: half + 1,
          include: MESSAGE_INCLUDE,
        }),
      ]);

      const hasOlder = older.length > half;
      const olderPage = (hasOlder ? older.slice(0, half) : older).reverse();
      const hasNewer = newer.length > half;
      const newerPage = hasNewer ? newer.slice(0, half) : newer;
      const combined = [...olderPage, ...newerPage];
      const items = await Promise.all(combined.map((m) => this.hydrateMessage(ctx, m)));

      return {
        items,
        nextCursor: hasOlder && olderPage[0] ? encodeCursor(olderPage[0].createdAt, olderPage[0].id) : null,
        prevCursor:
          hasNewer && newerPage[newerPage.length - 1]
            ? encodeCursor(newerPage[newerPage.length - 1]!.createdAt, newerPage[newerPage.length - 1]!.id)
            : null,
      };
    }

    const decoded = decodeCursor(query.cursor);
    const rows = await this.prisma.message.findMany({
      where: {
        conversationId,
        ...(decoded
          ? {
              OR: [
                { createdAt: { lt: decoded.createdAt } },
                { createdAt: decoded.createdAt, id: { lt: decoded.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      include: MESSAGE_INCLUDE,
    });

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore
      ? encodeCursor(page[page.length - 1]!.createdAt, page[page.length - 1]!.id)
      : null;

    // Trả về theo thứ tự thời gian tăng dần để hiển thị thuận mắt từ trên xuống
    const ordered = page.reverse();
    const items = await Promise.all(ordered.map((m) => this.hydrateMessage(ctx, m)));

    return { items, nextCursor, prevCursor: null };
  }

  async sendMessage(
    ctx: ChatMemberContext,
    conversationId: string,
    dto: SendMessageDto,
  ): Promise<MessageView> {
    const { conv, role } = await this.conversations.requireActiveMembership(ctx, conversationId);

    if (
      conv.onlyAdminsCanPost &&
      role !== ConversationMemberRole.OWNER &&
      role !== ConversationMemberRole.ADMIN
    ) {
      throwChatForbidden(
        CHAT_ERROR_CODES.CHAT_ADMIN_ONLY,
        'Phòng này đang bật chế độ chỉ quản trị viên được gửi tin nhắn',
      );
    }

    if (conv.type === ConversationType.DIRECT) {
      const peer = await this.prisma.conversationMember.findFirst({
        where: {
          conversationId,
          accountId: { not: ctx.accountId },
        },
        select: { accountId: true },
      });
      if (peer) {
        const blockStatus = await this.blocks.getBlockStatus(
          ctx.clanId,
          ctx.accountId,
          peer.accountId,
        );
        if (blockStatus.isBlocked) {
          throwChatForbidden(
            CHAT_ERROR_CODES.CHAT_BLOCKED,
            'Không thể gửi tin nhắn hoặc gọi cho người dùng này',
          );
        }
      }
    }

    const content = dto.content?.trim() || null;
    const mediaAssetIds = dto.mediaAssetIds ?? [];
    if (!content && mediaAssetIds.length === 0) {
      throwChatBadRequest(
        CHAT_ERROR_CODES.CHAT_EMPTY_MESSAGE,
        'Tin nhắn phải có nội dung hoặc ít nhất 1 tệp đính kèm',
      );
    }
    if (mediaAssetIds.length > MAX_MESSAGE_ATTACHMENTS) {
      throwChatBadRequest(
        CHAT_ERROR_CODES.CHAT_MEDIA_INVALID,
        `Mỗi tin nhắn tối đa ${MAX_MESSAGE_ATTACHMENTS} tệp đính kèm`,
      );
    }

    const clientMessageId = dto.clientMessageId?.trim() || null;
    if (clientMessageId) {
      const existing = await this.prisma.message.findFirst({
        where: { conversationId, senderId: ctx.accountId, clientMessageId },
        include: MESSAGE_INCLUDE,
      });
      if (existing) {
        return this.hydrateMessage(ctx, existing);
      }
    }

    this.assertSendRateLimit(ctx.accountId);

    if (dto.replyToId) {
      const replyTarget = await this.prisma.message.findFirst({
        where: { id: dto.replyToId, conversationId },
        select: { id: true },
      });
      if (!replyTarget) {
        throw new NotFoundException('Tin nhắn được trả lời không tồn tại trong hội thoại');
      }
    }

    let created: HydratableMessage;
    try {
      created = await this.prisma.$transaction(async (tx) => {
        for (const mediaId of mediaAssetIds) {
          const locked = await lockMediaForAttach(tx, mediaId);
          assertNotVoucher(locked);
          if (
            !locked ||
            locked.status !== MediaStatus.READY ||
            locked.clanId !== ctx.clanId ||
            locked.uploaderId !== ctx.accountId ||
            (locked.kind !== MediaKind.IMAGE &&
              locked.kind !== MediaKind.VIDEO &&
              locked.kind !== MediaKind.DOCUMENT)
          ) {
            throwChatBadRequest(
              CHAT_ERROR_CODES.CHAT_MEDIA_INVALID,
              'Tệp đính kèm không hợp lệ, chưa sẵn sàng hoặc không thuộc quyền sở hữu của bạn',
            );
          }
        }

        const msg = await tx.message.create({
          data: {
            conversationId,
            senderId: ctx.accountId,
            type: MessageType.TEXT,
            clientMessageId,
            content,
            replyToId: dto.replyToId ?? null,
            ...(mediaAssetIds.length > 0
              ? {
                  attachments: {
                    create: mediaAssetIds.map((mediaAssetId, index) => ({
                      mediaAssetId,
                      sortOrder: index,
                    })),
                  },
                }
              : {}),
          },
          include: MESSAGE_INCLUDE,
        });

        await tx.conversation.update({
          where: { id: conversationId },
          data: {
            lastMessageId: msg.id,
            lastMessageAt: msg.createdAt,
          },
        });

        await tx.conversationMember.update({
          where: {
            conversationId_accountId: { conversationId, accountId: ctx.accountId },
          },
          data: {
            lastReadAt: msg.createdAt,
            lastReadMsgId: msg.id,
          },
        });

        return msg;
      });
    } catch (err) {
      if (
        clientMessageId &&
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        const existing = await this.prisma.message.findFirst({
          where: { conversationId, senderId: ctx.accountId, clientMessageId },
          include: MESSAGE_INCLUDE,
        });
        if (existing) {
          return this.hydrateMessage(ctx, existing);
        }
      }
      throw err;
    }

    return this.hydrateMessage(ctx, created);
  }

  async recallOrModerateMessage(
    ctx: ChatMemberContext,
    messageId: string,
  ): Promise<{ message: MessageView; kind: 'RECALLED' | 'MODERATED' }> {
    const existing = await this.prisma.message.findUnique({
      where: { id: messageId },
      select: {
        id: true,
        conversationId: true,
        senderId: true,
        type: true,
        recalledAt: true,
        deletedByModAt: true,
      },
    });
    if (!existing) {
      throw new NotFoundException('Không tìm thấy tin nhắn');
    }

    const { role } = await this.conversations.requireActiveMembership(ctx, existing.conversationId);

    if (existing.type !== MessageType.TEXT) {
      throw new BadRequestException('Không thể thu hồi tin nhắn hệ thống hoặc nhật ký cuộc gọi');
    }

    const isOwner = existing.senderId === ctx.accountId;
    const isMod = role === ConversationMemberRole.OWNER || role === ConversationMemberRole.ADMIN;

    if (!isOwner && !isMod) {
      throwChatForbidden(
        CHAT_ERROR_CODES.CHAT_FORBIDDEN_ROLE,
        'Bạn không có quyền thu hồi hoặc gỡ tin nhắn này',
      );
    }

    const kind: 'RECALLED' | 'MODERATED' = isOwner ? 'RECALLED' : 'MODERATED';
    const updated = await this.prisma.message.update({
      where: { id: messageId },
      data: isOwner
        ? { recalledAt: existing.recalledAt ?? new Date() }
        : {
            deletedByModAt: existing.deletedByModAt ?? new Date(),
            deletedByAccountId: ctx.accountId,
          },
      include: MESSAGE_INCLUDE,
    });

    if (kind === 'MODERATED') {
      await this.audit?.log({
        actorId: ctx.accountId,
        action: 'MODERATE_DELETE',
        entityType: 'MESSAGE',
        entityId: messageId,
        before: {
          conversationId: existing.conversationId,
          senderId: existing.senderId,
          deletedByModAt: existing.deletedByModAt,
        },
        after: {
          deletedByModAt: updated.deletedByModAt,
          deletedByAccountId: ctx.accountId,
        },
      });
    }

    return {
      message: await this.hydrateMessage(ctx, updated),
      kind,
    };
  }

  async toggleReaction(
    ctx: ChatMemberContext,
    messageId: string,
    dto: ToggleReactionDto,
  ): Promise<{
    messageId: string;
    conversationId: string;
    actorAccountId: string;
    emoji: string;
    reacted: boolean;
    reactions: MessageReactionSummary[];
  }> {
    const message = await this.prisma.message.findUnique({
      where: { id: messageId },
      select: {
        id: true,
        conversationId: true,
        recalledAt: true,
        deletedByModAt: true,
      },
    });
    if (!message) {
      throw new NotFoundException('Không tìm thấy tin nhắn');
    }

    await this.conversations.requireActiveMembership(ctx, message.conversationId);

    if (message.recalledAt || message.deletedByModAt) {
      throw new BadRequestException('Không thể thả cảm xúc cho tin nhắn đã bị thu hồi hoặc gỡ');
    }

    const existing = await this.prisma.messageReaction.findUnique({
      where: {
        messageId_accountId_emoji: {
          messageId,
          accountId: ctx.accountId,
          emoji: dto.emoji,
        },
      },
    });

    if (existing) {
      await this.prisma.messageReaction.delete({ where: { id: existing.id } });
    } else {
      await this.prisma.messageReaction.create({
        data: {
          messageId,
          accountId: ctx.accountId,
          emoji: dto.emoji,
        },
      });
    }

    const allReactions = await this.prisma.messageReaction.findMany({
      where: { messageId },
      select: { emoji: true, accountId: true },
    });

    return {
      messageId,
      conversationId: message.conversationId,
      actorAccountId: ctx.accountId,
      emoji: dto.emoji,
      reacted: !existing,
      reactions: this.aggregateReactions(ctx.accountId, allReactions),
    };
  }

  async searchMessages(
    ctx: ChatMemberContext,
    query: SearchMessagesQueryDto,
  ): Promise<{ items: MessageSearchHit[]; nextCursor: string | null }> {
    const limit = query.limit ?? DEFAULT_SEARCH_LIMIT;
    const decoded = decodeCursor(query.cursor);

    if (query.conversationId) {
      await this.conversations.requireActiveMembership(ctx, query.conversationId);
    }

    const rows = await this.prisma.message.findMany({
      where: {
        type: MessageType.TEXT,
        recalledAt: null,
        deletedByModAt: null,
        content: { contains: query.q.trim(), mode: 'insensitive' },
        conversation: {
          clanId: ctx.clanId,
          archivedAt: null,
          ...(query.conversationId ? { id: query.conversationId } : {}),
          members: {
            some: { accountId: ctx.accountId, leftAt: null },
          },
        },
        ...(decoded
          ? {
              OR: [
                { createdAt: { lt: decoded.createdAt } },
                { createdAt: decoded.createdAt, id: { lt: decoded.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      select: {
        id: true,
        conversationId: true,
        senderId: true,
        content: true,
        createdAt: true,
        conversation: {
          select: { name: true, type: true },
        },
        sender: {
          select: {
            displayName: true,
            profile: { select: { clanId: true, fullName: true, status: true } },
          },
        },
      },
    });

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore
      ? encodeCursor(page[page.length - 1]!.createdAt, page[page.length - 1]!.id)
      : null;

    return {
      items: page.map((r) => {
        const senderProfile = r.sender?.profile?.clanId === ctx.clanId ? r.sender.profile : null;
        const senderRemoved = senderProfile?.status === MemberStatus.REMOVED;
        return {
          messageId: r.id,
          conversationId: r.conversationId,
          conversationName: r.conversation.name,
          conversationType: r.conversation.type,
          senderId: r.senderId,
          senderName: senderRemoved
            ? ANONYMOUS_MEMBER_NAME
            : (senderProfile?.fullName ?? r.sender?.displayName ?? null),
          snippet: r.content ?? '',
          createdAt: r.createdAt,
        };
      }),
      nextCursor,
    };
  }

  private async hydrateMessage(ctx: ChatMemberContext, msg: HydratableMessage): Promise<MessageView> {
    const senderProfile = msg.sender?.profile?.clanId === ctx.clanId ? msg.sender.profile : null;
    const senderRemoved = senderProfile?.status === MemberStatus.REMOVED;
    const senderAvatarAsset = senderRemoved
      ? null
      : (msg.sender?.avatarMedia ?? senderProfile?.portraitMedia ?? null);
    const senderAvatarUrl = senderRemoved
      ? null
      : await this.media.resolvePreferredSignedUrl(senderAvatarAsset, 'thumb');

    const replySenderProfile =
      msg.replyTo?.sender?.profile?.clanId === ctx.clanId ? msg.replyTo.sender.profile : null;
    const replySenderRemoved = replySenderProfile?.status === MemberStatus.REMOVED;
    const replyTo: MessageReplyPreview | null = msg.replyTo
      ? {
          id: msg.replyTo.id,
          senderId: msg.replyTo.senderId,
          senderName: replySenderRemoved
            ? ANONYMOUS_MEMBER_NAME
            : (replySenderProfile?.fullName ?? msg.replyTo.sender?.displayName ?? null),
          content: msg.replyTo.deletedByModAt
            ? MODERATED_MESSAGE_PLACEHOLDER
            : msg.replyTo.recalledAt
              ? RECALLED_MESSAGE_PLACEHOLDER
              : msg.replyTo.content,
          recalled: Boolean(msg.replyTo.recalledAt || msg.replyTo.deletedByModAt),
        }
      : null;

    const isHidden = Boolean(msg.recalledAt || msg.deletedByModAt);
    const attachments: MessageAttachmentView[] = isHidden
      ? []
      : await Promise.all(
          msg.attachments.map(async (att) => {
            const urls = await this.media.resolveSignedUrls(att.mediaAsset, {
              asAttachment: att.mediaAsset.kind === MediaKind.DOCUMENT,
              fileName: att.mediaAsset.fileName,
            });
            return {
              id: att.id,
              mediaAssetId: att.mediaAssetId,
              kind: att.mediaAsset.kind,
              fileName: att.mediaAsset.fileName,
              mimeType: att.mediaAsset.mimeType,
              sizeBytes: att.mediaAsset.sizeBytes,
              width: att.mediaAsset.width,
              height: att.mediaAsset.height,
              durationSec: att.mediaAsset.durationSec,
              url: urls?.url ?? '',
              thumbnailUrl: urls?.thumbnailUrl ?? null,
              sortOrder: att.sortOrder,
            };
          }),
        );

    return {
      id: msg.id,
      conversationId: msg.conversationId,
      senderId: msg.senderId,
      senderName: senderRemoved
        ? ANONYMOUS_MEMBER_NAME
        : (senderProfile?.fullName ?? msg.sender?.displayName ?? null),
      senderAvatarUrl,
      type: msg.type,
      clientMessageId: msg.clientMessageId,
      content: msg.deletedByModAt
        ? MODERATED_MESSAGE_PLACEHOLDER
        : msg.recalledAt
          ? RECALLED_MESSAGE_PLACEHOLDER
          : msg.content,
      replyTo,
      callMeta: msg.callMeta,
      attachments,
      reactions: isHidden ? [] : this.aggregateReactions(ctx.accountId, msg.reactions),
      recalledAt: msg.recalledAt,
      deletedByModAt: msg.deletedByModAt,
      createdAt: msg.createdAt,
    };
  }

  private aggregateReactions(
    viewerId: string,
    reactions: Array<{ emoji: string; accountId: string }>,
  ): MessageReactionSummary[] {
    const map = new Map<string, { count: number; reactedByMe: boolean }>();
    for (const r of reactions) {
      const current = map.get(r.emoji) ?? { count: 0, reactedByMe: false };
      current.count += 1;
      if (r.accountId === viewerId) {
        current.reactedByMe = true;
      }
      map.set(r.emoji, current);
    }
    return Array.from(map.entries()).map(([emoji, stats]) => ({
      emoji,
      count: stats.count,
      reactedByMe: stats.reactedByMe,
    }));
  }
}
