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
