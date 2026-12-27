import { Global, Module } from '@nestjs/common';
import { AuthGuardsModule } from '../auth/auth-guards.module';
import { EmailOutboxService } from './email-outbox.service';
import { MailTransport } from './mail.transport';
import { NotificationController } from './notification.controller';
import { NotificationService } from './notification.service';
import {
  DEFAULT_NOTIFICATION_STREAM_AUTH_CHECK_MS,
  DEFAULT_NOTIFICATION_STREAM_PING_MS,
  NOTIFICATION_STREAM_AUTH_CHECK_MS_TOKEN,
  NOTIFICATION_STREAM_PING_MS_TOKEN,
  NotificationStreamService,
} from './notification-stream.service';

@Global()
@Module({
  imports: [AuthGuardsModule],
  controllers: [NotificationController],
  providers: [
    MailTransport,
    NotificationService,
    EmailOutboxService,
    {
      provide: NOTIFICATION_STREAM_PING_MS_TOKEN,
      useValue: DEFAULT_NOTIFICATION_STREAM_PING_MS,
    },
    {
      provide: NOTIFICATION_STREAM_AUTH_CHECK_MS_TOKEN,
      useValue: DEFAULT_NOTIFICATION_STREAM_AUTH_CHECK_MS,
    },
    NotificationStreamService,
  ],
  exports: [
    NotificationService,
    MailTransport,
    EmailOutboxService,
    NotificationStreamService,
  ],
})
export class NotificationsModule {}
