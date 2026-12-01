import * as ToggleGroup from '@radix-ui/react-toggle-group';
import { Monitor, Moon, Sun } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip';
import { useTheme, type Theme } from './theme-provider';
import { cn } from '../lib/utils';

const options: Array<{ value: Theme; label: string; icon: typeof Sun }> = [
  { value: 'light', label: 'Light theme', icon: Sun },
  { value: 'dark', label: 'Dark theme', icon: Moon },
  { value: 'system', label: 'Match my device', icon: Monitor },
];

export function ThemeToggle({ className }: { className?: string }) {
  const { theme, setTheme } = useTheme();

  return (
    <ToggleGroup.Root
      type="single"
      value={theme}
      onValueChange={(value) => {
        if (value) setTheme(value as Theme);
      }}
      aria-label="Colour theme"
      className={cn('glass flex items-center gap-0.5 rounded-full p-1', className)}
    >
      {options.map(({ value, label, icon: Icon }) => (
        <Tooltip key={value}>
          <TooltipTrigger asChild>
            <ToggleGroup.Item
              value={value}
              aria-label={label}
              className={cn(
                'grid size-8 place-items-center rounded-full text-muted-ink transition hover:text-ink',
                'data-[state=on]:clay-button data-[state=on]:bg-brand data-[state=on]:text-canvas',
              )}
            >
              <Icon className="size-4" />
            </ToggleGroup.Item>
          </TooltipTrigger>
          <TooltipContent>{label}</TooltipContent>
        </Tooltip>
      ))}
    </ToggleGroup.Root>
  );
}
