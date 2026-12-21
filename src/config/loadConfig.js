import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import yaml from 'js-yaml';
import { ConfigSchema } from './schema.js';
import { logger } from '../utils/logger.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = resolve(__dirname, '../../config.yml');

export function loadConfig(configPath = CONFIG_PATH) {
  let raw;
  try {
    raw = readFileSync(configPath, 'utf8');
  } catch (err) {
    logger.fatal({ err, configPath }, 'Failed to read config file');
    process.exit(1);
  }

  let parsed;
  try {
    parsed = yaml.load(raw);
  } catch (err) {
    logger.fatal({ err, configPath }, 'Failed to parse YAML config');
    process.exit(1);
  }

  if (process.env.REDIS_HOST) parsed.redis.host = process.env.REDIS_HOST;
  if (process.env.REDIS_PORT) parsed.redis.port = parseInt(process.env.REDIS_PORT, 10);

  const result = ConfigSchema.safeParse(parsed);
  if (!result.success) {
    logger.fatal({ errors: result.error.flatten() }, 'Config validation failed');
    process.exit(1);
  }

  logger.info(
    { rules: result.data.rateLimiter.rules.length, host: result.data.redis.host },
    'Config loaded'
  );

  return result.data;
}
