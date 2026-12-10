import './style.css';
import { captureFish, type Kind } from './capture';
import { deleteItem, getMeta, listItems, loadCanvas, moveItem, saveItem, setMeta, type Scene, type SavedItem } from './store';

// Show any error on screen: phones have no console, so this is how problems get reported.
const toast = document.getElementById('toast')!;
let toastTimer = 0;
function showToast(text: string, ms = 8000) {
  toast.textContent = text;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (toast.hidden = true), ms);
}
toast.addEventListener('click', () => (toast.hidden = true));
window.addEventListener('error', (e) => showToast(`Error: ${e.message}`));
window.addEventListener('unhandledrejection', (e) => showToast(`Error: ${e.reason?.message ?? e.reason}`));

// If the page was reloaded while the camera was open, the phone ran low on memory.
if (sessionStorage.getItem('aquadraw-picking')) {
  sessionStorage.removeItem('aquadraw-picking');
  showToast('The phone reloaded the page while the camera was open. Take the photo with the camera app first, then use 🖼 to pick it.', 15000);
}

const app = document.getElementById('app')!;
const hint = document.getElementById('hint')!;
const buttons = document.getElementById('buttons')!;
const home = document.getElementById('home')!;

/** What each mode needs from the shared UI. */
interface Mode {
  kinds: Kind[];
  emptyHint: string;
  count(): number;
  add(canvas: HTMLCanvasElement, kind: Kind): void;
}

let mode: Mode | null = null;
let hintTimer = 0;

function setHint(text: string, ms = 0) {
  clearTimeout(hintTimer);
  hint.textContent = text;
  hint.hidden = !text;
  if (ms) hintTimer = window.setTimeout(refreshHint, ms);
}
function refreshHint() {
  if (mode) setHint(mode.count() === 0 ? mode.emptyHint : '');
}

// ----- Saving -----
// Drawings are saved on the device, so they come back after switching scenes or reloading.
// If saving fails (private browsing, full storage), the app keeps working without it.
const pending = new Set<Promise<unknown>>();
function track<T>(p: Promise<T>): Promise<T | null> {
  const q = p.catch((err) => {
    console.warn('Saving failed', err);
    return null;
  });
  pending.add(q);
  q.finally(() => pending.delete(q));
  return q;
}
function forget(saved: Promise<number | null> | null) {
  saved?.then((id) => {
    if (id != null) track(deleteItem(id));
  });
}
async function savedItems(scene: Scene): Promise<SavedItem[]> {
  return (await track(listItems(scene))) ?? [];
}
/** Go to the other scene once everything is saved. */
async function goTo(hash: string) {
  await Promise.allSettled([...pending]);
  location.hash = hash;
  location.reload();
}

async function startOcean(): Promise<Mode> {
  const { Aquarium } = await import('./aquarium');
  const aq = new Aquarium();
  if (import.meta.env.DEV || location.search.includes('debug')) (window as unknown as { aq: unknown }).aq = aq;
  await aq.init(app);
  aq.onCountChange = refreshHint;
  aq.onRemoved = (f) => forget(f.saved);
  for (const item of await savedItems('ocean')) {
    const f = aq.addFish(await loadCanvas(item.png));
    f.saved = Promise.resolve(item.id!);
  }
  return {
    kinds: ['fish'],
    emptyHint: 'Draw a fish on paper, then tap 📷 to take a photo!',
    count: () => aq.count,
    add: (canvas) => {
      const f = aq.addFish(canvas);
      f.saved = track(saveItem('ocean', 'fish', canvas));
      if (aq.count === 1) setHint('Tap the water line to feed your fish. Drag a fish out of the water to let it go.', 6000);
      else refreshHint();
    },
  };
}

async function startCity(): Promise<Mode> {
  const { City } = await import('./city');
  const city = new City();
  const map = await track(getMeta<{ C: number; R: number; road: string[] }>('cityMap'));
  if (map) city.useMap(map.C, map.R, map.road);
  if (import.meta.env.DEV || location.search.includes('debug')) (window as unknown as { city: unknown }).city = city;
  await city.init(app);
  if (!map) track(setMeta('cityMap', { C: city.C, R: city.R, road: [...city.road] }));
  for (const item of await savedItems('city')) {
    const e = city.restore(await loadCanvas(item.png), item.kind, item.x, item.z);
    if (e) e.saved = Promise.resolve(item.id!);
    else track(deleteItem(item.id!));
  }
  city.onPlaced = (e, canvas) => {
    e.saved = track(saveItem('city', e.kind, canvas, e.pos.x, e.pos.z));
  };
  city.onMoved = (e) => {
    e.saved?.then((id) => {
      if (id != null) track(moveItem(id, e.pos.x, e.pos.z));
    });
  };
  city.onRemoved = (e) => forget(e.saved);
  city.onCountChange = () => {
    refreshHint();
    if (city.count === 1) setHint('Drag things to move them, or to 🗑 to remove them. Tap the grass to call people over.', 6000);
  };
  city.onHint = (text) => (text ? setHint(text) : refreshHint());
  city.onWater = () => goTo('ocean');
  return {
    kinds: ['person', 'house', 'car'],
    emptyHint: 'Draw people, houses and cars on paper, then tap 📷! Tap the pond to visit the ocean 🐠',
    count: () => city.count,
    add: (canvas, kind) => city.startPlacing(canvas, kind),
  };
}

async function start(which: string) {
  home.hidden = which !== 'ocean';
  buttons.hidden = false;
  mode = which === 'ocean' ? await startOcean() : await startCity();
  refreshHint();
}

// The town is the home screen. Tapping its pond goes to the ocean (#ocean, so a reload
// stays there), and 🏠 in the ocean comes back to the town.
home.addEventListener('click', () => goTo(''));
start(location.hash.slice(1));

// The buttons are <label>s for real <input type=file> elements in the page: this is the
// most reliable way to open the camera / gallery on iOS Safari and Android Chrome.
for (const input of document.querySelectorAll<HTMLInputElement>('input[type=file]')) {
  input.addEventListener('click', () => sessionStorage.setItem('aquadraw-picking', '1'));
  input.addEventListener('cancel', () => sessionStorage.removeItem('aquadraw-picking'));
  input.addEventListener('change', async () => {
    sessionStorage.removeItem('aquadraw-picking');
    const file = input.files?.[0];
    input.value = ''; // allow picking the same file again
    if (!file || !mode) return;
    buttons.hidden = true;
    try {
      const got = await captureFish(file, { kinds: mode.kinds });
      if (got) mode.add(got.canvas, got.kind);
    } catch (err) {
      console.error(err);
      showToast(`Could not read this photo: ${(err as Error)?.message ?? err}`);
    } finally {
      buttons.hidden = false;
    }
  });
}
