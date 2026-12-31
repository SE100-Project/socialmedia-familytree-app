import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ContentStatus, MemberStatus, PostEmbedType, Prisma } from '@prisma/client';
import { ANONYMOUS_MEMBER_NAME, loadMemberNames } from '../common/member-names';
import {
  resolveEffectiveEventOccurrence,
  resolveEventDisplayFields,
} from '../events/event-display.helper';
import { getCampaignProgress, toMoneyNumber } from '../funds/fund-ledger';
import { getTodayVietnamDateKey } from '../genealogy/genealogy.helpers';
import { PostVisibilityTarget } from '../notifications/post-visibility.helper';
import { PrismaService } from '../prisma/prisma.service';
import { resolveCategoryLabel, ShareTargetTypeDto } from './dto';
import {
  ANONYMOUS_AUTHOR_NAME,
  AvatarViewerContext,
  DbClient,
  FeedContextService,
  FeedViewerScope,
  isSystemGeneratedEmbed,
  MentionHydrator,
  resolveSafeSystemMemorialContent,
  resolveStoredShareTargetType as resolveStoredShareTargetTypeHelper,
  SAFE_AUTHOR_SELECT,
  UUID_REGEX,
} from './feed-context.service';

const MAX_EMBED_PAYLOAD_BYTES = 8192;
const MAX_SHARE_QUOTE_LENGTH = 500;
const MAX_HONORED_CONTRIBUTORS_PER_CAMPAIGN = 20;

/**
 * Provider chuyên trách xác thực, chuẩn hóa và tải mới (`hydrate`) nội dung nhúng `embedPayload`
 * cho 5 loại khung bài viết dùng chung (`NORMAL`, `MEMORIAL`, `EVENT`, `FUNDRAISING`, `SHARE`).
 */
@Injectable()
export class FeedEmbedService {
  private readonly logger = new Logger(FeedEmbedService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly context: FeedContextService,
  ) {}

  assertUuidField(payload: Record<string, unknown>, fieldName: string, label: string): string {
    const value = payload[fieldName];
    if (typeof value !== 'string' || !UUID_REGEX.test(value.trim())) {
      throw new BadRequestException(`embedPayload.${fieldName} (${label}) phải là UUID hợp lệ`);
    }
    return value.trim();
  }

  assertAllowedEmbedKeys(
    payload: Record<string, unknown>,
    allowedKeys: readonly string[],
    embedType: PostEmbedType,
  ): void {
    const disallowed = Object.keys(payload).filter((key) => !allowedKeys.includes(key));
    if (disallowed.length > 0) {
      throw new BadRequestException(
        `embedPayload cho ${embedType} chứa trường không được phép: ${disallowed.join(', ')}`,
      );
    }
  }

