import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard, AuthUser } from '../auth/auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { InvitationsService } from './invitations.service';
import { CreateInvitationDto, ListInvitationsQueryDto, ListMyInvitationsQueryDto } from './dto';

@ApiTags('Invitations (Lời mời gia nhập - UC-06)')
@Controller('invitations')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class InvitationsController {
  constructor(private readonly invitationsService: InvitationsService) {}

  @Post()
  @ApiOperation({
    summary: 'UC-06 (FR-07): Trưởng họ / Trưởng chi gửi lời mời gia nhập gắn với một hồ sơ chưa có chủ',
  })
  @ApiResponse({ status: 201, description: 'Gửi lời mời thành công (trạng thái PENDING)' })
  @ApiResponse({ status: 400, description: 'Tài khoản hoặc hồ sơ không hợp lệ' })
  @ApiResponse({ status: 403, description: 'Không có quyền quản lý hồ sơ thuộc phạm vi chi này' })
  @ApiResponse({ status: 409, description: 'Xung đột liên kết (BR-05) hoặc đã có lời mời chờ xác nhận' })
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateInvitationDto) {
    return this.invitationsService.createInvitation(user, dto);
  }

  @Get('me')
  @ApiOperation({
    summary: 'UC-06: Xem danh sách lời mời gia nhập gửi tới tài khoản hiện tại (phân trang cursor)',
  })
  @ApiResponse({
    status: 200,
    description: 'Danh sách lời mời của người dùng hiện tại có phân trang { items, nextCursor }',
  })
  @ApiResponse({ status: 403, description: 'Kỹ thuật viên không được phép truy cập lời mời dòng họ' })
  listMine(@CurrentUser() user: AuthUser, @Query() query: ListMyInvitationsQueryDto) {
    return this.invitationsService.listMyInvitations(user, query);
  }

  @Get()
  @ApiOperation({
    summary: 'UC-06: Trưởng họ / Trưởng chi xem danh sách lời mời trong phạm vi quản lý (phân trang cursor)',
  })
  @ApiResponse({ status: 200, description: 'Danh sách lời mời có phân trang { items, nextCursor }' })
  @ApiResponse({ status: 403, description: 'Không có quyền xem danh sách lời mời hoặc vượt phạm vi chi' })
  list(@CurrentUser() user: AuthUser, @Query() query: ListInvitationsQueryDto) {
    return this.invitationsService.listInvitations(user, query);
  }

  @Post(':id/accept')
  @HttpCode(200)
  @ApiOperation({
    summary: 'UC-06 (FR-08, NFR-07): Người được mời xác nhận lời mời và hoàn tất liên kết hồ sơ',
  })
  @ApiResponse({ status: 200, description: 'Xác nhận lời mời và liên kết hồ sơ thành công' })
  @ApiResponse({ status: 403, description: 'Không phải người nhận lời mời hoặc là tài khoản Kỹ thuật viên' })
  @ApiResponse({ status: 409, description: 'Lời mời không còn chờ xác nhận hoặc xung đột liên kết (BR-05)' })
  accept(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.invitationsService.acceptInvitation(user, id);
  }

  @Post(':id/decline')
  @HttpCode(200)
  @ApiOperation({
    summary: 'UC-06: Người được mời từ chối lời mời gia nhập',
  })
  @ApiResponse({ status: 200, description: 'Đã từ chối lời mời' })
  @ApiResponse({ status: 403, description: 'Không phải người nhận lời mời' })
  @ApiResponse({ status: 409, description: 'Lời mời không còn chờ xác nhận' })
  decline(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.invitationsService.declineInvitation(user, id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @ApiOperation({
    summary: 'UC-06: Trưởng họ / Trưởng chi quản lý hồ sơ đích hủy lời mời khi còn chờ xác nhận (PENDING)',
  })
  @ApiResponse({ status: 200, description: 'Đã hủy lời mời thành công' })
  @ApiResponse({ status: 403, description: 'Không có quyền hủy lời mời thuộc phạm vi này' })
  @ApiResponse({ status: 409, description: 'Lời mời không còn chờ xác nhận' })
  cancel(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.invitationsService.cancelInvitation(user, id);
  }
}
