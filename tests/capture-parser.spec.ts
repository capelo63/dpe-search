import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { classOf, diagnosticZoneOf, findDateRereadBox, findNumberFrameBox, parseCapture, plausible, withFrameWords } from '../lib/capture/parser';
import { workScale } from '../lib/capture/preprocess';
import { resizeGray } from '../lib/capture/resample';
import { ExtractedDpeSchema } from '../lib/capture/types';
import type { OcrResult } from '../lib/capture/types';
import { readLieu, readTypeBien, pickSurface } from '../lib/annonce-text';
import { parseAnnonce } from '../lib/parse-annonce';
import { extractedToDraft } from '../lib/capture/to-draft';

const load = (n: string): OcrResult => JSON.parse(fs.readFileSync(path.join(process.cwd(), 'tests/fixtures/ocr', `${n}.json`), 'utf8'));
const TODAY = new Date('2026-12-06');
const run = (n: string) => parseCapture(load(n), TODAY).extracted;

test.describe('Parseur de capture (fixtures JSON, mots + boîtes)', () => {
  // Évolution : l'énergie finale (« Soit 7 415 kWh/an ») n'est plus « ignorée » mais lue dans son propre champ facultatif.
  // Ce qui NE change PAS : elle n'est jamais prise pour la consommation (172 et pas 210 ni 7415), ni le GES.
  test('SeLoger : chiffre à gauche de l’unité ; l’énergie finale annuelle est lue à part (7 415 kWh/an), jamais confondue avec la conso', () => {
    const e = run('seloger-fenetre');
    expect(e).toMatchObject({ consoKwh: 172, gesKg: 26, surface: 50.1, etage: 5, anneeConstruction: null, dateDpe: null, arrondissement: 4, energieFinaleKwh: 7415 });
    expect(e.reliability.consoKwh).toBe('ancre');
    expect(e.reliability.gesKg).toBe('ancre');
    expect(e.reliability.energieFinaleKwh).toBe('ancre'); // « Énergie finale » sur la ligne au-dessus
  });

  test('Bien’ici : « 7 415 kWh/an » sans le mot « finale » → lu mais « à vérifier » (peut être l’énergie primaire)', () => {
    const e = run('bienici-page');
    expect(e.energieFinaleKwh).toBe(7415);
    expect(e.reliability.energieFinaleKwh).toBe('repli');
  });

  test('énergie finale : absente quand aucun total « kWh/an » n’est lu (fixtures sans total)', () => {
    for (const n of ['figaro-fenetre', 'colle-virgule', 'aberrantes', 'floue']) {
      const e = run(n);
      expect(e.energieFinaleKwh, n).toBeNull();
      expect(e.reliability.energieFinaleKwh, n).toBe('absent');
    }
  });

  test('Bien’ici : gros chiffres, unité en dessous, astérisque ignoré', () => {
    const e = run('bienici-page');
    expect(e).toMatchObject({ consoKwh: 148, gesKg: 32, surface: 54.98, etage: 0, anneeConstruction: 1950, dateDpe: '2026-05-19', arrondissement: 4 });
    expect(e.reliability.consoKwh).toBe('ancre');
  });

  test('Bien’ici : repli « 148 | 32* » quand les unités sont illisibles → à vérifier', () => {
    const e = run('bienici-repli');
    expect(e.consoKwh).toBe(148);
    expect(e.gesKg).toBe(32);
    expect(e.reliability.consoKwh).toBe('repli');
    expect(e.reliability.gesKg).toBe('repli');
  });

  test('Figaro : nombre au-dessus de l’unité ; le reste reste null', () => {
    const e = run('figaro-fenetre');
    expect(e.consoKwh).toBe(177);
    expect(e.gesKg).toBe(29);
    expect(e.surface).toBeNull();
    expect(e.etage).toBeNull();
    expect(e.dateDpe).toBe('2024-11-03');
    expect(e.reliability.surface).toBe('absent');
  });

  test('classes seules et image sans rapport : aucun chiffre', () => {
    for (const n of ['classes-seules', 'sans-rapport', 'floue']) {
      const e = run(n);
      expect(e.consoKwh, n).toBeNull();
      expect(e.gesKg, n).toBeNull();
    }
  });

  test('valeurs hors plage → null, sans erreur', () => {
    const e = run('aberrantes');
    expect(e).toMatchObject({ consoKwh: null, gesKg: null, surface: null, etage: null, anneeConstruction: null, dateDpe: null });
  });

  test('nombre collé à l’unité, virgule française, rez-de-chaussée', () => {
    const e = run('colle-virgule');
    expect(e).toMatchObject({ consoKwh: 172.5, gesKg: 26.4, etage: 0, surface: 65.5 });
  });

  test('schéma strict : aucun champ libre, sortie validée', () => {
    const e = run('bienici-page');
    expect(ExtractedDpeSchema.safeParse(e).success).toBe(true);
    expect(ExtractedDpeSchema.safeParse({ ...e, texte: 'annonce' }).success).toBe(false);
    expect(Object.keys(e).sort()).toEqual(
      ['anneeConstruction', 'arrondissement', 'arrondissementsCites', 'codePostal', 'consoKwh', 'dateDpe', 'energieFinaleKwh', 'etage', 'gesKg', 'lieuCandidats', 'nbNiveaux', 'reliability', 'surface', 'typeBien'].sort()
    );
  });
});

// ---------- Cas observés sur de vraies captures (reproductions synthétiques) ----------
import { applyRereads, cleanNumber, mergeParse, normalizeWords } from '../lib/capture/parser';

const wd = (text: string, x: number, y: number, h: number, conf = 90) => ({ text, x0: x, y0: y, x1: x + Math.round(h * 0.55 * text.length), y1: y + h, conf });
const ocr = (...words: ReturnType<typeof wd>[]): OcrResult => ({ width: 1200, height: 800, words });

test.describe('Robustesse OCR (échecs observés en réel)', () => {
  test('nettoyage des jetons numériques : « 148| », « 177] », « 32* », « (26) »', () => {
    expect(cleanNumber('148|')?.value).toBe(148);
    expect(cleanNumber('177]')?.value).toBe(177);
    expect(cleanNumber('32*')).toMatchObject({ value: 32, star: true });
    expect(cleanNumber('(26)')?.value).toBe(26);
    expect(cleanNumber('148°')?.value).toBe(148);
    expect(cleanNumber('1a8')).toBeNull();
    expect(cleanNumber('kWh')).toBeNull();
  });

  test('Bien’ici (trait collé, unité déformée à confiance 0) : 148 / 32, jamais conso = 32 ; « à vérifier »', () => {
    const e = run('bienici-trait-colle-synth');
    expect(e.consoKwh).toBe(148);
    expect(e.gesKg).toBe(32);
    expect(e.reliability.consoKwh).not.toBe('ancre');
    expect(e.reliability.gesKg).not.toBe('ancre');
    // « 7415 kWh/m²/an (énergie finale) » et les montants en € n'alimentent rien
  });

  test('« 148| » et « 177] » collés au chiffre sont lus comme nombres', () => {
    const e = parseCapture(
      ocr(wd('148|', 100, 100, 60), wd('32*', 260, 100, 60), wd('kWh/m²/an', 100, 170, 14), wd('kg CO₂/m²/an', 260, 170, 14)),
      TODAY
    ).extracted;
    expect(e).toMatchObject({ consoKwh: 148, gesKg: 32 });
    const f = parseCapture(
      ocr(wd('177]', 100, 100, 60), wd('29', 260, 100, 60), wd('kWh/m²/an', 100, 170, 14), wd('kg CO₂/m²/an', 260, 170, 14)),
      TODAY
    ).extracted;
    expect(f).toMatchObject({ consoKwh: 177, gesKg: 29 });
    expect(f.reliability.consoKwh).toBe('ancre');
  });

  test('Figaro (GES de la case « 2 » coupé) : sans relecture, jamais « ancré » ; après relecture « 29 » → 177 / 29', () => {
    const raw = load('figaro-case-coupee-synth');
    const before = parseCapture(raw, TODAY).extracted;
    expect(before.consoKwh).toBe(177);
    expect(before.reliability.gesKg).not.toBe('ancre');
    // la relecture ciblée (liste blanche de chiffres) rend « 29 » pour la boîte coupée
    const norm = normalizeWords(raw);
    const idx = norm.words.findIndex((w) => w.text === '2');
    const after = parseCapture(applyRereads(norm, { [idx]: { text: '29', conf: 80 } }), TODAY).extracted;
    expect(after).toMatchObject({ consoKwh: 177, gesKg: 29 });
  });

  test('unités déformées reconnues, sans confondre kWh et kg CO₂', () => {
    for (const [conso, ges] of [
      ['kwhymŸan', 'kaCOy/mŸ'],
      ["Kwh/m'.an", 'kgCO2/m*an'],
      ['kWh/m².an', 'ke CO,/m\'an'],
    ]) {
      const e = parseCapture(ocr(wd('172', 100, 100, 50), wd(conso, 100, 160, 14, 30), wd('26', 400, 100, 50), wd(ges, 400, 160, 14, 30)), TODAY).extracted;
      expect(e, `${conso} / ${ges}`).toMatchObject({ consoKwh: 172, gesKg: 26 });
      expect(e.reliability.consoKwh, 'unité déformée = à vérifier').toBe('repli');
    }
    // un chiffre rattaché à une unité kg CO₂ ne devient jamais la consommation, et inversement
    const onlyGes = parseCapture(ocr(wd('26', 100, 100, 50), wd('kg CO₂/m²/an', 100, 160, 14)), TODAY).extracted;
    expect(onlyGes.consoKwh).toBeNull();
    expect(onlyGes.gesKg).toBe(26);
    const onlyConso = parseCapture(ocr(wd('172', 100, 100, 50), wd('kWh/m²/an', 100, 160, 14)), TODAY).extracted;
    expect(onlyConso.gesKg).toBeNull();
    expect(onlyConso.consoKwh).toBe(172);
  });

  test('cohérence : conso ≤ GES → « à vérifier », jamais « ancré »', () => {
    const e = parseCapture(ocr(wd('20', 100, 100, 50), wd('kWh/m²/an', 100, 160, 14), wd('90', 400, 100, 50), wd('kg CO₂/m²/an', 400, 160, 14)), TODAY).extracted;
    expect(e.reliability.consoKwh).toBe('repli');
    expect(e.reliability.gesKg).toBe('repli');
  });

  test('GES lu à deux endroits avec deux valeurs différentes → « à vérifier »', () => {
    const e = parseCapture(
      ocr(wd('172', 100, 100, 50), wd('kWh/m²/an', 100, 160, 14), wd('26', 400, 100, 50), wd('kg CO₂/m²/an', 400, 160, 14), wd('29', 800, 100, 50), wd('kg CO₂/m²/an', 800, 160, 14)),
      TODAY
    ).extracted;
    expect(e.reliability.gesKg).toBe('repli');
  });

  test('montants (« € ») et milliers (« 7 415 kWh/m²/an ») ignorés', () => {
    const e = parseCapture(ocr(wd('7', 100, 100, 20), wd('415', 120, 100, 20), wd('kWh/m²/an', 160, 100, 14), wd('154', 100, 200, 20), wd('€', 160, 200, 20), wd('kg CO₂/m²/an', 220, 200, 14)), TODAY).extracted;
    expect(e.consoKwh).toBeNull();
    expect(e.gesKg).toBeNull();
  });

  test('« ² » mal lu (m?, m*) : unité toujours canonique → ancré ; relecture discordante → à vérifier', () => {
    const base = [wd('148', 100, 100, 60), wd('32*', 260, 100, 60), wd('kWh/m?/an', 100, 170, 14), wd('kg COz/m*/an', 260, 170, 14)];
    const e = parseCapture(ocr(...base), TODAY).extracted;
    expect(e).toMatchObject({ consoKwh: 148, gesKg: 32 });
    expect(e.reliability.consoKwh).toBe('ancre');
    const n = normalizeWords(ocr(...base));
    const d = parseCapture(applyRereads(n, { 0: { doubt: true } }), TODAY).extracted;
    expect(d.consoKwh).toBe(148);
    expect(d.reliability.consoKwh).toBe('repli');
  });

  test('fusion de deux passes : meilleur des deux, champ par champ', () => {
    const p1 = parseCapture(ocr(wd('172', 100, 100, 50), wd('kWh/m²/an', 100, 160, 14)), TODAY);
    const p2 = parseCapture(ocr(wd('26', 100, 100, 50), wd('kg CO₂/m²/an', 100, 160, 14)), TODAY);
    const m = mergeParse(p1, p2);
    expect(m.extracted).toMatchObject({ consoKwh: 172, gesKg: 26 });
    expect(m.pass).toBe('1+2');
  });

  // Vraies captures : déposer `real-<nom>.json` (JSON brut du mode diagnostic) et
  // `real-<nom>.expected.json` ({ "consoKwh": 172, "gesKg": 26 }) dans tests/fixtures/ocr/.
  const dir = path.join(process.cwd(), 'tests/fixtures/ocr');
  for (const f of fs.readdirSync(dir).filter((n) => /^real-.*\.json$/.test(n) && !n.endsWith('.expected.json'))) {
    const name = f.replace(/\.json$/, '');
    test(`capture réelle ${name}`, () => {
      const exp = JSON.parse(fs.readFileSync(path.join(dir, `${name}.expected.json`), 'utf8'));
      const t0 = performance.now();
      const e = parseCapture(load(name), TODAY).extracted;
      console.log(`${name}: parseur ${(performance.now() - t0).toFixed(1)} ms`);
      expect(e).toMatchObject(exp);
    });
  }
});

