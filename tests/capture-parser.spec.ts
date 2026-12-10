import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { parseCapture } from '../lib/capture/parser';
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
    expect(Object.keys(real).sort()).toEqual(['real-bienici', 'real-figaro', 'real-seloger']);
    expect([real['real-seloger'].slice(0, 2), real['real-bienici'].slice(0, 2), real['real-figaro'].slice(0, 2)]).toEqual([[172, 26], [148, 32], [177, 29]]);
    for (const n of Object.keys(real)) {
      const e = run(n);
      expect([e.consoKwh, e.gesKg], n).toEqual(real[n].slice(0, 2));
      expect([e.reliability.consoKwh, e.reliability.gesKg], n).toEqual(real[n].slice(2));
    }
  });
});

// ---------- Énergie finale : unité abîmée par l'OCR (« kWh/mŸ » + « an »), « finale » flou ----------
test.describe('Énergie finale annuelle : OCR abîmé', () => {
  test('capture réelle Bien’ici : « 7415 kWh/mŸ an (énergie frnale » → 7415 lu, à vérifier ; conso/GES inchangés', () => {
    const e = run('real-bienici');
    expect(e.energieFinaleKwh).toBe(7415);
    expect(e.reliability.energieFinaleKwh).toBe('repli'); // « frnale » est sur une boîte dégénérée : pas d'ancrage
    expect(e).toMatchObject({ consoKwh: 148, gesKg: 32 });
  });

  test('captures réelles SeLoger / Figaro (sans total annuel) : aucune énergie finale, rien ne change', () => {
    for (const n of ['real-seloger', 'real-figaro', 'real-figaro-ges25']) {
      const e = run(n);
      expect(e.energieFinaleKwh, n).toBeNull();
      expect(e.reliability.energieFinaleKwh, n).toBe('absent');
    }
  });

  test('unité commençant par « kWh » : acceptée seulement si le nombre vaut au moins 1000', () => {
    const lu = (...mots: ReturnType<typeof wd>[]) => parseCapture(ocr(...mots), TODAY).extracted;
    // 7 415 + « kWh/mŸ » abîmé : total annuel.
    expect(lu(wd('7', 100, 400, 30), wd('415', 120, 400, 30), wd('kWh/mŸ', 170, 400, 30)).energieFinaleKwh).toBe(7415);
    // 172 + « kWh/m².an » : conso par m², PAS une énergie finale.
    expect(lu(wd('172', 100, 400, 30), wd('kWh/m².an', 170, 400, 30)).energieFinaleKwh).toBeNull();
    // 210 + « kWh/mŸ » (conso) : idem.
    expect(lu(wd('210', 100, 400, 30), wd('kWh/mŸ', 160, 400, 30)).energieFinaleKwh).toBeNull();
    // L'unité exacte « kWh/an » reste acceptée sous 1000 (800 kWh/an).
    expect(lu(wd('800', 100, 400, 30), wd('kWh/an', 160, 400, 30)).energieFinaleKwh).toBe(800);
  });

  test('« finale » reconnu de façon floue (« frnale », « fina1e ») → fiabilité « ancre »', () => {
    for (const mot of ['finale', 'frnale', 'fnale', 'Finale']) {
      const e = parseCapture(ocr(wd('énergie', 100, 360, 24), wd(mot, 190, 360, 24), wd('7415', 100, 400, 30), wd('kWh/mŸ', 190, 400, 30)), TODAY).extracted;
      expect(e.energieFinaleKwh, mot).toBe(7415);
      expect(e.reliability.energieFinaleKwh, mot).toBe('ancre');
    }
    // Sans le mot : « repli » (à vérifier), pas « ancre ».
    const sans = parseCapture(ocr(wd('7415', 100, 400, 30), wd('kWh/mŸ', 190, 400, 30)), TODAY).extracted;
    expect(sans.reliability.energieFinaleKwh).toBe('repli');
  });
});
