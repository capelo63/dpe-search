import { NextResponse } from 'next/server';
import { labelsForPostalCodes, placeSuggestions, postalCodesWithMatchingName } from '@/lib/communes';

// Saisie assistée « Où est le bien ? » : la table des communes (~1,2 Mo) reste côté serveur, le navigateur ne reçoit
// que quelques suggestions. Route publique (le parcours de saisie l'est aussi), en lecture seule, sans donnée personnelle.
//   GET /api/communes?q=saint etienne   → { suggestions: PlaceSuggestion[] }
//   GET /api/communes?codes=75015,13004 → { labels: { '75015': 'Paris 15e', … } } (libellés des codes déjà choisis)
//   GET /api/communes?verify=<JSON [{codePostal, noms}]> → { verified: ['31000'] } : codes dont la commune porte un de ces noms
//   (lecture d'une capture : un code postal n'est un lieu que lu à côté du nom de sa commune)
const MAX_QUERY = 40;
const MAX_CODES = 25;
const MAX_VERIFY_CODES = 6;
const MAX_VERIFY_NAMES = 8;
// Longueurs vérifiées avant tout découpage ou analyse du paramètre.
const MAX_CODES_CHARS = MAX_CODES * 6;
const MAX_VERIFY_CHARS = 4000;
const NO_STORE = { 'Cache-Control': 'private, max-age=60' };

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const codes = searchParams.get('codes');
  if (codes != null) {
    if (codes.length > MAX_CODES_CHARS) return NextResponse.json({ error: 'Codes postaux invalides' }, { status: 400 });
    const list = codes.split(',').filter(Boolean);
    if (list.length > MAX_CODES || !list.every((c) => /^\d{5}$/.test(c))) {
      return NextResponse.json({ error: 'Codes postaux invalides' }, { status: 400 });
    }
    return NextResponse.json({ labels: labelsForPostalCodes(list) }, { headers: NO_STORE });
  }
  const verify = searchParams.get('verify');
  if (verify != null) {
    if (verify.length > MAX_VERIFY_CHARS) return NextResponse.json({ error: 'Requête invalide' }, { status: 400 });
    let list: { codePostal: string; noms: string[] }[];
    try {
      list = JSON.parse(verify);
    } catch {
      return NextResponse.json({ error: 'Requête invalide' }, { status: 400 });
    }
    const ok =
      Array.isArray(list) &&
      list.length <= MAX_VERIFY_CODES &&
      list.every((c) => c && /^\d{5}$/.test(c.codePostal) && Array.isArray(c.noms) && c.noms.length <= MAX_VERIFY_NAMES && c.noms.every((n) => typeof n === 'string' && /^[a-z ]{3,40}$/.test(n)));
    if (!ok) return NextResponse.json({ error: 'Requête invalide' }, { status: 400 });
    return NextResponse.json({ verified: postalCodesWithMatchingName(list) }, { headers: NO_STORE });
  }
  const q = (searchParams.get('q') ?? '').trim();
  if (q.length > MAX_QUERY) return NextResponse.json({ error: 'Saisie trop longue' }, { status: 400 });
  return NextResponse.json({ suggestions: q.length < 2 ? [] : placeSuggestions(q) }, { headers: NO_STORE });
}
