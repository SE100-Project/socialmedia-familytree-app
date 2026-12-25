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
import { JoinService } from './join.service';
import {
  ApproveJoinRequestDto,
  CreateJoinRequestDto,
  EscalateJoinRequestDto,
  ListJoinRequestsQueryDto,
  RejectJoinRequestDto,
} from './dto';

@ApiTags('Join Requests (Gia nhập dòng họ - UC-04, UC-05)')
@Controller('join-requests')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class JoinController {
  constructor(private readonly joinService: JoinService) {}

  @Post()
  @ApiOperation({
    summary: 'UC-04 (B1-06): Gửi yêu cầu xin gia nhập gia phả (theo mã dòng họ hoặc mã người thân)',
  })
  @ApiResponse({ status: 201, description: 'Tạo yêu cầu chờ duyệt và định tuyến người duyệt (BR-02)' })
  @ApiResponse({ status: 400, description: 'Mã gia phả / mã người thân không hợp lệ hoặc đã liên kết' })
  @ApiResponse({ status: 409, description: 'Đã có yêu cầu gia nhập đang chờ duyệt' })
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateJoinRequestDto) {
    return this.joinService.createJoinRequest(user, dto);
  }

  @Get('me')
  @ApiOperation({
    summary: 'UC-04 / FR-52 (B1-06): Xem danh sách yêu cầu xin gia nhập và trạng thái xử lý của bản thân',
  })
  @ApiResponse({ status: 200, description: 'Danh sách yêu cầu gia nhập của người dùng hiện tại' })
  listMine(@CurrentUser() user: AuthUser) {
    return this.joinService.listMyJoinRequests(user);
  }

  @Get()
  @ApiOperation({
    summary: 'UC-05 (B1-07): Lấy danh sách hàng đợi yêu cầu gia nhập theo phạm vi quyền quản lý',
  })
  @ApiResponse({ status: 200, description: 'Danh sách yêu cầu gia nhập trong phạm vi quản lý' })
  @ApiResponse({ status: 403, description: 'Không có quyền xem hàng đợi duyệt' })
  list(@CurrentUser() user: AuthUser, @Query() query: ListJoinRequestsQueryDto) {
    return this.joinService.listJoinRequests(user, query);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @ApiOperation({
    summary: 'UC-05 (B1-07, B1-08): Phê duyệt yêu cầu gia nhập và liên kết hồ sơ phả hệ',
  })
  @ApiResponse({ status: 200, description: 'Duyệt và liên kết hồ sơ thành công' })
  @ApiResponse({ status: 403, description: 'Vượt phạm vi chi hoặc không có quyền duyệt' })
  @ApiResponse({ status: 409, description: 'Yêu cầu không còn chờ duyệt hoặc xung đột liên kết (BR-05)' })
  approve(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ApproveJoinRequestDto,
  ) {
    return this.joinService.approveJoinRequest(user, id, dto);
  }

  @Post(':id/reject')
  @HttpCode(200)
  @ApiOperation({
    summary: 'UC-05 (B1-07): Từ chối yêu cầu gia nhập (bắt buộc nhập lý do)',
  })
  @ApiResponse({ status: 200, description: 'Đã từ chối yêu cầu gia nhập' })
  @ApiResponse({ status: 400, description: 'Thiếu lý do từ chối hoặc tự duyệt chính mình (BR-12)' })
  @ApiResponse({ status: 409, description: 'Yêu cầu không còn chờ duyệt' })
  reject(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RejectJoinRequestDto,
  ) {
    return this.joinService.rejectJoinRequest(user, id, dto);
  }

  @Post(':id/escalate')
  @HttpCode(200)
  @ApiOperation({
    summary: 'UC-05: Trưởng chi chuyển cấp yêu cầu gia nhập lên Trưởng họ (bắt buộc nhập lý do)',
  })
  @ApiResponse({ status: 200, description: 'Đã chuyển cấp yêu cầu gia nhập lên Trưởng họ' })
  @ApiResponse({ status: 400, description: 'Thiếu lý do hoặc yêu cầu đã ở cấp Trưởng họ' })
  @ApiResponse({ status: 403, description: 'Không có quyền chuyển cấp yêu cầu này' })
  @ApiResponse({ status: 409, description: 'Yêu cầu không còn ở trạng thái chờ duyệt' })
  escalate(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EscalateJoinRequestDto,
  ) {
    return this.joinService.escalateJoinRequest(user, id, dto);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @ApiOperation({
    summary: 'FR-52 (B1-07): Người gửi tự hủy yêu cầu gia nhập khi còn đang Chờ duyệt (PENDING)',
  })
  @ApiResponse({ status: 200, description: 'Đã hủy yêu cầu gia nhập thành công' })
  @ApiResponse({ status: 403, description: 'Không thể hủy yêu cầu của người khác' })
  @ApiResponse({ status: 409, description: 'Yêu cầu không còn ở trạng thái chờ duyệt' })
  cancel(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.joinService.cancelJoinRequest(user, id);
  }
}
