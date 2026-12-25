// Prétraitement canvas avant OCR (navigateur uniquement). L'image reste en
// mémoire : aucun envoi, aucun stockage.
import { CaptureError, MAX_SIDE_PX } from './file-check';
import { scaleRegion } from './resample';

const MAX_WORK_SIDE = 4000; // plafond après agrandissement
const MAX_WORK_PIXELS = 14_000_000;
/** Téléphones et appareils à peu de mémoire : image de travail plus petite (le Float32 intermédiaire pèse ~4 octets/pixel). */
export const MAX_WORK_PIXELS_MOBILE = 7_000_000;

export function workPixelCap(): number {
  if (typeof navigator === 'undefined') return MAX_WORK_PIXELS;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  const mobile = /Android|iPhone|iPad|Mobi/i.test(navigator.userAgent);
  return mobile || (mem != null && mem <= 4) ? MAX_WORK_PIXELS_MOBILE : MAX_WORK_PIXELS;
}

/**
 * Facteur d'agrandissement avant OCR. Tesseract lit mal des chiffres de moins de ~40 px : sur un recadrage étroit
 * (440 px de large, chiffres des badges de ~14 px), ×2 ne suffit pas et le motif « 161 | 24* » se fond en un jeton
 * unique. Les chiffres des badges mesurent environ 3 % de la largeur d'une capture de DPE (cas le plus petit observé) :
 * viser 40 px revient à agrandir de 1250 / largeur, jamais moins de ×2 (comportement historique pour les captures
 * assez larges : une image de 626 px et plus reste à ×2), jamais plus de ×4, et toujours dans le plafond de taille.
 */
export const WORK_SCALE_MIN = 2;
export const WORK_SCALE_MAX = 4;
export const WORK_DIGIT_TARGET_PX = 40;
const DIGIT_WIDTH_RATIO = 0.032; // hauteur des chiffres des badges / largeur de l'image (cas le plus petit observé)
export function workScale(w: number, h: number, maxPixels = MAX_WORK_PIXELS): number {
  const wanted = Math.min(WORK_SCALE_MAX, Math.max(WORK_SCALE_MIN, WORK_DIGIT_TARGET_PX / (DIGIT_WIDTH_RATIO * w)));
  const capped = Math.min(wanted, MAX_WORK_SIDE / Math.max(w, h), Math.sqrt(maxPixels / (w * h)));
  return Math.max(capped, 0.25);
}

/**
 * Agrandissement d'un nombre avant sa relecture : ×4 sous 40 px de haut, ×3 ensuite, réduit au-delà de 66 px pour ne pas
 * dépasser REREAD_MAX_PX (jamais sous ×1). Des chiffres déjà grands (capture en double densité) ne sont plus lus agrandis ×3.
 */
export const REREAD_MAX_PX = 200;
export function rereadScale(h: number): number {
  return Math.min(h < 40 ? 4 : 3, Math.max(1, REREAD_MAX_PX / h));
}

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
    const scale = workScale(w, h, workPixelCap());
    const cw = Math.max(1, Math.round(w * scale));
    const ch = Math.max(1, Math.round(h * scale));
    // Image au format natif (ou réduite si > 6000 px), sur fond blanc : aucune interpolation, la transparence est neutralisée.
    const nw = Math.max(1, Math.round(w));
    const nh = Math.max(1, Math.round(h));
    const native = document.createElement('canvas');
    native.width = nw;
    native.height = nh;
    const nctx = native.getContext('2d', { willReadFrequently: true });
    if (!nctx) throw new CaptureError('lecture');
    nctx.fillStyle = '#fff';
    nctx.fillRect(0, 0, nw, nh);
    nctx.imageSmoothingQuality = 'high';
    nctx.drawImage(bmp, 0, 0, nw, nh);
    // Agrandissement (ou réduction) déterministe : le même résultat dans tous les navigateurs.
    const canvas = scaleRegion(native, 0, 0, nw, nh, cw, ch);
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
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

