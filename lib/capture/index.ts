import { assertAcceptableImage } from './file-check';
import type { CaptureReader, ExtractedDpe } from './types';

declare global {
  // eslint-disable-next-line no-var
  var __CAPTURE_READER__: CaptureReader | undefined;
}

/**
 * Lit une capture. Charge OCR + Tesseract par import dynamique, seulement
 * ici (jamais au chargement de la page). En dehors de la production, un
 * lecteur factice peut être injecté par les tests (branche éliminée du build).
 */
export async function readCapture(image: Blob): Promise<ExtractedDpe> {
  await assertAcceptableImage(image);
  if (process.env.NODE_ENV !== 'production' && globalThis.__CAPTURE_READER__) {
    return globalThis.__CAPTURE_READER__.read(image);
  }
  const { OcrReader } = await import('./ocr-reader');
  return new OcrReader().read(image);
}
