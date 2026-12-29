'use client';

import {
  ArrowLeft,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Home,
  Minus,
  Plus,
  Power,
  VolumeX,
} from 'lucide-react';
import type { ActionType, VolumeState } from '@d6/protocol';

interface RemotePanelProps {
  disabled: boolean;
  volume: VolumeState | null;
  onCommand: (action: ActionType) => void;
  onMute: () => void;
  onVolumeChange: (percent: number) => void;
  onPower: () => void;
}

/**
 * The physical-remote centerpiece: a circular D-pad floating inside a gradient
 * halo with fine dial ticks, the volume rail and Home/Back/Power keys below.
 */
export function RemotePanel({
  disabled,
  volume,
  onCommand,
  onMute,
  onVolumeChange,
  onPower,
}: RemotePanelProps) {
  const percent = volume?.percent ?? 0;
  const muted = volume?.muted ?? false;

  return (
    <section className="handset" aria-label="Remote">
      <div className="pad">
        <button type="button" className="key k-up" aria-label="Up" disabled={disabled} onClick={() => onCommand('NAV_UP')}>
          <ChevronUp className="h-9 w-9" aria-hidden />
        </button>
        <button type="button" className="key k-left" aria-label="Left" disabled={disabled} onClick={() => onCommand('NAV_LEFT')}>
          <ChevronLeft className="h-9 w-9" aria-hidden />
        </button>
        <button type="button" className="key k-ok" aria-label="OK" disabled={disabled} onClick={() => onCommand('NAV_OK')}>
          OK
        </button>
        <button type="button" className="key k-right" aria-label="Right" disabled={disabled} onClick={() => onCommand('NAV_RIGHT')}>
          <ChevronRight className="h-9 w-9" aria-hidden />
        </button>
        <button type="button" className="key k-down" aria-label="Down" disabled={disabled} onClick={() => onCommand('NAV_DOWN')}>
          <ChevronDown className="h-9 w-9" aria-hidden />
        </button>
      </div>
      <div className="row">
        <button type="button" className="key key-label " disabled={disabled} onClick={() => onCommand('NAV_BACK')}>
          <ArrowLeft className="h-6 w-6" aria-hidden />
          Back
        </button>
        <button type="button" className="key key-label " disabled={disabled} onClick={() => onCommand('NAV_HOME')}>
          <Home className="h-6 w-6" aria-hidden />
          Home
        </button>
        <button type="button" className="key key-label key-power" onClick={onPower}>
          <Power className="h-6 w-6" aria-hidden />
          Power
        </button>
      </div>
      <div className="vol">
        <span>Volume {volume ? `${percent}%` : ''}{muted ? ' (muted)' : ''}</span>
        <input type="range" min={0} max={100} value={percent} disabled={disabled} aria-label="Volume level"
          onChange={(event) => onVolumeChange(Number(event.target.value))} className="volume-range w-full"
          style={{ '--range-value': `${percent}%` } as React.CSSProperties} />
      </div>
      <div className="row">
        <button type="button" className="key key-label " disabled={disabled} onClick={() => onCommand('VOLUME_DOWN')}>
          <Minus className="h-6 w-6" aria-hidden />
          Quieter
        </button>
        <button type="button" className="key key-label " disabled={disabled} onClick={onMute}>
          <VolumeX className="h-6 w-6" aria-hidden />
          {muted ? 'Unmute' : 'Mute'}
        </button>
        <button type="button" className="key key-label " disabled={disabled} onClick={() => onCommand('VOLUME_UP')}>
          <Plus className="h-6 w-6" aria-hidden />
          Louder
        </button>
      </div>
    </section>
  );
}
