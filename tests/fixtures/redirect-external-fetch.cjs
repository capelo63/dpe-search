// Préchargé (NODE_OPTIONS=--require) par le serveur Next de test "résultats"
// (cf. playwright.config.ts) : redirige les appels sortants ADEME et BDNB du
// serveur vers le faux backend local (tests/fixtures/mock-backend.cjs). Aucun
// appel réseau réel : les tests restent déterministes.
const MOCK = `http://127.0.0.1:${process.env.MOCK_PORT || 4010}`;
const realFetch = globalThis.fetch;
globalThis.fetch = function patchedFetch(input, init) {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return realFetch(input, init);
  }
  if (url.hostname === 'data.ademe.fr' && url.pathname.endsWith('/metric_agg')) return realFetch(`${MOCK}/ademe-metric${url.search}`, init);
  if (url.hostname === 'data.ademe.fr') return realFetch(`${MOCK}/ademe${url.search}`, init);
  if (url.hostname === 'api-adresse.data.gouv.fr') return realFetch(`${MOCK}/ban${url.search}`, init);
  if (url.hostname === 'api.bdnb.io') return realFetch(`${MOCK}/bdnb${url.search}`, init);
  if (url.hostname === 'challenges.cloudflare.com') return realFetch(`${MOCK}/turnstile`, init);
  if (url.hostname === 'api.brevo.com') return realFetch(`${MOCK}/brevo`, init);
  return realFetch(input, init);
};
