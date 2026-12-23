import sharp from 'sharp';

// Images SYNTHÉTIQUES de diagnostic de performance énergétique à deux jauges (« DPE 2021 ») : valeurs et textes inventés, générées par
// script (SVG vers PNG/JPEG via sharp). Aucune vraie capture, aucune vraie annonce, aucune vraie adresse.

const COULEURS = ['#319834', '#33cc31', '#cbfc34', '#fbfe06', '#fccc05', '#fc9835', '#fc0205'];
const LETTRES = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];

export type SynthOptions = {
  /** Texte affiché dans la jauge énergie (« 228 »). */
  conso: string;
  /** Texte affiché dans la jauge climat, tel quel (« 8* », « 29* », « 26 », « 112* »). */
  ges: string;
  classeEnergie: string;
  classeGes: string;
  /** Facteur de taille (1 = 760 px de large). */
  echelle?: number;
  /** Qualité JPEG (1–100) ; absent = PNG. */
  jpeg?: number;
  /** Police du texte. */
  police?: string;
  /** Astérisque en exposant (plus petit, relevé) au lieu d'un caractère de la même taille. */
  etoileExposant?: boolean;
};

function jauge(x: number, titre: string, classe: string, valeur: string, unite: string, police: string, exposant = false): string {
  const i = LETTRES.indexOf(classe);
  const barres = LETTRES.map((l, k) => {
    const y = 150 + k * 32;
    const w = 70 + k * 26;
    const actif = k === i;
    return `<rect x="${x}" y="${y}" width="${w}" height="26" fill="${COULEURS[k]}" ${actif ? 'stroke="#222" stroke-width="2"' : ''}/>` +
      `<text x="${x + 10}" y="${y + 19}" font-family="${police}" font-size="17" font-weight="bold" fill="#111">${l}</text>`;
  }).join('');
  const yv = 150 + i * 32;
  return `
  <text x="${x}" y="108" font-family="${police}" font-size="17" font-weight="bold" fill="#222">${titre}</text>
  ${barres}
  <rect x="${x + 200}" y="${yv - 8}" width="150" height="62" rx="4" fill="#fff" stroke="#222" stroke-width="2"/>
  <text x="${x + 212}" y="${yv + 28}" font-family="${police}" font-size="36" font-weight="bold" fill="#111">${exposant && valeur.endsWith('*') ? `${valeur.slice(0, -1)}<tspan font-size="22" dy="-10">*</tspan>` : valeur}</text>
  <text x="${x + 212}" y="${yv + 46}" font-family="${police}" font-size="13" fill="#333">${unite}</text>`;
}

export function synthSvg(o: SynthOptions): string {
  const police = o.police ?? "Arial, 'Liberation Sans', FreeSans, 'DejaVu Sans', sans-serif";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="760" height="420" viewBox="0 0 760 420">
  <rect width="760" height="420" fill="#fff"/>
  <text x="30" y="40" font-family="${police}" font-size="22" font-weight="bold" fill="#111">Diagnostic de performance énergétique</text>
  <text x="30" y="66" font-family="${police}" font-size="14" fill="#555">Diagnostic réalisé après le 1er juillet 2021</text>
  ${jauge(30, 'Consommation énergétique', o.classeEnergie, o.conso, 'kWh/m²/an', police)}
  ${jauge(400, 'Émissions de gaz à effet de serre', o.classeGes, o.ges, 'kg CO₂/m²/an', police, o.etoileExposant)}
</svg>`;
}

export async function synthImage(o: SynthOptions): Promise<Buffer> {
  const e = o.echelle ?? 1;
  const img = sharp(Buffer.from(synthSvg(o)), { density: 72 * e }).flatten({ background: '#fff' });
  return o.jpeg ? img.jpeg({ quality: o.jpeg }).toBuffer() : img.png().toBuffer();
}
