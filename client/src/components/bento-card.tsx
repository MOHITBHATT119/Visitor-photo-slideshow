import type { ReactNode } from 'react';
import { motion, type HTMLMotionProps } from 'motion/react';
import { cn } from '../lib/utils';

interface BentoCardProps extends HTMLMotionProps<'div'> {
  variant?: 'glass' | 'clay';
  children: ReactNode;
}

export function BentoCard({ variant = 'glass', className, children, ...props }: BentoCardProps) {
  return (
    <motion.div
      className={cn(
        'relative overflow-hidden rounded-[28px] p-5 sm:p-6',
        variant === 'clay' ? 'clay' : 'glass',
        className,
      )}
      {...props}
    >
      {children}
    </motion.div>
  );
}

export function BentoLabel({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p className={cn('text-[11px] font-bold uppercase tracking-[0.18em] text-brand', className)}>{children}</p>
  );
}
