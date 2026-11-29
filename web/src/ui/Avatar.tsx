import { cx } from "./cx";

export interface AvatarProps {
  name: string;
  size?: "sm" | "md" | "lg";
  className?: string;
  /** Decorative when the name is printed next to it. */
  decorative?: boolean;
}

const SIZE = { sm: "h-7 w-7 text-[12px]", md: "h-9 w-9 text-sm", lg: "h-12 w-12 text-lg" };

/** Six tints from the data palette, picked by a stable hash of the name. */
const TINTS = [
  "bg-data-legs/20 text-data-legs",
  "bg-data-trunk/20 text-data-trunk",
  "bg-data-arm/20 text-data-arm",
  "bg-data-wrist/20 text-data-wrist",
  "bg-data-lead/20 text-data-lead",
  "bg-data-com/20 text-data-com",
];

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/** Initials avatar (no photos are stored). */
export function Avatar({ name, size = "md", className, decorative }: AvatarProps) {
  return (
    <span
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : name}
      aria-hidden={decorative || undefined}
      className={cx(
        "inline-flex shrink-0 select-none items-center justify-center rounded-full font-semibold",
        TINTS[hash(name) % TINTS.length],
        SIZE[size],
        className
      )}
    >
      {initials(name)}
    </span>
  );
}
