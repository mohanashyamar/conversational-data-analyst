import fs from 'node:fs';
import path from 'node:path';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { config } from './config.js';
import { errorHandler, sendFailure } from './api/errors.js';
import { requestContext } from './api/middleware.js';
import { rateLimitAsk } from './api/rateLimit.js';
import { apiRouter } from './api/routes.js';

export function createApp(): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(
    cors({
      origin: config.corsOrigin,
      methods: ['GET', 'POST'],
    }),
  );
  app.use(requestContext);
  app.use(express.json({ limit: '64kb' }));
  app.use('/api/ask', rateLimitAsk);
  app.use('/api', apiRouter);
  const frontendDist = path.resolve(config.backendRoot, '../frontend/dist');
  if (fs.existsSync(frontendDist)) {
    app.use(express.static(frontendDist));
    app.get(/.*/, (_req, res) => {
      res.sendFile(path.join(frontendDist, 'index.html'));
    });
  }
  app.use((_req, res) => {
    sendFailure(res, 404, 'NOT_FOUND', 'That endpoint does not exist.');
  });
  app.use(errorHandler);
  return app;
}
