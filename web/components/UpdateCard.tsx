'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  ArrowUpRight,
  CheckCircle2,
  Download,
  Loader2,
  Sparkles,
  TriangleAlert,
} from 'lucide-react';
import { isNewer } from '@/lib/version';
import { Panel } from './Panel';

interface LatestRelease {
  version: string;
  name: string;
  apkName: string;
  sizeBytes: number;
  pageUrl: string;
  notes: string;
}

type ReleaseLookup =
  | { available: true; latest: LatestRelease }
  | { available: false; reason: 'no_releases' | 'no_apk' | 'rate_limited' | 'github_unreachable' };

type UpdateState =
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'no-release'; reason: 'no_releases' | 'no_apk' | 'rate_limited' | 'github_unreachable' }
  | { kind: 'unknown'; latest: LatestRelease }
  | { kind: 'uptodate'; latest: LatestRelease }
  | { kind: 'available'; latest: LatestRelease }
  | { kind: 'ahead'; latest: LatestRelease };

/** Releases since this version are signed with one stable in-repo key. */
const STABLE_SIGNING_SINCE = '1.1.2';

function formatBytes(bytes: number): string {
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
  if (bytes >= 1_000) return `${Math.round(bytes / 1_000)} kB`;
  return `${bytes} B`;
}

function VersionChip({ label, value, tone }: { label: string; value: string; tone: 'accent' | 'good' | 'muted' }) {
  const toneClass =
    tone === 'good'
      ? 'border-good/40 text-good'
      : tone === 'accent'
        ? 'border-accent/40 text-accent'
        : 'border-line/80 text-muted';
  return (
    <span className="inline-flex items-baseline gap-1.5">
      <span className="text-[10px] uppercase tracking-[0.14em] text-muted">{label}</span>
      <span className={`rounded-md border bg-ink/60 px-1.5 py-0.5 font-mono text-[11px] ${toneClass}`}>
        {value}
      </span>
    </span>
  );
}

interface UpdateCardProps {
  /** App version the TV reports; null when the TV is offline or pre-1.1. */
  appVersion: string | null;
  deviceOnline: boolean;
}

/**
 * Compares the app version reported by the TV with the project's latest
 * GitHub release (served by this relay's /api/release proxy), so the
 * dashboard can tell whether the TV's APK is current.
 */
