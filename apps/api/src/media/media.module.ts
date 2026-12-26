import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuditModule } from '../audit/audit.module';
import { AuthGuardsModule } from '../auth/auth-guards.module';
import { MediaCleanupService } from './media-cleanup.service';
import { MediaController } from './media.controller';
import { MediaService } from './media.service';
import { StorageClient } from './storage.client';

@Module({
  imports: [ConfigModule, AuthGuardsModule, AuditModule],
  controllers: [MediaController],
  providers: [StorageClient, MediaService, MediaCleanupService],
  exports: [MediaService, StorageClient, MediaCleanupService],
})
export class MediaModule {}
