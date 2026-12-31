import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { grouperBiens, lireBiensGardes, type LigneGardee, type RechercheOrigine } from '../lib/biens';

// « Mes biens » : liste des adresses gardées. Adresses, identifiants et dates synthétiques.
const MOCK = 'http://127.0.0.1:4010';
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');

async function signIn(page: Page, sub: string) {
  const exp = Math.floor(Date.now() / 1000) + 86400;
  const jwt = [b64({ alg: 'HS256', typ: 'JWT' }), b64({ sub, aud: 'authenticated', role: 'authenticated', exp }), 'sig'].join('.');
  const session = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 86400, expires_at: exp, user: { id: 'u1', aud: 'authenticated', email: 'test@example.com' } };
  await page.context().addCookies([{ name: 'sb-127-auth-token', value: 'base64-' + b64(session), url: 'http://localhost:3921' }]);
}
const recherche = async (page: Page, sub: string, date: string, plus: object = {}) =>
  ((await (await page.request.post(`${MOCK}/rest/v1/dpe_search_query`, { data: { user_id: sub, created_at: date, ...plus } })).json()) as { id: string }).id;
const ligne = (query_id: string, n: number, status = 'confirme', plus: object = {}) => ({
  query_id,
  status,
  identifiant_ban: `75115_0000_${String(n).padStart(5, '0')}`,
  adresse: `${n} rue Fictive`,
  code_postal: '75015',
  ademe_portee: 'logement',
  ...plus,
});
const enregistrer = (page: Page, lignes: object[]) => page.request.post(`${MOCK}/rest/v1/dpe_candidate`, { data: lignes });

test('une entrée par adresse : commune, type, date et lien vers chaque recherche où elle est gardée', async ({ page }) => {
  const sub = `u-biens-${randomUUID()}`;
  await signIn(page, sub);
  const ancienne = await recherche(page, sub, '2026-11-03T10:00:00Z', { type_bien: 'maison' });
  const recente = await recherche(page, sub, '2026-12-05T10:00:00Z', { type_bien: 'appartement' });
  const autre = await recherche(page, `${sub}-autre`, '2026-12-06T10:00:00Z');
  await enregistrer(page, [
    ligne(ancienne, 1), ligne(ancienne, 1), // deux diagnostics : une adresse, un lien
    ligne(recente, 1, 'confirme', { adresse: '1 rue Fictive 75015 Paris' }),
    ligne(ancienne, 2, 'confirme', { ademe_portee: 'immeuble' }),
    ligne(recente, 2, 'ecarte'), // gardée ici, écartée ailleurs : reste dans la liste
    ligne(recente, 3, 'ecarte'),
    ligne(recente, 4, 'a_verifier'),
    ligne(autre, 5), // recherche d'un autre compte
  ]);

  await page.goto('/biens');
  await expect(page.getByRole('heading', { name: 'Mes biens' })).toBeVisible();
  await expect(page.getByText('2 adresses gardées')).toBeVisible();
  const biens = page.getByTestId('bien');
  await expect(biens).toHaveCount(2);

  await expect(biens.nth(0)).toContainText('75015 Paris 15e');
  await expect(biens.nth(0).locator('p').first()).toHaveText('1 Rue Fictive'); // comme sur les cartes de résultats : voie seule
  await expect(biens.nth(0)).toContainText('Appartement');
  await expect(biens.nth(0).getByRole('link')).toHaveText(['Recherche du 5 décembre 2026 à 11:00', 'Recherche du 3 novembre 2026 à 11:00']);
  expect(await biens.nth(0).getByRole('link').evaluateAll((a) => a.map((l) => l.getAttribute('href')))).toEqual([`/shortlist/${recente}`, `/shortlist/${ancienne}`]);

  await expect(biens.nth(1)).toContainText('2 Rue Fictive');
  await expect(biens.nth(1)).toContainText('Immeuble');
  await expect(biens.nth(1).getByRole('link')).toHaveText(['Recherche du 3 novembre 2026 à 11:00']);

  await expect(page.locator('main')).not.toContainText(/3 rue|4 rue|5 rue|candidat|confirmé/i);
  await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', /noindex/);
  // Aucun bouton « Retirer » (lecture seule).
  await expect(page.locator('main button')).toHaveCount(0);
  // Aucune donnée de bâtiment demandée pour ces adresses.
  const bdnb = await (await page.request.get(`${MOCK}/__bdnb?prefix=75115_0000_`)).json();
  expect(JSON.stringify(bdnb)).not.toMatch(/75115_0000_/);
});

