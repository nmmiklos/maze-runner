/**
 * interface.js - Maze Runner Tactical Interface & Objectives Module
 *
 * Implements:
 * 1. ObjectiveManager: 2 of 3 randomized objectives (Breakers, Signals, Tapes),
 *    deployable decoys (4s ticking delay, 5s alarm, recoverable),
 *    extraction sequence (20s countdown at 75dB), visible digital wall countdown
 *    above freight elevator, and elevator win condition.
 * 2. DebugRadar: Tactical 2D minimap showing true maze grid, AI path,
 *    player breadcrumbs, vision cone, search radius circle, and 3-line telemetry.
 * 3. HUD: Minimalist VHS headcam display with authentic timecode, vital meters,
 *    reticle, interaction prompts, lens crack/static on death, and victory panel.
 */

import * as THREE from 'three';
import { TILE } from './world.js';

// Resolve TILE constants with fallback to user specification
const TILE_FLOOR = TILE?.FLOOR ?? 0;
const TILE_WALL = TILE?.WALL ?? 1;
const TILE_ELEVATOR = TILE?.ELEVATOR ?? 2;
const TILE_ALCOVE = TILE?.ALCOVE ?? 3;
const TILE_GLASS = TILE?.GLASS ?? 4;
const TILE_OBJECTIVE = TILE?.OBJECTIVE ?? 5;

// ============================================================================
// Procedural Canvas Textures for Realistic Detail
// ============================================================================

/**
 * Creates an industrial yellow/black hazard stripe canvas texture.
 */
function createHazardTexture() {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return new THREE.Texture();
  }
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return new THREE.CanvasTexture(canvas);

  ctx.fillStyle = '#ffcc00';
  ctx.fillRect(0, 0, 128, 128);

  ctx.fillStyle = '#111111';
  ctx.lineWidth = 16;
  for (let i = -128; i < 256; i += 32) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 128, 128);
    ctx.lineTo(i + 144, 128);
    ctx.lineTo(i + 16, 0);
    ctx.closePath();
    ctx.fill();
  }

  ctx.strokeStyle = '#000000';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, 124, 124);

  return new THREE.CanvasTexture(canvas);
}

/**
 * Creates an oscilloscope CRT screen texture displaying a green phosphor waveform.
 */
