import { test, expect } from '@playwright/test';

// Non-régression : un bug en prod faisait sauter à l'étape suivante dès le
// premier chiffre tapé dans un champ numérique (ex. "2" au lieu de "296"),
// parce que l'étape affichée était recalculée à chaque rendu à partir des
// réponses tant que l'URL n'avait pas de `?step=` explicite (cf.
// app/recherche/page.tsx). On tape ici chiffre par chiffre, avec un délai
// (jamais `fill()`, qui pose la valeur d'un coup et ne reproduirait pas le
// bug), et on vérifie que l'écran ne change qu'au clic sur "Continuer" ou à
// la touche Entrée — jamais pendant la frappe.

function stepOf(url: string): string | null {
  return new URL(url).searchParams.get('step');
}

type P = import('@playwright/test').Page;

/** Première question : « Maison ou appartement ? » (un clic avance). */
async function chooseType(page: P, type: 'maison' | 'appartement' | 'peu-importe' = 'appartement') {
  await page.waitForURL(/step=typebien/);
  await page.locator(`[data-testid="type-${type}"]`).click();
}

/** Saisie assistée : tape le texte, attend les suggestions, choisit celle dont le texte correspond. */
async function pickPlace(page: P, typed: string, optionText: RegExp | string) {
  await page.locator('input[role="combobox"]').fill(typed);
  await page.locator('[role="option"]').filter({ hasText: optionText }).first().click();
}

async function typeDigitByDigit(page: import('@playwright/test').Page, selector: string, text: string) {
  await page.locator(selector).click();
  await page.keyboard.type(text, { delay: 100 });
}

test('parcours /recherche : la frappe lente n\'avance jamais seule, Continuer/Entrée oui', async ({ page }) => {
  await page.goto('/recherche');
  await chooseType(page);
  await page.waitForURL(/step=conso/);

  // Étape "conso" : la frappe ne doit jamais faire avancer l'écran, et la
  // valeur tapée ne doit pas être tronquée.
  await typeDigitByDigit(page, 'input[inputmode="decimal"]', '296');
  expect(stepOf(page.url())).toBe('conso');
  await expect(page.locator('input[inputmode="decimal"]')).toHaveValue('296');

  // Le bouton "Continuer" doit être activé (valeur valide) et faire avancer.
  await expect(page.locator('button:has-text("Continuer")')).toBeEnabled();
  await page.locator('button:has-text("Continuer")').click();
  await page.waitForURL(/step=ges/);

  // Étape "ges" : même vérification, puis avance via la touche Entrée.
  await typeDigitByDigit(page, 'input[inputmode="decimal"]', '8');
  expect(stepOf(page.url())).toBe('ges');
  await page.keyboard.press('Enter');
  await page.waitForURL(/step=etage/);

  // Étape "etage" : la frappe lente ne doit toujours pas avancer, et la
  // valeur tapée doit être intacte.
  await typeDigitByDigit(page, 'input[inputmode="numeric"]', '12');
  expect(stepOf(page.url())).toBe('etage');
  await expect(page.locator('input[inputmode="numeric"]')).toHaveValue('12');
});

test('étape "conso" : le bouton Continuer reste désactivé tant que le champ est vide', async ({ page }) => {
  await page.goto('/recherche');
  await chooseType(page);
  await page.waitForURL(/step=conso/);
  await expect(page.locator('button:has-text("Continuer")')).toBeDisabled();

  await typeDigitByDigit(page, 'input[inputmode="decimal"]', '2');
  await expect(page.locator('button:has-text("Continuer")')).toBeEnabled();
  expect(stepOf(page.url())).toBe('conso');
});

// Non-régression : la barre de progression affichait "Question 1 sur 4" sur
// l'étape finale "Dernière étape" (bug introduit par le correctif ci-dessus,
// qui fixe `step` dans l'URL sans ajuster le calcul de X/N : `indexOf` d'une
// étape hors de QUESTION_STEPS vaut -1, ramené à 0 par le `Math.max`
// précédent). X/N doivent refléter le rang dans les questions réellement
// posées, en tenant compte de ce qui est déjà détecté dans l'annonce collée.

