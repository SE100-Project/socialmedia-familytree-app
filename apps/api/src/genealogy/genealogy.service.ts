import { Injectable } from '@nestjs/common';
import { Clan, Relationship } from '@prisma/client';
import { AuthUser } from '../auth/auth.guard';
import { PaginatedResult } from '../common/pagination.dto';
import { BranchService, BranchView } from './branch.service';
import { ClanInitStatus, ClanService, InitClanResult } from './clan.service';
import {
  CreateBranchDto,
  CreateClanDto,
  CreateRelationshipDto,
  ListBranchesQueryDto,
  ListRelationshipsQueryDto,
  UpdateBranchDto,
} from './dto';
import { RelationshipService } from './relationship.service';

export type { BranchHeadSummary, BranchView } from './branch.service';
export type { ClanInitStatus, InitClanResult } from './clan.service';

/**
 * Facade delegating genealogy operations to ClanService, BranchService, and RelationshipService.
 */
@Injectable()
export class GenealogyService {
  constructor(
    private readonly clanService: ClanService,
    private readonly branchService: BranchService,
    private readonly relationshipService: RelationshipService,
  ) {}

  getInitStatus(user: AuthUser): Promise<ClanInitStatus> {
    return this.clanService.getInitStatus(user);
  }

  createClan(user: AuthUser, dto: CreateClanDto): Promise<InitClanResult> {
    return this.clanService.createClan(user, dto);
  }

  getCurrentClan(user: AuthUser): Promise<Clan> {
    return this.clanService.getCurrentClan(user);
  }

  listBranches(user: AuthUser, query: ListBranchesQueryDto): Promise<PaginatedResult<BranchView>> {
    return this.branchService.listBranches(user, query);
  }

  createBranch(user: AuthUser, dto: CreateBranchDto): Promise<BranchView> {
    return this.branchService.createBranch(user, dto);
  }

  updateBranch(user: AuthUser, branchId: string, dto: UpdateBranchDto): Promise<BranchView> {
    return this.branchService.updateBranch(user, branchId, dto);
  }

  createRelationship(user: AuthUser, dto: CreateRelationshipDto): Promise<Relationship> {
    return this.relationshipService.createRelationship(user, dto);
  }

  listRelationships(user: AuthUser, query: ListRelationshipsQueryDto): Promise<Relationship[]> {
    return this.relationshipService.listRelationships(user, query);
  }

  deactivateRelationship(user: AuthUser, relationshipId: string): Promise<Relationship> {
    return this.relationshipService.deactivateRelationship(user, relationshipId);
  }
}
