-- Énergie finale annuelle (kWh/an) : critère de classement « confirmé » (jamais « contredit »).
--  - dpe_search_query.energie_finale_kwh : valeur lue sur l'annonce (facultative, total annuel, pas par m²) ;
--  - dpe_candidate.ademe_conso_ef : conso_5_usages_ef du DPE ADEME (total annuel en kWh/an).
-- Colonnes additives et nullables ; aucune donnée existante modifiée. Les anciennes recherches (colonnes vides)
-- n'ont simplement pas ce critère.
--
-- À jouer manuellement dans le SQL Editor Supabase AVANT de déployer le code qui l'écrit/la lit : sans elles,
-- POST /api/queries et l'écran de résultats échouent (500).

alter table dpe_search_query
  add column if not exists energie_finale_kwh numeric;

alter table dpe_candidate
  add column if not exists ademe_conso_ef numeric;
