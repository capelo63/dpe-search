import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';

// Nombre de recherches restantes affiché SANS secret d'adresse (serveur du port 3921, clé par compte). Le cas avec secret est
// dans tests/quotas.spec.ts. Faux backend, données synthétiques.

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');

async function signIn(page: Page, sub: string) {
  const exp = Math.floor(Date.now() / 1000) + 86400;
  const jwt = [b64({ alg: 'HS256', typ: 'JWT' }), b64({ sub, aud: 'authenticated', role: 'authenticated', exp }), 'sig'].join('.');
  const session = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 86400, expires_at: exp, user: { id: 'u1', aud: 'authenticated', email: 'test@example.com' } };
  await page.context().addCookies([{ name: 'sb-127-auth-token', value: 'base64-' + b64(session), url: 'http://localhost:3921' }]);
}

const FIGARO = { consoEp: 177, emissionGes: 29, chercherToutMarseille: true, codesPostaux: [], surfaceApprox: 64, surfaceTolerancePct: 15 };

test('secret absent : API et accueil suivent le décompte, et un remboursement ne le change pas', async ({ page }) => {
  await signIn(page, `u-${randomUUID()}`);
  const quota = async () => (await (await page.request.get('/api/quota')).json()).recherches as { restantes: number; limite: number };
  const lancer = async (data: object) => {
    let res = await page.request.post('/api/queries', { data });
    for (let i = 0; i < 3 && res.status() === 404; i++) {
      await page.waitForTimeout(1500); // première compilation (next dev)
      res = await page.request.post('/api/queries', { data });
    }
    expect(res.status()).toBe(201);
    return res.json();
  };
  const accueil = async () => {
    await page.goto('/');
    return page.getByTestId('home-quota').innerText();
  };

  const { limite } = await quota();
  expect((await lancer(FIGARO)).recherchesRestantes).toBe(limite - 1);
  expect((await quota()).restantes).toBe(limite - 1);
  expect(await accueil()).toContain(`${limite - 1} recherches gratuites`);

  expect((await lancer({ consoEp: 9999, emissionGes: 1, chercherToutMarseille: true, codesPostaux: [] })).recherchesRestantes).toBe(limite - 1);
  expect((await quota()).restantes).toBe(limite - 1);
  expect(await accueil()).toContain(`${limite - 1} recherches gratuites`);
});
