// Capture screen: take a photo, frame the fish with a box, preview the cut-out.
import { defaultCrop, extractFish, type Rect, type Img } from './extract';

const WORK_SIZE = 640; // working resolution for extraction (longest side)

export type Kind = 'fish' | 'person' | 'house' | 'car';

export interface CapturedFish {
  /** Drawing cut out of the photo, normalised so it faces RIGHT. */
  canvas: HTMLCanvasElement;
  kind: Kind;
}

export interface CaptureOptions {
  /** Kinds the child can choose from. One kind = no selector shown. */
  kinds: Kind[];
}

const KIND_LABEL: Record<Kind, string> = { fish: '🐟 Fish', person: '🧍 Person', house: '🏠 House', car: '🚗 Car' };
let lastKind: Kind | null = null;

/** Decode a photo, preferring createImageBitmap and falling back to <img> (older iOS). */
async function decodePhoto(file: File): Promise<{ src: CanvasImageSource; w: number; h: number; done: () => void }> {
  if ('createImageBitmap' in window) {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { src: bmp, w: bmp.width, h: bmp.height, done: () => bmp.close() };
    } catch (err) {
      console.warn('createImageBitmap failed, using <img>', err);
    }
  }
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
  } catch {
    URL.revokeObjectURL(url);
    throw new Error(`Cannot decode this image (${file.type || 'unknown type'}, ${Math.round(file.size / 1024)} KB)`);
  }
  return { src: img, w: img.naturalWidth, h: img.naturalHeight, done: () => URL.revokeObjectURL(url) };
}

/** Load a photo file into a canvas scaled to WORK_SIZE, honouring EXIF rotation. */
async function loadPhoto(file: File): Promise<HTMLCanvasElement> {
  const ph = await decodePhoto(file);
  const s = Math.min(1, WORK_SIZE / Math.max(ph.w, ph.h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(ph.w * s));
  c.height = Math.max(1, Math.round(ph.h * s));
  c.getContext('2d')!.drawImage(ph.src, 0, 0, c.width, c.height);
  ph.done();
  return c;
}

function imgToCanvas(img: Img, flip: boolean): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  const ctx = c.getContext('2d')!;
  ctx.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  if (!flip) return c;
  const f = document.createElement('canvas');
  f.width = c.width;
  f.height = c.height;
  const fctx = f.getContext('2d')!;
  fctx.translate(f.width, 0);
  fctx.scale(-1, 1);
  fctx.drawImage(c, 0, 0);
  return f;
}

