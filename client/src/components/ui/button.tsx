import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import type { ButtonHTMLAttributes } from 'react';
import { cn } from '../../lib/utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-2xl font-display text-sm font-bold transition disabled:pointer-events-none disabled:opacity-45',
  {
    variants: {
      variant: {
        primary:
          'clay-button bg-brand text-canvas hover:bg-brand-soft dark:text-canvas',
        surface:
          'clay-button bg-surface/80 text-ink ring-1 ring-hairline hover:bg-surface',
        ghost: 'text-muted-ink hover:bg-surface/60 hover:text-ink',
      },
      size: {
        default: 'px-5 py-3',
        sm: 'px-3.5 py-2 text-xs',
        lg: 'px-6 py-3.5',
        icon: 'size-10 rounded-full',
      },
    },
    defaultVariants: { variant: 'primary', size: 'default' },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export function Button({ className, variant, size, asChild = false, ...props }: ButtonProps) {
  const Component = asChild ? Slot : 'button';
  return <Component className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}
