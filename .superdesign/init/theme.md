# Theme

# Part 1 - Compact token summary

Tailwind v4, tokens via CSS variables in `src/app/globals.css`, mapped with `@theme inline` (`bg-background`, `text-muted-foreground`, `bg-primary`, `bg-brand`, `text-success`, `bg-sidebar`, etc). Dark mode: `.dark` class on `<html>` (`@custom-variant dark (&:is(.dark *))`). Default palette = Phoenix admin theme. Optional schemes `theme-1..3` via `html[data-color-theme]` override colours + `--radius` only (`src/app/color-themes.css`).

## Colors (token: light `:root` / `.dark`)
| token | light | dark |
| --- | --- | --- |
| background | #f5f7fa | #0f111a |
| foreground | #141824 | #eff2f6 |
| card / popover | #ffffff | #141824 |
| card-foreground / popover-foreground | #141824 | #eff2f6 |
| primary | #3874ff | #85a9ff |
| primary-foreground | #ffffff | #141824 |
| brand (placeholder orange accent, identity moments only) | #c2410c | #fb8c4a |
| brand-foreground | #ffffff | #141824 |
| secondary | #31374a | #31374a |
| secondary-foreground | #ffffff | #ffffff |
| muted | #eff2f6 | #222834 |
| muted-foreground | #525b75 | #8a94ad |
| accent | #e3e6ed | #373e53 |
| accent-foreground | #141824 | #eff2f6 |
| destructive | #fa3b1d | #f48270 |
| destructive-foreground | #ffffff | #141824 |
| success | #25b003 | #90d67f |
| success-foreground | #ffffff | #141824 |
| warning | #e5780b | #ffcc85 |
| warning-foreground | #ffffff | #141824 |
| info | #0097eb | #60c6ff |
| info-foreground | #ffffff | #141824 |
| border / input | #cbd0dd | #373e53 |
| ring | #3874ff | #85a9ff |
| chart-1..5 | #3874ff #25b003 #e5780b #0097eb #fa3b1d | #85a9ff #90d67f #ffcc85 #60c6ff #f48270 |
| sidebar | #f5f7fa | #0f111a |
| sidebar-foreground | #141824 | #eff2f6 |
| sidebar-primary | #3874ff | #85a9ff |
| sidebar-primary-foreground | #ffffff | #141824 |
| sidebar-accent | #eff2f6 | #222834 |
| sidebar-accent-foreground | #141824 | #eff2f6 |
| sidebar-border | #cbd0dd | #373e53 |
| sidebar-ring | #3874ff | #85a9ff |

Rules: no hard-coded hex in feature components; use tokens. Global `* { @apply border-border outline-ring/50; transition 250ms on colours }`. Slim 6px scrollbars.

## Fonts
- Sans: Nunito Sans, self-hosted variable woff2 (`src/app/fonts/NunitoSans-latin-variable.woff2`, weight 300-900) via `next/font/local` -> `--font-sans`; `--font-heading` = sans.
- Mono: `--font-mono: "SFMono-Regular", Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace`.
- Type scale: Tailwind default (text-xs ... text-2xl); UI text mostly `text-sm`.

## Radius
`--radius: 0.375rem` (theme-1..3 use 0.625rem). sm = 0.6x, md = 0.8x, lg = 1x, xl = 1.4x, 2xl = 1.8x, 3xl = 2.2x, 4xl = 2.6x of `--radius`.

## Spacing / shadows / breakpoints
- Spacing: Tailwind default 4px scale. Portal `<main>` padding p-3 / sm:p-4 / md:p-6.
- Shadows: none customised (Tailwind defaults; shadcn components use `shadow-xs`/`shadow-sm`, cards use ring/border).
- Breakpoints: Tailwind v4 defaults (sm 640, md 768, lg 1024, xl 1280, 2xl 1536). Touch (`pointer: coarse`) inputs/selects min-height 2.5rem.
- Animations: `loading-bar-sweep`, `.loading-reveal` (150ms delayed fade), `.page-reveal`; `tw-animate-css`; reduced-motion respected.
- Viewport theme-color: #f5f7fa light / #0f111a dark.

