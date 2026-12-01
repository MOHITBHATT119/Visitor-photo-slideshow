import type { EventHub } from './event-hub.js';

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

/** In-memory priority queue. Each upload is one indivisible playback batch:
 * current upload first, then that visitor's older photos in chronological order. */
export class SlideshowQueue {
  private batches: VisitorPlaybackBatch[] = [];

  constructor(private readonly events: EventHub) {}

  enqueue(batch: VisitorPlaybackBatch): void {
    this.batches.push(batch);
    this.events.publish('slideshow:queue', batch);
  }

  acknowledge(batchId: string): boolean {
    const before = this.batches.length;
    this.batches = this.batches.filter((batch) => batch.batchId !== batchId);
    return this.batches.length !== before;
  }

  removePhoto(photoId: string): void {
    this.batches = this.batches
      .map((batch) => {
        const newSlides = batch.newSlides.filter((slide) => slide.id !== photoId);
        const historicalSlides = batch.historicalSlides.filter((slide) => slide.id !== photoId);
        const playbackSlides = [...newSlides, ...historicalSlides];
        return { ...batch, newSlides, historicalSlides, playbackSlides };
      })
      .filter((batch) => batch.playbackSlides.length > 0);
  }

  snapshot(): VisitorPlaybackBatch[] {
    return this.batches.map((batch) => ({
      ...batch,
      newSlides: [...batch.newSlides],
      historicalSlides: [...batch.historicalSlides],
      playbackSlides: [...batch.playbackSlides],
    }));
  }
}
