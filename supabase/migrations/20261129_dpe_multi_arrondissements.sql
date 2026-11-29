-- Refonte UI : l'étape "quartier" du parcours /recherche permet de
-- sélectionner plusieurs arrondissements à la fois (pas seulement un seul
-- ou "tout Marseille"). lib/ademe.ts::searchDpeBySignature acceptait déjà
-- une liste de codes INSEE arbitraire — seul le wrapper applicatif
-- (searchDpe) et le schéma de saisie étaient restreints à un seul code
-- postal. codes_postaux (tableau Postgres, nullable) porte la sélection
-- réelle ; code_postal (existant) reste le code "principal" pour
-- l'affichage compact (historique, en-tête shortlist) sans dupliquer la
-- logique d'affichage partout.
--
-- Nullable : les queries existantes (avant ce checkpoint, un seul code
-- postal) n'ont pas de tableau — l'affichage retombe sur code_postal seul,
-- cf. lib/db.ts.
--
-- À jouer manuellement dans le SQL Editor Supabase, après les migrations
-- précédentes.

alter table dpe_search_query
  add column if not exists codes_postaux text[];
