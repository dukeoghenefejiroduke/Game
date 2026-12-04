import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type {
  CharacterSpec,
  ElementType,
  HeadGear,
  WeaponType,
} from "@/types/character";
import { ELEMENT_COLORS } from "@/types/character";
import { SKILL_ELEMENT_COLORS } from "@/types/skills";
import { isLowDataMode } from "@/utils/lowData";

export interface BuiltCharacter {
  group: THREE.Group;
  aura: THREE.Mesh;
  joints: {
    torso: THREE.Group;
    neck: THREE.Group;
    leftArm: THREE.Group;
    rightArm: THREE.Group;
    leftElbow: THREE.Group;
    rightElbow: THREE.Group;
    leftLeg: THREE.Group;
    rightLeg: THREE.Group;
    leftKnee: THREE.Group;
    rightKnee: THREE.Group;
  };
  update: (
    dt: number,
    t: number,
    state?: {
      speed: number;
      isAir: boolean;
      attacking: boolean;
      dashing: boolean;
      casting?: boolean;
      element?: ElementType;
    },
  ) => void;
  dispose: () => void;
  setEmphasis: (on: boolean) => void;
  setOutlineEnabled: (on: boolean) => void;
}

// Shared 3-band cel-shading gradient map (1D DataTexture, never disposed per instance)
let sharedToonGradient: THREE.DataTexture | null = null;
function getToonGradientMap(): THREE.DataTexture {
  if (!sharedToonGradient) {
    const colors = new Uint8Array([92, 178, 255]);
    const tex = new THREE.DataTexture(colors, 3, 1, THREE.RedFormat);
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    sharedToonGradient = tex;
  }
  return sharedToonGradient;
}

let sharedOutlineMat: THREE.MeshBasicMaterial | null = null;
let sharedBotOutlineMat: THREE.MeshBasicMaterial | null = null;
function getOutlineMat(isBot = false): THREE.MeshBasicMaterial {
  if (isBot) {
    if (!sharedBotOutlineMat) {
      sharedBotOutlineMat = new THREE.MeshBasicMaterial({
        color: 0xf59e0b,
        side: THREE.BackSide,
      });
    }
    return sharedBotOutlineMat;
  }
  if (!sharedOutlineMat) {
    sharedOutlineMat = new THREE.MeshBasicMaterial({
      color: 0x05070d,
      side: THREE.BackSide,
    });
  }
  return sharedOutlineMat;
}

function mkToonMat(
  color: string,
  opts?: {
    emissive?: string;
    emissiveIntensity?: number;
    transparent?: boolean;
    opacity?: number;
    isBot?: boolean;
    scanUniforms?: Array<{ value: number }>;
  },
) {
  const mat = new THREE.MeshToonMaterial({
    color: new THREE.Color(color),
    gradientMap: getToonGradientMap(),
    emissive: new THREE.Color(opts?.emissive ?? color),
    emissiveIntensity: opts?.emissiveIntensity ?? 0.14,
    transparent: opts?.transparent ?? false,
    opacity: opts?.opacity ?? 1,
  });

  if (opts?.isBot) {
    const scanTimeUniform = { value: 0 };
    opts.scanUniforms?.push(scanTimeUniform);
    mat.customProgramCacheKey = () => "charaverse_bot_scanline_v1";
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uScanTime = scanTimeUniform;
      shader.vertexShader =
        "varying vec3 vBotWorldPos;\n" +
        shader.vertexShader.replace(
          "#include <project_vertex>",
          `#include <project_vertex>
vBotWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
        );
      shader.fragmentShader =
        "uniform float uScanTime;\nvarying vec3 vBotWorldPos;\n" +
        shader.fragmentShader.replace(
          "#include <dithering_fragment>",
          `float botScan = sin(vBotWorldPos.y * 44.0 - uScanTime * 5.2) * 0.5 + 0.5;
float botBand = smoothstep(0.68, 0.98, botScan);
gl_FragColor.rgb += vec3(0.08, 0.19, 0.25) * botBand;
#include <dithering_fragment>`,
        );
    };
  }
  return mat;
}

