// Import par capture — analyse des mots reconnus par l'OCR (texte + boîtes).
// Fonction pure, sans dépendance au navigateur : testable sur des fixtures JSON.
//
// Principes : on s'ancre sur les UNITÉS (kWh/m²/an, kg CO₂/m²/an), le chiffre
// pouvant être à gauche de l'unité (même ligne) ou juste au-dessus ; en repli,
// deux gros chiffres côte à côte séparés par une barre verticale. En cas de
// doute on ne devine rien (null) : la valeur sera signalée sur le récap.
import type { CaptureField, ExtractedDpe, FieldDecision, OcrResult, OcrWord, ParseOutcome, ReadingCandidate, Reliability } from './types';
import { ExtractedDpeSchema, FIELDS } from './types';
import { isEnergieFinaleValide } from '@/lib/energie-finale';
import { pickSurface, readLieu, readTypeBien, STREET } from '@/lib/annonce-text';

// ---------- Plages de plausibilité (hors plage → null, sans erreur) ----------
export function plausible(field: CaptureField, v: number, today = new Date()): boolean {
  switch (field) {
    // Bornes tirées de la base ADEME (dpe03existant, 10,9 M d'appartements) : conso/m² p0,01 = 19 et p99,9 = 796 ;
    // GES/m² p99,9 = 159, p99,99 = 276. En dessous de 10 kWh/m²/an, c'est un « 1 » ou un « 3 » lu par erreur, pas un DPE.
    case 'consoKwh':
      return v >= 10 && v <= 800;
    case 'gesKg':
      return v >= 0 && v <= 200;
    case 'surface':
      return v >= 5 && v <= 500;
    case 'etage':
      return Number.isInteger(v) && v >= -1 && v <= 60;
    case 'anneeConstruction':
      return Number.isInteger(v) && v >= 1500 && v <= today.getFullYear();
    case 'arrondissement':
      return Number.isInteger(v) && v >= 1 && v <= 16;
    case 'energieFinaleKwh':
      return isEnergieFinaleValide(v);
    case 'nbNiveaux':
      return Number.isInteger(v) && v >= 1 && v <= 60;
    default:
      return false;
  }
}

function plausibleDate(iso: string, today = new Date()): boolean {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return false;
  const now = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return y >= 2006 && dt.getTime() <= now;
}

// ---------- Géométrie ----------
type W = OcrWord & { id: number; cx: number; cy: number; w: number; h: number };
const mk = (o: OcrWord, id: number): W => ({ ...o, id, cx: (o.x0 + o.x1) / 2, cy: (o.y0 + o.y1) / 2, w: o.x1 - o.x0, h: o.y1 - o.y0 });

/** Sépare les jetons collés autour d'une barre verticale ("148|32*"). */
function splitBars(words: OcrWord[]): OcrWord[] {
  const out: OcrWord[] = [];
  for (const w of words) {
    let t = w.text.trim();
    if (!t) continue;
    // « 161j24* » : la barre verticale lue comme j, I, l ou ! entre deux nombres est une barre.
    if (/^\d{1,3}[jIl!]\d{1,3}\*?$/.test(t)) t = t.replace(/[jIl!]/, '|');
    // « 2] » : le dernier chiffre de « 212 » lu avec le trait vertical du cadre collé (crochet, parenthèse) : chiffre + barre.
    let glued = false;
    if (/^\d{1,3}[\]\[)(]$/.test(t)) {
      t = t.slice(0, -1) + '|';
      glued = true;
    }
    // « 0| » : le dernier chiffre de « 310 » détaché et collé au trait du cadre (boîte à la hauteur du trait) : même cas.
    if (/^\d[|¦]$/.test(t)) glued = true;
    if (t.length > 1 && /\d[|¦]\d|[|¦]$|^[|¦]/.test(t)) {
      const total = t.length;
      let i = 0;
      for (const part of t.split(/([|¦])/)) {
        if (part === '') continue;
        const x0 = w.x0 + ((w.x1 - w.x0) * i) / total;
        const x1 = w.x0 + ((w.x1 - w.x0) * (i + part.length)) / total;
        out.push({ ...w, text: part, x0, x1, ...(glued && part !== '|' ? { barGlued: true } : {}) });
        i += part.length;
      }
    } else out.push({ ...w, text: t });
  }
  return mergeDigitFragments(out);
}

const hOf = (w: OcrWord) => w.y1 - w.y0;
const isDigitsOnly = (t: string) => /^\d{1,3}$/.test(t);
const isDigitsStar = (t: string) => /^\d{1,3}\*?$/.test(t);

/**
 * Gros chiffres coupés par l'OCR : l'encadré « 212 » sort parfois en « 2 » + « 12 » (ou « 21 » + « 2 »), deux mots de même
 * hauteur séparés d'un souffle. Le parseur ne gardait qu'un des morceaux (« 12 », « 21 ») : la valeur perdait un chiffre.
 * On recolle deux mots numériques de même rangée, de même hauteur, quasi contigus (écart < 0,35 × hauteur) quand ils
 * sont nettement plus hauts que le texte courant (≥ 1,4 × la médiane : badge, flèche de l'échelle) ; jamais au-delà
 * de 4 chiffres. Les petits caractères (« 1 180 € », « 12 30 ») ne sont pas touchés.
 */
function mergeDigitFragments(words: OcrWord[]): OcrWord[] {
  if (words.length < 2) return words;
  const hs = words.map(hOf).sort((a, b) => a - b);
  const med = hs[Math.floor(hs.length / 2)];
  const used = new Set<number>();
  const out: OcrWord[] = [];
  words.forEach((a, i) => {
    if (used.has(i)) return;
    let cur = a;
    // Chaîne : « 2 » + « 1 » + « 2 » → « 212 ».
    for (let guard = 0; guard < 3; guard++) {
      if (!isDigitsOnly(cur.text)) break;
      let bj = -1;
      words.forEach((b, j) => {
        if (j === i || used.has(j) || b === cur || !isDigitsStar(b.text)) return;
        // Un chiffre collé au trait du cadre a une boîte trop haute : sa hauteur est celle de son voisin.
        const ha = cur.barGlued && !b.barGlued ? hOf(b) : hOf(cur);
        const hb = b.barGlued && !cur.barGlued ? hOf(cur) : hOf(b);
        if (ha < 1.4 * med) return;
        const gap = b.x0 - cur.x1;
        if (gap < -0.1 * ha || gap >= 0.35 * Math.max(ha, hb)) return;
        const tol = cur.barGlued || b.barGlued ? 0.5 : 0.3;
        if (Math.abs((cur.y0 + cur.y1) / 2 - (b.y0 + b.y1) / 2) > tol * Math.max(ha, hb)) return;
        if (Math.min(ha, hb) < 0.8 * Math.max(ha, hb)) return;
        if ((cur.text + b.text).replace(/\*/g, '').length > 4) return;
        // Un trait (barre du cadre « 95 | 8* ») ou un autre mot entre les deux : ce sont deux nombres, jamais un seul.
        const between = words.some((m, k) => {
          if (m === cur || m === b || k === j) return false;
          const mx = (m.x0 + m.x1) / 2;
          return mx > cur.x1 - 0.1 * ha && mx < b.x0 + 0.1 * ha && m.y0 < cur.y1 && m.y1 > cur.y0;
        });
        if (between) return;
        if (bj < 0 || b.x0 < words[bj].x0) bj = j;
      });
      if (bj < 0) break;
      const b = words[bj];
      used.add(bj);
      // La boîte recollée reprend la hauteur du morceau non collé au trait.
      const ref = cur.barGlued && !b.barGlued ? b : cur;
      const { barGlued: _g, ...rest } = cur;
      cur = { ...rest, text: cur.text + b.text, x0: Math.min(cur.x0, b.x0), y0: ref.y0, x1: Math.max(cur.x1, b.x1), y1: ref.y1, conf: Math.min(cur.conf, b.conf), doubt: cur.doubt || b.doubt };
    }
    out.push(cur);
  });
  return out;
}

// ---------- Zone « DIAGNOSTIC DE PERFORMANCE ÉNERGÉTIQUE » ----------
// Sur une page d'annonce entière, la consommation et le GES ne se cherchent que sous le bandeau de ce titre (en capitales) :
// la carte, les prix et les caractéristiques contiennent des dizaines de nombres qui ne sont pas des DPE. Les chiffres du
// badge mesurent ~2,85 × la hauteur des mots du titre (capture réelle : 77 px pour 27 px) : c'est l'ÉCHELLE MESURÉE, qui
// dit si l'image est assez grande pour lire les chiffres (cible 40 px) sans dépendre de la taille du fichier.
export type DiagnosticZone = { x0: number; y0: number; x1: number; y1: number; headingH: number; digitH: number };
export const GES_RATIO_MIN = 0.009;
export const GES_RATIO_MAX = 0.33;
export const DIGIT_TO_HEADING = 2.85;
const ZONE_END = /montant estime|services partenaires|a propos|besoin de|prix moyens|obtenir un devis/;
const isUpperWord = (t: string) => /[A-ZÉÈÀ]/.test(t) && t === t.toUpperCase();

