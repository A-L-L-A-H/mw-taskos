# 16 — Performance & Security Review

## 1. Frontend Bundle & Asset Performance
| Metric | Before Lazy Split | After `React.lazy` Split (`TabPanels.tsx`) | Impact |
|---|---|---|---|
| Entry JS Chunk (`index-*.js`) | `601.57 kB` (`185.26 kB` gzip) | `437.07 kB` (`142.10 kB` gzip) | **`-27.3%` initial JS**, eliminated Vite `>500 kB` warning |
| Entry CSS (`index-*.css`) | `257.57 kB` (`40.20 kB` gzip) | `239.97 kB` (`37.83 kB` gzip) | Split secondary view stylesheets cleanly into async chunks |
| Vite Production Build Time | `1.24s` | `428ms` | Fast incremental rebuilds |
| Runtime WebP Artwork Pack | 14 optimized WebPs (`21.20 kB` – `145.69 kB`) | Same, enforced via `mw-design` `asset-qa.test.mjs` | Zero external CDN dependencies |

## 2. Security & Boundary Posture
- **Strict Loopback Binding:** Observatory server binds to `127.0.0.1` by default (`--host 127.0.0.1`).
- **Strict Write-Ownership ("Dalam Garis"):** `proveDisjointOwnership` (`src/core/disjoint-prover.ts`) + claim-time baseline dirty-file capture (`captureBaselineDirtyFiles` in `src/runner/scope-gate.ts`) reject out-of-scope file mutations before proof sealing or commit.
- **Secret Redaction & Read-Only Envelopes:** `src/core/redaction.ts` scrubs sensitive tokens before episodic storage or `/api/proofs` UI delivery (`ProofChainView`).
- **Zero External Network Requirement:** Fonts (`woff2`), icons (`CrayonIcons.tsx`), favicon, and WebP illustrations embed directly inside the compiled binary (`embedded-ui.ts`).
