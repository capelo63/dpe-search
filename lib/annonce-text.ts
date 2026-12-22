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

export type LieuCandidate = { codePostal: string; noms: string[] };

export type LieuRead = {
  /** Code postal à 5 chiffres, ou null. « Paris 20e » → 75020, « Lyon 3e » → 69003, « Marseille 4e » → 13004. */
  codePostal: string | null;
  /** Arrondissement de Marseille (1..16) quand le code retenu en est un : champ historique, sinon null. */
  arrondissement: number | null;
  why: string;
  rel: Rel;
  /** Arrondissements de Marseille cités quand la page se contredit (≥ 2, ordre croissant) ; vide sinon. */
  cited: number[];
  /**
   * Codes postaux (autres que les arrondissements de Paris, Lyon, Marseille) lus à côté de mots qui pourraient être leur
   * commune : à vérifier auprès de /api/communes (le nom doit être celui de la commune de ce code), car l'OCR lit aussi du
   * bruit. Rempli seulement quand aucun arrondissement n'est lu ; jamais proposé tel quel.
   */
  candidates: LieuCandidate[];
};

const ARRONDISSEMENTS: Record<string, { max: number; cp: (n: number) => string; label: string }> = {
  marseille: { max: 16, cp: (n) => `130${String(n).padStart(2, '0')}`, label: 'Marseille' },
  paris: { max: 20, cp: (n) => `750${String(n).padStart(2, '0')}`, label: 'Paris' },
  lyon: { max: 9, cp: (n) => `6900${n}`, label: 'Lyon' },
};

/** Codes des arrondissements de Marseille, Paris et Lyon : valides par construction (pas besoin de la table). */
export const BIG_CITY_CODE = /^(?:130(?:0[1-9]|1[0-6])|750(?:0[1-9]|1\d|20)|75116|6900[1-9])$/;
const BIG_CITY_OF = (cp: string): 'marseille' | 'paris' | 'lyon' => (cp.startsWith('13') ? 'marseille' : cp.startsWith('75') ? 'paris' : 'lyon');

/** Code postal de France hexagonale (01 à 95, Corse comprise) ou d'outre-mer (97, 98). */
const POSTAL_SHAPE = /^(?:0[1-9]|[1-8]\d|9[0-5]|97|98)\d{3}$/;

/** Lignes d'adresse postale (agence : « 24 rue … 13007 Marseille 7e ») : elles ne décrivent pas le bien. */
export const STREET = /\b(rue|avenue|av\.|boulevard|bd|chemin|impasse|cours|traverse|allee|place|quai)\b/;
/** Un nombre à 5 chiffres précédé d'un de ces mots est une référence, un numéro, un montant… jamais un code postal. */
const NOT_A_CODE_BEFORE = /(?:ref|reference|n°|no|num|numero|id|mandat|dossier|tel|telephone|siret|siren|rcs|dpe|ademe)\W*$/;
const NOT_A_CODE_AFTER = /^\s*(?:€|eur\b|euros?\b|m\s*[²2]|kwh|kg\b|%|\/|k\b)/;
const SEP = '[\\s,()\\-–·|:]';

type Hit = { cp: string; src: string; titre: boolean; arr: number | null };

