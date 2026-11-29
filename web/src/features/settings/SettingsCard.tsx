import type { ReactNode } from "react";

export function SettingsCard({ title, description, actions, children }: { title: string; description?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="card-surface p-5 md:p-6" aria-label={title}>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-title text-ink-1">{title}</h2>
          {description ? <p className="mt-1 max-w-[68ch] text-base text-ink-3">{description}</p> : null}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}
