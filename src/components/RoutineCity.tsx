import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { initAudio, sfx } from "@/game/audio";
import { buildCharacter } from "@/game/characterBuilder";
import { newDefaultCharacter, type CharacterSpec } from "@/types/character";
import { isLowDataMode, prefersReducedMotion } from "@/utils/lowData";

interface Props {
  spec?: CharacterSpec;
  onAwakened: () => void;
  onSkip: () => void;
}

export default function RoutineCity({ spec, onAwakened, onSkip }: Props) {
  const mountRef = useRef<HTMLDivElement>(null);
  const [flash, setFlash] = useState(false);
  const [offPath, setOffPath] = useState(false);
  const [showTutorial, setShowTutorial] = useState(true);
  const touchInputRef = useRef<{ x: number; z: number }>({ x: 0, z: 0 });
  const stickBaseRef = useRef<HTMLDivElement>(null);
  const stickIdRef = useRef<{ id: number | null; cx: number; cy: number }>({ id: null, cx: 0, cy: 0 });

  useEffect(() => {
    const tTimer = setTimeout(() => setShowTutorial(false), 5500);
    return () => clearTimeout(tTimer);
  }, []);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    const w = mount.clientWidth || 800;
    const h = mount.clientHeight || 600;
    const lowData = isLowDataMode();
    const reducedMotion = prefersReducedMotion();

    const renderer = new THREE.WebGLRenderer({ antialias: !lowData, alpha: true, powerPreference: "high-performance" });
    renderer.setSize(w, h);
    renderer.setPixelRatio(lowData ? 1 : Math.min(window.devicePixelRatio || 1, 1.5));
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x131b2e, 0.025);
    const camera = new THREE.PerspectiveCamera(55, w / h, 0.1, 140);
    camera.position.set(0, 7, 10);
    camera.lookAt(0, 0, 0);

    scene.add(new THREE.AmbientLight(0x7799bb, 1.4));
    const hemi = new THREE.HemisphereLight(0xffffff, 0x1e293b, 1.4);
    scene.add(hemi);

    const dir = new THREE.DirectionalLight(0x38bdf8, 1.6);
    dir.position.set(10, 20, 10);
    scene.add(dir);

    const rim = new THREE.DirectionalLight(0xff3c8a, 1.1);
    rim.position.set(-10, 15, -10);
    scene.add(rim);

    // Plaza & Walkway
    const plaza = new THREE.Mesh(
      new THREE.CircleGeometry(26, 36),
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

    const stripMat = new THREE.MeshBasicMaterial({ color: 0x22d3ee });
    const stripGeo = new THREE.PlaneGeometry(0.12, 50);
    const stripL = new THREE.Mesh(stripGeo, stripMat);
    stripL.rotation.x = -Math.PI / 2;
    stripL.position.set(-1.35, 0.02, 0);
    const stripR = new THREE.Mesh(stripGeo, stripMat);
    stripR.rotation.x = -Math.PI / 2;
    stripR.position.set(1.35, 0.02, 0);
    scene.add(stripL, stripR);

    // InstancedMesh for holographic street buildings (1 draw call!)
    const bldCount = 20;
    const bldGeo = new THREE.BoxGeometry(2.5, 1, 2.5);
    const bldMat = new THREE.MeshStandardMaterial({
      color: 0x111827,
      emissive: 0x0ea5e9,
      emissiveIntensity: 0.25,
      metalness: 0.75,
      roughness: 0.25,
    });
    const bldInstanced = new THREE.InstancedMesh(bldGeo, bldMat, bldCount);
    const dummyObj = new THREE.Object3D();
    for (let i = 0; i < bldCount; i++) {
      const row = Math.floor(i / 2);
      const side = i % 2 === 0 ? -1 : 1;
      const z = -20 + row * 4.5;
      const bHeight = 6 + ((i * 1.7) % 8);
      dummyObj.position.set(side * 5.5, bHeight / 2, z);
      dummyObj.scale.set(1, bHeight, 1);
      dummyObj.updateMatrix();
      bldInstanced.setMatrixAt(i, dummyObj.matrix);
      bldInstanced.setColorAt(i, new THREE.Color(row % 2 === 0 ? 0x1e293b : 0x2e1065));
    }
    bldInstanced.instanceMatrix.needsUpdate = true;
    if (bldInstanced.instanceColor) bldInstanced.instanceColor.needsUpdate = true;
    scene.add(bldInstanced);

    // Glitch Shard Beacon
    const shard = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.7, 0),
      new THREE.MeshBasicMaterial({ color: 0x22d3ee }),
    );
    shard.position.set(3.2, 1.5, 1.5);
    scene.add(shard);
    const shardLight = new THREE.PointLight(0x22d3ee, 5, 14);
    shardLight.position.copy(shard.position);
    scene.add(shardLight);

    // Player articulated character
    const playerBuilt = buildCharacter(spec || newDefaultCharacter());
    scene.add(playerBuilt.group);

    // InstancedMesh for Crowd NPCs with distance culling (1 draw call for crowd!)
    const npcCount = lowData ? 10 : 20;
    const npcGeo = new THREE.CylinderGeometry(0.24, 0.18, 1.45, 8);
    const npcMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x1e3a8a,
      emissiveIntensity: 0.35,
      metalness: 0.5,
      roughness: 0.4,
    });
    const npcInstanced = new THREE.InstancedMesh(npcGeo, npcMat, npcCount);
    const npcs: { z: number; x: number; speed: number }[] = [];
    for (let i = 0; i < npcCount; i++) {
      npcs.push({
        z: -22 + (i / npcCount) * 30,
        x: ((i % 5) - 2) * 0.45,
        speed: 1.4 + (i % 4) * 0.2,
      });
      npcInstanced.setColorAt(i, new THREE.Color(i % 2 === 0 ? 0x38bdf8 : 0xa855f7));
    }
    if (npcInstanced.instanceColor) npcInstanced.instanceColor.needsUpdate = true;
    scene.add(npcInstanced);

    const keys: Record<string, boolean> = {};
    const onKeyDown = (e: KeyboardEvent) => {
      keys[e.code] = true;
    };
    const onKeyUp = (e: KeyboardEvent) => {
      keys[e.code] = false;
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);

    const playerPos = new THREE.Vector3(0, 0, 4);
    const playerVel = new THREE.Vector3();
    let autoWalk = true;
    let awakened = false;
    let t = 0;
    let raf = 0;

    const onResize = () => {
      const nw = mount.clientWidth;
      const nh = mount.clientHeight;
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
      if (!reducedMotion) {
        shard.rotation.y += dt * 2.5;
        shard.position.y = 1.5 + Math.sin(t * 3.5) * 0.2;
      }

      let mx = 0;
      let mz = 0;
      if (keys["KeyW"] || keys["ArrowUp"]) { mz -= 1; autoWalk = false; }
      if (keys["KeyS"] || keys["ArrowDown"]) { mz += 1; autoWalk = false; }
      if (keys["KeyA"] || keys["ArrowLeft"]) { mx -= 1; autoWalk = false; }
      if (keys["KeyD"] || keys["ArrowRight"]) { mx += 1; autoWalk = false; }

      if (Math.abs(touchInputRef.current.x) > 0.08 || Math.abs(touchInputRef.current.z) > 0.08) {
        mx += touchInputRef.current.x;
        mz += touchInputRef.current.z;
        autoWalk = false;
      }

      if (autoWalk) mz = -0.75;

      const mlen = Math.hypot(mx, mz);
      if (mlen > 0.01) {
        mx /= Math.max(1, mlen);
        mz /= Math.max(1, mlen);
        const speed = 4.0;
        playerVel.x = mx * speed;
        playerVel.z = mz * speed;
        playerBuilt.group.rotation.y = Math.atan2(playerVel.x, playerVel.z);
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
      playerBuilt.update(dt, t, { speed: Math.hypot(playerVel.x, playerVel.z), isAir: false, attacking: false, dashing: false });

      // Update InstancedMesh crowd NPCs with distance culling (> 22 units hidden)
      for (let i = 0; i < npcs.length; i++) {
        const n = npcs[i];
        n.z += n.speed * dt;
        if (n.z > 8) n.z = -22;
        const dist = Math.hypot(n.x - playerPos.x, n.z - playerPos.z);
        if (dist > 22) {
          dummyObj.scale.set(0, 0, 0);
        } else {
          dummyObj.position.set(n.x + Math.sin(t * 1.5 + n.z) * 0.25, 0.72 + Math.abs(Math.sin(t * 6 + i)) * 0.05, n.z);
          dummyObj.scale.set(1, 1, 1);
        }
        dummyObj.updateMatrix();
        npcInstanced.setMatrixAt(i, dummyObj.matrix);
      }
      npcInstanced.instanceMatrix.needsUpdate = true;

      camera.position.lerp(new THREE.Vector3(playerPos.x, 7, playerPos.z + 6), 0.08);
      camera.lookAt(playerPos.x, 1, playerPos.z - 1);

      const off = Math.abs(playerPos.x) > 1.3 && !awakened;
      const distShard = playerPos.distanceTo(shard.position);
      if (!awakened && (off || distShard < 1.5)) {
        awakened = true;
        initAudio();
        sfx.awakening();
        setFlash(true);
        setTimeout(() => setFlash(false), 950);
        setTimeout(() => onAwakened(), 1200);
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
      playerBuilt.dispose();
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.InstancedMesh) {
          obj.geometry?.dispose();
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            if (m && typeof m.dispose === "function") m.dispose();
          }
        }
      });
      renderer.dispose();
      if (renderer.domElement.parentElement === mount) mount.removeChild(renderer.domElement);
    };
  }, [onAwakened, spec]);

  const onStickStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    const rect = stickBaseRef.current?.getBoundingClientRect();
    if (!rect) return;
    stickIdRef.current = { id: t.identifier, cx: rect.left + rect.width / 2, cy: rect.top + rect.height / 2 };
  };
  const onStickMove = (e: React.TouchEvent) => {
    const ms = stickIdRef.current;
    if (ms.id === null) return;
    const t = Array.from(e.touches).find((tt) => tt.identifier === ms.id);
    if (!t) return;
    const dx = Math.max(-1, Math.min(1, (t.clientX - ms.cx) / 42));
    const dz = Math.max(-1, Math.min(1, (t.clientY - ms.cy) / 42));
    touchInputRef.current = { x: dx, z: dz };
  };
  const onStickEnd = () => {
    stickIdRef.current = { id: null, cx: 0, cy: 0 };
    touchInputRef.current = { x: 0, z: 0 };
  };

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#0c1222]">
      <div ref={mountRef} className="absolute inset-0" />

      {/* Top HUD */}
      <div className="absolute top-3 left-1/2 -translate-x-1/2 max-w-md w-full px-3 pointer-events-none z-30">
        <div className="bg-black/75 backdrop-blur rounded-xl border border-white/10 px-4 py-2 text-center shadow-lg">
          <div className="text-[10px] text-cyan-400 uppercase tracking-widest font-orbitron">Routine City · Quick Awakening</div>
          <div className="text-xs text-slate-200 mt-0.5 font-medium">
            {offPath ? "Routine broken! Entering Colony..." : "Step off the cyan line or grab the Glitch Shard."}
          </div>
        </div>
      </div>

      {showTutorial && (
        <div className="absolute top-20 left-1/2 -translate-x-1/2 z-30 px-4 py-2 rounded-xl bg-cyan-500/20 border border-cyan-500/50 backdrop-blur text-center max-w-xs sm:max-w-md">
          <div className="text-xs font-bold text-cyan-200 font-orbitron">Move Left/Right to Break Routine</div>
        </div>
      )}

      <button
        onClick={() => { initAudio(); sfx.awakening(); onSkip(); }}
        className="absolute top-3 right-3 min-h-[48px] px-4 py-2 text-xs font-bold rounded-xl bg-cyan-500 text-black hover:bg-cyan-400 shadow-lg z-30 font-orbitron"
      >
        Skip to Colony
      </button>

      {/* Mobile One-Thumb Joystick */}
      <div
        ref={stickBaseRef}
        className="absolute bottom-8 left-6 w-28 h-28 rounded-full bg-white/10 border border-white/30 backdrop-blur touch-none z-30 flex items-center justify-center"
        onTouchStart={onStickStart}
        onTouchMove={onStickMove}
        onTouchEnd={onStickEnd}
      >
        <div className="w-12 h-12 rounded-full bg-cyan-400/50 border border-cyan-300 shadow-lg pointer-events-none flex items-center justify-center text-[10px] text-black font-bold font-orbitron">
          MOVE
        </div>
      </div>

      {flash && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-white animate-[fadeOut_1s_ease-out_forwards] pointer-events-none">
          <div className="text-center px-4">
            <div className="text-3xl sm:text-5xl font-black tracking-tight text-black font-orbitron">YOU HAVE AWAKENED</div>
            <div className="mt-2 text-sm text-cyan-700 font-bold tracking-widest font-orbitron">ENTERING THE COLONY</div>
          </div>
        </div>
      )}

      <style>{`@keyframes fadeOut { 0%{opacity:1} 70%{opacity:1} 100%{opacity:0} }`}</style>
    </div>
  );
}
