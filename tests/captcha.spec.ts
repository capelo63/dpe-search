import { test, expect, type Page } from '@playwright/test';

// Vérification anti-robots activée (NEXT_PUBLIC_TURNSTILE_SITE_KEY, serveur dédié, connexion par code activée). Le script officiel
// de Cloudflare est REMPLACÉ par un script simulé (page.route) : aucun accès réseau à Cloudflare. Supabase est simulé (page.route).
// Mode du widget simulé (window.__ts.mode) : 'ok' = jeton immédiat à chaque rendu/réinitialisation ; 'manual' = jeton sur demande
// (__ts.emit()) ; 'error' = erreur du widget.

const SCRIPT = /challenges\.cloudflare\.com\/turnstile\/v0\/api\.js/;
const SCRIPT_SIMULE = `
(function () {
  var ts = (window.__ts = { mode: window.__tsMode || 'ok', n: 0, resets: 0, removes: 0, renders: [], opts: null, last: null });
  function deliver(o) {
    if (ts.mode === 'ok') { var t = 'tok-' + (++ts.n); ts.last = t; setTimeout(function () { o.callback(t); }, 0); }
    else if (ts.mode === 'error') setTimeout(function () { o['error-callback'](); }, 0);
  }
  ts.emit = function () { var t = 'tok-' + (++ts.n); ts.last = t; ts.opts.callback(t); };
  ts.expire = function () { ts.opts['expired-callback'](); };
  ts.fail = function () { ts.opts['error-callback'](); };
  window.turnstile = {
    render: function (el, o) { ts.opts = o; ts.renders.push({ sitekey: o.sitekey, appearance: o.appearance, language: o.language, theme: o.theme }); el.setAttribute('data-rendered', '1'); deliver(o); return 'w1'; },
    reset: function () { ts.resets++; deliver(ts.opts); },
    remove: function () { ts.removes++; }
  };
})();`;

async function prepare(page: Page, opts: { mode?: 'ok' | 'manual' | 'error'; otpStatus?: number; otpBody?: unknown } = {}) {
  const compte = { script: 0 };
  const otp: Array<Record<string, unknown>> = [];
  await page.addInitScript((m) => ((window as unknown as { __tsMode: string }).__tsMode = m), opts.mode ?? 'ok');
  await page.route(SCRIPT, (route) => {
    compte.script++;
    return route.fulfill({ status: 200, contentType: 'application/javascript', body: SCRIPT_SIMULE });
  });
  const reponses: Array<{ status: number; body: unknown }> = [];
  await page.route('**/auth/v1/otp**', (route) => {
    otp.push(route.request().postDataJSON());
    const r = reponses.shift() ?? { status: opts.otpStatus ?? 200, body: opts.otpBody ?? {} };
    return route.fulfill({ status: r.status, contentType: 'application/json', body: JSON.stringify(r.body) });
  });
  return { compte, otp, reponses };
}
const jeton = (b: Record<string, unknown> | undefined) => (b?.gotrue_meta_security as { captcha_token?: string } | undefined)?.captcha_token;
const ts = (page: Page) => page.evaluate(() => JSON.parse(JSON.stringify((window as unknown as { __ts: object }).__ts)) as { resets: number; removes: number; n: number; renders: Array<Record<string, string>>; last: string | null });
const envoyer = async (page: Page, email = 'visiteur@example.com') => {
  await page.locator('#email').fill(email);
  await page.getByRole('button', { name: 'Recevoir mon lien' }).click();
};

test('widget rendu dès l’ouverture (clé de site, interaction-only, français, thème clair) ; le jeton est transmis à signInWithOtp', async ({ page }) => {
  const { compte, otp } = await prepare(page);
  await page.goto('/login');
  await expect(page.getByTestId('captcha-widget')).toHaveAttribute('data-rendered', '1');
  const etat = await ts(page);
  expect(etat.renders).toEqual([{ sitekey: 'test-site-key-not-real', appearance: 'interaction-only', language: 'fr', theme: 'light' }]);
  await expect(page.getByRole('button', { name: 'Recevoir mon lien' })).toBeEnabled();
  await envoyer(page);
  await expect(page.getByTestId('login-sent')).toBeVisible();
  expect(otp).toHaveLength(1);
  expect(jeton(otp[0])).toBe('tok-1');
  expect(compte.script).toBe(1); // script officiel chargé une seule fois
});

test('bouton désactivé « Vérification en cours… » tant que le jeton n’est pas prêt, actif ensuite', async ({ page }) => {
  await prepare(page, { mode: 'manual' });
  await page.goto('/login');
  const bouton = page.getByRole('button', { name: 'Vérification en cours…' });
  await expect(bouton).toBeDisabled();
  await expect(page.getByTestId('captcha-widget')).toHaveAttribute('data-rendered', '1');
  await expect(bouton).toBeDisabled(); // widget rendu, mais pas encore de jeton
  await page.evaluate(() => (window as unknown as { __ts: { emit: () => void } }).__ts.emit());
  await expect(page.getByRole('button', { name: 'Recevoir mon lien' })).toBeEnabled();
});

test('réinitialisation après chaque envoi, y compris « Recevoir un nouveau lien » : un nouveau jeton à chaque fois', async ({ page }) => {
  const { otp } = await prepare(page);
  await page.goto('/login');
  await expect(page.getByTestId('captcha-widget')).toHaveAttribute('data-rendered', '1');
  await envoyer(page);
  await expect(page.getByTestId('login-sent')).toBeVisible();
  await page.getByRole('button', { name: 'Recevoir un nouveau lien' }).click();
  await expect(page.getByRole('button', { name: 'Recevoir mon lien' })).toBeEnabled();
  await page.getByRole('button', { name: 'Recevoir mon lien' }).click();
  await expect.poll(() => otp.length).toBe(2);
  expect(jeton(otp[0])).toBe('tok-1');
  expect(jeton(otp[1])).toBe('tok-2');
  expect((await ts(page)).resets).toBe(2);
});

