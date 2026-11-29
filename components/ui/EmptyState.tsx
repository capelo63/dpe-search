/** État vide générique (carte blanche centrée) : pas de résultats, historique vide, etc. */
export function EmptyState({
  icon,
  title,
  description,
  children,
}: {
  icon?: React.ReactNode;
  title: React.ReactNode;
  description?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="rounded-card border border-border bg-card p-8 text-center sm:p-10">
      {icon && <div className="mx-auto mb-4 flex justify-center">{icon}</div>}
      <h2 className="text-xl font-extrabold text-ink">{title}</h2>
      {description && <p className="mx-auto mt-2 max-w-sm text-sm text-muted-foreground">{description}</p>}
      {children && <div className="mt-6 flex flex-wrap items-center justify-center gap-3">{children}</div>}
    </div>
  );
}
