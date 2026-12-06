-- Annule 20261207_dpe_annee_construction.sql (perd les années saisies depuis).
alter table dpe_search_query drop column if exists annee_construction;
