'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ActionType,
  ActivityState,
  AppInfo,
  ClientSessionsPayload,
  CommandResultPayload,
  DeviceInfo,
  GetStateData,
  VolumeState,
} from '@d6/protocol';
import { RemoteConnection, type RelayState } from '@/lib/remoteConnection';

export type SessionStatus = 'loading' | 'paired' | 'unpaired';

export interface UseRemoteResult {
  session: SessionStatus;
  relay: RelayState;
  deviceOnline: boolean;
  deviceName: string;
  volume: VolumeState | null;
  device: DeviceInfo | null;
  activity: ActivityState | null;
  apps: AppInfo[];
  appsLoading: boolean;
  lastCommunication: number | null;
  error: string | null;
  /** How many browsers are paired/connected to this TV (multi-remote). */
  clients: ClientSessionsPayload | null;
  pair: (code: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  forget: () => Promise<void>;
  send: (
    action: ActionType,
    payload?: Record<string, unknown>,
  ) => Promise<CommandResultPayload>;
  sendNotification: (
    title: string,
    message: string,
  ) => Promise<CommandResultPayload>;
  setVolume: (percent: number) => void;
  refreshApps: () => void;
  refreshState: () => void;
  clearError: () => void;
}

export function useRemote(): UseRemoteResult {
  const [session, setSession] = useState<SessionStatus>('loading');
  const [relay, setRelay] = useState<RelayState>('closed');
  const [deviceOnline, setDeviceOnline] = useState(false);
  const [deviceName, setDeviceName] = useState('D6');
  const [volume, setVolumeState] = useState<VolumeState | null>(null);
  const [device, setDevice] = useState<DeviceInfo | null>(null);
  const [activity, setActivity] = useState<ActivityState | null>(null);
  const [apps, setApps] = useState<AppInfo[]>([]);
  const [appsLoading, setAppsLoading] = useState(false);
  const [lastCommunication, setLastCommunication] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [clients, setClients] = useState<ClientSessionsPayload | null>(null);

  const connectionRef = useRef<RemoteConnection | null>(null);
  const stoppedRef = useRef(false);
  const appsLoadingRef = useRef(false);
  const volumeTimerRef = useRef<number | null>(null);
  const sendRef = useRef<
    (action: ActionType, payload?: Record<string, unknown>) => Promise<CommandResultPayload>
  >(async () => {
    throw new Error('Remote is not ready');
  });

  const syncSession = useCallback(async (initial = false): Promise<boolean> => {
    try {
      const response = await fetch('/api/session', { cache: 'no-store' });
      const data = (await response.json()) as {
        paired?: boolean;
        device?: { deviceName?: string };
      };
      if (!data.paired) {
        setSession('unpaired');
        return false;
      }
      if (data.device?.deviceName) setDeviceName(data.device.deviceName);
      setSession('paired');
      return true;
    } catch {
      if (initial) setSession('unpaired');
      return !initial;
    }
  }, []);

  const refreshState = useCallback(async () => {
    const connection = connectionRef.current;
    if (!connection?.isOpen) return;
    try {
      const result = await connection.command('GET_STATE');
      if (result.success && result.data) {
        const data = result.data as unknown as GetStateData;
        if (data.volume) setVolumeState(data.volume);
        if (data.device) setDevice(data.device);
        if (data.activity) setActivity(data.activity);
        if (typeof data.connection?.lastCommunicationAt === 'number') {
          setLastCommunication(data.connection.lastCommunicationAt);
        }
      }
    } catch {
      // The connection indicator already tells the user that the TV is offline.
    }
  }, []);

  const refreshApps = useCallback(async () => {
    const connection = connectionRef.current;
    if (!connection?.isOpen || appsLoadingRef.current) return;
    appsLoadingRef.current = true;
    setAppsLoading(true);
    try {
      const result = await connection.command('GET_APPS');
      if (result.success && result.data?.apps) {
        setApps(result.data.apps as unknown as AppInfo[]);
      }
    } catch {
      // Keep the last known list.
    } finally {
      appsLoadingRef.current = false;
      setAppsLoading(false);
    }
  }, []);

  const send = useCallback(
    async (
      action: ActionType,
      payload: Record<string, unknown> = {},
    ): Promise<CommandResultPayload> => {
      const connection = connectionRef.current;
      if (!connection?.isOpen) throw new Error('Not connected to the relay');
      const result = await connection.command(action, payload);
      if (result.success && result.data?.volume) {
        setVolumeState(result.data.volume as unknown as VolumeState);
      }
      return result;
    },
    [],
  );

  const sendNotification = useCallback(
    (title: string, message: string) => send('SHOW_NOTIFICATION', { title, message }),
    [send],
  );

  useEffect(() => {
    sendRef.current = send;
  }, [send]);

  const logout = useCallback(async () => {
    connectionRef.current?.close();
    connectionRef.current = null;
    await fetch('/api/logout', { method: 'POST' }).catch(() => {});
    setSession('unpaired');
    setRelay('closed');
    setDeviceOnline(false);
    setVolumeState(null);
    setDevice(null);
    setActivity(null);
    setApps([]);
    setLastCommunication(null);
    setClients(null);
  }, []);

  const connect = useCallback(() => {
    if (stoppedRef.current) return;
    connectionRef.current?.close();

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${protocol}//${window.location.host}/ws/client`;
    const connection = new RemoteConnection(url, {
      onOpen: () => {
        setRelay('open');
        void refreshState();
        void refreshApps();
      },
      onClose: async (event) => {
        setRelay('closed');
        if (event.code === 1008) {
          await logout();
          return;
        }
        const paired = await syncSession();
        if (!paired) connection.close();
      },
      onStatus: (payload) => {
        setDeviceOnline(payload.online);
        if (payload.deviceName) setDeviceName(payload.deviceName);
        if (payload.clients) setClients(payload.clients);
        if (payload.online) void refreshState();
      },
      onState: (payload) => {
        setVolumeState(payload.volume);
        if (payload.activity) setActivity(payload.activity);
        if (typeof payload.connection?.lastCommunicationAt === 'number') {
          setLastCommunication(payload.connection.lastCommunicationAt);
        }
      },
      onError: (payload) => setError(payload.message),
    });
    connectionRef.current = connection;
    setRelay('connecting');
    connection.connect();
  }, [logout, refreshApps, refreshState, syncSession]);

  const pair = useCallback(
    async (code: string) => {
      const response = await fetch('/api/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        device?: { deviceName?: string };
        error?: { message?: string };
      };
      if (!response.ok) {
        return { ok: false as const, error: data.error?.message ?? 'Pairing failed' };
      }
      if (data.device?.deviceName) setDeviceName(data.device.deviceName);
      setSession('paired');
      connect();
      return { ok: true as const };
    },
    [connect],
  );

  const forget = useCallback(async () => {
    await logout();
  }, [logout]);

  const setVolume = useCallback((percent: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(percent)));
    setVolumeState((previous) => {
      if (!previous) {
        return { level: 0, max: 100, percent: clamped, muted: clamped === 0 };
      }
      const level = previous.max > 0 ? Math.round((clamped / 100) * previous.max) : 0;
      return {
        ...previous,
        level,
        percent: clamped,
        muted: clamped === 0 ? previous.muted : false,
      };
    });

    if (volumeTimerRef.current !== null) window.clearTimeout(volumeTimerRef.current);
    volumeTimerRef.current = window.setTimeout(() => {
      volumeTimerRef.current = null;
      void sendRef.current('SET_VOLUME', { percent: clamped }).catch(() => {});
    }, 140);
  }, []);

  const clearError = useCallback(() => setError(null), []);

  useEffect(() => {
    stoppedRef.current = false;
    let active = true;
    void (async () => {
      const paired = await syncSession(true);
      if (active && paired) connect();
    })();
    return () => {
      active = false;
      stoppedRef.current = true;
      connectionRef.current?.close();
      connectionRef.current = null;
      if (volumeTimerRef.current !== null) window.clearTimeout(volumeTimerRef.current);
    };
  }, [connect, syncSession]);

  return {
    session,
    relay,
    deviceOnline,
    deviceName,
    volume,
    device,
    activity,
    apps,
    appsLoading,
    lastCommunication,
    error,
    clients,
    pair,
    forget,
    send,
    sendNotification,
    setVolume,
    refreshApps,
    refreshState,
    clearError,
  };
}