// ---------- Recoupement des occurrences (case récapitulative / flèche de l'échelle) ----------
test.describe('Recoupement conso / GES entre les deux panneaux', () => {
  test('GES lu 25 dans la case de gauche, 29 sur la flèche (sans ancre) : 29 retenu, « à vérifier », 25 gardé dans le diagnostic', () => {
    const out = parseCapture(load('real-figaro-ges25'), TODAY);
    expect(out.extracted).toMatchObject({ consoKwh: 177, gesKg: 29 });
    expect(out.extracted.reliability.gesKg).toBe('repli'); // jamais « lu » en cas de désaccord
    const d = out.decisions.find((x) => x.field === 'gesKg')!;
    expect(d.candidates!.map((c) => [c.value, c.retained]).sort()).toEqual([[25, false], [29, true]]);
    expect(d.candidates!.find((c) => c.value === 29)).toMatchObject({ panel: 'droite', anchor: 'aucune' });
    expect(d.candidates!.find((c) => c.value === 25)).toMatchObject({ panel: 'gauche', anchor: 'stricte' });
    expect(d.rule).toMatch(/discordantes.*29.*caractères les plus hauts/);
    // Conso : unité « kWh/m*.an » lue avec une confiance de 28 → « à vérifier », jamais « lu ».
    expect(out.extracted.reliability.consoKwh).toBe('repli');
    expect(out.decisions.find((x) => x.field === 'consoKwh')!.why).toMatch(/confiance unité 28/);
  });

  test('lectures concordantes (25 → 29 corrigé dans la case) : fiabilité « lu » conservée', () => {
    const o = load('real-figaro-ges25');
    o.words = o.words.map((w) => (w.text === '25' ? { ...w, text: '29' } : w));
    const out = parseCapture(o, TODAY);
    expect(out.extracted).toMatchObject({ consoKwh: 177, gesKg: 29 });
    expect(out.extracted.reliability.gesKg).toBe('ancre');
    expect(out.decisions.find((x) => x.field === 'gesKg')!.rule).toMatch(/concordantes/);
  });

  test('la valeur des étiquettes de l’échelle (petits chiffres) n’entre pas en concurrence', () => {
    const o = load('real-figaro-ges25');
    const out = parseCapture(o, TODAY);
    const d = out.decisions.find((x) => x.field === 'gesKg')!;
    expect(d.candidates!.some((c) => [6, 11, 30, 50, 70, 100].includes(c.value))).toBe(false);
  });

  test('classe incompatible avec la valeur : « à vérifier » (non bloquant)', () => {
    const o = load('real-figaro-ges25');
    // Lettre de classe à la hauteur de la flèche (panneau de droite) : F est incompatible avec 29 (classe C).
    const letter = (t: string) => ({ text: t, x0: 1100, y0: 402, x1: 1126, y1: 438, conf: 88 });
    o.words = [...o.words.map((w) => (w.text === '25' ? { ...w, text: '29' } : w)), letter('F')];
    const out = parseCapture(o, TODAY);
    expect(out.extracted.gesKg).toBe(29);
    expect(out.extracted.reliability.gesKg).toBe('repli');
    expect(out.decisions.find((x) => x.field === 'gesKg')!.why).toMatch(/classe F/);
    // Lettre cohérente (C) : « lu » conservé, note de cohérence.
    o.words = [...o.words.filter((w) => w.text !== 'F'), letter('C')];
    const ok = parseCapture(o, TODAY);
    expect(ok.extracted.reliability.gesKg).toBe('ancre');
    expect(ok.decisions.find((x) => x.field === 'gesKg')!.rule).toMatch(/classe C cohérente/);
  });

  test('sans titres de panneaux : comportement inchangé', () => {
    const o = load('real-figaro-ges25');
    o.words = o.words.filter((w) => !/^(Emission|Diagnostic|Performance)$/.test(w.text));
    const out = parseCapture(o, TODAY);
    expect(out.extracted.gesKg).toBe(25);
    expect(out.decisions.find((x) => x.field === 'gesKg')!.candidates).toBeUndefined();
  });

  test('capture réelle Leboncoin (« Performance énergétique », 172 / 26, « Après le 1er juillet 2021 ») : valeurs ancrées, ni surface, ni étage, ni année', () => {
    const out = parseCapture(load('real-leboncoin'), TODAY);
    expect(out.extracted).toMatchObject({ consoKwh: 172, gesKg: 26, surface: null, etage: null, anneeConstruction: null, energieFinaleKwh: null });
    expect(out.extracted.reliability.consoKwh).toBe('ancre');
    expect(out.extracted.reliability.gesKg).toBe('ancre');
  });

  test('non-régression SeLoger / Bien’ici / Figaro : mêmes valeurs et mêmes fiabilités qu’avant', () => {
    const real = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'tests/fixtures/ocr/_reference-fiabilites.json'), 'utf8')) as Record<string, [number, number, string, string]>;
    // Référence = sortie du parseur avant ce changement (fichier généré sur main) : valeurs ET fiabilités identiques.
    expect(Object.keys(real).sort()).toEqual(['real-bienici', 'real-bienici-crop', 'real-figaro', 'real-seloger']);
    expect([real['real-seloger'].slice(0, 2), real['real-bienici'].slice(0, 2), real['real-bienici-crop'].slice(0, 2), real['real-figaro'].slice(0, 2)]).toEqual([[172, 26], [148, 32], [148, 32], [177, 29]]);
    for (const n of Object.keys(real)) {
      const e = run(n);
      expect([e.consoKwh, e.gesKg], n).toEqual(real[n].slice(0, 2));
      expect([e.reliability.consoKwh, e.reliability.gesKg], n).toEqual(real[n].slice(2));
    }
  });
});

