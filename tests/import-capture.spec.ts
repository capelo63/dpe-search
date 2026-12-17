import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';

// Import par capture d'écran (lecture dans le navigateur).
// Lecteur factice injecté (globalThis.__CAPTURE_READER__, hors production
// seulement) pour la vitesse — sauf le dernier test, qui exécute le VRAI OCR
// sur une image synthétique dessinée ici (étiquettes inventées, aucune marque).

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

const REL_OK = { consoKwh: 'ancre', gesKg: 'ancre', surface: 'ancre', etage: 'ancre', anneeConstruction: 'absent', dateDpe: 'absent', arrondissement: 'absent', codePostal: 'absent', typeBien: 'absent' };

function extracted(over: Record<string, unknown> = {}, rel: Record<string, string> = {}) {
  return {
    consoKwh: 172, gesKg: 26, surface: 50.1, etage: 5, anneeConstruction: null, dateDpe: null, arrondissement: null, codePostal: null, typeBien: null,
    ...over,
    reliability: { ...REL_OK, ...rel },
  };
}

async function injectReader(page: Page, result: unknown) {
  await page.addInitScript((r) => {
    (globalThis as unknown as { __CAPTURE_READER__: unknown }).__CAPTURE_READER__ = { read: async () => r };
  }, result);
}

async function pasteImage(page: Page) {
  await page.evaluate((b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], 'capture.png', { type: 'image/png' }));
    document.querySelector('[data-testid=capture-dropzone]')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, PNG_1X1.toString('base64'));
}

async function dropImage(page: Page) {
  await page.evaluate((b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], 'capture.png', { type: 'image/png' }));
    const zone = document.querySelector('[data-testid=capture-dropzone]')!;
    zone.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, PNG_1X1.toString('base64'));
}

/** Attend l'hydratation React de la zone (next dev) : le geste n'est joué qu'une fois, sans être perdu. */
async function hydrated(page: Page) {
  await page.waitForFunction(() => {
    const z = document.querySelector('[data-testid=capture-dropzone]');
    return !!z && Object.keys(z).some((k) => k.startsWith('__reactProps'));
  });
}

/** Joue le geste une fois la zone hydratée ; attend la navigation vers /recherche (aperçu 400 ms + analyse). */
async function untilNavigated(page: Page, gesture: () => Promise<void>) {
  await hydrated(page);
  await gesture();
  await page.waitForURL((u) => u.pathname !== '/', { timeout: 10_000 });
}

const DRAFT_KEY = 'ouestcebien:recherche-draft';

async function seedDraft(page: Page, draft: object) {
  await page.goto('/mentions-legales');
  await page.evaluate(([k, d]) => window.sessionStorage.setItem(k as string, JSON.stringify(d)), [DRAFT_KEY, draft]);
  await page.goto('/recherche');
}

test('accueil : zone de collage focusable, lien fichier, aide dépliable, saisie manuelle toujours visible', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Colle ou dépose la capture du diagnostic' })).toBeVisible();
  const zone = page.getByRole('group', { name: 'Zone de collage de la capture' });
  await expect(zone).toBeVisible();
  await expect(zone).toHaveAttribute('tabindex', '0');
  await expect(page.getByTestId('capture-dropzone')).toHaveAttribute('role', 'group');
  // Un seul vrai bouton à l'intérieur (pas d'imbrication de contrôles interactifs) en pointeur souris.
  await expect(zone.locator('[role=button]')).toHaveCount(0);
  const box = await zone.boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(150);
  expect(box!.height).toBeLessThanOrEqual(175);
  await expect(zone).toContainText('Clique ici, puis colle ta capture (Ctrl+V / ⌘V)'); // dans le DOM (masqué en pointeur tactile)
  await expect(zone.getByTestId('capture-pick')).toHaveText('ou choisis un fichier');
  await expect(page.locator('#annonce')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Je saisis les valeurs moi-même' })).toBeVisible();
  await page.getByRole('button', { name: 'Comment faire ?' }).click();
  const help = page.getByTestId('capture-help');
  await expect(help).toContainText('Performance énergétique');
  await expect(help).toContainText('Win+Maj+S');
  await expect(help.locator('svg')).toBeVisible();
  const portals = help.getByTestId('capture-help-portals');
  await expect(portals.locator('li')).toHaveCount(3);
  await expect(portals).toContainText("Bien'ici");
  await expect(portals).toContainText('Voir plus');
  await expect(portals).toContainText('Voir en détails le bilan énergie');
  // Fichier : toute image (galerie sur mobile).
  await expect(page.getByTestId('capture-file')).toHaveAttribute('accept', 'image/*');
});

const FORBIDDEN = [/Colle le texte/i, /texte de l.annonce/i, /Colle l.annonce/i, /Tu colles l.annonce/i];

test('textes : plus aucune mention du collage du texte de l’annonce (pages affichées + métadonnées)', async ({ page }) => {
  for (const path of ['/', '/recherche', '/recherche?step=edition', '/mentions-legales', '/confidentialite', '/contact']) {
    await page.goto(path);
    const shown = (await page.locator('body').innerText()) + '\n' + (await page.title());
    const metas = await page.locator('meta[name=description], meta[property="og:title"], meta[property="og:description"], meta[name="twitter:title"], meta[name="twitter:description"]').evaluateAll((els) => els.map((e) => e.getAttribute('content') ?? ''));
    for (const re of FORBIDDEN) {
      expect(shown, `${path} affiche ${re}`).not.toMatch(re);
      expect(metas.join('\n'), `${path} (meta) contient ${re}`).not.toMatch(re);
    }
  }
});

test('accueil : trois étapes « Comment ça marche » et aide, textes cibles', async ({ page }) => {
  await page.goto('/');
  const how = page.locator('#comment-ca-marche');
  await expect(how).toContainText("Tu déposes une capture du diagnostic énergétique de l'annonce.");
  await expect(how).toContainText('On lit les valeurs et on cherche dans les bases publiques.');
  await expect(how).toContainText('Tu vois les adresses probables, classées par fiabilité.');
  await page.getByRole('button', { name: 'Comment faire ?' }).click();
  await expect(page.getByTestId('capture-help')).toContainText(
    'Sur l\'annonce, clique sur l\'étiquette du DPE pour ouvrir la fenêtre "Performance énergétique". Fais une capture de cette fenêtre (Windows : Win+Maj+S, Mac : Maj+⌘+4, téléphone : captures d\'écran), puis colle-la ici.'
  );
});

test('pointeur tactile : bouton « Choisir une photo ou une capture » mis en avant, phrase Ctrl+V masquée (et inversement au clavier/souris)', async ({ page }, testInfo) => {
  await page.goto('/');
  const zone = page.getByTestId('capture-dropzone');
  const coarse = await page.evaluate(() => matchMedia('(pointer: coarse)').matches);
  expect(coarse).toBe(testInfo.project.name === 'mobile-chromium');
  if (coarse) {
    await expect(zone.getByRole('button', { name: 'Choisir une photo ou une capture' })).toBeVisible();
    await expect(zone.getByText('Clique ici, puis colle ta capture (Ctrl+V / ⌘V)')).toBeHidden();
  } else {
    await expect(zone.getByRole('button', { name: 'Choisir une photo ou une capture' })).toBeHidden();
    await expect(zone.getByText('Clique ici, puis colle ta capture (Ctrl+V / ⌘V)')).toBeVisible();
  }
});

