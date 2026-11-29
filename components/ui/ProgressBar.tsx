/** Barre de progression du parcours /recherche : "Question X sur N". */
export function ProgressBar({ step, total }: { step: number; total: number }) {
  const pct = total > 0 ? Math.round((step / total) * 100) : 0;
  return (
    <div
      className="w-full"
      role="progressbar"
      aria-valuenow={step}
      aria-valuemin={1}
      aria-valuemax={total}
      aria-label={`Question ${step} sur ${total}`}
    >
      <div className="h-2 w-full overflow-hidden rounded-full bg-border">
        <div className="h-full rounded-full bg-primary transition-all duration-300" style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-2 text-center text-xs font-bold text-muted-foreground">
        Question {step} sur {total}
      </p>
    </div>
  );
}
