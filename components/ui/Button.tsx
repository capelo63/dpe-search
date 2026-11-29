import Link from 'next/link';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

// Design system Ouestcebien : principal = fond accent plein, hauteur min 56px,
// poids 800 ; secondaire = contour 2px encre, fond transparent, hauteur min 44px.
// "muted" : état actif discret (ex. "Écarté"), fond gris clair sans accent —
// jamais utilisé comme bouton principal d'un écran.
const buttonVariants = cva(
  'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50',
  {
    variants: {
      variant: {
        primary: 'min-h-[56px] bg-primary px-8 text-base font-extrabold text-primary-foreground hover:bg-primary/90',
        secondary: 'min-h-[44px] border-2 border-ink bg-transparent px-6 text-sm font-bold text-ink hover:bg-ink/5',
        highlight: 'min-h-[56px] bg-highlight px-8 text-base font-extrabold text-ink hover:bg-highlight/90',
        muted: 'min-h-[44px] bg-secondary px-6 text-sm font-bold text-muted-foreground hover:bg-border/60',
      },
    },
    defaultVariants: { variant: 'primary' },
  }
);

type CommonProps = VariantProps<typeof buttonVariants> & { className?: string };

type ButtonAsButton = CommonProps &
  React.ButtonHTMLAttributes<HTMLButtonElement> & { href?: undefined };

type ButtonAsLink = CommonProps &
  React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string };

export type ButtonProps = ButtonAsButton | ButtonAsLink;

/** Vrai `<button>` par défaut ; rendu en `<Link>` (vrai `<a>`) si `href` est fourni. */
export function Button({ className, variant, ...props }: ButtonProps) {
  const classes = cn(buttonVariants({ variant }), className);

  if (props.href !== undefined) {
    const { href, ...anchorProps } = props;
    return (
      <Link href={href} className={classes} {...anchorProps}>
        {props.children}
      </Link>
    );
  }

  const { ...buttonProps } = props;
  return (
    <button className={classes} {...buttonProps}>
      {props.children}
    </button>
  );
}
