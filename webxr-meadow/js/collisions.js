import * as THREE from 'three';

export const PLAYER_RADIUS = 0.34;

/**
 * Resolves horizontal (XZ) player collisions against circle (trees, rocks, lamp)
 * and oriented-box (bench) colliders, allowing smooth sliding along obstacles.
 */
export function resolveCollisions(colliders, x, z, playerRadius = PLAYER_RADIUS) {
  let px = x;
  let pz = z;

  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < colliders.length; i++) {
      const col = colliders[i];
      if (col.type === 'circle') {
        const dx = px - col.x;
        const dz = pz - col.z;
        const minDist = col.radius + playerRadius;
        const distSq = dx * dx + dz * dz;
        if (distSq < minDist * minDist) {
          const dist = Math.sqrt(distSq);
          if (dist > 0.0001) {
            const push = (minDist - dist) / dist;
            px += dx * push;
            pz += dz * push;
          } else {
            px += minDist;
          }
        }
      } else if (col.type === 'obb') {
        const cos = Math.cos(col.yaw);
        const sin = Math.sin(col.yaw);
        const relX = px - col.x;
        const relZ = pz - col.z;

        // World -> local box coordinates (inverse Y rotation)
        const lx = relX * cos - relZ * sin;
        const lz = relX * sin + relZ * cos;

        const cx = THREE.MathUtils.clamp(lx, -col.halfW, col.halfW);
        const cz = THREE.MathUtils.clamp(lz, -col.halfD, col.halfD);

        let dlx = lx - cx;
        let dlz = lz - cz;
        const distSq = dlx * dlx + dlz * dlz;

        if (distSq < playerRadius * playerRadius) {
          let newLx = lx;
          let newLz = lz;

          if (distSq > 0.00001) {
            const dist = Math.sqrt(distSq);
            const push = playerRadius - dist;
            newLx += (dlx / dist) * push;
            newLz += (dlz / dist) * push;
          } else {
            // Player center is inside the OBB: push out along nearest edge
            const penX = col.halfW - Math.abs(lx);
            const penZ = col.halfD - Math.abs(lz);
            if (penX < penZ) {
              newLx = (lx >= 0 ? 1 : -1) * (col.halfW + playerRadius);
            } else {
              newLz = (lz >= 0 ? 1 : -1) * (col.halfD + playerRadius);
            }
          }

          // Local -> world coordinates
          px = col.x + newLx * cos + newLz * sin;
          pz = col.z - newLx * sin + newLz * cos;
        }
      }
    }
  }

  return { x: px, z: pz };
}

/**
 * Creates a lightweight wireframe debug visualization group for all hitboxes.
 */
export function createHitboxDebugGroup(colliders) {
  const group = new THREE.Group();
  group.name = 'HitboxDebugGroup';
  group.visible = false;

  const circles = colliders.filter((c) => c.type === 'circle');
  const obbs = colliders.filter((c) => c.type === 'obb');

  const wireMat = new THREE.MeshBasicMaterial({
    color: 0x4dff9e,
    wireframe: true,
    transparent: true,
    opacity: 0.65,
  });

  if (circles.length > 0) {
    const cylGeo = new THREE.CylinderGeometry(1, 1, 1, 12, 1);
    const cylInst = new THREE.InstancedMesh(cylGeo, wireMat, circles.length);
    const dummy = new THREE.Object3D();

    for (let i = 0; i < circles.length; i++) {
      const c = circles[i];
      dummy.position.set(c.x, c.y + c.height * 0.5, c.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(c.radius, c.height, c.radius);
      dummy.updateMatrix();
      cylInst.setMatrixAt(i, dummy.matrix);
    }
    cylInst.instanceMatrix.needsUpdate = true;
    group.add(cylInst);
  }

  for (const box of obbs) {
    const boxGeo = new THREE.BoxGeometry(box.halfW * 2, box.height, box.halfD * 2);
    const boxMesh = new THREE.Mesh(boxGeo, wireMat);
    boxMesh.position.set(box.x, box.y + box.height * 0.5, box.z);
    boxMesh.rotation.y = box.yaw;
    group.add(boxMesh);
  }

  return group;
}
