import express from 'express';
import { loadConfig } from './config/loadConfig.js';
import { createRedisClient } from './redis/client.js';
import { RuleResolver } from './core/ruleResolver.js';
import { RateLimiterService } from './core/rateLimiterService.js';
import { createRateLimitMiddleware } from './middleware/rateLimitMiddleware.js';
import { createCheckLimitRouter } from './routes/checkLimit.js';
import { slidingWindowLog } from './algorithms/slidingWindowLog.js';
import { fixedWindowCounter } from './algorithms/fixedWindowCounter.js';
import { tokenBucket } from './algorithms/tokenBucket.js';
import { registry } from './metrics/metrics.js';
import { logger } from './utils/logger.js';

const STRATEGIES = new Map([
  [slidingWindowLog.name,   slidingWindowLog],
  [fixedWindowCounter.name, fixedWindowCounter],
  [tokenBucket.name,        tokenBucket],
]);

export function createApp(opts = {}) {
  const config = opts.config ?? loadConfig();
  const redis  = opts.redis  ?? createRedisClient(config.redis);

  const ruleResolver = new RuleResolver(config.rateLimiter.rules);
  const rateLimiterService = new RateLimiterService({
    ruleResolver,
    strategies:     STRATEGIES,
    globalFallback: config.rateLimiter.globalFallbackPolicy,
    redisClient:    redis,
  });

  const app = express();
  app.use(express.json());

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  app.get('/metrics', async (_req, res) => {
    try {
      res.set('Content-Type', registry.contentType);
      res.end(await registry.metrics());
    } catch (err) {
      logger.error({ err }, 'Failed to collect metrics');
      res.status(500).end();
    }
  });

  app.use(createCheckLimitRouter(rateLimiterService));

  app.use('/api', createRateLimitMiddleware(rateLimiterService));

  app.get('/api/ping', (_req, res) => {
    res.json({ pong: true, timestamp: new Date().toISOString() });
  });

  app.use((err, _req, res, _next) => {
    logger.error({ err }, 'Unhandled error');
    res.status(500).json({ error: 'Internal Server Error' });
  });

  return { app, redis };
}
