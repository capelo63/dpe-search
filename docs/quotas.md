# Quotas et limites de débit

Les limites sont appliquées **côté serveur**, avec des compteurs partagés entre toutes les instances (table `dpe_compteur`,
migration `supabase/migrations/20261219_quotas.sql`). L'interface ne fait qu'afficher ce que le serveur annonce.

## Règles

| Limite | Valeur | Portée | Période |
|---|---|---|---|
| Recherches gratuites | 5 | par adresse e-mail normalisée (sinon par compte) | mois civil, heure de Paris |
| Limite de débit des recherches | 5 | par compte | minute |
| Modifications gratuites d'une recherche | 10 | par recherche (signature) et par compte | mois civil, heure de Paris |
| Affinages (données du bâtiment) | 3 | par recherche | durée de la recherche |
| Affinages | 10 | par compte | heure |
| « Voir le bâtiment » (une adresse) | 60 | par compte | heure |
| Requêtes BDNB, alerte dans les journaux | 6 500 | globale | mois |
| Requêtes BDNB, fermeture de l'affinage | 8 000 | globale | mois |

- Une recherche n'est décomptée que si elle trouve **au moins une adresse**. 0 résultat, entrée invalide ou panne technique : la
  réservation est rendue.
- Quota épuisé : une nouvelle recherche est refusée (429 `quota_epuise`, avec `renouvellement`). L'historique, les cartes et les
  statuts restent accessibles.
- Un affinage servi par le cache ou par les données déjà enregistrées ne consomme rien. Si l'affinage échoue avant tout appel à la
  BDNB, les réservations sont rendues.
- Plafond global BDNB atteint : 503 `plafond_global` (avec `renouvellement`) ; les recherches (ADEME) restent possibles.
  **Si le compteur global est illisible, on ferme** (jamais « laisser passer »).
- Codes d'erreur : `quota_epuise` (429), `trop_rapide` (429, `reessayerDans` en secondes), `plafond_global` (503),
  `indisponible` (503, compteurs illisibles ou migration non jouée).

## Clé du quota mensuel

- Compteur `recherche_mois` : clé `e:<HMAC-SHA256>` de l'adresse **normalisée** (`lib/email-normalise.ts`, `lib/quota-email.ts`, seul module qui construit la clé, pour la réservation, le remboursement et l'affichage), avec le secret
  serveur `QUOTA_EMAIL_PEPPER`. L'adresse en clair n'est jamais enregistrée dans les compteurs.
- Normalisation : minuscules, espaces retirés ; « +étiquette » supprimée (tous les domaines) ; `gmail.com` et `googlemail.com` :
  points supprimés, domaine `gmail.com`. Aucune autre règle.
- Repli sur l'identifiant utilisateur si l'adresse est invalide ou le secret absent (avertissement `[quota]` une fois par jour).
- Tous les autres compteurs (minute, modifications gratuites, affinages, « Voir le bâtiment ») restent **par compte**.
- Adresses jetables (`lib/domaines-jetables.ts`) : `POST /api/queries` répond 403 `adresse_non_acceptee`. La page de connexion
  appelle aussi `POST /api/connexion/controle` avant l'envoi du lien : ce contrôle-là est contournable, **seul celui de la
  recherche fait foi**. Aucune adresse refusée n'est enregistrée.
- **Contournements restants** : plusieurs boîtes réellement distinctes ; services de redirection (acceptés volontairement) ;
  alias propres à d'autres fournisseurs ou domaine personnel attrape-tout ; domaines jetables absents de la liste.
  L'adresse IP n'est pas un critère de blocage.
- **Changer le secret** : générer une valeur (`openssl rand -hex 32`), la remplacer dans les variables d'environnement (Vercel :
  Production et Preview), redéployer. Tous les compteurs mensuels repartent à zéro (les anciennes lignes sont purgées au bout de
  deux mois) : le faire de préférence en début de mois, ou seulement en cas de fuite.

### Surveillance (à la main)

