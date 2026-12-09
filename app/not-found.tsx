import { StatusScreen } from '@/components/StatusScreen';
import { COPY } from '@/lib/copy';

// 404 (URL inconnue ou notFound() d'une page, ex. résultat d'un autre utilisateur) : aux couleurs du site.
export default function NotFound() {
  const E = COPY.errors;
  return <StatusScreen code={E.notFoundCode} title={E.notFoundTitle} text={E.notFoundText} homeLabel={E.home} />;
}
