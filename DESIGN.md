# Integrity Harness v5 — Nixie-Tube Laboratory Verification Rack (`DESIGN.md`)

- **Owner Selection:** Concept B (`signals-instruments-nixie-laboratory-counter`), replacing the retired dark-navy SaaS template completely.
- **Material & Palette:**
  - Blackened brushed steel chassis ground: `#0E0E10` (with subtle horizontal brushed grain)
  - Recessed anodized aluminum bays: `#15161A` / `#1C1E24` with beveled machined edges and corner rack bolts
  - Smoked glass tube cavities: `#090807`
  - Warm Nixie plasma orange (sole warm accent): `#FF6B1A` / `#FFB057` / `#FFE0A3` core
  - Crimson guarded fault switch & mismatch alarm: `#E53935` / `#FF6659`
  - Engraved brushed steel nameplates: `#CFCCC3` → `#A5A198` with `#111113` stamped ink
- **Signature Interactions:**
  - **ED25519 Cryptographic Verification Bay:** smoked-glass plasma status readout (`PASS · ED25519 VERIFIED`) paired with a red guarded `TAMPER 1 BYTE` toggle that trips crimson `FAIL · INTEGRITY MISMATCH` locally via WebCrypto.
  - **Four-Tube Glass Nixie Telemetry Bank:** recessed plasma counters (`24`, `12`, `00`, `$6,868`) with bolted engraved metal nameplates underneath.
- **Constraints Preserved:** Strict self-only CSP A+, zero external CDNs/fonts, `<=650` visible words on `/`, `LEAKS=0`, 100% Node + Python CI parity.
