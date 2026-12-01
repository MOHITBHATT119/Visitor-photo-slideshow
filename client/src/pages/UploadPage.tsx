import { useEffect, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowUpRight,
  Camera,
  Check,
  CheckCircle2,
  CircleAlert,
  Clock3,
  CloudUpload,
  Copy,
  Images,
  Layers3,
  LoaderCircle,
  LockKeyhole,
  MonitorPlay,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { fetchSlides, uploadPhotos } from '../lib/api';
import { Button } from '../components/ui/button';
import { BentoCard, BentoLabel } from '../components/bento-card';
import { ThemeToggle } from '../components/theme-toggle';
import type { Slide, UploadResponse } from '../types';

interface SelectedPhoto {
  file: File;
  preview: string;
}

const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;
const DEFAULT_DURATION = 8000;
const MAX_PHOTOS = 5;

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function fileSignature(file: File): string {
  return `${file.name}:${file.size}:${file.lastModified}`;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Clipboard API is unavailable on plain HTTP LAN addresses in some browsers.
    const field = document.createElement('textarea');
    field.value = text;
    field.style.position = 'fixed';
    field.style.opacity = '0';
    document.body.appendChild(field);
    field.select();
    const copied = document.execCommand('copy');
    field.remove();
    return copied;
  }
}

