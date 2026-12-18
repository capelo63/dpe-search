import { test, expect } from '@playwright/test';
import { POST } from '../app/api/contact/route';
import { resetIpLimit } from '../lib/contact-guard';
import { parisDateTime } from '../lib/contact-mail';
import { CONTACT_DAILY_CAP, CONTACT_IP_LIMIT, CONTACT_MESSAGE_MAX, CONTACT_MIN_FILL_MS, CONTACT_SUBJECTS } from '../lib/contact';

// Route POST /api/contact appelée directement, avec un fetch simulé : faux Brevo et faux compteur Supabase
// (table dpe_contact_envoi). Aucun envoi réel, aucun appel réseau.

type World = {
  count: number;
  brevoStatus: number;
  brevoThrows: boolean;
  counterStatus: number;
  insertStatus: number;
  counterBody: string;
  db: { method: string; path: string; query: string; headers: Record<string, string> }[];
  noContentRange: boolean;
  brevoCalls: { headers: Record<string, string>; body: Record<string, unknown> }[];
  inserts: string[];
};

const realFetch = globalThis.fetch;
const env = { ...process.env };
let world: World;
let seq = 0;

function install(over: Partial<World> = {}) {
  world = { count: 0, brevoStatus: 201, brevoThrows: false, counterStatus: 200, insertStatus: 201, counterBody: '{"message":"down"}', db: [], noContentRange: false, brevoCalls: [], inserts: [], ...over };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname === 'api.brevo.com') {
      if (world.brevoThrows) throw new TypeError('fetch failed');
      world.brevoCalls.push({ headers: Object.fromEntries(new Headers(init?.headers).entries()), body: JSON.parse(String(init?.body)) });
      return new Response('{"code":"x","message":"secret-echo"}', { status: world.brevoStatus });
    }
    if (url.pathname.startsWith('/rest/v1/')) {
      world.db.push({ method: init?.method ?? 'GET', path: url.pathname, query: url.search, headers: Object.fromEntries(new Headers(init?.headers).entries()) });
    }
    if (url.pathname.endsWith('/rest/v1/dpe_contact_envoi')) {
      if (init?.method === 'POST') {
        world.inserts.push(String(init.body));
        return new Response(null, { status: world.insertStatus });
      }
      if (world.counterStatus !== 200) return new Response(world.counterBody, { status: world.counterStatus });
      if (world.noContentRange) return new Response('[]', { status: 200 });
      return new Response('[]', { status: world.count ? 206 : 200, headers: { 'content-range': world.count ? `0-0/${world.count}` : '*/0' } });
    }
    throw new Error(`appel réseau inattendu : ${url.href}`);
  }) as typeof fetch;
}

test.beforeEach(() => {
  process.env.BREVO_API_KEY = 'test-key';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://supabase.test';
  delete process.env.BREVO_SENDER_EMAIL;
  resetIpLimit();
  install();
});
test.afterAll(() => {
  globalThis.fetch = realFetch;
  process.env = env;
});

const form = (over: Record<string, unknown> = {}) => ({
  email: 'lecteur@example.test',
  subject: 'Question',
  message: 'Bonjour, une question sur les résultats.',
  website: '',
  shownAt: Date.now() - (CONTACT_MIN_FILL_MS + 1000),
  ...over,
});
const post = (body: unknown, ip = `10.0.0.${++seq}`) =>
  POST(new Request('http://localhost/api/contact', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify(body) }));
const json = async (r: Response) => (await r.json()) as Record<string, unknown>;

test('envoi : un seul courrier Brevo, vers la boîte de contact, e-mail de l’utilisateur en Reply-To, clé dans l’en-tête, texte et HTML', async () => {
  const res = await post(form({ subject: 'Mes données personnelles' }));
  expect(res.status).toBe(200);
  expect(await json(res)).toEqual({ ok: true });
  expect(world.brevoCalls).toHaveLength(1);
  const { headers, body } = world.brevoCalls[0];
  expect(headers['api-key']).toBe('test-key');
  expect(body.to).toEqual([{ email: 'contact@whereislebien.fr' }]);
  expect(body.replyTo).toEqual({ email: 'lecteur@example.test' });
  expect((body.sender as { email: string }).email).toBe('contact@whereislebien.fr');
  expect(body.subject).toBe('[Contact] Mes données personnelles');
  expect(String(body.textContent)).toContain('Bonjour, une question sur les résultats.');
  expect(typeof body.htmlContent).toBe('string');
});