// ---------- Énergie finale : l'unité ne distingue PAS un total d'une conso par m² ----------
// Sur une vraie capture, le DPE imprime « 7415 kWh/m².an (énergie finale) » : même forme d'unité que la conso. On distingue
// par la grandeur (≥ 1000) et le contexte (« finale », ligne des badges, montants en euros).
test.describe('Énergie finale annuelle : unité quelconque, grandeur et contexte', () => {
  test('capture réelle Bien’ici (recadrage serré, petit format) : 7415 lu, « ancre » ; conso/GES inchangés', () => {
    const e = run('real-bienici-crop');
    expect(e).toMatchObject({ consoKwh: 148, gesKg: 32, energieFinaleKwh: 7415 });
    expect(e.reliability.energieFinaleKwh).toBe('ancre'); // « énergie finale » sur la même ligne que « 7415 kWh/mŸan »
  });

  test('capture réelle Bien’ici précédente : 7415 toujours lu (à vérifier)', () => {
    const e = run('real-bienici');
    expect(e.energieFinaleKwh).toBe(7415);
    expect(e.reliability.energieFinaleKwh).toBe('repli');
  });

  test('fixtures sans total annuel (réelles SeLoger / Figaro, aberrantes, colle-virgule…) : énergie finale nulle', () => {
    for (const n of ['real-seloger', 'real-leboncoin', 'real-figaro', 'real-figaro-ges25', 'aberrantes', 'colle-virgule', 'floue', 'sans-rapport', 'classes-seules', 'figaro-fenetre']) {
      const e = run(n);
      expect(e.energieFinaleKwh, n).toBeNull();
      expect(e.reliability.energieFinaleKwh, n).toBe('absent');
    }
  });

  test('unité de n’importe quelle forme : « kWh/an », « kWh/m².an », « kWh/m²/an », abîmée — avec ou sans « an » dans le mot', () => {
    const lu = (unite: string) => parseCapture(ocr(wd('7415', 100, 400, 30), wd(unite, 190, 400, 30)), TODAY).extracted;
    for (const u of ['kWh/an', 'kWh/m².an', 'kWh/m²/an', 'kWh/mŸan', 'kWh/mŸ', 'kWhymÉ', 'kWh']) {
      expect(lu(u).energieFinaleKwh, u).toBe(7415);
      expect(lu(u).reliability.energieFinaleKwh, u).toBe('repli'); // pas de « finale » : à vérifier
    }
  });

  test('seuil : un nombre de moins de 1000 (conso par m²) n’est jamais une énergie finale, quelle que soit l’unité', () => {
    const lu = (n: string, unite: string) => parseCapture(ocr(wd(n, 100, 400, 30), wd(unite, 190, 400, 30)), TODAY).extracted.energieFinaleKwh;
    expect(lu('172', 'kWh/m².an')).toBeNull();
    expect(lu('999', 'kWh/m²/an')).toBeNull();
    expect(lu('800', 'kWh/an')).toBeNull();
    expect(lu('1000', 'kWh/an')).toBe(1000);
    expect(lu('99999', 'kWh/an')).toBe(99999);
    expect(lu('100001', 'kWh/an')).toBeNull();
  });

  test('« 7 » « 415 » (groupes de milliers) + unité « kWh/mŸ » abîmée', () => {
    const e = parseCapture(ocr(wd('7', 100, 400, 30), wd('415', 120, 400, 30), wd('kWh/mŸ', 170, 400, 30)), TODAY).extracted;
    expect(e.energieFinaleKwh).toBe(7415);
  });

  test('jamais un montant en euros ni un nombre sans « kWh » collé', () => {
    const phrase = (...mots: ReturnType<typeof wd>[]) => parseCapture(ocr(...mots), TODAY).extracted.energieFinaleKwh;
    // « Entre 802 € et 1 084 € par an »
    expect(phrase(wd('Entre', 10, 400, 24), wd('802', 70, 400, 24), wd('€', 110, 400, 24), wd('et', 130, 400, 24), wd('1', 155, 400, 24), wd('084', 170, 400, 24), wd('€', 210, 400, 24), wd('par', 230, 400, 24), wd('an', 265, 400, 24))).toBeNull();
    // 4 chiffres suivis de « € » (et non de « kWh »)
    expect(phrase(wd('7415', 100, 400, 30), wd('€', 190, 400, 30))).toBeNull();
    // « kWh » PAS collé : nombre trop loin à gauche de l'unité (plus de 2,5 hauteurs de caractère)
    expect(phrase(wd('7415', 10, 400, 30), wd('kWh/an', 400, 400, 30))).toBeNull();
    // Nombre seul, sans unité
    expect(phrase(wd('7415', 100, 400, 30))).toBeNull();
  });

  test('ligne des badges : un nombre de la même ligne qu’une unité « kg » est le candidat conso/GES, pas une énergie finale', () => {
    const e = parseCapture(ocr(wd('5000', 80, 20, 30), wd('kWh/m²/an', 131, 20, 30), wd('999', 480, 20, 30), wd('kg', 520, 20, 30), wd('CO₂/m²/an', 549, 20, 30)), TODAY).extracted;
    expect(e.energieFinaleKwh).toBeNull();
    // Même nombre + unité seuls sur leur ligne (sous le badge), avec « finale » : lu, « ancre ».
    const sous = parseCapture(ocr(wd('148', 80, 20, 60), wd('kWh/m²/an', 80, 90, 24), wd('kg', 520, 90, 24), wd('7415', 80, 140, 24), wd('kWh/m².an', 150, 140, 24), wd('énergie', 260, 140, 24), wd('finale', 330, 140, 24)), TODAY).extracted;
    expect(sous.energieFinaleKwh).toBe(7415);
    expect(sous.reliability.energieFinaleKwh).toBe('ancre');
  });

  test('« finale » reconnu de façon floue (« frnale », « fnale ») sur la ligne ou JUSTE AU-DESSUS → « ancre » ; sinon « repli »', () => {
    for (const mot of ['finale', 'frnale', 'fnale', 'Finale']) {
      const meme = parseCapture(ocr(wd('énergie', 100, 360, 24), wd(mot, 190, 360, 24), wd('7415', 100, 400, 30), wd('kWh/mŸ', 190, 400, 30)), TODAY).extracted;
      expect(meme.reliability.energieFinaleKwh, mot).toBe('ancre');
    }
    // « finale » séparé du total par une autre ligne : pas « juste au-dessus ».
    const loin = parseCapture(ocr(wd('finale', 100, 100, 24), wd('Diagnostic', 100, 250, 24), wd('7415', 100, 400, 30), wd('kWh/mŸ', 190, 400, 30)), TODAY).extracted;
    expect(loin.reliability.energieFinaleKwh).toBe('repli');
  });

  test('plusieurs totaux sans « finale » : ambigu → rien', () => {
    const e = parseCapture(ocr(wd('7415', 100, 400, 30), wd('kWh/an', 190, 400, 30), wd('9120', 100, 460, 30), wd('kWh/an', 190, 460, 30)), TODAY).extracted;
    expect(e.energieFinaleKwh).toBeNull();
  });
});

// ---------- Petites captures : agrandissement adaptatif et garde-fous de cohérence ----------
// Recadrage réel Bien’ici de classe C (161 kWh/m²/an, 24* kg CO₂/m²/an, « 131 kWh/m².an (énergie finale) »), 621×266 px :
// FICHIER D’ORIGINE de l’utilisateur, redimensionné à ×1, ×1,5, ×2, ×3 puis lu par le vrai OCR du site (Tesseract).
test.describe('Petites captures : agrandissement adaptatif et garde-fous de cohérence', () => {
  type Scales = { scales: Record<'x1' | 'x1.5' | 'x2' | 'x3', { pass1: OcrResult; pass2: OcrResult }> };
  const scales = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'tests/fixtures/ocr/echelles-bienici-crop2.json'), 'utf8')) as Scales;
  const readBoth = (k: keyof Scales['scales']) => mergeParse(parseCapture(scales.scales[k].pass1, TODAY), parseCapture(scales.scales[k].pass2, TODAY)).extracted;
  const noUnits = (o: OcrResult): OcrResult => ({ ...o, words: o.words.filter((w) => !/^k[wvyug]|\/m|m2|m²|\.an|^an$|^\(|co/i.test(w.text)) });
  const show = (o: OcrResult, words: OcrResult['words']) => parseCapture({ ...o, words }, TODAY);

  test('workScale : ×2 jusqu’à 626 px de large (comportement historique), jusqu’à ×4 pour les images étroites, toujours plafonné', () => {
    expect(workScale(1126, 418)).toBe(2);
    expect(workScale(626, 242)).toBe(2);
    expect(workScale(440, 186)).toBeGreaterThan(2.7);
    expect(workScale(440, 186)).toBeLessThan(3);
    expect(workScale(300, 200)).toBe(4);
    expect(300 * workScale(300, 6000)).toBeLessThanOrEqual(4000);
    expect(6000 * workScale(300, 6000)).toBeLessThanOrEqual(4000 + 1);
    const big = workScale(6000, 6000);
    expect(6000 * big * 6000 * big).toBeLessThanOrEqual(14_000_000 + 1);
  });

  test('fichier d’origine lu à ×1, ×1,5, ×2, ×3 : 161 / 24 à chaque échelle (« lu » si la lettre de classe est retrouvée et cohérente, sinon « à vérifier »), jamais 24 pris pour la consommation', () => {
    for (const k of ['x1', 'x1.5', 'x2', 'x3'] as const) {
      const e = readBoth(k);
      expect(e, k).toMatchObject({ consoKwh: 161, gesKg: 24 });
      // « lu » quand la lettre de classe C est retrouvée près de la flèche et cohérente (×1, ×1,5) ; sinon « à vérifier » (×2, ×3 : lettre non retrouvée).
      const attendu = k === 'x1' || k === 'x1.5' ? 'ancre' : 'repli';
      expect(e.reliability, k).toMatchObject({ consoKwh: attendu, gesKg: attendu });
    }
  });

  test('« 61| » (le 1 de « 161 » avalé par un trait collé), sans unité lue : refusé quand la relecture ne lit rien ; proposé « à vérifier » sinon', () => {
    const o = noUnits(scales.scales.x2.pass1);
    const words = o.words.map((w) => (w.text === '161|' ? { ...w, text: '61|' } : w));
    // 24/61 = 0,39 : hors plage ADEME (0,009–0,33), sans unité lue → le GES est refusé avec cette consommation.
    expect(show(o, words).extracted).toMatchObject({ consoKwh: 61, gesKg: null });
    const n = normalizeWords({ ...o, words });
    const idx = n.words.findIndex((w) => w.text === '61');
    const e = parseCapture(applyRereads(n, { [idx]: { unread: true } }), TODAY).extracted;
    expect(e.consoKwh).toBeNull();
    expect(e.reliability.consoKwh).toBe('absent');
    expect(e.gesKg).toBe(24);
  });

  test('« 24 » n’est jamais pris pour la consommation quand un nombre plus grand de même taille le précède sur la rangée', () => {
    const o = scales.scales.x2.pass1;
    // On sépare « 161| » en « 161 » + jeton intercalaire : la règle « deux gros nombres côte à côte » est bloquée.
    const words = o.words.flatMap((w) => (w.text === '161|' ? [{ ...w, text: '161', x1: w.x0 + 140 }, { ...w, text: 'x', x0: w.x0 + 146 }] : [w]));
    const e = show(o, words).extracted;
    expect(e.consoKwh).not.toBe(24);
    expect(e.consoKwh).toBe(161);
  });

  test('nombre sans unité lue, classe voisine incompatible : refusé ; classe compatible : proposé et « lu »', () => {
    const o = noUnits(scales.scales.x2.pass1);
    const only24 = o.words.filter((w) => !/^161/.test(w.text));
    const withC = show(o, only24); // la lettre « C » est lue près de la flèche ; 24 relève de la classe A
    expect(withC.extracted.consoKwh).toBeNull();
    expect(withC.extracted.reliability.consoKwh).toBe('absent');
    expect(withC.decisions.find((d) => d.field === 'consoKwh')!.why).toMatch(/refusé/);
    const withA = show(o, only24.map((w) => (w.text === 'C' ? { ...w, text: 'A' } : w)));
    expect(withA.extracted.consoKwh).toBe(24);
    // Classe compatible : valeur cohérente avec la lettre lue → « lue » (plus « à vérifier »).
    expect(withA.extracted.reliability.consoKwh).toBe('ancre');
  });

  test('« 131 » de la ligne « (énergie finale) » (énergie finale par m²) n’est jamais la consommation ni le GES', () => {
    const o = scales.scales.x2.pass1;
    const words = o.words.filter((w) => !/^161/.test(w.text) && !/^24/.test(w.text) && !/^—_?24/.test(w.text));
    const e = show(o, words).extracted;
    expect(e.consoKwh).not.toBe(131);
    expect(e.gesKg).not.toBe(131);
    expect(run('real-seloger')).toMatchObject({ consoKwh: 172, gesKg: 26 }); // « énergie primaire » : non concernée
  });

  test('fixture « real-bienici-crop2 » (fichier d’origine) : 161 / 24, énergie finale non lue', () => {
    expect(run('real-bienici-crop2')).toMatchObject({ consoKwh: 161, gesKg: 24, energieFinaleKwh: null });
  });
});

