import * as THREE from 'three';
import { getTerrainHeight } from './terrain.js';

/**
 * Adds fluttering meadow butterflies, floating pollen/fireflies,
 * and interactive petal/sparkle bursts when clicking flowers.
 */
export function createWildlife(scene) {
  // 1. Butterflies
  const butterflyColors = [0xffb84d, 0x8be0ff, 0xff89b5, 0xfff07c];
  const butterflies = [];
  const wingGeo = new THREE.PlaneGeometry(0.1, 0.08);
  wingGeo.translate(0.05, 0, 0);

  for (let i = 0; i < 24; i++) {
    const group = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({
      color: butterflyColors[i % butterflyColors.length],
      side: THREE.DoubleSide,
      roughness: 0.5,
    });
    const leftWing = new THREE.Mesh(wingGeo, mat);
    const rightWing = new THREE.Mesh(wingGeo, mat);
    rightWing.scale.x = -1;
    group.add(leftWing, rightWing);

    const centerAngle = (i / 24) * Math.PI * 2;
    const centerRadius = 4.0 + (i % 6) * 8.5;
    group.userData = {
      leftWing,
      rightWing,
      cx: Math.cos(centerAngle) * centerRadius,
      cz: -20 + Math.sin(centerAngle) * centerRadius,
      rx: 1.8 + (i % 3) * 0.9,
      rz: 1.5 + ((i + 1) % 3) * 1.1,
      speed: 0.42 + (i % 4) * 0.11,
      phase: i * 1.7,
      flapSpeed: 13 + (i % 4) * 2.5,
    };

    scene.add(group);
    butterflies.push(group);
  }

  // 2. Floating Pollen / Night Fireflies
  const particleCount = 280;
  const positions = new Float32Array(particleCount * 3);
  const seeds = [];

  for (let i = 0; i < particleCount; i++) {
    const r = Math.sqrt(Math.random()) * 78;
    const a = Math.random() * Math.PI * 2;
    const x = Math.cos(a) * r;
    const z = -25 + Math.sin(a) * r;
    const y = getTerrainHeight(x, z) + 0.35 + Math.random() * 2.4;
    positions[i * 3] = x;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = z;
    seeds.push({
      baseX: x,
      baseY: y,
      baseZ: z,
      phase: Math.random() * Math.PI * 2,
      speed: 0.4 + Math.random() * 0.6,
    });
  }

  const particleGeo = new THREE.BufferGeometry();
  particleGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));

  const particleMat = new THREE.PointsMaterial({
    color: 0xffe99c,
    size: 0.08,
    transparent: true,
    opacity: 0.45,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const particles = new THREE.Points(particleGeo, particleMat);
  scene.add(particles);

  // 3. Interactive Petal / Sparkle Bursts (pre-allocated pool for zero GC lag)
  const burstGeo = new THREE.PlaneGeometry(0.055, 0.055);
  const burstMats = [0xffb7c5, 0xfff3a8, 0xff8066, 0xb8aaff].map(
    (c) => new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide })
  );
  const burstPool = [];
  for (let i = 0; i < 48; i++) {
    const mesh = new THREE.Mesh(burstGeo, burstMats[i % burstMats.length]);
    mesh.visible = false;
    mesh.userData = { active: false, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 1.0 };
    scene.add(mesh);
    burstPool.push(mesh);
  }
  let burstCursor = 0;

  function spawnBurst(origin) {
    for (let i = 0; i < 12; i++) {
      const mesh = burstPool[burstCursor];
      burstCursor = (burstCursor + 1) % burstPool.length;
      const u = mesh.userData;
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.5 + Math.random() * 1.1;
      mesh.position.copy(origin);
      mesh.scale.setScalar(1.0);
      mesh.visible = true;
      u.active = true;
      u.vx = Math.cos(angle) * speed;
      u.vy = 1.0 + Math.random() * 1.2;
      u.vz = Math.sin(angle) * speed;
      u.life = 0;
      u.maxLife = 1.1 + Math.random() * 0.5;
    }
  }

  let fireflyBoost = 0.0;

  return {
    spawnBurst,
    setFireflyBoost(boost) {
      fireflyBoost = boost;
      particleMat.opacity = boost > 0.5 ? 0.9 : 0.42;
      particleMat.size = boost > 0.5 ? 0.11 : 0.075;
      particleMat.color.setHex(boost > 0.5 ? 0xd9ff7a : 0xfff2bf);
    },
    update(dt, elapsed) {
      // Butterflies hide at night
      const showButterflies = fireflyBoost < 1.0;
      for (const b of butterflies) {
        b.visible = showButterflies;
        if (!showButterflies) continue;

        const d = b.userData;
        const t = elapsed * d.speed + d.phase;
        const x = d.cx + Math.sin(t) * d.rx;
        const z = d.cz + Math.cos(t * 1.3) * d.rz;
        const y = getTerrainHeight(x, z) + 0.75 + Math.sin(t * 2.7) * 0.32;

        const nextT = t + 0.05;
        const nx = d.cx + Math.sin(nextT) * d.rx;
        const nz = d.cz + Math.cos(nextT * 1.3) * d.rz;
        b.position.set(x, y, z);
        b.lookAt(nx, y, nz);

        const flap = Math.sin(elapsed * d.flapSpeed + d.phase) * 1.05;
        d.leftWing.rotation.z = flap;
        d.rightWing.rotation.z = -flap;
      }

      // Floating pollen / fireflies
      const posAttr = particleGeo.attributes.position;
      for (let i = 0; i < particleCount; i++) {
        const s = seeds[i];
        const t = elapsed * s.speed + s.phase;
        posAttr.setXYZ(
          i,
          s.baseX + Math.sin(t) * 0.55,
          s.baseY + Math.sin(t * 1.4) * 0.35,
          s.baseZ + Math.cos(t * 0.9) * 0.55
        );
      }
      posAttr.needsUpdate = true;

      // Update pooled bursts
      for (let i = 0; i < burstPool.length; i++) {
        const p = burstPool[i];
        const u = p.userData;
        if (!u.active) continue;
        u.life += dt;
        if (u.life >= u.maxLife) {
          u.active = false;
          p.visible = false;
          continue;
        }
        u.vy -= 1.4 * dt;
        p.position.x += u.vx * dt;
        p.position.y += u.vy * dt;
        p.position.z += u.vz * dt;
        p.rotation.x += 2.5 * dt;
        p.rotation.y += 1.8 * dt;
        p.scale.setScalar(1.0 - u.life / u.maxLife);
      }
    },
  };
}
