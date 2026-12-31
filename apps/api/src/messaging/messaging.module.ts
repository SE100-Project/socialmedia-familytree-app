import { Module } from '@nestjs/common';
import { AuthGuardsModule } from '../auth/auth-guards.module';
import { CallingModule } from '../calling/calling.module';
import { MediaModule } from '../media/media.module';
import { BlockService } from './block.service';
import { ChatMemberGuard } from './chat-member.guard';
import { ChatGateway } from './chat.gateway';
import { ConversationSyncService } from './conversation-sync.service';
import { ConversationService } from './conversation.service';
import { MessageService } from './message.service';
import { MessagingController } from './messaging.controller';
import { PresenceService } from './presence.service';

@Module({
  imports: [AuthGuardsModule, MediaModule, CallingModule],
  controllers: [MessagingController],
  providers: [
    ChatMemberGuard,
    PresenceService,
    ConversationSyncService,
    BlockService,
    ConversationService,
    MessageService,
    ChatGateway,
  ],
  exports: [
    ChatMemberGuard,
    PresenceService,
    ConversationSyncService,
    BlockService,
    ConversationService,
    MessageService,
    ChatGateway,
  ],
})
export class MessagingModule {}
