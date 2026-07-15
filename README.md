# Curing Room Records

A single-device PWA for keeping charcuterie HACCP critical-control-point logs
(receiving, fermentation, curing, drying, pre-shipment review) with due /
overdue reminders. No backend, no accounts — all data lives in the phone's
IndexedDB and never leaves the device.

## Stack

- Vite + React
- `idb` for IndexedDB storage (shared between the app and the service worker —
  service workers can't read localStorage, which is why localStorage isn't used)
- `vite-plugin-pwa` (injectManifest) with a custom service worker
  (`src/sw.js`): offline app shell, Google Fonts caching, and a
  `periodicsync` handler that re-checks the logs in the background and posts
  notifications for anything overdue

## Development

```sh
npm install
npm run dev      # dev server (service worker features are production-only)
npm run build    # production build to dist/
npm run preview  # serve the production build locally
```

App icons are checked in; regenerate them with `node scripts/gen-icons.mjs`.

## Reminders: what to expect per platform

- **Every platform (baseline):** whenever the app is opened or switched back
  to, it re-checks all batches and facility logs and shows notifications for
  anything overdue.
- **Android / Chrome (installed to home screen):** the Periodic Background
  Sync API lets the service worker run the same check while the app is
  closed. Chrome decides the real frequency — the app requests hourly, but
  Chrome typically grants every few hours depending on how much the site is
  used. Treat it as a backstop, not a precision timer.
- **iOS Safari:** Periodic Background Sync is not supported, and the
  Notification API is only available after installing to the Home Screen
  (iOS 16.4+). The Settings tab says this in-app; for tight intervals like
  the 4-hour fermentation checks, a phone alarm is the dependable option.

## Deploying (free, no database)

Service workers and notifications require HTTPS, so the app needs to be
hosted somewhere — a free static host is enough. You'll need a free GitHub
account plus a free Vercel **or** Netlify account (these are for hosting the
app only; the app itself still has no user accounts).

**Vercel:** vercel.com → Add New Project → import this GitHub repo. Vercel
auto-detects Vite (build `npm run build`, output `dist`). Every push to the
default branch redeploys.

**Netlify:** app.netlify.com → Add new site → Import an existing project →
pick this repo. `netlify.toml` in this repo already sets the build command
and publish directory.

After the first deploy, open the site on your phone and use
**Add to Home Screen**, then enable notifications from the Settings tab.
