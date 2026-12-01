import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import sharp from 'sharp';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, type AppRuntime } from '../server/src/app.js';
import { createDatabase } from '../server/src/db/database.js';
import { ensureStorage } from '../server/src/services/storage.js';

let root = '';
let runtime!: AppRuntime;

async function startTestApp(): Promise<void> {
  root = await mkdtemp(join(tmpdir(), 'visitor-slideshow-test-'));
  const uploadDir = join(root, 'storage');
  const dbPath = join(root, 'data', 'test.sqlite');
  const paths = await ensureStorage(uploadDir);
  const db = createDatabase(dbPath);
  runtime = await createApp({
    config: {
      port: 0,
      slideDurationMs: 8000,
      maxFileSizeBytes: 10 * 1024 * 1024,
      uploadDir,
      dbPath,
    },
    db,
    paths,
  });
}

async function pngFixture(seed = 0): Promise<Buffer> {
  return sharp({
    create: {
      width: 48 + seed,
      height: 32,
      channels: 3,
      background: { r: 45 + seed, g: 120, b: 190 },
    },
  }).png().toBuffer();
}

function upload(name: string, pin: string, image: Buffer, filename = 'visitor.png') {
  return request(runtime.app)
    .post('/api/uploads')
    .field('name', name)
    .field('pin', pin)
    .field('consent', 'true')
    .attach('photos', image, { filename, contentType: 'image/png' });
}

beforeEach(async () => startTestApp());
afterEach(async () => {
  runtime?.close();
  if (root) await rm(root, { recursive: true, force: true });
});

describe('Visitor Photo Slideshow API', () => {
  it('rejects disguised non-image files and leaves no optimized photo behind', async () => {
    const response = await request(runtime.app)
      .post('/api/uploads')
      .field('name', 'Not An Image')
      .field('pin', '1234')
      .field('consent', 'true')
      .attach('photos', Buffer.from('this is not a real image'), {
        filename: 'holiday.jpg',
        contentType: 'image/jpeg',
      });

    expect(response.status).toBe(400);
    expect(response.body.error).toMatch(/JPEG, PNG, and WebP/u);
    expect(runtime.db.prepare('SELECT COUNT(*) AS count FROM photos').get()).toMatchObject({ count: 0 });
    expect(await readdir(runtime.paths.photos)).toEqual([]);
    expect(await readdir(runtime.paths.temp)).toEqual([]);
  });

  it('requires explicit public-display consent', async () => {
    const response = await request(runtime.app)
      .post('/api/uploads')
      .field('name', 'No Consent')
      .field('pin', '1234')
      .attach('photos', await pngFixture(), { filename: 'photo.png', contentType: 'image/png' });

    expect(response.status).toBe(400);
    expect(response.body.error).toMatch(/consent is required/u);
    expect(runtime.db.prepare('SELECT COUNT(*) AS count FROM photos').get()).toMatchObject({ count: 0 });
    expect(await readdir(runtime.paths.temp)).toEqual([]);
  });

  it('queues new photos before a returning visitor historical photos', async () => {
    const first = await upload('Alex Visitor', '4821', await pngFixture(1));
    expect(first.status).toBe(201);
    expect(first.body.visitor.returning).toBe(false);
    const historicalPhotoId = first.body.photos[0].id;

    const second = await upload('  alex   visitor ', '4821', await pngFixture(2));
    expect(second.status).toBe(201);
    expect(second.body.visitor.returning).toBe(true);
    expect(second.body.playback.newSlides).toHaveLength(1);
    expect(second.body.playback.historicalSlides).toHaveLength(1);
    expect(second.body.playback.playbackSlides.map((slide: { id: string }) => slide.id)).toEqual([
      second.body.photos[0].id,
      historicalPhotoId,
    ]);

    const snapshot = await request(runtime.app).get('/api/slides').expect(200);
    expect(snapshot.body.priorityQueue).toHaveLength(2);
    const firstBatchId = snapshot.body.priorityQueue[0].batchId;
    await request(runtime.app).post(`/api/slides/${firstBatchId}/complete`).expect(200, {
      completed: true, batchId: firstBatchId,
    });
    expect((await request(runtime.app).get('/api/slides')).body.priorityQueue).toHaveLength(1);
    expect(snapshot.body.slideDurationMs).toBe(8000);
    expect(snapshot.body.slides).toHaveLength(2);
  });

  it('handles simultaneous uploads from different visitors without dropping photos or queue events', async () => {
    const responses = await Promise.all(
      Array.from({ length: 6 }, async (_, index) =>
        upload(`Concurrent Guest ${index}`, String(1000 + index), await pngFixture(index + 3)),
      ),
    );

    expect(responses.every((response) => response.status === 201)).toBe(true);
    expect(runtime.db.prepare('SELECT COUNT(*) AS count FROM visitors').get()).toMatchObject({ count: 6 });
    expect(runtime.db.prepare('SELECT COUNT(*) AS count FROM photos').get()).toMatchObject({ count: 6 });

    const snapshot = await request(runtime.app).get('/api/slides').expect(200);
    expect(snapshot.body.priorityQueue).toHaveLength(6);
    const queuedNewPhotoIds = snapshot.body.priorityQueue.flatMap((batch: { newSlides: Array<{ id: string }> }) =>
      batch.newSlides.map((slide) => slide.id),
    );
    expect(new Set(queuedNewPhotoIds).size).toBe(6);
  });

  it('matches simultaneous uploads for the same visitor to one visitor row', async () => {
    const responses = await Promise.all(
      Array.from({ length: 5 }, async (_, index) =>
        upload('Concurrent Guest', '9027', await pngFixture(index + 10)),
      ),
    );

    expect(responses.every((response) => response.status === 201)).toBe(true);
    expect(runtime.db.prepare('SELECT COUNT(*) AS count FROM visitors').get()).toMatchObject({ count: 1 });
    expect(runtime.db.prepare('SELECT COUNT(*) AS count FROM photos').get()).toMatchObject({ count: 5 });
    expect((await request(runtime.app).get('/api/slides')).body.priorityQueue).toHaveLength(5);
  });

  it('deletes a photo only when its one-time revocation token is supplied', async () => {
    const created = await upload('Delete Me', '3344', await pngFixture());
    const photo = created.body.photos[0];

    await request(runtime.app).delete(`/api/photos/${photo.id}`).expect(401);
    await request(runtime.app)
      .delete(`/api/photos/${photo.id}`)
      .set('x-revocation-token', 'wrong-token')
      .expect(403);
    await request(runtime.app)
      .delete(`/api/photos/${photo.id}`)
      .set('x-revocation-token', photo.revocationToken)
      .expect(200, { deleted: true, photoId: photo.id });

    expect(runtime.db.prepare('SELECT COUNT(*) AS count FROM photos').get()).toMatchObject({ count: 0 });
    expect(await readdir(runtime.paths.photos)).toEqual([]);
  });
});
