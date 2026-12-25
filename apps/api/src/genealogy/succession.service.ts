import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  AccountStatus,
  MemberProfile,
  MemberStatus,
  Prisma,
  RoleType,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { NotificationService } from '../notifications/notification.service';
import {
  buildNotificationContent,
  NOTIFICATION_REF_TYPES,
  NOTIFICATION_TYPES,
} from '../notifications/notification.types';
import { PrismaService } from '../prisma/prisma.service';
import {
  GENEALOGY_DOMAIN_EVENT_BUS,
  GENEALOGY_MEMBER_DECEASED_EVENT,
  GenealogyDomainEventPublisher,
  MemberDeceasedEvent,
} from './death-record.events';
import { TransferClanHeadDto } from './dto';
import {
  acquireProfileLifecycleLocks,
  acquireTxAdvisoryLock,
  AUDIT_ENTITY_TYPES,
  isPrismaUniqueError,
  toUtcDateKey,
} from './genealogy.helpers';
import { ANONYMOUS_PROFILE_NAME } from './profile-privacy.mapper';
import { ProfileService } from './profile.service';

export interface SuccessionContextDto {
  clanId: string;
  clanName: string;
  previousClanHead: {
    roleAssignmentId: string;
    accountId: string;
    profileId: string | null;
    fullName: string | null;
    status: MemberStatus | null;
    roleValidTo: string | null;
  } | null;
  activeBranchHeads: Array<{
    roleAssignmentId: string;
    branchId: string;
    branchName: string;
    accountId: string;
  }>;
  activeBranchHeadCount: number;
  requiredAgreements: number;
  requiresFallback: boolean;
}

export interface TransferClanHeadResultDto {
  clanId: string;
  mode: 'BRANCH_HEAD_CONSENSUS' | 'NO_ACTIVE_BRANCH_HEADS_FALLBACK';
  newClanHeadRoleId: string;
  newClanHeadAccountId: string;
  newClanHeadProfileId: string;
  previousClanHeadAccountId: string | null;
  previousClanHeadProfileId: string | null;
  denominator: number;
  agreedBranchIds: string[];
  closedSuccessorBranchHeadRoleIds: string[];
  oldClanHeadMarkedDeceased: boolean;
  notifiedCount: number;
}

/**
 * Nghiệp vụ chuyển quyền Trưởng họ (B2-12 / UC-09 theo ADR-0004 mục 1):
 * - Chỉ Kỹ thuật viên (`TECH_SUPPORT`) hiệu lực của ĐÚNG dòng họ được thực hiện.
 * - Luồng thường: Trưởng họ cũ đã `DECEASED`, người kế nhiệm `ALIVE` + tài khoản `ACTIVE` cùng họ,
 *   có sự đồng ý của > 50% số Trưởng chi đương nhiệm (loại vai trò Trưởng chi của Trưởng họ cũ).
 * - Nhánh ngoại lệ (`fallbackNoBranchHeads = true`): chỉ khi mẫu số = 0, bắt buộc `evidenceNote`,
 *   cho phép ghi nhận qua đời Trưởng họ cũ trong cùng transaction nếu chưa `DECEASED`.
 * - Không sửa `Relationship` hay `MemberProfile.generation`.
 */
