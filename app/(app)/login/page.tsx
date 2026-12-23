'use client';

import { Suspense, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { getSupabaseBrowserClient } from '@/lib/supabase-browser';
import { sanitizeNextPath, withConnected } from '@/lib/safe-redirect';
import { loginErrorMessageKey, resolveLoginMessage, sendErrorMessageKey } from '@/lib/login-messages';
import { COPY } from '@/lib/copy';
import { AUTH_CODE_ENABLED } from '@/lib/auth-flags';
import { Button } from '@/components/ui/Button';
import { ACCEPT_NOTICE } from '@/lib/legal';
import { useTurnstile } from '@/lib/use-turnstile';

// Magic link email uniquement (pas de mot de passe, pas d'OAuth en V1, cf.
// docs/auth-setup.md) : moins de friction, moins de surface de risque, moins
// de support à assurer. Le lien ne marche que dans le navigateur de la
// demande (cookie PKCE) : l'e-mail contient aussi un code à 6 chiffres, saisi
// ici (verifyOtp, sans cookie entre navigateurs).
export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}

function LoginForm() {
  const searchParams = useSearchParams();
  const next = sanitizeNextPath(searchParams.get('next'));
  const message = resolveLoginMessage(searchParams.get('message'));
  // /auth/callback renvoie ici avec ?error=callback (lien ouvert dans un autre navigateur) : message
  // lisible + champ de code visible.
  const callbackError = resolveLoginMessage(loginErrorMessageKey(searchParams.get('error')));

  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [requesting, setRequesting] = useState(false);
  // Le code se saisit dans l'onglet de la demande, après l'envoi (jamais après un lien en échec : le lien
  // fonctionne désormais dans tout navigateur, cf. /auth/confirm).
  const showCode = AUTH_CODE_ENABLED && status === 'sent';
  // Vérification anti-robots : démarrée à l'ouverture de la page, jeton prêt quand l'e-mail est saisi (désactivée sans clé de site).
  const captcha = useTurnstile();
  const captchaEnCours = captcha.enabled && captcha.status === 'verifying';
  const captchaEchec = captcha.enabled && captcha.status === 'error';

  async function handleVerify(e: FormEvent) {
    e.preventDefault();
    setVerifying(true);
    setCodeError(null);
    try {
      const supabase = getSupabaseBrowserClient();
      const { error } = await supabase.auth.verifyOtp({ email: email.trim(), token: code.replace(/\s/g, ''), type: 'email' });
      if (error) throw error;
      // Navigation complète : le serveur doit voir les cookies de session posés par le client.
      window.location.assign(withConnected(next));
    } catch {
      setCodeError(resolveLoginMessage('code-invalide'));
      setVerifying(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setStatus('sending');
    setErrorMessage(null);
    // Contrôle préalable (adresse temporaire) : message immédiat. En cas de panne ou de lenteur, on envoie quand même (le
    // contrôle qui fait foi est au lancement d'une recherche).
    const refusee = await fetch('/api/connexion/controle', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email }),
      signal: AbortSignal.timeout(4000),
    })
      .then((r) => r.status === 403)
      .catch(() => false);
    if (refusee) {
      setErrorMessage(resolveLoginMessage('adresse-non-acceptee'));
      setStatus('error');
      return;
    }
    // Jeton à usage unique : pris maintenant, widget relancé tout de suite (succès, échec ou refus). Sans jeton (script bloqué), on
    // envoie quand même : tant que Supabase n'impose rien la connexion marche, et sinon il refuse (message ci-dessous).
    const captchaToken = captcha.prendreJeton();
    try {
      const supabase = getSupabaseBrowserClient();
      // Le callback (/app/auth/callback) échange le code PKCE contre une
      // session puis redirige vers `next` — repasse par le middleware, donc
      // vers la page initialement demandée avant la redirection /login.
      const { error } = await supabase.auth.signInWithOtp({
        email,
        options: {
          ...(captchaToken ? { captchaToken } : {}),
          // Le lien de l'e-mail pointe vers /auth/confirm (modèle Supabase : token_hash, cf. docs/auth-setup.md) :
          // il marche dans n'importe quel navigateur ; `next` porte les critères de la recherche en attente.
          emailRedirectTo: `${window.location.origin}/auth/confirm?next=${encodeURIComponent(next)}`,
        },
      });
      if (error) throw error;
      setStatus('sent');
      setRequesting(false);
    } catch (err) {
      // Jamais le message technique brut (« email rate limit exceeded »,
      // « NetworkError… ») : toujours un texte de la liste blanche.
      const key = sendErrorMessageKey(err);
      setErrorMessage(resolveLoginMessage(key));
      setStatus('error');
      if (key === 'captcha') captcha.retry(); // jeton refusé : nouveau widget, nouvel essai possible
    }
  }

  return (
    <main className="mx-auto flex min-h-[70vh] max-w-sm items-center px-6 py-16">
      <div className="w-full rounded-card border border-border bg-card p-8 shadow-hero">
        <h1 className="text-2xl font-extrabold text-ink">Connexion</h1>
        <p className="mt-2 text-sm text-muted-foreground">{AUTH_CODE_ENABLED ? 'On t’envoie un lien et un code, pas de mot de passe.' : 'On t’envoie un lien, pas de mot de passe.'}</p>
        {message && (
          <p data-testid="login-message" className="mt-4 rounded-field bg-secondary p-3 text-sm font-bold text-ink">
            {message}
          </p>
        )}
        {callbackError && (
          <p data-testid="login-callback-error" role="alert" className="mt-4 rounded-field bg-highlight p-3 text-sm font-bold text-ink">
            {callbackError}
          </p>
        )}

        {status === 'sent' && (
          <p className="mt-6 rounded-field bg-secondary p-4 text-sm text-ink" data-testid="login-sent">
            {AUTH_CODE_ENABLED ? COPY.login.sent : COPY.login.sentNoCode}
          </p>
        )}

        {showCode && (
          <form onSubmit={handleVerify} className="mt-6 space-y-4" data-testid="login-code-form">
            <div>
              <label className="mb-1 block text-sm font-bold text-ink" htmlFor="code-email">
                Email
              </label>
              <input
                id="code-email"
                className="input bg-card"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="vous@exemple.fr"
              />
            </div>
            <div>
              <label className="mb-1 block text-sm font-bold text-ink" htmlFor="code">
                {COPY.login.codeLabel}
              </label>
              <input
                id="code"
                className="input bg-card text-lg tracking-widest"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9 ]{6,10}"
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="123456"
              />
            </div>
            {codeError && <p className="text-sm text-destructive">{codeError}</p>}
            <Button type="submit" disabled={verifying} className="w-full">
              {verifying ? COPY.login.codeVerifying : COPY.login.codeButton}
            </Button>
          </form>
        )}

        {/* Widget Turnstile (interaction-only : invisible tant que Cloudflare n'a pas besoin d'une interaction) ; toujours monté,
            pour que le jeton soit prêt aussi pour « Renvoyer le code ». */}
        {captcha.enabled && <div ref={captcha.containerRef} data-testid="captcha-widget" className="mt-4 flex justify-center" />}
        {captchaEchec && (
          <div data-testid="captcha-failed" role="alert" className="mt-4 rounded-field bg-highlight p-3 text-sm font-bold text-ink">
            <p>{COPY.login.captchaFailed}</p>
            <button type="button" data-testid="captcha-retry" onClick={captcha.retry} className="mt-2 inline-flex min-h-[44px] items-center font-bold text-primary underline">
              {COPY.login.captchaRetry}
            </button>
          </div>
        )}

        {!AUTH_CODE_ENABLED && status === 'sent' ? null : showCode && !requesting ? (
          <button type="button" className="mt-2 inline-flex min-h-[44px] items-center text-sm font-bold text-primary hover:underline" onClick={() => setRequesting(true)}>
            {COPY.login.resend}
          </button>
        ) : (
          <form onSubmit={handleSubmit} className="mt-8 space-y-4">
            <div>
              <label className="mb-1 block text-sm font-bold text-ink" htmlFor="email">
                Email
              </label>
              <input
                id="email"
                className="input bg-card"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="vous@exemple.fr"
              />
            </div>
            {status === 'error' && <p className="text-sm text-destructive">{errorMessage}</p>}
            <Button type="submit" disabled={status === 'sending' || captchaEnCours} className="w-full">
              {status === 'sending' ? 'Envoi…' : captchaEnCours ? COPY.login.captchaVerifying : 'Recevoir mon lien'}
            </Button>
            <p data-testid="accept-notice" className="text-center text-xs text-muted-foreground">
              {ACCEPT_NOTICE.before}
              <Link href="/cgu" className="font-bold text-primary underline">{ACCEPT_NOTICE.cgu}</Link>
              {ACCEPT_NOTICE.middle}
              <Link href="/confidentialite" className="font-bold text-primary underline">{ACCEPT_NOTICE.privacy}</Link>
              {ACCEPT_NOTICE.after}
            </p>
          </form>
        )}
      </div>
    </main>
  );
}
