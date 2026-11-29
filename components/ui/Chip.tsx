import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const chipVariants = cva('inline-flex items-center rounded-full px-3 py-1 text-xs font-bold', {
  variants: {
    variant: {
      neutral: 'bg-secondary text-ink',
      outline: 'border-2 border-border bg-transparent text-ink-secondary',
      ink: 'bg-ink text-white',
      highlight: 'bg-highlight text-ink',
    },
  },
  defaultVariants: { variant: 'neutral' },
});

export type ChipProps = React.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof chipVariants>;

/** Pastille générique : récap de recherche, quartier, statut... */
export function Chip({ className, variant, ...props }: ChipProps) {
  return <span className={cn(chipVariants({ variant }), className)} {...props} />;
}
