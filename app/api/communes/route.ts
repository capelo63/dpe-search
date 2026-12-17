import { NextResponse } from 'next/server';
import { labelsForPostalCodes, placeSuggestions } from '@/lib/communes';

// Saisie assistée « Où est le bien ? » : la table des communes (~1,2 Mo) reste côté serveur, le navigateur ne reçoit
// que quelques suggestions. Route publique (le parcours de saisie l'est aussi), en lecture seule, sans donnée personnelle.
//   GET /api/communes?q=saint etienne   → { suggestions: PlaceSuggestion[] }
//   GET /api/communes?codes=75015,13004 → { labels: { '75015': 'Paris 15e', … } } (libellés des codes déjà choisis)
const MAX_QUERY = 40;
const MAX_CODES = 25;
const NO_STORE = { 'Cache-Control': 'private, max-age=60' };

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const codes = searchParams.get('codes');
  if (codes != null) {
    const list = codes.split(',').filter(Boolean);
    if (list.length > MAX_CODES || !list.every((c) => /^\d{5}$/.test(c))) {
      return NextResponse.json({ error: 'Codes postaux invalides' }, { status: 400 });
    }
    return NextResponse.json({ labels: labelsForPostalCodes(list) }, { headers: NO_STORE });
  }
  const q = (searchParams.get('q') ?? '').trim();
  if (q.length > MAX_QUERY) return NextResponse.json({ error: 'Saisie trop longue' }, { status: 400 });
  return NextResponse.json({ suggestions: q.length < 2 ? [] : placeSuggestions(q) }, { headers: NO_STORE });
}
