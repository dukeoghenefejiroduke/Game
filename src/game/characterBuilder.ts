import * as THREE from "three";
import type {
  BodyArmor,
  CharacterSpec,
  ElementType,
  HeadGear,
} from "@/types/character";
import { ELEMENT_COLORS } from "@/types/character";

export interface BuiltCharacter {
  group: THREE.Group;
  aura: THREE.Mesh;
  update: (dt: number, t: number) => void;
  dispose: () => void;
  setEmphasis: (on: boolean) => void;
}

function mkMat(color: string, opts?: Partial<THREE.MeshStandardMaterialParameters>) {
  return new THREE.MeshStandardMaterial({
    color: new THREE.Color(color),
    metalness: 0.35,
    roughness: 0.45,
    emissive: new THREE.Color(color),
    emissiveIntensity: 0.12,
    ...opts,
  });
}

function buildHeadgear(gear: HeadGear, accent: string): THREE.Object3D {
  const g = new THREE.Group();
  const dark = mkMat("#1a1d28");
  if (gear === "standard") {
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.16, 16, 12), dark);
    cap.position.y = 0.86;
    g.add(cap);
  } else if (gear === "visor") {
    const visor = new THREE.Mesh(
      new THREE.BoxGeometry(0.34, 0.1, 0.18),
      new THREE.MeshStandardMaterial({
        color: new THREE.Color(accent),
        emissive: new THREE.Color(accent),
        emissiveIntensity: 1.4,
        metalness: 0.6,
        roughness: 0.2,
      }),
    );
    visor.position.set(0, 0.82, 0.12);
    g.add(visor);
  } else if (gear === "crown") {
    for (let i = 0; i < 5; i++) {
      const horn = new THREE.Mesh(
        new THREE.ConeGeometry(0.045, 0.22, 6),
        new THREE.MeshStandardMaterial({
          color: new THREE.Color(accent),
          emissive: new THREE.Color(accent),
          emissiveIntensity: 0.9,
          metalness: 0.5,
          roughness: 0.3,
        }),
      );
      const ang = (i / 5) * Math.PI * 2;
      horn.position.set(Math.cos(ang) * 0.16, 0.95, Math.sin(ang) * 0.16);
      horn.rotation.x = Math.cos(ang) * 0.3;
      horn.rotation.z = Math.sin(ang) * 0.3;
      g.add(horn);
    }
  } else if (gear === "hood") {
    const hood = new THREE.Mesh(
      new THREE.SphereGeometry(0.24, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.6),
      dark,
    );
    hood.position.y = 0.86;
    g.add(hood);
  }
  return g;
}

function buildBody(armor: BodyArmor, color: string, accent: string): THREE.Object3D {
  const g = new THREE.Group();
  const bodyMat = mkMat(color, { metalness: 0.4, roughness: 0.5 });
  const dark = mkMat("#15171f");

  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.26, 0.42, 6, 12), bodyMat);
  torso.position.y = 0.5;
  g.add(torso);

  if (armor === "mech") {
    const padGeo = new THREE.BoxGeometry(0.22, 0.18, 0.22);
    const padMat = mkMat(accent, { metalness: 0.7, roughness: 0.3 });
    const lp = new THREE.Mesh(padGeo, padMat);
    lp.position.set(-0.34, 0.66, 0);
    const rp = new THREE.Mesh(padGeo, padMat);
    rp.position.set(0.34, 0.66, 0);
    g.add(lp, rp);
    const chest = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.2, 0.3), dark);
    chest.position.set(0, 0.56, 0.16);
    g.add(chest);
  } else if (armor === "rogue") {
    const cloak = new THREE.Mesh(
      new THREE.ConeGeometry(0.4, 0.7, 12, 1, true),
      mkMat(color, { side: THREE.DoubleSide, roughness: 0.7 }),
    );
    cloak.position.set(0, 0.4, -0.08);
    cloak.rotation.x = 0.18;
    g.add(cloak);
  } else {
    const belt = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.04, 8, 16), mkMat(accent));
    belt.rotation.x = Math.PI / 2;
    belt.position.y = 0.32;
    g.add(belt);
  }

  // arms
  const armGeo = new THREE.CapsuleGeometry(0.08, 0.34, 4, 8);
  const la = new THREE.Mesh(armGeo, bodyMat);
  la.position.set(-0.34, 0.5, 0);
  const ra = new THREE.Mesh(armGeo, bodyMat);
  ra.position.set(0.34, 0.5, 0);
  g.add(la, ra);

  // legs
  const legGeo = new THREE.CapsuleGeometry(0.1, 0.36, 4, 8);
  const ll = new THREE.Mesh(legGeo, dark);
  ll.position.set(-0.13, 0.12, 0);
  const rl = new THREE.Mesh(legGeo, dark);
  rl.position.set(0.13, 0.12, 0);
  g.add(ll, rl);

  return g;
}

export function elementColor(el: ElementType): string {
  return ELEMENT_COLORS[el];
}

export function buildCharacter(spec: CharacterSpec): BuiltCharacter {
  const group = new THREE.Group();
  const primary = spec.primaryColor;
  const accent = spec.auraColor;

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.18, 16, 12), mkMat("#cfd6e6", { roughness: 0.5 }));
  head.position.y = 0.86;
  group.add(head);

  const gear = buildHeadgear(spec.headGear, accent);
  group.add(gear);
  const body = buildBody(spec.bodyArmor, primary, accent);
  group.add(body);

  // aura
  const auraMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(accent),
    transparent: true,
    opacity: 0.22,
    side: THREE.BackSide,
  });
  const aura = new THREE.Mesh(new THREE.SphereGeometry(0.95, 18, 14), auraMat);
  aura.position.y = 0.55;
  group.add(aura);

  // ground glow disc
  const discMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(accent),
    transparent: true,
    opacity: 0.5,
  });
  const disc = new THREE.Mesh(new THREE.CircleGeometry(0.6, 24), discMat);
  disc.rotation.x = -Math.PI / 2;
  disc.position.y = 0.02;
  group.add(disc);

  let emphasis = false;
  let baseY = 0;

  return {
    group,
    aura,
    update: (_dt, t) => {
      const pulse = 0.22 + Math.sin(t * 3) * 0.08 + (emphasis ? 0.25 : 0);
      auraMat.opacity = pulse;
      discMat.opacity = 0.4 + Math.sin(t * 3) * 0.15 + (emphasis ? 0.2 : 0);
      group.position.y = baseY + Math.sin(t * 2) * 0.03;
      aura.scale.setScalar(1 + Math.sin(t * 2) * 0.04 + (emphasis ? 0.12 : 0));
    },
    setEmphasis: (on) => {
      emphasis = on;
    },
    dispose: () => {
      group.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose());
          else o.material.dispose();
        }
      });
    },
  };
}

export function applySpec(existing: BuiltCharacter, spec: CharacterSpec): BuiltCharacter {
  existing.dispose();
  return buildCharacter(spec);
}
