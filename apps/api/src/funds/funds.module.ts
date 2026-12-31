import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PrismaModule } from '../prisma/prisma.module';
import { CampaignService } from './campaign.service';
import { ContributionService } from './contribution.service';
import { ContributionsController } from './contributions.controller';
import { ExpenseService } from './expense.service';
import { FundTransactionsController } from './expenses.controller';
import { FundAccessService } from './fund-access.service';
import { FundQueryService } from './fund-query.service';
import { FUND_DOMAIN_EVENT_BUS, FundDomainEventBus } from './fund.events';
import { FundService } from './fund.service';
import { CampaignsController, FundsController } from './funds.controller';

@Module({
  imports: [PrismaModule, AuthModule, AuditModule, NotificationsModule],
  controllers: [
    FundsController,
    CampaignsController,
    ContributionsController,
    FundTransactionsController,
  ],
  providers: [
    FundAccessService,
    FundService,
    FundQueryService,
    CampaignService,
    ContributionService,
    ExpenseService,
    FundDomainEventBus,
    { provide: FUND_DOMAIN_EVENT_BUS, useExisting: FundDomainEventBus },
  ],
  exports: [
    FundAccessService,
    FundService,
    FundQueryService,
    CampaignService,
    ContributionService,
    ExpenseService,
    FundDomainEventBus,
    FUND_DOMAIN_EVENT_BUS,
  ],
})
export class FundsModule {}
