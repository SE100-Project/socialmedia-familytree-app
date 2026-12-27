import { ModulesContainer } from '@nestjs/core';
import { Test, TestingModule } from '@nestjs/testing';
import { AppModule } from './app.module';
import { JwtAuthGuard } from './auth/auth.guard';
import { AuthService } from './auth/auth.service';
import { PolicyService } from './auth/policy.service';
import { TokenRevocationService } from './auth/token-revocation.service';
import { MediaService } from './media/media.service';
import { MailTransport } from './notifications/mail.transport';
import { NotificationStreamService } from './notifications/notification-stream.service';

describe('Ghép nối module', () => {
  let app: TestingModule;

  beforeAll(async () => {
    app = await Test.createTestingModule({ imports: [AppModule] }).compile();
  });

  afterAll(() => app.close());

  it('không module nào cần forwardRef', () => {
    // Nest không khởi động được nếu có vòng mà thiếu forwardRef, nên không còn forwardRef nghĩa là không còn vòng
    const withForwardRef: string[] = [];
    for (const { metatype } of app.get(ModulesContainer).values()) {
      const imports: Array<{ forwardRef?: unknown }> =
        Reflect.getMetadata('imports', metatype) ?? [];
      if (imports.some((item) => item?.forwardRef)) withForwardRef.push(metatype.name);
    }
    expect(withForwardRef).toEqual([]);
  });

  // Các phụ thuộc này khai báo @Optional() nên ghép thiếu module thì Nest không báo lỗi
  it('phụ thuộc tùy chọn của xác thực và thông báo vẫn được nạp', () => {
    expect(app.get(AuthService, { strict: false })).toMatchObject({
      media: expect.any(MediaService),
      mail: expect.any(MailTransport),
    });
    expect(app.get(NotificationStreamService, { strict: false })).toMatchObject({
      tokenRevocation: expect.any(TokenRevocationService),
    });
    expect(app.get(MediaService, { strict: false })).toMatchObject({
      policy: expect.any(PolicyService),
    });
  });

  it('mọi JwtAuthGuard đều kiểm tra được token đã thu hồi', () => {
    const guards = [...app.get(ModulesContainer).values()].flatMap((module) =>
      [...module.providers.values(), ...module.injectables.values()]
        .filter((wrapper) => wrapper.metatype === JwtAuthGuard)
        .map((wrapper) => ({ module: module.metatype.name, guard: wrapper.instance })),
    );
    expect(guards.length).toBeGreaterThan(1);
    for (const { module, guard } of guards) {
      expect({ module, guard }).toMatchObject({
        guard: { tokenRevocation: expect.any(TokenRevocationService) },
      });
    }
  });
});
