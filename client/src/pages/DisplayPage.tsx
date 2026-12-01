import { useEffect, useReducer, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Images, Maximize2, Minimize2, MonitorPlay, Plus } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { acknowledgeBatch, fetchSlides } from '../lib/api';
import type { Slide, SlidesResponse, VisitorPlaybackBatch } from '../types';

type ConnectionStatus = 'connecting' | 'live' | 'retrying';

interface ActiveBatch {
  batchId: string;
  batch: VisitorPlaybackBatch;
  slides: Slide[];
  index: number;
}

interface DisplayState {
  duration: number;
  ambient: Slide[];
  ambientIndex: number;
  queue: VisitorPlaybackBatch[];
  active: ActiveBatch | null;
  completed: string[];
  deleted: string[];
  status: ConnectionStatus;
  ackPending: string | null;
  epoch: number;
}

type Action =
  | { type: 'snapshot'; data: SlidesResponse }
  | { type: 'queue'; batch: VisitorPlaybackBatch }
  | { type: 'complete'; batchId: string }
  | { type: 'delete'; photoId: string }
  | { type: 'status'; status: ConnectionStatus }
  | { type: 'tick'; failed?: string[] }
  | { type: 'ackSent'; batchId: string };

const initialState: DisplayState = {
  duration: 8000,
  ambient: [],
  ambientIndex: 0,
  queue: [],
  active: null,
  completed: [],
  deleted: [],
  status: 'connecting',
  ackPending: null,
  epoch: 0,
};

function startBatch(batch: VisitorPlaybackBatch | undefined): ActiveBatch | null {
  return batch ? { batchId: batch.batchId, batch, slides: batch.playbackSlides, index: 0 } : null;
}

function filterBatch(batch: VisitorPlaybackBatch, keep: (slide: Slide) => boolean): VisitorPlaybackBatch {
  return {
    ...batch,
    newSlides: batch.newSlides.filter(keep),
    historicalSlides: batch.historicalSlides.filter(keep),
    playbackSlides: batch.playbackSlides.filter(keep),
  };
}

