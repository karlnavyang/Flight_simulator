/**
 * ESC Game Options Menu (Page 1 = 游戏选项, Page 2 = 按键与系统).
 * Page 1 controls:
 *  - 游戏场景选择: 起飞 / 高空巡航 / 五边进近 / 突发险情 / 机场盘旋
 *  - 机场选择: 北京 & 河北机场列表 + 跑道选择 + 机型选择
 *  - 时间选择: 黎明 / 白天 / 黄昏 / 夜晚
 *  - 天气模拟: 晴天 / 阴天 / 雨天 / 雪天 / 大风
 *  - 游戏视角: 尾随 / 环绕 / 地面塔台 / 驾驶舱
 */
const PROVINCE_BADGE_CLASS = {
  北京: 'prov-bj',
  天津: 'prov-tj',
  河北: 'prov-hb',
  山西: 'prov-sx',
  山东: 'prov-sd',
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

export class MenuUI {
  constructor(callbacks) {
    this.callbacks = callbacks;
    this.isOpen = false;
    this.airports = [];
    this.aircraftSpecs = [];

    this.state = {
      scenario: 'takeoff',
      approachType: 'final_ils',
      emergencyType: 'engine_failure',
      airportIcao: 'ZBAA',
      runwayIndex: 0,
      aircraftId: 'B787',
      useNoLogo: false,
      timeOfDay: 'day',
      weather: 'clear',
      cameraMode: 'chase',
      qualityPreset: 'high',
      provinceFilter: 'all', // 'all' | '北京' | '天津' | '河北' | '山西' | '山东'
    };

    this.elOverlay = document.getElementById('esc-menu-overlay');
    this.elAirportList = document.getElementById('menu-airport-list');
    this.elRunwaySelect = document.getElementById('menu-runway-select');
    this.elAircraftQuick = document.getElementById('menu-aircraft-quick');
    this.elHangarGrid = document.getElementById('menu-hangar-grid');
    this.elApproachWrap = document.getElementById('menu-approach-sub');
    this.elApproachDesc = document.getElementById('menu-approach-desc');
    this.elEmergencyWrap = document.getElementById('menu-emergency-sub');

    this._bindEvents();
  }

  initData(airports, aircraftSpecs, initialState) {
    this.airports = airports;
    this.aircraftSpecs = aircraftSpecs;
    Object.assign(this.state, initialState);

    this._renderAircraftOptions();
    this._renderAirportList();
    this._renderRunwayOptions();
    this._syncButtonSelections();
  }

  open() {
    this.isOpen = true;
    this.elOverlay.classList.add('open');
    this._syncButtonSelections();
    const activeTab = document.querySelector('.menu-tab-btn.active')?.dataset?.tab;
    if (this.callbacks.onTabChange && activeTab) this.callbacks.onTabChange(activeTab);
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

  _bindEvents() {
    // Menu Tabs (Page 1 = 游戏选项, Page 2 = 飞行任务制定, Page 3 = 按键与系统)
    document.querySelectorAll('.menu-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.tab;
        document.querySelectorAll('.menu-tab-btn').forEach((b) => b.classList.toggle('active', b === btn));
        document.querySelectorAll('.menu-page').forEach((p) => p.classList.toggle('active', p.id === `menu-page-${tab}`));
        if (this.callbacks.onTabChange) this.callbacks.onTabChange(tab);
      });
    });

    // Scenario choice cards
    document.querySelectorAll('[data-scenario]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.state.scenario = btn.dataset.scenario;
        this._syncButtonSelections();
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

    // Airport province filter (全部 / 北京 / 天津 / 河北 / 山西 / 山东)
    document.querySelectorAll('[data-province]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.state.provinceFilter = btn.dataset.province;
        document.querySelectorAll('[data-province]').forEach((b) => b.classList.toggle('active', b === btn));
        this._renderAirportList();
      });
    });

    // Runway select
    this.elRunwaySelect?.addEventListener('change', (e) => {
      this.state.runwayIndex = Number(e.target.value) || 0;
    });

    // Livery toggle (Standard vs No-Logo) synced across Page 1 & Page 2
    document.querySelectorAll('[data-livery]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.state.useNoLogo = btn.dataset.livery === 'nologo';
        this._syncButtonSelections();
        if (this.callbacks.onAircraftChange) {
          this.callbacks.onAircraftChange(this.state.aircraftId, this.state.useNoLogo);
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

    // Graphics quality preset (instant live switch!)
    document.querySelectorAll('[data-quality]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.state.qualityPreset = btn.dataset.quality;
        this._syncButtonSelections();
        this.callbacks.onQualityChange?.(this.state.qualityPreset);
      });
    });

    // Apply & Deploy Scenario/Airport/Aircraft button
    document.getElementById('btn-menu-apply')?.addEventListener('click', () => {
      this.callbacks.onApplyFlightSetup({ ...this.state });
      this.close();
    });

    // Resume button
    document.getElementById('btn-menu-resume')?.addEventListener('click', () => {
      this.close();
      this.callbacks.onResume();
    });

    // Page 2 settings toggles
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
    document.getElementById('opt-buildings-enabled')?.addEventListener('change', (e) => {
      this.callbacks.onToggleBuildings?.(e.target.checked);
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

  _renderAircraftOptions() {
    const selectAircraft = (id) => {
      this.state.aircraftId = id;
      this._renderAircraftOptions();
      if (this.callbacks.onAircraftChange) {
        this.callbacks.onAircraftChange(id, this.state.useNoLogo);
      }
    };

    // 1. Page 1 compact quick-pick buttons
    if (this.elAircraftQuick) {
      this.elAircraftQuick.innerHTML = '';
      for (const s of this.aircraftSpecs) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'acft-quick-btn' + (s.id === this.state.aircraftId ? ' active' : '');
        const cat = CATEGORY_CN[s.category] || s.category;
        const liveryTag = s.livery ? ` · ${s.livery}` : '';
        btn.innerHTML = `<span class="aq-id">${s.id}</span><span class="aq-cat">${cat}</span>`;
        btn.title = `${s.name}${liveryTag} · 翼展 ${s.geometry.targetWingspanMeters}m`;
        btn.addEventListener('click', () => selectAircraft(s.id));
        this.elAircraftQuick.appendChild(btn);
      }
    }

    // 2. Page 2 detailed Hangar cards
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
        card.innerHTML = `
          <div class="hc-top">
            <div>
              <span class="hc-id">${s.id}</span>
              <span class="hc-cat">${cat}</span>
              ${vtolTag}
            </div>
            <span class="hc-status">${isSel ? '当前执飞' : '点击切换'}</span>
          </div>
          <div class="hc-name">${s.name}${s.livery ? ` · ${s.livery}` : ''}</div>
          <div class="hc-specs">
            <div><span>翼展 / 机长</span><b>${s.geometry.targetWingspanMeters}m / ${s.geometry.targetLengthMeters}m</b></div>
            <div><span>巡航速度</span><b>${cruiseKt} KT (${cruiseKmh} km/h)</b></div>
            <div><span>最大推力</span><b>${thrustKn > 0 ? thrustKn + ' kN' : s.physics.maxThrustN + ' N'}</b></div>
            <div><span>实用升限</span><b>${s.physics.serviceCeilingM.toLocaleString()} m</b></div>
          </div>
        `;
        card.addEventListener('click', () => selectAircraft(s.id));
        this.elHangarGrid.appendChild(card);
      }
    }
  }

  _renderAirportList() {
    if (!this.elAirportList) return;
    this.elAirportList.innerHTML = '';

    const list = this.airports.filter(
      (a) => this.state.provinceFilter === 'all' || a.province === this.state.provinceFilter,
    );

    for (const ap of list) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'airport-card' + (ap.icao === this.state.airportIcao ? ' selected' : '');
      const rwyMaxM = Math.round(Math.max(...ap.runways.map((r) => r.lengthM)));
      const iataBadge = ap.iata ? `/${ap.iata}` : '';
      const provClass = PROVINCE_BADGE_CLASS[ap.province] || 'prov-hb';
      card.innerHTML = `
        <div class="ap-card-top">
          <span class="ap-code">${ap.icao}${iataBadge}</span>
          <span class="ap-prov ${provClass}">${ap.province}</span>
        </div>
        <div class="ap-cn">${ap.cnName}</div>
        <div class="ap-meta">${ap.runways.length}条跑道 · 最长 ${rwyMaxM}m</div>
      `;
      card.addEventListener('click', () => {
        this.state.airportIcao = ap.icao;
        this.state.runwayIndex = 0;
        this._renderAirportList();
        this._renderRunwayOptions();
        this.callbacks.onAirportPreview?.(ap);
      });
      this.elAirportList.appendChild(card);
    }
  }

  _renderRunwayOptions() {
    if (!this.elRunwaySelect) return;
    const ap = this.airports.find((a) => a.icao === this.state.airportIcao) || this.airports[0];
    this.elRunwaySelect.innerHTML = '';
    if (!ap) return;
    ap.runways.forEach((r, idx) => {
      const opt = document.createElement('option');
      opt.value = String(idx);
      opt.textContent = `跑道 ${r.leIdent} / ${r.heIdent} (航向 ${String(Math.round(r.headingDeg)).padStart(3, '0')}° · 长 ${Math.round(r.lengthM)}m)`;
      this.elRunwaySelect.appendChild(opt);
    });
    this.elRunwaySelect.value = String(this.state.runwayIndex);
  }

  _syncButtonSelections() {
    document.querySelectorAll('[data-scenario]').forEach((b) =>
      b.classList.toggle('active', b.dataset.scenario === this.state.scenario),
    );
    document.querySelectorAll('[data-approach-type]').forEach((b) =>
      b.classList.toggle('active', b.dataset.approachType === this.state.approachType),
    );
    if (this.elApproachWrap) {
      this.elApproachWrap.classList.toggle('visible', this.state.scenario === 'approach');
    }
    if (this.elApproachDesc) {
      this.elApproachDesc.textContent = APPROACH_TYPE_DESC[this.state.approachType] || APPROACH_TYPE_DESC.final_ils;
    }
    document.querySelectorAll('[data-emergency-type]').forEach((b) =>
      b.classList.toggle('active', b.dataset.emergencyType === this.state.emergencyType),
    );
    if (this.elEmergencyWrap) {
      this.elEmergencyWrap.classList.toggle('visible', this.state.scenario === 'emergency');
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
    document.querySelectorAll('[data-quality]').forEach((b) =>
      b.classList.toggle('active', b.dataset.quality === this.state.qualityPreset),
    );
    document.querySelectorAll('[data-livery]').forEach((b) =>
      b.classList.toggle('active', (b.dataset.livery === 'nologo') === Boolean(this.state.useNoLogo)),
    );
  }
}
