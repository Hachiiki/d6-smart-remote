'use client';

import { useEffect, useState } from 'react';
import type { DeviceInfo } from '@d6/protocol';
import type { RelayState } from '@/lib/remoteConnection';
import { formatRelativeTime, shortId } from '@/lib/format';
import { Panel } from './Panel';

function Row({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-line/60 py-2.5 last:border-b-0 last:pb-0">
      <dt className="shrink-0 text-xs uppercase tracking-wider text-muted">{label}</dt>
      <dd className={`min-w-0 text-right text-sm text-fg ${mono ? 'font-mono text-xs' : ''}`}>
        {value}
      </dd>
    </div>
  );
}

interface DeviceInfoCardProps {
  device: DeviceInfo | null;
  deviceName: string;
  relay: RelayState;
  deviceOnline: boolean;
  lastCommunication: number | null;
}

export function DeviceInfoCard({
  device,
  deviceName,
  relay,
  deviceOnline,
  lastCommunication,
}: DeviceInfoCardProps) {
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  const relayLabel =
    relay === 'open' ? 'Connected' : relay === 'connecting' ? 'Connecting…' : 'Reconnecting…';

  return (
    <Panel title="Device">
      <dl>
        <Row label="Device" value={device?.model ?? deviceName} />
        <Row
          label="Android"
          value={device ? `${device.androidVersion} (API ${device.sdkInt})` : '—'}
        />
        <Row label="App version" value={device?.appVersion ?? '—'} />
        <Row label="Protocol" value={device ? `v${device.protocolVersion}` : '—'} />
        <Row label="Device ID" value={shortId(device?.deviceId ?? '')} mono />
        <Row label="Pairing" value="Paired to this browser" />
        <Row label="Relay" value={relayLabel} />
        <Row
          label="D6 status"
          value={deviceOnline ? 'Online' : 'Offline'}
        />
        <Row
          label="Last communication"
          value={formatRelativeTime(lastCommunication, now)}
        />
      </dl>
    </Panel>
  );
}