/** Mots lus juste avant / après un code (lettres seulement), pour reconnaître le nom de la commune. */
function wordsAround(t: string, index: number): { before: string[]; after: string[] } {
  const bm = t.slice(Math.max(0, index - 48), index).match(new RegExp(`((?:[a-z][a-z'’-]*${SEP}+){1,4})$`));
  const before = bm ? bm[1].match(/[a-z][a-z'’-]*/g) ?? [] : [];
  const am = t.slice(index + 5, index + 53).match(new RegExp(`^(?:${SEP}*[a-z][a-z'’-]*){1,4}`));
  const after = am ? am[0].match(/[a-z][a-z'’-]*/g) ?? [] : [];
  return { before, after };
}

const phrase = (ws: string[]) => ws.join(' ').replace(/['’-]/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * Cherche le lieu dans des lignes de texte. Règles (une capture de page d'annonce est pleine de bruit : carte, prix,
 * numéros, pied de page de l'agence) :
 *  - SEULS un arrondissement écrit (« Paris 20e », « Lyon 3e », « Marseille 4e ») ou un code d'arrondissement accompagné
 *    du nom de sa ville (« 13004 Marseille ») sont lus d'emblée ; un code seul (« 13004 », « 18000 ») n'est JAMAIS un lieu ;
 *  - « 13004 Marseille 4e (Cinq Avenues) » (code + ville + arrondissement, le sous-titre d'une annonce) l'emporte sur les
 *    simples mentions du texte ;
 *  - plusieurs lieux incohérents : rien n'est proposé (« non lu ») ;
 *  - un autre code postal n'est lu que s'il est collé au nom de SA commune : l'appelant vérifie `candidates`
 *    auprès de /api/communes ; sans nom de commune vérifié, il est écarté ;
 *  - un nom de quartier (« Père Lachaise - Réunion ») n'est jamais pris pour une commune.
 * `streetFilter` : ignore les lignes d'adresse postale (agence).
 * `bareArrondissement` : « 4e arrondissement » seul (texte collé) → Marseille, ou Paris / Lyon si le texte les cite.
 */
export function readLieu(lines: string[], opts: { streetFilter?: boolean; bareArrondissement?: boolean } = {}): LieuRead {
  const hits: Hit[] = [];
  const generic: LieuCandidate[] = [];
  const all = normText(lines.join('\n'));
  for (const raw of lines) {
    const t = normText(raw);
    if (opts.streetFilter && STREET.test(t)) continue;
    for (const m of t.matchAll(/\b(marseille|paris|lyon)[\s,(–-]*(\d{1,2})\s*(?:(?:er|e|eme)\b|°)(?!\s*etage)/g)) {
      const city = ARRONDISSEMENTS[m[1]];
      const n = Number(m[2]);
      if (n < 1 || n > city.max) continue;
      const cp = city.cp(n);
      const titre = new RegExp(`${cp}${SEP}*$`).test(t.slice(Math.max(0, m.index! - 14), m.index!)) || new RegExp(`^[^a-z0-9]*${cp}`).test(t.slice(m.index! + m[0].length, m.index! + m[0].length + 10));
      hits.push({ cp, src: `« ${city.label} ${n}${n === 1 ? 'er' : 'e'} »`, titre, arr: m[1] === 'marseille' ? n : null });
    }
    for (const m of t.matchAll(/(?<!\d)(?<!\d[.,])(\d{5})(?!\d)(?![.,]\d)/g)) {
      const cp = m[1];
      if (!POSTAL_SHAPE.test(cp)) continue;
      const before = t.slice(Math.max(0, m.index! - 14), m.index!);
      const after = t.slice(m.index! + 5);
      if (NOT_A_CODE_BEFORE.test(before) || NOT_A_CODE_AFTER.test(after)) continue;
      const { before: wb, after: wa } = wordsAround(t, m.index!);
      if (BIG_CITY_CODE.test(cp)) {
        // Le code d'un arrondissement ne compte qu'avec le nom de sa ville à côté.
        const city = BIG_CITY_OF(cp);
        // « 13004 Marseille 4e » (sous-titre) ou « Marseille 4e (13004) » (fil d'Ariane) : le code accompagne sa ville et son arrondissement.
        const titre = new RegExp(`^${SEP}*${city}${SEP}*\\d{1,2}\\s*(?:er|e|eme)\\b`).test(after) || new RegExp(`${city}${SEP}*\\d{1,2}\\s*(?:er|e|eme)${SEP}*$`).test(t.slice(Math.max(0, m.index! - 24), m.index!));
        if (!titre && !wb.slice(-3).includes(city) && !wa.slice(0, 3).includes(city)) continue;
        const mars = cp.match(/^130(0[1-9]|1[0-6])$/);
        hits.push({ cp, src: `code postal ${cp}`, titre, arr: mars ? Number(mars[1]) : null });
        continue;
      }
      const noms = [...new Set([...Array.from({ length: wa.length }, (_, i) => phrase(wa.slice(0, i + 1))), ...Array.from({ length: wb.length }, (_, i) => phrase(wb.slice(i)))])]
        .filter((p) => /^[a-z ]{3,40}$/.test(p) && p.split(' ').some((w) => w.length >= 3))
        .slice(0, 8);
      if (noms.length) generic.push({ codePostal: cp, noms });
    }
    if (opts.bareArrondissement) {
      for (const m of t.matchAll(/\b(\d{1,2})\s*(?:er|ere|e|eme)\s*arrondissement/g)) {
        const city = /\bparis\b/.test(all) && !/\bmarseille\b/.test(all) ? 'paris' : /\blyon\b/.test(all) && !/\bmarseille\b/.test(all) ? 'lyon' : 'marseille';
        const n = Number(m[1]);
        if (n >= 1 && n <= ARRONDISSEMENTS[city].max) hits.push({ cp: ARRONDISSEMENTS[city].cp(n), src: `« ${n}e arrondissement »`, titre: false, arr: city === 'marseille' ? n : null });
      }
    }
  }

  if (!hits.length) {
    const seen = new Set<string>();
    const candidates = generic.filter((g) => (seen.has(g.codePostal) ? false : (seen.add(g.codePostal), true))).slice(0, 6);
    return { codePostal: null, arrondissement: null, why: candidates.length ? `codes à vérifier auprès de la table des communes (${candidates.map((c) => c.codePostal).join(', ')})` : 'aucun lieu', rel: 'absent', cited: [], candidates };
  }
  // Le sous-titre (« 13004 Marseille 4e ») passe avant les simples mentions du texte.
  const titres = hits.filter((h) => h.titre);
  const pool = titres.length ? titres : hits;
  const distinct = [...new Set(pool.map((h) => h.cp))];
  if (distinct.length === 1) {
    const h = pool[0];
    return { codePostal: h.cp, arrondissement: h.arr, why: titres.length ? `${h.src} (ville, arrondissement et code ensemble : sous-titre ou fil d'Ariane)` : h.src, rel: 'ancre', cited: [], candidates: [] };
  }
  // Incohérent : rien n'est proposé. Pour Marseille la liste des arrondissements cités reste connue (message du récap).
  const onlyMarseille = pool.every((h) => h.arr != null);
  const names = onlyMarseille ? distinct.map((c) => Number(c.slice(3))).sort((a, b) => a - b).join(' et ') : distinct.join(' et ');
  return {
    codePostal: null,
    arrondissement: null,
    why: `${onlyMarseille ? 'arrondissements' : 'codes postaux'} discordants dans la page (${names}) : rien proposé`,
    rel: 'absent',
    cited: onlyMarseille ? distinct.map((c) => Number(c.slice(3))).sort((a, b) => a - b) : [],
    candidates: [],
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
