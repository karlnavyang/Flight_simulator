import tileIndexData from '../data/tile_index.json';
import {
  DEG2RAD,
  RAD2DEG,
  clamp,
  latLonToTileFloat,
  tileToLatLon,
  normalizeHeadingDeg,
} from '../world/geo.js';

export const MISSION_APPROACH_MODES = {
  final_ils: {
    id: 'final_ils',
    label: '1. 五边直飞 (ILS)',
    short: '五边直飞 ILS',
    desc: '正对目标跑道 3.0° 标准 ILS 下滑道，稳定进近并拉平接地。',
  },
  downwind_pattern: {
    id: 'downwind_pattern',
    label: '2. 三边起落',
    short: '三边起落',
    desc: '与目标跑道反向平行三边 → 三转四 → 四转五完整标准五边进近。',
  },
  radar_vector_30: {
    id: 'radar_vector_30',
    label: '3. 30°雷达切入',
    short: '30°雷达切入',
    desc: '民航标准 30° 侧向雷达引导截获航向道 LOC，随后从下方切入下滑道 G/S。',
  },
  base_entry: {
    id: 'base_entry',
    label: '4. 四边切入',
    short: '四边切入',
    desc: '沿垂直四边切入，按动态提前量完成四转五对准跑道中线与下滑道。',
  },
  crosswind_circling: {
    id: 'crosswind_circling',
    label: '5. 强侧风/盘旋换端',
    short: '强侧风·盘旋换端',
    desc: '18 kt 强侧风下过场左盘旋换至跑道反端，蟹形偏流修正着陆。',
  },
};

/** Great-circle distance (km) and initial true bearing (deg) between two lat/lon points. */
export function haversineKmAndBearing(lat1, lon1, lat2, lon2) {
  const R = 6371.0;
  const p1 = lat1 * DEG2RAD;
  const p2 = lat2 * DEG2RAD;
  const dp = (lat2 - lat1) * DEG2RAD;
  const dl = (lon2 - lon1) * DEG2RAD;
  const a =
    Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  const distKm = 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  const bearingDeg = normalizeHeadingDeg(Math.atan2(y, x) * RAD2DEG);
  return { distKm, bearingDeg };
}

/**
 * Interactive Flight Mission Planner (飞行任务制定) inside the ESC menu:
 * - Renders real offline ESRI satellite tiles (z=7/8/9/10 from terrain/satellite) on Canvas 2D
 * - Supports Pan (drag) & Zoom (wheel / +/- buttons)
 * - Mode switch: 转场飞行 (Transfer to target airport) vs 自由飞行 (Free Flight)
 * - Click map to freely place waypoints; click airport markers to pick destination (Transfer) or add as waypoint
 * - Displays full route legs, total distance, ETE, and live player position
 */
export class MissionPlannerUI {
  constructor(callbacks) {
    this.callbacks = callbacks;
    this.airports = [];
    this.departureAirport = null;
    this.playerLatLon = { lat: 40.077349, lon: 116.596702, headingDeg: 0 };
    this.cruiseSpeedKmh = 850;

    // Flight plan state
    this.mode = 'transfer'; // 'transfer' | 'free'
    this.destIcao = 'ZBAD';
    this.approachType = 'final_ils'; // One of the 5 professional approach modes
    this.waypoints = []; // [{ id, name, lat, lon, isAirport?, icao? }]
    this._wptSeq = 1;
    this.hasPendingChanges = false;
    this.hasConfiguredMission = false;

    // Interactive map camera (Web Mercator fractional coordinates at zoom = this.zoom)
    this.centerLat = 39.75;
    this.centerLon = 116.45;
    this.zoom = 8.4; // continuous zoom 6.0 .. 11.5
    this.minZoom = 6.0;
    this.maxZoom = 11.5;

    // Offline tile availability sets & image cache
    this.availableTiles = new Map();
    for (const [zStr, list] of Object.entries(tileIndexData)) {
      this.availableTiles.set(Number(zStr), new Set(list));
    }
    this.tileImages = new Map(); // "z/x/y" -> Image | 'loading' | 'err'

    // Pointer interaction state
    this._dragging = false;
    this._dragMoved = false;
    this._downX = 0;
    this._downY = 0;
    this._lastX = 0;
    this._lastY = 0;
    this._hoveredAirport = null;

    this._cacheElements();
    this._bindEvents();
  }

