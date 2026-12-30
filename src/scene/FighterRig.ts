import * as THREE from 'three';
import { COMBAT_CONFIG } from '../combat/CombatConfig';
import type { FighterFSM } from '../combat/FighterFSM';
import type { DuelTheme } from '../ui/HUD';

const UPPER_ARM_LEN = 0.29;
const FOREARM_LEN = 0.27;
const THIGH_LEN = 0.42;
const SHIN_LEN = 0.41;

export class FighterRig {
  readonly side: 'player' | 'boss';
  readonly root = new THREE.Group();
  readonly bladeBase = new THREE.Object3D();
  readonly bladeTip = new THREE.Object3D();
  readonly guardAnchor = new THREE.Object3D();

  glintGroup?: THREE.Group;
  glintLight?: THREE.PointLight;
  glintMats?: THREE.MeshBasicMaterial[];
  glintHaloMat?: THREE.MeshBasicMaterial;

  private robeMat!: THREE.MeshStandardMaterial;
  private innerMat!: THREE.MeshStandardMaterial;
  private armorMat!: THREE.MeshStandardMaterial;
  private accentMat!: THREE.MeshStandardMaterial;
  private hatMat!: THREE.MeshStandardMaterial;
  private capeMat!: THREE.MeshStandardMaterial;
  private sodeMats: THREE.MeshStandardMaterial[] = [];

  private hipsGroup = new THREE.Group();
  private torsoGroup = new THREE.Group();
  private headGroup = new THREE.Group();
  private swordPivot = new THREE.Group();
  private rightGrip = new THREE.Object3D();
  private leftGrip = new THREE.Object3D();

  private rightUpperArm: THREE.Mesh;
  private rightForearm: THREE.Mesh;
  private rightHand: THREE.Mesh;
  private leftUpperArm: THREE.Mesh;
  private leftForearm: THREE.Mesh;
  private leftHand: THREE.Mesh;

  private rightThigh: THREE.Mesh;
  private rightShin: THREE.Mesh;
  private rightFoot: THREE.Mesh;
  private leftThigh: THREE.Mesh;
  private leftShin: THREE.Mesh;
  private leftFoot: THREE.Mesh;

  private capeSegs: THREE.Group[] = [];
  private bladeMat: THREE.MeshStandardMaterial;
  private edgeMat: THREE.MeshStandardMaterial;
  private readyGlintTimer = 0;

  // Reusable scratch vectors/quaternions for zero-GC IK per frame
  private upAxis = new THREE.Vector3(0, 1, 0);
  private tmpA = new THREE.Vector3();
  private tmpB = new THREE.Vector3();
  private tmpC = new THREE.Vector3();
  private tmpD = new THREE.Vector3();
  private tmpE = new THREE.Vector3();
  private tmpQ = new THREE.Quaternion();
  private rightShoulderLocal = new THREE.Vector3(0.24, 0.44, -0.02);
  private leftShoulderLocal = new THREE.Vector3(-0.24, 0.44, -0.02);
  private rightHipLocal = new THREE.Vector3(0.15, -0.03, 0);
  private leftHipLocal = new THREE.Vector3(-0.15, -0.03, 0);
  private armPoleR = new THREE.Vector3(0.45, -0.35, 0.25);
  private armPoleL = new THREE.Vector3(-0.45, -0.35, 0.25);
  private kneePoleR = new THREE.Vector3(0.08, 0.1, -1.0);
  private kneePoleL = new THREE.Vector3(-0.08, 0.1, -1.0);

  private prevRootX = 0;
  private prevRootZ = 0;
  private swayVelX = 0;
  private swayVelZ = 0;
  private smoothedYaw = 0;