function createOscilloscopeTexture() {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return new THREE.Texture();
  }
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 192;
  const ctx = canvas.getContext('2d');
  if (!ctx) return new THREE.CanvasTexture(canvas);

  ctx.fillStyle = '#05180a';
  ctx.fillRect(0, 0, 256, 192);

  ctx.strokeStyle = 'rgba(0, 255, 100, 0.2)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= 256; x += 32) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 192);
    ctx.stroke();
  }
  for (let y = 0; y <= 192; y += 24) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(256, y);
    ctx.stroke();
  }

  ctx.strokeStyle = 'rgba(0, 255, 100, 0.4)';
  ctx.beginPath();
  ctx.moveTo(128, 0); ctx.lineTo(128, 192);
  ctx.moveTo(0, 96); ctx.lineTo(256, 96);
  ctx.stroke();

  ctx.strokeStyle = '#33ff88';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  for (let x = 0; x < 256; x++) {
    const y = 96 + Math.sin(x * 0.08) * 35 + Math.sin(x * 0.18) * 15;
    if (x === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  return new THREE.CanvasTexture(canvas);
}

/**
 * Creates an analog dial/gauge texture.
 */
function createDialTexture() {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return new THREE.Texture();
  }
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return new THREE.CanvasTexture(canvas);

  ctx.fillStyle = '#1a1f1c';
  ctx.fillRect(0, 0, 128, 128);

  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(64, 64, 58, 0, Math.PI * 2);
  ctx.stroke();

  for (let a = 0; a < Math.PI * 2; a += Math.PI / 6) {
    const x1 = 64 + Math.cos(a) * 54;
    const y1 = 64 + Math.sin(a) * 54;
    const x2 = 64 + Math.cos(a) * 44;
    const y2 = 64 + Math.sin(a) * 44;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  ctx.strokeStyle = '#ff3333';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(64, 64);
  ctx.lineTo(88, 38);
  ctx.stroke();

  return new THREE.CanvasTexture(canvas);
}

// ============================================================================
// ObjectiveManager
// ============================================================================

export class ObjectiveManager {
  /**
   * @param {THREE.Scene} scene
   * @param {object} maze
   */
  constructor(scene, maze) {
    this.scene = scene || null;
    this.maze = maze || null;

    this.items = [];
    this.activeDecoys = [];
    this.extractionRemaining = null;
    this.elevatorOpen = false;
    this.interactionNoise = 0;

    this._extractTimer = 0;
    this._selectedTypes = [];
    this._elevatorPos = this._findElevatorPos();

    // Procedural textures
    this.hazardTex = createHazardTexture();
    this.scopeTex = createOscilloscopeTexture();
    this.dialTex = createDialTexture();

    // Setup visible digital countdown above the freight elevator
    this._initDigitalCountdown();

    // Select 2 of 3 randomized objective types
    this._setupRandomizedObjectives();
    this._eWasDown = false;
    this._displayTick = 0;
    this._mountDevices();
    this._buildCallButton();
  }

  /**
   * Resolve elevator world coordinates across all schema variants.
   */
  _findElevatorPos() {
    if (this.maze) {
      if (this.maze.elevatorPosition) {
        return { x: this.maze.elevatorPosition.x, z: this.maze.elevatorPosition.z };
      }
      if (this.maze.spawn) {
        return { x: this.maze.spawn.x, z: this.maze.spawn.z };
      }
      if (this.maze.elevatorCell && typeof this.maze.cellToWorld === 'function') {
        return this.maze.cellToWorld(this.maze.elevatorCell.col, this.maze.elevatorCell.row);
      }
      if (this.maze.grid && Array.isArray(this.maze.grid)) {
        for (let r = 0; r < this.maze.grid.length; r++) {
          for (let c = 0; c < this.maze.grid[r].length; c++) {
            const t = this.maze.grid[r][c];
            if (t === TILE_ELEVATOR || t === 2 || t === 4) {
              const cs = this.maze.cellSize || 3;
              return { x: (c + 0.5) * cs, z: (r + 0.5) * cs };
            }
          }
        }
      }
      const cs = this.maze.cellSize || 3;
      return { x: (10 + 0.5) * cs, z: (19 + 0.5) * cs };
    }
    return { x: 31.5, z: 58.5 };
  }

  /**
   * Constructs 3D digital wall countdown display mounted above the freight elevator.
   */
  _initDigitalCountdown() {
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
      return;
    }

    this.countdownCanvas = document.createElement('canvas');
    this.countdownCanvas.width = 256;
    this.countdownCanvas.height = 96;
    this.countdownCtx = this.countdownCanvas.getContext('2d');
    this.countdownTex = new THREE.CanvasTexture(this.countdownCanvas);

    const group = new THREE.Group();
    group.name = 'elevator_wall_countdown';

    // Metal chassis
    const frameGeo = new THREE.BoxGeometry(1.4, 0.48, 0.1);
    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x141815,
      metalness: 0.85,
      roughness: 0.3,
    });
    const frame = new THREE.Mesh(frameGeo, frameMat);
    group.add(frame);

    // Screen face displaying dynamic canvas texture
    const screenGeo = new THREE.PlaneGeometry(1.32, 0.4);
    const screenMat = new THREE.MeshBasicMaterial({
      map: this.countdownTex,
      toneMapped: false,
    });
    const screen = new THREE.Mesh(screenGeo, screenMat);
    screen.position.set(0, 0, 0.055);
    group.add(screen);

    // Strobe / warning light above elevator
    const light = new THREE.PointLight(0xff2200, 0.4, 6.0);
    light.position.set(0, 0.1, 0.3);
    group.add(light);
    this.countdownLight = light;

    // Position above freight elevator facing North (-Z) into corridor
    const elev = this._elevatorPos;
    group.position.set(elev.x, 2.65, elev.z - 1.48);
    group.rotation.y = Math.PI; // Face North (-Z)

    this.countdownMesh = group;
    if (this.scene && typeof this.scene.add === 'function') {
      this.scene.add(group);
    }

    this._renderCountdownDisplay(false, null);
  }

  /**
   * Redraws the digital countdown texture on the elevator wall.
   */
  _renderCountdownDisplay(isOpen, remainingSecs) {
    if (!this.countdownCtx || !this.countdownTex) return;
    const ctx = this.countdownCtx;
    const w = 256;
    const h = 96;

    // Dark screen bezel
    ctx.fillStyle = '#040a06';
    ctx.fillRect(0, 0, w, h);

    // Segment grid lines
    ctx.strokeStyle = 'rgba(0, 255, 100, 0.12)';
    ctx.lineWidth = 1;
    ctx.strokeRect(4, 4, w - 8, h - 8);

    if (isOpen) {
      // Extraction Complete / Elevator Open
      ctx.fillStyle = '#00ff66';
      ctx.font = 'bold 36px "Courier New", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = '#00ff66';
      ctx.shadowBlur = 12;
      ctx.fillText('EVAC OPEN', w / 2, 42);

      ctx.shadowBlur = 0;
      ctx.fillStyle = '#38bdf8';
      ctx.font = 'bold 13px "Courier New", monospace';
      ctx.fillText('PROCEED TO CABIN', w / 2, 74);

      if (this.countdownLight) {
        this.countdownLight.color.setHex(0x00ff66);
        this.countdownLight.intensity = 1.2;
      }
    } else if (remainingSecs !== null && remainingSecs > 0) {
      // Countdown Active
      ctx.fillStyle = '#ff2233';
      ctx.font = 'bold 42px "Courier New", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = '#ff2233';
      ctx.shadowBlur = 14;
      ctx.fillText(`${remainingSecs.toFixed(1)}s`, w / 2, 42);

      ctx.shadowBlur = 0;
      ctx.fillStyle = '#ffaa00';
      ctx.font = 'bold 12px "Courier New", monospace';
      ctx.fillText('EXTRACTION COUNTDOWN', w / 2, 76);

      if (this.countdownLight) {
        this.countdownLight.color.setHex(0xff2200);
        this.countdownLight.intensity = (remainingSecs % 1 < 0.5) ? 2.5 : 0.4;
      }
    } else {
      // Standby / Locked
      ctx.fillStyle = '#ffaa00';
      ctx.font = 'bold 30px "Courier New", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = '#ffaa00';
      ctx.shadowBlur = 8;
      ctx.fillText('SYS LOCKED', w / 2, 42);

      ctx.shadowBlur = 0;
      ctx.fillStyle = '#64748b';
      ctx.font = 'bold 12px "Courier New", monospace';
      ctx.fillText('OBJECTIVES REQUIRED', w / 2, 74);

      if (this.countdownLight) {
        this.countdownLight.color.setHex(0xffaa00);
        this.countdownLight.intensity = 0.3;
      }
    }

    this.countdownTex.needsUpdate = true;
  }

  /**
   * Pick 2 random types from ['breaker', 'signal', 'tape'] and instantiate items.
   */
  _setupRandomizedObjectives() {
    const allTypes = ['breaker', 'signal', 'tape'];
    for (let i = allTypes.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [allTypes[i], allTypes[j]] = [allTypes[j], allTypes[i]];
    }
    this._selectedTypes = allTypes.slice(0, 2);

    const candidateNodes = this._gatherCandidateNodes();
    let nodeIdx = 0;
    const getNode = () => {
      if (candidateNodes.length > 0) {
        const node = candidateNodes[nodeIdx % candidateNodes.length];
        nodeIdx++;
        return { x: node.x, z: node.z };
      }
      return { x: 3, z: 3 };
    };

    for (const type of this._selectedTypes) {
      if (type === 'breaker') {
        // breaker3x4sec saved progress
        for (let b = 1; b <= 3; b++) {
          const pos = getNode();
          const mesh = this._createBreakerMesh(pos.x, pos.z, b);
          this.items.push({
            id: `breaker_${b}`,
            type: 'breaker',
            x: pos.x,
            z: pos.z,
            progress: 0,
            maxProgress: 4.0,
            savedProgress: true,
            complete: false,
            mesh: mesh,
            label: `RESET BREAKER #${b}`,
            noiseLevel: 65,
          });
        }
      } else if (type === 'signal') {
        // signal2x5sec facing wall
        for (let s = 1; s <= 2; s++) {
          const pos = getNode();
          const wallNormal = this._findWallNormal(pos.x, pos.z);
          const mesh = this._createSignalMesh(pos.x, pos.z, s, wallNormal);
          this.items.push({
            id: `signal_${s}`,
            type: 'signal',
            x: pos.x,
            z: pos.z,
            progress: 0,
            maxProgress: 5.0,
            savedProgress: false,
            facingWall: true,
            wallNormal: wallNormal,
            mesh: mesh,
            label: `TUNE SIGNAL BEACON #${s}`,
            noiseLevel: 45,
          });
        }
      } else if (type === 'tape') {
        // tape+8noise
        const pos = getNode();
        const mesh = this._createTapeMesh(pos.x, pos.z);
        this.items.push({
          id: 'tape_archive',
          type: 'tape',
          x: pos.x,
          z: pos.z,
          progress: 0,
          maxProgress: 0.0,
          savedProgress: false,
          complete: false,
          mesh: mesh,
          label: 'RECOVER ARCHIVE CASSETTE',
          noiseLevel: 25,
        });
      }
    }
  }

  /**
   * Harvest objective positions from maze.objectiveNodes or walkable cells.
   */
  _gatherCandidateNodes() {
    let nodes = [];
    if (this.maze && Array.isArray(this.maze.objectiveNodes) && this.maze.objectiveNodes.length > 0) {
      nodes = this.maze.objectiveNodes.map(n => ({ x: n.x, z: n.z }));
    } else if (this.maze && this.maze.grid && Array.isArray(this.maze.grid)) {
      const cs = this.maze.cellSize || 3;
      for (let r = 0; r < this.maze.grid.length; r++) {
        for (let c = 0; c < this.maze.grid[r].length; c++) {
          const t = this.maze.grid[r][c];
          if (t === TILE_OBJECTIVE || t === 5 || t === 3) {
            nodes.push({ x: (c + 0.5) * cs, z: (r + 0.5) * cs });
          }
        }
      }
    }

    if (nodes.length < 4 && this.maze && typeof this.maze.isWalkable === 'function') {
      const size = this.maze.size || 20;
      const cellSize = this.maze.cellSize || 3;
      for (let r = 2; r < size - 2; r += 2) {
        for (let c = 2; c < size - 2; c += 2) {
          if (this.maze.isWalkable(c, r)) {
            nodes.push({ x: (c + 0.5) * cellSize, z: (r + 0.5) * cellSize });
          }
        }
      }
    }

    for (let i = nodes.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [nodes[i], nodes[j]] = [nodes[j], nodes[i]];
    }
    return nodes;
  }

  /**
   * Determine wall normal vector facing into the room from adjacent wall.
   */
  _findWallNormal(wx, wz) {
    if (!this.maze || typeof this.maze.worldToCell !== 'function' || typeof this.maze.isWalkable !== 'function') {
      return { x: 0, z: -1 };
    }
    const cell = this.maze.worldToCell(wx, wz);
    const col = cell.col;
    const row = cell.row;

    if (!this.maze.isWalkable(col, row - 1)) return { x: 0, z: 1 };
    if (!this.maze.isWalkable(col, row + 1)) return { x: 0, z: -1 };
    if (!this.maze.isWalkable(col - 1, row)) return { x: 1, z: 0 };
    if (!this.maze.isWalkable(col + 1, row)) return { x: -1, z: 0 };

    return { x: 0, z: -1 };
  }

  /**
   * Detailed procedural 3D Breaker Mesh.
   */
  _createBreakerMesh(x, z, index) {
    const group = new THREE.Group();
    group.name = `breaker_mesh_${index}`;

    const cabinetGeo = new THREE.BoxGeometry(0.7, 1.1, 0.35);
    const metalMat = new THREE.MeshStandardMaterial({
      color: 0x242826,
      roughness: 0.5,
      metalness: 0.7,
    });
    const cabinet = new THREE.Mesh(cabinetGeo, metalMat);
    group.add(cabinet);

    const decalGeo = new THREE.PlaneGeometry(0.5, 0.25);
    const decalMat = new THREE.MeshBasicMaterial({
      map: this.hazardTex,
      side: THREE.DoubleSide,
    });
    const decal = new THREE.Mesh(decalGeo, decalMat);
    decal.position.set(0, 0.3, 0.18);
    group.add(decal);

    const dialGeo = new THREE.CylinderGeometry(0.12, 0.12, 0.04, 16);
    dialGeo.rotateX(Math.PI / 2);
    const dialMat = new THREE.MeshBasicMaterial({ map: this.dialTex });
    const dial = new THREE.Mesh(dialGeo, dialMat);
    dial.position.set(-0.15, -0.1, 0.18);
    group.add(dial);

    const pipeGeo = new THREE.CylinderGeometry(0.04, 0.04, 0.5, 12);
    const pipeMat = new THREE.MeshStandardMaterial({ color: 0x444b46, metalness: 0.8, roughness: 0.3 });
    const topPipe = new THREE.Mesh(pipeGeo, pipeMat);
    topPipe.position.set(0.2, 0.75, 0);
    group.add(topPipe);

    const switchPivot = new THREE.Group();
    switchPivot.position.set(0.18, -0.1, 0.18);

    const leverHandleGeo = new THREE.CylinderGeometry(0.02, 0.02, 0.32, 8);
    const leverHandle = new THREE.Mesh(leverHandleGeo, metalMat);
    leverHandle.position.set(0, 0.14, 0);
    switchPivot.add(leverHandle);

    const knobGeo = new THREE.SphereGeometry(0.045, 12, 12);
    const knobMat = new THREE.MeshStandardMaterial({ color: 0xb32400, roughness: 0.3 });
    const knob = new THREE.Mesh(knobGeo, knobMat);
    knob.position.set(0, 0.3, 0);
    switchPivot.add(knob);

    group.add(switchPivot);
    group.userData.leverPivot = switchPivot;

    const ledGeo = new THREE.SphereGeometry(0.04, 12, 12);
    const ledMat = new THREE.MeshStandardMaterial({
      color: 0xff1100,
      emissive: 0xff1100,
      emissiveIntensity: 0.9,
    });
    const led = new THREE.Mesh(ledGeo, ledMat);
    led.position.set(0, -0.38, 0.18);
    group.add(led);
    group.userData.ledMat = ledMat;

    const light = new THREE.PointLight(0xff2200, 0.8, 3.5);
    light.position.set(0, -0.38, 0.4);
    group.add(light);
    group.userData.ledLight = light;

    group.position.set(x, 1.4, z);
    if (this.scene && typeof this.scene.add === 'function') {
      this.scene.add(group);
    }
    return group;
  }

  /**
   * Detailed procedural 3D Signal Terminal Mesh.
   */
  _createSignalMesh(x, z, index, wallNormal) {
    const group = new THREE.Group();
    group.name = `signal_mesh_${index}`;

    const bodyGeo = new THREE.BoxGeometry(0.85, 0.85, 0.32);
    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0x1f2e24,
      metalness: 0.6,
      roughness: 0.6,
    });
    const body = new THREE.Mesh(bodyGeo, bodyMat);
    group.add(body);

    const crtGeo = new THREE.PlaneGeometry(0.48, 0.36);
    const crtMat = new THREE.MeshBasicMaterial({ map: this.scopeTex });
    const crt = new THREE.Mesh(crtGeo, crtMat);
    crt.position.set(-0.12, 0.12, 0.165);
    group.add(crt);

    const knobGeo = new THREE.CylinderGeometry(0.035, 0.035, 0.06, 12);
    knobGeo.rotateX(Math.PI / 2);
    const knobMat = new THREE.MeshStandardMaterial({ color: 0x3a423d, metalness: 0.7, roughness: 0.3 });
    for (let k = 0; k < 3; k++) {
      const knob = new THREE.Mesh(knobGeo, knobMat);
      knob.position.set(0.24, 0.2 - k * 0.14, 0.17);
      group.add(knob);
    }

    const mastGeo = new THREE.CylinderGeometry(0.012, 0.016, 0.85, 8);
    const mastMat = new THREE.MeshStandardMaterial({ color: 0x7a8580, metalness: 0.9, roughness: 0.2 });
    const mast = new THREE.Mesh(mastGeo, mastMat);
    mast.position.set(0.32, 0.75, 0);
    mast.rotation.z = -0.15;
    group.add(mast);

    const dishGeo = new THREE.CylinderGeometry(0.14, 0.02, 0.05, 16);
    dishGeo.rotateX(Math.PI / 2);
    const dish = new THREE.Mesh(dishGeo, mastMat);
    dish.position.set(0.38, 1.15, 0);
    group.add(dish);

    const ledGeo = new THREE.SphereGeometry(0.035, 12, 12);
    const ledMat = new THREE.MeshStandardMaterial({
      color: 0xffaa00,
      emissive: 0xffaa00,
      emissiveIntensity: 0.8,
    });
    const led = new THREE.Mesh(ledGeo, ledMat);
    led.position.set(-0.12, -0.25, 0.165);
    group.add(led);
    group.userData.ledMat = ledMat;

    const light = new THREE.PointLight(0x00ff88, 0.8, 3.0);
    light.position.set(-0.12, 0.12, 0.3);
    group.add(light);
    group.userData.light = light;

    group.position.set(x, 1.4, z);
    const angle = Math.atan2(wallNormal.x, wallNormal.z);
    group.rotation.y = angle;

    if (this.scene && typeof this.scene.add === 'function') {
      this.scene.add(group);
    }
    return group;
  }

  /**
   * Detailed procedural 3D Tape Recorder Mesh.
   */
  _createTapeMesh(x, z) {
    const corpse = new THREE.Group();corpse.position.set(x,0,z);
    const cloth=new THREE.MeshStandardMaterial({color:0x26332f,roughness:1});
    const rubber=new THREE.MeshStandardMaterial({color:0x0c1110,roughness:.9});
    const skin=new THREE.MeshStandardMaterial({color:0x7a7160,roughness:1});
    const part=(geometry,material,px,py,pz)=>{const mesh=new THREE.Mesh(geometry,material);mesh.position.set(px,py,pz);corpse.add(mesh);return mesh;};
    part(new THREE.BoxGeometry(.5,.25,.68),cloth,0,.19,0);
    part(new THREE.SphereGeometry(.15,12,10),skin,0,.2,-.52);
    part(new THREE.BoxGeometry(.34,.18,.28),rubber,0,.29,-.56);
    for(const side of [-1,1]) {
      part(new THREE.BoxGeometry(.18,.19,.62),cloth,side*.15,.13,.58);
      part(new THREE.BoxGeometry(.19,.22,.31),rubber,side*.15,.14,.98);
      const arm=part(new THREE.BoxGeometry(.13,.14,.61),cloth,side*.36,.13,.04);arm.rotation.y=side*.3;
      part(new THREE.SphereGeometry(.075,8,8),skin,side*.45,.13,.36);
    }
    this.scene.add(corpse);
    const camera=new THREE.Group();camera.position.set(x,.42,z-.12);
    const casing=new THREE.Mesh(new THREE.BoxGeometry(.19,.13,.095),rubber);
    const lens=new THREE.Mesh(new THREE.CylinderGeometry(.033,.033,.02,16),new THREE.MeshStandardMaterial({color:0x182c32,metalness:.8,roughness:.15}));
    lens.rotation.x=Math.PI/2;lens.position.z=-.06;
    const blink=new THREE.MeshStandardMaterial({color:0xd33521,emissive:0xff2300,emissiveIntensity:2});
    const led=new THREE.Mesh(new THREE.SphereGeometry(.012,8,6),blink);led.position.set(.07,.04,-.055);
    camera.add(casing,lens,led);camera.userData.blinkMaterial=blink;this.scene.add(camera);return camera;
  }

  /**
   * Detailed procedural deployable Decoy Pod Mesh.
   */
  _createDecoyMesh(x, z) {
    const group = new THREE.Group();
    group.name = 'decoy_pod';

    const caseGeo = new THREE.CylinderGeometry(0.2, 0.24, 0.14, 6);
    const caseMat = new THREE.MeshStandardMaterial({ color: 0x3b3f35, metalness: 0.6, roughness: 0.5 });
    const basePod = new THREE.Mesh(caseGeo, caseMat);
    basePod.position.set(0, 0.07, 0);
    group.add(basePod);

    const domeGeo = new THREE.SphereGeometry(0.08, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.5);
    const domeMat = new THREE.MeshStandardMaterial({
      color: 0xff3300,
      emissive: 0xff3300,
      emissiveIntensity: 0.5,
      transparent: true,
      opacity: 0.85,
    });
    const dome = new THREE.Mesh(domeGeo, domeMat);
    dome.position.set(0, 0.14, 0);
    group.add(dome);
    group.userData.domeMat = domeMat;

    const speakerGeo = new THREE.TorusGeometry(0.12, 0.02, 8, 16);
    speakerGeo.rotateX(Math.PI / 2);
    const speakerMat = new THREE.MeshStandardMaterial({ color: 0x111111, metalness: 0.9 });
    const speaker = new THREE.Mesh(speakerGeo, speakerMat);
    speaker.position.set(0, 0.13, 0);
    group.add(speaker);

    const strobe = new THREE.PointLight(0xff4400, 0.8, 5.0);
    strobe.position.set(0, 0.2, 0);
    group.add(strobe);
    group.userData.strobe = strobe;

    group.position.set(x, 0.0, z);
    if (this.scene && typeof this.scene.add === 'function') {
      this.scene.add(group);
    }
    return group;
  }

  /**
   * True when all assigned objective items are completed.
   */
  get complete() {
    if (!this.items || this.items.length === 0) return false;
    return this.items.every(item => item.complete);
  }

  /**
   * Compact text summary of mission targets.
   */
  get summary() {
    if (this.elevatorOpen) {
      return 'LIFT OPEN';
    }
    if (this.extractionRemaining !== null && this.extractionRemaining > 0) {
      return `LIFT: ${Math.ceil(this.extractionRemaining)}s`;
    }
    if (!this.items || this.items.length === 0) {
      return 'NO ACTIVE OBJECTIVES';
    }

    if (this.complete) return 'RETURN TO FREIGHT LIFT';
    const totals = {};
    const completed = {};
    for (const item of this.items) {
      totals[item.type] = (totals[item.type] || 0) + 1;
      if (item.complete) completed[item.type] = (completed[item.type] || 0) + 1;
    }

    const segments = [];
    for (const [type, total] of Object.entries(totals)) {
      const done = completed[type] || 0;
      const tag = type === 'breaker' ? 'BREAKERS' : type === 'signal' ? 'SIGNALS' : 'TAPES';
      segments.push(`${tag} ${done}/${total}`);
    }
    return segments.join(' | ');
  }

  /**
   * Deploy acoustic noisemaker / decoy.
   * Max 2 in inventory. Finished decoys can be retrieved.
   */
  dropDecoy(ctx) {
    if (!ctx || !ctx.player) return;
    if ((ctx.player.decoyCount || 0) <= 0) return;

    ctx.player.decoyCount--;

    const px = ctx.player.position.x;
    const pz = ctx.player.position.z;
    const mesh = this._createDecoyMesh(px, pz);

    const decoy = {
      x: px,
      z: pz,
      timer: 0,
      phase: 'arming',
      mesh: mesh,
      tickAccum: 0,
    };

    this.activeDecoys.push(decoy);
    if (ctx) ctx.decoys = this.activeDecoys;
    if (ctx.sound && typeof ctx.sound.play === 'function') {
      ctx.sound.play('crank', { x: px, z: pz }, 0.6);
    }
  }

  /**
   * Called when an objective is successfully completed.
   */
  _onItemComplete(item, ctx) {
    item.complete = true;
    item.progress = item.maxProgress;

    if (item.type === 'breaker') {
      if (item.mesh && item.mesh.userData) {
        if (item.mesh.userData.leverPivot) {
          item.mesh.userData.leverPivot.rotation.x = Math.PI * 0.7;
        }
        if (item.mesh.userData.ledMat) {
          item.mesh.userData.ledMat.color.setHex(0x00ff66);
          item.mesh.userData.ledMat.emissive.setHex(0x00ff66);
        }
        if (item.mesh.userData.ledLight) {
          item.mesh.userData.ledLight.color.setHex(0x00ff66);
        }
      }
      if (ctx?.sound) ctx.sound.play('breaker', { x: item.x, z: item.z });
    } else if (item.type === 'signal') {
      if (item.mesh && item.mesh.userData) {
        if (item.mesh.userData.ledMat) {
          item.mesh.userData.ledMat.color.setHex(0x00ff66);
          item.mesh.userData.ledMat.emissive.setHex(0x00ff66);
        }
        if (item.mesh.userData.light) {
          item.mesh.userData.light.color.setHex(0x00ff66);
        }
      }
      if (ctx?.sound) ctx.sound.play('signal', { x: item.x, z: item.z });
    } else if (item.type === 'tape') {
      if (ctx?.player) {
        ctx.player.carryingTape = true;
      }
      if (ctx?.sound) ctx.sound.play('tape');
      if (item.mesh) {
        item.mesh.visible = false;
      }
    }
  }

  /**
   * Per-frame simulation update.
   */
  // Reachability includes the headcam ray direction and maze occlusion.
  _canReach(ctx, target, range = 2.3) {
    const destination = new THREE.Vector3(target.x, target.y ?? 1.4, target.z).sub(ctx.camera.position);
    const length = destination.length();
    if (length > range || length < .05) return false;
    return ctx.camera.getWorldDirection(new THREE.Vector3()).dot(destination.normalize()) > .83 && this.maze.lineOfSight(ctx.player.position, target);
  }

  _mountDevices() {
    for (const item of this.items) {
      if (item.type !== 'tape') {
        const normal = this._findWallNormal(item.x, item.z);
        item.wallNormal=normal;item.x-=normal.x*1.32;item.z-=normal.z*1.32;
        item.mesh.position.set(item.x,1.4,item.z);
        item.mesh.rotation.y=Math.atan2(normal.x,normal.z);
      }
      item.mesh.traverse(object=>{if(object.isLight)object.visible=false;});
    }
    if(this.countdownLight)this.countdownLight.visible=false;
  }

  _buildCallButton() {
    const elev=this._elevatorPos;
    this.callButton={x:elev.x-1.12,y:1.25,z:elev.z-2.05};
    const group=new THREE.Group();group.position.set(this.callButton.x,this.callButton.y,this.callButton.z);
    const housing=new THREE.Mesh(new THREE.BoxGeometry(.28,.5,.16),new THREE.MeshStandardMaterial({color:0x303b36,metalness:.75,roughness:.5}));
    const button=new THREE.Mesh(new THREE.CylinderGeometry(.065,.065,.035,16),new THREE.MeshStandardMaterial({color:0xdaa047,emissive:0x895314,emissiveIntensity:.7}));
    button.rotation.x=Math.PI/2;button.position.z=-.1;group.add(housing,button);this.scene.add(group);
  }

  update(dt, ctx) {
    if (!ctx || ctx.state !== 'playing') return;
    const held=ctx.keys.has('KeyE'),pressed=held&&!this._eWasDown;
    this._eWasDown=held;this.interactionNoise=0;ctx.interact=null;ctx.decoys=this.activeDecoys;
    const emit=(position,db,kind)=>ctx.events.push({x:position.x,z:position.z,db,kind,time:ctx.time});
    for(let index=this.activeDecoys.length-1;index>=0;index--){
      const decoy=this.activeDecoys[index];decoy.timer+=dt;decoy.tickAccum=(decoy.tickAccum||0)+dt;
      if(decoy.timer<4){
        decoy.phase='arming';
        if(decoy.tickAccum>=.5){decoy.tickAccum=0;ctx.sound.play('tick',decoy,.5);}
      }else if(decoy.timer<9){
        decoy.phase='alarm';decoy.active=true;decoy.db=95;
        if(!decoy.alarmTriggered||decoy.tickAccum>=.42){decoy.tickAccum=0;decoy.alarmTriggered=true;ctx.sound.play('alarm',decoy,.85);emit(decoy,95,'decoy');}
      }else{
        decoy.phase='finished';decoy.active=false;
        if(ctx.player.decoyCount<2&&this._canReach(ctx,{...decoy,y:.15},2.3)){
          ctx.interact={label:'RETRIEVE TIMER',progress:0,hold:false};
          if(pressed){ctx.player.decoyCount++;ctx.sound.play('pickup');this.scene.remove(decoy.mesh);this.activeDecoys.splice(index,1);ctx.interact=null;}
        }
      }
      if(decoy.mesh.userData.strobe)decoy.mesh.userData.strobe.visible=false;
      if(decoy.mesh.userData.domeMat)decoy.mesh.userData.domeMat.emissiveIntensity=decoy.phase==='finished'?.15:.4+.4*Math.sin(ctx.time*18);
    }
    const candidate=this.items.find(item=>!item.complete&&this._canReach(ctx,{x:item.x,z:item.z,y:item.mesh.position.y},2.35));
    if(candidate&&!ctx.interact){
      ctx.interact={label:candidate.label,progress:candidate.maxProgress?candidate.progress/candidate.maxProgress:0,hold:candidate.type!=='tape'};
      if((candidate.type==='tape'&&pressed)||(candidate.type!=='tape'&&held)){
        candidate.progress=Math.min(candidate.maxProgress,candidate.progress+dt);
        this.interactionNoise=candidate.type==='breaker'?65:candidate.type==='signal'?45:0;
        this._interactSoundTimer=(this._interactSoundTimer||0)+dt;
        if(this._interactSoundTimer>=.4){this._interactSoundTimer=0;emit(ctx.player.position,this.interactionNoise,candidate.type);ctx.sound.play(candidate.type,candidate,.6);}
        if(candidate.progress>=candidate.maxProgress){this._onItemComplete(candidate,ctx);ctx.interact=null;}
      }
    }
    if(this.complete&&this.extractionRemaining===null&&this._canReach(ctx,this.callButton,2.5)){
      ctx.interact={label:'CALL FREIGHT LIFT',progress:0,hold:false};
      if(pressed){this.extractionRemaining=20;this._extractTimer=0;ctx.sound.play('alarm',this.callButton,.9);emit(this.callButton,75,'extract');ctx.interact=null;}
    }else if(this.extractionRemaining!==null&&!this.elevatorOpen){
      this.extractionRemaining=Math.max(0,this.extractionRemaining-dt);this._extractTimer+=dt;
      if(this._extractTimer>=.9){this._extractTimer=0;ctx.sound.play('alarm',this.callButton,.65);emit(this.callButton,75,'extract');}
      if(this.extractionRemaining===0){this.elevatorOpen=true;ctx.sound.play('extract',this._elevatorPos,.8);}
    }
    this._displayTick-=dt;
    if(this._displayTick<=0){this._displayTick=.1;this._renderCountdownDisplay(this.elevatorOpen,this.extractionRemaining);
      const image=this.scopeTex.image,pen=image?.getContext('2d');
      if(pen){pen.fillStyle='#03100b';pen.fillRect(0,0,image.width,image.height);pen.strokeStyle='#39ed94';pen.lineWidth=2;pen.beginPath();
        for(let column=0;column<image.width;column++){const height=image.height*.5+Math.sin(column*.06+ctx.time*4)*image.height*.25;column?pen.lineTo(column,height):pen.moveTo(column,height);}pen.stroke();this.scopeTex.needsUpdate=true;}
      for(const item of this.items){if(item.mesh.userData.blinkMaterial)item.mesh.userData.blinkMaterial.emissiveIntensity=Math.sin(ctx.time*7)>0?2:.1;
        if(item.type==='breaker'&&item.mesh.userData.leverPivot)item.mesh.userData.leverPivot.rotation.x=Math.PI*.7*(item.progress/item.maxProgress);}}
    if(this.elevatorOpen&&this.maze.cellAt(ctx.player.position.x,ctx.player.position.z)===TILE_ELEVATOR){ctx.state='won';ctx.sound.play('pickup');}
  }
}