test('BREVO_SENDER_EMAIL : expéditeur configurable', async () => {
  process.env.BREVO_SENDER_EMAIL = 'noreply@whereislebien.fr';
  await post(form());
  expect((world.brevoCalls[0].body.sender as { email: string }).email).toBe('noreply@whereislebien.fr');
});

test('aucune interprétation HTML : <script> et guillemets du message, du sujet envoyé et de l’e-mail sont échappés dans la version HTML ; la version texte garde le texte tel quel', async () => {
  const msg = `<script>alert("x")</script> <b>gras</b> & 'simple' "double" <img src=x onerror=y>`;
  expect((await post(form({ message: msg }))).status).toBe(200);
  const { body } = world.brevoCalls[0];
  const html = String(body.htmlContent);
  expect(html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &lt;b&gt;gras&lt;/b&gt; &amp; &#39;simple&#39; &quot;double&quot; &lt;img src=x onerror=y&gt;');
  expect(html).not.toContain('<script');
  expect(html).not.toContain('<b>gras');
  expect(html).not.toContain('<img');
  expect(String(body.textContent)).toContain(msg); // texte brut : jamais interprété par un lecteur de courrier
});

test('e-mail du visiteur échappé dans le HTML (lien mailto et texte) ; il ne peut ajouter ni en-tête ni attribut', async () => {
  // Adresses valides mais aux caractères sensibles : « & » et « = » sont permis, « " < > » ne le sont pas (refusées par la validation).
  expect((await post(form({ email: 'a&b=c@example.test' }))).status).toBe(200);
  const html = String(world.brevoCalls[0].body.htmlContent);
  expect(html).toContain('<a href="mailto:a&amp;b=c@example.test"');
  expect(html).toContain('>a&amp;b=c@example.test</a>');
  expect(html).not.toContain('a&b=c');
  for (const email of ['x@y.test"onmouseover="z', 'x@y.test\r\nBcc: v@w.test', '<b>@y.test', 'x@y.test>']) {
    expect((await post(form({ email }))).status, email).toBe(400);
  }
  expect(world.brevoCalls).toHaveLength(1);
  expect(world.brevoCalls[0].body.replyTo).toEqual({ email: 'a&b=c@example.test' });
});

test('courrier : deux versions (HTML et texte), objet « [Contact] <sujet> », blocs libellés, aide à la réponse, Reply-To inchangé', async () => {
  expect((await post(form({ email: 'lecteur@example.test', subject: 'Problème technique', message: 'Bonjour,\nla carte ne s’affiche pas.' }))).status).toBe(200);
  const { body } = world.brevoCalls[0];
  expect(body.subject).toBe('[Contact] Problème technique');
  expect(body.replyTo).toEqual({ email: 'lecteur@example.test' });
  expect(body.to).toEqual([{ email: 'contact@whereislebien.fr' }]);
  const html = String(body.htmlContent);
  const text = String(body.textContent);
  expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
  for (const v of [html, text]) {
    expect(v).toContain('Nouveau message depuis le formulaire de contact de Where is le bien ?');
    expect(v).toContain('Réponds directement à cet e-mail : ta réponse partira vers le visiteur.');
    expect(v).toContain('Problème technique');
    expect(v).toContain('lecteur@example.test');
  }
  for (const label of ['Sujet', 'E-mail du visiteur', 'Date et heure (Paris)', 'Message']) expect(html).toContain(`>${label}</p>`);
  expect(html).toContain('<a href="mailto:lecteur@example.test"');
  expect(html).toContain('max-width:600px'); // une seule colonne, lisible sur mobile
  expect(text).toMatch(/Date et heure \(Paris\) : .+ \d{4} à \d{2}:\d{2}/);
  // Rien de plus que ce qui était déjà envoyé : ni adresse IP, ni autre donnée.
  expect(html).not.toContain('10.0.0.');
  expect(text).not.toContain('10.0.0.');
});

test('retours à la ligne du message conservés : <br> dans le HTML, sauts de ligne dans le texte (\\r\\n normalisés)', async () => {
  expect((await post(form({ message: 'ligne 1\r\nligne 2\n\nligne 4 <i>x</i>' }))).status).toBe(200);
  const { body } = world.brevoCalls[0];
  expect(String(body.htmlContent)).toContain('ligne 1<br>ligne 2<br><br>ligne 4 &lt;i&gt;x&lt;/i&gt;');
  expect(String(body.textContent)).toContain('Message :\nligne 1\nligne 2\n\nligne 4 <i>x</i>\n');
});

test('date et heure à Paris : heure d’hiver (UTC+1) et d’été (UTC+2)', () => {
  expect(parisDateTime(new Date('2026-12-18T13:30:00Z'))).toBe('vendredi 18 décembre 2026 à 14:30');
  expect(parisDateTime(new Date('2026-07-01T10:00:00Z'))).toBe('mercredi 1 juillet 2026 à 12:00');
});

test('le courrier ne contient que ce qui était déjà envoyé (sujet, e-mail, message, date) : pas d’IP, pas d’en-têtes de la requête', async () => {
  await post(form({ message: 'bonjour' }), '203.0.113.77');
  const all = JSON.stringify(world.brevoCalls[0].body);
  expect(all).not.toContain('203.0.113.77');
});

test('en-têtes : un saut de ligne dans les champs ne peut pas injecter d’en-tête (sujet figé par la liste, e-mail validé)', async () => {
  expect((await post(form({ email: 'a@b.test\nBcc: x@y.test' }))).status).toBe(400);
  expect((await post(form({ subject: 'Question\nBcc: x@y.test' }))).status).toBe(400);
  expect(world.brevoCalls).toHaveLength(0);
});

test('compteur : l’envoi réussi enregistre une ligne vide (la date est posée par la base), sans e-mail ni message', async () => {
  await post(form({ email: 'secret@example.test', message: 'contenu-confidentiel-xyz' }));
  expect(world.inserts).toEqual(['{}']);
});

test('champ piège rempli : réponse « envoyé » pour ne rien apprendre au robot, mais aucun envoi, aucun compteur', async () => {
  const res = await post(form({ website: 'http://spam.test' }));
  expect(res.status).toBe(200);
  expect(await json(res)).toEqual({ ok: true });
  expect(world.brevoCalls).toHaveLength(0);
  expect(world.inserts).toHaveLength(0);
});

test('délai minimum de 3 s : trop rapide, absent ou dans le futur → refusé ; juste après 3 s → accepté', async () => {
  for (const shownAt of [Date.now() - 500, Date.now() + 60_000, undefined, 'abc']) {
    const res = await post(form({ shownAt }));
    expect(res.status, String(shownAt)).toBe(400);
    expect((await json(res)).error).toBe('too_fast');
  }
  expect(world.brevoCalls).toHaveLength(0);
  expect((await post(form({ shownAt: Date.now() - (CONTACT_MIN_FILL_MS + 50) }))).status).toBe(200);
});

test('validation : e-mail (vide, sans @, trop long), sujet hors liste, message vide ou de plus de 2 000 caractères', async () => {
  const cases: [Record<string, unknown>, string][] = [
    [{ email: '' }, 'email'],
    [{ email: 'pas-un-email' }, 'email'],
    [{ email: 'a@b' }, 'email'],
    [{ email: `${'a'.repeat(250)}@example.test` }, 'email'],
    [{ subject: 'Spam' }, 'subject'],
    [{ subject: undefined }, 'subject'],
    [{ message: '' }, 'message'],
    [{ message: '   \n  ' }, 'message'],
    [{ message: 'x'.repeat(CONTACT_MESSAGE_MAX + 1) }, 'message'],
    [{ message: 42 }, 'message'],
  ];
  for (const [over, field] of cases) {
    const res = await post(form(over));
    const body = await json(res);
    expect(res.status, JSON.stringify(over).slice(0, 60)).toBe(400);
    expect(body.error).toBe('invalid');
    expect(Object.keys(body.fields as object)).toContain(field);
  }
  expect(world.brevoCalls).toHaveLength(0);
});

test('validation : 2 000 caractères pile acceptés (un emoji compte pour un) ; sujets de la liste tous acceptés ; aucun nom requis', async () => {
  expect((await post(form({ message: 'x'.repeat(CONTACT_MESSAGE_MAX) }))).status).toBe(200);
  expect((await post(form({ message: '😀'.repeat(CONTACT_MESSAGE_MAX) }))).status).toBe(200);
  expect((await post(form({ message: '😀'.repeat(CONTACT_MESSAGE_MAX + 1) }))).status).toBe(400);
  for (const subject of CONTACT_SUBJECTS) expect((await post(form({ subject }))).status, subject).toBe(200);
  expect(CONTACT_SUBJECTS).toEqual(['Question', 'Problème technique', 'Mes données personnelles', 'Autre']);
});

test('corps illisible ou non JSON : 400, rien d’envoyé', async () => {
  const res = await POST(new Request('http://localhost/api/contact', { method: 'POST', body: 'pas du json' }));
  expect(res.status).toBe(400);
  expect(world.brevoCalls).toHaveLength(0);
});

test('limite par adresse IP : 5 envois par heure, le 6e est refusé ; une autre adresse n’est pas touchée', async () => {
  for (let i = 0; i < CONTACT_IP_LIMIT; i++) expect((await post(form(), '203.0.113.9')).status, `envoi ${i + 1}`).toBe(200);
  const sixieme = await post(form(), '203.0.113.9');
  expect(sixieme.status).toBe(429);
  expect((await json(sixieme)).error).toBe('rate_limited');
  expect(world.brevoCalls).toHaveLength(CONTACT_IP_LIMIT);
  expect((await post(form(), '203.0.113.10')).status).toBe(200);
});

test('limite par adresse IP : seules les tentatives valides comptent ; un robot (piège) ou une saisie invalide n’épuise pas la limite', async () => {
  for (let i = 0; i < 8; i++) await post(form({ email: 'x' }), '203.0.113.20');
  for (let i = 0; i < 8; i++) await post(form({ website: 'spam' }), '203.0.113.20');
  expect((await post(form(), '203.0.113.20')).status).toBe(200);
});

test('plafond global : 29 envois dans les 24 h → accepté ; 30 → refusé avec un message qui renvoie à l’adresse e-mail, rien d’envoyé', async () => {
  install({ count: CONTACT_DAILY_CAP - 1 });
  expect((await post(form())).status).toBe(200);
  install({ count: CONTACT_DAILY_CAP });
  const res = await post(form());
  const body = await json(res);
  expect(res.status).toBe(429);
  expect(body.error).toBe('daily_cap');
  expect(String(body.message)).toContain('contact@whereislebien.fr');
  expect(world.brevoCalls).toHaveLength(0);
  expect(world.inserts).toHaveLength(0);
});

test('compteur illisible (base en panne) : envoi refusé (échec fermé), message vers l’adresse e-mail', async () => {
  install({ counterStatus: 500 });
  const res = await post(form());
  expect(res.status).toBe(503);
  expect(String((await json(res)).message)).toContain('contact@whereislebien.fr');
  expect(world.brevoCalls).toHaveLength(0);
});

test('service non configuré (BREVO_API_KEY ou clé service absente) : 503 clair, aucun appel sortant', async () => {
  delete process.env.BREVO_API_KEY;
  let res = await post(form());
  expect(res.status).toBe(503);
  expect((await json(res)).error).toBe('unavailable');
  process.env.BREVO_API_KEY = 'test-key';
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  res = await post(form());
  expect(res.status).toBe(503);
  expect(world.brevoCalls).toHaveLength(0);
});

test('Brevo en erreur (5xx, 401) ou injoignable : 502 avec invitation à écrire à l’adresse, aucune ligne de compteur', async () => {
  for (const over of [{ brevoStatus: 500 }, { brevoStatus: 401 }, { brevoThrows: true }]) {
    install(over);
    const res = await post(form());
    const body = await json(res);
    expect(res.status, JSON.stringify(over)).toBe(502);
    expect(body.error).toBe('send_failed');
    expect(String(body.message)).toContain('contact@whereislebien.fr');
    expect(world.inserts).toHaveLength(0);
  }
});

test('compteur impossible à mettre à jour après un envoi réussi : le message est parti, réponse « envoyé »', async () => {
  install({ insertStatus: 500 });
  const res = await post(form());
  expect(res.status).toBe(200);
  expect(world.brevoCalls).toHaveLength(1);
});

test('journaux : ni le message ni l’adresse e-mail ne sont jamais écrits (succès, refus, erreur Brevo, piège, plafond)', async () => {
  const logged: string[] = [];
  const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => {
    const orig = console[m];
    console[m] = (...args: unknown[]) => void logged.push(args.map((a) => (a instanceof Error ? `${a.message}\n${a.stack}` : typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
    return () => void (console[m] = orig);
  });
  try {
    const secret = { email: 'confidentiel-9f3a@example.test', message: 'MESSAGE-CONFIDENTIEL-9f3a' };
    await post(form(secret)); // succès
    await post(form({ ...secret, website: 'x' })); // piège
    await post(form({ ...secret, shownAt: Date.now() })); // trop rapide
    await post(form({ ...secret, subject: 'nope' })); // invalide
    install({ brevoStatus: 500 });
    await post(form(secret)); // erreur Brevo (le corps de réponse « secret-echo » ne doit pas fuiter non plus)
    install({ count: CONTACT_DAILY_CAP });
    await post(form(secret)); // plafond
    install({ counterStatus: 500 });
    await post(form(secret)); // compteur en panne
    install({ brevoThrows: true });
    await post(form(secret)); // réseau
    delete process.env.BREVO_API_KEY;
    await post(form(secret)); // non configuré
    for (let i = 0; i < CONTACT_IP_LIMIT + 1; i++) await post(form(secret), '198.51.100.7'); // limite IP
  } finally {
    spies.forEach((restore) => restore());
  }
  expect(logged.length).toBeGreaterThan(0); // des codes d'erreur sont bien journalisés…
  const all = logged.join('\n');
  for (const forbidden of ['MESSAGE-CONFIDENTIEL-9f3a', 'confidentiel-9f3a', 'secret-echo', 'test-key', 'service-key', '198.51.100.7']) expect(all).not.toContain(forbidden); // …mais jamais le contenu
});

// --- Diagnostic du compteur (503 « compteur d'envois illisible » en preview) ---
const PGRST = JSON.stringify({ code: 'PGRST205', details: null, hint: "Perhaps you meant the table 'public.dpe_search_query'", message: "Could not find the table 'public.dpe_contact_envoi' in the schema cache" });

async function capture(fn: () => Promise<unknown>): Promise<string> {
  const logged: string[] = [];
  const orig = { warn: console.warn, error: console.error, log: console.log, info: console.info };
  console.warn = console.error = console.log = console.info = (...a: unknown[]) => void logged.push(a.map(String).join(' '));
  try {
    await fn();
  } finally {
    Object.assign(console, orig);
  }
  return logged.join('\n');
}

test('compteur illisible : le journal donne le statut HTTP, le code, le message et l’indication de Supabase, et la nature de la clé (préfixe et longueur)', async () => {
  const key = `sb_secret_${'a1B2c3D4'.repeat(4)}`;
  process.env.SUPABASE_SERVICE_ROLE_KEY = key;
  install({ counterStatus: 404, counterBody: PGRST });
  const out = await capture(() => post(form()));
  expect(out).toContain('lecture impossible : HTTP 404');
  expect(out).toContain('code PGRST205');
  expect(out).toContain("Could not find the table 'public.dpe_contact_envoi' in the schema cache");
  expect(out).toContain("Perhaps you meant the table 'public.dpe_search_query'");
  expect(out).toContain(`clé sb_secret_…, ${key.length} caractères`);
  expect(out).toContain("compteur d'envois illisible : envoi refusé"); // le message de la route est conservé
  expect(out).not.toContain(key);
});

test('nature de la clé : sb_secret_, eyJ (JWT), sb_publishable_, inconnu ; la valeur n’est jamais écrite, même si Supabase la renvoie dans son message', async () => {
  const cases: [string, string][] = [
    [`sb_secret_${'x'.repeat(30)}`, 'sb_secret_…'],
    [`eyJhbGciOiJIUzI1NiJ9.${'p'.repeat(40)}.${'s'.repeat(20)}`, 'eyJ…'],
    [`sb_publishable_${'y'.repeat(20)}`, 'sb_publishable_…'],
    ['une-autre-forme-de-cle-123456', 'inconnu…'],
  ];
  for (const [key, label] of cases) {
    process.env.SUPABASE_SERVICE_ROLE_KEY = key;
    install({ counterStatus: 401, counterBody: JSON.stringify({ message: `Invalid API key ${key}`, hint: `essayé avec ${key}`, code: '401' }) });
    const out = await capture(() => post(form()));
    expect(out, label).toContain(`clé ${label}, ${key.length} caractères`);
    expect(out, label).toContain('HTTP 401');
    expect(out, label).not.toContain(key);
    expect(out, label).toContain('[clé]'); // la valeur renvoyée par le serveur est masquée
  }
});

test('compteur injoignable (réseau) : échec journalisé sans contenu, 503', async () => {
  install();
  const realInner = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).includes('/rest/v1/')) throw new TypeError('fetch failed');
    return realInner(input, init);
  }) as typeof fetch;
  const res = { status: 0 };
  const out = await capture(async () => void (res.status = (await post(form({ message: 'MSG-RESEAU-77', email: 'reseau-77@example.test' }))).status));
  expect(res.status).toBe(503);
  expect(out).toContain('lecture impossible');
  expect(out).toContain('fetch failed');
  expect(out).not.toContain('MSG-RESEAU-77');
  expect(out).not.toContain('reseau-77@example.test');
});

