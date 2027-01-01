import { defineConfig, devices } from '@playwright/test';

// Deux serveurs `next dev` dédiés, chacun sur son port :
// - 3919, sans credentials Supabase : utilisé par recherche-wizard.spec.ts,
//   dont les scénarios ne dépendent pas de l'état d'authentification.
// - 3920, avec de fausses variables NEXT_PUBLIC_SUPABASE_* (URL injoignable,
//   jamais appelée) : nécessaire pour homepage-public.spec.ts, qui vérifie
//   le comportement réel du middleware (lib/supabase-middleware.ts). Sans
//   ces variables, le middleware laisse tout passer sans vérifier de
//   session (cf. son propre commentaire) : le test ne prouverait alors rien.
// Pour un visiteur anonyme fraîchement arrivé (aucun cookie de session),
// supabase-js répond localement `{ user: null }` sans jamais appeler cette
// URL (cf. GoTrueClient._getUser -> _useSession, AuthSessionMissingError) :
// pas besoin d'un vrai serveur Supabase (ni même d'un mock HTTP) pour tester
// les parcours "déconnecté".
export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  retries: 0,
  reporter: 'list',
  webServer: [
    {
      command: 'npx next dev -p 3919',
      url: 'http://localhost:3919',
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    {
      command: 'npx next dev -p 3920',
      url: 'http://localhost:3920',
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      env: {
        NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:1/not-a-real-supabase-project',
        NEXT_PUBLIC_SUPABASE_ANON_KEY: 'dummy-anon-key-for-tests',
      },
    },
    // Serveur avec la connexion par code ACTIVÉE (NEXT_PUBLIC_AUTH_CODE_ENABLED=true), pour tests/login-code.spec.ts.
    // Les autres serveurs l'ont désactivée (valeur par défaut).
    {
      command: 'npx next dev -p 3922',
      url: 'http://localhost:3922',
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      env: {
        // Faux backend (cf. mock-backend.cjs) : connexion par code, recherche et résultats de bout en bout.
        NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:4010',
        NEXT_PUBLIC_SUPABASE_ANON_KEY: 'dummy-anon-key-for-tests',
        NEXT_PUBLIC_AUTH_CODE_ENABLED: 'true',
        // Indexation OUVERTE sur ce serveur (tests/indexation-ouverte.spec.ts) ; fermée partout ailleurs.
        NEXT_PUBLIC_INDEXING_ENABLED: 'true',
        NEXT_PUBLIC_CONTACT_EMAIL: 'contact@example.test',
        NODE_OPTIONS: '--require ./tests/fixtures/redirect-external-fetch.cjs',
        NEXT_DIST_DIR: '.next-authcode',
        // Compteurs (quotas) : clé serveur factice, limite mensuelle relevée (les tests de quota ont leur propre serveur, plus bas).
        SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
        LIMITE_RECHERCHES_MENSUELLE: '1000',
      },
    },
    // Faux backend (Supabase en mémoire + ADEME/BDNB simulés, BDNB en 504) et
    // un serveur Next dédié branché dessus, pour tests/resultats.spec.ts. Le
    // préchargement redirige les appels sortants ADEME/BDNB du serveur vers le
    // faux backend (aucun appel réseau réel).
    {
      command: 'node tests/fixtures/mock-backend.cjs',
      url: 'http://127.0.0.1:4010/health',
      reuseExistingServer: !process.env.CI,
      timeout: 15_000,
    },
    {
      command: 'npx next dev -p 3921',
      url: 'http://localhost:3921',
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      env: {
        NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:4010',
        NEXT_PUBLIC_SUPABASE_ANON_KEY: 'dummy-anon-key-for-tests',
        NODE_OPTIONS: '--require ./tests/fixtures/redirect-external-fetch.cjs',
        NEXT_DIST_DIR: '.next-resultats',
        LIMITE_RECHERCHES_MENSUELLE: '1000',
        // Nouvel essai espacé après un 429 BDNB : délai court en test.
        BDNB_RETRY_DELAY_MS: '40',
        // Formulaire de contact : faux Brevo (redirigé vers le faux backend) et compteur d'envois (faux Supabase).
        BREVO_API_KEY: 'test-brevo-key',
        SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
      },
    },
    // Serveur dédié aux tests de quotas (tests/quotas.spec.ts) : son propre faux backend (port 4011, compteurs et horloge simulée à
    // lui seul) et la limite mensuelle PAR DÉFAUT (5) : aucune surcharge LIMITE_RECHERCHES_MENSUELLE.
    {
      command: 'node tests/fixtures/mock-backend.cjs',
      url: 'http://127.0.0.1:4011/health',
      reuseExistingServer: !process.env.CI,
      timeout: 15_000,
      env: { MOCK_PORT: '4011' },
    },
    {
      command: 'npx next dev -p 3923',
      url: 'http://localhost:3923',
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      env: {
        NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:4011',
        NEXT_PUBLIC_SUPABASE_ANON_KEY: 'dummy-anon-key-for-tests',
        NODE_OPTIONS: '--require ./tests/fixtures/redirect-external-fetch.cjs',
        MOCK_PORT: '4011',
        NEXT_DIST_DIR: '.next-quotas',
        BDNB_RETRY_DELAY_MS: '40',
        QUOTA_EMAIL_PEPPER: 'test-pepper-not-a-real-secret',
        // Recherche sans compte ACTIVÉE sur ce serveur seulement (tests/quotas.spec.ts) ; valeurs factices.
        RECHERCHE_VISITEUR_ACTIVE: 'true',
        NEXT_PUBLIC_TURNSTILE_SITE_KEY: 'test-site-key-not-real',
        TURNSTILE_SECRET_KEY: ['faux', 'secret', 'de', 'test'].join('-'),
        VISITEUR_IP_SECRET: 'x'.repeat(40),
        SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
      },
    },
    // Serveur avec la vérification anti-robots ACTIVÉE (clé de site factice ; le script Cloudflare est remplacé par un script
    // simulé dans les tests, aucun accès réseau) et la connexion par code, pour tests/captcha.spec.ts.
    {
      command: 'npx next dev -p 3924',
      url: 'http://localhost:3924',
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      env: {
        NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:4010',
        NEXT_PUBLIC_SUPABASE_ANON_KEY: 'dummy-anon-key-for-tests',
        NEXT_PUBLIC_AUTH_CODE_ENABLED: 'true',
        NEXT_PUBLIC_TURNSTILE_SITE_KEY: 'test-site-key-not-real',
        NEXT_DIST_DIR: '.next-captcha',
      },
    },
  ],
  projects: [
    {
      name: 'desktop-chromium',
      testMatch: ['recherche-wizard.spec.ts', 'historique.spec.ts', 'import-capture.spec.ts', 'capture-ges-un-chiffre.spec.ts', 'capture-petites.spec.ts', 'capture-compact.spec.ts', 'capture-doutes.spec.ts'],
      use: { ...devices['Desktop Chrome'], baseURL: 'http://localhost:3919' },
    },
    // Émulation mobile en Chromium (seul moteur installé dans cet
    // environnement) : device Android plutôt qu'iPhone, qui utiliserait
    // WebKit par défaut et échouerait faute de binaire WebKit local.
    {
      name: 'mobile-chromium',
      testMatch: ['recherche-wizard.spec.ts', 'import-capture.spec.ts'],
      use: { ...devices['Pixel 7'], baseURL: 'http://localhost:3919' },
    },
    {
      name: 'resultats-mock',
      testMatch: ['titre-resultats.spec.ts', 'resultats.spec.ts', 'reprise.spec.ts', 'carte-sans-coordonnees.spec.ts', 'surface-seule.spec.ts', 'finitions.spec.ts', 'contact.spec.ts', 'outre-mer-resultats.spec.ts', 'quota-affichage.spec.ts', 'biens.spec.ts', 'entete.spec.ts', 'carte.spec.ts'],
      use: { ...devices['Desktop Chrome'], baseURL: 'http://localhost:3921' },
    },
    // Audit mobile (360 / 390 px) sur le faux backend : tests/audit-mobile.spec.ts.
    {
      name: 'mobile-audit',
      testMatch: ['audit-mobile.spec.ts'],
      use: { ...devices['Pixel 7'], baseURL: 'http://localhost:3921' },
    },
    {
      name: 'quotas',
      testMatch: ['quotas.spec.ts'],
      use: { ...devices['Desktop Chrome'], baseURL: 'http://localhost:3923' },
    },
    {
      name: 'captcha',
      testMatch: ['captcha.spec.ts'],
      use: { ...devices['Desktop Chrome'], baseURL: 'http://localhost:3924' },
    },
    {
      name: 'auth-code-on',
      testMatch: ['login-code.spec.ts', 'lien-confirm.spec.ts', 'indexation-ouverte.spec.ts', 'pied-de-page-mailto.spec.ts'],
      use: { ...devices['Desktop Chrome'], baseURL: 'http://localhost:3922' },
    },
    {
      name: 'homepage-public',
      testMatch: ['homepage-public.spec.ts', 'login-code-off.spec.ts', 'import-capture-public.spec.ts', 'capture-parser.spec.ts', 'copy.spec.ts', 'resume-criteria.spec.ts', 'historique-compte.spec.ts', 'metadonnees.spec.ts', 'accessibilite.spec.ts', 'pied-de-page.spec.ts', 'pages-legales.spec.ts', 'pages-erreur.spec.ts', 'scoring.spec.ts', 'bdnb.spec.ts', 'ademe.spec.ts', 'optional-columns.spec.ts', 'france-fondations.spec.ts', 'france-parcours.spec.ts', 'contact-api.spec.ts', 'carte-popup.spec.ts', 'en-tetes.spec.ts', 'erreurs-api.spec.ts', 'csrf-origine.spec.ts', 'middleware-ferme.spec.ts', 'quotas-schema.spec.ts', 'captcha-off.spec.ts', 'outre-mer.spec.ts', 'email-quota.spec.ts', 'bornes.spec.ts', 'seo.spec.ts', 'erreurs-saisie.spec.ts', 'recalcul.spec.ts', 'visiteur.spec.ts', 'libelle-recherche.spec.ts'],
      use: { ...devices['Desktop Chrome'], baseURL: 'http://localhost:3920' },
    },
  ],
});
