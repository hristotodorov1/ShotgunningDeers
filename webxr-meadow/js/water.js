import * as THREE from 'three';
import {
  WATERFALL_POOL_Z,
  WATERFALL_X,
  WATERFALL_Z,
  getRawTerrainHeight,
  getStreamCenterX,
  getTerrainHeight,
} from './terrain.js';

const STREAM_VERTEX_SHADER = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const STREAM_FRAGMENT_SHADER = `
  uniform float uTime;
  uniform vec3 uDeepColor;
  uniform vec3 uFoamColor;
  uniform float uSpeed;

  varying vec2 vUv;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  void main() {
    float edgeDist = abs(vUv.x - 0.5) * 2.0;
    float edgeFade = 1.0 - smoothstep(0.76, 1.0, edgeDist);

    vec2 flowUv = vec2(vUv.x * 3.0, vUv.y * 28.0 - uTime * uSpeed);
    float n1 = noise(flowUv);
    float n2 = noise(flowUv * 2.1 + vec2(1.7, -uTime * uSpeed * 0.45));
    float ripple = smoothstep(0.54, 0.86, n1 * 0.6 + n2 * 0.4);

    float bankFoam = smoothstep(0.62, 0.92, edgeDist) * (0.45 + 0.55 * n2);

    vec3 col = mix(uDeepColor, uFoamColor, clamp(ripple * 0.45 + bankFoam * 0.55, 0.0, 1.0));
    float alpha = edgeFade * (0.8 + ripple * 0.14);
    gl_FragColor = vec4(col, alpha);
  }
`;

const WATERFALL_FRAGMENT_SHADER = `
  uniform float uTime;
  uniform vec3 uDeepColor;
  uniform vec3 uFoamColor;

  varying vec2 vUv;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  void main() {
    float sideDist = abs(vUv.x - 0.5) * 2.0;
    float sideFade = 1.0 - smoothstep(0.82, 1.0, sideDist);

    // Multi-octave falling water streaks
    vec2 uvMain = vec2(vUv.x * 7.5, vUv.y * 6.5 + uTime * 2.6);
    vec2 uvFine = vec2(vUv.x * 15.0 + 1.3, vUv.y * 12.0 + uTime * 3.7);
    float s1 = noise(uvMain);
    float s2 = noise(uvFine);
    float streaks = s1 * 0.62 + s2 * 0.38;

    float crestFoam = smoothstep(0.84, 1.0, vUv.y);
    float baseFoam = 1.0 - smoothstep(0.0, 0.22, vUv.y);
    float edgeFoam = smoothstep(0.65, 0.95, sideDist) * 0.55;
    float foam = clamp(
      smoothstep(0.42, 0.80, streaks) * 0.85 + crestFoam * 0.72 + baseFoam * 0.92 + edgeFoam,
      0.0,
      1.0
    );

    vec3 col = mix(uDeepColor, uFoamColor, foam);
    float alpha = sideFade * (0.86 + foam * 0.14);
    gl_FragColor = vec4(col, alpha);
  }
`;

const POOL_FRAGMENT_SHADER = `
  uniform float uTime;
  uniform vec3 uDeepColor;
  uniform vec3 uFoamColor;

  varying vec2 vUv;

  void main() {
    vec2 p = (vUv - 0.5) * 2.0;
    float r = length(p);
    if (r > 1.0) discard;

    // Impact foam shifted slightly toward the waterfall splash zone (-Z in pool)
    float impactDist = length(p - vec2(0.0, -0.22));
    float rings = sin(impactDist * 22.0 - uTime * 4.8) * 0.5 + 0.5;
    float centerFoam = 1.0 - smoothstep(0.08, 0.42, impactDist);
    float ringFoam = smoothstep(0.68, 0.98, rings) * (1.0 - r) * 0.72;

    vec3 col = mix(uDeepColor, uFoamColor, clamp(centerFoam * 0.9 + ringFoam, 0.0, 1.0));
    float alpha = (1.0 - smoothstep(0.76, 1.0, r)) * 0.88;
    gl_FragColor = vec4(col, alpha);
  }
`;

