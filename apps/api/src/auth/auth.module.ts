import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MediaModule } from '../media/media.module';
import { AuthController } from './auth.controller';
import { AuthGuardsModule } from './auth-guards.module';
import { AuthService } from './auth.service';
import { GoogleTokenVerifier } from './google-token-verifier.service';
import { RefreshTokenService } from './refresh-token.service';

@Module({
  imports: [ConfigModule, AuthGuardsModule, MediaModule],
  controllers: [AuthController],
  providers: [AuthService, GoogleTokenVerifier, RefreshTokenService],
  exports: [AuthGuardsModule, RefreshTokenService],
})
export class AuthModule {}
