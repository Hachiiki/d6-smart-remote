'use client';

import { Cpu, Smartphone, Tv, Users } from 'lucide-react';
import type { ClientSessionsPayload, DeviceInfo } from '@d6/protocol';
import type { RelayState } from '@/lib/remoteConnection';
import { formatRelativeTime, shortId } from '@/lib/format';
import { useNow } from '@/hooks/useNow';
import { Panel } from './Panel';

interface DeviceInfoCardProps {
  device: DeviceInfo | null;
  deviceName: string;
  relay: RelayState;
  deviceOnline: boolean;
  lastCommunication: number | null;
  clients: ClientSessionsPayload | null;
}

function Chip({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-line/60 bg-ink/40 px-3 py-2">
      <dt className="text-[9px] uppercase tracking-[0.16em] text-muted">{label}</dt>
      <dd className="mt-0.5 truncate text-xs font-medium text-fg/90" title={value}>
        {value}
      </dd>
    </div>
  );
}

export function DeviceInfoCard({
  device,
  deviceName,
  relay,
  deviceOnline,
  lastCommunication,
  clients,
}: DeviceInfoCardProps) {
  const now = useNow(5_000);

  const relayLabel =
    relay === 'open' ? 'Connected' : relay === 'connecting' ? 'Connecting…' : 'Reconnecting…';

  return (
    <Panel
      title="Device"
      icon={<Tv className="h-3.5 w-3.5" aria-hidden />}
      action={
        <span className="inline-flex items-center gap-1.5 text-[11px] text-muted">
          <Cpu className="h-3 w-3" aria-hidden />
          {device ? `Android ${device.androidVersion} · API ${device.sdkInt}` : '—'}
        </span>
      }
    >
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Chip label="Device" value={device?.model ?? deviceName} />
        <Chip label="App version" value={device?.appVersion ?? '—'} />
        <Chip label="Protocol" value={device ? `v${device.protocolVersion}` : '—'} />
        <Chip label="Device ID" value={shortId(device?.deviceId ?? '')} />
        <Chip label="Relay" value={relayLabel} />
        <Chip label="D6 status" value={deviceOnline ? 'Online' : 'Offline'} />
      </dl>

      <div className="mt-3 rounded-2xl border border-accent/20 bg-accent-soft/40 p-3.5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2 text-xs font-semibold text-fg">
            <Users className="h-4 w-4 shrink-0 text-accent" aria-hidden />
            Paired remotes
          </div>
          <div className="stat-value shrink-0 text-sm font-bold text-accent">
            {clients ? `${clients.paired} / ${clients.max}` : '—'}
          </div>
        </div>
        <div className="mt-2.5 flex items-center gap-1" aria-hidden>
          {Array.from({ length: clients?.max ?? 3 }).map((_, index) => {
            const active = clients ? index < clients.connected : false;
            const paired = clients ? index < clients.paired : false;
            return (
              <span
                key={index}
                className={`h-1.5 flex-1 rounded-full ${
                  active
                    ? 'bg-accent shadow-[0_0_10px_rgba(69,200,255,0.7)]'
                    : paired
                      ? 'bg-accent/40'
                      : 'bg-line'
                }`}
              />
            );
          })}
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-muted">
          {clients
            ? clients.paired >= clients.max
              ? 'All remote slots are in use. To free one, open this dashboard on that browser and log out — or reset pairing on the TV.'
              : `This TV accepts up to ${clients.max} paired browsers. Ask for a new code on the TV (New code) to add another phone or laptop.`
            : 'Waiting for the relay to report the remote count…'}
        </p>
      </div>

      <p className="mt-3 flex items-center gap-1.5 text-[11px] text-muted">
        <Smartphone className="h-3 w-3 shrink-0" aria-hidden />
        Last communication with the D6: {formatRelativeTime(lastCommunication, now)}.
      </p>
    </Panel>
  );
}
