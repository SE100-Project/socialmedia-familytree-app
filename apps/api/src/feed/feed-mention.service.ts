import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { AccountStatus, MemberStatus, Prisma, RoleType } from '@prisma/client';
import { AuthUser } from '../auth/auth.guard';
import {
  acquireNotificationGroupLocksInTx,
  buildGroupedNotificationDedupeKey,
  NotificationService,
} from '../notifications/notification.service';
import {
  buildFeedNotificationContent,
  NOTIFICATION_REF_TYPES,
  NOTIFICATION_TYPES,
} from '../notifications/notification.types';
import { PrismaService } from '../prisma/prisma.service';
import {
  MAX_MENTIONS_PER_CONTENT,
  MentionCandidateDto,
  MentionCandidatesQueryDto,
  ResolvedMentionDto,
} from './dto';
import {
  ANONYMOUS_AUTHOR_NAME,
  DbClient,
  FeedContextService,
  MENTION_TOKEN_REGEX,
  SAFE_MEDIA_SELECT,
  UUID_REGEX,
} from './feed-context.service';

/**
 * Provider chuyên trách toàn bộ nghiệp vụ nhắc tên `@thành viên` (B3-16):
 * - Trích xuất UUID nhắc tên từ nội dung & danh sách tường minh (`MAX_MENTIONS_PER_CONTENT`).
 * - Kiểm tra phạm vi xem bài (`TOAN_HO` / `TRONG_CHI`), trạng thái hồ sơ & tài khoản `ACTIVE`.
 * - Giải quyết và che `@Khuyết danh` (BR-13) khi đọc danh sách bài viết / bình luận.
 * - Gợi ý ứng viên nhắc tên (`listMentionCandidates`) và đẩy thông báo gộp `POST_MENTIONED`.
 */
@Injectable()
export class FeedMentionService {
  private readonly logger = new Logger(FeedMentionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly context: FeedContextService,
    @Optional() private readonly notifications?: NotificationService,
  ) {}

  extractMentionProfileIds(content: string, explicitProfileIds?: readonly string[]): string[] {
    const collected: string[] = [];
    const seen = new Set<string>();

    const addId = (raw: string) => {
      const trimmed = raw.trim().toLowerCase();
      if (!UUID_REGEX.test(trimmed)) {
        throw new BadRequestException('Mỗi phần tử trong mentionedProfileIds phải là UUID hợp lệ');
      }
      if (!seen.has(trimmed)) {
        seen.add(trimmed);
        collected.push(trimmed);
      }
    };

    if (Array.isArray(explicitProfileIds)) {
      if (explicitProfileIds.length > MAX_MENTIONS_PER_CONTENT) {
        throw new BadRequestException(
          `Tối đa ${MAX_MENTIONS_PER_CONTENT} lượt nhắc tên mỗi nội dung`,
        );
      }
      for (const id of explicitProfileIds) {
        if (typeof id !== 'string') {
          throw new BadRequestException(
            'Mỗi phần tử trong mentionedProfileIds phải là UUID hợp lệ',
          );
        }
        addId(id);
      }
    }

    const tokenRegex = new RegExp(MENTION_TOKEN_REGEX.source, 'gi');
    let match: RegExpExecArray | null;
    while ((match = tokenRegex.exec(content)) !== null) {
      const tokenId = match[1]?.toLowerCase();
      if (tokenId && !seen.has(tokenId) && collected.length < MAX_MENTIONS_PER_CONTENT) {
        seen.add(tokenId);
        collected.push(tokenId);
      }
    }

    return collected;
  }

  canProfileAccountViewPostScope(
    profileBranchId: string | null,
    clanId: string,
    postBranchId: string | null,
    activeRoles: ReadonlyArray<{ type: RoleType; clanId: string; branchId: string | null }>,
  ): boolean {
    if (!postBranchId) {
      return true;
    }
    if (profileBranchId === postBranchId) {
      return true;
    }
    return activeRoles.some(
      (role) =>
        (role.type === RoleType.CLAN_HEAD && role.clanId === clanId) ||
        (role.type === RoleType.BRANCH_HEAD && role.branchId === postBranchId),
    );
  }

