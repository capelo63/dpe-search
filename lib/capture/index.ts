import { assertAcceptableImage } from './file-check';
import { CaptureError } from './file-check';
import { BIG_CITY_CODE } from '@/lib/annonce-text';
import type { CaptureReader, ExtractedDpe, ReadOptions } from './types';

declare global {
  // eslint-disable-next-line no-var
  var __CAPTURE_READER__: CaptureReader | undefined;
}

/**
 * Un code postal lu hors Paris, Lyon et Marseille est vérifié auprès de /api/communes (la table des communes reste côté
 * serveur) : inconnu → « non lu ». Route injoignable : le code est gardé tel quel (le serveur le revérifie au lancement).
 */
async function validateLieu(e: ExtractedDpe, signal?: AbortSignal): Promise<ExtractedDpe> {
  const cp = e.codePostal;
  if (!cp || BIG_CITY_CODE.test(cp)) return e;
  try {
    const res = await fetch(`/api/communes?codes=${cp}`, { signal });
    if (!res.ok) return e;
    const body = (await res.json()) as { labels?: Record<string, string> };
    const label = body.labels?.[cp];
    if (label && label !== cp) return e;
    return { ...e, codePostal: null, reliability: { ...e.reliability, codePostal: 'absent' } };
  } catch {
    return e;
  }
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
    const read = globalThis.__CAPTURE_READER__.read(image).then((e) => validateLieu(e, signal));
    if (!signal) return read;
    // Lecteur factice : on respecte quand même l'annulation (résultat tardif ignoré).
    return Promise.race([
      read,
      new Promise<never>((_, rej) => signal.addEventListener('abort', () => rej(aborted()), { once: true })),
    ]);
  }
  const { OcrReader } = await import('./ocr-reader');
  return validateLieu(await new OcrReader().read(image, opts), signal);
}
