import type { ReactNode } from 'react';

type Tone = 'good' | 'warn' | 'bad' | 'muted' | 'accent';

const DOT: Record<Tone, string> = {
  good: 'bg-good text-good',
  warn: 'bg-warn text-warn',
  bad: 'bg-bad text-bad',
  muted: 'bg-muted text-muted',
  accent: 'bg-accent text-accent',
};

const RING: Record<Tone, string> = {
  good: 'border-good/40',
  warn: 'border-warn/40',
  bad: 'border-bad/40',
  muted: 'border-line',
  accent: 'border-accent/40',
};

export function StatusPill({
  tone,
  pulse = false,
  icon,
  children,
}: {
  tone: Tone;
  pulse?: boolean;
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <span
      className={`inline-flex items-center gap-2 rounded-full border bg-ink/70 px-3 py-1.5 text-xs font-medium text-fg backdrop-blur ${RING[tone]}`}
    >
      {icon ?? (
        <span
          className={`h-2 w-2 rounded-full ${DOT[tone]} ${pulse ? 'pulse-dot' : ''}`}
          aria-hidden
        />
      )}
      {children}
    </span>
  );
}