  async resolveAllowedMentions(
    clanId: string,
    postBranchId: string | null,
    candidateProfileIds: readonly string[],
    db: DbClient = this.prisma,
  ): Promise<ResolvedMentionDto[]> {
    if (candidateProfileIds.length === 0) {
      return [];
    }

    const now = new Date();
    const profiles = await db.memberProfile.findMany({
      where: {
        id: { in: [...candidateProfileIds] },
        clanId,
        status: { not: MemberStatus.REMOVED },
      },
      select: {
        id: true,
        fullName: true,
        status: true,
        branchId: true,
        generation: true,
        accountId: true,
        account: {
          select: {
            id: true,
            status: true,
            roles: {
              where: {
                clanId,
                OR: [{ validTo: null }, { validTo: { gt: now } }],
              },
              select: { type: true, clanId: true, branchId: true },
            },
          },
        },
        accountProfileLink: {
          select: {
            accountId: true,
            account: {
              select: {
                id: true,
                status: true,
                roles: {
                  where: {
                    clanId,
                    OR: [{ validTo: null }, { validTo: { gt: now } }],
                  },
                  select: { type: true, clanId: true, branchId: true },
                },
              },
            },
          },
        },
      },
    });

    const byId = new Map(profiles.map((p) => [p.id.toLowerCase(), p]));
    const resolved: ResolvedMentionDto[] = [];
    const seenAccountIds = new Set<string>();

    for (const profileId of candidateProfileIds) {
      const profile = byId.get(profileId.toLowerCase());
      if (!profile || profile.status === MemberStatus.REMOVED) {
        continue;
      }

      const linkedAccount = profile.account ?? profile.accountProfileLink?.account ?? null;
      if (!linkedAccount || linkedAccount.status !== AccountStatus.ACTIVE) {
        continue;
      }

      const activeRoles = linkedAccount.roles ?? [];
      if (
        !this.canProfileAccountViewPostScope(
          profile.branchId ?? null,
          clanId,
          postBranchId,
          activeRoles,
        )
      ) {
        continue;
      }

      if (seenAccountIds.has(linkedAccount.id)) {
        continue;
      }
      seenAccountIds.add(linkedAccount.id);

      resolved.push({
        profileId: profile.id,
        accountId: linkedAccount.id,
        fullName: profile.fullName,
        branchId: profile.branchId ?? null,
        generation: profile.generation ?? null,
      });
    }

    return resolved;
  }

