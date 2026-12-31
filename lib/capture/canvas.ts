// Certains réglages de protection contre l'empreinte numérique (Firefox « resistFingerprinting », blocage de la lecture des
// images, extensions) ne laissent pas relire les pixels d'un canvas : ils rendent du bruit ou du blanc. La lecture de capture,
// entièrement dans le navigateur, ne peut alors rien lire. On le vérifie avant de la lancer, sur une mire connue.

const COTE = 64;
const CASE = 8;
/** Écart de gris au-delà duquel un pixel est faux : le léger bruit ajouté par certaines protections reste en dessous. */
const ECART_MAX = 8;

const gris = (x: number, y: number) => (Math.floor(x / CASE) * 37 + Math.floor(y / CASE) * 11) % 256;

/** `false` : les pixels relus ne sont pas ceux qui ont été dessinés (ou le canvas est indisponible). */
export function canvasLisible(): boolean {
  try {
    const c = document.createElement('canvas');
    c.width = COTE;
    c.height = COTE;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return false;
    for (let y = 0; y < COTE; y += CASE)
      for (let x = 0; x < COTE; x += CASE) {
        const v = gris(x, y);
        ctx.fillStyle = `rgb(${v},${v},${v})`;
        ctx.fillRect(x, y, CASE, CASE);
      }
    const { data } = ctx.getImageData(0, 0, COTE, COTE);
    let faux = 0;
    for (let i = 0; i < COTE * COTE; i++) if (Math.abs(data[i * 4] - gris(i % COTE, Math.floor(i / COTE))) > ECART_MAX) faux++;
    return faux <= (COTE * COTE) / 100;
  } catch {
    return false;
  }
}