// ---------- Page d’annonce entière : zone du diagnostic, échelle mesurée, plausibilité ADEME, arrondissements, date ----------
test.describe('Page d’annonce entière : zone « DIAGNOSTIC DE PERFORMANCE ÉNERGÉTIQUE »', () => {
  test('la zone est repérée par son titre en capitales ; l’échelle mesurée donne ~2,85 × la hauteur du titre', () => {
    const z = diagnosticZoneOf(load('real-bienici-page-diag'))!;
    expect(z).not.toBeNull();
    expect(z.headingH).toBeGreaterThan(20);
    expect(z.headingH).toBeLessThan(30);
    expect(z.digitH).toBeCloseTo(2.85 * z.headingH, 5);
    // Recadrage : titre en capitales de 27 px → chiffres de ~77 px (mesurés sur le fichier d’origine).
    const c = diagnosticZoneOf(load('real-bienici-crop2'))!;
    expect(c.digitH).toBeGreaterThan(70);
    expect(c.digitH).toBeLessThan(85);
    // Pas de titre (recadrages serrés des badges, autres fixtures) : pas de zone, comportement inchangé.
    expect(diagnosticZoneOf(load('real-bienici-crop'))).toBeNull();
    expect(diagnosticZoneOf(load('real-seloger'))).toBeNull();
  });

  test('page avec le diagnostic visible : 161 / 24, étage 4, année 1965, arrondissement 4 — seuls conso/GES viennent de la zone', () => {
    const e = run('real-bienici-page-diag');
    expect(e).toMatchObject({ consoKwh: 161, gesKg: 24, etage: 4, anneeConstruction: 1965, arrondissement: 4 });
    expect(e.reliability.consoKwh).toBe('repli');
  });

  test('page dont le diagnostic est coupé en bas de l’écran : conso/GES non lus (jamais un nombre de la carte, des prix ou de l’agence)', () => {
    const e = run('real-bienici-page-haut');
    expect(e.consoKwh).toBeNull();
    expect(e.gesKg).toBeNull();
    expect(e).toMatchObject({ surface: 57, etage: 4, anneeConstruction: 1965 });
    // Sans la zone, l’ancien parseur y lisait « 1 » (conso) et « 63 » (GES) : nombres de la page sans rapport avec le DPE.
    const o = load('real-bienici-page-haut');
    const noHeading = { ...o, words: o.words.filter((w) => !/^(DIAGNOSTIC|PERFORMANCE|ENERGETIQUE|ÉNERGÉTIQUE)$/.test(w.text)) };
    const bare = parseCapture(noHeading, TODAY).extracted;
    expect([bare.consoKwh, bare.gesKg]).toEqual([null, null]); // page entière sans titre : jamais de « plus grand nombre »
  });

  test('plausibilité ADEME : conso 10–800 kWh/m²/an, GES 0–200 kg/m²/an', () => {
    for (const v of [1, 3, 9]) expect(plausible('consoKwh', v), String(v)).toBe(false);
    for (const v of [10, 24, 161, 420, 800]) expect(plausible('consoKwh', v), String(v)).toBe(true);
    for (const v of [801, 1000, 5000]) expect(plausible('consoKwh', v), String(v)).toBe(false);
    for (const v of [0, 2, 24, 100, 200]) expect(plausible('gesKg', v), String(v)).toBe(true);
    for (const v of [201, 300]) expect(plausible('gesKg', v), String(v)).toBe(false);
  });

  test('fil d’ariane « Marseille 4e (13004) » et titre « MARSEILLE 5E » : le fil d’ariane (ville, arrondissement et code ensemble) l’emporte, lu', () => {
    const e = parseCapture(load('real-bienici-page-haut'), TODAY);
    expect(e.extracted).toMatchObject({ arrondissement: 4, codePostal: '13004', arrondissementsCites: [] });
    expect(e.extracted.reliability.codePostal).toBe('ancre');
    expect(e.decisions.find((d) => d.field === 'codePostal')!.why).toMatch(/sous-titre|fil d/);
    const d = parseCapture(load('real-bienici-page-diag'), TODAY);
    expect(d.extracted).toMatchObject({ arrondissement: 4, codePostal: '13004' });
    expect(d.extracted.reliability.arrondissement).toBe('ancre');
  });

  test('deux passes sur la même page : même lieu, fusion inchangée', () => {
    const o = load('real-bienici-page-haut');
    const p1 = parseCapture(o, TODAY);
    const p2 = parseCapture({ ...o, words: o.words.filter((w) => !/^(MARSEILLE|5E)$/.test(w.text)) }, TODAY);
    expect(p2.extracted.codePostal).toBe('13004');
    expect(mergeParse(p2, p1).extracted).toMatchObject({ codePostal: '13004', arrondissementsCites: [] });
    expect(mergeParse(p1, p2).extracted).toMatchObject({ codePostal: '13004', arrondissementsCites: [] });
  });

  test('l’adresse postale de l’agence (« 24 rue … 13007 Marseille 7e ») n’est pas un arrondissement du bien', () => {
    const e = parseCapture(load('real-bienici-page-diag'), TODAY);
    expect(e.decisions.find((d) => d.field === 'codePostal')!.why).not.toMatch(/7/);
    expect(e.extracted.codePostal).toBe('13004');
  });

  test('date « 24 septembre 2026 » sur deux lignes : l’année est cherchée sous le mois ; sans elle, la boîte de relecture est proposée', () => {
    const o = load('real-bienici-page-haut');
    expect(parseCapture(o, TODAY).extracted.dateDpe).toBeNull();
    const box = findDateRereadBox(o)!;
    expect(box).not.toBeNull();
    const month = o.words.find((w) => w.text === 'septembre')!;
    expect(box.x0).toBeLessThan(month.x0);
    expect(box.x1).toBeGreaterThan(month.x1);
    expect(box.y0).toBeLessThan(month.y0);
    expect(box.y1).toBeGreaterThan(month.y1);
    // Relecture ciblée simulée : le mot « 2026 » lu sous « septembre » (repère de l’image).
    const year = { text: '2026', x0: month.x0 - 280, y0: month.y1 + 6, x1: month.x0 - 190, y1: month.y1 + 34, conf: 90 };
    const read = parseCapture({ ...o, words: [...o.words, year] }, TODAY);
    expect(read.extracted.dateDpe).toBe('2026-09-24');
    expect(read.extracted.reliability.dateDpe).toBe('ancre');
    expect(findDateRereadBox({ ...o, words: [...o.words, year] })).toBeNull();
  });

  test('« Diagnostic réalisé après le 1er juillet 2021 » n’est jamais la date du DPE', () => {
    for (const n of ['real-bienici-page-diag', 'real-bienici-crop2', 'real-bienici-page-haut']) expect(run(n).dateDpe, n).toBeNull();
  });
});

