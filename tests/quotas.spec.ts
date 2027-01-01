import { test as base, expect, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test';

// Quotas et limites de débit partagés (lib/quota.ts, supabase/migrations/20261219_quotas.sql), sur un serveur et un faux backend
// DÉDIÉS (ports 3923 / 4011, cf. playwright.config.ts) : limite mensuelle par défaut (5), compteurs et horloge simulée à part.
// Les fonctions SQL réelles sont testées à part (tests/quotas-sql.spec.ts, sur un vrai PostgreSQL). Données synthétiques seulement.
// `request` partage les cookies de session du contexte (connexion simulée par signIn).
const test = base.extend({ request: async ({ context }, use) => use(context.request) });
test.describe.configure({ mode: 'serial' });

const MOCK = 'http://127.0.0.1:4011';
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
const FIGARO = { consoEp: 177, emissionGes: 29, chercherToutMarseille: true, codesPostaux: [], surfaceApprox: 64, surfaceTolerancePct: 15 };
const FIGARO_KEYS = ['13204_6100_00021', '13204_6200_00008'];
const SANS_RESULTAT = { consoEp: 9999, emissionGes: 1, chercherToutMarseille: true, codesPostaux: [] };
const ADEME_EN_PANNE = { consoEp: 7777, emissionGes: 1, chercherToutMarseille: true, codesPostaux: [] };

let seq = 0;
const nouvelUtilisateur = () => `u-quota-${Date.now().toString(36)}-${++seq}`;

// Sans `email` (null), le quota mensuel retombe sur l'identifiant du compte : c'est la clé lue par la plupart des tests.
async function signIn(context: BrowserContext, sub: string, email: string | null = null) {
  const exp = Math.floor(Date.now() / 1000) + 86400;
  const jwt = [b64({ alg: 'HS256', typ: 'JWT' }), b64({ sub, email, aud: 'authenticated', role: 'authenticated', exp }), 'sig'].join('.');
  const session = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 86400, expires_at: exp, user: { id: 'u1', aud: 'authenticated', email: 'test@example.com' } };
  await context.addCookies([{ name: 'sb-127-auth-token', value: 'base64-' + b64(session), url: 'http://localhost:3923' }]);
}
const cmd = (request: APIRequestContext, data: Record<string, unknown>) => request.post(`${MOCK}/__quota`, { data });
const valeur = async (request: APIRequestContext, portee: string, cle: string, granularite = 'mois') =>
  ((await (await request.get(`${MOCK}/__quota?portee=${portee}&cle=${encodeURIComponent(cle)}&granularite=${granularite}`)).json()) as { valeur: number }).valeur;
const bdnbScript = (request: APIRequestContext, key: string, responses: unknown[]) => request.post(`${MOCK}/__bdnb`, { data: { key, responses } });
const bdnbReset = (request: APIRequestContext) => Promise.all(FIGARO_KEYS.map((k) => request.post(`${MOCK}/__bdnb`, { data: { reset: k } })));

async function search(request: APIRequestContext, data: Record<string, unknown>) {
  let res = await request.post('/api/queries', { data });
  for (let i = 0; i < 3 && res.status() === 404; i++) {
    await new Promise((r) => setTimeout(r, 1500)); // première compilation (next dev)
    res = await request.post('/api/queries', { data });
  }
  const text = await res.text();
  try {
    return { status: res.status(), body: JSON.parse(text) };
  } catch {
    throw new Error(`réponse non JSON (${res.status()}) : ${text.slice(0, 600)}`);
  }
}
const enrich = async (request: APIRequestContext, queryId: string, data: Record<string, unknown> = {}) => {
  const res = await request.post(`/api/queries/${queryId}/enrich`, { data });
  return { status: res.status(), body: await res.json() };
};

import { signatureRecherche } from '../lib/signature-recherche';
import { empreinteEmail } from '../lib/quota-email';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

test.beforeEach(async ({ context, request }) => {
  await cmd(request, { reset: true });
  await bdnbReset(request);
  await signIn(context, nouvelUtilisateur());
});

// Le sub de l'utilisateur de CE test : relu depuis le cookie.
async function sub(context: BrowserContext): Promise<string> {
  const c = (await context.cookies()).find((x) => x.name === 'sb-127-auth-token')!;
  const session = JSON.parse(Buffer.from(c.value.replace('base64-', ''), 'base64url').toString());
  return JSON.parse(Buffer.from(session.access_token.split('.')[1], 'base64url').toString()).sub;
}

// ------------------------------------------------------------------------------------------------ Quota mensuel

// Envois simultanés : des recherches DIFFÉRENTES (zones distinctes, donc signatures distinctes). Identiques, celles arrivées après
// la fin de la première passeraient en modification gratuite, et le résultat dépendrait de l'ordre d'arrivée.
const recherchesDistinctes = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ ...FIGARO, chercherToutMarseille: false, codesPostaux: ['13004', `1300${i < 3 ? i + 1 : i + 2}`].slice(0, i === 0 ? 1 : 2) }));

test('6 recherches simultanées avec 5 de quota : 5 passent, 1 est refusée', async ({ request, context }) => {
  const u = await sub(context);
  const reponses = await Promise.all(recherchesDistinctes(6).map((r) => search(request, r)));
  const acceptees = reponses.filter((r) => r.status === 201);
  expect(acceptees).toHaveLength(5);
  expect(acceptees.map((r) => r.body.decompte)).toEqual(Array(5).fill(true));
  const refusees = reponses.filter((r) => r.status !== 201);
  expect(refusees).toHaveLength(1);
  expect(refusees[0].status).toBe(429);
  expect(await valeur(request, 'recherche_mois', u)).toBe(5);
});

test('quota mensuel seul (limite de débit mise de côté) : 4 envois simultanés avec 2 restantes → 2 passent, 2 « quota_epuise »', async ({ request, context }) => {
  const u = await sub(context);
  await cmd(request, { set: { portee: 'recherche_mois', cle: u, valeur: 3 } });
  const reponses = await Promise.all(recherchesDistinctes(4).map((r) => search(request, r)));
  const acceptees = reponses.filter((r) => r.status === 201);
  expect(acceptees).toHaveLength(2);
  expect(acceptees.map((r) => r.body.decompte)).toEqual([true, true]);
  const refusees = reponses.filter((r) => r.status === 429);
  expect(refusees).toHaveLength(2);
  for (const r of refusees) {
    expect(r.body.code).toBe('quota_epuise');
    expect(r.body.limite).toBe(5);
    expect(r.body.utilisees).toBe(5);
    expect(typeof r.body.renouvellement).toBe('string');
    expect(JSON.stringify(r.body)).not.toMatch(/dpe_compteur|reserver_compteur/);
  }
  expect(await valeur(request, 'recherche_mois', u)).toBe(5);
});

test('une recherche avec résultats est décomptée ; la réponse annonce ce qu’il reste', async ({ request, context }) => {
  const u = await sub(context);
  const { status, body } = await search(request, FIGARO);
  expect(status).toBe(201);
  expect(body.candidateCount).toBeGreaterThan(0);
  expect(body.decompte).toBe(true);
  expect(body.recherchesRestantes).toBe(4);
  expect(await valeur(request, 'recherche_mois', u)).toBe(1);
});

test('0 résultat : non décomptée (remboursée) ; échec technique : non décomptée', async ({ request, context }) => {
  const u = await sub(context);
  const vide = await search(request, SANS_RESULTAT);
  expect(vide.status).toBe(201);
  expect(vide.body.candidateCount).toBe(0);
  expect(vide.body.decompte).toBe(false);
  expect(vide.body.recherchesRestantes).toBe(5);
  expect(await valeur(request, 'recherche_mois', u)).toBe(0);

  const panne = await search(request, ADEME_EN_PANNE);
  expect(panne.status).toBe(502);
  expect(panne.body.code).toBe('indisponible');
  expect(await valeur(request, 'recherche_mois', u)).toBe(0);

  // Entrée invalide : refusée avant toute réservation du quota mensuel.
  const invalide = await search(request, { ...FIGARO, codesPostaux: ['99999'], chercherToutMarseille: false });
  expect(invalide.status).toBe(400);
  expect(await valeur(request, 'recherche_mois', u)).toBe(0);
});

test('passage au mois suivant (horloge simulée, fuseau de Paris) : le quota est renouvelé, la date est le 1er janvier', async ({ request, context, page }) => {
  const u = await sub(context);
  // 31 décembre 23 h 30 à Paris = 22 h 30 UTC
  await cmd(request, { clock: '2026-12-31T22:30:00Z' });
  await cmd(request, { set: { portee: 'recherche_mois', cle: u, valeur: 5 } });
  const refus = await search(request, FIGARO);
  expect(refus.status).toBe(429);
  expect(refus.body.code).toBe('quota_epuise');
  expect(refus.body.renouvellement).toBe('2026-12-31T23:00:00.000Z'); // 1er janvier 00:00, heure de Paris
  await page.goto('/');
  await expect(page.getByTestId('home-quota-epuise')).toContainText('Tu as utilisé tes 5 recherches gratuites de ce mois-ci. Elles reviennent le 1er janvier.');

  // 31 décembre 23 h 59 à Paris vs 1er janvier 00 h 00 : trente secondes plus tard, nouveau mois
  await cmd(request, { clock: '2026-12-31T23:00:30Z' });
  const ok = await search(request, FIGARO);
  expect(ok.status).toBe(201);
  expect(ok.body.recherchesRestantes).toBe(4);
  const quota = await (await request.get('/api/quota')).json();
  expect(quota.recherches).toMatchObject({ utilisees: 1, limite: 5, restantes: 4, renouvellement: '2027-01-31T23:00:00.000Z' });
});

