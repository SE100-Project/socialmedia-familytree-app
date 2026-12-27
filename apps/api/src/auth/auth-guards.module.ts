import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule, JwtSignOptions } from '@nestjs/jwt';
import { JwtAuthGuard } from './auth.guard';
import { LoginRateLimitService } from './login-rate-limit.service';
import { PolicyService } from './policy.service';
import { RolesGuard } from './roles.guard';
import { TokenRevocationService } from './token-revocation.service';

/**
 * Phần kiểm tra phiên và quyền mà module nào cũng cần. Không được import module nghiệp vụ:
 * `AuthModule` dùng `MediaModule`, nên module mà `AuthModule` phụ thuộc phải import module này thay cho `AuthModule`.
 */
@Module({
  imports: [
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
  providers: [
    JwtAuthGuard,
    PolicyService,
    RolesGuard,
    TokenRevocationService,
    LoginRateLimitService,
  ],
  exports: [JwtAuthGuard, PolicyService, RolesGuard, TokenRevocationService, LoginRateLimitService],
})
export class AuthGuardsModule {}
