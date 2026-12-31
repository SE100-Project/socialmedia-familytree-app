import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Clan, MemberProfile, MemberStatus, RelationType, RoleType } from '@prisma/client';
import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { LoginRateLimitService } from '../auth/login-rate-limit.service';
import { PolicyService } from '../auth/policy.service';
import { isDevOrTestEnv } from '../common/runtime-env';
import { PrismaService } from '../prisma/prisma.service';
import { ClanStatsDto, CreateClanDto, CreatorRelationToAncestor } from './dto';
import {
  acquireTxAdvisoryLock,
  AUDIT_ENTITY_TYPES,
  isPrismaUniqueError,
  resolveMemberClanId,
} from './genealogy.helpers';
import { ProfileService } from './profile.service';
import { RelationshipService } from './relationship.service';
import { ConversationSyncService } from '../messaging/conversation-sync.service';

const MAX_INTERMEDIATES = 20;
const SETUP_CODE_MISSING =
  'Máy chủ chưa đặt mã khởi tạo dòng họ. Vui lòng liên hệ người quản trị máy chủ.';

export interface InitClanResult {
  clan: Clan;
  ancestorProfile: MemberProfile;
  creatorProfile: MemberProfile;
  intermediateProfiles?: MemberProfile[];
  role: RoleType;
}

export interface ClanInitStatus {
  initialized: boolean;
  canInitialize: boolean;
  /** Máy chủ yêu cầu mã khởi tạo do người quản trị cấp. */
  requiresSetupCode: boolean;
  reason: string | null;
}

/**
 * Service chuyên trách quản lý vòng đời Dòng họ (`UC-07` — `B2-01`).
 * Tuân thủ SRP & GRASP High Cohesion: chỉ nắm giữ nghiệp vụ khởi tạo và đọc thông tin `Clan`.
 */
