import { describe, it, expect, beforeAll, afterAll, beforeEach } from '@jest/globals';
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

const LIMIT = 50;

let container;
let redis1;
let redis2;

beforeAll(async () => {
  container = await new GenericContainer('redis:7-alpine')
    .withExposedPorts(6379)
    .start();

  const redisConfig = {
    host: container.getHost(),
    port: container.getMappedPort(6379),
  };

  redis1 = createRedisClient(redisConfig);
  redis2 = createRedisClient(redisConfig);
}, 60_000);

afterAll(async () => {
  await redis1.quit();
  await redis2.quit();
  await container.stop();
}, 30_000);

async function flushTestKeys() {
  const keys = await redis1.keys('rl:*:dist-*:*');
  if (keys.length > 0) await redis1.del(...keys);
}

function makeDistributedPair(rule) {
  const service1 = new RateLimiterService({
    ruleResolver:   new RuleResolver([rule]),
    strategies:     STRATEGIES,
    globalFallback: 'FAIL_CLOSED',
    redisClient:    redis1,
  });

  const service2 = new RateLimiterService({
    ruleResolver:   new RuleResolver([rule]),
    strategies:     STRATEGIES,
    globalFallback: 'FAIL_CLOSED',
    redisClient:    redis2,
  });

  return [service1, service2];
}

describe('distributed correctness — slidingWindowLog', () => {
  beforeEach(flushTestKeys);

  it('total allowed across two instances never exceeds the limit', async () => {
    const rule = {
      id:            'dist-sw-test',
      scope:         'user',
      strategy:      'slidingWindowLog',
      limitRequests: LIMIT,
      windowSeconds: 60,
    };

    const [svc1, svc2] = makeDistributedPair(rule);
    const ctx = { userId: 'distributed-user', endpoint: '/test' };

    const [results1, results2] = await Promise.all([
      Promise.all(Array.from({ length: 40 }, () => svc1.evaluate(ctx))),
      Promise.all(Array.from({ length: 40 }, () => svc2.evaluate(ctx))),
    ]);

    const allowed1 = results1.filter(r => r.allowed).length;
    const allowed2 = results2.filter(r => r.allowed).length;
    const totalAllowed = allowed1 + allowed2;

    console.log(`  [dist-sw] instance1=${allowed1} instance2=${allowed2} total=${totalAllowed} limit=${LIMIT}`);

    expect(totalAllowed).toBeLessThanOrEqual(LIMIT);
  });
});

describe('distributed correctness — fixedWindowCounter', () => {
  beforeEach(flushTestKeys);

  it('total allowed across two instances never exceeds the limit', async () => {
    const rule = {
      id:            'dist-fw-test',
      scope:         'user',
      strategy:      'fixedWindowCounter',
      limitRequests: LIMIT,
      windowSeconds: 60,
    };

    const [svc1, svc2] = makeDistributedPair(rule);
    const ctx = { userId: 'distributed-user', endpoint: '/test' };

    const [results1, results2] = await Promise.all([
      Promise.all(Array.from({ length: 40 }, () => svc1.evaluate(ctx))),
      Promise.all(Array.from({ length: 40 }, () => svc2.evaluate(ctx))),
    ]);

    const totalAllowed = [
      ...results1.filter(r => r.allowed),
      ...results2.filter(r => r.allowed),
    ].length;

    console.log(`  [dist-fw] totalAllowed=${totalAllowed} limit=${LIMIT}`);
    expect(totalAllowed).toBeLessThanOrEqual(LIMIT);
  });
});

describe('distributed correctness — tokenBucket', () => {
  beforeEach(flushTestKeys);

  it('total allowed across two instances never exceeds burstCapacity', async () => {
    const BURST = 25;

    const rule = {
      id:            'dist-tb-test',
      scope:         'user',
      strategy:      'tokenBucket',
      limitRequests: LIMIT,
      windowSeconds: 60,
      burstCapacity: BURST,
    };

    const [svc1, svc2] = makeDistributedPair(rule);
    const ctx = { userId: 'distributed-user', endpoint: '/test' };

    const [results1, results2] = await Promise.all([
      Promise.all(Array.from({ length: 30 }, () => svc1.evaluate(ctx))),
      Promise.all(Array.from({ length: 30 }, () => svc2.evaluate(ctx))),
    ]);

    const totalAllowed = [
      ...results1.filter(r => r.allowed),
      ...results2.filter(r => r.allowed),
    ].length;

    console.log(`  [dist-tb] totalAllowed=${totalAllowed} burst=${BURST}`);
    expect(totalAllowed).toBeLessThanOrEqual(BURST);
  });
});

describe('fallback policy', () => {
  it('returns allowed=false when Redis is unreachable and policy is FAIL_CLOSED', async () => {
    const deadRedis = createRedisClient({ host: '127.0.0.1', port: 19999 });

    const rule = {
      id:             'dist-failclosed-test',
      scope:          'user',
      strategy:       'slidingWindowLog',
      limitRequests:  10,
      windowSeconds:  60,
      fallbackPolicy: 'FAIL_CLOSED',
    };

    const service = new RateLimiterService({
      ruleResolver:   new RuleResolver([rule]),
      strategies:     STRATEGIES,
      globalFallback: 'FAIL_CLOSED',
      redisClient:    deadRedis,
    });

    const result = await service.evaluate({ userId: 'u-1', endpoint: '/test' });

    expect(result.allowed).toBe(false);
    expect(result.fallback).toBe(true);

    await deadRedis.quit();
  });

  it('returns allowed=true when Redis is unreachable and policy is FAIL_OPEN', async () => {
    const deadRedis = createRedisClient({ host: '127.0.0.1', port: 19999 });

    const rule = {
      id:             'dist-failopen-test',
      scope:          'user',
      strategy:       'slidingWindowLog',
      limitRequests:  10,
      windowSeconds:  60,
      fallbackPolicy: 'FAIL_OPEN',
    };

    const service = new RateLimiterService({
      ruleResolver:   new RuleResolver([rule]),
      strategies:     STRATEGIES,
      globalFallback: 'FAIL_OPEN',
      redisClient:    deadRedis,
    });

    const result = await service.evaluate({ userId: 'u-1', endpoint: '/test' });

    expect(result.allowed).toBe(true);
    expect(result.fallback).toBe(true);

    await deadRedis.quit();
  });
});
