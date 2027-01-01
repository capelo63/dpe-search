import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// Pages légales (texte source : « Pages légales — Where is le bien ? »). Serveur sans NEXT_PUBLIC_INDEXING_ENABLED :
// noindex. Aucun crochet, aucune section « Points à confirmer », aucun passage dépendant d'une valeur inconnue
// (date de publication, nom commercial, médiateur, offre payante : lib/legal.ts).

const PAGES = [
  ['/mentions-legales', 'Mentions légales'],
  ['/confidentialite', 'Politique de confidentialité'],
  ['/cgu', "Conditions générales d'utilisation"],
] as const;

const SOURCES = "Données : ADEME (base des DPE), Base de Données Nationale des Bâtiments (BDNB) - Millésime 2026-02.b - CSTB, La Poste, Base officielle des codes postaux (Licence Ouverte 2.0), © IGN (fond de carte).";

const bodyText = (page: Page) => page.getByTestId('legal-page').innerText();

for (const [path, title] of PAGES) {
  test(`${path} : accessible, titre, sommaire dont chaque ancre mène à une section, noindex`, async ({ page }) => {
    const res = await page.goto(path);
    expect(res?.status()).toBe(200);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
    await expect(page).toHaveTitle(`${title} — Where is le bien ?`);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    const toc = page.getByRole('navigation', { name: 'Sommaire' });
    const hrefs = await toc.getByRole('link').evaluateAll((els) => els.map((e) => e.getAttribute('href') ?? ''));
    expect(hrefs.length).toBeGreaterThanOrEqual(6);
    for (const h of hrefs) {
      expect(h).toMatch(/^#/);
      await expect(page.locator(h), h).toHaveCount(1);
      await expect(page.locator(`${h} h2`), h).toHaveCount(1);
    }
    expect(await page.getByRole('heading', { level: 2 }).count()).toBe(hrefs.length);
  });

  test(`${path} : aucun « [ » ni « ] », aucune section « Points à confirmer », aucun passage non confirmé`, async ({ page }) => {
    await page.goto(path);
    const text = await page.locator('body').innerText();
    expect(text).not.toMatch(/[[\]]/);
    for (const forbidden of [
      'Points à confirmer',
      'à confirmer',
      'à valider',
      'à vérifier',
      'premier jet',
      'avis juridique',
      'INPI',
      'Nom commercial',
      'Dernière mise à jour', // date de publication inconnue
      'Stripe',
      'Chasseur',
      'Découverte',
      'Offres',
      'médiateur',
      'abonnement',
      '24 mois', // suppression automatique des comptes inactifs : drapeau désactivé
      'préavis',
      'depuis le site', // suppression du compte : sur demande par e-mail uniquement
    ]) {
      expect(text, `« ${forbidden} » ne doit pas être affiché`).not.toContain(forbidden);
    }
    // Le HTML servi non plus (texte caché, commentaires de rendu).
    const html = await page.content();
    expect(html).not.toContain('Points à confirmer');
  });

  test(`${path} : lisible sur mobile (390 px), sans défilement horizontal de la page`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    const small = await page.getByRole('navigation', { name: 'Sommaire' }).getByRole('link').evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().height < 44).length);
    expect(small, 'cibles tactiles du sommaire ≥ 44 px').toBe(0);
  });
}

test('mentions légales : valeurs connues renseignées, nom commercial omis', async ({ page }) => {
  await page.goto('/mentions-legales');
  const text = await bodyText(page);
  expect(text).toContain('TVA non applicable, art. 293 B du CGI');
  expect(text).toContain('contact@whereislebien.fr');
  expect(text).toContain('Millésime 2026-02.b');
  expect(text).toContain('région de Paris (France)');
  expect(text).toContain('SIREN : 502 057 615');
  expect(text).toContain('est édité par Nicaise Beausoleil, entrepreneur individuel (EI).');
  expect(text).toContain('Nom : Nicaise Beausoleil, entrepreneur individuel (EI)');
  await expect(page.getByRole('link', { name: 'contact@whereislebien.fr' }).first()).toHaveAttribute('href', 'mailto:contact@whereislebien.fr');
});

