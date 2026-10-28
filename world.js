import * as THREE from 'three';

/**
 * Tile type constants used by MazeGrid.
 * 0 = standard walkable corridor floor
 * 1 = solid reinforced concrete wall (also returned out-of-bounds)
 * 2 = freight elevator cabin (spawn and extraction)
 * 3 = dark alcove (silent hiding)
 * 4 = shattered glass hazard
 * 5 = objective station
 */
export const TILE = Object.freeze({
  FLOOR: 0,
  WALL: 1,
  GLASS: 4,
  OBJECTIVE: 5,
  ELEVATOR: 2,
  ALCOVE: 3,
});

/**
 * Hardcoded 20x20 interconnected sub-level industrial maze layout.
 * - Outer ring is sealed concrete (1), except (col=10, row=19) which houses the
 *   physical freight elevator bay at the south perimeter edge.
 * - Contains 9 objective nodes (5), 10 broken-glass choke zones (4),
 *   10 recessed stealth alcoves (3), and multiple interconnected loops.
 */
const RAW_MAZE_LAYOUT = [
  // Columns 0 through 19; south-edge freight lift is at column 10.
  [ 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1 ], // row 0
  [ 1, 5, 0, 0, 4, 0, 1, 3, 0, 0, 0, 0, 5, 1, 0, 0, 4, 0, 5, 1 ], // row 1
  [ 1, 0, 1, 1, 1, 0, 1, 1, 0, 1, 0, 1, 0, 1, 0, 1, 1, 1, 0, 1 ], // row 2
  [ 1, 0, 1, 3, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 3, 1, 0, 1 ], // row 3
  [ 1, 4, 1, 1, 1, 0, 1, 1, 4, 1, 1, 1, 0, 1, 1, 1, 0, 1, 4, 1 ], // row 4
  [ 1, 0, 0, 0, 5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5, 0, 0, 0, 0, 1 ], // row 5
  [ 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 1, 0, 1, 1, 0, 1, 1, 1, 0, 1 ], // row 6
  [ 1, 3, 1, 0, 0, 0, 1, 0, 0, 3, 1, 0, 1, 0, 0, 0, 4, 0, 0, 1 ], // row 7
  [ 1, 1, 1, 0, 1, 4, 1, 1, 0, 1, 1, 0, 1, 0, 1, 1, 1, 1, 0, 1 ], // row 8
  [ 1, 5, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 3, 0, 0, 0, 1 ], // row 9
  [ 1, 0, 1, 1, 1, 0, 1, 1, 0, 1, 1, 4, 1, 0, 1, 1, 0, 1, 5, 1 ], // row 10
  [ 1, 0, 0, 4, 0, 0, 1, 3, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1 ], // row 11
  [ 1, 1, 0, 1, 1, 0, 1, 1, 1, 0, 1, 0, 1, 1, 4, 1, 0, 1, 0, 1 ], // row 12
  [ 1, 3, 0, 1, 5, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 3, 1 ], // row 13
  [ 1, 1, 0, 1, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 0, 1, 1, 1, 0, 1 ], // row 14
  [ 1, 0, 0, 0, 4, 0, 0, 1, 3, 0, 0, 0, 0, 1, 0, 0, 5, 0, 0, 1 ], // row 15
  [ 1, 0, 1, 1, 1, 1, 0, 1, 1, 1, 0, 1, 1, 1, 0, 1, 1, 1, 0, 1 ], // row 16
  [ 1, 0, 0, 3, 1, 0, 0, 0, 4, 0, 0, 0, 0, 0, 0, 1, 3, 0, 0, 1 ], // row 17
  [ 1, 1, 1, 1, 1, 0, 1, 1, 1, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1, 1 ], // row 18
  [ 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1 ], // row 19 (South edge elevator at col 10)
];

/**
 * Deterministic pseudo-random helper for repeatable procedural textures & prop placement.
 */