// ============================================================================
// DebugRadar
// ============================================================================

export class DebugRadar {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {object} maze
   */
  constructor(canvas, maze) {
    this.canvas = canvas || null;
    this.ctx2d = canvas && typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
    this.maze = maze || null;
  }

  /**
   * Render tactical 2D minimap with true grid, path, breadcrumbs,
   * vision cone, stalker search circle, and 3-line telemetry.
   */
  update(dt, ctx) {
    if (!this.canvas || !this.ctx2d) return;

    const w = this.canvas.width;
    const h = this.canvas.height;
    const ctx2d = this.ctx2d;

    ctx2d.fillStyle = '#060c09';
    ctx2d.fillRect(0, 0, w, h);

    const mazeSize = this.maze?.size || 20;
    const cellSize = this.maze?.cellSize || 3;
    const worldSize = mazeSize * cellSize;

    const margin = 8;
    const radarW = w - margin * 2;
    const radarH = h - margin * 2;
    const scale = Math.min(radarW / worldSize, radarH / worldSize);
    const originX = margin + (radarW - worldSize * scale) / 2;
    const originY = margin;

    const toX = (wx) => originX + wx * scale;
    const toY = (wz) => originY + wz * scale;

    // 1. Draw True Grid
    for (let r = 0; r < mazeSize; r++) {
      for (let c = 0; c < mazeSize; c++) {
        const wx = (c + 0.5) * cellSize;
        const wz = (r + 0.5) * cellSize;
        const tileVal = this.maze?.grid?.[r]?.[c] ?? (this.maze?.cellAt ? this.maze.cellAt(wx, wz) : 0);
        const isWall = tileVal === TILE_WALL || tileVal === 1 || (this.maze?.isWalkable ? !this.maze.isWalkable(c, r) : false);

        const cellX = originX + c * cellSize * scale;
        const cellY = originY + r * cellSize * scale;
        const cellW = cellSize * scale;

        if (isWall) {
          ctx2d.fillStyle = 'rgba(28, 55, 40, 0.85)';
          ctx2d.fillRect(cellX, cellY, cellW, cellW);
          ctx2d.strokeStyle = 'rgba(40, 80, 60, 0.4)';
          ctx2d.strokeRect(cellX, cellY, cellW, cellW);
        } else {
          ctx2d.fillStyle = 'rgba(8, 20, 14, 0.5)';
          ctx2d.fillRect(cellX, cellY, cellW, cellW);
        }
      }
    }

    ctx2d.strokeStyle = '#18402c';
    ctx2d.lineWidth = 1;
    ctx2d.strokeRect(originX, originY, worldSize * scale, worldSize * scale);

    // Breadcrumbs remain invisible in the world; debug reveals fading cyan dots.
    for (const breadcrumb of ctx.breadcrumbs || []) {
      const alpha = Math.max(0,1-((ctx.time||0)-breadcrumb.time)/18);
      ctx2d.fillStyle='rgba(40,225,255,'+alpha+')';
      ctx2d.beginPath();ctx2d.arc(toX(breadcrumb.x),toY(breadcrumb.z),1.6,0,Math.PI*2);ctx2d.fill();
    }

    // 3. Stalker AI Path
    if (ctx?.enemy?.path && Array.isArray(ctx.enemy.path) && ctx.enemy.path.length > 0) {
      ctx2d.strokeStyle = 'rgba(255, 45, 65, 0.75)';
      ctx2d.lineWidth = 1.5;
      ctx2d.setLineDash([3, 2]);
      ctx2d.beginPath();
      for (let i = 0; i < ctx.enemy.path.length; i++) {
        const p = ctx.enemy.path[i];
        const px = toX(p.x);
        const py = toY(p.z !== undefined ? p.z : p.y);
        if (i === 0) ctx2d.moveTo(px, py);
        else ctx2d.lineTo(px, py);
      }
      ctx2d.stroke();
      ctx2d.setLineDash([]);
    }

    // 4. Stalker Search Circle
    if (ctx?.enemy) {
      const searchR = ctx.enemy.searchRadius || 0;
      const center = ctx.enemy.lastHeard || ctx.enemy.position;
      if (searchR > 0 && center) {
        const cx = toX(center.x);
        const cy = toY(center.z);
        const cr = searchR * scale;

        ctx2d.strokeStyle = 'rgba(255,175,20,' + (.4+.3*Math.sin((ctx.time||0)*3)) + ')';
        ctx2d.fillStyle = 'rgba(255, 175, 20, 0.08)';
        ctx2d.lineWidth = 1.5;
        ctx2d.setLineDash([4, 3]);
        ctx2d.beginPath();
        ctx2d.arc(cx, cy, Math.max(2, cr), 0, Math.PI * 2);
        ctx2d.fill();
        ctx2d.stroke();
        ctx2d.setLineDash([]);
      }
    }

    // 5. Sound Events
    if (ctx?.events && Array.isArray(ctx.events)) {
      const now = ctx.time || 0;
      for (const ev of ctx.events) {
        const age = now - (ev.time || 0);
        if (age >= 0 && age < 1.6) {
          const ex = toX(ev.x);
          const ey = toY(ev.z);
          const er = (age * 12 + (ev.db || 40) * 0.15) * scale;
          const alpha = Math.max(0, 1 - age / 1.6) * 0.7;

          ctx2d.strokeStyle = ev.db >= 80
            ? `rgba(255, 40, 50, ${alpha})`
            : ev.db >= 50
            ? `rgba(255, 180, 20, ${alpha})`
            : `rgba(0, 255, 150, ${alpha})`;
          ctx2d.lineWidth = 1;
          ctx2d.beginPath();
          ctx2d.arc(ex, ey, er, 0, Math.PI * 2);
          ctx2d.stroke();
        }
      }
    }

    // 6. Decoys Markers
    if (ctx?.decoys && Array.isArray(ctx.decoys)) {
      for (const d of ctx.decoys) {
        const dx = toX(d.x);
        const dy = toY(d.z);
        ctx2d.fillStyle = d.phase === 'alarm' ? '#ff2200' : '#ff9900';
        ctx2d.beginPath();
        ctx2d.arc(dx, dy, 3.5, 0, Math.PI * 2);
        ctx2d.fill();
      }
    }

    // 7. Objectives Markers
    if (ctx?.objectives?.items && Array.isArray(ctx.objectives.items)) {
      for (const item of ctx.objectives.items) {
        const ix = toX(item.x);
        const iy = toY(item.z);
        ctx2d.fillStyle = item.complete ? '#00ff88' : '#ffcc00';
        ctx2d.fillRect(ix - 3, iy - 3, 6, 6);
        ctx2d.strokeStyle = '#000000';
        ctx2d.lineWidth = 0.8;
        ctx2d.strokeRect(ix - 3, iy - 3, 6, 6);
      }
    }

    // 8. Elevator Exit Marker
    const elev = ctx?.objectives?._elevatorPos || this.maze?.elevatorPosition || this.maze?.spawn || { x: 31.5, z: 58.5 };
    const exX = toX(elev.x);
    const exY = toY(elev.z);
    ctx2d.fillStyle = ctx?.objectives?.elevatorOpen ? '#00ffff' : '#006688';
    ctx2d.fillRect(exX - 4, exY - 4, 8, 8);
    ctx2d.strokeStyle = '#ffffff';
    ctx2d.strokeRect(exX - 4, exY - 4, 8, 8);

    // 9. Vision Cone & Player
    if (ctx?.player?.position) {
      const px = toX(ctx.player.position.x);
      const py = toY(ctx.player.position.z);
      const yaw = ctx.player.yaw || 0;
      const heading = -yaw - Math.PI / 2;
      const coneR = 14 * scale;

      const grad = ctx2d.createRadialGradient(px, py, 1, px, py, coneR);
      grad.addColorStop(0, 'rgba(0, 255, 200, 0.45)');
      grad.addColorStop(1, 'rgba(0, 255, 200, 0.0)');

      ctx2d.fillStyle = grad;
      ctx2d.beginPath();
      ctx2d.moveTo(px, py);
      ctx2d.arc(px, py, coneR, heading - 0.45, heading + 0.45);
      ctx2d.closePath();
      ctx2d.fill();

      ctx2d.fillStyle = '#00ff88';
      ctx2d.beginPath();
      ctx2d.arc(px, py, 3.5, 0, Math.PI * 2);
      ctx2d.fill();
      ctx2d.strokeStyle = '#ffffff';
      ctx2d.lineWidth = 1;
      ctx2d.stroke();
    }

    // 10. Stalker Enemy Marker
    if (ctx?.enemy?.position) {
      const ex = toX(ctx.enemy.position.x);
      const ey = toY(ctx.enemy.position.z);

      ctx2d.fillStyle = '#ff1133';
      ctx2d.beginPath();
      ctx2d.moveTo(ex, ey - 5);
      ctx2d.lineTo(ex + 4, ey + 4);
      ctx2d.lineTo(ex - 4, ey + 4);
      ctx2d.closePath();
      ctx2d.fill();

      if (ctx.enemy.facing) {
        ctx2d.strokeStyle = '#ff1133';
        ctx2d.lineWidth = 1.5;
        ctx2d.beginPath();
        ctx2d.moveTo(ex, ey);
        ctx2d.lineTo(ex + ctx.enemy.facing.x * 10 * scale, ey + ctx.enemy.facing.z * 10 * scale);
        ctx2d.stroke();
      }
    }

    // 11. 3-Line Telemetry Overlay
    const p = ctx?.player || {};
    const e = ctx?.enemy || {};
    const obj = ctx?.objectives;

    const targetDist = e.target && e.position ? Math.hypot(e.target.x-e.position.x,e.target.z-e.position.z) : 0;
    const line1 = 'AI STATE: ' + String(e.state || 'PATROL').toUpperCase();
    const line2 = 'SEARCH RADIUS (R): ' + (e.searchRadius || 0).toFixed(1) + ' m | TARGET DIST: ' + targetDist.toFixed(1) + ' m';
    const line3 = 'PLAYER NOISE: ' + Math.round(p.noise || 0) + ' dB | TRAIL NODES: ' + (ctx.breadcrumbs?.length || 0);
    if (typeof document !== 'undefined') {
      const domTelem = document.getElementById('telemetry');
      if (domTelem) {
        domTelem.innerText = `${line1}\n${line2}\n${line3}`;
      }
    }
  }
}

