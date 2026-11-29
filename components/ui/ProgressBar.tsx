/**
 * Barre de progression du parcours /recherche : "Question X sur N" par
 * défaut, ou un texte fixe (`label`) sur l'étape finale ("Dernière étape") —
 * la barre reste alors pleine (100%) quels que soient `step`/`total`.
 */
export function ProgressBar({ step, total, label }: { step: number; total: number; label?: string }) {
  const pct = total > 0 ? Math.round((step / total) * 100) : 100;
  const text = label ?? `Question ${step} sur ${total}`;
  return (
    <div
      className="w-full"
      role="progressbar"
      aria-valuenow={step}
      aria-valuemin={1}
      aria-valuemax={total}
      aria-label={text}
    >
      <div className="h-2 w-full overflow-hidden rounded-full bg-border">
        <div className="h-full rounded-full bg-primary transition-all duration-300" style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-2 text-center text-xs font-bold text-muted-foreground">{text}</p>
    </div>
  );
}
