# Integrity Harness (`integrityharness.dev`)

Production web specification, live client-side Ed25519 receipt verifier, and Cloudflare Pages Control Plane for **Integrity Harness**.

## Live Surfaces

- `/` — Verifiable Literate RFC (KPN/Biba fault injector, live WebCrypto `Ed25519` `drift_receipt.v1` verifier, `<= 2048 B` Continuity Capsule gate, wire schemas, open-source repositories & scoped PyPI packages, TCB boundaries, and BibTeX citation).
- `/security` — Enterprise Security Architecture, Zero-Code-Egress model, Ed25519 JWKS Witness, and Standard DPA.
- `/llms.txt` & `/.well-known/agent-spec.json` — Agent-readable specification and package manifest.
- `/.well-known/jwks.json`, `/api/v1/health`, `/api/v2/health` — Live Cloudflare Pages Control Plane & Witness discovery endpoints.
- `/privacy`, `/terms`, `/activate`, `/thank-you` — Legal disclosures and license activation flows.

## Security & CSP Posture

- Zero external JS/CSS CDNs or third-party font loads; strict CSP A+ (`default-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`, `COOP: same-origin`, `HSTS`).
- Zero inline event handlers; all interactive verification runs 100% locally in the browser via native `crypto.subtle`.

## Local Verification

```bash
node --test tests/*.mjs
python -m unittest discover -s tests -p "test_*.py" -v
```
