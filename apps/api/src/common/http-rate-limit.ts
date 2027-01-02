import { HttpStatus } from '@nestjs/common';
import type { NextFunction, Request, RequestHandler, Response } from 'express';

export const DEFAULT_HTTP_RATE_LIMIT_MAX = 180;
export const DEFAULT_HTTP_RATE_LIMIT_WINDOW_MS = 60_000;
const MAX_TRACKED_IPS = 10_000;

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

export interface HttpRateLimitOptions {
  maxRequests?: number;
  windowMs?: number;
  enabled?: boolean;
  now?: () => number;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw?.trim()) return fallback;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function pruneBuckets(buckets: Map<string, RateLimitBucket>, now: number): void {
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) {
      buckets.delete(key);
    }
  }
  while (buckets.size >= MAX_TRACKED_IPS) {
    const oldestKey = buckets.keys().next().value;
    if (oldestKey === undefined) break;
    buckets.delete(oldestKey);
  }
}

/**
 * Bộ giới hạn tần suất HTTP toàn cục theo IP (cửa sổ cố định, giới hạn bộ nhớ tối đa 10.000 IP).
 * Mặc định tắt ở `NODE_ENV=test` (trừ khi `HTTP_RATE_LIMIT_ENABLED=true`) để không ảnh hưởng kiểm thử.
 * Luôn bỏ qua preflight `OPTIONS` và liveness probe `/api/health/live`.
 */
export function createHttpRateLimitMiddleware(options: HttpRateLimitOptions = {}): RequestHandler {
  const maxRequests =
    options.maxRequests ??
    parsePositiveInt(process.env.HTTP_RATE_LIMIT_MAX, DEFAULT_HTTP_RATE_LIMIT_MAX);
  const windowMs =
    options.windowMs ??
    parsePositiveInt(process.env.HTTP_RATE_LIMIT_WINDOW_MS, DEFAULT_HTTP_RATE_LIMIT_WINDOW_MS);
  const isTest = process.env.NODE_ENV?.trim() === 'test';
  const enabled =
    options.enabled ??
    (process.env.HTTP_RATE_LIMIT_ENABLED === 'true'
      ? true
      : process.env.HTTP_RATE_LIMIT_ENABLED === 'false'
        ? false
        : !isTest);
  const getNow = options.now ?? (() => Date.now());
  const buckets = new Map<string, RateLimitBucket>();

  return (req: Request, res: Response, next: NextFunction): void => {
    if (!enabled) {
      next();
      return;
    }

    if (req.method === 'OPTIONS') {
      next();
      return;
    }

    const path = (req.originalUrl ?? req.url ?? '').split('?', 1)[0];
    if (path === '/api/health/live' || path === '/health/live') {
      next();
      return;
    }

    const now = getNow();
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    let bucket = buckets.get(ip);

    if (!bucket || bucket.resetAt <= now) {
      if (buckets.size >= MAX_TRACKED_IPS) {
        pruneBuckets(buckets, now);
      }
      bucket = { count: 1, resetAt: now + windowMs };
      buckets.set(ip, bucket);
    } else {
      bucket.count += 1;
    }

    const remaining = Math.max(0, maxRequests - bucket.count);
    const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));

    res.setHeader('X-RateLimit-Limit', String(maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(bucket.resetAt / 1000)));

    if (bucket.count > maxRequests) {
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(HttpStatus.TOO_MANY_REQUESTS).json({
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        error: 'Too Many Requests',
        code: 'RATE_LIMITED',
        message: 'Bạn gửi yêu cầu quá nhanh, vui lòng thử lại sau ít phút.',
        timestamp: new Date(now).toISOString(),
        path,
      });
      return;
    }

    next();
  };
}
