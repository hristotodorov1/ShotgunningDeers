import * as THREE from 'three';
import {
  WATERFALL_POOL_Z,
  WATERFALL_X,
  getPathCenterX,
  getPathFactor,
  getStreamFactor,
  getTerrainHeight,
} from './terrain.js';
import { createHitboxDebugGroup } from './collisions.js';

function seededRandom(seed) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function createGrassBladeGeometry() {
  // Tapered blade from y=0 to y=0.55 with 3 vertical segments
  const positions = new Float32Array([
    -0.035, 0.0, 0.0,
     0.035, 0.0, 0.0,
    -0.026, 0.18, 0.015,
     0.026, 0.18, 0.015,
    -0.014, 0.37, 0.04,
     0.014, 0.37, 0.04,
     0.0,   0.55, 0.08,
  ]);
  const indices = [
    0, 1, 2,
    1, 3, 2,
    2, 3, 4,
    3, 5, 4,
    4, 5, 6,
  ];
  const colors = new Float32Array([
    0.20, 0.42, 0.15,
    0.20, 0.42, 0.15,
    0.34, 0.58, 0.20,
    0.34, 0.58, 0.20,
    0.48, 0.72, 0.26,
    0.48, 0.72, 0.26,
    0.62, 0.84, 0.32,
  ]);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Populates the meadow with instanced swaying grass, wildflowers, rocks, perimeter trees,
 * and a cozy wooden bench with a lantern.
 */
export function createFoliage(scene, extraColliders = []) {
  const rand = seededRandom(42026);
  const timeUniform = { value: 0 };
  const colliders = [...extraColliders];

  // 1. Swaying Instanced Grass (large meadow clearing + extended valley)
  const grassCount = 26000;
  const bladeGeo = createGrassBladeGeometry();
  const grassMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.85,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });

  grassMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = timeUniform;
    shader.vertexShader = 'uniform float uTime;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `
      #include <begin_vertex>
      float hFactor = clamp(position.y / 0.55, 0.0, 1.0);
      vec2 worldXZ = vec2(0.0);
      #ifdef USE_INSTANCING
        worldXZ = vec2(instanceMatrix[3][0], instanceMatrix[3][2]);
      #endif
      float sway = sin(uTime * 1.9 + worldXZ.x * 0.35 + worldXZ.y * 0.28) * 0.11
                 + cos(uTime * 3.1 + worldXZ.x * 0.7 - worldXZ.y * 0.5) * 0.035;
      transformed.x += sway * hFactor * hFactor;
      transformed.z += sway * 0.55 * hFactor * hFactor;
      `
    );
  };

  const grassMesh = new THREE.InstancedMesh(bladeGeo, grassMat, grassCount);
  grassMesh.name = 'MeadowGrass';
  grassMesh.receiveShadow = true;

  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();
  let placed = 0;
  let attempts = 0;

  while (placed < grassCount && attempts < grassCount * 4) {
    attempts++;
    let x, z;
    if (rand() < 0.6) {
      const r = Math.pow(rand(), 0.72) * 74.0;
      const theta = rand() * Math.PI * 2;
      x = Math.cos(theta) * r;
      z = Math.sin(theta) * r;
    } else {
      // Extended meadow corridor along path & stream toward the waterfall
      z = -132.0 + rand() * 212.0;
      x = getPathCenterX(z) + (rand() - 0.5) * 56.0;
    }

    if (getPathFactor(x, z) > 0.28) continue;
    if (getStreamFactor(x, z) > 0.14) continue;
    // Leave tiny clear patch right around the bench
    if (Math.hypot(x - 3.6, z + 4.4) < 1.65) continue;

    const y = getTerrainHeight(x, z);
    dummy.position.set(x, y - 0.02, z);
    dummy.rotation.set((rand() - 0.5) * 0.18, rand() * Math.PI * 2, (rand() - 0.5) * 0.18);
    const s = 0.72 + rand() * 0.85;
    dummy.scale.set(s, s * (0.85 + rand() * 0.5), s);
    dummy.updateMatrix();
    grassMesh.setMatrixAt(placed, dummy.matrix);

    tint.setHSL(0.24 + (rand() - 0.5) * 0.06, 0.52 + rand() * 0.2, 0.78 + rand() * 0.25);
    grassMesh.setColorAt(placed, tint);
    placed++;
  }
  grassMesh.count = placed;
  grassMesh.instanceMatrix.needsUpdate = true;
  if (grassMesh.instanceColor) grassMesh.instanceColor.needsUpdate = true;
  scene.add(grassMesh);

  // 2. Wildflowers (Stems + Blossom Heads)
  const flowerCount = 1200;
  const stemGeo = new THREE.CylinderGeometry(0.012, 0.016, 0.36, 5);
  stemGeo.translate(0, 0.18, 0);
  const stemMat = new THREE.MeshStandardMaterial({ color: 0x457c2c, roughness: 0.85 });

  const blossomGeo = new THREE.DodecahedronGeometry(0.065, 0);
  blossomGeo.scale(1.0, 0.45, 1.0);
  const blossomMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.6,
    metalness: 0.02,
  });

  const stemMesh = new THREE.InstancedMesh(stemGeo, stemMat, flowerCount);
  const blossomMesh = new THREE.InstancedMesh(blossomGeo, blossomMat, flowerCount);
  blossomMesh.name = 'Wildflowers';
  stemMesh.castShadow = false;
  blossomMesh.castShadow = true;

  const palette = [
    new THREE.Color(0xfff5d6), // Daisy cream
    new THREE.Color(0xff5e4d), // Poppy red
    new THREE.Color(0xffd24c), // Buttercup yellow
    new THREE.Color(0x9b8cff), // Lavender bluebell
    new THREE.Color(0xff9ecd), // Wild rose
  ];

  const flowerPositions = [];
  let fPlaced = 0;
  for (let i = 0; i < flowerCount * 3 && fPlaced < flowerCount; i++) {
    let x, z;
    if (rand() < 0.6) {
      const r = 1.8 + Math.pow(rand(), 0.78) * 56.0;
      const theta = rand() * Math.PI * 2;
      x = Math.cos(theta) * r;
      z = Math.sin(theta) * r;
    } else {
      z = -130.0 + rand() * 200.0;
      x = getPathCenterX(z) + (rand() - 0.5) * 44.0;
    }

    if (getPathFactor(x, z) > 0.24) continue;
    if (getStreamFactor(x, z) > 0.12) continue;
    if (Math.hypot(x - 3.6, z + 4.4) < 1.8) continue;

    const y = getTerrainHeight(x, z);
    const heightScale = 0.7 + rand() * 0.75;
    const yaw = rand() * Math.PI * 2;
    const tiltX = (rand() - 0.5) * 0.22;

    dummy.position.set(x, y, z);
    dummy.rotation.set(tiltX, yaw, 0);
    dummy.scale.set(1, heightScale, 1);
    dummy.updateMatrix();
    stemMesh.setMatrixAt(fPlaced, dummy.matrix);

    const headY = y + 0.36 * heightScale;
    dummy.position.set(x, headY, z);
    dummy.rotation.set(tiltX, yaw, 0);
    const headScale = 0.85 + rand() * 0.65;
    dummy.scale.setScalar(headScale);
    dummy.updateMatrix();
    blossomMesh.setMatrixAt(fPlaced, dummy.matrix);

    blossomMesh.setColorAt(fPlaced, palette[Math.floor(rand() * palette.length)]);
    flowerPositions.push(new THREE.Vector3(x, headY, z));
    fPlaced++;
  }
  stemMesh.count = fPlaced;
  blossomMesh.count = fPlaced;
  stemMesh.instanceMatrix.needsUpdate = true;
  blossomMesh.instanceMatrix.needsUpdate = true;
  if (blossomMesh.instanceColor) blossomMesh.instanceColor.needsUpdate = true;
  scene.add(stemMesh);
  scene.add(blossomMesh);

  // 3. Mossy Meadow Rocks
  const rockGeo = new THREE.DodecahedronGeometry(0.65, 1);
  const rockMat = new THREE.MeshStandardMaterial({
    color: 0x7c8279,
    roughness: 0.92,
    flatShading: true,
  });
  const rockCount = 56;
  const rockMesh = new THREE.InstancedMesh(rockGeo, rockMat, rockCount);
  rockMesh.castShadow = true;
  rockMesh.receiveShadow = true;

  let rocksPlaced = 0;
  for (let attempt = 0; attempt < rockCount * 6 && rocksPlaced < rockCount; attempt++) {
    let x, z;
    if (rand() < 0.55) {
      const r = 6.0 + rand() * 68.0;
      const theta = rand() * Math.PI * 2;
      x = Math.cos(theta) * r;
      z = Math.sin(theta) * r;
    } else {
      z = -130.0 + rand() * 200.0;
      x = getPathCenterX(z) + (rand() - 0.5) * 60.0;
    }
    if (getPathFactor(x, z) > 0.3) continue;
    if (getStreamFactor(x, z) > 0.15) continue;
    if (Math.hypot(x - 3.6, z + 4.4) < 2.2) continue;

    const y = getTerrainHeight(x, z);
    const sx = 0.6 + rand() * 1.3;
    const sy = 0.4 + rand() * 0.65;
    const sz = 0.6 + rand() * 1.2;
    dummy.position.set(x, y + sy * 0.25, z);
    dummy.rotation.set(rand() * 0.4, rand() * Math.PI * 2, rand() * 0.4);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    rockMesh.setMatrixAt(rocksPlaced, dummy.matrix);

    colliders.push({
      type: 'circle',
      kind: 'rock',
      x,
      z,
      y,
      radius: 0.65 * Math.max(sx, sz) * 0.92,
      height: 0.65 * sy * 1.65,
    });
    rocksPlaced++;
  }
  rockMesh.count = rocksPlaced;
  rockMesh.instanceMatrix.needsUpdate = true;
  scene.add(rockMesh);

  // 4. Multi-Tiered Dense Forest (Lower meadow rim, Tier 1 terraces, Tier 2/3 upper waterfall plateau)
  const broadleafMax = 450;
  const pineMax = 330;
  const bushMax = 480;

  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c402c, roughness: 0.95 });
  const broadleafMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.88,
    flatShading: true,
  });
  const pineMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.9,
    flatShading: true,
  });
  const bushMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.9,
    flatShading: true,
  });

  const broadTrunkGeo = new THREE.CylinderGeometry(0.22, 0.38, 3.8, 7);
  broadTrunkGeo.translate(0, 1.9, 0);
  const crownGeo = new THREE.DodecahedronGeometry(1.65, 1);

  const pineTrunkGeo = new THREE.CylinderGeometry(0.16, 0.3, 4.8, 7);
  pineTrunkGeo.translate(0, 2.4, 0);
  const pineConeGeo = new THREE.ConeGeometry(1.55, 3.0, 7);

  const bushGeo = new THREE.DodecahedronGeometry(0.82, 1);
  bushGeo.scale(1.2, 0.78, 1.2);

  const broadTrunkInst = new THREE.InstancedMesh(broadTrunkGeo, trunkMat, broadleafMax);
  const broadCrownInst = new THREE.InstancedMesh(crownGeo, broadleafMat, broadleafMax * 4);
  const pineTrunkInst = new THREE.InstancedMesh(pineTrunkGeo, trunkMat, pineMax);
  const pineTierInst = new THREE.InstancedMesh(pineConeGeo, pineMat, pineMax * 3);
  const bushInst = new THREE.InstancedMesh(bushGeo, bushMat, bushMax);

  for (const m of [broadTrunkInst, broadCrownInst, pineTrunkInst, pineTierInst, bushInst]) {
    m.castShadow = true;
    m.receiveShadow = true;
  }

  const broadColors = [
    new THREE.Color(0x2f692f),
    new THREE.Color(0x3d7d38),
    new THREE.Color(0x4d8c3e),
    new THREE.Color(0x5b9441),
  ];
  const pineColors = [
    new THREE.Color(0x1f4d2d),
    new THREE.Color(0x265934),
    new THREE.Color(0x2e643a),
  ];

  const placedTrees = [];
  const treeDummy = new THREE.Object3D();
  const partDummy = new THREE.Object3D();

  let broadCount = 0;
  let crownCount = 0;
  let pineCount = 0;
  let tierCount = 0;

  const totalTargetTrees = broadleafMax + pineMax;
  for (let i = 0; i < totalTargetTrees * 5 && broadCount + pineCount < totalTargetTrees; i++) {
    let x, z;
    const zoneRoll = rand();
    if (zoneRoll < 0.45) {
      // Lower meadow rim & flanks (open central clearing preserved)
      const radius = 20.0 + Math.pow(rand(), 0.85) * 95.0;
      const angle = rand() * Math.PI * 2;
      x = Math.cos(angle) * radius;
      z = Math.sin(angle) * radius;
    } else if (zoneRoll < 0.72) {
      // Tier 1 forested canyon terraces flanking the extended path & stream
      z = -132.0 + rand() * 78.0;
      const side = rand() < 0.5 ? -1 : 1;
      const offset = 11.0 + Math.pow(rand(), 0.85) * 105.0;
      x = getPathCenterX(z) + side * offset;
    } else {
      // Tier 2 & Tier 3 upper forest plateau above and behind the waterfall cliff
      z = -222.0 + rand() * 75.0;
      x = (rand() - 0.5) * 260.0;
    }

    if (Math.hypot(x, z) < 17.0) continue;
    if (getPathFactor(x, z) > 0.16) continue;
    if (getStreamFactor(x, z) > 0.14) continue;
    if (Math.hypot(x - WATERFALL_X, z - WATERFALL_POOL_Z) < 6.8) continue;

    // Skip steep vertical cliff wall so trees stand upright on terraces/plateau
    const cliffSlope = Math.abs(getTerrainHeight(x, z - 1.2) - getTerrainHeight(x, z + 1.2)) * 0.42;
    if (cliffSlope > 0.72) continue;

    // Prevent heavy trunk overlap while keeping a thick, natural canopy
    let tooClose = false;
    for (let j = 0; j < placedTrees.length; j++) {
      const dx = x - placedTrees[j][0];
      const dz = z - placedTrees[j][1];
      if (dx * dx + dz * dz < 6.5) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;
    placedTrees.push([x, z]);

    const y = getTerrainHeight(x, z) - 0.15;
    const yaw = rand() * Math.PI * 2;
    // Slightly more pines on the upper mountain forest tiers
    const pineBias = z < -60 ? 0.55 : 0.36;
    const isPine = pineCount < pineMax && (broadCount >= broadleafMax || rand() < pineBias);

    if (isPine) {
      const scale = 1.15 + rand() * 0.95;
      treeDummy.position.set(x, y, z);
      treeDummy.rotation.set((rand() - 0.5) * 0.05, yaw, (rand() - 0.5) * 0.05);
      treeDummy.scale.set(scale, scale, scale);
      treeDummy.updateMatrix();
      pineTrunkInst.setMatrixAt(pineCount, treeDummy.matrix);
      pineCount++;

      colliders.push({
        type: 'circle',
        kind: 'tree',
        x,
        z,
        y,
        radius: 0.34 * scale,
        height: 4.8 * scale,
      });

      const pColor = pineColors[Math.floor(rand() * pineColors.length)];
      const tiers = [
        [2.7, 1.18, 1.0],
        [4.2, 0.92, 0.95],
        [5.6, 0.64, 0.9],
      ];
      for (const [ty, ts, th] of tiers) {
        partDummy.position.set(0, ty, 0);
        partDummy.rotation.set(0, rand() * 0.6, 0);
        partDummy.scale.set(ts, th, ts);
        partDummy.updateMatrix();
        partDummy.matrix.premultiply(treeDummy.matrix);
        pineTierInst.setMatrixAt(tierCount, partDummy.matrix);
        pineTierInst.setColorAt(tierCount, pColor);
        tierCount++;
      }
    } else {
      const scale = 1.05 + rand() * 0.9;
      treeDummy.position.set(x, y, z);
      treeDummy.rotation.set((rand() - 0.5) * 0.06, yaw, (rand() - 0.5) * 0.06);
      treeDummy.scale.set(scale, scale, scale);
      treeDummy.updateMatrix();
      broadTrunkInst.setMatrixAt(broadCount, treeDummy.matrix);
      broadCount++;

      colliders.push({
        type: 'circle',
        kind: 'tree',
        x,
        z,
        y,
        radius: 0.38 * scale,
        height: 3.8 * scale,
      });

      const bColor = broadColors[Math.floor(rand() * broadColors.length)];
      const crownOffsets = [
        [0, 4.2, 0, 1.25],
        [-0.95, 3.6, 0.6, 0.9],
        [0.95, 3.7, -0.5, 0.95],
        [0.15, 5.1, 0.25, 0.85],
      ];
      for (const [cx, cy, cz, cs] of crownOffsets) {
        partDummy.position.set(cx, cy, cz);
        partDummy.rotation.set(rand() * 0.4, rand() * 0.8, 0);
        partDummy.scale.setScalar(cs);
        partDummy.updateMatrix();
        partDummy.matrix.premultiply(treeDummy.matrix);
        broadCrownInst.setMatrixAt(crownCount, partDummy.matrix);
        broadCrownInst.setColorAt(crownCount, bColor);
        crownCount++;
      }
    }
  }

  broadTrunkInst.count = broadCount;
  broadCrownInst.count = crownCount;
  pineTrunkInst.count = pineCount;
  pineTierInst.count = tierCount;

  // Forest undergrowth bushes along the treeline, terraces, and upper forest
  let bushCount = 0;
  for (let i = 0; i < bushMax * 4 && bushCount < bushMax; i++) {
    let x, z;
    if (rand() < 0.5) {
      const radius = 18.0 + rand() * 90.0;
      const angle = rand() * Math.PI * 2;
      x = Math.cos(angle) * radius;
      z = Math.sin(angle) * radius;
    } else {
      z = -215.0 + rand() * 195.0;
      x = (rand() - 0.5) * 235.0;
    }
    if (Math.hypot(x, z) < 15.5) continue;
    if (getPathFactor(x, z) > 0.2) continue;
    if (getStreamFactor(x, z) > 0.14) continue;
    const cliffSlope = Math.abs(getTerrainHeight(x, z - 1.2) - getTerrainHeight(x, z + 1.2)) * 0.42;
    if (cliffSlope > 0.72) continue;

    const y = getTerrainHeight(x, z);
    const s = 0.75 + rand() * 1.15;
    dummy.position.set(x, y + s * 0.25, z);
    dummy.rotation.set(rand() * 0.2, rand() * Math.PI * 2, rand() * 0.2);
    dummy.scale.set(s, s * (0.75 + rand() * 0.45), s);
    dummy.updateMatrix();
    bushInst.setMatrixAt(bushCount, dummy.matrix);
    bushInst.setColorAt(bushCount, broadColors[Math.floor(rand() * broadColors.length)]);
    bushCount++;
  }
  bushInst.count = bushCount;

  for (const m of [broadTrunkInst, broadCrownInst, pineTrunkInst, pineTierInst, bushInst]) {
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    scene.add(m);
  }

  // 5. Cozy Wooden Bench + Post Lantern (reference scale & warm night focus)
  const benchGroup = new THREE.Group();
  const bx = 3.6;
  const bz = -4.4;
  benchGroup.position.set(bx, getTerrainHeight(bx, bz), bz);
  benchGroup.rotation.y = -0.55;

  const woodMat = new THREE.MeshStandardMaterial({ color: 0x7c5338, roughness: 0.85 });
  const darkMetalMat = new THREE.MeshStandardMaterial({ color: 0x2a2f33, roughness: 0.5, metalness: 0.6 });

  // Seat + backrest + legs
  const seat = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.08, 0.52), woodMat);
  seat.position.set(0, 0.46, 0);
  seat.castShadow = true;
  seat.receiveShadow = true;
  benchGroup.add(seat);

  const backrest = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.38, 0.07), woodMat);
  backrest.position.set(0, 0.76, -0.22);
  backrest.rotation.x = -0.14;
  backrest.castShadow = true;
  benchGroup.add(backrest);

  const benchLegs = [];
  for (const lx of [-0.68, 0.68]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.46, 0.44), darkMetalMat);
    leg.position.set(lx, 0.23, 0);
    leg.castShadow = true;
    benchGroup.add(leg);
    benchLegs.push(leg);
  }

  // Lantern post next to bench
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.055, 2.05, 8), darkMetalMat);
  post.position.set(1.18, 1.02, -0.15);
  post.castShadow = true;
  benchGroup.add(post);

  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.04, 0.04), darkMetalMat);
  arm.position.set(1.02, 2.0, -0.15);
  benchGroup.add(arm);

  const bulbMat = new THREE.MeshStandardMaterial({
    color: 0xffe4a8,
    emissive: 0xffaa44,
    emissiveIntensity: 0.0,
    roughness: 0.3,
  });
  const lanternBulb = new THREE.Mesh(new THREE.SphereGeometry(0.1, 10, 8), bulbMat);
  lanternBulb.position.set(0.88, 1.86, -0.15);
  benchGroup.add(lanternBulb);

  const lanternCap = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.12, 6), darkMetalMat);
  lanternCap.position.set(0.88, 1.98, -0.15);
  benchGroup.add(lanternCap);

  const lanternLight = new THREE.PointLight(0xffb55c, 0.0, 14, 1.8);
  lanternLight.position.set(0.88, 1.82, -0.15);
  benchGroup.add(lanternLight);

  scene.add(benchGroup);
  benchGroup.updateMatrixWorld(true);

  // Bench & lamp hitboxes
  colliders.push({
    type: 'obb',
    kind: 'bench',
    x: bx,
    z: bz,
    y: benchGroup.position.y,
    halfW: 0.88,
    halfD: 0.3,
    yaw: benchGroup.rotation.y,
    height: 0.98,
  });

  const postWorld = new THREE.Vector3(1.18, 0, -0.15).applyMatrix4(benchGroup.matrixWorld);
  colliders.push({
    type: 'circle',
    kind: 'lamp',
    x: postWorld.x,
    z: postWorld.z,
    y: benchGroup.position.y,
    radius: 0.14,
    height: 2.1,
  });

  const hitboxDebugGroup = createHitboxDebugGroup(colliders);
  scene.add(hitboxDebugGroup);

  const obstacleMeshes = [
    rockMesh,
    broadTrunkInst,
    pineTrunkInst,
    seat,
    backrest,
    ...benchLegs,
    post,
    lanternBulb,
    lanternCap,
  ];

  return {
    blossomMesh,
    flowerPositions,
    colliders,
    obstacleMeshes,
    setHitboxesVisible(visible) {
      hitboxDebugGroup.visible = visible;
    },
    setLanternIntensity(intensity) {
      lanternLight.intensity = intensity;
      bulbMat.emissiveIntensity = intensity > 0.05 ? 1.4 : 0.0;
    },
    update(elapsed) {
      timeUniform.value = elapsed;
    },
  };
}