---

# Part 2 - Raw sources

No tailwind.config exists (Tailwind v4: tokens in `@theme inline` in CSS).

### `src/app/globals.css`
Global CSS: @theme inline mapping, :root + .dark tokens, base layer, animations.

```jsx
@import "tailwindcss";
@import "tw-animate-css";
@import "shadcn/tailwind.css";
@import "./color-themes.css";

@custom-variant dark (&:is(.dark *));

@theme inline {
  --color-background: var(--background);
  --color-foreground: var(--foreground);
  --font-sans: var(--font-sans);
  --font-mono: var(--font-mono);
  --font-heading: var(--font-sans);
  --color-sidebar-ring: var(--sidebar-ring);
  --color-sidebar-border: var(--sidebar-border);
  --color-sidebar-accent-foreground: var(--sidebar-accent-foreground);
  --color-sidebar-accent: var(--sidebar-accent);
  --color-sidebar-primary-foreground: var(--sidebar-primary-foreground);
  --color-sidebar-primary: var(--sidebar-primary);
  --color-sidebar-foreground: var(--sidebar-foreground);
  --color-sidebar: var(--sidebar);
  --color-chart-5: var(--chart-5);
  --color-chart-4: var(--chart-4);
  --color-chart-3: var(--chart-3);
  --color-chart-2: var(--chart-2);
  --color-chart-1: var(--chart-1);
  --color-ring: var(--ring);
  --color-input: var(--input);
  --color-border: var(--border);
  --color-destructive-foreground: var(--destructive-foreground);
  --color-destructive: var(--destructive);
  --color-success-foreground: var(--success-foreground);
  --color-success: var(--success);
  --color-warning-foreground: var(--warning-foreground);
  --color-warning: var(--warning);
  --color-info-foreground: var(--info-foreground);
  --color-info: var(--info);
  --color-accent-foreground: var(--accent-foreground);
  --color-accent: var(--accent);
  --color-muted-foreground: var(--muted-foreground);
  --color-muted: var(--muted);
  --color-secondary-foreground: var(--secondary-foreground);
  --color-secondary: var(--secondary);
  --color-primary-foreground: var(--primary-foreground);
  --color-primary: var(--primary);
  --color-brand-foreground: var(--brand-foreground);
  --color-brand: var(--brand);
  --color-popover-foreground: var(--popover-foreground);
  --color-popover: var(--popover);
  --color-card-foreground: var(--card-foreground);
  --color-card: var(--card);
  --radius-sm: calc(var(--radius) * 0.6);
  --radius-md: calc(var(--radius) * 0.8);
  --radius-lg: var(--radius);
  --radius-xl: calc(var(--radius) * 1.4);
  --radius-2xl: calc(var(--radius) * 1.8);
  --radius-3xl: calc(var(--radius) * 2.2);
  --radius-4xl: calc(var(--radius) * 2.6);
}

/*
 * Color tokens below are sourced from doc/development/ui-theme.md — the reference design
 * (Phoenix admin theme, https://prium.github.io/phoenix/v1.24.0/). Keep this file and that doc
 * in sync if the palette ever changes; don't hand-edit values here without updating the doc too.
 *
 * --brand / --brand-foreground are the one exception: not part of the Phoenix extraction. They are
 * a PLACEHOLDER forge-orange accent for identity moments (landing CTAs, wordmark accents, loading
 * bar) — never a stand-in for --primary. Replace once the client confirms the brand colour.
 */
:root {
  --background: #f5f7fa;
  --foreground: #141824;
  --card: #ffffff;
  --card-foreground: #141824;
  --popover: #ffffff;
  --popover-foreground: #141824;
  --primary: #3874ff;
  --primary-foreground: #ffffff;
  --brand: #c2410c;
  --brand-foreground: #ffffff;
  --secondary: #31374a;
  --secondary-foreground: #ffffff;
  --muted: #eff2f6;
  --muted-foreground: #525b75;
  --accent: #e3e6ed;
  --accent-foreground: #141824;
  --destructive: #fa3b1d;
  --destructive-foreground: #ffffff;
  --success: #25b003;
  --success-foreground: #ffffff;
  --warning: #e5780b;
  --warning-foreground: #ffffff;
  --info: #0097eb;
  --info-foreground: #ffffff;
  --border: #cbd0dd;
  --input: #cbd0dd;
  --ring: #3874ff;
  --chart-1: #3874ff;
  --chart-2: #25b003;
  --chart-3: #e5780b;
  --chart-4: #0097eb;
  --chart-5: #fa3b1d;
  --radius: 0.375rem;
  --sidebar: #f5f7fa;
  --sidebar-foreground: #141824;
  --sidebar-primary: #3874ff;
  --sidebar-primary-foreground: #ffffff;
  --sidebar-accent: #eff2f6;
  --sidebar-accent-foreground: #141824;
  --sidebar-border: #cbd0dd;
  --sidebar-ring: #3874ff;
  --font-mono: "SFMono-Regular", Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace;
}

.dark {
  --background: #0f111a;
  --foreground: #eff2f6;
  --card: #141824;
  --card-foreground: #eff2f6;
  --popover: #141824;
  --popover-foreground: #eff2f6;
  --primary: #85a9ff;
  --primary-foreground: #141824;
  --brand: #fb8c4a;
  --brand-foreground: #141824;
  --secondary: #31374a;
  --secondary-foreground: #ffffff;
  --muted: #222834;
  --muted-foreground: #8a94ad;
  --accent: #373e53;
  --accent-foreground: #eff2f6;
  --destructive: #f48270;
  --destructive-foreground: #141824;
  --success: #90d67f;
  --success-foreground: #141824;
  --warning: #ffcc85;
  --warning-foreground: #141824;
  --info: #60c6ff;
  --info-foreground: #141824;
  --border: #373e53;
  --input: #373e53;
  --ring: #85a9ff;
  --chart-1: #85a9ff;
  --chart-2: #90d67f;
  --chart-3: #ffcc85;
  --chart-4: #60c6ff;
  --chart-5: #f48270;
  --sidebar: #0f111a;
  --sidebar-foreground: #eff2f6;
  --sidebar-primary: #85a9ff;
  --sidebar-primary-foreground: #141824;
  --sidebar-accent: #222834;
  --sidebar-accent-foreground: #eff2f6;
  --sidebar-border: #373e53;
  --sidebar-ring: #85a9ff;
}

@layer base {
  * {
    @apply border-border outline-ring/50;
    transition-property: background-color, border-color, color, fill, stroke;
    transition-duration: 250ms;
    transition-timing-function: ease;
  }
  body {
    @apply bg-background text-foreground;
  }
  html {
    @apply font-sans;
  }
}

/* Slim scrollbars app-wide: no visible track, small theme-coloured thumb (follows light/dark and
 * the selected colour scheme through --muted-foreground). */
* {
  scrollbar-width: thin; /* Firefox */
  scrollbar-color: color-mix(in oklab, var(--muted-foreground) 45%, transparent) transparent;
}

::-webkit-scrollbar {
  width: 6px;
  height: 6px;
}

::-webkit-scrollbar-track,
::-webkit-scrollbar-corner {
  background: transparent;
}

::-webkit-scrollbar-thumb {
  background-color: color-mix(in oklab, var(--muted-foreground) 45%, transparent);
  border-radius: 9999px;
}

::-webkit-scrollbar-thumb:hover {
  background-color: color-mix(in oklab, var(--muted-foreground) 70%, transparent);
}

/* Theme-switch color transitions only — never fights layout/scroll or other motion. */
@media (prefers-reduced-motion: reduce) {
  * {
    transition-duration: 0ms !important;
  }
}

/* Indeterminate progress hairline for loading.js states — a sliding brand-colour bar rather than a
 * generic spinner. Reduced motion gets a static half-filled bar instead of the sweep. */
@keyframes loading-bar-sweep {
  0% {
    transform: translateX(-100%) scaleX(0.4);
  }
  60% {
    transform: translateX(60%) scaleX(0.6);
  }
  100% {
    transform: translateX(150%) scaleX(0.4);
  }
}

.loading-bar-track {
  overflow: hidden;
  background-color: color-mix(in oklch, var(--brand), transparent 85%);
}

.loading-bar-sweep {
  animation: loading-bar-sweep 1.4s ease-in-out infinite;
  transform-origin: left center;
}

@media (prefers-reduced-motion: reduce) {
  .loading-bar-sweep {
    animation: none;
    width: 50% !important;
    transform: none;
  }
}

/* Fade-ins that keep navigation from flashing. `loading-reveal` waits 150 ms before showing, so a fast
 * navigation never shows a loading screen at all; `page-reveal` fades a freshly mounted page in. */
@keyframes loading-reveal {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

.loading-reveal {
  opacity: 0;
  animation: loading-reveal 250ms ease-out 150ms forwards;
}

.page-reveal {
  animation: loading-reveal 250ms ease-out;
}

@media (prefers-reduced-motion: reduce) {
  .loading-reveal {
    opacity: 1;
    animation: none;
  }

  .page-reveal {
    animation: none;
  }
}

/* Mobile / PWA behaviour */
@layer base {
  body {
    -webkit-tap-highlight-color: transparent;
    overscroll-behavior-y: none;
  }
  /* Comfortable field height on touch devices only (keeps desktop density). */
  @media (pointer: coarse) {
    [data-slot="input"],
    [data-slot="select-trigger"] {
      min-height: 2.5rem;
    }
  }
}

```

