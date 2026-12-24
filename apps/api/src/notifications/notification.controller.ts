import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { AuthUser, JwtAuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import {
  ListNotificationsQueryDto,
  NotificationItemDto,
  ReadAllNotificationsResponseDto,
  UnreadCountResponseDto,
} from './dto';
import { NotificationService } from './notification.service';
import { NotificationStreamService } from './notification-stream.service';

@ApiTags('Notifications (Thông báo - UC-27)')
@Controller('notifications')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class NotificationController {
  constructor(
    private readonly notificationService: NotificationService,
    private readonly notificationStreamService: NotificationStreamService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'UC-27 (FR-48): Lấy danh sách thông báo trong ứng dụng của tài khoản hiện tại',
    description:
      'Hỗ trợ cả tài khoản chưa gia nhập dòng họ (nhận kết quả duyệt gia nhập / lời mời). Phân trang cursor-based theo thứ tự mới nhất trước.',
  })
  @ApiResponse({
    status: 200,
    description: 'Danh sách thông báo { items, nextCursor }',
  })
  @ApiResponse({
    status: 400,
    description: 'Tham số truy vấn hoặc con trỏ phân trang không hợp lệ',
  })
  @ApiResponse({ status: 401, description: 'Chưa xác thực hoặc phiên đăng nhập không hợp lệ' })
  list(@CurrentUser() user: AuthUser, @Query() query: ListNotificationsQueryDto) {
    return this.notificationService.listNotifications(user, query);
  }

  @Get('unread-count')
  @ApiOperation({
    summary: 'UC-27: Đếm số lượng thông báo chưa đọc của tài khoản hiện tại',
  })
  @ApiResponse({
    status: 200,
    description: 'Số lượng thông báo chưa đọc',
    type: UnreadCountResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Chưa xác thực hoặc phiên đăng nhập không hợp lệ' })
  unreadCount(@CurrentUser() user: AuthUser) {
    return this.notificationService.getUnreadCount(user);
  }

  @Get('stream')
  @ApiOperation({
    summary: 'UC-27 mở rộng (B1-20): Kênh SSE đẩy tín hiệu cập nhật thông báo theo thời gian thực',
    description:
      'Chỉ đọc JWT từ header Authorization: Bearer <token> (không nhận token qua query string). ' +
      'Client sử dụng fetch() đọc luồng text/event-stream; mỗi sự kiện `event: notifications` chỉ chứa `{ unreadCount, latestAt }`.',
  })
  @ApiResponse({
    status: 200,
    description: 'Luồng text/event-stream gửi tín hiệu `event: notifications` và `: ping` định kỳ',
  })
  @ApiResponse({ status: 401, description: 'Chưa xác thực hoặc phiên đăng nhập không hợp lệ' })
  @ApiResponse({
    status: 503,
    description: 'Kênh SSE đang tạm tắt (NOTIFICATION_STREAM_POLL_MS=0), client chuyển sang hỏi định kỳ',
  })
  async stream(
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
    if (!token) {
      throw new UnauthorizedException('Thiếu mã xác thực trong header Authorization');
    }
    await this.notificationStreamService.openStream(user.id, token, res);
  }

  @Patch(':id/read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'UC-27: Đánh dấu một thông báo là đã đọc (idempotent)',
  })
  @ApiParam({ name: 'id', description: 'UUID của thông báo', format: 'uuid' })
  @ApiResponse({
    status: 200,
    description: 'Thông báo sau khi đánh dấu đã đọc',
    type: NotificationItemDto,
  })
  @ApiResponse({ status: 400, description: 'Mã thông báo không đúng định dạng UUID' })
  @ApiResponse({ status: 401, description: 'Chưa xác thực hoặc phiên đăng nhập không hợp lệ' })
  @ApiResponse({
    status: 404,
    description: 'Không tìm thấy thông báo (hoặc không thuộc tài khoản / không phải kênh IN_APP)',
  })
  markAsRead(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.notificationService.markAsRead(user, id);
  }

  @Post('read-all')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'UC-27: Đánh dấu tất cả thông báo chưa đọc của tài khoản hiện tại là đã đọc',
  })
  @ApiResponse({
    status: 200,
    description: 'Số lượng thông báo đã được cập nhật trạng thái đã đọc',
    type: ReadAllNotificationsResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Chưa xác thực hoặc phiên đăng nhập không hợp lệ' })
  markAllAsRead(@CurrentUser() user: AuthUser) {
    return this.notificationService.markAllAsRead(user);
  }
}
