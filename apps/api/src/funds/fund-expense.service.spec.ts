import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  FinancialVoucher,
  Fund,
  FundScope,
  FundTransaction,
  MediaAsset,
  MediaKind,
  MediaStatus,
  Prisma,
  RoleType,
  TransactionType,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { MediaService } from '../media/media.service';
import { PrismaService } from '../prisma/prisma.service';
import { FundExpenseService } from './fund-expense.service';

const CLAN_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_CLAN_ID = '99999999-9999-4999-8999-999999999999';
const BRANCH_A_ID = '22222222-2222-4222-8222-222222222221';
const BRANCH_B_ID = '22222222-2222-4222-8222-222222222222';
const CLAN_FUND_ID = '33333333-3333-4333-8333-333333333331';
const BRANCH_A_FUND_ID = '33333333-3333-4333-8333-333333333332';
const MEDIA_VOUCHER_ID = '44444444-4444-4444-8444-444444444441';

function makeUser(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    id: 'acc-clan-head',
    profileId: 'prof-clan-head',
    clanId: CLAN_ID,
    profileLinks: [{ clanId: CLAN_ID, profileId: 'prof-clan-head' }],
    roles: [{ type: RoleType.CLAN_HEAD, clanId: CLAN_ID, branchId: null }],
    ...overrides,
  };
}

