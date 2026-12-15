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
  ApproveProfileUpdateRequestDto,
  CreateDeathRecordRequestDto,
  CreateProfileUpdateRequestDto,
  CreateRequestMessageDto,
  EscalateProfileUpdateRequestDto,
  ListDeathRecordRequestsQueryDto,
  ListProfileUpdateRequestsQueryDto,
  RejectProfileUpdateRequestDto,
} from './profile-update-request.dto';
import { ProfileUpdateRequestService } from './profile-update-request.service';

@ApiTags('Profile Update Requests (UC-10, UC-12, UC-13, UC-14)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('profile-update-requests')
export class ProfileUpdateRequestsController {
  constructor(private readonly updateRequests: ProfileUpdateRequestService) {}

  @Post()
  @ApiOperation({
    summary:
      'Gửi yêu cầu cập nhật phả hệ (UC-10, UC-12): thêm/sửa/xóa mềm hồ sơ, thêm/sửa/kết thúc quan hệ, ghi nhận qua đời (BR-01)',
  })
  @ApiResponse({
    status: 201,
    description: 'Đã tạo yêu cầu ở trạng thái PENDING và định tuyến duyệt đúng phạm vi (cây chưa thay đổi)',
  })
  @ApiResponse({ status: 400, description: 'Dữ liệu đề nghị không hợp lệ hoặc tạo vòng lặp tổ tiên' })
  @ApiResponse({ status: 403, description: 'Tài khoản chưa liên kết hồ sơ thành viên' })
  @ApiResponse({ status: 409, description: 'Trùng yêu cầu đang chờ duyệt hoặc xung đột phiên bản hồ sơ' })
  createRequest(@CurrentUser() user: AuthUser, @Body() dto: CreateProfileUpdateRequestDto) {
    return this.updateRequests.createRequest(user, dto);
  }

  @Get()
  @ApiOperation({
    summary:
      'Lấy danh sách yêu cầu cập nhật phả hệ theo phạm vi (mine / inbox / all) có phân trang con trỏ (UC-12, UC-13)',
  })
  @ApiResponse({ status: 200, description: 'Danh sách phân trang { items, nextCursor }' })
  @ApiResponse({ status: 403, description: 'Không có quyền xem hàng đợi duyệt ngoài phạm vi' })
  listRequests(@CurrentUser() user: AuthUser, @Query() query: ListProfileUpdateRequestsQueryDto) {
    return this.updateRequests.listRequests(user, query);
  }

  @Post('death-records')
  @ApiOperation({
    summary:
      'Gửi yêu cầu ghi nhận thành viên qua đời qua luồng phê duyệt (UC-14 / B2-08): chưa khóa tài khoản khi còn PENDING',
  })
  @ApiResponse({
    status: 201,
    description:
      'Đã tạo yêu cầu MARK_DECEASED ở trạng thái PENDING và định tuyến duyệt (tài khoản & vai trò giữ nguyên cho đến khi được duyệt)',
  })
  @ApiResponse({
    status: 400,
    description: 'Ngày mất không hợp lệ/ở tương lai, hồ sơ đã mất/xóa mềm, hoặc đang là Trưởng họ đương nhiệm',
  })
  @ApiResponse({ status: 409, description: 'Trùng yêu cầu chờ duyệt hoặc xung đột phiên bản hồ sơ' })
  createDeathRecordRequest(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateDeathRecordRequestDto,
  ) {
    return this.updateRequests.createDeathRecordRequest(user, dto);
  }

  @Get('death-records')
  @ApiOperation({
    summary: 'Lấy danh sách yêu cầu ghi nhận qua đời (UC-14 / B2-08) theo phạm vi với phân trang con trỏ',
  })
  @ApiResponse({ status: 200, description: 'Danh sách phân trang { items, nextCursor }' })
  @ApiResponse({ status: 403, description: 'Không có quyền xem hàng đợi duyệt ngoài phạm vi' })
  listDeathRecordRequests(
    @CurrentUser() user: AuthUser,
    @Query() query: ListDeathRecordRequestsQueryDto,
  ) {
    return this.updateRequests.listDeathRecordRequests(user, query);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Xem chi tiết yêu cầu cập nhật phả hệ kèm dữ liệu trước/sau, quyết định duyệt và trao đổi',
  })
  @ApiResponse({ status: 200, description: 'Chi tiết yêu cầu cập nhật phả hệ' })
  @ApiResponse({ status: 403, description: 'Không có quyền xem yêu cầu ngoài phạm vi' })
  @ApiResponse({ status: 404, description: 'Không tìm thấy yêu cầu trong dòng họ' })
  getRequest(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.updateRequests.getRequestById(user, id);
  }

  @Post(':id/messages')
  @ApiOperation({
    summary: 'Gửi trao đổi hoặc yêu cầu bổ sung minh chứng cho yêu cầu đang chờ duyệt (UC-12, UC-13)',
  })
  @ApiResponse({ status: 201, description: 'Đã lưu tin nhắn trao đổi (RequestMessage)' })
  @ApiResponse({ status: 400, description: 'Yêu cầu không còn ở trạng thái PENDING' })
  @ApiResponse({ status: 403, description: 'Không có quyền trao đổi trên yêu cầu này' })
  addMessage(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateRequestMessageDto,
  ) {
    return this.updateRequests.addMessage(user, id, dto);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Người gửi hủy yêu cầu cập nhật phả hệ khi còn trạng thái PENDING (FR-52)',
  })
  @ApiResponse({ status: 200, description: 'Đã hủy yêu cầu thành công' })
  @ApiResponse({ status: 403, description: 'Chỉ người tạo yêu cầu mới được hủy' })
  @ApiResponse({ status: 409, description: 'Yêu cầu không còn ở trạng thái PENDING' })
  cancelRequest(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.updateRequests.cancelRequest(user, id);
  }

  @Post(':id/escalate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Chuyển cấp yêu cầu cập nhật phả hệ từ cấp Chi lên Trưởng họ (UC-13)',
  })
  @ApiResponse({ status: 200, description: 'Đã chuyển cấp yêu cầu lên Trưởng họ' })
  @ApiResponse({ status: 400, description: 'Yêu cầu đã ở cấp Trưởng họ hoặc thiếu lý do' })
  @ApiResponse({ status: 403, description: 'Không có quyền chuyển cấp yêu cầu này' })
  escalateRequest(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EscalateProfileUpdateRequestDto,
  ) {
    return this.updateRequests.escalateRequest(user, id, dto);
  }

  @Post(':id/approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Phê duyệt yêu cầu cập nhật phả hệ và áp dụng thay đổi vào cây trong 1 transaction (UC-13, BR-01, BR-12)',
  })
  @ApiResponse({ status: 200, description: 'Đã phê duyệt và áp dụng thay đổi phả hệ thành công' })
  @ApiResponse({ status: 400, description: 'Tự duyệt (BR-12) hoặc dữ liệu vi phạm ràng buộc phả hệ' })
  @ApiResponse({ status: 403, description: 'Không có quyền phê duyệt trong phạm vi yêu cầu' })
  @ApiResponse({
    status: 409,
    description: 'Yêu cầu không còn PENDING (đã xử lý/hủy đồng thời) hoặc xung đột phiên bản hồ sơ đích',
  })
  approveRequest(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ApproveProfileUpdateRequestDto,
  ) {
    return this.updateRequests.approveRequest(user, id, dto);
  }

  @Post(':id/reject')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Từ chối yêu cầu cập nhật phả hệ kèm lý do bắt buộc (UC-13, BR-12)',
  })
  @ApiResponse({ status: 200, description: 'Đã từ chối yêu cầu, dữ liệu cây không đổi' })
  @ApiResponse({ status: 400, description: 'Thiếu lý do từ chối hoặc tự từ chối (BR-12)' })
  @ApiResponse({ status: 403, description: 'Không có quyền từ chối trong phạm vi yêu cầu' })
  @ApiResponse({ status: 409, description: 'Yêu cầu không còn ở trạng thái PENDING' })
  rejectRequest(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RejectProfileUpdateRequestDto,
  ) {
    return this.updateRequests.rejectRequest(user, id, dto);
  }
}
