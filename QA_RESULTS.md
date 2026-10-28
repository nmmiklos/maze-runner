# Acceptance checks

Date: 2026-10-28. Checks were run using Node.js v24.17.0 on this Windows machine, loading the same pinned Three.js 0.180.0 code as the browser. The temporary validation harness used mocked canvas drawing, renderer and Web Audio nodes where noted. These CPU checks are not a browser playthrough. A subsequent real headless Chromium capture session is documented below.

## Passed

- JavaScript syntax checks for the runtime modules and static server.
- 20x20 grid dimensions and the requested tile numeric IDs.
- All 197 walkable cells reachable from the elevator; nine designated objective nodes.
- 1,182 long-movement circle/grid collision sweeps remain in walkable space.
- The same 1,182 sweeps also pass strict nearest-point circle/AABB wall-clearance checks.
- 38,809 paired line-of-sight queries are symmetric under exact supercover DDA traversal; closed lift doors block movement and sight until opened.
- Environment construction and 120 update ticks: 28 mesh batches, 1,957 instances, ten base-world lights.
- Thirty randomized objective assignments select exactly two families with the required 3/2/1 unit counts.
- Device aim/reach checks, holding E, saved partial progress, and 65/45 dB objective interaction noise.
- Objectives do not automatically call the lift. A separate aimed E press starts a full 20-second countdown; cabin entry after opening triggers victory.
- Timers remain arming through the four-second delay, ring at 95 dB for the next five seconds, then become retrievable; inventory returns to two.
- Thirteen actor acceptance suites covering idle/walk/crouch/sprint/crank noise, +25%/second charging, zero-noise breath holding, seven-second O2 supply, 85 dB gasp, five-second lockout, one-second breadcrumbs and 18-second decay.
- Three continuous seconds of beam freeze lead to HUNT, battery zero and an eight-second bulb lockout.
- Hearing checks cover the specified uncertainty formula, medium-noise tailing, exact loud-noise targeting and decoy focus.
- Tailing stops with exactly one delayed enemy step after 0.25 seconds; sprinting while tailed transitions immediately to HUNT, even when a fresh sprint-noise event arrives in the same tick.
- Silent alcoves block visual acquisition outside touch distance.
- Death keeps a live scene adapter and settles the headcam at 0.24 m with a 75-degree roll.
- HUD and radar construction/update against a mocked canvas/DOM.
- All 14 procedural sound kinds produce bounded mock audio graphs; 114 positional panners and 1,635 finite parameter schedules checked. Voice cap is 32; mute/filter/listener/dispose paths execute.
- Composition-root smoke check: real scene/simulation classes, mocked renderer, 250 frames / 500 two-pass render calls. Start, pointer lock event wiring, movement noise, crouch, breath, crank, radar toggle, paused simulation time and resume execute without a runtime exception.
- Random movement stress run: 759 legal simulation frames before a natural enemy catch, with finite coordinates, wall exclusion and only the five permitted public AI states throughout.
- Static server returns HTTP 200 with correct MIME types for HTML, all runtime modules and CSS. Hidden .git access returns 403.

## Browser screenshot session

- Captured real 1440 x 900 PNGs of the menu, live gameplay and debug radar in docs/screenshots/.
- Headless Chromium used software WebGL (SwiftShader); the live scene and VHS shader rendered successfully. This is not a real-GPU performance benchmark.
- Clicking INITIALIZE FEED reached playing with actual pointer lock; keyboard movement and Tab radar toggling executed. The boot-error field remained empty.
- The menu console check reported no errors. Audio audibility was not evaluated.

## Not established by these checks

- Rendering quality and performance on a real GPU, subjective readability or camera comfort.
- Pointer-lock compatibility across browsers or audible Web Audio autoplay acceptance on target devices.
- Audible sound quality, spatial perception, mix comfort or headphone volume.
- A measured 60 FPS target, cross-browser compatibility or a complete human-played escape run.
- Production game balance, accessibility certification or mobile/touch support.

## Manual browser checklist

1. Run start.ps1, open localhost:8080, click INITIALIZE FEED and verify mouse capture and audible ambience.
2. Toggle Tab off for a clear playfield. Verify the lamp lights concrete, floor glass and nearby devices without excessive darkness.
3. Compare normal/crouched/sprint steps; crank with R and listen for the spatial stalker steps behind walls.
4. Test an alcove with F off and Space held, then deliberately exhaust O2.
5. Use a timer; confirm ticking for four seconds, ringing for five, then E pickup while looking down.
6. Freeze a suspicious stalker, release the beam before three seconds, then repeat and deliberately overcharge.
7. Complete both objective families, press the lift call panel and watch its wall display count down for 20 seconds.
8. Enter the open cabin to win; press R to rerandomize. On another run, get caught and verify that the floor-camera scene stays visible behind the cracked lens and minimal reboot prompt.
