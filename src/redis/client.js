import Redis from 'ioredis';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { logger } from '../utils/logger.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const luaDir    = join(__dirname, '../lua');

const scripts = {
  slidingWindowLog:   readFileSync(join(luaDir, 'slidingWindowLog.lua'),   'utf8'),
  fixedWindowCounter: readFileSync(join(luaDir, 'fixedWindowCounter.lua'), 'utf8'),
  tokenBucket:        readFileSync(join(luaDir, 'tokenBucket.lua'),        'utf8'),
};

export function createRedisClient(redisConfig) {
  const redis = new Redis({
    host:                redisConfig.host,
    port:                redisConfig.port,
    password:            redisConfig.password,
    lazyConnect:         true,
    enableOfflineQueue:  false,
    maxRetriesPerRequest: 1,
    connectTimeout:      5_000,
  });

  redis.on('connect',      ()    => logger.info({ host: redisConfig.host, port: redisConfig.port }, 'Redis connected'));
  redis.on('close',        ()    => logger.warn('Redis connection closed'));
  redis.on('error',        (err) => logger.error({ err }, 'Redis error'));
  redis.on('reconnecting', ()    => logger.info('Redis reconnecting'));

  redis.defineCommand('slidingWindowLog', {
    numberOfKeys: 1,
    lua: scripts.slidingWindowLog,
  });

  redis.defineCommand('fixedWindowCounter', {
    numberOfKeys: 1,
    lua: scripts.fixedWindowCounter,
  });

  redis.defineCommand('tokenBucket', {
    numberOfKeys: 1,
    lua: scripts.tokenBucket,
  });

  return redis;
}
