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
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AuthUser, JwtAuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { BranchService } from './branch.service';
import { ClanService } from './clan.service';
import {
  ClanStatsDto,
  CreateBranchDto,
  CreateClanDto,
  ExportPersonalDataQueryDto,
  FindDuplicateProfilesQueryDto,
  ListBranchesQueryDto,
  ListProfilesQueryDto,
  ListRelationshipsQueryDto,
  PlaceProfileDto,
  RequestPersonalDataDeletionDto,
  TransferClanHeadDto,
  UpdateBranchDto,
  UpdateMyPersonalInfoDto,
  UpdateMyPrivacySettingsDto,
} from './dto';
import { ProfileUpdateRequestService } from './profile-update-request.service';
import { ProfileService } from './profile.service';
import { RelationshipService } from './relationship.service';
import { SuccessionService } from './succession.service';

@ApiTags('Clans (UC-07, UC-09)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('clans')
export class ClansController {
  constructor(
    private readonly clanService: ClanService,
    private readonly successionService: SuccessionService,
  ) {}

  @Get('init-status')
  @ApiOperation({
    summary: 'Check whether the system is empty and the caller can initialize a clan (UC-07)',
  })
  @ApiResponse({ status: 200, description: 'Initialization availability status' })
  getInitStatus(@CurrentUser() user: AuthUser) {
    return this.clanService.getInitStatus(user);
  }

  @Post()
  @ApiOperation({ summary: 'Initialize the first clan when the system is empty (UC-07)' })
  @ApiResponse({
    status: 201,
    description: 'Clan initialized successfully; caller is assigned CLAN_HEAD',
  })
  @ApiResponse({ status: 409, description: 'Clan already exists or account is already linked' })
  createClan(@CurrentUser() user: AuthUser, @Body() dto: CreateClanDto) {
    return this.clanService.createClan(user, dto);
  }

  @Get('current')
  @ApiOperation({ summary: 'Get the current clan of the authenticated linked member' })
  getCurrentClan(@CurrentUser() user: AuthUser) {
    return this.clanService.getCurrentClan(user);
  }

  @Get('current/stats')
  @ApiOperation({ summary: 'Thống kê tổng hợp nhẹ của dòng họ hiện tại (PR 3B)' })
  @ApiResponse({ status: 200, type: ClanStatsDto })
  getCurrentClanStats(@CurrentUser() user: AuthUser) {
    return this.clanService.getCurrentClanStats(user);
  }

  @Get(':clanId/succession-context')
  @ApiOperation({
    summary: 'Xem bối cảnh chuyển giao quyền Trưởng họ (UC-09, chỉ KTV của dòng họ)',
  })
  @ApiResponse({ status: 200, description: 'Thông tin Trưởng họ cũ và các Trưởng chi đương nhiệm' })
  @ApiResponse({ status: 403, description: 'Không phải Kỹ thuật viên của dòng họ này' })
  getSuccessionContext(
    @CurrentUser() user: AuthUser,
    @Param('clanId', ParseUUIDPipe) clanId: string,
  ) {
    return this.successionService.getSuccessionContext(user, clanId);
  }

  @Post(':clanId/transfer-clan-head')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Chuyển giao quyền Trưởng họ (UC-09, chỉ KTV của dòng họ thực hiện)',
  })
  @ApiResponse({ status: 200, description: 'Chuyển quyền thành công' })
  @ApiResponse({ status: 400, description: 'Dữ liệu, chi đồng ý hoặc nhánh ngoại lệ không hợp lệ' })
  @ApiResponse({ status: 403, description: 'Không phải Kỹ thuật viên của dòng họ này' })
  @ApiResponse({ status: 409, description: 'Trưởng họ cũ chưa qua đời, chưa đủ >50% hoặc xung đột' })
  transferClanHead(
    @CurrentUser() user: AuthUser,
    @Param('clanId', ParseUUIDPipe) clanId: string,
    @Body() dto: TransferClanHeadDto,
  ) {
    return this.successionService.transferClanHead(user, clanId, dto);
  }
}

