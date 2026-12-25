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
import { ContributionService } from './contribution.service';
import {
  ContributionViewDto,
  CreateContributionDto,
  ListContributionsQueryDto,
  ListHonorsQueryDto,
  RejectContributionDto,
  UpdateHonorConsentDto,
} from './dto';

@ApiTags('Đóng góp (UC-30, UC-31)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('contributions')
export class ContributionsController {
  constructor(private readonly contributions: ContributionService) {}

  @Post()
  @ApiOperation({ summary: 'Gửi yêu cầu ghi nhận khoản đã chuyển, kèm biên lai (UC-30)' })
  @ApiResponse({ status: 201, type: ContributionViewDto })
  @ApiResponse({ status: 409, description: 'Đợt đã đóng hoặc biên lai đã được dùng' })
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateContributionDto) {
    return this.contributions.createContribution(user, dto);
  }

  @Get()
  @ApiOperation({ summary: 'Yêu cầu của tôi, hoặc thuộc quỹ tôi quản lý khi scope=managed' })
  @ApiResponse({ status: 200, description: '{ items: ContributionViewDto[], nextCursor }' })
  list(@CurrentUser() user: AuthUser, @Query() query: ListContributionsQueryDto) {
    return this.contributions.listContributions(user, query);
  }

  @Get('honors')
  @ApiOperation({ summary: 'Danh sách ghi nhận đóng góp đã xác nhận, có sự đồng ý (FR-36)' })
  @ApiResponse({ status: 200, description: '{ items: ContributionHonorDto[], nextCursor }' })
  honors(@CurrentUser() user: AuthUser, @Query() query: ListHonorsQueryDto) {
    return this.contributions.listHonors(user, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Chi tiết yêu cầu (người gửi hoặc người được xử lý yêu cầu)' })
  @ApiResponse({ status: 200, type: ContributionViewDto })
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.contributions.getContribution(user, id);
  }

  @Post(':id/approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Xác nhận đóng góp và ghi đúng một khoản thu (UC-31)' })
  @ApiResponse({ status: 200, type: ContributionViewDto })
  @ApiResponse({ status: 403, description: 'Không quản lý quỹ này hoặc tự duyệt (BR-12)' })
  @ApiResponse({ status: 409, description: 'Yêu cầu đã được xử lý' })
  approve(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.contributions.approveContribution(user, id);
  }

  @Post(':id/reject')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Từ chối đóng góp, bắt buộc lý do (UC-31)' })
  @ApiResponse({ status: 200, type: ContributionViewDto })
  @ApiResponse({ status: 409, description: 'Yêu cầu đã được xử lý' })
  reject(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RejectContributionDto,
  ) {
    return this.contributions.rejectContribution(user, id, dto.reason);
  }

  @Patch(':id/honor-consent')
  @ApiOperation({ summary: 'Người đóng góp bật hoặc tắt việc hiện tên trong danh sách ghi nhận' })
  @ApiResponse({ status: 200, type: ContributionViewDto })
  updateHonorConsent(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateHonorConsentDto,
  ) {
    return this.contributions.updateHonorConsent(user, id, dto.honorConsent);
  }
}