test('échec d’écriture du compteur : journalisé de la même façon (statut, code, nature de la clé), l’envoi reste réussi', async () => {
  install({ insertStatus: 403 });
  const res = { status: 0 };
  const out = await capture(async () => void (res.status = (await post(form({ message: 'MSG-ECRITURE-88' }))).status));
  expect(res.status).toBe(200);
  expect(out).toContain('écriture impossible : HTTP 403');
  expect(out).toMatch(/clé sb_secret_…|clé inconnu…|clé eyJ…/);
  expect(out).not.toContain('MSG-ECRITURE-88');
});

test('requête de comptage : appel REST direct, apikey seule (jamais Authorization), schéma public, table dpe_contact_envoi, une ligne demandée, total exact', async () => {
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_0123456789abcdef';
  install({ count: 3 });
  expect((await post(form())).status).toBe(200);
  const [read, write] = world.db;
  expect(read.method).toBe('GET');
  expect(read.path).toBe('/rest/v1/dpe_contact_envoi');
  expect(read.query).toMatch(/^\?select=envoye_le&envoye_le=gte\.\d{4}-\d{2}-\d{2}T/);
  expect(read.headers['accept-profile']).toBe('public');
  expect(read.headers.prefer).toBe('count=exact');
  expect(read.headers['range-unit']).toBe('items');
  expect(read.headers.range).toBe('0-0');
  expect(read.headers.apikey).toBe('sb_secret_0123456789abcdef');
  expect(read.headers.authorization).toBeUndefined();
  expect(write.method).toBe('POST');
  expect(write.path).toBe('/rest/v1/dpe_contact_envoi');
  expect(write.headers['content-profile']).toBe('public');
  expect(write.headers.prefer).toBe('return=minimal');
  expect(write.headers.apikey).toBe('sb_secret_0123456789abcdef');
  expect(write.headers.authorization).toBeUndefined();
  expect(world.inserts).toEqual(['{}']);
  // Aucun client supabase-js : l'URL est celle de NEXT_PUBLIC_SUPABASE_URL, sans en-tête x-client-info.
  expect(read.headers['x-client-info']).toBeUndefined();
});

