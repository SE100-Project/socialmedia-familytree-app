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
  CalendarType,
  MemberProfile,
  MemberStatus,
  Prisma,
  Relationship,
  RelationshipEndReason,
  RelationType,
  RoleType,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { convertLunarToSolar, getLunarMonthMetadata } from '../events/lunar-calendar';
import { PrismaService } from '../prisma/prisma.service';
import { TreeRepository } from '../tree/tree.repository';
import { CreateRelationshipDto, ListRelationshipsQueryDto } from './dto';
import {
  acquireProfileLifecycleLocks,
  acquireTxAdvisoryLock,
  assertDateNotFutureVietnam,
  AUDIT_ENTITY_TYPES,
  isPrismaUniqueError,
  parseOptionalDate,
  resolveMemberClanId,
  toUtcDateKey,
} from './genealogy.helpers';
import { TREE_ANCESTOR_CHECKER, TreeAncestorChecker } from './tree-ancestor.port';

export type RelationshipWithEndpoints = Relationship & {
  from: { id?: string; clanId: string; branchId?: string | null; status: MemberStatus };
  to: { id?: string; clanId: string; branchId?: string | null; status: MemberStatus };
};

/**
 * Domain service managing genealogy relationships (UC-10 / B2-04).
 * Delegates ancestor-cycle verification through the TREE_ANCESTOR_CHECKER port (B3-01).
 */
