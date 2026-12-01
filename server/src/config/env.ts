import 'dotenv/config';
import { resolve } from 'node:path';

function positiveInteger(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return parsed;
}

export interface AppConfig {
  port: number;
  slideDurationMs: number;
  maxFileSizeBytes: number;
  uploadDir: string;
  dbPath: string;
}

export function loadConfig(): AppConfig {
  const maxFileSizeMb = positiveInteger('MAX_FILE_SIZE_MB', 10);
  return {
    port: positiveInteger('PORT', 3000),
    slideDurationMs: positiveInteger('SLIDE_DURATION_MS', 8000),
    maxFileSizeBytes: maxFileSizeMb * 1024 * 1024,
    uploadDir: resolve(process.env.UPLOAD_DIR ?? './storage'),
    dbPath: resolve(process.env.DB_PATH ?? './data/slideshow.sqlite'),
  };
}
