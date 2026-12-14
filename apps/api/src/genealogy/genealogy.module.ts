import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { TreeModule } from '../tree/tree.module';
import { BranchService } from './branch.service';
import { ClanService } from './clan.service';
import {
  BranchesController,
  ClansController,
  ProfilesController,
  RelationshipsController,
} from './genealogy.controller';
import { GenealogyService } from './genealogy.service';
import { ProfileUpdateRequestsController } from './profile-update-request.controller';
import { ProfileUpdateRequestService } from './profile-update-request.service';
import { ProfileService } from './profile.service';
import { RelationshipService } from './relationship.service';

@Module({
  imports: [AuthModule, TreeModule],
  controllers: [
    ClansController,
    BranchesController,
    ProfilesController,
    RelationshipsController,
    ProfileUpdateRequestsController,
  ],
  providers: [
    ClanService,
    BranchService,
    ProfileService,
    RelationshipService,
    ProfileUpdateRequestService,
    GenealogyService,
  ],
  exports: [
    ClanService,
    BranchService,
    ProfileService,
    RelationshipService,
    ProfileUpdateRequestService,
    GenealogyService,
  ],
})
export class GenealogyModule {}
