-- Annule 20261206_dpe_fiabilite_moteur.sql (perd les dates / années ADEME stockées).
alter table dpe_candidate
  drop column if exists date_etablissement_dpe,
  drop column if exists date_visite_diagnostiqueur,
  drop column if exists date_reception_dpe,
  drop column if exists ademe_annee_construction,
  drop column if exists ademe_periode_construction;
alter table dpe_search_query drop column if exists date_dpe;
