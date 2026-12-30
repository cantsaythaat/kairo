import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { AttackType } from '../combat/CombatConfig';
import type { CombatEngine } from '../combat/CombatEngine';
import type { DuelTheme } from '../ui/HUD';
import { FighterRig } from './FighterRig';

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
const SPARK_COUNT = 64;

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
  private tmpGuard = new THREE.Vector3();
  private tmpColor = new THREE.Color();

  private shakeIntensity = 0;
  private zoomBoost = 0;
  private dodgeDir = 1;
  private visualTime = 0;
  private cooldownSparkTimer = 0;
  private glintType: AttackType = 'NORMAL';
  private unsubscribers: Array<() => void> = [];
  private onFlashRequest: (() => void) | null = null;

  private bambooMesh!: THREE.InstancedMesh;
  private bambooBase: Array<{ x: number; z: number; h: number; r: number; phase: number }> = [];

  private theme: DuelTheme = 'sumie';
  private hemiLight!: THREE.HemisphereLight;
  private moonLight!: THREE.DirectionalLight;
  private fillLight!: THREE.DirectionalLight;
  private rimLight!: THREE.DirectionalLight;
  private moonMesh!: THREE.Mesh;
  private groundMat!: THREE.MeshStandardMaterial;
  private toriiMat!: THREE.MeshStandardMaterial;
  private bambooMat!: THREE.MeshStandardMaterial;
  private stoneMat!: THREE.MeshStandardMaterial;
  private emberMat!: THREE.MeshBasicMaterial;
  private lanternLights: THREE.PointLight[] = [];

  constructor(container: HTMLElement, onFlashRequest?: () => void, initialTheme: DuelTheme = 'sumie') {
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
    this.camera.position.set(3.15, 2.18, 5.25);

    try {
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.bloomPass = new UnrealBloomPass(
        new THREE.Vector2(width, height),
        0.46,
        0.34,
        0.92,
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

    this.playerRig = new FighterRig('player');
    this.playerRig.root.position.set(0, 0, 1.85);
    this.scene.add(this.playerRig.root);

    this.bossRig = new FighterRig('boss');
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
    this.setTheme(initialTheme);
    window.addEventListener('resize', this.handleResize);
  }

  setTheme(theme: DuelTheme): void {
    this.theme = theme;
    const isSnow = theme === 'snow';

    const bgHex = isSnow ? 0xd7dce0 : 0x0c0b0a;
    (this.scene.background as THREE.Color).setHex(bgHex);
    const fog = this.scene.fog as THREE.FogExp2;
    fog.color.setHex(bgHex);
    fog.density = isSnow ? 0.038 : 0.033;

    if (isSnow) {
      this.hemiLight.color.setHex(0xf2f5f8);
      this.hemiLight.groundColor.setHex(0x6b7682);
      this.hemiLight.intensity = 1.75;

      this.moonLight.color.setHex(0xf8fafc);
      this.moonLight.intensity = 1.8;

      this.fillLight.color.setHex(0xb4c2cf);
      this.fillLight.intensity = 0.9;

      this.rimLight.color.setHex(0xffffff);
      this.rimLight.intensity = 0.45;

      this.moonMesh.visible = false;
      this.groundMat.color.setHex(0xc8d2dc);
      this.groundMat.roughness = 0.36;
      this.groundMat.metalness = 0.34;

      this.toriiMat.color.setHex(0x8c201b);
      this.bambooMat.color.setHex(0x1b2622);
      this.stoneMat.color.setHex(0x6d757f);
      this.emberMat.color.setRGB(1.3, 0.55, 0.22);
      for (const l of this.lanternLights) l.intensity = 2.2;

      this.renderer.toneMappingExposure = 1.02;
      if (this.bloomPass) {
        this.bloomPass.strength = 0.16;
        this.bloomPass.threshold = 1.08;
      }
    } else {
      this.hemiLight.color.setHex(0x7c7466);
      this.hemiLight.groundColor.setHex(0x141210);
      this.hemiLight.intensity = 0.98;

      this.moonLight.color.setHex(0xeae3d2);
      this.moonLight.intensity = 2.65;

      this.fillLight.color.setHex(0x4b463e);
      this.fillLight.intensity = 0.82;

      this.rimLight.color.setHex(0xdfd3bc);
      this.rimLight.intensity = 0.7;

      this.moonMesh.visible = true;
      (this.moonMesh.material as THREE.MeshBasicMaterial).color.setRGB(0.76, 0.72, 0.64);
      this.groundMat.color.setHex(0xd6cfc4);
      this.groundMat.roughness = 0.44;
      this.groundMat.metalness = 0.44;

      this.toriiMat.color.setHex(0x6c1d1a);
      this.bambooMat.color.setHex(0x121714);
      this.stoneMat.color.setHex(0x282624);
      this.emberMat.color.setRGB(2.4, 0.92, 0.3);
      for (const l of this.lanternLights) l.intensity = 8.0;

      this.renderer.toneMappingExposure = 1.12;
      if (this.bloomPass) {
        this.bloomPass.strength = 0.36;
        this.bloomPass.threshold = 0.92;
      }
    }

    // Recolor falling particles: pale ash & vermilion petals (Sumi-e) vs snow & crimson maple (Snow)
    const leafPalette = isSnow
      ? [0xffffff, 0xf2f5f8, 0xc42520, 0xe8edf2, 0xa81c18]
      : [0xede6d6, 0xd8cec0, 0xc9312a, 0xb8aa96];
    const leafMat = this.leavesMesh.material as THREE.MeshBasicMaterial;
    leafMat.color.setHex(0xffffff);
    leafMat.opacity = isSnow ? 0.92 : 0.84;
    for (let i = 0; i < LEAF_COUNT; i++) {
      this.tmpColor.setHex(leafPalette[i % leafPalette.length]);
      this.leavesMesh.setColorAt(i, this.tmpColor);
    }
    if (this.leavesMesh.instanceColor) {
      this.leavesMesh.instanceColor.needsUpdate = true;
    }

    this.playerRig.setTheme(theme);
    this.bossRig.setTheme(theme);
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
      events.on('parry_cooldown_end', (ev) => {
        if (ev.fighter === 'player') {
          this.playerRig.triggerReadyGlint();
        }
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

    this.playerRig.update(engine.player, true, this.dodgeDir, this.visualTime, animDt);
    this.bossRig.update(engine.boss, false, this.dodgeDir, this.visualTime, animDt);

    // Diegetic parry cooldown feedback: sparse dull red sparks falling from player's blade guard
    if (!hitStop && (engine.player.state === 'PARRY_WHIFF' || engine.player.parryCooldown > 0)) {
      this.cooldownSparkTimer -= dt;
      if (this.cooldownSparkTimer <= 0) {
        this.cooldownSparkTimer = 0.13 + Math.random() * 0.09;
        this.playerRig.getGuardWorldPosition(this.tmpGuard);
        this.spawnCooldownEmber(this.tmpGuard);
      }
    } else {
      this.cooldownSparkTimer = 0;
    }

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
    // Hemisphere + back rim key + side fill + silhouette separation rim
    const hemi = new THREE.HemisphereLight(0x7c7466, 0x141210, 0.98);
    this.hemiLight = hemi;
    this.scene.add(hemi);

    const moonLight = new THREE.DirectionalLight(0xeae3d2, 2.65);
    moonLight.position.set(-4, 11, -13);
    this.moonLight = moonLight;
    this.scene.add(moonLight);

    const fill = new THREE.DirectionalLight(0x4b463e, 0.82);
    fill.position.set(5, 4, 8);
    this.fillLight = fill;
    this.scene.add(fill);

    const rim = new THREE.DirectionalLight(0xdfd3bc, 0.7);
    rim.position.set(-8, 6, 4);
    this.rimLight = rim;
    this.scene.add(rim);

    // Moon positioned cleanly in upper-left sky, clear of top edge, boss HP bar, and center glints
    const moon = new THREE.Mesh(
      new THREE.CircleGeometry(2.3, 48),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0.76, 0.72, 0.64), fog: false }),
    );
    moon.position.set(-28.0, 6.2, -25.0);
    moon.lookAt(this.camera.position);
    this.moonMesh = moon;
    this.scene.add(moon);

    // Wet dark stone floor
    const { map, roughnessMap } = this.createWetStoneTextures();
    const groundMat = new THREE.MeshStandardMaterial({
      map,
      roughnessMap,
      roughness: 0.44,
      metalness: 0.44,
    });
    this.groundMat = groundMat;
    const ground = new THREE.Mesh(new THREE.CircleGeometry(24, 64), groundMat);
    ground.rotation.x = -Math.PI / 2;
    this.scene.add(ground);

    // Torii gate silhouette framed dead-center behind the duelists from 3/4 camera
    const toriiMat = new THREE.MeshStandardMaterial({
      color: 0x6c1d1a,
      roughness: 0.76,
      metalness: 0.14,
    });
    this.toriiMat = toriiMat;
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
    const stoneMat = new THREE.MeshStandardMaterial({ color: 0x282624, roughness: 0.9 });
    const emberMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 0.92, 0.3) });
    this.stoneMat = stoneMat;
    this.emberMat = emberMat;
    for (const [lx, lz] of [
      [-8.6, -5.6],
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
      const warmLight = new THREE.PointLight(0xff8432, 8.0, 16, 1.5);
      warmLight.position.set(0, 1.85, 0);
      this.lanternLights.push(warmLight);
      lantern.add(base, shaft, fireBox, roof, warmLight);
      this.scene.add(lantern);
    }

    // Bamboo silhouettes (InstancedMesh)
    const stalkCount = 56;
    const stalkGeo = new THREE.CylinderGeometry(0.06, 0.11, 1, 6);
    stalkGeo.translate(0, 0.5, 0);
    const stalkMat = new THREE.MeshStandardMaterial({ color: 0x121714, roughness: 0.88 });
    this.bambooMat = stalkMat;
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
      opacity: 0.48,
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

      const cBase = fade * 0.04;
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

  private spawnCooldownEmber(origin: THREE.Vector3): void {
    for (const s of this.sparks) {
      if (s.life > 0) continue;
      s.mesh.visible = true;
      s.mesh.position.set(
        origin.x + (Math.random() - 0.5) * 0.14,
        origin.y + (Math.random() - 0.5) * 0.12,
        origin.z + (Math.random() - 0.5) * 0.14,
      );
      s.vel.set(
        (Math.random() - 0.5) * 1.1,
        0.4 + Math.random() * 0.9,
        (Math.random() - 0.5) * 1.1,
      );
      s.maxLife = 0.28 + Math.random() * 0.22;
      s.life = s.maxLife;
      const mat = s.mesh.material as THREE.MeshBasicMaterial;
      mat.color.setHex(0xb8242e).multiplyScalar(0.85);
      mat.opacity = 0.72;
      break;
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

  private updateBossGlint(engine: CombatEngine): void {
    const group = this.bossRig.glintGroup;
    const mats = this.bossRig.glintMats;
    const haloMat = this.bossRig.glintHaloMat;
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
      const isSnow = this.theme === 'snow';
      const boost = isSnow ? (type === 'NORMAL' ? 1.4 : 2.1) : type === 'NORMAL' ? 2.6 : 3.4;
      const opacity = Math.min(1, 0.35 + Math.sin(p * Math.PI) * 0.85);
      for (const m of mats) {
        m.blending = isSnow ? THREE.NormalBlending : THREE.AdditiveBlending;
        m.color.setHex(hex).multiplyScalar(boost);
        m.opacity = opacity;
      }
      if (haloMat) {
        haloMat.opacity = isSnow ? opacity * 0.68 : 0;
      }
      light.color.setHex(hex);
      light.intensity = (type === 'NORMAL' ? 4.5 : 9) * Math.sin(p * Math.PI) * (isSnow ? 0.55 : 1);
    } else {
      for (const m of mats) m.opacity = 0;
      if (haloMat) haloMat.opacity = 0;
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
    const targetPosY = 2.18 - zoom * 0.3;
    const targetPosZ = 5.25 - zoom * 1.4;

    const camLerp = 1 - Math.exp(-8 * dt);
    this.camera.position.x = THREE.MathUtils.lerp(this.camera.position.x, targetPosX, camLerp);
    this.camera.position.y = THREE.MathUtils.lerp(this.camera.position.y, targetPosY, camLerp);
    this.camera.position.z = THREE.MathUtils.lerp(this.camera.position.z, targetPosZ, camLerp);

    const sx = (Math.random() - 0.5) * this.shakeIntensity;
    const sy = (Math.random() - 0.5) * this.shakeIntensity;
    this.camera.lookAt(
      -0.2 + this.playerRig.root.position.x * 0.15 + sx,
      1.18 - zoom * 0.06 + sy,
      -0.4 - engine.boss.stateProgress * 0.08,
    );
  }
}
