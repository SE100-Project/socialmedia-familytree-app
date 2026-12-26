import { forwardRef, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule, JwtSignOptions } from '@nestjs/jwt';
import { MediaModule } from '../media/media.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './auth.guard';
import { GoogleTokenVerifier } from './google-token-verifier.service';
import { LoginRateLimitService } from './login-rate-limit.service';
import { PolicyService } from './policy.service';
import { RolesGuard } from './roles.guard';
import { TokenRevocationService } from './token-revocation.service';

@Module({
  imports: [
    ConfigModule,
    forwardRef(() => MediaModule),
    JwtModule.registerAsync({
      global: true,
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (cfg: ConfigService) => ({
        secret: cfg.getOrThrow<string>('JWT_ACCESS_SECRET'), // thiếu biến môi trường => app không khởi động
        signOptions: {
          // Định dạng đã được validateEnv kiểm tra khi khởi động
          expiresIn: (cfg.get<string>('JWT_ACCESS_TTL')?.trim() ||
            '15m') as JwtSignOptions['expiresIn'],
        },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    GoogleTokenVerifier,
    JwtAuthGuard,
    PolicyService,
    RolesGuard,
    TokenRevocationService,
    LoginRateLimitService,
  ],
  exports: [
    JwtAuthGuard,
    PolicyService,
    RolesGuard,
    TokenRevocationService,
    LoginRateLimitService,
  ],
})
export class AuthModule {}
