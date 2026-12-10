// Lecteur OCR : Tesseract.js, 100 % dans le navigateur. Ce module (et donc
// tesseract.js) n'est chargé qu'à l'import dynamique, quand une image est
// choisie — jamais sur la page d'accueil nue. Worker, cœur WebAssembly et
// données de langue sont auto-hébergés dans /ocr/v1/ (aucun CDN tiers).
import { CaptureError } from './file-check';
import { applyRereads, diagnosticZoneOf, findDateRereadBox, findRereadTargets, isSatisfying, mergeParse, normalizeWords, parseCapture } from './parser';
import { binarizeAt, prepareBinarized, prepareMain } from './preprocess';
import type { CaptureReader, ExtractedDpe, FieldDecision, OcrResult, OcrWord, ParseOutcome, ReadOptions } from './types';

export const OCR_BASE = '/ocr/v1';
/** Au-delà : message + saisie à la main (cible v1 : < 10 s sur une capture d'écran courante). */
export const OCR_TIMEOUT_MS = 25_000;

export type RereadVote = { variant: string; digits: string; conf: number };
export type RereadInfo = {
  text: string;
  reread: string;
  conf: number;
  origConf: number;
  x: number;
  y: number;
  kept: boolean;
  /** Une lecture par prétraitement (×3/×4, binarisation à deux seuils) et si elles s'accordent. */
  votes?: RereadVote[];
  unanimous?: boolean;
};

