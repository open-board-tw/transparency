# Yellow Card Civic Relay Ledger (v25.0)

An independent, zero-backend, zero-external-JavaScript civic transparency archive for Taiwan covering consumer false-advertising administrative warnings, traffic illegal-parking hotspots, and environmental noise nuisance reports.

## Core Design Principles
- **Strict Epistemic Separation**: Clearly separates official government replies, crowdsourced observations, merchant/stakeholder clarifications, and verified formal penalty decisions (`decisionNo` + public `https://` `decisionUrl`). Never substitutes for government legal rulings.
- **Zero-PII Architecture**: Client-side `<canvas>` irreversible redaction, cross-layer NFKC full-width/half-width PII & Taiwan license plate blocking (cars, 3-3/3-4 motorcycles, IDs/ARCs, Luhn credit cards), and local-only `privateVault` with Web Crypto **AES-256-GCM** encrypted backup.
- **Zero-Cost GitHub Pages & Actions**: Verified GitHub Issues automatically open Pull Requests updating `public_ledger.json`, `public_ledger.ndjson`, `feed.xml` (Atom 1.0 with per-case JSON links), `api/summary.json`, `api/cases/<id>.json`, `snapshots/`, `HEALTH_REPORT.md`, and `SHA256SUMS.txt`.
- **Open Licensing**: Source code under MIT License; de-identified public metadata dedicated under **CC0 1.0**.

## Quick Verification (376 Automated Tests + 14 Chromium E2E)
```bash
npm run check:all        # 376 tests + CLI integrity + snapshot verify + 35-file SHA256SUMS
npm run preflight        # 25 required paths + cross-artifact parity + zero-PII + snapshots
npm run audit:html       # CSP directives, zero eval/inline handlers, rel=noopener & ARIA
npm run modular:verify   # Byte-exact src/ <-> index.html roundtrip verification
npm run snapshot:diff    # Longitudinal snapshot diff & case disappearance alert
npm run snapshot:guard   # Fail-fast CI gate if any historical case disappears
```
