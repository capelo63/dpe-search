import { createHash } from 'node:crypto';

/**
 * Signature d'une recherche : ce qui en fait une NOUVELLE recherche (type de bien, consommation, émissions de GES, zone).
 * Les critères facultatifs (surface, étage, année de construction, date du DPE, nombre d'étages, énergie finale totale…) n'en
 * font pas partie : les modifier ne coûte pas une recherche (docs/quotas.md). Calculée côté serveur seulement.
 *
 * Fichier sans dépendance à `next/server` (testable depuis Playwright). Le résultat est un condensat SHA-256 tronqué à
 * 16 caractères hexadécimaux : les clés de compteur ne contiennent jamais les valeurs lisibles (consommation, zone…).
 */
export type EntreeSignature = {
  typeBien: string | null | undefined;
  consoEp: number;
  emissionGes?: number | null;
  codesPostaux: readonly string[];
  chercherToutMarseille: boolean;
};

const nombre = (v: number | null | undefined): string => (v == null || !Number.isFinite(v) ? '' : String(Number(v)));

export function signatureRecherche(e: EntreeSignature): string {
  const type = e.typeBien === 'maison' || e.typeBien === 'appartement' ? e.typeBien : '';
  const zone = [...new Set(e.codesPostaux.map((c) => c.trim()))].sort().join(',');
  const brut = ['v1', type, nombre(e.consoEp), nombre(e.emissionGes), zone, e.chercherToutMarseille ? 'marseille' : ''].join('|');
  return createHash('sha256').update(brut).digest('hex').slice(0, 16);
}