/** Full-screen editor. Resolves with the fish, or null if the user goes back. */
export async function captureFish(file: File, opts: CaptureOptions = { kinds: ['fish'] }): Promise<CapturedFish | null> {
  const photo = await loadPhoto(file);
  const pdata = photo.getContext('2d')!.getImageData(0, 0, photo.width, photo.height);
  const img: Img = { data: pdata.data, width: photo.width, height: photo.height };

  const single = opts.kinds.length === 1;
  let kind: Kind = single ? opts.kinds[0] : (lastKind && opts.kinds.includes(lastKind) ? lastKind : opts.kinds[0]);
  const root = document.createElement('div');
  root.className = 'capture';
  root.innerHTML = `
    <div class="capture-hint">${single ? 'Drag the box around the fish' : 'Drag the box around your drawing'}</div>
    <div class="capture-photo"><canvas></canvas></div>
    <div class="capture-preview"><canvas></canvas><div class="capture-msg"></div></div>
    ${single ? '' : `<div class="capture-kinds">${opts.kinds.map((k) => `<button class="btn kind" data-kind="${k}">${KIND_LABEL[k]}</button>`).join('')}</div>`}
    <div class="capture-bar">
      <button class="btn btn-ghost" data-act="back">✕</button>
      <button class="btn btn-ghost" data-act="flip" title="Which way does it look?">⇄</button>
      <button class="btn btn-go" data-act="ok">${single ? 'Swim! 🐟' : 'Place it! 📍'}</button>
    </div>`;
  document.body.appendChild(root);

  const view = root.querySelector<HTMLCanvasElement>('.capture-photo canvas')!;
  const prev = root.querySelector<HTMLCanvasElement>('.capture-preview canvas')!;
  const msg = root.querySelector<HTMLDivElement>('.capture-msg')!;
  const okBtn = root.querySelector<HTMLButtonElement>('[data-act=ok]')!;

  let crop: Rect = defaultCrop(img.width, img.height);
  let facesLeft = false;
  let result: Img | null = null;
  let touchesEdge = false;
  let viewScale = 1;

  function layoutView() {
    const box = view.parentElement!.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    viewScale = Math.min(box.width / img.width, box.height / img.height);
    view.style.width = `${img.width * viewScale}px`;
    view.style.height = `${img.height * viewScale}px`;
    view.width = Math.round(img.width * viewScale * dpr);
    view.height = Math.round(img.height * viewScale * dpr);
    drawView();
  }

  function drawView() {
    const ctx = view.getContext('2d')!;
    const k = view.width / img.width;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(photo, 0, 0, view.width, view.height);
    ctx.fillStyle = 'rgba(0,20,40,0.6)';
    ctx.beginPath();
    ctx.rect(0, 0, view.width, view.height);
    ctx.rect(crop.x * k, crop.y * k, crop.w * k, crop.h * k);
    ctx.fill('evenodd');
    ctx.strokeStyle = '#ffd34d';
    ctx.lineWidth = 3 * (view.width / view.clientWidth || 1);
    ctx.strokeRect(crop.x * k, crop.y * k, crop.w * k, crop.h * k);
    const r = 9 * (view.width / view.clientWidth || 1);
    ctx.fillStyle = '#ffd34d';
    for (const [cx, cy] of corners()) {
      ctx.beginPath();
      ctx.arc(cx * k, cy * k, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function corners(): [number, number][] {
    return [
      [crop.x, crop.y], [crop.x + crop.w, crop.y],
      [crop.x, crop.y + crop.h], [crop.x + crop.w, crop.y + crop.h],
    ];
  }

  function runExtract() {
    const r = extractFish(img, { crop, thin: kind === 'person' });
    result = r ? r.fish : null;
    touchesEdge = !!r && (
      r.bounds.x <= crop.x + 4 || r.bounds.y <= crop.y + 4 ||
      r.bounds.x + r.bounds.w >= crop.x + crop.w - 4 || r.bounds.y + r.bounds.h >= crop.y + crop.h - 4);
    drawPreview();
  }

  function drawPreview() {
    const box = prev.parentElement!.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    prev.width = Math.round(box.width * dpr);
    prev.height = Math.round(box.height * dpr);
    const ctx = prev.getContext('2d')!;
    ctx.clearRect(0, 0, prev.width, prev.height);
    okBtn.disabled = !result;
    if (!result) {
      msg.textContent = 'No fish found. Try moving the box closer to the drawing.';
      return;
    }
    msg.textContent = touchesEdge
      ? 'Part of the drawing may be cut off: make the box bigger'
      : kind === 'house' ? '' : 'Tap ⇄ if it looks the wrong way';
    const c = imgToCanvas(result, facesLeft);
    const s = Math.min((prev.width * 0.85) / c.width, (prev.height * 0.85) / c.height);
    const w = c.width * s, h = c.height * s;
    ctx.drawImage(c, (prev.width - w) / 2, (prev.height - h) / 2, w, h);
    // Arrow showing which way the fish will swim (houses don't move).
    if (kind === 'house') return;
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.font = `${Math.round(22 * dpr)}px system-ui`;
    ctx.textAlign = 'right';
    ctx.fillText('→', prev.width - 10 * dpr, prev.height / 2);
  }

  // Pointer interaction: drag corners, drag the box, or draw a new box.
  type Mode = { kind: 'corner'; i: number } | { kind: 'move'; dx: number; dy: number } | { kind: 'new'; x: number; y: number };
  let mode: Mode | null = null;
  const toImg = (e: PointerEvent) => {
    const r = view.getBoundingClientRect();
    return [(e.clientX - r.left) / viewScale, (e.clientY - r.top) / viewScale] as const;
  };
  const clampX = (v: number) => Math.max(0, Math.min(img.width, v));
  const clampY = (v: number) => Math.max(0, Math.min(img.height, v));

  view.addEventListener('pointerdown', (e) => {
    view.setPointerCapture(e.pointerId);
    const [x, y] = toImg(e);
    const grab = 28 / viewScale;
    const ci = corners().findIndex(([cx, cy]) => Math.hypot(cx - x, cy - y) < grab);
    if (ci >= 0) mode = { kind: 'corner', i: ci };
    else if (x > crop.x && x < crop.x + crop.w && y > crop.y && y < crop.y + crop.h) mode = { kind: 'move', dx: x - crop.x, dy: y - crop.y };
    else mode = { kind: 'new', x, y };
  });
  view.addEventListener('pointermove', (e) => {
    if (!mode) return;
    const [x0, y0] = toImg(e);
    const x = clampX(x0), y = clampY(y0);
    const min = 20;
    if (mode.kind === 'corner') {
      let x1 = crop.x, y1 = crop.y, x2 = crop.x + crop.w, y2 = crop.y + crop.h;
      if (mode.i === 0 || mode.i === 2) x1 = Math.min(x, x2 - min); else x2 = Math.max(x, x1 + min);
      if (mode.i === 0 || mode.i === 1) y1 = Math.min(y, y2 - min); else y2 = Math.max(y, y1 + min);
      crop = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
    } else if (mode.kind === 'move') {
      crop = {
        ...crop,
        x: Math.max(0, Math.min(img.width - crop.w, x0 - mode.dx)),
        y: Math.max(0, Math.min(img.height - crop.h, y0 - mode.dy)),
      };
    } else {
      crop = {
        x: Math.min(mode.x, x), y: Math.min(mode.y, y),
        w: Math.max(min, Math.abs(x - mode.x)), h: Math.max(min, Math.abs(y - mode.y)),
      };
    }
    drawView();
  });
  const end = () => {
    if (!mode) return;
    mode = null;
    runExtract();
  };
  view.addEventListener('pointerup', end);
  view.addEventListener('pointercancel', end);

  const onResize = () => { layoutView(); drawPreview(); };
  window.addEventListener('resize', onResize);
  layoutView();
  runExtract();

  return new Promise((resolve) => {
    const showKind = () => root.querySelectorAll<HTMLButtonElement>('.kind').forEach((b) => b.classList.toggle('on', b.dataset.kind === kind));
    showKind();
    root.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('button');
      if (btn?.dataset.kind) { kind = btn.dataset.kind as Kind; lastKind = kind; showKind(); runExtract(); return; }
      const act = btn?.dataset.act;
      if (act === 'flip') { facesLeft = !facesLeft; drawPreview(); return; }
      if (act !== 'back' && act !== 'ok') return;
      window.removeEventListener('resize', onResize);
      root.remove();
      resolve(act === 'ok' && result ? { canvas: imgToCanvas(result, facesLeft), kind } : null);
    });
  });
}