@ApiTags('Branches (UC-08)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('branches')
export class BranchesController {
  constructor(private readonly branchService: BranchService) {}

  @Get()
  @ApiOperation({ summary: 'List branches in the current clan with cursor pagination and search' })
  listBranches(@CurrentUser() user: AuthUser, @Query() query: ListBranchesQueryDto) {
    return this.branchService.listBranches(user, query);
  }

  @Post()
  @ApiOperation({ summary: 'Create a new branch (CLAN_HEAD only)' })
  @ApiResponse({ status: 403, description: 'Caller is not CLAN_HEAD' })
  @ApiResponse({ status: 409, description: 'Branch name already exists in the clan' })
  createBranch(@CurrentUser() user: AuthUser, @Body() dto: CreateBranchDto) {
    return this.branchService.createBranch(user, dto);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Rename a branch or assign/clear its Branch Head (CLAN_HEAD only, BR-04)',
  })
  @ApiResponse({ status: 403, description: 'Caller is not CLAN_HEAD' })
  updateBranch(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateBranchDto,
  ) {
    return this.branchService.updateBranch(user, id, dto);
  }
}

@ApiTags('Profiles (UC-10, UC-11, UC-17, UC-18, UC-41)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('profiles')
export class ProfilesController {
  constructor(private readonly profileService: ProfileService) {}

  @Get()
  @ApiOperation({
    summary:
      'Tìm kiếm & liệt kê hồ sơ thành viên trong dòng họ (UC-17 / UI-12), đã qua bộ lọc 7 trường riêng tư và ẩn danh',
  })
  @ApiResponse({
    status: 200,
    description: 'Danh sách hồ sơ phân trang cursor đã qua bộ lọc 7 trường riêng tư',
  })
  @ApiResponse({
    status: 400,
    description: 'Tham số lọc không hợp lệ (ví dụ status=REMOVED đi kèm search theo tên)',
  })
  @ApiResponse({ status: 403, description: 'Tài khoản chưa liên kết hồ sơ trong dòng họ' })
  listProfiles(@CurrentUser() user: AuthUser, @Query() query: ListProfilesQueryDto) {
    return this.profileService.listProfiles(user, query);
  }

  @Get('duplicates')
  @ApiOperation({
    summary: 'Find suspected duplicate profiles by full name and optional birth date (UC-10)',
  })
  findPotentialDuplicates(
    @CurrentUser() user: AuthUser,
    @Query() query: FindDuplicateProfilesQueryDto,
  ) {
    return this.profileService.findPotentialDuplicates(user, query);
  }

  @Patch('me')
  @ApiOperation({
    summary:
      'Thành viên tự cập nhật các trường cá nhân được phép trên hồ sơ của chính mình (UC-11 / B3-06)',
    description:
      'Chỉ cho phép sửa phone, email, address, hometown, birthDate, bio (ảnh chân dung dùng luồng MediaAsset / portraitMediaId); kiểm tra expectedVersion (khóa lạc quan -> 409) và ghi audit.',
  })
  @ApiResponse({
    status: 200,
    description: 'Cập nhật thành công, trả về hồ sơ qua DTO lọc riêng tư',
  })
  @ApiResponse({
    status: 400,
    description: 'Dữ liệu đầu vào không hợp lệ hoặc không có trường thay đổi',
  })
  @ApiResponse({ status: 403, description: 'Tài khoản chưa liên kết hồ sơ thành viên' })
  @ApiResponse({ status: 409, description: 'Xung đột version (khóa lạc quan)' })
  updateMyProfile(@CurrentUser() user: AuthUser, @Body() dto: UpdateMyPersonalInfoDto) {
    return this.profileService.updateMyProfile(user, dto);
  }

  @Get('me/privacy')
  @ApiOperation({
    summary:
      'Xem cấu hình phạm vi hiển thị (CHI_TOI, TRONG_CHI, TOAN_HO) cho 7 trường cá nhân (UC-41 / B3-06)',
  })
  @ApiResponse({ status: 200, description: 'Cấu hình riêng tư hiện tại của 7 trường cá nhân' })
  @ApiResponse({ status: 403, description: 'Tài khoản chưa liên kết hồ sơ thành viên' })
  getMyPrivacySettings(@CurrentUser() user: AuthUser) {
    return this.profileService.getMyPrivacySettings(user);
  }

  @Put('me/privacy')
  @ApiOperation({
    summary:
      'Cập nhật cấu hình phạm vi hiển thị (CHI_TOI, TRONG_CHI, TOAN_HO) cho 7 trường cá nhân (UC-41 / B3-06)',
  })
  @ApiResponse({ status: 200, description: 'Cập nhật cấu hình riêng tư thành công và ghi audit' })
  @ApiResponse({
    status: 400,
    description: 'Phạm vi hiển thị không hợp lệ hoặc không có trường thay đổi',
  })
  @ApiResponse({ status: 403, description: 'Tài khoản chưa liên kết hồ sơ thành viên' })
  updateMyPrivacySettings(@CurrentUser() user: AuthUser, @Body() dto: UpdateMyPrivacySettingsDto) {
    return this.profileService.updateMyPrivacySettings(user, dto);
  }

  @Get('me/export')
  @ApiOperation({
    summary: 'Xuất gói dữ liệu cá nhân của chính tài khoản/hồ sơ đang đăng nhập (UC-41)',
  })
  @ApiResponse({ status: 200, description: 'Gói dữ liệu cá nhân JSON (không gồm mật khẩu/bí mật)' })
  @ApiResponse({ status: 403, description: 'Chưa liên kết hồ sơ hoặc cố xuất dữ liệu người khác' })
  exportMyPersonalData(
    @CurrentUser() user: AuthUser,
    @Query() query: ExportPersonalDataQueryDto,
  ) {
    return this.profileService.exportMyPersonalData(user, query);
  }

  @Post('me/anonymize')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Yêu cầu ẩn danh dữ liệu cá nhân và khóa tài khoản, giữ nguyên nút cây (BR-13), sổ quỹ và audit (UC-41)',
  })
  @ApiResponse({ status: 200, description: 'Đã ẩn danh dữ liệu cá nhân, đóng vai trò và khóa tài khoản' })
  @ApiResponse({ status: 400, description: 'Chưa xác nhận confirm = true' })
  @ApiResponse({ status: 403, description: 'Chưa liên kết hồ sơ hoặc cố xóa dữ liệu người khác' })
  @ApiResponse({ status: 409, description: 'Trưởng họ đang đương nhiệm không thể tự xóa dữ liệu cá nhân' })
  anonymizeMyPersonalData(
    @CurrentUser() user: AuthUser,
    @Body() dto: RequestPersonalDataDeletionDto,
  ) {
    return this.profileService.anonymizeMyPersonalData(user, dto);
  }

  @Get(':id/detail')
  @ApiOperation({
    summary:
      'Get member profile detail with relations and 7-field PrivacySetting masking (B3-03, B3-06 / UC-17, UC-18)',
  })
  @ApiResponse({
    status: 200,
    description: 'Chi tiết hồ sơ đã lọc 7 trường riêng tư cho ngăn kéo UI-10',
  })
  @ApiResponse({ status: 403, description: 'Tài khoản chưa liên kết hồ sơ trong dòng họ' })
  @ApiResponse({ status: 404, description: 'Không tìm thấy hồ sơ trong dòng họ' })
  getProfileDetail(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.profileService.getProfileDetail(user, id);
  }

  @Get(':id')
  @ApiOperation({
    summary:
      'Xem chi tiết hồ sơ thành viên theo ID (UC-18): lọc 7 trường riêng tư, che hồ sơ khuyết danh, kèm quan hệ trực hệ và version/updatedAt',
  })
  @ApiResponse({ status: 200, description: 'Hồ sơ thành viên đã lọc riêng tư + quan hệ trực hệ' })
  @ApiResponse({ status: 403, description: 'Tài khoản chưa liên kết hồ sơ trong dòng họ' })
  @ApiResponse({ status: 404, description: 'Không tìm thấy hồ sơ trong dòng họ' })
  getProfile(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.profileService.getProfileById(user, id);
  }
}

