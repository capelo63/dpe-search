import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { parseCapture } from '../lib/capture/parser';
import { workScale } from '../lib/capture/preprocess';
import { ExtractedDpeSchema } from '../lib/capture/types';
import type { OcrResult } from '../lib/capture/types';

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
      ['anneeConstruction', 'arrondissement', 'consoKwh', 'dateDpe', 'energieFinaleKwh', 'etage', 'gesKg', 'reliability', 'surface'].sort()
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
    for (const n of ['real-seloger', 'real-figaro', 'real-figaro-ges25', 'aberrantes', 'colle-virgule', 'floue', 'sans-rapport', 'classes-seules', 'figaro-fenetre']) {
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
// Capture réelle Bien’ici de classe C (161 kWh/m²/an, 24* kg CO₂/m²/an, « 131 kWh/m².an (énergie finale) »), recadrage de
// 440 px de large : chiffres des badges de ~14 px. ATTENTION : les fixtures de cette famille viennent d’une RECONSTRUCTION du
// recadrage (refaite depuis un aperçu), pas du fichier d’origine ; elles sont lues par le vrai OCR du site (Tesseract).
test.describe('Petites captures : agrandissement adaptatif et garde-fous de cohérence', () => {
  type Scales = { scales: Record<'x1' | 'x1.5' | 'x2' | 'x3', { pass1: OcrResult; pass2: OcrResult }> };
  const scales = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'tests/fixtures/ocr/echelles-bienici-crop2.json'), 'utf8')) as Scales;
  /** Comme le lecteur : passe 1, puis passe 2 si besoin, meilleur des deux champ par champ. `unread` = jetons que la relecture ciblée n’a rien pu lire. */
  const readBoth = (k: keyof Scales['scales'], unread: string[] = []) => {
    const patch = (o: OcrResult) => {
      const n = normalizeWords(o);
      const p: Record<number, { unread: boolean }> = {};
      n.words.forEach((w, i) => { if (unread.includes(w.text)) p[i] = { unread: true }; });
      return applyRereads(n, p);
    };
    const s = scales.scales[k];
    return mergeParse(parseCapture(patch(s.pass1), TODAY), parseCapture(patch(s.pass2), TODAY)).extracted;
  };

  test('workScale : ×2 jusqu’à 626 px de large (comportement historique), jusqu’à ×4 pour les images étroites, toujours plafonné', () => {
    expect(workScale(1126, 418)).toBe(2);
    expect(workScale(626, 242)).toBe(2);
    expect(workScale(440, 186)).toBeGreaterThan(2.7);
    expect(workScale(440, 186)).toBeLessThan(3);
    expect(workScale(300, 200)).toBe(4);
    // Plafonds : côté ≤ 4000 px et ≤ 14 Mpx après agrandissement.
    expect(300 * workScale(300, 6000)).toBeLessThanOrEqual(4000);
    expect(6000 * workScale(300, 6000)).toBeLessThanOrEqual(4000 + 1);
    const big = workScale(6000, 6000);
    expect(6000 * big * 6000 * big).toBeLessThanOrEqual(14_000_000 + 1);
  });

  test('recadrage lu à ×1, ×1,5, ×2, ×3 : 161 / 24 ou « non lu », jamais 24 (ni 61) pris pour la consommation', () => {
    for (const k of ['x1', 'x1.5', 'x2', 'x3'] as const) {
      const e = readBoth(k, ['61|', '61']);
      expect([161, null], k).toContain(e.consoKwh);
      expect([24, null], k).toContain(e.gesKg);
    }
    expect(readBoth('x2')).toMatchObject({ consoKwh: 161, gesKg: 24 });
    expect(readBoth('x2').reliability).toMatchObject({ consoKwh: 'repli', gesKg: 'repli' });
  });

  test('×3 : « 61| » (le 1 de « 161 » avalé par le trait de la case) dont la relecture ne lit rien → consommation non lue, GES 24 conservé', () => {
    // Sans le signal de relecture, le parseur croirait « 61 » (deux gros nombres côte à côte) : c’est le signal qui le refuse.
    expect(readBoth('x3')).toMatchObject({ consoKwh: 61, gesKg: 24 });
    const e = readBoth('x3', ['61']);
    expect(e.consoKwh).toBeNull();
    expect(e.reliability.consoKwh).toBe('absent');
    expect(e.gesKg).toBe(24);
  });

  test('« 24 » n’est jamais pris pour la consommation quand un nombre plus grand de même taille le précède sur la rangée', () => {
    const o = scales.scales.x2.pass1;
    // Un jeton intercalaire empêche la règle « deux gros nombres côte à côte » : seul le garde-fou « voisin plus grand à gauche » reste.
    const words = o.words.map((w) => (w.text === '|' ? { ...w, text: 'x' } : w));
    const e = parseCapture({ ...o, words }, TODAY).extracted;
    expect(e.consoKwh).not.toBe(24);
    expect(e.consoKwh).toBe(161);
    expect(e.reliability.consoKwh).toBe('repli');
  });

  test('nombre sans unité lue, classe voisine incompatible : refusé ; classe compatible : proposé « à vérifier »', () => {
    const o = scales.scales.x2.pass1;
    // On ne garde que « 24* » (plus de 161 ni de barre) et on pose une lettre de classe à la hauteur du nombre.
    const base = o.words.filter((w) => !['161', '|'].includes(w.text));
    const letter = (t: string) => ({ text: t, x0: 20, y0: 318, x1: 60, y1: 378, conf: 90 });
    const withC = parseCapture({ ...o, words: [...base, letter('C')] }, TODAY);
    expect(withC.extracted.consoKwh).toBeNull(); // 24 = classe A, la lettre lue est C
    expect(withC.extracted.reliability.consoKwh).toBe('absent');
    expect(withC.decisions.find((d) => d.field === 'consoKwh')!.why).toMatch(/refusé/);
    const withA = parseCapture({ ...o, words: [...base, letter('A')] }, TODAY);
    expect(withA.extracted.consoKwh).toBe(24);
    expect(withA.extracted.reliability.consoKwh).toBe('repli');
  });

  test('« 131 » de la ligne « (énergie finale) » (énergie finale par m²) n’est jamais la consommation ni le GES', () => {
    const o = scales.scales.x2.pass1;
    const words = o.words.filter((w) => !['161', '|', '24*'].includes(w.text));
    const e = parseCapture({ ...o, words }, TODAY).extracted;
    expect(e.consoKwh).not.toBe(131);
    expect(e.gesKg).not.toBe(131);
    // Et la règle ne gêne pas « (énergie primaire) » : la consommation de SeLoger reste lue.
    expect(run('real-seloger')).toMatchObject({ consoKwh: 172, gesKg: 26 });
  });

  test('fixture « real-bienici-crop2 » (reconstruction lue à ×2) : 161 / 24, énergie finale non lue', () => {
    expect(run('real-bienici-crop2')).toMatchObject({ consoKwh: 161, gesKg: 24, energieFinaleKwh: null });
  });
});
