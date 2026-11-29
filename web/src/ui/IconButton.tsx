import { forwardRef, type AnchorHTMLAttributes, type ButtonHTMLAttributes, type ReactNode } from "react";
import { cx } from "./cx";
import { Spinner } from "./Spinner";

export type IconButtonVariant = "ghost" | "secondary" | "primary" | "overlay";
export type IconButtonSize = "sm" | "md" | "lg";

const VARIANT: Record<IconButtonVariant, string> = {
  ghost: "text-ink-2 hover:bg-accent-soft hover:text-ink-1 active:bg-surface-4",
  secondary: "text-ink-2 shadow-ghost hover:bg-surface-4 hover:text-ink-1",
  primary: "bg-accent text-accent-ink hover:bg-accent/85",
  /** For controls over video: a translucent ink chip with white icons. */
  overlay: "bg-video/70 text-video-ink backdrop-blur-md hover:bg-video/85",
};

const SIZE: Record<IconButtonSize, string> = {
  sm: "h-8 w-8",
  md: "h-10 w-10",
  lg: "h-12 w-12",
};

export function iconButtonClass(variant: IconButtonVariant = "ghost", size: IconButtonSize = "md", extra?: string) {
  return cx(
    "inline-flex shrink-0 items-center justify-center rounded-control transition-colors duration-fast ease-std",
    "min-h-target min-w-target disabled:pointer-events-none disabled:opacity-50",
    "aria-pressed:bg-surface-4 aria-pressed:text-ink-1",
    VARIANT[variant],
    SIZE[size],
    extra
  );
}

interface CommonProps {
  /** Required: the accessible name (spec 6.4). */
  "aria-label": string;
  icon: ReactNode;
  variant?: IconButtonVariant;
  size?: IconButtonSize;
}

export type IconButtonProps = CommonProps &
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label" | "children"> & { loading?: boolean };

/** Icon-only button. The aria-label prop is required by type; it is also used as the tooltip title. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { icon, variant = "ghost", size = "md", loading, className, type = "button", title, disabled, ...rest },
  ref
) {
  return (
    <button
      ref={ref}
      type={type}
      title={title ?? rest["aria-label"]}
      className={iconButtonClass(variant, size, className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <Spinner /> : icon}
    </button>
  );
});

export type IconLinkProps = CommonProps & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "aria-label" | "children"> & { href: string };

export const IconLink = forwardRef<HTMLAnchorElement, IconLinkProps>(function IconLink(
  { icon, variant = "ghost", size = "md", className, title, ...rest },
  ref
) {
  return (
    <a ref={ref} title={title ?? rest["aria-label"]} className={iconButtonClass(variant, size, className)} {...rest}>
      {icon}
    </a>
  );
});
