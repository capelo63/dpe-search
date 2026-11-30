// Limite de débit minimale pour les routes qui appellent ADEME/BDNB
// (coûteuses, cf. lib/ademe.ts / lib/bdnb.ts) : un simple compteur glissant
// en mémoire du process serveur, par clé (user_id).
//
// Limite connue : en mémoire du process, donc par instance — sur un
// déploiement multi-instance (ex. plusieurs régions/instances serverless
// Vercel en parallèle), un même utilisateur peut dépasser la limite globale
// en frappant des instances différentes. Ça reste une protection réelle
// contre l'abus le plus courant (une boucle/un script sur une session) sans
// ajouter de dépendance (Redis) ni de table Supabase pour ce V0. À
// remplacer par un compteur partagé si le trafic le justifie.
const WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 5;

type Bucket = { count: number; windowStart: number };
const buckets = new Map<string, Bucket>();

export type RateLimitResult = { allowed: boolean; retryAfterSeconds: number };

export function checkRateLimit(key: string): RateLimitResult {
  const now = Date.now();

  // Purge des fenêtres expirées à chaque appel : au volume attendu ici (une
  // poignée de recherches par utilisateur et par minute), le coût de
  // parcourir la map est négligeable, et ça évite une fuite mémoire lente
  // sans introduire de tâche planifiée séparée.
  for (const [k, bucket] of buckets) {
    if (now - bucket.windowStart >= WINDOW_MS) buckets.delete(k);
  }

  const bucket = buckets.get(key);
  if (!bucket) {
    buckets.set(key, { count: 1, windowStart: now });
    return { allowed: true, retryAfterSeconds: 0 };
  }

  if (bucket.count >= MAX_REQUESTS_PER_WINDOW) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((WINDOW_MS - (now - bucket.windowStart)) / 1000)),
    };
  }

  bucket.count += 1;
  return { allowed: true, retryAfterSeconds: 0 };
}
