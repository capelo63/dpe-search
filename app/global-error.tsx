'use client';

import './globals.css';
import { StatusScreen } from '@/components/StatusScreen';
import { COPY } from '@/lib/copy';

// Dernier filet : erreur dans le layout racine lui-même (remplace <html>). Police système (la police du
// site est chargée par le layout racine, indisponible ici).
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const E = COPY.errors;
  return (
    <html lang="fr">
      <body>
        <StatusScreen
          code={E.serverCode}
          title={E.serverTitle}
          text={E.serverText}
          homeLabel={E.home}
          retryLabel={E.retry}
          onRetry={reset}
        />
      </body>
    </html>
  );
}
