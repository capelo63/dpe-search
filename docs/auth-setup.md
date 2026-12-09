# Configuration Supabase Auth (checkpoint auth V1 — magic link)

Ce checkpoint ajoute l'authentification (Supabase Auth, magic link email
uniquement — pas de mot de passe, pas d'OAuth en V1). La partie code est
gérée par cette PR ; les réglages ci-dessous sont à faire **côté humain**,
dans le dashboard Supabase du projet (Auth → Providers / URL Configuration /
Email Templates).

## 1. Provider Email (magic link)

- Authentication → Providers → **Email** : activé.
- Authentication → Providers → **Email** → désactiver l'option mot de passe
  (« Email Password » / « Enable password sign-ups » selon la version du
  dashboard) : on ne veut que le lien magique (`signInWithOtp`), jamais de
  mot de passe stocké.

## 2. Redirect URLs

Authentication → URL Configuration → **Redirect URLs**. Liste à tenir à jour
au fil des checkpoints (ajouter, ne jamais retirer une URL encore utilisée
en prod) :

| URL                                       | Depuis quand         | Pourquoi |
|--------------------------------------------|----------------------|----------|
| `http://localhost:3000/**`                 | checkpoint auth V1   | dev local |
| `https://dpe-search.vercel.app/**`         | checkpoint auth V1   | prod actuelle (Vercel) |
| `https://whereislebien.fr/**`                 | checkpoint 3 (rebrand)| domaine marchand (« Where is le bien ? »), à ajouter quand il sera configuré — **ne pas retirer l'URL Vercel à ce moment-là** si elle reste accessible |

## 3. Site URL

Authentication → URL Configuration → **Site URL** :

- Dev : `http://localhost:3000`
- Prod actuelle : `https://dpe-search.vercel.app`
- À reconfigurer en `https://whereislebien.fr` au checkpoint 3.

## 4. Templates d'email (lien indépendant du navigateur + code à 6 chiffres)

### Principe

Le lien et le code à 6 chiffres partagent **le même jeton à usage unique**. L'ancien lien (`{{ .ConfirmationURL }}`, flow PKCE) ne fonctionnait que dans le navigateur de la demande (cookie `code_verifier`) ; ouvert ailleurs, il consommait le jeton et le code devenait invalide. Le nouveau lien pointe vers **`/auth/confirm`** avec `token_hash` (`{{ .TokenHash }}`) : la page affiche « Confirme ta connexion » + bouton « Me connecter » ; la vérification (`verifyOtp({ token_hash, type })`, côté serveur) n'a lieu **qu'au clic**, ce qui protège le jeton contre les pré-chargements de liens par les messageries. Aucun cookie préalable n'est nécessaire : le lien marche dans n'importe quel navigateur, et la recherche en attente est reprise (critères portés par `next`, voir plus bas).

Le code reste utilisable **dans l'onglet d'origine** ; une fois le lien OU le code utilisé, l'autre ne marche plus (phrase dans l'e-mail et sur `/login`, `lib/copy.ts`).

### Interrupteur `NEXT_PUBLIC_AUTH_CODE_ENABLED` (désactivé par défaut)

| Valeur | Comportement de `/login` |
|---|---|
| absente / `false` (défaut) | lien seul, pas de champ de code ; `?error=callback` → « Ce lien n’a pas pu être utilisé (déjà ouvert ou expiré). Redemande un lien : il fonctionne dans n’importe quel navigateur. » |
| `true` | lien **et** champ de code à 6 chiffres (`verifyOtp`) après l'envoi, pour la saisie dans l'onglet d'origine |

### Types `verifyOtp` (à vérifier avant de déployer)

- **Confirm signup** : la documentation Supabase donne `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email` (**`type=email`**). Recovery : `type=recovery` (non utilisé ici).
- **Magic Link** : la documentation n'a **pas** de modèle `{{ .TokenHash }}` pour ce cas (son exemple utilise `{{ .ConfirmationURL }}`). Le type attendu pour un utilisateur existant n'est pas documenté explicitement : on recommande `type=email` aussi (équivalent de `magiclink` pour `signInWithOtp`). La route `/auth/confirm` accepte `email`, `magiclink` et `signup` ; tout autre type est refusé. **Non vérifié contre un vrai Supabase** : tester les deux modèles (utilisateur existant ET nouvel utilisateur) avec un vrai e-mail avant de généraliser ; si le type `email` est refusé pour Magic Link, remplacer par `type=magiclink`.

