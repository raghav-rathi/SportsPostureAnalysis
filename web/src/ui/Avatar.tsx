import { cx } from "./cx";

export interface AvatarProps {
  name: string;
  size?: "sm" | "md" | "lg";
  className?: string;
  /** Decorative when the name is printed next to it. */
  decorative?: boolean;
}

const SIZE = { sm: "h-7 w-7 text-[11px]", md: "h-9 w-9 text-[13px]", lg: "h-12 w-12 text-base" };

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/** Initials on a grey disc with a hairline ring (no photos are stored). */
export function Avatar({ name, size = "md", className, decorative }: AvatarProps) {
  return (
    <span
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : name}
      aria-hidden={decorative || undefined}
      className={cx(
        "inline-flex shrink-0 select-none items-center justify-center rounded-full bg-surface-4 font-mono font-medium tracking-[0.02em] text-ink-1 shadow-card",
        SIZE[size],
        className
      )}
    >
      {initials(name)}
    </span>
  );
}
