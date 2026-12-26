import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Logger, ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { HttpExceptionFilter } from './common/http-exception.filter';
import { parseTrustProxy } from './common/trust-proxy';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // NFR-02: Chỉ tin X-Forwarded-For từ proxy được cấu hình qua TRUST_PROXY; mặc định dùng IP kết nối trực tiếp
  if (process.env.TRUST_PROXY?.trim().toLowerCase() === 'true') {
    new Logger('Bootstrap').warn(
      'TRUST_PROXY=true không được hỗ trợ (cho phép giả mạo IP). Hãy đặt số hop hoặc dải IP proxy tin cậy.',
    );
  }
  app.set('trust proxy', parseTrustProxy(process.env.TRUST_PROXY));

  app.setGlobalPrefix('api');
  app.enableCors({ origin: process.env.WEB_ORIGIN ?? 'http://localhost:5173' });

  // whitelist: bỏ field lạ; forbidNonWhitelisted: báo lỗi nếu client gửi field không khai báo (NFR-08)
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );

  // Bộ lọc ngoại lệ toàn cục: chuẩn hóa định dạng lỗi cho frontend (NFR-08)
  app.useGlobalFilters(new HttpExceptionFilter());

  const doc = SwaggerModule.createDocument(
    app,
    new DocumentBuilder().setTitle('Gia phả API').setVersion('0.1').addBearerAuth().build(),
  );
  SwaggerModule.setup('api/docs', app, doc); // hợp đồng API cho frontend: http://localhost:3000/api/docs

  // SIGTERM/SIGINT (docker stop, Ctrl+C) phải chạy onModuleDestroy: chờ email đang gửi, đóng SSE và kết nối CSDL
  app.enableShutdownHooks();

  await app.listen(process.env.PORT ?? 3000);
}
bootstrap();
