# VISUAL_QA_REPORT — Desktop (1440x900) & Mobile (375x812) Inspection

**Target Server:** `.\.bin\plan-taskos.exe serve --port 4562` (`http://127.0.0.1:4562`)  
**Console Errors:** `0` across all passes · **Failed Network Requests:** `0`

## 1. Desktop QA (`1440x900`) — Dark & Light Modes
- **Dark Mode `.obs-lockup-banner` (`?tab=flow`):** Rendered visibly (`58.88 x 33.98 px`) from `/assets/crayon-lockup-dark-B4qqe3TI.webp` (`HTTP 200`, `image/webp`).
- **Light Mode `.obs-lockup-banner`:** Swapped cleanly via theme selector to `/assets/crayon-lockup-light-DNwMuiYU.webp` (`HTTP 200`, `58.88 x 33.98 px`).
- **`TabNav` Custom Icons:** All 4 group headers (`Observe`, `Act`, `Verify`, `Explore`) rendered their `13x13` inline `<svg aria-hidden="true">` icons beside labels cleanly.
- **`NextActionBar` Action Icons:** `Intip Tugas` (`112.47 x 32.00 px`) rendered `<svg width="14" height="14">` cleanly inside the button label.
- **`CrayonTour` Light Mode Legibility:** Dark `#07080d` ink on `#ffe600` highlight fill pill maintained crisp readability over light card surfaces.

## 2. Mobile Viewport QA (`375x812`) — Before & After Fix
- **Mobile Flow Board (`/?tab=flow`):** `body` width `360px`, horizontal scroll delta `0px`; top utility, tour, KPIs, and all 4 Flow Lanes stack cleanly in 1 column.
- **Mobile Riot Stage (`/?tab=riot`) Initial Issue Caught -> Fixed:**
  - *Caught:* `.riot-btn-group` lacked `flex-wrap: wrap`, clipping `FIT`/`EXPAND` beyond `337.81px`; `.riot-feed-detail` caused a horizontal scrollbar in `.riot-feed-list`.
  - *Verified After Rebuild:* `FIT` (`rightEdge = 149.79 <= 337.81`) and `EXPAND` (`rightEdge = 216.85 <= 337.81`) wrap onto row 5 cleanly inside toolbar bounds (`allButtonsInsideToolbar: true`); `.riot-feed-list` max child width `282.25 <= 311.63` with zero horizontal scrollbar across all 40 feed entries.
- **Minor Known Visual Behavior:** Initial `100%` canvas zoom inside `311.63 x 356 px` mobile Riot box clips the right Boss node until user clicks `FIT` or pans horizontally (working as designed for interactive zoomable canvas).
