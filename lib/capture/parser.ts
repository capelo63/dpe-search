// Import par capture — analyse des mots reconnus par l'OCR (texte + boîtes).
// Fonction pure, sans dépendance au navigateur : testable sur des fixtures JSON.
//
// Principes : on s'ancre sur les UNITÉS (kWh/m²/an, kg CO₂/m²/an), le chiffre
// pouvant être à gauche de l'unité (même ligne) ou juste au-dessus ; en repli,
// deux gros chiffres côte à côte séparés par une barre verticale. En cas de
// doute on ne devine rien (null) : la valeur sera signalée sur le récap.
import type { CaptureField, ExtractedDpe, FieldDecision, OcrResult, OcrWord, ParseOutcome, Reliability } from './types';
import { ExtractedDpeSchema, FIELDS } from './types';

// ---------- Plages de plausibilité (hors plage → null, sans erreur) ----------
export function plausible(field: CaptureField, v: number, today = new Date()): boolean {
  switch (field) {
    case 'consoKwh':
      return v >= 1 && v <= 1000;
    case 'gesKg':
      return v >= 0 && v <= 300;
    case 'surface':
      return v >= 5 && v <= 500;
    case 'etage':
      return Number.isInteger(v) && v >= -1 && v <= 60;
    case 'anneeConstruction':
      return Number.isInteger(v) && v >= 1500 && v <= today.getFullYear();
    case 'prix':
      return v >= 1000 && v <= 50_000_000;
    case 'arrondissement':
      return Number.isInteger(v) && v >= 1 && v <= 16;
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
type W = OcrWord & { cx: number; cy: number; w: number; h: number };
const mk = (o: OcrWord): W => ({ ...o, cx: (o.x0 + o.x1) / 2, cy: (o.y0 + o.y1) / 2, w: o.x1 - o.x0, h: o.y1 - o.y0 });

/** Sépare les jetons collés autour d'une barre verticale ("148|32*"). */
function splitBars(words: OcrWord[]): OcrWord[] {
  const out: OcrWord[] = [];
  for (const w of words) {
    const t = w.text.trim();
    if (!t) continue;
    if (t.length > 1 && /\d[|¦]\d|[|¦]$|^[|¦]/.test(t)) {
      const total = t.length;
      let i = 0;
      for (const part of t.split(/([|¦])/)) {
        if (part === '') continue;
        const x0 = w.x0 + ((w.x1 - w.x0) * i) / total;
        const x1 = w.x0 + ((w.x1 - w.x0) * (i + part.length)) / total;
        out.push({ ...w, text: part, x0, x1 });
        i += part.length;
      }
    } else out.push({ ...w, text: t });
  }
  return out;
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
const toNum = (s: string) => parseFloat(s.replace(/\s/g, '').replace(',', '.'));

// ---------- Ancres d'unités ----------
type Anchor = { kind: 'conso' | 'ges'; x0: number; y0: number; x1: number; y1: number; h: number; line: number; embedded?: { value: number } };
type Num = { value: number; x0: number; y0: number; x1: number; y1: number; h: number; cx: number; cy: number; star: boolean; idx: number };

const NUM_RE = /^[(\[]?(\d{1,4}(?:[.,]\d{1,2})?)(\*{0,2})[)\]]?$/;
const KWH_RE = /^[\d.,*(]*k[wv]h/i;
const KG_RE = /^[\d.,*(]*k[g9q]/i;

function findAnchors(lines: W[][]): Anchor[] {
  const anchors: Anchor[] = [];
  lines.forEach((ln, li) => {
    const lineTxt = norm(ln.map((w) => w.text).join(' '));
    if (/energie finale/.test(lineTxt)) return; // consommation finale ≠ primaire : on l'ignore
    for (let i = 0; i < ln.length; i++) {
      const w = ln[i];
      const t = w.text;
      let kind: 'conso' | 'ges' | null = null;
      if (KWH_RE.test(t)) kind = 'conso';
      else if (KG_RE.test(t)) kind = 'ges';
      if (!kind) continue;
      // Fusionne avec les mots voisins de l'unité ("kg" "CO₂/m²/an").
      let x1 = w.x1;
      let y0 = w.y0;
      let y1 = w.y1;
      let ctx = t;
      let j = i + 1;
      while (j < ln.length && ln[j].x0 - x1 < 2.5 * w.h && j <= i + 3) {
        ctx += ' ' + ln[j].text;
        x1 = Math.max(x1, ln[j].x1);
        y0 = Math.min(y0, ln[j].y0);
        y1 = Math.max(y1, ln[j].y1);
        j++;
      }
      const c = norm(ctx);
      // Total annuel ("7 415 kWh/an", "kg CO2/an") : pas une valeur au m².
      const after = kind === 'conso' ? c.replace(/^.*?k[wv]h/, '') : c.replace(/^.*?co[2z]/, '');
      if (/^\s*(ep|ef)?\s*\/\s*an\b/.test(after)) {
        i = j - 1;
        continue;
      }
      if (kind === 'ges' && !/co|k[g9q]\s*\/?\s*m/.test(c) && !/c[o0]/.test(c)) {
        // "kg" isolé (ex. "kg" d'un poids) : pas une ancre GES
        if (!/m/.test(c)) {
          i = j - 1;
          continue;
        }
      }
      const emb = t.match(/^(\d{1,4}(?:[.,]\d+)?)\s*\*?\s*k[wvg9q]/i);
      anchors.push({
        kind,
        x0: w.x0,
        y0,
        x1,
        y1,
        h: Math.max(w.h, 1),
        line: li,
        embedded: emb ? { value: toNum(emb[1]) } : undefined,
      });
      i = j - 1;
    }
  });
  return anchors;
}

function collectNumbers(lines: W[][]): Num[] {
  const nums: Num[] = [];
  let idx = 0;
  lines.forEach((ln) => {
    for (const w of ln) {
      const m = w.text.match(NUM_RE);
      if (!m) continue;
      const value = toNum(m[1]);
      if (Number.isNaN(value)) continue;
      nums.push({ value, x0: w.x0, y0: w.y0, x1: w.x1, y1: w.y1, h: w.h, cx: w.cx, cy: w.cy, star: m[2].length > 0, idx: idx++ });
    }
  });
  return nums;
}

// ---------- Rattachement chiffre ↔ unité ----------
type Cand = { a: number; n: number; score: number; how: 'gauche' | 'dessus' | 'colle' };

function candidatesFor(ai: number, a: Anchor, nums: Num[], field: 'consoKwh' | 'gesKg'): Cand[] {
  const out: Cand[] = [];
  nums.forEach((n, ni) => {
    if (!plausible(field, n.value)) return;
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
  if (!cands.length) return { v: null, why: 'aucun « NN m² » plausible' };
  return { v: cands[0].v, why: cands.length > 1 ? `premier de ${cands.length} « m² » (haut de page)` : 'nombre + « m² »' };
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

function parseDate(lines: W[][]): { v: string | null; why: string } {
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
  return { v: null, why: 'aucune date de réalisation du DPE' };
}

function parsePrix(lines: W[][]): { v: number | null; why: string; many: boolean } {
  const cands: { v: number; h: number }[] = [];
  for (const ln of lines) {
    const t = norm(lineText(ln));
    if (/charges|honoraires|frais|mensualit|par mois|par an|\/\s*(?:m|mois|an)|entre|taxe|fonci|cout|abonnement/.test(t)) continue;
    const re = /(\d{1,3}(?:[\s.]\d{3})+|\d{4,9})\s*(?:€|eur\b)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(t))) {
      const v = Number(m[1].replace(/[\s.]/g, ''));
      if (plausible('prix', v)) cands.push({ v, h: Math.max(...ln.map((w) => w.h)) });
    }
  }
  if (!cands.length) return { v: null, why: 'aucun montant en € plausible', many: false };
  const best = cands.reduce((a, b) => (b.h > a.h ? b : a));
  return { v: best.v, why: cands.length > 1 ? `plus gros montant de ${cands.length}` : 'montant suivi de « € »', many: cands.length > 1 };
}

function parseArrondissement(lines: W[][]): { v: number | null; why: string } {
  const all = norm(lines.map(lineText).join('\n'));
  let m = all.match(/marseille\s*\(?\s*(\d{1,2})\s*(?:er|e|eme|°)\b/);
  if (m && plausible('arrondissement', Number(m[1]))) return { v: Number(m[1]), why: `« Marseille ${m[1]}e »` };
  m = all.match(/\b130(0[1-9]|1[0-6])\b/);
  if (m) return { v: Number(m[1]), why: `code postal 130${m[1]}` };
  return { v: null, why: 'aucun arrondissement' };
}

// ---------- Point d'entrée ----------
export function parseCapture(ocr: OcrResult, today = new Date()): ParseOutcome {
  const words = splitBars(ocr.words).map(mk);
  const lines = groupLines(words);
  const decisions: FieldDecision[] = [];

  const rel: Record<CaptureField, Reliability> = {
    consoKwh: 'absent', gesKg: 'absent', surface: 'absent', etage: 'absent',
    anneeConstruction: 'absent', dateDpe: 'absent', prix: 'absent', arrondissement: 'absent',
  };
  let conso: number | null = null;
  let ges: number | null = null;
  const why: Partial<Record<CaptureField, string>> = {};

  // --- 1) Ancrage sur les unités ---
  const anchors = findAnchors(lines);
  const nums = collectNumbers(lines);
  const cands: Cand[] = [];
  const embedded: { a: number; value: number }[] = [];
  anchors.forEach((a, ai) => {
    const field = a.kind === 'conso' ? 'consoKwh' : 'gesKg';
    if (a.embedded && plausible(field, a.embedded.value)) embedded.push({ a: ai, value: a.embedded.value });
    else cands.push(...candidatesFor(ai, a, nums, field));
  });
  const bestFor: Record<'conso' | 'ges', { value: number; score: number; note: string } | null> = { conso: null, ges: null };
  for (const e of embedded) {
    const k = anchors[e.a].kind;
    if (!bestFor[k] || bestFor[k]!.score > -1) bestFor[k] = { value: e.value, score: -1, note: `chiffre collé à l’unité (${anchors[e.a].kind === 'conso' ? 'kWh' : 'kg CO₂'})` };
  }
  const usedA = new Set<number>();
  const usedN = new Set<number>();
  for (const c of [...cands].sort((x, y) => x.score - y.score)) {
    if (usedA.has(c.a) || usedN.has(c.n)) continue;
    const k = anchors[c.a].kind;
    usedA.add(c.a);
    usedN.add(c.n);
    if (!bestFor[k] || bestFor[k]!.score > c.score) {
      bestFor[k] = { value: nums[c.n].value, score: c.score, note: `chiffre ${c.how === 'gauche' ? 'à gauche' : 'au-dessus'} de l’unité (écart ${c.score.toFixed(2)})` };
    }
  }
  if (bestFor.conso) {
    conso = bestFor.conso.value;
    rel.consoKwh = 'ancre';
    why.consoKwh = bestFor.conso.note;
  }
  if (bestFor.ges) {
    ges = bestFor.ges.value;
    rel.gesKg = 'ancre';
    why.gesKg = bestFor.ges.note;
  }

  // --- 2) Repli : deux gros chiffres côte à côte séparés par une barre ---
  if (conso == null || ges == null) {
    const med = [...words].map((w) => w.h).sort((a, b) => a - b)[Math.floor(words.length / 2)] ?? 0;
    let best: { a: Num; b: Num; size: number } | null = null;
    for (const ln of lines) {
      for (let i = 0; i < ln.length; i++) {
        const bar = ln[i];
        if (!/^[|¦Il!\]\[]$/.test(bar.text)) continue;
        const left = [...ln.slice(0, i)].reverse().find((w) => NUM_RE.test(w.text));
        const right = ln.slice(i + 1).find((w) => NUM_RE.test(w.text));
        if (!left || !right) continue;
        const ml = left.text.match(NUM_RE)!;
        const mr = right.text.match(NUM_RE)!;
        const a = toNum(ml[1]);
        const b = toNum(mr[1]);
        if (!plausible('consoKwh', a) || !plausible('gesKg', b)) continue;
        if (Math.min(left.h, right.h) < 1.4 * med) continue; // doivent être de « gros » chiffres
        if (right.x0 - left.x1 > 6 * left.h) continue;
        const size = Math.min(left.h, right.h);
        if (!best || size > best.size) {
          best = { a: { value: a } as Num, b: { value: b } as Num, size };
        }
      }
    }
    if (best) {
      if (conso == null && ges == null) {
        conso = best.a.value;
        ges = best.b.value;
        rel.consoKwh = rel.gesKg = 'repli';
        why.consoKwh = why.gesKg = 'repli : deux gros chiffres séparés par une barre (consommation | GES)';
      } else if (conso != null && conso === best.a.value && ges == null) {
        ges = best.b.value;
        rel.gesKg = 'repli';
        why.gesKg = 'repli : chiffre à droite de la consommation, séparé par une barre';
      } else if (ges != null && ges === best.b.value && conso == null) {
        conso = best.a.value;
        rel.consoKwh = 'repli';
        why.consoKwh = 'repli : chiffre à gauche du GES, séparé par une barre';
      }
    }
  }

  // --- 3) Champs textuels ---
  const surf = parseSurface(lines);
  const etage = parseEtage(lines);
  const annee = parseAnnee(lines);
  const date = parseDate(lines);
  const prix = parsePrix(lines);
  const arr = parseArrondissement(lines);

  const extracted: ExtractedDpe = {
    consoKwh: conso,
    gesKg: ges,
    surface: surf.v,
    etage: etage.v,
    anneeConstruction: annee.v,
    dateDpe: date.v && plausibleDate(date.v, today) ? date.v : null,
    prix: prix.v,
    arrondissement: arr.v,
    reliability: {
      consoKwh: rel.consoKwh,
      gesKg: rel.gesKg,
      surface: surf.v != null ? 'ancre' : 'absent',
      etage: etage.v != null ? 'ancre' : 'absent',
      anneeConstruction: annee.v != null ? 'ancre' : 'absent',
      dateDpe: date.v != null ? 'ancre' : 'absent',
      prix: prix.v != null ? (prix.many ? 'repli' : 'ancre') : 'absent',
      arrondissement: arr.v != null ? 'ancre' : 'absent',
    },
  };
  const textWhy: Partial<Record<CaptureField, string>> = {
    surface: surf.why, etage: etage.why, anneeConstruction: annee.why, dateDpe: date.why, prix: prix.why, arrondissement: arr.why,
  };
  for (const f of FIELDS) {
    decisions.push({
      field: f,
      value: extracted[f],
      reliability: extracted.reliability[f],
      why: why[f] ?? textWhy[f] ?? (f === 'consoKwh' ? 'aucune unité kWh/m²/an rattachée à un chiffre plausible' : 'aucune unité kg CO₂/m²/an rattachée à un chiffre plausible'),
    });
  }
  return { extracted: ExtractedDpeSchema.parse(extracted), decisions };
}