test('total lu dans Content-Range : « */0 » (table vide), « 0-0/12 » ; en-tête absent → refus (échec fermé) avec journal', async () => {
  install({ count: 12 });
  expect((await post(form())).status).toBe(200);
  install({ count: 0 });
  expect((await post(form())).status).toBe(200);
  install({ count: 5, noContentRange: true });
  const res = { status: 0 };
  const out = await capture(async () => void (res.status = (await post(form())).status));
  expect(res.status).toBe(503);
  expect(out).toContain('Content-Range absent');
});

test('403 de la passerelle (réponse vide) : journalisé « HTTP 403, code -, message - » avec la nature de la clé, 503, rien d’envoyé', async () => {
  process.env.SUPABASE_SERVICE_ROLE_KEY = `sb_secret_${'k'.repeat(31)}`;
  install({ counterStatus: 403, counterBody: '' });
  const res = { status: 0 };
  const out = await capture(async () => void (res.status = (await post(form({ message: 'MSG-403-55' }))).status));
  expect(res.status).toBe(503);
  expect(out).toContain('lecture impossible : HTTP 403, code -, message « - », indication « - » ; clé sb_secret_…, 41 caractères');
  expect(out).not.toContain('MSG-403-55');
  expect(world.brevoCalls).toHaveLength(0);
});
