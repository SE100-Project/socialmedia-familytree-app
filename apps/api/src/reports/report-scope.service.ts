import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuthUser } from '../auth/auth.guard';
import { FundAccessService } from '../funds/fund-access.service';
import { parseStrictIsoDate } from '../genealogy/genealogy.helpers';
import { PrismaService } from '../prisma/prisma.service';

export interface FundReportScope {
  clanId: string;
  /** Các quỹ được đưa vào báo cáo, luôn nằm trong quyền quản lý của người xem. */
  funds: Prisma.FundWhereInput;
}

export interface ReportPeriod {
  start?: Date;
  end?: Date;
}

/** Kỳ báo cáo theo ngày Việt Nam, tính cả ngày đầu và ngày cuối. */
export function parseReportPeriod(from?: string, to?: string): ReportPeriod {
  if (from) parseStrictIsoDate(from, 'Ngày đầu kỳ');
  if (to) parseStrictIsoDate(to, 'Ngày cuối kỳ');
  if (from && to && from > to) {
    throw new BadRequestException('Ngày đầu kỳ không được sau ngày cuối kỳ');
  }
  return {
    start: from ? new Date(`${from}T00:00:00.000+07:00`) : undefined,
    end: to ? new Date(`${to}T23:59:59.999+07:00`) : undefined,
  };
}

/**
 * Quyền xem báo cáo quỹ (UC-34, UC-35): chỉ Trưởng họ và Trưởng chi, trên quỹ mình quản lý.
 * Thành viên chỉ xem quỹ thì nhận 403 và bị ghi vết; quỹ không xem được trả 404 như mọi API quỹ.
 */
@Injectable()
export class ReportScopeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: FundAccessService,
  ) {}

  async resolveFunds(
    user: AuthUser,
    filter: { fundId?: string; campaignId?: string },
    action: string,
  ): Promise<FundReportScope> {
    const viewer = await this.access.resolveViewer(user);
    const { clanId } = viewer;

    if (filter.campaignId) {
      const campaign = await this.prisma.campaign.findUnique({
        where: { id: filter.campaignId },
        select: { fund: { select: { id: true, clanId: true, branchId: true } } },
      });
      await this.access.assertCanOperate(
        user,
        viewer,
        campaign?.fund,
        action,
        'Không tìm thấy đợt huy động',
      );
      if (filter.fundId && filter.fundId !== campaign!.fund.id) {
        throw new BadRequestException('Đợt huy động không thuộc quỹ đã chọn');
      }
      return { clanId, funds: { id: campaign!.fund.id } };
    }

    if (filter.fundId) {
      const fund = await this.prisma.fund.findUnique({
        where: { id: filter.fundId },
        select: { id: true, clanId: true, branchId: true },
      });
      await this.access.assertCanOperate(user, viewer, fund, action);
      return { clanId, funds: { id: filter.fundId } };
    }

    const managed = this.access.managedWhere(user, viewer);
    if (!managed) {
      await this.access.assertCanManage(user, { clanId, branchId: null }, action);
      throw new NotFoundException('Không tìm thấy quỹ');
    }
    return { clanId, funds: managed };
  }
}
