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
  onPower: () => void;
}

export function RemotePanel({
  disabled,
  volume,
  onCommand,
  onMute,
  onPower,
}: RemotePanelProps) {
  const percent = volume?.percent ?? 0;
  const muted = volume?.muted ?? false;

  return (
    <Panel
      title="Remote"
      action={
        <span className="text-xs text-muted">
          {muted ? 'Muted' : `${percent}%`}
        </span>
      }
    >
      <div className="remote-glow rounded-[2rem] p-4 sm:p-5">
        <div className="mx-auto grid w-[252px] grid-cols-3 gap-2 sm:w-[288px] sm:gap-3">
          <span />
          <RemoteButton
            icon={<ChevronUp className="h-7 w-7" />}
            label="Navigate up"
            showLabel={false}
            size="lg"
            shape="circle"
            className="mx-auto h-16 w-16 !px-0 sm:h-[72px] sm:w-[72px]"
            disabled={disabled}
            onClick={() => onCommand('NAV_UP')}
          />
          <span />

          <RemoteButton
            icon={<ChevronLeft className="h-7 w-7" />}
            label="Navigate left"
            showLabel={false}
            size="lg"
            shape="circle"
            className="mx-auto h-16 w-16 !px-0 sm:h-[72px] sm:w-[72px]"
            disabled={disabled}
            onClick={() => onCommand('NAV_LEFT')}
          />
          <RemoteButton
            label="OK"
            showLabel={false}
            variant="accent"
            size="lg"
            shape="circle"
            className="mx-auto h-16 w-16 !px-0 text-base font-bold sm:h-[72px] sm:w-[72px]"
            disabled={disabled}
            onClick={() => onCommand('NAV_OK')}
          >
            OK
          </RemoteButton>
          <RemoteButton
            icon={<ChevronRight className="h-7 w-7" />}
            label="Navigate right"
            showLabel={false}
            size="lg"
            shape="circle"
            className="mx-auto h-16 w-16 !px-0 sm:h-[72px] sm:w-[72px]"
            disabled={disabled}
            onClick={() => onCommand('NAV_RIGHT')}
          />

          <span />
          <RemoteButton
            icon={<ChevronDown className="h-7 w-7" />}
            label="Navigate down"
            showLabel={false}
            size="lg"
            shape="circle"
            className="mx-auto h-16 w-16 !px-0 sm:h-[72px] sm:w-[72px]"
            disabled={disabled}
            onClick={() => onCommand('NAV_DOWN')}
          />
          <span />
        </div>
      </div>

      <div className="mt-4 grid grid-cols-3 gap-2">
        <RemoteButton
          icon={<Home className="h-5 w-5" />}
          size="md"
          className="w-full"
          disabled={disabled}
          onClick={() => onCommand('NAV_HOME')}
        >
          Home
        </RemoteButton>
        <RemoteButton
          icon={<ArrowLeft className="h-5 w-5" />}
          size="md"
          className="w-full"
          disabled={disabled}
          onClick={() => onCommand('NAV_BACK')}
        >
          Back
        </RemoteButton>
        <RemoteButton
          icon={<Power className="h-5 w-5" />}
          size="md"
          variant="ghost"
          className="w-full"
          onClick={onPower}
        >
          Power
        </RemoteButton>
      </div>

      <div className="mt-3 grid grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-2 rounded-2xl border border-line bg-panel-2 p-2">
        <RemoteButton
          icon={<Minus className="h-5 w-5" />}
          label="Volume down"
          showLabel={false}
          size="sm"
          disabled={disabled}
          onClick={() => onCommand('VOLUME_DOWN')}
        />
        <div className="min-w-0 text-center">
          <div className="text-xl font-semibold tabular-nums">{percent}%</div>
          <div className="text-[10px] uppercase tracking-[0.18em] text-muted">
            Volume
          </div>
        </div>
        <RemoteButton
          icon={<Plus className="h-5 w-5" />}
          label="Volume up"
          showLabel={false}
          size="sm"
          disabled={disabled}
          onClick={() => onCommand('VOLUME_UP')}
        />
        <RemoteButton
          icon={muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
          label={muted ? 'Unmute' : 'Mute'}
          showLabel={false}
          size="sm"
          variant={muted ? 'accent' : 'default'}
          pressed={muted}
          disabled={disabled}
          onClick={onMute}
        />
      </div>

      <p className="mt-4 text-center text-[11px] leading-relaxed text-muted">
        Keyboard: arrows · Enter · Esc · H · M · + / −
      </p>
    </Panel>
  );
}
