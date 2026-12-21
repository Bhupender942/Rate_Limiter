import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { slidingWindowLog } from '../../src/algorithms/slidingWindowLog.js';

describe('slidingWindowLog strategy', () => {
  let redis;

  const baseRule = {
    id:            'user-per-minute',
    scope:         'user',
    strategy:      'slidingWindowLog',
    limitRequests: 10,
    windowSeconds: 60,
  };

  beforeEach(() => {
    redis = { slidingWindowLog: jest.fn() };
  });

  it('returns allowed=true and correct remaining when under the limit', async () => {
    redis.slidingWindowLog.mockResolvedValue([1, 7, 0]);

    const result = await slidingWindowLog.isAllowed({
      redis, key: 'rl:sw:user:user-per-minute:u-1', rule: baseRule,
      requestToken: 'tok-a', dryRun: false,
    });

    expect(result.allowed).toBe(true);
    expect(result.remaining).toBe(7);
    expect(result.retryAfterMs).toBe(0);
  });

  it('returns remaining=0 when exactly at the limit boundary', async () => {
    redis.slidingWindowLog.mockResolvedValue([1, 0, 0]);

    const result = await slidingWindowLog.isAllowed({
      redis, key: 'rl:sw:user:user-per-minute:u-1', rule: baseRule,
      requestToken: 'tok-b', dryRun: false,
    });

    expect(result.allowed).toBe(true);
    expect(result.remaining).toBe(0);
  });

  it('returns allowed=false with retryAfterMs when limit is exceeded', async () => {
    redis.slidingWindowLog.mockResolvedValue([0, 0, 30_000]);

    const result = await slidingWindowLog.isAllowed({
      redis, key: 'rl:sw:user:user-per-minute:u-1', rule: baseRule,
      requestToken: 'tok-c', dryRun: false,
    });

    expect(result.allowed).toBe(false);
    expect(result.remaining).toBe(0);
    expect(result.retryAfterMs).toBe(30_000);
  });

  it('returns retryAfterMs=1 when window is almost expired', async () => {
    redis.slidingWindowLog.mockResolvedValue([0, 0, 1]);

    const result = await slidingWindowLog.isAllowed({
      redis, key: 'rl:sw:user:user-per-minute:u-1', rule: baseRule,
      requestToken: 'tok-d', dryRun: false,
    });

    expect(result.allowed).toBe(false);
    expect(result.retryAfterMs).toBe(1);
  });

  it('passes all ARGV in the correct order with dryRun="0" on commit', async () => {
    redis.slidingWindowLog.mockResolvedValue([1, 5, 0]);

    await slidingWindowLog.isAllowed({
      redis,
      key:          'rl:sw:user:user-per-minute:u-99',
      rule:         baseRule,
      requestToken: 'uuid-test-token',
      dryRun:       false,
    });

    expect(redis.slidingWindowLog).toHaveBeenCalledWith(
      'rl:sw:user:user-per-minute:u-99',
      60,
      10,
      'uuid-test-token',
      '0'
    );
  });

  it('passes dryRun="1" when dry-running', async () => {
    redis.slidingWindowLog.mockResolvedValue([1, 9, 0]);

    await slidingWindowLog.isAllowed({
      redis, key: 'k', rule: baseRule, requestToken: 'tok', dryRun: true,
    });

    const call = redis.slidingWindowLog.mock.calls[0];
    expect(call[4]).toBe('1');
    expect(call[4]).not.toBe('0');
  });

  it('coerces string return values correctly', async () => {
    redis.slidingWindowLog.mockResolvedValue(['1', '3', '0']);

    const result = await slidingWindowLog.isAllowed({
      redis, key: 'k', rule: baseRule, requestToken: 'tok', dryRun: false,
    });

    expect(result.allowed).toBe(true);
    expect(result.remaining).toBe(3);
    expect(result.retryAfterMs).toBe(0);
  });
});
