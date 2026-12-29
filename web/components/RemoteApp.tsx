'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Loader2,
  LogOut,
  Signal,
  Tv,
  Users,
  WifiOff,
  Gamepad2,
  LayoutGrid,
  MessageSquare,
} from 'lucide-react';
import type { ActionType, AppInfo } from '@d6/protocol';
import { useRemote } from '@/hooks/useRemote';
import { useNow } from '@/hooks/useNow';
import { liveActivity } from '@/lib/activity';
import { errorMessage, errorFromUnknown } from '@/lib/errors';
import { AppLauncher } from './AppLauncher';
import { DeviceInfoCard } from './DeviceInfoCard';
import { NotifyCard } from './NotifyCard';
import { NowOnScreenCard } from './NowOnScreenCard';
import { PairingScreen } from './PairingScreen';
import { PowerSheet } from './PowerSheet';
import { PowerStateCard } from './PowerStateCard';
import { RemotePanel } from './RemotePanel';
import { StatusPill } from './StatusPill';
import { StatusStrip } from './StatusStrip';
import { Toasts, type Toast } from './Toasts';
import { UpdateCard } from './UpdateCard';
import { UsageCard } from './UsageCard';

function OfflineBanner() {
  return (
    <div className="glass mb-4 flex items-start gap-3 rounded-2xl border-warn/30 p-4 shadow-[0_0_40px_-16px_rgba(251,191,36,0.4)]">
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

/** How many browsers are paired / connected to this TV right now. */
function RemotesPill({
  clients,
}: {
  clients: { paired: number; connected: number; max: number } | null;
}) {
  if (!clients) return null;
  const full = clients.paired >= clients.max;
  return (
    <StatusPill tone={full ? 'warn' : 'accent'} icon={
      <Users className="h-3.5 w-3.5" aria-hidden />
    }>
      <span className="stat-value">
        {clients.paired}/{clients.max}
      </span>
      <span className="hidden sm:inline">remotes</span>
      {clients.connected > 1 && (
        <span className="stat-value text-sm text-muted">
          · {clients.connected} live
        </span>
      )}
    </StatusPill>
  );
}

export function RemoteApp() {
  const remote = useRemote();
  const now = useNow(1_000);
  const [powerOpen, setPowerOpen] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [launchingPackage, setLaunchingPackage] = useState<string | null>(null);
  const [notifySending, setNotifySending] = useState(false);
  const toastId = useRef(0);

  const activity = liveActivity(remote.activity, now);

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

  const handleSendNotification = useCallback(
    async (title: string, message: string) => {
      if (notifySending) return;
      setNotifySending(true);
      try {
        const result = await remote.sendNotification(title, message);
        if (result.success) {
          pushToast('Message sent to the TV', 'good');
        } else {
          pushToast(errorMessage(result), 'bad');
        }
      } catch (error) {
        pushToast(errorFromUnknown(error), 'bad');
      } finally {
        setNotifySending(false);
      }
    },
    [notifySending, pushToast, remote.sendNotification],
  );

  const [tab, setTab] = useState('remote');
  const handleWake = useCallback(() => {
    setPowerOpen(false);
    void run('WAKE', undefined, 'Wake signal sent to the D6');
  }, [run]);

  const handleForget = useCallback(async () => {
    await remote.forget();
    pushToast(
      'Forgot this browser — its remote slot is free for another one.',
      'info',
    );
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
        <div className="flex flex-col items-center gap-4">
          <div className="glow-breathe relative flex h-16 w-16 items-center justify-center rounded-3xl border border-accent/30 bg-gradient-to-br from-accent/20 to-violet/20">
            <Tv className="h-8 w-8 text-accent" aria-hidden />
          </div>
          <div className="flex items-center gap-2 text-sm text-muted">
            <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden />
            Checking pairing…
          </div>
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

  const show = (name: string) => (tab === name ? '' : 'max-lg:hidden');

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
      {/* Sticky glass header — identity, live status, remote slots. */}
      <header className="sticky top-0 z-30 border-b border-line/50 bg-ink/70 backdrop-blur-xl">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-3 px-4 pt-[calc(env(safe-area-inset-top)+0.625rem)] pb-2.5 sm:px-6 sm:pt-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="glow-breathe relative flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-accent/30 bg-gradient-to-br from-accent/20 to-violet/20 sm:h-11 sm:w-11">
              <Tv className="h-5 w-5 text-accent" aria-hidden />
            </div>
            <div className="min-w-0">
              <div className="break-words text-sm font-semibold tracking-tight text-fg">
                D6 <span className="text-gradient">Smart Remote</span>
              </div>
              <div className="break-words text-xs text-muted">
                {remote.device?.model ?? remote.deviceName}
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <RemotesPill clients={remote.clients} />
            <StatusPill tone={status.tone} pulse={remote.relay === 'open'}>
              <span className="hidden sm:inline">{status.label}</span>
              <span className="sm:hidden">
                {status.label.replace('D6 ', '')}
              </span>
            </StatusPill>
            <button
              type="button"
              onClick={() => void handleForget()}
              aria-label="Forget this browser"
              title="Forget this browser — frees its remote slot"
              className="glass flex h-9 w-9 items-center justify-center rounded-xl text-muted transition hover:text-fg"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl px-4 pb-[calc(env(safe-area-inset-bottom)+6rem)] pt-3 sm:px-6 sm:pt-4">
        {!remote.deviceOnline && <OfflineBanner />}

        {/* Mobile: one compact strip; sm+: the full hero cards. */}
        <div className="mb-4 sm:hidden">
          <StatusStrip activity={activity} deviceOnline={remote.deviceOnline} />
        </div>

        <div className="mb-4 hidden gap-4 sm:grid sm:grid-cols-2 lg:grid-cols-3">
          <NowOnScreenCard
            activity={activity}
            apps={remote.apps}
            deviceOnline={remote.deviceOnline}
          />
          <PowerStateCard
            activity={activity}
            deviceOnline={remote.deviceOnline}
            onPowerOptions={() => setPowerOpen(true)}
          />
          <UsageCard
            activity={activity}
            deviceOnline={remote.deviceOnline}
            className="sm:col-span-2 lg:col-span-1"
          />
        </div>

        <div className="rule-gradient mb-4 hidden sm:block" aria-hidden />

        <div className="grid gap-4 lg:grid-cols-[minmax(0,400px)_minmax(0,1fr)] lg:items-start">
          <div className={`mx-auto w-full max-w-md lg:sticky lg:top-24 ${show('remote')}`}>
            <RemotePanel
              disabled={!remote.deviceOnline}
              volume={remote.volume}
              onCommand={handleCommand}
              onMute={handleMute}
              onVolumeChange={handleVolumeChange}
              onPower={() => setPowerOpen(true)}
            />
            <p className="mt-3 hidden items-center justify-center gap-1.5 text-sm text-muted lg:flex">
              <Signal className="h-3 w-3" aria-hidden />
              Every command is relayed end-to-end over an authenticated WebSocket.
            </p>
          </div>

          <div className="min-w-0 space-y-4">
            <div className={show('message')}>
            <NotifyCard
              disabled={!remote.deviceOnline}
              sending={notifySending}
              onSend={handleSendNotification}
              bannerReady={
                (remote.device?.canDrawOverlays ||
                  remote.device?.accessibilityOverlayAvailable) ??
                null
              }
            />
            </div>
            <div className={show('apps')}>
            <AppLauncher
              apps={remote.apps}
              loading={remote.appsLoading}
              disabled={!remote.deviceOnline}
              launchingPackage={launchingPackage}
              runningPackage={activity.foreground?.packageName ?? null}
              onLaunch={(app) => void handleLaunch(app)}
              onRefresh={() => void remote.refreshApps()}
            />
            </div>
            <div className={show('tv')}>
            <UpdateCard
              appVersion={remote.device?.appVersion ?? null}
              deviceOnline={remote.deviceOnline}
            />
            </div>
            <div className={show('tv')}>
            <DeviceInfoCard
              device={remote.device}
              deviceName={remote.deviceName}
              relay={remote.relay}
              deviceOnline={remote.deviceOnline}
              lastCommunication={remote.lastCommunication}
              clients={remote.clients}
            />
            </div>
          </div>
        </div>
      </main>

      <nav className="tabbar lg:hidden" aria-label="Sections">
        {[
          { id: 'remote', label: 'Remote', Icon: Gamepad2 },
          { id: 'message', label: 'Message', Icon: MessageSquare },
          { id: 'apps', label: 'Apps', Icon: LayoutGrid },
          { id: 'tv', label: 'TV info', Icon: Tv },
        ].map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            aria-current={tab === id ? 'page' : undefined}
            onClick={() => {
              setTab(id);
              window.scrollTo({ top: 0 });
            }}
          >
            <Icon className="h-6 w-6" aria-hidden />
            {label}
          </button>
        ))}
      </nav>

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
