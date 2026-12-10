import './style.css';
import { captureFish, type Kind } from './capture';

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
const menu = document.getElementById('menu')!;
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

async function startOcean(): Promise<Mode> {
  const { Aquarium } = await import('./aquarium');
  const aq = new Aquarium();
  if (import.meta.env.DEV || location.search.includes('debug')) (window as unknown as { aq: unknown }).aq = aq;
  await aq.init(app);
  aq.onCountChange = refreshHint;
  return {
    kinds: ['fish'],
    emptyHint: 'Draw a fish on paper, then tap 📷 to take a photo!',
    count: () => aq.count,
    add: (canvas) => {
      aq.addFish(canvas);
      if (aq.count === 1) setHint('Tap the water line to feed your fish. Drag a fish out of the water to let it go.', 6000);
      else refreshHint();
    },
  };
}

async function startCity(): Promise<Mode> {
  const { City } = await import('./city');
  const city = new City();
  if (import.meta.env.DEV || location.search.includes('debug')) (window as unknown as { city: unknown }).city = city;
  await city.init(app);
  city.onCountChange = () => {
    refreshHint();
    if (city.count === 1) setHint('Drag things to move them, or to 🗑 to remove them. Tap the grass to call people over.', 6000);
  };
  city.onHint = (text) => (text ? setHint(text) : refreshHint());
  return {
    kinds: ['person', 'house', 'car'],
    emptyHint: 'Draw people, houses and cars on paper, then tap 📷!',
    count: () => city.count,
    add: (canvas, kind) => city.startPlacing(canvas, kind),
  };
}

async function start(which: string) {
  menu.hidden = true;
  home.hidden = false;
  buttons.hidden = false;
  mode = which === 'city' ? await startCity() : await startOcean();
  refreshHint();
}

// Start menu. The choice is kept in the URL (#ocean / #city) so a reload stays in the mode.
menu.addEventListener('click', (e) => {
  const which = (e.target as HTMLElement).closest<HTMLElement>('[data-mode]')?.dataset.mode;
  if (!which) return;
  location.hash = which;
  start(which);
});
home.addEventListener('click', () => {
  location.hash = '';
  location.reload();
});
const initial = location.hash.slice(1);
if (initial === 'ocean' || initial === 'city') start(initial);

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
