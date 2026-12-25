// Salvataggio automatico di «Crea newsletter» in questo browser (IndexedDB: tiene anche le foto
// di partenza e le slide, che per localStorage sarebbero troppo grandi). Chiudendo la pagina
// il lavoro resta; su un altro computer no.

const DB = "psc-crea-newsletter";
const STORE = "lavori";

function apri(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("IndexedDB non disponibile"));
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function conStore<T>(modo: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await apri();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, modo);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result as T);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function leggi<T>(chiave: string): Promise<T | null> {
  try {
    return ((await conStore<T | undefined>("readonly", (s) => s.get(chiave))) ?? null) as T | null;
  } catch {
    return null;
  }
}

export async function salva(chiave: string, valore: unknown): Promise<boolean> {
  try {
    await conStore("readwrite", (s) => s.put(valore, chiave));
    return true;
  } catch {
    return false;
  }
}

export async function cancella(chiave: string): Promise<void> {
  try {
    await conStore("readwrite", (s) => s.delete(chiave));
  } catch {
    /* niente da cancellare */
  }
}
