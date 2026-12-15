---
name: Michikan Static Site
description: Typesetting paper, deterministic linting diagnostics, and architectural hairline geometry for www.michikan.dev.
colors:
  electric-violet: "oklch(0.45 0.235 293.1)"
  electric-violet-dark: "oklch(0.45 0.241 293.1)"
  link-violet-dark: "oklch(0.81 0.12 293.1)"
  violet-ink-on-primary: "oklch(0.98 0.012 308)"
  archival-tex-paper: "oklch(0.985 0.006 85)"
  sheet-white: "oklch(1 0 0)"
  carbon-ink: "oklch(0.185 0.008 240)"
  warm-parchment: "oklch(0.928 0.011 85)"
  parchment-tint: "oklch(0.95 0.009 85)"
  slate-ink-muted: "oklch(0.435 0.012 230)"
  hairline-rule: "oklch(0.885 0.012 85)"
  input-rule: "oklch(0.855 0.012 85)"
  carbon-slate-dark: "oklch(0.155 0.006 240)"
  sheet-slate-dark: "oklch(0.205 0.008 235)"
  warm-ink-dark: "oklch(0.968 0.005 85)"
  slate-surface-dark: "oklch(0.255 0.009 235)"
  slate-muted-dark: "oklch(0.245 0.009 235)"
  slate-muted-ink-dark: "oklch(0.715 0.014 235)"
  hairline-rule-dark: "oklch(1 0 0 / 12%)"
  input-rule-dark: "oklch(1 0 0 / 16%)"
  lint-amber: "oklch(0.555 0.163 48.998)"
  lint-amber-bg: "oklch(0.962 0.059 95.617)"
  lint-red: "oklch(0.505 0.213 27.518)"
  lint-red-bg: "oklch(0.936 0.032 17.717)"
  lint-green: "oklch(0.527 0.154 150.069)"
  lint-green-bg: "oklch(0.962 0.044 156.743)"
  lint-amber-dark: "oklch(0.879 0.169 91.605)"
  lint-amber-bg-dark: "oklch(0.279 0.077 45.635)"
  lint-red-dark: "oklch(0.808 0.114 19.571)"
  lint-red-bg-dark: "oklch(0.258 0.092 26.042)"
  lint-green-dark: "oklch(0.871 0.15 154.449)"
  lint-green-bg-dark: "oklch(0.266 0.065 152.934)"
typography:
  display:
    fontFamily: "Geist Variable, sans-serif"
    fontSize: "3rem"
    fontWeight: 600
    lineHeight: 1.12
    letterSpacing: "-0.025em"
  headline:
    fontFamily: "Geist Variable, sans-serif"
    fontSize: "1.875rem"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.025em"
  title:
    fontFamily: "Geist Variable, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "-0.015em"
  body:
    fontFamily: "Geist Variable, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.625
    letterSpacing: "0em"
  prose:
    fontFamily: "Geist Variable, sans-serif"
    fontSize: "1.0625rem"
    fontWeight: 400
    lineHeight: 1.75
    letterSpacing: "0em"
  label:
    fontFamily: "Geist Mono Variable, monospace"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.4
    letterSpacing: "0em"
rounded:
  sm: "0.25rem"
  md: "0.375rem"
  lg: "0.5rem"
  pill: "1.5rem"
spacing:
  xs: "0.25rem"
  sm: "0.5rem"
  md: "1rem"
  lg: "1.5rem"
  xl: "2rem"
  2xl: "3.5rem"
  3xl: "6rem"
