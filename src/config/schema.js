import { z } from 'zod';

export const RuleSchema = z.object({
  id:             z.string().min(1),
  scope:          z.enum(['global', 'user', 'api_key', 'endpoint']),
  strategy:       z.enum(['slidingWindowLog', 'fixedWindowCounter', 'tokenBucket']),
  limitRequests:  z.number().int().positive(),
  windowSeconds:  z.number().int().positive(),
  burstCapacity:  z.number().int().positive().optional(),
  endpoint:       z.string().optional(),
  fallbackPolicy: z.enum(['FAIL_OPEN', 'FAIL_CLOSED']).optional(),
});

export const ConfigSchema = z.object({
  redis: z.object({
    host:     z.string().default('localhost'),
    port:     z.number().int().positive().default(6379),
    password: z.string().optional(),
  }),

  rateLimiter: z.object({
    globalFallbackPolicy: z.enum(['FAIL_OPEN', 'FAIL_CLOSED']).default('FAIL_OPEN'),
    rules:                z.array(RuleSchema).min(1),
  }),
});
