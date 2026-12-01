import sharp from 'sharp';
import { randomUUID } from 'node:crypto';
import { rename, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { fileTypeFromFile } from 'file-type';
import type { StoragePaths } from './storage.js';

sharp.cache(false);
sharp.concurrency(2);

const PROCESSING_SLOTS = 2;
let activeProcessing = 0;
const waiters: Array<() => void> = [];

async function acquireProcessingSlot(): Promise<() => void> {
  if (activeProcessing < PROCESSING_SLOTS) {
    activeProcessing += 1;
  } else {
    // A released slot is handed directly to the next waiter, so a new request
    // cannot steal it between wake-up and continuation.
    await new Promise<void>((resolve) => waiters.push(resolve));
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const next = waiters.shift();
    if (next) next();
    else activeProcessing -= 1;
  };
}

export class InvalidImageError extends Error {
  constructor(message = 'Only JPEG, PNG, and WebP image files are allowed') {
    super(message);
    this.name = 'InvalidImageError';
  }
}

export interface ProcessedImage {
  id: string;
  filename: string;
  path: string;
  byteSize: number;
  width: number;
  height: number;
}

export async function validateAndOptimizeImage(rawPath: string, paths: StoragePaths): Promise<ProcessedImage> {
  const release = await acquireProcessingSlot();
  try {
    const detected = await fileTypeFromFile(rawPath);
    const allowed = new Set(['image/jpeg', 'image/png', 'image/webp']);
    if (!detected || !allowed.has(detected.mime)) throw new InvalidImageError();

    const id = randomUUID();
    const filename = `${id}.webp`;
    const partialPath = join(paths.photos, `${id}.partial.webp`);
    const finalPath = join(paths.photos, filename);
    try {
      const info = await sharp(rawPath, { failOn: 'error' })
        .rotate()
        .resize({ width: 1920, height: 1080, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 82, effort: 4 })
        .toFile(partialPath);
      await rename(partialPath, finalPath);
      const fileInfo = await stat(finalPath);
      return {
        id,
        filename,
        path: finalPath,
        byteSize: fileInfo.size,
        width: info.width,
        height: info.height,
      };
    } catch (error) {
      await Promise.all([
        unlink(partialPath).catch(() => undefined),
        unlink(finalPath).catch(() => undefined),
      ]);
      if (error instanceof InvalidImageError) throw error;
      const code = typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code: unknown }).code)
        : '';
      if (['ENOSPC', 'EACCES', 'EROFS', 'EMFILE', 'ENFILE', 'ENOENT'].includes(code)) throw error;
      throw new InvalidImageError('The uploaded file is not a decodable JPEG, PNG, or WebP image');
    }
  } finally {
    release();
  }
}
