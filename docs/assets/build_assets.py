#!/usr/bin/env python3
"""Deterministic SVG asset generator for BlackBadHope/integrity-landing.

Stdlib-only Python 3.10+. Generates Dark/Light Hero Banners, Architecture
Diagrams, and self-hosted badges matching the Integrity Harness Design System.
"""

from __future__ import annotations

import xml.etree.ElementTree as ET
from pathlib import Path
from xml.sax.saxutils import escape

OUT_DIR = Path(__file__).resolve().parent

SANS = "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"
MONO = "ui-monospace, 'Cascadia Code', 'JetBrains Mono', 'Fira Code', SFMono-Regular, Menlo, Consolas, monospace"

THEMES = {
    "dark": {
        "bg0": "#090D13",
        "bg1": "#0D1726",
        "bg2": "#0A201B",
        "surface": "#10141C",
        "surface2": "#131822",
        "surface3": "#0B0E14",
        "dot": "#1E293B",
        "dot_op": "0.65",
        "frame": "#263042",
        "border": "#222A38",
        "border2": "#323E52",
        "text": "#E6EDF5",
        "text_strong": "#F8FAFC",
        "muted": "#8B97A8",
        "dim": "#5C6778",
        "pill_bg": "#111A28",
        "pill_stroke": "#263448",
        "accent": "#2DD4A8",
        "accent2": "#58A6FF",
        "amber": "#F0B429",
        "violet": "#A78BFA",
        "crimson": "#EF4444",
        "glow_op": "0.24",
        "orbit": "#334155",
        "arrow": "#64748B",
        "tag_bg": "#0F2924",
        "tag_stroke": "#2DD4A8",
        "tag_text": "#5EEAD4",
        "badge_l": "#1E293B",
        "badge_lt": "#E2E8F0",
        "box_hdr_bg": "#162030",
    },
    "light": {
        "bg0": "#FFFFFF",
        "bg1": "#F6F9FC",
        "bg2": "#E6FBF4",
        "surface": "#FFFFFF",
        "surface2": "#F8FAFC",
        "surface3": "#F1F5F9",
        "dot": "#CBD5E1",
        "dot_op": "0.55",
        "frame": "#D0D7DE",
        "border": "#CBD5E1",
        "border2": "#94A3B8",
        "text": "#0F172A",
        "text_strong": "#020617",
        "muted": "#475569",
        "dim": "#64748B",
        "pill_bg": "#FFFFFF",
        "pill_stroke": "#CBD5E1",
        "accent": "#0D9488",
        "accent2": "#2563EB",
        "amber": "#D97706",
        "violet": "#7C3AED",
        "crimson": "#DC2626",
        "glow_op": "0.14",
        "orbit": "#94A3B8",
        "arrow": "#64748B",
        "tag_bg": "#CCFBF1",
        "tag_stroke": "#0D9488",
        "tag_text": "#0F766E",
        "badge_l": "#1E293B",
        "badge_lt": "#F8FAFC",
        "box_hdr_bg": "#EFF6FF",
    },
}


