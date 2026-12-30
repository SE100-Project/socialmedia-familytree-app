import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  CalendarType,
  Gender,
  MediaStatus,
  MemberStatus,
  Prisma,
  RelationshipEndReason,
  RelationType,
  RoleType,
  VisibilityScope,
} from '@prisma/client';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import {
  canViewerSeeScope,
  DEFAULT_PRIVACY_SCOPES,
  isProfileOwner,
  ProfileViewerContext,
} from '../genealogy/profile-privacy.mapper';
import { MediaService } from '../media/media.service';
import { ANONYMOUS_MEMBER_NAME } from '../common/member-names';
import { PrismaService } from '../prisma/prisma.service';
import {
  DEFAULT_INITIAL_TREE_DEPTH,
  GetTreeQueryDto,
  GetUnplacedProfilesQueryDto,
  MAX_INITIAL_TREE_DEPTH,
  TreeBranchChildrenResponseDto,
  TreeFamilyUnitDto,
  TreeGraphEdgeDto,
  TreeGraphNodeDto,
  TreeMemberDto,
  TreeRootResponseDto,
  UnplacedProfileItemDto,
  UnplacedProfilesResponseDto,
  ViewerPlacementStatus,
} from './dto';
import { TreeRepository } from './tree.repository';

export {
  TreeBranchChildrenResponseDto,
  TreeFamilyUnitDto,
  TreeGraphEdgeDto,
  TreeGraphNodeDto,
  TreeMemberDto,
  TreeRootResponseDto,
} from './dto';

interface ProfileRow {
  id: string;
  clanId: string;
  branchId: string | null;
  accountId: string | null;
  fullName: string;
  gender: Gender;
  birthDate: Date | null;
  deathDate: Date | null;
  deathCalendar: CalendarType | null;
  status: MemberStatus;
  generation: number | null;
  createdAt: Date;
  portraitMedia?: {
    storageKey: string;
    thumbnailKey: string | null;
    status: MediaStatus;
  } | null;
  account?: {
    avatarMedia?: {
      storageKey: string;
      thumbnailKey: string | null;
      status: MediaStatus;
    } | null;
  } | null;
  privacy?: {
    avatarScope: VisibilityScope;
  } | null;
}

interface RelationshipRow {
  type: RelationType;
  fromId: string;
  toId: string;
  endReason?: RelationshipEndReason | null;
}

const PROFILE_SELECT = {
  id: true,
  clanId: true,
  branchId: true,
  accountId: true,
  fullName: true,
  gender: true,
  birthDate: true,
  deathDate: true,
  deathCalendar: true,
  status: true,
  generation: true,
  createdAt: true,
  portraitMedia: {
    select: {
      storageKey: true,
      thumbnailKey: true,
      status: true,
    },
  },
  account: {
    select: {
      avatarMedia: {
        select: {
          storageKey: true,
          thumbnailKey: true,
          status: true,
        },
      },
    },
  },
  privacy: {
    select: {
      avatarScope: true,
    },
  },
} as const;

function extractYear(date: Date | null): number | null {
  if (!date) return null;
  const year = date.getUTCFullYear();
  return Number.isFinite(year) ? year : null;
}

function clampInitialDepth(rawDepth: number | undefined): number {
  if (rawDepth === undefined || !Number.isFinite(rawDepth)) {
    return DEFAULT_INITIAL_TREE_DEPTH;
  }
  return Math.min(Math.max(Math.trunc(rawDepth), 1), MAX_INITIAL_TREE_DEPTH);
}

function spousePairKey(a: string, b: string): string {
  return a < b ? `${a}<->${b}` : `${b}<->${a}`;
}

function collectDivorcedSpousePairs(relationships: readonly RelationshipRow[]): Set<string> {
  const divorced = new Set<string>();
  for (const rel of relationships) {
    if (
      rel.type === RelationType.SPOUSE &&
      rel.endReason === RelationshipEndReason.DIVORCED &&
      rel.fromId !== rel.toId
    ) {
      divorced.add(spousePairKey(rel.fromId, rel.toId));
    }
  }
  return divorced;
}

function isDivorcedPair(
  aId: string,
  bId: string,
  divorcedPairs: ReadonlySet<string>,
  profileById: ReadonlyMap<string, ProfileRow>,
): boolean {
  if (!divorcedPairs.has(spousePairKey(aId, bId))) return false;
  const a = profileById.get(aId);
  const b = profileById.get(bId);
  return a !== undefined && b !== undefined && a.status !== MemberStatus.REMOVED && b.status !== MemberStatus.REMOVED;
}

function sortUnitSpouseIds(
  primaryId: string,
  spouseIds: Iterable<string>,
  claimed: ReadonlySet<string>,
  profileById: ReadonlyMap<string, ProfileRow>,
  divorcedPairs: ReadonlySet<string>,
): string[] {
  return Array.from(spouseIds)
    .filter((sid) => !claimed.has(sid) && profileById.has(sid))
    .sort((a, b) => {
      const aDivorced = isDivorcedPair(primaryId, a, divorcedPairs, profileById) ? 1 : 0;
      const bDivorced = isDivorcedPair(primaryId, b, divorcedPairs, profileById) ? 1 : 0;
      if (aDivorced !== bDivorced) return aDivorced - bDivorced;
      return compareProfiles(profileById.get(a)!, profileById.get(b)!);
    });
}

