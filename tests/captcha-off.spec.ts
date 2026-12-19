import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

// Sans NEXT_PUBLIC_TURNSTILE_SITE_KEY (serveur de ce projet) : aucun widget, aucun script tiers, connexion inchangée.
// Avec la variable : tests/captcha.spec.ts (serveur dédié, script Cloudflare simulé). Aucun accès réseau à Cloudflare.

test('sans clé de site : aucun widget, aucune requête vers Cloudflare, la connexion marche comme avant (aucun jeton envoyé)', async ({ page }) => {
  const requetes: string[] = [];
  page.on('request', (r) => requetes.push(r.url()));
  let corps: Record<string, unknown> | null = null;
  await page.route('**/auth/v1/otp**', (route) => {
    corps = route.request().postDataJSON();
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
  await page.goto('/login');
  await expect(page.getByTestId('captcha-widget')).toHaveCount(0);
  await expect(page.getByTestId('captcha-failed')).toHaveCount(0);
  const bouton = page.getByRole('button', { name: 'Recevoir mon lien' });
  await expect(bouton).toBeEnabled();
  await page.locator('#email').fill('visiteur@example.com');
  await bouton.click();
  await expect(page.getByTestId('login-sent')).toBeVisible();
  expect(JSON.stringify(corps)).not.toMatch(/captcha/i);
  expect(requetes.filter((u) => u.includes('cloudflare'))).toEqual([]);
});

test('sans clé de site : la politique de confidentialité ne mentionne pas de vérification anti-robots', async ({ page }) => {
  await page.goto('/confidentialite');
  const texte = await page.getByTestId('legal-page').innerText();
  expect(texte).not.toContain('Cloudflare');
  expect(texte).not.toContain('anti-robots');
});

test('aucune chaîne ressemblant à une clé secrète Cloudflare dans le dépôt', () => {
  const fichiers = execFileSync('git', ['ls-files'], { encoding: 'utf8', cwd: process.cwd() })
    .split('\n')
    .filter((f) => f && !/\.(png|jpe?g|webp|ico|woff2?|traineddata|gz|pdf)$/i.test(f));
  const motifs: [string, RegExp][] = [
    ['clé Turnstile (site ou secrète)', /\b0x4[A-Za-z0-9_-]{15,}/],
    ['clé de test Cloudflare', /\b[123]x0{10,}/],
    ['affectation d’une clé secrète Turnstile', /turnstile[_-]?secret[A-Za-z_]*\s*[=:]\s*['"]?[A-Za-z0-9_-]{8,}/i],
  ];
  const trouves: string[] = [];
  for (const f of fichiers) {
    let contenu: string;
    try {
      contenu = readFileSync(f, 'utf8');
    } catch {
      continue;
    }
    for (const [nom, re] of motifs) if (re.test(contenu)) trouves.push(`${f} : ${nom}`);
  }
  expect(trouves).toEqual([]);
});
