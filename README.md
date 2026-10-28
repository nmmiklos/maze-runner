# SUBLEVEL / TAPE 09

### Keep the light low. Keep your breathing lower.

A playable first-person **VHS analog-horror maze** beneath a decaying industrial facility. Restore the systems, mislead whatever is following you, and survive the freight elevator's final twenty seconds.

**Three.js + Web Audio | Desktop browser | Procedural visuals & sound | No build step**

![Live headcam footage inside the facility](docs/screenshots/gameplay.png)

> Your flashlight can stop it. Three seconds can make that a very bad idea.

## The Tape

- **Found-footage headcam.** Camera bob, mild lens distortion, chromatic separation, grain, scanlines and a reactive vignette. A catch drops the live camera to the floor behind a cracked lens instead of cutting to a flat game-over screen.
- **A handcrafted brutalist maze.** A fixed 20 x 20 layout with interconnected routes, recessed hiding places, broken glass, flickering fixtures and a working freight lift. Concrete, rust, hazard stripes and every prop are generated in code.
- **A stalker that listens.** Five explicit AI states, uncertain sound localization, breadcrumb pursuit, delayed mimic footsteps and corner retreat. Sprinting is fast; it also announces where you are.
- **Three ways to buy time.** Recoverable wind-up timers, a flashlight freeze with a dangerous overcharge limit, and silent breath-holding in dark alcoves.
- **Different jobs every run.** Two objective families are drawn from breakers, CRT calibrators and a corrupted blackbox. Device locations shuffle across nine designated nodes.
- **A synthesized soundscape.** Spatial footsteps, glass crunch, mechanical ratchets, alarms, heartbeat, gasp and a threat-reactive VHS drone. No downloaded audio or generation-service keys.
- **Inspectable systems.** A radar shows objectives, trail, stalker path and acoustic uncertainty. Explicit simulation state and meter/second units establish a later Godot port boundary.

## Captured Footage

Real screenshots from the running browser prototype, not concept art or mockups.

### Tape initialization
![SUBLEVEL title screen and controls](docs/screenshots/menu.png)

### Live telemetry
![Gameplay with debug radar and stalker telemetry](docs/screenshots/radar.png)

Radar is visible by default for testing. Press **Tab** to hide it for a cleaner, more unsettling playthrough.

## Quickstart

Requires **Node.js 20+**, a desktop keyboard/mouse and a browser with **WebGL2**, Pointer Lock and Web Audio support.

~~~sh
node server.mjs
~~~

Open **http://localhost:8080**, then click **INITIALIZE FEED** to capture the mouse and initialize audio.

- **Windows shortcut:** run `.\start.ps1` in PowerShell. It also checks the local Visual Studio Node installation if Node is not on PATH.
- **Alternative:** `npm start`. No dependency installation or bundler is required.
- Any static HTTP server can serve the project. Do not use `file://`; browser ES modules need HTTP.
- Three.js **0.180.0** loads through a pinned CDN import map, so internet access is required. Textures, models and audio are generated locally; there are no paid API requirements.

**Headphones and moderate volume recommended.** Escape pauses and releases the mouse; resume with the on-screen button. Losing focus pauses simulation timers. Contains flicker, sudden sounds and camera shake. Mobile/touch controls are not implemented.

## Controls

| Input | Action |
| --- | --- |
| **WASD / Mouse** | Move / look |
| **Shift** | Sprint: faster, much louder |
| **Ctrl / C** | Crouch-sneak |
| **F** | Toggle the flashlight |
| **Hold R** | Crank dynamo: +25% battery/second, 55 dB |
| **Hold Space** | Hold breath while the flashlight is off |
| **Hold E** | Operate devices; partial progress persists |
| **E** | Collect a tape/timer or press the elevator call panel |
| **G** | Drop an acoustic timer; carry up to two |
| **Tab** | Toggle the debug radar |
| **Escape** | Pause / release mouse |
| **R after death or escape** | Reboot into a newly randomized run |

## Survive the Sublevel

### 01 / Restore the systems

Each run selects **two** of these objective families:

| System | Requirement | Acoustic cost |
| --- | --- | --- |
| **Heavy breakers** | Three units; hold E for 4 seconds each | 65 dB clanking |
| **CRT calibrators** | Two units; face the monitor and hold E for 5 seconds each | 45 dB whine |
| **Corrupted blackbox** | Recover one downed operator's tape with E | +8 dB carrying penalty |

Breaker and calibration progress survives interruption. Leave the device and hide if the corridor behind you stops sounding empty.

### 02 / Manage your signature

| Action | Base noise |
| --- | --- |
| Standing idle | 5 dB |
| Crouch-walking | 10 dB |
| Walking | 30 dB |
| Sprinting | 75 dB |
| Glass / exhausted gasp | 85 dB spike |
| Breath held, lamp off | 0 dB |