function collectRemovedProfileIds(profileById: ReadonlyMap<string, ProfileRow>): Set<string> {
  const removed = new Set<string>();
  for (const [id, profile] of profileById) {
    if (profile.status === MemberStatus.REMOVED) removed.add(id);
  }
  return removed;
}

function sanitizeMember(
  profile: ProfileRow,
  isSpouse: boolean,
  branchNameById: ReadonlyMap<string, string>,
  isDivorced = false,
): TreeMemberDto {
  const branchName = profile.branchId ? (branchNameById.get(profile.branchId) ?? null) : null;

  // BR-13: Hồ sơ xóa mềm (REMOVED / KHUYET_DANH) giữ nguyên node & cạnh cầu nối nhưng che toàn bộ thông tin cá nhân.
  if (profile.status === MemberStatus.REMOVED) {
    return {
      id: profile.id,
      displayName: ANONYMOUS_MEMBER_NAME,
      status: MemberStatus.REMOVED,
      isAnonymous: true,
      isDeceased: false,
      isSpouse,
      isDivorced: false,
      gender: null,
      generation: profile.generation,
      branchId: profile.branchId,
      branchName,
      birthYear: null,
      deathYear: null,
      deathCalendar: null,
      hasAccount: false,
      portraitUrl: null,
    };
  }

  return {
    id: profile.id,
    displayName: profile.fullName,
    status: profile.status,
    isAnonymous: false,
    isDeceased: profile.status === MemberStatus.DECEASED,
    isSpouse,
    isDivorced: isSpouse && isDivorced,
    gender: profile.gender,
    generation: profile.generation,
    branchId: profile.branchId,
    branchName,
    birthYear: extractYear(profile.birthDate),
    deathYear: extractYear(profile.deathDate),
    deathCalendar: profile.deathCalendar,
    hasAccount: profile.accountId !== null,
    portraitUrl: null,
  };
}

function compareProfiles(a: ProfileRow, b: ProfileRow): number {
  const genA = a.generation ?? Number.MAX_SAFE_INTEGER;
  const genB = b.generation ?? Number.MAX_SAFE_INTEGER;
  if (genA !== genB) return genA - genB;
  const timeDiff = a.createdAt.getTime() - b.createdAt.getTime();
  if (timeDiff !== 0) return timeDiff;
  return a.id.localeCompare(b.id);
}

function buildGraphEdges(
  relationships: readonly RelationshipRow[],
  allowedNodeIds: ReadonlySet<string>,
  removedNodeIds: ReadonlySet<string>,
  extraAllowedSources?: ReadonlySet<string>,
): TreeGraphEdgeDto[] {
  const seen = new Set<string>();
  const edges: TreeGraphEdgeDto[] = [];

  for (const rel of relationships) {
    if (rel.fromId === rel.toId) continue;

    if (rel.type === RelationType.PARENT_CHILD) {
      const validSource =
        allowedNodeIds.has(rel.fromId) || Boolean(extraAllowedSources?.has(rel.fromId));
      if (!validSource || !allowedNodeIds.has(rel.toId)) continue;

      const edgeId = `parent-child:${rel.fromId}->${rel.toId}`;
      if (seen.has(edgeId)) continue;
      seen.add(edgeId);
      edges.push({
        id: edgeId,
        source: rel.fromId,
        target: rel.toId,
        type: RelationType.PARENT_CHILD,
        isDivorced: false,
      });
    } else if (rel.type === RelationType.SPOUSE) {
      if (!allowedNodeIds.has(rel.fromId) || !allowedNodeIds.has(rel.toId)) continue;

      const [a, b] = rel.fromId < rel.toId ? [rel.fromId, rel.toId] : [rel.toId, rel.fromId];
      const edgeId = `spouse:${a}<->${b}`;
      if (seen.has(edgeId)) continue;
      seen.add(edgeId);
      const hasRemovedEndpoint = removedNodeIds.has(a) || removedNodeIds.has(b);
      edges.push({
        id: edgeId,
        source: a,
        target: b,
        type: RelationType.SPOUSE,
        isDivorced: !hasRemovedEndpoint && rel.endReason === RelationshipEndReason.DIVORCED,
      });
    }
  }

  return edges;
}

/**
 * Service nghiệp vụ dựng cây gia phả trực quan (B3-02 / UC-16, UI-09).
 *
 * - Ủy quyền truy vấn đệ quy sang `TreeRepository.getDescendantsForRoots` (1 truy vấn PostgreSQL
 *   Recursive CTE duy nhất cho cả hộ gốc, B3-01) thay vì nạp toàn bộ dòng họ vào bộ nhớ.
 * - Giữ bất biến huyết thống nhất quán giữa `getTreeRoot` và `getTreeChildren`:
 *   ở Đời 2+, con của hộ được tính theo thành viên huyết thống (khớp đường duyệt `PARENT_CHILD` của CTE),
 *   tránh lệch giữa `childCount`/`hasChildren` và danh sách `nodes`/`childrenByFamilyId`.
 * - Trả đồng thời `{ nodes, edges }` chuẩn hóa cho React Flow + dagre và cấu trúc hộ gia đình
 *   (`root`, `childrenByFamilyId`, `children`) để tương thích hoàn toàn với UI-09 hiện có.
 * - Lưu ý hôn nhân nội tộc: khi 2 nhánh kết hôn nhau, thành viên được ghép làm `isSpouse` chỉ xuất hiện
 *   dưới nhánh duyệt trước trong `childrenByFamilyId`, nhưng `edges` vẫn giữ đủ mọi cạnh `PARENT_CHILD`
 *   và `SPOUSE` để FE ưu tiên dựng đồ thị theo `nodes`/`edges`.
 */
