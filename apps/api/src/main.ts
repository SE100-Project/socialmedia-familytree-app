import 'reflect-metadata';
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
}
bootstrap();