def four_arc_crest(cx: int, cy: int, theme: str) -> str:
    """BlackBadHope Integrity 4-Arc Crest + Global Edge Control-Plane Hub glyph."""
    t = THEMES[theme]
    # 4 quarter-arcs at r=68 around (cx, cy) with small visual gaps
    # Top-Right (#58A6FF), Bottom-Right (#F0B429), Bottom-Left (#A78BFA), Top-Left (#2DD4A8)
    arc_tr = f"M {cx + 11} {cy - 67} A 68 68 0 0 1 {cx + 67} {cy - 11}"
    arc_br = f"M {cx + 67} {cy + 11} A 68 68 0 0 1 {cx + 11} {cy + 67}"
    arc_bl = f"M {cx - 11} {cy + 67} A 68 68 0 0 1 {cx - 67} {cy + 11}"
    arc_tl = f"M {cx - 67} {cy - 11} A 68 68 0 0 1 {cx - 11} {cy - 67}"

    return f"""
  <g id="integrity-crest">
    <circle cx="{cx}" cy="{cy}" r="112" fill="url(#crestGlow)" opacity="{t['glow_op']}" />
    <circle cx="{cx}" cy="{cy}" r="80" fill="none" stroke="{t['orbit']}" stroke-width="1.4" stroke-dasharray="3 5" opacity="0.85" />
    <circle cx="{cx}" cy="{cy}" r="52" fill="{t['surface2']}" stroke="{t['border2']}" stroke-width="1.2" />

    <!-- 4 Signature Quarter-Arcs -->
    <path d="{arc_tr}" fill="none" stroke="#58A6FF" stroke-width="11.5" stroke-linecap="round" />
    <path d="{arc_br}" fill="none" stroke="#F0B429" stroke-width="11.5" stroke-linecap="round" />
    <path d="{arc_bl}" fill="none" stroke="#A78BFA" stroke-width="11.5" stroke-linecap="round" />
    <path d="{arc_tl}" fill="none" stroke="#2DD4A8" stroke-width="13" stroke-linecap="round" />

    <!-- Centerpiece: Global Edge Control-Plane Hub + 4 Edge Nodes -->
    <line x1="{cx}" y1="{cy}" x2="{cx}" y2="{cy - 28}" stroke="{t['accent']}" stroke-width="2.2" stroke-linecap="round" />
    <line x1="{cx}" y1="{cy}" x2="{cx + 28}" y2="{cy}" stroke="{t['accent2']}" stroke-width="2.2" stroke-linecap="round" />
    <line x1="{cx}" y1="{cy}" x2="{cx}" y2="{cy + 28}" stroke="{t['accent']}" stroke-width="2.2" stroke-linecap="round" />
    <line x1="{cx}" y1="{cy}" x2="{cx - 28}" y2="{cy}" stroke="{t['accent2']}" stroke-width="2.2" stroke-linecap="round" />
    <circle cx="{cx}" cy="{cy}" r="28" fill="none" stroke="{t['border2']}" stroke-width="1.2" stroke-dasharray="2 3" />

    <!-- 4 Edge Nodes -->
    <circle cx="{cx}" cy="{cy - 28}" r="5.5" fill="{t['surface']}" stroke="#2DD4A8" stroke-width="2.4" />
    <circle cx="{cx + 28}" cy="{cy}" r="5.5" fill="{t['surface']}" stroke="#58A6FF" stroke-width="2.4" />
    <circle cx="{cx}" cy="{cy + 28}" r="5.5" fill="{t['surface']}" stroke="#F0B429" stroke-width="2.4" />
    <circle cx="{cx - 28}" cy="{cy}" r="5.5" fill="{t['surface']}" stroke="#A78BFA" stroke-width="2.4" />

    <!-- Central Control-Plane Core Diamond -->
    <polygon points="{cx},{cy - 12} {cx + 12},{cy} {cx},{cy + 12} {cx - 12},{cy}" fill="{t['accent']}" stroke="{t['surface']}" stroke-width="2" />
    <circle cx="{cx}" cy="{cy}" r="3.2" fill="{t['surface']}" />
  </g>"""


