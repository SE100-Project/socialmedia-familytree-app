import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { AuthModule } from '../auth/auth.module';
import { GenealogyModule } from '../genealogy/genealogy.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { TreeModule } from '../tree/tree.module';
import { MessagingModule } from '../messaging/messaging.module';
import { JoinController } from './join.controller';
import { JoinService } from './join.service';

@Module({
  imports: [PrismaModule, AuthModule, GenealogyModule, NotificationsModule, TreeModule, MessagingModule],
  controllers: [JoinController],
  providers: [JoinService],
  exports: [JoinService],
})
export class JoinModule {}
