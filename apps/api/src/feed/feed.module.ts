import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { PrismaModule } from '../prisma/prisma.module';
import { FeedController } from './feed.controller';
import { DefaultFeedMediaStorage, FEED_MEDIA_STORAGE } from './feed-media-storage.port';
import { FeedService } from './feed.service';

@Module({
  imports: [PrismaModule, AuthModule, AuditModule],
  controllers: [FeedController],
  providers: [
    DefaultFeedMediaStorage,
    { provide: FEED_MEDIA_STORAGE, useExisting: DefaultFeedMediaStorage },
    FeedService,
  ],
  exports: [FeedService, FEED_MEDIA_STORAGE],
})
export class FeedModule {}