/** Saturation (max − min des composantes) au-delà de laquelle un pixel est un aplat de couleur (barres, flèches) et non de l'encre. */
const RESCUE_SATURATION = 80;
/** Longueur (en pixels de l'image d'origine) au-delà de laquelle un trait sombre continu est un bord de cadre, pas un caractère. */
const RESCUE_LINE_PX = 40;

/**
 * Image de secours, quand la consommation ou le GES manque : Tesseract écarte parfois tout le contenu d'un diagnostic à cadres et
 * barres colorées (l'analyse de mise en page les prend pour une image). On blanchit les aplats de couleur puis les longs traits.
 * Sur place, sur des pixels RGBA ; renvoie du gris.
 */
export function cleanForRescue(data: Uint8ClampedArray, width: number, height: number, lineLength: number): void {
  const gray = new Uint8Array(width * height);
  for (let i = 0; i < gray.length; i++) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    gray[i] = Math.max(r, g, b) - Math.min(r, g, b) > RESCUE_SATURATION ? 255 : Math.round(0.299 * r + 0.587 * g + 0.114 * b);
  }
  // Les traits sont repérés avant tout effacement, pour que les coins d'un cadre comptent dans les deux sens.
  const erase = new Uint8Array(gray.length);
  const scan = (lines: number, length: number, at: (line: number, k: number) => number) => {
    for (let l = 0; l < lines; l++) {
      let start = -1;
      for (let k = 0; k <= length; k++) {
        const dark = k < length && gray[at(l, k)] < 128;
        if (dark && start < 0) start = k;
        if (!dark && start >= 0) {
          if (k - start > lineLength) for (let j = start; j < k; j++) erase[at(l, j)] = 1;
          start = -1;
        }
      }
    }
  };
  scan(height, width, (y, x) => y * width + x);
  scan(width, height, (x, y) => y * width + x);
  for (let i = 0; i < gray.length; i++) {
    const v = erase[i] ? 255 : gray[i];
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
}

/**
 * Largeurs visées pour l'image de secours, essayées dans l'ordre : les unités d'une petite capture restent illisibles à ×3, et la
 * lecture dépend fortement de la taille (la seconde largeur ne sert que s'il manque encore une valeur).
 */
export const RESCUE_WIDTHS = [2400, 1500] as const;

/** Facteur appliqué à l'image de travail de `prepareMain` pour viser `target` pixels de large (jamais de réduction, plafonds conservés). */
export function rescueFactor(width: number, height: number, target: number): number {
  return Math.max(1, Math.min(target / width, MAX_WORK_SIDE / Math.max(width, height), Math.sqrt(workPixelCap() / (width * height))));
}

/** Image de travail de `prepareMain`, agrandie de `k`, nettoyée par `cleanForRescue`. */
export async function prepareRescue(image: Blob, width: number, height: number, scale: number, k: number): Promise<HTMLCanvasElement> {
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(image);
  } catch {
    throw new CaptureError('lecture');
  }
  try {
    const nw = Math.max(1, Math.round(width / scale));
    const nh = Math.max(1, Math.round(height / scale));
    const native = document.createElement('canvas');
    native.width = nw;
    native.height = nh;
    const nctx = native.getContext('2d', { willReadFrequently: true });
    if (!nctx) throw new CaptureError('lecture');
    nctx.fillStyle = '#fff';
    nctx.fillRect(0, 0, nw, nh);
    nctx.imageSmoothingQuality = 'high';
    nctx.drawImage(bmp, 0, 0, nw, nh);
    const cw = Math.round(width * k);
    const ch = Math.round(height * k);
    const canvas = scaleRegion(native, 0, 0, nw, nh, cw, ch);
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    const data = ctx.getImageData(0, 0, cw, ch);
    cleanForRescue(data.data, cw, ch, Math.round(RESCUE_LINE_PX * Math.max(1, scale * k)));
    ctx.putImageData(data, 0, 0);
    return canvas;
  } finally {
    bmp.close();
  }
}
