# DESIGN_SYSTEM_CHANGELOG — Identity Forge Release Notes

## [Identity Forge v1.0.0] — 2026-12-02

### Added
- [ui/src/styles/tokens.css](file:///z:/repo/mw-taskos/ui/src/styles/tokens.css): 4-layer CSS design token architecture (`--crayon-*` primitives, geometry, z-index strata, motion curves, focus & touch contracts).
- [ui/src/components/CrayonIcons.tsx](file:///z:/repo/mw-taskos/ui/src/components/CrayonIcons.tsx): Added `CrayonMarkMono` and `CrayonCompactMark` alongside `CrayonMark` and 6 domain vector icons (`2px` square stroke).
- **Visible `.obs-brand-strip` Lockup Row:** Added theme-reactive lockup container in [ObservatoryShell.tsx](file:///z:/repo/mw-taskos/ui/src/components/ObservatoryShell.tsx) & [riot-theme.css](file:///z:/repo/mw-taskos/ui/src/styles/riot-theme.css).
- **`docs/identity/` (15 Formal Specifications):** Complete Brand DNA, Visual Language, Logo, Typography, Color, Iconography, Motion, Tokens, System, Components, Responsive, Accessibility, Implementation, QA, and Changelog docs.

### Changed
- [TabNav.tsx](file:///z:/repo/mw-taskos/ui/src/components/observatory-shell/TabNav.tsx) & [ActionFeedback.tsx](file:///z:/repo/mw-taskos/ui/src/components/ActionFeedback.tsx): Integrated custom `CrayonIcons` SVG marks into nav group headers and `NextActionBar` CTAs.
- [ui/package.json](file:///z:/repo/mw-taskos/ui/package.json): Aligned package version `0.1.0 -> 1.0.0`.
- [riot-theme.css](file:///z:/repo/mw-taskos/ui/src/styles/riot-theme.css) & [riot-stage.css](file:///z:/repo/mw-taskos/ui/src/styles/riot-stage.css): Added accessible `:focus-visible` outline rings, `<= 640px` single-column stacking + `40px` touch target minimum, `.riot-btn-group` wrapping, and `.riot-feed-detail` word wrapping.
