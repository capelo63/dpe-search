# Déploiement du durcissement RLS — procédure pas à pas

Ce document explique, dans l'ordre exact à respecter, comment passer d'un
accès aux données grand ouvert (clé publique = accès à tout) à une
isolation stricte : chaque personne ne voit et ne modifie que **ses**
recherches et **ses** candidats.

**L'ordre ci-dessous est important.** Le code de cette PR est conçu pour
fonctionner aussi bien avec l'ancien accès ouvert qu'avec le nouvel accès
strict — c'est volontaire, pour pouvoir déployer le code d'abord, sans rien
casser, puis durcir la base ensuite une fois certain que le code tourne
bien en production.

---

## A. Rattacher les recherches orphelines à votre compte

Avant toute chose, retrouvez votre identifiant utilisateur Supabase :

```sql
select id, email from auth.users;
```

Repérez la ligne avec votre adresse email, et copiez la valeur de `id`
(un UUID, ex. `3f29b1c2-....`).

Ensuite, rattachez à ce compte toutes les recherches qui n'appartiennent
encore à personne (créées avant la mise en place de la connexion) :

```sql
update dpe_search_query
set user_id = '<votre-uuid>'
where user_id is null;
```

Vérifiez que l'opération a tout couvert — cette requête doit renvoyer **0** :

```sql
select count(*) from dpe_search_query where user_id is null;
```

Les candidats n'ont rien à faire séparément : ils sont rattachés à une
recherche (`dpe_candidate.query_id`), pas directement à un compte — une
fois la recherche rattachée, ses candidats le sont automatiquement avec
elle.

*(Cette étape ne supprime ni ne modifie aucune autre donnée : c'est une
simple mise à jour d'une colonne, réversible en remettant `user_id` à
`null` si besoin.)*

---

## B. Fusionner et déployer la PR

À ce stade, la base de données a encore les anciennes policies ouvertes :
le code de cette PR fonctionne avec elles (il n'a jamais compté dessus
pour la sécurité — il utilise déjà une session utilisateur pour tous les
accès). C'est pour ça que l'ordre est "code d'abord, durcissement
ensuite" : aucune coupure de service entre les deux étapes.

Une fois la PR fusionnée et déployée (Vercel ou votre hébergement) :

- [ ] Se connecter avec un compte existant.
- [ ] Lancer une recherche (coller une annonce ou saisir à la main) et
  vérifier qu'elle aboutit à une page de résultats.
- [ ] Ouvrir "Mes recherches" et vérifier que l'historique s'affiche
  normalement (vos anciennes recherches, maintenant rattachées à l'étape
  A, doivent y apparaître).

Si quelque chose ne va pas ici, ce n'est **pas** un problème de RLS (elle
n'a pas encore été durcie) — c'est un problème du code lui-même, à
corriger avant de continuer.

---

## C. Jouer la migration de durcissement

Dans le SQL Editor de Supabase, collez et exécutez le contenu de :

```
supabase/migrations/20261130_rls_strict.sql
```

Puis retestez immédiatement, avec votre compte :

- [ ] Se reconnecter (ou rafraîchir la session) et ouvrir "Mes recherches"
  — vous devez toujours voir vos recherches (90 au moment de l'écriture de
  ce document, rattachées à l'étape A).
- [ ] Ouvrir une recherche existante (page de résultats) — elle doit
  s'afficher normalement, candidats inclus.
- [ ] Lancer une nouvelle recherche de bout en bout.

Ensuite, jouez le script de vérification technique :

```
docs/rls-tests.sql
```

Collez-le intégralement dans le SQL Editor et exécutez-le. Il simule deux
utilisateurs fictifs dans une transaction annulée à la fin (rien n'est
écrit en base) et vérifie, requête par requête, que l'un ne peut ni voir
ni modifier les données de l'autre, et qu'un accès sans connexion (clé
publique seule) est bien refusé. Chaque requête du script est précédée
d'un commentaire indiquant le résultat attendu — comparez-le au résultat
réel affiché par l'éditeur SQL.

**Si tout est conforme aux deux points ci-dessus, passez à l'étape D. Si
quoi que ce soit cloche, allez directement à l'étape F.**

---

## D. Poser la contrainte NOT NULL

Toujours dans le SQL Editor, jouez :

```
supabase/migrations/20261130_rls_user_id_not_null.sql
```

Cette étape est volontairement séparée et jouée en dernier : elle rend
désormais obligatoire le rattachement d'une recherche à un compte au
niveau de la base elle-même (en plus du code applicatif, qui l'impose déjà
depuis longtemps). Si l'étape A n'avait pas été faite correctement, cette
commande échoue d'elle-même sans rien modifier — c'est voulu, c'est un
filet de sécurité supplémentaire.

---

## E. Vérifier les Security Advisors de Supabase

Dans le dashboard Supabase du projet : **Advisors → Security**.

Ce que regarder spécifiquement pour `dpe_search_query` et `dpe_candidate` :

- **"RLS disabled"** : ne doit plus apparaître pour ces deux tables (RLS a
  été réaffirmée active à l'étape C).
- **"RLS enabled but no policies"** : ne doit pas apparaître — les deux
  tables ont chacune 4 policies (select/insert/update/delete) depuis
  l'étape C.
- **"Policy allows public access"** ou équivalent (alerte sur une policy
  trop permissive, `using (true)` par exemple) : ne doit plus apparaître
  pour ces deux tables (c'était exactement `dpe_v0_open_*`, supprimées à
  l'étape C).
- Toute alerte mentionnant le rôle `anon` sur ces deux tables : ne doit
  plus apparaître (droits révoqués à l'étape C).
- Toute alerte sur une **vue** ou une **fonction** touchant ces tables : à
  me signaler — aucune vue ni fonction personnalisée n'a été trouvée dans
  les fichiers de migration suivis par ce dépôt (cf. description de la
  PR), mais Advisors peut révéler un objet créé ailleurs (Dashboard,
  directement en SQL) que je n'ai pas pu voir sans accès à la base.

Des alertes concernant d'autres tables du projet (hors `dpe_*`) sont hors
du périmètre de cette PR — à traiter séparément si besoin.

---

## F. En cas de problème à l'étape C

Si un test de l'étape C échoue (accès cassé pour un compte légitime,
`docs/rls-tests.sql` révèle une fuite, etc.) :

1. Jouez immédiatement le fichier de retour en arrière :

   ```
   supabase/migrations/rollback/20261130_rls_strict_rollback.sql
   ```

   Ça rétablit les anciennes policies ouvertes et les droits `anon` —
   l'application refonctionne comme avant le durcissement (avec le même
   niveau de sécurité qu'avant cette PR, pas pire).

2. Prévenez-moi (Claude Code) avec le détail de ce qui a échoué (quelle
   vérification de C, quel message d'erreur) pour que je corrige la
   migration avant de retenter.

Ne jouez **pas** `20261130_rls_user_id_not_null.sql` si vous en êtes à
cette étape de retour en arrière — il n'a de sens qu'après un durcissement
qui fonctionne.
