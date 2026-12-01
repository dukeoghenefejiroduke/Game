import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type {
  CharacterSpec,
  ElementType,
  HeadGear,
} from "@/types/character";
import { ELEMENT_COLORS } from "@/types/character";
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
  update: (dt: number, t: number, state?: { speed: number; isAir: boolean; attacking: boolean; dashing: boolean; casting?: boolean; element?: ElementType }) => void;
  dispose: () => void;
  setEmphasis: (on: boolean) => void;
}

function mkMat(color: string, opts?: Partial<THREE.MeshStandardMaterialParameters>) {
  return new THREE.MeshStandardMaterial({
    color: new THREE.Color(color),
    metalness: 0.5,
    roughness: 0.35,
    emissive: new THREE.Color(color),
    emissiveIntensity: 0.18,
    ...opts,
  });
}

function buildHeadgear(gear: HeadGear, accent: string): THREE.Group {
  const g = new THREE.Group();
  const accentMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(accent),
    emissive: new THREE.Color(accent),
    emissiveIntensity: 1.6,
    metalness: 0.8,
    roughness: 0.15,
  });
  const darkMat = mkMat("#11131a", { roughness: 0.7 });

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
    const visor = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.14, 0.09, 16, 1, false, 0, Math.PI), accentMat);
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
    const hood = new THREE.Mesh(new THREE.SphereGeometry(0.24, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.6), darkMat);
    hood.position.set(0, 0.1, -0.02);
    g.add(hood);
    const visorGlow = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.04, 0.04), accentMat);
    visorGlow.position.set(0, 0.06, 0.1);
    g.add(visorGlow);
  }
  return g;
}

export function elementColor(el: ElementType): string {
  return ELEMENT_COLORS[el];
}

export function buildCharacter(spec: CharacterSpec, opts?: { loadGlb?: boolean }): BuiltCharacter {
  const group = new THREE.Group();
  const primary = spec.primaryColor;
  const accent = spec.auraColor;

  const skinMat = mkMat("#e2e8f0", { roughness: 0.5 });
  const primaryMat = mkMat(primary, { metalness: 0.6, roughness: 0.3 });
  const darkMat = mkMat("#141822", { metalness: 0.7, roughness: 0.4 });
  const accentMat = mkMat(accent, { emissive: accent, emissiveIntensity: 0.9 });
  const jointMat = mkMat("#1e2533", { metalness: 0.8, roughness: 0.2 });

  // --- ANIME ARTICULATED HIERARCHY ---
  const torso = new THREE.Group();
  torso.position.y = 0.54;
  group.add(torso);

  const chestMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.16, 0.42, 12), primaryMat);
  chestMesh.position.y = 0.04;
  torso.add(chestMesh);

  if (spec.bodyArmor === "mech") {
    const pauldronL = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 10), accentMat);
    pauldronL.position.set(-0.24, 0.2, 0);
    const pauldronR = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 10), accentMat);
    pauldronR.position.set(0.24, 0.2, 0);
    const core = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.08, 8), accentMat);
    core.position.set(0, 0.06, 0.1);
    core.rotation.x = Math.PI / 2;
    torso.add(pauldronL, pauldronR, core);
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

  const gearGroup = buildHeadgear(spec.headGear, accent);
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

  const bootR = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.12, 0.16), darkMat);
  bootR.position.set(0, -0.31, 0.03);
  rightKnee.add(bootR);

  const auraMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(accent),
    transparent: true,
    opacity: 0.28,
    side: THREE.BackSide,
  });
  const aura = new THREE.Mesh(new THREE.SphereGeometry(0.95, 16, 12), auraMat);
  aura.position.y = 0.55;
  group.add(aura);

  const discMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(accent),
    transparent: true,
    opacity: 0.55,
  });
  const disc = new THREE.Mesh(new THREE.CircleGeometry(0.6, 24), discMat);
  disc.rotation.x = -Math.PI / 2;
  disc.position.y = 0.02;
  group.add(disc);

  // Optional GLTF .glb loader (procedural default on low-data mode)
  if (opts?.loadGlb && !isLowDataMode()) {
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
      }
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

      const pulse = 0.28 + Math.sin(t * 4.5) * 0.12 + (emphasis ? 0.35 : 0);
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
        torso.rotation.y = lerp(torso.rotation.y, sw * 0.5, 0.3);
        rightArm.rotation.x = lerp(rightArm.rotation.x, -1.6, 0.3);
        rightElbow.rotation.x = lerp(rightElbow.rotation.x, -1.1, 0.3);
        leftArm.rotation.x = lerp(leftArm.rotation.x, 0.4, 0.3);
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
    dispose: () => {
      group.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          for (const m of mats) {
            if (m && typeof m.dispose === "function") {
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
