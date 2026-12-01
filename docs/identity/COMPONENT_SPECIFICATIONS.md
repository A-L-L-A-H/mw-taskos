# COMPONENT_SPECIFICATIONS — Core & Product-Specific Contracts

| Component | File | Variants / Props | Accessibility & Responsive Contract |
|---|---|---|---|
| **CrayonIcons (`CrayonMark`, `*Icon`)** | [CrayonIcons.tsx](file:///z:/repo/mw-taskos/ui/src/components/CrayonIcons.tsx) | Primary, Mono, Compact, 6 domain icons (`size`, `SVGProps`) | Always `aria-hidden="true"`; pairs with visible text labels |
| **Brand Strip & Lockup** | [ObservatoryShell.tsx](file:///z:/repo/mw-taskos/ui/src/components/ObservatoryShell.tsx) | Switches `crayon-lockup-light.webp` vs `crayon-lockup-dark.webp` via `mode` | `.obs-brand-strip` wraps cleanly on `<640px`; max-height `34px` |
| **CrayonTour** | [CrayonTour.tsx](file:///z:/repo/mw-taskos/ui/src/components/CrayonTour.tsx) | 3 sequential steps; Skip / Prev / Next / `Buka Pameran Riot` | `aria-label="First-Run Crayon Tour"`; dark-on-yellow headline badge guarantees Dark & Light contrast |
| **TabNav** | [TabNav.tsx](file:///z:/repo/mw-taskos/ui/src/components/observatory-shell/TabNav.tsx) | 4 groups (`Observe`, `Act`, `Verify`, `Explore`) w/ matching `CrayonIcons` | Horizontal scroll track on `<1024px` with `whitespace: nowrap` triggers & visible focus outline |
| **NextActionBar** | [ActionFeedback.tsx](file:///z:/repo/mw-taskos/ui/src/components/ActionFeedback.tsx) | `recover` / `inspect` / `claim` / `verify` with matched `CrayonIcons` | Descriptive `aria-label`; full-width stack + `min-height: 40px` below `640px` |
| **FlowBoard** | [FlowBoard.tsx](file:///z:/repo/mw-taskos/ui/src/components/views/FlowBoard.tsx) | 4 lanes (`ready`, `claimed`, `verifying`, `sealed`) + `stamp-bintang-100.webp` | 4-col grid on desktop; 1-col stack below `640px` preserving `data-lane` semantics |
| **CommandPalette** | [CommandPalette.tsx](file:///z:/repo/mw-taskos/ui/src/components/CommandPalette.tsx) | Keyboard `⌘K`/`Ctrl+K`, bilingual `searchText` index | `role="listbox"` / `role="option"`, ArrowUp/Down/Enter/Esc focus management |