test('limite de débit partagée : 5 par minute et par compte, puis « trop_rapide » avec le délai ; une autre minute repart', async ({ request, context }) => {
  await cmd(request, { clock: '2026-12-19T10:20:10Z' });
  const u = await sub(context);
  for (let i = 0; i < 5; i++) expect((await search(request, SANS_RESULTAT)).status).toBe(201); // 0 résultat : n'entame pas le quota mensuel
  const refus = await search(request, SANS_RESULTAT);
  expect(refus.status).toBe(429);
  expect(refus.body.code).toBe('trop_rapide');
  expect(refus.body.reessayerDans).toBe(50);
  expect(await valeur(request, 'recherche_minute', u, 'minute')).toBe(5);
  await cmd(request, { clock: '2026-12-19T10:21:05Z' });
  expect((await search(request, SANS_RESULTAT)).status).toBe(201);
});

// ------------------------------------------------------------------------------------------------ Affinages

test('3 affinages par recherche : le 4e est refusé (« quota_epuise », 0 restant) ; chaque réponse annonce ce qu’il reste', async ({ request, context }) => {
  const u = await sub(context);
  const { body: q } = await search(request, FIGARO);
  for (const k of FIGARO_KEYS) await bdnbScript(request, k, [{ status: 504, body: { message: 'panne simulée' } }]); // un échec n'est jamais enregistré : on peut réessayer
  const restants: number[] = [];
  for (let i = 0; i < 3; i++) {
    const r = await enrich(request, q.queryId);
    expect(r.status).toBe(200);
    expect(r.body.requests).toBeGreaterThan(0);
    restants.push(r.body.affinagesRestants);
  }
  expect(restants).toEqual([2, 1, 0]);
  const quatrieme = await enrich(request, q.queryId);
  expect(quatrieme.status).toBe(429);
  expect(quatrieme.body).toMatchObject({ code: 'quota_epuise', affinagesRestants: 0 });
  expect(await valeur(request, 'affinage_recherche', q.queryId, 'tout')).toBe(3);
  expect(await valeur(request, 'affinage_heure', u, 'heure')).toBe(3);
  const detail = await (await request.get(`/api/queries/${q.queryId}`)).json();
  expect(detail.affinagesRestants).toBe(0);
});

test('10 affinages par heure et par compte : le 11e est refusé (« trop_rapide » + délai) et la réservation de la recherche est rendue', async ({ request, context }) => {
  await cmd(request, { clock: '2026-12-19T10:20:00Z' });
  const u = await sub(context);
  for (const k of FIGARO_KEYS) await bdnbScript(request, k, [{ status: 504, body: { message: 'panne simulée' } }]);
  const queries: string[] = [];
  for (let i = 0; i < 4; i++) queries.push((await search(request, FIGARO)).body.queryId);
  let acceptes = 0;
  for (const id of queries) for (let i = 0; i < 3 && acceptes < 10; i++) { expect((await enrich(request, id)).status).toBe(200); acceptes++; }
  expect(acceptes).toBe(10);
  const refus = await enrich(request, queries[3]);
  expect(refus.status).toBe(429);
  expect(refus.body.code).toBe('trop_rapide');
  expect(refus.body.reessayerDans).toBe(40 * 60); // jusqu'à 11 h 00 (Paris : 12 h 00 UTC+1, mêmes minutes)
  expect(await valeur(request, 'affinage_heure', u, 'heure')).toBe(10);
  expect(await valeur(request, 'affinage_recherche', queries[3], 'tout')).toBe(1); // 4e recherche : un seul affinage compté, le refusé est remboursé
  await cmd(request, { clock: '2026-12-19T11:00:05Z' });
  expect((await enrich(request, queries[3])).status).toBe(200);
});

// ------------------------------------------------------------------------------------------------ Plafond BDNB global

test('plafond global BDNB : alerte à 6 500 (une fois par jour), fermeture à 8 000 (503, remboursé), la recherche reste possible', async ({ request, context }) => {
  const u = await sub(context);
  const a = await search(request, FIGARO);
  for (const k of FIGARO_KEYS) await bdnbScript(request, k, [{ status: 504, body: { message: 'panne simulée' } }]);

  // Franchissement du seuil d'alerte : 6 499 → la première requête fait 6 500.
  await cmd(request, { set: { portee: 'bdnb_global', cle: 'all', valeur: 6499 } });
  expect((await enrich(request, a.body.queryId)).status).toBe(200);
  expect(await valeur(request, 'bdnb_alerte', 'seuil', 'jour')).toBe(1);
  expect((await enrich(request, a.body.queryId)).status).toBe(200);
  expect(await valeur(request, 'bdnb_alerte', 'seuil', 'jour')).toBe(1); // pas de seconde alerte le même jour
  expect(await valeur(request, 'bdnb_global', 'all')).toBeGreaterThan(6500);

  // Fermeture : plus aucune requête, 503 « plafond_global » avec la date de renouvellement, rien n'est décompté.
  await cmd(request, { set: { portee: 'bdnb_global', cle: 'all', valeur: 8000 } });
  const avantRecherche = await valeur(request, 'affinage_recherche', a.body.queryId, 'tout');
  const avantHeure = await valeur(request, 'affinage_heure', u, 'heure');
  const ferme = await enrich(request, a.body.queryId);
  expect(ferme.status).toBe(503);
  expect(ferme.body.code).toBe('plafond_global');
  expect(typeof ferme.body.renouvellement).toBe('string');
  expect(await valeur(request, 'bdnb_global', 'all')).toBe(8000); // jamais dépassé
  expect(await valeur(request, 'affinage_recherche', a.body.queryId, 'tout')).toBe(avantRecherche);
  expect(await valeur(request, 'affinage_heure', u, 'heure')).toBe(avantHeure);
  expect(await valeur(request, 'bdnb_alerte', 'ferme', 'jour')).toBe(1);

  // La recherche reste possible (ADEME seul).
  const encore = await search(request, FIGARO);
  expect(encore.status).toBe(201);
  expect(encore.body.candidateCount).toBeGreaterThan(0);
});

test('compteur BDNB illisible : on ferme (503 « plafond_global »), rien n’est envoyé à la BDNB ni décompté', async ({ request, context }) => {
  const u = await sub(context);
  const a = await search(request, FIGARO);
  await cmd(request, { downPortee: 'bdnb_global' });
  const r = await enrich(request, a.body.queryId);
  expect(r.status).toBe(503);
  expect(r.body.code).toBe('plafond_global');
  expect(typeof r.body.renouvellement).toBe('string'); // repli d'affichage : 1er du mois suivant
  expect(await valeur(request, 'affinage_recherche', a.body.queryId, 'tout')).toBe(0);
  expect(await valeur(request, 'affinage_heure', u, 'heure')).toBe(0);
});

// ------------------------------------------------------------------------------------------------ Échec fermé

// Placé après les tests du plafond : il remplit le cache mémoire du serveur pour les mêmes bâtiments (plus aucune requête ensuite).
test('un résultat servi par le cache (ou déjà enregistré) ne consomme rien', async ({ request, context, browser }) => {
  const u = await sub(context);
  const a = await search(request, FIGARO);
  const premier = await enrich(request, a.body.queryId);
  expect(premier.status).toBe(200);
  expect(premier.body.requests).toBeGreaterThan(0);
  expect(await valeur(request, 'affinage_recherche', a.body.queryId, 'tout')).toBe(1);

  // Déjà enrichi : plus rien à demander, aucune réservation.
  const encore = await enrich(request, a.body.queryId);
  expect(encore.body).toMatchObject({ requests: 0, found: 0, failed: 0 });
  expect(await valeur(request, 'affinage_recherche', a.body.queryId, 'tout')).toBe(1);
  expect(await valeur(request, 'affinage_heure', u, 'heure')).toBe(1);

  // Un autre compte, mêmes bâtiments : servi par le cache mémoire du serveur, donc rien de consommé (réservations rendues).
  const ctx2 = await browser.newContext({ baseURL: 'http://localhost:3923' });
  const u2 = nouvelUtilisateur();
  await signIn(ctx2, u2);
  const b = await search(ctx2.request, FIGARO);
  const cache = await enrich(ctx2.request, b.body.queryId);
  expect(cache.status).toBe(200);
  expect(cache.body.requests).toBe(0);
  expect(cache.body.found).toBeGreaterThan(0);
  expect(await valeur(request, 'affinage_recherche', b.body.queryId, 'tout')).toBe(0);
  expect(await valeur(request, 'affinage_heure', u2, 'heure')).toBe(0);
  await ctx2.close();
});

test('compteurs illisibles (panne) ou fonctions absentes (migration non jouée) : 503 « indisponible », la recherche n’est pas lancée', async ({ request, context }) => {
  const u = await sub(context);
  for (const etat of [{ down: true }, { absent: true }]) {
    await cmd(request, { reset: true });
    await cmd(request, etat);
    const r = await search(request, FIGARO);
    expect(r.status).toBe(503);
    expect(r.body.code).toBe('indisponible');
    expect(JSON.stringify(r.body)).not.toMatch(/PGRST|migration|reserver_compteur/); // aucun détail interne côté client
    const q = await request.get('/api/quota');
    expect(q.status()).toBe(503);
  }
  await cmd(request, { reset: true });
  expect(await valeur(request, 'recherche_mois', u)).toBe(0);
  expect((await search(request, FIGARO)).status).toBe(201); // rétabli
});

// ------------------------------------------------------------------------------------------------ GET /api/quota