function reducer(state: DisplayState, action: Action): DisplayState {
  switch (action.type) {
    case 'snapshot': {
      const completed = new Set(state.completed);
      const deleted = new Set(state.deleted);
      const byId = new Map<string, VisitorPlaybackBatch>();
      for (const batch of state.queue) byId.set(batch.batchId, batch);
      for (const batch of action.data.priorityQueue ?? []) byId.set(batch.batchId, batch);
      if (state.active) byId.set(state.active.batchId, state.active.batch);

      const queue = [...byId.values()].filter(
        (batch) => !completed.has(batch.batchId) && batch.playbackSlides.some((slide) => !deleted.has(slide.id)),
      );
      const ambient = (action.data.slides ?? []).filter((slide) => !deleted.has(slide.id));

      return {
        ...state,
        duration:
          action.data.slideDurationMs >= 1000
            ? action.data.slideDurationMs
            : Math.max(1000, state.duration),
        ambient,
        ambientIndex: ambient.length > 0 ? state.ambientIndex % ambient.length : 0,
        queue,
        active: state.active ?? startBatch(queue[0]),
        epoch: state.epoch + 1,
      };
    }

    case 'queue': {
      if (state.completed.includes(action.batch.batchId)) return state;
      const alreadyKnown =
        state.queue.some((batch) => batch.batchId === action.batch.batchId) ||
        state.active?.batchId === action.batch.batchId;
      const queue = alreadyKnown ? state.queue : [...state.queue, action.batch];
      return {
        ...state,
        queue,
        active: state.active ?? startBatch(queue[0]),
        epoch: state.epoch + 1,
      };
    }

    case 'complete': {
      if (state.completed.includes(action.batchId)) return state;
      return {
        ...state,
        completed: [...state.completed, action.batchId],
        queue: state.queue.filter((batch) => batch.batchId !== action.batchId),
        epoch: state.epoch + 1,
      };
    }

    case 'delete': {
      const keep = (slide: Slide) => slide.id !== action.photoId;
      const ambient = state.ambient.filter(keep);
      let queue = state.queue
        .map((batch) => filterBatch(batch, keep))
        .filter((batch) => batch.playbackSlides.length > 0);

      let active = state.active;
      let ackPending = state.ackPending;
      if (active) {
        const slides = active.slides.filter(keep);
        if (slides.length === 0) {
          const batchId = active.batchId;
          queue = queue.filter((batch) => batch.batchId !== batchId);
          active = startBatch(queue[0]);
          if (!state.completed.includes(batchId)) ackPending = batchId;
        } else {
          active = { ...active, slides, index: Math.min(active.index, slides.length - 1) };
        }
      }

      return {
        ...state,
        deleted: state.deleted.includes(action.photoId) ? state.deleted : [...state.deleted, action.photoId],
        ambient,
        ambientIndex: ambient.length > 0 ? state.ambientIndex % ambient.length : 0,
        queue,
        active,
        ackPending,
        epoch: state.epoch + 1,
      };
    }

    case 'status':
      return state.status === action.status ? state : { ...state, status: action.status };

    case 'tick': {
      const failed = new Set(action.failed ?? []);
      if (state.active) {
        let nextIndex = state.active.index + 1;
        while (nextIndex < state.active.slides.length && failed.has(state.active.slides[nextIndex]!.id)) {
          nextIndex += 1;
        }
        if (nextIndex < state.active.slides.length) {
          return { ...state, active: { ...state.active, index: nextIndex }, epoch: state.epoch + 1 };
        }

        const batchId = state.active.batchId;
        const wasCompleted = state.completed.includes(batchId);
        const completed = wasCompleted ? state.completed : [...state.completed, batchId];
        const queue = state.queue.filter((batch) => batch.batchId !== batchId);
        return {
          ...state,
          completed,
          queue,
          active: startBatch(queue[0]),
          ackPending: wasCompleted ? state.ackPending : batchId,
          epoch: state.epoch + 1,
        };
      }

      if (state.ambient.length === 0) return state;
      let nextIndex = (state.ambientIndex + 1) % state.ambient.length;
      for (let hops = 0; hops < state.ambient.length && failed.has(state.ambient[nextIndex]!.id); hops += 1) {
        nextIndex = (nextIndex + 1) % state.ambient.length;
      }
      return { ...state, ambientIndex: nextIndex, epoch: state.epoch + 1 };
    }

    case 'ackSent':
      return state.ackPending === action.batchId ? { ...state, ackPending: null } : state;
  }
}

function parseEvent<T>(data: string): T | null {
  try {
    return JSON.parse(data) as T;
  } catch {
    return null;
  }
}

function isValidBatch(value: unknown): value is VisitorPlaybackBatch {
  if (!value || typeof value !== 'object') return false;
  const batch = value as Partial<VisitorPlaybackBatch>;
  return (
    typeof batch.batchId === 'string' &&
    typeof batch.visitorName === 'string' &&
    Array.isArray(batch.playbackSlides) &&
    batch.playbackSlides.every((slide) => slide && typeof slide.id === 'string' && typeof slide.url === 'string') &&
    Array.isArray(batch.newSlides) &&
    Array.isArray(batch.historicalSlides)
  );
}

