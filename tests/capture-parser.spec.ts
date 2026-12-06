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
  test('SeLoger : chiffre à gauche de l’unité, totaux/énergie finale ignorés', () => {
    const e = run('seloger-fenetre');
    expect(e).toMatchObject({ consoKwh: 172, gesKg: 26, surface: 50.1, etage: 5, anneeConstruction: null, dateDpe: null, prix: 154000, arrondissement: 4 });
    expect(e.reliability.consoKwh).toBe('ancre');
    expect(e.reliability.gesKg).toBe('ancre');
  });

  test('Bien’ici : gros chiffres, unité en dessous, astérisque ignoré', () => {
    const e = run('bienici-page');
    expect(e).toMatchObject({ consoKwh: 148, gesKg: 32, surface: 54.98, etage: 0, anneeConstruction: 1950, dateDpe: '2026-05-19', prix: 179000, arrondissement: 4 });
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
    expect(e).toMatchObject({ consoKwh: null, gesKg: null, surface: null, etage: null, anneeConstruction: null, dateDpe: null, prix: null });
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
      ['anneeConstruction', 'arrondissement', 'consoKwh', 'dateDpe', 'etage', 'gesKg', 'prix', 'reliability', 'surface'].sort()
    );
  });
});