### `src/app/color-themes.css`
Optional colour schemes theme-1..3 via html[data-color-theme].

```jsx
/*
 * Optional colour schemes, sourced from design_theme/theme_1..3.css. The default (Phoenix) palette
 * in globals.css is untouched and applies whenever <html> has no data-color-theme attribute.
 * Selected via src/components/theme/color-theme-provider.jsx; light/dark still comes from `.dark`.
 *
 * Only colour tokens (+ --radius) are themed. --brand/--brand-foreground and --info/--info-foreground
 * are not part of the supplied themes, so they keep the default values.
 *
 * Light blocks use :not(.dark) so they never override the dark block of the same theme.
 */

/* ---- theme-1 · Monochrome (neutral black/white) ---- */
:root[data-color-theme="theme-1"]:not(.dark) {
  --background: #ffffff;
  --foreground: #0a0a0a;
  --card: #ffffff;
  --card-foreground: #0a0a0a;
  --popover: #ffffff;
  --popover-foreground: #0a0a0a;
  --primary: #171717;
  --primary-foreground: #fafafa;
  --secondary: #f5f5f5;
  --secondary-foreground: #171717;
  --muted: #f5f5f5;
  --muted-foreground: #737373;
  --accent: #f5f5f5;
  --accent-foreground: #171717;
  --destructive: #e40014;
  --destructive-foreground: #f8fafc;
  --success: #00884b;
  --success-foreground: #ffffff;
  --warning: #dca600;
  --warning-foreground: #0a0a0a;
  --border: #e5e5e5;
  --input: #e5e5e5;
  --ring: #a1a1a1;
  --chart-1: #90c5ff;
  --chart-2: #3080ff;
  --chart-3: #155dfc;
  --chart-4: #1447e6;
  --chart-5: #193cb8;
  --radius: 0.625rem;
  --sidebar: #fafafa;
  --sidebar-foreground: #0a0a0a;
  --sidebar-primary: #171717;
  --sidebar-primary-foreground: #fafafa;
  --sidebar-accent: #f5f5f5;
  --sidebar-accent-foreground: #171717;
  --sidebar-border: #e5e5e5;
  --sidebar-ring: #a1a1a1;
}

:root[data-color-theme="theme-1"].dark {
  --background: #0a0a0a;
  --foreground: #fafafa;
  --card: #171717;
  --card-foreground: #fafafa;
  --popover: #171717;
  --popover-foreground: #fafafa;
  --primary: #e5e5e5;
  --primary-foreground: #171717;
  --secondary: #262626;
  --secondary-foreground: #fafafa;
  --muted: #262626;
  --muted-foreground: #a1a1a1;
  --accent: #262626;
  --accent-foreground: #fafafa;
  --destructive: #ff6568;
  --destructive-foreground: #f8fafc;
  --success: #2ec18c;
  --success-foreground: #0a0a0a;
  --warning: #e9b928;
  --warning-foreground: #0a0a0a;
  --border: #ffffff1a;
  --input: #ffffff26;
  --ring: #737373;
  --chart-1: #90c5ff;
  --chart-2: #3080ff;
  --chart-3: #155dfc;
  --chart-4: #1447e6;
  --chart-5: #193cb8;
  --sidebar: #171717;
  --sidebar-foreground: #fafafa;
  --sidebar-primary: #1447e6;
  --sidebar-primary-foreground: #fafafa;
  --sidebar-accent: #262626;
  --sidebar-accent-foreground: #fafafa;
  --sidebar-border: #ffffff1a;
  --sidebar-ring: #737373;
}

/* ---- theme-2 · Emerald (green) ---- */
:root[data-color-theme="theme-2"]:not(.dark) {
  --background: #fcfcfc;
  --foreground: #171717;
  --card: #fcfcfc;
  --card-foreground: #171717;
  --popover: #fcfcfc;
  --popover-foreground: #525252;
  --primary: #72e3ad;
  --primary-foreground: #1e2723;
  --secondary: #fdfdfd;
  --secondary-foreground: #171717;
  --muted: #ededed;
  --muted-foreground: #202020;
  --accent: #ededed;
  --accent-foreground: #202020;
  --destructive: #ca3214;
  --destructive-foreground: #fffcfc;
  --success: #00884b;
  --success-foreground: #ffffff;
  --warning: #dca600;
  --warning-foreground: #171717;
  --border: #dfdfdf;
  --input: #f6f6f6;
  --ring: #72e3ad;
  --chart-1: #72e3ad;
  --chart-2: #3b82f6;
  --chart-3: #8b5cf6;
  --chart-4: #f59e0b;
  --chart-5: #10b981;
  --radius: 0.5rem;
  --sidebar: #fcfcfc;
  --sidebar-foreground: #707070;
  --sidebar-primary: #72e3ad;
  --sidebar-primary-foreground: #1e2723;
  --sidebar-accent: #ededed;
  --sidebar-accent-foreground: #202020;
  --sidebar-border: #dfdfdf;
  --sidebar-ring: #72e3ad;
}

:root[data-color-theme="theme-2"].dark {
  --background: #121212;
  --foreground: #e2e8f0;
  --card: #171717;
  --card-foreground: #e2e8f0;
  --popover: #242424;
  --popover-foreground: #a9a9a9;
  --primary: #006239;
  --primary-foreground: #dde8e3;
  --secondary: #242424;
  --secondary-foreground: #fafafa;
  --muted: #1f1f1f;
  --muted-foreground: #a2a2a2;
  --accent: #313131;
  --accent-foreground: #fafafa;
  --destructive: #541c15;
  --destructive-foreground: #ede9e8;
  --success: #2ec18c;
  --success-foreground: #121212;
  --warning: #e9b928;
  --warning-foreground: #121212;
  --border: #292929;
  --input: #242424;
  --ring: #4ade80;
  --chart-1: #4ade80;
  --chart-2: #60a5fa;
  --chart-3: #a78bfa;
  --chart-4: #fbbf24;
  --chart-5: #2dd4bf;
  --radius: 0.5rem;
  --sidebar: #121212;
  --sidebar-foreground: #898989;
  --sidebar-primary: #006239;
  --sidebar-primary-foreground: #dde8e3;
  --sidebar-accent: #313131;
  --sidebar-accent-foreground: #fafafa;
  --sidebar-border: #292929;
  --sidebar-ring: #4ade80;
}

/* ---- theme-3 · Cobalt (neutral surfaces, blue accent preset) ---- */
:root[data-color-theme="theme-3"]:not(.dark) {
  --background: oklch(100% 0 0);
  --foreground: oklch(14.5% 0 0);
  --card: oklch(100% 0 0);
  --card-foreground: oklch(14.5% 0 0);
  --popover: oklch(100% 0 0);
  --popover-foreground: oklch(14.5% 0 0);
  --primary: oklch(0.55 0.19 240);
  --primary-foreground: oklch(98.5% 0 0);
  --secondary: oklch(96.5% 0 0);
  --secondary-foreground: oklch(20.5% 0 0);
  --muted: oklch(96.5% 0 0);
  --muted-foreground: oklch(55.6% 0 0);
  --accent: oklch(96.5% 0 0);
  --accent-foreground: oklch(20.5% 0 0);
  --destructive: oklch(57.7% 0.245 27.325);
  --destructive-foreground: oklch(98.5% 0 0);
  --success: oklch(62% 0.17 145);
  --success-foreground: oklch(98.5% 0 0);
  --warning: oklch(75% 0.175 75);
  --warning-foreground: oklch(20.5% 0 0);
  --border: oklch(92.2% 0 0);
  --input: oklch(92.2% 0 0);
  --ring: oklch(0.55 0.19 240);
  --chart-1: oklch(0.55 0.19 240);
  --chart-2: oklch(60% 0.118 184.704);
  --chart-3: oklch(39.8% 0.07 227.392);
  --chart-4: oklch(82.8% 0.189 84.429);
  --chart-5: oklch(76.9% 0.188 70.08);
  --radius: 0.625rem;
  --sidebar: oklch(98.5% 0 0);
  --sidebar-foreground: oklch(14.5% 0 0);
  --sidebar-primary: oklch(0.55 0.19 240);
  --sidebar-primary-foreground: oklch(98.5% 0 0);
  --sidebar-accent: oklch(96.5% 0 0);
  --sidebar-accent-foreground: oklch(20.5% 0 0);
  --sidebar-border: oklch(92.2% 0 0);
  --sidebar-ring: oklch(0.55 0.19 240);
}

:root[data-color-theme="theme-3"].dark {
  --background: oklch(7.5% 0 0);
  --foreground: oklch(98.5% 0 0);
  --card: oklch(19% 0 0);
  --card-foreground: oklch(98.5% 0 0);
  --popover: oklch(21% 0 0);
  --popover-foreground: oklch(98.5% 0 0);
  --primary: oklch(0.65 0.19 240);
  --primary-foreground: oklch(20.5% 0 0);
  --secondary: oklch(23.5% 0 0);
  --secondary-foreground: oklch(98.5% 0 0);
  --muted: oklch(23.5% 0 0);
  --muted-foreground: oklch(55.6% 0 0);
  --accent: oklch(23.5% 0 0);
  --accent-foreground: oklch(98.5% 0 0);
  --destructive: oklch(57.7% 0.245 27.325);
  --destructive-foreground: oklch(98.5% 0 0);
  --success: oklch(62% 0.17 145);
  --success-foreground: oklch(7.5% 0 0);
  --warning: oklch(75% 0.175 75);
  --warning-foreground: oklch(7.5% 0 0);
  --border: oklch(28% 0 0);
  --input: oklch(28% 0 0);
  --ring: oklch(0.65 0.19 240);
  --chart-1: oklch(0.65 0.19 240);
  --chart-2: oklch(69.6% 0.17 162.48);
  --chart-3: oklch(76.9% 0.188 70.08);
  --chart-4: oklch(62.7% 0.265 303.9);
  --chart-5: oklch(64.5% 0.246 16.439);
  --sidebar: oklch(11% 0 0);
  --sidebar-foreground: oklch(98.5% 0 0);
  --sidebar-primary: oklch(0.65 0.19 240);
  --sidebar-primary-foreground: oklch(98.5% 0 0);
  --sidebar-accent: oklch(20% 0 0);
  --sidebar-accent-foreground: oklch(98.5% 0 0);
  --sidebar-border: oklch(26% 0 0);
  --sidebar-ring: oklch(55.6% 0 0);
}

```

