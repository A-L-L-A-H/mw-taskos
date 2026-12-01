# 03 — Creative Direction & Design Rationale

## 1. Rejected Generic Patterns
- **Generic SaaS Gray-on-Charcoal:** Rejected rounded blurred glassmorphism cards (`backdrop-blur`, soft purple gradients) that make developer tools look indistinguishable from AI-generated templates.
- **Sober Corporate Jargon:** Rejected lifeless headings like *"Execution Telemetry Overview Matrix"* in favor of human, memorable language grounded in a real physical metaphor.
- **Decoration Without Constraint:** Every visual flair in TaskOS (comic ink offsets, Boss HP ring, Stempel Bintang 100 seal, beam tags) maps directly to live backend state—zero decorative filler animations without meaning.

## 2. Chosen Creative Direction: "Tactile Sketchbook-Meets-Riot-Stage"
TaskOS inhabits its own unmistakable world: **a kindergarten art classroom run with Persona-5 Riot discipline ("TaskOS: Buku Gambar 24 Crayon")**.
- **Emotional Resonance:** Watching 24 autonomous AI agents edit your repository shouldn't feel like auditing a server rack at 2 AM—it should feel like watching 24 colorful crayons neatly color an exhibition mural without crossing lines.
- **Technical Seriousness Underneath:** Playful storytelling sits on top of uncompromising engineering: SQLite WAL storage, pairwise disjoint file-ownership proofs, lease expiry preemption, secret redaction, and SHA-256 DAG-Merkle envelopes.

## 3. Core Visual & Behavioral Pillars
1. **Hard Ink Borders & Comic Drop Shadows (`4px 4px 0`):** Panels feel like cutout cardboard cards & sketchbook sheets, legible in Dark ("Papan Tulis Hitam"), Light ("Buku Gambar Hangat"), and High Contrast modes.
2. **Spatial Priority (`Pameran Riot` + `Meja Kerja`):** Users land directly on spatial flow or switch to the animated 2D Riot Stage where active agents orbit waves and strike the Paper Boss (`boss-kertas-raksasa.webp`) when tasks complete.
3. **Bespoke Assets + Vector Micro-Marks:** Hand-curated `@moonwitness/assets/illustrations/crayon-pack` WebP illustrations handle large storytelling surfaces (backdrops, mascots, stamps), while lightweight inline SVG `CrayonIcons` handle crisp UI badges and favicon.
