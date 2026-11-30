-- Dernière étape du durcissement RLS (étape D de docs/rls-rollout.md) : à
-- jouer SEULEMENT après avoir confirmé que :
--   1. Toutes les recherches existantes ont un user_id (étape A du
--      rollout) :
--        select count(*) from dpe_search_query where user_id is null;
--      (doit valoir 0) ;
--   2. 20261130_rls_strict.sql a été joué et fonctionne correctement en
--      production (étape C) : connexion, recherche, historique testés avec
--      un vrai compte, et docs/rls-tests.sql rejoué sans anomalie.
--
-- Si la vérification 1 n'est pas faite ou pas vraie, cette commande échoue
-- d'elle-même (Postgres refuse une contrainte NOT NULL violée par des
-- lignes existantes) — rien n'est modifié dans ce cas, ce fichier est donc
-- lui-même un filet de sécurité, pas seulement une formalité.

alter table dpe_search_query
  alter column user_id set not null;
