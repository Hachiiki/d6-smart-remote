'use client';

import { useState, type ButtonHTMLAttributes, type ReactNode } from 'react';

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
      className={`remote-btn ${className}`}
      data-variant={variant}
      data-size={size}
      data-shape={shape}
      data-pressed={isPressed || undefined}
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