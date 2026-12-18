import { test, expect } from '@playwright/test';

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