  constructor(side: 'player' | 'boss') {
    this.side = side;
    const isBoss = side === 'boss';

    const robeColor = isBoss ? 0x160c0e : 0x161c26;
    const innerColor = isBoss ? 0x261215 : 0x222c3c;
    const armorColor = isBoss ? 0x181414 : 0x202630;
    const accentColor = isBoss ? 0x8f201d : 0x4b5c70;
    const hatColor = isBoss ? 0x1b1514 : 0x282725;
    const goldColor = 0xc59a4b;

    const robeMat = new THREE.MeshStandardMaterial({ color: robeColor, roughness: 0.78, metalness: 0.1 });
    const innerMat = new THREE.MeshStandardMaterial({ color: innerColor, roughness: 0.82, metalness: 0.08 });
    const armorMat = new THREE.MeshStandardMaterial({ color: armorColor, roughness: 0.52, metalness: 0.44 });
    const accentMat = new THREE.MeshStandardMaterial({ color: accentColor, roughness: 0.62, metalness: 0.18 });
    const hatMat = new THREE.MeshStandardMaterial({
      color: hatColor,
      roughness: 0.64,
      metalness: 0.2,
      side: THREE.DoubleSide,
    });
    this.robeMat = robeMat;
    this.innerMat = innerMat;
    this.armorMat = armorMat;
    this.accentMat = accentMat;
    this.hatMat = hatMat;
    const goldMat = new THREE.MeshStandardMaterial({ color: goldColor, roughness: 0.28, metalness: 0.85 });
    const skinMaskMat = new THREE.MeshStandardMaterial({ color: 0x0d0f14, roughness: 0.7, metalness: 0.25 });

    // Hips & pelvis anchor
    this.hipsGroup.position.set(0, 0.79, 0);
    this.root.add(this.hipsGroup);

    const pelvis = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.22, 0.18, 12), robeMat);
    pelvis.scale.set(1.06, 1, 0.82);
    this.hipsGroup.add(pelvis);

    // Obi waist sash
    const obi = new THREE.Mesh(new THREE.CylinderGeometry(0.205, 0.21, 0.13, 14), accentMat);
    obi.position.y = 0.06;
    obi.scale.set(1.08, 1, 0.86);
    this.hipsGroup.add(obi);

    // Kusazuri tasset armor flaps around hips
    for (const [ang, zOff, xOff] of [
      [0, -0.17, 0],
      [Math.PI, 0.17, 0],
      [-Math.PI / 2, 0, -0.22],
      [Math.PI / 2, 0, 0.22],
    ]) {
      const flap = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.28, 0.03), armorMat);
      flap.position.set(xOff, -0.1, zOff);
      flap.rotation.y = ang;
      flap.rotation.x = ang === Math.PI ? -0.12 : ang === 0 ? 0.12 : 0.0;
      if (Math.abs(ang) === Math.PI / 2) {
        flap.rotation.z = ang > 0 ? 0.14 : -0.14;
      }
      this.hipsGroup.add(flap);
    }

    // Articulated hakama legs (attached to root so IK plants feet firmly on stone floor)
    const legThighGeo = new THREE.CylinderGeometry(0.115, 0.145, 1, 10);
    const legShinGeo = new THREE.CylinderGeometry(0.09, 0.055, 1, 10);
    const footGeo = new THREE.BoxGeometry(0.09, 0.05, 0.24);
    footGeo.translate(0, 0.025, -0.05);

    this.rightThigh = new THREE.Mesh(legThighGeo, robeMat);
    this.rightShin = new THREE.Mesh(legShinGeo, innerMat);
    this.rightFoot = new THREE.Mesh(footGeo, armorMat);
    this.leftThigh = new THREE.Mesh(legThighGeo, robeMat);
    this.leftShin = new THREE.Mesh(legShinGeo, innerMat);
    this.leftFoot = new THREE.Mesh(footGeo, armorMat);
    this.root.add(
      this.rightThigh,
      this.rightShin,
      this.rightFoot,
      this.leftThigh,
      this.leftShin,
      this.leftFoot,
    );

    // Torso group (twists independently at the waist)
    this.torsoGroup.position.set(0, 0.08, 0);
    this.hipsGroup.add(this.torsoGroup);

    // Sculpted chest cuirass (do)
    const chest = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.175, 0.48, 12), armorMat);
    chest.position.y = 0.26;
    chest.scale.set(1.12, 1, 0.78);
    this.torsoGroup.add(chest);

    const chestTrim = new THREE.Mesh(new THREE.TorusGeometry(0.21, 0.014, 6, 18), accentMat);
    chestTrim.rotation.x = Math.PI / 2;
    chestTrim.position.y = 0.47;
    chestTrim.scale.set(1.1, 0.76, 1);
    this.torsoGroup.add(chestTrim);

    // Upper garment collar (kosode V-neck)
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.16, 0.14, 10), innerMat);
    collar.position.y = 0.51;
    this.torsoGroup.add(collar);

    // Curved slanted sode shoulder armor plates (arc segments, not boxy cubes)
    const sodeArcGeo = new THREE.CylinderGeometry(0.17, 0.22, 0.27, 10, 1, true, -0.9, 1.8);
    for (const s of [-1, 1]) {
      const sodeGroup = new THREE.Group();
      sodeGroup.position.set(s * 0.24, 0.46, 0);
      sodeGroup.rotation.z = s * 0.58;
      sodeGroup.rotation.y = s * (Math.PI / 2);
      const sodeMat = accentMat.clone();
      sodeMat.side = THREE.DoubleSide;
      this.sodeMats.push(sodeMat);
      const plate = new THREE.Mesh(sodeArcGeo, sodeMat);
      const trim = new THREE.Mesh(
        new THREE.TorusGeometry(0.185, 0.011, 6, 12, 1.8),
        goldMat,
      );
      trim.rotation.x = Math.PI / 2;
      trim.rotation.z = Math.PI / 2 - 0.9;
      trim.position.y = -0.13;
      sodeGroup.add(plate, trim);
      this.torsoGroup.add(sodeGroup);
    }

    // 4-segment hinged haori cloak trailing from upper back
    const capeMat = new THREE.MeshStandardMaterial({
      color: isBoss ? 0x451214 : 0x1a1e26,
      roughness: 0.88,
      metalness: 0.06,
      side: THREE.DoubleSide,
    });
    this.capeMat = capeMat;
    const segWidths = [0.44, 0.56, 0.68, 0.78];
    const segLen = 0.26;
    let capeParent: THREE.Object3D = this.torsoGroup;
    for (let i = 0; i < segWidths.length; i++) {
      const seg = new THREE.Group();
      seg.position.set(0, i === 0 ? 0.5 : -segLen, i === 0 ? 0.17 : 0);
      const panel = new THREE.Mesh(new THREE.PlaneGeometry(segWidths[i], segLen + 0.03), capeMat);
      panel.position.y = -segLen / 2;
      seg.add(panel);
      capeParent.add(seg);
      this.capeSegs.push(seg);
      capeParent = seg;
    }

    // Head, menpo mask & gracefully curved kasa hat (LatheGeometry)
    this.headGroup.position.set(0, 0.62, -0.01);
    this.torsoGroup.add(this.headGroup);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.125, 14, 12), skinMaskMat);
    head.scale.set(0.95, 1.08, 1.0);
    this.headGroup.add(head);

    const menpo = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.075, 0.09, 10), armorMat);
    menpo.position.set(0, -0.055, -0.04);
    this.headGroup.add(menpo);

    // Subtle glowing narrow eyes under brim (boss only)
    if (isBoss) {
      const eyeMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.0, 0.35, 0.2) });
      for (const s of [-1, 1]) {
        const eye = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.008, 0.01), eyeMat);
        eye.position.set(s * 0.042, 0.015, -0.118);
        eye.rotation.z = -s * 0.16;
        this.headGroup.add(eye);
      }
    }

    // Curved woven kasa hat
    const kasaScale = isBoss ? 1.1 : 1.0;
    const kasaPts = [
      new THREE.Vector2(0.0, 0.18),
      new THREE.Vector2(0.07, 0.16),
      new THREE.Vector2(0.19, 0.105),
      new THREE.Vector2(0.35, 0.03),
      new THREE.Vector2(0.49, -0.018),
      new THREE.Vector2(0.51, -0.03),
    ];
    const kasa = new THREE.Mesh(new THREE.LatheGeometry(kasaPts, 28), hatMat);
    kasa.position.y = 0.085;
    kasa.scale.setScalar(kasaScale);
    this.headGroup.add(kasa);

    const kasaRim = new THREE.Mesh(new THREE.TorusGeometry(0.505 * kasaScale, 0.009, 6, 32), isBoss ? goldMat : armorMat);
    kasaRim.rotation.x = Math.PI / 2;
    kasaRim.position.y = 0.056;
    this.headGroup.add(kasaRim);

    if (isBoss) {
      // Swept crescent kuwagata horns
      for (const s of [-1, 1]) {
        const curve = new THREE.QuadraticBezierCurve3(
          new THREE.Vector3(s * 0.04, 0.21, -0.13),
          new THREE.Vector3(s * 0.22, 0.28, -0.17),
          new THREE.Vector3(s * 0.2, 0.45, -0.14),
        );
        const horn = new THREE.Mesh(new THREE.TubeGeometry(curve, 12, 0.015, 6, false), goldMat);
        this.headGroup.add(horn);
      }
    }

    // Hierarchical arms (positioned via 2-bone IK to grip anchors on katana hilt)
    const upperArmGeo = new THREE.CylinderGeometry(0.058, 0.052, 1, 8);
    const forearmGeo = new THREE.CylinderGeometry(0.048, 0.038, 1, 8);
    const handGeo = new THREE.SphereGeometry(0.042, 8, 8);

    this.rightUpperArm = new THREE.Mesh(upperArmGeo, innerMat);
    this.rightForearm = new THREE.Mesh(forearmGeo, armorMat);
    this.rightHand = new THREE.Mesh(handGeo, skinMaskMat);
    this.leftUpperArm = new THREE.Mesh(upperArmGeo, innerMat);
    this.leftForearm = new THREE.Mesh(forearmGeo, armorMat);
    this.leftHand = new THREE.Mesh(handGeo, skinMaskMat);
    this.torsoGroup.add(
      this.rightUpperArm,
      this.rightForearm,
      this.rightHand,
      this.leftUpperArm,
      this.leftForearm,
      this.leftHand,
    );

    // Katana pivot anchored inside torsoGroup so both hands stay locked on the hilt
    this.torsoGroup.add(this.swordPivot);

    const bladeLen = isBoss ? 1.48 : 1.28;
    const { bladeMat, edgeMat } = this.buildCurvedKatana(bladeLen, isBoss, goldMat);
    this.bladeMat = bladeMat;
    this.edgeMat = edgeMat;

    if (isBoss) {
      this.root.scale.setScalar(1.1);
      // Tapered 4-point diamond star glint mounted near upper third of curved blade
      const glintGroup = new THREE.Group();
      glintGroup.position.set(0, 0.045, -0.14 - bladeLen * 0.65);
      const glintMats: THREE.MeshBasicMaterial[] = [];
      for (const [rotZ, halfLen, halfW] of [
        [0, 0.72, 0.03],
        [Math.PI / 2, 0.72, 0.03],
        [Math.PI / 4, 0.36, 0.017],
        [-Math.PI / 4, 0.36, 0.017],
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
      // Subtle dark ink halo behind the glint (enabled in Snow Dawn for crisp high-key readability)
      const haloShape = new THREE.Shape();
      haloShape.moveTo(0, 0.34);
      haloShape.lineTo(0.34, 0);
      haloShape.lineTo(0, -0.34);
      haloShape.lineTo(-0.34, 0);
      haloShape.closePath();
      const glintHaloMat = new THREE.MeshBasicMaterial({
        color: 0x101318,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const haloMesh = new THREE.Mesh(new THREE.ShapeGeometry(haloShape), glintHaloMat);
      haloMesh.position.z = -0.015;
      glintGroup.add(haloMesh);

      const coreMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      glintMats.push(coreMat);
      glintGroup.add(new THREE.Mesh(new THREE.CircleGeometry(0.11, 16), coreMat));

      const glintLight = new THREE.PointLight(0xffffff, 0, 7, 1.5);
      glintGroup.add(glintLight);
      this.swordPivot.add(glintGroup);
      this.glintGroup = glintGroup;
      this.glintLight = glintLight;
      this.glintMats = glintMats;
      this.glintHaloMat = glintHaloMat;
    }

    // Initialize neutral placement
    this.prevRootX = this.root.position.x;
    this.prevRootZ = this.root.position.z;
  }

  setTheme(theme: DuelTheme): void {
    const isBoss = this.side === 'boss';
    if (theme === 'snow') {
      this.robeMat.color.setHex(isBoss ? 0x0d0e12 : 0x0e1015);
      this.innerMat.color.setHex(isBoss ? 0x161418 : 0x171b22);
      this.armorMat.color.setHex(isBoss ? 0x121317 : 0x14171d);
      const accent = isBoss ? 0x9e1f1c : 0x2a3442;
      this.accentMat.color.setHex(accent);
      for (const m of this.sodeMats) m.color.setHex(accent);
      this.hatMat.color.setHex(0x111317);
      this.capeMat.color.setHex(isBoss ? 0x2c0e11 : 0x12151b);
    } else {
      this.robeMat.color.setHex(isBoss ? 0x160c0e : 0x181f2b);
      this.innerMat.color.setHex(isBoss ? 0x261215 : 0x242e3e);
      this.armorMat.color.setHex(isBoss ? 0x1a1514 : 0x242a34);
      const accent = isBoss ? 0x8f201d : 0x52657a;
      this.accentMat.color.setHex(accent);
      for (const m of this.sodeMats) m.color.setHex(accent);
      this.hatMat.color.setHex(isBoss ? 0x1d1614 : 0x2c2a26);
      this.capeMat.color.setHex(isBoss ? 0x451214 : 0x1c212a);
    }
  }

  triggerReadyGlint(): void {
    this.readyGlintTimer = 0.28;
  }

  getGuardWorldPosition(out: THREE.Vector3): THREE.Vector3 {
    return this.guardAnchor.getWorldPosition(out);
  }

  update(
    fighter: FighterFSM,
    isPlayer: boolean,
    dodgeDir: number,
    visualTime: number,
    dt: number,
  ): void {
    const lerp = 1 - Math.exp(-16 * Math.max(dt, 0.008));
    const p = fighter.stateProgress;
    const breath = Math.sin(visualTime * (isPlayer ? 2.1 : 1.7));

    // Root world displacement
    let targetX = 0;
    let targetZ = isPlayer ? 1.85 : -1.85;

    // Hips height & stance
    let hipsY = 0.77 + breath * 0.014;
    let hipsPitch = 0.04;
    let hipsYaw = isPlayer ? -0.18 : -0.16;
    let hipsRoll = 0;

    // Torso twist independent of hips
    let torsoPitch = 0.1 + breath * 0.018;
    let torsoYaw = 0.08;
    let torsoRoll = 0;

    // Head tilt / hat knock
    let headPitch = -0.06;
    let headRoll = 0;
    let headYaw = -0.08;

    // Foot placement (in root local space, planted on floor y = 0.0)
    let leftFootZ = -0.24;
    let leftFootX = -0.19;
    let rightFootZ = 0.24;
    let rightFootX = 0.17;

    // Katana hilt position (in torsoGroup local space) + orientation (chudan-no-kamae default)
    let spX = 0.08;
    let spY = 0.18 + breath * 0.015;
    let spZ = -0.34;
    let sx = 0.14;
    let sy = -0.12;
    let sz = -0.08;

    switch (fighter.state) {
      case 'IDLE':
        // Classic chudan-no-kamae: blade level pointing toward opponent
        break;
      case 'WINDUP': {
        const atk = fighter.activeAttack?.spec.type;
        if (atk === 'HEAVY') {
          // Two-handed jodan high overhead arch
          targetZ += isPlayer ? -0.12 * p : 0.22 * p;
          hipsY = 0.73 - 0.05 * p;
          hipsYaw = -0.24 * p;
          torsoPitch = -0.28 * p;
          torsoYaw = -0.25 * p;
          headPitch = 0.18 * p;
          spX = 0.04;
          spY = 0.68 + 0.12 * p;
          spZ = 0.05 + 0.08 * p;
          sx = 1.48 * p + 0.2;
          sy = -0.05;
          sz = 0.05;
        } else if (atk === 'RED') {
          // Wide ominous low-right draw for sweeping unparriable strike
          targetZ += isPlayer ? -0.15 * p : 0.28 * p;
          hipsY = 0.72;
          hipsYaw = 0.35 * p;
          torsoYaw = 0.62 * p;
          torsoPitch = 0.18 * p;
          spX = 0.34 * p + 0.1;
          spY = 0.14;
          spZ = 0.06 * p - 0.16;
          sx = -0.12;
          sy = -1.35 * p;
          sz = 0.45 * p;
        } else if (atk === 'BLUE') {
          // High crisp left diagonal coil
          targetZ += isPlayer ? -0.1 * p : 0.2 * p;
          hipsY = 0.75;
          torsoYaw = -0.58 * p;
          torsoPitch = -0.06 * p;
          spX = -0.18 * p + 0.08;
          spY = 0.44 * p + 0.18;
          spZ = -0.2;
          sx = 0.68 * p;
          sy = 0.78 * p;
          sz = -0.45 * p;
        } else {
          // Normal strike: right-shoulder twist pull-back
          targetZ += isPlayer ? -0.1 * p : 0.16 * p;
          torsoYaw = -0.48 * p;
          torsoPitch = -0.04;
          spX = 0.24 * p + 0.08;
          spY = 0.34 * p + 0.16;
          spZ = -0.14;
          sx = 0.56 * p;
          sy = -0.68 * p;
          sz = -0.35 * p;
        }
        break;
      }
      case 'ACTIVE': {
        const isCounter = fighter.activeAttack?.spec.type === 'COUNTER';
        targetZ += isPlayer ? (isCounter ? -0.82 : -0.62) : 0.76;
        hipsY = 0.68;
        hipsPitch = 0.16;
        hipsYaw = 0.28;
        torsoPitch = 0.34;
        torsoYaw = 0.68;
        leftFootZ = -0.42;
        rightFootZ = 0.36;
        spX = -0.16;
        spY = 0.18;
        spZ = -0.42;
        sx = -0.28;
        sy = 1.05;
        sz = 0.42;
        break;
      }
      case 'RECOVERY': {
        const k = 1 - p;
        targetZ += (isPlayer ? -0.24 : 0.3) * k;
        hipsY = 0.77 - 0.06 * k;
        torsoPitch = 0.12 + 0.16 * k;
        torsoYaw = 0.48 * k;
        spX = 0.08 - 0.22 * k;
        spY = 0.16;
        spZ = -0.36;
        sx = -0.16 * k + 0.1;
        sy = 0.85 * k;
        sz = 0.32 * k;
        break;
      }
      case 'PARRY_ACTIVE':
        // Rigid diagonal deflection guard centered across chest, both hands locked on hilt
        hipsY = 0.73;
        hipsPitch = -0.05;
        hipsYaw = 0.12;
        torsoPitch = -0.08;
        torsoYaw = 0.22;
        headPitch = 0.06;
        leftFootZ = -0.28;
        rightFootZ = 0.28;
        spX = 0.02;
        spY = 0.34;
        spZ = -0.36;
        sx = 0.42;
        sy = 0.62;
        sz = -1.08;
        break;
      case 'PARRY_WHIFF':
        // Exposed, off-balance open stance: blade flung out right, chest unguarded forward
        hipsY = 0.75;
        torsoPitch = 0.24;
        torsoYaw = 0.46;
        torsoRoll = 0.1;
        headPitch = 0.08;
        headRoll = 0.08;
        spX = 0.34;
        spY = 0.08;
        spZ = -0.14;
        sx = -0.58;
        sy = -1.05;
        sz = 0.26;
        break;
      case 'COUNTER_WINDOW':
        // Coiled riposte stance poised to strike forward
        targetZ += isPlayer ? -0.18 : 0;
        hipsY = 0.7;
        torsoPitch = 0.18;
        torsoYaw = -0.38;
        spX = 0.26;
        spY = 0.2;
        spZ = -0.24;
        sx = 0.36;
        sy = -0.78;
        sz = -0.28;
        break;
      case 'DODGE': {
        const arc = Math.sin(p * Math.PI);
        targetX += dodgeDir * 1.48 * arc;
        targetZ += isPlayer ? 0.28 * arc : 0;
        hipsY = 0.66;
        hipsRoll = -dodgeDir * 0.22 * arc;
        torsoPitch = 0.32 * arc;
        torsoRoll = -dodgeDir * 0.3 * arc;
        leftFootX = -0.26;
        rightFootX = 0.26;
        spX = 0.22;
        spY = 0.1;
        spZ = -0.2;
        sx = -0.24;
        sy = -0.78;
        sz = -0.4;
        break;
      }
      case 'FEINT_CANCEL':
        targetZ += isPlayer ? 0 : 0.22;
        hipsY = 0.74;
        torsoPitch = -0.16;
        torsoYaw = 0.32;
        spX = 0.18;
        spY = 0.28;
        spZ = -0.26;
        sx = 0.24;
        sy = -0.35;
        sz = -0.18;
        break;
      case 'STUNNED':
        targetZ += isPlayer ? 0.36 : -0.44;
        hipsY = 0.72;
        hipsPitch = -0.1;
        torsoPitch = -0.3 + Math.sin(visualTime * 16) * 0.03;
        torsoRoll = Math.sin(visualTime * 12) * 0.07;
        headPitch = -0.18;
        headRoll = 0.22;
        headYaw = 0.15;
        spX = 0.26;
        spY = 0.02;
        spZ = -0.16;
        sx = -0.75;
        sy = -0.45;
        sz = 0.55;
        break;
    }

    // Smooth root & calculate lateral/forward inertia for cape physics
    this.root.position.x = THREE.MathUtils.lerp(this.root.position.x, targetX, lerp);
    this.root.position.z = THREE.MathUtils.lerp(this.root.position.z, targetZ, lerp);

    const invDt = dt > 0.001 ? 1 / dt : 60;
    const vx = THREE.MathUtils.clamp((this.root.position.x - this.prevRootX) * invDt, -12, 12);
    const vz = THREE.MathUtils.clamp((this.root.position.z - this.prevRootZ) * invDt, -12, 12);
    this.prevRootX = this.root.position.x;
    this.prevRootZ = this.root.position.z;
    this.swayVelX = THREE.MathUtils.lerp(this.swayVelX, vx, lerp * 0.5);
    this.swayVelZ = THREE.MathUtils.lerp(this.swayVelZ, vz, lerp * 0.5);

    this.hipsGroup.position.y = THREE.MathUtils.lerp(this.hipsGroup.position.y, hipsY, lerp);
    this.hipsGroup.rotation.x = THREE.MathUtils.lerp(this.hipsGroup.rotation.x, hipsPitch, lerp);
    this.hipsGroup.rotation.y = THREE.MathUtils.lerp(this.hipsGroup.rotation.y, hipsYaw, lerp);
    this.hipsGroup.rotation.z = THREE.MathUtils.lerp(this.hipsGroup.rotation.z, hipsRoll, lerp);

    this.torsoGroup.rotation.x = THREE.MathUtils.lerp(this.torsoGroup.rotation.x, torsoPitch, lerp);
    this.torsoGroup.rotation.y = THREE.MathUtils.lerp(this.torsoGroup.rotation.y, torsoYaw, lerp);
    this.torsoGroup.rotation.z = THREE.MathUtils.lerp(this.torsoGroup.rotation.z, torsoRoll, lerp);

    this.headGroup.rotation.x = THREE.MathUtils.lerp(this.headGroup.rotation.x, headPitch, lerp);
    this.headGroup.rotation.y = THREE.MathUtils.lerp(this.headGroup.rotation.y, headYaw, lerp);
    this.headGroup.rotation.z = THREE.MathUtils.lerp(this.headGroup.rotation.z, headRoll, lerp);

    this.swordPivot.position.x = THREE.MathUtils.lerp(this.swordPivot.position.x, spX, lerp);
    this.swordPivot.position.y = THREE.MathUtils.lerp(this.swordPivot.position.y, spY, lerp);
    this.swordPivot.position.z = THREE.MathUtils.lerp(this.swordPivot.position.z, spZ, lerp);
    this.swordPivot.rotation.x = THREE.MathUtils.lerp(this.swordPivot.rotation.x, sx, lerp);
    this.swordPivot.rotation.y = THREE.MathUtils.lerp(this.swordPivot.rotation.y, sy, lerp);
    this.swordPivot.rotation.z = THREE.MathUtils.lerp(this.swordPivot.rotation.z, sz, lerp);

    // Update world matrices so IK targets match exact posed hilt & hips
    this.root.updateMatrixWorld(true);

    // 2-bone arm IK keeping both gloved hands locked on the katana tsuka
    this.solveArmIK(
      this.rightShoulderLocal,
      this.rightGrip,
      this.armPoleR,
      this.rightUpperArm,
      this.rightForearm,
      this.rightHand,
    );
    this.solveArmIK(
      this.leftShoulderLocal,
      this.leftGrip,
      this.armPoleL,
      this.leftUpperArm,
      this.leftForearm,
      this.leftHand,
    );

    // 2-bone leg IK keeping both tabi feet grounded on stone floor
    this.solveLegIK(
      this.rightHipLocal,
      rightFootX,
      rightFootZ,
      this.kneePoleR,
      this.rightThigh,
      this.rightShin,
      this.rightFoot,
    );
    this.solveLegIK(
      this.leftHipLocal,
      leftFootX,
      leftFootZ,
      this.kneePoleL,
      this.leftThigh,
      this.leftShin,
      this.leftFoot,
    );

    // 4-segment articulated haori cloak flutter (wind + dash inertia + lag wave)
    this.smoothedYaw = THREE.MathUtils.lerp(this.smoothedYaw, torsoYaw, lerp * 0.6);
    const localForwardSpeed = isPlayer ? -this.swayVelZ : this.swayVelZ;
    const localSideSpeed = isPlayer ? this.swayVelX : -this.swayVelX;
    const speedLift = THREE.MathUtils.clamp(localForwardSpeed * 0.08, -0.1, 0.55);
    const sideLag = THREE.MathUtils.clamp(-localSideSpeed * 0.07, -0.38, 0.38);

    for (let i = 0; i < this.capeSegs.length; i++) {
      const seg = this.capeSegs[i];
      const wave = Math.sin(visualTime * 3.1 - i * 0.85 + (isPlayer ? 0 : 1.7));
      const gust = Math.sin(visualTime * 1.4 - i * 0.5) * 0.06;
      const baseTilt = i === 0 ? 0.22 + speedLift * 0.7 : 0.08 + speedLift * 0.25;
      seg.rotation.x = THREE.MathUtils.lerp(seg.rotation.x, baseTilt + Math.abs(wave) * (0.06 + i * 0.025) + gust, lerp);
      seg.rotation.z = THREE.MathUtils.lerp(
        seg.rotation.z,
        sideLag * (0.55 - i * 0.06) + wave * (0.04 + i * 0.02) - (torsoYaw - this.smoothedYaw) * 0.4,
        lerp,
      );
    }

    // Diegetic dark-steel blade lighting (NO constant neon lightsaber glow)
    if (this.readyGlintTimer > 0) {
      this.readyGlintTimer = Math.max(0, this.readyGlintTimer - dt);
    }

    if (isPlayer) {
      if (this.readyGlintTimer > 0) {
        const flash = Math.sin((this.readyGlintTimer / 0.28) * Math.PI);
        this.bladeMat.color.setHex(0x6e859e);
        this.bladeMat.emissive.setHex(0xbde6ff);
        this.bladeMat.emissiveIntensity = flash * 1.25;
        this.edgeMat.emissive.setHex(0xdff4ff);
        this.edgeMat.emissiveIntensity = flash * 2.2;
      } else if (fighter.state === 'PARRY_ACTIVE') {
        this.bladeMat.color.setHex(0x526275);
        this.bladeMat.emissive.setHex(0xdcf3ff);
        this.bladeMat.emissiveIntensity = 0.55;
        this.edgeMat.emissive.setHex(0xeef9ff);
        this.edgeMat.emissiveIntensity = 1.9;
      } else if (fighter.state === 'COUNTER_WINDOW') {
        const pulse = 0.65 + Math.sin(visualTime * 18) * 0.35;
        this.bladeMat.color.setHex(0x4e5259);
        this.bladeMat.emissive.setHex(0x705420);
        this.bladeMat.emissiveIntensity = 0.25 * pulse;
        this.edgeMat.emissive.setHex(0xffd97a);
        this.edgeMat.emissiveIntensity = 1.35 * pulse;
      } else if (fighter.state === 'PARRY_WHIFF' || fighter.parryCooldown > 0) {
        const ratio = Math.min(1, fighter.parryCooldown / COMBAT_CONFIG.parryCooldown);
        this.bladeMat.color.setHex(0x23252a);
        this.bladeMat.emissive.setHex(0x2e080b);
        this.bladeMat.emissiveIntensity = 0.14 + ratio * 0.22;
        this.edgeMat.emissive.setHex(0x8a1a22);
        this.edgeMat.emissiveIntensity = 0.2 + ratio * 0.38;
      } else {
        // Pure dark forged steel reflecting moon & lantern light
        this.bladeMat.color.setHex(0x3a4350);
        this.bladeMat.emissive.setHex(0x000000);
        this.bladeMat.emissiveIntensity = 0;
        this.edgeMat.emissive.setHex(0x000000);
        this.edgeMat.emissiveIntensity = 0;
      }
    } else if (fighter.state === 'STUNNED') {
      this.bladeMat.color.setHex(0x2c2b2e);
      this.bladeMat.emissive.setHex(0x000000);
      this.bladeMat.emissiveIntensity = 0;
      this.edgeMat.emissive.setHex(0x4f3a18);
      this.edgeMat.emissiveIntensity = 0.18;
    } else {
      this.bladeMat.color.setHex(0x343842);
      this.bladeMat.emissive.setHex(0x000000);
      this.bladeMat.emissiveIntensity = 0;
      this.edgeMat.emissive.setHex(0x000000);
      this.edgeMat.emissiveIntensity = 0;
    }
  }

  private buildCurvedKatana(
    bladeLen: number,
    isBoss: boolean,
    goldMat: THREE.Material,
  ): { bladeMat: THREE.MeshStandardMaterial; edgeMat: THREE.MeshStandardMaterial } {
    // Wrapped tsuka hilt
    const hiltLen = isBoss ? 0.38 : 0.34;
    const hiltMat = new THREE.MeshStandardMaterial({
      color: isBoss ? 0x2a0f14 : 0x161c26,
      roughness: 0.85,
      metalness: 0.1,
    });
    const hilt = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.02, hiltLen, 8), hiltMat);
    hilt.rotation.x = Math.PI / 2;
    hilt.position.z = hiltLen * 0.5 - 0.04;
    this.swordPivot.add(hilt);

    // Subtle ito diamond wrapping bands along tsuka
    const wrapMat = new THREE.MeshStandardMaterial({ color: 0x0b0c10, roughness: 0.9 });
    for (let i = 0; i < 6; i++) {
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.019, 0.004, 5, 10), wrapMat);
      band.position.z = -0.01 + i * (hiltLen / 6.2);
      this.swordPivot.add(band);
    }

    // Kashira pommel cap
    const pommel = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.019, 0.024, 10), goldMat);
    pommel.rotation.x = Math.PI / 2;
    pommel.position.z = hiltLen - 0.035;
    this.swordPivot.add(pommel);

    // Tsuba guard (thin forged iron disk with subtle bronze rim)
    const tsubaMat = new THREE.MeshStandardMaterial({ color: 0x1c1e22, roughness: 0.38, metalness: 0.85 });
    const tsuba = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.058, 0.012, 16), tsubaMat);
    tsuba.rotation.x = Math.PI / 2;
    tsuba.position.z = -0.05;
    const tsubaRim = new THREE.Mesh(new THREE.TorusGeometry(0.058, 0.005, 6, 20), goldMat);
    tsubaRim.position.z = -0.05;
    this.swordPivot.add(tsuba, tsubaRim);

    // Hand grip anchors on tsuka
    this.rightGrip.position.set(0, 0, 0.01);
    this.leftGrip.position.set(0, 0, hiltLen - 0.11);
    this.guardAnchor.position.set(0, 0, -0.06);
    this.swordPivot.add(this.rightGrip, this.leftGrip, this.guardAnchor);

    // Curved tapering single-edge katana blade (sori curve along -Z)
    const segments = 14;
    const curveRise = isBoss ? 0.095 : 0.072;
    const bladeShape = new THREE.Shape();
    // Build thin side profile in (x = -z distance, y = height)
    bladeShape.moveTo(0, -0.018);
    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const dist = t * bladeLen;
      const curve = t * t * curveRise;
      const width = THREE.MathUtils.lerp(0.036, 0.022, t * 0.85);
      if (i === segments) {
        // Pointed kissaki tip
        bladeShape.lineTo(dist + 0.055, curve + width * 0.45);
      } else {
        bladeShape.lineTo(dist, curve - width * 0.5);
      }
    }
    for (let i = segments - 1; i >= 0; i--) {
      const t = i / segments;
      const dist = t * bladeLen;
      const curve = t * t * curveRise;
      const width = THREE.MathUtils.lerp(0.036, 0.022, t * 0.85);
      bladeShape.lineTo(dist, curve + width * 0.5);
    }
    bladeShape.closePath();

    const bladeGeo = new THREE.ExtrudeGeometry(bladeShape, {
      depth: 0.008,
      bevelEnabled: true,
      bevelThickness: 0.0025,
      bevelSize: 0.002,
      bevelSegments: 1,
    });
    // Rotate so blade extends along -Z with thin thickness along X and curve upward (+Y)
    bladeGeo.translate(0, 0, -0.004);
    bladeGeo.rotateY(Math.PI / 2);

    const bladeMat = new THREE.MeshStandardMaterial({
      color: 0x3a4350,
      metalness: 0.9,
      roughness: 0.21,
      emissive: 0x000000,
      emissiveIntensity: 0,
    });
    const blade = new THREE.Mesh(bladeGeo, bladeMat);
    blade.position.set(0, 0, -0.058);
    this.swordPivot.add(blade);

    // Subtle hamon cutting-edge sliver along bottom curve (flashes only on Parry/Counter/Ready)
    const edgePts: THREE.Vector3[] = [];
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      const dist = t * bladeLen;
      const curve = t * t * curveRise;
      const width = THREE.MathUtils.lerp(0.036, 0.022, t * 0.85);
      edgePts.push(new THREE.Vector3(0, curve - width * 0.48, -0.06 - dist));
    }
    const edgeCurve = new THREE.CatmullRomCurve3(edgePts);
    const edgeGeo = new THREE.TubeGeometry(edgeCurve, 14, 0.0032, 4, false);
    const edgeMat = new THREE.MeshStandardMaterial({
      color: 0xa2b6cc,
      metalness: 0.95,
      roughness: 0.14,
      emissive: 0x000000,
      emissiveIntensity: 0,
    });
    const edge = new THREE.Mesh(edgeGeo, edgeMat);
    this.swordPivot.add(edge);

    // Trail anchors along curved steel
    this.bladeBase.position.set(0, 0.0, -0.14);
    this.bladeTip.position.set(0, curveRise, -0.06 - bladeLen - 0.03);
    this.swordPivot.add(this.bladeBase, this.bladeTip);

    return { bladeMat, edgeMat };
  }

  private solveArmIK(
    shoulderLocal: THREE.Vector3,
    targetObj: THREE.Object3D,
    poleLocal: THREE.Vector3,
    upperMesh: THREE.Mesh,
    forearmMesh: THREE.Mesh,
    handMesh: THREE.Mesh,
  ): void {
    // Convert grip world pos into torsoGroup local space
    targetObj.getWorldPosition(this.tmpA);
    this.torsoGroup.worldToLocal(this.tmpA);

    this.placeTwoBoneLimb(
      shoulderLocal,
      this.tmpA,
      poleLocal,
      UPPER_ARM_LEN,
      FOREARM_LEN,
      upperMesh,
      forearmMesh,
    );
    handMesh.position.copy(this.tmpA);
  }

  private solveLegIK(
    hipLocal: THREE.Vector3,
    footX: number,
    footZ: number,
    poleLocal: THREE.Vector3,
    thighMesh: THREE.Mesh,
    shinMesh: THREE.Mesh,
    footMesh: THREE.Mesh,
  ): void {
    // Convert hip socket from hipsGroup local -> root local
    this.tmpA.copy(hipLocal);
    this.hipsGroup.localToWorld(this.tmpA);
    this.root.worldToLocal(this.tmpA);

    this.tmpB.set(footX, 0.025, footZ);
    this.placeTwoBoneLimb(this.tmpA, this.tmpB, poleLocal, THIGH_LEN, SHIN_LEN, thighMesh, shinMesh);
    footMesh.position.set(footX, 0.0, footZ);
  }

  private placeTwoBoneLimb(
    start: THREE.Vector3,
    end: THREE.Vector3,
    poleHint: THREE.Vector3,
    l1: number,
    l2: number,
    seg1: THREE.Mesh,
    seg2: THREE.Mesh,
  ): void {
    // dir = normalize(end - start)
    this.tmpC.subVectors(end, start);
    const rawDist = this.tmpC.length();
    const maxDist = l1 + l2 - 0.005;
    const minDist = Math.abs(l1 - l2) + 0.05;
    const d = THREE.MathUtils.clamp(rawDist, minDist, maxDist);
    if (rawDist > 0.0001) this.tmpC.multiplyScalar(1 / rawDist);
    else this.tmpC.set(0, -1, 0);

    // Law of cosines for elbow/knee bend distance along and perpendicular to start->end
    const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));

    // Orthogonalize pole hint against dir
    this.tmpD.copy(poleHint).addScaledVector(this.tmpC, -poleHint.dot(this.tmpC));
    if (this.tmpD.lengthSq() < 0.0001) this.tmpD.set(0, 0, -1);
    else this.tmpD.normalize();

    // Joint position
    this.tmpE.copy(start).addScaledVector(this.tmpC, a).addScaledVector(this.tmpD, h);

    this.orientSegment(seg1, start, this.tmpE);
    this.orientSegment(seg2, this.tmpE, end);
  }

  private orientSegment(mesh: THREE.Mesh, from: THREE.Vector3, to: THREE.Vector3): void {
    const mid = this.tmpD.addVectors(from, to).multiplyScalar(0.5);
    mesh.position.copy(mid);
    const len = from.distanceTo(to);
    mesh.scale.set(1, Math.max(0.05, len), 1);
    const dir = this.tmpC.subVectors(to, from);
    if (dir.lengthSq() > 0.00001) {
      dir.normalize();
      this.tmpQ.setFromUnitVectors(this.upAxis, dir);
      mesh.quaternion.copy(this.tmpQ);
    }
  }
}