test('GET /api/quota : forme de la réponse, aucun compteur global, session obligatoire', async ({ request, browser }) => {
  await search(request, FIGARO);
  const res = await request.get('/api/quota');
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(Object.keys(body)).toEqual(['recherches']);
  expect(Object.keys(body.recherches).sort()).toEqual(['limite', 'renouvellement', 'restantes', 'utilisees']);
  expect(body.recherches).toMatchObject({ utilisees: 1, limite: 5, restantes: 4 });
  expect(JSON.stringify(body)).not.toMatch(/bdnb/i);
  const anonyme = await (await browser.newContext({ baseURL: 'http://localhost:3923' })).request.get('/api/quota', { maxRedirects: 0 });
  expect([307, 401]).toContain(anonyme.status());
});

// ------------------------------------------------------------------------------------------------ Interface

test('accueil connecté : « Il te reste X recherches gratuites ce mois-ci. »', async ({ page, request, context }) => {
  const u = await sub(context);
  await page.goto('/');
  await expect(page.getByTestId('home-quota')).toHaveText('Il te reste 5 recherches gratuites ce mois-ci.');
  await cmd(request, { set: { portee: 'recherche_mois', cle: u, valeur: 4 } });
  await page.goto('/');
  await expect(page.getByTestId('home-quota')).toHaveText('Il te reste 1 recherche gratuite ce mois-ci.');
});

test('après résultats : « Il te reste X… » ; sans résultat : « Aucun résultat, cette recherche n’est pas décomptée. »', async ({ page, request }) => {
  const a = await search(request, FIGARO);
  await page.goto(`/shortlist/${a.body.queryId}`);
  await expect(page.getByTestId('quota-restantes')).toHaveText('Il te reste 4 recherches gratuites ce mois-ci.');
  const vide = await search(request, SANS_RESULTAT);
  await page.goto(`/shortlist/${vide.body.queryId}`);
  await expect(page.getByTestId('quota-sans-resultat')).toHaveText("Aucun résultat, cette recherche n'est pas décomptée.");
});

const DRAFT_KEY = 'ouestcebien:recherche-draft';
const REL_OK = { consoKwh: 'ancre', gesKg: 'ancre', surface: 'ancre', etage: 'ancre', anneeConstruction: 'absent', dateDpe: 'absent', arrondissement: 'absent', codePostal: 'absent', typeBien: 'absent' };
async function seedRecap(page: Page) {
  await page.goto('/mentions-legales');
  await page.evaluate(([k, d]) => window.sessionStorage.setItem(k as string, JSON.stringify(d)), [DRAFT_KEY, { raw: '', parsed: { conso: 161, ges: 24, etage: 4, confidence: 0.5 }, capture: { reliability: REL_OK } }]);
  await page.goto('/recherche');
  await page.waitForURL(/step=recap/);
}

test('écran « On a lu ça sur ta capture » : message sous le bouton ; dernière recherche ; à 0 le bouton est remplacé par la date', async ({ page, request, context }) => {
  const u = await sub(context);
  await seedRecap(page);
  await expect(page.getByTestId('quota-recap')).toHaveText("Cette recherche utilisera 1 de tes 5 recherches gratuites restantes. Elle n'est décomptée que si on trouve au moins une adresse.");
  await expect(page.getByRole('button', { name: "C'est bon" })).toBeVisible();

  await cmd(request, { set: { portee: 'recherche_mois', cle: u, valeur: 4 } });
  await seedRecap(page);
  await expect(page.getByTestId('quota-recap')).toHaveText("C'est ta dernière recherche gratuite ce mois-ci.");

  await cmd(request, { clock: '2026-12-10T12:00:00Z' });
  await cmd(request, { set: { portee: 'recherche_mois', cle: u, valeur: 5 } });
  await seedRecap(page);
  await expect(page.getByTestId('quota-epuise')).toHaveText('Tu as utilisé tes 5 recherches gratuites de ce mois-ci. Elles reviennent le 1er janvier.');
  await expect(page.getByTestId('quota-recap')).toHaveCount(0);
  await expect(page.getByRole('button', { name: "C'est bon" })).toHaveCount(0);
});

test('bouton « Affiner » : « (N restants sur cette recherche) », puis grisé après le troisième', async ({ page, request }) => {
  const a = await search(request, FIGARO);
  for (const k of FIGARO_KEYS) await bdnbScript(request, k, [{ status: 504, body: { message: 'panne simulée' } }]);
  await page.goto(`/shortlist/${a.body.queryId}`);
  const bouton = page.getByTestId('refine-button');
  await expect(bouton).toHaveText('Affiner avec les données du bâtiment (3 restants sur cette recherche)');
  await bouton.click();
  await expect(bouton).toHaveText('Affiner avec les données du bâtiment (2 restants sur cette recherche)');
  await bouton.click();
  await expect(bouton).toHaveText('Affiner avec les données du bâtiment (1 restant sur cette recherche)');
  await bouton.click();
  await expect(bouton).toHaveText('Tu as utilisé les 3 affinages de cette recherche.');
  await expect(bouton).toBeDisabled();
});

test('messages « trop rapide » et « plafond global » du bouton Affiner', async ({ page, request, context }) => {
  await cmd(request, { clock: '2026-12-19T10:20:00Z' });
  const u = await sub(context);
  const a = await search(request, FIGARO);
  await page.goto(`/shortlist/${a.body.queryId}`);
  await cmd(request, { set: { portee: 'affinage_heure', cle: u, granularite: 'heure', valeur: 10 } });
  await page.getByTestId('refine-button').click();
  await expect(page.getByTestId('affinage-trop-rapide')).toHaveText("Beaucoup d'affinages en peu de temps. Réessaie dans 40 minutes.");

  await cmd(request, { set: { portee: 'affinage_heure', cle: u, granularite: 'heure', valeur: 0 } });
  await cmd(request, { set: { portee: 'bdnb_global', cle: 'all', valeur: 8000 } });
  await page.getByTestId('refine-button').click();
  await expect(page.getByTestId('affinage-plafond')).toHaveText("L'affinage est indisponible jusqu'au 1er janvier (forte demande). Les résultats restent disponibles avec les données ADEME.");
  await expect(page.getByTestId('refine-button')).toBeDisabled();
});

test('quota épuisé : historique, cartes et statuts restent pleinement utilisables ; seule une nouvelle recherche est refusée', async ({ page, request, context }) => {
  const u = await sub(context);
  const a = await search(request, FIGARO);
  await cmd(request, { set: { portee: 'recherche_mois', cle: u, valeur: 5 } });
  await page.goto('/historique');
  await expect(page.getByRole('heading', { name: 'Mes recherches' })).toBeVisible();
  await page.goto(`/shortlist/${a.body.queryId}`);
  await expect(page.locator('[data-testid="result-card"]').first()).toBeVisible();
  await expect(page.locator('[data-testid="map"]')).toBeVisible();
  const cartes = await (await request.get(`/api/queries/${a.body.queryId}`)).json();
  expect(cartes.id).toBe(a.body.queryId);
  const cands = (await (await request.get(`${MOCK}/rest/v1/dpe_candidate?query_id=eq.${a.body.queryId}`)).json()) as { id: string }[];
  const statut = await request.patch(`/api/candidates/${cands[0].id}/status`, { data: { status: 'confirme' } });
  expect(statut.status()).toBe(200);
  const hist = await request.get('/api/queries/history?limit=10');
  expect(hist.status()).toBe(200);
  // Comptes par adresse : ici une adresse par diagnostic (le regroupement est testé dans historique-compte.spec.ts).
  const [entree] = (await hist.json()).entries;
  expect(entree.candidateCount).toBe(2);
  expect(entree.statusCounts).toEqual({ confirme: 1, a_verifier: 1 });
  expect((await search(request, { ...FIGARO, consoEp: 178 })).status).toBe(429); // nouvelle signature : refusée (une relance de la même signature serait gratuite)
});

// ------------------------------------------------------------------------------------------------ Modifications gratuites

// Même signature (type, consommation, GES, zone) que FIGARO : seules les critères facultatifs changent.
const FIGARO_SURFACE = { ...FIGARO, surfaceApprox: 66 };
const SIG_FIGARO = signatureRecherche({ typeBien: null, consoEp: FIGARO.consoEp, emissionGes: FIGARO.emissionGes, codesPostaux: [], chercherToutMarseille: true });
type Appel = { fn: string; portee: string; cle: string; ok?: boolean };
const appels = async (request: APIRequestContext) => ((await (await request.get(`${MOCK}/__quota`)).json()) as { calls: Appel[] }).calls;
const cleSig = (u: string, sig = SIG_FIGARO) => `${u}:${sig}`;

test('signature : l’ordre et les doublons des communes sont sans effet ; type, conso, GES et zone la changent ; les facultatifs jamais', async () => {
  const base = { typeBien: null, consoEp: 177, emissionGes: 29, codesPostaux: ['13004', '13001'], chercherToutMarseille: false };
  const sig = signatureRecherche(base);
  expect(sig).toMatch(/^[0-9a-f]{16}$/);
  expect(signatureRecherche({ ...base, codesPostaux: ['13001', '13004', '13004'] })).toBe(sig);
  expect(signatureRecherche({ ...base, typeBien: 'maison' })).not.toBe(sig);
  expect(signatureRecherche({ ...base, consoEp: 178 })).not.toBe(sig);
  expect(signatureRecherche({ ...base, emissionGes: 30 })).not.toBe(sig);
  expect(signatureRecherche({ ...base, emissionGes: null })).not.toBe(sig);
  expect(signatureRecherche({ ...base, codesPostaux: ['13001'] })).not.toBe(sig);
  expect(signatureRecherche({ ...base, chercherToutMarseille: true })).not.toBe(sig);
  expect(signatureRecherche({ ...base, consoEp: 177.0 })).toBe(sig);
});

