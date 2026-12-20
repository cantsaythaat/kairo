import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { COMBAT_CONFIG, type AttackType } from '../combat/CombatConfig';
import type { CombatEngine } from '../combat/CombatEngine';

interface FighterRig {
  root: THREE.Group;
  body: THREE.Group;
  swordPivot: THREE.Group;
  bladeMat: THREE.MeshStandardMaterial;
  auraRing: THREE.Mesh;
  auraMat: THREE.MeshBasicMaterial;
  cape: THREE.Mesh;
  bladeBase: THREE.Object3D;
  bladeTip: THREE.Object3D;
  glintGroup?: THREE.Group;
  glintLight?: THREE.PointLight;
  glintMats?: THREE.MeshBasicMaterial[];
}

interface RibbonTrail {
  mesh: THREE.Mesh;
  geo: THREE.BufferGeometry;
  mat: THREE.MeshBasicMaterial;
  bases: THREE.Vector3[];
  tips: THREE.Vector3[];
  positions: Float32Array;
  colors: Float32Array;
  head: number;
}

interface SparkParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
}

const TRAIL_SEGMENTS = 14;
const LEAF_COUNT = 220;
const SPARK_COUNT = 48;

export class ArenaScene {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;

  private playerRig: FighterRig;
  private bossRig: FighterRig;
  private playerTrail: RibbonTrail;
  private bossTrail: RibbonTrail;

  private leavesMesh!: THREE.InstancedMesh;
  private leafData: Array<{
    pos: THREE.Vector3;
    vel: THREE.Vector3;
    rot: THREE.Euler;
    spin: THREE.Vector3;
    scale: number;
  }> = [];

  private sparks: SparkParticle[] = [];
  private clashRing: THREE.Mesh;
  private clashRingLife = 0;
  private feintRing: THREE.Mesh;
  private feintRingLife = 0;

  private dummy = new THREE.Object3D();
  private tmpBase = new THREE.Vector3();
  private tmpTip = new THREE.Vector3();
  private tmpColor = new THREE.Color();

  private shakeIntensity = 0;
  private zoomBoost = 0;
  private dodgeDir = 1;
  private visualTime = 0;
  private glintType: AttackType = 'NORMAL';
  private unsubscribers: Array<() => void> = [];
  private onFlashRequest: (() => void) | null = null;

  private bambooMesh!: THREE.InstancedMesh;
  private bambooBase: Array<{ x: number; z: number; h: number; r: number; phase: number }> = [];

  constructor(container: HTMLElement, onFlashRequest?: () => void) {
    this.onFlashRequest = onFlashRequest ?? null;

    this.renderer = ArenaScene.createRenderer();
    const width = Math.max(1, container.clientWidth || window.innerWidth || 1280);
    const height = Math.max(1, container.clientHeight || window.innerHeight || 720);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x050911);
    this.scene.fog = new THREE.FogExp2(0x050911, 0.036);

    this.camera = new THREE.PerspectiveCamera(44, width / height, 0.1, 100);
    this.camera.position.set(3.2, 2.35, 5.25);

    try {
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.bloomPass = new UnrealBloomPass(
        new THREE.Vector2(width, height),
        0.72,
        0.42,
        0.76,
      );
      this.composer.addPass(this.bloomPass);
      this.composer.addPass(new OutputPass());
    } catch (err) {
      console.warn('EffectComposer/UnrealBloomPass failed; falling back to direct render.', err);
      this.composer = null;
      this.bloomPass = null;
    }

    this.buildLightsAndEnvironment();
    this.buildFallingLeaves();

    this.playerRig = this.createFighterRig('player');
    this.playerRig.root.position.set(0, 0, 1.85);
    this.scene.add(this.playerRig.root);

    this.bossRig = this.createFighterRig('boss');
    this.bossRig.root.position.set(0, 0, -1.85);
    this.bossRig.root.rotation.y = Math.PI;
    this.scene.add(this.bossRig.root);

    this.playerTrail = this.createRibbonTrail(0xa8dcff);
    this.bossTrail = this.createRibbonTrail(0xffffff);
    this.scene.add(this.playerTrail.mesh);
    this.scene.add(this.bossTrail.mesh);

