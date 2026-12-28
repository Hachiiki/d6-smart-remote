'use client';

import { useMemo, useState } from 'react';
import { AppWindow, Loader2, Play, RefreshCw, Search } from 'lucide-react';
import type { AppInfo } from '@d6/protocol';
import { sortApps } from '@/lib/apps';
import { Panel } from './Panel';

interface AppLauncherProps {
  apps: AppInfo[];
  loading: boolean;
  disabled: boolean;
  launchingPackage: string | null;
  runningPackage: string | null;
  onLaunch: (app: AppInfo) => void;
  onRefresh: () => void;
}

/** Show the filter box once the list gets long enough to scroll. */
const FILTER_THRESHOLD = 9;

export function AppLauncher({
  apps,
  loading,
  disabled,
  launchingPackage,
  runningPackage,
  onLaunch,
  onRefresh,
}: AppLauncherProps) {
  const [filter, setFilter] = useState('');

  const sorted = useMemo(() => sortApps(apps), [apps]);
  const visible = useMemo(() => {
    const query = filter.trim().toLowerCase();
    if (!query) return sorted;
    return sorted.filter(
      (app) =>
        app.label.toLowerCase().includes(query) ||
        app.packageName.toLowerCase().includes(query),
    );
  }, [filter, sorted]);

  return (
    <Panel
      title="Apps"
      icon={<AppWindow className="h-3.5 w-3.5" aria-hidden />}
      action={
        <div className="flex items-center gap-2">
          {sorted.length > 0 && (
            <span className="stat-value rounded-md border border-line/70 bg-ink/50 px-1.5 py-0.5 text-[10px] font-medium text-muted">
              {sorted.length} apps
            </span>
          )}
          <button
            type="button"
            onClick={onRefresh}
            disabled={disabled || loading}
            className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-medium text-muted transition hover:bg-panel-2 hover:text-fg disabled:pointer-events-none disabled:opacity-40"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      }
    >
      {sorted.length > FILTER_THRESHOLD && (
        <div className="relative mb-3">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted"
            aria-hidden
          />
          <input
            type="search"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder="Filter apps…"
            aria-label="Filter apps"
            className="w-full rounded-xl border border-line/80 bg-ink/60 py-2 pl-9 pr-3 text-sm text-fg placeholder:text-muted/70 backdrop-blur transition focus:border-accent/60 focus:outline-none"
          />
        </div>
      )}

      {sorted.length === 0 ? (
        <div className="glass flex min-h-32 flex-col items-center justify-center gap-2 rounded-2xl border-dashed px-4 py-8 text-center">
          {loading ? (
            <Loader2 className="h-6 w-6 animate-spin text-accent" />
          ) : (
            <AppWindow className="h-7 w-7 text-muted" />
          )}
          <p className="text-sm text-muted">
            {loading
              ? 'Reading the app list from the D6…'
              : 'No apps reported. Open the D6 Remote app on the TV, then refresh.'}
          </p>
        </div>
      ) : visible.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted">
          No apps match “{filter.trim()}”.
        </p>
      ) : (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-5">
          {visible.map((app) => {
            const running = app.packageName === runningPackage;
            return (
              <button
                key={app.packageName}
                type="button"
                onClick={() => onLaunch(app)}
                disabled={disabled}
                className={`glass glass-hover group relative flex flex-col items-center gap-2 rounded-2xl p-2.5 text-center active:scale-[0.98] disabled:pointer-events-none disabled:opacity-40 ${
                  running
                    ? 'border-accent/50 shadow-[0_0_22px_-8px_rgba(69,200,255,0.7)]'
                    : ''
                }`}
              >
                {running && (
                  <span className="absolute -top-1.5 -right-1.5 inline-flex items-center gap-1 rounded-full border border-accent/50 bg-ink px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-accent shadow-[0_0_14px_-4px_rgba(69,200,255,0.9)]">
                    <Play className="h-2.5 w-2.5" aria-hidden />
                    On
                  </span>
                )}
                <span className="relative flex h-11 w-11 items-center justify-center">
                  {app.icon ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={app.icon}
                      alt=""
                      className="h-11 w-11 rounded-xl object-contain"
                    />
                  ) : (
                    <AppWindow className="h-8 w-8 text-muted" />
                  )}
                  {launchingPackage === app.packageName && (
                    <Loader2 className="absolute -right-1 -top-1 h-4 w-4 animate-spin text-accent" />
                  )}
                </span>
                <span className="line-clamp-2 w-full text-[11px] leading-tight text-fg/90">
                  {app.label}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </Panel>
  );
}
