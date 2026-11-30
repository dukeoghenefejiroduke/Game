import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { initAudio, sfx } from "@/game/audio";
import { buildCharacter, type BuiltCharacter } from "@/game/characterBuilder";
import { newDefaultCharacter } from "@/types/character";

interface Props {
  onAwakened: () => void;
  onSkip: () => void;
}

export default function RoutineCity({ onAwakened, onSkip }: Props) {
  const mountRef = useRef<HTMLDivElement>(null);
  const [flash, setFlash] = useState(false);
  const [offPath, setOffPath] = useState(false);
  const [showTutorial, setShowTutorial] = useState(true);
  const awakenedRef = useRef(false);

  useEffect(() => {
    const tTimer = setTimeout(() => setShowTutorial(false), 5000);
    return () => clearTimeout(tTimer);
  }, []);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    const w = mount.clientWidth || 800;
    const h = mount.clientHeight || 600;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setSize(w, h);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x131b2e, 0.025);
    const camera = new THREE.PerspectiveCamera(55, w / h, 0.1, 200);
    camera.position.set(0, 7, 10);
    camera.lookAt(0, 0, 0);

    // Bright Cyber-Anime Metropolis Lighting
    scene.add(new THREE.AmbientLight(0x7799bb, 1.4));
    const hemi = new THREE.HemisphereLight(0xffffff, 0x1e293b, 1.4);
    scene.add(hemi);

    const dir = new THREE.DirectionalLight(0x38bdf8, 1.6);
    dir.position.set(10, 20, 10);
    scene.add(dir);

    const rim = new THREE.DirectionalLight(0xff3c8a, 1.2);
    rim.position.set(-10, 15, -10);
    scene.add(rim);

    // Plaza & Walkway
    const plaza = new THREE.Mesh(
      new THREE.CircleGeometry(25, 48),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.4, roughness: 0.6 }),
    );
    plaza.rotation.x = -Math.PI / 2;
    scene.add(plaza);

    const path = new THREE.Mesh(
      new THREE.PlaneGeometry(2.8, 50),
      new THREE.MeshStandardMaterial({
        color: 0x1e293b,
        emissive: 0x0284c7,
        emissiveIntensity: 0.35,
        roughness: 0.4,
      }),
    );
    path.rotation.x = -Math.PI / 2;
    path.position.y = 0.01;
    scene.add(path);

    // Emissive guide strips on walkway sides
    const stripMat = new THREE.MeshBasicMaterial({ color: 0x22d3ee });
    const stripL = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 50), stripMat);
    stripL.rotation.x = -Math.PI / 2;
    stripL.position.set(-1.35, 0.02, 0);
    const stripR = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 50), stripMat);
    stripR.rotation.x = -Math.PI / 2;
    stripR.position.set(1.35, 0.02, 0);
    scene.add(stripL, stripR);

    // Tall holographic buildings lining both sides of the street
    for (let i = 0; i < 10; i++) {
      const z = -20 + i * 4.5;
      [-1, 1].forEach((side) => {
        const bHeight = 6 + Math.random() * 8;
        const bld = new THREE.Mesh(
          new THREE.BoxGeometry(2.5, bHeight, 2.5),
          new THREE.MeshStandardMaterial({
            color: 0x111827,
            emissive: i % 2 === 0 ? 0x0ea5e9 : 0x8b5cf6,
            emissiveIntensity: 0.25,
            metalness: 0.8,
            roughness: 0.2,
          }),
        );
        bld.position.set(side * 5.5, bHeight / 2, z);
        scene.add(bld);
      });
    }

    // Vibrant Pulsing Cyan Glitch Shard Beacon
    const shard = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.7, 0),
      new THREE.MeshBasicMaterial({ color: 0x22d3ee }),
    );
    shard.position.set(3.2, 1.5, 2);
    scene.add(shard);
    const shardLight = new THREE.PointLight(0x22d3ee, 5, 14);
    shardLight.position.copy(shard.position);
    scene.add(shardLight);

    // NPCs using articulated human CharacterBuilder
    const playerSpec = newDefaultCharacter();
    const playerBuilt = buildCharacter(playerSpec);
    scene.add(playerBuilt.group);

    const npcs: { built: BuiltCharacter; z: number; x: number; speed: number }[] = [];
    for (let i = 0; i < 12; i++) {
      const z = -20 + i * 3.5;
      const x = (Math.random() - 0.5) * 1.6;
      const citizenSpec = newDefaultCharacter();
      citizenSpec.primaryColor = i % 2 === 0 ? "#38bdf8" : "#a855f7";
      citizenSpec.auraColor = i % 2 === 0 ? "#7dd3fc" : "#c084fc";
      const built = buildCharacter(citizenSpec);
      built.group.position.set(x, 0, z);
      scene.add(built.group);
      npcs.push({ built, z, x, speed: 1.4 + Math.random() * 0.5 });
    }

    const keys: Record<string, boolean> = {};
    const onKeyDown = (e: KeyboardEvent) => { keys[e.code] = true; };
    const onKeyUp = (e: KeyboardEvent) => { keys[e.code] = false; };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);

    const playerPos = new THREE.Vector3(0, 0, 4);
    const playerVel = new THREE.Vector3();
    let autoWalk = true;
    let awakened = false;
    let t = 0;
    let raf = 0;

    const onResize = () => {
      const nw = mount.clientWidth, nh = mount.clientHeight;
      if (!nw || !nh) return;
      renderer.setSize(nw, nh);
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
    };
    window.addEventListener("resize", onResize);

    const loop = () => {
      raf = requestAnimationFrame(loop);
      const dt = 0.016;
      t += dt;
      shard.rotation.y += dt * 2.5;
      shard.position.y = 1.5 + Math.sin(t * 3.5) * 0.2;

      let mx = 0, mz = 0;
      if (keys["KeyW"] || keys["ArrowUp"]) { mz -= 1; autoWalk = false; }
      if (keys["KeyS"] || keys["ArrowDown"]) { mz += 1; autoWalk = false; }
      if (keys["KeyA"] || keys["ArrowLeft"]) { mx -= 1; autoWalk = false; }
      if (keys["KeyD"] || keys["ArrowRight"]) { mx += 1; autoWalk = false; }
      if (autoWalk) mz = -0.75;

      const mlen = Math.hypot(mx, mz);
      if (mlen > 0.01) {
        mx /= Math.max(1, mlen);
        mz /= Math.max(1, mlen);
        const speed = 3.8;
        playerVel.x = mx * speed;
        playerVel.z = mz * speed;
      } else {
        playerVel.set(0, 0, 0);
      }
      playerPos.addScaledVector(playerVel, dt);

      const r = Math.hypot(playerPos.x, playerPos.z);
      if (r > 22) {
        const n = playerPos.clone().setY(0).normalize();
        playerPos.copy(n.multiplyScalar(22));
      }
      playerBuilt.group.position.copy(playerPos);
      playerBuilt.update(dt, t, { speed: Math.hypot(playerVel.x, playerVel.z), isAir: false });

      for (const n of npcs) {
        n.z += n.speed * dt;
        if (n.z > 8) n.z = -22;
        n.built.group.position.set(n.x + Math.sin(t * 1.5 + n.z) * 0.3, 0, n.z);
        n.built.update(dt, t, { speed: n.speed, isAir: false });
      }

      camera.position.lerp(new THREE.Vector3(playerPos.x, 7, playerPos.z + 6), 0.06);
      camera.lookAt(playerPos.x, 1, playerPos.z - 1);

      const off = Math.abs(playerPos.x) > 1.3 && !awakened;
      const distShard = playerPos.distanceTo(shard.position);
      if (!awakened && (off || distShard < 1.4)) {
        awakened = true;
        awakenedRef.current = true;
        initAudio();
        sfx.awakening();
        setFlash(true);
        setTimeout(() => setFlash(false), 1100);
        setTimeout(() => onAwakened(), 1700);
      }
      if (off) setOffPath(true);

      renderer.render(scene, camera);
    };
    loop();

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("resize", onResize);
      renderer.dispose();
      if (renderer.domElement.parentElement === mount) mount.removeChild(renderer.domElement);
    };
  }, [onAwakened]);

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#0c1222]">
      <div ref={mountRef} className="absolute inset-0" />

      {/* Top HUD (Compliance Header) */}
      <div className="absolute top-4 left-1/2 -translate-x-1/2 max-w-md w-full px-4 pointer-events-none z-30">
        <div className="bg-black/70 backdrop-blur rounded-xl border border-white/10 px-4 py-2.5 text-center shadow-lg">
          <div className="text-[10px] text-cyan-400 uppercase tracking-widest font-orbitron">Routine Compliance</div>
          <div className="text-lg font-black text-slate-100 font-orbitron">100%</div>
          <div className="text-[11px] text-slate-300 mt-0.5">
            {offPath ? "Routine broken! Awakening..." : "Follow the neon walkway or approach the Glitch Shard."}
          </div>
        </div>
      </div>

      {/* Tutorial Overlay — positioned safely below compliance header (top-28) */}
      {showTutorial && (
        <div className="absolute top-28 left-1/2 -translate-x-1/2 z-30 px-5 py-2.5 rounded-xl bg-cyan-500/20 border border-cyan-500/50 backdrop-blur text-center animate-bounce shadow-2xl max-w-xs sm:max-w-md">
          <div className="text-xs sm:text-sm font-black text-cyan-200 font-orbitron">WASD / Joystick to move · ATK to attack</div>
          <div className="text-[11px] text-slate-300 mt-0.5">Step off the walkway or touch the cyan Glitch Shard to awaken!</div>
        </div>
      )}

      <button
        onClick={() => { initAudio(); sfx.awakening(); onSkip(); }}
        className="absolute top-4 right-4 px-3 py-1.5 text-xs font-bold rounded-lg bg-cyan-500/20 text-cyan-300 border border-cyan-500/50 hover:bg-cyan-500/30 backdrop-blur z-20 font-orbitron"
      >
        Skip Intro
      </button>

      {flash && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-white animate-[fadeOut_1.1s_ease-out_forwards] pointer-events-none">
          <div className="text-center">
            <div className="text-4xl sm:text-6xl font-black tracking-tight text-black font-orbitron">YOU HAVE AWAKENED</div>
            <div className="mt-2 text-sm text-cyan-700 font-bold tracking-widest font-orbitron">CHARACTER LAB UNLOCKED</div>
          </div>
        </div>
      )}

      <style>{`@keyframes fadeOut { 0%{opacity:1} 70%{opacity:1} 100%{opacity:0} }`}</style>
    </div>
  );
}