test('confidentialité : tableau sans paiement ni quota, cookies de session seuls, IGN parmi les destinataires, durées sans les 24 mois', async ({ page }) => {
  await page.goto('/confidentialite');
  const text = await bodyText(page);
  expect(text).toContain('Responsable du traitement : Nicaise Beausoleil, entrepreneur individuel (EI) (coordonnées dans les mentions légales).');
  expect(text).not.toContain('Données de paiement');
  expect(text).toContain('Calculer les résultats, afficher ton historique « Mes recherches »');
  expect(text).toContain('Aucun outil de mesure d\'audience ni aucun cookie publicitaire n\'est utilisé.');
  expect(text).toContain('uniquement des cookies strictement nécessaires : la session de connexion. Ils ne nécessitent pas de consentement.');
  expect(text).toContain('Le brouillon de recherche est gardé dans le stockage de ton navigateur');
  expect(text).toContain('ils sont aussi placés dans l\'adresse de la page de connexion et dans le lien envoyé par e-mail');
  expect(text).not.toContain('n\'est pas envoyé à nos serveurs');
  expect(text).not.toContain('et le brouillon de recherche');
  expect(text).toContain("IGN (Géoplateforme, data.geopf.fr) : fond de carte. Il reçoit l'adresse IP de ton navigateur quand la carte se charge.");
  expect(text).toContain('région de Paris (France)');
  // Durées de conservation : le reste est gardé.
  expect(text).toContain("Compte, recherches et choix : tant que le compte existe, puis effacement dans un délai d'un mois après la demande de suppression.");
  expect(text).toContain('Journaux techniques : selon la durée proposée par l\'hébergeur, au plus 12 mois.');
  await expect(page.getByRole('table')).toBeVisible();
  await expect(page.getByRole('row')).toHaveCount(6); // en-tête + 4 lignes
});

test('CGU : numérotation continue sans « Offres », responsabilité sans offre payante, litiges sans médiateur', async ({ page }) => {
  await page.goto('/cgu');
  const titres = await page.getByRole('heading', { level: 2 }).allInnerTexts();
  expect(titres).toEqual([
    '1. Le service',
    '2. Recherches gratuites',
    "3. Un outil d'aide, pas une certitude",
    '4. Usage autorisé',
    '5. Compte',
    "6. Import d'une capture d'écran",
    '7. Disponibilité et modifications',
    '8. Responsabilité',
    '9. Données personnelles',
    '10. Droit applicable et litiges',
  ]);
  const text = await bodyText(page);
  expect(text).toContain('limitée aux dommages directs, dans la mesure permise par la loi.');
  expect(text).toContain('Le consommateur peut saisir les tribunaux compétents.');
  expect(text).toContain("Tu peux demander la suppression de ton compte et de tes données en écrivant à contact@whereislebien.fr ; nous y donnons suite dans un délai d'un mois.");
  expect(text).toContain('En créant un compte ou en utilisant le service, tu acceptes ces conditions.');
  expect(text).toContain('5 recherches gratuites par mois civil'); // CGU alignées sur le quota appliqué par le serveur
  expect(text).toContain('ne compte pas comme une nouvelle recherche, dans la limite de 10 par recherche et par mois');
});

test('/conditions-utilisation (ancienne adresse) renvoie vers /cgu', async ({ page }) => {
  await page.goto('/conditions-utilisation');
  await page.waitForURL((u) => u.pathname === '/cgu');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText("Conditions générales d'utilisation");
});

test('pied de page : liens légaux et mention des sources sur toutes les pages du site (accueil, connexion, comment ça marche, pages légales)', async ({ page }) => {
  for (const path of ['/', '/login', '/comment-ca-marche', '/mentions-legales', '/confidentialite', '/cgu', '/contact']) {
    await page.goto(path);
    const nav = page.getByRole('navigation', { name: 'Liens du pied de page' });
    await expect(nav.getByRole('link', { name: 'Mentions légales' }), path).toHaveAttribute('href', '/mentions-legales');
    await expect(nav.getByRole('link', { name: 'Politique de confidentialité' }), path).toHaveAttribute('href', '/confidentialite');
    await expect(nav.getByRole('link', { name: 'CGU' }), path).toHaveAttribute('href', '/cgu');
    await expect(page.getByTestId('sources-notice'), path).toHaveText(SOURCES);
  }
});

test('connexion : « En continuant, tu acceptes les CGU et la politique de confidentialité » avec les deux liens', async ({ page }) => {
  await page.goto('/login');
  const notice = page.getByTestId('accept-notice');
  await expect(notice).toHaveText('En continuant, tu acceptes les CGU et la politique de confidentialité.');
  await expect(notice.getByRole('link', { name: 'CGU' })).toHaveAttribute('href', '/cgu');
  await expect(notice.getByRole('link', { name: 'politique de confidentialité' })).toHaveAttribute('href', '/confidentialite');
});

test('aucun outil d’audience ni script tiers : aucune requête vers un autre domaine que les services du site, scripts de la même origine', async ({ page }) => {
  const external: string[] = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (!['localhost', '127.0.0.1'].includes(u.hostname)) external.push(u.hostname);
  });
  for (const path of ['/', '/login', '/comment-ca-marche', '/mentions-legales', '/confidentialite', '/cgu']) await page.goto(path);
  expect(external.filter((h) => !/ademe|bdnb|geopf|supabase/.test(h)), 'requêtes externes inattendues').toEqual([]);
  const scripts = await page.locator('script[src]').evaluateAll((els) => els.map((e) => e.getAttribute('src') ?? ''));
  expect(scripts.filter((s) => /^https?:\/\//.test(s))).toEqual([]);
  const cookies = (await page.context().cookies()).map((c) => c.name);
  expect(cookies.filter((n) => !/^sb-/.test(n))).toEqual([]); // seuls les cookies de session de connexion (Supabase)
});

