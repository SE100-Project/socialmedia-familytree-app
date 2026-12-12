import {
  Body,
  Controller,
  Delete,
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
import { BranchService } from './branch.service';
import { ClanService } from './clan.service';
import {
  CreateBranchDto,
  CreateClanDto,
  CreateProfileDto,
  CreateRelationshipDto,
  FindDuplicateProfilesQueryDto,
  ListBranchesQueryDto,
  ListProfilesQueryDto,
  ListRelationshipsQueryDto,
  SoftDeleteProfileQueryDto,
  UpdateBranchDto,
  UpdateProfileDto,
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

@ApiTags('Profiles (UC-10)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('profiles')
export class ProfilesController {
  constructor(private readonly profileService: ProfileService) {}

  @Get()
  @ApiOperation({ summary: 'List member profiles in the current clan with filters and pagination' })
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

  @Get(':id')
  @ApiOperation({
    summary: 'Get member profile detail (includes updatedAt for optimistic locking)',
  })
  getProfile(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.profileService.getProfileById(user, id);
  }

  @Post()
  @ApiOperation({ summary: 'Create a member profile within authorized branch scope (UC-10)' })
  createProfile(@CurrentUser() user: AuthUser, @Body() dto: CreateProfileDto) {
    return this.profileService.createProfile(user, dto);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Update a member profile with optimistic locking (expectedUpdatedAt) and branch RBAC',
  })
  @ApiResponse({ status: 409, description: 'Version conflict caused by concurrent modification' })
  updateProfile(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateProfileDto,
  ) {
    return this.profileService.updateProfile(user, id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Soft-delete a member profile (status = REMOVED, preserving tree nodes and edges)',
  })
  softDeleteProfile(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: SoftDeleteProfileQueryDto,
  ) {
    return this.profileService.softDeleteProfile(user, id, query.expectedUpdatedAt);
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

  @Post()
  @ApiOperation({
    summary: 'Create a PARENT_CHILD or SPOUSE relationship (blocks duplicates and ancestor cycles)',
  })
  @ApiResponse({
    status: 400,
    description: 'Self-reference, cross-clan link, contradictory edge, or ancestor cycle',
  })
  @ApiResponse({ status: 409, description: 'Relationship already exists' })
  createRelationship(@CurrentUser() user: AuthUser, @Body() dto: CreateRelationshipDto) {
    return this.relationshipService.createRelationship(user, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Soft-deactivate a genealogy relationship (sets active = false within branch scope)',
  })
  @ApiResponse({ status: 200, description: 'Relationship deactivated successfully' })
  @ApiResponse({
    status: 400,
    description: 'Relationship is already inactive or attached to a soft-deleted profile (BR-13)',
  })
  @ApiResponse({ status: 403, description: 'Caller lacks branch scope on one or both profiles' })
  @ApiResponse({ status: 404, description: 'Relationship not found in the current clan' })
  deactivateRelationship(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.relationshipService.deactivateRelationship(user, id);
  }
}
