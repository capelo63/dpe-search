import {
  AFFINAGES_PAR_HEURE,
  AFFINAGES_PAR_RECHERCHE,
  BDNB_ALERTE_MENSUELLE,
  BDNB_PLAFOND_MENSUEL,
  MODIFICATIONS_GRATUITES_PAR_MOIS,
  RECHERCHES_PAR_MINUTE,
  VOIR_BATIMENT_PAR_HEURE,
  limiteRecherchesMensuelle,
} from '@/lib/limites';
import { describeKey } from '@/lib/contact-quota';

// Compteurs partagés entre instances (quotas et limites de débit), dans la table `dpe_compteur`
// (supabase/migrations/20261219_quotas.sql). Écriture UNIQUEMENT ici, côté serveur, avec la clé « service role » :
// la table est fermée à tous les autres rôles. Même méthode que lib/contact-quota.ts : appel REST direct, clé dans l'en-tête
// `apikey` seul (jamais en Authorization), profils de schéma `public`, appel RPC /rest/v1/rpc/<fonction>.
// Ce module et lib/contact-quota.ts sont les SEULS à lire SUPABASE_SERVICE_ROLE_KEY (test dans tests/quotas.spec.ts).
//
// Échec fermé : si le compteur est illisible (base injoignable, migration non jouée, clé absente), les fonctions renvoient
// `null` et l'appelant REFUSE (503 « indisponible ») au lieu de laisser passer. Les périodes (mois civil à Paris, heure,
// minute) sont calculées par la base, jamais par l'horloge de Node.

const TIMEOUT_MS = 8_000;

export type Granularite = 'mois' | 'jour' | 'heure' | 'minute' | 'tout';

export type Reservation = {
  ok: boolean;
  /** Valeur du compteur (après réservation si ok, sinon valeur actuelle). */
  valeur: number;
  /** Période réservée : à repasser à `liberer` pour un remboursement exact. */
  periode: string;
  /** Fin de la période (ISO), `null` pour « tout ». */
  renouvellement: string | null;
  /** Secondes jusqu'au renouvellement. */
  reessayerDans: number | null;
};

export type Lecture = { valeur: number; periode: string; renouvellement: string | null; reessayerDans: number | null };

function config(): { base: string; key: string } | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) return null;
  return { base: url.replace(/\/+$/, ''), key };
}

export const compteursConfigures = (): boolean => config() !== null;

