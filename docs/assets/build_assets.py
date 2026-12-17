#!/usr/bin/env python3
"""Deterministic Editorial Monograph SVG generator for BlackBadHope/integrity-landing.

Stdlib-only Python 3.10+. Generates CSP-safe Dark/Light banners, Architecture
Diagrams, and self-hosted badges matching the Integrity Technical Monograph system.
"""

from __future__ import annotations

import argparse
import re
import xml.etree.ElementTree as ET
from pathlib import Path
from xml.sax.saxutils import escape

OUT_DIR = Path(__file__).resolve().parent

SANS = 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif'
MONO = 'ui-monospace, "Cascadia Code", Consolas, monospace'

THEMES = {
    "dark": {
        "bg": "#0b0f17",
        "surface": "#131a26",
        "border": "#243044",
        "dot": "#243044",
        "dot_op": "0.55",
        "text": "#e6edf3",
        "muted": "#94a3b8",
        "dim": "#94a3b8",
        "accent": "#39c5cf",
        "accent_bg": "rgba(57,197,207,0.12)",
        "accent_bd": "rgba(57,197,207,0.38)",
        "neutral_bg": "rgba(145,152,161,0.10)",
        "red": "#ff5c5c",
        "red_bg": "rgba(255,92,92,0.12)",
        "red_bd": "rgba(255,92,92,0.38)",
        "green": "#00e599",
        "green_bg": "rgba(0,229,153,0.12)",
        "green_bd": "rgba(63,185,80,0.38)",
    },
    "light": {
        "bg": "#ffffff",
        "surface": "#f8fafc",
        "border": "#cbd5e1",
        "dot": "#cbd5e1",
        "dot_op": "0.75",
        "text": "#0f172a",
        "muted": "#475569",
        "dim": "#475569",
        "accent": "#0e7490",
        "accent_bg": "#ecfeff",
        "accent_bd": "#67e8f9",
        "neutral_bg": "#eaeef2",
        "red": "#b91c1c",
        "red_bg": "#ffebe9",
        "red_bd": "#ffaba8",
        "green": "#007a52",
        "green_bg": "#d1fae5",
        "green_bd": "#6ee7b7",
    },
}


def build_banner(theme: str, service_version: str) -> str:
    t = THEMES[theme]
    ver = escape(f"v{service_version.lstrip('v')}")
    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1160 180" role="img" aria-labelledby="t d">
  <title id="t">integrity-landing · integrityharness.dev</title>
  <desc id="d">Editorial Monograph masthead for integrity-landing Cloudflare Pages and Functions Edge Control Plane.</desc>
  <defs>
    <pattern id="dot-grid" width="24" height="24" patternUnits="userSpaceOnUse">
      <circle cx="12" cy="12" r="1" fill="{t['dot']}" opacity="{t['dot_op']}"/>
    </pattern>
  </defs>
  <rect x="0.5" y="0.5" width="1159" height="179" rx="16" fill="{t['bg']}" stroke="{t['border']}" stroke-width="1"/>
  <rect x="1" y="1" width="1158" height="178" rx="16" fill="url(#dot-grid)"/>

  <rect x="44" y="64" width="52" height="52" rx="12" fill="{t['accent_bg']}" stroke="{t['accent_bd']}" stroke-width="1"/>
  <g transform="translate(48, 68)">
    <polygon points="22,6 35.5,14 35.5,30 22,38 8.5,30 8.5,14" fill="none" stroke="{t['accent']}" stroke-width="1.6" stroke-linejoin="round"/>
    <circle cx="22" cy="22" r="4" fill="none" stroke="{t['accent']}" stroke-width="1.5"/>
    <line x1="22" y1="10" x2="22" y2="18" stroke="{t['accent']}" stroke-width="1.4"/>
    <line x1="12" y1="27.5" x2="18.6" y2="24" stroke="{t['accent']}" stroke-width="1.4"/>
    <line x1="32" y1="27.5" x2="25.4" y2="24" stroke="{t['accent']}" stroke-width="1.4"/>
    <circle cx="22" cy="10" r="1.8" fill="{t['accent']}"/>
    <circle cx="12" cy="27.5" r="1.8" fill="{t['accent']}"/>
    <circle cx="32" cy="27.5" r="1.8" fill="{t['accent']}"/>
  </g>

  <text x="116" y="84" font-family='{SANS}' font-size="24" font-weight="700" letter-spacing="-0.02em" fill="{t['text']}">integrity-landing · integrityharness.dev</text>
  <text x="116" y="110" font-family='{SANS}' font-size="14" fill="{t['muted']}">Global Cloudflare Pages + Functions Edge Control Plane for Fleet PANIC &amp; Cloud Witness.</text>

  <rect x="812" y="38" width="304" height="104" rx="12" fill="{t['surface']}" stroke="{t['border']}" stroke-width="1"/>
  <text x="832" y="66" font-family='{MONO}' font-size="12" fill="{t['accent']}">{ver}</text>
  <text x="898" y="66" font-family='{MONO}' font-size="12" fill="{t['muted']}">0 runtime deps · Web Crypto</text>
  <text x="832" y="94" font-family='{MONO}' font-size="12" fill="{t['accent']}">CSP</text>
  <text x="898" y="94" font-family='{MONO}' font-size="12" fill="{t['muted']}">Strict self-only · HSTS</text>
  <text x="832" y="122" font-family='{MONO}' font-size="12" fill="{t['accent']}">v2 DO</text>
  <text x="898" y="122" font-family='{MONO}' font-size="12" fill="{t['muted']}">Strangler proxy · Ed25519</text>
