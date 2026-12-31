import { test, expect } from '@playwright/test';
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { limiteRecherchesMensuelle, RECHERCHES_PAR_MOIS, BDNB_ALERTE_MENSUELLE, BDNB_PLAFOND_MENSUEL } from '../lib/limites';
import { formatRenouvellement, premierDuMoisSuivant } from '../lib/quota-format';

// Contrat du schéma (lecture de la migration), de l'usage de la clé service et des limites. Le comportement réel des fonctions SQL
// est vérifié dans tests/quotas-sql.spec.ts (vrai PostgreSQL, si disponible).

const MIGRATION = readFileSync(join(process.cwd(), 'supabase/migrations/20261219_quotas.sql'), 'utf8');
const sansCommentaires = MIGRATION.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');

test.describe('migration des compteurs', () => {
  test('table fermée au public : RLS activée, aucune policy, droits retirés, service_role seul', () => {
    expect(sansCommentaires).toMatch(/alter table public\.dpe_compteur enable row level security/);
    expect(sansCommentaires).not.toMatch(/create policy/i);
    expect(sansCommentaires).toMatch(/revoke all on table public\.dpe_compteur from public, anon, authenticated/);
    expect(sansCommentaires).toMatch(/grant select, insert, update, delete on table public\.dpe_compteur to service_role/);
    expect(sansCommentaires).not.toMatch(/\bto\s+(anon|authenticated|public)\b/i);
  });
  test('fonctions : SECURITY DEFINER, search_path fixé, exécution réservée à service_role', () => {
    for (const f of ['reserver_compteur', 'liberer_compteur', 'lire_compteur']) {
      const def = sansCommentaires.slice(sansCommentaires.indexOf(`function public.${f}`));
      expect(def.slice(0, 700), f).toMatch(/security definer/);
      expect(def.slice(0, 700), f).toMatch(/set search_path = public, pg_temp/);
      expect(sansCommentaires).toMatch(new RegExp(`revoke all on function public\\.${f}\\([^)]*\\)\\s+from public, anon, authenticated`));
      expect(sansCommentaires).toMatch(new RegExp(`grant execute on function public\\.${f}\\([^)]*\\)\\s+to service_role`));
    }
    expect(sansCommentaires).not.toMatch(/grant execute[^;]*\bto\s+(anon|authenticated|public)\b/i);
  });
  test('réservation en une seule instruction atomique, période calculée par la base (Europe/Paris)', () => {
    expect(sansCommentaires).toMatch(/on conflict on constraint dpe_compteur_pkey do update[\s\S]*where c\.valeur \+ p_delta <= p_limite/);
    expect(sansCommentaires).toMatch(/at time zone 'Europe\/Paris'/);
    expect(sansCommentaires).toContain('compteur_purger');
  });
  test('purement additive : ne modifie, ne supprime et ne touche aucune table existante', () => {
    expect(sansCommentaires).not.toMatch(/\bdrop\s+(table|function|policy|column)/i);
    expect(sansCommentaires).not.toMatch(/alter table (?!public\.dpe_compteur)/i);
    expect(sansCommentaires).not.toMatch(/dpe_search_query|dpe_candidate|dpe_contact_envoi/);
  });
});

test('migration des visiteurs : purge à 2 jours des portées « visiteur_* », programmée toutes les heures, rien d’autre', () => {
  const sql = readFileSync(join(process.cwd(), 'supabase/migrations/20261231_visiteurs_purge.sql'), 'utf8')
    .split('\n')
    .filter((l) => !l.trim().startsWith('--'))
    .join('\n');
  for (const portee of ['visiteur_essai', 'visiteur_resultat', 'visiteur_global', 'visiteur_alerte', 'recherche_minute', 'affinage_heure', 'voir_heure', 'bdnb_alerte']) {
    expect(sql).toContain(`'${portee}'`);
  }
  expect(sql).toMatch(/interval '2 days'/);
  expect(sql).toContain("cron.schedule('dpe-compteur-purge', '17 * * * *', 'select public.compteur_purger()')");
  expect(sql).not.toMatch(/\b(create table|alter table|drop |grant |create policy)/i);
});

