import { Registry, Counter, Histogram, collectDefaultMetrics } from 'prom-client';

export const registry = new Registry();

collectDefaultMetrics({ register: registry });

export const requestsAllowed = new Counter({
  name:       'ratelimit_requests_allowed_total',
  help:       'Total number of requests allowed through rate limiting',
  labelNames: ['strategy', 'scope', 'rule_id'],
  registers:  [registry],
});

export const requestsRejected = new Counter({
  name:       'ratelimit_requests_rejected_total',
  help:       'Total number of requests rejected due to rate limiting',
  labelNames: ['strategy', 'scope', 'rule_id'],
  registers:  [registry],
});

export const redisLatency = new Histogram({
  name:       'ratelimit_redis_latency_seconds',
  help:       'Duration of Redis EVAL calls for rate-limit operations',
  labelNames: ['strategy'],
  buckets:    [0.001, 0.002, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5],
  registers:  [registry],
});

export const fallbackTriggered = new Counter({
  name:       'ratelimit_fallback_triggered_total',
  help:       'Number of times the Redis fallback policy was triggered',
  labelNames: ['phase', 'policy'],
  registers:  [registry],
});

export const metrics = {
  requestsAllowed,
  requestsRejected,
  redisLatency,
  fallbackTriggered,
};
