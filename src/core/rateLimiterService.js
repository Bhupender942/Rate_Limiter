import crypto from 'crypto';
import { buildKey } from '../redis/keyBuilder.js';
import { metrics } from '../metrics/metrics.js';
import { logger } from '../utils/logger.js';

export class RateLimiterService {
  constructor({ ruleResolver, strategies, globalFallback, redisClient }) {
    this.ruleResolver   = ruleResolver;
    this.strategies     = strategies;
    this.globalFallback = globalFallback;
    this.redis          = redisClient;
  }

  async evaluate(requestContext) {
    const rules = this.ruleResolver.resolve(requestContext);

    if (rules.length === 0) {
      return { allowed: true, headers: {} };
    }

    const requestToken = crypto.randomUUID();

    let dryRunResults;
    try {
      dryRunResults = await Promise.all(
        rules.map(rule => this._evalRule(rule, requestContext, requestToken, true))
      );
    } catch (err) {
      return this._handleRedisError(err, rules, 'dry-run');
    }

    const rejectResult = dryRunResults.find(r => !r.allowed);
    if (rejectResult) {
      metrics.requestsRejected.inc({
        strategy: rejectResult.rule.strategy,
        scope:    rejectResult.rule.scope,
        rule_id:  rejectResult.rule.id,
      });
      logger.debug({ ruleId: rejectResult.rule.id }, 'Request rejected');

      return {
        allowed:       false,
        rejectingRule: rejectResult.rule,
        remaining:     0,
        limit:         rejectResult.rule.limitRequests,
        retryAfterMs:  rejectResult.retryAfterMs,
        headers:       buildRejectHeaders(rejectResult),
      };
    }

    let commitResults;
    try {
      commitResults = await Promise.all(
        rules.map(rule => this._evalRule(rule, requestContext, requestToken, false))
      );
    } catch (err) {
      return this._handleRedisError(err, rules, 'commit');
    }

    commitResults.forEach(r => {
      metrics.requestsAllowed.inc({
        strategy: r.rule.strategy,
        scope:    r.rule.scope,
        rule_id:  r.rule.id,
      });
    });

    const mostRestrictive = commitResults.reduce((a, b) =>
      a.remaining <= b.remaining ? a : b
    );

    return {
      allowed:   true,
      remaining: mostRestrictive.remaining,
      limit:     mostRestrictive.rule.limitRequests,
      headers:   buildAllowHeaders(mostRestrictive),
    };
  }

  async _evalRule(rule, requestContext, requestToken, dryRun) {
    const strategy = this.strategies.get(rule.strategy);
    if (!strategy) {
      throw new Error(`Unknown strategy "${rule.strategy}" in rule "${rule.id}"`);
    }

    const key = buildKey(rule, requestContext);
    const endTimer = metrics.redisLatency.startTimer({ strategy: rule.strategy });

    let result;
    try {
      result = await strategy.isAllowed({ redis: this.redis, key, rule, requestToken, dryRun });
    } finally {
      endTimer();
    }

    return { ...result, rule };
  }

  _handleRedisError(err, rules, phase) {
    const effectivePolicy = rules[0]?.fallbackPolicy ?? this.globalFallback;

    metrics.fallbackTriggered.inc({ phase, policy: effectivePolicy });
    logger.error({ err: err.message, phase, policy: effectivePolicy }, 'Redis error — applying fallback');

    if (effectivePolicy === 'FAIL_OPEN') {
      logger.warn('FAIL_OPEN: allowing request despite Redis error');
      return { allowed: true, headers: {}, fallback: true };
    }

    logger.warn('FAIL_CLOSED: rejecting request due to Redis unavailability');
    return {
      allowed:  false,
      headers:  { 'Retry-After': '5', 'X-RateLimit-Remaining': '0' },
      fallback: true,
    };
  }
}

function buildAllowHeaders(result) {
  return {
    'X-RateLimit-Limit':     String(result.rule.limitRequests),
    'X-RateLimit-Remaining': String(Math.max(0, result.remaining)),
  };
}

function buildRejectHeaders(result) {
  const retryAfterSec = Math.ceil(result.retryAfterMs / 1000);
  return {
    'X-RateLimit-Limit':     String(result.rule.limitRequests),
    'X-RateLimit-Remaining': '0',
    'Retry-After':           String(Math.max(1, retryAfterSec)),
  };
}
