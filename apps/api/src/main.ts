import 'reflect-metadata';
import type { Server as HttpServer } from 'node:http';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import { AppLogger } from './common/app-logger';
import { ChatIoAdapter } from './messaging/chat-io.adapter';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: new AppLogger(),
  });
  configureApp(app);

  const chatIoAdapter = new ChatIoAdapter(app);
  await chatIoAdapter.connectToRedisIfConfigured();
  app.useWebSocketAdapter(chatIoAdapter);

  // SIGTERM/SIGINT (docker stop, Ctrl+C) phải chạy onModuleDestroy: chờ email đang gửi, đóng SSE và kết nối CSDL
  app.enableShutdownHooks();

  await app.listen(process.env.PORT ?? 3000);

  // Giữ kết nối keep-alive dài hơn ngưỡng idle 60s của Render/Nginx/ALB để tránh lỗi 502 gián đoạn
  const httpServer = app.getHttpServer() as HttpServer;
  httpServer.keepAliveTimeout = 65_000;
  httpServer.headersTimeout = 66_000;
}

bootstrap().catch((err: unknown) => {
  const logger = new Logger('Bootstrap');
  logger.error(
    `Khởi động máy chủ thất bại: ${err instanceof Error ? err.message : String(err)}`,
    err instanceof Error ? err.stack : undefined,
  );
  process.exit(1);
});
