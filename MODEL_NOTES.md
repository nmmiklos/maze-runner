# Model assignment and asset notes

Research date: 2026-10-28. The local provider catalog was checked before delegation. Four implementation packages were launched in the same checkout, with disjoint file ownership and CONTRACT.md as their shared interface.

## Allocation

| Provider / exact catalog ID | Packages | Assigned work | Reasoning behind selection |
| --- | --- | --- | --- |
| Codex / gpt-6.1-sol | 1 of 4 | Player simulation and stalker behavior | OpenAI positions Sol for complex coding and professional work. This package has the most coupled state invariants. |
| Antigravity / gemini-4-argon-high | 1 of 4 | Maze geometry, procedural materials, lighting, environment | Google positions Argon as a flagship reasoning, coding and multimodal model. The high-effort variant was assigned the most elaborate scene-building work. |
| Antigravity / gemini-3.8-flash-high | 2 of 4 | Spatial audio; objectives, HUD and diagnostics | Google describes Flash as a fast, efficient software/agentic workhorse. These packages have clearly bounded interfaces and can run independently. |

The requested 25% GPT / 75% Gemini ratio is satisfied by delegated package count. It is not a token, runtime, complexity or billing measurement. The coordinator performed bootstrap, integration, acceptance checks and corrections separately. High is the configured provider-catalog variant, not a claim that this is a public API model ID.

These are task-assignment judgments, not proof that any model is objectively best at game graphics or audio. The official sources do not establish an apples-to-apples benchmark for this exact game. Important integration corrections included tile numbering, noise/battery/O2 constants, breadcrumb timing, the required five-state AI, search-radius math, decoy timing, explicit elevator activation, and removing the generic death overlay.

## Official research sources

OpenAI model documentation:
`https://developers.openai.com/api/docs/models/gpt-6.1-sol`

Google Argon model documentation:
`https://ai.google.dev/gemini-api/docs/models/gemini-4-argon`

Google Flash model documentation:
`https://ai.google.dev/gemini-api/docs/models/gemini-3.8-flash`

Google Flow audio announcement:
`https://blog.google/products-and-platforms/products/gemini/veo-3-flow/`

Local availability came from the actual orchestration provider catalog, not from assumptions about API subscriptions. Prices and local provider billing were not measured.

## Flow versus procedural game audio

Google Flow/Veo can generate video with associated audio. This workspace does not expose a Flow generation integration, and no Flow request was made. Generated clips would also conflict with the requested no-external-audio-asset design. Instead SoundEngine synthesizes all 14 sound kinds using Web Audio oscillators, reusable noise buffers, filters, envelopes and spatial PannerNodes. No account, API key or paid generation is needed to play.

Audio graph checks are not listening tests. Audibility, browser autoplay policy and mix comfort require a real user-gesture browser session on the target headphones/device.

## Actual 3D asset detail

- Architecture: 20x20 fixed map, 197 connected walkable cells, nine objective stations, ten dark alcoves, ten glass hazards and an edge freight lift.
- Procedural materials: poured concrete joints, tie-rod holes, cracks, oil/water stains, ribbed ceilings, riveted rust, hazard stripes, grates and freight-door stencils.
- Environment geometry: 28 base-world mesh batches containing 1,957 instances, plus lights and drip particles. Pipes, trays, fixtures, junction boxes, pillars, baseboards, puddles and glass are instanced rather than individually drawn props.
- Stalker: articulated procedural humanoid with separate torso/head/limbs, distressed skin and cloth materials, facial recesses, ribs, hands/fingers and animated gait/twitches.
- Devices: breaker housings, rotary dials, lever linkage, indicators, CRT chassis, animated waveform, antenna details, physical lift call panel and wall countdown.
- Blackbox: downed operator body with clothing, limbs, gloves/boots, helmet and a blinking recoverable bodycam.
- Timers: compact procedural wind-up meshes with ticking-delay and alarm states, then recoverable idle state.

No image-generation service, stock texture, external 3D model, downloaded music or audio clip is part of the shipped runtime. Temporary ignored .cache files contain the pinned Three.js build used for CPU-side checks and local patch tooling only; the browser uses the pinned CDN import map.
