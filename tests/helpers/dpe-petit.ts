import sharp from 'sharp';

// Images SYNTHÉTIQUES d'un DPE recadré serré sur la case à deux compartiments (consommation | émissions). Valeurs, textes et
// montants inventés, générées par script (SVG vers PNG via sharp). Aucune vraie capture, aucune vraie annonce, aucune vraie adresse.

export type PetitOptions = {
  /** Largeur de l'image en pixels (la hauteur suit : ratio 620 × 260). */
  largeur: number;
  conso: string;
  /** Texte du second compartiment, renvoi compris (« 9* »). */
  ges: string;
  classeEnergie: string;
  classeGes: string;
  police?: string;
  /** Taille des grands chiffres (unités SVG ; 30 par défaut). */
  taille?: number;
  /** Épaisseur du cadre et du séparateur (1,5 par défaut). */
  trait?: number;
  /** Espace entre le bord gauche du compartiment et le nombre (26 par défaut). */
  marge?: number;
  /** Rayon des coins du cadre (0 par défaut). */
  coin?: number;
  /** Flèche de classe énergie collée au cadre, avec contour noir épais (comme le cadre). */
  colle?: boolean;
  /** Autres barres de l'échelle (A–G) au-dessus et au-dessous de la case. */
  barres?: boolean;
  /** Qualité JPEG (absent = PNG). */
  jpeg?: number;
  /** Rendu d'abord à cette largeur puis réduit à `largeur` (adoucit les bords, comme une capture redimensionnée). */
  depuis?: number;
};

const POLICE = "Arial, 'Liberation Sans', FreeSans, 'DejaVu Sans', sans-serif";

export function petitSvg(o: PetitOptions): string {
  const police = o.police ?? POLICE;
  const t = (x: number, y: number, taille: number, texte: string, attrs = '') => `<text x="${x}" y="${y}" font-size="${taille}" ${attrs}>${texte}</text>`;
  const gesNu = o.ges.replace(/\*/g, '');
  const taille = o.taille ?? 30;
  const trait = o.trait ?? 1.5;
  const marge = o.marge ?? 26;
  const coin = o.coin ?? 0;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${o.largeur}" height="${Math.round((o.largeur * 260) / 620)}" viewBox="0 0 620 260" font-family="${police}" fill="#222">
  <rect width="620" height="260" fill="#fff"/>
  ${t(16, 24, 16, 'Diagnostic de performance énergétique', 'font-weight="bold"')}
  ${t(16, 54, 13, 'Performance énergétique', 'font-weight="bold"')}
  ${t(22, 82, 8, 'Consommation (énergie primaire)')}
  ${t(150, 82, 8, 'Émissions')}
  <rect x="18" y="88" width="200" height="80" rx="${coin}" fill="none" stroke="#222" stroke-width="${trait}"/>
  <line x1="135" y1="88" x2="135" y2="168" stroke="#222" stroke-width="${trait}"/>
  ${t(18 + marge, 130, taille, o.conso, 'font-weight="bold"')}
  ${t(46, 154, 9, 'kWh/m².an')}
  ${t(135 + Math.max(4, marge - 9), 130, taille, o.ges, 'font-weight="bold"')}
  ${t(143, 154, 9, 'kgCO₂/m².an')}
  ${o.colle ? `<polygon points="218,88 268,88 298,128 268,168 218,168" fill="#fbdc04" stroke="#111" stroke-width="${Math.max(trait, 3)}"/>` : '<polygon points="224,108 268,108 284,126 268,144 224,144" fill="#fbdc04"/>'}
  ${o.barres ? ['#319834', '#33cc31', '#cbfc34'].map((c, k) => `<polygon points="18,${58 + k * 9} ${90 + k * 14},${58 + k * 9} ${97 + k * 14},${62 + k * 9} ${90 + k * 14},${66 + k * 9} 18,${66 + k * 9}" fill="${c}"/>`).join('') + ['#fccc05', '#fc9835', '#fc0205'].map((c, k) => `<polygon points="18,${172 + k * 10} ${150 + k * 20},${172 + k * 10} ${158 + k * 20},${176 + k * 10} ${150 + k * 20},${181 + k * 10} 18,${181 + k * 10}" fill="${c}"/>`).join('') : ''}
  ${t(240, 135, 26, o.classeEnergie, 'font-weight="bold" fill="#fff"')}
  ${t(380, 54, 13, 'Performance climatique', 'font-weight="bold"')}
  <polygon points="384,108 424,108 440,126 424,144 384,144" fill="#8a7cc8"/>
  ${t(397, 135, 26, o.classeGes, 'font-weight="bold" fill="#fff"')}
  <line x1="442" y1="126" x2="486" y2="126" stroke="#222" stroke-width="1"/>
  ${t(492, 131, 15, gesNu, 'font-weight="bold"')}
  ${t(512, 131, 9, 'kg CO₂/m².an')}
  ${t(16, 216, 10, 'Diagnostic réalisé après le 1er juillet 2021')}
  ${t(16, 236, 10, 'Montant estimé des dépenses annuelles d’énergie : entre 980 € et 1 360 € par an')}
</svg>`;
}

export async function petitImage(o: PetitOptions): Promise<Buffer> {
  let img = sharp(Buffer.from(petitSvg({ ...o, largeur: o.depuis ?? o.largeur }))).flatten({ background: '#fff' });
  if (o.depuis) img = sharp(await img.png().toBuffer()).resize({ width: o.largeur });
  return o.jpeg ? img.jpeg({ quality: o.jpeg }).toBuffer() : img.png().toBuffer();
}
