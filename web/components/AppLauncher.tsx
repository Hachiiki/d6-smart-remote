'use client';

import { AppWindow, Loader2, RefreshCw } from 'lucide-react';
import type { AppInfo } from '@d6/protocol';
import { sortApps } from '@/lib/apps';
import { Panel } from './Panel';

interface AppLauncherProps {
  apps: AppInfo[];
  loading: boolean;
  disabled: boolean;
  launchingPackage: string | null;
  onLaunch: (app: AppInfo) => void;
  onRefresh: () => void;
}

export function AppLauncher({
  apps,
  loading,
  disabled,
  launchingPackage,
  onLaunch,
  onRefresh,
}: AppLauncherProps) {
  const sorted = sortApps(apps);

  return (
    <Panel
      title="Apps"
      action={
        <button
          type="button"
          onClick={onRefresh}
          disabled={disabled || loading}
          className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-muted transition hover:bg-panel-2 hover:text-fg disabled:pointer-events-none disabled:opacity-40"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      }
    >
      {sorted.length === 0 ? (
        <div className="flex min-h-32 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line px-4 py-8 text-center">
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
          {sorted.map((app) => (
            <button
              key={app.packageName}
              type="button"
              onClick={() => onLaunch(app)}
              disabled={disabled}
              className="group flex flex-col items-center gap-2 rounded-xl border border-line bg-panel-2 p-2.5 text-center transition duration-150 hover:border-accent/50 hover:bg-[#1a2531] active:scale-[0.98] disabled:pointer-events-none disabled:opacity-40"
            >
              <span className="relative flex h-11 w-11 items-center justify-center">
                {app.icon ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={app.icon}
                    alt=""
                    className="h-11 w-11 rounded-lg object-contain"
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
          ))}
        </div>
      )}
    </Panel>
  );
}