function makeInMemoryFundPrisma() {
  const funds = new Map<string, Fund>([
    [
      CLAN_FUND_ID,
      {
        id: CLAN_FUND_ID,
        clanId: CLAN_ID,
        branchId: null,
        scope: FundScope.CLAN,
        name: 'Quỹ Khuyến học Toàn họ',
        openingBalance: new Prisma.Decimal('15000000'),
      },
    ],
    [
      BRANCH_A_FUND_ID,
      {
        id: BRANCH_A_FUND_ID,
        clanId: CLAN_ID,
        branchId: BRANCH_A_ID,
        scope: FundScope.BRANCH,
        name: 'Quỹ Chi Trưởng',
        openingBalance: new Prisma.Decimal('10000000'),
      },
    ],
  ]);

  const profiles = new Map<string, { id: string; branchId: string | null }>([
    ['prof-clan-head', { id: 'prof-clan-head', branchId: BRANCH_A_ID }],
    ['prof-bh-a', { id: 'prof-bh-a', branchId: BRANCH_A_ID }],
    ['prof-bh-b', { id: 'prof-bh-b', branchId: BRANCH_B_ID }],
    ['prof-member-a', { id: 'prof-member-a', branchId: BRANCH_A_ID }],
    ['prof-member-b', { id: 'prof-member-b', branchId: BRANCH_B_ID }],
  ]);

  const mediaAssets = new Map<string, MediaAsset>([
    [
      MEDIA_VOUCHER_ID,
      {
        id: MEDIA_VOUCHER_ID,
        clanId: CLAN_ID,
        uploaderId: 'acc-clan-head',
        kind: MediaKind.IMAGE,
        status: MediaStatus.READY,
        storageKey: `clans/${CLAN_ID}/2026-10/${MEDIA_VOUCHER_ID}.jpg`,
        thumbnailKey: `clans/${CLAN_ID}/2026-10/${MEDIA_VOUCHER_ID}.thumb.webp`,
        fileName: 'bien-lai-gio-to.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 320_000,
        width: 1200,
        height: 900,
        durationSec: null,
        createdAt: new Date('2026-10-01T08:00:00.000Z'),
        updatedAt: new Date('2026-10-01T08:00:00.000Z'),
      },
    ],
  ]);

  const transactions: FundTransaction[] = [];
  const vouchers: FinancialVoucher[] = [];
  const auditLogs: Array<Record<string, unknown>> = [];

  let lockChain = Promise.resolve();
  let tick = 1_700_000_000_000;
  const nextDate = () => new Date((tick += 1000));

  const attachVouchers = (tx: FundTransaction, include?: any) => ({
    ...tx,
    ...(include?.financialVouchers
      ? { financialVouchers: vouchers.filter((v) => v.fundTransactionId === tx.id).map((v) => ({ ...v })) }
      : {}),
  });

  const txClient: any = {
    fund: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
        const f = funds.get(where.id);
        return f ? { ...f } : null;
      }),
    },
    memberProfile: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => profiles.get(where.id) ?? null),
    },
    mediaAsset: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
        const a = mediaAssets.get(where.id);
        return a ? { ...a } : null;
      }),
    },
    fundTransaction: {
      create: jest.fn(async ({ data, include }: { data: any; include?: any }) => {
        const id = data.id ?? randomUUID();
        if (transactions.some((t) => t.id === id)) {
          throw new Error(`Unique constraint failed on FundTransaction.id=${id}`);
        }
        const row: FundTransaction = {
          id,
          fundId: data.fundId,
          type: data.type,
          amount:
            data.amount instanceof Prisma.Decimal
              ? data.amount
              : new Prisma.Decimal(String(data.amount)),
          occurredAt: data.occurredAt,
          description: data.description,
          contributionRequestId: data.contributionRequestId ?? null,
          reversesId: data.reversesId ?? null,
          adjustmentOfId: data.adjustmentOfId ?? null,
          createdById: data.createdById,
          createdAt: nextDate(),
        };
        transactions.push(row);

        const createdVouchers: FinancialVoucher[] = [];
        if (data.financialVouchers?.create) {
          for (const v of data.financialVouchers.create) {
            const voucher: FinancialVoucher = {
              id: randomUUID(),
              fundTransactionId: row.id,
              contributionRequestId: null,
              fileName: v.fileName,
              fileType: v.fileType,
              fileSize: v.fileSize ?? null,
              storageUrl: v.storageUrl,
              createdAt: nextDate(),
            };
            vouchers.push(voucher);
            createdVouchers.push(voucher);
          }
        }
        return attachVouchers(row, include);
      }),
      findUnique: jest.fn(async ({ where, include }: { where: { id: string }; include?: any }) => {
        const found = transactions.find((t) => t.id === where.id);
        return found ? attachVouchers(found, include) : null;
      }),
      findFirst: jest.fn(async ({ where, include }: { where: any; include?: any }) => {
        const found = transactions.find(
          (t) =>
            (!where.fundId || t.fundId === where.fundId) &&
            (where.reversesId === undefined || t.reversesId === where.reversesId),
        );
        return found ? attachVouchers(found, include) : null;
      }),
      findMany: jest.fn(async ({ where, include }: { where: any; include?: any }) => {
        const list = transactions
          .filter((t) => {
            if (where.fundId && t.fundId !== where.fundId) return false;
            if (where.OR) {
              return where.OR.some(
                (cond: any) =>
                  (cond.id !== undefined && t.id === cond.id) ||
                  (cond.reversesId !== undefined && t.reversesId === cond.reversesId) ||
                  (cond.adjustmentOfId !== undefined && t.adjustmentOfId === cond.adjustmentOfId),
              );
            }
            return true;
          })
          .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
        return list.map((t) => attachVouchers(t, include));
      }),
      update: jest.fn(),
      updateMany: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn(),
    },
    $transaction: jest.fn(async (cb: (tx: any) => Promise<any>) => {
      const run = async () => {
        const txBackup = transactions.map((t) => ({ ...t }));
        const voucherBackup = vouchers.map((v) => ({ ...v }));
        const auditBackup = [...auditLogs];
        try {
          return await cb(txClient);
        } catch (err) {
          transactions.length = 0;
          transactions.push(...txBackup);
          vouchers.length = 0;
          vouchers.push(...voucherBackup);
          auditLogs.length = 0;
          auditLogs.push(...auditBackup);
          throw err;
        }
      };
      const result = lockChain.then(run, run);
      lockChain = result.then(
        () => undefined,
        () => undefined,
      );
      return result;
    }),
  };

  const auditService = {
    log: jest.fn(async (entry: Record<string, unknown>) => {
      auditLogs.push(entry);
    }),
  };

  const mediaService = {
    resolveSignedUrls: jest.fn(async (asset: MediaAsset | null) =>
      asset && asset.status === MediaStatus.READY
        ? {
            url: `https://minio.local/signed/${asset.storageKey}`,
            thumbnailUrl: asset.thumbnailKey
              ? `https://minio.local/signed/${asset.thumbnailKey}`
              : null,
            expiresInSeconds: 1800,
          }
        : null,
    ),
  };

  return { prisma: txClient, funds, mediaAssets, transactions, vouchers, auditLogs, auditService, mediaService };
}

