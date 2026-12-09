'use client';

import { StatusScreen } from '@/components/StatusScreen';
import { COPY } from '@/lib/copy';

// Erreur serveur/rendu : message neutre, jamais le détail de l'erreur (error.message n'est pas affiché).
export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const E = COPY.errors;
  return (
    <StatusScreen
      code={E.serverCode}
      title={E.serverTitle}
      text={E.serverText}
      homeLabel={E.home}
      retryLabel={E.retry}
      onRetry={reset}
    />
  );
}
