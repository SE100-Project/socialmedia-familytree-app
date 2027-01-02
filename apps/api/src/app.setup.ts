import { Logger, ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { HttpExceptionFilter } from './common/http-exception.filter';
import { createHttpRateLimitMiddleware } from './common/http-rate-limit';
import { REQUEST_ID_HEADER, requestContext } from './common/request-context';
import { isDevOrTestEnv } from './common/runtime-env';
import { securityHeadersMiddleware } from './common/security-headers';
import { parseTrustProxy } from './common/trust-proxy';
import { DEFAULT_WEB_ORIGIN, parseWebOrigins } from './common/web-origins';

/** Cấu hình HTTP dùng chung cho máy chủ thật và kiểm thử. */
export function configureApp(app: NestExpressApplication): void {
  app.disable('x-powered-by');
  app.use(requestContext);
  app.use(securityHeadersMiddleware);

  // NFR-02: Chỉ tin X-Forwarded-For từ proxy được cấu hình qua TRUST_PROXY; mặc định dùng IP kết nối trực tiếp
  if (process.env.TRUST_PROXY?.trim().toLowerCase() === 'true') {
    new Logger('Bootstrap').warn(
      'TRUST_PROXY=true không được hỗ trợ (cho phép giả mạo IP). Hãy đặt số hop hoặc dải IP proxy tin cậy.',
    );
  }
  app.set('trust proxy', parseTrustProxy(process.env.TRUST_PROXY));

  app.setGlobalPrefix('api');
  const webOrigins = parseWebOrigins(process.env.WEB_ORIGIN);
  app.enableCors({
    origin: (webOrigins.length > 0 ? webOrigins : [DEFAULT_WEB_ORIGIN]).map(
      (value) => new URL(value).origin,
    ),
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', REQUEST_ID_HEADER],
    exposedHeaders: [REQUEST_ID_HEADER, 'X-RateLimit-Limit', 'X-RateLimit-Remaining', 'Retry-After'],
    maxAge: 600,
  });

  // Đặt sau CORS và trust proxy để phản hồi 429 vẫn giữ đủ CORS header và dùng đúng IP client tin cậy
  app.use(createHttpRateLimitMiddleware());

  // whitelist: bỏ field lạ; forbidNonWhitelisted: báo lỗi nếu client gửi field không khai báo (NFR-08)
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );

  // Bộ lọc ngoại lệ toàn cục: chuẩn hóa định dạng lỗi cho frontend (NFR-08)
  app.useGlobalFilters(new HttpExceptionFilter());

  // Hợp đồng API cho frontend: http://localhost:3000/api/docs. Máy chủ thật không công khai danh sách API.
  if (isDevOrTestEnv()) {
    const doc = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('Gia phả API').setVersion('0.1').addBearerAuth().build(),
    );
    SwaggerModule.setup('api/docs', app, doc);
  }
}
