import { test, expect, type Page } from '@playwright/test';

// Page /contact contre le faux backend (serveur « résultats », port 3921) : faux Brevo et faux compteur d'envois
// (tests/fixtures/mock-backend.cjs, POST/GET /__contact). Les tests changent l'état partagé du faux backend
// (statut Brevo, compteur) : ils tournent dans l'ordre, dans ce seul fichier.

const MOCK = 'http://127.0.0.1:4010';
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
type Mail = { to: { email: string }[]; replyTo: { email: string }; subject: string; textContent: string; htmlContent?: string };

async function signIn(page: Page, email = 'test@example.com') {
  const exp = Math.floor(Date.now() / 1000) + 86400;
  const jwt = [b64({ alg: 'HS256', typ: 'JWT' }), b64({ sub: 'u1', aud: 'authenticated', role: 'authenticated', exp }), 'sig'].join('.');
  const session = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 86400, expires_at: exp, user: { id: 'u1', aud: 'authenticated', email } };
  await page.context().addCookies([{ name: 'sb-127-auth-token', value: 'base64-' + b64(session), url: 'http://localhost:3921' }]);
}
const control = (page: Page, data: Record<string, unknown>) => page.request.post(`${MOCK}/__contact`, { data });
const state = async (page: Page) => (await (await page.request.get(`${MOCK}/__contact`)).json()) as { count: number; mails: Mail[]; apiKeys: string[] };
const mailsWith = async (page: Page, marker: string) => (await state(page)).mails.filter((m) => m.textContent.includes(marker));

// Config fullyParallel : sans ceci, les tests de ce fichier s'exécuteraient en parallèle sur l'état partagé du faux backend.
test.describe.configure({ mode: 'serial' });

let n = 0;
test.beforeEach(async ({ page }) => {
  await control(page, { reset: true });
  // Une adresse IP distincte par test : la limite de 5 envois par heure est tenue en mémoire du serveur.
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': `192.0.2.${++n + Math.floor(Math.random() * 200)}` });
});

const fill = async (page: Page, email: string, message: string, subject?: string) => {
  await page.getByLabel(/Ton adresse e-mail/).fill(email);
  if (subject) await page.getByLabel('Sujet').selectOption(subject);
  await page.getByLabel(/Ton message/).fill(message);
};
const waitFillDelay = (page: Page) => page.waitForTimeout(3200); // délai minimum de remplissage : 3 s

test('page : titre, texte d’accueil, champs, sujets, compteur, adresse de repli en mailto et renvoi vers la confidentialité, noindex', async ({ page }) => {
  const res = await page.goto('/contact');
  expect(res?.status()).toBe(200);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Contact');
  await expect(page).toHaveTitle('Contact — Where is le bien ?');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  await expect(page.getByTestId('contact-page')).toContainText('Une question, un problème, une demande liée à tes données ? Écris-nous.');
  await expect(page.getByLabel(/Ton adresse e-mail/)).toHaveAttribute('type', 'email');
  await expect(page.getByLabel(/Ton adresse e-mail/)).toHaveAttribute('required', '');
  await expect(page.getByLabel(/Ton message/)).toHaveAttribute('required', '');
  await expect(page.getByLabel(/Ton message/)).toHaveAttribute('maxlength', '2000');
  expect(await page.getByLabel('Sujet').locator('option').allInnerTexts()).toEqual(['Question', 'Problème technique', 'Mes données personnelles', 'Autre']);
  await expect(page.getByLabel(/nom/i)).toHaveCount(0); // aucun nom demandé
  await expect(page.getByTestId('contact-counter')).toHaveText('0 / 2000 caractères');
  const fallback = page.getByTestId('contact-fallback');
  await expect(fallback.getByRole('link', { name: 'contact@whereislebien.fr' })).toHaveAttribute('href', 'mailto:contact@whereislebien.fr');
  await expect(fallback.getByRole('link', { name: 'politique de confidentialité' })).toHaveAttribute('href', '/confidentialite#formulaire-contact');
});

test('pré-remplissage : l’e-mail du compte si connecté, vide sinon', async ({ page }) => {
  await page.goto('/contact');
  await expect(page.getByLabel(/Ton adresse e-mail/)).toHaveValue('');
  await signIn(page, 'test@example.com');
  await page.goto('/contact');
  await expect(page.getByLabel(/Ton adresse e-mail/)).toHaveValue('test@example.com');
  await page.getByLabel(/Ton adresse e-mail/).fill('autre@example.com'); // modifiable
  await expect(page.getByLabel(/Ton adresse e-mail/)).toHaveValue('autre@example.com');
});

