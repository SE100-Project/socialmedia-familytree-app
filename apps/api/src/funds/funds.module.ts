import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { PrismaModule } from '../prisma/prisma.module';
import { CampaignService } from './campaign.service';
import { FundAccessService } from './fund-access.service';
import { FUND_DOMAIN_EVENT_BUS, FundDomainEventBus } from './fund.events';
import { FundService } from './fund.service';
import { CampaignsController, FundsController } from './funds.controller';

@Module({
  imports: [PrismaModule, AuthModule, AuditModule],
  controllers: [FundsController, CampaignsController],
  providers: [
    FundAccessService,
    FundService,
    CampaignService,
    FundDomainEventBus,
    { provide: FUND_DOMAIN_EVENT_BUS, useExisting: FundDomainEventBus },
  ],
  exports: [
    FundAccessService,
    FundService,
    CampaignService,
    FundDomainEventBus,
    FUND_DOMAIN_EVENT_BUS,
  ],
})
export class FundsModule {}
