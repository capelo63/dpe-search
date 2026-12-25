import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';

// Écran de résultats (/shortlist/[queryId]) contre un FAUX BACKEND
// (tests/fixtures/mock-backend.cjs : API Supabase en mémoire, ADEME et BDNB
// simulés ; BDNB scriptée par clé et comptée, jamais appelée sans clic). Deux types de scénarios :
//  - fixtures statiques lues directement (étage seul, Boisson) ;
//  - parcours réel POST /api/queries -> page résultats, ADEME simulé avec les
//    vraies valeurs du cas Bien'ici, sans appel BDNB : la recherche aboutit sur
//    l'ADEME seule, critères BDNB « non vérifiés » et bandeau pour les appliquer.
// Le middleware vérifie la session via /auth/v1/user du faux backend ; le
// jeton n'est pas signé (le faux backend ne le contrôle pas).

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');

async function signIn(page: Page, userId = `u-${randomUUID()}`) {
  const exp = Math.floor(Date.now() / 1000) + 86400;
  const jwt = [b64({ alg: 'HS256', typ: 'JWT' }), b64({ sub: userId, aud: 'authenticated', role: 'authenticated', exp }), 'sig'].join('.');
  const session = {
    access_token: jwt,
    refresh_token: 'r',
    token_type: 'bearer',
    expires_in: 86400,
    expires_at: exp,
    user: { id: 'u1', aud: 'authenticated', email: 'test@example.com' },
  };
  // Nom du cookie : sb-<premier label du host Supabase>-auth-token (127.0.0.1 -> "127").
  await page.context().addCookies([{ name: 'sb-127-auth-token', value: 'base64-' + b64(session), url: 'http://localhost:3921' }]);
}

async function createQuery(page: Page, payload: Record<string, unknown>) {
  // Premier appel : la route peut encore être en compilation (dev) -> 404 transitoire.
  let res = await page.request.post('/api/queries', { data: payload });
  for (let i = 0; i < 3 && res.status() === 404; i++) {
    await page.waitForTimeout(1500);
    res = await page.request.post('/api/queries', { data: payload });
  }
  const text = await res.text();
  try {
    return { status: res.status(), body: JSON.parse(text) };
  } catch {
    throw new Error(`POST /api/queries : réponse non JSON (HTTP ${res.status()}) : ${text.slice(0, 600)}`);
  }
}

test.beforeEach(async ({ page }) => {
  await signIn(page);
});

test('cas Bien\'ici (parcours réel, aucun appel BDNB) : 6 cartes, « 2 diagnostics », aucun logement ne correspond', async ({ page }) => {
  const { status, body } = await createQuery(page, {
    consoEp: 148,
    emissionGes: 32,
    etage: 0,
    codesPostaux: ['13004'],
    surfaceApprox: 54.98,
    surfaceTolerancePct: 15,
    dateDpe: '2026-05-19',
    anneeConstruction: 1950,
  });

  // La recherche aboutit sur l'ADEME seule : aucune donnée du bâtiment n'est demandée.
  expect(status).toBe(201);
  expect(body.bdnbFailures).toBeUndefined();
  // 10 lignes ADEME dans la fenêtre de lecture (dont Duclaux et ses voisines du 4e), 2 écartées par la fenêtre de surface
  // (Clemenceau 76,9 m²) : 7 candidats, 6 adresses (Fissiaux : 2 diagnostics, une seule carte).
  expect(body.candidateCount).toBe(7);

  await page.goto(`/shortlist/${body.queryId}`);
  // Duclaux n'a que l'année (1920 contre 1950) de contredite : plafonnée à « Possible », jamais « Peu probable ». Les cinq autres
  // ont la date (et la surface ou l'année) contredite : « Peu probable ». Titre habituel, sous-titre « Marseille 4e · 1 adresse possible ».
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Le bien is in the quartier !');
  const subtitle = page.locator('[data-testid="results-subtitle"]');
  await expect(subtitle).toHaveText('Marseille 4e · 1 adresse possible');

  // Pastilles : toutes les valeurs saisies ; « Rez-de-chaussée » pour l'étage 0.
  const chips = page.locator('main span.rounded-full').filter({ hasNotText: /probable|Possible/ });
  await expect(chips.filter({ hasText: '148 kWh/m²/an' })).toHaveCount(1);
  await expect(chips.filter({ hasText: '32 kg CO₂/m²/an' })).toHaveCount(1);
  await expect(chips.filter({ hasText: /^Rez-de-chaussée$/ })).toHaveCount(1);
  await expect(chips.filter({ hasText: /^55 m²$/ })).toHaveCount(1);
  await expect(chips.filter({ hasText: 'Construit en 1950' })).toHaveCount(1);
  await expect(chips.filter({ hasText: 'DPE du 19/05/2026' })).toHaveCount(1);
  await expect(chips.filter({ hasText: /^13004 Marseille 4e$/ })).toHaveCount(1);

  await expect(page.locator('[data-testid="no-match-notice"]')).toHaveCount(0);

  const cards = page.locator('[data-testid="result-card"]');
  await expect(cards).toHaveCount(6);
  await expect(page.locator('[data-testid="confidence-badge"]')).toHaveCount(6);
  await expect(page.locator('[data-testid="confidence-badge"]').filter({ hasText: 'Peu probable' })).toHaveCount(5);
  await expect(page.locator('[data-testid="confidence-badge"]').nth(0)).toHaveText('Possible'); // Duclaux passe avant les « Peu probable »

  // Les trois adresses d'origine, retrouvées par leur nom (Duclaux et ses voisines du 4e s'y ajoutent, cf. le test « marge de lecture »).
  const roux = cards.filter({ hasText: 'Boulevard de Roux Prolonge' });
  const deiss = cards.filter({ hasText: '14 Rue Edouard Deiss' });
  const fissiaux = cards.filter({ hasText: 'Impasse Fissiaux' });
  // Roux Prolongé : l'année ADEME (1957, 7 ans d'écart) contredit l'année saisie (1950) ; avec la date, 2 contradictions : « Peu probable ».
  await expect(roux).toContainText('année différente : 1957 (DPE)');
  // Surface en trois bandes : Roux Prolongé (4,9 %) « proche » — ni confirmée ni contredite, libellé dédié ;
  // Deiss (10,8 %) et Fissiaux (14,8 %) au-delà de 8 % : contredites.
  await expect(roux).toContainText('surface proche : 52,3 m² dans le DPE');
  await expect(deiss).toContainText('ce logement : 60,9 m²');
  await expect(fissiaux).toContainText('ce logement : 63,1 m²');
  // Tri : à contredits égaux, plus de critères confirmés puis surface la plus proche : Deiss (10,8 %) avant Fissiaux (14,8 %).
  const titres = await cards.locator('p.font-extrabold').allInnerTexts();
  expect(titres.findIndex((t) => t.includes('Deiss'))).toBeLessThan(titres.findIndex((t) => t.includes('Fissiaux')));
  // Titre de carte : ni code postal ni ville (déjà en sous-titre).
  await expect(deiss.locator('p').first()).toHaveText(/^\d\. 14 Rue Edouard Deiss$/);
  await expect(deiss).toContainText('13004 Marseille');
  // Bloc bâtiment : uniquement les valeurs présentes (ici la seule période), alignées à gauche.
  const facts = deiss.locator('[data-testid="building-facts"]');
  await expect(facts.locator('> div')).toHaveCount(1);
  await expect(facts).toContainText('1948-1974');
  await expect(facts).toHaveClass(/text-left/);

  // Les deux DPE de l'Impasse Fissiaux : une seule carte « 2 diagnostics ».
  await expect(fissiaux).toContainText('2 diagnostics');
  await expect(fissiaux).toContainText('2613E0458551H');
  await expect(fissiaux).toContainText('2613E0458515X');
  await expect(fissiaux).toContainText('établi le 17/02/2026');
  await expect(fissiaux).toContainText('63,1 m²');
  await expect(roux).not.toContainText('diagnostics');
  await expect(deiss).not.toContainText('diagnostics');

  // Critères contredits affichés ; étage confirmé ; données du bâtiment non demandées -> non vérifié + bandeau pour les appliquer.
  await expect(fissiaux).toContainText('Contredit');
  await expect(fissiaux).toContainText('Rez-de-chaussée');
  await expect(page.getByTestId('refine-criteria')).toHaveText("Tu as indiqué l'année : applique-la pour affiner.");
  await expect(deiss).toContainText('Non vérifié');

  // La date est corrigeable dans « Affiner les filtres » : quand elle correspond (Impasse Fissiaux), le sous-titre ne la nomme plus.
  await page.locator('summary:has-text("Affiner les filtres")').click();
  await page.locator('input[type="date"]').fill('2026-02-17');
  await expect(subtitle).toHaveText('6 adresses ont le même DPE, mais aucune ne correspond à ton annonce.');
});

test('cas Boisson (non-régression, données BDNB présentes) : « Très probable », rien de contredit', async ({ page }) => {
  await page.goto('/shortlist/q-boisson');
  const cards = page.locator('[data-testid="result-card"]');
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('25 Boulevard Boisson');
  await expect(page.locator('[data-testid="confidence-badge"]')).toHaveText('Très probable');
  await expect(page.locator('[data-testid="no-match-notice"]')).toHaveCount(0);
  await expect(cards.first()).not.toContainText('Contredit');
  await expect(cards.first()).not.toContainText('Non vérifié');
  await expect(cards.first()).toContainText('Surface 86 m² (±2 %)');
  await expect(cards.first()).toContainText('Construit en 1900');
});

test('cas Boisson (parcours réel, aucun appel BDNB) : la recherche aboutit, reste « Très probable », critères BDNB non vérifiés + bandeau pour les appliquer', async ({ page }) => {
  const { status, body } = await createQuery(page, {
    consoEp: 206,
    emissionGes: 8,
    codesPostaux: ['13004'],
    surfaceApprox: 86,
    surfaceTolerancePct: 15,
    nbNiveauMax: 3,
    nbLotsMin: 10,
    nbLotsMax: 15,
    anneeConstruction: 1900,
  });
  expect(status).toBe(201);
  expect(body.bdnbFailures).toBeUndefined();

  await page.goto(`/shortlist/${body.queryId}`);
  const card = page.locator('[data-testid="result-card"]').first();
  await expect(card).toContainText('25 Boulevard Boisson');
  await expect(page.locator('[data-testid="confidence-badge"]')).toHaveText('Très probable'); // la surface (85,9 m²) est confirmée
  await expect(card).toContainText('Non vérifié');
  await expect(card).toContainText('Immeuble de 3 niveaux max');
  await expect(page.getByTestId('refine-criteria')).toHaveText('Tu as indiqué l\'année, le nombre de niveaux et le nombre de lots : applique-les pour affiner.');
  // Un candidat « Très probable » : titre habituel, sous-titre habituel.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Le bien is in the quartier !');
  await expect(page.locator('[data-testid="results-subtitle"]')).toContainText('1 adresse très probable');
});

test('étage seul : indicateur « confirmé » mais le candidat reste « Possible »', async ({ page }) => {
  await page.goto('/shortlist/q-etage-seul');
  const card = page.locator('[data-testid="result-card"]').first();
  // Annonce 0 et DPE 0 : valeur par défaut fréquente, donc non vérifié (jamais « confirmé »), listé parmi les critères non vérifiés.
  await expect(card).toContainText("Rez-de-chaussée dans l'annonce et le DPE (valeur fréquente par défaut)");
  await expect(card).not.toContainText('Rez-de-chaussée confirmé');
  await expect(card.locator('[data-testid="etage-indicator"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="confidence-badge"]')).toHaveText('Possible');
});

test('ancienne recherche (annee_construction_max = 1955) : champ année non prérempli, aucun effet sur la confiance', async ({ page }) => {
  await page.goto('/shortlist/q-ancienne');
  const card = page.locator('[data-testid="result-card"]').first();
  // Si 1955 était lu comme une année ±1 an, le bâtiment de 1900 contredirait et le candidat serait « Peu probable ».
  await expect(page.locator('[data-testid="confidence-badge"]')).toHaveText('Très probable');
  await expect(card).not.toContainText('Contredit');
  await expect(card).not.toContainText('Construit en 1955');
  await expect(page.locator('main span.rounded-full').filter({ hasText: 'Construit en' })).toHaveCount(0);

  await page.goto('/recherche?queryId=q-ancienne&step=details');
  await page.locator('summary:has-text("Ajouter des détails")').click();
  const champ = page.getByLabel('Année de construction (±1 an)');
  await expect(champ).toBeVisible();
  await expect(champ).toHaveValue('');
});

