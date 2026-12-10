// Saves drawings on the device (IndexedDB), so they are still there after switching
// between the town and the ocean, reloading, or closing the app.
import type { Kind } from './capture';

export type Scene = 'ocean' | 'city';
export interface SavedItem {
  id?: number;
  scene: Scene;
  kind: Kind;
  png: Blob;
  x: number;
  z: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;
function db() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('aquadraw', 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('items', { keyPath: 'id', autoIncrement: true });
      req.result.createObjectStore('meta');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function run<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const req = fn(d.transaction(store, mode).objectStore(store));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

const toBlob = (canvas: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not save the drawing'))), 'image/png'));

export async function saveItem(scene: Scene, kind: Kind, canvas: HTMLCanvasElement, x = 0, z = 0) {
  const item: SavedItem = { scene, kind, png: await toBlob(canvas), x, z };
  return (await run('items', 'readwrite', (s) => s.add(item))) as number;
}

export async function moveItem(id: number, x: number, z: number) {
  const item = await run<SavedItem | undefined>('items', 'readonly', (s) => s.get(id));
  if (item) await run('items', 'readwrite', (s) => s.put({ ...item, x, z }));
}

export const deleteItem = (id: number) => run('items', 'readwrite', (s) => s.delete(id));

export async function listItems(scene: Scene) {
  const all = await run<SavedItem[]>('items', 'readonly', (s) => s.getAll());
  return all.filter((i) => i.scene === scene);
}

export const getMeta = <T>(key: string) => run<T | undefined>('meta', 'readonly', (s) => s.get(key));
export const setMeta = (key: string, value: unknown) => run('meta', 'readwrite', (s) => s.put(value, key));

/** Turn a saved picture back into a canvas. */
export async function loadCanvas(png: Blob) {
  const url = URL.createObjectURL(png);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    c.getContext('2d')!.drawImage(img, 0, 0);
    return c;
  } finally {
    URL.revokeObjectURL(url);
  }
}
