import * as THREE from 'three/webgpu';
import { DEG2RAD } from '../world/geo.js';

const LEG_COLORS = {
  downwind: 0x38bdf8, // Sky cyan
  base: 0xfbbf24,     // Amber gold
  final: 0x4ade80,    // Emerald green
  turn: 0xf59e0b,     // Bright amber for turn triggers
  active: 0xfef08a,   // Luminous gold for next active gate
};

/**
 * Renders a high-visibility 3D Synthetic Vision / Highway-In-The-Sky (HITS) landing corridor in Three.js:
 * - Fog-immune, tone-mapping-immune glowing 3D TubeGeometry flight path (Downwind -> Base -> 3° Final)
 * - Directional 3D chevrons along the corridor showing exact pattern flow
 * - Ground-projection track & altitude drop-poles at key turning corners
 * - Progressive hollow rectangular HITS sky gates with pulsing active next-gate highlight
 * - Speed-adaptive dynamic Turn-to-Final lead ring on the Base leg
 */
export class ApproachPathVisual {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'ApproachGuidance3D';
    this.scene.add(this.group);

    this._signature = '';
    this._gateMeshes = [];
    this._dynamicTurnFinalMarker = null;
    this._time = 0;
  }

  clear() {
    while (this.group.children.length > 0) {
      const child = this.group.children[0];
      this.group.remove(child);
      child.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) {
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material.dispose();
        }
      });
    }
    this._gateMeshes = [];
    this._dynamicTurnFinalMarker = null;
    this._signature = '';
  }

  /** Builds a real 3D glowing tube (visible from 15+ km in any daylight/weather, unlike 1px WebGL lines). */
  _buildFlightTube(points, colorHex, radiusM = 4.5, opacity = 0.82) {
    if (!points || points.length < 2) return null;
    const verts = points.map((p) => new THREE.Vector3(p.x, p.y, p.z));
    const curve = new THREE.CatmullRomCurve3(verts, false, 'catmullrom', 0.15);
    const tubularSegs = Math.max(12, points.length * 4);
    const geo = new THREE.TubeGeometry(curve, tubularSegs, radiusM, 6, false);
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 2;
    return mesh;
  }

  /** Builds directional 3D chevron arrows along a flight leg so pattern direction is immediately obvious. */
  _buildFlowChevrons(points, colorHex, scaleM = 28, spacingM = 1100) {
    const chevGroup = new THREE.Group();
    if (!points || points.length < 2) return chevGroup;

    const verts = points.map((p) => new THREE.Vector3(p.x, p.y, p.z));
    const curve = new THREE.CatmullRomCurve3(verts, false, 'catmullrom', 0.15);
    const totalLen = curve.getLength();
    const count = Math.max(1, Math.floor(totalLen / spacingM));

    // Flat arrow-head chevron pointing along -Z (standard forward in Three.js local space)
    const s = scaleM;
    const shape = new THREE.Shape();
    shape.moveTo(0, s * 0.85);
    shape.lineTo(s * 0.75, -s * 0.55);
    shape.lineTo(0, -s * 0.15);
    shape.lineTo(-s * 0.75, -s * 0.55);
    shape.closePath();

    const geo = new THREE.ShapeGeometry(shape);
    geo.rotateX(-Math.PI / 2); // Lay flat horizontally in XZ plane pointing along -Z
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    });

    const up = new THREE.Vector3(0, 1, 0);
    const target = new THREE.Vector3();
    for (let i = 1; i <= count; i++) {
      const t = i / (count + 1);
      const pos = curve.getPointAt(t);
      const tan = curve.getTangentAt(t).normalize();
      const m = new THREE.Mesh(geo, mat);
      m.position.copy(pos);
      target.copy(pos).add(tan);
      m.up.copy(up);
      m.lookAt(target);
      // Shape points along -Z after rotateX(-PI/2); lookAt aligns +Z toward target, so flip 180° around Y
      m.rotateY(Math.PI);
      m.renderOrder = 2;
      chevGroup.add(m);
    }
    return chevGroup;
  }

  /**
   * Builds world-space dashed line segments using WebGPU-safe LineBasicMaterial
   * (avoids Three.js r172 WebGPURenderer's LineDashedMaterial `Uniform "null" not declared` bug).
   */
  _buildDashedLineSegments(verts, colorHex, dashSize = 140, gapSize = 90, opacity = 0.48, renderOrder = 1) {
    const segVerts = [];
    const stride = Math.max(1, dashSize + gapSize);
    let carry = 0;

    for (let i = 0; i < verts.length - 1; i++) {
      const a = verts[i];
      const b = verts[i + 1];
      const segLen = a.distanceTo(b);
      if (segLen < 1e-3) continue;

      let pos = 0;
      while (pos < segLen) {
        const phase = (carry + pos) % stride;
        if (phase < dashSize) {
          const step = Math.min(dashSize - phase, segLen - pos);
          const t0 = pos / segLen;
          const t1 = (pos + step) / segLen;
          segVerts.push(
            new THREE.Vector3().lerpVectors(a, b, t0),
            new THREE.Vector3().lerpVectors(a, b, t1),
          );
          pos += step;
        } else {
          const step = Math.min(stride - phase, segLen - pos);
          pos += step;
        }
      }
      carry = (carry + segLen) % stride;
    }

    const geo = new THREE.BufferGeometry().setFromPoints(segVerts.length >= 2 ? segVerts : verts);
    const mat = new THREE.LineBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    });
    const lines = new THREE.LineSegments(geo, mat);
    lines.renderOrder = renderOrder;
    return lines;
  }

  _buildGroundProjectionLine(points, groundY, colorHex) {
    const verts = points.map((p) => new THREE.Vector3(p.x, groundY + 3.0, p.z));
    return this._buildDashedLineSegments(verts, colorHex, 140, 90, 0.48, 1);
  }

  _buildDropPole(pt, groundY, colorHex) {
    const verts = [
      new THREE.Vector3(pt.x, groundY + 2.0, pt.z),
      new THREE.Vector3(pt.x, pt.y, pt.z),
    ];
    return this._buildDashedLineSegments(verts, colorHex, 36, 22, 0.55, 1);
  }

  /**
   * Builds a crisp hollow HITS (Highway-In-The-Sky) rectangular gate with thick luminous border
   * and center aim-ticks, visible clearly against bright skies and clouds.
   */
  _buildSkyGate(gate) {
    const gGroup = new THREE.Group();
    const hw = gate.widthM * 0.5;
    const hh = gate.heightM * 0.5;
    const baseColor = gate.isTurnTrigger ? LEG_COLORS.turn : LEG_COLORS[gate.leg] || LEG_COLORS.final;

    // Outer wireframe outline
    const framePts = [
      new THREE.Vector3(-hw, -hh, 0),
      new THREE.Vector3(hw, -hh, 0),
      new THREE.Vector3(hw, hh, 0),
      new THREE.Vector3(-hw, hh, 0),
      new THREE.Vector3(-hw, -hh, 0),
    ];
    const frameGeo = new THREE.BufferGeometry().setFromPoints(framePts);
    const frameMat = new THREE.LineBasicMaterial({
      color: baseColor,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    });
    const frameLine = new THREE.Line(frameGeo, frameMat);
    frameLine.renderOrder = 3;
    gGroup.add(frameLine);

    // Bold translucent glowing ribbon border around the gate perimeter (visible from 8-12 km!)
    const borderThick = Math.max(3.2, Math.min(hw * 0.065, 11.0));
    const shape = new THREE.Shape();
    shape.moveTo(-hw, -hh);
    shape.lineTo(hw, -hh);
    shape.lineTo(hw, hh);
    shape.lineTo(-hw, hh);
    shape.closePath();

    const hole = new THREE.Path();
    hole.moveTo(-hw + borderThick, -hh + borderThick);
    hole.lineTo(hw - borderThick, -hh + borderThick);
    hole.lineTo(hw - borderThick, hh - borderThick);
    hole.lineTo(-hw + borderThick, hh - borderThick);
    hole.closePath();
    shape.holes.push(hole);

    const ribbonGeo = new THREE.ShapeGeometry(shape);
    const ribbonMat = new THREE.MeshBasicMaterial({
      color: baseColor,
      transparent: true,
      opacity: 0.52,
      side: THREE.DoubleSide,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    });
    const ribbonMesh = new THREE.Mesh(ribbonGeo, ribbonMat);
    ribbonMesh.renderOrder = 2;
    gGroup.add(ribbonMesh);

    // Center-edge alignment ticks (classic HITS glide-center crosshair cues)
    const tick = Math.min(hh * 0.28, 22);
    const tickPts = [
      new THREE.Vector3(0, -hh, 0),
      new THREE.Vector3(0, -hh + tick, 0),
      new THREE.Vector3(0, hh, 0),
      new THREE.Vector3(0, hh - tick, 0),
      new THREE.Vector3(-hw, 0, 0),
      new THREE.Vector3(-hw + tick * 1.2, 0, 0),
      new THREE.Vector3(hw, 0, 0),
      new THREE.Vector3(hw - tick * 1.2, 0, 0),
    ];
    const tickGeo = new THREE.BufferGeometry().setFromPoints(tickPts);
    const tickMat = new THREE.LineBasicMaterial({
      color: baseColor,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    });
    const tickLines = new THREE.LineSegments(tickGeo, tickMat);
    tickLines.renderOrder = 3;
    gGroup.add(tickLines);

    // Orient gate normal along flight heading & glide pitch
    gGroup.position.set(gate.pos.x, gate.pos.y, gate.pos.z);
    gGroup.rotation.order = 'YXZ';
    gGroup.rotation.y = -gate.headingDeg * DEG2RAD;
    gGroup.rotation.x = gate.pitchDeg * DEG2RAD;

    return {
      group: gGroup,
      gate,
      baseColor,
      frameMat,
      ribbonMat,
      tickMat,
    };
  }

  _rebuild(guidance) {
    this.clear();
    const { runway: rwy, pattern, profile } = guidance;
    const gY = rwy.elevM;
    const tubeR = profile.isDrone ? 1.1 : profile.isVtol ? 2.4 : 5.2;
    const chevScale = profile.isDrone ? 8 : profile.isVtol ? 16 : 32;
    const chevStep = profile.isDrone ? 220 : profile.isVtol ? 520 : 1250;

    // 1. Glowing 3D Flight Tubes (Downwind cyan, Turn-3->4 & Base amber, Turn-4->5 amber, Final emerald)
    const legs = [
      { pts: pattern.downwindPts, col: LEG_COLORS.downwind, op: 0.78, chev: true },
      { pts: pattern.arcBasePts, col: LEG_COLORS.turn, op: 0.85, chev: false },
      { pts: pattern.basePts, col: LEG_COLORS.base, op: 0.82, chev: true },
      { pts: pattern.arcFinalPts, col: LEG_COLORS.turn, op: 0.88, chev: false },
      { pts: pattern.finalPts, col: LEG_COLORS.final, op: 0.9, chev: true },
    ];
    for (const lg of legs) {
      const tube = this._buildFlightTube(lg.pts, lg.col, tubeR, lg.op);
      if (tube) this.group.add(tube);
      if (lg.chev) {
        this.group.add(this._buildFlowChevrons(lg.pts, lg.col, chevScale, chevStep));
      }
    }

    // 2. Glideslope corridor boundary lines on Final (+/- 0.65° G/S beam visual)
    const finStart = pattern.points.pFinalIntercept;
    const finTd = pattern.points.pTouchdown;
    const finSpanM = pattern.finalRolloutBehindThresh + rwy.tdOffsetM;
    const errH = finSpanM * Math.tan(0.65 * DEG2RAD);
    const halfBeamW = Math.min(240, finSpanM * 0.03);
    for (const sideSign of [-1, 1]) {
      const pTop = new THREE.Vector3(
        finStart.x + rwy.right.x * halfBeamW * sideSign,
        finStart.y - errH * 0.5,
        finStart.z + rwy.right.z * halfBeamW * sideSign,
      );
      const pEnd = new THREE.Vector3(
        finTd.x + rwy.right.x * (rwy.widthM * 0.45) * sideSign,
        gY + 1.5,
        finTd.z + rwy.right.z * (rwy.widthM * 0.45) * sideSign,
      );
      this.group.add(this._buildDashedLineSegments([pTop, pEnd], LEG_COLORS.final, 150, 110, 0.36, 1));
    }

    // 3. Ground track projection lines & altitude drop-poles at key turning corners
    const allTrackPts = [
      ...pattern.downwindPts,
      ...pattern.arcBasePts,
      ...pattern.basePts,
      ...pattern.arcFinalPts,
      pattern.points.pThreshold,
      pattern.points.pTouchdown,
    ];
    this.group.add(this._buildGroundProjectionLine(allTrackPts, gY, 0x7dd3fc));

    this.group.add(this._buildDropPole(pattern.points.pAbeamThresh, gY, LEG_COLORS.downwind));
    this.group.add(this._buildDropPole(pattern.points.pTurnBaseStart, gY, LEG_COLORS.turn));
    this.group.add(this._buildDropPole(pattern.points.pTurnFinalStart, gY, LEG_COLORS.turn));
    this.group.add(this._buildDropPole(pattern.points.pFinalIntercept, gY, LEG_COLORS.final));

    // 4. Touchdown zone glowing aimpoint ring on runway surface
    const tdRingGeo = new THREE.RingGeometry(rwy.widthM * 0.35, rwy.widthM * 0.56, 28);
    tdRingGeo.rotateX(-Math.PI / 2);
    const tdRingMat = new THREE.MeshBasicMaterial({
      color: 0x4ade80,
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    });
    const tdRing = new THREE.Mesh(tdRingGeo, tdRingMat);
    tdRing.position.set(rwy.tdX, gY + 0.45, rwy.tdZ);
    tdRing.renderOrder = 2;
    this.group.add(tdRing);

    // 5. HITS 3D Sky Gates
    for (const gate of pattern.gates) {
      const built = this._buildSkyGate(gate);
      this.group.add(built.group);
      this._gateMeshes.push(built);
    }

    // 6. Dynamic Speed-Adaptive Turn-to-Final Lead Beacon Ring (moves along Base leg with live turn radius!)
    const ringRadius = profile.isDrone ? 22 : profile.isVtol ? 55 : 120;
    const leadGeo = new THREE.RingGeometry(ringRadius * 0.84, ringRadius, 32);
    const leadMat = new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    });
    const leadMesh = new THREE.Mesh(leadGeo, leadMat);
    leadMesh.rotation.order = 'YXZ';
    leadMesh.rotation.y = -pattern.baseHeading * DEG2RAD;
    leadMesh.renderOrder = 3;
    this.group.add(leadMesh);
    this._dynamicTurnFinalMarker = leadMesh;
  }

  update(dt, guidance) {
    if (!guidance || !guidance.show3DPath) {
      this.group.visible = false;
      return;
    }

    this.group.visible = true;
    this._time += dt;

    const sig = `${guidance.runway.key}_s${guidance.pattern.side}_o${Math.round(guidance.pattern.offset)}_f${Math.round(guidance.pattern.baseDistBehindThresh)}`;
    if (sig !== this._signature) {
      this._rebuild(guidance);
      this._signature = sig;
    }

    // Pulse & highlight the active next HITS gate; keep other upcoming gates clearly visible
    const pulse = 0.5 + 0.5 * Math.sin(this._time * 4.2);
    const activeIdx = guidance.activeGateIndex;

    for (let i = 0; i < this._gateMeshes.length; i++) {
      const item = this._gateMeshes[i];
      const isNext = i === activeIdx;
      const isPassed = i < activeIdx && guidance.phaseId !== 'entry';
      const isImmediateFollow = i === activeIdx + 1;

      if (isNext) {
        const col = LEG_COLORS.active;
        item.frameMat.color.setHex(col);
        item.ribbonMat.color.setHex(col);
        item.tickMat.color.setHex(col);
        item.frameMat.opacity = 0.88 + 0.12 * pulse;
        item.ribbonMat.opacity = 0.52 + 0.25 * pulse;
        item.tickMat.opacity = 1.0;
        const sc = 1.0 + 0.045 * pulse;
        item.group.scale.set(sc, sc, 1);
      } else {
        item.frameMat.color.setHex(item.baseColor);
        item.ribbonMat.color.setHex(item.baseColor);
        item.tickMat.color.setHex(item.baseColor);
        item.frameMat.opacity = isPassed ? 0.24 : isImmediateFollow ? 0.85 : 0.65;
        item.ribbonMat.opacity = isPassed ? 0.10 : isImmediateFollow ? 0.45 : 0.30;
        item.tickMat.opacity = isPassed ? 0.26 : 0.78;
        item.group.scale.set(1, 1, 1);
      }
    }

    // Update dynamic speed-adaptive Turn-to-Final lead ring along Base leg
    if (this._dynamicTurnFinalMarker) {
      const rwy = guidance.runway;
      const pattern = guidance.pattern;
      const showLead = guidance.phaseId === 'base' || guidance.phaseId === 'turn_base' || guidance.phaseId === 'turn_final';
      this._dynamicTurnFinalMarker.visible = showLead;
      if (showLead) {
        const leadLat = Math.min(Math.max(guidance.turnLeadDistM, 350), pattern.offset * 0.72);
        const s = pattern.baseDistBehindThresh;
        const x = rwy.threshX - rwy.dir.x * s + rwy.right.x * (leadLat * pattern.side);
        const z = rwy.threshZ - rwy.dir.z * s + rwy.right.z * (leadLat * pattern.side);
        const y = rwy.elevM + pattern.finalRolloutAltAgl + 55;
        this._dynamicTurnFinalMarker.position.set(x, y, z);
        this._dynamicTurnFinalMarker.material.opacity = 0.48 + 0.35 * pulse;
      }
    }
  }
}