Dans l'éditeur SQL de Supabase, par le propriétaire seulement, sans exporter le résultat ; au-delà de 3 comptes par adresse IP
sur 7 jours, regarder de plus près (un réseau partagé peut l'expliquer). Non automatisée.

```sql
select ip_address, count(distinct payload->>'actor_id') as comptes from auth.audit_log_entries
 where created_at > now() - interval '7 days' and ip_address <> ''
 group by ip_address having count(distinct payload->>'actor_id') > 3 order by comptes desc;
```

## Modifier une recherche : signature, marqueur, modifications gratuites

Relancer une recherche en ne changeant que des critères facultatifs (surface, étage, année de construction, date du DPE, nombre
d'étages, énergie finale totale) ne coûte pas une nouvelle recherche, dans la limite de **10 par recherche et par mois**. Changer la
zone (communes / codes postaux), la consommation, les émissions de GES ou le type de bien en lance une nouvelle, décomptée.

- **Signature** (`lib/signature-recherche.ts`, calculée côté serveur, jamais envoyée par le navigateur) : SHA-256 d'une chaîne
  normalisée {type de bien, consommation, émissions GES, liste triée et dédoublonnée des codes postaux, « tout Marseille »},
  tronquée à 16 caractères hexadécimaux. L'ordre des communes est sans effet. Les clés de compteur ne contiennent que ce hash
  (`<user_id>:<signature>`), jamais une valeur lisible.
- **Marqueur** : quand une recherche décomptée renvoie au moins un candidat, on enregistre `recherche_signature` (clé
  `<user_id>:<signature>`, mois) avec `reserver_compteur(limite 1)`. Un refus signifie « déjà présent » : ignoré.
- **Relance** (`POST /api/queries`) : lecture du marqueur (`lire_compteur`). S'il existe pour ce mois, réservation d'une
  « modification » (`affinement_signature`, même clé, mois, limite 10). Acceptée : la recherche est gratuite, traitée **avant** le
  quota mensuel (elle fonctionne donc aussi à 0), et la modification est rendue si la relance ne trouve rien ou échoue. Refusée
  (10 atteintes) : repli sur le chemin normal, la relance est décomptée comme une nouvelle recherche (et refusée avec
  `quota_epuise` si le quota est épuisé).
- **Échec fermé** : marqueur ou modification illisible = 503 `indisponible`, jamais de passage gratuit par défaut.
- **Mois suivant** : le marqueur est propre au mois civil ; le mois d'après, la même relance est décomptée.
- `GET /api/quota?type=&conso=&ges=&communes=13004,13001&toutMarseille=1` (paramètres facultatifs, validés strictement, lecture
  seule) ajoute `cout` (0 : relance gratuite, 1 : décomptée) et `modificationsGratuitesRestantes` (0 à 10 ; 10 s'il n'y a pas
  encore de marqueur). `conso` et une zone sont requises dès qu'un paramètre est fourni.

## Quota épuisé

À 0, la nouvelle recherche est refusée, mais l'historique, les cartes, les statuts et « Modifier la recherche » (quand le coût est
0) restent pleinement utilisables. Accueil : la zone de dépôt est grisée et inactive (`aria-disabled`, ni clic, ni dépôt, ni
collage), le message de renouvellement la remplace dans la carte avec un lien « Voir mes recherches », et le lien de saisie
manuelle disparaît. « Mes recherches » : « Nouvelle recherche » est grisé, avec la même explication.

Annoncé dès le début : sur l'accueil, l'état calculé par le serveur est revérifié dans le navigateur (retour sur l'onglet, « précédent », et avant de lire une image) ; sur `/recherche`, un bandeau s'affiche dès l'arrivée sans bloquer le formulaire (une relance peut être gratuite). Le serveur reste seul juge (`POST /api/queries`).

## Conception

- `dpe_compteur(portee, cle, periode, valeur, mis_a_jour)`, clé primaire `(portee, cle, periode)`. RLS activée, **aucune policy**,
  droits retirés à `public`/`anon`/`authenticated` : seul `service_role` y accède.
- Fonctions `SECURITY DEFINER` à `search_path` fixé, exécutables par `service_role` seul :
  `reserver_compteur` (une seule instruction `insert … on conflict do update … where valeur + delta <= limite` : atomique, sans
  course entre instances), `liberer_compteur`, `lire_compteur`, et des utilitaires de période (`compteur_periode`,
  `compteur_fin_periode`) et de purge (`compteur_purger`, appelée de façon opportuniste).
- La période est calculée **en SQL** (Europe/Paris) : le client ne choisit jamais la période.
- Appel depuis `lib/quota.ts` (seul module, avec `lib/contact-quota.ts`, à lire `SUPABASE_SERVICE_ROLE_KEY`), par `fetch` REST sur
  `/rest/v1/rpc/<fonction>`. Le module journalise explicitement l'absence de table ou de fonction (« migration non jouée ? »).
- Portées : `recherche_mois`, `recherche_minute`, `recherche_signature`, `affinement_signature`, `affinage_recherche`, `affinage_heure`,
  `voir_heure`, `bdnb_global`, `bdnb_alerte`, `quota_alerte`.
- Le compteur ne se déduit pas de `dpe_search_query` : une recherche supprimée ne rend pas de quota.

## Les changer

- Valeurs : `lib/limites.ts` (serveur uniquement, jamais une variable `NEXT_PUBLIC_`). Les textes d'interface viennent de `lib/copy.ts`
  (bloc `COPY.quota`) et suivent les valeurs renvoyées par le serveur.
- Hors production seulement : `LIMITE_RECHERCHES_MENSUELLE` (entier positif). En production (`VERCEL_ENV=production`), 5 est figé.
- Les CGU (`components/legal/content.tsx`, section « Recherches gratuites ») et « Comment ça marche » doivent rester alignées.

## Lire le compteur BDNB

```sql
select valeur from dpe_compteur
 where portee = 'bdnb_global' and cle = 'all'
   and periode = to_char(now() at time zone 'Europe/Paris', 'YYYY-MM');
```

Alertes (une fois par jour) : lignes `portee = 'bdnb_alerte'` (`cle = 'seuil'` à 6 500, `cle = 'ferme'` à 8 000), et messages
`[quota] BDNB : …` dans les journaux. Pour rouvrir exceptionnellement l'affinage, il suffit de ramener `valeur` sous 8 000 (à faire
à la main, en connaissance de cause).

## Tests

- `tests/quotas.spec.ts` : serveur et faux backend dédiés (ports 3923 / 4011), compteurs et horloge simulés.
- `tests/quotas-schema.spec.ts` : contenu de la migration, lecture de la clé service, limites ; et, si `QUOTAS_PG_URL` pointe vers
  un PostgreSQL **jetable** (rôles `anon`, `authenticated`, `service_role` créés, migration appliquée), les fonctions SQL réelles :
  concurrence, remboursement, bascule de mois à Paris, droits.

## Recherche sans compte (désactivée par défaut)

`POST /api/visiteur/recherche` répond 404 tant que la variable serveur `RECHERCHE_VISITEUR_ACTIVE` ne vaut pas `true`.
Corps : les critères d'une recherche et `jeton` (Turnstile, action `recherche`). Réponse : `query`, au plus 10 adresses dans
`candidates`, `totalAddresses`. Rien n'est enregistré, aucun appel BDNB.

| Limite | Valeur | Portée | Période |
|---|---|---|---|
| Essais | 5 | par connexion | jour, heure de Paris |
| Recherches avec résultats | 1 | par connexion | jour, heure de Paris |
| Recherches lancées | 100 | tous visiteurs | jour, heure de Paris |
| Recherches lancées | 5 | tous visiteurs | minute |

### Limite de l'API ADEME (relevée le 31 décembre 2026)

Appelant anonyme : **600 requêtes par 60 secondes** (10 par seconde et par IP) et, d'après la documentation de l'API du jeu de
données seulement, **20 secondes de temps de traitement cumulé par 60 secondes** ; au-delà, 429. Sources :
<https://data.ademe.fr/pages/faq>, <https://data.ademe.fr/data-fair/api/v1/datasets/dpe03existant/api-docs.json>,
<https://www.data.gouv.fr/dataservices/api-dpe-logements>. Une recherche envoie en général 1 à 2 requêtes (6 au plus) : le
plafond de 5 recherches de visiteurs par minute en laisse l'essentiel aux comptes.
- « Connexion » : HMAC-SHA256 de l'adresse IPv4, ou du préfixe /64 en IPv6, avec `VISITEUR_IP_SECRET`. L'adresse n'est ni
  enregistrée ni journalisée. Secret absent ou compteur illisible : refus.
- Purge au bout de 2 jours : migration `supabase/migrations/20261231_visiteurs_purge.sql` (tâche horaire pg_cron).
  Vérifier : `select jobname, schedule, active from cron.job where jobname = 'dpe-compteur-purge';`

### Annonce de l'essai

L'accueil, « Comment ça marche », la politique de confidentialité et les CGU ne parlent de la recherche sans compte que si elle est
ouverte (`lib/essai-sans-compte.ts`). Les limites citées viennent de `lib/limites.ts` ; la durée de 2 jours suppose la tâche de purge
programmée (ci-dessus).

### Vue visiteur et essai sur une preview

Activée, et pour une personne non connectée, « Dernière étape » de `/recherche` affiche la vérification Turnstile ; les résultats
restent en mémoire (lecture seule : ni « Garder », ni « Écarter », ni affinage). La clé de site
`NEXT_PUBLIC_TURNSTILE_SITE_KEY` doit être présente, sinon le parcours habituel (connexion) s'applique.

Après une recherche qui a trouvé des adresses (ou le dernier essai, ou le plafond du jour), le bouton de recherche laisse place à
« Créer un compte ». Après un rechargement ou dans un autre onglet, le serveur relit les compteurs à l'affichage de
`/recherche` (lecture seule, rien n'est réservé ni écrit dans le navigateur) pour ne pas proposer un envoi voué au refus.

Pour l'essayer sans rien activer en production, dans Vercel, **environnement Preview seulement** :
`RECHERCHE_VISITEUR_ACTIVE=true`, avec `TURNSTILE_SECRET_KEY`, `VISITEUR_IP_SECRET`, `SUPABASE_SERVICE_ROLE_KEY` et
`NEXT_PUBLIC_TURNSTILE_SITE_KEY`, puis redéployer la preview. Dans Cloudflare Turnstile, autoriser le nom d'hôte de la preview.
Les compteurs d'une preview reliée à la même base Supabase sont ceux de la production (purgés au bout de 2 jours).

