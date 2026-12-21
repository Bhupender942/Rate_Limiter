export const tokenBucket = {
  name: 'tokenBucket',

  async isAllowed({ redis, key, rule, dryRun }) {
    const burstCapacity = rule.burstCapacity ?? rule.limitRequests;

    const [allowed, remaining, retryAfterMs] = await redis.tokenBucket(
      key,
      rule.windowSeconds,
      rule.limitRequests,
      burstCapacity,
      dryRun ? '1' : '0'
    );

    return {
      allowed:      Number(allowed) === 1,
      remaining:    Number(remaining),
      retryAfterMs: Number(retryAfterMs),
    };
  },
};
