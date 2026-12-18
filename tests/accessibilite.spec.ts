import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

// Contrôle axe (WCAG 2.0/2.1 A et AA) sur les pages publiques. Les violations « serious » et « critical »
// font échouer le test ; les « moderate » / « minor » sont listées en avertissement (annotation + sortie)
// sans faire échouer la suite.

const PAGES = [
  ['accueil', '/'],
  ['connexion', '/login'],
  ['comment ça marche', '/comment-ca-marche'],
  ['mentions légales', '/mentions-legales'],
  ['politique de confidentialité', '/confidentialite'],
  ['CGU', '/cgu'],
  ['contact', '/contact'],
  ['confirmation de connexion', '/auth/confirm?token_hash=valide-abcdefghijklmnop&type=email&next=%2F'],
] as const;

for (const [name, path] of PAGES) {
  test(`axe : ${name}`, async ({ page }, testInfo) => {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      // Indicateur de développement de Next (absent en production).
      .exclude('nextjs-portal')
      .analyze();

    const fmt = (v: (typeof violations)[number]) =>
      `${v.impact} · ${v.id} : ${v.help} (${v.nodes.length}) → ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`;
    const blocking = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    const warnings = violations.filter((v) => v.impact !== 'serious' && v.impact !== 'critical');
    // Règles que axe n'a pas pu trancher automatiquement (ex. contraste sur fond dégradé) : à vérifier à la main.
    const incomplete = (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).exclude('nextjs-portal').analyze()).incomplete;
    for (const i of incomplete) testInfo.annotations.push({ type: 'à vérifier à la main', description: `${i.id} (${i.nodes.length}) → ${i.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}` });
    if (incomplete.length) console.log(`AXE-A-VERIFIER ${path}\n` + incomplete.map((i) => `${i.id} (${i.nodes.length}) → ${i.nodes.slice(0, 4).map((n) => n.target.join(' ')).join(' | ')}`).join('\n'));
    for (const w of warnings) testInfo.annotations.push({ type: 'avertissement axe', description: fmt(w) });
    if (warnings.length) console.log(`AXE-AVERTISSEMENTS ${path}\n` + warnings.map(fmt).join('\n'));
    expect(blocking.map(fmt), `${name} (${path})`).toEqual([]);
  });
}

// Focus clavier visible : chaque élément atteint à la tabulation montre un contour ou un anneau.
for (const [name, path] of [['accueil', '/'], ['connexion', '/login'], ['comment ça marche', '/comment-ca-marche']] as const) {
  test(`focus clavier visible : ${name}`, async ({ page }) => {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    const missing: string[] = [];
    let seen = 0;
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab');
      const r = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el || el === document.body || el.closest('nextjs-portal')) return null;
        const cs = getComputedStyle(el);
        const outline = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0;
        const ring = cs.boxShadow !== 'none';
        const border = cs.borderStyle !== 'none';
        return { ok: outline || ring || el.matches('input, select, textarea') && border, label: `${el.tagName.toLowerCase()} « ${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 30)} »` };
      });
      if (r) seen++;
      if (r && !r.ok) missing.push(r.label);
    }
    expect(seen, 'la tabulation atteint des éléments').toBeGreaterThanOrEqual(3);
    expect(Array.from(new Set(missing))).toEqual([]);
  });
}