test.describe('Garde-fous GES/consommation, barres et ancres (captures de Cyril)', () => {
  const scales = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'tests/fixtures/ocr/echelles-bienici-crop2.json'), 'utf8'));
  const base: OcrResult = scales.scales.x2.pass1;
  const noUnits = (o: OcrResult): OcrResult => ({ ...o, words: o.words.filter((w) => !/^k[wvyug]|\/m|m2|m²|\.an|^an$|^\(|co/i.test(w.text)) });
  const withGes = (o: OcrResult, ges: string): OcrResult => ({ ...o, words: o.words.map((w) => (/^24\*?$/.test(w.text) ? { ...w, text: ges } : w)) });

  test('rapport GES/conso hors plage ADEME : refusé sans unité (GES 1 pour conso 161), accepté avec l’unité lue', () => {
    expect(parseCapture(withGes(noUnits(base), '1*'), TODAY).extracted.gesKg).toBeNull();
    expect(parseCapture(withGes(noUnits(base), '24*'), TODAY).extracted.gesKg).toBe(24);
    // Unité lue : un GES très bas (bois, réseau de chaleur) reste accepté.
    expect(parseCapture(withGes(base, '1*'), TODAY).extracted.gesKg).toBe(1);
  });

  test('« 161j24* » : la barre lue comme j, I, l ou ! sépare les deux nombres', () => {
    for (const ch of ['j', 'I', 'l', '!', '|']) {
      const o: OcrResult = { ...base, words: [{ text: `161${ch}24*`, x0: 10, y0: 10, x1: 300, y1: 90, conf: 80 }] };
      expect(normalizeWords(o).words.map((w) => w.text), ch).toEqual(['161', '|', '24*']);
    }
    // Un mot ordinaire n'est pas coupé.
    expect(normalizeWords({ ...base, words: [{ text: 'bijou', x0: 0, y0: 0, x1: 50, y1: 20, conf: 90 }] }).words.map((w) => w.text)).toEqual(['bijou']);
  });

  test('captures réelles de Cyril (lissage « bas ») : jamais « 1 » pour le GES, jamais de consommation inventée', () => {
    expect(run('real-bienici-cyril-page-lissage-bas').gesKg).toBe(24);
    expect(run('real-bienici-cyril-crop-lissage-bas')).toMatchObject({ consoKwh: 161, gesKg: 24 });
  });

  test('rééchantillonnage Lanczos : déterministe, conserve une image unie, borne 0–255, réduction et agrandissement', () => {
    const flat = new Uint8ClampedArray(40 * 20).fill(200);
    for (const [w, h] of [[120, 60], [13, 7]]) {
      const r = resizeGray(flat, 40, 20, w, h)!;
      expect(r.length).toBe(w * h);
      expect(new Set(r)).toEqual(new Set([200]));
    }
    const noisy = new Uint8ClampedArray(64 * 32).map((_, i) => (i * 37) % 256);
    const a = resizeGray(noisy, 64, 32, 192, 96)!;
    const b = resizeGray(noisy, 64, 32, 192, 96)!;
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
    expect(resizeGray(noisy, 64, 32, 192, 96, -1)).toBeNull(); // budget de temps dépassé → repli sur drawImage
  });
});

// ---------- Nombre TOTAL de niveaux de l'immeuble (« Étage 5/6 », « 4e étage (sur 10) ») ----------
test.describe('Nombre de niveaux de l’immeuble', () => {
  const line = (text: string, y = 100) => {
    let x = 50;
    return text.split(' ').map((t) => { const w = wd(t, x, y, 20); x = w.x1 + 12; return w; });
  };
  const niv = (...texts: string[]) => parseCapture(ocr(...texts.flatMap((t, i) => line(t, 100 + i * 60))), TODAY).extracted;

  test('« Étage 5/6 » → 6 niveaux, lu (ancre) ; SeLoger réel : étage 5, 6 niveaux', () => {
    const e = niv('Étage 5/6');
    expect(e).toMatchObject({ etage: 5, nbNiveaux: 6 });
    expect(e.reliability.nbNiveaux).toBe('ancre');
    const s = run('seloger-fenetre');
    expect(s).toMatchObject({ etage: 5, nbNiveaux: 6 });
    expect(s.reliability.nbNiveaux).toBe('ancre');
    expect(run('bienici-page')).toMatchObject({ etage: 0, nbNiveaux: 5 });
  });

  test('« Étage : 5 sur 6 » aussi', () => {
    expect(niv('Étage : 5 sur 6')).toMatchObject({ etage: 5, nbNiveaux: 6 });
  });

  test('« 4e étage (sur 10) » → 10 niveaux mais « à vérifier » (repli), sur les captures réelles', () => {
    const e = niv('4e étage (sur 10) Construit en 1965');
    expect(e).toMatchObject({ etage: 4, nbNiveaux: 10 });
    expect(e.reliability.nbNiveaux).toBe('repli');
    for (const n of ['real-bienici-page-diag', 'real-bienici-page-haut', 'real-bienici-cyril-page-lanczos', 'real-bienici-cyril-page-lissage-bas']) {
      const r = run(n);
      expect(r, n).toMatchObject({ etage: 4, nbNiveaux: 10 });
      expect(r.reliability.nbNiveaux, n).toBe('repli');
    }
  });

  test('incohérent (total inférieur à l’étage) ou hors plage : ignoré', () => {
    expect(niv('Étage 5/3').nbNiveaux).toBeNull();
    expect(niv('Étage 2/99').nbNiveaux).toBeNull();
    expect(niv('4e étage (sur 3)').nbNiveaux).toBeNull();
  });

  test('absent des captures sans mention ; « nombre d’étages » / « immeuble de » ne comptent pas', () => {
    for (const n of ['real-bienici-crop', 'real-figaro', 'floue', 'aberrantes']) {
      const r = run(n);
      expect(r.nbNiveaux, n).toBeNull();
      expect(r.reliability.nbNiveaux, n).toBe('absent');
    }
    expect(niv('Immeuble de 6 étages', 'Étage 2').nbNiveaux).toBeNull();
  });
});

// ---------- France entière : lieu, type de bien, étage / étages de l'immeuble, surface décimale ----------
// Textes OCR synthétiques (aucune annonce réelle : ni adresse, ni téléphone, ni nom) dans tests/fixtures/annonces/.

/** Fabrique un résultat OCR à partir de lignes de texte : un mot par jeton, une ligne par ligne. */
function ocrOf(text: string): OcrResult {
  const words = text
    .split('\n')
    .filter(Boolean)
    .flatMap((line, i) => {
      let x = 20;
      return line.split(/\s+/).map((t) => {
        const w = { text: t, x0: x, y0: 40 + i * 50, x1: x + t.length * 14, y1: 62 + i * 50, conf: 95 };
        x += t.length * 14 + 12;
        return w;
      });
    });
  return { width: 900, height: 120 + words.length * 4, words };
}
const annonce = (n: string) => fs.readFileSync(path.join(process.cwd(), 'tests/fixtures/annonces', `${n}.txt`), 'utf8');
const readAnnonce = (n: string) => parseCapture(ocrOf(annonce(n)), TODAY);
const cp = (text: string) => parseCapture(ocrOf(text), TODAY).extracted;

test.describe('France entière : fixtures synthétiques', () => {
  test('Paris 20e : 75020, appartement, 3e étage sur 4 → étage 3 et 4 étages, surface décimale (26,83 et non 27)', () => {
    const { extracted: e, decisions } = readAnnonce('paris');
    expect(e).toMatchObject({ codePostal: '75020', arrondissement: null, typeBien: 'appartement', etage: 3, nbNiveaux: 4, surface: 26.83, consoKwh: 212, gesKg: 41 });
    expect(e.reliability).toMatchObject({ codePostal: 'ancre', typeBien: 'ancre', etage: 'ancre', nbNiveaux: 'ancre', surface: 'ancre' });
    // Le quartier n'est pas une commune : rien dans la lecture du lieu ne vient de « Père Lachaise - Réunion ».
    expect(decisions.find((d) => d.field === 'codePostal')!.why).not.toMatch(/lachaise|reunion/i);
    expect(decisions.find((d) => d.field === 'surface')!.why).toMatch(/décimale/);
  });

  test('Lyon 3e : 69003, studio, « Étage 5/6 » → étage 5 et 6 étages', () => {
    const { extracted: e } = readAnnonce('lyon');
    expect(e).toMatchObject({ codePostal: '69003', typeBien: 'appartement', etage: 5, nbNiveaux: 6, surface: 21.4 });
    expect(e.reliability).toMatchObject({ codePostal: 'ancre', nbNiveaux: 'ancre' });
  });

  test('commune rurale : « 71270 Charette-Varennes » est un candidat à vérifier auprès de la table (jamais proposé tel quel) ; la référence « Réf. 18342 » ne l’est pas', () => {
    const { extracted: e } = readAnnonce('rural');
    expect(e).toMatchObject({ codePostal: null, typeBien: 'appartement', etage: 0, surface: 64.2 });
    expect(e.reliability.codePostal).toBe('absent');
    expect(e.lieuCandidats).toHaveLength(1);
    expect(e.lieuCandidats[0].codePostal).toBe('71270');
    expect(e.lieuCandidats[0].noms).toContain('charette varennes');
  });

  test('maison : « Maison 5 pièces » / « villa » → maison lue ; « Pau 64000 » ; le terrain (450 m²) n’est pas la surface', () => {
    const { extracted: e } = readAnnonce('maison');
    expect(e).toMatchObject({ codePostal: null, typeBien: 'maison', surface: 118.4 });
    expect(e.lieuCandidats).toEqual([{ codePostal: '64000', noms: expect.arrayContaining(['pau']) }]);
    expect(e.reliability.typeBien).toBe('ancre');
  });

  test('Marseille inchangé : « Marseille 4e », 13004, « 4e arrondissement » (texte collé) → arrondissement 4', () => {
    for (const t of ['Marseille 4e', 'MARSEILLE 4E', 'Marseille (4e)', '13004 Marseille', 'Marseille 4ème']) {
      const e = cp(t);
      expect(e, t).toMatchObject({ codePostal: '13004', arrondissement: 4 });
      expect(e.reliability.codePostal, t).toBe('ancre');
    }
    expect(parseAnnonce('Appartement 4e arrondissement').codePostal).toBe('13004');
    expect(cp('Visite au 4e étage de Marseille').codePostal).toBeNull(); // « Marseille » sans nombre d'arrondissement
  });
});

