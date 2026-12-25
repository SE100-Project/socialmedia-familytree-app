import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AuthUser, JwtAuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import {
  CorrectProfileDto,
  CreateSupportTicketDto,
  ListSupportTicketsQueryDto,
  SupportTicketViewDto,
  TicketNoteDto,
} from './dto';
import { SupportService } from './support.service';

@ApiTags('Phiếu hỗ trợ (UC-39)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('support-tickets')
export class SupportController {
  constructor(private readonly support: SupportService) {}

  @Post()
  @ApiOperation({ summary: 'Gửi phiếu hỗ trợ: nêu lỗi, dữ liệu liên quan và lý do' })
  @ApiResponse({ status: 201, type: SupportTicketViewDto })
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateSupportTicketDto) {
    return this.support.createTicket(user, dto);
  }

  @Get()
  @ApiOperation({ summary: 'Phiếu của tôi, phiếu tôi được xác nhận, hoặc phiếu cho Kỹ thuật viên' })
  @ApiResponse({ status: 200, description: '{ items: SupportTicketViewDto[], nextCursor }' })
  list(@CurrentUser() user: AuthUser, @Query() query: ListSupportTicketsQueryDto) {
    return this.support.listTickets(user, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Chi tiết phiếu, diễn biến và thao tác được phép' })
  @ApiResponse({ status: 200, type: SupportTicketViewDto })
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.support.getTicket(user, id);
  }

  @Post(':id/confirm')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Xác nhận nhu cầu can thiệp (Trưởng chi đúng chi hoặc Trưởng họ)' })
  @ApiResponse({ status: 200, type: SupportTicketViewDto })
  confirm(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.support.confirm(user, id);
  }

  @Post(':id/reject')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Từ chối phiếu, bắt buộc lý do (người có thẩm quyền hoặc Kỹ thuật viên đang xử lý)' })
  @ApiResponse({ status: 200, type: SupportTicketViewDto })
  reject(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TicketNoteDto,
  ) {
    return this.support.reject(user, id, dto.note);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Người gửi hủy phiếu chưa được tiếp nhận' })
  @ApiResponse({ status: 200, type: SupportTicketViewDto })
  cancel(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.support.cancel(user, id);
  }

  @Post(':id/accept')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Kỹ thuật viên tiếp nhận hoặc tiếp tục xử lý' })
  @ApiResponse({ status: 200, type: SupportTicketViewDto })
  accept(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.support.accept(user, id);
  }

  @Post(':id/needs-further')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Chuyển sang cần xử lý thêm, bắt buộc nội dung' })
  @ApiResponse({ status: 200, type: SupportTicketViewDto })
  needsFurther(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TicketNoteDto,
  ) {
    return this.support.needsFurther(user, id, dto.note);
  }

  @Post(':id/supplement')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Người gửi bổ sung thông tin' })
  @ApiResponse({ status: 200, type: SupportTicketViewDto })
  supplement(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TicketNoteDto,
  ) {
    return this.support.supplement(user, id, dto.note);
  }

  @Post(':id/resolve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Hoàn tất, bắt buộc ghi kết quả xử lý' })
  @ApiResponse({ status: 200, type: SupportTicketViewDto })
  resolve(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TicketNoteDto,
  ) {
    return this.support.resolve(user, id, dto.note);
  }

  @Post(':id/profile-correction')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Kỹ thuật viên sửa hồ sơ Đã mất theo phiếu đang xử lý' })
  @ApiResponse({ status: 200, type: SupportTicketViewDto })
  @ApiResponse({ status: 409, description: 'Hồ sơ hoặc phiếu vừa bị thay đổi' })
  correctProfile(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CorrectProfileDto,
  ) {
    return this.support.correctProfile(user, id, dto);
  }
}
