# Visitor Photo Slideshow

A small app for events and shared spaces: visitors hand over a few photos, and those photos show up straight away on a TV or computer screen. If someone comes back later, the same photos come back with them.

There are two pages. The upload page is a bento-style dashboard meant for a phone or laptop. The display page is meant for the big screen and runs as a full-screen slideshow.

## What it actually does

- Asks each visitor for a name, a four-digit PIN and explicit permission to show their photos publicly.
- Accepts up to five JPEG, PNG or WebP photos per visit. Files are checked by their real bytes, not their extension.
- Turns each photo into a reasonably sized WebP and gets rid of the original upload file.
- Pushes the new photos to every connected display immediately over Server-Sent Events.
- Plays the new photos first, then anything that visitor shared on earlier visits.
- Falls back to an ambient rotation of recent photos once the visitor's batch is done.
- Gives each photo a one-time removal code, so a visitor can take a picture off the display later.

A returning visitor is recognised by the same name plus the same PIN. We don't store the PIN itself, just a salted hash, and we don't offer a reset — that's deliberate, and the reasoning is in [ASSUMPTIONS.md](ASSUMPTIONS.md).

## Stack

Node.js, TypeScript and Express with Better-SQLite3, Multer and Sharp on the server. Vite, React, Tailwind CSS, Motion, lucide-react and Radix UI primitives in the browser. SSE carries live updates, and Vitest with Supertest covers the API. The reasons for each choice are in [ARCHITECTURE.md](ARCHITECTURE.md).

## Running it

You need Node.js 20.19 or newer (Node 22 is what we use) and npm. `better-sqlite3` and `sharp` are native modules, so you may need a C/C++ build toolchain on a machine where prebuilt binaries aren't available.

```bash
npm install
cp .env.example .env
npm run dev
```

Then:

- **Upload page:** http://localhost:5173/
- **Display page:** http://localhost:5173/display
- **API:** http://localhost:5173/api/health (the Vite dev server proxies `/api` and `/media` to port 3000)

For a production-style run, build once and serve everything from Express:

```bash
npm run build
npm start
```

Now both pages and the API live at http://localhost:3000. The app creates its SQLite file and upload folders on first run. Don't commit `.env`, `storage/` or `data/`.

Useful scripts:

| Command | What it does |
|---|---|
| `npm run dev` | Starts the API and the Vite dev server together |
| `npm run typecheck` | Type-checks both the backend and the client |
| `npm test` | Runs the backend test suite |
| `npm run build` | Compiles TypeScript and builds the client |
| `npm start` | Runs the built app |

If you want it to stay up in the background, PM2 works well with the built app:

```bash
pm2 start dist/server/src/index.js --name visitor-photo-slideshow
pm2 save
```

Run that from the project root so Express can find `client/dist`. We used exactly this setup while testing; `pm2 logs visitor-photo-slideshow` shows the server output.

## What's where

```text
server/src/
  app.ts                 Express app, middleware, static client serving
  index.ts               Server entry point
  config/env.ts          Environment variables
  db/database.ts         SQLite schema and connection setup
  middleware/upload.ts   Multer disk storage and upload limits
  routes/api.ts          Uploads, deletion, slides, SSE, batch completion
  services/              Storage, Sharp, queue, event hub
  utils/                 Mutex, PIN hashing, tokens
client/src/
  pages/UploadPage.tsx   Bento dashboard, upload form and success screen
  pages/DisplayPage.tsx  Full-screen slideshow client
  components/            Theme provider/toggle, bento card, shadcn-style UI parts
  lib/api.ts             Typed API calls, including upload progress
  lib/utils.ts           Class-name helper used by the UI components
  types.ts               Shared response shapes
  styles.css             Tailwind theme, glass/clay utilities, global styles
tests/backend.test.ts    HTTP-level backend tests
```

More detail on the design is in [ARCHITECTURE.md](ARCHITECTURE.md). The prompts we used, and the mistakes we caught along the way, are in [AI_LOG.md](AI_LOG.md).

## Using the upload page

The visitor fills in their name, picks a four-digit PIN, chooses one to five photos and ticks the consent box. The form won't submit until all of that is present. While the upload runs there's a progress bar; when it finishes, the page shows the photos and their removal codes with a copy button.

The page is a bento grid of frosted and soft-raised cards. One card shows what's on the screen right now, another explains how returning visitors work, and the form sits in the largest card. The theme control in the header switches between light, dark and "match my device"; the choice is remembered in the browser. The display page deliberately stays dark, because it's meant for a TV.

Those codes matter. Each one is shown once, is never stored in plain text, and is the only way to remove that specific photo. We tell visitors to save them, and we keep them out of URLs and logs.

## Using the display page