components:
  button-primary:
    backgroundColor: "{colors.electric-violet}"
    textColor: "{colors.violet-ink-on-primary}"
    rounded: "{rounded.md}"
    padding: "0 0.875rem"
    height: "2.25rem"
  button-primary-lg:
    backgroundColor: "{colors.electric-violet}"
    textColor: "{colors.violet-ink-on-primary}"
    rounded: "{rounded.md}"
    padding: "0 1.125rem"
    height: "2.5rem"
  button-outline:
    backgroundColor: "{colors.sheet-white}"
    textColor: "{colors.carbon-ink}"
    rounded: "{rounded.md}"
    padding: "0 0.875rem"
    height: "2.25rem"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.carbon-ink}"
    rounded: "{rounded.md}"
    padding: "0 0.875rem"
    height: "2.25rem"
  card-sheet:
    backgroundColor: "{colors.sheet-white}"
    textColor: "{colors.carbon-ink}"
    rounded: "{rounded.lg}"
    padding: "1.5rem"
  badge-secondary:
    backgroundColor: "{colors.warm-parchment}"
    textColor: "{colors.carbon-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "0.125rem 0.5rem"
    height: "1.25rem"
  badge-lint-amber:
    backgroundColor: "{colors.lint-amber-bg}"
    textColor: "{colors.lint-amber}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "0.125rem 0.5rem"
  sandbox-frame:
    backgroundColor: "{colors.sheet-white}"
    textColor: "{colors.carbon-ink}"
    rounded: "{rounded.lg}"
    height: "45rem"
---

# Design System: Michikan Static Site

## Overview

**Creative North Star: "The Typeset Linter Sheet"**

Michikan's public site (`www.michikan.dev`) treats technical resume craft like an engineering specification sheet: warm archival TeX paper and crisp carbon ink in light mode, carbon slate and warm ink in dark mode, `1px` typesetting margin rules that frame every route, and monospace rule diagnostics (`−10`, `−5`, `−2`, `0–100`) that read like compiler output rather than marketing copy.

Every layout decision optimizes for skeptical software engineers who care about deterministic formatting (`r/EngineeringResumes` single-column LaTeX) and verifiable facts. Instead of dark-purple SaaS theater—WebGL backgrounds, fake macOS window dots, gradient display headlines, `DM Sans`, `rounded-4xl` bubble cards, or invented social proof—surfaces sit flat on a fixed `MarginGridBackdrop` grid with crisp `6px` (`0.375rem`) control radii, `8px` (`0.5rem`) sheet corners, and strict contrast across light and dark modes.

**Key Characteristics:**

- Archival TeX paper (`#FBF9F5`) in light mode paired with high-contrast carbon slate (`#0B0D0F`) in dark mode, framed by static `1px` margin hairlines across all routes.
- Consolidated `Geist Variable` and `Geist Mono Variable` type system with `tabular-nums` on every rule penalty, price, date, and diagnostic table cell.
- Architectural `6px` (`0.375rem`) interactive control radius and `8px` (`0.5rem`) sheet radius, eliminating oversized `rounded-4xl` pill bubbles.
- Strict WCAG 2.1 AA contrast across light and dark modes, including dedicated dark-mode link violet (`oklch(0.81 0.12 293.1)`) and accessible diagnostic colors.

## Colors

A disciplined paper-and-ink neutral ground holds focus on typography and structured diagnostics, with Electric Violet reserved strictly for action and active state and semantic amber/red/green reserved strictly for linter findings and plan verification.

### Primary

- **Electric Violet** (`colors.electric-violet`, `#5B10C2` / `colors.electric-violet-dark` in dark mode): Used exclusively for primary call-to-action fills (`Try Live Builder`, `Get Started`, `Get Pro`), active navigation underline markers, focus rings, text selection tint, and inline light-mode links.
- **Link Violet Dark** (`colors.link-violet-dark`): Lightened high-contrast violet (`oklch(0.81 0.12 293.1)`) applied to `--link` and `--ring` in dark mode so inline hyperlinks and focus rings maintain WCAG 2.1 AA contrast against carbon slate surfaces.
- **Violet Ink on Primary** (`colors.violet-ink-on-primary`): Crisp near-white text placed on Electric Violet button fills.

### Neutral

