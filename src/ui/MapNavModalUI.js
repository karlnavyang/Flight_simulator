import tileIndexData from '../data/tile_index.json';
import {
  DEG2RAD,
  M_TO_FT,
  MS_TO_KT,
  clamp,
  dirXZToHeading,
  latLonToTileFloat,
  lerp,
  normalizeHeadingDeg,
  shortestDeltaLonDeg,
  tileToLatLon,
  wrapLonDeg,
} from '../world/geo.js';
import { haversineKmAndBearing } from './MissionPlannerUI.js';

const ND_RANGES_KM = [5, 10, 25, 50, 100, 200];
const ONLINE_ESRI_SAT_URL = (z, x, y) =>
  `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;

/**
 * Enlarged Map & Navigation Instrument Modal (地图与机载导航放大视图)
 * Opened/closed via top-right "地图导航" button (next to 着陆辅助) or Ctrl+M.
 * Contains two live-updating tabs while flight continues uninterrupted:
 *  - Tab 1 (map): High-resolution interactive offline ESRI satellite moving map (z=6..14 hierarchical tiles)
 *                 with live player track trail, 30s trend vector, NPC traffic, active flight plan,
 *                 5-leg ILS pattern, clickable airport hover cards, and quick Direct-To navigation.
 *  - Tab 2 (nd):  Enlarged Aviation Navigation Display (360° ROSE & 120° Forward ARC modes) with
 *                 TCAS traffic blips + callsigns, nearby airports, runways, 5-leg ILS pattern,
 *                 flight plan route, plus a right-hand live navigation & TCAS sidebar.
 */
export class MapNavModalUI {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;
    this.open = false;
    this.activeTab = 'map'; // 'map' | 'nd'

    // Satellite map interactive state
    this.centerLat = 40.077349;
    this.centerLon = 116.596702;
    this.zoom = 10.2; // continuous zoom 1.8 .. 14.5
    this.minZoom = 1.8;
    this.maxZoom = 14.5;
    this.followPlayer = true;
    this.showMapNpcs = true;
    this.showMapPattern = true;
    this.showMapTrail = true;

    // Enlarged ND interactive state
    this.ndRangeKm = 25;
    this.ndMode = 'rose'; // 'rose' | 'arc'
    this.ndShowAirports = true;
    this.ndShowNpcs = true;
    this.ndShowIls = true;
    this.ndShowRoute = true;

    // Offline tile index & image cache
    this.availableTiles = new Map();
    for (const [zStr, list] of Object.entries(tileIndexData)) {
      this.availableTiles.set(Number(zStr), new Set(list));
    }
    this.tileImages = new Map();

    // Pointer interaction state for map
    this._dragging = false;
    this._dragMoved = false;
    this._downX = 0;
    this._downY = 0;
    this._lastX = 0;
    this._lastY = 0;
    this._hoveredAirport = null;

    // Cached latest live snapshot
    this._latestData = null;
    this._lastSidebarRefresh = 0;
    this._lastMissionBarRefresh = 0;
    this._pendingFitRoute = false;
    this._mapViewW = 0;
    this._mapViewH = 0;
    this._ndViewW = 0;
    this._ndViewH = 0;

    this._cacheElements();
    this._bindEvents();
  }

  _cacheElements() {
    this.overlay = document.getElementById('map-nav-overlay');
    this.toggleBtn = document.getElementById('btn-map-nav-toggle');
    this.closeBtn = document.getElementById('btn-map-nav-close');
    this.tabBtns = Array.from(document.querySelectorAll('[data-mn-tab]'));
    this.pageMap = document.getElementById('mn-page-map');
    this.pageNd = document.getElementById('mn-page-nd');

    // Header live telemetry strip
    this.elLiveStrip = document.getElementById('mn-live-strip');

    // Tab 1: Map elements
    this.mapCanvas = document.getElementById('mn-map-canvas');
    this.mapCtx = this.mapCanvas?.getContext('2d');
    this.elMapTooltip = document.getElementById('mn-map-tooltip');
    this.elMapZoomVal = document.getElementById('mn-map-zoom-val');
    this.elMapFollowBtn = document.getElementById('mn-map-follow');
    this.elMapNpcBtn = document.getElementById('mn-map-npcs');
    this.elMapPatternBtn = document.getElementById('mn-map-pattern');
    this.elMapTrailBtn = document.getElementById('mn-map-trail');
    this.elMapCoords = document.getElementById('mn-map-coords');
    this.elMissionBar = document.getElementById('mn-map-mission-bar');
    this.elMissionBadge = document.getElementById('mn-mission-badge');
    this.elMissionApproachBadge = document.getElementById('mn-mission-approach-badge');
    this.elMissionRoute = document.getElementById('mn-mission-route');
    this.elMissionStats = document.getElementById('mn-mission-stats');

    // Tab 2: Enlarged ND elements
    this.ndCanvas = document.getElementById('mn-nd-canvas');
    this.ndCtx = this.ndCanvas?.getContext('2d');
    this.elNdRangeVal = document.getElementById('mn-nd-range-val');
    this.elNdZoomIn = document.getElementById('mn-nd-zoom-in');
    this.elNdZoomOut = document.getElementById('mn-nd-zoom-out');
    this.elNdRangeBtns = Array.from(document.querySelectorAll('[data-mn-nd-range]'));
    this.elNdModeBtns = Array.from(document.querySelectorAll('[data-mn-nd-mode]'));
    this.elNdLayerBtns = Array.from(document.querySelectorAll('[data-mn-nd-layer]'));

    // ND Right Sidebar live readouts
    this.elNdActiveLeg = document.getElementById('mn-nd-active-leg');
    this.elNdWindBox = document.getElementById('mn-nd-wind-box');
    this.elNdRouteCard = document.getElementById('mn-nd-route-card');
    this.elNdRouteTotal = document.getElementById('mn-nd-route-total');
    this.elNdRouteList = document.getElementById('mn-nd-route-list');
    this.elNdNearbyList = document.getElementById('mn-nd-nearby-list');
    this.elNdTrafficList = document.getElementById('mn-nd-traffic-list');
  }

  _bindEvents() {
    this.toggleBtn?.addEventListener('click', () => this.toggle());
    this.closeBtn?.addEventListener('click', () => this.close());

    // Clicking dimmed outer backdrop closes modal
    this.overlay?.addEventListener('mousedown', (e) => {
      if (e.target === this.overlay) this.close();
    });

    // Tab switching
    for (const btn of this.tabBtns) {
      btn.addEventListener('click', () => {
        this.setTab(btn.dataset.mnTab);
      });
    }

    // Tab 1 Map Toolbar
    document.getElementById('mn-map-zoom-in')?.addEventListener('click', () => {
      this.zoom = clamp(this.zoom + 0.75, this.minZoom, this.maxZoom);
      this._updateMapToolbar();
      this._renderCurrent();
    });
    document.getElementById('mn-map-zoom-out')?.addEventListener('click', () => {
      this.zoom = clamp(this.zoom - 0.75, this.minZoom, this.maxZoom);
      this._updateMapToolbar();
      this._renderCurrent();
    });
    this.elMapFollowBtn?.addEventListener('click', () => {
      this.followPlayer = !this.followPlayer;
      if (this.followPlayer) this._snapToPlayer();
      this._updateMapToolbar();
      this._renderCurrent();
    });
    document.getElementById('mn-map-center-player')?.addEventListener('click', () => {
      this.followPlayer = true;
      this._snapToPlayer();
      this._updateMapToolbar();
      this._renderCurrent();
    });
    document.getElementById('mn-map-center-route')?.addEventListener('click', () => {
      this.followPlayer = false;
      this._centerOnRoute();
      this._updateMapToolbar();
      this._renderCurrent();
    });
    this.elMapNpcBtn?.addEventListener('click', () => {
      this.showMapNpcs = !this.showMapNpcs;
      this._updateMapToolbar();
      this._renderCurrent();
    });
    this.elMapPatternBtn?.addEventListener('click', () => {
      this.showMapPattern = !this.showMapPattern;
      this._updateMapToolbar();
      this._renderCurrent();
    });
    this.elMapTrailBtn?.addEventListener('click', () => {
      this.showMapTrail = !this.showMapTrail;
      this._updateMapToolbar();
      this._renderCurrent();
    });

    // Tab 2 ND Toolbar
    this.elNdZoomIn?.addEventListener('click', () => {
      const idx = ND_RANGES_KM.indexOf(this.ndRangeKm);
      this.setNdRangeKm(ND_RANGES_KM[clamp(idx - 1, 0, ND_RANGES_KM.length - 1)], true);
    });
    this.elNdZoomOut?.addEventListener('click', () => {
      const idx = ND_RANGES_KM.indexOf(this.ndRangeKm);
      this.setNdRangeKm(ND_RANGES_KM[clamp(idx + 1, 0, ND_RANGES_KM.length - 1)], true);
    });
    for (const btn of this.elNdRangeBtns) {
      btn.addEventListener('click', () => {
        this.setNdRangeKm(Number(btn.dataset.mnNdRange), true);
      });
    }
    for (const btn of this.elNdModeBtns) {
      btn.addEventListener('click', () => {
        this.ndMode = btn.dataset.mnNdMode;
        this._updateNdToolbar();
        this._renderCurrent();
      });
    }
    for (const btn of this.elNdLayerBtns) {
      btn.addEventListener('click', () => {
        const layer = btn.dataset.mnNdLayer;
        if (layer === 'airports') this.ndShowAirports = !this.ndShowAirports;
        else if (layer === 'npcs') this.ndShowNpcs = !this.ndShowNpcs;
        else if (layer === 'ils') this.ndShowIls = !this.ndShowIls;
        else if (layer === 'route') this.ndShowRoute = !this.ndShowRoute;
        this._updateNdToolbar();
        this._renderCurrent();
      });
    }

    // ND canvas mouse wheel zoom
    this.ndCanvas?.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const idx = ND_RANGES_KM.indexOf(this.ndRangeKm);
        const nextIdx = clamp(idx + (e.deltaY > 0 ? 1 : -1), 0, ND_RANGES_KM.length - 1);
        this.setNdRangeKm(ND_RANGES_KM[nextIdx], true);
      },
      { passive: false },
    );

    // Map canvas drag-to-pan, hover airport card, click airport Direct-To, wheel zoom
    if (this.mapCanvas) {
      this.mapCanvas.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        this._dragging = true;
        this._dragMoved = false;
        this._downX = e.clientX;
        this._downY = e.clientY;
        this._lastX = e.clientX;
        this._lastY = e.clientY;
      });

      window.addEventListener('mousemove', (e) => {
        if (!this.open || this.activeTab !== 'map' || !this._mapViewW) return;
        const rect = this.mapCanvas.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;

        if (this._dragging) {
          const dx = e.clientX - this._lastX;
          const dy = e.clientY - this._lastY;
          this._lastX = e.clientX;
          this._lastY = e.clientY;
          if (Math.hypot(e.clientX - this._downX, e.clientY - this._downY) > 4) {
            this._dragMoved = true;
            if (this.followPlayer) {
              this.followPlayer = false;
              this._updateMapToolbar();
            }
          }
          const worldPx = 256 * Math.pow(2, this.zoom);
          const cTile = latLonToTileFloat(this.centerLat, this.centerLon, 0);
          const ll = tileToLatLon(
            (((cTile.x - dx / worldPx) % 1) + 1) % 1,
            clamp(cTile.y - dy / worldPx, 0.02, 0.98),
            0,
          );
          this.centerLat = clamp(ll.lat, -80.0, 80.0);
          this.centerLon = wrapLonDeg(ll.lon);
          this._renderCurrent();
          return;
        }

        if (mx >= 0 && mx <= this._mapViewW && my >= 0 && my <= this._mapViewH) {
          const cursorLL = this._screenToLatLon(mx, my);
          if (this.elMapCoords) {
            const latTag = `${Math.abs(cursorLL.lat).toFixed(4)}°${cursorLL.lat >= 0 ? 'N' : 'S'}`;
            const lonTag = `${Math.abs(cursorLL.lon).toFixed(4)}°${cursorLL.lon >= 0 ? 'E' : 'W'}`;
            this.elMapCoords.textContent = `${latTag}, ${lonTag}`;
          }
          const hit = this._hitTestAirport(mx, my, 15);
          this._hoveredAirport = hit;
          this.mapCanvas.style.cursor = hit ? 'pointer' : 'grab';
          if (hit && this.elMapTooltip) {
            const pLL = this._getPlayerLatLon();
            const info = haversineKmAndBearing(pLL.lat, pLL.lon, hit.lat, hit.lon);
            const nm = info.distKm * 0.539957;
            this.elMapTooltip.style.display = 'block';
            this.elMapTooltip.style.left = `${clamp(mx + 16, 10, this._mapViewW - 230)}px`;
            this.elMapTooltip.style.top = `${clamp(my - 14, 10, this._mapViewH - 84)}px`;
            this.elMapTooltip.innerHTML = `
              <div class="tt-title">${hit.icao}${hit.iata ? '/' + hit.iata : ''} · ${hit.cnName}</div>
              <div class="tt-sub">${hit.province || ''} · ${(hit.runways?.length || 1)}条跑道 · 距本机 ${info.distKm.toFixed(1)}km (${nm.toFixed(0)}NM) · 方位 ${String(Math.round(info.bearingDeg)).padStart(3, '0')}°</div>
              <div class="tt-action">点击机场可设为“直飞目的地 (Direct-To)”</div>
            `;
          } else if (this.elMapTooltip) {
            this.elMapTooltip.style.display = 'none';
          }
        } else if (this.elMapTooltip) {
          this.elMapTooltip.style.display = 'none';
        }
      });

      window.addEventListener('mouseup', (e) => {
        if (!this._dragging) return;
        this._dragging = false;
        if (this._dragMoved || !this.open || this.activeTab !== 'map') return;

        const rect = this.mapCanvas.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        if (mx < 0 || mx > this._mapViewW || my < 0 || my > this._mapViewH) return;

        const hitAp = this._hitTestAirport(mx, my, 15);
        if (hitAp && this.callbacks.onDirectToAirport) {
          this.callbacks.onDirectToAirport(hitAp);
        }
      });

      this.mapCanvas.addEventListener(
        'wheel',
        (e) => {
          e.preventDefault();
          const rect = this.mapCanvas.getBoundingClientRect();
          const mx = e.clientX - rect.left;
          const my = e.clientY - rect.top;
          const beforeLL = this._screenToLatLon(mx, my);

          const delta = e.deltaY > 0 ? -0.55 : 0.55;
          this.zoom = clamp(this.zoom + delta, this.minZoom, this.maxZoom);

          // Zoom smoothly around cursor unless follow-player is locked
          if (!this.followPlayer) {
            const worldPx = 256 * Math.pow(2, this.zoom);
            const pTile = latLonToTileFloat(beforeLL.lat, beforeLL.lon, 0);
            const newCenterTileX = (((pTile.x - (mx - this._mapViewW * 0.5) / worldPx) % 1) + 1) % 1;
            const newCenterTileY = clamp(pTile.y - (my - this._mapViewH * 0.5) / worldPx, 0.02, 0.98);
            const cLL = tileToLatLon(newCenterTileX, newCenterTileY, 0);
            this.centerLat = clamp(cLL.lat, -80.0, 80.0);
            this.centerLon = wrapLonDeg(cLL.lon);
          }
          this._updateMapToolbar();
          this._renderCurrent();
        },
        { passive: false },
      );
    }

    window.addEventListener('resize', () => {
      if (this.open) this._resizeActiveCanvas();
    });

    this._updateMapToolbar();
    this._updateNdToolbar();
  }

  isOpen() {
    return this.open;
  }

  toggle(preferredTab = null) {
    if (this.open && (!preferredTab || preferredTab === this.activeTab)) {
      this.close();
      return false;
    }
    if (preferredTab) this.activeTab = preferredTab;
    this.show();
    return true;
  }

  /** Called immediately whenever a flight plan is created/updated in ESC Mission Planner or via Direct-To. */
  onFlightPlanUpdated(flightPlanLocal) {
    this._lastSidebarRefresh = 0;
    this._lastMissionBarRefresh = 0;
    if (flightPlanLocal?.legs?.length > 0) {
      this.ndShowRoute = true;
      this._pendingFitRoute = true;
      if (this._latestData) {
        this._latestData.flightPlanLocal = flightPlanLocal;
      }
      if (this.open && this.activeTab === 'map') {
        this.followPlayer = false;
        this._centerOnRoute();
        this._pendingFitRoute = false;
        this._updateMapToolbar();
      }
    } else {
      this._pendingFitRoute = false;
      this.followPlayer = true;
      this._updateMapToolbar();
    }
    this._updateNdToolbar();
    if (this.open && this._latestData) {
      this._updateMissionBar(this._latestData);
      this._renderCurrent();
    }
  }

  show() {
    this.open = true;
    // Clear any prior transient tile errors so reopening the map retries immediately
    for (const [k, v] of this.tileImages.entries()) {
      if (v && v._err) this.tileImages.delete(k);
    }
    this.overlay?.classList.add('open');
    this.toggleBtn?.classList.add('active');
    this._lastSidebarRefresh = 0;
    this._lastMissionBarRefresh = 0;
    if (this._pendingFitRoute && this._latestData?.flightPlanLocal?.legs?.length > 0) {
      this.followPlayer = false;
      this._centerOnRoute();
      this._pendingFitRoute = false;
      this._updateMapToolbar();
    } else if (this.followPlayer) {
      this._snapToPlayer();
    }
    this.setTab(this.activeTab);
  }

  close() {
    this.open = false;
    this._dragging = false;
    this.overlay?.classList.remove('open');
    this.toggleBtn?.classList.remove('active');
    if (this.elMapTooltip) this.elMapTooltip.style.display = 'none';
  }

  setTab(tab) {
    this.activeTab = tab === 'nd' ? 'nd' : 'map';
    for (const btn of this.tabBtns) {
      btn.classList.toggle('active', btn.dataset.mnTab === this.activeTab);
    }
    this.pageMap?.classList.toggle('active', this.activeTab === 'map');
    this.pageNd?.classList.toggle('active', this.activeTab === 'nd');
    if (this.elMapTooltip) this.elMapTooltip.style.display = 'none';
    if (this.activeTab === 'map' && this._latestData) {
      this._updateMissionBar(this._latestData);
    }
    requestAnimationFrame(() => {
      this._resizeActiveCanvas();
      this._renderCurrent();
    });
  }

  setNdRangeKm(rangeKm, notify = false) {
    const valid = ND_RANGES_KM.includes(rangeKm) ? rangeKm : 25;
    this.ndRangeKm = valid;
    this._updateNdToolbar();
    if (notify) this.callbacks.onNdRangeChange?.(valid);
    if (this.open && this.activeTab === 'nd') this._renderCurrent();
  }

  _updateMapToolbar() {
    if (this.elMapZoomVal) this.elMapZoomVal.textContent = `Z${this.zoom.toFixed(1)}`;
    this.elMapFollowBtn?.classList.toggle('active', this.followPlayer);
    this.elMapNpcBtn?.classList.toggle('active', this.showMapNpcs);
    this.elMapPatternBtn?.classList.toggle('active', this.showMapPattern);
    this.elMapTrailBtn?.classList.toggle('active', this.showMapTrail);
  }

  _updateNdToolbar() {
    const idx = ND_RANGES_KM.indexOf(this.ndRangeKm);
    if (this.elNdRangeVal) this.elNdRangeVal.textContent = `${this.ndRangeKm} km`;
    if (this.elNdZoomIn) this.elNdZoomIn.disabled = idx <= 0;
    if (this.elNdZoomOut) this.elNdZoomOut.disabled = idx >= ND_RANGES_KM.length - 1;
    for (const btn of this.elNdRangeBtns) {
      btn.classList.toggle('active', Number(btn.dataset.mnNdRange) === this.ndRangeKm);
    }
    for (const btn of this.elNdModeBtns) {
      btn.classList.toggle('active', btn.dataset.mnNdMode === this.ndMode);
    }
    for (const btn of this.elNdLayerBtns) {
      const l = btn.dataset.mnNdLayer;
      const on =
        (l === 'airports' && this.ndShowAirports) ||
        (l === 'npcs' && this.ndShowNpcs) ||
        (l === 'ils' && this.ndShowIls) ||
        (l === 'route' && this.ndShowRoute);
      btn.classList.toggle('active', on);
    }
  }

  _resizeActiveCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (this.activeTab === 'map' && this.mapCanvas?.parentElement) {
      const rect = this.mapCanvas.parentElement.getBoundingClientRect();
      const w = Math.max(480, Math.floor(rect.width));
      const h = Math.max(340, Math.floor(rect.height));
      this.mapCanvas.width = Math.round(w * dpr);
      this.mapCanvas.height = Math.round(h * dpr);
      this.mapCanvas.style.width = `${w}px`;
      this.mapCanvas.style.height = `${h}px`;
      this.mapCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this._mapViewW = w;
      this._mapViewH = h;
    } else if (this.activeTab === 'nd' && this.ndCanvas?.parentElement) {
      const rect = this.ndCanvas.parentElement.getBoundingClientRect();
      const w = Math.max(360, Math.floor(rect.width));
      const h = Math.max(360, Math.floor(rect.height));
      this.ndCanvas.width = Math.round(w * dpr);
      this.ndCanvas.height = Math.round(h * dpr);
      this.ndCanvas.style.width = `${w}px`;
      this.ndCanvas.style.height = `${h}px`;
      this.ndCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this._ndViewW = w;
      this._ndViewH = h;
    }
  }

  _getPlayerLatLon() {
    const d = this._latestData;
    if (d?.physics && d?.projection) {
      return d.projection.xzToLatLon(d.physics.position.x, d.physics.position.z);
    }
    return { lat: this.centerLat, lon: this.centerLon };
  }

  _snapToPlayer() {
    const ll = this._getPlayerLatLon();
    this.centerLat = ll.lat;
    this.centerLon = ll.lon;
  }

  _centerOnRoute() {
    const d = this._latestData;
    if (!d) return;
    const pts = [];
    if (d.flightPlanLocal?.departure?.lat != null) {
      pts.push({ lat: d.flightPlanLocal.departure.lat, lon: d.flightPlanLocal.departure.lon });
    }
    if (d.flightPlanLocal?.legs?.length) {
      pts.push(this._getPlayerLatLon());
      for (const lg of d.flightPlanLocal.legs) {
        if (lg.lat != null && lg.lon != null) pts.push({ lat: lg.lat, lon: lg.lon });
      }
    } else {
      pts.push(this._getPlayerLatLon());
      if (d.airport) pts.push({ lat: d.airport.lat, lon: d.airport.lon });
    }
    if (pts.length <= 1) {
      this._snapToPlayer();
      this.zoom = 10.0;
      return;
    }
    let minMx = Infinity, maxMx = -Infinity, minMy = Infinity, maxMy = -Infinity;
    let prevUnwrappedX = null;
    let prevRawModX = null;
    for (const p of pts) {
      const m = latLonToTileFloat(p.lat, p.lon, 0);
      let ux = m.x;
      if (prevUnwrappedX !== null) {
        let dx = m.x - prevRawModX;
        if (dx > 0.5) dx -= 1;
        if (dx < -0.5) dx += 1;
        ux = prevUnwrappedX + dx;
      }
      prevUnwrappedX = ux;
      prevRawModX = m.x;
      if (ux < minMx) minMx = ux;
      if (ux > maxMx) maxMx = ux;
      if (m.y < minMy) minMy = m.y;
      if (m.y > maxMy) maxMy = m.y;
    }
    const midWrappedX = ((((minMx + maxMx) * 0.5) % 1) + 1) % 1;
    const centerLL = tileToLatLon(midWrappedX, (minMy + maxMy) * 0.5, 0);
    this.centerLat = clamp(centerLL.lat, -80.0, 80.0);
    this.centerLon = wrapLonDeg(centerLL.lon);

    const viewW = this._mapViewW || this.mapCanvas?.parentElement?.clientWidth || 900;
    const viewH = this._mapViewH || this.mapCanvas?.parentElement?.clientHeight || 560;
    const padX = Math.max(88, viewW * 0.13);
    const padY = Math.max(74, viewH * 0.14);
    const availW = Math.max(120, viewW - padX * 2);
    const availH = Math.max(120, viewH - padY * 2);

    const spanMx = Math.max(maxMx - minMx, 1e-6);
    const spanMy = Math.max(maxMy - minMy, 1e-6);
    const zX = Math.log2(availW / (256 * spanMx));
    const zY = Math.log2(availH / (256 * spanMy));
    this.zoom = clamp(Math.min(zX, zY), this.minZoom, 12.2);
  }

  /** Called every animation frame from FlightSimulatorApp._loop(). Zero canvas work when closed! */
  update(data) {
    this._latestData = data;
    if (!this.open) return;

    const { physics } = data;
    if (this.elLiveStrip && physics) {
      const hdgStr = String(Math.round(physics.headingDeg) % 360).padStart(3, '0');
      const iasKt = Math.round((physics.iasMs ?? physics.airspeedMs) * MS_TO_KT);
      const gsKt = Math.round(physics.groundSpeedMs * MS_TO_KT);
      const altFt = Math.round(physics.altitudeM * M_TO_FT);
      const vsFpm = Math.round(physics.verticalSpeedMs * M_TO_FT * 60);
      const fuelTxt = physics.fuelEnabled
        ? ` · FUEL ${Math.round(clamp((physics.fuelKg / Math.max(0.01, physics.fuelCapacityKg || 1)) * 100, 0, 100))}%`
        : '';
      this.elLiveStrip.textContent = `HDG ${hdgStr}° · IAS ${iasKt} KT · GS ${gsKt} KT · ALT ${altFt} FT · V/S ${vsFpm >= 0 ? '+' : ''}${vsFpm}${fuelTxt}`;
    }

    if (this.activeTab === 'map' && this.followPlayer && !this._dragging) {
      this._snapToPlayer();
    }

    const now = performance.now();
    if (this.activeTab === 'map' && now - this._lastMissionBarRefresh > 250) {
      this._lastMissionBarRefresh = now;
      this._updateMissionBar(data);
    }

    this._renderCurrent();
  }

  /** Computes remaining route distance from current aircraft position through active & upcoming legs. */
  _computeRouteStats(data) {
    const fp = data?.flightPlanLocal;
    if (!fp?.legs?.length || !data?.physics || !data?.projection) return null;
    const legs = fp.legs;
    const activeIdx = clamp(fp.activeLegIndex || 0, 0, legs.length - 1);
    const pLL = data.projection.xzToLatLon(data.physics.position.x, data.physics.position.z);

    let remainKm = 0;
    let prev = pLL;
    const legMetrics = [];
    for (let i = 0; i < legs.length; i++) {
      const lg = legs[i];
      if (i < activeIdx) {
        legMetrics.push({ distKm: 0, bearingDeg: 0, passed: true, active: false });
      } else {
        const m = haversineKmAndBearing(prev.lat, prev.lon, lg.lat, lg.lon);
        remainKm += m.distKm;
        legMetrics.push({ distKm: m.distKm, bearingDeg: m.bearingDeg, passed: false, active: i === activeIdx });
        prev = lg;
      }
    }
    const speedKmh = Math.max(220, data.physics.groundSpeedMs * 3.6);
    const eteMin = Math.max(1, Math.round((remainKm / speedKmh) * 60));
    return { legs, activeIdx, remainKm, eteMin, legMetrics };
  }

  _updateMissionBar(data) {
    if (!this.elMissionBar) return;
    const fp = data?.flightPlanLocal;
    const stats = this._computeRouteStats(data);
    if (!fp || !stats) {
      this.elMissionBar.classList.add('hidden');
      return;
    }
    this.elMissionBar.classList.remove('hidden');
    const isTransfer = fp.mode === 'transfer' && Boolean(fp.destinationIcao);
    if (this.elMissionBadge) {
      this.elMissionBadge.textContent = isTransfer ? '转场任务' : '自由航线';
      this.elMissionBadge.className = `mn-mission-badge${isTransfer ? ' is-transfer' : ''}`;
    }
    if (this.elMissionApproachBadge) {
      if (fp.approachShort) {
        this.elMissionApproachBadge.style.display = 'inline-block';
        this.elMissionApproachBadge.textContent = `进近: ${fp.approachShort}`;
      } else {
        this.elMissionApproachBadge.style.display = 'none';
      }
    }
    const depCode = fp.departure?.icao || data.airport?.icao || '起点';
    const seq = [depCode, ...stats.legs.map((l) => l.shortName || l.name)].join(' → ');
    if (this.elMissionRoute) this.elMissionRoute.textContent = seq;
    const curLeg = stats.legs[stats.activeIdx];
    const curDist = stats.legMetrics[stats.activeIdx]?.distKm ?? 0;
    if (this.elMissionStats) {
      this.elMissionStats.textContent = `当前 ${curLeg.shortName || curLeg.name} (${curDist.toFixed(1)}km) · 剩余总程 ${stats.remainKm.toFixed(1)}km · 约 ${stats.eteMin} min`;
    }
  }

  _renderCurrent() {
    if (!this.open || !this._latestData) return;
    if (this.activeTab === 'map') {
      if (!this._mapViewW) this._resizeActiveCanvas();
      this._renderSatelliteMap(this._latestData);
    } else {
      if (!this._ndViewW) this._resizeActiveCanvas();
      this._renderEnlargedND(this._latestData);
    }
  }

  // =========================================================================
  // TAB 1: ENLARGED LIVE SATELLITE MAP
  // =========================================================================

  _latLonToScreen(lat, lon) {
    const worldPx = 256 * Math.pow(2, this.zoom);
    const c = latLonToTileFloat(this.centerLat, this.centerLon, 0);
    const p = latLonToTileFloat(lat, lon, 0);
    let dx = p.x - c.x;
    if (dx > 0.5) dx -= 1;
    if (dx < -0.5) dx += 1;
    return {
      x: this._mapViewW * 0.5 + dx * worldPx,
      y: this._mapViewH * 0.5 + (p.y - c.y) * worldPx,
    };
  }

  _screenToLatLon(sx, sy) {
    const worldPx = 256 * Math.pow(2, this.zoom);
    const c = latLonToTileFloat(this.centerLat, this.centerLon, 0);
    const tx = (((c.x + (sx - this._mapViewW * 0.5) / worldPx) % 1) + 1) % 1;
    const ty = clamp(c.y + (sy - this._mapViewH * 0.5) / worldPx, 0.005, 0.995);
    return tileToLatLon(tx, ty, 0);
  }

  _traceShortestRoute(ctx, pts, stepsPerSeg = 20) {
    if (!pts || pts.length < 2) return;
    const worldPx = 256 * Math.pow(2, this.zoom);
    const wrapThreshold = worldPx * 0.45;
    let prevSp = null;
    ctx.beginPath();
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const dLon = shortestDeltaLonDeg(a.lon, b.lon);
      for (let s = i === 0 ? 0 : 1; s <= stepsPerSeg; s++) {
        const t = s / stepsPerSeg;
        const lat = lerp(a.lat, b.lat, t);
        const lon = wrapLonDeg(a.lon + dLon * t);
        const sp = this._latLonToScreen(lat, lon);
        if (!prevSp || Math.abs(sp.x - prevSp.x) > wrapThreshold) {
          ctx.moveTo(sp.x, sp.y);
        } else {
          ctx.lineTo(sp.x, sp.y);
        }
        prevSp = sp;
      }
    }
  }

  _hitTestAirport(mx, my, radiusPx) {
    const airports = this._latestData?.airports || [];
    let best = null;
    let bestD = radiusPx;
    for (const ap of airports) {
      const s = this._latLonToScreen(ap.lat, ap.lon);
      const d = Math.hypot(s.x - mx, s.y - my);
      if (d < bestD) {
        bestD = d;
        best = ap;
      }
    }
    return best;
  }

  _getTileImage(z, x, y, allowOnline = false) {
    const maxIdx = (1 << z) - 1;
    if (x < 0 || x > maxIdx || y < 0 || y > maxIdx) return null;

    const key = `${z}/${x}/${y}`;
    const cached = this.tileImages.get(key);
    if (cached && cached !== 'loading' && !cached._err) return cached;
    if (cached === 'loading') return null;
    if (cached && cached._err) {
      // Allow automatic retry after brief cooldown so transient hiccups never leave permanent black maps!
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
      if (this.open && this.activeTab === 'map') this._renderCurrent();
    };
    img.onerror = () => {
      this.tileImages.set(key, { _err: true, retryAt: performance.now() + 4000 });
      if (hasOffline && this.open && this.activeTab === 'map') {
        setTimeout(() => {
          if (this.open && this.activeTab === 'map') this._renderCurrent();
        }, 4100);
      }
    };
    img.src = hasOffline ? `./terrain/satellite/${z}/${x}/${y}.jpg` : ONLINE_ESRI_SAT_URL(z, x, y);
    return null;
  }

  /** Draw a tile layer at exact integer zoom `drawZ` mapped onto continuous `this.zoom`. */
  _drawTileLayer(ctx, w, h, drawZ, allowOnline = false) {
    const tilePx = 256 * Math.pow(2, this.zoom - drawZ);
    const c = latLonToTileFloat(this.centerLat, this.centerLon, drawZ);
    const n = 1 << drawZ;

    if (!allowOnline && this.zoom < drawZ) {
      const set = this.availableTiles.get(drawZ);
      if (!set) return;
      for (const entry of set) {
        const [xs, ys] = entry.split('/');
        const tx = Number(xs);
        const ty = Number(ys);
        const dy = h * 0.5 + (ty - c.y) * tilePx;
        if (dy + tilePx < 0 || dy > h) continue;
        for (const shift of [-n, 0, n]) {
          const dx = w * 0.5 + (tx + shift - c.x) * tilePx;
          if (dx + tilePx < 0 || dx > w) continue;
          const img = this._getTileImage(drawZ, tx, ty, false);
          if (img) ctx.drawImage(img, dx, dy, tilePx + 0.85, tilePx + 0.85);
        }
      }
      return;
    }

    const halfTilesX = Math.ceil(w / (2 * tilePx)) + 1;
    const halfTilesY = Math.ceil(h / (2 * tilePx)) + 1;
    const minRawTx = Math.floor(c.x) - halfTilesX;
    const maxRawTx = Math.floor(c.x) + halfTilesX;
    const minTy = Math.max(0, Math.floor(c.y) - halfTilesY);
    const maxTy = Math.min(n - 1, Math.floor(c.y) + halfTilesY);

    for (let rawTx = minRawTx; rawTx <= maxRawTx; rawTx++) {
      const tx = ((rawTx % n) + n) % n;
      for (let ty = minTy; ty <= maxTy; ty++) {
        const img = this._getTileImage(drawZ, tx, ty, allowOnline);
        if (!img) continue;
        const dx = w * 0.5 + (rawTx - c.x) * tilePx;
        const dy = h * 0.5 + (ty - c.y) * tilePx;
        ctx.drawImage(img, dx, dy, tilePx + 0.85, tilePx + 0.85);
      }
    }
  }

  _renderSatelliteMap(data) {
    const ctx = this.mapCtx;
    const w = this._mapViewW;
    const h = this._mapViewH;
    if (!ctx || !w || !h) return;

    const { physics, projection, airport, airports, runwaysLocal, destRunwaysLocal, flightPlanLocal, npcs, landingGuidance, trailPts } = data;
    const playerLL = projection.xzToLatLon(physics.position.x, physics.position.z);

    ctx.fillStyle = '#081321';
    ctx.fillRect(0, 0, w, h);

    // 1. Hierarchical ESRI satellite tiles (z=2..5 global fallback + z=6..14 offline high-res):
    const targetZ = clamp(Math.floor(this.zoom), 2, 14);
    if (targetZ < 6) {
      if (targetZ > 2) this._drawTileLayer(ctx, w, h, 2, true);
      this._drawTileLayer(ctx, w, h, targetZ, true);
      this._drawTileLayer(ctx, w, h, 6, false);
    } else {
      const baseZ = Math.min(targetZ, 10);
      if (baseZ > 6) this._drawTileLayer(ctx, w, h, 6, false);
      if (baseZ > 7) this._drawTileLayer(ctx, w, h, 7, false);
      if (baseZ > 8) this._drawTileLayer(ctx, w, h, 8, false);
      this._drawTileLayer(ctx, w, h, baseZ, true);
      for (let z = baseZ + 1; z <= targetZ; z++) {
        this._drawTileLayer(ctx, w, h, z, false);
      }
    }

    // Subtle dark aviation chart veil for crisp symbology contrast
    ctx.fillStyle = 'rgba(6, 14, 26, 0.34)';
    ctx.fillRect(0, 0, w, h);

    // 2. Lat/Lon Graticule Grid (adaptive step based on zoom)
    const gridStep =
      this.zoom >= 11.5
        ? 0.1
        : this.zoom >= 9.5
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
    const worldPxGrid = 256 * Math.pow(2, this.zoom);
    const halfSpanDeg = (w / (2 * worldPxGrid)) * 360;
    const lonStart = Math.floor((this.centerLon - halfSpanDeg) / gridStep) * gridStep;
    const lonEnd = Math.ceil((this.centerLon + halfSpanDeg) / gridStep) * gridStep;

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
    ctx.lineWidth = 1;
    ctx.font = '10px Consolas, monospace';
    ctx.fillStyle = 'rgba(148, 163, 184, 0.65)';
    for (let lat = latStart; lat <= latEnd + 1e-6; lat += gridStep) {
      const p1 = this._latLonToScreen(lat, this.centerLon);
      if (p1.y < -4 || p1.y > h + 4) continue;
      ctx.beginPath();
      ctx.moveTo(0, p1.y);
      ctx.lineTo(w, p1.y);
      ctx.stroke();
      const absLat = Math.abs(lat).toFixed(gridStep < 1 ? 1 : 0);
      const latTag = Math.abs(lat) < 1e-6 ? '0°' : `${absLat}°${lat > 0 ? 'N' : 'S'}`;
      ctx.fillText(latTag, 8, p1.y - 4);
    }
    for (let rawLon = lonStart; rawLon <= lonEnd + 1e-6; rawLon += gridStep) {
      const px = w * 0.5 + ((rawLon - this.centerLon) / 360) * worldPxGrid;
      if (px < -4 || px > w + 4) continue;
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, h);
      ctx.stroke();
      const wl = wrapLonDeg(rawLon);
      const absLon = Math.abs(wl).toFixed(gridStep < 1 ? 1 : 0);
      const lonTag = Math.abs(wl) < 1e-6 ? '0°' : Math.abs(Math.abs(wl) - 180) < 1e-4 ? '180°' : `${absLon}°${wl > 0 ? 'E' : 'W'}`;
      ctx.fillText(lonTag, px + 4, h - 8);
    }

    const xzToScreen = (wx, wz) => {
      const ll = projection.xzToLatLon(wx, wz);
      return this._latLonToScreen(ll.lat, ll.lon);
    };

    // 3. Draw Active & Destination Airport Runways (especially crisp when zoomed in z >= 10)
    if (runwaysLocal && runwaysLocal.length) {
      for (let i = 0; i < runwaysLocal.length; i++) {
        const rwy = runwaysLocal[i];
        const p1 = xzToScreen(rwy.leX, rwy.leZ);
        const p2 = xzToScreen(rwy.heX, rwy.heZ);
        ctx.strokeStyle = i === data.activeRunwayIndex ? '#4ade80' : '#cbd5e1';
        ctx.lineWidth = this.zoom >= 12 ? 4.2 : 2.6;
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();
      }
    }
    if (destRunwaysLocal && destRunwaysLocal.length) {
      for (const rwy of destRunwaysLocal) {
        const p1 = xzToScreen(rwy.leX, rwy.leZ);
        const p2 = xzToScreen(rwy.heX, rwy.heZ);
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = this.zoom >= 12 ? 4.2 : 2.8;
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();
      }
    }

    // 4. Draw 5-Leg ILS Pattern & Extended Centerline on Map
    if (this.showMapPattern && landingGuidance?.enabled && landingGuidance.pattern) {
      const pat = landingGuidance.pattern;
      const gRwy = landingGuidance.runway;
      const strokeWorldPts = (pts, color, width = 2, dash = []) => {
        if (!pts || pts.length < 2) return;
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.setLineDash(dash);
        ctx.beginPath();
        pts.forEach((p, idx) => {
          const sp = xzToScreen(p.x, p.z);
          if (idx === 0) ctx.moveTo(sp.x, sp.y);
          else ctx.lineTo(sp.x, sp.y);
        });
        ctx.stroke();
        ctx.setLineDash([]);
      };

      strokeWorldPts(pat.downwindPts, 'rgba(56, 189, 248, 0.88)', 2.0, [6, 4]);
      strokeWorldPts(pat.arcBasePts, 'rgba(251, 191, 36, 0.92)', 2.0);
      strokeWorldPts(pat.basePts, 'rgba(251, 191, 36, 0.92)', 2.2, [6, 4]);
      strokeWorldPts(pat.arcFinalPts, 'rgba(251, 191, 36, 0.95)', 2.2);
      strokeWorldPts(pat.finalPts, 'rgba(74, 222, 128, 0.96)', 2.6);

      // Extended ILS centerline
      const pExt = xzToScreen(gRwy.threshX - gRwy.dir.x * 18000, gRwy.threshZ - gRwy.dir.z * 18000);
      const pFin = xzToScreen(pat.points.pFinalIntercept.x, pat.points.pFinalIntercept.z);
      ctx.strokeStyle = 'rgba(74, 222, 128, 0.42)';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([4, 5]);
      ctx.beginPath();
      ctx.moveTo(pExt.x, pExt.y);
      ctx.lineTo(pFin.x, pFin.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 5. Draw Active Flight Plan Route (Departure -> Passed Waypoints -> Active Leg -> Upcoming Legs -> Destination)
    const destIcao = flightPlanLocal?.destinationIcao || null;
    if (flightPlanLocal && flightPlanLocal.legs && flightPlanLocal.legs.length > 0) {
      const legs = flightPlanLocal.legs;
      const activeIdx = clamp(flightPlanLocal.activeLegIndex || 0, 0, legs.length - 1);
      const pPlayer = this._latLonToScreen(playerLL.lat, playerLL.lon);
      const depAp = flightPlanLocal.departure || airport;

      // 5a. Planned full backbone (Departure -> all legs) subtly shown for passed segments
      if (depAp && activeIdx > 0) {
        ctx.save();
        ctx.strokeStyle = 'rgba(192, 132, 252, 0.35)';
        ctx.lineWidth = 1.8;
        ctx.setLineDash([4, 4]);
        this._traceShortestRoute(ctx, [depAp, ...legs.slice(0, activeIdx + 1)]);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }

      // 5b. Active leg (aircraft -> active waypoint) with bright magenta glow
      const actLeg = legs[activeIdx];
      ctx.save();
      ctx.strokeStyle = 'rgba(232, 121, 249, 0.36)';
      ctx.lineWidth = 6.5;
      this._traceShortestRoute(ctx, [playerLL, actLeg]);
      ctx.stroke();

      ctx.strokeStyle = '#f0abfc';
      ctx.lineWidth = 2.6;
      ctx.stroke();

      // 5c. Remaining upcoming legs (active -> ... -> destination)
      if (legs.length > activeIdx + 1) {
        ctx.strokeStyle = 'rgba(217, 70, 239, 0.32)';
        ctx.lineWidth = 5.5;
        ctx.lineJoin = 'round';
        this._traceShortestRoute(ctx, legs.slice(activeIdx));
        ctx.stroke();

        ctx.strokeStyle = '#e879f9';
        ctx.lineWidth = 2.2;
        ctx.stroke();
      }
      ctx.restore();

      // 5d. Midpoint distance & bearing labels on active + upcoming segments
      const drawLegTag = (fromLL, toLL) => {
        const sa = this._latLonToScreen(fromLL.lat, fromLL.lon);
        const sb = this._latLonToScreen(toLL.lat, toLL.lon);
        if (Math.hypot(sb.x - sa.x, sb.y - sa.y) < 68) return;
        const midLat = (fromLL.lat + toLL.lat) * 0.5;
        const midLon = wrapLonDeg(fromLL.lon + shortestDeltaLonDeg(fromLL.lon, toLL.lon) * 0.5);
        const sm = this._latLonToScreen(midLat, midLon);
        const midX = sm.x;
        const midY = sm.y;
        const legInfo = haversineKmAndBearing(fromLL.lat, fromLL.lon, toLL.lat, toLL.lon);
        const tag = `${legInfo.distKm.toFixed(legInfo.distKm < 10 ? 1 : 0)}km · ${String(Math.round(legInfo.bearingDeg)).padStart(3, '0')}°`;
        ctx.font = 'bold 10px Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const tw = ctx.measureText(tag).width + 10;
        ctx.fillStyle = 'rgba(15, 23, 42, 0.86)';
        ctx.fillRect(midX - tw * 0.5, midY - 8.5, tw, 17);
        ctx.strokeStyle = 'rgba(232, 121, 249, 0.55)';
        ctx.lineWidth = 1;
        ctx.strokeRect(midX - tw * 0.5, midY - 8.5, tw, 17);
        ctx.fillStyle = '#f5d0fe';
        ctx.fillText(tag, midX, midY);
      };
      drawLegTag(playerLL, actLeg);
      for (let i = activeIdx; i < legs.length - 1; i++) {
        drawLegTag(legs[i], legs[i + 1]);
      }

      // 5e. Waypoint Diamonds (passed dimmed, active haloed, destination gold)
      for (let i = 0; i < legs.length; i++) {
        const lg = legs[i];
        const sp = this._latLonToScreen(lg.lat, lg.lon);
        const isPassed = i < activeIdx;
        const isActive = i === activeIdx;
        ctx.save();
        ctx.translate(sp.x, sp.y);
        if (isActive) {
          ctx.beginPath();
          ctx.arc(0, 0, 12, 0, Math.PI * 2);
          ctx.fillStyle = lg.isDestination ? 'rgba(250, 204, 21, 0.24)' : 'rgba(240, 171, 252, 0.25)';
          ctx.fill();
        }
        ctx.fillStyle = isPassed
          ? 'rgba(148, 163, 184, 0.55)'
          : lg.isDestination
            ? '#facc15'
            : isActive
              ? '#f0abfc'
              : '#c084fc';
        ctx.strokeStyle = isPassed ? '#94a3b8' : '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(0, -6.5);
        ctx.lineTo(6.5, 0);
        ctx.lineTo(0, 6.5);
        ctx.lineTo(-6.5, 0);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Only draw waypoint label for non-destination legs (destination airport gets its own prominent label below)
        if (!lg.isDestination) {
          ctx.font = isActive ? 'bold 11px Consolas, "PingFang SC", sans-serif' : '10.5px Consolas, "PingFang SC", sans-serif';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          const prefix = lg.isRefuelStop ? '⛽' : isPassed ? '✓' : `${i + 1}:`;
          const lbl = `${prefix}${lg.shortName || lg.name}${lg.isRefuelStop && lg.refuelCompleted ? '✓' : ''}`;
          const tw = ctx.measureText(lbl).width + 8;
          ctx.fillStyle = 'rgba(15, 23, 42, 0.84)';
          ctx.fillRect(9, -9, tw, 18);
          ctx.fillStyle = lg.isRefuelStop
            ? lg.refuelCompleted ? '#86efac' : '#fde68a'
            : isPassed ? '#94a3b8' : isActive ? '#fdf4ff' : '#e9d5ff';
          ctx.fillText(lbl, 13, 0);
        }
        ctx.restore();
      }
    }

    // 6. Draw Airports
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (const ap of airports || []) {
      const s = this._latLonToScreen(ap.lat, ap.lon);
      if (s.x < -40 || s.x > w + 40 || s.y < -40 || s.y > h + 40) continue;

      const isDep = ap.icao === airport?.icao;
      const isDest = ap.icao === destIcao;
      const isHover = this._hoveredAirport?.icao === ap.icao;
      const isMajor = ap.featured || ap.type === 'large_airport';
      if (!isMajor && !isDep && !isDest && !isHover && this.zoom < 8.5) continue;

      const col = isDest ? '#facc15' : isDep ? '#4ade80' : '#38bdf8';
      const r = isDep || isDest || isHover ? 6.5 : isMajor ? 4.8 : 3.4;

      if (isDep || isDest || isHover) {
        ctx.beginPath();
        ctx.arc(s.x, s.y, r + 5.5, 0, Math.PI * 2);
        ctx.fillStyle = isDest
          ? 'rgba(250, 204, 21, 0.28)'
          : isDep
            ? 'rgba(74, 222, 128, 0.25)'
            : 'rgba(56, 189, 248, 0.25)';
        ctx.fill();
      }

      ctx.beginPath();
      ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
      ctx.fillStyle = '#07111e';
      ctx.fill();
      ctx.strokeStyle = col;
      ctx.lineWidth = isDep || isDest ? 2.2 : 1.5;
      ctx.stroke();

      if (isDep || isDest || isHover || (isMajor && this.zoom >= 7.4) || this.zoom >= 9.2) {
        ctx.font = isDep || isDest ? 'bold 11px Consolas, "PingFang SC", sans-serif' : '10.5px Consolas, "PingFang SC", sans-serif';
        const shortCn = (ap.cnName || '').replace(/国际机场|机场/g, '');
        const lbl = isDest
          ? `终 ${ap.icao} ${shortCn}`
          : isDep
            ? `起 ${ap.icao} ${shortCn}`
            : `${ap.icao} ${shortCn}`;
        const lw = ctx.measureText(lbl).width + 8;
        ctx.fillStyle = 'rgba(7, 13, 24, 0.8)';
        ctx.fillRect(s.x + r + 4, s.y - 8.5, lw, 17);
        ctx.fillStyle = col;
        ctx.fillText(lbl, s.x + r + 8, s.y);
      }
    }

    // 7. Draw Full Lossless Flight Track Trail (screen-space decimated for 60fps even on 1000+ km flights)
    if (this.showMapTrail && trailPts && trailPts.length > 0) {
      ctx.save();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.88)';
      ctx.lineWidth = 2.2;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      const trailWrapThreshold = 256 * Math.pow(2, this.zoom) * 0.45;
      const firstSp = this._latLonToScreen(trailPts[0].lat, trailPts[0].lon);
      ctx.beginPath();
      ctx.moveTo(firstSp.x, firstSp.y);
      let lastX = firstSp.x;
      let lastY = firstSp.y;
      for (let i = 1; i < trailPts.length; i++) {
        const sp = this._latLonToScreen(trailPts[i].lat, trailPts[i].lon);
        const dx = sp.x - lastX;
        const dy = sp.y - lastY;
        if (Math.abs(dx) > trailWrapThreshold) {
          ctx.moveTo(sp.x, sp.y);
          lastX = sp.x;
          lastY = sp.y;
        } else if (dx * dx + dy * dy >= 1.8) {
          ctx.lineTo(sp.x, sp.y);
          lastX = sp.x;
          lastY = sp.y;
        }
      }
      const curSp = this._latLonToScreen(playerLL.lat, playerLL.lon);
      if (Math.abs(curSp.x - lastX) > trailWrapThreshold) {
        ctx.moveTo(curSp.x, curSp.y);
      } else {
        ctx.lineTo(curSp.x, curSp.y);
      }
      ctx.stroke();

      // Subtle origin dot at trail start so full flight history from departure is clearly anchored
      if (firstSp.x >= -10 && firstSp.x <= w + 10 && firstSp.y >= -10 && firstSp.y <= h + 10) {
        ctx.fillStyle = '#38bdf8';
        ctx.strokeStyle = '#07111e';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(firstSp.x, firstSp.y, 3.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }

    // 8. Draw Live NPC Traffic Aircraft on Map
    if (this.showMapNpcs && npcs && npcs.length) {
      const playerAltFt = physics.altitudeM * M_TO_FT;
      ctx.font = '10px Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      for (const n of npcs) {
        const sp = xzToScreen(n.x, n.z);
        if (sp.x < -20 || sp.x > w + 20 || sp.y < -20 || sp.y > h + 20) continue;

        const relAltHund = Math.round((n.altFt - playerAltFt) / 100);
        const distM = Math.hypot(n.x - physics.position.x, n.z - physics.position.z);
        const isClose = distM < 4500 && Math.abs(relAltHund) < 12;
        const col = isClose ? '#fbbf24' : '#7dd3fc';

        ctx.save();
        ctx.translate(sp.x, sp.y);
        ctx.rotate(n.headingDeg * DEG2RAD);
        ctx.strokeStyle = col;
        ctx.fillStyle = col;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(0, -6);
        ctx.lineTo(0, 5);
        ctx.moveTo(-5, 0);
        ctx.lineTo(5, 0);
        ctx.moveTo(-2.5, 4);
        ctx.lineTo(2.5, 4);
        ctx.stroke();
        ctx.restore();

        if (this.zoom >= 8.8 || isClose) {
          const altTag = `${relAltHund >= 0 ? '+' : ''}${relAltHund}`;
          const tag = `${n.callsign} ${altTag}`;
          ctx.fillStyle = 'rgba(7, 13, 24, 0.72)';
          const tw = ctx.measureText(tag).width + 6;
          ctx.fillRect(sp.x + 8, sp.y - 7, tw, 14);
          ctx.fillStyle = col;
          ctx.fillText(tag, sp.x + 11, sp.y);
        }
      }
    }

    // 9. Draw Player 30s Curved Trend Vector & Aircraft Symbol
    const ps = this._latLonToScreen(playerLL.lat, playerLL.lon);
    if (!physics.onGround && physics.groundSpeedMs > 15) {
      const gs = physics.groundSpeedMs;
      const omegaRad = (physics.yawRate || 0) * DEG2RAD;
      let wx = physics.position.x;
      let wz = physics.position.z;
      let hdgRad = physics.headingDeg * DEG2RAD;
      ctx.save();
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.72)';
      ctx.lineWidth = 1.8;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(ps.x, ps.y);
      const stepSec = 2.0;
      for (let i = 0; i < 15; i++) {
        hdgRad += omegaRad * stepSec;
        wx += Math.sin(hdgRad) * gs * stepSec;
        wz -= Math.cos(hdgRad) * gs * stepSec;
        const tp = xzToScreen(wx, wz);
        ctx.lineTo(tp.x, tp.y);
      }
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    // Player Aircraft Marker (bright gold with subtle glow)
    ctx.save();
    ctx.translate(ps.x, ps.y);
    ctx.rotate(physics.headingDeg * DEG2RAD);
    ctx.beginPath();
    ctx.arc(0, 0, 14, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(250, 204, 21, 0.16)';
    ctx.fill();

    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 4.2;
    ctx.beginPath();
    ctx.moveTo(0, -11);
    ctx.lineTo(0, 10);
    ctx.moveTo(-10, 0);
    ctx.lineTo(10, 0);
    ctx.moveTo(-4.5, 8);
    ctx.lineTo(4.5, 8);
    ctx.stroke();

    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.restore();

    // 10. Dynamic Map Scale Bar (bottom-left)
    const metersPerPx = (156543.03392 * Math.cos(this.centerLat * DEG2RAD)) / Math.pow(2, this.zoom);
    const targetBarPx = 110;
    const rawMeters = metersPerPx * targetBarPx;
    const niceSteps = [200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000];
    let niceM = niceSteps[0];
    for (const st of niceSteps) {
      if (st <= rawMeters * 1.25) niceM = st;
    }
    const barPx = niceM / metersPerPx;
    const bx = 14;
    const by = h - 22;
    ctx.fillStyle = 'rgba(9, 15, 27, 0.8)';
    ctx.fillRect(bx - 6, by - 16, barPx + 12, 24);
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(bx, by - 4);
    ctx.lineTo(bx, by);
    ctx.lineTo(bx + barPx, by);
    ctx.lineTo(bx + barPx, by - 4);
    ctx.stroke();
    ctx.fillStyle = '#e2e8f0';
    ctx.font = 'bold 10px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(niceM >= 1000 ? `${niceM / 1000} km` : `${niceM} m`, bx + barPx * 0.5, by - 3);
  }

  // =========================================================================
  // TAB 2: ENLARGED NAVIGATION DISPLAY (ND - 360° ROSE & 120° ARC)
  // =========================================================================

  _renderEnlargedND(data) {
    const ctx = this.ndCtx;
    const w = this._ndViewW;
    const h = this._ndViewH;
    if (!ctx || !w || !h) return;

    const { physics, airport, runwaysLocal, destRunwaysLocal, allAirportsLocal, flightPlanLocal, npcs, wind, landingGuidance, activeRunwayIndex } = data;
    const isArc = this.ndMode === 'arc';

    const cx = w * 0.5;
    const cy = isArc ? h * 0.84 : h * 0.53;
    const radius = isArc ? Math.min(w * 0.45, h * 0.72) : Math.min(w, h) * 0.415;
    const rangeM = this.ndRangeKm * 1000;
    const pxPerM = radius / rangeM;

    ctx.clearRect(0, 0, w, h);

    // Avionics CRT/OLED dark glass frame
    ctx.fillStyle = '#060f1a';
    ctx.beginPath();
    ctx.roundRect(2, 2, w - 4, h - 4, 10);
    ctx.fill();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.24)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Subtle concentric range rings with km labels
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.22)';
    ctx.lineWidth = 1;
    ctx.font = '10.5px Consolas, monospace';
    ctx.fillStyle = 'rgba(125, 211, 252, 0.75)';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const ringFracs = [0.25, 0.5, 0.75, 1.0];
    for (const frac of ringFracs) {
      const rr = radius * frac;
      ctx.beginPath();
      if (isArc) {
        ctx.arc(cx, cy, rr, -Math.PI * 0.88, -Math.PI * 0.12);
      } else {
        ctx.arc(cx, cy, rr, 0, Math.PI * 2);
      }
      ctx.stroke();

      if (frac === 0.5 || frac === 1.0) {
        const kmVal = this.ndRangeKm * frac;
        const lbl = kmVal < 10 ? `${kmVal.toFixed(1)}km` : `${Math.round(kmVal)}km`;
        const lx = cx + rr * Math.sin(0.55) + 4;
        const ly = cy - rr * Math.cos(0.55);
        ctx.fillText(lbl, lx, ly);
      }
    }

    // Center heading lubber line
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.35)';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx, cy - radius);
    ctx.stroke();
    ctx.setLineDash([]);

    const hdgRad = physics.headingDeg * DEG2RAD;
    const cosH = Math.cos(hdgRad);
    const sinH = Math.sin(hdgRad);
    const worldToNd = (wx, wz) => {
      const dx = wx - physics.position.x;
      const dz = wz - physics.position.z;
      const fwd = dx * sinH - dz * cosH;
      const right = dx * cosH + dz * sinH;
      return {
        x: cx + right * pxPerM,
        y: cy - fwd * pxPerM,
      };
    };

    // Clip radar contents inside compass rose / arc sector
    ctx.save();
    ctx.beginPath();
    if (isArc) {
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, radius, -Math.PI * 0.88, -Math.PI * 0.12);
      ctx.closePath();
    } else {
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    }
    ctx.clip();

    // 1. Active Airport Runways & ILS Extended Centerline
    if (runwaysLocal) {
      const selIdx = clamp(activeRunwayIndex || 0, 0, Math.max(0, runwaysLocal.length - 1));
      for (let i = 0; i < runwaysLocal.length; i++) {
        const rwy = runwaysLocal[i];
        const pLe = worldToNd(rwy.leX, rwy.leZ);
        const pHe = worldToNd(rwy.heX, rwy.heZ);
        if (i === selIdx && (!this.ndShowIls || !landingGuidance?.enabled)) {
          const pApp = worldToNd(rwy.leX - rwy.dir.x * 16000, rwy.leZ - rwy.dir.z * 16000);
          ctx.strokeStyle = 'rgba(52, 211, 153, 0.55)';
          ctx.lineWidth = 1.3;
          ctx.setLineDash([5, 5]);
          ctx.beginPath();
          ctx.moveTo(pApp.x, pApp.y);
          ctx.lineTo(pLe.x, pLe.y);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        ctx.strokeStyle = i === selIdx ? '#4ade80' : '#94a3b8';
        ctx.lineWidth = i === selIdx ? 3.5 : 2.0;
        ctx.beginPath();
        ctx.moveTo(pLe.x, pLe.y);
        ctx.lineTo(pHe.x, pHe.y);
        ctx.stroke();
      }
    }

    // 1b. Destination Airport Runways (gold)
    if (destRunwaysLocal && destRunwaysLocal.length) {
      for (const rwy of destRunwaysLocal) {
        const pLe = worldToNd(rwy.leX, rwy.leZ);
        const pHe = worldToNd(rwy.heX, rwy.heZ);
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 3.6;
        ctx.beginPath();
        ctx.moveTo(pLe.x, pLe.y);
        ctx.lineTo(pHe.x, pHe.y);
        ctx.stroke();
      }
    }

    // 2. 5-Leg Traffic Pattern & ILS Approach Corridor
    if (this.ndShowIls && landingGuidance?.enabled && landingGuidance.pattern) {
      const pat = landingGuidance.pattern;
      const gRwy = landingGuidance.runway;
      const strokePts = (pts, color, width = 2, dash = []) => {
        if (!pts || pts.length < 2) return;
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.setLineDash(dash);
        ctx.beginPath();
        pts.forEach((p, idx) => {
          const np = worldToNd(p.x, p.z);
          if (idx === 0) ctx.moveTo(np.x, np.y);
          else ctx.lineTo(np.x, np.y);
        });
        ctx.stroke();
        ctx.setLineDash([]);
      };

      const pTh = worldToNd(gRwy.threshX, gRwy.threshZ);
      const pEnd = worldToNd(gRwy.endX, gRwy.endZ);
      ctx.strokeStyle = '#4ade80';
      ctx.lineWidth = 3.8;
      ctx.beginPath();
      ctx.moveTo(pTh.x, pTh.y);
      ctx.lineTo(pEnd.x, pEnd.y);
      ctx.stroke();

      strokePts(pat.downwindPts, 'rgba(56, 189, 248, 0.9)', 2.1, [6, 4]);
      strokePts(pat.arcBasePts, 'rgba(251, 191, 36, 0.92)', 2.1);
      strokePts(pat.basePts, 'rgba(251, 191, 36, 0.92)', 2.2, [6, 4]);
      strokePts(pat.arcFinalPts, 'rgba(251, 191, 36, 0.95)', 2.2);
      strokePts(pat.finalPts, 'rgba(74, 222, 128, 0.96)', 2.6);

      const extStart = worldToNd(gRwy.threshX - gRwy.dir.x * 18000, gRwy.threshZ - gRwy.dir.z * 18000);
      const extEnd = worldToNd(pat.points.pFinalIntercept.x, pat.points.pFinalIntercept.z);
      ctx.strokeStyle = 'rgba(74, 222, 128, 0.42)';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([4, 5]);
      ctx.beginPath();
      ctx.moveTo(extStart.x, extStart.y);
      ctx.lineTo(extEnd.x, extEnd.y);
      ctx.stroke();
      ctx.setLineDash([]);

      const drawTurnDot = (wx, wz, color, lbl) => {
        const pt = worldToNd(wx, wz);
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.font = 'bold 10.5px Consolas, "PingFang SC", sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(lbl, pt.x + 6, pt.y);
      };
      drawTurnDot(pat.points.pTurnBaseStart.x, pat.points.pTurnBaseStart.z, '#fbbf24', '转四边');
      const dynLeadLat = clamp(landingGuidance.turnLeadDistM, 350, pat.offset * 0.72);
      const dynTfX = gRwy.threshX - gRwy.dir.x * pat.baseDistBehindThresh + gRwy.right.x * (dynLeadLat * pat.side);
      const dynTfZ = gRwy.threshZ - gRwy.dir.z * pat.baseDistBehindThresh + gRwy.right.z * (dynLeadLat * pat.side);
      drawTurnDot(dynTfX, dynTfZ, '#fde047', '转五边');
    }

    // 3. Curved 30s Flight Path Trend Vector
    if (!physics.onGround && physics.groundSpeedMs > 18) {
      const gs = physics.groundSpeedMs;
      const omegaRad = (physics.yawRate || 0) * DEG2RAD;
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.8)';
      ctx.lineWidth = 1.8;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      let px = 0, py = 0, relAngle = 0;
      const stepSec = 2.0;
      for (let i = 1; i <= 15; i++) {
        relAngle += omegaRad * stepSec;
        px += Math.sin(relAngle) * gs * stepSec;
        py += Math.cos(relAngle) * gs * stepSec;
        const sx = cx + px * pxPerM;
        const sy = cy - py * pxPerM;
        ctx.lineTo(sx, sy);
        if (Math.hypot(sx - cx, sy - cy) > radius) break;
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 4. Active Flight Plan Route
    const destIcao = flightPlanLocal?.destinationIcao || null;
    if (this.ndShowRoute && flightPlanLocal?.legs?.length > 0) {
      const legs = flightPlanLocal.legs;
      const activeIdx = clamp(flightPlanLocal.activeLegIndex || 0, 0, legs.length - 1);
      const pAct = worldToNd(legs[activeIdx].x, legs[activeIdx].z);
      ctx.strokeStyle = 'rgba(232, 121, 249, 0.92)';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(pAct.x, pAct.y);
      ctx.stroke();

      if (legs.length > activeIdx + 1) {
        ctx.strokeStyle = 'rgba(217, 70, 239, 0.72)';
        ctx.lineWidth = 2.0;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        for (let i = activeIdx; i < legs.length; i++) {
          const pt = worldToNd(legs[i].x, legs[i].z);
          if (i === activeIdx) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        }
        ctx.stroke();
        ctx.setLineDash([]);
      }

      ctx.font = 'bold 11px Consolas, "PingFang SC", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      for (let i = activeIdx; i < legs.length; i++) {
        const lg = legs[i];
        const pt = worldToNd(lg.x, lg.z);
        if (Math.hypot(pt.x - cx, pt.y - cy) > radius - 4) continue;
        ctx.fillStyle = lg.isDestination ? '#facc15' : i === activeIdx ? '#f0abfc' : '#c084fc';
        ctx.beginPath();
        ctx.moveTo(pt.x, pt.y - 5.5);
        ctx.lineTo(pt.x + 5.5, pt.y);
        ctx.lineTo(pt.x, pt.y + 5.5);
        ctx.lineTo(pt.x - 5.5, pt.y);
        ctx.closePath();
        ctx.fill();
        const wptLbl = lg.isDestination ? `终 ${lg.shortName || lg.name}` : `${i + 1}:${lg.shortName || lg.name}`;
        ctx.fillText(wptLbl, pt.x + 8, pt.y - 4);
      }
    }

    // 5. Nearby Airports
    const nearbySorted = [];
    if (allAirportsLocal) {
      for (const ap of allAirportsLocal) {
        const dx = ap.x - physics.position.x;
        const dz = ap.z - physics.position.z;
        const distKm = Math.hypot(dx, dz) / 1000;
        const brg = Math.round(dirXZToHeading(dx, dz)) % 360;
        nearbySorted.push({ ...ap, distKm, brg });
      }
      nearbySorted.sort((a, b) => a.distKm - b.distKm);

      if (this.ndShowAirports) {
        const placedLabels = [];
        ctx.font = '10.5px Consolas, "PingFang SC", sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        for (const ap of nearbySorted) {
          const pt = worldToNd(ap.x, ap.z);
          if (Math.hypot(pt.x - cx, pt.y - cy) > radius - 6) continue;
          const isCurrent = ap.icao === airport?.icao;
          const isDest = ap.icao === destIcao;
          const col = isDest ? '#facc15' : isCurrent ? '#4ade80' : '#38bdf8';

          ctx.strokeStyle = col;
          ctx.lineWidth = isDest || isCurrent ? 2.0 : 1.5;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, isDest || isCurrent ? 5.2 : 4.0, 0, Math.PI * 2);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(pt.x - 3.6, pt.y);
          ctx.lineTo(pt.x + 3.6, pt.y);
          ctx.stroke();

          const tooClose = placedLabels.some((p) => Math.abs(p.x - pt.x) < 58 && Math.abs(p.y - pt.y) < 15);
          if (isDest || isCurrent || (!tooClose && (ap.featured || ap.distKm < this.ndRangeKm * 0.85))) {
            placedLabels.push(pt);
            ctx.fillStyle = col;
            const shortCn = (ap.cnName || '').replace(/国际机场|机场/g, '').slice(0, 5);
            const distStr = ap.distKm < 10 ? `${ap.distKm.toFixed(1)}km` : `${Math.round(ap.distKm)}km`;
            ctx.fillText(`${ap.icao} ${shortCn} (${distStr})`, pt.x + 7, pt.y - 2);
          }
        }
      }
    }

    // 6. Live NPC TCAS Aircraft Blips (with callsign + relative altitude)
    const npcsSorted = [];
    if (npcs) {
      const playerAltFt = physics.altitudeM * M_TO_FT;
      ctx.font = '10px Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';

      for (const n of npcs) {
        const distKm = Math.hypot(n.x - physics.position.x, n.z - physics.position.z) / 1000;
        const relAltHund = Math.round((n.altFt - playerAltFt) / 100);
        npcsSorted.push({ ...n, distKm, relAltHund });

        if (!this.ndShowNpcs) continue;
        const pt = worldToNd(n.x, n.z);
        if (Math.hypot(pt.x - cx, pt.y - cy) > radius - 4) continue;
        const isClose = distKm < 4.5 && Math.abs(relAltHund) < 12;
        const col = isClose ? '#fbbf24' : '#7dd3fc';

        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.moveTo(pt.x, pt.y - 4.5);
        ctx.lineTo(pt.x + 4.5, pt.y);
        ctx.lineTo(pt.x, pt.y + 4.5);
        ctx.lineTo(pt.x - 4.5, pt.y);
        ctx.closePath();
        ctx.fill();

        const relHdg = (n.headingDeg - physics.headingDeg) * DEG2RAD;
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(pt.x, pt.y);
        ctx.lineTo(pt.x + Math.sin(relHdg) * 12, pt.y - Math.cos(relHdg) * 12);
        ctx.stroke();

        const altStr = `${relAltHund >= 0 ? '+' : ''}${String(relAltHund).padStart(2, '0')}`;
        ctx.fillText(`${n.callsign} ${altStr}`, pt.x + 6, pt.y + 4);
      }
      npcsSorted.sort((a, b) => a.distKm - b.distKm);
    }

    ctx.restore();

    // 7. Rotating Compass Rose / Arc Ticks & Labels
    ctx.save();
    ctx.translate(cx, cy);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let deg = 0; deg < 360; deg += 5) {
      let relDeg = ((deg - physics.headingDeg + 540) % 360) - 180;
      if (isArc && Math.abs(relDeg) > 68) continue;
      const relRad = relDeg * DEG2RAD;
      const sx = Math.sin(relRad);
      const sy = -Math.cos(relRad);
      const isMajor = deg % 30 === 0;
      const isMid = deg % 10 === 0;
      ctx.strokeStyle = isMajor
        ? 'rgba(226, 232, 240, 0.92)'
        : isMid
          ? 'rgba(148, 163, 184, 0.65)'
          : 'rgba(148, 163, 184, 0.28)';
      ctx.lineWidth = isMajor ? 1.8 : isMid ? 1.1 : 0.8;
      const tickLen = isMajor ? 9 : isMid ? 6 : 3.5;
      ctx.beginPath();
      ctx.moveTo(sx * radius, sy * radius);
      ctx.lineTo(sx * (radius - tickLen), sy * (radius - tickLen));
      ctx.stroke();

      if (deg % 90 === 0) {
        ctx.font = 'bold 12px Consolas, monospace';
        const lbl = deg === 0 ? 'N' : deg === 90 ? 'E' : deg === 180 ? 'S' : 'W';
        ctx.fillStyle = deg === 0 ? '#f87171' : '#f8fafc';
        ctx.fillText(lbl, sx * (radius + 14), sy * (radius + 14));
      } else if (deg % 30 === 0) {
        ctx.font = 'bold 10.5px Consolas, monospace';
        ctx.fillStyle = '#cbd5e1';
        ctx.fillText(String(deg / 10).padStart(2, '0'), sx * (radius + 14), sy * (radius + 14));
      }
    }

    // Active Flight Plan Bearing Bug (gold)
    if (flightPlanLocal?.legs?.length > 0) {
      const actLeg = flightPlanLocal.legs[clamp(flightPlanLocal.activeLegIndex || 0, 0, flightPlanLocal.legs.length - 1)];
      const legBrg = dirXZToHeading(actLeg.x - physics.position.x, actLeg.z - physics.position.z);
      const relDeg = ((legBrg - physics.headingDeg + 540) % 360) - 180;
      if (!isArc || Math.abs(relDeg) <= 68) {
        const lRad = relDeg * DEG2RAD;
        ctx.fillStyle = '#facc15';
        ctx.beginPath();
        ctx.arc(Math.sin(lRad) * radius, -Math.cos(lRad) * radius, 4.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // ILS Guidance Target Heading Bug (cyan triangle)
    if (this.ndShowIls && landingGuidance?.enabled) {
      const relDeg = ((landingGuidance.targetHeadingDeg - physics.headingDeg + 540) % 360) - 180;
      if (!isArc || Math.abs(relDeg) <= 68) {
        const gRad = relDeg * DEG2RAD;
        const gx = Math.sin(gRad);
        const gy = -Math.cos(gRad);
        ctx.fillStyle = '#38bdf8';
        ctx.beginPath();
        ctx.moveTo(gx * (radius - 7), gy * (radius - 7));
        ctx.lineTo(gx * (radius + 4) - gy * 5, gy * (radius + 4) + gx * 5);
        ctx.lineTo(gx * (radius + 4) + gy * 5, gy * (radius + 4) - gx * 5);
        ctx.closePath();
        ctx.fill();
      }
    }

    // AP Heading Bug (magenta)
    const apRelDeg = ((physics.ap.targetHeadingDeg - physics.headingDeg + 540) % 360) - 180;
    if (!isArc || Math.abs(apRelDeg) <= 68) {
      const bRad = apRelDeg * DEG2RAD;
      const bx = Math.sin(bRad);
      const by = -Math.cos(bRad);
      if (physics.ap.enabled) {
        ctx.strokeStyle = 'rgba(232, 121, 249, 0.55)';
        ctx.lineWidth = 1.4;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(bx * radius, by * radius);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.fillStyle = '#e879f9';
      ctx.beginPath();
      ctx.arc(bx * radius, by * radius, 4.8, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // 8. Player Aircraft Symbol at Center
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(cx, cy - 10);
    ctx.lineTo(cx, cy + 10);
    ctx.moveTo(cx - 10, cy);
    ctx.lineTo(cx + 10, cy);
    ctx.moveTo(cx - 4.5, cy + 8);
    ctx.lineTo(cx + 4.5, cy + 8);
    ctx.stroke();

    // 9. Top Heading Box + Corner GS / TAS / WIND / AP Readouts
    ctx.fillStyle = '#0f172a';
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.4;
    ctx.fillRect(cx - 32, 10, 64, 24);
    ctx.strokeRect(cx - 32, 10, 64, 24);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 13px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${String(Math.round(physics.headingDeg) % 360).padStart(3, '0')}°`, cx, 22);

    // Top-left GS / TAS / WIND overlay inside ND
    const gsKt = Math.round(physics.groundSpeedMs * MS_TO_KT);
    const tasKt = Math.round(physics.airspeedMs * MS_TO_KT);
    const windKt = Math.round((wind?.speedMs || 0) * MS_TO_KT);
    const windFrom = String(Math.round(wind?.fromDeg || 0) % 360).padStart(3, '0');
    ctx.textAlign = 'left';
    ctx.font = 'bold 11px Consolas, monospace';
    ctx.fillStyle = '#7dd3fc';
    ctx.fillText(`GS ${gsKt}  TAS ${tasKt}`, 14, 20);
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText(`WIND ${windFrom}°/${windKt}KT`, 14, 36);

    // Wind direction arrow relative to aircraft heading
    if (windKt > 0) {
      const windToDeg = normalizeHeadingDeg((wind.fromDeg || 0) + 180);
      const relWindRad = (windToDeg - physics.headingDeg) * DEG2RAD;
      ctx.save();
      ctx.translate(28, 56);
      ctx.rotate(relWindRad);
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(0, 9);
      ctx.lineTo(0, -9);
      ctx.moveTo(-4, -4);
      ctx.lineTo(0, -9);
      ctx.lineTo(4, -4);
      ctx.stroke();
      ctx.restore();
    }

    // Top-right Active Waypoint / Range Mode badge inside ND
    ctx.textAlign = 'right';
    ctx.font = 'bold 11px Consolas, monospace';
    ctx.fillStyle = '#4ade80';
    ctx.fillText(`${isArc ? 'ARC' : 'ROSE'} · ${this.ndRangeKm} KM`, w - 14, 20);
    if (physics.ap.enabled) {
      ctx.fillStyle = '#e879f9';
      ctx.fillText(`AP HDG ${String(Math.round(physics.ap.targetHeadingDeg) % 360).padStart(3, '0')}°`, w - 14, 36);
    }

    // 10. Throttled DOM update for Right-Hand ND Sidebar (every 220ms)
    const now = performance.now();
    if (now - this._lastSidebarRefresh > 220) {
      this._lastSidebarRefresh = now;
      this._updateNdSidebar(data, nearbySorted, npcsSorted);
    }
  }

  _updateNdSidebar(data, nearbySorted, npcsSorted) {
    const { physics, airport, runwaysLocal, flightPlanLocal, wind, landingGuidance, activeRunwayIndex } = data;
    const gsKmh = Math.max(120, physics.groundSpeedMs * 3.6);

    // Active Target / Leg card
    if (this.elNdActiveLeg) {
      if (flightPlanLocal?.legs?.length > 0) {
        const idx = clamp(flightPlanLocal.activeLegIndex || 0, 0, flightPlanLocal.legs.length - 1);
        const leg = flightPlanLocal.legs[idx];
        const dx = leg.x - physics.position.x;
        const dz = leg.z - physics.position.z;
        const distKm = Math.hypot(dx, dz) / 1000;
        const nm = distKm * 0.539957;
        const brg = Math.round(dirXZToHeading(dx, dz)) % 360;
        const eteMin = Math.max(1, Math.round((distKm / gsKmh) * 60));
        this.elNdActiveLeg.innerHTML = `
          <div class="mn-leg-title">${leg.isDestination ? '转场目标' : `航路点 ${idx + 1}/${flightPlanLocal.legs.length}`} · <b>${leg.shortName || leg.name}</b></div>
          <div class="mn-leg-metrics">
            <span>距离 <b>${distKm.toFixed(1)} km</b> (${nm.toFixed(1)} NM)</span>
            <span>方位 <b>${String(brg).padStart(3, '0')}°</b></span>
            <span>预计 <b>${eteMin} min</b></span>
          </div>
        `;
      } else if (landingGuidance?.enabled && landingGuidance.runway) {
        const rwy = landingGuidance.runway;
        const distKm = landingGuidance.horizDistToTdM / 1000;
        const brg = Math.round(dirXZToHeading(rwy.tdX - physics.position.x, rwy.tdZ - physics.position.z)) % 360;
        this.elNdActiveLeg.innerHTML = `
          <div class="mn-leg-title">ILS 进近 · <b>${rwy.icao} RWY ${rwy.ident}</b> (${landingGuidance.phase.label})</div>
          <div class="mn-leg-metrics">
            <span>距接地 <b>${distKm.toFixed(1)} km</b></span>
            <span>方位 <b>${String(brg).padStart(3, '0')}°</b></span>
            <span>建议航向 <b>${String(Math.round(landingGuidance.targetHeadingDeg) % 360).padStart(3, '0')}°</b></span>
          </div>
        `;
      } else if (runwaysLocal?.[0]) {
        const rwy = runwaysLocal[clamp(activeRunwayIndex || 0, 0, runwaysLocal.length - 1)] || runwaysLocal[0];
        const dx = rwy.leX - physics.position.x;
        const dz = rwy.leZ - physics.position.z;
        const distKm = Math.hypot(dx, dz) / 1000;
        const brg = Math.round(dirXZToHeading(dx, dz)) % 360;
        this.elNdActiveLeg.innerHTML = `
          <div class="mn-leg-title">起降场 · <b>${airport.icao} RWY ${rwy.leIdent}</b></div>
          <div class="mn-leg-metrics">
            <span>距离 <b>${distKm.toFixed(1)} km</b></span>
            <span>方位 <b>${String(brg).padStart(3, '0')}°</b></span>
          </div>
        `;
      }
    }

    // Wind & Speed box
    if (this.elNdWindBox) {
      const gsKt = Math.round(physics.groundSpeedMs * MS_TO_KT);
      const iasKt = Math.round((physics.iasMs ?? physics.airspeedMs) * MS_TO_KT);
      const windKt = Math.round((wind?.speedMs || 0) * MS_TO_KT);
      const windFrom = String(Math.round(wind?.fromDeg || 0) % 360).padStart(3, '0');
      this.elNdWindBox.innerHTML = `
        <span>空速 <b>${iasKt} KT</b></span>
        <span>地速 <b>${gsKt} KT</b></span>
        <span>风向 <b>${windFrom}°/${windKt}KT</b></span>
      `;
    }

    // Active Mission Flight Plan Route Card (synced from Main Menu Mission Planner)
    const routeStats = this._computeRouteStats(data);
    if (this.elNdRouteCard && this.elNdRouteList) {
      if (!routeStats) {
        this.elNdRouteCard.classList.add('hidden');
      } else {
        this.elNdRouteCard.classList.remove('hidden');
        if (this.elNdRouteTotal) {
          const appTag = flightPlanLocal?.approachShort ? `${flightPlanLocal.approachShort} · ` : '';
          this.elNdRouteTotal.textContent = `${appTag}剩余 ${routeStats.remainKm.toFixed(1)}km · ${routeStats.eteMin}m`;
        }
        this.elNdRouteList.innerHTML = '';
        routeStats.legs.forEach((lg, idx) => {
          const m = routeStats.legMetrics[idx];
          const row = document.createElement('div');
          row.className = `mn-list-row mn-leg-row${m.active ? ' is-active' : ''}${m.passed ? ' is-passed' : ''}`;
          row.title = '点击切换为当前导航航段';
          const badgeText = m.passed ? '✓' : lg.isRefuelStop ? '⛽' : lg.isDestination ? '目标' : String(idx + 1);
          const badgeCls = m.passed ? 'is-passed' : lg.isRefuelStop ? 'is-refuel' : lg.isDestination ? 'is-dest' : '';
          const metaText = lg.isRefuelStop && lg.refuelCompleted
            ? '已加油 ✓'
            : m.passed
              ? '已飞越'
              : `${m.distKm.toFixed(1)}km · ${String(Math.round(m.bearingDeg)).padStart(3, '0')}°`;
          row.innerHTML = `
            <div class="mn-list-main">
              <span class="mn-leg-badge ${badgeCls}">${badgeText}</span>
              <span class="mn-name">${lg.name || lg.shortName}</span>
            </div>
            <span class="mn-meta">${metaText}</span>
          `;
          row.addEventListener('click', () => {
            this.callbacks.onSelectLegIndex?.(idx);
          });
          this.elNdRouteList.appendChild(row);
        });
      }
    }

    // Nearby Airports list with one-click Direct-To
    if (this.elNdNearbyList) {
      const topAirports = nearbySorted.slice(0, 6);
      this.elNdNearbyList.innerHTML = '';
      for (const ap of topAirports) {
        const row = document.createElement('div');
        row.className = 'mn-list-row';
        const isDest = ap.icao === flightPlanLocal?.destinationIcao;
        row.innerHTML = `
          <div class="mn-list-main">
            <span class="mn-icao ${isDest ? 'is-dest' : ''}">${ap.icao}</span>
            <span class="mn-name">${(ap.cnName || '').replace(/国际机场|机场/g, '')}</span>
          </div>
          <div class="mn-list-right">
            <span class="mn-meta">${ap.distKm.toFixed(1)}km · ${String(ap.brg).padStart(3, '0')}°</span>
            <button type="button" class="mn-direct-btn" title="设为直飞目标机场">直飞</button>
          </div>
        `;
        row.querySelector('.mn-direct-btn')?.addEventListener('click', () => {
          const fullAp = (data.airports || []).find((a) => a.icao === ap.icao);
          if (fullAp) this.callbacks.onDirectToAirport?.(fullAp);
        });
        this.elNdNearbyList.appendChild(row);
      }
    }

    // Nearby NPC Traffic list
    if (this.elNdTrafficList) {
      const topNpcs = npcsSorted.slice(0, 5);
      if (topNpcs.length === 0) {
        this.elNdTrafficList.innerHTML = '<div class="mn-empty">探测范围内暂无 NPC 航班</div>';
      } else {
        this.elNdTrafficList.innerHTML = topNpcs
          .map((n) => {
            const altStr = `${n.relAltHund >= 0 ? '+' : ''}${n.relAltHund}00ft`;
            const closeCls = n.distKm < 4.5 && Math.abs(n.relAltHund) < 12 ? 'is-warn' : '';
            return `
              <div class="mn-list-row ${closeCls}">
                <div class="mn-list-main">
                  <span class="mn-icao">${n.callsign}</span>
                  <span class="mn-name">${n.modelId} · ${n.phaseLabel || ''}</span>
                </div>
                <span class="mn-meta">${n.distKm.toFixed(1)}km · ${altStr}</span>
              </div>
            `;
          })
          .join('');
      }
    }
  }
}
