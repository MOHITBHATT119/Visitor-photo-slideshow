import { Router, type Request, type Response, type NextFunction } from 'express';
import { randomUUID } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import { join } from 'node:path';
import type { SqliteDatabase } from '../db/database.js';
import type { StoragePaths } from '../services/storage.js';
import { validateAndOptimizeImage, InvalidImageError, type ProcessedImage } from '../services/image-processor.js';
import type { EventHub } from '../services/event-hub.js';
import type { Slide, SlideshowQueue, VisitorPlaybackBatch } from '../services/slideshow-queue.js';
import { createUploadMiddleware } from '../middleware/upload.js';
import { AsyncMutex } from '../utils/async-mutex.js';
import {
  createRevocationToken,
  hashPin,
  hashRevocationToken,
  normalizeVisitorName,
  safeHashEquals,
  verifyPin,
} from '../utils/security.js';

interface VisitorRow {
  id: string;
  display_name: string;
  normalized_name: string;
  pin_salt: string;
  pin_hash: string;
}

interface PhotoRow {
  id: string;
  visitor_id: string;
  filename: string;
  width: number;
  height: number;
  created_at: string;
  visitor_name?: string;
  revocation_token_hash?: string;
}

export class ApiError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface ApiDependencies {
  db: SqliteDatabase;
  paths: StoragePaths;
  events: EventHub;
  queue: SlideshowQueue;
  slideDurationMs: number;
  maxFileSizeBytes: number;
  commitMutex?: AsyncMutex;
}

const mediaUrl = (filename: string) => `/media/${encodeURIComponent(filename)}`;

function toSlide(row: PhotoRow & { visitor_name: string }): Slide {
  return {
    id: row.id,
    visitorId: row.visitor_id,
    visitorName: row.visitor_name,
    url: mediaUrl(row.filename),
    width: row.width,
    height: row.height,
    createdAt: row.created_at,
  };
}

