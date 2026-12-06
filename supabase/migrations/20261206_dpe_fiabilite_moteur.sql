-- Fiabilité du moteur : colonnes additives (toutes nullables, aucune
-- donnée existante modifiée, RLS inchangée — les policies portent sur les
-- lignes, pas sur les colonnes).
--
-- dpe_search_query.date_dpe : date du DPE saisie (facultative), critère de
-- confiance (jamais un filtre qui retire des candidats).
-- dpe_candidate : dates ADEME (établissement, visite du diagnostiqueur,
-- réception) et année / période de construction déclarées dans le DPE
-- (secours quand BDNB n'a pas le bâtiment).
--
-- À jouer manuellement dans le SQL Editor Supabase AVANT de déployer le
-- code qui les lit/écrit : sans ces colonnes, POST /api/queries échoue (500).

alter table dpe_search_query
  add column if not exists date_dpe date;

alter table dpe_candidate
  add column if not exists date_etablissement_dpe date,
  add column if not exists date_visite_diagnostiqueur date,
  add column if not exists date_reception_dpe date,
  add column if not exists ademe_annee_construction integer,
  add column if not exists ademe_periode_construction text;
