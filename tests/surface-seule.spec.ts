import { test, expect, type Page } from '@playwright/test';
import { scoreCandidate, type ScorableCandidate, type ScoringQuery } from '../lib/scoring';
import { groupCandidates } from '../lib/group';
import { confirmedOnSurfaceOnly, othersWithSameConsoGesAndNearSurface, confirmationAdvice } from '../lib/surface-seule';

// Transparence « surface seule » : un « Très probable » dont la seule preuve est la surface (±2 %) le dit, et dit combien
// d'autres adresses ont les mêmes conso/GES avec une surface à moins de 8 %. Ni niveau, ni classement ne changent.
// Fixtures synthétiques (valeurs inventées).

const query = (o: Partial<ScoringQuery> = {}): ScoringQuery =>
  ({ consoEpMin: 148, consoEpMax: 148, emissionGesMin: 32, emissionGesMax: 32, surfaceMin: 74, surfaceMax: 74, ...o }) as ScoringQuery;
const cand = (i: number, surface: number | null, o: Record<string, unknown> = {}) =>
  ({ id: `c${i}`, adresse: `${i} RUE DES ESSAIS`, identifiantBan: `b${i}`, latitude: 45.78 + i / 100, longitude: 3.08, codePostal: '63000',
    consoEp: 148, emissionGes: 32, surfaceHabitable: surface, ...o }) as unknown as ScorableCandidate & { id: string };

function groupsOf(q: ScoringQuery, surfaces: (number | null)[], over: Record<number, Record<string, unknown>> = {}) {
  const scored = surfaces.map((s, i) => {
    const c = cand(i + 1, s, over[i + 1]);
    return { ...c, ...scoreCandidate(q, c) };
  });
  return groupCandidates(scored as never);
}

test.describe('calcul (pur)', () => {
  test('Clermont : un seul à ±2 %, trois autres à moins de 8 % → N = 3, niveau inchangé', () => {
    const g = groupsOf(query(), [75, 77, 79, 70, 89]);
    const top = g.find((x) => x.primary.surfaceHabitable === 75)!;
    expect(top.primary.level).toBe('tres_probable');
    expect(confirmedOnSurfaceOnly(top.primary)).toBe(true);
    expect(othersWithSameConsoGesAndNearSurface(top, g)).toBe(3);
    // Les « proches » restent « Possible » ; la surface à 20 % reste « Peu probable ».
    expect(g.filter((x) => x.primary.level === 'possible')).toHaveLength(3);
    expect(g.find((x) => x.primary.surfaceHabitable === 89)!.primary.level).toBe('peu_probable');
    expect(confirmationAdvice(g)).toBe('defaut');
  });
  test('Lyon : un seul autre candidat à moins de 8 % → N = 1', () => {
    const g = groupsOf(query(), [75, 77]);
    expect(othersWithSameConsoGesAndNearSurface(g.find((x) => x.primary.surfaceHabitable === 75)!, g)).toBe(1);
  });
  test('Ambert : aucun autre à moins de 8 % → N = 0 (mais toujours « surface seule »)', () => {
    const g = groupsOf(query(), [75, 89]);
    const top = g.find((x) => x.primary.surfaceHabitable === 75)!;
    expect(confirmedOnSurfaceOnly(top.primary)).toBe(true);
    expect(othersWithSameConsoGesAndNearSurface(top, g)).toBe(0);
  });
  test('année ou date confirmée : pas « surface seule », pas de conseil', () => {
    const q = query({ anneeConstruction: 1900 } as Partial<ScoringQuery>);
    const g = groupsOf(q, [75, 77], { 1: { bdnbAnneeConstruction: 1900 } });
    const top = g.find((x) => x.primary.surfaceHabitable === 75)!;
    expect(top.primary.level).toBe('tres_probable');
    expect(confirmedOnSurfaceOnly(top.primary)).toBe(false);
    expect(confirmationAdvice(g)).toBeNull();
  });
  test('année saisie mais le DPE ne donne qu’une période : conseil « ne peut pas être vérifiée » ; sinon seulement la date', () => {
    const q = query({ anneeConstruction: 1986 } as Partial<ScoringQuery>);
    expect(confirmationAdvice(groupsOf(q, [75], { 1: { periodeConstruction: '1975-1988' } }))).toBe('periode');
    expect(confirmationAdvice(groupsOf(q, [75]))).toBe('date');
  });
  test('candidat contredit par un critère saisi (année différente de l’année exacte du DPE) : ne compte pas', () => {
    const q = query({ anneeConstruction: 1986 } as Partial<ScoringQuery>);
    const g = groupsOf(q, [75, 77, 78, 79], { 2: { anneeConstructionAdeme: 1950 }, 3: { anneeConstructionAdeme: 1986 } });
    const top = g.find((x) => x.primary.surfaceHabitable === 75)!;
    expect(g.find((x) => x.primary.surfaceHabitable === 77)!.primary.contradicted.map((c) => c.key)).toContain('annee');
    // 77 m² (année 1950, contredit) est écarté ; 78 m² (année 1986) a lui-même l'année confirmée mais reste un autre candidat : compté ; 79 m² (année inconnue) aussi.
    expect(othersWithSameConsoGesAndNearSurface(top, g)).toBe(2);
  });
  test('un DPE d’immeuble entier ou une adresse déjà comptée ne s’ajoute pas ; deux DPE d’une même adresse comptent pour 1', () => {
    const g = groupsOf(query(), [75, 77, 77, 76], { 2: { ademePortee: 'immeuble' }, 4: { identifiantBan: 'b3', latitude: 45.81 } });
    const top = g.find((x) => x.primary.surfaceHabitable === 75)!;
    expect(othersWithSameConsoGesAndNearSurface(top, g)).toBe(1);
  });
  test('conso ou GES non confirmés : ne compte pas', () => {
    const g = groupsOf(query(), [75, 77, 78], { 2: { consoEp: 200 }, 3: { emissionGes: 50 } });
    expect(othersWithSameConsoGesAndNearSurface(g.find((x) => x.primary.surfaceHabitable === 75)!, g)).toBe(0);
  });
});

