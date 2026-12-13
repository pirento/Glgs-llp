// Express app: security headers, JSON body, cookies, /api/v1, and the built React app for every other path.
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'node:crypto';
import { securityHeaders } from './middlewares/security.js';
import { errorHandler, notFound } from './middlewares/error.js';
import api from './routes/index.js';
import { env } from './config/env.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  // Request ID: shown in error answers and server logs, so a problem the shop reports can be found in the logs.
  app.use((req, res, next) => {
    const given = String(req.get('x-request-id') || '');
    req.id = /^[\w-]{8,64}$/.test(given) ? given : randomUUID();
    res.set('X-Request-Id', req.id);
    next();
  });
  app.use(securityHeaders);
  app.use(compression());
  app.use(express.json({ limit: '5mb' }));
  app.use(cookieParser());
  app.use('/api/v1', api);
  app.use('/api', notFound);
  // React build (client/dist): files, and index.html for app paths like /bills/123.
  if (fs.existsSync(path.join(env.clientDist, 'index.html'))) {
    app.use(
      express.static(env.clientDist, {
        index: false,
        maxAge: '1h',
        setHeaders: (res, p) => p.includes('/assets/') && res.set('Cache-Control', 'public, max-age=31536000, immutable'),
      }),
    );
    // Agents: Link header points at llms.txt and the Markdown copy; Accept: text/markdown gets that copy.
    app.get(/.*/, (req, res) => {
      res.set({
        'Cache-Control': 'no-cache',
        Vary: 'Accept',
        Link: '</llms.txt>; rel="describedby"; type="text/plain", </index.md>; rel="alternate"; type="text/markdown"',
      });
      if (req.accepts(['text/html', 'text/markdown']) === 'text/markdown')
        return res.type('text/markdown; charset=utf-8').sendFile(path.join(env.clientDist, 'index.md'));
      res.sendFile(path.join(env.clientDist, 'index.html'));
    });
  }
  app.use(errorHandler);
  return app;
}
