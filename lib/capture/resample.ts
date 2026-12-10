// Rééchantillonnage déterministe (Lanczos 3) pour l'OCR. Pourquoi : `drawImage` + `imageSmoothingQuality` n'est PAS
// déterministe d'un navigateur à l'autre (« high » est honoré par Chromium logiciel, mais l'agrandissement ×2 d'un Chrome
// Windows a donné les mêmes mots qu'une qualité « low » : « 161j24 » au lieu de « 161|24* », et la capture était refusée).
// Ici le calcul est fait en JavaScript, sur les pixels : même image → mêmes pixels agrandis, partout.
//
// Limites : tampon intermédiaire en Float32 (largeur finale × hauteur source) ; plafond de pixels et de temps — au-delà, on
// retombe sur `drawImage` (non déterministe, mais jamais bloquant ni hors mémoire).

export const RESAMPLE_MAX_OUT_PIXELS = 16_000_000;
export const RESAMPLE_BUDGET_MS = 3000;

export type ResampleStats = { ms: number; method: 'lanczos' | 'canvas'; outW: number; outH: number; reason?: string };
/** Dernières mesures (lecture seule : sert au mode diagnostic et aux benchmarks). */
export const resampleLog: ResampleStats[] = [];

const A = 3;
function lanczos(x: number): number {
  if (x === 0) return 1;
  if (x <= -A || x >= A) return 0;
  const px = Math.PI * x;
  return (A * Math.sin(px) * Math.sin(px / A)) / (px * px);
}

type Taps = { start: Int32Array; count: Int32Array; weights: Float32Array; stride: number };
function buildTaps(srcLen: number, dstLen: number): Taps {
  const ratio = srcLen / dstLen;
  const scale = Math.max(1, ratio); // réduction : noyau élargi (filtre passe-bas)
  const support = A * scale;
  const stride = Math.ceil(support * 2) + 2;
  const start = new Int32Array(dstLen);
  const count = new Int32Array(dstLen);
  const weights = new Float32Array(dstLen * stride);
  for (let d = 0; d < dstLen; d++) {
    const center = (d + 0.5) * ratio - 0.5;
    const lo = Math.max(0, Math.ceil(center - support));
    const hi = Math.min(srcLen - 1, Math.floor(center + support));
    let sum = 0;
    const n = hi - lo + 1;
    for (let i = 0; i < n; i++) {
      const w = lanczos((lo + i - center) / scale);
      weights[d * stride + i] = w;
      sum += w;
    }
    if (sum !== 0) for (let i = 0; i < n; i++) weights[d * stride + i] /= sum;
    start[d] = lo;
    count[d] = n;
  }
  return { start, count, weights, stride };
}

/** Image en niveaux de gris (1 octet/pixel) → nouvelle taille. Renvoie null si le budget de temps est dépassé. */
export function resizeGray(src: Uint8ClampedArray, sw: number, sh: number, dw: number, dh: number, budgetMs = RESAMPLE_BUDGET_MS): Uint8ClampedArray | null {
  const t0 = performance.now();
  const hx = buildTaps(sw, dw);
  const vy = buildTaps(sh, dh);
  const tmp = new Float32Array(dw * sh);
  for (let y = 0; y < sh; y++) {
    const row = y * sw;
    const out = y * dw;
    for (let x = 0; x < dw; x++) {
      const s = hx.start[x];
      const n = hx.count[x];
      const wo = x * hx.stride;
      let acc = 0;
      for (let i = 0; i < n; i++) acc += src[row + s + i] * hx.weights[wo + i];
      tmp[out + x] = acc;
    }
    if ((y & 63) === 0 && performance.now() - t0 > budgetMs) return null;
  }
  const dst = new Uint8ClampedArray(dw * dh);
  for (let y = 0; y < dh; y++) {
    const s = vy.start[y];
    const n = vy.count[y];
    const wo = y * vy.stride;
    const out = y * dw;
    for (let x = 0; x < dw; x++) {
      let acc = 0;
      for (let i = 0; i < n; i++) acc += tmp[(s + i) * dw + x] * vy.weights[wo + i];
      dst[out + x] = acc; // Uint8ClampedArray : arrondi et écrêtage
    }
    if ((y & 63) === 0 && performance.now() - t0 > budgetMs) return null;
  }
  return dst;
}

/** RGBA → luminance, en composant l'éventuelle transparence sur du blanc (une capture à fond transparent ne devient pas noire). */
export function rgbaToGray(rgba: Uint8ClampedArray, n: number): Uint8ClampedArray {
  const g = new Uint8ClampedArray(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const a = rgba[j + 3] / 255;
    const y = 0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2];
    g[i] = y * a + 255 * (1 - a);
  }
  return g;
}

/**
 * Recadre (sx, sy, sw, sh) de `src`, passe en niveaux de gris et redimensionne en (dw, dh) : Lanczos si possible,
 * sinon `drawImage` (repli : trop grand, trop long, mémoire).
 */
export function scaleRegion(src: HTMLCanvasElement, sx: number, sy: number, sw: number, sh: number, dw: number, dh: number): HTMLCanvasElement {
  const t0 = performance.now();
  const out = document.createElement('canvas');
  out.width = dw;
  out.height = dh;
  let reason: string | undefined;
  if (dw * dh <= RESAMPLE_MAX_OUT_PIXELS) {
    try {
      const sctx = src.getContext('2d', { willReadFrequently: true })!;
      const img = sctx.getImageData(sx, sy, sw, sh);
      const gray = resizeGray(rgbaToGray(img.data, sw * sh), sw, sh, dw, dh);
      if (gray) {
        const octx = out.getContext('2d', { willReadFrequently: true })!;
        const o = octx.createImageData(dw, dh);
        for (let i = 0, j = 0; i < gray.length; i++, j += 4) {
          o.data[j] = o.data[j + 1] = o.data[j + 2] = gray[i];
          o.data[j + 3] = 255;
        }
        octx.putImageData(o, 0, 0);
        resampleLog.push({ ms: Math.round(performance.now() - t0), method: 'lanczos', outW: dw, outH: dh });
        if (resampleLog.length > 50) resampleLog.shift();
        return out;
      }
      reason = 'budget de temps dépassé';
    } catch (e) {
      reason = e instanceof Error ? e.message : 'erreur';
    }
  } else reason = 'plafond de pixels';
  const ctx = out.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, dw, dh);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, sx, sy, sw, sh, 0, 0, dw, dh);
  resampleLog.push({ ms: Math.round(performance.now() - t0), method: 'canvas', outW: dw, outH: dh, reason });
  if (resampleLog.length > 50) resampleLog.shift();
  return out;
}

/** Comme `scaleRegion` par un facteur, puis ajoute une marge blanche (recadrages relus par l'OCR). */
export function scaleRegionPadded(src: HTMLCanvasElement, sx: number, sy: number, sw: number, sh: number, factor: number, margin: number): HTMLCanvasElement {
  const dw = Math.max(1, Math.round(sw * factor));
  const dh = Math.max(1, Math.round(sh * factor));
  const scaled = scaleRegion(src, sx, sy, sw, sh, dw, dh);
  const c = document.createElement('canvas');
  c.width = dw + 2 * margin;
  c.height = dh + 2 * margin;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.imageSmoothingEnabled = false; // 1:1, aucune interpolation
  ctx.drawImage(scaled, margin, margin);
  return c;
}