test('relance qui ne change que la surface : rien n’est décompté, une modification gratuite est utilisée', async ({ request, context }) => {
  const u = await sub(context);
  const a = await search(request, FIGARO);
  expect(a.status).toBe(201);
  expect(a.body.decompte).toBe(true);
  expect(await valeur(request, 'recherche_signature', cleSig(u))).toBe(1);

  const b = await search(request, FIGARO_SURFACE);
  expect(b.status).toBe(201);
  expect(b.body.candidateCount).toBeGreaterThan(0);
  expect(b.body.decompte).toBe(false);
  expect(b.body.gratuite).toBe(true);
  expect(b.body.modificationsGratuitesRestantes).toBe(9);
  expect(b.body.recherchesRestantes).toBe(4);
  expect(await valeur(request, 'recherche_mois', u)).toBe(1);
  expect(await valeur(request, 'affinement_signature', cleSig(u))).toBe(1);

  const c = await search(request, { ...FIGARO, etage: 2, anneeConstruction: 1950, dateDpe: '2024-03-01', nbNiveaux: 5, energieFinaleKwh: 9000, surfaceApprox: 65 });
  expect(c.body.gratuite).toBe(true);
  expect(c.body.modificationsGratuitesRestantes).toBe(8);
  expect(await valeur(request, 'recherche_mois', u)).toBe(1);
});

test('changer la zone, la consommation, les émissions ou le type de bien : nouvelle recherche, décomptée comme avant', async ({ request, context }) => {
  const u = await sub(context);
  expect((await search(request, FIGARO)).body.decompte).toBe(true);
  const variantes: Record<string, Record<string, unknown>> = {
    zone: { ...FIGARO, codesPostaux: ['13004'] },
    conso: { ...FIGARO, consoEp: 178 },
    ges: { ...FIGARO, emissionGes: 30 },
    type: { ...FIGARO, typeBien: 'appartement' },
  };
  for (const [nom, v] of Object.entries(variantes)) {
    const avant = (await appels(request)).length;
    const r = await search(request, v);
    expect(r.status, nom).toBe(201);
    expect(r.body.gratuite, nom).toBeUndefined();
    const nouveaux = (await appels(request)).slice(avant);
    expect(nouveaux.some((c) => c.fn === 'reserver_compteur' && c.portee === 'recherche_mois' && c.ok), nom).toBe(true);
    expect(nouveaux.some((c) => c.portee === 'affinement_signature'), nom).toBe(false);
  }
  expect(await valeur(request, 'affinement_signature', cleSig(u))).toBe(0);
});

test('communes dans un autre ordre (ou en double) : même signature, la relance est gratuite', async ({ request, context }) => {
  const u = await sub(context);
  const zone = { ...FIGARO, chercherToutMarseille: false, codesPostaux: ['13004', '13001'] };
  expect((await search(request, zone)).body.decompte).toBe(true);
  const b = await search(request, { ...zone, codesPostaux: ['13001', '13004'], surfaceApprox: 66 });
  expect(b.body.gratuite).toBe(true);
  expect(await valeur(request, 'recherche_mois', u)).toBe(1);
});

test('la 11e relance de la même signature retombe sur le décompte', async ({ request, context }) => {
  const u = await sub(context);
  await cmd(request, { clock: '2026-12-10T10:00:00Z' });
  expect((await search(request, FIGARO)).body.decompte).toBe(true);
  for (let i = 1; i <= 10; i++) {
    await cmd(request, { clock: `2026-12-10T10:${String(i).padStart(2, '0')}:00Z` }); // limite de débit : 5 par minute
    const r = await search(request, { ...FIGARO, surfaceApprox: 60 + i });
    expect(r.body.gratuite, `relance ${i}`).toBe(true);
    expect(r.body.modificationsGratuitesRestantes).toBe(10 - i);
  }
  await cmd(request, { clock: '2026-12-10T10:11:00Z' });
  const onzieme = await search(request, { ...FIGARO, surfaceApprox: 71 });
  expect(onzieme.status).toBe(201);
  expect(onzieme.body.gratuite).toBeUndefined();
  expect(onzieme.body.decompte).toBe(true);
  expect(await valeur(request, 'recherche_mois', u)).toBe(2);
  expect(await valeur(request, 'affinement_signature', cleSig(u))).toBe(10);
});

test('relance gratuite sans résultat : la modification gratuite est rendue', async ({ request, context }) => {
  const u = await sub(context);
  await search(request, FIGARO);
  const r = await search(request, { ...FIGARO, surfaceApprox: 5000 });
  expect(r.status).toBe(201);
  expect(r.body.candidateCount).toBe(0);
  expect(r.body.decompte).toBe(false);
  expect(await valeur(request, 'affinement_signature', cleSig(u))).toBe(0);
  expect(await valeur(request, 'recherche_mois', u)).toBe(1);
});

test('à quota 0 : une relance gratuite fonctionne, une nouvelle signature est refusée (quota_epuise)', async ({ request, context }) => {
  const u = await sub(context);
  await search(request, FIGARO);
  await cmd(request, { set: { portee: 'recherche_mois', cle: u, valeur: 5 } });
  const gratuite = await search(request, FIGARO_SURFACE);
  expect(gratuite.status).toBe(201);
  expect(gratuite.body.gratuite).toBe(true);
  expect(gratuite.body.recherchesRestantes).toBe(0);
  const nouvelle = await search(request, { ...FIGARO, consoEp: 178 });
  expect(nouvelle.status).toBe(429);
  expect(nouvelle.body.code).toBe('quota_epuise');
  expect(await valeur(request, 'recherche_mois', u)).toBe(5);
});

test('le mois suivant : le marqueur n’existe plus, la relance est décomptée dans le nouveau mois', async ({ request, context }) => {
  const u = await sub(context);
  await cmd(request, { clock: '2026-12-10T12:00:00Z' });
  await search(request, FIGARO);
  await cmd(request, { clock: '2027-01-05T12:00:00Z' });
  const r = await search(request, FIGARO_SURFACE);
  expect(r.status).toBe(201);
  expect(r.body.gratuite).toBeUndefined();
  expect(r.body.decompte).toBe(true);
  expect(await valeur(request, 'recherche_mois', u)).toBe(1); // compteur de janvier
  expect(await valeur(request, 'recherche_signature', cleSig(u))).toBe(1);
});

test('marqueur ou modification illisible : 503, jamais de passage gratuit, rien n’est décompté', async ({ request, context }) => {
  const u = await sub(context);
  await search(request, FIGARO);
  await cmd(request, { downPortee: 'recherche_signature' });
  const a = await search(request, FIGARO_SURFACE);
  expect(a.status).toBe(503);
  expect(a.body.code).toBe('indisponible');
  await cmd(request, { downPortee: 'affinement_signature' });
  const b = await search(request, FIGARO_SURFACE);
  expect(b.status).toBe(503);
  expect(b.body.code).toBe('indisponible');
  await cmd(request, { downPortee: null });
  expect(await valeur(request, 'recherche_mois', u)).toBe(1);
  expect(await valeur(request, 'affinement_signature', cleSig(u))).toBe(0);
});

test('GET /api/quota avec paramètres : coût et modifications gratuites restantes, lecture seule ; paramètres invalides rejetés', async ({ request, context }) => {
  const u = await sub(context);
  const q = 'conso=177&ges=29&toutMarseille=1';
  const avant = await request.get(`/api/quota?${q}`);
  expect(avant.status()).toBe(200);
  const b0 = await avant.json();
  expect(b0).toMatchObject({ cout: 1, modificationsGratuitesRestantes: 10 });
  expect(b0.recherches).toMatchObject({ restantes: 5 });

  await search(request, FIGARO);
  const apres = await (await request.get(`/api/quota?${q}`)).json();
  expect(apres).toMatchObject({ cout: 0, modificationsGratuitesRestantes: 10 });
  expect(await (await request.get('/api/quota?conso=178&ges=29&toutMarseille=1')).json()).toMatchObject({ cout: 1 });
  expect(await (await request.get('/api/quota?conso=177&ges=29&toutMarseille=1&type=maison')).json()).toMatchObject({ cout: 1 });
  expect(await (await request.get('/api/quota?conso=177&ges=29&communes=13004')).json()).toMatchObject({ cout: 1 });

  // Lecture seule : aucune réservation, aucun remboursement.
  const avantAppels = (await appels(request)).length;
  for (let i = 0; i < 3; i++) await request.get(`/api/quota?${q}`);
  const nouveaux = (await appels(request)).slice(avantAppels);
  expect(nouveaux.every((c) => c.fn === 'lire_compteur')).toBe(true);
  expect(await valeur(request, 'recherche_mois', u)).toBe(1);

  // Sans paramètres : réponse inchangée.
  expect(Object.keys(await (await request.get('/api/quota')).json())).toEqual(['recherches']);

  // Modifications épuisées : coût 1, 0 restante.
  await cmd(request, { set: { portee: 'affinement_signature', cle: cleSig(u), valeur: 10 } });
  expect(await (await request.get(`/api/quota?${q}`)).json()).toMatchObject({ cout: 1, modificationsGratuitesRestantes: 0 });

  for (const invalide of [
    'conso=abc&toutMarseille=1',
    'conso=177', // pas de zone
    'ges=29&toutMarseille=1', // pas de conso
    'conso=177&communes=1234',
    'conso=177&communes=13004,abc',
    'conso=1234567&toutMarseille=1',
    'conso=177&toutMarseille=1&type=villa',
    'conso=177&toutMarseille=1&inconnu=1',
    `conso=177&communes=${Array.from({ length: 40 }, (_, i) => String(13000 + i)).join(',')}`,
  ]) {
    const r = await request.get(`/api/quota?${invalide}`);
    expect(r.status(), invalide).toBe(400);
    expect((await r.json()).code).toBe('validation');
  }
});