async function progressText(page: import('@playwright/test').Page): Promise<string> {
  return page.locator('[role="progressbar"]').innerText();
}

test('parcours manuel complet : progression correcte à chaque écran', async ({ page }) => {
  await page.goto('/recherche');
  await page.waitForURL(/step=typebien/);
  expect(await progressText(page)).toBe('Question 1 sur 6');
  await chooseType(page);
  await page.waitForURL(/step=conso/);
  expect(await progressText(page)).toBe('Question 2 sur 6');
  await typeDigitByDigit(page, 'input[inputmode="decimal"]', '296');
  await page.locator('button:has-text("Continuer")').click();

  await page.waitForURL(/step=ges/);
  expect(await progressText(page)).toBe('Question 3 sur 6');
  await typeDigitByDigit(page, 'input[inputmode="decimal"]', '54');
  await page.locator('button:has-text("Continuer")').click();

  await page.waitForURL(/step=etage/);
  expect(await progressText(page)).toBe('Question 4 sur 6');
  await typeDigitByDigit(page, 'input[inputmode="numeric"]', '2');
  await page.locator('button:has-text("Continuer")').click();

  await page.waitForURL(/step=lieu/);
  expect(await progressText(page)).toBe('Question 5 sur 6');
  await pickPlace(page, '13001', 'Marseille 1er');
  await expect(page.locator('[data-testid="lieu-chip"]')).toHaveText(/13001 Marseille 1er/);
  await page.locator('button:has-text("Continuer")').click();

  // Surface : question à part entière (facultative) avant « Dernière étape ».
  await page.waitForURL(/step=surface/);
  expect(await progressText(page)).toBe('Question 6 sur 6');
  await typeDigitByDigit(page, 'input[inputmode="decimal"]', '54');
  await page.locator('button:has-text("Continuer")').click();

  await page.waitForURL(/step=details/);
  expect(await progressText(page)).toBe('Dernière étape');
});

/**
 * Page neutre (pas /recherche, qui déclenche déjà son propre router.replace
 * vers ?step=conso dès le montage) avant d'injecter le brouillon en
 * sessionStorage : évite une course entre ce replace et la navigation
 * suivante vers /recherche.
 */
async function seedDraftAndGoToRecherche(page: import('@playwright/test').Page, parsed: object, raw: string) {
  await page.goto('/mentions-legales');
  await page.evaluate(
    ({ parsed, raw }) => {
      window.sessionStorage.setItem('ouestcebien:recherche-draft', JSON.stringify({ raw, parsed }));
    },
    { parsed, raw }
  );
  await page.goto('/recherche');
}

test('annonce collée (conso + étage détectés, pas de GES) : GES reste posée, lieu puis détails', async ({
  page,
}) => {
  await seedDraftAndGoToRecherche(
    page,
    { conso: 296, etage: 2, confidence: 0.5 },
    "Bel appartement au 2e étage. Conso 296 kWh/m2/an. Marseille."
  );

  // Récap : aucune "Question X sur N" parasite (pas de barre de progression
  // du tout sur cet écran).
  await page.waitForURL(/step=recap/);
  // Par rôle, pas par texte : `text=` matchait aussi #__next-route-announcer__
  // (zone aria-live de Next qui répète le titre après une navigation client,
  // présente ou non selon le timing) -> violation du mode strict intermittente.
  await expect(page.getByRole('heading', { name: /On a compris ça/ })).toBeVisible();
  await expect(page.locator('[role="progressbar"]')).toHaveCount(0);
  await page.locator('button:has-text("Continuer")').click();

  // GES n'est jamais sautée au seul prétexte que l'étage est connu — elle ne
  // l'est que si le GES lui-même a déjà été détecté (ce n'est pas le cas
  // ici). Conso et étage détectés -> il ne reste que le type de bien, GES et le lieu à
  // demander (plus la surface).
  await page.waitForURL(/step=typebien/);
  expect(await progressText(page)).toBe('Question 1 sur 4');
  await chooseType(page);

  await page.waitForURL(/step=ges/);
  expect(await progressText(page)).toBe('Question 2 sur 4');
  await typeDigitByDigit(page, 'input[inputmode="decimal"]', '54');
  await page.locator('button:has-text("Continuer")').click();

  await page.waitForURL(/step=lieu/);
  expect(await progressText(page)).toBe('Question 3 sur 4');
  await pickPlace(page, '13001', 'Marseille 1er');
  await page.locator('button:has-text("Continuer")').click();

  await page.waitForURL(/step=surface/);
  expect(await progressText(page)).toBe('Question 4 sur 4');
  await page.locator('button:has-text("Je ne sais pas, passer")').click();

  await page.waitForURL(/step=details/);
  expect(await progressText(page)).toBe('Dernière étape');
});

