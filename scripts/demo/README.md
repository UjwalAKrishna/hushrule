# Demo media

Regenerates `assets/demo.mp4`, `assets/demo.gif`, `assets/og-preview.png` and the copies in `website/`.

Needs `ffmpeg` on PATH and the Chromium that the end-to-end tests use. From the repository root:

```sh
npm ci && npx playwright install chromium
npm run build
node scripts/demo/record.mjs
node scripts/demo/og.mjs
```

`record.mjs` loads the built extension, works through the editor on the right and reloads a small local shop page on
the left. The shop, its API and the analytics host are one local server on port 18470. The pointer dot, the captions
and the window frames are added for the recording. Everything else is the extension as shipped.
