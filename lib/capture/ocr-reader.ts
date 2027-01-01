// Lecteur OCR : Tesseract.js, 100 % dans le navigateur. Ce module (et donc
// tesseract.js) n'est chargé qu'à l'import dynamique, quand une image est
// choisie — jamais sur la page d'accueil nue. Worker, cœur WebAssembly et
// données de langue sont auto-hébergés dans /ocr/v1/ (aucun CDN tiers).
import { CaptureError } from './file-check';
import { aucuneLecture, signalerLecturesDiscordantes, noterLecture, applyRereads, classOf, diagnosticZoneOf, findDateRereadBox, findNumberFrameBox, withFrameWords, fillFromRescue, findRereadTargets, isSatisfying, mergeParse, noteMarkerRead, normalizeWords, parseCapture } from './parser';
import { binarizeAt, prepareBinarized, prepareMain, prepareRescue, rescueFactor, RESCUE_WIDTHS, rereadScale } from './preprocess';
import { scaleRegionPadded } from './resample';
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
  timings: { prepareMs: number; pass1Ms: number; pass2Ms: number | null; rescueMs?: number | null; totalMs: number };
  /** Relecture de la seule zone du diagnostic (échelle mesurée trop petite) : facteur, hauteur estimée des chiffres. */
  zoneReads?: { factor: number; digitH: number; words: number }[];
  frameReads?: { words: number; text: string }[];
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
      const frameInfo: { words: number; text: string }[] = [];
      const vues = aucuneLecture(); // toutes les lectures de la consommation et du GES, pour repérer les désaccords
      /** `light` : lecture de la page et relecture numérique seulement (lecture de secours : la consommation et le GES). */
      const readPass = async (canvas: HTMLCanvasElement, light = false): Promise<{ raw: OcrResult; out: ParseOutcome }> => {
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
            // Grands chiffres (capture en double densité) : agrandis ×3 ils peuvent ne plus être lus du tout, et la bonne valeur
            // serait refusée. Un essai réduit ne peut que CONFIRMER les chiffres déjà lus, jamais en proposer d'autres.
            if (rereadScale(t.h) < 3 && t.h >= 40 && !votes.some((v) => v.digits)) {
              stop();
              const { data } = await w.recognize(cropForReread(canvas, t, rereadScale(t.h)));
              const vote = { variant: 'agrandissement réduit', digits: (data.text ?? '').replace(/\D/g, ''), conf: Math.round(data.confidence ?? 0) };
              if (vote.digits === t.text.replace(/\D/g, '') && vote.conf >= 50) votes.splice(0, votes.length, vote);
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
            // Renvoi collé lu comme un chiffre (« 8* » → « 87 ») : on garde l'OCR d'origine, jamais la valeur à deux chiffres ; « à vérifier ».
            const noteRead = readable && noteMarkerRead(t.text, digits);
            if (noteRead) patches[t.id] = { doubt: true };
            else if (readable && suspicious) patches[t.id] = { text: digits, conf, ...(disagree ? { doubt: true } : {}) };
            else if (differs || (disagree && readable)) patches[t.id] = { doubt: true };
            else if (!readable && digits === '') patches[t.id] = { unread: true };
            rereadInfos.push({ text: t.text, reread: digits, conf, origConf: Math.round(orig.conf), x: t.x0, y: t.y0, kept: noteRead || !(readable && suspicious), votes, unanimous });
          }
          await w.setParameters({ tessedit_char_whitelist: '', tessedit_pageseg_mode: '3' as never });
        }
        let patched = applyRereads(norm, patches);
        // Date sur deux lignes (« 24 septembre » / « 2026 ») dont l'année n'a pas été lue : relecture ciblée de la cellule.
        const dateBox = light ? null : findDateRereadBox(patched);
        if (dateBox) {
          stop();
          const years = await rereadYear(w, canvas, dateBox);
          if (years.length) patched = { ...patched, words: [...patched.words, ...years] };
        }
        let out = parseCapture(patched);
        noterLecture(vues, out);
        // Aucun nombre lu dans le cadre « consommation | GES » (petite fenêtre recadrée, chiffres de 12 à 14 px dans un
        // cadre) : on relit CE cadre seul, agrandi ×3 puis ×4, chiffres et astérisque seulement, lecture éparse.
        if (!light && !isSatisfying(out.extracted)) {
          const frame = findNumberFrameBox(patched);
          if (frame) {
            stop();
            const extra = await rereadFrame(w, canvas, frame);
            frameInfo.push({ words: extra.length, text: extra.map((x) => x.text).join(' ') });
            // Lecture dédiée (cases séparées, vote) en premier : à fiabilité égale, elle l'emporte sur la page entière.
            if (extra.length) {
              const cadre = parseCapture(withFrameWords(patched, extra));
              noterLecture(vues, cadre);
              out = mergeParse(cadre, out);
            }
          }
        }
        // Échelle mesurée : les chiffres du badge mesurent ~2,85 × la hauteur du titre « DIAGNOSTIC DE PERFORMANCE
        // ÉNERGÉTIQUE ». Tant que la consommation et le GES ne sont pas lus avec certitude, on relit la seule zone du diagnostic
        // (sans la carte ni les prix), agrandie jusqu'à ~56 px de chiffres si l'échelle mesurée est plus petite.
        const zone = diagnosticZoneOf(patched);
        if (!light && zone && !isSatisfying(out.extracted)) {
          stop();
          const f = Math.max(1, Math.min(ZONE_MAX_FACTOR, ZONE_TARGET_DIGIT_PX / zone.digitH));
          const zc = cropZone(canvas, zone, f);
          const zoneRaw = await recognize(zc);
          zoneInfo.push({ factor: Math.round(f * 100) / 100, digitH: Math.round(zone.digitH), words: zoneRaw.words.length });
          const relue = parseCapture(zoneRaw);
          noterLecture(vues, relue);
          out = mergeParse(out, relue);
        }
        return { raw, out };
      };

      const r1 = await readPass(main.canvas);
      const tPass1 = performance.now();
      if (isSatisfying(r1.out.extracted)) {
        return {
          ...signalerLecturesDiscordantes(r1.out, vues),
          ocr: r1.raw,
          pass: '1',
          rereads: rereadInfos,
          zoneReads: zoneInfo,
        frameReads: frameInfo,
          timings: { prepareMs: Math.round(tPrepared - t0), pass1Ms: Math.round(tPass1 - tPrepared), pass2Ms: null, totalMs: Math.round(tPass1 - t0) },
        };
      }
      // Deuxième passe (binarisée / inversée) dès qu'une valeur manque ou qu'un contrôle échoue ;
      // on garde le meilleur des deux, champ par champ.
      const r2 = await readPass(prepareBinarized(main.canvas));
      const tPass2 = performance.now();
      let merged = mergeParse(r1.out, r2.out);
      // Lecture de secours, seulement si la consommation ou le GES manque encore : image sans aplats de couleur ni longs traits,
      // découpage « texte épars » (l'analyse de mise en page peut écarter tout le contenu des cadres).
      let rescueMs: number | null = null;
      const incomplete = () => merged.extracted.consoKwh == null || merged.extracted.gesKg == null;
      if (incomplete()) {
        const factors = [...new Set(RESCUE_WIDTHS.map((t) => rescueFactor(main.canvas.width, main.canvas.height, t)))];
        await w.setParameters({ tessedit_pageseg_mode: '11' as never });
        for (const k of factors) {
          if (!incomplete()) break;
          stop();
          const cleaned = await prepareRescue(image, main.canvas.width, main.canvas.height, main.scale, k);
          const r3 = await readPass(cleaned, true);
          // La relecture numérique revient au mode « page » : on rétablit « texte épars » pour l'essai suivant.
          await w.setParameters({ tessedit_pageseg_mode: '11' as never });
          merged = fillFromRescue(merged, r3.out);
        }
        await w.setParameters({ tessedit_pageseg_mode: '3' as never });
        rescueMs = Math.round(performance.now() - tPass2);
      }
      return {
        ...signalerLecturesDiscordantes(merged, vues),
        ocr: r1.raw,
        ocr2: r2.raw,
        rereads: rereadInfos,
        zoneReads: zoneInfo,
        frameReads: frameInfo,
        timings: { prepareMs: Math.round(tPrepared - t0), pass1Ms: Math.round(tPass1 - tPrepared), pass2Ms: Math.round(tPass2 - tPass1), rescueMs, totalMs: Math.round(performance.now() - t0) },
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

/** Recadre la zone du diagnostic et l'agrandit (plafonné, rééchantillonnage déterministe), sur fond blanc avec marge. */
function cropZone(src: HTMLCanvasElement, z: { x0: number; y0: number; x1: number; y1: number }, factor: number): HTMLCanvasElement {
  const sx = Math.max(0, Math.floor(z.x0));
  const sy = Math.max(0, Math.floor(z.y0));
  const sw = Math.max(1, Math.min(src.width - sx, Math.ceil((Number.isFinite(z.x1) ? z.x1 : src.width) - sx)));
  const sh = Math.max(1, Math.min(src.height - sy, Math.ceil(z.y1 - sy)));
  const f = Math.min(factor, ZONE_MAX_SIDE / Math.max(sw, sh));
  return scaleRegionPadded(src, sx, sy, sw, sh, f, 24);
}

/** Relit la cellule de date sous « 24 septembre » (×3, lecture par blocs) ; ne renvoie que les mots « 20xx », replacés dans le repère de l'image. */
async function rereadYear(w: { recognize: (c: HTMLCanvasElement, o?: object, p?: object) => Promise<{ data: { blocks?: unknown } }> }, src: HTMLCanvasElement, box: { x0: number; y0: number; x1: number; y1: number }): Promise<OcrWord[]> {
  const sx = Math.max(0, Math.floor(box.x0));
  const sy = Math.max(0, Math.floor(box.y0));
  const sw = Math.max(1, Math.min(src.width - sx, Math.ceil(box.x1 - sx)));
  const sh = Math.max(1, Math.min(src.height - sy, Math.ceil(box.y1 - sy)));
  const f = 3;
  const margin = 24;
  const c = scaleRegionPadded(src, sx, sy, sw, sh, f, margin);
  const { data } = await w.recognize(c, {}, { blocks: true });
  return flatten(data.blocks as unknown as TessBlocks)
    .filter((o) => /^(19|20)\d{2}$/.test(o.text.replace(/[^0-9]/g, '')))
    .map((o) => ({ ...o, text: o.text.replace(/[^0-9]/g, ''), x0: sx + (o.x0 - margin) / f, x1: sx + (o.x1 - margin) / f, y0: sy + (o.y0 - margin) / f, y1: sy + (o.y1 - margin) / f }));
}

/**
 * Traits verticaux (colonnes) du cadre : colonnes dont une suite continue de pixels sombres dépasse `minRun`
 * (un chiffre mesure moins : ~1,4 × la hauteur du titre ; le cadre ~2,9 ×). Renvoie les abscisses centrales des traits.
 */
function verticalRules(c: HTMLCanvasElement, minRun: number): number[] {
  const ctx = c.getContext('2d');
  if (!ctx) return [];
  const { data, width, height } = ctx.getImageData(0, 0, c.width, c.height);
  const hit: boolean[] = [];
  for (let x = 0; x < width; x++) {
    let run = 0;
    let best = 0;
    for (let y = 0; y < height; y++) {
      const o = (y * width + x) * 4;
      if ((data[o] + data[o + 1] + data[o + 2]) / 3 < 110) {
        run++;
        if (run > best) best = run;
      } else run = 0;
    }
    hit.push(best >= minRun);
  }
  const rules: number[] = [];
  for (let x = 0; x < width; x++) {
    if (!hit[x]) continue;
    let e = x;
    while (e + 1 < width && hit[e + 1]) e++;
    rules.push((x + e) / 2);
    x = e;
  }
  return rules;
}

/** Plus haute bande de lignes sombres d'une case (traits horizontaux du cadre effacés) : celle des gros chiffres. */
function digitBand(ctx: CanvasRenderingContext2D, width: number, height: number): { y0: number; y1: number } | null {
  const img = ctx.getImageData(0, 0, width, height);
  const dark: number[] = [];
  for (let y = 0; y < height; y++) {
    let n = 0;
    let run = 0;
    let longest = 0;
    // Colonnes centrales seulement : les restes du trait vertical du cadre, sur les bords, relieraient toutes les lignes.
    const x0 = Math.floor(0.1 * width);
    const x1 = Math.ceil(0.9 * width);
    for (let x = x0; x < x1; x++) {
      const o = (y * width + x) * 4;
      if ((img.data[o] + img.data[o + 1] + img.data[o + 2]) / 3 < 110) {
        n++;
        longest = Math.max(longest, ++run);
      } else run = 0;
    }
    // Trait horizontal du cadre (effacé) : une suite CONTINUE de pixels sombres. La seule proportion de pixels sombres emportait
    // aussi le haut et le bas de gros chiffres serrés (« 335 » rogné se lisait « 445 »).
    dark.push(longest >= 0.7 * (x1 - x0) ? 0 : n);
  }
  let best: { y0: number; y1: number } | null = null;
  for (let y = 0; y < height; y++) {
    if (dark[y] === 0) continue;
    let e = y;
    while (e + 1 < height && dark[e + 1] > 0) e++;
    if (!best || e - y > best.y1 - best.y0) best = { y0: y, y1: e + 1 };
    y = e;
  }
  return best && best.y1 - best.y0 >= 12 ? best : null;
}

/**
 * Relit le cadre des deux gros nombres (« 212 | 46* ») : recadrage agrandi (×3, puis ×4), puis, SÉPARÉMENT, chaque
 * case délimitée par les traits verticaux du cadre — lecture d'une seule ligne (PSM 7), chiffres et astérisque seulement.
 * Sans traits repérés, lecture éparse (PSM 11) de tout le cadre. Les nombres sont replacés dans le repère de l'image.
 */
async function rereadFrame(
  w: { recognize: (c: HTMLCanvasElement, o?: object, p?: object) => Promise<{ data: { blocks?: unknown; text?: string; confidence?: number } }>; setParameters: (p: object) => Promise<unknown> },
  src: HTMLCanvasElement,
  box: { x0: number; y0: number; x1: number; y1: number; h: number }
): Promise<OcrWord[]> {
  const sx = Math.max(0, Math.floor(box.x0));
  const sy = Math.max(0, Math.floor(box.y0));
  const sw = Math.max(1, Math.min(src.width - sx, Math.ceil(box.x1 - sx)));
  const sh = Math.max(1, Math.min(src.height - sy, Math.ceil(box.y1 - sy)));
  const margin = 24;
  const back = (o: OcrWord, f: number, ox = 0, oy = 0): OcrWord => ({ ...o, x0: sx + (ox + o.x0 - margin) / f, x1: sx + (ox + o.x1 - margin) / f, y0: sy + (oy + o.y0 - margin) / f, y1: sy + (oy + o.y1 - margin) / f });
  const isNum = (o: OcrWord) => /^\d{1,3}\*?$/.test(o.text) && o.conf >= 40;
  const attempts: { words: OcrWord[]; consistent: boolean | null }[] = [];
  try {
    // Plusieurs échelles : si la lettre de classe lue à côté du cadre contredit la consommation lue, on relit à l'échelle suivante.
    for (const f of [3, 4, 5]) {
      const c = scaleRegionPadded(src, sx, sy, sw, sh, f, margin);
      // 1) cases séparées par les traits verticaux du cadre
      const rules = verticalRules(c, 2.2 * box.h * f);
      const edges = [0, ...rules, c.width];
      const cells: { x0: number; x1: number }[] = [];
      for (let k = 0; k + 1 < edges.length; k++) {
        const x0 = edges[k] + (k > 0 ? 4 : 0);
        const x1 = edges[k + 1] - (k < edges.length - 2 ? 4 : 0);
        if (x1 - x0 >= 2 * box.h * f) cells.push({ x0: Math.floor(x0), x1: Math.ceil(x1) });
      }
      if (rules.length >= 1 && cells.length >= 2) {
        await w.setParameters({ tessedit_char_whitelist: '0123456789*', tessedit_pageseg_mode: '7' as never });
        const found: OcrWord[] = [];
        for (const [k, cell] of cells.slice(0, 2).entries()) {
          const cc = document.createElement('canvas');
          cc.width = cell.x1 - cell.x0;
          cc.height = c.height;
          const cx = cc.getContext('2d');
          if (!cx) continue;
          cx.fillStyle = '#fff';
          cx.fillRect(0, 0, cc.width, cc.height);
          cx.drawImage(c, cell.x0, 0, cc.width, c.height, 0, 0, cc.width, c.height);
          // Ne garder que la ligne des gros chiffres : on efface les traits horizontaux du cadre puis on recadre sur la plus
          // haute bande de lignes sombres (les chiffres dominent l'unité écrite dessous).
          const band = digitBand(cx, cc.width, cc.height);
          if (!band) continue;
          const line = document.createElement('canvas');
          line.width = cc.width;
          line.height = band.y1 - band.y0 + 2 * margin;
          const lx = line.getContext('2d');
          if (!lx) continue;
          lx.fillStyle = '#fff';
          lx.fillRect(0, 0, line.width, line.height);
          lx.drawImage(cc, 0, band.y0, cc.width, band.y1 - band.y0, 0, margin, cc.width, band.y1 - band.y0);
          const cellTop = band.y0 - margin;
          eraseEdgeRules(lx, line.width, line.height);
          // Plusieurs lectures de la même ligne (agrandie, binarisée à deux seuils) et vote, comme pour les petites cases.
          const reads: { text: string; word: OcrWord }[] = [];
          for (const v of [line, binarizeAt(line, 110), binarizeAt(line, 160)]) {
            const { data } = await w.recognize(v, {}, { blocks: true });
            const ws = flatten(data.blocks as unknown as TessBlocks).map((o) => ({ ...o, text: o.text.replace(/[^0-9*]/g, '') })).filter(isNum);
            if (!ws.length) continue;
            const hMax = Math.max(...ws.map((o) => o.y1 - o.y0));
            const best = ws.filter((o) => o.y1 - o.y0 >= 0.7 * hMax).sort((a, b) => b.x1 - b.x0 - (a.x1 - a.x0))[0];
            reads.push({ text: best.text, word: best });
          }
          if (!reads.length) continue;
          const tally = new Map<string, { n: number; conf: number; word: OcrWord }>();
          for (const r of reads) {
            const key = r.text.replace(/\*/g, '');
            const e = tally.get(key) ?? { n: 0, conf: 0, word: r.word };
            tally.set(key, { n: e.n + 1, conf: e.conf + r.word.conf, word: r.text.includes('*') ? r.word : e.word });
          }
          const win = [...tally.entries()].sort((a, b) => b[1].n - a[1].n || b[1].conf - a[1].conf)[0][1];
          // Désaccord entre les lectures : la confiance est abaissée, la valeur restera « à vérifier ».
          found.push(back({ ...win.word, conf: win.n === reads.length ? Math.max(win.word.conf, 70) : 45, doubt: win.n !== reads.length }, f, cell.x0, cellTop));
          // Trait vertical du cadre, entre deux cases : sépare les deux nombres comme dans la page entière (« 212 | 46* »).
          const rightRule = rules.find((r) => r >= cell.x1 && r <= cell.x1 + 12);
          if (rightRule != null && k < 1) found.push({ text: '|', x0: sx + (rightRule - margin - 2) / f, x1: sx + (rightRule - margin + 2) / f, y0: found[found.length - 1].y0, y1: found[found.length - 1].y1, conf: 90 });
        }
        const numbers = found.filter((x) => x.text !== '|');
        if (numbers.length >= 2) {
          // Lettre de classe de la flèche (à droite du cadre) : contrôle de cohérence avec la consommation lue.
          const arrowCell = cells[2];
          const lastRule = rules[rules.length - 1];
          const span = ruleSpan(c, lastRule);
          const letter = arrowCell && span ? await readClassLetter(w, c, lastRule, c.width, span) : null;
          const conso = Number(numbers[0].text.replace(/\*/g, ''));
          const consistent = letter ? classOf('conso', conso) === letter.text : null;
          const words = letter ? [...found, back(letter, f)] : found;
          if (consistent !== false) return words;
          attempts.push({ words, consistent });
          continue;
        }
      }
      // 2) repli : lecture éparse de tout le cadre
      await w.setParameters({ tessedit_char_whitelist: '0123456789*', tessedit_pageseg_mode: '11' as never });
      const { data } = await w.recognize(c, {}, { blocks: true });
      const nums = flatten(data.blocks as unknown as TessBlocks).map((o) => ({ ...o, text: o.text.replace(/[^0-9*]/g, '') })).filter(isNum).map((o) => back(o, f));
      if (!nums.length) continue;
      const hMax = Math.max(...nums.map((o) => o.y1 - o.y0));
      const big = nums.filter((o) => o.y1 - o.y0 >= 0.7 * hMax).sort((a, b) => a.x0 - b.x0);
      if (big.length >= 2) return big;
    }
    // Aucune échelle ne donne une consommation compatible avec la lettre : on garde la première lecture, le parseur la marquera « à vérifier ».
    return attempts[0]?.words ?? [];
  } finally {
    await w.setParameters({ tessedit_char_whitelist: '', tessedit_pageseg_mode: '3' as never });
  }
}

/** Restes des traits verticaux du cadre sur les bords d'une case (colonnes presque entièrement sombres, dans les 15 % extérieurs) : effacés. */
function eraseEdgeRules(ctx: CanvasRenderingContext2D, width: number, height: number, margin = 24): void {
  const img = ctx.getImageData(0, 0, width, height);
  const dark = (x: number, y: number) => {
    const o = (y * width + x) * 4;
    return (img.data[o] + img.data[o + 1] + img.data[o + 2]) / 3 < 140;
  };
  const frac = (x: number) => {
    let n = 0;
    for (let y = margin; y < height - margin; y++) if (dark(x, y)) n++;
    return n / Math.max(1, height - 2 * margin);
  };
  const wipe = (x: number) => {
    for (let y = 0; y < height; y++) img.data.set([255, 255, 255, 255], (y * width + x) * 4);
  };
  const edge = Math.ceil(0.12 * width);
  // Trait = suite de colonnes sombres sur (presque) toute la hauteur, à moins de 12 % d'un bord, SÉPARÉE des chiffres par un blanc.
  for (const dir of [1, -1]) {
    const start = dir === 1 ? 0 : width - 1;
    let x = start;
    let run = 0;
    while (x >= 0 && x < width && Math.abs(x - start) < edge && frac(x) >= 0.9) {
      run++;
      x += dir;
    }
    if (run === 0) continue;
    let gap = true;
    for (let k = 0; k < 4; k++) {
      const gx = x + dir * k;
      if (gx >= 0 && gx < width && frac(gx) >= 0.3) gap = false;
    }
    if (!gap) continue;
    for (let k = 0; k < run; k++) wipe(start + dir * k);
  }
  ctx.putImageData(img, 0, 0);
}

/** Étendue verticale du trait vertical situé en `x` (plus longue suite de pixels sombres de cette colonne). */
function ruleSpan(c: HTMLCanvasElement, x: number): { y0: number; y1: number } | null {
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const xi = Math.min(c.width - 1, Math.max(0, Math.round(x)));
  const { data } = ctx.getImageData(xi, 0, 1, c.height);
  let best: { y0: number; y1: number } | null = null;
  for (let y = 0; y < c.height; y++) {
    if ((data[y * 4] + data[y * 4 + 1] + data[y * 4 + 2]) / 3 >= 110) continue;
    let e = y;
    while (e + 1 < c.height && (data[(e + 1) * 4] + data[(e + 1) * 4 + 1] + data[(e + 1) * 4 + 2]) / 3 < 110) e++;
    if (!best || e - y > best.y1 - best.y0) best = { y0: y, y1: e + 1 };
    y = e;
  }
  return best;
}

/**
 * Lettre de classe (A à G, blanche sur la flèche colorée à droite du cadre) : on isole les pixels plus clairs que la flèche
 * dans sa moitié gauche, en noir sur blanc, lus comme un caractère unique parmi A–G. Null si rien de net.
 */
async function readClassLetter(
  w: { recognize: (c: HTMLCanvasElement, o?: object, p?: object) => Promise<{ data: { text?: string; confidence?: number } }>; setParameters: (p: object) => Promise<unknown> },
  c: HTMLCanvasElement,
  x0: number,
  x1: number,
  rows: { y0: number; y1: number }
): Promise<OcrWord | null> {
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const left = Math.max(0, Math.floor(x0 + 6));
  const width = Math.max(1, Math.floor(x1 - left));
  const img = ctx.getImageData(left, 0, width, c.height);
  const luma = (o: number) => (img.data[o] * 0.299 + img.data[o + 1] * 0.587 + img.data[o + 2] * 0.114);
  // Boîte de la flèche : pixels ni blancs ni quasi blancs.
  let ax0 = width, ax1 = -1, ay0 = c.height, ay1 = -1;
  const colored: number[] = [];
  for (let y = Math.max(0, rows.y0 + 4); y < Math.min(c.height, rows.y1 - 4); y++) {
    for (let x = 0; x < width; x++) {
      const l = luma((y * width + x) * 4);
      if (l < 238) {
        if (x < ax0) ax0 = x;
        if (x > ax1) ax1 = x;
        if (y < ay0) ay0 = y;
        if (y > ay1) ay1 = y;
        colored.push(l);
      }
    }
  }
  if (ax1 < 0 || ay1 - ay0 < 20) return null;
  colored.sort((a, b) => a - b);
  const arrowLuma = colored[Math.floor(colored.length / 2)];
  const thr = (arrowLuma + 255) / 2;
  const rx0 = ax0 + 3;
  const rx1 = ax0 + Math.floor(0.45 * (ax1 - ax0));
  const ry0 = ay0 + 3;
  const ry1 = ay1 - 3;
  if (rx1 - rx0 < 10 || ry1 - ry0 < 10) return null;
  const margin = 24;
  const out = document.createElement('canvas');
  out.width = rx1 - rx0 + 2 * margin;
  out.height = ry1 - ry0 + 2 * margin;
  const ox = out.getContext('2d');
  if (!ox) return null;
  const odata = ox.createImageData(out.width, out.height);
  for (let i = 0; i < odata.data.length; i += 4) odata.data.set([255, 255, 255, 255], i);
  for (let y = ry0; y < ry1; y++) {
    for (let x = rx0; x < rx1; x++) {
      if (luma((y * width + x) * 4) > thr) {
        const o = ((y - ry0 + margin) * out.width + (x - rx0 + margin)) * 4;
        odata.data.set([0, 0, 0, 255], o);
      }
    }
  }
  ox.putImageData(odata, 0, 0);
  await w.setParameters({ tessedit_char_whitelist: 'ABCDEFG', tessedit_pageseg_mode: '10' as never });
  const { data } = await w.recognize(out);
  const t = (data.text ?? '').replace(/[^A-G]/g, '');
  if (t.length !== 1 || (data.confidence ?? 0) < 30) return null;
  // Boîte replacée dans le repère du cadre agrandi (les mots du cadre y sont ensuite ramenés par `back`).
  return { text: t, x0: left + rx0 + margin, x1: left + rx1 + margin, y0: ry0 + margin, y1: ry1 + margin, conf: Math.max(60, Math.round(data.confidence ?? 0)) };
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
  const c = scaleRegionPadded(src, sx, sy, sw, sh, scale, margin);
  return c;
}