async function unlinkQuietly(path: string): Promise<void> {
  await unlink(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
}

function validateVisitorFields(req: Request): { displayName: string; normalizedName: string; pin: string } {
  const rawName = typeof req.body?.name === 'string' ? req.body.name : '';
  const displayName = rawName.normalize('NFC').trim().replace(/\s+/gu, ' ');
  const pin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
  if (displayName.length < 1 || displayName.length > 80) {
    throw new ApiError(400, 'Visitor name is required and must be 1–80 characters');
  }
  if (!/^\d{4}$/u.test(pin)) throw new ApiError(400, 'PIN must contain exactly 4 digits');
  return { displayName, normalizedName: normalizeVisitorName(displayName), pin };
}

export function createApiRouter(deps: ApiDependencies): Router {
  const router = Router();
  const upload = createUploadMiddleware(deps.paths.temp, deps.maxFileSizeBytes);
  const commitMutex = deps.commitMutex ?? new AsyncMutex();

  router.get('/health', (_req, res) => res.json({ status: 'ok' }));

  router.get('/stream', (req, res) => {
    deps.events.addClient(res, req.header('Last-Event-ID'));
  });

  router.get('/slides', (_req, res) => {
    // The playlist changes on every upload; a cached snapshot can point at a
    // photo that has since been deleted.
    res.set('Cache-Control', 'no-store');
    const rows = deps.db.prepare(`
      SELECT p.id, p.visitor_id, p.filename, p.width, p.height, p.created_at,
             v.display_name AS visitor_name
      FROM photos p JOIN visitors v ON v.id = p.visitor_id
      ORDER BY p.created_at DESC, p.rowid DESC LIMIT 200
    `).all() as Array<PhotoRow & { visitor_name: string }>;
    res.json({
      slides: rows.reverse().map(toSlide),
      priorityQueue: deps.queue.snapshot(),
      slideDurationMs: deps.slideDurationMs,
      maxFileSizeBytes: deps.maxFileSizeBytes,
    });
  });

  router.post('/slides/:batchId/complete', (req, res) => {
    const completed = deps.queue.acknowledge(req.params.batchId);
    if (completed) deps.events.publish('slideshow:complete', { batchId: req.params.batchId });
    res.json({ completed, batchId: req.params.batchId });
  });

  router.post('/uploads', (req, res, next) => {
    upload(req, res, (error) => {
      if (error) return next(error);
      next();
    });
  }, async (req: Request, res: Response, next: NextFunction) => {
    const files = (req.files ?? []) as Express.Multer.File[];
    const processed: ProcessedImage[] = [];
    let committed = false;
    try {
      // Check consent after Multer parses all multipart fields; this makes the
      // rule independent of whether the browser sends fields before files.
      if (req.body?.consent !== 'true') {
        throw new ApiError(400, 'Public display consent is required');
      }
      const { displayName, normalizedName, pin } = validateVisitorFields(req);
      if (files.length < 1 || files.length > 5) throw new ApiError(400, 'Upload between 1 and 5 photos');

      for (const file of files) {
        try {
          processed.push(await validateAndOptimizeImage(file.path, deps.paths));
        } catch (error) {
          if (error instanceof InvalidImageError) throw new ApiError(400, error.message);
          throw error;
        }
      }

      const result = await commitMutex.runExclusive(async () => {
        const candidates = deps.db.prepare(`
          SELECT id, display_name, normalized_name, pin_salt, pin_hash
          FROM visitors WHERE normalized_name = ?
        `).all(normalizedName) as VisitorRow[];

        let visitor = await findMatchingVisitor(candidates, pin);
        const isReturningVisitor = visitor !== null;
        const now = new Date().toISOString();
        let newVisitor = false;
        if (!visitor) {
          const credentials = await hashPin(pin);
          visitor = {
            id: randomUUID(),
            display_name: displayName,
            normalized_name: normalizedName,
            pin_salt: credentials.salt,
            pin_hash: credentials.hash,
          };
          newVisitor = true;
        }

        const previousRows = deps.db.prepare(`
          SELECT p.id, p.visitor_id, p.filename, p.width, p.height, p.created_at,
                 v.display_name AS visitor_name
          FROM photos p JOIN visitors v ON v.id = p.visitor_id
          WHERE p.visitor_id = ? ORDER BY p.created_at ASC, p.rowid ASC
        `).all(visitor.id) as Array<PhotoRow & { visitor_name: string }>;

        const tokens = processed.map(() => createRevocationToken());
        const insertVisitor = deps.db.prepare(`
          INSERT INTO visitors (id, display_name, normalized_name, pin_salt, pin_hash, created_at, updated_at)
          VALUES (@id, @display_name, @normalized_name, @pin_salt, @pin_hash, @created_at, @updated_at)
        `);
        const updateVisitor = deps.db.prepare('UPDATE visitors SET display_name = ?, updated_at = ? WHERE id = ?');
        const insertPhoto = deps.db.prepare(`
          INSERT INTO photos (id, visitor_id, filename, mime_type, byte_size, width, height,
                              revocation_token_hash, consented_at, created_at)
          VALUES (@id, @visitor_id, @filename, 'image/webp', @byte_size, @width, @height,
                  @revocation_token_hash, @consented_at, @created_at)
        `);

        const transaction = deps.db.transaction(() => {
          if (newVisitor) insertVisitor.run({ ...visitor!, created_at: now, updated_at: now });
          else updateVisitor.run(displayName, now, visitor!.id);
          for (let index = 0; index < processed.length; index += 1) {
            const image = processed[index]!;
            insertPhoto.run({
              id: image.id,
              visitor_id: visitor!.id,
              filename: image.filename,
              byte_size: image.byteSize,
              width: image.width,
              height: image.height,
              revocation_token_hash: hashRevocationToken(tokens[index]!),
              consented_at: now,
              created_at: now,
            });
          }
        });
        transaction.immediate();

        const visitorName = displayName;
        const previousSlides = previousRows.map((row) => toSlide({ ...row, visitor_name: visitorName }));
        const newSlides = processed.map((image): Slide => ({
          id: image.id,
          visitorId: visitor!.id,
          visitorName,
          url: mediaUrl(image.filename),
          width: image.width,
          height: image.height,
          createdAt: now,
        }));
        const batch: VisitorPlaybackBatch = {
          batchId: randomUUID(),
          visitorId: visitor.id,
          visitorName,
          newSlides,
          historicalSlides: previousSlides,
          playbackSlides: [...newSlides, ...previousSlides],
          enqueuedAt: now,
        };
        // Enqueue and broadcast inside the same FIFO commit lock. A later
        // concurrent commit can therefore never overtake this batch's event.
        deps.queue.enqueue(batch);
        committed = true;
        return {
          visitor: { id: visitor!.id, name: displayName, returning: isReturningVisitor },
          photos: processed.map((image, index) => ({
            id: image.id,
            url: mediaUrl(image.filename),
            width: image.width,
            height: image.height,
            byteSize: image.byteSize,
            revocationToken: tokens[index],
          })),
          playback: batch,
        };
      });

      res.status(201).json(result);
    } catch (error) {
      next(error);
    } finally {
      await Promise.all(files.map((file) => unlinkQuietly(file.path).catch(() => undefined)));
      if (!committed) {
        await Promise.all(processed.map((image) => unlinkQuietly(image.path).catch(() => undefined)));
      }
    }
  });

  router.delete('/photos/:id', async (req, res, next) => {
    try {
      const token = req.header('x-revocation-token') ?? '';
      if (!token) throw new ApiError(401, 'A photo revocation token is required in the x-revocation-token header');
      const photo = deps.db.prepare(`
        SELECT id, filename, revocation_token_hash FROM photos WHERE id = ?
      `).get(req.params.id) as (PhotoRow & { revocation_token_hash: string }) | undefined;
      if (!photo) throw new ApiError(404, 'Photo not found');
      if (!safeHashEquals(hashRevocationToken(token), photo.revocation_token_hash)) {
        throw new ApiError(403, 'Invalid revocation token');
      }
      const remove = deps.db.prepare('DELETE FROM photos WHERE id = ?');
      deps.db.transaction(() => remove.run(photo.id)).immediate();
      await unlinkQuietly(join(deps.paths.photos, photo.filename));
      deps.queue.removePhoto(photo.id);
      deps.events.publish('photo:deleted', { photoId: photo.id });
      res.json({ deleted: true, photoId: photo.id });
    } catch (error) {
      next(error);
    }
  });

  return router;
}

async function findMatchingVisitor(candidates: VisitorRow[], pin: string): Promise<VisitorRow | null> {
  for (const candidate of candidates) {
    if (await verifyPin(pin, candidate.pin_salt, candidate.pin_hash)) return candidate;
  }
  return null;
}
