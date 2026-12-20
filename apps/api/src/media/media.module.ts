import { forwardRef, Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MediaController } from './media.controller';
import { MediaService } from './media.service';
import { StorageClient } from './storage.client';

@Module({
  imports: [forwardRef(() => AuthModule)],
  controllers: [MediaController],
  providers: [StorageClient, MediaService],
  exports: [MediaService, StorageClient],
})
export class MediaModule {}