</svg>
"""


def _render_stage_bullets(
    x: int,
    start_y: int,
    step_y: int,
    bullets: list[tuple[str, bool]],
    t: dict[str, str],
) -> str:
    lines = []
    for idx, (text, is_mono) in enumerate(bullets):
        y = start_y + idx * step_y
        fam = MONO if is_mono else SANS
        size = "12" if is_mono else "12.5"
        lines.append(
            f'    <text x="{x}" y="{y}" font-family=\'{SANS}\' font-size="12.5" fill="{t["dim"]}">·</text>'
            f'<text x="{x + 10}" y="{y}" font-family=\'{fam}\' font-size="{size}" fill="{t["muted"]}">{escape(text)}</text>'
        )
    return "\n".join(lines)


def build_architecture(theme: str, service_version: str, html_pages: int) -> str:
    t = THEMES[theme]
    ver = escape(f"v{service_version.lstrip('v')}")

    c1_bullets = _render_stage_bullets(
        62,
        186,
        22,
        [
            ("integrityharness.dev UI", False),
            (f"{html_pages} static HTML pages", False),
            ("integrity_cloud_cli.py", True),
            ("Zero-dep Python 3.10+", False),
            ("Creem signed webhooks", False),
            ("Bot Radar & Token Audit UI", False),
        ],
        t,
    )
    c2_bullets = _render_stage_bullets(
        336,
        186,
        22,
        [
            ("_middleware.js 301 host", True),
            ("/api/* clean passthrough", True),
            ("Strict self-only CSP", False),
            ("HSTS & X-Frame DENY", False),
            ("HMAC-SHA256 & 16 KB cap", False),
            ("Zero external CDN/fonts", False),
        ],
        t,
    )
    c3_bullets = _render_stage_bullets(
        610,
        186,
        22,
        [
            ("/api/v1/witness/notarize", True),
            ("/api/v1/killswitch/state", True),
            ("/api/v1/license/claim", True),
            ("/api/v1/keys + hosts + alerts", True),
            ("/api/v1/bot-radar", True),
            ("/api/v2/* Strangler proxy", True),
        ],
        t,
    )
    c4_bullets = _render_stage_bullets(
        884,
        186,
        22,
        [
            ("WITNESS_KV hash chain", True),
            ("KILLSWITCH_KV fleet state", True),
            ("LICENSES_KV & WAITLIST_KV", True),
            ("V2_CONTROL_PLANE binding", True),
            ("Durable Object SQLite", False),
            ("Ed25519 JWKS Witness", False),
        ],
        t,
    )

    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1160 520" role="img" aria-labelledby="t d">
  <title id="t">integrity-landing — Edge Control Plane Architecture</title>
  <desc id="d">Four-stage Cloudflare Pages and Functions architecture: Static UI and CLI Clients, Edge Gateway and CSP/HMAC Middleware, Pages Functions API including Bot Radar, and KV plus Platform 2.0 Durable Object SQLite Binding.</desc>
  <defs>
    <pattern id="dot-grid" width="24" height="24" patternUnits="userSpaceOnUse">
      <circle cx="12" cy="12" r="1" fill="{t['dot']}" opacity="{t['dot_op']}"/>
    </pattern>
    <marker id="arr-cyan" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto">
      <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="{t['accent']}"/>
    </marker>
  </defs>

  <rect x="0.5" y="0.5" width="1159" height="519" rx="16" fill="{t['bg']}" stroke="{t['border']}" stroke-width="1"/>
  <rect x="1" y="1" width="1158" height="518" rx="16" fill="url(#dot-grid)"/>

  <!-- Header -->
  <text x="46" y="46" font-family='{SANS}' font-size="21" font-weight="700" letter-spacing="-0.02em" fill="{t['text']}">integrity-landing — Edge Control Plane Architecture</text>
  <text x="46" y="70" font-family='{SANS}' font-size="13.5" fill="{t['muted']}">Cloudflare Pages frontend, zero-dependency v1 Control Plane API ({ver}), and Platform 2.0 Strangler v2 proxy.</text>
  <rect x="1014" y="28" width="100" height="26" rx="6" fill="{t['accent_bg']}" stroke="{t['accent_bd']}" stroke-width="1"/>
  <text x="1064" y="45" text-anchor="middle" font-family='{MONO}' font-size="12" font-weight="600" fill="{t['accent']}">{ver}</text>

  <!-- 4 Stage Cards -->
  <g>
    <rect x="46" y="106" width="246" height="234" rx="12" fill="{t['surface']}" stroke="{t['border']}" stroke-width="1"/>
    <rect x="62" y="122" width="104" height="22" rx="6" fill="{t['neutral_bg']}" stroke="{t['border']}" stroke-width="1"/>
    <text x="114.0" y="137" text-anchor="middle" font-family='{MONO}' font-size="11" font-weight="600" fill="{t['muted']}">01 · CLIENTS</text>
    <text x="62" y="164" font-family='{SANS}' font-size="15" font-weight="600" fill="{t['text']}">Static UI &amp; CLI</text>
{c1_bullets}
  </g>
  <g>
    <rect x="320" y="106" width="246" height="234" rx="12" fill="{t['surface']}" stroke="{t['accent_bd']}" stroke-width="1"/>
    <rect x="336" y="122" width="82" height="22" rx="6" fill="{t['accent_bg']}" stroke="{t['accent_bd']}" stroke-width="1"/>
    <text x="377.0" y="137" text-anchor="middle" font-family='{MONO}' font-size="11" font-weight="600" fill="{t['accent']}">02 · EDGE</text>
    <text x="336" y="164" font-family='{SANS}' font-size="15" font-weight="600" fill="{t['text']}">Gateway &amp; Security</text>
{c2_bullets}
  </g>
  <g>
    <rect x="594" y="106" width="246" height="234" rx="12" fill="{t['surface']}" stroke="{t['accent_bd']}" stroke-width="1"/>
    <rect x="610" y="122" width="75" height="22" rx="6" fill="{t['accent_bg']}" stroke="{t['accent_bd']}" stroke-width="1"/>
    <text x="647.5" y="137" text-anchor="middle" font-family='{MONO}' font-size="11" font-weight="600" fill="{t['accent']}">03 · API</text>
    <text x="610" y="164" font-family='{SANS}' font-size="15" font-weight="600" fill="{t['text']}">Pages Functions</text>
{c3_bullets}
  </g>
  <g>
    <rect x="868" y="106" width="246" height="234" rx="12" fill="{t['surface']}" stroke="{t['border']}" stroke-width="1"/>
    <rect x="884" y="122" width="90" height="22" rx="6" fill="{t['neutral_bg']}" stroke="{t['border']}" stroke-width="1"/>
    <text x="929.0" y="137" text-anchor="middle" font-family='{MONO}' font-size="11" font-weight="600" fill="{t['muted']}">04 · STATE</text>
    <text x="884" y="164" font-family='{SANS}' font-size="15" font-weight="600" fill="{t['text']}">KV &amp; Platform 2.0</text>
{c4_bullets}
  </g>

  <!-- Stage Connectors -->
  <line x1="292" y1="223" x2="316" y2="223" stroke="{t['accent']}" stroke-width="1.6" marker-end="url(#arr-cyan)"/>
  <line x1="566" y1="223" x2="590" y2="223" stroke="{t['accent']}" stroke-width="1.6" marker-end="url(#arr-cyan)"/>
  <line x1="840" y1="223" x2="864" y2="223" stroke="{t['accent']}" stroke-width="1.6" marker-end="url(#arr-cyan)"/>

  <!-- Security & Governance Boundary Bar -->
  <rect x="46" y="372" width="1068" height="114" rx="12" fill="{t['surface']}" stroke="{t['border']}" stroke-width="1"/>
  <text x="64" y="398" font-family='{SANS}' font-size="14" font-weight="600" fill="{t['text']}">Fail-Closed Edge Security &amp; Governance Invariants</text>
  <text x="1096" y="398" text-anchor="end" font-family='{MONO}' font-size="11.5" fill="{t['dim']}">Web Crypto SHA-256 · 0 runtime deps</text>
  <rect x="64" y="414" width="246" height="54" rx="6" fill="{t['accent_bg']}" stroke="{t['accent_bd']}" stroke-width="1"/>
  <text x="76" y="436" font-family='{MONO}' font-size="11.5" font-weight="600" fill="{t['accent']}">Metadata-Only &lt;= 16 KB</text>
  <text x="76" y="456" font-family='{SANS}' font-size="12" fill="{t['muted']}">Zero source code or secrets</text>
  <rect x="326" y="414" width="246" height="54" rx="6" fill="{t['red_bg']}" stroke="{t['red_bd']}" stroke-width="1"/>
  <text x="338" y="436" font-family='{MONO}' font-size="11.5" font-weight="600" fill="{t['red']}">IHA- Tighten-Only PANIC</text>
  <text x="338" y="456" font-family='{SANS}' font-size="12" fill="{t['muted']}">Can panic/off, never restore</text>
  <rect x="588" y="414" width="246" height="54" rx="6" fill="{t['green_bg']}" stroke="{t['green_bd']}" stroke-width="1"/>
  <text x="600" y="436" font-family='{MONO}' font-size="11.5" font-weight="600" fill="{t['green']}">IHO Owner-Only Restore</text>
  <text x="600" y="456" font-family='{SANS}' font-size="12" fill="{t['muted']}">Admin token burns on 1st claim</text>
  <rect x="850" y="414" width="246" height="54" rx="6" fill="{t['neutral_bg']}" stroke="{t['border']}" stroke-width="1"/>
  <text x="862" y="436" font-family='{MONO}' font-size="11.5" font-weight="600" fill="{t['text']}">Ed25519 JWKS Discovery</text>
  <text x="862" y="456" font-family='{SANS}' font-size="12" fill="{t['muted']}">/.well-known/jwks.json via v2</text>
</svg>
"""