def build_banner(theme: str) -> str:
    t = THEMES[theme]
    pills = [
        ("Cloudflare Pages + Functions", t["accent"]),
        ("38 tests passing (30 JS + 8 Py)", t["accent2"]),
        ("0 runtime deps · Web Crypto", t["amber"]),
        ("Strict self-only CSP", t["violet"]),
    ]

    pill_svg = []
    px = 290
    py = 258
    for label, dot_color in pills:
        w = int(len(label) * 7.4) + 34
        pill_svg.append(
            f'  <g transform="translate({px},{py})">'
            f'<rect width="{w}" height="32" rx="16" fill="{t["pill_bg"]}" stroke="{t["pill_stroke"]}" stroke-width="1.1" />'
            f'<circle cx="15" cy="16" r="4.2" fill="{dot_color}" />'
            f'<text x="27" y="20.5" font-family="{MONO}" font-size="12" font-weight="600" fill="{t["text"]}">{escape(label)}</text>'
            f"</g>"
        )
        px += w + 12

    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 340" width="1280" height="340" role="img" aria-labelledby="title desc">
  <title id="title">integrity-landing — Integrity Harness Cloud Control Plane</title>
  <desc id="desc">Hero banner for BlackBadHope/integrity-landing, the Cloudflare Pages UI and Edge Control Plane API powering integrityharness.dev.</desc>
  <defs>
    <linearGradient id="hero" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="{t['bg0']}" />
      <stop offset="55%" stop-color="{t['bg1']}" />
      <stop offset="100%" stop-color="{t['bg2']}" />
    </linearGradient>
    <radialGradient id="crestGlow" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#2DD4A8" stop-opacity="0.95" />
      <stop offset="100%" stop-color="#2DD4A8" stop-opacity="0" />
    </radialGradient>
    <pattern id="dots" width="22" height="22" patternUnits="userSpaceOnUse">
      <circle cx="2" cy="2" r="1.05" fill="{t['dot']}" opacity="{t['dot_op']}" />
    </pattern>
  </defs>

  <rect x="1" y="1" width="1278" height="338" rx="18" fill="url(#hero)" stroke="{t['frame']}" stroke-width="1.2" />
  <rect x="2" y="2" width="1276" height="336" rx="17" fill="url(#dots)" />