export function findDiagnosticZone(words: W[]): DiagnosticZone | null {
  for (const ln of groupLines(words)) {
    const caps = ln.filter((w) => isUpperWord(w.text));
    const key = caps.filter((w) => /^(diagn|perform|.?nerg.?tique|.?nergetique)/.test(norm(w.text)));
    const t = key.map((w) => norm(w.text)).join(' ');
    if (!(/diagn/.test(t) && /perform/.test(t) && /nerg/.test(t))) continue;
    const first = Math.min(...key.map((w) => w.x0));
    const row = caps.filter((w) => w.x0 >= first - 2);
    const hs = key.map((w) => w.h).sort((a, b) => a - b); // les mots du titre (pas « DE », dont la boîte est plus basse)
    const H = hs[Math.floor((hs.length - 1) / 4)]; // 1er quartile : les boîtes trop hautes (mots fusionnés) ne gonflent pas l'échelle
    const y0 = Math.min(...row.map((w) => w.y0)) - 0.5 * H;
    const hy1 = Math.max(...row.map((w) => w.y1));
    const x0 = first - 1.5 * H;
    const below = groupLines(words.filter((w) => w.x1 >= x0 && w.y0 > hy1))
      .map((l) => ({ y: Math.min(...l.map((w) => w.y0)), t: norm(l.map((w) => w.text).join(' ')) }))
      .find((l) => ZONE_END.test(l.t));
    const y1 = below ? below.y - 2 : hy1 + 16 * H;
    return { x0, y0, x1: Infinity, y1, headingH: H, digitH: DIGIT_TO_HEADING * H };
  }
  return null;
}
const inZone = (w: { x0: number; x1: number; y0: number; y1: number }, z: DiagnosticZone) => w.x0 >= z.x0 - 1 && w.y0 >= z.y0 && w.y1 <= z.y1 + 1;

/** Zone du diagnostic d'un résultat OCR (coordonnées de l'image lue), pour le lecteur. */
export function diagnosticZoneOf(ocr: OcrResult): DiagnosticZone | null {
  return findDiagnosticZone(splitBars(ocr.words).map(mk));
}

/** Mots que le parseur utilise pour la consommation / le GES : ceux de la zone du diagnostic s'il y en a une, sinon tous. */
function scopeWords(all: W[]): { zone: DiagnosticZone | null; words: W[] } {
  const zone = findDiagnosticZone(all);
  return { zone, words: zone ? all.filter((w) => inZone(w, zone)) : all };
}

function groupLines(words: W[]): W[][] {
  const sorted = [...words].sort((a, b) => a.cy - b.cy);
  const lines: { cy: number; h: number; ws: W[] }[] = [];
  for (const w of sorted) {
    const l = lines.find((ln) => Math.abs(ln.cy - w.cy) < 0.5 * Math.min(ln.h, w.h));
    if (l) {
      l.ws.push(w);
      l.cy = l.ws.reduce((s, x) => s + x.cy, 0) / l.ws.length;
      l.h = Math.max(l.h, w.h);
    } else lines.push({ cy: w.cy, h: w.h, ws: [w] });
  }
  return lines.sort((a, b) => a.cy - b.cy).map((l) => l.ws.sort((a, b) => a.x0 - b.x0));
}

// ---------- Normalisation texte ----------
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const toNum = (s: string) => parseFloat(s.replace(/\s/g, '').replace(/,/g, '.'));

