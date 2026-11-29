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