### `src/components/theme/theme-provider.jsx`
next-themes provider (class strategy).

```jsx
"use client";

import { ThemeProvider as NextThemesProvider } from "next-themes";

// class-based dark mode (globals.css defines `.dark`), light by default — matches the reference
// design. See doc/development/ui-theme.md for the token values this switches between.
export function ThemeProvider({ children, nonce }) {
  return (
    <NextThemesProvider attribute="class" defaultTheme="light" enableSystem={false} nonce={nonce}>
      {children}
    </NextThemesProvider>
  );
}

```

### `src/components/theme/color-theme-provider.jsx`
Colour scheme provider + pre-hydration script.

```jsx
"use client";

import {createContext, useCallback, useContext, useSyncExternalStore} from "react";
import {COLOR_THEME_IDS, COLOR_THEME_STORAGE_KEY, DEFAULT_COLOR_THEME} from "@/constants/color-themes";

const ColorThemeContext = createContext({colorTheme: DEFAULT_COLOR_THEME, setColorTheme: () => {}});

// The attribute on <html> is the source of truth (set before paint by the inline script from
// ColorThemeScript, so there is no flash); this store just mirrors it into React.
const listeners = new Set();

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot() {
  return document.documentElement.dataset.colorTheme || DEFAULT_COLOR_THEME;
}

function getServerSnapshot() {
  return DEFAULT_COLOR_THEME;
}

export function ColorThemeProvider({children}) {
  const colorTheme = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const setColorTheme = useCallback((next) => {
    if (!COLOR_THEME_IDS.includes(next)) return;
    if (next === DEFAULT_COLOR_THEME) delete document.documentElement.dataset.colorTheme;
    else document.documentElement.dataset.colorTheme = next;
    try {
      localStorage.setItem(COLOR_THEME_STORAGE_KEY, next);
    } catch {
      // storage unavailable (private mode) — the choice still applies for this session
    }
    listeners.forEach((listener) => listener());
  }, []);

  return <ColorThemeContext.Provider value={{colorTheme, setColorTheme}}>{children}</ColorThemeContext.Provider>;
}

export function useColorTheme() {
  return useContext(ColorThemeContext);
}

// Runs in <head> before first paint, restoring the saved scheme. Static content only.
const script = `try{var t=localStorage.getItem(${JSON.stringify(COLOR_THEME_STORAGE_KEY)});if(t&&${JSON.stringify(COLOR_THEME_IDS)}.indexOf(t)>-1&&t!==${JSON.stringify(DEFAULT_COLOR_THEME)})document.documentElement.dataset.colorTheme=t}catch(e){}`;

export function ColorThemeScript({nonce}) {
  return <script nonce={nonce} dangerouslySetInnerHTML={{__html: script}} />;
}

```

