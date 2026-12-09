import { Button } from '@/components/ui/Button';
import { Logo } from '@/components/ui/Logo';

/**
 * Écran plein cadre des pages d'erreur (404, erreur serveur) : logo, code en accent, titre, texte et
 * boutons (accueil + « Réessayer » éventuel). Aucun détail technique affiché.
 */
export function StatusScreen({
  code,
  title,
  text,
  homeLabel,
  retryLabel,
  onRetry,
}: {
  code: string;
  title: string;
  text: string;
  homeLabel: string;
  retryLabel?: string;
  onRetry?: () => void;
}) {
  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="border-b border-border">
        <div className="mx-auto flex max-w-6xl items-center px-6 py-4">
          <Logo href="/" className="text-lg" />
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center px-6 py-16 text-center" data-testid="status-screen">
        <p className="text-6xl font-extrabold text-primary sm:text-7xl" aria-hidden="true">{code}</p>
        <h1 className="mt-4 text-2xl font-extrabold leading-snug text-ink sm:text-3xl">{title}</h1>
        <p className="mt-3 max-w-md text-sm text-ink-secondary sm:text-base">{text}</p>
        <div className="mt-8 flex flex-col items-stretch gap-3 sm:flex-row">
          {onRetry && retryLabel && (
            <Button type="button" variant="secondary" onClick={onRetry}>
              {retryLabel}
            </Button>
          )}
          <Button variant="highlight" href="/">
            {homeLabel}
          </Button>
        </div>
      </main>
    </div>
  );
}