test('annonce collée (conso + GES + étage détectés) : ne reste que type de bien et lieu, puis détails', async ({ page }) => {
  await seedDraftAndGoToRecherche(
    page,
    { conso: 296, ges: 54, etage: 2, confidence: 0.7 },
    "Bel appartement au 2e étage. Conso 296 kWh/m2/an, GES 54 kg CO2/m2/an. Marseille."
  );

  await page.waitForURL(/step=recap/);
  await expect(page.locator('[role="progressbar"]')).toHaveCount(0);
  await page.locator('button:has-text("Continuer")').click();

  // conso, GES et étage tous détectés -> restent le type de bien, le lieu et « surface » (absente de l'annonce).
  await page.waitForURL(/step=typebien/);
  expect(await progressText(page)).toBe('Question 1 sur 3');
  await chooseType(page);
  await page.waitForURL(/step=lieu/);
  expect(await progressText(page)).toBe('Question 2 sur 3');
  await pickPlace(page, '13001', 'Marseille 1er');
  await page.locator('button:has-text("Continuer")').click();

  await page.waitForURL(/step=surface/);
  expect(await progressText(page)).toBe('Question 3 sur 3');
  await page.locator('button:has-text("Je ne sais pas, passer")').click();

  await page.waitForURL(/step=details/);
  expect(await progressText(page)).toBe('Dernière étape');
});

// --- France entière : lieu et type de bien lus dans l'annonce (texte ou capture) préremplissent le parcours ---

test('annonce lue à Paris 20e (75020), appartement : récap avec lieu et type, puis seule la surface est demandée', async ({ page }) => {
  await seedDraftAndGoToRecherche(
    page,
    { conso: 212, ges: 41, etage: 3, nbNiveaux: 4, codePostal: '75020', typeBien: 'appartement', confidence: 1 },
    'Appartement 2 pièces, Paris 20e, 3e étage sur 4. Conso 212 kWh/m2/an, GES 41 kg CO2/m2/an.'
  );
  await page.waitForURL(/step=recap/);
  await expect(page.getByText('75020 Paris 20e')).toBeVisible();
  await expect(page.getByText('Appartement', { exact: true })).toBeVisible();
  await page.locator('button:has-text("Continuer")').click();
  await page.waitForURL(/step=surface/); // ni « Maison ou appartement ? » ni « Où est le bien ? »
  expect(await progressText(page)).toBe('Question 1 sur 1');
});

test('maison lue (Pau 64000) : l’étage et les étages de l’immeuble ne sont jamais demandés ; les valeurs lues ne partent pas', async ({ page }) => {
  await seedDraftAndGoToRecherche(
    page,
    { conso: 187, ges: 36, etage: 0, nbNiveaux: 2, codePostal: '64000', typeBien: 'maison', confidence: 1 },
    'Maison 5 pièces, Pau 64000.'
  );
  await page.waitForURL(/step=recap/);
  await page.locator('button:has-text("Continuer")').click();
  await page.waitForURL(/step=surface/);
  await page.locator('button:has-text("Je ne sais pas, passer")').click();
  await page.waitForURL(/step=details/);
  await expect(page.getByLabel(/Nombre d.étages de l.immeuble/)).toHaveCount(0);
  await expect(page.getByLabel(/Étage/)).toHaveCount(0);
});

