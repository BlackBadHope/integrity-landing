<p align="center">
  <img src="docs/assets/hero.png" alt="integrity-landing · integrityharness.dev" width="100%">
</p>

<h1 align="center">integrity-landing · integrityharness.dev</h1>
<p align="center"><b>Global Cloudflare Pages + Functions edge control plane for multi-host PANIC, Cloud Witness notarization &amp; licensing.</b></p>

<p align="center">
  <a href="https://github.com/BlackBadHope/integrity-landing/actions/workflows/ci.yml"><img src="https://github.com/BlackBadHope/integrity-landing/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://integrityharness.dev"><img src="docs/assets/badge-site.svg" alt="Live: integrityharness.dev"></a>
  <img src="docs/assets/badge-runtime.svg" alt="Runtime: Cloudflare Pages + Functions">
  <img src="docs/assets/badge-deps.svg" alt="Dependencies: 0 runtime deps">
  <img src="docs/assets/badge-tests.svg" alt="Tests: 73 passing">
  <img src="docs/assets/badge-csp.svg" alt="Security: strict self-only CSP">
</p>

<p align="center">
  <a href="https://integrityharness.dev">Live Site</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#api-reference">API Reference</a> ·
  <a href="#cloud-cli">Cloud CLI</a> ·
  <a href="#security-model">Security Model</a> ·
  <a href="#local-verification">Testing</a> ·
  <a href="#integrity-harness-ecosystem">Ecosystem</a>
</p>

---