@Injectable()
export class TreeService {
  private readonly logger = new Logger(TreeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PolicyService,
    private readonly treeRepo: TreeRepository,
    @Optional() private readonly media?: MediaService,
  ) {}

  private async attachPortraitUrls(
    units: Iterable<TreeFamilyUnitDto>,
    profileById: ReadonlyMap<string, ProfileRow>,
    user: AuthUser,
    clanId: string,
  ): Promise<void> {
    if (!this.media) return;
    const isClanHead = this.policy.isClanHead(user, clanId);
    let cachedViewer: ProfileViewerContext | null = null;
    const getViewerContext = async (): Promise<ProfileViewerContext> => {
      if (cachedViewer) return cachedViewer;
      let viewerBranchId: string | null = null;
      if (!isClanHead) {
        const viewerProfile = await this.prisma.memberProfile.findFirst({
          where: {
            clanId,
            OR: [{ accountId: user.id }, { accountProfileLink: { is: { accountId: user.id } } }],
          },
          select: { branchId: true },
        });
        viewerBranchId = viewerProfile?.branchId ?? null;
      }
      cachedViewer = {
        user,
        clanId,
        viewerBranchId,
        policy: this.policy,
      };
      return cachedViewer;
    };

    const urlByProfileId = new Map<string, string | null>();
    const pendingByKey = new Map<string, Promise<string | null>>();
    const tasks: Promise<void>[] = [];

    for (const unit of units) {
      for (const member of unit.members) {
        if (member.isAnonymous || urlByProfileId.has(member.id)) continue;
        urlByProfileId.set(member.id, null);
        const row = profileById.get(member.id);
        if (!row || row.status === MemberStatus.REMOVED) {
          continue;
        }
        const media =
          row.portraitMedia?.status === MediaStatus.READY
            ? row.portraitMedia
            : row.account?.avatarMedia?.status === MediaStatus.READY
              ? row.account.avatarMedia
              : null;
        if (!media) {
          continue;
        }
        const hasPrivacyOwner = row.accountId !== null || row.privacy != null;
        if (hasPrivacyOwner) {
          const isOwner = isProfileOwner(row, user);
          const avatarScope = row.privacy?.avatarScope ?? DEFAULT_PRIVACY_SCOPES.avatarScope;
          if (!isOwner && !isClanHead && avatarScope !== VisibilityScope.CLAN) {
            const viewer = await getViewerContext();
            if (!canViewerSeeScope(avatarScope, row.branchId, false, viewer).allowed) {
              continue;
            }
          }
        }
        const key = media.thumbnailKey ?? media.storageKey;
        let pending = pendingByKey.get(key);
        if (!pending) {
          const resolveFn =
            typeof this.media.resolvePreferredSignedUrl === 'function'
              ? this.media.resolvePreferredSignedUrl(media, 'thumb')
              : this.media
                  .resolveSignedUrls(media)
                  .then((urls) => urls?.thumbnailUrl ?? urls?.url ?? null);
          pending = resolveFn.catch((err) => {
            this.logger.warn(
              `Không thể ký URL ảnh chân dung cho hồ sơ ${member.id}: ${err instanceof Error ? err.message : String(err)}`,
            );
            return null;
          });
          pendingByKey.set(key, pending);
        }
        const memberId = member.id;
        tasks.push(
          pending.then((resolved) => {
            urlByProfileId.set(memberId, resolved);
          }),
        );
      }
    }

    await Promise.all(tasks);

    for (const unit of units) {
      for (const member of unit.members) {
        member.portraitUrl = member.isAnonymous ? null : (urlByProfileId.get(member.id) ?? null);
      }
    }
  }

  /**
   * Kiểm tra tài khoản đã liên kết hồ sơ thành viên (`assertMember`) và xác định `clanId` hợp lệ.
   * Tài khoản chưa liên kết hồ sơ bị chặn với HTTP 403 (`ForbiddenException`).
   */
  private resolveMemberClanId(user: AuthUser): string {
    this.policy.assertMember(user);

    const clanId = user.clanId ?? user.profileLinks?.[0]?.clanId ?? null;
    if (!clanId) {
      throw new ForbiddenException('Tài khoản chưa liên kết hồ sơ thành viên trong dòng họ');
    }

    this.policy.assertMember(user, clanId);
    return clanId;
  }

  /**
   * Ưu tiên `rootId` trong query, rồi `Clan.rootProfileId`, cuối cùng mới tới cách đoán hiện có
   * (ủy quyền dò ID gốc dòng họ cho `TreeRepository.resolveClanRootProfileId`).
   */
  private async resolveRootProfile(
    clanId: string,
    requestedRootId?: string,
  ): Promise<ProfileRow | null> {
    if (requestedRootId) {
      const requested = await this.prisma.memberProfile.findFirst({
        where: { id: requestedRootId, clanId },
        select: PROFILE_SELECT,
      });
      if (!requested) {
        throw new NotFoundException('Không tìm thấy hồ sơ gốc trên cây gia phả');
      }
      return requested;
    }

    const clanRootId = await this.treeRepo.resolveClanRootProfileId(clanId);
    if (!clanRootId) {
      return null;
    }

    return this.prisma.memberProfile.findFirst({
      where: { id: clanRootId, clanId },
      select: PROFILE_SELECT,
    });
  }

