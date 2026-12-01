import * as THREE from 'three';

export const TIME_PRESETS = {
  morning: {
    sunPos: new THREE.Vector3(45, 22, -55),
    sunColor: 0xffe4b8,
    sunIntensity: 2.1,
    hemiSky: 0x9ed2ff,
    hemiGround: 0x3b592c,
    hemiIntensity: 0.85,
    fogColor: 0xcbe3ea,
    fogDensity: 0.0044,
    skyTop: 0x3f82c4,
    skyHorizon: 0xfae1c3,
    sunGlow: 0xfff1cf,
    starAlpha: 0.0,
    fireflyBoost: 0.15,
    lanternIntensity: 0.25,
  },
  noon: {
    sunPos: new THREE.Vector3(35, 68, -28),
    sunColor: 0xfff8ea,
    sunIntensity: 2.6,
    hemiSky: 0x8fd0ff,
    hemiGround: 0x456b2e,
    hemiIntensity: 1.0,
    fogColor: 0xcde7f5,
    fogDensity: 0.0036,
    skyTop: 0x2a76c9,
    skyHorizon: 0xd6eeff,
    sunGlow: 0xffffff,
    starAlpha: 0.0,
    fireflyBoost: 0.0,
    lanternIntensity: 0.0,
  },
  sunset: {
    sunPos: new THREE.Vector3(-68, 11, -38),
    sunColor: 0xff8d4d,
    sunIntensity: 2.3,
    hemiSky: 0xd98aa2,
    hemiGround: 0x3a2d24,
    hemiIntensity: 0.72,
    fogColor: 0xd9947c,
    fogDensity: 0.0048,
    skyTop: 0x2c3e73,
    skyHorizon: 0xffa06b,
    sunGlow: 0xffc778,
    starAlpha: 0.18,
    fireflyBoost: 0.75,
    lanternIntensity: 1.6,
  },
  night: {
    sunPos: new THREE.Vector3(-32, 46, 42),
    sunColor: 0x9cb8ff,
    sunIntensity: 0.72,
    hemiSky: 0x273a63,
    hemiGround: 0x101c13,
    hemiIntensity: 0.48,
    fogColor: 0x101b29,
    fogDensity: 0.0062,
    skyTop: 0x060b16,
    skyHorizon: 0x1a2d47,
    sunGlow: 0xc7dcff,
    starAlpha: 1.0,
    fireflyBoost: 1.5,
    lanternIntensity: 2.6,
  },
};

const SKY_VERTEX_SHADER = `
  varying vec3 vWorldDirection;
  void main() {
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vWorldDirection = normalize(position);
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

const SKY_FRAGMENT_SHADER = `
  uniform vec3 uTopColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uStarAlpha;

  varying vec3 vWorldDirection;

  float hash(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }

  void main() {
    vec3 dir = normalize(vWorldDirection);
    float h = clamp(dir.y, 0.0, 1.0);
    vec3 col = mix(uHorizonColor, uTopColor, pow(h, 0.55));

    // Sun or moon disc + soft halo
    float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
    col += uSunColor * pow(sunDot, 12.0) * 0.28;
    col += uSunColor * smoothstep(0.9975, 0.9994, sunDot) * 1.4;

    // Subtle procedural stars at sunset/night
    if (uStarAlpha > 0.01 && dir.y > 0.04) {
      vec3 starCell = floor(dir * 210.0);
      float n = hash(starCell);
      if (n > 0.9965) {
        float twinkle = smoothstep(0.9965, 1.0, n);
        col += vec3(0.85, 0.92, 1.0) * twinkle * uStarAlpha * smoothstep(0.04, 0.3, dir.y);
      }
    }

    gl_FragColor = vec4(col, 1.0);
  }
