// Vérification du fichier déposé : octets magiques (pas seulement le type MIME).
export const MAX_BYTES = 15 * 1024 * 1024;
export const MAX_SIDE_PX = 6000;

export type ImageKind = 'jpeg' | 'png' | 'webp';

export class CaptureError extends Error {
  constructor(
    public code: 'format' | 'taille' | 'lecture' | 'delai' | 'annule' | 'protege',
    message?: string
  ) {
    super(message ?? code);
  }
}

export async function sniffImage(blob: Blob): Promise<ImageKind | null> {
  const b = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (b.length >= 8 && png.every((v, i) => b[i] === v)) return 'png';
  const ascii = (from: number, s: string) => [...s].every((c, i) => b[from + i] === c.charCodeAt(0));
  if (b.length >= 12 && ascii(0, 'RIFF') && ascii(8, 'WEBP')) return 'webp';
  return null;
}

/** Lève CaptureError('format' | 'taille') si le fichier n'est pas acceptable. */
export async function assertAcceptableImage(blob: Blob): Promise<ImageKind> {
  if (blob.size > MAX_BYTES) throw new CaptureError('taille');
  const kind = await sniffImage(blob);
  if (!kind) throw new CaptureError('format');
  return kind;
}