def build_badge(label: str, value: str, value_color_dark: str, value_color_light: str | None = None) -> str:
    lw = max(50, int(len(label) * 7.2) + 20)
    vw = max(76, int(len(value) * 7.2) + 22)
    w = lw + vw
    clip_id = "clip-" + re.sub(r"[^a-z0-9]+", "", (label + value).lower())
    light_val_map = {
        "#39c5cf": "#0e7490",
        "#00e599": "#007a52",
        "#e6edf3": "#0f172a",
    }
    vc_light = value_color_light or light_val_map.get(value_color_dark.lower(), "#0e7490")
    return f"""<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="24" viewBox="0 0 {w} 24" role="img" aria-label="{escape(label)}: {escape(value)}">
  <title>{escape(label)}: {escape(value)}</title>
  <style>
    :root {{
      --bg-l: #f6f8fa;
      --bg-r: #ffffff;
      --bd: #d0d7de;
      --fg-l: #57606a;
      --fg-r: {vc_light};
    }}
    @media (prefers-color-scheme: dark) {{
      :root {{
        --bg-l: #161b22;
        --bg-r: #0d1117;
        --bd: #30363d;
        --fg-l: #9198a1;
        --fg-r: {value_color_dark};
      }}
    }}
  </style>
  <defs><clipPath id="{clip_id}"><rect width="{w}" height="24" rx="6"/></clipPath></defs>
  <g clip-path="url(#{clip_id})">
    <rect width="{lw}" height="24" fill="var(--bg-l)"/>
    <rect x="{lw}" width="{vw}" height="24" fill="var(--bg-r)"/>
    <line x1="{lw}" y1="0" x2="{lw}" y2="24" stroke="var(--bd)" stroke-width="1"/>
  </g>
  <rect x="0.5" y="0.5" width="{w - 1}" height="23" rx="5.5" fill="none" stroke="var(--bd)" stroke-width="1"/>
  <text x="{lw / 2:.1f}" y="15.8" text-anchor="middle" font-family='{MONO}' font-size="11.5" font-weight="500" fill="var(--fg-l)">{escape(label)}</text>
  <text x="{lw + vw / 2:.1f}" y="15.8" text-anchor="middle" font-family='{MONO}' font-size="11.5" font-weight="600" fill="var(--fg-r)">{escape(value)}</text>
</svg>
"""


