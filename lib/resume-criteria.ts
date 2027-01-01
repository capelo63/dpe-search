// Critères d'une recherche en attente, portés par l'adresse de retour (`next`) de la connexion pour
// qu'elle soit reprise même dans un AUTRE navigateur (le brouillon sessionStorage, lui, reste dans
// l'onglet d'origine). Uniquement des critères de recherche : jamais d'e-mail ni de donnée personnelle.
//
// Sécurité : liste blanche de champs, formats stricts, bornes de valeurs, taille limitée ; tout champ
// inconnu est ignoré, et un champ présent mais invalide (ou en double) invalide l'ensemble — on retombe
// alors sur le comportement sans critères (accueil).
import { BIG_CITIES, wholeBigCity, withinOneBigCity } from '@/lib/arrondissements';
import { MAX_CODES_POSTAUX } from '@/types/dpe';
import { normalizeEnergieFinale, parseEnergieFinaleStrict } from '@/lib/energie-finale';

/** Taille maximale de la chaîne de critères (octets) : bien en deçà des limites d'URL. */
export const MAX_CRITERIA_LENGTH = 240;

export type ResumeCriteria = {
  conso?: number;
  ges?: number;
  codesPostaux?: string[];
  toutMarseille?: boolean;
  /** Toute la ville de Paris ou de Lyon (les 21 ou 9 codes postaux, non listés dans l'adresse). */
  ville?: 'paris' | 'lyon';
  /** Type de bien : maison, appartement ou « peu importe » (aucun filtre). */
  typeBien?: 'maison' | 'appartement' | 'peu-importe' | 'elargi-maison';
  surface?: number;
  /** Tolérance sur la surface (%), quand elle diffère de 15. */
  tolerance?: number;
  lotsMin?: number;
  lotsMax?: number;
  etage?: number;
  annee?: number;
  dateDpe?: string;
  energieFinale?: number;
  nbNiveaux?: number;
};

/** Paramètres d'URL autorisés (tout le reste est supprimé). */
const KEYS = ['rc', 'rg', 'rz', 'rt', 'rs', 'rp', 'rl', 'rh', 're', 'ra', 'rd', 'rf', 'rn', 'rv'] as const;
const TYPE_CODE = { maison: 'm', appartement: 'a', 'peu-importe': 'x', 'elargi-maison': 'e' } as const;

/** Réponses du parcours (chaînes) — seulement les champs utiles ici. */
type AnswersLike = {
  conso: string;
  ges: string;
  etage: string;
  codesPostaux: string[];
  chercherToutMarseille: boolean;
  typeBien?: '' | 'maison' | 'appartement' | 'peu-importe' | 'elargi-maison';
  surfaceApprox: string;
  surfaceTolerancePct?: string;
  nbLotsMin?: string;
  nbLotsMax?: string;
  anneeConstruction: string;
  dateDpe: string;
  energieFinaleKwh?: string;
  nbNiveaux?: string;
};

const DEC = /^\d{1,4}(\.\d{1,2})?$/;
const num = (s: string) => Number(s.replace(',', '.'));
const inRange = (v: number, lo: number, hi: number) => Number.isFinite(v) && v >= lo && v <= hi;

function validIsoDate(s: string, today: Date): boolean {
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return false;
  return y >= 2006 && dt.getTime() <= Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
}

