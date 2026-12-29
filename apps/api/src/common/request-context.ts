import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { isDevOrTestEnv } from './runtime-env';

export const REQUEST_ID_HEADER = 'x-request-id';

/** Chỉ nhận mã do proxy gắn khi đúng dạng, để người gọi không chèn nội dung lạ vào log. */
const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

const storage = new AsyncLocalStorage<{ requestId: string }>();
const logger = new Logger('HTTP');

/** Số địa chỉ trong `X-Forwarded-For`: cho biết phải đặt `TRUST_PROXY` bằng mấy mà không ghi địa chỉ IP. */
function countForwardedHops(req: Request): number {
  const header = String(req.headers['x-forwarded-for'] ?? '');
  return header.split(',').filter((address) => address.trim() !== '').length;
}

/** Mã của yêu cầu HTTP đang xử lý, `undefined` với tác vụ nền. */
export function currentRequestId(): string | undefined {
  return storage.getStore()?.requestId;
}

/**
 * Gắn mã cho từng yêu cầu: trả về qua header `x-request-id` và có trong mọi dòng log của yêu cầu đó.
 * Trên máy chủ thật còn ghi một dòng cho mỗi yêu cầu, trừ `/api/health` vì được gọi liên tục.
 */
export function requestContext(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.headers[REQUEST_ID_HEADER];
  const requestId =
    typeof incoming === 'string' && REQUEST_ID_PATTERN.test(incoming) ? incoming : randomUUID();
  res.setHeader(REQUEST_ID_HEADER, requestId);

  storage.run({ requestId }, () => {
    if (!isDevOrTestEnv() && !req.path.startsWith('/api/health')) {
      const startedAt = performance.now();
      const forwardedHops = countForwardedHops(req);
      res.once('close', () => {
        storage.run({ requestId }, () =>
          logger.log({
            method: req.method,
            // Ghi mẫu đường dẫn, không ghi đường dẫn thật vì có thể chứa mã định danh
            route: (req.route as { path?: string } | undefined)?.path ?? 'unmatched',
            statusCode: res.statusCode,
            durationMs: Math.round(performance.now() - startedAt),
            ...(forwardedHops > 0 ? { forwardedHops } : {}),
            ...(res.writableFinished ? {} : { aborted: true }),
          }),
        );
      });
    }
    next();
  });
}
