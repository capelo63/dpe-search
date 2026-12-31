import { canvasLisible } from './canvas';
import { assertAcceptableImage } from './file-check';
import { CaptureError } from './file-check';
import { BIG_CITY_CODE } from '@/lib/annonce-text';
import type { CaptureReader, ExtractedDpe, ReadOptions } from './types';

declare global {
  // eslint-disable-next-line no-var
  var __CAPTURE_READER__: CaptureReader | undefined;
}

/**
 * Lieu : une capture de page d'annonce est pleine de nombres à 5 chiffres (carte, prix, numéros, agence). Un code postal
 * n'est donc retenu que s'il a été lu à côté du nom de SA commune : `lieuCandidats` (codes + mots voisins) est vérifié
 * auprès de /api/communes (la table des communes reste côté serveur) ; un seul code vérifié → lu, aucun ou plusieurs →
 * « non lu ». Route injoignable : rien n'est proposé. La liste transitoire est vidée : seul le code postal est gardé.
 * Un code lu directement (arrondissement de Paris, Lyon, Marseille) est valide par construction ; tout autre code déjà
 * présent (lecteur d'avant) est vérifié comme avant : inconnu → « non lu ».
 */
async function validateLieu(e: ExtractedDpe, signal?: AbortSignal): Promise<ExtractedDpe> {
  const candidats = e.lieuCandidats ?? [];
  const clean = (over: Partial<ExtractedDpe>): ExtractedDpe => ({ ...e, lieuCandidats: [], ...over });
  const none = () => clean({ codePostal: null, reliability: { ...e.reliability, codePostal: 'absent' } });
  try {
    if (e.codePostal == null && candidats.length > 0) {
      const res = await fetch(`/api/communes?verify=${encodeURIComponent(JSON.stringify(candidats))}`, { signal });
      if (!res.ok) return none();
      const { verified } = (await res.json()) as { verified?: string[] };
      const ok = [...new Set(verified ?? [])];
      return ok.length === 1 ? clean({ codePostal: ok[0], reliability: { ...e.reliability, codePostal: 'ancre' } }) : none();
    }
    const cp = e.codePostal;
    if (!cp || BIG_CITY_CODE.test(cp)) return clean({});
    const res = await fetch(`/api/communes?codes=${cp}`, { signal });
    if (!res.ok) return clean({});
    const body = (await res.json()) as { labels?: Record<string, string> };
    const label = body.labels?.[cp];
    return label && label !== cp ? clean({}) : none();
  } catch {
    return e.codePostal == null && candidats.length > 0 ? none() : clean({});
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
  if (!canvasLisible()) throw new CaptureError('protege');
  const { OcrReader } = await import('./ocr-reader');
  return validateLieu(await new OcrReader().read(image, opts), signal);
}
