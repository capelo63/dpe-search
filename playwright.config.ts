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
  ],
  projects: [
    {
      name: 'desktop-chromium',
      testMatch: ['recherche-wizard.spec.ts', 'historique.spec.ts'],
      use: { ...devices['Desktop Chrome'], baseURL: 'http://localhost:3919' },
    },
    // Émulation mobile en Chromium (seul moteur installé dans cet
    // environnement) : device Android plutôt qu'iPhone, qui utiliserait
    // WebKit par défaut et échouerait faute de binaire WebKit local.
    {
      name: 'mobile-chromium',
      testMatch: 'recherche-wizard.spec.ts',
      use: { ...devices['Pixel 7'], baseURL: 'http://localhost:3919' },
    },
    {
      name: 'homepage-public',
      testMatch: ['homepage-public.spec.ts', 'copy.spec.ts', 'scoring.spec.ts', 'bdnb.spec.ts'],
      use: { ...devices['Desktop Chrome'], baseURL: 'http://localhost:3920' },
    },
  ],
});
