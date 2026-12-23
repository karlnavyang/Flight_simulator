import * as THREE from 'three/webgpu';
import { DEG2RAD, clamp } from '../world/geo.js';

/**
 * Handles the 4 required game camera views:
 * - 'chase'   (尾随视角)
 * - 'orbit'   (环绕视角)
 * - 'tower'   (地面塔台视角)
 * - 'cockpit' (驾驶舱视角)
 */
export class CameraController {
  constructor(camera, domElement) {
    this.camera = camera;
    this.domElement = domElement;
    this.mode = 'chase'; // 'chase' | 'orbit' | 'tower' | 'cockpit'

    // Orbit / Chase mouse look state
    this.orbitYaw = 0.45;
    this.orbitPitch = 0.22;
    this.orbitDistScale = 1.0;

    this.chaseYawOffset = 0;
    this.chasePitchOffset = 0;
    this.chaseZoom = 1.0;

    this.cockpitLookYaw = 0;
    this.cockpitLookPitch = 0;

    this.smoothedPos = new THREE.Vector3();
    this.smoothedLook = new THREE.Vector3();
    this.smoothedChaseYaw = 0;
    this.smoothedLookOffset = new THREE.Vector3();
    this._initialized = false;
    this.shakeIntensity = 0;

    this._dragging = false;
    this._dragMoved = false;
    this._downX = 0;
    this._downY = 0;
    this._lastX = 0;
    this._lastY = 0;
    this._bindMouse();
  }

  _bindMouse() {
    this.domElement.addEventListener('mousedown', (e) => {
      if (e.button !== 0 && e.button !== 2) return;
      this._dragging = true;
      this._dragMoved = false;
      this._downX = e.clientX;
      this._downY = e.clientY;
      this._lastX = e.clientX;
      this._lastY = e.clientY;
    });
    window.addEventListener('mousemove', (e) => {
      if (!this._dragging) return;
      if (!this._dragMoved) {
        if (Math.hypot(e.clientX - this._downX, e.clientY - this._downY) < 4) return;
        this._dragMoved = true;
        this._lastX = e.clientX;
        this._lastY = e.clientY;
        return;
      }
      const dx = e.clientX - this._lastX;
      const dy = e.clientY - this._lastY;
      this._lastX = e.clientX;
      this._lastY = e.clientY;

      if (this.mode === 'orbit') {
        this.orbitYaw -= dx * 0.006;
        this.orbitPitch = clamp(this.orbitPitch + dy * 0.005, -0.45, 1.35);
      } else if (this.mode === 'chase') {
        // Allow full 360° horizontal orbit around the aircraft (e.g. front-to-back view)
        this.chaseYawOffset -= dx * 0.005;
        this.chasePitchOffset = clamp(this.chasePitchOffset + dy * 0.004, -0.5, 0.95);
      } else if (this.mode === 'cockpit') {
        // Allow turning head all the way around toward wings and tail
        this.cockpitLookYaw -= dx * 0.004;
        this.cockpitLookPitch = clamp(this.cockpitLookPitch - dy * 0.004, -0.55, 0.65);
      }
    });
    window.addEventListener('mouseup', () => {
      this._dragging = false;
      this._dragMoved = false;
    });
    this.domElement.addEventListener(
      'wheel',
      (e) => {
        const factor = e.deltaY > 0 ? 1.08 : 0.92;
        if (this.mode === 'orbit') {
          this.orbitDistScale = clamp(this.orbitDistScale * factor, 0.45, 3.2);
        } else if (this.mode === 'chase') {
          this.chaseZoom = clamp(this.chaseZoom * factor, 0.55, 2.5);
        }
      },
      { passive: true },
    );
    // Double-click resets camera look offset
    this.domElement.addEventListener('dblclick', () => {
      this.chaseYawOffset = 0;
      this.chasePitchOffset = 0;
      this.cockpitLookYaw = 0;
      this.cockpitLookPitch = 0;
    });
  }

  setMode(mode) {
    this.mode = mode;
    if (mode === 'chase') {
      this.chaseYawOffset = 0;
      this.chasePitchOffset = 0;
    } else if (mode === 'cockpit') {
      this.cockpitLookYaw = 0;
      this.cockpitLookPitch = 0;
    }
    if (mode !== 'tower') {
      this.camera.fov = mode === 'cockpit' ? 68 : 60;
      this.camera.updateProjectionMatrix();
    }
    this._initialized = false;
  }

  cycleMode() {
    const order = ['chase', 'orbit', 'tower', 'cockpit'];
    const idx = order.indexOf(this.mode);
    const next = order[(idx + 1) % order.length];
    this.setMode(next);
    return next;
  }

  addShake(amount) {
    this.shakeIntensity = Math.min(1.5, Math.max(this.shakeIntensity, amount));
  }

  snapToTarget(aircraftMesh, spec, towerPos) {
    this.chaseYawOffset = 0;
    this.chasePitchOffset = 0;
    this._initialized = false;
    this.update(1, aircraftMesh, spec, towerPos, true);
  }