// ============================================================================
// HUD
// ============================================================================

export class HUD {
  constructor() {
    this._cacheDOMElements();
  }

  _cacheDOMElements() {
    if (typeof document === 'undefined') {
      this.els = {};
      return;
    }
    this.els = {
      viewport: document.getElementById('viewport'),
      radar: document.getElementById('radar'),
      startButton: document.getElementById('start-button'),
      resumeButton: document.getElementById('resume-button'),
      menu: document.getElementById('menu'),
      pause: document.getElementById('pause'),
      bootError: document.getElementById('boot-error'),
      objectives: document.getElementById('objectives'),
      timestamp: document.getElementById('timestamp'),
      reticle: document.getElementById('reticle'),
      prompt: document.getElementById('prompt'),
      noiseFill: document.getElementById('noise-fill'),
      batteryFill: document.getElementById('battery-fill'),
      oxygenFill: document.getElementById('oxygen-fill'),
      decoyFill: document.getElementById('decoy-fill'),
      telemetry: document.getElementById('telemetry'),
      debug: document.getElementById('debug'),
      lensCrack: document.getElementById('lens-crack'),
      deathPrompt: document.getElementById('death-prompt'),
      victory: document.getElementById('victory'),
    };
  }

  /**
   * Minimal polished VHS headcam HUD update.
   */
  update(dt, ctx) {
    if (typeof document === 'undefined') return;
    if (!this.els || !this.els.timestamp) {
      this._cacheDOMElements();
    }
    if (!ctx) return;

    // Display boot/menu errors if any are logged
    if (this.els.bootError && this.els.bootError.textContent.trim().length > 0) {
      this.els.bootError.hidden = false;
    }

    const t = ctx.time || 0;
    const player = ctx.player || {};

    // 1. Clean VHS REC Timestamp
    if (this.els.timestamp) {
      const hrs = Math.floor(t / 3600);
      const mins = Math.floor((t % 3600) / 60);
      const secs = Math.floor(t % 60);
      const frames = Math.floor((t * 30) % 30);

      const hh = String(hrs).padStart(2, '0');
      const mm = String(mins).padStart(2, '0');
      const ss = String(secs).padStart(2, '0');
      const ff = String(frames).padStart(2, '0');

      const isBlink = Math.floor(t * 2) % 2 === 0;
      const dot = `<span class="rec-dot" style="opacity: ${isBlink ? 1 : 0.2}">●</span>`;
      this.els.timestamp.innerHTML = `${dot} REC ${hh}:${mm}:${ss}:${ff}`;
    }

    // 2. Vital Stats Meters
    if (this.els.noiseFill) {
      const noise = Math.min(100, Math.max(0, player.noise || 0));
      this.els.noiseFill.style.width = `${noise}%`;
      if (noise >= 75) {
        this.els.noiseFill.style.background = '#ff2233';
      } else if (noise >= 50) {
        this.els.noiseFill.style.background = '#ffaa00';
      } else {
        this.els.noiseFill.style.background = '#00ff88';
      }
    }

    if (this.els.batteryFill) {
      const bat = Math.min(100, Math.max(0, player.battery !== undefined ? player.battery : 100));
      this.els.batteryFill.style.width = `${bat}%`;
    }

    if (this.els.oxygenFill) {
      const o2 = Math.min(100, Math.max(0, player.o2 !== undefined ? player.o2 : 100));
      this.els.oxygenFill.style.width = `${o2}%`;
    }

    if (this.els.decoyFill) {
      const count = Math.min(2, Math.max(0, player.decoyCount !== undefined ? player.decoyCount : 2));
      this.els.decoyFill.style.width = `${(count / 2) * 100}%`;
    }

    // A single compact counter, never a per-device checklist.
    if (this.els.objectives && ctx.objectives) this.els.objectives.textContent = ctx.objectives.summary;

    // 4. Reticle & Interaction Progress Prompt
    if (this.els.prompt) {
      if (ctx.interact) {
        const pct = Math.min(100, Math.max(0, (ctx.interact.progress || 0) * 100));
        this.els.prompt.innerHTML = `
          <div class="prompt-badge">[E] ${ctx.interact.label}</div>
          <div class="prompt-bar-track">
            <div class="prompt-bar-fill" style="width: ${pct}%"></div>
          </div>
        `;
        if (this.els.reticle) {
          this.els.reticle.classList.add('reticle-active');
        }
      } else {
        this.els.prompt.innerHTML = '';
        if (this.els.reticle) {
          this.els.reticle.classList.remove('reticle-active');
        }
      }
    }

    // 5. Lens Cracks & Static on Death
    const isDead = ctx.state === 'dead';
    if (this.els.lensCrack) {
      this.els.lensCrack.hidden = !isDead;
    }
    if (this.els.deathPrompt) {
      this.els.deathPrompt.hidden = !isDead;
    }

    // 6. Victory Panel
    const isWon = ctx.state === 'won';
    if (this.els.victory) {
      this.els.victory.hidden = !isWon;
    }
  }
}