export type DetailedRead = {
  extracted: ExtractedDpe;
  decisions: FieldDecision[];
  /** Mots bruts de la passe 1 (sans relecture) : c'est ce JSON qui sert de fixture de test. */
  ocr: OcrResult;
  /** Mots bruts de la passe 2, si elle a eu lieu. */
  ocr2?: OcrResult;
  /** Passe dont viennent les valeurs : « 1 », « 2 » ou « 1+2 » (meilleur des deux, champ par champ). */
  pass: '1' | '2' | '1+2';
  rereads: RereadInfo[];
  timings: { prepareMs: number; pass1Ms: number; pass2Ms: number | null; totalMs: number };
  /** Relecture de la seule zone du diagnostic (échelle mesurée trop petite) : facteur, hauteur estimée des chiffres. */
  zoneReads?: { factor: number; digitH: number; words: number }[];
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
  async read(image: Blob, opts: ReadOptions = {}): Promise<ExtractedDpe> {
    return (await this.readDetailed(image, opts)).extracted;
  }

  async readDetailed(image: Blob, opts: ReadOptions = {}): Promise<DetailedRead> {
    const { signal } = opts;
    const stop = () => {
      if (signal?.aborted) throw new CaptureError('annule');
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    let worker: { terminate(): Promise<unknown> } | undefined;
    const run = async (): Promise<DetailedRead> => {
      const t0 = performance.now();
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
      if (signal?.aborted) {
        // Annulé pendant le chargement du moteur : le finally est déjà passé, on termine ici.
        await w.terminate().catch(() => undefined);
        throw new CaptureError('annule');
      }
      const main = await prepareMain(image);
      const tPrepared = performance.now();
      const recognize = async (canvas: HTMLCanvasElement): Promise<OcrResult> => {
        const { data } = await w.recognize(canvas, {}, { blocks: true });
        return { width: canvas.width, height: canvas.height, words: flatten(data.blocks as unknown as TessBlocks) };
      };

      // Relecture numérique ciblée : recadrage élargi, ×3/×4, liste blanche de chiffres, une seule ligne.
      const rereadInfos: RereadInfo[] = [];
      const zoneInfo: { factor: number; digitH: number; words: number }[] = [];
      const readPass = async (canvas: HTMLCanvasElement): Promise<{ raw: OcrResult; out: ParseOutcome }> => {
        const raw = await recognize(canvas);
        stop();
        opts.onStage?.('verification');
        const norm = normalizeWords(raw);
        const targets = findRereadTargets(norm);
        const patches: Record<number, { text?: string; conf?: number; doubt?: boolean; unread?: boolean }> = {};
        if (targets.length) {
          await w.setParameters({ tessedit_char_whitelist: '0123456789', tessedit_pageseg_mode: '7' as never });
          for (const t of targets) {
            const crop = cropForReread(canvas, t);
            // Petites cases (caractères < 28 px) : plusieurs prétraitements et vote ; sinon une seule lecture.
            const variants: { name: string; c: HTMLCanvasElement }[] = [{ name: 'agrandi ×3/×4', c: crop }];
            if (t.h < 28) {
              variants.push({ name: 'binarisé seuil 110', c: binarizeAt(crop, 110) }, { name: 'binarisé seuil 160', c: binarizeAt(crop, 160) }, { name: 'agrandi ×6', c: cropForReread(canvas, t, 6) });
            }
            const votes: RereadVote[] = [];
            for (const v of variants) {
              stop();
              const { data } = await w.recognize(v.c);
              votes.push({ variant: v.name, digits: (data.text ?? '').replace(/\D/g, ''), conf: Math.round(data.confidence ?? 0) });
            }
            const readableVotes = votes.filter((v) => v.digits.length >= 1 && v.digits.length <= 4 && v.conf >= 50);
            // Vote : la lecture la plus fréquente (égalité : confiance cumulée la plus haute).
            const tally = new Map<string, { n: number; conf: number }>();
            for (const v of readableVotes) {
              const e = tally.get(v.digits) ?? { n: 0, conf: 0 };
              tally.set(v.digits, { n: e.n + 1, conf: e.conf + v.conf });
            }
            const win = [...tally.entries()].sort((a, b) => b[1].n - a[1].n || b[1].conf - a[1].conf)[0];
            const digits = win ? win[0] : (votes[0]?.digits ?? '');
            const conf = win ? Math.round(win[1].conf / win[1].n) : (votes[0]?.conf ?? 0);
            const unanimous = votes.every((v) => v.digits === votes[0].digits) && readableVotes.length === votes.length;
            const readable = !!win;
            const orig = norm.words[t.id];
            const origDigits = t.text.replace(/\D/g, '');
            // La relecture ne remplace que ce qui est douteux (confiance basse, chiffre unique = case coupée) ;
            // si elle contredit une lecture confiante, on garde l'OCR mais la valeur sera « à vérifier ».
            // Désaccord entre prétraitements = « à vérifier » aussi.
            const suspicious = orig.conf < 80 || origDigits.length <= 1;
            const differs = readable && digits !== origDigits && conf >= orig.conf;
            const disagree = votes.length > 1 && !unanimous;
            if (readable && suspicious) patches[t.id] = { text: digits, conf, ...(disagree ? { doubt: true } : {}) };
            else if (differs || (disagree && readable)) patches[t.id] = { doubt: true };
            else if (!readable && digits === '') patches[t.id] = { unread: true };
            rereadInfos.push({ text: t.text, reread: digits, conf, origConf: Math.round(orig.conf), x: t.x0, y: t.y0, kept: !(readable && suspicious), votes, unanimous });
          }
          await w.setParameters({ tessedit_char_whitelist: '', tessedit_pageseg_mode: '3' as never });
        }
        let patched = applyRereads(norm, patches);
        // Date sur deux lignes (« 24 septembre » / « 2026 ») dont l'année n'a pas été lue : relecture ciblée de la cellule.
        const dateBox = findDateRereadBox(patched);
        if (dateBox) {
          stop();
          const years = await rereadYear(w, canvas, dateBox);
          if (years.length) patched = { ...patched, words: [...patched.words, ...years] };
        }
        let out = parseCapture(patched);
        // Échelle mesurée : les chiffres du badge mesurent ~2,85 × la hauteur du titre « DIAGNOSTIC DE PERFORMANCE
        // ÉNERGÉTIQUE ». Tant que la consommation et le GES ne sont pas lus avec certitude, on relit la seule zone du diagnostic
        // (sans la carte ni les prix), agrandie jusqu'à ~56 px de chiffres si l'échelle mesurée est plus petite.
        const zone = diagnosticZoneOf(patched);
        if (zone && !isSatisfying(out.extracted)) {
          stop();
          const f = Math.max(1, Math.min(ZONE_MAX_FACTOR, ZONE_TARGET_DIGIT_PX / zone.digitH));
          const zc = cropZone(canvas, zone, f);
          const zoneRaw = await recognize(zc);
          zoneInfo.push({ factor: Math.round(f * 100) / 100, digitH: Math.round(zone.digitH), words: zoneRaw.words.length });
          out = mergeParse(out, parseCapture(zoneRaw));
        }
        return { raw, out };
      };

      const r1 = await readPass(main.canvas);
      const tPass1 = performance.now();
      if (isSatisfying(r1.out.extracted)) {
        return {
          ...r1.out,
          ocr: r1.raw,
          pass: '1',
          rereads: rereadInfos,
          zoneReads: zoneInfo,
          timings: { prepareMs: Math.round(tPrepared - t0), pass1Ms: Math.round(tPass1 - tPrepared), pass2Ms: null, totalMs: Math.round(tPass1 - t0) },
        };
      }
      // Deuxième passe (binarisée / inversée) dès qu'une valeur manque ou qu'un contrôle échoue ;
      // on garde le meilleur des deux, champ par champ.
      const r2 = await readPass(prepareBinarized(main.canvas));
      const tPass2 = performance.now();
      const merged = mergeParse(r1.out, r2.out);
      return {
        ...merged,
        ocr: r1.raw,
        ocr2: r2.raw,
        rereads: rereadInfos,
        zoneReads: zoneInfo,
        timings: { prepareMs: Math.round(tPrepared - t0), pass1Ms: Math.round(tPass1 - tPrepared), pass2Ms: Math.round(tPass2 - tPass1), totalMs: Math.round(tPass2 - t0) },
      };
    };
    try {
      stop();
      opts.onStage?.('lecture');
      return await Promise.race([
        run(),
        new Promise<never>((_, rej) => signal?.addEventListener('abort', () => rej(new CaptureError('annule')), { once: true })),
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

const ZONE_TARGET_DIGIT_PX = 56;
const ZONE_MAX_FACTOR = 4;
const ZONE_MAX_SIDE = 4200;

/** Recadre la zone du diagnostic et l'agrandit (plafonné), sur fond blanc avec marge. */
function cropZone(src: HTMLCanvasElement, z: { x0: number; y0: number; x1: number; y1: number }, factor: number): HTMLCanvasElement {
  const sx = Math.max(0, Math.floor(z.x0));
  const sy = Math.max(0, Math.floor(z.y0));
  const sw = Math.max(1, Math.min(src.width - sx, Math.ceil((Number.isFinite(z.x1) ? z.x1 : src.width) - sx)));
  const sh = Math.max(1, Math.min(src.height - sy, Math.ceil(z.y1 - sy)));
  const f = Math.min(factor, ZONE_MAX_SIDE / Math.max(sw, sh));
  const margin = 24;
  const c = document.createElement('canvas');
  c.width = Math.round(sw * f) + 2 * margin;
  c.height = Math.round(sh * f) + 2 * margin;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, sx, sy, sw, sh, margin, margin, sw * f, sh * f);
  return c;
}

/** Relit la cellule de date sous « 24 septembre » (×3, lecture par blocs) ; ne renvoie que les mots « 20xx », replacés dans le repère de l'image. */
async function rereadYear(w: { recognize: (c: HTMLCanvasElement, o?: object, p?: object) => Promise<{ data: { blocks?: unknown } }> }, src: HTMLCanvasElement, box: { x0: number; y0: number; x1: number; y1: number }): Promise<OcrWord[]> {
  const sx = Math.max(0, Math.floor(box.x0));
  const sy = Math.max(0, Math.floor(box.y0));
  const sw = Math.max(1, Math.min(src.width - sx, Math.ceil(box.x1 - sx)));
  const sh = Math.max(1, Math.min(src.height - sy, Math.ceil(box.y1 - sy)));
  const f = 3;
  const margin = 24;
  const c = document.createElement('canvas');
  c.width = sw * f + 2 * margin;
  c.height = sh * f + 2 * margin;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, sx, sy, sw, sh, margin, margin, sw * f, sh * f);
  const { data } = await w.recognize(c, {}, { blocks: true });
  return flatten(data.blocks as unknown as TessBlocks)
    .filter((o) => /^(19|20)\d{2}$/.test(o.text.replace(/[^0-9]/g, '')))
    .map((o) => ({ ...o, text: o.text.replace(/[^0-9]/g, ''), x0: sx + (o.x0 - margin) / f, x1: sx + (o.x1 - margin) / f, y0: sy + (o.y0 - margin) / f, y1: sy + (o.y1 - margin) / f }));
}

/** Recadre une boîte numérique (marges élargies), l'agrandit ×3/×4 sur fond blanc. */
function cropForReread(src: HTMLCanvasElement, t: { x0: number; y0: number; x1: number; y1: number; h: number }, forceScale?: number): HTMLCanvasElement {
  const padX = 0.2 * t.h;
  const padY = 0.2 * t.h;
  const sx = Math.max(0, Math.floor(t.x0 - padX));
  const sy = Math.max(0, Math.floor(t.y0 - padY));
  const sw = Math.min(src.width - sx, Math.ceil(t.x1 - t.x0 + 2 * padX));
  const sh = Math.min(src.height - sy, Math.ceil(t.y1 - t.y0 + 2 * padY));
  const scale = forceScale ?? (t.h < 40 ? 4 : 3);
  const margin = 24;
  const c = document.createElement('canvas');
  c.width = Math.max(1, sw * scale + 2 * margin);
  c.height = Math.max(1, sh * scale + 2 * margin);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, sx, sy, sw, sh, margin, margin, sw * scale, sh * scale);
  return c;
}
