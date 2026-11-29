-- ============================================================================
-- RLS — Tests d'isolation stricte (dpe_search_query / dpe_candidate)
-- ============================================================================
--
-- À coller TEL QUEL dans le SQL Editor Supabase, APRÈS avoir joué la
-- migration de durcissement (supabase/migrations/<date>_rls_strict.sql —
-- cf. docs/rls-rollout.md, étape C).
--
-- Tout se passe dans UNE SEULE transaction annulée à la fin (`rollback`,
-- toute dernière ligne du fichier) : rien n'est jamais écrit en base, ce
-- script est rejouable à volonté sans laisser de trace, y compris les deux
-- "utilisateurs" de test créés plus bas.
--
-- Comment lire les résultats : chaque requête est précédée d'un commentaire
-- "-- attendu : ...". Si le résultat affiché (nombre de lignes, erreur ou
-- non) ne correspond pas à ce commentaire, l'isolation RLS a un problème —
-- à ne surtout pas ignorer avant de considérer le durcissement comme validé.
--
-- Deux identifiants de test fixes, réutilisés tels quels dans tout le
-- script (pas besoin de les recopier depuis un résultat de requête
-- précédent — contrairement à `\gset`, qui est une commande psql et ne
-- fonctionne PAS dans le SQL Editor web de Supabase) :
--   Utilisateur A : 11111111-1111-1111-1111-111111111111
--   Utilisateur B : 22222222-2222-2222-2222-222222222222
--   Recherche de A : aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa
--   Candidat de A  : bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb
--   Recherche de B (bonus, voir plus bas) : cccccccc-cccc-cccc-cccc-cccccccccccc
--
-- Point non vérifiable sans accès à la base (aucun accès Supabase dans cette
-- session, cf. PR) : le schéma exact de `auth.users` peut varier légèrement
-- selon la version du projet. dpe_search_query.user_id référence
-- auth.users(id) (clé étrangère) : impossible de simuler un utilisateur sans
-- une ligne réelle (même temporaire) dans auth.users. Les colonnes listées
-- ci-dessous sont les colonnes standard d'un projet Supabase Auth récent. Si
-- l'insert échoue sur une colonne NOT NULL non listée ici, Postgres l'indique
-- dans le message d'erreur — ajoutez-la avec une valeur arbitraire : sans
-- conséquence, tout est annulé par le `rollback` final, y compris en cas
-- d'erreur plus loin dans le script (chaque bloc à risque est dans sa propre
-- `savepoint`, qui n'affecte pas le reste du script).

begin;

-- ----------------------------------------------------------------------------
-- Préparation : deux "utilisateurs" de test, uniquement pour la durée de
-- cette transaction.
-- ----------------------------------------------------------------------------
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at,
  raw_app_meta_data, raw_user_meta_data, is_sso_user
) values
  ('00000000-0000-0000-0000-000000000000', '11111111-1111-1111-1111-111111111111',
   'authenticated', 'authenticated', 'rls-test-a@example.invalid', '',
   now(), now(), now(), '{"provider":"email","providers":["email"]}', '{}', false),
  ('00000000-0000-0000-0000-000000000000', '22222222-2222-2222-2222-222222222222',
   'authenticated', 'authenticated', 'rls-test-b@example.invalid', '',
   now(), now(), now(), '{"provider":"email","providers":["email"]}', '{}', false);

-- ----------------------------------------------------------------------------
-- A crée une recherche et un candidat.
-- ----------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';

insert into dpe_search_query (id, user_id, code_postal, etiquette_dpe, conso_ep_min, conso_ep_max, chercher_tout_marseille, notes)
values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111', '13001', 'C', 200, 200, false, 'rls-test-a');

insert into dpe_candidate (id, query_id, adresse, code_postal)
values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '1 Rue Test A', '13001');

-- a) A crée une recherche et un candidat -> A les voit.
-- attendu : 1
select count(*) as a_voit_sa_recherche from dpe_search_query where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
-- attendu : 1
select count(*) as a_voit_son_candidat from dpe_candidate where id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

-- ----------------------------------------------------------------------------
-- On bascule sur B pour le reste des tests.
-- ----------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}';

