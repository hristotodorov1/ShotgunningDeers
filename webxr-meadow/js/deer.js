import * as THREE from 'three';
import {
  WATERFALL_POOL_Z,
  WATERFALL_X,
  WATERFALL_Z,
  WORLD_BOUNDS,
  getStreamFactor,
  getTerrainHeight,
} from './terrain.js';
import { resolveCollisions } from './collisions.js';

function createOutlinedMesh(geometry, material, outlineMat, outlineScale = 1.09) {
  const group = new THREE.Group();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);

  const outline = new THREE.Mesh(geometry, outlineMat);
  outline.scale.setScalar(outlineScale);
  group.add(outline);
  return { group, mesh, outline };
}

function buildDeerVisual(isStag, materials) {
  const root = new THREE.Group();
  const { coatMat, bellyMat, darkMat, antlerMat, outlineMat } = materials;

  // Torso
  const torsoGeo = new THREE.BoxGeometry(0.46, 0.44, 1.02);
  const torso = createOutlinedMesh(torsoGeo, coatMat, outlineMat, 1.08);
  torso.group.position.set(0, 0.92, 0);
  root.add(torso.group);

  // Cream belly & white rump tail
  const belly = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.14, 0.88), bellyMat);
  belly.position.set(0, 0.72, 0);
  root.add(belly);

  const tail = createOutlinedMesh(new THREE.ConeGeometry(0.08, 0.22, 6), bellyMat, outlineMat, 1.15);
  tail.group.position.set(0, 1.04, 0.54);
  tail.group.rotation.x = 0.75;
  root.add(tail.group);

  // Neck + Head pivot
  const neckPivot = new THREE.Group();
  neckPivot.position.set(0, 1.04, -0.4);
  root.add(neckPivot);

  const neckGeo = new THREE.BoxGeometry(0.24, 0.52, 0.26);
  const neck = createOutlinedMesh(neckGeo, coatMat, outlineMat, 1.1);
  neck.group.position.set(0, 0.2, -0.06);
  neck.group.rotation.x = 0.32;
  neckPivot.add(neck.group);

  const headGeo = new THREE.BoxGeometry(0.26, 0.24, 0.42);
  const head = createOutlinedMesh(headGeo, coatMat, outlineMat, 1.1);
  head.group.position.set(0, 0.46, -0.2);
  neckPivot.add(head.group);

  const nose = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.11, 0.1), darkMat);
  nose.position.set(0, 0.43, -0.41);
  neckPivot.add(nose);

  // Ears
  const earGeo = new THREE.ConeGeometry(0.06, 0.17, 5);
  for (const sx of [-1, 1]) {
    const ear = createOutlinedMesh(earGeo, coatMat, outlineMat, 1.14);
    ear.group.position.set(sx * 0.13, 0.59, -0.08);
    ear.group.rotation.z = -sx * 0.55;
    ear.group.rotation.x = 0.2;
    neckPivot.add(ear.group);
  }

  // Branching antlers on stags
  if (isStag) {
    const mainBeamGeo = new THREE.CylinderGeometry(0.022, 0.03, 0.44, 5);
    const tineGeo = new THREE.CylinderGeometry(0.014, 0.02, 0.22, 5);
    for (const sx of [-1, 1]) {
      const beam = createOutlinedMesh(mainBeamGeo, antlerMat, outlineMat, 1.25);
      beam.group.position.set(sx * 0.11, 0.74, -0.1);
      beam.group.rotation.z = -sx * 0.35;
      beam.group.rotation.x = -0.18;
      neckPivot.add(beam.group);

      const tine = createOutlinedMesh(tineGeo, antlerMat, outlineMat, 1.28);
      tine.group.position.set(sx * 0.19, 0.82, -0.16);
      tine.group.rotation.z = sx * 0.25;
      tine.group.rotation.x = 0.45;
      neckPivot.add(tine.group);
    }
  }

  // Four articulated legs
  const legGeo = new THREE.BoxGeometry(0.12, 0.74, 0.13);
  legGeo.translate(0, -0.37, 0);
  const legs = [];
  const legOffsets = [
    [-0.14, 0.76, -0.36],
    [0.14, 0.76, -0.36],
    [-0.14, 0.76, 0.36],
    [0.14, 0.76, 0.36],
  ];
  for (const [lx, ly, lz] of legOffsets) {
    const leg = createOutlinedMesh(legGeo, coatMat, outlineMat, 1.12);
    leg.group.position.set(lx, ly, lz);
    root.add(leg.group);
    legs.push(leg.group);
  }

  return { root, neckPivot, legs };
}

