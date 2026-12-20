import {
  Body,
  Controller,
  Get,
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
import { BranchService } from './branch.service';
import { ClanService } from './clan.service';
import {
  CreateBranchDto,
  CreateClanDto,
  FindDuplicateProfilesQueryDto,
  ListBranchesQueryDto,
  ListProfilesQueryDto,
  ListRelationshipsQueryDto,
  UpdateBranchDto,
} from './dto';
import { ProfileService } from './profile.service';
import { RelationshipService } from './relationship.service';

@ApiTags('Clans (UC-07)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('clans')
export class ClansController {
  constructor(private readonly clanService: ClanService) {}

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

@ApiTags('Profiles (UC-10, UC-17, UC-18)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('profiles')
export class ProfilesController {
  constructor(private readonly profileService: ProfileService) {}

  @Get()
  @ApiOperation({
    summary:
      'Tìm kiếm & liệt kê hồ sơ thành viên trong dòng họ (UC-17 / UI-12), đã lọc quyền riêng tư và ẩn danh',
  })
  @ApiResponse({
    status: 200,
    description: 'Danh sách hồ sơ phân trang cursor đã qua bộ lọc riêng tư',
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

  @Get(':id/detail')
  @ApiOperation({
    summary:
      'Get member profile detail with relations and PrivacySetting contact masking (B3-03 / UC-17, UC-18)',
  })
  @ApiResponse({ status: 200, description: 'Chi tiết hồ sơ đã lọc riêng tư cho ngăn kéo UI-10' })
  @ApiResponse({ status: 403, description: 'Tài khoản chưa liên kết hồ sơ trong dòng họ' })
  @ApiResponse({ status: 404, description: 'Không tìm thấy hồ sơ trong dòng họ' })
  getProfileDetail(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.profileService.getProfileDetail(user, id);
  }

  @Get(':id')
  @ApiOperation({
    summary:
      'Xem chi tiết hồ sơ thành viên theo ID (UC-18): lọc quyền riêng tư, che hồ sơ khuyết danh, kèm quan hệ trực hệ và updatedAt',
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
  constructor(private readonly relationshipService: RelationshipService) {}

  @Get()
  @ApiOperation({ summary: 'List active genealogy relationships in the current clan' })
  listRelationships(@CurrentUser() user: AuthUser, @Query() query: ListRelationshipsQueryDto) {
    return this.relationshipService.listRelationships(user, query);
  }
}