test('confidentialité et CGU : l’image reste sur l’appareil, seuls des noms de communes (texte) sont envoyés pour vérification', async ({ page }) => {
  await page.goto('/confidentialite');
  const t = (await page.locator('[data-testid=legal-page]').innerText()).replace(/\s+/g, ' ');
  expect(t).toContain("L'image d'une capture d'écran importée ne quitte jamais ton appareil");
  expect(t).toContain('Seuls des noms de communes lus sur la capture (du texte, jamais l\'image) sont envoyés à notre serveur');
  expect(t).toContain('ne sont pas enregistrés par l\'application');
  expect(t).not.toContain('Les captures d\'écran importées ne quittent jamais');
  await page.goto('/cgu');
  const c = (await page.locator('[data-testid=legal-page]').innerText()).replace(/\s+/g, ' ');
  expect(c).toContain('seuls des noms de communes lus (du texte) sont transmis à notre serveur pour vérification');
});

test('/api/communes?verify= : aucune journalisation des valeurs', async () => {
  const src = readFileSync('app/api/communes/route.ts', 'utf8') as string;
  expect(src).not.toMatch(/console\.|logger|log\(/);
});

test('confidentialité : rubrique « Formulaire de contact » (données, finalité, base légale, destinataires, conservation, droits) et Brevo pour le formulaire', async ({ page }) => {
  await page.goto('/confidentialite');
  const section = page.locator('#formulaire-contact');
  await expect(section.getByRole('heading', { level: 2 })).toHaveText('Formulaire de contact');
  const text = await section.innerText();
  expect(text).toContain('Données : ton adresse e-mail et le contenu de ton message');
  expect(text).toContain('Aucun message n\'est enregistré dans la base de l\'application : il part par e-mail.');
  expect(text).toContain('Finalité : te répondre.');
  expect(text).toContain('Base légale : notre intérêt légitime à répondre aux demandes qui nous sont adressées.');
  expect(text).toContain('Destinataires : la boîte contact@whereislebien.fr et notre prestataire d\'envoi d\'e-mails, Brevo.');
  expect(text).toContain('Conservation : jusqu\'à 12 mois après la dernière réponse.');
  expect(text).toContain('Droits : voir « Tes droits » ci-dessous.');
  expect(text).toContain('ton adresse IP sert uniquement à limiter le nombre d\'envois par heure');
  const all = await bodyText(page);
  expect(all).toContain('Brevo (France) : envoi des e-mails de connexion et des messages du formulaire de contact.');
  expect(all).toContain('Messages du formulaire de contact : jusqu\'à 12 mois après la dernière réponse.');
  await expect(page.getByRole('navigation', { name: 'Sommaire' }).getByRole('link', { name: 'Formulaire de contact' })).toHaveAttribute('href', '#formulaire-contact');
});

test('confidentialité : les services qui reçoivent une partie de la recherche, avec les données et le moment', async ({ page }) => {
  await page.goto('/confidentialite');
  const section = page.locator('#destinataires');
  for (const [nom, recu, quand] of [
    ['ADEME', 'les codes postaux ou les codes des communes', 'à chaque recherche que tu lances'],
    ['CSTB', 'les identifiants des adresses et des bâtiments trouvés', '« Voir le bâtiment »'],
    ['Base Adresse Nationale', 'un code postal', 'aucune adresse n\'a de position connue'],
    ['Google', 'la position de l\'adresse et l\'adresse IP de ton navigateur', 'seulement si tu cliques sur « Street View »'],
    ['Pappers Immobilier', 'la position de l\'adresse et l\'adresse IP de ton navigateur', 'seulement si tu cliques sur « Pappers »'],
  ]) {
    const entree = section.getByRole('listitem').filter({ hasText: nom });
    await expect(entree).toContainText(`Reçoit : ${recu}`);
    await expect(entree).toContainText('Quand :');
    await expect(entree).toContainText(quand);
  }
});

test('aucune offre payante annoncée sur les pages publiques', async ({ page }) => {
  for (const chemin of ['/', '/comment-ca-marche', '/cgu', '/confidentialite', '/mentions-legales']) {
    await page.goto(chemin);
    await expect(page.locator('body'), chemin).not.toContainText(/9,90|résiliable|sans limite|abonnement/i);
  }
});
