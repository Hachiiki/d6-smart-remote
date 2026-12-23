'use client';

import { AppWindow, Loader2, Play, RefreshCw } from 'lucide-react';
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

export function AppLauncher({
  apps,
  loading,
  disabled,
  launchingPackage,
  runningPackage,
  onLaunch,
  onRefresh,
}: AppLauncherProps) {
  const sorted = sortApps(apps);

  return (
    <Panel
      title="Apps"
      icon={<AppWindow className="h-3.5 w-3.5" aria-hidden />}
      action={
        <button
          type="button"
          onClick={onRefresh}
          disabled={disabled || loading}
          className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-medium text-muted transition hover:bg-panel-2 hover:text-fg disabled:pointer-events-none disabled:opacity-40"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      }
    >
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
      ) : (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-5">
          {sorted.map((app) => {
            const running = app.packageName === runningPackage;
            return (
              <button
                key={app.packageName}
                type="button"
                onClick={() => onLaunch(app)}
                disabled={disabled}
                className={`glass glass-hover group relative flex flex-col items-center gap-2 rounded-2xl p-2.5 text-center active:scale-[0.98] disabled:pointer-events-none disabled:opacity-40 ${
                  running
                    ? 'border-accent/50 shadow-[0_0_22px_-8px_rgba(62,198,255,0.7)]'
                    : ''
                }`}
              >
                {running && (
                  <span className="absolute -top-1.5 -right-1.5 inline-flex items-center gap-1 rounded-full border border-accent/50 bg-ink px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-accent shadow-[0_0_14px_-4px_rgba(62,198,255,0.9)]">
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
