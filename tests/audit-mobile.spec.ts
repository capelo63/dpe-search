import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

// Audit mobile automatisé (360 et 390 px de large) sur les écrans clés : aucun débordement horizontal,
// aucun élément coupé hors écran, aucun texte tronqué dans un bouton/une pastille, cibles tactiles ≥ 44 px
// (hors liens en ligne dans un texte, exemptés). Même faux backend que resultats.spec.ts (session simulée).
// AUDIT_SHOTS_DIR=<dossier> : enregistre aussi une capture par écran et par largeur.

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
async function signIn(page: Page) {
  const exp = Math.floor(Date.now() / 1000) + 86400;
  const jwt = [b64({ alg: 'HS256', typ: 'JWT' }), b64({ sub: 'u-audit', aud: 'authenticated', role: 'authenticated', exp }), 'sig'].join('.');
  const session = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 86400, expires_at: exp, user: { id: 'u1', aud: 'authenticated', email: 'test@example.com' } };
  await page.context().addCookies([{ name: 'sb-127-auth-token', value: 'base64-' + b64(session), url: 'http://localhost:3921' }]);
}

const DRAFT_KEY = 'ouestcebien:recherche-draft';
const REL = { consoKwh: 'repli', gesKg: 'ancre', surface: 'ancre', etage: 'absent', anneeConstruction: 'absent', dateDpe: 'absent', arrondissement: 'ancre', codePostal: 'ancre' };
const RECAP_DRAFT = { raw: '', parsed: { conso: 177, ges: 29, surface: 54.98, codePostal: '13004', confidence: 0.75 }, capture: { reliability: REL } };
const ANSWERS = {
  conso: '177', ges: '29', etage: '', codesPostaux: ['13004'], chercherToutMarseille: false, surfaceApprox: '', surfaceTolerancePct: '15',
  nbNiveauMax: '', nbLotsMin: '', nbLotsMax: '', anneeConstruction: '', dateDpe: '', listingUrl: '', listingAgence: '', notes: '',
};
const RESUME_DRAFT = { raw: '', parsed: { conso: 177, ges: 29, codePostal: '13004', confidence: 1 }, resume: { answers: ANSWERS } };

async function seed(page: Page, draft: object) {
  await page.goto('/mentions-legales');
  await page.evaluate(([k, d]) => window.sessionStorage.setItem(k as string, JSON.stringify(d)), [DRAFT_KEY, draft]);
}

type Screen = { name: string; auth?: boolean; open: (page: Page) => Promise<void> };
const SCREENS: Screen[] = [
  { name: 'accueil', open: async (p) => { await p.goto('/'); } },
  { name: 'zone-de-collage', open: async (p) => { await p.goto('/'); await p.getByTestId('capture-dropzone').scrollIntoViewIfNeeded(); } },
  { name: 'recap-ocr', open: async (p) => { await seed(p, RECAP_DRAFT); await p.goto('/recherche'); await p.getByTestId('capture-recap').waitFor(); } },
  { name: 'type-de-bien', open: async (p) => { await p.goto('/recherche'); await p.getByTestId('type-maison').waitFor(); } },
  { name: 'questions', open: async (p) => { await p.goto('/recherche?step=conso'); await p.getByRole('heading', { level: 1 }).waitFor(); } },
  { name: 'lieu-suggestions', open: async (p) => { await p.goto('/recherche?step=lieu'); await p.locator('input[role="combobox"]').fill('saint'); await p.locator('[role="option"]').first().waitFor(); } },
  { name: 'contact', open: async (p) => { await p.goto('/contact'); await p.getByTestId('contact-form').waitFor(); } },
  { name: 'detail-recherche', open: async (p) => { await p.goto('/recherche?step=details'); await p.getByRole('heading', { level: 1 }).waitFor(); await p.locator('summary').first().click().catch(() => {}); } },
  { name: 'edition', auth: true, open: async (p) => { await p.goto('/recherche?queryId=q-boisson&step=edition'); await p.getByTestId('edit-search').waitFor(); } },
  { name: 'reprise', auth: true, open: async (p) => { await p.route('**/api/queries', async (r) => { if (r.request().method() !== 'POST') return r.fallback(); await new Promise((x) => setTimeout(x, 20_000)); await r.fallback(); }); await seed(p, RESUME_DRAFT); await p.goto('/recherche?connecte=1'); await p.getByTestId('reprise-screen').waitFor(); } },
  { name: 'resultats-liste', auth: true, open: async (p) => { await p.goto('/shortlist/q-ancien-prix'); await p.locator('[data-testid="result-card"]').first().waitFor(); } },
  { name: 'resultats-carte', auth: true, open: async (p) => { await p.goto('/shortlist/q-ancien-prix'); await p.getByRole('button', { name: 'Voir la carte' }).click(); await p.locator('.maplibregl-canvas').waitFor(); await p.getByTestId('map-legend').waitFor(); } },
  { name: 'menu-entete', auth: true, open: async (p) => { await p.goto('/historique'); const m = p.getByRole('button', { name: 'Menu' }); await expect(async () => { await m.click(); await expect(m).toHaveAttribute('aria-expanded', 'true', { timeout: 1000 }); }).toPass(); } },
  { name: 'connexion', open: async (p) => { await p.goto('/login'); await p.locator('#email').waitFor(); } },
  { name: 'confirmation', open: async (p) => { await p.goto('/auth/confirm?token_hash=valide-abcdefghijklmnop&type=email&next=%2F'); await p.getByTestId('confirm-page').waitFor(); } },
];

