'use client';

import { Suspense, useState, type FormEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import { getSupabaseBrowserClient } from '@/lib/supabase-browser';
import { sanitizeNextPath } from '@/lib/safe-redirect';
import { resolveLoginMessage, sendErrorMessageKey } from '@/lib/login-messages';
import { Button } from '@/components/ui/Button';

// Magic link email uniquement (pas de mot de passe, pas d'OAuth en V1, cf.
// docs/auth-setup.md) : moins de friction, moins de surface de risque, moins
// de support à assurer.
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

  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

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
          emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`,
        },
      });
      if (error) throw error;
      setStatus('sent');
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
        <p className="mt-2 text-sm text-muted-foreground">On t&apos;envoie un lien, pas de mot de passe.</p>
        {message && (
          <p data-testid="login-message" className="mt-4 rounded-field bg-secondary p-3 text-sm font-bold text-ink">
            {message}
          </p>
        )}

        {status === 'sent' ? (
          <p className="mt-8 rounded-field bg-secondary p-4 text-sm text-ink">
            Un lien de connexion a été envoyé à votre email. Vérifiez votre boîte de réception (et vos
            spams).
          </p>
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
          </form>
        )}
      </div>
    </main>
  );
}
