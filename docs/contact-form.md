# Formulaire de contact (`/contact`, `POST /api/contact`)

Le message part **par e-mail** vers `contact@whereislebien.fr` (API transactionnelle Brevo), l'adresse de l'utilisateur en `Reply-To`. **Rien n'est stocké** : pas de message, pas d'adresse e-mail en base. Le contenu n'est **jamais journalisé** (ni console, ni logs) : seuls des codes d'erreur et des statuts HTTP le sont.

## À configurer avant la mise en production

| Variable (Vercel, serveur uniquement) | Rôle |
|---|---|
| `BREVO_API_KEY` | Clé d'API transactionnelle Brevo (Brevo → SMTP et API → Clés API). Sans elle : le formulaire répond « momentanément indisponible » et renvoie vers l'adresse e-mail. |
| `BREVO_SENDER_EMAIL` | Expéditeur, **à valider dans Brevo** (défaut : `contact@whereislebien.fr`). |
| `SUPABASE_SERVICE_ROLE_KEY` | Compteur d'envois (voir « Plafond global »). Sans elle, le formulaire **refuse d'envoyer**. |

Jamais de préfixe `NEXT_PUBLIC_` : ces valeurs ne doivent pas atteindre le navigateur. Et jouer une fois `supabase/migrations/20261217_dpe_contact_envoi.sql` dans le SQL Editor Supabase.

**Le `grant select, insert … to service_role` de la migration est nécessaire.** La clé secrète (rôle `service_role`) contourne la RLS, mais **pas les droits SQL** de la table : sans ce `grant`, PostgREST répond **HTTP 403, code `42501`** (« permission denied for table dpe_contact_envoi »), le compteur est illisible et le formulaire refuse d'envoyer. Le `revoke all … from anon, authenticated` reste : ces deux rôles n'ont aucun accès. Table déjà créée sans le `grant` : jouer seulement `grant select, insert on table public.dpe_contact_envoi to service_role;`.

Brevo n'était jusqu'ici branché que côté Supabase (SMTP des e-mails de connexion) : le code n'avait aucune clé d'API. La clé d'API est donc nouvelle ; elle partage le **quota d'envoi du compte Brevo** avec les e-mails de connexion, d'où le plafond ci-dessous.

## Chaîne de contrôles (dans l'ordre)

