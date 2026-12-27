import tileIndexData from '../data/tile_index.json';
import {
  DEG2RAD,
  M_TO_FT,
  RAD2DEG,
  clamp,
  latLonToTileFloat,
  tileToLatLon,
  normalizeHeadingDeg,
} from '../world/geo.js';
import { RouteProfileEngine } from '../guidance/RouteProfileEngine.js';

const ONLINE_ESRI_SAT_URL = (z, x, y) =>
  `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;

function formatLatLon(lat, lon, decimals = 3, sep = ', ') {
  const latTag = `${Math.abs(lat).toFixed(decimals)}°${lat >= 0 ? 'N' : 'S'}`;
  const lonTag = `${Math.abs(lon).toFixed(decimals)}°${lon >= 0 ? 'E' : 'W'}`;
  return `${latTag}${sep}${lonTag}`;
}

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
    this.aircraftSpec = null;
    this.playerLatLon = { lat: 40.077349, lon: 116.596702, headingDeg: 0 };
    this.cruiseSpeedKmh = 850;

    // Terrain & auto-planned vertical/speed profile state
    this.profileEngine = new RouteProfileEngine();
    this.autoProfile = null;
    this._profileReqSeq = 0;
    this._profileSignature = '';
    this._hoverProfileSample = null;
    this.profileW = 0;
    this.profileH = 0;

    // Flight plan state (empty by default on initial load)
    this.mode = 'transfer'; // 'transfer' | 'free'
    this.destIcao = '';
    this.approachType = 'final_ils'; // One of the 5 professional approach modes
    this.waypoints = []; // [{ id, name, lat, lon, isAirport?, icao? }]
    this._wptSeq = 1;
    this.hasPendingChanges = false;
    this.hasConfiguredMission = false;

    // Interactive map camera (Web Mercator fractional coordinates at zoom = this.zoom)
    this.centerLat = 39.75;
    this.centerLon = 116.45;
    this.zoom = 8.4; // continuous zoom 1.8 .. 12.5 (world overview to runway detail)
    this.minZoom = 1.8;
    this.maxZoom = 12.5;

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
    this.elZoomVal = document.getElementById('mission-zoom-val');

    // Bottom vertical terrain + planned altitude & speed profile chart elements
    this.elProfilePanel = document.getElementById('mission-profile-panel');
    this.profileCanvas = document.getElementById('mission-profile-canvas');
    this.profileCtx = this.profileCanvas?.getContext('2d');
    this.elProfileTooltip = document.getElementById('mission-profile-tooltip');
    this.elProfileStatus = document.getElementById('mp-status-badge');
    this.elKpiTerrain = document.getElementById('mp-kpi-terrain');
    this.elKpiMsa = document.getElementById('mp-kpi-msa');
    this.elKpiCruise = document.getElementById('mp-kpi-cruise');
    this.elKpiTcTd = document.getElementById('mp-kpi-tctd');
  }

  _syncZoomDisplay() {
    if (this.elZoomVal) {
      this.elZoomVal.textContent = `Z${this.zoom.toFixed(1)}`;
    }
  }

  hasMission() {
    const hasDest = this.mode === 'transfer' && Boolean(this.destIcao);
    return hasDest || this.waypoints.length > 0;
  }

  setLaunchMode(isLaunch) {
    if (this.elApplyBtn) {
      this.elApplyBtn.textContent = isLaunch ? '确认飞行任务并开始飞行' : '应用飞行任务并同步至导航';
    }
  }

  getMissionSummaryText() {
    if (!this.hasMission()) {
      return '无飞行任务';
    }
    const plan = this.getFlightPlan();
    const appShort = plan.approachMeta?.short || '五边直飞 ILS';
    const wptTxt = this.waypoints.length > 0 ? ` (${this.waypoints.length}路点)` : '';
    if (this.mode === 'transfer' && plan.destination) {
      const depCode = this.departureAirport?.icao || '---';
      return `转场 ${depCode}→${plan.destination.icao}${wptTxt} · ${appShort}`;
    }
    return `自由航线${wptTxt} · ${appShort}`;
  }

  initData(airports, departureAirport, specOrSpeed = 240) {
    this.airports = airports;
    this.departureAirport = departureAirport;
    if (specOrSpeed && typeof specOrSpeed === 'object') {
      this.aircraftSpec = specOrSpeed;
      const spdMs = specOrSpeed?.physics?.cruiseSpeedMs || 240;
      this.cruiseSpeedKmh = Math.max(120, spdMs * 3.6);
    } else {
      this.cruiseSpeedKmh = Math.max(120, (specOrSpeed || 240) * 3.6);
    }

    if (departureAirport) {
      this.playerLatLon = {
        lat: departureAirport.lat,
        lon: departureAirport.lon,
        headingDeg: departureAirport.runways?.[0]?.headingDeg || 0,
      };
    }

    // Populate destination airport dropdown with explicit empty default option
    if (this.elDestSelect) {
      this.elDestSelect.innerHTML = '';
      const emptyOpt = document.createElement('option');
      emptyOpt.value = '';
      emptyOpt.textContent = '-- 未选择目标机场（任务为空） --';
      this.elDestSelect.appendChild(emptyOpt);

      for (const ap of this.airports) {
        const opt = document.createElement('option');
        opt.value = ap.icao;
        opt.textContent = `${ap.icao}${ap.iata ? '/' + ap.iata : ''} · ${ap.cnName} (${ap.province})`;
        this.elDestSelect.appendChild(opt);
      }
    }

    // Keep flight mission empty by default (no pre-populated destination airport)
    if (this.destIcao && (this.destIcao === departureAirport?.icao || !this.airports.some((a) => a.icao === this.destIcao))) {
      this.destIcao = '';
    }
    if (this.elDestSelect) this.elDestSelect.value = this.destIcao;
    this._syncUi();
    this.centerOnPlayer(8.4);
  }

  setAircraftSpec(spec) {
    if (!spec) return;
    this.aircraftSpec = spec;
    if (spec?.physics?.cruiseSpeedMs) {
      this.cruiseSpeedKmh = Math.max(120, spec.physics.cruiseSpeedMs * 3.6);
    }
    if (this.autoProfile?.staticProfile) {
      this.autoProfile = this.profileEngine.buildAutoFlightProfile(this.autoProfile.staticProfile, this.aircraftSpec);
      this._updateProfileKpis();
      this._renderWaypointRowsOnly();
      this._renderProfileChart();
    } else if (this.hasMission()) {
      this._scheduleProfileUpdate(true);
    }
  }

  setDepartureAirport(airport, specOrSpeed) {
    this.departureAirport = airport;
    if (specOrSpeed && typeof specOrSpeed === 'object') {
      this.aircraftSpec = specOrSpeed;
      if (specOrSpeed?.physics?.cruiseSpeedMs) {
        this.cruiseSpeedKmh = Math.max(120, specOrSpeed.physics.cruiseSpeedMs * 3.6);
      }
    } else if (specOrSpeed) {
      this.cruiseSpeedKmh = Math.max(120, specOrSpeed * 3.6);
    }
    if (this.destIcao && this.destIcao === airport?.icao) {
      this.destIcao = '';
      if (this.elDestSelect) this.elDestSelect.value = '';
    }
    this._syncUi();
    this.render();
  }

  updatePlayerPosition(lat, lon, headingDeg) {
    this.playerLatLon = { lat, lon, headingDeg };
  }

  /** Two-way sync when a flight plan is changed outside the ESC menu (e.g., Direct-To from enlarged Map/ND). */
  syncFromFlightPlan(plan) {
    if (!plan || (!plan.destination && !(plan.waypoints && plan.waypoints.length > 0))) {
      this.destIcao = '';
      if (this.elDestSelect) this.elDestSelect.value = '';
      this.waypoints = [];
      this._wptSeq = 1;
      this.hasPendingChanges = false;
      this.hasConfiguredMission = false;
      this._syncUi();
      this.render();
      return;
    }
    this.mode = plan.mode === 'free' ? 'free' : 'transfer';
    this.destIcao = plan.destination?.icao || '';
    if (this.elDestSelect) this.elDestSelect.value = this.destIcao;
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
    this.hasConfiguredMission = this.hasMission();
  }

  /** Resize map & vertical profile canvases cleanly whenever the mission tab or profile panel changes size. */
  onTabShown() {
    this._resizeMapCanvas();
    this._resizeProfileCanvas();
    this._syncZoomDisplay();
    this.render();
    this._renderProfileChart();
  }

  _resizeMapCanvas() {
    if (!this.canvas || !this.canvas.parentElement) return;
    const rect = this.canvas.parentElement.getBoundingClientRect();
    if (rect.width < 40 || rect.height < 40) return;
    const w = Math.max(320, Math.round(rect.width));
    const h = Math.max(160, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.viewW = w;
    this.viewH = h;
  }

  _resizeProfileCanvas() {
    if (!this.profileCanvas || !this.profileCanvas.parentElement) return;
    if (this.elProfilePanel?.classList.contains('hidden')) return;
    const rect = this.profileCanvas.parentElement.getBoundingClientRect();
    if (rect.width < 40 || rect.height < 40) return;
    const w = Math.max(320, Math.round(rect.width));
    const h = Math.max(120, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.profileCanvas.width = Math.round(w * dpr);
    this.profileCanvas.height = Math.round(h * dpr);
    this.profileCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.profileW = w;
    this.profileH = h;
  }

  /** Returns the current structured flight plan for the simulator, ND & AP (LNAV/VNAV). */
  getFlightPlan() {
    const destAirport =
      this.mode === 'transfer'
        ? this.airports.find((a) => a.icao === this.destIcao) || null
        : null;

    const plannedNodes = this.autoProfile?.plannedNodes || [];
    const legs = [];
    this.waypoints.forEach((w, idx) => {
      const pn = plannedNodes[idx + 1];
      legs.push({
        id: w.id,
        name: w.name,
        shortName: w.shortName || w.name,
        lat: w.lat,
        lon: w.lon,
        isAirport: Boolean(w.isAirport),
        icao: w.icao || null,
        targetAltFt: pn?.plannedAltFt ?? null,
        plannedSpeedKt: pn?.plannedSpeedKt ?? null,
        plannedMach: pn?.plannedMach ?? null,
        useMach: Boolean(pn?.useMach),
        phase: pn?.phase || null,
      });
    });
    if (destAirport) {
      const pnDest = plannedNodes[legs.length + 1];
      legs.push({
        id: `DEST_${destAirport.icao}`,
        name: `${destAirport.icao} ${destAirport.cnName}`,
        shortName: destAirport.icao,
        lat: destAirport.lat,
        lon: destAirport.lon,
        isAirport: true,
        isDestination: true,
        icao: destAirport.icao,
        targetAltFt: pnDest?.plannedAltFt ?? null,
        plannedSpeedKt: pnDest?.plannedSpeedKt ?? null,
        plannedMach: pnDest?.plannedMach ?? null,
        useMach: false,
        phase: 'APP',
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
      autoProfile: this.autoProfile || null,
    };
  }

  centerOnPlayer(preferredZoom = null) {
    const pos = this.playerLatLon || this.departureAirport;
    if (!pos) return;
    this.centerLat = pos.lat;
    this.centerLon = pos.lon;
    if (preferredZoom != null) {
      this.zoom = clamp(preferredZoom, this.minZoom, this.maxZoom);
    } else if (this.zoom < 8.5) {
      this.zoom = 9.2;
    }
    this._syncZoomDisplay();
    this.render();
  }

  /** Fits the map viewport cleanly to display the entire configured route (航线总览). */
  centerOnRoute() {
    const pts = [];
    if (this.departureAirport) {
      pts.push({ lat: this.departureAirport.lat, lon: this.departureAirport.lon });
    } else if (this.playerLatLon) {
      pts.push({ lat: this.playerLatLon.lat, lon: this.playerLatLon.lon });
    }
    for (const w of this.waypoints) pts.push({ lat: w.lat, lon: w.lon });
    if (this.mode === 'transfer' && this.destIcao) {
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
      this.zoom = 8.6;
    } else {
      let minMx = Infinity, maxMx = -Infinity, minMy = Infinity, maxMy = -Infinity;
      for (const p of pts) {
        const m = latLonToTileFloat(p.lat, p.lon, 0);
        if (m.x < minMx) minMx = m.x;
        if (m.x > maxMx) maxMx = m.x;
        if (m.y < minMy) minMy = m.y;
        if (m.y > maxMy) maxMy = m.y;
      }
      const centerLL = tileToLatLon((minMx + maxMx) * 0.5, (minMy + maxMy) * 0.5, 0);
      this.centerLat = clamp(centerLL.lat, -80.0, 80.0);
      this.centerLon = clamp(centerLL.lon, -179.5, 179.5);

      const viewW = this.viewW || this.canvas?.parentElement?.clientWidth || 720;
      const viewH = this.viewH || this.canvas?.parentElement?.clientHeight || 480;
      const padX = Math.max(84, viewW * 0.13);
      const padY = Math.max(70, viewH * 0.14);
      const availW = Math.max(120, viewW - padX * 2);
      const availH = Math.max(120, viewH - padY * 2);

      const spanMx = Math.max(maxMx - minMx, 1e-6);
      const spanMy = Math.max(maxMy - minMy, 1e-6);
      const zX = Math.log2(availW / (256 * spanMx));
      const zY = Math.log2(availH / (256 * spanMy));
      this.zoom = clamp(Math.min(zX, zY), this.minZoom, 10.8);
    }
    this._syncZoomDisplay();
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

    // Map zoom, current position & route overview controls
    document.getElementById('mission-zoom-in')?.addEventListener('click', () => {
      this.zoom = clamp(this.zoom + 0.75, this.minZoom, this.maxZoom);
      this._syncZoomDisplay();
      this.render();
    });
    document.getElementById('mission-zoom-out')?.addEventListener('click', () => {
      this.zoom = clamp(this.zoom - 0.75, this.minZoom, this.maxZoom);
      this._syncZoomDisplay();
      this.render();
    });
    document.getElementById('mission-pos-btn')?.addEventListener('click', () => {
      this.centerOnPlayer();
    });
    document.getElementById('mission-center-btn')?.addEventListener('click', () => {
      this.centerOnRoute();
    });

    // Waypoint editing buttons
    document.getElementById('mission-undo-wpt')?.addEventListener('click', () => {
      if (this.waypoints.length > 0) {
        this.waypoints.pop();
      } else if (this.destIcao) {
        this.destIcao = '';
        if (this.elDestSelect) this.elDestSelect.value = '';
      }
      this.hasPendingChanges = true;
      this._syncUi();
      this.render();
    });
    document.getElementById('mission-clear-wpt')?.addEventListener('click', () => {
      this.waypoints = [];
      this.destIcao = '';
      if (this.elDestSelect) this.elDestSelect.value = '';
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
        // Convert pixel delta to Web Mercator delta at current continuous zoom
        const worldPx = 256 * Math.pow(2, this.zoom);
        const cTile = latLonToTileFloat(this.centerLat, this.centerLon, 0);
        const nextTileX = clamp(cTile.x - dx / worldPx, 0.0005, 0.9995);
        const nextTileY = clamp(cTile.y - dy / worldPx, 0.02, 0.98);
        const ll = tileToLatLon(nextTileX, nextTileY, 0);
        this.centerLat = clamp(ll.lat, -80.0, 80.0);
        this.centerLon = clamp(ll.lon, -179.5, 179.5);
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
        const rect = this.canvas.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        const beforeLL = this._screenToLatLon(mx, my);

        const delta = e.deltaY > 0 ? -0.55 : 0.55;
        this.zoom = clamp(this.zoom + delta, this.minZoom, this.maxZoom);

        // Zoom smoothly around mouse cursor position
        const worldPx = 256 * Math.pow(2, this.zoom);
        const pTile = latLonToTileFloat(beforeLL.lat, beforeLL.lon, 0);
        const newCenterX = clamp(pTile.x - (mx - this.viewW * 0.5) / worldPx, 0.0005, 0.9995);
        const newCenterY = clamp(pTile.y - (my - this.viewH * 0.5) / worldPx, 0.02, 0.98);
        const cLL = tileToLatLon(newCenterX, newCenterY, 0);
        this.centerLat = clamp(cLL.lat, -80.0, 80.0);
        this.centerLon = clamp(cLL.lon, -179.5, 179.5);
        this._syncZoomDisplay();
        this.render();
      },
      { passive: false },
    );

    // Interactive hover on the Terrain + Planned Altitude & Speed Profile Canvas
    if (this.profileCanvas) {
      this.profileCanvas.addEventListener('mousemove', (e) => {
        if (!this.autoProfile?.samples?.length || !this.profileW) return;
        const rect = this.profileCanvas.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const padL = 52;
        const padR = 50;
        const plotW = Math.max(40, this.profileW - padL - padR);
        const frac = clamp((mx - padL) / plotW, 0, 1);
        const targetDist = frac * this.autoProfile.totalDistKm;

        let nearest = this.autoProfile.samples[0];
        let bestErr = Infinity;
        for (const smp of this.autoProfile.samples) {
          const err = Math.abs(smp.distKm - targetDist);
          if (err < bestErr) {
            bestErr = err;
            nearest = smp;
          }
        }
        this._hoverProfileSample = nearest;

        if (this.elProfileTooltip && nearest) {
          const phaseMap = { CLB: '爬升 CLB', CRZ: '巡航 CRZ', DES: '下降 DES', APP: '进近 APP' };
          const spdTxt = nearest.useMach
            ? `${nearest.planSpeedKt} KT (M${nearest.planMach.toFixed(2)})`
            : `${nearest.planSpeedKt} KT`;
          const altTxt = nearest.planAltFt >= 10000
            ? `${nearest.planAltFt} FT (FL${Math.round(nearest.planAltFt / 100)})`
            : `${nearest.planAltFt} FT`;
          this.elProfileTooltip.style.display = 'block';
          const tipW = 196;
          const leftPx = mx + 14 + tipW > this.profileW - 8 ? Math.max(8, mx - tipW - 12) : mx + 14;
          this.elProfileTooltip.style.left = `${leftPx}px`;
          this.elProfileTooltip.style.top = '8px';
          this.elProfileTooltip.innerHTML = `
            <div class="mp-tt-head">${nearest.distKm.toFixed(1)} km · ${phaseMap[nearest.phase] || nearest.phase}</div>
            <div class="mp-tt-row"><span>地形海拔</span><b>${Math.round(nearest.terrainM)}m / ${Math.round(nearest.terrainFt)}ft</b></div>
            <div class="mp-tt-row"><span>安全高度 MSA</span><b>${nearest.safeAltFt} FT</b></div>
            <div class="mp-tt-row"><span>计划保持高度</span><b style="color:#38bdf8">${altTxt}</b></div>
            <div class="mp-tt-row"><span>计划保持速度</span><b style="color:#f472b6">${spdTxt}</b></div>
          `;
        }
        this._renderProfileChart();
        this.render();
      });

      this.profileCanvas.addEventListener('mouseleave', () => {
        this._hoverProfileSample = null;
        if (this.elProfileTooltip) this.elProfileTooltip.style.display = 'none';
        this._renderProfileChart();
        this.render();
      });
    }
  }

  _latLonToScreen(lat, lon) {
    const worldPx = 256 * Math.pow(2, this.zoom);
    const c = latLonToTileFloat(this.centerLat, this.centerLon, 0);
    const p = latLonToTileFloat(lat, lon, 0);
    return {
      x: this.viewW * 0.5 + (p.x - c.x) * worldPx,
      y: this.viewH * 0.5 + (p.y - c.y) * worldPx,
    };
  }

  _screenToLatLon(sx, sy) {
    const worldPx = 256 * Math.pow(2, this.zoom);
    const c = latLonToTileFloat(this.centerLat, this.centerLon, 0);
    const tx = clamp(c.x + (sx - this.viewW * 0.5) / worldPx, 0.0001, 0.9999);
    const ty = clamp(c.y + (sy - this.viewH * 0.5) / worldPx, 0.005, 0.995);
    return tileToLatLon(tx, ty, 0);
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

  _getTileImage(z, x, y, allowOnline = true) {
    const maxIdx = (1 << z) - 1;
    if (x < 0 || x > maxIdx || y < 0 || y > maxIdx) return null;

    const key = `${z}/${x}/${y}`;
    const cached = this.tileImages.get(key);
    if (cached && cached !== 'loading' && !cached._err) return cached;
    if (cached === 'loading') return null;
    if (cached && cached._err) {
      if (performance.now() < cached.retryAt) return null;
    }

    const set = this.availableTiles.get(z);
    const hasOffline = Boolean(set && set.has(`${x}/${y}`));
    if (!hasOffline && !allowOnline) return null;

    this.tileImages.set(key, 'loading');
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      this.tileImages.set(key, img);
      this.render();
    };
    img.onerror = () => {
      this.tileImages.set(key, { _err: true, retryAt: performance.now() + 8000 });
    };
    img.src = hasOffline ? `./terrain/satellite/${z}/${x}/${y}.jpg` : ONLINE_ESRI_SAT_URL(z, x, y);
    return null;
  }

  _drawTileLayer(ctx, w, h, drawZ, allowOnline = true) {
    const tilePx = 256 * Math.pow(2, this.zoom - drawZ);
    const c = latLonToTileFloat(this.centerLat, this.centerLon, drawZ);
    const n = 1 << drawZ;

    // Fast path for sparse offline-only z=6 overlay when zoomed far out
    if (!allowOnline && this.zoom < drawZ) {
      const set = this.availableTiles.get(drawZ);
      if (!set) return;
      for (const entry of set) {
        const [xs, ys] = entry.split('/');
        const tx = Number(xs);
        const ty = Number(ys);
        const dx = w * 0.5 + (tx - c.x) * tilePx;
        const dy = h * 0.5 + (ty - c.y) * tilePx;
        if (dx + tilePx < 0 || dx > w || dy + tilePx < 0 || dy > h) continue;
        const img = this._getTileImage(drawZ, tx, ty, false);
        if (img) ctx.drawImage(img, dx, dy, tilePx + 0.85, tilePx + 0.85);
      }
      return;
    }

    const halfTilesX = Math.ceil(w / (2 * tilePx)) + 1;
    const halfTilesY = Math.ceil(h / (2 * tilePx)) + 1;
    const minTx = Math.max(0, Math.floor(c.x) - halfTilesX);
    const maxTx = Math.min(n - 1, Math.floor(c.x) + halfTilesX);
    const minTy = Math.max(0, Math.floor(c.y) - halfTilesY);
    const maxTy = Math.min(n - 1, Math.floor(c.y) + halfTilesY);

    for (let tx = minTx; tx <= maxTx; tx++) {
      for (let ty = minTy; ty <= maxTy; ty++) {
        const img = this._getTileImage(drawZ, tx, ty, allowOnline);
        if (!img) continue;
        const dx = w * 0.5 + (tx - c.x) * tilePx;
        const dy = h * 0.5 + (ty - c.y) * tilePx;
        ctx.drawImage(img, dx, dy, tilePx + 0.85, tilePx + 0.85);
      }
    }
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

    this._renderWaypointRowsOnly();
    this._scheduleProfileUpdate(false);
    this.callbacks.onMissionChange?.(this.getMissionSummaryText());
  }

  _renderWaypointRowsOnly() {
    const appMeta = MISSION_APPROACH_MODES[this.approachType] || MISSION_APPROACH_MODES.final_ils;
    const plan = this.getFlightPlan();
    const plannedNodes = this.autoProfile?.plannedNodes || [];
    let totalKm = 0;
    let prev = this.departureAirport || this.playerLatLon;

    const formatPlanBadge = (pn) => {
      if (!pn || !Number.isFinite(pn.plannedAltFt)) return '';
      const phaseCn = { CLB: '爬升', CRZ: '巡航', DES: '下降', APP: '进近' }[pn.phase] || '';
      const altStr = pn.plannedAltFt >= 10000
        ? `FL${Math.round(pn.plannedAltFt / 100)} (${pn.plannedAltFt}ft)`
        : `${pn.plannedAltFt}ft`;
      const spdStr = pn.useMach
        ? `${pn.plannedSpeedKt}KT/M${pn.plannedMach.toFixed(2)}`
        : `${pn.plannedSpeedKt}KT`;
      return `<div class="wpt-plan-tag">AP计划 ${phaseCn} · ${altStr} · ${spdStr}</div>`;
    };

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
            <div class="wpt-coords">${formatLatLon(this.departureAirport.lat, this.departureAirport.lon, 3)} · 海拔 ${Math.round(this.departureAirport.elevationM ?? 35)}m</div>
          </div>
        `;
        this.elWaypointList.appendChild(depEl);
      }

      // Custom waypoints
      this.waypoints.forEach((w, idx) => {
        const leg = haversineKmAndBearing(prev.lat, prev.lon, w.lat, w.lon);
        totalKm += leg.distKm;
        prev = w;
        const pn = plannedNodes[idx + 1];

        const row = document.createElement('div');
        row.className = 'wpt-row';
        row.innerHTML = `
          <span class="wpt-badge badge-wpt">${idx + 1}</span>
          <div class="wpt-info">
            <div class="wpt-name">${w.name}</div>
            <div class="wpt-coords">${leg.distKm.toFixed(1)}km · ${String(Math.round(leg.bearingDeg)).padStart(3, '0')}° · ${formatLatLon(w.lat, w.lon, 2, ' ')}</div>
            ${formatPlanBadge(pn)}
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
        const pnDest = plannedNodes[this.waypoints.length + 1];
        const destTag = this.autoProfile
          ? `<div class="wpt-plan-tag">进近 FAF ${this.autoProfile.targetArrivalAltFt}ft · ${this.autoProfile.fafSpeedKt}KT → Vref ${this.autoProfile.vrefKt}KT</div>`
          : '';

        const destEl = document.createElement('div');
        destEl.className = 'wpt-row wpt-dest';
        destEl.innerHTML = `
          <span class="wpt-badge badge-dest">目标</span>
          <div class="wpt-info">
            <div class="wpt-name">${plan.destination.icao} ${plan.destination.cnName}</div>
            <div class="wpt-coords">${leg.distKm.toFixed(1)}km · ${String(Math.round(leg.bearingDeg)).padStart(3, '0')}° · 进近: ${appMeta.short}</div>
            ${pnDest ? destTag : ''}
          </div>
        `;
        this.elWaypointList.appendChild(destEl);
      } else if (this.waypoints.length === 0) {
        const emptyEl = document.createElement('div');
        emptyEl.className = 'wpt-empty';
        emptyEl.textContent =
          this.mode === 'transfer'
            ? '当前飞行任务为空：可在上方下拉框选择目标机场，或在左侧地图点击机场设目标 / 点击空域添加路点'
            : '当前飞行任务为空：点击左侧地图任意位置或机场即可自由添加航路点';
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
  }

  _scheduleProfileUpdate(force = false) {
    if (!this.hasMission()) {
      const wasVisible = this.elProfilePanel && !this.elProfilePanel.classList.contains('hidden');
      this.autoProfile = null;
      this._profileSignature = '';
      this._hoverProfileSample = null;
      this._profileReqSeq++;
      this.elProfilePanel?.classList.add('hidden');
      if (this.elProfileTooltip) this.elProfileTooltip.style.display = 'none';
      if (wasVisible) {
        requestAnimationFrame(() => {
          this._resizeMapCanvas();
          this.render();
        });
      }
      return;
    }

    const plan = this.getFlightPlan();
    const sig = [
      this.departureAirport?.icao || '',
      this.mode,
      this.destIcao,
      this.aircraftSpec?.id || '',
      ...this.waypoints.map((w) => `${w.lat.toFixed(4)},${w.lon.toFixed(4)}`),
    ].join('|');

    const wasHidden = this.elProfilePanel?.classList.contains('hidden');
    this.elProfilePanel?.classList.remove('hidden');

    if (!force && sig === this._profileSignature && this.autoProfile) {
      if (wasHidden) {
        requestAnimationFrame(() => {
          this._resizeMapCanvas();
          this._resizeProfileCanvas();
          this.render();
          this._renderProfileChart();
        });
      }
      return;
    }

    this._profileSignature = sig;
    const reqSeq = ++this._profileReqSeq;

    // 1. Instant synchronous preview so chart & AP targets render with 0ms latency
    const quickStatic = this.profileEngine.buildQuickStaticProfile(
      plan,
      this.departureAirport,
      this.departureAirport?.elevationM ?? 35,
      plan.destination?.elevationM ?? null,
    );
    if (quickStatic) {
      this.autoProfile = this.profileEngine.buildAutoFlightProfile(quickStatic, this.aircraftSpec);
      this._updateProfileKpis(true);
      this._renderWaypointRowsOnly();
    }

    requestAnimationFrame(() => {
      this._resizeMapCanvas();
      this._resizeProfileCanvas();
      this.render();
      this._renderProfileChart();
    });

    // 2. Async real Terrarium terrain elevation sampling (offline tiles + online fallback)
    this.profileEngine
      .buildStaticProfile(
        plan,
        this.departureAirport,
        this.departureAirport?.elevationM ?? 35,
        plan.destination?.elevationM ?? null,
      )
      .then((staticProfile) => {
        if (reqSeq !== this._profileReqSeq || !staticProfile || !this.hasMission()) return;
        this.autoProfile = this.profileEngine.buildAutoFlightProfile(staticProfile, this.aircraftSpec);
        this._updateProfileKpis(false);
        this._renderWaypointRowsOnly();
        this._resizeProfileCanvas();
        this._renderProfileChart();
      })
      .catch(() => {});
  }

  _updateProfileKpis(isLoading = false) {
    const ap = this.autoProfile;
    if (!ap) return;
    if (this.elProfileStatus) {
      this.elProfileStatus.textContent = isLoading ? '地形高程采样中...' : 'AP LNAV/VNAV 已关联';
    }
    if (this.elKpiTerrain) {
      this.elKpiTerrain.textContent = `${ap.routeMaxTerrainM}m (${ap.routeMaxTerrainFt}ft)`;
    }
    if (this.elKpiMsa) {
      this.elKpiMsa.textContent = `${ap.routeMinSafeAltFt} FT`;
    }
    if (this.elKpiCruise) {
      const altTxt = ap.cruiseAltFt >= 10000 ? `FL${Math.round(ap.cruiseAltFt / 100)}` : `${ap.cruiseAltFt}ft`;
      const spdTxt = ap.cruiseUseMach ? `${ap.cruiseSpeedKt}KT / M${ap.cruiseMach.toFixed(2)}` : `${ap.cruiseSpeedKt}KT`;
      this.elKpiCruise.textContent = `${altTxt} · ${spdTxt}`;
    }
    if (this.elKpiTcTd) {
      this.elKpiTcTd.textContent = ap.hasDestination
        ? `${ap.tocDistKm.toFixed(0)}km / ${ap.todDistKm.toFixed(0)}km`
        : `${ap.tocDistKm.toFixed(0)}km / --`;
    }
  }

  _renderProfileChart() {
    if (!this.profileCtx || !this.profileW || !this.profileH) return;
    const ap = this.autoProfile;
    if (!ap || !ap.samples?.length) return;

    const ctx = this.profileCtx;
    const w = this.profileW;
    const h = this.profileH;
    ctx.clearRect(0, 0, w, h);

    // Dark avionics chart backdrop
    ctx.fillStyle = '#06101e';
    ctx.fillRect(0, 0, w, h);

    const padL = 52;
    const padR = 50;
    const padT = 22;
    const padB = 24;
    const plotW = Math.max(40, w - padL - padR);
    const plotH = Math.max(40, h - padT - padB);
    const totalKm = Math.max(ap.totalDistKm, 1);

    // Altitude axis (Left Y)
    const rawMaxAlt = Math.max(ap.cruiseAltFt, ap.routeMinSafeAltFt, ap.routeMaxTerrainFt + 1500, 4000);
    const altStep = rawMaxAlt > 26000 ? 10000 : rawMaxAlt > 12000 ? 5000 : rawMaxAlt > 5000 ? 2000 : 1000;
    const maxAltFt = Math.ceil((rawMaxAlt * 1.16) / altStep) * altStep;
    const minAltFt = 0;

    // Speed axis (Right Y)
    let maxSpdVal = 0;
    for (const s of ap.samples) if (s.planSpeedKt > maxSpdVal) maxSpdVal = s.planSpeedKt;
    const minSpdKt = ap.isVtol ? 0 : 100;
    const maxSpdKt = ap.isVtol
      ? Math.max(80, Math.ceil((maxSpdVal + 20) / 20) * 20)
      : Math.max(320, Math.ceil((maxSpdVal + 40) / 40) * 40);

    const xOf = (dKm) => padL + clamp(dKm / totalKm, 0, 1) * plotW;
    const yAlt = (altFt) => padT + (1 - clamp((altFt - minAltFt) / Math.max(1, maxAltFt - minAltFt), 0, 1)) * plotH;
    const ySpd = (kt) => padT + (1 - clamp((kt - minSpdKt) / Math.max(1, maxSpdKt - minSpdKt), 0, 1)) * plotH;

    // 1. Horizontal Gridlines + Left Altitude Labels (FT) + Right Speed Labels (KT)
    ctx.lineWidth = 1;
    ctx.font = '9.5px Consolas, monospace';
    const altGridLines = 4;
    for (let i = 0; i <= altGridLines; i++) {
      const frac = i / altGridLines;
      const y = padT + (1 - frac) * plotH;
      const altVal = Math.round((minAltFt + frac * (maxAltFt - minAltFt)) / 100) * 100;
      const spdVal = Math.round((minSpdKt + frac * (maxSpdKt - minSpdKt)) / 5) * 5;

      ctx.strokeStyle = i === 0 ? 'rgba(148, 163, 184, 0.3)' : 'rgba(148, 163, 184, 0.12)';
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(w - padR, y);
      ctx.stroke();

      // Left axis: Altitude (FT)
      ctx.fillStyle = '#7dd3fc';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      const altLabel = altVal >= 10000 ? `${(altVal / 1000).toFixed(0)}k` : `${altVal}`;
      ctx.fillText(altLabel, padL - 6, y);

      // Right axis: Speed (KT)
      ctx.fillStyle = '#f9a8d4';
      ctx.textAlign = 'left';
      ctx.fillText(`${spdVal}`, w - padR + 6, y);
    }

    // Axis unit captions
    ctx.font = 'bold 9px Consolas, monospace';
    ctx.fillStyle = '#38bdf8';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.fillText('FT', padL - 6, 5);
    ctx.fillStyle = '#f472b6';
    ctx.textAlign = 'left';
    ctx.fillText('KT', w - padR + 6, 5);

    // Distance axis ticks (Bottom X)
    const distTicks = 5;
    ctx.font = '9.5px Consolas, monospace';
    ctx.fillStyle = '#94a3b8';
    ctx.textBaseline = 'top';
    for (let i = 0; i <= distTicks; i++) {
      const d = (i / distTicks) * totalKm;
      const x = xOf(d);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.1)';
      ctx.beginPath();
      ctx.moveTo(x, padT);
      ctx.lineTo(x, padT + plotH);
      ctx.stroke();

      ctx.textAlign = i === 0 ? 'left' : i === distTicks ? 'right' : 'center';
      ctx.fillText(`${d < 10 ? d.toFixed(1) : Math.round(d)}km`, x, padT + plotH + 6);
    }

    const baseY = padT + plotH;

    // 2. Terrain Corridor Envelope (±1.5 km ridge peak)
    ctx.beginPath();
    ctx.moveTo(xOf(ap.samples[0].distKm), baseY);
    for (const s of ap.samples) {
      ctx.lineTo(xOf(s.distKm), yAlt(s.corridorMaxFt));
    }
    ctx.lineTo(xOf(ap.samples[ap.samples.length - 1].distKm), baseY);
    ctx.closePath();
    ctx.fillStyle = 'rgba(180, 120, 56, 0.24)';
    ctx.fill();

    // 3. Centerline Terrain Elevation Curve (rich altitude-banded gradient)
    const terrGrad = ctx.createLinearGradient(0, yAlt(Math.max(ap.routeMaxTerrainFt, 2000)), 0, baseY);
    terrGrad.addColorStop(0, 'rgba(217, 179, 130, 0.85)');
    terrGrad.addColorStop(0.45, 'rgba(146, 98, 52, 0.78)');
    terrGrad.addColorStop(1, 'rgba(54, 114, 62, 0.72)');

    ctx.beginPath();
    ctx.moveTo(xOf(ap.samples[0].distKm), baseY);
    for (const s of ap.samples) {
      ctx.lineTo(xOf(s.distKm), yAlt(s.terrainFt));
    }
    ctx.lineTo(xOf(ap.samples[ap.samples.length - 1].distKm), baseY);
    ctx.closePath();
    ctx.fillStyle = terrGrad;
    ctx.fill();

    ctx.beginPath();
    ap.samples.forEach((s, idx) => {
      const x = xOf(s.distKm);
      const y = yAlt(s.terrainFt);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = '#a3e635';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // 4. Minimum Safe Altitude (MSA) Dashed Step Line per Leg
    if (ap.staticProfile?.legSegments?.length) {
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.75)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ap.staticProfile.legSegments.forEach((seg, idx) => {
        const x1 = xOf(seg.startDistKm);
        const x2 = xOf(seg.endDistKm);
        const y = yAlt(seg.safeAltFt);
        if (idx === 0) ctx.moveTo(x1, y);
        else ctx.lineTo(x1, y);
        ctx.lineTo(x2, y);
      });
      ctx.stroke();
      ctx.restore();
    }

    // 5. Auto-Planned Speed Curve (Right Y-Axis, glowing rose-magenta)
    ctx.save();
    ctx.beginPath();
    ap.samples.forEach((s, idx) => {
      const x = xOf(s.distKm);
      const y = ySpd(s.planSpeedKt);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = 'rgba(244, 114, 182, 0.25)';
    ctx.lineWidth = 4.5;
    ctx.lineJoin = 'round';
    ctx.stroke();

    ctx.strokeStyle = '#f472b6';
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.restore();

    // 6. Auto-Planned Altitude Curve (Left Y-Axis, glowing sky-cyan)
    ctx.save();
    ctx.beginPath();
    ap.samples.forEach((s, idx) => {
      const x = xOf(s.distKm);
      const y = yAlt(s.planAltFt);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.30)';
    ctx.lineWidth = 5.5;
    ctx.lineJoin = 'round';
    ctx.stroke();

    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.restore();

    // 7. Landmark Markers (DEP, T/C, WPTs, T/D, FAF, DEST) with non-overlapping tags
    let lastLabelRightX = -999;
    ctx.font = 'bold 9.5px Consolas, sans-serif';
    for (const mk of ap.markers) {
      const x = xOf(mk.distKm);
      const y = yAlt(mk.altFt);

      // Subtle vertical guide at waypoints / T/C / T/D
      if (mk.kind === 'wpt' || mk.kind === 'toc' || mk.kind === 'tod') {
        ctx.save();
        ctx.setLineDash([2, 3]);
        ctx.strokeStyle = mk.kind === 'wpt' ? 'rgba(232, 121, 249, 0.45)' : 'rgba(56, 189, 248, 0.32)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, padT);
        ctx.lineTo(x, baseY);
        ctx.stroke();
        ctx.restore();
      }

      const dotCol =
        mk.kind === 'dep'
          ? '#4ade80'
          : mk.kind === 'dest'
            ? '#facc15'
            : mk.kind === 'wpt'
              ? '#e879f9'
              : '#38bdf8';
      ctx.beginPath();
      ctx.arc(x, y, mk.kind === 'wpt' || mk.kind === 'dep' || mk.kind === 'dest' ? 3.8 : 3.2, 0, Math.PI * 2);
      ctx.fillStyle = '#06101e';
      ctx.fill();
      ctx.strokeStyle = dotCol;
      ctx.lineWidth = 2;
      ctx.stroke();

      // Compact non-overlapping annotation
      const altTag = mk.altFt >= 10000 ? `FL${Math.round(mk.altFt / 100)}` : `${Math.round(mk.altFt)}ft`;
      const txt =
        mk.kind === 'toc'
          ? `T/C ${altTag}`
          : mk.kind === 'tod'
            ? `T/D`
            : mk.kind === 'faf'
              ? `FAF`
              : mk.kind === 'wpt'
                ? `${mk.label} ${altTag}`
                : mk.label;
      const tw = ctx.measureText(txt).width + 6;
      const lx = clamp(x - tw * 0.5, padL + 2, w - padR - tw - 2);
      if (lx > lastLabelRightX + 4 || mk.kind === 'dep' || mk.kind === 'dest') {
        const ly = clamp(y - 16, 4, baseY - 16);
        ctx.fillStyle = 'rgba(6, 16, 30, 0.85)';
        ctx.fillRect(lx, ly, tw, 13);
        ctx.fillStyle = dotCol;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(txt, lx + 3, ly + 6.5);
        lastLabelRightX = lx + tw;
      }
    }

    // 8. Hover Crosshair & Live Readout Points
    if (this._hoverProfileSample) {
      const hs = this._hoverProfileSample;
      const hx = xOf(hs.distKm);
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.65)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(hx, padT);
      ctx.lineTo(hx, baseY);
      ctx.stroke();
      ctx.restore();

      // Highlight dot on planned altitude curve
      ctx.beginPath();
      ctx.arc(hx, yAlt(hs.planAltFt), 4.5, 0, Math.PI * 2);
      ctx.fillStyle = '#38bdf8';
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Highlight dot on planned speed curve
      ctx.beginPath();
      ctx.arc(hx, ySpd(hs.planSpeedKt), 4, 0, Math.PI * 2);
      ctx.fillStyle = '#f472b6';
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }

  render() {
    if (!this.ctx || !this.viewW || !this.viewH) return;
    const ctx = this.ctx;
    const w = this.viewW;
    const h = this.viewH;

    // Dark maritime/aviation map backdrop
    ctx.fillStyle = '#091524';
    ctx.fillRect(0, 0, w, h);

    // 1. Draw hierarchical ESRI Satellite Tiles (offline z=6..12 + seamless online global fallback z=2..12)
    const targetZ = clamp(Math.floor(this.zoom), 2, 12);
    if (targetZ < 6) {
      if (targetZ > 2) this._drawTileLayer(ctx, w, h, 2, true);
      this._drawTileLayer(ctx, w, h, targetZ, true);
      // Overlay sparse offline z=6 patches so even 100% offline mode shows local satellite imagery when zoomed out
      this._drawTileLayer(ctx, w, h, 6, false);
    } else {
      if (targetZ > 6) this._drawTileLayer(ctx, w, h, 6, false);
      if (targetZ > 7) this._drawTileLayer(ctx, w, h, 7, false);
      if (targetZ > 8) this._drawTileLayer(ctx, w, h, 8, false);
      this._drawTileLayer(ctx, w, h, targetZ, true);
    }

    // Subtle dark aviation chart tint over satellite imagery for crisp neon vector readability
    ctx.fillStyle = 'rgba(6, 14, 26, 0.38)';
    ctx.fillRect(0, 0, w, h);

    // 2. Adaptive Full-Viewport Lat/Lon Graticule Grid (works from world Z1.8 to local Z12.5)
    const gridStep =
      this.zoom >= 11.0
        ? 0.2
        : this.zoom >= 9.0
          ? 0.5
          : this.zoom >= 7.0
            ? 1.0
            : this.zoom >= 5.5
              ? 2.0
              : this.zoom >= 4.0
                ? 5.0
                : this.zoom >= 2.8
                  ? 10.0
                  : 20.0;
    const tl = this._screenToLatLon(0, 0);
    const br = this._screenToLatLon(w, h);
    const latStart = Math.max(-80, Math.floor(br.lat / gridStep) * gridStep);
    const latEnd = Math.min(80, Math.ceil(tl.lat / gridStep) * gridStep);
    const lonStart = Math.max(-180, Math.floor(tl.lon / gridStep) * gridStep);
    const lonEnd = Math.min(180, Math.ceil(br.lon / gridStep) * gridStep);

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
    ctx.lineWidth = 1;
    ctx.font = '9.5px Consolas, monospace';
    ctx.fillStyle = 'rgba(148, 163, 184, 0.6)';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    for (let lat = latStart; lat <= latEnd + 1e-6; lat += gridStep) {
      const p1 = this._latLonToScreen(lat, lonStart);
      if (p1.y < -4 || p1.y > h + 4) continue;
      ctx.beginPath();
      ctx.moveTo(0, p1.y);
      ctx.lineTo(w, p1.y);
      ctx.stroke();
      const absLat = Math.abs(lat).toFixed(gridStep < 1 ? 1 : 0);
      const latTag = Math.abs(lat) < 1e-6 ? '0°' : `${absLat}°${lat > 0 ? 'N' : 'S'}`;
      ctx.fillText(latTag, 6, p1.y - 3);
    }
    for (let lon = lonStart; lon <= lonEnd + 1e-6; lon += gridStep) {
      const p1 = this._latLonToScreen(latEnd, lon);
      if (p1.x < -4 || p1.x > w + 4) continue;
      ctx.beginPath();
      ctx.moveTo(p1.x, 0);
      ctx.lineTo(p1.x, h);
      ctx.stroke();
      const absLon = Math.abs(lon).toFixed(gridStep < 1 ? 1 : 0);
      const lonTag = Math.abs(lon) < 1e-6 ? '0°' : `${absLon}°${lon > 0 ? 'E' : 'W'}`;
      ctx.fillText(lonTag, p1.x + 3, h - 6);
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

      // Label major/active airports cleanly (keep world wonders & active endpoints readable when zoomed out)
      if (
        isDep ||
        isDest ||
        isHovered ||
        (ap.isWorldWonder && this.zoom >= 3.8) ||
        (isMajor && this.zoom >= 7.0) ||
        this.zoom >= 9.3
      ) {
        ctx.font = isDep || isDest ? 'bold 11px Consolas, "PingFang SC", sans-serif' : '10px Consolas, "PingFang SC", sans-serif';
        const shortCn = ap.cnName.replace(/国际机场|机场/g, '');
        const label = isDep
          ? `起 ${ap.icao} ${shortCn}`
          : isDest
            ? `终 ${ap.icao} ${shortCn}`
            : `${ap.icao} ${shortCn}`;
        ctx.fillStyle = 'rgba(7, 13, 24, 0.78)';
        const lw = ctx.measureText(label).width + 8;
        const flipLeft = s.x + r + 4 + lw > w - 6;
        const boxX = flipLeft ? Math.max(6, s.x - r - 4 - lw) : s.x + r + 4;
        ctx.fillRect(boxX, s.y - 8, lw, 16);
        ctx.fillStyle = col;
        ctx.fillText(label, boxX + 4, s.y);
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

    // 6. Draw synchronized hover marker from Vertical Profile Chart (if hovering profile)
    if (this._hoverProfileSample) {
      const hs = this._latLonToScreen(this._hoverProfileSample.lat, this._hoverProfileSample.lon);
      ctx.save();
      ctx.beginPath();
      ctx.arc(hs.x, hs.y, 8, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.28)';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(hs.x, hs.y, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#38bdf8';
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.restore();
    }

    // 7. Draw Live Player Aircraft Icon on Map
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