export default function DisplayPage() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [windowHidden, setWindowHidden] = useState(document.hidden);
  const [failedIds, setFailedIds] = useState<string[]>([]);
  const mountedRef = useRef(true);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      fetchSlides()
        .then((data) => {
          if (!cancelled) dispatch({ type: 'snapshot', data });
        })
        .catch(() => {
          if (!cancelled) dispatch({ type: 'status', status: 'retrying' });
        });
    };
    load();

    const source = new EventSource('/api/stream');
    source.addEventListener('open', () => dispatch({ type: 'status', status: 'live' }));
    source.addEventListener('error', () => dispatch({ type: 'status', status: 'retrying' }));
    source.addEventListener('connected', () => {
      dispatch({ type: 'status', status: 'live' });
      load();
    });
    source.addEventListener('slideshow:queue', (event) => {
      const batch = parseEvent<unknown>((event as MessageEvent<string>).data);
      if (isValidBatch(batch)) dispatch({ type: 'queue', batch });
    });
    source.addEventListener('slideshow:complete', (event) => {
      const payload = parseEvent<{ batchId: string }>((event as MessageEvent<string>).data);
      if (payload?.batchId) dispatch({ type: 'complete', batchId: payload.batchId });
    });
    source.addEventListener('photo:deleted', (event) => {
      const payload = parseEvent<{ photoId: string }>((event as MessageEvent<string>).data);
      if (payload?.photoId) dispatch({ type: 'delete', photoId: payload.photoId });
    });

    return () => {
      cancelled = true;
      source.close();
    };
  }, []);

  // A hidden tab shouldn't burn through slides, and coming back should resync
  // with whatever happened while the display was in the background.
  useEffect(() => {
    const onChange = () => {
      setWindowHidden(document.hidden);
      if (!document.hidden) {
        fetchSlides()
          .then((data) => {
            if (mountedRef.current) dispatch({ type: 'snapshot', data });
          })
          .catch(() => undefined);
      }
    };
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);

  useEffect(() => {
    if (windowHidden) return;
    const timer = window.setTimeout(() => dispatch({ type: 'tick', failed: failedIds }), state.duration);
    return () => window.clearTimeout(timer);
  }, [state.duration, state.epoch, windowHidden, failedIds]);

  useEffect(() => {
    if (!state.ackPending) return;
    const batchId = state.ackPending;
    acknowledgeBatch(batchId)
      .catch(() => undefined)
      .finally(() => {
        if (mountedRef.current) dispatch({ type: 'ackSent', batchId });
      });
  }, [state.ackPending]);

  useEffect(() => {
    const onChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  useEffect(() => () => {
    mountedRef.current = false;
  }, []);

  const current = state.active
    ? (state.active.slides[state.active.index] ?? null)
    : (state.ambient[state.ambientIndex] ?? null);

  const nextSlide = state.active
    ? (state.active.slides[state.active.index + 1] ?? state.ambient[state.ambientIndex] ?? null)
    : (state.ambient[(state.ambientIndex + 1) % Math.max(state.ambient.length, 1)] ?? null);

  useEffect(() => {
    if (!nextSlide) return;
    const image = new Image();
    image.src = nextSlide.url;
  }, [nextSlide?.url]);

  const slideKey = current
    ? `${current.id}-${state.active?.batchId ?? 'ambient'}-${state.active?.index ?? state.ambientIndex}`
    : 'empty';
  const seconds = Math.max(state.duration / 1000, 1);

  function toggleFullscreen() {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    } else {
      void document.documentElement.requestFullscreen().catch(() => undefined);
    }
  }

  return (
    <div className="fixed inset-0 select-none overflow-hidden bg-black font-sans text-white">
      <div aria-hidden className="absolute inset-0 bg-[radial-gradient(circle_at_50%_0%,#16203a_0%,#000_65%)]" />

      <AnimatePresence>
        {current && (
          <motion.div
            key={current.id}
            className="absolute inset-0 scale-125 bg-cover bg-center opacity-25 blur-3xl"
            style={{ backgroundImage: `url(${current.url})` }}
            initial={{ opacity: 0 }}
            animate={{ opacity: 0.25 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.8 }}
          />
        )}
      </AnimatePresence>

      <div className="absolute inset-0 p-4 sm:p-8 lg:p-12">
        <AnimatePresence>
          {current && (
            <motion.img
              key={slideKey}
              src={current.url}
              alt={`Photo shared by ${current.visitorName}`}
              className="absolute inset-0 m-auto max-h-full max-w-full rounded-sm object-contain shadow-[0_30px_100px_rgba(0,0,0,0.6)]"
              initial={reduceMotion ? false : { opacity: 0, scale: 1.015 }}
              animate={reduceMotion ? { opacity: 1 } : { opacity: 1, scale: 1.06 }}
              exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 1.02 }}
              transition={
                reduceMotion
                  ? { duration: 0.15 }
                  : { opacity: { duration: 0.75 }, scale: { duration: seconds, ease: 'linear' } }
              }
              onError={() => {
                if (!current) return;
                const failed = failedIds.includes(current.id) ? failedIds : [...failedIds, current.id];
                setFailedIds(failed);
                dispatch({ type: 'tick', failed });
              }}
            />
          )}
        </AnimatePresence>
      </div>

      <div className="absolute inset-x-0 top-0 h-1 bg-white/10">
        <motion.div
          key={slideKey}
          className="h-full bg-accent-400"
          initial={{ width: '0%' }}
          animate={{ width: '100%' }}
          transition={{ duration: seconds, ease: 'linear' }}
        />
      </div>

      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-4 bg-gradient-to-b from-black/70 to-transparent p-5 sm:p-8">
        <div className="flex items-center gap-3 opacity-80">
          <span className="grid size-9 place-items-center rounded-xl bg-white/10 ring-1 ring-white/15 backdrop-blur">
            <Images className="size-4.5" />
          </span>
          <div>
            <p className="font-display text-sm font-bold tracking-wide">Visitor Moments</p>
            {state.active && <p className="text-[11px] text-accent-400">Now showing a recent visit</p>}
          </div>
        </div>

        <div className="pointer-events-auto flex items-center gap-2">
          <span className="flex items-center gap-2 rounded-full bg-black/40 px-3 py-1.5 text-xs text-white/70 ring-1 ring-white/10 backdrop-blur">
            <span
              className={`size-1.5 rounded-full ${
                state.status === 'live' ? 'bg-mint-400 shadow-[0_0_8px_#5eead4]' : 'bg-amber-400 animate-pulse'
              }`}
            />
            {state.status === 'live' ? 'Live' : state.status === 'connecting' ? 'Connecting' : 'Reconnecting'}
          </span>
          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            className="grid size-9 place-items-center rounded-full bg-black/40 text-white/70 ring-1 ring-white/10 backdrop-blur transition hover:bg-white/15 hover:text-white"
          >
            {isFullscreen ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
          </button>
          <Link
            to="/"
            aria-label="Upload photos"
            className="grid size-9 place-items-center rounded-full bg-black/40 text-white/70 ring-1 ring-white/10 backdrop-blur transition hover:bg-white/15 hover:text-white"
          >
            <Plus className="size-4" />
          </Link>
        </div>
      </div>

      <AnimatePresence>
        {current && (
          <motion.div
            key={slideKey}
            className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between gap-4 bg-gradient-to-t from-black/85 via-black/35 to-transparent px-5 pt-24 pb-6 sm:px-8 sm:pb-8 lg:px-12"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.5 }}
          >
            <div className="flex items-center gap-3">
              <span className="grid size-10 place-items-center rounded-full bg-accent-400/20 text-accent-400 ring-1 ring-accent-400/30">
                <MonitorPlay className="size-4.5" />
              </span>
              <div>
                <p className="font-display text-base font-semibold text-white sm:text-lg">
                  {state.active ? `Shared by ${state.active.batch.visitorName}` : current.visitorName}
                </p>
                <p className="text-xs text-white/55 sm:text-sm">
                  {state.active ? 'Fresh from this visit' : 'From our visitors'} ·{' '}
                  {new Date(current.createdAt).toLocaleDateString()}
                </p>
              </div>
            </div>
            {state.queue.length > 0 && (
              <span className="hidden rounded-full bg-white/10 px-3 py-1.5 text-xs text-white/70 ring-1 ring-white/10 sm:block">
                {state.queue.length} more in the queue
              </span>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {!current && (
        <div className="absolute inset-0 grid place-items-center px-6 text-center">
          <div>
            <span className="mx-auto grid size-20 place-items-center rounded-3xl bg-white/5 ring-1 ring-white/10">
              <Images className="size-9 text-white/40" />
            </span>
            <h1 className="mt-6 font-display text-3xl font-bold sm:text-4xl">Waiting for photos</h1>
            <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-white/50 sm:text-base">
              Open the upload page on your phone, share a few photos, and they'll appear here straight away.
            </p>
            <Link
              to="/"
              className="mt-7 inline-flex items-center gap-2 rounded-full bg-accent-400 px-5 py-2.5 text-sm font-bold text-ink-950 transition hover:bg-accent-500"
            >
              <Plus className="size-4" /> Share a photo
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
