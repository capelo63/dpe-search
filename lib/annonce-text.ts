// Lecture du lieu, du type de bien et de la surface dans le TEXTE d'une annonce — fonctions pures, sans donnée, partagées
// par le parseur de capture (lib/capture/parser.ts, qui tourne dans le navigateur) et par celui du texte collé
// (lib/parse-annonce.ts). Ce module n'importe jamais la table des communes (lib/communes.ts, serveur seulement) : il
// reconnaît la FORME d'un lieu (« Paris 20e », « 31000 Toulouse »), la validité du code postal est vérifiée ensuite par
// /api/communes (lib/capture/index.ts).
//
// Principe constant : en cas de doute on ne devine rien, ou on le dit (fiabilité « repli » = « à vérifier »).

export type Rel = 'ancre' | 'repli' | 'absent';

/** Minuscules sans accents. */
export const normText = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// ---------- Lieu ----------

export type LieuRead = {
  /** Code postal à 5 chiffres, ou null. « Paris 20e » → 75020, « Lyon 3e » → 69003, « Marseille 4e » → 13004. */
  codePostal: string | null;
  /** Arrondissement de Marseille (1..16) quand le code retenu en est un : champ historique, sinon null. */
  arrondissement: number | null;
  why: string;
  rel: Rel;
  /** Arrondissements de Marseille cités quand la page se contredit (≥ 2, ordre croissant) ; vide sinon. */
  cited: number[];
};

const ARRONDISSEMENTS: Record<string, { max: number; cp: (n: number) => string; label: string }> = {
  marseille: { max: 16, cp: (n) => `130${String(n).padStart(2, '0')}`, label: 'Marseille' },
  paris: { max: 20, cp: (n) => `750${String(n).padStart(2, '0')}`, label: 'Paris' },
  lyon: { max: 9, cp: (n) => `6900${n}`, label: 'Lyon' },
};

/** Codes des arrondissements de Marseille, Paris et Lyon : valides par construction (pas besoin de la table). */
export const BIG_CITY_CODE = /^(?:130(?:0[1-9]|1[0-6])|750(?:0[1-9]|1\d|20)|75116|6900[1-9])$/;

/** Code postal métropolitain (01 à 95, Corse comprise) ou d'outre-mer (97, 98). */
const POSTAL_SHAPE = /^(?:0[1-9]|[1-8]\d|9[0-5]|97|98)\d{3}$/;

/** Lignes d'adresse postale (agence : « 24 rue … 13007 Marseille 7e ») : elles ne décrivent pas le bien. */
const STREET = /\b(rue|avenue|av\.|boulevard|bd|chemin|impasse|cours|traverse|allee|place|quai)\b/;
/** Un nombre à 5 chiffres précédé d'un de ces mots est une référence, un numéro, un montant… jamais un code postal. */
const NOT_A_CODE_BEFORE = /(?:ref|reference|n°|no|num|numero|id|mandat|dossier|tel|telephone|siret|siren|rcs|dpe|ademe)\W*$/;
const NOT_A_CODE_AFTER = /^\s*(?:€|eur\b|euros?\b|m\s*[²2]|kwh|kg\b|%|\/)/;

/** Mots collés à un nombre de 5 chiffres qui ne sont pas un nom de commune. */
const NOT_A_NAME = new Set(['et', 'ou', 'puis', 'avec', 'pour', 'soit', 'annonce', 'prix', 'code', 'lot', 'bien', 'page', 'offre', 'visite', 'agence', 'honoraires', 'charges']);

type Hit = { cp: string; src: string; strong: boolean; arr: number | null };

