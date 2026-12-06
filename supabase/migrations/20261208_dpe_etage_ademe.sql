-- Étage déclaré dans le DPE ADEME (numero_etage_appartement), stocké pour
-- l'indicateur d'étage affiché sur chaque carte (« Étage 5 confirmé »,
-- « Étage non renseigné », « Étage différent (le DPE indique 3) »).
-- Colonne additive et nullable ; aucune donnée existante modifiée. Les
-- anciennes recherches (colonne vide) affichent « Étage non renseigné ».
--
-- À jouer manuellement dans le SQL Editor Supabase AVANT de déployer le code
-- qui l'écrit/la lit : sans elle, POST /api/queries et l'écran de résultats
-- échouent (500).

alter table dpe_candidate
  add column if not exists ademe_etage integer;