    this.clashRing = new THREE.Mesh(
      new THREE.RingGeometry(0.18, 0.3, 36),
      new THREE.MeshBasicMaterial({
        color: 0xffe6a3,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.clashRing.position.set(0, 1.32, 0);
    this.scene.add(this.clashRing);

    this.feintRing = new THREE.Mesh(
      new THREE.RingGeometry(0.28, 0.36, 28),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.feintRing.position.set(0, 1.4, -1.2);
    this.scene.add(this.feintRing);

    this.buildSparksPool();
    window.addEventListener('resize', this.handleResize);
  }

  bind(engine: CombatEngine): void {
    this.unbind();
    const events = engine.events;
    this.unsubscribers = [
      events.on('attack_telegraph', (ev) => {
        if (ev.attacker === 'boss') {
          this.glintType = ev.attackType;
        }
      }),
      events.on('attack_feint', () => {
        this.feintRingLife = 0.28;
        this.feintRing.position.set(0, 1.42, -1.15);
        this.feintRing.scale.setScalar(0.6);
      }),
      events.on('parry_result', (ev) => {
        if (ev.outcome === 'PERFECT') {
          this.spawnSparks(new THREE.Vector3(0, 1.32, 0.1), 44, 0xffdf8e, 1.25);
          this.clashRingLife = 0.42;
          this.clashRing.position.set(0, 1.32, 0.1);
          this.clashRing.scale.setScalar(0.5);
          this.shakeIntensity = Math.max(this.shakeIntensity, 0.28);
          this.zoomBoost = 1.0;
          this.onFlashRequest?.();
        } else if (ev.outcome === 'PARRY') {
          this.spawnSparks(new THREE.Vector3(0, 1.3, 0.1), 20, 0x99dcff, 0.85);
          this.shakeIntensity = Math.max(this.shakeIntensity, 0.12);
        } else if (ev.outcome === 'BLOCK') {
          this.spawnSparks(new THREE.Vector3(0, 1.25, 0.25), 10, 0xdce6f2, 0.5);
          this.shakeIntensity = Math.max(this.shakeIntensity, 0.08);
        } else if (ev.outcome === 'GUARD_BREAK' || ev.outcome === 'UNPARRIABLE') {
          this.shakeIntensity = Math.max(this.shakeIntensity, 0.36);
        } else if (ev.outcome === 'DODGE_PERFECT') {
          this.zoomBoost = 0.6;
        }
      }),
      events.on('parry_whiff', () => {
        this.shakeIntensity = Math.max(this.shakeIntensity, 0.1);
      }),
      events.on('dodge_start', () => {
        this.dodgeDir = -this.dodgeDir;
      }),
      events.on('hit_landed', (ev) => {
        if (ev.blocked) return;
        const pos = ev.defender === 'boss' ? new THREE.Vector3(0, 1.32, -1.25) : new THREE.Vector3(0, 1.25, 1.35);
        const col = ev.isCounter ? 0xffe49e : ev.defender === 'boss' ? 0xbde8ff : 0xff3b47;
        this.spawnSparks(pos, ev.isCounter ? 36 : 16, col, ev.isCounter ? 1.1 : 0.72);
        this.shakeIntensity = Math.max(this.shakeIntensity, ev.isCounter ? 0.32 : ev.defender === 'player' ? 0.24 : 0.1);
      }),
      events.on('duel_reset', () => {
        this.shakeIntensity = 0;
        this.zoomBoost = 0;
        this.clashRingLife = 0;
        this.feintRingLife = 0;
        this.clearTrail(this.playerTrail);
        this.clearTrail(this.bossTrail);
      }),
    ];
  }

  unbind(): void {
    for (const unsub of this.unsubscribers) unsub();
    this.unsubscribers = [];
  }

  update(engine: CombatEngine, rawDt: number, hitStop: boolean, timeScale: number): void {
    const dt = Math.min(rawDt, 0.05);
    const animDt = hitStop ? 0 : dt * timeScale;
    this.visualTime += dt * (hitStop ? 0.08 : timeScale * 0.6 + 0.4);

    this.updateFighterPose(this.playerRig, engine.player, true, animDt);
    this.updateFighterPose(this.bossRig, engine.boss, false, animDt);

    // Update trails after matrices update
    this.playerRig.root.updateMatrixWorld(true);
    this.bossRig.root.updateMatrixWorld(true);

    const playerSwinging =
      engine.player.state === 'ACTIVE' ||
      engine.player.state === 'COUNTER_WINDOW' ||
      (engine.player.state === 'WINDUP' && engine.player.stateProgress > 0.65);
    const bossSwinging =
      engine.boss.state === 'ACTIVE' ||
      (engine.boss.state === 'WINDUP' && engine.boss.stateProgress > 0.55);

    if (!hitStop) {
      this.updateTrail(
        this.playerTrail,
        this.playerRig.bladeBase,
        this.playerRig.bladeTip,
        playerSwinging,
        engine.player.activeAttack?.spec.type === 'COUNTER' ? 0xffe49e : 0xa5e2ff,
      );
      this.updateTrail(
        this.bossTrail,
        this.bossRig.bladeBase,
        this.bossRig.bladeTip,
        bossSwinging,
        this.attackColor(engine.boss.activeAttack?.spec.type ?? this.glintType),
      );
    }

    this.updateBossGlint(engine);
    this.updateEnvironment(hitStop ? dt * 0.05 : dt * (0.45 + 0.55 * timeScale));
    this.updateSparks(hitStop ? 0 : dt * (0.35 + 0.65 * timeScale));
    this.updateCamera(engine, dt, hitStop, timeScale);

    if (this.composer) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  dispose(): void {
    this.unbind();
    window.removeEventListener('resize', this.handleResize);
    this.composer?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  private static createRenderer(): THREE.WebGLRenderer {
    const attempts: THREE.WebGLRendererParameters[] = [
      { antialias: true, powerPreference: 'high-performance' },
      { antialias: true, powerPreference: 'default' },
      { antialias: false, powerPreference: 'default', failIfMajorPerformanceCaveat: false },
      { antialias: false, failIfMajorPerformanceCaveat: false },
    ];
    let lastError: unknown;
    for (const opts of attempts) {
      try {
        return new THREE.WebGLRenderer(opts);
      } catch (err) {
        lastError = err;
      }
    }
    throw new Error(
      `WebGLRenderer failed to initialize: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
    );
  }

  private handleResize = (): void => {
    const parent = this.renderer.domElement.parentElement;
    const w = Math.max(1, parent?.clientWidth || window.innerWidth || 1280);
    const h = Math.max(1, parent?.clientHeight || window.innerHeight || 720);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer?.setSize(w, h);
    this.bloomPass?.resolution.set(w, h);
  };

  private attackColor(type: AttackType): number {
    switch (type) {
      case 'BLUE':
        return 0x26d0ff;
      case 'RED':
        return 0xff2438;
      case 'HEAVY':
        return 0xffaa1c;
      case 'COUNTER':
        return 0xffe49e;
      default:
        return 0xeef6ff;
    }
  }

  private createWetStoneTextures(): { map: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture } {
    const size = 512;
    const colorCanvas = document.createElement('canvas');
    colorCanvas.width = size;
    colorCanvas.height = size;
    const cctx = colorCanvas.getContext('2d')!;
    cctx.fillStyle = '#151b24';
    cctx.fillRect(0, 0, size, size);

    const roughCanvas = document.createElement('canvas');
    roughCanvas.width = size;
    roughCanvas.height = size;
    const rctx = roughCanvas.getContext('2d')!;
    rctx.fillStyle = '#9c9c9c';
    rctx.fillRect(0, 0, size, size);

    // Flagstone grid
    cctx.strokeStyle = '#090d14';
    cctx.lineWidth = 4;
    rctx.strokeStyle = '#d4d4d4';
    rctx.lineWidth = 4;
    for (let i = 0; i <= 4; i++) {
      const p = (i * size) / 4;
      cctx.beginPath();
      cctx.moveTo(0, p);
      cctx.lineTo(size, p);
      cctx.stroke();
      rctx.beginPath();
      rctx.moveTo(0, p);
      rctx.lineTo(size, p);
      rctx.stroke();

      const offset = (i % 2) * (size / 8);
      for (let j = 0; j < 4; j++) {
        const x = ((j * size) / 4 + offset) % size;
        cctx.beginPath();
        cctx.moveTo(x, p);
        cctx.lineTo(x, p + size / 4);
        cctx.stroke();
      }
    }

    // Subtle wet flagstone sheen (soft broad moisture patches + grain, no harsh dots)
    for (let i = 0; i < 65; i++) {
      const x = Math.random() * size;
      const y = Math.random() * size;
      const rx = 28 + Math.random() * 90;
      const grad = rctx.createRadialGradient(x, y, 2, x, y, rx);
      grad.addColorStop(0, 'rgba(58,58,58,0.28)');
      grad.addColorStop(0.55, 'rgba(92,92,92,0.16)');
      grad.addColorStop(1, 'rgba(156,156,156,0)');
      rctx.fillStyle = grad;
      rctx.beginPath();
      rctx.arc(x, y, rx, 0, Math.PI * 2);
      rctx.fill();
    }
    for (let i = 0; i < 900; i++) {
      const v = 90 + Math.floor(Math.random() * 80);
      rctx.fillStyle = `rgba(${v},${v},${v},0.16)`;
      rctx.fillRect(Math.random() * size, Math.random() * size, 3, 3);
    }

    const map = new THREE.CanvasTexture(colorCanvas);
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.repeat.set(5, 5);
    map.colorSpace = THREE.SRGBColorSpace;

    const roughnessMap = new THREE.CanvasTexture(roughCanvas);
    roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
    roughnessMap.repeat.set(5, 5);

    return { map, roughnessMap };
  }

  private buildLightsAndEnvironment(): void {
    // Cold lunar hemisphere + rim light
    const hemi = new THREE.HemisphereLight(0x2d4470, 0x0d1018, 0.95);
    this.scene.add(hemi);

    const moonLight = new THREE.DirectionalLight(0xa8ccff, 2.6);
    moonLight.position.set(-4, 11, -13);
    this.scene.add(moonLight);

    const fill = new THREE.DirectionalLight(0x3a5480, 0.75);
    fill.position.set(5, 4, 8);
    this.scene.add(fill);

    // Moon disc aligned behind Torii gate along camera->boss sightline (subtle glow, crisp gate silhouette)
    const moon = new THREE.Mesh(
      new THREE.CircleGeometry(3.4, 48),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0.68, 0.78, 0.96), fog: false }),
    );
    moon.position.set(-10.8, 5.4, -24);
    moon.lookAt(this.camera.position);
    this.scene.add(moon);

    // Wet dark stone floor
    const { map, roughnessMap } = this.createWetStoneTextures();
    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(24, 64),
      new THREE.MeshStandardMaterial({
        map,
        roughnessMap,
        roughness: 0.46,
        metalness: 0.42,
      }),
    );
    ground.rotation.x = -Math.PI / 2;
    this.scene.add(ground);

    // Torii gate silhouette framed dead-center behind the duelists from 3/4 camera
    const toriiMat = new THREE.MeshStandardMaterial({
      color: 0x3b1216,
      roughness: 0.78,
      metalness: 0.15,
    });
    const torii = new THREE.Group();
    torii.position.set(-5.0, 0, -10.5);
    torii.rotation.y = 0.48;
    const pillarGeo = new THREE.CylinderGeometry(0.24, 0.32, 6.4, 12);
    const leftPillar = new THREE.Mesh(pillarGeo, toriiMat);
    leftPillar.position.set(-3.1, 3.2, 0);
    const rightPillar = new THREE.Mesh(pillarGeo, toriiMat);
    rightPillar.position.set(3.1, 3.2, 0);
    const nuki = new THREE.Mesh(new THREE.BoxGeometry(8.2, 0.34, 0.28), toriiMat);
    nuki.position.set(0, 4.9, 0);
    const kasagi = new THREE.Mesh(new THREE.BoxGeometry(9.6, 0.42, 0.62), toriiMat);
    kasagi.position.set(0, 6.35, 0);
    const cap = new THREE.Mesh(
      new THREE.BoxGeometry(10.0, 0.22, 0.72),
      new THREE.MeshStandardMaterial({ color: 0x10131a, roughness: 0.6 }),
    );
    cap.position.set(0, 6.62, 0);
    const tablet = new THREE.Mesh(new THREE.BoxGeometry(0.75, 1.1, 0.2), toriiMat);
    tablet.position.set(0, 5.6, 0.12);
    torii.add(leftPillar, rightPillar, nuki, kasagi, cap, tablet);
    this.scene.add(torii);

    // Stone lanterns flanking the Torii approach cleanly outside combat sightline
    const stoneMat = new THREE.MeshStandardMaterial({ color: 0x202630, roughness: 0.9 });
    const emberMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 0.85, 0.25) });
    for (const [lx, lz] of [
      [-6.8, -5.8],
      [1.8, -7.8],
    ]) {
      const lantern = new THREE.Group();
      lantern.position.set(lx, 0, lz);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.42, 0.45, 6), stoneMat);
      base.position.y = 0.22;
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 1.15, 6), stoneMat);
      shaft.position.y = 1.0;
      const fireBox = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.34, 0.34), emberMat);
      fireBox.position.y = 1.72;
      const roof = new THREE.Mesh(new THREE.ConeGeometry(0.56, 0.36, 6), stoneMat);
      roof.position.y = 2.04;
      const warmLight = new THREE.PointLight(0xff7a2e, 7.5, 16, 1.5);
      warmLight.position.set(0, 1.85, 0);
      lantern.add(base, shaft, fireBox, roof, warmLight);
      this.scene.add(lantern);
    }

    // Bamboo silhouettes (InstancedMesh)
    const stalkCount = 56;
    const stalkGeo = new THREE.CylinderGeometry(0.06, 0.11, 1, 6);
    stalkGeo.translate(0, 0.5, 0);
    const stalkMat = new THREE.MeshStandardMaterial({ color: 0x0f1a18, roughness: 0.88 });
    this.bambooMesh = new THREE.InstancedMesh(stalkGeo, stalkMat, stalkCount);
    for (let i = 0; i < stalkCount; i++) {
      const angle = (i / stalkCount) * Math.PI * 1.45 - Math.PI * 0.225;
      const sideBias = Math.random() < 0.5 ? -1 : 1;
      const dist = 8.5 + Math.random() * 8.5;
      const x = Math.cos(angle) * dist * (Math.abs(Math.sin(angle)) > 0.85 ? sideBias : 1);
      const z = -Math.abs(Math.sin(angle)) * dist - 1.5;
      const h = 6.5 + Math.random() * 7.5;
      const r = 0.75 + Math.random() * 0.9;
      this.bambooBase.push({ x, z, h, r, phase: Math.random() * Math.PI * 2 });
    }
    this.scene.add(this.bambooMesh);
  }

  private buildFallingLeaves(): void {
    const leafShape = new THREE.Shape();
    leafShape.moveTo(0, 0.065);
    leafShape.quadraticCurveTo(0.045, 0.015, 0, -0.065);
    leafShape.quadraticCurveTo(-0.045, 0.015, 0, 0.065);
    const geo = new THREE.ShapeGeometry(leafShape);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xd94848,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.84,
    });
    this.leavesMesh = new THREE.InstancedMesh(geo, mat, LEAF_COUNT);
    const palette = [0xb3262e, 0xd44d3f, 0xe8a47c, 0x8f1d28];

    for (let i = 0; i < LEAF_COUNT; i++) {
      this.leafData.push({
        pos: new THREE.Vector3(
          (Math.random() - 0.5) * 20,
          Math.random() * 10 + 0.3,
          (Math.random() - 0.5) * 18 - 2,
        ),
        vel: new THREE.Vector3(
          -0.9 - Math.random() * 0.9,
          -0.55 - Math.random() * 0.65,
          0.18 + Math.random() * 0.45,
        ),
        rot: new THREE.Euler(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI),
        spin: new THREE.Vector3(Math.random() * 2.2, Math.random() * 2.5, Math.random() * 2.0),
        scale: 0.65 + Math.random() * 0.95,
      });
      this.tmpColor.setHex(palette[i % palette.length]);
      this.leavesMesh.setColorAt(i, this.tmpColor);
    }
    if (this.leavesMesh.instanceColor) {
      this.leavesMesh.instanceColor.needsUpdate = true;
    }
    this.scene.add(this.leavesMesh);
  }

  private createFighterRig(side: 'player' | 'boss'): FighterRig {
    const isBoss = side === 'boss';
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);

    const robeColor = isBoss ? 0x160c10 : 0x0e1626;
    const hatColor = isBoss ? 0x1a0e10 : 0x262d3a;
    const accentColor = isBoss ? 0x8a1e28 : 0x4b7ea8;

    const robeMat = new THREE.MeshStandardMaterial({ color: robeColor, roughness: 0.72, metalness: 0.15 });
    const hatMat = new THREE.MeshStandardMaterial({ color: hatColor, roughness: 0.58, metalness: 0.25 });
    const accentMat = new THREE.MeshStandardMaterial({ color: accentColor, roughness: 0.6 });

    // Lower robe/hakama
    const hakama = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.44, 0.92, 10), robeMat);
    hakama.position.y = 0.46;
    body.add(hakama);

    // Torso
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.24, 0.62, 10), robeMat);
    torso.position.y = 1.18;
    body.add(torso);

    // Shoulder sash / trim + samurai sode shoulder plates
    const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.12, 10), accentMat);
    belt.position.y = 0.92;
    body.add(belt);

    const shoulders = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.12, 0.36), hatMat);
    shoulders.position.set(0, 1.44, 0);
    body.add(shoulders);

    for (const s of [-1, 1]) {
      const sode = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.34, 0.34), accentMat);
      sode.position.set(s * 0.36, 1.32, 0.02);
      sode.rotation.z = s * 0.26;
      body.add(sode);
    }

    // Cape / haori cloak trailing cleanly behind
    const cape = new THREE.Mesh(
      new THREE.PlaneGeometry(0.62, 1.02, 1, 2),
      new THREE.MeshStandardMaterial({
        color: isBoss ? 0x3b0d14 : 0x121f36,
        side: THREE.DoubleSide,
        roughness: 0.85,
      }),
    );
    cape.position.set(0, 0.96, 0.34);
    cape.rotation.x = 0.22;
    body.add(cape);

    // Head + conical kasa hat
    const head = new THREE.Mesh(
      new THREE.SphereGeometry(0.15, 12, 10),
      new THREE.MeshStandardMaterial({ color: 0x0b0d12, roughness: 0.9 }),
    );
    head.position.y = 1.62;
    body.add(head);

    const kasa = new THREE.Mesh(
      new THREE.ConeGeometry(isBoss ? 0.56 : 0.49, 0.22, 18),
      hatMat,
    );
    kasa.position.y = 1.76;
    body.add(kasa);

    // Boss twin crest on kasa for silhouette distinction
    if (isBoss) {
      const crestMat = new THREE.MeshStandardMaterial({
        color: 0xc29548,
        metalness: 0.7,
        roughness: 0.25,
      });
      for (const s of [-1, 1]) {
        const horn = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.28, 0.05), crestMat);
        horn.position.set(s * 0.13, 1.88, -0.14);
        horn.rotation.z = -s * 0.55;
        body.add(horn);
      }
    }

    // Sword arm pivot + katana
    const swordPivot = new THREE.Group();
    swordPivot.position.set(0.32, 1.24, -0.08);
    body.add(swordPivot);

    const hilt = new THREE.Mesh(
      new THREE.CylinderGeometry(0.025, 0.028, 0.34, 8),
      new THREE.MeshStandardMaterial({ color: isBoss ? 0x3b0f14 : 0x1e2530, roughness: 0.7 }),
    );
    hilt.rotation.x = Math.PI / 2;
    hilt.position.z = 0.06;
    swordPivot.add(hilt);

    const tsuba = new THREE.Mesh(
      new THREE.CylinderGeometry(0.075, 0.075, 0.02, 12),
      new THREE.MeshStandardMaterial({ color: 0xbda268, metalness: 0.85, roughness: 0.2 }),
    );
    tsuba.rotation.x = Math.PI / 2;
    tsuba.position.z = -0.1;
    swordPivot.add(tsuba);

    const bladeLen = isBoss ? 1.55 : 1.3;
    const bladeMat = new THREE.MeshStandardMaterial({
      color: 0xdce6f2,
      emissive: new THREE.Color(isBoss ? 0x222838 : 0x2f5e88),
      emissiveIntensity: 0.6,
      metalness: 0.9,
      roughness: 0.16,
    });
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.055, bladeLen), bladeMat);
    blade.position.set(0, 0.01, -0.1 - bladeLen / 2);
    swordPivot.add(blade);

    const bladeBase = new THREE.Object3D();
    bladeBase.position.set(0, 0, -0.18);
    const bladeTip = new THREE.Object3D();
    bladeTip.position.set(0, 0.01, -0.1 - bladeLen);
    swordPivot.add(bladeBase, bladeTip);

    // Foot ring aura (shows parry cooldown red ring on player, subtle stance ring on boss)
    const auraMat = new THREE.MeshBasicMaterial({
      color: isBoss ? 0x6b1d26 : 0x66b7ff,
      transparent: true,
      opacity: isBoss ? 0.16 : 0.22,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const auraRing = new THREE.Mesh(new THREE.RingGeometry(0.56, 0.68, 36), auraMat);
    auraRing.rotation.x = -Math.PI / 2;
    auraRing.position.y = 0.03;
    root.add(auraRing);

    const rig: FighterRig = {
      root,
      body,
      swordPivot,
      bladeMat,
      auraRing,
      auraMat,
      cape,
      bladeBase,
      bladeTip,
    };

    if (isBoss) {
      root.scale.setScalar(1.1);
      // Cross-flare glint telegraph mounted near boss blade tip
      const glintGroup = new THREE.Group();
      glintGroup.position.set(0, 0.02, -0.1 - bladeLen * 0.65);
      const glintMats: THREE.MeshBasicMaterial[] = [];
      for (const [rotZ, halfLen, halfW] of [
        [0, 0.68, 0.032],
        [Math.PI / 2, 0.68, 0.032],
        [Math.PI / 4, 0.34, 0.018],
        [-Math.PI / 4, 0.34, 0.018],
      ]) {
        const star = new THREE.Shape();
        star.moveTo(-halfLen, 0);
        star.lineTo(0, halfW);
        star.lineTo(halfLen, 0);
        star.lineTo(0, -halfW);
        star.closePath();
        const m = new THREE.MeshBasicMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        glintMats.push(m);
        const ray = new THREE.Mesh(new THREE.ShapeGeometry(star), m);
        ray.rotation.z = rotZ;
        glintGroup.add(ray);
      }
      const coreMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      glintMats.push(coreMat);
      glintGroup.add(new THREE.Mesh(new THREE.CircleGeometry(0.14, 16), coreMat));

      const glintLight = new THREE.PointLight(0xffffff, 0, 7, 1.5);
      glintGroup.add(glintLight);
      swordPivot.add(glintGroup);
      rig.glintGroup = glintGroup;
      rig.glintLight = glintLight;
      rig.glintMats = glintMats;
    }

    return rig;
  }

  private createRibbonTrail(defaultHex: number): RibbonTrail {
    const vertCount = TRAIL_SEGMENTS * 2;
    const positions = new Float32Array(vertCount * 3);
    const colors = new Float32Array(vertCount * 3);
    const indices: number[] = [];
    for (let i = 0; i < TRAIL_SEGMENTS - 1; i++) {
      const a = i * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setIndex(indices);

    const mat = new THREE.MeshBasicMaterial({
      color: defaultHex,
      vertexColors: true,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;

    const bases = Array.from({ length: TRAIL_SEGMENTS }, () => new THREE.Vector3());
    const tips = Array.from({ length: TRAIL_SEGMENTS }, () => new THREE.Vector3());
    return { mesh, geo, mat, bases, tips, positions, colors, head: 0 };
  }

  private clearTrail(trail: RibbonTrail): void {
    trail.positions.fill(0);
    trail.colors.fill(0);
    trail.geo.attributes.position.needsUpdate = true;
    trail.geo.attributes.color.needsUpdate = true;
  }

  private updateTrail(
    trail: RibbonTrail,
    baseObj: THREE.Object3D,
    tipObj: THREE.Object3D,
    emitting: boolean,
    colorHex: number,
  ): void {
    baseObj.getWorldPosition(this.tmpBase);
    tipObj.getWorldPosition(this.tmpTip);

    for (let i = TRAIL_SEGMENTS - 1; i > 0; i--) {
      trail.bases[i].copy(trail.bases[i - 1]);
      trail.tips[i].copy(trail.tips[i - 1]);
    }
    if (emitting) {
      trail.bases[0].copy(this.tmpBase);
      trail.tips[0].copy(this.tmpTip);
    } else if (trail.bases[0].distanceToSquared(trail.tips[0]) > 0.0001) {
      // Collapse trail smoothly when not swinging
      trail.bases[0].lerp(trail.tips[0], 0.35);
    }

    trail.mat.color.setHex(colorHex);
    for (let i = 0; i < TRAIL_SEGMENTS; i++) {
      const fade = Math.pow(1 - i / (TRAIL_SEGMENTS - 1), 1.4) * (emitting ? 1.35 : 0.45);
      const bi = i * 6;
      trail.positions[bi] = trail.bases[i].x;
      trail.positions[bi + 1] = trail.bases[i].y;
      trail.positions[bi + 2] = trail.bases[i].z;
      trail.positions[bi + 3] = trail.tips[i].x;
      trail.positions[bi + 4] = trail.tips[i].y;
      trail.positions[bi + 5] = trail.tips[i].z;

      const cBase = fade * 0.2;
      trail.colors[bi] = cBase;
      trail.colors[bi + 1] = cBase;
      trail.colors[bi + 2] = cBase;
      trail.colors[bi + 3] = fade;
      trail.colors[bi + 4] = fade;
      trail.colors[bi + 5] = fade;
    }

    trail.geo.attributes.position.needsUpdate = true;
    trail.geo.attributes.color.needsUpdate = true;
  }

  private buildSparksPool(): void {
    const geo = new THREE.BoxGeometry(0.024, 0.024, 0.28);
    for (let i = 0; i < SPARK_COUNT; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffdf8e,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.sparks.push({ mesh, vel: new THREE.Vector3(), life: 0, maxLife: 0.4 });
    }
  }

  private spawnSparks(origin: THREE.Vector3, count: number, colorHex: number, power = 1): void {
    let spawned = 0;
    for (const s of this.sparks) {
      if (s.life > 0) continue;
      s.mesh.visible = true;
      s.mesh.position.copy(origin);
      const theta = Math.random() * Math.PI * 2;
      const phi = (Math.random() - 0.35) * Math.PI * 0.85;
      const speed = (5.5 + Math.random() * 8.5) * power;
      s.vel.set(
        Math.cos(theta) * Math.cos(phi) * speed,
        Math.sin(phi) * speed + 2.2,
        Math.sin(theta) * Math.cos(phi) * speed * 0.7,
      );
      s.maxLife = 0.22 + Math.random() * 0.34;
      s.life = s.maxLife;
      const mat = s.mesh.material as THREE.MeshBasicMaterial;
      mat.color.setHex(colorHex).multiplyScalar(1.8);
      mat.opacity = 1;
      spawned++;
      if (spawned >= count) break;
    }
  }

  private updateSparks(dt: number): void {
    for (const s of this.sparks) {
      if (s.life <= 0) continue;
      s.life -= dt;
      if (s.life <= 0) {
        s.mesh.visible = false;
        continue;
      }
      s.vel.y -= 14 * dt;
      s.vel.multiplyScalar(Math.max(0, 1 - 1.8 * dt));
      s.mesh.position.addScaledVector(s.vel, dt);
      s.mesh.lookAt(
        s.mesh.position.x + s.vel.x,
        s.mesh.position.y + s.vel.y,
        s.mesh.position.z + s.vel.z,
      );
      const t = s.life / s.maxLife;
      (s.mesh.material as THREE.MeshBasicMaterial).opacity = t;
      s.mesh.scale.set(t, t, 0.5 + t * 1.1);
    }

    if (this.clashRingLife > 0) {
      this.clashRingLife = Math.max(0, this.clashRingLife - dt);
      const p = 1 - this.clashRingLife / 0.42;
      this.clashRing.scale.setScalar(0.5 + p * 7.2);
      this.clashRing.lookAt(this.camera.position);
      (this.clashRing.material as THREE.MeshBasicMaterial).opacity = (1 - p) * 0.9;
    } else {
      (this.clashRing.material as THREE.MeshBasicMaterial).opacity = 0;
    }

    if (this.feintRingLife > 0) {
      this.feintRingLife = Math.max(0, this.feintRingLife - dt);
      const p = 1 - this.feintRingLife / 0.28;
      this.feintRing.scale.setScalar(0.5 + p * 3.8);
      this.feintRing.lookAt(this.camera.position);
      (this.feintRing.material as THREE.MeshBasicMaterial).opacity = (1 - p) * 0.55;
    } else {
      (this.feintRing.material as THREE.MeshBasicMaterial).opacity = 0;
    }
  }

  private updateFighterPose(
    rig: FighterRig,
    fighter: CombatEngine['player'],
    isPlayer: boolean,
    dt: number,
  ): void {
    const lerp = 1 - Math.exp(-16 * Math.max(dt, 0.008));
    const p = fighter.stateProgress;
    const breath = Math.sin(this.visualTime * (isPlayer ? 2.1 : 1.7)) * 0.025;

    let targetX = 0;
    let targetZ = isPlayer ? 1.85 : -1.85;
    let bodyTiltX = 0;
    let bodyTiltZ = 0;
    let bodyYaw = 0;
    let sx = 0.22;
    let sy = -0.35;
    let sz = -0.2;

    switch (fighter.state) {
      case 'IDLE':
        bodyTiltX = 0.06;
        sx = 0.26 + breath;
        sy = -0.45;
        sz = -0.35;
        break;
      case 'WINDUP': {
        const heavy = fighter.activeAttack?.spec.type === 'HEAVY';
        const red = fighter.activeAttack?.spec.type === 'RED';
        targetZ += isPlayer ? -0.18 * p : 0.22 * p;
        bodyTiltX = heavy ? -0.28 * p : -0.14 * p;
        bodyYaw = heavy ? -0.85 * p : red ? 0.72 * p : -0.58 * p;
        sx = heavy ? 1.35 * p + 0.3 : 0.8 * p;
        sy = heavy ? -1.4 : -1.25;
        sz = heavy ? -0.9 : -0.4;
        break;
      }
      case 'ACTIVE': {
        targetZ += isPlayer ? -0.68 : 0.78;
        bodyTiltX = 0.28;
        bodyYaw = 0.65;
        sx = -0.45;
        sy = 1.15;
        sz = 0.45;
        break;
      }
      case 'RECOVERY':
        targetZ += isPlayer ? -0.24 * (1 - p) : 0.28 * (1 - p);
        bodyTiltX = 0.14 * (1 - p);
        bodyYaw = 0.38 * (1 - p);
        sx = -0.2;
        sy = 0.65;
        sz = 0.25;
        break;
      case 'PARRY_ACTIVE':
        bodyTiltX = -0.06;
        bodyYaw = 0.24;
        sx = 0.65;
        sy = 0.65;
        sz = -0.95;
        break;
      case 'BLOCK':
        bodyTiltX = -0.1;
        bodyYaw = 0.2;
        sx = 0.5;
        sy = 0.52;
        sz = -0.78;
        break;
      case 'COUNTER_WINDOW':
        targetZ += isPlayer ? -0.2 : 0;
        bodyTiltX = 0.12;
        bodyYaw = -0.35;
        sx = 0.42;
        sy = -0.78;
        sz = -0.35;
        break;
      case 'PARRY_WHIFF':
        bodyTiltX = 0.24;
        bodyYaw = 0.55;
        sx = -0.75;
        sy = 1.25;
        sz = 0.3;
        break;
      case 'DODGE': {
        const arc = Math.sin(p * Math.PI);
        targetX += this.dodgeDir * 1.45 * arc;
        targetZ += isPlayer ? 0.35 * arc : 0;
        bodyTiltZ = -this.dodgeDir * 0.42 * arc;
        bodyTiltX = 0.28 * arc;
        sx = -0.35;
        sy = -0.8;
        sz = -0.45;
        break;
      }
      case 'FEINT_CANCEL':
        targetZ += isPlayer ? 0 : 0.25;
        bodyTiltX = -0.18;
        bodyYaw = 0.35;
        sx = 0.1;
        sy = -0.25;
        sz = -0.25;
        break;
      case 'STUNNED':
        targetZ += isPlayer ? 0.38 : -0.45;
        bodyTiltX = -0.32 + Math.sin(this.visualTime * 18) * 0.04;
        bodyTiltZ = Math.sin(this.visualTime * 14) * 0.08;
        sx = -0.6;
        sy = 1.1;
        sz = 0.6;
        break;
    }

    rig.root.position.x = THREE.MathUtils.lerp(rig.root.position.x, targetX, lerp);
    rig.root.position.z = THREE.MathUtils.lerp(rig.root.position.z, targetZ, lerp);
    rig.body.position.y = breath * 0.6;
    rig.body.rotation.x = THREE.MathUtils.lerp(rig.body.rotation.x, bodyTiltX, lerp);
    rig.body.rotation.y = THREE.MathUtils.lerp(rig.body.rotation.y, bodyYaw, lerp);
    rig.body.rotation.z = THREE.MathUtils.lerp(rig.body.rotation.z, bodyTiltZ, lerp);

    rig.swordPivot.rotation.x = THREE.MathUtils.lerp(rig.swordPivot.rotation.x, sx, lerp);
    rig.swordPivot.rotation.y = THREE.MathUtils.lerp(rig.swordPivot.rotation.y, sy, lerp);
    rig.swordPivot.rotation.z = THREE.MathUtils.lerp(rig.swordPivot.rotation.z, sz, lerp);

    // Cape flutter
    rig.cape.rotation.x = 0.22 + Math.abs(Math.sin(this.visualTime * 2.8)) * 0.16 + (fighter.state === 'DODGE' ? 0.45 : 0);

    // Visual cooldown & state glow on blade + foot ring
    if (isPlayer) {
      if (fighter.state === 'PARRY_WHIFF' || fighter.parryCooldown > 0) {
        const ratio = fighter.parryCooldown / COMBAT_CONFIG.parryCooldown;
        rig.bladeMat.emissive.setHex(0x8a111a);
        rig.bladeMat.emissiveIntensity = 0.25 + ratio * 0.65;
        rig.auraMat.color.setHex(0xff2a3a);
        rig.auraMat.opacity = 0.25 + ratio * 0.55;
        rig.auraRing.scale.setScalar(0.85 + ratio * 0.28);
      } else if (fighter.state === 'PARRY_ACTIVE') {
        rig.bladeMat.emissive.setHex(0xe8f7ff);
        rig.bladeMat.emissiveIntensity = 2.6;
        rig.auraMat.color.setHex(0xd4f1ff);
        rig.auraMat.opacity = 0.85;
        rig.auraRing.scale.setScalar(1.18);
      } else if (fighter.state === 'COUNTER_WINDOW') {
        rig.bladeMat.emissive.setHex(0xffdf82);
        rig.bladeMat.emissiveIntensity = 2.3;
        rig.auraMat.color.setHex(0xffdf82);
        rig.auraMat.opacity = 0.65 + Math.sin(this.visualTime * 20) * 0.2;
        rig.auraRing.scale.setScalar(1.12);
      } else {
        rig.bladeMat.emissive.setHex(0x3a70a8);
        rig.bladeMat.emissiveIntensity = 0.72;
        rig.auraMat.color.setHex(0x66b7ff);
        rig.auraMat.opacity = 0.18;
        rig.auraRing.scale.setScalar(1.0);
      }
    } else if (fighter.state === 'STUNNED') {
      rig.bladeMat.emissive.setHex(0xffb444);
      rig.bladeMat.emissiveIntensity = 0.4;
      rig.auraMat.color.setHex(0xffc966);
      rig.auraMat.opacity = 0.6 + Math.sin(this.visualTime * 18) * 0.22;
    } else if (fighter.state === 'WINDUP' && fighter.activeAttack) {
      const c = this.attackColor(fighter.activeAttack.spec.type);
      rig.bladeMat.emissive.setHex(c);
      rig.bladeMat.emissiveIntensity = 1.6 + fighter.stateProgress * 1.4;
      rig.auraMat.color.setHex(c);
      rig.auraMat.opacity = 0.35 + fighter.stateProgress * 0.4;
    } else {
      rig.bladeMat.emissive.setHex(0x36222c);
      rig.bladeMat.emissiveIntensity = 0.45;
      rig.auraMat.color.setHex(0x7a1c28);
      rig.auraMat.opacity = 0.16;
    }
  }

  private updateBossGlint(engine: CombatEngine): void {
    const group = this.bossRig.glintGroup;
    const mats = this.bossRig.glintMats;
    const light = this.bossRig.glintLight;
    if (!group || !mats || !light) return;

    if (engine.boss.state === 'WINDUP' && engine.boss.activeAttack) {
      const type = engine.boss.activeAttack.spec.type;
      const hex = this.attackColor(type);
      const p = engine.boss.stateProgress;
      const pulse = type === 'HEAVY' ? 0.9 + Math.sin(this.visualTime * 36) * 0.2 : 1;
      const scale = (0.55 + Math.sin(p * Math.PI) * 1.15) * (type === 'HEAVY' ? 1.35 : 1) * pulse;
      group.lookAt(this.camera.position);
      group.scale.setScalar(scale);
      const boost = type === 'NORMAL' ? 1.7 : 2.5;
      for (const m of mats) {
        m.color.setHex(hex).multiplyScalar(boost);
        m.opacity = Math.min(1, 0.35 + Math.sin(p * Math.PI) * 0.85);
      }
      light.color.setHex(hex);
      light.intensity = (type === 'NORMAL' ? 4 : 9) * Math.sin(p * Math.PI);
    } else {
      for (const m of mats) m.opacity = 0;
      light.intensity = 0;
    }
  }

  private updateEnvironment(dt: number): void {
    // Sway bamboo stalks softly in wind
    for (let i = 0; i < this.bambooBase.length; i++) {
      const b = this.bambooBase[i];
      this.dummy.position.set(b.x, 0, b.z);
      this.dummy.rotation.set(
        Math.sin(this.visualTime * 0.65 + b.phase) * 0.02,
        0,
        Math.cos(this.visualTime * 0.55 + b.phase) * 0.032,
      );
      this.dummy.scale.set(b.r, b.h, b.r);
      this.dummy.updateMatrix();
      this.bambooMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.bambooMesh.instanceMatrix.needsUpdate = true;

    // Falling leaves drifting diagonally across moonlight
    for (let i = 0; i < this.leafData.length; i++) {
      const l = this.leafData[i];
      l.pos.x += (l.vel.x + Math.sin(this.visualTime * 1.3 + i) * 0.35) * dt;
      l.pos.y += l.vel.y * dt;
      l.pos.z += l.vel.z * dt;
      l.rot.x += l.spin.x * dt;
      l.rot.y += l.spin.y * dt;
      l.rot.z += l.spin.z * dt;

      if (l.pos.y < 0.05 || l.pos.x < -12) {
        l.pos.set(10 + Math.random() * 6, 6 + Math.random() * 5, (Math.random() - 0.5) * 18 - 2);
      }

      this.dummy.position.copy(l.pos);
      this.dummy.rotation.copy(l.rot);
      this.dummy.scale.setScalar(l.scale);
      this.dummy.updateMatrix();
      this.leavesMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.leavesMesh.instanceMatrix.needsUpdate = true;
  }

  private updateCamera(engine: CombatEngine, dt: number, hitStop: boolean, timeScale: number): void {
    this.zoomBoost = Math.max(0, this.zoomBoost - dt * (hitStop ? 0 : 1.6));
    this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 1.85);

    const slowFactor = timeScale < 0.9 ? 0.55 : 0;
    const zoom = Math.max(this.zoomBoost, slowFactor);

    const px = this.playerRig.root.position.x * 0.25;
    const sway = Math.sin(this.visualTime * 0.45) * 0.14;
    const targetPosX = 3.15 + px - zoom * 0.95 + sway;
    const targetPosY = 2.32 - zoom * 0.34;
    const targetPosZ = 5.35 - zoom * 1.45;

    const camLerp = 1 - Math.exp(-8 * dt);
    this.camera.position.x = THREE.MathUtils.lerp(this.camera.position.x, targetPosX, camLerp);
    this.camera.position.y = THREE.MathUtils.lerp(this.camera.position.y, targetPosY, camLerp);
    this.camera.position.z = THREE.MathUtils.lerp(this.camera.position.z, targetPosZ, camLerp);

    const sx = (Math.random() - 0.5) * this.shakeIntensity;
    const sy = (Math.random() - 0.5) * this.shakeIntensity;
    this.camera.lookAt(
      -0.15 + this.playerRig.root.position.x * 0.15 + sx,
      1.32 - zoom * 0.06 + sy,
      -0.45 - engine.boss.stateProgress * 0.08,
    );
  }
}