Acoustic uncertainty follows **R = max(0.5, (100 - dB) x 0.35)**. Quieter sounds suggest a sector, not your precise position. Direct sight or noise at least 85 dB permits exact localization.

Your trail drops once per second and fades after eighteen seconds. Medium nearby noise can trigger tailing. A delayed footstep when you stop may not be yours.

### 03 / Break contact

- **Timers:** four seconds of ticking, then a five-second 95 dB alarm. Retrieve them with E when finished.
- **Flashlight brake:** aim at an investigating or tailing stalker within twelve meters and clear line of sight to freeze it. **Three continuous seconds** burn the bulb, empty the battery, disable it for eight seconds and trigger a hunt.
- **Dead silence:** lamp off, hold Space. A silent player in a dark alcove is hidden from vision except at touch distance. Oxygen lasts seven seconds; exhaustion causes a loud gasp and five-second lockout.

### 04 / Call the lift

Complete both objective families, return to the freight elevator, face the call panel and press **E**. A **75 dB alarm** starts the **20-second** wall countdown. Survive until the doors open, then step into the cabin.

## Architecture & Code Map

No framework, build pipeline or external asset loader. ES modules separate navigation, actors, audio, objectives and presentation around a shared runtime context.

~~~text
maze-runner/
|-- index.html          # Entry page and pinned Three.js import map
|-- style.css           # VHS overlays, menus and HUD
|-- game.js             # Composition, lifecycle and postprocess
|-- world.js            # MazeGrid + procedural Environment
|-- actors.js           # PlayerController + StalkerAI
|-- sound.js            # SoundEngine / Web Audio synthesis
|-- interface.js        # ObjectiveManager + HUD + DebugRadar
|-- server.mjs          # Local static HTTP server
|-- start.ps1           # Windows launch helper
|-- docs/screenshots/   # Actual browser captures
|-- CONTRACT.md         # Module interfaces and shared data
|-- QA_RESULTS.md       # Validation scope and manual checklist
|-- MODEL_NOTES.md      # Delegation, model choices and asset notes
~~~

| Module | Responsibility | Godot port direction |
| --- | --- | --- |
| **MazeGrid** | Fixed grid, BFS, LOS, circle/AABB collision | Resource + navigation service |
| **Environment** | Canvas textures, instanced geometry, lights, lift | Node3D + MultiMeshInstance3D |
| **PlayerController** | Movement, noise, O2, battery, trail, headcam | CharacterBody3D + Camera3D |
| **StalkerAI** | PATROL / INVESTIGATE / TAILING / FROZEN / HUNT | CharacterBody3D + state nodes |
| **SoundEngine** | Voices, listener, spatial emitters | AudioStreamGenerator + AudioStreamPlayer3D |
| **ObjectiveManager** | Devices, timers, extraction | Scene nodes + plain task records |
| **HUD / DebugRadar** | DOM meters and canvas telemetry | CanvasLayer + Control |

Port **gameplay rules and state records**, not the Three.js mesh tree or DOM. Rendering adapters still live beside some simulation classes; this is modular, not a pure ECS. Tile IDs: 0 corridor, 1 wall, 2 elevator, 3 alcove, 4 glass, 5 objective.

## Validation & Known Limits

**Checked:** module syntax, connectivity, collision sweeps, LOS consistency, objective counts/timing, extraction, decoy lifecycle, actor-state invariants and bounded audio graphs. Browser captures exercised WebGL rendering, actual pointer lock, movement and radar toggling without a boot error.

See [QA_RESULTS.md](QA_RESULTS.md) for scope and manual tests. The temporary acceptance harness is not a committed automated test suite; no CI pipeline is claimed.

- **Performance:** instancing, capped pixel ratio and throttled radar updates reduce overhead. 60 FPS is a target, not a measured guarantee.
- **Collision:** structural walls and lift doors block actors; decorative props deliberately do not snag them.
- **Lighting:** corridor lights do not cast individual shadows; the flashlight does.
- **Audio:** audible mix, localization and comfort still need human listening. Spatial sound does not model diffraction through walls.
- **Compatibility:** a full human escape run, real-GPU performance and cross-browser tests remain open. Screenshots used headless Chromium with software WebGL.

## Build Notes & Attribution

Built with **HTML5, CSS3, Three.js and Web Audio**. All shipped textures, meshes and sound effects are procedural. No stock models, external music, Google Flow clips or AI-generated screenshot artwork are included.

Four delegated implementation packages: **25% GPT / 75% Gemini by package count**, plus coordinator integration and corrections. This is not a token, billing or elapsed-time ratio. See [MODEL_NOTES.md](MODEL_NOTES.md) for catalog models, assignments and audio-generation decisions.

---

**REC / TAPE 09 / DO NOT FOLLOW THE FOOTSTEPS**