function addOutline(
  parent: THREE.Object3D,
  srcMesh: THREE.Mesh,
  outlines: THREE.Mesh[],
  scaleFactor = 1.075,
  isBot = false,
) {
  const outline = new THREE.Mesh(srcMesh.geometry, getOutlineMat(isBot));
  outline.position.copy(srcMesh.position);
  outline.rotation.copy(srcMesh.rotation);
  outline.scale.set(
    srcMesh.scale.x * scaleFactor,
    srcMesh.scale.y * scaleFactor,
    srcMesh.scale.z * scaleFactor,
  );
  outline.userData.isOutline = true;
  parent.add(outline);
  outlines.push(outline);
}

function buildHeadgear(
  gear: HeadGear,
  accent: string,
  echoMode: boolean,
  outlines: THREE.Mesh[],
  botMode = false,
  scanUniforms?: Array<{ value: number }>,
): THREE.Group {
  const g = new THREE.Group();
  const accentMat = mkToonMat(accent, {
    emissive: accent,
    emissiveIntensity: echoMode ? 1.4 : 1.15,
    transparent: echoMode,
    opacity: echoMode ? 0.85 : 1,
    isBot: botMode,
    scanUniforms,
  });
  const darkMat = mkToonMat("#11131a", {
    emissiveIntensity: 0.08,
    transparent: echoMode,
    opacity: echoMode ? 0.72 : 1,
    isBot: botMode,
    scanUniforms,
  });

  if (gear === "standard") {
    for (let i = 0; i < 4; i++) {
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.28, 5), accentMat);
      const angle = ((i - 1.5) / 3) * 0.7;
      spike.position.set(Math.sin(angle) * 0.1, 0.26, -0.06 + Math.cos(angle) * 0.05);
      spike.rotation.z = -angle;
      spike.rotation.x = 0.3;
      g.add(spike);
    }
  } else if (gear === "visor") {
    const visor = new THREE.Mesh(
      new THREE.CylinderGeometry(0.135, 0.145, 0.09, 14, 1, false, 0, Math.PI),
      accentMat,
    );
    visor.position.set(0, 0.08, 0.05);
    visor.rotation.y = Math.PI / 2;
    g.add(visor);
    const eyeGeo = new THREE.SphereGeometry(0.025, 8, 8);
    const le = new THREE.Mesh(eyeGeo, accentMat);
    le.position.set(-0.06, 0.08, 0.11);
    const re = new THREE.Mesh(eyeGeo, accentMat);
    re.position.set(0.06, 0.08, 0.11);
    g.add(le, re);
  } else if (gear === "crown") {
    for (let i = 0; i < 5; i++) {
      const horn = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.26, 6), accentMat);
      const ang = ((i - 2) / 4) * 1.1;
      horn.position.set(Math.sin(ang) * 0.16, 0.24 + Math.cos(ang) * 0.04, Math.cos(ang) * 0.04 - 0.04);
      horn.rotation.z = -ang;
      g.add(horn);
    }
  } else if (gear === "hood") {
    const hood = new THREE.Mesh(
      new THREE.SphereGeometry(0.24, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.6),
      darkMat,
    );
    hood.position.set(0, 0.1, -0.02);
    g.add(hood);
    if (!echoMode) addOutline(g, hood, outlines, 1.06, botMode);
    const visorGlow = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.04, 0.04), accentMat);
    visorGlow.position.set(0, 0.06, 0.1);
    g.add(visorGlow);
  }
  return g;
}