def build_og_svg(
    eyebrow: str,
    title_line1: str,
    title_line2: str,
    subtitle: str,
    metrics: list[tuple[str, str]],
    accent: str = "#22d3ee",
) -> str:
    pills = []
    px = 72
    for idx, (label, val) in enumerate(metrics):
        text = f"{label}: {val}" if label else val
        pw = max(168, int(len(text) * 10.6) + 38)
        stroke_col = accent if idx == 0 else "rgba(255,255,255,0.14)"
        val_col = accent if idx == 0 else "#e6edf3"
        pills.append(
            f'<rect x="{px}" y="468" width="{pw}" height="46" rx="8" fill="#0c0d10" stroke="{stroke_col}" stroke-width="1.2"/>'
            f'<text x="{px + pw / 2:.1f}" y="497" text-anchor="middle" font-family=\'{MONO}\' font-size="16.5" font-weight="600" fill="{val_col}">{escape(text)}</text>'
        )
        px += pw + 14
    pills_svg = "\n  ".join(pills)
    return f"""<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <pattern id="og-grid" width="36" height="36" patternUnits="userSpaceOnUse">
      <path d="M 36 0 L 0 0 0 36" fill="none" stroke="rgba(255,255,255,0.045)" stroke-width="1"/>
    </pattern>
    <radialGradient id="og-glow" cx="78%" cy="18%" r="65%">
      <stop offset="0%" stop-color="{accent}" stop-opacity="0.14"/>
      <stop offset="100%" stop-color="#050505" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="1200" height="630" fill="#050505"/>
  <rect width="1200" height="630" fill="url(#og-grid)"/>
  <rect width="1200" height="630" fill="url(#og-glow)"/>
  <rect x="24" y="24" width="1152" height="582" rx="16" fill="none" stroke="rgba(255,255,255,0.10)" stroke-width="1.5"/>

  <g transform="translate(72, 66) scale(0.42)">
    <polygon points="60,8 106,34 106,86 60,112 14,86 14,34" fill="#0a0b0d" stroke="#fafafa" stroke-width="7" stroke-linejoin="miter"/>
    <line x1="60" y1="24" x2="60" y2="96" stroke="{accent}" stroke-width="8" stroke-linecap="square"/>
    <line x1="35" y1="45" x2="85" y2="45" stroke="#fafafa" stroke-width="6" stroke-linecap="square"/>
    <line x1="35" y1="75" x2="85" y2="75" stroke="#fafafa" stroke-width="6" stroke-linecap="square"/>
    <rect x="51" y="51" width="18" height="18" fill="#050505" stroke="{accent}" stroke-width="5"/>
  </g>
  <text x="136" y="100" font-family='{SANS}' font-size="22" font-weight="700" letter-spacing="-0.02em" fill="#fafafa">Integrity Harness</text>
  <text x="1128" y="100" text-anchor="end" font-family='{MONO}' font-size="16" fill="#9da5b1">integrityharness.dev</text>

  <rect x="72" y="148" width="{max(280, int(len(eyebrow) * 9.6) + 34)}" height="34" rx="6" fill="#0c0d10" stroke="{accent}" stroke-opacity="0.4"/>
  <text x="89" y="170" font-family='{MONO}' font-size="14" font-weight="600" letter-spacing="0.04em" fill="{accent}">{escape(eyebrow)}</text>

  <text x="72" y="254" font-family='{SANS}' font-size="52" font-weight="700" letter-spacing="-0.035em" fill="#fafafa">{escape(title_line1)}</text>
  <text x="72" y="318" font-family='{SANS}' font-size="52" font-weight="700" letter-spacing="-0.035em" fill="#fafafa">{escape(title_line2)}</text>
  <text x="72" y="378" font-family='{SANS}' font-size="23" fill="#b8bec7">{escape(subtitle)}</text>

  <line x1="72" y1="432" x2="1128" y2="432" stroke="rgba(255,255,255,0.09)" stroke-width="1"/>
  {pills_svg}

  <text x="72" y="566" font-family='{MONO}' font-size="14" fill="#9da5b1">MIT Open Source · Zero-Code-Egress · Verified Zero-Mock Arena</text>
  <text x="1128" y="566" text-anchor="end" font-family='{MONO}' font-size="14" fill="#9da5b1">github.com/BlackBadHope</text>
</svg>
"""


