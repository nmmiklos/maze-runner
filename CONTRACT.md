# Runtime contract

Browser ES modules, Three.js 0.180.0 via importmap three. Units meters, cellSize=3, wall height3.2. Cell center `(col+.5)*3,(row+.5)*3`. Shared checkout: edit assigned files only. No build step/external assets.

Main imports MazeGrid,Environment from world.js; PlayerController,StalkerAI from actors.js; SoundEngine from sound.js; ObjectiveManager,DebugRadar,HUD from interface.js.

ctx fields: scene,camera,renderer,maze,sound,player,enemy,objectives,radar,time,dt,state,keys,events,decoys,breadcrumbs,interact. state=menu/playing/paused/dead/won; keys Set of event.code. events array {x,z,db,kind,time}, main retains2seconds. decoys managed by objectives; breadcrumbs by player. interact=null or {label,progress,hold,action}. All updates `(dt,ctx)`.

## world.js
MazeGrid: literal grid20x20, size=20,cellSize=3,spawn={x,z},enemySpawn={x,z},objectiveNodes=[{x,z}]. cellAt(x,z) tile (1 out-of-bounds), isWalkable(col,row),worldToCell(x,z)={col,row},pathfind(from,to) array of world center positions via BFS (empty unreachable),lineOfSight(from,to) wall sample,moveCircle(position,dx,dz,radius) resolved {x,z},randomWalkable(). >=8 connected objective nodes, elevator at edge. Environment(scene,maze),update(dt,ctx),setElevator(open) doors. Detailed procedural geometry/textures, instanced/batched walls, <=10 dynamic lights. Main owns flashlight.

## actors.js
PlayerController(maze,camera): position,yaw=0,pitch=0,speed=0,noise=5,battery=100,o2=100,decoyCount=2,crouching=false,holdingBreath=false,flashlightOn=true,bulbDisabledUntil=0,dead=false. look(dx,dy),toggleFlashlight(ctx),update(dt,ctx),die(ctx). Movement collision breath crank bob footsteps breadcrumbs. die sets ctx.state=dead, camera shake/fall/75degree roll, update even dead. Camera initial -Z yaw/pitch Euler YXZ. StalkerAI(scene,maze): procedural detailed humanoid; position,facing={x,z},state,searchRadius,lastHeard,target,path;update(dt,ctx). 5-state machine, LOS + spotlight freeze <12m, 3s continuous penalty battery0 disabled8s hunt. Uncertain hearing except85dB or LOS. decoys mimic corners/deadends, hidden alcoves. Rate-limit BFS. player.carryingTape adds8dB; objective.interactionNoise applied to player noise.

## sound.js
SoundEngine(): no AudioContext until gesture. async start(),update(dt,ctx),play(kind,position=null,intensity=1),setMuted(bool),dispose(). Kinds step,glass,enemyStep,crank,breaker,signal,tick,alarm,heartbeat,gasp,tape,death,extract,pickup. Spatial Panner when position. Drone,breathe lowpass, listener follows camera. Bounded node lifetime. No external audio/Flow/API.

## interface.js,index.html,style.css
ObjectiveManager(scene,maze): items records {type,x,z,progress,complete,mesh},complete boolean getter,extractionRemaining=null,elevatorOpen=false,interactionNoise=0,summary string. update(dt,ctx) E hold facing+range, decoys tick/ring, call/countdown/win. dropDecoy(ctx) max2inventory, finished can retrieve. Emit ctx.events; tape sets player.carryingTape. DebugRadar(canvas,maze),update(dt,ctx). HUD(),update(dt,ctx).

HTML ids: viewport(canvas),radar(canvas),start-button,resume-button,menu,pause,boot-error,objectives,timestamp,reticle,prompt,noise-fill,battery-fill,oxygen-fill,decoy-fill,telemetry,debug,lens-crack,death-prompt,victory. main controls panels hidden property. CSS cinematic minimal VHS, beautiful intro concise controls, uncluttered in-game. index imports game.js; importmap three=https://cdn.jsdelivr.net/npm/three@0.180.0/build/three.module.js . Main owns pointerlock,keys,Tab debug,F/G presses,R death restart,panel visibility and flashlight. No browser tools (not requested).

Parent owns game.js,README.md,tests. No git commits. Comment complex public boundaries concisely (user requested well commented).
