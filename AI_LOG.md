# AI development log

This is a record of how the app was actually built — the prompts we gave, what came back, and the places where we had to go back and fix something. The mistakes are included on purpose: catching them is part of the assignment.

## Key prompts and interactions

1. **"Build the backend first: Express, SQLite, uploads, image processing, SSE and tests."**
   We asked for the API before any UI so the behaviour could be tested over HTTP. The result was a split into config, database, upload middleware, image processing, storage, queue, event hub, routes and utilities.

2. **"Read the assignment brief and check that every required file exists."**
   This surfaced `AI_LOG.md` as a required deliverable that wasn't in the original file list, so we added it early instead of bolting it on at the end.

3. **"How can a returning visitor be identified without storing a password?"**
   We settled on a normalised name plus a four-digit PIN, with a per-visitor salt and `scrypt` hash. Distinct visitors can share a display name as long as their PINs differ.

4. **Mistake — consent was going to be checked before the multipart parse.**
   The first plan had middleware rejecting uploads based on `req.body.consent`. That's wrong: multipart fields can come after the file parts, and `req.body` isn't complete until Multer is finished. We noticed it while walking through the streaming lifecycle, and moved the check into the controller after Multer, with all temp files still going through the `finally` cleanup.

5. **Mistake — the whole Sharp workload was inside a mutex.**
   An early concurrency sketch locked the entire image transform, which quietly reduced throughput to one image at a time even though the intention was two. Inspecting the lock scope against the stated two-slot cap made it obvious. We removed the outer lock, kept a two-slot semaphore for Sharp, and left the FIFO mutex for visitor matching, the SQLite commit and the event broadcast.

6. **"Make sure a batch can't be saved but published out of order."**
   We put visitor matching, the history snapshot, the transaction and the queue broadcast inside one FIFO critical section. A batch is enqueued as a single object with the new photos ahead of the old ones.

7. **"Check spoofed files, broken transforms and leftover temporary files."**
   The result was magic-byte validation, a `.partial.webp` output that is renamed only after success, cleanup of partial files on failure, and unconditional unlinking of raw uploads in `finally`.

8. **"A TV that reconnects shouldn't replay every upload it ever saw."**
   We added `POST /api/slides/:batchId/complete` and a `slideshow:complete` event. The display tells the server when a batch is done, and the server drops it from the pending snapshot.

9. **"Prove the important requirements with real HTTP requests."**
   The Vitest + Supertest suite exercises disguised images, missing consent, returning-visitor order, simultaneous uploads from different people, simultaneous uploads from the same person, batch completion and token-protected deletion.

10. **"Now build the frontend: a friendly upload form and a full-screen display. Use whatever libraries make the result good, and make sure the whole project runs cleanly."**
    We asked for Vite + React + TypeScript with Tailwind, Motion and lucide-react, then wired the display to the SSE contract rather than inventing a new API. This is where three more mistakes turned up:

    - **The upload `cancel` handle did nothing.** The first version of the upload helper returned `cancel: () => undefined`, so nothing could actually stop a request. We spotted it while reviewing the helper and changed it to hold the `XMLHttpRequest` and call `abort()` on it.
    - **The static-client path was wrong for the compiled output.** Working out the path from `dist/server/src/app.ts` would have pointed at `dist/client/dist`, while Vite writes to `client/dist`. We caught this before running the production server and resolved the folder from `process.cwd()` instead.
    - **Express 5 doesn't allow the old `app.get('*')` fallback.** We nearly wrote that for the single-page app, checked the route syntax, and used a plain middleware that sends `index.html` only for GET requests that aren't `/api` or `/media`.

    We also gave the display a single reducer because snapshot loads, SSE events and the slide timer can all arrive at once. Keeping the state transitions in one place made the deduplication and timer reset much easier to reason about.

    We followed that up with **"make the UI more reliable, use a bento grid with glass and clay styling, add a theme toggle, check responsive design, and make the docs match"**. That produced the bento dashboard, a light/dark/system theme stored in local storage, shadcn-style controls built on Radix, and the reliability guards described in `ASSUMPTIONS.md`. Two more mistakes showed up here:

    - **The headline gradient was invisible.** Tailwind's `from-brand via-brand-soft to-sea` stops resolved to `rgba(0, 0, 0, 0)` because those colours are CSS variables with an alpha placeholder. The text was technically rendered but transparent. We only noticed it in a screenshot, confirmed it by reading the computed style in the browser, and replaced the gradient with an explicit `linear-gradient` using the theme variables directly.
    - **A hidden tab kept burning through slides.** The slide timer depended only on duration and epoch, so a background tab advanced the slideshow while nobody was watching. We added a visibility listener that pauses the timer and refetches `/api/slides` when the display comes back.

    We also checked the layout at four widths (390, 768, 1024 and 1440 px) and found no horizontal overflow, and split the vendor bundles so the production build no longer warns about chunk size.

## Verification checklist

- [x] `npm install` completes from a checkout with no `node_modules`.
- [x] `npm run typecheck` passes for the backend and the client.
- [x] `npm test` passes — 6 backend tests.
- [x] `npm run build` compiles TypeScript and builds the client.
- [x] `npm start` serves both pages and the API, and an uploaded photo is reachable at its `/media` URL.
- [x] `npm run dev` serves Vite on port 5173 and proxies `/api` and `/media` correctly.
- [x] Both pages render in headless Chrome without React console errors.
- [x] The theme control switches light, dark and system, and persists the choice.
- [x] The layout has no horizontal overflow at 390, 768, 1024 and 1440 px.
- [x] The built app runs under PM2 and serves both pages.

## Verification run, 1 December 2026

Node v24.22.3, npm 11.19.1.

- `npm install`: completed, with native modules loading successfully.
- `npm run typecheck`: clean for backend and client.
- `npm test`: 6 passed, 1 file, no failures.
- `npm run build`: TypeScript compiled and Vite produced the client bundle in separate React, Motion and Radix chunks, with no size warning.
- Production smoke test: `/`, `/display`, `/api/health` and `/api/slides` all returned 200. A generated PNG was uploaded successfully, the WebP was served as `image/webp`, and `/api/stream` sent its `connected` event.
- Development smoke test: Vite served both pages and successfully proxied the health, slides and media routes.
- Browser check: both pages rendered with the expected content and no uncaught errors; the theme buttons were clicked and `data-theme` plus local storage were checked after each change.
- Responsive check: no horizontal overflow at 390, 768, 1024 or 1440 px.
- Process check: the built app was started under PM2 and stayed online while the endpoints were checked.

The earlier checkout had a note here saying `npm install` was blocked by DNS and that nothing had been run. That's no longer true — the checks above were run in this environment, so the old note has been removed rather than left to mislead anyone.
