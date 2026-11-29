import { cn } from '@/lib/utils';

/**
 * Grande carte-radio du parcours /recherche (min 56px, bordure 2px,
 * sélectionnée = fond de sélection + bordure accent + texte 700). Vrai
 * `<input type="radio">` dans un vrai `<label>` — navigable clavier,
 * lisible lecteur d'écran, sans rôle ARIA custom à maintenir.
 */
export function ChoiceCard({
  label,
  description,
  className,
  type = 'radio',
  ...inputProps
}: {
  label: React.ReactNode;
  description?: string;
  className?: string;
} & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label
      className={cn(
        'flex min-h-[56px] cursor-pointer items-center gap-3 rounded-field border-2 border-border bg-card px-5 py-4 text-ink transition-colors',
        'has-[:checked]:border-primary has-[:checked]:bg-accent has-[:checked]:font-bold',
        'has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2',
        'has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-40',
        className
      )}
    >
      <input type={type} className="h-5 w-5 shrink-0 accent-primary" {...inputProps} />
      <span>
        <span className="block">{label}</span>
        {description && <span className="mt-0.5 block text-sm font-normal text-muted-foreground">{description}</span>}
      </span>
    </label>
  );
}
