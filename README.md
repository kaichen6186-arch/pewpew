# SECTOR 07 // BODYCAM

A realistic tactical body-camera shooter built from scratch in **Three.js + Vite** — no game engine. The realism comes from the optical pipeline, the chest-mounted camera rig, PBR surfaces, real firearm recordings, and tactical AI.

## Run

```bash
npm install
npm run dev       # http://localhost:5173
npm run build     # production bundle
npm run qa        # asset integrity + shaders + headless gameplay sim + build
```

Open the live preview, click **DEPLOY TO SECTOR** (locks pointer), and press **ESC** to pause/configure.

## Modes

| Mode | Description |
|---|---|
| **OUTBREAK** | Wave-based zombie survival with escalating infected types (shambler, runner, stalker, brute), supply drops, headshot bonuses, and wave records. |
| **TEAM DEATHMATCH** | 4v4 with 3 AI squadmates who follow, flank, take cover, engage, and call out contacts. First to 50 kills. |
| **NIGHT RAID** | Blackout conditions, one life, flashlight + bounce lighting, 4-minute hold. |
| **GUN GAME** | 12-weapon ladder, one kill per tier, knife finisher. |
| **FIRE RANGE** | Free practice against armored targets with any owned weapon. |

## Features

- **Bodycam optical pipeline** (`src/render/bodycam.js`): wide supersampled HDR render → multi-exposure sub-frame shutter (1/2/4/8×) → equidistant fisheye with radial chromatic aberration and edge smear → clipped-highlight bloom pyramid → asynchronous log-luminance auto-exposure meter with highlight protection → cheap sensor sharpening, hard white clip, cool desaturated grade, 30 Hz coarse grain, CMOS read-out lines, encoder blocks, lens smudges, image circle.
- **Chest-mounted camera rig** (`src/render/rig.js`): spring-chased yaw/pitch with overshoot, footfall kick impulses, stride bob/sway/roll, breathing, lean, death drop, heavy-brute tread shake, configurable motion scale.
- **19 realistic PBR weapons** (`src/game/weapons.js`): Sint3D Arsenal GLBs, real ballistics (spread, falloff, penetration, headshots, cover penetration), ADS optical zoom, procedural gloved hands, recoil/reload/bolt animations, muzzle flash, brass ejection, bullet tracers, decals, and 5 attachment slots (optic, muzzle, underbarrel, magazine, ammo type).
- **Settings & full keybind rebinding**: graphics presets + individual optical/world sliders, mixer, difficulty, HUD style, sensitivity, gamepad support, settings export/import.
- **Shop & progression**: credits, XP, 15 ranks, unlocks, 7 perks, spawn gear, daily contracts, persisted stats, 2 loadout slots.
- **Audio**: real CC0 firearm recordings with distance occlusion and HRTF panning, procedural foley (shells, impacts, bullet whiz, heartbeat, tinnitus, zombie groans, radio), room reverb, ambient wind/hum.
- **Adaptive quality**: steps down shutter/supersample when frame times exceed budget unless pinned.

## Architecture

```
src/
  core/     settings, profile, input (binds + gamepad), audio, physics, utils
  render/   bodycam (shader pipeline), rig, world (Sector 07 + lighting), viewmodel, fx
  game/     weapons catalog, entities, ai, combat, modes
  ui/       hud (diegetic burn-in), menu (main/shop/settings/pause/scoreboard)
tools/      fetch_assets.py (open asset downloader + optimizer), check.mjs, sim.mjs
```

## Research & QA

The optical pipeline follows the public MIT technical breakdown of Blendi Byl's *Quarantine* (`patch.gg/blog/bodycam-effect-threejs`) — specifically the equidistant fisheye mapping, four-exposure shutter, log-luminance meter, clipped-highlight bloom, small-sensor grade, and chest rig. All code here is original.

`npm run qa` runs five automated review agents, a headless gameplay simulation, and a DOM/WebGL-mocked boot + frame-loop smoke test (`tools/boot_smoke.mjs`):
1. GLB binary / embedded texture / catalog integrity
2. Weapon-sound-model-stat cross-checks
3. GLSL shader brace/uniform/pipeline audit
4. Collision, sliding, raycast, LOS, cover-nudging tests
5. Full 90 s Outbreak + 4v4 TDM + Gun Game + Night Raid simulation (bot AI, ballistics, kills, wave advancement, match end, progression)
6. Boot-to-menu + 120 frames per mode + all menu screens smoke test, catching startup and frame-loop crashes without a browser

See `CREDITS.md` for open-asset licenses.
