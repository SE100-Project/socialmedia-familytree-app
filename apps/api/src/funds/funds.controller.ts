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
import { CampaignService } from './campaign.service';
import {
  CampaignViewDto,
  CloseCampaignDto,
  CreateCampaignDto,
  CreateFundDto,
  FundLedgerQueryDto,
  FundLedgerResponseDto,
  FundsSummaryDto,
  FundsSummaryQueryDto,
  FundSummaryDto,
  FundSummaryQueryDto,
  FundViewDto,
  ListCampaignsQueryDto,
  ListFundsQueryDto,
  UpdateCampaignDto,
  UpdateFundDto,
} from './dto';
import { FundQueryService } from './fund-query.service';
import { FundService } from './fund.service';

@ApiTags('Quỹ dòng họ (UC-28, UC-33)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('funds')
export class FundsController {
  constructor(
    private readonly funds: FundService,
    private readonly fundQueries: FundQueryService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Danh sách quỹ trong phạm vi được xem, kèm số dư tính từ sổ (UC-28)' })
  @ApiResponse({ status: 200, description: '{ items: FundViewDto[], nextCursor }' })
  list(@CurrentUser() user: AuthUser, @Query() query: ListFundsQueryDto) {
    return this.funds.listFunds(user, query);
  }

  @Post()
  @ApiOperation({ summary: 'Tạo quỹ toàn họ (Trưởng họ) hoặc quỹ chi (Trưởng chi, Trưởng họ)' })
  @ApiResponse({ status: 201, type: FundViewDto })
  @ApiResponse({ status: 403, description: 'Không có quyền quản lý phạm vi này' })
  @ApiResponse({ status: 409, description: 'Mã quỹ đã được dùng' })
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateFundDto) {
    return this.funds.createFund(user, dto);
  }

  @Get('summary')
  @ApiOperation({ summary: 'Tổng hợp KPI cho toàn bộ quỹ trong phạm vi được xem (PR 3B)' })
  @ApiResponse({ status: 200, type: FundsSummaryDto })
  summary(@CurrentUser() user: AuthUser, @Query() query: FundsSummaryQueryDto) {
    return this.funds.getFundsSummary(user, query);
  }

  @Get(':id/summary')
  @ApiOperation({
    summary: 'Tổng thu, tổng chi và số dư quỹ theo kỳ hoặc toàn thời gian (UC-33 / BR-09)',
  })
  @ApiResponse({ status: 200, type: FundSummaryDto })
  @ApiResponse({ status: 400, description: 'Khoảng thời gian from/to/month không hợp lệ' })
  @ApiResponse({ status: 404, description: 'Quỹ không tồn tại hoặc ngoài phạm vi được xem' })
  getSummary(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: FundSummaryQueryDto,
  ) {
    return this.fundQueries.getFundSummary(user, id, query);
  }

  @Get(':id/ledger')
  @ApiOperation({
    summary:
      'Sổ thu chi chi tiết của quỹ kèm chứng từ, lọc theo kỳ/loại và phân trang con trỏ (UC-33)',
  })
  @ApiResponse({ status: 200, type: FundLedgerResponseDto })
  @ApiResponse({ status: 400, description: 'Bộ lọc hoặc con trỏ phân trang không hợp lệ' })
  @ApiResponse({ status: 404, description: 'Quỹ không tồn tại hoặc ngoài phạm vi được xem' })
  getLedger(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: FundLedgerQueryDto,
  ) {
    return this.fundQueries.getFundLedger(user, id, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Chi tiết quỹ và số dư' })
  @ApiResponse({ status: 200, type: FundViewDto })
  @ApiResponse({ status: 404, description: 'Không tồn tại hoặc ngoài phạm vi được xem' })
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.funds.getFund(user, id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Sửa mã, tên, mục đích quỹ (không đổi được phạm vi và số dư)' })
  @ApiResponse({ status: 200, type: FundViewDto })
  @ApiResponse({ status: 409, description: 'Trùng mã hoặc version đã cũ' })
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateFundDto,
  ) {
    return this.funds.updateFund(user, id, dto);
  }
}

@ApiTags('Đợt huy động (UC-29)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('campaigns')
export class CampaignsController {
  constructor(private readonly campaigns: CampaignService) {}

  @Get()
  @ApiOperation({
    summary: 'Danh sách đợt huy động trong phạm vi được xem, lọc theo quỹ, trạng thái',
  })
  @ApiResponse({ status: 200, description: '{ items: CampaignViewDto[], nextCursor }' })
  list(@CurrentUser() user: AuthUser, @Query() query: ListCampaignsQueryDto) {
    return this.campaigns.listCampaigns(user, query);
  }

  @Post()
  @ApiOperation({ summary: 'Tạo đợt huy động gắn với quỹ mình quản lý' })
  @ApiResponse({ status: 201, type: CampaignViewDto })
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateCampaignDto) {
    return this.campaigns.createCampaign(user, dto);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Chi tiết đợt huy động và tiến độ (chỉ tính khoản đã duyệt)' })
  @ApiResponse({ status: 200, type: CampaignViewDto })
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.campaigns.getCampaign(user, id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Sửa đợt huy động chưa đóng' })
  @ApiResponse({ status: 200, type: CampaignViewDto })
  @ApiResponse({ status: 409, description: 'Đợt đã đóng hoặc version đã cũ' })
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCampaignDto,
  ) {
    return this.campaigns.updateCampaign(user, id, dto);
  }

  @Post(':id/close')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Đóng đợt huy động; đóng sớm phải có lý do' })
  @ApiResponse({ status: 200, type: CampaignViewDto })
  @ApiResponse({ status: 409, description: 'Đợt đã đóng trước đó' })
  close(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CloseCampaignDto,
  ) {
    return this.campaigns.closeCampaign(user, id, dto);
  }
}
