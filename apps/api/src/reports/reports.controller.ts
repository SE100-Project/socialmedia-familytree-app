import { Controller, Get, Query, Res, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { AuthUser, JwtAuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { ContributionReportService } from './contribution-report.service';
import {
  ContributionReportDto,
  ContributionReportItemsQueryDto,
  ContributionReportQueryDto,
  ExportContributionReportQueryDto,
  ExportFinancialReportQueryDto,
  FinancialReportDto,
  FinancialReportQueryDto,
} from './dto';
import { FinancialReportService } from './financial-report.service';
import { ReportFile } from './report-file';

/** Báo cáo chứa dữ liệu tài chính cá nhân nên không được lưu ở bộ nhớ đệm trung gian. */
function sendCsv(res: Response, file: ReportFile): string {
  res.set({
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${file.fileName}"`,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  return file.content;
}

@ApiTags('Báo cáo (UC-34, UC-35)')
@ApiBearerAuth()
@ApiResponse({ status: 403, description: 'Không quản lý quỹ này' })
@ApiResponse({ status: 404, description: 'Quỹ hoặc đợt không tồn tại hoặc ngoài phạm vi được xem' })
@UseGuards(JwtAuthGuard)
@Controller('reports')
export class ReportsController {
  constructor(
    private readonly financial: FinancialReportService,
    private readonly contributions: ContributionReportService,
  ) {}

  @Get('financial')
  @ApiOperation({ summary: 'UC-34. Tổng thu, tổng chi và số dư từng quỹ trong một kỳ' })
  @ApiOkResponse({ type: FinancialReportDto })
  getFinancialReport(@CurrentUser() user: AuthUser, @Query() query: FinancialReportQueryDto) {
    return this.financial.getReport(user, query);
  }

  @Get('financial/export')
  @ApiOperation({ summary: 'UC-34. Xuất báo cáo tài chính ra tệp CSV, ghi rõ kỳ và bộ lọc' })
  @ApiProduces('text/csv')
  async exportFinancialReport(
    @CurrentUser() user: AuthUser,
    @Query() query: ExportFinancialReportQueryDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    return sendCsv(res, await this.financial.exportCsv(user, query));
  }

  @Get('contributions')
  @ApiOperation({ summary: 'UC-35. Tổng đóng góp đã xác nhận theo từng cá nhân' })
  @ApiOkResponse({ type: ContributionReportDto })
  getContributionReport(
    @CurrentUser() user: AuthUser,
    @Query() query: ContributionReportQueryDto,
  ) {
    return this.contributions.getReport(user, query);
  }

  @Get('contributions/items')
  @ApiOperation({ summary: 'UC-35. Chi tiết từng khoản đóng góp để đối chiếu, có phân trang' })
  listContributionItems(
    @CurrentUser() user: AuthUser,
    @Query() query: ContributionReportItemsQueryDto,
  ) {
    return this.contributions.listItems(user, query);
  }

  @Get('contributions/export')
  @ApiOperation({ summary: 'UC-35. Xuất tổng hợp và chi tiết đóng góp ra tệp CSV' })
  @ApiProduces('text/csv')
  async exportContributionReport(
    @CurrentUser() user: AuthUser,
    @Query() query: ExportContributionReportQueryDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    return sendCsv(res, await this.contributions.exportCsv(user, query));
  }
}
