// Lecture plafonnée d'un corps JSON : refus AVANT toute analyse. L'en-tête `content-length` permet de refuser sans rien
// lire, mais il peut manquer ou mentir : le flux est aussi compté, et abandonné dès le dépassement.

export type CorpsJson = { tropGros: true } | { tropGros: false; json: unknown };

/** `json` vaut `null` si le corps est absent ou illisible (l'appelant valide ensuite avec son schéma). */
export async function lireCorpsJson(request: Request, maxOctets: number): Promise<CorpsJson> {
  if (Number(request.headers.get('content-length')) > maxOctets) return { tropGros: true };
  const reader = request.body?.getReader();
  if (!reader) return { tropGros: false, json: null };
  const morceaux: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxOctets) {
        await reader.cancel().catch(() => {});
        return { tropGros: true };
      }
      morceaux.push(value);
    }
    const octets = new Uint8Array(total);
    let position = 0;
    for (const m of morceaux) {
      octets.set(m, position);
      position += m.byteLength;
    }
    return { tropGros: false, json: JSON.parse(new TextDecoder().decode(octets)) };
  } catch {
    return { tropGros: false, json: null };
  }
}
