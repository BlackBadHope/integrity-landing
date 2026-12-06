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
        "bg": "#0d1117",
        "surface": "#161b22",
        "border": "#30363d",
        "dot": "#21262d",
        "dot_op": "0.55",
        "text": "#f0f6fc",
        "muted": "#9198a1",
        "dim": "#6e7681",
        "accent": "#39c5cf",
        "accent_bg": "rgba(57,197,207,0.12)",
        "accent_bd": "rgba(57,197,207,0.38)",
        "neutral_bg": "rgba(145,152,161,0.10)",
        "red": "#f85149",
        "red_bg": "rgba(248,81,73,0.12)",
        "red_bd": "rgba(248,81,73,0.38)",
        "green": "#3fb950",
        "green_bg": "rgba(63,185,80,0.12)",
        "green_bd": "rgba(63,185,80,0.38)",
    },
    "light": {
        "bg": "#ffffff",
        "surface": "#f6f8fa",
        "border": "#d0d7de",
        "dot": "#e6ebf1",
        "dot_op": "0.75",
        "text": "#1f2328",
        "muted": "#59636e",
        "dim": "#6e7781",
        "accent": "#0e7490",
        "accent_bg": "#ecfeff",
        "accent_bd": "#67e8f9",
        "neutral_bg": "#eaeef2",
        "red": "#cf222e",
        "red_bg": "#ffebe9",
        "red_bd": "#ffaba8",
        "green": "#1a7f37",
        "green_bg": "#dafbe1",
        "green_bd": "#82e596",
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
        "#3fb950": "#1a7f37",
        "#f0f6fc": "#1f2328",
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
    accent: str = "#10b981",
) -> str:
    pills = []
    px = 72
    for label, val in metrics:
        text = f"{label}: {val}" if label else val
        pw = max(140, int(len(text) * 10.2) + 34)
        pills.append(
            f'<rect x="{px}" y="476" width="{pw}" height="44" rx="8" fill="#131822" stroke="{accent}" stroke-opacity="0.45" stroke-width="1.2"/>'
            f'<text x="{px + pw / 2:.1f}" y="504" text-anchor="middle" font-family=\'{MONO}\' font-size="16" font-weight="600" fill="#e6edf5">{escape(text)}</text>'
        )
        px += pw + 14
    pills_svg = "\n  ".join(pills)
    return f"""<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <pattern id="og-dots" width="28" height="28" patternUnits="userSpaceOnUse">
      <circle cx="14" cy="14" r="1.2" fill="#222a38" opacity="0.65"/>
    </pattern>
    <linearGradient id="og-glow" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="{accent}" stop-opacity="0.16"/>
      <stop offset="55%" stop-color="#090b0f" stop-opacity="0"/>
    </linearGradient>
  </defs>
  <rect width="1200" height="630" fill="#090b0f"/>
  <rect width="1200" height="630" fill="url(#og-dots)"/>
  <rect width="1200" height="630" fill="url(#og-glow)"/>
  <rect x="28" y="28" width="1144" height="574" rx="20" fill="none" stroke="#222a38" stroke-width="1.5"/>

  <circle cx="84" cy="96" r="8" fill="{accent}"/>
  <text x="106" y="103" font-family='{SANS}' font-size="22" font-weight="700" fill="#e6edf5">Integrity Harness</text>
  <text x="1128" y="103" text-anchor="end" font-family='{MONO}' font-size="17" fill="#8b97a8">integrityharness.dev</text>

  <rect x="72" y="146" width="{max(260, int(len(eyebrow) * 9.8) + 32)}" height="34" rx="6" fill="#10141c" stroke="{accent}" stroke-opacity="0.45"/>
  <text x="88" y="169" font-family='{MONO}' font-size="15" font-weight="700" fill="{accent}">{escape(eyebrow)}</text>

  <text x="72" y="254" font-family='{SANS}' font-size="54" font-weight="800" letter-spacing="-0.03em" fill="#f0f6fc">{escape(title_line1)}</text>
  <text x="72" y="320" font-family='{SANS}' font-size="54" font-weight="800" letter-spacing="-0.03em" fill="#f0f6fc">{escape(title_line2)}</text>
  <text x="72" y="384" font-family='{SANS}' font-size="24" fill="#94a3b8">{escape(subtitle)}</text>

  <line x1="72" y1="436" x2="1128" y2="436" stroke="#222a38" stroke-width="1"/>
  {pills_svg}

  <text x="72" y="570" font-family='{MONO}' font-size="14" fill="#8290a6">Verified 2026-12-06 Arena · Zero Mocks · MIT Open Source</text>
  <text x="1128" y="570" text-anchor="end" font-family='{MONO}' font-size="14" fill="#8290a6">Windows 11 · Python 3.12 / Go 1.27 / Node 24</text>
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
            "Integrity Harness",
            "Runtime Firewall for Coding Agents",
            "4.25 us Go · 108.7k/s · 34.2x Gate · 10 OSS Repos · 437 PASS + 1 Skip",
            [("", "4.25 us Go"), ("", "108.7k/s Forensics"), ("", "34.2x Gate"), ("", "10 OSS Repos")],
            accent="#10b981",
        ),
        "og-neon-studio.png": build_og_svg(
            "NEON STUDIO v0.5.0 · 100% GOOGLE TOS-COMPLIANT",
            "Neon Studio v0.5.0",
            "Unified Local Gemini Harness Pack",
            "Official API / CLI / HITL Bridge · SQLite WAL + CAS Diff Rewind · 10 Core Repos",
            [("", "42.0 us WAL"), ("", "0.206 ms CAS"), ("", "10 Core Repos"), ("", "98/98 Pytest")],
            accent="#10b981",
        ),
        "og-token-audit.png": build_og_svg(
            "FREE · 100% OFFLINE BROWSER JSONL AUDITOR",
            "Token Audit",
            "Pinpoint Agent Cache & Loop Waste",
            "0 Bytes Uploaded · 92.0 ms / 108.7k/s for 10,000-Turn 4-Schema JSONL",
            [("", "92.0 ms / 108.7k/s"), ("", "0B Uploaded"), ("", "4 Waste Detectors"), ("", "41/41 Pytest")],
            accent="#10b981",
        ),
        "og-bot-radar.png": build_og_svg(
            "BOT RADAR v2.3 · ZERO-LLM DETERMINISTIC FORENSICS",
            "Bot Radar v2.3",
            "7-Platform Zero-LLM Bot Forensics",
            "7 Platforms: X, Bluesky, GitHub, Forums & Habr · 643 Accounts",
            [("", "7 Platforms Live"), ("", "643 Accounts"), ("", "5 Signal Families"), ("", "0 LLM Tokens")],
            accent="#60a5fa",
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
        "badge-deps.svg": build_badge("deps", "0 runtime", "#f0f6fc"),
        "badge-tests.svg": build_badge("tests", f"{args.tests_passing} passing", "#3fb950"),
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
