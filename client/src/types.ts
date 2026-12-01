export interface Slide {
  id: string;
  visitorId: string;
  visitorName: string;
  url: string;
  width: number;
  height: number;
  createdAt: string;
}

export interface VisitorPlaybackBatch {
  batchId: string;
  visitorId: string;
  visitorName: string;
  newSlides: Slide[];
  historicalSlides: Slide[];
  playbackSlides: Slide[];
  enqueuedAt: string;
}

export interface SlidesResponse {
  slides: Slide[];
  priorityQueue: VisitorPlaybackBatch[];
  slideDurationMs: number;
  /** Fallback used when an older backend does not advertise its limit. */
  maxFileSizeBytes?: number;
}

export interface UploadedPhoto {
  id: string;
  url: string;
  width: number;
  height: number;
  byteSize: number;
  revocationToken: string;
}

export interface UploadResponse {
  visitor: {
    id: string;
    name: string;
    returning: boolean;
  };
  photos: UploadedPhoto[];
  playback: VisitorPlaybackBatch;
}

export interface StreamEventMap {
  connected: { connected: boolean; latestEventId: number };
  'slideshow:queue': VisitorPlaybackBatch;
  'slideshow:complete': { batchId: string };
  'photo:deleted': { photoId: string };
}