/**
 * Spawns wandering deer across the forest with crisp white silhouettes,
 * juicy hit launch physics, pooled blood particles, and automatic respawning.
 */
export function createDeerHerd({ scene, colliders = [] }) {
  const materials = {
    coatMat: new THREE.MeshStandardMaterial({ color: 0x9c6239, roughness: 0.85 }),
    bellyMat: new THREE.MeshStandardMaterial({ color: 0xeadbc8, roughness: 0.9 }),
    darkMat: new THREE.MeshStandardMaterial({ color: 0x221b18, roughness: 0.6 }),
    antlerMat: new THREE.MeshStandardMaterial({ color: 0xd8c7a8, roughness: 0.75 }),
    outlineMat: new THREE.MeshBasicMaterial({
      color: 0xffffff,
      side: THREE.BackSide,
    }),
  };

  // Pre-allocated blood particle pool (zero GC lag on shot)
  const bloodGeo = new THREE.DodecahedronGeometry(0.055, 0);
  const bloodMatBright = new THREE.MeshBasicMaterial({ color: 0xd1131b });
  const bloodMatDark = new THREE.MeshBasicMaterial({ color: 0x7d080d });
  const bloodPool = [];
  for (let i = 0; i < 96; i++) {
    const drop = new THREE.Mesh(bloodGeo, i % 2 === 0 ? bloodMatBright : bloodMatDark);
    drop.visible = false;
    drop.userData = {
      active: false,
      vx: 0,
      vy: 0,
      vz: 0,
      life: 0,
      maxLife: 1.4,
      landed: false,
    };
    scene.add(drop);
    bloodPool.push(drop);
  }
  let bloodCursor = 0;

  function spawnBloodBurst(origin, shotDir) {
    for (let i = 0; i < 24; i++) {
      const drop = bloodPool[bloodCursor];
      bloodCursor = (bloodCursor + 1) % bloodPool.length;
      const u = drop.userData;
      drop.position.copy(origin);
      drop.position.x += (Math.random() - 0.5) * 0.25;
      drop.position.y += (Math.random() - 0.5) * 0.25;
      drop.position.z += (Math.random() - 0.5) * 0.25;
      const s = 0.65 + Math.random() * 1.15;
      drop.scale.setScalar(s);
      drop.visible = true;

      const spraySpeed = 2.4 + Math.random() * 4.2;
      u.active = true;
      u.landed = false;
      u.vx = shotDir.x * spraySpeed * 0.7 + (Math.random() - 0.5) * 3.4;
      u.vy = 1.8 + Math.random() * 3.6;
      u.vz = shotDir.z * spraySpeed * 0.7 + (Math.random() - 0.5) * 3.4;
      u.life = 0;
      u.maxLife = 1.2 + Math.random() * 0.9;
    }
  }

  function pickForestSpot(avoidPos = null) {
    for (let attempt = 0; attempt < 30; attempt++) {
      // Spawn primarily in the forest & valley edges around the meadow
      const angle = Math.random() * Math.PI * 2;
      const r = 16 + Math.random() * 82;
      const x = THREE.MathUtils.clamp(Math.cos(angle) * r, WORLD_BOUNDS.minX + 6, WORLD_BOUNDS.maxX - 6);
      const z = THREE.MathUtils.clamp(-25 + Math.sin(angle) * r, WORLD_BOUNDS.minZ + 8, WORLD_BOUNDS.maxZ - 8);

      if (getStreamFactor(x, z) > 0.25) continue;
      if (Math.hypot(x - WATERFALL_X, z - WATERFALL_POOL_Z) < 8) continue;
      if (z < WATERFALL_Z + 8) continue;
      if (avoidPos && Math.hypot(x - avoidPos.x, z - avoidPos.z) < 22) continue;

      const resolved = resolveCollisions(colliders, x, z, 0.8);
      return { x: resolved.x, z: resolved.z };
    }
    return { x: 18, z: -32 };
  }

  function pickNextWaypoint(deer) {
    for (let attempt = 0; attempt < 15; attempt++) {
      const angle = deer.yaw + (Math.random() - 0.5) * 2.2;
      const dist = 8 + Math.random() * 18;
      const tx = THREE.MathUtils.clamp(
        deer.root.position.x - Math.sin(angle) * dist,
        WORLD_BOUNDS.minX + 5,
        WORLD_BOUNDS.maxX - 5
      );
      const tz = THREE.MathUtils.clamp(
        deer.root.position.z - Math.cos(angle) * dist,
        WORLD_BOUNDS.minZ + 6,
        WORLD_BOUNDS.maxZ - 6
      );
      if (getStreamFactor(tx, tz) > 0.35) continue;
      if (Math.hypot(tx - WATERFALL_X, tz - WATERFALL_POOL_Z) < 7) continue;
      deer.targetX = tx;
      deer.targetZ = tz;
      return;
    }
    deer.targetX = 0;
    deer.targetZ = -20;
  }

  const herdCount = 16;
  const deerList = [];

  for (let i = 0; i < herdCount; i++) {
    const isStag = i % 3 !== 0;
    const visual = buildDeerVisual(isStag, materials);
    const spot = pickForestSpot();
    const y = getTerrainHeight(spot.x, spot.z);
    visual.root.position.set(spot.x, y, spot.z);
    visual.root.rotation.y = Math.random() * Math.PI * 2;
    scene.add(visual.root);

    const deer = {
      id: i,
      root: visual.root,
      neckPivot: visual.neckPivot,
      legs: visual.legs,
      state: 'walk', // 'walk' | 'graze' | 'launched' | 'respawn'
      yaw: visual.root.rotation.y,
      targetX: spot.x,
      targetZ: spot.z,
      pauseTimer: 0,
      walkPhase: Math.random() * Math.PI * 2,
      speed: 1.55 + Math.random() * 0.75,
      // Ragdoll launch state
      vx: 0,
      vy: 0,
      vz: 0,
      angVx: 0,
      angVy: 0,
      angVz: 0,
      ragdollTimer: 0,
      respawnTimer: 0,
      bounced: false,
      hitRadius: 0.78,
    };
    pickNextWaypoint(deer);
    deerList.push(deer);
  }

  function hitDeer(deer, hitPoint, shotDir) {
    if (deer.state === 'launched' || deer.state === 'respawn') return false;

    spawnBloodBurst(hitPoint, shotDir);

    // Juicy gentle upward launch & spin along the shotgun blast
    deer.state = 'launched';
    deer.ragdollTimer = 0;
    deer.bounced = false;

    const pushSpeed = 6.2 + Math.random() * 2.2;
    deer.vx = shotDir.x * pushSpeed + (Math.random() - 0.5) * 1.4;
    deer.vy = 5.2 + Math.random() * 1.6;
    deer.vz = shotDir.z * pushSpeed + (Math.random() - 0.5) * 1.4;

    deer.angVx = (Math.random() - 0.5) * 6.5 + 2.8;
    deer.angVy = (Math.random() - 0.5) * 7.5;
    deer.angVz = (Math.random() - 0.5) * 6.5;

    return true;
  }

  function update(dt, playerPos = null) {
    for (let i = 0; i < deerList.length; i++) {
      const d = deerList[i];

      if (d.state === 'respawn') {
        d.respawnTimer -= dt;
        if (d.respawnTimer <= 0) {
          const spot = pickForestSpot(playerPos);
          d.root.position.set(spot.x, getTerrainHeight(spot.x, spot.z), spot.z);
          d.root.rotation.set(0, Math.random() * Math.PI * 2, 0);
          d.root.scale.setScalar(1.0);
          d.yaw = d.root.rotation.y;
          d.state = 'walk';
          d.root.visible = true;
          pickNextWaypoint(d);
        }
        continue;
      }

      if (d.state === 'launched') {
        d.ragdollTimer += dt;
        d.vy -= 14.5 * dt;
        d.root.position.x += d.vx * dt;
        d.root.position.y += d.vy * dt;
        d.root.position.z += d.vz * dt;

        d.root.rotation.x += d.angVx * dt;
        d.root.rotation.y += d.angVy * dt;
        d.root.rotation.z += d.angVz * dt;

        const groundY = getTerrainHeight(d.root.position.x, d.root.position.z);
        if (d.root.position.y <= groundY + 0.35 && d.vy < 0) {
          d.root.position.y = groundY + 0.35;
          if (!d.bounced) {
            d.bounced = true;
            d.vy = Math.abs(d.vy) * 0.38;
            d.vx *= 0.48;
            d.vz *= 0.48;
            d.angVx *= 0.35;
            d.angVy *= 0.35;
            d.angVz *= 0.35;
          } else {
            d.vy = 0;
            d.vx *= 0.85;
            d.vz *= 0.85;
            d.angVx *= 0.85;
            d.angVy *= 0.85;
            d.angVz *= 0.85;
          }
        }

        // Smooth shrink & vanish after 2.3s, then respawn in the forest
        if (d.ragdollTimer > 1.9) {
          const shrink = Math.max(0, 1 - (d.ragdollTimer - 1.9) / 0.5);
          d.root.scale.setScalar(shrink);
          if (shrink <= 0.01) {
            d.root.visible = false;
            d.state = 'respawn';
            d.respawnTimer = 2.5 + Math.random() * 2.5;
          }
        }
        continue;
      }

      if (d.state === 'graze') {
        d.pauseTimer -= dt;
        d.neckPivot.rotation.x = THREE.MathUtils.lerp(d.neckPivot.rotation.x, 0.58, Math.min(1, dt * 4));
        for (const leg of d.legs) {
          leg.rotation.x = THREE.MathUtils.lerp(leg.rotation.x, 0, Math.min(1, dt * 6));
        }
        if (d.pauseTimer <= 0) {
          d.state = 'walk';
          pickNextWaypoint(d);
        }
        continue;
      }

      // Walk state
      d.neckPivot.rotation.x = THREE.MathUtils.lerp(d.neckPivot.rotation.x, 0.0, Math.min(1, dt * 5));
      const dx = d.targetX - d.root.position.x;
      const dz = d.targetZ - d.root.position.z;
      const distToTarget = Math.hypot(dx, dz);

      if (distToTarget < 1.2) {
        d.state = 'graze';
        d.pauseTimer = 1.8 + Math.random() * 2.8;
        continue;
      }

      // Desired yaw facing target (-Z is deer forward)
      const desiredYaw = Math.atan2(-dx, -dz);
      let angleDiff = desiredYaw - d.yaw;
      while (angleDiff > Math.PI) angleDiff -= Math.PI * 2;
      while (angleDiff < -Math.PI) angleDiff += Math.PI * 2;
      d.yaw += THREE.MathUtils.clamp(angleDiff, -dt * 2.4, dt * 2.4);

      const nx = d.root.position.x - Math.sin(d.yaw) * d.speed * dt;
      const nz = d.root.position.z - Math.cos(d.yaw) * d.speed * dt;
      const resolved = resolveCollisions(colliders, nx, nz, 0.55);

      // If blocked by an obstacle, pick a fresh waypoint
      if (Math.hypot(resolved.x - nx, resolved.z - nz) > 0.08) {
        pickNextWaypoint(d);
      }

      d.root.position.x = THREE.MathUtils.clamp(resolved.x, WORLD_BOUNDS.minX + 3, WORLD_BOUNDS.maxX - 3);
      d.root.position.z = THREE.MathUtils.clamp(resolved.z, WORLD_BOUNDS.minZ + 4, WORLD_BOUNDS.maxZ - 4);
      d.root.position.y = getTerrainHeight(d.root.position.x, d.root.position.z);
      d.root.rotation.set(0, d.yaw, 0);

      // Leg stride animation
      d.walkPhase += dt * d.speed * 4.5;
      const swing = Math.sin(d.walkPhase) * 0.42;
      d.legs[0].rotation.x = swing;
      d.legs[1].rotation.x = -swing;
      d.legs[2].rotation.x = -swing;
      d.legs[3].rotation.x = swing;
    }

    // Update pooled blood droplets
    for (let i = 0; i < bloodPool.length; i++) {
      const b = bloodPool[i];
      const u = b.userData;
      if (!u.active) continue;
      u.life += dt;
      if (u.life >= u.maxLife) {
        u.active = false;
        b.visible = false;
        continue;
      }

      if (!u.landed) {
        u.vy -= 13.5 * dt;
        b.position.x += u.vx * dt;
        b.position.y += u.vy * dt;
        b.position.z += u.vz * dt;
        const groundY = getTerrainHeight(b.position.x, b.position.z);
        if (b.position.y <= groundY + 0.04) {
          b.position.y = groundY + 0.04;
          u.landed = true;
        }
      } else if (u.life > u.maxLife * 0.6) {
        const fade = 1 - (u.life - u.maxLife * 0.6) / (u.maxLife * 0.4);
        b.scale.setScalar(Math.max(0.01, fade));
      }
    }
  }

  return {
    deerList,
    hitDeer,
    update,
  };
}
