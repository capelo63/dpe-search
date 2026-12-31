import { test, expect } from '@playwright/test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { apiError, logServerError, API_ERROR_MESSAGES } from '../lib/api-error';

// Les routes API ne renvoient au client que des messages génériques avec un code court ; le détail reste dans les journaux.

test('apiError : message générique et code stable', async () => {
  const res = apiError('indisponible', 500);
  expect(res.status).toBe(500);
  expect(await res.json()).toEqual({ error: API_ERROR_MESSAGES.indisponible, code: 'indisponible' });
  const notFound = apiError('introuvable', 404, 'Recherche introuvable');
  expect(await notFound.json()).toEqual({ error: 'Recherche introuvable', code: 'introuvable' });
  expect(Object.keys(API_ERROR_MESSAGES).sort()).toEqual(['adresse_non_acceptee', 'authentification', 'corps_trop_gros', 'indisponible', 'introuvable', 'limite', 'plafond_global', 'quota_epuise', 'trop_rapide', 'validation', 'verification', 'visiteur_limite']);
  const quota = apiError('quota_epuise', 429, undefined, { renouvellement: '2027-01-01T00:00:00Z' });
  expect(await quota.json()).toEqual({ error: API_ERROR_MESSAGES.quota_epuise, code: 'quota_epuise', renouvellement: '2027-01-01T00:00:00Z' });
  expect(await apiError('trop_rapide', 429, undefined, { reessayerDans: 12 }).json()).toMatchObject({ code: 'trop_rapide', reessayerDans: 12 });
  expect(await apiError('plafond_global', 503, undefined, { renouvellement: 'x' }).json()).toMatchObject({ code: 'plafond_global', renouvellement: 'x' });
});

test('logServerError : le détail va au journal, jamais dans la réponse', async () => {
  const lines: string[] = [];
  const original = console.error;
  console.error = (...a: unknown[]) => void lines.push(a.join(' '));
  try {
    logServerError('api/test', { code: '23505', message: 'duplicate key value violates unique constraint "dpe_candidate_pkey"' });
  } finally {
    console.error = original;
  }
  expect(lines.join('\n')).toContain('23505');
  expect(lines.join('\n')).toContain('dpe_candidate_pkey');
  const body = JSON.stringify(await apiError('indisponible', 500).json());
  expect(body).not.toContain('dpe_candidate_pkey');
});

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? routeFiles(p) : n === 'route.ts' ? [p] : [];
  });
}

test('aucune route API ne renvoie un message interne ni le détail de validation', () => {
  const files = routeFiles(join(process.cwd(), 'app', 'api'));
  expect(files.length).toBeGreaterThan(4);
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    // Un `.message` d'erreur ou un `flatten()` / `issues` passé à NextResponse.json / Response.json ou à apiError.
    const jsonCalls = src.match(/(?:NextResponse|Response)\.json\([\s\S]*?\)\s*[;,)]/g) ?? [];
    for (const call of jsonCalls) {
      expect(call, `${f} : détail interne dans une réponse`).not.toMatch(/\.message\b|flatten\(\)|\.issues\b/);
    }
  }
});

import { logId, sha256Hex, logSnippet } from '../lib/log-id';
import { createHash } from 'node:crypto';

test('journaux : identifiant tronqué (8 premiers caractères du SHA-256), jamais en clair', () => {
  for (const s of ['', 'abc', '75056_1234_00012', 'é'.repeat(100), 'x'.repeat(1000)]) {
    expect(sha256Hex(s)).toBe(createHash('sha256').update(s).digest('hex'));
  }
  const id = '63113_0123_00004';
  expect(logId(id)).toHaveLength(8);
  expect(logId(id)).toBe(createHash('sha256').update(id).digest('hex').slice(0, 8));
  expect(logId(id)).not.toContain('63113');
  expect(logId(null)).toBe('-');
  expect(logSnippet('x'.repeat(500)).length).toBeLessThan(205);
});
