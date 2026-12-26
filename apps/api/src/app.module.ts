import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './prisma/prisma.module';
import { HealthController } from './health/health.controller';
import { AuthModule } from './auth/auth.module';
import { AuditModule } from './audit/audit.module';
import { NotificationsModule } from './notifications/notifications.module';
import { JoinModule } from './join/join.module';
import { GenealogyModule } from './genealogy/genealogy.module';
import { SupportModule } from './support/support.module';
import { InvitationsModule } from './invitations/invitations.module';
import { TreeModule } from './tree/tree.module';
import { FeedModule } from './feed/feed.module';
import { MediaModule } from './media/media.module';
import { EventsModule } from './events/events.module';
import { FundsModule } from './funds/funds.module';
import { EventRemindersModule } from './event-reminders/event-reminders.module';
import { ReportsModule } from './reports/reports.module';

// Modular monolith: mỗi nhóm use case là một module (xem docs/architecture.md).
// Thêm module mới (genealogy, tree, feed, events, funds, reports, audit...) vào imports ở đây.
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    PrismaModule,
    AuthModule,
    AuditModule,
    NotificationsModule,
    JoinModule,
    GenealogyModule,
    TreeModule,
    FeedModule,
    MediaModule,
    EventsModule,
    EventRemindersModule,
    FundsModule,
    ReportsModule,
    InvitationsModule,
    SupportModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