test.describe('lieu : formes reconnues, rien d’inventé', () => {
  const lieu = (text: string) => readLieu(text.split('\n'), { streetFilter: true });

  test('arrondissements : Paris 20e → 75020, Paris 1er → 75001, Lyon 3e → 69003, Marseille 4e → 13004', () => {
    expect(lieu('Paris 20e').codePostal).toBe('75020');
    expect(lieu('PARIS 1ER').codePostal).toBe('75001');
    expect(lieu('Paris 16ème arrondissement').codePostal).toBe('75016');
    expect(lieu('Lyon 3e').codePostal).toBe('69003');
    expect(lieu('Lyon 9ème').codePostal).toBe('69009');
    expect(lieu('Marseille 4e')).toMatchObject({ codePostal: '13004', arrondissement: 4 });
    // Hors de la ville : Paris compte 20 arrondissements, Lyon 9, Marseille 16.
    expect(lieu('Paris 21e').codePostal).toBeNull();
    expect(lieu('Lyon 10e').codePostal).toBeNull();
    expect(lieu('Marseille 17e').codePostal).toBeNull();
  });

  test('un étage n’est pas un arrondissement : « Paris 3e étage », « Lyon 2e étage »', () => {
    expect(lieu('Appartement Paris 3e étage').codePostal).toBeNull();
    expect(lieu('Lyon 2e étage sans ascenseur').codePostal).toBeNull();
  });

  test('autre code postal collé à un nom (dans les deux sens) : jamais proposé tel quel, candidat à vérifier avec les mots voisins', () => {
    for (const [t, code, nom] of [['31000 Toulouse', '31000', 'toulouse'], ['Toulouse 31000', '31000', 'toulouse'], ['Saint-Étienne (42000)', '42000', 'saint etienne'], ['Fort-de-France 97200', '97200', 'fort de france']] as const) {
      const r = lieu(t);
      expect(r.codePostal, t).toBeNull();
      expect(r.rel, t).toBe('absent');
      expect(r.candidates, t).toEqual([{ codePostal: code, noms: expect.arrayContaining([nom]) }]);
    }
  });

  test('code seul, sans nom lu à côté : jamais un lieu, pas même un candidat (bruit de carte, prix, numéros)', () => {
    for (const t of ['18000', 'Code : 31000', '31000\n75020 € ?', '31000 et 31100', '180k € 18000 24 22 25708 G lg', '13004', 'F 13004 4e']) {
      const r = lieu(t);
      expect(r.codePostal, t).toBeNull();
      expect(r.rel, t).toBe('absent');
      expect(r.candidates.filter((c) => c.noms.some((n) => n.length > 3 && !/^(code|f)$/.test(n))), t).toEqual([]);
    }
  });

  test('code d’arrondissement : lu seulement avec le nom de sa ville (« 13004 Marseille », « Paris 75020 », « Lyon 69003 »)', () => {
    expect(lieu('13004 Marseille')).toMatchObject({ codePostal: '13004', arrondissement: 4, rel: 'ancre' });
    expect(lieu('Paris 75020')).toMatchObject({ codePostal: '75020', rel: 'ancre' });
    expect(lieu('Lyon, 69003')).toMatchObject({ codePostal: '69003', rel: 'ancre' });
    expect(lieu('13004 Paris').codePostal).toBeNull(); // la mauvaise ville
    expect(lieu('Code postal 13004').codePostal).toBeNull();
  });

  test('pas un code postal : référence, montant, surface, adresse d’agence, forme impossible', () => {
    for (const t of ['Réf. 31000', 'N° 31000', 'Mandat 31000', '12345 €', '31000 m²', '24 rue des Lilas 31000 Toulouse', '00123', '99999', '123456', '1 31000.5']) {
      expect(lieu(t).codePostal, t).toBeNull();
      expect(lieu(t).candidates, t).toEqual([]);
    }
  });

  test('un nom de quartier n’est pas une commune : jamais lu', () => {
    for (const t of ['Père Lachaise - Réunion', 'Part-Dieu', 'Quartier Belsunce', 'Vieux-Port', 'Saint-Étienne', 'Toulouse', 'Paris']) {
      expect(lieu(t), t).toMatchObject({ codePostal: null, rel: 'absent' });
    }
  });

  test('lieux incohérents : rien n’est proposé (« non lu ») ; Marseille 4e et 5e : les arrondissements cités restent connus', () => {
    expect(lieu('Marseille 5e\n13004 Marseille')).toMatchObject({ codePostal: null, arrondissement: null, rel: 'absent', cited: [4, 5], candidates: [] });
    const mixte = lieu('Paris 20e\nLyon 3e');
    expect(mixte).toMatchObject({ codePostal: null, rel: 'absent', cited: [] });
    expect(mixte.why).toMatch(/codes postaux discordants.*rien proposé/);
    // Un code isolé n'ébranle pas un lieu lu.
    expect(lieu('Marseille 4e\nAnnonce 31000')).toMatchObject({ codePostal: '13004', rel: 'ancre', candidates: [] });
  });

  test('le sous-titre « 13004 Marseille 4e (…) » l’emporte sur une autre mention du texte', () => {
    expect(lieu('Paris 5e\n13004 Marseille 4e (Cinq Avenues)')).toMatchObject({ codePostal: '13004', rel: 'ancre' });
    expect(lieu('Proche Lyon 3e\nAchat immobilier à Marseille (13000)\n13004 Marseille 4e (Cinq Avenues)')).toMatchObject({ codePostal: '13004', rel: 'ancre' });
    // Deux sous-titres qui se contredisent : rien.
    expect(lieu('13004 Marseille 4e\n13005 Marseille 5e')).toMatchObject({ codePostal: null, cited: [4, 5] });
  });

  test('fusion de deux passes : un lieu incohérent vu par une passe reste « non lu »', () => {
    const p1 = parseCapture(ocrOf('Marseille 5e\n13004 Marseille'), TODAY);
    const p2 = parseCapture(ocrOf('13004 Marseille'), TODAY);
    expect(p1.extracted).toMatchObject({ codePostal: null, arrondissementsCites: [4, 5] });
    expect(p2.extracted).toMatchObject({ codePostal: '13004' });
    for (const m of [mergeParse(p2, p1), mergeParse(p1, p2)]) {
      expect(m.extracted).toMatchObject({ codePostal: null, arrondissementsCites: [4, 5], lieuCandidats: [] });
      expect(m.extracted.reliability.codePostal).toBe('absent');
    }
  });
});

test.describe('type de bien', () => {
  const type = (t: string) => readTypeBien(t.split('\n'));

  test('maison / villa → maison ; appartement / studio → appartement (lus)', () => {
    for (const t of ['Maison 120 m²', 'Belle villa', 'MAISON DE VILLE']) expect(type(t), t).toMatchObject({ v: 'maison', rel: 'ancre' });
    for (const t of ['Appartement lumineux', 'Studio meublé', 'Appartements neufs']) expect(type(t), t).toMatchObject({ v: 'appartement', rel: 'ancre' });
  });

  test('« 2 pièces » à « 5 pièces », « T2 » à « T5 » → appartement « à vérifier » ; maison + pièces → maison lue', () => {
    for (const t of ['2 pièces', '3 pièces 60 m²', '4 pieces', '5 pièces', 'T2', 'T3 lumineux', 't4', 'T5']) expect(type(t), t).toMatchObject({ v: 'appartement', rel: 'repli' });
    expect(type('Maison 5 pièces')).toMatchObject({ v: 'maison', rel: 'ancre' });
    expect(type('Villa T5')).toMatchObject({ v: 'maison', rel: 'ancre' });
  });

  test('rien de lu : 1 pièce, T1, T6, texte sans type ; « maison de retraite » n’est pas un type de bien', () => {
    for (const t of ['1 pièce', 'T1', 'T6', '6 pièces', 'Diagnostic de performance énergétique', 'Proche maison de retraite et maison de quartier']) expect(type(t).v, t).toBeNull();
  });

  test('les deux types cités : le premier (titre) est retenu, « à vérifier »', () => {
    expect(type('Appartement 3 pièces\nProche maison de ville')).toMatchObject({ v: 'appartement', rel: 'repli' });
    expect(type('Maison avec appartement indépendant')).toMatchObject({ v: 'maison', rel: 'repli' });
  });
});

test.describe('étage, étages de l’immeuble, surface', () => {
  test('« 3e étage sur 4 » → 3 et 4 (lu) ; « Étage 5/6 » → 5 et 6 ; « 4e étage (sur 10) » reste « à vérifier » ; jamais inférieur à l’étage', () => {
    expect(cp('3e étage sur 4')).toMatchObject({ etage: 3, nbNiveaux: 4 });
    expect(cp('3e étage sur 4').reliability.nbNiveaux).toBe('ancre');
    expect(cp('Étage 5/6')).toMatchObject({ etage: 5, nbNiveaux: 6 });
    expect(cp('4e étage (sur 10)')).toMatchObject({ etage: 4, nbNiveaux: 10 });
    expect(cp('4e étage (sur 10)').reliability.nbNiveaux).toBe('repli');
    expect(cp('3e étage sur 2').nbNiveaux).toBeNull();
  });

  test('surface : la valeur décimale quand le titre arrondit, sinon la première', () => {
    expect(cp('Appartement 27 m²\nSurface habitable : 26,83 m²').surface).toBe(26.83);
    expect(cp('Appartement 26,83 m²\nSurface 27 m²').surface).toBe(26.83);
    expect(cp('Appartement 27 m²\nSurface habitable : 31,5 m²').surface).toBe(27); // 31,5 n'est pas l'arrondi de 27
    expect(cp('Appartement 54 m²').surface).toBe(54);
    expect(pickSurface([27, 26.83])).toEqual({ v: 26.83, decimal: true });
    expect(pickSurface([])).toBeNull();
  });
});