{four_arc_crest(146, 170, theme)}

  <!-- Eyebrow Pill -->
  <g transform="translate(290, 56)">
    <rect width="340" height="28" rx="14" fill="{t['tag_bg']}" stroke="{t['tag_stroke']}" stroke-width="1.1" />
    <text x="16" y="18.5" font-family="{MONO}" font-size="11.5" font-weight="700" letter-spacing="1.4" fill="{t['tag_text']}">INTEGRITY HARNESS · CLOUD CONTROL PLANE</text>
  </g>

  <!-- Repo Title + Version Tag -->
  <text x="290" y="142" font-family="{SANS}" font-size="48" font-weight="800" letter-spacing="-0.8" fill="{t['text_strong']}">integrity-landing</text>
  <g transform="translate(690, 108)">
    <rect width="84" height="30" rx="8" fill="{t['pill_bg']}" stroke="{t['accent']}" stroke-width="1.3" />
    <text x="42" y="20" text-anchor="middle" font-family="{MONO}" font-size="13.5" font-weight="700" fill="{t['accent']}">v1.3.0</text>
  </g>

  <!-- Tagline -->
  <text x="290" y="186" font-family="{SANS}" font-size="19" font-weight="500" fill="{t['muted']}">Global Cloudflare Pages UI, Edge Control Plane API, and Platform 2.0 Strangler Proxy</text>
  <text x="290" y="214" font-family="{SANS}" font-size="19" font-weight="500" fill="{t['muted']}">powering <tspan font-family="{MONO}" font-weight="700" fill="{t['accent']}">integrityharness.dev</tspan> — metadata-only witness, fleet PANIC &amp; Creem licensing.</text>

  <!-- Telemetry Stat Pills -->
{chr(10).join(pill_svg)}
</svg>
"""


def build_architecture(theme: str) -> str:
    t = THEMES[theme]
    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 440" width="1280" height="440" role="img" aria-labelledby="title desc">
  <title id="title">integrity-landing Architecture — Cloudflare Pages UI, Functions API and KV Bindings</title>
  <desc id="desc">Architecture diagram showing clients and static pages flowing through edge middleware and strict CSP into Cloudflare Pages Functions v1 and Strangler v2 proxy backed by KV namespaces and Platform 2.0 Durable Object SQLite.</desc>
  <defs>
    <linearGradient id="archBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="{t['bg0']}" />
      <stop offset="55%" stop-color="{t['bg1']}" />
      <stop offset="100%" stop-color="{t['bg2']}" />
    </linearGradient>
    <pattern id="archDots" width="22" height="22" patternUnits="userSpaceOnUse">
      <circle cx="2" cy="2" r="1.05" fill="{t['dot']}" opacity="{t['dot_op']}" />
    </pattern>
    <marker id="arrowMint" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="{t['accent']}" />
    </marker>
    <marker id="arrowBlue" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="{t['accent2']}" />
    </marker>
    <marker id="arrowAmber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="{t['amber']}" />
    </marker>
  </defs>

  <rect x="1" y="1" width="1278" height="438" rx="18" fill="url(#archBg)" stroke="{t['frame']}" stroke-width="1.2" />
  <rect x="2" y="2" width="1276" height="436" rx="17" fill="url(#archDots)" />

  <!-- Header -->
  <text x="36" y="42" font-family="{MONO}" font-size="12" font-weight="700" letter-spacing="1.4" fill="{t['accent']}">EDGE CONTROL PLANE ARCHITECTURE · v1.3.0</text>
  <text x="1244" y="42" text-anchor="end" font-family="{MONO}" font-size="11.5" fill="{t['dim']}">Metadata &amp; SHA-256 digests only (16 KB cap · 0 source uploads)</text>
  <line x1="36" y1="56" x2="1244" y2="56" stroke="{t['border']}" stroke-width="1" />

  <!-- Column 1: Clients & Static Pages -->
  <g transform="translate(36, 78)">
    <rect width="262" height="156" rx="12" fill="{t['surface']}" stroke="{t['border2']}" stroke-width="1.2" />
    <text x="18" y="28" font-family="{MONO}" font-size="12" font-weight="700" fill="{t['accent']}">STATIC PAGES UI</text>
    <text x="18" y="54" font-family="{MONO}" font-size="12" fill="{t['text']}">index.html</text>
    <text x="18" y="75" font-family="{MONO}" font-size="12" fill="{t['text']}">neon-studio.html</text>
    <text x="18" y="96" font-family="{MONO}" font-size="12" fill="{t['text']}">activate.html · dashboard.html</text>
    <text x="18" y="117" font-family="{MONO}" font-size="11.5" fill="{t['muted']}">privacy · security · terms</text>
    <text x="18" y="140" font-family="{SANS}" font-size="11.5" fill="{t['dim']}">Strict self-only CSP · 0 external CDNs</text>
  </g>

  <g transform="translate(36, 252)">
    <rect width="262" height="152" rx="12" fill="{t['surface']}" stroke="{t['border2']}" stroke-width="1.2" />
    <text x="18" y="28" font-family="{MONO}" font-size="12" font-weight="700" fill="{t['accent2']}">CLIENTS &amp; WEBHOOKS</text>
    <text x="18" y="54" font-family="{MONO}" font-size="12" fill="{t['text']}">integrity_cloud_cli.py</text>
    <text x="18" y="74" font-family="{SANS}" font-size="11.5" fill="{t['muted']}">Python 3.10+ stdlib · 0 deps</text>
    <text x="18" y="100" font-family="{MONO}" font-size="12" fill="{t['text']}">Creem Payment Webhooks</text>
    <text x="18" y="120" font-family="{SANS}" font-size="11.5" fill="{t['muted']}">HMAC-SHA256 verified · idempotent</text>
    <text x="18" y="140" font-family="{SANS}" font-size="11.5" fill="{t['dim']}">IHA- agent keys · IHO owner token</text>
  </g>

  <!-- Column 2: Edge Middleware -->
  <g transform="translate(338, 124)">
    <rect width="206" height="224" rx="12" fill="{t['surface2']}" stroke="{t['accent']}" stroke-width="1.4" />
    <text x="18" y="30" font-family="{MONO}" font-size="12" font-weight="700" fill="{t['accent']}">EDGE GATEWAY</text>
    <line x1="18" y1="42" x2="188" y2="42" stroke="{t['border']}" stroke-width="1" />
    <text x="18" y="66" font-family="{MONO}" font-size="12" font-weight="600" fill="{t['text']}">_middleware.js</text>
    <text x="18" y="86" font-family="{SANS}" font-size="11.5" fill="{t['muted']}">301 canonical host</text>
    <text x="18" y="103" font-family="{SANS}" font-size="11.5" fill="{t['muted']}">/api/* passthrough</text>
    <text x="18" y="132" font-family="{MONO}" font-size="12" font-weight="600" fill="{t['text']}">_headers</text>
    <text x="18" y="152" font-family="{SANS}" font-size="11.5" fill="{t['muted']}">HSTS + nosniff + DENY</text>
    <text x="18" y="169" font-family="{SANS}" font-size="11.5" fill="{t['muted']}">Self-only CSP</text>
    <text x="18" y="198" font-family="{MONO}" font-size="11.5" fill="{t['amber']}">Web Crypto HMAC-SHA256</text>
  </g>

  <!-- Column 3: Pages Functions API -->
  <g transform="translate(584, 78)">
    <rect width="368" height="326" rx="12" fill="{t['surface']}" stroke="{t['accent2']}" stroke-width="1.4" />
    <text x="20" y="28" font-family="{MONO}" font-size="12" font-weight="700" fill="{t['accent2']}">CLOUDFLARE PAGES FUNCTIONS API</text>
    <line x1="20" y1="40" x2="348" y2="40" stroke="{t['border']}" stroke-width="1" />

    <text x="20" y="64" font-family="{MONO}" font-size="12" fill="{t['text']}">GET  /api/v1/health</text>
    <text x="20" y="86" font-family="{MONO}" font-size="12" fill="{t['text']}">POST /api/waitlist</text>
    <text x="20" y="108" font-family="{MONO}" font-size="12" fill="{t['text']}">POST /api/creem-webhook</text>
    <text x="20" y="130" font-family="{MONO}" font-size="12" fill="{t['text']}">POST /api/v1/license/claim</text>
    <text x="20" y="152" font-family="{MONO}" font-size="12" fill="{t['accent']}">GET|POST /api/v1/witness/notarize</text>
    <text x="20" y="174" font-family="{MONO}" font-size="12" fill="{t['crimson']}">GET|POST /api/v1/killswitch/state</text>
    <text x="20" y="196" font-family="{MONO}" font-size="12" fill="{t['text']}">GET  /api/v1/dashboard/overview</text>
    <text x="20" y="218" font-family="{MONO}" font-size="12" fill="{t['text']}">POST|DEL /api/v1/hosts/heartbeat</text>
    <text x="20" y="240" font-family="{MONO}" font-size="12" fill="{t['text']}">GET|POST|DEL /api/v1/keys/manage</text>
    <text x="20" y="262" font-family="{MONO}" font-size="12" fill="{t['text']}">GET|POST /api/v1/alerts/config</text>

    <line x1="20" y1="278" x2="348" y2="278" stroke="{t['border']}" stroke-width="1" stroke-dasharray="3 3" />
    <text x="20" y="298" font-family="{MONO}" font-size="11.5" font-weight="700" fill="{t['amber']}">STRANGLER v2 PROXY:</text>
    <text x="20" y="316" font-family="{MONO}" font-size="11.5" fill="{t['muted']}">/api/v2/* &amp; /.well-known/jwks.json</text>
  </g>

  <!-- Column 4: KV Bindings + V2 Control Plane -->
  <g transform="translate(992, 78)">
    <rect width="252" height="206" rx="12" fill="{t['surface2']}" stroke="{t['border2']}" stroke-width="1.2" />
    <text x="18" y="28" font-family="{MONO}" font-size="12" font-weight="700" fill="{t['accent']}">CLOUDFLARE KV BINDINGS</text>
    <line x1="18" y1="40" x2="234" y2="40" stroke="{t['border']}" stroke-width="1" />
    <text x="18" y="66" font-family="{MONO}" font-size="12" fill="{t['text']}">WAITLIST_KV</text>
    <text x="18" y="84" font-family="{SANS}" font-size="11" fill="{t['dim']}">Leads + honeypot trap</text>
    <text x="18" y="108" font-family="{MONO}" font-size="12" fill="{t['text']}">LICENSES_KV</text>
    <text x="18" y="126" font-family="{SANS}" font-size="11" fill="{t['dim']}">Hashed keys, plans, IHA/IHO</text>
    <text x="18" y="150" font-family="{MONO}" font-size="12" fill="{t['text']}">WITNESS_KV</text>
    <text x="18" y="168" font-family="{SANS}" font-size="11" fill="{t['dim']}">SHA-256 hash-chained receipts</text>
    <text x="18" y="192" font-family="{MONO}" font-size="12" fill="{t['crimson']}">KILLSWITCH_KV</text>
  </g>

  <g transform="translate(992, 302)">
    <rect width="252" height="102" rx="12" fill="{t['surface2']}" stroke="{t['amber']}" stroke-width="1.3" />
    <text x="18" y="28" font-family="{MONO}" font-size="12" font-weight="700" fill="{t['amber']}">V2_CONTROL_PLANE</text>
    <text x="18" y="52" font-family="{SANS}" font-size="12" fill="{t['text']}">Platform 2.0 Service Binding</text>
    <text x="18" y="72" font-family="{MONO}" font-size="11.5" fill="{t['muted']}">Cloudflare DO SQLite</text>
    <text x="18" y="90" font-family="{MONO}" font-size="11.5" fill="{t['muted']}">Ed25519 JWKS Witness</text>
  </g>

  <!-- Connecting Arrows -->
  <line x1="298" y1="156" x2="334" y2="196" stroke="{t['accent']}" stroke-width="2" marker-end="url(#arrowMint)" />
  <line x1="298" y1="328" x2="334" y2="278" stroke="{t['accent2']}" stroke-width="2" marker-end="url(#arrowBlue)" />
  <line x1="544" y1="236" x2="580" y2="236" stroke="{t['accent2']}" stroke-width="2" marker-end="url(#arrowBlue)" />
  <line x1="952" y1="176" x2="988" y2="176" stroke="{t['accent']}" stroke-width="2" marker-end="url(#arrowMint)" />
  <line x1="952" y1="348" x2="988" y2="348" stroke="{t['amber']}" stroke-width="2" marker-end="url(#arrowAmber)" />
</svg>
"""