  _cacheElements() {
    this.canvas = document.getElementById('mission-map-canvas');
    this.ctx = this.canvas?.getContext('2d');
    this.elTooltip = document.getElementById('mission-map-tooltip');
    this.elDestRow = document.getElementById('mission-dest-row');
    this.elDestSelect = document.getElementById('mission-dest-select');
    this.elDepLabel = document.getElementById('mission-dep-label');
    this.elWaypointList = document.getElementById('mission-wpt-list');
    this.elSummaryDist = document.getElementById('mission-total-dist');
    this.elSummaryEte = document.getElementById('mission-total-ete');
    this.elSummaryCount = document.getElementById('mission-wpt-count');
    this.elHintBar = document.getElementById('mission-map-hint');
    this.elApproachDesc = document.getElementById('mission-approach-desc');
    this.elApplyBtn = document.getElementById('btn-mission-apply');
  }

  setLaunchMode(isLaunch) {
    if (this.elApplyBtn) {
      this.elApplyBtn.textContent = isLaunch ? '确认飞行任务并开始飞行' : '应用飞行任务并同步至导航';
    }
  }

  getMissionSummaryText() {
    const plan = this.getFlightPlan();
    const appShort = plan.approachMeta?.short || '五边直飞 ILS';
    const wptTxt = this.waypoints.length > 0 ? ` (${this.waypoints.length}路点)` : '';
    if (this.mode === 'transfer' && plan.destination) {
      const depCode = this.departureAirport?.icao || '---';
      return `转场 ${depCode}→${plan.destination.icao}${wptTxt} · ${appShort}`;
    }
    return `自由飞行${wptTxt} · ${appShort}`;
  }

  initData(airports, departureAirport, cruiseSpeedMs = 240) {
    this.airports = airports;
    this.departureAirport = departureAirport;
    this.cruiseSpeedKmh = Math.max(120, cruiseSpeedMs * 3.6);

    // Populate destination airport dropdown
    if (this.elDestSelect) {
      this.elDestSelect.innerHTML = '';
      for (const ap of this.airports) {
        const opt = document.createElement('option');
        opt.value = ap.icao;
        opt.textContent = `${ap.icao}${ap.iata ? '/' + ap.iata : ''} · ${ap.cnName} (${ap.province})`;
        this.elDestSelect.appendChild(opt);
      }
    }

    // Pick a sensible default transfer destination distinct from departure
    if (!this.destIcao || this.destIcao === departureAirport?.icao) {
      const alt = departureAirport?.icao === 'ZBAD' ? 'ZBAA' : 'ZBAD';
      this.destIcao = this.airports.some((a) => a.icao === alt) ? alt : this.airports[1]?.icao || this.airports[0]?.icao;
    }
    if (this.elDestSelect) this.elDestSelect.value = this.destIcao;
    this._syncUi();
    this.centerOnRoute();
  }

  setDepartureAirport(airport, cruiseSpeedMs) {
    this.departureAirport = airport;
    if (cruiseSpeedMs) this.cruiseSpeedKmh = Math.max(120, cruiseSpeedMs * 3.6);
    if (this.mode === 'transfer' && this.destIcao === airport?.icao) {
      const alt = airport.icao === 'ZBAD' ? 'ZBAA' : 'ZBAD';
      this.destIcao = this.airports.some((a) => a.icao === alt) ? alt : this.airports[0]?.icao;
      if (this.elDestSelect) this.elDestSelect.value = this.destIcao;
    }
    this._syncUi();
    this.render();
  }

  updatePlayerPosition(lat, lon, headingDeg) {
    this.playerLatLon = { lat, lon, headingDeg };
  }

  /** Two-way sync when a flight plan is changed outside the ESC menu (e.g., Direct-To from enlarged Map/ND). */
  syncFromFlightPlan(plan) {
    if (!plan) return;
    this.mode = plan.mode === 'free' ? 'free' : 'transfer';
    if (plan.destination?.icao) {
      this.destIcao = plan.destination.icao;
      if (this.elDestSelect) this.elDestSelect.value = this.destIcao;
    }
    if (plan.approachType && MISSION_APPROACH_MODES[plan.approachType]) {
      this.approachType = plan.approachType;
    }
    this.waypoints = (plan.waypoints || []).map((w) => ({ ...w }));
    this._wptSeq = this.waypoints.length + 1;
    this.hasPendingChanges = false;
    this.hasConfiguredMission = Boolean(plan.legs && plan.legs.length > 0);
    this._syncUi();
    this.render();
  }

  setApproachType(approachType) {
    if (!MISSION_APPROACH_MODES[approachType]) return;
    this.approachType = approachType;
    this._syncUi();
    this.render();
  }

