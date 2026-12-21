import { describe, it, expect, beforeAll, afterAll } from '@jest/globals';
import { GenericContainer } from 'testcontainers';
import { createRedisClient } from '../../src/redis/client.js';
import { RateLimiterService } from '../../src/core/rateLimiterService.js';
import { RuleResolver } from '../../src/core/ruleResolver.js';
import { slidingWindowLog } from '../../src/algorithms/slidingWindowLog.js';
import { fixedWindowCounter } from '../../src/algorithms/fixedWindowCounter.js';
import { tokenBucket } from '../../src/algorithms/tokenBucket.js';

const STRATEGIES = new Map([
  [slidingWindowLog.name,   slidingWindowLog],
  [fixedWindowCounter.name, fixedWindowCounter],
  [tokenBucket.name,        tokenBucket],
]);

let container;
let redis;

const LIMIT       = 50;
const CONCURRENCY = 200;

beforeAll(async () => {
  container = await new GenericContainer('redis:7-alpine')
    .withExposedPorts(6379)
    .start();

  redis = createRedisClient({
    host: container.getHost(),
    port: container.getMappedPort(6379),
  });
}, 60_000);

afterAll(async () => {
  await redis.quit();
  await container.stop();
}, 30_000);

function makeService(rule) {
  return new RateLimiterService({
    ruleResolver:   new RuleResolver([rule]),
    strategies:     STRATEGIES,
    globalFallback: 'FAIL_CLOSED',
    redisClient:    redis,
  });
}

async function flushKey(pattern) {
  const keys = await redis.keys(pattern);
  if (keys.length > 0) await redis.del(...keys);
}

describe('concurrency — slidingWindowLog', () => {
  const rule = {
    id:            'sw-concurrency-test',
    scope:         'user',
    strategy:      'slidingWindowLog',
    limitRequests: LIMIT,
    windowSeconds: 60,
  };

  beforeAll(() => flushKey('rl:user:sw-concurrency-test:*'));

  it(`allows ≤${LIMIT} out of ${CONCURRENCY} simultaneous requests`, async () => {
    const service = makeService(rule);

    const results = await Promise.all(
      Array.from({ length: CONCURRENCY }, () =>
        service.evaluate({ userId: 'concurrent-user-sw', endpoint: '/test' })
      )
    );

    const allowed  = results.filter(r => r.allowed).length;
    const rejected = results.filter(r => !r.allowed).length;

    console.log(`  [sw] allowed=${allowed} rejected=${rejected}`);

    expect(allowed).toBeLessThanOrEqual(LIMIT);
    expect(allowed + rejected).toBe(CONCURRENCY);
  });
});

describe('concurrency — fixedWindowCounter', () => {
  const rule = {
    id:            'fw-concurrency-test',
    scope:         'user',
    strategy:      'fixedWindowCounter',
    limitRequests: LIMIT,
    windowSeconds: 60,
  };

  beforeAll(() => flushKey('rl:user:fw-concurrency-test:*'));

  it(`allows ≤${LIMIT} out of ${CONCURRENCY} simultaneous requests`, async () => {
    const service = makeService(rule);

    const results = await Promise.all(
      Array.from({ length: CONCURRENCY }, () =>
        service.evaluate({ userId: 'concurrent-user-fw', endpoint: '/test' })
      )
    );

    const allowed  = results.filter(r => r.allowed).length;
    const rejected = results.filter(r => !r.allowed).length;

    console.log(`  [fw] allowed=${allowed} rejected=${rejected}`);

    expect(allowed).toBeLessThanOrEqual(LIMIT);
    expect(allowed + rejected).toBe(CONCURRENCY);
  });
});

describe('concurrency — tokenBucket', () => {
  const BURST = 30;

  const rule = {
    id:            'tb-concurrency-test',
    scope:         'user',
    strategy:      'tokenBucket',
    limitRequests: LIMIT,
    windowSeconds: 60,
    burstCapacity: BURST,
  };

  beforeAll(() => flushKey('rl:user:tb-concurrency-test:*'));

  it(`never allows more than burstCapacity=${BURST} on a fresh bucket`, async () => {
    const service = makeService(rule);

    const results = await Promise.all(
      Array.from({ length: CONCURRENCY }, () =>
        service.evaluate({ userId: 'concurrent-user-tb', endpoint: '/test' })
      )
    );

    const allowed  = results.filter(r => r.allowed).length;
    const rejected = results.filter(r => !r.allowed).length;

    console.log(`  [tb] allowed=${allowed} rejected=${rejected} burst=${BURST}`);

    expect(allowed).toBeLessThanOrEqual(BURST);
    expect(allowed + rejected).toBe(CONCURRENCY);
  });
});

describe('multi-rule rejection — headers match the rejecting rule', () => {
  beforeAll(() => flushKey('rl:*:multi-rule-*:*'));

  it('returns headers matching the first (highest-priority) rejecting rule', async () => {
    const rules = [
      {
        id:            'multi-rule-tight',
        scope:         'user',
        strategy:      'slidingWindowLog',
        limitRequests: 1,
        windowSeconds: 60,
      },
      {
        id:            'multi-rule-loose',
        scope:         'user',
        strategy:      'fixedWindowCounter',
        limitRequests: 100,
        windowSeconds: 60,
      },
    ];

    const service = new RateLimiterService({
      ruleResolver:   new RuleResolver(rules),
      strategies:     STRATEGIES,
      globalFallback: 'FAIL_CLOSED',
      redisClient:    redis,
    });

    const first = await service.evaluate({ userId: 'multi-rule-user', endpoint: '/test' });
    expect(first.allowed).toBe(true);

    const second = await service.evaluate({ userId: 'multi-rule-user', endpoint: '/test' });
    expect(second.allowed).toBe(false);
    expect(second.rejectingRule?.id).toBe('multi-rule-tight');
    expect(second.headers['X-RateLimit-Limit']).toBe('1');
    expect(second.headers['X-RateLimit-Remaining']).toBe('0');
    expect(second.headers['Retry-After']).toBeDefined();
  });
});

describe('Redis TIME governs window decisions', () => {
  it('allows a new request after the window expires', async () => {
    const rule = {
      id:            'time-governance-test',
      scope:         'user',
      strategy:      'slidingWindowLog',
      limitRequests: 2,
      windowSeconds: 2,
    };

    await flushKey('rl:user:time-governance-test:*');

    const service = makeService(rule);
    const ctx = { userId: 'time-test-user', endpoint: '/test' };

    const r1 = await service.evaluate(ctx);
    const r2 = await service.evaluate(ctx);
    expect(r1.allowed).toBe(true);
    expect(r2.allowed).toBe(true);

    const r3 = await service.evaluate(ctx);
    expect(r3.allowed).toBe(false);

    await new Promise(resolve => setTimeout(resolve, 2_500));

    const r4 = await service.evaluate(ctx);
    expect(r4.allowed).toBe(true);
  }, 15_000);
});
