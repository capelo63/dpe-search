import { test, expect } from '@playwright/test';
import { isCrossOrigin, needsOriginCheck } from '../lib/request-origin';
import { SUPABASE_COOKIE_OPTIONS } from '../lib/cookie-options';

test.describe('contrôle d’origine (unitaire)', () => {
  test('Origin absent : on laisse passer', () => {
    expect(isCrossOrigin(null, 'whereislebien.fr')).toBe(false);
  });
  test('même hôte (production comme preview) : on laisse passer', () => {
    expect(isCrossOrigin('https://whereislebien.fr', 'whereislebien.fr')).toBe(false);
    expect(isCrossOrigin('https://dpe-search-git-x-equipe.vercel.app', 'dpe-search-git-x-equipe.vercel.app')).toBe(false);
    expect(isCrossOrigin('http://localhost:3000', 'localhost:3000')).toBe(false);
  });
  test('autre hôte, « null » ou valeur illisible : refus', () => {
    expect(isCrossOrigin('https://evil.example', 'whereislebien.fr')).toBe(true);
    expect(isCrossOrigin('null', 'whereislebien.fr')).toBe(true);
    expect(isCrossOrigin('pas une url', 'whereislebien.fr')).toBe(true);
    expect(isCrossOrigin('https://whereislebien.fr', null)).toBe(true);
  });
  test('chemins contrôlés : POST sensibles seulement', () => {
    for (const p of ['/api/queries', '/api/queries/abc/enrich', '/api/candidates/abc/status', '/api/contact', '/logout']) {
      expect(needsOriginCheck('POST', p), p).toBe(true);
    }
    expect(needsOriginCheck('PATCH', '/api/candidates/abc/status')).toBe(true);
    expect(needsOriginCheck('GET', '/api/queries/history')).toBe(false);
    expect(needsOriginCheck('POST', '/api/communes')).toBe(false);
  });
});

test('options des cookies Supabase : lax, chemin /, pas de httpOnly', () => {
  expect(SUPABASE_COOKIE_OPTIONS.sameSite).toBe('lax');
  expect(SUPABASE_COOKIE_OPTIONS.path).toBe('/');
  expect('httpOnly' in SUPABASE_COOKIE_OPTIONS).toBe(false);
});

test.describe('contrôle d’origine (serveur réel)', () => {
  for (const path of ['/api/contact', '/api/queries', '/logout']) {
    test(`${path} : Origin d'un autre hôte → 403`, async ({ request }) => {
      const res = await request.post(path, { headers: { origin: 'https://evil.example' }, data: {} });
      expect(res.status()).toBe(403);
      expect((await res.json()).code).toBe('origine');
    });
    test(`${path} : Origin du même hôte ou absent → pas de 403`, async ({ request, baseURL }) => {
      const same = await request.post(path, { headers: { origin: new URL(baseURL!).origin }, data: {}, maxRedirects: 0 });
      expect(same.status()).not.toBe(403);
      const none = await request.post(path, { data: {}, maxRedirects: 0 });
      expect(none.status()).not.toBe(403);
    });
  }
});
