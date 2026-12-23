import { BRAND_NAME, BRAND_URL } from '@/lib/brand';
import { COPY } from '@/lib/copy';

/**
 * Données structurées de l'application (schema.org). Ni prix (« offers » : modèle non décidé), ni éditeur,
 * ni adresse. Bloc de données, jamais exécuté : la CSP (script-src) ne s'y applique pas, pas de nonce.
 */
export function JsonLd() {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name: BRAND_NAME,
    url: BRAND_URL,
    description: COPY.meta.description,
    applicationCategory: 'UtilitiesApplication',
    operatingSystem: 'Web',
    inLanguage: 'fr',
  };
  // « < » échappé : le contenu ne peut pas refermer la balise.
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, '\\u003c') }} />;
}
