/**
 * Files waiting to be sent (a photo or voice note typed while offline) are kept in IndexedDB so they survive a reload.
 * Where IndexedDB is missing (tests, some private modes) they are kept in memory only.
 */
const DB = 'tm-outbox';
const STORE = 'blobs';
const memory = new Map<string, File>();

function open(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  const db = await open();
  if (!db) return undefined;
  return new Promise((resolve) => {
    try {
      const req = fn(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

export const localBlobs = {
  put: async (key: string, file: File) => {
    memory.set(key, file);
    await run('readwrite', (s) => s.put(file, key));
  },
  get: async (key: string): Promise<File | undefined> => memory.get(key) ?? ((await run<File>('readonly', (s) => s.get(key))) as File | undefined),
  remove: async (key: string) => {
    memory.delete(key);
    await run('readwrite', (s) => s.delete(key));
  }
};
