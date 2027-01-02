import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { BadRequestException } from '@nestjs/common';
import {
  AccountStatus,
  CalendarType,
  ContentStatus,
  Gender,
  MemberStatus,
  PostEmbedType,
  PostTagStatus,
  PrismaClient,
  RoleType,
  VisibilityScope,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { ANONYMOUS_PROFILE_NAME } from '../genealogy/profile-privacy.mapper';
import { PrismaService } from '../prisma/prisma.service';
import { FeedService } from './feed.service';

const describePg = process.env.DATABASE_URL ? describe : describe.skip;

describePg(
  'ProfileWallService trên PostgreSQL thật (B3-18: SQL $queryRaw, ~*, PostTag, SHARE, cursor & MEMORIAL)',
  () => {
    const schema = `test_profile_wall_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    let prisma: PrismaClient;
    let feedService: FeedService;

    let clanId: string;
    let branchAId: string;
    let branchBId: string;

    let headUser: AuthUser;
    let ownerAUser: AuthUser;
    let peerAUser: AuthUser;
    let memberBUser: AuthUser;

    let ownerAProfileId: string;
    let memberBProfileId: string;
    let deceasedProfileId: string;
    let removedProfileId: string;

    let memorialEventId: string;

    let postAuthoredPublicPinnedId: string;
    let postAuthoredBranchAId: string;
    let postSystemGeneratedId: string;
    let postHiddenId: string;
    let postDeletedId: string;
    let postTagTargetId: string;
    let postMentionUpperUuidId: string;
    let postPlainMentionLikeId: string;
    let postForgedMentionBranchAOfBId: string;
    let postShareProfileId: string;
    let postShareEventWithProfileId: string;
    let postTieBreaker1Id: string;
    let postTieBreaker2Id: string;

    let postMemorialSystemId: string;
    let postMemorialManualId: string;
    let postDeceasedMentionId: string;
    let postDeceasedBranchAShareId: string;

    beforeAll(async () => {
      const url = new URL(process.env.DATABASE_URL!);
      url.searchParams.set('schema', schema);
      const apiRoot = path.resolve(__dirname, '../..');
      execFileSync(
        process.execPath,
        [require.resolve('prisma/build/index.js', { paths: [apiRoot] }), 'migrate', 'deploy'],
        { cwd: apiRoot, env: { ...process.env, DATABASE_URL: url.toString() }, stdio: 'pipe' },
      );
      prisma = new PrismaClient({ datasources: { db: { url: url.toString() } } });

      const policy = new PolicyService();
      const audit = new AuditService(prisma as unknown as PrismaService);
      feedService = new FeedService(prisma as unknown as PrismaService, policy, audit);

      clanId = (await prisma.clan.create({ data: { clanCode: 'PWPG', name: 'Họ Tường Hồ Sơ' } }))
        .id;
      branchAId = (await prisma.branch.create({ data: { clanId, name: 'Chi A' } })).id;
      branchBId = (await prisma.branch.create({ data: { clanId, name: 'Chi B' } })).id;

      const createMember = async (params: {
        idx: number;
        branchId: string;
        fullName: string;
        status?: MemberStatus;
        role?: RoleType;
        bio?: string;
        hometown?: string;
        birthDate?: Date;
        privacy?: {
          bioScope: VisibilityScope;
          birthDateScope: VisibilityScope;
          hometownScope: VisibilityScope;
        };
      }) => {
        const account = await prisma.account.create({
          data: {
            accountCode: `PWG${params.idx}`,
            phone: `094200000${params.idx}`,
            passwordHash: 'x',
            status: AccountStatus.ACTIVE,
          },
        });
        const profile = await prisma.memberProfile.create({
          data: {
            clanId,
            branchId: params.branchId,
            accountId: account.id,
            fullName: params.fullName,
            gender: Gender.MALE,
            generation: 4,
            status: params.status ?? MemberStatus.ALIVE,
            bio: params.bio ?? null,
            hometown: params.hometown ?? null,
            birthDate: params.birthDate ?? null,
          },
        });
        await prisma.accountProfileLink.create({
          data: { accountId: account.id, clanId, profileId: profile.id },
        });
        if (params.privacy) {
          await prisma.privacySetting.create({
            data: {
              profileId: profile.id,
              bioScope: params.privacy.bioScope,
              birthDateScope: params.privacy.birthDateScope,
              hometownScope: params.privacy.hometownScope,
            },
          });
        }
        const roles = params.role
          ? [
              {
                type: params.role,
                clanId,
                branchId: null as string | null,
              },
            ]
          : [];
        if (params.role) {
          await prisma.roleAssignment.create({
            data: { accountId: account.id, clanId, type: params.role },
          });
        }
        const user: AuthUser = {
          id: account.id,
          profileId: profile.id,
          clanId,
          profileLinks: [{ clanId, profileId: profile.id }],
          roles,
        };
        return { account, profile, user };
      };

      const head = await createMember({
        idx: 1,
        branchId: branchAId,
        fullName: 'Trưởng Họ',
        role: RoleType.CLAN_HEAD,
      });
      const ownerA = await createMember({
        idx: 2,
        branchId: branchAId,
        fullName: 'Nguyễn Chủ Hồ Sơ A',
        bio: 'Tiểu sử riêng tư A',
        hometown: 'Hà Nam',
        birthDate: new Date('1990-05-12T00:00:00.000Z'),
        privacy: {
          bioScope: VisibilityScope.PRIVATE,
          birthDateScope: VisibilityScope.BRANCH,
          hometownScope: VisibilityScope.CLAN,
        },
      });
      const peerA = await createMember({ idx: 3, branchId: branchAId, fullName: 'Trần Cùng Chi A' });
      const memberB = await createMember({ idx: 4, branchId: branchBId, fullName: 'Lê Chi B' });
      const removed = await createMember({
        idx: 5,
        branchId: branchAId,
        fullName: 'Tên Bị Ẩn BR13',
        status: MemberStatus.REMOVED,
      });

      headUser = head.user;
      ownerAUser = ownerA.user;
      peerAUser = peerA.user;
      memberBUser = memberB.user;
      ownerAProfileId = ownerA.profile.id;
      memberBProfileId = memberB.profile.id;
      removedProfileId = removed.profile.id;

      const deceasedProfile = await prisma.memberProfile.create({
        data: {
          clanId,
          branchId: branchAId,
          fullName: 'Cụ Nguyễn Tổ Phụ',
          gender: Gender.MALE,
          generation: 1,
          status: MemberStatus.DECEASED,
          deathDate: new Date('1999-03-14T00:00:00.000Z'),
          deathCalendar: CalendarType.LUNAR,
        },
      });
      deceasedProfileId = deceasedProfile.id;

      memorialEventId = (
        await prisma.event.create({
          data: {
            clanId,
            branchId: branchAId,
            sourceProfileId: deceasedProfileId,
            title: 'Ngày giỗ Cụ Nguyễn Tổ Phụ',
            location: 'Nhà thờ Chi A',
            calendar: CalendarType.LUNAR,
            originalDate: '03-14',
            solarDate: new Date('2027-04-20T00:00:00.000Z'),
            recurringYearly: true,
            cancelled: false,
          },
        })
      ).id;

      // Bài viết cho tường ownerA (bao gồm 1 bài pinned và 2 bài cùng createdAt để kiểm chứng tie-breaker id DESC)
      postAuthoredPublicPinnedId = (
        await prisma.post.create({
          data: {
            clanId,
            branchId: null,
            authorId: ownerAUser.id,
            category: 'KY_NIEM_GIA_DINH',
            content: 'Bài toàn họ ghim của Chủ Hồ Sơ A',
            pinned: true,
            status: ContentStatus.PUBLISHED,
            createdAt: new Date('2026-12-20T10:00:00.000Z'),
          },
        })
      ).id;

      postAuthoredBranchAId = (
        await prisma.post.create({
          data: {
            clanId,
            branchId: branchAId,
            authorId: ownerAUser.id,
            category: 'BAO_HY',
            content: 'Bài nội bộ Chi A của Chủ Hồ Sơ A',
            pinned: false,
            status: ContentStatus.PUBLISHED,
            createdAt: new Date('2026-12-20T09:00:00.000Z'),
          },
        })
      ).id;

      postSystemGeneratedId = (
        await prisma.post.create({
          data: {
            clanId,
            branchId: null,
            authorId: ownerAUser.id,
            category: 'KY_NIEM_GIA_DINH',
            content: 'Thẻ sự kiện hệ thống tự sinh',
            embedType: PostEmbedType.EVENT,
            embedPayload: { systemGenerated: true, eventId: memorialEventId },
            status: ContentStatus.PUBLISHED,
            createdAt: new Date('2026-12-20T08:50:00.000Z'),
          },
        })
      ).id;

      postHiddenId = (
        await prisma.post.create({
          data: {
            clanId,
            branchId: null,
            authorId: ownerAUser.id,
            category: 'KY_NIEM_GIA_DINH',
            content: 'Bài bị ẩn',
            status: ContentStatus.HIDDEN,
            createdAt: new Date('2026-12-20T08:40:00.000Z'),
          },
        })
      ).id;

      postDeletedId = (
        await prisma.post.create({
          data: {
            clanId,
            branchId: null,
            authorId: ownerAUser.id,
            category: 'KY_NIEM_GIA_DINH',
            content: 'Bài bị xóa mềm',
            status: ContentStatus.DELETED,
            createdAt: new Date('2026-12-20T08:30:00.000Z'),
          },
        })
      ).id;

      postTagTargetId = (
        await prisma.post.create({
          data: {
            clanId,
            branchId: null,
            authorId: peerAUser.id,
            category: 'KY_NIEM_GIA_DINH',
            content: 'Bài dùng kiểm thử vòng đời gắn thẻ',
            status: ContentStatus.PUBLISHED,
            createdAt: new Date('2026-12-20T08:00:00.000Z'),
          },
        })
      ).id;

      postMentionUpperUuidId = (
        await prisma.post.create({
          data: {
            clanId,
            branchId: null,
            authorId: peerAUser.id,
            category: 'KHUYEN_HOC_THANH_TICH',
            content: `Chúc mừng @[Nguyễn Chủ Hồ Sơ A](${ownerAProfileId.toUpperCase()})!`,
            status: ContentStatus.PUBLISHED,
            createdAt: new Date('2026-12-20T07:00:00.000Z'),
          },
        })
      ).id;

      postPlainMentionLikeId = (
        await prisma.post.create({
          data: {
            clanId,
            branchId: null,
            authorId: peerAUser.id,
            category: 'KY_NIEM_GIA_DINH',
            content: `Văn bản thường chứa chuỗi ](${ownerAProfileId}) không phải mention`,
            status: ContentStatus.PUBLISHED,
            createdAt: new Date('2026-12-20T06:50:00.000Z'),
          },
        })
      ).id;

      postForgedMentionBranchAOfBId = (
        await prisma.post.create({
          data: {
            clanId,
            branchId: branchAId,
            authorId: peerAUser.id,
            category: 'KY_NIEM_GIA_DINH',
            content: `Nhắc sai phạm vi @[Lê Chi B](${memberBProfileId})`,
            status: ContentStatus.PUBLISHED,
            createdAt: new Date('2026-12-20T06:40:00.000Z'),
          },
        })
      ).id;

      postShareProfileId = (
        await prisma.post.create({
          data: {
            clanId,
            branchId: null,
            authorId: headUser.id,
            category: 'KY_NIEM_GIA_DINH',
            content: 'Chia sẻ hồ sơ Chủ Hồ Sơ A',
            embedType: PostEmbedType.SHARE,
            embedPayload: { targetType: 'PROFILE', targetProfileId: ownerAProfileId },
            status: ContentStatus.PUBLISHED,
            createdAt: new Date('2026-12-20T06:00:00.000Z'),
          },
        })
      ).id;

      postShareEventWithProfileId = (
        await prisma.post.create({
          data: {
            clanId,
            branchId: null,
            authorId: headUser.id,
            category: 'KY_NIEM_GIA_DINH',
            content: 'Chia sẻ sự kiện có kèm targetProfileId',
            embedType: PostEmbedType.SHARE,
            embedPayload: {
              targetType: 'EVENT',
              targetEventId: memorialEventId,
              targetProfileId: ownerAProfileId,
            },
            status: ContentStatus.PUBLISHED,
            createdAt: new Date('2026-12-20T05:30:00.000Z'),
          },
        })
      ).id;

      const sameTimestamp = new Date('2026-12-20T05:00:00.000Z');
      postTieBreaker1Id = '00000000-0000-4000-8000-000000000011';
      postTieBreaker2Id = '00000000-0000-4000-8000-000000000022';
      await prisma.post.create({
        data: {
          id: postTieBreaker1Id,
          clanId,
          branchId: null,
          authorId: ownerAUser.id,
          category: 'KY_NIEM_GIA_DINH',
          content: 'Bài cùng thời gian 1',
          status: ContentStatus.PUBLISHED,
          createdAt: sameTimestamp,
        },
      });
      await prisma.post.create({
        data: {
          id: postTieBreaker2Id,
          clanId,
          branchId: null,
          authorId: ownerAUser.id,
          category: 'KY_NIEM_GIA_DINH',
          content: 'Bài cùng thời gian 2',
          status: ContentStatus.PUBLISHED,
          createdAt: sameTimestamp,
        },
      });

      // Bài viết cho tường tưởng niệm DECEASED
      postMemorialSystemId = (
        await prisma.post.create({
          data: {
            clanId,
            branchId: null,
            authorId: headUser.id,
            category: 'GOC_HOAI_NIEM',
            content: 'Lịch giỗ: Ngày giỗ Cụ Nguyễn Tổ Phụ',
            embedType: PostEmbedType.MEMORIAL,
            embedPayload: {
              systemGenerated: true,
              eventId: memorialEventId,
              profileId: deceasedProfileId,
            },
            pinned: true,
            status: ContentStatus.PUBLISHED,
            createdAt: new Date('2026-12-19T12:00:00.000Z'),
          },
        })
      ).id;

      postMemorialManualId = (
        await prisma.post.create({
          data: {
            clanId,
            branchId: null,
            authorId: peerAUser.id,
            category: 'GOC_HOAI_NIEM',
            content: 'Tưởng nhớ công đức Cụ Tổ Phụ',
            embedType: PostEmbedType.MEMORIAL,
            embedPayload: { profileId: deceasedProfileId },
            status: ContentStatus.PUBLISHED,
            createdAt: new Date('2026-12-19T11:00:00.000Z'),
          },
        })
      ).id;

      postDeceasedMentionId = (
        await prisma.post.create({
          data: {
            clanId,
            branchId: null,
            authorId: headUser.id,
            category: 'KY_NIEM_GIA_DINH',
            content: `Nhớ về @[Cụ Nguyễn Tổ Phụ](${deceasedProfileId})`,
            status: ContentStatus.PUBLISHED,
            createdAt: new Date('2026-12-19T10:00:00.000Z'),
          },
        })
      ).id;

      postDeceasedBranchAShareId = (
        await prisma.post.create({
          data: {
            clanId,
            branchId: branchAId,
            authorId: peerAUser.id,
            category: 'GOC_HOAI_NIEM',
            content: 'Chia sẻ hồ sơ cụ trong nội bộ Chi A',
            embedType: PostEmbedType.SHARE,
            embedPayload: { targetType: 'PROFILE', targetProfileId: deceasedProfileId },
            status: ContentStatus.PUBLISHED,
            createdAt: new Date('2026-12-19T09:00:00.000Z'),
          },
        })
      ).id;
    });

    afterAll(async () => {
      if (prisma) {
        await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        await prisma.$disconnect();
      }
    });

    it('kiểm chứng $queryRaw thật: AUTHORED/ABOUT, regex ~*, SHARE targetType, vòng đời PostTag, B3-06 & phân trang cursor pinned→unpinned', async () => {
      // 1) Gắn thẻ PENDING -> chưa lên tường; duyệt APPROVED -> lên ngay; gỡ REMOVED -> biến mất ngay
      const [createdTag] = await feedService.createPostTags(peerAUser, postTagTargetId, {
        taggedProfileIds: [ownerAProfileId],
      });
      expect(createdTag.status).toBe(PostTagStatus.PENDING);

      const beforeApprove = await feedService.getProfileWall(ownerAUser, ownerAProfileId, {});
      expect(beforeApprove.items.map((p) => p.id)).not.toContain(postTagTargetId);

      // Header riêng tư B3-06: chủ hồ sơ thấy đầy đủ
      expect(beforeApprove.profile.bio).toBe('Tiểu sử riêng tư A');
      expect(beforeApprove.profile.birthDate).toBe('1990-05-12');
      expect(beforeApprove.profile.hometown).toBe('Hà Nam');

      // Cùng chi A: thấy birthDate (BRANCH), hometown (CLAN), ẩn bio (PRIVATE)
      const peerWall = await feedService.getProfileWall(peerAUser, ownerAProfileId, {});
      expect(peerWall.profile.birthDate).toBe('1990-05-12');
      expect(peerWall.profile.hometown).toBe('Hà Nam');
      expect(peerWall.profile.bio).toBeNull();

      // Khác chi B: chỉ thấy hometown (CLAN) và bài TOAN_HO
      const memberBWall = await feedService.getProfileWall(memberBUser, ownerAProfileId, {});
      expect(memberBWall.profile.birthDate).toBeNull();
      expect(memberBWall.profile.bio).toBeNull();
      expect(memberBWall.profile.hometown).toBe('Hà Nam');
      expect(memberBWall.items.map((p) => p.id)).not.toContain(postAuthoredBranchAId);

      // Duyệt thẻ APPROVED -> hiện ngay trên tường
      await feedService.respondToPostTag(ownerAUser, postTagTargetId, createdTag.id, {
        action: 'APPROVE',
      });
      const afterApprove = await feedService.getProfileWall(memberBUser, ownerAProfileId, {
        mode: 'ABOUT',
      });
      expect(afterApprove.items.map((p) => p.id)).toEqual([
        postTagTargetId,
        postMentionUpperUuidId,
        postShareProfileId,
      ]);
      // Không khớp text thường giống mention và không khớp SHARE targetType=EVENT
      expect(afterApprove.items.map((p) => p.id)).not.toContain(postPlainMentionLikeId);
      expect(afterApprove.items.map((p) => p.id)).not.toContain(postShareEventWithProfileId);

      // Gỡ thẻ REMOVED -> biến mất ngay trên Postgres
      await feedService.removePostTag(ownerAUser, postTagTargetId, createdTag.id);
      const afterRemove = await feedService.getProfileWall(memberBUser, ownerAProfileId, {
        mode: 'ABOUT',
      });
      expect(afterRemove.items.map((p) => p.id)).toEqual([
        postMentionUpperUuidId,
        postShareProfileId,
      ]);

      // mode=AUTHORED: loại bỏ systemGenerated, HIDDEN, DELETED
      const authored = await feedService.getProfileWall(ownerAUser, ownerAProfileId, {
        mode: 'AUTHORED',
      });
      expect(authored.items.map((p) => p.id)).toEqual([
        postAuthoredPublicPinnedId,
        postAuthoredBranchAId,
        postTieBreaker2Id,
        postTieBreaker1Id,
      ]);
      expect(authored.items.map((p) => p.id)).not.toContain(postSystemGeneratedId);
      expect(authored.items.map((p) => p.id)).not.toContain(postHiddenId);
      expect(authored.items.map((p) => p.id)).not.toContain(postDeletedId);

      // Forged mention của Chi B trong bài Chi A bị chặn ngay cả với Trưởng họ
      const wallBForHead = await feedService.getProfileWall(headUser, memberBProfileId, {});
      expect(wallBForHead.items.map((p) => p.id)).not.toContain(postForgedMentionBranchAOfBId);

      // Phân trang keyset cursor xuyên qua pinned → unpinned và tie-breaker id DESC (cùng createdAt)
      const expectedOrder = [
        postAuthoredPublicPinnedId,
        postAuthoredBranchAId,
        postMentionUpperUuidId,
        postShareProfileId,
        postTieBreaker2Id,
        postTieBreaker1Id,
      ];
      const collectedIds: string[] = [];
      let cursor: string | undefined;
      for (let i = 0; i < 5; i += 1) {
        const page = await feedService.getProfileWall(ownerAUser, ownerAProfileId, {
          limit: 2,
          ...(cursor ? { cursor } : {}),
        });
        collectedIds.push(...page.items.map((p) => p.id));
        if (!page.nextCursor) {
          break;
        }
        cursor = page.nextCursor;
      }
      expect(collectedIds).toEqual(expectedOrder);
    });

    it('kiểm chứng tường tưởng niệm DECEASED, onlyMemorialPosts, xung đột mode=AUTHORED và BR-13 REMOVED trên Postgres', async () => {
      // Cùng chi A xem tường tưởng niệm DECEASED
      const wallForA = await feedService.getProfileWall(peerAUser, deceasedProfileId, {});
      expect(wallForA.wallType).toBe('MEMORIAL');
      expect(wallForA.isMemorialWall).toBe(true);
      expect(wallForA.memorial?.anniversaryEvent?.id).toBe(memorialEventId);
      expect(wallForA.items.map((p) => p.id)).toEqual([
        postMemorialSystemId,
        postMemorialManualId,
        postDeceasedMentionId,
        postDeceasedBranchAShareId,
      ]);

      // Khác chi B: ẩn sự kiện giỗ Chi A & bài chia sẻ Chi A
      const wallForB = await feedService.getMemorialWall(memberBUser, deceasedProfileId, {});
      expect(wallForB.memorial?.anniversaryEvent).toBeNull();
      expect(wallForB.items.map((p) => p.id)).toEqual([
        postMemorialSystemId,
        postMemorialManualId,
        postDeceasedMentionId,
      ]);

      // onlyMemorialPosts=true
      const onlyMemorial = await feedService.getMemorialWall(peerAUser, deceasedProfileId, {
        onlyMemorialPosts: true,
      });
      expect(onlyMemorial.items.map((p) => p.id)).toEqual([
        postMemorialSystemId,
        postMemorialManualId,
      ]);

      // Mâu thuẫn mode=AUTHORED + onlyMemorialPosts=true -> 400
      await expect(
        feedService.getProfileWall(peerAUser, deceasedProfileId, {
          mode: 'AUTHORED',
          onlyMemorialPosts: true,
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        feedService.getProfileWall(ownerAUser, ownerAProfileId, {
          mode: 'AUTHORED',
          onlyMemorialPosts: true,
        }),
      ).rejects.toThrow(BadRequestException);

      // Hồ sơ REMOVED (BR-13)
      const removedWall = await feedService.getProfileWall(headUser, removedProfileId, {});
      expect(removedWall.profile.displayName).toBe(ANONYMOUS_PROFILE_NAME);
      expect(removedWall.profile.isAnonymous).toBe(true);
      expect(removedWall.items).toEqual([]);
      expect(removedWall.nextCursor).toBeNull();

      await expect(
        feedService.getMemorialWall(headUser, removedProfileId, {}),
      ).rejects.toThrow(BadRequestException);
    });
  },
);
