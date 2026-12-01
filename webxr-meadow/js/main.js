import * as THREE from 'three';
import { createTerrain } from './terrain.js';
import { createEnvironment, TIME_PRESETS } from './environment.js';
import { createWaterFeatures } from './water.js';
import { createFoliage } from './foliage.js';
import { createDeerHerd } from './deer.js';
import { createWildlife } from './wildlife.js';
import { createMeadowAudio } from './audio.js';
import { createShotgun } from './weapon.js';
import { createControls } from './xr-controls.js';

const appContainer = document.getElementById('app');
const xrStatusEl = document.getElementById('xr-status');
const btnEnterVR = document.getElementById('btn-enter-vr');
const btnMode = document.getElementById('btn-mode');
const btnAudio = document.getElementById('btn-audio');
const btnHitboxes = document.getElementById('btn-hitboxes');
const crosshairEl = document.getElementById('crosshair');
const hudEl = document.getElementById('hud');
const btnToggleHud = document.getElementById('btn-toggle-hud');
const btnShowHud = document.getElementById('btn-show-hud');
const timeButtons = document.querySelectorAll('#time-presets button');

// Renderer configured for crisp desktop + Meta Quest 3 WebXR rendering
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
appContainer.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(65, window.innerWidth / window.innerHeight, 0.08, 560);

const terrainMesh = createTerrain(scene);
const environment = createEnvironment(scene);
const waterFeatures = createWaterFeatures(scene);
const foliage = createFoliage(scene, waterFeatures.colliders);
const deerHerd = createDeerHerd({ scene, colliders: foliage.colliders });
const wildlife = createWildlife(scene);
const audio = createMeadowAudio();
let crosshairKickTimer = null;
let crosshairHitTimer = null;
const shotgun = createShotgun({
  scene,
  colliders: foliage.colliders,
  deerHerd,
  onFlowerHit: (point) => wildlife.spawnBurst(point),
  onDeerHit: () => {
    audio.playHitConfirm();
    crosshairEl.classList.add('hit');
    if (crosshairHitTimer) clearTimeout(crosshairHitTimer);
    crosshairHitTimer = setTimeout(() => crosshairEl.classList.remove('hit'), 190);
  },
  onFireSound: () => audio.playShotgunBlast(),
  onFireVisual: () => {
    crosshairEl.classList.add('kick');
    if (crosshairKickTimer) clearTimeout(crosshairKickTimer);
    crosshairKickTimer = setTimeout(() => crosshairEl.classList.remove('kick'), 140);
  },
});

// Pre-warm Web Audio buffers on first user interaction so the first shot has zero delay
window.addEventListener('pointerdown', () => audio.warmup(), { once: true });
window.addEventListener('keydown', () => audio.warmup(), { once: true });

function syncTimeUI(presetName, preset) {
  foliage.setLanternIntensity(preset.lanternIntensity);
  waterFeatures.setTimeTint(presetName);
  wildlife.setFireflyBoost(preset.fireflyBoost);
  audio.setNightMode(presetName === 'night');
  for (const btn of timeButtons) {
    btn.classList.toggle('active', btn.dataset.preset === presetName);
  }
}

environment.onTimeChange(syncTimeUI);
syncTimeUI('noon', TIME_PRESETS.noon);

const controls = createControls({
  scene,
  camera,
  renderer,
  terrainMesh,
  blossomMesh: foliage.blossomMesh,
  colliders: foliage.colliders,
  obstacleMeshes: [...foliage.obstacleMeshes, ...waterFeatures.obstacleMeshes],
  shotgun,
  onFlowerInteract: (point) => wildlife.spawnBurst(point),
  onCycleTime: () => environment.cycleTimeOfDay(),
});

// UI Wiring
for (const btn of timeButtons) {
  btn.addEventListener('click', () => {
    environment.setTimeOfDay(btn.dataset.preset);
  });
}

btnMode.addEventListener('click', () => {
  const next = controls.getMode() === 'walk' ? 'orbit' : 'walk';
  controls.setMode(next);
  btnMode.textContent = next === 'walk' ? 'Режим: Разходка (WASD)' : 'Режим: Панорама (Orbit)';
  btnMode.classList.toggle('active', next === 'orbit');
  crosshairEl.classList.toggle('hidden', next !== 'walk');
});

btnAudio.addEventListener('click', () => {
  const on = audio.toggle();
  btnAudio.textContent = on ? 'Звук: Вкл' : 'Звук: Изкл';
  btnAudio.classList.toggle('active', on);
});

let hitboxesVisible = false;
btnHitboxes.addEventListener('click', () => {
  hitboxesVisible = !hitboxesVisible;
  foliage.setHitboxesVisible(hitboxesVisible);
  btnHitboxes.textContent = hitboxesVisible ? 'Хитбоксове: Вкл' : 'Хитбоксове: Изкл';
  btnHitboxes.classList.toggle('active', hitboxesVisible);
});

btnToggleHud.addEventListener('click', () => {
  hudEl.classList.add('hidden');
  btnShowHud.classList.remove('hidden');
});

btnShowHud.addEventListener('click', () => {
  hudEl.classList.remove('hidden');
  btnShowHud.classList.add('hidden');
});

// WebXR Availability & Meta Quest 3 Session Launcher
let currentSession = null;

async function initWebXR() {
  if (!('xr' in navigator)) {
    xrStatusEl.textContent = 'Desktop режим (WebXR не е наличен в този браузър)';
    btnEnterVR.textContent = 'WebXR не се поддържа тук';
    btnEnterVR.disabled = true;
    return;
  }

  try {
    const supported = await Promise.race([
      navigator.xr.isSessionSupported('immersive-vr'),
      new Promise((resolve) => setTimeout(() => resolve(false), 1800)),
    ]);
    if (supported) {
      xrStatusEl.textContent = 'WebXR готов (Meta Quest 3 / VR)';
      xrStatusEl.classList.add('ok');
      btnEnterVR.textContent = 'Влез в VR (Meta Quest 3)';
      btnEnterVR.disabled = false;
    } else {
      xrStatusEl.textContent = 'Desktop режим (няма свързан VR шлем)';
      btnEnterVR.textContent = 'VR шлем не е засечен';
      btnEnterVR.disabled = true;
    }
  } catch (err) {
    xrStatusEl.textContent = 'WebXR изисква HTTPS или localhost';
    btnEnterVR.textContent = 'WebXR недостъпен (проверете HTTPS)';
    btnEnterVR.disabled = true;
  }
}

btnEnterVR.addEventListener('click', async () => {
  if (currentSession) {
    await currentSession.end();
    return;
  }
  try {
    const session = await navigator.xr.requestSession('immersive-vr', {
      optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking', 'layers'],
    });
    currentSession = session;
    btnEnterVR.textContent = 'Изход от VR';
    session.addEventListener('end', () => {
      currentSession = null;
      btnEnterVR.textContent = 'Влез в VR (Meta Quest 3)';
    });
    await renderer.xr.setSession(session);
  } catch (err) {
    xrStatusEl.textContent = `Грешка при старт на VR: ${err.message}`;
  }
});

initWebXR();

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// Main Render Loop (compatible with both Desktop and WebXR)
const clock = new THREE.Clock();

renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05);
  const elapsed = clock.elapsedTime;

  environment.update(dt);
  waterFeatures.update(elapsed);
  foliage.update(elapsed);
  deerHerd.update(dt, controls.playerRig.position);
  wildlife.update(dt, elapsed);
  controls.update(dt);
  audio.updateListener(controls.playerRig.position);

  renderer.render(scene, camera);
});