  /**
   * B3-16: Khi đọc danh sách bài viết hoặc bình luận (`listPosts`, `listHomeFeed`, `listComments`),
   * tự động giải quyết token `@[Họ Tên](profileId)` trong `content` theo lô:
   * - Nếu hồ sơ đã chuyển sang `REMOVED` (BR-13): che token thành `@Khuyết danh` (xóa tên thật và UUID) và không trả trong `mentions`.
   * - Nếu hồ sơ còn hiệu lực: đồng bộ tên hiển thị mới nhất và trả danh sách `mentions` tương ứng.
   * - Không phát sinh truy vấn DB nào nếu không có item nào chứa token nhắc tên.
   */
  async hydrateMentionsAndMaskContent<
    T extends { id: string; content: string; branchId?: string | null },
  >(
    items: readonly T[],
    clanId: string,
    fallbackBranchId: string | null = null,
  ): Promise<Map<string, { content: string; mentions: ResolvedMentionDto[] }>> {
    const result = new Map<string, { content: string; mentions: ResolvedMentionDto[] }>();
    const allProfileIds = new Set<string>();
    const itemProfileIds = new Map<string, string[]>();

    for (const item of items) {
      const tokenRegex = new RegExp(MENTION_TOKEN_REGEX.source, 'gi');
      const ids: string[] = [];
      const seen = new Set<string>();
      let match: RegExpExecArray | null;
      while ((match = tokenRegex.exec(item.content)) !== null) {
        const pid = match[1]?.toLowerCase();
        if (pid && !seen.has(pid)) {
          seen.add(pid);
          ids.push(pid);
          allProfileIds.add(pid);
        }
      }
      if (ids.length > 0) {
        itemProfileIds.set(item.id, ids);
      }
    }

    if (allProfileIds.size === 0) {
      return result;
    }

    const now = new Date();
    const profiles = await this.prisma.memberProfile.findMany({
      where: {
        id: { in: Array.from(allProfileIds) },
        clanId,
      },
      select: {
        id: true,
        fullName: true,
        status: true,
        branchId: true,
        generation: true,
        accountId: true,
        account: {
          select: {
            id: true,
            status: true,
            roles: {
              where: {
                clanId,
                OR: [{ validTo: null }, { validTo: { gt: now } }],
              },
              select: { type: true, clanId: true, branchId: true },
            },
          },
        },
        accountProfileLink: {
          select: {
            accountId: true,
            account: {
              select: {
                id: true,
                status: true,
                roles: {
                  where: {
                    clanId,
                    OR: [{ validTo: null }, { validTo: { gt: now } }],
                  },
                  select: { type: true, clanId: true, branchId: true },
                },
              },
            },
          },
        },
      },
    });
    const profileMap = new Map(profiles.map((p) => [p.id.toLowerCase(), p]));

    for (const item of items) {
      const ids = itemProfileIds.get(item.id);
      if (!ids) continue;

      const postBranchId = item.branchId !== undefined ? item.branchId : fallbackBranchId;
      const mentions: ResolvedMentionDto[] = [];
      const seenAccounts = new Set<string>();

      const sanitizedContent = item.content.replace(
        new RegExp(MENTION_TOKEN_REGEX.source, 'gi'),
        (_fullMatch, profileId: string) => {
          const profile = profileMap.get(profileId.toLowerCase());
          if (!profile || profile.status === MemberStatus.REMOVED) {
            return `@${ANONYMOUS_AUTHOR_NAME}`;
          }
          const linkedAccount = profile.account ?? profile.accountProfileLink?.account ?? null;
          const activeRoles = linkedAccount?.roles ?? [];
          // BR-13: chỉ che `@Khuyết danh` nếu hồ sơ bị `REMOVED` hoặc nằm ngoài phạm vi chi của bài viết.
          // Thành viên đã qua đời (`DECEASED`) hoặc tài khoản đang bị khóa (`LOCKED`) vẫn giữ nguyên tên hiển thị
          // trong phạm vi hợp lệ; chỉ yêu cầu `AccountStatus.ACTIVE` cho mảng `mentions` / gửi thông báo.
          const isInPostScope = this.canProfileAccountViewPostScope(
            profile.branchId ?? null,
            clanId,
            postBranchId,
            activeRoles,
          );
          if (!isInPostScope) {
            return `@${ANONYMOUS_AUTHOR_NAME}`;
          }
          if (
            linkedAccount &&
            linkedAccount.status === AccountStatus.ACTIVE &&
            !seenAccounts.has(linkedAccount.id)
          ) {
            seenAccounts.add(linkedAccount.id);
            mentions.push({
              profileId: profile.id,
              accountId: linkedAccount.id,
              fullName: profile.fullName,
              branchId: profile.branchId ?? null,
              generation: profile.generation ?? null,
            });
          }
          return `@[${profile.fullName}](${profile.id})`;
        },
      );

      result.set(item.id, { content: sanitizedContent, mentions });
    }

    return result;
  }