test('compteur de caractères visible ; 2 000 caractères au plus', async ({ page }) => {
  await page.goto('/contact');
  const msg = page.getByLabel(/Ton message/);
  await msg.fill('Bonjour');
  await expect(page.getByTestId('contact-counter')).toHaveText('7 / 2000 caractères');
  await msg.fill('x'.repeat(2100));
  await expect(page.getByTestId('contact-counter')).toHaveText('2000 / 2000 caractères');
  await expect(msg).toHaveValue('x'.repeat(2000));
});

test('envoi : confirmation, courrier vers la boîte de contact avec l’e-mail en Reply-To, texte brut, compteur d’envois +1, focus sur la confirmation', async ({ page }) => {
  const marker = `MSG-${Date.now()}`;
  await page.goto('/contact');
  await fill(page, 'lecteur@example.test', `${marker} <b>gras</b>`, 'Problème technique');
  await waitFillDelay(page);
  await page.getByRole('button', { name: 'Envoyer' }).click();
  const ok = page.getByTestId('contact-sent');
  await expect(ok).toHaveText('Message envoyé. Réponse sous un mois pour toute demande liée à tes données.');
  await expect(ok).toBeFocused();
  await expect(page.getByTestId('contact-form')).toHaveCount(0);
  const mails = await mailsWith(page, marker);
  expect(mails).toHaveLength(1);
  expect(mails[0].to).toEqual([{ email: 'contact@whereislebien.fr' }]);
  expect(mails[0].replyTo).toEqual({ email: 'lecteur@example.test' });
  expect(mails[0].subject).toBe('[Contact] Problème technique');
  expect(mails[0].textContent).toContain('<b>gras</b>'); // version texte : telle quelle
  expect(mails[0].htmlContent).toContain('&lt;b&gt;gras&lt;/b&gt;'); // version HTML : échappée, jamais interprétée
  expect(mails[0].htmlContent).not.toContain('<b>gras</b>');
  const st = await state(page);
  expect(st.count).toBe(1);
  expect(st.apiKeys).toEqual(['test-brevo-key']);
});

test('envoi trop rapide (moins de 3 s) : message clair, saisie conservée, rien d’envoyé', async ({ page }) => {
  // Le formulaire est réputé affiché « maintenant » : on force shownAt pour ne pas dépendre de la vitesse du serveur de test.
  await page.route('**/api/contact', (route) => {
    const body = JSON.parse(route.request().postData() ?? '{}');
    return route.continue({ postData: JSON.stringify({ ...body, shownAt: Date.now() }) });
  });
  const marker = `FAST-${Date.now()}`;
  await page.goto('/contact');
  await fill(page, 'lecteur@example.test', marker);
  await page.getByRole('button', { name: 'Envoyer' }).click();
  const fail = page.getByTestId('contact-failure');
  await expect(fail).toHaveAttribute('data-code', 'too_fast');
  await expect(fail).toContainText('Envoi trop rapide');
  await expect(page.getByLabel(/Ton message/)).toHaveValue(marker);
  expect(await mailsWith(page, marker)).toHaveLength(0);
});

test('champ piège : invisible, hors tabulation, masqué aux lecteurs d’écran ; rempli (robot), la confirmation s’affiche mais rien n’est envoyé', async ({ page }) => {
  const marker = `BOT-${Date.now()}`;
  await page.goto('/contact');
  const trap = page.locator('#contact-website');
  await expect(trap).toHaveAttribute('tabindex', '-1');
  await expect(trap.locator('xpath=ancestor::div[@aria-hidden="true"]')).toHaveCount(1);
  expect(await trap.evaluate((el) => el.getBoundingClientRect().left)).toBeLessThan(-5000); // hors écran
  await fill(page, 'bot@example.test', marker);
  await trap.fill('http://spam.test', { force: true });
  await waitFillDelay(page);
  await page.getByRole('button', { name: 'Envoyer' }).click();
  await expect(page.getByTestId('contact-sent')).toBeVisible();
  expect(await mailsWith(page, marker)).toHaveLength(0);
  expect((await state(page)).count).toBe(0);
});

