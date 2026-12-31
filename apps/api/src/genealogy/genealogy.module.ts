import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MediaModule } from '../media/media.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { TreeModule } from '../tree/tree.module';
import { MessagingModule } from '../messaging/messaging.module';
import { BranchService } from './branch.service';
import { ClanService } from './clan.service';
import { GENEALOGY_DOMAIN_EVENT_BUS, GenealogyDomainEventBus } from './death-record.events';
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
import { SuccessionService } from './succession.service';

@Module({
  imports: [AuthModule, MediaModule, TreeModule, NotificationsModule, MessagingModule],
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
    GenealogyDomainEventBus,
    {
      provide: GENEALOGY_DOMAIN_EVENT_BUS,
      useExisting: GenealogyDomainEventBus,
    },
    ProfileUpdateRequestService,
    SuccessionService,
    GenealogyService,
  ],
  exports: [
    ClanService,
    BranchService,
    ProfileService,
    RelationshipService,
    GenealogyDomainEventBus,
    GENEALOGY_DOMAIN_EVENT_BUS,
    ProfileUpdateRequestService,
    SuccessionService,
    GenealogyService,
  ],
})
export class GenealogyModule {}
