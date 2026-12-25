import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { Fund, FundScope, Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PaginatedResult } from '../common/pagination.dto';
import { isPrismaUniqueError } from '../genealogy/genealogy.helpers';
import { PrismaService } from '../prisma/prisma.service';
import { CreateFundDto, FundViewDto, ListFundsQueryDto, UpdateFundDto } from './dto';
import { FundAccessService } from './fund-access.service';
import { FundTotals, getFundTotals, toMoneyNumber } from './fund-ledger';

type FundRow = Fund & { branch: { name: string } | null };

const WITH_BRANCH = { branch: { select: { name: true } } } as const;
const DUPLICATE_CODE = 'Mã quỹ đã được dùng trong dòng họ';
const STALE_FUND = 'Quỹ đã được cập nhật bởi phiên làm việc khác, vui lòng tải lại trước khi lưu';

/** Quản lý quỹ toàn họ và quỹ chi (UC-28). Số dư luôn tính từ sổ, không nhập tay (BR-09). */
@Injectable()
export class FundService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: FundAccessService,
    private readonly audit: AuditService,
  ) {}

  async createFund(user: AuthUser, dto: CreateFundDto): Promise<FundViewDto> {
    const viewer = await this.access.resolveViewer(user);
    const branchId = dto.branchId ?? null;
    if (dto.scope === FundScope.CLAN && branchId) {
      throw new BadRequestException('Quỹ toàn họ không được gán chi');
    }
    if (dto.scope === FundScope.BRANCH) {
      if (!branchId) throw new BadRequestException('Vui lòng chọn chi cho quỹ chi');
      const branch = await this.prisma.branch.findFirst({
        where: { id: branchId, clanId: viewer.clanId },
        select: { id: true },
      });
      if (!branch) throw new BadRequestException('Chi được chọn không tồn tại trong dòng họ');
    }
    await this.access.assertCanManage(user, { clanId: viewer.clanId, branchId }, 'CREATE_FUND');

    const fund = await this.rejectDuplicateCode(() =>
      this.prisma.$transaction(async (tx) => {
        const row = await tx.fund.create({
          data: {
            clanId: viewer.clanId,
            branchId,
            scope: dto.scope,
            code: dto.code,
            name: dto.name,
            purpose: dto.purpose,
          },
          include: WITH_BRANCH,
        });
        await this.audit.log({
          actorId: user.id,
          action: 'CREATE_FUND',
          entityType: 'FUND',
          entityId: row.id,
          after: this.auditView(row),
          tx,
        });
        return row;
      }),
    );
    return this.toView(user, fund);
  }

  async updateFund(user: AuthUser, fundId: string, dto: UpdateFundDto): Promise<FundViewDto> {
    const viewer = await this.access.resolveViewer(user);
    const scope = await this.prisma.fund.findUnique({ where: { id: fundId } });
    await this.access.assertCanOperate(user, viewer, scope, 'UPDATE_FUND');

    const fund = await this.rejectDuplicateCode(() =>
      this.prisma.$transaction(async (tx) => {
        const before = await tx.fund.findUniqueOrThrow({ where: { id: fundId } });
        const updated = await tx.fund.updateMany({
          where: { id: fundId, version: dto.expectedVersion },
          data: {
            code: dto.code ?? undefined,
            name: dto.name ?? undefined,
            purpose: dto.purpose ?? undefined,
            version: { increment: 1 },
          },
        });
        if (updated.count === 0) throw new ConflictException(STALE_FUND);
        const row = await tx.fund.findUniqueOrThrow({
          where: { id: fundId },
          include: WITH_BRANCH,
        });
        await this.audit.log({
          actorId: user.id,
          action: 'UPDATE_FUND',
          entityType: 'FUND',
          entityId: fundId,
          before: this.auditView(before),
          after: this.auditView(row),
          tx,
        });
        return row;
      }),
    );
    return this.toView(user, fund);
  }

  async listFunds(user: AuthUser, query: ListFundsQueryDto): Promise<PaginatedResult<FundViewDto>> {
    const viewer = await this.access.resolveViewer(user);
    const limit = query.limit ?? 20;
    const visibleFilter = this.access.visibleWhere(viewer);

    let cursorFilter: Prisma.FundWhereInput | undefined;
    if (query.cursor) {
      const trimmedCursor = query.cursor.trim();
      const cursorRow = await this.prisma.fund.findFirst({
        where: { AND: [visibleFilter, { id: trimmedCursor }] },
        select: { id: true, createdAt: true },
      });
      if (!cursorRow) {
        throw new BadRequestException(
          'Con trỏ phân trang không hợp lệ hoặc ngoài phạm vi được xem',
        );
      }
      cursorFilter = {
        OR: [
          { createdAt: { lt: cursorRow.createdAt } },
          { createdAt: cursorRow.createdAt, id: { lt: cursorRow.id } },
        ],
      };
    }

    const rows = await this.prisma.fund.findMany({
      where: {
        AND: [
          visibleFilter,
          { scope: query.scope, branchId: query.branchId },
          ...(cursorFilter ? [cursorFilter] : []),
        ],
      },
      include: WITH_BRANCH,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const page = rows.slice(0, limit);
    const totals = await getFundTotals(this.prisma, page);
    return {
      items: page.map((row) => this.mapView(user, row, totals.get(row.id)!)),
      nextCursor: rows.length > limit ? page[page.length - 1].id : null,
    };
  }

  async getFund(user: AuthUser, fundId: string): Promise<FundViewDto> {
    const viewer = await this.access.resolveViewer(user);
    const fund = await this.prisma.fund.findUnique({
      where: { id: fundId },
      include: WITH_BRANCH,
    });
    this.access.assertCanView(viewer, fund);
    return this.toView(user, fund as FundRow);
  }

  private async rejectDuplicateCode<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (isPrismaUniqueError(error)) throw new ConflictException(DUPLICATE_CODE);
      throw error;
    }
  }

  private auditView(fund: Fund) {
    const { id, clanId, branchId, scope, code, name, purpose, version } = fund;
    return { id, clanId, branchId, scope, code, name, purpose, version };
  }

  private async toView(user: AuthUser, fund: FundRow): Promise<FundViewDto> {
    const totals = await getFundTotals(this.prisma, [fund]);
    return this.mapView(user, fund, totals.get(fund.id)!);
  }

  private mapView(user: AuthUser, fund: FundRow, totals: FundTotals): FundViewDto {
    return {
      id: fund.id,
      code: fund.code,
      name: fund.name,
      purpose: fund.purpose,
      scope: fund.scope,
      branchId: fund.branchId,
      branchName: fund.branch?.name ?? null,
      currency: 'VND',
      balance: toMoneyNumber(totals.balance),
      openingBalance: toMoneyNumber(totals.openingBalance),
      totalIncome: toMoneyNumber(totals.totalIncome),
      totalExpense: toMoneyNumber(totals.totalExpense),
      version: fund.version,
      canManage: this.access.canManage(user, fund),
    };
  }
}
