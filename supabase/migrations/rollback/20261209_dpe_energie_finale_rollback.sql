-- Annule 20261209_dpe_energie_finale.sql (perd les énergies finales stockées).
alter table dpe_search_query drop column if exists energie_finale_kwh;
alter table dpe_candidate drop column if exists ademe_conso_ef;
