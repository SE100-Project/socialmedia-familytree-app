import * as fs from 'node:fs';
import * as path from 'node:path';
import { PrismaClient } from '@prisma/client';

/**
 * Khóa advisory mức session dùng riêng để cô lập các spec thao tác với dòng EMAIL
 * hoặc gọi EmailOutboxService.processBatch khi Jest chạy nhiều worker song song
 * trên cùng một CSDL PostgreSQL.
 *
 * Dùng 2 khóa nguyên (int4, int4) tách biệt hoàn toàn không gian khóa với
 * pg_advisory_xact_lock(bigint) của trigger Relationship.
 */
const EMAIL_OUTBOX_LOCK_CLASS_ID = 27048;
const EMAIL_OUTBOX_LOCK_OBJ_ID = 1;

function resolveDatabaseUrl(): string {
  const fromEnv = process.env.DATABASE_URL?.trim();
  if (fromEnv) {
    return fromEnv;
  }

  const envPath = path.resolve(__dirname, '../../../.env');
  if (fs.existsSync(envPath)) {
    const content = fs.readFileSync(envPath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) {
        continue;
      }
      const match = /^DATABASE_URL\s*=\s*(.+)$/.exec(line);
      if (match) {
        const value = match[1].trim().replace(/^["']|["']$/g, '');
        if (value) {
          return value;
        }
      }
    }
  }

  throw new Error('Không tìm thấy DATABASE_URL để lấy khóa cô lập email outbox trong test');
}

function buildSingleConnectionDatabaseUrl(baseUrl: string): string {
  const parsed = new URL(baseUrl);
  parsed.searchParams.set('connection_limit', '1');
  return parsed.toString();
}

/**
 * Lấy khóa độc quyền mức session trên một PrismaClient riêng (connection_limit=1)
 * và giữ kết nối suốt thời gian khóa cho đến khi gọi hàm release trả về.
 */
export async function acquireEmailOutboxTestLock(): Promise<() => Promise<void>> {
  const lockUrl = buildSingleConnectionDatabaseUrl(resolveDatabaseUrl());
  const lockClient = new PrismaClient({
    datasources: {
      db: { url: lockUrl },
    },
  });

  await lockClient.$connect();

  try {
    await lockClient.$executeRaw`
      SELECT pg_advisory_lock(${EMAIL_OUTBOX_LOCK_CLASS_ID}::integer, ${EMAIL_OUTBOX_LOCK_OBJ_ID}::integer)
    `;
  } catch (err) {
    await lockClient.$disconnect().catch(() => undefined);
    throw err;
  }

  let released = false;
  return async () => {
    if (released) {
      return;
    }
    released = true;
    try {
      await lockClient.$executeRaw`
        SELECT pg_advisory_unlock(${EMAIL_OUTBOX_LOCK_CLASS_ID}::integer, ${EMAIL_OUTBOX_LOCK_OBJ_ID}::integer)
      `;
    } finally {
      await lockClient.$disconnect();
    }
  };
}