// ---------- Jetons numériques ----------
// Les caractères parasites collés au chiffre (trait de la case, crochet,
// parenthèse, degré, astérisque) sont retirés AVANT de décider si c'est un nombre.
const EDGE_LEFT = /^[|¦\[\](){}!'"`´‘’“”.,:;_~°*]+/;
const EDGE_RIGHT = /[|¦\[\](){}!'"`´‘’“”.,:;_~°*]+$/;
const BAR_RE = /^[|¦Il!\]\[]$/;

type Cleaned = { value: number; digits: string; star: boolean };
export function cleanNumber(text: string): Cleaned | null {
  const star = text.includes('*');
  const t = text.replace(EDGE_LEFT, '').replace(EDGE_RIGHT, '');
  const m = t.match(/^(\d{1,4}(?:[.,]\d{1,2})?)$/);
  if (!m) return null;
  const value = toNum(m[1]);
  return Number.isNaN(value) ? null : { value, digits: m[1], star };
}

type Num = { id: number; text: string; value: number; star: boolean; conf: number; doubt: boolean; unread: boolean; x0: number; y0: number; x1: number; y1: number; h: number; cx: number; cy: number };

// Ligne de l'énergie finale : « (énergie finale) » éventuellement abîmé (« frale », « fre, »), mais jamais « énergie primaire ».
function isFinaleLine(ln: W[]): boolean {
  const t = norm(ln.map((w) => w.text).join(' '));
  return /final|f.{0,2}nale|\(\s*energie\b/.test(t) && !/prim/.test(t);
}

/** Nombres exploitables ; écarte les milliers (« 7 415 »), les montants (« 154 € ») et les doublons parasites. */
function numberTokens(lines: W[][]): Num[] {
  const out: Num[] = [];
  for (const ln of lines) {
    // La ligne « 131 kWh/m².an (énergie finale) » porte l'énergie finale par m², jamais la consommation ni le GES.
    if (isFinaleLine(ln)) continue;
    const info = ln.map((w) => ({ w, c: cleanNumber(w.text) }));
    for (let i = 0; i < ln.length; i++) {
      const { w, c } = info[i];
      if (!c) continue;
      const next = ln[i + 1];
      if (next && next.x0 - w.x1 < 1.5 * w.h && /^(€|eur)/i.test(next.text)) continue; // montant
      if (/€$/.test(w.text)) continue;
      const prev = info[i - 1];
      const nextI = info[i + 1];
      // Indice de l'unité : le « 2 » de « CO₂ » ou de « m² » lu comme un chiffre à part n'est jamais une valeur.
      if (c.digits.length === 1 && !c.star) {
        const before = ln[i - 1];
        const after = ln[i + 1];
        if (before && /(?:co|m|kg|kwh)[.,]?$/i.test(before.text) && !/\d/.test(before.text) && w.x0 - before.x1 < 0.6 * Math.max(w.h, before.h)) continue;
        if (after && /^[/.]m/i.test(after.text) && after.x0 - w.x1 < 0.6 * Math.max(w.h, after.h) && w.h < 0.9 * (before?.h ?? after.h)) continue;
      }
      // milliers : « 7 415 » = 7415, jamais 415 ; le premier groupe est exclu aussi
      if (prev?.c && prev.c.digits.length <= 2 && !prev.c.digits.includes('.') && !prev.c.digits.includes(',') && c.digits.length === 3 && w.x0 - prev.w.x1 < 0.8 * w.h) continue;
      if (nextI?.c && c.digits.length <= 2 && nextI.c.digits.length === 3 && nextI.w.x0 - w.x1 < 0.8 * w.h) continue;
      out.push({ id: w.id, text: w.text, value: c.value, star: c.star, conf: w.conf, doubt: !!w.doubt, unread: !!w.unread, x0: w.x0, y0: w.y0, x1: w.x1, y1: w.y1, h: w.h, cx: w.cx, cy: w.cy });
    }
  }
  return out;
}

// ---------- Ancres d'unités ----------
// Reconnaissance tolérante (unités déformées par l'OCR) ET stricte : une unité
// kg/CO₂ ne devient jamais une consommation, et inversement. `strict` = forme
// canonique reconnue ; sinon (similarité seulement) la valeur sera « à vérifier ».
type Anchor = {
  kind: 'conso' | 'ges';
  strict: boolean;
  conf: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  h: number;
  embedded?: { value: number };
};

const KWH_LOOSE = /^[\d.,*(\[|]*k[wvyu][hn]/;
const KG_LOOSE = /^[\d.,*(\[|]*k[gqea9]\s*(?:c[o0]|\/?\s*m)/;
// Forme canonique, à un caractère près pour le « ² » (souvent mal lu : m?, m*, m').
const KWH_STRICT = /k[wv]h\s*\/\s*m.?\s*[/.]\s*an/;
const KG_STRICT = /k[gq]\s*(?:eq\.?\s*)?co.?\s*\/\s*m.?\s*[/.]\s*an/;

function findAnchors(lines: W[][], words: W[]): Anchor[] {
  const anchors: Anchor[] = [];
  const finale = words.filter((w) => /final/.test(norm(w.text)));
  for (const ln of lines) {
    for (let i = 0; i < ln.length; i++) {
      const w = ln[i];
      const t = norm(w.text);
      let kind: 'conso' | 'ges' | null = null;
      // Le test « kg … co » est fait sur le contexte fusionné plus bas : ici seulement le début de mot.
      if (KWH_LOOSE.test(t)) kind = 'conso';
      else if (/^[\d.,*(\[|]*k[gqea9]/.test(t)) kind = 'ges';
      if (!kind) continue;
      // Fusionne avec les mots voisins de l'unité ("kg" "CO₂/m²/an").
      let x1 = w.x1;
      let y0 = w.y0;
      let y1 = w.y1;
      let ctx = t;
      let confSum = w.conf;
      let n = 1;
      let j = i + 1;
      // On s'arrête à une barre ou au début d'une autre unité (« Kwh/m².an | kg CO₂/m².an » = deux ancres).
      while (j < ln.length && ln[j].x0 - x1 < 2.5 * w.h && j <= i + 3 && !BAR_RE.test(ln[j].text) && !KWH_LOOSE.test(norm(ln[j].text)) && !(kind === 'conso' && /^[\d.,*(\[|]*k[gqea9]/.test(norm(ln[j].text)))) {
        ctx += ' ' + norm(ln[j].text);
        x1 = Math.max(x1, ln[j].x1);
        y0 = Math.min(y0, ln[j].y0);
        y1 = Math.max(y1, ln[j].y1);
        confSum += ln[j].conf;
        n++;
        j++;
      }
      const skipTo = j - 1;
      if (kind === 'ges' && !KG_LOOSE.test(ctx)) {
        i = skipTo; // « kg » isolé (poids…) : pas une ancre GES
        continue;
      }
      // Total annuel ("7 415 kWh/an", "kg CO2/an") : pas une valeur au m².
      const after = kind === 'conso' ? ctx.replace(/^.*?k[wvyu][hn]/, '') : ctx.replace(/^.*?c[o0][₂2zy,]?/, '');
      if (/^\s*(ep|ef)?\s*\/\s*an\b/.test(after)) {
        i = skipTo;
        continue;
      }
      // « énergie finale » (même ligne ou juste à côté) : pas la consommation primaire.
      if (kind === 'conso' && finale.some((f) => Math.abs(f.cy - (y0 + y1) / 2) < 0.7 * Math.max(w.h, f.h) && f.x1 > w.x0 - 25 * w.h && f.x0 < x1 + 25 * w.h)) {
        i = skipTo;
        continue;
      }
      const emb = w.text.match(/^(\d{1,4}(?:[.,]\d+)?)\s*\*?\s*k[wvgq9]/i);
      const strict = kind === 'conso' ? KWH_STRICT.test(ctx) : KG_STRICT.test(ctx);
      anchors.push({
        kind,
        strict,
        conf: confSum / n,
        x0: w.x0,
        y0,
        x1,
        y1,
        h: Math.max(w.h, 1),
        embedded: emb ? { value: toNum(emb[1]) } : undefined,
      });
      i = skipTo;
    }
  }
  return anchors;
}

// ---------- Rattachement chiffre ↔ unité ----------
type Cand = { a: number; n: number; score: number; how: 'gauche' | 'dessus' };

function candidatesFor(ai: number, a: Anchor, nums: Num[], field: 'consoKwh' | 'gesKg', onlyPlausible = true): Cand[] {
  const out: Cand[] = [];
  nums.forEach((n, ni) => {
    if (onlyPlausible && !plausible(field, n.value)) return;
    // 1) à gauche, même ligne
    const vOverlap = Math.min(n.y1, a.y1) - Math.max(n.y0, a.y0);
    const minH = Math.min(n.h, a.y1 - a.y0);
    if (vOverlap > 0.35 * minH) {
      const gap = a.x0 - n.x1;
      if (gap > -0.5 * n.h && gap < 4 * Math.max(n.h, 1)) {
        out.push({ a: ai, n: ni, score: Math.max(gap, 0) / Math.max(n.h, 1), how: 'gauche' });
        return;
      }
    }
    // 2) juste au-dessus, aligné horizontalement
    const hOverlap = Math.min(n.x1, a.x1) - Math.max(n.x0, a.x0);
    const gapV = a.y0 - n.y1;
    if (hOverlap > 0 && gapV > -0.3 * n.h && gapV < 2.5 * n.h) {
      const offset = Math.abs(n.cx - (a.x0 + a.x1) / 2) / Math.max(a.x1 - a.x0, n.x1 - n.x0, 1);
      out.push({ a: ai, n: ni, score: Math.max(gapV, 0) / Math.max(n.h, 1) + offset, how: 'dessus' });
    }
  });
  return out;
}

// ---------- Deux gros nombres côte à côte (un même encadré) ----------
type Pair = { a: Num; b: Num; size: number };

function medianHeight(words: W[]): number {
  const hs = words.map((w) => w.h).sort((x, y) => x - y);
  return hs[Math.floor(hs.length / 2)] ?? 0;
}

/**
 * Un « gros » chiffre dépasse la médiane des hauteurs de mots d'au moins ce facteur. 1,25 (et non 1,4) : sur une petite
 * capture agrandie, le texte courant est lui-même grand (médiane haute) et les chiffres des badges ne le dépassent que
 * de ~1,3 ; deux nombres de même taille, côte à côte, restent un couple consommation / GES.
 */
const BIG_PAIR_FACTOR = 1.25;

/** Premier = consommation, second = GES (barre verticale facultative, astérisque ignoré). */
function bigPairs(lines: W[][], nums: Num[], med: number): Pair[] {
  const byId = new Map(nums.map((n) => [n.id, n]));
  const out: Pair[] = [];
  for (const ln of lines) {
    for (let i = 0; i < ln.length; i++) {
      const a = byId.get(ln[i].id);
      if (!a) continue;
      let j = i + 1;
      if (ln[j] && BAR_RE.test(ln[j].text)) j++;
      const b = ln[j] ? byId.get(ln[j].id) : undefined;
      if (!b) continue;
      if (Math.min(a.h, b.h) < BIG_PAIR_FACTOR * med) continue; // « gros » chiffres seulement
      if (b.x0 - a.x1 > 6 * a.h) continue;
      if (!plausible('consoKwh', a.value) || !plausible('gesKg', b.value) || a.value <= b.value) continue;
      out.push({ a, b, size: Math.min(a.h, b.h) });
    }
  }
  return out.sort((x, y) => y.size - x.size);
}

// ---------- Relecture numérique ciblée (à faire par le lecteur OCR) ----------
export type RereadTarget = { id: number; x0: number; y0: number; x1: number; y1: number; h: number; text: string };

/**
 * Boîtes numériques à relire (recadrées, agrandies, liste blanche de chiffres) :
 * celles rattachables à une unité (valeur plausible ou non, ex. « 2 » coupé),
 * et les gros nombres (encadrés conso / GES). Plafonné pour rester rapide.
 */
export function findRereadTargets(ocr: OcrResult): RereadTarget[] {
  const { words } = scopeWords(splitBars(ocr.words).map(mk));
  const lines = groupLines(words);
  const nums = numberTokens(lines);
  const anchors = findAnchors(lines, words);
  const med = medianHeight(words);
  const ids = new Set<number>();
  anchors.forEach((a, ai) => {
    for (const field of ['consoKwh', 'gesKg'] as const) {
      if ((a.kind === 'conso') !== (field === 'consoKwh')) continue;
      for (const c of candidatesFor(ai, a, nums, field, false)) ids.add(nums[c.n].id);
    }
  });
  for (const n of nums) if (n.h >= 1.4 * med) ids.add(n.id);
  return nums
    .filter((n) => ids.has(n.id))
    .sort((x, y) => y.h - x.h)
    .slice(0, 8)
    .map((n) => {
      // Exclut du recadrage les caractères parasites (astérisque, trait, crochet…) collés au chiffre :
      // la liste blanche les lirait sinon comme un chiffre (« 32* » → « 327 »).
      // Largeurs relatives : un chiffre vaut 1, un astérisque ou un trait ~0,45 (sans cela « 46* » perdait son « 6 » au recadrage).
      const wOf = (t: string) => [...t].reduce((a, ch) => a + (/\d/.test(ch) ? 1 : 0.45), 0);
      const total = wOf(n.text) || 1;
      const leftTxt = n.text.length - n.text.replace(EDGE_LEFT, '').length;
      const rightTxt = n.text.length - n.text.replace(EDGE_RIGHT, '').length;
      const left = wOf(n.text.slice(0, leftTxt));
      const right = wOf(n.text.slice(n.text.length - rightTxt));
      const w = n.x1 - n.x0;
      return { id: n.id, x0: n.x0 + (w * left) / total, y0: n.y0, x1: n.x1 - (w * right) / total, y1: n.y1, h: n.h, text: n.text };
    });
}

/**
 * Relecture « chiffres seulement » d'un nombre suivi d'un renvoi (« 8* ») : la liste blanche lit parfois le renvoi comme un
 * chiffre (« 87 »). Vrai quand le texte d'origine finit par un marqueur de note collé et que la relecture n'ajoute à ses
 * chiffres qu'un seul chiffre en plus : ce chiffre est alors le marqueur, pas une valeur.
 */
export function noteMarkerRead(origText: string, reread: string): boolean {
  const m = /^(\d{1,3})[*×xX+¹]$/.exec(origText.trim());
  return !!m && reread.length === m[1].length + 1 && reread.startsWith(m[1]);
}

/**
 * Cadre des deux gros nombres (« 212 | 46* ») du DPE après 2021 : la zone sous le titre « Performance énergétique »,
 * sur la hauteur de ~8 lignes de titre. Sert à relire ce cadre seul (agrandi, chiffres seulement) quand la lecture de la
 * page entière n'y a trouvé aucun nombre. Null si le titre n'est pas lu.
 */
export function findNumberFrameBox(ocr: OcrResult): { x0: number; y0: number; x1: number; y1: number; h: number } | null {
  const words = splitBars(ocr.words).map(mk);
  for (const ln of groupLines(words)) {
    for (let i = 0; i < ln.length - 1; i++) {
      if (/^perf/.test(norm(ln[i].text)) && /^e?nerg/.test(norm(ln[i + 1].text))) {
        const a = ln[i];
        const b = ln[i + 1];
        const hh = Math.max(a.h, b.h);
        const x0 = Math.max(0, a.x0 - 0.5 * hh);
        return { x0, y0: Math.max(0, Math.min(a.y1, b.y1) - 0.2 * hh), x1: Math.min(ocr.width, x0 + 1.15 * (b.x1 - a.x0) + hh), y1: Math.min(ocr.height, Math.max(a.y1, b.y1) + 7.5 * hh), h: hh };
      }
    }
  }
  return null;
}

/**
 * Intègre les nombres relus dans le cadre « consommation | GES » : tout ce que la page entière avait lu dans la rangée des
 * gros chiffres (« s », « [= », « 05 », « 5| ») n'était que du bruit et disparaît, pour ne laisser aucun doublon ; la lettre
 * de classe et les traits relus s'ajoutent. Sans nombre relu, l'OCR est rendu tel quel.
 */
export function withFrameWords(ocr: OcrResult, extra: OcrWord[]): OcrResult {
  const nums = extra.filter((x) => /\d/.test(x.text));
  if (!nums.length) return ocr;
  const zx0 = Math.min(...nums.map((x) => x.x0));
  const zx1 = Math.max(...nums.map((x) => x.x1));
  const zy0 = Math.min(...nums.map((x) => x.y0));
  const zy1 = Math.max(...nums.map((x) => x.y1));
  const hh = zy1 - zy0;
  const kept = ocr.words.filter((x) => {
    const cx = (x.x0 + x.x1) / 2;
    const cy = (x.y0 + x.y1) / 2;
    return !(cx >= zx0 - 0.3 * hh && cx <= zx1 + 0.3 * hh && cy >= zy0 - 0.3 * hh && cy <= zy1 + 0.3 * hh);
  });
  return { ...ocr, words: [...kept, ...extra] };
}

/** Remplace le texte de mots relus (même indices que `normalizeWords`). */
export function applyRereads(ocr: OcrResult, rereads: Record<number, { text?: string; conf?: number; doubt?: boolean; unread?: boolean }>): OcrResult {
  const words = splitBars(ocr.words).map((w, i) => {
    const r = rereads[i];
    if (!r) return w;
    return { ...w, text: r.text ?? w.text, conf: r.conf ?? w.conf, doubt: r.doubt ?? w.doubt, unread: r.unread ?? w.unread };
  });
  return { ...ocr, words };
}

/** Jetons tels que le parseur les voit (barres séparées) : les identifiants de `findRereadTargets` s'y rapportent. */
export function normalizeWords(ocr: OcrResult): OcrResult {
  return { ...ocr, words: splitBars(ocr.words) };
}

// ---------- Champs textuels ----------
const MOIS: Record<string, number> = {
  janvier: 1, fevrier: 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7, aout: 8, septembre: 9, octobre: 10, novembre: 11, decembre: 12,
};

function lineText(ln: W[]) {
  return ln.map((w) => w.text).join(' ');
}

function parseSurface(lines: W[][]): { v: number | null; why: string } {
  const cands: { v: number; h: number }[] = [];
  for (const ln of lines) {
    const t = norm(lineText(ln));
    if (/kwh|kg\s*co|\/\s*an|terrain|jardin|balcon|terrasse|cave|parking|garage|loggia/.test(t)) continue;
    const re = /(\d{1,3}(?:[.,]\d{1,2})?)\s*m\s*[²2°º?³*]/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(t))) {
      const after = t.slice(m.index + m[0].length, m.index + m[0].length + 6);
      if (/^\s*[./]\s*an/.test(after) || /^\s*\/\s*m/.test(after)) continue;
      const v = toNum(m[1]);
      if (!plausible('surface', v)) continue;
      cands.push({ v, h: Math.max(...ln.map((w) => w.h)) });
    }
  }
  const pick = pickSurface(cands.map((c) => c.v));
  if (!pick) return { v: null, why: 'aucun « NN m² » plausible' };
  if (pick.decimal) return { v: pick.v, why: `valeur décimale (${pick.v} m²), le titre l'arrondit (${cands[0].v} m²)` };
  return { v: pick.v, why: cands.length > 1 ? `premier de ${cands.length} « m² » (haut de page)` : 'nombre + « m² »' };
}

/**
 * Nombre d'étages de l'immeuble (le « 4 » de « 3e étage sur 4 ») :
 *  - « Étage 5/6 », « Étage : 5 sur 6 », « 3e étage sur 4 » → 6, 6, 4, lu (« ancre ») ;
 *  - « 4e étage (sur 10) » → 10, « à vérifier » (« repli ») : la formule n'est pas explicite sur ce qu'elle compte ;
 *  - jamais inférieur à l'étage lu (incohérent : ignoré).
 * Les lignes « nombre d'étages … » / « immeuble de … » ne sont pas des mentions d'étage de l'annonce (ignorées, comme pour l'étage).
 */
function parseNiveaux(lines: W[][], etage: number | null): { v: number | null; why: string; rel: Reliability } {
  const strong: { v: number; src: string }[] = [];
  const weak: { v: number; src: string }[] = [];
  const ok = (n: number, floor: number | null) => plausible('nbNiveaux', n) && (floor == null || n >= floor);
  for (const ln of lines) {
    const t = norm(lineText(ln));
    if (/nombre d'?etages?|etages? au total|immeuble de/.test(t)) continue;
    let m = t.match(/\betage\s*:?\s*(\d{1,2})\s*(?:\/|sur)\s*(\d{1,2})\b/);
    if (m && ok(Number(m[2]), Number(m[1]))) strong.push({ v: Number(m[2]), src: `« Étage ${m[1]}/${m[2]} »` });
    m = t.match(/\b(\d{1,2})\s*(?:er|e|eme)\s+etage\s*(\()?\s*sur\s*(\d{1,2})\s*\)?/);
    if (m && ok(Number(m[3]), Number(m[1]))) {
      // « 3e étage sur 4 » : formule explicite, lue ; « 4e étage (sur 10) » : ce que compte « sur N » n'est pas précisé, à vérifier.
      if (m[2]) weak.push({ v: Number(m[3]), src: `« ${m[1]}e étage (sur ${m[3]}) »` });
      else strong.push({ v: Number(m[3]), src: `« ${m[1]}e étage sur ${m[3]} »` });
    } else {
      // « (sur 10) » seul sur la ligne (coupé de « 4e étage » par la mise en page) : accepté seulement si un étage a été lu.
      m = t.match(/^\(\s*sur\s*(\d{1,2})\s*\)$/);
      if (m && etage != null && ok(Number(m[1]), etage)) weak.push({ v: Number(m[1]), src: `« (sur ${m[1]}) » isolé` });
    }
  }
  if (strong.length) return { v: strong[0].v, why: `${strong[0].src}${strong.some((s) => s.v !== strong[0].v) ? ' (autres valeurs ignorées)' : ''}`, rel: 'ancre' };
  if (weak.length) return { v: weak[0].v, why: `${weak[0].src} : à vérifier (ce que compte « sur N » n'est pas précisé)`, rel: 'repli' };
  return { v: null, why: 'aucun nombre de niveaux', rel: 'absent' };
}

function parseEtage(lines: W[][]): { v: number | null; why: string } {
  for (const ln of lines) {
    const t = norm(lineText(ln));
    if (/nombre d'?etages?|etages? au total|immeuble de/.test(t)) continue;
    let m = t.match(/\betage\s*:?\s*(\d{1,2})\s*(?:\/|sur)\s*\d{1,2}/);
    if (m && plausible('etage', Number(m[1]))) return { v: Number(m[1]), why: `« Étage ${m[1]}/N »` };
    m = t.match(/\b(\d{1,2})\s*(?:er|e|eme)\s+etage\b/);
    if (m && plausible('etage', Number(m[1]))) return { v: Number(m[1]), why: `« ${m[1]}e étage »` };
    if (/rez[- ]?de[- ]?chaussee|\brdc\b/.test(t)) return { v: 0, why: '« Rez-de-chaussée »' };
    m = t.match(/\betage\s*:?\s*(\d{1,2})\b/);
    if (m && plausible('etage', Number(m[1]))) return { v: Number(m[1]), why: `« Étage ${m[1]} »` };
  }
  return { v: null, why: 'aucune mention d’étage' };
}

function parseAnnee(lines: W[][]): { v: number | null; why: string } {
  const all = norm(lines.map(lineText).join('\n'));
  const m = all.match(/construit(?:e)?\s+en\s+(\d{4})|annee\s+de\s+construction\s*:?\s*(\d{4})|date\s+de\s+construction\s*:?\s*(\d{4})/);
  if (m) {
    const v = Number(m[1] ?? m[2] ?? m[3]);
    if (plausible('anneeConstruction', v)) return { v, why: `« construit en ${v} »` };
    return { v: null, why: `année ${v} hors plage` };
  }
  return { v: null, why: 'aucune mention d’année de construction' };
}

// Cellule de tableau sur deux lignes (« Date de réalisation du DPE : 24 septembre » / « 2026 ») : l'année est le mot « 20xx »
// juste en dessous du mois, dans la colonne de l'étiquette. Renvoie la date complète ou, si l'année n'est pas lue, `missingYear`.
const DATE_LABEL_WORD = /^(realisation|etablissement)/; // jamais « réalisé » : « Diagnostic réalisé après le 1er juillet 2021 » est la date de la réforme
function dateOnTwoLines(words: W[]): { day: number; month: number; year: number | null; label: W; monthWord: W } | null {
  for (const label of words.filter((w) => DATE_LABEL_WORD.test(norm(w.text)))) {
    const row = words.filter((w) => Math.abs(w.cy - label.cy) < 0.8 * label.h && w.x0 >= label.x0).sort((a, b) => a.x0 - b.x0);
    const mi = row.findIndex((w) => MOIS[norm(w.text).replace(/[^a-z]/g, '')] != null);
    if (mi < 1 || mi - 1 < 0) continue;
    const dayW = row[mi - 1];
    const day = Number(dayW.text.replace(/\D/g, ''));
    if (!(day >= 1 && day <= 31) || row[mi].x0 - dayW.x1 > 2 * label.h) continue;
    const mw = row[mi];
    const sameLine = row.slice(mi + 1).find((w) => /^(19|20)\d{2}$/.test(w.text.replace(/[^0-9]/g, '')) && w.x0 - mw.x1 < 3 * label.h);
    const below = words.find((w) => /^(19|20)\d{2}$/.test(w.text) && w.y0 > mw.cy && w.y0 - mw.y1 < 3 * label.h && w.x0 >= label.x0 - 8 * label.h && w.x1 <= mw.x1 + 6 * label.h);
    const yw = sameLine ?? below;
    return { day, month: MOIS[norm(mw.text).replace(/[^a-z]/g, '')], year: yw ? Number(yw.text.replace(/\D/g, '')) : null, label, monthWord: mw };
  }
  return null;
}

/** Boîte (repère du mot) où relire l'année d'une date « 24 septembre » dont la ligne suivante n'a pas été lue ; null sinon. */
export function findDateRereadBox(ocr: OcrResult): { x0: number; y0: number; x1: number; y1: number } | null {
  const words = splitBars(ocr.words).map(mk);
  const d = dateOnTwoLines(words);
  if (!d || d.year != null) return null;
  const h = d.label.h;
  return { x0: Math.max(0, d.label.x0 - 8 * h), y0: d.label.y0 - 0.5 * h, x1: d.monthWord.x1 + 6 * h, y1: d.monthWord.y1 + 3 * h };
}

function parseDate(lines: W[][], words: W[] = lines.flat()): { v: string | null; why: string } {
  const all = norm(lines.map(lineText).join('\n'));
  const label = '(?:date\\s+(?:de\\s+)?(?:realisation|etablissement|validite)\\s*(?:du\\s+)?(?:dpe|diagnostic)?|dpe\\s+realise\\s+le|realise\\s+le|etabli\\s+le)';
  let m = all.match(new RegExp(label + '[\\s:]*(\\d{1,2})\\s+([a-z]+)\\s+(\\d{4})'));
  if (m && MOIS[m[2]]) {
    const iso = `${m[3]}-${String(MOIS[m[2]]).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    return plausibleDate(iso) ? { v: iso, why: `« ${m[1]} ${m[2]} ${m[3]} »` } : { v: null, why: `date ${iso} hors plage` };
  }
  m = all.match(new RegExp(label + '[\\s:]*(\\d{1,2})[/.-](\\d{1,2})[/.-](\\d{4})'));
  if (m) {
    const iso = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    return plausibleDate(iso) ? { v: iso, why: `« ${m[0].slice(-10)} »` } : { v: null, why: `date ${iso} hors plage` };
  }
  const two = dateOnTwoLines(words);
  if (two?.year != null) {
    const iso = `${two.year}-${String(two.month).padStart(2, '0')}-${String(two.day).padStart(2, '0')}`;
    return plausibleDate(iso) ? { v: iso, why: `« ${two.day} ${two.monthWord.text} ${two.year} » (cellule sur deux lignes)` } : { v: null, why: `date ${iso} hors plage` };
  }
  if (two) return { v: null, why: `« ${two.day} ${two.monthWord.text} » lu mais l’année n’est pas lue` };
  return { v: null, why: 'aucune date de réalisation du DPE' };
}

/**
 * Lieu (code postal) : « 13004 Marseille 4e », « Paris 20e »… ; voir lib/annonce-text.ts.
 * Adresses postales (pied de page de l'agence : « 71 boulevard … - 75012 PARIS ») : l'OCR coupe souvent la ligne en
 * plusieurs morceaux, le mot « boulevard » n'est alors plus sur la même ligne que le code. On écarte donc tout mot situé
 * près (en hauteur et en largeur) d'un mot de voie, avant de relire les lignes.
 */
function parseLieu(words: W[]) {
  const streets = words.filter((w) => STREET.test(norm(w.text.replace(/[^\p{L}.]/gu, ''))));
  // Même rangée (écart vertical < 0,6 hauteur de caractère) ; le code suit sa rue (jusqu'à ~45 hauteurs à droite du mot de voie).
  const near = (w: W) =>
    streets.some((s) => {
      const h = Math.max(s.h, w.h);
      return Math.abs(s.cy - w.cy) <= 0.6 * h && w.cx - s.cx <= 45 * h && s.cx - w.cx <= 12 * h;
    });
  return readLieu(groupLines(words.filter((w) => !near(w))).map(lineText));
}

// ---------- Panneaux, recoupement des occurrences, cohérence de classe ----------
// Bornes hautes des classes A→F (G au-delà) du DPE actuel.
const CLASS_UPPER: Record<'conso' | 'ges', number[]> = { conso: [70, 110, 180, 250, 330, 420], ges: [6, 11, 30, 50, 70, 100] };
const CLASS_LETTERS = 'ABCDEFG';

export function classOf(kind: 'conso' | 'ges', v: number): string {
  const i = CLASS_UPPER[kind].findIndex((u) => v <= u);
  return CLASS_LETTERS[i === -1 ? 6 : i];
}

type CrossIn = { zoneHeadingH?: number; words: W[]; nums: Num[]; readings: Record<'conso' | 'ges', { value: number; n?: Num; src: string; conf: number; good: boolean; strict: boolean }[]>; med: number };
type CrossCur = { conso: number | null; ges: number | null; consoRel: Reliability; gesRel: Reliability };
type CrossDebug = { candidates: ReadingCandidate[]; rule: string };
type CrossOut = { conso: number | null; ges: number | null; consoRel: Reliability; gesRel: Reliability; whyConso?: string; whyGes?: string; debugConso?: CrossDebug; debugGes?: CrossDebug; /** Valeur retenue sans aucune unité lue (« plus grand nombre du panneau ») : seule celle-là peut être refusée sur incohérence. */ unanchored: { conso: boolean; ges: boolean } };

/**
 * Sépare la capture en deux panneaux grâce au titre « Emission de Gaz à Effet de Serre » (son x0 =
 * frontière) ; chaque grandeur est alors recherchée des deux côtés de l'unité : la case récapitulative
 * (petits caractères, avec unité) ET la flèche de l'échelle (grands caractères, parfois sans unité lue).
 * - lectures concordantes → fiabilité inchangée (« lu » seulement si elle l'était déjà) ;
 * - discordantes → candidat aux plus grands caractères (à défaut le plus confiant), toujours « à vérifier »,
 *   les autres lectures sont conservées dans le diagnostic ;
 * - cohérence : la lettre de classe voisine de la flèche doit contenir la valeur (non bloquant).
 * Renvoie null si la mise en page n'a pas deux panneaux reconnaissables (rien n'est alors modifié).
 */
function crossCheckPanels(inp: CrossIn, cur: CrossCur): CrossOut | null {
  const { words, nums, readings, med, zoneHeadingH } = inp;
  const title = words.find((w) => /^emission/.test(norm(w.text)));
  const hasLeftTitle = words.some((w) => /^(performance|diagnostic)/.test(norm(w.text)) && w.x0 < (title?.x0 ?? 0));
  if (!title || !hasLeftTitle) return null;
  const splitX = title.x0;
  const out: CrossOut = { conso: cur.conso, ges: cur.ges, consoRel: cur.consoRel, gesRel: cur.gesRel, unanchored: { conso: false, ges: false } };

  for (const kind of ['conso', 'ges'] as const) {
    const field = kind === 'conso' ? 'consoKwh' : 'gesKg';
    const inPanel = (x0: number, x1: number) => (kind === 'ges' ? x0 >= splitX - 4 : x1 <= splitX + 4);
    const current = kind === 'conso' ? cur.conso : cur.ges;
    const currentRel = kind === 'conso' ? cur.consoRel : cur.gesRel;
    const readingsK = readings[kind];

    // Candidats déjà rattachés à une unité (case récapitulative, ou flèche si son unité est lue).
    const arrowPanel = kind === 'ges' ? 'droite' : 'gauche';
    const cands: (ReadingCandidate & { n?: Num })[] = readingsK.map((r) => {
      const panel = r.n ? (r.n.x0 >= splitX - 4 ? 'droite' : 'gauche') : 'inconnu';
      const isArrow = !!r.n && r.n.h >= 1.25 * med;
      return {
        value: r.value,
        source: `${r.n ? (isArrow ? 'flèche de l’échelle' : 'case récapitulative') : 'encadré'} · ${r.src}`,
        panel,
        h: r.n?.h ?? 0,
        conf: Math.round(r.conf),
        anchor: r.strict ? ('stricte' as const) : ('déformée' as const),
        retained: false,
        n: r.n,
      };
    });

    // Candidat du panneau : le nombre aux plus grands caractères (flèche), même sans ancre d'unité.
    const known = new Set(readingsK.map((r) => r.n?.id).filter((x) => x != null));
    // Garde-fou : un nombre précédé, sur la même rangée, d'un nombre plus grand de même taille n'est pas la consommation
    // (c'est le GES de la rangée « 161 | 24* » : sans l'ancre de l'unité, on ne le prend jamais pour la consommation).
    const hasBiggerPeerLeft = (n: Num) => kind === 'conso' && nums.some((m) => m.id !== n.id && m.x1 <= n.x0 && n.x0 - m.x1 <= 6 * n.h && Math.abs(m.cy - n.cy) < 0.5 * Math.max(m.h, n.h) && Math.min(m.h, n.h) >= 0.85 * Math.max(m.h, n.h) && m.value > n.value && plausible('consoKwh', m.value));
    // Un nombre pris dans une ligne de texte (« Diagnostic réalisé après le 1er juillet 2021 ») n'est jamais un candidat sans ancre.
    const inTextLine = (n: Num) => words.filter((x) => x.id !== n.id && /^[A-Za-zÀ-ÿ’']{3,}[.,:;]?$/.test(x.text) && Math.abs(x.cy - n.cy) < 0.6 * Math.max(x.h, n.h) && x.x0 < n.x1 + 12 * n.h && x.x1 > n.x0 - 12 * n.h).length >= 2;
    const inside = nums.filter((n) => !inTextLine(n) && inPanel(n.x0, n.x1) && Number.isInteger(n.value) && String(n.value).length <= 3 && plausible(field, n.value) && n.y0 > title.y1 - 2 && n.h >= 1.25 * med && n.conf >= 50 && (!zoneHeadingH || n.h >= 1.4 * zoneHeadingH) && !known.has(n.id) && !n.unread && !hasBiggerPeerLeft(n));
    inside.sort((a, b) => b.h - a.h);
    const top = inside[0];
    if (top) {
      cands.push({ value: top.value, source: `${kind === 'ges' ? 'flèche de l’échelle GES' : 'flèche de l’échelle'} (panneau ${kind === 'ges' ? 'de droite' : 'de gauche'}, sans ancre d’unité)`, panel: kind === 'ges' ? 'droite' : 'gauche', h: top.h, conf: Math.round(top.conf), anchor: 'aucune', retained: false, n: top });
    }
    if (!cands.length) continue;
    const values = new Set(cands.map((c) => c.value));
    let value: number | null = current;
    let rel = currentRel;
    let rule = '';
    if (current == null) {
      // Aucune lecture ancrée mais un nombre dans le panneau : proposé, à vérifier.
      const best = cands.reduce((a, b) => (b.h > a.h || (b.h === a.h && b.conf > a.conf) ? b : a));
      value = best.value;
      rel = 'repli';
      rule = 'aucune lecture ancrée : plus grand nombre du panneau, à vérifier';
    } else if (values.size === 1) {
      rule = `${cands.length} lecture(s) concordantes : fiabilité inchangée`;
    } else {
      // Discordance : plus grande hauteur de caractères (écart ≥ 15 %), sinon plus confiant.
      const best = cands.reduce((a, b) => {
        const hi = Math.max(a.h, b.h);
        if (hi > 0 && Math.abs(a.h - b.h) >= 0.15 * hi) return b.h > a.h ? b : a;
        // Hauteurs voisines : l'unité lue l'emporte sur un nombre sans ancre, avant toute comparaison de confiance.
        if ((a.anchor === 'stricte') !== (b.anchor === 'stricte')) return b.anchor === 'stricte' ? b : a;
        return b.conf > a.conf ? b : a;
      });
      value = best.value;
      rel = 'repli';
      rule = `lectures discordantes (${[...values].join(' / ')}) : retenu ${best.value} (${best.h ? 'caractères les plus hauts' : 'le plus confiant'}), à vérifier`;
    }
    // Cohérence de classe : la lettre voisine de la flèche doit contenir la valeur.
    let classNote = '';
    let refused = false;
    const unanchoredPick = cands.filter((c) => c.value === value).every((c) => c.anchor === 'aucune');
    const arrow = cands.find((c) => c.n && c.value === value && c.panel === arrowPanel)?.n;
    if (arrow && value != null) {
      const letters = words.filter((w) => /^[A-G][)\]|]?$/.test(w.text) && inPanel(w.x0, w.x1) && w.h >= 1.2 * med && Math.abs(w.cy - arrow.cy) < 0.9 * Math.max(w.h, arrow.h));
      letters.sort((a, b) => Math.abs(a.cx - arrow.cx) - Math.abs(b.cx - arrow.cx));
      if (letters[0]) {
        const expected = classOf(kind, value);
        if (letters[0].text[0] === expected) classNote = `classe ${expected} cohérente`;
        else if (unanchoredPick) {
          // Aucune unité lue ET lettre de classe contraire : mieux vaut « non lu » qu'une fausse valeur.
          classNote = `classe ${letters[0].text[0]} lue près de la flèche mais ${value} relève de la classe ${expected}, et aucune unité n’appuie ce nombre : refusé`;
          refused = true;
        } else {
          classNote = `classe ${letters[0].text[0]} lue près de la flèche mais ${value} relève de la classe ${expected} : à vérifier`;
          rel = 'repli';
        }
        rule += ` ; ${classNote}`;
      }
    }
    for (const c of cands) c.retained = c.value === value && !refused;
    if (refused) {
      value = null;
      rel = 'absent';
    } else if (unanchoredPick && value != null) out.unanchored[kind] = true;
    const dbg: CrossDebug = { candidates: cands.map(({ n: _n, ...c }) => c), rule };
    const why = values.size > 1 || current == null || classNote ? rule : undefined;
    if (kind === 'conso') {
      out.conso = value;
      out.consoRel = rel;
      out.debugConso = dbg;
      out.whyConso = why;
    } else {
      out.ges = value;
      out.gesRel = rel;
      out.debugGes = dbg;
      out.whyGes = why;
    }
  }
  return out;
}

// ---------- Point d'entrée ----------
export type ParseDetails = { coherent: boolean };

export function parseCapture(ocr: OcrResult, today = new Date()): ParseOutcome {
  const allWords = splitBars(ocr.words).map(mk);
  const allLines = groupLines(allWords);
  // Consommation / GES : uniquement dans la zone du diagnostic quand elle est repérée (page d'annonce entière).
  const { zone, words } = scopeWords(allWords);
  const lines = groupLines(words);
  const pageLike = !zone && allWords.length > 250; // page entière sans bandeau du diagnostic : jamais de « plus grand nombre »
  const decisions: FieldDecision[] = [];

  const rel: Record<CaptureField, Reliability> = {
    consoKwh: 'absent', gesKg: 'absent', surface: 'absent', etage: 'absent',
    anneeConstruction: 'absent', dateDpe: 'absent', arrondissement: 'absent', energieFinaleKwh: 'absent', nbNiveaux: 'absent', codePostal: 'absent', typeBien: 'absent',
  };
  let conso: number | null = null;
  let ges: number | null = null;
  const why: Partial<Record<CaptureField, string>> = {};

  // --- 1) Ancrage sur les unités ---
  const anchors = findAnchors(lines, words);
  const nums = numberTokens(lines);
  const med = medianHeight(words);
  type Reading = { value: number; score: number; note: string; strict: boolean; good: boolean; n?: Num; src: string; conf: number };
  const readings: Record<'conso' | 'ges', Reading[]> = { conso: [], ges: [] };
  const cands: Cand[] = [];
  anchors.forEach((a, ai) => {
    const field = a.kind === 'conso' ? 'consoKwh' : 'gesKg';
    if (a.embedded && plausible(field, a.embedded.value)) {
      readings[a.kind].push({ value: a.embedded.value, score: -1, note: `chiffre collé à l’unité (${a.kind === 'conso' ? 'kWh' : 'kg CO₂'})`, strict: a.strict, good: a.strict && a.conf >= 50, src: 'chiffre collé à l’unité', conf: a.conf });
    } else cands.push(...candidatesFor(ai, a, nums, field));
  });
  const usedA = new Set<number>();
  const usedN = new Set<number>();
  for (const c of [...cands].sort((x, y) => x.score - y.score)) {
    if (usedA.has(c.a) || usedN.has(c.n)) continue;
    usedA.add(c.a);
    usedN.add(c.n);
    const an = anchors[c.a];
    const n = nums[c.n];
    readings[an.kind].push({
      value: n.value,
      score: c.score,
      note: `chiffre ${c.how === 'gauche' ? 'à gauche' : 'au-dessus'} de l’unité (écart ${c.score.toFixed(2)}${an.strict ? '' : ', unité déformée'}${an.conf < 50 ? `, confiance unité ${Math.round(an.conf)}` : ''}${n.conf < 60 ? `, confiance chiffre ${Math.round(n.conf)}` : ''}${n.doubt ? ', relecture ciblée discordante' : ''})`,
      strict: an.strict,
      good: an.strict && an.conf >= 50 && n.conf >= 60 && !n.doubt,
      n,
      src: `chiffre ${c.how === 'gauche' ? 'à gauche' : 'au-dessus'} de l’unité`,
      conf: n.conf,
    });
  }
  const pick = (k: 'conso' | 'ges') => {
    const list = [...readings[k]].sort((x, y) => x.score - y.score);
    if (!list.length) return null;
    const distinct = new Set(list.map((r) => r.value));
    return { best: list[0], conflict: distinct.size > 1 ? [...distinct] : null };
  };
  const pc = pick('conso');
  const pg = pick('ges');
  let consoGood = false;
  let gesGood = false;
  if (pc) {
    conso = pc.best.value;
    consoGood = pc.best.good && !pc.conflict;
    rel.consoKwh = consoGood ? 'ancre' : 'repli';
    why.consoKwh = pc.best.note + (pc.conflict ? ` — lectures discordantes : ${pc.conflict.join(' / ')}` : '');
  }
  if (pg) {
    ges = pg.best.value;
    gesGood = pg.best.good && !pg.conflict;
    rel.gesKg = gesGood ? 'ancre' : 'repli';
    why.gesKg = pg.best.note + (pg.conflict ? ` — lectures discordantes : ${pg.conflict.join(' / ')}` : '');
  }

  // --- 1 bis) Chiffre unique = case coupée (« 2 » pour « 29 ») : un autre nombre non rattaché qui le prolonge
  // (même début, plausible, gros) complète la lecture — jamais « ancré ».
  const complete = (value: number | null, field: 'consoKwh' | 'gesKg', upper: number | null) => {
    if (value == null || !Number.isInteger(value) || value > 9) return null;
    const alt = nums.find((n, ni) => !usedN.has(ni) && n.value !== value && Number.isInteger(n.value) && String(n.value).length === 2 && String(n.value).startsWith(String(value)) && plausible(field, n.value) && n.h >= 1.4 * med && (upper == null || n.value < upper));
    return alt ?? null;
  };
  const gesAlt = complete(ges, 'gesKg', conso);
  if (gesAlt) {
    why.gesKg = `${why.gesKg ?? ''} ; « ${ges} » semble coupé : complété par le nombre « ${gesAlt.value} » lu ailleurs`;
    ges = gesAlt.value;
    rel.gesKg = 'repli';
    gesGood = false;
  }

  // --- 1 ter) Deux panneaux (gauche = consommation, droite = GES) : recoupement des occurrences ---
  const panelInfo = pageLike ? null : crossCheckPanels({ zoneHeadingH: zone?.headingH, words, nums, readings, med }, { conso, ges, consoRel: rel.consoKwh, gesRel: rel.gesKg });
  let unanchored = { conso: false, ges: false };
  if (panelInfo) {
    unanchored = panelInfo.unanchored;
    conso = panelInfo.conso;
    ges = panelInfo.ges;
    rel.consoKwh = panelInfo.consoRel;
    rel.gesKg = panelInfo.gesRel;
    if (panelInfo.whyConso) why.consoKwh = `${why.consoKwh ?? ''}${why.consoKwh ? ' ; ' : ''}${panelInfo.whyConso}`;
    if (panelInfo.whyGes) why.gesKg = `${why.gesKg ?? ''}${why.gesKg ? ' ; ' : ''}${panelInfo.whyGes}`;
  }

  // --- 2) Deux gros nombres côte à côte : le premier est la consommation, le second le GES ---
  const pair = pageLike ? undefined : bigPairs(lines, nums, med)[0];
  if (pair) {
    const matches = (conso != null && (conso === pair.a.value || conso === pair.b.value)) || (ges != null && (ges === pair.a.value || ges === pair.b.value));
    const none = conso == null && ges == null;
    if (none || matches) {
      const agree = conso === pair.a.value && ges === pair.b.value;
      if (agree) {
        if (pair.a.doubt || pair.b.doubt) rel.consoKwh = rel.gesKg = 'repli';
        why.consoKwh += ' ; confirmé par l’encadré (deux gros nombres côte à côte)';
        why.gesKg += ' ; confirmé par l’encadré (deux gros nombres côte à côte)';
      } else {
        // Un nombre dont la relecture ciblée n'a rien lu (chiffre peut-être avalé par un trait collé : « 61| » pour « 161 »)
        // n'est jamais adopté sur la seule foi de sa place : « non lu » vaut mieux qu'une fausse valeur.
        const how = `deux gros nombres côte à côte (${pair.a.value} puis ${pair.b.value}) : le premier est la consommation, le second le GES${none ? '' : ' (corrige la lecture par unité)'}`;
        const unreadNote = (v: number) => `${how} ; refusé : la relecture du chiffre « ${v} » n’a rien lu (un chiffre a pu être avalé par un trait collé)`;
        // (jamais quand une lecture ancrée sur l'unité donne déjà la même valeur)
        const refuseUnread = (n: Num, _other: Num, cur: number | null) => n.unread && cur !== n.value;
        if (refuseUnread(pair.a, pair.b, conso)) { conso = null; rel.consoKwh = 'absent'; why.consoKwh = unreadNote(pair.a.value); }
        else { conso = pair.a.value; rel.consoKwh = 'repli'; why.consoKwh = how; }
        if (refuseUnread(pair.b, pair.a, ges)) { ges = null; rel.gesKg = 'absent'; why.gesKg = unreadNote(pair.b.value); }
        else { ges = pair.b.value; rel.gesKg = 'repli'; why.gesKg = how; }
        consoGood = gesGood = false;
        unanchored = { conso: false, ges: false };
      }
    }
  }

  // --- 2 ter bis) Cohérence avec la lettre de classe de la flèche, à droite du cadre « 212 | 46* » ---
  // (le recoupement des panneaux fait déjà ce contrôle quand les titres sont lus ; ici, la lettre voisine du nombre suffit.)
  if (conso != null && !/classe [A-G]/.test(why.consoKwh ?? '')) {
    const n = nums.filter((m) => m.value === conso).sort((x, y) => y.h - x.h)[0];
    const letter = n
      ? words
          .filter((w) => /^[A-G][)\]|]?$/.test(w.text) && w.h >= 1.2 * med && w.x0 >= n.x1 - 0.5 * n.h && w.x0 - n.x1 <= 10 * n.h && Math.abs(w.cy - n.cy) < 0.9 * Math.max(w.h, n.h))
          .sort((x, y) => x.x0 - y.x0)[0]
      : undefined;
    if (letter) {
      const expected = classOf('conso', conso);
      if (letter.text[0] === expected) why.consoKwh = `${why.consoKwh ?? ''} ; classe ${expected} cohérente`;
      else {
        why.consoKwh = `${why.consoKwh ?? ''} ; classe ${letter.text[0]} lue près de la flèche mais ${conso} relève de la classe ${expected} : à vérifier`;
        if (rel.consoKwh === 'ancre') rel.consoKwh = 'repli';
      }
    }
  }

  // --- 2 bis) Cohérence : la consommation doit dépasser le GES ---
  if (conso != null && ges != null && conso <= ges && (unanchored.conso || unanchored.ges)) {
    // Un nombre sans aucune unité lue, incohérent avec l'autre grandeur : refusé (« non lu » vaut mieux qu'une fausse valeur).
    const which = unanchored.conso ? 'consoKwh' : 'gesKg';
    why[which] = `${why[which] ? `${why[which]} ; ` : ''}refusé : sans unité lue, et incohérent avec ${unanchored.conso ? 'le GES' : 'la consommation'} (consommation ≤ GES)`;
    if (unanchored.conso) { conso = null; rel.consoKwh = 'absent'; } else { ges = null; rel.gesKg = 'absent'; }
  } else if (conso != null && ges != null && conso <= ges) {
    rel.consoKwh = rel.gesKg = 'repli';
    why.consoKwh = (why.consoKwh ?? '') + ' ; incohérent : consommation ≤ GES';
    why.gesKg = (why.gesKg ?? '') + ' ; incohérent : consommation ≤ GES';
  }

  // --- 2 ter) Rapport GES/consommation (centiles ADEME, appartements) : appliqué aux seules valeurs SANS ancre d'unité ---
  // Enveloppe [0,009 ; 0,33] = plus petit centile 1 / plus grand centile 99 selon l'énergie de chauffage (réseau urbain 0,0093 ; 0,3303) :
  // ~0,19 % des logements de chaque côté. Une valeur ancrée sur son unité n'est jamais refusée (bois, réseau de chaleur).
  if (conso != null && ges != null && conso > 0) {
    const ratio = ges / conso;
    if (ratio < GES_RATIO_MIN || ratio > GES_RATIO_MAX) {
      const anchoredBy = (k: 'conso' | 'ges', v: number) => readings[k].some((r) => r.strict && r.value === v);
      const target = !anchoredBy('ges', ges) ? 'gesKg' : !anchoredBy('conso', conso) ? 'consoKwh' : null;
      if (target) {
        const note = `refusé : sans unité lue, le rapport GES/consommation (${ratio.toFixed(4)}) sort de la plage observée dans la base ADEME (${GES_RATIO_MIN} à ${GES_RATIO_MAX})`;
        why[target] = `${why[target] ? `${why[target]} ; ` : ''}${note}`;
        if (target === 'gesKg') ges = null; else conso = null;
        rel[target] = 'absent';
      }
    }
  }

  // --- 3) Champs textuels ---
  const surf = parseSurface(allLines);
  const etage = parseEtage(allLines);
  const niveaux = parseNiveaux(allLines, etage.v);
  const annee = parseAnnee(allLines);
  const date = parseDate(allLines, allWords);
  const lieu = parseLieu(allWords);
  const typeBien = readTypeBien(allLines.map(lineText));
  const ef = parseEnergieFinale(allLines);

  const extracted: ExtractedDpe = {
    consoKwh: conso,
    gesKg: ges,
    surface: surf.v,
    etage: etage.v,
    anneeConstruction: annee.v,
    dateDpe: date.v && plausibleDate(date.v, today) ? date.v : null,
    arrondissement: lieu.arrondissement,
    arrondissementsCites: lieu.cited,
    codePostal: lieu.codePostal,
    lieuCandidats: lieu.candidates.map((c) => ({ codePostal: c.codePostal, noms: c.noms })),
    typeBien: typeBien.v,
    energieFinaleKwh: ef.v,
    nbNiveaux: niveaux.v,
    reliability: {
      consoKwh: rel.consoKwh,
      gesKg: rel.gesKg,
      surface: surf.v != null ? 'ancre' : 'absent',
      etage: etage.v != null ? 'ancre' : 'absent',
      anneeConstruction: annee.v != null ? 'ancre' : 'absent',
      dateDpe: date.v != null ? 'ancre' : 'absent',
      arrondissement: lieu.arrondissement != null ? lieu.rel : 'absent',
      codePostal: lieu.codePostal != null ? lieu.rel : 'absent',
      typeBien: typeBien.v != null ? typeBien.rel : 'absent',
      energieFinaleKwh: ef.rel,
      nbNiveaux: niveaux.v != null ? niveaux.rel : 'absent',
    },
  };
  const textWhy: Partial<Record<CaptureField, string>> = {
    surface: surf.why, etage: etage.why, anneeConstruction: annee.why, dateDpe: date.why, arrondissement: lieu.why, codePostal: lieu.why, typeBien: typeBien.why, energieFinaleKwh: ef.why, nbNiveaux: niveaux.why,
  };
  for (const f of FIELDS) {
    const dbg = f === 'consoKwh' ? panelInfo?.debugConso : f === 'gesKg' ? panelInfo?.debugGes : undefined;
    decisions.push({
      field: f,
      value: extracted[f],
      reliability: extracted.reliability[f],
      why: why[f] ?? textWhy[f] ?? (f === 'consoKwh' ? 'aucune unité kWh/m²/an rattachée à un chiffre plausible' : 'aucune unité kg CO₂/m²/an rattachée à un chiffre plausible'),
      ...(dbg ? { candidates: dbg.candidates, rule: dbg.rule } : {}),
    });
  }
  return { extracted: ExtractedDpeSchema.parse(extracted), decisions };
}

// ---------- Énergie finale annuelle (« 7415 kWh/m².an (énergie finale) », « Soit 7 415 kWh/an ») ----------
// Total annuel, facultatif, jamais bloquant. L'UNITÉ NE DISTINGUE PAS un total d'une consommation par m² : sur une vraie
// capture, le DPE imprime « 7415 kWh/m².an (énergie finale) » avec la même forme d'unité que la conso. On distingue donc par
// la GRANDEUR (4 à 5 chiffres, ≥ 1000 : une conso par m² n'y arrive jamais) et par le contexte. Le nombre est à gauche d'un
// mot qui COMMENCE par « kWh » (quelle que soit la forme de l'unité, y compris abîmée : « kWh/mŸan »), sur la même ligne,
// éventuellement en groupes de milliers (« 7 » « 415 »). « ancre » quand « finale » (flou : « frnale ») est sur la même ligne
// ou la ligne au-dessus ; « repli » (à vérifier) sinon ; plusieurs totaux sans « finale » → rien (on ne devine pas).
// Garde-fous : jamais un montant (« 802 € » : pas de « kWh » collé) ni un nombre de la ligne des badges (même ligne qu'une
// unité « kg » : c'est le candidat conso/GES, ex. « 5000 kWh/m²/an 999 kg CO₂/m²/an »).
const KWH_PREFIX = /^k[wvyu][hn]/;
const KWH_PREFIX_MIN = 1000;
const KG_UNIT = /^k[gq9]/;
// « finale » abîmé (« frnale ») : « final » ou f + 0 à 2 caractères + « nale ».
const FINALE = /final|f.{0,2}nale/;

function parseEnergieFinale(lines: W[][]): { v: number | null; rel: Reliability; why: string } {
  type Hit = { value: number; finale: boolean };
  const hits: Hit[] = [];
  lines.forEach((ln, li) => {
    if (ln.some((o) => KG_UNIT.test(norm(o.text)))) return; // ligne des badges (conso + GES) : candidat conso/GES
    ln.forEach((w, i) => {
      if (!KWH_PREFIX.test(norm(w.text))) return;
      // Groupes de chiffres immédiatement à gauche de l'unité (écart < 2,5 hauteurs de caractère).
      const groups: string[] = [];
      let x = w.x0;
      for (let j = i - 1; j >= 0; j--) {
        const t = ln[j].text.replace(/[\s\u00a0]/g, '');
        if (!/^\d{1,6}$/.test(t) || x - ln[j].x1 > 2.5 * Math.max(w.h, 1)) break;
        groups.unshift(t);
        x = ln[j].x0;
      }
      if (groups.length === 0) return;
      // « 7 » « 415 » → 7415 ; milliers seulement si chaque groupe suivant a 3 chiffres.
      if (groups.length > 1 && !groups.slice(1).every((g) => g.length === 3)) groups.splice(0, groups.length - 1);
      const value = Number(groups.join(''));
      if (!plausible('energieFinaleKwh', value) || value < KWH_PREFIX_MIN) return;
      const nearby = [ln, lines[li - 1] ?? []].flat();
      const finale = nearby.some((o) => FINALE.test(norm(o.text)));
      hits.push({ value, finale });
    });
  });
  if (hits.length === 0) return { v: null, rel: 'absent', why: 'aucun total annuel « kWh » lu' };
  const finales = hits.filter((h) => h.finale);
  if (finales.length >= 1) return { v: finales[0].value, rel: 'ancre', why: `« ${finales[0].value} kWh » près de « énergie finale »` };
  if (hits.length === 1) return { v: hits[0].value, rel: 'repli', why: `« ${hits[0].value} kWh » sans mention de « finale » : à vérifier (peut être l'énergie primaire)` };
  return { v: null, rel: 'absent', why: 'plusieurs totaux « kWh » sans « finale » : ambigu' };
}

// ---------- Fusion de deux passes ----------
const RANK: Record<Reliability, number> = { absent: 0, repli: 1, ancre: 2 };

/** La valeur principale (conso + GES) est-elle complète, ancrée et cohérente ? Sinon une 2ᵉ passe est tentée. */
export function isSatisfying(e: ExtractedDpe): boolean {
  return e.consoKwh != null && e.gesKg != null && e.reliability.consoKwh === 'ancre' && e.reliability.gesKg === 'ancre' && e.consoKwh > e.gesKg;
}

/**
 * Lecture de secours (image nettoyée) : ne comble QUE la consommation et le GES restés vides, toujours « à vérifier ».
 * Refusés : une valeur sans unité pour l'appuyer, contredisant la lettre de classe lue, ou un couple incohérent (conso ≤ GES).
 */
export function fillFromRescue<T extends ParseOutcome>(base: T, rescue: ParseOutcome): T & { rescued: boolean } {
  const extracted = { ...base.extracted, reliability: { ...base.extracted.reliability } };
  const decisions = [...base.decisions];
  const filled: ('consoKwh' | 'gesKg')[] = [];
  for (const f of ['consoKwh', 'gesKg'] as const) {
    if (extracted[f] != null || rescue.extracted[f] == null) continue;
    const i = rescue.decisions.findIndex((d) => d.field === f);
    const why = rescue.decisions[i]?.why ?? '';
    if (!/unité|deux gros nombres/.test(why) || /aucune lecture ancrée|relève de la classe|refusé/.test(why)) continue;
    extracted[f] = rescue.extracted[f];
    extracted.reliability[f] = 'repli';
    filled.push(f);
    const j = decisions.findIndex((d) => d.field === f);
    decisions[j] = { ...rescue.decisions[i], reliability: 'repli', why: `[lecture de secours] ${why.replace(/^\[passe [12]\] /, '')}` };
  }
  if (extracted.consoKwh != null && extracted.gesKg != null && extracted.consoKwh <= extracted.gesKg) {
    for (const f of filled.splice(0)) {
      extracted[f] = null;
      extracted.reliability[f] = 'absent';
      decisions[decisions.findIndex((d) => d.field === f)] = base.decisions.find((d) => d.field === f)!;
    }
  }
  return { ...base, extracted: ExtractedDpeSchema.parse(extracted), decisions, rescued: filled.length > 0 };
}

/** Garde, champ par champ, la meilleure lecture des deux passes (égalité → passe 1) ; revérifie la cohérence. */
export function mergeParse(p1: ParseOutcome, p2: ParseOutcome): ParseOutcome & { pass: '1' | '2' | '1+2' } {
  const out = { ...p1.extracted, reliability: { ...p1.extracted.reliability } } as Record<string, unknown> & ExtractedDpe;
  const decisions: FieldDecision[] = [];
  const used = new Set<1 | 2>();
  for (const f of FIELDS) {
    const d1 = p1.decisions.find((d) => d.field === f)!;
    const d2 = p2.decisions.find((d) => d.field === f)!;
    // Une ambiguïté d'arrondissement vue par UNE passe est une information : l'autre passe n'a pas lu la seconde mention.
    const ambiguous = (d: FieldDecision) => (f === 'arrondissement' || f === 'codePostal') && /discordants/.test(d.why);
    // Cohérence avec la lettre de classe : à fiabilité égale, une lecture qui la respecte l'emporte sur une qui la contredit.
    const contradicts = (d: FieldDecision) => /relève de la classe/.test(d.why);
    const r1 = RANK[p1.extracted.reliability[f]];
    const r2 = RANK[p2.extracted.reliability[f]];
    const classWins = (f === 'consoKwh' || f === 'gesKg') && r1 === r2 && p2.extracted[f] != null && contradicts(d1) && !contradicts(d2);
    const takeSecond = ambiguous(d1) ? false : ambiguous(d2) ? true : r2 > r1 || classWins;
    const src = takeSecond ? p2 : p1;
    (out as Record<string, unknown>)[f] = src.extracted[f];
    if (f === 'arrondissement') out.arrondissementsCites = src.extracted.arrondissementsCites;
    out.reliability[f] = src.extracted.reliability[f];
    decisions.push({ ...(takeSecond ? d2 : d1), why: `[passe ${takeSecond ? 2 : 1}] ${(takeSecond ? d2 : d1).why.replace(/^\[passe [12]\] /, "")}` });
    if (src.extracted[f] != null) used.add(takeSecond ? 2 : 1);
  }
  // Codes à vérifier auprès de la table des communes : union des deux passes, sauf si un lieu est lu ou si une passe a vu des lieux discordants.
  const discordant = [p1, p2].some((p) => /discordants/.test(p.decisions.find((d) => d.field === 'codePostal')?.why ?? ''));
  if (out.codePostal != null || discordant) out.lieuCandidats = [];
  else {
    const byCp = new Map<string, Set<string>>();
    for (const c of [...p1.extracted.lieuCandidats, ...p2.extracted.lieuCandidats]) for (const n of c.noms) byCp.set(c.codePostal, (byCp.get(c.codePostal) ?? new Set()).add(n));
    out.lieuCandidats = [...byCp.entries()].slice(0, 6).map(([codePostal, noms]) => ({ codePostal, noms: [...noms].slice(0, 8) }));
  }
  if (out.consoKwh != null && out.gesKg != null && out.consoKwh <= out.gesKg) {
    // Chaque passe peut être cohérente seule et la paire fusionnée ne plus l'être : une valeur sans aucune unité lue est alors
    // refusée (« non lu » vaut mieux qu'une fausse valeur).
    for (const f of ['consoKwh', 'gesKg'] as const) {
      const i = decisions.findIndex((d) => d.field === f);
      if (!/aucune lecture ancrée/.test(decisions[i].why)) continue;
      out[f] = null;
      out.reliability[f] = 'absent';
      decisions[i] = { ...decisions[i], value: null, reliability: 'absent', why: `${decisions[i].why} ; refusé : sans unité lue, et consommation ≤ GES` };
    }
    if (out.consoKwh != null && out.gesKg != null) out.reliability.consoKwh = out.reliability.gesKg = 'repli';
  }
  const pass = used.size === 2 ? '1+2' : used.has(2) ? '2' : '1';
  return { extracted: ExtractedDpeSchema.parse(out), decisions, pass };
}

/** Valeurs de consommation et de GES vues par les différentes lectures d'une même image (page, cadre, zone). */
export type LecturesVues = Record<'consoKwh' | 'gesKg', Set<number>>;
export const aucuneLecture = (): LecturesVues => ({ consoKwh: new Set(), gesKg: new Set() });
export function noterLecture(vues: LecturesVues, lecture: ParseOutcome): void {
  for (const f of ['consoKwh', 'gesKg'] as const) if (lecture.extracted[f] != null) vues[f].add(lecture.extracted[f]);
}

/**
 * Deux lectures d'un même nombre qui diffèrent : aucune n'est sûre (une relecture peut se tromper avec assurance), le champ
 * reste vide et l'utilisateur recopie la valeur de son annonce.
 */
export function ecarterLecturesDiscordantes<T extends ParseOutcome>(resultat: T, vues: LecturesVues): T {
  const extracted = { ...resultat.extracted, reliability: { ...resultat.extracted.reliability } };
  let decisions = resultat.decisions;
  for (const f of ['consoKwh', 'gesKg'] as const) {
    const retenue = extracted[f];
    // Pas un désaccord : une lecture visiblement tronquée (« 1 » pour « 12 ») ou deux nombres collés (« 228,44 » pour « 228 »).
    const fragment = (v: number) =>
      retenue != null && Number.isInteger(retenue) && ((v < 10 && retenue >= 10 && String(retenue).startsWith(String(v))) || (!Number.isInteger(v) && Math.trunc(v) === retenue));
    const valeurs = new Set([...vues[f]].filter((v) => !fragment(v)));
    if (retenue != null) valeurs.add(retenue);
    if (valeurs.size < 2) continue;
    const liste = [...valeurs].slice(0, 6);
    extracted[f] = null;
    extracted.reliability[f] = 'absent';
    extracted.lecturesDouteuses = { ...extracted.lecturesDouteuses, [f]: liste };
    decisions = decisions.map((d) => (d.field === f ? { ...d, value: null, reliability: 'absent', why: `${d.why} ; lectures discordantes (${liste.join(' / ')}) : non prérempli` } : d));
  }
  return { ...resultat, extracted, decisions };
}
