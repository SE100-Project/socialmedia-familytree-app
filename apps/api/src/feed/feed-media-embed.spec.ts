import 'reflect-metadata';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import {
  CalendarType,
  ContentStatus,
  FundScope,
  MediaKind,
  MediaStatus,
  MemberStatus,
  PostEmbedType,
  RoleType,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { MediaService } from '../media/media.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreatePostDto, ListAlbumQueryDto, MAX_POST_MEDIA_ITEMS } from './dto';
import { FeedController } from './feed.controller';
import { FeedService } from './feed.service';

interface MockAssetRecord {
  id: string;
  clanId: string | null;
  uploaderId: string;
  kind: MediaKind;
  status: MediaStatus;
  storageKey: string;
  thumbnailKey: string | null;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  durationSec?: number | null;
  accountAvatar?: { id: string } | null;
  profilePortrait?: { id: string } | null;
  attachments: Array<{ id: string; postId: string | null }>;
}

interface MockAttachmentRecord {
  id: string;
  postId: string;
  mediaAssetId: string | null;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  storageKey: string;
  sortOrder: number;
  caption: string | null;
  createdAt: Date;
  mediaAsset: {
    id: string;
    status: MediaStatus;
    kind: MediaKind;
    storageKey: string;
    thumbnailKey: string | null;
    width: number | null;
    height: number | null;
    durationSec?: number | null;
  } | null;
  post: {
    id: string;
    clanId: string;
    branchId: string | null;
    category: string;
    status: ContentStatus;
    authorId: string;
    createdAt: Date;
    branch: { name: string } | null;
    author: {
      id: string;
      displayName: string | null;
      profile: {
        id: string;
        fullName: string;
        status: MemberStatus;
        branchId: string | null;
        generation: number | null;
      } | null;
    };
  };
}

describe('FeedService Multi-Image Posts, Album & Embed Contract (B3-13 / UC-19 mở rộng)', () => {
  const clanId = '11111111-1111-4111-8111-111111111111';
  const otherClanId = '99999999-9999-4999-8999-999999999999';
  const branchA = '22222222-2222-4222-8222-222222222222';
  const branchB = '33333333-3333-4333-8333-333333333333';
  const media1Id = 'aaaa1111-1111-4111-8111-111111111111';
  const media2Id = 'aaaa2222-2222-4222-8222-222222222222';
  const postPublicId = 'bbbb1111-1111-4111-8111-111111111111';
  const postBranchAId = 'bbbb2222-2222-4222-8222-222222222222';
  const postBranchBId = 'bbbb3333-3333-4333-8333-333333333333';
  const postHiddenId = 'bbbb4444-4444-4444-8444-444444444444';
  const postDeletedId = 'bbbb5555-5555-4555-8555-555555555555';
  const memorialProfileId = '55555555-5555-4555-8555-555555555555';
  const eventPublicId = '66666666-6666-4666-8666-666666666666';
  const eventBranchAId = '66666666-6666-4666-8666-666666666667';
  const eventBranchBId = '66666666-6666-4666-8666-666666666668';
  const eventCancelledId = '66666666-6666-4666-8666-666666666669';
  const eventOtherClanId = '66666666-6666-4666-8666-666666666670';
  const campaignPublicId = '77777777-7777-4777-8777-777777777777';
  const campaignBranchAId = '77777777-7777-4777-8777-777777777778';
  const campaignBranchBId = '77777777-7777-4777-8777-777777777779';
  const campaignOtherClanId = '77777777-7777-4777-8777-777777777780';

  const memberBranchA: AuthUser = {
    id: 'acc-member-a',
    profileId: 'prof-a',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-a' }],
    roles: [],
  };

  const clanHead: AuthUser = {
    id: 'acc-clan-head',
    profileId: 'prof-head',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-head' }],
    roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }],
  };

  function makeAsset(id: string, overrides: Partial<MockAssetRecord> = {}): MockAssetRecord {
    return {
      id,
      clanId,
      uploaderId: memberBranchA.id,
      kind: MediaKind.IMAGE,
      status: MediaStatus.READY,
      storageKey: `clans/${clanId}/2026-12/${id}.jpg`,
      thumbnailKey: `clans/${clanId}/2026-12/${id}.thumb.webp`,
      fileName: `${id.slice(0, 8)}.jpg`,
      mimeType: 'image/jpeg',
      sizeBytes: 120_000,
      width: 1200,
      height: 800,
      attachments: [],
      ...overrides,
    };
  }

  function makeHarness(opts?: {
    profileBranchId?: string | null;
    assets?: MockAssetRecord[];
    postsById?: Record<
      string,
      {
        id: string;
        clanId: string;
        branchId: string | null;
        status: ContentStatus;
        category?: string;
        authorId?: string;
        content?: string;
        embedType?: PostEmbedType;
        embedPayload?: Record<string, unknown> | null;
        pinned?: boolean;
        official?: boolean;
        createdAt?: Date;
        branch?: { name: string } | null;
        author?: {
          id: string;
          displayName: string | null;
          avatarMedia?: null;
          profile: {
            id: string;
            fullName: string;
            status: MemberStatus;
            branchId: string | null;
            generation: number | null;
            portraitMedia?: null;
          } | null;
        };
      }
    >;
    profilesById?: Record<
      string,
      {
        id: string;
        clanId: string;
        branchId: string | null;
        status: MemberStatus;
        fullName: string;
        generation?: number | null;
        deathDate?: Date | null;
        deathCalendar?: CalendarType | null;
        branch?: { name: string } | null;
      }
    >;
    eventsById?: Record<
      string,
      {
        id: string;
        clanId: string;
        branchId: string | null;
        sourceProfileId?: string | null;
        title: string;
        description: string | null;
        location: string | null;
        calendar: CalendarType;
        originalDate: string;
        solarDate: Date | null;
        recurringYearly: boolean;
        cancelled: boolean;
        branch?: { name: string } | null;
      }
    >;
    campaignsById?: Record<
      string,
      {
        id: string;
        name: string;
        purpose: string | null;
        startAt: Date | null;
        endAt: Date | null;
        fund: {
          id: string;
          clanId: string;
          branchId: string | null;
          scope: FundScope;
          name: string;
          branch?: { name: string } | null;
        };
      }
    >;
    feedPosts?: Array<{
      id: string;
      clanId: string;
      branchId: string | null;
      authorId: string;
      category: string;
      content: string;
      embedType: PostEmbedType;
      embedPayload: Record<string, unknown> | null;
      pinned: boolean;
      official: boolean;
      status: ContentStatus;
      createdAt: Date;
      branch: { name: string } | null;
      author: {
        id: string;
        displayName: string | null;
        profile: {
          id: string;
          fullName: string;
          status: MemberStatus;
          branchId: string | null;
          generation: number | null;
        } | null;
      };
      attachments: MockAttachmentRecord[];
      _count: { comments: number };
    }>;
    albumRows?: MockAttachmentRecord[];
    postCreateError?: unknown;
    failingStorageKeys?: string[];
  }) {
    const assets = opts?.assets ?? [makeAsset(media1Id), makeAsset(media2Id)];
    const defaultAuthor = {
      id: 'acc-origin-author',
      displayName: 'Nguyễn Văn Gốc',
      avatarMedia: null,
      profile: {
        id: 'prof-origin',
        fullName: 'Nguyễn Văn Gốc',
        status: MemberStatus.ALIVE,
        branchId: branchA,
        generation: 3,
        portraitMedia: null,
      },
    };
    const postsById: Record<string, any> = {
      [postPublicId]: {
        id: postPublicId,
        clanId,
        branchId: null,
        category: 'KY_NIEM_GIA_DINH',
        status: ContentStatus.PUBLISHED,
        authorId: defaultAuthor.id,
        content: 'Nội dung thật từ bài viết toàn họ',
        createdAt: new Date('2026-12-19T08:00:00.000Z'),
        branch: null,
        author: defaultAuthor,
      },
      [postBranchAId]: {
        id: postBranchAId,
        clanId,
        branchId: branchA,
        category: 'GOC_HOAI_NIEM',
        status: ContentStatus.PUBLISHED,
        authorId: defaultAuthor.id,
        content: 'Nội dung nội bộ Chi Trưởng',
        createdAt: new Date('2026-12-19T09:00:00.000Z'),
        branch: { name: 'Chi Trưởng' },
        author: defaultAuthor,
      },
      [postBranchBId]: {
        id: postBranchBId,
        clanId,
        branchId: branchB,
        category: 'GOC_HOAI_NIEM',
        status: ContentStatus.PUBLISHED,
        authorId: defaultAuthor.id,
        content: 'Nội dung mật Chi Thứ',
        createdAt: new Date('2026-12-19T10:00:00.000Z'),
        branch: { name: 'Chi Thứ' },
        author: defaultAuthor,
      },
      [postHiddenId]: {
        id: postHiddenId,
        clanId,
        branchId: null,
        category: 'TIN_BUON',
        status: ContentStatus.HIDDEN,
        authorId: defaultAuthor.id,
        content: 'Nội dung bài đã bị ẩn',
        createdAt: new Date('2026-12-19T11:00:00.000Z'),
        branch: null,
        author: defaultAuthor,
      },
      [postDeletedId]: {
        id: postDeletedId,
        clanId,
        branchId: branchA,
        category: 'TIN_BUON',
        status: ContentStatus.DELETED,
        authorId: defaultAuthor.id,
        content: 'Nội dung bài đã bị xóa',
        createdAt: new Date('2026-12-19T12:00:00.000Z'),
        branch: { name: 'Chi Trưởng' },
        author: defaultAuthor,
      },
      ...(opts?.postsById ?? {}),
    };
    const profilesById: Record<string, any> = {
      'prof-a': {
        id: 'prof-a',
        clanId,
        branchId: opts?.profileBranchId === undefined ? branchA : opts.profileBranchId,
        status: MemberStatus.ALIVE,
        fullName: 'Nguyễn Văn A',
        generation: 3,
        deathDate: null,
        deathCalendar: null,
        branch: { name: 'Chi Trưởng' },
      },
      'prof-head': {
        id: 'prof-head',
        clanId,
        branchId: opts?.profileBranchId === undefined ? branchA : opts.profileBranchId,
        status: MemberStatus.ALIVE,
        fullName: 'Trưởng Họ',
        generation: 2,
        deathDate: null,
        deathCalendar: null,
        branch: { name: 'Chi Trưởng' },
      },
      [memorialProfileId]: {
        id: memorialProfileId,
        clanId,
        branchId: branchA,
        status: MemberStatus.DECEASED,
        fullName: 'Cụ Nguyễn Phúc Khang',
        generation: 1,
        deathDate: new Date('1980-05-10T00:00:00.000Z'),
        deathCalendar: CalendarType.LUNAR,
        branch: { name: 'Chi Trưởng' },
      },
      ...(opts?.profilesById ?? {}),
    };
    const eventsById: Record<string, any> = {
      [eventPublicId]: {
        id: eventPublicId,
        clanId,
        branchId: null,
        title: 'Họp mặt đầu xuân Bính Ngọ',
        description: 'Gặp mặt toàn thể con cháu tại Nhà thờ Tổ',
        location: 'Nhà thờ Tổ dòng họ Nguyễn',
        calendar: CalendarType.LUNAR,
        originalDate: '04/01',
        solarDate: new Date('2026-02-20T00:00:00.000Z'),
        recurringYearly: true,
        cancelled: false,
        branch: null,
      },
      [eventBranchAId]: {
        id: eventBranchAId,
        clanId,
        branchId: branchA,
        title: 'Họp mặt Chi Trưởng',
        description: 'Chỉ dành cho Chi Trưởng',
        location: 'Nhà thờ Chi Trưởng',
        calendar: CalendarType.SOLAR,
        originalDate: '2026-03-15',
        solarDate: new Date('2026-03-15T00:00:00.000Z'),
        recurringYearly: false,
        cancelled: false,
        branch: { name: 'Chi Trưởng' },
      },
      [eventBranchBId]: {
        id: eventBranchBId,
        clanId,
        branchId: branchB,
        title: 'Họp mặt nội bộ Chi Thứ',
        description: null,
        location: 'Nhà thờ Chi Thứ',
        calendar: CalendarType.SOLAR,
        originalDate: '2026-03-20',
        solarDate: new Date('2026-03-20T00:00:00.000Z'),
        recurringYearly: false,
        cancelled: false,
        branch: { name: 'Chi Thứ' },
      },
      [eventCancelledId]: {
        id: eventCancelledId,
        clanId,
        branchId: null,
        title: 'Sự kiện đã hủy',
        description: null,
        location: null,
        calendar: CalendarType.SOLAR,
        originalDate: '2026-04-01',
        solarDate: new Date('2026-04-01T00:00:00.000Z'),
        recurringYearly: false,
        cancelled: true,
        branch: null,
      },
      [eventOtherClanId]: {
        id: eventOtherClanId,
        clanId: otherClanId,
        branchId: null,
        title: 'Sự kiện dòng họ khác',
        description: null,
        location: null,
        calendar: CalendarType.SOLAR,
        originalDate: '2026-04-02',
        solarDate: new Date('2026-04-02T00:00:00.000Z'),
        recurringYearly: false,
        cancelled: false,
        branch: null,
      },
      ...(opts?.eventsById ?? {}),
    };
    const campaignsById: Record<string, any> = {
      [campaignPublicId]: {
        id: campaignPublicId,
        name: 'Quỹ khuyến học 2026',
        purpose: 'Trao học bổng con cháu đạt thành tích cao',
        startAt: new Date('2026-01-01T00:00:00.000Z'),
        endAt: new Date('2026-06-30T00:00:00.000Z'),
        fund: {
          id: 'f0000000-0000-4000-8000-000000000001',
          clanId,
          branchId: null,
          scope: FundScope.CLAN,
          name: 'Quỹ Khuyến học Toàn họ',
          branch: null,
        },
      },
      [campaignBranchAId]: {
        id: campaignBranchAId,
        name: 'Tu sửa nhà thờ Chi Trưởng',
        purpose: 'Lợp lại mái ngói',
        startAt: new Date('2026-02-01T00:00:00.000Z'),
        endAt: null,
        fund: {
          id: 'f0000000-0000-4000-8000-000000000002',
          clanId,
          branchId: branchA,
          scope: FundScope.BRANCH,
          name: 'Quỹ Chi Trưởng',
          branch: { name: 'Chi Trưởng' },
        },
      },
      [campaignBranchBId]: {
        id: campaignBranchBId,
        name: 'Quỹ nội bộ Chi Thứ',
        purpose: null,
        startAt: null,
        endAt: null,
        fund: {
          id: 'f0000000-0000-4000-8000-000000000003',
          clanId,
          branchId: branchB,
          scope: FundScope.BRANCH,
          name: 'Quỹ Chi Thứ',
          branch: { name: 'Chi Thứ' },
        },
      },
      [campaignOtherClanId]: {
        id: campaignOtherClanId,
        name: 'Quỹ dòng họ khác',
        purpose: null,
        startAt: null,
        endAt: null,
        fund: {
          id: 'f0000000-0000-4000-8000-000000000004',
          clanId: otherClanId,
          branchId: null,
          scope: FundScope.CLAN,
          name: 'Quỹ Họ Khác',
          branch: null,
        },
      },
      ...(opts?.campaignsById ?? {}),
    };
    const feedPosts = opts?.feedPosts ?? [];
    const albumRows = opts?.albumRows ?? [];

    const matchesPostWhere = (
      post: MockAttachmentRecord['post'],
      where?: Record<string, unknown>,
    ): boolean => {
      if (!where) return true;
      if (typeof where.clanId === 'string' && post.clanId !== where.clanId) return false;
      if (where.status && post.status !== where.status) return false;
      if (typeof where.category === 'string' && post.category !== where.category) return false;
      if ('branchId' in where) {
        const bf = where.branchId;
        if (bf === null && post.branchId !== null) return false;
        if (typeof bf === 'string' && post.branchId !== bf) return false;
        if (bf && typeof bf === 'object') {
          const obj = bf as { not?: null; in?: string[] };
          if (obj.not === null && post.branchId === null) return false;
          if (Array.isArray(obj.in) && (!post.branchId || !obj.in.includes(post.branchId))) {
            return false;
          }
        }
      }
      if (Array.isArray(where.OR)) {
        if (!(where.OR as Record<string, unknown>[]).some((sub) => matchesPostWhere(post, sub))) {
          return false;
        }
      }
      return true;
    };

    const prisma: any = {
      $queryRaw: jest
        .fn()
        .mockImplementation(async (strings: TemplateStringsArray, ...values: unknown[]) => {
          const sqlText = Array.isArray(strings) ? strings.join(' ') : String(strings);
          if (sqlText.includes('FROM "MediaAsset"') && sqlText.includes('FOR SHARE')) {
            const mediaId = String(values[0] ?? '');
            const found = assets.find((a) => a.id === mediaId);
            return found
              ? [
                  {
                    id: found.id,
                    status: found.status,
                    kind: found.kind,
                    uploaderId: found.uploaderId,
                    clanId: found.clanId,
                    storageKey: found.storageKey,
                    thumbnailKey: found.thumbnailKey,
                  },
                ]
              : [];
          }
          return [];
        }),
      memberProfile: {
        findUnique: jest
          .fn()
          .mockImplementation(
            async ({ where }: { where: { id: string } }) => profilesById[where.id] ?? null,
          ),
        findMany: jest
          .fn()
          .mockImplementation(
            async ({ where }: { where: { id?: { in: string[] }; clanId?: string } }) => {
              const ids = where?.id?.in ?? Object.keys(profilesById);
              return ids
                .map((id) => profilesById[id])
                .filter((p) => p && (!where?.clanId || p.clanId === where.clanId));
            },
          ),
      },
      event: {
        findUnique: jest
          .fn()
          .mockImplementation(
            async ({ where }: { where: { id: string } }) => eventsById[where.id] ?? null,
          ),
        findMany: jest
          .fn()
          .mockImplementation(
            async ({ where }: { where: { id?: { in: string[] }; clanId?: string } }) => {
              const ids = where?.id?.in ?? Object.keys(eventsById);
              return ids
                .map((id) => eventsById[id])
                .filter((e) => e && (!where?.clanId || e.clanId === where.clanId));
            },
          ),
      },
      campaign: {
        findUnique: jest
          .fn()
          .mockImplementation(
            async ({ where }: { where: { id: string } }) => campaignsById[where.id] ?? null,
          ),
        findMany: jest
          .fn()
          .mockImplementation(
            async ({ where }: { where: { id?: { in: string[] }; fund?: { clanId?: string } } }) => {
              const ids = where?.id?.in ?? Object.keys(campaignsById);
              return ids
                .map((id) => campaignsById[id])
                .filter((c) => c && (!where?.fund?.clanId || c.fund?.clanId === where.fund.clanId));
            },
          ),
      },
      branch: {
        findUnique: jest.fn().mockImplementation(async ({ where }: { where: { id: string } }) => {
          if (where.id === branchA || where.id === branchB) {
            return { id: where.id, clanId };
          }
          return null;
        }),
      },
      mediaAsset: {
        findMany: jest
          .fn()
          .mockImplementation(async ({ where }: { where: { id: { in: string[] } } }) =>
            assets.filter((a) => where.id.in.includes(a.id)),
          ),
        updateMany: jest.fn().mockImplementation(async ({ where, data }: any) => {
          let count = 0;
          for (const a of assets) {
            if (where.id?.in?.includes(a.id) && (where.clanId === undefined || a.clanId === where.clanId)) {
              Object.assign(a, data);
              count++;
            }
          }
          return { count };
        }),
      },
      reaction: {
        groupBy: jest.fn().mockResolvedValue([]),
        findMany: jest.fn().mockResolvedValue([]),
      },
      post: {
        findUnique: jest
          .fn()
          .mockImplementation(
            async ({ where }: { where: { id: string } }) => postsById[where.id] ?? null,
          ),
        findMany: jest.fn().mockImplementation(async (args: any) => {
          if (args?.where?.id?.in) {
            return (args.where.id.in as string[])
              .map((id) => postsById[id])
              .filter((p) => p && (!args.where.clanId || p.clanId === args.where.clanId));
          }
          return feedPosts.filter((p) => matchesPostWhere(p as any, args?.where));
        }),
        create: jest.fn().mockImplementation(async ({ data }: { data: any }) => {
          if (opts?.postCreateError) {
            throw opts.postCreateError;
          }
          const createdPostId = 'cccc0000-0000-4000-8000-000000000001';
          const createdAt = new Date('2026-12-20T09:00:00.000Z');
          const attCreates = (data.attachments?.create ?? []) as Array<{
            fileName: string;
            mimeType: string;
            sizeBytes: number;
            storageKey: string;
            sortOrder: number;
            caption: string | null;
            mediaAssetId: string;
          }>;
          const attachments = attCreates.map((a, idx) => {
            const asset = assets.find((m) => m.id === a.mediaAssetId) ?? null;
            return {
              id: `dddd0000-0000-4000-8000-00000000000${idx + 1}`,
              postId: createdPostId,
              mediaAssetId: a.mediaAssetId,
              fileName: a.fileName,
              mimeType: a.mimeType,
              sizeBytes: a.sizeBytes,
              storageKey: a.storageKey,
              sortOrder: a.sortOrder,
              caption: a.caption,
              createdAt,
              mediaAsset: asset
                ? {
                    id: asset.id,
                    status: asset.status,
                    kind: asset.kind,
                    storageKey: asset.storageKey,
                    thumbnailKey: asset.thumbnailKey,
                    width: asset.width,
                    height: asset.height,
                    durationSec: asset.durationSec ?? null,
                  }
                : null,
            };
          });
          return {
            id: createdPostId,
            clanId: data.clanId,
            branchId: data.branchId ?? null,
            authorId: data.authorId,
            category: data.category,
            content: data.content,
            embedType: data.embedType ?? PostEmbedType.NORMAL,
            embedPayload:
              data.embedPayload && typeof data.embedPayload === 'object' ? data.embedPayload : null,
            pinned: false,
            official: false,
            status: data.status ?? ContentStatus.PUBLISHED,
            createdAt,
            branch: data.branchId
              ? { name: data.branchId === branchA ? 'Chi Trưởng' : 'Chi Thứ' }
              : null,
            author: {
              id: data.authorId,
              displayName: 'Nguyễn Văn A',
              profile: {
                id: 'prof-a',
                fullName: 'Nguyễn Văn A',
                status: MemberStatus.ALIVE,
                branchId: branchA,
                generation: 3,
              },
            },
            attachments,
            _count: { comments: 0 },
          };
        }),
      },
      attachment: {
        findMany: jest.fn().mockImplementation(async (args: any) => {
          let rows = albumRows.filter((row) => {
            if (typeof args?.where?.postId === 'string' && row.postId !== args.where.postId) {
              return false;
            }
            if (args?.where?.mediaAsset) {
              const kindFilter = args.where.mediaAsset.kind;
              const kindMatches =
                typeof kindFilter === 'object' && kindFilter !== null && Array.isArray(kindFilter.in)
                  ? kindFilter.in.includes(row.mediaAsset?.kind)
                  : row.mediaAsset?.kind === kindFilter;
              if (
                !row.mediaAsset ||
                row.mediaAsset.status !== args.where.mediaAsset.status ||
                !kindMatches
              ) {
                return false;
              }
            }
            if (args?.where?.post && !matchesPostWhere(row.post, args.where.post)) {
              return false;
            }
            return true;
          });

          if (typeof args?.where?.postId === 'string') {
            rows = [...rows].sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));
          } else {
            rows = [...rows].sort((a, b) => {
              const td = b.createdAt.getTime() - a.createdAt.getTime();
              if (td !== 0) return td;
              if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
              return b.id.localeCompare(a.id);
            });
          }

          if (args?.cursor?.id) {
            const idx = rows.findIndex((r) => r.id === args.cursor.id);
            rows = idx >= 0 ? rows.slice(idx + (args.skip ?? 0)) : [];
          }
          if (args?.take !== undefined) {
            rows = rows.slice(0, args.take);
          }
          return rows;
        }),
      },
    };
    prisma.$transaction = jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(prisma));

    const mediaService = {
      resolveSignedUrls: jest
        .fn()
        .mockImplementation(
          async (asset: {
            storageKey: string;
            thumbnailKey: string | null;
            status: MediaStatus;
          }) => {
            if (!asset || asset.status !== MediaStatus.READY) return null;
            if (opts?.failingStorageKeys?.includes(asset.storageKey)) {
              throw new Error('MinIO presign timeout');
            }
            return {
              url: `https://storage.local/signed/${asset.storageKey}`,
              thumbnailUrl: asset.thumbnailKey
                ? `https://storage.local/signed/${asset.thumbnailKey}`
                : null,
              expiresInSeconds: 1800,
            };
          },
        ),
    } as unknown as MediaService;

    const audit = { log: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService;
    const service = new FeedService(
      prisma as unknown as PrismaService,
      new PolicyService(),
      audit,
      mediaService,
    );
    const controller = new FeedController(service);
    return { service, controller, prisma, audit, mediaService };
  }

  // ───────────────────────── Đăng bài nhiều ảnh (B3-13) ─────────────────────────

  describe('POST /api/posts với nhiều ảnh đính kèm (mediaItems)', () => {
    it('đăng bài kèm nhiều ảnh có sortOrder, caption, url và thumbnailUrl ký tạm từ B1-13, khóa FOR SHARE theo thứ tự ID tăng dần và ghi audit', async () => {
      const { service, prisma, audit } = makeHarness();

      const created = await service.createPost(memberBranchA, {
        content: 'Ảnh ngày giỗ tổ dòng họ năm 2026',
        scope: 'TOAN_HO',
        category: 'KY_NIEM_GIA_DINH',
        mediaItems: [
          { mediaId: media2Id, caption: 'Toàn thể con cháu dâng hương', sortOrder: 2 },
          { mediaId: media1Id, caption: 'Nhà thờ tổ buổi sáng', sortOrder: 1 },
        ],
      });

      // Xác minh lockMediaForAttach ($queryRaw ... FOR SHARE) được gọi theo thứ tự mediaId tăng dần (chống deadlock)
      const queryRawCalls = (prisma.$queryRaw as jest.Mock).mock.calls;
      expect(queryRawCalls).toHaveLength(2);
      expect(queryRawCalls[0][0].join(' ')).toContain('FOR SHARE');
      expect(queryRawCalls[0][1]).toBe(media1Id);
      expect(queryRawCalls[1][0].join(' ')).toContain('FOR SHARE');
      expect(queryRawCalls[1][1]).toBe(media2Id);

      expect(created.mediaCount).toBe(2);
      expect(created.media).toHaveLength(2);
      // Đã sắp xếp đúng theo sortOrder tăng dần
      expect(created.media[0]).toMatchObject({
        mediaAssetId: media1Id,
        sortOrder: 1,
        caption: 'Nhà thờ tổ buổi sáng',
        url: `https://storage.local/signed/clans/${clanId}/2026-12/${media1Id}.jpg`,
        thumbnailUrl: `https://storage.local/signed/clans/${clanId}/2026-12/${media1Id}.thumb.webp`,
        expiresInSeconds: 1800,
      });
      expect(created.media[1]).toMatchObject({
        mediaAssetId: media2Id,
        sortOrder: 2,
        caption: 'Toàn thể con cháu dâng hương',
      });
      expect(created.images).toHaveLength(2);
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'POST_CREATED',
          entityType: 'POST',
          after: expect.objectContaining({
            embedType: PostEmbedType.NORMAL,
            mediaCount: 2,
          }),
        }),
      );
    });

    it('chặn đính kèm ảnh trùng lặp, vượt 10 tệp, vượt 1 video, chưa READY, dùng chung avatar/chân dung, của người khác hoặc đã gắn bài khác', async () => {
      const { service } = makeHarness({
        assets: [
          makeAsset(media1Id),
          makeAsset('aaaa3333-3333-4333-8333-333333333333', { status: MediaStatus.PENDING }),
          makeAsset('aaaa4444-4444-4444-8444-444444444444', {
            kind: MediaKind.VIDEO,
            mimeType: 'video/mp4',
            durationSec: 15,
          }),
          makeAsset('aaaa4444-4444-4444-8444-444444444445', {
            kind: MediaKind.VIDEO,
            mimeType: 'video/webm',
            durationSec: 20,
          }),
          makeAsset('aaaa5555-5555-4555-8555-555555555555', { uploaderId: 'acc-other' }),
          makeAsset('aaaa6666-6666-4666-8666-666666666666', { clanId: otherClanId }),
          makeAsset('aaaa7777-7777-4777-8777-777777777777', {
            attachments: [{ id: 'att-used', postId: postPublicId }],
          }),
          makeAsset('aaaa8888-8888-4888-8888-888888888888', {
            accountAvatar: { id: 'acc-avatar-owner' },
          }),
          makeAsset('aaaa1212-1212-4212-8212-121212121212', {
            profilePortrait: { id: 'prof-portrait-owner' },
          }),
        ],
      });

      // Trùng mediaId -> 400
      await expect(
        service.createPost(memberBranchA, {
          content: 'Trùng ảnh',
          mediaItems: [{ mediaId: media1Id }, { mediaId: media1Id }],
        }),
      ).rejects.toThrow(BadRequestException);

      // Vượt quá MAX_POST_MEDIA_ITEMS -> 400
      const tooMany = Array.from({ length: MAX_POST_MEDIA_ITEMS + 1 }, (_, i) => ({
        mediaId: `10000000-0000-4000-8000-0000000000${String(i).padStart(2, '0')}`,
      }));
      await expect(
        service.createPost(memberBranchA, { content: 'Quá nhiều ảnh', mediaItems: tooMany }),
      ).rejects.toThrow(BadRequestException);

      // Ảnh PENDING -> 400
      await expect(
        service.createPost(memberBranchA, {
          content: 'Ảnh chưa complete',
          mediaItems: [{ mediaId: 'aaaa3333-3333-4333-8333-333333333333' }],
        }),
      ).rejects.toThrow(BadRequestException);

      // Quá 1 VIDEO trong 1 bài viết -> 400
      await expect(
        service.createPost(memberBranchA, {
          content: 'Đính kèm 2 video',
          mediaItems: [
            { mediaId: 'aaaa4444-4444-4444-8444-444444444444' },
            { mediaId: 'aaaa4444-4444-4444-8444-444444444445' },
          ],
        }),
      ).rejects.toThrow(BadRequestException);

      // Ảnh đang dùng làm Account.avatarMediaId -> 409 Conflict
      await expect(
        service.createPost(memberBranchA, {
          content: 'Dùng ảnh đại diện tài khoản',
          mediaItems: [{ mediaId: 'aaaa8888-8888-4888-8888-888888888888' }],
        }),
      ).rejects.toThrow(ConflictException);

      // Ảnh đang dùng làm MemberProfile.portraitMediaId -> 409 Conflict
      await expect(
        service.createPost(memberBranchA, {
          content: 'Dùng ảnh chân dung hồ sơ',
          mediaItems: [{ mediaId: 'aaaa1212-1212-4212-8212-121212121212' }],
        }),
      ).rejects.toThrow(ConflictException);

      // Ảnh đang nằm trong đề nghị cập nhật hồ sơ PENDING -> 409 Conflict
      const pendingReqHarness = makeHarness({ assets: [makeAsset(media1Id)] });
      (pendingReqHarness.prisma as any).profileUpdateRequest = {
        count: jest.fn().mockResolvedValue(1),
      };
      await expect(
        pendingReqHarness.service.createPost(memberBranchA, {
          content: 'Dùng ảnh đang chờ duyệt chân dung',
          mediaItems: [{ mediaId: media1Id }],
        }),
      ).rejects.toThrow(ConflictException);

      // Ảnh của người tải khác -> 403
      await expect(
        service.createPost(memberBranchA, {
          content: 'Mượn ảnh người khác',
          mediaItems: [{ mediaId: 'aaaa5555-5555-4555-8555-555555555555' }],
        }),
      ).rejects.toThrow(ForbiddenException);

      // Ảnh thuộc dòng họ khác -> 403
      await expect(
        service.createPost(memberBranchA, {
          content: 'Ảnh khác dòng họ',
          mediaItems: [{ mediaId: 'aaaa6666-6666-4666-8666-666666666666' }],
        }),
      ).rejects.toThrow(ForbiddenException);

      // Ảnh đã đính kèm vào bài khác -> 409 Conflict
      await expect(
        service.createPost(memberBranchA, {
          content: 'Dùng lại ảnh đã đính kèm',
          mediaItems: [{ mediaId: 'aaaa7777-7777-4777-8777-777777777777' }],
        }),
      ).rejects.toThrow(ConflictException);

      // Race condition (TOCTOU): DB ném P2002 từ partial unique index -> chuyển thành 409 Conflict
      const raceHarness = makeHarness({
        postCreateError: { code: 'P2002' },
      });
      await expect(
        raceHarness.service.createPost(memberBranchA, {
          content: 'Đính kèm song song cùng mediaAssetId',
          mediaItems: [{ mediaId: media1Id }],
        }),
      ).rejects.toThrow(ConflictException);

      // Ảnh không tồn tại -> 404
      await expect(
        service.createPost(memberBranchA, {
          content: 'Ảnh không tồn tại',
          mediaItems: [{ mediaId: 'aaaa9999-9999-4999-8999-999999999999' }],
        }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  // ───────────────────────── Khung nội dung nhúng (embedType / embedPayload) ─────────────────────────

  describe('Hợp đồng nội dung nhúng (embedType: NORMAL | MEMORIAL | EVENT | FUNDRAISING | SHARE)', () => {
    it('chỉ lưu ID/trường cho phép và tải dữ liệu hiển thị trực tiếp từ bản ghi gốc cho MEMORIAL, EVENT, FUNDRAISING, SHARE', async () => {
      const { service, prisma } = makeHarness();

      const memorialPost = await service.createPost(memberBranchA, {
        content: 'Tưởng niệm ngày giỗ Cụ Tổ',
        category: 'TIN_BUON',
        embedType: PostEmbedType.MEMORIAL,
        embedPayload: {
          profileId: memorialProfileId,
        },
      });
      expect(memorialPost.embedType).toBe(PostEmbedType.MEMORIAL);
      expect(memorialPost.embedPayload).toMatchObject({
        profileId: memorialProfileId,
        available: true,
        isAnonymous: false,
        fullName: 'Cụ Nguyễn Phúc Khang',
        status: MemberStatus.DECEASED,
        deathDate: '1980-05-10',
        deathCalendar: CalendarType.LUNAR,
      });
      // Đảm bảo chỉ lưu đúng { profileId } trong DB
      expect((prisma.post.create as jest.Mock).mock.calls[0][0].data.embedPayload).toEqual({
        profileId: memorialProfileId,
      });

      const eventPost = await service.createPost(memberBranchA, {
        content: 'Thông báo họp mặt đầu xuân',
        embedType: PostEmbedType.EVENT,
        embedPayload: {
          eventId: eventPublicId,
        },
      });
      expect(eventPost.embedType).toBe(PostEmbedType.EVENT);
      expect(eventPost.embedPayload).toMatchObject({
        eventId: eventPublicId,
        available: true,
        cancelled: false,
        title: 'Họp mặt đầu xuân Bính Ngọ',
        location: 'Nhà thờ Tổ dòng họ Nguyễn',
      });
      expect((prisma.post.create as jest.Mock).mock.calls[1][0].data.embedPayload).toEqual({
        eventId: eventPublicId,
      });

      const fundraisingPost = await service.createPost(memberBranchA, {
        content: 'Kêu gọi đóng góp quỹ khuyến học',
        category: 'KHUYEN_HOC_THANH_TICH',
        embedType: PostEmbedType.FUNDRAISING,
        embedPayload: {
          campaignId: campaignPublicId,
          targetAmount: 50_000_000,
        },
      });
      expect(fundraisingPost.embedType).toBe(PostEmbedType.FUNDRAISING);
      expect(fundraisingPost.embedPayload).toMatchObject({
        campaignId: campaignPublicId,
        available: true,
        name: 'Quỹ khuyến học 2026',
        fundName: 'Quỹ Khuyến học Toàn họ',
        fundScope: FundScope.CLAN,
        targetAmount: 50_000_000,
      });
      expect((prisma.post.create as jest.Mock).mock.calls[2][0].data.embedPayload).toEqual({
        campaignId: campaignPublicId,
        targetAmount: 50_000_000,
      });

      const sharePost = await service.createPost(memberBranchA, {
        content: 'Chia sẻ lại bài viết toàn họ',
        scope: 'TOAN_HO',
        embedType: PostEmbedType.SHARE,
        embedPayload: {
          targetPostId: postPublicId,
          quote: 'Rất ý nghĩa!',
        },
      });
      expect(sharePost.embedType).toBe(PostEmbedType.SHARE);
      expect(sharePost.embedPayload).toMatchObject({
        targetPostId: postPublicId,
        available: true,
        quote: 'Rất ý nghĩa!',
        content: 'Nội dung thật từ bài viết toàn họ',
        authorName: 'Nguyễn Văn Gốc',
      });
      expect((prisma.post.create as jest.Mock).mock.calls[3][0].data.embedPayload).toEqual({
        targetPostId: postPublicId,
        quote: 'Rất ý nghĩa!',
      });
    });

    it('chặn trường ngoài danh sách cho phép (chống giả mạo fullName/bio/authorName/content/bankAccount), kiểm tra tồn tại & phạm vi chi cho EVENT và FUNDRAISING', async () => {
      const { service } = makeHarness();

      // NORMAL không được gửi kèm embedPayload
      await expect(
        service.createPost(memberBranchA, {
          content: 'Bài thường nhưng lại kèm payload',
          embedType: PostEmbedType.NORMAL,
          embedPayload: { foo: 'bar' },
        }),
      ).rejects.toThrow(BadRequestException);

      // MEMORIAL gửi kèm fullName / bio tùy ý -> 400 (chặn lưu dữ liệu client để bảo vệ BR-13)
      await expect(
        service.createPost(memberBranchA, {
          content: 'Tưởng niệm kèm bio tự gửi',
          embedType: PostEmbedType.MEMORIAL,
          embedPayload: {
            profileId: memorialProfileId,
            fullName: 'Cụ Giả',
            bio: 'Tiểu sử nhạy cảm',
          },
        }),
      ).rejects.toThrow(BadRequestException);

      // SHARE gửi kèm authorName / content bịa -> 400
      await expect(
        service.createPost(memberBranchA, {
          content: 'Chia sẻ bịa nội dung',
          embedType: PostEmbedType.SHARE,
          embedPayload: {
            targetPostId: postPublicId,
            authorName: 'Trưởng họ giả',
            content: 'Nội dung bịa đặt',
          },
        }),
      ).rejects.toThrow(BadRequestException);

      // FUNDRAISING gửi kèm title / bankAccount bịa -> 400
      await expect(
        service.createPost(memberBranchA, {
          content: 'Đợt quyên góp giả mạo STK',
          embedType: PostEmbedType.FUNDRAISING,
          embedPayload: {
            campaignId: campaignPublicId,
            title: 'Quỹ giả',
            bankAccount: '999988887777',
          },
        }),
      ).rejects.toThrow(BadRequestException);

      // EVENT gửi kèm title tùy ý -> 400
      await expect(
        service.createPost(memberBranchA, {
          content: 'Sự kiện gửi thừa title',
          embedType: PostEmbedType.EVENT,
          embedPayload: { eventId: eventPublicId, title: 'Sự kiện giả' },
        }),
      ).rejects.toThrow(BadRequestException);

      // EVENT không tồn tại (404) / khác dòng họ (404) / đã hủy (400) / chi khác (403) / lộ sự kiện chi ra TOAN_HO (403)
      await expect(
        service.createPost(memberBranchA, {
          content: 'Sự kiện không tồn tại',
          embedType: PostEmbedType.EVENT,
          embedPayload: { eventId: '66666666-6666-4666-8666-666666666699' },
        }),
      ).rejects.toThrow(NotFoundException);
      await expect(
        service.createPost(memberBranchA, {
          content: 'Sự kiện dòng họ khác',
          embedType: PostEmbedType.EVENT,
          embedPayload: { eventId: eventOtherClanId },
        }),
      ).rejects.toThrow(NotFoundException);
      await expect(
        service.createPost(memberBranchA, {
          content: 'Sự kiện đã hủy',
          embedType: PostEmbedType.EVENT,
          embedPayload: { eventId: eventCancelledId },
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.createPost(memberBranchA, {
          content: 'Sự kiện Chi B bởi thành viên Chi A',
          scope: 'TRONG_CHI',
          branchId: branchA,
          embedType: PostEmbedType.EVENT,
          embedPayload: { eventId: eventBranchBId },
        }),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        service.createPost(memberBranchA, {
          content: 'Nhúng sự kiện nội bộ Chi A ra Toàn họ',
          scope: 'TOAN_HO',
          embedType: PostEmbedType.EVENT,
          embedPayload: { eventId: eventBranchAId },
        }),
      ).rejects.toThrow(ForbiddenException);

      // FUNDRAISING không tồn tại (404) / khác dòng họ (404) / chi khác (403) / lộ quỹ chi ra TOAN_HO (403)
      await expect(
        service.createPost(memberBranchA, {
          content: 'Đợt quyên góp không tồn tại',
          embedType: PostEmbedType.FUNDRAISING,
          embedPayload: { campaignId: '77777777-7777-4777-8777-777777777799' },
        }),
      ).rejects.toThrow(NotFoundException);
      await expect(
        service.createPost(memberBranchA, {
          content: 'Đợt quyên góp dòng họ khác',
          embedType: PostEmbedType.FUNDRAISING,
          embedPayload: { campaignId: campaignOtherClanId },
        }),
      ).rejects.toThrow(NotFoundException);
      await expect(
        service.createPost(memberBranchA, {
          content: 'Quỹ Chi B bởi thành viên Chi A',
          scope: 'TRONG_CHI',
          branchId: branchA,
          embedType: PostEmbedType.FUNDRAISING,
          embedPayload: { campaignId: campaignBranchBId },
        }),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        service.createPost(memberBranchA, {
          content: 'Nhúng quỹ nội bộ Chi A ra Toàn họ',
          scope: 'TOAN_HO',
          embedType: PostEmbedType.FUNDRAISING,
          embedPayload: { campaignId: campaignBranchAId },
        }),
      ).rejects.toThrow(ForbiddenException);

      // MEMORIAL thiếu profileId UUID -> 400
      await expect(
        service.createPost(memberBranchA, {
          content: 'Thiếu profileId',
          embedType: PostEmbedType.MEMORIAL,
          embedPayload: { fullName: 'Cụ Tổ' },
        }),
      ).rejects.toThrow(BadRequestException);

      // MEMORIAL nhúng hồ sơ khác dòng họ (404) hoặc đã xóa mềm REMOVED (400)
      const memorialGuard = makeHarness({
        profilesById: {
          '55555555-5555-4555-8555-555555555556': {
            id: '55555555-5555-4555-8555-555555555556',
            clanId: otherClanId,
            branchId: null,
            status: MemberStatus.DECEASED,
            fullName: 'Hồ sơ dòng họ khác',
          },
          '55555555-5555-4555-8555-555555555557': {
            id: '55555555-5555-4555-8555-555555555557',
            clanId,
            branchId: branchA,
            status: MemberStatus.REMOVED,
            fullName: 'Hồ sơ đã xóa mềm',
          },
        },
      });
      await expect(
        memorialGuard.service.createPost(memberBranchA, {
          content: 'Tưởng niệm hồ sơ dòng họ khác',
          embedType: PostEmbedType.MEMORIAL,
          embedPayload: { profileId: '55555555-5555-4555-8555-555555555556' },
        }),
      ).rejects.toThrow(NotFoundException);
      await expect(
        memorialGuard.service.createPost(memberBranchA, {
          content: 'Tưởng niệm hồ sơ đã xóa mềm',
          embedType: PostEmbedType.MEMORIAL,
          embedPayload: { profileId: '55555555-5555-4555-8555-555555555557' },
        }),
      ).rejects.toThrow(BadRequestException);

      // FUNDRAISING targetAmount âm -> 400
      await expect(
        service.createPost(memberBranchA, {
          content: 'Quỹ số âm',
          embedType: PostEmbedType.FUNDRAISING,
          embedPayload: {
            campaignId: campaignPublicId,
            targetAmount: -100,
          },
        }),
      ).rejects.toThrow(BadRequestException);

      // SHARE bài viết đã ẩn (HIDDEN) -> 400
      await expect(
        service.createPost(memberBranchA, {
          content: 'Chia sẻ bài ẩn',
          embedType: PostEmbedType.SHARE,
          embedPayload: { targetPostId: postHiddenId },
        }),
      ).rejects.toThrow(BadRequestException);

      // SHARE bài nội bộ Chi B bởi thành viên Chi A -> 403
      await expect(
        service.createPost(memberBranchA, {
          content: 'Chia sẻ lén bài Chi B',
          embedType: PostEmbedType.SHARE,
          embedPayload: { targetPostId: postBranchBId },
        }),
      ).rejects.toThrow(ForbiddenException);

      // SHARE bài nội bộ Chi A ra phạm vi TOAN_HO -> 403 (chặn lộ bài nội bộ chi)
      await expect(
        service.createPost(memberBranchA, {
          content: 'Chia sẻ bài Chi A ra Toàn họ',
          scope: 'TOAN_HO',
          embedType: PostEmbedType.SHARE,
          embedPayload: { targetPostId: postBranchAId },
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('GET /posts tự động ẩn MEMORIAL khi hồ sơ chuyển sang REMOVED (BR-13), ẩn SHARE khi bài gốc bị HIDDEN/DELETED và ẩn EVENT khi sự kiện bị hủy', async () => {
      const removedMemorialId = '55555555-5555-4555-8555-555555555599';
      const postAuthor = {
        id: memberBranchA.id,
        displayName: 'Nguyễn Văn A',
        profile: {
          id: 'prof-a',
          fullName: 'Nguyễn Văn A',
          status: MemberStatus.ALIVE,
          branchId: branchA,
          generation: 3,
        },
      };

      const { service } = makeHarness({
        profilesById: {
          [removedMemorialId]: {
            id: removedMemorialId,
            clanId,
            branchId: branchA,
            status: MemberStatus.REMOVED,
            fullName: 'Nguyễn Văn Bí Mật',
            generation: 2,
            deathDate: new Date('1990-01-01T00:00:00.000Z'),
            deathCalendar: CalendarType.LUNAR,
            branch: { name: 'Chi Trưởng' },
          },
        },
        feedPosts: [
          {
            id: 'f1111111-1111-4111-8111-111111111111',
            clanId,
            branchId: null,
            authorId: memberBranchA.id,
            category: 'TIN_BUON',
            content: 'Tưởng niệm người thân',
            embedType: PostEmbedType.MEMORIAL,
            // Mô phỏng dữ liệu cũ có chứa fullName / bio trong JSON DB -> khi đọc vẫn phải che tuyệt đối
            embedPayload: {
              profileId: removedMemorialId,
              fullName: 'Nguyễn Văn Bí Mật',
              bio: 'Tiểu sử nhạy cảm không được phép lộ',
            },
            pinned: false,
            official: false,
            status: ContentStatus.PUBLISHED,
            createdAt: new Date('2026-12-20T10:00:00.000Z'),
            branch: null,
            author: postAuthor,
            attachments: [],
            _count: { comments: 0 },
          },
          {
            id: 'f2222222-2222-4222-8222-222222222222',
            clanId,
            branchId: null,
            authorId: memberBranchA.id,
            category: 'KY_NIEM_GIA_DINH',
            content: 'Chia sẻ lại bài viết',
            embedType: PostEmbedType.SHARE,
            // Bài gốc đã chuyển sang HIDDEN (kể cả JSON cũ có lưu authorName/content giả cũng không được trả ra)
            embedPayload: {
              targetPostId: postHiddenId,
              quote: 'Ghi chú chia sẻ',
              authorName: 'Tác giả bịa',
              content: 'Nội dung bịa',
            },
            pinned: false,
            official: false,
            status: ContentStatus.PUBLISHED,
            createdAt: new Date('2026-12-20T09:00:00.000Z'),
            branch: null,
            author: postAuthor,
            attachments: [],
            _count: { comments: 0 },
          },
          {
            id: 'f3333333-3333-4333-8333-333333333333',
            clanId,
            branchId: null,
            authorId: memberBranchA.id,
            category: 'BAO_HY',
            content: 'Nhắc lịch sự kiện',
            embedType: PostEmbedType.EVENT,
            embedPayload: {
              eventId: eventCancelledId,
              title: 'Tên sự kiện lưu cũ',
            },
            pinned: false,
            official: false,
            status: ContentStatus.PUBLISHED,
            createdAt: new Date('2026-12-20T08:00:00.000Z'),
            branch: null,
            author: postAuthor,
            attachments: [],
            _count: { comments: 0 },
          },
        ],
      });

      const listed = await service.listPosts(memberBranchA, {});
      expect(listed.items).toHaveLength(3);

      // 1) MEMORIAL của hồ sơ REMOVED -> BR-13 Khuyết danh, không lộ họ tên thật, profileId hay bio
      expect(listed.items[0].embedPayload).toEqual({
        profileId: null,
        systemGenerated: false,
        available: false,
        isAnonymous: true,
        fullName: 'Khuyết danh',
        status: MemberStatus.REMOVED,
        generation: null,
        branchId: null,
        branchName: null,
        deathDate: null,
        deathCalendar: null,
      });
      expect(JSON.stringify(listed.items[0].embedPayload)).not.toContain('Nguyễn Văn Bí Mật');
      expect(JSON.stringify(listed.items[0].embedPayload)).not.toContain('Tiểu sử nhạy cảm');

      // 2) SHARE của bài viết đã HIDDEN -> ẩn toàn bộ nội dung/tác giả gốc và không trả dữ liệu bịa
      expect(listed.items[1].embedPayload).toEqual({
        targetPostId: postHiddenId,
        available: false,
        quote: 'Ghi chú chia sẻ',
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
      expect(JSON.stringify(listed.items[1].embedPayload)).not.toContain('Nội dung bài đã bị ẩn');
      expect(JSON.stringify(listed.items[1].embedPayload)).not.toContain('Tác giả bịa');
      expect(JSON.stringify(listed.items[1].embedPayload)).not.toContain('Nội dung bịa');

      // 3) EVENT đã bị hủy -> available = false, cancelled = true, không trả title lưu cũ
      expect(listed.items[2].embedPayload).toMatchObject({
        eventId: eventCancelledId,
        available: false,
        cancelled: true,
        title: null,
      });
      expect(JSON.stringify(listed.items[2].embedPayload)).not.toContain('Tên sự kiện lưu cũ');
    });
  });

  // ───────────────────────── Danh sách ảnh bài viết & Album theo phạm vi quyền ─────────────────────────

  describe('GET /api/posts/:id/media và GET /api/posts/album', () => {
    const aliveAuthor = {
      id: 'acc-author',
      displayName: 'Nguyễn Văn An',
      profile: {
        id: 'prof-an',
        fullName: 'Nguyễn Văn An',
        status: MemberStatus.ALIVE,
        branchId: branchA,
        generation: 3,
      },
    };
    const removedAuthor = {
      id: 'acc-removed',
      displayName: 'Tên Ẩn',
      profile: {
        id: 'prof-removed',
        fullName: 'Tên Ẩn',
        status: MemberStatus.REMOVED,
        branchId: branchA,
        generation: 2,
      },
    };

    const albumDataset: MockAttachmentRecord[] = [
      {
        id: 'e0000000-0000-4000-8000-000000000001',
        postId: postPublicId,
        mediaAssetId: media1Id,
        fileName: 'toan-ho-1.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 100_000,
        storageKey: `clans/${clanId}/2026-12/toan-ho-1.jpg`,
        sortOrder: 0,
        caption: 'Ảnh toàn họ',
        createdAt: new Date('2026-12-20T08:00:00.000Z'),
        mediaAsset: {
          id: media1Id,
          status: MediaStatus.READY,
          kind: MediaKind.IMAGE,
          storageKey: `clans/${clanId}/2026-12/toan-ho-1.jpg`,
          thumbnailKey: `clans/${clanId}/2026-12/toan-ho-1.thumb.webp`,
          width: 1200,
          height: 800,
        },
        post: {
          id: postPublicId,
          clanId,
          branchId: null,
          category: 'BAO_HY',
          status: ContentStatus.PUBLISHED,
          authorId: aliveAuthor.id,
          createdAt: new Date('2026-12-20T08:00:00.000Z'),
          branch: null,
          author: aliveAuthor,
        },
      },
      {
        id: 'e0000000-0000-4000-8000-000000000002',
        postId: postBranchAId,
        mediaAssetId: media2Id,
        fileName: 'chi-a-1.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 110_000,
        storageKey: `clans/${clanId}/2026-12/chi-a-1.jpg`,
        sortOrder: 0,
        caption: 'Ảnh Chi Trưởng',
        createdAt: new Date('2026-12-20T07:00:00.000Z'),
        mediaAsset: {
          id: media2Id,
          status: MediaStatus.READY,
          kind: MediaKind.IMAGE,
          storageKey: `clans/${clanId}/2026-12/chi-a-1.jpg`,
          thumbnailKey: `clans/${clanId}/2026-12/chi-a-1.thumb.webp`,
          width: 800,
          height: 600,
        },
        post: {
          id: postBranchAId,
          clanId,
          branchId: branchA,
          category: 'GOC_HOAI_NIEM',
          status: ContentStatus.PUBLISHED,
          authorId: removedAuthor.id,
          createdAt: new Date('2026-12-20T07:00:00.000Z'),
          branch: { name: 'Chi Trưởng' },
          author: removedAuthor,
        },
      },
      {
        id: 'e0000000-0000-4000-8000-000000000003',
        postId: postBranchBId,
        mediaAssetId: 'aaaa8888-8888-4888-8888-888888888888',
        fileName: 'chi-b-secret.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 120_000,
        storageKey: `clans/${clanId}/2026-12/chi-b-secret.jpg`,
        sortOrder: 0,
        caption: 'Ảnh nội bộ Chi Thứ',
        createdAt: new Date('2026-12-20T06:00:00.000Z'),
        mediaAsset: {
          id: 'aaaa8888-8888-4888-8888-888888888888',
          status: MediaStatus.READY,
          kind: MediaKind.IMAGE,
          storageKey: `clans/${clanId}/2026-12/chi-b-secret.jpg`,
          thumbnailKey: `clans/${clanId}/2026-12/chi-b-secret.thumb.webp`,
          width: 800,
          height: 600,
        },
        post: {
          id: postBranchBId,
          clanId,
          branchId: branchB,
          category: 'KY_NIEM_GIA_DINH',
          status: ContentStatus.PUBLISHED,
          authorId: aliveAuthor.id,
          createdAt: new Date('2026-12-20T06:00:00.000Z'),
          branch: { name: 'Chi Thứ' },
          author: aliveAuthor,
        },
      },
      {
        id: 'e0000000-0000-4000-8000-000000000004',
        postId: postHiddenId,
        mediaAssetId: 'aaaa9999-9999-4999-8999-999999999991',
        fileName: 'hidden-post.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 90_000,
        storageKey: `clans/${clanId}/2026-12/hidden.jpg`,
        sortOrder: 0,
        caption: 'Ảnh bài ẩn',
        createdAt: new Date('2026-12-20T05:00:00.000Z'),
        mediaAsset: {
          id: 'aaaa9999-9999-4999-8999-999999999991',
          status: MediaStatus.READY,
          kind: MediaKind.IMAGE,
          storageKey: `clans/${clanId}/2026-12/hidden.jpg`,
          thumbnailKey: null,
          width: 600,
          height: 400,
        },
        post: {
          id: postHiddenId,
          clanId,
          branchId: null,
          category: 'TIN_BUON',
          status: ContentStatus.HIDDEN,
          authorId: aliveAuthor.id,
          createdAt: new Date('2026-12-20T05:00:00.000Z'),
          branch: null,
          author: aliveAuthor,
        },
      },
      {
        id: 'e0000000-0000-4000-8000-000000000005',
        postId: postDeletedId,
        mediaAssetId: 'aaaa9999-9999-4999-8999-999999999992',
        fileName: 'deleted-post.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 90_000,
        storageKey: `clans/${clanId}/2026-12/deleted.jpg`,
        sortOrder: 0,
        caption: 'Ảnh bài đã xóa',
        createdAt: new Date('2026-12-20T04:00:00.000Z'),
        mediaAsset: {
          id: 'aaaa9999-9999-4999-8999-999999999992',
          status: MediaStatus.READY,
          kind: MediaKind.IMAGE,
          storageKey: `clans/${clanId}/2026-12/deleted.jpg`,
          thumbnailKey: null,
          width: 600,
          height: 400,
        },
        post: {
          id: postDeletedId,
          clanId,
          branchId: branchA,
          category: 'TIN_BUON',
          status: ContentStatus.DELETED,
          authorId: aliveAuthor.id,
          createdAt: new Date('2026-12-20T04:00:00.000Z'),
          branch: { name: 'Chi Trưởng' },
          author: aliveAuthor,
        },
      },
    ];

    it('listPostMedia trả danh sách ảnh theo bài viết và chặn bài chi khác (403) / bài ẩn-xóa (400)', async () => {
      const { service, controller } = makeHarness({ albumRows: albumDataset });

      const publicMedia = await controller.listPostMedia(memberBranchA, postPublicId);
      expect(publicMedia).toHaveLength(1);
      expect(publicMedia[0].thumbnailUrl).toContain('toan-ho-1.thumb.webp');

      await expect(service.listPostMedia(memberBranchA, postBranchBId)).rejects.toThrow(
        ForbiddenException,
      );
      await expect(service.listPostMedia(memberBranchA, postHiddenId)).rejects.toThrow(
        BadRequestException,
      );
      await expect(service.listPostMedia(memberBranchA, postDeletedId)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('listAlbum chỉ trả ảnh thuộc bài PUBLISHED trong phạm vi quyền (TOAN_HO / TRONG_CHI), hỗ trợ cursor và ẩn danh tác giả REMOVED', async () => {
      const { service, controller } = makeHarness({ albumRows: albumDataset });

      // Thành viên Chi A: thấy ảnh TOAN_HO và Chi A; KHÔNG thấy Chi B, HIDDEN, DELETED
      const memberAlbum = await controller.listAlbum(memberBranchA, { scope: 'ALL' });
      expect(memberAlbum.items.map((i) => i.id)).toEqual([
        'e0000000-0000-4000-8000-000000000001',
        'e0000000-0000-4000-8000-000000000002',
      ]);
      expect(memberAlbum.items[1].author).toMatchObject({
        displayName: 'Khuyết danh',
        isAnonymous: true,
        profileId: null,
      });
      expect(JSON.stringify(memberAlbum)).not.toContain('chi-b-secret.jpg');
      expect(JSON.stringify(memberAlbum)).not.toContain('hidden-post.jpg');
      expect(JSON.stringify(memberAlbum)).not.toContain('deleted-post.jpg');

      // Chặn thành viên Chi A lọc album Chi B (403) và chặn scope=TOAN_HO + branchId (400)
      await expect(
        service.listAlbum(memberBranchA, { scope: 'TRONG_CHI', branchId: branchB }),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        service.listAlbum(clanHead, { scope: 'TOAN_HO', branchId: branchA }),
      ).rejects.toThrow(BadRequestException);

      // Trưởng họ xem được toàn bộ 3 ảnh PUBLISHED (gồm cả Chi B) với phân trang cursor
      const headPage1 = await service.listAlbum(clanHead, { limit: 2 });
      expect(headPage1.items).toHaveLength(2);
      expect(headPage1.nextCursor).toBe('e0000000-0000-4000-8000-000000000002');
      const headPage2 = await service.listAlbum(clanHead, {
        limit: 2,
        cursor: headPage1.nextCursor!,
      });
      expect(headPage2.items.map((i) => i.id)).toEqual(['e0000000-0000-4000-8000-000000000003']);
      expect(headPage2.nextCursor).toBeNull();

      // Lỗi ký URL 1 ảnh từ MinIO/S3 KHÔNG được làm sập 500 cả trang album
      const flakyStorage = makeHarness({
        albumRows: albumDataset,
        failingStorageKeys: [`clans/${clanId}/2026-12/toan-ho-1.jpg`],
      });
      const resilientAlbum = await flakyStorage.service.listAlbum(memberBranchA, { scope: 'ALL' });
      expect(resilientAlbum.items).toHaveLength(2);
      expect(resilientAlbum.items[0].url).toBeNull();
      expect(resilientAlbum.items[0].thumbnailUrl).toBeNull();
      expect(resilientAlbum.items[1].url).toContain('chi-a-1.jpg');
    });

    it('ValidationPipe xác thực chặt CreatePostDto (mediaItems, embedType) và ListAlbumQueryDto', async () => {
      const pipe = new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      });

      const validPost = (await pipe.transform(
        {
          content: '  Ảnh gia phả  ',
          embedType: 'EVENT',
          embedPayload: { eventId: '66666666-6666-4666-8666-666666666666' },
          mediaItems: [{ mediaId: media1Id, caption: '  Ảnh 1  ', sortOrder: '0' }],
        },
        { type: 'body', metatype: CreatePostDto },
      )) as CreatePostDto;
      expect(validPost.mediaItems?.[0]).toMatchObject({
        mediaId: media1Id,
        caption: 'Ảnh 1',
        sortOrder: 0,
      });

      await expect(
        pipe.transform(
          { content: 'Test', embedType: 'INVALID_EMBED' },
          { type: 'body', metatype: CreatePostDto },
        ),
      ).rejects.toThrow(BadRequestException);

      const validAlbumQuery = (await pipe.transform(
        { scope: 'TRONG_CHI', category: 'Báo hỷ', limit: '12' },
        { type: 'query', metatype: ListAlbumQueryDto },
      )) as ListAlbumQueryDto;
      expect(validAlbumQuery).toMatchObject({
        scope: 'TRONG_CHI',
        category: 'BAO_HY',
        limit: 12,
      });
    });

    it('Phase 4: cho phép đăng bài kết hợp ảnh + 1 video (trả kind, durationSec, tự gắn clanId nếu null); listPostMedia trả cả hai nhưng listAlbum chỉ trả IMAGE', async () => {
      const videoId = 'aaaa4444-4444-4444-8444-444444444499';
      const imgAsset = makeAsset(media1Id, { clanId: null });
      const videoAsset = makeAsset(videoId, {
        kind: MediaKind.VIDEO,
        mimeType: 'video/mp4',
        fileName: 'clip.mp4',
        storageKey: `clans/${clanId}/2026-12/${videoId}.mp4`,
        thumbnailKey: null,
        durationSec: 42,
      });

      const createdAt = new Date('2026-12-24T05:00:00.000Z');
      const albumDataset: MockAttachmentRecord[] = [
        {
          id: 'e1000000-0000-4000-8000-000000000001',
          postId: postPublicId,
          mediaAssetId: media1Id,
          fileName: imgAsset.fileName,
          mimeType: imgAsset.mimeType,
          sizeBytes: imgAsset.sizeBytes,
          storageKey: imgAsset.storageKey,
          sortOrder: 0,
          caption: 'Ảnh kỷ niệm',
          createdAt,
          mediaAsset: {
            id: imgAsset.id,
            status: imgAsset.status,
            kind: MediaKind.IMAGE,
            storageKey: imgAsset.storageKey,
            thumbnailKey: imgAsset.thumbnailKey,
            width: imgAsset.width,
            height: imgAsset.height,
            durationSec: null,
          },
          post: {
            id: postPublicId,
            clanId,
            branchId: null,
            category: 'KY_NIEM_GIA_DINH',
            status: ContentStatus.PUBLISHED,
            authorId: memberBranchA.id,
            createdAt,
            branch: null,
            author: {
              id: memberBranchA.id,
              displayName: 'Nguyễn Văn A',
              profile: {
                id: 'prof-a',
                fullName: 'Nguyễn Văn A',
                status: MemberStatus.ALIVE,
                branchId: branchA,
                generation: 3,
              },
            },
          },
        },
        {
          id: 'e1000000-0000-4000-8000-000000000002',
          postId: postPublicId,
          mediaAssetId: videoId,
          fileName: videoAsset.fileName,
          mimeType: videoAsset.mimeType,
          sizeBytes: videoAsset.sizeBytes,
          storageKey: videoAsset.storageKey,
          sortOrder: 1,
          caption: 'Video kỷ niệm',
          createdAt,
          mediaAsset: {
            id: videoAsset.id,
            status: videoAsset.status,
            kind: MediaKind.VIDEO,
            storageKey: videoAsset.storageKey,
            thumbnailKey: null,
            width: null,
            height: null,
            durationSec: 42,
          },
          post: {
            id: postPublicId,
            clanId,
            branchId: null,
            category: 'KY_NIEM_GIA_DINH',
            status: ContentStatus.PUBLISHED,
            authorId: memberBranchA.id,
            createdAt,
            branch: null,
            author: {
              id: memberBranchA.id,
              displayName: 'Nguyễn Văn A',
              profile: {
                id: 'prof-a',
                fullName: 'Nguyễn Văn A',
                status: MemberStatus.ALIVE,
                branchId: branchA,
                generation: 3,
              },
            },
          },
        },
      ];

      const { service, prisma } = makeHarness({
        assets: [imgAsset, videoAsset],
        albumRows: albumDataset,
      });

      const created = await service.createPost(memberBranchA, {
        content: 'Chia sẻ ảnh và video họp mặt gia đình',
        mediaItems: [
          { mediaId: media1Id, caption: 'Ảnh kỷ niệm', sortOrder: 0 },
          { mediaId: videoId, caption: 'Video kỷ niệm', sortOrder: 1 },
        ],
      });

      expect(created.media).toHaveLength(2);
      expect(created.media[0]).toMatchObject({
        kind: MediaKind.IMAGE,
        caption: 'Ảnh kỷ niệm',
        durationSec: null,
      });
      expect(created.media[1]).toMatchObject({
        kind: MediaKind.VIDEO,
        caption: 'Video kỷ niệm',
        durationSec: 42,
      });
      // Ảnh có clanId = null được tự gắn vào dòng họ của bài viết
      expect(imgAsset.clanId).toBe(clanId);
      expect((prisma as any).mediaAsset.updateMany).toHaveBeenCalledWith({
        where: { id: { in: [media1Id] }, clanId: null },
        data: { clanId },
      });

      // listPostMedia trả cả IMAGE và VIDEO
      const postMedia = await service.listPostMedia(memberBranchA, postPublicId);
      expect(postMedia.map((m) => m.kind)).toEqual([MediaKind.IMAGE, MediaKind.VIDEO]);

      // listAlbum vẫn chỉ trả IMAGE (không lẫn video)
      const album = await service.listAlbum(memberBranchA, { scope: 'ALL' });
      expect(album.items.map((m) => m.kind)).toEqual([MediaKind.IMAGE]);
    });

    it('BR-13 & recurringYearly trên embed EVENT: che tên thật hồ sơ REMOVED và tính kỳ kế tiếp cho lịch giỗ có solarDate đã qua', async () => {
      const removedProfileId = '55555555-5555-4555-8555-555555555599';
      const removedEventId = '66666666-6666-4666-8666-666666666699';
      const postId = '77777777-7777-4777-8777-777777777799';
      const todayKey = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const staleYear = Number(todayKey.slice(0, 4)) - 1;

      const { service } = makeHarness({
        profilesById: {
          [removedProfileId]: {
            id: removedProfileId,
            clanId,
            branchId: branchA,
            status: MemberStatus.REMOVED,
            fullName: 'Nguyễn Văn Bí Mật',
          },
        },
        eventsById: {
          [removedEventId]: {
            id: removedEventId,
            clanId,
            branchId: null,
            sourceProfileId: removedProfileId,
            title: 'Ngày giỗ Nguyễn Văn Bí Mật',
            description: 'Lịch giỗ tự động của Nguyễn Văn Bí Mật',
            location: 'Từ đường',
            calendar: CalendarType.SOLAR,
            originalDate: '1980-01-05',
            solarDate: new Date(`${staleYear}-01-05T00:00:00.000Z`),
            recurringYearly: true,
            cancelled: false,
          },
        },
        feedPosts: [
          {
            id: postId,
            clanId,
            branchId: null,
            authorId: memberBranchA.id,
            category: 'SINH_HOAT_CHUNG',
            content: 'Thông báo ngày giỗ',
            embedType: PostEmbedType.EVENT,
            embedPayload: { eventId: removedEventId },
            pinned: false,
            official: false,
            status: ContentStatus.PUBLISHED,
            createdAt: new Date('2026-12-20T10:00:00.000Z'),
            branch: null,
            author: {
              id: memberBranchA.id,
              displayName: 'Nguyễn Văn A',
              profile: {
                id: 'prof-a',
                fullName: 'Nguyễn Văn A',
                status: MemberStatus.ALIVE,
                branchId: branchA,
                generation: 3,
              },
            },
            attachments: [],
            _count: { comments: 0 },
          },
        ],
      });

      const created = await service.createPost(memberBranchA, {
        content: 'Thông báo ngày giỗ',
        embedType: PostEmbedType.EVENT,
        embedPayload: { eventId: removedEventId },
      });
      const createdEmbed = created.embedPayload as Record<string, unknown>;
      expect(createdEmbed.title).toBe('Ngày giỗ (Khuyết danh)');
      expect(createdEmbed.description).toBeNull();
      expect(JSON.stringify(createdEmbed)).not.toContain('Nguyễn Văn Bí Mật');

      const res = await service.listPosts(memberBranchA, {});
      expect(res.items).toHaveLength(1);
      const embed = res.items[0].embedPayload as Record<string, unknown>;
      expect(embed.available).toBe(true);
      expect(embed.title).toBe('Ngày giỗ (Khuyết danh)');
      expect(embed.description).toBeNull();
      expect(JSON.stringify(embed)).not.toContain('Nguyễn Văn Bí Mật');
      // Kỳ giỗ lặp hằng năm trên thẻ bảng tin cũng tự chiếu sang kỳ >= hôm nay
      expect(typeof embed.solarDate).toBe('string');
      expect((embed.solarDate as string) >= todayKey).toBe(true);
      expect(embed.solarDate).toMatch(/^\d{4}-01-05$/);
    });
  });
});
