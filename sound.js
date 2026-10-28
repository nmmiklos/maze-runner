/**
 * sound.js - Procedural Horror WebAudio Sound Engine for Maze Runner.
 *
 * Fully procedural WebAudio synthesizer. Zero external audio assets or APIs.
 *
 * Features:
 * - Lazy gesture-driven AudioContext initialization and resume.
 * - Dynamic PannerNode spatialization (HRTF) following Three.js camera.
 * - Procedural VHS ambient drone with threat-reactive pitch, detune, and dissonance.
 * - Breath-hold acoustic muffling via resonant low-pass filter.
 * - Procedural synthesis for all 14 contract sound kinds:
 *   step, glass, enemyStep, crank, breaker, signal, tick, alarm,
 *   heartbeat, gasp, tape, death, extract, pickup.
 * - Dynamic voice budgeting (bounded active nodes) and automatic leak-free cleanup.
 * - Master DynamicsCompressor limiter ensuring rich, punchy sound without painful clipping.
 */

/**
 * Generate synthetic noise buffers (white, pink, brown).
 * Uses Paul Kellet's refined 6-pole pinking filter algorithm.
 */
function createNoiseBuffer(audioCtx, seconds = 2.0, type = 'pink') {
  const sampleRate = audioCtx.sampleRate || 44100;
  const length = Math.floor(sampleRate * seconds);
  const buffer = audioCtx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);

  if (type === 'white') {
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
  } else if (type === 'pink') {
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
      b6 = white * 0.115926;
    }
  } else if (type === 'brown') {
    let last = 0.0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + (0.02 * white)) / 1.02;
      data[i] = last * 3.5;
    }
  }
  return buffer;
}

export class SoundEngine {
  constructor() {
    // Contract: No AudioContext until explicit gesture or start()
    this.audioCtx = null;
    this.isStarted = false;
    this.unsupported = false;
    this.isMuted = false;

    // Routing nodes
    this.masterGain = null;
    this.compressor = null;
    this.breathFilter = null;
    this.worldBus = null;
    this.ambientBus = null;
    this.internalBus = null;

    // Noise buffer cache
    this.noiseBuffers = {};

    // Voice lifecycle and budget management
    this.activeVoices = new Set();
    this.maxVoices = 32;

    // Threat and atmospheric simulation
    this.threatLevel = 0.0; // 0.0 (calm) to 1.0 (imminent danger)
    this._heartbeatTimer = 0.0;
    this._lastHeartbeatTime = 0.0;

    // Drone audio nodes
    this._droneGain = null;
    this._droneFilter = null;
    this._droneOscA = null;
    this._droneOscB = null;
    this._tensionOsc = null;
    this._tensionGain = null;
    this._flutterLfo = null;
    this._flutterGain = null;
    this._hissSource = null;
    this._humOsc = null;

    // Temporary math containers to avoid GC pressure
    this._tempPos = { x: 0, y: 1.6, z: 0 };
    this._tempFwd = { x: 0, y: 0, z: -1 };
    this._tempUp = { x: 0, y: 1, z: 0 };

    this._boundUnlockGesture = this._unlockGesture.bind(this);
  }

  /**
   * Initializes or resumes the AudioContext upon user gesture.
   */
  async start() {
    if (this.unsupported) return false;
    if (!this.audioCtx) {
      const AudioCtxClass = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
      if (!AudioCtxClass) {
        this.unsupported = true;
        console.warn('WebAudio is not supported in this environment.');
        return false;
      }
      this.audioCtx = new AudioCtxClass();
    }

    if (this.audioCtx.state === 'suspended') {
      try {
        await this.audioCtx.resume();
      } catch (err) {
        // Will resume on gesture unlock listener
      }
    }

    if (!this.isStarted && this.audioCtx) {
      this._buildAudioGraph();
      this._initNoiseBuffers();
      this._initDrone();
      this._setupGestureUnlock();
      this.isStarted = true;
    }

    return this.audioCtx.state === 'running';
  }

  /**
   * Builds the master audio routing graph with limiter and breath-hold filter.
   */
  _buildAudioGraph() {
    const ctx = this.audioCtx;

    // Master Volume Control
    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.isMuted ? 0 : 0.82;
    this.masterGain.connect(ctx.destination);

    // Master Dynamics Compressor / Peak Limiter:
    // Prevents harsh clipping, glues synthetic horror elements, and keeps volume safe.
    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -14;
    this.compressor.knee.value = 8;
    this.compressor.ratio.value = 10;
    this.compressor.attack.value = 0.003;
    this.compressor.release.value = 0.15;
    this.compressor.connect(this.masterGain);

    // Breath-hold Lowpass Filter:
    // Muffles external world audio and ambient drone when player holds breath.
    this.breathFilter = ctx.createBiquadFilter();
    this.breathFilter.type = 'lowpass';
    this.breathFilter.frequency.value = 18000;
    this.breathFilter.Q.value = 0.7;
    this.breathFilter.connect(this.compressor);

    // World Bus: Spatialized and world-diegetic sound effects
    this.worldBus = ctx.createGain();
    this.worldBus.gain.value = 0.95;
    this.worldBus.connect(this.breathFilter);

    // Ambient Bus: VHS drone and environmental room texture
    this.ambientBus = ctx.createGain();
    this.ambientBus.gain.value = 0.75;
    this.ambientBus.connect(this.breathFilter);

    // Internal Bus: Visceral body sounds (heartbeat, gasp, UI)
    // Bypasses the breath filter so heartbeats punch through muffled breath-holding!
    this.internalBus = ctx.createGain();
    this.internalBus.gain.value = 0.95;
    this.internalBus.connect(this.compressor);
  }

  /**
   * Pre-generates reusable noise buffers.
   */
  _initNoiseBuffers() {
    if (!this.audioCtx) return;
    this.noiseBuffers.white = createNoiseBuffer(this.audioCtx, 2.0, 'white');
    this.noiseBuffers.pink = createNoiseBuffer(this.audioCtx, 3.0, 'pink');
    this.noiseBuffers.brown = createNoiseBuffer(this.audioCtx, 3.0, 'brown');
  }

