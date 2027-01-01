import { CONTINENT_ORDER, CHINA_STATE_ORDER } from '../world/airports.js';
import { AIRLINE_PRESETS, getPresetAirlineById, isAirlinerWithLiveries } from '../aircraft/LiveryPainter.js';
import { formatFuelWeight } from '../aircraft/FuelSystem.js';

/**
 * Fullscreen ESC Game Options Menu:
 *  - Page 1: 游戏选项 (Scenario, Aircraft, Time, Weather, Camera, Quality + Multi-Level Global Airport & World Wonders Browser)
 *  - Page 2: 机型选择
 *  - Page 3: 飞行任务制定
 *  - Page 4: 按键与系统
 */
const PROVINCE_BADGE_CLASS = {
  北京: 'prov-bj',
  天津: 'prov-tj',
  河北: 'prov-hb',
  山西: 'prov-sx',
  山东: 'prov-sd',
  四川: 'prov-sc',
  云南: 'prov-yn',
  西藏: 'prov-xz',
  香港: 'prov-intl',
  广东: 'prov-intl',
  东京: 'prov-intl',
  大阪: 'prov-intl',
  新加坡: 'prov-intl',
  迪拜: 'prov-world',
  马尔代夫: 'prov-world',
  加州: 'prov-intl',
  巴黎: 'prov-intl',
  世界奇观: 'prov-world',
};

const CATEGORY_CN = {
  widebody_airliner: '宽体客机',
  narrowbody_airliner: '窄体客机',
  super_heavy_airliner: '超大型双层客机',
  vtol: '电动垂直起降',
  multirotor: '多旋翼无人机',
};

