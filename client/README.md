# The frontend

This folder holds the two pages a visitor actually sees.

- `src/pages/UploadPage.tsx` — the bento dashboard: upload form, consent, removal codes and the "on the screen" tile.
- `src/pages/DisplayPage.tsx` — the full-screen slideshow that listens to the live event stream.
- `src/components/` — theme provider and toggle, the reusable bento card, and small shadcn-style controls built on Radix.
- `src/lib/api.ts` — the typed calls to the backend, including upload progress.
- `src/lib/utils.ts` — the `cn()` helper those controls use to merge classes.
- `src/types.ts` — response shapes shared between the two pages.
- `src/styles.css` — Tailwind theme, glass and clay utilities, and global styles.
- `index.html` and `tsconfig.json` — Vite entry point and client-only TypeScript settings.

The theme control stores light, dark or "match my device" in local storage and applies it with a `data-theme` attribute. The display page stays dark on purpose, since it is meant for a TV.

In development the page is served by Vite on `http://localhost:5173`, and Vite forwards `/api` and `/media` to the Express server on port 3000. For production, `npm run build` from the repository root writes the built site into `client/dist`, and Express serves it from there together with the API.

Start everything with `npm run dev` from the root. Then open `/` to upload and `/display` on the screen you want the slideshow on.
