import { createApp } from './app.js';
import { logger } from './utils/logger.js';

const PORT = parseInt(process.env.PORT ?? '3000', 10);

const { app, redis } = createApp();

const server = app.listen(PORT, () => {
  logger.info({ port: PORT }, 'Rate limiter service started');
});

async function shutdown(signal) {
  logger.info({ signal }, 'Shutdown signal received');

  server.close(async () => {
    try {
      await redis.quit();
      logger.info('Redis connection closed');
    } catch (err) {
      logger.error({ err }, 'Error closing Redis');
    }
    process.exit(0);
  });

  setTimeout(() => {
    logger.error('Forced shutdown after timeout');
    process.exit(1);
  }, 10_000);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT',  () => shutdown('SIGINT'));
