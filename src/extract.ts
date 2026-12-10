// Fish extraction from a photo of a drawing.
// Pure functions on RGBA pixel buffers so it runs in the browser and in Node tests.
//
// Works for coloured drawings AND outline-only drawings: we detect "ink"
// (strokes darker than the local paper, or saturated colour), seal small gaps
// in the outline, then flood-fill the paper from the edges of the crop box.
// Everything the flood cannot reach is the fish (outline + enclosed interior).

export interface Img {
  data: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ExtractOptions {
  /** Crop box in pixels. Defaults to the whole image minus a small margin. */
  crop?: Rect;
  /** How much darker than the local paper a pixel must be to count as ink (0..1). */
  darkness?: number;
  /** Saturation (0..255) above which a pixel counts as colour ink. */
  saturation?: number;
  /** Radius (px) used to bridge small gaps in the outline. */
  gapRadius?: number;
  /** Keep thin strokes (stick figures): skip the clean-up that removes thin lines. */
  thin?: boolean;
}

export interface ExtractResult {
  /** RGBA image of the fish only, cropped tight, transparent background. */
  fish: Img;
  /** Where the fish was found in the source image. */
  bounds: Rect;
  /** Debug: final mask over the full image (0/255). */
  mask: Uint8Array;
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

/** Box blur of a single channel via an integral image. */
function boxMean(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const iw = w + 1;
  const integral = new Float64Array(iw * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += src[y * w + x];
      integral[(y + 1) * iw + x + 1] = integral[y * iw + x + 1] + row;
    }
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      const s = integral[y1 * iw + x1] - integral[y0 * iw + x1] - integral[y1 * iw + x0] + integral[y0 * iw + x0];
      out[y * w + x] = s / ((x1 - x0) * (y1 - y0));
    }
  }
  return out;
}

/** Binary max (dilate) or min (erode) filter with a square kernel, separable. */
function morph(src: Uint8Array, w: number, h: number, r: number, dilate: boolean): Uint8Array {
  if (r <= 0) return new Uint8Array(src);
  const tmp = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);
  const hit = dilate ? 1 : 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = 1 - hit;
      for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) {
        if (src[y * w + k] === hit) { v = hit; break; }
      }
      tmp[y * w + x] = v;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = 1 - hit;
      for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) {
        if (tmp[k * w + x] === hit) { v = hit; break; }
      }
      out[y * w + x] = v;
    }
  }
  return out;
}

/** Label 4-connected components of value 1. Returns labels and sizes (index = label). */
function components(mask: Uint8Array, w: number, h: number): { labels: Int32Array; sizes: number[] } {
  const labels = new Int32Array(w * h);
  const sizes = [0];
  const stack: number[] = [];
  let next = 1;
  for (let i = 0; i < w * h; i++) {
    if (mask[i] !== 1 || labels[i] !== 0) continue;
    let size = 0;
    labels[i] = next;
    stack.push(i);
    while (stack.length) {
      const p = stack.pop()!;
      size++;
      const x = p % w, y = (p - x) / w;
      if (x > 0 && mask[p - 1] === 1 && !labels[p - 1]) { labels[p - 1] = next; stack.push(p - 1); }
      if (x < w - 1 && mask[p + 1] === 1 && !labels[p + 1]) { labels[p + 1] = next; stack.push(p + 1); }
      if (y > 0 && mask[p - w] === 1 && !labels[p - w]) { labels[p - w] = next; stack.push(p - w); }
      if (y < h - 1 && mask[p + w] === 1 && !labels[p + w]) { labels[p + w] = next; stack.push(p + w); }
    }
    sizes.push(size);
    next++;
  }
  return { labels, sizes };
}

export function defaultCrop(w: number, h: number): Rect {
  const mx = Math.round(w * 0.02), my = Math.round(h * 0.02);
  return { x: mx, y: my, w: w - 2 * mx, h: h - 2 * my };
}

