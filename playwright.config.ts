import { defineConfig, devices } from '@playwright/test';

// Suite minimale (une seule spec à ce stade) : non-régression du parcours
// /recherche (cf. tests/recherche-wizard.spec.ts). Démarre son propre
// `next dev` sur un port dédié pour ne pas entrer en conflit avec une
// instance déjà lancée en session.
export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:3919',
  },
  webServer: {
    command: 'npx next dev -p 3919',
    url: 'http://localhost:3919',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
  projects: [
    { name: 'desktop-chromium', use: { ...devices['Desktop Chrome'] } },
    // Émulation mobile en Chromium (seul moteur installé dans cet
    // environnement) : device Android plutôt qu'iPhone, qui utiliserait
    // WebKit par défaut et échouerait faute de binaire WebKit local.
    { name: 'mobile-chromium', use: { ...devices['Pixel 7'] } },
  ],
});
