import express, { type ErrorRequestHandler, type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import compression from 'compression';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { AppConfig } from './config/env.js';
import { createDatabase, type SqliteDatabase } from './db/database.js';
import { ensureStorage, type StoragePaths } from './services/storage.js';
import { EventHub } from './services/event-hub.js';
import { SlideshowQueue } from './services/slideshow-queue.js';
import { createApiRouter, ApiError } from './routes/api.js';
import { InvalidImageError } from './services/image-processor.js';

export interface AppOptions {
  config: AppConfig;
  db?: SqliteDatabase;
  paths?: StoragePaths;
}

export interface AppRuntime {
  app: express.Express;
  db: SqliteDatabase;
  paths: StoragePaths;
  events: EventHub;
  queue: SlideshowQueue;
  close: () => void;
}

export async function createApp(options: AppOptions): Promise<AppRuntime> {
  const { config } = options;
  const db = options.db ?? createDatabase(config.dbPath);
  const paths = options.paths ?? await ensureStorage(config.uploadDir);
  await Promise.all([
    mkdir(join(paths.root), { recursive: true }),
    mkdir(paths.temp, { recursive: true }),
    mkdir(paths.photos, { recursive: true }),
  ]);
  const events = new EventHub();
  const queue = new SlideshowQueue(events);
  const app = express();

  app.disable('x-powered-by');
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(cors());
  app.use(compression());
  app.use(express.json({ limit: '32kb' }));
  app.use('/media', express.static(paths.photos, {
    fallthrough: false,
    immutable: true,
    maxAge: '1y',
    setHeaders(response) {
      response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    },
  }));
  app.use('/api', createApiRouter({
    db,
    paths,
    events,
    queue,
    slideDurationMs: config.slideDurationMs,
    maxFileSizeBytes: config.maxFileSizeBytes,
  }));

  // In production the built React client is served by the same process. In dev,
  // Vite serves it on port 5173 and proxies /api and /media to this API.
  const clientDist = resolve(process.cwd(), 'client', 'dist');
  const clientIndex = join(clientDist, 'index.html');
  if (existsSync(clientIndex)) {
    app.use(express.static(clientDist, { index: false, maxAge: '1h' }));
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      if (req.path.startsWith('/api') || req.path.startsWith('/media')) return next();
      return res.sendFile(clientIndex);
    });
  }

  app.use((_req: Request, res: Response) => res.status(404).json({ error: 'Not found' }));

  const errorHandler: ErrorRequestHandler = (error: unknown, _req, res, _next) => {
    if (error instanceof ApiError) return res.status(error.status).json({ error: error.message });
    if (error instanceof InvalidImageError) return res.status(400).json({ error: error.message });
    if (typeof error === 'object' && error !== null && 'status' in error && (error as { status?: unknown }).status === 404) {
      return res.status(404).json({ error: 'Not found' });
    }
    if (typeof error === 'object' && error !== null && 'code' in error) {
      const code = (error as { code?: string }).code;
      if (code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: `Each photo must be no larger than ${config.maxFileSizeBytes / (1024 * 1024)}MB` });
      if (code === 'LIMIT_FILE_COUNT' || code === 'LIMIT_UNEXPECTED_FILE') return res.status(400).json({ error: 'Upload no more than 5 photos using the photos field' });
      if (code === 'LIMIT_FIELD_COUNT' || code === 'LIMIT_FIELD_VALUE' || code === 'LIMIT_PART_COUNT' || code === 'LIMIT_FIELD_KEY') return res.status(400).json({ error: 'Multipart form contains too many or oversized fields' });
    }
    // Keep client responses generic; detailed operational errors stay server-side.
    console.error('Unhandled request error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  };
  app.use(errorHandler);

  return {
    app,
    db,
    paths,
    events,
    queue,
    close: () => {
      events.close();
      db.close();
    },
  };
}