@Injectable()
export class SuccessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PolicyService,
    private readonly audit: AuditService,
    private readonly profileService: ProfileService,
    private readonly notifications: NotificationService,
    @Optional()
    @Inject(GENEALOGY_DOMAIN_EVENT_BUS)
    private readonly domainEvents?: GenealogyDomainEventPublisher,
  ) {}

  async getSuccessionContext(user: AuthUser, clanId: string): Promise<SuccessionContextDto> {
    this.assertTechSupportForClan(user, clanId);

    const clan = await this.prisma.clan.findUnique({
      where: { id: clanId },
      select: { id: true, name: true },
    });
    if (!clan) {
      throw new NotFoundException('Không tìm thấy dòng họ');
    }

    const previousRole = await this.prisma.roleAssignment.findFirst({
      where: { clanId, type: RoleType.CLAN_HEAD },
      orderBy: [{ validTo: { sort: 'desc', nulls: 'first' } }, { validFrom: 'desc' }],
    });

    const previousProfile = previousRole
      ? await this.findLinkedProfileForAccount(this.prisma, clanId, previousRole.accountId)
      : null;

    const now = new Date();
    const branchHeadRoles = await this.prisma.roleAssignment.findMany({
      where: {
        clanId,
        type: RoleType.BRANCH_HEAD,
        branchId: { not: null },
        account: { status: AccountStatus.ACTIVE },
        OR: [{ validTo: null }, { validTo: { gt: now } }],
        ...(previousRole ? { accountId: { not: previousRole.accountId } } : {}),
      },
      include: { branch: { select: { name: true } } },
      orderBy: { validFrom: 'asc' },
    });

    const activeBranchHeads = branchHeadRoles.map((role) => ({
      roleAssignmentId: role.id,
      branchId: role.branchId!,
      branchName: role.branch?.name ?? '',
      accountId: role.accountId,
    }));
    const activeBranchHeadCount = new Set(activeBranchHeads.map((b) => b.branchId)).size;

    return {
      clanId: clan.id,
      clanName: clan.name,
      previousClanHead: previousRole
        ? {
            roleAssignmentId: previousRole.id,
            accountId: previousRole.accountId,
            profileId: previousProfile?.id ?? null,
            fullName:
              previousProfile === null
                ? null
                : previousProfile.status === MemberStatus.REMOVED
                  ? ANONYMOUS_PROFILE_NAME
                  : previousProfile.fullName,
            status: previousProfile?.status ?? null,
            roleValidTo: previousRole.validTo ? previousRole.validTo.toISOString() : null,
          }
        : null,
      activeBranchHeads,
      activeBranchHeadCount,
      requiredAgreements:
        activeBranchHeadCount > 0 ? Math.floor(activeBranchHeadCount / 2) + 1 : 0,
      requiresFallback: activeBranchHeadCount === 0,
    };
  }

  async transferClanHead(
    user: AuthUser,
    clanId: string,
    dto: TransferClanHeadDto,
  ): Promise<TransferClanHeadResultDto> {
    this.assertTechSupportForClan(user, clanId);

    const isFallback = dto.fallbackNoBranchHeads === true;
    const evidenceNote = dto.evidenceNote?.trim() || '';

    const { result, deathEventDraft, completedAt } = await this.prisma.$transaction(async (tx) => {
      // Thứ tự khóa cố định theo ADR-0004: branch_head -> profile_lifecycle (tránh deadlock với UC-08/UC-14)
      await acquireTxAdvisoryLock(tx, 'branch_head', clanId);
      const now = new Date();

      const clan = await tx.clan.findUnique({ where: { id: clanId }, select: { id: true } });
      if (!clan) {
        throw new NotFoundException('Không tìm thấy dòng họ');
      }

      const previousRole = await tx.roleAssignment.findFirst({
        where: { clanId, type: RoleType.CLAN_HEAD },
        orderBy: [{ validTo: { sort: 'desc', nulls: 'first' } }, { validFrom: 'desc' }],
      });
      if (!previousRole) {
        throw new ConflictException(
          'Dòng họ chưa có Trưởng họ tiền nhiệm để thực hiện chuyển giao quyền Trưởng họ',
        );
      }
      const activeClanHeadRoles = await tx.roleAssignment.findMany({
        where: {
          clanId,
          type: RoleType.CLAN_HEAD,
          OR: [{ validTo: null }, { validTo: { gt: now } }],
        },
      });

      const oldHeadAccountId = previousRole?.accountId ?? null;
      const oldHeadProfileInitial = oldHeadAccountId
        ? await this.findLinkedProfileForAccount(tx, clanId, oldHeadAccountId)
        : null;
      const successorProfileInitial = await tx.memberProfile.findUnique({
        where: { id: dto.successorProfileId },
      });

      const profileIdsToLock = [
        oldHeadProfileInitial?.id,
        successorProfileInitial?.id,
      ].filter((id): id is string => Boolean(id));
      if (profileIdsToLock.length > 0) {
        await acquireProfileLifecycleLocks(tx, profileIdsToLock);
      }

      const oldHeadProfile = oldHeadProfileInitial
        ? await tx.memberProfile.findUnique({ where: { id: oldHeadProfileInitial.id } })
        : null;
      const successorProfile = await tx.memberProfile.findUnique({
        where: { id: dto.successorProfileId },
      });

      if (!successorProfile || successorProfile.clanId !== clanId) {
        throw new NotFoundException('Không tìm thấy hồ sơ người kế nhiệm trong dòng họ');
      }
      if (successorProfile.status !== MemberStatus.ALIVE) {
        throw new ConflictException(
          'Người kế nhiệm phải có hồ sơ ở trạng thái Còn sống (ALIVE)',
        );
      }

      const successorAccountId = await this.resolveAccountIdForProfile(
        tx,
        clanId,
        successorProfile,
      );
      if (!successorAccountId) {
        throw new BadRequestException('Hồ sơ người kế nhiệm chưa được liên kết với tài khoản nào');
      }

      const successorAccount = await tx.account.findUnique({
        where: { id: successorAccountId },
        select: { id: true, status: true },
      });
      if (!successorAccount || successorAccount.status !== AccountStatus.ACTIVE) {
        throw new BadRequestException(
          'Tài khoản của người kế nhiệm không tồn tại hoặc đang bị khóa',
        );
      }
      if (successorAccountId === user.id) {
        throw new BadRequestException(
          'Kỹ thuật viên không được tự chuyển quyền Trưởng họ cho chính mình (BR-12)',
        );
      }

      if (oldHeadAccountId && successorAccountId === oldHeadAccountId) {
        throw new BadRequestException('Người kế nhiệm không thể là chính Trưởng họ cũ');
      }

      // Tính mẫu số Trưởng chi đương nhiệm TRƯỚC khi đóng vai trò BRANCH_HEAD của người kế nhiệm (T09-10)
      // và loại trừ vai trò Trưởng chi do chính Trưởng họ cũ nắm giữ (T09-19).
      // Đồng bộ với UC-14: chỉ tính Trưởng chi có tài khoản ACTIVE và vai trò còn hiệu lực.
      const allActiveBranchHeads = await tx.roleAssignment.findMany({
        where: {
          clanId,
          type: RoleType.BRANCH_HEAD,
          branchId: { not: null },
          account: { status: AccountStatus.ACTIVE },
          OR: [{ validTo: null }, { validTo: { gt: now } }],
        },
        select: { id: true, accountId: true, branchId: true },
      });
      const eligibleBranchHeads = allActiveBranchHeads.filter(
        (role) => role.accountId !== oldHeadAccountId,
      );
      const eligibleBranchIdSet = new Set(eligibleBranchHeads.map((role) => role.branchId!));
      const denominator = eligibleBranchIdSet.size;

      let deathEvent: Omit<MemberDeceasedEvent, 'approvedAt'> | null = null;
      let oldClanHeadMarkedDeceased = false;
      const agreedBranchIds: string[] = [];

      if (isFallback) {
        if (denominator > 0) {
          throw new BadRequestException(
            'Dòng họ vẫn còn Trưởng chi đương nhiệm, không thể dùng nhánh ngoại lệ không có Trưởng chi',
          );
        }
        if (dto.agreedBranchIds && dto.agreedBranchIds.length > 0) {
          throw new BadRequestException(
            'Nhánh ngoại lệ không sử dụng danh sách chi đồng ý (agreedBranchIds)',
          );
        }
        if (!evidenceNote) {
          throw new BadRequestException(
            'Vui lòng nhập căn cứ biên bản họp họ (evidenceNote) cho nhánh ngoại lệ',
          );
        }
        if (oldHeadAccountId && !oldHeadProfile) {
          throw new ConflictException(
            'Không tìm thấy hồ sơ liên kết với Trưởng họ tiền nhiệm; không thể xác minh hoặc ghi nhận tình trạng qua đời',
          );
        }

        if (oldHeadProfile && !this.isProfileDeceasedForSuccession(oldHeadProfile)) {
          if (oldHeadProfile.status === MemberStatus.REMOVED) {
            throw new ConflictException(
              'Hồ sơ Trưởng họ tiền nhiệm đã bị xóa mềm khi chưa ghi nhận ngày mất; không thể ghi nhận qua đời',
            );
          }
          if (!dto.deathDate?.trim() || !dto.deathCalendar) {
            throw new BadRequestException(
              'Trưởng họ cũ chưa được ghi nhận qua đời; vui lòng cung cấp ngày mất (deathDate) và loại lịch (deathCalendar)',
            );
          }

          const deathResult = await this.profileService.applyDeathRecordInTx(tx, {
            clanId,
            profileId: oldHeadProfile.id,
            actorId: user.id,
            deathDate: dto.deathDate.trim(),
            deathCalendar: dto.deathCalendar,
            burialPlace: dto.burialPlace?.trim() || null,
            reason: evidenceNote,
            expectedUpdatedAt: oldHeadProfile.updatedAt,
          });
          oldClanHeadMarkedDeceased = true;
          deathEvent = {
            eventType: GENEALOGY_MEMBER_DECEASED_EVENT,
            eventId: randomUUID(),
            clanId,
            branchId: deathResult.profile.branchId,
            profileId: deathResult.profile.id,
            fullName: deathResult.profile.fullName,
            deathDate: toUtcDateKey(deathResult.profile.deathDate!),
            deathCalendar: deathResult.profile.deathCalendar ?? dto.deathCalendar,
            burialPlace: dto.burialPlace?.trim() || null,
            previousDeathDate: null,
            previousDeathCalendar: null,
            requestId: null,
            approverId: user.id,
            lockedAccountId: deathResult.lockedAccountId,
            revokedRoleIds: deathResult.revokedRoleIds,
          };
        }

        // Đảm bảo đóng mọi vai trò CLAN_HEAD / BRANCH_HEAD cũ còn hiệu lực của Trưởng họ cũ kèm AuditLog
        const closedRoleIds = new Set<string>();
        if (oldHeadAccountId) {
          const remainingOldHeadRoles = await tx.roleAssignment.findMany({
            where: {
              clanId,
              accountId: oldHeadAccountId,
              type: { in: [RoleType.CLAN_HEAD, RoleType.BRANCH_HEAD] },
              OR: [{ validTo: null }, { validTo: { gt: now } }],
            },
          });
          for (const role of remainingOldHeadRoles) {
            await tx.roleAssignment.update({
              where: { id: role.id },
              data: { validTo: now },
            });
            closedRoleIds.add(role.id);
            await this.audit.log({
              actorId: user.id,
              action: 'REVOKE_ROLE_ON_SUCCESSION',
              entityType: AUDIT_ENTITY_TYPES.ROLE_ASSIGNMENT,
              entityId: role.id,
              before: {
                accountId: role.accountId,
                clanId,
                branchId: role.branchId,
                type: role.type,
                validTo: role.validTo ? role.validTo.toISOString() : null,
              },
              after: {
                accountId: role.accountId,
                clanId,
                branchId: role.branchId,
                type: role.type,
                validTo: now.toISOString(),
              },
              reason: evidenceNote,
              tx,
            });
          }
        }

        // Kiểm tra và đóng các bản ghi CLAN_HEAD còn hiệu lực khác nếu hồ sơ đã DECEASED
        for (const activeRole of activeClanHeadRoles) {
          if (closedRoleIds.has(activeRole.id)) {
            continue;
          }
          const activeProfile = await this.findLinkedProfileForAccount(
            tx,
            clanId,
            activeRole.accountId,
          );
          if (!this.isProfileDeceasedForSuccession(activeProfile)) {
            throw new ConflictException(
              'Dòng họ vẫn còn Trưởng họ đương nhiệm chưa được ghi nhận qua đời, chưa thể chuyển quyền',
            );
          }
          await tx.roleAssignment.update({
            where: { id: activeRole.id },
            data: { validTo: now },
          });
          await this.audit.log({
            actorId: user.id,
            action: 'REVOKE_CLAN_HEAD_ON_SUCCESSION',
            entityType: AUDIT_ENTITY_TYPES.ROLE_ASSIGNMENT,
            entityId: activeRole.id,
            before: {
              accountId: activeRole.accountId,
              clanId,
              branchId: activeRole.branchId,
              type: activeRole.type,
              validTo: activeRole.validTo ? activeRole.validTo.toISOString() : null,
            },
            after: {
              accountId: activeRole.accountId,
              clanId,
              branchId: activeRole.branchId,
              type: activeRole.type,
              validTo: now.toISOString(),
            },
            reason: evidenceNote,
            tx,
          });
        }
      } else {
        // Kiểm tra mẫu số trước để hướng người gọi sang nhánh ngoại lệ khi không còn Trưởng chi đương nhiệm
        if (denominator === 0) {
          throw new ConflictException(
            'Dòng họ hiện không còn Trưởng chi nào đương nhiệm để thống nhất hoặc duyệt ghi nhận qua đời. Vui lòng sử dụng nhánh ngoại lệ (fallbackNoBranchHeads = true) kèm biên bản họp họ',
          );
        }
        if (oldHeadAccountId && !oldHeadProfile) {
          throw new ConflictException(
            'Không tìm thấy hồ sơ liên kết với Trưởng họ tiền nhiệm; không thể xác minh tình trạng qua đời',
          );
        }
        if (!this.isProfileDeceasedForSuccession(oldHeadProfile)) {
          throw new ConflictException(
            'Trưởng họ cũ chưa được ghi nhận qua đời theo UC-14, chưa thể chuyển quyền',
          );
        }

        // Kiểm tra dữ liệu cũ: nếu còn bản ghi CLAN_HEAD hiệu lực nhưng hồ sơ đã DECEASED thì đóng lại kèm AuditLog
        for (const activeRole of activeClanHeadRoles) {
          const activeProfile = await this.findLinkedProfileForAccount(
            tx,
            clanId,
            activeRole.accountId,
          );
          if (!this.isProfileDeceasedForSuccession(activeProfile)) {
            throw new ConflictException(
              'Dòng họ vẫn còn Trưởng họ đương nhiệm chưa được ghi nhận qua đời, chưa thể chuyển quyền',
            );
          }
          await tx.roleAssignment.update({
            where: { id: activeRole.id },
            data: { validTo: now },
          });
          await this.audit.log({
            actorId: user.id,
            action: 'REVOKE_CLAN_HEAD_ON_SUCCESSION',
            entityType: AUDIT_ENTITY_TYPES.ROLE_ASSIGNMENT,
            entityId: activeRole.id,
            before: {
              accountId: activeRole.accountId,
              clanId,
              branchId: activeRole.branchId,
              type: activeRole.type,
              validTo: activeRole.validTo ? activeRole.validTo.toISOString() : null,
            },
            after: {
              accountId: activeRole.accountId,
              clanId,
              branchId: activeRole.branchId,
              type: activeRole.type,
              validTo: now.toISOString(),
            },
            reason: evidenceNote || 'Đóng vai trò Trưởng họ cũ đã qua đời khi chuyển quyền',
            tx,
          });
        }

        const uniqueAgreed = Array.from(new Set(dto.agreedBranchIds ?? []));
        for (const branchId of uniqueAgreed) {
          if (!eligibleBranchIdSet.has(branchId)) {
            throw new BadRequestException(
              `Chi ${branchId} không thuộc dòng họ hoặc không có Trưởng chi đương nhiệm hợp lệ`,
            );
          }
        }
        if (uniqueAgreed.length * 2 <= denominator) {
          throw new ConflictException(
            `Cần quá nửa (> 50%) số Trưởng chi đương nhiệm đồng ý (hiện đạt ${uniqueAgreed.length}/${denominator})`,
          );
        }
        agreedBranchIds.push(...uniqueAgreed);
      }

      // Đóng vai trò BRANCH_HEAD cũ của người kế nhiệm nếu có (T09-10)
      const successorBranchHeadRoles = allActiveBranchHeads.filter(
        (role) => role.accountId === successorAccountId,
      );
      const closedSuccessorBranchHeadRoleIds: string[] = [];
      for (const role of successorBranchHeadRoles) {
        await tx.roleAssignment.update({
          where: { id: role.id },
          data: { validTo: now },
        });
        closedSuccessorBranchHeadRoleIds.push(role.id);
        await this.audit.log({
          actorId: user.id,
          action: 'REVOKE_BRANCH_HEAD_ON_SUCCESSION',
          entityType: AUDIT_ENTITY_TYPES.ROLE_ASSIGNMENT,
          entityId: role.id,
          before: {
            accountId: role.accountId,
            clanId,
            branchId: role.branchId,
            type: RoleType.BRANCH_HEAD,
            validTo: null,
          },
          after: {
            accountId: role.accountId,
            clanId,
            branchId: role.branchId,
            type: RoleType.BRANCH_HEAD,
            validTo: now.toISOString(),
          },
          reason: evidenceNote || 'Đóng vai trò Trưởng chi khi nhận chuyển giao quyền Trưởng họ',
          tx,
        });
      }

      let newRole;
      try {
        newRole = await tx.roleAssignment.create({
          data: {
            accountId: successorAccountId,
            clanId,
            branchId: null,
            type: RoleType.CLAN_HEAD,
            validFrom: now,
            validTo: null,
          },
        });
      } catch (err) {
        if (isPrismaUniqueError(err)) {
          throw new ConflictException('Dòng họ đã có Trưởng họ đương nhiệm khác');
        }
        throw err;
      }

      const mode = isFallback ? 'NO_ACTIVE_BRANCH_HEADS_FALLBACK' : 'BRANCH_HEAD_CONSENSUS';
      await this.audit.log({
        actorId: user.id,
        action: 'TRANSFER_CLAN_HEAD',
        entityType: AUDIT_ENTITY_TYPES.ROLE_ASSIGNMENT,
        entityId: newRole.id,
        before: {
          previousClanHeadRoleId: previousRole?.id ?? null,
          previousClanHeadAccountId: oldHeadAccountId,
          previousClanHeadProfileId: oldHeadProfile?.id ?? null,
        },
        after: {
          clanId,
          newClanHeadRoleId: newRole.id,
          newClanHeadAccountId: successorAccountId,
          newClanHeadProfileId: successorProfile.id,
          mode,
          denominator,
          agreedBranchIds,
          closedSuccessorBranchHeadRoleIds,
          oldClanHeadMarkedDeceased,
        },
        reason: evidenceNote || null,
        tx,
      });

      // Thông báo trong cùng transaction (T09-12, T09-20), không đưa evidenceNote vào nội dung
      const recipientIds = isFallback
        ? await this.collectFallbackNotificationRecipients(tx, clanId, oldHeadAccountId)
        : Array.from(
            new Set([
              successorAccountId,
              ...eligibleBranchHeads.map((role) => role.accountId),
            ]),
          );

      const notified = await this.notifications.notifyInTx(tx, {
        type: NOTIFICATION_TYPES.CLAN_HEAD_TRANSFERRED,
        recipientIds,
        content: buildNotificationContent(NOTIFICATION_TYPES.CLAN_HEAD_TRANSFERRED, newRole.id),
        refType: NOTIFICATION_REF_TYPES.ROLE_ASSIGNMENT,
        refId: newRole.id,
        dedupeScope: newRole.id,
        email: true,
      });

      return {
        result: {
          clanId,
          mode,
          newClanHeadRoleId: newRole.id,
          newClanHeadAccountId: successorAccountId,
          newClanHeadProfileId: successorProfile.id,
          previousClanHeadAccountId: oldHeadAccountId,
          previousClanHeadProfileId: oldHeadProfile?.id ?? null,
          denominator,
          agreedBranchIds,
          closedSuccessorBranchHeadRoleIds,
          oldClanHeadMarkedDeceased,
          notifiedCount: notified.created,
        } satisfies TransferClanHeadResultDto,
        deathEventDraft: deathEvent,
        completedAt: now.toISOString(),
      };
    });

    // Chỉ phát sự kiện qua đời sau khi transaction commit thành công (T09-15, T09-17)
    if (deathEventDraft) {
      this.domainEvents?.publishMemberDeceased({
        ...deathEventDraft,
        approvedAt: completedAt,
      });
    }

    return result;
  }

  private isProfileDeceasedForSuccession(
    profile: Pick<MemberProfile, 'status' | 'deathDate'> | null,
  ): boolean {
    if (!profile) return false;
    return (
      profile.status === MemberStatus.DECEASED ||
      (profile.status === MemberStatus.REMOVED && profile.deathDate !== null)
    );
  }

  private assertTechSupportForClan(user: AuthUser, clanId: string): void {
    if (!this.policy.isTechSupport(user, clanId)) {
      throw new ForbiddenException(
        'Chỉ Kỹ thuật viên của dòng họ này mới có quyền thực hiện chuyển giao quyền Trưởng họ',
      );
    }
  }

  private async findLinkedProfileForAccount(
    db: PrismaService | Prisma.TransactionClient,
    clanId: string,
    accountId: string,
  ): Promise<MemberProfile | null> {
    return db.memberProfile.findFirst({
      where: {
        clanId,
        OR: [
          { accountId },
          { accountProfileLink: { is: { accountId, clanId } } },
        ],
      },
    });
  }

  private async resolveAccountIdForProfile(
    tx: Prisma.TransactionClient,
    clanId: string,
    profile: MemberProfile,
  ): Promise<string | null> {
    if (profile.accountId) {
      return profile.accountId;
    }
    const link = await tx.accountProfileLink.findFirst({
      where: { clanId, profileId: profile.id },
      select: { accountId: true },
    });
    return link?.accountId ?? null;
  }

  /**
   * T09-20: Gộp toàn bộ tài khoản liên kết hồ sơ `ALIVE` trong dòng họ (cả qua `MemberProfile.accountId`
   * lẫn `AccountProfileLink.profile`), khử trùng và loại Trưởng họ cũ.
   * `NotificationService.notifyInTx` sẽ tiếp tục lọc cứng `Account.status = ACTIVE`.
   */
  private async collectFallbackNotificationRecipients(
    tx: Prisma.TransactionClient,
    clanId: string,
    oldHeadAccountId: string | null,
  ): Promise<string[]> {
    const [directProfiles, linkedProfiles] = await Promise.all([
      tx.memberProfile.findMany({
        where: {
          clanId,
          status: MemberStatus.ALIVE,
          accountId: { not: null },
        },
        select: { accountId: true },
      }),
      tx.accountProfileLink.findMany({
        where: {
          clanId,
          profile: { status: MemberStatus.ALIVE },
        },
        select: { accountId: true },
      }),
    ]);

    const recipientSet = new Set<string>();
    for (const p of directProfiles) {
      if (p.accountId) recipientSet.add(p.accountId);
    }
    for (const link of linkedProfiles) {
      recipientSet.add(link.accountId);
    }
    if (oldHeadAccountId) {
      recipientSet.delete(oldHeadAccountId);
    }
    return Array.from(recipientSet);
  }
}
