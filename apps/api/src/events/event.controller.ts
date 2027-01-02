import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AuthUser, JwtAuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import {
  CancelEventDto,
  ConvertCalendarQueryDto,
  CreateEventDto,
  ListEventsQueryDto,
  SyncMemorialEventsDto,
  UpcomingBirthdaysQueryDto,
  UpcomingEventsQueryDto,
  UpdateEventDto,
} from './dto';
import { EventService } from './event.service';
import { MemorialCalendarService } from './memorial-calendar.service';

@ApiTags('Events & Memorial Calendar (UC-15, UC-25, UC-26)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('events')
export class EventsController {
  constructor(
    private readonly eventService: EventService,
    private readonly memorialCalendarService: MemorialCalendarService,
  ) {}

  @Get()
  @ApiOperation({
    summary:
      'Xem danh sách sự kiện dòng họ/chi và lịch giỗ theo phạm vi quyền, có lọc tháng/năm và phân trang (UC-26)',
  })
  @ApiResponse({ status: 200, description: 'Danh sách sự kiện theo phạm vi quyền xem' })
  listEvents(@CurrentUser() user: AuthUser, @Query() query: ListEventsQueryDto) {
    return this.eventService.listEvents(user, query);
  }

  @Get('upcoming')
  @ApiOperation({
    summary:
      'Xem danh sách sự kiện và lịch giỗ sắp tới (mặc định 30 ngày tới, loại trừ sự kiện đã hủy) (UC-26)',
  })
  @ApiResponse({ status: 200, description: 'Danh sách các kỳ sự kiện sắp diễn ra' })
  listUpcomingEvents(@CurrentUser() user: AuthUser, @Query() query: UpcomingEventsQueryDto) {
    return this.eventService.listUpcomingEvents(user, query);
  }

  @Get('birthdays')
  @ApiOperation({
    summary: 'Xem danh sách sinh nhật thành viên còn sống trong tháng được chọn, tuân thủ riêng tư (UC-37)',
  })
  @ApiResponse({ status: 200, description: 'Danh sách sinh nhật theo tháng và năm' })
  listUpcomingBirthdays(@CurrentUser() user: AuthUser, @Query() query: UpcomingBirthdaysQueryDto) {
    return this.eventService.listUpcomingBirthdays(user, query);
  }

  @Get('calendar/convert')
  @ApiOperation({
    summary: 'Quy đổi Âm lịch <-> Dương lịch Việt Nam (UTC+7) và xem quy tắc năm nhuận/tháng thiếu (UC-15, UC-25)',
  })
  @ApiResponse({ status: 200, description: 'Kết quả quy đổi ngày âm/dương' })
  convertCalendar(@Query() query: ConvertCalendarQueryDto) {
    return this.eventService.convertCalendar(query);
  }

  @Post('memorials/sync')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Đồng bộ sinh lịch giỗ tự động cho các hồ sơ đã mất trong phạm vi quản lý (idempotent chống trùng) (UC-15)',
  })
  @ApiResponse({ status: 200, description: 'Kết quả đồng bộ lịch giỗ tự động' })
  @ApiResponse({ status: 403, description: 'Không đủ quyền quản lý dòng họ hoặc chi' })
  syncMemorialEvents(@CurrentUser() user: AuthUser, @Body() dto: SyncMemorialEventsDto) {
    return this.memorialCalendarService.syncMemorialEvents(user, dto);
  }

  @Post()
  @ApiOperation({
    summary: 'Tạo sự kiện mới toàn họ (Trưởng họ) hoặc trong chi (Trưởng họ / Trưởng chi) (UC-25)',
  })
  @ApiResponse({ status: 201, description: 'Sự kiện đã được tạo' })
  @ApiResponse({ status: 403, description: 'Không đủ quyền tạo sự kiện cho phạm vi đã chọn' })
  createEvent(@CurrentUser() user: AuthUser, @Body() dto: CreateEventDto) {
    return this.eventService.createEvent(user, dto);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Xem chi tiết sự kiện và các kỳ diễn ra tiếp theo (UC-26)' })
  @ApiResponse({ status: 200, description: 'Chi tiết sự kiện' })
  @ApiResponse({ status: 403, description: 'Không có quyền xem sự kiện thuộc chi khác' })
  @ApiResponse({ status: 404, description: 'Không tìm thấy sự kiện' })
  getEventById(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.eventService.getEventById(user, id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Cập nhật thông tin sự kiện trong phạm vi quản lý (UC-25)' })
  @ApiResponse({ status: 200, description: 'Cập nhật sự kiện thành công' })
  @ApiResponse({ status: 400, description: 'Sự kiện đã hủy hoặc sửa trái quy tắc lịch giỗ tự động' })
  @ApiResponse({ status: 403, description: 'Không đủ quyền quản lý sự kiện' })
  updateEvent(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateEventDto,
  ) {
    return this.eventService.updateEvent(user, id, dto);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Hủy sự kiện (chuyển cancelled=true, ngừng nhắc lịch và phát sự kiện cho B3-17) (UC-25)',
  })
  @ApiResponse({ status: 200, description: 'Đã hủy sự kiện thành công' })
  @ApiResponse({ status: 403, description: 'Không đủ quyền hủy sự kiện' })
  @ApiResponse({ status: 409, description: 'Sự kiện đã được hủy trước đó' })
  cancelEvent(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelEventDto,
  ) {
    return this.eventService.cancelEvent(user, id, dto);
  }
}
