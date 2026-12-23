import type { ReactNode } from 'react';

/**
 * The glass card every dashboard section sits in. `action` renders on the
 * right of the eyebrow heading, `badge` on the left.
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
    <section className={`glass rounded-3xl p-4 sm:p-5 ${className}`}>
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          {icon ? <span className="shrink-0 text-accent">{icon}</span> : null}
          <h2 className="truncate text-[11px] font-semibold uppercase tracking-[0.22em] text-muted">
            {title}
          </h2>
        </div>
        {action}
      </div>
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}