test('accueil : focus clavier visible (bordure pleine) sur la zone', async ({ page }) => {
  await page.goto('/');
  const zone = page.getByTestId('capture-dropzone');
  await hydrated(page);
  await zone.focus();
  await expect(zone).toBeFocused();
  expect(await zone.evaluate((el) => getComputedStyle(el).borderTopStyle)).toBe('solid');
});

test('collage (ClipboardEvent sur la zone) : aperçu d’abord, puis analyse automatique avec étapes ; hauteur stable', async ({ page }) => {
  // Lecteur lent : laisse le temps d’observer l’aperçu et l’analyse.
  await page.addInitScript((r) => {
    (globalThis as unknown as { __CAPTURE_READER__: unknown }).__CAPTURE_READER__ = {
      read: () => new Promise((res) => setTimeout(() => res(r), 2500)),
    };
  }, extracted());
  await page.goto('/');
  await hydrated(page);
  await pasteImage(page);
  const thumb = page.getByTestId('capture-thumb');
  await expect(thumb).toBeVisible();
  await expect(page.getByTestId('capture-dropzone')).toHaveCount(0);
  const block = page.getByTestId('capture-preview-block');
  const h0 = (await block.boundingBox())!.height;
  await expect(page.getByText('Lecture de la capture…')).toBeVisible({ timeout: 5000 });
  expect(Math.abs((await block.boundingBox())!.height - h0)).toBeLessThan(2); // pas de saut de mise en page
  await expect(page.getByRole('progressbar')).toBeVisible();
  await expect(page.getByTestId('capture-live')).toContainText('Analyse en cours');
  await page.waitForURL(/\/recherche/);
  await expect(page.getByRole('heading', { name: /On a lu ça sur ta capture/ })).toBeVisible();
  await expect(page.locator('img[alt^="Aperçu local"]')).toBeVisible(); // miniature conservée dans le récap
});

test('collage sans image dans le presse-papiers : message discret, la zone reste utilisable', async ({ page }) => {
  await injectReader(page, extracted());
  await page.goto('/');
  await hydrated(page);
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.setData('text/plain', 'du texte');
    document.querySelector('[data-testid=capture-dropzone]')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await expect(page.getByTestId('capture-noclipboard')).toHaveText("Aucune image dans le presse-papiers. Copie d'abord ta capture.");
  await expect(page.getByTestId('capture-dropzone')).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/');
  // …et un vrai collage d'image fonctionne ensuite.
  await pasteImage(page);
  await expect(page.getByTestId('capture-thumb')).toBeVisible();
});

test('« Changer d’image » pendant l’analyse : lecture annulée, résultat tardif ignoré, retour à la zone', async ({ page }) => {
  await page.addInitScript((r) => {
    (globalThis as unknown as { __CAPTURE_READER__: unknown }).__CAPTURE_READER__ = {
      read: () => new Promise((res) => setTimeout(() => res(r), 3000)),
    };
  }, extracted());
  await page.goto('/');
  await hydrated(page);
  await pasteImage(page);
  await expect(page.getByText('Lecture de la capture…')).toBeVisible({ timeout: 5000 });
  await page.getByRole('button', { name: "Changer d'image" }).click();
  await expect(page.getByTestId('capture-dropzone')).toBeVisible();
  await expect(page.getByTestId('capture-thumb')).toHaveCount(0);
  // Le résultat du lecteur arrive après 3 s : il ne doit ni naviguer ni écrire de brouillon.
  await page.waitForTimeout(3500);
  expect(new URL(page.url()).pathname).toBe('/');
  expect(await page.evaluate((k) => window.sessionStorage.getItem(k), DRAFT_KEY)).toBeNull();
  // Une nouvelle image repart proprement.
  await page.setInputFiles('[data-testid=capture-file]', { name: 'c.png', mimeType: 'image/png', buffer: PNG_1X1 });
  await expect(page.getByTestId('capture-thumb')).toBeVisible();
});

