import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AccountStatus,
  MemberStatus,
  Prisma,
  RoleType,
  SupportTicketCategory,
  SupportTicketStatus as Status,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { PaginatedResult } from '../common/pagination.dto';
import { resolveMemberClanId, toUtcDateKey } from '../genealogy/genealogy.helpers';
import { ANONYMOUS_PROFILE_NAME } from '../genealogy/profile-privacy.mapper';
import { ProfileService } from '../genealogy/profile.service';
import { NotificationService } from '../notifications/notification.service';
import {
  buildNotificationContent,
  NOTIFICATION_REF_TYPES,
  NOTIFICATION_TYPES,
  NotificationType,
} from '../notifications/notification.types';
import { PrismaService } from '../prisma/prisma.service';
import {
  CorrectProfileDto,
  CreateSupportTicketDto,
  ListSupportTicketsQueryDto,
  SupportTicketViewDto,
  TicketAction,
} from './dto';

const WITH_DETAILS = {
  targetProfile: true,
  entries: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
} satisfies Prisma.SupportTicketInclude;

type TicketRow = Prisma.SupportTicketGetPayload<{ include: typeof WITH_DETAILS }>;

/** Phiếu Kỹ thuật viên được thấy: chỉ sau khi người có thẩm quyền đã xác nhận. */
const TECHNICAL_STATUSES: Status[] = [
  Status.CONFIRMED,
  Status.IN_PROGRESS,
  Status.NEEDS_FURTHER,
  Status.RESOLVED,
];

const NOT_FOUND = 'Không tìm thấy phiếu hỗ trợ';
const TECHNICIAN_NAME = 'Kỹ thuật viên';
const TECHNICIAN_ENTRY_ACTIONS = new Set([
  'ACCEPTED',
  'PROFILE_CORRECTED',
  'NEEDS_FURTHER',
  'RESOLVED',
]);

interface Transition {
  action: TicketAction;
  /** Tên bước ghi vào diễn biến và nhật ký. */
  entry: string;
  to: Status;
  note?: string;
  data?: Prisma.SupportTicketUncheckedUpdateManyInput;
  notify?: (tx: Prisma.TransactionClient) => Promise<{ type: NotificationType; to: string[] }>;
}

/**
 * Xử lý lỗi dữ liệu theo phiếu hỗ trợ (UC-39, FR-47).
 * Người yêu cầu, người xác nhận và Kỹ thuật viên xử lý luôn là các tài khoản tách bạch.
 */