test.describe('texte collé (parseAnnonce)', () => {
  test('Paris, Lyon, commune rurale et maison : lieu, type, étage, étages, surface', () => {
    expect(parseAnnonce(annonce('paris'))).toMatchObject({ codePostal: '75020', typeBien: 'appartement', etage: 3, nbNiveaux: 4, surface: 26.83, conso: 212, ges: 41 });
    expect(parseAnnonce(annonce('lyon'))).toMatchObject({ codePostal: '69003', typeBien: 'appartement', etage: 5, nbNiveaux: 6, surface: 21.4 });
    // Un code postal hors arrondissements n'est lu qu'avec la table des communes (serveur) : le texte collé ne le propose pas seul.
    expect(parseAnnonce(annonce('rural'))).toMatchObject({ codePostal: undefined, typeBien: 'appartement', etage: 0 });
    expect(parseAnnonce(annonce('maison'))).toMatchObject({ codePostal: undefined, typeBien: 'maison', surface: 118.4 });
  });

  test('« 4e arrondissement » seul : Marseille par défaut, Paris ou Lyon si le texte les cite ; rien de lu sinon', () => {
    expect(parseAnnonce('Appartement 4e arrondissement').codePostal).toBe('13004');
    expect(parseAnnonce('Appartement Paris, 4e arrondissement').codePostal).toBe('75004');
    expect(parseAnnonce('Studio à Lyon, 7e arrondissement').codePostal).toBe('69007');
    expect(parseAnnonce('Appartement lumineux').codePostal).toBeUndefined();
  });
});

test.describe('brouillon de capture', () => {
  test('extractedToDraft : code postal, type, étages de l’immeuble ; ancien lecteur (arrondissement seul) = code 130NN', () => {
    const e = parseCapture(ocrOf(annonce('paris')), TODAY).extracted;
    const d = extractedToDraft(e);
    expect(d.parsed).toMatchObject({ codePostal: '75020', typeBien: 'appartement', etage: 3, nbNiveaux: 4, surface: 26.83 });
    expect(d.capture!.reliability).toMatchObject({ codePostal: 'ancre', typeBien: 'ancre' });
    const ancien = extractedToDraft({ ...e, codePostal: null, typeBien: null, arrondissement: 4, reliability: { ...e.reliability, arrondissement: 'repli', codePostal: 'absent' } });
    expect(ancien.parsed.codePostal).toBe('13004');
    expect(ancien.capture!.reliability.codePostal).toBe('repli');
  });
});

// ---------- Page d'annonce entière (carte + fiche + pied de page d'agence) : bruit de carte, prix en « k € », agence à Paris ----------
// Mise en page inventée, valeurs inventées (aucune annonce réelle) : carte à gauche, fiche à droite.
describe_layout();
function describe_layout() {
  const w = (text: string, x: number, y: number, h = 24, conf = 90) => ({ text, x0: x, y0: y, x1: x + Math.round(h * 0.55 * text.length), y1: y + h, conf });
  const row = (text: string, x: number, y: number, h = 24) => {
    let cx = x;
    return text.split(' ').map((t) => {
      const word = w(t, cx, y, h);
      cx = word.x1 + Math.round(h * 0.4);
      return word;
    });
  };
  const map = [
    ...row('199k €', 60, 190, 16), ...row('180k €', 540, 318, 16), ...row('250k €', 780, 535, 16), ...row('240k €', 550, 530, 16),
    ...row('24 11 237 21 14 33', 120, 330, 14), ...row('18000', 700, 250, 14), ...row('25708 G lg', 900, 700, 12),
    ...row('Rue de Provence', 530, 645, 14), ...row('30 m', 1180, 925, 12),
  ];
  const panel = (opts: { subtitle: boolean; description: boolean }) => [
    ...row('Retour Achat immobilier à Marseille (13000)', 1280, 88, 16),
    ...row('Achat appartement 7 pièces 75 m²', 1280, 138, 24),
    ...(opts.subtitle ? row('13004 Marseille 4e (Quartier Test)', 1280, 168, 18) : []),
    ...row('215 000 € 2 867 €/m²', 1280, 185, 26),
    ...row('Réf. de l’annonce : 6b044a1470232', 1280, 660, 14),
    ...(opts.description ? row('T3 traversant 75 m² (carrez), immeuble années 30, Marseille 4e.', 1280, 747, 15) : []),
    // Pied de page d'agence à Paris : l'OCR coupe la ligne (« 75012 PARIS » légèrement plus bas que « boulevard »).
    ...row('AGENCE TEST', 1340, 897, 16), ...row('71 boulevard Exemple', 1340, 912, 15), ...row('-', 1560, 921, 15), ...row('75012', 1585, 922, 15), ...row('PARIS', 1650, 921, 15),
  ];
  const page = (o: { subtitle: boolean; description: boolean }): OcrResult => ({ width: 1900, height: 948, words: [...map, ...panel(o)] });

  test.describe('page entière : carte, fiche, agence à Paris', () => {
    test('sous-titre « 13004 Marseille 4e (…) » → 13004 lu ; ni « 18000 » de la carte, ni « 75012 PARIS » de l’agence, ni « (13000) » du fil d’ariane', () => {
      const e = parseCapture(page({ subtitle: true, description: true }), TODAY).extracted;
      expect(e).toMatchObject({ codePostal: '13004', arrondissement: 4, typeBien: 'appartement', surface: 75, lieuCandidats: [] });
      expect(e.reliability.codePostal).toBe('ancre');
    });

    test('texte « Marseille 4e » seul (sans sous-titre) → 13004 ; le code « 18000 » de la carte n’est pas un lieu', () => {
      const e = parseCapture(page({ subtitle: false, description: true }), TODAY).extracted;
      expect(e).toMatchObject({ codePostal: '13004', arrondissement: 4 });
      expect(e.lieuCandidats).toEqual([]);
    });

    test('aucune mention de lieu hors carte et agence → « non lu » (jamais 18000, 13000 ni 75012)', () => {
      const e = parseCapture(page({ subtitle: false, description: false }), TODAY).extracted;
      expect(e.codePostal).toBeNull();
      expect(e.reliability.codePostal).toBe('absent');
      expect(e.lieuCandidats.map((c) => c.codePostal)).not.toContain('18000');
      expect(e.lieuCandidats.map((c) => c.codePostal)).not.toContain('75012');
    });

    test('bruit de carte collé à des lettres (« Ter F 18000 Rte ») : au pire un candidat à vérifier auprès de la table, jamais un lieu lu', () => {
      const noisy: OcrResult = { ...page({ subtitle: false, description: false }), words: [...page({ subtitle: false, description: false }).words, ...row('Ter F 18000 Rte', 700, 250, 14)] };
      const e = parseCapture(noisy, TODAY).extracted;
      expect(e.codePostal).toBeNull();
      expect(e.reliability.codePostal).toBe('absent');
    });
  });
}

// ---------- DPE après juillet 2021 : deux jauges côte à côte (gros chiffres coupés, astérisque, indices) ----------
// Fixtures `dpe2021-*.json` : images SYNTHÉTIQUES dessinées pour ces tests (valeurs inventées, aucune annonce réelle),
// passées dans le vrai OCR ; seuls les mots et leurs boîtes sont gardés.
test.describe('DPE 2021 à deux jauges : le chiffre perdu, l’indice, l’astérisque', () => {
  const cas: [string, number, number, string, string][] = [
    ['dpe2021-d-212-46', 212, 46, 'D', 'D'],
    ['dpe2021-b-95-8', 95, 8, 'B', 'B'],
    ['dpe2021-e-305-62', 305, 62, 'E', 'E'],
    ['dpe2021-c-146-24', 146, 24, 'C', 'C'],
  ];
  for (const [n, conso, ges, lc, lg] of cas) {
    test(`${n} : conso ${conso} (${lc}) et GES ${ges}* (${lg}) lus entiers`, () => {
      const out = parseCapture(load(n), TODAY);
      expect(out.extracted.consoKwh).toBe(conso);
      expect(out.extracted.gesKg).toBe(ges);
      expect(out.extracted.reliability.consoKwh).not.toBe('absent');
      expect(classOf('conso', conso)).toBe(lc);
      expect(classOf('ges', ges)).toBe(lg);
    });
  }

  test('« 212 » coupé en « 2 » + « 12 » (même hauteur, écart minime) est recollé ; « 21 » + « 2 » aussi', () => {
    for (const [a, b, v] of [['2', '12', 212], ['21', '2', 212], ['2', '1', 21]] as const) {
      const w1 = { text: a, x0: 100, y0: 300, x1: 100 + 28 * a.length, y1: 360, conf: 96 };
      const w2 = { text: b, x0: w1.x1 + 8, y0: 300, x1: w1.x1 + 8 + 28 * b.length, y1: 360, conf: 96 };
      const out = parseCapture(ocr(wd('Diagnostic', 40, 20, 24), wd('kWh/m²/an', 100, 365, 24), w1, w2, wd('Le', 40, 500, 22), wd('texte', 120, 500, 22), wd('courant', 220, 500, 22)), TODAY);
      expect(out.extracted.consoKwh).toBe(v);
    }
  });

  test('des petits nombres voisins ne sont pas recollés (« 1 180 € », « 12 30 »)', () => {
    const out = parseCapture(ocr(wd('entre', 40, 500, 22), wd('12', 140, 500, 22), wd('30', 190, 500, 22), wd('kWh/m²/an', 250, 500, 22)), TODAY);
    expect(out.extracted.consoKwh).toBe(30);
  });

  test('l’indice « 2 » de « CO₂ » ou de « m² » lu à part n’est jamais le GES', () => {
    const out = parseCapture(ocr(wd('kg', 700, 365, 22), wd('CO', 740, 365, 22), { text: '2', x0: 770, y0: 372, x1: 780, y1: 388, conf: 90 }, wd('/m²/an', 785, 365, 22)), TODAY);
    expect(out.extracted.gesKg).toBeNull();
  });

  test('lettre de classe contraire à la valeur : « à vérifier » avec un message explicite', () => {
    // Conso lue 21 : la flèche porte la lettre D (181 à 250) → incohérent, jamais « lu ».
    const w = (t: string, x: number, y: number, h: number) => wd(t, x, y, h);
    const out = parseCapture(ocr(w('DIAGNOSTIC', 40, 20, 24), w('DE', 200, 20, 24), w('PERFORMANCE', 260, 20, 24), w('ÉNERGÉTIQUE', 460, 20, 24), w('Emission', 700, 120, 24), w('D', 60, 300, 40), w('21', 300, 290, 60), w('kWh/m²/an', 300, 355, 24)), TODAY);
    expect(out.extracted.consoKwh).toBe(21);
    expect(out.extracted.reliability.consoKwh).not.toBe('ancre');
    expect(JSON.stringify(out.decisions)).toMatch(/classe D lue près de la flèche mais 21 relève de la classe A/);
  });
});

