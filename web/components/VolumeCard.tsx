'use client';

import { Minus, Plus, Volume2, VolumeX } from 'lucide-react';
import type { VolumeState } from '@d6/protocol';
import { Panel } from './Panel';
import { RemoteButton } from './RemoteButton';

interface VolumeCardProps {
  volume: VolumeState | null;
  disabled: boolean;
  onChange: (percent: number) => void;
  onStep: (action: 'VOLUME_UP' | 'VOLUME_DOWN') => void;
  onMute: () => void;
}

export function VolumeCard({
  volume,
  disabled,
  onChange,
  onStep,
  onMute,
}: VolumeCardProps) {
  const percent = volume?.percent ?? 0;
  const muted = volume?.muted ?? false;

  return (
    <Panel
      title="Volume"
      action={
        <span className="text-xs tabular-nums text-muted">
          {volume ? `${volume.level} / ${volume.max}` : 'Waiting for the D6'}
        </span>
      }
    >
      <div className="flex items-center gap-3">
        <RemoteButton
          icon={<Minus className="h-5 w-5" />}
          label="Volume down"
          showLabel={false}
          size="sm"
          disabled={disabled}
          onClick={() => onStep('VOLUME_DOWN')}
        />
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={percent}
          onChange={(event) => onChange(Number(event.target.value))}
          className="volume-range flex-1"
          style={{ '--range-value': `${percent}%` } as React.CSSProperties}
          aria-label="Volume level"
          aria-valuetext={`${percent} percent${muted ? ', muted' : ''}`}
          disabled={disabled}
        />
        <RemoteButton
          icon={<Plus className="h-5 w-5" />}
          label="Volume up"
          showLabel={false}
          size="sm"
          disabled={disabled}
          onClick={() => onStep('VOLUME_UP')}
        />
      </div>

      <div className="mt-4 flex items-center justify-between gap-3">
        <RemoteButton
          icon={muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
          size="sm"
          variant={muted ? 'accent' : 'default'}
          pressed={muted}
          disabled={disabled}
          onClick={onMute}
        >
          {muted ? 'Unmute' : 'Mute'}
        </RemoteButton>
        <span className="text-right text-xs leading-relaxed text-muted">
          Media stream volume
          <br />
          {muted ? 'Audio is muted' : `${percent}% of the D6 maximum`}
        </span>
      </div>
    </Panel>
  );
}