export function UpdateCard({ appVersion, deviceOnline }: UpdateCardProps) {
  const [state, setState] = useState<UpdateState>({ kind: 'loading' });

  const check = useCallback(async (refresh: boolean) => {
    setState({ kind: 'loading' });
    try {
      const response = await fetch(`/api/release${refresh ? '?refresh=1' : ''}`, {
        cache: 'no-store',
      });
      if (!response.ok) {
        setState({ kind: 'error' });
        return;
      }
      const lookup = (await response.json()) as ReleaseLookup;
      if (!lookup.available) {
        setState({ kind: 'no-release', reason: lookup.reason });
        return;
      }
      const latest = lookup.latest;
      if (!appVersion) {
        setState({ kind: 'unknown', latest });
      } else if (isNewer(appVersion, latest.version)) {
        setState({ kind: 'available', latest });
      } else if (isNewer(latest.version, appVersion)) {
        setState({ kind: 'ahead', latest });
      } else {
        setState({ kind: 'uptodate', latest });
      }
    } catch {
      setState({ kind: 'error' });
    }
  }, [appVersion]);

  useEffect(() => {
    void check(false);
  }, [check]);

  return (
    <Panel
      title="App update"
      icon={<Sparkles className="h-3.5 w-3.5" aria-hidden />}
      action={
        <button
          type="button"
          onClick={() => void check(true)}
          className="rounded-lg px-2 py-1 text-[11px] font-medium text-muted transition hover:bg-panel-2 hover:text-fg"
        >
          Recheck
        </button>
      }
    >
      {state.kind === 'loading' && (
        <p className="flex items-center gap-2 text-sm text-muted">
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
          Checking GitHub releases…
        </p>
      )}

      {state.kind === 'error' && (
        <p className="text-sm leading-relaxed text-warn/90">
          Couldn&apos;t check for updates right now — the TV app still checks on
          its own once a day.
        </p>
      )}

      {state.kind === 'no-release' && (
        <p className="text-sm leading-relaxed text-muted">
          {state.reason === 'no_releases'
            ? 'No releases published on GitHub yet — the dashboard will notice the first one.'
            : state.reason === 'no_apk'
              ? 'The latest release has no APK attached yet.'
              : state.reason === 'rate_limited'
                ? 'GitHub rate-limited this server IP; try Recheck in a few minutes.'
                : 'GitHub could not be reached from the relay server.'}
        </p>
      )}

      {state.kind === 'unknown' && (
        <div className="flex items-start gap-2.5">
          <TriangleAlert className="mt-0.5 h-5 w-5 shrink-0 text-warn" aria-hidden />
          <div className="min-w-0 text-sm leading-relaxed">
            <p className="text-fg/90">
              Latest release is <span className="font-mono text-accent">v{state.latest.version}</span>
              , but the TV version is unknown{deviceOnline ? '' : ' (the D6 is offline)'}.
            </p>
            <p className="mt-1 text-xs text-muted">
              Reconnect the TV to compare its APK against GitHub.
            </p>
          </div>
        </div>
      )}

      {state.kind === 'uptodate' && (
        <div className="flex items-start gap-2.5">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-good" aria-hidden />
          <div className="min-w-0 text-sm leading-relaxed">
            <p className="text-fg/90">
              The TV APK is up to date — v{appVersion} matches the latest
              release.
            </p>
            <p className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
              <VersionChip label="TV" value={`v${appVersion ?? '?'}`} tone="good" />
              <VersionChip label="GitHub" value={`v${state.latest.version}`} tone="muted" />
            </p>
          </div>
        </div>
      )}

      {state.kind === 'available' && (
        <div className="flex items-start gap-2.5">
          <Download className="mt-0.5 h-5 w-5 shrink-0 text-accent" aria-hidden />
          <div className="min-w-0 text-sm leading-relaxed">
            <p className="text-fg">
              <span className="font-semibold text-gradient">
                Update available: v{state.latest.version}
              </span>{' '}
              — the TV still runs v{appVersion}.
            </p>
            <p className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
              <VersionChip label="TV" value={`v${appVersion ?? '?'}`} tone="muted" />
              <VersionChip label="GitHub" value={`v${state.latest.version}`} tone="accent" />
            </p>
            <p className="mt-1.5 text-xs text-muted">
              Open D6 Remote on the TV — its Updates card downloads{' '}
              {state.latest.apkName} ({formatBytes(state.latest.sizeBytes)}) and installs
              it with one confirmation — or{' '}
              <a
                href={state.latest.pageUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-0.5 font-medium text-accent underline-offset-2 hover:underline"
              >
                grab the APK on GitHub
                <ArrowUpRight className="h-3 w-3" aria-hidden />
              </a>
              .
            </p>
            {appVersion != null && isNewer(appVersion, STABLE_SIGNING_SINCE) && (
              <p className="mt-2 rounded-lg border border-warn/25 bg-warn/5 px-2.5 py-2 text-[11px] leading-relaxed text-warn/90">
                Versions before v1.1.2 were signed with temporary keys, so
                Android will refuse this update over the installed app
                (&quot;App not installed&quot;). One-time fix: download the APK from
                the release page, uninstall D6 Remote on the TV (Settings →
                Apps → D6 Remote → Uninstall), install the downloaded file,
                then pair the web remote again. From v1.1.2 on, updates install
                in place.
              </p>
            )}
          </div>
        </div>
      )}

      {state.kind === 'ahead' && (
        <div className="flex items-start gap-2.5">
          <Sparkles className="mt-0.5 h-5 w-5 shrink-0 text-violet" aria-hidden />
          <div className="min-w-0 text-sm leading-relaxed">
            <p className="text-fg/90">
              The TV runs v{appVersion}, ahead of the latest GitHub release
              (v{state.latest.version}) — probably a side-loaded build.
            </p>
            <p className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
              <VersionChip label="TV" value={`v${appVersion ?? '?'}`} tone="accent" />
              <VersionChip label="GitHub" value={`v${state.latest.version}`} tone="muted" />
            </p>
          </div>
        </div>
      )}
    </Panel>
  );
}
