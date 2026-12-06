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

async function typeDigitByDigit(page: import('@playwright/test').Page, selector: string, text: string) {
  await page.locator(selector).click();
  await page.keyboard.type(text, { delay: 100 });
}

test('parcours /recherche : la frappe lente n\'avance jamais seule, Continuer/Entrée oui', async ({ page }) => {
  await page.goto('/recherche');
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
  await page.waitForURL(/step=conso/);
  expect(await progressText(page)).toBe('Question 1 sur 5');
  await typeDigitByDigit(page, 'input[inputmode="decimal"]', '296');
  await page.locator('button:has-text("Continuer")').click();

  await page.waitForURL(/step=ges/);
  expect(await progressText(page)).toBe('Question 2 sur 5');
  await typeDigitByDigit(page, 'input[inputmode="decimal"]', '54');
  await page.locator('button:has-text("Continuer")').click();

  await page.waitForURL(/step=etage/);
  expect(await progressText(page)).toBe('Question 3 sur 5');
  await typeDigitByDigit(page, 'input[inputmode="numeric"]', '2');
  await page.locator('button:has-text("Continuer")').click();

  await page.waitForURL(/step=quartier/);
  expect(await progressText(page)).toBe('Question 4 sur 5');
  await page.locator('input[name="cp-13001"]').check();
  await page.locator('button:has-text("Continuer")').click();

  // Surface : question à part entière (facultative) avant « Dernière étape ».
  await page.waitForURL(/step=surface/);
  expect(await progressText(page)).toBe('Question 5 sur 5');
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

test('annonce collée (conso + étage détectés, pas de GES) : GES reste posée, quartier puis détails', async ({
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
  // ici). Conso et étage détectés -> il ne reste que GES et quartier à
  // demander -> "sur 2".
  await page.waitForURL(/step=ges/);
  expect(await progressText(page)).toBe('Question 1 sur 3');
  await typeDigitByDigit(page, 'input[inputmode="decimal"]', '54');
  await page.locator('button:has-text("Continuer")').click();

  await page.waitForURL(/step=quartier/);
  expect(await progressText(page)).toBe('Question 2 sur 3');
  await page.locator('input[name="cp-13001"]').check();
  await page.locator('button:has-text("Continuer")').click();

  await page.waitForURL(/step=surface/);
  expect(await progressText(page)).toBe('Question 3 sur 3');
  await page.locator('button:has-text("Je ne sais pas, passer")').click();

  await page.waitForURL(/step=details/);
  expect(await progressText(page)).toBe('Dernière étape');
});

test('annonce collée (conso + GES + étage détectés) : ne reste que quartier, puis détails', async ({ page }) => {
  await seedDraftAndGoToRecherche(
    page,
    { conso: 296, ges: 54, etage: 2, confidence: 0.7 },
    "Bel appartement au 2e étage. Conso 296 kWh/m2/an, GES 54 kg CO2/m2/an. Marseille."
  );

  await page.waitForURL(/step=recap/);
  await expect(page.locator('[role="progressbar"]')).toHaveCount(0);
  await page.locator('button:has-text("Continuer")').click();

  // conso, GES et étage tous détectés -> restent « quartier » et « surface » (absente de l'annonce).
  await page.waitForURL(/step=quartier/);
  expect(await progressText(page)).toBe('Question 1 sur 2');
  await page.locator('input[name="cp-13001"]').check();
  await page.locator('button:has-text("Continuer")').click();

  await page.waitForURL(/step=surface/);
  expect(await progressText(page)).toBe('Question 2 sur 2');
  await page.locator('button:has-text("Je ne sais pas, passer")').click();

  await page.waitForURL(/step=details/);
  expect(await progressText(page)).toBe('Dernière étape');
});

// --- Finitions : étage facultatif, aide « Tout Marseille », date improbable, garde-fou de volume ---

test('étape étage : facultative (Continuer actif champ vide, avec ou sans GES)', async ({ page }) => {
  await page.goto('/recherche?step=etage');
  await expect(page.locator('button:has-text("Continuer")')).toBeEnabled();
  await expect(page.locator('button:has-text("Je ne sais pas, passer")')).toBeVisible();
});

test('étape quartier : « Décoche pour choisir des arrondissements » sous « Tout Marseille » coché', async ({ page }) => {
  await page.goto('/recherche?step=quartier');
  const hint = page.locator('[data-testid="tout-marseille-hint"]');
  await expect(hint).toHaveCount(0);
  await page.locator('input[name="tout-marseille"]').check();
  await expect(hint).toHaveText('Décoche pour choisir des arrondissements');
  await page.locator('input[name="tout-marseille"]').uncheck();
  await expect(hint).toHaveCount(0);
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
  await page.waitForURL(/step=conso/);
  await typeDigitByDigit(page, 'input[inputmode="decimal"]', '150');
  await page.locator('button:has-text("Continuer")').click();
  await page.waitForURL(/step=ges/);
  await page.locator('button:has-text("Je ne sais pas, passer")').click();
  await page.waitForURL(/step=etage/);
  await page.locator('button:has-text("Je ne sais pas, passer")').click(); // l'étage n'est plus exigé
  await page.waitForURL(/step=quartier/);
  await page.locator('input[name="tout-marseille"]').check();
  await page.locator('button:has-text("Continuer")').click();
  await page.waitForURL(/step=surface/);
  await page.locator('button:has-text("Je ne sais pas, passer")').click();
  await page.waitForURL(/step=details/);

  await page.locator('button:has-text("Voir les résultats")').click();
  await expect(page.getByText('Indique le GES ou la surface')).toBeVisible();
  await expect(page.getByText('Surface habitable (m²)')).toBeVisible(); // le panneau de détails s'est ouvert
  expect(stepOf(page.url())).toBe('details');
});