  private resolveViewerProfileId(user: AuthUser, clanId: string): string | null {
    const linkedInClan = user.profileLinks?.find((l) => l.clanId === clanId)?.profileId;
    if (linkedInClan) return linkedInClan;
    if (user.clanId === clanId && user.profileId) return user.profileId;
    return null;
  }

  /**
   * UC-16: `GET /api/tree?rootId=&depth=`
   * - Phòng thủ kẹp `depth` trong khoảng `[1, MAX_INITIAL_TREE_DEPTH]` ngay tại service.
   * - Nếu dòng họ chưa có hồ sơ: trả HTTP 200 với `{ root: null, nodes: [], edges: [] }`.
   * - Chạy song song `count`, `branches`, `resolveRootProfile` và gọi 1 truy vấn Recursive CTE duy nhất
   *   (`TreeRepository.getDescendantsForRoots`) cho cả hộ gốc.
   */
  async getTreeRoot(user: AuthUser, query: GetTreeQueryDto): Promise<TreeRootResponseDto> {
    const clanId = this.resolveMemberClanId(user);
    const depth = clampInitialDepth(query.depth);

    // Gộp count, danh sách chi và tìm nút gốc chạy song song trong cùng 1 round-trip.
    // Luôn xác định gốc của dòng họ (effectiveClanRootId) để tính connectedProfiles / unconnectedCount / viewerPlacement.
    const [totalProfiles, branches, rootProfile, clanRootId] = await Promise.all([
      this.prisma.memberProfile.count({ where: { clanId } }),
      this.prisma.branch.findMany({
        where: { clanId },
        select: { id: true, name: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      }),
      this.resolveRootProfile(clanId, query.rootId),
      query.rootId
        ? this.treeRepo.resolveClanRootProfileId(clanId)
        : Promise.resolve<string | null>(null),
    ]);

    const effectiveClanRootId = query.rootId ? clanRootId : (rootProfile?.id ?? null);

    if (!rootProfile || (totalProfiles === 0 && !query.rootId)) {
      const unconnectedCount = await this.prisma.memberProfile.count({
        where: { clanId, status: { not: MemberStatus.REMOVED } },
      });
      return {
        clanId,
        rootId: null,
        depth,
        totalProfiles,
        connectedProfiles: 0,
        unconnectedCount,
        viewerPlacement: null,
        root: null,
        childrenByFamilyId: {},
        branches,
        nodes: [],
        edges: [],
      };
    }

    // 1. Lấy vợ/chồng của nút gốc để ghép cặp cùng hàng và duyệt hậu duệ của cả hộ gốc.
    const rootSpouseRels = await this.prisma.relationship.findMany({
      where: {
        active: true,
        type: RelationType.SPOUSE,
        OR: [{ fromId: rootProfile.id }, { toId: rootProfile.id }],
        from: { clanId },
        to: { clanId },
      },
      select: { type: true, fromId: true, toId: true, endReason: true },
    });
    const rootSpouseIds = Array.from(
      new Set(
        rootSpouseRels
          .map((r) => (r.fromId === rootProfile.id ? r.toId : r.fromId))
          .filter((id) => id !== rootProfile.id),
      ),
    );
    const rootUnitMemberIds = [rootProfile.id, ...rootSpouseIds];
    const rootUnitMemberIdSet = new Set(rootUnitMemberIds);

    // 2. Truy vấn hậu duệ theo độ sâu bằng 1 truy vấn PostgreSQL Recursive CTE duy nhất (B3-01).
    const descendantHops = depth - 1;
    const descendantIds = new Set<string>();
    if (descendantHops >= 1) {
      const descendants = await this.treeRepo.getDescendantsForRoots(
        rootUnitMemberIds,
        descendantHops,
        clanId,
      );
      for (const node of descendants) {
        if (!rootUnitMemberIdSet.has(node.id)) {
          descendantIds.add(node.id);
        }
      }
    }

    // 3. Lấy vợ/chồng của các hậu duệ trong phạm vi để xếp vợ/chồng cùng hàng.
    const descendantIdArray = Array.from(descendantIds);
    const descendantSpouseRels =
      descendantIdArray.length > 0
        ? await this.prisma.relationship.findMany({
            where: {
              active: true,
              type: RelationType.SPOUSE,
              OR: [{ fromId: { in: descendantIdArray } }, { toId: { in: descendantIdArray } }],
              from: { clanId },
              to: { clanId },
            },
            select: { type: true, fromId: true, toId: true, endReason: true },
          })
        : [];

    // Tập ID thành viên huyết thống + hộ gốc: mọi hậu duệ & bộ đếm childCount được tính nhất quán từ tập này.
    const bloodlineIdSet = new Set<string>([...rootUnitMemberIds, ...descendantIdArray]);
    const bloodlineIds = Array.from(bloodlineIdSet);

    const scopedIdSet = new Set<string>(bloodlineIds);
    for (const rel of descendantSpouseRels) {
      scopedIdSet.add(rel.fromId);
      scopedIdSet.add(rel.toId);
    }
    const scopedIds = Array.from(scopedIdSet);

    const viewerProfileId = this.resolveViewerProfileId(user, clanId);

    // 4. Nạp chi tiết hồ sơ, cạnh PARENT_CHILD nội bộ (không query trùng SPOUSE đã tải ở bước 1 & 3),
    //    số con trực tiếp từ thành viên huyết thống/hộ gốc, và tổng hợp vị trí trong 1 CTE duy nhất.
    const [scopedProfiles, scopedParentChildRels, outgoingChildRels, placementSummary] =
      await Promise.all([
        this.prisma.memberProfile.findMany({
          where: { clanId, id: { in: scopedIds } },
          select: PROFILE_SELECT,
          orderBy: [{ generation: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
        }),
        this.prisma.relationship.findMany({
          where: {
            active: true,
            type: RelationType.PARENT_CHILD,
            fromId: { in: scopedIds },
            toId: { in: scopedIds },
            from: { clanId },
            to: { clanId },
          },
          select: { type: true, fromId: true, toId: true },
        }),
        this.prisma.relationship.findMany({
          where: {
            active: true,
            type: RelationType.PARENT_CHILD,
            fromId: { in: bloodlineIds },
            to: { clanId },
          },
          select: { fromId: true, toId: true },
        }),
        effectiveClanRootId
          ? this.treeRepo.getPlacementSummary(clanId, effectiveClanRootId, viewerProfileId)
          : this.prisma.memberProfile
              .count({
                where: { clanId, status: { not: MemberStatus.REMOVED } },
              })
              .then((unconnectedCount) => ({
                connectedProfiles: 0,
                unconnectedCount,
                viewerConnected: false,
              })),
      ]);

    const profileById = new Map<string, ProfileRow>(scopedProfiles.map((p) => [p.id, p]));
    if (!profileById.has(rootProfile.id)) {
      profileById.set(rootProfile.id, rootProfile);
    }
    const branchNameById = new Map(branches.map((b) => [b.id, b.name]));

    const allScopedRelationships: RelationshipRow[] = [
      ...rootSpouseRels,
      ...descendantSpouseRels,
      ...scopedParentChildRels,
    ];
    const divorcedPairs = collectDivorcedSpousePairs(allScopedRelationships);

    const childrenMap = new Map<string, Set<string>>();
    const parentsMap = new Map<string, Set<string>>();
    const spousesMap = new Map<string, Set<string>>();

    for (const rel of allScopedRelationships) {
      if (!profileById.has(rel.fromId) || !profileById.has(rel.toId)) continue;
      if (rel.fromId === rel.toId) continue;

      if (rel.type === RelationType.PARENT_CHILD) {
        if (!childrenMap.has(rel.fromId)) childrenMap.set(rel.fromId, new Set());
        childrenMap.get(rel.fromId)!.add(rel.toId);
        if (!parentsMap.has(rel.toId)) parentsMap.set(rel.toId, new Set());
        parentsMap.get(rel.toId)!.add(rel.fromId);
      } else if (rel.type === RelationType.SPOUSE) {
        if (!spousesMap.has(rel.fromId)) spousesMap.set(rel.fromId, new Set());
        if (!spousesMap.has(rel.toId)) spousesMap.set(rel.toId, new Set());
        spousesMap.get(rel.fromId)!.add(rel.toId);
        spousesMap.get(rel.toId)!.add(rel.fromId);
      }
    }

    const allOutgoingChildrenMap = new Map<string, Set<string>>();
    for (const rel of outgoingChildRels) {
      if (!allOutgoingChildrenMap.has(rel.fromId)) {
        allOutgoingChildrenMap.set(rel.fromId, new Set());
      }
      allOutgoingChildrenMap.get(rel.fromId)!.add(rel.toId);
    }

    const unitsById: Record<string, TreeFamilyUnitDto> = {};
    const childrenByFamilyId: Record<string, TreeFamilyUnitDto[]> = {};
    const unitLevelById = new Map<string, number>();
    const orderedUnitIds: string[] = [];
    const claimed = new Set<string>();
    const bfs: Array<{ primaryId: string; level: number; fallbackGen: number }> = [];

    const createUnit = (
      primaryId: string,
      level: number,
      fallbackGen: number,
    ): TreeFamilyUnitDto | null => {
      if (claimed.has(primaryId)) return null;
      const primary = profileById.get(primaryId);
      if (!primary) return null;

      claimed.add(primaryId);
      const members: TreeMemberDto[] = [sanitizeMember(primary, false, branchNameById)];

      const spouseIds = sortUnitSpouseIds(
        primaryId,
        spousesMap.get(primaryId) ?? [],
        claimed,
        profileById,
        divorcedPairs,
      );

      for (const sid of spouseIds) {
        claimed.add(sid);
        members.push(
          sanitizeMember(
            profileById.get(sid)!,
            true,
            branchNameById,
            isDivorcedPair(primaryId, sid, divorcedPairs, profileById),
          ),
        );
      }

      const memberIdSet = new Set(members.map((m) => m.id));
      const directChildIdSet = new Set<string>();
      for (const member of members) {
        if (!bloodlineIdSet.has(member.id)) continue;
        for (const cid of allOutgoingChildrenMap.get(member.id) ?? []) {
          if (!memberIdSet.has(cid)) directChildIdSet.add(cid);
        }
      }

      const unit: TreeFamilyUnitDto = {
        id: primary.id,
        generation: primary.generation ?? fallbackGen,
        branchId: primary.branchId,
        branchName: primary.branchId ? (branchNameById.get(primary.branchId) ?? null) : null,
        members,
        childCount: directChildIdSet.size,
        parentMemberIds: Array.from(parentsMap.get(primary.id) ?? []),
      };

      unitsById[unit.id] = unit;
      unitLevelById.set(unit.id, level);
      orderedUnitIds.push(unit.id);
      bfs.push({ primaryId: unit.id, level, fallbackGen: unit.generation });
      return unit;
    };

    const root = createUnit(rootProfile.id, 1, rootProfile.generation ?? 1);

    while (bfs.length > 0) {
      const current = bfs.shift()!;
      if (current.level >= depth) continue;

      const unit = unitsById[current.primaryId];
      const childIds = new Set<string>();
      for (const member of unit.members) {
        if (!bloodlineIdSet.has(member.id)) continue;
        for (const cid of childrenMap.get(member.id) ?? []) {
          if (!claimed.has(cid)) childIds.add(cid);
        }
      }

      const sortedChildIds = Array.from(childIds).sort((a, b) =>
        compareProfiles(profileById.get(a)!, profileById.get(b)!),
      );

      const childUnits: TreeFamilyUnitDto[] = [];
      for (const cid of sortedChildIds) {
        const childUnit = createUnit(cid, current.level + 1, current.fallbackGen + 1);
        if (childUnit) childUnits.push(childUnit);
      }

      if (childUnits.length > unit.childCount) {
        unit.childCount = childUnits.length;
      }
      childrenByFamilyId[unit.id] = childUnits;
    }

    await this.attachPortraitUrls(
      [...(root ? [root] : []), ...Object.values(childrenByFamilyId).flat()],
      profileById,
      user,
      clanId,
    );

    // 5. Dựng cấu trúc { nodes, edges } chuẩn hóa cho React Flow + dagre.
    const nodes: TreeGraphNodeDto[] = [];
    for (const unitId of orderedUnitIds) {
      const unit = unitsById[unitId];
      const relativeDepth = (unitLevelById.get(unitId) ?? 1) - 1;
      for (const member of unit.members) {
        const spouseIds = Array.from(spousesMap.get(member.id) ?? []).filter(
          (sid) => claimed.has(sid) && sid !== member.id,
        );
        nodes.push({
          id: member.id,
          type: 'member',
          data: {
            ...member,
            depth: relativeDepth,
            familyUnitId: unit.id,
            spouseIds,
            hasChildren: unit.childCount > 0,
            childCount: unit.childCount,
          },
        });
      }
    }

    const edges = buildGraphEdges(
      allScopedRelationships,
      claimed,
      collectRemovedProfileIds(profileById),
    );

    const connectedProfiles = placementSummary.connectedProfiles;
    const unconnectedCount = placementSummary.unconnectedCount;
    const viewerPlacement: ViewerPlacementStatus | null =
      viewerProfileId && effectiveClanRootId
        ? placementSummary.viewerConnected
          ? 'PLACED'
          : 'WAITING'
        : null;

    return {
      clanId,
      rootId: root?.id ?? null,
      depth,
      totalProfiles,
      connectedProfiles,
      unconnectedCount,
      viewerPlacement,
      root,
      childrenByFamilyId,
      branches,
      nodes,
      edges,
    };
  }

  /**
   * UC-16: `GET /api/tree/unplaced`
   * Danh sách hồ sơ chờ xếp vị trí (không REMOVED và không đi tới được gốc dòng họ), phân trang cursor.
   * - Trưởng họ thấy toàn họ.
   * - Trưởng chi thấy chi mình phụ trách.
   * - Thành viên thường, khách, Kỹ thuật viên: 403.
   */
  async getUnplacedProfiles(
    user: AuthUser,
    query: GetUnplacedProfilesQueryDto,
  ): Promise<UnplacedProfilesResponseDto> {
    if (this.policy.isTechSupport(user)) {
      throw new ForbiddenException(
        'Kỹ thuật viên không có quyền xem danh sách hồ sơ chờ xếp vị trí',
      );
    }

    const clanId = this.resolveMemberClanId(user);
    const isClanHead = this.policy.isClanHead(user, clanId);
    const managedBranchIds = Array.from(
      new Set(
        user.roles
          .filter((r) => r.type === RoleType.BRANCH_HEAD && r.clanId === clanId && r.branchId)
          .map((r) => r.branchId as string),
      ),
    );

    if (!isClanHead && managedBranchIds.length === 0) {
      throw new ForbiddenException(
        'Chỉ Trưởng họ hoặc Trưởng chi mới có quyền xem danh sách hồ sơ chờ xếp vị trí',
      );
    }

    const clanRootId = await this.treeRepo.resolveClanRootProfileId(clanId);
    if (!clanRootId) {
      return { items: [], nextCursor: null };
    }

    // Hồ sơ làm con trỏ có thể vừa được nối vào cây giữa hai lần tải, nên chỉ kiểm tra theo dòng họ
    const cursorRow = query.cursor
      ? await this.prisma.memberProfile.findFirst({
          where: { id: query.cursor, clanId },
          select: { id: true, createdAt: true },
        })
      : null;
    if (query.cursor && !cursorRow) {
      throw new BadRequestException('Con trỏ phân trang không hợp lệ');
    }

    const limit = Math.min(Math.max(query.limit ?? 20, 1), 100);
    const rows = await this.treeRepo.listUnplacedProfiles({
      clanId,
      rootId: clanRootId,
      managedBranchIds: isClanHead ? null : managedBranchIds,
      cursor: cursorRow,
      limit,
    });

    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore ? (pageRows[pageRows.length - 1]?.id ?? null) : null;

    const items: UnplacedProfileItemDto[] = pageRows.map((row) => ({
      id: row.id,
      fullName: row.fullName,
      gender: row.gender,
      generation: row.generation,
      branchId: row.branchId,
      branchName: row.branchName,
      hasAccount: row.hasAccount,
    }));

    return { items, nextCursor };
  }

  /**
   * UC-16: `GET /api/tree/:profileId/children`
   * Tải mở rộng nhánh con trực tiếp của một nút trên cây (kèm vợ/chồng của các con)
   * với truy vấn khoanh vùng O(degree) không tải lại toàn bộ dòng họ.
   *
   * Giữ nhất quán bất biến với `getTreeRoot`:
   * - Hộ gốc (chưa có cha/mẹ active trong họ) lấy con từ cả 2 vợ/chồng hộ gốc.
   * - Các nút Đời 2+ lấy con trực tiếp từ chính nút huyết thống `profileId` (nhưng vẫn nạp đủ
   *   cạnh đồng cha/mẹ từ vợ/chồng sang các con đó và đếm `childCount` theo con huyết thống).
   */
  async getTreeChildren(user: AuthUser, profileId: string): Promise<TreeBranchChildrenResponseDto> {
    const clanId = this.resolveMemberClanId(user);

    // 1. Gộp truy vấn hồ sơ đích, vợ/chồng của hộ đích và kiểm tra có cha/mẹ active trong họ.
    const [target, unitSpouseRels, targetParentCount] = await Promise.all([
      this.prisma.memberProfile.findUnique({
        where: { id: profileId },
        select: { id: true, clanId: true, generation: true },
      }),
      this.prisma.relationship.findMany({
        where: {
          active: true,
          type: RelationType.SPOUSE,
          OR: [{ fromId: profileId }, { toId: profileId }],
          from: { clanId },
          to: { clanId },
        },
        select: { fromId: true, toId: true },
      }),
      this.prisma.relationship.count({
        where: {
          active: true,
          type: RelationType.PARENT_CHILD,
          toId: profileId,
          from: { clanId },
        },
      }),
    ]);

    if (!target || target.clanId !== clanId) {
      throw new NotFoundException('Không tìm thấy hồ sơ trên cây gia phả');
    }

    const spouseOnlyIds = Array.from(
      new Set(
        unitSpouseRels
          .map((r) => (r.fromId === profileId ? r.toId : r.fromId))
          .filter((id) => id !== profileId),
      ),
    );
    const unitMemberIds = [profileId, ...spouseOnlyIds];
    const unitMemberIdSet = new Set(unitMemberIds);

    // Hộ gốc (cả hai vợ/chồng đều chưa có cha/mẹ trong họ) duyệt từ cả hộ gốc;
    // Đời 2+ (kể cả khi gọi trực tiếp bằng ID dâu/rể) luôn duyệt con theo thành viên huyết thống của hộ.
    const spouseParentRels =
      targetParentCount === 0 && spouseOnlyIds.length > 0
        ? await this.prisma.relationship.findMany({
            where: {
              active: true,
              type: RelationType.PARENT_CHILD,
              toId: { in: spouseOnlyIds },
              from: { clanId },
            },
            select: { toId: true },
          })
        : [];
    const bloodlineSpouseIds = Array.from(new Set(spouseParentRels.map((r) => r.toId)));

    const childSourceIds =
      targetParentCount > 0
        ? [profileId]
        : bloodlineSpouseIds.length > 0
          ? bloodlineSpouseIds
          : unitMemberIds;
    const childSourceIdSet = new Set(childSourceIds);
    const coParentSourceIds = unitMemberIds.filter((id) => !childSourceIdSet.has(id));

    const primaryChildRels = await this.prisma.relationship.findMany({
      where: {
        active: true,
        type: RelationType.PARENT_CHILD,
        fromId: { in: childSourceIds },
        to: { clanId },
      },
      select: { type: true, fromId: true, toId: true },
    });

    const childIds = Array.from(
      new Set(primaryChildRels.map((r) => r.toId).filter((id) => !unitMemberIdSet.has(id))),
    );
    if (childIds.length === 0) {
      return {
        familyId: profileId,
        parentId: profileId,
        children: [],
        nodes: [],
        edges: [],
      };
    }

    // 2. Lấy song song vợ/chồng của các con, cạnh đồng cha/mẹ (nếu Đời 2+) và danh sách chi phái.
    const needCoParentRels = coParentSourceIds.length > 0;
    const [childSpouseRels, coParentRels, branches] = await Promise.all([
      this.prisma.relationship.findMany({
        where: {
          active: true,
          type: RelationType.SPOUSE,
          OR: [{ fromId: { in: childIds } }, { toId: { in: childIds } }],
          from: { clanId },
          to: { clanId },
        },
        select: { type: true, fromId: true, toId: true, endReason: true },
      }),
      needCoParentRels
        ? this.prisma.relationship.findMany({
            where: {
              active: true,
              type: RelationType.PARENT_CHILD,
              fromId: { in: coParentSourceIds },
              toId: { in: childIds },
              from: { clanId },
              to: { clanId },
            },
            select: { type: true, fromId: true, toId: true },
          })
        : Promise.resolve<RelationshipRow[]>([]),
      this.prisma.branch.findMany({
        where: { clanId },
        select: { id: true, name: true },
      }),
    ]);

    const directChildRels: RelationshipRow[] = [...primaryChildRels, ...coParentRels];
    const allNeededIds = new Set<string>(childIds);
    const spousesMap = new Map<string, Set<string>>();

    for (const rel of childSpouseRels) {
      if (rel.fromId === rel.toId) continue;
      if (unitMemberIdSet.has(rel.fromId) || unitMemberIdSet.has(rel.toId)) continue;

      if (!spousesMap.has(rel.fromId)) spousesMap.set(rel.fromId, new Set());
      if (!spousesMap.has(rel.toId)) spousesMap.set(rel.toId, new Set());
      spousesMap.get(rel.fromId)!.add(rel.toId);
      spousesMap.get(rel.toId)!.add(rel.fromId);
      allNeededIds.add(rel.fromId);
      allNeededIds.add(rel.toId);
    }

    const neededIdArray = Array.from(allNeededIds);

    // 3. Nạp chi tiết hồ sơ các con + vợ/chồng và đếm số cháu trực tiếp từ thành viên con huyết thống.
    const [profiles, grandChildRels] = await Promise.all([
      this.prisma.memberProfile.findMany({
        where: { clanId, id: { in: neededIdArray } },
        select: PROFILE_SELECT,
        orderBy: [{ generation: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.relationship.findMany({
        where: {
          active: true,
          type: RelationType.PARENT_CHILD,
          fromId: { in: childIds },
          to: { clanId },
        },
        select: { fromId: true, toId: true },
      }),
    ]);

    const profileById = new Map(profiles.map((p) => [p.id, p]));
    const branchNameById = new Map(branches.map((b) => [b.id, b.name]));
    const divorcedPairs = collectDivorcedSpousePairs(childSpouseRels);

    const parentsByChild = new Map<string, Set<string>>();
    for (const rel of directChildRels) {
      if (!parentsByChild.has(rel.toId)) parentsByChild.set(rel.toId, new Set());
      parentsByChild.get(rel.toId)!.add(rel.fromId);
    }

    const grandChildrenByParent = new Map<string, Set<string>>();
    for (const rel of grandChildRels) {
      if (!grandChildrenByParent.has(rel.fromId)) {
        grandChildrenByParent.set(rel.fromId, new Set());
      }
      grandChildrenByParent.get(rel.fromId)!.add(rel.toId);
    }

    const childIdSet = new Set(childIds);
    const claimed = new Set<string>();
    const sortedChildIds = childIds
      .filter((id) => profileById.has(id))
      .sort((a, b) => compareProfiles(profileById.get(a)!, profileById.get(b)!));

    const children: TreeFamilyUnitDto[] = [];
    const nodes: TreeGraphNodeDto[] = [];

    for (const cid of sortedChildIds) {
      if (claimed.has(cid)) continue;
      const primary = profileById.get(cid)!;
      claimed.add(cid);

      const members: TreeMemberDto[] = [sanitizeMember(primary, false, branchNameById)];
      const spouseIds = sortUnitSpouseIds(
        cid,
        spousesMap.get(cid) ?? [],
        claimed,
        profileById,
        divorcedPairs,
      );

      for (const sid of spouseIds) {
        claimed.add(sid);
        members.push(
          sanitizeMember(
            profileById.get(sid)!,
            true,
            branchNameById,
            isDivorcedPair(cid, sid, divorcedPairs, profileById),
          ),
        );
      }

      const memberIdSet = new Set(members.map((m) => m.id));
      const grandChildIds = new Set<string>();
      for (const member of members) {
        if (!childIdSet.has(member.id)) continue;
        for (const gcid of grandChildrenByParent.get(member.id) ?? []) {
          if (!memberIdSet.has(gcid) && !unitMemberIdSet.has(gcid)) {
            grandChildIds.add(gcid);
          }
        }
      }

      const unit: TreeFamilyUnitDto = {
        id: primary.id,
        generation: primary.generation ?? (target.generation ?? 1) + 1,
        branchId: primary.branchId,
        branchName: primary.branchId ? (branchNameById.get(primary.branchId) ?? null) : null,
        members,
        childCount: grandChildIds.size,
        parentMemberIds: Array.from(parentsByChild.get(cid) ?? []),
      };
      children.push(unit);
    }

    await this.attachPortraitUrls(children, profileById, user, clanId);

    // Dùng spousesMap 2 chiều để tránh gán nhầm 2 vợ/chồng tái hôn của cùng 1 người thành vợ/chồng của nhau.
    for (const unit of children) {
      for (const member of unit.members) {
        const partnerIds = Array.from(spousesMap.get(member.id) ?? []).filter(
          (sid) => claimed.has(sid) && sid !== member.id,
        );
        nodes.push({
          id: member.id,
          type: 'member',
          data: {
            ...member,
            depth: 1,
            familyUnitId: unit.id,
            spouseIds: partnerIds,
            hasChildren: unit.childCount > 0,
            childCount: unit.childCount,
          },
        });
      }
    }

    const edges = buildGraphEdges(
      [...directChildRels, ...childSpouseRels],
      claimed,
      collectRemovedProfileIds(profileById),
      unitMemberIdSet,
    );

    return {
      familyId: profileId,
      parentId: profileId,
      children,
      nodes,
      edges,
    };
  }
}
