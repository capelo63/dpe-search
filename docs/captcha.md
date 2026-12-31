# Vérification anti-robots à la connexion

Cloudflare Turnstile (mode Managed) protège la demande d'e-mail de connexion (`/login`) contre les envois en série par des scripts.

## Fonctionnement

- Le site obtient un jeton auprès de Cloudflare et l'envoie à Supabase (`signInWithOtp({ options: { captchaToken } })`).
  **Pour la connexion, la vérification du jeton est faite par Supabase Auth**, pas par le site. Aucune clé secrète n'est dans ce dépôt.
- **Recherche sans compte** (pas encore active) : son jeton sera vérifié par notre serveur (`lib/turnstile-serveur.ts`, action
  `recherche`), avec `TURNSTILE_SECRET_KEY`, variable serveur de l'hébergeur, jamais dans le dépôt. La connexion ne change pas.
- La clé de **site** (publique) est `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, lue à la compilation. **Vide : rien n'est affiché ni chargé**, la
  connexion marche comme avant.
- Le widget (`lib/turnstile.ts`, `lib/use-turnstile.ts`) est en `appearance: 'interaction-only'` (invisible tant que Cloudflare n'a pas
  besoin d'une interaction), en français, thème clair. La vérification démarre à l'ouverture de la page : le jeton est prêt quand l'e-mail est saisi.
- Un jeton ne sert qu'une fois : le widget est réinitialisé après chaque envoi (aussi pour « Recevoir un nouveau lien ») et après un refus de Supabase.
  Un jeton expiré est renouvelé sans message.
- Pas d'impasse : si le script est bloqué ou échoue, un message et un bouton « Réessayer » s'affichent, et l'envoi reste possible sans
  jeton. Tant que Supabase n'impose pas le captcha, la connexion marche donc ; une fois imposé, Supabase refuse et le message s'affiche.
- CSP (`lib/csp.ts`) : `https://challenges.cloudflare.com` en `script-src` (avec le nonce et `strict-dynamic`), `frame-src` et `connect-src`. Le script reçoit le nonce de la page.
- Politique de confidentialité : le paragraphe correspondant n'apparaît que si la clé de site est configurée (`LEGAL.antiRobots`, `lib/legal.ts`).

## Ordre d'activation

1. Fusionner et déployer ce code **sans** la variable : rien ne change.
2. Créer le widget Turnstile (mode Managed) chez Cloudflare, avec le domaine du site.
3. Ajouter `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (clé de site) sur Vercel et redéployer : le jeton est envoyé à Supabase, qui l'ignore tant qu'il n'impose rien.
4. Vérifier la connexion (jeton envoyé, aucune erreur dans la console).
5. Seulement ensuite, activer la protection par captcha dans les réglages Supabase (Authentication, protection contre les robots, Turnstile) avec la clé **secrète** de Cloudflare (saisie dans Supabase uniquement).

## Désactiver en cas de problème

1. Désactiver la protection par captcha dans les réglages Supabase : Supabase n'exige plus de jeton.
2. Retirer `NEXT_PUBLIC_TURNSTILE_SITE_KEY` de Vercel et redéployer : le widget disparaît.

Si Cloudflare est indisponible : le widget échoue, l'utilisateur voit le message et « Réessayer ». Si la protection est imposée côté Supabase, plus
personne ne peut se connecter tant que Cloudflare est en panne : appliquer la procédure ci-dessus (étape 1 suffit à rouvrir la connexion).

## Tests

`tests/captcha.spec.ts` (serveur dédié, script Cloudflare remplacé par un script simulé : aucun accès réseau), `tests/captcha-off.spec.ts`
(sans variable, et recherche de clés secrètes dans le dépôt), `tests/en-tetes.spec.ts` (CSP).