/** Chaîne de requête (sans « ? ») des critères valides des réponses ; vide si rien d'exploitable. */
export function criteriaQuery(a: AnswersLike, today = new Date()): string {
  const p = new URLSearchParams();
  const put = (key: (typeof KEYS)[number], raw: string, ok: (n: number) => boolean) => {
    const t = raw.trim().replace(',', '.');
    if (t && DEC.test(t) && ok(Number(t))) p.set(key, t);
  };
  put('rc', a.conso, (n) => inRange(n, 1, 1000));
  put('rg', a.ges, (n) => inRange(n, 0, 300));
  put('rs', a.surfaceApprox, (n) => inRange(n, 5, 500));
  const house = a.typeBien === 'maison' || a.typeBien === 'elargi-maison'; // une maison n'a ni étage ni niveaux : jamais repris
  const tolerance = (a.surfaceTolerancePct ?? '').trim();
  if (p.has('rs') && tolerance !== '15') put('rp', tolerance, (n) => inRange(n, 0, 100));
  const lot = (s: string | undefined) => (/^\d{1,4}$/.test((s ?? '').trim()) ? Number((s ?? '').trim()) : undefined);
  const [min, max] = [lot(a.nbLotsMin), lot(a.nbLotsMax)];
  if (!house && (min === undefined || max === undefined || min <= max)) {
    if (min !== undefined) p.set('rl', String(min));
    if (max !== undefined) p.set('rh', String(max));
  }
  const et = a.etage.trim();
  if (!house && /^-?\d{1,2}$/.test(et) && inRange(Number(et), -1, 60)) p.set('re', et);
  const an = a.anneeConstruction.trim();
  if (/^\d{4}$/.test(an) && inRange(Number(an), 1500, today.getFullYear())) p.set('ra', an);
  if (a.dateDpe && validIsoDate(a.dateDpe, today)) p.set('rd', a.dateDpe);
  const ef = normalizeEnergieFinale(a.energieFinaleKwh);
  if (ef !== undefined) p.set('rf', String(ef));
  const nn = (a.nbNiveaux ?? '').trim();
  if (!house && /^\d{1,2}$/.test(nn) && inRange(Number(nn), 1, 60)) p.set('rn', nn);
  if (a.typeBien) p.set('rv', TYPE_CODE[a.typeBien]);
  const cps = [...new Set(a.codesPostaux)].filter((cp) => /^\d{5}$/.test(cp));
  const whole = wholeBigCity(cps);
  if (a.chercherToutMarseille || whole === 'marseille') p.set('rt', '1');
  else if (whole) p.set('rt', whole); // « paris » ou « lyon » : 21 ou 9 codes qu'il serait vain d'écrire dans l'adresse
  else if (cps.length && (cps.length <= MAX_CODES_POSTAUX || withinOneBigCity(cps))) p.set('rz', cps.join(','));
  const q = p.toString();
  return q.length <= MAX_CRITERIA_LENGTH ? q : '';
}

/**
 * Critères valides lus dans des paramètres d'URL, ou null (absents, inexploitables, invalides, falsifiés).
 * Exige au moins une valeur du diagnostic (conso ou GES).
 */
export function parseCriteria(params: URLSearchParams, today = new Date()): ResumeCriteria | null {
  const present = KEYS.filter((k) => params.has(k));
  if (!present.length) return null;
  let size = 0;
  for (const k of present) {
    const all = params.getAll(k);
    if (all.length !== 1) return null; // doublon
    size += k.length + all[0].length + 2;
  }
  if (size > MAX_CRITERIA_LENGTH) return null;
  const out: ResumeCriteria = {};
  const dec = (k: (typeof KEYS)[number], lo: number, hi: number): number | undefined | 'bad' => {
    const v = params.get(k);
    if (v == null) return undefined;
    return DEC.test(v) && inRange(Number(v), lo, hi) ? Number(v) : 'bad';
  };
  const rc = dec('rc', 1, 1000);
  const rg = dec('rg', 0, 300);
  const rs = dec('rs', 5, 500);
  if (rc === 'bad' || rg === 'bad' || rs === 'bad') return null;
  if (rc !== undefined) out.conso = rc;
  if (rg !== undefined) out.ges = rg;
  if (rs !== undefined) out.surface = rs;
  const rp = dec('rp', 0, 100);
  if (rp === 'bad') return null;
  if (rp !== undefined) out.tolerance = rp;
  for (const [k, champ] of [['rl', 'lotsMin'], ['rh', 'lotsMax']] as const) {
    const v = params.get(k);
    if (v == null) continue;
    if (!/^\d{1,4}$/.test(v)) return null;
    out[champ] = Number(v);
  }
  if (out.lotsMin !== undefined && out.lotsMax !== undefined && out.lotsMin > out.lotsMax) return null;
  const re = params.get('re');
  if (re != null) {
    if (!/^-?\d{1,2}$/.test(re) || !inRange(Number(re), -1, 60)) return null;
    out.etage = Number(re);
  }
  const ra = params.get('ra');
  if (ra != null) {
    if (!/^\d{4}$/.test(ra) || !inRange(Number(ra), 1500, today.getFullYear())) return null;
    out.annee = Number(ra);
  }
  const rd = params.get('rd');
  if (rd != null) {
    if (!validIsoDate(rd, today)) return null;
    out.dateDpe = rd;
  }
  const rf = params.get('rf');
  if (rf != null) {
    const ef = parseEnergieFinaleStrict(rf);
    if (ef === undefined) return null;
    out.energieFinale = ef;
  }
  const rn = params.get('rn');
  if (rn != null) {
    if (!/^\d{1,2}$/.test(rn) || !inRange(Number(rn), 1, 60)) return null;
    out.nbNiveaux = Number(rn);
  }
  const rt = params.get('rt');
  if (rt != null) {
    if (rt === 'paris' || rt === 'lyon') out.ville = rt;
    else if (rt === '1') out.toutMarseille = true;
    else return null;
  }
  const rv = params.get('rv');
  if (rv != null) {
    const type = (Object.keys(TYPE_CODE) as (keyof typeof TYPE_CODE)[]).find((k) => TYPE_CODE[k] === rv);
    if (!type) return null;
    out.typeBien = type;
  }
  const rz = params.get('rz');
  if (rz != null) {
    const cps = rz.split(',');
    // Codes postaux français (5 chiffres, sans doublon) : cinq au plus, sauf les arrondissements d'une même grande ville.
    if (new Set(cps).size !== cps.length || !cps.every((cp) => /^\d{5}$/.test(cp))) return null;
    if (cps.length > MAX_CODES_POSTAUX && !withinOneBigCity(cps)) return null;
    out.codesPostaux = cps;
  }
  if (out.conso === undefined && out.ges === undefined) return null;
  return out;
}