const APPROACH_TYPE_DESC = {
  final_ils: '五边直飞（ILS 对准跑道）：8.2 km 正对跑道 3.0° 标准下滑道，练习稳定进近与拉平接地。',
  downwind_pattern: '三边起落（平行掉头五边）：三边平飞与跑道反向平行 → 三转四 → 四转五完整起落航线。',
  radar_vector_30: '30° 雷达引导切入：真实民航大机场雷达引导，从侧方 30° 截获航向道 LOC 后从下方切入 3° 下滑道。',
  base_entry: '四边切入（转弯对中）：直接从四边切入，专练动态四转五提前量、转弯对中与截获下滑道。',
  crosswind_circling: '强侧风 / 盘旋换端进近（进阶）：18 kt 强侧风下过场盘旋切换至跑道反端，蟹形偏流修正着陆。',
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function highlightText(text, tokens) {
  const safe = escapeHtml(text);
  if (!tokens || tokens.length === 0) return safe;
  const pattern = tokens.map(escapeRegExp).filter(Boolean).join('|');
  if (!pattern) return safe;
  return safe.replace(new RegExp(`(${pattern})`, 'gi'), '<mark class="ap-hl">$1</mark>');
}

function sortContinents(names) {
  return [...names].sort((a, b) => {
    const ia = CONTINENT_ORDER.indexOf(a);
    const ib = CONTINENT_ORDER.indexOf(b);
    if (ia !== -1 || ib !== -1) return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
    return a.localeCompare(b, 'zh-CN');
  });
}

function sortCountries(entries) {
  return [...entries].sort((a, b) => {
    if (a.name === '中国' && b.name !== '中国') return -1;
    if (b.name === '中国' && a.name !== '中国') return 1;
    if (a.minPriority !== b.minPriority) return a.minPriority - b.minPriority;
    return a.name.localeCompare(b.name, 'zh-CN');
  });
}

function sortStates(entries, country) {
  return [...entries].sort((a, b) => {
    if (country === '中国') {
      const ia = CHINA_STATE_ORDER.indexOf(a.name);
      const ib = CHINA_STATE_ORDER.indexOf(b.name);
      if (ia !== -1 || ib !== -1) return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
    }
    if (a.minPriority !== b.minPriority) return a.minPriority - b.minPriority;
    return a.name.localeCompare(b.name, 'zh-CN');
  });
}

function groupByKey(list, keyFn) {
  const map = new Map();
  for (const item of list) {
    const key = keyFn(item) || '其他';
    let bucket = map.get(key);
    if (!bucket) {
      bucket = { name: key, items: [], minPriority: item.priority ?? 999 };
      map.set(key, bucket);
    }
    bucket.items.push(item);
    if ((item.priority ?? 999) < bucket.minPriority) {
      bucket.minPriority = item.priority ?? 999;
    }
  }
  return Array.from(map.values());
}

export class MenuUI {
  constructor(callbacks) {
    this.callbacks = callbacks;
    this.isOpen = false;
    this.launchMode = false;
    this._missionSummaryText = '';
    this.airports = [];
    this.aircraftSpecs = [];

    this.state = {
      scenario: 'takeoff',
      approachType: 'final_ils',
      emergencyType: 'engine_failure',
      airportIcao: 'ZBAA',
      isWonderMode: false,
      runwayIndex: 0,
      runwayEnd: 'le',
      aircraftId: 'B787',
      liveryId: 'american',
      useNoLogo: false,
      timeOfDay: 'realtime',
      weather: 'clear',
      cameraMode: 'chase',
      cockpitLightOn: true,
      qualityPreset: 'high',
    };

    // Multi-level airport & world wonders browser state
    this.browse = {
      mode: 'region', // 'region' | 'wonders'
      continent: 'all',
      country: 'all',
      state: 'all',
      city: 'all',
      wonderCountry: 'all',
      searchQuery: '',
    };

    this.elOverlay = document.getElementById('esc-menu-overlay');
    this.elAirportList = document.getElementById('menu-airport-list');
    this.elRunwaySelect = document.getElementById('menu-runway-select');
    this.elRunwayEndLe = document.getElementById('menu-runway-end-le');
    this.elRunwayEndHe = document.getElementById('menu-runway-end-he');
    this.elHangarGrid = document.getElementById('menu-hangar-grid');
    this.elLiverySection = document.getElementById('menu-livery-section');
    this.elLiveryGrid = document.getElementById('menu-livery-grid');
    this.elLiveryActiveBadge = document.getElementById('menu-livery-active-badge');
    this.elLiveryHint = document.getElementById('menu-livery-hint');
    this.elApproachWrap = document.getElementById('menu-approach-sub');
    this.elApproachDesc = document.getElementById('menu-approach-desc');
    this.elEmergencyWrap = document.getElementById('menu-emergency-sub');
    this.elScenarioGrid = document.getElementById('menu-scenario-grid');
    this.elWonderScenarioHint = document.getElementById('menu-wonder-scenario-hint');
    this.elRunwayBarLabel = document.getElementById('ap-runway-bar-label');
    this.elRunwayControls = document.getElementById('ap-runway-controls');
    this.elWonderRunwayNote = document.getElementById('ap-wonder-runway-note');

    // Multi-level browser elements
    this.elSearchInput = document.getElementById('menu-airport-search');
    this.elSearchClear = document.getElementById('menu-airport-search-clear');
    this.elCountRegion = document.getElementById('ap-count-region');
    this.elCountWonders = document.getElementById('ap-count-wonders');
    this.elBrowserRegion = document.getElementById('ap-browser-region');
    this.elBrowserWonders = document.getElementById('ap-browser-wonders');
    this.elSearchPanel = document.getElementById('ap-search-panel');
    this.elSearchSummary = document.getElementById('ap-search-summary');
    this.elSearchScopeBtn = document.getElementById('btn-ap-search-scope');
    this.elSearchResults = document.getElementById('ap-search-results');

    this.elListContinent = document.getElementById('ap-list-continent');
    this.elListCountry = document.getElementById('ap-list-country');
    this.elListState = document.getElementById('ap-list-state');
    this.elCityChips = document.getElementById('ap-city-chips');
    this.elCntContinent = document.getElementById('ap-cnt-continent');
    this.elCntCountry = document.getElementById('ap-cnt-country');
    this.elCntState = document.getElementById('ap-cnt-state');
    this.elCntAirport = document.getElementById('ap-cnt-airport');
    this.elAirportsColTitle = document.getElementById('ap-airports-col-title');

    this.elListWonderCountry = document.getElementById('ap-list-wonder-country');
    this.elListWonderItems = document.getElementById('ap-list-wonder-items');
    this.elCntWonderCountry = document.getElementById('ap-cnt-wonder-country');
    this.elCntWonderItem = document.getElementById('ap-cnt-wonder-item');
    this.elWondersColTitle = document.getElementById('ap-wonders-col-title');

    this.elSelectedCode = document.getElementById('ap-selected-code');
    this.elSelectedName = document.getElementById('ap-selected-name');
    this.elSelectedPath = document.getElementById('ap-selected-path');
    this.elSelectedMeta = document.getElementById('ap-selected-meta');
    this.elLocateBtn = document.getElementById('btn-ap-locate-selected');
    this.elFooterTip = document.getElementById('menu-footer-tip');
    this.elApplyBtn = document.getElementById('btn-menu-apply');
    this.elDispAirline = document.getElementById('disp-airline');
    this.elDispAircraft = document.getElementById('disp-aircraft');
    this.elDispAirport = document.getElementById('disp-airport');
    this.elDispMission = document.getElementById('disp-mission');

    this._bindEvents();
  }

  initData(airports, aircraftSpecs, initialState) {
    this.airports = airports;
    this.aircraftSpecs = aircraftSpecs;
    Object.assign(this.state, initialState);

    // Default the multi-level browser to the currently active airport's hierarchy path
    const activeAp = this._getSelectedAirport();
    if (activeAp) {
      this.browse.continent = activeAp.continent || 'all';
      this.browse.country = activeAp.country || 'all';
      this.browse.state = activeAp.state || 'all';
      this.browse.city = 'all';
    }

    if (this.elCountRegion) this.elCountRegion.textContent = String(this.airports.length);
    if (this.elCountWonders) {
      const wonderCount = this.airports.filter((a) => a.isWorldWonder).length;
      this.elCountWonders.textContent = String(wonderCount);
    }

    this._renderAircraftOptions();
    this._renderLiveryOptions();
    this._renderAirportBrowser();
    this._renderSelectedSummary();
    this._renderRunwayOptions();
    this._syncButtonSelections();
    this.updateDispatchSummary();
  }

  setLaunchMode(isLaunch) {
    this.launchMode = Boolean(isLaunch);
    this.elOverlay?.classList.toggle('launch-mode', this.launchMode);
    if (this.elFooterTip) {
      this.elFooterTip.textContent = this.launchMode
        ? '请先选择航空公司、机型、机场与飞行任务，确认后点击“开始飞行”加载 3D 场景（按 ESC 也可直接进入）。'
        : '时间、天气与视角点击即刻生效；切换场景/机场/机型请点击“应用并开始飞行”。';
    }
    if (this.elApplyBtn) {
      this.elApplyBtn.textContent = this.launchMode ? '开始飞行 · 加载 3D 场景' : '应用并开始飞行';
    }
  }

  switchTab(tab) {
    if (!tab) return;
    document.querySelectorAll('.menu-tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    document.querySelectorAll('.menu-page').forEach((p) => p.classList.toggle('active', p.id === `menu-page-${tab}`));
    document.querySelectorAll('.dispatch-pill[data-jump-tab]').forEach((p) =>
      p.classList.toggle('is-active-tab', p.dataset.jumpTab === tab),
    );
    if (this.callbacks.onTabChange) this.callbacks.onTabChange(tab);
  }

  updateDispatchSummary(missionText = null) {
    if (typeof missionText === 'string') {
      this._missionSummaryText = missionText;
    }

    const spec = this.aircraftSpecs.find((s) => s.id === this.state.aircraftId);
    const supportsLivery = isAirlinerWithLiveries(this.state.aircraftId);
    const preset = getPresetAirlineById(this.state.liveryId) || AIRLINE_PRESETS[0];

    if (this.elDispAirline) {
      if (!supportsLivery) {
        this.elDispAirline.textContent = '通用涂装（非商业客机）';
      } else if (this.state.useNoLogo) {
        this.elDispAirline.textContent = '无 Logo 素模';
      } else {
        this.elDispAirline.textContent = `${preset.airlineCn} (${preset.iata})`;
      }
    }

    if (this.elDispAircraft) {
      this.elDispAircraft.textContent = spec ? `${spec.id} · ${spec.name}` : this.state.aircraftId;
    }

    const ap = this._getSelectedAirport();
    if (this.elDispAirport && ap) {
      if (this.state.isWonderMode && ap.isWorldWonder) {
        this.elDispAirport.textContent = `世界奇观 · ${ap.wonderName || ap.cnName}`;
      } else {
        const rwy = ap.runways?.[this.state.runwayIndex] || ap.runways?.[0];
        const useHe = this.state.runwayEnd === 'he';
        const activeIdent = rwy ? (useHe ? rwy.heIdent : rwy.leIdent) : '';
        const activeHdg = rwy ? Math.round(useHe ? rwy.reverseHeadingDeg : rwy.headingDeg) : 0;
        const rwyTxt = rwy ? ` · 跑道 ${activeIdent} (${String(activeHdg).padStart(3, '0')}°)` : '';
        this.elDispAirport.textContent = `${ap.icao} ${ap.cnName}${rwyTxt}`;
      }
    }

    if (this.elDispMission) {
      const scenNames = {
        takeoff: '跑道起飞',
        low_cruise: '低空巡航',
        cruise: '高空巡航',
        approach: '进近着陆',
        emergency: '突发险情',
      };
      const scen = scenNames[this.state.scenario] || '跑道起飞';
      this.elDispMission.textContent = this._missionSummaryText
        ? `${scen} · ${this._missionSummaryText}`
        : scen;
    }
  }

  open(defaultTab = null) {
    this.isOpen = true;
    this.elOverlay.classList.add('open');
    this._syncButtonSelections();
    this.updateDispatchSummary();
    const targetTab = defaultTab || document.querySelector('.menu-tab-btn.active')?.dataset?.tab || 'options';
    this.switchTab(targetTab);
  }

  close() {
    this.isOpen = false;
    this.elOverlay.classList.remove('open');
  }

  toggle() {
    if (this.isOpen) this.close();
    else this.open();
    return this.isOpen;
  }

  syncCamera(mode) {
    this.state.cameraMode = mode;
    this._syncButtonSelections();
  }

  syncCockpitLight(isOn) {
    this.state.cockpitLightOn = Boolean(isOn);
    this._syncButtonSelections();
  }

  syncApproachType(approachType) {
    if (!approachType) return;
    this.state.approachType = approachType;
    this._syncButtonSelections();
  }

  syncLandingAidOptions(enabled, show3D) {
    const elAid = document.getElementById('opt-landing-aid');
    if (elAid) elAid.checked = Boolean(enabled);
    const el3d = document.getElementById('opt-landing-3d');
    if (el3d) el3d.checked = Boolean(show3D);
  }

  _getSelectedAirport() {
    return this.airports.find((a) => a.icao === this.state.airportIcao) || this.airports[0] || null;
  }

  _bindEvents() {
    // Menu Tabs (1. 机场与场景 / 2. 机型与航司 / 3. 飞行任务制定 / 4. 按键与系统)
    document.querySelectorAll('.menu-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.switchTab(btn.dataset.tab);
      });
    });

    // Top Pre-Flight Dispatch summary pills -> jump straight to the relevant tab
    document.querySelectorAll('.dispatch-pill[data-jump-tab]').forEach((pill) => {
      pill.addEventListener('click', () => {
        this.switchTab(pill.dataset.jumpTab);
      });
    });

    // Scenario choice cards
    document.querySelectorAll('[data-scenario]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sc = btn.dataset.scenario;
        if (this.state.isWonderMode && sc !== 'low_cruise' && sc !== 'cruise') return;
        this.state.scenario = sc;
        this._syncButtonSelections();
        this.updateDispatchSummary();
      });
    });

    // Approach subtype
    document.querySelectorAll('[data-approach-type]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.state.approachType = btn.dataset.approachType;
        this._syncButtonSelections();
        this.callbacks.onApproachTypePreview?.(this.state.approachType);
      });
    });

    // Emergency subtype
    document.querySelectorAll('[data-emergency-type]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.state.emergencyType = btn.dataset.emergencyType;
        this._syncButtonSelections();
      });
    });

    // Airport top-level classification tabs (行政区划 vs 世界奇观)
    document.querySelectorAll('[data-ap-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.apMode;
        if (this.browse.mode === mode) return;
        this.browse.mode = mode;
        this._syncModeTabs();
        this._renderAirportBrowser();
      });
    });

    // Keyword search input
    this.elSearchInput?.addEventListener('input', (e) => {
      this.browse.searchQuery = e.target.value;
      this.elSearchClear?.classList.toggle('hidden', !this.browse.searchQuery.trim());
      this._renderAirportBrowser();
    });

    this.elSearchInput?.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && this.browse.searchQuery.trim()) {
        e.preventDefault();
        e.stopPropagation();
        this._clearSearch();
      }
    });

    this.elSearchClear?.addEventListener('click', () => {
      this._clearSearch();
      this.elSearchInput?.focus();
    });

    // Switch search scope when 0 matches in Wonders but matches exist in Regions
    this.elSearchScopeBtn?.addEventListener('click', () => {
      this.browse.mode = 'region';
      this._syncModeTabs();
      this._renderAirportBrowser();
    });

    // Locate currently selected airport or wonder in the directory tree
    this.elLocateBtn?.addEventListener('click', () => {
      const ap = this._getSelectedAirport();
      if (!ap) return;
      this._clearSearch(false);
      if (this.state.isWonderMode && ap.isWorldWonder) {
        this.browse.mode = 'wonders';
        this.browse.wonderCountry = ap.country || 'all';
      } else {
        this.browse.mode = 'region';
        this.browse.continent = ap.continent || 'all';
        this.browse.country = ap.country || 'all';
        this.browse.state = ap.state || 'all';
        this.browse.city = 'all';
      }
      this._syncModeTabs();
      this._renderAirportBrowser();
      requestAnimationFrame(() => {
        const selCard = this.elOverlay?.querySelector('.airport-card.selected');
        selCard?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      });
    });

    // Runway select & direction buttons
    this.elRunwaySelect?.addEventListener('change', (e) => {
      this.state.runwayIndex = Number(e.target.value) || 0;
      this.state.runwayEnd = 'le';
      this._renderRunwayDirectionButtons();
      this.updateDispatchSummary();
      this.callbacks.onRunwayChange?.(this.state.runwayIndex, this.state.runwayEnd);
    });
    [this.elRunwayEndLe, this.elRunwayEndHe].forEach((btn) => {
      btn?.addEventListener('click', () => {
        const end = btn.dataset.menuRwyEnd === 'he' ? 'he' : 'le';
        if (this.state.runwayEnd === end) return;
        this.state.runwayEnd = end;
        this._renderRunwayDirectionButtons();
        this.updateDispatchSummary();
        this.callbacks.onRunwayChange?.(this.state.runwayIndex, this.state.runwayEnd);
      });
    });

    // Livery toggle (Standard vs No-Logo) synced across Page 1 & Page 2
    document.querySelectorAll('[data-livery]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.state.useNoLogo = btn.dataset.livery === 'nologo';
        this._syncButtonSelections();
        this._renderLiveryOptions();
        this._renderAircraftOptions();
        this.updateDispatchSummary();
        if (this.callbacks.onAircraftChange) {
          this.callbacks.onAircraftChange(this.state.aircraftId, this.state.useNoLogo, this.state.liveryId);
        }
      });
    });

    // Time of Day (instant live preview!)
    document.querySelectorAll('[data-time]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.state.timeOfDay = btn.dataset.time;
        this._syncButtonSelections();
        this.callbacks.onTimeChange(this.state.timeOfDay);
      });
    });

    // Weather (instant live preview!)
    document.querySelectorAll('[data-weather]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.state.weather = btn.dataset.weather;
        this._syncButtonSelections();
        this.callbacks.onWeatherChange(this.state.weather);
      });
    });

    // Camera view (instant live preview!)
    document.querySelectorAll('[data-camera]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.state.cameraMode = btn.dataset.camera;
        this._syncButtonSelections();
        this.callbacks.onCameraChange(this.state.cameraMode);
      });
    });

    // Cockpit interior light ON/OFF (instant live preview!)
    document.querySelectorAll('[data-cockpit-light]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.state.cockpitLightOn = btn.dataset.cockpitLight === 'on';
        this._syncButtonSelections();
        this.callbacks.onCockpitLightChange?.(this.state.cockpitLightOn);
      });
    });

    // Graphics quality preset (instant live switch!)
    document.querySelectorAll('[data-quality]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.state.qualityPreset = btn.dataset.quality;
        this._syncButtonSelections();
        this.callbacks.onQualityChange?.(this.state.qualityPreset);
      });
    });

    // Apply & Deploy Scenario/Airport/Aircraft button (keep menu open if callback returns false, e.g. over-range guard)
    document.getElementById('btn-menu-apply')?.addEventListener('click', async () => {
      const result = await this.callbacks.onApplyFlightSetup({ ...this.state });
      if (result !== false) {
        this.close();
      }
    });

    // Resume button
    document.getElementById('btn-menu-resume')?.addEventListener('click', () => {
      this.close();
      this.callbacks.onResume();
    });

    // Page 4 settings toggles
    document.getElementById('opt-hud-overlay')?.addEventListener('change', (e) => {
      this.callbacks.onToggleHudOverlay(e.target.checked);
    });
    document.getElementById('opt-landing-aid')?.addEventListener('change', (e) => {
      this.callbacks.onToggleLandingAid?.(e.target.checked);
    });
    document.getElementById('opt-landing-3d')?.addEventListener('change', (e) => {
      this.callbacks.onToggleLanding3D?.(e.target.checked);
    });
    document.getElementById('opt-npc-labels')?.addEventListener('change', (e) => {
      this.callbacks.onToggleNpcLabels(e.target.checked);
    });
    document.getElementById('opt-roads-enabled')?.addEventListener('change', (e) => {
      this.callbacks.onToggleRoads?.(e.target.checked);
    });
    document.getElementById('opt-damage-enabled')?.addEventListener('change', (e) => {
      this.callbacks.onToggleDamage?.(e.target.checked);
    });
    document.getElementById('opt-audio-mute')?.addEventListener('change', (e) => {
      this.callbacks.onToggleMute(e.target.checked);
    });
    document.getElementById('opt-voice-callouts')?.addEventListener('change', (e) => {
      this.callbacks.onToggleVoiceCallouts?.(e.target.checked);
    });
  }

  _clearSearch(rerender = true) {
    this.browse.searchQuery = '';
    if (this.elSearchInput) this.elSearchInput.value = '';
    this.elSearchClear?.classList.add('hidden');
    if (rerender) this._renderAirportBrowser();
  }

  _syncModeTabs() {
    document.querySelectorAll('[data-ap-mode]').forEach((b) => {
      const active = b.dataset.apMode === this.browse.mode;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', active ? 'true' : 'false');
    });
  }

  _selectAirport(ap, opts = {}) {
    const isWonder = Boolean(opts.isWonder && ap.isWorldWonder);
    this.state.airportIcao = ap.icao;
    this.state.isWonderMode = isWonder;
    this.state.runwayIndex = 0;
    this.state.runwayEnd = 'le';
    if (isWonder && this.state.scenario !== 'low_cruise' && this.state.scenario !== 'cruise') {
      this.state.scenario = 'low_cruise';
    }
    this._syncButtonSelections();
    this._renderSelectedSummary();
    this._renderRunwayOptions();
    this._renderAirportBrowser();
    this.updateDispatchSummary();
    this.callbacks.onAirportPreview?.(ap);
  }

  /** Syncs departure runway & direction when changed inside the Flight Mission Planner tab. */
  syncDepartureRunway(runwayIndex = 0, runwayEnd = 'le') {
    const ap = this._getSelectedAirport();
    const maxIdx = Math.max(0, (ap?.runways?.length || 1) - 1);
    this.state.runwayIndex = Math.max(0, Math.min(maxIdx, Number(runwayIndex) || 0));
    this.state.runwayEnd = runwayEnd === 'he' ? 'he' : 'le';
    if (this.elRunwaySelect) {
      this.elRunwaySelect.value = String(this.state.runwayIndex);
    }
    this._renderRunwayDirectionButtons();
    this.updateDispatchSummary();
  }

  _renderSelectedSummary() {
    const ap = this._getSelectedAirport();
    if (!ap) return;
    const isWonder = Boolean(this.state.isWonderMode && ap.isWorldWonder);
    if (isWonder) {
      if (this.elSelectedCode) this.elSelectedCode.textContent = '✦ 世界奇观';
      if (this.elSelectedName) this.elSelectedName.textContent = ap.wonderName || ap.cnName;
      if (this.elSelectedPath) {
        const pathParts = [ap.continent, ap.country, ap.wonderTag];
        this.elSelectedPath.textContent = pathParts.filter(Boolean).join(' / ');
      }
      if (this.elSelectedMeta) {
        const focusLat = ap.wonderFocus?.lat ?? ap.lat;
        const focusLon = ap.wonderFocus?.lon ?? ap.lon;
        const elevText = ap.wonderFocus?.obstacleHeightM
          ? `地标 ${ap.wonderFocus.obstacleHeightM}m`
          : ap.elevationM != null
            ? `基准海拔 ${Math.round(ap.elevationM)}m`
            : '海拔 --';
        const latStr = `${Math.abs(focusLat).toFixed(2)}°${focusLat >= 0 ? 'N' : 'S'}`;
        const lonStr = `${Math.abs(focusLon).toFixed(2)}°${focusLon >= 0 ? 'E' : 'W'}`;
        this.elSelectedMeta.textContent = `${elevText} · ${latStr}, ${lonStr}`;
      }
      return;
    }
    const iataBadge = ap.iata ? `/${ap.iata}` : '';
    if (this.elSelectedCode) this.elSelectedCode.textContent = `${ap.icao}${iataBadge}`;
    if (this.elSelectedName) this.elSelectedName.textContent = ap.cnName;
    if (this.elSelectedPath) {
      const pathParts = [ap.continent, ap.country, ap.state];
      if (ap.city && ap.city !== ap.state) pathParts.push(ap.city);
      this.elSelectedPath.textContent = pathParts.filter(Boolean).join(' / ');
    }
    if (this.elSelectedMeta) {
      const elevText = ap.elevationM != null ? `海拔 ${Math.round(ap.elevationM)}m` : '海拔 --';
      const latStr = `${Math.abs(ap.lat).toFixed(2)}°${ap.lat >= 0 ? 'N' : 'S'}`;
      const lonStr = `${Math.abs(ap.lon).toFixed(2)}°${ap.lon >= 0 ? 'E' : 'W'}`;
      this.elSelectedMeta.textContent = `${elevText} · ${latStr}, ${lonStr}`;
    }
  }

  _renderAirportBrowser() {
    const query = this.browse.searchQuery.trim();
    if (query) {
      this.elBrowserRegion?.classList.add('hidden');
      this.elBrowserWonders?.classList.add('hidden');
      this.elSearchPanel?.classList.remove('hidden');
      this._renderSearchResults(query);
      return;
    }

    this.elSearchPanel?.classList.add('hidden');
    if (this.browse.mode === 'wonders') {
      this.elBrowserRegion?.classList.add('hidden');
      this.elBrowserWonders?.classList.remove('hidden');
      this._renderWondersBrowser();
    } else {
      this.elBrowserWonders?.classList.add('hidden');
      this.elBrowserRegion?.classList.remove('hidden');
      this._renderRegionBrowser();
    }
  }

  _createNavItem(label, count, isActive, onClick, isWonder = false) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ap-nav-item' + (isWonder ? ' is-wonder' : '') + (isActive ? ' active' : '');
    btn.innerHTML = `<span class="ap-nav-name">${escapeHtml(label)}</span><span class="ap-nav-cnt">${count}</span>`;
    btn.title = `${label} (${count})`;
    btn.addEventListener('click', onClick);
    return btn;
  }

  _createAirportCard(ap, opts = {}) {
    const { showPath = false, wonderStyle = false, highlightTokens = null } = opts;
    const isWonderCard = Boolean(wonderStyle && ap.isWorldWonder);
    const card = document.createElement('button');
    card.type = 'button';
    const isSelected =
      ap.icao === this.state.airportIcao && Boolean(this.state.isWonderMode) === isWonderCard;
    card.className =
      'airport-card' +
      (isSelected ? ' selected' : '') +
      (isWonderCard ? ' is-wonder-card' : '');

    if (isWonderCard) {
      const titleText = ap.wonderName || ap.cnName;
      const nameHtml = highlightText(titleText, highlightTokens);
      const wonderLbl = ap.wonderTag || '世界奇观';
      const badgeHtml =
        `<span class="ap-prov prov-world">${highlightText(wonderLbl, highlightTokens)}</span>` +
        `<span class="ap-prov prov-intl">${highlightText(ap.country || '', highlightTokens)}</span>`;
      const parts = [ap.continent, ap.country, ap.state];
      const pathStr = parts.filter(Boolean).join(' · ');
      const elevStr = ap.wonderFocus?.obstacleHeightM
        ? `地标 ${ap.wonderFocus.obstacleHeightM}m`
        : ap.elevationM != null
          ? `海拔 ${Math.round(ap.elevationM)}m`
          : '';
      const metaLine = ['低空 / 高空巡航 · 机场开放降落', elevStr].filter(Boolean).join(' · ');
      card.innerHTML = `
        <div class="ap-card-top">
          <span class="ap-code is-wonder-code">✦ 世界奇观</span>
          <span class="ap-badges">${badgeHtml}</span>
        </div>
        <div class="ap-cn" title="${escapeHtml(titleText)}">${nameHtml}</div>
        <div class="ap-path-line">${highlightText(pathStr, highlightTokens)}</div>
        <div class="ap-meta">${metaLine}</div>
      `;
      card.addEventListener('click', () => this._selectAirport(ap, { isWonder: true }));
      return card;
    }

    const rwyMaxM = Math.round(Math.max(...ap.runways.map((r) => r.lengthM)));
    const iataBadge = ap.iata ? `/${ap.iata}` : '';
    const codeHtml = highlightText(`${ap.icao}${iataBadge}`, highlightTokens);
    const nameHtml = highlightText(ap.cnName, highlightTokens);

    const provClass = PROVINCE_BADGE_CLASS[ap.state] || PROVINCE_BADGE_CLASS[ap.province] || 'prov-intl';
    const tagLabel = ap.city && ap.city !== ap.state ? ap.city : ap.state || ap.province || '';
    const badgeHtml = `<span class="ap-prov ${provClass}">${highlightText(tagLabel, highlightTokens)}</span>`;

    let pathLineHtml = '';
    if (showPath) {
      const parts = [ap.continent, ap.country, ap.state];
      if (ap.city && ap.city !== ap.state) parts.push(ap.city);
      const pathStr = parts.filter(Boolean).join(' · ');
      pathLineHtml = `<div class="ap-path-line">${highlightText(pathStr, highlightTokens)}</div>`;
    }

    const elevStr = ap.elevationM != null ? ` · 海拔 ${Math.round(ap.elevationM)}m` : '';
    card.innerHTML = `
      <div class="ap-card-top">
        <span class="ap-code">${codeHtml}</span>
        <span class="ap-badges">${badgeHtml}</span>
      </div>
      <div class="ap-cn" title="${escapeHtml(ap.cnName)}">${nameHtml}</div>
      ${pathLineHtml}
      <div class="ap-meta">${ap.runways.length}条跑道 · 最长 ${rwyMaxM}m${elevStr}</div>
    `;
    card.addEventListener('click', () => this._selectAirport(ap, { isWonder: false }));
    return card;
  }

  /** Mode 1: 4-level administrative region browser (洲 -> 国家 -> 省/州 -> 城市/机场) */
  _renderRegionBrowser() {
    const all = this.airports;

    // Level 1: Continent (洲)
    const continentGroups = groupByKey(all, (a) => a.continent || '亚洲');
    const orderedContinents = sortContinents(continentGroups.map((g) => g.name)).map((name) =>
      continentGroups.find((g) => g.name === name),
    );
    if (this.browse.continent !== 'all' && !orderedContinents.some((g) => g.name === this.browse.continent)) {
      this.browse.continent = 'all';
    }

    if (this.elListContinent) {
      this.elListContinent.innerHTML = '';
      this.elListContinent.appendChild(
        this._createNavItem('全部洲', all.length, this.browse.continent === 'all', () => {
          this.browse.continent = 'all';
          this.browse.country = 'all';
          this.browse.state = 'all';
          this.browse.city = 'all';
          this._renderRegionBrowser();
        }),
      );
      for (const g of orderedContinents) {
        this.elListContinent.appendChild(
          this._createNavItem(g.name, g.items.length, this.browse.continent === g.name, () => {
            this.browse.continent = g.name;
            this.browse.country = 'all';
            this.browse.state = 'all';
            this.browse.city = 'all';
            this._renderRegionBrowser();
          }),
        );
      }
    }
    if (this.elCntContinent) this.elCntContinent.textContent = `${orderedContinents.length} 洲`;

    const inContinent =
      this.browse.continent === 'all' ? all : all.filter((a) => (a.continent || '亚洲') === this.browse.continent);

    // Level 2: Country (国家)
    const countryGroups = sortCountries(groupByKey(inContinent, (a) => a.country || '中国'));
    if (this.browse.country !== 'all' && !countryGroups.some((g) => g.name === this.browse.country)) {
      this.browse.country = 'all';
    }

    if (this.elListCountry) {
      this.elListCountry.innerHTML = '';
      this.elListCountry.appendChild(
        this._createNavItem('全部国家', inContinent.length, this.browse.country === 'all', () => {
          this.browse.country = 'all';
          this.browse.state = 'all';
          this.browse.city = 'all';
          this._renderRegionBrowser();
        }),
      );
      for (const g of countryGroups) {
        this.elListCountry.appendChild(
          this._createNavItem(g.name, g.items.length, this.browse.country === g.name, () => {
            this.browse.country = g.name;
            this.browse.state = 'all';
            this.browse.city = 'all';
            this._renderRegionBrowser();
          }),
        );
      }
    }
    if (this.elCntCountry) this.elCntCountry.textContent = `${countryGroups.length} 国`;

    const inCountry =
      this.browse.country === 'all' ? inContinent : inContinent.filter((a) => (a.country || '中国') === this.browse.country);

    // Level 3: State / Province (省 / 州)
    const stateGroups = sortStates(
      groupByKey(inCountry, (a) => a.state || a.province || '其他'),
      this.browse.country,
    );
    if (this.browse.state !== 'all' && !stateGroups.some((g) => g.name === this.browse.state)) {
      this.browse.state = 'all';
    }

    if (this.elListState) {
      this.elListState.innerHTML = '';
      this.elListState.appendChild(
        this._createNavItem('全部省 / 州', inCountry.length, this.browse.state === 'all', () => {
          this.browse.state = 'all';
          this.browse.city = 'all';
          this._renderRegionBrowser();
        }),
      );
      for (const g of stateGroups) {
        this.elListState.appendChild(
          this._createNavItem(g.name, g.items.length, this.browse.state === g.name, () => {
            this.browse.state = g.name;
            this.browse.city = 'all';
            this._renderRegionBrowser();
          }),
        );
      }
    }
    if (this.elCntState) this.elCntState.textContent = `${stateGroups.length} 项`;

    const inState =
      this.browse.state === 'all'
        ? inCountry
        : inCountry.filter((a) => (a.state || a.province || '其他') === this.browse.state);

    // Level 4: Cities & Airports (城市 / 机场)
    const cityGroups = groupByKey(inState, (a) => a.city || a.state || a.province || '其他').sort(
      (a, b) => a.minPriority - b.minPriority || a.name.localeCompare(b.name, 'zh-CN'),
    );
    if (this.browse.city !== 'all' && !cityGroups.some((g) => g.name === this.browse.city)) {
      this.browse.city = 'all';
    }

    // Quick city filter bar when multiple cities exist in the active scope
    if (this.elCityChips) {
      this.elCityChips.innerHTML = '';
      if (cityGroups.length > 1) {
        this.elCityChips.classList.remove('hidden');
        const allChip = document.createElement('button');
        allChip.type = 'button';
        allChip.className = 'ap-city-chip' + (this.browse.city === 'all' ? ' active' : '');
        allChip.textContent = `全部城市 (${inState.length})`;
        allChip.addEventListener('click', () => {
          this.browse.city = 'all';
          this._renderRegionBrowser();
        });
        this.elCityChips.appendChild(allChip);

        for (const cg of cityGroups) {
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'ap-city-chip' + (this.browse.city === cg.name ? ' active' : '');
          chip.textContent = `${cg.name} (${cg.items.length})`;
          chip.addEventListener('click', () => {
            this.browse.city = cg.name;
            this._renderRegionBrowser();
          });
          this.elCityChips.appendChild(chip);
        }
      } else {
        this.elCityChips.classList.add('hidden');
      }
    }

    const visibleGroups =
      this.browse.city === 'all' ? cityGroups : cityGroups.filter((g) => g.name === this.browse.city);
    const totalVisible = visibleGroups.reduce((sum, g) => sum + g.items.length, 0);

    if (this.elAirportsColTitle) {
      const scopeParts = [
        this.browse.continent !== 'all' ? this.browse.continent : null,
        this.browse.country !== 'all' ? this.browse.country : null,
        this.browse.state !== 'all' ? this.browse.state : null,
        this.browse.city !== 'all' ? this.browse.city : null,
      ].filter(Boolean);
      this.elAirportsColTitle.textContent =
        scopeParts.length > 0 ? `城市 / 机场 · ${scopeParts.join(' / ')}` : '城市 / 机场 · 全部';
    }
    if (this.elCntAirport) this.elCntAirport.textContent = `${totalVisible} 个机场`;

    if (this.elAirportList) {
      this.elAirportList.innerHTML = '';
      if (totalVisible === 0) {
        this.elAirportList.innerHTML = '<div class="ap-empty-state">当前分类下暂无机场</div>';
        return;
      }

      const showPath = this.browse.country === 'all' || this.browse.state === 'all';
      for (const cg of visibleGroups) {
        const groupEl = document.createElement('div');
        groupEl.className = 'ap-city-group';

        const header = document.createElement('div');
        header.className = 'ap-city-group-head';
        const sample = cg.items[0];
        const prefix =
          this.browse.state === 'all' && sample?.state && sample.state !== cg.name
            ? `${sample.state} · `
            : '';
        header.innerHTML = `<span>${escapeHtml(prefix + cg.name)}</span><small>${cg.items.length}</small>`;
        groupEl.appendChild(header);

        const grid = document.createElement('div');
        grid.className = 'ap-city-grid';
        for (const ap of cg.items) {
          grid.appendChild(this._createAirportCard(ap, { showPath }));
        }
        groupEl.appendChild(grid);
        this.elAirportList.appendChild(groupEl);
      }
    }
  }

  /** Mode 2: World Wonders grouped by Country (国家 -> 世界奇观) */
  _renderWondersBrowser() {
    const wonders = this.airports.filter((a) => a.isWorldWonder);
    const countryGroups = sortCountries(groupByKey(wonders, (a) => a.country || '其他'));

    if (this.browse.wonderCountry !== 'all' && !countryGroups.some((g) => g.name === this.browse.wonderCountry)) {
      this.browse.wonderCountry = 'all';
    }

    if (this.elListWonderCountry) {
      this.elListWonderCountry.innerHTML = '';
      this.elListWonderCountry.appendChild(
        this._createNavItem(
          '全部国家',
          wonders.length,
          this.browse.wonderCountry === 'all',
          () => {
            this.browse.wonderCountry = 'all';
            this._renderWondersBrowser();
          },
          true,
        ),
      );
      for (const g of countryGroups) {
        this.elListWonderCountry.appendChild(
          this._createNavItem(
            g.name,
            g.items.length,
            this.browse.wonderCountry === g.name,
            () => {
              this.browse.wonderCountry = g.name;
              this._renderWondersBrowser();
            },
            true,
          ),
        );
      }
    }
    if (this.elCntWonderCountry) this.elCntWonderCountry.textContent = `${countryGroups.length} 国`;

    const visibleWonders =
      this.browse.wonderCountry === 'all'
        ? wonders
        : wonders.filter((a) => (a.country || '其他') === this.browse.wonderCountry);

    if (this.elWondersColTitle) {
      this.elWondersColTitle.textContent =
        this.browse.wonderCountry === 'all'
          ? '世界奇观 · 全部国家'
          : `世界奇观 · ${this.browse.wonderCountry}`;
    }
    if (this.elCntWonderItem) this.elCntWonderItem.textContent = `${visibleWonders.length} 处`;

    if (this.elListWonderItems) {
      this.elListWonderItems.innerHTML = '';
      if (visibleWonders.length === 0) {
        this.elListWonderItems.innerHTML = '<div class="ap-empty-state">该国家下暂未收录世界奇观</div>';
        return;
      }
      for (const ap of visibleWonders) {
        this.elListWonderItems.appendChild(this._createAirportCard(ap, { wonderStyle: true, showPath: true }));
      }
    }
  }

  /** Keyword search across Continent / Country / State / City / Airport Name / ICAO / IATA / Wonder */
  _renderSearchResults(rawQuery) {
    const tokens = rawQuery
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);

    const matchesAll = this.airports.filter((ap) => {
      const hay = ap.searchText || `${ap.icao} ${ap.iata} ${ap.cnName} ${ap.name}`.toLowerCase();
      return tokens.every((t) => hay.includes(t));
    });

    const isWondersScope = this.browse.mode === 'wonders';
    const results = isWondersScope ? matchesAll.filter((ap) => ap.isWorldWonder) : matchesAll;

    if (this.elSearchSummary) {
      const scopeLabel = isWondersScope ? '世界奇观' : '全部机场';
      this.elSearchSummary.textContent = `在「${scopeLabel}」中找到 ${results.length} 个匹配结果（关键字：“${rawQuery}”）`;
    }

    if (this.elSearchScopeBtn) {
      if (isWondersScope && results.length === 0 && matchesAll.length > 0) {
        this.elSearchScopeBtn.textContent = `在行政区划中找到 ${matchesAll.length} 个结果 · 切换查看`;
        this.elSearchScopeBtn.classList.remove('hidden');
      } else {
        this.elSearchScopeBtn.classList.add('hidden');
      }
    }

    if (this.elSearchResults) {
      this.elSearchResults.innerHTML = '';
      if (results.length === 0) {
        this.elSearchResults.innerHTML =
          '<div class="ap-empty-state">未找到匹配的机场或世界奇观，请尝试搜索洲、国家、省/州、城市、机场名称或 ICAO/IATA 代码。</div>';
        return;
      }
      for (const ap of results) {
        this.elSearchResults.appendChild(
          this._createAirportCard(ap, {
            showPath: true,
            wonderStyle: isWondersScope && ap.isWorldWonder,
            highlightTokens: tokens,
          }),
        );
      }
    }
  }

  _renderLiveryOptions() {
    if (!this.elLiveryGrid) return;
    const supportsLivery = isAirlinerWithLiveries(this.state.aircraftId);
    const activePreset = getPresetAirlineById(this.state.liveryId) || AIRLINE_PRESETS[0];

    if (this.elLiverySection) {
      this.elLiverySection.classList.toggle('is-disabled', !supportsLivery);
    }
    if (this.elLiveryActiveBadge) {
      if (!supportsLivery) {
        this.elLiveryActiveBadge.textContent = `${this.state.aircraftId} · 通用机身`;
      } else if (this.state.useNoLogo) {
        this.elLiveryActiveBadge.textContent = `${this.state.aircraftId} · 无 Logo 素模`;
      } else {
        const reg = activePreset.registrations?.[this.state.aircraftId] || '';
        this.elLiveryActiveBadge.textContent = `${this.state.aircraftId} · ${activePreset.airlineCn}${reg ? ` (${reg})` : ''}`;
      }
    }
    if (this.elLiveryHint) {
      const count = AIRLINE_PRESETS.length;
      this.elLiveryHint.textContent = !supportsLivery
        ? `当前为非客机平台，切换至任一商业客机即可自由搭配 ${count} 家航司涂装`
        : this.state.useNoLogo
          ? '当前处于素模模式，点击下方任意航司涂装可立即启用标准涂装'
          : `支持任意商业客机自由搭配 ${count} 家航空公司真实涂装 · 实时热切换`;
    }

    this.elLiveryGrid.innerHTML = '';
    for (const preset of AIRLINE_PRESETS) {
      const card = document.createElement('button');
      card.type = 'button';
      const isSelected = supportsLivery && !this.state.useNoLogo && preset.id === activePreset.id;
      card.className = 'livery-card' + (isSelected ? ' selected' : '');
      card.disabled = !supportsLivery;
      const swatchHtml = (preset.swatch || ['#fff', '#0ea5e9', '#ef4444'])
        .map((c) => `<span style="background:${c}"></span>`)
        .join('');
      card.innerHTML = `
        <div class="livery-swatch">${swatchHtml}</div>
        <div class="livery-card-top">
          <span class="livery-cn">${escapeHtml(preset.airlineCn)}</span>
          <span class="livery-iata">${escapeHtml(preset.iata)}</span>
        </div>
        <div class="livery-en">${escapeHtml(preset.airlineEn)}</div>
      `;
      card.addEventListener('click', () => {
        if (!supportsLivery) return;
        this.state.liveryId = preset.id;
        this.state.useNoLogo = false;
        this._syncButtonSelections();
        this._renderLiveryOptions();
        this._renderAircraftOptions();
        this.updateDispatchSummary();
        if (this.callbacks.onLiveryChange) {
          this.callbacks.onLiveryChange(this.state.aircraftId, this.state.liveryId);
        } else if (this.callbacks.onAircraftChange) {
          this.callbacks.onAircraftChange(this.state.aircraftId, false, this.state.liveryId);
        }
      });
      this.elLiveryGrid.appendChild(card);
    }
  }

  _renderAircraftOptions() {
    const selectAircraft = (id) => {
      this.state.aircraftId = id;
      // Keep the user's chosen airline livery if valid, or fall back to aircraft's default preset
      if (isAirlinerWithLiveries(id) && !getPresetAirlineById(this.state.liveryId)) {
        const spec = this.aircraftSpecs.find((x) => x.id === id);
        this.state.liveryId = spec?.defaultLivery || AIRLINE_PRESETS[0].id;
      }
      this._renderLiveryOptions();
      this._renderAircraftOptions();
      this.updateDispatchSummary();
      if (this.callbacks.onAircraftChange) {
        this.callbacks.onAircraftChange(id, this.state.useNoLogo, this.state.liveryId);
      }
    };

    const activePreset = getPresetAirlineById(this.state.liveryId) || AIRLINE_PRESETS[0];

    // Page 2 detailed Hangar cards
    if (this.elHangarGrid) {
      this.elHangarGrid.innerHTML = '';
      for (const s of this.aircraftSpecs) {
        const card = document.createElement('button');
        card.type = 'button';
        const isSel = s.id === this.state.aircraftId;
        card.className = 'hangar-card' + (isSel ? ' selected' : '');
        const cat = CATEGORY_CN[s.category] || s.category;
        const cruiseKt = Math.round(s.physics.cruiseSpeedMs * 1.94384);
        const cruiseKmh = Math.round(s.physics.cruiseSpeedMs * 3.6);
        const thrustKn = Math.round(s.physics.maxThrustN / 1000);
        const vtolTag = s.physics.vtol ? '<span class="hc-vtol">VTOL 垂直起降</span>' : '';
        const liverySubtitle = isAirlinerWithLiveries(s.id)
          ? isSel
            ? this.state.useNoLogo
              ? '无 Logo 素模'
              : `${activePreset.airlineCn} · ${activePreset.airlineEn}`
            : s.livery || ''
          : '';
        const fuelHtml = s.fuel
          ? `
            <div><span>油箱容积</span><b>${s.fuel.capacityLiters.toLocaleString()} L (${formatFuelWeight(s.fuel.capacityKg, s.fuel.capacityKg)})</b></div>
            <div><span>最大航程</span><b>${s.fuel.maxRangeKm.toLocaleString()} km</b></div>
          `
          : '';
        card.innerHTML = `
          <div class="hc-top">
            <div>
              <span class="hc-id">${s.id}</span>
              <span class="hc-cat">${cat}</span>
              ${vtolTag}
            </div>
            <span class="hc-status">${isSel ? '当前执飞' : '点击切换'}</span>
          </div>
          <div class="hc-name">${s.name}${liverySubtitle ? ` · ${liverySubtitle}` : ''}</div>
          <div class="hc-specs">
            <div><span>翼展 / 机长</span><b>${s.geometry.targetWingspanMeters}m / ${s.geometry.targetLengthMeters}m</b></div>
            <div><span>巡航速度</span><b>${cruiseKt} KT (${cruiseKmh} km/h)</b></div>
            <div><span>最大推力</span><b>${thrustKn > 0 ? thrustKn + ' kN' : s.physics.maxThrustN + ' N'}</b></div>
            <div><span>实用升限</span><b>${s.physics.serviceCeilingM.toLocaleString()} m</b></div>
            ${fuelHtml}
          </div>
        `;
        card.addEventListener('click', () => selectAircraft(s.id));
        this.elHangarGrid.appendChild(card);
      }
    }
  }

  _renderRunwayOptions() {
    const ap = this._getSelectedAirport();
    const isWonder = Boolean(this.state.isWonderMode && ap?.isWorldWonder);
    this.elRunwayControls?.classList.toggle('hidden', isWonder);
    this.elWonderRunwayNote?.classList.toggle('hidden', !isWonder);
    if (this.elRunwayBarLabel) {
      this.elRunwayBarLabel.textContent = isWonder ? '奇观空域与降落说明' : '起降跑道与方向选择';
    }
    if (!this.elRunwaySelect) return;
    this.elRunwaySelect.innerHTML = '';
    if (!ap) return;
    ap.runways.forEach((r, idx) => {
      const opt = document.createElement('option');
      opt.value = String(idx);
      opt.textContent = `跑道 ${r.leIdent}/${r.heIdent} (长 ${Math.round(r.lengthM)}m)`;
      this.elRunwaySelect.appendChild(opt);
    });
    const maxIdx = Math.max(0, ap.runways.length - 1);
    this.state.runwayIndex = Math.max(0, Math.min(maxIdx, this.state.runwayIndex || 0));
    this.elRunwaySelect.value = String(this.state.runwayIndex);
    this._renderRunwayDirectionButtons();
  }

  _renderRunwayDirectionButtons() {
    const ap = this._getSelectedAirport();
    const r = ap?.runways?.[this.state.runwayIndex] || ap?.runways?.[0];
    if (!r) return;
    const leHdg = String(Math.round(r.headingDeg)).padStart(3, '0');
    const heHdg = String(Math.round(r.reverseHeadingDeg)).padStart(3, '0');
    if (this.elRunwayEndLe) {
      this.elRunwayEndLe.textContent = `${r.leIdent} · ${leHdg}°`;
      this.elRunwayEndLe.classList.toggle('active', this.state.runwayEnd !== 'he');
    }
    if (this.elRunwayEndHe) {
      this.elRunwayEndHe.textContent = `${r.heIdent} · ${heHdg}°`;
      this.elRunwayEndHe.classList.toggle('active', this.state.runwayEnd === 'he');
    }
  }

  _syncButtonSelections() {
    const isWonder = Boolean(this.state.isWonderMode);
    if (isWonder && this.state.scenario !== 'low_cruise' && this.state.scenario !== 'cruise') {
      this.state.scenario = 'low_cruise';
    }
    if (this.elScenarioGrid) {
      this.elScenarioGrid.classList.toggle('grid-2', isWonder);
      this.elScenarioGrid.classList.toggle('grid-5', !isWonder);
    }
    this.elWonderScenarioHint?.classList.toggle('hidden', !isWonder);
    document.querySelectorAll('[data-scenario]').forEach((b) => {
      const sc = b.dataset.scenario;
      const allowed = !isWonder || sc === 'low_cruise' || sc === 'cruise';
      b.classList.toggle('hidden', !allowed);
      b.disabled = !allowed;
      b.classList.toggle('active', allowed && sc === this.state.scenario);
    });
    document.querySelectorAll('[data-approach-type]').forEach((b) =>
      b.classList.toggle('active', b.dataset.approachType === this.state.approachType),
    );
    if (this.elApproachWrap) {
      this.elApproachWrap.classList.toggle('visible', !isWonder && this.state.scenario === 'approach');
    }
    if (this.elApproachDesc) {
      this.elApproachDesc.textContent = APPROACH_TYPE_DESC[this.state.approachType] || APPROACH_TYPE_DESC.final_ils;
    }
    document.querySelectorAll('[data-emergency-type]').forEach((b) =>
      b.classList.toggle('active', b.dataset.emergencyType === this.state.emergencyType),
    );
    if (this.elEmergencyWrap) {
      this.elEmergencyWrap.classList.toggle('visible', !isWonder && this.state.scenario === 'emergency');
    }
    document.querySelectorAll('[data-time]').forEach((b) =>
      b.classList.toggle('active', b.dataset.time === this.state.timeOfDay),
    );
    document.querySelectorAll('[data-weather]').forEach((b) =>
      b.classList.toggle('active', b.dataset.weather === this.state.weather),
    );
    document.querySelectorAll('[data-camera]').forEach((b) =>
      b.classList.toggle('active', b.dataset.camera === this.state.cameraMode),
    );
    document.querySelectorAll('[data-cockpit-light]').forEach((b) =>
      b.classList.toggle('active', (b.dataset.cockpitLight === 'on') === Boolean(this.state.cockpitLightOn)),
    );
    document.querySelectorAll('[data-quality]').forEach((b) =>
      b.classList.toggle('active', b.dataset.quality === this.state.qualityPreset),
    );
    document.querySelectorAll('[data-livery]').forEach((b) =>
      b.classList.toggle('active', (b.dataset.livery === 'nologo') === Boolean(this.state.useNoLogo)),
    );
  }
}
