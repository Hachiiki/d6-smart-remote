'use client';

import {
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
} from 'react';

type Variant = 'default' | 'accent' | 'ghost' | 'danger';
type Size = 'sm' | 'md' | 'lg';
type Shape = 'rounded' | 'circle';

interface RemoteButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon?: ReactNode;
  label?: string;
  showLabel?: boolean;
  variant?: Variant;
  size?: Size;
  shape?: Shape;
  pressed?: boolean;
}

const VARIANT_CLASSES: Record<Variant, string> = {
  default:
    'border-line bg-panel-2 text-fg hover:border-accent/50 hover:bg-[#1a2531]',
  accent: 'border-accent/70 bg-accent text-ink hover:bg-[#6fd3ff]',
  ghost: 'border-transparent bg-transparent text-muted hover:bg-panel-2 hover:text-fg',
  danger: 'border-bad/40 bg-bad/10 text-bad hover:bg-bad/20',
};

const SIZE_CLASSES: Record<Size, string> = {
  sm: 'h-11 px-3 text-sm',
  md: 'h-14 px-5 text-base',
  lg: 'h-16 px-6 text-lg',
};

export function RemoteButton({
  icon,
  label,
  showLabel = true,
  variant = 'default',
  size = 'md',
  shape = 'rounded',
  pressed,
  className = '',
  children,
  onPointerDown,
  onPointerUp,
  onPointerLeave,
  onPointerCancel,
  ...rest
}: RemoteButtonProps) {
  const [locallyPressed, setLocallyPressed] = useState(false);
  const isPressed = pressed ?? locallyPressed;

  return (
    <button
      type="button"
      data-pressed={isPressed ? 'true' : 'false'}
      aria-label={showLabel ? undefined : label}
      aria-pressed={pressed === undefined ? undefined : pressed}
      className={[
        'relative inline-flex select-none items-center justify-center gap-2 border font-medium transition duration-150',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
        'disabled:pointer-events-none disabled:opacity-40',
        'active:scale-[0.97] data-[pressed=true]:scale-[0.96]',
        'data-[pressed=true]:border-accent data-[pressed=true]:shadow-[0_0_0_4px_rgba(56,189,248,0.12)]',
        shape === 'circle' ? 'rounded-full' : 'rounded-2xl',
        VARIANT_CLASSES[variant],
        SIZE_CLASSES[size],
        className,
      ].join(' ')}
      onPointerDown={(event) => {
        setLocallyPressed(true);
        onPointerDown?.(event);
      }}
      onPointerUp={(event) => {
        setLocallyPressed(false);
        onPointerUp?.(event);
      }}
      onPointerLeave={(event) => {
        setLocallyPressed(false);
        onPointerLeave?.(event);
      }}
      onPointerCancel={(event) => {
        setLocallyPressed(false);
        onPointerCancel?.(event);
      }}
      {...rest}
    >
      {icon}
      {showLabel && (children ?? label)}
    </button>
  );
}
