import { test, expect } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { empreinteIp, rechercheVisiteurActive, reserverRechercheVisiteur, reseauIp } from '../lib/quota-visiteur';
import { TURNSTILE_VERIFICATION_URL, verifierJetonTurnstile } from '../lib/turnstile-serveur';

// Protections de la recherche sans compte, seules (la route est testée dans quotas.spec.ts). Aucun accès réseau : compteurs et
// Cloudflare sont simulés ici, les secrets sont tirés au hasard.
test.describe.configure({ mode: 'serial' });

const secret = () => randomBytes(32).toString('hex');
const envIp = { VISITEUR_IP_SECRET: secret() };

test('empreinte de l’adresse IP : HMAC, jamais l’adresse ; refus sans secret ou sans adresse lisible', () => {
  const a = empreinteIp('203.0.113.7', envIp)!;
  expect(a).toMatch(/^ip:[0-9a-f]{64}$/);
  expect(a).not.toContain('203.0.113');
  expect(empreinteIp('203.0.113.7', envIp)).toBe(a);
  expect(empreinteIp('203.0.113.8', envIp)).not.toBe(a);
  expect(empreinteIp('203.0.113.7', { VISITEUR_IP_SECRET: secret() })).not.toBe(a);
  for (const env of [{}, { VISITEUR_IP_SECRET: '' }, { VISITEUR_IP_SECRET: 'trop-court' }]) expect(empreinteIp('203.0.113.7', env)).toBeNull();
  for (const ip of ['inconnue', '', '999.1.1.1', 'exemple.fr']) expect(empreinteIp(ip, envIp)).toBeNull();
});

test('IPv6 : une connexion est son préfixe /64 ; IPv4 mappée ramenée à l’IPv4', () => {
  expect(reseauIp('2001:db8:1:2:aaaa:bbbb:cccc:dddd')).toBe('2001:db8:1:2::/64');
  expect(reseauIp('2001:0DB8:0001:0002::1')).toBe('2001:db8:1:2::/64');
  expect(reseauIp('2001:db8::1')).toBe('2001:db8:0:0::/64');
  expect(reseauIp('::1')).toBe('0:0:0:0::/64');
  expect(reseauIp('::ffff:203.0.113.7')).toBe('203.0.113.7');
  expect(reseauIp('2001:db8:1:3::1')).not.toBe(reseauIp('2001:db8:1:2::1'));
});

// Compteurs simulés à la place des fonctions SQL (testées sur un vrai PostgreSQL dans quotas-schema.spec.ts).
const compteurs = new Map<string, number>();
let panne: string | null = null;
const fetchReel = globalThis.fetch;
const envAvant = { url: process.env.NEXT_PUBLIC_SUPABASE_URL, cle: process.env.SUPABASE_SERVICE_ROLE_KEY };

