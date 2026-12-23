import type { ReactNode } from 'react';

type Tone = 'good' | 'warn' | 'bad' | 'muted';

const DOT: Record<Tone, string> = {
  good: 'bg-good text-good',
  warn: 'bg-warn text-warn',
  bad: 'bg-bad text-bad',
  muted: 'bg-muted text-muted',
};

const RING: Record<Tone, string> = {
  good: 'border-good/40 shadow-[0_0_18px_-6px_rgba(61,220,151,0.8)]',
  warn: 'border-warn/40 shadow-[0_0_18px_-6px_rgba(251,191,36,0.8)]',
  bad: 'border-bad/40 shadow-[0_0_18px_-6px_rgba(255,118,118,0.8)]',
  muted: 'border-line',
};

export function StatusPill({
  tone,
  pulse = false,
  children,
}: {
  tone: Tone;
  pulse?: boolean;
  children: ReactNode;
}) {
  return (
    <span
      className={`inline-flex items-center gap-2 rounded-full border bg-ink/70 px-3 py-1.5 text-xs font-medium text-fg backdrop-blur ${RING[tone]}`}
    >
      <span
        className={`h-2 w-2 rounded-full ${DOT[tone]} ${pulse ? 'pulse-dot' : ''}`}
        aria-hidden
      />
      {children}
    </span>
  );
}