test('liste vide : message clair et lien vers « Mes recherches » ; lien « Mes biens » dans l’en-tête, sans défilement à 360 px', async ({ page }) => {
  await signIn(page, `u-biens-${randomUUID()}`);
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto('/');
  await expect(async () => {
    await page.getByRole('button', { name: 'Menu' }).click(); // sous 640 px, le lien est dans le menu de l'en-tête
    await expect(page.getByRole('button', { name: 'Menu' })).toHaveAttribute('aria-expanded', 'true', { timeout: 1000 });
  }).toPass();
  await page.getByRole('navigation', { name: 'Navigation principale' }).getByRole('link', { name: 'Mes biens' }).click();
  await expect(page).toHaveURL(/\/biens$/);
  await expect(page.getByText('Aucune adresse gardée pour l\'instant')).toBeVisible();
  await expect(page.getByText('clique sur « Garder »')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Voir mes recherches' })).toHaveAttribute('href', '/historique');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test('visiteur non connecté : pas de lien, /biens renvoie à la connexion', async ({ page }) => {
  await page.goto('/biens');
  await expect(page).toHaveURL(/\/login\?next=%2Fbiens/);
  await expect(page.getByRole('link', { name: 'Mes biens' })).toHaveCount(0);
});

test('confidentialité : la liste, le lien d’annonce, l’agence et les notes figurent au tableau', async ({ page }) => {
  await page.goto('/confidentialite');
  const tableau = page.getByRole('table', { name: 'Données collectées, finalités et bases légales' });
  await expect(tableau).toContainText('liste de tes adresses gardées (« Mes biens »)');
  await expect(tableau).toContainText('Lien de l\'annonce, agence et notes que tu saisis avec une recherche (facultatifs)');
});

/** Fausse base : rend au plus `plafond` lignes par lecture, comme l'API (1 000 par défaut). */
function fausseBase(lignes: LigneGardee[], plafond: number) {
  const lectures: number[] = [];
  const base = {
    from: (table: string) => {
      const q = {
        select: () => q,
        eq: () => q,
        order: () => q,
        range: async (debut: number, fin: number) => {
          const data = lignes.slice(debut, Math.min(fin + 1, debut + plafond));
          lectures.push(data.length);
          return { data, error: null, count: lignes.length };
        },
        in: async (_c: string, ids: string[]) => ({ data: table === 'dpe_search_query' ? ids.map((id) => ({ id, created_at: '2026-12-01T00:00:00Z' })) : [], error: null }),
      };
      return q;
    },
  };
  return { supabase: base as unknown as SupabaseClient, lectures };
}

test('lecture par pages : tout est lu au-delà de 1 000 lignes, même si la base en rend moins que demandé', async () => {
  const lignes = Array.from({ length: 2500 }, (_, i) => ligne(`q${i % 250}`, i));
  for (const plafond of [1000, 400]) {
    const { supabase, lectures } = fausseBase(lignes, plafond);
    expect(await lireBiensGardes(supabase)).toHaveLength(2500);
    expect(lectures.reduce((a, b) => a + b, 0)).toBe(2500);
    expect(Math.max(...lectures)).toBe(plafond);
  }
});

test('regroupement : identifiant BAN, sinon adresse et code postal ; type inconnu laissé vide', () => {
  const r: RechercheOrigine[] = [{ id: 'q1', created_at: '2026-12-01T00:00:00Z' }];
  const sans = { identifiant_ban: null };
  const biens = grouperBiens([ligne('q1', 1, 'confirme', sans), ligne('q1', 1, 'confirme', sans), ligne('q1', 1, 'confirme', { ...sans, code_postal: '75016' }), ligne('inconnue', 2)], r);
  expect(biens).toHaveLength(2);
  expect(biens.map((b) => b.type)).toEqual([null, null]);
});

// ------------------------------------------------------------------------------- Liste à jour sans rechargement

const lienEntete = (page: Page, nom: string) => page.getByRole('navigation', { name: 'Navigation principale' }).getByRole('link', { name: nom });
const boutonGarder = (page: Page) => page.getByRole('button', { name: /^Gardée?$|^Garder$/ });

/** Retient les enregistrements de statut jusqu'à `liberer()` : la page suivante est demandée avant leur réponse. */
async function retenirEnregistrements(page: Page) {
  let liberer = () => {};
  let porte = new Promise<void>((r) => (liberer = r));
  await page.route('**/api/candidates/*/status', async (route) => {
    await porte;
    await route.continue();
  });
  return {
    liberer: () => {
      liberer();
      porte = new Promise<void>((r) => (liberer = r));
    },
  };
}

/** Une recherche à une adresse, « Mes biens » déjà visitée (vide), puis les résultats ; tout par les liens, sans rechargement. */
async function preparer(page: Page) {
  const sub = `u-biens-${randomUUID()}`;
  await signIn(page, sub);
  const id = await recherche(page, sub, '2026-12-05T10:00:00Z');
  await enregistrer(page, [ligne(id, 1, 'a_verifier')]);
  await page.goto('/historique');
  await page.evaluate(() => ((window as unknown as { sansRechargement: boolean }).sansRechargement = true));
  await lienEntete(page, 'Mes biens').click();
  await expect(page.getByText('Aucune adresse gardée pour l\'instant')).toBeVisible();
  await lienEntete(page, 'Mes recherches').click();
  await page.locator(`a[href="/shortlist/${id}"]`).click();
  await expect(boutonGarder(page)).toHaveText('Garder');
  return id;
}
const sansRechargement = (page: Page) => page.evaluate(() => (window as unknown as { sansRechargement?: boolean }).sansRechargement);

test('« Mes biens » déjà visitée, ouverte pendant l’enregistrement : à jour sans rechargement, après « Garder » puis après l’avoir décoché', async ({ page }) => {
  const retenue = await retenirEnregistrements(page);
  const id = await preparer(page);

  await boutonGarder(page).click();
  await lienEntete(page, 'Mes biens').click();
  await expect(page.getByRole('heading', { name: 'Mes biens' })).toBeVisible();
  retenue.liberer();
  await expect(page.getByTestId('bien')).toHaveCount(1);

  await page.locator(`main a[href="/shortlist/${id}"]`).click();
  await expect(boutonGarder(page)).toHaveText('Gardée');
  await boutonGarder(page).click();
  await lienEntete(page, 'Mes biens').click();
  await expect(page.getByRole('heading', { name: 'Mes biens' })).toBeVisible();
  retenue.liberer();
  await expect(page.getByTestId('bien')).toHaveCount(0);
  await expect(page.getByText('Aucune adresse gardée pour l\'instant')).toBeVisible();
  expect(await sansRechargement(page)).toBe(true);
});

test('bouton « Retour » : les résultats et « Mes biens » reviennent avec l’état enregistré', async ({ page }) => {
  await preparer(page);
  const enregistre = () => page.waitForResponse((r) => r.url().includes('/status') && r.ok());

  let reponse = enregistre();
  await boutonGarder(page).click();
  await reponse;
  await lienEntete(page, 'Mes biens').click();
  await expect(page.getByTestId('bien')).toHaveCount(1);
  await page.goBack();
  await expect(boutonGarder(page)).toHaveText('Gardée');

  reponse = enregistre();
  await boutonGarder(page).click();
  await reponse;
  await page.goForward();
  await expect(page.getByRole('heading', { name: 'Mes biens' })).toBeVisible();
  await expect(page.getByTestId('bien')).toHaveCount(0);
  await page.goBack();
  await expect(boutonGarder(page)).toHaveText('Garder');
  expect(await sansRechargement(page)).toBe(true);
});

test('« Mes recherches » ouverte pendant l’enregistrement : le compteur est à jour, après « Garder » puis après l’avoir décoché', async ({ page }) => {
  const retenue = await retenirEnregistrements(page);
  const id = await preparer(page);

  for (const [avant, apres] of [['Garder', '1 adresse · 1 gardée'], ['Gardée', '1 adresse · 1 à vérifier']]) {
    await expect(boutonGarder(page)).toHaveText(avant);
    await boutonGarder(page).click();
    await lienEntete(page, 'Mes recherches').click();
    await expect(page.getByRole('heading', { name: 'Mes recherches' })).toBeVisible();
    await page.waitForTimeout(500); // l'historique aurait le temps d'être lu avec l'ancien état
    retenue.liberer();
    await expect(page.locator('main li')).toContainText(apres);
    await page.locator(`a[href="/shortlist/${id}"]`).click();
  }
  expect(await sansRechargement(page)).toBe(true);
});

// ------------------------------------------------------------------------------- Recherches d'un même jour

test.describe('navigateur hors fuseau de Paris', () => {
  test.use({ timezoneId: 'America/Los_Angeles', viewport: { width: 360, height: 780 } });

  test('« Mes biens » et « Mes recherches » : heure de Paris, surface, critère distinctif, noms de liens distincts à 360 px', async ({ page }) => {
    const sub = `u-biens-${randomUUID()}`;
    await signIn(page, sub);
    const criteres = { code_postal: '75015', codes_postaux: ['75015'], surface_min: 54.4, surface_max: 73.6 };
    const jumelle1 = await recherche(page, sub, '2026-12-31T23:30:00Z', { ...criteres, etage_min: 1 });
    const jumelle2 = await recherche(page, sub, '2026-12-31T23:30:20Z', { ...criteres, etage_min: 4 });
    const veille = await recherche(page, sub, '2026-12-31T22:45:00Z', { ...criteres, surface_min: null, surface_max: null });
    await enregistrer(page, [ligne(jumelle1, 1), ligne(jumelle2, 1), ligne(veille, 1)]);

    const attendus = ['1er janvier 2027 à 00:30 · 64 m² · Étage 4', '1er janvier 2027 à 00:30 · 64 m² · Étage 1', '31 décembre 2026 à 23:45'];
    await page.goto('/biens');
    const liens = page.getByTestId('bien').getByRole('link');
    await expect(liens).toHaveCount(3);
    for (const [i, attendu] of attendus.entries()) {
      await expect(page.getByRole('link', { name: `Recherche du ${attendu}, 1 Rue Fictive, 75015`, exact: true })).toHaveCount(1);
      await expect(liens.nth(i)).toContainText(attendu);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);

    await page.goto('/historique');
    const dates = page.getByTestId('historique-date');
    await expect(dates).toHaveCount(3);
    // Le faux backend ne trie pas : l'ordre est celui de la base (testé à part), ici seuls les libellés comptent.
    expect((await dates.allTextContents()).sort()).toEqual([...attendus].sort());
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);

    // En-tête : titre et bouton tiennent chacun sur une ligne ; sur ordinateur ils restent côte à côte.
    const titre = page.getByRole('heading', { name: 'Mes recherches' });
    const bouton = page.getByRole('link', { name: 'Nouvelle recherche' });
    const lignes = (l: typeof titre) =>
      l.evaluate((e) => {
        const r = document.createRange();
        r.selectNodeContents(e);
        return new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size;
      });
    expect(await lignes(titre)).toBe(1);
    expect(await lignes(bouton)).toBe(1);
    await page.setViewportSize({ width: 1280, height: 800 });
    const [t, b] = [(await titre.boundingBox())!, (await bouton.boundingBox())!];
    expect(b.x).toBeGreaterThan(t.x + t.width);
    expect(b.y).toBeLessThan(t.y + t.height);
  });
});