function buildWeaponRig(
  weapon: WeaponType,
  accent: string,
  darkMat: THREE.Material,
  outlines: THREE.Mesh[],
  echoMode: boolean,
  botMode = false,
): {
  rightHandGroup: THREE.Group;
  leftHandGroup: THREE.Group | null;
  orbMesh?: THREE.Mesh;
} {
  const glowMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(accent),
    transparent: echoMode,
    opacity: echoMode ? 0.85 : 1,
  });
  const rightHandGroup = new THREE.Group();
  rightHandGroup.position.set(0, -0.23, 0.04);
  let leftHandGroup: THREE.Group | null = null;
  let orbMesh: THREE.Mesh | undefined;

  if (weapon === "blade") {
    const hilt = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.22, 8), darkMat);
    hilt.rotation.x = Math.PI / 2;
    hilt.position.z = 0.04;
    const guard = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.03, 0.04), darkMat);
    guard.position.z = 0.14;
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.085, 0.66), glowMat);
    blade.position.z = 0.48;
    rightHandGroup.add(hilt, guard, blade);
    if (!echoMode) addOutline(rightHandGroup, blade, outlines, 1.12, botMode);
  } else if (weapon === "bow") {
    const bowArc = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.024, 6, 14, Math.PI), darkMat);
    bowArc.rotation.z = -Math.PI / 2;
    bowArc.rotation.y = Math.PI / 2;
    bowArc.position.z = 0.12;
    const stringMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.62, 6), glowMat);
    stringMesh.position.set(0, 0, 0.12);
    const arrowTip = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.12, 6), glowMat);
    arrowTip.rotation.x = Math.PI / 2;
    arrowTip.position.set(0, 0, 0.42);
    rightHandGroup.add(bowArc, stringMesh, arrowTip);
    if (!echoMode) addOutline(rightHandGroup, bowArc, outlines, 1.09, botMode);
  } else if (weapon === "gauntlet") {
    const rBox = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.18, 0.18), darkMat);
    const rKnuckle = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.06, 0.07), glowMat);
    rKnuckle.position.set(0, -0.02, 0.09);
    rightHandGroup.add(rBox, rKnuckle);
    if (!echoMode) addOutline(rightHandGroup, rBox, outlines, 1.09, botMode);

    leftHandGroup = new THREE.Group();
    leftHandGroup.position.set(0, -0.23, 0.04);
    const lBox = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.18, 0.18), darkMat);
    const lKnuckle = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.06, 0.07), glowMat);
    lKnuckle.position.set(0, -0.02, 0.09);
    leftHandGroup.add(lBox, lKnuckle);
    if (!echoMode) addOutline(leftHandGroup, lBox, outlines, 1.09, botMode);
  } else if (weapon === "staff") {
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.028, 0.96, 8), darkMat);
    rod.rotation.x = Math.PI / 2.6;
    rod.position.set(0, 0.06, 0.24);
    orbMesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.1, 0), glowMat);
    orbMesh.position.set(0, 0.26, 0.66);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.015, 6, 16), glowMat);
    ring.position.copy(orbMesh.position);
    rightHandGroup.add(rod, orbMesh, ring);
    if (!echoMode) addOutline(rightHandGroup, rod, outlines, 1.08, botMode);
  }

  return { rightHandGroup, leftHandGroup, orbMesh };
}

export function elementColor(el: ElementType): string {
  return ELEMENT_COLORS[el];
}

