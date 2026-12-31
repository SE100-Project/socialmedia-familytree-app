import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { EventsModule } from '../events/events.module';
import { FundsModule } from '../funds/funds.module';
import { MediaModule } from '../media/media.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PrismaModule } from '../prisma/prisma.module';
import { CommentService } from './comment.service';
import { CommentsController } from './comments.controller';
import { FeedContextService } from './feed-context.service';
import { FeedController } from './feed.controller';
import { FeedEmbedService } from './feed-embed.service';
import { FeedEventCardService } from './feed-event-card.service';
import { FeedFundCardService } from './feed-fund-card.service';
import { FeedMediaService } from './feed-media.service';
import { FeedMentionService } from './feed-mention.service';
import { FeedModerationService } from './feed-moderation.service';
import { FeedService } from './feed.service';
import { FeedShareService } from './feed-share.service';
import { PostTagService } from './post-tag.service';
import { PostService } from './post.service';
import { ProfileWallController } from './profile-wall.controller';
import { ProfileWallService } from './profile-wall.service';
import { ReactionService } from './reaction.service';

@Module({
  imports: [
    PrismaModule,
    AuthModule,
    AuditModule,
    MediaModule,
    NotificationsModule,
    EventsModule,
    FundsModule,
  ],
  controllers: [FeedController, CommentsController, ProfileWallController],
  providers: [
    FeedContextService,
    FeedMediaService,
    FeedEmbedService,
    FeedEventCardService,
    FeedFundCardService,
    FeedMentionService,
    FeedShareService,
    ReactionService,
    CommentService,
    PostTagService,
    FeedModerationService,
    PostService,
    ProfileWallService,
    FeedService,
  ],
  exports: [
    FeedService,
    FeedEventCardService,
    FeedFundCardService,
    PostTagService,
    ProfileWallService,
  ],
})
export class FeedModule {}
