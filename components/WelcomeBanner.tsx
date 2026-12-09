'use client';

import { useEffect, useState } from 'react';
import { consumeWelcomeFlag } from '@/lib/welcome';
import { COPY } from '@/lib/copy';

/** Message de bienvenue discret et fermable, affiché une seule fois par connexion (drapeau consommé au montage). */
export function WelcomeBanner() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (consumeWelcomeFlag()) setShow(true);
  }, []);
  if (!show) return null;
  return (
    <div role="status" data-testid="welcome-banner" className="mb-4 flex items-start justify-between gap-4 rounded-field bg-secondary px-4 py-3 text-sm text-ink">
      <p>{COPY.reprise.welcome}</p>
      <button type="button" aria-label={COPY.reprise.dismiss} onClick={() => setShow(false)} className="shrink-0 rounded-full px-2 font-extrabold text-ink hover:bg-border/60">
        ×
      </button>
    </div>
  );
}
