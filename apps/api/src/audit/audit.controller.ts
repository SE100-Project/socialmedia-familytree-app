import { Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AuthUser, JwtAuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuditQueryService } from './audit-query.service';
import { ListAuditLogsQueryDto } from './dto';

@ApiTags('Audit Logs (Nhật ký thay đổi - UC-40)')
@Controller('audit-logs')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class AuditController {
  constructor(private readonly auditQueryService: AuditQueryService) {}

  @Get()
  @ApiOperation({
    summary: 'UC-40 (FR-46): Tra cứu nhật ký thay đổi theo phạm vi quyền hạn và bộ lọc (phân trang cursor)',
  })
  @ApiResponse({ status: 200, description: 'Danh sách nhật ký thay đổi { items, nextCursor }' })
  @ApiResponse({ status: 400, description: 'Tham số lọc không hợp lệ (VD: from > to)' })
  @ApiResponse({ status: 403, description: 'Không có quyền tra cứu nhật ký hoặc vượt phạm vi chi' })
  list(@CurrentUser() user: AuthUser, @Query() query: ListAuditLogsQueryDto) {
    return this.auditQueryService.listAuditLogs(user, query);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'UC-40 (FR-46): Xem chi tiết một bản ghi nhật ký thay đổi',
  })
  @ApiResponse({ status: 200, description: 'Chi tiết bản ghi nhật ký thay đổi kèm thông tin người thực hiện' })
  @ApiResponse({ status: 403, description: 'Bản ghi nhật ký nằm ngoài phạm vi quản lý' })
  @ApiResponse({ status: 404, description: 'Bản ghi nhật ký không tồn tại' })
  getById(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.auditQueryService.getAuditLogById(user, id);
  }
}
