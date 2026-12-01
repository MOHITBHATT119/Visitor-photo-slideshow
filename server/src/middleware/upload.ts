import multer from 'multer';
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

export function createUploadMiddleware(tempDir: string, maxFileSizeBytes: number) {
  const storage = multer.diskStorage({
    destination(_req, _file, callback) {
      mkdir(tempDir, { recursive: true })
        .then(() => callback(null, tempDir))
        .catch((error: Error) => callback(error, tempDir));
    },
    filename(_req, _file, callback) {
      callback(null, `${randomUUID()}.upload`);
    },
  });

  return multer({
    storage,
    limits: {
      fileSize: maxFileSizeBytes,
      files: 5,
      fields: 3,
      fieldSize: 256,
      parts: 8,
    },
  }).array('photos', 5);
}
