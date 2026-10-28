import * as THREE from 'three';

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const distance = (first, second) => Math.hypot(first.x - second.x, first.z - second.z);
const point = (position) => ({ x: position.x, z: position.z });
const sound = (ctx, kind, position = null, intensity = 1) => ctx.sound?.play(kind, position, intensity);

function emit(ctx, position, db, kind, time) {
  if (!Array.isArray(ctx.events)) ctx.events = [];
  ctx.events.push({ x: position.x, z: position.z, db, kind, time });
}

function deltaTime(dt) {
  return Number.isFinite(dt) ? clamp(dt, 0, 0.25) : 0;
}

function angleDelta(from, to) {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

// Positions are floor-level; only the camera receives eye height and head motion.
export class PlayerController {
  constructor(maze, camera) {
    this.maze = maze;
    this.camera = camera;
    this.position = new THREE.Vector3(maze.spawn.x, 0, maze.spawn.z);
    this.yaw = 0;
    this.pitch = 0;
    this.speed = 0;
    this.noise = 5;
    this.battery = 100;
    this.o2 = 100;
    this.decoyCount = 2;
    this.crouching = false;
    this.holdingBreath = false;
    this.flashlightOn = true;
    this.bulbDisabledUntil = 0;
    this.dead = false;
    this.carryingTape = false;
    this.breadcrumbs = [];
    this.cranking = false;
    this.sprinting = false;
    this._time = 0;
    this._eyeHeight = 1.64;
    this._stride = 0;
    this._bob = 0;
    this._crankTimer = 0;
    this._noiseTimer = 0;
    this._exhausted = false;
    this._breathLockedUntil = 0;
    this._gaspUntil = 0;
    this._deathTime = 0;
    this._deathPosition = null;
    this._deathRotation = null;
    this._nextBreadcrumb = 1;
    camera.rotation.order = 'YXZ';
    camera.position.set(this.position.x, this._eyeHeight, this.position.z);
    camera.rotation.set(0, 0, 0, 'YXZ');
  }

  look(dx, dy) {
    if (this.dead) return;
    this.yaw -= (Number.isFinite(dx) ? dx : 0) * 0.002;
    this.yaw = Math.atan2(Math.sin(this.yaw), Math.cos(this.yaw));
    this.pitch = clamp(this.pitch - (Number.isFinite(dy) ? dy : 0) * 0.002, -1.42, 1.42);
  }

  toggleFlashlight(ctx) {
    const now = Number.isFinite(ctx.time) ? ctx.time : this._time;
    if (this.dead || (ctx.state && ctx.state !== 'playing')) return;
    if (this.flashlightOn) this.flashlightOn = false;
    else if (this.battery > 0 && now >= this.bulbDisabledUntil) this.flashlightOn = true;
  }

  update(dt, ctx) {
    const elapsed = deltaTime(dt);
    if (ctx.state === 'paused' || ctx.state === 'menu' || ctx.state === 'won') return;
    this._time += elapsed;
    const now = Number.isFinite(ctx.time) ? ctx.time : this._time;
    if (this.dead) {
      this._updateDeath(elapsed);
      return;
    }
    if (ctx.state && ctx.state !== 'playing') return;
    const keys = ctx.keys || new Set();
    this.crouching = keys.has('ControlLeft') || keys.has('ControlRight') || keys.has('KeyC');
    this.cranking = keys.has('KeyR');
    if (this._exhausted && now >= this._breathLockedUntil && this.o2 > 0) this._exhausted = false;
    this.holdingBreath = keys.has('Space') && !this.flashlightOn && !this._exhausted && !this.cranking && this.o2 > 0;
    let forward = Number(keys.has('KeyW') || keys.has('ArrowUp')) - Number(keys.has('KeyS') || keys.has('ArrowDown'));
    let sideways = Number(keys.has('KeyD') || keys.has('ArrowRight')) - Number(keys.has('KeyA') || keys.has('ArrowLeft'));
    const inputLength = Math.hypot(forward, sideways);
    this.sprinting = inputLength > 0 && (keys.has('ShiftLeft') || keys.has('ShiftRight'))
      && !this.crouching && !this.holdingBreath && !this.cranking && !this._exhausted;
    const moveSpeed = this.cranking ? 0.65 : this.crouching ? 1.05 : this.holdingBreath ? 1.45 : this.sprinting ? 4.35 : 2.45;
    const oldPosition = point(this.position);
    if (inputLength > 0 && elapsed > 0) {
      forward /= inputLength;
      sideways /= inputLength;
      const moveX = (sideways * Math.cos(this.yaw) - forward * Math.sin(this.yaw)) * moveSpeed * elapsed;
      const moveZ = (-forward * Math.cos(this.yaw) - sideways * Math.sin(this.yaw)) * moveSpeed * elapsed;
      // Substeps keep the maze's circle solver from tunneling during a slow frame.
      const segments = Math.max(1, Math.ceil(Math.hypot(moveX, moveZ) / 0.12));
      for (let segment = 0; segment < segments; segment++) {
        const next = this.maze.moveCircle(this.position, moveX / segments, moveZ / segments, 0.23);
        this.position.x = next.x;
        this.position.z = next.z;
      }
    }
    const travelled = distance(oldPosition, this.position);
    this.speed = elapsed > 0 ? travelled / elapsed : 0;
    this.sprinting = this.sprinting && this.speed > 0.15;
    this.o2 = clamp(this.o2 + (this.holdingBreath ? -100 / 7 : 11) * elapsed, 0, 100);
    if (this.o2 < 1e-8 && !this._exhausted) {
      this.o2 = 0;
      this._exhausted = true;
      this._breathLockedUntil = now + 5;
      this._gaspUntil = now + 0.8;
      this.holdingBreath = false;
      emit(ctx, this.position, 85 + (this.carryingTape ? 8 : 0), 'gasp', now);
      sound(ctx, 'gasp', this.position);
    }
    const movementNoise = this.holdingBreath || this.speed < 0.15 ? 0 : this.crouching ? 10 : this.sprinting ? 75 : 30;
    const breathingNoise = this.holdingBreath ? 0 : 5;
    this.noise = clamp(Math.max(movementNoise, breathingNoise, now < this._gaspUntil ? 85 : 0, this.cranking ? 55 : 0,
      Number(ctx.objectives?.interactionNoise) || 0) + (this.carryingTape ? 8 : 0), 0, 100);
    if (this.cranking) {
      this.battery = clamp(this.battery + elapsed * 25, 0, 100);
      this._crankTimer -= elapsed;
      if (this._crankTimer <= 0) {
        this._crankTimer = 0.4;
        emit(ctx, this.position, this.noise, 'crank', now);
        sound(ctx, 'crank', this.position, 0.7);
      }
    } else this._crankTimer = 0;
    if (now < this.bulbDisabledUntil || this.battery <= 0) this.flashlightOn = false;
    if (this.flashlightOn) {
      if (!this.cranking) this.battery = Math.max(0, this.battery - elapsed * 0.72);
      if (this.battery === 0) this.flashlightOn = false;
    }
    this._stride += travelled;
    const strideLength = this.crouching ? 0.95 : this.sprinting ? 1.4 : 1.25;
    if (this._stride >= strideLength) {
      this._stride %= strideLength;
      const glass = this.maze.isGlass ? this.maze.isGlass(this.position.x, this.position.z) : this.maze.cellAt(this.position.x, this.position.z) === 4;
      const stepNoise = glass ? Math.max(85 + (this.carryingTape ? 8 : 0), this.noise) : this.noise;
      this.noise = stepNoise;
      emit(ctx, this.position, stepNoise, glass ? 'glass' : 'step', now);
      sound(ctx, glass ? 'glass' : 'step', this.position, glass ? 1 : this.crouching ? 0.25 : this.sprinting ? 1 : 0.6);
    }
    this._noiseTimer -= elapsed;
    if (this._noiseTimer <= 0 && this.noise > 0 && !this.cranking) {
      this._noiseTimer = 0.8;
      emit(ctx, this.position, this.noise, 'presence', now);
    }
    this._nextBreadcrumb -= elapsed;
    if (this._nextBreadcrumb <= 1e-8) {
      this.breadcrumbs.push({ ...point(this.position), time: now, noise: this.noise, crouching: this.crouching });
      this._nextBreadcrumb += 1;
    }
    while (this.breadcrumbs.length && now - this.breadcrumbs[0].time >= 18) this.breadcrumbs.shift();
    ctx.breadcrumbs = this.breadcrumbs;
    const targetHeight = this.crouching ? 0.95 : 1.64;
    this._eyeHeight += (targetHeight - this._eyeHeight) * (1 - Math.exp(-elapsed * 12));
    this._bob += travelled * (this.sprinting ? 6 : 7.5);
    const bobAmount = Math.min(this.speed / 2.45, 1) * (this.crouching ? 0.012 : 0.026);
    const breath = this.holdingBreath ? 0 : Math.sin(this._time * (this._exhausted ? 5.5 : 1.8)) * 0.004;
    this.camera.position.set(this.position.x, this._eyeHeight + Math.sin(this._bob) * bobAmount + breath, this.position.z);
    this.camera.rotation.set(this.pitch, this.yaw, Math.sin(this._bob * 0.5) * bobAmount * 0.22, 'YXZ');
  }

  die(ctx) {
    if (this.dead) return;
    this.dead = true;
    this.speed = 0;
    this.noise = 0;
    this.holdingBreath = false;
    this.cranking = false;
    this.sprinting = false;
    this._deathTime = 0;
    this._deathPosition = this.camera.position.clone();
    this._deathRotation = this.camera.rotation.clone();
    ctx.state = 'dead';
    ctx.interact = null;
    sound(ctx, 'death', ctx.enemy?.position || this.position);
  }

  _updateDeath(dt) {
    this._deathTime += dt;
    const progress = clamp(this._deathTime / 1.45, 0, 1);
    const impact = Math.exp(-this._deathTime * 5) * 0.075;
    const fall = 1 - Math.pow(1 - progress, 3);
    const shakeX = Math.sin(this._deathTime * 83) * impact;
    const shakeZ = Math.sin(this._deathTime * 107) * impact;
    this.camera.position.set(this._deathPosition.x + shakeX,
      this._deathPosition.y + (0.24 - this._deathPosition.y) * fall, this._deathPosition.z + shakeZ);
    this.camera.rotation.set(this._deathRotation.x + (0.34 - this._deathRotation.x) * fall + shakeZ,
      this._deathRotation.y + shakeX, THREE.MathUtils.degToRad(75) * fall, 'YXZ');
  }
}

// The five public states separate suspicion from confirmed pursuit.
export class StalkerAI {
  constructor(scene, maze) {
    this.maze = maze;
    this.position = new THREE.Vector3(maze.enemySpawn.x, 0, maze.enemySpawn.z);
    this.facing = { x: 0, z: -1 };
    this.state = 'PATROL';
    this.searchRadius = 0;
    this.lastHeard = null;
    this.target = null;
    this.path = [];
    this._time = 0;
    this._stateTime = 0;
    this._repathAt = 0;
    this._pathGoal = null;
    this._lastSeen = null;
    this._lostSight = 0;
    this._searchOrigin = null;
    this._nextSearch = 0;
    this._frozenFor = 0;
    this._frozen = false;
    this._ignoreLightUntil = 0;
    this._seenEvents = new WeakSet();
    this._stepDistance = 0;
    this._gait = 0;
    this._retreatUntil = 0;
    this._stuckTime = 0;
    this._alcoves = this._findAlcoves();
    this.mesh = this._buildHumanoid();
    this.mesh.position.copy(this.position);
    scene.add(this.mesh);
  }

  _findAlcoves() {
    const alcoves = [];
    for (let row = 0; row < this.maze.size; row++) {
      for (let col = 0; col < this.maze.size; col++) {
        if (!this.maze.isWalkable(col, row)) continue;
        const north = this.maze.isWalkable(col, row - 1);
        const south = this.maze.isWalkable(col, row + 1);
        const west = this.maze.isWalkable(col - 1, row);
        const east = this.maze.isWalkable(col + 1, row);
        const exits = Number(north) + Number(south) + Number(west) + Number(east);
        const x = (col + 0.5) * this.maze.cellSize;
        const z = (row + 0.5) * this.maze.cellSize;
        const hidden = this.maze.isAlcove ? this.maze.isAlcove(x, z) : this.maze.cellAt(x, z) === 3;
        if (hidden || exits === 1 || (exits === 2 && !(north && south) && !(west && east))) {
          alcoves.push({ x, z, hidden, deadend: exits === 1 });
        }
      }
    }
    return alcoves;
  }

  _buildHumanoid() {
    const root = new THREE.Group();
    root.name = 'the-listener';
    const skin = new THREE.MeshStandardMaterial({ color: 0x79746a, roughness: 0.96 });
    const bone = new THREE.MeshStandardMaterial({ color: 0xa49c83, roughness: 0.88 });
    const bruised = new THREE.MeshStandardMaterial({ color: 0x332b2e, roughness: 1 });
    const cloth = new THREE.MeshStandardMaterial({ color: 0x252b27, roughness: 1 });
    const black = new THREE.MeshStandardMaterial({ color: 0x090908, roughness: 0.83 });
    const wet = new THREE.MeshStandardMaterial({ color: 0x201414, roughness: 0.35 });
    const eyeMaterial = new THREE.MeshStandardMaterial({ color: 0xb9b18b, roughness: 0.24,
      emissive: 0x77704b, emissiveIntensity: 0.23 });
    const sphere = new THREE.SphereGeometry(1, 12, 9);
    const box = new THREE.BoxGeometry(1, 1, 1);
    const add = (parent, geometry, material, location, scale, rotation = null) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(...location);
      mesh.scale.set(...scale);
      if (rotation) mesh.rotation.set(...rotation);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      parent.add(mesh);
      return mesh;
    };
    const link = (parent, material, start, end, radiusTop, radiusBottom = radiusTop) => {
      const first = new THREE.Vector3(...start);
      const second = new THREE.Vector3(...end);
      const direction = second.clone().sub(first);
      const geometry = new THREE.CylinderGeometry(radiusTop, radiusBottom, direction.length(), 8);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.copy(first.add(second).multiplyScalar(0.5));
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
      mesh.castShadow = true;
      parent.add(mesh);
      return mesh;
    };
    this._torso = new THREE.Group();
    this._torso.position.y = 1.42;
    root.add(this._torso);
    add(this._torso, sphere, cloth, [0, 0.27, 0.05], [0.32, 0.48, 0.19], [0.13, 0, -0.05]);
    add(this._torso, sphere, skin, [0, 0.35, -0.11], [0.25, 0.38, 0.12]);
    add(this._torso, sphere, cloth, [0.015, -0.1, 0.03], [0.23, 0.24, 0.16]);
    link(this._torso, bone, [-0.26, 0.6, -0.1], [0.25, 0.57, -0.1], 0.025);
    for (let rib = 0; rib < 6; rib++) {
      const ribHeight = 0.45 - rib * 0.085;
      const ribWidth = 0.23 - Math.abs(rib - 2) * 0.018;
      link(this._torso, bone, [-ribWidth, ribHeight, -0.135], [-0.025, ribHeight - 0.045, -0.22], 0.013);
      link(this._torso, bone, [ribWidth, ribHeight, -0.135], [0.025, ribHeight - 0.045, -0.22], 0.013);
      add(this._torso, sphere, bruised, [0, ribHeight, 0.223], [0.033, 0.028, 0.018]);
    }
    for (let strip = 0; strip < 9; strip++) {
      const side = (strip - 4) * 0.052;
      add(this._torso, box, cloth, [side, -0.26 - (strip % 3) * 0.045, 0.03],
        [0.048, 0.24 + (strip % 3) * 0.07, 0.14], [0, side, side * 0.3]);
    }
    link(this._torso, skin, [0, 0.61, 0], [0.025, 0.84, -0.1], 0.065, 0.08);
    this._head = new THREE.Group();
    this._head.position.set(0.025, 0.87, -0.11);
    this._head.rotation.z = -0.14;
    this._torso.add(this._head);
    add(this._head, sphere, skin, [0, 0.08, 0], [0.158, 0.235, 0.145]);
    add(this._head, sphere, bruised, [-0.077, 0.105, -0.12], [0.065, 0.052, 0.031], [0, 0, 0.12]);
    add(this._head, sphere, bruised, [0.077, 0.105, -0.12], [0.065, 0.052, 0.031], [0, 0, -0.12]);
    for (const side of [-1, 1]) {
      add(this._head, sphere, eyeMaterial, [side * 0.073, 0.102, -0.147], [0.019, 0.018, 0.011]);
      add(this._head, sphere, black, [side * 0.073, 0.102, -0.157], [0.008, 0.013, 0.004]);
      add(this._head, sphere, skin, [side * 0.145, 0.078, 0.005], [0.028, 0.063, 0.025]);
      link(this._head, bone, [side * 0.12, 0.025, -0.13], [side * 0.035, -0.025, -0.16], 0.02);
    }
    add(this._head, sphere, skin, [0, 0.047, -0.147], [0.024, 0.063, 0.037]);
    add(this._head, sphere, wet, [0.005, -0.058, -0.13], [0.068, 0.071, 0.032]);
    add(this._head, sphere, skin, [0.008, -0.12, -0.105], [0.071, 0.04, 0.054]);
    for (let tooth = 0; tooth < 7; tooth++) {
      add(this._head, box, bone, [(tooth - 3) * 0.014, -0.012 - (tooth % 2) * 0.006, -0.159], [0.009, 0.021, 0.01]);
    }
    for (let scar = 0; scar < 5; scar++) {
      add(this._head, box, bruised, [-0.09 + scar * 0.013, 0.19 - scar * 0.027, -0.119],
        [0.005, 0.03, 0.005], [0, 0, -0.45]);
    }
    this._arms = [];
    this._legs = [];
    for (const side of [-1, 1]) {
      const arm = new THREE.Group();
      arm.position.set(side * 0.31, 0.56, 0.025);
      this._torso.add(arm);
      add(arm, sphere, skin, [0, -0.01, 0], [0.105, 0.12, 0.1]);
      link(arm, skin, [0, 0, 0], [side * 0.08, -0.46, 0.025], 0.065, 0.048);
      add(arm, sphere, bruised, [side * 0.08, -0.46, 0.025], [0.055, 0.061, 0.055]);
      link(arm, skin, [side * 0.08, -0.46, 0.025], [side * 0.02, -0.98, -0.04], 0.041, 0.025);
      link(arm, bone, [side * 0.052, -0.55, -0.016], [side * 0.005, -0.9, -0.073], 0.014);
      add(arm, sphere, skin, [side * 0.02, -1.03, -0.055], [0.052, 0.09, 0.027]);
      for (let finger = 0; finger < 4; finger++) {
        const fingerX = side * 0.02 + (finger - 1.5) * 0.027;
        const length = 0.17 + (finger === 1 || finger === 2 ? 0.055 : 0);
        link(arm, skin, [fingerX, -1.08, -0.055], [fingerX + side * 0.012, -1.08 - length, -0.085], 0.011, 0.007);
        link(arm, black, [fingerX + side * 0.012, -1.08 - length, -0.085],
          [fingerX + side * 0.012, -1.1 - length, -0.12], 0.007, 0.002);
      }
      link(arm, skin, [-side * 0.02, -1.025, -0.05], [-side * 0.09, -1.13, -0.085], 0.018, 0.008);
      this._arms.push(arm);
      const leg = new THREE.Group();
      leg.position.set(side * 0.13, 1.34, 0.04);
      root.add(leg);
      link(leg, cloth, [0, 0, 0], [side * 0.025, -0.58, 0.055], 0.09, 0.065);
      add(leg, sphere, skin, [side * 0.025, -0.6, -0.005], [0.072, 0.09, 0.075]);
      link(leg, skin, [side * 0.025, -0.64, 0.04], [side * 0.045, -1.19, 0.01], 0.048, 0.025);
      link(leg, bone, [side * 0.025, -0.68, -0.005], [side * 0.045, -1.16, -0.02], 0.014);
      add(leg, sphere, bruised, [side * 0.045, -1.25, -0.07], [0.07, 0.06, 0.16]);
      for (let toe = 0; toe < 3; toe++) {
        add(leg, sphere, skin, [side * 0.045 + (toe - 1) * 0.033, -1.26, -0.2], [0.018, 0.025, 0.053]);
      }
      this._legs.push(leg);
    }
    return root;
  }

  _changeState(state, target = null) {
    if (this.state !== state) {
      this.state = state;
      this._stateTime = 0;
    }
    if (target) this.target = point(target);
  }

  _canSeePlayer(player) {
    const range=distance(this.position,player.position);
    const hidden=this.maze.cellAt(player.position.x,player.position.z)===3 && player.noise===0;
    if(hidden && range>.72)return false;
    const sightRange=player.flashlightOn?19:player.crouching?7:12;
    if(range>sightRange)return false;
    const facingDot=((player.position.x-this.position.x)*this.facing.x+(player.position.z-this.position.z)*this.facing.z)/Math.max(.001,range);
    return (range<.8||facingDot>.2)&&this.maze.lineOfSight(this.position,player.position);
  }

  _inFlashlight(ctx, now) {
    const player = ctx.player;
    const range = distance(this.position, player.position);
    if (!player.flashlightOn || player.battery <= 0 || now < player.bulbDisabledUntil || range >= 12) return false;
    const camera = ctx.camera || player.camera;
    const lightPosition = camera?.position || { ...player.position, y: 1.64 };
    const beam = new THREE.Vector3(-Math.sin(player.yaw) * Math.cos(player.pitch),
      Math.sin(player.pitch), -Math.cos(player.yaw) * Math.cos(player.pitch));
    if (camera?.getWorldDirection) camera.getWorldDirection(beam);
    const toChest = new THREE.Vector3(this.position.x - lightPosition.x,
      1.65 - lightPosition.y, this.position.z - lightPosition.z).normalize();
    return beam.dot(toChest) > Math.cos(0.38) && this.maze.lineOfSight(player.position, this.position);
  }

  _hear(ctx, now) {
    let heard=null;
    for(const event of ctx.events||[]){
      if(!event||this._seenEvents.has(event))continue;
      this._seenEvents.add(event);
      if(!Number.isFinite(event.db)||!Number.isFinite(event.time)||now-event.time>2)continue;
      const range=distance(this.position,event);
      const perceived=event.db-20*Math.log10(Math.max(1,range))-(this.maze.lineOfSight(this.position,event)?0:17);
      if(perceived>=9&&(!heard||perceived>heard.perceived))heard={event,perceived};
    }
    if(!heard)return;
    const event=heard.event;
    if(this.state==='HUNT'&&event.db<85)return;
    this.lastHeard={...point(event),db:event.db,kind:event.kind,time:event.time};
    this.searchRadius=Math.max(.5,(100-event.db)*.35);
    this._searchOrigin=point(event);
    const target=event.db>=85?point(event):this._uncertainPoint(event,this.searchRadius);
    if(event.kind==='decoy'){
      this._decoyUntil=now+.7;this._changeState('INVESTIGATE',event);
    }else if(event.db>=85){
      this._lastSeen=point(event);this._lostSight=0;this._changeState('HUNT',target);
    }else if(event.db>=25&&event.db<=45&&distance(this.position,event)<14&&!this._canSeePlayer(ctx.player)){
      this._changeState('TAILING',target);
    }else this._changeState('INVESTIGATE',target);
  }

  _uncertainPoint(origin, radius) {
    const center = this.maze.worldToCell(origin.x, origin.z);
    const cellRadius = Math.ceil(radius / this.maze.cellSize);
    const candidates = [];
    for (let offsetRow = -cellRadius; offsetRow <= cellRadius; offsetRow++) {
      for (let offsetCol = -cellRadius; offsetCol <= cellRadius; offsetCol++) {
        const col = center.col + offsetCol;
        const row = center.row + offsetRow;
        if (!this.maze.isWalkable(col, row)) continue;
        const candidate = { x: (col + 0.5) * this.maze.cellSize, z: (row + 0.5) * this.maze.cellSize };
        if (distance(origin, candidate) <= radius && distance(origin, candidate) >= Math.min(1, radius * 0.5)) candidates.push(candidate);
      }
    }
    if (!candidates.length) {
      const angle=Math.random()*Math.PI*2;
      const offset=Math.min(radius*.5,.25);
      return this.maze.moveCircle(origin,Math.cos(angle)*offset,Math.sin(angle)*offset,.28);
    }
    return candidates[Math.floor(Math.random() * candidates.length)];
  }

  _move(dt, now, speed, ctx) {
    if (!this.target || dt <= 0 || speed <= 0) return 0;
    const goalCell = this.maze.worldToCell(this.target.x, this.target.z);
    const goalKey = `${goalCell.col},${goalCell.row}`;
    const goalChanged = goalKey !== this._pathGoal;
    // At most two BFS calls per second, including moving pursuit targets.
    if (now >= this._repathAt && (goalChanged || !this.path.length || this._stuckTime > 0.5)) {
      this.path = this.maze.pathfind(this.position, this.target).map(point);
      this._pathGoal = goalKey;
      this._repathAt = now + 0.55;
      if (goalChanged) this._stuckTime = 0;
      while (this.path.length && distance(this.position, this.path[0]) < 0.22) this.path.shift();
    }
    if (goalChanged && !this.path.length) return 0;
    const before = point(this.position);
    let budget = speed * dt;
    let iterations = 0;
    while (budget > 0.001 && iterations++ < 16) {
      let waypoint = this.path[0];
      if (!waypoint) {
        if (!this.maze.lineOfSight(this.position, this.target)) break;
        waypoint = this.target;
      }
      const range = distance(this.position, waypoint);
      if (range < 0.08) {
        if (this.path.length) {
          this.path.shift();
          continue;
        }
        break;
      }
      const amount = Math.min(budget, range, 0.12);
      const headingX = (waypoint.x - this.position.x) / range;
      const headingZ = (waypoint.z - this.position.z) / range;
      const next = this.maze.moveCircle(this.position, headingX * amount, headingZ * amount, 0.28);
      const moved = distance(this.position, next);
      this.position.x = next.x;
      this.position.z = next.z;
      if (moved < amount * 0.2) break;
      const currentAngle = Math.atan2(this.facing.x, this.facing.z);
      const targetAngle = Math.atan2(headingX, headingZ);
      const angle = currentAngle + angleDelta(currentAngle, targetAngle) * Math.min(1, dt * 9);
      this.facing.x = Math.sin(angle);
      this.facing.z = Math.cos(angle);
      budget -= amount;
    }
    const travelled = distance(before, this.position);
    this._stuckTime = travelled < 0.015 ? this._stuckTime + dt : 0;
    if (this._stuckTime > 2.5 && this.state !== 'HUNT') {
      this.target = this.maze.randomWalkable();
      this.path = [];
      this._pathGoal = null;
      this._stuckTime = 0;
    }
    this._stepDistance += travelled;
    if (this._stepDistance > 1.35) {
      this._stepDistance %= 1.35;
      sound(ctx, 'enemyStep', this.position, this.state === 'HUNT' ? 1 : 0.55);
    }
    return travelled;
  }

  // Public states are deliberately restricted to the five portable FSM states.
  update(dt, ctx) {
    if(ctx.state==='dead'){
      this._time+=dt;this._animate(dt,0,ctx);return;
    }
    if(ctx.state!=='playing'||ctx.player.dead)return;
    const elapsed=deltaTime(dt),player=ctx.player,now=ctx.time;
    this._time+=elapsed;this._stateTime+=elapsed;
    const illuminated=this._inFlashlight(ctx,now);
    if (this.state === 'TAILING' && player.noise > 65) {
      const latest = ctx.breadcrumbs?.at(-1);
      this._lastSeen = point(latest || this.target || this.position);
      this._lostSight = 0;
      this._changeState('HUNT', this._lastSeen);
    }
    if(this.state!=='FROZEN')this._hear(ctx,now);
    if(illuminated&&['TAILING','INVESTIGATE','FROZEN'].includes(this.state)&&now>=this._ignoreLightUntil){
      if(this.state!=='FROZEN'){this._resumeState=this.state;this._changeState('FROZEN');this._frozenFor=0;}
      this._frozen=true;this._frozenFor+=elapsed;
      if(this._frozenFor>=3-1e-8){
        player.battery=0;player.flashlightOn=false;player.bulbDisabledUntil=now+8;
        this._ignoreLightUntil=now+8;this._frozen=false;this._frozenFor=0;
        this._lastSeen=point(player.position);this._lostSight=0;this._changeState('HUNT',player.position);
        sound(ctx,'breaker',player.position);emit(ctx,player.position,85,'bulb',now);
      }else{
        this.mesh.position.set(this.position.x,0,this.position.z);
        this._head.rotation.z=-.14+Math.sin(now*53)*.008;
        if(distance(this.position,player.position)<.72)player.die(ctx);
        return;
      }
    }else if(this.state==='FROZEN'){
      this._frozen=false;this._frozenFor=0;this._changeState(this._resumeState||'INVESTIGATE');
    }
    const trail=(ctx.breadcrumbs||[]).filter(crumb=>now-crumb.time<18);
    const intersected=trail.find(crumb=>distance(this.position,crumb)<.85);
    if(intersected&&this.state==='PATROL'){
      this._trailAcquired=true;this._changeState('TAILING',intersected);
    }
    const sees=this._canSeePlayer(player);
    if(sees&&!(now<(this._decoyUntil||0))){
      this._lastSeen=point(player.position);this._lostSight=0;this._changeState('HUNT',player.position);
    }else if(this.state==='HUNT'){
      this._lostSight+=elapsed;
      if(this._lastSeen)this.target=point(this._lastSeen);
      if(this._lostSight>5){this._changeState('INVESTIGATE',this._lastSeen);this._nextSearch=now+1;}
    }
    let speed=this.state==='HUNT'?3.75:this.state==='INVESTIGATE'?2.05:1.15;
    if(this.state==='PATROL'){
      if(!this.target||distance(this.position,this.target)<.45||this._stateTime>25){
        this.target=this.maze.randomWalkable();this._stateTime=0;
      }
    }else if(this.state==='INVESTIGATE'){
      if(this._stateTime>18){this._changeState('PATROL');this.target=null;}
      else if(this.target&&distance(this.position,this.target)<.5&&now>=this._nextSearch&&now>=(this._decoyUntil||0)){
        this.target=this._uncertainPoint(this._searchOrigin||this.position,Math.max(.5,this.searchRadius));this._nextSearch=now+2;
      }
    }else if(this.state==='TAILING'){
      const moving=player.speed>.15;
      if(this._playerWasMoving&&!moving){this._stopAt=now+.25;this._mimicAt=now+.25;}
      if(moving)this._tailSpeed=player.speed;
      speed=moving?player.speed:now<(this._stopAt||0)?(this._tailSpeed||0):0;
      if(this._mimicAt&&now>=this._mimicAt){sound(ctx,'enemyStep',this.position,.8);this._mimicAt=0;}
      const latest=trail[trail.length-1];
      if(player.noise>65 || (latest&&this._isDeadEnd(latest))){
        this._lastSeen=point(latest||this.lastHeard||this.position);this._lostSight=0;this._changeState('HUNT',this._lastSeen);speed=3.75;
      }else{
        if(latest&&now>=(this._nextTrailTarget||0)&&now>=(this._retreatUntil||0)){
          this._nextTrailTarget=now+.6;
          let chosen=trail[0], previousDirection=null, corners=0;
          // Count turns along observed breadcrumbs; only movement invokes BFS.
          for(let index=trail.length-2;index>=0;index--){
            const previous=this.maze.worldToCell(trail[index+1].x,trail[index+1].z);
            const current=this.maze.worldToCell(trail[index].x,trail[index].z);
            const direction={x:Math.sign(current.col-previous.col),z:Math.sign(current.row-previous.row)};
            if(direction.x || direction.z){
              if(previousDirection && previousDirection.x*direction.z !== previousDirection.z*direction.x)corners++;
              previousDirection=direction;
            }
            if((corners>=1 && distance(trail[index],latest)>=4.5) || distance(trail[index],latest)>=9){chosen=trail[index];break;}
          }
          this.target=point(chosen);
        }
        const turning=Math.abs(angleDelta(this._lastPlayerYaw??player.yaw,player.yaw))>.13;
        if(turning&&!illuminated&&distance(this.position,player.position)<12&&now>=(this._retreatUntil||0)){
          const corners=this._alcoves.filter(corner=>!this.maze.lineOfSight(player.position,corner)).sort((first,second)=>distance(first,this.position)-distance(second,this.position));
          if(corners.length){this.target=point(corners[0]);this._retreatUntil=now+1.5;speed=Math.max(speed,2.4);}
        }
        if(now<(this._retreatUntil||0))speed=Math.max(speed,2.4);
        if(!latest&&this._stateTime>6)this._changeState('INVESTIGATE');
      }
    }
    this._playerWasMoving=player.speed>.15;this._lastPlayerYaw=player.yaw;
    const travelled=this._move(elapsed,now,speed,ctx);this._animate(elapsed,travelled,ctx);
    if(distance(this.position,player.position)<.72&&this.maze.lineOfSight(this.position,player.position))player.die(ctx);
  }

  _isDeadEnd(position) {
    const {col,row}=this.maze.worldToCell(position.x,position.z);
    return [[1,0],[-1,0],[0,1],[0,-1]].filter(([dx,dz])=>this.maze.isWalkable(col+dx,row+dz)).length===1;
  }

  _animate(dt, travelled, ctx) {
    if (this._frozen) return;
    this._gait += travelled * 5.8;
    const moving = travelled > 0.001;
    const sway = Math.sin(this._time * 1.3) * 0.015;
    this.mesh.position.set(this.position.x, moving ? Math.abs(Math.sin(this._gait)) * 0.035 : sway, this.position.z);
    this.mesh.rotation.y = Math.atan2(-this.facing.x, -this.facing.z);
    for (let index = 0; index < 2; index++) {
      const phase = this._gait + index * Math.PI;
      const legAngle = moving ? Math.sin(phase) * (this.state === 'HUNT' ? 0.42 : 0.23) : 0;
      const blend = 1 - Math.exp(-dt * 12);
      this._legs[index].rotation.x += (legAngle - this._legs[index].rotation.x) * blend;
      const armAngle = moving ? -Math.sin(phase) * 0.16 : Math.sin(this._time * 1.7 + index) * 0.025;
      this._arms[index].rotation.x += (armAngle - this._arms[index].rotation.x) * blend;
    }
    this._torso.rotation.x = this.state === 'HUNT' ? -0.13 : -0.04;
    const attention = this.target || this.lastHeard;
    const relative = attention ? Math.atan2(-(attention.x - this.position.x), -(attention.z - this.position.z)) - this.mesh.rotation.y : 0;
    this._head.rotation.y = clamp(angleDelta(0, relative), -0.65, 0.65);
    this._head.rotation.z = -0.14 + Math.sin(this._time * 0.7) * 0.05;
  }
}
