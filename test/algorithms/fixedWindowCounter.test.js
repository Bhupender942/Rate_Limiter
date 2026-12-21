import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { fixedWindowCounter } from '../../src/algorithms/fixedWindowCounter.js';

describe('fixedWindowCounter strategy', () => {
  let redis;

  const baseRule = {
    id:            'global-ceiling',
    scope:         'global',
    strategy:      'fixedWindowCounter',
    limitRequests: 100,
    windowSeconds: 60,
  };

  beforeEach(() => {
    redis = { fixedWindowCounter: jest.fn() };
  });

  it('returns allowed=true with remaining capacity under the limit', async () => {
    redis.fixedWindowCounter.mockResolvedValue([1, 75, 0]);

    const result = await fixedWindowCounter.isAllowed({
      redis, key: 'rl:fw:global:global-ceiling:global', rule: baseRule,
      requestToken: 'ignored', dryRun: false,
    });

    expect(result.allowed).toBe(true);
    expect(result.remaining).toBe(75);
    expect(result.retryAfterMs).toBe(0);
  });

  it('returns remaining=0 at the exact limit boundary', async () => {
    redis.fixedWindowCounter.mockResolvedValue([1, 0, 0]);

    const result = await fixedWindowCounter.isAllowed({
      redis, key: 'rl:fw:global:global-ceiling:global', rule: baseRule,
      requestToken: 'ignored', dryRun: false,
    });

    expect(result.allowed).toBe(true);
    expect(result.remaining).toBe(0);
  });

  it('returns allowed=false when the counter exceeds the limit', async () => {
    redis.fixedWindowCounter.mockResolvedValue([0, 0, 45_000]);

    const result = await fixedWindowCounter.isAllowed({
      redis, key: 'rl:fw:global:global-ceiling:global', rule: baseRule,
      requestToken: 'ignored', dryRun: false,
    });

    expect(result.allowed).toBe(false);
    expect(result.remaining).toBe(0);
    expect(result.retryAfterMs).toBe(45_000);
  });

  it('rejects with a near-full-window retryAfter', async () => {
    redis.fixedWindowCounter.mockResolvedValue([0, 0, 59_900]);

    const result = await fixedWindowCounter.isAllowed({
      redis, key: 'rl:fw:global:global-ceiling:global', rule: baseRule,
      requestToken: 'ignored', dryRun: false,
    });

    expect(result.allowed).toBe(false);
    expect(result.retryAfterMs).toBe(59_900);
  });

  it('forwards dryRun="1" correctly', async () => {
    redis.fixedWindowCounter.mockResolvedValue([1, 50, 0]);

    await fixedWindowCounter.isAllowed({
      redis, key: 'k', rule: baseRule, requestToken: 'ignored', dryRun: true,
    });

    expect(redis.fixedWindowCounter).toHaveBeenCalledWith('k', 60, 100, '1');
  });

  it('forwards dryRun="0" on commit', async () => {
    redis.fixedWindowCounter.mockResolvedValue([1, 50, 0]);

    await fixedWindowCounter.isAllowed({
      redis, key: 'k', rule: baseRule, requestToken: 'ignored', dryRun: false,
    });

    const call = redis.fixedWindowCounter.mock.calls[0];
    expect(call[3]).toBe('0');
  });

  it('does not pass requestToken to the Redis command', async () => {
    redis.fixedWindowCounter.mockResolvedValue([1, 10, 0]);

    await fixedWindowCounter.isAllowed({
      redis, key: 'k', rule: baseRule, requestToken: 'should-not-appear', dryRun: false,
    });

    const args = redis.fixedWindowCounter.mock.calls[0];
    expect(args).toHaveLength(4);
    expect(args.includes('should-not-appear')).toBe(false);
  });
});