describe('FundExpenseService (B2-11 / UC-32)', () => {
  let state: ReturnType<typeof makeInMemoryFundPrisma>;
  let service: FundExpenseService;

  const clanHead = makeUser();
  const branchHeadA = makeUser({
    id: 'acc-bh-a',
    profileId: 'prof-bh-a',
    roles: [{ type: RoleType.BRANCH_HEAD, clanId: CLAN_ID, branchId: BRANCH_A_ID }],
  });
  const branchHeadB = makeUser({
    id: 'acc-bh-b',
    profileId: 'prof-bh-b',
    roles: [{ type: RoleType.BRANCH_HEAD, clanId: CLAN_ID, branchId: BRANCH_B_ID }],
  });
  const memberA = makeUser({ id: 'acc-member-a', profileId: 'prof-member-a', roles: [] });
  const memberB = makeUser({ id: 'acc-member-b', profileId: 'prof-member-b', roles: [] });
  const techSupport = makeUser({
    id: 'acc-tech',
    profileId: null,
    clanId: null,
    profileLinks: [],
    roles: [{ type: RoleType.TECH_SUPPORT, clanId: CLAN_ID, branchId: null }],
  });

  const sampleVoucher = {
    fileName: 'hoa-don-01.pdf',
    fileType: 'application/pdf',
    fileSize: 120_000,
    storageUrl: `clans/${CLAN_ID}/vouchers/hoa-don-01.pdf`,
  };

  beforeEach(() => {
    state = makeInMemoryFundPrisma();
    service = new FundExpenseService(
      state.prisma as unknown as PrismaService,
      new PolicyService(),
      state.auditService as unknown as AuditService,
      state.mediaService as unknown as MediaService,
    );
  });

  it('kiểm soát phân quyền quản lý quỹ theo BR-10 (Trưởng họ / Trưởng chi / Thành viên / KTV) và kiểm tra chứng từ chặt chẽ', async () => {
    // 1. Thành viên thường & KTV không được ghi chi -> 403
    await expect(
      service.recordExpense(memberA, CLAN_FUND_ID, {
        amount: 500_000,
        occurredAt: '2026-10-10T08:00:00.000Z',
        description: 'Chi trái phép',
        vouchers: [sampleVoucher],
      }),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      service.recordExpense(techSupport, CLAN_FUND_ID, {
        amount: 500_000,
        occurredAt: '2026-10-10T08:00:00.000Z',
        description: 'KTV chi trái phép',
        vouchers: [sampleVoucher],
      }),
    ).rejects.toThrow(ForbiddenException);

    // 2. Trưởng chi A KHÔNG được ghi chi quỹ Toàn họ hoặc quỹ chi khác -> 403
    await expect(
      service.recordExpense(branchHeadA, CLAN_FUND_ID, {
        amount: 500_000,
        occurredAt: '2026-10-10T08:00:00.000Z',
        description: 'Trưởng chi chi quỹ toàn họ',
        vouchers: [sampleVoucher],
      }),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      service.recordExpense(branchHeadB, BRANCH_A_FUND_ID, {
        amount: 500_000,
        occurredAt: '2026-10-10T08:00:00.000Z',
        description: 'Trưởng chi B chi quỹ Chi A',
        vouchers: [sampleVoucher],
      }),
    ).rejects.toThrow(ForbiddenException);

    // 3. Chặn thiếu chứng từ, MIME nguy hiểm, URL javascript:, ngày tương lai
    await expect(
      service.recordExpense(branchHeadA, BRANCH_A_FUND_ID, {
        amount: 500_000,
        occurredAt: '2026-10-10T08:00:00.000Z',
        description: 'Thiếu chứng từ',
        vouchers: [],
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.recordExpense(branchHeadA, BRANCH_A_FUND_ID, {
        amount: 500_000,
        occurredAt: '2026-10-10T08:00:00.000Z',
        description: 'URL nguy hiểm',
        vouchers: [{ ...sampleVoucher, storageUrl: 'javascript:alert(1)' }],
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.recordExpense(branchHeadA, BRANCH_A_FUND_ID, {
        amount: 500_000,
        occurredAt: '2099-01-01T08:00:00.000Z',
        description: 'Ngày tương lai',
        vouchers: [sampleVoucher],
      }),
    ).rejects.toThrow(BadRequestException);

    // 4. Chặn gắn MediaAsset thuộc dòng họ khác -> 403
    state.mediaAssets.set('other-clan-media', {
      ...state.mediaAssets.get(MEDIA_VOUCHER_ID)!,
      id: 'other-clan-media',
      clanId: OTHER_CLAN_ID,
    });
    await expect(
      service.recordExpense(clanHead, CLAN_FUND_ID, {
        amount: 500_000,
        occurredAt: '2026-10-10T08:00:00.000Z',
        description: 'Dùng ảnh dòng họ khác',
        vouchers: [{ mediaId: 'other-clan-media' }],
      }),
    ).rejects.toThrow(ForbiddenException);

    // 5. Trưởng chi A ghi chi hợp lệ trên Quỹ Chi Trưởng kèm MediaAsset READY
    const res = await service.recordExpense(branchHeadA, BRANCH_A_FUND_ID, {
      amount: 1_500_000,
      occurredAt: '2026-10-10T08:00:00.000Z',
      description: 'Chi dâng hương Chi Trưởng',
      vouchers: [{ mediaId: MEDIA_VOUCHER_ID }],
    });
    expect(res.idempotentReplay).toBe(false);
    expect(res.transaction.amount).toBe('1500000');
    expect(res.transaction.vouchers[0]).toMatchObject({
      fileName: 'bien-lai-gio-to.jpg',
      mediaId: MEDIA_VOUCHER_ID,
    });
    expect(res.balance.currentBalance).toBe('8500000');
    expect(state.auditLogs).toHaveLength(1);
    expect(state.auditLogs[0]).toMatchObject({
      action: 'CREATE_FUND_EXPENSE',
      entityType: 'FUND_TRANSACTION',
      entityId: res.transaction.id,
    });

    // 6. Tải chứng từ: Thành viên Chi A được cấp signed URL; Thành viên Chi B bị chặn 403
    const download = await service.getVoucherDownloadUrl(
      memberA,
      BRANCH_A_FUND_ID,
      res.transaction.id,
      res.transaction.vouchers[0].id,
    );
    expect(download.url).toContain('https://minio.local/signed/');
    expect(download.expiresInSeconds).toBe(1800);

    await expect(
      service.getVoucherDownloadUrl(
        memberB,
        BRANCH_A_FUND_ID,
        res.transaction.id,
        res.transaction.vouchers[0].id,
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('chống trừ tiền hai lần khi retry với Idempotency-Key và báo 409 khi tái sử dụng key với payload khác', async () => {
    const first = await service.recordExpense(
      clanHead,
      CLAN_FUND_ID,
      {
        amount: 3_000_000,
        occurredAt: '2026-10-12T09:00:00.000Z',
        description: 'Chi trao học bổng năm 2026',
        vouchers: [sampleVoucher],
      },
      'retry-key-hoc-bong-01',
    );
    expect(first.idempotentReplay).toBe(false);
    expect(first.balance.currentBalance).toBe('12000000');
    expect(state.transactions).toHaveLength(1);

    // Retry lần 2 với cùng Idempotency-Key -> trả lại giao dịch cũ, KHÔNG trừ tiền lần 2, KHÔNG ghi thêm audit
    const replay = await service.recordExpense(
      clanHead,
      CLAN_FUND_ID,
      {
        amount: 3_000_000,
        occurredAt: '2026-10-12T09:00:00.000Z',
        description: 'Chi trao học bổng năm 2026',
        vouchers: [sampleVoucher],
      },
      'retry-key-hoc-bong-01',
    );
    expect(replay.idempotentReplay).toBe(true);
    expect(replay.transaction.id).toBe(first.transaction.id);
    expect(replay.balance.currentBalance).toBe('12000000');
    expect(state.transactions).toHaveLength(1);
    expect(state.vouchers).toHaveLength(1);
    expect(state.auditLogs).toHaveLength(1);

    // Tái sử dụng cùng Idempotency-Key nhưng đổi số tiền -> 409 Conflict
    await expect(
      service.recordExpense(
        clanHead,
        CLAN_FUND_ID,
        {
          amount: 4_000_000,
          occurredAt: '2026-10-12T09:00:00.000Z',
          description: 'Chi trao học bổng năm 2026',
          vouchers: [sampleVoucher],
        },
        'retry-key-hoc-bong-01',
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('hai khoản chi đồng thời tranh chấp số dư quỹ (15M): đúng 1 khoản thành công (10M), 1 khoản bị chặn vượt số dư và số dư không bao giờ âm', async () => {
    const results = await Promise.allSettled([
      service.recordExpense(clanHead, CLAN_FUND_ID, {
        amount: 10_000_000,
        occurredAt: '2026-10-14T08:00:00.000Z',
        description: 'Khoản chi đồng thời #1',
        vouchers: [sampleVoucher],
      }),
      service.recordExpense(clanHead, CLAN_FUND_ID, {
        amount: 10_000_000,
        occurredAt: '2026-10-14T08:00:00.000Z',
        description: 'Khoản chi đồng thời #2',
        vouchers: [sampleVoucher],
      }),
    ]);

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
    expect((results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason).toBeInstanceOf(
      BadRequestException,
    );

    const summary = await service.getFundBalanceSummary(CLAN_FUND_ID);
    expect(summary.currentBalance).toBe('5000000');
    expect(state.transactions).toHaveLength(1);
  });

  it('đảo giao dịch giữ lịch sử append-only (không xóa cứng), chặn đảo 2 lần (409), chặn đảo bút toán đảo (400) và kiểm số dư khi đảo khoản thu', async () => {
    // 1. Ghi 1 khoản chi 4M (15M -> 11M)
    const exp = await service.recordExpense(clanHead, CLAN_FUND_ID, {
      amount: 4_000_000,
      occurredAt: '2026-10-10T08:00:00.000Z',
      description: 'Chi sửa cổng từ đường',
      vouchers: [sampleVoucher],
    });
    expect(exp.balance.currentBalance).toBe('11000000');

    // 2. Đảo khoản chi -> tạo bút toán INCOME 4M với reversesId = exp.id, số dư về lại 15M
    const rev = await service.reverseTransaction(
      clanHead,
      CLAN_FUND_ID,
      exp.transaction.id,
      { reason: 'Hủy hóa đơn do nhập trùng' },
      'rev-key-01',
    );
    expect(rev.idempotentReplay).toBe(false);
    expect(rev.reversalTransaction.type).toBe(TransactionType.INCOME);
    expect(rev.reversalTransaction.reversesId).toBe(exp.transaction.id);
    expect(rev.balance.currentBalance).toBe('15000000');
    expect(rev.balance.netExpense).toBe('0');
    expect(rev.balance.reversedTransactionCount).toBe(1);
    // Tuyệt đối không gọi update/delete trên FundTransaction
    expect(state.prisma.fundTransaction.delete).not.toHaveBeenCalled();
    expect(state.prisma.fundTransaction.deleteMany).not.toHaveBeenCalled();
    expect(state.prisma.fundTransaction.update).not.toHaveBeenCalled();

    // Retry cùng Idempotency-Key -> replay an toàn
    const revReplay = await service.reverseTransaction(
      clanHead,
      CLAN_FUND_ID,
      exp.transaction.id,
      { reason: 'Hủy hóa đơn do nhập trùng' },
      'rev-key-01',
    );
    expect(revReplay.idempotentReplay).toBe(true);
    expect(revReplay.reversalTransaction.id).toBe(rev.reversalTransaction.id);

    // Đảo lần 2 không cùng key -> 409 Conflict
    await expect(
      service.reverseTransaction(clanHead, CLAN_FUND_ID, exp.transaction.id, {
        reason: 'Thử đảo lần 2',
      }),
    ).rejects.toThrow(ConflictException);

    // Chặn đảo chính bút toán đảo -> 400
    await expect(
      service.reverseTransaction(clanHead, CLAN_FUND_ID, rev.reversalTransaction.id, {
        reason: 'Thử đảo bút toán đảo',
      }),
    ).rejects.toThrow(BadRequestException);

    // 3. Xem chi tiết & lịch sử điều chỉnh của giao dịch gốc
    const detail = await service.getTransactionDetail(memberA, CLAN_FUND_ID, exp.transaction.id);
    expect(detail.isReversed).toBe(true);
    expect(detail.reversedByTransaction?.id).toBe(rev.reversalTransaction.id);

    const history = await service.getTransactionAdjustmentHistory(
      memberA,
      CLAN_FUND_ID,
      rev.reversalTransaction.id,
    );
    expect(history.rootTransactionId).toBe(exp.transaction.id);
    expect(history.items.map((i) => i.id)).toEqual([exp.transaction.id, rev.reversalTransaction.id]);

    // 4. Đảo khoản thu (INCOME 20M đã bị chi 10M, số dư còn 5M) -> bị chặn 400 vì sẽ gây âm quỹ
    const incomeTx: FundTransaction = {
      id: randomUUID(),
      fundId: CLAN_FUND_ID,
      type: TransactionType.INCOME,
      amount: new Prisma.Decimal('20000000'),
      occurredAt: new Date('2026-10-01T08:00:00.000Z'),
      description: 'Đóng góp đợt 1',
      contributionRequestId: null,
      reversesId: null,
      adjustmentOfId: null,
      createdById: clanHead.id,
      createdAt: new Date('2026-10-01T08:00:00.000Z'),
    };
    state.transactions.push(incomeTx); // balance = 15M + 20M = 35M
    await service.recordExpense(clanHead, CLAN_FUND_ID, {
      amount: 25_000_000,
      occurredAt: '2026-10-15T08:00:00.000Z',
      description: 'Chi xây sửa lớn',
      vouchers: [sampleVoucher],
    }); // balance = 10M < 20M
    await expect(
      service.reverseTransaction(clanHead, CLAN_FUND_ID, incomeTx.id, {
        reason: 'Thử đảo khoản thu đã chi',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('điều chỉnh giao dịch nguyên tử (adjustTransaction): rollback sạch nếu vượt số dư, kế thừa chứng từ gốc và hỗ trợ idempotency retry', async () => {
    // Quỹ Chi Trưởng có 10M; ghi chi 6M -> còn 4M
    const exp = await service.recordExpense(branchHeadA, BRANCH_A_FUND_ID, {
      amount: 6_000_000,
      occurredAt: '2026-10-11T08:00:00.000Z',
      description: 'Chi tổ chức giỗ Chi Trưởng',
      vouchers: [sampleVoucher],
    });
    expect(exp.balance.currentBalance).toBe('4000000');

    // Điều chỉnh lên 12M (> 4M + 6M = 10M) -> bị chặn 400 và rollback toàn bộ (giao dịch gốc CHƯA bị đảo!)
    await expect(
      service.adjustTransaction(branchHeadA, BRANCH_A_FUND_ID, exp.transaction.id, {
        amount: 12_000_000,
        reason: 'Thử điều chỉnh vượt số dư',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(state.transactions).toHaveLength(1);
    expect((await service.getFundBalanceSummary(BRANCH_A_FUND_ID)).currentBalance).toBe('4000000');

    // Điều chỉnh hợp lệ từ 6M xuống 4.5M (kế thừa chứng từ gốc tự động) -> số dư thành 5.5M
    const adj = await service.adjustTransaction(
      branchHeadA,
      BRANCH_A_FUND_ID,
      exp.transaction.id,
      {
        amount: 4_500_000,
        reason: 'Hóa đơn thực tế giảm còn 4.5 triệu',
      },
      'adj-key-01',
    );
    expect(adj.idempotentReplay).toBe(false);
    expect(adj.reversalTransaction.reversesId).toBe(exp.transaction.id);
    expect(adj.replacementTransaction.type).toBe(TransactionType.EXPENSE);
    expect(adj.replacementTransaction.amount).toBe('4500000');
    expect(state.transactions.find((t) => t.id === adj.replacementTransaction.id)?.adjustmentOfId).toBe(
      exp.transaction.id,
    );
    expect(adj.replacementTransaction.vouchers).toHaveLength(1);
    expect(adj.replacementTransaction.vouchers[0].fileName).toBe(sampleVoucher.fileName);
    expect(adj.balance.currentBalance).toBe('5500000');
    expect(adj.balance.netExpense).toBe('4500000');
    expect(state.transactions).toHaveLength(3); // gốc + đảo + thay thế

    const adjustmentHistory = await service.getTransactionAdjustmentHistory(
      branchHeadA,
      BRANCH_A_FUND_ID,
      exp.transaction.id,
    );
    expect(adjustmentHistory.rootTransactionId).toBe(exp.transaction.id);
    expect(adjustmentHistory.items.map((item) => item.id)).toEqual([
      exp.transaction.id,
      adj.reversalTransaction.id,
      adj.replacementTransaction.id,
    ]);

    // Retry cùng Idempotency-Key -> replay không tạo thêm bút toán
    const adjReplay = await service.adjustTransaction(
      branchHeadA,
      BRANCH_A_FUND_ID,
      exp.transaction.id,
      {
        amount: 4_500_000,
        reason: 'Hóa đơn thực tế giảm còn 4.5 triệu',
      },
      'adj-key-01',
    );
    expect(adjReplay.idempotentReplay).toBe(true);
    expect(adjReplay.replacementTransaction.id).toBe(adj.replacementTransaction.id);
    expect(state.transactions).toHaveLength(3);

    // Thành viên Chi B không được xem chi tiết hay lịch sử giao dịch Quỹ Chi A -> 403
    await expect(
      service.getTransactionDetail(memberB, BRANCH_A_FUND_ID, exp.transaction.id),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      service.getTransactionAdjustmentHistory(memberB, BRANCH_A_FUND_ID, exp.transaction.id),
    ).rejects.toThrow(ForbiddenException);

    // Không tìm thấy quỹ -> 404
    await expect(
      service.getTransactionDetail(clanHead, randomUUID(), exp.transaction.id),
    ).rejects.toThrow(NotFoundException);
  });
});