test.beforeAll(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://compteurs.invalid';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'cle-de-test';
  globalThis.fetch = (async (url: string, init: { body: string }) => {
    const a = JSON.parse(init.body) as Record<string, string & number>;
    if (a.p_portee === panne) return new Response('{}', { status: 500 });
    const k = `${a.p_portee}|${a.p_cle}`;
    const v = compteurs.get(k) ?? 0;
    if (url.endsWith('/liberer_compteur')) {
      compteurs.set(k, Math.max(0, v - a.p_delta));
      return Response.json(compteurs.get(k));
    }
    const ok = v + a.p_delta <= a.p_limite;
    if (ok) compteurs.set(k, v + a.p_delta);
    return Response.json([{ ok, valeur: ok ? v + a.p_delta : v, periode: '2026-12-31', renouvellement: '2026-12-31T23:00:00Z', reessayer_dans: 60 }]);
  }) as typeof fetch;
});
test.afterAll(() => {
  globalThis.fetch = fetchReel;
  if (envAvant.url === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  else process.env.NEXT_PUBLIC_SUPABASE_URL = envAvant.url;
  if (envAvant.cle === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  else process.env.SUPABASE_SERVICE_ROLE_KEY = envAvant.cle;
});
test.beforeEach(() => {
  compteurs.clear();
  panne = null;
});

const raison = async (cle: string) => {
  const r = await reserverRechercheVisiteur(cle);
  return r.ok ? 'ok' : r.raison;
};

test('par connexion : 1 recherche avec résultats par jour ; une recherche sans résultat est rendue, dans la limite de 5 essais', async () => {
  expect(await raison('ip:a')).toBe('ok');
  expect(await raison('ip:a')).toBe('recherche');
  expect(await raison('ip:b')).toBe('ok'); // une autre connexion n'est pas touchée

  for (let i = 0; i < 5; i++) {
    compteurs.delete('visiteur_global|minute'); // le plafond par minute est testé à part
    const r = await reserverRechercheVisiteur('ip:c');
    expect(r.ok).toBe(true);
    if (r.ok) await r.rendreResultat();
  }
  expect(await raison('ip:c')).toBe('essais');
});

test('plafond global : 100 par jour ; au-delà, refus et la recherche de la connexion est rendue', async () => {
  compteurs.set('visiteur_global|all', 99);
  expect(await raison('ip:a')).toBe('ok');
  expect(await raison('ip:b')).toBe('plafond');
  expect(compteurs.get('visiteur_resultat|ip:b')).toBe(0);
  expect(compteurs.get('visiteur_global|all')).toBe(100);
});

test('plafond par minute : 5 recherches de visiteurs ; la suivante est refusée sans consommer essai ni recherche', async () => {
  for (const c of ['a', 'b', 'c', 'd', 'e']) expect(await raison(`ip:${c}`)).toBe('ok');
  expect(await raison('ip:f')).toBe('affluence');
  expect(compteurs.get('visiteur_essai|ip:f')).toBe(0);
  expect(compteurs.get('visiteur_resultat|ip:f')).toBe(0);
});

test('désactivée par défaut : seule la valeur « true » active, casse et espaces ignorés', () => {
  expect(rechercheVisiteurActive({})).toBe(false);
  for (const v of ['', ' ', '1', 'false', 'oui', 'tr ue', 'true1']) expect(rechercheVisiteurActive({ RECHERCHE_VISITEUR_ACTIVE: v })).toBe(false);
  for (const v of ['true', 'TRUE', 'True', ' true ', 'true\n']) expect(rechercheVisiteurActive({ RECHERCHE_VISITEUR_ACTIVE: v })).toBe(true);
});

test('compteur illisible : refus', async () => {
  for (const portee of ['visiteur_essai', 'visiteur_resultat', 'visiteur_global']) {
    compteurs.clear();
    panne = portee;
    expect(await raison('ip:a'), portee).toBe('illisible');
    expect(compteurs.get('visiteur_resultat|ip:a') ?? 0, portee).toBe(0);
  }
});

const cloudflare = (reponse: unknown, status = 200) => {
  const appels: { url: string; corps: string }[] = [];
  const fetchFn = (async (url: string, init: { body: URLSearchParams }) => {
    appels.push({ url, corps: init.body.toString() });
    return Response.json(reponse, { status });
  }) as unknown as typeof fetch;
  return { appels, fetchFn };
};
const envTurnstile = { ['TURNSTILE_SECRET_KEY']: secret() };

test('Turnstile : accepté seulement si Cloudflare valide un jeton de la recherche', async () => {
  const bon = cloudflare({ success: true, action: 'recherche' });
  expect(await verifierJetonTurnstile('jeton', { env: envTurnstile, fetchFn: bon.fetchFn })).toBe('ok');
  expect(bon.appels).toHaveLength(1);
  expect(bon.appels[0].url).toBe(TURNSTILE_VERIFICATION_URL);
  expect([...new URLSearchParams(bon.appels[0].corps).keys()].sort()).toEqual(['response', 'secret']); // pas d'adresse IP
  for (const reponse of [{ success: true, action: 'login' }, { success: true }, { success: false, 'error-codes': ['timeout-or-duplicate'] }]) {
    expect(await verifierJetonTurnstile('jeton', { env: envTurnstile, fetchFn: cloudflare(reponse).fetchFn })).toBe('refuse');
  }
});

test('Turnstile : jeton absent ou démesuré refusé sans appel ; secret absent, panne ou réponse illisible : indisponible', async () => {
  const c = cloudflare({ success: true, action: 'recherche' });
  for (const jeton of [undefined, null, '', 12, 'x'.repeat(2049)]) expect(await verifierJetonTurnstile(jeton, { env: envTurnstile, fetchFn: c.fetchFn })).toBe('refuse');
  expect(await verifierJetonTurnstile('jeton', { env: {}, fetchFn: c.fetchFn })).toBe('indisponible');
  expect(c.appels).toHaveLength(0);
  const enPanne = [
    cloudflare({}, 500).fetchFn,
    cloudflare({}).fetchFn,
    cloudflare({ success: false, 'error-codes': ['invalid-input-secret'] }).fetchFn,
    (async () => Promise.reject(new Error('réseau'))) as unknown as typeof fetch,
  ];
  for (const fetchFn of enPanne) expect(await verifierJetonTurnstile('jeton', { env: envTurnstile, fetchFn })).toBe('indisponible');
});

test('route désactivée par défaut (serveur sans la variable) : 404, sans jeton ni compteur', async ({ request }) => {
  const r = await request.post('/api/visiteur/recherche', { data: {} });
  expect(r.status()).toBe(404);
  expect((await r.json()).code).toBe('introuvable');
});

test('essai sans compte fermé : aucune page ne l’annonce ni ne le décrit', async ({ page }) => {
  for (const chemin of ['/', '/comment-ca-marche', '/confidentialite', '/cgu']) {
    await page.goto(chemin);
    const texte = await page.locator('body').innerText();
    expect(texte, chemin).not.toMatch(/sans compte|HMAC|empreinte de ton adresse IP/i);
  }
});
