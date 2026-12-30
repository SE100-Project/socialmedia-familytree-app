import { INestApplicationContext, Logger } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import type { Server, ServerOptions } from 'socket.io';
import { DEFAULT_WEB_ORIGIN, parseWebOrigins } from '../common/web-origins';

export const CHAT_WS_MAX_BUFFER_BYTES = 100_000;

type AdapterFactory = Parameters<Server['adapter']>[0];

export class ChatIoAdapter extends IoAdapter {
  private readonly adapterLogger = new Logger(ChatIoAdapter.name);
  private adapterConstructor: AdapterFactory | null = null;
  private redisClients: Array<{ quit: () => Promise<unknown> }> = [];

  constructor(appOrHttpServer: INestApplicationContext) {
    super(appOrHttpServer);
  }

  async connectToRedisIfConfigured(): Promise<void> {
    const redisUrl = process.env.REDIS_URL?.trim();
    if (!redisUrl) return;

    try {
      // Nạp động để giữ Redis hoàn toàn tùy chọn khi chạy 1 instance local/Free tier
      const [{ createAdapter }, { createClient }] = await Promise.all([
        import('@socket.io/redis-adapter' as string) as Promise<{
          createAdapter: (pub: unknown, sub: unknown) => AdapterFactory;
        }>,
        import('redis' as string) as Promise<{
          createClient: (opts: { url: string }) => {
            duplicate: () => {
              connect: () => Promise<unknown>;
              quit: () => Promise<unknown>;
              on: (ev: string, cb: (err: unknown) => void) => void;
            };
            connect: () => Promise<unknown>;
            quit: () => Promise<unknown>;
            on: (ev: string, cb: (err: unknown) => void) => void;
          };
        }>,
      ]);

      const pubClient = createClient({ url: redisUrl });
      const subClient = pubClient.duplicate();
      pubClient.on('error', (err) => this.adapterLogger.warn(`Redis pub error: ${String(err)}`));
      subClient.on('error', (err) => this.adapterLogger.warn(`Redis sub error: ${String(err)}`));
      await Promise.all([pubClient.connect(), subClient.connect()]);

      this.redisClients = [pubClient, subClient];
      this.adapterConstructor = createAdapter(pubClient, subClient);
      this.adapterLogger.log('Đã bật @socket.io/redis-adapter cho namespace /chat');
    } catch (err) {
      this.adapterLogger.warn(
        `Không bật được Redis adapter (${(err as Error).message}). Sẽ chạy ở chế độ 1 instance bộ nhớ.`,
      );
      this.adapterConstructor = null;
    }
  }

  override createIOServer(port: number, options?: Partial<ServerOptions>): Server {
    const configured = parseWebOrigins(process.env.WEB_ORIGIN);
    const allowedOrigins = (configured.length > 0 ? configured : [DEFAULT_WEB_ORIGIN]).map(
      (value) => new URL(value).origin,
    );

    const merged = {
      ...options,
      cors: {
        origin: allowedOrigins,
        credentials: true,
      },
      maxHttpBufferSize: CHAT_WS_MAX_BUFFER_BYTES,
    } as ServerOptions;

    const server = super.createIOServer(port, merged) as Server;
    if (this.adapterConstructor) {
      server.adapter(this.adapterConstructor);
    }
    return server;
  }

  override async close(server: Parameters<IoAdapter['close']>[0]): Promise<void> {
    try {
      await super.close(server);
    } finally {
      await Promise.allSettled(this.redisClients.map((client) => client.quit()));
      this.redisClients = [];
    }
  }
}
