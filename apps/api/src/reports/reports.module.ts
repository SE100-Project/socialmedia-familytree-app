import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PrismaModule } from '../prisma/prisma.module';
import { EngagementReportService } from './engagement-report.service';
import { ReportsController } from './reports.controller';

@Module({
  imports: [PrismaModule, AuthModule],
  controllers: [ReportsController],
  providers: [EngagementReportService],
  exports: [EngagementReportService],
})
export class ReportsModule {}