  /**
   * Setup ambient VHS drone with tape wow/flutter, CRT hum, and threat response.
   */
  _initDrone() {
    if (!this.audioCtx || this._droneGain) return;
    const ctx = this.audioCtx;
    const now = ctx.currentTime;

    // Drone output gain
    this._droneGain = ctx.createGain();
    this._droneGain.gain.setValueAtTime(0.12, now);
    this._droneGain.connect(this.ambientBus);

    // Resonant lowpass filter on drone (opens with threat)
    this._droneFilter = ctx.createBiquadFilter();
    this._droneFilter.type = 'lowpass';
    this._droneFilter.frequency.setValueAtTime(140, now);
    this._droneFilter.Q.setValueAtTime(2.0, now);
    this._droneFilter.connect(this._droneGain);

    // Sub-bass drone: two detuned low oscillators generating acoustic beating
    this._droneOscA = ctx.createOscillator();
    this._droneOscA.type = 'sine';
    this._droneOscA.frequency.setValueAtTime(55, now); // A1

    this._droneOscB = ctx.createOscillator();
    this._droneOscB.type = 'triangle';
    this._droneOscB.frequency.setValueAtTime(57.5, now); // 2.5Hz throbbing beat

    // Tape wow/flutter LFO (modulates drone pitch slightly)
    this._flutterLfo = ctx.createOscillator();
    this._flutterLfo.type = 'sine';
    this._flutterLfo.frequency.setValueAtTime(0.55, now);

    this._flutterGain = ctx.createGain();
    this._flutterGain.gain.setValueAtTime(1.4, now);
    this._flutterLfo.connect(this._flutterGain);
    this._flutterGain.connect(this._droneOscA.frequency);
    this._flutterGain.connect(this._droneOscB.frequency);

    this._droneOscA.connect(this._droneFilter);
    this._droneOscB.connect(this._droneFilter);

    // Tension dissonant oscillator (fades in as threat rises)
    this._tensionOsc = ctx.createOscillator();
    this._tensionOsc.type = 'sawtooth';
    this._tensionOsc.frequency.setValueAtTime(116.54, now); // Bb2 (tritone dissonance)

    this._tensionGain = ctx.createGain();
    this._tensionGain.gain.setValueAtTime(0.0, now);
    this._tensionOsc.connect(this._tensionGain);
    this._tensionGain.connect(this._droneFilter);

    // Continuous VHS tape hiss texture
    if (this.noiseBuffers.pink) {
      this._hissSource = ctx.createBufferSource();
      this._hissSource.buffer = this.noiseBuffers.pink;
      this._hissSource.loop = true;

      const hissFilter = ctx.createBiquadFilter();
      hissFilter.type = 'bandpass';
      hissFilter.frequency.setValueAtTime(3200, now);
      hissFilter.Q.setValueAtTime(0.9, now);

      const hissGain = ctx.createGain();
      hissGain.gain.setValueAtTime(0.026, now);

      this._hissSource.connect(hissFilter);
      hissFilter.connect(hissGain);
      hissGain.connect(this._droneGain);

      try {
        this._hissSource.start(now);
      } catch (e) {}
    }

    // Subtle 60Hz CRT monitor/ground hum
    this._humOsc = ctx.createOscillator();
    this._humOsc.type = 'sine';
    this._humOsc.frequency.setValueAtTime(60, now);
    const humGain = ctx.createGain();
    humGain.gain.setValueAtTime(0.015, now);
    this._humOsc.connect(humGain);
    humGain.connect(this._droneGain);

    // Start oscillators
    try {
      this._droneOscA.start(now);
      this._droneOscB.start(now);
      this._flutterLfo.start(now);
      this._tensionOsc.start(now);
      this._humOsc.start(now);
    } catch (e) {}
  }

  /**
   * Stop drone nodes on disposal.
   */
  _stopDrone() {
    const nodes = [
      this._droneOscA, this._droneOscB, this._flutterLfo,
      this._tensionOsc, this._hissSource, this._humOsc
    ];
    nodes.forEach(node => {
      if (node) {
        try { node.stop(); } catch (e) {}
        try { node.disconnect(); } catch (e) {}
      }
    });
    this._droneGain = null;
    this._droneFilter = null;
    this._tensionGain = null;
  }

  /**
   * Robust user gesture listener to wake AudioContext on first interaction.
   */
  _setupGestureUnlock() {
    if (typeof window === 'undefined') return;
    const events = ['click', 'pointerdown', 'keydown', 'touchstart'];
    events.forEach(evt => {
      window.addEventListener(evt, this._boundUnlockGesture, { passive: true });
    });
  }

