# Référencement

## Le drapeau

`NEXT_PUBLIC_INDEXING_ENABLED` est la seule porte (`lib/seo.ts`). La variable est lue **à la compilation** : après un changement, redéployer.

| | Absent ou différent de `true` | `true` |
| --- | --- | --- |
| Balise robots des pages publiques | `noindex, nofollow` | `index, follow` |
| `/robots.txt` | interdit tout | autorise, sauf `/recherche`, `/shortlist`, `/historique`, `/login`, `/auth`, `/logout`, `/api` ; déclare le plan du site |
| `/sitemap.xml` | vide | les pages publiques |
| Pages et routes privées | `noindex, nofollow` | `noindex, nofollow` |

Le `noindex` des zones privées vient de la balise des pages et de l'en-tête `X-Robots-Tag` (`next.config.mjs`), y compris pour les routes et redirections.

## Ajouter ou modifier une page publique

1. Métadonnées : `publicMetadata({ path, title, description })`, description de 120 à 160 caractères dans `lib/copy.ts`.
2. La rendre accessible sans session (`lib/public-paths.ts`).
3. L'ajouter à `SITEMAP_PAGES` (`lib/seo.ts`). Quand son texte visible change, mettre à jour sa date `modifie` à la main.
4. L'ajouter à `PAGES_PUBLIQUES` (`tests/helpers/seo.ts`).

Icônes : `app/icon.svg` et les PNG de `public/icons` ; `app/favicon.ico` reprend les pixels de `icon-32.png` (à régénérer si l'icône change, en PNG RGBA). Le pied de page (`components/SiteFooter.tsx`) lie `/comment-ca-marche` et les pages légales.

Domaine et nom : `lib/brand.ts`. Image de partage : `app/opengraph-image.tsx`. Données structurées : `components/JsonLd.tsx` (pas d'`offers` tant que les prix ne sont pas décidés ; `FAQPage` seulement si une FAQ visible existe).

## Activer l'indexation au lancement

Avant :
- [ ] Contenus relus, mentions légales et confidentialité complètes (date de publication comprise).
- [ ] Le domaine `https://whereislebien.fr` sert la production ; les autres domaines (dont `www` et `*.vercel.app`) redirigent vers lui ou restent non indexés.
- [ ] Les déploiements de preview n'ont **pas** la variable à `true` : la définir dans Vercel pour « Production » seulement.
- [ ] Connexion, recherche et formulaire de contact fonctionnent en production.

Activer : définir `NEXT_PUBLIC_INDEXING_ENABLED=true`, redéployer, puis vérifier en production :
- [ ] `/robots.txt` autorise le site et cite le plan ; `/sitemap.xml` liste les pages publiques.
- [ ] L'accueil a `index, follow` ; `/login` a `noindex`.
- [ ] `/opengraph-image` s'affiche dans une fenêtre privée.
- [ ] Aperçu de partage : LinkedIn Post Inspector, Facebook Sharing Debugger, puis un message d'essai.
- [ ] Test des résultats enrichis de Google et validator.schema.org sur l'accueil.

Déclarer :
- [ ] [Google Search Console](https://search.google.com/search-console) : propriété « Domaine » `whereislebien.fr`, validation par enregistrement DNS TXT, puis « Sitemaps » → `https://whereislebien.fr/sitemap.xml`, et « Inspection de l'URL » sur l'accueil.
- [ ] [Bing Webmaster Tools](https://www.bing.com/webmasters) : importer depuis Search Console (ou valider le site), puis soumettre le même plan.

Revenir en arrière : retirer la variable et redéployer. Les pages déjà indexées ne disparaissent pas aussitôt, et comme `robots.txt` interdit alors l'exploration, le moteur ne relit pas le `noindex` : pour un retrait rapide, utiliser l'outil de suppression de Search Console.