test('aucune clé de compteur ne contient de valeur lisible (consommation, GES, zone, type)', async ({ request, context }) => {
  const u = await sub(context);
  await search(request, { ...FIGARO, chercherToutMarseille: true, codesPostaux: ['13004'], typeBien: 'appartement' });
  await search(request, { ...FIGARO, chercherToutMarseille: true, codesPostaux: ['13004'], typeBien: 'appartement', surfaceApprox: 67 });
  const { counters } = (await (await request.get(`${MOCK}/__quota`)).json()) as { counters: Record<string, number> };
  const cles = Object.keys(counters).filter((k) => /^(recherche_signature|affinement_signature)\|/.test(k));
  expect(cles).toHaveLength(2);
  const sig = signatureRecherche({ typeBien: 'appartement', consoEp: 177, emissionGes: 29, codesPostaux: ['13004'], chercherToutMarseille: true });
  for (const k of cles) {
    const [, cle] = k.split('|');
    expect(cle).toBe(`${u}:${sig}`);
    expect(cle.slice(u.length + 1)).toMatch(/^[0-9a-f]{16}$/);
    expect(k).not.toMatch(/13004|appartement|maison|marseille/i);
  }
});

// ------------------------------------------------------------------------------------------------ Interface : quota épuisé

test('accueil à 0 : zone de dépôt grisée et inactive, message dans la carte, « Voir mes recherches », pas de saisie manuelle', async ({ page, request, context }) => {
  const u = await sub(context);
  await cmd(request, { clock: '2026-12-10T12:00:00Z' });
  await cmd(request, { set: { portee: 'recherche_mois', cle: u, valeur: 5 } });
  await page.goto('/');
  const zone = page.getByTestId('capture-dropzone');
  await expect(zone).toHaveAttribute('aria-disabled', 'true');
  await expect(zone).not.toHaveAttribute('tabindex', /.*/);
  await expect(page.getByTestId('home-quota-epuise')).toContainText('Tu as utilisé tes 5 recherches gratuites de ce mois-ci. Elles reviennent le 1er janvier.');
  await expect(page.getByRole('link', { name: 'Voir mes recherches' })).toHaveAttribute('href', '/historique');
  await expect(page.getByTestId('capture-file')).toHaveCount(0);
  await expect(page.getByTestId('capture-pick')).toHaveCount(0);
  await expect(page.getByText('Je saisis les valeurs moi-même')).toHaveCount(0);
  await expect(page.getByTestId('home-quota')).toHaveCount(0);
  // Ni collage ni dépôt : rien ne se passe.
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array([137, 80, 78, 71])], 'a.png', { type: 'image/png' }));
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, cancelable: true }));
  });
  await page.waitForTimeout(700);
  await expect(page.getByTestId('capture-preview-block')).toHaveCount(0);
  await expect(page).toHaveURL(/\/$/);
});

test('« Mes recherches » à 0 : « Nouvelle recherche » grisé avec l’explication ; l’historique reste utilisable', async ({ page, request, context }) => {
  const u = await sub(context);
  await search(request, FIGARO);
  await cmd(request, { set: { portee: 'recherche_mois', cle: u, valeur: 5 } });
  await page.goto('/historique');
  await expect(page.getByRole('heading', { name: 'Mes recherches' })).toBeVisible();
  await expect(page.getByTestId('historique-quota-epuise')).toContainText('Tu as utilisé tes 5 recherches gratuites de ce mois-ci. Elles reviennent le 1er ');
  await expect(page.getByRole('button', { name: 'Nouvelle recherche' })).toBeDisabled();
  await expect(page.getByRole('link', { name: 'Nouvelle recherche' })).toHaveCount(0);
  expect((await request.get('/api/queries/history?limit=10')).status()).toBe(200); // l'historique reste accessible
});

test('écran de confirmation : « modification gratuite » (bouton actif même à 0), nouvelle signature à 0 : message de renouvellement', async ({ page, request, context }) => {
  const u = await sub(context);
  await cmd(request, { clock: '2026-12-10T12:00:00Z' });
  const sig = signatureRecherche({ typeBien: null, consoEp: 161, emissionGes: 24, codesPostaux: ['13004'], chercherToutMarseille: false });
  const seed = async () => {
    await page.goto('/mentions-legales');
    await page.evaluate(
      ([k, d]) => window.sessionStorage.setItem(k as string, JSON.stringify(d)),
      [DRAFT_KEY, { raw: '', parsed: { conso: 161, ges: 24, etage: 4, codePostal: '13004', confidence: 0.5 }, capture: { reliability: { ...REL_OK, codePostal: 'ancre' } } }]
    );
    await page.goto('/recherche');
    await page.waitForURL(/step=recap/);
  };
  // Pas de marqueur : nouvelle recherche, messages habituels.
  await seed();
  await expect(page.getByTestId('quota-recap')).toContainText('Cette recherche utilisera 1 de tes 5 recherches gratuites restantes.');
  await expect(page.getByTestId('quota-gratuit')).toHaveCount(0);

  // Marqueur présent : la relance serait gratuite, même quota à 0.
  await cmd(request, { set: { portee: 'recherche_signature', cle: `${u}:${sig}`, valeur: 1 } });
  await cmd(request, { set: { portee: 'recherche_mois', cle: u, valeur: 5 } });
  await seed();
  await expect(page.getByTestId('quota-gratuit')).toHaveText('Cette modification ne compte pas comme une nouvelle recherche (10 modifications gratuites restantes sur cette recherche).');
  await expect(page.getByRole('button', { name: "C'est bon" })).toBeVisible();
  await expect(page.getByTestId('quota-epuise')).toHaveCount(0);

  // Modifier la consommation (autre signature) : retour au message de renouvellement, bouton remplacé.
  await page.getByTestId('recap-conso').getByRole('textbox').fill('162');
  await expect(page.getByTestId('quota-epuise')).toHaveText('Tu as utilisé tes 5 recherches gratuites de ce mois-ci. Elles reviennent le 1er janvier.');
  await expect(page.getByRole('button', { name: "C'est bon" })).toHaveCount(0);
  await expect(page.getByTestId('quota-gratuit')).toHaveCount(0);
  // Retour à la valeur d'origine : de nouveau gratuit.
  await page.getByTestId('recap-conso').getByRole('textbox').fill('161');
  await expect(page.getByTestId('quota-gratuit')).toBeVisible();
  await expect(page.getByRole('button', { name: "C'est bon" })).toBeVisible();
});

test('quota épuisé : « Modifier la recherche » reste utilisable quand la relance est gratuite', async ({ page, request, context }) => {
  const u = await sub(context);
  const a = await search(request, FIGARO);
  await cmd(request, { set: { portee: 'recherche_mois', cle: u, valeur: 5 } });
  await page.goto(`/recherche?queryId=${a.body.queryId}`);
  await expect(page.getByTestId('edit-search')).toBeVisible();
  await expect(page.getByTestId('quota-gratuit')).toContainText('Cette modification ne compte pas comme une nouvelle recherche (10 modifications gratuites restantes');
  await expect(page.getByRole('button', { name: 'Relancer la recherche' })).toBeEnabled();
});

// ------------------------------------------------------------------------------------------ Adresse normalisée et jetable

test('les alias d’une même adresse partagent le quota mensuel, sous une empreinte ; les autres compteurs restent par compte', async ({ context, request }) => {
  const a = nouvelUtilisateur();
  await signIn(context, a, 'exemple@gmail.com');
  expect((await search(request, FIGARO)).body.recherchesRestantes).toBe(4);
  const b = nouvelUtilisateur();
  await signIn(context, b, 'E.xe.mple+deux@GOOGLEMAIL.com');
  expect((await (await request.get('/api/quota')).json()).recherches.restantes).toBe(4);
  expect((await search(request, FIGARO)).body.recherchesRestantes).toBe(3);

  const cle = empreinteEmail('exemple@gmail.com', 'test-pepper-not-a-real-secret')!;
  expect(await valeur(request, 'recherche_mois', cle)).toBe(2);
  for (const u of [a, b]) {
    expect(await valeur(request, 'recherche_mois', u)).toBe(0);
    expect(await valeur(request, 'recherche_minute', u, 'minute')).toBeLessThanOrEqual(1);
  }
});

test('adresse jetable : 403 « adresse_non_acceptee », rien n’est décompté ; une redirection légitime est acceptée', async ({ context, request }) => {
  const u = nouvelUtilisateur();
  await signIn(context, u, 'exemple@mailinator.com');
  const refus = await search(request, FIGARO);
  expect(refus.status).toBe(403);
  expect(refus.body.code).toBe('adresse_non_acceptee');
  expect(await valeur(request, 'recherche_minute', u, 'minute')).toBe(0);

  await signIn(context, nouvelUtilisateur(), 'exemple@duck.com');
  expect((await search(request, FIGARO)).status).toBe(201);
});

// ------------------------------------------------------------------- Nombre affiché avec une clé par adresse (secret défini)

const nombreAccueil = async (page: Page) => {
  await page.goto('/');
  return page.getByTestId('home-quota').innerText();
};