export function extractFish(img: Img, opts: ExtractOptions = {}): ExtractResult | null {
  const { width: w, height: h, data } = img;
  const n = w * h;
  const crop = opts.crop ?? defaultCrop(w, h);
  const cx0 = clamp(Math.round(crop.x), 0, w - 1);
  const cy0 = clamp(Math.round(crop.y), 0, h - 1);
  const cx1 = clamp(Math.round(crop.x + crop.w), cx0 + 1, w);
  const cy1 = clamp(Math.round(crop.y + crop.h), cy0 + 1, h);
  const scale = Math.max(w, h) / 512; // tune radii for a ~512px working image
  const darkness = opts.darkness ?? 0.18;
  const satT = opts.saturation ?? 60;
  const gap = opts.gapRadius ?? Math.max(1, Math.round(2 * scale));

  // 1. Luminance and saturation.
  const lum = new Float32Array(n);
  const sat = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
    lum[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    sat[i] = Math.max(r, g, b) - Math.min(r, g, b);
  }

  // 2. Local paper brightness (handles shadows / uneven lighting).
  const bg = boxMean(lum, w, h, Math.max(8, Math.round(24 * scale)));

  // 3. Ink mask inside the crop.
  const ink = new Uint8Array(n);
  for (let y = cy0; y < cy1; y++) {
    for (let x = cx0; x < cx1; x++) {
      const i = y * w + x;
      if (lum[i] < bg[i] * (1 - darkness) || sat[i] > satT) ink[i] = 1;
    }
  }

  // 4. Remove isolated specks (noise, paper texture) before closing gaps.
  {
    const { labels, sizes } = components(ink, w, h);
    const minSpeck = Math.round(12 * scale * scale);
    for (let i = 0; i < n; i++) if (ink[i] && sizes[labels[i]] < minSpeck) ink[i] = 0;
  }

  // 5. Bridge small gaps in the outline, then flood the paper from the crop border.
  const sealed = morph(ink, w, h, gap, true);
  // Each paper region (non-ink, inside the crop) is background when it touches the
  // crop border along a long stretch. A fish that touches the photo edge only opens a
  // short gap into its interior, so its interior stays part of the fish.
  const outside = new Uint8Array(n);
  {
    const region = new Int32Array(n).fill(-1);
    const areas: number[] = [];
    const contacts: number[] = [];
    const stack: number[] = [];
    for (let y = cy0; y < cy1; y++) for (let x = cx0; x < cx1; x++) {
      const start = y * w + x;
      if (sealed[start] || region[start] >= 0) continue;
      const id = areas.length;
      let area = 0, contact = 0;
      region[start] = id;
      stack.push(start);
      while (stack.length) {
        const p = stack.pop()!;
        const px = p % w, py = (p - px) / w;
        area++;
        if (px === cx0 || px === cx1 - 1 || py === cy0 || py === cy1 - 1) contact++;
        const visit = (q: number) => { if (!sealed[q] && region[q] < 0) { region[q] = id; stack.push(q); } };
        if (px > cx0) visit(p - 1);
        if (px < cx1 - 1) visit(p + 1);
        if (py > cy0) visit(p - w);
        if (py < cy1 - 1) visit(p + w);
      }
      areas.push(area);
      contacts.push(contact);
    }
    let biggest = -1;
    for (let i = 0; i < areas.length; i++) if (contacts[i] > 0 && (biggest < 0 || areas[i] > areas[biggest])) biggest = i;
    const isBg = areas.map((a, i) => i === biggest || (contacts[i] > 0 && contacts[i] / Math.sqrt(a) > 0.35));
    for (let i = 0; i < n; i++) if (region[i] >= 0 && isBg[region[i]]) outside[i] = 1;
  }
  let mask: Uint8Array = new Uint8Array(n);
  for (let y = cy0; y < cy1; y++) for (let x = cx0; x < cx1; x++) {
    const i = y * w + x;
    if (!outside[i]) mask[i] = 1;
  }
  // Undo the dilation so the fish keeps its real size.
  mask = morph(mask, w, h, gap, false);

  // 6. Opening removes thin strokes attached to the fish (water lines, scribbles).
  if (!opts.thin) {
    const open = Math.max(1, Math.round(2 * scale));
    mask = morph(morph(mask, w, h, open, false), w, h, open, true);
  }

  // 7. Keep the main shape: the biggest component, preferring ones near the crop centre.
  const { labels, sizes } = components(mask, w, h);
  if (sizes.length <= 1) return null;
  const sumX = new Float64Array(sizes.length), sumY = new Float64Array(sizes.length);
  for (let i = 0; i < n; i++) if (labels[i]) { sumX[labels[i]] += i % w; sumY[labels[i]] += (i / w) | 0; }
  const ccx = (cx0 + cx1) / 2, ccy = (cy0 + cy1) / 2, diag = Math.hypot(cx1 - cx0, cy1 - cy0);
  let best = 0, bestScore = -1;
  for (let l = 1; l < sizes.length; l++) {
    const d = Math.hypot(sumX[l] / sizes[l] - ccx, sumY[l] / sizes[l] - ccy) / diag;
    const score = sizes[l] * (1 - d);
    if (score > bestScore) { bestScore = score; best = l; }
  }
  if (sizes[best] < 0.005 * (cx1 - cx0) * (cy1 - cy0)) return null;
  let bx0 = w, by0 = h, bx1 = 0, by1 = 0;
  for (let i = 0; i < n; i++) {
    if (labels[i] === best) {
      mask[i] = 1;
      const x = i % w, y = (i / w) | 0;
      if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y;
    } else mask[i] = 0;
  }

  // 8. Fill any remaining holes inside the fish (e.g. an unsealed eye).
  {
    const inv = new Uint8Array(n);
    for (let i = 0; i < n; i++) inv[i] = mask[i] ? 0 : 1;
    const { labels: hl } = components(inv, w, h);
    const touching = new Set<number>();
    for (let x = 0; x < w; x++) { touching.add(hl[x]); touching.add(hl[(h - 1) * w + x]); }
    for (let y = 0; y < h; y++) { touching.add(hl[y * w]); touching.add(hl[y * w + w - 1]); }
    for (let i = 0; i < n; i++) if (inv[i] && !touching.has(hl[i])) mask[i] = 1;
  }

  // 9. Paper colour = average of the flooded paper, used to whiten the paper inside the fish.
  let pr = 0, pg = 0, pb = 0, pc = 0;
  for (let y = cy0; y < cy1; y += 2) for (let x = cx0; x < cx1; x += 2) {
    const i = y * w + x;
    if (outside[i]) { pr += data[i * 4]; pg += data[i * 4 + 1]; pb += data[i * 4 + 2]; pc++; }
  }
  if (pc === 0) { pr = pg = pb = 255; pc = 1; }
  pr /= pc; pg /= pc; pb /= pc;

  // 10. Soft edge: blur the mask a little for anti-aliased alpha.
  const mf = new Float32Array(n);
  for (let i = 0; i < n; i++) mf[i] = mask[i];
  const soft = boxMean(mf, w, h, Math.max(1, Math.round(scale)));

  const pad = 2;
  bx0 = Math.max(0, bx0 - pad); by0 = Math.max(0, by0 - pad);
  bx1 = Math.min(w - 1, bx1 + pad); by1 = Math.min(h - 1, by1 + pad);
  const fw = bx1 - bx0 + 1, fh = by1 - by0 + 1;
  const out = new Uint8ClampedArray(fw * fh * 4);
  for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++) {
    const si = (y + by0) * w + (x + bx0);
    const di = (y * fw + x) * 4;
    const a = mask[si] ? soft[si] : soft[si] * 0.5;
    out[di] = clamp((data[si * 4] / pr) * 255, 0, 255);
    out[di + 1] = clamp((data[si * 4 + 1] / pg) * 255, 0, 255);
    out[di + 2] = clamp((data[si * 4 + 2] / pb) * 255, 0, 255);
    out[di + 3] = clamp(a * 255, 0, 255);
  }

  return {
    fish: { data: out, width: fw, height: fh },
    bounds: { x: bx0, y: by0, w: fw, h: fh },
    mask,
  };
}
