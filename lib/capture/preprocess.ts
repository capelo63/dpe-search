// Prétraitement canvas avant OCR (navigateur uniquement). L'image reste en
// mémoire : aucun envoi, aucun stockage.
import { CaptureError, MAX_SIDE_PX } from './file-check';

const MAX_WORK_SIDE = 4000; // plafond après agrandissement ×2
const MAX_WORK_PIXELS = 14_000_000;

export type Prepared = { canvas: HTMLCanvasElement; scale: number };

/** Décode, réduit si > 6000 px, agrandit ×2 (avec plafond), niveaux de gris + contraste. */
export async function prepareMain(image: Blob): Promise<Prepared> {
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(image);
  } catch {
    throw new CaptureError('lecture');
  }
  try {
    let w = bmp.width;
    let h = bmp.height;
    const down = Math.min(1, MAX_SIDE_PX / Math.max(w, h));
    w *= down;
    h *= down;
    let scale = 2;
    scale = Math.min(scale, MAX_WORK_SIDE / Math.max(w, h), Math.sqrt(MAX_WORK_PIXELS / (w * h)));
    scale = Math.max(scale, 0.25);
    const cw = Math.max(1, Math.round(w * scale));
    const ch = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new CaptureError('lecture');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, 0, 0, cw, ch);
    const data = ctx.getImageData(0, 0, cw, ch);
    grayscaleStretch(data);
    ctx.putImageData(data, 0, 0);
    return { canvas, scale: (cw / bmp.width) };
  } finally {
    bmp.close();
  }
}

function grayscaleStretch(img: ImageData) {
  const d = img.data;
  const hist = new Uint32Array(256);
  for (let i = 0; i < d.length; i += 4) {
    const g = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
    d[i] = d[i + 1] = d[i + 2] = g;
    hist[g]++;
  }
  const total = d.length / 4;
  let lo = 0;
  let hi = 255;
  for (let acc = 0; lo < 255 && (acc += hist[lo]) < total * 0.01; lo++);
  for (let acc = 0; hi > 0 && (acc += hist[hi]) < total * 0.01; hi--);
  const span = Math.max(hi - lo, 1);
  for (let i = 0; i < d.length; i += 4) {
    const v = Math.max(0, Math.min(255, Math.round(((d[i] - lo) * 255) / span)));
    d[i] = d[i + 1] = d[i + 2] = v;
  }
}

/** Seconde passe : binarisation (seuil de moyenne), inversée si le fond est sombre. */
export function prepareBinarized(src: HTMLCanvasElement): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = src.width;
  canvas.height = src.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(src, 0, 0);
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) sum += d[i];
  const mean = sum / (d.length / 4);
  const darkBackground = mean < 110;
  for (let i = 0; i < d.length; i += 4) {
    let v = d[i] > mean ? 255 : 0;
    if (darkBackground) v = 255 - v;
    d[i] = d[i + 1] = d[i + 2] = v;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/** Binarisation à seuil fixe (0–255), inversée si le fond est sombre : variantes de la relecture numérique. */
export function binarizeAt(src: HTMLCanvasElement, threshold: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = src.width;
  canvas.height = src.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(src, 0, 0);
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) sum += d[i];
  const dark = sum / (d.length / 4) < 110;
  for (let i = 0; i < d.length; i += 4) {
    let v = d[i] > threshold ? 255 : 0;
    if (dark) v = 255 - v;
    d[i] = d[i + 1] = d[i + 2] = v;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}
