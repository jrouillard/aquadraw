import './style.css';
import { Aquarium } from './aquarium';
import { captureFish } from './capture';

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

const aq = new Aquarium();
if (import.meta.env.DEV || location.search.includes('debug')) (window as unknown as { aq: Aquarium }).aq = aq;
await aq.init(document.getElementById('app')!);

const hint = document.getElementById('hint')!;
const buttons = document.getElementById('buttons')!;

function refreshHint() {
  hint.textContent = aq.count === 0 ? 'Draw a fish on paper, then tap 📷 to take a photo!' : '';
  hint.hidden = aq.count > 0;
}
refreshHint();
aq.onCountChange = refreshHint;

// The buttons are <label>s for real <input type=file> elements in the page: this is the
// most reliable way to open the camera / gallery on iOS Safari and Android Chrome.
for (const input of document.querySelectorAll<HTMLInputElement>('input[type=file]')) {
  input.addEventListener('click', () => sessionStorage.setItem('aquadraw-picking', '1'));
  input.addEventListener('cancel', () => sessionStorage.removeItem('aquadraw-picking'));
  input.addEventListener('change', async () => {
    sessionStorage.removeItem('aquadraw-picking');
    const file = input.files?.[0];
    input.value = ''; // allow picking the same file again
    if (!file) return;
    buttons.hidden = true;
    let feedHint = false;
    try {
      const fish = await captureFish(file);
      if (fish) {
        aq.addFish(fish.canvas);
        if (aq.count === 1) {
          hint.textContent = 'Tap the water line to feed your fish. Drag a fish out of the water to let it go.';
          hint.hidden = false;
          setTimeout(refreshHint, 6000);
          feedHint = true;
        }
      }
    } catch (err) {
      console.error(err);
      showToast(`Could not read this photo: ${(err as Error)?.message ?? err}`);
    } finally {
      buttons.hidden = false;
      if (!feedHint) refreshHint();
    }
  });
}
