// Shared non-extractable ECDSA P-256 DPoP key pair persisted in IndexedDB (P1e).
// Both /crypto and /admin use the same browser key (jkt) so one 8-hour passkey SOC session covers
// both consoles across page reloads, and sign-out wipes the key from IndexedDB immediately.

const DB_NAME = "gnouht-crypto-dpop";
const STORE_NAME = "keys";
const RECORD_KEY = "dpop-p256";

let memo: Promise<CryptoKeyPair> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise(resolve => {
    try {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function readStored(db: IDBDatabase): Promise<CryptoKeyPair | null> {
  return new Promise(resolve => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(RECORD_KEY);
      req.onsuccess = () => {
        const value = req.result as CryptoKeyPair | undefined;
        resolve(value?.privateKey && value?.publicKey ? value : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function writeStored(db: IDBDatabase, pair: CryptoKeyPair): Promise<void> {
  return new Promise(resolve => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(pair, RECORD_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function deleteStored(db: IDBDatabase): Promise<void> {
  return new Promise(resolve => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(RECORD_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export function loadOrCreateDpopKeyPair(): Promise<CryptoKeyPair> {
  if (memo) return memo;
  memo = (async () => {
    const db = await openDb();
    if (db) {
      const existing = await readStored(db);
      if (existing) {
        db.close();
        return existing;
      }
    }
    const generated = await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["sign", "verify"],
    ) as CryptoKeyPair;
    if (db) {
      await writeStored(db, generated);
      db.close();
    }
    return generated;
  })();
  return memo;
}

export async function clearDpopKeyPair(): Promise<void> {
  memo = null;
  const db = await openDb();
  if (!db) return;
  await deleteStored(db);
  db.close();
}