const WIDTHS = [360, 390];

/** Fonction exécutée dans la page : renvoie la liste des problèmes. */
function audit() {
  const vw = window.innerWidth;
  const issues: string[] = [];
  const desc = (el: Element) => {
    const t = (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    return `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${(el as HTMLElement).dataset?.testid ? `[${(el as HTMLElement).dataset.testid}]` : ''} « ${t} »`;
  };
  const visible = (el: Element) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    if (r.width <= 1 || r.height <= 1) return false;
    return cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) !== 0;
  };

  if (document.documentElement.scrollWidth > vw + 1) issues.push(`débordement horizontal du document : ${document.documentElement.scrollWidth} > ${vw}`);

  // Éléments hors de l'écran (hors canevas de la carte).
  for (const el of Array.from(document.body.querySelectorAll('*'))) {
    if (el.closest('.maplibregl-canvas-container, svg, script, style, noscript, nextjs-portal, [hidden], [data-honeypot]')) continue; // [data-honeypot] : champ piège du formulaire de contact, hors écran exprès
    if (!visible(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.right > vw + 1 || r.left < -1) issues.push(`hors écran (${Math.round(r.left)}→${Math.round(r.right)} / ${vw}) : ${desc(el)}`);
  }

  // Texte tronqué / coupé.
  for (const el of Array.from(document.querySelectorAll('a, button, label, span, p, h1, h2, h3, li, summary, div'))) {
    if (el.closest('.maplibregl-map, nextjs-portal, [hidden]')) continue;
    if (!visible(el)) continue;
    const cs = getComputedStyle(el);
    const clipped = cs.overflowX !== 'visible' && el.scrollWidth > el.clientWidth + 1;
    const ellipsis = cs.textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth + 1;
    if ((clipped || ellipsis) && (el.textContent || '').trim()) issues.push(`texte tronqué : ${desc(el)}`);
  }

  // Cibles tactiles ≥ 44 px (liens en ligne dans un texte exemptés ; champ fichier masqué ignoré).
  const sel = 'a[href], button, input:not([type=hidden]):not([type=file]), select, textarea, summary, [role=button], [role=tab]';
  for (const el of Array.from(document.querySelectorAll(sel))) {
    if (el.closest('nextjs-portal, [hidden], [data-honeypot]')) continue;
    if (!visible(el)) continue;
    const cs = getComputedStyle(el);
    if (el.tagName === 'A' && cs.display === 'inline') continue;
    if ((el as HTMLInputElement).type === 'checkbox' || (el as HTMLInputElement).type === 'radio') {
      // La zone cliquable est le <label> englobant, mesurée à part.
      const label = el.closest('label');
      if (label && label.getBoundingClientRect().height >= 44) continue;
    }
    const r = el.getBoundingClientRect();
    if (r.height < 43.5 || r.width < 43.5) issues.push(`cible tactile ${Math.round(r.width)}×${Math.round(r.height)} px : ${desc(el)}`);
  }
  return Array.from(new Set(issues));
}

for (const width of WIDTHS) {
  test.describe(`${width} px`, () => {
    test.use({ viewport: { width, height: 800 }, isMobile: true, hasTouch: true });

    for (const screen of SCREENS) {
      test(`${screen.name}`, async ({ page }) => {
        test.setTimeout(90_000);
        if (screen.auth) await signIn(page);
        // Préchauffe la compilation à la demande (next dev).
        await page.goto('/recherche');
        await page.goto('/');
        await screen.open(page);
        await page.waitForTimeout(600);
        // L'audit passe AVANT la capture : une capture pleine page peut réinitialiser l'émulation tactile.
        const issues = await page.evaluate(audit);
        const dir = process.env.AUDIT_SHOTS_DIR;
        if (dir) {
          mkdirSync(join(dir, String(width)), { recursive: true });
          // Capture pleine hauteur sans perdre l'émulation mobile (viewport agrandi, scale conservée).
          const h = await page.evaluate(() => document.documentElement.scrollHeight);
          await page.setViewportSize({ width, height: Math.min(h, 7000) });
          await page.waitForTimeout(300);
          expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
          await page.screenshot({ path: join(dir, String(width), `${screen.name}.png`), style: 'nextjs-portal { display: none !important }' });
        }
        expect(issues, `${screen.name} @${width}px :\n${issues.join('\n')}`).toEqual([]);
      });
    }
  });
}