- **Archival TeX Paper** (`colors.archival-tex-paper`, `#FBF9F5`): Primary page background in light mode, evoking warm cotton typesetting paper without harsh pure-white glare.
- **Sheet White** (`colors.sheet-white`): Elevated sheet surface for cards, pricing ledgers, and the embedded live sandbox frame in light mode.
- **Carbon Ink** (`colors.carbon-ink`): Primary heading, body, and table foreground ink in light mode.
- **Warm Parchment & Parchment Tint** (`colors.warm-parchment`, `colors.parchment-tint`): Secondary button fills, blog tag pills, diagnostic header bars (`bg-muted/40`), and inline code backgrounds in light mode.
- **Slate Ink Muted** (`colors.slate-ink-muted`): Secondary descriptions, table column headers, and metadata captions in light mode.
- **Hairline & Input Rules** (`colors.hairline-rule`, `colors.input-rule`): `1px` structural dividers, card borders, `MarginGridBackdrop` margin lines, and outline button strokes in light mode.
- **Carbon Slate Dark & Sheet Slate Dark** (`colors.carbon-slate-dark` `#0B0D0F`, `colors.sheet-slate-dark`): Primary dark-mode page canvas and card/sheet container fill.
- **Warm Ink Dark & Slate Muted Ink Dark** (`colors.warm-ink-dark`, `colors.slate-muted-ink-dark`): Primary and secondary dark-mode ink maintaining readable contrast against slate surfaces.
- **Dark Surface & Hairline Tokens** (`colors.slate-surface-dark`, `colors.slate-muted-dark`, `colors.hairline-rule-dark`, `colors.input-rule-dark`): Dark-mode secondary/muted surfaces and translucent white `12%`/`16%` hairline borders.

### Semantic Diagnostics

- **Lint Amber & Amber Tint** (`colors.lint-amber`, `colors.lint-amber-bg`; dark: `colors.lint-amber-dark`, `colors.lint-amber-bg-dark`): Medium-severity (`−5`) penalties, lint flag count badges (`3 lint flags`), and 404 status indicator dot.
- **Lint Red & Red Tint** (`colors.lint-red`, `colors.lint-red-bg`; dark: `colors.lint-red-dark`, `colors.lint-red-bg-dark`): High-severity (`−10`) audit penalties and destructive alert/action states.
- **Lint Green & Green Tint** (`colors.lint-green`, `colors.lint-green-bg`; dark: `colors.lint-green-dark`, `colors.lint-green-bg-dark`): Verified checklist icons in Free/Pro pricing ledgers and live sandbox active indicator dot.

### Named Rules

**The Violet Restraint Rule.** Electric Violet (`oklch(0.45 0.235 293.1)`, `#5B10C2`) is reserved strictly for primary CTAs, active navigation markers, focus rings, and text links (`oklch(0.81 0.12 293.1)` in dark mode). Never use it for decorative section backgrounds, icon containers, or pricing checklist icons.

**The Diagnostic Color Separation Rule.** Reserve lint amber, lint red, and lint green strictly for deterministic rule diagnostics (`−10` High, `−5` Medium, live indicator dots, and verified plan inclusions)—never as decorative marketing flair.

## Typography

**Display Font:** `Geist Variable` (with `sans-serif` fallback)
**Body Font:** `Geist Variable` (with `sans-serif` fallback)
**Label/Mono Font:** `Geist Mono Variable` (with `monospace` fallback)

**Character:** A single geometric sans-serif paired with its matched monospace face eliminates multi-font clutter (no `DM Sans`) and keeps editorial headlines and compiler-style diagnostics optically locked on the same x-height.

### Hierarchy

