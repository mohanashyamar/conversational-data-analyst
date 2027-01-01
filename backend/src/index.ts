import { createApp } from './app.js';
import { config } from './config.js';
import { databaseFileExists } from './db/connection.js';
import { logger } from './logger.js';
import { verifyConfiguredModels } from './nlu/verifyModels.js';

const app = createApp();

const server = app.listen(config.port, () => {
  logger.info('api_started', {
    port: config.port,
    aiProvider: config.aiProvider,
    aiProviders: config.aiProviders,
    database: databaseFileExists() ? 'ready' : 'missing',
  });
  void verifyConfiguredModels();
  if (!databaseFileExists()) {
    logger.warn('database_missing', {
      hint: 'Run npm run seed from the project root before asking questions.',
    });
  }
});

function shutdown(signal: string): void {
  logger.info('api_stopping', { signal });
  server.close(() => process.exit(0));
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