test('« Modifier la recherche » : écran d\'édition complet et prérempli, retour, relance avec une autre surface', async ({ page }) => {
  test.setTimeout(60_000); // première compilation de /recherche en dev
  const { body } = await createQuery(page, {
    consoEp: 148,
    emissionGes: 32,
    etage: 0,
    codesPostaux: ['13004'],
    surfaceApprox: 54.98,
    surfaceTolerancePct: 15,
    dateDpe: '2026-05-19',
    anneeConstruction: 1950,
  });
  const resultsUrl = `/shortlist/${body.queryId}`;
  await page.goto(resultsUrl);
  await expect(page.locator('main span.rounded-full').filter({ hasText: /^55 m²$/ })).toHaveCount(1);

  // Le lien ouvre l'écran d'édition (pas une question isolée), sans barre de progression « Question 1 sur 1 ».
  await page.getByRole('link', { name: 'Modifier la recherche' }).click();
  await page.waitForURL(/step=edition/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Modifier la recherche');
  await expect(page.locator('[role="progressbar"]')).toHaveCount(0);

  // Tous les critères visibles, préremplis, modifiables.
  const edit = page.locator('[data-testid="edit-search"]');
  await expect(edit.getByLabel('Consommation (kWh/m²/an)')).toHaveValue('148');
  await expect(edit.getByLabel('Émissions GES (kg CO₂/m²/an)')).toHaveValue('32');
  await expect(edit.getByLabel('Étage (0 = rez-de-chaussée)')).toHaveValue('0');
  // Lieu : un chip par code postal (libellé issu de la table des communes) ; ancienne recherche : type de bien « Peu importe ».
  await expect(edit.locator('[data-testid="lieu-chip"]')).toHaveCount(1);
  await expect(edit.locator('[data-testid="lieu-chip"]')).toHaveText(/13004 Marseille 4e/);
  await expect(edit.locator('[data-testid="edit-type-bien"] input[type="radio"]').nth(2)).toBeChecked();
  await expect(edit.getByLabel('Surface habitable (m²)')).toHaveValue('55');
  await expect(edit.getByLabel('Tolérance (%)')).toHaveValue('15');
  await expect(edit.getByLabel('Année de construction (±1 an)')).toHaveValue('1950');
  await expect(edit.getByLabel('Date du DPE (facultatif)')).toHaveValue('2026-05-19');
  for (const label of ['Consommation (kWh/m²/an)', 'Étage (0 = rez-de-chaussée)', 'Surface habitable (m²)', 'Année de construction (±1 an)']) {
    await expect(edit.getByLabel(label)).toBeEditable();
  }

  // Retour : revient aux résultats d'origine.
  await page.getByRole('button', { name: 'Retour' }).click();
  await page.waitForURL(`**${resultsUrl}`);
  await page.getByRole('link', { name: 'Modifier la recherche' }).click();
  await page.waitForURL(/step=edition/);

  // Changer la surface (63 m²) et relancer : nouvelle recherche, résultats mis à jour.
  await edit.getByLabel('Surface habitable (m²)').fill('63');
  await page.getByRole('button', { name: 'Relancer la recherche' }).click();
  await page.waitForURL(/\/shortlist\//);
  expect(page.url()).not.toContain(body.queryId); // une nouvelle recherche ; l'ancienne reste dans l'historique
  await expect(page.locator('main span.rounded-full').filter({ hasText: /^63 m²$/ })).toHaveCount(1);
  await expect(page.locator('main span.rounded-full').filter({ hasText: /^55 m²$/ })).toHaveCount(0);
  // Fenêtre 63 ±15 % : Roux Prolongé (52,3 m²) et Duclaux (51,2 m²) sortent, Impasse Fissiaux (63,1 m²) a maintenant la
  // bonne surface ; Deiss (60,9) et les voisines du 4e (54,9 et 60,1 m²) restent.
  const cards = page.locator('[data-testid="result-card"]');
  await expect(cards).toHaveCount(4);
  // La voisine à 60,1 m² (4,6 % : surface « proche ») a la date du 19/05 confirmée : « Très probable » par la date seule.
  await expect(page.locator('[data-testid="results-subtitle"]')).toHaveText('Marseille 4e · 1 adresse très probable');
  await expect(cards.filter({ hasText: 'Rue Voisine Basse' }).locator('[data-testid="confidence-badge"]')).toHaveText('Très probable');
  await expect(cards.filter({ hasText: 'Impasse Fissiaux' })).toContainText('Surface 63 m² (±2 %)');

  // L'ancienne recherche est toujours consultable.
  await page.goto(resultsUrl);
  await expect(page.locator('main span.rounded-full').filter({ hasText: /^55 m²$/ })).toHaveCount(1);
});

// Cas SeLoger : conso 172, GES 26, surface 50 m², tout Marseille. Le faux ADEME se comporte comme le vrai :
// une clause d'étage vide les résultats. L'étage saisi (5) ne doit rien éliminer.
const SELOGER = {
  consoEp: 172,
  emissionGes: 26,
  chercherToutMarseille: true,
  codesPostaux: [],
  surfaceApprox: 50,
  surfaceTolerancePct: 15,
};

test('cas SeLoger : avec « Étage 5 » les candidats restent (même résultat que sans étage), indicateur « différent » / « non renseigné »', async ({ page }) => {
  const sans = await createQuery(page, SELOGER);
  expect(sans.status).toBe(201);
  expect(sans.body.candidateCount).toBe(6); // 3 exacts + 171,6 et 171,5 (arrondis à 172) + 172,6 (tronqué à 172) ; 173,0 exclu (borne haute exclue)
  await page.goto(`/shortlist/${sans.body.queryId}`);
  const cardsSans = page.locator('[data-testid="result-card"]');
  await expect(cardsSans).toHaveCount(6);
  // Annonce sans étage : « Étage non renseigné » sur chaque carte (conseil du bandeau conservé).
  await expect(page.locator('[data-testid="etage-indicator"]')).toHaveCount(6);
  for (const t of await page.locator('[data-testid="etage-indicator"]').allInnerTexts()) expect(t).toBe('Étage non renseigné');
  const badgesSans = await page.locator('[data-testid="confidence-badge"]').allInnerTexts();
  const titresSans = await cardsSans.locator('p.font-extrabold').allInnerTexts();

  const avec = await createQuery(page, { ...SELOGER, etage: 5 });
  expect(avec.status).toBe(201);
  expect(avec.body.candidateCount).toBe(6); // l'étage n'élimine personne
  await page.goto(`/shortlist/${avec.body.queryId}`);
  await expect(page.getByText('Le bien reste introuvable')).toHaveCount(0);
  const cards = page.locator('[data-testid="result-card"]');
  await expect(cards).toHaveCount(6);

  // Mêmes niveaux, même classement que sans étage.
  expect(await page.locator('[data-testid="confidence-badge"]').allInnerTexts()).toEqual(badgesSans);
  expect(await cards.locator('p.font-extrabold').allInnerTexts()).toEqual(titresSans);

  // 5 adresses atteignent « Très probable » (surface à ±2 %) : règle d'unicité (> 3), toutes « Possible » + bandeau ;
  // Tyrans (51,9 m², 3,8 % : surface « proche », ni confirmée ni contredite) est « Possible » aussi : 6 au total.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('6 adresses possibles');
  await expect(page.locator('[data-testid="too-many-banner"]')).toHaveText(
    // L'étage est renseigné : il n'est plus cité (seuls les critères manquants le sont).
    "6 adresses correspondent à tes critères. Ajoute l'arrondissement, la date du DPE ou l'année pour les départager."
  );
  // Chave : étage du DPE (0) différent de 5, sans effet sur le niveau.
  const chave = cards.filter({ hasText: '301 Boulevard Chave' });
  await expect(chave.locator('[data-testid="confidence-badge"]')).toHaveText('Possible');
  await expect(chave.locator('[data-testid="etage-indicator"]')).toHaveText('Étage : non comparable (0 dans le DPE, valeur fréquente par défaut)');
  await expect(chave).not.toContainText('Contredit');
  // Étage du DPE = annonce (5, non nul) : critère confirmé, listé avec les critères (pas de ligne d'information) ; étage 2 : non vérifié, « souvent peu fiable ».
  const arrondieE = cards.filter({ hasText: '12 Rue Arrondie' });
  await expect(arrondieE).toContainText('Étage 5 confirmé');
  await expect(arrondieE.locator('[data-testid="etage-indicator"]')).toHaveCount(0);
  await expect(cards.filter({ hasText: '3 Rue Limite' })).toContainText("Étage : 5 dans l'annonce, 2 dans le DPE, souvent peu fiable");
  await expect(cards.filter({ hasText: '3 Rue Limite' })).not.toContainText('Contredit');
  // DPE sans étage : « absent du DPE ».
  await expect(cards.filter({ hasText: 'Rue Bonnefoy' }).locator('[data-testid="etage-indicator"]')).toHaveText('Étage absent du DPE');

  // Annonce 0 et DPE 0 : non vérifié (valeur par défaut), toujours sans effet sur le niveau.
  const rdc = await createQuery(page, { ...SELOGER, etage: 0 });
  await page.goto(`/shortlist/${rdc.body.queryId}`);
  const chaveRdc = page.locator('[data-testid="result-card"]').filter({ hasText: '301 Boulevard Chave' });
  await expect(chaveRdc).toContainText("Rez-de-chaussée dans l'annonce et le DPE (valeur fréquente par défaut)");
  await expect(chaveRdc).not.toContainText('Rez-de-chaussée confirmé');
  await expect(chaveRdc.locator('[data-testid="confidence-badge"]')).toHaveText('Possible');
});

test('fenêtre de lecture [n − 0,5 ; n + 1[ : 171,6 et 172,6 pour 172 saisi apparaissent avec l\'exact ; 173,0 jamais ; valeurs du DPE affichées', async ({ page }) => {
  const { status, body } = await createQuery(page, SELOGER);
  expect(status).toBe(201);
  await page.goto(`/shortlist/${body.queryId}`);
  const cards = page.locator('[data-testid="result-card"]');

  // La ligne exacte (Chave, 172) ET la ligne à 171,6 sont toutes deux là ; 171,5 (pile à la limite) aussi.
  await expect(cards.filter({ hasText: '301 Boulevard Chave' })).toHaveCount(1);
  const arrondie = cards.filter({ hasText: '12 Rue Arrondie' });
  await expect(arrondie).toHaveCount(1);
  await expect(cards.filter({ hasText: '3 Rue Limite' })).toHaveCount(1);
  const tronquee = cards.filter({ hasText: '5 Rue Tronquee' }); // 172,6 : l'annonce tronque (172)
  await expect(tronquee).toHaveCount(1);
  await expect(tronquee.locator('[data-testid="dpe-values"]')).toHaveText(' · 172,6 kWh/m²/an dans le DPE');
  await expect(cards.filter({ hasText: 'Rue Trop Loin' })).toHaveCount(0); // 173,0 : borne haute exclue

  // « Conso 172 confirmée » comme pour l'exact ; valeur réelle du DPE en détail.
  await expect(arrondie).toContainText('Conso 172 kWh/m²/an');
  // Seules les valeurs qui diffèrent de la saisie : conso 171,6 (≠ 172) oui, GES 26 (= 26) non ; l'exact : aucune ligne.
  await expect(arrondie.locator('[data-testid="dpe-values"]')).toHaveText(' · 171,6 kWh/m²/an dans le DPE');
  await expect(cards.filter({ hasText: '301 Boulevard Chave' }).locator('[data-testid="dpe-values"]')).toHaveCount(0);
  await expect(cards.filter({ hasText: '3 Rue Limite' }).locator('[data-testid="dpe-values"]')).toHaveText(
    ' · 171,5 kWh/m²/an · 25,5 kg CO₂/m²/an dans le DPE'
  );
  // Aucun « Conso proche » : l'écart d'arrondi n'est pas un état distinct (seule la surface a une bande « proche »).
  await expect(page.getByText(/conso proche/i)).toHaveCount(0);

  // Sans effet sur le niveau : même niveau que l'exact.
  const niveauArrondie = await arrondie.locator('[data-testid="confidence-badge"]').innerText();
  await expect(cards.filter({ hasText: '301 Boulevard Chave' }).locator('[data-testid="confidence-badge"]')).toHaveText(niveauArrondie);
});

test('cas Figaro 177/29 : la ligne exacte et la ligne à 176,6 apparaissent', async ({ page }) => {
  const { status, body } = await createQuery(page, {
    consoEp: 177, emissionGes: 29, chercherToutMarseille: true, codesPostaux: [], surfaceApprox: 64, surfaceTolerancePct: 15,
  });
  expect(status).toBe(201);
  expect(body.candidateCount).toBe(2);
  await page.goto(`/shortlist/${body.queryId}`);
  const cards = page.locator('[data-testid="result-card"]');
  await expect(cards).toHaveCount(2);
  await expect(cards.filter({ hasText: '21 Avenue du Prado' })).toHaveCount(1);
  await expect(cards.filter({ hasText: '8 Rue Paradis' }).locator('[data-testid="dpe-values"]')).toContainText('176,6 kWh/m²/an');
  await expect(page.locator('[data-testid="limit-notice"]')).toHaveCount(0);
});

test('plus de 100 adresses : limite appliquée après le classement, message « 100 meilleures adresses sur N »', async ({ page }) => {
  const { status, body } = await createQuery(page, {
    consoEp: 199, emissionGes: 20, chercherToutMarseille: true, codesPostaux: [], surfaceApprox: 60, surfaceTolerancePct: 15,
  });
  expect(status).toBe(201);
  expect(body.totalAddresses).toBe(130);
  expect(body.candidateCount).toBe(100);

  await page.goto(`/shortlist/${body.queryId}?total=${body.totalAddresses}`);
  const cards = page.locator('[data-testid="result-card"]');
  await expect(cards).toHaveCount(100);
  await expect(page.locator('[data-testid="limit-notice"]')).toHaveText('100 meilleures adresses sur 130');

  // Les 3 meilleurs (surface à ±2 %) arrivaient en dernier chez l'ADEME : ils sont gardés et classés en tête.
  await expect(page.locator('[data-testid="confidence-badge"]').nth(0)).toHaveText('Très probable');
  await expect(page.locator('[data-testid="confidence-badge"]').nth(2)).toHaveText('Très probable');
  await expect(page.locator('[data-testid="confidence-badge"]').nth(3)).toHaveText('Peu probable');
  for (const n of [128, 129, 130]) await expect(cards.filter({ hasText: `${n} Rue de la Masse` })).toHaveCount(1);

  // Sans le paramètre (historique), pas de message : jamais d'affirmation sans donnée.
  await page.goto(`/shortlist/${body.queryId}`);
  await expect(page.locator('[data-testid="limit-notice"]')).toHaveCount(0);
});

// --- Règle d'unicité : « Très probable » seulement si au plus 3 adresses l'atteignent ---
test('bandeau : sans surface, elle est citée en premier, puis arrondissement, date, année, étage (manquants seulement)', async ({ page }) => {
  const { status, body } = await createQuery(page, { consoEp: 150, emissionGes: 30, chercherToutMarseille: true, codesPostaux: [] });
  expect(status).toBe(201);
  await page.goto(`/shortlist/${body.queryId}`);
  await expect(page.locator('[data-testid="too-many-banner"]')).toHaveText(
    "38 adresses correspondent à tes critères. Ajoute la surface, l'arrondissement, la date du DPE, l'année ou l'étage pour les départager."
  );
});

const SURFACE_55 = { surfaceApprox: 54.98, surfaceTolerancePct: 15, chercherToutMarseille: true, codesPostaux: [] };

test('38 adresses dont 6 à la bonne surface : plus aucun « Très probable », titre neutre, bandeau, ordre inchangé', async ({ page }) => {
  const { status, body } = await createQuery(page, { consoEp: 150, emissionGes: 30, ...SURFACE_55 });
  expect(status).toBe(201);
  expect(body.candidateCount).toBe(38);
  await page.goto(`/shortlist/${body.queryId}`);

  const badges = page.locator('[data-testid="confidence-badge"]');
  await expect(page.locator('[data-testid="result-card"]')).toHaveCount(38);
  await expect(badges.filter({ hasText: 'Très probable' })).toHaveCount(0);
  // Les 6 adresses à la bonne surface passent « Possible » et restent en tête ; les 32 autres : « Peu probable ».
  await expect(badges.filter({ hasText: /^Possible$/ })).toHaveCount(6);
  await expect(badges.filter({ hasText: 'Peu probable' })).toHaveCount(32);
  await expect(badges.nth(5)).toHaveText('Possible');
  await expect(badges.nth(6)).toHaveText('Peu probable');

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('6 adresses possibles');
  await expect(page.getByRole('heading', { level: 1 })).not.toContainText('quartier');
  await expect(page.locator('[data-testid="too-many-banner"]')).toHaveText(
    "6 adresses correspondent à tes critères. Ajoute l'arrondissement, la date du DPE, l'année ou l'étage pour les départager."
  );
  // Même en « Tout Marseille » : les 6 adresses « Possible » sont toutes dans le 4e (≥ 90 %) -> arrondissement seul.
  await expect(page.locator('[data-testid="results-subtitle"]')).toHaveText('Marseille 4e');
});

test('3 adresses à la bonne surface : « Très probable » conservé, titre habituel, pas de bandeau', async ({ page }) => {
  const { body } = await createQuery(page, { consoEp: 160, emissionGes: 22, ...SURFACE_55 });
  await page.goto(`/shortlist/${body.queryId}`);
  await expect(page.locator('[data-testid="confidence-badge"]')).toHaveText(['Très probable', 'Très probable', 'Très probable']);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Le bien is in the quartier !');
  await expect(page.locator('[data-testid="too-many-banner"]')).toHaveCount(0);
});

test('1 adresse : inchangé (« Très probable », titre habituel)', async ({ page }) => {
  await page.goto('/shortlist/q-boisson');
  await expect(page.locator('[data-testid="confidence-badge"]')).toHaveText('Très probable');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Le bien is in the quartier !');
  await expect(page.locator('[data-testid="too-many-banner"]')).toHaveCount(0);
});

test('adresse sans numéro : titre « (numéro non précisé) », aide, marqueur de carte distinct', async ({ page }) => {
  const { body } = await createQuery(page, { consoEp: 170, emissionGes: 24, ...SURFACE_55 });
  await page.goto(`/shortlist/${body.queryId}`);
  const cards = page.locator('[data-testid="result-card"]');
  await expect(cards).toHaveCount(2);

  const rampal = cards.filter({ hasText: 'Avenue Rampal' });
  await expect(rampal.locator('p').first()).toHaveText(/^\d\. Avenue Rampal \(numéro non précisé\)$/);
  await expect(rampal.locator('[data-testid="no-number-help"]')).toHaveText(
    "Le diagnostic ne précise pas le numéro. Cherche les résidences de cette rue ou ajoute l'étage et l'année."
  );
  // L'adresse avec numéro : titre normal, pas d'aide.
  const numbered = cards.filter({ hasText: 'Rue Avec Numero' });
  await expect(numbered.locator('p').first()).toHaveText(/^\d\. 2 Rue Avec Numero$/);
  await expect(numbered.locator('[data-testid="no-number-help"]')).toHaveCount(0);

  // Marqueur approximatif (contour en pointillés) uniquement pour l'adresse sans numéro.
  await expect(page.locator('.dpe-pin[data-approx="true"]')).toHaveCount(1);
  await expect(page.locator('.dpe-pin')).toHaveCount(2);
});

test('carte : les repères s’affichent même si les tuiles IGN n’arrivent jamais (aucune dépendance au réseau)', async ({ page }) => {
  // Cause racine du test instable précédent : les repères n'étaient posés qu'à l'événement « load » de la carte, qui attend
  // les tuiles (1 à 4 s de réseau réel). Ici les tuiles restent bloquées : les repères doivent être là quand même.
  await page.route('https://data.geopf.fr/**', () => new Promise(() => {}));
  const { body } = await createQuery(page, { consoEp: 170, emissionGes: 24, ...SURFACE_55 });
  await page.goto(`/shortlist/${body.queryId}`);
  await expect(page.locator('.dpe-pin')).toHaveCount(2, { timeout: 5000 });
  await expect(page.locator('.dpe-pin[data-approx="true"]')).toHaveCount(1);
});

test('légende de la carte : décrit les styles réels, ouverte sur grand écran, repliable sur mobile', async ({ page }) => {
  const { body } = await createQuery(page, { consoEp: 170, emissionGes: 24, ...SURFACE_55 });

  // Grand écran : ouverte d'office.
  await page.goto(`/shortlist/${body.queryId}`);
  const legend = page.locator('[data-testid="map-legend"]');
  await expect(legend).toBeVisible();
  await expect(legend).toContainText('Trait plein : adresse avec numéro, position précise');
  await expect(legend).toContainText('Pointillés et halo : adresse sans numéro, position approximative (milieu de la rue)');
  // Elle ne parle pas de probabilité : le trait ne code pas un niveau.
  await expect(legend).not.toContainText(/probable/i);

  // Mobile : repliée ; la carte s'affiche via « Voir la carte », le bouton ouvre/ferme la légende.
  await page.setViewportSize({ width: 390, height: 800 });
  await page.reload();
  await page.getByRole('button', { name: 'Voir la carte' }).click();
  const toggle = legend.getByRole('button', { name: 'Légende de la carte' });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(legend.getByText('Trait plein')).toBeHidden();
  const box = await toggle.boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(legend.getByText('Trait plein')).toBeVisible();
});

test('page résultats : titre générique sans donnée de la recherche, noindex', async ({ page }) => {
  const { body } = await createQuery(page, { consoEp: 170, emissionGes: 24, ...SURFACE_55 });
  await page.goto(`/shortlist/${body.queryId}`);
  await expect(page).toHaveTitle('Résultats — Where is le bien ?');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  const description = (await page.locator('meta[name="description"]').getAttribute('content')) ?? '';
  expect(description).not.toMatch(/170|24|Rampal|13\d{3}/);
});

test('erreur serveur : page d’erreur aux couleurs du site, sans détail technique, Réessayer + accueil', async ({ page }) => {
  await page.goto('/shortlist/q-erreur-serveur');
  const screen = page.getByTestId('status-screen');
  await expect(screen.getByRole('heading', { level: 1 })).toHaveText('Un souci de notre côté');
  await expect(screen.getByRole('button', { name: 'Réessayer' })).toBeVisible();
  await expect(screen.getByRole('link', { name: "Retour à l'accueil" })).toHaveAttribute('href', '/');
  await expect(screen.getByText('Oups')).toHaveCSS('color', 'rgb(41, 73, 255)');
  // Jamais le détail de l'erreur (message du backend) dans la page.
  await expect(page.locator('body')).not.toContainText('detail-interne-secret');
});

test('404 d’une recherche inconnue : même page 404 que le reste du site', async ({ page }) => {
  const res = await page.goto('/shortlist/id-inexistant');
  expect(res?.status()).toBe(404);
  await expect(page.getByTestId('status-screen').getByRole('heading', { level: 1 })).toHaveText('Cette page est introuvable');
});

test('prix retiré : ancienne recherche avec un prix s’affiche sans erreur, le champ n’existe plus, plus rien n’est enregistré', async ({ page }) => {
  test.setTimeout(60_000);
  // Résultats d'une ancienne recherche (listing_prix = 154000 en base) : aucune erreur, le prix n'apparaît nulle part.
  const res = await page.goto('/shortlist/q-ancien-prix');
  expect(res?.status()).toBe(200);
  await expect(page.locator('[data-testid="result-card"]')).toHaveCount(1);
  await expect(page.locator('body')).not.toContainText(/154\s?000|prix/i);

  // Écran d'édition / détails : l'agence est conservée, aucun champ « Prix ».
  await page.goto('/recherche?queryId=q-ancien-prix&step=details');
  await page.locator('summary:has-text("Ajouter des détails")').click();
  await expect(page.getByLabel('Agence')).toHaveValue('Agence Test');
  await expect(page.getByLabel(/prix/i)).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(/154\s?000/);

  // Un onglet resté ouvert avant la mise à jour peut encore envoyer listingPrix : accepté, ignoré, jamais enregistré.
  const { status, body } = await createQuery(page, { consoEp: 170, emissionGes: 24, ...SURFACE_55, listingPrix: 99000 });
  expect(status).toBe(201);
  const row = await (await page.request.get(`http://127.0.0.1:4010/rest/v1/dpe_search_query?id=eq.${body.queryId}`)).json();
  expect(row.listing_prix ?? null).toBeNull();
});

// Cas réel Bien'ici (marge de lecture) : annonce 148 / 32, 54,98 m², visite le 19/05/2026, 1950, RDC, Tout Marseille.
// Le DPE 2613E1359986W (39 rue Émile Duclaux, 13004) est à 148,9 / 32,1 (l'annonce tronque), surface 51,2 m² (6,9 % :
// « proche »), visite le 19/05, établi le 20/05, année 1920. Hors de l'ancienne fenêtre ±0,5 il n'était jamais remonté.
const BIENICI_REEL = {
  consoEp: 148, emissionGes: 32, etage: 0, chercherToutMarseille: true, codesPostaux: [],
  surfaceApprox: 54.98, surfaceTolerancePct: 15, dateDpe: '2026-05-19', anneeConstruction: 1950,
};

test('marge de lecture : Duclaux (148,9 / 32,1 pour 148 / 32) apparaît, date confirmée, surface « proche », conso/GES confirmées', async ({ page }) => {
  const { status, body } = await createQuery(page, BIENICI_REEL);
  expect(status).toBe(201);
  // Avant : 4 candidats (Fissiaux ×2, Roux, Deiss). Après : + Duclaux, + voisine à 148,99, + voisine à 147,5 (surface 60,1) ;
  // la voisine à 149,0 (borne haute exclue) n'est jamais remontée.
  expect(body.candidateCount).toBe(7);
  await page.goto(`/shortlist/${body.queryId}`);
  const cards = page.locator('[data-testid="result-card"]');
  await expect(cards).toHaveCount(6); // Fissiaux compte pour une seule carte (« 2 diagnostics »)
  await expect(cards.filter({ hasText: 'Rue voisine exclue' })).toHaveCount(0);
  await expect(cards.filter({ hasText: 'Rue voisine haute' })).toHaveCount(1);
  await expect(cards.filter({ hasText: 'Rue voisine basse' })).toHaveCount(1);

  const duclaux = cards.filter({ hasText: '39 Rue Emile Duclaux' });
  await expect(duclaux).toHaveCount(1);
  // Conso / GES confirmés (148,9 est dans [147,5 ; 149[) ; valeurs réelles du DPE en détail.
  await expect(duclaux).toContainText('Conso 148 kWh/m²/an');
  await expect(duclaux).toContainText('Émission GES 32 kg CO₂/m²/an');
  await expect(duclaux.locator('[data-testid="dpe-values"]')).toHaveText(' · 148,9 kWh/m²/an · 32,1 kg CO₂/m²/an dans le DPE');
  // Date du 19/05 confirmée (date de VISITE) ; surface « proche » (ni confirmée ni contredite) ; rez-de-chaussée confirmé.
  await expect(duclaux).toContainText('DPE du 19/05/2026');
  await expect(duclaux).toContainText('surface proche : 51,2 m² dans le DPE');
  await expect(duclaux).not.toContainText('ce logement : 51,2 m²');
  await expect(duclaux).toContainText("Rez-de-chaussée dans l'annonce et le DPE (valeur fréquente par défaut)");
  await expect(duclaux).not.toContainText('Rez-de-chaussée confirmé');
  // L'année saisie (1950) contredit l'année du DPE (1920) : seule contradiction, donc plafond « Possible » (et non « Très probable »).
  await expect(duclaux).toContainText('année différente : 1920 (DPE)');
  await expect(duclaux.locator('[data-testid="confidence-badge"]')).toHaveText('Possible'); // année contredite seule : plafond « Possible »
});

test('marge de lecture : sans l\'année saisie, Duclaux est « Très probable » grâce à la date seule (la surface « proche » n\'y contribue pas)', async ({ page }) => {
  const { anneeConstruction: _a, ...sansAnnee } = BIENICI_REEL;
  const { body } = await createQuery(page, sansAnnee);
  await page.goto(`/shortlist/${body.queryId}`);
  const cards = page.locator('[data-testid="result-card"]');
  await expect(cards.nth(0)).toContainText('39 Rue Emile Duclaux');
  await expect(cards.nth(0).locator('[data-testid="confidence-badge"]')).toHaveText('Très probable');
  // La voisine « Rue voisine exclue » (149,0 pile) reste absente ; celle à 149,0 aurait pourtant la date et la surface exactes.
  await expect(cards.filter({ hasText: 'Rue voisine exclue' })).toHaveCount(0);
});

test('surface « proche » : ne rend jamais « Très probable » à elle seule ; « Possible », sans « Contredit »', async ({ page }) => {
  // Sans date ni année : seule la surface (2 à 8 %) pourrait départager — elle est « proche », donc rien de confirmé de discriminant.
  const { body } = await createQuery(page, { ...BIENICI_REEL, dateDpe: undefined, anneeConstruction: undefined });
  await page.goto(`/shortlist/${body.queryId}`);
  const duclaux = page.locator('[data-testid="result-card"]').filter({ hasText: '39 Rue Emile Duclaux' });
  await expect(duclaux.locator('[data-testid="confidence-badge"]')).toHaveText('Possible');
  await expect(duclaux).not.toContainText('Contredit');
  await expect(duclaux).toContainText('surface proche : 51,2 m² dans le DPE');
});

// Niveau de Duclaux dans 4 scénarios (année vide / année 1950, 4e seul / Tout Marseille) : mêmes voisines du 4e dans les deux
// portées, la voisine à 149,0 (borne haute exclue) n'apparaît jamais.
const { chercherToutMarseille: _tm, ...BIENICI_4E_BASE } = BIENICI_REEL;
const SCENARIOS_DUCLAUX = [
  { nom: 'année vide, 4e seul', payload: { ...BIENICI_4E_BASE, codesPostaux: ['13004'], anneeConstruction: undefined }, niveau: 'Très probable' },
  { nom: 'année 1950, 4e seul', payload: { ...BIENICI_4E_BASE, codesPostaux: ['13004'] }, niveau: 'Possible' },
  { nom: 'année vide, Tout Marseille', payload: { ...BIENICI_REEL, anneeConstruction: undefined }, niveau: 'Très probable' },
  { nom: 'année 1950, Tout Marseille', payload: BIENICI_REEL, niveau: 'Possible' },
];
for (const sc of SCENARIOS_DUCLAUX) {
  test(`marge de lecture, Duclaux « ${sc.nom} » : ${sc.niveau}, voisines du 4e présentes, voisine à 149,0 absente`, async ({ page }) => {
    const { status, body } = await createQuery(page, sc.payload);
    expect(status).toBe(201);
    expect(body.candidateCount).toBe(7);
    await page.goto(`/shortlist/${body.queryId}`);
    const cards = page.locator('[data-testid="result-card"]');
    await expect(cards).toHaveCount(6);
    const duclaux = cards.filter({ hasText: '39 Rue Emile Duclaux' });
    await expect(duclaux).toHaveCount(1);
    await expect(duclaux.locator('[data-testid="confidence-badge"]')).toHaveText(sc.niveau);
    await expect(duclaux).toContainText('surface proche : 51,2 m² dans le DPE');
    await expect(duclaux).toContainText('DPE du 19/05/2026');
    await expect(cards.filter({ hasText: 'Rue Voisine Haute' })).toHaveCount(1);
    await expect(cards.filter({ hasText: 'Rue Voisine Basse' })).toHaveCount(1);
    await expect(cards.filter({ hasText: 'Rue Voisine Exclue' })).toHaveCount(0);
  });
}

// Bandeau gris « surface » : si une adresse a une surface « proche », il nomme la plus proche.
test('bandeau surface : « Aucun logement ne correspond exactement… Sur la meilleure adresse : 51,2 m² dans le DPE. » quand une surface est « proche »', async ({ page }) => {
  const { body } = await createQuery(page, { ...BIENICI_REEL, surfaceApprox: 50, surfaceTolerancePct: 15 });
  await page.goto(`/shortlist/${body.queryId}`);
  await expect(page.locator('[data-testid="no-match-notice"]')).toContainText(
    'Aucun logement ne correspond exactement à cette surface (±2 %). Sur la meilleure adresse : 51,2 m² dans le DPE.'
  );
});

// Date saisie absente de la base : message clair + « Relancer sans la date » (recalcul immédiat sans la date).
test('date introuvable : « Aucun DPE de cette date n’est dans la base ADEME » ; « Relancer sans la date » retire la date et le bandeau', async ({ page }) => {
  const { body } = await createQuery(page, { ...BIENICI_REEL, dateDpe: '2025-01-02' });
  await page.goto(`/shortlist/${body.queryId}`);
  const notice = page.locator('[data-testid="no-match-notice"]');
  await expect(notice).toContainText("Aucun DPE de cette date n'est dans la base ADEME.");
  await page.getByTestId('relaunch-without-date').click();
  await expect(page.locator('[data-testid="no-match-notice"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="result-card"]').first()).toBeVisible();
});

// Colonne facultative absente de la base (migration non jouée) : la recherche aboutit quand même, `degraded` le dit.
for (const [marqueur, cote] of [['__colonne-energie-absente__', 'recherche (energie_finale_kwh)'], ['__colonne-ef-absente__', 'candidats (ademe_conso_ef)']] as const) {
  test(`colonne facultative absente côté ${cote} : 201, degraded, résultats et note discrète`, async ({ page }) => {
    const { status, body } = await createQuery(page, { ...BIENICI_REEL, energieFinaleKwh: 7415, notes: marqueur });
    expect(status).toBe(201);
    expect(body.degraded).toEqual(['energieFinale']);
    expect(body.candidateCount).toBeGreaterThan(0);
    await page.goto(`/shortlist/${body.queryId}?degraded=energie`);
    await expect(page.getByTestId('degraded-notice')).toHaveText("L'énergie finale n'a pas pu être prise en compte pour cette recherche : ce critère n'est pas vérifié.");
    await expect(page.locator('[data-testid="result-card"]').first()).toBeVisible();
  });
}

test('colonne nb_niveaux absente (migration non jouée) : 201, degraded [nbNiveaux], note dédiée, énergie finale conservée', async ({ page }) => {
  const { status, body } = await createQuery(page, { ...BIENICI_REEL, energieFinaleKwh: 7415, nbNiveaux: 6, notes: '__colonne-niveaux-absente__' });
  expect(status).toBe(201);
  expect(body.degraded).toEqual(['nbNiveaux']);
  expect(body.candidateCount).toBeGreaterThan(0);
  await page.goto(`/shortlist/${body.queryId}?degraded=niveaux`);
  await expect(page.getByTestId('degraded-notice-niveaux')).toHaveText("Le nombre de niveaux de l'immeuble n'a pas pu être pris en compte pour cette recherche : ce critère n'est pas vérifié.");
  await expect(page.getByTestId('degraded-notice')).toHaveCount(0);
});

test('nbNiveaux enregistré : refusé hors 1..60, accepté sinon (pastille « Immeuble de N étages » et libellé à deux sources dans les résultats)', async ({ page }) => {
  expect((await createQuery(page, { ...BIENICI_REEL, nbNiveaux: 0 })).status).toBe(400);
  expect((await createQuery(page, { ...BIENICI_REEL, nbNiveaux: 61 })).status).toBe(400);
  const ok = await createQuery(page, { ...BIENICI_REEL, nbNiveaux: 6 });
  expect(ok.status).toBe(201);
  expect(ok.body.degraded).toBeUndefined();
  // Pastille dans la rangée de critères, et libellé à deux sources (données du bâtiment non demandées : « non renseigné »).
  await page.goto(`/shortlist/${ok.body.queryId}`);
  await expect(page.getByText('Immeuble de 6 étages', { exact: true })).toBeVisible();
  await expect(page.locator('[data-testid="result-card"]').first()).toContainText("Immeuble : 6 étages dans l'annonce, niveaux non renseignés dans la BDNB");
});

test('ancienne recherche avec plafond « niveaux max » seul : lisible, reprise dans l’unique champ d’étages à l’édition, jamais réécrite', async ({ page }) => {
  const legacy = await createQuery(page, { ...BIENICI_REEL, nbNiveauMax: 3 });
  expect(legacy.status).toBe(201);
  expect((await savedQuery(page, legacy.body.queryId)).nb_niveau_max).toBe(3);
  // Résultats : le plafond est toujours lu et affiché.
  await page.goto(`/shortlist/${legacy.body.queryId}`);
  await expect(page.locator('[data-testid="result-card"]').first()).toContainText('Immeuble de 3 niveaux max');
  // Édition : un seul champ, prérempli avec le plafond ; relancer n'écrit que le total.
  await page.goto(`/recherche?queryId=${legacy.body.queryId}&step=edition`);
  const edit = page.locator('[data-testid="edit-search"]');
  await expect(edit.getByLabel("Nombre d'étages de l'immeuble (facultatif)")).toHaveValue('3');
  await expect(edit.getByText(/Nb niveaux max/)).toHaveCount(0);
  await edit.getByRole('button', { name: 'Relancer la recherche' }).click();
  await page.waitForURL(/\/shortlist\//);
  const relance = new URL(page.url()).pathname.split('/').pop()!;
  const saved = await savedQuery(page, relance);
  expect([saved.nb_niveaux, saved.nb_niveau_max]).toEqual([3, null]);
  // Les deux renseignés (ancienne recherche complète) : le total gagne.
  const both = await createQuery(page, { ...BIENICI_REEL, nbNiveauMax: 3, nbNiveaux: 6 });
  await page.goto(`/recherche?queryId=${both.body.queryId}&step=edition`);
  await expect(page.locator('[data-testid="edit-search"]').getByLabel("Nombre d'étages de l'immeuble (facultatif)")).toHaveValue('6');
});

// --- DPE d'immeuble entier ---
const IMMEUBLE = { consoEp: 150, emissionGes: 33, chercherToutMarseille: true, codesPostaux: [], surfaceApprox: 55, surfaceTolerancePct: 15, anneeConstruction: 1950 };

test('DPE d’immeuble : badge + phrase, surface « DPE de l’immeuble entier (480 m²) » non vérifiée (jamais contredite), « Possible » ; le logement voisin reste « Très probable » et passe devant', async ({ page }) => {
  const { status, body } = await createQuery(page, IMMEUBLE);
  expect(status).toBe(201);
  expect(body.degraded).toBeUndefined();
  await page.goto(`/shortlist/${body.queryId}`);
  const cards = page.locator('[data-testid="result-card"]');
  const imm = cards.filter({ hasText: 'Rue De L Immeuble' }).filter({ hasNotText: 'zero' });
  const logement = cards.filter({ hasText: 'Rue Du Logement' });
  await expect(imm.getByTestId('immeuble-badge')).toHaveText("DPE d'immeuble");
  await expect(imm.getByTestId('immeuble-notice')).toContainText("Ce diagnostic concerne l'immeuble entier : il ne dit pas quel appartement est le bon.");
  await expect(imm).toContainText("Surface : DPE de l'immeuble entier (480 m²), non comparable");
  await expect(imm).not.toContainText('Contredit');
  await expect(imm.locator('[data-testid="confidence-badge"]')).toHaveText('Possible');
  await expect(logement.locator('[data-testid="confidence-badge"]')).toHaveText('Très probable');
  await expect(logement.getByTestId('immeuble-badge')).toHaveCount(0);
  // Classé après les logements : le logement confirmé passe avant les immeubles.
  await expect(cards.nth(0)).toContainText('Rue du Logement');
});

test('DPE d’immeuble avec étage 0 dans les données : « Étage : non comparable (DPE d’immeuble) », comme sans étage ; le logement à 0 reste « non comparable (0 dans le DPE, valeur fréquente par défaut) »', async ({ page }) => {
  const { body } = await createQuery(page, { ...IMMEUBLE, etage: 5 });
  await page.goto(`/shortlist/${body.queryId}`);
  const cards = page.locator('[data-testid="result-card"]');
  const sansEtage = cards.filter({ hasText: 'Rue De L Immeuble' }).filter({ hasNotText: 'zero' });
  const etageZero = cards.filter({ hasText: 'Rue De L Immeuble Zero' });
  for (const c of [sansEtage, etageZero]) {
    await expect(c.getByTestId('etage-indicator')).toHaveText("Étage : non comparable (DPE d'immeuble)");
    await expect(c.getByTestId('etage-indicator')).toHaveAttribute('data-status', 'non_comparable');
    await expect(c).not.toContainText('dans le DPE');
    await expect(c).not.toContainText('Étage non renseigné');
  }
  await expect(etageZero).toContainText("Surface : DPE de l'immeuble entier (2859,3 m²), non comparable");
  await expect(cards.filter({ hasText: 'Rue Du Logement' }).getByTestId('etage-indicator')).toHaveText('Étage : non comparable (0 dans le DPE, valeur fréquente par défaut)');
  // Les deux immeubles ont le même niveau, que le DPE indique un étage 0 ou rien.
  await expect(etageZero.locator('[data-testid="confidence-badge"]')).toHaveText(await sansEtage.locator('[data-testid="confidence-badge"]').innerText());
});

test('colonne ademe_portee absente (migration non jouée) : 201, degraded [portee], note dédiée, résultats affichés', async ({ page }) => {
  const { status, body } = await createQuery(page, { ...IMMEUBLE, notes: '__colonne-portee-absente__' });
  expect(status).toBe(201);
  expect(body.degraded).toEqual(['portee']);
  await page.goto(`/shortlist/${body.queryId}?degraded=portee`);
  await expect(page.getByTestId('degraded-notice-portee')).toContainText("Le type de DPE (logement ou immeuble entier) n'a pas pu être enregistré");
  await expect(page.locator('[data-testid="result-card"]').first()).toBeVisible();
});

// Pastille « Immeuble de N étage(s) » : singulier à 1.
for (const [n, texte] of [[1, 'Immeuble de 1 étage'], [2, 'Immeuble de 2 étages']] as const) {
  test(`pastille de la rangée de critères : « ${texte} »`, async ({ page }) => {
    const { body } = await createQuery(page, { ...BIENICI_REEL, nbNiveaux: n });
    await page.goto(`/shortlist/${body.queryId}`);
    await expect(page.getByText(texte, { exact: true })).toBeVisible();
    if (n === 1) await expect(page.getByText('Immeuble de 1 étages', { exact: true })).toHaveCount(0);
  });
}

test('sans colonne manquante : pas de « degraded », pas de note', async ({ page }) => {
  const { status, body } = await createQuery(page, { ...BIENICI_REEL, energieFinaleKwh: 7415 });
  expect(status).toBe(201);
  expect(body.degraded).toBeUndefined();
  await page.goto(`/shortlist/${body.queryId}`);
  await expect(page.getByTestId('degraded-notice')).toHaveCount(0);
});

// --- Énergie finale (kWh/an) : critère « confirmé » facultatif, jamais « contredit » ---
// Duclaux : EF ADEME 7415,4 contre 7415 saisi (annonce tronquée), date confirmée, conso/GES confirmées, année 1920 contre 1950
// (seule divergence) : avec l'EF, la levée du plafond « année seule » le rend « Très probable » ; sans l'EF, « Possible ».
test('énergie finale : Duclaux (7415,4 contre 7415) remonte « Très probable » avec l\'année 1950 saisie, l\'année étant la seule divergence', async ({ page }) => {
  const { status, body } = await createQuery(page, { ...BIENICI_REEL, energieFinaleKwh: 7415 });
  expect(status).toBe(201);
  await page.goto(`/shortlist/${body.queryId}`);
  const cards = page.locator('[data-testid="result-card"]');
  await expect(cards.nth(0)).toContainText('39 Rue Emile Duclaux');
  const duclaux = cards.filter({ hasText: '39 Rue Emile Duclaux' });
  await expect(duclaux.locator('[data-testid="confidence-badge"]')).toHaveText('Très probable');
  await expect(duclaux).toContainText('année différente : 1920 (DPE)');
  await expect(duclaux).toContainText('7415,4 kWh/an d\'énergie finale');
  // Les voisines (pas d'EF dans l'ADEME) : l'EF saisie n'est jamais « contredite », elles restent « non vérifiée ».
  await expect(cards.filter({ hasText: 'Rue Voisine Haute' })).not.toContainText('Contredit énergie');
});

test('énergie finale : sans elle, Duclaux reste « Possible » avec l\'année 1950 (non-régression du plafond)', async ({ page }) => {
  const { body } = await createQuery(page, BIENICI_REEL);
  await page.goto(`/shortlist/${body.queryId}`);
  const duclaux = page.locator('[data-testid="result-card"]').filter({ hasText: '39 Rue Emile Duclaux' });
  await expect(duclaux.locator('[data-testid="confidence-badge"]')).toHaveText('Possible');
});

test('énergie finale divergente (9000) : jamais « contredite », Duclaux reste « Possible »', async ({ page }) => {
  const { body } = await createQuery(page, { ...BIENICI_REEL, energieFinaleKwh: 9000 });
  await page.goto(`/shortlist/${body.queryId}`);
  const duclaux = page.locator('[data-testid="result-card"]').filter({ hasText: '39 Rue Emile Duclaux' });
  await expect(duclaux.locator('[data-testid="confidence-badge"]')).toHaveText('Possible');
});

// --- Année en bandes : effet sur le plafond « Possible », la règle d'unicité (> 3) et le sous-titre « aucune ne correspond » ---
const ANNEE_1950 = { chercherToutMarseille: true, codesPostaux: ['13004'], surfaceApprox: 55, surfaceTolerancePct: 15, anneeConstruction: 1950 };

test('année contredite SEULE : « Possible » (jamais « Peu probable »), libellé « année différente » ; > 3 : titre « N adresses possibles »', async ({ page }) => {
  const { body } = await createQuery(page, { consoEp: 141, emissionGes: 29, ...ANNEE_1950 });
  await page.goto(`/shortlist/${body.queryId}`);
  const badges = page.locator('[data-testid="confidence-badge"]');
  await expect(badges).toHaveCount(5);
  await expect(badges.filter({ hasText: /^Possible$/ })).toHaveCount(5);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('5 adresses possibles');
  await expect(page.locator('[data-testid="result-card"]').first()).toContainText('année différente : 1920 (DPE)');
  await expect(page.locator('[data-testid="result-card"]').first()).toContainText('Contredit');
});

test('année contredite seule + 3 « Très probable » : les « Possible » plafonnés ne comptent pas dans la règle d\'unicité', async ({ page }) => {
  const { body } = await createQuery(page, { consoEp: 142, emissionGes: 30, ...ANNEE_1950 });
  await page.goto(`/shortlist/${body.queryId}`);
  const badges = page.locator('[data-testid="confidence-badge"]');
  await expect(badges).toHaveCount(8);
  await expect(badges.filter({ hasText: 'Très probable' })).toHaveCount(3);
  await expect(badges.filter({ hasText: /^Possible$/ })).toHaveCount(5);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Le bien is in the quartier !');
  await expect(page.locator('[data-testid="results-subtitle"]')).toHaveText('Marseille 4e · 3 adresses très probables');
  // Les « Très probable » passent avant les « Possible » plafonnés.
  await expect(badges.nth(2)).toHaveText('Très probable');
  await expect(badges.nth(3)).toHaveText('Possible');
});

test('4 « Très probable » + « Possible » plafonnés : règle d\'unicité inchangée (> 3 → toutes « Possible »)', async ({ page }) => {
  const { body } = await createQuery(page, { consoEp: 144, emissionGes: 32, ...ANNEE_1950 });
  await page.goto(`/shortlist/${body.queryId}`);
  const badges = page.locator('[data-testid="confidence-badge"]');
  await expect(badges).toHaveCount(9);
  await expect(badges.filter({ hasText: 'Très probable' })).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('9 adresses possibles');
});

test('année ET surface contredites : « Peu probable », sous-titre « aucune ne correspond à la surface ni à l\'année de construction »', async ({ page }) => {
  const { body } = await createQuery(page, { consoEp: 143, emissionGes: 31, ...ANNEE_1950 });
  await page.goto(`/shortlist/${body.queryId}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText("On n'a pas trouvé le bien.");
  await expect(page.locator('[data-testid="results-subtitle"]')).toHaveText(
    "3 adresses ont le même DPE, mais aucune ne correspond à la surface ni à l'année de construction."
  );
});

test('année « proche » (précise 1953, ou période « avant 1948 ») : « Possible », « année proche », jamais « Très probable »', async ({ page }) => {
  // Sans surface saisie : l'année « proche » est le seul critère discriminant, elle ne suffit pas pour « Très probable ».
  const { surfaceApprox: _s, surfaceTolerancePct: _t, ...sansSurface } = ANNEE_1950;
  const { body } = await createQuery(page, { consoEp: 145, emissionGes: 33, ...sansSurface });
  await page.goto(`/shortlist/${body.queryId}`);
  const cards = page.locator('[data-testid="result-card"]');
  await expect(cards).toHaveCount(2);
  await expect(page.locator('[data-testid="confidence-badge"]')).toHaveText(['Possible', 'Possible']);
  await expect(cards.filter({ hasText: 'année proche : 1953 (DPE)' })).toHaveCount(1);
  await expect(cards.filter({ hasText: 'année proche : période du DPE avant 1948' })).toHaveCount(1);
  await expect(cards.first()).not.toContainText('Contredit');
});

// Cas réel Leboncoin (172 kWh/m²/an, 26 kg CO₂/m²/an, 4e) : 301 boulevard Chave (DPE 2613E2507225L du 01/10/2026, 50,1 m², étage 0),
// 170 avenue des Chartreux (67,6 m²), 7 boulevard Velten (52,2 m²). Candidats persistés, arrivés du plus ancien au plus récent.
test('cas Leboncoin : 301 Bd Chave « Très probable » en tête avec la surface 50 et l’étage 5 (étage neutre) ; « Possible » en tête, devant Chartreux et Velten, sans surface', async ({ page }) => {
  await page.goto('/shortlist/q-leboncoin-surface');
  let cards = page.locator('[data-testid="result-card"]');
  await expect(cards.first()).toContainText('301 Boulevard Chave');
  await expect(cards.first().locator('[data-testid="confidence-badge"]')).toHaveText('Très probable');
  await expect(cards.first().getByTestId('etage-indicator')).toHaveText('Étage : non comparable (0 dans le DPE, valeur fréquente par défaut)');
  await expect(cards.first()).not.toContainText('Contredit');
  await expect(page.getByTestId('add-surface-notice')).toHaveCount(0);

  await page.goto('/shortlist/q-leboncoin-sans');
  cards = page.locator('[data-testid="result-card"]');
  await expect(cards).toHaveCount(3);
  // Aucune surface : tous « Possible » ; départage = DPE le plus récent d'abord, quel que soit l'ordre d'arrivée.
  for (let i = 0; i < 3; i++) await expect(cards.nth(i).locator('[data-testid="confidence-badge"]')).toHaveText('Possible');
  await expect(cards.nth(0)).toContainText('301 Boulevard Chave');
  await expect(cards.nth(1)).toContainText('170 Avenue des Chartreux');
  await expect(cards.nth(2)).toContainText('7 Boulevard Velten');
  const notice = page.getByTestId('add-surface-notice');
  await expect(notice).toContainText('Ajoute la surface pour départager.');
  await expect(notice.getByRole('link', { name: 'Modifier la recherche' })).toHaveAttribute('href', '/recherche?queryId=q-leboncoin-sans');
});

test('plusieurs adresses « Possible » sans surface : « Ajoute la surface pour départager. » + lien « Modifier la recherche » ; absent avec la surface ou à une seule adresse', async ({ page }) => {
  // Figaro 177/29 sans surface : 2 adresses « Possible » (rien ne les distingue).
  const sans = await createQuery(page, { consoEp: 177, emissionGes: 29, chercherToutMarseille: true, codesPostaux: [] });
  expect(sans.status).toBe(201);
  await page.goto(`/shortlist/${sans.body.queryId}`);
  const notice = page.getByTestId('add-surface-notice');
  await expect(page.locator('[data-testid="result-card"]')).toHaveCount(2);
  await expect(notice).toContainText('Ajoute la surface pour départager.');
  await expect(notice.getByRole('link', { name: 'Modifier la recherche' })).toHaveAttribute('href', `/recherche?queryId=${sans.body.queryId}`);
  // Classement déterministe : à égalité, numéro ADEME croissant (ces lignes n'ont pas de date), jamais l'ordre d'arrivée.
  await expect(page.locator('[data-testid="result-card"]').first()).toContainText('Avenue du Prado');

  // Avec la surface : le bandeau disparaît.
  const avec = await createQuery(page, { consoEp: 177, emissionGes: 29, chercherToutMarseille: true, codesPostaux: [], surfaceApprox: 64, surfaceTolerancePct: 15 });
  await page.goto(`/shortlist/${avec.body.queryId}`);
  await expect(page.getByTestId('add-surface-notice')).toHaveCount(0);
});

// --- Données du bâtiment (BDNB) à la demande : jamais d'appel sans clic, un clic déjà fait n'est pas refait ---
const MOCK = 'http://127.0.0.1:4010';
const bdnbRow = (extra: Record<string, unknown> = {}) => ({ batiment_groupe_id: 'bg', libelle_adr_principale_ban: 'x', hauteur_mean: 15, annee_construction: 1950, nb_log: 12, nb_log_rnc: null, nb_niveau: 5, surface_emprise_sol: 200, classe_bilan_dpe: 'D', ...extra });
const bdnbScript = (page: Page, key: string, responses: { status: number; body?: unknown; headers?: Record<string, string> }[]) => page.request.post(`${MOCK}/__bdnb`, { data: { key, responses } });
const bdnbReset = (page: Page, prefix: string) => page.request.post(`${MOCK}/__bdnb`, { data: { reset: prefix } });
const bdnbResetKeys = (page: Page, keys: string[]) => Promise.all(keys.map((k) => bdnbReset(page, k)));
const bdnbCount = async (page: Page, key: string) => ((await (await page.request.get(`${MOCK}/__bdnb?prefix=${key}`)).json()) as { byKey: Record<string, number> }).byKey[key] ?? 0;
const bdnbCounts = async (page: Page, keys: string[]) => Promise.all(keys.map((k) => bdnbCount(page, k)));
const cardsOrder = (page: Page) => page.locator('[data-testid="result-card"]').evaluateAll((els) => els.map((e) => `${(e.querySelector('p.font-extrabold') as HTMLElement | null)?.innerText ?? ''}|${(e.querySelector('[data-testid="confidence-badge"]') as HTMLElement | null)?.innerText ?? ''}`));
const enrichApi = async (page: Page, queryId: string, data: Record<string, unknown> = {}) => (await page.request.post(`/api/queries/${queryId}/enrich`, { data })).json();

// Série : ces quatre scénarios partagent des clés de bâtiment (Duclaux, SeLoger, Figaro, Chave) et leurs compteurs.
test.describe.serial('compteurs de requêtes BDNB sur les cas réels', () => {
  test('aucun appel BDNB sans clic : recherche et page de résultats (Duclaux 148/32, SeLoger 172/26, Figaro 177/29, Chave)', async ({ page }) => {
    const keys = ['13204_1900_00301', '13204_9100_00019', '13204_700_00007', '13204_5200_00012', '13204_5300_00003', '13204_5500_00005', '13204_6100_00021', '13204_6200_00008', '13204_2400_00039', '13204_2401_00012', '13204_2403_00021', '13204_3015_00014'];
    await bdnbResetKeys(page, keys);
    for (const payload of [BIENICI_REEL, SELOGER, { consoEp: 177, emissionGes: 29, chercherToutMarseille: true, codesPostaux: [], surfaceApprox: 64, surfaceTolerancePct: 15 }]) {
      const { status, body } = await createQuery(page, payload);
      expect(status).toBe(201);
      expect(body.bdnbFailures).toBeUndefined();
      await page.goto(`/shortlist/${body.queryId}`);
      await expect(page.locator('[data-testid="result-card"]').first()).toBeVisible();
      await expect(page.getByTestId('refine-button')).toBeVisible(); // proposé, pas déclenché
    }
    expect(await bdnbCounts(page, keys)).toEqual(keys.map(() => 0));
  });

  test('Figaro (aucun critère BDNB saisi) : « Affiner » interroge 2 bâtiments, le classement est identique avant et après, un second clic ne rappelle rien', async ({ page }) => {
    const keys = ['13204_6100_00021', '13204_6200_00008'];
    await bdnbResetKeys(page, keys);
    const { body } = await createQuery(page, { consoEp: 177, emissionGes: 29, chercherToutMarseille: true, codesPostaux: [], surfaceApprox: 64, surfaceTolerancePct: 15 });
    await page.goto(`/shortlist/${body.queryId}`);
    await expect(page.getByTestId('refine-criteria')).toHaveCount(0); // aucun critère dépendant de la BDNB saisi
    await expect(page.locator('[data-testid="building-facts"]')).toHaveCount(0); // ni étages, ni logements, ni année avant le clic
    const avant = await cardsOrder(page);
    await page.getByTestId('refine-button').click();
    await expect(page.getByTestId('refine-done')).toHaveText("Données du bâtiment ajoutées. Le classement n'a pas changé : aucun de tes critères n'en dépend.");
    expect(await cardsOrder(page)).toEqual(avant); // rien n'est saisi qui dépende de la BDNB : même classement
    await expect(page.getByText('Étages', { exact: true })).toHaveCount(2); // mais les infos du bâtiment apparaissent
    await expect(page.locator('[data-testid="building-facts"]')).toHaveCount(2);
    expect(await bdnbCounts(page, keys)).toEqual([1, 1]);
    // Plus de bouton ; un appel direct ne refait rien.
    await expect(page.getByTestId('refine-button')).toHaveCount(0);
    const again = await enrichApi(page, body.queryId);
    expect(again).toMatchObject({ requests: 0, found: 0, absent: 0, failed: 0 });
    expect(await bdnbCounts(page, keys)).toEqual([1, 1]);
    // Rechargée : les données restent (enregistrées), toujours aucun appel.
    await page.reload();
    await expect(page.getByText('Étages', { exact: true })).toHaveCount(2);
    expect(await bdnbCounts(page, keys)).toEqual([1, 1]);
  });

  test('Figaro avec le nombre d’étages saisi, confirmé grâce à la BDNB : « Le classement n’a pas changé. » sans « aucun de tes critères n’en dépend »', async ({ page }) => {
    const keys = ['13204_6100_00021', '13204_6200_00008'];
    await bdnbResetKeys(page, keys);
    for (const k of keys) await bdnbScript(page, k, [{ status: 200, body: [bdnbRow({ nb_niveau: 6 })] }]);
    const { body } = await createQuery(page, { consoEp: 177, emissionGes: 29, chercherToutMarseille: true, codesPostaux: [], surfaceApprox: 64, surfaceTolerancePct: 15, nbNiveaux: 6 });
    await page.goto(`/shortlist/${body.queryId}`);
    await expect(page.getByTestId('refine-criteria')).toHaveText('Tu as indiqué le nombre de niveaux : applique-le pour affiner.');
    await page.getByTestId('refine-button').click();
    await expect(page.getByTestId('refine-done')).toBeVisible();
    await expect(page.getByTestId('refine-done')).toHaveAttribute('data-ranking-changed', 'false');
    await expect(page.getByTestId('refine-done')).toHaveText("Données du bâtiment ajoutées. Le classement n'a pas changé.");
  });

  test('SeLoger 172/26 : « Voir le bâtiment » sur Chave = 1 requête ; puis « Affiner » = 5 de plus (Chave déjà faite, jamais refaite) ; 6 au total', async ({ page }) => {
    const keys = ['13204_1900_00301', '13204_9100_00019', '13204_700_00007', '13204_5200_00012', '13204_5300_00003', '13204_5500_00005'];
    await bdnbResetKeys(page, keys);
    const { body } = await createQuery(page, SELOGER);
    await page.goto(`/shortlist/${body.queryId}`);
    const chave = page.locator('[data-testid="result-card"]').filter({ hasText: '301 Boulevard Chave' });
    await expect(chave.getByTestId('building-facts')).toHaveCount(0);
    await chave.getByTestId('view-building').click();
    await expect(chave.getByTestId('building-facts')).toContainText('5'); // étages
    await expect(chave.getByTestId('building-facts')).toContainText('12'); // logements
    await expect(chave.getByTestId('building-facts')).toContainText('1950'); // année
    await expect(chave.getByTestId('view-building')).toHaveCount(0);
    expect(await bdnbCounts(page, keys)).toEqual([1, 0, 0, 0, 0, 0]);
    // Rechargée : les infos du bâtiment (étages, logements, année) sont toujours là, enregistrées, sans nouvel appel ni bouton.
    await page.reload();
    const chaveRecharge = page.locator('[data-testid="result-card"]').filter({ hasText: '301 Boulevard Chave' });
    await expect(chaveRecharge.getByTestId('building-facts')).toContainText('5');
    await expect(chaveRecharge.getByTestId('building-facts')).toContainText('12');
    await expect(chaveRecharge.getByTestId('building-facts')).toContainText('1950');
    await expect(chaveRecharge.getByTestId('view-building')).toHaveCount(0);
    expect(await bdnbCounts(page, keys)).toEqual([1, 0, 0, 0, 0, 0]);
    await page.getByTestId('refine-button').click();
    await expect(page.getByTestId('refine-done')).toBeVisible();
    expect(await bdnbCounts(page, keys)).toEqual([1, 1, 1, 1, 1, 1]);
    const again = await enrichApi(page, body.queryId, { candidateId: 'inexistant' });
    expect(again.error).toBe('Candidat introuvable');
  });

  test('Duclaux 148/32 : compteur de requêtes de « Affiner » = une par bâtiment à numéro de voie (les rues sans numéro n’en coûtent aucune)', async ({ page }) => {
    const keys = ['13204_2400_00039', '13204_2401_00012', '13204_2403_00021', '13204_3015_00014', '13204_4041_00009', '13204_3495', '13204_8167'];
    await bdnbResetKeys(page, keys);
    const { body } = await createQuery(page, BIENICI_REEL);
    await page.goto(`/shortlist/${body.queryId}`);
    const cards = await page.locator('[data-testid="result-card"]').count();
    await page.getByTestId('refine-button').click();
    await expect(page.getByTestId('refine-done')).toBeVisible();
    const r = await enrichApi(page, body.queryId);
    expect(r.requests).toBe(0);
    const counts = await bdnbCounts(page, keys);
    expect(counts.every((n) => n <= 1)).toBe(true);
    expect(counts.slice(5)).toEqual([0, 0]); // « Impasse Fissiaux » et « Boulevard de Roux prolongé » : pas de numéro, aucune requête
    expect(counts.reduce((a, b) => a + b, 0)).toBe(4);
    expect(cards).toBeGreaterThanOrEqual(4);
  });
});

test('classement qui change après le clic quand un critère BDNB est saisi (année 1950), pas avant', async ({ page }) => {
  await bdnbReset(page, '13204_CLA');
  await bdnbScript(page, '13204_CLA1_00001', [{ status: 200, body: [bdnbRow({ annee_construction: 1900 })] }]);
  await bdnbScript(page, '13204_CLA2_00001', [{ status: 200, body: [bdnbRow({ annee_construction: 1950 })] }]);
  const { body } = await createQuery(page, { consoEp: 163, emissionGes: 21, chercherToutMarseille: true, codesPostaux: [], surfaceApprox: 55, surfaceTolerancePct: 15, anneeConstruction: 1950 });
  await page.goto(`/shortlist/${body.queryId}`);
  await expect(page.getByTestId('refine-criteria')).toHaveText("Tu as indiqué l'année : applique-la pour affiner.");
  const cards = page.locator('[data-testid="result-card"]');
  await expect(cards).toHaveCount(2);
  expect(await bdnbCount(page, '13204_CLA1_00001')).toBe(0);
  // Avant : ADEME seule, les deux logements ont la bonne surface (et pas d'année dans leur DPE) : « Très probable », ordre d'arrivée.
  await expect(cards.nth(0)).toContainText('Cla1');
  await expect(cards.nth(0).getByTestId('confidence-badge')).toHaveText('Très probable');
  await expect(cards.nth(1).getByTestId('confidence-badge')).toHaveText('Très probable');
  await page.getByTestId('refine-button').click();
  await expect(page.getByTestId('refine-done')).toHaveText('Classement affiné avec les données du bâtiment.');
  // Après : l'année 1900 de la BDNB contredit 1950 pour Cla1 (plafonné « Possible », passe derrière).
  await expect(cards.nth(0)).toContainText('Cla2');
  await expect(cards.nth(0).getByTestId('confidence-badge')).toHaveText('Très probable');
  await expect(cards.nth(1)).toContainText('Cla1');
  await expect(cards.nth(1).getByTestId('confidence-badge')).toHaveText('Possible');
  await expect(page.getByTestId('refine-criteria')).toHaveCount(0);
});

test('erreur BDNB (504) : message « données du bâtiment indisponibles, réessaie », rien d’enregistré comme « non apparié », réessai possible', async ({ page }) => {
  await bdnbReset(page, '13204_ERR');
  await bdnbScript(page, '13204_ERR1_00001', [{ status: 504 }]);
  const { body } = await createQuery(page, { consoEp: 164, emissionGes: 21, chercherToutMarseille: true, codesPostaux: [], surfaceApprox: 55, surfaceTolerancePct: 15 });
  await page.goto(`/shortlist/${body.queryId}`);
  await page.getByTestId('refine-button').click();
  await expect(page.getByTestId('bdnb-error')).toHaveText('Données du bâtiment indisponibles, réessaie.');
  expect(await bdnbCount(page, '13204_ERR1_00001')).toBe(1); // 504 : pas de nouvel essai automatique
  await expect(page.getByTestId('refine-button')).toBeVisible(); // toujours proposé
  await expect(page.getByTestId('building-absent')).toHaveCount(0);
  // Rechargée : l'échec n'a rien enregistré (ni données, ni « absent »), le bouton est toujours là.
  await page.reload();
  await expect(page.getByTestId('refine-button')).toBeVisible();
  await expect(page.getByTestId('building-absent')).toHaveCount(0);
  // Réessai réussi.
  await bdnbScript(page, '13204_ERR1_00001', [{ status: 200, body: [bdnbRow({ nb_niveau: 7 })] }]);
  await page.getByTestId('refine-button').click();
  await expect(page.getByTestId('refine-done')).toBeVisible();
  await expect(page.getByTestId('building-facts')).toContainText('7');
  await expect(page.getByTestId('bdnb-error')).toHaveCount(0);
});

test('429 : nouvel essai espacé puis succès ; 429 persistant : message clair, arrêt après 3 essais, rien d’enregistré', async ({ page }) => {
  await bdnbReset(page, '13204_RL');
  await bdnbScript(page, '13204_RLM1_00001', [{ status: 429, headers: { 'Retry-After': '0' } }, { status: 200, body: [bdnbRow({ nb_niveau: 6 })] }]);
  const ok = await createQuery(page, { consoEp: 165, emissionGes: 21, chercherToutMarseille: true, codesPostaux: [], surfaceApprox: 55, surfaceTolerancePct: 15 });
  await page.goto(`/shortlist/${ok.body.queryId}`);
  await page.getByTestId('refine-button').click();
  await expect(page.getByTestId('refine-done')).toBeVisible();
  await expect(page.getByTestId('building-facts')).toContainText('6');
  expect(await bdnbCount(page, '13204_RLM1_00001')).toBe(2); // 429 puis 200

  await bdnbScript(page, '13204_RLP1_00001', [{ status: 429, headers: { 'Retry-After': '0' } }]);
  const ko = await createQuery(page, { consoEp: 166, emissionGes: 21, chercherToutMarseille: true, codesPostaux: [], surfaceApprox: 55, surfaceTolerancePct: 15 });
  await page.goto(`/shortlist/${ko.body.queryId}`);
  await page.getByTestId('refine-button').click();
  await expect(page.getByTestId('bdnb-ratelimited')).toHaveText('Trop de demandes aux données du bâtiment en ce moment : réessaie dans une minute.');
  expect(await bdnbCount(page, '13204_RLP1_00001')).toBe(3); // 1 essai + 2 nouveaux essais espacés, puis on s'arrête
  await page.reload();
  await expect(page.getByTestId('refine-button')).toBeVisible();
  await expect(page.getByTestId('building-absent')).toHaveCount(0);
});

test('« Voir le bâtiment » : refus 4xx de la BDNB (422) = « Pas de données de bâtiment pour cette adresse », jamais « réessaie » ; rien d’enregistré', async ({ page }) => {
  await bdnbReset(page, '13204_RJT');
  await bdnbScript(page, '13204_RJT1_00001', [{ status: 422, body: { message: 'refusé' } }]);
  const { body } = await createQuery(page, { consoEp: 179, emissionGes: 21, chercherToutMarseille: true, codesPostaux: [], surfaceApprox: 55, surfaceTolerancePct: 15 });
  await page.goto(`/shortlist/${body.queryId}`);
  const card = page.locator('[data-testid="result-card"]').first();
  await card.getByTestId('view-building').click();
  await expect(card.getByTestId('building-absent')).toHaveText('Pas de données de bâtiment pour cette adresse.');
  await expect(card.getByTestId('building-error')).toHaveCount(0);
  await page.reload(); // refus non enregistré : la carte propose de nouveau le bouton
  await expect(page.locator('[data-testid="result-card"]').first().getByTestId('view-building')).toBeVisible();
});

test('« Voir le bâtiment » en échec : message sur la carte, réessai possible ; bâtiment absent de la BDNB : enregistré comme absent (pas redemandé) ; adresse sans numéro : aucune requête', async ({ page }) => {
  await bdnbReset(page, '13204_CRT');
  await bdnbScript(page, '13204_CRT1_00001', [{ status: 504 }]);
  const { body } = await createQuery(page, { consoEp: 167, emissionGes: 21, chercherToutMarseille: true, codesPostaux: [], surfaceApprox: 55, surfaceTolerancePct: 15 });
  await page.goto(`/shortlist/${body.queryId}`);
  const card = page.locator('[data-testid="result-card"]').first();
  await card.getByTestId('view-building').click();
  await expect(card.getByTestId('building-error')).toHaveText('Données du bâtiment indisponibles, réessaie.');
  await bdnbScript(page, '13204_CRT1_00001', [{ status: 200, body: [bdnbRow({ annee_construction: 1932 })] }]);
  await card.getByTestId('view-building').click();
  await expect(card.getByTestId('building-facts')).toContainText('1932');

  // Absent de la BDNB (réponse vide) : « Bâtiment absent », enregistré, plus de bouton, rien à redemander.
  const abs = await createQuery(page, { consoEp: 168, emissionGes: 21, chercherToutMarseille: true, codesPostaux: [], surfaceApprox: 55, surfaceTolerancePct: 15 });
  await bdnbReset(page, '13204_ABS');
  await bdnbScript(page, '13204_ABS1_00001', [{ status: 200, body: [] }]);
  await page.goto(`/shortlist/${abs.body.queryId}`);
  const c2 = page.locator('[data-testid="result-card"]').first();
  await c2.getByTestId('view-building').click();
  await expect(c2.getByTestId('building-absent')).toHaveText('Pas de données de bâtiment pour cette adresse.');
  await page.reload();
  await expect(page.locator('[data-testid="result-card"]').first().getByTestId('building-absent')).toBeVisible();
  await expect(page.getByTestId('refine-button')).toHaveCount(0);
  expect(await bdnbCount(page, '13204_ABS1_00001')).toBe(1);

  // Adresse sans numéro de voie : aucune requête.
  const num = await createQuery(page, { consoEp: 169, emissionGes: 21, chercherToutMarseille: true, codesPostaux: [], surfaceApprox: 55, surfaceTolerancePct: 15 });
  await page.goto(`/shortlist/${num.body.queryId}`);
  await page.locator('[data-testid="result-card"]').first().getByTestId('view-building').click();
  await expect(page.getByTestId('building-nonumber')).toHaveText('Numéro non précisé : bâtiment non identifiable.');
  expect(await bdnbCount(page, '13204_3496')).toBe(0);
});

// ---------------------------------------------------------------------------------------------------------------
// Reprise des infos de bâtiment d'une recherche à l'autre (« Modifier la recherche » ne fait rien perdre) : aucune requête
// BDNB pour un bâtiment déjà enrichi par le MÊME utilisateur (moins de 30 jours) ; les nouveaux bâtiments restent à la demande.
// ---------------------------------------------------------------------------------------------------------------
const REPRISE = { chercherToutMarseille: true, codesPostaux: [], emissionGes: 21 };

test('reprise : nouvelle recherche après modification = aucun appel BDNB pour les bâtiments déjà vus, bouton seulement pour le nouveau', async ({ page }) => {
  const keys = ['13204_RPR1_00001', '13204_RPR2_00001', '13204_RPR3_00001'];
  await bdnbResetKeys(page, keys);
  await signIn(page);
  const a = await createQuery(page, { ...REPRISE, consoEp: 175, surfaceApprox: 55, surfaceTolerancePct: 15 });
  await page.goto(`/shortlist/${a.body.queryId}`);
  await expect(page.locator('[data-testid="result-card"]')).toHaveCount(2);
  await page.getByTestId('refine-button').click();
  await expect(page.getByTestId('refine-done')).toBeVisible();
  expect(await bdnbCounts(page, keys)).toEqual([1, 1, 0]);

  // « Modifier la recherche » : surface élargie, un 3e bâtiment (90 m²) apparaît.
  const b = await createQuery(page, { ...REPRISE, consoEp: 175, surfaceApprox: 72, surfaceTolerancePct: 30 });
  await page.goto(`/shortlist/${b.body.queryId}`);
  const cards = page.locator('[data-testid="result-card"]');
  await expect(cards).toHaveCount(3);
  expect(await bdnbCounts(page, keys)).toEqual([1, 1, 0]); // création + affichage : aucune requête
  const rpr1 = cards.filter({ hasText: 'Rpr1' });
  const rpr3 = cards.filter({ hasText: 'Rpr3' });
  await expect(rpr1.getByTestId('building-facts')).toContainText('1950');
  await expect(rpr1.getByTestId('building-reused')).toHaveText('Reprises de ta recherche précédente');
  await expect(rpr1.getByTestId('view-building')).toHaveCount(0); // déjà enrichi : pas de bouton
  await expect(cards.filter({ hasText: 'Rpr2' }).getByTestId('building-reused')).toBeVisible();
  await expect(rpr3.getByTestId('building-facts')).toHaveCount(0); // nouveau bâtiment : pas encore demandé
  await expect(rpr3.getByTestId('building-reused')).toHaveCount(0);
  await expect(rpr3.getByTestId('view-building')).toBeVisible();
  // « Affiner » ne concerne que le bâtiment non enrichi : 1 requête de plus, les deux autres jamais refaits.
  await page.getByTestId('refine-button').click();
  await expect(page.getByTestId('refine-done')).toBeVisible();
  expect(await bdnbCounts(page, keys)).toEqual([1, 1, 1]);
  await expect(rpr3.getByTestId('building-facts')).toContainText('1950');
  await expect(rpr3.getByTestId('building-reused')).toHaveCount(0); // obtenu pendant CETTE recherche : pas une reprise
  // Le bâtiment obtenu ici sera repris à son tour par la recherche suivante.
  const c = await createQuery(page, { ...REPRISE, consoEp: 175, surfaceApprox: 72, surfaceTolerancePct: 30 });
  await page.goto(`/shortlist/${c.body.queryId}`);
  await expect(page.locator('[data-testid="building-reused"]')).toHaveCount(3);
  await expect(page.getByTestId('refine-button')).toHaveCount(0); // plus rien à demander
  expect(await bdnbCounts(page, keys)).toEqual([1, 1, 1]);
});

test('reprise : un critère BDNB saisi (année 1950) utilise les données reprises, sans aucun appel', async ({ page }) => {
  const keys = ['13204_RPS1_00001', '13204_RPS2_00001'];
  await bdnbResetKeys(page, keys);
  await bdnbScript(page, keys[0], [{ status: 200, body: [bdnbRow({ annee_construction: 1900 })] }]);
  await bdnbScript(page, keys[1], [{ status: 200, body: [bdnbRow({ annee_construction: 1950 })] }]);
  await signIn(page);
  const a = await createQuery(page, { ...REPRISE, consoEp: 176, surfaceApprox: 55, surfaceTolerancePct: 15 });
  await page.goto(`/shortlist/${a.body.queryId}`);
  await page.getByTestId('refine-button').click();
  await expect(page.getByTestId('refine-done')).toBeVisible();
  expect(await bdnbCounts(page, keys)).toEqual([1, 1]);

  const b = await createQuery(page, { ...REPRISE, consoEp: 176, surfaceApprox: 55, surfaceTolerancePct: 15, anneeConstruction: 1950 });
  await page.goto(`/shortlist/${b.body.queryId}`);
  const cards = page.locator('[data-testid="result-card"]');
  await expect(cards).toHaveCount(2);
  // Classé d'emblée avec l'année reprise : 1950 confirmé en tête, 1900 contredit derrière.
  await expect(cards.nth(0)).toContainText('Rps2');
  await expect(cards.nth(0).getByTestId('confidence-badge')).toHaveText('Très probable');
  await expect(cards.nth(1)).toContainText('Rps1');
  await expect(cards.nth(1).getByTestId('confidence-badge')).toHaveText('Possible');
  await expect(page.getByTestId('refine-criteria')).toHaveCount(0); // plus rien à appliquer
  await expect(page.getByTestId('refine-button')).toHaveCount(0);
  expect(await bdnbCounts(page, keys)).toEqual([1, 1]);
});

test('reprise : jamais les données d’un autre utilisateur', async ({ page }) => {
  const keys = ['13204_RPQ1_00001'];
  await bdnbResetKeys(page, keys);
  const payload = { ...REPRISE, consoEp: 177, surfaceApprox: 55, surfaceTolerancePct: 15 };
  await signIn(page, 'u-reprise-x');
  const x = await createQuery(page, payload);
  await page.goto(`/shortlist/${x.body.queryId}`);
  await page.getByTestId('refine-button').click();
  await expect(page.getByTestId('refine-done')).toBeVisible();
  expect(await bdnbCounts(page, keys)).toEqual([1]);

  await signIn(page, 'u-reprise-y'); // autre utilisateur, même recherche, même bâtiment
  const y = await createQuery(page, payload);
  await page.goto(`/shortlist/${y.body.queryId}`);
  await expect(page.locator('[data-testid="result-card"]')).toHaveCount(1);
  await expect(page.getByTestId('building-facts')).toHaveCount(0);
  await expect(page.getByTestId('building-reused')).toHaveCount(0);
  await expect(page.getByTestId('view-building')).toBeVisible();
  expect(await bdnbCounts(page, keys)).toEqual([1]); // aucune requête de plus, et rien repris
  // Seul SON clic lui apporte les infos (le cache mémoire du serveur, données publiques de la BDNB, peut lui épargner la requête réseau).
  await page.getByTestId('refine-button').click();
  await expect(page.getByTestId('refine-done')).toBeVisible();
  await expect(page.getByTestId('building-facts')).toHaveCount(1);
  await expect(page.getByTestId('building-reused')).toHaveCount(0);

  await signIn(page, 'u-reprise-x'); // le premier retrouve ses propres données
  const x2 = await createQuery(page, payload);
  await page.goto(`/shortlist/${x2.body.queryId}`);
  await expect(page.getByTestId('building-reused')).toHaveCount(1);
  expect(await bdnbCounts(page, keys)).toEqual([1]);
});

test('reprise : « absent de la BDNB » (daté) est repris ; un échec ne l’est jamais', async ({ page }) => {
  const keys = ['13204_RPA1_00001', '13204_RPA2_00001'];
  await bdnbResetKeys(page, keys);
  await bdnbScript(page, keys[0], [{ status: 200, body: [] }]); // réponse vide authentique : absent
  await bdnbScript(page, keys[1], [{ status: 504 }, { status: 200, body: [bdnbRow({ annee_construction: 1960 })] }]); // échec, puis succès au réessai
  await signIn(page);
  const payload = { ...REPRISE, consoEp: 178, surfaceApprox: 55, surfaceTolerancePct: 15 };
  const a = await createQuery(page, payload);
  await page.goto(`/shortlist/${a.body.queryId}`);
  // Les deux clés d'un même « Affiner » partiraient dans le même lot (un échec les emporterait ensemble) : on sépare, avec
  // « Voir le bâtiment » sur Rpa1 (absent, enregistré), puis « Affiner » pour la seule clé restante (échec).
  await page.locator('[data-testid="result-card"]').filter({ hasText: 'Rpa1' }).getByTestId('view-building').click();
  await expect(page.locator('[data-testid="result-card"]').filter({ hasText: 'Rpa1' }).getByTestId('building-absent')).toBeVisible();
  await page.getByTestId('refine-button').click();
  await expect(page.getByTestId('bdnb-error')).toBeVisible();
  expect(await bdnbCounts(page, keys)).toEqual([1, 1]);

  const b = await createQuery(page, payload);
  await page.goto(`/shortlist/${b.body.queryId}`);
  const cards = page.locator('[data-testid="result-card"]');
  const rpa1 = cards.filter({ hasText: 'Rpa1' });
  const rpa2 = cards.filter({ hasText: 'Rpa2' });
  await expect(rpa1.getByTestId('building-absent')).toContainText('Pas de données de bâtiment pour cette adresse.'); // absence reprise
  await expect(rpa1.getByTestId('view-building')).toHaveCount(0);
  await expect(rpa2.getByTestId('building-facts')).toHaveCount(0); // l'échec n'a rien laissé
  await expect(rpa2.getByTestId('view-building')).toBeVisible();
  expect(await bdnbCounts(page, keys)).toEqual([1, 1]);
  await page.getByTestId('refine-button').click();
  await expect(page.getByTestId('refine-done')).toBeVisible();
  expect(await bdnbCounts(page, keys)).toEqual([1, 2]); // seul l'échec est redemandé
  await expect(rpa2.getByTestId('building-facts')).toContainText('1960');
});

test('regroupement : « Affiner » sur 6 bâtiments = 2 lots (5 + 1) ; un lot en échec (504) : les adresses de l’autre lot sont affichées, celles du lot en échec « réessaient », puis reprises seules', async ({ page }) => {
  const keys = [1, 2, 3, 4, 5, 6].map((i) => `13204_LOT${i}_00001`);
  await bdnbResetKeys(page, keys);
  await bdnbScript(page, keys[0], [{ status: 504 }, { status: 200, body: [bdnbRow()] }]); // le lot qui contient cette clé échoue au premier passage
  const { body } = await createQuery(page, { ...REPRISE, consoEp: 180, surfaceApprox: 55, surfaceTolerancePct: 15 });
  await page.goto(`/shortlist/${body.queryId}`);
  await page.getByTestId('refine-button').click();
  await expect(page.getByTestId('bdnb-error')).toBeVisible();
  const facts = await page.locator('[data-testid="building-facts"]').count();
  expect(facts === 1 || facts === 5, `bâtiments affichés : ${facts}`).toBe(true); // un lot a abouti (1 ou 5 adresses), l'autre pas
  expect((await bdnbCounts(page, keys)).reduce((a, b) => a + b, 0)).toBe(6); // chaque clé demandée une fois
  // Un nouveau clic reprend les seules adresses en échec : les clés déjà trouvées ne sont pas redemandées.
  await page.getByTestId('refine-button').click();
  await expect(page.getByTestId('refine-done')).toBeVisible();
  await expect(page.locator('[data-testid="building-facts"]')).toHaveCount(6);
  expect((await bdnbCounts(page, keys)).reduce((a, b) => a + b, 0)).toBe(6 + (6 - facts));
});

// --- Fondations « France entière » : type de bien, code postal inconnu, plafond de codes, liste tronquée ---------------

async function savedQuery(page: Page, id: string) {
  const res = await page.request.get(`http://127.0.0.1:4010/rest/v1/dpe_search_query?id=eq.${id}&select=*`, { headers: { Accept: 'application/vnd.pgrst.object+json' } });
  return res.json();
}

test('type de bien : « maison » exclut les DPE d’immeuble et d’appartement ; « appartement » garde logements et immeubles ; absent = comme avant', async ({ page }) => {
  const peuImporte = await createQuery(page, IMMEUBLE);
  expect(peuImporte.status).toBe(201);
  expect(peuImporte.body.candidateCount).toBe(3); // 2 DPE d'immeuble + 1 logement (aucune maison dans cette zone)
  const appart = await createQuery(page, { ...IMMEUBLE, typeBien: 'appartement' });
  expect(appart.status).toBe(201);
  expect(appart.body.candidateCount).toBe(3); // immeubles gardés pour un appartement
  const maison = await createQuery(page, { ...IMMEUBLE, typeBien: 'maison' });
  expect(maison.status).toBe(201);
  expect(maison.body.candidateCount).toBe(0); // ni immeuble ni appartement pour une maison
  expect(maison.body.truncated).toBeUndefined();
  // Le choix est mémorisé ; absent = null.
  expect((await savedQuery(page, maison.body.queryId)).type_bien).toBe('maison');
  expect((await savedQuery(page, appart.body.queryId)).type_bien).toBe('appartement');
  expect((await savedQuery(page, peuImporte.body.queryId)).type_bien ?? null).toBeNull();
});

test('type de bien : colonne type_bien absente de la base (migration non jouée) → la recherche aboutit, signalée par « degraded », sans bandeau', async ({ page }) => {
  const { status, body } = await createQuery(page, { ...IMMEUBLE, typeBien: 'appartement', notes: '__colonne-typebien-absente__' });
  expect(status).toBe(201);
  expect(body.degraded).toEqual(['typeBien']);
  expect(body.candidateCount).toBe(3); // le filtre s'applique quand même côté ADEME
  await page.goto(`/shortlist/${body.queryId}`);
  await expect(page.getByTestId('result-card')).toHaveCount(3);
  await expect(page.getByTestId('degraded-notice')).toHaveCount(0);
});

test('code postal : inconnu → 400 clair ; connu hors Marseille → accepté ; plus de 5 codes → 400, sauf l’ancien parcours Marseille', async ({ page }) => {
  const inconnu = await createQuery(page, { ...IMMEUBLE, chercherToutMarseille: false, codesPostaux: ['99999'] });
  expect(inconnu.status).toBe(400);
  expect(inconnu.body.error).toContain('Code postal inconnu : 99999');
  const paris = await createQuery(page, { ...IMMEUBLE, chercherToutMarseille: false, codesPostaux: ['75015'] });
  expect(paris.status).toBe(201);
  expect((await savedQuery(page, paris.body.queryId)).code_postal).toBe('75015');
  const six = await createQuery(page, { ...IMMEUBLE, chercherToutMarseille: false, codesPostaux: ['75015', '69003', '33000', '31000', '46100', '77700'] });
  expect(six.status).toBe(400);
  const seize = await createQuery(page, { ...IMMEUBLE, chercherToutMarseille: false, codesPostaux: Array.from({ length: 16 }, (_, i) => `130${String(i + 1).padStart(2, '0')}`) });
  expect(seize.status).toBe(201);
});

test('toute la ville (Paris : 21 codes) acceptée ; maison : étage, niveaux et lots ignorés par le serveur, jamais enregistrés', async ({ page }) => {
  const paris = await createQuery(page, { ...IMMEUBLE, chercherToutMarseille: false, codesPostaux: Array.from({ length: 20 }, (_, i) => `750${String(i + 1).padStart(2, '0')}`).concat('75116') });
  expect(paris.status).toBe(201);
  await page.goto(`/shortlist/${paris.body.queryId}`);
  await expect(page.getByText('Tout Paris', { exact: true })).toBeVisible();

  const MAISON = { consoEp: 137, emissionGes: 21, chercherToutMarseille: false, codesPostaux: ['13004'] };
  const maison = await createQuery(page, { ...MAISON, typeBien: 'maison', etage: 3, nbNiveaux: 5, nbNiveauMax: 6, nbLotsMin: 2, nbLotsMax: 9 });
  expect(maison.status).toBe(201);
  const saved = await savedQuery(page, maison.body.queryId);
  expect([saved.etage_min, saved.nb_niveaux, saved.nb_niveau_max, saved.nb_lots_min, saved.nb_lots_max]).toEqual([null, null, null, null, null]);
  await page.goto(`/shortlist/${maison.body.queryId}`);
  await expect(page.getByText('Maison', { exact: true })).toBeVisible();
  await expect(page.getByText('13004 Marseille 4e', { exact: true }).first()).toBeVisible(); // chip du lieu
  await expect(page.getByTestId('result-card')).toHaveCount(2);
  await expect(page.getByTestId('result-card').first()).toContainText('13004 Marseille 4e'); // commune de la table, plus « Marseille » en dur
  await expect(page.locator('main')).not.toContainText('Étage');
  await expect(page.getByTestId('etage-indicator')).toHaveCount(0);
  // Pas de filtres sur les niveaux ni les lots pour une maison.
  await page.getByText('Affiner les filtres').click();
  await expect(page.getByText(/Nb niveaux/)).toHaveCount(0);
  await expect(page.getByText(/Nb de lots/)).toHaveCount(0);
  // Appartement : ils sont là.
  const appart = await createQuery(page, { ...IMMEUBLE, typeBien: 'appartement' });
  await page.goto(`/shortlist/${appart.body.queryId}`);
  await page.getByText('Affiner les filtres').click();
  await expect(page.getByText(/Nb niveaux/)).toBeVisible();
  await expect(page.getByText(/Nb de lots/)).toBeVisible();
});

test('tout Marseille sans arrondissement coché : plus de code postal arbitraire (13001) enregistré', async ({ page }) => {
  const { status, body } = await createQuery(page, { ...IMMEUBLE, chercherToutMarseille: true, codesPostaux: [] });
  expect(status).toBe(201);
  // Le code principal vient du premier DPE trouvé (13004 dans ces lignes), jamais d'un arrondissement choisi d'office.
  expect((await savedQuery(page, body.queryId)).code_postal).toBe('13004');
});

test('liste ADEME tronquée (20 000 lignes annoncées, 6 000 lues) : alerte visible sur les résultats ; absente sinon', async ({ page }) => {
  const { status, body } = await createQuery(page, { consoEp: 3000, emissionGes: 60, chercherToutMarseille: true, codesPostaux: [] });
  expect(status).toBe(201);
  expect(body.truncated).toEqual({ total: 20000, read: 6000 });
  expect(body.totalAddresses).toBe(6000);
  // Même chemin que le client : le total annoncé passe en paramètre à la page de résultats.
  await page.goto(`/shortlist/${body.queryId}?truncated=${body.truncated.total}&total=${body.totalAddresses}`);
  await expect(page.getByTestId('truncated-notice')).toContainText('20');
  await expect(page.getByTestId('truncated-notice')).toContainText('liste est incomplète');
  const normal = await createQuery(page, IMMEUBLE);
  expect(normal.body.truncated).toBeUndefined();
  await page.goto(`/shortlist/${normal.body.queryId}`);
  await expect(page.getByTestId('result-card').first()).toBeVisible();
  await expect(page.getByTestId('truncated-notice')).toHaveCount(0);
});

const MAISON_SANS_RESULTAT = { consoEp: 311, emissionGes: 13, codesPostaux: ['13004'], surfaceApprox: 88, surfaceTolerancePct: 15, typeBien: 'maison' };

test('maison sans résultat : trois explications, date de fin de la base, puis élargissement au clic seulement', async ({ page }) => {
  const { status, body } = await createQuery(page, MAISON_SANS_RESULTAT);
  expect(status).toBe(201);
  expect(body.candidateCount).toBe(0);
  await page.goto(`/shortlist/${body.queryId}`);
  const explications = page.getByTestId('explications').locator('li');
  await expect(explications).toHaveCount(3);
  await expect(explications.first()).toContainText("s'arrête au 09/12/2026");
  // Rien n'est élargi sans clic.
  await expect(page.getByTestId('result-card')).toHaveCount(0);
  await page.getByTestId('elargir-types').click();
  await expect(page).toHaveURL(/elargi=1/);
  await expect(page.getByTestId('recherche-elargie')).toBeVisible();
  // Appartement et immeuble de 90 m² ; l'immeuble de 2 000 m² est écarté par sa surface totale.
  await expect(page.getByTestId('result-card')).toHaveCount(2);
  await expect(page.getByTestId('result-card').filter({ hasText: '3 Rue Synthetique' })).toHaveCount(0);
});

test('appartement sans résultat : ni explication sur le type, ni bouton', async ({ page }) => {
  const { body } = await createQuery(page, { ...MAISON_SANS_RESULTAT, consoEp: 9999, typeBien: 'appartement' });
  await page.goto(`/shortlist/${body.queryId}`);
  await expect(page.getByTestId('explications').locator('li')).toHaveCount(2);
  await expect(page.getByTestId('elargir-types')).toHaveCount(0);
});

for (const affichee of [230, 170]) {
  test(`consommation recalculée : ${affichee} affichée, 190 dans la base, mention sur la carte`, async ({ page }) => {
    const { body } = await createQuery(page, { consoEp: affichee, emissionGes: 7, codesPostaux: ['13004'], surfaceApprox: 50, surfaceTolerancePct: 15 });
    expect(body.candidateCount).toBe(1);
    await page.goto(`/shortlist/${body.queryId}`);
    await expect(page.getByTestId('conso-recalculee')).toHaveText(
      `Consommation recalculée : la base indique 190. Avec le calcul en vigueur à une autre date, ton annonce peut afficher ${affichee}.`
    );
    await expect(page.getByTestId('confidence-badge')).toHaveText('Possible');
  });
}

// « Modifier la recherche » après élargissement : l'origine « élargi depuis maison » est conservée (valeurs synthétiques).
const IMMEUBLE_GRAND = '3 Rue Synthetique';

async function elargirSansSurface(page: Page): Promise<void> {
  const { body } = await createQuery(page, { consoEp: 311, emissionGes: 13, codesPostaux: ['13004'], typeBien: 'maison' });
  await page.goto(`/shortlist/${body.queryId}`);
  await page.getByTestId('elargir-types').click();
  await expect(page).toHaveURL(/elargi=1/);
  // Sans surface saisie, rien n'est filtré : appartement et les deux immeubles.
  await expect(page.getByTestId('result-card')).toHaveCount(3);
}

async function modifier(page: Page, surface: string): Promise<void> {
  await page.getByRole('link', { name: 'Modifier la recherche' }).first().click();
  await expect(page.getByTestId('edit-search')).toBeVisible();
  await page.getByLabel('Surface habitable (m²)').fill(surface);
}

async function relancer(page: Page): Promise<void> {
  const avant = page.url();
  await page.getByRole('button', { name: 'Relancer la recherche' }).click();
  await page.waitForURL((u) => u.pathname.startsWith('/shortlist/') && u.href !== avant);
}

test('recherche élargie puis modifiée : les immeubles sont filtrés sur leur surface totale, à chaque modification', async ({ page }) => {
  await elargirSansSurface(page);
  await modifier(page, '88');
  await expect(page.getByTestId('edit-elargie')).toBeVisible();
  for (const nom of ['maison', 'appartement', 'peu-importe'] as const) await expect(page.getByTestId('edit-type-bien').locator('input:checked'), nom).toHaveCount(0);
  await relancer(page);
  await expect(page).toHaveURL(/elargi=1/);
  await expect(page.getByTestId('result-card')).toHaveCount(2);
  await expect(page.getByTestId('result-card').filter({ hasText: IMMEUBLE_GRAND })).toHaveCount(0);
  // Seconde modification : l'origine est toujours là.
  await modifier(page, '90');
  await expect(page.getByTestId('edit-elargie')).toBeVisible();
  await relancer(page);
  await expect(page.getByTestId('result-card')).toHaveCount(2);
});

test('recherche élargie puis « peu importe » choisi explicitement : les immeubles ne sont plus filtrés', async ({ page }) => {
  await elargirSansSurface(page);
  await modifier(page, '88');
  await page.getByTestId('edit-type-bien').getByText('Peu importe').click();
  await expect(page.getByTestId('edit-elargie')).toHaveCount(0);
  await relancer(page);
  await expect(page).not.toHaveURL(/elargi=1/);
  await expect(page.getByTestId('result-card').filter({ hasText: IMMEUBLE_GRAND })).toHaveCount(1);
});