@Injectable()
export class SupportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PolicyService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationService,
    private readonly profiles: ProfileService,
  ) {}

  async createTicket(user: AuthUser, dto: CreateSupportTicketDto): Promise<SupportTicketViewDto> {
    const clanId = resolveMemberClanId(this.policy, user);
    const profileId =
      dto.targetProfileId ??
      user.profileLinks.find((link) => link.clanId === clanId)?.profileId ??
      user.profileId ??
      null;
    if (!profileId) {
      throw new ForbiddenException('Tài khoản chưa liên kết hồ sơ thành viên trong dòng họ');
    }
    const profile = await this.prisma.memberProfile.findFirst({
      where: { id: profileId, clanId, status: { not: MemberStatus.REMOVED } },
      select: { branchId: true },
    });
    if (!profile) throw new BadRequestException('Hồ sơ liên quan không tồn tại trong dòng họ');

    // Trưởng họ không có cấp trên để xác nhận; việc sửa vẫn do Kỹ thuật viên khác thực hiện
    const selfConfirmed = this.policy.isClanHead(user, clanId);
    const id = await this.prisma.$transaction(async (tx) => {
      const ticket = await tx.supportTicket.create({
        data: {
          clanId,
          branchId: profile.branchId,
          requesterId: user.id,
          category: dto.category,
          title: dto.title,
          description: dto.description,
          reason: dto.reason,
          targetProfileId: dto.targetProfileId ?? null,
          status: selfConfirmed ? Status.CONFIRMED : Status.PENDING,
          confirmedById: selfConfirmed ? user.id : null,
        },
      });
      const entry = await tx.supportTicketEntry.create({
        data: { ticketId: ticket.id, actorId: user.id, action: 'CREATED' },
      });
      await this.audit.log({
        actorId: user.id,
        action: 'CREATE_SUPPORT_TICKET',
        entityType: 'SUPPORT_TICKET',
        entityId: ticket.id,
        after: this.auditView(ticket),
        reason: dto.reason,
        tx,
      });
      const recipients = selfConfirmed
        ? await this.technicianIds(tx, clanId, [user.id])
        : await this.notifications.resolveApproverIds(tx, {
            clanId,
            branchId: profile.branchId,
            excludeAccountId: user.id,
            requestType: NOTIFICATION_TYPES.SUPPORT_TICKET_CREATED,
            requestId: ticket.id,
          });
      await this.notify(
        tx,
        ticket.id,
        entry.id,
        selfConfirmed
          ? NOTIFICATION_TYPES.SUPPORT_TICKET_CONFIRMED
          : NOTIFICATION_TYPES.SUPPORT_TICKET_CREATED,
        recipients,
      );
      return ticket.id;
    });
    return this.getTicket(user, id);
  }

  async listTickets(
    user: AuthUser,
    query: ListSupportTicketsQueryDto,
  ): Promise<PaginatedResult<SupportTicketViewDto>> {
    const limit = query.limit ?? 20;
    const scope = this.listWhere(user, query.scope ?? 'mine');
    let after: Prisma.SupportTicketWhereInput = {};
    if (query.cursor) {
      const cursor = await this.prisma.supportTicket.findFirst({
        where: { AND: [scope, { id: query.cursor.trim() }] },
        select: { id: true, createdAt: true },
      });
      if (!cursor) {
        throw new BadRequestException(
          'Con trỏ phân trang không hợp lệ hoặc ngoài phạm vi được xem',
        );
      }
      after = {
        OR: [
          { createdAt: { lt: cursor.createdAt } },
          { createdAt: cursor.createdAt, id: { lt: cursor.id } },
        ],
      };
    }
    const rows = await this.prisma.supportTicket.findMany({
      where: { AND: [scope, { status: query.status }, after] },
      include: WITH_DETAILS,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const page = rows.slice(0, limit);
    return {
      items: await this.toViews(user, page),
      nextCursor: rows.length > limit ? page[page.length - 1].id : null,
    };
  }

  async getTicket(user: AuthUser, id: string): Promise<SupportTicketViewDto> {
    return (await this.toViews(user, [await this.loadVisible(user, id)]))[0];
  }

  confirm(user: AuthUser, id: string) {
    return this.transition(user, id, (ticket) => ({
      action: 'confirm',
      entry: 'CONFIRMED',
      to: Status.CONFIRMED,
      data: { confirmedById: user.id },
      notify: async (tx) => ({
        type: NOTIFICATION_TYPES.SUPPORT_TICKET_CONFIRMED,
        to: [
          ticket.requesterId,
          ...(await this.technicianIds(tx, ticket.clanId, [ticket.requesterId, user.id])),
        ],
      }),
    }));
  }

  reject(user: AuthUser, id: string, note: string) {
    return this.transition(user, id, (ticket) => ({
      action: 'reject',
      entry: 'REJECTED',
      to: Status.REJECTED,
      note,
      notify: async () => ({
        type: NOTIFICATION_TYPES.SUPPORT_TICKET_REJECTED,
        to: [ticket.requesterId],
      }),
    }));
  }

  cancel(user: AuthUser, id: string) {
    return this.transition(user, id, () => ({
      action: 'cancel',
      entry: 'CANCELLED',
      to: Status.CANCELLED,
    }));
  }

  accept(user: AuthUser, id: string) {
    return this.transition(user, id, () => ({
      action: 'accept',
      entry: 'ACCEPTED',
      to: Status.IN_PROGRESS,
      data: { assigneeId: user.id },
    }));
  }

  needsFurther(user: AuthUser, id: string, note: string) {
    return this.transition(user, id, (ticket) => ({
      action: 'needs-further',
      entry: 'NEEDS_FURTHER',
      to: Status.NEEDS_FURTHER,
      note,
      notify: async () => ({
        type: NOTIFICATION_TYPES.SUPPORT_TICKET_NEEDS_FURTHER,
        to: [ticket.requesterId],
      }),
    }));
  }

  supplement(user: AuthUser, id: string, note: string) {
    return this.transition(user, id, (ticket) => ({
      action: 'supplement',
      entry: 'SUPPLEMENTED',
      to: Status.NEEDS_FURTHER,
      note,
      notify: async (tx) => {
        const activeTechs = await this.technicianIds(tx, ticket.clanId, [
          ticket.requesterId,
          ticket.confirmedById,
        ]);
        const to =
          ticket.assigneeId && activeTechs.includes(ticket.assigneeId)
            ? [ticket.assigneeId]
            : activeTechs;
        return {
          type: NOTIFICATION_TYPES.SUPPORT_TICKET_SUPPLEMENTED,
          to,
        };
      },
    }));
  }

  resolve(user: AuthUser, id: string, note: string) {
    return this.transition(user, id, (ticket) => ({
      action: 'resolve',
      entry: 'RESOLVED',
      to: Status.RESOLVED,
      note,
      notify: async () => ({
        type: NOTIFICATION_TYPES.SUPPORT_TICKET_RESOLVED,
        to: [ticket.requesterId],
      }),
    }));
  }

  /**
   * Sửa hồ sơ Đã mất theo phiếu. Đi qua `ProfileService` nên giữ nguyên kiểm tra hợp lệ,
   * khóa lạc quan, nhật ký trước/sau và đồng bộ lịch giỗ của luồng sửa hồ sơ thường.
   */
  async correctProfile(
    user: AuthUser,
    id: string,
    dto: CorrectProfileDto,
  ): Promise<SupportTicketViewDto> {
    const ticket = await this.loadVisible(user, id);
    await this.assertAllowed(user, ticket, 'profile-correction');
    const { note, expectedUpdatedAt, ...changes } = dto;
    const fields = Object.entries(changes)
      .filter(([, value]) => value !== undefined)
      .map(([key]) => key);
    if (fields.length === 0) throw new BadRequestException('Chưa có thông tin nào được sửa');

    const { before, after } = await this.prisma.$transaction(async (tx) => {
      await this.claim(tx, ticket, { updatedAt: new Date() });
      const before = await tx.memberProfile.findUniqueOrThrow({
        where: { id: ticket.targetProfileId! },
      });
      if (before.status !== MemberStatus.DECEASED) {
        throw new ConflictException('Chỉ sửa được hồ sơ Đã mất qua phiếu hỗ trợ');
      }
      const after = await this.profiles.applyProfileUpdateInTx(tx, {
        clanId: ticket.clanId,
        profileId: before.id,
        actorId: user.id,
        dto: { ...changes, expectedUpdatedAt },
      });
      await tx.supportTicketEntry.create({
        data: { ticketId: id, actorId: user.id, action: 'PROFILE_CORRECTED', note },
      });
      const pick = (row: typeof before) =>
        Object.fromEntries(fields.map((key) => [key, row[key as keyof typeof row]]));
      await this.audit.log({
        actorId: user.id,
        action: 'SUPPORT_PROFILE_CORRECTION',
        entityType: 'SUPPORT_TICKET',
        entityId: id,
        before: { ...this.auditView(ticket), profile: pick(before) },
        after: { ...this.auditView(ticket), profile: pick(after) },
        reason: note,
        tx,
      });
      return { before, after };
    });
    this.profiles.publishDeathDateChange(before, after, user.id);
    return this.getTicket(user, id);
  }

  private async transition(
    user: AuthUser,
    id: string,
    build: (ticket: TicketRow) => Transition,
  ): Promise<SupportTicketViewDto> {
    const ticket = await this.loadVisible(user, id);
    const step = build(ticket);
    await this.assertAllowed(user, ticket, step.action);

    await this.prisma.$transaction(async (tx) => {
      await this.claim(tx, ticket, { status: step.to, ...step.data });
      const entry = await tx.supportTicketEntry.create({
        data: { ticketId: id, actorId: user.id, action: step.entry, note: step.note },
      });
      await this.audit.log({
        actorId: user.id,
        action: `SUPPORT_TICKET_${step.entry}`,
        entityType: 'SUPPORT_TICKET',
        entityId: id,
        before: this.auditView(ticket),
        after: { ...this.auditView(ticket), status: step.to, ...step.data },
        reason: step.note,
        tx,
      });
      if (step.notify) {
        const { type, to } = await step.notify(tx);
        await this.notify(tx, id, entry.id, type, to);
      }
    });
    const updated = await this.prisma.supportTicket.findUniqueOrThrow({
      where: { id },
      include: WITH_DETAILS,
    });
    return (await this.toViews(user, [updated]))[0];
  }

  /** Cập nhật có điều kiện theo trạng thái và người xử lý đã đọc, để hai thao tác đồng thời chỉ một thắng. */
  private async claim(
    tx: Prisma.TransactionClient,
    ticket: TicketRow,
    data: Prisma.SupportTicketUncheckedUpdateManyInput,
  ): Promise<void> {
    const claimed = await tx.supportTicket.updateMany({
      where: { id: ticket.id, status: ticket.status, assigneeId: ticket.assigneeId },
      data,
    });
    if (claimed.count === 0) {
      throw new ConflictException('Phiếu hỗ trợ vừa được xử lý, vui lòng tải lại');
    }
  }

  private isTechnician(user: AuthUser, clanId: string): boolean {
    return user.roles.some((role) => role.type === RoleType.TECH_SUPPORT && role.clanId === clanId);
  }

  /** Phiếu đang xử lý mà người tiếp nhận không còn là Kỹ thuật viên hoạt động của dòng họ đó. */
  private async abandonedIds(rows: TicketRow[]): Promise<Set<string>> {
    const active = rows.filter((row) => row.status === Status.IN_PROGRESS && row.assigneeId);
    if (active.length === 0) return new Set();
    const roles = await this.prisma.roleAssignment.findMany({
      where: {
        type: RoleType.TECH_SUPPORT,
        clanId: { in: active.map((row) => row.clanId) },
        accountId: { in: active.map((row) => row.assigneeId!) },
        account: { status: AccountStatus.ACTIVE },
        OR: [{ validTo: null }, { validTo: { gt: new Date() } }],
      },
      select: { accountId: true, clanId: true },
    });
    const working = new Set(roles.map((role) => `${role.clanId}:${role.accountId}`));
    return new Set(
      active.filter((row) => !working.has(`${row.clanId}:${row.assigneeId}`)).map((row) => row.id),
    );
  }

  private availableActions(
    user: AuthUser,
    ticket: TicketRow,
    abandoned: ReadonlySet<string>,
  ): TicketAction[] {
    const isRequester = ticket.requesterId === user.id;
    const canConfirm =
      !isRequester && this.policy.canManageBranch(user, ticket.clanId, ticket.branchId);
    const canHandle =
      !isRequester &&
      ticket.confirmedById !== user.id &&
      this.isTechnician(user, ticket.clanId);

    switch (ticket.status) {
      case Status.PENDING:
        return [
          ...(canConfirm ? (['confirm', 'reject'] as const) : []),
          ...(isRequester ? (['cancel'] as const) : []),
        ];
      case Status.CONFIRMED:
        return [
          ...(canHandle ? (['accept'] as const) : []),
          ...(isRequester ? (['cancel'] as const) : []),
        ];
      case Status.NEEDS_FURTHER:
        return [
          ...(canHandle ? (['accept'] as const) : []),
          ...(isRequester ? (['supplement'] as const) : []),
        ];
      case Status.IN_PROGRESS:
        if (!canHandle) return [];
        // Chỉ tiếp quản khi người đang xử lý nghỉ hoặc bị thu hồi vai trò
        if (ticket.assigneeId !== user.id) return abandoned.has(ticket.id) ? ['accept'] : [];
        return [
          ...(ticket.category === SupportTicketCategory.PROFILE_DATA &&
          ticket.targetProfile?.status === MemberStatus.DECEASED
            ? (['profile-correction'] as const)
            : []),
          'resolve',
          'needs-further',
          'reject',
        ];
      default:
        return [];
    }
  }

  private async assertAllowed(
    user: AuthUser,
    ticket: TicketRow,
    action: TicketAction,
  ): Promise<void> {
    const abandoned = await this.abandonedIds([ticket]);
    if (this.availableActions(user, ticket, abandoned).includes(action)) return;
    const closed: Status[] = [Status.RESOLVED, Status.REJECTED, Status.CANCELLED];
    if (closed.includes(ticket.status)) {
      throw new ConflictException('Phiếu hỗ trợ đã kết thúc');
    }
    throw new ForbiddenException('Bạn không được thực hiện thao tác này ở trạng thái hiện tại');
  }

  private listWhere(
    user: AuthUser,
    scope: NonNullable<ListSupportTicketsQueryDto['scope']>,
  ): Prisma.SupportTicketWhereInput {
    if (scope === 'mine') return { requesterId: user.id };
    const roles = (type: RoleType) => user.roles.filter((role) => role.type === type);
    if (scope === 'technical') {
      const clanIds = roles(RoleType.TECH_SUPPORT).map((role) => role.clanId);
      if (clanIds.length === 0) throw new ForbiddenException('Bạn không phải Kỹ thuật viên');
      return this.technicalWhere(user, clanIds);
    }
    const clanIds = roles(RoleType.CLAN_HEAD).map((role) => role.clanId);
    const branchIds = roles(RoleType.BRANCH_HEAD)
      .map((role) => role.branchId)
      .filter((id): id is string => Boolean(id));
    if (clanIds.length + branchIds.length === 0) {
      throw new ForbiddenException('Bạn không có quyền xác nhận phiếu hỗ trợ');
    }
    return { OR: [{ clanId: { in: clanIds } }, { branchId: { in: branchIds } }] };
  }

  /** Gồm cả phiếu chính Kỹ thuật viên đã từ chối, không gồm phiếu bị từ chối trước khi xác nhận. */
  private technicalWhere(user: AuthUser, clanIds: string[]): Prisma.SupportTicketWhereInput {
    return {
      clanId: { in: clanIds },
      OR: [
        { status: { in: TECHNICAL_STATUSES } },
        { status: Status.REJECTED, assigneeId: user.id },
      ],
    };
  }

  private async loadVisible(user: AuthUser, id: string): Promise<TicketRow> {
    const ticket = await this.prisma.supportTicket.findUnique({
      where: { id },
      include: WITH_DETAILS,
    });
    const visible =
      ticket &&
      (ticket.requesterId === user.id ||
        this.policy.canManageBranch(user, ticket.clanId, ticket.branchId) ||
        (this.isTechnician(user, ticket.clanId) &&
          (TECHNICAL_STATUSES.includes(ticket.status) || ticket.assigneeId === user.id)));
    if (!visible) throw new NotFoundException(NOT_FOUND);
    return ticket;
  }

  private async technicianIds(
    tx: Prisma.TransactionClient,
    clanId: string,
    excludeAccountIds: Array<string | null | undefined> = [],
  ): Promise<string[]> {
    const excluded = excludeAccountIds.filter((id): id is string => Boolean(id));
    const roles = await tx.roleAssignment.findMany({
      where: {
        clanId,
        type: RoleType.TECH_SUPPORT,
        ...(excluded.length > 0 ? { accountId: { notIn: excluded } } : {}),
        account: { status: AccountStatus.ACTIVE },
        OR: [{ validTo: null }, { validTo: { gt: new Date() } }],
      },
      select: { accountId: true },
    });
    return roles.map((role) => role.accountId);
  }

  private notify(
    tx: Prisma.TransactionClient,
    ticketId: string,
    entryId: string,
    type: NotificationType,
    recipientIds: string[],
  ) {
    return this.notifications.notifyInTx(tx, {
      type,
      recipientIds,
      content: buildNotificationContent(type, ticketId),
      refType: NOTIFICATION_REF_TYPES.SUPPORT_TICKET,
      refId: ticketId,
      // Phiếu có thể qua lại một trạng thái nhiều lần, mỗi lần đều phải báo
      dedupeScope: `${ticketId}:${entryId}`,
    });
  }

  private auditView(ticket: {
    clanId: string;
    branchId: string | null;
    category: string;
    targetProfileId: string | null;
    status: string;
    confirmedById: string | null;
    assigneeId: string | null;
  }) {
    const { clanId, branchId, category, targetProfileId, status, confirmedById, assigneeId } =
      ticket;
    return { clanId, branchId, category, targetProfileId, status, confirmedById, assigneeId };
  }

  private async toViews(user: AuthUser, rows: TicketRow[]): Promise<SupportTicketViewDto[]> {
    const accountIds = rows.flatMap((row) => [
      row.requesterId,
      ...row.entries.map((entry) => entry.actorId),
    ]);
    const where = {
      accountId: { in: Array.from(new Set(accountIds)) },
      clanId: { in: Array.from(new Set(rows.map((row) => row.clanId))) },
    };
    const profileFields = { fullName: true, status: true } as const;
    // Dữ liệu cũ chỉ liên kết qua `MemberProfile.accountId` (ADR-0002)
    const [links, ownProfiles, abandoned] = await Promise.all([
      this.prisma.accountProfileLink.findMany({
        where,
        select: { accountId: true, clanId: true, profile: { select: profileFields } },
      }),
      this.prisma.memberProfile.findMany({
        where,
        select: { accountId: true, clanId: true, ...profileFields },
      }),
      this.abandonedIds(rows),
    ]);
    const nameOf = (profile: { fullName: string; status: MemberStatus }) =>
      profile.status === MemberStatus.REMOVED ? ANONYMOUS_PROFILE_NAME : profile.fullName;
    const names = new Map([
      ...ownProfiles.map((own) => [`${own.clanId}:${own.accountId}`, nameOf(own)] as const),
      ...links.map((link) => [`${link.clanId}:${link.accountId}`, nameOf(link.profile)] as const),
    ]);

    return rows.map((row) => {
      const availableActions = this.availableActions(user, row, abandoned);
      const profile = row.targetProfile;
      return {
        id: row.id,
        category: row.category,
        title: row.title,
        description: row.description,
        reason: row.reason,
        status: row.status,
        requesterName: names.get(`${row.clanId}:${row.requesterId}`) ?? ANONYMOUS_PROFILE_NAME,
        targetProfileId: row.targetProfileId,
        targetProfileName: profile && nameOf(profile),
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
        entries: row.entries.map((entry) => {
          const isTechAction =
            TECHNICIAN_ENTRY_ACTIONS.has(entry.action) ||
            (entry.action === 'REJECTED' && entry.actorId === row.assigneeId);
          const fallbackName = isTechAction ? TECHNICIAN_NAME : ANONYMOUS_PROFILE_NAME;
          return {
            id: entry.id,
            action: entry.action,
            actorName: names.get(`${row.clanId}:${entry.actorId}`) ?? fallbackName,
            note: entry.note,
            createdAt: entry.createdAt.toISOString(),
          };
        }),
        availableActions,
        correctableProfile:
          profile && availableActions.includes('profile-correction')
            ? {
                id: profile.id,
                status: profile.status,
                fullName: profile.fullName,
                birthDate: profile.birthDate && toUtcDateKey(profile.birthDate),
                deathDate: profile.deathDate && toUtcDateKey(profile.deathDate),
                deathCalendar: profile.deathCalendar,
                updatedAt: profile.updatedAt.toISOString(),
              }
            : null,
      };
    });
  }
}