  /**
   * B3-16 + PR #59: Đẩy thông báo nhắc tên (`POST_MENTIONED`, `refType = POST`, `refId = postId`)
   * qua `NotificationService.notifyGroupedInTx` SAU KHI transaction nghiệp vụ chính đã commit.
   * - Tự động hưởng luồng realtime SSE và che nội dung khi bài bị ẩn/xóa (`MASKED_POST_NOTIFICATION_CONTENT`).
   * - Lỗi từ `NotificationService` chỉ ghi cảnh báo và tuyệt đối không làm hỏng giao dịch gốc.
   */
  async dispatchMentionNotifications(
    actorAccountId: string,
    mentions: readonly ResolvedMentionDto[],
    params: { postId: string; groupKey: string },
  ): Promise<void> {
    if (!this.notifications || mentions.length === 0) {
      return;
    }

    const recipientIds = Array.from(
      new Set(
        mentions
          .map((m) => m.accountId)
          .filter((accountId) => accountId && accountId !== actorAccountId),
      ),
    );
    if (recipientIds.length === 0) {
      return;
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        const dedupeKeys = recipientIds.map((recipientId) =>
          buildGroupedNotificationDedupeKey(
            NOTIFICATION_TYPES.POST_MENTIONED,
            params.groupKey,
            recipientId,
          ),
        );
        if (typeof tx.$queryRaw === 'function') {
          await acquireNotificationGroupLocksInTx(tx, dedupeKeys);
        }
        for (const recipientId of recipientIds) {
          await this.notifications!.notifyGroupedInTx(tx, {
            type: NOTIFICATION_TYPES.POST_MENTIONED,
            recipientId,
            groupKey: params.groupKey,
            refType: NOTIFICATION_REF_TYPES.POST,
            refId: params.postId,
            content: buildFeedNotificationContent(NOTIFICATION_TYPES.POST_MENTIONED, 1),
          });
        }
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(
        `Không thể tạo thông báo nhắc tên (${NOTIFICATION_TYPES.POST_MENTIONED}, postId=${params.postId}): ${message}`,
      );
    }
  }