test('brouillon non fiable : code postal à 5 chiffres exigé et type de bien connu, sinon écartés et redemandés', async ({ page }) => {
  await seedDraftAndGoToRecherche(page, { conso: 187, ges: 36, etage: 1, codePostal: '6400', typeBien: 'château', confidence: 1 }, '');
  await page.waitForURL(/step=recap/);
  await page.locator('button:has-text("Continuer")').click();
  await page.waitForURL(/step=typebien/);
  await chooseType(page);
  await page.waitForURL(/step=lieu/);
});

// --- Finitions : étage facultatif, aide « Tout Marseille », date improbable, garde-fou de volume ---

test('étape étage : facultative (Continuer actif champ vide, avec ou sans GES)', async ({ page }) => {
  await page.goto('/recherche?step=etage');
  await expect(page.locator('button:has-text("Continuer")')).toBeEnabled();
  await expect(page.locator('button:has-text("Je ne sais pas, passer")')).toBeVisible();
});

test('étape lieu : « Toute la ville » pour Marseille, Paris et Lyon ; un seul chip, la saisie est bloquée', async ({ page }) => {
  await page.goto('/recherche?step=lieu');
  const chips = page.locator('[data-testid="lieu-chip"]');
  await page.locator('input[role="combobox"]').fill('marseille');
  const first = page.locator('[role="option"]').first();
  await expect(first).toHaveAttribute('data-kind', 'ville');
  await expect(first).toContainText('Toute la ville · Marseille');
  await first.click();
  await expect(chips).toHaveCount(1);
  await expect(chips).toHaveText(/Toute la ville : Marseille/);
  await expect(page.locator('input[role="combobox"]')).toBeDisabled();
  await expect(page.locator('[data-testid="lieu-whole-hint"]')).toHaveText('Pour choisir des codes postaux précis, retire « Toute la ville ».');
  await page.getByRole('button', { name: /Retirer Toute la ville : Marseille/ }).click();
  await expect(chips).toHaveCount(0);
  await expect(page.locator('input[role="combobox"]')).toBeEnabled();

  await page.locator('input[role="combobox"]').fill('paris');
  await expect(page.locator('[role="option"]').first()).toContainText('Toute la ville · Paris');
  await page.locator('[role="option"]').first().click();
  await expect(chips).toHaveText(/Toute la ville : Paris/);
});

test('étape lieu : accents, tirets et ST/SAINT sont indifférents ; un code postal multi-communes propose chaque commune', async ({ page }) => {
  await page.goto('/recherche?step=lieu');
  const input = page.locator('input[role="combobox"]');
  for (const typed of ['st etienne', 'Saint-Étienne', 'SAINT ETIENNE']) {
    await input.fill(typed);
    await expect(page.locator('[role="option"]').filter({ hasText: /Saint-Etienne|Saint-Étienne/ }).first(), typed).toBeVisible();
  }
  await input.fill('77700');
  expect(await page.locator('[role="option"]').count()).toBeGreaterThan(1);
  await input.fill('zzzzzz');
  await expect(page.locator('[data-testid="lieu-none"]')).toBeVisible();
});

test('étape lieu : une zone d’outre-mer affiche l’encart d’information (non bloquant), pas une zone de France hexagonale', async ({ page }) => {
  await page.goto('/recherche?step=lieu');
  await pickPlace(page, '13001', /Marseille/);
  await expect(page.locator('[data-testid="lieu-chip"]')).toHaveCount(1);
  await expect(page.getByTestId('outre-mer-encart')).toHaveCount(0);
  await page.locator('[data-testid="lieu-chip"] button').click();
  await pickPlace(page, '97200', /97200/);
  await expect(page.locator('[data-testid="lieu-chip"]')).toHaveCount(1);
  await expect(page.getByTestId('outre-mer-encart')).toContainText('Bien situé en outre-mer');
  await expect(page.locator('input[role="combobox"]')).toBeEnabled(); // non bloquant : la saisie et la suite restent possibles
});

