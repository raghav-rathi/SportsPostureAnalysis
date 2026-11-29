import { forwardRef, type AnchorHTMLAttributes, type ButtonHTMLAttributes, type ReactNode } from "react";
import { cx } from "./cx";
import { Spinner } from "./Spinner";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

/** Spec 3.5: one primary (filled ink) per screen; secondary and danger share the ringed shape. */
const VARIANT: Record<ButtonVariant, string> = {
  primary: "bg-accent text-accent-ink hover:bg-accent/85 active:bg-accent/75",
  secondary: "bg-transparent text-ink-2 shadow-ghost hover:bg-surface-4 hover:text-ink-1 active:bg-surface-4",
  ghost: "text-ink-2 hover:bg-accent-soft hover:text-ink-1 active:bg-surface-4",
  danger: "bg-transparent text-ink-1 shadow-ghost hover:bg-surface-4 active:bg-surface-4",
};

const SIZE: Record<ButtonSize, string> = {
  sm: "h-8 px-3 gap-1.5",
  md: "h-10 px-4 gap-2",
  lg: "h-12 px-5 gap-2",
};

export function buttonClass(variant: ButtonVariant = "secondary", size: ButtonSize = "md", extra?: string, pill = false): string {
  return cx(
    "inline-flex select-none items-center justify-center whitespace-nowrap text-base font-normal",
    pill ? "rounded-full" : "rounded-control",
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
  /** Fully rounded (the top-bar action). */
  pill?: boolean;
}

export type ButtonProps = CommonProps & ButtonHTMLAttributes<HTMLButtonElement>;

/** Primary, secondary, ghost and danger buttons in three sizes, with a loading state. */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "secondary", size = "md", icon, iconAfter, loading = false, block, pill, className, children, disabled, type = "button", ...rest },
  ref
) {
  return (
    <button
      ref={ref}
      type={type}
      className={buttonClass(variant, size, cx(block && "w-full", className), pill)}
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

/** A link styled as a button: navigation stays an `<a>`. */
export const LinkButton = forwardRef<HTMLAnchorElement, LinkButtonProps>(function LinkButton(
  { variant = "secondary", size = "md", icon, iconAfter, loading, block, pill, className, children, ...rest },
  ref
) {
  return (
    <a ref={ref} className={buttonClass(variant, size, cx(block && "w-full", className), pill)} {...rest}>
      {loading ? <Spinner size={size === "sm" ? 14 : 16} /> : icon}
      {children}
      {iconAfter}
    </a>
  );
});
