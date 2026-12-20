import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  FinancialVoucher,
  Fund,
  FundScope,
  FundTransaction,
  MediaStatus,
  Prisma,
  RoleType,
  TransactionType,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import {
  acquireTxAdvisoryLock,
  assertDateNotFutureVietnam,
  AUDIT_ENTITY_TYPES,
  resolveMemberClanId,
} from '../genealogy/genealogy.helpers';
import { MediaService } from '../media/media.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  AdjustTransactionDto,
  CreateExpenseDto,
  ReverseTransactionDto,
  VoucherInputDto,
} from './dto';
import {
  ALLOWED_VOUCHER_MIMES,
  calculateFundBalanceFromRows,
  deriveDeterministicUuid,
  FUND_DEFAULT_CURRENCY,
  FundBalanceSummary,
  FundLedgerContract,
  MAX_VOUCHER_SIZE_BYTES,
  MEDIA_VOUCHER_URI_PREFIX,
  toVndBigInt,
} from './fund-ledger.contract';

const IDEMPOTENCY_KEY_REGEX = /^[A-Za-z0-9._:-]{1,128}$/;
const UNSAFE_URI_SCHEME_REGEX = /^(javascript|data|vbscript|file):/i;

type TransactionWithVouchers = FundTransaction & {
  financialVouchers: FinancialVoucher[];
};

export interface FinancialVoucherViewDto {
  id: string;
  fileName: string;
  fileType: string;
  fileSize: number | null;
  storageUrl: string;
  mediaId: string | null;
  createdAt: string;
}

export interface FundTransactionViewDto {
  id: string;
  fundId: string;
  type: TransactionType;
  amount: string;
  currency: typeof FUND_DEFAULT_CURRENCY;
  occurredAt: string;
  description: string;
  contributionRequestId: string | null;
  reversesId: string | null;
  isReversal: boolean;
  isReversed: boolean;
  reversedByTransactionId: string | null;
  createdById: string;
  createdAt: string;
  vouchers: FinancialVoucherViewDto[];
}

export interface RecordExpenseResultDto {
  transaction: FundTransactionViewDto;
  balance: FundBalanceSummary;
  idempotentReplay: boolean;
}

export interface ReverseTransactionResultDto {
  originalTransaction: FundTransactionViewDto;
  reversalTransaction: FundTransactionViewDto;
  balance: FundBalanceSummary;
  idempotentReplay: boolean;
}

export interface AdjustTransactionResultDto {
  originalTransaction: FundTransactionViewDto;
  reversalTransaction: FundTransactionViewDto;
  replacementTransaction: FundTransactionViewDto;
  balance: FundBalanceSummary;
  idempotentReplay: boolean;
}

export interface TransactionDetailDto extends FundTransactionViewDto {
  fund: {
    id: string;
    clanId: string;
    branchId: string | null;
    scope: FundScope;
    name: string;
  };
  reversedTransaction: FundTransactionViewDto | null;
  reversedByTransaction: FundTransactionViewDto | null;
}

export interface TransactionAdjustmentHistoryDto {
  fundId: string;
  rootTransactionId: string;
  items: FundTransactionViewDto[];
  balance: FundBalanceSummary;
}

export interface VoucherDownloadResultDto {
  voucherId: string;
  fileName: string;
  fileType: string;
  url: string;
  thumbnailUrl: string | null;
  expiresInSeconds: number | null;
}

interface ResolvedVoucherPayload {
  fileName: string;
  fileType: string;
  fileSize: number | null;
  storageUrl: string;
}

interface ViewerContext {
  clanId: string;
  isClanHead: boolean;
  allowedBranchIds: string[];
}

/**
 * B2-11 (UC-32): Dịch vụ ghi nhận khoản chi kèm chứng từ và điều chỉnh giao dịch quỹ bằng bút toán đảo.
 *
 * Nguyên tắc bất biến:
 * 1. **Chỉ-thêm (Append-only)**: Tuyệt đối không sửa trực tiếp hay xóa cứng `FundTransaction`.
 * 2. **Đồng bộ & chống chi vượt số dư**: Mọi thao tác ghi đều giữ PostgreSQL advisory lock
 *    `('fund_balance', fundId)` trong transaction và tính số dư trực tiếp từ giao dịch hoàn tất
 *    (`openingBalance + Σ INCOME - Σ EXPENSE`, khớp `v_so_du_quy` — BR-09).
 * 3. **Chống trừ tiền hai lần khi retry**: Hỗ trợ `Idempotency-Key` qua UUID tất định ở chính khóa chính
 *    `FundTransaction.id` (không cần đổi `schema.prisma`), hoạt động đồng nhất qua nhiều instance.
 * 4. **Phân quyền chặt theo phạm vi quỹ (BR-10 / NFR-01)**: Quỹ toàn họ chỉ Trưởng họ; quỹ chi chỉ
 *    Trưởng họ hoặc Trưởng chi của đúng chi đó.
 */