### `src/app/layout.js`
Root layout with next/font/local setup.

```jsx
import localFont from "next/font/local";
import { headers } from "next/headers";
import "./globals.css";
import { ThemeProvider } from "@/components/theme/theme-provider";
import { ColorThemeProvider, ColorThemeScript } from "@/components/theme/color-theme-provider";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/sonner";

// Self-hosted (SIL Open Font License): the build and the running app never call Google. Latin subset, one variable file for 300-900.
const nunitoSans = localFont({
  src: "./fonts/NunitoSans-latin-variable.woff2",
  variable: "--font-sans",
  weight: "300 900",
  display: "swap",
});

export const metadata = {
  title: "Ahanex — Unified Healthcare & Campus Platform",
  description: "Ahanex — Unified Healthcare & Campus Platform",
};

export const viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f5f7fa" },
    { media: "(prefers-color-scheme: dark)", color: "#0f111a" },
  ],
};

export default async function RootLayout({ children }) {
  // Per-request CSP nonce issued by src/proxy.js; the inline theme scripts need it to run.
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="en" suppressHydrationWarning className={`${nunitoSans.variable} h-full antialiased`}>
      <head>
        <ColorThemeScript nonce={nonce} />
      </head>
      <body className="min-h-full flex flex-col overflow-x-hidden" suppressHydrationWarning>
        <ThemeProvider nonce={nonce}>
          <ColorThemeProvider>
            <TooltipProvider>
              {children}
              <Toaster />
            </TooltipProvider>
          </ColorThemeProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}

```