export default function UploadPage() {
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  const [consent, setConsent] = useState(false);
  const [photos, setPhotos] = useState<SelectedPhoto[]>([]);
  const [maxBytes, setMaxBytes] = useState(DEFAULT_MAX_BYTES);
  const [duration, setDuration] = useState(DEFAULT_DURATION);
  const [latestSlides, setLatestSlides] = useState<Slide[]>([]);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [result, setResult] = useState<UploadResponse | null>(null);
  const [dragging, setDragging] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const previewsRef = useRef<string[]>([]);
  const mountedRef = useRef(true);
  const uploadRef = useRef<(() => void) | null>(null);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    fetchSlides()
      .then((data) => {
        if (!mountedRef.current) return;
        if (data.maxFileSizeBytes && data.maxFileSizeBytes > 0) setMaxBytes(data.maxFileSizeBytes);
        if (data.slideDurationMs > 0) setDuration(data.slideDurationMs);
        setLatestSlides(data.slides.slice(-3).reverse());
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    previewsRef.current = photos.map((photo) => photo.preview);
  }, [photos]);

  useEffect(
    () => () => {
      mountedRef.current = false;
      uploadRef.current?.();
      previewsRef.current.forEach((url) => URL.revokeObjectURL(url));
    },
    [],
  );

  function addFiles(incoming: FileList | File[]) {
    setError('');
    const known = new Set(photos.map((photo) => fileSignature(photo.file)));
    const accepted: SelectedPhoto[] = [];
    let message = '';

    for (const file of Array.from(incoming)) {
      if (!ACCEPTED_TYPES.includes(file.type)) {
        message = 'Only JPEG, PNG and WebP photos are supported.';
        continue;
      }
      if (file.size > maxBytes) {
        message = `"${file.name}" is larger than ${formatSize(maxBytes)}. Choose a smaller photo.`;
        continue;
      }
      if (known.has(fileSignature(file))) continue;
      if (accepted.length >= MAX_PHOTOS - photos.length) {
        message = `You can share up to ${MAX_PHOTOS} photos at a time.`;
        break;
      }
      known.add(fileSignature(file));
      accepted.push({ file, preview: URL.createObjectURL(file) });
    }

    if (accepted.length > 0) setPhotos([...photos, ...accepted]);
    if (message) setError(message);
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    if (event.dataTransfer.files.length > 0) addFiles(event.dataTransfer.files);
  }

  function onFileChange(event: ChangeEvent<HTMLInputElement>) {
    if (event.target.files?.length) addFiles(event.target.files);
    event.target.value = '';
  }

  function removePhoto(index: number) {
    URL.revokeObjectURL(photos[index]!.preview);
    setPhotos(photos.filter((_, i) => i !== index));
    setError('');
  }

  function resetForm() {
    photos.forEach((photo) => URL.revokeObjectURL(photo.preview));
    setPhotos([]);
    setName('');
    setPin('');
    setConsent(false);
    setError('');
    setProgress(0);
    setResult(null);
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (uploading) return;
    setError('');

    if (name.trim().length < 1 || name.trim().length > 80) {
      setError('Please enter your name (up to 80 characters).');
      return;
    }
    if (!/^\d{4}$/.test(pin)) {
      setError('Your PIN must be exactly four digits.');
      return;
    }
    if (!consent) {
      setError('Please agree to show these photos on the public display.');
      return;
    }
    if (photos.length === 0) {
      setError('Add at least one photo to share.');
      return;
    }

    setUploading(true);
    setProgress(0);
    const upload = uploadPhotos(
      { name: name.trim(), pin, photos: photos.map((photo) => photo.file) },
      (percent) => {
        if (mountedRef.current) setProgress(percent);
      },
    );
    uploadRef.current = upload.cancel;
    try {
      const response = await upload.promise;
      if (mountedRef.current) setResult(response);
    } catch (caught) {
      if (mountedRef.current) {
        setError(caught instanceof Error ? caught.message : 'Upload failed. Please try again.');
      }
    } finally {
      uploadRef.current = null;
      if (mountedRef.current) setUploading(false);
    }
  }

  async function copyToken(photoId: string, token: string) {
    const copied = await copyText(token);
    if (!mountedRef.current) return;
    if (copied) {
      setCopiedId(photoId);
      window.setTimeout(() => {
        if (mountedRef.current) setCopiedId(null);
      }, 2000);
    } else {
      setError('Copying was blocked. Select the code and copy it by hand.');
    }
  }

  const isFormValid = name.trim().length > 0 && /^\d{4}$/.test(pin) && consent && photos.length > 0;
  const enter = (delay: number) =>
    reduceMotion ? {} : { initial: { opacity: 0, y: 14 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.4, delay } };

  return (
    <div className="theme-shift relative min-h-screen overflow-hidden bg-canvas text-ink">
      <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
        <div
          className="aurora absolute -top-52 -left-44 size-[34rem] rounded-full blur-[130px] opacity-35"
          style={{ background: 'rgb(var(--blob-one) / 1)' }}
        />
        <div
          className="aurora-slow absolute -right-52 top-1/4 size-[36rem] rounded-full blur-[140px] opacity-30"
          style={{ background: 'rgb(var(--blob-two) / 1)' }}
        />
        <div
          className="absolute -bottom-48 left-1/3 size-80 rounded-full blur-[120px] opacity-25"
          style={{ background: 'rgb(var(--blob-three) / 1)' }}
        />
      </div>

      <div className="relative mx-auto max-w-7xl px-4 pb-8 sm:px-6 lg:px-8">
        <header className="flex flex-wrap items-center justify-between gap-3 py-6">
          <Link to="/" className="flex items-center gap-3">
            <span className="clay-button grid size-11 place-items-center rounded-2xl bg-brand text-canvas">
              <Images className="size-5" strokeWidth={2.2} />
            </span>
            <span className="font-display text-lg font-extrabold tracking-tight">Visitor Moments</span>
          </Link>
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <Button asChild variant="surface" size="sm" className="rounded-full">
              <Link to="/display">
                <MonitorPlay className="size-4" />
                <span className="hidden sm:inline">Open display</span>
                <ArrowUpRight className="size-3.5" />
              </Link>
            </Button>
          </div>
        </header>

        <main className="pb-8">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:auto-rows-[minmax(160px,auto)] xl:grid-cols-12">
            <BentoCard
              variant="clay"
              className="md:col-span-2 xl:col-span-7 xl:col-start-1 xl:row-span-2 xl:row-start-1 p-6 sm:p-8"
              {...enter(0)}
            >
              <BentoLabel>Live at the venue</BentoLabel>
              <h1 className="mt-4 font-display text-4xl leading-[1.08] font-extrabold tracking-tight sm:text-5xl xl:text-[3.35rem]">
                Your photos,
                <br />
                <span className="bg-[linear-gradient(to_right,rgb(var(--accent)),rgb(var(--accent-soft)),rgb(var(--mint)))] bg-clip-text text-transparent">
                  right on the big screen.
                </span>
              </h1>
              <p className="mt-4 max-w-xl text-sm leading-relaxed text-muted-ink sm:text-base">
                Pick a few favourites, tell us your name, and watch them appear on the display in a moment. Come back
                later with the same PIN and your earlier photos join the show too.
              </p>
              <div className="mt-5 flex flex-wrap gap-2">
                <span className="glass flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-semibold">
                  <Clock3 className="size-3.5 text-brand" /> {Math.round(duration / 1000)}s per photo
                </span>
                <span className="glass flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-semibold">
                  <Layers3 className="size-3.5 text-brand" /> up to {MAX_PHOTOS} at once
                </span>
              </div>
            </BentoCard>

            <BentoCard className="xl:col-span-5 xl:col-start-8 xl:row-start-1" {...enter(0.05)}>
              <div className="flex items-start justify-between gap-3">
                <BentoLabel>On the screen</BentoLabel>
                <span className="flex items-center gap-1.5 text-[11px] font-semibold text-sea">
                  <span className="size-1.5 animate-pulse rounded-full bg-sea" /> Live
                </span>
              </div>
              <div className="mt-4 flex items-center gap-3">
                <div className="flex -space-x-2">
                  {latestSlides.length > 0 ? (
                    latestSlides.map((slide) => (
                      <img
                        key={slide.id}
                        src={slide.url}
                        alt=""
                        className="clay-button size-12 rounded-2xl object-cover ring-2 ring-canvas/80"
                      />
                    ))
                  ) : (
                    [0, 1, 2].map((index) => (
                      <span key={index} className="clay-inset size-12 rounded-2xl" />
                    ))
                  )}
                </div>
                <div className="min-w-0">
                  <p className="font-display text-base font-bold">{latestSlides.length > 0 ? 'Photos are playing' : 'Waiting for photos'}</p>
                  <p className="text-xs text-muted-ink">Tap below to watch the display</p>
                </div>
              </div>
              <Button asChild variant="ghost" size="sm" className="mt-4 -ml-2">
                <Link to="/display">
                  Open display <ArrowUpRight className="size-3.5" />
                </Link>
              </Button>
            </BentoCard>

            <BentoCard className="xl:col-span-5 xl:col-start-8 xl:row-start-2" {...enter(0.1)}>
              <div className="flex gap-4">
                <span className="clay-inset grid size-11 shrink-0 place-items-center rounded-2xl text-brand">
                  <RotateCcw className="size-5" />
                </span>
                <div>
                  <BentoLabel>Come back anytime</BentoLabel>
                  <p className="mt-2 font-display text-base font-bold">Same name, same PIN, same photos.</p>
                  <p className="mt-1 text-xs leading-relaxed text-muted-ink">
                    Your four-digit code brings everything you shared before back to the screen.
                  </p>
                </div>
              </div>
            </BentoCard>

            <div className="md:col-span-2 xl:col-span-7 xl:col-start-1 xl:row-span-3 xl:row-start-3">
              <AnimatePresence mode="wait">
                {result ? (
                  <motion.div key="success" {...enter(0)} className="clay h-full rounded-[28px] p-5 sm:p-7">
                    <div className="flex items-start gap-4">
                      <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-sea/15 text-sea">
                        <CheckCircle2 className="size-6" />
                      </span>
                      <div>
                        <h2 className="font-display text-2xl font-extrabold">You're on the screen!</h2>
                        <p className="mt-1 text-sm text-muted-ink">
                          {result.photos.length} {result.photos.length === 1 ? 'photo is' : 'photos are'} playing now.
                          {result.visitor.returning ? ' Your earlier photos joined the show too.' : ''}
                        </p>
                      </div>
                    </div>

                    <div className="mt-5 grid grid-cols-5 gap-2">
                      {result.photos.map((photo) => (
                        <img
                          key={photo.id}
                          src={photo.url}
                          alt="Your uploaded photo"
                          className="clay-button aspect-square w-full rounded-xl object-cover"
                        />
                      ))}
                    </div>

                    <div className="clay-inset mt-5 rounded-2xl p-4">
                      <div className="flex items-start gap-3">
                        <LockKeyhole className="mt-0.5 size-5 shrink-0 text-brand" />
                        <div>
                          <p className="text-sm font-bold">Save your removal codes</p>
                          <p className="mt-1 text-xs leading-relaxed text-muted-ink">
                            Each code is shown once and removes one photo. Keep it private — anyone with it can take
                            that photo off the display.
                          </p>
                        </div>
                      </div>
                      <div className="mt-4 space-y-2">
                        {result.photos.map((photo, index) => (
                          <div key={photo.id} className="glass flex items-center gap-2 rounded-xl px-3 py-2">
                            <span className="w-5 shrink-0 text-xs text-muted-ink">{index + 1}</span>
                            <code className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap font-mono text-xs">
                              {photo.revocationToken}
                            </code>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => copyToken(photo.id, photo.revocationToken)}
                              className="shrink-0 px-2 text-brand"
                            >
                              {copiedId === photo.id ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                              {copiedId === photo.id ? 'Copied' : 'Copy'}
                            </Button>
                          </div>
                        ))}
                      </div>
                    </div>

                    <Button type="button" variant="surface" onClick={resetForm} className="mt-5 w-full">
                      Share more photos
                    </Button>
                  </motion.div>
                ) : (
                  <motion.form
                    key="form"
                    onSubmit={onSubmit}
                    {...enter(0)}
                    className="clay h-full rounded-[28px] p-5 sm:p-7"
                  >
                    <div className="mb-5">
                      <BentoLabel>Your visit</BentoLabel>
                      <h2 className="mt-2 font-display text-2xl font-extrabold sm:text-3xl">Share your photos</h2>
                      <p className="mt-1 text-sm text-muted-ink">It only takes a minute.</p>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="block">
                        <span className="mb-2 block text-sm font-semibold">Your name</span>
                        <input
                          value={name}
                          onChange={(event) => setName(event.target.value)}
                          maxLength={80}
                          autoComplete="name"
                          placeholder="e.g. Alex Visitor"
                          className="clay-inset w-full rounded-2xl px-4 py-3 text-ink placeholder:text-muted-ink/60 focus:ring-2 focus:ring-brand/40"
                        />
                      </label>
                      <label className="block">
                        <span className="mb-2 block text-sm font-semibold">Your 4-digit PIN</span>
                        <input
                          value={pin}
                          onChange={(event) => setPin(event.target.value.replace(/\D/gu, '').slice(0, 4))}
                          inputMode="numeric"
                          pattern="[0-9]{4}"
                          autoComplete="off"
                          placeholder="e.g. 4821"
                          className="clay-inset w-full rounded-2xl px-4 py-3 font-mono tracking-[0.3em] text-ink placeholder:tracking-normal placeholder:text-muted-ink/60 focus:ring-2 focus:ring-brand/40"
                        />
                      </label>
                    </div>
                    <p className="mt-2 text-xs text-muted-ink">
                      Use the same name and PIN next time to bring these photos back.
                    </p>

                    <div className="mt-5">
                      <span className="mb-2 block text-sm font-semibold">
                        Your photos <span className="text-muted-ink">({photos.length}/{MAX_PHOTOS})</span>
                      </span>
                      <div
                        onDragOver={(event) => {
                          event.preventDefault();
                          setDragging(true);
                        }}
                        onDragLeave={() => setDragging(false)}
                        onDrop={onDrop}
                        className={`clay-inset relative rounded-2xl border-2 border-dashed p-5 text-center transition ${
                          dragging ? 'border-brand bg-brand/10' : 'border-hairline hover:border-brand/50'
                        }`}
                      >
                        <input
                          id="photos"
                          type="file"
                          multiple
                          accept={ACCEPTED_TYPES.join(',')}
                          onChange={onFileChange}
                          className="absolute inset-0 size-full cursor-pointer opacity-0"
                          aria-label="Choose photos"
                        />
                        <CloudUpload className={`mx-auto size-7 ${dragging ? 'text-brand' : 'text-muted-ink'}`} />
                        <p className="mt-2 text-sm font-semibold">
                          Drag photos here, or <span className="text-brand">browse</span>
                        </p>
                        <p className="mt-1 text-xs text-muted-ink">
                          JPEG, PNG or WebP · {formatSize(maxBytes)} each · {MAX_PHOTOS} photos max
                        </p>
                      </div>

                      {photos.length > 0 && (
                        <div className="mt-3 grid grid-cols-5 gap-2">
                          {photos.map((photo, index) => (
                            <div key={photo.preview} className="group relative">
                              <img
                                src={photo.preview}
                                alt={`Selected photo ${index + 1}`}
                                className="clay-button aspect-square w-full rounded-xl object-cover"
                              />
                              <button
                                type="button"
                                onClick={() => removePhoto(index)}
                                aria-label={`Remove photo ${index + 1}`}
                                className="absolute -top-1.5 -right-1.5 grid size-6 place-items-center rounded-full bg-ink text-canvas ring-2 ring-canvas transition hover:bg-red-500"
                              >
                                <X className="size-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <label className="glass mt-5 flex cursor-pointer items-start gap-3 rounded-2xl p-4">
                      <input
                        type="checkbox"
                        checked={consent}
                        onChange={(event) => setConsent(event.target.checked)}
                        className="mt-0.5 size-4 shrink-0 accent-[#d97706]"
                      />
                      <span className="text-sm leading-relaxed text-ink">
                        I agree that these photos can be shown publicly on the display. I can remove them later with
                        the private codes I'll receive.
                      </span>
                    </label>

                    {error && (
                      <div
                        role="alert"
                        className="mt-4 flex items-start gap-2.5 rounded-2xl border border-red-400/30 bg-red-500/10 px-4 py-3 text-sm text-red-600 dark:text-red-200"
                      >
                        <CircleAlert className="mt-0.5 size-4 shrink-0" />
                        <span>{error}</span>
                      </div>
                    )}

                    <Button type="submit" size="lg" disabled={uploading || !isFormValid} className="mt-5 w-full">
                      {uploading ? (
                        <>
                          <LoaderCircle className="size-4 animate-spin" /> Uploading… {progress}%
                        </>
                      ) : (
                        <>
                          Show on the display <Sparkles className="size-4" />
                        </>
                      )}
                    </Button>

                    {uploading && (
                      <div className="clay-inset mt-3 h-1.5 overflow-hidden rounded-full">
                        <div
                          className="h-full rounded-full bg-brand transition-[width] duration-200"
                          style={{ width: `${progress}%` }}
                        />
                      </div>
                    )}

                    <p className="mt-4 flex items-center justify-center gap-1.5 text-center text-xs text-muted-ink">
                      <ShieldCheck className="size-3.5" /> Photos are shown only after you agree.
                    </p>
                  </motion.form>
                )}
              </AnimatePresence>
            </div>

            <BentoCard className="xl:col-span-5 xl:col-start-8 xl:row-span-2 xl:row-start-3" {...enter(0.15)}>
              <div className="flex gap-4">
                <span className="clay-inset grid size-11 shrink-0 place-items-center rounded-2xl text-sea">
                  <ShieldCheck className="size-5" />
                </span>
                <div>
                  <BentoLabel>Your photos, your call</BentoLabel>
                  <p className="mt-2 font-display text-base font-bold">Nothing public without a yes.</p>
                  <p className="mt-1 text-xs leading-relaxed text-muted-ink">
                    Consent is required on every upload, and each photo gets its own one-time removal code.
                  </p>
                </div>
              </div>
            </BentoCard>

            <BentoCard className="xl:col-span-5 xl:col-start-8 xl:row-start-5" {...enter(0.2)}>
              <BentoLabel>How it works</BentoLabel>
              <ol className="mt-3 space-y-2">
                {[
                  { icon: Camera, text: 'Choose up to five photos' },
                  { icon: MonitorPlay, text: 'They appear on the screen right away' },
                  { icon: RotateCcw, text: 'Your PIN brings them back next visit' },
                ].map(({ icon: Icon, text }, index) => (
                  <li key={text} className="flex items-center gap-3 text-sm">
                    <span className="clay-inset grid size-8 shrink-0 place-items-center rounded-xl text-brand">
                      <Icon className="size-4" />
                    </span>
                    <span className="text-muted-ink">
                      <span className="mr-2 font-bold text-ink">{index + 1}.</span>
                      {text}
                    </span>
                  </li>
                ))}
              </ol>
            </BentoCard>
          </div>
        </main>

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-5 text-xs text-muted-ink">
          <span>Made for shared spaces and happy memories.</span>
          <Link to="/display" className="inline-flex items-center gap-1 transition hover:text-brand">
            Display mode <ArrowUpRight className="size-3" />
          </Link>
        </footer>
      </div>
    </div>
  );
}
