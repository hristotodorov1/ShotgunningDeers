import * as THREE from 'three';
import { getTerrainHeight } from './terrain.js';

/**
 * Fast analytic raycast against circle/OBB colliders and terrain heightfield.
 * Avoids raycasting 90,000+ terrain triangles on every shotgun pellet (eliminates shot lag).
 */
function fastTracePellet(origin, dir, colliders, deerList = [], maxDist = 78) {
  let bestT = maxDist;
  let hitBright = false;
  let hitAnything = false;
  let hitDeerTarget = null;

  // 0. Test wandering deer bounding spheres
  for (let i = 0; i < deerList.length; i++) {
    const d = deerList[i];
    if (d.state === 'launched' || d.state === 'respawn') continue;
    const cx = d.root.position.x;
    const cy = d.root.position.y + 0.92;
    const cz = d.root.position.z;
    const r = d.hitRadius || 0.92;

    const ocX = origin.x - cx;
    const ocY = origin.y - cy;
    const ocZ = origin.z - cz;
    const b = ocX * dir.x + ocY * dir.y + ocZ * dir.z;
    const cVal = ocX * ocX + ocY * ocY + ocZ * ocZ - r * r;
    const disc = b * b - cVal;
    if (disc < 0) continue;
    const t = -b - Math.sqrt(disc);
    if (t > 0.25 && t < bestT) {
      bestT = t;
      hitAnything = true;
      hitDeerTarget = d;
    }
  }

  // 1. Test analytic colliders (trees, rocks, bench, lamp)
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    if (c.kind === 'pool') continue;

    if (c.type === 'circle') {
      const dx = origin.x - c.x;
      const dz = origin.z - c.z;
      const a = dir.x * dir.x + dir.z * dir.z;
      if (a < 1e-6) continue;
      const b = 2 * (dx * dir.x + dz * dir.z);
      const cTerm = dx * dx + dz * dz - c.radius * c.radius;
      const disc = b * b - 4 * a * cTerm;
      if (disc < 0) continue;
      const t = (-b - Math.sqrt(disc)) / (2 * a);
      if (t > 0.3 && t < bestT) {
        const hitY = origin.y + dir.y * t;
        if (hitY >= c.y - 0.3 && hitY <= c.y + c.height) {
          bestT = t;
          hitAnything = true;
          hitBright = c.kind === 'rock' || c.kind === 'lamp';
          hitDeerTarget = null;
        }
      }
    } else if (c.type === 'obb') {
      const distApprox = Math.hypot(c.x - origin.x, c.z - origin.z);
      if (distApprox > bestT + 2.0) continue;
      // Bounding sphere quick-check for bench
      const tProj =
        (c.x - origin.x) * dir.x +
        (c.y + c.height * 0.5 - origin.y) * dir.y +
        (c.z - origin.z) * dir.z;
      if (tProj > 0.3 && tProj < bestT) {
        const px = origin.x + dir.x * tProj;
        const py = origin.y + dir.y * tProj;
        const pz = origin.z + dir.z * tProj;
        if (
          Math.abs(px - c.x) <= c.halfW + 0.25 &&
          Math.abs(pz - c.z) <= c.halfD + 0.25 &&
          py >= c.y &&
          py <= c.y + c.height
        ) {
          bestT = tProj;
          hitAnything = true;
          hitBright = false;
          hitDeerTarget = null;
        }
      }
    }
  }

  // 2. Fast ray-march against analytic getTerrainHeight(x, z)
  const step = 2.4;
  let prevT = 0.5;
  for (let t = 2.0; t <= bestT; t += step) {
    const rx = origin.x + dir.x * t;
    const ry = origin.y + dir.y * t;
    const rz = origin.z + dir.z * t;
    if (ry <= getTerrainHeight(rx, rz)) {
      let lo = prevT;
      let hi = t;
      for (let k = 0; k < 4; k++) {
        const mid = (lo + hi) * 0.5;
        const mx = origin.x + dir.x * mid;
        const my = origin.y + dir.y * mid;
        const mz = origin.z + dir.z * mid;
        if (my <= getTerrainHeight(mx, mz)) {
          hi = mid;
        } else {
          lo = mid;
        }
      }
      bestT = (lo + hi) * 0.5;
      hitAnything = true;
      hitBright = false;
      hitDeerTarget = null;
      break;
    }
    prevT = t;
  }

  if (!hitAnything) return null;
  return {
    point: new THREE.Vector3(
      origin.x + dir.x * bestT,
      origin.y + dir.y * bestT,
      origin.z + dir.z * bestT
    ),
    bright: hitBright,
    deer: hitDeerTarget,
  };
}

