import { forwardRef, type AnchorHTMLAttributes, type ButtonHTMLAttributes, type ReactNode } from "react";
import { cx } from "./cx";
import { Spinner } from "./Spinner";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

const VARIANT: Record<ButtonVariant, string> = {
  primary: "bg-accent text-accent-ink hover:bg-accent/90 active:bg-accent/80 font-semibold",
  secondary: "bg-surface-3 text-ink-1 border border-line-2 hover:bg-surface-4 hover:border-line-3 active:bg-surface-4",
  ghost: "text-ink-2 hover:bg-surface-3 hover:text-ink-1 active:bg-surface-4",
  danger: "bg-negative/10 text-negative border border-negative/40 hover:bg-negative/15 active:bg-negative/20",
};

const SIZE: Record<ButtonSize, string> = {
  sm: "h-8 px-3 text-sm gap-1.5",
  md: "h-10 px-4 text-base gap-2",
  lg: "h-12 px-5 text-lg gap-2",
};

export function buttonClass(variant: ButtonVariant = "secondary", size: ButtonSize = "md", extra?: string): string {
  return cx(
    "inline-flex select-none items-center justify-center whitespace-nowrap rounded-control font-medium",
    "min-h-target transition-colors duration-fast ease-std",
    "disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50",
    VARIANT[variant],
    SIZE[size],
    extra
  );
}

interface CommonProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Leading icon (lucide, 16 px). */
  icon?: ReactNode;
  /** Trailing icon. */
  iconAfter?: ReactNode;
  loading?: boolean;
  /** Full width. */
  block?: boolean;
}

export type ButtonProps = CommonProps & ButtonHTMLAttributes<HTMLButtonElement>;

/** Primary (accent), secondary, ghost and danger buttons in three sizes, with a loading state. */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "secondary", size = "md", icon, iconAfter, loading = false, block, className, children, disabled, type = "button", ...rest },
  ref
) {
  return (
    <button
      ref={ref}
      type={type}
      className={buttonClass(variant, size, cx(block && "w-full", className))}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <Spinner size={size === "sm" ? 14 : 16} /> : icon}
      {children}
      {iconAfter}
    </button>
  );
});

export type LinkButtonProps = CommonProps & AnchorHTMLAttributes<HTMLAnchorElement> & { href: string };

/** A link styled as a button: navigation stays an `<a>` (spec 12). */
export const LinkButton = forwardRef<HTMLAnchorElement, LinkButtonProps>(function LinkButton(
  { variant = "secondary", size = "md", icon, iconAfter, loading, block, className, children, ...rest },
  ref
) {
  return (
    <a ref={ref} className={buttonClass(variant, size, cx(block && "w-full", className))} {...rest}>
      {loading ? <Spinner size={size === "sm" ? 14 : 16} /> : icon}
      {children}
      {iconAfter}
    </a>
  );
});
