import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { tokenBucket } from '../../src/algorithms/tokenBucket.js';

describe('tokenBucket strategy', () => {
  let redis;

  const baseRule = {
    id:            'endpoint-payments',
    scope:         'endpoint',
    strategy:      'tokenBucket',
    limitRequests: 20,
    windowSeconds: 1,
    burstCapacity: 30,
  };

  beforeEach(() => {
    redis = { tokenBucket: jest.fn() };
  });

  it('allows a request when tokens are available', async () => {
    redis.tokenBucket.mockResolvedValue([1, 19, 0]);

    const result = await tokenBucket.isAllowed({
      redis, key: 'rl:tb:endpoint:endpoint-payments:/api/payments',
      rule: baseRule, requestToken: 'ignored', dryRun: false,
    });

    expect(result.allowed).toBe(true);
    expect(result.remaining).toBe(19);
    expect(result.retryAfterMs).toBe(0);
  });

  it('allows a burst request above the steady-state limit', async () => {
    redis.tokenBucket.mockResolvedValue([1, 29, 0]);

    const result = await tokenBucket.isAllowed({
      redis, key: 'rl:tb:endpoint:endpoint-payments:/api/payments',
      rule: baseRule, requestToken: 'ignored', dryRun: false,
    });

    expect(result.allowed).toBe(true);
    expect(result.remaining).toBe(29);
  });

  it('allows the last available token with remaining=0', async () => {
    redis.tokenBucket.mockResolvedValue([1, 0, 0]);

    const result = await tokenBucket.isAllowed({
      redis, key: 'rl:tb:endpoint:endpoint-payments:/api/payments',
      rule: baseRule, requestToken: 'ignored', dryRun: false,
    });

    expect(result.allowed).toBe(true);
    expect(result.remaining).toBe(0);
  });

  it('rejects when the bucket is empty', async () => {
    redis.tokenBucket.mockResolvedValue([0, 0, 50]);

    const result = await tokenBucket.isAllowed({
      redis, key: 'rl:tb:endpoint:endpoint-payments:/api/payments',
      rule: baseRule, requestToken: 'ignored', dryRun: false,
    });

    expect(result.allowed).toBe(false);
    expect(result.remaining).toBe(0);
    expect(result.retryAfterMs).toBe(50);
  });

  it('defaults burstCapacity to limitRequests when not specified', async () => {
    redis.tokenBucket.mockResolvedValue([1, 5, 0]);

    const ruleWithoutBurst = { ...baseRule, burstCapacity: undefined };

    await tokenBucket.isAllowed({
      redis, key: 'k', rule: ruleWithoutBurst, requestToken: 'ignored', dryRun: false,
    });

    const call = redis.tokenBucket.mock.calls[0];
    expect(call[3]).toBe(20);
  });

  it('passes explicit burstCapacity when provided', async () => {
    redis.tokenBucket.mockResolvedValue([1, 25, 0]);

    await tokenBucket.isAllowed({
      redis, key: 'k', rule: baseRule, requestToken: 'ignored', dryRun: false,
    });

    const call = redis.tokenBucket.mock.calls[0];
    expect(call[3]).toBe(30);
  });

  it('passes ARGV in the correct order for commit', async () => {
    redis.tokenBucket.mockResolvedValue([1, 10, 0]);

    await tokenBucket.isAllowed({
      redis, key: 'bucket-key', rule: baseRule, requestToken: 'ignored', dryRun: false,
    });

    expect(redis.tokenBucket).toHaveBeenCalledWith('bucket-key', 1, 20, 30, '0');
  });

  it('passes dryRun="1" correctly', async () => {
    redis.tokenBucket.mockResolvedValue([1, 10, 0]);

    await tokenBucket.isAllowed({
      redis, key: 'k', rule: baseRule, requestToken: 'ignored', dryRun: true,
    });

    const call = redis.tokenBucket.mock.calls[0];
    expect(call[4]).toBe('1');
  });
});
