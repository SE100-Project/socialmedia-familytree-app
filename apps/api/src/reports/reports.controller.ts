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
  DemographicReportDto,
  DemographicReportQueryDto,
  ExportDemographicReportQueryDto,
} from './demographic-report.dto';
import { DemographicReportService } from './demographic-report.service';
import {
  ContributionReportDto,
  ContributionReportItemsQueryDto,
  ContributionReportQueryDto,
  ExportContributionReportQueryDto,
  ExportFinancialReportQueryDto,
  FinancialReportDto,
  FinancialReportQueryDto,
} from './dto';
import { EngagementReportDto, EngagementReportQueryDto } from './engagement-report.dto';
import { EngagementReportService } from './engagement-report.service';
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

@ApiTags('Báo cáo (UC-34, UC-35, UC-36, UC-38)')
@ApiBearerAuth()
@ApiResponse({ status: 403, description: 'Không có quyền xem báo cáo trong phạm vi này' })
@ApiResponse({ status: 404, description: 'Đối tượng không tồn tại hoặc ngoài phạm vi được xem' })
@UseGuards(JwtAuthGuard)
@Controller('reports')
export class ReportsController {
  constructor(
    private readonly financial: FinancialReportService,
    private readonly contributions: ContributionReportService,
    private readonly demographics: DemographicReportService,
    private readonly engagement: EngagementReportService,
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
  getContributionReport(@CurrentUser() user: AuthUser, @Query() query: ContributionReportQueryDto) {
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

  @Get('demographics')
  @ApiOperation({
    summary: 'UC-36. Báo cáo nhân khẩu và biến động mới sinh / mới kết hôn theo năm',
    description:
      'Chỉ Trưởng họ (toàn họ hoặc theo chi) và Trưởng chi (chi mình quản lý). Đếm hồ sơ thành viên chính thức kể cả chưa có tài khoản, tách riêng hồ sơ khuyết danh (REMOVED, BR-13) và các bản ghi thiếu ngày sinh/ngày kết hôn.',
  })
  @ApiOkResponse({ type: DemographicReportDto })
  @ApiResponse({ status: 400, description: 'Tham số phạm vi, trạng thái hoặc năm không hợp lệ' })
  getDemographicReport(
    @CurrentUser() user: AuthUser,
    @Query() query: DemographicReportQueryDto,
  ): Promise<DemographicReportDto> {
    return this.demographics.getReport(user, query);
  }

  @Get('demographics/export')
  @ApiOperation({
    summary: 'UC-36. Xuất báo cáo nhân khẩu và biến động ra tệp CSV',
  })
  @ApiProduces('text/csv')
  @ApiResponse({ status: 400, description: 'Tham số phạm vi, trạng thái, năm hoặc format không hợp lệ' })
  async exportDemographicReport(
    @CurrentUser() user: AuthUser,
    @Query() query: ExportDemographicReportQueryDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    return sendCsv(res, await this.demographics.exportCsv(user, query));
  }

  @Get('engagement')
  @ApiOperation({
    summary:
      'UC-38. Thống kê tương tác bảng tin theo tháng và phạm vi — số bài, bình luận, cảm xúc (BR-11)',
    description:
      'Chỉ dành cho Trưởng họ (CLAN_HEAD: toàn họ, TOAN_HO, hoặc từng chi) và Trưởng chi (BRANCH_HEAD: các chi mình quản lý; 403 nếu yêu cầu TOAN_HO hoặc chi khác). Thành viên thường và Kỹ thuật viên nhận 403. Nếu chỉ truyền một trong hai tham số fromMonth hoặc toMonth, hệ thống thống kê đúng 1 tháng đó (miền năm 1900–2200, tối đa 24 tháng). Tổng hợp theo quy tắc v_tuong_tac_bai_viet (chỉ tính bài PUBLISHED, bình luận PUBLISHED và cảm xúc trên bài đó; bài/bình luận đã chỉnh sửa tính 1 lần; loại trừ HIDDEN/DELETED; tháng rỗng trả 0). Tuyệt đối không chấm điểm gắn kết (BR-11).',
  })
  @ApiOkResponse({ type: EngagementReportDto })
  @ApiResponse({ status: 400, description: 'Tham số tháng/năm hoặc phạm vi không hợp lệ' })
  getEngagementReport(
    @CurrentUser() user: AuthUser,
    @Query() query: EngagementReportQueryDto,
  ): Promise<EngagementReportDto> {
    return this.engagement.getEngagementReport(user, query);
  }
}
