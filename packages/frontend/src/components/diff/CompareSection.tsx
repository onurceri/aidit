import type { ReactNode } from 'react';

interface CompareSectionProps {
  title: string;
  count: number;
  action?: ReactNode;
  children?: ReactNode;
}

/** A titled group of servers that share the same status. */
export function CompareSection({ title, count, action, children }: CompareSectionProps) {
  return (
    <section>
      <div className="mb-2 flex min-h-7 items-center justify-between gap-3">
        <h2 className="heading-section">
          {title} <span className="ml-1 font-normal tabular-nums text-fg-2">{count}</span>
        </h2>
        {action}
      </div>
      {children ? (
        <div className="card divide-y divide-border overflow-hidden">{children}</div>
      ) : null}
    </section>
  );
}
