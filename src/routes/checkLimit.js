import { Router } from 'express';
import { logger } from '../utils/logger.js';

export function createCheckLimitRouter(rateLimiterService) {
  const router = Router();

  router.post('/check-limit', async (req, res) => {
    const { userId, apiKey, endpoint = '/', method = 'GET' } = req.body ?? {};

    logger.debug({ userId, apiKey, endpoint }, 'POST /check-limit');

    let result;
    try {
      result = await rateLimiterService.evaluate({ userId, apiKey, endpoint, method });
    } catch (err) {
      logger.error({ err }, 'Error in /check-limit');
      return res.status(500).json({ error: 'Internal error evaluating rate limit' });
    }

    Object.entries(result.headers).forEach(([k, v]) => res.setHeader(k, v));

    return res.status(result.allowed ? 200 : 429).json({
      allowed:       result.allowed,
      remaining:     result.remaining ?? 0,
      limit:         result.limit,
      retryAfterMs:  result.retryAfterMs ?? 0,
      retryAfterSec: result.retryAfterMs ? Math.ceil(result.retryAfterMs / 1000) : 0,
      headers:       result.headers,
      ...(result.fallback ? { fallback: true } : {}),
    });
  });

  return router;
}
