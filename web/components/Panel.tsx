import type { ReactNode } from 'react';

/**
 * The glass card every dashboard section sits in. `action` renders on the
 * right of the eyebrow heading, `icon` chips the title, and the top edge
 * carries a gradient hairline for a premium console feel.
 */
export function Panel({
  title,
  icon,
  action,
  children,
  className = '',
  bodyClassName = '',
}: {
  title: string;
  icon?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={`glass panel-sheen flex flex-col rounded-3xl p-4 sm:p-5 ${className}`}>
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          {icon ? (
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-accent/25 bg-accent-soft/60 text-accent">
              {icon}
            </span>
          ) : null}
          <h2 className="truncate text-[11px] font-semibold uppercase tracking-[0.22em] text-muted">
            {title}
          </h2>
        </div>
        {action}
      </div>
      <div className={`flex-1 ${bodyClassName}`}>{children}</div>
    </section>
  );
}