test('échec de lecture : miniature conservée, message du diagnostic, « Changer d’image » proposé', async ({ page }) => {
  await injectReader(page, extracted({ consoKwh: null, gesKg: null, surface: null, etage: null }, { consoKwh: 'absent', gesKg: 'absent', surface: 'absent', etage: 'absent' }));
  await page.goto('/');
  await hydrated(page);
  await page.setInputFiles('[data-testid=capture-file]', { name: 'c.png', mimeType: 'image/png', buffer: PNG_1X1 });
  await expect(page.getByTestId('capture-nofigures')).toHaveText(
'Je ne trouve pas de diagnostic énergétique sur cette image. Ouvre la fenêtre "Performance énergétique" de l\'annonce (sur SeLoger et Figaro Immobilier, ouvre le détail chiffré, pas seulement les lettres) et recommence.'
  );
  await expect(page.getByTestId('capture-thumb')).toBeVisible();
  await expect(page.getByRole('button', { name: "Changer d'image" })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Je saisis les valeurs moi-même' })).toBeVisible();
});

test('récap partiel : conso et GES non lus mais étage et arrondissement lus → récap avec message, puis la conso est demandée', async ({ page }) => {
  await injectReader(
    page,
    extracted({ consoKwh: null, gesKg: null, surface: null, etage: 4, codePostal: '13004', anneeConstruction: 1965 }, { consoKwh: 'absent', gesKg: 'absent', surface: 'absent', etage: 'ancre', codePostal: 'ancre', anneeConstruction: 'ancre' })
  );
  await page.goto('/recherche'); // échauffe la compilation (dev) : sinon un rechargement complet efface le fichier choisi
  await page.goto('/');
  await hydrated(page);
  await page.setInputFiles('[data-testid=capture-file]', { name: 'c.png', mimeType: 'image/png', buffer: PNG_1X1 });
  await page.waitForURL(/step=recap/, { timeout: 60_000 }); // 1re compilation de /recherche en dev : lente
  await expect(page.getByTestId('capture-recap')).toBeVisible();
  await expect(page.getByTestId('recap-missing-figures')).toHaveText(
    "Je n'ai pas pu lire la consommation ni les émissions de GES sur ta capture : saisis-les ci-dessous (elles figurent dans la fenêtre « Performance énergétique » de l'annonce)."
  );
  // Le bandeau remplace « non lu — on te le demandera ensuite » sous la consommation et le GES (pas sous le lieu).
  await expect(page.getByTestId('recap-conso')).not.toContainText('on te le demandera ensuite');
  await expect(page.getByTestId('recap-ges')).not.toContainText('on te le demandera ensuite');
  await expect(page.locator('#recap-etage')).toHaveValue('4');
  await expect(page.locator('#recap-conso')).toHaveValue('');
  await page.locator('#recap-conso').fill('161');
  await page.locator('#recap-ges').fill('24');
  await expect(page.getByTestId('recap-missing-figures')).toHaveCount(0);
});

test('récap partiel : seul le GES manque → message ciblé ; rien de lu → toujours « pas de diagnostic »', async ({ page }) => {
  await seedDraft(page, {
    raw: '',
    parsed: { conso: 161, etage: 4, confidence: 0.5 },
    capture: { reliability: { ...REL_OK, gesKg: 'absent', surface: 'absent' } },
  });
  await page.waitForURL(/step=recap/);
  await expect(page.getByTestId('recap-missing-figures')).toContainText('les émissions de GES');
  await expect(page.getByTestId('recap-missing-figures')).not.toContainText('consommation');
  await expect(page.getByTestId('recap-ges')).not.toContainText('on te le demandera ensuite');
  await expect(page.getByTestId('recap-lieu')).toContainText('on te le demandera ensuite'); // le lieu non lu garde sa mention
  await expect(page.getByTestId('recap-typebien')).toContainText('on te le demandera ensuite'); // le type de bien non lu aussi
});

test('récap : « Énergie finale totale annuelle » avec unité et exemple', async ({ page }) => {
  await seedDraft(page, {
    raw: '',
    parsed: { conso: 148, ges: 32, energieFinaleKwh: 7415, confidence: 0.5 },
    capture: { reliability: { ...REL_OK, energieFinaleKwh: 'ancre' } },
  });
  await page.waitForURL(/step=recap/);
  const row = page.getByTestId('recap-energie');
  await expect(row).toContainText('Énergie finale totale annuelle');
  await expect(row).toContainText('kWh/an (ex. 7 415, le total du logement, pas par m²)');
  await expect(page.locator('#recap-energie')).toHaveValue('7415');
});

test('récap : « Nombre d’étages de l’immeuble » — lu (« Étage 5/6 »), à vérifier (« sur 10 »), ou non lu sous « Pour affiner »', async ({ page }) => {
  await seedDraft(page, {
    raw: '',
    parsed: { conso: 148, ges: 32, etage: 5, nbNiveaux: 6, confidence: 0.5 },
    capture: { reliability: { ...REL_OK, nbNiveaux: 'ancre' } },
  });
  await page.waitForURL(/step=recap/);
  const lu = page.getByTestId('recap-niveaux');
  await expect(lu).toContainText("Nombre d'étages de l'immeuble");
  await expect(lu).toContainText("Si l'annonce dit 3e étage sur 4, mets 4");
  await expect(lu).toHaveAttribute('data-reliability', 'ancre');
  await expect(page.locator('#recap-niveaux')).toHaveValue('6');
  await expect(page.getByTestId('capture-recap').locator('[data-testid="recap-optional"] [data-testid="recap-niveaux"]')).toHaveCount(0);
  // Corrigé à la main : pris en compte à la place de la valeur lue.
  await page.locator('#recap-niveaux').fill('7');
  await expect(lu).toContainText('modifié');
});

test('récap : niveaux lus « à vérifier » cités dans le bandeau ; non lus → rangés sous « Pour affiner »', async ({ page }) => {
  await seedDraft(page, {
    raw: '',
    parsed: { conso: 148, ges: 32, etage: 4, nbNiveaux: 10, confidence: 0.5 },
    capture: { reliability: { ...REL_OK, nbNiveaux: 'repli' } },
  });
  await page.waitForURL(/step=recap/);
  await expect(page.getByTestId('recap-niveaux')).toContainText('à vérifier');
  await expect(page.getByTestId('capture-recap')).toContainText("Nombre d'étages de l'immeuble");
  await expect(page.getByTestId('recap-niveaux')).toHaveAttribute('data-reliability', 'repli');
});

test('récap : niveaux non lus → champ sous « Pour affiner (facultatif) », saisie reportée dans « Dernière étape »', async ({ page }) => {
  await seedDraft(page, {
    raw: '',
    parsed: { conso: 148, ges: 32, etage: 5, confidence: 0.5 },
    capture: { reliability: { ...REL_OK, nbNiveaux: 'absent' } },
  });
  await page.waitForURL(/step=recap/);
  await expect(page.getByTestId('recap-optional')).toContainText("Nombre d'étages de l'immeuble");
  await expect(page.getByTestId('recap-niveaux')).toHaveAttribute('data-reliability', 'absent');
  await page.locator('#recap-niveaux').fill('6');
});

// Champ « Date du DPE » : l'année ne doit pas être coupée par l'icône calendrier sur petit écran.
for (const width of [375, 530]) {
  test(`récap : champ « Date du DPE » entièrement visible à ${width} px (année non coupée)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await seedDraft(page, {
      raw: '',
      parsed: { conso: 148, ges: 32, dateDpe: '2026-09-24', confidence: 0.5 },
      capture: { reliability: { ...REL_OK, dateDpe: 'ancre' } },
    });
    await page.waitForURL(/step=recap/);
    const date = page.locator('#recap-date');
    await expect(date).toBeVisible();
    await expect(date).toHaveValue('2026-09-24');
    // Largeur nécessaire = texte le plus large d'une date (« 09/30/2026 », chiffres larges) + marges + icône calendrier (~32 px).
    const m = await date.evaluate((el) => {
      const i = el as HTMLInputElement;
      const r = i.getBoundingClientRect();
      const cs = getComputedStyle(i);
      const ctx = document.createElement('canvas').getContext('2d')!;
      ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const text = Math.max(ctx.measureText('09/30/2026').width, ctx.measureText('30/09/2026').width);
      const needed = text + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + 32 + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth);
      return { needed, width: r.width, left: r.left, right: r.right, vw: window.innerWidth };
    });
    expect(m.width, `champ trop étroit pour la date complète (${JSON.stringify(m)})`).toBeGreaterThanOrEqual(m.needed);
    expect(m.left).toBeGreaterThanOrEqual(0);
    expect(m.right).toBeLessThanOrEqual(m.vw);
  });
}

test('lieu incohérent (arrondissements 4e et 5e cités) : rien n’est proposé, message dédié, pas « valeur déduite de la position des chiffres »', async ({ page }) => {
  await seedDraft(page, {
    raw: '',
    parsed: { conso: 161, ges: 24, confidence: 0.75 },
    capture: { reliability: { ...REL_OK, arrondissement: 'absent', codePostal: 'absent' }, arrondissementsCites: [4, 5] },
  });
  await page.waitForURL(/step=recap/);
  await expect(page.getByTestId('recap-arrondissement-ambigu')).toHaveText('La page cite deux arrondissements (4e et 5e) : choisis le bon.');
  await expect(page.getByTestId('lieu-chip')).toHaveCount(0); // aucun lieu proposé
  await expect(page.getByTestId('recap-lieu')).not.toContainText('on te le demandera ensuite');
  await expect(page.getByTestId('recap-check-help')).toHaveCount(0);
  // Le message est collé à la ligne Lieu (juste en dessous, avant les autres champs), pas relégué sous la liste.
  const rowBox = (await page.getByTestId('recap-lieu').boundingBox())!;
  const msgBox = (await page.getByTestId('recap-arrondissement-ambigu').boundingBox())!;
  expect(msgBox.y).toBeGreaterThanOrEqual(rowBox.y + rowBox.height);
  expect(msgBox.y - (rowBox.y + rowBox.height)).toBeLessThan(24);
  // L'utilisateur choisit le bon lieu : le message disparaît.
  await page.getByTestId('recap-lieu').getByRole('combobox').fill('13005');
  await page.getByTestId('lieu-suggestions').getByRole('option').first().click();
  await expect(page.getByTestId('lieu-chip')).toContainText('13005');
  await expect(page.getByTestId('recap-arrondissement-ambigu')).toHaveCount(0);
});

test('lieu incohérent parmi trois arrondissements : « plusieurs arrondissements », liste en clair', async ({ page }) => {
  await seedDraft(page, {
    raw: '',
    parsed: { conso: 148, ges: 32, confidence: 0.75 },
    capture: { reliability: { ...REL_OK, consoKwh: 'repli', arrondissement: 'absent', codePostal: 'absent' }, arrondissementsCites: [1, 4, 5] },
  });
  await page.waitForURL(/step=recap/);
  await expect(page.getByTestId('recap-arrondissement-ambigu')).toHaveText('La page cite plusieurs arrondissements (1er, 4e et 5e) : choisis le bon.');
  const help = page.getByTestId('recap-check-help');
  await expect(help).toContainText('Consommation');
  await expect(help).not.toContainText('Lieu');
});

test('code postal lu à côté d’un nom : vérifié auprès de la table des communes (bon nom → lu ; bruit de carte → non lu ; deux communes → non lu)', async ({ page }) => {
  await readViaUi(page, { ...extracted({ typeBien: 'appartement' }, { typeBien: 'ancre' }), lieuCandidats: [{ codePostal: '31000', noms: ['toulouse'] }, { codePostal: '18000', noms: ['g lg'] }] });
  await expect(page.getByTestId('lieu-chip')).toHaveCount(1);
  await expect(page.getByTestId('lieu-chip')).toContainText('31000');
  await expect(page.getByTestId('recap-lieu')).toHaveAttribute('data-reliability', 'ancre');
  await page.goto('/');
  // Le bruit seul (« 18000 » à côté de lettres sans rapport) n'est jamais un lieu, même si 18000 existe dans la table (Bourges).
  await readViaUi(page, { ...extracted({ typeBien: 'appartement' }, { typeBien: 'ancre' }), lieuCandidats: [{ codePostal: '18000', noms: ['g lg', 'ter'] }] });
  await expect(page.getByTestId('lieu-chip')).toHaveCount(0);
  await expect(page.getByTestId('recap-lieu')).toContainText('on te le demandera ensuite');
  await expect(page.getByTestId('recap-lieu')).toHaveAttribute('data-reliability', 'absent');
  await page.goto('/');
  await readViaUi(page, { ...extracted({}, {}), lieuCandidats: [{ codePostal: '31000', noms: ['toulouse'] }, { codePostal: '64000', noms: ['pau'] }] });
  await expect(page.getByTestId('lieu-chip')).toHaveCount(0); // deux lieux incohérents : rien
});

test('fichier non image (type MIME trompeur) : refusé par les octets magiques', async ({ page }) => {
  await injectReader(page, extracted());
  await page.goto('/');
  await hydrated(page);
  await page.setInputFiles('[data-testid=capture-file]', { name: 'faux.png', mimeType: 'image/png', buffer: Buffer.from('ceci est du texte, pas une image') });
  await expect(page.getByTestId('capture-live')).toContainText('JPEG, PNG ou WebP');
  await expect(page.getByTestId('capture-thumb')).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/');
});

test('dépôt (drop) et collage (Ctrl+V) d’une image : brouillon enregistré, sans l’image', async ({ page }) => {
  for (const how of ['drop', 'paste'] as const) {
    // Lecteur d'avant les codes postaux (seul l'arrondissement de Marseille) : il vaut son code postal.
    await injectReader(page, extracted({ arrondissement: 4 }, { arrondissement: 'ancre' }));
    await page.goto('/');
    await untilNavigated(page, () => (how === 'drop' ? dropImage(page) : pasteImage(page)));
    // Public : le récap s'affiche directement, valeurs lues dans les champs, fiabilité signalée.
    await page.waitForURL(/\/recherche/);
    await expect(page.getByRole('heading', { name: /On a lu ça sur ta capture/ })).toBeVisible();
    await expect(page.locator('#recap-conso')).toHaveValue('172');
    await expect(page.locator('#recap-ges')).toHaveValue('26');
    await expect(page.locator('#recap-etage')).toHaveValue('5');
    await expect(page.getByTestId('lieu-chip')).toContainText('13004');
    await expect(page.locator('#recap-surface')).toHaveValue('50.1');
    await page.evaluate(() => window.sessionStorage.clear());
  }
});

// ---------- France entière : lieu (codes postaux), type de bien, étage et étages de l'immeuble ----------

/** Lecture simulée via l'interface (la validation du code postal par /api/communes s'applique, comme en vrai). */
async function readViaUi(page: Page, result: unknown) {
  await injectReader(page, result);
  await page.goto('/recherche'); // échauffe la compilation (dev) : sinon un rechargement complet efface le fichier choisi
  await page.goto('/');
  await hydrated(page);
  await page.setInputFiles('[data-testid=capture-file]', { name: 'c.png', mimeType: 'image/png', buffer: PNG_1X1 });
  await page.waitForURL(/step=recap/, { timeout: 60_000 });
  await expect(page.getByTestId('capture-recap')).toBeVisible();
}

test('récap France : appartement à Paris 20e (75020) lu → lieu en chip, type, étage, étages de l’immeuble, question du type sautée', async ({ page }) => {
  await readViaUi(
    page,
    extracted({ codePostal: '75020', typeBien: 'appartement', etage: 3, nbNiveaux: 4, surface: 26.83 }, { codePostal: 'ancre', typeBien: 'ancre', nbNiveaux: 'ancre' })
  );
  await expect(page.getByTestId('recap-arrondissement')).toHaveCount(0); // plus de ligne « Arrondissement » 1 à 16
  await expect(page.getByTestId('recap-lieu')).toHaveAttribute('data-reliability', 'ancre');
  await expect(page.getByTestId('lieu-chip')).toHaveCount(1);
  await expect(page.getByTestId('lieu-chip')).toContainText('75020');
  await expect(page.getByTestId('lieu-chip')).toContainText('Paris 20e');
  await expect(page.locator('#recap-typebien')).toHaveValue('appartement');
  await expect(page.getByTestId('recap-typebien')).toContainText('lu');
  await expect(page.locator('#recap-etage')).toHaveValue('3');
  await expect(page.locator('#recap-niveaux')).toHaveValue('4');
  await expect(page.getByTestId('recap-niveaux')).toContainText("Nombre d'étages de l'immeuble");
  await expect(page.locator('#recap-surface')).toHaveValue('26.83');
  await page.getByRole('button', { name: "C'est bon" }).click();
  await page.waitForURL(/step=details/); // ni « Maison ou appartement ? », ni lieu, ni surface : tout est lu
});

test('récap France : commune rurale (71270) et code postal inconnu → inconnu = « non lu », le parcours le redemande', async ({ page }) => {
  await readViaUi(page, extracted({ codePostal: '71270', typeBien: 'appartement', etage: null }, { codePostal: 'ancre', typeBien: 'ancre' }));
  await expect(page.getByTestId('lieu-chip')).toContainText('71270');
  await expect(page.getByTestId('recap-lieu')).toHaveAttribute('data-reliability', 'ancre');
  await page.goto('/');
  await readViaUi(page, extracted({ codePostal: '97999', typeBien: 'maison' }, { codePostal: 'ancre', typeBien: 'ancre' }));
  await expect(page.getByTestId('lieu-chip')).toHaveCount(0);
  await expect(page.getByTestId('recap-lieu')).toHaveAttribute('data-reliability', 'absent');
  await expect(page.getByTestId('recap-lieu')).toContainText('on te le demandera ensuite');
  await page.getByRole('button', { name: "C'est bon" }).click();
  await page.waitForURL(/step=lieu/); // le type de bien est lu : seul le lieu est redemandé
});

test('récap France : maison lue → étage et étages de l’immeuble masqués (même lus), question du type sautée', async ({ page }) => {
  await readViaUi(page, extracted({ codePostal: '64000', typeBien: 'maison', etage: 0, nbNiveaux: 2 }, { codePostal: 'ancre', typeBien: 'ancre', nbNiveaux: 'ancre' }));
  await expect(page.locator('#recap-typebien')).toHaveValue('maison');
  await expect(page.locator('#recap-etage')).toHaveCount(0);
  await expect(page.locator('#recap-niveaux')).toHaveCount(0);
  // Corriger le type en « appartement » les fait réapparaître, avec les valeurs lues.
  await page.locator('#recap-typebien').selectOption('appartement');
  await expect(page.locator('#recap-etage')).toHaveValue('0');
  await expect(page.locator('#recap-niveaux')).toHaveValue('2');
  await expect(page.getByTestId('recap-typebien')).toContainText('modifié');
  await page.locator('#recap-typebien').selectOption('maison');
  await page.getByRole('button', { name: "C'est bon" }).click();
  await page.waitForURL(/step=details/);
  await expect(page.getByLabel(/Nombre d.étages de l.immeuble/)).toHaveCount(0);
});

test('récap France : type « à vérifier » signalé, type non lu → la question « Maison ou appartement ? » est posée ensuite', async ({ page }) => {
  await readViaUi(page, extracted({ codePostal: '69003', typeBien: 'appartement' }, { codePostal: 'ancre', typeBien: 'repli' }));
  await expect(page.getByTestId('recap-typebien')).toContainText('à vérifier');
  await expect(page.getByTestId('recap-check-help')).toContainText('Type de bien');
  await page.goto('/');
  await readViaUi(page, extracted({ codePostal: '69003' }, { codePostal: 'ancre' }));
  await expect(page.locator('#recap-typebien')).toHaveValue('');
  await expect(page.getByTestId('recap-typebien')).toContainText('on te le demandera ensuite');
  await page.getByRole('button', { name: "C'est bon" }).click();
  await page.waitForURL(/step=typebien/);
});

test('récap France : lieu non lu → saisie assistée dans le récap (codes postaux, plafond de 5, « Toute la ville »)', async ({ page }) => {
  await readViaUi(page, extracted({}, {}));
  await expect(page.getByTestId('recap-lieu')).toContainText('on te le demandera ensuite');
  const box = page.getByTestId('recap-lieu').getByRole('combobox');
  await box.fill('31000');
  await page.getByTestId('lieu-suggestions').getByRole('option').first().click();
  await expect(page.getByTestId('lieu-chip')).toContainText('31000');
  await expect(page.getByTestId('recap-lieu')).toContainText('modifié');
  await expect(page.getByTestId('recap-lieu')).not.toContainText('on te le demandera ensuite');
  for (const cp of ['31100', '31200', '31300', '31400']) {
    await box.fill(cp);
    await page.getByTestId('lieu-suggestions').getByRole('option').first().click();
  }
  await expect(page.getByTestId('lieu-chip')).toHaveCount(5);
  await expect(page.getByTestId('lieu-limit')).toBeVisible();
  for (let i = 0; i < 5; i++) await page.getByRole('button', { name: /Retirer/ }).first().click();
  await box.fill('Lyon');
  await page.getByTestId('lieu-suggestions').getByRole('option', { name: /Toute la ville/ }).click();
  await expect(page.getByTestId('lieu-chip')).toContainText('Toute la ville : Lyon');
});

test('récap capture : à vérifier / non lu signalés, valeurs éditables, « C’est bon » → questions manquantes seulement', async ({ page }) => {
  await seedDraft(page, {
    raw: '',
    parsed: { conso: 148, ges: 32, surface: 54.98, confidence: 0.5 },
    capture: { reliability: { ...REL_OK, consoKwh: 'repli', gesKg: 'repli', surface: 'ancre', etage: 'absent' } },
  });
  await page.waitForURL(/step=recap/);
  await expect(page.getByRole('heading', { name: /On a lu ça sur ta capture/ })).toBeVisible();
  const conso = page.getByTestId('recap-conso');
  await expect(conso).toContainText('à vérifier');
  await expect(page.getByTestId('recap-etage')).toContainText('non lu');
  // Plus de champ « Prix » dans le récap.
  await expect(page.locator('#recap-prix')).toHaveCount(0);
  await expect(page.getByTestId('capture-recap')).not.toContainText(/prix/i);
  await expect(page.getByTestId('recap-surface')).toContainText('lu');
  // Éditable : corriger la conso retire la mention « à vérifier ».
  await page.locator('#recap-conso').fill('150');
  await expect(conso).toContainText('modifié');
  await expect(conso).not.toContainText('à vérifier');
  await expect(page.getByRole('button', { name: 'Refaire une capture' })).toBeVisible();
  await page.screenshot({ path: 'test-results/recap-capture.png', fullPage: true });

  await page.getByRole('button', { name: "C'est bon" }).click();
  // conso, GES et surface connus ; l'étage est sur le récap (donc jamais redemandé) : restent le type de bien et le lieu.
  await page.waitForURL(/step=typebien/);
  await expect(page.locator('[role="progressbar"]')).toHaveAttribute('aria-valuenow', '1');
  await expect(page.locator('[role="progressbar"]')).toHaveAttribute('aria-valuemax', '2');
  await page.locator('[data-testid="type-appartement"]').click();
  await page.waitForURL(/step=lieu/);
  await expect(page.locator('[role="progressbar"]')).toHaveAttribute('aria-valuenow', '2');
});

test('récap capture : « Refaire une capture » ramène à l’accueil', async ({ page }) => {
  await seedDraft(page, { raw: '', parsed: { conso: 148, ges: 32, confidence: 0.5 }, capture: { reliability: REL_OK } });
  await page.waitForURL(/step=recap/);
  await page.getByRole('button', { name: 'Refaire une capture' }).click();
  await page.waitForURL((u) => u.pathname === '/');
});

test('aucune requête sortante ne porte l’image ni ne vise un domaine externe pendant l’import', async ({ page }) => {
  await injectReader(page, extracted());
  await page.goto('/');
  const seen: { url: string; method: string; body: string | null }[] = [];
  page.on('request', (r) => seen.push({ url: r.url(), method: r.method(), body: r.postData() }));
  await untilNavigated(page, () => page.setInputFiles('[data-testid=capture-file]', { name: 'c.png', mimeType: 'image/png', buffer: PNG_1X1 }));
  await page.waitForURL(/\/recherche/);
  const base = new URL(page.url()).origin;
  for (const r of seen) {
    if (r.url.startsWith('blob:') || r.url.startsWith('data:')) continue;
    expect(r.url.startsWith(base), `requête hors origine : ${r.url}`).toBe(true);
    expect(r.method === 'GET' || r.method === 'HEAD', `${r.method} ${r.url}`).toBe(true);
    expect(r.body).toBeNull();
  }
});

test('OCR réel sur une image synthétique : valeurs lues, « à vérifier » en repli, l’image ne sort pas du navigateur', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  // Image dessinée ici : fausses étiquettes, aucune marque ni interface réelle.
  const b64 = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 900;
    c.height = 420;
    const x = c.getContext('2d')!;
    x.fillStyle = '#fff';
    x.fillRect(0, 0, 900, 420);
    x.fillStyle = '#111';
    x.font = 'bold 28px Arial';
    x.fillText('Appartement 3 pièces 50,1 m²', 30, 50);
    x.font = '22px Arial';
    x.fillText('Étage 5/6', 30, 90);
    x.font = 'bold 64px Arial';
    x.fillText('148', 80, 230);
    x.fillText('|', 250, 230);
    x.fillText('32*', 290, 230);
    x.font = '20px Arial';
    x.fillText('kWh/m²/an', 75, 270);
    x.fillText('kg CO₂/m²/an', 270, 270);
    return c.toDataURL('image/png').split(',')[1];
  });
  const seen: { url: string; method: string; body: string | null }[] = [];
  page.on('request', (r) => seen.push({ url: r.url(), method: r.method(), body: r.postData() }));
  await untilNavigated(page, () =>
    page.setInputFiles('[data-testid=capture-file]', { name: 'synthetique.png', mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') })
  );
  await page.waitForURL(/\/recherche/, { timeout: 90_000 });
  await expect(page.locator('#recap-conso')).toHaveValue('148');
  await expect(page.locator('#recap-ges')).toHaveValue('32');
  await expect(page.locator('#recap-etage')).toHaveValue('5');
  const base = new URL(page.url()).origin;
  expect(seen.filter((r) => !r.url.startsWith(base) && !r.url.startsWith('blob:') && !r.url.startsWith('data:'))).toEqual([]);
  expect(seen.filter((r) => r.method !== 'GET' && r.method !== 'HEAD')).toEqual([]);
  expect(seen.some((r) => r.url.includes('/ocr/v1/fra.traineddata.gz'))).toBe(true); // moteur auto-hébergé
  // Seule sortie permise : la vérification de noms de communes (texte, query-string courte, jamais de corps ni d'image).
  for (const r of seen.filter((q) => q.url.startsWith(base) && q.url.includes('/api/')))
    expect(r.url.length).toBeLessThan(600), expect(r.body).toBeNull();
  await expect(page.getByText("Ton image reste dans ton navigateur, et rien n'est enregistré avant ton accord.")).toBeVisible();
});

test('OCR réel sur une page d’annonce synthétique (carte avec prix en k € et numéros, sous-titre, agence à Paris) : 13004 lu, jamais le bruit de la carte ni l’agence', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/');
  // Image dessinée ici, valeurs inventées : aucune annonce, marque ni adresse réelles.
  const b64 = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 1500;
    c.height = 750;
    const x = c.getContext('2d')!;
    x.fillStyle = '#e8e6df';
    x.fillRect(0, 0, 1000, 750); // carte
    x.fillStyle = '#fff';
    x.fillRect(1000, 0, 500, 750); // fiche
    x.fillStyle = '#c0173b';
    x.font = 'bold 15px Arial';
    for (const [t, px, py] of [['199k €', 60, 150], ['180k €', 430, 250], ['250k €', 640, 420], ['240k €', 440, 420], ['220k €', 250, 430]] as const) x.fillText(t, px, py);
    x.fillStyle = '#555';
    x.font = '13px Arial';
    for (const [t, px, py] of [['24  11  237', 100, 260], ['21  14  33', 500, 170], ['18000', 560, 200], ['Rue de Provence', 420, 510], ['30 m', 940, 730]] as const) x.fillText(t, px, py);
    x.fillStyle = '#111';
    x.font = 'bold 24px Arial';
    x.fillText('Achat appartement 7 pièces 75 m²', 1020, 70);
    x.font = '18px Arial';
    x.fillStyle = '#556';
    x.fillText('13004 Marseille 4e (Quartier Test)', 1020, 100);
    x.fillStyle = '#111';
    x.font = 'bold 30px Arial';
    x.fillText('215 000 €', 1020, 150);
    x.font = '15px Arial';
    x.fillText('T3 traversant 75 m² (carrez), immeuble des années 30.', 1020, 400);
    x.fillText('Rue calme, Marseille 4e. Commerces et métro à pied.', 1020, 424);
    x.fillStyle = '#333';
    x.fillRect(1000, 650, 500, 100);
    x.fillStyle = '#fff';
    x.font = 'bold 16px Arial';
    x.fillText('AGENCE TEST IMMO', 1030, 685);
    x.font = '15px Arial';
    x.fillText('71 boulevard Exemple - 75012 PARIS', 1030, 712);
    return c.toDataURL('image/png').split(',')[1];
  });
  await untilNavigated(page, () =>
    page.setInputFiles('[data-testid=capture-file]', { name: 'page-synthetique.png', mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') })
  );
  await page.waitForURL(/\/recherche/, { timeout: 150_000 });
  await expect(page.getByTestId('capture-recap')).toBeVisible();
  const chips = page.getByTestId('lieu-chip');
  await expect(chips).toHaveCount(1);
  await expect(chips).toContainText('13004');
  await expect(chips).not.toContainText('18000');
  await expect(chips).not.toContainText('75012');
  await expect(page.locator('#recap-typebien')).toHaveValue('appartement');
  await expect(page.locator('#recap-surface')).toHaveValue('75');
});

test('capture sans surface : la surface devient une question avant « Dernière étape » ; l’étage n’est pas redemandé', async ({ page }) => {
  await seedDraft(page, {
    raw: '',
    parsed: { conso: 172, ges: 26, confidence: 0.5 },
    capture: { reliability: { ...REL_OK, surface: 'absent', etage: 'absent' } },
  });
  await page.waitForURL(/step=recap/);
  // Groupés : champs facultatifs non lus sous « Pour affiner (facultatif) », étage compris.
  const optional = page.getByTestId('recap-optional');
  await expect(optional).toContainText('Pour affiner (facultatif)');
  await expect(optional.locator('#recap-etage')).toBeVisible();
  await expect(optional.locator('#recap-surface')).toBeVisible();
  await page.getByRole('button', { name: "C'est bon" }).click();

  // Pas d'écran « À quel étage ? » : après le type de bien, on passe directement au lieu (avec la surface, les seules questions restantes).
  await page.waitForURL(/step=typebien/);
  await expect(page.locator('[role="progressbar"]')).toHaveAttribute('aria-valuemax', '3'); // type de bien, lieu, surface
  await page.locator('[data-testid="type-appartement"]').click();
  await page.waitForURL(/step=lieu/);
  await expect(page.getByRole('heading', { name: /À quel étage/ })).toHaveCount(0);
  await page.locator('input[role="combobox"]').fill('13004');
  await page.locator('[role="option"]').filter({ hasText: 'Marseille 4e' }).first().click();
  await page.getByRole('button', { name: 'Continuer' }).click();

  await page.waitForURL(/step=surface/);
  await expect(page.getByRole('heading', { name: /Quelle surface fait le logement/ })).toBeVisible();
  await expect(page.locator('body')).toContainText('la surface affine beaucoup le résultat');
  await expect(page.locator('[role="progressbar"]')).toHaveAttribute('aria-valuenow', '3');
  await page.getByRole('button', { name: 'Je ne sais pas, passer' }).click();
  await page.waitForURL(/step=details/);
  await expect(page.locator('body')).toContainText('Dernière étape');
});

test('surface saisie à l’écran « Quelle surface » : conservée jusqu’à la dernière étape', async ({ page }) => {
  await seedDraft(page, { raw: '', parsed: { conso: 172, ges: 26, codePostal: '13004', confidence: 0.75 }, capture: { reliability: { ...REL_OK, surface: 'absent' } } });
  await page.waitForURL(/step=recap/);
  await page.getByRole('button', { name: "C'est bon" }).click();
  await page.waitForURL(/step=typebien/);
  await page.locator('[data-testid="type-appartement"]').click();
  await page.waitForURL(/step=surface/);
  await page.getByLabel('Surface en m²').fill('54,98');
  await page.getByRole('button', { name: 'Continuer' }).click();
  await page.waitForURL(/step=details/);
  await expect(page.locator('input[value="54,98"]')).toHaveCount(1);
});

test('surface lue sur la capture : aucune question « surface »', async ({ page }) => {
  await seedDraft(page, { raw: '', parsed: { conso: 172, ges: 26, surface: 50.1, codePostal: '13004', confidence: 0.75 }, capture: { reliability: REL_OK } });
  await page.waitForURL(/step=recap/);
  await page.getByRole('button', { name: "C'est bon" }).click();
  await page.waitForURL(/step=typebien/);
  await page.locator('[data-testid="type-appartement"]').click();
  await page.waitForURL(/step=details/);
});

test('récap : titre sans « ? » orphelin, aide « à vérifier », date en sélecteur', async ({ page }) => {
  await seedDraft(page, {
    raw: '',
    parsed: { conso: 148, ges: 32, dateDpe: '2026-05-19', confidence: 0.5 },
    capture: { reliability: { ...REL_OK, consoKwh: 'repli', gesKg: 'repli', dateDpe: 'ancre' } },
  });
  await page.waitForURL(/step=recap/);
  await expect(page.getByTestId('recap-check-help')).toContainText('à vérifier');
  await expect(page.getByTestId('recap-check-help')).toContainText('Consommation, Émissions GES'); // cite ses champs
  await expect(page.getByTestId('recap-check-help')).not.toContainText('Date du DPE'); // lue avec unité : pas « à vérifier »
  await expect(page.locator('#recap-date')).toHaveAttribute('type', 'date');
  await expect(page.locator('#recap-date')).toHaveValue('2026-05-19');
  const h1 = await page.getByRole('heading', { level: 1 }).innerText();
  expect(h1).toMatch(/c'est bon \?$/);
  // Corriger les valeurs « à vérifier » retire l'aide.
  await page.locator('#recap-conso').fill('150');
  await page.locator('#recap-ges').fill('30');
  await expect(page.getByTestId('recap-check-help')).toHaveCount(0);
});

test('zone : clic hors bouton = focus sans sélecteur ; Entrée/Espace = sélecteur ; « ou choisis un fichier » = sélecteur', async ({ page }, testInfo) => {
  await page.goto('/');
  await hydrated(page);
  const zone = page.getByRole('group', { name: 'Zone de collage de la capture' });
  // Clic dans la zone (hors bouton) : focus, aucun sélecteur de fichier.
  let chooser = false;
  page.on('filechooser', () => (chooser = true));
  await zone.click({ position: { x: 8, y: 8 } });
  await expect(zone).toBeFocused();
  await page.waitForTimeout(400);
  expect(chooser).toBe(false);
  // Entrée puis Espace : ouvrent le sélecteur.
  for (const key of ['Enter', 'Space']) {
    const p = page.waitForEvent('filechooser', { timeout: 3000 });
    await zone.focus();
    await page.keyboard.press(key);
    await p;
  }
  if (testInfo.project.name === 'desktop-chromium') {
    const p = page.waitForEvent('filechooser', { timeout: 3000 });
    await zone.getByRole('button', { name: 'ou choisis un fichier' }).click();
    await p;
  }
});

// Lissage du navigateur : « high » n'est pas honoré partout. L'agrandissement est fait en JavaScript (Lanczos),
// le résultat ne doit donc pas dépendre de imageSmoothingQuality.
for (const quality of ['low', 'medium', 'high'] as const) {
  test(`OCR réel sur le recadrage 630×267 avec imageSmoothingQuality forcé à « ${quality} » : 161 / 24`, async ({ page }) => {
    test.setTimeout(150_000);
    await page.addInitScript((q) => {
      Object.defineProperty(CanvasRenderingContext2D.prototype, 'imageSmoothingQuality', { configurable: true, get: () => q, set: () => {} });
    }, quality);
    await page.goto('/');
    const file = path.join(process.cwd(), 'tests/fixtures/ocr/real-bienici-630x267.png');
    await hydrated(page);
    await page.setInputFiles('[data-testid=capture-file]', file);
    await page.waitForURL(/\/recherche/, { timeout: 120_000 });
    await expect(page.locator('#recap-conso')).toHaveValue('161');
    await expect(page.locator('#recap-ges')).toHaveValue('24');
  });
}

test('OCR réel, DPE après 2021 à deux jauges (image synthétique) : 212 kWh/m²/an et 46* kg CO₂/m²/an lus entiers', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/');
  // Image dessinée ici, valeurs inventées : deux jauges côte à côte, GES suivi d'un astérisque.
  const b64 = await page.evaluate(([conso, ges, cL, gL]) => {
    const W = 1400, H = 800; const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d')!;
        x.fillStyle = '#fff'; x.fillRect(0, 0, W, H);
        const cols = ['#319834', '#33cc31', '#cbfc34', '#fbfe06', '#fccc02', '#fc9935', '#fc0205'];
        const L = 'ABCDEFG';
        x.fillStyle='#111'; x.font='bold 18px Arial'; x.fillText('DIAGNOSTIC DE PERFORMANCE ÉNERGÉTIQUE', 40, 28);
        const gauge = (x0: number, title: string, unit: { sub: string; u: string }, val: string, letter: string, star: boolean, bounds: string[]) => {
          x.fillStyle = '#111'; x.font = 'bold 22px Arial'; x.fillText(title, x0, 66);
          x.font = '16px Arial'; x.fillText(unit.sub, x0, 86);
          for (let i = 0; i < 7; i++) {
            const y = 120 + i * 62, w = 120 + i * 50;
            x.fillStyle = cols[i]; x.fillRect(x0, y, w, 46);
            x.fillStyle = '#111'; x.font = 'bold 26px Arial'; x.fillText(L[i], x0 + 12, y + 33);
            x.font = '16px Arial'; x.fillText(bounds[i], x0 + w + 14, y + 30);
            if (L[i] === letter) {
              x.fillStyle = '#111'; x.beginPath(); x.moveTo(x0 + 420, y + 23); x.lineTo(x0 + 450, y - 6); x.lineTo(x0 + 450, y + 52); x.fill();
              x.fillRect(x0 + 450, y - 6, 190, 58);
              x.fillStyle = '#fff'; x.font = 'bold 40px Arial'; x.fillText(val + (star ? '*' : ''), x0 + 462, y + 30);
              x.font = '15px Arial'; x.fillText(unit.u, x0 + 462, y + 48);
            }
          }
        };
        gauge(40, 'Consommation énergétique', { sub: '(en énergie primaire)', u: 'kWh/m²/an' }, conso, cL, false, ['≤ 70', '71 à 110', '111 à 180', '181 à 250', '251 à 330', '331 à 420', '> 420']);
        gauge(740, 'Emission de gaz à effet de serre', { sub: '(GES)', u: 'kg CO₂/m²/an' }, ges, gL, true, ['≤ 6', '7 à 11', '12 à 30', '31 à 50', '51 à 70', '71 à 100', '> 100']);
        x.fillStyle = '#111'; x.font = '18px Arial';
        x.fillText("Montant estimé des dépenses annuelles d'énergie pour l'usage", 40, 600);
        x.fillText('du logement : entre 1 180 € et 1 640 € par an (prix moyens 2021)', 40, 626);
        x.fillText('Diagnostic réalisé le 12/03/2024 - valable jusqu\'au 11/03/2034', 40, 680);
        
    return c.toDataURL('image/png').split(',')[1];
  }, ['212', '46', 'D', 'D']);
  await untilNavigated(page, () =>
    page.setInputFiles('[data-testid=capture-file]', { name: 'dpe-2021.png', mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') })
  );
  await page.waitForURL(/\/recherche/, { timeout: 90_000 });
  await expect(page.locator('#recap-conso')).toHaveValue('212');
  await expect(page.locator('#recap-ges')).toHaveValue('46');
});

// Petite fenêtre DPE recadrée (format après 2021) : cadre « conso | GES* », unités sous les chiffres, flèche de classe,
// jauge de droite. Dessinée ici (valeurs inventées) à la taille d'une vraie capture (627 × 238) et en plus petit (330 × 125,
// chiffres de ~13 px). Aucune image n'est versionnée.
const FENETRE = [
  { w: 627, conso: '212', ges: '46', lettre: 'D', lettreGes: undefined as string | undefined },
  { w: 627, conso: '95', ges: '8', lettre: 'B' },
  { w: 627, conso: '305', ges: '62', lettre: 'E' },
  { w: 627, conso: '142', ges: '22', lettre: 'C' },
  { w: 330, conso: '212', ges: '46', lettre: 'D' },
  { w: 330, conso: '95', ges: '8', lettre: 'B' },
  { w: 330, conso: '142', ges: '22', lettre: 'C' },
  // Classe énergie et classe climat différentes (Paris 20e observé : 228 D, GES « 8* » B) : la flèche porte la lettre de la consommation, la jauge de droite celle du GES.
  { w: 627, conso: '228', ges: '8', lettre: 'D', lettreGes: 'B' },
  { w: 330, conso: '228', ges: '8', lettre: 'D', lettreGes: 'B' },
];
for (const cas of FENETRE) {
  test(`OCR réel, fenêtre DPE recadrée ${cas.w} px : ${cas.conso} kWh/m²/an et ${cas.ges}* kg CO₂/m²/an (classe ${cas.lettre}${cas.lettreGes ? `, climat ${cas.lettreGes}` : ''})`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.goto('/');
    const b64 = await page.evaluate(([conso, ges, letter, width, letterGes]) => {
          const W = Number(width); const s = W / 627, H = Math.round(238 * s);
          const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d')!; x.scale(s, s);
          x.fillStyle = '#fff'; x.fillRect(0, 0, 627, 238);
          const cols: Record<string, string> = { A: '#319834', B: '#33cc31', C: '#cbfc34', D: '#fbe106', E: '#fccc02', F: '#fc9935', G: '#fc0205' };
          const T = (t: string, px: number, py: number, size: number, bold: boolean, color = '#33415c') => { x.fillStyle = color; x.font = `${bold ? 'bold ' : ''}${size}px Arial Narrow, Arial`; x.fillText(t, px, py); };
          T('Performance énergétique', 13, 50, 17, true); T('Performance climatique', 388, 50, 17, true);
          T('Consommation', 17, 66, 8, false); T('(énergie primaire)', 17, 76, 7, false); T('Émissions', 86, 70, 8, false);
          // cadre
          x.strokeStyle = '#33415c'; x.lineWidth = 2; x.strokeRect(13, 88, 118, 50);
          x.beginPath(); x.moveTo(66, 90); x.lineTo(66, 136); x.stroke();
          T(conso, 17, 116, 25, true); T(ges + '*', 72, 116, 25, true);
          T('kWh/m².an', 21, 132, 8, true); T('kgCO₂/m².an', 71, 132, 8, true);
          // flèche de classe
          x.fillStyle = cols[letter]; x.beginPath(); x.moveTo(131, 88); x.lineTo(210, 88); x.lineTo(232, 113); x.lineTo(210, 138); x.lineTo(131, 138); x.fill();
          T(letter, 140, 130, 40, true, '#fff');
          // jauge de droite
          x.strokeStyle = '#8fd0ee'; x.lineWidth = 2; x.strokeRect(385, 62, 238, 94);
          T('* Dont émissions de gaz à effet de serre', 394, 80, 11, true);
          x.fillStyle = '#4d5d82'; x.beginPath(); x.roundRect(394, 90, 120, 38, 18); x.fill();
          T(letterGes, 404, 120, 28, true, '#fff');
          x.strokeStyle = '#33415c'; x.beginPath(); x.moveTo(520, 112); x.lineTo(548, 112); x.stroke();
          T(ges, 554, 124, 28, true); T('kgCO₂/m².an', 556, 140, 8, true);
          T('Diagnostic réalisé après le 1er juillet 2021 (afficher le schéma complet)', 13, 172, 11, false);
          T("Montant estimé des dépenses annuelles d'énergie pour un usage standard :", 13, 196, 11, true);
          T('Entre 1 490 € et 2 020 € par an', 13, 210, 11, false);
      
      return c.toDataURL('image/png').split(',')[1];
    }, [cas.conso, cas.ges, cas.lettre, String(cas.w), cas.lettreGes ?? cas.lettre]);
    await untilNavigated(page, () =>
      page.setInputFiles('[data-testid=capture-file]', { name: 'fenetre-dpe.png', mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') })
    );
    await page.waitForURL(/\/recherche/, { timeout: 90_000 });
    await expect(page.locator('#recap-conso')).toHaveValue(cas.conso);
    await expect(page.locator('#recap-ges')).toHaveValue(cas.ges);
  });
}

test('lieu saisi à la main sur l’écran de lecture (DPE seul) : l’étape suivante ne redemande pas le lieu', async ({ page }) => {
  await seedDraft(page, { raw: '', parsed: { conso: 172, ges: 26, confidence: 0.75 }, capture: { reliability: { ...REL_OK, surface: 'absent', etage: 'absent' } } });
  await page.waitForURL(/step=recap/);
  await page.getByTestId('recap-lieu').getByRole('combobox').fill('Lyon 3e');
  await page.getByTestId('lieu-suggestions').getByRole('option').first().click();
  await expect(page.getByTestId('lieu-chip')).toHaveCount(1);
  await page.getByRole('button', { name: "C'est bon" }).click();
  await page.waitForURL(/step=typebien/);
  await expect(page.locator('[role="progressbar"]')).toHaveAttribute('aria-valuemax', '2'); // type de bien et surface : le lieu saisi ne compte pas
  await page.locator('[data-testid="type-appartement"]').click();
  await page.waitForURL(/step=surface/); // jamais « lieu »
  await expect(page.getByRole('heading', { name: /Où est le bien/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Je ne sais pas, passer' }).click();
  await page.waitForURL(/step=details/);
});