test('la clé « service role » n’est lue que dans lib/quota.ts et lib/contact-quota.ts', () => {
  const lecteurs: string[] = [];
  const parcourir = (dir: string) => {
    for (const n of readdirSync(dir)) {
      if (['node_modules', '.next', 'tests', 'docs', '.git'].includes(n) || n.startsWith('.next-')) continue;
      const p = join(dir, n);
      if (statSync(p).isDirectory()) parcourir(p);
      else if (/\.(ts|tsx|mjs|js|cjs)$/.test(n) && /process\.env\.SUPABASE_SERVICE_ROLE_KEY|env\[['"]SUPABASE_SERVICE_ROLE_KEY/.test(readFileSync(p, 'utf8'))) lecteurs.push(p.slice(process.cwd().length + 1));
    }
  };
  for (const d of ['app', 'lib', 'components', 'types', 'scripts']) parcourir(join(process.cwd(), d));
  parcourir(process.cwd()); // racine : middleware.ts, next.config.mjs…
  const attendus = ['lib/contact-quota.ts', 'lib/quota.ts', 'playwright.config.ts'].filter((f) => f !== 'playwright.config.ts');
  expect([...new Set(lecteurs)].filter((f) => !f.startsWith('playwright.config')).sort()).toEqual(attendus.sort());
});

test.describe('limites', () => {
  test('constantes serveur, jamais exposées par une variable NEXT_PUBLIC_', () => {
    const src = readFileSync(join(process.cwd(), 'lib/limites.ts'), 'utf8');
    expect(src).not.toMatch(/NEXT_PUBLIC_/);
    expect([RECHERCHES_PAR_MOIS, BDNB_ALERTE_MENSUELLE, BDNB_PLAFOND_MENSUEL]).toEqual([5, 6500, 8000]);
  });
  test('limite mensuelle : figée à 5 en production, surchargeable ailleurs par LIMITE_RECHERCHES_MENSUELLE', () => {
    expect(limiteRecherchesMensuelle({ VERCEL_ENV: 'production', LIMITE_RECHERCHES_MENSUELLE: '1000' })).toBe(5);
    expect(limiteRecherchesMensuelle({ VERCEL_ENV: 'preview', LIMITE_RECHERCHES_MENSUELLE: '2' })).toBe(2);
    expect(limiteRecherchesMensuelle({ LIMITE_RECHERCHES_MENSUELLE: '1000' })).toBe(1000);
    expect(limiteRecherchesMensuelle({})).toBe(5);
    for (const v of ['0', '-3', 'abc', '2.5', '']) expect(limiteRecherchesMensuelle({ VERCEL_ENV: 'preview', LIMITE_RECHERCHES_MENSUELLE: v })).toBe(5);
  });
});

test('dates de renouvellement : « 1er janvier », fuseau de Paris, repli d’affichage', () => {
  expect(formatRenouvellement('2026-12-31T23:00:00.000Z')).toBe('1er janvier'); // 00:00 à Paris
  expect(formatRenouvellement('2026-12-31T22:59:59.000Z')).toBe('31 décembre');
  expect(formatRenouvellement('2026-06-30T22:00:00.000Z')).toBe('1er juillet'); // heure d'été
  expect(formatRenouvellement(null)).toBe('');
  expect(premierDuMoisSuivant(new Date('2026-12-19T12:00:00Z'))).toBe('2026-12-31T23:00:00.000Z');
  expect(premierDuMoisSuivant(new Date('2026-06-19T12:00:00Z'))).toBe('2026-06-30T22:00:00.000Z');
});

// --- Vrai PostgreSQL (optionnel) : QUOTAS_PG_URL=postgresql://… (base JETABLE ; voir docs/quotas.md). Ignoré sinon.
const PG = process.env.QUOTAS_PG_URL;
test.describe('fonctions SQL sur un vrai PostgreSQL', () => {
  test.skip(!PG, 'QUOTAS_PG_URL absente : tests SQL ignorés (voir docs/quotas.md)');
  const sql = (q: string) => execFileSync('psql', [PG!, '-X', '-At', '-v', 'ON_ERROR_STOP=1', '-c', q], { encoding: 'utf8' }).trim();
  const tente = (q: string) => {
    try {
      sql(q);
      return 'ok';
    } catch (e) {
      return String((e as { stderr?: string }).stderr ?? e);
    }
  };
  const uid = () => `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

  test('40 réservations simultanées avec une limite de 5 : exactement 5 acceptées', async () => {
    const cle = uid();
    const lancer = () =>
      new Promise<string>((resolve) => {
        const p = spawn('psql', [PG!, '-X', '-At', '-c', `set role service_role; select ok from reserver_compteur('recherche_mois','${cle}','mois',5,1)`]);
        let out = '';
        p.stdout.on('data', (d) => (out += d));
        p.on('close', () => resolve(out.includes('t') ? 't' : 'f'));
      });
    const res = await Promise.all(Array.from({ length: 40 }, lancer));
    expect(res.filter((r) => r === 't')).toHaveLength(5);
    expect(sql(`select valeur from dpe_compteur where cle = '${cle}'`)).toBe('5');
  });

  test('remboursement : décrémente sans passer sous 0, dans la période d’origine', () => {
    const cle = uid();
    sql(`set role service_role; select ok from reserver_compteur('recherche_mois','${cle}','mois',5,2)`);
    const periode = sql(`select periode from lire_compteur('recherche_mois','${cle}','mois')`).split('\n').pop()!;
    expect(sql(`set role service_role; select liberer_compteur('recherche_mois','${cle}','${periode}',1)`).split('\n').pop()).toBe('1');
    expect(sql(`set role service_role; select liberer_compteur('recherche_mois','${cle}','${periode}',9)`).split('\n').pop()).toBe('0');
  });

  test('périodes calculées à Paris : bascule du mois à minuit heure de Paris, été comme hiver', () => {
    const r = sql(
      `select compteur_periode('mois','2026-12-31 22:59:59+00') || ' ' || compteur_periode('mois','2026-12-31 23:00:00+00') || ' ' || compteur_periode('mois','2026-06-30 21:59:59+00') || ' ' || compteur_periode('mois','2026-06-30 22:00:00+00')`
    );
    expect(r).toBe('2026-12 2027-01 2026-06 2026-07');
    expect(sql(`select compteur_fin_periode('mois','2026-12-15 12:00+00')`)).toContain('2026-12-31 23:00:00+00');
  });

  test('un utilisateur (anon ou authenticated) ne peut ni lire, ni modifier la table, ni appeler les fonctions', () => {
    for (const role of ['anon', 'authenticated']) {
      for (const q of [
        'select * from dpe_compteur',
        "insert into dpe_compteur values ('a','b','c',0)",
        'update dpe_compteur set valeur = 0',
        'delete from dpe_compteur',
        "select * from reserver_compteur('a','b','mois',5,1)",
        "select liberer_compteur('a','b','c',1)",
        "select * from lire_compteur('a','b','mois')",
        'select compteur_purger()',
      ]) {
        expect(tente(`set role ${role}; ${q}`), `${role} : ${q}`).toContain('permission denied');
      }
    }
  });

  test('purge : une empreinte de visiteur de plus de 2 jours est effacée, une plus récente et un quota mensuel restent', () => {
    const cle = uid();
    sql(`insert into dpe_compteur values
      ('visiteur_resultat','${cle}-vieux','j',1, now() - interval '49 hours'),
      ('visiteur_essai','${cle}-recent','j',1, now() - interval '47 hours'),
      ('recherche_mois','${cle}-mois','m',1, now() - interval '49 hours')`);
    sql('set role service_role; select compteur_purger()');
    expect(sql(`select cle from dpe_compteur where cle like '${cle}%' order by cle`).split('\n')).toEqual([`${cle}-mois`, `${cle}-recent`]);
  });

  test('RLS activée, aucune policy', () => {
    expect(sql("select relrowsecurity from pg_class where relname = 'dpe_compteur'")).toBe('t');
    expect(sql("select count(*) from pg_policies where tablename = 'dpe_compteur'")).toBe('0');
  });
});
