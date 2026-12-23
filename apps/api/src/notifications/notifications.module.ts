import { forwardRef, Global, Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { EmailOutboxService } from './email-outbox.service';
import { MailTransport } from './mail.transport';
import { NotificationController } from './notification.controller';
import { NotificationService } from './notification.service';

@Global()
@Module({
  imports: [forwardRef(() => AuthModule)],
  controllers: [NotificationController],
  providers: [MailTransport, NotificationService, EmailOutboxService],
  exports: [NotificationService, MailTransport, EmailOutboxService],
})
export class NotificationsModule {}