  update(dt, aircraftMesh, spec, towerPos, immediate = false) {
    if (!aircraftMesh || !spec) return;
    aircraftMesh.updateMatrixWorld(true);

    const g = spec.geometry;
    const acPos = aircraftMesh.position;
    const acQuat = aircraftMesh.quaternion;

    if (this.mode === 'chase') {
      const dist = (g.chaseCameraDistance || 80) * this.chaseZoom;
      const height = (g.chaseCameraHeight || 18) * this.chaseZoom;

      // Track aircraft horizontal heading directly relative to acPos (no world-space velocity lag,
      // so crosswinds, climbs, and high speeds never deflect the camera off the tail fin centerline)
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(acQuat);
      const horizFwd = new THREE.Vector3(fwd.x, 0, fwd.z);
      if (horizFwd.lengthSq() < 0.001) horizFwd.set(0, 0, -1);
      horizFwd.normalize();

      const baseYaw = Math.atan2(-horizFwd.x, -horizFwd.z);
      if (immediate || !this._initialized) {
        this.smoothedChaseYaw = baseYaw;
      } else {
        const yawDiff = Math.atan2(Math.sin(baseYaw - this.smoothedChaseYaw), Math.cos(baseYaw - this.smoothedChaseYaw));
        const yawLerp = clamp(1 - Math.exp(-16 * dt), 0, 1);
        this.smoothedChaseYaw += yawDiff * yawLerp;
      }

      const totalYaw = this.smoothedChaseYaw + this.chaseYawOffset;
      const pitchOff = this.chasePitchOffset;

      const offsetX = Math.sin(totalYaw) * Math.cos(pitchOff) * dist;
      const offsetZ = Math.cos(totalYaw) * Math.cos(pitchOff) * dist;
      const offsetY = height + Math.sin(pitchOff) * dist * 0.7;

      const leadScale = 0.35 * Math.max(0, Math.cos(this.chaseYawOffset));
      const desiredLookOff = new THREE.Vector3(
        fwd.x * g.targetLengthMeters * leadScale,
        fwd.y * g.targetLengthMeters * leadScale + g.targetHeightMeters * 0.25,
        fwd.z * g.targetLengthMeters * leadScale,
      );
      if (immediate || !this._initialized) {
        this.smoothedLookOffset.copy(desiredLookOff);
      } else {
        this.smoothedLookOffset.lerp(desiredLookOff, clamp(1 - Math.exp(-14 * dt), 0, 1));
      }

      this.smoothedPos.set(acPos.x + offsetX, acPos.y + offsetY, acPos.z + offsetZ);
      this.smoothedLook.set(
        acPos.x + this.smoothedLookOffset.x,
        acPos.y + this.smoothedLookOffset.y,
        acPos.z + this.smoothedLookOffset.z,
      );

      this.camera.position.copy(this.smoothedPos);
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(this.smoothedLook);
    } else if (this.mode === 'orbit') {
      const baseDist = Math.max(g.chaseCameraDistance * 1.1, 12) * this.orbitDistScale;
      const x = acPos.x + Math.sin(this.orbitYaw) * Math.cos(this.orbitPitch) * baseDist;
      const y = acPos.y + Math.sin(this.orbitPitch) * baseDist + g.targetHeightMeters * 0.35;
      const z = acPos.z + Math.cos(this.orbitYaw) * Math.cos(this.orbitPitch) * baseDist;

      this.smoothedPos.set(x, y, z);
      this.smoothedLook.set(acPos.x, acPos.y + g.targetHeightMeters * 0.3, acPos.z);

      this.camera.position.copy(this.smoothedPos);
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(this.smoothedLook);
    } else if (this.mode === 'tower') {
      const tPos = towerPos || new THREE.Vector3(250, 75, 0);
      this.camera.position.copy(tPos);
      this.camera.up.set(0, 1, 0);

      const lookTarget = acPos.clone().add(new THREE.Vector3(0, g.targetHeightMeters * 0.25, 0));
      this.smoothedLook.lerp(lookTarget, immediate || !this._initialized ? 1 : clamp(1 - Math.exp(-10 * dt), 0, 1));
      this.camera.lookAt(this.smoothedLook);

      // Dynamic telephoto FOV zoom based on distance from ATC tower
      const dist = tPos.distanceTo(acPos);
      const targetFov = clamp(56 - (dist - 350) * 0.011, 14, 58);
      if (Math.abs(this.camera.fov - targetFov) > 0.15) {
        this.camera.fov += (targetFov - this.camera.fov) * clamp(dt * 4, 0, 1);
        this.camera.updateProjectionMatrix();
      }
    } else if (this.mode === 'cockpit') {
      const off = g.cockpitOffset || [0, 3.5, -24];
      const localEye = new THREE.Vector3(off[0], off[1] + 0.6, off[2] - 1.0);
      const worldEye = localEye.clone().applyMatrix4(aircraftMesh.matrixWorld);

      const lookQuat = acQuat.clone();
      const headEuler = new THREE.Euler(this.cockpitLookPitch, this.cockpitLookYaw, 0, 'YXZ');
      lookQuat.multiply(new THREE.Quaternion().setFromEuler(headEuler));

      this.camera.position.copy(worldEye);
      this.camera.quaternion.copy(lookQuat);
    }

    // Apply decaying trauma camera shake on hard landing, turbulence, overload, or crash
    if (this.shakeIntensity > 0.005) {
      const s = this.shakeIntensity * this.shakeIntensity * (this.mode === 'cockpit' ? 0.35 : 1.6);
      this.camera.position.x += (Math.random() - 0.5) * s;
      this.camera.position.y += (Math.random() - 0.5) * s;
      this.camera.position.z += (Math.random() - 0.5) * s;
      this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 1.85);
    }

    this._initialized = true;
  }
}
