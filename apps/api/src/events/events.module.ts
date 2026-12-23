import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { GenealogyModule } from '../genealogy/genealogy.module';
import { PrismaModule } from '../prisma/prisma.module';
import { EventsController } from './event.controller';
import { EVENT_SCHEDULE_PROVIDER } from './event-schedule.contract';
import { EVENT_DOMAIN_EVENT_BUS, EventDomainEventBus } from './event.events';
import { EventService } from './event.service';
import { MemorialCalendarService } from './memorial-calendar.service';

@Module({
  imports: [PrismaModule, AuthModule, AuditModule, GenealogyModule],
  controllers: [EventsController],
  providers: [
    EventDomainEventBus,
    {
      provide: EVENT_DOMAIN_EVENT_BUS,
      useExisting: EventDomainEventBus,
    },
    MemorialCalendarService,
    EventService,
    {
      provide: EVENT_SCHEDULE_PROVIDER,
      useExisting: EventService,
    },
  ],
  exports: [
    EventDomainEventBus,
    EVENT_DOMAIN_EVENT_BUS,
    MemorialCalendarService,
    EventService,
    EVENT_SCHEDULE_PROVIDER,
  ],
})
export class EventsModule {}
