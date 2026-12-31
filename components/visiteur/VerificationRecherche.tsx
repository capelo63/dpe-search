'use client';

import { useEffect, type MutableRefObject } from 'react';
import { useTurnstile, type TurnstileStatus } from '@/lib/use-turnstile';
import { COPY } from '@/lib/copy';

/**
 * Vérification anti-robots de la recherche sans compte (jeton d'action « recherche », vérifié par notre serveur). `jetonRef` donne
 * au parcours de quoi prendre le jeton à l'envoi ; `onStatus` lui permet d'attendre avant d'activer le bouton.
 */
export function VerificationRecherche({
  jetonRef,
  onStatus,
}: {
  jetonRef: MutableRefObject<(() => string | undefined) | null>;
  onStatus: (status: TurnstileStatus) => void;
}) {
  const { status, containerRef, prendreJeton, retry } = useTurnstile('recherche');

  useEffect(() => {
    jetonRef.current = prendreJeton;
    return () => {
      jetonRef.current = null;
    };
  }, [jetonRef, prendreJeton]);
  useEffect(() => onStatus(status), [status, onStatus]);

  return (
    <>
      <div ref={containerRef} data-testid="captcha-widget" className="mt-4 flex justify-center" />
      {status === 'error' && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {COPY.visiteur.verificationEchec}{' '}
          <button type="button" onClick={retry} className="inline-flex min-h-[44px] items-center font-bold text-primary underline">
            {COPY.visiteur.reessayer}
          </button>
        </p>
      )}
    </>
  );
}