export function buildCharacter(
  spec: CharacterSpec,
  opts?: {
    loadGlb?: boolean;
    outlines?: boolean;
    echoMode?: boolean;
    isBot?: boolean;
    cosmeticAuraColor?: string | null;
  },
): BuiltCharacter {
  const group = new THREE.Group();
  const echoMode = Boolean(opts?.echoMode);
  const botMode = Boolean(opts?.isBot) && !echoMode;
  const primary = echoMode ? "#38bdf8" : spec.primaryColor;
  const accent = echoMode ? "#c084fc" : (opts?.cosmeticAuraColor || spec.auraColor);

  const outlines: THREE.Mesh[] = [];
  const scanUniforms: Array<{ value: number }> = [];
  let outlinesEnabled = (opts?.outlines ?? true) && !isLowDataMode() && !echoMode;

  const skinMat = mkToonMat(echoMode ? "#7dd3fc" : "#e2e8f0", {
    emissiveIntensity: echoMode ? 0.55 : 0.1,
    transparent: echoMode,
    opacity: echoMode ? 0.72 : 1,
    isBot: botMode,
    scanUniforms,
  });
  const primaryMat = mkToonMat(primary, {
    emissiveIntensity: echoMode ? 0.6 : 0.22,
    transparent: echoMode,
    opacity: echoMode ? 0.75 : 1,
    isBot: botMode,
    scanUniforms,
  });
  const darkMat = mkToonMat(echoMode ? "#312e81" : "#141822", {
    emissiveIntensity: echoMode ? 0.35 : 0.08,
    transparent: echoMode,
    opacity: echoMode ? 0.75 : 1,
    isBot: botMode,
    scanUniforms,
  });
  const accentMat = mkToonMat(accent, {
    emissive: accent,
    emissiveIntensity: echoMode ? 1.3 : 0.95,
    transparent: echoMode,
    opacity: echoMode ? 0.88 : 1,
    isBot: botMode,
    scanUniforms,
  });
  const jointMat = mkToonMat("#1e2533", {
    emissiveIntensity: 0.1,
    transparent: echoMode,
    opacity: echoMode ? 0.7 : 1,
    isBot: botMode,
    scanUniforms,
  });

  // --- ANIME CEL-SHADED ARTICULATED HIERARCHY ---
  const torso = new THREE.Group();
  torso.position.y = 0.54;
  group.add(torso);

  const chestMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.16, 0.42, 12), primaryMat);
  chestMesh.position.y = 0.04;
  torso.add(chestMesh);
  if (!echoMode) addOutline(torso, chestMesh, outlines, 1.08, botMode);

  if (spec.bodyArmor === "mech") {
    const pauldronL = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 10), accentMat);
    pauldronL.position.set(-0.24, 0.2, 0);
    const pauldronR = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 10), accentMat);
    pauldronR.position.set(0.24, 0.2, 0);
    const core = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.08, 8), accentMat);
    core.position.set(0, 0.06, 0.1);
    core.rotation.x = Math.PI / 2;
    torso.add(pauldronL, pauldronR, core);
    if (!echoMode) {
      addOutline(torso, pauldronL, outlines, 1.09, botMode);
      addOutline(torso, pauldronR, outlines, 1.09, botMode);
    }
  } else if (spec.bodyArmor === "rogue") {
    const cloak = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.68, 10, 1, true), primaryMat);
    cloak.position.set(0, -0.06, -0.08);
    cloak.rotation.x = 0.22;
    torso.add(cloak);
  } else {
    const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.06, 12), darkMat);
    belt.position.y = -0.2;
    torso.add(belt);
  }

  const neck = new THREE.Group();
  neck.position.set(0, 0.24, 0);
  torso.add(neck);

  const neckMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.12, 8), skinMat);
  neckMesh.position.y = 0.05;
  neck.add(neckMesh);

  const headMesh = new THREE.Mesh(new THREE.SphereGeometry(0.16, 14, 12), skinMat);
  headMesh.position.y = 0.22;
  headMesh.scale.set(1, 1.15, 1);
  neck.add(headMesh);
  if (!echoMode) addOutline(neck, headMesh, outlines, 1.08, botMode);

  const gearGroup = buildHeadgear(spec.headGear, accent, echoMode, outlines, botMode, scanUniforms);
  gearGroup.position.y = 0.22;
  neck.add(gearGroup);

  const leftArm = new THREE.Group();
  leftArm.position.set(-0.26, 0.18, 0);
  torso.add(leftArm);

  const shoulderL = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 8), jointMat);
  leftArm.add(shoulderL);

  const upperArmL = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.055, 0.24, 8), primaryMat);
  upperArmL.position.y = -0.12;
  leftArm.add(upperArmL);
  if (!echoMode) addOutline(leftArm, upperArmL, outlines, 1.1, botMode);

  const leftElbow = new THREE.Group();
  leftElbow.position.set(0, -0.24, 0);
  leftArm.add(leftElbow);

  const elbowMeshL = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 8), jointMat);
  leftElbow.add(elbowMeshL);

  const forearmL = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.045, 0.22, 8), skinMat);
  forearmL.position.y = -0.11;
  leftElbow.add(forearmL);

  const gauntletL = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.052, 0.12, 8), accentMat);
  gauntletL.position.set(0, -0.12, 0);
  leftElbow.add(gauntletL);

  const fistL = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 8), darkMat);
  fistL.position.y = -0.23;
  leftElbow.add(fistL);

  const rightArm = new THREE.Group();
  rightArm.position.set(0.26, 0.18, 0);
  torso.add(rightArm);

  const shoulderR = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 8), jointMat);
  rightArm.add(shoulderR);

  const upperArmR = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.055, 0.24, 8), primaryMat);
  upperArmR.position.y = -0.12;
  rightArm.add(upperArmR);
  if (!echoMode) addOutline(rightArm, upperArmR, outlines, 1.1, botMode);

  const rightElbow = new THREE.Group();
  rightElbow.position.set(0, -0.24, 0);
  rightArm.add(rightElbow);

  const elbowMeshR = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 8), jointMat);
  rightElbow.add(elbowMeshR);

  const forearmR = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.045, 0.22, 8), skinMat);
  forearmR.position.y = -0.11;
  rightElbow.add(forearmR);

  const gauntletR = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.052, 0.12, 8), accentMat);
  gauntletR.position.set(0, -0.12, 0);
  rightElbow.add(gauntletR);

  const fistR = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 8), darkMat);
  fistR.position.y = -0.23;
  rightElbow.add(fistR);

  // Attach equipped Weapon (blade | bow | gauntlet | staff), tinted by dropped weapon element trait if equipped
  const weaponType: WeaponType = spec.weapon || "blade";
  const weaponAccent =
    !echoMode && spec.weaponTrait?.elementTint
      ? SKILL_ELEMENT_COLORS[spec.weaponTrait.elementTint] || accent
      : accent;
  const weaponRig = buildWeaponRig(weaponType, weaponAccent, darkMat, outlines, echoMode, botMode);
  rightElbow.add(weaponRig.rightHandGroup);
  if (weaponRig.leftHandGroup) leftElbow.add(weaponRig.leftHandGroup);

  const leftLeg = new THREE.Group();
  leftLeg.position.set(-0.11, -0.22, 0);
  torso.add(leftLeg);

  const hipL = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 8), jointMat);
  leftLeg.add(hipL);

  const thighL = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.065, 0.32, 8), darkMat);
  thighL.position.y = -0.16;
  leftLeg.add(thighL);

  const leftKnee = new THREE.Group();
  leftKnee.position.set(0, -0.32, 0);
  leftLeg.add(leftKnee);

  const kneeMeshL = new THREE.Mesh(new THREE.SphereGeometry(0.065, 8, 8), jointMat);
  leftKnee.add(kneeMeshL);

  const shinL = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.05, 0.3, 8), primaryMat);
  shinL.position.y = -0.15;
  leftKnee.add(shinL);
  if (!echoMode) addOutline(leftKnee, shinL, outlines, 1.09, botMode);

  const bootL = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.12, 0.16), darkMat);
  bootL.position.set(0, -0.31, 0.03);
  leftKnee.add(bootL);

  const rightLeg = new THREE.Group();
  rightLeg.position.set(0.11, -0.22, 0);
  torso.add(rightLeg);

  const hipR = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 8), jointMat);
  rightLeg.add(hipR);

  const thighR = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.065, 0.32, 8), darkMat);
  thighR.position.y = -0.16;
  rightLeg.add(thighR);

  const rightKnee = new THREE.Group();
  rightKnee.position.set(0, -0.32, 0);
  rightLeg.add(rightKnee);

  const kneeMeshR = new THREE.Mesh(new THREE.SphereGeometry(0.065, 8, 8), jointMat);
  rightKnee.add(kneeMeshR);

  const shinR = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.05, 0.3, 8), primaryMat);
  shinR.position.y = -0.15;
  rightKnee.add(shinR);
  if (!echoMode) addOutline(rightKnee, shinR, outlines, 1.09, botMode);

  const bootR = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.12, 0.16), darkMat);
  bootR.position.set(0, -0.31, 0.03);
  rightKnee.add(bootR);

  const auraMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(accent),
    transparent: true,
    opacity: echoMode ? 0.38 : 0.24,
    side: THREE.BackSide,
  });
  const aura = new THREE.Mesh(new THREE.SphereGeometry(0.95, 14, 10), auraMat);
  aura.position.y = 0.55;
  group.add(aura);

  const discMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(accent),
    transparent: true,
    opacity: echoMode ? 0.72 : 0.55,
  });
  const disc = new THREE.Mesh(new THREE.CircleGeometry(0.6, 20), discMat);
  disc.rotation.x = -Math.PI / 2;
  disc.position.y = 0.02;
  group.add(disc);

  // Sync initial outline visibility
  for (const om of outlines) {
    om.visible = outlinesEnabled;
  }

  // Optional GLTF .glb loader (procedural default on low-data mode)
  if (opts?.loadGlb && !isLowDataMode() && !echoMode) {
    const loader = new GLTFLoader();
    loader.load(
      "https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Models/master/2.0/RobotExpressive/glTF-Binary/RobotExpressive.glb",
      (gltf) => {
        const glbModel = gltf.scene;
        glbModel.scale.set(0.35, 0.35, 0.35);
        glbModel.position.set(0, -0.05, 0);
        glbModel.traverse((child) => {
          if (child instanceof THREE.Mesh) {
            child.castShadow = true;
            child.receiveShadow = true;
          }
        });
        group.add(glbModel);
      },
      undefined,
      () => {
        // Fallback silently to procedural anime rig if network/CORS restricts CDN
      },
    );
  }

  let emphasis = false;

  return {
    group,
    aura,
    joints: {
      torso,
      neck,
      leftArm,
      rightArm,
      leftElbow,
      rightElbow,
      leftLeg,
      rightLeg,
      leftKnee,
      rightKnee,
    },
    update: (_dt, t, state) => {
      const speed = state?.speed ?? 0;
      const isAir = state?.isAir ?? false;
      const attacking = state?.attacking ?? false;
      const dashing = state?.dashing ?? false;
      const casting = state?.casting ?? false;

      for (let su = 0; su < scanUniforms.length; su++) {
        scanUniforms[su].value = t;
      }

      if (weaponRig.orbMesh) {
        weaponRig.orbMesh.rotation.y = t * 3.2;
        weaponRig.orbMesh.rotation.x = t * 1.8;
      }

      const pulse = (echoMode ? 0.36 : 0.24) + Math.sin(t * 4.5) * 0.1 + (emphasis ? 0.32 : 0);
      auraMat.opacity = pulse;
      discMat.opacity = 0.5 + Math.sin(t * 4.5) * 0.15;

      const lerp = THREE.MathUtils.lerp;

      if (casting) {
        torso.position.y = lerp(torso.position.y, 0.62 + Math.sin(t * 8) * 0.04, 0.15);
        torso.rotation.x = lerp(torso.rotation.x, -0.2, 0.15);
        leftArm.rotation.x = lerp(leftArm.rotation.x, -1.4, 0.15);
        rightArm.rotation.x = lerp(rightArm.rotation.x, -1.4, 0.15);
        leftLeg.rotation.x = lerp(leftLeg.rotation.x, 0.2, 0.15);
        rightLeg.rotation.x = lerp(rightLeg.rotation.x, 0.2, 0.15);
      } else if (dashing) {
        torso.position.y = lerp(torso.position.y, 0.48, 0.2);
        torso.rotation.x = lerp(torso.rotation.x, 0.65, 0.2);
        leftArm.rotation.x = lerp(leftArm.rotation.x, -1.3, 0.2);
        rightArm.rotation.x = lerp(rightArm.rotation.x, -1.3, 0.2);
        leftLeg.rotation.x = lerp(leftLeg.rotation.x, 0.5, 0.2);
        rightLeg.rotation.x = lerp(rightLeg.rotation.x, -0.5, 0.2);
      } else if (attacking) {
        const sw = Math.sin(t * 30);
        if (weaponType === "bow") {
          torso.rotation.y = lerp(torso.rotation.y, 0.35, 0.3);
          rightArm.rotation.x = lerp(rightArm.rotation.x, -1.5, 0.35);
          rightElbow.rotation.x = lerp(rightElbow.rotation.x, -0.15, 0.35);
          leftArm.rotation.x = lerp(leftArm.rotation.x, -1.35, 0.35);
        } else if (weaponType === "gauntlet") {
          torso.rotation.y = lerp(torso.rotation.y, sw * 0.65, 0.35);
          rightArm.rotation.x = lerp(rightArm.rotation.x, -1.6 + Math.max(0, sw) * 0.5, 0.35);
          leftArm.rotation.x = lerp(leftArm.rotation.x, -1.6 + Math.max(0, -sw) * 0.5, 0.35);
        } else {
          torso.rotation.y = lerp(torso.rotation.y, sw * 0.55, 0.3);
          rightArm.rotation.x = lerp(rightArm.rotation.x, -1.65, 0.35);
          rightElbow.rotation.x = lerp(rightElbow.rotation.x, -0.8, 0.35);
          leftArm.rotation.x = lerp(leftArm.rotation.x, 0.4, 0.3);
        }
      } else if (isAir) {
        torso.position.y = lerp(torso.position.y, 0.56, 0.15);
        torso.rotation.x = lerp(torso.rotation.x, 0.15, 0.15);
        torso.rotation.y = lerp(torso.rotation.y, 0, 0.15);
        leftLeg.rotation.x = lerp(leftLeg.rotation.x, -0.7, 0.15);
        leftKnee.rotation.x = lerp(leftKnee.rotation.x, 1.4, 0.15);
        rightLeg.rotation.x = lerp(rightLeg.rotation.x, -0.5, 0.15);
        rightKnee.rotation.x = lerp(rightKnee.rotation.x, 1.2, 0.15);
        leftArm.rotation.x = lerp(leftArm.rotation.x, 0.6, 0.15);
        rightArm.rotation.x = lerp(rightArm.rotation.x, 0.6, 0.15);
      } else if (speed > 0.5) {
        const cyc = t * 15;
        torso.position.y = lerp(torso.position.y, 0.54 + Math.abs(Math.sin(cyc * 2)) * 0.07, 0.2);
        torso.rotation.x = lerp(torso.rotation.x, 0.3, 0.2);
        torso.rotation.y = lerp(torso.rotation.y, Math.sin(cyc) * 0.2, 0.2);

        leftArm.rotation.x = lerp(leftArm.rotation.x, Math.sin(cyc) * 1.0, 0.2);
        rightArm.rotation.x = lerp(rightArm.rotation.x, -Math.sin(cyc) * 1.0, 0.2);
        leftElbow.rotation.x = lerp(leftElbow.rotation.x, -0.5 - Math.max(0, Math.sin(cyc)) * 0.6, 0.2);
        rightElbow.rotation.x = lerp(rightElbow.rotation.x, -0.5 - Math.max(0, -Math.sin(cyc)) * 0.6, 0.2);

        leftLeg.rotation.x = lerp(leftLeg.rotation.x, -Math.sin(cyc) * 0.9, 0.2);
        leftKnee.rotation.x = lerp(leftKnee.rotation.x, Math.max(0, Math.sin(cyc)) * 1.1, 0.2);
        rightLeg.rotation.x = lerp(rightLeg.rotation.x, Math.sin(cyc) * 0.9, 0.2);
        rightKnee.rotation.x = lerp(rightKnee.rotation.x, Math.max(0, -Math.sin(cyc)) * 1.1, 0.2);
      } else {
        torso.position.y = lerp(torso.position.y, 0.54 + Math.sin(t * 3) * 0.035, 0.1);
        torso.rotation.x = lerp(torso.rotation.x, 0, 0.1);
        torso.rotation.y = lerp(torso.rotation.y, 0, 0.1);
        leftArm.rotation.x = lerp(leftArm.rotation.x, -0.3, 0.1);
        rightArm.rotation.x = lerp(rightArm.rotation.x, -0.3, 0.1);
        leftElbow.rotation.x = lerp(leftElbow.rotation.x, -0.8, 0.1);
        rightElbow.rotation.x = lerp(rightElbow.rotation.x, -0.8, 0.1);
        leftLeg.rotation.x = lerp(leftLeg.rotation.x, 0, 0.1);
        leftKnee.rotation.x = lerp(leftKnee.rotation.x, 0, 0.1);
        rightLeg.rotation.x = lerp(rightLeg.rotation.x, 0, 0.1);
        rightKnee.rotation.x = lerp(rightKnee.rotation.x, 0, 0.1);
      }
    },
    setEmphasis: (on) => {
      emphasis = on;
    },
    setOutlineEnabled: (on) => {
      outlinesEnabled = on;
      for (const om of outlines) {
        om.visible = on;
      }
    },
    dispose: () => {
      const sharedPlayerOutline = getOutlineMat(false);
      const sharedBotOutline = getOutlineMat(true);
      group.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          if (!o.userData.isOutline) {
            o.geometry.dispose();
          }
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          for (const m of mats) {
            if (m && m !== sharedPlayerOutline && m !== sharedBotOutline && typeof m.dispose === "function") {
              const std = m as THREE.MeshStandardMaterial;
              std.map?.dispose();
              std.emissiveMap?.dispose();
              m.dispose();
            }
          }
        } else if (o instanceof THREE.Sprite) {
          o.material.map?.dispose();
          o.material.dispose();
        }
      });
    },
  };
}

export function applySpec(existing: BuiltCharacter, spec: CharacterSpec): BuiltCharacter {
  existing.dispose();
  return buildCharacter(spec);
}