function mulberry32(seed) {
  let t = seed >>> 0;
  return function rand() {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * MazeGrid manages the 20x20 spatial grid, coordinate transforms, BFS pathfinding,
 * continuous ray/DDA line-of-sight queries, and circle-vs-AABB sliding collision.
 */
export class MazeGrid {
  static TILES = TILE;

  constructor() {
    this.size = 20;
    this.cellSize = 3;
    this.wallHeight = 3.2;
    this.grid = RAW_MAZE_LAYOUT.map((row) => row.slice());

    this.objectiveNodes = [];
    this.glassCells = [];
    this.alcoveCells = [];
    this.walkableCells = [];
    this.elevatorCell = { col: 10, row: 19 };

    const objectiveTypes = [
      'breaker',
      'terminal',
      'valve',
      'signal',
      'tape',
      'breaker',
      'terminal',
      'signal',
      'valve',
    ];

    for (let row = 0; row < this.size; row++) {
      for (let col = 0; col < this.size; col++) {
        const tile = this.grid[row][col];
        if (tile !== TILE.WALL) {
          const worldPos = this.cellToWorld(col, row);
          this.walkableCells.push({ col, row, x: worldPos.x, z: worldPos.z, tile });

          if (tile === TILE.OBJECTIVE) {
            const idx = this.objectiveNodes.length;
            this.objectiveNodes.push({
              x: worldPos.x,
              z: worldPos.z,
              col,
              row,
              id: `obj-${idx + 1}`,
              type: objectiveTypes[idx % objectiveTypes.length],
            });
          } else if (tile === TILE.GLASS) {
            this.glassCells.push({ col, row, x: worldPos.x, z: worldPos.z });
          } else if (tile === TILE.ALCOVE) {
            this.alcoveCells.push({ col, row, x: worldPos.x, z: worldPos.z });
          } else if (tile === TILE.ELEVATOR) {
            this.elevatorCell = { col, row };
          }
        }
      }
    }

    // Player spawns inside the physical South-perimeter freight elevator facing -Z (North into corridor)
    this.spawn = this.cellToWorld(this.elevatorCell.col, this.elevatorCell.row);
    this.elevatorPosition = { ...this.spawn };

    // Stalker AI spawns deep in the northern sector far from the freight elevator
    this.enemySpawn = this.cellToWorld(10, 1);
  }

  /**
   * Converts grid (col, row) indices to world-space cell center coordinates in meters.
   */
  cellToWorld(col, row) {
    return {
      x: (col + 0.5) * this.cellSize,
      z: (row + 0.5) * this.cellSize,
    };
  }

  /**
   * Converts world-space (x, z) coordinates in meters to grid { col, row } indices.
   */
  worldToCell(x, z) {
    return {
      col: Math.floor(x / this.cellSize),
      row: Math.floor(z / this.cellSize),
    };
  }

  /**
   * Returns true if the specified grid cell (col, row) is within bounds and not a solid wall.
   */
  isWalkable(col, row) {
    if (col < 0 || col >= this.size || row < 0 || row >= this.size) {
      return false;
    }
    return this.grid[row][col] !== TILE.WALL;
  }

  /**
   * Returns the tile integer at world coordinates (x, z), or 1 (WALL) if out-of-bounds.
   */
  cellAt(x, z) {
    const { col, row } = this.worldToCell(x, z);
    if (col < 0 || col >= this.size || row < 0 || row >= this.size) {
      return TILE.WALL;
    }
    return this.grid[row][col];
  }

  /**
   * Direct grid lookup by cell indices (col, row), returning 1 (WALL) out-of-bounds.
   */
  tileAtCell(col, row) {
    if (col < 0 || col >= this.size || row < 0 || row >= this.size) {
      return TILE.WALL;
    }
    return this.grid[row][col];
  }

  /**
   * Convenience helpers for querying special floor tile semantics at world (x, z).
   */
  isGlass(x, z) {
    return this.cellAt(x, z) === TILE.GLASS;
  }

  isAlcove(x, z) {
    return this.cellAt(x, z) === TILE.ALCOVE;
  }

  isElevator(x, z) {
    return this.cellAt(x, z) === TILE.ELEVATOR;
  }

  /**
   * Computes a shortest-path sequence of world-space cell centers from `from` to `to`
   * using 4-connected Breadth-First Search (BFS). Returns [] if unreachable.
   */
  pathfind(from, to) {
    if (!from || !to) return [];

    const startCell =
      typeof from.x === 'number' && typeof from.z === 'number'
        ? this.worldToCell(from.x, from.z)
        : { col: from.col | 0, row: from.row | 0 };

    const goalCell =
      typeof to.x === 'number' && typeof to.z === 'number'
        ? this.worldToCell(to.x, to.z)
        : { col: to.col | 0, row: to.row | 0 };

    // If start or goal slightly grazes a wall boundary, snap to nearest walkable neighbor
    const start = this._resolveNearestWalkableCell(startCell.col, startCell.row);
    const goal = this._resolveNearestWalkableCell(goalCell.col, goalCell.row);
    if (!start || !goal) return [];

    if (start.col === goal.col && start.row === goal.row) {
      return [this.cellToWorld(goal.col, goal.row)];
    }

    const total = this.size * this.size;
    const visited = new Uint8Array(total);
    const parent = new Int16Array(total).fill(-1);
    const queue = new Int16Array(total);

    const startIdx = start.row * this.size + start.col;
    const goalIdx = goal.row * this.size + goal.col;

    let head = 0;
    let tail = 0;
    queue[tail++] = startIdx;
    visited[startIdx] = 1;

    const dirs = [
      [0, -1],
      [1, 0],
      [0, 1],
      [-1, 0],
    ];

    let found = false;
    while (head < tail) {
      const curr = queue[head++];
      if (curr === goalIdx) {
        found = true;
        break;
      }
      const cRow = (curr / this.size) | 0;
      const cCol = curr % this.size;

      for (let i = 0; i < 4; i++) {
        const nCol = cCol + dirs[i][0];
        const nRow = cRow + dirs[i][1];
        if (!this.isWalkable(nCol, nRow)) continue;
        const nIdx = nRow * this.size + nCol;
        if (visited[nIdx]) continue;
        visited[nIdx] = 1;
        parent[nIdx] = curr;
        queue[tail++] = nIdx;
      }
    }

    if (!found) return [];

    const reversed = [];
    let trace = goalIdx;
    while (trace !== -1 && trace !== startIdx) {
      const r = (trace / this.size) | 0;
      const c = trace % this.size;
      reversed.push(this.cellToWorld(c, r));
      trace = parent[trace];
    }
    reversed.reverse();
    return reversed;
  }

  _resolveNearestWalkableCell(col, row) {
    if (this.isWalkable(col, row)) return { col, row };
    const offsets = [
      [0, -1],
      [1, 0],
      [0, 1],
      [-1, 0],
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ];
    for (let i = 0; i < offsets.length; i++) {
      const nc = col + offsets[i][0];
      const nr = row + offsets[i][1];
      if (this.isWalkable(nc, nr)) return { col: nc, row: nr };
    }
    return null;
  }

  /**
   * Checks unobstructed line of sight between world positions `from` and `to` ({x, z}).
   * Uses exact supercover DDA ray traversal so wall corners
   * cannot be penetrated.
   */
  lineOfSight(from, to) {
    if (!from || !to || this.cellAt(from.x,from.z)===TILE.WALL || this.cellAt(to.x,to.z)===TILE.WALL) return false;
    const deltaX=to.x-from.x,deltaZ=to.z-from.z;
    if (this.elevatorBlocked && Math.abs(deltaZ)>1e-8) {
      const crossing=(this.spawn.z-1.5-from.z)/deltaZ;
      if(crossing>0 && crossing<1 && Math.abs(from.x+deltaX*crossing-this.spawn.x)<1.5)return false;
    }
    let {col,row}=this.worldToCell(from.x,from.z);
    const destination=this.worldToCell(to.x,to.z),size=this.cellSize;
    const stepX=Math.sign(deltaX),stepZ=Math.sign(deltaZ);
    const strideX=stepX?size/Math.abs(deltaX):Infinity;
    const strideZ=stepZ?size/Math.abs(deltaZ):Infinity;
    let nextX=stepX?((stepX>0?(col+1)*size:col*size)-from.x)/deltaX:Infinity;
    let nextZ=stepZ?((stepZ>0?(row+1)*size:row*size)-from.z)/deltaZ:Infinity;
    // Supercover DDA visits every crossed cell, including both sides of a corner.
    for(let count=0;count<this.size*this.size;count++){
      if(col===destination.col && row===destination.row)return true;
      if(Math.abs(nextX-nextZ)<1e-10){
        if(!this.isWalkable(col+stepX,row)||!this.isWalkable(col,row+stepZ))return false;
        col+=stepX;row+=stepZ;nextX+=strideX;nextZ+=strideZ;
      }else if(nextX<nextZ){col+=stepX;nextX+=strideX;}
      else{row+=stepZ;nextZ+=strideZ;}
      if(!this.isWalkable(col,row))return false;
    }
    return false;
  }

  /**
   * Moves a circular collider of given `radius` from `position` by delta `(dx, dz)`
   * with sub-stepping and smooth circle-vs-AABB wall sliding.
   * Returns a new resolved `{ x, z }` object.
   */
  moveCircle(position, dx, dz, radius = 0.42) {
    const safeRadius = Math.max(0.05, Math.min(radius, this.cellSize * 0.48));
    let x = position.x;
    let z = position.z;

    const totalDist = Math.hypot(dx, dz);
    const maxStep = Math.max(0.05, safeRadius * 0.45);
    const steps = Math.max(1, Math.ceil(totalDist / maxStep));
    const stepX = dx / steps;
    const stepZ = dz / steps;

    for (let s = 0; s < steps; s++) {
      x += stepX;
      const afterX = this._resolveCircleWalls(x, z, safeRadius);
      x = afterX.x;
      z = afterX.z;

      z += stepZ;
      const afterZ = this._resolveCircleWalls(x, z, safeRadius);
      x = afterZ.x;
      z = afterZ.z;
      if (this.elevatorBlocked && Math.abs(x - this.spawn.x) < 1.5 + safeRadius) {
        const gateZ = this.spawn.z - 1.5;
        if (Math.abs(z - gateZ) < safeRadius + .1 || (position.z < gateZ && z >= gateZ)) {
          z = position.z < gateZ ? gateZ - safeRadius - .1 : gateZ + safeRadius + .1;
        }
      }
    }

    return { x, z };
  }

  /**
   * Iteratively resolves penetration between a circle at (x, z) and all nearby solid wall AABBs.
   */
  _resolveCircleWalls(x, z, radius) {
    let cx = x;
    let cz = z;
    const cs = this.cellSize;

    // 3 relaxation passes guarantee clean resolution in tight concave corners
    for (let pass = 0; pass < 3; pass++) {
      const centerCol = Math.floor(cx / cs);
      const centerRow = Math.floor(cz / cs);

      for (let r = centerRow - 1; r <= centerRow + 1; r++) {
        for (let c = centerCol - 1; c <= centerCol + 1; c++) {
          if (this.isWalkable(c, r)) continue;

          const minX = c * cs;
          const maxX = (c + 1) * cs;
          const minZ = r * cs;
          const maxZ = (r + 1) * cs;

          const closestX = Math.max(minX, Math.min(cx, maxX));
          const closestZ = Math.max(minZ, Math.min(cz, maxZ));

          const vx = cx - closestX;
          const vz = cz - closestZ;
          const distSq = vx * vx + vz * vz;

          if (distSq < radius * radius) {
            if (distSq > 1e-8) {
              const dist = Math.sqrt(distSq);
              const overlap = radius - dist;
              cx += (vx / dist) * overlap;
              cz += (vz / dist) * overlap;
            } else {
              // Circle center is inside the wall AABB: push out along shallowest axis
              const leftPen = cx - minX + radius;
              const rightPen = maxX - cx + radius;
              const topPen = cz - minZ + radius;
              const bottomPen = maxZ - cz + radius;
              const minPen = Math.min(leftPen, rightPen, topPen, bottomPen);

              if (minPen === leftPen && this.isWalkable(c - 1, r)) {
                cx = minX - radius;
              } else if (minPen === rightPen && this.isWalkable(c + 1, r)) {
                cx = maxX + radius;
              } else if (minPen === topPen && this.isWalkable(c, r - 1)) {
                cz = minZ - radius;
              } else {
                cz = maxZ + radius;
              }
            }
          }
        }
      }
    }

    return { x: cx, z: cz };
  }

  /**
   * Returns a random walkable cell center `{ x, z }` in world coordinates.
   */
  randomWalkable() {
    if (this.walkableCells.length === 0) {
      return { x: this.spawn.x, z: this.spawn.z };
    }
    // Exclude the elevator cabin itself from random patrol targets when possible
    const pool = this.walkableCells.filter((cell) => cell.tile !== TILE.ELEVATOR);
    const list = pool.length > 0 ? pool : this.walkableCells;
    const pick = list[Math.floor(Math.random() * list.length)];
    return { x: pick.x, z: pick.z };
  }
}

/**
 * Environment constructs and animates the 3D VHS brutalist industrial maze:
 * - Procedural canvas textures (weathered concrete, rusted iron, floor grime, hazard stripes, signage)
 * - Instanced walls, corner columns, baseboards, ceiling conduits, steam pipes, vents, puddles, glass
 * - Strictly <= 10 dynamic lights with VHS flicker and emergency beacon rotation
 * - Physical walkable freight elevator cabin at South perimeter with moving doors
 */
export class Environment {
  constructor(scene, maze) {
    this.scene = scene;
    this.maze = maze;
    this.root = new THREE.Group();
    this.root.name = 'MazeEnvironment';
    this.scene.add(this.root);

    this.elevatorOpen = false;
    this.elevatorDoorProgress = 1.0; // Starts open so player spawning inside elevator can exit freely
    this.spawnGraceTimer = 0;
    this.playerExitedSpawnOnce = false;

    this.flickerLights = [];
    this.elevatorDoorLeft = null;
    this.elevatorDoorRight = null;
    this.elevatorGate = null;
    this.elevatorBeaconLight = null;
    this.elevatorBeaconMesh = null;
    this.elevatorStatusMat = null;
    this.dripParticles = null;
    this.dripData = [];

    this._configureAtmosphere();
    this.textures = this._createProceduralTextures();
    this.materials = this._createMaterials(this.textures);

    this._buildFloorAndCeiling();
    this._buildInstancedWallsAndTrim();
    this._buildCorridorDetails();
    this._buildSpecialZones();
    this._buildFreightElevator();
    this._buildDynamicLighting();
    this._buildLeakingDrips();
  }

  /**
   * Sets whether the freight elevator extraction doors should be open.
   */
  setElevator(open) {
    this.elevatorOpen = Boolean(open);
  }

  /**
   * Updates flickering fluorescent lights, emergency elevator beacon, moving elevator doors,
   * and ceiling water leak drips.
   */
  update(dt, ctx) {
    const safeDt = Math.min(Math.max(dt || 0.016, 0.001), 0.1);
    const time = (ctx && typeof ctx.time === 'number') ? ctx.time : (this.spawnGraceTimer + safeDt);
    this.spawnGraceTimer += safeDt;

    if (ctx && ctx.objectives && typeof ctx.objectives.elevatorOpen === 'boolean') {
      this.elevatorOpen = ctx.objectives.elevatorOpen;
    }

    // Ensure player spawning inside the freight elevator can always walk out into the maze
    let playerInsideElevator = false;
    const playerPos = ctx?.player?.position;
    if (playerPos) {
      const elevX = this.maze.spawn.x;
      const elevZ = this.maze.spawn.z;
      const inCabin =
        Math.abs(playerPos.x - elevX) < this.maze.cellSize * 0.65 &&
        playerPos.z > elevZ - this.maze.cellSize * 0.7;
      if (inCabin) {
        playerInsideElevator = true;
      } else if (playerPos.z < elevZ - this.maze.cellSize * 0.85) {
        this.playerExitedSpawnOnce = true;
      }
    }

    const shouldHoldOpenForSpawn = !this.playerExitedSpawnOnce && this.spawnGraceTimer < 12;
    const targetOpen = (this.elevatorOpen || playerInsideElevator || shouldHoldOpenForSpawn) ? 1.0 : 0.0;
    const doorSpeed = 0.85;
    if (this.elevatorDoorProgress < targetOpen) {
      this.elevatorDoorProgress = Math.min(targetOpen, this.elevatorDoorProgress + safeDt * doorSpeed);
    } else if (this.elevatorDoorProgress > targetOpen) {
      this.elevatorDoorProgress = Math.max(targetOpen, this.elevatorDoorProgress - safeDt * doorSpeed);
    }

    // Smooth ease for heavy industrial doors
    const ease = this.elevatorDoorProgress * this.elevatorDoorProgress * (3 - 2 * this.elevatorDoorProgress);
    if (this.elevatorDoorLeft && this.elevatorDoorRight) {
      const slideOffset = ease * 1.12;
      this.elevatorDoorLeft.position.x = -0.68 - slideOffset;
      this.elevatorDoorRight.position.x = 0.68 + slideOffset;
    }
    if (this.elevatorGate) {
      this.elevatorGate.position.y = 1.45 + ease * 1.42;
    }

    // Update elevator status indicator & beacon pulse
    if (this.elevatorStatusMat) {
      if (this.elevatorOpen) {
        this.elevatorStatusMat.color.setHex(0x33ff66);
        this.elevatorStatusMat.emissive.setHex(0x19aa44);
      } else {
        this.elevatorStatusMat.color.setHex(0xff3322);
        this.elevatorStatusMat.emissive.setHex(0xaa1810);
      }
    }

    if (this.elevatorBeaconLight) {
      const pulse = 0.55 + 0.45 * Math.sin(time * (this.elevatorOpen ? 7.5 : 2.8));
      this.elevatorBeaconLight.intensity = (this.elevatorOpen ? 2.4 : 1.15) * pulse;
      if (this.elevatorBeaconMesh) {
        this.elevatorBeaconMesh.rotation.y = time * (this.elevatorOpen ? 5.0 : 1.8);
      }
    }

    // Update flickering corridor fluorescent point lights
    for (let i = 0; i < this.flickerLights.length; i++) {
      const item = this.flickerLights[i];
      const wave1 = Math.sin(time * item.speedA + item.phase);
      const wave2 = Math.sin(time * item.speedB + item.phase * 2.3);
      const sputter = (wave1 * wave2 > 0.72) ? 0.25 : 1.0;
      const subtleHum = 0.92 + 0.08 * Math.sin(time * 19.0 + i);
      item.light.intensity = item.baseIntensity * sputter * subtleHum;
    }

    // Animate ceiling water leak droplets
    if (this.dripParticles && this.dripData.length > 0) {
      const posAttr = this.dripParticles.geometry.attributes.position;
      for (let i = 0; i < this.dripData.length; i++) {
        const d = this.dripData[i];
        d.y -= d.speed * safeDt;
        if (d.y < 0.04) {
          d.y = this.maze.wallHeight - 0.15;
        }
        posAttr.setXYZ(i, d.x, d.y, d.z);
      }
      posAttr.needsUpdate = true;
    }
  }

  _configureAtmosphere() {
    if (!this.scene.background) {
      this.scene.background = new THREE.Color(0x040607);
    }
    this.scene.fog = new THREE.FogExp2(0x050708, 0.095);
  }

  /**
   * Generates detailed procedural canvas textures for concrete walls, floors, ceilings,
   * rusted steel pipes, hazard stripes, grates, and freight elevator doors.
   */
  _createProceduralTextures() {
    const makeCanvas = (w, h) => {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      return canvas;
    };

    // 1. Concrete Wall Diffuse + Bump Texture
    const wallCanvas = makeCanvas(512, 512);
    const wctx = wallCanvas.getContext('2d');
    const randW = mulberry32(104729);

    wctx.fillStyle = '#383c3a';
    wctx.fillRect(0, 0, 512, 512);

    // Subtle aggregate mottled noise
    for (let i = 0; i < 9000; i++) {
      const x = (randW() * 512) | 0;
      const y = (randW() * 512) | 0;
      const s = 1 + ((randW() * 3) | 0);
      const v = 42 + ((randW() * 34) | 0);
      wctx.fillStyle = `rgb(${v},${v + 2},${v})`;
      wctx.fillRect(x, y, s, s);
    }

    // Formwork horizontal pour lines & panel joints
    wctx.strokeStyle = 'rgba(18, 20, 19, 0.65)';
    wctx.lineWidth = 2;
    for (let y = 64; y < 512; y += 64) {
      wctx.beginPath();
      wctx.moveTo(0, y);
      wctx.lineTo(512, y);
      wctx.stroke();
    }
    for (let x = 128; x < 512; x += 128) {
      wctx.beginPath();
      wctx.moveTo(x, 0);
      wctx.lineTo(x, 512);
      wctx.stroke();
    }

    // Tie-rod form holes
    for (let y = 32; y < 512; y += 64) {
      for (let x = 64; x < 512; x += 128) {
        wctx.fillStyle = '#181a19';
        wctx.beginPath();
        wctx.arc(x, y, 4, 0, Math.PI * 2);
        wctx.fill();
        wctx.fillStyle = 'rgba(75, 42, 24, 0.32)';
        wctx.fillRect(x - 2, y + 3, 4, 24 + randW() * 28);
      }
    }

    // Damp mildew & rust streaks from ceiling and rising damp at base
    const topGrad = wctx.createLinearGradient(0, 0, 0, 110);
    topGrad.addColorStop(0, 'rgba(12, 16, 14, 0.78)');
    topGrad.addColorStop(1, 'rgba(12, 16, 14, 0.0)');
    wctx.fillStyle = topGrad;
    wctx.fillRect(0, 0, 512, 110);

    const botGrad = wctx.createLinearGradient(0, 380, 0, 512);
    botGrad.addColorStop(0, 'rgba(15, 18, 15, 0.0)');
    botGrad.addColorStop(1, 'rgba(10, 12, 10, 0.88)');
    wctx.fillStyle = botGrad;
    wctx.fillRect(0, 380, 512, 132);

    // Water seepage vertical stains
    for (let i = 0; i < 28; i++) {
      const sx = randW() * 512;
      const sw = 4 + randW() * 14;
      const sh = 90 + randW() * 260;
      const g = wctx.createLinearGradient(0, 0, 0, sh);
      g.addColorStop(0, 'rgba(20, 26, 20, 0.45)');
      g.addColorStop(1, 'rgba(20, 26, 20, 0)');
      wctx.fillStyle = g;
      wctx.fillRect(sx, 0, sw, sh);
    }

    // Hairline cracks
    wctx.strokeStyle = 'rgba(14, 15, 14, 0.7)';
    wctx.lineWidth = 1.2;
    for (let c = 0; c < 10; c++) {
      let cx = randW() * 512;
      let cy = randW() * 512;
      wctx.beginPath();
      wctx.moveTo(cx, cy);
      for (let s = 0; s < 12; s++) {
        cx += (randW() - 0.5) * 26;
        cy += randW() * 22;
        wctx.lineTo(cx, cy);
      }
      wctx.stroke();
    }

    // Faded industrial stencil band
    wctx.fillStyle = 'rgba(82, 68, 32, 0.35)';
    wctx.fillRect(0, 296, 512, 16);

    const wallTex = new THREE.CanvasTexture(wallCanvas);
    wallTex.wrapS = THREE.RepeatWrapping;
    wallTex.wrapT = THREE.RepeatWrapping;
    wallTex.colorSpace = THREE.SRGBColorSpace;

    const wallBump = new THREE.CanvasTexture(wallCanvas);
    wallBump.wrapS = THREE.RepeatWrapping;
    wallBump.wrapT = THREE.RepeatWrapping;

    // 2. Concrete Floor Texture
    const floorCanvas = makeCanvas(512, 512);
    const fctx = floorCanvas.getContext('2d');
    const randF = mulberry32(223391);

    fctx.fillStyle = '#252827';
    fctx.fillRect(0, 0, 512, 512);

    for (let i = 0; i < 8000; i++) {
      const x = (randF() * 512) | 0;
      const y = (randF() * 512) | 0;
      const v = 26 + ((randF() * 28) | 0);
      fctx.fillStyle = `rgb(${v},${v + 1},${v})`;
      fctx.fillRect(x, y, 2, 2);
    }

    // Expansion joints grid
    fctx.strokeStyle = 'rgba(10, 12, 12, 0.8)';
    fctx.lineWidth = 3;
    for (let p = 0; p <= 512; p += 128) {
      fctx.beginPath();
      fctx.moveTo(p, 0);
      fctx.lineTo(p, 512);
      fctx.stroke();
      fctx.beginPath();
      fctx.moveTo(0, p);
      fctx.lineTo(512, p);
      fctx.stroke();
    }

    // Oil & grime blotches
    for (let i = 0; i < 18; i++) {
      const gx = randF() * 512;
      const gy = randF() * 512;
      const gr = 18 + randF() * 55;
      const rad = fctx.createRadialGradient(gx, gy, 2, gx, gy, gr);
      rad.addColorStop(0, 'rgba(12, 14, 11, 0.55)');
      rad.addColorStop(1, 'rgba(12, 14, 11, 0)');
      fctx.fillStyle = rad;
      fctx.beginPath();
      fctx.arc(gx, gy, gr, 0, Math.PI * 2);
      fctx.fill();
    }

    const floorTex = new THREE.CanvasTexture(floorCanvas);
    floorTex.wrapS = THREE.RepeatWrapping;
    floorTex.wrapT = THREE.RepeatWrapping;
    floorTex.repeat.set(20, 20);
    floorTex.colorSpace = THREE.SRGBColorSpace;

    const floorBump = new THREE.CanvasTexture(floorCanvas);
    floorBump.wrapS = THREE.RepeatWrapping;
    floorBump.wrapT = THREE.RepeatWrapping;
    floorBump.repeat.set(20, 20);

    // 3. Ceiling Ribbed Concrete Texture
    const ceilCanvas = makeCanvas(256, 256);
    const cctx = ceilCanvas.getContext('2d');
    cctx.fillStyle = '#181a1b';
    cctx.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 32) {
      cctx.fillStyle = '#111314';
      cctx.fillRect(0, y, 256, 8);
      cctx.fillStyle = '#222526';
      cctx.fillRect(0, y + 8, 256, 3);
    }
    const ceilTex = new THREE.CanvasTexture(ceilCanvas);
    ceilTex.wrapS = THREE.RepeatWrapping;
    ceilTex.wrapT = THREE.RepeatWrapping;
    ceilTex.repeat.set(20, 20);
    ceilTex.colorSpace = THREE.SRGBColorSpace;

    // 4. Rusted Industrial Metal Texture
    const rustCanvas = makeCanvas(256, 256);
    const rctx = rustCanvas.getContext('2d');
    const randR = mulberry32(991123);
    rctx.fillStyle = '#3a2d27';
    rctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 3500; i++) {
      const rx = (randR() * 256) | 0;
      const ry = (randR() * 256) | 0;
      const pick = randR();
      rctx.fillStyle =
        pick < 0.35 ? '#5c331e' : pick < 0.7 ? '#2c2f30' : '#703d22';
      rctx.fillRect(rx, ry, 3, 2);
    }
    // Rivet lines
    rctx.fillStyle = '#1b1817';
    for (let x = 16; x < 256; x += 32) {
      rctx.beginPath();
      rctx.arc(x, 16, 3, 0, Math.PI * 2);
      rctx.arc(x, 240, 3, 0, Math.PI * 2);
      rctx.fill();
    }
    const rustTex = new THREE.CanvasTexture(rustCanvas);
    rustTex.wrapS = THREE.RepeatWrapping;
    rustTex.wrapT = THREE.RepeatWrapping;
    rustTex.colorSpace = THREE.SRGBColorSpace;

    // 5. Hazard Yellow/Black Caution Stripe Texture
    const hazardCanvas = makeCanvas(256, 256);
    const hctx = hazardCanvas.getContext('2d');
    hctx.fillStyle = '#b88c1a';
    hctx.fillRect(0, 0, 256, 256);
    hctx.fillStyle = '#181816';
    for (let i = -256; i < 512; i += 48) {
      hctx.beginPath();
      hctx.moveTo(i, 0);
      hctx.lineTo(i + 24, 0);
      hctx.lineTo(i - 232, 256);
      hctx.lineTo(i - 256, 256);
      hctx.closePath();
      hctx.fill();
    }
    // Weathering scuffs over hazard paint
    for (let i = 0; i < 900; i++) {
      hctx.fillStyle = 'rgba(30, 28, 24, 0.35)';
      hctx.fillRect((randR() * 256) | 0, (randR() * 256) | 0, 3, 3);
    }
    const hazardTex = new THREE.CanvasTexture(hazardCanvas);
    hazardTex.wrapS = THREE.RepeatWrapping;
    hazardTex.wrapT = THREE.RepeatWrapping;
    hazardTex.colorSpace = THREE.SRGBColorSpace;

    // 6. Freight Elevator Corrugated Door Texture
    const doorCanvas = makeCanvas(256, 512);
    const dctx = doorCanvas.getContext('2d');
    dctx.fillStyle = '#33383b';
    dctx.fillRect(0, 0, 256, 512);
    for (let y = 0; y < 512; y += 16) {
      dctx.fillStyle = '#232729';
      dctx.fillRect(0, y, 256, 6);
      dctx.fillStyle = '#43494d';
      dctx.fillRect(0, y + 6, 256, 3);
    }
    // Warning stencil box
    dctx.fillStyle = 'rgba(20, 22, 22, 0.85)';
    dctx.fillRect(28, 160, 200, 76);
    dctx.strokeStyle = '#c59b27';
    dctx.lineWidth = 3;
    dctx.strokeRect(28, 160, 200, 76);
    dctx.fillStyle = '#d8aa2e';
    dctx.font = 'bold 20px monospace';
    dctx.textAlign = 'center';
    dctx.fillText('FREIGHT BAY 04', 128, 192);
    dctx.font = '14px monospace';
    dctx.fillText('AUTHORIZED EXIT ONLY', 128, 218);

    const doorTex = new THREE.CanvasTexture(doorCanvas);
    doorTex.colorSpace = THREE.SRGBColorSpace;

    // 7. Floor Drainage Grate Texture
    const grateCanvas = makeCanvas(128, 128);
    const gctx = grateCanvas.getContext('2d');
    gctx.fillStyle = '#080909';
    gctx.fillRect(0, 0, 128, 128);
    gctx.strokeStyle = '#404547';
    gctx.lineWidth = 6;
    gctx.strokeRect(4, 4, 120, 120);
    gctx.lineWidth = 4;
    for (let x = 18; x < 116; x += 14) {
      gctx.beginPath();
      gctx.moveTo(x, 8);
      gctx.lineTo(x, 120);
      gctx.stroke();
    }
    gctx.beginPath();
    gctx.moveTo(6, 64);
    gctx.lineTo(122, 64);
    gctx.stroke();
    const grateTex = new THREE.CanvasTexture(grateCanvas);
    grateTex.colorSpace = THREE.SRGBColorSpace;

    return {
      wallTex,
      wallBump,
      floorTex,
      floorBump,
      ceilTex,
      rustTex,
      hazardTex,
      doorTex,
      grateTex,
    };
  }

  _createMaterials(tex) {
    return {
      wall: new THREE.MeshStandardMaterial({
        map: tex.wallTex,
        bumpMap: tex.wallBump,
        bumpScale: 0.035,
        roughness: 0.88,
        metalness: 0.08,
      }),
      pillar: new THREE.MeshStandardMaterial({
        map: tex.wallTex,
        bumpMap: tex.wallBump,
        bumpScale: 0.04,
        color: 0x8c928e,
        roughness: 0.85,
        metalness: 0.12,
      }),
      floor: new THREE.MeshStandardMaterial({
        map: tex.floorTex,
        bumpMap: tex.floorBump,
        bumpScale: 0.025,
        roughness: 0.82,
        metalness: 0.1,
      }),
      ceiling: new THREE.MeshStandardMaterial({
        map: tex.ceilTex,
        roughness: 0.92,
        metalness: 0.08,
      }),
      rustMetal: new THREE.MeshStandardMaterial({
        map: tex.rustTex,
        roughness: 0.65,
        metalness: 0.62,
      }),
      darkSteel: new THREE.MeshStandardMaterial({
        color: 0x262b2e,
        roughness: 0.5,
        metalness: 0.75,
      }),
      hazard: new THREE.MeshStandardMaterial({
        map: tex.hazardTex,
        roughness: 0.6,
        metalness: 0.3,
      }),
      elevatorDoor: new THREE.MeshStandardMaterial({
        map: tex.doorTex,
        roughness: 0.55,
        metalness: 0.68,
      }),
      grate: new THREE.MeshStandardMaterial({
        map: tex.grateTex,
        roughness: 0.5,
        metalness: 0.75,
      }),
      puddle: new THREE.MeshStandardMaterial({
        color: 0x0b1214,
        roughness: 0.06,
        metalness: 0.88,
        transparent: true,
        opacity: 0.78,
      }),
      glassShard: new THREE.MeshStandardMaterial({
        color: 0xaad8e6,
        emissive: 0x162b33,
        emissiveIntensity: 0.35,
        roughness: 0.12,
        metalness: 0.9,
        transparent: true,
        opacity: 0.72,
      }),
      fluorescentTube: new THREE.MeshStandardMaterial({
        color: 0xd8f4ea,
        emissive: 0x8cdbc2,
        emissiveIntensity: 1.65,
        roughness: 0.2,
      }),
      amberLamp: new THREE.MeshStandardMaterial({
        color: 0xffaa33,
        emissive: 0xff6600,
        emissiveIntensity: 2.0,
        roughness: 0.2,
      }),
      alcoveTrim: new THREE.MeshStandardMaterial({
        color: 0x171d1f,
        roughness: 0.75,
        metalness: 0.45,
      }),
    };
  }

  _buildFloorAndCeiling() {
    const worldSpan = this.maze.size * this.maze.cellSize;
    const center = worldSpan * 0.5;

    const floorGeo = new THREE.PlaneGeometry(worldSpan, worldSpan);
    const floorMesh = new THREE.Mesh(floorGeo, this.materials.floor);
    floorMesh.rotation.x = -Math.PI * 0.5;
    floorMesh.position.set(center, 0, center);
    floorMesh.receiveShadow = true;
    this.root.add(floorMesh);

    const ceilGeo = new THREE.PlaneGeometry(worldSpan, worldSpan);
    const ceilMesh = new THREE.Mesh(ceilGeo, this.materials.ceiling);
    ceilMesh.rotation.x = Math.PI * 0.5;
    ceilMesh.position.set(center, this.maze.wallHeight, center);
    this.root.add(ceilMesh);
  }

  /**
   * Builds instanced concrete wall blocks, rusted steel baseboards, upper crown beams,
   * and protruding concrete structural columns at wall junctions.
   */
  _buildInstancedWallsAndTrim() {
    const cs = this.maze.cellSize;
    const wh = this.maze.wallHeight;
    const wallCells = [];

    for (let row = 0; row < this.maze.size; row++) {
      for (let col = 0; col < this.maze.size; col++) {
        if (this.maze.grid[row][col] === TILE.WALL) {
          wallCells.push({ col, row });
        }
      }
    }

    const wallGeo = new THREE.BoxGeometry(cs, wh, cs);
    const wallInst = new THREE.InstancedMesh(wallGeo, this.materials.wall, wallCells.length);

    const plinthGeo = new THREE.BoxGeometry(cs + 0.06, 0.22, cs + 0.06);
    const plinthInst = new THREE.InstancedMesh(plinthGeo, this.materials.rustMetal, wallCells.length);

    const crownGeo = new THREE.BoxGeometry(cs + 0.05, 0.2, cs + 0.05);
    const crownInst = new THREE.InstancedMesh(crownGeo, this.materials.darkSteel, wallCells.length);

    const dummy = new THREE.Object3D();
    for (let i = 0; i < wallCells.length; i++) {
      const { col, row } = wallCells[i];
      const wx = (col + 0.5) * cs;
      const wz = (row + 0.5) * cs;

      dummy.position.set(wx, wh * 0.5, wz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      wallInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(wx, 0.11, wz);
      dummy.updateMatrix();
      plinthInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(wx, wh - 0.1, wz);
      dummy.updateMatrix();
      crownInst.setMatrixAt(i, dummy.matrix);
    }

    wallInst.instanceMatrix.needsUpdate = true;
    plinthInst.instanceMatrix.needsUpdate = true;
    crownInst.instanceMatrix.needsUpdate = true;
    this.root.add(wallInst, plinthInst, crownInst);

    // Structural concrete corner pillars on grid vertices where walls meet walkable space
    const pillarPositions = [];
    for (let row = 1; row < this.maze.size; row++) {
      for (let col = 1; col < this.maze.size; col++) {
        const nw = this.maze.isWalkable(col - 1, row - 1);
        const ne = this.maze.isWalkable(col, row - 1);
        const sw = this.maze.isWalkable(col - 1, row);
        const se = this.maze.isWalkable(col, row);
        const walkableCount = (nw ? 1 : 0) + (ne ? 1 : 0) + (sw ? 1 : 0) + (se ? 1 : 0);
        if (walkableCount > 0 && walkableCount < 4) {
          pillarPositions.push({ x: col * cs, z: row * cs });
        }
      }
    }

    if (pillarPositions.length > 0) {
      const pillarGeo = new THREE.BoxGeometry(0.24, wh, 0.24);
      const pillarInst = new THREE.InstancedMesh(
        pillarGeo,
        this.materials.pillar,
        pillarPositions.length
      );
      for (let i = 0; i < pillarPositions.length; i++) {
        dummy.position.set(pillarPositions[i].x, wh * 0.5, pillarPositions[i].z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        pillarInst.setMatrixAt(i, dummy.matrix);
      }
      pillarInst.instanceMatrix.needsUpdate = true;
      this.root.add(pillarInst);
    }
  }

  /**
   * Populates corridors with instanced overhead steam pipes, cable conduits,
   * fluorescent ceiling fixtures, wall electrical boxes, vents, floor grates, and puddles.
   */
  _buildCorridorDetails() {
    const cs = this.maze.cellSize;
    const wh = this.maze.wallHeight;
    const rand = mulberry32(771239);
    const dummy = new THREE.Object3D();

    const pipeTransforms = [];
    const trayTransforms = [];
    const lightFixtureTransforms = [];
    const wallBoxTransforms = [];
    const grateTransforms = [];
    const puddleTransforms = [];

    for (let i = 0; i < this.maze.walkableCells.length; i++) {
      const cell = this.maze.walkableCells[i];
      const { col, row, x, z, tile } = cell;
      if (tile === TILE.ELEVATOR) continue;

      const openN = this.maze.isWalkable(col, row - 1);
      const openS = this.maze.isWalkable(col, row + 1);
      const openW = this.maze.isWalkable(col - 1, row);
      const openE = this.maze.isWalkable(col + 1, row);

      const ewAxis = (openW || openE) && !(openN && openS && !openW && !openE);
      const rotY = (openN || openS) && !(openW && openE && !openN && !openS) ? 0 : Math.PI * 0.5;

      // Overhead steam pipe along corridor ceiling edge
      pipeTransforms.push({
        x: x + (rotY === 0 ? -0.95 : 0),
        y: wh - 0.28,
        z: z + (rotY === 0 ? 0 : -0.95),
        rotY,
      });

      // Overhead cable conduit tray
      trayTransforms.push({
        x: x + (rotY === 0 ? 0.85 : 0),
        y: wh - 0.16,
        z: z + (rotY === 0 ? 0 : 0.85),
        rotY,
      });

      // Ceiling fluorescent fixture every other cell
      if ((col + row) % 2 === 0) {
        lightFixtureTransforms.push({
          x,
          y: wh - 0.06,
          z,
          rotY: ewAxis ? Math.PI * 0.5 : 0,
        });
      }

      // Wall-mounted electrical junction boxes & ventilation grates on adjacent solid walls
      if (!openW && rand() < 0.42) {
        wallBoxTransforms.push({
          x: col * cs + 0.08,
          y: 1.45 + (rand() - 0.5) * 0.35,
          z,
          rotY: Math.PI * 0.5,
        });
      } else if (!openE && rand() < 0.42) {
        wallBoxTransforms.push({
          x: (col + 1) * cs - 0.08,
          y: 1.45 + (rand() - 0.5) * 0.35,
          z,
          rotY: -Math.PI * 0.5,
        });
      } else if (!openN && rand() < 0.42) {
        wallBoxTransforms.push({
          x,
          y: 1.45 + (rand() - 0.5) * 0.35,
          z: row * cs + 0.08,
          rotY: 0,
        });
      } else if (!openS && rand() < 0.42) {
        wallBoxTransforms.push({
          x,
          y: 1.45 + (rand() - 0.5) * 0.35,
          z: (row + 1) * cs - 0.08,
          rotY: Math.PI,
        });
      }

      // Floor drainage grates & dark reflective water puddles
      if ((col * 7 + row * 13) % 5 === 0) {
        grateTransforms.push({ x, z, rotY: (col + row) % 2 === 0 ? 0 : Math.PI * 0.5 });
      }
      if (rand() < 0.28 && tile === TILE.FLOOR) {
        puddleTransforms.push({
          x: x + (rand() - 0.5) * 1.1,
          z: z + (rand() - 0.5) * 1.1,
          scaleX: 0.55 + rand() * 0.65,
          scaleZ: 0.55 + rand() * 0.65,
          rotY: rand() * Math.PI,
        });
      }
    }

    // 1. Overhead Steam Pipes
    if (pipeTransforms.length > 0) {
      const pipeGeo = new THREE.CylinderGeometry(0.085, 0.085, cs, 10);
      pipeGeo.rotateX(Math.PI * 0.5);
      const pipeInst = new THREE.InstancedMesh(
        pipeGeo,
        this.materials.rustMetal,
        pipeTransforms.length
      );
      for (let i = 0; i < pipeTransforms.length; i++) {
        const p = pipeTransforms[i];
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set(0, p.rotY, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        pipeInst.setMatrixAt(i, dummy.matrix);
      }
      pipeInst.instanceMatrix.needsUpdate = true;
      this.root.add(pipeInst);
    }

    // 2. Ceiling Cable Trays
    if (trayTransforms.length > 0) {
      const trayGeo = new THREE.BoxGeometry(0.32, 0.06, cs);
      const trayInst = new THREE.InstancedMesh(
        trayGeo,
        this.materials.darkSteel,
        trayTransforms.length
      );
      for (let i = 0; i < trayTransforms.length; i++) {
        const t = trayTransforms[i];
        dummy.position.set(t.x, t.y, t.z);
        dummy.rotation.set(0, t.rotY, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        trayInst.setMatrixAt(i, dummy.matrix);
      }
      trayInst.instanceMatrix.needsUpdate = true;
      this.root.add(trayInst);
    }

    // 3. Ceiling Fluorescent Fixtures (Housing + Glowing Tube)
    if (lightFixtureTransforms.length > 0) {
      const housingGeo = new THREE.BoxGeometry(0.28, 0.07, 1.35);
      const tubeGeo = new THREE.BoxGeometry(0.14, 0.035, 1.22);
      const housingInst = new THREE.InstancedMesh(
        housingGeo,
        this.materials.darkSteel,
        lightFixtureTransforms.length
      );
      const tubeInst = new THREE.InstancedMesh(
        tubeGeo,
        this.materials.fluorescentTube,
        lightFixtureTransforms.length
      );
      for (let i = 0; i < lightFixtureTransforms.length; i++) {
        const lf = lightFixtureTransforms[i];
        dummy.position.set(lf.x, lf.y, lf.z);
        dummy.rotation.set(0, lf.rotY, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        housingInst.setMatrixAt(i, dummy.matrix);

        dummy.position.set(lf.x, lf.y - 0.04, lf.z);
        dummy.updateMatrix();
        tubeInst.setMatrixAt(i, dummy.matrix);
      }
      housingInst.instanceMatrix.needsUpdate = true;
      tubeInst.instanceMatrix.needsUpdate = true;
      this.root.add(housingInst, tubeInst);
    }

    // 4. Wall Conduit Junction Boxes & Vent Louvers
    if (wallBoxTransforms.length > 0) {
      const boxGeo = new THREE.BoxGeometry(0.55, 0.68, 0.14);
      const boxInst = new THREE.InstancedMesh(
        boxGeo,
        this.materials.rustMetal,
        wallBoxTransforms.length
      );
      for (let i = 0; i < wallBoxTransforms.length; i++) {
        const wb = wallBoxTransforms[i];
        dummy.position.set(wb.x, wb.y, wb.z);
        dummy.rotation.set(0, wb.rotY, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        boxInst.setMatrixAt(i, dummy.matrix);
      }
      boxInst.instanceMatrix.needsUpdate = true;
      this.root.add(boxInst);
    }

    // 5. Floor Drainage Grates
    if (grateTransforms.length > 0) {
      const grateGeo = new THREE.PlaneGeometry(0.95, 0.95);
      grateGeo.rotateX(-Math.PI * 0.5);
      const grateInst = new THREE.InstancedMesh(
        grateGeo,
        this.materials.grate,
        grateTransforms.length
      );
      for (let i = 0; i < grateTransforms.length; i++) {
        const g = grateTransforms[i];
        dummy.position.set(g.x, 0.012, g.z);
        dummy.rotation.set(0, g.rotY, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        grateInst.setMatrixAt(i, dummy.matrix);
      }
      grateInst.instanceMatrix.needsUpdate = true;
      this.root.add(grateInst);
    }

    // 6. Reflective Floor Leak Puddles
    if (puddleTransforms.length > 0) {
      const puddleGeo = new THREE.CircleGeometry(0.65, 14);
      puddleGeo.rotateX(-Math.PI * 0.5);
      const puddleInst = new THREE.InstancedMesh(
        puddleGeo,
        this.materials.puddle,
        puddleTransforms.length
      );
      for (let i = 0; i < puddleTransforms.length; i++) {
        const pd = puddleTransforms[i];
        dummy.position.set(pd.x, 0.008, pd.z);
        dummy.rotation.set(0, pd.rotY, 0);
        dummy.scale.set(pd.scaleX, 1, pd.scaleZ);
        dummy.updateMatrix();
        puddleInst.setMatrixAt(i, dummy.matrix);
      }
      puddleInst.instanceMatrix.needsUpdate = true;
      this.root.add(puddleInst);
    }
  }

  /**
   * Builds visual meshes for shattered glass floor tiles (TILE.GLASS),
   * dark hiding alcoves (TILE.ALCOVE), and hazard pads under objective nodes (TILE.OBJECTIVE).
   */
  _buildSpecialZones() {
    const dummy = new THREE.Object3D();
    const rand = mulberry32(551943);

    // 1. Shattered glass shards on TILE.GLASS cells
    if (this.maze.glassCells.length > 0) {
      const shardsPerCell = 14;
      const totalShards = this.maze.glassCells.length * shardsPerCell;
      const shardGeo = new THREE.ConeGeometry(0.18, 0.035, 3);
      const shardInst = new THREE.InstancedMesh(
        shardGeo,
        this.materials.glassShard,
        totalShards
      );

      let idx = 0;
      for (let c = 0; c < this.maze.glassCells.length; c++) {
        const cell = this.maze.glassCells[c];
        for (let s = 0; s < shardsPerCell; s++) {
          const ox = (rand() - 0.5) * 2.15;
          const oz = (rand() - 0.5) * 2.15;
          dummy.position.set(cell.x + ox, 0.018, cell.z + oz);
          dummy.rotation.set(0, rand() * Math.PI * 2, 0);
          dummy.scale.set(0.7 + rand() * 1.1, 1, 0.6 + rand() * 1.2);
          dummy.updateMatrix();
          shardInst.setMatrixAt(idx++, dummy.matrix);
        }
      }
      shardInst.instanceMatrix.needsUpdate = true;
      this.root.add(shardInst);
    }

    // 2. Shadowed hiding alcoves (TILE.ALCOVE): industrial baffle ribs & locker frames
    if (this.maze.alcoveCells.length > 0) {
      const wh = this.maze.wallHeight;
      const ribGeo = new THREE.BoxGeometry(0.28, wh - 0.3, 0.42);
      const ribInst = new THREE.InstancedMesh(
        ribGeo,
        this.materials.alcoveTrim,
        this.maze.alcoveCells.length * 2
      );
      let rIdx = 0;
      for (let i = 0; i < this.maze.alcoveCells.length; i++) {
        const a = this.maze.alcoveCells[i];
        dummy.position.set(a.x - 1.12, (wh - 0.3) * 0.5, a.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        ribInst.setMatrixAt(rIdx++, dummy.matrix);

        dummy.position.set(a.x + 1.12, (wh - 0.3) * 0.5, a.z);
        dummy.updateMatrix();
        ribInst.setMatrixAt(rIdx++, dummy.matrix);
      }
      ribInst.instanceMatrix.needsUpdate = true;
      this.root.add(ribInst);
    }

    // 3. Objective node floor hazard pads (gives clear visual grounding to objective stations)
    if (this.maze.objectiveNodes.length > 0) {
      const padGeo = new THREE.PlaneGeometry(1.9, 1.9);
      padGeo.rotateX(-Math.PI * 0.5);
      const padInst = new THREE.InstancedMesh(
        padGeo,
        this.materials.hazard,
        this.maze.objectiveNodes.length
      );
      for (let i = 0; i < this.maze.objectiveNodes.length; i++) {
        const node = this.maze.objectiveNodes[i];
        dummy.position.set(node.x, 0.014, node.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        padInst.setMatrixAt(i, dummy.matrix);
      }
      padInst.instanceMatrix.needsUpdate = true;
      this.root.add(padInst);
    }
  }

  /**
   * Builds the physical freight elevator bay at the South edge (col=10, row=19)
   * with rear cabin enclosure, hazard portal frame, interior control panel,
   * emergency beacon, and animated double-leaf doors + security gate.
   */
  _buildFreightElevator() {
    const cs = this.maze.cellSize;
    const wh = this.maze.wallHeight;
    const { col, row } = this.maze.elevatorCell;
    const cx = (col + 0.5) * cs;
    const cz = (row + 0.5) * cs;
    const portalZ = row * cs; // North threshold of (10, 19) opening into (10, 18)

    const elevGroup = new THREE.Group();
    elevGroup.name = 'FreightElevator';
    this.root.add(elevGroup);

    // Rear south perimeter bulkhead wall sealing the back of the elevator car
    const rearWall = new THREE.Mesh(
      new THREE.BoxGeometry(cs, wh, 0.28),
      this.materials.rustMetal
    );
    rearWall.position.set(cx, wh * 0.5, (row + 1) * cs - 0.14);
    elevGroup.add(rearWall);

    // Steel diamond-plate cabin floor pad
    const cabinFloor = new THREE.Mesh(
      new THREE.BoxGeometry(cs - 0.16, 0.05, cs - 0.16),
      this.materials.darkSteel
    );
    cabinFloor.position.set(cx, 0.025, cz);
    elevGroup.add(cabinFloor);

    // Hazard caution apron at the elevator threshold
    const thresholdApron = new THREE.Mesh(
      new THREE.BoxGeometry(cs - 0.1, 0.04, 0.45),
      this.materials.hazard
    );
    thresholdApron.position.set(cx, 0.022, portalZ);
    elevGroup.add(thresholdApron);

    // Portal side jambs & header lintel
    const jambGeo = new THREE.BoxGeometry(0.32, wh, 0.34);
    const leftJamb = new THREE.Mesh(jambGeo, this.materials.hazard);
    leftJamb.position.set(cx - cs * 0.5 + 0.16, wh * 0.5, portalZ);
    const rightJamb = new THREE.Mesh(jambGeo, this.materials.hazard);
    rightJamb.position.set(cx + cs * 0.5 - 0.16, wh * 0.5, portalZ);

    const headerLintel = new THREE.Mesh(
      new THREE.BoxGeometry(cs, 0.46, 0.38),
      this.materials.darkSteel
    );
    headerLintel.position.set(cx, wh - 0.23, portalZ);
    elevGroup.add(leftJamb, rightJamb, headerLintel);

    // Moving dual-leaf corrugated steel freight doors
    const doorPivot = new THREE.Group();
    doorPivot.position.set(cx, 0, portalZ);
    elevGroup.add(doorPivot);

    const leafGeo = new THREE.BoxGeometry(1.36, wh - 0.46, 0.12);
    this.elevatorDoorLeft = new THREE.Mesh(leafGeo, this.materials.elevatorDoor);
    this.elevatorDoorLeft.position.set(-0.68, (wh - 0.46) * 0.5, 0);

    this.elevatorDoorRight = new THREE.Mesh(leafGeo, this.materials.elevatorDoor);
    this.elevatorDoorRight.position.set(0.68, (wh - 0.46) * 0.5, 0);

    // Vertical sliding safety mesh bar
    const gateGeo = new THREE.BoxGeometry(cs - 0.5, 0.16, 0.16);
    this.elevatorGate = new THREE.Mesh(gateGeo, this.materials.hazard);
    this.elevatorGate.position.set(0, 1.45, 0.08);

    doorPivot.add(this.elevatorDoorLeft, this.elevatorDoorRight, this.elevatorGate);

    // Interior control box & extraction status light
    const panelBox = new THREE.Mesh(
      new THREE.BoxGeometry(0.16, 0.65, 0.38),
      this.materials.darkSteel
    );
    panelBox.position.set(cx + cs * 0.5 - 0.14, 1.35, cz - 0.55);
    elevGroup.add(panelBox);

    this.elevatorStatusMat = new THREE.MeshStandardMaterial({
      color: 0xff3322,
      emissive: 0xaa1810,
      emissiveIntensity: 1.8,
      roughness: 0.25,
    });
    const statusLamp = new THREE.Mesh(
      new THREE.SphereGeometry(0.06, 10, 10),
      this.elevatorStatusMat
    );
    statusLamp.position.set(cx + cs * 0.5 - 0.22, 1.52, cz - 0.55);
    elevGroup.add(statusLamp);

    // Rotating overhead amber beacon inside the freight elevator
    this.elevatorBeaconMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.14, 0.22, 10),
      this.materials.amberLamp
    );
    this.elevatorBeaconMesh.position.set(cx, wh - 0.22, cz);
    elevGroup.add(this.elevatorBeaconMesh);
  }

  /**
   * Creates strictly <= 10 dynamic lights across the entire scene:
   * - 1 dim AmbientLight
   * - 1 HemisphereLight
   * - 1 warm amber PointLight inside the Freight Elevator
   * - 7 flickering fluorescent PointLights at strategic corridor intersections
   * Total dynamic lights = 10 (strictly <= 10).
   */
  _buildDynamicLighting() {
    const ambient = new THREE.AmbientLight(0x162022, 0.55);
    this.root.add(ambient);

    const hemi = new THREE.HemisphereLight(0x28383a, 0x0c0f10, 0.42);
    this.root.add(hemi);

    // 1. Freight Elevator Emergency Beacon PointLight
    const elevPos = this.maze.spawn;
    this.elevatorBeaconLight = new THREE.PointLight(0xff8822, 1.5, 13, 1.6);
    this.elevatorBeaconLight.position.set(elevPos.x, this.maze.wallHeight - 0.35, elevPos.z - 0.4);
    this.root.add(this.elevatorBeaconLight);

    // 2. 7 Strategic Corridor & Objective Sector PointLights (Total lights = 2 + 1 + 7 = 10)
    const lightAnchors = [
      { col: 10, row: 17, color: 0x9fe6cf, intensity: 1.25, dist: 14 },
      { col: 4, row: 5, color: 0x92dfd0, intensity: 1.15, dist: 14 },
      { col: 14, row: 5, color: 0x92dfd0, intensity: 1.15, dist: 14 },
      { col: 9, row: 9, color: 0xa4ebd8, intensity: 1.25, dist: 15 },
      { col: 3, row: 13, color: 0xff9b52, intensity: 1.1, dist: 13 },
      { col: 16, row: 15, color: 0x92dfd0, intensity: 1.15, dist: 14 },
      { col: 10, row: 3, color: 0xff7744, intensity: 1.1, dist: 14 },
    ];

    for (let i = 0; i < lightAnchors.length; i++) {
      const cfg = lightAnchors[i];
      const world = this.maze.cellToWorld(cfg.col, cfg.row);
      const pt = new THREE.PointLight(cfg.color, cfg.intensity, cfg.dist, 1.7);
      pt.position.set(world.x, this.maze.wallHeight - 0.25, world.z);
      this.root.add(pt);

      this.flickerLights.push({
        light: pt,
        baseIntensity: cfg.intensity,
        speedA: 4.5 + i * 1.3,
        speedB: 11.0 + i * 2.1,
        phase: i * 1.7,
      });
    }
  }

  /**
   * Builds a lightweight single-draw-call Points buffer for ceiling water leaks.
   */
  _buildLeakingDrips() {
    const rand = mulberry32(314159);
    const dripCount = 36;
    const positions = new Float32Array(dripCount * 3);
    this.dripData = [];

    for (let i = 0; i < dripCount; i++) {
      const cell = this.maze.walkableCells[(i * 7) % this.maze.walkableCells.length];
      const x = cell.x + (rand() - 0.5) * 1.4;
      const y = rand() * (this.maze.wallHeight - 0.2);
      const z = cell.z + (rand() - 0.5) * 1.4;
      const speed = 2.2 + rand() * 1.8;

      this.dripData.push({ x, y, z, speed });
      positions[i * 3] = x;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = z;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: 0x7faab5,
      size: 0.055,
      transparent: true,
      opacity: 0.65,
    });
    this.dripParticles = new THREE.Points(geo, mat);
    this.root.add(this.dripParticles);
  }
}
