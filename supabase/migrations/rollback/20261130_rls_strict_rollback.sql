-- Retour en arrière d'URGENCE pour 20261130_rls_strict.sql : rétablit
-- l'état "V0 solo" (policies grand ouvertes + droits anon), au cas où un
-- problème bloquant apparaîtrait juste après avoir joué le durcissement
-- (cf. docs/rls-rollout.md, étape F).
--
-- NE S'APPLIQUE PAS AUTOMATIQUEMENT — à jouer à la main dans le SQL Editor
-- Supabase, seulement si besoin.
--
-- N'annule PAS :
--   - le rattachement des recherches orphelines (étape A du rollout) : non
--     destructif, aucune raison de revenir dessus ;
--   - les autres migrations (codes_postaux, etc.) : sans rapport.
--
-- Si 20261130_rls_user_id_not_null.sql a déjà été joué (étape D), inutile
-- de le défaire pour ce retour en arrière : une colonne NOT NULL
-- n'empêche pas des policies ouvertes de fonctionner (toute recherche a
-- déjà un user_id à ce stade, et `default auth.uid()` continue d'en
-- fournir un pour les nouvelles lignes).

drop policy if exists "dpe_search_query_select_own" on dpe_search_query;
drop policy if exists "dpe_search_query_insert_own" on dpe_search_query;
drop policy if exists "dpe_search_query_update_own" on dpe_search_query;
drop policy if exists "dpe_search_query_delete_own" on dpe_search_query;

drop policy if exists "dpe_candidate_select_own" on dpe_candidate;
drop policy if exists "dpe_candidate_insert_own" on dpe_candidate;
drop policy if exists "dpe_candidate_update_own" on dpe_candidate;
drop policy if exists "dpe_candidate_delete_own" on dpe_candidate;

create policy "dpe_v0_open_query" on dpe_search_query for all using (true) with check (true);
create policy "dpe_v0_open_candidate" on dpe_candidate for all using (true) with check (true);

grant select, insert, update, delete on dpe_search_query to anon;
grant select, insert, update, delete on dpe_candidate to anon;

-- user_id garde son `default auth.uid()` : inoffensif même avec des
-- policies ouvertes, pas besoin de le retirer pour ce retour en arrière.
