'use client';

import { Cpu, Tv } from 'lucide-react';
import type { DeviceInfo } from '@d6/protocol';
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
      <p className="mt-3 text-[11px] text-muted">
        Last communication with the D6: {formatRelativeTime(lastCommunication, now)}.
      </p>
    </Panel>
  );
}