// ---------- Petite fenêtre DPE recadrée : cadre « 212 | 46* », chiffres de 12 à 14 px ----------
// Segmentation observée sur une vraie capture (627 × 238, agrandie ×2 par l'OCR) : « 212 » sort en « 21 » + « 2] » (le trait
// du cadre collé au dernier chiffre, boîte deux fois trop haute) et le « 2] » devenait le GES (unité « kgCO2 » dessous).
// Positions inventées, même structure.
test.describe('Cadre « consommation | GES » : trait collé, nombres séparés par une barre, lettre de classe', () => {
  const W = (text: string, x0: number, y0: number, x1: number, y1: number, conf = 90) => ({ text, x0, y0, x1, y1, conf });
  const entete = [
    W('Performance', 26, 75, 250, 101, 96), W('énergétique', 262, 75, 450, 101, 96), W('Performance', 770, 75, 980, 101, 96), W('climatique', 990, 75, 1130, 101, 96),
    W('Consommation', 34, 122, 150, 138, 96), W('Emissi', 170, 142, 215, 156, 84), W('(énergie', 34, 146, 110, 160, 80), W('primaire)', 116, 146, 160, 160, 93),
  ];
  const unites = [W('kWh/m2.an', 42, 240, 126, 254, 10), W('kgCOz/m*an', 150, 240, 248, 256, 8), W('kgCO,/m2.an', 1098, 240, 1200, 258, 0)];
  const pied = [
    W('Diagnostic', 26, 310, 124, 326, 96), W('réalisé', 132, 310, 190, 326, 96), W('après', 200, 310, 250, 326, 96), W('le', 258, 310, 276, 326, 96), W('juillet', 292, 310, 360, 326, 96), W('2021', 370, 310, 412, 326, 96),
    W('Montant', 26, 380, 100, 396, 96), W('estimé', 108, 380, 160, 396, 96), W('des', 168, 380, 200, 396, 96), W('dépenses', 208, 380, 290, 396, 96),
  ];
  // « 21 » (hauteur 40) + « 2] » (hauteur 76, trait collé) ; « 46* » ; barre ; lettre « D) » ; jauge de droite « 46 ».
  const reel = [W('21', 44, 190, 90, 230, 96), W('2]', 100, 182, 140, 258, 69), W('46*', 162, 190, 215, 230, 92), W('|', 252, 186, 276, 258, 55), W('D)', 281, 190, 326, 250, 55), W('46', 1104, 194, 1156, 234, 95)];

  test('« 21 » + « 2] » : 212 recollé, jamais « 21 » ni un GES de 2', () => {
    const e = parseCapture({ width: 1254, height: 476, words: [...entete, ...reel, ...unites, ...pied] }, TODAY).extracted;
    expect(e.consoKwh).toBe(212);
    expect(e.gesKg).toBe(46);
    expect(e.reliability.consoKwh).not.toBe('absent');
  });

  test('deux nombres séparés par une barre (« 95 | 8* ») ne sont jamais recollés en « 958 »', () => {
    const e = parseCapture({ width: 1254, height: 476, words: [...entete, W('95', 27, 197, 130, 232, 70), W('|', 131, 197, 132, 232, 90), W('8*', 133, 197, 191, 232, 70), ...unites] }, TODAY).extracted;
    expect([e.consoKwh, e.gesKg]).toEqual([95, 8]);
  });

  test('lettre de classe contraire à la consommation relue : « à vérifier », message explicite', () => {
    const mots = [...entete, W('405', 27, 197, 130, 227, 70), W('|', 131, 197, 132, 227, 90), W('62*', 133, 196, 216, 231, 70), W('E', 268, 181, 358, 280, 89), ...unites];
    const out = parseCapture({ width: 1254, height: 476, words: mots }, TODAY);
    expect(out.extracted.consoKwh).toBe(405);
    expect(out.extracted.reliability.consoKwh).not.toBe('ancre');
    expect(out.decisions.find((d) => d.field === 'consoKwh')!.why).toMatch(/classe E lue près de la flèche mais 405 relève de la classe F : à vérifier/);
  });

  test('lettre de classe cohérente : notée, valeur inchangée', () => {
    const mots = [...entete, W('305', 27, 197, 130, 227, 92), W('|', 131, 197, 132, 227, 90), W('62*', 133, 196, 216, 231, 70), W('E', 268, 181, 358, 280, 89), ...unites];
    const out = parseCapture({ width: 1254, height: 476, words: mots }, TODAY);
    expect([out.extracted.consoKwh, out.extracted.gesKg]).toEqual([305, 62]);
    expect(out.decisions.find((d) => d.field === 'consoKwh')!.why).toMatch(/classe E cohérente/);
  });

  test('valeur « à vérifier » (aucune unité lue) mais cohérente avec la lettre de classe : « lue » ; lettre contraire : reste « à vérifier »', () => {
    const sansUnite = (lettre: string) => [...entete, W('305', 27, 197, 130, 227, 92), W('|', 131, 197, 132, 227, 90), W('62*', 133, 196, 216, 231, 70), W(lettre, 268, 181, 358, 280, 89), ...unites];
    const bonne = parseCapture({ width: 1254, height: 476, words: sansUnite('E') }, TODAY);
    expect(bonne.extracted.consoKwh).toBe(305);
    expect(bonne.extracted.reliability.consoKwh).toBe('ancre');
    expect(bonne.decisions.find((d) => d.field === 'consoKwh')!.why).toMatch(/relevé à « lu » : cohérent avec la lettre de classe/);
    const mauvaise = parseCapture({ width: 1254, height: 476, words: sansUnite('B') }, TODAY);
    expect(mauvaise.extracted.reliability.consoKwh).toBe('repli');
    // Sans lettre lue : rien à confronter, la valeur reste « à vérifier ».
    const sansLettre = parseCapture({ width: 1254, height: 476, words: [...sansUnite('E').slice(0, -1 - unites.length), ...unites] }, TODAY);
    expect(sansLettre.extracted.reliability.consoKwh).toBe('repli');
  });

  test('« 212 » recollé avec la lettre « D) » : lu (plus « à vérifier ») ; lecture douteuse (relecture discordante) : jamais relevée', () => {
    const e = parseCapture({ width: 1254, height: 476, words: [...entete, ...reel, ...pied] }, TODAY).extracted;
    expect([e.consoKwh, e.reliability.consoKwh]).toEqual([212, 'ancre']);
    const douteux = reel.map((w) => (w.text === '21' ? { ...w, doubt: true } : w));
    const d = parseCapture({ width: 1254, height: 476, words: [...entete, ...douteux, ...pied] }, TODAY);
    expect(d.extracted.reliability.consoKwh).toBe('repli');
  });

  test('fixture synthétique « 305 | 62* » : le cadre est repéré ; relu, il remplace le bruit de la page entière (« 05 », « 5| »)', () => {
    const page = load('dpe2021-cadre-305-62-page');
    expect(findNumberFrameBox(page)).not.toBeNull();
    const relu = withFrameWords(page, [W('305', 27, 197, 130, 227, 92), W('|', 131, 197, 132, 227, 90), W('62*', 133, 196, 216, 231, 70), W('E', 268, 181, 358, 280, 89)]);
    expect(relu.words.some((w) => /^(05|5\|)$/.test(w.text))).toBe(false);
    const e = parseCapture(relu, TODAY).extracted;
    expect([e.consoKwh, e.gesKg]).toEqual([305, 62]);
  });

  test('fusion : à fiabilité égale, la lecture qui respecte la lettre de classe l’emporte', () => {
    const mauvaise = parseCapture({ width: 1254, height: 476, words: [...entete, W('405', 27, 197, 130, 227, 70), W('|', 131, 197, 132, 227, 90), W('62*', 133, 196, 216, 231, 70), W('E', 268, 181, 358, 280, 89), ...unites] }, TODAY);
    const bonne = parseCapture({ width: 1254, height: 476, words: [...entete, W('305', 27, 197, 130, 227, 70), W('|', 131, 197, 132, 227, 90), W('62*', 133, 196, 216, 231, 70), W('E', 268, 181, 358, 280, 89), ...unites] }, TODAY);
    expect(mergeParse(mauvaise, bonne).extracted.consoKwh).toBe(305);
    expect(mergeParse(bonne, mauvaise).extracted.consoKwh).toBe(305);
  });
});
