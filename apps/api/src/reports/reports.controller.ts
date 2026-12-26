import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AuthUser, JwtAuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { EngagementReportDto, EngagementReportQueryDto } from './engagement-report.dto';
import { EngagementReportService } from './engagement-report.service';

@ApiTags('Báo cáo & Thống kê (UC-38)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('reports')
export class ReportsController {
  constructor(private readonly engagement: EngagementReportService) {}

  @Get('engagement')
  @ApiOperation({
    summary:
      'Thống kê tương tác bảng tin theo tháng và phạm vi — số bài, bình luận, cảm xúc (UC-38 / BR-11)',
    description:
      'Tổng hợp theo quy tắc v_tuong_tac_bai_viet (chỉ tính bài PUBLISHED, bình luận PUBLISHED và cảm xúc trên bài đó; tháng rỗng trả 0). Tuyệt đối không chấm điểm gắn kết (BR-11).',
  })
  @ApiOkResponse({ type: EngagementReportDto })
  @ApiResponse({ status: 400, description: 'Tham số tháng/năm hoặc phạm vi không hợp lệ' })
  @ApiResponse({ status: 403, description: 'Chưa liên kết hồ sơ hoặc lọc chi ngoài phạm vi xem' })
  @ApiResponse({ status: 404, description: 'Không tìm thấy chi phái trong dòng họ' })
  getEngagementReport(
    @CurrentUser() user: AuthUser,
    @Query() query: EngagementReportQueryDto,
  ): Promise<EngagementReportDto> {
    return this.engagement.getEngagementReport(user, query);
  }
}