test('secret défini : le nombre affiché suit la clé de réservation (API, accueil, résultats), remboursement compris', async ({ page, context, request }) => {
  const u = nouvelUtilisateur();
  await signIn(context, u, `${u}@exemple.fr`);
  const restantes = async () => (await (await request.get('/api/quota')).json()).recherches.restantes;

  const { body } = await search(request, FIGARO);
  expect(body.recherchesRestantes).toBe(4);
  expect(await restantes()).toBe(4);
  expect(await nombreAccueil(page)).toContain('4 recherches gratuites');
  await page.goto(`/shortlist/${body.queryId}`);
  await expect(page.getByTestId('quota-restantes')).toContainText('4 recherches gratuites');

  // 0 résultat : remboursé, la valeur affichée ne bouge pas.
  const vide = await search(request, SANS_RESULTAT);
  expect(vide.body.recherchesRestantes).toBe(4);
  expect(await restantes()).toBe(4);
  expect(await nombreAccueil(page)).toContain('4 recherches gratuites');

  // Marqueurs de modification gratuite et affinage : toujours par compte, jamais sous l'empreinte.
  const cle = empreinteEmail(`${u}@exemple.fr`, 'test-pepper-not-a-real-secret')!;
  expect(await valeur(request, 'recherche_mois', cle)).toBe(1);
  expect(await valeur(request, 'recherche_mois', u)).toBe(0);
  expect(await valeur(request, 'recherche_signature', `${u}:${signatureRecherche({ ...FIGARO, typeBien: null })}`)).toBe(1);
  expect(await valeur(request, 'recherche_signature', `${cle}:${signatureRecherche({ ...FIGARO, typeBien: null })}`)).toBe(0);
  expect((await enrich(request, body.queryId)).status).toBe(200);
  expect(await valeur(request, 'affinage_recherche', body.queryId, 'tout')).toBe(1);
  expect(await valeur(request, 'affinage_heure', u, 'heure')).toBe(1);
});

test('secret défini : deux alias d’une même adresse voient le même nombre ; quota épuisé affiché à l’accueil', async ({ page, context, request }) => {
  const a = nouvelUtilisateur();
  await signIn(context, a, 'partage@gmail.com');
  await search(request, FIGARO);
  await signIn(context, nouvelUtilisateur(), 'par.tage+autre@googlemail.com');
  expect((await (await request.get('/api/quota')).json()).recherches.restantes).toBe(4);
  expect(await nombreAccueil(page)).toContain('4 recherches gratuites');

  await cmd(request, { set: { portee: 'recherche_mois', cle: empreinteEmail('partage@gmail.com', 'test-pepper-not-a-real-secret')!, valeur: 5 } });
  await page.goto('/');
  await expect(page.getByTestId('capture-dropzone')).toHaveAttribute('aria-disabled', 'true');
});

test('le compteur mensuel n’est nommé que dans lib/quota-email.ts', () => {
  const fichiers = execFileSync('git', ['ls-files', 'app', 'lib', 'components', 'middleware.ts'], { encoding: 'utf8' }).split('\n').filter(Boolean);
  expect(fichiers.filter((f) => readFileSync(f, 'utf8').includes("'recherche_mois'"))).toEqual(['lib/quota-email.ts']);
});

test('recherche : corps trop gros refusé (413) et liste de codes trop longue (400 générique), rien n’est décompté', async ({ request, context }) => {
  const u = await sub(context);
  const gros = await search(request, { ...FIGARO, notes: 'x'.repeat(40_000) });
  expect(gros.status).toBe(413);
  expect(gros.body.code).toBe('corps_trop_gros');
  const longue = await search(request, { ...FIGARO, chercherToutMarseille: false, codesPostaux: Array(500).fill('13001') });
  expect(longue.status).toBe(400);
  expect(longue.body).toEqual({ error: 'Requête invalide', code: 'validation' });
  expect(await valeur(request, 'recherche_mois', u)).toBe(0);
  const affiner = await request.post('/api/queries/abc/enrich', { data: { candidateId: 'x'.repeat(5000) } });
  expect(affiner.status()).toBe(413);
  const statut = await request.patch('/api/candidates/abc/status', { data: { status: 'ecarte', bourrage: 'x'.repeat(5000) } });
  expect(statut.status()).toBe(413);
});

test('élargissement : la recherche sans résultat est remboursée, l’élargie ne compte que si elle trouve un candidat', async ({ request, context }) => {
  const u = await sub(context);
  const maison = { consoEp: 311, emissionGes: 13, codesPostaux: ['13004'], surfaceApprox: 88, surfaceTolerancePct: 15, typeBien: 'maison' };
  const vide = await search(request, maison);
  expect(vide.body.candidateCount).toBe(0);
  expect(vide.body.decompte).toBe(false);
  expect(await valeur(request, 'recherche_mois', u)).toBe(0);
  // Élargie mais toujours sans résultat : non décomptée.
  const rien = await search(request, { ...maison, typeBien: null, typeElargi: true, consoEp: 9999 });
  expect(rien.body.candidateCount).toBe(0);
  expect(await valeur(request, 'recherche_mois', u)).toBe(0);
  const trouve = await search(request, { ...maison, typeBien: null, typeElargi: true });
  expect(trouve.body.candidateCount).toBeGreaterThan(0);
  expect(trouve.body.decompte).toBe(true);
  expect(await valeur(request, 'recherche_mois', u)).toBe(1);
  // « Modifier la recherche » d'une recherche élargie (surface changée) : modification gratuite, comme avant.
  const modifiee = await search(request, { ...maison, typeBien: null, typeElargi: true, surfaceApprox: 90 });
  expect(modifiee.body.candidateCount).toBeGreaterThan(0);
  expect(modifiee.body.gratuite).toBe(true);
  expect(await valeur(request, 'recherche_mois', u)).toBe(1);
});

// ------------------------------------------------------------------------------------------------ Quota épuisé annoncé dès le début

const MESSAGE_EPUISE = 'Tu as utilisé tes 5 recherches gratuites de ce mois-ci. Elles reviennent le 1er janvier.';
const PNG_1PX = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

/** Recherches du mois : `n` utilisées, à une date fixe (retour le 1er janvier). */
async function utilisees(request: APIRequestContext, u: string, n: number) {
  await cmd(request, { clock: '2026-12-10T12:00:00Z' });
  await cmd(request, { set: { portee: 'recherche_mois', cle: u, valeur: n } });
}
const collerHorsZone = (page: Page) =>
  page.evaluate((b64png) => {
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(b64png), (c) => c.charCodeAt(0))], 'a.png', { type: 'image/png' }));
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, cancelable: true }));
  }, PNG_1PX.toString('base64'));
const pret = (page: Page) =>
  page.waitForFunction(() => {
    const z = document.querySelector('[data-testid=capture-dropzone]');
    return !!z && Object.keys(z).some((k) => k.startsWith('__reactProps'));
  });
/** Le moteur de lecture n'est chargé que si une image est lue. */
function lectures(page: Page): string[] {
  const vues: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/ocr/')) vues.push(r.url());
  });
  return vues;
}

async function accueilInactif(page: Page) {
  await expect(page.getByTestId('home-quota-epuise')).toContainText(MESSAGE_EPUISE);
  await expect(page.getByTestId('home-quota-epuise')).toContainText('modifier gratuitement une recherche déjà décomptée');
  await expect(page.getByTestId('capture-dropzone')).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByTestId('capture-file')).toHaveCount(0);
  await expect(page.getByTestId('capture-pick')).toHaveCount(0);
  await expect(page.getByText('Je saisis les valeurs moi-même')).toHaveCount(0);
  await expect(page.getByTestId('home-quota')).toHaveCount(0);
}

test('quota non épuisé : accueil actif, aucun message sur l’accueil ni sur /recherche', async ({ page, request, context }) => {
  await utilisees(request, await sub(context), 4);
  await page.goto('/');
  await expect(page.getByTestId('capture-file')).toHaveCount(1);
  await expect(page.getByText('Je saisis les valeurs moi-même')).toBeVisible();
  await expect(page.getByTestId('home-quota-epuise')).toHaveCount(0);
  const quota = page.waitForResponse('**/api/quota');
  await page.goto('/recherche');
  await quota;
  await expect(page.getByTestId('type-maison')).toBeVisible();
  await expect(page.getByTestId('recherche-quota-epuise')).toHaveCount(0);
});

for (const [nom, chemin] of [
  ['accès direct', async (page: Page) => void (await page.goto('/recherche'))],
  ['« Essayer maintenant » de l’accueil', async (page: Page) => {
    await page.goto('/');
    await page.getByRole('link', { name: 'Essayer maintenant' }).click();
  }],
  ['bouton de « Comment ça marche »', async (page: Page) => {
    await page.goto('/comment-ca-marche');
    await page.locator('main a[href="/recherche"]').click();
  }],
] as const) {
  test(`quota épuisé, /recherche (${nom}) : annoncé avant toute saisie`, async ({ page, request, context }) => {
    await utilisees(request, await sub(context), 5);
    await chemin(page);
    await expect(page.getByTestId('recherche-quota-epuise')).toContainText(MESSAGE_EPUISE);
    await expect(page.getByTestId('recherche-quota-epuise').getByRole('link', { name: 'Voir mes recherches' })).toHaveAttribute('href', '/historique');
    await expect(page.getByTestId('type-maison')).toBeVisible();
  });
}

test('quota épuisé, accueil : « Nouvelle annonce » depuis les résultats arrive sur la zone inactive', async ({ page, request, context }) => {
  const u = await sub(context);
  const vide = await search(request, SANS_RESULTAT);
  await utilisees(request, u, 5);
  await page.goto(`/shortlist/${vide.body.queryId}`);
  await page.getByRole('link', { name: 'Nouvelle annonce' }).or(page.getByRole('button', { name: 'Nouvelle annonce' })).click();
  await accueilInactif(page);
});