test('validation côté formulaire : e-mail et message vides ou invalides → erreurs reliées aux champs, focus sur le premier, rien d’envoyé', async ({ page }) => {
  await page.goto('/contact');
  await page.getByRole('button', { name: 'Envoyer' }).click();
  const email = page.getByLabel(/Ton adresse e-mail/);
  await expect(page.locator('#contact-email-error')).toHaveText('Indique ton adresse e-mail pour que nous puissions te répondre.');
  await expect(email).toBeFocused();
  await expect(email).toHaveAttribute('aria-invalid', 'true');
  await expect(email).toHaveAttribute('aria-describedby', /contact-email-error/);
  await expect(page.locator('#contact-email-error')).toHaveAttribute('role', 'alert');
  await email.fill('pas-un-email');
  await page.getByLabel(/Ton message/).fill('Bonjour');
  await page.getByRole('button', { name: 'Envoyer' }).click();
  await expect(page.locator('#contact-email-error')).toHaveText('Cette adresse e-mail ne semble pas valide.');
  await email.fill('ok@example.test');
  await page.getByLabel(/Ton message/).fill('   ');
  await page.getByRole('button', { name: 'Envoyer' }).click();
  await expect(page.locator('#contact-email-error')).toHaveCount(0);
  await expect(page.locator('#contact-message-error')).toHaveText('Écris ton message.');
  await expect(page.getByLabel(/Ton message/)).toBeFocused();
  expect((await state(page)).mails).toHaveLength(0);
});

test('clavier : ordre de tabulation e-mail → sujet → message → Envoyer (le champ piège est sauté)', async ({ page }) => {
  await page.goto('/contact');
  await page.getByLabel(/Ton adresse e-mail/).focus();
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('Sujet')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByLabel(/Ton message/)).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Envoyer' })).toBeFocused();
});

test('échec de Brevo : message clair avec l’adresse e-mail en lien, saisie conservée, nouvel essai possible', async ({ page }) => {
  await control(page, { brevoStatus: 500 });
  const marker = `FAIL-${Date.now()}`;
  await page.goto('/contact');
  await fill(page, 'lecteur@example.test', marker);
  await waitFillDelay(page);
  await page.getByRole('button', { name: 'Envoyer' }).click();
  const fail = page.getByTestId('contact-failure');
  await expect(fail).toHaveAttribute('data-code', 'send_failed');
  await expect(fail).toContainText("Le message n'a pas pu être envoyé. Écris-nous directement à");
  await expect(fail.getByRole('link', { name: 'contact@whereislebien.fr' })).toHaveAttribute('href', 'mailto:contact@whereislebien.fr');
  await expect(page.getByLabel(/Ton message/)).toHaveValue(marker);
  expect((await state(page)).count).toBe(0);
  await control(page, { brevoStatus: 200 });
  await page.getByRole('button', { name: 'Envoyer' }).click();
  await expect(page.getByTestId('contact-sent')).toBeVisible();
  expect(await mailsWith(page, marker)).toHaveLength(1);
});

test('plafond global de 30 envois par jour atteint : message clair avec l’adresse e-mail, rien d’envoyé', async ({ page }) => {
  await control(page, { count: 30 });
  const marker = `CAP-${Date.now()}`;
  await page.goto('/contact');
  await fill(page, 'lecteur@example.test', marker);
  await waitFillDelay(page);
  await page.getByRole('button', { name: 'Envoyer' }).click();
  const fail = page.getByTestId('contact-failure');
  await expect(fail).toHaveAttribute('data-code', 'daily_cap');
  await expect(fail).toContainText("Le formulaire a atteint son plafond d'envois du jour. Écris-nous directement à");
  await expect(fail.getByRole('link', { name: 'contact@whereislebien.fr' })).toBeVisible();
  expect(await mailsWith(page, marker)).toHaveLength(0);
});

test('limite par adresse IP : le 6e envoi de la même adresse en une heure est refusé', async ({ page }) => {
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': `198.51.100.${Math.floor(Math.random() * 250)}` });
  await page.goto('/contact');
  await waitFillDelay(page);
  const send = (i: number) => page.evaluate(async (i) => {
    const r = await fetch('/api/contact', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'a@example.test', subject: 'Autre', message: `ip-${i}`, website: '', shownAt: Date.now() - 5000 }) });
    return r.status;
  }, i);
  for (let i = 1; i <= 5; i++) expect(await send(i), `envoi ${i}`).toBe(200);
  expect(await send(6)).toBe(429);
});
