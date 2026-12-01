import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { XRControllerModelFactory } from 'three/addons/webxr/XRControllerModelFactory.js';
import { XRHandModelFactory } from 'three/addons/webxr/XRHandModelFactory.js';
import { WORLD_BOUNDS, getWalkableHeight } from './terrain.js';
import { PLAYER_RADIUS, resolveCollisions } from './collisions.js';

const EYE_HEIGHT = 1.65;

function clampToWorld(x, z) {
  return {
    x: THREE.MathUtils.clamp(x, WORLD_BOUNDS.minX, WORLD_BOUNDS.maxX),
    z: THREE.MathUtils.clamp(z, WORLD_BOUNDS.minZ, WORLD_BOUNDS.maxZ),
  };
}

export function createControls({
  scene,
  camera,
  renderer,
  terrainMesh,
  blossomMesh,
  colliders = [],
  obstacleMeshes = [],
  shotgun = null,
  onFlowerInteract,
  onCycleTime,
}) {
  const params = new URLSearchParams(window.location.search);
  const startRaw = clampToWorld(
    Number.isFinite(parseFloat(params.get('x'))) ? parseFloat(params.get('x')) : 0,
    Number.isFinite(parseFloat(params.get('z'))) ? parseFloat(params.get('z')) : 0
  );
  const startPos = resolveCollisions(colliders, startRaw.x, startRaw.z, PLAYER_RADIUS);

  const playerRig = new THREE.Group();
  playerRig.name = 'PlayerRig';
  playerRig.position.set(startPos.x, getWalkableHeight(startPos.x, startPos.z), startPos.z);
  playerRig.add(camera);
  scene.add(playerRig);

  camera.position.set(0, EYE_HEIGHT, 0);
  camera.rotation.order = 'YXZ';

  // Orbit controls (used only in Desktop Orbit mode)
  const orbit = new OrbitControls(camera, renderer.domElement);
  orbit.enableDamping = true;
  orbit.dampingFactor = 0.06;
  orbit.maxPolarAngle = Math.PI * 0.485;
  orbit.minDistance = 2.5;
  orbit.maxDistance = 42;
  orbit.enabled = false;

  // Desktop Walk state
  let mode = 'walk'; // 'walk' | 'orbit'
  let yaw = Number.isFinite(parseFloat(params.get('yaw'))) ? parseFloat(params.get('yaw')) : 0;
  let pitch = Number.isFinite(parseFloat(params.get('pitch'))) ? parseFloat(params.get('pitch')) : -0.05;
  const keys = new Set();
  let isDragging = false;
  let dragDistance = 0;
  let lastPointerX = 0;
  let lastPointerY = 0;

  const raycaster = new THREE.Raycaster();
  const pointerNDC = new THREE.Vector2();

  // Desktop key & pointer handlers
  let headBobPhase = 0;
  let moveBlend = 0;
  let sprintBlend = 0;
  let cameraKickPitch = 0;
  let cameraKickRoll = 0;

  function fireDesktopShotgun() {
    if (!shotgun || mode !== 'walk' || renderer.xr.isPresenting) return;
    if (shotgun.fire({ useCamera: camera, flowerMesh: blossomMesh })) {
      cameraKickPitch = 0.032;
      cameraKickRoll = (Math.random() - 0.5) * 0.018;
    }
  }

  function attachShotgunDesktop() {
    if (!shotgun) return;
    camera.add(shotgun.weaponRoot);
    shotgun.weaponRoot.position.set(0.24, -0.22, -0.4);
    shotgun.weaponRoot.rotation.set(0.02, 0.04, 0);
    shotgun.weaponRoot.visible = mode === 'walk';
  }
  attachShotgunDesktop();

  window.addEventListener('keydown', (e) => {
    keys.add(e.code);
    if (e.code === 'Space') fireDesktopShotgun();
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));

  const dom = renderer.domElement;
  const isPointerLocked = () => document.pointerLockElement === dom;

  dom.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || renderer.xr.isPresenting) return;

    if (mode === 'walk') {
      if (!isPointerLocked() && dom.requestPointerLock) {
        try {
          const maybePromise = dom.requestPointerLock();
          if (maybePromise && typeof maybePromise.catch === 'function') {
            maybePromise.catch(() => {});
          }
        } catch {
          // Fallback to drag-look if Pointer Lock is blocked
        }
        // Also fire if pointer lock is unavailable, or wait for next click when locked
        if (isPointerLocked()) {
          fireDesktopShotgun();
        }
        isDragging = true;
        dragDistance = 0;
        lastPointerX = e.clientX;
        lastPointerY = e.clientY;
        return;
      }

      if (isPointerLocked()) {
        fireDesktopShotgun();
        return;
      }
    }

    isDragging = true;
    dragDistance = 0;
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
  });

  window.addEventListener('pointermove', (e) => {
    if (mode !== 'walk' || renderer.xr.isPresenting) return;

    if (isPointerLocked()) {
      const mx = e.movementX || 0;
      const my = e.movementY || 0;
      yaw -= mx * 0.0024;
      pitch = THREE.MathUtils.clamp(pitch - my * 0.0022, -1.35, 1.35);
      if (shotgun) shotgun.addLookSway(mx, my);
      return;
    }

    if (!isDragging) return;
    const dx = e.clientX - lastPointerX;
    const dy = e.clientY - lastPointerY;
    dragDistance += Math.hypot(dx, dy);
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;

    yaw -= dx * 0.0038;
    pitch = THREE.MathUtils.clamp(pitch - dy * 0.0032, -1.35, 1.35);
    if (shotgun) shotgun.addLookSway(dx, dy);
  });

  window.addEventListener('pointerup', (e) => {
    if (!isDragging) return;
    isDragging = false;

    if (isPointerLocked()) return;

    // Fallback when Pointer Lock is not active
    if (dragDistance < 6 && !renderer.xr.isPresenting) {
      if (mode === 'walk' && shotgun) {
        fireDesktopShotgun();
      } else if (mode === 'orbit') {
        const rect = dom.getBoundingClientRect();
        pointerNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pointerNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointerNDC, camera);
        const hits = raycaster.intersectObject(blossomMesh, false);
        if (hits.length > 0) {
          onFlowerInteract(hits[0].point);
        }
      }
    }
  });

  function setMode(nextMode) {
    mode = nextMode;
    if (mode === 'orbit') {
      if (isPointerLocked() && document.exitPointerLock) {
        document.exitPointerLock();
      }
      camera.rotation.z = 0;
      if (camera.fov !== 65) {
        camera.fov = 65;
        camera.updateProjectionMatrix();
      }
      const rx = playerRig.position.x;
      const rz = playerRig.position.z;
      const ry = getWalkableHeight(rx, rz);
      playerRig.position.set(0, 0, 0);
      playerRig.rotation.set(0, 0, 0);
      camera.position.set(rx + 6, ry + 5.5, rz + 9);
      orbit.target.set(rx, ry + 1.0, rz);
      orbit.enabled = true;
      orbit.update();
    } else {
      orbit.enabled = false;
      const target = orbit.target;
      const clamped = clampToWorld(target.x, target.z);
      playerRig.position.set(clamped.x, getWalkableHeight(clamped.x, clamped.z), clamped.z);
      camera.position.set(0, EYE_HEIGHT, 0);
      yaw = 0;
      pitch = -0.05;
    }
    if (shotgun) {
      shotgun.weaponRoot.visible = mode === 'walk';
    }
    return mode;
  }

  // --- WebXR Meta Quest 3 Controllers, Hands & Teleport Ring ---
  const controllerModelFactory = new XRControllerModelFactory();
  const handModelFactory = new XRHandModelFactory();

  const teleportRing = new THREE.Mesh(
    new THREE.RingGeometry(0.22, 0.34, 32),
    new THREE.MeshBasicMaterial({
      color: 0x7bff9e,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.85,
    })
  );
  teleportRing.rotation.x = -Math.PI / 2;
  teleportRing.visible = false;
  scene.add(teleportRing);

  const rayLineGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, 0, -1),
  ]);
  const rayLineMat = new THREE.LineBasicMaterial({
    color: 0xb7ffd0,
    transparent: true,
    opacity: 0.65,
  });

  const tempMatrix = new THREE.Matrix4();
  const controllers = [];

  function getControllerRayHit(controller) {
    tempMatrix.identity().extractRotation(controller.matrixWorld);
    raycaster.ray.origin.setFromMatrixPosition(controller.matrixWorld);
    raycaster.ray.direction.set(0, 0, -1).applyMatrix4(tempMatrix);

    const flowerHits = raycaster.intersectObject(blossomMesh, false);
    if (flowerHits.length > 0 && flowerHits[0].distance < 22) {
      return { type: 'flower', hit: flowerHits[0] };
    }

    const obstacleHits =
      obstacleMeshes.length > 0 ? raycaster.intersectObjects(obstacleMeshes, false) : [];
    const groundHits = raycaster.intersectObject(terrainMesh, false);

    if (
      obstacleHits.length > 0 &&
      obstacleHits[0].distance < 34 &&
      (groundHits.length === 0 || obstacleHits[0].distance <= groundHits[0].distance)
    ) {
      return { type: 'obstacle', hit: obstacleHits[0] };
    }

    if (groundHits.length > 0 && groundHits[0].distance < 34) {
      const p = groundHits[0].point;
      if (
        p.x >= WORLD_BOUNDS.minX &&
        p.x <= WORLD_BOUNDS.maxX &&
        p.z >= WORLD_BOUNDS.minZ &&
        p.z <= WORLD_BOUNDS.maxZ
      ) {
        return { type: 'ground', hit: groundHits[0] };
      }
    }
    return null;
  }

  let rightWeaponController = null;

  function attachShotgunXR(controller) {
    if (!shotgun) return;
    rightWeaponController = controller;
    controller.add(shotgun.weaponRoot);
    shotgun.weaponRoot.position.set(0, -0.02, -0.04);
    shotgun.weaponRoot.rotation.set(-0.28, 0, 0);
    shotgun.weaponRoot.visible = true;
    for (const c of controllers) {
      if (c.userData.line) c.userData.line.visible = c !== controller;
    }
  }

  for (let i = 0; i < 2; i++) {
    const controller = renderer.xr.getController(i);
    controller.userData.index = i;
    controller.userData.handedness = i === 1 ? 'right' : 'left';
    const line = new THREE.Line(rayLineGeo, rayLineMat);
    line.scale.z = 8;
    controller.add(line);
    controller.userData.line = line;

    controller.addEventListener('connected', (event) => {
      if (event.data?.handedness) {
        controller.userData.handedness = event.data.handedness;
      }
      if (renderer.xr.isPresenting && controller.userData.handedness === 'right') {
        attachShotgunXR(controller);
      }
    });

    controller.addEventListener('selectstart', () => {
      if (shotgun && controller === rightWeaponController) {
        shotgun.fire({ flowerMesh: blossomMesh });
        return;
      }

      const res = getControllerRayHit(controller);
      if (!res) return;
      if (res.type === 'flower') {
        onFlowerInteract(res.hit.point);
      } else if (res.type === 'ground') {
        const p = res.hit.point;
        const safeDest = resolveCollisions(colliders, p.x, p.z, PLAYER_RADIUS);
        const xrCam = renderer.xr.getCamera();
        const worldCam = new THREE.Vector3();
        xrCam.getWorldPosition(worldCam);
        const offsetX = worldCam.x - playerRig.position.x;
        const offsetZ = worldCam.z - playerRig.position.z;

        const next = clampToWorld(safeDest.x - offsetX, safeDest.z - offsetZ);
        playerRig.position.set(next.x, getWalkableHeight(next.x, next.z), next.z);
      }
    });

    playerRig.add(controller);
    controllers.push(controller);

    const grip = renderer.xr.getControllerGrip(i);
    grip.add(controllerModelFactory.createControllerModel(grip));
    playerRig.add(grip);

    const hand = renderer.xr.getHand(i);
    hand.add(handModelFactory.createHandModel(hand, 'mesh'));
    playerRig.add(hand);
  }

  // XR Session lifecycle adjustments
  renderer.xr.addEventListener('sessionstart', () => {
    orbit.enabled = false;
    camera.position.set(0, 0, 0);
    camera.rotation.set(0, 0, 0);
    playerRig.rotation.set(0, 0, 0);
    const rightCtrl =
      controllers.find((c) => c.userData.handedness === 'right') || controllers[1];
    if (rightCtrl) attachShotgunXR(rightCtrl);
  });

  renderer.xr.addEventListener('sessionend', () => {
    teleportRing.visible = false;
    rightWeaponController = null;
    for (const c of controllers) {
      if (c.userData.line) c.userData.line.visible = true;
    }
    if (mode === 'walk') {
      camera.position.set(0, EYE_HEIGHT, 0);
      yaw = 0;
      pitch = -0.05;
    } else {
      setMode('orbit');
    }
    attachShotgunDesktop();
  });

  let snapReady = true;
  let cycleBtnReady = true;
  const moveForward = new THREE.Vector3();
  const moveRight = new THREE.Vector3();
  const upAxis = new THREE.Vector3(0, 1, 0);

  function clampAndMoveRig(dx, dz) {
    const raw = clampToWorld(playerRig.position.x + dx, playerRig.position.z + dz);
    const resolved = resolveCollisions(colliders, raw.x, raw.z, PLAYER_RADIUS);
    const next = clampToWorld(resolved.x, resolved.z);
    playerRig.position.x = next.x;
    playerRig.position.z = next.z;
    playerRig.position.y = getWalkableHeight(next.x, next.z);
  }

  function update(dt) {
    if (renderer.xr.isPresenting) {
      const session = renderer.xr.getSession();
      const xrCam = renderer.xr.getCamera();

      // Update teleport ground indicator from non-weapon controller
      let ringShown = false;
      for (const ctrl of controllers) {
        if (ctrl === rightWeaponController) continue;
        const res = getControllerRayHit(ctrl);
        if (res) {
          ctrl.userData.line.scale.z = res.hit.distance;
          if (res.type === 'ground' && !ringShown) {
            teleportRing.position.copy(res.hit.point);
            teleportRing.position.y += 0.03;
            teleportRing.visible = true;
            ringShown = true;
          }
        } else {
          ctrl.userData.line.scale.z = 8;
        }
      }
      if (!ringShown) teleportRing.visible = false;

      let anyMove = false;
      // Quest 3 Thumbsticks & B/Y button
      if (session) {
        let anyCyclePressed = false;
        for (const source of session.inputSources) {
          const gp = source.gamepad;
          if (!gp) continue;

          // Button 5 (B on right, Y on left) cycles time of day
          if (gp.buttons[5]?.pressed) {
            anyCyclePressed = true;
          }

          const stickX = gp.axes.length >= 4 ? gp.axes[2] : gp.axes[0] || 0;
          const stickY = gp.axes.length >= 4 ? gp.axes[3] : gp.axes[1] || 0;

          if (source.handedness === 'left') {
            if (Math.abs(stickX) > 0.14 || Math.abs(stickY) > 0.14) {
              anyMove = true;
              xrCam.getWorldDirection(moveForward);
              moveForward.y = 0;
              if (moveForward.lengthSq() > 0.0001) moveForward.normalize();
              moveRight.crossVectors(moveForward, upAxis).normalize();

              const speed = 3.6 * dt;
              const dx = (moveForward.x * -stickY + moveRight.x * stickX) * speed;
              const dz = (moveForward.z * -stickY + moveRight.z * stickX) * speed;
              clampAndMoveRig(dx, dz);
            }
          } else if (source.handedness === 'right') {
            if (Math.abs(stickX) > 0.65 && snapReady) {
              playerRig.rotation.y -= Math.sign(stickX) * (Math.PI / 6);
              snapReady = false;
            } else if (Math.abs(stickX) < 0.25) {
              snapReady = true;
            }
          }
        }

        if (anyCyclePressed && cycleBtnReady) {
          onCycleTime();
          cycleBtnReady = false;
        } else if (!anyCyclePressed) {
          cycleBtnReady = true;
        }
      }
      if (shotgun) shotgun.update(dt, anyMove);
      return;
    }

    // Desktop Mode
    if (mode === 'orbit') {
      orbit.update();
      if (shotgun) shotgun.update(dt, false);
      return;
    }

    // Desktop Walk Mode
    let forwardInput = 0;
    let strafeInput = 0;
    if (keys.has('KeyW') || keys.has('ArrowUp')) forwardInput += 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) forwardInput -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) strafeInput += 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) strafeInput -= 1;

    const isMoving = forwardInput !== 0 || strafeInput !== 0;
    const isSprinting = isMoving && (keys.has('ShiftLeft') || keys.has('ShiftRight'));

    if (isMoving) {
      const sprintMult = isSprinting ? 1.85 : 1.0;
      const speed = 4.4 * sprintMult * dt;
      const sin = Math.sin(yaw);
      const cos = Math.cos(yaw);

      // Forward is (-sin, -cos), Right is (cos, -sin)
      const moveX = -sin * forwardInput + cos * strafeInput;
      const moveZ = -cos * forwardInput - sin * strafeInput;
      const len = Math.hypot(moveX, moveZ) || 1;

      clampAndMoveRig((moveX / len) * speed, (moveZ / len) * speed);
    }

    // Juicy walking/sprinting headbob, subtle roll, sprint FOV kick & shot recoil punch
    moveBlend = THREE.MathUtils.lerp(moveBlend, isMoving ? 1.0 : 0.0, Math.min(1, dt * 10));
    sprintBlend = THREE.MathUtils.lerp(sprintBlend, isSprinting ? 1.0 : 0.0, Math.min(1, dt * 8));
    cameraKickPitch = THREE.MathUtils.lerp(cameraKickPitch, 0, Math.min(1, dt * 14));
    cameraKickRoll = THREE.MathUtils.lerp(cameraKickRoll, 0, Math.min(1, dt * 14));

    if (moveBlend > 0.01) {
      headBobPhase += dt * THREE.MathUtils.lerp(8.5, 13.5, sprintBlend);
    }
    const bobAmpY = THREE.MathUtils.lerp(0.026, 0.068, sprintBlend) * moveBlend;
    const bobAmpX = THREE.MathUtils.lerp(0.014, 0.038, sprintBlend) * moveBlend;

    playerRig.rotation.y = yaw;
    camera.position.x = Math.cos(headBobPhase * 0.5) * bobAmpX;
    camera.position.y = EYE_HEIGHT + Math.sin(headBobPhase) * bobAmpY;
    camera.rotation.x = THREE.MathUtils.clamp(pitch + cameraKickPitch, -1.45, 1.45);
    camera.rotation.y = 0;
    camera.rotation.z =
      Math.cos(headBobPhase * 0.5) * 0.015 * sprintBlend * moveBlend + cameraKickRoll;

    const targetFov = 65 + sprintBlend * 5.5 + cameraKickPitch * 45;
    if (Math.abs(camera.fov - targetFov) > 0.02) {
      camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, Math.min(1, dt * 12));
      camera.updateProjectionMatrix();
    }

    if (shotgun) shotgun.update(dt, isMoving, isSprinting);
  }

  return {
    playerRig,
    setMode,
    getMode: () => mode,
    update,
  };
}
