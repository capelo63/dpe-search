import type { SupabaseClient } from '@supabase/supabase-js';
import { searchQueryFromRow, type SearchQueryRow } from '@/lib/db';
import type { CriteresRecherche } from '@/lib/libelle-recherche';
import type { TypeBien } from '@/types/dpe';

/**
 * « Mes biens » : les adresses gardées, toutes recherches confondues. Lecture de la base seule (ni ADEME, ni BDNB, ni
 * quota) ; la RLS limite les lignes au propriétaire. Une entrée par adresse : identifiant BAN, sinon adresse et code postal.
 */
export type Bien = {
  cle: string;
  adresse: string;
  codePostal: string;
  identifiantBan: string | null;
  /** Type de la recherche d'origine, « immeuble » pour un DPE d'immeuble entier ; `null` si inconnu. */
  type: TypeBien | 'immeuble' | null;
  /** Recherches où l'adresse est gardée, de la plus récente à la plus ancienne. */
  recherches: CriteresRecherche[];
};

export type LigneGardee = { query_id: string; identifiant_ban: string | null; adresse: string; code_postal: string; ademe_portee?: string | null };
export type RechercheOrigine = Pick<SearchQueryRow, 'id' | 'created_at'> & Partial<SearchQueryRow>;

export function grouperBiens(lignes: LigneGardee[], recherches: RechercheOrigine[]): Bien[] {
  const parId = new Map(recherches.map((r) => [r.id, r]));
  const groupes = new Map<string, LigneGardee[]>();
  for (const l of lignes) {
    if (!parId.has(l.query_id)) continue;
    const cle = l.identifiant_ban ?? `${l.adresse}|${l.code_postal}`;
    const groupe = groupes.get(cle);
    if (groupe) groupe.push(l);
    else groupes.set(cle, [l]);
  }
  const biens = [...groupes].map(([cle, groupe]): Bien => {
    const origines = [...new Set(groupe.map((l) => l.query_id))]
      .map((id) => parId.get(id)!)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    const type = groupe.every((l) => l.ademe_portee === 'immeuble')
      ? 'immeuble'
      : (origines.map((r) => r.type_bien).find((t): t is TypeBien => t === 'maison' || t === 'appartement') ?? null);
    const { adresse, code_postal, identifiant_ban } = groupe[0];
    return { cle, adresse, codePostal: code_postal, identifiantBan: identifiant_ban, type, recherches: origines.map((r) => searchQueryFromRow(r as SearchQueryRow)) };
  });
  return biens.sort((a, b) => b.recherches[0].createdAt.localeCompare(a.recherches[0].createdAt) || a.adresse.localeCompare(b.adresse, 'fr'));
}

/** Lignes demandées par lecture : l'API en rend au plus 1 000 (ou moins, selon le réglage du projet). */
const PAGE = 1000;
const LOT_RECHERCHES = 100;

export async function lireBiensGardes(supabase: SupabaseClient): Promise<Bien[]> {
  const lignes: LigneGardee[] = [];
  // On avance du nombre de lignes REÇUES, jusqu'au total annoncé : juste même si la base en rend moins que demandé.
  for (;;) {
    const { data, error, count } = await supabase
      .from('dpe_candidate')
      .select('*', { count: 'exact' })
      .eq('status', 'confirme')
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(lignes.length, lignes.length + PAGE - 1);
    if (error) throw new Error(`Lecture des adresses gardées impossible : ${error.message}`);
    const recues = (data ?? []) as LigneGardee[];
    lignes.push(...recues);
    if (recues.length === 0 || (count != null && lignes.length >= count)) break;
  }

  const ids = [...new Set(lignes.map((l) => l.query_id))];
  const recherches: RechercheOrigine[] = [];
  for (let i = 0; i < ids.length; i += LOT_RECHERCHES) {
    const { data, error } = await supabase.from('dpe_search_query').select('*').in('id', ids.slice(i, i + LOT_RECHERCHES));
    if (error) throw new Error(`Lecture des recherches impossible : ${error.message}`);
    recherches.push(...((data ?? []) as RechercheOrigine[]));
  }
  return grouperBiens(lignes, recherches);
}