function logEchec(fn: string, status: number, code: string | null, message: string | null): void {
  const { kind, length } = describeKey(process.env.SUPABASE_SERVICE_ROLE_KEY);
  // Fonction ou table absente : la migration n'a pas été jouée (PGRST202 : fonction inconnue de PostgREST ; 42883 / 42P01).
  const absente = code === 'PGRST202' || code === '42883' || code === '42P01' || code === 'PGRST205';
  console.warn(
    `[quota] ${fn} impossible : HTTP ${status}, code ${code ?? '-'}` +
      (absente ? ' — fonction ou table des compteurs absente : migration supabase/migrations/20261219_quotas.sql non jouée ?' : '') +
      `, message « ${(message ?? '-').replace(/\s+/g, ' ').slice(0, 200)} » ; clé ${kind}…, ${length} caractères`
  );
}

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T | null> {
  const cfg = config();
  if (!cfg) {
    console.warn(`[quota] ${fn} impossible : NEXT_PUBLIC_SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY absente`);
    return null;
  }
  let res: Response;
  try {
    res = await fetch(`${cfg.base}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: {
        apikey: cfg.key,
        accept: 'application/json',
        'content-type': 'application/json',
        'accept-profile': 'public',
        'content-profile': 'public',
      },
      body: JSON.stringify(args),
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    console.warn(`[quota] ${fn} impossible : ${(err as Error)?.name === 'TimeoutError' ? 'délai dépassé' : 'réseau'}`);
    return null;
  }
  const text = await res.text().catch(() => '');
  if (!res.ok) {
    let j: { code?: string; message?: string } = {};
    try {
      j = JSON.parse(text);
    } catch {
      j = { message: text };
    }
    logEchec(fn, res.status, j.code ?? null, j.message ?? null);
    return null;
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    logEchec(fn, res.status, null, 'réponse illisible');
    return null;
  }
}

type RowReservation = { ok: boolean; valeur: number; periode: string; renouvellement: string | null; reessayer_dans: number | null };
type RowLecture = { valeur: number; periode: string; renouvellement: string | null; reessayer_dans: number | null };

/** Réserve `delta` sur le compteur si `valeur + delta <= limite` (atomique, côté base). `null` : compteur illisible. */
export async function reserver(portee: string, cle: string, granularite: Granularite, limite: number, delta = 1): Promise<Reservation | null> {
  const rows = await rpc<RowReservation[]>('reserver_compteur', { p_portee: portee, p_cle: cle, p_granularite: granularite, p_limite: limite, p_delta: delta });
  const r = Array.isArray(rows) ? rows[0] : null;
  if (!r || typeof r.ok !== 'boolean' || typeof r.valeur !== 'number' || typeof r.periode !== 'string') {
    if (rows !== null) logEchec('reserver_compteur', 200, null, 'réponse inattendue');
    return null;
  }
  return { ok: r.ok, valeur: r.valeur, periode: r.periode, renouvellement: r.renouvellement ?? null, reessayerDans: r.reessayer_dans ?? null };
}

/** Rembourse `delta` (jamais sous 0). Ne bloque jamais : renvoie false si le remboursement a échoué (journalisé). */
export async function liberer(portee: string, cle: string, periode: string, delta = 1): Promise<boolean> {
  const v = await rpc<number>('liberer_compteur', { p_portee: portee, p_cle: cle, p_periode: periode, p_delta: delta });
  return v !== null;
}

/** Valeur courante d'un compteur, sans rien réserver. `null` : illisible. */
export async function lire(portee: string, cle: string, granularite: Granularite): Promise<Lecture | null> {
  const rows = await rpc<RowLecture[]>('lire_compteur', { p_portee: portee, p_cle: cle, p_granularite: granularite });
  const r = Array.isArray(rows) ? rows[0] : null;
  if (!r || typeof r.valeur !== 'number' || typeof r.periode !== 'string') return null;
  return { valeur: r.valeur, periode: r.periode, renouvellement: r.renouvellement ?? null, reessayerDans: r.reessayer_dans ?? null };
}

// ---------------------------------------------------------------------------------------------------------------------
// Usages métier
// ---------------------------------------------------------------------------------------------------------------------

export const reserverRechercheMinute = (userId: string) => reserver('recherche_minute', userId, 'minute', RECHERCHES_PAR_MINUTE);
export const reserverRechercheMois = (userId: string) => reserver('recherche_mois', userId, 'mois', limiteRecherchesMensuelle());
export const reserverAffinageRecherche = (queryId: string) => reserver('affinage_recherche', queryId, 'tout', AFFINAGES_PAR_RECHERCHE);
export const reserverAffinageHeure = (userId: string) => reserver('affinage_heure', userId, 'heure', AFFINAGES_PAR_HEURE);
export const reserverVoirBatimentHeure = (userId: string) => reserver('voir_heure', userId, 'heure', VOIR_BATIMENT_PAR_HEURE);

// Modifications gratuites : une recherche décomptée pose un marqueur (compte + signature, mois civil) ; tant qu'il existe, relancer
// la même signature avec d'autres critères facultatifs ne coûte pas une recherche (dans la limite MODIFICATIONS_GRATUITES_PAR_MOIS).
/** Clé de compteur d'une signature pour un compte : `<user_id>:<signature>` (aucune valeur lisible). Voir lib/signature-recherche.ts. */
const cleSignature = (userId: string, signature: string): string => `${userId}:${signature}`;

export type EtatModifications = { marqueur: boolean; utilisees: number; restantes: number };

/** Lecture seule : marqueur et modifications gratuites déjà utilisées. `null` : compteur illisible (l'appelant refuse). */
export async function lireModifications(userId: string, signature: string): Promise<EtatModifications | null> {
  const cle = cleSignature(userId, signature);
  const m = await lire('recherche_signature', cle, 'mois');
  if (!m) return null;
  if (m.valeur < 1) return { marqueur: false, utilisees: 0, restantes: MODIFICATIONS_GRATUITES_PAR_MOIS };
  const a = await lire('affinement_signature', cle, 'mois');
  if (!a) return null;
  return { marqueur: true, utilisees: a.valeur, restantes: Math.max(0, MODIFICATIONS_GRATUITES_PAR_MOIS - a.valeur) };
}

/** Réserve une modification gratuite (atomique). `null` : illisible. */
export const reserverModification = (userId: string, signature: string) =>
  reserver('affinement_signature', cleSignature(userId, signature), 'mois', MODIFICATIONS_GRATUITES_PAR_MOIS);

/** Pose le marqueur « recherche décomptée » (limite 1). Un refus signifie « déjà présent » : ignoré. Un échec est journalisé seulement (le prochain essai sera décompté : sens sûr). */
export async function poserMarqueur(userId: string, signature: string): Promise<void> {
  await reserver('recherche_signature', cleSignature(userId, signature), 'mois', 1, 1);
}

export const libererModification = (userId: string, signature: string, periode: string) =>
  liberer('affinement_signature', cleSignature(userId, signature), periode);

export type QuotaRecherches = { utilisees: number; limite: number; restantes: number; renouvellement: string | null };

/** Recherches décomptées ce mois-ci pour un compte (lecture seule). `null` : compteur illisible. */
export async function lireQuotaRecherches(userId: string): Promise<QuotaRecherches | null> {
  const l = await lire('recherche_mois', userId, 'mois');
  if (!l) return null;
  const limite = limiteRecherchesMensuelle();
  return { utilisees: l.valeur, limite, restantes: Math.max(0, limite - l.valeur), renouvellement: l.renouvellement };
}

/** Affinages restants sur une recherche (lecture seule). `null` : illisible. */
export async function lireAffinagesRestants(queryId: string): Promise<number | null> {
  const l = await lire('affinage_recherche', queryId, 'tout');
  return l ? Math.max(0, AFFINAGES_PAR_RECHERCHE - l.valeur) : null;
}

export type ReservationBdnb = { ok: true } | { ok: false; raison: 'plafond' | 'illisible'; renouvellement: string | null };

/**
 * Réserve UNE requête HTTP vers la BDNB sur le compteur global du mois (tous comptes confondus). Alerte dans les journaux
 * (une fois par jour) à BDNB_ALERTE_MENSUELLE ; refus à BDNB_PLAFOND_MENSUEL. Compteur illisible : refus (échec fermé).
 */
export async function reserverRequeteBdnb(): Promise<ReservationBdnb> {
  const r = await reserver('bdnb_global', 'all', 'mois', BDNB_PLAFOND_MENSUEL, 1);
  if (!r) return { ok: false, raison: 'illisible', renouvellement: null };
  if (!r.ok) {
    const premiere = await reserver('bdnb_alerte', 'ferme', 'jour', 1, 1);
    if (premiere?.ok) console.warn(`[quota] BDNB : plafond mensuel atteint (${r.valeur} requêtes) : l'affinage est fermé jusqu'au renouvellement`);
    return { ok: false, raison: 'plafond', renouvellement: r.renouvellement };
  }
  if (r.valeur >= BDNB_ALERTE_MENSUELLE) {
    const premiere = await reserver('bdnb_alerte', 'seuil', 'jour', 1, 1);
    if (premiere?.ok) console.warn(`[quota] BDNB : ${r.valeur} requêtes ce mois-ci (alerte à ${BDNB_ALERTE_MENSUELLE}, fermeture à ${BDNB_PLAFOND_MENSUEL})`);
  }
  return { ok: true };
}
