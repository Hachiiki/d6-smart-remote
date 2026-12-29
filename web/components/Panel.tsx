import type { ReactNode } from 'react';

/**
 * The glass card every dashboard section sits in. `action` renders on the
 * right of the eyebrow heading, `icon` chips the title, and the top edge
 * carries a gradient hairline for a premium console feel.
 */
export function Panel({
  title,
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
    <section className={`glass panel-sheen flex flex-col rounded-2xl p-4 sm:p-5 ${className}`}>
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          
          <h2 className="break-words text-lg font-semibold text-fg">
            {title}
          </h2>
        </div>
        {action}
      </div>
      <div className={`flex-1 ${bodyClassName}`}>{children}</div>
    </section>
  );
}
