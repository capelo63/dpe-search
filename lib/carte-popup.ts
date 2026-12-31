import type { ScoredCandidate } from '@/lib/scoring';
import { toTitleCase, streetOnly, hasStreetNumber, fullAddress } from '@/lib/format-address';
import { COPY } from '@/lib/copy';
import { hasMapPosition } from '@/lib/geo-france';
import { anneeAffichee } from '@/lib/annee-affichee';

/** Échappe le texte et les valeurs d'attribut injectés dans le gabarit HTML du popup. */
export function escapeHtml(s: string): string {
  const map: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return s.replace(/[&<>"']/g, (c) => map[c]);
}

/** Liens et bouton de la bulle : 44 px de haut (cible tactile). */
const CIBLE = 'display:inline-flex;align-items:center;min-height:44px';

/** Contenu HTML du popup d'un repère : toute valeur injectée est échappée, les liens sortants sont sécurisés. */
export function popupHtml(c: ScoredCandidate, rank: number): string {
  const streetView = hasMapPosition(c)
    ? `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${encodeURIComponent(String(c.latitude))},${encodeURIComponent(String(c.longitude))}`
    : null;
  // Pappers Immobilier : carte centrée sur la position, sans sélection de parcelle. Sans position, pas de lien.
  const pappers = hasMapPosition(c)
    ? `https://immobilier.pappers.fr/?lat=${encodeURIComponent(String(c.latitude))}&lon=${encodeURIComponent(String(c.longitude))}&z=19&parcelles=true`
    : null;
  const approx = !hasStreetNumber(c.adresse);
  const adresse = toTitleCase(streetOnly(c.adresse)) + (approx ? ` ${COPY.results.noNumberSuffix}` : '');
  const annee = anneeAffichee(c);
  const val = (v: unknown) => escapeHtml(v == null ? '–' : String(v));

  return `
    <div style="font-family:inherit;font-size:13px;line-height:1.5;min-width:190px;color:#14213D">
      <div style="font-weight:800;margin-bottom:4px">${escapeHtml(String(rank))}. ${escapeHtml(adresse)}</div>
      ${approx ? `<div style="font-style:italic">${escapeHtml(COPY.results.approxPosition)}</div>` : ''}
      <div>DPE ${val(c.consoEp)} kWh/m²/an · ${val(c.emissionGes)} kgCO2/m²/an</div>
      <div>Nb niveaux : ${val(c.bdnbNbNiveau)} · Nb lots : ${val(c.bdnbNbLots)} · ${annee?.kind === 'periode' ? 'Période' : 'Année'} : ${val(annee?.value)}</div>
      <div style="display:flex;flex-wrap:wrap;align-items:center;column-gap:10px">
        ${streetView ? `<a href="${escapeHtml(streetView)}" target="_blank" rel="noopener noreferrer" style="${CIBLE}">Street View</a>` : ''}
        ${pappers ? `<a href="${escapeHtml(pappers)}" target="_blank" rel="noopener noreferrer" style="${CIBLE}">Pappers</a>` : ''}
        <button type="button" data-copier-adresse="${escapeHtml(fullAddress(c.adresse, c.codePostal))}" style="${CIBLE};text-decoration:underline;cursor:pointer">${escapeHtml(COPY.results.copyAddress)}</button>
      </div>
      <div data-copie-statut role="status" aria-live="polite" style="font-weight:600"></div>
    </div>
  `;
}
