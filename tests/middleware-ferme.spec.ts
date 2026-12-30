import { test, expect } from '@playwright/test';
import { shouldFailClosed, isPublicPath } from '../lib/public-paths';

// Sans configuration Supabase, le middleware refuse les chemins non publics (hors `next dev`).
test.describe('middleware sans configuration Supabase', () => {
  const publics = ['/', '/login', '/contact', '/api/contact', '/api/communes', '/mentions-legales', '/confidentialite', '/cgu', '/comment-ca-marche', '/robots.txt', '/recherche'];
  const prives = ['/historique', '/biens', '/shortlist/abc', '/api/queries', '/api/queries/abc/enrich', '/api/queries/history', '/api/candidates/abc/status'];

  test('production et preview : chemins non publics refusés', () => {
    for (const p of prives) expect(shouldFailClosed('production', p), p).toBe(true);
  });
  test('production et preview : chemins publics accessibles', () => {
    for (const p of publics) expect(shouldFailClosed('production', p), p).toBe(false);
  });
  test('/recherche?queryId= (recherche enregistrée) est refusé', () => {
    expect(shouldFailClosed('production', '/recherche', '?queryId=abc')).toBe(true);
  });
  test('développement local : rien n’est refusé', () => {
    for (const p of [...publics, ...prives]) expect(shouldFailClosed('development', p), p).toBe(false);
  });
  test('la liste des chemins publics est inchangée par ce contrôle', () => {
    expect(isPublicPath('/api/contact')).toBe(true);
    expect(isPublicPath('/api/queries')).toBe(false);
  });
});
