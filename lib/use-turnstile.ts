'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { TURNSTILE_SITE_KEY, renderTurnstile, turnstileEnabled, type TurnstileWidget } from '@/lib/turnstile';

export type TurnstileStatus = 'off' | 'verifying' | 'ready' | 'error';

/**
 * Jeton Turnstile pour un formulaire. La vérification démarre à l'ouverture de la page (pas au clic). Un jeton ne sert qu'une fois :
 * `prendreJeton()` le remet et relance aussitôt une vérification. Sans clé de site : statut « off », rien n'est chargé ni affiché.
 */
export function useTurnstile(action?: string) {
  const enabled = turnstileEnabled();
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetRef = useRef<TurnstileWidget | null>(null);
  const tokenRef = useRef<string | null>(null);
  const [status, setStatus] = useState<TurnstileStatus>(enabled ? 'verifying' : 'off');

  const mount = useCallback(() => {
    const el = containerRef.current;
    if (!el || !enabled) return () => {};
    let alive = true;
    tokenRef.current = null;
    setStatus('verifying');
    renderTurnstile(el, TURNSTILE_SITE_KEY, {
      onToken: (t) => {
        if (!alive) return;
        tokenRef.current = t;
        setStatus('ready');
      },
      onError: () => {
        if (!alive) return;
        tokenRef.current = null;
        setStatus('error');
      },
      onExpire: () => {
        if (!alive) return;
        // Renouvellement silencieux : un jeton expiré n'est jamais envoyé.
        tokenRef.current = null;
        setStatus('verifying');
        widgetRef.current?.reset();
      },
    }, action)
      .then((w) => {
        if (!alive) return w.remove();
        widgetRef.current = w;
      })
      .catch(() => {
        if (alive) setStatus('error'); // script bloqué ou injoignable
      });
    return () => {
      alive = false;
      widgetRef.current?.remove();
      widgetRef.current = null;
    };
  }, [enabled, action]);

  useEffect(() => mount(), [mount]);

  /** Jeton à envoyer (ou `undefined`), puis réinitialisation du widget : un jeton ne sert qu'une fois. */
  const prendreJeton = useCallback((): string | undefined => {
    const t = tokenRef.current ?? undefined;
    tokenRef.current = null;
    if (enabled) {
      setStatus('verifying');
      widgetRef.current?.reset();
    }
    return t;
  }, [enabled]);

  /** Relance la vérification (« Réessayer », ou après un refus de Supabase). Recharge le widget si le script avait échoué. */
  const retry = useCallback(() => {
    if (!enabled) return;
    tokenRef.current = null;
    setStatus('verifying');
    if (widgetRef.current) {
      widgetRef.current.reset();
      return;
    }
    const el = containerRef.current;
    if (!el) return;
    renderTurnstile(el, TURNSTILE_SITE_KEY, {
      onToken: (t) => {
        tokenRef.current = t;
        setStatus('ready');
      },
      onError: () => {
        tokenRef.current = null;
        setStatus('error');
      },
      onExpire: () => {
        tokenRef.current = null;
        setStatus('verifying');
        widgetRef.current?.reset();
      },
    }, action)
      .then((w) => {
        widgetRef.current = w;
      })
      .catch(() => setStatus('error'));
  }, [enabled, action]);

  return { enabled, status, containerRef, prendreJeton, retry };
}
