# Security Policy

## Supported Versions

The live `main` branch deployed to `https://integrityharness.dev` is actively maintained and patched.

## Reporting a Vulnerability

Please **do not** open public GitHub issues for suspected security vulnerabilities, authentication bypasses, XSS/CSP issues, SSRF, or billing webhook flaws.

Report vulnerabilities privately via:

1. **GitHub Private Vulnerability Reporting (Preferred):** [github.com/BlackBadHope/integrity-landing/security/advisories](https://github.com/BlackBadHope/integrity-landing/security/advisories)
2. **Direct Security Contact:** `security@integrityharness.dev`

Please include steps to reproduce, affected URL/function path, and expected vs. actual security behavior. We aim to acknowledge reports within 48 hours.

## Security Boundaries

- **Strict Self-Only CSP:** Zero external CDNs, fonts, iframes, or `eval()`.
- **Role Separation:** Scoped agent sub-keys (`IHA-*`, `role === "agent"`) can never invoke tenant-owner restore/admin controls, even if a platform admin header is present.
- **Zero Hardcoded Upstream Workers:** Platform 2.0 proxy routes require explicit `env.V2_CONTROL_PLANE` Service Binding or `env.CONTROL_PLANE_ORIGIN` configuration (fail-closed `503` otherwise).
- **Edge Caching & Rate Limiting:** Public telemetry/relay endpoints (such as `/api/v1/bot-radar`) enforce edge caching and per-IP rate limiting.
