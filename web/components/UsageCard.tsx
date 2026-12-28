'use client';

import { Timer } from 'lucide-react';
import type { LiveActivity } from '@/lib/activity';
import { formatDuration } from '@/lib/format';
import { Panel } from './Panel';

interface UsageCardProps {
  activity: LiveActivity;
  deviceOnline: boolean;
  className?: string;
}

/**
 * Watch-time report card: on-time versus rest-time accumulated by the TV app
 * since local midnight, with the current session still ticking.
 */
export function UsageCard({ activity, deviceOnline, className }: UsageCardProps) {
  const total = activity.onMs + activity.restMs;
  const onShare = total > 0 ? Math.min(100, (activity.onMs / total) * 100) : 0;
  const hasData = total > 0 || activity.dayStart !== null;

  return (
    <Panel
      title="Usage today"
      icon={<Timer className="h-3.5 w-3.5" aria-hidden />}
      action={
        <span className="text-[11px] text-muted">since the TV&apos;s midnight</span>
      }
      className={className}
    >
      <div className="grid grid-cols-[1.2fr_1fr] gap-3">
        <div className="rounded-2xl border border-accent/25 bg-accent-soft/50 p-3">
          <div className="text-[10px] uppercase tracking-[0.18em] text-muted">
            Screen on
          </div>
          <div className="stat-value mt-0.5 text-2xl font-bold text-gradient">
            {hasData ? formatDuration(activity.onMs) : '—'}
          </div>
          <div className="mt-0.5 text-[10px] text-muted">
            {total > 0 ? `${Math.round(onShare)}% of tracked time` : 'no data yet'}
          </div>
        </div>
        <div className="rounded-2xl border border-line/80 bg-panel-2/60 p-3">
          <div className="text-[10px] uppercase tracking-[0.18em] text-muted">
            Rested
          </div>
          <div className="stat-value mt-0.5 text-2xl font-bold text-fg/85">
            {hasData ? formatDuration(activity.restMs) : '—'}
          </div>
          <div className="mt-0.5 text-[10px] text-muted">screen off time</div>
        </div>
      </div>

      <div className="mt-3">
        <div className="usage-bar relative flex h-2.5 overflow-hidden rounded-full">
          <div
            className="usage-bar-fill-on h-full transition-all duration-700"
            style={{ width: `${onShare}%` }}
            aria-hidden
          />
          <div
            className="usage-bar-fill-rest h-full transition-all duration-700"
            style={{ width: `${100 - onShare}%` }}
            aria-hidden
          />
        </div>
        <div className="mt-1.5 flex items-center justify-between text-[11px] text-muted">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden />
            On
          </span>
          <span className="stat-value">
            {total > 0 ? `${Math.round(onShare)}% of the day in use` : 'No data yet'}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-muted/60" aria-hidden />
            Rest
          </span>
        </div>
      </div>

      {!deviceOnline && (
        <p className="mt-3 text-[11px] leading-relaxed text-muted">
          Counters resume when the D6 reconnects.
        </p>
      )}
    </Panel>
  );
}
