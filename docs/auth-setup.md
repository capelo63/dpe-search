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

## 4. Templates d'email (lien + code à 6 chiffres)

### Interrupteur `NEXT_PUBLIC_AUTH_CODE_ENABLED` (désactivé par défaut)

| Valeur | Comportement de `/login` |
|---|---|
| absente / `false` (défaut) | lien seul : pas de champ de code ; `?error=callback` → « Ce lien doit être ouvert dans le même navigateur que ta demande. Redemande un lien depuis ce navigateur. » |
| `true` | lien **et** champ de code à 6 chiffres (`verifyOtp`) après l'envoi ; `?error=callback` → « Retourne dans l'onglet où tu as lancé ta recherche, ou saisis le code ici pour la retrouver. » avec le champ de code |

**Ordre d'activation** : 1) coller le modèle ci-dessous dans Supabase (Magic Link **et** Confirm signup), 2) envoyer un lien de test et vérifier que l'e-mail contient le code, 3) mettre `NEXT_PUBLIC_AUTH_CODE_ENABLED=true` dans Vercel et **redéployer** (variable `NEXT_PUBLIC_*` : lue à la compilation, un simple changement sans redéploiement n'a aucun effet). Activer l'interrupteur avant le modèle afficherait un champ de code alors que l'e-mail n'en contient pas.

Le lien magique (flow PKCE) ne marche que dans le **navigateur où il a été
demandé** (le cookie du code PKCE y est posé) : clic dans l'application Gmail
ou lecture de l'e-mail sur téléphone après une demande sur ordinateur →
`/login?error=callback`. L'e-mail doit donc contenir aussi le **code à 6
chiffres** (`{{ .Token }}`), à saisir sur la page de connexion
(`verifyOtp`, aucun cookie nécessaire).

Authentication → Email Templates : coller le texte ci-dessous dans **les deux**
modèles **Magic Link** (utilisateur existant) **et Confirm signup** (premier
passage : `signInWithOtp` crée l'utilisateur et envoie ce modèle-là).

Objet : `Ton code de connexion : {{ .Token }}`

```html
<h2>Connexion à Where is le bien ?</h2>
<p>Ton code à 6 chiffres :</p>
<p style="font-size:28px;font-weight:bold;letter-spacing:6px">{{ .Token }}</p>
<p>Saisis-le sur la page de connexion : ça marche depuis n'importe quel navigateur ou appareil.</p>
<p>Ce code est valable 1 heure.</p>
<p>Tu peux aussi <a href="{{ .ConfirmationURL }}">cliquer ici pour te connecter</a>
(à ouvrir dans le même navigateur que celui où tu as demandé le lien).</p>
<p>Si tu n'es pas à l'origine de cette demande, ignore cet e-mail.</p>
```

Réglage : Authentication → Providers → Email → **Email OTP Length** = 6 (valeur
par défaut), et expiration (Email OTP Expiration) à garder à 3600 s ou moins.

## 5. Vérifications avant de tester en réel

- [ ] Provider Email activé, mot de passe désactivé
- [ ] Modèles d'e-mail Magic Link ET Confirm signup : contiennent `{{ .Token }}` (section 4), puis seulement `NEXT_PUBLIC_AUTH_CODE_ENABLED=true`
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


### Phrase à ajouter dans l'e-mail (reprise inter-navigateurs)

Juste à côté du code `{{ .Token }}`, dans les deux modèles : **« Saisis-le dans l'onglet où tu as lancé ta recherche. »** (texte de référence : `COPY.login.emailCodeHint`, `lib/copy.ts`). À mettre à jour côté Supabase à la main ; l'application n'en dépend pas.

### Recherche en attente et autre navigateur

La recherche lancée sans session n'existe que dans le sessionStorage de l'onglet d'origine. Pour qu'un code saisi dans **un autre navigateur** la retrouve, l'adresse de retour (`next`) porte les **critères** de la recherche (`rc` conso, `rg` GES, `rz` codes postaux, `rt` tout Marseille, `rs` surface, `re` étage, `ra` année, `rd` date DPE) : jamais d'e-mail ni de donnée personnelle. `lib/resume-criteria.ts` applique une liste blanche, des formats stricts, des bornes de valeurs et une taille maximale (240 caractères) ; `sanitizeNextPath` nettoie tout `next` vers `/recherche` (champs inconnus supprimés, critères invalides supprimés, adresse externe refusée). En cas d'échec du lien (`/login?error=callback`), `next` est conservé ; après un code valide, la recherche est reprise (écran « Te voilà connecté ! », puis résultats avec le message de bienvenue unique). Critères absents ou invalides : comportement habituel (accueil).
