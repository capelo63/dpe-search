// Pré-remplissage du parcours /recherche depuis le texte collé d'une annonce
// — sans IA, juste des heuristiques regex volontairement prudentes : en cas
// de doute, on ne devine rien (la question correspondante reste posée dans
// le parcours plutôt que de risquer une valeur fausse). Les valeurs trouvées
// restent toujours affichées et modifiables avant la recherche (écran récap
// "On a compris ça, c'est bon ?", cf. app/recherche).

export type ParsedAnnonce = {
  conso?: number;
  ges?: number;
  /** Numéro d'étage du logement (RDC = 0) — jamais le nombre d'étages de l'immeuble. */
  etage?: number;
  /** Code postal Marseille (13001-13016). */
  arrondissement?: string;
  surface?: number;
  prix?: number;
  /** Date de réalisation du DPE (AAAA-MM-JJ) — lue uniquement par l'import de capture. */
  dateDpe?: string;
  /** Année de construction — lue uniquement par l'import de capture (±1 an côté recherche). */
  anneeConstruction?: number;
  /** Proportion (0-1) des champs "question" (conso/ges/etage/arrondissement) trouvés. Purement informatif. */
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

  const numeroOrdinal = text.match(/\b(\d{1,2})\s*(?:er|ère|ème|eme|e|nd)\s*[ée]tage\b/i);
  if (numeroOrdinal) return Number(numeroOrdinal[1]);

  const auNumero = text.match(/\bau\s+(\d{1,2})\s*(?:er|ère|ème|eme|e|nd)\b/i);
  if (auNumero) return Number(auNumero[1]);

  const motOrdinal = text.match(/\b(premier|première|deuxième|second|seconde|troisième|quatrième|cinquième|sixième|septième|huitième)\s*[ée]tage\b/i);
  if (motOrdinal) return ETAGE_MOTS[motOrdinal[1].toLowerCase()];

  return undefined;
}

/**
 * Arrondissement Marseille -> code postal 13001-13016. Exige le mot
 * "Marseille" ou "arrondissement" accolé au nombre pour ne jamais confondre
 * avec un étage ("2e étage" ne doit jamais devenir l'arrondissement 2).
 */
function parseArrondissement(text: string): string | undefined {
  const codePostal = text.match(/\b(130(?:0[1-9]|1[0-6]))\b/);
  if (codePostal) return codePostal[1];

  const avecMarseille = text.match(/marseille\s+(\d{1,2})\s*(?:er|ère|ème|eme|e)\b/i);
  const avecArrondissement = text.match(/\b(\d{1,2})\s*(?:er|ère|ème|eme|e)\s*arrondissement/i);
  const m = avecMarseille ?? avecArrondissement;
  if (!m) return undefined;

  const n = Number(m[1]);
  if (n < 1 || n > 16) return undefined;
  return `130${String(n).padStart(2, '0')}`;
}

/** Informatif seulement (section détails) : best-effort, ne bloque rien. */
function parseSurface(text: string): number | undefined {
  return matchInRange(/(\d{1,4}(?:[.,]\d+)?)\s*m[²2](?!\s*\/)/i, text, 1, 1000);
}

/** Informatif seulement (section détails) : best-effort, ne bloque rien. */
function parsePrix(text: string): number | undefined {
  const avecDevise = text.match(/(\d{1,3}(?:[\s ]\d{3})*)\s*(?:€|euros?)/i);
  if (avecDevise) {
    const n = Number(avecDevise[1].replace(/[\s ]/g, ''));
    if (!Number.isNaN(n) && n > 0) return n;
  }
  const avecLabel = text.match(/prix\s*[:\-]?\s*(\d{1,3}(?:[\s ]\d{3})*)/i);
  if (avecLabel) {
    const n = Number(avecLabel[1].replace(/[\s ]/g, ''));
    if (!Number.isNaN(n) && n > 0) return n;
  }
  return undefined;
}

export function parseAnnonce(text: string): ParsedAnnonce {
  const conso = parseConso(text);
  const ges = parseGes(text);
  const etage = parseEtage(text);
  const arrondissement = parseArrondissement(text);
  const surface = parseSurface(text);
  const prix = parsePrix(text);

  const questionFields = [conso, ges, etage, arrondissement];
  const confidence = questionFields.filter((v) => v != null).length / questionFields.length;

  return { conso, ges, etage, arrondissement, surface, prix, confidence };
}
