import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { MediaModule } from '../media/media.module';
import { PrismaModule } from '../prisma/prisma.module';
import { FundExpenseController } from './fund-expense.controller';
import { FundExpenseService } from './fund-expense.service';
import { FUND_LEDGER_CONTRACT } from './fund-ledger.contract';

@Module({
  imports: [PrismaModule, AuthModule, AuditModule, MediaModule],
  controllers: [FundExpenseController],
  providers: [
    FundExpenseService,
    {
      provide: FUND_LEDGER_CONTRACT,
      useExisting: FundExpenseService,
    },
  ],
  exports: [FundExpenseService, FUND_LEDGER_CONTRACT],
})
export class FundsModule {}
