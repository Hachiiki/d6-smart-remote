'use client';

import { MonitorPlay, Radio } from 'lucide-react';
import type { AppInfo } from '@d6/protocol';
import type { LiveActivity } from '@/lib/activity';
import { Panel } from './Panel';

interface NowOnScreenCardProps {
  activity: LiveActivity;
  apps: AppInfo[];
  deviceOnline: boolean;
  accessibilityHint?: boolean;
}

function matchesApp(apps: AppInfo[], packageName: string): AppInfo | null {
  return apps.find((app) => app.packageName === packageName) ?? null;
}

/**
 * What is running on the TV right now, as reported by the accessibility
 * service's window events. When nothing can be detected the card explains why
 * instead of guessing.
 */
export function NowOnScreenCard({
  activity,
  apps,
  deviceOnline,
  accessibilityHint = true,
}: NowOnScreenCardProps) {
  const foreground = activity.foreground;
  const app = foreground ? matchesApp(apps, foreground.packageName) : null;
  const label = foreground?.label ?? app?.label ?? foreground?.packageName ?? null;

  return (
    <Panel
      title="Now on screen"
      icon={<MonitorPlay className="h-3.5 w-3.5" aria-hidden />}
      action={
        <span
          className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${
            foreground ? 'text-good' : 'text-muted'
          }`}
        >
          <Radio
            className={`h-3 w-3 ${foreground ? 'animate-pulse' : ''}`}
            aria-hidden
          />
          {foreground ? 'Live' : 'Idle'}
        </span>
      }
    >
      {foreground && label ? (
        <div className="flex h-full items-center gap-3.5">
          <span
            className={`glass relative flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl ${
              foreground ? 'border-accent/30 shadow-[0_0_26px_-10px_rgba(69,200,255,0.8)]' : ''
            }`}
          >
            {app?.icon ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={app.icon} alt="" className="h-11 w-11 rounded-xl object-contain" />
            ) : (
              <MonitorPlay className="h-7 w-7 text-accent" aria-hidden />
            )}
          </span>
          <div className="min-w-0">
            <div className="truncate text-xl font-semibold tracking-tight text-fg">
              {label}
            </div>
            <div className="truncate font-mono text-[11px] text-muted">
              {foreground.packageName}
            </div>
          </div>
        </div>
      ) : (
        <div className="flex h-full items-center gap-3.5 text-muted">
          <span className="glass float-slow flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl">
            <MonitorPlay className="h-7 w-7" aria-hidden />
          </span>
          <div className="text-sm leading-relaxed">
            {!deviceOnline ? (
              'Waiting for the D6 to come online…'
            ) : activity.screenOn === false ? (
              'The TV screen is off right now.'
            ) : accessibilityHint ? (
              <>
                Nothing detected yet. Enable the <span className="text-fg">D6 Remote
                Control</span> accessibility service on the TV and this card will
                show the current app.
              </>
            ) : (
              'Nothing detected on screen.'
            )}
          </div>
        </div>
      )}
    </Panel>
  );
}