1. **Champ piège** (`website`, hors écran, `aria-hidden`, `tabindex=-1`) rempli → réponse « envoyé » sans rien envoyer (le robot n'apprend rien).
2. **Délai minimum de 3 s** entre l'affichage du formulaire et l'envoi (`shownAt`, posé par le navigateur). Un robot peut le falsifier : protection de confort, pas une garantie.
3. **Validation** côté serveur : e-mail (format, 254 caractères), sujet dans la liste (Question, Problème technique, Mes données personnelles, Autre), message de 1 à 2 000 caractères (un emoji compte pour un). Le sujet est figé par la liste et l'e-mail interdit sauts de ligne et chevrons : aucune injection d'en-tête.
4. **Limite par adresse IP : 5 envois par heure** (tentatives valides seulement : un robot piégé ou une saisie invalide n'épuise pas la limite).
5. Service configuré (`BREVO_API_KEY` et `SUPABASE_SERVICE_ROLE_KEY`), sinon 503.
6. **Plafond global : 30 envois par 24 h glissantes** (ci-dessous).
7. Envoi Brevo, puis une ligne dans le compteur.

### Courrier reçu (`lib/contact-mail.ts`)

Deux versions envoyées à Brevo : `htmlContent` (sobre, styles en ligne, une seule colonne de 600 px au plus, lisible sur mobile) et `textContent`. Objet : `[Contact] <sujet>`. Contenu : en-tête « Nouveau message depuis le formulaire de contact de Where is le bien ? », blocs libellés **Sujet**, **E-mail du visiteur** (lien `mailto`), **Date et heure (Paris)** (fuseau `Europe/Paris`), puis le **Message** dans un encadré avec ses retours à la ligne (`<br>` en HTML, sauts de ligne en texte), et la ligne « Réponds directement à cet e-mail : ta réponse partira vers le visiteur » (le `Reply-To` est l'e-mail du visiteur).

**Échappement** : tout ce que le visiteur a saisi (e-mail, sujet, message) est échappé (`& < > " '`) avant d'entrer dans le HTML, y compris dans l'attribut `href` du `mailto` ; le message est échappé avant l'insertion des `<br>`. La version texte garde le texte tel quel (un lecteur de courrier ne l'interprète pas). Le sujet est figé par la liste et l'e-mail refuse espaces, sauts de ligne, guillemets et chevrons : aucun en-tête ni attribut ne peut être ajouté. Le courrier ne contient rien de plus que le sujet, l'e-mail, le message et la date d'envoi : pas d'adresse IP. L'interface affiche la confirmation, jamais le message.

Réponses : `{ ok: true }`, ou `{ error, message }` avec `error` ∈ `invalid` (400, `fields`), `too_fast` (400), `rate_limited` (429), `daily_cap` (429), `unavailable` (503), `send_failed` (502). Chaque message d'erreur invite à écrire à `contact@whereislebien.fr`, affiché en lien `mailto` sous le formulaire.

## Limite par IP : une protection d'appoint

⚠️ Le compteur par IP est **en mémoire de l'instance** serveur. En serverless (Vercel), il **n'est pas fiable à lui seul** : une instance froide repart de zéro, plusieurs instances en parallèle ne partagent rien, et l'adresse vient d'un en-tête (`x-forwarded-for`) renseigné par l'hébergeur. Il décourage l'abus d'une seule source, pas une attaque répartie. **C'est le plafond global, en base, qui protège le quota Brevo.** Même limite connue pour `lib/rate-limit.ts`.

L'adresse IP n'est ni journalisée ni stockée : seulement gardée en mémoire pendant l'heure, pour ce compteur (dit dans la politique de confidentialité).

## Plafond global : 30 envois par jour

Le quota Brevo est partagé avec les e-mails de connexion : un spam du formulaire ne doit pas empêcher les utilisateurs de se connecter. Table `dpe_contact_envoi` : **une ligne par envoi réussi, avec sa date (`envoye_le`) et rien d'autre** (ni message, ni e-mail, ni IP). Avant chaque envoi, la route compte les lignes des dernières 24 h ; à 30, elle répond `daily_cap` sans rien envoyer.

- **Aucun accès public** : RLS activée, **aucune policy**, droits retirés à `anon` et `authenticated`. L'accès se fait côté serveur seulement, avec la clé *service role* (`lib/contact-quota.ts`, la seule utilisation de cette clé dans le code ; elle contourne la RLS par conception).
- **Échec fermé** : base injoignable ou clé absente → on n'envoie pas (réponse `unavailable`). Le quota Brevo prime sur la disponibilité du formulaire.
- **Diagnostic d'un 503 « compteur d'envois illisible »** : le journal donne désormais, pour chaque échec de lecture ou d'écriture du compteur, `HTTP <statut>, code <code>, message « … », indication « … »` tels que renvoyés par Supabase, et la nature de la clé : préfixe public (`sb_secret_`, `eyJ` pour un JWT, `sb_publishable_` pour une clé publique par erreur, sinon `inconnu`) et longueur. **Jamais la valeur de la clé** (masquée même si Supabase la renvoie dans un message), ni le message de l'utilisateur, ni son e-mail. Lecture des codes : HTTP 403 avec le code `42501` = droits SQL manquants pour `service_role` (le `grant` de la migration) ; `PGRST205` / HTTP 404 = la table n'existe pas (migration `20261217_dpe_contact_envoi.sql` non jouée) ; 401 ou `PGRST301` = clé refusée (mauvaise clé, ou clé publique) ; 403 sans code = refus de la passerelle ; `fetch failed` / HTTP 0 = base injoignable (`NEXT_PUBLIC_SUPABASE_URL`).
- **Appel REST direct, sans `@supabase/supabase-js`** (`lib/contact-quota.ts`). Constat en preview avec la clé `sb_secret_…` (41 caractères) : `HTTP 403`, code, message et indication vides, c'est-à-dire une réponse de la passerelle, pas de PostgREST (la table existe, la RLS est active). Hypothèse : `supabase-js` 2.115.0 envoie la clé secrète aussi en `Authorization: Bearer`, et la passerelle refuse un Bearer qui n'est pas un JWT. L'appel direct n'envoie donc que `apikey: <clé>`, plus `Accept-Profile: public` (lecture) ou `Content-Profile: public` (écriture), **jamais `Authorization`**.
  - Comptage : `GET /rest/v1/dpe_contact_envoi?select=envoye_le&envoye_le=gte.<date ISO − 24 h>` avec `Prefer: count=exact`, `Range-Unit: items` et `Range: 0-0` : une seule ligne ramenée, le total est lu dans `Content-Range` (`0-0/12`, ou `*/0` si vide). GET plutôt que HEAD pour que le corps d'une erreur reste lisible.
  - Insertion : `POST` du corps `{}` avec `Prefer: return=minimal`.
  - **Si le 403 persiste avec `apikey` seul**, la passerelle ne rejette plus un en-tête ; autres causes à vérifier côté Supabase : clé secrète désactivée ou révoquée (Settings → API Keys), clé d'un autre projet que `NEXT_PUBLIC_SUPABASE_URL`, restrictions réseau (Settings → Network restrictions : les adresses sortantes de Vercel ne sont pas fixes), et filtrage de l'agent utilisateur (le `fetch` de Node envoie `node` : on peut ajouter un `User-Agent` explicite). Le journal garde alors `HTTP 403` avec la nature de la clé pour comparer.
  - Testé : en-têtes exacts (pas d'`Authorization`, `apikey` seule, schéma public), total lu dans `Content-Range`, 403 vide, échec fermé. Le faux serveur de test reproduit le refus (403 vide si `Authorization` est présent).
- Un envoi réussi dont l'enregistrement échoue reste réussi (avertissement sans contenu).
- Course possible : des envois simultanés peuvent dépasser le plafond de quelques unités (compter puis écrire n'est pas atomique). Sans conséquence pour un plafond de protection.
- Changer le plafond : `CONTACT_DAILY_CAP` dans `lib/contact.ts`. Purge optionnelle des lignes de plus de 7 jours (la table ne grossit que de 30 lignes par jour au plus) : `delete from public.dpe_contact_envoi where envoye_le < now() - interval '7 days';`.

## Accessibilité

Champs avec `<label>`, erreurs reliées aux champs (`aria-invalid`, `aria-describedby`, `role="alert"`), focus sur le premier champ en erreur puis sur la confirmation, compteur de caractères visible et relié au champ, ordre de tabulation sans le champ piège. Contrôlé par axe (`tests/accessibilite.spec.ts`) et l'audit mobile 360/390 px.

## Tests

`tests/contact-api.spec.ts` (route appelée directement, faux Brevo et faux compteur : envoi, courrier HTML et texte (échappement, retours à la ligne, date de Paris), honeypot, délai, validation, limite IP, plafond, compteur en panne, service non configuré, Brevo en erreur, aucune fuite dans les journaux) et `tests/contact.spec.ts` (page, pré-remplissage, compteur, clavier, bout en bout contre le faux backend). Aucun envoi réel.

## Données personnelles

Rubrique « Formulaire de contact » de la politique de confidentialité (`components/legal/content.tsx`) : données, finalité (répondre), base légale (intérêt légitime), destinataires (la boîte de contact et Brevo), conservation, droits. **Durée de conservation : 12 mois après la dernière réponse, valeur à confirmer par l'éditeur** (`LEGAL.contactRetentionMonths`, `lib/legal.ts`) : les messages vivent dans la boîte de contact, pas dans l'application, il faut donc les purger à la main à l'échéance.