-- b) B ne voit rien de A.
-- attendu : 0
select count(*) as b_ne_voit_pas_la_recherche_de_a from dpe_search_query where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
-- attendu : 0
select count(*) as b_ne_voit_pas_le_candidat_de_a from dpe_candidate where id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
-- attendu : 0 (B n'a encore rien créé lui-même à ce stade -> confirme qu'il
-- ne voit RIEN du tout, pas seulement pas la ligne de A spécifiquement)
select count(*) as b_ne_voit_aucune_recherche from dpe_search_query;
-- attendu : 0
select count(*) as b_ne_voit_aucun_candidat from dpe_candidate;

-- c) B ne peut ni modifier ni supprimer les lignes de A (0 ligne affectée,
-- pas une erreur : RLS filtre la ligne de A avant même la tentative, comme
-- si elle n'existait pas pour B).
-- attendu : UPDATE 0
update dpe_search_query set notes = 'tentative-b' where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
-- attendu : DELETE 0
delete from dpe_search_query where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
-- attendu : UPDATE 0
update dpe_candidate set status = 'ecarte' where id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
-- attendu : DELETE 0
delete from dpe_candidate where id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

-- d) B ne peut pas insérer une recherche avec le user_id de A (usurpation).
-- `savepoint`/`rollback to savepoint` : cette requête DOIT échouer (c'est le
-- test), sans annuler le reste du script — seule cette tentative est défaite.
savepoint before_d;
-- attendu : erreur ("new row violates row-level security policy for table
-- dpe_search_query")
insert into dpe_search_query (user_id, code_postal, etiquette_dpe, conso_ep_min, conso_ep_max, chercher_tout_marseille, notes)
values ('11111111-1111-1111-1111-111111111111', '13002', 'C', 200, 200, false, 'rls-test-b-usurpation');
rollback to savepoint before_d;

-- e) B ne peut pas insérer un candidat rattaché à la recherche de A.
savepoint before_e;
-- attendu : erreur ("new row violates row-level security policy for table
-- dpe_candidate")
insert into dpe_candidate (query_id, adresse, code_postal)
values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '2 Rue Test B', '13001');
rollback to savepoint before_e;

-- Reste (pour mémoire, pas demandé explicitement) : les policies ci-dessus
-- posent toutes `to authenticated`, donc un `select`/`insert` sans aucune
-- session (rôle `anon`) est bloqué bien plus tôt, au niveau du GRANT — c'est
-- précisément le test (f) plus bas, pas la peine de le dupliquer ici.

-- Bonus (au-delà de la liste demandée) : vérifie que les policies
-- n'empêchent pas B de gérer SES PROPRES données — sans ce test, un script
-- qui échoue partout pourrait donner une fausse impression d'isolation
-- (RLS trop stricte au point de tout bloquer, y compris pour le propriétaire
-- légitime, ne serait pas non plus un succès).
insert into dpe_search_query (id, user_id, code_postal, etiquette_dpe, conso_ep_min, conso_ep_max, chercher_tout_marseille, notes)
values ('cccccccc-cccc-cccc-cccc-cccccccccccc', '22222222-2222-2222-2222-222222222222', '13002', 'D', 150, 150, false, 'rls-test-b');
-- attendu : 1 (B voit bien sa propre recherche)
select count(*) as b_voit_sa_propre_recherche from dpe_search_query where id = 'cccccccc-cccc-cccc-cccc-cccccccccccc';

-- ----------------------------------------------------------------------------
-- f) Le rôle anon : select refusé (permission denied) sur les deux tables.
-- ----------------------------------------------------------------------------
-- Pas de request.jwt.claims pour anon (pas d'identité) : seul le rôle change.
savepoint before_f1;
set local role anon;
-- attendu : erreur ("permission denied for table dpe_search_query")
select count(*) from dpe_search_query;
rollback to savepoint before_f1;

savepoint before_f2;
set local role anon;
-- attendu : erreur ("permission denied for table dpe_candidate")
select count(*) from dpe_candidate;
rollback to savepoint before_f2;

-- ----------------------------------------------------------------------------
-- Rien de tout ça n'a été écrit : annule la transaction entière, y compris
-- les deux lignes auth.users créées en préparation.
-- ----------------------------------------------------------------------------
rollback;
