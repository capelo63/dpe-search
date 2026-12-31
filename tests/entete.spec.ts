import { test, expect, type Page } from '@playwright/test';

// En-tête : une rangée et un bouton « Menu » sous 640 px ; barre habituelle au-delà.
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
const EMAIL = 'test@example.com';

async function signIn(page: Page) {
  const exp = Math.floor(Date.now() / 1000) + 86400;
  const jwt = [b64({ alg: 'HS256', typ: 'JWT' }), b64({ sub: 'u-entete', aud: 'authenticated', role: 'authenticated', exp }), 'sig'].join('.');
  const session = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 86400, expires_at: exp, user: { id: 'u1', aud: 'authenticated', email: EMAIL } };
  await page.context().addCookies([{ name: 'sb-127-auth-token', value: 'base64-' + b64(session), url: 'http://localhost:3921' }]);
}

const entete = (page: Page) => page.locator('header');
const bouton = (page: Page) => entete(page).getByRole('button', { name: 'Menu' });
const nav = (page: Page) => page.getByRole('navigation', { name: 'Navigation principale' });
/** Le bouton ne répond qu'une fois la page hydratée. */
async function aller(page: Page, chemin: string) {
  await page.goto(chemin);
  await page.waitForFunction(() => Object.keys(document.querySelector('header button[aria-controls]') ?? {}).some((k) => k.startsWith('__reactProps')));
}
async function uneRangee(page: Page) {
  const logo = (await entete(page).getByRole('link').first().boundingBox())!;
  const menu = (await bouton(page).boundingBox())!;
  expect(Math.abs(logo.y + logo.height / 2 - (menu.y + menu.height / 2))).toBeLessThan(4);
  expect((await entete(page).boundingBox())!.height).toBeLessThan(90);
  expect(menu.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
}

test.describe('à 360 px', () => {
  test.use({ viewport: { width: 360, height: 780 } });

  test('connecté : une seule rangée ; le menu contient tout, et rien n’est exposé tant qu’il est fermé', async ({ page }) => {
    await signIn(page);
    await aller(page, '/historique');
    await uneRangee(page);
    await expect(bouton(page)).toHaveAttribute('aria-expanded', 'false');
    await expect(nav(page)).toHaveCount(0);
    await expect(entete(page).getByRole('link')).toHaveCount(1); // le logo seul

    await bouton(page).click();
    await expect(bouton(page)).toHaveAttribute('aria-expanded', 'true');
    await expect(nav(page).getByRole('link')).toHaveText(['Mes recherches', 'Mes biens', 'Comment ça marche']);
    await expect(nav(page).getByText(EMAIL)).toBeVisible();
    await expect(nav(page).getByRole('button', { name: 'Se déconnecter' })).toBeVisible();
    for (const el of await nav(page).locator('a, button').all()) expect((await el.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    await bouton(page).click();
    await expect(nav(page)).toHaveCount(0);
  });

  test('clavier : Entrée ouvre, Tab parcourt les liens, Échap ferme et rend le focus au bouton ; sortir du menu le ferme', async ({ page }) => {
    await signIn(page);
    await aller(page, '/historique');
    await bouton(page).focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await expect(nav(page).getByRole('link', { name: 'Mes recherches' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(nav(page)).toHaveCount(0);
    await expect(bouton(page)).toBeFocused();

    await page.keyboard.press(' ');
    for (let i = 0; i < 4; i++) await page.keyboard.press('Tab'); // 3 liens puis « Se déconnecter »
    await expect(nav(page).getByRole('button', { name: 'Se déconnecter' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(nav(page)).toHaveCount(0);
  });

  test('se ferme en touchant à côté et après un clic sur un lien, qui mène bien à sa page', async ({ page }) => {
    await signIn(page);
    await aller(page, '/historique');
    await bouton(page).click();
    await page.mouse.click(10, 700);
    await expect(nav(page)).toHaveCount(0);

    for (const [nom, adresse] of [['Mes biens', /\/biens$/], ['Mes recherches', /\/historique$/], ['Mes recherches', /\/historique$/], ['Comment ça marche', /\/#comment-ca-marche$/]] as const) {
      await bouton(page).click();
      await nav(page).getByRole('link', { name: nom }).click();
      await expect(page).toHaveURL(adresse);
      await expect(nav(page)).toHaveCount(0); // y compris quand le lien mène à la page déjà affichée
    }
  });

  test('« Se déconnecter » depuis le menu envoie bien le formulaire', async ({ page }) => {
    await signIn(page);
    await aller(page, '/historique');
    await bouton(page).click();
    const envoi = page.waitForRequest((r) => r.url().endsWith('/logout') && r.method() === 'POST');
    await nav(page).getByRole('button', { name: 'Se déconnecter' }).click();
    await envoi;
  });
});

for (const width of [360, 320]) {
  test(`visiteur à ${width} px : « Connexion » à côté de « Menu », une seule rangée, sans défilement`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 });
    await aller(page, '/mentions-legales');
    await uneRangee(page);
    const connexion = entete(page).getByRole('link', { name: 'Connexion' });
    await expect(connexion).toBeVisible();
    const [c, m] = [(await connexion.boundingBox())!, (await bouton(page).boundingBox())!];
    expect(Math.abs(c.y + c.height / 2 - (m.y + m.height / 2))).toBeLessThan(4);
    expect(c.x + c.width).toBeLessThanOrEqual(m.x); // à sa gauche, sans chevauchement
    expect(m.x + m.width).toBeLessThanOrEqual(width);
    expect(c.height).toBeGreaterThanOrEqual(44);

    await bouton(page).click();
    await expect(nav(page).getByRole('link')).toHaveText(['Comment ça marche']); // « Connexion » n'est pas en double
    await expect(nav(page).getByRole('button')).toHaveCount(0);
    await connexion.click(); // toucher à côté ferme le menu, et le lien fonctionne
    await expect(page).toHaveURL(/\/login/);
    await expect(nav(page)).toHaveCount(0);
    await expect(connexion).toHaveCount(0); // pas sur la page de connexion
    await uneRangee(page);
  });
}

test('connecté à 320 px : une seule rangée, menu sans défilement', async ({ page }) => {
  await signIn(page);
  await page.setViewportSize({ width: 320, height: 700 });
  await aller(page, '/historique');
  await uneRangee(page);
  await bouton(page).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('ordinateur : pas de bouton « Menu », la barre habituelle avec l’adresse', async ({ page }) => {
  await signIn(page);
  for (const width of [640, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/historique');
    await expect(bouton(page)).toHaveCount(0);
    await expect(nav(page).getByRole('link')).toHaveText(['Mes recherches', 'Mes biens', 'Comment ça marche']);
    await expect(nav(page).getByText(EMAIL)).toBeVisible();
    await expect(nav(page).getByRole('button', { name: 'Se déconnecter' })).toBeVisible();
  }
});
