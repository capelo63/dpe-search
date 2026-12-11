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
    try {
      const supabase = getSupabaseBrowserClient();
      // Le callback (/app/auth/callback) échange le code PKCE contre une
      // session puis redirige vers `next` — repasse par le middleware, donc
      // vers la page initialement demandée avant la redirection /login.
      const { error } = await supabase.auth.signInWithOtp({
        email,
        options: {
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
      setErrorMessage(resolveLoginMessage(sendErrorMessageKey(err)));
      setStatus('error');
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
            <Button type="submit" disabled={status === 'sending'} className="w-full">
              {status === 'sending' ? 'Envoi…' : 'Recevoir mon lien'}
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
