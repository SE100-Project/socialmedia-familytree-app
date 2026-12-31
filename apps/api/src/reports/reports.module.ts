import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { FundsModule } from '../funds/funds.module';
import { PrismaModule } from '../prisma/prisma.module';
import { ContributionReportService } from './contribution-report.service';
import { DemographicReportService } from './demographic-report.service';
import { EngagementReportService } from './engagement-report.service';
import { FinancialReportService } from './financial-report.service';
import { ReportScopeService } from './report-scope.service';
import { ReportsController } from './reports.controller';

@Module({
  imports: [PrismaModule, AuthModule, AuditModule, FundsModule],
  controllers: [ReportsController],
  providers: [
    ReportScopeService,
    FinancialReportService,
    ContributionReportService,
    DemographicReportService,
    EngagementReportService,
  ],
  exports: [EngagementReportService],
})
export class ReportsModule {}
