import * as THREE from 'three';

export const WORLD_BOUNDS = {
  minX: -115,
  maxX: 115,
  minZ: -130,
  maxZ: 92,
};

export const STREAM_CROSSING_Z = -58.0;
export const WATERFALL_Z = -142.0;
export const WATERFALL_POOL_Z = -133.5;

/**
 * Winding footpath X coordinate as a function of Z.
 * Extended far into -Z toward the tiered forest and waterfall.
 */
export function getPathCenterX(z) {
  return Math.sin(z * 0.055) * 6.5 + Math.cos(z * 0.022) * 2.2 - 2.2;
}

function getLowerStreamRawX(z) {
  const t = z - STREAM_CROSSING_Z;
  return getPathCenterX(z) + Math.tanh(t * 0.045) * -6.4 + Math.sin(t * 0.13) * 1.6;
}

export const WATERFALL_X = getLowerStreamRawX(WATERFALL_POOL_Z);

/**
 * Small winding stream X coordinate as a function of Z.
 * Emerges from the waterfall pool, winds alongside the path, crosses
 * the path around z = -50, and meanders down the left side of the path.
 */
export function getStreamCenterX(z) {
  if (z <= WATERFALL_Z) {
    return WATERFALL_X + Math.sin((z - WATERFALL_Z) * 0.09) * 1.2;
  }
  if (z < WATERFALL_POOL_Z) {
    return WATERFALL_X;
  }
  return getLowerStreamRawX(z);
}

/**
 * Returns [0..1] indicating proximity to the footpath.
 */
export function getPathFactor(x, z) {
  if (z < -131.5) return 0.0;
  const centerX = getPathCenterX(z);
  const distToPath = Math.abs(x - centerX);
  const pathWidth = 1.65 + Math.sin(z * 0.13) * 0.22;
  return 1.0 - THREE.MathUtils.smoothstep(distToPath, pathWidth * 0.45, pathWidth * 1.35);
}

/**
 * Returns [0..1] indicating proximity to the stream channel or plunge pool.
 */
export function getStreamFactor(x, z) {
  const poolDist = Math.hypot(x - WATERFALL_X, z - WATERFALL_POOL_Z);
  const poolFactor = 1.0 - THREE.MathUtils.smoothstep(poolDist, 2.8, 5.0);

  if (z < WATERFALL_Z - 26) return 0.0;
  const streamX = getStreamCenterX(z);
  const dist = Math.abs(x - streamX);
  const halfWidth = z < WATERFALL_Z ? 1.15 : 1.35 + Math.sin(z * 0.17) * 0.2;
  const channelFactor = 1.0 - THREE.MathUtils.smoothstep(dist, halfWidth * 0.6, halfWidth * 1.45);

  return Math.max(poolFactor, channelFactor);
}

/**
 * Base terrain height WITHOUT stream/pool carving (used to compute bridge & terrace elevations).
 */
export function getRawTerrainHeight(x, z) {
  const dist = Math.hypot(x, z);
  const clearingBlend = THREE.MathUtils.smoothstep(dist, 3.0, 14.0);

  const rolling =
    Math.sin(x * 0.045) * Math.cos(z * 0.042) * 1.25 +
    Math.sin(x * 0.11 + z * 0.08) * 0.36 +
    Math.cos(x * 0.21 - z * 0.17) * 0.12;

  // Lateral forest slopes on the far left/right edges
  const sideDist = Math.max(0, Math.abs(x) - 72.0);
  const sideHills = Math.pow(sideDist * 0.095, 1.35);

  // Tier 1: Middle forest valley terraces flanking the extended path/stream
  const valleyCenter = (getPathCenterX(z) + getStreamCenterX(z)) * 0.5;
  const distFromValley = Math.abs(x - valleyCenter);
  const tier1SlopeZ = THREE.MathUtils.smoothstep(-z, 68.0, 94.0);
  const tier1Flank = THREE.MathUtils.smoothstep(distFromValley, 12.0, 26.0);
  const tier1 = tier1SlopeZ * tier1Flank * 6.4;

  // Gentle climb along the extended path/valley toward the waterfall base
  const valleyRise = THREE.MathUtils.smoothstep(-z, 48.0, 134.0) * 2.6;

  // Tier 2: Steep waterfall cliff & upper forested plateau (finishes cleanly at WATERFALL_Z = -142)
  const tier2Cliff = THREE.MathUtils.smoothstep(-z, 136.0, 142.0) * 14.8;

  // Tier 3: High background forest ridge behind the waterfall (z < -168)
  const tier3Ridge = THREE.MathUtils.smoothstep(-z, 168.0, 215.0) * 10.5;

  // Southern rim behind spawn (z > 78)
  const southRim = z > 78.0 ? Math.pow((z - 78.0) * 0.11, 1.4) : 0.0;

  return rolling * clearingBlend + sideHills + tier1 + valleyRise + tier2Cliff + tier3Ridge + southRim;
}

