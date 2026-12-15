// Génère lib/communes-data.json à partir de la base officielle des codes postaux de La Poste
// (data/019HexaSmal.csv : latin1, séparateur « ; »). À relancer à chaque nouvelle version du fichier :
//   npx tsx scripts/build-communes.ts
// Sortie : { "v": 1, "rows": [[codePostal, insee, libellé], …] } trié par code postal puis INSEE, dédoublonné sur
// INSEE + code postal (la colonne Ligne_5 — lieux-dits — crée des doublons). Les INSEE d'arrondissement (Paris,
// Lyon, Marseille) sont conservés tels quels. La clé de recherche est calculée au chargement (normalizeSearch).
import { readFileSync, writeFileSync } from 'node:fs';
import { communeLabel } from '../lib/communes-text';

const SRC = new URL('../data/019HexaSmal.csv', import.meta.url);
const OUT = new URL('../lib/communes-data.json', import.meta.url);

const text = new TextDecoder('latin1').decode(readFileSync(SRC));
const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
const header = lines[0].replace(/^#/, '').split(';');
const col = (name: string) => {
  const i = header.indexOf(name);
  if (i < 0) throw new Error(`Colonne absente du CSV : ${name}`);
  return i;
};
const iInsee = col('Code_commune_INSEE');
const iNom = col('Nom_de_la_commune');
const iCp = col('Code_postal');

const seen = new Map<string, [string, string, string]>();
for (const line of lines.slice(1)) {
  const f = line.split(';');
  const insee = f[iInsee]?.trim();
  const cp = f[iCp]?.trim();
  if (!insee || !cp || !/^\d{5}$/.test(cp)) continue;
  const key = `${insee}|${cp}`;
  if (!seen.has(key)) seen.set(key, [cp, insee, communeLabel(insee, f[iNom] ?? '')]);
}
const rows = [...seen.values()].sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
writeFileSync(OUT, JSON.stringify({ v: 1, rows }) + '\n');
console.log(`${lines.length - 1} lignes CSV → ${rows.length} couples INSEE + code postal, ${new Set(rows.map((r) => r[0])).size} codes postaux, ${new Set(rows.map((r) => r[1])).size} communes`);
