// Pré-remplissage du parcours /recherche depuis le texte collé d'une annonce
// — sans IA, juste des heuristiques regex volontairement prudentes : en cas
// de doute, on ne devine rien (la question correspondante reste posée dans
// le parcours plutôt que de risquer une valeur fausse). Les valeurs trouvées
// restent toujours affichées et modifiables avant la recherche (écran récap
// "On a compris ça, c'est bon ?", cf. app/recherche).

import { pickSurface, readLieu, readTypeBien, type TypeBien } from '@/lib/annonce-text';

export type ParsedAnnonce = {
  conso?: number;
  ges?: number;
  /** Numéro d'étage du logement (RDC = 0) — jamais le nombre d'étages de l'immeuble. */
  etage?: number;
  /** Code postal du bien, partout en France (« Paris 20e » → 75020, « Lyon 3e » → 69003, « Marseille 4e » → 13004). */
  codePostal?: string;
  /** Maison (« maison », « villa ») ou appartement (« appartement », « studio », « T2 » à « T5 », « 2 à 5 pièces »). */
  typeBien?: TypeBien;
  surface?: number;
  /** Date de réalisation du DPE (AAAA-MM-JJ) — lue uniquement par l'import de capture. */
  dateDpe?: string;
  /** Année de construction — lue uniquement par l'import de capture (±1 an côté recherche). */
  anneeConstruction?: number;
  /** Énergie finale annuelle (kWh/an), facultative (capture d'écran). */
  energieFinaleKwh?: number;
  /** Nombre d'étages de l'immeuble (« 3e étage sur 4 » → 4, « Étage 5/6 » → 6). */
  nbNiveaux?: number;
  /** Proportion (0-1) des champs "question" (conso/ges/etage/code postal) trouvés. Purement informatif. */
  confidence: number;
};

function toNumber(raw: string): number {
  return parseFloat(raw.replace(',', '.'));
}

function matchInRange(re: RegExp, text: string, min: number, max: number): number | undefined {
  const m = text.match(re);
  if (!m) return undefined;
  const n = toNumber(m[1]);
  if (Number.isNaN(n) || n < min || n > max) return undefined;
  return n;
}

/**
 * Conso EP : "296 kWh/m²/an", "296kWhEP", "296 kWh ep", ou en repli "DPE : 296".
 * Hors 0-1000, on considère la valeur aberrante (probable faux positif sur
 * un autre nombre de l'annonce) et on ne retient rien.
 */
function parseConso(text: string): number | undefined {
  const kwh = matchInRange(/(\d{1,4}(?:[.,]\d+)?)\s*kwh\s*(?:ep)?(?:\s*\/?\s*m[²2]\s*\/?\s*an)?/i, text, 0, 1000);
  if (kwh != null) return kwh;
  return matchInRange(/\bdpe\s*[:\-]?\s*(\d{1,4}(?:[.,]\d+)?)/i, text, 0, 1000);
}

/**
 * Émission GES : "54 kg CO2/m²/an", "54kgCO₂", ou en repli "GES : 54". Même
 * logique de plage de sécurité (0-200, bien au-delà des émissions GES
 * réglementaires les plus mauvaises classes).
 */
function parseGes(text: string): number | undefined {
  const kg = matchInRange(
    /(\d{1,4}(?:[.,]\d+)?)\s*kg\s*(?:eq\.?\s*)?co[₂2]\s*(?:\/?\s*m[²2]\s*\/?\s*an)?/i,
    text,
    0,
    200
  );
  if (kg != null) return kg;
  return matchInRange(/\bges\s*[:\-]?\s*(\d{1,4}(?:[.,]\d+)?)/i, text, 0, 200);
}

const ETAGE_MOTS: Record<string, number> = {
  premier: 1,
  première: 1,
  deuxième: 2,
  second: 2,
  seconde: 2,
  troisième: 3,
  quatrième: 4,
  cinquième: 5,
  sixième: 6,
  septième: 7,
  huitième: 8,
};

/**
 * Étage DU LOGEMENT (RDC = 0). Piège explicitement géré : "immeuble de 5
 * étages" ne doit jamais être pris pour l'étage du logement — les motifs
 * ci-dessous exigent tous soit une ordinale ("2e", "2ème", "2nd", "deuxième")
 * soit "RDC"/"rez-de-chaussée", jamais un simple "N étages" au pluriel qui
 * décrit la hauteur du bâtiment.
 */
function parseEtage(text: string): number | undefined {
  if (/\b(rdc|rez[\s-]de[\s-]chauss[ée]e)\b/i.test(text)) return 0;

  const surTotal = text.match(/(?<![a-zà-ÿ])[ée]tage\s*:?\s*(\d{1,2})\s*(?:\/|sur)\s*\d{1,2}\b/i);
  if (surTotal) return Number(surTotal[1]);

  const numeroOrdinal = text.match(/\b(\d{1,2})\s*(?:er|ère|ème|eme|e|nd)\s*[ée]tage\b/i);
  if (numeroOrdinal) return Number(numeroOrdinal[1]);

  const auNumero = text.match(/\bau\s+(\d{1,2})\s*(?:er|ère|ème|eme|e|nd)\b/i);
  if (auNumero) return Number(auNumero[1]);

  const motOrdinal = text.match(/\b(premier|première|deuxième|second|seconde|troisième|quatrième|cinquième|sixième|septième|huitième)\s*[ée]tage\b/i);
  if (motOrdinal) return ETAGE_MOTS[motOrdinal[1].toLowerCase()];

  return undefined;
}

/**
 * Nombre d'étages de l'immeuble : « 3e étage sur 4 » → 4, « Étage 5/6 » → 6 ; jamais inférieur à l'étage du logement.
 * « immeuble de 5 étages » n'est pas lu (formule trop libre : on ne devine pas).
 */
function parseNbNiveaux(text: string): number | undefined {
  const m = text.match(/\b(\d{1,2})\s*(?:er|ère|ème|eme|e|nd)\s*[ée]tage\s+sur\s+(\d{1,2})\b/i) ?? text.match(/(?<![a-zà-ÿ])[ée]tage\s*:?\s*(\d{1,2})\s*(?:\/|sur)\s*(\d{1,2})\b/i);
  if (!m) return undefined;
  const [etage, total] = [Number(m[1]), Number(m[2])];
  return total >= 1 && total <= 60 && total >= etage ? total : undefined;
}

/** Surface : la valeur décimale quand elle est présente (« 26,83 m² »), le titre pouvant l'arrondir (« 27 m² »). */
function parseSurface(text: string): number | undefined {
  const cands: number[] = [];
  for (const m of text.matchAll(/(\d{1,4}(?:[.,]\d+)?)\s*m[²2](?!\s*\/)/gi)) {
    const n = toNumber(m[1]);
    if (!Number.isNaN(n) && n >= 1 && n <= 1000) cands.push(n);
  }
  return pickSurface(cands)?.v;
}

export function parseAnnonce(text: string): ParsedAnnonce {
  const conso = parseConso(text);
  const ges = parseGes(text);
  const etage = parseEtage(text);
  const lieu = readLieu(text.split('\n'), { bareArrondissement: true });
  const codePostal = lieu.codePostal ?? undefined;
  const typeBien = readTypeBien([text]).v ?? undefined;
  const nbNiveaux = parseNbNiveaux(text);
  const surface = parseSurface(text);

  const questionFields = [conso, ges, etage, codePostal];
  const confidence = questionFields.filter((v) => v != null).length / questionFields.length;

  return { conso, ges, etage, codePostal, typeBien, nbNiveaux, surface, confidence };
}
