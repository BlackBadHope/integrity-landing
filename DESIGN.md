<!-- Generated via Google Stitch MCP (Project 2475338103211552670, Screens d218c98b8dde49a39fbd7692ec90a996 & 96efddb9fd024174a08b08ba0ab0bb81) + XYZ Matrix xyz-stitch-integrityharness-20270101 (153/153 LIVE_DIRECT, Global Optimal X1=A,X2=A,X3=A) -->

---
name: Integrity Harness
colors:
  surface: '#0e131e'
  surface-dim: '#0e131e'
  surface-bright: '#343945'
  surface-container-lowest: '#080e18'
  surface-container-low: '#161c26'
  surface-container: '#1a202a'
  surface-container-high: '#242a35'
  surface-container-highest: '#2f3540'
  on-surface: '#dde2f1'
  on-surface-variant: '#bbcac3'
  inverse-surface: '#dde2f1'
  inverse-on-surface: '#2b313c'
  outline: '#86948e'
  outline-variant: '#3c4a45'
  surface-tint: '#56dcb9'
  primary: '#ebfff6'
  on-primary: '#00382c'
  primary-container: '#71f4d0'
  on-primary-container: '#006f59'
  inverse-primary: '#006b56'
  secondary: '#e7c26a'
  on-secondary: '#3e2e00'
  secondary-container: '#6e5300'
  on-secondary-container: '#eec970'
  tertiary: '#fff9f8'
  on-tertiary: '#601310'
  tertiary-container: '#ffd4cf'
  on-tertiary-container: '#a1443b'
  error: '#ffb4ab'
  on-error: '#690005'
  error-container: '#93000a'
  on-error-container: '#ffdad6'
  primary-fixed: '#76f9d5'
  primary-fixed-dim: '#56dcb9'
  on-primary-fixed: '#002018'
  on-primary-fixed-variant: '#005140'
  secondary-fixed: '#ffdf96'
  secondary-fixed-dim: '#e7c26a'
  on-secondary-fixed: '#251a00'
  on-secondary-fixed-variant: '#5a4400'
  tertiary-fixed: '#ffdad6'
  tertiary-fixed-dim: '#ffb4ab'
  on-tertiary-fixed: '#410002'
  on-tertiary-fixed-variant: '#7e2a24'
  background: '#0e131e'
  on-background: '#dde2f1'
  surface-variant: '#2f3540'
typography:
  headline-lg:
    fontFamily: Outfit
    fontSize: 48px
    fontWeight: '600'
    lineHeight: 56px
    letterSpacing: -0.025em
  headline-lg-mobile:
    fontFamily: Outfit
    fontSize: 32px
    fontWeight: '600'
    lineHeight: 40px
    letterSpacing: -0.02em
  headline-md:
    fontFamily: Outfit
    fontSize: 32px
    fontWeight: '500'
    lineHeight: 40px
    letterSpacing: -0.02em
  headline-sm:
    fontFamily: Outfit
    fontSize: 22px
    fontWeight: '500'
    lineHeight: 30px
    letterSpacing: -0.01em
  body-lg:
    fontFamily: Inter
    fontSize: 18px
    fontWeight: '400'
    lineHeight: 28px
  body-md:
    fontFamily: Inter
    fontSize: 15px
    fontWeight: '400'
    lineHeight: 24px
  body-sm:
    fontFamily: Inter
    fontSize: 13px
    fontWeight: '400'
    lineHeight: 20px
  label-md:
    fontFamily: JetBrains Mono
    fontSize: 13px
    fontWeight: '500'
    lineHeight: 18px
    letterSpacing: 0.01em
  label-sm:
    fontFamily: JetBrains Mono
    fontSize: 11px
    fontWeight: '500'
    lineHeight: 16px
    letterSpacing: 0.02em
  mono-code:
    fontFamily: JetBrains Mono
    fontSize: 13px
    fontWeight: '400'
    lineHeight: 20px
rounded:
  sm: 0.125rem
  DEFAULT: 0.25rem
  md: 0.375rem
  lg: 0.5rem
  xl: 0.75rem
  full: 9999px
spacing:
  gutter: 1.5rem
  margin: 2rem
  space-xs: 0.25rem
  space-sm: 0.5rem
  space-md: 1rem
  space-lg: 1.5rem
  space-xl: 3rem
---

## Brand & Style

This design system embodies a **Precision Cryptographic Instrument** aesthetic tailored for **Integrity Harness**, a local-first, open-source Anti-Theater verification gate for AI coding agents. The target audience consists of security-conscious software engineers, systems architects, and AI infrastructure developers who demand verifiable proof over marketing theater.

The emotional response is calm, clinical certainty. Every surface, border, and typographic choice communicates deterministic rigor—like a hardware security module or an oscilloscope readout.

The visual style blends **Minimalism** with **High-Contrast / Technical Precision**:
- **Anti-Template Craft:** Zero uppercase eyebrow kickers, zero glowing neon blobs, zero cookie-cutter icon cards, and zero decorative gradients.
- **Generous Dark Breathing Space:** Deep obsidian negative space isolates cryptographic proofs, diffs, and verification states so the operator's eye lands immediately on what matters.
- **Hairline Structural Discipline:** Razor-thin 1px borders and subtle tonal shifts between elevated slate surfaces define hierarchy without visual noise.

## Colors

The design system operates strictly in **dark mode**, anchored by a deep obsidian ground (`#050a14`) that eliminates glare during extended terminal and verification sessions.