@Injectable()
export class FundExpenseService implements FundLedgerContract {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PolicyService,
    private readonly audit: AuditService,
    @Optional()
    private readonly mediaService?: MediaService,
  ) {}

  /**
   * UC-32: Ghi nhận khoản chi kèm chứng từ (bắt buộc `amount > 0`, `>= 1` chứng từ, không vượt số dư).
   * Hỗ trợ `Idempotency-Key` (header hoặc body) chống trừ tiền hai lần khi retry.
   */
  async recordExpense(
    user: AuthUser,
    fundId: string,
    dto: CreateExpenseDto,
    headerIdempotencyKey?: string,
  ): Promise<RecordExpenseResultDto> {
    const clanId = resolveMemberClanId(this.policy, user);
    const idempotencyKey = this.resolveIdempotencyKey(headerIdempotencyKey, dto.idempotencyKey);
    const amountBigInt = this.parsePositiveVndAmount(dto.amount, 'Số tiền chi');
    const description = dto.description.trim();
    if (!description) {
      throw new BadRequestException('Nội dung khoản chi không được để trống');
    }
    const occurredAt = this.parseAndValidateOccurredAt(dto.occurredAt, 'Thời điểm phát sinh');
    if (!dto.vouchers || dto.vouchers.length === 0) {
      throw new BadRequestException(
        'Khoản chi bắt buộc phải đính kèm ít nhất 1 chứng từ (UI-17 / UC-32)',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      await acquireTxAdvisoryLock(tx, 'fund_balance', fundId);

      const fund = await this.requireManagedFundInTx(tx, user, clanId, fundId);
      const deterministicTxId = idempotencyKey
        ? deriveDeterministicUuid('fund_expense', `${fund.id}:${idempotencyKey}`)
        : undefined;

      if (deterministicTxId) {
        const existingReplay = await tx.fundTransaction.findUnique({
          where: { id: deterministicTxId },
          include: { financialVouchers: true },
        });
        if (existingReplay) {
          if (
            existingReplay.fundId !== fund.id ||
            existingReplay.type !== TransactionType.EXPENSE ||
            toVndBigInt(existingReplay.amount) !== amountBigInt ||
            existingReplay.description !== description
          ) {
            throw new ConflictException(
              'Idempotency-Key đã được sử dụng cho một khoản chi khác (không khớp số tiền hoặc nội dung)',
            );
          }
          const balance = await this.computeFundBalanceInTx(tx, fund.id, fund);
          return {
            transaction: this.toTransactionView(existingReplay, null),
            balance,
            idempotentReplay: true,
          };
        }
      }

      const resolvedVouchers = await this.resolveVouchersInTx(tx, user, clanId, dto.vouchers);
      const balanceBefore = await this.computeFundBalanceInTx(tx, fund.id, fund);
      const availableBalance = BigInt(balanceBefore.currentBalance);

      if (amountBigInt > availableBalance) {
        throw new BadRequestException(
          `Số tiền chi (${amountBigInt.toString()} VND) vượt quá số dư khả dụng hiện tại của quỹ (${availableBalance.toString()} VND)`,
        );
      }

      const created = await tx.fundTransaction.create({
        data: {
          ...(deterministicTxId ? { id: deterministicTxId } : {}),
          fundId: fund.id,
          type: TransactionType.EXPENSE,
          amount: new Prisma.Decimal(amountBigInt.toString()),
          occurredAt,
          description,
          contributionRequestId: null,
          reversesId: null,
          createdById: user.id,
          financialVouchers: {
            create: resolvedVouchers.map((v) => ({
              fileName: v.fileName,
              fileType: v.fileType,
              fileSize: v.fileSize,
              storageUrl: v.storageUrl,
            })),
          },
        },
        include: { financialVouchers: true },
      });

      const balanceAfter = await this.computeFundBalanceInTx(tx, fund.id, fund);

      await this.audit.log({
        actorId: user.id,
        action: 'CREATE_FUND_EXPENSE',
        entityType: AUDIT_ENTITY_TYPES.FUND_TRANSACTION,
        entityId: created.id,
        before: {
          clanId: fund.clanId,
          branchId: fund.branchId,
          fundId: fund.id,
          currentBalance: balanceBefore.currentBalance,
        },
        after: {
          clanId: fund.clanId,
          branchId: fund.branchId,
          fundId: fund.id,
          fundScope: fund.scope,
          transactionId: created.id,
          type: created.type,
          amount: amountBigInt.toString(),
          occurredAt: created.occurredAt.toISOString(),
          description: created.description,
          voucherIds: created.financialVouchers.map((v) => v.id),
          balanceBefore: balanceBefore.currentBalance,
          balanceAfter: balanceAfter.currentBalance,
          ...(idempotencyKey ? { idempotencyKey } : {}),
        },
        reason: description,
        tx,
      });

      return {
        transaction: this.toTransactionView(created, null),
        balance: balanceAfter,
        idempotentReplay: false,
      };
    });
  }

  /**
   * UC-32: Đảo một giao dịch quỹ bằng bút toán ngược chiều (`reversesId = original.id`),
   * giữ nguyên toàn bộ lịch sử (append-only, không xóa cứng).
   * - Chặn đảo bút toán đảo (`400`) và chặn đảo 2 lần trên cùng 1 giao dịch gốc (`409`).
   * - Đảo khoản thu (`INCOME -> EXPENSE`) kiểm tra không làm số dư quỹ âm (`400`).
   */
  async reverseTransaction(
    user: AuthUser,
    fundId: string,
    transactionId: string,
    dto: ReverseTransactionDto,
    headerIdempotencyKey?: string,
  ): Promise<ReverseTransactionResultDto> {
    const clanId = resolveMemberClanId(this.policy, user);
    const idempotencyKey = this.resolveIdempotencyKey(headerIdempotencyKey, dto.idempotencyKey);
    const reason = dto.reason.trim();
    if (!reason) {
      throw new BadRequestException('Vui lòng nhập lý do đảo giao dịch');
    }
    const occurredAt = dto.occurredAt
      ? this.parseAndValidateOccurredAt(dto.occurredAt, 'Thời điểm bút toán đảo')
      : new Date();

    return this.prisma.$transaction(async (tx) => {
      await acquireTxAdvisoryLock(tx, 'fund_balance', fundId);

      const fund = await this.requireManagedFundInTx(tx, user, clanId, fundId);
      const original = await tx.fundTransaction.findUnique({
        where: { id: transactionId },
        include: { financialVouchers: true },
      });
      if (!original || original.fundId !== fund.id) {
        throw new NotFoundException('Không tìm thấy giao dịch quỹ');
      }

      if (original.reversesId !== null) {
        throw new BadRequestException(
          'Không thể đảo một bút toán đảo; hãy lập giao dịch mới nếu cần điều chỉnh thêm',
        );
      }

      const deterministicRevId = idempotencyKey
        ? deriveDeterministicUuid('fund_reverse', `${fund.id}:${original.id}:${idempotencyKey}`)
        : undefined;

      const existingReversal = await tx.fundTransaction.findFirst({
        where: { fundId: fund.id, reversesId: original.id },
        include: { financialVouchers: true },
      });

      if (existingReversal) {
        if (deterministicRevId && existingReversal.id === deterministicRevId) {
          const balance = await this.computeFundBalanceInTx(tx, fund.id, fund);
          return {
            originalTransaction: this.toTransactionView(original, existingReversal.id),
            reversalTransaction: this.toTransactionView(existingReversal, null),
            balance,
            idempotentReplay: true,
          };
        }
        throw new ConflictException('Giao dịch này đã được đảo trước đó');
      }

      if (deterministicRevId) {
        const collision = await tx.fundTransaction.findUnique({
          where: { id: deterministicRevId },
        });
        if (collision) {
          throw new ConflictException('Idempotency-Key đã được sử dụng cho một giao dịch khác');
        }
      }

      const resolvedVouchers = dto.vouchers?.length
        ? await this.resolveVouchersInTx(tx, user, clanId, dto.vouchers)
        : [];

      const balanceBefore = await this.computeFundBalanceInTx(tx, fund.id, fund);
      const originalAmount = toVndBigInt(original.amount);
      const reversalType =
        original.type === TransactionType.EXPENSE
          ? TransactionType.INCOME
          : TransactionType.EXPENSE;

      // Đảo khoản thu -> tạo khoản chi ngược chiều: không được đẩy số dư quỹ xuống âm
      if (
        reversalType === TransactionType.EXPENSE &&
        originalAmount > BigInt(balanceBefore.currentBalance)
      ) {
        throw new BadRequestException(
          `Không thể đảo khoản thu (${originalAmount.toString()} VND) vì số dư quỹ hiện tại (${balanceBefore.currentBalance} VND) không đủ (tiền đã được chi)`,
        );
      }

      const reversalDescription = `[Đảo giao dịch] ${reason}`;
      const reversal = await tx.fundTransaction.create({
        data: {
          ...(deterministicRevId ? { id: deterministicRevId } : {}),
          fundId: fund.id,
          type: reversalType,
          amount: new Prisma.Decimal(originalAmount.toString()),
          occurredAt,
          description: reversalDescription,
          contributionRequestId: null,
          reversesId: original.id,
          createdById: user.id,
          ...(resolvedVouchers.length > 0
            ? {
                financialVouchers: {
                  create: resolvedVouchers.map((v) => ({
                    fileName: v.fileName,
                    fileType: v.fileType,
                    fileSize: v.fileSize,
                    storageUrl: v.storageUrl,
                  })),
                },
              }
            : {}),
        },
        include: { financialVouchers: true },
      });

      const balanceAfter = await this.computeFundBalanceInTx(tx, fund.id, fund);

      await this.audit.log({
        actorId: user.id,
        action: 'REVERSE_FUND_TRANSACTION',
        entityType: AUDIT_ENTITY_TYPES.FUND_TRANSACTION,
        entityId: reversal.id,
        before: {
          clanId: fund.clanId,
          branchId: fund.branchId,
          fundId: fund.id,
          originalTransactionId: original.id,
          originalType: original.type,
          originalAmount: originalAmount.toString(),
          currentBalance: balanceBefore.currentBalance,
        },
        after: {
          clanId: fund.clanId,
          branchId: fund.branchId,
          fundId: fund.id,
          fundScope: fund.scope,
          reversalTransactionId: reversal.id,
          reversesId: original.id,
          type: reversal.type,
          amount: originalAmount.toString(),
          balanceBefore: balanceBefore.currentBalance,
          balanceAfter: balanceAfter.currentBalance,
          ...(idempotencyKey ? { idempotencyKey } : {}),
        },
        reason,
        tx,
      });

      return {
        originalTransaction: this.toTransactionView(original, reversal.id),
        reversalTransaction: this.toTransactionView(reversal, null),
        balance: balanceAfter,
        idempotentReplay: false,
      };
    });
  }

  /**
   * UC-32: Điều chỉnh giao dịch nguyên tử trong 1 transaction duy nhất:
   * 1. Lập bút toán đảo giao dịch gốc (`reversesId = original.id`).
   * 2. Lập bút toán thay thế cùng loại (`INCOME` hoặc `EXPENSE`) với số tiền/mô tả/chứng từ mới.
   * 3. Bảo đảm số dư quỹ sau điều chỉnh >= 0 (nếu vượt số dư -> rollback toàn bộ cả 2 bút toán).
   */
  async adjustTransaction(
    user: AuthUser,
    fundId: string,
    transactionId: string,
    dto: AdjustTransactionDto,
    headerIdempotencyKey?: string,
  ): Promise<AdjustTransactionResultDto> {
    const clanId = resolveMemberClanId(this.policy, user);
    const idempotencyKey = this.resolveIdempotencyKey(headerIdempotencyKey, dto.idempotencyKey);
    const newAmount = this.parsePositiveVndAmount(dto.amount, 'Số tiền điều chỉnh');
    const reason = dto.reason.trim();
    if (!reason) {
      throw new BadRequestException('Vui lòng nhập lý do điều chỉnh giao dịch');
    }

    return this.prisma.$transaction(async (tx) => {
      await acquireTxAdvisoryLock(tx, 'fund_balance', fundId);

      const fund = await this.requireManagedFundInTx(tx, user, clanId, fundId);
      const original = await tx.fundTransaction.findUnique({
        where: { id: transactionId },
        include: { financialVouchers: true },
      });
      if (!original || original.fundId !== fund.id) {
        throw new NotFoundException('Không tìm thấy giao dịch quỹ');
      }

      if (original.reversesId !== null) {
        throw new BadRequestException(
          'Không thể điều chỉnh trực tiếp một bút toán đảo; hãy lập giao dịch mới nếu cần',
        );
      }

      const nextDescription =
        dto.description !== undefined ? dto.description.trim() : original.description;
      if (!nextDescription) {
        throw new BadRequestException('Nội dung bút toán thay thế không được để trống');
      }
      const nextOccurredAt = dto.occurredAt
        ? this.parseAndValidateOccurredAt(dto.occurredAt, 'Thời điểm phát sinh')
        : original.occurredAt;

      const deterministicRevId = idempotencyKey
        ? deriveDeterministicUuid('fund_adjust_rev', `${fund.id}:${original.id}:${idempotencyKey}`)
        : undefined;
      const deterministicRepId = idempotencyKey
        ? deriveDeterministicUuid('fund_adjust_rep', `${fund.id}:${original.id}:${idempotencyKey}`)
        : undefined;

      const existingReversal = await tx.fundTransaction.findFirst({
        where: { fundId: fund.id, reversesId: original.id },
        include: { financialVouchers: true },
      });

      if (existingReversal) {
        if (deterministicRevId && deterministicRepId && existingReversal.id === deterministicRevId) {
          const existingReplacement = await tx.fundTransaction.findUnique({
            where: { id: deterministicRepId },
            include: { financialVouchers: true },
          });
          if (existingReplacement) {
            if (
              toVndBigInt(existingReplacement.amount) !== newAmount ||
              existingReplacement.description !== nextDescription
            ) {
              throw new ConflictException(
                'Idempotency-Key đã được sử dụng cho một lần điều chỉnh khác',
              );
            }
            const balance = await this.computeFundBalanceInTx(tx, fund.id, fund);
            return {
              originalTransaction: this.toTransactionView(original, existingReversal.id),
              reversalTransaction: this.toTransactionView(existingReversal, null),
              replacementTransaction: this.toTransactionView(existingReplacement, null),
              balance,
              idempotentReplay: true,
            };
          }
        }
        throw new ConflictException('Giao dịch này đã được đảo hoặc điều chỉnh trước đó');
      }

      const resolvedVouchers: ResolvedVoucherPayload[] = dto.vouchers
        ? await this.resolveVouchersInTx(tx, user, clanId, dto.vouchers)
        : original.financialVouchers.map((v) => ({
            fileName: v.fileName,
            fileType: v.fileType,
            fileSize: v.fileSize,
            storageUrl: v.storageUrl,
          }));

      if (original.type === TransactionType.EXPENSE && resolvedVouchers.length === 0) {
        throw new BadRequestException(
          'Bút toán chi thay thế bắt buộc phải có ít nhất 1 chứng từ đính kèm',
        );
      }

      const balanceBefore = await this.computeFundBalanceInTx(tx, fund.id, fund);
      const currentBalance = BigInt(balanceBefore.currentBalance);
      const originalAmount = toVndBigInt(original.amount);

      const projectedBalance =
        original.type === TransactionType.EXPENSE
          ? currentBalance + originalAmount - newAmount
          : currentBalance - originalAmount + newAmount;

      if (projectedBalance < 0n) {
        const maxAllowed =
          original.type === TransactionType.EXPENSE
            ? currentBalance + originalAmount
            : currentBalance;
        throw new BadRequestException(
          original.type === TransactionType.EXPENSE
            ? `Số tiền chi mới (${newAmount.toString()} VND) vượt quá số dư khả dụng sau khi hoàn giao dịch cũ (${maxAllowed.toString()} VND)`
            : `Điều chỉnh giảm khoản thu từ ${originalAmount.toString()} VND xuống ${newAmount.toString()} VND sẽ khiến số dư quỹ bị âm`,
        );
      }

      const reversalType =
        original.type === TransactionType.EXPENSE
          ? TransactionType.INCOME
          : TransactionType.EXPENSE;
      const now = new Date();

      const reversal = await tx.fundTransaction.create({
        data: {
          ...(deterministicRevId ? { id: deterministicRevId } : {}),
          fundId: fund.id,
          type: reversalType,
          amount: new Prisma.Decimal(originalAmount.toString()),
          occurredAt: now,
          description: `[Đảo để điều chỉnh] ${reason}`,
          contributionRequestId: null,
          reversesId: original.id,
          createdById: user.id,
        },
        include: { financialVouchers: true },
      });

      const replacement = await tx.fundTransaction.create({
        data: {
          ...(deterministicRepId ? { id: deterministicRepId } : {}),
          fundId: fund.id,
          type: original.type,
          amount: new Prisma.Decimal(newAmount.toString()),
          occurredAt: nextOccurredAt,
          description: nextDescription,
          contributionRequestId: null,
          reversesId: null,
          adjustmentOfId: original.id,
          createdById: user.id,
          ...(resolvedVouchers.length > 0
            ? {
                financialVouchers: {
                  create: resolvedVouchers.map((v) => ({
                    fileName: v.fileName,
                    fileType: v.fileType,
                    fileSize: v.fileSize,
                    storageUrl: v.storageUrl,
                  })),
                },
              }
            : {}),
        },
        include: { financialVouchers: true },
      });

      const balanceAfter = await this.computeFundBalanceInTx(tx, fund.id, fund);

      await this.audit.log({
        actorId: user.id,
        action: 'ADJUST_FUND_TRANSACTION',
        entityType: AUDIT_ENTITY_TYPES.FUND_TRANSACTION,
        entityId: replacement.id,
        before: {
          clanId: fund.clanId,
          branchId: fund.branchId,
          fundId: fund.id,
          originalTransactionId: original.id,
          type: original.type,
          amount: originalAmount.toString(),
          description: original.description,
          currentBalance: balanceBefore.currentBalance,
        },
        after: {
          clanId: fund.clanId,
          branchId: fund.branchId,
          fundId: fund.id,
          fundScope: fund.scope,
          originalTransactionId: original.id,
          reversalTransactionId: reversal.id,
          replacementTransactionId: replacement.id,
          type: replacement.type,
          amount: newAmount.toString(),
          description: replacement.description,
          voucherIds: replacement.financialVouchers.map((v) => v.id),
          balanceBefore: balanceBefore.currentBalance,
          balanceAfter: balanceAfter.currentBalance,
          ...(idempotencyKey ? { idempotencyKey } : {}),
        },
        reason,
        tx,
      });

      return {
        originalTransaction: this.toTransactionView(original, reversal.id),
        reversalTransaction: this.toTransactionView(reversal, null),
        replacementTransaction: this.toTransactionView(replacement, null),
        balance: balanceAfter,
        idempotentReplay: false,
      };
    });
  }

  /**
   * Xem chi tiết một giao dịch quỹ kèm chứng từ và thông tin bút toán đảo liên quan (đúng phạm vi xem quỹ).
   */
  async getTransactionDetail(
    user: AuthUser,
    fundId: string,
    transactionId: string,
  ): Promise<TransactionDetailDto> {
    const viewer = await this.resolveViewerContext(user);
    const fund = await this.requireViewableFund(viewer, fundId);

    const txRow = await this.prisma.fundTransaction.findUnique({
      where: { id: transactionId },
      include: { financialVouchers: true },
    });
    if (!txRow || txRow.fundId !== fund.id) {
      throw new NotFoundException('Không tìm thấy giao dịch quỹ');
    }

    const [reversedTx, reversedByTx] = await Promise.all([
      txRow.reversesId
        ? this.prisma.fundTransaction.findUnique({
            where: { id: txRow.reversesId },
            include: { financialVouchers: true },
          })
        : Promise.resolve(null),
      this.prisma.fundTransaction.findFirst({
        where: { fundId: fund.id, reversesId: txRow.id },
        include: { financialVouchers: true },
      }),
    ]);

    const base = this.toTransactionView(txRow, reversedByTx?.id ?? null);
    return {
      ...base,
      fund: {
        id: fund.id,
        clanId: fund.clanId,
        branchId: fund.branchId,
        scope: fund.scope,
        name: fund.name,
      },
      reversedTransaction: reversedTx ? this.toTransactionView(reversedTx, txRow.id) : null,
      reversedByTransaction: reversedByTx ? this.toTransactionView(reversedByTx, null) : null,
    };
  }

  /**
   * Xem lịch sử đảo / điều chỉnh liên quan tới một giao dịch quỹ (phục vụ màn hình F1-15).
   */
  async getTransactionAdjustmentHistory(
    user: AuthUser,
    fundId: string,
    transactionId: string,
  ): Promise<TransactionAdjustmentHistoryDto> {
    const viewer = await this.resolveViewerContext(user);
    const fund = await this.requireViewableFund(viewer, fundId);

    const txRow = await this.prisma.fundTransaction.findUnique({
      where: { id: transactionId },
      include: { financialVouchers: true },
    });
    if (!txRow || txRow.fundId !== fund.id) {
      throw new NotFoundException('Không tìm thấy giao dịch quỹ');
    }

    const rootId = txRow.adjustmentOfId ?? txRow.reversesId ?? txRow.id;
    const related = await this.prisma.fundTransaction.findMany({
      where: {
        fundId: fund.id,
        OR: [{ id: rootId }, { reversesId: rootId }, { adjustmentOfId: rootId }],
      },
      include: { financialVouchers: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });

    const reversalOfRoot = related.find((r) => r.reversesId === rootId) ?? null;
    const items = related.map((r) =>
      this.toTransactionView(r, r.id === rootId ? (reversalOfRoot?.id ?? null) : null),
    );
    const balance = await this.getFundBalanceSummary(fund.id);

    return {
      fundId: fund.id,
      rootTransactionId: rootId,
      items,
      balance,
    };
  }

  /**
   * Cấp URL tải chứng từ ngắn hạn có kiểm tra phạm vi quyền xem quỹ (NFR-01 / B1-13).
   */
  async getVoucherDownloadUrl(
    user: AuthUser,
    fundId: string,
    transactionId: string,
    voucherId: string,
  ): Promise<VoucherDownloadResultDto> {
    const viewer = await this.resolveViewerContext(user);
    const fund = await this.requireViewableFund(viewer, fundId);

    const txRow = await this.prisma.fundTransaction.findUnique({
      where: { id: transactionId },
      include: { financialVouchers: true },
    });
    if (!txRow || txRow.fundId !== fund.id) {
      throw new NotFoundException('Không tìm thấy giao dịch quỹ');
    }

    const voucher = txRow.financialVouchers.find((v) => v.id === voucherId);
    if (!voucher) {
      throw new NotFoundException('Không tìm thấy chứng từ đính kèm giao dịch');
    }

    const mediaId = this.extractMediaId(voucher.storageUrl);
    if (mediaId && this.mediaService) {
      const asset = await this.prisma.mediaAsset.findUnique({ where: { id: mediaId } });
      const signed = await this.mediaService.resolveSignedUrls(asset);
      if (!signed) {
        throw new NotFoundException('Tệp chứng từ không còn khả dụng trên kho lưu trữ');
      }
      return {
        voucherId: voucher.id,
        fileName: voucher.fileName,
        fileType: voucher.fileType,
        url: signed.url,
        thumbnailUrl: signed.thumbnailUrl,
        expiresInSeconds: signed.expiresInSeconds,
      };
    }

    return {
      voucherId: voucher.id,
      fileName: voucher.fileName,
      fileType: voucher.fileType,
      url: voucher.storageUrl,
      thumbnailUrl: null,
      expiresInSeconds: null,
    };
  }

  // ───────── FUND LEDGER CONTRACT (DÙNG CHUNG B1-14 / B1-15 / B2-11 / B3-09 / B1-16) ─────────

  async computeFundBalanceInTx(
    tx: Prisma.TransactionClient,
    fundId: string,
    preloadedFund?: Fund,
  ): Promise<FundBalanceSummary> {
    const fund = preloadedFund ?? (await tx.fund.findUnique({ where: { id: fundId } }));
    if (!fund) {
      throw new NotFoundException('Không tìm thấy quỹ dòng họ');
    }

    const rows = await tx.fundTransaction.findMany({
      where: { fundId: fund.id },
      select: { id: true, type: true, amount: true, reversesId: true },
    });

    const computed = calculateFundBalanceFromRows(fund.openingBalance, rows);
    return {
      fundId: fund.id,
      clanId: fund.clanId,
      branchId: fund.branchId,
      scope: fund.scope,
      name: fund.name,
      currency: FUND_DEFAULT_CURRENCY,
      openingBalance: computed.openingBalance.toString(),
      totalIncome: computed.totalIncome.toString(),
      totalExpense: computed.totalExpense.toString(),
      netIncome: computed.netIncome.toString(),
      netExpense: computed.netExpense.toString(),
      currentBalance: computed.currentBalance.toString(),
      transactionCount: computed.transactionCount,
      reversedTransactionCount: computed.reversedTransactionCount,
    };
  }

  async getFundBalanceSummary(fundId: string): Promise<FundBalanceSummary> {
    return this.computeFundBalanceInTx(this.prisma, fundId);
  }

  // ───────── PRIVATE HELPERS ─────────

  private async resolveViewerContext(user: AuthUser): Promise<ViewerContext> {
    const clanId = resolveMemberClanId(this.policy, user);
    const profileId =
      user.profileId ?? user.profileLinks?.find((l) => l.clanId === clanId)?.profileId ?? null;
    const profile = profileId
      ? await this.prisma.memberProfile.findUnique({
          where: { id: profileId },
          select: { id: true, branchId: true },
        })
      : null;

    const isClanHead = this.policy.isClanHead(user, clanId);
    const managedBranchIds = user.roles
      .filter((r) => r.clanId === clanId && r.type === RoleType.BRANCH_HEAD && r.branchId)
      .map((r) => r.branchId!);
    const allowedBranchIds = Array.from(
      new Set([...(profile?.branchId ? [profile.branchId] : []), ...managedBranchIds]),
    );

    return { clanId, isClanHead, allowedBranchIds };
  }

  private async requireManagedFundInTx(
    tx: Prisma.TransactionClient,
    user: AuthUser,
    clanId: string,
    fundId: string,
  ): Promise<Fund> {
    const fund = await tx.fund.findUnique({ where: { id: fundId } });
    if (!fund || fund.clanId !== clanId) {
      throw new NotFoundException('Không tìm thấy quỹ trong dòng họ');
    }

    const effectiveBranchId = fund.scope === FundScope.CLAN ? null : fund.branchId;
    if (!this.policy.canManageFund(user, fund.clanId, effectiveBranchId)) {
      throw new ForbiddenException('Bạn không có quyền quản lý khoản chi và điều chỉnh quỹ này (BR-10)');
    }
    return fund;
  }

  private async requireViewableFund(viewer: ViewerContext, fundId: string): Promise<Fund> {
    const fund = await this.prisma.fund.findUnique({ where: { id: fundId } });
    if (!fund || fund.clanId !== viewer.clanId) {
      throw new NotFoundException('Không tìm thấy quỹ trong dòng họ');
    }

    if (
      fund.scope === FundScope.BRANCH &&
      fund.branchId &&
      !viewer.isClanHead &&
      !viewer.allowedBranchIds.includes(fund.branchId)
    ) {
      throw new ForbiddenException('Bạn không có quyền xem sổ quỹ và chứng từ của chi khác (NFR-01)');
    }
    return fund;
  }

  private resolveIdempotencyKey(headerKey?: string, bodyKey?: string): string | null {
    const h = headerKey?.trim() || undefined;
    const b = bodyKey?.trim() || undefined;
    if (h && b && h !== b) {
      throw new BadRequestException('Header Idempotency-Key và idempotencyKey trong body không khớp');
    }
    const key = h ?? b ?? null;
    if (key && !IDEMPOTENCY_KEY_REGEX.test(key)) {
      throw new BadRequestException(
        'Idempotency-Key không hợp lệ (chỉ gồm chữ cái, số và . _ : -, tối đa 128 ký tự)',
      );
    }
    return key;
  }

  private parsePositiveVndAmount(amount: number, label: string): bigint {
    if (typeof amount !== 'number' || !Number.isFinite(amount) || !Number.isInteger(amount)) {
      throw new BadRequestException(`${label} phải là số nguyên VND hợp lệ`);
    }
    if (amount <= 0) {
      throw new BadRequestException(`${label} phải lớn hơn 0`);
    }
    return BigInt(amount);
  }

  private parseAndValidateOccurredAt(raw: string, label: string): Date {
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException(`${label} không đúng định dạng ISO 8601`);
    }
    assertDateNotFutureVietnam(parsed, label);
    return parsed;
  }

  private async resolveVouchersInTx(
    tx: Prisma.TransactionClient,
    user: AuthUser,
    clanId: string,
    inputs: VoucherInputDto[],
  ): Promise<ResolvedVoucherPayload[]> {
    const resolved: ResolvedVoucherPayload[] = [];
    const seenUrls = new Set<string>();

    for (const input of inputs) {
      let item: ResolvedVoucherPayload;

      if (input.mediaId) {
        const asset = await tx.mediaAsset.findUnique({ where: { id: input.mediaId } });
        if (!asset || asset.status !== MediaStatus.READY) {
          throw new BadRequestException(
            `Tệp chứng từ media (${input.mediaId}) không tồn tại hoặc chưa hoàn tất tải lên`,
          );
        }
        if (asset.clanId && asset.clanId !== clanId) {
          throw new ForbiddenException('Không thể gắn tệp chứng từ thuộc dòng họ khác');
        }
        if (!asset.clanId && asset.uploaderId !== user.id) {
          throw new ForbiddenException('Bạn không có quyền sử dụng tệp chứng từ cá nhân của người khác');
        }
        if (!(ALLOWED_VOUCHER_MIMES as readonly string[]).includes(asset.mimeType)) {
          throw new BadRequestException(
            'Chứng từ chỉ chấp nhận định dạng ảnh (JPEG, PNG, WebP) hoặc PDF',
          );
        }
        if (asset.sizeBytes <= 0 || asset.sizeBytes > MAX_VOUCHER_SIZE_BYTES) {
          throw new BadRequestException('Kích thước tệp chứng từ vượt quá giới hạn 10MB');
        }
        item = {
          fileName: asset.fileName,
          fileType: asset.mimeType,
          fileSize: asset.sizeBytes,
          storageUrl: `${MEDIA_VOUCHER_URI_PREFIX}${asset.id}`,
        };
      } else {
        const fileName = input.fileName?.trim() ?? '';
        const fileType = input.fileType?.trim() ?? '';
        const storageUrl = input.storageUrl?.trim() ?? '';

        if (!fileName) {
          throw new BadRequestException('Tên tệp chứng từ không được để trống');
        }
        if (!(ALLOWED_VOUCHER_MIMES as readonly string[]).includes(fileType)) {
          throw new BadRequestException(
            'Định dạng chứng từ chỉ chấp nhận JPEG, PNG, WebP hoặc PDF',
          );
        }
        if (!storageUrl || UNSAFE_URI_SCHEME_REGEX.test(storageUrl) || storageUrl.includes('..')) {
          throw new BadRequestException('Đường dẫn lưu trữ chứng từ không hợp lệ');
        }
        if (
          input.fileSize !== undefined &&
          (!Number.isInteger(input.fileSize) ||
            input.fileSize <= 0 ||
            input.fileSize > MAX_VOUCHER_SIZE_BYTES)
        ) {
          throw new BadRequestException('Kích thước tệp chứng từ phải từ 1 byte đến 10MB');
        }
        item = {
          fileName,
          fileType,
          fileSize: input.fileSize ?? null,
          storageUrl,
        };
      }

      if (!seenUrls.has(item.storageUrl)) {
        seenUrls.add(item.storageUrl);
        resolved.push(item);
      }
    }

    return resolved;
  }

  private extractMediaId(storageUrl: string): string | null {
    if (!storageUrl.startsWith(MEDIA_VOUCHER_URI_PREFIX)) {
      return null;
    }
    const id = storageUrl.slice(MEDIA_VOUCHER_URI_PREFIX.length).trim();
    return id || null;
  }

  private toTransactionView(
    row: TransactionWithVouchers,
    reversedByTransactionId: string | null,
  ): FundTransactionViewDto {
    return {
      id: row.id,
      fundId: row.fundId,
      type: row.type,
      amount: toVndBigInt(row.amount).toString(),
      currency: FUND_DEFAULT_CURRENCY,
      occurredAt: row.occurredAt.toISOString(),
      description: row.description,
      contributionRequestId: row.contributionRequestId,
      reversesId: row.reversesId,
      isReversal: row.reversesId !== null,
      isReversed: reversedByTransactionId !== null,
      reversedByTransactionId,
      createdById: row.createdById,
      createdAt: row.createdAt.toISOString(),
      vouchers: (row.financialVouchers ?? []).map((v) => ({
        id: v.id,
        fileName: v.fileName,
        fileType: v.fileType,
        fileSize: v.fileSize,
        storageUrl: v.storageUrl,
        mediaId: this.extractMediaId(v.storageUrl),
        createdAt: v.createdAt.toISOString(),
      })),
    };
  }
}
