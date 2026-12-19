import { test, expect } from '@playwright/test';
import { cspHeaderName } from '../lib/csp-mode';

// En-têtes HTTP posés sur toutes les pages (next.config.mjs).
test('en-têtes de sécurité présents sur l’accueil', async ({ request }) => {
  const res = await request.get('/');
  const h = res.headers();
  expect(h['strict-transport-security']).toBe('max-age=31536000; includeSubDomains');
  expect(h['strict-transport-security']).not.toContain('preload');
  expect(h['permissions-policy']).toBe('camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  expect(h['x-content-type-options']).toBe('nosniff');
  expect(h['x-frame-options']).toBe('DENY');
  expect(h['referrer-policy']).toBe('strict-origin-when-cross-origin');
});

test.describe('mode de la CSP selon l’environnement', () => {
  test('production : bloquante', () => {
    expect(cspHeaderName('production', 'production')).toBe('Content-Security-Policy');
    expect(cspHeaderName('production', undefined)).toBe('Content-Security-Policy');
  });
  test('preview : observation seulement', () => {
    expect(cspHeaderName('production', 'preview')).toBe('Content-Security-Policy-Report-Only');
  });
  test('développement : aucune CSP', () => {
    expect(cspHeaderName('development', undefined)).toBeNull();
    expect(cspHeaderName('development', 'preview')).toBeNull();
  });
});

import { buildCsp } from '../lib/csp';

test.describe('contenu de la CSP', () => {
  const directive = (csp: string, name: string) => csp.split('; ').find((d) => d.startsWith(`${name} `)) ?? '';
  const csp = buildCsp('abc123');

  test('worker-src et child-src autorisent blob: (worker de MapLibre) et gardent l’origine, pour l’OCR', () => {
    expect(directive(csp, 'worker-src')).toBe("worker-src 'self' blob:");
    expect(directive(csp, 'child-src')).toBe("child-src 'self' blob:");
  });
  test('carte : tuiles IGN dans img-src et connect-src, styles en ligne, rien d’ouvert à tous', () => {
    expect(directive(csp, 'img-src')).toContain('https://data.geopf.fr');
    expect(directive(csp, 'img-src')).toContain('blob:');
    expect(directive(csp, 'connect-src')).toContain('https://data.geopf.fr');
    expect(directive(csp, 'style-src')).toContain("'unsafe-inline'");
    expect(csp).not.toMatch(/ \*[ ;]|https:(?=[ ;]|$)/);
    expect(directive(csp, 'script-src')).toContain("'nonce-abc123'");
    expect(directive(csp, 'script-src')).not.toContain('blob:');
    expect(csp).toContain("frame-ancestors 'none'");
  });
  test('connexion : challenges.cloudflare.com autorisé en script-src, frame-src et connect-src, nonce conservé, rien d’ouvert à tous', () => {
    const cf = 'https://challenges.cloudflare.com';
    for (const d of ['script-src', 'frame-src', 'connect-src']) expect(directive(csp, d), d).toContain(cf);
    expect(directive(csp, 'script-src')).toContain("'nonce-abc123'");
    expect(directive(csp, 'script-src')).toContain("'strict-dynamic'");
    // Aucune autre directive ne reçoit l'origine, aucune directive n'est ouverte à tous.
    for (const d of csp.split('; ')) if (!/^(script-src|frame-src|connect-src) /.test(d)) expect(d, d).not.toContain(cf);
    expect(csp).not.toMatch(/ \*[ ;]|https:(?=[ ;]|$)|\*\.|http:(?=[ ;]|$)/);
    expect(csp).not.toContain("'unsafe-eval'");
    expect(directive(csp, 'script-src')).not.toContain("'unsafe-inline'");
  });
});