@Injectable()
export class ClanService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PolicyService,
    private readonly audit: AuditService,
    private readonly profileService: ProfileService,
    private readonly relationshipService: RelationshipService,
    @Optional() private readonly config?: ConfigService,
    @Optional() private readonly rateLimit?: LoginRateLimitService,
    @Optional() private readonly conversationSync?: ConversationSyncService,
  ) {}

  /**
   * UC-07 (Sequence Diagram Hình 13 bước 2-8): Kiểm tra quyền và trạng thái hệ thống trống
   * trước khi hiển thị biểu mẫu khởi tạo, không làm lộ dữ liệu dòng họ (NFR-01).
   */
  async getInitStatus(user: AuthUser): Promise<ClanInitStatus> {
    const existingClanCount = await this.prisma.clan.count();
    const initialized = existingClanCount > 0;
    const requiresSetupCode = !initialized && this.setupCode() !== null;

    if (this.policy.isTechSupport(user)) {
      return {
        initialized,
        canInitialize: false,
        requiresSetupCode,
        reason: 'Tài khoản kỹ thuật viên không được phép khởi tạo dòng họ',
      };
    }

    if (user.profileId || user.profileLinks.length > 0 || user.roles.length > 0) {
      return {
        initialized,
        canInitialize: false,
        requiresSetupCode,
        reason: 'Tài khoản đã gắn với một dòng họ, không thể khởi tạo thêm',
      };
    }

    if (initialized) {
      return {
        initialized: true,
        canInitialize: false,
        requiresSetupCode,
        reason: 'Hệ thống đã có dữ liệu dòng họ. Vui lòng gửi yêu cầu xin gia nhập gia phả.',
      };
    }

    if (this.isSetupCodeMissing()) {
      return {
        initialized: false,
        canInitialize: false,
        requiresSetupCode,
        reason: SETUP_CODE_MISSING,
      };
    }

    return {
      initialized: false,
      canInitialize: true,
      requiresSetupCode,
      reason: null,
    };
  }

  /**
   * UC-07 (`B2-01`): Khởi tạo dòng họ đầu tiên khi hệ thống còn trống.
   * Tạo trong một transaction duy nhất: Clan, hồ sơ tổ tiên, hồ sơ người tạo, liên kết tài khoản, vai trò CLAN_HEAD và audit.
   */
  async createClan(user: AuthUser, dto: CreateClanDto): Promise<InitClanResult> {
    if (this.policy.isTechSupport(user)) {
      throw new ForbiddenException('Tài khoản kỹ thuật viên không được phép khởi tạo dòng họ');
    }
    if (user.profileId || user.profileLinks.length > 0 || user.roles.length > 0) {
      throw new ConflictException('Tài khoản đã gắn với một dòng họ, không thể khởi tạo thêm');
    }

    await this.assertSetupCode(user.id, dto.setupCode);

    const relationToAncestor =
      dto.creator.relationToAncestor ?? CreatorRelationToAncestor.UNKNOWN;
    const intermediates = dto.creator.intermediates;

    if (
      relationToAncestor !== CreatorRelationToAncestor.CHILD &&
      relationToAncestor !== CreatorRelationToAncestor.DESCENDANT &&
      relationToAncestor !== CreatorRelationToAncestor.UNKNOWN
    ) {
      throw new BadRequestException('relationToAncestor phải là CHILD, DESCENDANT hoặc UNKNOWN');
    }

    if (relationToAncestor === CreatorRelationToAncestor.DESCENDANT) {
      if (!Array.isArray(intermediates) || intermediates.length === 0) {
        throw new BadRequestException(
          'Khi chọn hậu duệ nhiều đời (DESCENDANT), vui lòng cung cấp danh sách các đời trung gian hoặc chọn UNKNOWN',
        );
      }
      if (intermediates.length > MAX_INTERMEDIATES) {
        throw new BadRequestException(
          `Tối đa ${MAX_INTERMEDIATES} đời trung gian khi khởi tạo dòng họ`,
        );
      }
    } else if (intermediates !== undefined) {
      throw new BadRequestException(
        'Chỉ được gửi danh sách đời trung gian (intermediates) khi chọn DESCENDANT',
      );
    }

    const clanName = dto.name.trim();
    const clanCode = dto.clanCode?.trim().toUpperCase() || this.generateClanCode(clanName);

    return this.prisma.$transaction(async (tx) => {
      await acquireTxAdvisoryLock(tx, 'clan_singleton', 'init_clan');

      const existingClanCount = await tx.clan.count();
      if (existingClanCount > 0) {
        throw new ConflictException('Hệ thống đã có dòng họ, không thể khởi tạo dòng họ thứ hai');
      }

      const [existingOwnedProfile, existingLink] = await Promise.all([
        tx.memberProfile.findUnique({ where: { accountId: user.id } }),
        tx.accountProfileLink.findFirst({ where: { accountId: user.id } }),
      ]);
      if (existingOwnedProfile || existingLink) {
        throw new ConflictException('Tài khoản đã liên kết với hồ sơ thành viên khác');
      }

      let clan: Clan;
      try {
        clan = await tx.clan.create({
          data: {
            clanCode,
            name: clanName,
          },
        });
      } catch (err) {
        if (isPrismaUniqueError(err)) {
          throw new ConflictException(`Mã dòng họ "${clanCode}" đã tồn tại`);
        }
        throw err;
      }

      const ancestorProfile = await this.profileService.createUnlinkedProfile(
        {
          clanId: clan.id,
          branchId: null,
          fullName: dto.ancestor.fullName,
          gender: dto.ancestor.gender,
          birthDate: dto.ancestor.birthDate,
          deathDate: dto.ancestor.deathDate,
          deathCalendar: dto.ancestor.deathCalendar,
          status: dto.ancestor.status ?? MemberStatus.DECEASED,
          generation: 1,
          bio: dto.ancestor.bio,
        },
        tx,
      );

      // Luôn gán gốc cây cố định của dòng họ là Cụ Tổ
      clan = await tx.clan.update({
        where: { id: clan.id },
        data: { rootProfileId: ancestorProfile.id },
      });

      const intermediateProfiles: MemberProfile[] = [];
      if (relationToAncestor === CreatorRelationToAncestor.DESCENDANT && intermediates) {
        for (let i = 0; i < intermediates.length; i++) {
          const item = intermediates[i];
          const midProfile = await this.profileService.createUnlinkedProfile(
            {
              clanId: clan.id,
              branchId: null,
              fullName: item.fullName,
              gender: item.gender,
              birthDate: item.birthDate,
              status: item.status,
              generation: i + 2,
            },
            tx,
          );
          intermediateProfiles.push(midProfile);
        }
      }

      const creatorGeneration =
        relationToAncestor === CreatorRelationToAncestor.CHILD
          ? 2
          : relationToAncestor === CreatorRelationToAncestor.DESCENDANT
            ? intermediateProfiles.length + 2
            : (dto.creator.generation ?? null);

      const creatorProfile = await this.profileService.createUnlinkedProfile(
        {
          clanId: clan.id,
          branchId: null,
          accountId: user.id,
          fullName: dto.creator.fullName,
          gender: dto.creator.gender,
          birthDate: dto.creator.birthDate,
          status: MemberStatus.ALIVE,
          generation: creatorGeneration,
          bio: dto.creator.bio,
        },
        tx,
      );

      if (relationToAncestor === CreatorRelationToAncestor.CHILD) {
        await this.relationshipService.applyCreateRelationshipInTx(tx, {
          clanId: clan.id,
          actorId: user.id,
          dto: {
            type: RelationType.PARENT_CHILD,
            fromId: ancestorProfile.id,
            toId: creatorProfile.id,
          },
        });
      } else if (relationToAncestor === CreatorRelationToAncestor.DESCENDANT) {
        const chain = [ancestorProfile, ...intermediateProfiles, creatorProfile];
        for (let i = 0; i < chain.length - 1; i++) {
          await this.relationshipService.applyCreateRelationshipInTx(tx, {
            clanId: clan.id,
            actorId: user.id,
            dto: {
              type: RelationType.PARENT_CHILD,
              fromId: chain[i].id,
              toId: chain[i + 1].id,
            },
          });
        }
      }

      await tx.accountProfileLink.create({
        data: {
          accountId: user.id,
          clanId: clan.id,
          profileId: creatorProfile.id,
        },
      });

      await tx.roleAssignment.create({
        data: {
          accountId: user.id,
          type: RoleType.CLAN_HEAD,
          clanId: clan.id,
          branchId: null,
        },
      });

      await this.conversationSync?.ensureClanRoom(clan.id, tx);
      await this.conversationSync?.syncAccountAutoRooms(user.id, clan.id, tx);

      await this.audit.log({
        actorId: user.id,
        action: 'INIT_CLAN',
        entityType: AUDIT_ENTITY_TYPES.CLAN,
        entityId: clan.id,
        before: null,
        after: {
          clan,
          ancestorProfileId: ancestorProfile.id,
          creatorProfileId: creatorProfile.id,
          relationToAncestor,
          intermediateProfileIds: intermediateProfiles.map((p) => p.id),
          role: RoleType.CLAN_HEAD,
        },
        tx,
      });

      return {
        clan,
        ancestorProfile,
        creatorProfile,
        ...(intermediateProfiles.length > 0 ? { intermediateProfiles } : {}),
        role: RoleType.CLAN_HEAD,
      };
    });
  }

  /**
   * Lấy thông tin dòng họ của thành viên đang đăng nhập.
   */
  async getCurrentClan(user: AuthUser): Promise<Clan> {
    const clanId = resolveMemberClanId(this.policy, user);
    const clan = await this.prisma.clan.findUnique({ where: { id: clanId } });
    if (!clan) {
      throw new NotFoundException('Không tìm thấy thông tin dòng họ');
    }
    return clan;
  }

  /**
   * Thống kê tổng hợp nhẹ cho dòng họ hiện tại (PR 3B), thay thế việc tải danh sách hồ sơ ở FE.
   * Gom `_count` và `_max.generation` trong 1 truy vấn `memberProfile.groupBy` (3 truy vấn song song,
   * không tải danh sách bản ghi vào RAM).
   */
  async getCurrentClanStats(user: AuthUser): Promise<ClanStatsDto> {
    const clanId = resolveMemberClanId(this.policy, user);
    const [statusGroups, branchCount, relationshipCount] = await Promise.all([
      this.prisma.memberProfile.groupBy({
        by: ['status'],
        where: { clanId },
        _count: { _all: true },
        _max: { generation: true },
      }),
      this.prisma.branch.count({ where: { clanId } }),
      this.prisma.relationship.count({
        where: { active: true, from: { clanId }, to: { clanId } },
      }),
    ]);

    let aliveCount = 0;
    let deceasedCount = 0;
    let removedCount = 0;
    let maxGeneration = 0;

    for (const row of statusGroups) {
      const count = row._count._all;
      if (row.status === MemberStatus.ALIVE) {
        aliveCount = count;
      } else if (row.status === MemberStatus.DECEASED) {
        deceasedCount = count;
      } else if (row.status === MemberStatus.REMOVED) {
        removedCount = count;
      }
      if (row._max.generation !== null && row._max.generation > maxGeneration) {
        maxGeneration = row._max.generation;
      }
    }

    return {
      clanId,
      totalProfiles: aliveCount + deceasedCount + removedCount,
      aliveCount,
      deceasedCount,
      removedCount,
      branchCount,
      relationshipCount,
      maxGeneration,
    };
  }

  private setupCode(): string | null {
    return this.config?.get<string>('CLAN_SETUP_CODE')?.trim() || null;
  }

  /**
   * Fail-closed: mọi môi trường ngoài `development`/`test` (kể cả khi chưa đặt `NODE_ENV`
   * hoặc đặt giá trị khác như `staging`) đều bắt buộc có `CLAN_SETUP_CODE`, tránh mở quyền
   * khởi tạo dòng họ khi quên cấu hình biến môi trường.
   */
  private isSetupCodeMissing(): boolean {
    return !isDevOrTestEnv() && this.setupCode() === null;
  }

  /**
   * UC-07: người khởi tạo trở thành Trưởng họ, nên phải có mã do người quản trị máy chủ cấp.
   * Không có mã thì ai đăng ký trước cũng chiếm được quyền Trưởng họ khi hệ thống còn trống.
   */
  private async assertSetupCode(accountId: string, provided?: string): Promise<void> {
    const expected = this.setupCode();
    if (!expected) {
      if (this.isSetupCodeMissing()) throw new ForbiddenException(SETUP_CODE_MISSING);
      return;
    }

    const key = `clan-setup:acc:${accountId}`;
    try {
      await this.rateLimit?.reserveAttempt([
        { key, maxAttempts: LoginRateLimitService.IDENTIFIER_MAX_ATTEMPTS },
      ]);
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() === HttpStatus.TOO_MANY_REQUESTS) {
        throw new HttpException(
          'Bạn đã nhập sai mã khởi tạo quá nhiều lần. Vui lòng thử lại sau 15 phút.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      throw err;
    }

    const digest = (value: string) => createHash('sha256').update(value).digest();
    if (!timingSafeEqual(digest(provided?.trim() ?? ''), digest(expected))) {
      throw new ForbiddenException('Mã khởi tạo dòng họ không đúng');
    }
    await this.rateLimit?.reset([key]);
  }

  private generateClanCode(name: string): string {
    const asciiSlug = name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .toUpperCase()
      .slice(0, 16);
    const suffix = randomBytes(3).toString('hex').toUpperCase();
    return asciiSlug ? `CLAN-${asciiSlug}-${suffix}` : `CLAN-${suffix}`;
  }
}
