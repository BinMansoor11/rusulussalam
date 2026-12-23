import type { ReactNode } from "react";

export function Card({ children, className, id }: { children: ReactNode; className?: string; id?: string }) {
  return <section id={id} className={`panel ${className ?? ""}`}>{children}</section>;
}

export function PageHeading({ title, description, actions }: {
  title: string; description?: ReactNode; actions?: ReactNode;
}) {
  return (
    <div className="workspace-heading">
      <div className="min-w-0">
        <h1 className="display-heading text-2xl text-foreground sm:text-3xl">{title}</h1>
        {description && <div className="mt-3 max-w-prose text-sm leading-relaxed text-muted sm:text-base">{description}</div>}
      </div>
      {actions}
    </div>
  );
}

export function StatusPill({ children, tone }: { children: ReactNode; tone?: "positive" | "attention" | "danger" }) {
  return <span className="status-pill" data-tone={tone}>{children}</span>;
}

export function Notice({ children, error = false, className }: { children: ReactNode; error?: boolean; className?: string }) {
  return <p className={`notice ${className ?? ""}`} role={error ? "alert" : "status"}>{children}</p>;
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <p className="empty-state">{children}</p>;
}

export function FieldLabel({ children, label, id }: { children: ReactNode; label: string; id?: string }) {
  return <label htmlFor={id} className="block min-w-0 text-sm font-semibold">{label}{children}</label>;
}

export function Confirmation({ name, children }: { name: string; children: ReactNode }) {
  return (
    <label className="confirmation">
      <input type="checkbox" name={name} required className="mt-0.5 size-5 shrink-0 accent-brand" />
      <span>{children}</span>
    </label>
  );
}

export function GeometricPattern({ className }: { className?: string }) {
  return (
    <div aria-hidden="true" className={`arch-art ${className ?? ""}`}>
      <div className="arch-art__medallion" />
    </div>
  );
}

const icons = {
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-8 8c0-4 4-6 8-6s8 2 8 6",
  chat: "M4 5h16v11H9l-5 4V5Zm4 4h8m-8 3h5",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-14v5l3 2",
  lock: "M6 11h12v9H6v-9Zm2 0V8a4 4 0 0 1 8 0v3",
  alert: "M12 4 3 20h18L12 4Zm0 6v4m0 3v.01",
  check: "M5 12.5 10 17l9-10",
  book: "M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3V4Zm0 13a3 3 0 0 1 3-3h11",
  users: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm-6 9c0-3.5 3-5 6-5s6 1.5 6 5m1-15.5a3.5 3.5 0 0 1 0 6.5m2 4c2 .7 3 2.2 3 5",
};

export type IconName = keyof typeof icons;

export function Icon({ name, className = "size-5" }: { name: IconName; className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"
      strokeLinecap="round" strokeLinejoin="round" className={`shrink-0 ${className}`}>
      <path d={icons[name]} />
    </svg>
  );
}

export function Avatar({ publicId, className = "size-9 text-xs" }: { publicId: string; className?: string }) {
  return (
    <span aria-hidden="true" className={`grid shrink-0 place-items-center rounded-full bg-tint font-display font-semibold text-brand ${className}`}>
      {publicId.slice(4, 6)}
    </span>
  );
}

export function Stat({ icon, label, value, href }: { icon: IconName; label: string; value: ReactNode; href?: string }) {
  const content = <>
    <span className="grid size-8 shrink-0 place-items-center rounded-card bg-tint text-brand"><Icon name={icon} /></span>
    <span className="min-w-0">
      <span className="block font-display text-xl font-semibold"><bdi>{value}</bdi></span>
      <span className="block text-sm text-muted">{label}</span>
    </span>
  </>;
  const className = "panel !flex items-center gap-3 !p-3";
  return href ? <a href={href} className={`${className} hover:border-brand-light`}>{content}</a> : <div className={className}>{content}</div>;
}
