import { Module } from '@nestjs/common';
import { EventsModule } from '../events/events.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PrismaModule } from '../prisma/prisma.module';
import { EventReminderService } from './event-reminder.service';

@Module({
  imports: [PrismaModule, NotificationsModule, EventsModule],
  providers: [EventReminderService],
  exports: [EventReminderService],
})
export class EventRemindersModule {}
