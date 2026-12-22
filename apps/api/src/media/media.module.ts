import { forwardRef, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { MediaCleanupService } from './media-cleanup.service';
import { MediaController } from './media.controller';
import { MediaService } from './media.service';
import { StorageClient } from './storage.client';

@Module({
  imports: [ConfigModule, forwardRef(() => AuthModule), forwardRef(() => AuditModule)],
  controllers: [MediaController],
  providers: [StorageClient, MediaService, MediaCleanupService],
  exports: [MediaService, StorageClient, MediaCleanupService],
})
export class MediaModule {}
