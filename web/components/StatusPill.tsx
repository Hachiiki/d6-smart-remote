import type { ReactNode } from 'react';

type Tone = 'good' | 'warn' | 'bad' | 'muted';

const DOT: Record<Tone, string> = {
  good: 'bg-good',
  warn: 'bg-warn',
  bad: 'bg-bad',
  muted: 'bg-muted',
};

export function StatusPill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2 rounded-full border border-line bg-panel px-3 py-1.5 text-xs font-medium text-fg">
      <span className={`h-2 w-2 rounded-full ${DOT[tone]}`} aria-hidden />
      {children}
    </span>
  );
}
