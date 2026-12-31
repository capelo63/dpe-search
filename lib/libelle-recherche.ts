import { etageLabel, COPY } from '@/lib/copy';
import { formatDate, surfaceTarget } from '@/lib/scoring';
import type { SearchQuery } from '@/types/dpe';

/**
 * Libellé d'une recherche dans « Mes biens » et « Mes recherches » : date et heure à Paris (quel que soit le fuseau du serveur ou
 * du navigateur), surface si elle a été saisie ; et, seulement quand deux recherches resteraient identiques, ce qui les sépare.
 */
export type CriteresRecherche = Pick<
  SearchQuery,
  'id' | 'createdAt' | 'surfaceMin' | 'surfaceMax' | 'etageMin' | 'anneeConstruction' | 'dateDpe' | 'consoEpMin' | 'emissionGesMin' | 'energieFinaleKwh' | 'nbNiveaux' | 'typeBien'
>;

const FORMAT = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'long', timeStyle: 'short' });
const HEURE_MS = 3_600_000;

/** « 5 décembre 2026 à 11:00 ». L'heure répétée au passage à l'heure d'hiver est précisée (été puis hiver). */
export function dateHeureParis(iso: string): string {
  const t = new Date(iso).getTime();
  const texte = FORMAT.format(t).replace(/^1 /, '1er ');
  const autre = (decalage: number) => FORMAT.format(t + decalage).replace(/^1 /, '1er ');
  if (autre(HEURE_MS) === texte) return `${texte} (heure d'été)`;
  if (autre(-HEURE_MS) === texte) return `${texte} (heure d'hiver)`;
  return texte;
}

const nombre = (n: number) => String(Math.round(n * 10) / 10).replace('.', ',');

const socle = (r: CriteresRecherche): string => {
  const surface = surfaceTarget(r);
  return surface == null ? dateHeureParis(r.createdAt) : `${dateHeureParis(r.createdAt)} · ${nombre(surface)} m²`;
};

// Critères montrés seulement pour séparer des recherches par ailleurs identiques, dans cet ordre ; `null` : non saisi.
const CRITERES: { sans: string; texte: (r: CriteresRecherche) => string | null }[] = [
  { sans: 'sans étage', texte: (r) => (r.etageMin == null ? null : etageLabel(r.etageMin)) },
  { sans: 'sans année', texte: (r) => (r.anneeConstruction == null ? null : `construit en ${r.anneeConstruction}`) },
  { sans: 'sans date de DPE', texte: (r) => (r.dateDpe ? `DPE du ${formatDate(r.dateDpe)}` : null) },
  { sans: 'sans consommation', texte: (r) => (r.consoEpMin == null ? null : `${r.consoEpMin} kWh/m²/an`) },
  { sans: 'sans GES', texte: (r) => (r.emissionGesMin == null ? null : `${r.emissionGesMin} kg CO₂/m²/an`) },
  { sans: "sans énergie finale", texte: (r) => (r.energieFinaleKwh == null ? null : `${nombre(r.energieFinaleKwh)} kWh/an`) },
  { sans: "sans nombre d'étages", texte: (r) => (r.nbNiveaux == null ? null : `immeuble de ${r.nbNiveaux} étage${r.nbNiveaux > 1 ? 's' : ''}`) },
  { sans: 'sans type de bien', texte: (r) => (r.typeBien ? COPY.typeBien.chip[r.typeBien] : null) },
];

/**
 * Libellé de chaque recherche d'une liste (par identifiant). `contexte` : ce qui est déjà affiché à côté (lieu…) et suffit à
 * distinguer. Si aucun critère ne sépare deux recherches, elles sont numérotées de la plus ancienne à la plus récente.
 */
export function libellesRecherches<T extends CriteresRecherche>(recherches: T[], contexte: (r: T) => string = () => ''): Map<string, string> {
  const groupes = new Map<string, T[]>();
  for (const r of recherches) {
    const cle = `${socle(r)}\n${contexte(r)}`;
    groupes.set(cle, [...(groupes.get(cle) ?? []), r]);
  }
  const libelles = new Map<string, string>();
  for (const groupe of groupes.values()) {
    const ajouts = new Map<T, string[]>(groupe.map((r) => [r, []]));
    for (const c of groupe.length > 1 ? CRITERES : []) {
      if (new Set(groupe.map((r) => c.texte(r))).size < 2) continue;
      for (const r of groupe) ajouts.get(r)!.push(c.texte(r) ?? c.sans);
    }
    const complet = (r: T) => [socle(r), ...ajouts.get(r)!].join(' · ');
    const vus = new Map<string, T[]>();
    for (const r of groupe) vus.set(complet(r), [...(vus.get(complet(r)) ?? []), r]);
    for (const [libelle, identiques] of vus) {
      identiques.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
      identiques.forEach((r, i) => libelles.set(r.id, identiques.length > 1 ? `${libelle} · n° ${i + 1}` : libelle));
    }
  }
  return libelles;
}
