import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { initAudio, sfx } from "@/game/audio";

interface Props {
  onAwakened: () => void;
  onSkip: () => void;
}

export default function RoutineCity({ onAwakened, onSkip }: Props) {
  const mountRef = useRef<HTMLDivElement>(null);
  const [flash, setFlash] = useState(false);
  const [offPath, setOffPath] = useState(false);
  const awakenedRef = useRef(false);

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
    scene.fog = new THREE.FogExp2(0x1a1a1f, 0.04);
    const camera = new THREE.PerspectiveCamera(55, w / h, 0.1, 200);
    camera.position.set(0, 7, 10);
    camera.lookAt(0, 0, 0);

    scene.add(new THREE.AmbientLight(0x555566, 1.2));
    const dir = new THREE.DirectionalLight(0x9999aa, 0.9);
    dir.position.set(5, 12, 6);
    scene.add(dir);

    // grey plaza
    const plaza = new THREE.Mesh(
      new THREE.CircleGeometry(22, 48),
      new THREE.MeshStandardMaterial({ color: 0x2a2a30, metalness: 0.2, roughness: 0.8 }),
    );
    plaza.rotation.x = -Math.PI / 2;
    scene.add(plaza);

    // grey path (a strip along z)
    const path = new THREE.Mesh(
      new THREE.PlaneGeometry(2.2, 44),
      new THREE.MeshStandardMaterial({
        color: 0x3a3a44,
        emissive: 0x1a1a22,
        emissiveIntensity: 0.4,
        roughness: 0.6,
      }),
    );
    path.rotation.x = -Math.PI / 2;
    path.position.y = 0.01;
    scene.add(path);

    // glitch shard
    const shard = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.4, 0),
      new THREE.MeshBasicMaterial({ color: 0x22d3ee }),
    );
    shard.position.set(3.2, 0.8, 2);
    scene.add(shard);
    const shardLight = new THREE.PointLight(0x22d3ee, 2, 8);
    shardLight.position.copy(shard.position);
    scene.add(shardLight);

    const greyMat = () => new THREE.MeshStandardMaterial({ color: 0x6a6a74, roughness: 0.8, metalness: 0.1 });

    function makeCitizen(x: number, z: number): THREE.Group {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 0.5, 4, 8), greyMat());
      body.position.y = 0.5;
      g.add(body);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 8), greyMat());
      head.position.y = 0.95;
      g.add(head);
      g.position.set(x, 0, z);
      return g;
    }

    // player citizen
    const player = makeCitizen(0, 4);
    scene.add(player);

    // npc citizens walking on path
    const npcs: { g: THREE.Group; z: number; speed: number }[] = [];
    for (let i = 0; i < 10; i++) {
      const z = -18 + i * 4;
      const n = makeCitizen((Math.random() - 0.5) * 1.4, z);
      scene.add(n);
      npcs.push({ g: n, z, speed: 1.2 + Math.random() * 0.6 });
    }

    // scattered idle citizens off path
    for (let i = 0; i < 6; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 6 + Math.random() * 10;
      const c = makeCitizen(Math.cos(a) * r, Math.sin(a) * r);
      scene.add(c);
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
      shard.rotation.y += dt * 1.5;
      shard.position.y = 0.8 + Math.sin(t * 2) * 0.15;

      // auto walk forward on path
      let mx = 0, mz = 0;
      if (keys["KeyW"] || keys["ArrowUp"]) { mz -= 1; autoWalk = false; }
      if (keys["KeyS"] || keys["ArrowDown"]) { mz += 1; autoWalk = false; }
      if (keys["KeyA"] || keys["ArrowLeft"]) { mx -= 1; autoWalk = false; }
      if (keys["KeyD"] || keys["ArrowRight"]) { mx += 1; autoWalk = false; }
      if (autoWalk) mz = -0.6;

      const mlen = Math.hypot(mx, mz);
      if (mlen > 0.01) {
        mx /= Math.max(1, mlen);
        mz /= Math.max(1, mlen);
        const speed = 3.2;
        playerVel.x = mx * speed;
        playerVel.z = mz * speed;
      } else {
        playerVel.set(0, 0, 0);
      }
      playerPos.addScaledVector(playerVel, dt);
      // clamp to plaza
      const r = Math.hypot(playerPos.x, playerPos.z);
      if (r > 20) {
        const n = playerPos.clone().setY(0).normalize();
        playerPos.copy(n.multiplyScalar(20));
      }
      player.position.copy(playerPos);

      // NPCs walk
      for (const n of npcs) {
        n.z += n.speed * dt;
        if (n.z > 8) n.z = -20;
        n.g.position.z = n.z;
        n.g.position.x = Math.sin(t + n.z) * 0.4;
      }

      // camera follow
      camera.position.lerp(new THREE.Vector3(playerPos.x, 7, playerPos.z + 6), 0.05);
      camera.lookAt(playerPos.x, 1, playerPos.z - 1);

      // check off path or shard
      const off = Math.abs(playerPos.x) > 1.2 && !awakened;
      const distShard = playerPos.distanceTo(shard.position);
      if (!awakened && (off || distShard < 1.2)) {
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
    <div className="relative h-full w-full overflow-hidden bg-[#15151a]">
      <div ref={mountRef} className="absolute inset-0" />

      {/* Top HUD */}
      <div className="absolute top-4 left-1/2 -translate-x-1/2 max-w-md w-full px-4">
        <div className="bg-black/60 backdrop-blur rounded-xl border border-white/10 px-4 py-2.5 text-center">
          <div className="text-[10px] text-slate-400 uppercase tracking-widest">Routine Compliance</div>
          <div className="text-lg font-black text-slate-200">100%</div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {offPath ? "You're stepping off the path..." : "Follow the path or step off to break your routine."}
          </div>
        </div>
      </div>

      {/* controls hint */}
      <div className="absolute bottom-4 left-4 bg-black/50 backdrop-blur rounded-lg border border-white/10 px-3 py-2 text-[11px] text-slate-400">
        <div className="text-slate-300 font-bold mb-1">MOVE</div>
        WASD / Arrow Keys — step off the path or touch the glowing cyan shard to awaken.
      </div>

      {/* Quick Demo Skip */}
      <button
        onClick={() => { initAudio(); sfx.awakening(); onSkip(); }}
        className="absolute top-4 right-4 px-3 py-1.5 text-xs font-bold rounded-lg bg-cyan-500/15 text-cyan-300 border border-cyan-500/40 hover:bg-cyan-500/25 backdrop-blur"
      >
        Quick Demo Skip
      </button>

      {/* awakening flash */}
      {flash && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-white animate-[fadeOut_1.1s_ease-out_forwards] pointer-events-none">
          <div className="text-center">
            <div className="text-4xl sm:text-6xl font-black tracking-tight text-black animate-pulse">YOU HAVE AWAKENED</div>
            <div className="mt-2 text-sm text-cyan-700 font-bold tracking-widest">CHARACTER LAB UNLOCKED</div>
          </div>
        </div>
      )}

      <style>{`@keyframes fadeOut { 0%{opacity:1} 70%{opacity:1} 100%{opacity:0} }`}</style>
    </div>
  );
}
