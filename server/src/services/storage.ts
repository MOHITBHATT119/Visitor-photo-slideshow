import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

export interface StoragePaths {
  root: string;
  temp: string;
  photos: string;
}

export async function ensureStorage(uploadDir: string): Promise<StoragePaths> {
  const paths = { root: uploadDir, temp: join(uploadDir, 'tmp'), photos: join(uploadDir, 'photos') };
  await Promise.all([mkdir(paths.temp, { recursive: true }), mkdir(paths.photos, { recursive: true })]);
  return paths;
}