- **Display** (`600`, `1.875rem` to `3rem` / `text-3xl sm:text-4xl md:text-5xl`, `1.12` line-height, `-0.025em` tracking): Landing hero `<h1>` (`max-w-3xl`, `text-wrap: balance`).
- **Headline** (`600`, `1.5rem` to `1.875rem` / `text-2xl sm:text-3xl`, `1.2` line-height, `-0.025em` tracking): Section headings (`One connected workflow`, `Unlimited resumes and PDFs for $0`, `Inspectable code. Zero model training.`) and blog/legal page titles (`text-4xl`).
- **Title** (`600`, `1.125rem` to `1.25rem` / `text-lg` to `text-xl`, `1.3` line-height, `-0.015em` tracking): Feature pillar card titles, pricing tier names (`Free`, `Pro`), and blog card titles.
- **Body** (`400`, `1rem`, `1.625` line-height): UI descriptions and lead copy (`max-w-xl` to `max-w-[65ch]`, `text-wrap: pretty`).
- **Prose (`.typeset`)** (`400`, `1rem` mobile / `1.0625rem` at `>=48rem`, `1.75` line-height, `1.25em` vertical flow): Blog post articles and legal documents, with `.typeset--legal` constraining prose paragraphs and headings to a `36rem` (`576px`) reading measure.
- **Label / Diagnostic** (`500`, `0.75rem` to `0.8125rem`, `1.4` line-height, `Geist Mono Variable`): Rule codes (`PRONOUN`, `BANNED_VERB`), severity tags, pricing numbers, dates, reading times, and metadata micro-lines.

### Named Rules

**The Tabular Ledger Rule.** Every score penalty (`−10`, `−5`, `−2`), price (`$0`, `$5`), date stamp, and rule table cell uses `tabular-nums` (`font-variant-numeric: tabular-nums`) in `Geist Mono Variable` so vertical columns never jitter.

**The Typeset Measure Rule.** Long-form prose on blog articles and legal pages renders inside `.typeset` (`1.75` line-height, `1.25em` vertical flow) and `.typeset--legal` (`36rem` max measure) with `.typeset-scroll` wrappers around wide tables so reading rhythm never collapses.

## Layout

Pages sit inside a centered `max-w-6xl` (`72rem`) primary column with `px-4 sm:px-6` horizontal padding, framed across every route by `MarginGridBackdrop`—a fixed, pointer-events-none `1px` hairline grid (`border-border/45`) aligned to the `4rem` (`64px`) navbar border and the `72rem` outer margins with `20px` tick crosshairs at the top corners.

Focused reading routes narrow cleanly inside that outer frame: `max-w-5xl` (`64rem`) for the 2-column `/blog` index, `max-w-3xl` (`48rem`) for `/terms`, `/privacy`, `/refund`, and `/404`, and `max-w-2xl` (`42rem`) for individual `/blog/[slug]` articles. Section vertical spacing follows a `mb-20` (`5rem`) to `mb-24` (`6rem`) rhythm, with `scroll-mt-20` (`5rem`) on anchored sections and `scroll-margin-block-start: 5.5rem` on `.typeset` heading anchors so sticky header jumps never clip titles.

Responsive grids adapt structurally rather than shrinking desktop widgets:

- **Hero Sandbox (`#try-workspace`):** Desktop (`md+`, `>=768px`) renders the live `/try` iframe inside an `h-[min(720px,calc(100vh-5.5rem))]` (`min-h-[520px]`) sheet; mobile (`<768px`) swaps in a compact Live Lint & LaTeX Preview sheet to avoid nested iframe scroll-traps.
- **3-Pillar Workflow:** Pillar 1 uses an asymmetric `lg:grid-cols-12` (`5 / 7`) split pairing narrative copy with a live-style rule table; Pillars 2 and 3 pair in an asymmetric `7 / 5` `lg:grid-cols-12` row.
- **Typeset Tables (`.typeset-scroll`):** Wide markdown tables wrap in `.typeset-table-block` + `.typeset-scroll` (`overscroll-behavior-x: contain`, `min-width: 48rem` table width) with a mobile-only scroll hint (`.typeset-table-hint`) hidden at `>=48rem`.

### Named Rules

**The Static Margin Frame Rule.** Every route inherits the static `MarginGridBackdrop` hairline frame at `z-0`; never replace it with animated shaders, parallax gradients, or floating blobs.

## Elevation & Depth