  readStoredEmbedObject(raw: Prisma.JsonValue | null | undefined): Record<string, unknown> | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return null;
    }
    return raw as Record<string, unknown>;
  }

  readStoredUuid(raw: Record<string, unknown> | null, fieldName: string): string | null {
    const value = raw?.[fieldName];
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return UUID_REGEX.test(trimmed) ? trimmed : null;
  }

  resolveStoredShareTargetType(raw: Record<string, unknown> | null): ShareTargetTypeDto {
    return resolveStoredShareTargetTypeHelper(raw);
  }

  /**
   * Nạp live tiến độ tổng hợp (`raisedAmount`, `contributionCount`) từ sổ quỹ (`getCampaignProgress`)
   * theo lô 1 truy vấn/trang để luôn khớp sau khi duyệt đóng góp hoặc đảo bút toán (`reversesId`).
   * Trả `null` (kèm ghi log cảnh báo) nếu truy vấn lỗi/tràn số để caller phân biệt lỗi DB với đợt thực sự 0đ.
   */
  private async loadLiveCampaignProgress(
    campaignIds: readonly string[],
  ): Promise<Map<string, { raisedAmount: number; contributionCount: number }> | null> {
    const result = new Map<string, { raisedAmount: number; contributionCount: number }>();
    if (campaignIds.length === 0 || typeof this.prisma.$queryRaw !== 'function') {
      return result;
    }
    try {
      const progressMap = await getCampaignProgress(this.prisma, campaignIds);
      for (const [id, entry] of progressMap.entries()) {
        result.set(id, {
          raisedAmount: toMoneyNumber(entry.raisedAmount),
          contributionCount: entry.contributionCount,
        });
      }
      return result;
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(
        `Không thể nạp live tiến độ đợt huy động (count=${campaignIds.length}): ${message}`,
      );
      return null;
    }
  }

  /**
   * Nạp live danh sách vinh danh (`FR-36`, `BR-13`) theo lô có giới hạn từ DB:
   * - Dùng SQL CTE (`GROUP BY` + `ROW_NUMBER() OVER (PARTITION BY "campaignId") <= 20`) và lọc `f."clanId" = clanId`
   *   để tránh kéo không giới hạn các lượt đóng góp vào RAM khi đợt lớn (NFR-03).
   * - Chỉ lấy `ContributionRequest` `APPROVED`, `honorConsent = true`, và giao dịch `INCOME` chưa bị đảo (`NOT EXISTS`).
   * - Dùng `loadMemberNames` để tự động loại/che hồ sơ đã `REMOVED` ngay khi đọc (không lưu cứng trong JSONB hay `Post.content`).
   * - Giữ nguyên mảng `string[]` (không gộp theo tên) vì CTE đã `DISTINCT` theo `requesterId`, tránh gộp nhầm 2 người trùng họ tên.
   * - Trả `null` (kèm ghi log cảnh báo) nếu truy vấn lỗi để phân biệt lỗi DB với danh sách vinh danh thực sự rỗng.
   */
  private async loadLiveCampaignHonors(
    clanId: string,
    campaignIds: readonly string[],
  ): Promise<Map<string, string[]> | null> {
    const result = new Map<string, string[]>();
    if (campaignIds.length === 0 || typeof this.prisma.$queryRaw !== 'function') {
      return result;
    }
    try {
      const rows = await this.prisma.$queryRaw<Array<{ campaignId: string; requesterId: string }>>(
        Prisma.sql`
          WITH distinct_honors AS (
            SELECT
              cr."campaignId",
              cr."requesterId",
              MAX(cr."createdAt") AS "latestCreatedAt"
            FROM "ContributionRequest" cr
            INNER JOIN "Campaign" c ON c."id" = cr."campaignId"
            INNER JOIN "Fund" f ON f."id" = c."fundId"
            INNER JOIN "FundTransaction" ft ON ft."contributionRequestId" = cr."id"
            WHERE cr."campaignId" = ANY(${[...campaignIds]}::text[])
              AND f."clanId" = ${clanId}
              AND cr."status" = 'APPROVED'::"RequestStatus"
              AND cr."honorConsent" = TRUE
              AND ft."type" = 'INCOME'::"TransactionType"
              AND NOT EXISTS (
                SELECT 1 FROM "FundTransaction" rv WHERE rv."reversesId" = ft."id"
              )
            GROUP BY cr."campaignId", cr."requesterId"
          ),
          ranked_honors AS (
            SELECT
              "campaignId",
              "requesterId",
              ROW_NUMBER() OVER (
                PARTITION BY "campaignId"
                ORDER BY "latestCreatedAt" DESC, "requesterId" ASC
              ) AS "rn"
            FROM distinct_honors
          )
          SELECT "campaignId", "requesterId"
          FROM ranked_honors
          WHERE "rn" <= ${MAX_HONORED_CONTRIBUTORS_PER_CAMPAIGN}
          ORDER BY "campaignId" ASC, "rn" ASC
        `,
      );
      if (
        rows.length === 0 ||
        typeof this.prisma.accountProfileLink?.findMany !== 'function' ||
        typeof this.prisma.memberProfile?.findMany !== 'function'
      ) {
        return result;
      }
      const names = await loadMemberNames(
        this.prisma,
        clanId,
        rows.map((r) => r.requesterId),
      );
      for (const row of rows) {
        const displayName = names.get(row.requesterId)?.trim();
        if (!displayName || displayName === ANONYMOUS_MEMBER_NAME) {
          continue;
        }
        let bucket = result.get(row.campaignId);
        if (!bucket) {
          bucket = [];
          result.set(row.campaignId, bucket);
        }
        if (bucket.length < MAX_HONORED_CONTRIBUTORS_PER_CAMPAIGN) {
          bucket.push(displayName);
        }
      }
      return result;
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(
        `Không thể nạp live danh sách vinh danh đợt huy động (clanId=${clanId}, count=${campaignIds.length}): ${message}`,
      );
      return null;
    }
  }

  /**
   * Nạp dữ liệu hiển thị cho `embedPayload` trực tiếp từ bản ghi gốc tại thời điểm đọc (`createPost` / `listPosts`).
   * - Tuyệt đối không trả lại nguyên JSON do client từng gửi (chống giả mạo nội dung/thông tin tài khoản quỹ).
   * - Tự động ẩn/che nếu hồ sơ tưởng niệm chuyển sang `REMOVED` (BR-13 Khuyết danh), sự kiện bị hủy,
   *   bài viết gốc bị ẩn/xóa (`HIDDEN` / `DELETED`) hoặc nằm ngoài phạm vi chi của người xem.
   */
  async hydrateEmbedPayloads(
    posts: ReadonlyArray<{
      id: string;
      branchId?: string | null;
      embedType?: PostEmbedType;
      embedPayload?: Prisma.JsonValue | null;
    }>,
    viewer: FeedViewerScope,
    hydrateMentions: MentionHydrator,
    avatarCache?: Map<string, Promise<string | null>>,
    avatarViewer?: AvatarViewerContext,
  ): Promise<Map<string, Record<string, unknown> | null>> {
    const result = new Map<string, Record<string, unknown> | null>();
    const memorialProfileIds = new Set<string>();
    const eventIds = new Set<string>();
    const campaignIds = new Set<string>();
    const sharedPostIds = new Set<string>();

    const parsedByPostId = new Map<
      string,
      { embedType: PostEmbedType; raw: Record<string, unknown> | null }
    >();

    for (const post of posts) {
      const embedType = post.embedType ?? PostEmbedType.NORMAL;
      const raw = this.readStoredEmbedObject(post.embedPayload);
      parsedByPostId.set(post.id, { embedType, raw });

      if (embedType === PostEmbedType.MEMORIAL) {
        const profileId = this.readStoredUuid(raw, 'profileId');
        if (profileId) memorialProfileIds.add(profileId);
        const linkedEventId = this.readStoredUuid(raw, 'eventId');
        if (linkedEventId) eventIds.add(linkedEventId);
      } else if (embedType === PostEmbedType.EVENT) {
        const eventId = this.readStoredUuid(raw, 'eventId');
        if (eventId) eventIds.add(eventId);
      } else if (embedType === PostEmbedType.FUNDRAISING) {
        const campaignId = this.readStoredUuid(raw, 'campaignId');
        if (campaignId) campaignIds.add(campaignId);
      } else if (embedType === PostEmbedType.SHARE) {
        const shareKind = this.resolveStoredShareTargetType(raw);
        if (shareKind === 'POST') {
          const targetPostId = this.readStoredUuid(raw, 'targetPostId');
          if (targetPostId) sharedPostIds.add(targetPostId);
        } else if (shareKind === 'PROFILE') {
          const targetProfileId = this.readStoredUuid(raw, 'targetProfileId');
          if (targetProfileId) memorialProfileIds.add(targetProfileId);
        } else if (shareKind === 'EVENT') {
          const targetEventId = this.readStoredUuid(raw, 'targetEventId');
          if (targetEventId) eventIds.add(targetEventId);
        } else if (shareKind === 'FUNDRAISING') {
          const targetCampaignId = this.readStoredUuid(raw, 'targetCampaignId');
          if (targetCampaignId) campaignIds.add(targetCampaignId);
        }
      }
    }

    if (
      memorialProfileIds.size === 0 &&
      eventIds.size === 0 &&
      campaignIds.size === 0 &&
      sharedPostIds.size === 0
    ) {
      for (const post of posts) {
        result.set(post.id, null);
      }
      return result;
    }

    const [profiles, events, campaigns, sharedPosts] = await Promise.all([
      memorialProfileIds.size > 0
        ? this.prisma.memberProfile.findMany({
            where: { id: { in: Array.from(memorialProfileIds) }, clanId: viewer.clanId },
            select: {
              id: true,
              fullName: true,
              status: true,
              generation: true,
              branchId: true,
              deathDate: true,
              deathCalendar: true,
              branch: { select: { name: true } },
            },
          })
        : Promise.resolve([]),
      eventIds.size > 0
        ? this.prisma.event.findMany({
            where: { id: { in: Array.from(eventIds) }, clanId: viewer.clanId },
            select: {
              id: true,
              clanId: true,
              branchId: true,
              sourceProfileId: true,
              title: true,
              description: true,
              location: true,
              calendar: true,
              originalDate: true,
              solarDate: true,
              recurringYearly: true,
              cancelled: true,
              branch: { select: { name: true } },
            },
          })
        : Promise.resolve([]),
      campaignIds.size > 0
        ? this.prisma.campaign.findMany({
            where: { id: { in: Array.from(campaignIds) }, fund: { clanId: viewer.clanId } },
            select: {
              id: true,
              name: true,
              purpose: true,
              targetAmount: true,
              startAt: true,
              endAt: true,
              closedAt: true,
              fund: {
                select: {
                  id: true,
                  clanId: true,
                  branchId: true,
                  scope: true,
                  name: true,
                  branch: { select: { name: true } },
                },
              },
            },
          })
        : Promise.resolve([]),
      sharedPostIds.size > 0
        ? this.prisma.post.findMany({
            where: { id: { in: Array.from(sharedPostIds) }, clanId: viewer.clanId },
            select: {
              id: true,
              clanId: true,
              branchId: true,
              category: true,
              status: true,
              authorId: true,
              content: true,
              embedType: true,
              embedPayload: true,
              createdAt: true,
              branch: { select: { name: true } },
              author: { select: SAFE_AUTHOR_SELECT },
            },
          })
        : Promise.resolve([]),
    ]);

    const profileMap = new Map(profiles.map((p) => [p.id, p]));
    const eventMap = new Map(events.map((e) => [e.id, e]));
    const campaignMap = new Map(campaigns.map((c) => [c.id, c]));
    const sharedPostMap = new Map(sharedPosts.map((p) => [p.id, p]));

    // BR-13: Lọc & che token nhắc tên `@[Họ Tên](profileId)` trong cả nội dung bài gốc được chia sẻ
    // lẫn `embedPayload.quote` để không rò rỉ tên thật / UUID của hồ sơ đã chuyển sang `REMOVED`.
    const publishedSharedPosts = sharedPosts.filter((p) => p.status === ContentStatus.PUBLISHED);
    const shareQuoteItems: Array<{ id: string; content: string; branchId: string | null }> = [];
    for (const post of posts) {
      const parsed = parsedByPostId.get(post.id);
      if (parsed?.embedType === PostEmbedType.SHARE && parsed.raw) {
        const rawQuote = parsed.raw.quote;
        if (typeof rawQuote === 'string' && rawQuote.trim().length > 0) {
          shareQuoteItems.push({
            id: post.id,
            content: rawQuote.trim().slice(0, MAX_SHARE_QUOTE_LENGTH),
            branchId: post.branchId ?? null,
          });
        }
      }
    }
    const [sharedPostMentions, shareQuoteMentions] = await Promise.all([
      hydrateMentions(publishedSharedPosts, viewer.clanId),
      hydrateMentions(shareQuoteItems, viewer.clanId),
    ]);

    // BR-13: Tải trạng thái hồ sơ nguồn của các lịch giỗ gắn vào bài viết (và bài chia sẻ trỏ tới
    // bài lịch giỗ hệ thống) để che tên thật nếu đã REMOVED.
    const missingSharedMemorialProfileIds: string[] = [];
    const missingSharedMemorialEventIds: string[] = [];
    for (const shared of publishedSharedPosts) {
      if (
        shared.embedType !== PostEmbedType.MEMORIAL ||
        !isSystemGeneratedEmbed(shared.embedPayload)
      ) {
        continue;
      }
      const sharedRaw = this.readStoredEmbedObject(shared.embedPayload);
      const sharedProfileId = this.readStoredUuid(sharedRaw, 'profileId');
      if (sharedProfileId && !profileMap.has(sharedProfileId)) {
        missingSharedMemorialProfileIds.push(sharedProfileId);
      }
      const sharedEventId = this.readStoredUuid(sharedRaw, 'eventId');
      if (sharedEventId && !eventMap.has(sharedEventId)) {
        missingSharedMemorialEventIds.push(sharedEventId);
      }
    }

    const missingEventSourceProfileIds = events
      .map((e) => e.sourceProfileId)
      .filter(
        (id): id is string => typeof id === 'string' && id.length > 0 && !profileMap.has(id),
      );
    const missingProfileIds = Array.from(
      new Set([...missingEventSourceProfileIds, ...missingSharedMemorialProfileIds]),
    );
    const uniqueMissingSharedEventIds = Array.from(new Set(missingSharedMemorialEventIds));

    const eventSourceStatusMap = new Map<string, { fullName: string; status: MemberStatus }>();
    for (const p of profiles) {
      eventSourceStatusMap.set(p.id, { fullName: p.fullName, status: p.status });
    }
    const eventMetaMap = new Map<
      string,
      { branchId: string | null; cancelled: boolean; sourceProfileId: string | null }
    >();
    for (const e of events) {
      eventMetaMap.set(e.id, {
        branchId: e.branchId,
        cancelled: e.cancelled,
        sourceProfileId: e.sourceProfileId,
      });
    }

    const [extraProfiles, extraSharedEvents] = await Promise.all([
      missingProfileIds.length > 0
        ? this.prisma.memberProfile.findMany({
            where: { id: { in: missingProfileIds }, clanId: viewer.clanId },
            select: { id: true, fullName: true, status: true },
          })
        : Promise.resolve([]),
      uniqueMissingSharedEventIds.length > 0
        ? this.prisma.event.findMany({
            where: { id: { in: uniqueMissingSharedEventIds }, clanId: viewer.clanId },
            select: { id: true, branchId: true, cancelled: true, sourceProfileId: true },
          })
        : Promise.resolve([]),
    ]);
    for (const p of extraProfiles) {
      eventSourceStatusMap.set(p.id, { fullName: p.fullName, status: p.status });
    }
    const extraSharedEventProfileIds: string[] = [];
    for (const e of extraSharedEvents) {
      eventMetaMap.set(e.id, {
        branchId: e.branchId,
        cancelled: e.cancelled,
        sourceProfileId: e.sourceProfileId,
      });
      if (e.sourceProfileId && !eventSourceStatusMap.has(e.sourceProfileId)) {
        extraSharedEventProfileIds.push(e.sourceProfileId);
      }
    }
    if (extraSharedEventProfileIds.length > 0) {
      const moreProfiles = await this.prisma.memberProfile.findMany({
        where: { id: { in: Array.from(new Set(extraSharedEventProfileIds)) }, clanId: viewer.clanId },
        select: { id: true, fullName: true, status: true },
      });
      for (const p of moreProfiles) {
        eventSourceStatusMap.set(p.id, { fullName: p.fullName, status: p.status });
      }
    }
    const todayDateKey = getTodayVietnamDateKey();

    const canViewBranch = (branchId: string | null) =>
      !branchId || viewer.isClanHead || viewer.allowedBranchIds.includes(branchId);

    const visibleCampaignIds = campaigns
      .filter((c) => Boolean(c.fund && canViewBranch(c.fund.branchId ?? null)))
      .map((c) => c.id);
    const [campaignProgressMap, campaignHonorsMap] = await Promise.all([
      this.loadLiveCampaignProgress(visibleCampaignIds),
      this.loadLiveCampaignHonors(viewer.clanId, visibleCampaignIds),
    ]);

    for (const post of posts) {
      const parsed = parsedByPostId.get(post.id);
      if (!parsed || parsed.embedType === PostEmbedType.NORMAL || !parsed.raw) {
        result.set(post.id, null);
        continue;
      }

      switch (parsed.embedType) {
        case PostEmbedType.MEMORIAL: {
          const isSystemCard = isSystemGeneratedEmbed(post.embedPayload);
          const profileId = this.readStoredUuid(parsed.raw, 'profileId');
          const linkedEventId = this.readStoredUuid(parsed.raw, 'eventId');
          const linkedEvent = linkedEventId ? eventMap.get(linkedEventId) : undefined;
          if (!profileId) {
            result.set(post.id, null);
            break;
          }
          const profile = profileMap.get(profileId);
          if (!profile) {
            result.set(post.id, {
              profileId,
              systemGenerated: isSystemCard,
              ...(linkedEventId
                ? {
                    eventId: linkedEventId,
                    cancelled: Boolean(
                      linkedEvent?.cancelled && canViewBranch(linkedEvent.branchId),
                    ),
                    title: null,
                    lunarDate: null,
                    fallbackRule: null,
                  }
                : {}),
              available: false,
              isAnonymous: false,
              fullName: null,
              status: null,
              generation: null,
              branchId: null,
              branchName: null,
              deathDate: null,
              deathCalendar: null,
            });
            break;
          }
          if (profile.status === MemberStatus.REMOVED) {
            result.set(post.id, {
              profileId: null,
              systemGenerated: isSystemCard,
              ...(linkedEventId
                ? {
                    eventId: linkedEventId,
                    cancelled: Boolean(
                      linkedEvent?.cancelled && canViewBranch(linkedEvent.branchId),
                    ),
                    title: null,
                    lunarDate: null,
                    fallbackRule: null,
                  }
                : {}),
              available: false,
              isAnonymous: true,
              fullName: ANONYMOUS_AUTHOR_NAME,
              status: MemberStatus.REMOVED,
              generation: null,
              branchId: null,
              branchName: null,
              deathDate: null,
              deathCalendar: null,
            });
            break;
          }
          if (linkedEventId) {
            const canSeeLinkedEvent = Boolean(linkedEvent && canViewBranch(linkedEvent.branchId));
            if (!linkedEvent || !canSeeLinkedEvent || linkedEvent.cancelled) {
              const showProfileMeta = Boolean(linkedEvent?.cancelled && canSeeLinkedEvent);
              result.set(post.id, {
                profileId: showProfileMeta ? profile.id : null,
                systemGenerated: isSystemCard,
                eventId: linkedEventId,
                available: false,
                cancelled: showProfileMeta,
                isAnonymous: false,
                title: showProfileMeta ? linkedEvent!.title : null,
                lunarDate: null,
                fallbackRule: null,
                fullName: showProfileMeta ? profile.fullName : null,
                status: showProfileMeta ? profile.status : null,
                generation: showProfileMeta ? (profile.generation ?? null) : null,
                branchId: showProfileMeta ? (profile.branchId ?? null) : null,
                branchName: showProfileMeta ? (profile.branch?.name ?? null) : null,
                deathDate:
                  showProfileMeta && profile.deathDate
                    ? profile.deathDate.toISOString().slice(0, 10)
                    : null,
                deathCalendar: showProfileMeta ? (profile.deathCalendar ?? null) : null,
              });
              break;
            }
            const display = resolveEventDisplayFields(
              {
                title: linkedEvent.title,
                description: linkedEvent.description ?? null,
                sourceProfileId: linkedEvent.sourceProfileId ?? null,
              },
              {
                displayName: profile.fullName,
                isRemoved: false,
              },
            );
            const effectiveOccurrence = resolveEffectiveEventOccurrence(linkedEvent, todayDateKey);
            result.set(post.id, {
              profileId: profile.id,
              systemGenerated: isSystemCard,
              eventId: linkedEvent.id,
              available: true,
              cancelled: false,
              isAnonymous: false,
              title: display.title,
              fullName: profile.fullName,
              status: profile.status,
              generation: profile.generation ?? null,
              branchId: profile.branchId ?? null,
              branchName: profile.branch?.name ?? null,
              deathDate: profile.deathDate ? profile.deathDate.toISOString().slice(0, 10) : null,
              deathCalendar: profile.deathCalendar ?? null,
              calendar: linkedEvent.calendar,
              originalDate: linkedEvent.originalDate,
              solarDate:
                effectiveOccurrence?.solarDate ??
                (linkedEvent.solarDate ? linkedEvent.solarDate.toISOString().slice(0, 10) : null),
              lunarDate: effectiveOccurrence?.lunarDate ?? null,
              fallbackRule: effectiveOccurrence?.fallbackRule ?? null,
              location: linkedEvent.location ?? null,
              recurringYearly: linkedEvent.recurringYearly,
            });
            break;
          }
          result.set(post.id, {
            profileId: profile.id,
            systemGenerated: isSystemCard,
            available: true,
            isAnonymous: false,
            fullName: profile.fullName,
            status: profile.status,
            generation: profile.generation ?? null,
            branchId: profile.branchId ?? null,
            branchName: profile.branch?.name ?? null,
            deathDate: profile.deathDate ? profile.deathDate.toISOString().slice(0, 10) : null,
            deathCalendar: profile.deathCalendar ?? null,
          });
          break;
        }

        case PostEmbedType.EVENT: {
          const isSystemCard = isSystemGeneratedEmbed(post.embedPayload);
          const eventId = this.readStoredUuid(parsed.raw, 'eventId');
          if (!eventId) {
            result.set(post.id, null);
            break;
          }
          const event = eventMap.get(eventId);
          if (!event || !canViewBranch(event.branchId) || event.cancelled) {
            result.set(post.id, {
              eventId,
              systemGenerated: isSystemCard,
              available: false,
              cancelled: Boolean(event?.cancelled && canViewBranch(event.branchId)),
              title: null,
              description: null,
              location: null,
              calendar: null,
              originalDate: null,
              solarDate: null,
              lunarDate: null,
              fallbackRule: null,
              recurringYearly: false,
              branchId: null,
              branchName: null,
            });
            break;
          }
          const sourceProfile = event.sourceProfileId
            ? eventSourceStatusMap.get(event.sourceProfileId)
            : undefined;
          const display = resolveEventDisplayFields(
            {
              title: event.title,
              description: event.description ?? null,
              sourceProfileId: event.sourceProfileId ?? null,
            },
            sourceProfile
              ? {
                  displayName: sourceProfile.fullName,
                  isRemoved: sourceProfile.status === MemberStatus.REMOVED,
                }
              : null,
          );
          const effectiveOccurrence = resolveEffectiveEventOccurrence(event, todayDateKey);
          result.set(post.id, {
            eventId: event.id,
            systemGenerated: isSystemCard,
            available: true,
            cancelled: false,
            title: display.title,
            description: display.description,
            location: event.location ?? null,
            calendar: event.calendar,
            originalDate: event.originalDate,
            solarDate:
              effectiveOccurrence?.solarDate ??
              (event.solarDate ? event.solarDate.toISOString().slice(0, 10) : null),
            lunarDate: effectiveOccurrence?.lunarDate ?? null,
            fallbackRule: effectiveOccurrence?.fallbackRule ?? null,
            recurringYearly: event.recurringYearly,
            branchId: event.branchId ?? null,
            branchName: event.branch?.name ?? null,
          });
          break;
        }

        case PostEmbedType.FUNDRAISING: {
          const campaignId = this.readStoredUuid(parsed.raw, 'campaignId');
          if (!campaignId) {
            result.set(post.id, null);
            break;
          }
          const isSystemCard = isSystemGeneratedEmbed(post.embedPayload);
          const rawTargetAmount = parsed.raw.targetAmount;
          const storedTargetAmount =
            typeof rawTargetAmount === 'number' &&
            Number.isFinite(rawTargetAmount) &&
            rawTargetAmount > 0
              ? rawTargetAmount
              : null;
          const campaign = campaignMap.get(campaignId);
          const fundBranchId = campaign?.fund?.branchId ?? null;
          const liveTargetAmount =
            campaign?.targetAmount !== null && campaign?.targetAmount !== undefined
              ? Number(campaign.targetAmount)
              : null;
          const targetAmount = isSystemCard
            ? liveTargetAmount
            : (storedTargetAmount ?? liveTargetAmount);
          if (!campaign || !campaign.fund || !canViewBranch(fundBranchId)) {
            result.set(post.id, {
              campaignId,
              systemGenerated: isSystemCard,
              available: false,
              name: null,
              purpose: null,
              startAt: null,
              endAt: null,
              closedAt: null,
              isClosed: false,
              fundId: null,
              fundName: null,
              fundScope: null,
              branchId: null,
              branchName: null,
              targetAmount: isSystemCard ? null : targetAmount,
              raisedAmount: null,
              contributionCount: null,
              honoredContributors: [],
            });
            break;
          }
          const progress = campaignProgressMap?.get(campaign.id);
          result.set(post.id, {
            campaignId: campaign.id,
            systemGenerated: isSystemCard,
            available: true,
            name: campaign.name,
            purpose: campaign.purpose ?? null,
            startAt: campaign.startAt ? campaign.startAt.toISOString() : null,
            endAt: campaign.endAt ? campaign.endAt.toISOString() : null,
            closedAt: campaign.closedAt ? campaign.closedAt.toISOString() : null,
            isClosed: Boolean(campaign.closedAt),
            fundId: campaign.fund.id,
            fundName: campaign.fund.name,
            fundScope: campaign.fund.scope,
            branchId: fundBranchId,
            branchName: campaign.fund.branch?.name ?? null,
            targetAmount,
            raisedAmount: campaignProgressMap === null ? null : (progress?.raisedAmount ?? 0),
            contributionCount:
              campaignProgressMap === null ? null : (progress?.contributionCount ?? 0),
            honoredContributors:
              campaignHonorsMap === null ? null : (campaignHonorsMap.get(campaign.id) ?? []),
          });
          break;
        }

        case PostEmbedType.SHARE: {
          const shareKind = this.resolveStoredShareTargetType(parsed.raw);
          const rawQuote = parsed.raw.quote;
          const trimmedQuote =
            typeof rawQuote === 'string' && rawQuote.trim().length > 0
              ? rawQuote.trim().slice(0, MAX_SHARE_QUOTE_LENGTH)
              : null;
          const quote = trimmedQuote
            ? (shareQuoteMentions.get(post.id)?.content ?? trimmedQuote)
            : null;

          if (shareKind === 'PROFILE') {
            const targetProfileId = this.readStoredUuid(parsed.raw, 'targetProfileId');
            if (!targetProfileId) {
              result.set(post.id, null);
              break;
            }
            const profile = profileMap.get(targetProfileId);
            if (!profile) {
              result.set(post.id, {
                targetType: 'PROFILE',
                targetProfileId,
                available: false,
                unavailableReason: 'NOT_FOUND',
                isAnonymous: false,
                fullName: null,
                status: null,
                generation: null,
                branchId: null,
                branchName: null,
              });
              break;
            }
            if (!canViewBranch(profile.branchId)) {
              result.set(post.id, {
                targetType: 'PROFILE',
                targetProfileId,
                available: false,
                unavailableReason: 'FORBIDDEN',
                isAnonymous: false,
                fullName: null,
                status: null,
                generation: null,
                branchId: null,
                branchName: null,
              });
              break;
            }
            if (profile.status === MemberStatus.REMOVED) {
              result.set(post.id, {
                targetType: 'PROFILE',
                targetProfileId: null,
                available: false,
                unavailableReason: 'PROFILE_REMOVED',
                isAnonymous: true,
                fullName: ANONYMOUS_AUTHOR_NAME,
                status: MemberStatus.REMOVED,
                generation: null,
                branchId: null,
                branchName: null,
              });
              break;
            }
            result.set(post.id, {
              targetType: 'PROFILE',
              targetProfileId: profile.id,
              available: true,
              isAnonymous: false,
              fullName: profile.fullName,
              status: profile.status,
              generation: profile.generation ?? null,
              branchId: profile.branchId ?? null,
              branchName: profile.branch?.name ?? null,
            });
            break;
          }

          if (shareKind === 'EVENT') {
            const targetEventId = this.readStoredUuid(parsed.raw, 'targetEventId');
            if (!targetEventId) {
              result.set(post.id, null);
              break;
            }
            const event = eventMap.get(targetEventId);
            if (!event || !canViewBranch(event.branchId) || event.cancelled) {
              result.set(post.id, {
                targetType: 'EVENT',
                targetEventId,
                available: false,
                unavailableReason: !event
                  ? 'NOT_FOUND'
                  : !canViewBranch(event.branchId)
                    ? 'FORBIDDEN'
                    : 'CANCELLED',
                cancelled: Boolean(event?.cancelled && canViewBranch(event.branchId)),
                title: null,
                description: null,
                location: null,
                calendar: null,
                originalDate: null,
                solarDate: null,
                lunarDate: null,
                fallbackRule: null,
                recurringYearly: false,
                branchId: null,
                branchName: null,
              });
              break;
            }
            const sourceProfile = event.sourceProfileId
              ? eventSourceStatusMap.get(event.sourceProfileId)
              : undefined;
            const display = resolveEventDisplayFields(
              {
                title: event.title,
                description: event.description ?? null,
                sourceProfileId: event.sourceProfileId ?? null,
              },
              sourceProfile
                ? {
                    displayName: sourceProfile.fullName,
                    isRemoved: sourceProfile.status === MemberStatus.REMOVED,
                  }
                : null,
            );
            const effectiveOccurrence = resolveEffectiveEventOccurrence(event, todayDateKey);
            result.set(post.id, {
              targetType: 'EVENT',
              targetEventId: event.id,
              available: true,
              cancelled: false,
              title: display.title,
              description: display.description,
              location: event.location ?? null,
              calendar: event.calendar,
              originalDate: event.originalDate,
              solarDate:
                effectiveOccurrence?.solarDate ??
                (event.solarDate ? event.solarDate.toISOString().slice(0, 10) : null),
              lunarDate: effectiveOccurrence?.lunarDate ?? null,
              fallbackRule: effectiveOccurrence?.fallbackRule ?? null,
              recurringYearly: event.recurringYearly,
              branchId: event.branchId ?? null,
              branchName: event.branch?.name ?? null,
            });
            break;
          }

          if (shareKind === 'FUNDRAISING') {
            const targetCampaignId = this.readStoredUuid(parsed.raw, 'targetCampaignId');
            if (!targetCampaignId) {
              result.set(post.id, null);
              break;
            }
            const campaign = campaignMap.get(targetCampaignId);
            const fundBranchId = campaign?.fund?.branchId ?? null;
            if (!campaign || !campaign.fund || !canViewBranch(fundBranchId)) {
              result.set(post.id, {
                targetType: 'FUNDRAISING',
                targetCampaignId,
                available: false,
                unavailableReason: !campaign || !campaign.fund ? 'NOT_FOUND' : 'FORBIDDEN',
                name: null,
                purpose: null,
                targetAmount: null,
                startAt: null,
                endAt: null,
                closedAt: null,
                isClosed: false,
                fundId: null,
                fundName: null,
                fundScope: null,
                branchId: null,
                branchName: null,
                raisedAmount: null,
                contributionCount: null,
                honoredContributors: [],
              });
              break;
            }
            const shareProgress = campaignProgressMap?.get(campaign.id);
            result.set(post.id, {
              targetType: 'FUNDRAISING',
              targetCampaignId: campaign.id,
              available: true,
              name: campaign.name,
              purpose: campaign.purpose ?? null,
              targetAmount:
                campaign.targetAmount !== null && campaign.targetAmount !== undefined
                  ? Number(campaign.targetAmount)
                  : null,
              raisedAmount:
                campaignProgressMap === null ? null : (shareProgress?.raisedAmount ?? 0),
              contributionCount:
                campaignProgressMap === null ? null : (shareProgress?.contributionCount ?? 0),
              honoredContributors:
                campaignHonorsMap === null ? null : (campaignHonorsMap.get(campaign.id) ?? []),
              startAt: campaign.startAt ? campaign.startAt.toISOString() : null,
              endAt: campaign.endAt ? campaign.endAt.toISOString() : null,
              closedAt: campaign.closedAt ? campaign.closedAt.toISOString() : null,
              isClosed: Boolean(campaign.closedAt),
              fundId: campaign.fund.id,
              fundName: campaign.fund.name,
              fundScope: campaign.fund.scope,
              branchId: fundBranchId,
              branchName: campaign.fund.branch?.name ?? null,
            });
            break;
          }

          const targetPostId = this.readStoredUuid(parsed.raw, 'targetPostId');
          if (!targetPostId) {
            result.set(post.id, null);
            break;
          }
          const isExplicitPostShare = parsed.raw.targetType === 'POST';
          const shared = sharedPostMap.get(targetPostId);
          if (
            !shared ||
            !canViewBranch(shared.branchId) ||
            shared.status !== ContentStatus.PUBLISHED
          ) {
            const unavailableReason = !shared
              ? 'NOT_FOUND'
              : !canViewBranch(shared.branchId)
                ? 'FORBIDDEN'
                : shared.status === ContentStatus.HIDDEN
                  ? 'HIDDEN'
                  : 'DELETED';
            result.set(post.id, {
              ...(isExplicitPostShare ? { targetType: 'POST', unavailableReason } : {}),
              targetPostId,
              available: false,
              ...(quote ? { quote } : {}),
              content: null,
              category: null,
              categoryLabel: null,
              scope: null,
              branchId: null,
              branchName: null,
              authorId: null,
              authorName: null,
              author: null,
              createdAt: null,
            });
            break;
          }
          const sharedAvatarUrl = await this.context.resolveAuthorAvatarUrl(
            shared.author,
            avatarViewer,
            avatarCache,
          );
          const safeAuthor = this.context.mapSafeAuthor(
            shared.authorId,
            shared.author,
            sharedAvatarUrl,
          );
          const sharedMentionData = sharedPostMentions.get(shared.id);
          const sharedRawEmbed = this.readStoredEmbedObject(shared.embedPayload);
          let isSharedMemorialRemoved = false;
          let isSharedMemorialCancelled = false;
          if (
            shared.embedType === PostEmbedType.MEMORIAL &&
            isSystemGeneratedEmbed(shared.embedPayload)
          ) {
            const sharedEventId = this.readStoredUuid(sharedRawEmbed, 'eventId');
            const sharedEventMeta = sharedEventId ? eventMetaMap.get(sharedEventId) : undefined;
            const sharedProfileId =
              this.readStoredUuid(sharedRawEmbed, 'profileId') ??
              sharedEventMeta?.sourceProfileId ??
              null;
            isSharedMemorialRemoved = Boolean(
              sharedProfileId &&
              eventSourceStatusMap.get(sharedProfileId)?.status === MemberStatus.REMOVED,
            );
            isSharedMemorialCancelled =
              sharedEventMeta && canViewBranch(sharedEventMeta.branchId)
                ? sharedEventMeta.cancelled
                : sharedRawEmbed?.cancelled === true;
          }
          const baseSharedContent = sharedMentionData ? sharedMentionData.content : shared.content;
          const safeSharedContent = resolveSafeSystemMemorialContent({
            content: baseSharedContent,
            embedType: shared.embedType,
            embedPayload: shared.embedPayload,
            isProfileRemoved: isSharedMemorialRemoved,
            isCancelled: isSharedMemorialCancelled,
          });
          result.set(post.id, {
            ...(isExplicitPostShare ? { targetType: 'POST' } : {}),
            targetPostId: shared.id,
            available: true,
            ...(quote ? { quote } : {}),
            content: safeSharedContent,
            category: shared.category,
            categoryLabel: resolveCategoryLabel(shared.category),
            scope: shared.branchId ? 'TRONG_CHI' : 'TOAN_HO',
            branchId: shared.branchId ?? null,
            branchName: shared.branch?.name ?? null,
            authorId: shared.authorId,
            authorName: safeAuthor.displayName,
            author: safeAuthor,
            createdAt: shared.createdAt.toISOString(),
          });
          break;
        }

        default:
          result.set(post.id, null);
      }
    }

    return result;
  }

  async validateAndNormalizeEmbed(
    embedType: PostEmbedType,
    rawPayload: Record<string, unknown> | null | undefined,
    viewer: FeedViewerScope,
    targetBranchId: string | null,
    db: DbClient = this.prisma,
  ): Promise<{
    payload: Record<string, unknown> | null;
    sharedPostMeta?: PostVisibilityTarget & { id: string; authorId: string };
  }> {
    if (embedType === PostEmbedType.NORMAL) {
      if (rawPayload !== undefined && rawPayload !== null) {
        throw new BadRequestException('Bài viết thường (NORMAL) không đi kèm embedPayload');
      }
      return { payload: null };
    }

    if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
      throw new BadRequestException(
        `embedPayload là bắt buộc và phải là đối tượng JSON khi embedType = ${embedType}`,
      );
    }

    const serializedSize = Buffer.byteLength(JSON.stringify(rawPayload), 'utf8');
    if (serializedSize > MAX_EMBED_PAYLOAD_BYTES) {
      throw new BadRequestException(
        `embedPayload vượt quá giới hạn tối đa ${MAX_EMBED_PAYLOAD_BYTES} bytes`,
      );
    }

    switch (embedType) {
      case PostEmbedType.MEMORIAL: {
        this.assertAllowedEmbedKeys(rawPayload, ['profileId'], PostEmbedType.MEMORIAL);
        const profileId = this.assertUuidField(rawPayload, 'profileId', 'ID hồ sơ tưởng niệm');
        const targetProfile = await db.memberProfile.findUnique({
          where: { id: profileId },
          select: { id: true, clanId: true, status: true },
        });
        if (!targetProfile || targetProfile.clanId !== viewer.clanId) {
          throw new NotFoundException('Không tìm thấy hồ sơ tưởng niệm trong dòng họ');
        }
        if (targetProfile.status === MemberStatus.REMOVED) {
          throw new BadRequestException('Không thể nhúng hồ sơ đã xóa mềm (Khuyết danh)');
        }
        return { payload: { profileId } };
      }

      case PostEmbedType.EVENT: {
        this.assertAllowedEmbedKeys(rawPayload, ['eventId'], PostEmbedType.EVENT);
        const eventId = this.assertUuidField(rawPayload, 'eventId', 'ID sự kiện dòng họ');
        const targetEvent = await db.event.findUnique({
          where: { id: eventId },
          select: { id: true, clanId: true, branchId: true, cancelled: true },
        });
        if (!targetEvent || targetEvent.clanId !== viewer.clanId) {
          throw new NotFoundException('Không tìm thấy sự kiện trong dòng họ');
        }
        if (
          targetEvent.branchId &&
          !viewer.isClanHead &&
          !viewer.allowedBranchIds.includes(targetEvent.branchId)
        ) {
          throw new ForbiddenException('Bạn không có quyền nhúng sự kiện của chi khác');
        }
        if (targetEvent.cancelled) {
          throw new BadRequestException('Không thể nhúng sự kiện đã bị hủy');
        }
        if (targetEvent.branchId && targetEvent.branchId !== targetBranchId) {
          throw new ForbiddenException(
            'Không thể nhúng sự kiện nội bộ chi ra phạm vi Toàn họ hoặc sang chi khác',
          );
        }
        return { payload: { eventId } };
      }

      case PostEmbedType.FUNDRAISING: {
        this.assertAllowedEmbedKeys(
          rawPayload,
          ['campaignId', 'targetAmount'],
          PostEmbedType.FUNDRAISING,
        );
        const campaignId = this.assertUuidField(rawPayload, 'campaignId', 'ID đợt vận động quỹ');
        let targetAmount: number | undefined;
        if (rawPayload.targetAmount !== undefined && rawPayload.targetAmount !== null) {
          if (
            typeof rawPayload.targetAmount !== 'number' ||
            !Number.isFinite(rawPayload.targetAmount) ||
            rawPayload.targetAmount <= 0
          ) {
            throw new BadRequestException('embedPayload.targetAmount phải là số dương hợp lệ');
          }
          targetAmount = rawPayload.targetAmount;
        }
        const targetCampaign = await db.campaign.findUnique({
          where: { id: campaignId },
          select: {
            id: true,
            closedAt: true,
            fund: { select: { id: true, clanId: true, branchId: true, scope: true } },
          },
        });
        if (
          !targetCampaign ||
          !targetCampaign.fund ||
          targetCampaign.fund.clanId !== viewer.clanId
        ) {
          throw new NotFoundException('Không tìm thấy đợt vận động quỹ trong dòng họ');
        }
        const fundBranchId = targetCampaign.fund.branchId ?? null;
        if (fundBranchId && !viewer.isClanHead && !viewer.allowedBranchIds.includes(fundBranchId)) {
          throw new ForbiddenException('Bạn không có quyền nhúng đợt vận động quỹ của chi khác');
        }
        if (targetCampaign.closedAt) {
          throw new BadRequestException('Không thể nhúng đợt vận động quỹ đã đóng');
        }
        if (fundBranchId && fundBranchId !== targetBranchId) {
          throw new ForbiddenException(
            'Không thể nhúng đợt vận động quỹ nội bộ chi ra phạm vi Toàn họ hoặc sang chi khác',
          );
        }
        return {
          payload: targetAmount !== undefined ? { campaignId, targetAmount } : { campaignId },
        };
      }

      case PostEmbedType.SHARE: {
        this.assertAllowedEmbedKeys(rawPayload, ['targetPostId', 'quote'], PostEmbedType.SHARE);
        const targetPostId = this.assertUuidField(
          rawPayload,
          'targetPostId',
          'ID bài viết được chia sẻ',
        );
        let quote: string | undefined;
        if (rawPayload.quote !== undefined && rawPayload.quote !== null) {
          if (typeof rawPayload.quote !== 'string') {
            throw new BadRequestException('embedPayload.quote phải là chuỗi ký tự');
          }
          const trimmedQuote = rawPayload.quote.trim();
          if (trimmedQuote.length > MAX_SHARE_QUOTE_LENGTH) {
            throw new BadRequestException(
              `embedPayload.quote tối đa ${MAX_SHARE_QUOTE_LENGTH} ký tự`,
            );
          }
          if (trimmedQuote.length > 0) {
            quote = trimmedQuote;
          }
        }
        const sharedPost = await db.post.findUnique({
          where: { id: targetPostId },
          select: { id: true, clanId: true, branchId: true, status: true, authorId: true },
        });
        if (!sharedPost || sharedPost.clanId !== viewer.clanId) {
          throw new NotFoundException('Không tìm thấy bài viết gốc để chia sẻ');
        }
        this.context.assertCanViewPostScope(sharedPost, viewer);
        if (sharedPost.status !== ContentStatus.PUBLISHED) {
          throw new BadRequestException('Không thể chia sẻ bài viết đã bị ẩn hoặc đã xóa');
        }
        if (sharedPost.branchId && sharedPost.branchId !== targetBranchId) {
          throw new ForbiddenException(
            'Không thể chia sẻ bài viết nội bộ chi ra phạm vi Toàn họ hoặc sang chi khác',
          );
        }
        return {
          payload: quote !== undefined ? { targetPostId, quote } : { targetPostId },
          sharedPostMeta: sharedPost,
        };
      }

      default:
        throw new BadRequestException('embedType không được hỗ trợ');
    }
  }
}
