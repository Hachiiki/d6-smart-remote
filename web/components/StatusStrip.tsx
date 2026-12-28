'use client';

import { MonitorPlay, Moon, Sun, Timer } from 'lucide-react';
import type { LiveActivity } from '@/lib/activity';
import { formatDuration } from '@/lib/format';

interface StatusStripProps {
  activity: LiveActivity;
  deviceOnline: boolean;
}

function Cell({
  children,
  divided = false,
}: {
  children: React.ReactNode;
  divided?: boolean;
}) {
  return (
    <div className="relative flex min-w-0 flex-col justify-center gap-1 px-3 py-3 first:pl-3.5 last:pr-3.5">
      {divided && <span className="strip-divider absolute inset-y-2.5 left-0" aria-hidden />}
      {children}
    </div>
  );
}

/**
 * The mobile at-a-glance row: screen state, what is playing, and today's
 * watch time in one compact glass strip — so the D-pad sits one tap away
 * instead of three cards down. Phones only; larger screens get the full
 * hero cards.
 */
export function StatusStrip({ activity, deviceOnline }: StatusStripProps) {
  const screenOn = activity.screenOn;
  const label =
    activity.foreground?.label ?? activity.foreground?.packageName ?? null;
  const total = activity.onMs + activity.restMs;
  const onShare = total > 0 ? Math.round(Math.min(100, (activity.onMs / total) * 100)) : null;

  return (
    <div className="glass panel-sheen grid grid-cols-3 items-stretch rounded-2xl sm:hidden">
      <Cell>
        <div className="flex items-center gap-1.5 text-[9px] font-semibold uppercase tracking-[0.16em] text-muted">
          {screenOn === true ? (
            <Sun className="h-3 w-3 text-accent" aria-hidden />
          ) : (
            <Moon className="h-3 w-3 text-muted" aria-hidden />
          )}
          Screen
        </div>
        <div className="stat-value truncate text-[13px] font-semibold text-fg">
          {!deviceOnline
            ? 'Offline'
            : screenOn === null
              ? 'Unknown'
              : screenOn
                ? `On · ${formatDuration(activity.sessionMs)}`
                : 'Resting'}
        </div>
        <div className="truncate text-[10px] text-muted">
          {!deviceOnline || screenOn === null
            ? '—'
            : screenOn
              ? 'output active'
              : 'still reachable'}
        </div>
      </Cell>

      <Cell divided>
        <div className="flex items-center gap-1.5 text-[9px] font-semibold uppercase tracking-[0.16em] text-muted">
          <MonitorPlay className="h-3 w-3" aria-hidden />
          Now
        </div>
        <div className="truncate text-[13px] font-semibold text-fg">
          {label ?? (deviceOnline ? 'Nothing detected' : '—')}
        </div>
        <div className="truncate text-[10px] text-muted">
          {activity.foreground?.packageName ?? 'enable D-pad on the TV'}
        </div>
      </Cell>

      <Cell divided>
        <div className="flex items-center gap-1.5 text-[9px] font-semibold uppercase tracking-[0.16em] text-muted">
          <Timer className="h-3 w-3" aria-hidden />
          Today
        </div>
        <div className="stat-value truncate text-[13px] font-semibold text-fg">
          {total > 0 ? formatDuration(activity.onMs) : '—'}
        </div>
        <div className="truncate text-[10px] text-muted">
          {onShare !== null ? `${onShare}% of time on` : 'no data yet'}
        </div>
      </Cell>
    </div>
  );
}
