/**
 * saveDatabase (Phase 14) — IndexedDB archive for full save snapshots.
 *
 * localStorage stays the fast, synchronous boot source (SaveManager);
 * IndexedDB keeps larger/longer history: archived slot snapshots
 * (pruned to the newest few per slot) that could later back cloud
 * sync or replay metadata. Every entry point is a guarded no-op when
 * IndexedDB is unavailable (Node tests, very old browsers, file://
 * policies) — persistence must never break because the archive did.
 */

const DB_NAME = 'city-life';
const STORE = 'snapshots';
const MAX_PER_SLOT = 5;

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { resolve(null); return; }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
        store.createIndex('slot', 'slot', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/** Archive one full snapshot for a slot. Returns true on success. */
export async function saveSnapshot(slot, data) {
  try {
    const db = await openDb();
    if (!db) return false;
    const record = { slot, savedAt: Date.now(), data };
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    store.add(record);
    await txDone(tx);
    // Prune to the newest MAX_PER_SLOT snapshots for this slot.
    await pruneSlot(db, slot);
    db.close();
    return true;
  } catch {
    return false;
  }
}

async function pruneSlot(db, slot) {
  const tx = db.transaction(STORE, 'readwrite');
  const store = tx.objectStore(STORE);
  const index = store.index('slot');
  const keys = [];
  await new Promise((resolve, reject) => {
    const req = index.getAllKeys(IDBKeyRange.only(slot));
    req.onsuccess = () => { keys.push(...req.result); resolve(); };
    req.onerror = () => reject(req.error);
  });
  // keyPath autoIncrement: higher keys are newer.
  keys.sort((a, b) => a - b);
  const excess = keys.slice(0, Math.max(0, keys.length - MAX_PER_SLOT));
  for (const k of excess) store.delete(k);
  await txDone(tx);
}

/** List archived snapshots for a slot (newest last). */
export async function listSnapshots(slot) {
  try {
    const db = await openDb();
    if (!db) return [];
    const tx = db.transaction(STORE, 'readonly');
    const index = tx.objectStore(STORE).index('slot');
    const rows = await new Promise((resolve, reject) => {
      const req = index.getAll(IDBKeyRange.only(slot));
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return rows;
  } catch {
    return [];
  }
}