// ---------- Écran (faux backend) ----------
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
async function signIn(page: Page) {
  const exp = Math.floor(Date.now() / 1000) + 86400;
  const jwt = [b64({ alg: 'HS256', typ: 'JWT' }), b64({ sub: 'u-surface', aud: 'authenticated', role: 'authenticated', exp }), 'sig'].join('.');
  const session = { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 86400, expires_at: exp, user: { id: 'u1', aud: 'authenticated', email: 'test@example.com' } };
  await page.context().addCookies([{ name: 'sb-127-auth-token', value: 'base64-' + b64(session), url: 'http://localhost:3921' }]);
}
test.beforeEach(async ({ page }) => {
  await signIn(page);
  await page.route('https://data.geopf.fr/**', () => new Promise(() => {}));
});

test('Clermont : « Confirmé sur la surface seule », 3 autres adresses, lien vers les « Possible », conseil, info-bulle', async ({ page }) => {
  await page.goto('/shortlist/q-surface-clermont');
  const cards = page.locator('[data-testid="result-card"]');
  await expect(cards).toHaveCount(5);
  // Classement inchangé : la carte confirmée reste première, « Très probable ».
  await expect(cards.first()).toContainText('1 Rue des Essais');
  await expect(cards.first().locator('[data-testid="confidence-badge"]')).toHaveText('Très probable');
  await expect(cards.first().locator('[data-testid="surface-only"]')).toContainText('Confirmé sur la surface seule');
  await expect(cards.first().locator('[data-testid="surface-only-others"]')).toContainText('3 autres adresses ont les mêmes consommation et GES avec une surface à moins de 8 %');
  // Une seule carte porte la mention.
  await expect(page.locator('[data-testid="surface-only"]')).toHaveCount(1);
  await expect(page.locator('[data-testid="confirm-advice"]')).toHaveText(
    "Pour confirmer, ajoute l'année de construction ou la date du DPE (souvent dans l'annonce ou dans le PDF du DPE)"
  );
  // Lien vers la liste des « Possible ».
  const link = cards.first().getByRole('link', { name: 'Voir les « Possible »' });
  await expect(link).toHaveAttribute('href', '#liste-possibles');
  await expect(page.locator('#liste-possibles [data-testid="confidence-badge"]')).toHaveText('Possible');
  // Info-bulle sur « surface proche ».
  const help = cards.nth(1).locator('[data-testid="surface-near-help"]');
  await expect(help).toContainText('surface proche');
  await expect(help).toHaveAttribute('title', /surface Carrez .* surface habitable, parfois plus grande de plusieurs pour cent/);
});

test('Lyon : une seule autre adresse → singulier', async ({ page }) => {
  await page.goto('/shortlist/q-surface-lyon');
  await expect(page.locator('[data-testid="surface-only-others"]')).toHaveText(/^1 autre adresse a les mêmes consommation et GES avec une surface à moins de 8 %/);
});

test('Ambert : aucune autre adresse → « surface seule » sans la ligne des autres adresses, ni lien', async ({ page }) => {
  await page.goto('/shortlist/q-surface-ambert');
  await expect(page.locator('[data-testid="surface-only"]')).toContainText('Confirmé sur la surface seule');
  await expect(page.locator('[data-testid="surface-only-others"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="confirm-advice"]')).toHaveCount(1);
});

test('année confirmée : aucune mention « surface seule », aucun conseil', async ({ page }) => {
  await page.goto('/shortlist/q-surface-annee');
  const cards = page.locator('[data-testid="result-card"]');
  await expect(cards).toHaveCount(2);
  await expect(cards.first().locator('[data-testid="confidence-badge"]')).toHaveText('Très probable');
  await expect(page.locator('[data-testid="surface-only"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="confirm-advice"]')).toHaveCount(0);
});

test('année saisie, DPE à période seulement : le conseil dit que l’année ne peut pas être vérifiée', async ({ page }) => {
  await page.goto('/shortlist/q-surface-periode');
  await expect(page.locator('[data-testid="surface-only"]')).toContainText('Confirmé sur la surface seule');
  await expect(page.locator('[data-testid="confirm-advice"]')).toHaveText(
    "L'année ne peut pas être vérifiée car ce DPE ne donne qu'une période ; la date du DPE (dans l'annonce ou le PDF) permet de confirmer."
  );
});