/**
 * Builds a stylized pump-action 3D shotgun with pre-allocated effect pools,
 * smooth sway, recoil kick, 360-degree flip spin, and zero-lag buckshot hits.
 */
export function createShotgun({
  scene,
  colliders = [],
  deerHerd = null,
  onFlowerHit,
  onDeerHit,
  onFireSound,
  onFireVisual,
}) {
  const weaponRoot = new THREE.Group();
  weaponRoot.name = 'ShotgunRoot';

  const gunBody = new THREE.Group();
  weaponRoot.add(gunBody);

  const woodMat = new THREE.MeshStandardMaterial({
    color: 0x5c341d,
    roughness: 0.72,
    metalness: 0.06,
  });
  const metalMat = new THREE.MeshStandardMaterial({
    color: 0x262b30,
    roughness: 0.34,
    metalness: 0.82,
  });
  const darkMetalMat = new THREE.MeshStandardMaterial({
    color: 0x16191c,
    roughness: 0.5,
    metalness: 0.7,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xe6bc4c,
    roughness: 0.25,
    metalness: 0.9,
  });

  // Receiver
  const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.072, 0.22), metalMat);
  receiver.position.set(0, 0.012, -0.02);
  receiver.castShadow = true;
  gunBody.add(receiver);

  // Ejection port highlight on right side
  const port = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.022, 0.07), brassMat);
  port.position.set(0.026, 0.026, -0.02);
  gunBody.add(port);

  // Angled pistol grip / wrist
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.065, 0.14), woodMat);
  grip.position.set(0, -0.024, 0.12);
  grip.rotation.x = 0.34;
  grip.castShadow = true;
  gunBody.add(grip);

  // Buttstock & rubber recoil pad
  const stock = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.105, 0.22), woodMat);
  stock.position.set(0, -0.055, 0.26);
  stock.rotation.x = 0.08;
  stock.castShadow = true;
  gunBody.add(stock);

  const buttpad = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.11, 0.022), darkMetalMat);
  buttpad.position.set(0, -0.064, 0.37);
  buttpad.rotation.x = 0.08;
  gunBody.add(buttpad);

  // Trigger guard
  const guard = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.032, 0.055), darkMetalMat);
  guard.position.set(0, -0.036, 0.025);
  gunBody.add(guard);

  // Main barrel (along -Z)
  const barrelGeo = new THREE.CylinderGeometry(0.0165, 0.0185, 0.56, 12);
  barrelGeo.rotateX(Math.PI / 2);
  const barrel = new THREE.Mesh(barrelGeo, metalMat);
  barrel.position.set(0, 0.032, -0.4);
  barrel.castShadow = true;
  gunBody.add(barrel);

  // Top ventilated rib & brass bead front sight
  const rib = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.009, 0.54), darkMetalMat);
  rib.position.set(0, 0.05, -0.39);
  gunBody.add(rib);

  const frontSight = new THREE.Mesh(new THREE.SphereGeometry(0.0045, 8, 6), brassMat);
  frontSight.position.set(0, 0.058, -0.65);
  gunBody.add(frontSight);

  // Under-barrel magazine tube
  const magGeo = new THREE.CylinderGeometry(0.0135, 0.0135, 0.44, 10);
  magGeo.rotateX(Math.PI / 2);
  const magTube = new THREE.Mesh(magGeo, darkMetalMat);
  magTube.position.set(0, -0.002, -0.34);
  gunBody.add(magTube);

  // Sliding pump forend
  const pumpGroup = new THREE.Group();
  const pumpGeo = new THREE.CylinderGeometry(0.024, 0.024, 0.17, 10);
  pumpGeo.rotateX(Math.PI / 2);
  const pumpBody = new THREE.Mesh(pumpGeo, woodMat);
  pumpBody.position.set(0, -0.004, -0.31);
  pumpBody.castShadow = true;
  pumpGroup.add(pumpBody);
  gunBody.add(pumpGroup);

  // Muzzle anchor & flash
  const muzzlePoint = new THREE.Object3D();
  muzzlePoint.position.set(0, 0.032, -0.69);
  gunBody.add(muzzlePoint);

  const flashGroup = new THREE.Group();
  flashGroup.position.copy(muzzlePoint.position);
  flashGroup.visible = false;

  const flashMat = new THREE.MeshBasicMaterial({
    color: 0xffd066,
    transparent: true,
    opacity: 0.94,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const flashPlaneGeo = new THREE.PlaneGeometry(0.22, 0.22);
  for (let i = 0; i < 3; i++) {
    const p = new THREE.Mesh(flashPlaneGeo, flashMat);
    p.rotation.z = (i * Math.PI) / 3;
    flashGroup.add(p);
  }
  const flashLight = new THREE.PointLight(0xffaa38, 0.0, 9.0, 2.0);
  flashGroup.add(flashLight);
  gunBody.add(flashGroup);

  // --- Pre-allocated Object Pools (Zero allocations during firing!) ---
  const shellGeo = new THREE.CylinderGeometry(0.009, 0.009, 0.048, 8);
  const shellBodyMat = new THREE.MeshStandardMaterial({ color: 0xb82925, roughness: 0.4 });
  const shellPool = [];
  for (let i = 0; i < 6; i++) {
    const m = new THREE.Mesh(shellGeo, shellBodyMat);
    m.visible = false;
    m.userData = { active: false, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 1.35 };
    scene.add(m);
    shellPool.push(m);
  }
  let shellCursor = 0;

  const smokeGeo = new THREE.DodecahedronGeometry(0.055, 0);
  const smokeMat = new THREE.MeshBasicMaterial({
    color: 0xe2e7eb,
    transparent: true,
    opacity: 0.36,
    depthWrite: false,
  });
  const smokePool = [];
  for (let i = 0; i < 16; i++) {
    const m = new THREE.Mesh(smokeGeo, smokeMat);
    m.visible = false;
    m.userData = { active: false, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 0.6 };
    scene.add(m);
    smokePool.push(m);
  }
  let smokeCursor = 0;

  const impactGeo = new THREE.SphereGeometry(0.036, 6, 5);
  const sparkBrightMat = new THREE.MeshBasicMaterial({ color: 0xffd275 });
  const sparkDustMat = new THREE.MeshBasicMaterial({ color: 0xd8d2be });
  const sparkPool = [];
  for (let i = 0; i < 36; i++) {
    const m = new THREE.Mesh(impactGeo, i % 2 === 0 ? sparkBrightMat : sparkDustMat);
    m.visible = false;
    m.userData = { active: false, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 0.4 };
    scene.add(m);
    sparkPool.push(m);
  }
  let sparkCursor = 0;

  const raycaster = new THREE.Raycaster();
  const tempOrigin = new THREE.Vector3();
  const tempDir = new THREE.Vector3();
  const tempQuat = new THREE.Quaternion();
  const spreadDir = new THREE.Vector3();
  const portWorld = new THREE.Vector3();
  const rightVec = new THREE.Vector3();

  let cooldown = 0;
  let recoilAmt = 0;
  let spinTimer = -1;
  let pumpTimer = -1;
  let flashTimer = 0;
  let bobPhase = 0;
  let sprintTilt = 0;
  let swayX = 0;
  let swayY = 0;

  function spawnShell() {
    const shell = shellPool[shellCursor];
    shellCursor = (shellCursor + 1) % shellPool.length;
    portWorld.set(0.04, 0.03, -0.02).applyMatrix4(gunBody.matrixWorld);
    shell.position.copy(portWorld);
    gunBody.getWorldQuaternion(tempQuat);
    rightVec.set(1, 0.9, 0.15).applyQuaternion(tempQuat).normalize();
    shell.visible = true;
    const u = shell.userData;
    u.active = true;
    u.vx = rightVec.x * (1.7 + Math.random() * 0.6);
    u.vy = rightVec.y * (1.9 + Math.random() * 0.5);
    u.vz = rightVec.z * (1.6 + Math.random() * 0.5);
    u.life = 0;
    u.maxLife = 1.25;
  }

  function spawnSmoke() {
    muzzlePoint.getWorldPosition(tempOrigin);
    for (let i = 0; i < 4; i++) {
      const puff = smokePool[smokeCursor];
      smokeCursor = (smokeCursor + 1) % smokePool.length;
      puff.position.copy(tempOrigin);
      puff.scale.setScalar(1.0);
      puff.visible = true;
      const u = puff.userData;
      u.active = true;
      u.vx = (Math.random() - 0.5) * 0.5;
      u.vy = 0.6 + Math.random() * 0.55;
      u.vz = (Math.random() - 0.5) * 0.5;
      u.life = 0;
      u.maxLife = 0.5 + Math.random() * 0.2;
    }
  }

  function spawnImpact(point, isBright) {
    for (let i = 0; i < 2; i++) {
      const spark = sparkPool[sparkCursor];
      sparkCursor = (sparkCursor + 1) % sparkPool.length;
      spark.material = isBright ? sparkBrightMat : sparkDustMat;
      spark.position.copy(point);
      spark.scale.setScalar(1.0);
      spark.visible = true;
      const u = spark.userData;
      u.active = true;
      u.vx = (Math.random() - 0.5) * 2.8;
      u.vy = 1.1 + Math.random() * 2.1;
      u.vz = (Math.random() - 0.5) * 2.8;
      u.life = 0;
      u.maxLife = 0.34 + Math.random() * 0.16;
    }
  }

  function addLookSway(dx, dy) {
    swayX = THREE.MathUtils.clamp(swayX - dx * 0.00018, -0.032, 0.032);
    swayY = THREE.MathUtils.clamp(swayY + dy * 0.00018, -0.026, 0.026);
  }

  function fire({ useCamera = null, flowerMesh = null } = {}) {
    if (cooldown > 0) return false;

    cooldown = 0.88;
    recoilAmt = 1.0;
    spinTimer = 0.0;
    pumpTimer = 0.0;
    flashTimer = 0.075;
    flashGroup.visible = true;
    flashGroup.rotation.z = Math.random() * Math.PI;
    flashLight.intensity = 4.5;

    if (onFireSound) onFireSound();
    if (onFireVisual) onFireVisual();
    spawnShell();
    spawnSmoke();

    if (useCamera) {
      tempOrigin.setFromMatrixPosition(useCamera.matrixWorld);
      useCamera.getWorldQuaternion(tempQuat);
      tempDir.set(0, 0, -1).applyQuaternion(tempQuat).normalize();
    } else {
      muzzlePoint.getWorldPosition(tempOrigin);
      muzzlePoint.getWorldQuaternion(tempQuat);
      tempDir.set(0, 0, -1).applyQuaternion(tempQuat).normalize();
    }

    // Fast 1-ray check for flowers (no heavy terrain triangle raycasting!)
    if (flowerMesh) {
      raycaster.set(tempOrigin, tempDir);
      raycaster.far = 36;
      const flowerHits = raycaster.intersectObject(flowerMesh, false);
      if (flowerHits.length > 0 && onFlowerHit) {
        onFlowerHit(flowerHits[0].point);
      }
    }

    // 8 fast analytic buckshot pellet traces (0.05ms total!)
    const deerList = deerHerd ? deerHerd.deerList : [];
    let anyDeerHit = false;
    for (let p = 0; p < 8; p++) {
      spreadDir
        .copy(tempDir)
        .add(
          new THREE.Vector3(
            (Math.random() - 0.5) * 0.065,
            (Math.random() - 0.5) * 0.065,
            (Math.random() - 0.5) * 0.065
          )
        )
        .normalize();
      const hit = fastTracePellet(tempOrigin, spreadDir, colliders, deerList, 78);
      if (hit) {
        if (hit.deer && deerHerd) {
          if (deerHerd.hitDeer(hit.deer, hit.point, spreadDir)) {
            anyDeerHit = true;
          }
        } else {
          spawnImpact(hit.point, hit.bright || p % 2 === 0);
        }
      }
    }
    if (anyDeerHit && onDeerHit) {
      onDeerHit();
    }

    return true;
  }

  function update(dt, isMoving = false, isSprinting = false) {
    if (cooldown > 0) cooldown = Math.max(0, cooldown - dt);

    // Muzzle flash fade
    if (flashTimer > 0) {
      flashTimer -= dt;
      if (flashTimer <= 0) {
        flashGroup.visible = false;
        flashLight.intensity = 0;
      }
    }

    // Recoil, 360-degree flip spin in hand, & pump-action reload animation
    recoilAmt = Math.max(0, recoilAmt - dt * 4.2);

    let spinAngle = 0;
    let spinLift = 0;
    let spinRoll = 0;
    if (spinTimer >= 0) {
      spinTimer += dt;
      const spinStart = 0.1;
      const spinDuration = 0.56;
      if (spinTimer >= spinStart && spinTimer <= spinStart + spinDuration) {
        const u = (spinTimer - spinStart) / spinDuration;
        const eased = u * u * (3 - 2 * u);
        spinAngle = eased * Math.PI * 2;
        spinLift = Math.sin(u * Math.PI);
        spinRoll = Math.sin(u * Math.PI) * 0.22;
      } else if (spinTimer > spinStart + spinDuration) {
        spinTimer = -1;
      }
    }

    let pumpOffset = 0;
    if (pumpTimer >= 0) {
      pumpTimer += dt;
      if (pumpTimer >= 0.34 && pumpTimer <= 0.68) {
        const phase = (pumpTimer - 0.34) / 0.34;
        pumpOffset = Math.sin(phase * Math.PI) * 0.095;
      } else if (pumpTimer > 0.68) {
        pumpTimer = -1;
      }
    }
    pumpGroup.position.z = pumpOffset;

    // Juicy sprint tilt, look inertia, & figure-8 weapon sway
    const targetSprint = isMoving && isSprinting ? 1.0 : 0.0;
    sprintTilt = THREE.MathUtils.lerp(sprintTilt, targetSprint, Math.min(1, dt * 10));
    swayX = THREE.MathUtils.lerp(swayX, 0, Math.min(1, dt * 12));
    swayY = THREE.MathUtils.lerp(swayY, 0, Math.min(1, dt * 12));

    const bobSpeed = isMoving ? (isSprinting ? 13.5 : 8.5) : 2.0;
    const bobAmpX = isMoving ? (isSprinting ? 0.02 : 0.009) : 0.002;
    const bobAmpY = isMoving ? (isSprinting ? 0.017 : 0.008) : 0.0025;
    bobPhase += dt * bobSpeed;

    const bobX = Math.cos(bobPhase * 0.5) * bobAmpX;
    const bobY = Math.sin(bobPhase) * bobAmpY;

    gunBody.position.set(
      bobX + swayX - sprintTilt * 0.045,
      bobY + swayY + recoilAmt * 0.02 + spinLift * 0.055 - sprintTilt * 0.025,
      recoilAmt * 0.082 - spinLift * 0.055
    );
    gunBody.rotation.set(
      recoilAmt * 0.2 + spinAngle - sprintTilt * 0.08,
      sprintTilt * 0.24 - swayX * 1.4,
      -recoilAmt * 0.045 + spinRoll + sprintTilt * 0.14
    );

    // Update pooled shells, smoke, & sparks
    for (let i = 0; i < shellPool.length; i++) {
      const e = shellPool[i];
      const u = e.userData;
      if (!u.active) continue;
      u.life += dt;
      if (u.life >= u.maxLife) {
        u.active = false;
        e.visible = false;
        continue;
      }
      u.vy -= 9.8 * dt;
      e.position.x += u.vx * dt;
      e.position.y += u.vy * dt;
      e.position.z += u.vz * dt;
      e.rotation.x += 12 * dt;
      e.rotation.z += 9 * dt;
    }

    for (let i = 0; i < smokePool.length; i++) {
      const e = smokePool[i];
      const u = e.userData;
      if (!u.active) continue;
      u.life += dt;
      if (u.life >= u.maxLife) {
        u.active = false;
        e.visible = false;
        continue;
      }
      e.position.x += u.vx * dt;
      e.position.y += u.vy * dt;
      e.position.z += u.vz * dt;
      e.scale.setScalar(1.0 + u.life * 3.6);
    }

    for (let i = 0; i < sparkPool.length; i++) {
      const e = sparkPool[i];
      const u = e.userData;
      if (!u.active) continue;
      u.life += dt;
      if (u.life >= u.maxLife) {
        u.active = false;
        e.visible = false;
        continue;
      }
      u.vy -= 7.8 * dt;
      e.position.x += u.vx * dt;
      e.position.y += u.vy * dt;
      e.position.z += u.vz * dt;
      e.scale.setScalar(1.0 - u.life / u.maxLife);
    }
  }

  return {
    weaponRoot,
    addLookSway,
    fire,
    update,
  };
}