`;

/**
 * Sets up sky dome, sun/moon directional light, hemisphere fill, clouds, and time-of-day switching.
 */
export function createEnvironment(scene) {
  const fog = new THREE.FogExp2(TIME_PRESETS.noon.fogColor, TIME_PRESETS.noon.fogDensity);
  scene.fog = fog;

  const skyUniforms = {
    uTopColor: { value: new THREE.Color(TIME_PRESETS.noon.skyTop) },
    uHorizonColor: { value: new THREE.Color(TIME_PRESETS.noon.skyHorizon) },
    uSunDir: { value: TIME_PRESETS.noon.sunPos.clone().normalize() },
    uSunColor: { value: new THREE.Color(TIME_PRESETS.noon.sunGlow) },
    uStarAlpha: { value: 0.0 },
  };

  const skyGeo = new THREE.SphereGeometry(480, 32, 20);
  const skyMat = new THREE.ShaderMaterial({
    uniforms: skyUniforms,
    vertexShader: SKY_VERTEX_SHADER,
    fragmentShader: SKY_FRAGMENT_SHADER,
    side: THREE.BackSide,
    depthWrite: false,
  });
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  scene.add(skyDome);

  const hemiLight = new THREE.HemisphereLight(
    TIME_PRESETS.noon.hemiSky,
    TIME_PRESETS.noon.hemiGround,
    TIME_PRESETS.noon.hemiIntensity
  );
  scene.add(hemiLight);

  const sunTargetOffset = new THREE.Vector3(0, 0, -40);
  const sunLight = new THREE.DirectionalLight(
    TIME_PRESETS.noon.sunColor,
    TIME_PRESETS.noon.sunIntensity
  );
  sunLight.position.copy(TIME_PRESETS.noon.sunPos).add(sunTargetOffset);
  sunLight.target.position.copy(sunTargetOffset);
  scene.add(sunLight.target);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 5;
  sunLight.shadow.camera.far = 320;
  const d = 120;
  sunLight.shadow.camera.left = -d;
  sunLight.shadow.camera.right = d;
  sunLight.shadow.camera.top = d;
  sunLight.shadow.camera.bottom = -d;
  sunLight.shadow.bias = -0.0005;
  scene.add(sunLight);

  // Soft stylized clouds drifting gently overhead
  const cloudGroup = new THREE.Group();
  const cloudMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 1.0,
    metalness: 0.0,
    transparent: true,
    opacity: 0.82,
  });
  const puffGeo = new THREE.SphereGeometry(1, 10, 8);
  const clouds = [];

  for (let i = 0; i < 24; i++) {
    const cluster = new THREE.Group();
    const puffs = 3 + (i % 3);
    for (let j = 0; j < puffs; j++) {
      const puff = new THREE.Mesh(puffGeo, cloudMat);
      puff.position.set((j - 1) * 2.5, (j % 2) * 0.65, ((j * 7) % 3 - 1) * 1.2);
      puff.scale.set(3.4 + (j % 2), 1.55 + (j === 1 ? 0.6 : 0), 2.5);
      cluster.add(puff);
    }
    const angle = (i / 24) * Math.PI * 2;
    const radius = 45 + (i % 5) * 22;
    cluster.position.set(Math.cos(angle) * radius, 34 + (i % 4) * 6, -30 + Math.sin(angle) * radius);
    cluster.userData = { speed: 0.4 + (i % 4) * 0.14 };
    cloudGroup.add(cluster);
    clouds.push(cluster);
  }
  scene.add(cloudGroup);

  let currentPresetName = 'noon';
  const listeners = new Set();

  function setTimeOfDay(name) {
    const preset = TIME_PRESETS[name];
    if (!preset) return;
    currentPresetName = name;

    sunLight.position.copy(preset.sunPos).add(sunTargetOffset);
    sunLight.color.setHex(preset.sunColor);
    sunLight.intensity = preset.sunIntensity;

    hemiLight.color.setHex(preset.hemiSky);
    hemiLight.groundColor.setHex(preset.hemiGround);
    hemiLight.intensity = preset.hemiIntensity;

    fog.color.setHex(preset.fogColor);
    fog.density = preset.fogDensity;

    skyUniforms.uTopColor.value.setHex(preset.skyTop);
    skyUniforms.uHorizonColor.value.setHex(preset.skyHorizon);
    skyUniforms.uSunDir.value.copy(preset.sunPos).normalize();
    skyUniforms.uSunColor.value.setHex(preset.sunGlow);
    skyUniforms.uStarAlpha.value = preset.starAlpha;

    cloudMat.opacity = name === 'night' ? 0.16 : name === 'sunset' ? 0.65 : 0.82;
    cloudMat.color.setHex(name === 'sunset' ? 0xffcdb2 : name === 'night' ? 0x3b4d6b : 0xffffff);

    for (const cb of listeners) {
      cb(name, preset);
    }
  }

  function update(dt) {
    for (const cloud of clouds) {
      cloud.position.x += cloud.userData.speed * dt;
      if (cloud.position.x > 165) {
        cloud.position.x = -165;
      }
    }
  }

  return {
    setTimeOfDay,
    getCurrentPresetName: () => currentPresetName,
    cycleTimeOfDay() {
      const order = ['morning', 'noon', 'sunset', 'night'];
      const next = order[(order.indexOf(currentPresetName) + 1) % order.length];
      setTimeOfDay(next);
      return next;
    },
    onTimeChange(cb) {
      listeners.add(cb);
    },
    update,
  };
}