test('échec du widget : message clair et « Réessayer » ; le bouton « Réessayer » relance une vérification', async ({ page }) => {
  await prepare(page, { mode: 'error' });
  await page.goto('/login');
  await expect(page.getByTestId('captcha-failed')).toContainText("La vérification n'a pas pu se faire. Désactive ton bloqueur de contenu ou réessaie.");
  await page.evaluate(() => ((window as unknown as { __ts: { mode: string } }).__ts.mode = 'ok'));
  await page.getByRole('button', { name: 'Réessayer' }).click();
  await expect(page.getByTestId('captcha-failed')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Recevoir mon lien' })).toBeEnabled();
});

test('script bloqué (bloqueur de contenu) : message, pas d’impasse (envoi sans jeton possible), « Réessayer » recharge le script', async ({ page }) => {
  const { otp } = await prepare(page);
  await page.unroute(SCRIPT);
  await page.route(SCRIPT, (route) => route.abort('blockedbyclient'));
  await page.goto('/login');
  await expect(page.getByTestId('captcha-failed')).toBeVisible();
  // Avant l'activation côté Supabase, la connexion reste possible sans jeton.
  await envoyer(page);
  await expect(page.getByTestId('login-sent')).toBeVisible();
  expect(jeton(otp[0])).toBeUndefined();
});

test('« Réessayer » après un script bloqué : le script est rechargé sans recharger la page', async ({ page }) => {
  await prepare(page);
  await page.unroute(SCRIPT);
  let bloque = true;
  await page.route(SCRIPT, (route) => (bloque ? route.abort('blockedbyclient') : route.fulfill({ status: 200, contentType: 'application/javascript', body: SCRIPT_SIMULE })));
  await page.goto('/login');
  await expect(page.getByTestId('captcha-failed')).toBeVisible();
  bloque = false;
  await page.getByRole('button', { name: 'Réessayer' }).click();
  await expect(page.getByTestId('captcha-widget')).toHaveAttribute('data-rendered', '1');
  await expect(page.getByTestId('captcha-failed')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Recevoir mon lien' })).toBeEnabled();
});

test('jeton expiré : renouvellement silencieux, le jeton expiré n’est jamais envoyé', async ({ page }) => {
  const { otp } = await prepare(page);
  await page.goto('/login');
  await expect(page.getByRole('button', { name: 'Recevoir mon lien' })).toBeEnabled();
  await page.evaluate(() => (window as unknown as { __ts: { expire: () => void } }).__ts.expire());
  await expect.poll(async () => (await ts(page)).resets).toBe(1);
  await expect(page.getByTestId('captcha-failed')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Recevoir mon lien' })).toBeEnabled();
  await envoyer(page);
  await expect(page.getByTestId('login-sent')).toBeVisible();
  expect(jeton(otp[0])).toBe('tok-2');
});

test('captcha refusé par Supabase : message, widget réinitialisé, nouvel essai avec un jeton neuf', async ({ page }) => {
  const { otp, reponses } = await prepare(page);
  reponses.push({ status: 400, body: { code: 'captcha_failed', error_code: 'captcha_failed', msg: 'captcha verification process failed' } });
  await page.goto('/login');
  await expect(page.getByTestId('captcha-widget')).toHaveAttribute('data-rendered', '1');
  await envoyer(page);
  await expect(page.getByText("La vérification n'a pas pu se faire. Désactive ton bloqueur de contenu ou réessaie.")).toBeVisible();
  await expect.poll(async () => (await ts(page)).resets).toBe(2); // une fois après l'envoi, une fois pour le refus
  await expect(page.getByRole('button', { name: 'Recevoir mon lien' })).toBeEnabled();
  await page.getByRole('button', { name: 'Recevoir mon lien' }).click();
  await expect(page.getByTestId('login-sent')).toBeVisible();
  expect(otp).toHaveLength(2);
  expect(jeton(otp[0])).toBe('tok-1');
  expect(jeton(otp[1])).not.toBe('tok-1');
  expect(jeton(otp[1])).toBeTruthy();
});

test('autre erreur de Supabase (limite d’envoi) : message habituel, pas le message de vérification', async ({ page }) => {
  await prepare(page, { otpStatus: 429, otpBody: { code: 'over_email_send_rate_limit', msg: 'rate limit' } });
  await page.goto('/login');
  await expect(page.getByTestId('captcha-widget')).toHaveAttribute('data-rendered', '1');
  await envoyer(page);
  await expect(page.getByText('Patiente une minute avant de redemander un lien.')).toBeVisible();
});

test('politique de confidentialité : paragraphe sur Cloudflare Turnstile (finalité, données, base légale), sans promesse sur les cookies', async ({ page }) => {
  await page.goto('/confidentialite');
  const texte = await page.getByTestId('legal-page').innerText();
  expect(texte).toContain('Vérification anti-robots à la connexion');
  expect(texte).toContain('Cloudflare Turnstile');
  expect(texte).toContain('adresse IP et des signaux techniques de ton navigateur');
  expect(texte).toContain('intérêt légitime à protéger le service contre les abus');
  expect(texte).toContain('prestataire tiers');
  expect(texte).not.toMatch(/\[|\]|à confirmer/);
});