- **Primary (`#71f4d0`):** Emerald-mint verification signal. Reserved exclusively for verified states, valid Ed25519 signatures, passing gates, and primary interactive actions. Never used as a decorative glow.
- **Secondary (`#f0cb72`):** Warm amber caution. Indicates pending verification, unconfirmed agent diffs, or policy warnings requiring operator review.
- **Tertiary (`#ff8c80`):** Crimson tamper fault. Reserved for hash mismatches, broken chains, failed gates, and destructive actions.
- **Neutral (`#050a14`):** Deep obsidian ground, paired with elevated slate surfaces (`#0b1426` for primary containers and `#101c34` for interactive or nested panels). Hairline borders use low-opacity slate-white (`rgba(255, 255, 255, 0.08)` default, `rgba(255, 255, 255, 0.14)` on hover).
- **Text Hierarchy:** Primary text uses crisp off-white (`#f1f5f9`), secondary text uses muted slate (`#94a3b8`), and cryptographic metadata uses `#64748b`.

## Typography

Typography pairs geometric precision with clinical legibility:
- **Headings (`Outfit`):** Used for all display and section headings. Tight negative letter-spacing (`-0.025em` to `-0.01em`) gives titles a machined, architectural presence. Never pair headings with uppercase eyebrow kickers above them.
- **Body (`Inter`):** Neutral, high-legibility sans-serif for documentation, policy explanations, and gate summaries.
- **Monospace (`JetBrains Mono`):** Used for SHA-256 hashes, Ed25519 receipts, CLI commands, timestamps, and status labels. All numeric and hash readouts must enforce `font-variant-numeric: tabular-nums` so columns of hashes and timestamps align vertically without jitter.

## Layout & Spacing

The design system uses a **12-column fluid grid** constrained to a `1280px` maximum container width, centered within generous obsidian margins.

- **Desktop (`>= 1024px`):** 12 columns with `1.5rem` (`24px`) gutters and `2rem` (`32px`) outer margins. Major sections are separated by `4rem` to `6rem` of vertical breathing space.
- **Tablet (`768px - 1023px`):** 8 columns with `1.5rem` gutters and `1.5rem` outer margins. Two-column verification splits (e.g., CLI command beside Ed25519 receipt) stack cleanly when horizontal space drops below `900px`.
- **Mobile (`< 768px`):** 4 columns with `1rem` (`16px`) gutters and `1rem` outer margins. Long SHA-256 hashes truncate cleanly with middle-ellipsis or wrap inside scrollable monospace containers without breaking viewport width.

## Elevation & Depth

Hierarchy is established through **tonal surface layering** and **low-contrast 1px hairline borders**—never drop shadows or glowing blurs.

- **Ground (`#050a14`):** The base canvas.
- **Surface 1 (`#0b1426`):** Primary cards, verification panels, and terminal blocks, framed by a `1px solid rgba(255, 255, 255, 0.08)` hairline border.
- **Surface 2 (`#101c34`):** Nested interactive elements, active tabs, and hovered rows, framed by `1px solid rgba(255, 255, 255, 0.14)`.
- **Zero Glow:** No ambient neon blurs, radial gradients, or box-shadow halos behind status indicators or cards.

## Shapes

The design system uses **Soft (`1`)** corner geometry—crisp, machined edges with `0.25rem` (`4px`) base radius, `0.5rem` (`8px`) for `rounded-lg` containers, and `0.75rem` (`12px`) for `rounded-xl` outer panels. This avoids both harsh 0px brutalism and soft consumer pill shapes, reinforcing the feel of a precision instrument.

## Components

- **Buttons:**
  - *Primary:* Solid `#71f4d0` fill with `#050a14` dark text, `0.25rem` radius, `JetBrains Mono` `label-md` text. No box-shadow.
  - *Secondary / Ghost:* `#0b1426` or transparent background with `1px solid rgba(255, 255, 255, 0.14)` hairline border and `#f1f5f9` text; border shifts to `rgba(113, 244, 208, 0.4)` on hover.
- **Verification Badges & Chips:** Compact `0.25rem` radius pills using `label-sm` monospace. Verified uses `#71f4d0` text on `rgba(113, 244, 208, 0.08)` with a `1px solid rgba(113, 244, 208, 0.25)` border. Caution uses `#f0cb72` and Tamper Fault uses `#ff8c80` with the same 8% fill / 25% border ratio.
- **Cards & Receipt Panels:** `#0b1426` surface with `1px solid rgba(255, 255, 255, 0.08)` border, `1.5rem` internal padding, and `0.5rem` radius. Avoid cookie-cutter icon-topper cards; lead directly with the cryptographic artifact, metric, or concise `Outfit` heading.
- **CLI & Hash Blocks:** `#050a14` recessed well inside `#0b1426` containers, `1px solid rgba(255, 255, 255, 0.08)` border, `mono-code` typography with `tabular-nums`, and a minimal copy-to-clipboard trigger.
- **Lists & Tables:** Hairline `1px solid rgba(255, 255, 255, 0.06)` row dividers, generous `0.75rem` vertical row padding, and `#101c34` hover state.
- **Input Fields & Checkboxes:** `#050a14` background, `1px solid rgba(255, 255, 255, 0.14)` border, `0.25rem` radius. Focus state transitions the hairline border to `#71f4d0` without outer glow rings. Checkboxes and radio buttons use crisp `1px` borders with `#71f4d0` active fills.
