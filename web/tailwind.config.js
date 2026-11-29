/**
 * Tailwind maps semantic names to the CSS variables in src/index.css (spec 6.1).
 * Colours are functions so `bg-surface-2` emits `var(--bg-2)` and `bg-negative/10` emits a color-mix.
 * Never add raw hex values here or in components.
 */
const v = (name) => ({ opacityValue }) =>
  opacityValue === undefined || String(opacityValue).startsWith("var(--tw-")
    ? `var(${name})`
    : `color-mix(in srgb, var(${name}) calc(${opacityValue} * 100%), transparent)`;

const size = (name, extra = {}) => [`var(--fs-${name})`, { lineHeight: `var(--lh-${name})`, ...extra }];

/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/main.tsx",
    "./src/app/**/*.{ts,tsx}",
    "./src/ui/**/*.{ts,tsx}",
    "./src/lib/**/*.{ts,tsx}",
    "./src/features/**/*.{ts,tsx}",
  ],
  theme: {
    screens: {
      sm: "480px",
      md: "768px",
      lg: "1024px",
      xl: "1280px",
      "2xl": "1536px",
      coarse: { raw: "(pointer: coarse)" },
      fine: { raw: "(pointer: fine)" },
      print: { raw: "print" },
    },
    colors: {
      transparent: "transparent",
      current: "currentColor",
      inherit: "inherit",
      surface: {
        0: v("--bg-0"),
        1: v("--bg-1"),
        2: v("--bg-2"),
        3: v("--bg-3"),
        4: v("--bg-4"),
      },
      line: {
        1: v("--line-1"),
        2: v("--line-2"),
        3: v("--line-3"),
      },
      ink: {
        1: v("--ink-1"),
        2: v("--ink-2"),
        3: v("--ink-3"),
        4: v("--ink-4"),
      },
      accent: {
        DEFAULT: v("--accent"),
        ink: v("--accent-ink"),
        line: v("--accent-line"),
        soft: "var(--accent-soft)",
      },
      focus: v("--focus"),
      info: v("--info"),
      positive: v("--positive"),
      warning: v("--warning"),
      negative: v("--negative"),
      status: {
        "on-track": v("--status-on-track"),
        focus: v("--status-focus"),
      },
      data: {
        legs: v("--data-legs"),
        trunk: v("--data-trunk"),
        arm: v("--data-arm"),
        wrist: v("--data-wrist"),
        lead: v("--data-lead"),
        head: v("--data-head"),
        com: v("--data-com"),
        ball: v("--data-ball"),
        ghost: v("--data-ghost"),
        draw: v("--data-draw"),
      },
      scrim: "var(--scrim)",
      video: "var(--video-bg)",
    },
    fontFamily: {
      sans: ["var(--font-sans)"],
      mono: ["var(--font-mono)"],
    },
    fontSize: {
      caption: size("caption", { fontWeight: "500" }),
      label: size("label", { fontWeight: "600", letterSpacing: "0.06em" }),
      sm: size("sm"),
      base: size("base"),
      lg: size("lg", { fontWeight: "500" }),
      title: size("title", { fontWeight: "600", letterSpacing: "-0.01em" }),
      headline: size("headline", { fontWeight: "650", letterSpacing: "-0.015em" }),
      display: size("display", { fontWeight: "650", letterSpacing: "-0.02em" }),
      "display-xl": size("display-xl", { fontWeight: "700", letterSpacing: "-0.03em" }),
    },
    borderRadius: {
      none: "0",
      chip: "var(--radius-chip)",
      control: "var(--radius-control)",
      card: "var(--radius-card)",
      sheet: "var(--radius-sheet)",
      full: "9999px",
    },
    extend: {
      boxShadow: {
        card: "var(--card-highlight), var(--shadow-card)",
        pop: "var(--shadow-pop)",
        none: "none",
      },
      transitionDuration: {
        fast: "var(--dur-fast)",
        base: "var(--dur-base)",
        slow: "var(--dur-slow)",
      },
      transitionTimingFunction: {
        std: "var(--ease-std)",
      },
      spacing: {
        rail: "var(--rail-expanded)",
        "rail-collapsed": "var(--rail-collapsed)",
        topbar: "var(--topbar-h)",
        "phone-header": "var(--phone-header-h)",
        tabbar: "var(--tabbar-h)",
        gutter: "var(--gutter)",
        target: "var(--target-min)",
      },
      minHeight: {
        target: "var(--target-min)",
      },
      minWidth: {
        target: "var(--target-min)",
      },
      maxWidth: {
        content: "var(--content-max)",
      },
      zIndex: {
        rail: "30",
        bar: "40",
        layer: "50",
        toast: "70",
      },
    },
  },
  plugins: [],
};
