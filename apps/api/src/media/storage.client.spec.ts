import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ConfigService } from '@nestjs/config';
import { StorageClient } from './storage.client';

describe('StorageClient khi kho lưu trữ gặp sự cố', () => {
  let server: Server;

  async function connect(handler: RequestListener): Promise<StorageClient> {
    server = createServer(handler);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const config = new ConfigService({
      STORAGE_ENDPOINT: `http://127.0.0.1:${port}`,
      STORAGE_ACCESS_KEY: 'test',
      STORAGE_SECRET_KEY: 'test',
    });
    return new StorageClient(config, 200);
  }

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  it('không trả lời: báo lỗi quá hạn thay vì chờ mãi', async () => {
    const client = await connect(() => undefined);
    await expect(client.headObject('a.jpg')).rejects.toMatchObject({ name: 'TimeoutError' });
  });

  it('treo giữa chừng khi đang gửi nội dung: báo lỗi', async () => {
    const client = await connect((_req, res) => {
      res.writeHead(200, { 'Content-Length': '1000' });
      res.write('mot phan');
    });
    await expect(client.getObjectBuffer('a.jpg')).rejects.toThrow();
  });

  it('deleteObject không ném lỗi mà trả false, xóa được thì trả true', async () => {
    let status = 500;
    const client = await connect((_req, res) => {
      res.writeHead(status);
      res.end();
    });
    await expect(client.deleteObject('a.jpg')).resolves.toBe(false);
    status = 204;
    await expect(client.deleteObject('a.jpg')).resolves.toBe(true);
  });
});