for (const [nom, deposer] of [
  ['collage hors de la zone', collerHorsZone],
  ['collage dans la zone', async (page: Page) => {
    await page.getByTestId('capture-dropzone').evaluate((z, b64png) => {
      const dt = new DataTransfer();
      dt.items.add(new File([Uint8Array.from(atob(b64png), (c) => c.charCodeAt(0))], 'a.png', { type: 'image/png' }));
      z.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    }, PNG_1PX.toString('base64'));
  }],
  ['dépôt', async (page: Page) => {
    await page.getByTestId('capture-dropzone').evaluate((z, b64png) => {
      const dt = new DataTransfer();
      dt.items.add(new File([Uint8Array.from(atob(b64png), (c) => c.charCodeAt(0))], 'a.png', { type: 'image/png' }));
      z.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    }, PNG_1PX.toString('base64'));
  }],
  ['« ou choisis un fichier »', async (page: Page) => {
    await page.getByTestId('capture-file').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: PNG_1PX });
  }],
] as const) {
  test(`quota épuisé pendant que l’accueil est affiché (${nom}) : l’image n’est pas lue, la zone devient inactive`, async ({ page, request, context }) => {
    const u = await sub(context);
    await utilisees(request, u, 4);
    const vues = lectures(page);
    await page.goto('/');
    await pret(page);
    await expect(page.getByTestId('home-quota')).toBeVisible();
    await utilisees(request, u, 5);
    await deposer(page);
    await accueilInactif(page);
    await page.waitForTimeout(1000);
    expect(vues).toEqual([]);
    await expect(page).toHaveURL(/\/$/);
  });
}

test('quota épuisé après coup : le retour sur l’onglet ou par « précédent » met l’accueil à jour', async ({ page, request, context }) => {
  const u = await sub(context);
  await utilisees(request, u, 4);
  await page.goto('/');
  await pret(page);
  await utilisees(request, u, 5);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await accueilInactif(page);

  await utilisees(request, u, 4);
  await page.goto('/');
  await page.getByRole('link', { name: 'Mes recherches' }).first().click();
  await page.waitForURL(/historique/);
  await utilisees(request, u, 5);
  await page.goBack();
  await accueilInactif(page);
});

test('quota épuisé : modification gratuite possible ; résultats, « Garder », « Écarter » et affinage restent utilisables', async ({ page, request, context }) => {
  const u = await sub(context);
  // Horloge figée AVANT la première recherche : sinon elle est datée du jour réel, d'un autre mois que le compteur.
  await utilisees(request, u, 0);
  const a = await search(request, FIGARO);
  await utilisees(request, u, 5);
  await page.goto(`/recherche?queryId=${a.body.queryId}`);
  await expect(page.getByTestId('quota-gratuit')).toBeVisible();
  await expect(page.getByTestId('recherche-quota-epuise')).toHaveCount(0);
  await page.getByRole('button', { name: 'Relancer la recherche' }).click();
  await page.waitForURL(/\/shortlist\//);
  await expect(page.getByTestId('result-card').first()).toBeVisible();
  expect(await valeur(request, 'recherche_mois', u)).toBe(5);
  const carte = page.getByTestId('result-card').first();
  await expect(carte.getByRole('button', { name: 'Garder' })).toBeEnabled();
  await expect(carte.getByRole('button', { name: 'Écarter' })).toBeEnabled();
  await expect(page.getByRole('button', { name: /Affiner avec les données du bâtiment/ })).toBeEnabled();
});

// ------------------------------------------------------------------------------------- Recherche sans compte (route)

// Visiteur : aucun cookie de session. Une « connexion » par test (x-forwarded-for), comme derrière l'hébergeur.
let connexion = 0;
const ip = () => `198.51.100.${++connexion}`;
const visiter = async (request: APIRequestContext, adresse: string, data: Record<string, unknown> = {}, entetes: Record<string, string> = {}) => {
  const res = await request.post('/api/visiteur/recherche', { data: { ...FIGARO, jeton: 'bon', ...data }, headers: { 'x-forwarded-for': adresse, ...entetes } });
  return { status: res.status(), cache: res.headers()['cache-control'], body: await res.json() };
};
const compteurs = async (request: APIRequestContext) => ((await (await request.get(`${MOCK}/__quota`)).json()) as { counters: Record<string, number> }).counters;
const total = async (request: APIRequestContext, portee: string) =>
  Object.entries(await compteurs(request))
    .filter(([k]) => k.startsWith(`${portee}|`))
    .reduce((n, [, v]) => n + v, 0);

test('visiteur : résultats sans session, rien d’enregistré au nom d’un compte, aucune BDNB, aucun champ d’annonce, aucune IP en clair', async ({ context, request }) => {
  await context.clearCookies();
  const adresse = ip();
  const r = await visiter(request, adresse, { listingUrl: 'https://exemple.test/annonce', listingAgence: 'Agence fictive', notes: 'note' });
  expect(r.status).toBe(200);
  expect(r.cache).toBe('no-store');
  expect(r.body.candidates.length).toBeGreaterThan(0);
  expect(r.body.candidates[0]).toMatchObject({ id: 'v1', queryId: 'visiteur', bdnbEnrichedAt: null });
  expect(r.body.query).toMatchObject({ id: 'visiteur', userId: null, listingUrl: null, listingAgence: null, notes: null });
  const tout = await compteurs(request);
  expect(JSON.stringify(tout)).not.toContain(adresse);
  expect(Object.keys(tout).filter((k) => /recherche_mois|recherche_signature|bdnb/.test(k))).toEqual([]);
  expect(await total(request, 'visiteur_resultat')).toBe(1);

  const seconde = await visiter(request, adresse);
  expect(seconde.status).toBe(429);
  expect(seconde.body.code).toBe('visiteur_limite');
});

test('visiteur : 10 adresses au plus, quel que soit le nombre trouvé', async ({ context, request }) => {
  await context.clearCookies();
  const r = await visiter(request, ip(), { consoEp: 3000, emissionGes: 60, surfaceApprox: undefined });
  expect(r.status).toBe(200);
  expect(r.body.candidates).toHaveLength(10);
  expect(new Set(r.body.candidates.map((c: { adresse: string }) => c.adresse)).size).toBe(10);
  expect(r.body.totalAddresses).toBeGreaterThan(1000);
  expect(r.body.truncated.total).toBe(20000);
});

test('visiteur : sans résultat ou ADEME en panne, la recherche est rendue ; après 5 essais, refus', async ({ context, request }) => {
  await context.clearCookies();
  const adresse = ip();
  const essais = [SANS_RESULTAT, ADEME_EN_PANNE, SANS_RESULTAT, ADEME_EN_PANNE, SANS_RESULTAT];
  for (const [i, criteres] of essais.entries()) {
    await cmd(request, { set: { portee: 'visiteur_global', cle: 'minute', granularite: 'minute', valeur: 0 } });
    const r = await visiter(request, adresse, criteres);
    expect([i, r.status]).toEqual([i, criteres === ADEME_EN_PANNE ? 502 : 200]);
    expect(await total(request, 'visiteur_resultat')).toBe(0);
  }
  const trop = await visiter(request, adresse);
  expect(trop.status).toBe(429);
  expect(trop.body.code).toBe('visiteur_limite');
});

test('visiteur : jeton absent, faux ou d’un autre usage, critères invalides, autre origine : refus sans rien consommer', async ({ context, request }) => {
  await context.clearCookies();
  const adresse = ip();
  for (const jeton of [undefined, 'faux', 'connexion']) {
    const r = await visiter(request, adresse, { jeton });
    expect([r.status, r.body.code]).toEqual([403, 'verification']);
  }
  expect((await visiter(request, adresse, { consoEp: 'abc' })).status).toBe(400);
  expect((await visiter(request, adresse, { codesPostaux: ['00000'], chercherToutMarseille: false })).status).toBe(400);
  expect((await visiter(request, adresse, {}, { origin: 'https://autre.exemple.test' })).status).toBe(403);
  expect(Object.keys(await compteurs(request)).filter((k) => k.startsWith('visiteur_'))).toEqual([]);
});

test('visiteur : plafond du jour atteint ou compteurs en panne : refus', async ({ context, request }) => {
  await context.clearCookies();
  await cmd(request, { set: { portee: 'visiteur_global', cle: 'all', granularite: 'jour', valeur: 100 } });
  const plein = await visiter(request, ip());
  expect([plein.status, plein.body.code]).toEqual([503, 'plafond_global']);
  await cmd(request, { down: true });
  const panne = await visiter(request, ip());
  expect([panne.status, panne.body.code]).toEqual([503, 'indisponible']);
  await cmd(request, { down: false });
});

// ------------------------------------------------------------------------------------- Recherche sans compte (vue)

// Script Cloudflare remplacé : un jeton « bon » (accepté par le faux siteverify) à chaque rendu et réinitialisation.
async function preparerVisiteur(page: Page, reponses: { consoEp: number; emissionGes: number } = FIGARO) {
  const rendus: string[] = [];
  await page.exposeFunction('__rendu', (action: string) => void rendus.push(action));
  await page.route(/challenges\.cloudflare\.com\/turnstile\/v0\/api\.js/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/javascript',
      body: `(function () { var o; var donner = function () { setTimeout(function () { o.callback('bon'); }, 0); };
        window.turnstile = { render: function (el, opts) { o = opts; window.__rendu(String(opts.action)); donner(); return 'w'; }, reset: donner, remove: function () {} }; })();`,
    })
  );
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': ip() });
  const answers = {
    typeBien: 'peu-importe',
    conso: String(reponses.consoEp),
    ges: String(reponses.emissionGes),
    chercherToutMarseille: true,
    codesPostaux: [],
    surfaceApprox: '64',
    surfaceTolerancePct: '15',
    listingUrl: 'https://exemple.test/annonce',
    notes: 'note fictive',
  };
  await page.addInitScript((d) => {
    if (!window.sessionStorage.getItem('__pose')) {
      window.sessionStorage.setItem('__pose', '1');
      window.sessionStorage.setItem('ouestcebien:recherche-draft', d);
    }
  }, JSON.stringify({ raw: '', parsed: { confidence: 1 }, resume: { answers } }));
  return rendus;
}

