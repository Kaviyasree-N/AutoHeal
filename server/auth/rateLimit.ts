import type { NextFunction, Request, Response } from 'express';
import { extractClientIp } from './audit.ts';

interface Bucket {
  timestamps: number[];
}

interface RateLimiterOptions {
  keyPrefix: string;
  windowMs: number;
  maxAttempts: number;
  message: string;
  includeBodyEmail?: boolean;
}

const buckets = new Map<string, Bucket>();

const cleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of buckets.entries()) {
    bucket.timestamps = bucket.timestamps.filter((ts) => now - ts < 60 * 60 * 1000);
    if (bucket.timestamps.length === 0) {
      buckets.delete(key);
    }
  }
}, 5 * 60 * 1000);
cleanupTimer.unref();

export function createRateLimiter(options: RateLimiterOptions) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = extractClientIp(req);
    const bodyEmail =
      options.includeBodyEmail && typeof req.body?.email === 'string'
        ? req.body.email.trim().toLowerCase().slice(0, 120)
        : '';
    const key = bodyEmail
      ? `${options.keyPrefix}:${ip}:${bodyEmail}`
      : `${options.keyPrefix}:${ip}`;

    const now = Date.now();
    const cutoff = now - options.windowMs;
    const bucket = buckets.get(key) ?? { timestamps: [] };
    bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);

    if (bucket.timestamps.length >= options.maxAttempts) {
      const oldest = bucket.timestamps[0];
      const retryAfterSec = Math.max(1, Math.ceil((oldest + options.windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: 'Too many requests',
        detail: options.message,
      });
      return;
    }

    bucket.timestamps.push(now);
    buckets.set(key, bucket);
    next();
  };
}
