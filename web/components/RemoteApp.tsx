'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  History as HistoryIcon,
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
import { ThemeToggle } from './ThemeToggle';
import type { ActionType, AppInfo } from '@d6/protocol';
import { useRemote } from '@/hooks/useRemote';
import { useNow } from '@/hooks/useNow';
import { liveActivity } from '@/lib/activity';
import { errorMessage, errorFromUnknown } from '@/lib/errors';
import { AppLauncher } from './AppLauncher';
import { DeviceInfoCard } from './DeviceInfoCard';
import { HistoryCard } from './HistoryCard';
import { NotifyCard } from './NotifyCard';
import { PairingScreen } from './PairingScreen';
import { PowerSheet } from './PowerSheet';
import { RemotePanel } from './RemotePanel';
import { StatusPill } from './StatusPill';
import { TvScreen } from './TvScreen';
import { Toasts, type Toast } from './Toasts';
import { UpdateCard } from './UpdateCard';

function OfflineBanner() {
  return (
    <div className="glass mb-4 flex items-start gap-3 rounded-2xl border-warn/30 p-4">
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
          void remote.refreshHistory();
        } else {
          pushToast(errorMessage(result), 'bad');
        }
      } catch (error) {
        pushToast(errorFromUnknown(error), 'bad');
      } finally {
        setNotifySending(false);
      }
    },
    [notifySending, pushToast, remote.refreshHistory, remote.sendNotification],
  );

  /** Clear-history wrapper: toasts the honest outcome either way. */
  const handleClearHistory = useCallback(async () => {
    const result = await remote.clearHistory();
    if (!result) {
      pushToast('Could not clear history — is the D6 online?', 'bad');
      return { ok: false, message: 'offline' };
    }
    if (result.success) {
      pushToast('Message history cleared on the D6', 'good');
      return { ok: true, message: 'cleared' };
    }
    pushToast(errorMessage(result), 'bad');
    return { ok: false, message: result.message };
  }, [pushToast, remote.clearHistory]);

  const [tab, setTab] = useState('remote');

  const handleWake = useCallback(() => {
    setPowerOpen(false);
    void run('WAKE', undefined, 'Wake signal sent to the D6');
  }, [run]);

  /**
   * Opens Android's power menu on the D6 (accessibility global action). The
   * sheet closes on purpose: nothing is shut down yet, and the user needs
   * the D-pad (or keyboard arrows) back to pick an option in the TV menu.
   */
  const handleOpenPowerMenu = useCallback(() => {
    setPowerOpen(false);
    void run(
      'OPEN_POWER_MENU',
      undefined,
      'Power menu opened — pick an option on the TV screen',
    );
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
          <div className="glow-breathe relative flex h-16 w-16 items-center justify-center rounded-3xl border border-accent/30 bg-accent-soft">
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

  const status =
    remote.relay === 'open'
      ? remote.deviceOnline
        ? { label: 'D6 online', tone: 'good' as const }
        : { label: 'D6 offline', tone: 'bad' as const }
      : remote.relay === 'connecting'
        ? { label: 'Connecting…', tone: 'warn' as const }
        : { label: 'Reconnecting…', tone: 'warn' as const };

  const tabs = [
    { id: 'remote', label: 'Remote', Icon: Gamepad2 },
    { id: 'message', label: 'Message', Icon: MessageSquare },
    { id: 'history', label: 'History', Icon: HistoryIcon },
    { id: 'apps', label: 'Apps', Icon: LayoutGrid },
    { id: 'tv', label: 'TV info', Icon: Tv },
  ];

  return (
    <div className="shell">
      <header className="top">
        <div className="brand">
          <strong>D6 Remote</strong>
          <StatusPill tone={status.tone} pulse={remote.relay === 'open'}>{status.label}</StatusPill>
        </div>
        <nav aria-label="Sections">
          {tabs.map(({ id, label, Icon }) => (
            <button key={id} type="button" aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}>
              <Icon className="h-6 w-6" aria-hidden />
              {label}
            </button>
          ))}
        </nav>
        <div className="top-actions">
          <ThemeToggle />
          <button type="button" className="forget" onClick={() => void handleForget()}>
            <LogOut className="h-5 w-5" aria-hidden />
            <span>Forget browser</span>
          </button>
        </div>
      </header>

      <main className="page">
        <h1 className={tab === 'remote' ? 'sr-only' : undefined}>{tabs.find((item) => item.id === tab)?.label}</h1>

        {tab === 'remote' && (
          <div className="home">
            <TvScreen activity={activity} online={remote.deviceOnline} onPower={() => setPowerOpen(true)} />
            <RemotePanel
              disabled={!remote.deviceOnline}
              volume={remote.volume}
              onCommand={handleCommand}
              onMute={handleMute}
              onVolumeChange={handleVolumeChange}
              onPower={() => setPowerOpen(true)}
            />
          </div>
        )}
        <div hidden={tab !== 'message'}>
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
        <div hidden={tab !== 'history'}>
          <HistoryCard
            entries={remote.history}
            loading={remote.historyLoading}
            disabled={!remote.deviceOnline}
            now={now}
            onRefresh={() => void remote.refreshHistory()}
            onClear={handleClearHistory}
          />
        </div>
        {tab === 'apps' && (
          <AppLauncher
            apps={remote.apps}
            loading={remote.appsLoading}
            disabled={!remote.deviceOnline}
            launchingPackage={launchingPackage}
            runningPackage={activity.foreground?.packageName ?? null}
            onLaunch={(app) => void handleLaunch(app)}
            onRefresh={() => void remote.refreshApps()}
          />
        )}
        {tab === 'tv' && (
          <div className="duo">
            <DeviceInfoCard
              device={remote.device}
              deviceName={remote.deviceName}
              relay={remote.relay}
              deviceOnline={remote.deviceOnline}
              lastCommunication={remote.lastCommunication}
              clients={remote.clients}
            />
            <UpdateCard
              appVersion={remote.device?.appVersion ?? null}
              deviceOnline={remote.deviceOnline}
            />
          </div>
        )}
      </main>

      <PowerSheet
        open={powerOpen}
        disabled={!remote.deviceOnline}
        onClose={() => setPowerOpen(false)}
        onWake={handleWake}
        onOpenPowerMenu={handleOpenPowerMenu}
      />
      <Toasts toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