/**
 * Cherche le lieu dans des lignes de texte.
 *  - « Paris 20e », « Lyon 3e », « Marseille 4e » (et « Marseille (4e) ») → code postal de l'arrondissement, lu ;
 *  - un code postal d'arrondissement (75020, 69003, 13004) → lu ;
 *  - un autre code postal à 5 chiffres collé à un nom de commune (« 31000 Toulouse », « Saint-Étienne 42000 ») → lu ;
 *  - un code à 5 chiffres isolé → « à vérifier », et seulement si la page n'en donne aucun autre ;
 *  - un nom de quartier (« Père Lachaise - Réunion ») n'est jamais pris pour une commune : seuls un nombre
 *    d'arrondissement ou un code postal sont reconnus.
 * `streetFilter` : ignore les lignes d'adresse postale (capture d'une page d'annonce avec le pied de page de l'agence).
 * `bareArrondissement` : « 4e arrondissement » seul (texte collé) → Marseille, ou Paris / Lyon si le texte les cite.
 */
export function readLieu(lines: string[], opts: { streetFilter?: boolean; bareArrondissement?: boolean } = {}): LieuRead {
  const strongHits: Hit[] = [];
  const bareHits: Hit[] = [];
  const all = normText(lines.join('\n'));
  for (const raw of lines) {
    const t = normText(raw);
    if (opts.streetFilter && STREET.test(t)) continue;
    for (const m of t.matchAll(/\b(marseille|paris|lyon)[\s,(–-]*(\d{1,2})\s*(?:(?:er|e|eme)\b|°)(?!\s*etage)/g)) {
      const city = ARRONDISSEMENTS[m[1]];
      const n = Number(m[2]);
      if (n >= 1 && n <= city.max) strongHits.push({ cp: city.cp(n), src: `« ${city.label} ${n}${n === 1 ? 'er' : 'e'} »`, strong: false, arr: m[1] === 'marseille' ? n : null });
    }
    for (const m of t.matchAll(/(?<!\d)(?<!\d[.,])(\d{5})(?!\d)(?![.,]\d)/g)) {
      const cp = m[1];
      if (!POSTAL_SHAPE.test(cp)) continue;
      const before = t.slice(Math.max(0, m.index! - 14), m.index!);
      const after = t.slice(m.index! + 5);
      if (NOT_A_CODE_BEFORE.test(before) || NOT_A_CODE_AFTER.test(after)) continue;
      const mars = cp.match(/^130(0[1-9]|1[0-6])$/);
      if (BIG_CITY_CODE.test(cp)) {
        strongHits.push({ cp, src: `code postal ${cp}`, strong: true, arr: mars ? Number(mars[1]) : null });
        continue;
      }
      // Autre commune : « 31000 Toulouse », « Saint-Etienne 42000 », « (31000) » collé à un nom → lu ; code isolé → à vérifier.
      const nameBefore = before.match(/([a-z]{2,})[\s,(\-–]*$/);
      const nameAfter = after.match(/^[\s,)\-–]*([a-z]{2,})/);
      const named = /code\s*postal\s*:?\s*$/.test(before) || (nameBefore != null && !NOT_A_NAME.has(nameBefore[1])) || (nameAfter != null && !NOT_A_NAME.has(nameAfter[1]));
      (named ? strongHits : bareHits).push({ cp, src: `code postal ${cp}`, strong: true, arr: null });
    }
    if (opts.bareArrondissement) {
      for (const m of t.matchAll(/\b(\d{1,2})\s*(?:er|ere|e|eme)\s*arrondissement/g)) {
        const city = /\bparis\b/.test(all) && !/\bmarseille\b/.test(all) ? 'paris' : /\blyon\b/.test(all) && !/\bmarseille\b/.test(all) ? 'lyon' : 'marseille';
        const n = Number(m[1]);
        if (n >= 1 && n <= ARRONDISSEMENTS[city].max) strongHits.push({ cp: ARRONDISSEMENTS[city].cp(n), src: `« ${n}e arrondissement »`, strong: false, arr: city === 'marseille' ? n : null });
      }
    }
  }

  const hits = strongHits.length ? strongHits : bareHits;
  if (!hits.length) return { codePostal: null, arrondissement: null, why: 'aucun lieu', rel: 'absent', cited: [] };
  const distinct = [...new Set(hits.map((h) => h.cp))];
  const bare = strongHits.length === 0;
  if (distinct.length === 1) {
    const h = hits[0];
    return { codePostal: h.cp, arrondissement: h.arr, why: bare ? `${h.src} sans nom de commune : à vérifier` : h.src, rel: bare ? 'repli' : 'ancre', cited: [] };
  }
  if (bare) return { codePostal: null, arrondissement: null, why: `plusieurs codes à 5 chiffres sans nom de commune (${distinct.join(', ')}) : rien deviné`, rel: 'absent', cited: [] };
  // Ambigu : le code postal explicite l'emporte, sinon le lieu le plus cité ; toujours « à vérifier ».
  const coded = hits.find((h) => h.strong);
  const counts = new Map<string, number>();
  for (const h of hits) counts.set(h.cp, (counts.get(h.cp) ?? 0) + 1);
  const cp = coded ? coded.cp : [...counts.entries()].sort((x, y) => y[1] - x[1])[0][0];
  const chosen = hits.find((h) => h.cp === cp)!;
  const onlyMarseille = hits.every((h) => h.arr != null);
  const names = onlyMarseille ? distinct.map((c) => Number(c.slice(3))).sort((a, b) => a - b).join(' et ') : distinct.join(' et ');
  const noun = onlyMarseille ? 'arrondissements' : 'codes postaux';
  return {
    codePostal: cp,
    arrondissement: chosen.arr,
    why: `${noun} discordants dans la page (${names}) : ${coded ? `retenu celui du ${coded.src}` : `retenu ${onlyMarseille ? Number(cp.slice(3)) : cp}`}, à vérifier`,
    rel: 'repli',
    cited: onlyMarseille ? distinct.map((c) => Number(c.slice(3))).sort((a, b) => a - b) : [],
  };
}

// ---------- Type de bien ----------

export type TypeBien = 'maison' | 'appartement';
export type TypeBienRead = { v: TypeBien | null; why: string; rel: Rel };

// « maison de retraite », « maison de quartier »… ne sont pas le type du bien.
const MAISON = /\b(?:maisons?|villas?)\b(?!\s+(?:de retraite|de quartier|medicale|de sante|des\b|du\b|d'?hotes?))/;
const APPART = /\b(?:appartements?|studios?)\b/;
const PIECES = /\b(?:[2-5]\s*pieces?|t[2-5])\b/;

/**
 * « maison », « villa » → maison ; « appartement », « studio » → appartement ; « 2 pièces » à « 5 pièces » et « T2 » à
 * « T5 » → appartement, mais « à vérifier » (une maison compte aussi ses pièces) sauf si « maison » ou « villa » est écrit.
 * Les deux types cités (« maison » dans une description d'appartement) : le premier cité (le titre) l'emporte, « à vérifier ».
 */
export function readTypeBien(lines: string[]): TypeBienRead {
  const t = normText(lines.join('\n'));
  const m = t.search(MAISON);
  const a = t.search(APPART);
  if (m >= 0 && a >= 0) {
    const v: TypeBien = m < a ? 'maison' : 'appartement';
    return { v, why: `« maison » et « appartement » cités : le premier (${v}) est retenu, à vérifier`, rel: 'repli' };
  }
  if (m >= 0) return { v: 'maison', why: '« maison » / « villa »', rel: 'ancre' };
  if (a >= 0) return { v: 'appartement', why: '« appartement » / « studio »', rel: 'ancre' };
  const p = t.match(PIECES);
  if (p) return { v: 'appartement', why: `« ${p[0]} » : type probable, à vérifier`, rel: 'repli' };
  return { v: null, why: 'aucun type de bien', rel: 'absent' };
}

// ---------- Surface ----------

/**
 * Plusieurs surfaces citées : la première (haut de page). Si elle est entière et qu'une valeur décimale l'arrondit
 * (titre « 27 m² », fiche « 26,83 m² »), la valeur décimale est la bonne.
 */
export function pickSurface(cands: number[]): { v: number; decimal: boolean } | null {
  if (!cands.length) return null;
  const first = cands[0];
  if (Number.isInteger(first)) {
    const precise = cands.find((c) => !Number.isInteger(c) && Math.round(c) === first);
    if (precise != null) return { v: precise, decimal: true };
  }
  return { v: first, decimal: false };
}
