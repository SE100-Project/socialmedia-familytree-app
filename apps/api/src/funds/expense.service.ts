import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  MediaKind,
  MediaStatus,
  Prisma,
  TransactionType,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { loadMemberNames } from '../common/member-names';
import {
  acquireTxAdvisoryLock,
  getTodayVietnamDateKey,
  isPrismaUniqueError,
  parseStrictIsoDate,
} from '../genealogy/genealogy.helpers';
import { ANONYMOUS_PROFILE_NAME } from '../genealogy/profile-privacy.mapper';
import { lockMediaForAttach, pendingProfileRequestMediaWhere } from '../media/media-lock';
import { PrismaService } from '../prisma/prisma.service';
import {
  AdjustExpenseDto,
  AdjustExpenseResponseDto,
  CreateExpenseDto,
  FundTransactionHistoryDto,
  FundTransactionHistoryEntryDto,
  FundTransactionViewDto,
  HistoryStepType,
  ReverseFundTransactionDto,
} from './dto';
import { FundAccessService } from './fund-access.service';
import { getFundTotals, lockFundInTx, toMoneyNumber } from './fund-ledger';

const WITH_DETAILS = {
  fund: true,
  reversedBy: { select: { id: true } },
  adjustedBy: { select: { id: true } },
  financialVouchers: {
    select: { mediaAssetId: true, fileName: true, fileType: true, fileSize: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
} satisfies Prisma.FundTransactionInclude;

type FundTransactionRow = Prisma.FundTransactionGetPayload<{ include: typeof WITH_DETAILS }>;

const NOT_FOUND = 'Không tìm thấy giao dịch quỹ';
const ALREADY_REVERSED = 'Giao dịch này đã được đảo trước đó';
const ALREADY_ADJUSTED_OR_REVERSED = 'Khoản chi này đã được đảo hoặc điều chỉnh trước đó';

/**
 * Nghiệp vụ khoản chi, bút toán đảo và điều chỉnh khoản chi một bước (B2-11 / UC-32).
 * Tuân thủ ADR-0004 mục 3:
 * - Luôn khóa dòng `Fund` (`FOR UPDATE`) trước khi kiểm tra số dư / chống lặp / ghi sổ.
 * - `FundTransaction` chỉ-thêm: không sửa/xóa, sai phiếu dùng bút toán đảo hoặc điều chỉnh một bước.
 */
@Injectable()
export class ExpenseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: FundAccessService,
    private readonly audit: AuditService,
  ) {}

  async createExpense(
    user: AuthUser,
    dto: CreateExpenseDto,
    headerIdempotencyKey?: string,
  ): Promise<FundTransactionViewDto> {
    const effectiveIdempotencyKey = this.resolveIdempotencyKey(
      dto.idempotencyKey,
      headerIdempotencyKey,
    );
    const viewer = await this.access.resolveViewer(user);
    const fund = await this.prisma.fund.findUnique({ where: { id: dto.fundId } });
    // Gọi ngoài transaction để vết FUND_ACCESS_DENIED (BR-10) không bị rollback
    await this.access.assertCanOperate(user, viewer, fund, 'CREATE_EXPENSE');

    this.validateOccurredDate(dto.occurredDate, 'Ngày chi');
    const dedupedVoucherIds = Array.from(new Set(dto.voucherMediaIds));
    if (dedupedVoucherIds.length === 0) {
      throw new BadRequestException('Khoản chi bắt buộc có ít nhất 1 chứng từ');
    }

    const { transactionId, balanceAfter, clanId } = await this.prisma.$transaction(async (tx) => {
      // Thứ tự khóa cố định: expense_idempotency -> Fund -> media_attach
      // Tuần tự hóa các request đồng thời dùng chung Idempotency-Key kể cả khác fundId.
      if (effectiveIdempotencyKey) {
        await acquireTxAdvisoryLock(tx, 'expense_idempotency', `${user.id}:${effectiveIdempotencyKey}`);
      }

      const lockedFund = await lockFundInTx(tx, dto.fundId);

      if (effectiveIdempotencyKey) {
        const existingLog = await tx.auditLog.findFirst({
          where: {
            actorId: user.id,
            action: 'CREATE_EXPENSE',
            entityType: 'FUND_TRANSACTION',
            after: { path: ['idempotencyKey'], equals: effectiveIdempotencyKey },
          },
          select: { entityId: true, after: true },
        });
        if (existingLog) {
          const prev = (existingLog.after ?? {}) as Record<string, unknown>;
          const prevVouchers = Array.isArray(prev.voucherMediaIds)
            ? [...prev.voucherMediaIds].map(String).sort()
            : [];
          const sortedCurrentVouchers = [...dedupedVoucherIds].sort();
          const sameVouchers =
            prevVouchers.length === sortedCurrentVouchers.length &&
            prevVouchers.every((id, idx) => id === sortedCurrentVouchers[idx]);
          const samePayload =
            prev.fundId === dto.fundId &&
            prev.amount === dto.amount &&
            prev.occurredDate === dto.occurredDate &&
            prev.beneficiaryName === dto.beneficiaryName &&
            prev.description === dto.description &&
            sameVouchers;
          if (!samePayload) {
            throw new ConflictException(
              'Khóa chống gửi lặp đã được dùng cho một giao dịch chi khác',
            );
          }
          const replayBalance =
            typeof prev.balanceAfter === 'number'
              ? prev.balanceAfter
              : toMoneyNumber((await getFundTotals(tx, [lockedFund])).get(lockedFund.id)!.balance);
          return {
            transactionId: existingLog.entityId,
            balanceAfter: replayBalance,
            clanId: lockedFund.clanId,
          };
        }
      }

      const totals = (await getFundTotals(tx, [lockedFund])).get(lockedFund.id)!;
      if (totals.balance.lt(dto.amount)) {
        throw new ConflictException('Số dư quỹ không đủ để ghi nhận khoản chi này');
      }
      const nextBalance = toMoneyNumber(totals.balance.minus(dto.amount));

      const created = await tx.fundTransaction.create({
        data: {
          fundId: lockedFund.id,
          type: TransactionType.EXPENSE,
          amount: dto.amount,
          occurredAt: new Date(`${dto.occurredDate}T00:00:00.000+07:00`),
          description: dto.description,
          beneficiaryName: dto.beneficiaryName,
          createdById: user.id,
        },
      });

      await this.attachExpenseVouchersInTx(
        tx,
        user,
        lockedFund.id,
        lockedFund.clanId,
        created.id,
        dedupedVoucherIds,
      );

      await this.audit.log({
        actorId: user.id,
        action: 'CREATE_EXPENSE',
        entityType: 'FUND_TRANSACTION',
        entityId: created.id,
        after: {
          clanId: lockedFund.clanId,
          branchId: lockedFund.branchId,
          fundId: lockedFund.id,
          type: TransactionType.EXPENSE,
          amount: dto.amount,
          occurredDate: dto.occurredDate,
          beneficiaryName: dto.beneficiaryName,
          description: dto.description,
          voucherMediaIds: dedupedVoucherIds,
          balanceAfter: nextBalance,
          ...(effectiveIdempotencyKey ? { idempotencyKey: effectiveIdempotencyKey } : {}),
        },
        tx,
      });

      return {
        transactionId: created.id,
        balanceAfter: nextBalance,
        clanId: lockedFund.clanId,
      };
    });

    const row = await this.findRowOrThrow(transactionId);
    const [view] = await this.toViews(clanId, [row]);
    return { ...view, balanceAfter };
  }

  async reverseTransaction(
    user: AuthUser,
    transactionId: string,
    dto: ReverseFundTransactionDto,
  ): Promise<FundTransactionViewDto> {
    const viewer = await this.access.resolveViewer(user);
    const target = await this.prisma.fundTransaction.findUnique({
      where: { id: transactionId },
      include: { fund: true },
    });
    // Gọi ngoài transaction để vết FUND_ACCESS_DENIED (BR-10) không bị rollback
    await this.access.assertCanOperate(
      user,
      viewer,
      target?.fund,
      'REVERSE_FUND_TRANSACTION',
      NOT_FOUND,
    );

    const dedupedVoucherIds = dto.voucherMediaIds
      ? Array.from(new Set(dto.voucherMediaIds))
      : [];

    const { reversalId, balanceAfter, clanId } = await this.prisma.$transaction(async (tx) => {
      const lockedFund = await lockFundInTx(tx, target!.fundId);
      const original = await tx.fundTransaction.findUniqueOrThrow({
        where: { id: transactionId },
        include: { reversedBy: { select: { id: true } } },
      });

      if (original.reversesId !== null) {
        throw new BadRequestException('Không được lập bút toán đảo cho một bút toán đảo');
      }
      if (original.reversedBy !== null) {
        throw new ConflictException(ALREADY_REVERSED);
      }

      const totals = (await getFundTotals(tx, [lockedFund])).get(lockedFund.id)!;
      const reversalType =
        original.type === TransactionType.INCOME
          ? TransactionType.EXPENSE
          : TransactionType.INCOME;

      if (original.type === TransactionType.INCOME && totals.balance.lt(original.amount)) {
        throw new ConflictException('Không thể đảo khoản thu vì sẽ làm số dư quỹ bị âm');
      }

      let reversal;
      try {
        reversal = await tx.fundTransaction.create({
          data: {
            fundId: original.fundId,
            type: reversalType,
            amount: original.amount,
            occurredAt: new Date(),
            description: `Đảo giao dịch #${original.id.slice(0, 8)}: ${dto.reason}`,
            reversesId: original.id,
            beneficiaryName: null,
            createdById: user.id,
          },
        });
      } catch (err) {
        if (isPrismaUniqueError(err)) {
          throw new ConflictException(ALREADY_REVERSED);
        }
        throw err;
      }

      if (dedupedVoucherIds.length > 0) {
        await this.attachExpenseVouchersInTx(
          tx,
          user,
          lockedFund.id,
          lockedFund.clanId,
          reversal.id,
          dedupedVoucherIds,
        );
      }

      await this.audit.log({
        actorId: user.id,
        action: 'REVERSE_FUND_TRANSACTION',
        entityType: 'FUND_TRANSACTION',
        entityId: reversal.id,
        before: {
          originalTransactionId: original.id,
          fundId: original.fundId,
          type: original.type,
          amount: toMoneyNumber(original.amount),
        },
        after: {
          clanId: lockedFund.clanId,
          branchId: lockedFund.branchId,
          fundId: lockedFund.id,
          reversalTransactionId: reversal.id,
          reversesId: original.id,
          type: reversalType,
          amount: toMoneyNumber(original.amount),
        },
        reason: dto.reason,
        tx,
      });

      const nextBalance =
        original.type === TransactionType.INCOME
          ? totals.balance.minus(original.amount)
          : totals.balance.plus(original.amount);

      return {
        reversalId: reversal.id,
        balanceAfter: toMoneyNumber(nextBalance),
        clanId: lockedFund.clanId,
      };
    });

    const row = await this.findRowOrThrow(reversalId);
    const [view] = await this.toViews(clanId, [row]);
    return { ...view, balanceAfter };
  }

  async adjustExpense(
    user: AuthUser,
    transactionId: string,
    dto: AdjustExpenseDto,
  ): Promise<AdjustExpenseResponseDto> {
    const viewer = await this.access.resolveViewer(user);
    const target = await this.prisma.fundTransaction.findUnique({
      where: { id: transactionId },
      include: { fund: true },
    });
    // Gọi ngoài transaction để vết FUND_ACCESS_DENIED (BR-10) không bị rollback
    await this.access.assertCanOperate(user, viewer, target?.fund, 'ADJUST_EXPENSE', NOT_FOUND);

    this.validateOccurredDate(dto.occurredDate, 'Ngày chi');
    const dedupedVoucherIds = Array.from(new Set(dto.voucherMediaIds));
    if (dedupedVoucherIds.length === 0) {
      throw new BadRequestException('Khoản chi thay thế bắt buộc có ít nhất 1 chứng từ');
    }

    const { reversalId, replacementId, fundBalance, clanId } = await this.prisma.$transaction(
      async (tx) => {
        const lockedFund = await lockFundInTx(tx, target!.fundId);
        const original = await tx.fundTransaction.findUniqueOrThrow({
          where: { id: transactionId },
          include: {
            reversedBy: { select: { id: true } },
            adjustedBy: { select: { id: true } },
          },
        });

        if (original.reversesId !== null) {
          throw new BadRequestException('Không được điều chỉnh một bút toán đảo');
        }
        if (original.type !== TransactionType.EXPENSE) {
          throw new BadRequestException(
            'Chỉ hỗ trợ điều chỉnh một bước cho khoản chi; với khoản thu vui lòng lập bút toán đảo',
          );
        }
        if (original.reversedBy !== null || original.adjustedBy !== null) {
          throw new ConflictException(ALREADY_ADJUSTED_OR_REVERSED);
        }

        const totals = (await getFundTotals(tx, [lockedFund])).get(lockedFund.id)!;
        // Kiểm tra số dư sau cả hai bút toán (đảo + khoản chi thay thế)
        const nextBalance = totals.balance.plus(original.amount).minus(dto.amount);
        if (nextBalance.isNegative()) {
          throw new ConflictException('Số dư quỹ không đủ sau khi điều chỉnh khoản chi');
        }

        let reversal;
        let replacement;
        try {
          reversal = await tx.fundTransaction.create({
            data: {
              fundId: original.fundId,
              type: TransactionType.INCOME,
              amount: original.amount,
              occurredAt: new Date(),
              description: `Đảo khoản chi #${original.id.slice(0, 8)} để điều chỉnh: ${dto.reason}`,
              reversesId: original.id,
              beneficiaryName: null,
              createdById: user.id,
            },
          });

          replacement = await tx.fundTransaction.create({
            data: {
              fundId: original.fundId,
              type: TransactionType.EXPENSE,
              amount: dto.amount,
              occurredAt: new Date(`${dto.occurredDate}T00:00:00.000+07:00`),
              description: dto.description,
              beneficiaryName: dto.beneficiaryName,
              adjustmentOfId: original.id,
              createdById: user.id,
            },
          });
        } catch (err) {
          if (isPrismaUniqueError(err)) {
            throw new ConflictException(ALREADY_ADJUSTED_OR_REVERSED);
          }
          throw err;
        }

        await this.attachExpenseVouchersInTx(
          tx,
          user,
          lockedFund.id,
          lockedFund.clanId,
          replacement.id,
          dedupedVoucherIds,
        );

        await this.audit.log({
          actorId: user.id,
          action: 'ADJUST_EXPENSE',
          entityType: 'FUND_TRANSACTION',
          entityId: original.id,
          before: {
            id: original.id,
            fundId: original.fundId,
            amount: toMoneyNumber(original.amount),
            beneficiaryName: original.beneficiaryName,
            description: original.description,
          },
          after: {
            clanId: lockedFund.clanId,
            branchId: lockedFund.branchId,
            fundId: lockedFund.id,
            originalTransactionId: original.id,
            reversalTransactionId: reversal.id,
            replacementTransactionId: replacement.id,
            amount: dto.amount,
            occurredDate: dto.occurredDate,
            beneficiaryName: dto.beneficiaryName,
            description: dto.description,
            voucherMediaIds: dedupedVoucherIds,
          },
          reason: dto.reason,
          tx,
        });

        return {
          reversalId: reversal.id,
          replacementId: replacement.id,
          fundBalance: toMoneyNumber(nextBalance),
          clanId: lockedFund.clanId,
        };
      },
    );

    const [reversalRow, replacementRow] = await Promise.all([
      this.findRowOrThrow(reversalId),
      this.findRowOrThrow(replacementId),
    ]);
    const [reversalView, replacementView] = await this.toViews(clanId, [
      reversalRow,
      replacementRow,
    ]);

    return {
      originalTransactionId: transactionId,
      reversalTransaction: { ...reversalView, balanceAfter: fundBalance },
      replacementTransaction: { ...replacementView, balanceAfter: fundBalance },
      fundBalance,
    };
  }

  async getTransaction(user: AuthUser, transactionId: string): Promise<FundTransactionViewDto> {
    const viewer = await this.access.resolveViewer(user);
    const row = await this.prisma.fundTransaction.findUnique({
      where: { id: transactionId },
      include: WITH_DETAILS,
    });
    this.access.assertCanView(viewer, row?.fund, NOT_FOUND);
    const [view] = await this.toViews(row!.fund.clanId, [row!]);
    return view;
  }

  async getTransactionHistory(
    user: AuthUser,
    transactionId: string,
  ): Promise<FundTransactionHistoryDto> {
    const viewer = await this.access.resolveViewer(user);
    const startRow = await this.prisma.fundTransaction.findUnique({
      where: { id: transactionId },
      include: WITH_DETAILS,
    });
    this.access.assertCanView(viewer, startRow?.fund, NOT_FOUND);

    const fundId = startRow!.fundId;
    const rowById = new Map<string, FundTransactionRow>([[startRow!.id, startRow!]]);
    const hasChainLinks = Boolean(
      startRow!.adjustmentOfId ||
        startRow!.reversesId ||
        startRow!.reversedBy ||
        startRow!.adjustedBy,
    );

    if (hasChainLinks) {
      // Lấy toàn bộ chuỗi giao dịch bằng 1 recursive CTE (có giới hạn độ sâu chống vòng lặp)
      const chainRows = await this.prisma.$queryRaw<Array<{ id: string }>>`
        WITH RECURSIVE chain AS (
          SELECT t."id", t."reversesId", t."adjustmentOfId", ARRAY[t."id"] AS path, 0 AS depth
          FROM "FundTransaction" t
          WHERE t."id" = ${startRow!.id} AND t."fundId" = ${fundId}
          UNION ALL
          SELECT next_t."id", next_t."reversesId", next_t."adjustmentOfId", c.path || next_t."id", c.depth + 1
          FROM chain c
          JOIN "FundTransaction" next_t
            ON next_t."fundId" = ${fundId}
           AND (
             next_t."id" = c."reversesId"
             OR next_t."id" = c."adjustmentOfId"
             OR next_t."reversesId" = c."id"
             OR next_t."adjustmentOfId" = c."id"
           )
          WHERE c.depth < 50
            AND NOT (next_t."id" = ANY(c.path))
        )
        SELECT DISTINCT "id" FROM chain
      `;

      const otherIds = Array.from(new Set(chainRows.map((row) => row.id))).filter(
        (id) => id !== startRow!.id,
      );
      if (otherIds.length > 0) {
        const loadedRows = await this.prisma.fundTransaction.findMany({
          where: { id: { in: otherIds }, fundId },
          include: WITH_DETAILS,
        });
        for (const row of loadedRows) {
          rowById.set(row.id, row);
        }
      }
    }

    // 1. Lùi về giao dịch gốc đầu tiên của chuỗi trong bộ nhớ (không N+1 query)
    let rootRow: FundTransactionRow = rowById.get(startRow!.id)!;
    const visitedBackward = new Set<string>([rootRow.id]);
    while (rootRow.adjustmentOfId || rootRow.reversesId) {
      const parentId = rootRow.adjustmentOfId ?? rootRow.reversesId!;
      if (visitedBackward.has(parentId)) {
        break;
      }
      visitedBackward.add(parentId);
      const parent = rowById.get(parentId);
      if (!parent || parent.fundId !== fundId) {
        break;
      }
      rootRow = parent;
    }

    // 2. Đi xuôi qua toàn bộ chuỗi trong bộ nhớ: gốc -> đảo + thay thế 1 -> đảo + thay thế 2 -> ...
    const ordered: Array<{ row: FundTransactionRow; stepType: HistoryStepType }> = [];
    const visitedForward = new Set<string>();
    let current: FundTransactionRow | null = rootRow;

    while (current && !visitedForward.has(current.id)) {
      visitedForward.add(current.id);
      const stepType: HistoryStepType =
        current.id === rootRow.id ? 'ORIGINAL' : 'REPLACEMENT';
      ordered.push({ row: current, stepType });

      if (current.reversedBy?.id && !visitedForward.has(current.reversedBy.id)) {
        const reversalRow = rowById.get(current.reversedBy.id);
        if (reversalRow && reversalRow.fundId === fundId) {
          visitedForward.add(reversalRow.id);
          ordered.push({ row: reversalRow, stepType: 'REVERSAL' });
        }
      }

      if (current.adjustedBy?.id && !visitedForward.has(current.adjustedBy.id)) {
        const nextReplacement = rowById.get(current.adjustedBy.id);
        current = nextReplacement && nextReplacement.fundId === fundId ? nextReplacement : null;
      } else {
        current = null;
      }
    }

    const allIds = ordered.map((item) => item.row.id);
    const auditLogs = await this.prisma.auditLog.findMany({
      where: {
        entityType: 'FUND_TRANSACTION',
        entityId: { in: allIds },
        action: { in: ['REVERSE_FUND_TRANSACTION', 'ADJUST_EXPENSE'] },
      },
      select: { entityId: true, action: true, reason: true, after: true },
    });

    const reasonByTxId = new Map<string, string | null>();
    for (const log of auditLogs) {
      if (log.action === 'REVERSE_FUND_TRANSACTION') {
        reasonByTxId.set(log.entityId, log.reason ?? null);
      } else if (log.action === 'ADJUST_EXPENSE') {
        const after = (log.after ?? {}) as Record<string, unknown>;
        if (typeof after.reversalTransactionId === 'string') {
          reasonByTxId.set(after.reversalTransactionId, log.reason ?? null);
        }
        if (typeof after.replacementTransactionId === 'string') {
          reasonByTxId.set(after.replacementTransactionId, log.reason ?? null);
        }
      }
    }

    const views = await this.toViews(
      startRow!.fund.clanId,
      ordered.map((item) => item.row),
    );
    const entries: FundTransactionHistoryEntryDto[] = ordered.map((item, idx) => ({
      transaction: views[idx],
      stepType: item.stepType,
      reason: reasonByTxId.get(item.row.id) ?? null,
      actorName: views[idx].createdByName,
    }));

    let currentTransactionId: string | null = null;
    for (let i = ordered.length - 1; i >= 0; i -= 1) {
      if (ordered[i].stepType !== 'REVERSAL') {
        currentTransactionId =
          ordered[i].row.reversedBy === null ? ordered[i].row.id : null;
        break;
      }
    }

    return {
      rootTransactionId: rootRow.id,
      currentTransactionId,
      entries,
    };
  }

  /**
   * Kiểm tra và gắn chứng từ khoản chi trong transaction:
   * - Khóa `MediaAsset` (`FOR SHARE`) theo thứ tự cố định tránh deadlock.
   * - Chặn tệp đang làm ảnh đại diện, chân dung, đính kèm bài viết, đề nghị phả hệ PENDING,
   *   hoặc biên lai đóng góp (chỉ người quản lý quỹ mới xem được biên lai đóng góp).
   * - Cho phép người tải lên hoặc tái sử dụng chứng từ đã gắn trên khoản chi thuộc CÙNG `fundId`.
   */
  private async attachExpenseVouchersInTx(
    tx: Prisma.TransactionClient,
    user: AuthUser,
    fundId: string,
    clanId: string,
    transactionId: string,
    rawMediaIds: readonly string[],
  ): Promise<void> {
    const mediaIds = Array.from(new Set(rawMediaIds));
    if (mediaIds.length === 0) {
      return;
    }

    const sortedIds = [...mediaIds].sort();
    for (const mediaId of sortedIds) {
      const locked = await lockMediaForAttach(tx, mediaId);
      if (!locked || locked.status !== MediaStatus.READY || locked.clanId !== clanId) {
        throw new BadRequestException('Chứng từ không tồn tại hoặc chưa tải lên xong');
      }
      if (locked.kind === MediaKind.VIDEO) {
        throw new BadRequestException('Chứng từ chỉ chấp nhận ảnh (JPEG, PNG, WebP) hoặc PDF');
      }
    }

    const assets = await tx.mediaAsset.findMany({
      where: { id: { in: mediaIds } },
      include: {
        accountAvatar: { select: { id: true } },
        profilePortrait: { select: { id: true } },
        _count: { select: { attachments: true } },
        financialVouchers: {
          select: {
            contributionRequestId: true,
            fundTransaction: { select: { fundId: true } },
          },
        },
      },
    });

    const pendingProfileRefCount = await tx.profileUpdateRequest.count({
      where: {
        OR: mediaIds.map((id) => pendingProfileRequestMediaWhere(id)),
      },
    });
    if (pendingProfileRefCount > 0) {
      throw new ConflictException(
        'Tệp đang được dùng làm ảnh đại diện, chân dung, ảnh bài viết hoặc biên lai đóng góp. Vui lòng tải chứng từ riêng',
      );
    }

    const assetById = new Map(assets.map((asset) => [asset.id, asset]));
    for (const mediaId of mediaIds) {
      const asset = assetById.get(mediaId);
      if (!asset) {
        throw new BadRequestException('Chứng từ không tồn tại hoặc chưa tải lên xong');
      }

      const usedAsReceipt = asset.financialVouchers.some(
        (v) => v.contributionRequestId !== null,
      );
      if (
        asset.accountAvatar ||
        asset.profilePortrait ||
        asset._count.attachments > 0 ||
        usedAsReceipt
      ) {
        throw new ConflictException(
          'Tệp đang được dùng làm ảnh đại diện, chân dung, ảnh bài viết hoặc biên lai đóng góp. Vui lòng tải chứng từ riêng',
        );
      }

      const usedInOtherFund = asset.financialVouchers.some(
        (v) => v.fundTransaction !== null && v.fundTransaction.fundId !== fundId,
      );
      if (usedInOtherFund) {
        throw new ConflictException(
          'Chứng từ này đã được gắn cho một quỹ khác. Vui lòng tải chứng từ riêng cho quỹ hiện tại',
        );
      }

      const alreadyUsedInSameFund = asset.financialVouchers.some(
        (v) => v.fundTransaction?.fundId === fundId,
      );
      if (asset.uploaderId !== user.id && !alreadyUsedInSameFund) {
        throw new BadRequestException(
          'Chứng từ không tồn tại hoặc không thuộc quyền sử dụng của bạn',
        );
      }
    }

    const now = Date.now();
    await tx.financialVoucher.createMany({
      data: mediaIds.map((mediaId, index) => {
        const asset = assetById.get(mediaId)!;
        return {
          mediaAssetId: asset.id,
          fileName: asset.fileName,
          fileType: asset.mimeType,
          fileSize: asset.sizeBytes,
          storageUrl: asset.storageKey,
          fundTransactionId: transactionId,
          // Giữ đúng thứ tự chứng từ theo createdAt tăng dần
          createdAt: new Date(now + index),
        };
      }),
    });
  }

  private resolveIdempotencyKey(
    bodyKey?: string,
    headerKey?: string,
  ): string | null {
    const normalizedBody = bodyKey?.trim() || null;
    const normalizedHeader = headerKey?.trim() || null;
    if (normalizedBody && normalizedHeader && normalizedBody !== normalizedHeader) {
      throw new BadRequestException(
        'idempotencyKey trong body không khớp header Idempotency-Key',
      );
    }
    const key = normalizedHeader ?? normalizedBody;
    if (key && key.length > 128) {
      throw new BadRequestException('Idempotency-Key không được vượt quá 128 ký tự');
    }
    return key;
  }

  private validateOccurredDate(dateKey: string, label: string): void {
    parseStrictIsoDate(dateKey, label);
    if (dateKey > getTodayVietnamDateKey()) {
      throw new BadRequestException(`${label} không được lớn hơn ngày hiện tại`);
    }
  }

  private async findRowOrThrow(id: string): Promise<FundTransactionRow> {
    const row = await this.prisma.fundTransaction.findUnique({
      where: { id },
      include: WITH_DETAILS,
    });
    if (!row) {
      throw new NotFoundException(NOT_FOUND);
    }
    return row;
  }

  private async toViews(
    clanId: string,
    rows: FundTransactionRow[],
  ): Promise<FundTransactionViewDto[]> {
    const names = await loadMemberNames(
      this.prisma,
      clanId,
      rows.map((row) => row.createdById),
    );
    return rows.map((row) => ({
      id: row.id,
      fundId: row.fundId,
      fundName: row.fund.name,
      branchId: row.fund.branchId,
      type: row.type,
      currency: 'VND',
      amount: toMoneyNumber(row.amount),
      occurredDate: getTodayVietnamDateKey(row.occurredAt),
      description: row.description,
      beneficiaryName: row.beneficiaryName,
      contributionRequestId: row.contributionRequestId,
      reversesId: row.reversesId,
      reversedById: row.reversedBy?.id ?? null,
      adjustmentOfId: row.adjustmentOfId,
      adjustedById: row.adjustedBy?.id ?? null,
      isReversed: row.reversedBy !== null,
      isReversal: row.reversesId !== null,
      createdById: row.createdById,
      createdByName: names.get(row.createdById) ?? ANONYMOUS_PROFILE_NAME,
      createdAt: row.createdAt.toISOString(),
      vouchers: row.financialVouchers.map((voucher) => ({
        mediaId: voucher.mediaAssetId,
        fileName: voucher.fileName,
        mimeType: voucher.fileType,
        sizeBytes: voucher.fileSize,
      })),
    }));
  }
}
