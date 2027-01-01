import { createApp } from './app.js';
import { config } from './config.js';
import { databaseFileExists } from './db/connection.js';
import { logger } from './logger.js';

const app = createApp();

app.listen(config.port, () => {
  logger.info('api_started', {
    port: config.port,
    aiProvider: config.aiProvider,
    aiProviders: config.aiProviders,
    database: databaseFileExists() ? 'ready' : 'missing',
  });
  if (!databaseFileExists()) {
    logger.warn('database_missing', {
      hint: 'Run npm run seed from the project root before asking questions.',
    });
  }
});
