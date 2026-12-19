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

async function signIn(context: BrowserContext, sub: string) {
  const exp = Math.floor(Date.now() / 1000) + 86400;
  const jwt = [b64({ alg: 'HS256', typ: 'JWT' }), b64({ sub, aud: 'authenticated', role: 'authenticated', exp }), 'sig'].join('.');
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

test('6 recherches simultanées avec 5 de quota : 5 passent, 1 est refusée', async ({ request, context }) => {
  const u = await sub(context);
  const reponses = await Promise.all(Array.from({ length: 6 }, () => search(request, FIGARO)));
  expect(reponses.filter((r) => r.status === 201)).toHaveLength(5);
  const refusees = reponses.filter((r) => r.status !== 201);
  expect(refusees).toHaveLength(1);
  expect(refusees[0].status).toBe(429);
  expect(await valeur(request, 'recherche_mois', u)).toBe(5);
});

test('quota mensuel seul (limite de débit mise de côté) : 4 envois simultanés avec 2 restantes → 2 passent, 2 « quota_epuise »', async ({ request, context }) => {
  const u = await sub(context);
  await cmd(request, { set: { portee: 'recherche_mois', cle: u, valeur: 3 } });
  const reponses = await Promise.all(Array.from({ length: 4 }, () => search(request, FIGARO)));
  expect(reponses.filter((r) => r.status === 201)).toHaveLength(2);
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
  await expect(page.getByTestId('home-quota')).toHaveText('Tu as utilisé tes 5 recherches gratuites. Elles reviennent le 1er janvier.');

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
  await expect(page.getByTestId('quota-epuise')).toHaveText('Tu as utilisé tes 5 recherches gratuites. Elles reviennent le 1er janvier.');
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
  expect((await search(request, FIGARO)).status).toBe(429);
});