def build_badge(label: str, value: str, color: str) -> str:
    lw = int(len(label) * 6.8) + 18
    vw = int(len(value) * 6.8) + 20
    w = lw + vw
    return f"""<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="22" viewBox="0 0 {w} 22" role="img" aria-label="{escape(label)}: {escape(value)}">
  <title>{escape(label)}: {escape(value)}</title>
  <desc>Badge displaying {escape(label)} {escape(value)}</desc>
  <clipPath id="r"><rect width="{w}" height="22" rx="5" fill="#fff"/></clipPath>
  <g clip-path="url(#r)">
    <rect width="{lw}" height="22" fill="#1E293B"/>
    <rect x="{lw}" width="{vw}" height="22" fill="{color}"/>
  </g>
  <g fill="#FFFFFF" text-anchor="middle" font-family="{MONO}" font-size="11" font-weight="600">
    <text x="{lw / 2:.1f}" y="14.8">{escape(label)}</text>
    <text x="{lw + vw / 2:.1f}" y="14.8">{escape(value)}</text>
  </g>
</svg>
"""


def main() -> None:
    files = {
        "banner-dark.svg": build_banner("dark"),
        "banner-light.svg": build_banner("light"),
        "architecture-dark.svg": build_architecture("dark"),
        "architecture-light.svg": build_architecture("light"),
        "badge-site.svg": build_badge("live", "integrityharness.dev", "#0D9488"),
        "badge-runtime.svg": build_badge("runtime", "Cloudflare Pages + Functions", "#2563EB"),
        "badge-deps.svg": build_badge("deps", "0 runtime deps", "#0D9488"),
        "badge-tests.svg": build_badge("tests", "38 passing (30 JS + 8 Py)", "#059669"),
        "badge-csp.svg": build_badge("security", "strict self-only CSP", "#D97706"),
    }

    for name, content in files.items():
        path = OUT_DIR / name
        path.write_text(content, encoding="utf-8", newline="\n")
        ET.parse(path)
        print(f"OK {path.name} ({len(content)} bytes)")


if __name__ == "__main__":
    main()
