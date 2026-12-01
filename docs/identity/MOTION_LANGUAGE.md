# MOTION_LANGUAGE — Purposeful Kinetics & Reduced Motion

## 1. Motion Philosophy
Motion in TaskOS exists solely to signal **state transitions and live agent concurrency**—never scroll-jacking, decorative parallax, or gratuitous looping spinners on static screens.

## 2. Timing & Curve Tokens (`tokens.css`, `motion.ts`)
- `--crayon-dur-micro: 120ms` (`durationFor("micro")`): Hover border snaps, focus rings, Riot toolbar buttons.
- `--crayon-dur-std: 240ms` (`durationFor("standard")`): Flow card entry (`obs-flow-card-in`), drawer open, tab transitions.
- `--crayon-dur-emphasis: 480ms` (`durationFor("emphasis")`): Proof chain link seal (`obs-link-seal`), SSE change pulses (`obs-pulse-once`).
- Curves: `--crayon-ease-snap: cubic-bezier(0.2, 0.9, 0.25, 1)` & `--crayon-ease-out: cubic-bezier(0.16, 1, 0.3, 1)`.

## 3. Signal & Feedback Behaviors
- **SSE Live Beacon (`.obs-top-on-air::before`):** Gentle opacity pulse while live; pauses immediately under `prefers-reduced-motion: reduce`.
- **Snapshot Delta Pulse (`ChangePulse.tsx`):** Single-shot highlight when SSE delta mutates a task or seals a proof (`data-changed="true"`).
- **Reduced-Motion Compliance:** Both `motion.css`, `riot-theme.css`, `riot-stage.css`, `proof-chain.css`, `live-ticker.css`, and `change-pulse.css` disable keyframe animations and transitions cleanly under `@media (prefers-reduced-motion: reduce)`.