  _unlockGesture() {
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }
    if (this.audioCtx && this.audioCtx.state === 'running') {
      const events = ['click', 'pointerdown', 'keydown', 'touchstart'];
      events.forEach(evt => {
        window.removeEventListener(evt, this._boundUnlockGesture);
      });
    }
  }

  /**
   * Per-frame update loop.
   * @param {number} dt Delta time in seconds
   * @param {object} ctx Game context (camera, player, enemy, objectives, state, etc.)
   */
  update(dt, ctx) {
    if (!this.audioCtx) return;
    if (this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
      return;
    }

    const t = this.audioCtx.currentTime;

    // 1. Update listener position and orientation from camera
    if (ctx && ctx.camera) {
      this._updateListener(ctx.camera);
    }

    // 2. Breath-hold muffle filter
    const isHoldingBreath = Boolean(ctx?.player?.holdingBreath);
    if (this.breathFilter) {
      const targetCutoff = isHoldingBreath ? 380 : 18000;
      const targetQ = isHoldingBreath ? 2.2 : 0.7;
      this.breathFilter.frequency.setTargetAtTime(targetCutoff, t, isHoldingBreath ? 0.08 : 0.25);
      this.breathFilter.Q.setTargetAtTime(targetQ, t, 0.15);
    }

    // 3. Ambient VHS drone and threat response
    this._updateDroneAndThreat(dt, ctx);

    // 4. Procedural internal heartbeat pace under severe threat or breath hold
    if (ctx && ctx.state === 'playing') {
      const o2 = ctx.player?.o2 !== undefined ? ctx.player.o2 : 100;
      const shouldHeartbeat = isHoldingBreath || this.threatLevel > 0.45 || o2 < 35;
      if (shouldHeartbeat) {
        this._heartbeatTimer -= (dt || 0.016);
        if (this._heartbeatTimer <= 0) {
          const pace = Math.max(0.42, 1.15 - this.threatLevel * 0.55 - (isHoldingBreath ? 0.25 : 0) - (o2 < 30 ? 0.2 : 0));
          this._heartbeatTimer = pace;
          // Avoid duplicate thump if external code played heartbeat recently
          if (t - this._lastHeartbeatTime > 0.3) {
            this.play('heartbeat', null, 0.6 + this.threatLevel * 0.4);
          }
        }
      }
    }
  }

  /**
   * Updates AudioListener position & forward/up orientation to match Three.js camera.
   */
  _updateListener(camera) {
    const listener = this.audioCtx.listener;
    const t = this.audioCtx.currentTime;

    let px = 0, py = 1.6, pz = 0;
    let fx = 0, fy = 0, fz = -1;
    let ux = 0, uy = 1, uz = 0;

    // Directly read from camera.matrixWorld elements (zero Three.js import requirement)
    if (camera.matrixWorld && camera.matrixWorld.elements) {
      const el = camera.matrixWorld.elements;
      // Position is column 3 (indices 12, 13, 14)
      px = el[12];
      py = el[13];
      pz = el[14];

      // Camera looks down local -Z: world forward vector is -column 2
      const fLen = Math.hypot(-el[8], -el[9], -el[10]) || 1;
      fx = -el[8] / fLen;
      fy = -el[9] / fLen;
      fz = -el[10] / fLen;

      // Camera local +Y: world up vector is column 1
      const uLen = Math.hypot(el[4], el[5], el[6]) || 1;
      ux = el[4] / uLen;
      uy = el[5] / uLen;
      uz = el[6] / uLen;
    } else {
      if (camera.position) {
        px = camera.position.x || 0;
        py = camera.position.y || 1.6;
        pz = camera.position.z || 0;
      }
      if (camera.getWorldDirection) {
        camera.getWorldDirection(this._tempFwd);
        fx = this._tempFwd.x;
        fy = this._tempFwd.y;
        fz = this._tempFwd.z;
      }
    }

    if (listener.positionX) {
      listener.positionX.setTargetAtTime(px, t, 0.03);
      listener.positionY.setTargetAtTime(py, t, 0.03);
      listener.positionZ.setTargetAtTime(pz, t, 0.03);
      listener.forwardX.setTargetAtTime(fx, t, 0.03);
      listener.forwardY.setTargetAtTime(fy, t, 0.03);
      listener.forwardZ.setTargetAtTime(fz, t, 0.03);
      listener.upX.setTargetAtTime(ux, t, 0.03);
      listener.upY.setTargetAtTime(uy, t, 0.03);
      listener.upZ.setTargetAtTime(uz, t, 0.03);
    } else if (listener.setPosition) {
      listener.setPosition(px, py, pz);
      if (listener.setOrientation) {
        listener.setOrientation(fx, fy, fz, ux, uy, uz);
      }
    }
  }

  /**
   * Computes threat level and modulates the ambient VHS drone.
   */
  _updateDroneAndThreat(dt, ctx) {
    if (!this._droneFilter || !this._tensionGain) return;

    let targetThreat = 0;
    if (ctx && ctx.state === 'playing') {
      // 1. Proximity to stalker enemy
      if (ctx.player?.position && ctx.enemy?.position) {
        const dx = ctx.player.position.x - ctx.enemy.position.x;
        const dz = ctx.player.position.z - ctx.enemy.position.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 18) {
          targetThreat = Math.max(targetThreat, (18 - dist) / 14);
        }
      }

      // 2. Enemy aggression state
      if (ctx.enemy?.state) {
        const st = String(ctx.enemy.state).toLowerCase();
        if (st.includes('chase') || st.includes('hunt')) {
          targetThreat = Math.max(targetThreat, 0.85);
        } else if (st.includes('investigate') || st.includes('alert')) {
          targetThreat = Math.max(targetThreat, 0.45);
        }
      }

      // 3. Low flashlight battery
      if (ctx.player?.battery !== undefined && ctx.player.battery <= 10) {
        targetThreat = Math.max(targetThreat, 0.35);
      }

      // 4. Low oxygen
      if (ctx.player?.o2 !== undefined && ctx.player.o2 <= 25) {
        targetThreat = Math.max(targetThreat, 0.5);
      }
    } else if (ctx && ctx.state === 'dead') {
      targetThreat = 1.0;
    }

    targetThreat = Math.max(0, Math.min(1, targetThreat));
    const smoothRate = Math.min(1, (dt || 0.016) * 2.8);
    this.threatLevel += (targetThreat - this.threatLevel) * smoothRate;

    const t = this.audioCtx.currentTime;

    // Modulate drone filter cutoff and resonance with threat
    const cutoff = 135 + this.threatLevel * 350;
    this._droneFilter.frequency.setTargetAtTime(cutoff, t, 0.12);
    this._droneFilter.Q.setTargetAtTime(1.8 + this.threatLevel * 3.5, t, 0.12);

    // Modulate tension dissonance gain
    this._tensionGain.gain.setTargetAtTime(this.threatLevel * 0.18, t, 0.12);

    // Drone volume swells slightly when active in-game
    const baseDroneGain = (ctx && ctx.state === 'playing') ? (0.12 + this.threatLevel * 0.08) : 0.05;
    if (this._droneGain) {
      this._droneGain.gain.setTargetAtTime(baseDroneGain, t, 0.2);
    }

    // Flutter speed increases under panic
    if (this._flutterLfo) {
      this._flutterLfo.frequency.setTargetAtTime(0.55 + this.threatLevel * 1.4, t, 0.25);
    }
  }

  /**
   * Creates a configured HRTF PannerNode if position is provided.
   */
  _createPanner(position) {
    if (!position || !this.audioCtx) return null;
    const panner = this.audioCtx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 1.8;
    panner.maxDistance = 55.0;
    panner.rolloffFactor = 1.1;
    panner.coneInnerAngle = 360;

    let px = 0, py = 1.0, pz = 0;
    if (Array.isArray(position)) {
      px = Number(position[0]) || 0;
      py = position[1] !== undefined ? Number(position[1]) : 1.0;
      pz = Number(position[2]) || 0;
    } else if (typeof position === 'object') {
      px = Number(position.x) || 0;
      py = position.y !== undefined ? Number(position.y) : 1.0;
      pz = Number(position.z) || 0;
    }

    const t = this.audioCtx.currentTime;
    if (panner.positionX) {
      panner.positionX.setValueAtTime(px, t);
      panner.positionY.setValueAtTime(py, t);
      panner.positionZ.setValueAtTime(pz, t);
    } else if (panner.setPosition) {
      panner.setPosition(px, py, pz);
    }

    return panner;
  }

  /**
   * Registers an active voice for bounded budgeting and automatic resource cleanup.
   */
  _registerVoice(voice) {
    if (this.activeVoices.size >= this.maxVoices) {
      const oldest = this.activeVoices.values().next().value;
      if (oldest && typeof oldest.stop === 'function') {
        try { oldest.stop(); } catch (e) {}
      }
      this.activeVoices.delete(oldest);
    }

    this.activeVoices.add(voice);
    voice.onCleanup = () => {
      this.activeVoices.delete(voice);
    };
  }

  /**
   * Main sound playback contract method.
   * @param {string} kind Sound kind identifier
   * @param {object|null} position Spatial {x, y, z} or {x, z} coordinates
   * @param {number} intensity Volume/timbre scale multiplier
   */
  play(kind, position = null, intensity = 1.0) {
    if (!this.audioCtx) {
      // Auto-initialize if gesture occurred
      this.start().catch(() => {});
      if (!this.audioCtx) return null;
    }
    if (this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }

    const cleanKind = String(kind || '').trim().toLowerCase();

    switch (cleanKind) {
      case 'step':
      case 'footstep':
      case 'footsteps':
        return this._playStep(position, intensity);

      case 'glass':
        return this._playGlass(position, intensity);

      case 'enemystep':
      case 'enemy_step':
      case 'enemyfootstep':
        return this._playEnemyStep(position, intensity);

      case 'crank':
      case 'ratchet':
        return this._playCrank(position, intensity);

      case 'breaker':
        return this._playBreaker(position, intensity);

      case 'signal':
        return this._playSignal(position, intensity);

      case 'tick':
      case 'timer':
        return this._playTick(position, intensity);

      case 'alarm':
      case 'klaxon':
        return this._playAlarm(position, intensity);

      case 'heartbeat':
        return this._playHeartbeat(position, intensity);

      case 'gasp':
      case 'breath':
        return this._playGasp(position, intensity);

      case 'tape':
        return this._playTape(position, intensity);

      case 'death':
        return this._playDeath(position, intensity);

      case 'extract':
        return this._playExtract(position, intensity);

      case 'pickup':
        return this._playPickup(position, intensity);

      default:
        return null;
    }
  }

  // =========================================================================
  // PROCEDURAL SOUND SYNTHESIZERS
  // =========================================================================

  /**
   * 1. Player footstep: grounded concrete thud + scuff.
   */
  _playStep(position, intensity = 1.0) {
    const ctx = this.audioCtx;
    const t = ctx.currentTime;
    const duration = 0.16;

    const gainNode = ctx.createGain();
    const targetBus = this._connectVoice(gainNode, position);
    gainNode.gain.setValueAtTime(0.20 * Math.max(0.1, intensity), t);
    gainNode.gain.exponentialRampToValueAtTime(0.001, t + duration);

    // Subtle pitch randomization to avoid machine-gun effect
    const pitchOffset = (Math.random() - 0.5) * 12;

    // Subterranean low thud
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(95 + pitchOffset, t);
    osc.frequency.exponentialRampToValueAtTime(32, t + 0.09);

    // Concrete grit scuff noise
    let noiseSource = null;
    if (this.noiseBuffers.pink) {
      noiseSource = ctx.createBufferSource();
      noiseSource.buffer = this.noiseBuffers.pink;
      const noiseFilter = ctx.createBiquadFilter();
      noiseFilter.type = 'bandpass';
      noiseFilter.frequency.setValueAtTime(1100 + pitchOffset * 10, t);
      noiseFilter.Q.setValueAtTime(1.8, t);

      const noiseGain = ctx.createGain();
      noiseGain.gain.setValueAtTime(0.16, t);
      noiseGain.gain.exponentialRampToValueAtTime(0.001, t + 0.08);

      noiseSource.connect(noiseFilter);
      noiseFilter.connect(noiseGain);
      noiseGain.connect(gainNode);
      noiseSource.start(t);
      noiseSource.stop(t + duration);
    }

    osc.connect(gainNode);
    osc.start(t);
    osc.stop(t + duration);

    return this._manageVoice([osc, noiseSource], gainNode, targetBus, duration);
  }

  /**
   * 2. Glass: crunchy shard noise and resonant crystal pings.
   */
  _playGlass(position, intensity = 1.0) {
    const ctx = this.audioCtx;
    const t = ctx.currentTime;
    const duration = 0.28;

    const gainNode = ctx.createGain();
    const targetBus = this._connectVoice(gainNode, position);
    gainNode.gain.setValueAtTime(0.26 * Math.max(0.1, intensity), t);
    gainNode.gain.exponentialRampToValueAtTime(0.001, t + duration);

    const nodes = [];

    // Crunchy high-passed noise burst
    if (this.noiseBuffers.pink) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffers.pink;
      const filter = ctx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.setValueAtTime(2600, t);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.4, t);
      nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.18);

      noise.connect(filter);
      filter.connect(nGain);
      nGain.connect(gainNode);
      noise.start(t);
      noise.stop(t + duration);
      nodes.push(noise);
    }

    // High crystalline resonant shard pings
    const freqs = [3200, 4850, 6400];
    freqs.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq + (Math.random() - 0.5) * 150, t);

      const oGain = ctx.createGain();
      const startDelay = idx * 0.018;
      oGain.gain.setValueAtTime(0.001, t);
      oGain.gain.setValueAtTime(0.15, t + startDelay);
      oGain.gain.exponentialRampToValueAtTime(0.001, t + startDelay + 0.08);

      osc.connect(oGain);
      oGain.connect(gainNode);
      osc.start(t + startDelay);
      osc.stop(t + duration);
      nodes.push(osc);
    });

    return this._manageVoice(nodes, gainNode, targetBus, duration);
  }

  /**
   * 3. Stalker enemy footstep: heavy biological/metallic lumbering thud and claw drag.
   */
  _playEnemyStep(position, intensity = 1.0) {
    const ctx = this.audioCtx;
    const t = ctx.currentTime;
    const duration = 0.55;

    const gainNode = ctx.createGain();
    const targetBus = this._connectVoice(gainNode, position);
    gainNode.gain.setValueAtTime(0.42 * Math.max(0.1, intensity), t);
    gainNode.gain.exponentialRampToValueAtTime(0.001, t + duration);

    const nodes = [];

    // Deep sub-bass punch
    const subOsc = ctx.createOscillator();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(68, t);
    subOsc.frequency.exponentialRampToValueAtTime(22, t + 0.35);

    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.8, t);
    subGain.gain.exponentialRampToValueAtTime(0.001, t + 0.35);

    subOsc.connect(subGain);
    subGain.connect(gainNode);
    subOsc.start(t);
    subOsc.stop(t + duration);
    nodes.push(subOsc);

    // Mid-range metallic scrape/drag
    const midOsc = ctx.createOscillator();
    midOsc.type = 'triangle';
    midOsc.frequency.setValueAtTime(140, t);
    midOsc.frequency.exponentialRampToValueAtTime(45, t + 0.25);

    const midFilter = ctx.createBiquadFilter();
    midFilter.type = 'bandpass';
    midFilter.frequency.setValueAtTime(420, t);
    midFilter.Q.setValueAtTime(2.5, t);

    midOsc.connect(midFilter);
    midFilter.connect(gainNode);
    midOsc.start(t);
    midOsc.stop(t + duration);
    nodes.push(midOsc);

    // Low rumble tail
    if (this.noiseBuffers.brown) {
      const rumble = ctx.createBufferSource();
      rumble.buffer = this.noiseBuffers.brown;
      const rFilter = ctx.createBiquadFilter();
      rFilter.type = 'lowpass';
      rFilter.frequency.setValueAtTime(120, t);

      const rGain = ctx.createGain();
      rGain.gain.setValueAtTime(0.35, t);
      rGain.gain.exponentialRampToValueAtTime(0.001, t + 0.48);

      rumble.connect(rFilter);
      rFilter.connect(rGain);
      rGain.connect(gainNode);
      rumble.start(t);
      rumble.stop(t + duration);
      nodes.push(rumble);
    }

    return this._manageVoice(nodes, gainNode, targetBus, duration);
  }

  /**
   * 4. Crank / Ratchet: spring-loaded mechanical tooth clicks.
   */
  _playCrank(position, intensity = 1.0) {
    const ctx = this.audioCtx;
    const t = ctx.currentTime;
    const duration = 0.24;

    const gainNode = ctx.createGain();
    const targetBus = this._connectVoice(gainNode, position);
    gainNode.gain.setValueAtTime(0.24 * Math.max(0.1, intensity), t);

    const nodes = [];
    const toothCount = 5;
    const toothInterval = 0.024;
    const baseFreqs = [720, 810, 910, 1020, 1150]; // Ascending spring tension

    for (let i = 0; i < toothCount; i++) {
      const clickTime = t + i * toothInterval;

      // Resonant tooth ping
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(baseFreqs[i], clickTime);
      osc.frequency.exponentialRampToValueAtTime(300, clickTime + 0.015);

      const oscGain = ctx.createGain();
      oscGain.gain.setValueAtTime(0.001, t);
      oscGain.gain.setValueAtTime(0.3, clickTime);
      oscGain.gain.exponentialRampToValueAtTime(0.001, clickTime + 0.018);

      osc.connect(oscGain);
      oscGain.connect(gainNode);
      osc.start(clickTime);
      osc.stop(clickTime + 0.025);
      nodes.push(osc);

      // Metallic high transient
      if (this.noiseBuffers.white) {
        const noise = ctx.createBufferSource();
        noise.buffer = this.noiseBuffers.white;
        const filter = ctx.createBiquadFilter();
        filter.type = 'highpass';
        filter.frequency.setValueAtTime(2800, clickTime);

        const nGain = ctx.createGain();
        nGain.gain.setValueAtTime(0.001, t);
        nGain.gain.setValueAtTime(0.2, clickTime);
        nGain.gain.exponentialRampToValueAtTime(0.001, clickTime + 0.012);

        noise.connect(filter);
        filter.connect(nGain);
        nGain.connect(gainNode);
        noise.start(clickTime);
        noise.stop(clickTime + 0.02);
        nodes.push(noise);
      }
    }

    gainNode.gain.setValueAtTime(0.24 * intensity, t + toothCount * toothInterval);
    gainNode.gain.exponentialRampToValueAtTime(0.001, t + duration);

    return this._manageVoice(nodes, gainNode, targetBus, duration);
  }

  /**
   * 5. Breaker: heavy industrial electrical throw switch & high-voltage arc.
   */
  _playBreaker(position, intensity = 1.0) {
    const ctx = this.audioCtx;
    const t = ctx.currentTime;
    const duration = 0.32;

    const gainNode = ctx.createGain();
    const targetBus = this._connectVoice(gainNode, position);
    gainNode.gain.setValueAtTime(0.36 * Math.max(0.1, intensity), t);
    gainNode.gain.exponentialRampToValueAtTime(0.001, t + duration);

    const nodes = [];

    // Heavy mechanical metal clunk
    const clunkOsc = ctx.createOscillator();
    clunkOsc.type = 'triangle';
    clunkOsc.frequency.setValueAtTime(160, t);
    clunkOsc.frequency.exponentialRampToValueAtTime(35, t + 0.06);

    const clunkGain = ctx.createGain();
    clunkGain.gain.setValueAtTime(0.7, t);
    clunkGain.gain.exponentialRampToValueAtTime(0.001, t + 0.07);

    clunkOsc.connect(clunkGain);
    clunkGain.connect(gainNode);
    clunkOsc.start(t);
    clunkOsc.stop(t + duration);
    nodes.push(clunkOsc);

    // Electrical arc 60Hz harmonic buzz
    const buzzOsc = ctx.createOscillator();
    buzzOsc.type = 'sawtooth';
    buzzOsc.frequency.setValueAtTime(60, t);

    const buzzFilter = ctx.createBiquadFilter();
    buzzFilter.type = 'bandpass';
    buzzFilter.frequency.setValueAtTime(1700, t);
    buzzFilter.Q.setValueAtTime(2.0, t);

    const buzzGain = ctx.createGain();
    buzzGain.gain.setValueAtTime(0.001, t);
    buzzGain.gain.setValueAtTime(0.5, t + 0.02);
    buzzGain.gain.exponentialRampToValueAtTime(0.001, t + 0.18);

    buzzOsc.connect(buzzFilter);
    buzzFilter.connect(buzzGain);
    buzzGain.connect(gainNode);
    buzzOsc.start(t + 0.015);
    buzzOsc.stop(t + duration);
    nodes.push(buzzOsc);

    return this._manageVoice(nodes, gainNode, targetBus, duration);
  }

  /**
   * 6. Signal: RF telemetry beep / sonar ping.
   */
  _playSignal(position, intensity = 1.0) {
    const ctx = this.audioCtx;
    const t = ctx.currentTime;
    const duration = 0.42;

    const gainNode = ctx.createGain();
    const targetBus = this._connectVoice(gainNode, position);
    gainNode.gain.setValueAtTime(0.22 * Math.max(0.1, intensity), t);

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1100, t);
    osc.frequency.exponentialRampToValueAtTime(1175, t + 0.05);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.001, t);
    env.gain.linearRampToValueAtTime(0.4, t + 0.02);
    env.gain.exponentialRampToValueAtTime(0.001, t + duration);

    osc.connect(env);
    env.connect(gainNode);
    osc.start(t);
    osc.stop(t + duration);

    return this._manageVoice([osc], gainNode, targetBus, duration);
  }

  /**
   * 7. Tick: crisp mechanical or decoy escapement click.
   */
  _playTick(position, intensity = 1.0) {
    const ctx = this.audioCtx;
    const t = ctx.currentTime;
    const duration = 0.08;

    const gainNode = ctx.createGain();
    const targetBus = this._connectVoice(gainNode, position);
    gainNode.gain.setValueAtTime(0.25 * Math.max(0.1, intensity), t);

    const nodes = [];

    // High escapement tooth impulse
    if (this.noiseBuffers.white) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffers.white;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(3800, t);
      filter.Q.setValueAtTime(4.5, t);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.5, t);
      nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.015);

      noise.connect(filter);
      filter.connect(nGain);
      nGain.connect(gainNode);
      noise.start(t);
      noise.stop(t + duration);
      nodes.push(noise);
    }

    // Body resonance knock
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(440, t);
    osc.frequency.exponentialRampToValueAtTime(180, t + 0.025);

    const oGain = ctx.createGain();
    oGain.gain.setValueAtTime(0.3, t);
    oGain.gain.exponentialRampToValueAtTime(0.001, t + 0.025);

    osc.connect(oGain);
    oGain.connect(gainNode);
    osc.start(t);
    osc.stop(t + duration);
    nodes.push(osc);

    return this._manageVoice(nodes, gainNode, targetBus, duration);
  }

  /**
   * 8. Alarm: rhythmic emergency Klaxon / VHS alert buzzer.
   */
  _playAlarm(position, intensity = 1.0) {
    const ctx = this.audioCtx;
    const t = ctx.currentTime;
    const duration = 0.48;

    const gainNode = ctx.createGain();
    const targetBus = this._connectVoice(gainNode, position);
    gainNode.gain.setValueAtTime(0.30 * Math.max(0.1, intensity), t);

    const nodes = [];

    // Dissonant dual-tone horn (D5 + Eb5 half-step dissonance)
    const tones = [587.3, 622.2];
    tones.forEach(freq => {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, t);

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1300, t);
      filter.Q.setValueAtTime(2.2, t);

      const env = ctx.createGain();
      // Pulsed envelope: burst 1 (0.16s), gap (0.08s), burst 2 (0.16s)
      env.gain.setValueAtTime(0.001, t);
      env.gain.setValueAtTime(0.28, t + 0.01);
      env.gain.setValueAtTime(0.28, t + 0.16);
      env.gain.setValueAtTime(0.001, t + 0.18);
      env.gain.setValueAtTime(0.28, t + 0.24);
      env.gain.setValueAtTime(0.28, t + 0.40);
      env.gain.exponentialRampToValueAtTime(0.001, t + duration);

      osc.connect(filter);
      filter.connect(env);
      env.connect(gainNode);
      osc.start(t);
      osc.stop(t + duration);
      nodes.push(osc);
    });

    return this._manageVoice(nodes, gainNode, targetBus, duration);
  }

  /**
   * 9. Heartbeat: visceral internal "lub-dub" double thump.
   */
  _playHeartbeat(position = null, intensity = 1.0) {
    const ctx = this.audioCtx;
    const t = ctx.currentTime;
    const duration = 0.35;
    this._lastHeartbeatTime = t;

    // Heartbeats are non-diegetic/internal, routing directly to internalBus
    const gainNode = ctx.createGain();
    const targetBus = position ? this._connectVoice(gainNode, position) : this.internalBus;

    // Filter out high frequencies to preserve warm internal chest resonance
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(125, t);
    lp.Q.setValueAtTime(1.2, t);

    gainNode.connect(lp);
    if (!position) lp.connect(targetBus);

    gainNode.gain.setValueAtTime(0.44 * Math.max(0.1, intensity), t);

    const nodes = [];

    // Pulse 1: "Lub" at t=0
    const osc1 = ctx.createOscillator();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(74, t);
    osc1.frequency.exponentialRampToValueAtTime(34, t + 0.11);

    const g1 = ctx.createGain();
    g1.gain.setValueAtTime(0.6, t);
    g1.gain.exponentialRampToValueAtTime(0.001, t + 0.12);

    osc1.connect(g1);
    g1.connect(gainNode);
    osc1.start(t);
    osc1.stop(t + 0.13);
    nodes.push(osc1);

    // Pulse 2: "Dub" at t=0.14
    const osc2 = ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(86, t + 0.14);
    osc2.frequency.exponentialRampToValueAtTime(38, t + 0.24);

    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.001, t);
    g2.gain.setValueAtTime(0.48, t + 0.14);
    g2.gain.exponentialRampToValueAtTime(0.001, t + 0.26);

    osc2.connect(g2);
    g2.connect(gainNode);
    osc2.start(t + 0.14);
    osc2.stop(t + duration);
    nodes.push(osc2);

    return this._manageVoice(nodes, gainNode, targetBus, duration);
  }

  /**
   * 10. Gasp: human throat air intake & desperate inhalation catch.
   */
  _playGasp(position = null, intensity = 1.0) {
    const ctx = this.audioCtx;
    const t = ctx.currentTime;
    const duration = 0.32;

    const gainNode = ctx.createGain();
    const targetBus = position ? this._connectVoice(gainNode, position) : this.internalBus;
    if (!position) gainNode.connect(targetBus);

    gainNode.gain.setValueAtTime(0.32 * Math.max(0.1, intensity), t);

    const nodes = [];

    if (this.noiseBuffers.pink) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffers.pink;

      // Dual formant bandpasses simulating human vocal tract
      const f1 = ctx.createBiquadFilter();
      f1.type = 'bandpass';
      f1.frequency.setValueAtTime(820, t);
      f1.frequency.linearRampToValueAtTime(1050, t + 0.22);
      f1.Q.setValueAtTime(2.8, t);

      const f2 = ctx.createBiquadFilter();
      f2.type = 'bandpass';
      f2.frequency.setValueAtTime(1800, t);
      f2.frequency.linearRampToValueAtTime(2200, t + 0.22);
      f2.Q.setValueAtTime(3.2, t);

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.01, t);
      env.gain.exponentialRampToValueAtTime(0.5, t + 0.20);
      env.gain.linearRampToValueAtTime(0.001, t + 0.24); // Sharp glottal closure

      noise.connect(f1);
      noise.connect(f2);
      f1.connect(env);
      f2.connect(env);
      env.connect(gainNode);

      noise.start(t);
      noise.stop(t + duration);
      nodes.push(noise);
    }

    return this._manageVoice(nodes, gainNode, targetBus, duration);
  }

  /**
   * 11. Tape: VHS cassette deck insert, head engage solenoid clack & motor hum.
   */
  _playTape(position, intensity = 1.0) {
    const ctx = this.audioCtx;
    const t = ctx.currentTime;
    const duration = 0.40;

    const gainNode = ctx.createGain();
    const targetBus = this._connectVoice(gainNode, position);
    gainNode.gain.setValueAtTime(0.28 * Math.max(0.1, intensity), t);

    const nodes = [];

    // Stage 1: Mechanical bay slide click (t=0)
    if (this.noiseBuffers.pink) {
      const click = ctx.createBufferSource();
      click.buffer = this.noiseBuffers.pink;
      const cFilter = ctx.createBiquadFilter();
      cFilter.type = 'bandpass';
      cFilter.frequency.setValueAtTime(2100, t);
      cFilter.Q.setValueAtTime(3.0, t);

      const cGain = ctx.createGain();
      cGain.gain.setValueAtTime(0.4, t);
      cGain.gain.exponentialRampToValueAtTime(0.001, t + 0.04);

      click.connect(cFilter);
      cFilter.connect(cGain);
      cGain.connect(gainNode);
      click.start(t);
      click.stop(t + 0.05);
      nodes.push(click);
    }

    // Stage 2: Heavy head solenoid latch clack (t=0.04s)
    const latchOsc = ctx.createOscillator();
    latchOsc.type = 'triangle';
    latchOsc.frequency.setValueAtTime(180, t + 0.04);
    latchOsc.frequency.exponentialRampToValueAtTime(45, t + 0.09);

    const latchGain = ctx.createGain();
    latchGain.gain.setValueAtTime(0.001, t);
    latchGain.gain.setValueAtTime(0.6, t + 0.04);
    latchGain.gain.exponentialRampToValueAtTime(0.001, t + 0.10);

    latchOsc.connect(latchGain);
    latchGain.connect(gainNode);
    latchOsc.start(t + 0.04);
    latchOsc.stop(t + 0.12);
    nodes.push(latchOsc);

    // Stage 3: Capstan motor spin-up whir (t=0.10s)
    const motorOsc = ctx.createOscillator();
    motorOsc.type = 'triangle';
    motorOsc.frequency.setValueAtTime(95, t + 0.10);
    motorOsc.frequency.exponentialRampToValueAtTime(240, t + 0.32);

    const motorGain = ctx.createGain();
    motorGain.gain.setValueAtTime(0.001, t);
    motorGain.gain.setValueAtTime(0.2, t + 0.10);
    motorGain.gain.exponentialRampToValueAtTime(0.001, t + duration);

    motorOsc.connect(motorGain);
    motorGain.connect(gainNode);
    motorOsc.start(t + 0.10);
    motorOsc.stop(t + duration);
    nodes.push(motorOsc);

    return this._manageVoice(nodes, gainNode, targetBus, duration);
  }

  /**
   * 12. Death: terrifying horror shock sting with suffocating frequency drop.
   */
  _playDeath(position = null, intensity = 1.0) {
    const ctx = this.audioCtx;
    const t = ctx.currentTime;
    const duration = 2.1;

    const gainNode = ctx.createGain();

    // Suffocating lowpass sweep (loss of consciousness into darkness)
    const blackoutFilter = ctx.createBiquadFilter();
    blackoutFilter.type = 'lowpass';
    blackoutFilter.frequency.setValueAtTime(12000, t);
    blackoutFilter.frequency.exponentialRampToValueAtTime(50, t + 1.8);

    gainNode.connect(blackoutFilter);
    const targetBus = position ? this._connectVoice(blackoutFilter, position) : this.internalBus;
    if (!position) blackoutFilter.connect(targetBus);

    gainNode.gain.setValueAtTime(0.48 * Math.max(0.1, intensity), t);

    const nodes = [];

    // Screeching dissonant harmonic cluster
    const clusterFreqs = [880, 932, 1244, 1318];
    clusterFreqs.forEach(freq => {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, t);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.45, t + 1.2);

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.18, t);
      env.gain.exponentialRampToValueAtTime(0.001, t + 1.2);

      osc.connect(env);
      env.connect(gainNode);
      osc.start(t);
      osc.stop(t + 1.3);
      nodes.push(osc);
    });

    // Subterranean impact boom
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(150, t);
    sub.frequency.exponentialRampToValueAtTime(22, t + 0.8);

    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.8, t);
    subGain.gain.exponentialRampToValueAtTime(0.001, t + 1.5);

    sub.connect(subGain);
    subGain.connect(gainNode);
    sub.start(t);
    sub.stop(t + duration);
    nodes.push(sub);

    return this._manageVoice(nodes, gainNode, targetBus, duration);
  }

  /**
   * 13. Extract: elevator door hydraulic hiss & ascending chime of salvation.
   */
  _playExtract(position, intensity = 1.0) {
    const ctx = this.audioCtx;
    const t = ctx.currentTime;
    const duration = 1.8;

    const gainNode = ctx.createGain();
    const targetBus = this._connectVoice(gainNode, position);
    gainNode.gain.setValueAtTime(0.35 * Math.max(0.1, intensity), t);

    const nodes = [];

    // Hydraulic air release hiss
    if (this.noiseBuffers.white) {
      const air = ctx.createBufferSource();
      air.buffer = this.noiseBuffers.white;
      const airFilter = ctx.createBiquadFilter();
      airFilter.type = 'bandpass';
      airFilter.frequency.setValueAtTime(3200, t);
      airFilter.frequency.exponentialRampToValueAtTime(450, t + 1.2);
      airFilter.Q.setValueAtTime(1.5, t);

      const airGain = ctx.createGain();
      airGain.gain.setValueAtTime(0.4, t);
      airGain.gain.exponentialRampToValueAtTime(0.001, t + 1.2);

      air.connect(airFilter);
      airFilter.connect(airGain);
      airGain.connect(gainNode);
      air.start(t);
      air.stop(t + 1.3);
      nodes.push(air);
    }

    // Heavy elevator slide rumble
    const rumble = ctx.createOscillator();
    rumble.type = 'triangle';
    rumble.frequency.setValueAtTime(55, t);
    const rGain = ctx.createGain();
    rGain.gain.setValueAtTime(0.35, t);
    rGain.gain.exponentialRampToValueAtTime(0.001, t + 1.4);
    rumble.connect(rGain);
    rGain.connect(gainNode);
    rumble.start(t);
    rumble.stop(t + 1.5);
    nodes.push(rumble);

    // Warm ascending chord of salvation (F Major: F3, A3, C4, F4)
    const chord = [174.6, 220.0, 261.6, 349.2];
    chord.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t + 0.1 * idx);

      const env = ctx.createGain();
      const delay = 0.1 * idx;
      env.gain.setValueAtTime(0.001, t);
      env.gain.linearRampToValueAtTime(0.15, t + delay + 0.15);
      env.gain.exponentialRampToValueAtTime(0.001, t + duration);

      osc.connect(env);
      env.connect(gainNode);
      osc.start(t + delay);
      osc.stop(t + duration);
      nodes.push(osc);
    });

    return this._manageVoice(nodes, gainNode, targetBus, duration);
  }

  /**
   * 14. Pickup: tactile grab snap & positive confirmation two-tone chime.
   */
  _playPickup(position, intensity = 1.0) {
    const ctx = this.audioCtx;
    const t = ctx.currentTime;
    const duration = 0.25;

    const gainNode = ctx.createGain();
    const targetBus = this._connectVoice(gainNode, position);
    gainNode.gain.setValueAtTime(0.25 * Math.max(0.1, intensity), t);

    const nodes = [];

    // Tactile grab click
    if (this.noiseBuffers.white) {
      const click = ctx.createBufferSource();
      click.buffer = this.noiseBuffers.white;
      const cFilter = ctx.createBiquadFilter();
      cFilter.type = 'highpass';
      cFilter.frequency.setValueAtTime(2400, t);

      const cGain = ctx.createGain();
      cGain.gain.setValueAtTime(0.35, t);
      cGain.gain.exponentialRampToValueAtTime(0.001, t + 0.02);

      click.connect(cFilter);
      cFilter.connect(cGain);
      cGain.connect(gainNode);
      click.start(t);
      click.stop(t + 0.03);
      nodes.push(click);
    }

    // Two-tone chime (E5 -> A5)
    const notes = [
      { freq: 659.3, start: 0, dur: 0.12 },
      { freq: 880.0, start: 0.05, dur: 0.18 }
    ];
    notes.forEach(note => {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(note.freq, t + note.start);

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.001, t);
      env.gain.setValueAtTime(0.2, t + note.start);
      env.gain.exponentialRampToValueAtTime(0.001, t + note.start + note.dur);

      osc.connect(env);
      env.connect(gainNode);
      osc.start(t + note.start);
      osc.stop(t + note.start + note.dur);
      nodes.push(osc);
    });

    return this._manageVoice(nodes, gainNode, targetBus, duration);
  }

  /**
   * Connects a sound's master gain to either a 3D PannerNode or directly to worldBus.
   */
  _connectVoice(gainNode, position) {
    if (position) {
      const panner = this._createPanner(position);
      if (panner) {
        gainNode.connect(panner);
        panner.connect(this.worldBus);
        return panner;
      }
    }
    gainNode.connect(this.worldBus);
    return this.worldBus;
  }

  /**
   * Binds nodes into a voice entry, setting up timers for guaranteed resource cleanup.
   */
  _manageVoice(sourceNodes, gainNode, targetBus, duration) {
    const ctx = this.audioCtx;
    const cleanNodes = (sourceNodes || []).filter(Boolean);

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      cleanNodes.forEach(node => {
        try { node.stop(); } catch (e) {}
        try { node.disconnect(); } catch (e) {}
      });
      if (gainNode) {
        try { gainNode.disconnect(); } catch (e) {}
      }
      if (targetBus && targetBus !== this.worldBus && targetBus !== this.internalBus) {
        try { targetBus.disconnect(); } catch (e) {}
      }
    };

    const voice = {
      panner: (targetBus && targetBus !== this.worldBus && targetBus !== this.internalBus) ? targetBus : null,
      stop: () => {
        if (!cleaned && ctx) {
          try {
            gainNode.gain.cancelScheduledValues(ctx.currentTime);
            gainNode.gain.setTargetAtTime(0, ctx.currentTime, 0.015);
          } catch (e) {}
        }
        setTimeout(cleanup, 25);
      }
    };

    this._registerVoice(voice);

    // Primary cleanup on duration completion
    setTimeout(() => {
      cleanup();
      if (voice.onCleanup) voice.onCleanup();
    }, Math.ceil((duration + 0.08) * 1000));

    return voice;
  }

  /**
   * Mute or unmute the audio engine.
   * @param {boolean} bool Muted state
   */
  setMuted(bool) {
    this.isMuted = Boolean(bool);
    if (this.masterGain && this.audioCtx) {
      const now = this.audioCtx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(this.isMuted ? 0 : 0.82, now, 0.03);
    }
  }

  /**
   * Disposes of all audio nodes and closes the AudioContext.
   */
  dispose() {
    this._stopDrone();

    // Clean up active one-shot voices
    this.activeVoices.forEach(voice => {
      if (voice && typeof voice.stop === 'function') {
        try { voice.stop(); } catch (e) {}
      }
    });
    this.activeVoices.clear();

    if (typeof window !== 'undefined') {
      const events = ['click', 'pointerdown', 'keydown', 'touchstart'];
      events.forEach(evt => {
        window.removeEventListener(evt, this._boundUnlockGesture);
      });
    }

    if (this.audioCtx && this.audioCtx.state !== 'closed') {
      try {
        this.audioCtx.close();
      } catch (e) {}
    }

    this.audioCtx = null;
    this.isStarted = false;
  }
}

export default SoundEngine;
