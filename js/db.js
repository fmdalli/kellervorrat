// Lokale Datenhaltung: IndexedDB, mit LocalStorage als Rückfallebene
// (z. B. im privaten Modus mancher Browser). Alles bleibt auf dem Gerät.

const DB_NAME = 'kellervorrat';
const DB_VERSION = 1;
const LS_PREFIX = 'kellervorrat:';

let dbPromise = null;
let useLocalStorage = false;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('IndexedDB nicht verfügbar'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('items')) {
        const store = db.createObjectStore('items', { keyPath: 'id' });
        store.createIndex('barcode', 'barcode', { unique: false });
      }
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('Datenbank blockiert'));
  });
  return dbPromise;
}

function promisify(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx(storeName, mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(storeName, mode);
    const store = t.objectStore(storeName);
    let result;
    Promise.resolve(fn(store)).then((r) => { result = r; }, reject);
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

// --- LocalStorage-Fallback --------------------------------------------------

function lsRead(name) {
  try {
    return JSON.parse(localStorage.getItem(LS_PREFIX + name) || '{}');
  } catch {
    return {};
  }
}
function lsWrite(name, data) {
  localStorage.setItem(LS_PREFIX + name, JSON.stringify(data));
}

// --- Öffentliche API ----------------------------------------------------------

export async function init() {
  try {
    await openDb();
  } catch (err) {
    console.warn('Nutze LocalStorage statt IndexedDB:', err);
    useLocalStorage = true;
  }
  return useLocalStorage ? 'localStorage' : 'indexedDB';
}

export async function getAllItems() {
  if (useLocalStorage) return Object.values(lsRead('items'));
  return tx('items', 'readonly', (s) => promisify(s.getAll()));
}

export async function putItem(item) {
  if (useLocalStorage) {
    const all = lsRead('items');
    all[item.id] = item;
    lsWrite('items', all);
    return item;
  }
  await tx('items', 'readwrite', (s) => promisify(s.put(item)));
  return item;
}

export async function putItems(items) {
  if (useLocalStorage) {
    const all = lsRead('items');
    for (const it of items) all[it.id] = it;
    lsWrite('items', all);
    return;
  }
  await tx('items', 'readwrite', (s) => Promise.all(items.map((it) => promisify(s.put(it)))));
}

export async function deleteItem(id) {
  if (useLocalStorage) {
    const all = lsRead('items');
    delete all[id];
    lsWrite('items', all);
    return;
  }
  await tx('items', 'readwrite', (s) => promisify(s.delete(id)));
}

export async function clearItems() {
  if (useLocalStorage) {
    lsWrite('items', {});
    return;
  }
  await tx('items', 'readwrite', (s) => promisify(s.clear()));
}

export async function getMeta(key, fallback = null) {
  if (useLocalStorage) {
    const all = lsRead('meta');
    return key in all ? all[key] : fallback;
  }
  const row = await tx('meta', 'readonly', (s) => promisify(s.get(key)));
  return row ? row.value : fallback;
}

export async function setMeta(key, value) {
  if (useLocalStorage) {
    const all = lsRead('meta');
    all[key] = value;
    lsWrite('meta', all);
    return;
  }
  await tx('meta', 'readwrite', (s) => promisify(s.put({ key, value })));
}