### Modèle recommandé (à coller dans **Magic Link** ET **Confirm signup**)

Objet : `Ton lien de connexion — ou ton code : {{ .Token }}`

```html
<h2>Connexion à Where is le bien ?</h2>
<p>Clique sur le bouton pour te connecter (dans n'importe quel navigateur, sur n'importe quel appareil) :</p>
<p><a href="{{ .RedirectTo }}&token_hash={{ .TokenHash }}&type=email"
      style="display:inline-block;padding:12px 20px;background:#111;color:#fff;border-radius:8px;text-decoration:none">Me connecter</a></p>
<p>Ou saisis ce code à 6 chiffres dans l'onglet où tu as lancé ta recherche :</p>
<p style="font-size:28px;font-weight:bold;letter-spacing:6px">{{ .Token }}</p>
<p><strong>Utilise le bouton OU le code : une fois l'un utilisé, l'autre ne marche plus.</strong></p>
<p>Ce lien et ce code sont valables 1 heure.</p>
<p>Si tu n'es pas à l'origine de cette demande, ignore cet e-mail.</p>
```

`{{ .RedirectTo }}` vaut l'`emailRedirectTo` de l'application : `https://<site>/auth/confirm?next=<chemin + critères>`. Il contient déjà un `?` : d'où `&token_hash=…`. Cela suppose que l'URL est dans la liste **Redirect URLs** (section 2, `/**`) ; sinon Supabase la remplace par la Site URL et `next` est perdu. Variante `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email&next={{ .RedirectTo }}` (forme de la documentation) : **déconseillée** ici, car `next` y devient une URL absolue, refusée par `sanitizeNextPath` (la reprise des critères serait perdue, retour à l'accueil).

Le lien ne porte jamais d'e-mail ni de donnée personnelle : seuls `token_hash` (jeton haché), `type` et `next` (critères de recherche autorisés, liste blanche).

### Version de transition (code seul, avant le déploiement de la route)

À utiliser tant que `/auth/confirm` n'est pas en production (ou en cas de retour arrière partiel) : l'ancien lien est conservé.

```html
<h2>Connexion à Where is le bien ?</h2>
<p>Ton code à 6 chiffres :</p>
<p style="font-size:28px;font-weight:bold;letter-spacing:6px">{{ .Token }}</p>
<p>Saisis-le dans l'onglet où tu as lancé ta recherche.</p>
<p>Ce code est valable 1 heure.</p>
<p>Tu peux aussi <a href="{{ .ConfirmationURL }}">cliquer ici pour te connecter</a>
(à ouvrir dans le même navigateur que celui où tu as demandé le lien).</p>
<p>Si tu n'es pas à l'origine de cette demande, ignore cet e-mail.</p>
```

### Ordre de déploiement

1. **Déployer l'application** (route `/auth/confirm`, publique dans le middleware). Vérifier à la main : `https://<site>/auth/confirm` sans paramètre → « Ce lien n'est pas valide » ; avec un `token_hash` quelconque de bonne forme → page « Confirme ta connexion » **sans** appel à Supabase.
2. **Ensuite seulement**, changer les modèles Supabase (Magic Link ET Confirm signup). Inverser l'ordre enverrait des e-mails vers une page inexistante.
3. Tester en réel : demande depuis un navigateur, ouverture du lien dans un autre (ou sur téléphone), clic « Me connecter », reprise de la recherche ; puis un deuxième cas où l'on saisit le code dans l'onglet d'origine.
4. `NEXT_PUBLIC_AUTH_CODE_ENABLED=true` + redéploiement si le champ de code est voulu (variable lue à la compilation).

Les e-mails déjà envoyés avec l'ancien lien (`/auth/callback`) continuent de fonctionner dans leur navigateur d'origine : la route `/auth/callback` est **conservée**. Le flow PKCE reste un réglage de la bibliothèque cliente (pas de code à retirer) ; supprimer `/auth/callback` pourra se faire dans une PR ultérieure, environ une heure (durée de vie des jetons) après le changement des modèles.

### Retour arrière

Remettre dans Supabase les modèles « version de transition » (ou l'ancien modèle avec `{{ .ConfirmationURL }}`). Rien d'autre à défaire : `/auth/callback` est resté en place. Les e-mails déjà envoyés avec le nouveau lien restent valables tant que la route `/auth/confirm` est déployée.

Réglage : Authentication → Providers → Email → **Email OTP Length** = 6 (valeur par défaut), et expiration (Email OTP Expiration) à garder à 3600 s ou moins.

### Erreurs et textes

- Lien expiré / déjà utilisé : « Ce lien ne fonctionne plus » + bouton « Recevoir un nouveau lien » (vers `/login?next=…`, critères conservés).
- Lien invalide (`token_hash` ou `type` absent / mal formé) : « Ce lien n’est pas valide. Redemande un lien. », sans appel à Supabase.
- `next` falsifié : `sanitizeNextPath` (adresse externe refusée) et `cleanRechercheNext` (liste blanche `rc rg rz rt rs re ra rd`, bornes, 240 caractères maximum ; critères invalides supprimés ou refusés).
- Textes centralisés dans `lib/copy.ts` (`COPY.login`, `COPY.confirm`).

## 5. Vérifications avant de tester en réel

- [ ] Provider Email activé, mot de passe désactivé
- [ ] Route `/auth/confirm` déployée, PUIS modèles d'e-mail Magic Link ET Confirm signup (`{{ .TokenHash }}` + `{{ .Token }}`, section 4), puis seulement `NEXT_PUBLIC_AUTH_CODE_ENABLED=true`
- [ ] Redirect URLs : `localhost:3000/**` + URL Vercel prod
- [ ] Site URL correcte pour l'environnement testé
- [ ] Migration `supabase/migrations/20260906_dpe_auth_v1.sql` jouée (ajout
      de `user_id` sur `dpe_search_query`)

## Pourquoi ces choix (contexte pour la suite)

- **Magic link uniquement** : moins de friction à l'inscription, pas de mot
  de passe à sécuriser/faire oublier/faire réinitialiser, moins de surface
  d'attaque (pas de credential stuffing possible). Le compromis (email requis
  à chaque connexion) est acceptable pour un outil à usage peu fréquent.
- **Pas de table `dpe_users` custom** : `auth.users` (natif Supabase) suffit
  tant qu'on ne stocke que l'email — déjà présent nativement. Une table de
  profil public n'a de sens qu'à partir du moment où on stocke autre chose
  (nom, préférences...), prévu à un checkpoint ultérieur.
- **RLS stricte depuis le checkpoint sécurité** (`supabase/migrations/
  20261130_rls_strict.sql`) : chaque utilisateur authentifié ne voit et ne
  modifie plus que ses propres recherches/candidats (`user_id = auth.uid()`,
  ou via la recherche parente pour les candidats). Le rôle `anon` n'a plus
  aucun droit sur ces deux tables. Procédure de déploiement complète (ordre
  exact, scripts de test d'isolation, retour en arrière) : voir
  `docs/rls-rollout.md`. Les policies grand ouvertes historiques
  (`dpe_v0_open_*`) et le traçage `warnIfNotOwner` (devenus obsolètes une
  fois le blocage réel actif) ont été retirés à cette occasion.


### Recherche en attente et autre navigateur

La recherche lancée sans session n'existe que dans le sessionStorage de l'onglet d'origine. Pour qu'un lien ouvert dans **un autre navigateur** la retrouve, l'adresse de retour (`next`, portée par `emailRedirectTo` → `/auth/confirm?next=…`) contient les **critères** de la recherche (`rc` conso, `rg` GES, `rz` codes postaux, `rt` tout Marseille, `rs` surface, `re` étage, `ra` année, `rd` date DPE) : jamais d'e-mail ni de donnée personnelle. `lib/resume-criteria.ts` applique une liste blanche, des formats stricts, des bornes et une taille maximale (240 caractères) ; après connexion, la recherche est reprise (écran « Te voilà connecté ! », puis résultats avec le message de bienvenue unique). Critères absents ou invalides : accueil.