@Injectable()
export class RelationshipService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PolicyService,
    private readonly audit: AuditService,
    @Inject(TREE_ANCESTOR_CHECKER)
    private readonly treeAncestorChecker: TreeAncestorChecker,
    @Optional()
    private readonly treeRepo?: TreeRepository,
  ) {}

  /**
   * UC-10 (B2-04): Creates a PARENT_CHILD or SPOUSE edge between two profiles in the same clan.
   * Rejects self-reference, cross-clan links, REMOVED profiles, duplicates, contradictory edges, and ancestor cycles.
   */
  async createRelationship(user: AuthUser, dto: CreateRelationshipDto): Promise<Relationship> {
    const clanId = resolveMemberClanId(this.policy, user);

    if (dto.fromId === dto.toId) {
      throw new BadRequestException('Không thể tạo quan hệ với chính mình');
    }

    const startDate = parseOptionalDate(dto.startDate, 'Ngày bắt đầu');

    return this.prisma.$transaction(async (tx) => {
      await acquireProfileLifecycleLocks(tx, [dto.fromId, dto.toId]);

      const profiles = await tx.memberProfile.findMany({
        where: { id: { in: [dto.fromId, dto.toId] } },
      });

      const fromProfile = profiles.find((p) => p.id === dto.fromId);
      const toProfile = profiles.find((p) => p.id === dto.toId);

      if (!fromProfile || !toProfile) {
        throw new NotFoundException('Không tìm thấy hồ sơ thành viên được liên kết');
      }

      if (fromProfile.clanId !== clanId || toProfile.clanId !== clanId) {
        throw new BadRequestException('Hai hồ sơ phải thuộc cùng một dòng họ');
      }

      if (
        fromProfile.status === MemberStatus.REMOVED ||
        toProfile.status === MemberStatus.REMOVED
      ) {
        throw new BadRequestException('Không thể thiết lập quan hệ cho hồ sơ đã xóa mềm');
      }

      this.policy.assertCanManageMember(user, clanId, fromProfile.branchId);
      this.policy.assertCanManageMember(user, clanId, toProfile.branchId);

      return this.applyCreateRelationshipInTx(tx, {
        clanId,
        actorId: user.id,
        dto,
        startDate,
        fromProfile,
        toProfile,
      });
    });
  }

  /**
   * Executes relationship creation inside an existing Prisma transaction (reusable by Phase 2 UC-13 / UC-05).
   */
  async applyCreateRelationshipInTx(
    tx: Prisma.TransactionClient,
    params: {
      clanId: string;
      actorId: string;
      /** Người gửi yêu cầu đang được duyệt, nếu có: đổi gốc cây cần một trong hai người là Trưởng họ. */
      requesterId?: string;
      dto: CreateRelationshipDto;
      startDate?: Date | null;
      fromProfile?: MemberProfile;
      toProfile?: MemberProfile;
    },
  ): Promise<Relationship> {
    const { clanId, actorId, dto } = params;
    if (dto.fromId === dto.toId) {
      throw new BadRequestException('Không thể tạo quan hệ với chính mình');
    }
    const hasExplicitStartDate = params.startDate !== undefined || dto.startDate !== undefined;
    const parsedStartDate =
      params.startDate !== undefined
        ? params.startDate
        : parseOptionalDate(dto.startDate, 'Ngày bắt đầu');

    await acquireProfileLifecycleLocks(tx, [dto.fromId, dto.toId]);

    const profiles = await tx.memberProfile.findMany({
      where: { id: { in: [dto.fromId, dto.toId] } },
    });
    const fromProfile = profiles.find((p) => p.id === dto.fromId);
    const toProfile = profiles.find((p) => p.id === dto.toId);
    if (!fromProfile || !toProfile) {
      throw new NotFoundException('Không tìm thấy hồ sơ thành viên được liên kết');
    }
    if (fromProfile.clanId !== clanId || toProfile.clanId !== clanId) {
      throw new BadRequestException('Hai hồ sơ phải thuộc cùng một dòng họ');
    }
    if (fromProfile.status === MemberStatus.REMOVED || toProfile.status === MemberStatus.REMOVED) {
      throw new BadRequestException('Không thể thiết lập quan hệ cho hồ sơ đã xóa mềm');
    }

    const canonicalPair = [dto.fromId, dto.toId].sort().join(':');
    await acquireTxAdvisoryLock(tx, 'relationship_pair', `${clanId}:${canonicalPair}`);
    await acquireTxAdvisoryLock(tx, 'relationship_cycle', clanId);

    await this.assertNoDuplicateOrCycleInTx(tx, dto);

    // UC-16: thêm cha/mẹ cho gốc cây là đổi gốc của cả dòng họ, nên phải do Trưởng họ đề nghị hoặc duyệt.
    const changesClanRoot = await this.isClanRootChangeInTx(tx, clanId, dto);
    if (changesClanRoot) {
      await this.assertHasClanHeadInTx(
        tx,
        clanId,
        [actorId, params.requesterId].filter((id): id is string => Boolean(id)),
      );
    }

    const existingInactiveSameEdge = await tx.relationship.findFirst({
      where: {
        type: dto.type,
        fromId: dto.fromId,
        toId: dto.toId,
        active: false,
      },
    });

    let created: Relationship;
    try {
      if (existingInactiveSameEdge) {
        const reactivated = await tx.relationship.updateMany({
          where: { id: existingInactiveSameEdge.id, active: false },
          data: {
            active: true,
            endReason: null,
            endDate: null,
            ...(hasExplicitStartDate ? { startDate: parsedStartDate ?? null } : {}),
          },
        });
        if (reactivated.count === 0) {
          throw new ConflictException('Quan hệ này đã tồn tại');
        }
        created = await tx.relationship.findUniqueOrThrow({
          where: { id: existingInactiveSameEdge.id },
        });
      } else {
        created = await tx.relationship.create({
          data: {
            type: dto.type,
            fromId: dto.fromId,
            toId: dto.toId,
            startDate: parsedStartDate ?? null,
            active: true,
          },
        });
      }
    } catch (err) {
      if (isPrismaUniqueError(err)) {
        throw new ConflictException('Quan hệ này đã tồn tại');
      }
      if (this.isAncestorCycleTriggerError(err)) {
        throw new BadRequestException('Quan hệ tạo vòng lặp tổ tiên');
      }
      throw err;
    }

    // UC-16: người cha/mẹ mới trở thành gốc cây, trong cùng transaction.
    if (changesClanRoot) {
      const shiftedProfiles = await this.renumberForNewRootInTx(tx, clanId, dto.fromId, dto.toId);
      await tx.clan.update({
        where: { id: clanId },
        data: { rootProfileId: dto.fromId },
      });
      await this.audit.log({
        actorId,
        action: 'CHANGE_TREE_ROOT',
        entityType: AUDIT_ENTITY_TYPES.CLAN,
        entityId: clanId,
        before: { rootProfileId: dto.toId },
        after: { rootProfileId: dto.fromId, relationshipId: created.id, shiftedProfiles },
        tx,
      });
    }

    await this.fillMissingGenerationsInTx(tx, clanId, [dto.fromId, dto.toId]);

    await this.audit.log({
      actorId,
      action: 'CREATE_RELATIONSHIP',
      entityType: AUDIT_ENTITY_TYPES.RELATIONSHIP,
      entityId: created.id,
      before: existingInactiveSameEdge ?? null,
      after: created,
      tx,
    });

    return created;
  }

  /**
   * UC-10 (B2-04 / Data Model Table 8): Soft-deactivates an active relationship (`active = false`)
   * instead of hard-deleting it, enforcing branch-scoped RBAC on both endpoints and writing AuditLog.
   */
  async deactivateRelationship(user: AuthUser, relationshipId: string): Promise<Relationship> {
    const clanId = resolveMemberClanId(this.policy, user);

    return this.prisma.$transaction(async (tx) => {
      const initial = await tx.relationship.findUnique({
        where: { id: relationshipId },
        include: {
          from: { select: { clanId: true } },
          to: { select: { clanId: true } },
        },
      });

      if (!initial || initial.from.clanId !== clanId || initial.to.clanId !== clanId) {
        throw new NotFoundException('Không tìm thấy quan hệ phả hệ trong dòng họ');
      }

      await acquireProfileLifecycleLocks(tx, [initial.fromId, initial.toId]);

      const existing = await tx.relationship.findUnique({
        where: { id: relationshipId },
        include: {
          from: { select: { id: true, clanId: true, branchId: true, status: true } },
          to: { select: { id: true, clanId: true, branchId: true, status: true } },
        },
      });

      if (!existing || existing.from.clanId !== clanId || existing.to.clanId !== clanId) {
        throw new NotFoundException('Không tìm thấy quan hệ phả hệ trong dòng họ');
      }

      this.policy.assertCanManageMember(user, clanId, existing.from.branchId);
      this.policy.assertCanManageMember(user, clanId, existing.to.branchId);

      return this.applyDeactivateRelationshipInTx(tx, {
        clanId,
        relationshipId,
        actorId: user.id,
        existing,
      });
    });
  }

  /**
   * Executes relationship soft-deactivation inside an existing Prisma transaction
   * (reusable by Phase 2 UC-13 relationship-ending approvals).
   */
  async applyDeactivateRelationshipInTx(
    tx: Prisma.TransactionClient,
    params: {
      clanId: string;
      relationshipId: string;
      actorId: string;
      existing?: RelationshipWithEndpoints;
    },
  ): Promise<Relationship> {
    const { clanId, relationshipId, actorId } = params;
    let seedFromId = params.existing?.fromId;
    let seedToId = params.existing?.toId;

    if (!seedFromId || !seedToId) {
      const target = await tx.relationship.findUnique({
        where: { id: relationshipId },
        select: { fromId: true, toId: true },
      });
      if (!target) {
        throw new NotFoundException('Không tìm thấy quan hệ phả hệ trong dòng họ');
      }
      seedFromId = target.fromId;
      seedToId = target.toId;
    }

    await acquireProfileLifecycleLocks(tx, [seedFromId, seedToId]);

    const existing = await tx.relationship.findUnique({
      where: { id: relationshipId },
      include: {
        from: { select: { id: true, clanId: true, branchId: true, status: true } },
        to: { select: { id: true, clanId: true, branchId: true, status: true } },
      },
    });

    if (!existing || existing.from.clanId !== clanId || existing.to.clanId !== clanId) {
      throw new NotFoundException('Không tìm thấy quan hệ phả hệ trong dòng họ');
    }

    if (
      existing.from.status === MemberStatus.REMOVED ||
      existing.to.status === MemberStatus.REMOVED
    ) {
      throw new BadRequestException(
        'Không thể kết thúc quan hệ của hồ sơ đã xóa mềm để bảo toàn cấu trúc cây',
      );
    }

    if (!existing.active) {
      throw new BadRequestException('Quan hệ phả hệ đã được kết thúc trước đó');
    }

    const result = await tx.relationship.updateMany({
      where: { id: relationshipId, active: true },
      data: { active: false },
    });

    if (result.count === 0) {
      throw new BadRequestException('Quan hệ phả hệ đã được kết thúc trước đó');
    }

    const updated = await tx.relationship.findUniqueOrThrow({
      where: { id: relationshipId },
    });

    await this.audit.log({
      actorId,
      action: 'DEACTIVATE_RELATIONSHIP',
      entityType: AUDIT_ENTITY_TYPES.RELATIONSHIP,
      entityId: updated.id,
      before: this.snapshotRelationship(existing),
      after: updated,
      tx,
    });

    return updated;
  }

  /**
   * Kiểm tra điều kiện nghiệp vụ để ghi nhận ly hôn (dùng chung cho lúc gửi đề nghị và lúc duyệt).
   */
  assertCanRecordDivorce(
    rel: Pick<Relationship, 'type' | 'active' | 'startDate' | 'endReason'>,
    endDate: Date | null,
    spouses?: readonly (
      | Pick<MemberProfile, 'birthDate' | 'deathDate' | 'deathCalendar' | 'status'>
      | null
      | undefined
    )[],
  ): void {
    if (rel.type !== RelationType.SPOUSE) {
      throw new BadRequestException('Chỉ ghi nhận ly hôn cho quan hệ vợ chồng');
    }
    if (!rel.active) {
      throw new BadRequestException('Quan hệ phả hệ đã được kết thúc trước đó');
    }
    if (rel.endReason != null) {
      throw new ConflictException('Quan hệ này đã được ghi nhận ly hôn');
    }
    if (endDate && rel.startDate && toUtcDateKey(endDate) < toUtcDateKey(rel.startDate)) {
      throw new BadRequestException('Ngày ly hôn không được trước ngày kết hôn');
    }
    if (endDate) {
      assertDateNotFutureVietnam(endDate, 'Ngày ly hôn');
      const endKey = toUtcDateKey(endDate);
      for (const spouse of spouses ?? []) {
        if (!spouse) continue;
        if (spouse.birthDate && endKey < toUtcDateKey(spouse.birthDate)) {
          throw new BadRequestException('Ngày ly hôn không được trước ngày sinh của vợ hoặc chồng');
        }
        if (spouse.deathDate) {
          const deathKey = toUtcDateKey(spouse.deathDate);
          let effectiveDeathKey = deathKey;
          if (spouse.deathCalendar === CalendarType.LUNAR) {
            const [year, month, day] = deathKey.split('-').map(Number);
            // Hồ sơ không lưu tháng nhuận: nếu năm có tháng nhuận trùng số, lấy ngày muộn hơn để tránh chặn nhầm.
            const isLeapMonth = getLunarMonthMetadata(month, year, true) !== null;
            const meta = getLunarMonthMetadata(month, year, isLeapMonth);
            const solarKey =
              meta && convertLunarToSolar(Math.min(day, meta.daysInMonth), month, year, isLeapMonth);
            if (solarKey) {
              effectiveDeathKey = solarKey;
            }
          }
          if (endKey > effectiveDeathKey) {
            throw new BadRequestException('Ngày ly hôn không được sau ngày mất của vợ hoặc chồng');
          }
        }
      }
    }
  }

  /**
   * Kiểm tra điều kiện nghiệp vụ để khôi phục hôn nhân (dùng chung cho lúc gửi đề nghị và lúc duyệt).
   */
  assertCanRestoreMarriage(
    rel: Pick<Relationship, 'type' | 'active' | 'endReason'>,
  ): void {
    if (rel.type !== RelationType.SPOUSE) {
      throw new BadRequestException('Chỉ khôi phục hôn nhân cho quan hệ vợ chồng');
    }
    if (!rel.active) {
      throw new BadRequestException('Quan hệ phả hệ đã được kết thúc trước đó');
    }
    if (rel.endReason !== RelationshipEndReason.DIVORCED) {
      throw new ConflictException('Hai người đang có quan hệ hôn nhân');
    }
  }

  /**
   * Kiểm tra ngày kết hôn không được sau ngày ly hôn khi cập nhật `startDate` (dùng chung lúc gửi và lúc duyệt).
   */
  assertStartDateNotAfterEndDate(
    startDate: Date | null,
    endDate: Date | null | undefined,
  ): void {
    if (startDate && endDate && toUtcDateKey(startDate) > toUtcDateKey(endDate)) {
      throw new BadRequestException('Ngày kết hôn không được sau ngày ly hôn');
    }
  }

  /**
   * UC-10 / UC-13 (ADR-0014): Ghi nhận ly hôn trên quan hệ vợ chồng trong transaction đang mở.
   * Giữ `active = true` để người đã ly hôn không rơi khỏi cây và con chung giữ đủ cha mẹ.
   */
  async applyRecordDivorceInTx(
    tx: Prisma.TransactionClient,
    params: {
      clanId: string;
      relationshipId: string;
      actorId: string;
      endDate: Date | null;
    },
  ): Promise<Relationship> {
    const { clanId, relationshipId, actorId, endDate } = params;
    const target = await tx.relationship.findUnique({
      where: { id: relationshipId },
      select: { fromId: true, toId: true },
    });
    if (!target) {
      throw new NotFoundException('Không tìm thấy quan hệ phả hệ trong dòng họ');
    }

    await acquireProfileLifecycleLocks(tx, [target.fromId, target.toId]);

    const existing = await tx.relationship.findUnique({
      where: { id: relationshipId },
      include: {
        from: {
          select: {
            id: true,
            clanId: true,
            branchId: true,
            status: true,
            birthDate: true,
            deathDate: true,
            deathCalendar: true,
          },
        },
        to: {
          select: {
            id: true,
            clanId: true,
            branchId: true,
            status: true,
            birthDate: true,
            deathDate: true,
            deathCalendar: true,
          },
        },
      },
    });

    if (!existing || existing.from.clanId !== clanId || existing.to.clanId !== clanId) {
      throw new NotFoundException('Không tìm thấy quan hệ phả hệ trong dòng họ');
    }

    if (
      existing.from.status === MemberStatus.REMOVED ||
      existing.to.status === MemberStatus.REMOVED
    ) {
      throw new BadRequestException(
        'Không thể ghi nhận ly hôn cho quan hệ của hồ sơ đã xóa mềm để bảo toàn cấu trúc cây',
      );
    }

    this.assertCanRecordDivorce(existing, endDate, [existing.from, existing.to]);

    const result = await tx.relationship.updateMany({
      where: { id: relationshipId, active: true, endReason: null },
      data: {
        endReason: RelationshipEndReason.DIVORCED,
        endDate,
      },
    });

    if (result.count === 0) {
      throw new ConflictException('Quan hệ này đã được ghi nhận ly hôn');
    }

    const updated = await tx.relationship.findUniqueOrThrow({
      where: { id: relationshipId },
    });

    await this.audit.log({
      actorId,
      action: 'RECORD_DIVORCE',
      entityType: AUDIT_ENTITY_TYPES.RELATIONSHIP,
      entityId: updated.id,
      before: this.snapshotRelationship(existing),
      after: updated,
      tx,
    });

    return updated;
  }

  /**
   * UC-10 / UC-13 (ADR-0014): Khôi phục hôn nhân (tái hôn hoặc sửa ghi nhầm ly hôn) trong transaction đang mở.
   */
  async applyRestoreMarriageInTx(
    tx: Prisma.TransactionClient,
    params: {
      clanId: string;
      relationshipId: string;
      actorId: string;
    },
  ): Promise<Relationship> {
    const { clanId, relationshipId, actorId } = params;
    const target = await tx.relationship.findUnique({
      where: { id: relationshipId },
      select: { fromId: true, toId: true },
    });
    if (!target) {
      throw new NotFoundException('Không tìm thấy quan hệ phả hệ trong dòng họ');
    }

    await acquireProfileLifecycleLocks(tx, [target.fromId, target.toId]);

    const existing = await tx.relationship.findUnique({
      where: { id: relationshipId },
      include: {
        from: { select: { id: true, clanId: true, branchId: true, status: true } },
        to: { select: { id: true, clanId: true, branchId: true, status: true } },
      },
    });

    if (!existing || existing.from.clanId !== clanId || existing.to.clanId !== clanId) {
      throw new NotFoundException('Không tìm thấy quan hệ phả hệ trong dòng họ');
    }

    if (
      existing.from.status === MemberStatus.REMOVED ||
      existing.to.status === MemberStatus.REMOVED
    ) {
      throw new BadRequestException(
        'Không thể khôi phục hôn nhân cho quan hệ của hồ sơ đã xóa mềm để bảo toàn cấu trúc cây',
      );
    }

    this.assertCanRestoreMarriage(existing);

    const result = await tx.relationship.updateMany({
      where: {
        id: relationshipId,
        active: true,
        endReason: RelationshipEndReason.DIVORCED,
      },
      data: {
        endReason: null,
        endDate: null,
      },
    });

    if (result.count === 0) {
      throw new ConflictException('Hai người đang có quan hệ hôn nhân');
    }

    const updated = await tx.relationship.findUniqueOrThrow({
      where: { id: relationshipId },
    });

    await this.audit.log({
      actorId,
      action: 'RESTORE_MARRIAGE',
      entityType: AUDIT_ENTITY_TYPES.RELATIONSHIP,
      entityId: updated.id,
      before: this.snapshotRelationship(existing),
      after: updated,
      tx,
    });

    return updated;
  }

  /**
   * Executes relationship metadata update (startDate) inside an existing Prisma transaction
   * (used by UC-13 relationship-update approvals).
   */
  async applyUpdateRelationshipInTx(
    tx: Prisma.TransactionClient,
    params: {
      clanId: string;
      relationshipId: string;
      actorId: string;
      startDate: Date | null;
    },
  ): Promise<Relationship> {
    const { clanId, relationshipId, actorId, startDate } = params;
    const target = await tx.relationship.findUnique({
      where: { id: relationshipId },
      select: { fromId: true, toId: true },
    });
    if (!target) {
      throw new NotFoundException('Không tìm thấy quan hệ phả hệ trong dòng họ');
    }

    await acquireProfileLifecycleLocks(tx, [target.fromId, target.toId]);

    const existing = await tx.relationship.findUnique({
      where: { id: relationshipId },
      include: {
        from: { select: { id: true, clanId: true, branchId: true, status: true } },
        to: { select: { id: true, clanId: true, branchId: true, status: true } },
      },
    });

    if (!existing || existing.from.clanId !== clanId || existing.to.clanId !== clanId) {
      throw new NotFoundException('Không tìm thấy quan hệ phả hệ trong dòng họ');
    }

    if (
      existing.from.status === MemberStatus.REMOVED ||
      existing.to.status === MemberStatus.REMOVED
    ) {
      throw new BadRequestException(
        'Không thể chỉnh sửa quan hệ của hồ sơ đã xóa mềm để bảo toàn cấu trúc cây',
      );
    }

    if (!existing.active) {
      throw new BadRequestException('Không thể chỉnh sửa quan hệ phả hệ đã kết thúc');
    }

    this.assertStartDateNotAfterEndDate(startDate, existing.endDate);

    const updated = await tx.relationship.update({
      where: { id: relationshipId },
      data: { startDate },
    });

    await this.audit.log({
      actorId,
      action: 'UPDATE_RELATIONSHIP',
      entityType: AUDIT_ENTITY_TYPES.RELATIONSHIP,
      entityId: updated.id,
      before: this.snapshotRelationship(existing),
      after: updated,
      tx,
    });

    return updated;
  }

  /**
   * Validates that a proposed relationship edge does not violate self-reference,
   * duplicate, contradictory, or ancestor-cycle invariants (reusable by UC-12 pre-checks).
   */
  async validateCreateRelationshipCandidate(
    db: Prisma.TransactionClient | PrismaService,
    dto: Pick<CreateRelationshipDto, 'type' | 'fromId' | 'toId'>,
  ): Promise<void> {
    if (dto.fromId === dto.toId) {
      throw new BadRequestException('Không thể tạo quan hệ với chính mình');
    }
    await this.assertNoDuplicateOrCycleInTx(db as Prisma.TransactionClient, dto as CreateRelationshipDto);
  }

  /**
   * Lists active genealogy relationships in the caller's clan (optionally filtered by profileId).
   */
  async listRelationships(
    user: AuthUser,
    query: ListRelationshipsQueryDto,
  ): Promise<Relationship[]> {
    const clanId = resolveMemberClanId(this.policy, user);

    const rows = await this.prisma.relationship.findMany({
      where: {
        active: true,
        from: { clanId },
        to: { clanId },
        ...(query.profileId
          ? {
              OR: [{ fromId: query.profileId }, { toId: query.profileId }],
            }
          : {}),
      },
      include: {
        from: { select: { status: true } },
        to: { select: { status: true } },
      },
      orderBy: [{ type: 'asc' }, { id: 'asc' }],
    });

    return rows.map(({ from, to, ...rel }) => {
      const hasRemovedEndpoint =
        from?.status === MemberStatus.REMOVED || to?.status === MemberStatus.REMOVED;
      return {
        ...rel,
        endReason: hasRemovedEndpoint ? null : (rel.endReason ?? null),
        endDate: hasRemovedEndpoint ? null : (rel.endDate ?? null),
      };
    });
  }

  private snapshotRelationship(rel: Relationship): Record<string, unknown> {
    return {
      id: rel.id,
      type: rel.type,
      fromId: rel.fromId,
      toId: rel.toId,
      startDate: rel.startDate,
      endReason: rel.endReason ?? null,
      endDate: rel.endDate ?? null,
      active: rel.active,
    };
  }

  private async assertNoDuplicateOrCycleInTx(
    tx: Prisma.TransactionClient,
    dto: CreateRelationshipDto,
  ): Promise<void> {
    if (dto.type === RelationType.PARENT_CHILD) {
      const duplicateParentChild = await tx.relationship.findFirst({
        where: {
          type: RelationType.PARENT_CHILD,
          fromId: dto.fromId,
          toId: dto.toId,
          active: true,
        },
      });
      if (duplicateParentChild) {
        throw new ConflictException('Quan hệ cha/mẹ - con này đã tồn tại');
      }

      const reverseDirect = await tx.relationship.findFirst({
        where: {
          type: RelationType.PARENT_CHILD,
          fromId: dto.toId,
          toId: dto.fromId,
          active: true,
        },
      });
      if (reverseDirect) {
        throw new BadRequestException('Quan hệ tạo vòng lặp tổ tiên trực tiếp');
      }

      const conflictingSpouse = await tx.relationship.findFirst({
        where: {
          type: RelationType.SPOUSE,
          active: true,
          OR: [
            { fromId: dto.fromId, toId: dto.toId },
            { fromId: dto.toId, toId: dto.fromId },
          ],
        },
      });
      if (conflictingSpouse) {
        throw new BadRequestException(
          'Hai hồ sơ đang có quan hệ vợ/chồng, không thể tạo quan hệ cha/mẹ - con',
        );
      }

      // Check B3-01 port (TreeRepository.isAncestor): if child (toId) is already an ancestor of parent (fromId), reject cycle.
      const createsCycle = await this.treeAncestorChecker.isAncestor(dto.toId, dto.fromId, tx);
      if (createsCycle) {
        throw new BadRequestException('Quan hệ tạo vòng lặp tổ tiên');
      }
      return;
    }

    const duplicateSpouse = await tx.relationship.findFirst({
      where: {
        type: RelationType.SPOUSE,
        active: true,
        OR: [
          { fromId: dto.fromId, toId: dto.toId },
          { fromId: dto.toId, toId: dto.fromId },
        ],
      },
    });
    if (duplicateSpouse) {
      if (duplicateSpouse.endReason === RelationshipEndReason.DIVORCED) {
        throw new ConflictException(
          'Hai người đã ly hôn. Nếu tái hôn, hãy gửi đề nghị khôi phục hôn nhân.',
        );
      }
      throw new ConflictException('Quan hệ vợ/chồng này đã tồn tại');
    }

    const conflictingParentChild = await tx.relationship.findFirst({
      where: {
        type: RelationType.PARENT_CHILD,
        active: true,
        OR: [
          { fromId: dto.fromId, toId: dto.toId },
          { fromId: dto.toId, toId: dto.fromId },
        ],
      },
    });
    if (conflictingParentChild) {
      throw new BadRequestException('Không thể tạo quan hệ vợ/chồng giữa cha/mẹ và con');
    }

    const fromIsAncestor = await this.treeAncestorChecker.isAncestor(dto.fromId, dto.toId, tx);
    const toIsAncestor = fromIsAncestor
      ? false
      : await this.treeAncestorChecker.isAncestor(dto.toId, dto.fromId, tx);
    if (fromIsAncestor || toIsAncestor) {
      throw new BadRequestException(
        'Không thể tạo quan hệ vợ/chồng giữa hai người có quan hệ huyết thống trực hệ',
      );
    }
  }

  private async isConnectedToRootInTx(
    tx: Prisma.TransactionClient,
    clanId: string,
    profileId: string,
  ): Promise<boolean> {
    if (!this.treeRepo) return false;
    const rootId = await this.treeRepo.resolveClanRootProfileId(clanId, tx);
    if (!rootId) return false;
    return (await this.treeRepo.getConnectedProfileIds(clanId, rootId, tx)).has(profileId);
  }

  private async isClanRootChangeInTx(
    tx: Prisma.TransactionClient,
    clanId: string,
    dto: CreateRelationshipDto,
  ): Promise<boolean> {
    if (dto.type !== RelationType.PARENT_CHILD) return false;
    const clan = await tx.clan.findUnique({
      where: { id: clanId },
      select: { rootProfileId: true },
    });
    return clan?.rootProfileId === dto.toId;
  }

  /** Đọc vai trò trong transaction vì đây là lối vào chung của mọi luồng duyệt phả hệ. */
  private async assertHasClanHeadInTx(
    tx: Prisma.TransactionClient,
    clanId: string,
    accountIds: string[],
  ): Promise<void> {
    const clanHead = await tx.roleAssignment.findFirst({
      where: {
        clanId,
        accountId: { in: accountIds },
        type: RoleType.CLAN_HEAD,
        OR: [{ validTo: null }, { validTo: { gt: new Date() } }],
      },
      select: { id: true },
    });
    if (!clanHead) {
      throw new ForbiddenException(
        'Thêm cha/mẹ cho gốc cây sẽ đổi gốc của cả dòng họ, chỉ Trưởng họ được thực hiện. Vui lòng chuyển yêu cầu lên Trưởng họ.',
      );
    }
  }

  /**
   * Gốc cũ đang là đời 1 thì gốc mới nhận đời 1 và mọi hồ sơ đã có đời trong dòng họ lùi một đời.
   * Gốc cũ ở đời lớn hơn 1 thì chỉ điền đời còn thiếu cho gốc mới. Trả về số hồ sơ đã lùi đời.
   */
  private async renumberForNewRootInTx(
    tx: Prisma.TransactionClient,
    clanId: string,
    newRootId: string,
    oldRootId: string,
  ): Promise<number> {
    const oldRoot = await tx.memberProfile.findUniqueOrThrow({
      where: { id: oldRootId },
      select: { generation: true },
    });
    if (oldRoot.generation !== 1) return 0;

    const shifted = await tx.memberProfile.updateMany({
      where: { clanId, id: { not: newRootId }, generation: { not: null } },
      data: { generation: { increment: 1 }, version: { increment: 1 } },
    });
    await tx.memberProfile.update({
      where: { id: newRootId },
      data: { generation: 1, version: { increment: 1 } },
    });
    return shifted.count;
  }

  /**
   * Lan truyền đời từ hai đầu quan hệ vừa tạo sang các hồ sơ đang thiếu đời trong cùng cụm.
   * Không ghi đè đời đã có và không đi xuyên qua hồ sơ đã có đời. Chỉ suy ngược lên cha/mẹ khi cụm
   * đã nối vào cây: đời của cụm rời do người dùng nhập, suy ngược từ đó có thể sai khi xếp vị trí sau.
   */
  private async fillMissingGenerationsInTx(
    tx: Prisma.TransactionClient,
    clanId: string,
    seedIds: string[],
  ): Promise<void> {
    const seeds = await tx.memberProfile.findMany({
      where: { id: { in: seedIds }, clanId, generation: { not: null } },
      select: { id: true, generation: true },
    });
    if (seeds.length === 0) return;
    const inTree = await this.isConnectedToRootInTx(tx, clanId, seedIds[0]);
    let frontier = new Map(seeds.map((seed) => [seed.id, seed.generation as number]));

    while (frontier.size > 0) {
      const ids = Array.from(frontier.keys());
      const edges = await tx.relationship.findMany({
        where: {
          active: true,
          OR: [
            { fromId: { in: ids }, to: { clanId, generation: null } },
            {
              toId: { in: ids },
              from: { clanId, generation: null },
              ...(inTree ? {} : { type: RelationType.SPOUSE }),
            },
          ],
        },
        select: { type: true, fromId: true, toId: true },
        orderBy: { id: 'asc' },
      });

      const next = new Map<string, number>();
      for (const edge of edges) {
        const step = edge.type === RelationType.PARENT_CHILD ? 1 : 0;
        const fromGeneration = frontier.get(edge.fromId);
        const [profileId, generation] =
          fromGeneration !== undefined
            ? [edge.toId, fromGeneration + step]
            : [edge.fromId, frontier.get(edge.toId)! - step];
        if (generation >= 1 && !next.has(profileId)) next.set(profileId, generation);
      }
      for (const [id, generation] of next) {
        await tx.memberProfile.update({
          where: { id },
          data: { generation, version: { increment: 1 } },
        });
      }
      frontier = next;
    }
  }

  private isAncestorCycleTriggerError(err: unknown): boolean {
    if (err instanceof Prisma.PrismaClientKnownRequestError) {
      const code = (err.meta as { code?: unknown } | undefined)?.code;
      if (code === 'P0001') return true;
    }
    if (!(err instanceof Error)) return false;
    const msg = err.message.toLowerCase();
    return msg.includes('vòng tổ tiên') || msg.includes('vong to tien') || msg.includes('p0001');
  }
}
