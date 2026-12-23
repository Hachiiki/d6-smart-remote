import type { ActivityState, ForegroundApp } from '@d6/protocol';

export interface LiveActivity {
  screenOn: boolean | null;
  foreground: ForegroundApp | null;
  onMs: number;
  restMs: number;
  /** How long the current on/rest session has been running. */
  sessionMs: number;
  dayStart: number | null;
}

const EMPTY: LiveActivity = {
  screenOn: null,
  foreground: null,
  onMs: 0,
  restMs: 0,
  sessionMs: 0,
  dayStart: null,
};

/**
 * Adds the still-running session to the device's accumulated counters so the
 * dashboard numbers tick without waiting for the next STATE push.
 */
export function liveActivity(
  activity: ActivityState | null | undefined,
  now: number,
): LiveActivity {
  if (!activity?.usage) return EMPTY;
  const usage = activity.usage;
  const sessionMs =
    usage.sessionStartedAt === null || usage.sessionStartedAt === undefined
      ? 0
      : Math.max(0, now - usage.sessionStartedAt);
  const onMs = Math.max(0, usage.onMs ?? 0) + (activity.screenOn ? sessionMs : 0);
  const restMs = Math.max(0, usage.restMs ?? 0) + (!activity.screenOn ? sessionMs : 0);
  return {
    screenOn: activity.screenOn,
    foreground: activity.screenOn ? (activity.foreground ?? null) : null,
    onMs,
    restMs,
    sessionMs,
    dayStart: usage.dayStart ?? null,
  };
}

/** "13h 7m on · 3h 2m rested" style summary for tooltips/labels. */
export function activitySummary(live: LiveActivity): string {
  return `${formatMs(live.onMs)} on · ${formatMs(live.restMs)} rested`;
}

function formatMs(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours > 0) return `${hours}h ${rest}m`;
  if (minutes > 0) return `${minutes}m`;
  return `${Math.floor(ms / 1_000)}s`;
}
