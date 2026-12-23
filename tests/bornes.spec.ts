import { test, expect } from '@playwright/test';
import { CODES_POSTAUX_LISTE_MAX, CORPS_MAX, NOTES_MAX } from '../lib/bornes';
import { lireCorpsJson } from '../lib/corps-requete';
import { BIG_CITIES } from '../lib/arrondissements';
import { newSearchQuerySchema } from '../types/dpe';

// Bornes de taille des entrées publiques. Données synthétiques.

const base = { consoEp: 100, emissionGes: 1, codesPostaux: ['13004'] };
const valide = (o: Record<string, unknown>) => newSearchQuerySchema.safeParse({ ...base, ...o });

test('valeurs retenues : Paris en entier passe, un code de plus ou trop long est refusé', () => {
  expect(CODES_POSTAUX_LISTE_MAX).toBe(21);
  expect(valide({ codesPostaux: BIG_CITIES.paris.codes }).success).toBe(true);
  for (const codesPostaux of [[...BIG_CITIES.paris.codes, '13001'], ['130040'], [13004], 'abc', null]) {
    const r = valide({ codesPostaux });
    expect(r.success, JSON.stringify(codesPostaux)).toBe(false);
  }
  // Un code de bonne longueur mais faux garde son message propre.
  expect(valide({ codesPostaux: ['abc'] }).error!.issues[0].message).toBe('Code postal à 5 chiffres');
});

test('très grande liste : une seule erreur, vite et sans gonfler la mémoire, sans reprendre l’entrée', () => {
  const grande = Array(1_400_000).fill('SECRET');
  const avant = process.memoryUsage().heapUsed;
  const t0 = performance.now();
  const r = valide({ codesPostaux: grande });
  const ms = performance.now() - t0;
  const mo = (process.memoryUsage().heapUsed - avant) / 1e6;
  console.log(`[bornes] 1 400 000 codes : ${Math.round(ms)} ms, tas +${Math.round(mo)} Mo`);
  expect(r.success).toBe(false);
  expect(r.error!.issues).toHaveLength(1);
  expect(JSON.stringify(r.error!.issues)).not.toContain('SECRET');
  expect(ms).toBeLessThan(1000);
  expect(mo).toBeLessThan(100);
});

test('chaînes bornées : notes, agence, lien, nombres collés', () => {
  expect(valide({ notes: 'a'.repeat(NOTES_MAX) }).success).toBe(true);
  expect(valide({ consoEp: '206 kWh/m²/an EP' }).success).toBe(true);
  for (const o of [{ notes: 'a'.repeat(NOTES_MAX + 1) }, { listingAgence: 'a'.repeat(101) }, { listingUrl: `https://exemple.fr/${'a'.repeat(2048)}` }, { consoEp: '1'.repeat(101) }, { energieFinaleKwh: '1'.repeat(101) }])
    expect(valide(o).success, Object.keys(o)[0]).toBe(false);
});

const requete = (morceaux: string[], entetes: Record<string, string> = {}) => {
  let lus = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(c) {
      if (lus < morceaux.length) c.enqueue(new TextEncoder().encode(morceaux[lus++]));
      else c.close();
    },
  }, { highWaterMark: 0 });
  return { request: new Request('http://x/', { method: 'POST', headers: entetes, body, duplex: 'half' } as RequestInit), lus: () => lus };
};

test('corps : en-tête trop grand refusé sans lecture ; en-tête menteur ou absent : flux plafonné', async () => {
  const annonce = requete(['{}'], { 'content-length': '5000' });
  expect(await lireCorpsJson(annonce.request, 4096)).toEqual({ tropGros: true });
  expect(annonce.lus()).toBe(0);

  for (const entetes of [{ 'content-length': '10' }, {} as Record<string, string>]) {
    const menteur = requete(Array(1000).fill('x'.repeat(1024)), entetes);
    expect(await lireCorpsJson(menteur.request, 4096)).toEqual({ tropGros: true });
    expect(menteur.lus()).toBeLessThanOrEqual(6);
  }
  expect(await lireCorpsJson(requete(['{"a":', '"é"}']).request, 4096)).toEqual({ tropGros: false, json: { a: 'é' } });
  expect(await lireCorpsJson(requete(['pas du JSON']).request, 4096)).toEqual({ tropGros: false, json: null });
  expect(await lireCorpsJson(new Request('http://x/', { method: 'POST' }), 4096)).toEqual({ tropGros: false, json: null });
});

test('routes publiques : 413 générique au-delà de la borne, réponses inchangées en deçà', async ({ request }) => {
  const gros = (n: number) => ({ email: 'exemple@exemple.fr', bourrage: 'x'.repeat(n) });
  const controle = await request.post('/api/connexion/controle', { data: gros(CORPS_MAX.court) });
  expect(controle.status()).toBe(413);
  expect(await controle.json()).toEqual({ error: 'Requête trop volumineuse.', code: 'corps_trop_gros' });
  expect((await request.post('/api/connexion/controle', { data: { email: 'exemple@exemple.fr' } })).status()).toBe(200);
  expect((await request.post('/api/contact', { data: gros(CORPS_MAX.contact) })).status()).toBe(413);
  expect((await request.get(`/api/communes?codes=${'1'.repeat(400)}`)).status()).toBe(400);
});
