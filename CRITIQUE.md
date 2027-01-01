# SECTOR 07 — Critical Review & Change Log

This file records a harsh review of the current build (screenshots captured from the
real game in headless Chromium, software WebGL), the bugs that were confirmed in code,
what was fixed, and what still has to happen before the game can honestly be called
"realistic" in the Bodycam sense.

## 1. Visual critique (from captured gameplay frames)

Captured at 640×360, medium preset, Fire Range (deterministic spawn).

| Area | Verdict | Notes |
|---|---|---|
| Environment geometry | **Poor** | Compound is built from flat grey boxes. No props with believable silhouettes, no clutter, no wear variation, no decals that read at distance. Reads as a blockout, not a location. |
| Lighting | **Weak** | One warm sun directional light plus a hemisphere fill. Hard, unmotivated sun hotspot on the floor reads as a wet-look glare rather than sun on asphalt. Interiors are flat. No bounce from ground to walls, no contact shadows. |
| Materials | **Mixed** | PBR surface sets are present but everything is roughness ~0.9, so surfaces look like matte paper. The blue/red/yellow paint materials are flat colour with no grime variation. |
| Characters | **Poor** | Quaternius low-poly humans with a box vest and box pouches glued on. Target/hostile silhouettes are hard to read at range. |
| Weapon / hands | **Acceptable** | Viewmodel and gloved hands are readable, but the weapon looks pasted on; no sling, no handling noise matching the motion. |
| Bodycam pipeline | **Good core, over-processed** | Fisheye, chroma, grain, and vignette are all present. Stacked together they wash out the image and hide the low geometry detail instead of selling it. Grain and scanline intensity are too strong at default. |
| HUD | **Busy** | Burn-in text, a wrapped mode banner ("FIRE RANGE // FREE PRACTICE") overlaps the live-feed status line, and vitals, ammo, and mode text compete for space. |

Bottom line: the optical idea is right, but the world under it is not yet good enough
to look realistic. The camera is doing more work than the scene.

## 2. Confirmed bugs (code audit + tests) and fixes

| # | Area | Bug | Fix |
|---|---|---|---|
| 1 | `main.js` / `entities.js` | **Gun Game ladder broke**: `onWeaponChange` called `refreshWeapon()`, which calls `resetLoadout()`, overwriting the ladder weapon back to the loadout primary straight after it was equipped. | Weapon-model swaps now use `equipCurrentWeapon()` (no loadout reset). |
| 2 | `main.js` | **Gun Game respawn lost the ladder tier** (loadout reset on redeploy). | Respawn re-equips the current ladder weapon in Gun Game. |
| 3 | `modes.js` / `main.js` | **Health regen ignored recent damage**: combat stamped `lastDamageT` from `ctx.time`, which did not exist, so the player regenerated mid-fight. Regen also used a separate mode-local clock. | `buildContext()` exposes a live game-clock getter; `modes.js` regen uses that same clock. Regression assertion added to `tools/sim.mjs`. |
| 4 | `viewmodel.js` | **Overlapping weapon swaps stacked models and hands** (async clear-then-await with no guard). Visible during fast Gun Game kills. | Generation token; stale loads are discarded. |
| 5 | `combat.js` | **Recoil applied twice** per shot (two increments). | Removed the duplicate. |
| 6 | `combat.js` | **Wall-penetration tracer/hit distance was relative to the wrong origin** (recursive call measured from the exit point). | Distances rebased onto the shooter's origin. |
| 7 | `combat.js` | **NaN basis vector** in `fireNPC` when aim is exactly vertical. | Degenerate basis guard. |
| 8 | `main.js` | **Dead-actor removal during `for…of`** skipped the next actor's model update for a frame. | Iterate over a snapshot. |
| 9 | `entities.js` | **Actor disposal leaked materials** (per-actor cloned materials never disposed). | Dispose materials on removal. |
| 10 | `bodycam.js` | **Synchronous GPU readback every frame** (`readRenderTargetPixels`) caused "GPU stall due to ReadPixels" every frame. | Meter sampled every other frame; exposure integration time scaled to match. |
| 11 | `modes.js` | Headshot banner showed hard-coded, wrong XP numbers. | Shows the real bonus (+30 XP). |

Also fixed a test-harness issue: `tools/sim.mjs` now drives a dedicated sim clock.

## 3. Known issues NOT fixed yet (honest list)

- Enemy cover logic is dead code: `aiState` never leaves `'advance'`, so enemies never actually take cover.
- `stalker` zombies have no distinct behaviour (stats only).
- Gun Game kill credit: AI ally kills would advance the player's ladder if allies were ever added to that mode (currently no allies spawn there, so no live impact).
- `killStreak` is tracked but never used or reset between matches.
- HUD banner wraps onto the live-feed status line at 640×360.
- Frame time is dominated by the full-resolution multi-exposure shutter; the adaptive quality helper only steps presets down, it never reclaims quality.

## 4. What it would take to be genuinely "Bodycam-level" realistic

This is a content and lighting project, not a tweak pass:

1. **Scene rebuild with real-scale props**: shipping containers, vehicles, barriers, signage, cable runs, and clutter with wear (decals, grime, chipped paint) in place of flat boxes.
2. **Lighting**: baked or probe-based GI (light probes or lightmaps), contact shadows, a tuned sun with soft shadows, and a tone curve that keeps highlights from turning to flat white.
3. **Characters**: properly rigged, textured, and proportioned models with readable silhouettes (replace the glued-on box vests).
4. **Grade retune**: reduce grain, scanline, and washout so the geometry reads; keep the fisheye, chroma, and vignette.
5. **Review loop**: a real screenshot-based review pass on a GPU machine. The sandbox here has 2 CPUs and software WebGL, which limits how many visual iterations are practical.

## 5. Verification

- `npm run qa` passes (asset integrity, catalog, shader audit, physics, sim with new regression assertions, boot smoke, production build).
- Live headless run of Outbreak loads, deploys, and runs frames with no console errors.
