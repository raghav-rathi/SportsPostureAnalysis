/**
 * Tailwind maps semantic names to the CSS variables in src/index.css (Studio v7 "Paper", spec section 3).
 * Colours are functions so `bg-surface-2` emits `var(--bg-2)` and `bg-ink-1/10` emits a color-mix.
 * Never add raw hex values here or in components.
 */
const v = (name) => ({ opacityValue }) =>
  opacityValue === undefined || String(opacityValue).startsWith("var(--tw-")
    ? `var(${name})`
    : `color-mix(in srgb, var(${name}) calc(${opacityValue} * 100%), transparent)`;

/** Sizes read CSS variables, so the phone sizes switch in one media query in index.css. */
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
      /** The triangle glyph and logo marks: pure black on paper. */
      glyph: v("--glyph"),
      scrim: "var(--scrim)",
      video: {
        DEFAULT: v("--video-bg"),
        /** Text and icons on the video ground; does not flip in the stage scope. */
        ink: v("--on-video"),
      },
    },
    fontFamily: {
      sans: ["var(--font-sans)"],
      mono: ["var(--font-mono)"],
    },
    /** Weights 400, 450 and 500 only. semibold and bold map to 500 so nothing renders heavier. */
    fontWeight: {
      normal: "400",
      book: "450",
      medium: "500",
      semibold: "500",
      bold: "500",
    },
    fontSize: {
      label: size("label", { fontWeight: "400", letterSpacing: "0.071em" }),
      caption: size("caption", { fontWeight: "400" }),
      sm: size("sm"),
      base: size("base"),
      lg: size("lg"),
      title: size("title", { fontWeight: "500", letterSpacing: "-0.02em" }),
      headline: size("headline", { fontWeight: "450", letterSpacing: "-0.05em" }),
      display: size("display", { fontWeight: "450", letterSpacing: "-0.06em" }),
      "display-xl": size("display-xl", { fontWeight: "450", letterSpacing: "-0.06em" }),
    },
    /** Every rectangle is 6 px; `full` is for pills, avatars and dots. */
    borderRadius: {
      none: "0",
      DEFAULT: "var(--radius)",
      sm: "var(--radius)",
      md: "var(--radius)",
      lg: "var(--radius)",
      xl: "var(--radius)",
      chip: "var(--radius-chip)",
      control: "var(--radius-control)",
      card: "var(--radius-card)",
      sheet: "var(--radius-sheet)",
      full: "9999px",
    },
    /** Depth is a hairline ring (spec 3.4). There are no drop shadows. */
    boxShadow: {
      none: "none",
      card: "var(--shadow-card)",
      ghost: "var(--shadow-ghost)",
      pop: "var(--shadow-pop)",
      hover: "var(--shadow-hover)",
    },
    extend: {
      transitionDuration: {
        fast: "var(--dur-fast)",
        base: "var(--dur-base)",
        slow: "var(--dur-slow)",
      },
      transitionTimingFunction: {
        std: "var(--ease-std)",
      },
      spacing: {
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
        prose: "640px",
      },
      zIndex: {
        bar: "40",
        layer: "50",
        toast: "70",
      },
    },
  },
  plugins: [],
};
