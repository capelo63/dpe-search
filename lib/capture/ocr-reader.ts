// Lecteur OCR : Tesseract.js, 100 % dans le navigateur. Ce module (et donc
// tesseract.js) n'est chargé qu'à l'import dynamique, quand une image est
// choisie — jamais sur la page d'accueil nue. Worker, cœur WebAssembly et
// données de langue sont auto-hébergés dans /ocr/v1/ (aucun CDN tiers).
import { CaptureError } from './file-check';
import { parseCapture } from './parser';
import { prepareBinarized, prepareMain } from './preprocess';
import { hasDiagnosticFigures } from './types';
import type { CaptureReader, ExtractedDpe, FieldDecision, OcrResult, OcrWord } from './types';

export const OCR_BASE = '/ocr/v1';
/** Au-delà : message + saisie à la main (cible v1 : < 10 s sur une capture d'écran courante). */
export const OCR_TIMEOUT_MS = 25_000;

export type DetailedRead = {
  extracted: ExtractedDpe;
  decisions: FieldDecision[];
  ocr: OcrResult;
  pass: 1 | 2;
};

type TessWord = { text: string; confidence: number; bbox: { x0: number; y0: number; x1: number; y1: number } };
type TessBlocks = { paragraphs: { lines: { words: TessWord[] }[] }[] }[];

function flatten(blocks: TessBlocks | null | undefined): OcrWord[] {
  const out: OcrWord[] = [];
  for (const b of blocks ?? [])
    for (const p of b.paragraphs)
      for (const l of p.lines)
        for (const w of l.words) out.push({ text: w.text, x0: w.bbox.x0, y0: w.bbox.y0, x1: w.bbox.x1, y1: w.bbox.y1, conf: Math.round(w.confidence) });
  return out;
}

export class OcrReader implements CaptureReader {
  async read(image: Blob): Promise<ExtractedDpe> {
    return (await this.readDetailed(image)).extracted;
  }

  async readDetailed(image: Blob): Promise<DetailedRead> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let worker: { terminate(): Promise<unknown> } | undefined;
    const run = async (): Promise<DetailedRead> => {
      const { createWorker } = await import('tesseract.js');
      const w = await createWorker('fra', 1, {
        workerPath: `${OCR_BASE}/worker.min.js`,
        corePath: OCR_BASE,
        langPath: OCR_BASE,
        workerBlobURL: false, // worker same-origin : pas besoin de blob: côté CSP pour le worker lui-même
        cacheMethod: 'none',
        gzip: true,
      });
      worker = w;
      const main = await prepareMain(image);
      const recognize = async (canvas: HTMLCanvasElement): Promise<OcrResult> => {
        const { data } = await w.recognize(canvas, {}, { blocks: true });
        return { width: canvas.width, height: canvas.height, words: flatten(data.blocks as unknown as TessBlocks) };
      };
      const ocr1 = await recognize(main.canvas);
      const out1 = parseCapture(ocr1);
      if (hasDiagnosticFigures(out1.extracted) && out1.extracted.consoKwh != null && out1.extracted.gesKg != null) {
        return { ...out1, ocr: ocr1, pass: 1 };
      }
      // Seconde passe (binarisée / inversée) si les deux valeurs principales ne sont pas toutes lues.
      const ocr2 = await recognize(prepareBinarized(main.canvas));
      const out2 = parseCapture(ocr2);
      const score = (e: ExtractedDpe) => (e.consoKwh != null ? 1 : 0) + (e.gesKg != null ? 1 : 0);
      return score(out2.extracted) > score(out1.extracted) ? { ...out2, ocr: ocr2, pass: 2 } : { ...out1, ocr: ocr1, pass: 1 };
    };
    try {
      return await Promise.race([
        run(),
        new Promise<never>((_, rej) => {
          timer = setTimeout(() => rej(new CaptureError('delai')), OCR_TIMEOUT_MS);
        }),
      ]);
    } catch (e) {
      if (e instanceof CaptureError) throw e;
      throw new CaptureError('lecture', e instanceof Error ? e.message : String(e));
    } finally {
      if (timer) clearTimeout(timer);
      await worker?.terminate().catch(() => undefined); // libère le worker
    }
  }
}
