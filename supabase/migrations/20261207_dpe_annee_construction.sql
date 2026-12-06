-- Année de construction annoncée (année du bâtiment, comparée à ±1 an).
-- Nouvelle colonne nullable, séparée de annee_construction_max dont le sens
-- était différent (« construit avant X ») : l'ancienne colonne n'est plus ni
-- lue ni écrite, ses valeurs restent intactes mais sont ignorées (aucune
-- conversion : on ne peut pas deviner l'année voulue à partir d'une borne).
--
-- À jouer manuellement dans le SQL Editor Supabase AVANT de déployer le code
-- qui l'écrit/la lit : sans cette colonne, POST /api/queries échoue (500) et
-- l'historique ne se charge pas.

alter table dpe_search_query
  add column if not exists annee_construction integer;