@ApiTags('Relationships (UC-10)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('relationships')
export class RelationshipsController {
  constructor(
    private readonly relationshipService: RelationshipService,
    private readonly updateRequests: ProfileUpdateRequestService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List active genealogy relationships in the current clan' })
  listRelationships(@CurrentUser() user: AuthUser, @Query() query: ListRelationshipsQueryDto) {
    return this.relationshipService.listRelationships(user, query);
  }

  @Post('place')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Nối hồ sơ đang chờ xếp vị trí vào cây gia phả (DIRECT nếu không còn ai duyệt, ngược lại tạo REQUEST)',
  })
  @ApiResponse({
    status: 200,
    description:
      'Trả { mode: DIRECT, relationship, placed } hoặc { mode: REQUEST, requestId }',
  })
  @ApiResponse({ status: 400, description: 'Thiếu lý do hoặc dữ liệu không hợp lệ' })
  @ApiResponse({ status: 403, description: 'Không có quyền quản lý cả hai hồ sơ' })
  @ApiResponse({ status: 409, description: 'Hồ sơ đã có vị trí trên cây gia phả' })
  placeProfile(@CurrentUser() user: AuthUser, @Body() dto: PlaceProfileDto) {
    return this.updateRequests.placeProfile(user, dto);
  }
}