  /**
   * B3-16: Gợi ý ứng viên nhắc tên `@thành viên` theo đúng phạm vi xem bài (`TOAN_HO` / `TRONG_CHI` hoặc theo `postId`),
   * trả đầy đủ `profileId`, thế hệ, chi phái để phân biệt và chọn đúng hồ sơ khi nhiều thành viên trùng tên.
   */
  async listMentionCandidates(
    user: AuthUser,
    query: MentionCandidatesQueryDto = {},
  ): Promise<MentionCandidateDto[]> {
    const viewer = await this.context.resolveViewerContext(user);
    const limit = Math.min(Math.max(query.limit ?? 10, 1), 20);
    let targetBranchId: string | null = null;

    if (query.postId) {
      const post = await this.context.assertPostInteractable(query.postId, viewer);
      targetBranchId = post.branchId;
    } else {
      if (query.scope === 'TOAN_HO' && query.branchId !== undefined) {
        throw new BadRequestException(
          'Không được truyền branchId khi tìm ứng viên nhắc tên phạm vi Toàn họ (TOAN_HO)',
        );
      }
      if (query.branchId) {
        const branch = await this.prisma.branch.findUnique({
          where: { id: query.branchId },
          select: { id: true, clanId: true },
        });
        if (!branch || branch.clanId !== viewer.clanId) {
          throw new NotFoundException('Không tìm thấy chi phái trong dòng họ');
        }
        if (!viewer.isClanHead && !viewer.allowedBranchIds.includes(query.branchId)) {
          throw new ForbiddenException('Bạn không có quyền truy vấn thành viên thuộc chi khác');
        }
        targetBranchId = query.branchId;
      } else if (query.scope === 'TRONG_CHI') {
        targetBranchId = viewer.profile?.branchId ?? viewer.allowedBranchIds[0] ?? null;
        if (!targetBranchId) {
          return [];
        }
      }
    }

    const search = query.q?.trim();
    const now = new Date();
    const activeRoleFilterForBranch = (
      branchId: string,
    ): Prisma.RoleAssignmentListRelationFilter => ({
      some: {
        clanId: viewer.clanId,
        OR: [{ type: RoleType.CLAN_HEAD }, { type: RoleType.BRANCH_HEAD, branchId }],
        AND: [{ OR: [{ validTo: null }, { validTo: { gt: now } }] }],
      },
    });
    const whereClauses: Prisma.MemberProfileWhereInput[] = [
      {
        clanId: viewer.clanId,
        status: MemberStatus.ALIVE,
        ...(search ? { fullName: { contains: search, mode: 'insensitive' } } : {}),
      },
      {
        OR: [
          { account: { status: AccountStatus.ACTIVE } },
          { accountProfileLink: { account: { status: AccountStatus.ACTIVE } } },
        ],
      },
    ];
    if (targetBranchId) {
      whereClauses.push({
        OR: [
          { branchId: targetBranchId },
          { account: { roles: activeRoleFilterForBranch(targetBranchId) } },
          { accountProfileLink: { account: { roles: activeRoleFilterForBranch(targetBranchId) } } },
        ],
      });
    }

    const profiles = await this.prisma.memberProfile.findMany({
      where: { AND: whereClauses },
      orderBy: [{ fullName: 'asc' }, { generation: 'asc' }, { id: 'asc' }],
      take: Math.min(limit * 3, 60),
      select: {
        id: true,
        fullName: true,
        status: true,
        generation: true,
        branchId: true,
        branch: { select: { name: true } },
        portraitMedia: { select: SAFE_MEDIA_SELECT },
        privacy: { select: { avatarScope: true } },
        accountId: true,
        account: {
          select: {
            id: true,
            status: true,
            displayName: true,
            avatarMedia: { select: SAFE_MEDIA_SELECT },
            roles: {
              where: {
                clanId: viewer.clanId,
                OR: [{ validTo: null }, { validTo: { gt: now } }],
              },
              select: { type: true, clanId: true, branchId: true },
            },
          },
        },
        accountProfileLink: {
          select: {
            accountId: true,
            account: {
              select: {
                id: true,
                status: true,
                displayName: true,
                avatarMedia: { select: SAFE_MEDIA_SELECT },
                roles: {
                  where: {
                    clanId: viewer.clanId,
                    OR: [{ validTo: null }, { validTo: { gt: now } }],
                  },
                  select: { type: true, clanId: true, branchId: true },
                },
              },
            },
          },
        },
      },
    });

    const avatarCache = new Map<string, Promise<string | null>>();
    const avatarViewer = {
      user,
      clanId: viewer.clanId,
      isClanHead: viewer.isClanHead,
      viewerBranchId: viewer.profile?.branchId ?? null,
    };

    const candidates: MentionCandidateDto[] = [];
    const seenAccounts = new Set<string>();

    for (const profile of profiles) {
      if (candidates.length >= limit) break;
      const linkedAccount = profile.account ?? profile.accountProfileLink?.account ?? null;
      if (!linkedAccount || linkedAccount.status !== AccountStatus.ACTIVE) continue;
      if (linkedAccount.id === user.id || seenAccounts.has(linkedAccount.id)) continue;

      const activeRoles = linkedAccount.roles ?? [];
      if (
        !this.canProfileAccountViewPostScope(
          profile.branchId ?? null,
          viewer.clanId,
          targetBranchId,
          activeRoles,
        )
      ) {
        continue;
      }

      seenAccounts.add(linkedAccount.id);
      const avatarUrl = await this.context.resolveAuthorAvatarUrl(
        {
          id: linkedAccount.id,
          displayName: linkedAccount.displayName,
          avatarMedia: linkedAccount.avatarMedia,
          profile: {
            id: profile.id,
            accountId: linkedAccount.id,
            fullName: profile.fullName,
            status: profile.status,
            branchId: profile.branchId,
            generation: profile.generation,
            portraitMedia: profile.portraitMedia,
            privacy: profile.privacy,
          },
        },
        avatarViewer,
        avatarCache,
      );

      candidates.push({
        profileId: profile.id,
        accountId: linkedAccount.id,
        fullName: profile.fullName,
        generation: profile.generation ?? null,
        branchId: profile.branchId ?? null,
        branchName: profile.branch?.name ?? null,
        avatarUrl,
      });
    }

    return candidates;
  }
}
