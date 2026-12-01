import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

/** shadcn-style class helper: lets callers override base styles without specificity fights. */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