def render_png_assets(repo_root: Path) -> None:
    import functools
    import http.server
    import threading
    from playwright.sync_api import sync_playwright

    og_specs = {
        "og-home.png": build_og_svg(
            "LOCAL FIREWALL & KILLSWITCH · ZERO-CODE-EGRESS",
            "Runtime Execution Firewall",
            "for Autonomous Coding Agents",
            "Stop Claude Code, Codex CLI, Cursor & Gemini CLI from bypassing guardrails or looping.",
            [("", "4.25 \u00b5s Go"), ("", "108.7k/s Forensics"), ("", "34.2\u00d7 Gate"), ("", "10 OSS Repos")],
            accent="#22d3ee",
        ),
        "og-neon-studio.png": build_og_svg(
            "NEON STUDIO v0.5.0 · 100% TOS-COMPLIANT",
            "Neon Studio v0.5.0",
            "Unified Local Gemini Harness Pack",
            "Official API / CLI / HITL Bridge with SQLite WAL, 1-click CAS diff rewind & stdio MCP.",
            [("", "42.0 \u00b5s WAL"), ("", "0.206 ms CAS"), ("", "10 Core Repos"), ("", "98/98 Pytest")],
            accent="#10b981",
        ),
        "og-token-audit.png": build_og_svg(
            "FREE · 100% OFFLINE BROWSER JSONL AUDITOR",
            "Offline Token Audit",
            "Pinpoint Cache Busts & Loop Waste",
            "Drop a Claude Code or Codex .jsonl session log locally — zero bytes ever leave your machine.",
            [("", "92.0 ms / 10k"), ("", "0B Uploaded"), ("", "4 Detectors"), ("", "41/41 Pytest")],
            accent="#22d3ee",
        ),
        "og-bot-radar.png": build_og_svg(
            "BOT RADAR v2.3 · ZERO-LLM DETERMINISTIC FORENSICS",
            "Bot Radar v2.3",
            "7-Platform Zero-LLM Bot Forensics",
            "Deterministic 5-family telemetry across X, Bluesky, GitHub, Dev Forums & Habr.",
            [("", "7 Platforms Live"), ("", "643 Accounts"), ("", "5 Signal Families"), ("", "0 LLM Tokens")],
            accent="#22d3ee",
        ),
    }

    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(repo_root))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    try:
        with sync_playwright() as p:
            browser = None
            for launch_kwargs in ({"channel": "chrome"}, {"channel": "msedge"}, {}):
                try:
                    browser = p.chromium.launch(**launch_kwargs)
                    break
                except Exception:
                    continue
            if browser is None:
                raise RuntimeError("No Chromium/Chrome/Edge browser executable available for Playwright")
            og_page = browser.new_page(viewport={"width": 1200, "height": 630}, device_scale_factor=1)
            for fname, svg_src in og_specs.items():
                html = (
                    '<!doctype html><html><body style="margin:0;padding:0;background:#090b0f;overflow:hidden;">'
                    + svg_src
                    + "</body></html>"
                )
                og_page.set_content(html, wait_until="load")
                out_path = repo_root / fname
                og_page.screenshot(path=str(out_path), type="png")
                print(f"OK {fname} ({out_path.stat().st_size} bytes)")

            hero_page = browser.new_page(viewport={"width": 1440, "height": 900}, device_scale_factor=1)
            hero_page.goto(f"http://127.0.0.1:{port}/index.html", wait_until="networkidle")
            hero_page.wait_for_timeout(450)
            hero_out = OUT_DIR / "hero.png"
            hero_page.screenshot(path=str(hero_out), type="png")
            print(f"OK docs/assets/hero.png ({hero_out.stat().st_size} bytes)")
            browser.close()
    finally:
        server.shutdown()
        server.server_close()


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate integrity-landing Editorial Monograph SVGs and OG/hero PNGs.")
    parser.add_argument("--service-version", default="1.3.0", help="Control plane SERVICE_VERSION (default: 1.3.0)")
    parser.add_argument("--tests-passing", type=int, default=73, help="Verified passing test count (default: 73)")
    parser.add_argument("--html-pages", type=int, default=10, help="Static HTML page count (default: 10)")
    parser.add_argument("--render-pngs", action="store_true", help="Also render OG PNGs and recapture docs/assets/hero.png via Playwright")
    args = parser.parse_args()

    files = {
        "banner-dark.svg": build_banner("dark", args.service_version),
        "banner-light.svg": build_banner("light", args.service_version),
        "architecture-dark.svg": build_architecture("dark", args.service_version, args.html_pages),
        "architecture-light.svg": build_architecture("light", args.service_version, args.html_pages),
        "badge-site.svg": build_badge("live", "integrityharness.dev", "#39c5cf"),
        "badge-runtime.svg": build_badge("runtime", "Cloudflare Pages", "#39c5cf"),
        "badge-deps.svg": build_badge("deps", "0 runtime", "#e6edf3"),
        "badge-tests.svg": build_badge("tests", f"{args.tests_passing} passing", "#00e599"),
        "badge-csp.svg": build_badge("security", "self-only CSP", "#39c5cf"),
    }

    for name, content in files.items():
        path = OUT_DIR / name
        path.write_text(content, encoding="utf-8", newline="\n")
        ET.parse(path)
        print(f"OK {path.name} ({len(content)} bytes)")

    if args.render_pngs:
        render_png_assets(OUT_DIR.parent.parent)


if __name__ == "__main__":
    main()