  markApplied() {
    this.hasPendingChanges = false;
    this.hasConfiguredMission = true;
  }

  /** Resize canvas cleanly whenever the mission tab becomes visible. */
  onTabShown() {
    if (!this.canvas) return;
    const rect = this.canvas.parentElement.getBoundingClientRect();
    const w = Math.max(460, Math.round(rect.width));
    const h = Math.max(360, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.viewW = w;
    this.viewH = h;
    this.render();
  }

  /** Returns the current structured flight plan for the simulator & ND. */
  getFlightPlan() {
    const destAirport =
      this.mode === 'transfer'
        ? this.airports.find((a) => a.icao === this.destIcao) || null
        : null;

    const legs = [];
    for (const w of this.waypoints) {
      legs.push({
        id: w.id,
        name: w.name,
        lat: w.lat,
        lon: w.lon,
        isAirport: Boolean(w.isAirport),
        icao: w.icao || null,
      });
    }
    if (destAirport) {
      legs.push({
        id: `DEST_${destAirport.icao}`,
        name: `${destAirport.icao} ${destAirport.cnName}`,
        shortName: destAirport.icao,
        lat: destAirport.lat,
        lon: destAirport.lon,
        isAirport: true,
        isDestination: true,
        icao: destAirport.icao,
      });
    }

    const approachMeta = MISSION_APPROACH_MODES[this.approachType] || MISSION_APPROACH_MODES.final_ils;

    return {
      mode: this.mode,
      approachType: approachMeta.id,
      approachMeta,
      departure: this.departureAirport,
      destination: destAirport,
      waypoints: this.waypoints.map((w) => ({ ...w })),
      legs,
    };
  }

  centerOnRoute() {
    const pts = [];
    if (this.departureAirport) pts.push({ lat: this.departureAirport.lat, lon: this.departureAirport.lon });
    for (const w of this.waypoints) pts.push({ lat: w.lat, lon: w.lon });
    if (this.mode === 'transfer') {
      const dest = this.airports.find((a) => a.icao === this.destIcao);
      if (dest) pts.push({ lat: dest.lat, lon: dest.lon });
    }
    if (pts.length === 0) {
      this.centerLat = 39.85;
      this.centerLon = 116.45;
      this.zoom = 8.4;
    } else if (pts.length === 1) {
      this.centerLat = pts[0].lat;
      this.centerLon = pts[0].lon;
      this.zoom = 9.0;
    } else {
      let minLat = 90, maxLat = -90, minLon = 180, maxLon = -180;
      for (const p of pts) {
        minLat = Math.min(minLat, p.lat);
        maxLat = Math.max(maxLat, p.lat);
        minLon = Math.min(minLon, p.lon);
        maxLon = Math.max(maxLon, p.lon);
      }
      this.centerLat = (minLat + maxLat) * 0.5;
      this.centerLon = (minLon + maxLon) * 0.5;
      const spanDeg = Math.max(maxLat - minLat, maxLon - minLon, 0.35);
      this.zoom = clamp(8.8 - Math.log2(spanDeg * 1.45), this.minZoom, 10.4);
    }
    this.render();
  }

  _bindEvents() {
    // Mode buttons: 转场飞行 vs 自由飞行
    document.querySelectorAll('[data-mission-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.mode = btn.dataset.missionMode;
        this.hasPendingChanges = true;
        this._syncUi();
        this.render();
      });
    });

    // Destination airport dropdown
    this.elDestSelect?.addEventListener('change', (e) => {
      this.destIcao = e.target.value;
      this.hasPendingChanges = true;
      this._syncUi();
      this.render();
    });

    // 5 Professional Approach & Landing Mode selector
    document.querySelectorAll('[data-mission-approach]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextType = btn.dataset.missionApproach;
        if (!MISSION_APPROACH_MODES[nextType]) return;
        this.approachType = nextType;
        this.hasPendingChanges = true;
        this._syncUi();
        this.render();
        this.callbacks.onApproachTypeChange?.(this.approachType);
      });
    });

    // Map zoom & center controls
    document.getElementById('mission-zoom-in')?.addEventListener('click', () => {
      this.zoom = clamp(this.zoom + 0.65, this.minZoom, this.maxZoom);
      this.render();
    });
    document.getElementById('mission-zoom-out')?.addEventListener('click', () => {
      this.zoom = clamp(this.zoom - 0.65, this.minZoom, this.maxZoom);
      this.render();
    });
    document.getElementById('mission-center-btn')?.addEventListener('click', () => {
      this.centerOnRoute();
    });

    // Waypoint editing buttons
    document.getElementById('mission-undo-wpt')?.addEventListener('click', () => {
      this.waypoints.pop();
      this.hasPendingChanges = true;
      this._syncUi();
      this.render();
    });
    document.getElementById('mission-clear-wpt')?.addEventListener('click', () => {
      this.waypoints = [];
      this._wptSeq = 1;
      this.hasPendingChanges = true;
      this._syncUi();
      this.render();
    });

    // Apply Flight Plan button
    document.getElementById('btn-mission-apply')?.addEventListener('click', () => {
      this.markApplied();
      this.callbacks.onApplyMission(this.getFlightPlan());
    });

    // Interactive Canvas Pan / Zoom / Click-to-Add-Waypoint / Click-Airport
    if (!this.canvas) return;

    this.canvas.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      this._dragging = true;
      this._dragMoved = false;
      this._downX = e.clientX;
      this._downY = e.clientY;
      this._lastX = e.clientX;
      this._lastY = e.clientY;
    });

    window.addEventListener('mousemove', (e) => {
      if (!this.viewW) return;
      const rect = this.canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;

      if (this._dragging) {
        const dx = e.clientX - this._lastX;
        const dy = e.clientY - this._lastY;
        this._lastX = e.clientX;
        this._lastY = e.clientY;
        if (Math.hypot(e.clientX - this._downX, e.clientY - this._downY) > 5) {
          this._dragMoved = true;
        }
        // Convert pixel delta to Web Mercator tile delta at current continuous zoom
        const scalePx = 256 * Math.pow(2, this.zoom - Math.floor(this.zoom));
        const tileZ = Math.floor(this.zoom);
        const cTile = latLonToTileFloat(this.centerLat, this.centerLon, tileZ);
        const nextTileX = cTile.x - dx / scalePx;
        const nextTileY = cTile.y - dy / scalePx;
        const ll = tileToLatLon(nextTileX, nextTileY, tileZ);
        this.centerLat = clamp(ll.lat, -70.0, 75.0);
        this.centerLon = clamp(ll.lon, -175.0, 175.0);
        this.render();
        return;
      }

      // Hover airport detection for tooltip
      if (mx >= 0 && mx <= this.viewW && my >= 0 && my <= this.viewH) {
        const hit = this._hitTestAirport(mx, my, 13);
        this._hoveredAirport = hit;
        this.canvas.style.cursor = hit ? 'pointer' : 'crosshair';
        if (hit && this.elTooltip) {
          const from = this.departureAirport || this.playerLatLon;
          const info = haversineKmAndBearing(from.lat, from.lon, hit.lat, hit.lon);
          this.elTooltip.style.display = 'block';
          this.elTooltip.style.left = `${Math.min(this.viewW - 180, mx + 14)}px`;
          this.elTooltip.style.top = `${Math.max(8, my - 12)}px`;
          this.elTooltip.innerHTML = `
            <div class="tt-title">${hit.icao}${hit.iata ? '/' + hit.iata : ''} · ${hit.cnName}</div>
            <div class="tt-sub">${hit.province} · ${hit.runways.length}跑道 · 距起点 ${info.distKm.toFixed(1)}km (${String(Math.round(info.bearingDeg)).padStart(3, '0')}°)</div>
            <div class="tt-action">${this.mode === 'transfer' ? '点击设为转场目标机场' : '点击添加为航路点'}</div>
          `;
        } else if (this.elTooltip) {
          this.elTooltip.style.display = 'none';
        }
        this.render();
      } else if (this.elTooltip) {
        this.elTooltip.style.display = 'none';
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (!this._dragging) return;
      this._dragging = false;
      if (this._dragMoved) return;

      const rect = this.canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      if (mx < 0 || mx > this.viewW || my < 0 || my > this.viewH) return;

      // Did user click an airport?
      const hitAp = this._hitTestAirport(mx, my, 13);
      if (hitAp) {
        if (this.mode === 'transfer') {
          if (hitAp.icao !== this.departureAirport?.icao) {
            this.destIcao = hitAp.icao;
            this.hasPendingChanges = true;
            if (this.elDestSelect) this.elDestSelect.value = this.destIcao;
            this._syncUi();
            this.render();
          }
          return;
        } else {
          // Free flight mode: clicking an airport adds it as a named waypoint
          this.waypoints.push({
            id: `WPT_${Date.now()}_${this._wptSeq}`,
            name: `${hitAp.icao} ${hitAp.cnName}`,
            shortName: hitAp.icao,
            lat: hitAp.lat,
            lon: hitAp.lon,
            isAirport: true,
            icao: hitAp.icao,
          });
          this._wptSeq++;
          this.hasPendingChanges = true;
          this._syncUi();
          this.render();
          return;
        }
      }

      // Otherwise add a free custom waypoint at clicked map coordinates!
      const { lat, lon } = this._screenToLatLon(mx, my);
      const num = this._wptSeq++;
      this.waypoints.push({
        id: `WPT_${Date.now()}_${num}`,
        name: `WPT${num}`,
        shortName: `WPT${num}`,
        lat,
        lon,
        isAirport: false,
      });
      this.hasPendingChanges = true;
      this._syncUi();
      this.render();
    });

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const delta = e.deltaY > 0 ? -0.45 : 0.45;
        this.zoom = clamp(this.zoom + delta, this.minZoom, this.maxZoom);
        this.render();
      },
      { passive: false },
    );
  }

  _latLonToScreen(lat, lon) {
    const tileZ = Math.floor(this.zoom);
    const tilePx = 256 * Math.pow(2, this.zoom - tileZ);
    const c = latLonToTileFloat(this.centerLat, this.centerLon, tileZ);
    const p = latLonToTileFloat(lat, lon, tileZ);
    return {
      x: this.viewW * 0.5 + (p.x - c.x) * tilePx,
      y: this.viewH * 0.5 + (p.y - c.y) * tilePx,
    };
  }

  _screenToLatLon(sx, sy) {
    const tileZ = Math.floor(this.zoom);
    const tilePx = 256 * Math.pow(2, this.zoom - tileZ);
    const c = latLonToTileFloat(this.centerLat, this.centerLon, tileZ);
    const tx = c.x + (sx - this.viewW * 0.5) / tilePx;
    const ty = c.y + (sy - this.viewH * 0.5) / tilePx;
    return tileToLatLon(tx, ty, tileZ);
  }

  _hitTestAirport(mx, my, radiusPx) {
    let best = null;
    let bestD = radiusPx;
    for (const ap of this.airports) {
      const s = this._latLonToScreen(ap.lat, ap.lon);
      const d = Math.hypot(s.x - mx, s.y - my);
      if (d < bestD) {
        bestD = d;
        best = ap;
      }
    }
    return best;
  }

  _getTileImage(z, x, y) {
    const key = `${z}/${x}/${y}`;
    const cached = this.tileImages.get(key);
    if (cached && cached !== 'loading' && cached !== 'err') return cached;
    if (cached === 'loading' || cached === 'err') return null;

    const set = this.availableTiles.get(z);
    if (!set || !set.has(`${x}/${y}`)) return null;

    this.tileImages.set(key, 'loading');
    const img = new Image();
    img.onload = () => {
      this.tileImages.set(key, img);
      this.render();
    };
    img.onerror = () => {
      this.tileImages.set(key, 'err');
    };
    img.src = `./terrain/satellite/${z}/${x}/${y}.jpg`;
    return null;
  }

  _syncUi() {
    document.querySelectorAll('[data-mission-mode]').forEach((b) =>
      b.classList.toggle('active', b.dataset.missionMode === this.mode),
    );
    document.querySelectorAll('[data-mission-approach]').forEach((b) =>
      b.classList.toggle('active', b.dataset.missionApproach === this.approachType),
    );
    const appMeta = MISSION_APPROACH_MODES[this.approachType] || MISSION_APPROACH_MODES.final_ils;
    if (this.elApproachDesc) {
      this.elApproachDesc.textContent = appMeta.desc;
    }
    if (this.elDestRow) {
      this.elDestRow.style.display = this.mode === 'transfer' ? 'flex' : 'none';
    }
    if (this.elDepLabel && this.departureAirport) {
      this.elDepLabel.textContent = `${this.departureAirport.icao} ${this.departureAirport.cnName}`;
    }
    if (this.elHintBar) {
      this.elHintBar.textContent =
        this.mode === 'transfer'
          ? '转场模式：点击地图机场设为目标，点击任意空域自由添加中继路点，拖拽平移/滚轮缩放'
          : '自由飞行：点击地图任意位置或机场自由布设路点，拖拽平移/滚轮缩放';
    }

    // Build ordered legs summary & waypoint list UI
    const plan = this.getFlightPlan();
    let totalKm = 0;
    let prev = this.departureAirport || this.playerLatLon;

    if (this.elWaypointList) {
      this.elWaypointList.innerHTML = '';

      // Departure row
      if (this.departureAirport) {
        const depEl = document.createElement('div');
        depEl.className = 'wpt-row wpt-dep';
        depEl.innerHTML = `
          <span class="wpt-badge badge-dep">起飞</span>
          <div class="wpt-info">
            <div class="wpt-name">${this.departureAirport.icao} ${this.departureAirport.cnName}</div>
            <div class="wpt-coords">${this.departureAirport.lat.toFixed(3)}°N, ${this.departureAirport.lon.toFixed(3)}°E</div>
          </div>
        `;
        this.elWaypointList.appendChild(depEl);
      }

      // Custom waypoints
      this.waypoints.forEach((w, idx) => {
        const leg = haversineKmAndBearing(prev.lat, prev.lon, w.lat, w.lon);
        totalKm += leg.distKm;
        prev = w;

        const row = document.createElement('div');
        row.className = 'wpt-row';
        row.innerHTML = `
          <span class="wpt-badge badge-wpt">${idx + 1}</span>
          <div class="wpt-info">
            <div class="wpt-name">${w.name}</div>
            <div class="wpt-coords">${leg.distKm.toFixed(1)}km · ${String(Math.round(leg.bearingDeg)).padStart(3, '0')}° · ${w.lat.toFixed(2)}°N ${w.lon.toFixed(2)}°E</div>
          </div>
          <div class="wpt-actions">
            <button type="button" class="wpt-act-btn" data-wpt-move="-1" title="上移">↑</button>
            <button type="button" class="wpt-act-btn" data-wpt-move="1" title="下移">↓</button>
            <button type="button" class="wpt-act-btn wpt-del" data-wpt-del="1" title="删除">×</button>
          </div>
        `;
        row.querySelector('[data-wpt-move="-1"]')?.addEventListener('click', () => {
          if (idx > 0) {
            [this.waypoints[idx - 1], this.waypoints[idx]] = [this.waypoints[idx], this.waypoints[idx - 1]];
            this.hasPendingChanges = true;
            this._syncUi();
            this.render();
          }
        });
        row.querySelector('[data-wpt-move="1"]')?.addEventListener('click', () => {
          if (idx < this.waypoints.length - 1) {
            [this.waypoints[idx + 1], this.waypoints[idx]] = [this.waypoints[idx], this.waypoints[idx + 1]];
            this.hasPendingChanges = true;
            this._syncUi();
            this.render();
          }
        });
        row.querySelector('[data-wpt-del]')?.addEventListener('click', () => {
          this.waypoints.splice(idx, 1);
          this.hasPendingChanges = true;
          this._syncUi();
          this.render();
        });
        this.elWaypointList.appendChild(row);
      });

      // Destination row (Transfer mode)
      if (plan.destination) {
        const leg = haversineKmAndBearing(prev.lat, prev.lon, plan.destination.lat, plan.destination.lon);
        totalKm += leg.distKm;

        const destEl = document.createElement('div');
        destEl.className = 'wpt-row wpt-dest';
        destEl.innerHTML = `
          <span class="wpt-badge badge-dest">目标</span>
          <div class="wpt-info">
            <div class="wpt-name">${plan.destination.icao} ${plan.destination.cnName}</div>
            <div class="wpt-coords">${leg.distKm.toFixed(1)}km · ${String(Math.round(leg.bearingDeg)).padStart(3, '0')}° · 进近: ${appMeta.short}</div>
          </div>
        `;
        this.elWaypointList.appendChild(destEl);
      } else if (this.waypoints.length === 0) {
        const emptyEl = document.createElement('div');
        emptyEl.className = 'wpt-empty';
        emptyEl.textContent = '尚未设置自定义路点，点击左侧卫星地图即可自由添加航路点';
        this.elWaypointList.appendChild(emptyEl);
      }
    }

    if (this.elSummaryDist) {
      const nm = totalKm * 0.539957;
      this.elSummaryDist.textContent = `${totalKm.toFixed(1)} km (${Math.round(nm)} NM)`;
    }
    if (this.elSummaryEte) {
      const mins = Math.round((totalKm / this.cruiseSpeedKmh) * 60);
      this.elSummaryEte.textContent = totalKm > 0.5 ? `约 ${Math.max(1, mins)} 分钟` : '--';
    }
    if (this.elSummaryCount) {
      this.elSummaryCount.textContent = `${this.waypoints.length} 个自定义路点`;
    }
    this.callbacks.onMissionChange?.(this.getMissionSummaryText());
  }

  render() {
    if (!this.ctx || !this.viewW || !this.viewH) return;
    const ctx = this.ctx;
    const w = this.viewW;
    const h = this.viewH;

    // Dark maritime/aviation map backdrop
    ctx.fillStyle = '#091524';
    ctx.fillRect(0, 0, w, h);

    // 1. Draw offline ESRI Satellite Tiles covering current viewport
    const tileZ = clamp(Math.floor(this.zoom), 6, 10);
    const tilePx = 256 * Math.pow(2, this.zoom - tileZ);
    const c = latLonToTileFloat(this.centerLat, this.centerLon, tileZ);

    const halfTilesX = Math.ceil(w / (2 * tilePx)) + 1;
    const halfTilesY = Math.ceil(h / (2 * tilePx)) + 1;
    const minTx = Math.floor(c.x) - halfTilesX;
    const maxTx = Math.floor(c.x) + halfTilesX;
    const minTy = Math.floor(c.y) - halfTilesY;
    const maxTy = Math.floor(c.y) + halfTilesY;

    for (let tx = minTx; tx <= maxTx; tx++) {
      for (let ty = minTy; ty <= maxTy; ty++) {
        const img = this._getTileImage(tileZ, tx, ty);
        const dx = w * 0.5 + (tx - c.x) * tilePx;
        const dy = h * 0.5 + (ty - c.y) * tilePx;
        if (img) {
          ctx.drawImage(img, dx, dy, tilePx + 0.8, tilePx + 0.8);
        }
      }
    }

    // Subtle dark aviation chart tint over satellite imagery for crisp neon vector readability
    ctx.fillStyle = 'rgba(6, 14, 26, 0.42)';
    ctx.fillRect(0, 0, w, h);

    // 2. Subtle Lat/Lon Graticule Grid
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
    ctx.lineWidth = 1;
    ctx.font = '9.5px Consolas, monospace';
    ctx.fillStyle = 'rgba(148, 163, 184, 0.55)';
    for (let lat = 36; lat <= 43; lat += 1) {
      const p1 = this._latLonToScreen(lat, 112);
      const p2 = this._latLonToScreen(lat, 121);
      if (p1.y < -10 || p1.y > h + 10) continue;
      ctx.beginPath();
      ctx.moveTo(0, p1.y);
      ctx.lineTo(w, p2.y);
      ctx.stroke();
      ctx.fillText(`${lat}°N`, 6, p1.y - 3);
    }
    for (let lon = 113; lon <= 120; lon += 1) {
      const p1 = this._latLonToScreen(43, lon);
      if (p1.x < -10 || p1.x > w + 10) continue;
      ctx.beginPath();
      ctx.moveTo(p1.x, 0);
      ctx.lineTo(p1.x, h);
      ctx.stroke();
      ctx.fillText(`${lon}°E`, p1.x + 3, h - 6);
    }

    // 3. Draw Flight Plan Route Line (Departure -> Waypoints -> Destination)
    const plan = this.getFlightPlan();
    const routePts = [];
    if (this.departureAirport) {
      routePts.push({ lat: this.departureAirport.lat, lon: this.departureAirport.lon, label: this.departureAirport.icao, kind: 'dep' });
    }
    for (const wp of this.waypoints) {
      routePts.push({ lat: wp.lat, lon: wp.lon, label: wp.shortName || wp.name, kind: 'wpt' });
    }
    if (plan.destination) {
      routePts.push({ lat: plan.destination.lat, lon: plan.destination.lon, label: plan.destination.icao, kind: 'dest' });
    }

    if (routePts.length >= 2) {
      // Soft magenta glow underlay
      ctx.save();
      ctx.strokeStyle = 'rgba(232, 121, 249, 0.35)';
      ctx.lineWidth = 6;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      routePts.forEach((p, idx) => {
        const s = this._latLonToScreen(p.lat, p.lon);
        if (idx === 0) ctx.moveTo(s.x, s.y);
        else ctx.lineTo(s.x, s.y);
      });
      ctx.stroke();

      // Crisp magenta flight plan line
      ctx.strokeStyle = '#e879f9';
      ctx.lineWidth = 2.4;
      ctx.stroke();
      ctx.restore();

      // Leg distance & bearing tags at midpoints
      ctx.font = 'bold 10px Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let i = 0; i < routePts.length - 1; i++) {
        const a = routePts[i];
        const b = routePts[i + 1];
        const sa = this._latLonToScreen(a.lat, a.lon);
        const sb = this._latLonToScreen(b.lat, b.lon);
        if (Math.hypot(sb.x - sa.x, sb.y - sa.y) < 55) continue;
        const midX = (sa.x + sb.x) * 0.5;
        const midY = (sa.y + sb.y) * 0.5;
        const leg = haversineKmAndBearing(a.lat, a.lon, b.lat, b.lon);
        const tag = `${leg.distKm.toFixed(0)}km · ${String(Math.round(leg.bearingDeg)).padStart(3, '0')}°`;
        const tw = ctx.measureText(tag).width + 10;
        ctx.fillStyle = 'rgba(15, 23, 42, 0.84)';
        ctx.fillRect(midX - tw * 0.5, midY - 8, tw, 16);
        ctx.strokeStyle = 'rgba(232, 121, 249, 0.5)';
        ctx.lineWidth = 1;
        ctx.strokeRect(midX - tw * 0.5, midY - 8, tw, 16);
        ctx.fillStyle = '#f5d0fe';
        ctx.fillText(tag, midX, midY);
      }
    }

    // 4. Draw Beijing & Hebei Airports
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (const ap of this.airports) {
      const s = this._latLonToScreen(ap.lat, ap.lon);
      if (s.x < -30 || s.x > w + 30 || s.y < -30 || s.y > h + 30) continue;

      const isDep = ap.icao === this.departureAirport?.icao;
      const isDest = this.mode === 'transfer' && ap.icao === this.destIcao;
      const isHovered = this._hoveredAirport?.icao === ap.icao;
      const isMajor = ap.featured || ap.type === 'large_airport';

      // Hide minor strips when very zoomed out unless hovered/selected
      if (!isMajor && !isDep && !isDest && !isHovered && this.zoom < 8.6) continue;

      const col = isDep ? '#4ade80' : isDest ? '#facc15' : '#38bdf8';
      const r = isDep || isDest || isHovered ? 6 : isMajor ? 4.5 : 3;

      if (isDep || isDest || isHovered) {
        ctx.beginPath();
        ctx.arc(s.x, s.y, r + 5, 0, Math.PI * 2);
        ctx.fillStyle = isDep ? 'rgba(74, 222, 128, 0.25)' : isDest ? 'rgba(250, 204, 21, 0.28)' : 'rgba(56, 189, 248, 0.25)';
        ctx.fill();
      }

      ctx.beginPath();
      ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
      ctx.fillStyle = '#07111e';
      ctx.fill();
      ctx.strokeStyle = col;
      ctx.lineWidth = isDep || isDest ? 2.2 : 1.5;
      ctx.stroke();

      // Label major/active airports cleanly
      if (isDep || isDest || isHovered || (isMajor && this.zoom >= 7.6) || this.zoom >= 9.3) {
        ctx.font = isDep || isDest ? 'bold 11px Consolas, "PingFang SC", sans-serif' : '10px Consolas, "PingFang SC", sans-serif';
        const shortCn = ap.cnName.replace(/国际机场|机场/g, '');
        const label = isDep
          ? `起 ${ap.icao} ${shortCn}`
          : isDest
            ? `终 ${ap.icao} ${shortCn}`
            : `${ap.icao} ${shortCn}`;
        ctx.fillStyle = 'rgba(7, 13, 24, 0.78)';
        const lw = ctx.measureText(label).width + 8;
        ctx.fillRect(s.x + r + 4, s.y - 8, lw, 16);
        ctx.fillStyle = col;
        ctx.fillText(label, s.x + r + 8, s.y);
      }
    }

    // 5. Draw Custom Waypoints (Diamonds)
    this.waypoints.forEach((wp, idx) => {
      const s = this._latLonToScreen(wp.lat, wp.lon);
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.fillStyle = '#e879f9';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, -6.5);
      ctx.lineTo(6.5, 0);
      ctx.lineTo(0, 6.5);
      ctx.lineTo(-6.5, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.font = 'bold 10px Consolas, monospace';
      ctx.fillStyle = '#fdf4ff';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${idx + 1}:${wp.shortName || wp.name}`, 9, 0);
      ctx.restore();
    });

    // 6. Draw Live Player Aircraft Icon on Map
    if (this.playerLatLon) {
      const ps = this._latLonToScreen(this.playerLatLon.lat, this.playerLatLon.lon);
      ctx.save();
      ctx.translate(ps.x, ps.y);
      ctx.rotate(this.playerLatLon.headingDeg * DEG2RAD);
      ctx.strokeStyle = '#facc15';
      ctx.fillStyle = '#facc15';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, -8);
      ctx.lineTo(0, 7);
      ctx.moveTo(-7, 0);
      ctx.lineTo(7, 0);
      ctx.moveTo(-3.5, 6);
      ctx.lineTo(3.5, 6);
      ctx.stroke();
      ctx.restore();
    }
  }
}
