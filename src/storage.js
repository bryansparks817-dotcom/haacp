import { openDB } from "idb";

/* Single key-value store shared by the app and the service worker.
   IndexedDB (not localStorage) because the service worker's periodicsync
   handler has to read the same data, and workers can't touch localStorage. */

export const STORAGE_KEY = "haccp-app-state";

const DB_NAME = "haccp-db";
const STORE = "kv";

let dbPromise = null;

function getDB() {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, 1, {
      upgrade(db) {
        db.createObjectStore(STORE);
      },
    });
  }
  return dbPromise;
}

export async function storageGet(key) {
  const db = await getDB();
  return db.get(STORE, key);
}

export async function storageSet(key, value) {
  const db = await getDB();
  return db.put(STORE, value, key);
}
