'use client';

import { Moon, Sun } from 'lucide-react';
import type { LiveActivity } from '@/lib/activity';
import { formatDuration } from '@/lib/format';
import { Panel } from './Panel';
import { RemoteButton } from './RemoteButton';

interface PowerStateCardProps {
  activity: LiveActivity;
  deviceOnline: boolean;
  onPowerOptions: () => void;
}

/**
 * Is the TV awake or resting, and for how long in this session. Sleep and
 * power-off stay on the honest-failures sheet: a third-party APK cannot do
 * them, but WAKE works when the screen is off.
 */
export function PowerStateCard({
  activity,
  deviceOnline,
  onPowerOptions,
}: PowerStateCardProps) {
  const screenOn = activity.screenOn;
  const known = screenOn !== null;

  return (
    <Panel
      title="Power"
      icon={screenOn ? <Sun className="h-3.5 w-3.5" aria-hidden /> : <Moon className="h-3.5 w-3.5" aria-hidden />}
    >
      <div className="flex items-center gap-3.5">
        <span
          className={`relative flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl ${
            screenOn === true
              ? 'bg-gradient-to-br from-[#6fd8ff]/25 to-[#7c6cf6]/25 shadow-[0_0_34px_-8px_rgba(62,198,255,0.8)]'
              : 'glass'
          }`}
        >
          {screenOn === true ? (
            <Sun className="h-7 w-7 text-accent" aria-hidden />
          ) : (
            <Moon className="h-7 w-7 text-muted" aria-hidden />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-xl font-semibold tracking-tight text-fg">
            {!known ? 'Unknown' : screenOn ? 'Screen on' : 'Resting'}
          </div>
          <div className="text-xs text-muted">
            {known
              ? `${screenOn ? 'On' : 'Off'} for ${formatDuration(activity.sessionMs)}${
                  screenOn ? '' : ' — the stick stays reachable'
                }`
              : 'Waiting for the first activity report…'}
          </div>
        </div>
      </div>

      <div className="mt-4 flex gap-2">
        <RemoteButton
          size="sm"
          variant="default"
          className="flex-1"
          disabled={!deviceOnline}
          onClick={onPowerOptions}
        >
          Power options
        </RemoteButton>
      </div>
    </Panel>
  );
}
