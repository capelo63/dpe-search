-- Annule 20261208_dpe_etage_ademe.sql (perd les étages ADEME stockés).
alter table dpe_candidate drop column if exists ademe_etage;
