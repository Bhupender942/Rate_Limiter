export const slidingWindowLog = {
  name: 'slidingWindowLog',

  async isAllowed({ redis, key, rule, requestToken, dryRun }) {
    const [allowed, remaining, retryAfterMs] = await redis.slidingWindowLog(
      key,
      rule.windowSeconds,
      rule.limitRequests,
      requestToken,
      dryRun ? '1' : '0'
    );

    return {
      allowed:      Number(allowed) === 1,
      remaining:    Number(remaining),
      retryAfterMs: Number(retryAfterMs),
    };
  },
};
