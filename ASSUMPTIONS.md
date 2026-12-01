# Assumptions and decisions

The brief deliberately left a lot open, so we had to pick a behaviour for each gap. This is the list of those picks and why we made them. If you're changing something, it's worth checking here first — a lot of choices that look arbitrary are responses to a specific problem.

## Working out who someone is

1. **A visitor is a normalised name plus a four-digit PIN.** We normalise with NFKC, trim, collapse repeated spaces and lower-case using `en-US`. The original spelling is kept separately for display, so `Alex Smith` and ` alex   smith ` match but still show up nicely.
2. **The PIN is a check-in code, not a password.** Each visitor gets a random salt and we store a `scrypt` hash. Plaintext PINs never reach SQLite or the logs. Two different people can use the same name as long as they pick different PINs; we check each matching candidate in turn.
3. **There is no account recovery.** No email, phone, reset link or support flow. If someone forgets their PIN, the next upload creates a new visitor. For an event check-in this is acceptable; for anything sensitive it wouldn't be.
4. **Name is 1–80 characters, PIN is exactly four ASCII digits.** This is meant to be quick to say out loud at a venue, not high-assurance authentication.

## Consent and taking photos back

5. **Consent is required on every batch.** The multipart field has to be the literal string `true`. Anything else gets a 400. We check it after Multer has parsed the request, because multipart fields can arrive after the files and `req.body` isn't reliable before then.
6. **Consent is recorded per photo.** `consented_at` holds a UTC timestamp on every accepted photo, so we can point to the moment permission was given.
7. **Every photo has its own 256-bit removal code.** The code comes back once in the upload response; we only store its SHA-256 hash. Sending it in `x-revocation-token` deletes that one photo. The upload form shows the codes with a copy button and tells visitors plainly to keep them.
8. **Deletion takes effect straight away.** The database row and optimised file go, the photo is stripped from pending batches, and a `photo:deleted` event goes out. A display that already fetched the image may still show it until it changes slide or handles the event.
9. **Removal codes are bearer secrets.** Whoever has one can delete the photo. We keep them out of URLs, analytics and logs, and the UI never asks someone to paste one into a public field.

## Uploads and images

10. **A batch is one to five photos, up to 10 MB each** by default. `MAX_FILE_SIZE_MB` changes the limit, and the upload form reads the effective value from `/api/slides` so its own validation stays in step with the server.
11. **Only JPEG, PNG and WebP are accepted.** We inspect the file signature with `file-type`. Trusting the filename or the MIME type the browser sent would let someone upload anything with a `.jpg` name.
12. **Originals are temporary.** Multer streams them to `UPLOAD_DIR/tmp` with generated names. Every raw file is unlinked in a `finally` block, including on failure. Only optimised WebP files remain.
13. **Photos fit inside 1920×1080 without being stretched or upscaled.** EXIF orientation is applied first, output is WebP at quality 82, and re-encoding strips the original metadata.
14. **Sharp is capped at two transforms at once.** Its cache is off and its own concurrency is set to two, which keeps memory predictable when several visitors upload together.
15. **Storage is local disk.** We assume the host mounts durable storage and watches disk usage. There's no object storage or CDN in this version.

## Playback and concurrent uploads

16. **An upload plays as one indivisible batch.** The new photos play first, in the order they were submitted, followed by that visitor's earlier photos in chronological order. Then the display goes back to the ambient collection.
17. **Concurrent batches are ordered by commit.** Image processing can overlap, but one process-wide FIFO mutex covers visitor matching, reading history, the SQLite transaction and the event broadcast. That stops two simultaneous uploads with the same name and PIN from creating two visitors, and stops a later batch's event from overtaking an earlier one.
18. **Returning visitors see their whole earlier library**, not just the last photo. The photos in the current upload are excluded from the historical part of that same batch.
19. **Ambient rotation is oldest-to-newest over the latest 200 photos.** We considered shuffling for variety but kept it deterministic: it makes it much easier to tell whether a batch actually played.
20. **A slide lasts 8 seconds by default.** The value comes from `SLIDE_DURATION_MS` and is sent to the display with `/api/slides`.
21. **The queue and SSE history are process-local.** SQLite survives a restart; pending batches and the 100-event replay buffer don't. The display refetches `/api/slides` on connect and on reconnect, which covers the restart case.
22. **The display acknowledges a batch when it finishes.** `POST /api/slides/:batchId/complete` removes it from the pending snapshot, so a refresh doesn't replay it. This endpoint assumes a trusted local network for now.
23. **One backend process is the concurrency boundary.** The mutex only coordinates requests inside one Node process. SQLite keeps the data intact across processes, but ordered queueing and identity locking across multiple instances would need a shared broker or a database-backed outbox.

## Frontend choices

24. **The API is same-origin in production and CORS is open in dev.** Express serves the built client from the same process as the API; Vite proxies `/api` and `/media` during development. The permissive CORS header is a development convenience and should become an origin allowlist if the API is exposed separately.
25. **The upload form lives at `/` and the display at `/display`.** That makes it easy to open the right thing on the right device. There's no kiosk-mode lock, PIN screen or admin area — a fullscreen button is enough for this setting.
26. **The display uses crossfade and a slow zoom, and preloads only the next image.** Photos are shown whole against a softly blurred backdrop of themselves rather than cropped: cutting heads out of someone's holiday photo felt worse than a bit of letterboxing. When the browser asks for reduced motion, the zoom and crossfade are dropped and only a short fade remains.
27. **SSE events and the snapshot are deduplicated by `batchId`.** A freshly connected display can receive a batch from `/api/slides` and from the event stream at nearly the same time. The client keeps one copy. Batches already completed are remembered for the session and ignored when the snapshot is refetched.
28. **A `slideshow:complete` event from another display doesn't cut short the current playback.** We let the current batch finish and only drop it from the pending queue. With one display the two behaviours are identical; this choice just avoids a jarring mid-batch change if a second screen is connected.
29. **We used external libraries for the frontend.** Vite, React, TypeScript, Tailwind CSS, Motion, lucide-react and a few Radix primitives styled in the shadcn manner. They handle routing, styling, transitions, tooltips and icons so the code we wrote stays focused on the upload and playback behaviour.

## Layout and interaction

30. **The upload page is a bento grid built from glass and clay panels.** Frosted cards carry the smaller information tiles; soft, raised "clay" cards hold the headline and the form. It's a dashboard rather than a single tall form because visitors scan it on a phone before they act. We checked it at 390, 768, 1024 and 1440 pixels and made sure nothing scrolls sideways.
31. **The theme control offers light, dark and "match my device", and remembers the choice.** It's stored in local storage and applied to the page with a `data-theme` attribute. The display page stays dark on purpose: it's a TV screen in a room, and a light background would fight the photos.
32. **Small reliability details are deliberate.** An in-flight upload is aborted if the visitor leaves the page; selected files are deduplicated; removal codes fall back to a text-selection copy when the Clipboard API isn't available on plain HTTP; the display pauses its timer in a hidden tab, resyncs when the tab becomes visible again, and skips images that fail to load. Durations below one second are floored to one second so a misconfigured server can't spin the slideshow.

## Deployment

33. **No deployment target is assumed.** There's no public URL or GitHub remote yet, so the README doesn't claim one. When hosting is chosen, the link goes there.
