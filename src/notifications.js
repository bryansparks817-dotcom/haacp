import { collectOverdueNotifications, PERIODIC_SYNC_TAG } from "./dueStatus";
import { storageGet, storageSet } from "./storage";

const ENABLED_FLAG_KEY = "haccp-notifications-enabled";

export function notificationsSupported() {
  // iOS Safari only exposes Notification once the app is installed to the
  // Home Screen (16.4+), so this is false in a plain iOS browser tab.
  return typeof Notification !== "undefined";
}

export function periodicSyncSupported() {
  return "serviceWorker" in navigator && "PeriodicSyncManager" in window;
}

function swReady(timeoutMs = 5000) {
  if (!("serviceWorker" in navigator)) return Promise.resolve(null);
  // navigator.serviceWorker.ready never settles when no SW is registered
  // (e.g. vite dev server), so cap the wait.
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise((resolve) => setTimeout(() => resolve(null), timeoutMs)),
  ]);
}

export async function requestNotificationPermission() {
  if (!notificationsSupported()) return "unsupported";
  return Notification.requestPermission();
}

/* Returns "registered", "denied", "unsupported", or "failed". */
export async function registerPeriodicSync() {
  if (!periodicSyncSupported()) return "unsupported";
  const reg = await swReady();
  if (!reg || !("periodicSync" in reg)) return "unsupported";
  try {
    // Chrome enforces its own real-world minimum (often several hours,
    // scaled by site engagement) regardless of the interval requested here.
    await reg.periodicSync.register(PERIODIC_SYNC_TAG, { minInterval: 60 * 60 * 1000 });
    return "registered";
  } catch (e) {
    return e && e.name === "NotAllowedError" ? "denied" : "failed";
  }
}

export async function markNotificationsEnabled() {
  await storageSet(ENABLED_FLAG_KEY, true);
}

/* Called on app startup: if the user enabled notifications previously,
   quietly re-assert the periodic sync registration. */
export async function ensurePeriodicSync() {
  try {
    const enabled = await storageGet(ENABLED_FLAG_KEY);
    if (!enabled || !notificationsSupported() || Notification.permission !== "granted") return;
    await registerPeriodicSync();
  } catch {
    /* best effort */
  }
}

let lastForegroundNotify = 0;
const FOREGROUND_THROTTLE_MS = 5 * 60 * 1000;

/* Foreground baseline that works on every platform: notify for anything
   overdue whenever the app opens or regains visibility. */
export async function notifyOverdue(state) {
  if (!notificationsSupported() || Notification.permission !== "granted") return;
  if (Date.now() - lastForegroundNotify < FOREGROUND_THROTTLE_MS) return;

  const items = collectOverdueNotifications(state);
  if (items.length === 0) return;
  lastForegroundNotify = Date.now();

  const reg = await swReady();
  for (const item of items) {
    const options = { body: item.body, tag: item.tag, icon: "/pwa-192.png", badge: "/pwa-192.png" };
    try {
      if (reg) {
        await reg.showNotification(item.title, options);
      } else {
        // Page-context constructor throws on Android Chrome; only reachable
        // when no service worker is available (dev server).
        new Notification(item.title, options);
      }
    } catch {
      /* notification blocked at OS level — nothing useful to do */
    }
  }
}