test('étape lieu : cinq codes postaux au plus, un chip chacun, retrait possible', async ({ page }) => {
  await page.goto('/recherche?step=lieu');
  for (const cp of ['75015', '69003', '33000', '31000', '44000']) await pickPlace(page, cp, cp);
  const chips = page.locator('[data-testid="lieu-chip"]');
  await expect(chips).toHaveCount(5);
  await expect(page.locator('[data-testid="lieu-limit"]')).toHaveText('Cinq codes postaux au plus. Retire-en un pour en ajouter un autre.');
  await expect(page.locator('input[role="combobox"]')).toBeDisabled();
  await page.getByRole('button', { name: /^Retirer 75015/ }).click();
  await expect(chips).toHaveCount(4);
  await expect(page.locator('input[role="combobox"]')).toBeEnabled();
});

test('étape lieu : l’ancien lien ?step=quartier ouvre la même étape', async ({ page }) => {
  await page.goto('/recherche?step=quartier');
  await expect(page.getByRole('heading', { name: /Où est le bien/ })).toBeVisible();
});

test('maison : l’étage n’est jamais posé et ne compte pas dans la progression', async ({ page }) => {
  await page.goto('/recherche');
  await chooseType(page, 'maison');
  await page.waitForURL(/step=conso/);
  expect(await progressText(page)).toBe('Question 2 sur 5');
  await typeDigitByDigit(page, 'input[inputmode="decimal"]', '150');
  await page.locator('button:has-text("Continuer")').click();
  await page.waitForURL(/step=ges/);
  expect(await progressText(page)).toBe('Question 3 sur 5');
  await page.locator('button:has-text("Je ne sais pas, passer")').click();
  await page.waitForURL(/step=lieu/); // pas de step=etage
  expect(await progressText(page)).toBe('Question 4 sur 5');
});

test('type de bien : « Peu importe » avance aussi, et le choix est conservé en revenant en arrière', async ({ page }) => {
  await page.goto('/recherche');
  await page.waitForURL(/step=typebien/);
  await expect(page.locator('[data-testid="type-maison"]')).toHaveText('Une maison');
  await expect(page.locator('[data-testid="type-appartement"]')).toHaveText('Un appartement');
  await expect(page.locator('[data-testid="type-peu-importe"]')).toHaveText('Peu importe');
  await page.locator('[data-testid="type-peu-importe"]').click();
  await page.waitForURL(/step=conso/);
});

test('date du DPE improbable : avertissement avant juillet 2021 et dans le futur, rien pour une date plausible', async ({ page }) => {
  await page.goto('/recherche?step=details');
  await page.locator('summary:has-text("Ajouter des détails")').click();
  const date = page.locator('input[type="date"]');
  const warning = page.locator('[data-testid="date-warning"]');

  await date.fill('2026-05-19');
  await expect(warning).toHaveCount(0);
  await date.fill('2021-06-30');
  await expect(warning).toContainText('trop ancienne');
  await date.fill('2021-07-01');
  await expect(warning).toHaveCount(0);
  await date.fill('2099-01-01');
  await expect(warning).toContainText('dans le futur');
});

test('garde-fou de volume : conso seule (ni GES ni surface) refusée, avec le champ surface ouvert et le message', async ({ page }) => {
  await page.goto('/recherche');
  await chooseType(page);
  await page.waitForURL(/step=conso/);
  await typeDigitByDigit(page, 'input[inputmode="decimal"]', '150');
  await page.locator('button:has-text("Continuer")').click();
  await page.waitForURL(/step=ges/);
  await page.locator('button:has-text("Je ne sais pas, passer")').click();
  await page.waitForURL(/step=etage/);
  await page.locator('button:has-text("Je ne sais pas, passer")').click(); // l'étage n'est plus exigé
  await page.waitForURL(/step=lieu/);
  await pickPlace(page, 'marseille', 'Toute la ville');
  await page.locator('button:has-text("Continuer")').click();
  await page.waitForURL(/step=surface/);
  await page.locator('button:has-text("Je ne sais pas, passer")').click();
  await page.waitForURL(/step=details/);

  await page.locator('button:has-text("Voir les résultats")').click();
  await expect(page.getByText('Indique le GES ou la surface')).toBeVisible();
  await expect(page.getByText('Surface habitable (m²)')).toBeVisible(); // le panneau de détails s'est ouvert
  expect(stepOf(page.url())).toBe('details');
});

