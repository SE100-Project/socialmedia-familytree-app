import { BadRequestException, ForbiddenException, NotFoundException, ValidationPipe } from '@nestjs/common';
import {
  AccountStatus,
  CalendarType,
  ContentStatus,
  Gender,
  MediaStatus,
  MemberStatus,
  PostEmbedType,
  PostTagStatus,
  Prisma,
  RoleType,
  VisibilityScope,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { ANONYMOUS_PROFILE_NAME } from '../genealogy/profile-privacy.mapper';
import { MediaService } from '../media/media.service';
import { NotificationService } from '../notifications/notification.service';
import { buildPostVisibilityScope } from '../notifications/post-visibility.helper';
import { PrismaService } from '../prisma/prisma.service';
import { ListMemorialWallQueryDto, ListProfileWallQueryDto } from './dto';
import { FeedService } from './feed.service';
import { ProfileWallController } from './profile-wall.controller';
import { ProfileWallService } from './profile-wall.service';
import { FeedContextService } from './feed-context.service';
import { FeedEmbedService } from './feed-embed.service';
import { FeedMediaService } from './feed-media.service';
import { FeedMentionService } from './feed-mention.service';
import { FeedShareService } from './feed-share.service';
import { PostTagService } from './post-tag.service';
import { ReactionService } from './reaction.service';

interface MockRole {
  type: RoleType;
  clanId: string;
  branchId: string | null;
  validTo: Date | null;
}

interface MockMediaRef {
  storageKey: string;
  thumbnailKey: string | null;
  status: MediaStatus;
}

interface MockProfile {
  id: string;
  clanId: string;
  branchId: string | null;
  accountId: string | null;
  fullName: string;
  gender: Gender;
  hometown: string | null;
  portraitMediaId: string | null;
  bio: string | null;
  birthDate: Date | null;
  deathDate: Date | null;
  deathCalendar: CalendarType | null;
  status: MemberStatus;
  generation: number | null;
  portraitMedia: MockMediaRef | null;
  privacy: {
    phoneScope: VisibilityScope;
    emailScope: VisibilityScope;
    addressScope: VisibilityScope;
    hometownScope: VisibilityScope;
    birthDateScope: VisibilityScope;
    bioScope: VisibilityScope;
    avatarScope: VisibilityScope;
    updatedAt: Date | null;
  } | null;
  avatarMedia: MockMediaRef | null;
  accountStatus: AccountStatus;
  roles: MockRole[];
}

interface MockPost {
  id: string;
  clanId: string;
  branchId: string | null;
  authorId: string;
  category: string;
  content: string;
  embedType: PostEmbedType;
  embedPayload: Prisma.JsonValue | null;
  pinned: boolean;
  official: boolean;
  status: ContentStatus;
  createdAt: Date;
}

interface MockTag {
  id: string;
  postId: string;
  postMediaId: string | null;
  taggedProfileId: string;
  taggedById: string;
  removedById: string | null;
  status: PostTagStatus;
  respondedAt: Date | null;
  removedAt: Date | null;
  createdAt: Date;
}

interface MockEvent {
  id: string;
  clanId: string;
  branchId: string | null;
  sourceProfileId: string | null;
  title: string;
  description: string | null;
  location: string | null;
  calendar: CalendarType;
  originalDate: string;
  solarDate: Date | null;
  recurringYearly: boolean;
  cancelled: boolean;
}

describe('ProfileWallService & ProfileWallController (B3-18)', () => {
  const clanId = '11111111-1111-4111-8111-111111111111';
  const otherClanId = '11111111-1111-4111-8111-111111111999';
  const branchA = '22222222-2222-4222-8222-222222222201';
  const branchB = '22222222-2222-4222-8222-222222222202';

  const profOwnerAId = '33333333-3333-4333-8333-333333333301';
  const profPeerAId = '33333333-3333-4333-8333-333333333302';
  const profMemberBId = '33333333-3333-4333-8333-333333333303';
  const profHeadId = '33333333-3333-4333-8333-333333333304';
  const profDeceasedId = '33333333-3333-4333-8333-333333333305';
  const profRemovedId = '33333333-3333-4333-8333-333333333306';
  const profOtherClanId = '33333333-3333-4333-8333-333333333399';
  const profDeceasedLinkedId = '33333333-3333-4333-8333-333333333307';

  const accOwnerAId = '44444444-4444-4444-8444-444444444401';
  const accPeerAId = '44444444-4444-4444-8444-444444444402';
  const accMemberBId = '44444444-4444-4444-8444-444444444403';
  const accHeadId = '44444444-4444-4444-8444-444444444404';
  const accOtherClanId = '44444444-4444-4444-8444-444444444499';
  const accUnlinkedId = '44444444-4444-4444-8444-444444444488';
  const accDeceasedLinkedId = '44444444-4444-4444-8444-444444444407';

  const postAuthoredPublicId = '55555555-5555-4555-8555-555555555501';
  const postAuthoredBranchAId = '55555555-5555-4555-8555-555555555502';
  const postSystemGeneratedId = '55555555-5555-4555-8555-555555555503';
  const postHiddenAuthoredId = '55555555-5555-4555-8555-555555555504';
  const postDeletedAuthoredId = '55555555-5555-4555-8555-555555555505';
  const postTagTargetId = '55555555-5555-4555-8555-555555555506';
  const postMentionOwnerPublicId = '55555555-5555-4555-8555-555555555507';
  const postShareOwnerPublicId = '55555555-5555-4555-8555-555555555508';
  const postShareEventWithProfileId = '55555555-5555-4555-8555-555555555515';
  const postForgedMentionBranchAOfBId = '55555555-5555-4555-8555-555555555509';
  const postMemorialSystemId = '55555555-5555-4555-8555-555555555510';
  const postMemorialManualId = '55555555-5555-4555-8555-555555555511';
  const postDeceasedMentionId = '55555555-5555-4555-8555-555555555512';
  const postDeceasedBranchAShareId = '55555555-5555-4555-8555-555555555513';
  const postDeceasedAuthoredId = '55555555-5555-4555-8555-555555555514';

  const eventMemorialId = '77777777-7777-4777-8777-777777777701';
  const eventBranchAMemorialId = '77777777-7777-4777-8777-777777777702';

  const ownerA: AuthUser = {
    id: accOwnerAId,
    email: 'ownera@clan.vn',
    status: AccountStatus.ACTIVE,
    clanId,
    profileId: profOwnerAId,
    profileLinks: [{ clanId, profileId: profOwnerAId }],
    roles: [],
  };

  const peerA: AuthUser = {
    id: accPeerAId,
    email: 'peera@clan.vn',
    status: AccountStatus.ACTIVE,
    clanId,
    profileId: profPeerAId,
    profileLinks: [{ clanId, profileId: profPeerAId }],
    roles: [],
  };

  const memberB: AuthUser = {
    id: accMemberBId,
    email: 'memberb@clan.vn',
    status: AccountStatus.ACTIVE,
    clanId,
    profileId: profMemberBId,
    profileLinks: [{ clanId, profileId: profMemberBId }],
    roles: [],
  };

  const clanHead: AuthUser = {
    id: accHeadId,
    email: 'head@clan.vn',
    status: AccountStatus.ACTIVE,
    clanId,
    profileId: profHeadId,
    profileLinks: [{ clanId, profileId: profHeadId }],
    roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }],
  };

  const otherClanUser: AuthUser = {
    id: accOtherClanId,
    email: 'other@clan.vn',
    status: AccountStatus.ACTIVE,
    clanId: otherClanId,
    profileId: profOtherClanId,
    profileLinks: [{ clanId: otherClanId, profileId: profOtherClanId }],
    roles: [],
  };

  const unlinkedUser: AuthUser = {
    id: accUnlinkedId,
    email: 'unlinked@clan.vn',
    status: AccountStatus.ACTIVE,
    clanId: null,
    profileId: null,
    profileLinks: [],
    roles: [],
  };

  function makeHarness() {
    const profiles: MockProfile[] = [
      {
        id: profOwnerAId,
        clanId,
        branchId: branchA,
        accountId: accOwnerAId,
        fullName: 'Nguyễn Chủ Hồ Sơ A',
        gender: Gender.MALE,
        hometown: 'Hà Nam',
        portraitMediaId: '88888888-8888-4888-8888-888888888801',
        bio: 'Tiểu sử riêng tư chủ hồ sơ A',
        birthDate: new Date('1990-05-12T00:00:00.000Z'),
        deathDate: null,
        deathCalendar: null,
        status: MemberStatus.ALIVE,
        generation: 4,
        portraitMedia: {
          storageKey: 'clans/portrait-owner-a.jpg',
          thumbnailKey: null,
          status: MediaStatus.READY,
        },
        privacy: {
          phoneScope: VisibilityScope.PRIVATE,
          emailScope: VisibilityScope.PRIVATE,
          addressScope: VisibilityScope.PRIVATE,
          hometownScope: VisibilityScope.CLAN,
          birthDateScope: VisibilityScope.BRANCH,
          bioScope: VisibilityScope.PRIVATE,
          avatarScope: VisibilityScope.PRIVATE,
          updatedAt: new Date('2026-12-01T00:00:00.000Z'),
        },
        avatarMedia: {
          storageKey: 'clans/account-avatar-owner-a.jpg',
          thumbnailKey: null,
          status: MediaStatus.READY,
        },
        accountStatus: AccountStatus.ACTIVE,
        roles: [],
      },
      {
        id: profPeerAId,
        clanId,
        branchId: branchA,
        accountId: accPeerAId,
        fullName: 'Nguyễn Cùng Chi A',
        gender: Gender.MALE,
        hometown: 'Hà Nam',
        portraitMediaId: null,
        bio: null,
        birthDate: null,
        deathDate: null,
        deathCalendar: null,
        status: MemberStatus.ALIVE,
        generation: 4,
        portraitMedia: null,
        privacy: null,
        avatarMedia: null,
        accountStatus: AccountStatus.ACTIVE,
        roles: [],
      },
      {
        id: profMemberBId,
        clanId,
        branchId: branchB,
        accountId: accMemberBId,
        fullName: 'Nguyễn Chi B',
        gender: Gender.FEMALE,
        hometown: 'Nam Định',
        portraitMediaId: null,
        bio: null,
        birthDate: null,
        deathDate: null,
        deathCalendar: null,
        status: MemberStatus.ALIVE,
        generation: 4,
        portraitMedia: null,
        privacy: null,
        avatarMedia: null,
        accountStatus: AccountStatus.ACTIVE,
        roles: [],
      },
      {
        id: profHeadId,
        clanId,
        branchId: branchA,
        accountId: accHeadId,
        fullName: 'Nguyễn Trưởng Họ',
        gender: Gender.MALE,
        hometown: 'Hà Nam',
        portraitMediaId: null,
        bio: null,
        birthDate: null,
        deathDate: null,
        deathCalendar: null,
        status: MemberStatus.ALIVE,
        generation: 3,
        portraitMedia: null,
        privacy: null,
        avatarMedia: null,
        accountStatus: AccountStatus.ACTIVE,
        roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null, validTo: null }],
      },
      {
        id: profDeceasedId,
        clanId,
        branchId: branchA,
        accountId: null,
        fullName: 'Cụ Nguyễn Tổ Phụ',
        gender: Gender.MALE,
        hometown: 'Bắc Ninh',
        portraitMediaId: '88888888-8888-4888-8888-888888888805',
        bio: 'Tiền nhân khai sáng Chi Trưởng',
        birthDate: new Date('1920-01-01T00:00:00.000Z'),
        deathDate: new Date('1999-03-14T00:00:00.000Z'),
        deathCalendar: CalendarType.LUNAR,
        status: MemberStatus.DECEASED,
        generation: 1,
        portraitMedia: {
          storageKey: 'clans/portrait-deceased.jpg',
          thumbnailKey: null,
          status: MediaStatus.READY,
        },
        privacy: null,
        avatarMedia: null,
        accountStatus: AccountStatus.LOCKED,
        roles: [],
      },
      {
        id: profDeceasedLinkedId,
        clanId,
        branchId: branchA,
        accountId: accDeceasedLinkedId,
        fullName: 'Cụ Nguyễn Có Tài Khoản',
        gender: Gender.MALE,
        hometown: 'Hà Nội',
        portraitMediaId: null,
        bio: 'Đã từng đăng bài trước khi mất',
        birthDate: null,
        deathDate: new Date('2024-08-10T00:00:00.000Z'),
        deathCalendar: CalendarType.SOLAR,
        status: MemberStatus.DECEASED,
        generation: 2,
        portraitMedia: null,
        privacy: null,
        avatarMedia: null,
        accountStatus: AccountStatus.LOCKED,
        roles: [],
      },
      {
        id: profRemovedId,
        clanId,
        branchId: branchA,
        accountId: null,
        fullName: 'Người Đã Xóa Mềm Bí Mật',
        gender: Gender.MALE,
        hometown: 'Nơi bí mật',
        portraitMediaId: null,
        bio: 'Tiểu sử bí mật không được lộ',
        birthDate: new Date('1980-01-01T00:00:00.000Z'),
        deathDate: null,
        deathCalendar: null,
        status: MemberStatus.REMOVED,
        generation: 4,
        portraitMedia: {
          storageKey: 'clans/secret-removed.jpg',
          thumbnailKey: null,
          status: MediaStatus.READY,
        },
        privacy: null,
        avatarMedia: null,
        accountStatus: AccountStatus.LOCKED,
        roles: [],
      },
      {
        id: profOtherClanId,
        clanId: otherClanId,
        branchId: null,
        accountId: accOtherClanId,
        fullName: 'Người Dòng Họ Khác',
        gender: Gender.MALE,
        hometown: 'Huế',
        portraitMediaId: null,
        bio: null,
        birthDate: null,
        deathDate: null,
        deathCalendar: null,
        status: MemberStatus.ALIVE,
        generation: 1,
        portraitMedia: null,
        privacy: null,
        avatarMedia: null,
        accountStatus: AccountStatus.ACTIVE,
        roles: [],
      },
    ];

    const posts: MockPost[] = [
      {
        id: postAuthoredPublicId,
        clanId,
        branchId: null,
        authorId: accOwnerAId,
        category: 'KY_NIEM_GIA_DINH',
        content: 'Bài toàn họ do Chủ Hồ Sơ A đăng (ghim)',
        embedType: PostEmbedType.NORMAL,
        embedPayload: null,
        pinned: true,
        official: false,
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-12-20T10:00:00.000Z'),
      },
      {
        id: postAuthoredBranchAId,
        clanId,
        branchId: branchA,
        authorId: accOwnerAId,
        category: 'BAO_HY',
        content: 'Bài nội bộ Chi A do Chủ Hồ Sơ A đăng',
        embedType: PostEmbedType.NORMAL,
        embedPayload: null,
        pinned: false,
        official: false,
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-12-20T09:00:00.000Z'),
      },
      {
        id: postSystemGeneratedId,
        clanId,
        branchId: null,
        authorId: accOwnerAId,
        category: 'KY_NIEM_GIA_DINH',
        content: 'Thẻ sự kiện hệ thống tự sinh',
        embedType: PostEmbedType.EVENT,
        embedPayload: { systemGenerated: true, eventId: eventMemorialId },
        pinned: false,
        official: false,
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-12-20T08:50:00.000Z'),
      },
      {
        id: postHiddenAuthoredId,
        clanId,
        branchId: null,
        authorId: accOwnerAId,
        category: 'KY_NIEM_GIA_DINH',
        content: 'Bài đã ẩn',
        embedType: PostEmbedType.NORMAL,
        embedPayload: null,
        pinned: false,
        official: false,
        status: ContentStatus.HIDDEN,
        createdAt: new Date('2026-12-20T08:40:00.000Z'),
      },
      {
        id: postDeletedAuthoredId,
        clanId,
        branchId: null,
        authorId: accOwnerAId,
        category: 'KY_NIEM_GIA_DINH',
        content: 'Bài đã xóa mềm',
        embedType: PostEmbedType.NORMAL,
        embedPayload: null,
        pinned: false,
        official: false,
        status: ContentStatus.DELETED,
        createdAt: new Date('2026-12-20T08:30:00.000Z'),
      },
      {
        id: postTagTargetId,
        clanId,
        branchId: null,
        authorId: accPeerAId,
        category: 'KY_NIEM_GIA_DINH',
        content: 'Ảnh chụp chung cả nhà',
        embedType: PostEmbedType.NORMAL,
        embedPayload: null,
        pinned: false,
        official: false,
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-12-20T08:00:00.000Z'),
      },
      {
        id: postMentionOwnerPublicId,
        clanId,
        branchId: null,
        authorId: accPeerAId,
        category: 'KHUYEN_HOC_THANH_TICH',
        content: `Chúc mừng @[Nguyễn Chủ Hồ Sơ A](${profOwnerAId}) đạt thành tích mới!`,
        embedType: PostEmbedType.NORMAL,
        embedPayload: null,
        pinned: false,
        official: false,
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-12-20T07:00:00.000Z'),
      },
      {
        id: postShareOwnerPublicId,
        clanId,
        branchId: null,
        authorId: accHeadId,
        category: 'KY_NIEM_GIA_DINH',
        content: 'Chia sẻ hồ sơ tiêu biểu của dòng họ',
        embedType: PostEmbedType.SHARE,
        embedPayload: { targetType: 'PROFILE', targetProfileId: profOwnerAId },
        pinned: false,
        official: false,
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-12-20T06:00:00.000Z'),
      },
      {
        id: postShareEventWithProfileId,
        clanId,
        branchId: null,
        authorId: accHeadId,
        category: 'KY_NIEM_GIA_DINH',
        content: 'Chia sẻ sự kiện nhưng mang kèm targetProfileId',
        embedType: PostEmbedType.SHARE,
        embedPayload: {
          targetType: 'EVENT',
          targetEventId: eventMemorialId,
          targetProfileId: profOwnerAId,
        },
        pinned: false,
        official: false,
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-12-20T05:30:00.000Z'),
      },
      {
        id: postForgedMentionBranchAOfBId,
        clanId,
        branchId: branchA,
        authorId: accPeerAId,
        category: 'KY_NIEM_GIA_DINH',
        content: `Nhắc tên sai phạm vi @[Nguyễn Chi B](${profMemberBId})`,
        embedType: PostEmbedType.NORMAL,
        embedPayload: null,
        pinned: false,
        official: false,
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-12-20T05:00:00.000Z'),
      },
      {
        id: postMemorialSystemId,
        clanId,
        branchId: null,
        authorId: accHeadId,
        category: 'GOC_HOAI_NIEM',
        content: 'Lịch giỗ: Ngày giỗ Cụ Nguyễn Tổ Phụ',
        embedType: PostEmbedType.MEMORIAL,
        embedPayload: {
          systemGenerated: true,
          eventId: eventMemorialId,
          profileId: profDeceasedId,
        },
        pinned: true,
        official: false,
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-12-19T12:00:00.000Z'),
      },
      {
        id: postMemorialManualId,
        clanId,
        branchId: null,
        authorId: accPeerAId,
        category: 'GOC_HOAI_NIEM',
        content: 'Con cháu tưởng niệm Cụ Nguyễn Tổ Phụ',
        embedType: PostEmbedType.MEMORIAL,
        embedPayload: { profileId: profDeceasedId },
        pinned: false,
        official: false,
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-12-19T11:00:00.000Z'),
      },
      {
        id: postDeceasedMentionId,
        clanId,
        branchId: null,
        authorId: accHeadId,
        category: 'KY_NIEM_GIA_DINH',
        content: `Kể chuyện xưa về @[Cụ Nguyễn Tổ Phụ](${profDeceasedId})`,
        embedType: PostEmbedType.NORMAL,
        embedPayload: null,
        pinned: false,
        official: false,
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-12-19T10:00:00.000Z'),
      },
      {
        id: postDeceasedBranchAShareId,
        clanId,
        branchId: branchA,
        authorId: accPeerAId,
        category: 'GOC_HOAI_NIEM',
        content: 'Chia sẻ hồ sơ cụ trong nội bộ Chi A',
        embedType: PostEmbedType.SHARE,
        embedPayload: { targetType: 'PROFILE', targetProfileId: profDeceasedId },
        pinned: false,
        official: false,
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-12-19T09:00:00.000Z'),
      },
      {
        id: postDeceasedAuthoredId,
        clanId,
        branchId: null,
        authorId: accDeceasedLinkedId,
        category: 'KY_NIEM_GIA_DINH',
        content: 'Lời dặn dò của Cụ Nguyễn Có Tài Khoản',
        embedType: PostEmbedType.NORMAL,
        embedPayload: null,
        pinned: false,
        official: false,
        status: ContentStatus.PUBLISHED,
        createdAt: new Date('2026-12-18T09:00:00.000Z'),
      },
    ];

    const tags: MockTag[] = [];
    let tagSeq = 1;

    const events: MockEvent[] = [
      {
        id: eventMemorialId,
        clanId,
        branchId: branchA,
        sourceProfileId: profDeceasedId,
        title: 'Ngày giỗ Cụ Nguyễn Tổ Phụ',
        description: 'Giỗ đầu tổ phụ Chi Trưởng',
        location: 'Nhà thờ Chi Trưởng',
        calendar: CalendarType.LUNAR,
        originalDate: '1999-03-14',
        solarDate: new Date('2027-04-20T00:00:00.000Z'),
        recurringYearly: true,
        cancelled: false,
      },
      {
        id: eventBranchAMemorialId,
        clanId,
        branchId: branchA,
        sourceProfileId: profDeceasedLinkedId,
        title: 'Ngày giỗ Cụ Nguyễn Có Tài Khoản',
        description: null,
        location: 'Nhà thờ Chi Trưởng',
        calendar: CalendarType.SOLAR,
        originalDate: '2024-08-10',
        solarDate: new Date('2027-08-10T00:00:00.000Z'),
        recurringYearly: true,
        cancelled: false,
      },
    ];

    const rawQueries: Array<{ text: string; values: unknown[] }> = [];
    let postFindManyCalls = 0;
    let eventFindFirstCalls = 0;

    const profileById = (id: string) => profiles.find((p) => p.id.toLowerCase() === id.toLowerCase());
    const profileByAccountId = (accId: string) =>
      profiles.find((p) => p.accountId === accId);

    const buildAuthorView = (authorId: string) => {
      const prof = profileByAccountId(authorId);
      return {
        id: authorId,
        displayName: prof?.fullName ?? 'Thành viên',
        avatarMedia: prof?.avatarMedia ?? null,
        profile: prof
          ? {
              id: prof.id,
              accountId: prof.accountId,
              fullName: prof.fullName,
              status: prof.status,
              branchId: prof.branchId,
              generation: prof.generation,
              portraitMedia: prof.portraitMedia,
              privacy: prof.privacy,
            }
          : null,
      };
    };

    const decorateProfileForPrisma = (p: MockProfile) => ({
      ...p,
      branch: p.branchId === branchA ? { name: 'Chi Trưởng' } : p.branchId === branchB ? { name: 'Chi Thứ' } : null,
      account: p.accountId
        ? {
            id: p.accountId,
            status: p.accountStatus,
            displayName: p.fullName,
            avatarMedia: p.avatarMedia,
            roles: p.roles,
          }
        : null,
      accountProfileLink: p.accountId
        ? {
            accountId: p.accountId,
            account: {
              id: p.accountId,
              status: p.accountStatus,
              displayName: p.fullName,
              avatarMedia: p.avatarMedia,
              roles: p.roles,
            },
          }
        : null,
    });

    const decoratePost = (p: MockPost) => ({
      ...p,
      branch: p.branchId === branchA ? { name: 'Chi Trưởng' } : p.branchId === branchB ? { name: 'Chi Thứ' } : null,
      author: buildAuthorView(p.authorId),
      attachments: [],
      _count: { comments: 0 },
    });

    const attachTagRelations = (tag: MockTag) => {
      const prof = profileById(tag.taggedProfileId)!;
      return {
        ...tag,
        taggedProfile: decorateProfileForPrisma(prof),
      };
    };

    const matchesTagWhere = (t: MockTag, where: Record<string, any> | undefined): boolean => {
      if (!where) return true;
      if (where.id && t.id !== where.id) return false;
      if (where.postId) {
        if (typeof where.postId === 'string' && t.postId !== where.postId) return false;
        if (where.postId.in && !where.postId.in.includes(t.postId)) return false;
      }
      if (where.taggedProfileId && t.taggedProfileId !== where.taggedProfileId) return false;
      if (where.status) {
        if (typeof where.status === 'string' && t.status !== where.status) return false;
        if (where.status.in && !where.status.in.includes(t.status)) return false;
        if (where.status.not && t.status === where.status.not) return false;
      }
      if (where.taggedProfile?.status?.not) {
        const prof = profileById(t.taggedProfileId);
        if (!prof || prof.status === where.taggedProfile.status.not) return false;
      }
      return true;
    };

    const executeWallSql = (sqlText: string, values: unknown[]) => {
      // Nhận diện truy vấn tường qua bảng "Post" p
      if (!sqlText.includes('FROM "Post" p')) {
        return [];
      }

      // Parse giá trị tham số hóa từ SQL query một cách chính xác theo thứ tự xuất hiện của clause
      const targetClanId = values[0] as string;
      let idx = 1;
      const viewerRestrictedBranches = sqlText.includes('p."branchId" = ANY(')
        ? (values[idx++] as string[])
        : null;
      const viewerOnlyClanScope = !sqlText.includes('p."branchId" = ANY(') && sqlText.includes('p."branchId" IS NULL') && sqlText.indexOf('p."branchId" IS NULL') < sqlText.indexOf('p."authorId" =') && sqlText.indexOf('p."branchId" IS NULL') < sqlText.indexOf('EXISTS (');

      // Trích xuất từng điều kiện trực tiếp từ câu SQL được Prisma.sql dựng ra
      const onlyMemorial = !sqlText.includes('EXISTS (') && sqlText.includes('p."embedType" = \'MEMORIAL\'');
      const hasAuthored = sqlText.includes('p."authorId" = ');
      const hasAbout = sqlText.includes('EXISTS (');

      // Thực thi logic khớp tương đương PostgreSQL dựa trên tập values của câu SQL
      const limitValue = values[values.length - 1] as number;
      const cursorMatches = sqlText.includes('p."createdAt" < ');
      const hasCategory = sqlText.includes('p."category" = ');

      // Parse cursor tuple từ cuối values (ngay trước LIMIT)
      let cursorPinned: boolean | null = null;
      let cursorCreatedAt: Date | null = null;
      let cursorId: string | null = null;
      let cursorEnd = values.length - 1;
      if (cursorMatches) {
        cursorId = values[cursorEnd - 1] as string;
        if (sqlText.includes('p."pinned" = TRUE AND')) {
          cursorPinned = true;
          cursorCreatedAt = new Date(values[cursorEnd - 3] as string);
          cursorEnd -= 4;
        } else {
          cursorPinned = false;
          cursorCreatedAt = new Date(values[cursorEnd - 2] as string);
          cursorEnd -= 3;
        }
      }

      const categoryValue = hasCategory ? (values[cursorEnd - 1] as string) : null;
      if (hasCategory) cursorEnd -= 1;

      // Tìm profileId mục tiêu từ các tham số cuối trong phần wallMatchClauses
      const mentionTokenValue = hasAbout
        ? (values.find((v) => typeof v === 'string' && v.startsWith('@\\[')) as string | undefined)
        : undefined;
      const authorIdValue = hasAuthored
        ? (values.find((v, i) => i > 0 && typeof v === 'string' && v.startsWith('44444444-')) as string | undefined)
        : undefined;
      const targetProfileIdValue = hasAbout
        ? (values.find((v) => typeof v === 'string' && v.startsWith('33333333-')) as string | undefined)
        : onlyMemorial
          ? (values.find((v) => typeof v === 'string' && v.startsWith('33333333-')) as string | undefined)
          : undefined;

      // Tìm quyền xem bài của viewer (từ mảng allowedBranchIds đầu tiên nếu có)
      const firstBranchArrIdx = values.findIndex((v) => Array.isArray(v));
      const viewerAllowClanOnly =
        sqlText.indexOf('p."clanId" = ') >= 0 &&
        sqlText.split('AND')[2]?.trim() === 'p."branchId" IS NULL';
      const viewerHasBranchArr =
        sqlText.split('AND')[2]?.includes('p."branchId" = ANY(') ?? false;
      const viewerAllowedBranches = viewerHasBranchArr
        ? (values[firstBranchArrIdx] as string[])
        : null;

      // Tìm quyền xem bài của target profile (dùng cho mention scope)
      const targetProfile = targetProfileIdValue ? profileById(targetProfileIdValue) : undefined;
      const targetScope = targetProfile
        ? buildPostVisibilityScope({
            clanId: targetClanId,
            profileBranchId: targetProfile.branchId,
            roles: targetProfile.roles,
          })
        : null;

      // Silence unused lint vars
      void viewerRestrictedBranches;
      void viewerOnlyClanScope;

      const mentionRegex = mentionTokenValue ? new RegExp(mentionTokenValue, 'i') : null;

      return posts
        .filter((p) => {
          if (p.clanId !== targetClanId) return false;
          if (p.status !== ContentStatus.PUBLISHED) return false;

          // Kiểm tra viewer branch filter
          if (viewerAllowClanOnly && p.branchId !== null) return false;
          if (viewerAllowedBranches && p.branchId !== null && !viewerAllowedBranches.includes(p.branchId)) {
            return false;
          }

          if (categoryValue && p.category !== categoryValue) return false;

          if (cursorPinned !== null && cursorCreatedAt && cursorId) {
            if (cursorPinned) {
              const afterPinned =
                p.pinned &&
                (p.createdAt.getTime() < cursorCreatedAt.getTime() ||
                  (p.createdAt.getTime() === cursorCreatedAt.getTime() && p.id < cursorId));
              const inUnpinned = !p.pinned && p.id !== cursorId;
              if (!afterPinned && !inUnpinned) return false;
            } else {
              const afterUnpinned =
                !p.pinned &&
                (p.createdAt.getTime() < cursorCreatedAt.getTime() ||
                  (p.createdAt.getTime() === cursorCreatedAt.getTime() && p.id < cursorId));
              if (!afterUnpinned) return false;
            }
          }

          const payload =
            p.embedPayload && typeof p.embedPayload === 'object' && !Array.isArray(p.embedPayload)
              ? (p.embedPayload as Record<string, unknown>)
              : null;

          if (onlyMemorial) {
            return (
              p.embedType === PostEmbedType.MEMORIAL &&
              typeof payload?.profileId === 'string' &&
              payload.profileId.toLowerCase() === targetProfileIdValue?.toLowerCase()
            );
          }

          let matched = false;
          if (hasAuthored && authorIdValue) {
            const isSystemGen = payload?.systemGenerated === true;
            if (p.authorId === authorIdValue && !isSystemGen) {
              matched = true;
            }
          }

          if (!matched && hasAbout && targetProfileIdValue) {
            const hasApprovedTag = tags.some(
              (t) =>
                t.postId === p.id &&
                t.taggedProfileId.toLowerCase() === targetProfileIdValue.toLowerCase() &&
                t.status === PostTagStatus.APPROVED,
            );
            const hasValidMention =
              Boolean(mentionRegex?.test(p.content)) &&
              Boolean(
                targetScope &&
                  (!p.branchId ||
                    targetScope.isClanHead ||
                    targetScope.allowedBranchIds.includes(p.branchId)),
              );
            const isMemorialEmbed =
              p.embedType === PostEmbedType.MEMORIAL &&
              typeof payload?.profileId === 'string' &&
              payload.profileId.toLowerCase() === targetProfileIdValue.toLowerCase();
            const isProfileShare =
              p.embedType === PostEmbedType.SHARE &&
              (payload?.targetType ?? 'PROFILE') === 'PROFILE' &&
              typeof payload?.targetProfileId === 'string' &&
              payload.targetProfileId.toLowerCase() === targetProfileIdValue.toLowerCase();

            matched = hasApprovedTag || hasValidMention || isMemorialEmbed || isProfileShare;
          }

          return matched;
        })
        .sort((a, b) => {
          if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
          if (b.createdAt.getTime() !== a.createdAt.getTime()) {
            return b.createdAt.getTime() - a.createdAt.getTime();
          }
          return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
        })
        .slice(0, limitValue)
        .map((p) => ({ id: p.id, pinned: p.pinned, createdAt: p.createdAt }));
    };

    const prisma: any = {
      memberProfile: {
        findUnique: jest.fn(async ({ where }: any) => {
          const found = profileById(where.id);
          return found ? decorateProfileForPrisma(found) : null;
        }),
        findFirst: jest.fn(async ({ where }: any) => {
          const found = profiles.find(
            (p) =>
              p.id.toLowerCase() === String(where.id).toLowerCase() &&
              (!where.clanId || p.clanId === where.clanId),
          );
          return found ? decorateProfileForPrisma(found) : null;
        }),
        findMany: jest.fn(async ({ where }: any) =>
          profiles
            .filter(
              (p) =>
                (!where.clanId || p.clanId === where.clanId) &&
                (!where.id?.in ||
                  where.id.in.map((id: string) => id.toLowerCase()).includes(p.id.toLowerCase())) &&
                (!where.status?.not || p.status !== where.status.not),
            )
            .map(decorateProfileForPrisma),
        ),
      },
      post: {
        findUnique: jest.fn(async ({ where }: any) => {
          const found = posts.find((p) => p.id === where.id);
          return found ? decoratePost(found) : null;
        }),
        findMany: jest.fn(async ({ where }: any) => {
          postFindManyCalls += 1;
          if (where?.id?.in) {
            return posts.filter((p) => where.id.in.includes(p.id)).map(decoratePost);
          }
          return posts.map(decoratePost);
        }),
      },
      postTag: {
        findFirst: jest.fn(async ({ where }: any) => {
          const found = tags.find((t) => matchesTagWhere(t, where));
          return found ? attachTagRelations(found) : null;
        }),
        findMany: jest.fn(async ({ where }: any) =>
          tags.filter((t) => matchesTagWhere(t, where)).map(attachTagRelations),
        ),
        create: jest.fn(async ({ data }: any) => {
          const created: MockTag = {
            id: `66666666-6666-4666-8666-66666666660${tagSeq++}`,
            postId: data.postId,
            postMediaId: data.postMediaId ?? null,
            taggedProfileId: data.taggedProfileId,
            taggedById: data.taggedById,
            removedById: data.removedById ?? null,
            status: data.status ?? PostTagStatus.PENDING,
            respondedAt: data.respondedAt ?? null,
            removedAt: data.removedAt ?? null,
            createdAt: new Date(Date.UTC(2026, 11, 20, 12, tagSeq)),
          };
          tags.push(created);
          return attachTagRelations(created);
        }),
        updateMany: jest.fn(async ({ where, data }: any) => {
          const matched = tags.filter((t) => matchesTagWhere(t, where));
          for (const target of matched) {
            if ('status' in data) target.status = data.status;
            if ('respondedAt' in data) target.respondedAt = data.respondedAt;
            if ('removedAt' in data) target.removedAt = data.removedAt;
            if ('removedById' in data) target.removedById = data.removedById;
          }
          return { count: matched.length };
        }),
      },
      event: {
        findFirst: jest.fn(async ({ where }: any) => {
          eventFindFirstCalls += 1;
          return (
            events.find(
              (e) =>
                e.clanId === where.clanId &&
                e.sourceProfileId === where.sourceProfileId &&
                (where.cancelled === undefined || e.cancelled === where.cancelled),
            ) ?? null
          );
        }),
        findMany: jest.fn(async ({ where }: any) =>
          events.filter(
            (e) =>
              (!where.clanId || e.clanId === where.clanId) &&
              (!where.id?.in || where.id.in.includes(e.id)),
          ),
        ),
      },
      campaign: {
        findMany: jest.fn(async () => []),
      },
      reaction: {
        groupBy: jest.fn(async () => []),
        findMany: jest.fn(async () => []),
      },
      notification: {
        deleteMany: jest.fn(async () => ({ count: 0 })),
      },
      $queryRaw: jest.fn(async (query: Prisma.Sql | TemplateStringsArray, ...rest: unknown[]) => {
        if (Array.isArray(query)) {
          return [];
        }
        const sql = query as Prisma.Sql;
        const text = sql.strings.join('?');
        rawQueries.push({ text, values: sql.values });
        void rest;
        if (text.includes('GROUP BY ("embedPayload"->>\'targetPostId\')')) {
          return [];
        }
        return executeWallSql(text, sql.values);
      }),
    };
    prisma.$transaction = jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(prisma));

    const policy = new PolicyService();
    const audit = { log: jest.fn(async () => undefined) } as unknown as AuditService;
    const notifications = {
      notifyGroupedInTx: jest.fn(async () => ({ id: 'notif-1' })),
    } as unknown as NotificationService;
    const mediaService = {
      resolveSignedUrls: jest.fn(async (ref: { storageKey: string }) => ({
        url: `https://signed.local/${ref.storageKey}`,
        thumbnailUrl: null,
      })),
    } as unknown as MediaService;

    const feedContext = new FeedContextService(prisma as PrismaService, policy, mediaService);
    const feedMedia = new FeedMediaService(prisma as PrismaService, feedContext, mediaService);
    const feedEmbed = new FeedEmbedService(prisma as PrismaService, feedContext);
    const feedMention = new FeedMentionService(
      prisma as PrismaService,
      feedContext,
      notifications,
    );
    const feedShare = new FeedShareService(
      prisma as PrismaService,
      policy,
      audit,
      feedContext,
      feedMedia,
      feedEmbed,
      feedMention,
      notifications,
    );
    const reactionService = new ReactionService(
      prisma as PrismaService,
      audit,
      feedContext,
      notifications,
    );
    const postTagService = new PostTagService(
      prisma as PrismaService,
      audit,
      feedContext,
      feedMention,
      notifications,
    );
    const wallService = new ProfileWallService(
      prisma as PrismaService,
      policy,
      feedContext,
      feedMedia,
      feedEmbed,
      feedMention,
      feedShare,
      reactionService,
      postTagService,
      mediaService,
    );
    const wallController = new ProfileWallController(wallService);
    const feedService = new FeedService(
      prisma as PrismaService,
      policy,
      audit,
      mediaService,
      notifications,
    );

    return {
      wallController,
      wallService,
      postTagService,
      feedService,
      prisma,
      rawQueries,
      getPostFindManyCalls: () => postFindManyCalls,
      getEventFindFirstCalls: () => eventFindFirstCalls,
      posts,
      tags,
    };
  }

  it('chủ hồ sơ xem đầy đủ trường riêng tư B3-06, bài CỦA mình + bài VỀ mình, loại bỏ systemGenerated/HIDDEN/DELETED và lọc mode/category', async () => {
    const { wallController, postTagService, rawQueries } = makeHarness();

    // Tạo thẻ PENDING trên postTagTargetId -> chưa được hiện trên tường
    const [tag] = await postTagService.createTags(peerA, postTagTargetId, {
      taggedProfileIds: [profOwnerAId],
    });
    expect(tag.status).toBe(PostTagStatus.PENDING);

    const wall = await wallController.getProfileWall(ownerA, profOwnerAId, {});
    expect(wall.wallType).toBe('PERSONAL');
    expect(wall.isMemorialWall).toBe(false);
    expect(wall.memorial).toBeNull();

    // Header chủ hồ sơ: thấy đầy đủ PRIVATE fields (bio, avatarUrl, birthDate), KHÔNG trả phone/email/address
    expect(wall.profile.isOwner).toBe(true);
    expect(wall.profile.birthDate).toBe('1990-05-12');
    expect(wall.profile.bio).toBe('Tiểu sử riêng tư chủ hồ sơ A');
    expect(wall.profile.hometown).toBe('Hà Nam');
    expect(wall.profile.avatarUrl).toBe('https://signed.local/clans/portrait-owner-a.jpg');
    expect((wall.profile as unknown as Record<string, unknown>).phone).toBeUndefined();
    expect((wall.profile as unknown as Record<string, unknown>).email).toBeUndefined();
    expect((wall.profile as unknown as Record<string, unknown>).address).toBeUndefined();

    // Gồm: authored public + authored branch A + mention public + share profile
    // Loại: systemGenerated, HIDDEN, DELETED, PENDING tag
    expect(wall.items.map((p) => p.id)).toEqual([
      postAuthoredPublicId,
      postAuthoredBranchAId,
      postMentionOwnerPublicId,
      postShareOwnerPublicId,
    ]);

    // mode = AUTHORED
    const authoredOnly = await wallController.getProfileWall(ownerA, profOwnerAId, {
      mode: 'AUTHORED',
    });
    expect(authoredOnly.items.map((p) => p.id)).toEqual([
      postAuthoredPublicId,
      postAuthoredBranchAId,
    ]);

    // mode = ABOUT
    const aboutOnly = await wallController.getProfileWall(ownerA, profOwnerAId, {
      mode: 'ABOUT',
    });
    expect(aboutOnly.items.map((p) => p.id)).toEqual([
      postMentionOwnerPublicId,
      postShareOwnerPublicId,
    ]);

    // category filter
    const filteredCat = await wallController.getProfileWall(ownerA, profOwnerAId, {
      category: 'KHUYEN_HOC_THANH_TICH',
    });
    expect(filteredCat.items.map((p) => p.id)).toEqual([postMentionOwnerPublicId]);

    // Kiểm tra SQL safety: tham số hóa Prisma.sql với literal đúng chuẩn
    const wallSql = rawQueries.find((q) => q.text.includes('FROM "Post" p'))!;
    expect(wallSql.text).toContain('\'PUBLISHED\'::"ContentStatus"');
    expect(wallSql.text).toContain('\'APPROVED\'::"PostTagStatus"');
    expect(wallSql.text).toContain('systemGenerated');
    expect(wallSql.text).toContain('p."content" ~*');
    expect(wallSql.text).toContain(
      `COALESCE(p."embedPayload"->>'targetType', 'PROFILE') = 'PROFILE'`,
    );
    expect(wall.items.map((p) => p.id)).not.toContain(postShareEventWithProfileId);
  });

  it('cùng chi xem BRANCH & CLAN (ẩn PRIVATE), khác chi chỉ xem CLAN & TOAN_HO; chặn chưa liên kết (403), khác họ (404) và forged mention ngoài phạm vi', async () => {
    const { wallController } = makeHarness();

    // 1) Cùng chi A: thấy birthDate (BRANCH) + hometown (CLAN), ẩn bio (PRIVATE) & avatarUrl (PRIVATE)
    const sameBranchWall = await wallController.getProfileWall(peerA, profOwnerAId, {});
    expect(sameBranchWall.profile.isOwner).toBe(false);
    expect(sameBranchWall.profile.birthDate).toBe('1990-05-12');
    expect(sameBranchWall.profile.hometown).toBe('Hà Nam');
    expect(sameBranchWall.profile.bio).toBeNull();
    expect(sameBranchWall.profile.avatarUrl).toBeNull();
    expect(sameBranchWall.items.map((p) => p.id)).toEqual([
      postAuthoredPublicId,
      postAuthoredBranchAId,
      postMentionOwnerPublicId,
      postShareOwnerPublicId,
    ]);

    // 2) Khác chi B: ẩn cả birthDate (BRANCH), bio/avatar (PRIVATE); CHỈ thấy bài TOAN_HO (không lộ postAuthoredBranchAId)
    const diffBranchWall = await wallController.getProfileWall(memberB, profOwnerAId, {});
    expect(diffBranchWall.profile.birthDate).toBeNull();
    expect(diffBranchWall.profile.bio).toBeNull();
    expect(diffBranchWall.profile.avatarUrl).toBeNull();
    expect(diffBranchWall.profile.hometown).toBe('Hà Nam');
    expect(diffBranchWall.items.map((p) => p.id)).toEqual([
      postAuthoredPublicId,
      postMentionOwnerPublicId,
      postShareOwnerPublicId,
    ]);

    // 3) Trưởng họ: thấy đầy đủ trường riêng tư & tất cả bài các chi
    const headWall = await wallController.getProfileWall(clanHead, profOwnerAId, {});
    expect(headWall.profile.bio).toBe('Tiểu sử riêng tư chủ hồ sơ A');
    expect(headWall.profile.avatarUrl).toBe('https://signed.local/clans/portrait-owner-a.jpg');
    expect(headWall.items.map((p) => p.id)).toContain(postAuthoredBranchAId);

    // 4) Forged mention của thành viên Chi B trong bài nội bộ Chi A KHÔNG xuất hiện trên tường Chi B ngay cả với Trưởng họ
    const wallOfBForHead = await wallController.getProfileWall(clanHead, profMemberBId, {});
    expect(wallOfBForHead.items.map((p) => p.id)).not.toContain(postForgedMentionBranchAOfBId);

    // 5) Tài khoản chưa liên kết hồ sơ -> 403
    await expect(wallController.getProfileWall(unlinkedUser, profOwnerAId, {})).rejects.toThrow(
      ForbiddenException,
    );

    // 6) Khác dòng họ -> 404 (không rò rỉ tồn tại)
    await expect(wallController.getProfileWall(otherClanUser, profOwnerAId, {})).rejects.toThrow(
      NotFoundException,
    );
  });

  it('bài đã gỡ thẻ (B3-18a) biến mất khỏi tường cá nhân ngay lập tức', async () => {
    const { wallController, postTagService } = makeHarness();

    const [pendingTag] = await postTagService.createTags(peerA, postTagTargetId, {
      taggedProfileIds: [profOwnerAId],
    });
    expect(
      (await wallController.getProfileWall(memberB, profOwnerAId, {})).items.map((p) => p.id),
    ).not.toContain(postTagTargetId);

    // Xác nhận thẻ -> hiện ngay
    await postTagService.respondToTag(ownerA, postTagTargetId, pendingTag.id, {
      action: 'APPROVE',
    });
    expect(
      (await wallController.getProfileWall(memberB, profOwnerAId, {})).items.map((p) => p.id),
    ).toContain(postTagTargetId);

    // Gỡ thẻ -> biến mất ngay lập tức
    await postTagService.removeTag(ownerA, postTagTargetId, pendingTag.id);
    expect(
      (await wallController.getProfileWall(memberB, profOwnerAId, {})).items.map((p) => p.id),
    ).not.toContain(postTagTargetId);
  });

  it('hồ sơ DECEASED tự động bật tường tưởng niệm, hỗ trợ memorial-wall, onlyMemorialPosts, cô lập sự kiện giỗ theo chi và chặn ALIVE', async () => {
    const { wallController, getPostFindManyCalls } = makeHarness();

    // 1) Gọi GET /profiles/:id/wall trên hồ sơ DECEASED -> tự nhận diện MEMORIAL
    const wallForA = await wallController.getProfileWall(peerA, profDeceasedId, {});
    expect(wallForA.wallType).toBe('MEMORIAL');
    expect(wallForA.isMemorialWall).toBe(true);
    expect(wallForA.memorial).not.toBeNull();
    expect(wallForA.memorial!.deathDate).toBe('1999-03-14');
    expect(wallForA.memorial!.deathCalendar).toBe(CalendarType.LUNAR);
    expect(wallForA.memorial!.anniversaryLabel).toBe('14/03 (Âm lịch)');
    // Sự kiện giỗ thuộc Chi A -> cùng chi A nhìn thấy
    expect(wallForA.memorial!.anniversaryEvent?.id).toBe(eventMemorialId);
    expect(wallForA.items.map((p) => p.id)).toEqual([
      postMemorialSystemId,
      postMemorialManualId,
      postDeceasedMentionId,
      postDeceasedBranchAShareId,
    ]);

    // 2) Thành viên Chi B xem tường tưởng niệm: ẩn anniversaryEvent Chi A và bài chia sẻ nội bộ Chi A
    const memorialForB = await wallController.getMemorialWall(memberB, profDeceasedId, {});
    expect(memorialForB.wallType).toBe('MEMORIAL');
    expect(memorialForB.memorial!.anniversaryEvent).toBeNull();
    expect(memorialForB.items.map((p) => p.id)).toEqual([
      postMemorialSystemId,
      postMemorialManualId,
      postDeceasedMentionId,
    ]);

    // 3) onlyMemorialPosts = true -> chỉ trả bài PostEmbedType.MEMORIAL
    const onlyMemorial = await wallController.getMemorialWall(peerA, profDeceasedId, {
      onlyMemorialPosts: true,
    });
    expect(onlyMemorial.items.map((p) => p.id)).toEqual([
      postMemorialSystemId,
      postMemorialManualId,
    ]);

    // 4) Hồ sơ DECEASED có tài khoản liên kết trước khi mất vẫn hiện bài đã đăng
    const linkedDeceasedWall = await wallController.getMemorialWall(peerA, profDeceasedLinkedId, {});
    expect(linkedDeceasedWall.items.map((p) => p.id)).toEqual([postDeceasedAuthoredId]);

    // 5) mode = AUTHORED trên hồ sơ DECEASED không liên kết tài khoản -> trả rỗng sạch, không query Post
    const callsBefore = getPostFindManyCalls();
    const unlinkedAuthored = await wallController.getProfileWall(peerA, profDeceasedId, {
      mode: 'AUTHORED',
    });
    expect(unlinkedAuthored.items).toEqual([]);
    expect(unlinkedAuthored.nextCursor).toBeNull();
    expect(getPostFindManyCalls()).toBe(callsBefore);

    // 6) Hồ sơ ALIVE gọi memorial-wall / mode=MEMORIAL / onlyMemorialPosts -> 400
    await expect(wallController.getMemorialWall(ownerA, profOwnerAId, {})).rejects.toThrow(
      BadRequestException,
    );
    await expect(
      wallController.getProfileWall(ownerA, profOwnerAId, { mode: 'MEMORIAL' }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      wallController.getProfileWall(ownerA, profOwnerAId, { onlyMemorialPosts: true }),
    ).rejects.toThrow(BadRequestException);

    // 7) Mâu thuẫn mode=AUTHORED + onlyMemorialPosts=true -> 400 trên cả DECEASED và ALIVE
    await expect(
      wallController.getProfileWall(peerA, profDeceasedId, {
        mode: 'AUTHORED',
        onlyMemorialPosts: true,
      }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      wallController.getProfileWall(ownerA, profOwnerAId, {
        mode: 'AUTHORED',
        onlyMemorialPosts: true,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('hồ sơ REMOVED (BR-13) trả rỗng ẩn danh không query Post/Event và từ chối tường tưởng niệm (400)', async () => {
    const { wallController, rawQueries, getPostFindManyCalls, getEventFindFirstCalls } =
      makeHarness();

    const removedWall = await wallController.getProfileWall(clanHead, profRemovedId, {});
    expect(removedWall).toEqual({
      profile: {
        id: profRemovedId,
        displayName: ANONYMOUS_PROFILE_NAME,
        status: MemberStatus.REMOVED,
        isAnonymous: true,
        isOwner: false,
        gender: null,
        generation: 4,
        branchId: null,
        branchName: null,
        birthDate: null,
        deathDate: null,
        deathCalendar: null,
        bio: null,
        hometown: null,
        avatarUrl: null,
      },
      wallType: 'PERSONAL',
      isMemorialWall: false,
      memorial: null,
      items: [],
      nextCursor: null,
    });
    expect(rawQueries).toHaveLength(0);
    expect(getPostFindManyCalls()).toBe(0);
    expect(getEventFindFirstCalls()).toBe(0);

    await expect(wallController.getMemorialWall(clanHead, profRemovedId, {})).rejects.toThrow(
      BadRequestException,
    );
    await expect(
      wallController.getProfileWall(clanHead, profRemovedId, { mode: 'MEMORIAL' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('phân trang cursor ổn định (pinned + unpinned), báo lỗi cursor sai và kiểm tra ValidationPipe DTO', async () => {
    const { wallController, feedService } = makeHarness();

    // Phân trang tường ownerA gồm 4 bài: 1 pinned + 3 unpinned, limit = 2
    const page1 = await wallController.getProfileWall(ownerA, profOwnerAId, { limit: 2 });
    expect(page1.items.map((p) => p.id)).toEqual([postAuthoredPublicId, postAuthoredBranchAId]);
    expect(page1.nextCursor).toBeTruthy();

    const page2 = await wallController.getProfileWall(ownerA, profOwnerAId, {
      limit: 2,
      cursor: page1.nextCursor!,
    });
    expect(page2.items.map((p) => p.id)).toEqual([
      postMentionOwnerPublicId,
      postShareOwnerPublicId,
    ]);
    expect(page2.nextCursor).toBeNull();

    // Kiểm tra facade FeedService ủy quyền chuẩn (tương thích ngược constructor cũ)
    const facadeRes = await feedService.getProfileWall(ownerA, profOwnerAId, { limit: 10 });
    expect(facadeRes.items).toHaveLength(4);

    // Cursor không hợp lệ -> 400
    await expect(
      wallController.getProfileWall(ownerA, profOwnerAId, { cursor: 'not-a-valid-cursor' }),
    ).rejects.toThrow(BadRequestException);

    // ValidationPipe
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });
    const parsed = (await pipe.transform(
      { mode: 'memorial', onlyMemorialPosts: 'true', limit: '5' },
      { type: 'query', metatype: ListProfileWallQueryDto },
    )) as ListProfileWallQueryDto;
    expect(parsed.mode).toBe('MEMORIAL');
    expect(parsed.onlyMemorialPosts).toBe(true);
    expect(parsed.limit).toBe(5);

    const parsedMem = (await pipe.transform(
      { onlyMemorialPosts: '1', limit: '10' },
      { type: 'query', metatype: ListMemorialWallQueryDto },
    )) as ListMemorialWallQueryDto;
    expect(parsedMem.onlyMemorialPosts).toBe(true);
    expect(parsedMem.limit).toBe(10);

    await expect(
      pipe.transform({ mode: 'INVALID' }, { type: 'query', metatype: ListProfileWallQueryDto }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      pipe.transform({ limit: '99' }, { type: 'query', metatype: ListProfileWallQueryDto }),
    ).rejects.toThrow(BadRequestException);
  });
});