test('vue visiteur : résultats en lecture seule, rien d’enregistré, puis « Créer un compte » garde les réponses', async ({ page, context, request }) => {
  await context.clearCookies();
  const rendus = await preparerVisiteur(page);
  const envois: Array<Record<string, unknown>> = [];
  const interdits: string[] = [];
  page.on('request', (r) => {
    const chemin = new URL(r.url()).pathname;
    if (chemin === '/api/visiteur/recherche') envois.push(r.postDataJSON());
    if (/^\/api\/(queries|candidates)/.test(chemin) && r.method() !== 'GET') interdits.push(chemin);
  });
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto('/recherche');
  await page.getByRole('button', { name: 'Voir les résultats' }).click();
  await expect(page.getByTestId('visiteur-bandeau')).toBeVisible();
  expect(rendus).toContain('recherche');

  const carte = page.getByTestId('result-card').first();
  await expect(carte).toBeVisible();
  await expect(carte.getByRole('button', { name: 'Voir sur la carte' })).toBeVisible();
  for (const nom of ['Garder', 'Écarter', /Affiner avec les données/]) await expect(page.getByRole('button', { name: nom })).toHaveCount(0);
  await expect(page.getByTestId('view-building')).toHaveCount(0);
  await expect(page.getByTestId('quota-restantes')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);

  expect(envois).toHaveLength(1);
  expect(Object.keys(envois[0])).not.toContain('listingUrl');
  expect(Object.keys(envois[0])).not.toContain('notes');
  expect(interdits).toEqual([]);
  expect(await page.evaluate(() => ({ local: window.localStorage.length, brouillon: window.sessionStorage.getItem('ouestcebien:recherche-draft') }))).toEqual({ local: 0, brouillon: null });
  expect(await total(request, 'recherche_mois')).toBe(0);

  await page.getByRole('button', { name: 'Créer un compte' }).click();
  await page.waitForURL(/\/login\?/);
  const brouillon = JSON.parse((await page.evaluate(() => window.sessionStorage.getItem('ouestcebien:recherche-draft')))!);
  expect(brouillon.resume.answers).toMatchObject({ conso: '177', notes: 'note fictive' });
});

const boutonResultats = (page: Page) => page.getByRole('button', { name: 'Voir les résultats' });

/** Refus pour aujourd'hui : message, plus de bouton de recherche, « Créer un compte » en bouton principal. */
async function refusAffiche(page: Page, message: string) {
  await expect(page.getByTestId('visiteur-refus')).toContainText(message);
  await expect(boutonResultats(page)).toHaveCount(0);
  await expect(page.locator('button[type="submit"]')).toHaveCount(0);
  await expect(page.getByTestId('captcha-widget')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Créer un compte' })).toHaveClass(/bg-primary/);
}

function envoisVisiteur(page: Page) {
  const envois: string[] = [];
  page.on('request', (r) => new URL(r.url()).pathname === '/api/visiteur/recherche' && envois.push(r.url()));
  return envois;
}

const DEJA = "La recherche sans compte d'aujourd'hui a déjà été utilisée depuis cette connexion.";

test('vue visiteur : après une recherche réussie, « Créer un compte » remplace le bouton : aucun envoi voué au refus, même après rechargement', async ({ page, context, request }) => {
  await context.clearCookies();
  await preparerVisiteur(page);
  const envois = envoisVisiteur(page);
  await page.setViewportSize({ width: 360, height: 780 });
  const sansDebordement = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await page.goto('/');
  await page.locator('a[href="/recherche"]').last().click();
  await boutonResultats(page).click();
  await expect(page.getByTestId('visiteur-apres')).toContainText('Pour lancer une autre recherche, crée un compte gratuit.');

  await page.getByRole('button', { name: 'Modifier la recherche' }).first().click();
  await refusAffiche(page, DEJA);
  await sansDebordement();
  // Modification et « Entrée » : rien ne part.
  await page.locator('summary').click();
  const champ = page.locator('details input').first();
  await champ.fill('70');
  await champ.press('Enter');
  // Passage par l’accueil puis retour au dernier écran.
  await page.goBack();
  await expect(page.getByTestId('capture-dropzone')).toBeVisible();
  await page.goForward();
  await refusAffiche(page, DEJA);
  expect(envois).toHaveLength(1);

  // Rechargement (la mémoire de la page est perdue) : le serveur l'annonce, sur le dernier écran comme avant la saisie.
  const essais = await total(request, 'visiteur_essai');
  await page.reload();
  await page.goto('/recherche?step=details');
  await refusAffiche(page, DEJA);
  await page.goto('/recherche?step=conso');
  await expect(page.getByTestId('visiteur-refus-annonce')).toContainText(DEJA);
  await sansDebordement();
  expect(await total(request, 'visiteur_essai')).toBe(essais);
  expect(envois).toHaveLength(1);

  await page.goto('/recherche?step=details');
  await page.getByRole('button', { name: 'Créer un compte' }).click();
  await page.waitForURL(/\/login\?/);
  await expect(page.getByTestId('login-message')).toContainText('créer ton compte gratuit');
  await sansDebordement();
});

test('vue visiteur : recherche sans résultat : rendue, le bouton reste ; au dernier essai du jour, « Créer un compte »', async ({ page, context, request }) => {
  await context.clearCookies();
  await preparerVisiteur(page, SANS_RESULTAT);
  await page.goto('/recherche');
  for (let i = 1; i <= 5; i++) {
    await cmd(request, { set: { portee: 'visiteur_global', cle: 'minute', granularite: 'minute', valeur: 0 } });
    await boutonResultats(page).click();
    await expect(page.getByTestId('visiteur-bandeau')).toBeVisible();
    await expect(page.getByTestId('visiteur-apres')).toHaveCount(i < 5 ? 0 : 1);
    await page.getByRole('button', { name: 'Modifier la recherche' }).first().click();
    if (i < 5) await expect(boutonResultats(page)).toBeEnabled();
  }
  await refusAffiche(page, "Trop d'essais aujourd'hui");
});

test('vue visiteur : plafond du jour : annoncé au chargement, sans bouton de recherche', async ({ page, context, request }) => {
  await context.clearCookies();
  await preparerVisiteur(page);
  const envois = envoisVisiteur(page);
  await cmd(request, { set: { portee: 'visiteur_global', cle: 'all', granularite: 'jour', valeur: 100 } });
  await page.goto('/recherche');
  await refusAffiche(page, 'La recherche sans compte a atteint sa limite du jour.');
  expect(envois).toHaveLength(0);
});

test('vue visiteur : trop d’essais : plus de bouton, « Créer un compte »', async ({ page, context }) => {
  await context.clearCookies();
  await preparerVisiteur(page);
  await page.route('**/api/visiteur/recherche', (route) =>
    route.fulfill({ status: 429, contentType: 'application/json', body: JSON.stringify({ code: 'visiteur_limite', error: "Trop d'essais aujourd'hui sans compte. Crée un compte pour continuer." }) })
  );
  await page.goto('/recherche');
  await boutonResultats(page).click();
  await refusAffiche(page, "Trop d'essais aujourd'hui");
});

test('vue visiteur : erreur passagère (vérification, réseau, service) : le bouton reste et un nouvel essai aboutit', async ({ page, context }) => {
  await context.clearCookies();
  await preparerVisiteur(page);
  const reponses = [
    { status: 403, body: { code: 'verification', error: 'Vérification refusée.' } },
    null, // réseau coupé
    { status: 502, body: { code: 'indisponible', error: 'Recherche momentanément indisponible.' } },
  ];
  await page.route('**/api/visiteur/recherche', (route) => {
    if (reponses.length === 0) return route.continue();
    const r = reponses.shift();
    return r ? route.fulfill({ status: r.status, contentType: 'application/json', body: JSON.stringify(r.body) }) : route.abort('failed');
  });
  await page.goto('/recherche');
  for (let i = 0; i < 3; i++) {
    const fin = (url: string) => url.endsWith('/api/visiteur/recherche');
    const reponse = i === 1 ? page.waitForEvent('requestfailed', (r) => fin(r.url())) : page.waitForResponse((r) => fin(r.url()));
    await boutonResultats(page).click();
    await reponse;
    await expect(boutonResultats(page)).toBeEnabled();
    await expect(page.getByTestId('visiteur-refus')).toHaveCount(0);
  }
  await boutonResultats(page).click();
  await expect(page.getByTestId('result-card').first()).toBeVisible();
});

test('vue visiteur : un compte connecté garde le parcours habituel (pas de vérification, recherche enregistrée)', async ({ page }) => {
  const rendus = await preparerVisiteur(page);
  await page.goto('/recherche');
  await page.getByRole('button', { name: 'Voir les résultats' }).click();
  await page.waitForURL(/\/shortlist\//);
  await expect(page.getByTestId('result-card').first().getByRole('button', { name: 'Garder' })).toBeVisible();
  expect(rendus).toEqual([]);
});

const PAGES_ANNONCE = ['/', '/comment-ca-marche', '/confidentialite', '/cgu'];

test('essai sans compte ouvert : annoncé sur l’accueil et « Comment ça marche », décrit dans la confidentialité et les CGU', async ({ page, context }) => {
  await context.clearCookies();
  await page.setViewportSize({ width: 360, height: 780 });
  const attendus = [
    "Essaie sans compte : une recherche par jour et par connexion, qui n'est pas enregistrée.",
    "Sans compte, tu peux essayer une recherche par jour et par connexion : 10 adresses au plus. Ta recherche n'est pas enregistrée.",
    'dès que la page de recherche s\'affiche',
    '1 recherche par jour (heure de Paris) et par connexion à Internet, dans la limite de 5 essais par jour',
  ];
  for (const [i, chemin] of PAGES_ANNONCE.entries()) {
    await page.goto(chemin);
    await expect(page.locator('main')).toContainText(attendus[i]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), chemin).toBeLessThanOrEqual(360);
  }
});
