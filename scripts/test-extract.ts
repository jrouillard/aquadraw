import { PNG } from 'pngjs';
import fs from 'node:fs';
import path from 'node:path';
import { extractFish, type Img, type Rect } from '../src/extract';

function load(p: string): Img {
  const png = PNG.sync.read(fs.readFileSync(p));
  return { data: png.data, width: png.width, height: png.height };
}
function resize(img: Img, max: number): Img {
  const s = Math.min(1, max / Math.max(img.width, img.height));
  if (s === 1) return img;
  const w = Math.round(img.width * s), h = Math.round(img.height * s);
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sx = Math.min(img.width - 1, Math.floor(x / s)), sy = Math.min(img.height - 1, Math.floor(y / s));
    for (let c = 0; c < 4; c++) out[(y * w + x) * 4 + c] = img.data[(sy * img.width + sx) * 4 + c];
  }
  return { data: out, width: w, height: h };
}
function save(p: string, img: Img, checker = false) {
  const png = new PNG({ width: img.width, height: img.height });
  for (let i = 0; i < img.width * img.height; i++) {
    const a = img.data[i * 4 + 3] / 255;
    const x = i % img.width, y = (i / img.width) | 0;
    const bgc = checker ? ((((x >> 3) + (y >> 3)) & 1) ? 120 : 60) : 0;
    for (let c = 0; c < 3; c++) png.data[i * 4 + c] = img.data[i * 4 + c] * a + bgc * (1 - a);
    png.data[i * 4 + 3] = 255;
  }
  fs.writeFileSync(p, PNG.sync.write(png));
}
const [file, outDir, cropArg] = process.argv.slice(2);
const img = resize(load(file), 512);
let crop: Rect | undefined;
if (cropArg) { const [x, y, w, h] = cropArg.split(',').map(Number); crop = { x: x * img.width, y: y * img.height, w: w * img.width, h: h * img.height }; }
const t = performance.now();
const r = extractFish(img, { crop });
console.log(path.basename(file), img.width, img.height, 'ms', (performance.now() - t).toFixed(1), r?.bounds);
if (!r) process.exit(1);
const base = path.join(outDir, path.basename(file, '.png') + (cropArg ? '-crop' : ''));
save(base + '-fish.png', r.fish, true);
const m = new Uint8Array(img.width * img.height * 4);
for (let i = 0; i < img.width * img.height; i++) { for (let c = 0; c < 3; c++) m[i*4+c] = r.mask[i] ? img.data[i*4+c] : img.data[i*4+c] * 0.25; m[i*4+3] = 255; }
save(base + '-mask.png', { data: m, width: img.width, height: img.height });