function computeStreamWaterY(cx, z) {
  const bankL = getRawTerrainHeight(cx - 1.35, z);
  const bankR = getRawTerrainHeight(cx + 1.35, z);
  const bedY = getTerrainHeight(cx, z);
  return Math.max(bedY + 0.14, Math.min(bankL, bankR) - 0.14);
}

function buildStreamRibbon(zStart, zEnd, step, halfWidth, matchStartY = null) {
  const positions = [];
  const uvs = [];
  const indices = [];

  let row = 0;
  for (let z = zStart; z <= zEnd + 0.001; z += step) {
    const clampedZ = Math.min(z, zEnd);
    const cx = getStreamCenterX(clampedZ);
    const nx = getStreamCenterX(clampedZ + 0.4);
    const tx = nx - cx;
    const tz = 0.4;
    const tLen = Math.hypot(tx, tz) || 1;
    const px = tz / tLen;
    const pz = -tx / tLen;

    const w = halfWidth + Math.sin(clampedZ * 0.17) * 0.18;
    const lx = cx - px * w;
    const lz = clampedZ - pz * w;
    const rx = cx + px * w;
    const rz = clampedZ + pz * w;

    const bankL = getRawTerrainHeight(lx, lz);
    const bankR = getRawTerrainHeight(rx, rz);
    const bedY = getTerrainHeight(cx, clampedZ);
    let waterY = Math.max(bedY + 0.14, Math.min(bankL, bankR) - 0.14);

    if (matchStartY !== null) {
      const blend = THREE.MathUtils.smoothstep(clampedZ - zStart, 0.0, 3.0);
      waterY = THREE.MathUtils.lerp(matchStartY, waterY, blend);
    }

    positions.push(lx, waterY, lz, rx, waterY, rz);
    const v = (clampedZ - zStart) / (zEnd - zStart);
    uvs.push(0, v, 1, v);

    if (row > 0) {
      const a = (row - 1) * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, c, b, b, c, d);
    }
    row++;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function seededRand(seed) {
  let s = seed % 2147483647;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

/**
 * Builds the winding stream, upper forest spring, waterfall cascade, plunge pool,
 * and extensive rocky cliff wall & waterfall boulders (including colliders).
 */
export function createWaterFeatures(scene) {
  const rand = seededRand(91026);
  const timeUniform = { value: 0 };
  const deepColorUniform = { value: new THREE.Color(0x2882a6) };
  const foamColorUniform = { value: new THREE.Color(0xeaf8ff) };

  const colliders = [];
  const obstacleMeshes = [];

  // 1. Plunge Pool at Waterfall Base
  const poolRadius = 4.6;
  const poolSurfaceY = Math.max(
    getTerrainHeight(WATERFALL_X, WATERFALL_POOL_Z) + 0.28,
    getRawTerrainHeight(WATERFALL_X, WATERFALL_POOL_Z) - 0.16
  );
  const poolMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: timeUniform,
      uDeepColor: deepColorUniform,
      uFoamColor: foamColorUniform,
    },
    vertexShader: STREAM_VERTEX_SHADER,
    fragmentShader: POOL_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
  });
  const poolGeo = new THREE.PlaneGeometry(poolRadius * 2, poolRadius * 2);
  poolGeo.rotateX(-Math.PI / 2);
  const poolMesh = new THREE.Mesh(poolGeo, poolMat);
  poolMesh.position.set(WATERFALL_X, poolSurfaceY, WATERFALL_POOL_Z);
  poolMesh.renderOrder = 1;
  poolMesh.name = 'WaterfallPool';
  scene.add(poolMesh);

  // Collider around deep plunge pool center so player stops at the rocky edge
  colliders.push({
    type: 'circle',
    kind: 'pool',
    x: WATERFALL_X,
    z: WATERFALL_POOL_Z - 1.0,
    y: poolSurfaceY - 0.2,
    radius: 2.9,
    height: 1.2,
  });

  // 2. Lower Winding Stream (smoothly connected from plunge pool outlet downstream)
  const lowerStreamMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: timeUniform,
      uDeepColor: deepColorUniform,
      uFoamColor: foamColorUniform,
      uSpeed: { value: 1.45 },
    },
    vertexShader: STREAM_VERTEX_SHADER,
    fragmentShader: STREAM_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
  });
  const lowerStreamGeo = buildStreamRibbon(WATERFALL_POOL_Z + 1.8, 118.0, 0.9, 1.35, poolSurfaceY - 0.01);
  const lowerStream = new THREE.Mesh(lowerStreamGeo, lowerStreamMat);
  lowerStream.renderOrder = 1;
  lowerStream.name = 'WindingStream';
  scene.add(lowerStream);

  // 3. Upper Forest Spring Stream (runs along top plateau directly to the waterfall lip)
  const upperStreamMat = lowerStreamMat.clone();
  upperStreamMat.uniforms = {
    uTime: timeUniform,
    uDeepColor: deepColorUniform,
    uFoamColor: foamColorUniform,
    uSpeed: { value: 1.9 },
  };
  const upperStreamGeo = buildStreamRibbon(WATERFALL_Z - 32.0, WATERFALL_Z, 0.8, 1.45);
  const upperStream = new THREE.Mesh(upperStreamGeo, upperStreamMat);
  upperStream.renderOrder = 1;
  upperStream.name = 'UpperForestSpring';
  scene.add(upperStream);

  // 4. Cascading 3D Waterfall Curtain (aligned cleanly with upper stream lip and plunge pool)
  const topLipY = computeStreamWaterY(WATERFALL_X, WATERFALL_Z) + 0.04;
  const fallWidth = 3.5;
  const fallSegY = 26;
  const fallSegX = 12;
  const fallGeo = new THREE.PlaneGeometry(fallWidth, 1.0, fallSegX, fallSegY);
  const fPos = fallGeo.attributes.position;

  for (let i = 0; i < fPos.count; i++) {
    const lx = fPos.getX(i);
    const t = 0.5 - fPos.getY(i); // 0 at top lip, 1 at bottom pool
    const curveZ = WATERFALL_Z + Math.pow(t, 0.65) * 6.9;
    const curveY = THREE.MathUtils.lerp(topLipY, poolSurfaceY - 0.25, Math.pow(t, 1.45));
    const bowZ = Math.cos((lx / (fallWidth * 0.5)) * Math.PI * 0.5) * 0.42;
    const rippleZ = Math.sin(lx * 2.4 + t * 5.0) * 0.08 * Math.sin(t * Math.PI);
    fPos.setXYZ(i, WATERFALL_X + lx, curveY, curveZ + bowZ + rippleZ);
  }
  fallGeo.computeVertexNormals();

  const fallMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: timeUniform,
      uDeepColor: deepColorUniform,
      uFoamColor: foamColorUniform,
    },
    vertexShader: STREAM_VERTEX_SHADER,
    fragmentShader: WATERFALL_FRAGMENT_SHADER,
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const waterfallMesh = new THREE.Mesh(fallGeo, fallMat);
  waterfallMesh.renderOrder = 2;
  waterfallMesh.name = 'WaterfallCascade';
  scene.add(waterfallMesh);

  // 5. Waterfall Mist Particles (soft radial spray texture)
  const mistCanvas = document.createElement('canvas');
  mistCanvas.width = 64;
  mistCanvas.height = 64;
  const mCtx = mistCanvas.getContext('2d');
  const grad = mCtx.createRadialGradient(32, 32, 2, 32, 32, 30);
  grad.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
  grad.addColorStop(0.45, 'rgba(240, 250, 255, 0.45)');
  grad.addColorStop(1, 'rgba(240, 250, 255, 0.0)');
  mCtx.fillStyle = grad;
  mCtx.fillRect(0, 0, 64, 64);
  const mistTex = new THREE.CanvasTexture(mistCanvas);

  const mistCount = 120;
  const mistPos = new Float32Array(mistCount * 3);
  const mistSeeds = [];
  for (let i = 0; i < mistCount; i++) {
    const ox = (Math.random() - 0.5) * 5.8;
    const oz = (Math.random() - 0.5) * 4.2;
    const oy = Math.random() * 2.6;
    mistPos[i * 3] = WATERFALL_X + ox;
    mistPos[i * 3 + 1] = poolSurfaceY + oy;
    mistPos[i * 3 + 2] = WATERFALL_POOL_Z - 1.3 + oz;
    mistSeeds.push({
      baseX: WATERFALL_X + ox,
      baseZ: WATERFALL_POOL_Z - 1.3 + oz,
      phase: Math.random() * Math.PI * 2,
      speed: 0.65 + Math.random() * 0.75,
    });
  }
  const mistGeo = new THREE.BufferGeometry();
  mistGeo.setAttribute('position', new THREE.BufferAttribute(mistPos, 3));
  const mistMat = new THREE.PointsMaterial({
    color: 0xf0fbff,
    map: mistTex,
    size: 1.25,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });
  const mistPoints = new THREE.Points(mistGeo, mistMat);
  mistPoints.renderOrder = 3;
  scene.add(mistPoints);

  // 6. Extensive Rocky Cliff Wall, Waterfall Grotto & Plunge Pool Rocks
  const cliffRockGeo = new THREE.DodecahedronGeometry(1.0, 1);
  const cliffRockMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.9,
    flatShading: true,
  });

  const rockPalette = [
    new THREE.Color(0x636b67), // Wet slate grey
    new THREE.Color(0x767e77), // Cliff stone
    new THREE.Color(0x888b80), // Sunlit granite
    new THREE.Color(0x65755e), // Moss-tinted rock
  ];

  const rockPlacements = [];

  // A) Dark wet backing cliff wall directly behind the waterfall cascade (bottom to top)
  for (let row = 0; row < 4; row++) {
    const y = poolSurfaceY + 1.4 + row * 3.4;
    for (const ox of [-1.4, 0.0, 1.4]) {
      rockPlacements.push({
        x: WATERFALL_X + ox,
        y,
        z: WATERFALL_Z + 1.5 - row * 0.35,
        sx: 1.9,
        sy: 2.3,
        sz: 1.7,
        colorIdx: 0,
        collider: false,
      });
    }
  }

  // B) Tall flanking cliff buttresses framing left & right sides of the waterfall
  const flankSpecs = [
    [-3.1, WATERFALL_Z + 3.1, 2.5, 4.0, 2.4],
    [-4.9, WATERFALL_Z + 5.0, 2.4, 3.0, 2.2],
    [-3.4, WATERFALL_Z + 7.0, 1.8, 2.0, 1.7],
    [-5.8, WATERFALL_Z + 1.7, 3.0, 5.2, 2.8],
    [3.2, WATERFALL_Z + 3.3, 2.5, 4.1, 2.4],
    [5.0, WATERFALL_Z + 5.3, 2.4, 2.9, 2.2],
    [3.5, WATERFALL_Z + 7.3, 1.8, 1.9, 1.7],
    [5.9, WATERFALL_Z + 1.9, 3.1, 5.4, 2.8],
    [-3.3, WATERFALL_Z - 0.1, 2.6, 3.2, 2.4],
    [3.4, WATERFALL_Z, 2.6, 3.2, 2.4],
  ];
  for (const [ox, z, sx, sy, sz] of flankSpecs) {
    const x = WATERFALL_X + ox;
    const baseY = getTerrainHeight(x, z);
    rockPlacements.push({
      x,
      y: baseY + sy * 0.35,
      z,
      sx,
      sy,
      sz,
      colorIdx: ox < 0 ? 1 : 0,
      collider: z >= WATERFALL_Z + 3.0,
      baseY,
    });
  }

  // C) Full rocky cliff wall stretching left & right across the Tier 2 escarpment (upper + base rows)
  for (let i = 0; i < 126; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const offset = 6.0 + (i / 126) * 92.0 + (rand() - 0.5) * 3.0;
    const x = WATERFALL_X + side * offset;
    const isLowerRow = i % 3 === 0;
    const z = isLowerRow ? WATERFALL_Z + 4.3 + rand() * 2.8 : WATERFALL_Z + 0.3 + rand() * 4.4;
    const baseY = getTerrainHeight(x, z);
    const sx = 2.1 + rand() * 2.8;
    const sy = 2.2 + rand() * 3.5;
    const sz = 2.0 + rand() * 2.5;
    rockPlacements.push({
      x,
      y: baseY + sy * 0.25,
      z,
      sx,
      sy,
      sz,
      colorIdx: Math.floor(rand() * rockPalette.length),
      collider: z >= WATERFALL_Z + 4.0 && baseY < 7.5,
      baseY,
    });
  }

  // D) Plunge pool rim boulders & stream-side stones near the waterfall
  for (let i = 0; i < 20; i++) {
    const angle = -0.35 + (i / 19) * (Math.PI + 0.7); // Around front/sides of plunge pool
    const dist = 4.2 + rand() * 2.2;
    const x = WATERFALL_X + Math.cos(angle) * dist;
    const z = WATERFALL_POOL_Z + Math.sin(angle) * dist;
    // Leave clean opening where the stream exits the pool
    if (Math.abs(x - getStreamCenterX(z)) < 1.8 && z > WATERFALL_POOL_Z) continue;
    const baseY = getTerrainHeight(x, z);
    const sx = 0.7 + rand() * 1.1;
    const sy = 0.5 + rand() * 0.8;
    const sz = 0.7 + rand() * 1.0;
    rockPlacements.push({
      x,
      y: baseY + sy * 0.28,
      z,
      sx,
      sy,
      sz,
      colorIdx: rand() < 0.5 ? 2 : 3,
      collider: true,
      baseY,
    });
  }

  // E) Upper spring bank rocks above the waterfall lip
  for (let i = 0; i < 10; i++) {
    const z = WATERFALL_Z - 1.5 - rand() * 16.0;
    const side = i % 2 === 0 ? -1 : 1;
    const x = getStreamCenterX(z) + side * (1.7 + rand() * 1.2);
    const baseY = getTerrainHeight(x, z);
    const sx = 0.8 + rand() * 0.9;
    const sy = 0.5 + rand() * 0.7;
    const sz = 0.8 + rand() * 0.9;
    rockPlacements.push({
      x,
      y: baseY + sy * 0.25,
      z,
      sx,
      sy,
      sz,
      colorIdx: 3,
      collider: false,
      baseY,
    });
  }

  const cliffInst = new THREE.InstancedMesh(cliffRockGeo, cliffRockMat, rockPlacements.length);
  cliffInst.castShadow = true;
  cliffInst.receiveShadow = true;
  const dummy = new THREE.Object3D();

  rockPlacements.forEach((r, idx) => {
    dummy.position.set(r.x, r.y, r.z);
    dummy.rotation.set((idx % 5) * 0.35, idx * 1.13, (idx % 3) * 0.28);
    dummy.scale.set(r.sx, r.sy, r.sz);
    dummy.updateMatrix();
    cliffInst.setMatrixAt(idx, dummy.matrix);
    cliffInst.setColorAt(idx, rockPalette[r.colorIdx]);

    if (r.collider) {
      colliders.push({
        type: 'circle',
        kind: 'rock',
        x: r.x,
        z: r.z,
        y: r.baseY ?? r.y,
        radius: Math.max(r.sx, r.sz) * 0.86,
        height: r.sy * 1.65,
      });
    }
  });
  cliffInst.instanceMatrix.needsUpdate = true;
  if (cliffInst.instanceColor) cliffInst.instanceColor.needsUpdate = true;
  scene.add(cliffInst);
  obstacleMeshes.push(cliffInst);

  return {
    colliders,
    obstacleMeshes,
    setTimeTint(presetName) {
      if (presetName === 'night') {
        deepColorUniform.value.setHex(0x133b54);
        foamColorUniform.value.setHex(0x7aa4bf);
        mistMat.opacity = 0.16;
      } else if (presetName === 'sunset') {
        deepColorUniform.value.setHex(0x316f8a);
        foamColorUniform.value.setHex(0xffdfcc);
        mistMat.opacity = 0.32;
      } else {
        deepColorUniform.value.setHex(0x2882a6);
        foamColorUniform.value.setHex(0xeaf8ff);
        mistMat.opacity = 0.38;
      }
    },
    update(elapsed) {
      timeUniform.value = elapsed;

      const posAttr = mistGeo.attributes.position;
      for (let i = 0; i < mistCount; i++) {
        const s = mistSeeds[i];
        const cycle = (elapsed * s.speed + s.phase) % 2.6;
        posAttr.setXYZ(
          i,
          s.baseX + Math.sin(elapsed * 0.9 + s.phase) * 0.45,
          poolSurfaceY + 0.15 + cycle,
          s.baseZ + Math.cos(elapsed * 0.7 + s.phase) * 0.45
        );
      }
      posAttr.needsUpdate = true;
    },
  };
}