/**
 * Final terrain height with stream bed and waterfall plunge pool carved in.
 */
export function getTerrainHeight(x, z) {
  let h = getRawTerrainHeight(x, z);

  // Carve upper spring channel (above cliff lip) and lower winding stream bed (from plunge pool)
  if (z <= WATERFALL_Z + 0.4 && z >= WATERFALL_Z - 28) {
    const streamX = getStreamCenterX(z);
    const dist = Math.abs(x - streamX);
    const carve = 1.0 - THREE.MathUtils.smoothstep(dist, 0.55, 1.75);
    h -= carve * 0.45;
  } else if (z >= WATERFALL_POOL_Z - 1.0) {
    const streamX = getStreamCenterX(z);
    const dist = Math.abs(x - streamX);
    const carve = 1.0 - THREE.MathUtils.smoothstep(dist, 0.55, 1.85);
    h -= carve * 0.55;
  }

  // Carve waterfall plunge pool basin
  const poolDist = Math.hypot(x - WATERFALL_X, z - WATERFALL_POOL_Z);
  const poolCarve = 1.0 - THREE.MathUtils.smoothstep(poolDist, 2.0, 4.9);
  h -= poolCarve * 0.78;

  return h;
}

/**
 * Walkable height for player/camera.
 */
export function getWalkableHeight(x, z) {
  return getTerrainHeight(x, z);
}

/**
 * Builds the vertex-colored rolling meadow, extended path, stream banks, and forest tiers.
 */
export function createTerrain(scene) {
  const width = 320;
  const depth = 360;
  const segX = 200;
  const segZ = 225;
  const geometry = new THREE.PlaneGeometry(width, depth, segX, segZ);
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, 0, -50);

  const pos = geometry.attributes.position;
  const colors = new Float32Array(pos.count * 3);

  const lowGreen = new THREE.Color(0x3a6e2f);
  const midGreen = new THREE.Color(0x568c39);
  const sunlitGreen = new THREE.Color(0x76a847);
  const forestFloor = new THREE.Color(0x2d5428);
  const pathColor = new THREE.Color(0x9b8662);
  const bankColor = new THREE.Color(0x706a56);
  const cliffRockColor = new THREE.Color(0x555c57);
  const tmpColor = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const y = getTerrainHeight(x, z);
    pos.setY(i, y);

    const hillMix = THREE.MathUtils.clamp((y + 0.5) / 8.0, 0, 1);
    const patchNoise = 0.5 + 0.5 * Math.sin(x * 0.19 + Math.cos(z * 0.17) * 1.6);

    tmpColor.copy(lowGreen).lerp(midGreen, patchNoise);
    tmpColor.lerp(sunlitGreen, hillMix * 0.35);

    // Darker mossy floor on upper forest tiers
    const tierTint = THREE.MathUtils.smoothstep(-z, 55, 130);
    tmpColor.lerp(forestFloor, tierTint * 0.45);

    // Steep cliff face rock coloring (z between -108 and -120)
    const cliffSlope =
      Math.abs(getTerrainHeight(x, z - 1.0) - getTerrainHeight(x, z + 1.0)) * 0.5;
    if (cliffSlope > 0.75) {
      tmpColor.lerp(cliffRockColor, THREE.MathUtils.clamp((cliffSlope - 0.75) * 1.1, 0, 0.92));
    }

    const path = getPathFactor(x, z);
    if (path > 0.001) {
      tmpColor.lerp(pathColor, path * 0.78);
    }

    const stream = getStreamFactor(x, z);
    if (stream > 0.01) {
      tmpColor.lerp(bankColor, stream * 0.85);
    }

    colors[i * 3] = tmpColor.r;
    colors[i * 3 + 1] = tmpColor.g;
    colors[i * 3 + 2] = tmpColor.b;
  }

  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals();

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.02,
  });

  const terrainMesh = new THREE.Mesh(geometry, material);
  terrainMesh.name = 'MeadowTerrain';
  terrainMesh.receiveShadow = true;
  scene.add(terrainMesh);

  return terrainMesh;
}
