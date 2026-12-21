export const fixedWindowCounter = {
  name: 'fixedWindowCounter',

  async isAllowed({ redis, key, rule, dryRun }) {
    const [allowed, remaining, retryAfterMs] = await redis.fixedWindowCounter(
      key,
      rule.windowSeconds,
      rule.limitRequests,
      dryRun ? '1' : '0'
    );

    return {
      allowed:      Number(allowed) === 1,
      remaining:    Number(remaining),
      retryAfterMs: Number(retryAfterMs),
    };
  },
};
