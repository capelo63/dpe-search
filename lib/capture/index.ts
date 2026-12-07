import { assertAcceptableImage } from './file-check';
import { CaptureError } from './file-check';
import type { CaptureReader, ExtractedDpe, ReadOptions } from './types';

declare global {
  // eslint-disable-next-line no-var
  var __CAPTURE_READER__: CaptureReader | undefined;
}

/**
 * Lit une capture. Charge OCR + Tesseract par import dynamique, seulement
 * ici (jamais au chargement de la page). En dehors de la production, un
 * lecteur factice peut être injecté par les tests (branche éliminée du build).
 */
export async function readCapture(image: Blob, opts: ReadOptions = {}): Promise<ExtractedDpe> {
  const { signal } = opts;
  const aborted = () => new CaptureError('annule');
  if (signal?.aborted) throw aborted();
  await assertAcceptableImage(image);
  if (signal?.aborted) throw aborted();
  opts.onStage?.('lecture');
  if (process.env.NODE_ENV !== 'production' && globalThis.__CAPTURE_READER__) {
    const read = globalThis.__CAPTURE_READER__.read(image);
    if (!signal) return read;
    // Lecteur factice : on respecte quand même l'annulation (résultat tardif ignoré).
    return Promise.race([
      read,
      new Promise<never>((_, rej) => signal.addEventListener('abort', () => rej(aborted()), { once: true })),
    ]);
  }
  const { OcrReader } = await import('./ocr-reader');
  return new OcrReader().read(image, opts);
}