Open `/display` on the TV or computer and put the browser into fullscreen (there's a button for it too). It loads the current playlist, connects to the live event stream, and shows each photo for `SLIDE_DURATION_MS`. A visitor's new photos interrupt the ambient rotation; when their batch finishes, the display tells the server so it doesn't replay it after a refresh. Deleted photos disappear from the rotation as well.

The display only preloads the image coming up next — loading a whole library on a Smart TV is a good way to make it sluggish. It also pauses its timer while the tab is hidden, skips images that fail to load, and resyncs with the server when you come back to the tab. Very short configured durations are floored at one second so the slideshow doesn't spin.

## Environment variables

| Variable | Default | What it controls |
|---|---|---|
| `PORT` | `3000` | API port |
| `SLIDE_DURATION_MS` | `8000` | Milliseconds each photo stays on screen |
| `MAX_FILE_SIZE_MB` | `10` | Largest accepted raw photo |
| `UPLOAD_DIR` | `./storage` | Where temporary and optimised photos go |
| `DB_PATH` | `./data/slideshow.sqlite` | SQLite file |

`.env.example` has placeholder/default values only. There are no secrets in this project.

## The API, briefly

Everything is under `/api`.

| Route | Purpose |
|---|---|
| `POST /api/uploads` | Multipart upload with `name`, `pin`, `consent=true` and 1–5 `photos` files |
| `GET /api/slides` | Ambient slides, pending priority batches, slide duration and upload limit |
| `GET /api/stream` | SSE stream: `connected`, `slideshow:queue`, `slideshow:complete`, `photo:deleted` |
| `POST /api/slides/:batchId/complete` | Marks a visitor batch as played |
| `DELETE /api/photos/:id` | Removes a photo when given its `x-revocation-token` |
| `GET /api/health` | Simple health check |

Optimised images are served from `/media/<filename>`. A curl example:

```bash
curl -X POST http://localhost:3000/api/uploads \
  -F 'name=Alex Visitor' \
  -F 'pin=4821' \
  -F 'consent=true' \
  -F 'photos=@./photo.jpg'
```

The response includes the visitor (with a `returning` flag), each uploaded photo with its removal code, and the ordered playback batch.

## Tests and checks

```bash
npm test
npm run typecheck
npm run build
```

The automated tests go through real HTTP requests against a temporary SQLite database and upload directory. They cover fake images, missing consent, returning-visitor ordering, uploads arriving at the same time, duplicate identity under concurrency, batch completion and token-protected deletion.

We also walked through the app manually. Results are below.

### Manual test plan

| Check | How we tested it | Result |
|---|---|---|
| Clean install | `npm install` from a checkout with no `node_modules` | Passed |
| Type safety | `npm run typecheck` (backend + client) | Passed |
| Automated suite | `npm test` — 6 tests | Passed |
| Production build | `npm run build` — TypeScript plus Vite output, vendor chunks split | Passed |
| Production boot | `npm start`, then `/`, `/display`, `/api/health`, `/api/slides` | Passed — all 200 |
| PM2 run | Started the built app under PM2 and checked health and both pages | Passed |
| Upload end to end | Posted a generated PNG with name, PIN and consent; got a WebP URL and a removal code | Passed |
| Served media | Fetched the returned `/media/...` URL | Passed — `image/webp` |
| Live stream | Connected to `/api/stream` and received the `connected` event | Passed |
| Dev mode | `npm run dev`, then checked Vite on port 5173 and its `/api` and `/media` proxy | Passed |
| Theme control | Clicked light, dark and system in headless Chrome; checked `data-theme` and local storage | Passed |
| Responsive layout | Checked 390, 768, 1024 and 1440 px widths for horizontal overflow | Passed — none found |
| Browser render | Loaded both pages in headless Chrome and looked for console errors | Passed |

Browser checks were run on 1 December 2026 with Node v24.22.3. Results on other machines may differ, so re-run them if your environment is different.

## A few operational notes

The queue and SSE replay history live in memory. Photos survive a restart because they're in SQLite and on disk, but a pending visitor batch doesn't. If the display reconnects it refetches `/api/slides`, which is enough to pick up the library again.

CORS is still open to make local development painless, and the batch-completion endpoint trusts its caller. Both should be locked down before this faces the public internet, along with rate limiting, HTTPS and a retention policy. Those are listed as open items in [ARCHITECTURE.md](ARCHITECTURE.md).

There's no public deployment or GitHub remote yet. When there is, add the link here.

## Publishing

This is a local Git repository with separate commits for the scaffold, backend, documentation, frontend and integration work. To put it on GitHub, create an empty public repository and push:

```bash
git remote add origin https://github.com/<your-account>/visitor-photo-slideshow.git
git push -u origin main
```

Leave `.env`, uploaded photos and the SQLite data directory out of the commit.
