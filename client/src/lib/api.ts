import type { SlidesResponse, UploadResponse } from '../types';

export class ApiRequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

function friendlyError(status: number, payload: unknown): string {
  const message = typeof payload === 'object' && payload !== null && 'error' in payload
    ? String((payload as { error: unknown }).error)
    : '';

  if (status === 413) return 'One of those photos is too large. Try a smaller file.';
  if (status === 400 && /consent/i.test(message)) return 'Please agree to public display before uploading.';
  if (status === 400 && /JPEG|PNG|WebP|image/i.test(message)) {
    return 'One of those files is not a photo we can read. Use a JPEG, PNG, or WebP image.';
  }
  if (status === 400 && /PIN/i.test(message)) return 'The PIN needs to be exactly four digits.';
  if (status === 400 && /name/i.test(message)) return 'Please enter your name first.';
  if (status === 401 || status === 403) return 'That removal code is not valid for this photo.';
  if (status === 404) return 'That photo is no longer on the display.';
  if (status === 0) return 'Could not reach the server. Check your connection and try again.';
  if (status >= 500) return 'The server had a problem. Please try again in a moment.';
  return message || 'Something went wrong while uploading. Please try again.';
}

async function parseJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

export async function fetchSlides(): Promise<SlidesResponse> {
  const response = await fetch('/api/slides', { signal: AbortSignal.timeout(10_000) });
  const payload = await parseJson(response);
  if (!response.ok) throw new ApiRequestError('Could not load the slideshow.', response.status);
  const data = payload as SlidesResponse;
  if (!data || !Array.isArray(data.slides) || !Array.isArray(data.priorityQueue)) {
    throw new ApiRequestError('The slideshow sent an unexpected response.', response.status);
  }
  return data;
}

export async function acknowledgeBatch(batchId: string): Promise<void> {
  await fetch(`/api/slides/${encodeURIComponent(batchId)}/complete`, {
    method: 'POST',
    signal: AbortSignal.timeout(10_000),
  });
}

export async function deletePhoto(photoId: string, revocationToken: string): Promise<void> {
  const response = await fetch(`/api/photos/${encodeURIComponent(photoId)}`, {
    method: 'DELETE',
    headers: { 'x-revocation-token': revocationToken },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    const payload = await parseJson(response);
    throw new ApiRequestError(friendlyError(response.status, payload), response.status);
  }
}

interface UploadInput {
  name: string;
  pin: string;
  photos: File[];
}

/** XMLHttpRequest is used here only so the form can show a real progress bar. */
export function uploadPhotos(
  { name, pin, photos }: UploadInput,
  onProgress: (percent: number) => void,
): { promise: Promise<UploadResponse>; cancel: () => void } {
  const body = new FormData();
  body.append('name', name);
  body.append('pin', pin);
  body.append('consent', 'true');
  for (const photo of photos) body.append('photos', photo, photo.name);

  let activeRequest: XMLHttpRequest | null = null;

  const promise = new Promise<UploadResponse>((resolve, reject) => {
    const request = new XMLHttpRequest();
    activeRequest = request;
    request.open('POST', '/api/uploads');

    request.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable) onProgress(Math.min(99, Math.round((event.loaded / event.total) * 100)));
    });
    request.addEventListener('load', () => {
      let payload: unknown = null;
      try {
        payload = JSON.parse(request.responseText);
      } catch {
        // handled by the status check below
      }
      if (request.status >= 200 && request.status < 300) {
        onProgress(100);
        resolve(payload as UploadResponse);
      } else {
        reject(new ApiRequestError(friendlyError(request.status, payload), request.status));
      }
    });
    request.addEventListener('error', () => reject(new ApiRequestError(friendlyError(0, null), 0)));
    request.addEventListener('abort', () => reject(new ApiRequestError('Upload cancelled.', 0)));
    request.send(body);
  });

  return { promise, cancel: () => activeRequest?.abort() };
}
