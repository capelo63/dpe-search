-- Durcissement RLS : remplace les policies grand ouvertes ("dpe_v0_open_*",
-- cf. 20260815_dpe_v0.sql) par une isolation stricte par utilisateur, sur
-- dpe_search_query et dpe_candidate. Chaque utilisateur ne voit et ne
-- modifie plus que SES recherches et SES candidats.
--
-- ORDRE DE DÉPLOIEMENT IMPORTANT — voir docs/rls-rollout.md pour la
-- procédure complète. En résumé :
--   A. Rattacher en base les recherches orphelines (user_id null) au
--      compte propriétaire, AVANT de jouer ce fichier :
--        select count(*) from dpe_search_query where user_id is null;
--      (doit valoir 0 avant de continuer — sinon ces lignes deviennent
--      invisibles à tout le monde dès que ce fichier est joué : pas
--      perdues, juste orphelines d'aucune policy tant qu'elles n'ont pas de
--      user_id).
--   B. Le code applicatif de cette PR doit déjà être déployé (il n'écrit
--      déjà plus que via un client lié à la session utilisateur — reste
--      compatible avec les anciennes policies ouvertes, donc l'ordre
--      B avant C ne casse rien entre-temps).
--   C. Jouer CE fichier.
--   D. Jouer séparément 20261130_rls_user_id_not_null.sql (PAS inclus ici
--      exprès : la contrainte NOT NULL doit être posée seulement après avoir
--      reconfirmé que tout fonctionne avec les nouvelles policies).
--
-- À jouer manuellement dans le SQL Editor Supabase.

-- 1. RLS (déjà activée depuis 20260815_dpe_v0.sql) — réaffirmé ici, sans
--    erreur si c'est déjà le cas.
alter table dpe_search_query enable row level security;
alter table dpe_candidate enable row level security;

-- 2. Retire les anciennes policies grand ouvertes.
drop policy if exists "dpe_v0_open_query" on dpe_search_query;
drop policy if exists "dpe_v0_open_candidate" on dpe_candidate;

-- 3. dpe_search_query : quatre policies pour le rôle authenticated
--    uniquement (anon n'a plus aucune policy -> aucun accès, cf. REVOKE plus
--    bas, qui est de toute façon la vraie barrière). user_id passe à
--    `default auth.uid()` : même si le code applicatif le fixe déjà
--    explicitement depuis la session (jamais depuis le corps de la requête
--    client, cf. app/api/queries/route.ts), une valeur par défaut côté base
--    est une garantie supplémentaire si un futur appelant oubliait de le
--    préciser.
alter table dpe_search_query
  alter column user_id set default auth.uid();

create policy "dpe_search_query_select_own" on dpe_search_query
  for select
  to authenticated
  using (user_id = auth.uid());

create policy "dpe_search_query_insert_own" on dpe_search_query
  for insert
  to authenticated
  with check (user_id = auth.uid());

create policy "dpe_search_query_update_own" on dpe_search_query
  for update
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

create policy "dpe_search_query_delete_own" on dpe_search_query
  for delete
  to authenticated
  using (user_id = auth.uid());

-- 4. dpe_candidate : pas de user_id propre à cette table — l'appartenance
--    passe par la recherche parente (dpe_candidate.query_id ->
--    dpe_search_query.id, cf. 20260815_dpe_v0.sql).
create policy "dpe_candidate_select_own" on dpe_candidate
  for select
  to authenticated
  using (
    exists (
      select 1 from dpe_search_query q
      where q.id = dpe_candidate.query_id
        and q.user_id = auth.uid()
    )
  );

create policy "dpe_candidate_insert_own" on dpe_candidate
  for insert
  to authenticated
  with check (
    exists (
      select 1 from dpe_search_query q
      where q.id = dpe_candidate.query_id
        and q.user_id = auth.uid()
    )
  );

create policy "dpe_candidate_update_own" on dpe_candidate
  for update
  to authenticated
  using (
    exists (
      select 1 from dpe_search_query q
      where q.id = dpe_candidate.query_id
        and q.user_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from dpe_search_query q
      where q.id = dpe_candidate.query_id
        and q.user_id = auth.uid()
    )
  );

create policy "dpe_candidate_delete_own" on dpe_candidate
  for delete
  to authenticated
  using (
    exists (
      select 1 from dpe_search_query q
      where q.id = dpe_candidate.query_id
        and q.user_id = auth.uid()
    )
  );

-- 5. Index. dpe_search_query(user_id) existe déjà
--    (dpe_search_query_user_id_idx, 20260906_dpe_auth_v1.sql) ;
--    dpe_candidate(query_id) existe déjà aussi (dpe_candidate_query_id_idx,
--    20260815_dpe_v0.sql) — c'est justement la colonne que la sous-requête
--    EXISTS de chaque policy dpe_candidate ci-dessus utilise. Réaffirmés ici
--    (if not exists) par prudence, sans effet si déjà en place.
create index if not exists dpe_search_query_user_id_idx on dpe_search_query(user_id);
create index if not exists dpe_candidate_query_id_idx on dpe_candidate(query_id);

-- 6. Retire les droits du rôle anon : plus aucun accès à ces deux tables
--    sans session authentifiée, quelles que soient les policies (le GRANT
--    et les policies sont deux barrières indépendantes — l'une sans l'autre
--    ne suffit pas). authenticated garde les 4 verbes ; les policies
--    ci-dessus filtrent déjà les lignes visibles/modifiables.
--    Note : ces deux tables utilisent des id en gen_random_uuid() (pas de
--    colonne serial/identity), donc aucune séquence Postgres ne leur est
--    associée — rien à révoquer de ce côté pour ces tables spécifiquement.
revoke all on dpe_search_query from anon;
revoke all on dpe_candidate from anon;

grant select, insert, update, delete on dpe_search_query to authenticated;
grant select, insert, update, delete on dpe_candidate to authenticated;