test('« Ajouter des détails » : un seul champ « Nombre d’étages de l’immeuble », avec son aide ; plus de « niveaux max » ni de « au total »', async ({ page }) => {
  await page.goto('/recherche?step=details');
  await page.locator('summary:has-text("Ajouter des détails")').click();
  await expect(page.getByLabel("Nombre d'étages de l'immeuble (facultatif)")).toHaveCount(1);
  await expect(page.getByText("Si l'annonce dit 3e étage sur 4, mets 4")).toBeVisible();
  await expect(page.getByText(/Nb niveaux max/)).toHaveCount(0);
  await expect(page.getByText(/au total/)).toHaveCount(0);
  expect(await page.locator('[data-testid="detail-nb-niveaux"]').count()).toBe(1);
});

test('nombre collé trop long puis réseau coupé : messages en français à l’écran', async ({ page }) => {
  await page.route('**/api/queries', (route) => route.abort());
  const lancer = async (conso: string) => {
    await page.goto('/recherche');
    await chooseType(page);
    await page.waitForURL(/step=conso/);
    await page.getByPlaceholder('ex. 206').fill(conso);
    await page.locator('button:has-text("Continuer")').click();
    await page.waitForURL(/step=ges/);
    await page.getByPlaceholder('ex. 8').fill('8');
    await page.locator('button:has-text("Continuer")').click();
    await page.waitForURL(/step=etage/);
    await page.locator('input[inputmode="numeric"]').fill('2');
    await page.locator('button:has-text("Continuer")').click();
    await page.waitForURL(/step=lieu/);
    await pickPlace(page, '13001', 'Marseille 1er');
    await page.locator('button:has-text("Continuer")').click();
    await page.waitForURL(/step=surface/);
    await page.getByPlaceholder(/./).first().fill('54');
    await page.locator('button:has-text("Continuer")').click();
    await page.waitForURL(/step=details/);
    await page.locator('form button[type="submit"]').last().click();
  };

  await lancer('1'.repeat(101));
  await page.waitForURL(/step=conso/);
  await expect(page.getByText('Ce texte est trop long : saisis seulement le nombre (par exemple 206).')).toBeVisible();

  await lancer('206');
  await expect(page.getByText('La connexion a échoué. Vérifie ta connexion internet et réessaie.')).toBeVisible();
});

test('serveur lent : la saisie ne change jamais d’écran, l’adresse suit sans attendre le serveur', async ({ page }) => {
  // Sur un serveur en production, chaque navigation demande le rendu de la page : on le fait durer.
  await page.route('**/*', async (route) => {
    if (route.request().headers()['rsc']) await new Promise((r) => setTimeout(r, 8000));
    await route.continue().catch(() => undefined);
  });
  await page.goto('/recherche');
  await page.locator('[data-testid="type-appartement"]').click(); // sans attendre l'adresse : c'est le cas du défaut
  for (const [champ, texte, etape] of [['ex. 206', '335', 'conso'], ['ex. 8', '12', 'ges']]) {
    const input = page.getByPlaceholder(champ);
    await input.pressSequentially(texte, { delay: 150, timeout: 3000 });
    await expect(input).toHaveValue(texte);
    expect(stepOf(page.url())).toBe(etape);
    await input.press('Enter');
  }
  await expect(page.getByPlaceholder('ex. 3')).toBeVisible();
});
