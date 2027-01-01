import sharp from 'sharp';

// Images SYNTHÉTIQUES du format « compact » d'un diagnostic affiché par une annonce (« afficher le schéma complet ») : deux cases
// côte à côte sous les libellés, flèche de classe sans échelle A–G, encadré climatique, ligne d'énergie finale et texte.
// Valeurs et montants inventés (SVG vers PNG via sharp). Aucune vraie capture, aucune vraie annonce, aucune vraie adresse.

export type CompactOptions = {
  conso: string;
  ges: string;
  classe: 'C' | 'D' | 'E' | 'F';
  /** Facteur de taille (1 = 626 px de large ; 2 = écran à double densité). */
  echelle?: number;
  /** Marges blanches autour du bloc, en unités SVG (capture plus large que le diagnostic). */
  page?: { largeur: number; hauteur: number };
  /** Ligne « NNN kWh/m².an (énergie finale) » sous la flèche. */
  finale?: string;
};

const FLECHE = { C: '#75c486', D: '#f0ea36', E: '#f2b62a', F: '#ee8235' };
const PASTILLE = { C: '#6d8fae', D: '#596b8c', E: '#475074', F: '#3c4163' };
const POLICE = "Roboto, Arial, 'Liberation Sans', FreeSans, 'DejaVu Sans', sans-serif";

export function compactSvg(o: CompactOptions): string {
  const W = o.page?.largeur ?? 626;
  const H = o.page?.hauteur ?? 253;
  const e = o.echelle ?? 1;
  const t = (x: number, y: number, taille: number, texte: string, attrs = '') => `<text x="${x}" y="${y}" font-size="${taille}" ${attrs}>${texte}</text>`;
  const gras = 'font-weight="bold"';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(W * e)}" height="${Math.round(H * e)}" viewBox="0 0 ${W} ${H}" font-family="${POLICE}" fill="#44484c">
  <rect width="${W}" height="${H}" fill="#fff"/>
  <g transform="translate(${(W - 626) / 2} ${(H - 253) / 2})">
  ${t(6, 26, 17.5, 'DIAGNOSTIC DE PERFORMANCE ÉNERGÉTIQUE', `${gras} fill="#fbb91f"`)}
  ${t(6, 62, 13.5, 'Performance énergétique', gras)}
  ${t(382, 62, 13.5, 'Performance climatique', gras)}
  ${t(12, 78, 9, 'Consommation', 'fill="#222"')}
  ${t(9, 88, 9, '(énergie primaire)', 'font-style="italic" fill="#777"')}
  ${t(78, 88, 9, 'Émissions', 'fill="#222"')}
  <polygon points="126,95 346,95 370,119 346,143 126,143" fill="${FLECHE[o.classe]}" stroke="#111" stroke-width="1.6"/>
  <rect x="8" y="95" width="118" height="48" fill="#fff" stroke="#111" stroke-width="1.8"/>
  <line x1="64" y1="101" x2="64" y2="137" stroke="#111" stroke-width="1.4"/>
  ${t(14, 126, 27, o.conso, gras)}
  ${t(76, 126, 27, `${o.ges}*`, gras)}
  ${t(15, 138, 8.5, 'kWh/m².an', gras)}
  ${t(70, 138, 8.5, 'kgCO₂/m².an', gras)}
  ${t(134, 132, 36, o.classe, `${gras} fill="#fff" stroke="#888" stroke-width="0.6"`)}
  ${o.finale ? t(7, 156, 9.5, `${o.finale} kWh/m².an (énergie finale)`, 'fill="#555"') : ''}
  <rect x="383" y="72" width="226" height="78" rx="8" fill="none" stroke="#9bd8f5" stroke-width="2"/>
  ${t(390, 92, 10.8, '* Dont émissions de gaz à effet de serre', gras)}
  <path d="M392 99 H484 A19 19 0 0 1 484 137 H392 Z" fill="${PASTILLE[o.classe]}" stroke="#111" stroke-width="1.5"/>
  ${t(398, 128, 27, o.classe, `${gras} fill="#fff"`)}
  <line x1="504" y1="118" x2="540" y2="118" stroke="#111" stroke-width="1.5"/>
  ${t(548, 123, 25, o.ges, gras)}
  ${t(545, 137, 8.5, 'kgCO₂/m².an', gras)}
  ${t(7, 175, 11.5, 'Diagnostic réalisé après le 1er juillet 2021 <tspan fill="#0a9fb0">(afficher le schéma complet)</tspan>')}
  ${t(7, 201, 11.5, 'Montant estimé des dépenses annuelles d’énergie pour un usage standard :', gras)}
  ${t(7, 217, 11.5, 'Entre 1 240 € et 1 730 € par an')}
  ${t(7, 232, 11.5, 'Prix moyens des énergies indexés au : information non communiquée', 'font-style="italic"')}
  </g>
</svg>`;
}

export async function compactImage(o: CompactOptions): Promise<Buffer> {
  return sharp(Buffer.from(compactSvg(o))).flatten({ background: '#fff' }).png().toBuffer();
}
