import { Module } from '@nestjs/common';
import { AuthGuardsModule } from '../auth/auth-guards.module';
import { ChatMemberGuard } from '../messaging/chat-member.guard';
import { CallRegistryService } from './call-registry.service';
import { CallController } from './call.controller';

@Module({
  imports: [AuthGuardsModule],
  controllers: [CallController],
  providers: [CallRegistryService, ChatMemberGuard],
  exports: [CallRegistryService],
})
export class CallingModule {}