This system is flat by default: depth is communicated through `1px` `border-border` hairlines and subtle paper-to-sheet tonal contrast (`--background` archival paper vs `--card` crisp white sheet vs `bg-muted/40` diagnostic header bars), never heavy drop shadows or glowing cards.

### Shadow Vocabulary

- **Subtle Sheet Shadow** (`shadow-sm` / `0 1px 2px 0 rgb(0 0 0 / 0.05)`): Applied sparingly only to the hero `#try-workspace` sandbox frame and the `/404` diagnostic sheet.
- **Inner Paper Preview Shadow** (`shadow-xs` / `0 1px 2px 0 rgb(0 0 0 / 0.05)`): Applied to the miniature resume sheet inside the sandbox loading skeleton.
- **Focus Skip-Link Elevation** (`shadow-lg`): Applied exclusively to the keyboard-revealed `Skip to main content` link (`z-[100]`) so it clears the sticky `backdrop-blur-md` navbar (`z-50`).

### Named Rules

**The Flat-By-Default Rule.** Feature cards, pricing ledgers, and blog cards are flat at rest with `1px` hairline borders and zero hover lift or glow shadows.

## Shapes

Form language is crisp, rectilinear, and architectural—mirroring a typeset page and terminal diagnostic frame rather than consumer rounded pills:

- **Interactive Controls (`6px` / `0.375rem`):** All buttons, navbar links, and icon buttons share `--radius` (`rounded-md`).
- **Structural Sheets (`8px` / `0.5rem`):** Feature cards, pricing ledgers, blog cards, sandbox frame, and `.typeset` media/code blocks use `rounded-lg`.
- **Inline Chips & Links (`4px` / `0.25rem`):** Diagnostic severity badges (`3 lint flags`, `Medium`, `Low`), inline code spans, and focus-ringed inline links use `rounded` / `rounded-sm`.
- **Metadata Tags (`24px` / `1.5rem`):** Small `h-5` (`20px`) `<Badge>` blog tags use `rounded-3xl`; oversized `rounded-4xl` pill bubbles on cards or buttons are strictly absent.
- **Status Dots (`50%`):** `rounded-full` is restricted exclusively to `size-2` (`8px`) diagnostic indicator dots.

### Named Rules

**The Architectural Corner Rule.** Keep controls at `6px` (`0.375rem`) and container sheets at `8px` (`0.5rem`); never inflate cards or CTAs into `rounded-4xl` bubbles.

## Components

### Buttons

Crisp `6px` (`0.375rem`) rectangular triggers built on `buttonVariants()` so `<a>` navigation links and `<button>` actions share identical geometry without ever nesting `<button>` inside `<a>`.

- **Shape:** Architectural rectangle (`0.375rem` / `6px` radius).
- **Primary:** Electric Violet fill (`colors.electric-violet`) with light ink (`colors.violet-ink-on-primary`), `h-9` (`2.25rem`, `px-3.5`) default or `h-10` (`2.5rem`, `px-4.5`) large.
- **Hover / Focus / Active:** `90%` primary opacity on hover, `3px` translucent violet focus ring (`ring-ring/30` + `border-ring`), and `1px` downward press (`translate-y-px`) on active click.
- **Outline / Secondary / Ghost / Link:** `outline` pairs a `1px` `--input` stroke and `--card` fill (`hover:bg-muted`); `ghost` stays transparent until `hover:bg-muted`; `link` renders underlined `--link` text.

### Chips & Diagnostic Badges

Compact metadata tags and monospace rule indicators.

- **Metadata Badge (`<Badge>`):** `h-5` (`1.25rem`), `rounded-3xl`, `px-2 py-0.5`, `text-xs font-medium`; default `secondary` uses `--secondary` fill and `--secondary-foreground` ink.
- **Severity Chip:** `rounded` (`0.25rem`), `px-2 py-0.5`, `font-mono text-xs tabular-nums`; Medium severity pairs `border-lint-amber/25`, `bg-lint-amber-bg`, and `text-lint-amber`, while Low severity uses `border-border`, `bg-muted/50`, and `text-muted-foreground`.

