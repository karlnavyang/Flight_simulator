import * as THREE from 'three/webgpu';

function createSoftParticleTexture(inner, mid, outer) {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const r = size / 2;
  const g = ctx.createRadialGradient(r, r, 0, r, r, r);
  g.addColorStop(0.0, inner);
  g.addColorStop(0.35, mid);
  g.addColorStop(0.75, outer);
  g.addColorStop(1.0, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createFuelStreamTexture() {
  const w = 128;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, w, h);

  // With flipY=true: y=h is uv.y=0 (nozzle tip), y=0 is uv.y=1 (plume tail).
  // Smoothly ramp in at nozzle and feather cleanly to zero at the tail.
  const img = ctx.createImageData(w, h);
  const d = img.data;
  for (let y = 0; y < h; y++) {
    const t = 1 - y / (h - 1); // 0 at nozzle -> 1 at tail
    const leadIn = Math.min(1, t / 0.06);
    const tailFade = Math.pow(Math.max(0, 1 - t), 1.35);
    const env = leadIn * tailFade;
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const ang = u * Math.PI * 2;
      // Seamless circumferential wispy vapor streaks
      const streak =
        0.72 +
        0.16 * Math.sin(ang * 3 + t * 5.2) +
        0.12 * Math.cos(ang * 5 - t * 8.4) +
        0.08 * Math.sin(ang * 7 + t * 13.0);
      const a = Math.max(0, Math.min(1, env * streak));
      const idx = (y * w + x) * 4;
      d[idx] = 244;
      d[idx + 1] = 249;
      d[idx + 2] = 255;
      d[idx + 3] = Math.round(a * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Renders 3D visual effects for aircraft damage & crashes:
 * - Trailing engine fire & dark smoke plumes (in flight or on ground)
 * - Incandescent sparks on belly scrape, tailstrike, or hard landing
 * - Catastrophic crash fireball, rising smoke column, and bouncing 3D debris chunks
 */
export class DamageEffectsManager {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'DamageEffectsGroup';
    this.scene.add(this.group);

    this.smokeTex = createSoftParticleTexture(
      'rgba(32, 36, 42, 0.85)',
      'rgba(48, 52, 60, 0.55)',
      'rgba(60, 64, 72, 0.14)',
    );
    this.fireTex = createSoftParticleTexture(
      'rgba(255, 250, 210, 0.98)',
      'rgba(255, 130, 20, 0.85)',
      'rgba(200, 35, 10, 0.25)',
    );
    this.sparkTex = createSoftParticleTexture(
      'rgba(255, 255, 235, 1.0)',
      'rgba(255, 200, 90, 0.9)',
      'rgba(255, 110, 20, 0.0)',
    );
    this.tireSmokeTex = createSoftParticleTexture(
      'rgba(235, 240, 246, 0.85)',
      'rgba(210, 218, 228, 0.50)',
      'rgba(195, 205, 218, 0.0)',
    );
    this.fuelMistTex = createSoftParticleTexture(
      'rgba(242, 248, 255, 0.85)',
      'rgba(220, 236, 252, 0.50)',
      'rgba(198, 222, 245, 0.0)',
    );
    this.fuelStreamTex = createFuelStreamTexture();

    // Layer A: Attached dual volumetric spray plume cones (100% continuous at any speed/FPS)
    this.fuelPlumeGroup = new THREE.Group();
    this.fuelPlumeGroup.name = 'FuelDumpPlumeGroup';
    this.fuelPlumeGroup.visible = false;
    this.group.add(this.fuelPlumeGroup);
    this._fuelPlumeRigs = []; // [{ rig, innerMesh, outerMesh, innerMat, outerMat }]
    this._fuelPlumeTime = 0;

    this.particles = []; // { sprite, vel, age, maxAge, startScale, endScale, startOpacity, gravity }
    this.fuelParticles = []; // Layer B: Gap-free interpolated trailing mist billows
    this._prevNozzlePositions = [];
    this.debris = [];    // { mesh, vel, rotVel, age, maxAge }
    this._emitAccum = 0;

    this._debrisGeo = new THREE.BoxGeometry(1, 0.25, 1.4);
    this._debrisMatLight = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.5, metalness: 0.5 });
    this._debrisMatDark = new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.75, metalness: 0.35 });
  }

  clear() {
    for (const p of this.particles) {
      this.group.remove(p.sprite);
      p.sprite.material.dispose();
    }
    this.particles = [];

    for (const p of this.fuelParticles) {
      this.group.remove(p.sprite);
      p.sprite.material.dispose();
    }
    this.fuelParticles = [];
    this._prevNozzlePositions = [];
    if (this.fuelPlumeGroup) this.fuelPlumeGroup.visible = false;

    for (const d of this.debris) {
      this.group.remove(d.mesh);
    }
    this.debris = [];
  }

  _spawnSprite({ pos, vel, tex, additive = false, startScale = 3, endScale = 14, maxAge = 2.0, opacity = 0.8, gravity = 0 }) {
    if (this.particles.length > 260) {
      const oldest = this.particles.shift();
      this.group.remove(oldest.sprite);
      oldest.sprite.material.dispose();
    }
      const mat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      opacity,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      color: additive ? new THREE.Color(1.75, 1.55, 1.3) : new THREE.Color(1, 1, 1),
      toneMapped: !additive,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.copy(pos);
    sprite.scale.set(startScale, startScale, 1);
    this.group.add(sprite);
    this.particles.push({
      sprite,
      vel: vel.clone(),
      age: 0,
      maxAge,
      startScale,
      endScale,
      startOpacity: opacity,
      gravity,
    });
  }

  /** Burst of sparks on hard touchdown, belly scrape, or tailstrike. */
  emitSparks(worldPos, baseVel, count = 12) {
    for (let i = 0; i < count; i++) {
      const vel = new THREE.Vector3(
        (baseVel?.x || 0) * 0.45 + (Math.random() - 0.5) * 22,
        2.5 + Math.random() * 11,
        (baseVel?.z || 0) * 0.45 + (Math.random() - 0.5) * 22,
      );
      this._spawnSprite({
        pos: worldPos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 3, 0.5, (Math.random() - 0.5) * 3)),
        vel,
        tex: this.sparkTex,
        additive: true,
        startScale: 1.4 + Math.random() * 1.4,
        endScale: 0.25,
        maxAge: 0.35 + Math.random() * 0.35,
        opacity: 0.95,
        gravity: -16,
      });
    }
  }

  /** Dramatic crash explosion fireball, shock smoke ring, and scattering 3D debris chunks. */
  triggerCrashExplosion(worldPos, baseVel, aircraftScale = 1.0) {
    const s = Math.max(0.45, Math.min(2.2, aircraftScale));

    // Bright expanding fireballs
    for (let i = 0; i < 24; i++) {
      const vel = new THREE.Vector3(
        (baseVel?.x || 0) * 0.28 + (Math.random() - 0.5) * 34 * s,
        6 + Math.random() * 24 * s,
        (baseVel?.z || 0) * 0.28 + (Math.random() - 0.5) * 34 * s,
      );
      this._spawnSprite({
        pos: worldPos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 8 * s, 2 + Math.random() * 4, (Math.random() - 0.5) * 8 * s)),
        vel,
        tex: this.fireTex,
        additive: true,
        startScale: 7 * s,
        endScale: 28 * s,
        maxAge: 0.9 + Math.random() * 0.9,
        opacity: 0.95,
        gravity: 3.5,
      });
    }

    // Thick billowing crash smoke cloud
    for (let i = 0; i < 30; i++) {
      const vel = new THREE.Vector3(
        (baseVel?.x || 0) * 0.2 + (Math.random() - 0.5) * 24 * s,
        8 + Math.random() * 20 * s,
        (baseVel?.z || 0) * 0.2 + (Math.random() - 0.5) * 24 * s,
      );
      this._spawnSprite({
        pos: worldPos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 10 * s, 2 + Math.random() * 5, (Math.random() - 0.5) * 10 * s)),
        vel,
        tex: this.smokeTex,
        additive: false,
        startScale: 9 * s,
        endScale: 42 * s,
        maxAge: 3.2 + Math.random() * 2.4,
        opacity: 0.85,
        gravity: 2.2,
      });
    }

    // High-energy sparks
    this.emitSparks(worldPos, baseVel, 28);

    // 3D tumbling debris pieces bouncing along the ground
    for (let i = 0; i < 24; i++) {
      const m = new THREE.Mesh(this._debrisGeo, i % 2 === 0 ? this._debrisMatLight : this._debrisMatDark);
      const sx = (0.6 + Math.random() * 2.2) * s;
      const sy = (0.4 + Math.random() * 1.2) * s;
      const sz = (0.7 + Math.random() * 2.5) * s;
      m.scale.set(sx, sy, sz);
      m.position.copy(worldPos).add(new THREE.Vector3((Math.random() - 0.5) * 8 * s, 2 + Math.random() * 4, (Math.random() - 0.5) * 8 * s));
      m.castShadow = true;
      this.group.add(m);
      this.debris.push({
        mesh: m,
        vel: new THREE.Vector3(
          (baseVel?.x || 0) * 0.45 + (Math.random() - 0.5) * 42 * s,
          10 + Math.random() * 26 * s,
          (baseVel?.z || 0) * 0.45 + (Math.random() - 0.5) * 42 * s,
        ),
        rotVel: new THREE.Vector3(
          (Math.random() - 0.5) * 10,
          (Math.random() - 0.5) * 10,
          (Math.random() - 0.5) * 10,
        ),
        age: 0,
        maxAge: 14,
      });
    }
  }

  /** Emits billowing white rubber smoke puffs at both main landing gear wheels upon touchdown. */
  emitTouchdownSmoke(aircraftMesh, wind = null, touchdownFpm = -180) {
    if (!aircraftMesh) return;
    aircraftMesh.updateMatrixWorld(true);
    const size = aircraftMesh.userData?.size;
    const span = size?.x || 40;
    const len = size?.z || 40;
    const scale = Math.max(0.35, Math.min(1.6, span / 52));
    const intensity = Math.max(0.6, Math.min(1.5, Math.abs(touchdownFpm) / 220));
    const puffsPerSide = Math.round(5 + intensity * 4);
    const wVx = (wind?.vx || 0) * 0.4;
    const wVz = (wind?.vz || 0) * 0.4;

    const gearHalfTrack = Math.max(1.8, span * 0.088);
    const gearZ = len * 0.05;

    for (const side of [-1, 1]) {
      const footWorld = new THREE.Vector3(side * gearHalfTrack, 0.45, gearZ).applyMatrix4(aircraftMesh.matrixWorld);
      for (let i = 0; i < puffsPerSide; i++) {
        const jitter = new THREE.Vector3(
          (Math.random() - 0.5) * 2.2 * scale,
          Math.random() * 0.7 * scale,
          (Math.random() - 0.5) * 3.0 * scale,
        );
        this._spawnSprite({
          pos: footWorld.clone().add(jitter),
          vel: new THREE.Vector3(
            wVx + side * (1.2 + Math.random() * 2.5) * scale + (Math.random() - 0.5) * 2.2,
            1.4 + Math.random() * 2.2 * intensity,
            wVz + (Math.random() - 0.5) * 2.5,
          ),
          tex: this.tireSmokeTex,
          additive: false,
          startScale: (1.8 + Math.random() * 1.1) * scale,
          endScale: (10.5 + Math.random() * 5.0) * scale * Math.min(1.3, intensity),
          maxAge: 1.5 + Math.random() * 0.9,
          opacity: Math.min(0.82, 0.55 + intensity * 0.18),
          gravity: -0.35,
        });
      }
    }
  }

  _ensureFuelPlumeRig(index) {
    while (this._fuelPlumeRigs.length <= index) {
      const rig = new THREE.Group();
      // CylinderGeometry(rTop, rBottom): rotateX(+PI/2) + translate(0,0,0.5) places rBottom (uv.y=0) at z=0 nozzle tip
      // and flares straight aft to rTop (uv.y=1) at z=+1.0.
      const innerGeo = new THREE.CylinderGeometry(1.35, 0.16, 1.0, 14, 1, true);
      innerGeo.rotateX(Math.PI / 2);
      innerGeo.translate(0, 0, 0.5);
      const innerMat = new THREE.MeshBasicMaterial({
        map: this.fuelStreamTex,
        color: 0xf4faff,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const innerMesh = new THREE.Mesh(innerGeo, innerMat);
      rig.add(innerMesh);

      const outerGeo = new THREE.CylinderGeometry(3.8, 0.32, 1.0, 14, 1, true);
      outerGeo.rotateX(Math.PI / 2);
      outerGeo.translate(0, 0, 0.5);
      const outerMat = new THREE.MeshBasicMaterial({
        map: this.fuelStreamTex,
        color: 0xdceeff,
        transparent: true,
        opacity: 0.40,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const outerMesh = new THREE.Mesh(outerGeo, outerMat);
      rig.add(outerMesh);

      this.fuelPlumeGroup.add(rig);
      this._fuelPlumeRigs.push({ rig, innerMesh, outerMesh, innerMat, outerMat });
    }
    return this._fuelPlumeRigs[index];
  }

  _spawnFuelMist({ pos, vel, startScale = 2.2, endScale = 13.5, maxAge = 2.6, opacity = 0.30, gravity = -0.6 }) {
    if (this.fuelParticles.length > 260) {
      const oldest = this.fuelParticles.shift();
      this.group.remove(oldest.sprite);
      oldest.sprite.material.dispose();
    }
    const mat = new THREE.SpriteMaterial({
      map: this.fuelMistTex,
      transparent: true,
      opacity,
      depthWrite: false,
      blending: THREE.NormalBlending,
      color: new THREE.Color(0.95, 0.98, 1.0),
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.copy(pos);
    sprite.scale.set(startScale, startScale, 1);
    this.group.add(sprite);
    this.fuelParticles.push({
      sprite,
      vel: vel.clone(),
      age: 0,
      maxAge,
      startScale,
      endScale,
      startOpacity: opacity,
      gravity,
    });
  }

  /** Continuous update for engine fire/smoke trails, fuel jettison plumes & mist wake, wreckage fire, particles, and debris physics. */
  update(dt, physics, aircraftMesh, terrainHeightFn, wind) {
    const stepDt = Math.min(dt, 0.05);
    this._emitAccum += stepDt;

    // Two-layer continuous fuel jettison visual:
    // Layer A = dual attached volumetric spray plume cones (gap-free at any airspeed/FPS)
    // Layer B = interpolated overlapping trailing vapor mist billows blending off the cone tails
    if (physics?.fuelEnabled && physics.fuelDumpActive && !physics.onGround && !physics.damage.crashed && aircraftMesh) {
      this._fuelPlumeTime += stepDt;
      aircraftMesh.updateMatrixWorld(true);
      const size = aircraftMesh.userData?.size;
      const span = size?.x || 40;
      const len = size?.z || 40;
      const s = Math.max(0.28, Math.min(1.65, span / 52));
      const nozzles = aircraftMesh.userData?.fuelDumpNozzles?.length
        ? aircraftMesh.userData.fuelDumpNozzles
        : [
            new THREE.Vector3(-span * 0.39, (size?.y || 12) * 0.34, len * 0.08),
            new THREE.Vector3(span * 0.39, (size?.y || 12) * 0.34, len * 0.08),
          ];

      const aftDir = new THREE.Vector3(0, 0, 1).transformDirection(aircraftMesh.matrixWorld).normalize();
      const upDir = new THREE.Vector3(0, 1, 0).transformDirection(aircraftMesh.matrixWorld).normalize();
      // Slight ~4° downward gravity sag relative to aircraft aft axis
      const plumeDir = aftDir.clone().addScaledVector(upDir, -0.07).normalize();
      const plumeQuat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), plumeDir);
      const wVx = (wind?.vx || 0) * 0.55;
      const wVz = (wind?.vz || 0) * 0.55;

      this.fuelPlumeGroup.visible = true;
      for (let i = 0; i < this._fuelPlumeRigs.length; i++) {
        this._fuelPlumeRigs[i].rig.visible = i < nozzles.length;
      }

      const emitPos = new THREE.Vector3();
      for (let i = 0; i < nozzles.length; i++) {
        const wp = nozzles[i].clone().applyMatrix4(aircraftMesh.matrixWorld);
        const rigEntry = this._ensureFuelPlumeRig(i);
        rigEntry.rig.visible = true;
        rigEntry.rig.position.copy(wp);
        rigEntry.rig.quaternion.copy(plumeQuat);

        const pulse = 0.94 + 0.06 * Math.sin(this._fuelPlumeTime * 15.0 + i * 2.1);
        rigEntry.innerMesh.scale.set(s * pulse, s * pulse, 24 * s);
        rigEntry.outerMesh.scale.set(s * (1.0 + 0.06 * Math.cos(this._fuelPlumeTime * 11.0 + i)), s * (1.0 + 0.06 * Math.cos(this._fuelPlumeTime * 11.0 + i)), 54 * s);
        rigEntry.innerMesh.rotation.z = this._fuelPlumeTime * 2.6 * (i % 2 === 0 ? 1 : -1);
        rigEntry.outerMesh.rotation.z = -this._fuelPlumeTime * 1.4 * (i % 2 === 0 ? 1 : -1);
        rigEntry.innerMat.opacity = 0.68 + 0.08 * Math.sin(this._fuelPlumeTime * 18.0 + i);
        rigEntry.outerMat.opacity = 0.36 + 0.06 * Math.cos(this._fuelPlumeTime * 13.0 + i);

        // Layer B: spawn interpolated billowing vapor puffs off the cone mid-tail (no gaps even at high airspeed!)
        const tailAnchor = wp.clone().addScaledVector(plumeDir, 18 * s);
        const prevAnchor = this._prevNozzlePositions[i];
        if (!prevAnchor || prevAnchor.distanceTo(tailAnchor) > 180 * s) {
          this._spawnFuelMist({
            pos: tailAnchor,
            vel: new THREE.Vector3(wVx + (Math.random() - 0.5) * 1.8 * s, -1.6 * s, wVz + (Math.random() - 0.5) * 1.8 * s),
            startScale: 2.2 * s,
            endScale: 13.5 * s,
            maxAge: 2.2 + Math.random() * 1.2,
            opacity: 0.30,
            gravity: -0.6,
          });
        } else {
          const distMoved = prevAnchor.distanceTo(tailAnchor);
          const subSteps = Math.max(2, Math.min(8, Math.ceil(distMoved / (2.0 * s))));
          for (let k = 1; k <= subSteps; k++) {
            const frac = k / subSteps;
            emitPos.lerpVectors(prevAnchor, tailAnchor, frac);
            emitPos.x += (Math.random() - 0.5) * 0.9 * s;
            emitPos.y += (Math.random() - 0.5) * 0.6 * s;
            emitPos.z += (Math.random() - 0.5) * 0.9 * s;
            this._spawnFuelMist({
              pos: emitPos,
              vel: new THREE.Vector3(
                wVx + (Math.random() - 0.5) * 2.0 * s,
                -1.6 * s + (Math.random() - 0.5) * 0.8 * s,
                wVz + (Math.random() - 0.5) * 2.0 * s,
              ),
              startScale: 2.2 * s,
              endScale: 13.5 * s,
              maxAge: 2.2 + Math.random() * 1.2,
              opacity: 0.30,
              gravity: -0.6,
            });
          }
        }
        this._prevNozzlePositions[i] = tailAnchor;
      }
      this._prevNozzlePositions.length = nozzles.length;
    } else {
      if (this.fuelPlumeGroup) this.fuelPlumeGroup.visible = false;
      this._prevNozzlePositions = [];
    }

    // Emit continuous fire/smoke if aircraft has engine fire, severe damage, belly scraping, or crashed wreckage
    if (physics && aircraftMesh && this._emitAccum >= 0.06) {
      this._emitAccum = 0;
      aircraftMesh.updateMatrixWorld(true);
      const span = aircraftMesh.userData?.size?.x || 40;
      const s = Math.max(0.4, Math.min(1.6, span / 55));

      const emitLocalFireSmoke = (localPos, withFire = true) => {
        const wp = localPos.clone().applyMatrix4(aircraftMesh.matrixWorld);
        const wVx = (wind?.vx || 0) * 0.6;
        const wVz = (wind?.vz || 0) * 0.6;

        // Rising / trailing black smoke puff
        this._spawnSprite({
          pos: wp,
          vel: new THREE.Vector3(wVx + (Math.random() - 0.5) * 3, 5.5 + Math.random() * 3, wVz + (Math.random() - 0.5) * 3),
          tex: this.smokeTex,
          additive: false,
          startScale: 3.2 * s,
          endScale: 19 * s,
          maxAge: 2.2 + Math.random() * 1.1,
          opacity: 0.78,
          gravity: 1.5,
        });

        if (withFire) {
          this._spawnSprite({
            pos: wp,
            vel: new THREE.Vector3(wVx * 0.3 + (Math.random() - 0.5) * 2, 3.5 + Math.random() * 3, wVz * 0.3 + (Math.random() - 0.5) * 2),
            tex: this.fireTex,
            additive: true,
            startScale: 2.8 * s,
            endScale: 6.5 * s,
            maxAge: 0.32 + Math.random() * 0.2,
            opacity: 0.92,
            gravity: 2.0,
          });
        }
      };

      if (physics.damage.crashed) {
        emitLocalFireSmoke(new THREE.Vector3(0, 2.2 * s, 0), true);
        emitLocalFireSmoke(new THREE.Vector3(-span * 0.16, 1.8 * s, 2), true);
        emitLocalFireSmoke(new THREE.Vector3(span * 0.16, 1.8 * s, -2), Math.random() > 0.3);
      } else {
        if (physics.damage.engineFireL) {
          emitLocalFireSmoke(new THREE.Vector3(-span * 0.16, 2.5 * s, -2), true);
        }
        if (physics.damage.engineFireR) {
          emitLocalFireSmoke(new THREE.Vector3(span * 0.16, 2.5 * s, -2), true);
        }
        if (physics.damage.integrity < 55 && !physics.damage.engineFireL && !physics.damage.engineFireR) {
          emitLocalFireSmoke(new THREE.Vector3(0, 2.5 * s, 4), false);
        }
        // Continuous sparks if belly-scraping at speed without gear!
        if (physics.onGround && physics.gearPos < 0.65 && physics.groundSpeedMs > 12) {
          const bellyPos = new THREE.Vector3(0, 0.5, 0).applyMatrix4(aircraftMesh.matrixWorld);
          this.emitSparks(bellyPos, physics.velocity, 3);
        }
      }
    }

    // Advance sprite particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.age += stepDt;
      if (p.age >= p.maxAge) {
        this.group.remove(p.sprite);
        p.sprite.material.dispose();
        this.particles.splice(i, 1);
        continue;
      }
      const t = p.age / p.maxAge;
      p.vel.y += p.gravity * stepDt;
      p.sprite.position.addScaledVector(p.vel, stepDt);
      const sc = p.startScale + (p.endScale - p.startScale) * t;
      p.sprite.scale.set(sc, sc, 1);
      p.sprite.material.opacity = p.startOpacity * (1 - t);
    }

    // Advance dedicated fuel jettison vapor mist particles (smooth expansion + gentle dispersion + quadratic fade)
    for (let i = this.fuelParticles.length - 1; i >= 0; i--) {
      const p = this.fuelParticles[i];
      p.age += stepDt;
      if (p.age >= p.maxAge) {
        this.group.remove(p.sprite);
        p.sprite.material.dispose();
        this.fuelParticles.splice(i, 1);
        continue;
      }
      const t = p.age / p.maxAge;
      p.vel.y += p.gravity * stepDt;
      p.vel.x *= Math.max(0, 1 - 0.35 * stepDt);
      p.vel.z *= Math.max(0, 1 - 0.35 * stepDt);
      p.sprite.position.addScaledVector(p.vel, stepDt);
      const sc = p.startScale + (p.endScale - p.startScale) * Math.pow(t, 0.78);
      p.sprite.scale.set(sc, sc, 1);
      const fade = (1 - t) * (1 - t);
      p.sprite.material.opacity = p.startOpacity * fade;
    }

    // Advance 3D tumbling debris chunks with terrain bounce & friction
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i];
      d.age += stepDt;
      if (d.age >= d.maxAge) {
        this.group.remove(d.mesh);
        this.debris.splice(i, 1);
        continue;
      }
      d.vel.y -= 9.81 * stepDt;
      d.mesh.position.addScaledVector(d.vel, stepDt);
      d.mesh.rotation.x += d.rotVel.x * stepDt;
      d.mesh.rotation.y += d.rotVel.y * stepDt;
      d.mesh.rotation.z += d.rotVel.z * stepDt;

      const gY = (terrainHeightFn ? terrainHeightFn(d.mesh.position.x, d.mesh.position.z) : 0) + 0.4;
      if (d.mesh.position.y <= gY) {
        d.mesh.position.y = gY;
        if (d.vel.y < -1.2) {
          d.vel.y = -d.vel.y * 0.34;
        } else {
          d.vel.y = 0;
        }
        d.vel.x *= Math.max(0, 1 - 4.5 * stepDt);
        d.vel.z *= Math.max(0, 1 - 4.5 * stepDt);
        d.rotVel.multiplyScalar(Math.max(0, 1 - 5 * stepDt));
      }
    }
  }
}