/** Réponses du parcours (chaînes) à partir de critères validés. */
export function criteriaToAnswers(c: ResumeCriteria): Partial<AnswersLike> {
  return {
    conso: c.conso != null ? String(c.conso) : '',
    ges: c.ges != null ? String(c.ges) : '',
    etage: c.etage != null ? String(c.etage) : '',
    codesPostaux: c.toutMarseille ? [] : c.ville ? [...BIG_CITIES[c.ville].codes] : (c.codesPostaux ?? []),
    chercherToutMarseille: !!c.toutMarseille,
    // Lien antérieur au choix du type de bien : aucun filtre (la recherche d'avant n'en avait pas).
    typeBien: c.typeBien ?? 'peu-importe',
    surfaceApprox: c.surface != null ? String(c.surface) : '',
    ...(c.tolerance != null ? { surfaceTolerancePct: String(c.tolerance) } : {}),
    ...(c.lotsMin != null ? { nbLotsMin: String(c.lotsMin) } : {}),
    ...(c.lotsMax != null ? { nbLotsMax: String(c.lotsMax) } : {}),
    anneeConstruction: c.annee != null ? String(c.annee) : '',
    dateDpe: c.dateDpe ?? '',
    energieFinaleKwh: c.energieFinale != null ? String(c.energieFinale) : '',
    nbNiveaux: c.nbNiveaux != null ? String(c.nbNiveaux) : '',
  };
}

const STEPS = ['recap', 'edition', 'typebien', 'conso', 'ges', 'etage', 'lieu', 'quartier', 'surface', 'details'];

/**
 * Nettoie un `next` pointant vers /recherche : ne garde que queryId (forme stricte), step (connu) et les
 * critères VALIDES recodés à l'identique ; tout le reste (champ inconnu, valeur falsifiée) est supprimé.
 */
export function cleanRechercheNext(next: string): string {
  const [pathname, query = ''] = next.split('?');
  if (pathname !== '/recherche') return next;
  const src = new URLSearchParams(query);
  const out = new URLSearchParams();
  const qid = src.get('queryId');
  if (qid && /^[A-Za-z0-9_-]{1,64}$/.test(qid)) out.set('queryId', qid);
  const step = src.get('step');
  if (step && STEPS.includes(step)) out.set('step', step);
  const crit = parseCriteria(src);
  if (crit) {
    for (const k of KEYS) {
      const v = src.get(k);
      if (v != null) out.set(k, v);
    }
  }
  const q = out.toString();
  return q ? `${pathname}?${q}` : pathname;
}