### Cards / Sheets

Flat, hairline-bordered containers for workflows, pricing ledgers, and blog entries.

- **Corner Style:** `0.5rem` (`8px` / `rounded-lg`).
- **Background:** `--card` (`colors.sheet-white` light / `colors.sheet-slate-dark` dark).
- **Shadow Strategy:** Flat (`none`), except `shadow-sm` on the hero sandbox and `/404` frames.
- **Border:** `1px solid` `--border` (`border-primary/40` on the highlighted Pro ledger).
- **Internal Padding:** `1.5rem` (`p-6`) on mobile, `2rem` (`sm:p-8`) on feature/pricing sheets; `1rem` (`--card-spacing: 1rem`) on compact `size="sm"` `<Card>` variants.

### Navigation

Sticky `4rem` (`64px`) top bar (`navbar.astro`) and clean multi-column footer (`Layout.astro`).

- **Style & Typography:** `sticky top-0 z-50 border-b border-border/70 bg-background/85 backdrop-blur-md`; brand mark (`michikan-icon.svg`) + `Geist Variable` bold `1.125rem` wordmark; center links (`Pricing`, `Blog`, `GitHub`) in `0.875rem` medium.
- **Active / Hover States:** Active route (`Blog`) carries `text-foreground underline decoration-primary decoration-2 underline-offset-4`; inactive links transition from `text-muted-foreground` to `hover:bg-muted/60 hover:text-foreground`.
- **Theme Switcher & Mobile Drawer:** 3-state theme cycle (`system`, `light`, `dark`) with `size-11 sm:size-9` target; `<sm` (`<640px`) mobile drawer opens below the header with `min-h-11` (`44px`) touch targets and Escape-key focus restoration.

### Signature Component: Live Sandbox Frame (`#try-workspace`)

Framed live `/try` embed on desktop (`md+`) with honest state overlays and zero fake window chrome.

- **Diagnostic Header:** `border-b border-border bg-muted/40 px-4 py-1.5` housing a static `size-2` emerald status dot (never `animate-pulse` and never three macOS traffic-light dots), `Geist Mono Variable` label (`Live Sandbox · Pre-loaded sample · No signup required`), and `min-h-11` `Open full screen` link.
- **States:** `#try-skeleton` static two-column loading state (`Personal Info` / `Skills` / `Experience` / `Education` tabs + miniature paper preview), `#try-fallback` `8.5s` timeout/CSP recovery with `Open Live Sandbox` and `Retry`, `<noscript>` fallback, and `postMessage` theme synchronization (`michikan-theme`).

## Do's and Don'ts

### Do:

- **Do** reserve Electric Violet (`oklch(0.45 0.235 293.1)`) strictly for primary CTAs, active navigation markers, focus rings, and text links (`oklch(0.81 0.12 293.1)` in dark mode).
- **Do** wrap all long-form markdown content in `.typeset` (and `.typeset--legal` on policy pages) with `.typeset-scroll` around wide tables.
- **Do** use `buttonVariants()` directly on `<a>` elements whenever a link is styled as a button.
- **Do** apply `font-mono` (`Geist Mono Variable`) and `tabular-nums` to all score penalties, rule codes, pricing amounts, and timestamps.
- **Do** mark all decorative icons, status dots, and `MarginGridBackdrop` with `aria-hidden="true"`.

### Don't:

- **Don't** nest `<button>` elements inside `<a>` tags, or drop below `44px` (`min-h-11` / `size-11`) on mobile touch controls.
- **Don't** add eyebrow/kicker labels above headings, decorative `01/02/03` section numbers, gradient text, neon glows, fake macOS browser dots, or `animate-pulse` icons.
- **Don't** load `DM Sans` or inflate buttons and cards to `rounded-4xl` pill shapes.
- **Don't** invent customer testimonials, user counts, recruiter quotes, or outcome benchmarks.
- **Don't** use lint amber, red, or green as decorative accents outside diagnostic severity badges, status dots, or verified plan checkmarks.
