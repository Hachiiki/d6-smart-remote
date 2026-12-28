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
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { ActionType, VolumeState } from '@d6/protocol';
import { Panel } from './Panel';
import { RemoteButton } from './RemoteButton';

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

  const dpadClass = (label: string) =>
    `dpad-button absolute flex h-14 w-14 items-center justify-center rounded-full text-fg disabled:opacity-40 disabled:pointer-events-none ${label}`;

  return (
    <Panel title="Remote" icon={<Power className="h-3.5 w-3.5" aria-hidden />}>
      <div className="flex justify-center py-5">
        {/* Gradient halo ring with dial ticks and the D-pad floating inside. */}
        <div className="relative h-[252px] w-[252px] min-[380px]:h-[276px] min-[380px]:w-[276px] sm:h-[296px] sm:w-[296px]">
          <div className="dpad-ticks absolute -inset-4 rounded-full" aria-hidden />
          <div className="dpad-ring absolute inset-0 rounded-full" />
          <div className="absolute inset-3 rounded-full bg-ink/80 shadow-[inset_0_0_40px_rgba(4,6,11,0.9)]" />

          <button
            type="button"
            aria-label="Navigate up"
            disabled={disabled}
            onClick={() => onCommand('NAV_UP')}
            className={`${dpadClass('left-1/2 top-2.5 -translate-x-1/2')}`}
          >
            <ChevronUp className="h-7 w-7" />
          </button>
          <button
            type="button"
            aria-label="Navigate left"
            disabled={disabled}
            onClick={() => onCommand('NAV_LEFT')}
            className={`${dpadClass('left-2.5 top-1/2 -translate-y-1/2')}`}
          >
            <ChevronLeft className="h-7 w-7" />
          </button>
          <button
            type="button"
            aria-label="Navigate right"
            disabled={disabled}
            onClick={() => onCommand('NAV_RIGHT')}
            className={`${dpadClass('right-2.5 top-1/2 -translate-y-1/2')}`}
          >
            <ChevronRight className="h-7 w-7" />
          </button>
          <button
            type="button"
            aria-label="Navigate down"
            disabled={disabled}
            onClick={() => onCommand('NAV_DOWN')}
            className={`${dpadClass('bottom-2.5 left-1/2 -translate-x-1/2')}`}
          >
            <ChevronDown className="h-7 w-7" />
          </button>

          <button
            type="button"
            aria-label="OK, select the focused item"
            disabled={disabled}
            onClick={() => onCommand('NAV_OK')}
            className="dpad-ok absolute left-1/2 top-1/2 flex h-[82px] w-[82px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full text-lg font-bold tracking-wide disabled:opacity-40 disabled:pointer-events-none min-[380px]:h-[86px] min-[380px]:w-[86px]"
          >
            OK
          </button>
        </div>
      </div>

      <div className="mt-5 grid grid-cols-3 gap-2">
        <RemoteButton
          icon={<Home className="h-5 w-5" />}
          size="sm"
          className="w-full"
          disabled={disabled}
          onClick={() => onCommand('NAV_HOME')}
        >
          Home
        </RemoteButton>
        <RemoteButton
          icon={<ArrowLeft className="h-5 w-5" />}
          size="sm"
          className="w-full"
          disabled={disabled}
          onClick={() => onCommand('NAV_BACK')}
        >
          Back
        </RemoteButton>
        <RemoteButton
          icon={<Power className="h-5 w-5" />}
          size="sm"
          variant="ghost"
          className="w-full"
          onClick={onPower}
        >
          Power
        </RemoteButton>
      </div>

      <div className="mt-3 rounded-2xl border border-line/80 bg-ink/50 p-3 backdrop-blur">
        <div className="flex items-center gap-2">
          <RemoteButton
            icon={<Minus className="h-4 w-4" />}
            label="Volume down"
            showLabel={false}
            size="sm"
            shape="circle"
            className="!h-10 !w-10 !px-0"
            disabled={disabled}
            onClick={() => onCommand('VOLUME_DOWN')}
          />
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={percent}
            onChange={(event) => onVolumeChange(Number(event.target.value))}
            className="volume-range flex-1"
            style={{ '--range-value': `${percent}%` } as React.CSSProperties}
            aria-label="Volume level"
            aria-valuetext={`${percent} percent${muted ? ', muted' : ''}`}
            disabled={disabled}
          />
          <RemoteButton
            icon={<Plus className="h-4 w-4" />}
            label="Volume up"
            showLabel={false}
            size="sm"
            shape="circle"
            className="!h-10 !w-10 !px-0"
            disabled={disabled}
            onClick={() => onCommand('VOLUME_UP')}
          />
          <RemoteButton
            icon={
              muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />
            }
            label={muted ? 'Unmute' : 'Mute'}
            showLabel={false}
            size="sm"
            shape="circle"
            variant={muted ? 'accent' : 'default'}
            pressed={muted}
            className="!h-10 !w-10 !px-0"
            disabled={disabled}
            onClick={onMute}
          />
        </div>
        <div className="mt-2 flex items-center justify-between text-[11px] text-muted">
          <span className="uppercase tracking-[0.18em]">Volume</span>
          <span className="stat-value">
            {volume ? `${volume.level} / ${volume.max}` : '—'}
          </span>
          <span className="stat-value font-semibold text-accent">{percent}%</span>
        </div>
      </div>

      <p className="mt-4 hidden text-center text-[11px] leading-relaxed text-muted sm:block">
        Keyboard: arrows · Enter · Esc · H · M · + / −
      </p>
    </Panel>
  );
}
