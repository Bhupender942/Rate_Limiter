import { logger } from '../utils/logger.js';

export function createRateLimitMiddleware(rateLimiterService) {
  return async function rateLimitMiddleware(req, res, next) {
    const requestContext = {
      userId:   req.headers['x-user-id'],
      apiKey:   req.headers['x-api-key'],
      endpoint: req.path,
      method:   req.method,
    };

    let result;
    try {
      result = await rateLimiterService.evaluate(requestContext);
    } catch (err) {
      logger.error({ err }, 'Unexpected error in rate limit middleware');
      return next(err);
    }

    Object.entries(result.headers).forEach(([name, value]) => {
      res.setHeader(name, value);
    });

    if (!result.allowed) {
      const retryAfter = result.headers['Retry-After'] ?? '1';
      return res.status(429).json({
        error:      'Too Many Requests',
        message:    `Rate limit exceeded. Please retry after ${retryAfter} second(s).`,
        retryAfter: Number(retryAfter),
      });
    }

    next();
  };
}
