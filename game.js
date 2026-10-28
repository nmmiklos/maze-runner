// Composition root: browser lifecycle is kept outside the simulation classes.
async function boot() {
  const [THREE, {MazeGrid, Environment}, {PlayerController, StalkerAI}, {SoundEngine}, {ObjectiveManager, DebugRadar, HUD}] = await Promise.all([
    import('three'), import('./world.js'), import('./actors.js'), import('./sound.js'), import('./interface.js'),
  ]);
  const element = (id) => document.getElementById(id);
  const canvas = element('viewport');
  const renderer = new THREE.WebGLRenderer({canvas, antialias: false, powerPreference: 'high-performance'});
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.35;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(78, innerWidth / innerHeight, .06, 95);
  camera.rotation.order = 'YXZ';
  scene.add(camera);
  const maze = new MazeGrid();
  const environment = new Environment(scene, maze);
  const player = new PlayerController(maze, camera);
  const sound = new SoundEngine();
  const enemy = new StalkerAI(scene, maze);
  const objectives = new ObjectiveManager(scene, maze);
  const radar = new DebugRadar(element('radar'), maze);
  const hud = new HUD();
  const ctx = {scene, camera, renderer, maze, environment, player, sound, enemy, objectives, radar,
    time: 0, dt: 0, state: 'menu', keys: new Set(), events: [], decoys: [], breadcrumbs: [], interact: null};
  const flashlight = new THREE.SpotLight(0xe7eadc, 45, 24, .39, .65, 1.35);
  flashlight.position.set(.19, -.16, -.2);
  flashlight.target.position.set(0, -.035, -8);
  flashlight.castShadow = true;
  flashlight.shadow.mapSize.set(1024, 1024);
  flashlight.shadow.bias = -.0006;
  flashlight.shadow.normalBias = .025;
  flashlight.shadow.camera.near = .12;
  flashlight.shadow.camera.far = 24;
  camera.add(flashlight, flashlight.target);
  environment.root.traverse((object) => {
    if (object.isMesh && !object.material?.transparent) {
      object.castShadow = true;
      object.receiveShadow = true;
    }
  });

  // One fullscreen pass provides subtle fisheye framing and chromatic misregistration.
  const target = new THREE.WebGLRenderTarget(1, 1, {depthBuffer: true, type: THREE.HalfFloatType});
  const effects = new THREE.ShaderMaterial({
    uniforms: {image: {value: target.texture}, clock: {value: 0}, trauma: {value: 0}, oxygen: {value: 1}, resolution: {value: new THREE.Vector2(1, 1)}},
    vertexShader: `varying vec2 screenUv;void main(){screenUv=uv;gl_Position=vec4(position.xy,0.,1.);}`,
    fragmentShader: `uniform sampler2D image;uniform float clock,trauma,oxygen;uniform vec2 resolution;varying vec2 screenUv;
      float hash(vec2 point){return fract(sin(dot(point,vec2(12.9898,78.233)))*43758.5453);}
      void main(){vec2 point=screenUv-.5;vec2 lens=.5+point*(1.+.075*dot(point,point));
      float tear=step(.994,hash(vec2(floor(clock*15.),floor(lens.y*34.))));
      lens.x+=tear*(.005+trauma*.06)*sin(clock*51.);vec2 split=point*(.0018+trauma*.009);
      vec3 color=vec3(texture2D(image,lens+split).r,texture2D(image,lens).g,texture2D(image,lens-split).b);
      float grain=(hash(screenUv*resolution+fract(clock)*173.)-.5)*(.035+trauma*.22);
      float lines=.985+.015*sin(screenUv.y*resolution.y*3.14159);
      float vignette=1.-smoothstep(.20,.72,length(point))*(.35+(1.-oxygen)*.5);
      color=color*lines*vignette+grain;
      float bounds=step(0.,lens.x)*step(lens.x,1.)*step(0.,lens.y)*step(lens.y,1.);
      gl_FragColor=vec4(max(color,0.)*bounds,1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      }`, depthTest: false, depthWrite: false,
  });
  const screen = new THREE.Scene();
  const screenCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  screen.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), effects));
  const bufferSize = new THREE.Vector2();
  function resize() {
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.getDrawingBufferSize(bufferSize);
    target.setSize(bufferSize.x, bufferSize.y);
    effects.uniforms.resolution.value.copy(bufferSize);
  }
  resize();
  addEventListener('resize', resize);
  function panels() {
    for (const [id, show] of Object.entries({menu: ctx.state === 'menu', pause: ctx.state === 'paused',
      'death-prompt': ctx.state === 'dead', victory: ctx.state === 'won', 'lens-crack': ctx.state === 'dead'})) {
      if (element(id)) element(id).hidden = !show;
    }
    document.body.classList.toggle('dead', ctx.state === 'dead');
    document.body.classList.toggle('playing', ctx.state === 'playing');
    document.body.dataset.state = ctx.state;
  }
  function pause() {
    if (ctx.state === 'playing') ctx.state = 'paused';
    ctx.keys.clear();
    sound.setMuted(true);
    panels();
  }
  async function enter() {
    if (!['menu', 'paused'].includes(ctx.state)) return;
    try {
      const lock = canvas.requestPointerLock();
      if (lock?.catch) lock.catch(() => pause());
    } catch (error) { showError('Mouse capture unavailable. Use a desktop browser over localhost.', error); return; }
    ctx.state = 'playing';
    sound.setMuted(false);
    panels();
    try { await sound.start(); } catch (error) { console.warn('Audio unavailable; silent mode remains playable.', error); }
  }
  element('start-button')?.addEventListener('click', enter);
  element('resume-button')?.addEventListener('click', enter);
  canvas.addEventListener('click', () => { if (ctx.state === 'paused') enter(); });
  document.addEventListener('pointerlockchange', () => {
    if (document.pointerLockElement !== canvas && ctx.state === 'playing') pause();
  });
  document.addEventListener('pointerlockerror', pause);
  document.addEventListener('mousemove', (event) => {
    if (ctx.state === 'playing' && document.pointerLockElement === canvas) player.look(event.movementX, event.movementY);
  });
  const blockedKeys = new Set(['Space', 'Tab', 'ControlLeft', 'ControlRight', 'KeyR']);
  const gameplayKeys = new Set(['KeyW','KeyA','KeyS','KeyD','KeyC','KeyF','KeyG','KeyE','ArrowUp','ArrowDown','ArrowLeft','ArrowRight']);
  document.addEventListener('keydown', (event) => {
    if (blockedKeys.has(event.code) || (ctx.state === 'playing' && gameplayKeys.has(event.code))) event.preventDefault();
    if (event.code === 'Tab' && !event.repeat && element('debug')) element('debug').hidden = !element('debug').hidden;
    if (['dead', 'won'].includes(ctx.state) && event.code === 'KeyR' && !event.repeat) { location.reload(); return; }
    if (ctx.state !== 'playing') return;
    ctx.keys.add(event.code);
    if (!event.repeat && event.code === 'KeyF') player.toggleFlashlight(ctx);
    if (!event.repeat && event.code === 'KeyG') objectives.dropDecoy(ctx);
    if (event.code === 'Escape') { pause(); document.exitPointerLock?.(); }
  });
  document.addEventListener('keyup', (event) => ctx.keys.delete(event.code));
  addEventListener('blur', () => { pause(); document.exitPointerLock?.(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault(); pause(); showError('Video signal lost. Reload this page to reboot the tape.');
  });
  canvas.addEventListener('webglcontextrestored', () => location.reload());
  addEventListener('pagehide', () => sound.dispose(), {once: true});
  let lastFrame = performance.now(), renderClock = 0, lastRadar = -1, terminalState = '', faulted = false;
  function frame(now) {
    if (faulted) return;
    requestAnimationFrame(frame);
    const dt = Math.min((now - lastFrame) / 1000, .05);
    lastFrame = now; renderClock += dt; ctx.dt = dt;
    try {
      if (ctx.state === 'playing') {
        ctx.time += dt;
        ctx.events = ctx.events.filter((event) => ctx.time - event.time <= 2);
        maze.elevatorBlocked = environment.playerExitedSpawnOnce && !objectives.elevatorOpen && environment.elevatorDoorProgress < .85;
        objectives.update(dt, ctx); player.update(dt, ctx);
        if (ctx.state === 'playing') enemy.update(dt, ctx);
      } else if (ctx.state === 'dead') {
        ctx.time += dt; player.update(dt, ctx); enemy.update(dt, ctx);
      }
      if (['playing', 'dead', 'menu'].includes(ctx.state)) environment.update(dt, ctx);
      flashlight.visible = player.flashlightOn && player.battery > 0 && ctx.time >= player.bulbDisabledUntil;
      flashlight.intensity = 39 + Math.min(player.battery, 40) * .2;
      ctx.flashlightOn = flashlight.visible; ctx.flashlightPower = player.battery / 100;
      environment.setElevator(objectives.elevatorOpen);
      camera.updateMatrixWorld(true);
      if (ctx.state === 'playing' || ctx.state === 'dead') sound.update(dt, ctx);
      hud.update(dt, ctx);
      if (!element('debug')?.hidden && renderClock - lastRadar > .08) { radar.update(dt, ctx); lastRadar = renderClock; }
      effects.uniforms.clock.value = renderClock;
      effects.uniforms.trauma.value = ctx.state === 'dead' ? .85 : (enemy.state === 'HUNT' ? .12 : 0);
      effects.uniforms.oxygen.value = player.o2 / 100;
      renderer.setRenderTarget(target); renderer.render(scene, camera);
      renderer.setRenderTarget(null); renderer.render(screen, screenCamera);
      if (terminalState !== ctx.state) {
        terminalState = ctx.state; panels();
        if (ctx.state === 'dead' || ctx.state === 'won') { document.exitPointerLock?.(); ctx.keys.clear(); }
      }
    } catch (error) { faulted = true; pause(); showError('Tape interrupted. Reload to retry; diagnostics are in the console.', error); }
  }
  panels(); requestAnimationFrame(frame);
}
function showError(message, error) {
  console.error(message, error || '');
  let panel = document.getElementById('boot-error');
  if (!panel) {
    panel = document.createElement('div'); panel.id = 'boot-error';
    panel.style.cssText = 'position:fixed;inset:20%;z-index:999;color:#eee;background:#151a18;padding:24px;font:14px monospace';
    document.body.append(panel);
  }
  panel.textContent = message; panel.hidden = false;
}
boot().catch((error) => showError('Initialization failed. Use localhost, a WebGL2 desktop browser, and internet for the Three.js CDN.', error));
