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
  expect(await progressText(page)).toBe('Question 1 sur 4');
  await typeDigitByDigit(page, 'input[inputmode="decimal"]', '296');
  await page.locator('button:has-text("Continuer")').click();

  await page.waitForURL(/step=ges/);
  expect(await progressText(page)).toBe('Question 2 sur 4');
  await typeDigitByDigit(page, 'input[inputmode="decimal"]', '54');
  await page.locator('button:has-text("Continuer")').click();

  await page.waitForURL(/step=etage/);
  expect(await progressText(page)).toBe('Question 3 sur 4');
  await typeDigitByDigit(page, 'input[inputmode="numeric"]', '2');
  await page.locator('button:has-text("Continuer")').click();

  await page.waitForURL(/step=quartier/);
  expect(await progressText(page)).toBe('Question 4 sur 4');
  await page.locator('input[name="cp-13001"]').check();
  await page.locator('button:has-text("Continuer")').click();

  await page.waitForURL(/step=details/);
  expect(await progressText(page)).toBe('Dernière étape');
});

test('annonce collée (conso + étage détectés) : ne reste que quartier et détails', async ({ page }) => {
  // Page neutre d'abord (pas /recherche, qui déclenche déjà son propre
  // router.replace vers ?step=conso dès le montage) : évite une course entre
  // ce replace et la navigation suivante vers /recherche.
  await page.goto('/mentions-legales');
  await page.evaluate(() => {
    window.sessionStorage.setItem(
      'ouestcebien:recherche-draft',
      JSON.stringify({
        raw: "Bel appartement au 2e étage. Conso 296 kWh/m2/an. Marseille.",
        parsed: { conso: 296, etage: 2, confidence: 0.5 },
      })
    );
  });
  await page.goto('/recherche');

  // Récap : aucune "Question X sur N" parasite (pas de barre de progression
  // du tout sur cet écran).
  await page.waitForURL(/step=recap/);
  await expect(page.locator('text=On a compris ça')).toBeVisible();
  await expect(page.locator('[role="progressbar"]')).toHaveCount(0);
  await page.locator('button:has-text("Continuer")').click();

  // conso et étage détectés -> ges considéré répondu (substituable par
  // l'étage) -> seule la question "quartier" reste réellement posée.
  await page.waitForURL(/step=quartier/);
  expect(await progressText(page)).toBe('Question 1 sur 1');
  await page.locator('input[name="cp-13001"]').check();
  await page.locator('button:has-text("Continuer")').click();

  await page.waitForURL(/step=details/);
  expect(await progressText(page)).toBe('Dernière étape');
});