**`integrity-landing`** is the Cloudflare Pages frontend and zero-dependency Edge Control Plane API (`v1.3.0`) powering **[integrityharness.dev](https://integrityharness.dev)**. When autonomous AI coding agents run across multiple Windows and Linux hosts, you need a single tighten-only fleet PANIC switch, a hash-chained Cloud Witness ledger, deterministic Creem license provisioning, **100% offline `/token-audit` JSONL forensics**, and **Bot Radar v2.3** (7-platform Zero-LLM forensics + 643-account Prototype Index) — without ever uploading source code or credentials to the cloud.

> [!IMPORTANT]
> **Metadata-Only Boundary (`<= 16 KB`):** Every Cloud Witness and Control Plane endpoint enforces a strict `16 KB` payload cap (`32 KB` for signed Creem webhooks) and accepts only SHA-256 digests and compact metadata. Agent keys (`IHA-`) are **tighten-only** — they can trigger fleet `panic`, `off`, or `scope-off`, but can never restore or weaken state without an owner-only `IHO` admin token.

---

## Architecture

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/architecture-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/architecture-light.svg">
    <img src="docs/assets/architecture-light.svg" alt="integrity-landing Cloudflare Pages UI, Edge Middleware, Functions API, and KV Bindings Architecture" width="100%">
  </picture>
</p>

### Repository Layout

| Path | Role |
| :--- | :--- |
| `index.html`, `token-audit.html`, `neon-studio.html`, `bot-radar.html`, `activate.html`, `dashboard.html`, `404.html` | Static Cloudflare Pages UI with strict self-only CSP (zero external CDNs, fonts, or scripts), shared `site-shell.{css,js}`, and client-side `token-audit-engine.js`. |
| `data/bot-radar-index.json`, `llms.txt` | Searchable 643-account public Bot Radar v2.3 prototype index and LLM crawler discovery manifest. |
| `privacy.html`, `security.html`, `terms.html` | Public legal, privacy, and security disclosure pages. |
| `_headers` | Global edge security headers (`HSTS`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, self-only CSP). |
| `functions/_middleware.js` | Canonical host 301 redirect (`www.integrityharness.dev` + optional `EXTRA_REDIRECT_HOSTS` → `integrityharness.dev`) with `/api/*` & `/.well-known/*` passthrough. |
| `functions/_lib/control_plane.js` | Shared zero-dependency Web Crypto helpers (`SERVICE_VERSION = "1.3.0"`), HMAC-SHA256 signing, plan limits, and anti-SSRF guards. |
| `functions/api/v1/*`, `functions/api/waitlist.js`, `functions/api/creem-webhook.js` | Edge Control Plane v1 REST API backed by Cloudflare KV namespaces (incl. `/api/v1/bot-radar`). |
| `functions/api/v2/[[path]].js`, `functions/.well-known/jwks.json.js` | Strangler v2 service-binding proxy forwarding Platform 2.0 requests and Ed25519 JWKS discovery to `V2_CONTROL_PLANE`. |
| `clients/integrity_cloud_cli.py` | Zero-dependency Python 3.10+ stdlib CLI client for Cloud Witness, Fleet Killswitch, and Host Heartbeats. |
| `tests/` | 65/66 Node.js unit, UI, security & cross-language E2E tests passing across 11 suites (`tests/*.mjs`, 1 conditional local-fixture skip) + 8 Python CLI tests (`tests/test_cloud_cli.py`) = **73 passing**. |

---

## API Reference

### Cloudflare Pages Functions Endpoints

| Method & Route | Auth / Scope | Purpose |
| :--- | :--- | :--- |
| `GET /api/v1/health` | Public | Read-only service discovery (`v1.3.0`), active endpoints, and KV/secret binding status. |
| `POST /api/waitlist` | Public + honeypot | Persists validated leads into `WAITLIST_KV` and silently traps honeypot bots. |
| `POST /api/creem-webhook` | HMAC-SHA256 | Idempotent Creem checkout/subscription provisioning, out-of-order event reconciliation, refund/cancel revocation, and Platform 2.0 sync. |
| `POST /api/v1/license/claim` | Order + email | Fail-closed license claim verifying normalized email + order ID; burns one-time `IHO` owner token on first claim. |
| `GET\|POST /api/v1/witness/notarize` | `Bearer <key>` | Hash-chains SHA-256 receipts (`<= 16 KB`), signs via HMAC, and stores recent witness history in `WITNESS_KV`. |
| `GET\|POST /api/v1/killswitch/state` | `Bearer <key>` / `IHO` | Central Fleet Killswitch (`KILLSWITCH_KV`): tighten-only for agent tokens (`panic`, `off`, `scope-off`); owner-only for restore (`resume`, `on`, `scope-on`). |
| `GET /api/v1/dashboard/overview` | Owner (`IHO`) | Fleet overview: active hosts, plan quotas (`Pro Solo` 3 hosts / `Team` 15 hosts / `Enterprise` unlimited), recent witness receipts, and audit trail. |
| `POST\|DELETE /api/v1/hosts/heartbeat` | `Bearer <key>` / `IHO` | Records host heartbeats and block events (unions observed agents); `DELETE` removes a host (owner-only) and frees its quota slot. |
| `GET\|POST\|DELETE /api/v1/keys/manage` | Owner (`IHO`) | Issues and revokes scoped `IHA-` team/agent subkeys (hashed at rest; plaintext never stored in `key:<hash>`). |
| `GET\|POST /api/v1/alerts/config` | Owner (`IHO`) | Configures Telegram/Slack webhook alerting with anti-SSRF self-block validation. |
| `* /api/v2/*` & `GET /.well-known/jwks.json` | Strangler v2 | Proxies Platform 2.0 Durable Object SQLite Control Plane and public Ed25519 JWKS verification keys via `V2_CONTROL_PLANE`. |

### Required Cloudflare KV & Secret Bindings

- **KV Namespaces:** `WAITLIST_KV`, `LICENSES_KV`, `WITNESS_KV`, `KILLSWITCH_KV`
- **Service Binding (Platform 2.0):** `V2_CONTROL_PLANE`
- **Secrets:** `WITNESS_SIGNING_SECRET`, `OWNER_ADMIN_SECRET`, `CREEM_WEBHOOK_SECRET`

---

## Cloud CLI

`clients/integrity_cloud_cli.py` is a standalone, zero-dependency Python 3.10+ stdlib client that talks directly to the Control Plane API and uploads only SHA-256 digests and compact metadata:

```bash
# Check control-plane health
python clients/integrity_cloud_cli.py --base-url https://integrityharness.dev health

# Inspect current fleet killswitch state
python clients/integrity_cloud_cli.py --base-url https://integrityharness.dev killswitch-get

# Trigger tighten-only fleet PANIC (allowed with scoped IHA- agent key)
python clients/integrity_cloud_cli.py --base-url https://integrityharness.dev killswitch-panic --reason "runaway tool loop"

# Owner-only restore (requires INTEGRITY_OWNER_ADMIN_TOKEN or --admin-token)
python clients/integrity_cloud_cli.py --base-url https://integrityharness.dev killswitch-resume --admin-token "$INTEGRITY_OWNER_ADMIN_TOKEN" --reason "verified clean"
```

Additional commands: `witness-notarize`, `witness-list`, `heartbeat`, `audit-block`, `killswitch-off`, `killswitch-scope-off`, `killswitch-on`, `killswitch-scope-on`.

---

## Security Model

- **Strict Self-Only CSP (`_headers`):** `default-src 'self'`, `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Strict-Transport-Security: max-age=31536000; includeSubDomains`. Zero external CDNs, analytics trackers, or third-party scripts.
- **No Plaintext Key Storage:** License keys and scoped `IHA-` subkeys are hashed with Web Crypto SHA-256 before persistence; `IHA-` keys cannot read `order_id` or billing email.
- **No Zombie Keys:** Creem refund/cancellation revokes keys permanently; replayed webhooks after cancellation never resurrect revoked licenses.
- **Anti-SSRF & Payload Caps:** Alert webhook targets are validated against loopback/private/self origins; request bodies are strictly capped (`16 KB` API / `32 KB` webhooks).

---

## Local Verification

CI runs on `ubuntu-latest`, `windows-latest`, and `macos-latest` with Node.js 22 and Python 3.12:

```bash
# 1. Control Plane, UI, security & cross-language E2E tests (65/66 Node.js passing across 11 suites)
node --test tests/*.mjs

# 2. Zero-dependency Python Cloud CLI tests (8 tests)
python -m unittest discover -s tests -p "test_*.py" -v
# or: python -m pytest -q
```

---

## Integrity Harness Ecosystem

Part of the **[Integrity Harness](https://integrityharness.dev)** mechanical safety & governance stack for autonomous AI coding agents:

| Repository | Role | Runtime & Status |
| :--- | :--- | :--- |
| **[agent-killswitch](https://github.com/BlackBadHope/agent-killswitch)** | OS process-tree emergency stop (`panic` / `resume` blocked for LLM ancestors with `exit 3`), vendor-agnostic time-bounded **Break-Glass** (default OFF, `master_panic` wins), fail-closed missing state, atomic lockfile, 5-IDE hooks & firewall cutoff | Python 3.10+ stdlib · `v0.3.3` · 103/103 tests · PyPI `integrity-killswitch` + Official MCP Registry · MIT |
| **[agent-token-forensics](https://github.com/BlackBadHope/agent-token-forensics)** | Hardened strictly read-only JSONL analyzer & allowlisted-root MCP server for prompt-cache bust cliffs, compaction inflections & identical retry loops | Python 3.10+ stdlib · `v0.2.0` · 41/41 tests · PyPI `agent-token-forensics` + Official MCP Registry · MIT |
| **[evidence-gate](https://github.com/BlackBadHope/evidence-gate)** | SHA-256 digest-bound test ledger & anti-loop rate-limit FSM (`64.4×` CLI / `976×` in-proc cache speedup) | Python 3.10+ stdlib · `v0.1.2` · 36 tests · PyPI `integrity-evidence-gate` · MIT |
| **[integrity-web-gate](https://github.com/BlackBadHope/integrity-web-gate)** | Safe 3-Tier Web Driver & Execution Firewall MCP (`allow_writes=False` default), fuzzer-hardened (1,826 → 0 B3 findings across PathJail/SecretScrubber/SSRF), 25 declarative recipes & transactional rollback | Python stdlib (0 deps) · `v0.2.0` · 45/45 tests · PyPI `integrity-web-gate` · MIT |
| **[integrity-platform](https://github.com/BlackBadHope/integrity-platform)** | Platform 2.0 core: hardened Go daemon (`integrityd`, `5.66 µs` policy eval, `59.7 µs` Ed25519 verify) + Cloudflare Durable Object SQLite + Ed25519 JWKS Witness | Go 1.23+ · Cloudflare Workers DO · `v2.0.0-alpha.2` · 37/37 tests · MIT |
| **[neon-studio](https://github.com/BlackBadHope/neon-studio)** | 100% Google ToS-compliant local Gemini coding harness (Official Gemini API, Official Gemini CLI & HITL Copy-Paste Bridge) with Unified SQLite WAL store (Prompt Queue, Checkpoints & 1-click CAS Diff Rewind), fail-closed Security HUD clamping & P0 ledger | Python 3.10+ stdlib (0 core deps) · `v0.5.0` · 98/98 pytest · MIT (`git+https://...`) |
| **[integrity-landing](https://github.com/BlackBadHope/integrity-landing)** | **This repo** — Cloudflare Pages UI (`integrityharness.dev`), Edge Control Plane API, offline `/token-audit`, **7-platform Zero-LLM Bot Radar v2.3** (+ 643-account index) & Platform 2.0 Strangler Proxy | Cloudflare Pages + Functions · 73 passing (65/66 JS + 8 Py) · MIT |

### Verified Local Hook Performance (Dec 2026 · 25 Optimization Waves)

Same-host before/after benchmarks against reconstructed pre-Wave-1 preimages (zero mocks, `166/166` pytest PASS in `5.46s`, `0` security regressions; `S_ISLNK`, `O_NOFOLLOW`, `allow_nan=False`, and atomic `fsync` preserved):

- **PreToolUse E2E subprocess p50:** `177.20 → 85.10 ms` (`-52.0%`, `2.08×`)
- **Hook cold import:** `154.55 → 45.07 ms` (`-70.8%`, `3.43×`)
- **Secret scanner:** `0.867 → 0.051 ms` (`-94.1%`, `17.01×`)
- **Fast file SHA-256 check:** `0.321 → 0.027 ms` (`-91.6%`, `11.96×`)
- **120-file state GC:** `7.849 → 0.642 ms` (`-91.8%`, `12.23×`)

---

## License & Independent Status

- **License:** [MIT License](./LICENSE) — Copyright (c) 2026 BlackBadHope.
- **Security Policy:** See [SECURITY.md](./SECURITY.md).
- **Disclaimer:** Integrity Harness is an independent open-source project by BlackBadHope and is not affiliated with, endorsed by, or sponsored by Google, Anthropic, OpenAI, Cloudflare, Cursor, or any other third-party vendor.
