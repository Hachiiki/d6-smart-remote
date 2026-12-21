'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, LogOut, Tv, WifiOff } from 'lucide-react';
import type { ActionType, AppInfo } from '@d6/protocol';
import { useRemote } from '@/hooks/useRemote';
import { errorMessage, errorFromUnknown } from '@/lib/errors';
import { AppLauncher } from './AppLauncher';
import { DeviceInfoCard } from './DeviceInfoCard';
import { PairingScreen } from './PairingScreen';
import { PowerSheet } from './PowerSheet';
import { RemotePanel } from './RemotePanel';
import { StatusPill } from './StatusPill';
import { Toasts, type Toast } from './Toasts';
import { VolumeCard } from './VolumeCard';

function OfflineBanner() {
  return (
    <div className="mb-4 flex items-start gap-3 rounded-2xl border border-warn/30 bg-warn/10 p-4">
      <WifiOff className="mt-0.5 h-5 w-5 shrink-0 text-warn" />
      <div className="text-sm leading-relaxed">
        <div className="font-medium text-warn">The D6 is offline</div>
        <div className="text-warn/80">
          Open the D6 Remote app on the TV. It reconnects automatically; this
          remote will resume when the TV is back.
        </div>
      </div>
    </div>
  );
}

export function RemoteApp() {
  const remote = useRemote();
  const [powerOpen, setPowerOpen] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [launchingPackage, setLaunchingPackage] = useState<string | null>(null);
  const toastId = useRef(0);

  const pushToast = useCallback((message: string, tone: Toast['tone'] = 'info') => {
    const id = ++toastId.current;
    setToasts((current) => [...current.slice(-2), { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((current) => current.filter((toast) => toast.id !== id));
    }, 5_000);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const run = useCallback(
    async (
      action: ActionType,
      payload?: Record<string, unknown>,
      successMessage?: string,
    ) => {
      try {
        const result = await remote.send(action, payload);
        if (result.success) {
          if (successMessage) pushToast(successMessage, 'good');
        } else {
          pushToast(errorMessage(result), 'bad');
        }
        return result;
      } catch (error) {
        pushToast(errorFromUnknown(error), 'bad');
        return null;
      }
    },
    [pushToast, remote.send],
  );

  const handleCommand = useCallback(
    (action: ActionType) => {
      void run(action);
    },
    [run],
  );

  const handleMute = useCallback(() => {
    const action = remote.volume?.muted ? 'UNMUTE' : 'MUTE';
    void run(action);
  }, [remote.volume?.muted, run]);

  const handleVolumeChange = useCallback(
    (percent: number) => {
      remote.setVolume(percent);
    },
    [remote.setVolume],
  );

  const handleLaunch = useCallback(
    async (app: AppInfo) => {
      if (launchingPackage) return;
      setLaunchingPackage(app.packageName);
      await run('LAUNCH_APP', { packageName: app.packageName }, `Opening ${app.label}…`);
      setLaunchingPackage(null);
    },
    [launchingPackage, run],
  );

  const handleWake = useCallback(() => {
    setPowerOpen(false);
    void run('WAKE', undefined, 'Wake signal sent to the D6');
  }, [run]);

  const handleForget = useCallback(async () => {
    await remote.forget();
    pushToast('Forgot this browser. Pair again with a new code from the TV.', 'info');
  }, [pushToast, remote.forget]);

  useEffect(() => {
    if (!remote.error) return;
    pushToast(remote.error, 'bad');
    remote.clearError();
  }, [pushToast, remote.clearError, remote.error]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (powerOpen) return;
      const target = event.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          target.isContentEditable
        ) {
          return;
        }
        if (tag === 'BUTTON' && (event.key === 'Enter' || event.key === ' ')) {
          return;
        }
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (remote.session !== 'paired' || !remote.deviceOnline) return;

      const navigation: Record<string, ActionType> = {
        ArrowUp: 'NAV_UP',
        ArrowDown: 'NAV_DOWN',
        ArrowLeft: 'NAV_LEFT',
        ArrowRight: 'NAV_RIGHT',
        Enter: 'NAV_OK',
        Backspace: 'NAV_BACK',
        Escape: 'NAV_BACK',
      };
      const action = navigation[event.key];
      if (action) {
        event.preventDefault();
        void run(action);
        return;
      }
      const key = event.key.toLowerCase();
      if (key === 'h') {
        event.preventDefault();
        void run('NAV_HOME');
      } else if (key === 'm') {
        event.preventDefault();
        handleMute();
      } else if (key === '+' || key === '=') {
        event.preventDefault();
        void run('VOLUME_UP');
      } else if (key === '-' || key === '_') {
        event.preventDefault();
        void run('VOLUME_DOWN');
      } else if (key === 'p') {
        event.preventDefault();
        setPowerOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleMute, powerOpen, remote.deviceOnline, remote.session, run]);

  if (remote.session === 'loading') {
    return (
      <main className="flex min-h-screen items-center justify-center px-4">
        <div className="flex flex-col items-center gap-3 text-muted">
          <Loader2 className="h-7 w-7 animate-spin text-accent" />
          <p className="text-sm">Checking pairing…</p>
        </div>
      </main>
    );
  }

  if (remote.session === 'unpaired') {
    return (
      <>
        <PairingScreen onPair={remote.pair} />
        <Toasts toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  const status =
    remote.relay === 'open'
      ? remote.deviceOnline
        ? { label: 'D6 online', tone: 'good' as const }
        : { label: 'D6 offline', tone: 'bad' as const }
      : remote.relay === 'connecting'
        ? { label: 'Connecting…', tone: 'warn' as const }
        : { label: 'Reconnecting…', tone: 'warn' as const };

  return (
    <div className="min-h-screen">
      <header className="mx-auto flex w-full max-w-6xl items-center justify-between gap-3 px-4 pb-2 pt-4 sm:px-6 sm:pt-6">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-line bg-panel">
            <Tv className="h-5 w-5 text-accent" />
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold text-fg">D6 Remote</div>
            <div className="truncate text-xs text-muted">
              {remote.device?.model ?? remote.deviceName}
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <StatusPill tone={status.tone}>{status.label}</StatusPill>
          <button
            type="button"
            onClick={() => void handleForget()}
            aria-label="Forget this browser"
            title="Forget this browser"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-panel text-muted transition hover:text-fg"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl px-4 pb-24 pt-4 sm:px-6">
        {!remote.deviceOnline && <OfflineBanner />}

        <div className="grid gap-4 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)] lg:items-start">
          <div className="lg:sticky lg:top-6">
            <RemotePanel
              disabled={!remote.deviceOnline}
              volume={remote.volume}
              onCommand={handleCommand}
              onMute={handleMute}
              onPower={() => setPowerOpen(true)}
            />
          </div>

          <div className="space-y-4">
            <VolumeCard
              volume={remote.volume}
              disabled={!remote.deviceOnline}
              onChange={handleVolumeChange}
              onStep={handleCommand}
              onMute={handleMute}
            />
            <AppLauncher
              apps={remote.apps}
              loading={remote.appsLoading}
              disabled={!remote.deviceOnline}
              launchingPackage={launchingPackage}
              onLaunch={(app) => void handleLaunch(app)}
              onRefresh={() => void remote.refreshApps()}
            />
            <DeviceInfoCard
              device={remote.device}
              deviceName={remote.deviceName}
              relay={remote.relay}
              deviceOnline={remote.deviceOnline}
              lastCommunication={remote.lastCommunication}
            />
          </div>
        </div>
      </main>

      <PowerSheet
        open={powerOpen}
        disabled={!remote.deviceOnline}
        onClose={() => setPowerOpen(false)}
        onWake={handleWake}
      />
      <Toasts toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
