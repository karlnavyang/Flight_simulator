import * as THREE from 'three/webgpu';
import { highpModelViewMatrix, highpModelNormalViewMatrix } from 'three/tsl';
import { FlightAudio } from '../audio/FlightAudio.js';
import { CockpitVoice } from './audio/CockpitVoice.js';
import { FlightHUD } from '../hud/FlightHUD.js';
import { LocalProjection, DEG2RAD, M_TO_FT, MS_TO_KT, clamp, headingToDirXZ, normalizeHeadingDeg, shortestAngleDiffDeg } from './world/geo.js';
import { computePresetUtcMs, getTimeZoneOffsetMinutes } from './world/SolarTime.js';
import { loadBeijingHebeiAirports, resolveAirportRunwaysLocal } from './world/airports.js';
import { TerrainManager } from './world/TerrainManager.js';
import { CityBuildingsManager } from './world/CityBuildingsManager.js';
import { RoadNetworkManager } from './world/RoadNetworkManager.js';
import { AirportBuilder, getAirportFacilityZones } from './world/AirportBuilder.js';
import { EnvironmentManager } from './world/EnvironmentManager.js';
import { WaterLayer } from './world/WaterLayer.js';
import { PostProcessingPipeline } from './rendering/PostProcessingPipeline.js';
import { getQualityPreset, loadSavedQualityId, saveQualityId } from './rendering/QualitySettings.js';
import { AircraftModelLoader } from './aircraft/ModelLoader.js';
import { getPresetAirlineById, isAirlinerWithLiveries } from './aircraft/LiveryPainter.js';
import { FlightPhysics, computeISA } from './aircraft/FlightPhysics.js';
import {
  getFuelSpec,
  computeSegmentFuelPlan,
  computeRemainingSegmentKmAfterStop,
  getDefaultScenarioFuelKg,
  greatCircleKm,
  formatFuelWeight,
} from './aircraft/FuelSystem.js';
import { NpcTrafficManager } from './traffic/NpcTrafficManager.js';
import { DamageEffectsManager } from './effects/DamageEffectsManager.js';
import { CameraController } from './camera/CameraController.js';
import { InstrumentsUI } from './ui/InstrumentsUI.js';
import { MenuUI } from './ui/MenuUI.js';
import { MissionPlannerUI, MISSION_APPROACH_MODES, haversineKmAndBearing } from './ui/MissionPlannerUI.js';
import { MapNavModalUI } from './ui/MapNavModalUI.js';
import { LandingGuidanceEngine } from './guidance/LandingGuidance.js';
import { ApproachPathVisual } from './guidance/ApproachPathVisual.js';
import { RouteProfileEngine } from './guidance/RouteProfileEngine.js';
import { Cockpit3DManager } from './cockpit/Cockpit3DManager.js';

class FlightSimulatorApp {
  constructor() {
    this.container = document.getElementById('viewport');
    this.hudCanvas = document.getElementById('center-hud-canvas');
    this.loadingOverlay = document.getElementById('loading-overlay');
    this.loadingText = document.getElementById('loading-text');

    this.paused = true;
    this.worldInitialized = false;
    this.hasStartedFlight = false;
    this._startingFlight = false;
    this._loopStarted = false;
    this._pendingRoadsEnabled = true;
    this._pendingDamageEnabled = true;

    this.showCenterHud = false; // Auto-visible in cockpit fallback, toggleable with Shift+H
    this.instrumentsHidden = false; // Effective hidden state for 2D flight instruments (toggleable with H)
    this.userInstrumentsHidden = false; // Explicit H preference outside 3D cockpit
    this.cockpitInstrumentsOverride = null; // null = auto-hide in 3D cockpit; boolean = manual H override
    this.elapsed = 0;
    this.SIM_RATES = [1, 2, 5, 10];
    this.simRate = 1;
    this.simTimeMs = Date.now();
    this._renderOriginX = 0;
    this._renderOriginZ = 0;

    // Active flight configuration
    this.config = {
      scenario: 'takeoff', // 'takeoff' | 'low_cruise' | 'cruise' | 'approach' | 'emergency'
      approachType: 'final_ils', // 'final_ils' | 'downwind_pattern' | 'radar_vector_30' | 'base_entry' | 'crosswind_circling'
      emergencyType: 'engine_failure',
      airportIcao: 'ZBAA',
      isWonderMode: false,
      runwayIndex: 0,
      runwayEnd: 'le',
      destRunwayIndex: 0,
      destRunwayEnd: 'le',
      aircraftId: 'B787',
      liveryId: 'american',
      useNoLogo: false,
      timeOfDay: 'realtime',
      weather: 'clear',
      cameraMode: 'chase',
      cockpitLightOn: true,
      qualityPreset: loadSavedQualityId(),
      fuelEnabled: true,
    };

    // Keyboard state
    this.keys = new Set();

    // Audio & Flight-Deck Voice / EGPWS Alerts
    this.audio = new FlightAudio('./audio');
    this.cockpitVoice = new CockpitVoice(this.audio);
    this.audioInitialized = false;

    this._initCoreAndUI();
  }

  /** Lightweight startup init: UI, metadata loaders, and input listeners only (NO 3D renderer yet). */
  _initCoreAndUI() {
    this.quality = getQualityPreset(this.config.qualityPreset);

    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.postPipeline = null;
    this.environment = null;
    this.terrain = null;
    this.waterLayer = null;
    this.roadNetwork = null;
    this.cityBuildings = null;
    this.airportBuilder = null;
    this.cockpit3D = null;
    this.npcTraffic = null;
    this.damageEffects = null;
    this.approachPathVisual = null;
    this.cameraCtrl = null;

    this.hud = new FlightHUD(this.hudCanvas);
    this.hud.resize(window.innerWidth, window.innerHeight);

    this.projection = new LocalProjection();
    this.modelLoader = new AircraftModelLoader();
    this.landingGuidance = new LandingGuidanceEngine();
    this._lastGuidance = null;
    this._crashModalTimer = null;
    this.destRunwaysLocal = [];
    this.destAirport = null;
    this.destBaseElevM = null;
    this.stopoverAirportsLocal = [];
    this.stopoverRunwaysLocal = [];
    this._airborneSinceRefuel = false;
    this._stopStableTimer = 0;

    this.playerMesh = null;
    this.physics = null;
    this.airports = [];
    this.activeAirport = null;
    this.activeRunwaysLocal = [];
    this.activeFacilityZones = [];
    this.allAirportsLocal = [];
    this.activeBaseElevM = 35;
    this.activeFlightPlan = null; // { mode, departure, destination, waypoints, legs }
    this.flightPlanLocal = null;  // { mode, destinationIcao, activeLegIndex, legs: [{ ...leg, x, z, elevM }] }
    this.routeProfileEngine = new RouteProfileEngine();
    this.routeStaticProfile = null;
    this.routeAutoPlan = null;
    this._routeProfileSeq = 0;
    this.flightTrail = [];        // [{ lat, lon }] full lossless player track for enlarged map
    this._lastTrailMeta = null;

    this.instrumentsUI = new InstrumentsUI({
      onOpenMenu: () => this.toggleMenu(),
      onCycleCamera: () => this.cycleCamera(),
      onStepSimRate: (delta) => this._stepSimRate(delta),
      onCycleSimRate: () => this._cycleSimRate(),
      onCrashRetry: () => {
        this.instrumentsUI.hideCrashReport();
        this.deployFlight(false);
      },
      onSetThrottle: (v) => {
        if (!this.physics) return;
        if ((this.physics.ap.enabled || this.physics.ap.autoThrottle) && !this.physics.onGround) return;
        this.physics.throttle = clamp(v, 0, 1);
        if (this.physics.throttle > 0.45 && this.physics.reverseThrust) {
          this.physics.reverseThrust = false;
        }
      },
      onStepFlaps: (delta) => {
        if (!this.physics) return;
        this.physics.stepFlaps(delta);
      },
      onToggleSpeedbrake: () => {
        if (!this.physics) return;
        this.physics.toggleSpeedbrake();
      },
      onToggleBrakes: () => {
        if (!this.physics) return;
        this.physics.toggleBrakes();
      },
      onToggleGear: () => {
        this._toggleGear();
      },
      onToggleReverse: () => {
        if (!this.physics) return;
        this.physics.toggleReverseThrust();
      },
      onToggleCockpitLight: () => {
        this._toggleCockpitLight();
      },
      onToggleFuelDump: () => {
        this._toggleFuelDump();
      },
      onToggleAp: () => {
        this._toggleAutopilot();
      },
      onToggleAutoThrottle: () => {
        this._toggleAutoThrottle();
      },
      onToggleApSpeedMode: () => {
        if (!this.physics) return;
        if (this.physics.ap.navManaged) {
          this.physics.setNavManaged(false);
        }
        const mode = this.physics.toggleApSpeedMode();
        const spdTxt =
          mode === 'mach'
            ? `马赫数模式 (M${this.physics.ap.targetMach.toFixed(2)})`
            : `指示空速模式 (${Math.round(this.physics.ap.targetSpeedKt)} KIAS)`;
        this.instrumentsUI.showToast(`AP 速度模式已切换：${spdTxt}`, 2000);
      },
      onAdjustAp: (field, delta) => {
        if (!this.physics) return;
        if (this.physics.ap.navManaged) {
          this.physics.setNavManaged(false);
          this.instrumentsUI.showToast('已切回手动 AP 航向/高度/速度保持（按 N 可恢复航线自动跟随）', 2200);
        }
        if (field === 'hdg') {
          this.physics.ap.targetHeadingDeg = normalizeHeadingDeg(this.physics.ap.targetHeadingDeg + delta);
        } else if (field === 'alt') {
          const { min, max } = this.physics.getApAltBounds();
          this.physics.ap.targetAltitudeFt = clamp(this.physics.ap.targetAltitudeFt + delta, min, max);
        } else if (field === 'spd') {
          if (!this.physics.spec?.physics?.vtol && this.physics.ap.speedMode === 'mach') {
            const machStep = delta > 0 ? (delta >= 20 ? 0.05 : 0.01) : (delta <= -20 ? -0.05 : -0.01);
            const { min, max } = this.physics.getApMachBounds();
            this.physics.ap.targetMach = clamp(Math.round((this.physics.ap.targetMach + machStep) * 100) / 100, min, max);
          } else {
            const { min, max } = this.physics.getApSpeedBounds();
            this.physics.ap.targetSpeedKt = clamp(this.physics.ap.targetSpeedKt + delta, min, max);
          }
        }
      },
      onSyncApField: (field) => {
        if (!this.physics) return;
        if (this.physics.ap.navManaged) {
          this.physics.setNavManaged(false);
        }
        if (field === 'hdg') {
          this.physics.ap.targetHeadingDeg = normalizeHeadingDeg(Math.round(this.physics.headingDeg));
        } else if (field === 'alt') {
          const { min, max } = this.physics.getApAltBounds();
          this.physics.ap.targetAltitudeFt = clamp(Math.round((this.physics.altitudeM * M_TO_FT) / 100) * 100, min, max);
        } else if (field === 'spd') {
          if (!this.physics.spec?.physics?.vtol && this.physics.ap.speedMode === 'mach') {
            const { min, max } = this.physics.getApMachBounds();
            this.physics.ap.targetMach = clamp(Math.round(this.physics.mach * 100) / 100, min, max);
          } else {
            const { min, max } = this.physics.getApSpeedBounds();
            const curIasMs = this.physics.iasMs ?? this.physics.airspeedMs;
            this.physics.ap.targetSpeedKt = clamp(Math.round((curIasMs * MS_TO_KT) / 5) * 5, min, max);
          }
        }
      },
      onToggleStabilizer: (axis) => {
        if (!this.physics) return;
        this.physics.toggleStabilizer(axis);
      },
      onToggleLandingPanel: () => this._toggleLandingPanel(),
      onToggleLandingAid: () => this._toggleLandingAid(),
      onToggleLanding3D: () => this._toggleLanding3D(),
      onTogglePatternSide: () => {
        const side = this.landingGuidance.togglePatternSide();
        this.instrumentsUI.showToast(`五边方向已切换为：${side === 1 ? '右五边 (右转起落)' : '左五边 (左转起落)'}`, 2000);
      },
      onToggleRunwayEnd: () => {
        this.landingGuidance.toggleRunwayEnd();
        const rwy = this._lastGuidance?.runway;
        const nextIdent = rwy ? rwy.oppositeIdent : '';
        this.instrumentsUI.showToast(`目标着陆跑道端已切换${nextIdent ? `至 RWY ${nextIdent}` : ''}`, 2000);
      },
      onSyncGuidanceToAp: () => {
        if (!this.physics || !this._lastGuidance) return;
        const g = this._lastGuidance;
        const { min, max } = this.physics.getApSpeedBounds();
        const altBounds = this.physics.getApAltBounds();
        this.physics.ap.speedMode = 'ias';
        this.physics.ap.targetHeadingDeg = normalizeHeadingDeg(Math.round(g.targetHeadingDeg));
        this.physics.ap.targetAltitudeFt = clamp(Math.round(g.targetAltFt / 100) * 100, altBounds.min, altBounds.max);
        this.physics.ap.targetSpeedKt = clamp(Math.round(g.targetIasKt / 5) * 5, min, max);
        this.instrumentsUI.showToast(
          `已将 ${g.phase.label} 目标同步至 AP：航向 ${String(Math.round(this.physics.ap.targetHeadingDeg) % 360).padStart(3, '0')}° · 高度 ${this.physics.ap.targetAltitudeFt} FT · 空速 ${this.physics.ap.targetSpeedKt} IAS`,
          3000,
        );
      },
      onNdRangeChange: (rangeKm) => {
        this.mapNavModal?.setNdRangeKm(rangeKm, false);
      },
    });

    this.menuUI = new MenuUI({
      onTimeChange: (tod) => {
        this.config.timeOfDay = tod;
        this._applyTimePreset(tod, { forceEnvMap: true });
      },
      onWeatherChange: (w) => {
        this.config.weather = w;
        if (!this.worldInitialized) return;
        this.environment.setWeather(w);
      },
      onCameraChange: (cam) => {
        this.config.cameraMode = cam;
        if (!this.worldInitialized) return;
        this.cameraCtrl.setMode(cam);
        this.cockpitInstrumentsOverride = null;
        this._syncInstrumentsVisibility();
      },
      onCockpitLightChange: (isOn) => {
        this._setCockpitLight(isOn, false);
      },
      onQualityChange: (qualityId) => {
        if (!this.worldInitialized) {
          const preset = getQualityPreset(qualityId);
          this.config.qualityPreset = preset.id;
          this.quality = preset;
          saveQualityId(preset.id);
          return;
        }
        this.setQualityPreset(qualityId);
      },
      onAircraftChange: async (aircraftId, useNoLogo, liveryId) => {
        this.config.aircraftId = aircraftId;
        this.config.useNoLogo = Boolean(useNoLogo);
        if (liveryId) this.config.liveryId = liveryId;
        const spec = this.modelLoader.getSpec(aircraftId);
        if (spec) this.missionPlanner?.setAircraftSpec(spec);
        if (!this.worldInitialized) return;
        await this.swapAircraftLive(aircraftId, this.config.useNoLogo, this.config.liveryId);
        this._syncInstrumentsVisibility();
      },
      onLiveryChange: async (aircraftId, liveryId) => {
        this.config.aircraftId = aircraftId;
        this.config.useNoLogo = false;
        this.config.liveryId = liveryId;
        if (!this.worldInitialized) return;
        await this.swapAircraftLive(aircraftId, false, liveryId);
        this._syncInstrumentsVisibility();
      },
      onAirportPreview: (ap) => {
        const spec = this.modelLoader.getSpec(this.config.aircraftId);
        this.missionPlanner?.setDepartureAirport(ap, spec || spec?.physics?.cruiseSpeedMs);
        if (!this.hasStartedFlight && ap) {
          this.missionPlanner?.updatePlayerPosition(ap.lat, ap.lon, ap.runways?.[0]?.headingDeg || 0);
        }
      },
      onRunwayChange: (runwayIndex, runwayEnd) => {
        this.missionPlanner?.setDepartureRunway(runwayIndex, runwayEnd);
      },
      onApproachTypePreview: (approachType) => {
        this.missionPlanner?.setApproachType(approachType);
      },
      onApplyFlightSetup: async (newState) => {
        const activeTab = document.querySelector('.menu-tab-btn.active')?.dataset?.tab;
        const shouldGuardMission = Boolean(
          this.missionPlanner &&
            this.missionPlanner.hasMission() &&
            (this.missionPlanner.hasPendingChanges || activeTab === 'mission' || !this.hasStartedFlight),
        );
        if (shouldGuardMission && !this.missionPlanner.checkAndGuardOverRange()) {
          this.menuUI.switchTab('mission');
          return false;
        }
        if (!this.hasStartedFlight) {
          return await this._startInitialFlight(newState);
        }
        const shouldSyncMission = Boolean(
          this.missionPlanner && (this.missionPlanner.hasPendingChanges || activeTab === 'mission'),
        );
        if (shouldSyncMission) {
          const nextPlan = this.missionPlanner.getFlightPlan();
          this.activeFlightPlan = nextPlan?.legs?.length > 0 ? nextPlan : null;
          this.missionPlanner.markApplied();
          if (nextPlan?.approachType) {
            newState.approachType = nextPlan.approachType;
          }
          if (nextPlan?.depRunwayIndex != null) {
            newState.runwayIndex = nextPlan.depRunwayIndex;
            newState.runwayEnd = nextPlan.depRunwayEnd === 'he' ? 'he' : 'le';
          }
          if (nextPlan?.destRunwayIndex != null) {
            newState.destRunwayIndex = nextPlan.destRunwayIndex;
            newState.destRunwayEnd = nextPlan.destRunwayEnd === 'he' ? 'he' : 'le';
          }
        }
        Object.assign(this.config, newState);
        this.paused = false;
        await this.deployFlight(true);
        if (shouldSyncMission) {
          if (!this.activeFlightPlan) {
            this.flightPlanLocal = null;
          }
          this.mapNavModal?.onFlightPlanUpdated(this.flightPlanLocal, this.activeFlightPlan);
        }
      },
      onResume: () => {
        if (!this.hasStartedFlight) {
          this._startInitialFlight({ ...this.menuUI.state });
          return;
        }
        this.paused = false;
        this._syncPendingMissionOnMenuClose();
      },
      onToggleHudOverlay: (checked) => {
        this.showCenterHud = checked;
      },
      onToggleLandingAid: (checked) => {
        this.landingGuidance.enabled = Boolean(checked);
        this.menuUI.syncLandingAidOptions(this.landingGuidance.enabled, this.landingGuidance.show3DPath);
        if (this.hasStartedFlight) {
          this.instrumentsUI.showToast(
            this.landingGuidance.enabled ? '已开启 ILS 仪表降落与五边路线辅助' : '已关闭仪表降落辅助',
            1800,
          );
        }
      },
      onToggleLanding3D: (checked) => {
        this.landingGuidance.show3DPath = Boolean(checked);
        this.menuUI.syncLandingAidOptions(this.landingGuidance.enabled, this.landingGuidance.show3DPath);
        if (this.hasStartedFlight) {
          this.instrumentsUI.showToast(
            this.landingGuidance.show3DPath ? '已开启 3D 五边天路航线与空中门框' : '已隐藏 3D 天路航线',
            1800,
          );
        }
      },
      onToggleNpcLabels: (checked) => {
        this.instrumentsUI.showNpcTags = checked;
      },
      onToggleRoads: (enabled) => {
        this._pendingRoadsEnabled = Boolean(enabled);
        this.roadNetwork?.setEnabled(enabled);
        if (this.hasStartedFlight) {
          this.instrumentsUI.showToast(enabled ? '已开启 3D 公路网与实时车流' : '已隐藏 3D 公路网', 1800);
        }
      },
      onToggleDamage: (enabled) => {
        this._pendingDamageEnabled = Boolean(enabled);
        if (this.physics) {
          this.physics.damageEnabled = enabled;
          if (!enabled && this.physics.damage.crashed) {
            this.instrumentsUI.hideCrashReport();
            this.deployFlight(false);
          }
          if (this.hasStartedFlight) {
            this.instrumentsUI.showToast(
              enabled ? '已开启真实受损与坠毁物理模式' : '已关闭受损坠毁（自由无敌练习模式）',
              2200,
            );
          }
        }
      },
      onToggleMute: (muted) => {
        this.audio.setMuted(muted);
        this.cockpitVoice.setMuted(muted);
      },
      onToggleVoiceCallouts: (enabled) => {
        this.cockpitVoice.setEnabled(enabled);
        if (this.hasStartedFlight) {
          this.instrumentsUI.showToast(
            enabled ? '已开启驾驶舱语音与航电告警提示' : '已关闭驾驶舱语音提示',
            1800,
          );
        }
      },
      onTabChange: (tab) => {
        if (tab === 'mission' && this.missionPlanner) {
          if (this.physics && this.hasStartedFlight) {
            const ll = this.projection.xzToLatLon(this.physics.position.x, this.physics.position.z);
            this.missionPlanner.updatePlayerPosition(ll.lat, ll.lon, this.physics.headingDeg);
          } else {
            const depAp = this.airports.find((a) => a.icao === this.menuUI?.state?.airportIcao) || this.airports[0];
            if (depAp) {
              this.missionPlanner.updatePlayerPosition(depAp.lat, depAp.lon, depAp.runways?.[0]?.headingDeg || 0);
            }
          }
          requestAnimationFrame(() => this.missionPlanner.onTabShown());
        }
      },
    });

    this.missionPlanner = new MissionPlannerUI({
      onMissionChange: (summaryText) => {
        this.menuUI?.updateDispatchSummary(summaryText);
      },
      onApproachTypeChange: (approachType) => {
        this.menuUI?.syncApproachType(approachType);
      },
      onFuelEnabledChange: (enabled) => {
        this.config.fuelEnabled = Boolean(enabled);
        if (this.physics) {
          this.physics.setFuelEnabled(this.config.fuelEnabled);
        }
        if (this.hasStartedFlight) {
          this.instrumentsUI.showToast(
            this.config.fuelEnabled
              ? '已开启真实燃油系统：飞行中消耗燃油并受载重影响'
              : '已关闭燃油消耗（无限燃油模式，完全同原版飞行）',
            2600,
          );
        }
      },
      onDepRunwayChange: (runwayIndex, runwayEnd) => {
        this.menuUI?.syncDepartureRunway(runwayIndex, runwayEnd);
      },
      onApplyMission: async (plan) => {
        if (!this.hasStartedFlight) {
          await this._startInitialFlight({ ...this.menuUI.state }, plan);
          return;
        }
        this.menuUI.close();
        this.paused = false;
        if (plan?.approachType) {
          this.config.approachType = plan.approachType;
          this.menuUI?.syncApproachType(plan.approachType);
        }
        if (typeof plan?.fuelEnabled === 'boolean') {
          this.config.fuelEnabled = plan.fuelEnabled;
          this.physics?.setFuelEnabled(plan.fuelEnabled);
        }
        const nextDepIdx = plan?.depRunwayIndex ?? this.menuUI?.state?.runwayIndex ?? this.config.runwayIndex;
        const nextDepEnd = (plan?.depRunwayEnd ?? this.menuUI?.state?.runwayEnd ?? this.config.runwayEnd) === 'he' ? 'he' : 'le';
        const depAirportChanged = Boolean(
          this.menuUI?.state?.airportIcao && this.menuUI.state.airportIcao !== this.config.airportIcao,
        );
        const depRunwayChangedOnGround =
          Boolean(this.physics?.onGround && (this.physics.groundSpeedMs || 0) < 3.0) &&
          (nextDepIdx !== this.config.runwayIndex || nextDepEnd !== this.config.runwayEnd);

        if (depAirportChanged || depRunwayChangedOnGround) {
          if (depAirportChanged) {
            this.config.airportIcao = this.menuUI.state.airportIcao;
            this.config.isWonderMode = Boolean(this.menuUI.state.isWonderMode);
          }
          this.config.runwayIndex = nextDepIdx;
          this.config.runwayEnd = nextDepEnd;
          this.menuUI?.syncDepartureRunway(nextDepIdx, nextDepEnd);
          this.activeFlightPlan = plan?.legs?.length > 0 ? plan : null;
          await this.deployFlight(depAirportChanged);
          await this.applyFlightPlan(plan, false);
        } else {
          this.config.runwayIndex = nextDepIdx;
          this.config.runwayEnd = nextDepEnd;
          this.menuUI?.syncDepartureRunway(nextDepIdx, nextDepEnd);
          await this.applyFlightPlan(plan, false);
        }
      },
    });

    this.mapNavModal = new MapNavModalUI({
      onNdRangeChange: (rangeKm) => {
        this.instrumentsUI.setNdRangeKm(rangeKm);
      },
      onDirectToAirport: async (targetAp) => {
        if (!targetAp) return;
        const appType = this.config.approachType || 'final_ils';
        const plan = {
          mode: 'transfer',
          approachType: appType,
          approachMeta: MISSION_APPROACH_MODES[appType] || MISSION_APPROACH_MODES.final_ils,
          departure: this.activeAirport,
          destination: targetAp,
          waypoints: [],
          legs: [
            {
              id: `DEST_${targetAp.icao}`,
              name: `${targetAp.icao} ${targetAp.cnName}`,
              shortName: targetAp.icao,
              lat: targetAp.lat,
              lon: targetAp.lon,
              isAirport: true,
              isDestination: true,
              icao: targetAp.icao,
            },
          ],
        };
        this.missionPlanner?.syncFromFlightPlan(plan);
        await this.applyFlightPlan(plan, false);
      },
      onSelectLegIndex: (legIdx) => {
        if (!this.flightPlanLocal?.legs?.length) return;
        const clamped = clamp(legIdx, 0, this.flightPlanLocal.legs.length - 1);
        this.flightPlanLocal.activeLegIndex = clamped;
        const leg = this.flightPlanLocal.legs[clamped];
        if (this.physics?.ap?.navManaged) {
          const spec = this.modelLoader.getSpec(this.config.aircraftId);
          this._updateApRouteGuidance(spec, this.environment?.getWindAt?.(this.physics.altitudeM));
        }
        this.mapNavModal?.onFlightPlanUpdated(this.flightPlanLocal, this.activeFlightPlan);
        this.instrumentsUI.showToast(
          `导航当前航段已切换至：${leg.shortName || leg.name}`,
          2200,
        );
      },
    });

    this._bindEvents();
  }

  /**
   * Stage 1 startup: loads only lightweight airport & aircraft JSON metadata and opens
   * the Pre-Flight Mission Setup screen immediately without spinning up the 3D engine.
   */
  async init() {
    try {
      this._setLoading('正在加载全球机场目录与机型配置...');
      const [airports, specs] = await Promise.all([
        loadBeijingHebeiAirports(),
        this.modelLoader.loadSpecs(),
      ]);
      this.airports = airports;
      const specList = Object.values(specs);

      this.menuUI.initData(this.airports, specList, this.config);
      const initAp = this.airports.find((a) => a.icao === this.config.airportIcao) || this.airports[0];
      const initSpec = this.modelLoader.getSpec(this.config.aircraftId);
      this.missionPlanner.initData(this.airports, initAp, initSpec || 240);

      // Present pre-flight setup (Airline, Aircraft, Airport, Flight Mission) before loading 3D world
      this.paused = true;
      this.menuUI.setLaunchMode(true);
      this.missionPlanner.setLaunchMode(true);
      this.menuUI.updateDispatchSummary(this.missionPlanner.getMissionSummaryText());
      this._hideLoading();
      this.menuUI.open('options');
    } catch (err) {
      console.error('Simulator pre-flight init failed:', err);
      this._setLoading(`初始化失败: ${err.message}`);
    }
  }

  /**
   * Stage 2 lazy init: builds the WebGPU/WebGL2 renderer, scene, terrain, airport builder,
   * volumetric sky, 3D cockpit manager, NPC traffic, and flight physics on first launch.
   */
  async _ensureWorldInitialized() {
    if (this.worldInitialized) return;

    this._setLoading('正在初始化 WebGPU 渲染管线...');
    this.quality = getQualityPreset(this.config.qualityPreset);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      60,
      window.innerWidth / window.innerHeight,
      0.8,
      440000,
    );

    this.renderer = new THREE.WebGPURenderer({
      antialias: true,
      logarithmicDepthBuffer: true,
      powerPreference: 'high-performance',
    });
    // Compute modelViewMatrix & normalViewMatrix on CPU in IEEE-754 float64 so aircraft control surfaces,
    // engine reverser sleeves, cockpit instruments, and clipmap terrain never suffer float32 matrix jitter.
    this.renderer.nodes.modelViewMatrix = highpModelViewMatrix;
    this.renderer.nodes.modelNormalViewMatrix = highpModelNormalViewMatrix;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.quality.pixelRatioCap || 1.5));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.6;
    this.container.appendChild(this.renderer.domElement);

    this.postPipeline = new PostProcessingPipeline(this.renderer, this.scene, this.camera, this.quality);
    this.environment = new EnvironmentManager(this.scene, this.renderer, this.quality);
    const aerialUniforms = this.environment.aerialUniforms;

    this.terrain = new TerrainManager(this.scene, this.projection, {
      quality: this.quality,
      aerialUniforms,
      volumetricClouds: this.environment.volumetricClouds,
    });

    this.waterLayer = new WaterLayer(this.scene);
    this.waterLayer.setEnabled(this.quality.enableWater);

    this.roadNetwork = new RoadNetworkManager(this.scene, this.projection);
    this.roadNetwork.setAerialUniforms(aerialUniforms);
    this.roadNetwork.setEnabled(this._pendingRoadsEnabled);

    this.cityBuildings = new CityBuildingsManager(this.scene, this.projection);
    this.cityBuildings.setAerialUniforms(aerialUniforms);
    this.cityBuildings.roadExclusionFn = (wx, wz) => this.roadNetwork.isOnRoad(wx, wz, 10);

    this.airportBuilder = new AirportBuilder(this.scene);
    this.airportBuilder.setAerialUniforms(aerialUniforms);
    this.airportBuilder.applyQuality(this.quality);

    this.cockpit3D = new Cockpit3DManager(this.scene);
    this.cockpit3D.ensureLoaded('B787').catch(() => {});
    this.npcTraffic = new NpcTrafficManager(this.scene, this.modelLoader);
    this.damageEffects = new DamageEffectsManager(this.scene);
    this.approachPathVisual = new ApproachPathVisual(this.scene);

    this.environment.onEnvMapUpdated = (envMap) => {
      this.modelLoader.setEnvironmentMap(envMap, [this.playerMesh, this.npcTraffic.group]);
      this.cockpit3D.setEnvironmentMap(envMap);
      this.cityBuildings.setEnvironmentMap(envMap);
      this.airportBuilder.setEnvironmentMap(envMap);
    };
    this.environment.onTailLightingUpdated = (color, strength, logoColor, logoStrength) => {
      this.modelLoader.setTailLighting(color, strength, logoColor, logoStrength);
    };
    this.environment.onAtmosphereChanged = (atmosphere) => {
      const { timeOfDay, weather } = atmosphere;
      this.postPipeline.setAtmosphere(timeOfDay, weather);
      this.waterLayer.syncAtmosphere(this.environment);
      this.terrain.syncAtmosphere(this.environment);
      this.airportBuilder.setAtmosphere(atmosphere);
    };
    this.cameraCtrl = new CameraController(this.camera, this.renderer.domElement);

    await this.renderer.init();

    const isWebGPU = Boolean(this.renderer.backend?.isWebGPUBackend);
    const backendName = isWebGPU ? 'WebGPU' : 'WebGL2 (Fallback)';
    console.info('[Renderer] Active backend:', backendName);
    window.__RENDERER_INFO__ = { backend: backendName, isWebGPU };

    this.postPipeline.init();
    this.terrain.applyQuality(this.quality, this.renderer);

    this._setLoading('正在初始化大气光照与物理飞行引擎...');
    await this.environment.init();

    // Initialize physics with selected aircraft
    this.physics = new FlightPhysics(this.modelLoader.getSpec(this.config.aircraftId));
    this.physics.damageEnabled = this._pendingDamageEnabled;
    this.physics.setFuelEnabled(this.config.fuelEnabled);
    this.physics.onFuelDumpAutoStop = (minRemainKg) => {
      const cap = this.physics?.fuelCapacityKg || 50000;
      this.instrumentsUI.showToast(
        `放油已自动停止：已达立管最低保护余油 (${formatFuelWeight(minRemainKg, cap)})`,
        3400,
      );
    };
    this.physics.onFuelExhausted = () => {
      this.instrumentsUI.showToast('⚠ 警告：燃油已完全耗尽，发动机熄火！请立即寻找最近跑道迫降！', 5000);
    };
    this.physics.onTouchdown = (fpm) => {
      this.audio.playTouchdown(fpm);
      const windNow = this.environment.getWind(this.physics.altitudeM);
      this.damageEffects.emitTouchdownSmoke(this.playerMesh, windNow, fpm);
      const absFpm = Math.abs(fpm);
      const grade = absFpm < 180 ? '轻柔接地 (Butter!)' : absFpm < 400 ? '标准接地' : '重着陆注意';
      this.instrumentsUI.showToast(`主轮接地 · 下降率 ${fpm} fpm · ${grade}`, 4000);
    };
    this.physics.onGearTransit = () => {
      this.audio.playGearTransit();
    };
    this.physics.onDamage = ({ severity, message, sparks, shake }) => {
      if (shake) this.cameraCtrl.addShake(shake);
      if (sparks && this.playerMesh) {
        this.damageEffects.emitSparks(this.physics.position, this.physics.velocity, severity === 'heavy' ? 18 : 8);
      }
      if (severity === 'heavy' && this.audioInitialized) {
        this.audio.playTouchdown(this.physics.lastTouchdownFpm ?? -650);
      }
      const now = performance.now();
      if (message && (!this._lastDmgToast || now - this._lastDmgToast > 1800)) {
        this._lastDmgToast = now;
        this.instrumentsUI.showToast(`⚠ 机体受损：${message}`, 3200);
      }
    };
    this.physics.onCrash = (report) => {
      this.simRate = 1;
      this.cockpitVoice.stopAllSpeech();
      const spec = this.modelLoader.getSpec(this.config.aircraftId);
      const scale = (spec?.geometry?.targetWingspanMeters || 45) / 48;
      this.cameraCtrl.addShake(1.4);
      this.damageEffects.triggerCrashExplosion(this.physics.position, this.physics.velocity, scale);
      this._playCrashSound();
      // Switch from cockpit to Orbit view on crash so the player can witness the crash wreckage!
      if (this.config.cameraMode === 'cockpit') {
        this.config.cameraMode = 'orbit';
        this.cameraCtrl.setMode('orbit');
        this.menuUI.syncCamera('orbit');
        this.cockpitInstrumentsOverride = null;
        this._syncInstrumentsVisibility();
      }
      clearTimeout(this._crashModalTimer);
      this._crashModalTimer = setTimeout(() => {
        if (this.physics?.damage?.crashed) {
          this.instrumentsUI.showCrashReport(report);
        }
      }, 1250);
    };

    this.worldInitialized = true;
  }

  /** Transitions from Pre-Flight Setup into the live 3D simulation for the first time. */
  async _startInitialFlight(newState, explicitPlan = null) {
    if (this._startingFlight) return;
    this._startingFlight = true;
    try {
      const mergedState = { ...this.config, ...(newState || {}) };
      const activeTab = document.querySelector('.menu-tab-btn.active')?.dataset?.tab;
      if (
        !explicitPlan &&
        this.missionPlanner &&
        this.missionPlanner.hasMission() &&
        !this.missionPlanner.checkAndGuardOverRange()
      ) {
        this.menuUI.open('mission');
        return false;
      }
      const shouldUseMission = Boolean(
        explicitPlan ||
          (this.missionPlanner && (this.missionPlanner.hasPendingChanges || activeTab === 'mission')),
      );
      let chosenPlan = explicitPlan;
      if (!chosenPlan && shouldUseMission && this.missionPlanner) {
        chosenPlan = this.missionPlanner.getFlightPlan();
      }
      if (chosenPlan && chosenPlan.legs?.length > 0) {
        this.activeFlightPlan = chosenPlan;
        this.missionPlanner?.markApplied();
        if (chosenPlan.approachType) {
          mergedState.approachType = chosenPlan.approachType;
          this.menuUI?.syncApproachType(chosenPlan.approachType);
        }
        if (chosenPlan.depRunwayIndex != null) {
          mergedState.runwayIndex = chosenPlan.depRunwayIndex;
          mergedState.runwayEnd = chosenPlan.depRunwayEnd === 'he' ? 'he' : 'le';
          this.menuUI?.syncDepartureRunway(mergedState.runwayIndex, mergedState.runwayEnd);
        }
        if (chosenPlan.destRunwayIndex != null) {
          mergedState.destRunwayIndex = chosenPlan.destRunwayIndex;
          mergedState.destRunwayEnd = chosenPlan.destRunwayEnd === 'he' ? 'he' : 'le';
        }
        if (typeof chosenPlan.fuelEnabled === 'boolean') {
          mergedState.fuelEnabled = chosenPlan.fuelEnabled;
        }
      } else {
        this.activeFlightPlan = null;
        this.flightPlanLocal = null;
        if (this.missionPlanner) {
          if (typeof this.missionPlanner.fuelEnabled === 'boolean') {
            mergedState.fuelEnabled = this.missionPlanner.fuelEnabled;
          }
          if (activeTab === 'mission') {
            mergedState.runwayIndex = this.missionPlanner.depRunwayIndex || 0;
            mergedState.runwayEnd = this.missionPlanner.depRunwayEnd === 'he' ? 'he' : 'le';
          }
        }
      }

      Object.assign(this.config, mergedState);
      this.menuUI.close();

      await this._ensureWorldInitialized();
      await this.deployFlight(true);

      this.hasStartedFlight = true;
      this.paused = false;
      document.body.classList.remove('pre-flight');
      this.menuUI.setLaunchMode(false);
      this.missionPlanner.setLaunchMode(false);
      if (chosenPlan && this.flightPlanLocal) {
        this.mapNavModal?.onFlightPlanUpdated(this.flightPlanLocal, this.activeFlightPlan);
      }
      this._hideLoading();

      if (!this._loopStarted) {
        this._loopStarted = true;
        this._lastTime = performance.now();
        this._loop();
      }
    } catch (err) {
      console.error('Simulator init failed:', err);
      const isNoGpuCtx =
        /getSupportedExtensions|WebGL|WebGPU|context/i.test(err?.message || '') &&
        !this.renderer?.backend?.isWebGPUBackend;
      const hint = isNoGpuCtx
        ? '（浏览器未能创建 WebGPU/WebGL2 上下文：请关闭多余 3D 标签页、刷新页面，或检查浏览器硬件加速是否开启）'
        : '';
      this._setLoading(`初始化失败: ${err.message}${hint}`);
    } finally {
      this._startingFlight = false;
    }
  }

  _setLoading(msg) {
    if (this.loadingOverlay) this.loadingOverlay.classList.remove('hidden');
    if (this.loadingText) this.loadingText.textContent = msg;
  }

  _hideLoading() {
    if (this.loadingOverlay) this.loadingOverlay.classList.add('hidden');
  }

  async _ensureAudioStarted() {
    if (this.audioInitialized) return;
    this.audioInitialized = true;
    try {
      const spec = this.modelLoader.getSpec(this.config.aircraftId);
      await this.audio.init(spec?.audioProfile || 'jet');
    } catch (_) {
      this.audioInitialized = false;
    }
  }

  /** Synthesizes a visceral low-frequency explosion & metallic impact sound via Web Audio. */
  _playCrashSound() {
    if (this.audio?.muted) return;
    try {
      const ctx = this.audio?.ctx || new (window.AudioContext || window.webkitAudioContext)();
      if (ctx.state === 'suspended') ctx.resume();
      const now = ctx.currentTime;
      const dur = 1.8;
      const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) {
        const t = i / ctx.sampleRate;
        const env = Math.exp(-t * 2.4);
        data[i] = (Math.random() * 2 - 1) * env;
      }
      const noise = ctx.createBufferSource();
      noise.buffer = buf;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(520, now);
      filter.frequency.exponentialRampToValueAtTime(65, now + dur);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.85, now);
      gain.gain.exponentialRampToValueAtTime(0.01, now + dur);
      noise.connect(filter).connect(gain).connect(ctx.destination);
      noise.start(now);

      // Deep sub-bass impact thump
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(110, now);
      osc.frequency.exponentialRampToValueAtTime(26, now + 0.65);
      const oGain = ctx.createGain();
      oGain.gain.setValueAtTime(0.75, now);
      oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.7);
      osc.connect(oGain).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.72);
    } catch (_) {}
  }

  /** Checks if world (x, z) is on any active departure, refueling-stop, or transfer-destination paved runway/apron. */
  _isOnPavedRunway(x, z) {
    const allRwys = [...this.activeRunwaysLocal, ...this.stopoverRunwaysLocal, ...this.destRunwaysLocal];
    for (const r of allRwys) {
      const dx = x - r.centerX;
      const dz = z - r.centerZ;
      const along = Math.abs(dx * r.dir.x + dz * r.dir.z);
      const across = Math.abs(dx * r.right.x + dz * r.right.z);
      // Allow generous margin covering runway + shoulders + parallel taxiway/apron
      if (along <= r.lengthM * 0.5 + 140 && across <= Math.max(r.widthM * 0.5 + 380, 420)) {
        return true;
      }
    }
    for (const fz of this.activeFacilityZones) {
      const dx = x - fz.cx;
      const dz = z - fz.cz;
      const along = Math.abs(dx * fz.dirX + dz * fz.dirZ);
      const across = Math.abs(dx * fz.rightX + dz * fz.rightZ);
      if (along <= fz.halfL && across <= fz.halfW) {
        return true;
      }
    }
    return false;
  }

  /**
   * Deploys or redeploys the airport world, terrain, player aircraft, scenario state, and NPC air traffic.
   */
  async deployFlight(showLoader = false) {
    clearTimeout(this._crashModalTimer);
    this.instrumentsUI.hideCrashReport();
    this.damageEffects.clear();
    this.flightTrail = [];
    this._lastTrailMeta = null;
    this._renderOriginX = 0;
    this._renderOriginZ = 0;
    this.environment?.volumetricClouds?.setOriginOffset?.(0, 0);
    this.terrain?.setOriginOffset?.(0, 0);
    if (showLoader) this._setLoading('正在加载地形瓦片、3D跑道与周边NPC机群...');

    const airport =
      this.airports.find((a) => a.icao === this.config.airportIcao) ||
      this.airports.find((a) => a.icao === 'ZBAA') ||
      this.airports[0];

    const airportChanged = !this.activeAirport || this.activeAirport.icao !== airport.icao;
    this.activeAirport = airport;

    // Set local projection origin to selected airport
    this.projection.setOrigin(airport.lat, airport.lon);
    this.activeRunwaysLocal = resolveAirportRunwaysLocal(airport, this.projection);

    // Precompute nearby Beijing/Hebei airports in local XZ for ND radar
    this.allAirportsLocal = this.airports.map((a) => {
      const p = this.projection.latLonToXZ(a.lat, a.lon);
      return { icao: a.icao, cnName: a.cnName, province: a.province, featured: a.featured, x: p.x, z: p.z };
    });

    // Determine accurate terrain elevation at airport center
    if (airportChanged || !this.activeBaseElevM) {
      const offlineElev = await this.terrain.sampleOfflineElevationAtLatLon(airport.lat, airport.lon);
      if (offlineElev != null) {
        this.activeBaseElevM =
          airport.elevationM != null
            ? airport.elevationM * 0.5 + offlineElev * 0.5
            : offlineElev;
      } else {
        this.activeBaseElevM = airport.elevationM != null ? airport.elevationM : 35;
      }

      this.activeFacilityZones = getAirportFacilityZones(airport, this.activeRunwaysLocal, this.projection);
      this.terrain.resetForAirport(airport, this.activeRunwaysLocal, this.activeBaseElevM, this.activeFacilityZones);
      this.roadNetwork.resetForWorld(
        this.activeRunwaysLocal,
        this.destRunwaysLocal,
        this.terrain,
        this.activeBaseElevM,
        this.activeFacilityZones,
      );
      this.cityBuildings.resetForWorld(
        this.activeRunwaysLocal,
        this.destRunwaysLocal,
        this.activeBaseElevM,
        true,
        this.activeFacilityZones,
      );
      await this.airportBuilder.buildAirport(airport, this.activeRunwaysLocal, this.activeBaseElevM, this.projection);
    }

    // Load or swap player aircraft model
    const spec = this.modelLoader.getSpec(this.config.aircraftId);
    this.physics.setSpec(spec);
    if (this.audioInitialized) {
      this.audio.setProfile(spec.audioProfile || 'jet');
    }

    const meshKey = `${spec.id}_${this.config.useNoLogo ? 'nologo' : 'std'}`;
    const resolvedLivery = !this.config.useNoLogo && isAirlinerWithLiveries(spec.id)
      ? (this.config.liveryId || spec.defaultLivery || 'american')
      : null;
    if (!this.playerMesh || this.playerMesh.userData.aircraftKey !== meshKey) {
      if (this.playerMesh) this.scene.remove(this.playerMesh);
      this.playerMesh = await this.modelLoader.createInstance(spec.id, {
        isNpc: false,
        useNoLogo: this.config.useNoLogo,
        liveryId: resolvedLivery,
      });
      this.playerMesh.userData.aircraftId = spec.id;
      this.playerMesh.userData.aircraftKey = meshKey;
      this.scene.add(this.playerMesh);
    } else if (resolvedLivery && this.playerMesh.userData.activeLiveryId !== resolvedLivery) {
      await this.modelLoader.setAircraftLivery(this.playerMesh, spec.id, resolvedLivery);
    }

    // Configure atmosphere & camera (astronomical solar time aligned to active airport lat/lon)
    this.simRate = 1;
    this._applyTimePreset(this.config.timeOfDay, { forceEnvMap: true, airportOverride: airport });
    this.environment.setWeather(this.config.weather);
    this.cameraCtrl.setMode(this.config.cameraMode);
    this.cockpitInstrumentsOverride = null;
    this._syncInstrumentsVisibility();

    // Pick active runway & chosen direction ('le' or 'he')
    const rwyIdx = clamp(this.config.runwayIndex, 0, this.activeRunwaysLocal.length - 1);
    const rawRwy = this.activeRunwaysLocal[rwyIdx];
    const rwy = this._orientRunway(rawRwy, this.config.runwayEnd);
    const rwyY = this.activeBaseElevM + 0.35;

    // World Wonders only operate in low-altitude or high-altitude cruise (all airports stay open for landing)
    if (this.config.isWonderMode && !airport.isWorldWonder) {
      this.config.isWonderMode = false;
    }
    if (this.config.isWonderMode && this.config.scenario !== 'low_cruise' && this.config.scenario !== 'cruise') {
      this.config.scenario = 'low_cruise';
    }

    // Build optional scenic landmark focus anchor (e.g. Dubai Burj Khalifa) while keeping all airports open
    let cruiseAnchor = rwy;
    let landmarkObstacleM = 0;
    if (this.config.isWonderMode && airport.wonderFocus) {
      const wf = airport.wonderFocus;
      const focusXZ = this.projection.latLonToXZ(wf.lat, wf.lon);
      const dir = headingToDirXZ(wf.headingDeg ?? rwy.headingDeg);
      cruiseAnchor = {
        ...rwy,
        centerX: focusXZ.x,
        centerZ: focusXZ.z,
        headingDeg: normalizeHeadingDeg(wf.headingDeg ?? rwy.headingDeg),
        dir,
        right: { x: -dir.z, z: dir.x },
      };
      landmarkObstacleM = wf.obstacleHeightM || 0;
    }

    // Deploy scenario initial conditions
    this._spawnTerrainGuard = null;
    this._lastLowCruiseTerrainM = null;
    this.physics.setFuelEnabled(this.config.fuelEnabled);
    this.environment.setWindOverride(null);
    this.landingGuidance.resetForScenario(this.config.scenario, this.config.approachType, this.config.runwayEnd);
    this.menuUI.syncLandingAidOptions(this.landingGuidance.enabled, this.landingGuidance.show3DPath);
    const lowCruiseEnv =
      this.config.scenario === 'low_cruise'
        ? await this._sampleLowCruiseTerrainM(cruiseAnchor, rwyY, spec, airport, landmarkObstacleM)
        : null;
    this._applyScenario(this.config.scenario, rwy, rwyY, spec, lowCruiseEnv, cruiseAnchor);
    this._airborneSinceRefuel = !this.physics.onGround;
    this._stopStableTimer = 0;
    this.cockpitVoice.reset(this.physics);
    this.physics.applyToMesh(this.playerMesh);
    // Record initial departure/spawn position so the flight track begins cleanly from point 0
    {
      const initLL = this.projection.xzToLatLon(this.physics.position.x, this.physics.position.z);
      this.flightTrail.push(initLL);
      this._lastTrailMeta = {
        x: this.physics.position.x,
        z: this.physics.position.z,
        headingDeg: this.physics.headingDeg,
      };
    }

    // Force immediate GPU Clipmap update centered forward along departure heading
    {
      const initHdgRad = this.physics.headingDeg * DEG2RAD;
      this.terrain.update(
        this.physics.position.x,
        this.physics.position.z,
        true,
        Math.sin(initHdgRad),
        -Math.cos(initHdgRad),
        this.physics.aglM || Math.max(0, this.physics.position.y - this.activeBaseElevM),
      );
      this.cityBuildings.update(0, this.physics.position, this.environment.timeOfDay, this.terrain);
    }

    // Spawn/refresh dense NPC air traffic around this airport (clearing player's runway & holding NPCs on taxiway!)
    const initPlayerInfo = {
      position: this.physics.position,
      onGround: this.physics.onGround,
      groundSpeedMs: this.physics.groundSpeedMs,
      aglM: this.physics.aglM,
      headingDeg: this.physics.headingDeg,
      verticalSpeedMs: this.physics.verticalSpeedMs,
      scenario: this.config.scenario,
      activeRunwayIndex: rwyIdx,
      guidanceRunwayId: rwy?.id ?? null,
    };
    if (airportChanged || this.npcTraffic.npcs.length === 0) {
      await this.npcTraffic.setupForAirport(
        airport,
        this.activeRunwaysLocal,
        this.activeBaseElevM,
        this.config.runwayIndex,
        initPlayerInfo,
      );
    } else {
      this.npcTraffic.ensureSafeSeparationFromPlayer(initPlayerInfo);
    }

    // Keep mission planner synced with departure airport, runway & direction, and re-project active route if present
    this.missionPlanner?.setDepartureAirport(airport, spec);
    this.missionPlanner?.setDepartureRunway(rwyIdx, this.config.runwayEnd);
    if (this.activeFlightPlan) {
      const loadPlannedFuel =
        this.config.scenario === 'takeoff' ||
        this.config.scenario === 'low_cruise' ||
        this.config.scenario === 'cruise';
      await this.applyFlightPlan(this.activeFlightPlan, true, { loadPlannedFuel });
    }

    // Snap camera immediately
    this.cameraCtrl.snapToTarget(this.playerMesh, spec);

    if (showLoader) this._hideLoading();

    const lowCruiseAltFt = Math.round(this.physics.altitudeM * M_TO_FT);
    const lowCruiseClearM = Math.round(
      Math.max(0, this.physics.altitudeM - (this._lastLowCruiseTerrainM ?? this.activeBaseElevM)),
    );
    const displayPlace =
      this.config.isWonderMode && airport.wonderName ? airport.wonderName : airport.cnName;
    const wonderLandSuffix = this.config.isWonderMode ? ' · 周边机场开放降落' : '';
    let scenarioMsg = {
      takeoff: `已部署至 ${airport.cnName} (${airport.icao}) ${rwy.leIdent} 跑道起飞位`,
      low_cruise: `低空巡航 · ${displayPlace} 上空 ${lowCruiseAltFt.toLocaleString()} ft（高于周边最高地形 +${lowCruiseClearM}m）· AP(IAS)已接通${wonderLandSuffix}`,
      cruise: `高空巡航 · ${displayPlace} 上空 ${Math.round(this.physics.altitudeM * M_TO_FT).toLocaleString()} ft · AP(${spec.physics.vtol ? 'IAS' : 'MACH'})已接通${wonderLandSuffix}`,
      emergency: `突发险情激活 · 请保持空速并及时处置！`,
    }[this.config.scenario];
    if (this.config.scenario === 'approach') {
      const appMsgs = {
        final_ils: `进近着陆 · 五边直飞：对准 ${airport.icao} 跑道 ${rwy.leIdent} · 3.0° ILS 下滑道`,
        downwind_pattern: `进近着陆 · 三边起落：保持三边平飞 → 三转四 → 四转五对准 ${airport.icao} RWY ${rwy.leIdent}`,
        radar_vector_30: `进近着陆 · 30° 雷达引导切入：截获 ${airport.icao} RWY ${rwy.leIdent} 航向道 LOC 与下滑道 G/S`,
        base_entry: `进近着陆 · 四边切入：直接练习四转五提前量对准 ${airport.icao} RWY ${rwy.leIdent}`,
        crosswind_circling: `进阶挑战 · 强侧风/盘旋换端：18kt 强侧风下盘旋切入反端跑道 ${airport.icao} RWY ${rwy.heIdent}！`,
      };
      scenarioMsg = appMsgs[this.config.approachType] || appMsgs.final_ils;
    }
    if (scenarioMsg) this.instrumentsUI.showToast(scenarioMsg, 4200);
  }

  /** Returns a runway view oriented along either its LE end ('le') or opposite HE end ('he'). */
  _orientRunway(rawRwy, end = 'le') {
    if (!rawRwy || end !== 'he') return rawRwy;
    return {
      ...rawRwy,
      leIdent: rawRwy.heIdent,
      heIdent: rawRwy.leIdent,
      leX: rawRwy.heX,
      leZ: rawRwy.heZ,
      heX: rawRwy.leX,
      heZ: rawRwy.leZ,
      headingDeg: rawRwy.reverseHeadingDeg,
      reverseHeadingDeg: rawRwy.headingDeg,
      dir: { x: -rawRwy.dir.x, z: -rawRwy.dir.z },
      right: { x: -rawRwy.right.x, z: -rawRwy.right.z },
    };
  }

  /**
   * Samples local terrain elevation around the low-altitude cruise spawn point and
   * along the initial forward flight corridor (offline DEM + online Terrarium + live Clipmap)
   * so the aircraft always spawns safely above surrounding terrain and ridges.
   */
  async _sampleLowCruiseTerrainM(rwy, rwyY, spec, airport, landmarkObstacleM = 0) {
    const isVtol = Boolean(spec.physics.vtol);
    const isDrone = spec.id === 'drone';
    const spawnBackM = isDrone ? 800 : isVtol ? 1800 : 4000;
    const spawnX = rwy.centerX - rwy.dir.x * spawnBackM;
    const spawnZ = rwy.centerZ - rwy.dir.z * spawnBackM;

    const alongOffsets = isDrone
      ? [-300, 0, 500, 1100, 1800]
      : isVtol
        ? [-600, 0, 1000, 2200, 3600]
        : [-1500, 0, 1500, 3500, 6000, 9000];
    const lateralOffsets = isDrone
      ? [-400, 0, 400]
      : isVtol
        ? [-800, 0, 800]
        : [-1500, 0, 1500];

    const samplePts = [];
    for (const s of alongOffsets) {
      for (const l of lateralOffsets) {
        samplePts.push({
          x: spawnX + rwy.dir.x * s + rwy.right.x * l,
          z: spawnZ + rwy.dir.z * s + rwy.right.z * l,
        });
      }
    }
    // Wider lateral check at spawn & near forward horizon for steep valley walls (e.g. Alps / Himalayas)
    if (!isVtol) {
      for (const s of [0, 3500]) {
        for (const l of [-3000, 3000]) {
          samplePts.push({
            x: spawnX + rwy.dir.x * s + rwy.right.x * l,
            z: spawnZ + rwy.dir.z * s + rwy.right.z * l,
          });
        }
      }
    }

    const baseFloorM = Math.max(
      Number.isFinite(rwyY) ? rwyY : 0,
      Number.isFinite(airport?.elevationM) ? airport.elevationM : 0,
      Number.isFinite(this.activeBaseElevM) ? this.activeBaseElevM : 0,
    );
    let maxTerrainM = baseFloorM;

    // 1. Check any already-loaded high-res Clipmap DEM values immediately
    for (const pt of samplePts) {
      const clipElev = this.terrain?.getElevationAt?.(pt.x, pt.z);
      if (Number.isFinite(clipElev) && clipElev > maxTerrainM) {
        maxTerrainM = clipElev;
      }
    }

    // 2. Sample offline/online Terrarium elevation tiles (with timeout so slow/offline networks never stall spawn)
    const spawnLL = this.projection.xzToLatLon(spawnX, spawnZ);
    const samplePromise = Promise.all([
      this.terrain?.sampleOfflineElevationAtLatLon?.(spawnLL.lat, spawnLL.lon).catch(() => null),
      ...samplePts.map((pt) => {
        const ll = this.projection.xzToLatLon(pt.x, pt.z);
        return this.routeProfileEngine.sampleElevationM(ll.lat, ll.lon, 9).catch(() => null);
      }),
    ]);
    const timeoutPromise = new Promise((resolve) => setTimeout(() => resolve([]), 1800));
    const sampledVals = await Promise.race([samplePromise, timeoutPromise]);
    let spawnTerrainM = maxTerrainM;
    if (Array.isArray(sampledVals)) {
      const spawnFine = sampledVals[0];
      if (Number.isFinite(spawnFine)) {
        spawnTerrainM = Math.max(spawnTerrainM, spawnFine);
        maxTerrainM = Math.max(maxTerrainM, spawnFine);
      }
      for (const v of sampledVals) {
        if (Number.isFinite(v) && v > maxTerrainM) {
          maxTerrainM = v;
        }
      }
    }

    return {
      spawnX,
      spawnZ,
      spawnTerrainM,
      corridorMaxTerrainM: maxTerrainM,
      landmarkTopM: landmarkObstacleM > 0 ? baseFloorM + landmarkObstacleM : 0,
    };
  }

  _applyScenario(scenario, rwy, rwyY, spec, extra = null, cruiseAnchor = null) {
    const p = spec.physics;
    const isVtol = Boolean(p.vtol);
    const crzRef = cruiseAnchor || rwy;

    if (scenario === 'takeoff') {
      // Aligned on runway threshold ready to roll
      const startAlong = 135;
      this.physics.resetState({
        x: rwy.leX + rwy.dir.x * startAlong,
        y: rwyY,
        z: rwy.leZ + rwy.dir.z * startAlong,
        headingDeg: rwy.headingDeg,
        pitchDeg: 0,
        rollDeg: 0,
        speedMs: 0,
        throttle: 0,
        flapIndex: isVtol ? 0 : 1, // Flaps 10° for takeoff
        gearDown: true,
        brakes: false,
        onGround: true,
        apEnabled: false,
        apAltFt: 10000,
        apSpeedKt: isVtol ? Math.round(p.cruiseSpeedMs * 0.85 * MS_TO_KT) : 250,
        scenario: 'takeoff',
      });
    } else if (scenario === 'low_cruise') {
      const isDrone = spec.id === 'drone';
      const spawnBackM = isDrone ? 800 : isVtol ? 1800 : 4000;
      const spawnX = extra?.spawnX ?? crzRef.centerX - crzRef.dir.x * spawnBackM;
      const spawnZ = extra?.spawnZ ?? crzRef.centerZ - crzRef.dir.z * spawnBackM;
      const corridorMaxTerrainM = Math.max(
        rwyY,
        extra?.corridorMaxTerrainM ?? rwyY,
        this.terrain?.getElevationAt?.(spawnX, spawnZ) ?? rwyY,
      );
      this._lastLowCruiseTerrainM = corridorMaxTerrainM;

      // Safe low-altitude scenic clearance above local & forward corridor peak terrain (and super-tall landmarks like Burj Khalifa)
      const clearanceM = isDrone ? 180 : isVtol ? 300 : 600;
      const landmarkMinAltM = extra?.landmarkTopM ? extra.landmarkTopM + (isDrone ? 120 : 180) : 0;
      const minAltFt = isDrone ? 600 : isVtol ? 1000 : 2000;
      const targetAltFt = Math.max(
        minAltFt,
        Math.ceil((Math.max(corridorMaxTerrainM + clearanceM, landmarkMinAltM) * M_TO_FT) / 100) * 100,
      );
      const lowCruiseAltM = targetAltFt / M_TO_FT;
      const isaLow = computeISA(lowCruiseAltM);

      let lowCruiseIasKt;
      let lowCruiseTasMs;
      if (isVtol) {
        lowCruiseTasMs = p.cruiseSpeedMs * 0.75;
        lowCruiseIasKt = Math.max(25, Math.round((lowCruiseTasMs * MS_TO_KT) / 5) * 5);
      } else {
        const minSafeIasKt = Math.ceil((p.stallSpeedMs * 1.48 * MS_TO_KT) / 5) * 5;
        const maxSafeIasKt = Math.floor(((p.vmoKt ?? 340) - 45) / 5) * 5;
        lowCruiseIasKt = clamp(230, minSafeIasKt, maxSafeIasKt);
        lowCruiseTasMs = (lowCruiseIasKt / MS_TO_KT) / Math.max(isaLow.sqrtSigma, 0.45);
        // Respect MMO envelope even over extreme high-altitude plateaus (e.g. Himalayas)
        const maxMachTas = ((p.mmo ?? 0.84) - 0.08) * isaLow.speedOfSound;
        if (lowCruiseTasMs > maxMachTas) {
          lowCruiseTasMs = maxMachTas;
          lowCruiseIasKt = Math.max(
            minSafeIasKt,
            Math.round((lowCruiseTasMs * isaLow.sqrtSigma * MS_TO_KT) / 5) * 5,
          );
        }
      }

      this.physics.resetState({
        x: spawnX,
        y: lowCruiseAltM,
        z: spawnZ,
        headingDeg: crzRef.headingDeg,
        pitchDeg: isVtol ? -4.0 : 1.8,
        rollDeg: 0,
        speedMs: lowCruiseTasMs,
        throttle: isVtol ? 0.56 : 0.58,
        flapIndex: 0,
        gearDown: false,
        onGround: false,
        apEnabled: true,
        apAltFt: targetAltFt,
        apSpeedKt: lowCruiseIasKt,
        apSpeedMode: 'ias',
        scenario: 'low_cruise',
      });
      this.physics.aglM = Math.max(0, lowCruiseAltM - corridorMaxTerrainM);

      // Post-spawn async DEM guard: if higher-resolution Clipmap tiles finish decoding seconds after spawn
      // and reveal a taller local spire/ridge, lift clearance smoothly so spawn never collides with terrain.
      this._spawnTerrainGuard = {
        timer: 4.0,
        minAglM: isDrone ? 140 : isVtol ? 240 : 450,
      };
    } else if (scenario === 'cruise') {
      const cruiseAltM = isVtol ? Math.max(1200, rwyY + 800) : Math.max(9450, rwyY + 2500); // ~31,000 ft (FL310 real airliner cruise!)
      const isaCrz = computeISA(cruiseAltM);
      const nomMach = isVtol ? 0 : Math.min((p.mmo ?? 0.84) - 0.04, p.mmo >= 0.88 ? 0.85 : 0.78);
      const cruiseSpd = isVtol ? p.cruiseSpeedMs * 0.92 : nomMach * isaCrz.speedOfSound;
      const cruiseIasKt = isVtol
        ? Math.round(cruiseSpd * MS_TO_KT)
        : Math.round((cruiseSpd * isaCrz.sqrtSigma * MS_TO_KT) / 5) * 5;
      this.physics.resetState({
        x: crzRef.centerX - crzRef.dir.x * 8000,
        y: cruiseAltM,
        z: crzRef.centerZ - crzRef.dir.z * 8000,
        headingDeg: crzRef.headingDeg,
        pitchDeg: 1.5,
        rollDeg: 0,
        speedMs: cruiseSpd,
        throttle: 0.78,
        flapIndex: 0,
        gearDown: false,
        onGround: false,
        apEnabled: true,
        apAltFt: Math.round((cruiseAltM * M_TO_FT) / 100) * 100,
        apSpeedKt: cruiseIasKt,
        apSpeedMode: isVtol ? 'ias' : 'mach',
        apMach: nomMach,
        scenario: 'cruise',
      });
    } else if (scenario === 'approach' || scenario === 'pattern') {
      const prof = this.landingGuidance.getAircraftProfile(spec);
      const tdOffsetM = Math.min(300, rwy.lengthM * 0.2);
      const appType = scenario === 'pattern' ? 'downwind_pattern' : (this.config.approachType || 'final_ils');

      if (appType === 'downwind_pattern') {
        // 2. 三边起落（平行掉头五边）: Right Downwind level at platform altitude
        const legAltM = rwyY + prof.downwindAltAglM;
        const spd = prof.stages.downwind.iasKt / MS_TO_KT;
        const startAheadThresh = isVtol ? 200 : 600;
        this.physics.resetState({
          x: rwy.leX + rwy.dir.x * startAheadThresh + rwy.right.x * prof.downwindOffsetM,
          y: legAltM,
          z: rwy.leZ + rwy.dir.z * startAheadThresh + rwy.right.z * prof.downwindOffsetM,
          headingDeg: rwy.reverseHeadingDeg,
          pitchDeg: isVtol ? -1.0 : 2.2,
          rollDeg: 0,
          speedMs: spd,
          throttle: isVtol ? 0.54 : 0.44,
          flapIndex: prof.stages.downwind.flapIndex,
          gearDown: prof.stages.downwind.gearDown,
          onGround: false,
          apEnabled: false,
          apAltFt: Math.round((legAltM * M_TO_FT) / 100) * 100,
          apSpeedKt: Math.round(prof.stages.downwind.iasKt),
          scenario: 'approach',
        });
      } else if (appType === 'radar_vector_30') {
        // 3. 30° 雷达引导切入: Approach from right at 30° intercept angle below 3° G/S to capture LOC first, then G/S!
        const sIntercept = isVtol ? (spec.id === 'drone' ? 900 : 2600) : 9200;
        const dBack = isVtol ? (spec.id === 'drone' ? 450 : 1200) : 4200;
        const sSpawn = sIntercept + dBack * Math.cos(30 * DEG2RAD);
        const latSpawn = dBack * Math.sin(30 * DEG2RAD);
        const gsAtInterceptAgl = (sIntercept + tdOffsetM) * Math.tan(prof.glideAngleDeg * DEG2RAD);
        const platformAltM = rwyY + Math.max(isVtol ? 100 : 420, gsAtInterceptAgl - (isVtol ? 20 : 45));
        const spd = prof.stages.base.iasKt / MS_TO_KT;
        const interceptHdg = normalizeHeadingDeg(rwy.headingDeg - 30);
        this.physics.resetState({
          x: rwy.leX - rwy.dir.x * sSpawn + rwy.right.x * latSpawn,
          y: platformAltM,
          z: rwy.leZ - rwy.dir.z * sSpawn + rwy.right.z * latSpawn,
          headingDeg: interceptHdg,
          pitchDeg: isVtol ? -1.2 : 2.0,
          rollDeg: 0,
          speedMs: spd,
          throttle: isVtol ? 0.52 : 0.44,
          flapIndex: prof.stages.base.flapIndex,
          gearDown: false,
          onGround: false,
          apEnabled: false,
          apAltFt: Math.round((platformAltM * M_TO_FT) / 100) * 100,
          apSpeedKt: Math.round(prof.stages.base.iasKt),
          scenario: 'approach',
        });
      } else if (appType === 'base_entry') {
        // 4. 四边切入（转弯对中）: Directly on Base leg heading perpendicular toward centerline, ready for Turn 4->5
        const sBase = prof.finalDistM;
        const latBase = prof.downwindOffsetM * 0.72;
        const baseAltM = rwyY + prof.baseAltAglM;
        const spd = prof.stages.base.iasKt / MS_TO_KT;
        const baseHdg = normalizeHeadingDeg(rwy.headingDeg - 90);
        this.physics.resetState({
          x: rwy.leX - rwy.dir.x * sBase + rwy.right.x * latBase,
          y: baseAltM,
          z: rwy.leZ - rwy.dir.z * sBase + rwy.right.z * latBase,
          headingDeg: baseHdg,
          pitchDeg: isVtol ? -1.5 : 1.2,
          rollDeg: 0,
          speedMs: spd,
          throttle: isVtol ? 0.50 : 0.40,
          flapIndex: prof.stages.base.flapIndex,
          gearDown: true,
          onGround: false,
          apEnabled: false,
          apAltFt: Math.round((baseAltM * M_TO_FT) / 100) * 100,
          apSpeedKt: Math.round(prof.stages.base.iasKt),
          scenario: 'approach',
        });
      } else if (appType === 'crosswind_circling') {
        // 5. 强侧风 / 盘旋换端进近: Strong ~18kt crosswind + approach past LE end to circle onto opposite HE runway end!
        // Opposite HE runway has heading = rwy.reverseHeadingDeg; its Left Downwind sits on +rwy.right heading rwy.headingDeg!
        const crosswindFromDeg = normalizeHeadingDeg(rwy.reverseHeadingDeg + 75);
        this.environment.setWindOverride({
          fromDeg: crosswindFromDeg,
          speedMs: isVtol ? 9.5 : 15.5, // ~18 kt effective crosswind airborne after 0.6 factor
          turbulence: 0.42,
        });
        const legAltM = rwyY + prof.downwindAltAglM;
        const spd = prof.stages.downwind.iasKt / MS_TO_KT;
        const startBeforeLe = isVtol ? 400 : 1200;
        const startOffsetRight = prof.downwindOffsetM * 0.75;
        this.physics.resetState({
          x: rwy.leX - rwy.dir.x * startBeforeLe + rwy.right.x * startOffsetRight,
          y: legAltM,
          z: rwy.leZ - rwy.dir.z * startBeforeLe + rwy.right.z * startOffsetRight,
          headingDeg: rwy.headingDeg, // Parallel to runway heading into opposite HE end's Left Downwind!
          pitchDeg: isVtol ? -1.0 : 2.2,
          rollDeg: 0,
          speedMs: spd,
          throttle: isVtol ? 0.54 : 0.45,
          flapIndex: prof.stages.downwind.flapIndex,
          gearDown: prof.stages.downwind.gearDown,
          onGround: false,
          apEnabled: false,
          apAltFt: Math.round((legAltM * M_TO_FT) / 100) * 100,
          apSpeedKt: Math.round(prof.stages.downwind.iasKt),
          scenario: 'approach',
        });
      } else {
        // 1. 五边直飞（ILS 对准跑道）: 8.2 km out dead-center on 3.0° ILS glideslope
        const distOutM = isVtol ? (spec.id === 'drone' ? 750 : 2100) : 8200;
        const glideAltM = rwyY + (distOutM + tdOffsetM) * Math.tan(prof.glideAngleDeg * DEG2RAD);
        const appSpd = prof.stages.finalFar.iasKt / MS_TO_KT;
        this.physics.resetState({
          x: rwy.leX - rwy.dir.x * distOutM,
          y: glideAltM,
          z: rwy.leZ - rwy.dir.z * distOutM,
          headingDeg: rwy.headingDeg,
          pitchDeg: isVtol ? -1.5 : 1.5,
          rollDeg: 0,
          speedMs: appSpd,
          throttle: isVtol ? 0.52 : 0.42,
          flapIndex: prof.stages.finalFar.flapIndex,
          gearDown: true,
          onGround: false,
          apEnabled: false,
          apAltFt: Math.round((rwyY + 300) * M_TO_FT),
          apSpeedKt: Math.round(prof.stages.finalFar.iasKt),
          scenario: 'approach',
        });
      }
    } else if (scenario === 'emergency') {
      const emType = this.config.emergencyType || 'engine_failure';
      if (emType === 'engine_failure') {
        const distOutM = 9500;
        const altM = rwyY + 1350;
        const spd = isVtol ? 45 : Math.max(p.landingSpeedMs * 1.45, 108);
        this.physics.resetState({
          x: rwy.leX - rwy.dir.x * distOutM + rwy.right.x * 1200,
          y: altM,
          z: rwy.leZ - rwy.dir.z * distOutM + rwy.right.z * 1200,
          headingDeg: rwy.headingDeg,
          pitchDeg: 1.5,
          rollDeg: -8,
          speedMs: spd,
          throttle: 0.78,
          flapIndex: isVtol ? 0 : 1,
          gearDown: false,
          onGround: false,
          apEnabled: false,
          emergency: {
            type: 'engine_failure',
            title: '紧急告警：1号左发空中失效 (ENG 1 FAIL)',
            description: '剩余推力约 52% 并伴随左偏航力矩。请用右舵(E)与副翼配平，保持安全空速备降前方跑道！',
          },
          scenario: 'emergency',
        });
      } else if (emType === 'wind_shear') {
        // Force stormy high-wind weather for maximum drama
        this.config.weather = 'wind';
        this.environment.setWeather('wind');
        const distOutM = 5800;
        const altM = rwyY + distOutM * Math.tan(3.3 * DEG2RAD);
        const spd = isVtol ? 35 : Math.max(p.landingSpeedMs * 1.18, 82);
        this.physics.resetState({
          x: rwy.leX - rwy.dir.x * distOutM,
          y: altM,
          z: rwy.leZ - rwy.dir.z * distOutM,
          headingDeg: rwy.headingDeg,
          pitchDeg: -2.0,
          rollDeg: 10,
          speedMs: spd,
          throttle: 0.58,
          flapIndex: isVtol ? 0 : 2,
          gearDown: true,
          onGround: false,
          apEnabled: false,
          emergency: {
            type: 'wind_shear',
            title: '紧急告警：低空微下击暴流 / 强风切变',
            description: '进近航道遭遇强烈侧风与下沉气流！请增加油门(Shift)稳住姿态，必要时拉起复飞！',
          },
          scenario: 'emergency',
        });
      } else {
        // Low-altitude pull-up terrain recovery
        const distOutM = 4200;
        const altM = rwyY + 135;
        const spd = isVtol ? 40 : Math.max(p.landingSpeedMs * 1.25, 92);
        this.physics.resetState({
          x: rwy.leX - rwy.dir.x * distOutM,
          y: altM,
          z: rwy.leZ - rwy.dir.z * distOutM,
          headingDeg: rwy.headingDeg,
          pitchDeg: -7.5,
          rollDeg: 14,
          speedMs: spd,
          throttle: 0.35,
          flapIndex: isVtol ? 0 : 1,
          gearDown: false,
          onGround: false,
          apEnabled: false,
          emergency: {
            type: 'low_alt_pullup',
            title: '近地告警：低空失高紧急复飞 (PULL UP)',
            description: '飞机处于低空俯冲姿态！立即推满油门(Shift)并拉杆(S/↓)建立爬升，随后放起落架重新进近！',
          },
          scenario: 'emergency',
        });
      }
    }
  }

  _toggleFuelDump() {
    if (!this.physics) return;
    const res = this.physics.toggleFuelDump();
    if (!res.ok) {
      const cap = this.physics.fuelCapacityKg || 50000;
      if (res.reason === 'disabled') {
        this.instrumentsUI.showToast('燃油消耗开关已关闭（无限燃油模式），无法空中放油', 2200);
      } else if (res.reason === 'on_ground') {
        this.instrumentsUI.showToast('地面状态下禁止空中放油（离地后方可启用）', 2200);
      } else if (res.reason === 'min_reserve') {
        this.instrumentsUI.showToast(
          `当前油量已达立管最低保护余油 (${formatFuelWeight(res.minRemainKg, cap)})，无法继续放油`,
          2600,
        );
      }
      return;
    }
    if (res.active) {
      const label = getFuelSpec(this.modelLoader.getSpec(this.config.aircraftId)).dumpSystemLabel;
      const rateTxt = res.rateKgPerMin >= 100 ? `${Math.round(res.rateKgPerMin)} kg/min` : `${res.rateKgPerMin.toFixed(1)} kg/min`;
      this.instrumentsUI.showToast(`💧 ${label}已开启！放油速率 ${rateTxt}（再按 J 关闭）`, 3000);
    } else {
      this.instrumentsUI.showToast('空中放油已关闭', 1800);
    }
  }

  _toggleGear() {
    if (!this.physics) return;
    const res = this.physics.toggleGear();
    if (!res?.ok && res?.reason === 'on_ground') {
      this.instrumentsUI.showToast('地面状态下无法收起起落架（离地后方可收起）', 2000);
    }
  }

  _toggleAutopilot() {
    if (!this.physics) return;
    this.physics.toggleAutopilot();
    if (this.physics.ap.enabled) {
      // If a flight plan is loaded and navManaged is armed, immediately refresh managed LNAV/VNAV targets
      if (this.physics.ap.navManaged && this.flightPlanLocal?.legs?.length > 0) {
        const spec = this.modelLoader.getSpec(this.config.aircraftId);
        this._updateApRouteGuidance(spec, this.environment?.getWindAt?.(this.physics.altitudeM));
      }
      const hdg = String(Math.round(this.physics.ap.targetHeadingDeg) % 360).padStart(3, '0');
      const alt = Math.round(this.physics.ap.targetAltitudeFt);
      const isMach = !this.physics.spec?.physics?.vtol && this.physics.ap.speedMode === 'mach';
      const spdStr = isMach ? `M${this.physics.ap.targetMach.toFixed(2)}` : `${Math.round(this.physics.ap.targetSpeedKt)} IAS`;
      const navNote = this.physics.ap.navManaged && this.flightPlanLocal?.legs?.length > 0
        ? ` [LNAV/VNAV 航线托管 · ${this.physics.ap.navTargetName || '航路'}]`
        : '';
      const msg = this.physics.onGround
        ? `自动驾驶 AP 已预位${navNote}（离地后保持 ${hdg}° / ${alt} FT / ${spdStr}）`
        : `自动驾驶 AP 已接通${navNote} · 航向 ${hdg}° / 高度 ${alt} FT / 速度 ${spdStr}`;
      this.instrumentsUI.showToast(msg, 2600);
    } else {
      this.instrumentsUI.showToast('自动驾驶 AP 已断开', 1800);
    }
  }

  _toggleApNavManaged() {
    if (!this.physics) return;
    if (!this.flightPlanLocal?.legs?.length) {
      this.physics.setNavManaged(false);
      this.instrumentsUI.showToast('当前未设置飞行任务航线，请按 ESC 在「飞行任务制定」中规划航线', 2600);
      return;
    }
    const nextOn = !this.physics.ap.navManaged;
    this.physics.setNavManaged(nextOn);
    if (nextOn) {
      const spec = this.modelLoader.getSpec(this.config.aircraftId);
      if (!this.routeAutoPlan && this.routeStaticProfile) {
        this.routeAutoPlan = this.routeProfileEngine.buildAutoFlightProfile(this.routeStaticProfile, spec);
      }
      this._updateApRouteGuidance(spec, this.environment?.getWindAt?.(this.physics.altitudeM));
      if (!this.physics.onGround && !this.physics.ap.enabled) {
        this.physics.toggleAutopilot();
      }
      const alt = Math.round(this.physics.ap.targetAltitudeFt);
      const isMach = !this.physics.spec?.physics?.vtol && this.physics.ap.speedMode === 'mach';
      const spdStr = isMach ? `M${this.physics.ap.targetMach.toFixed(2)}` : `${Math.round(this.physics.ap.targetSpeedKt)} IAS`;
      this.instrumentsUI.showToast(
        this.physics.onGround
          ? `航线自动驾驶 (LNAV/VNAV) 已预位 · 目标 ${this.physics.ap.navTargetName} / ${alt} FT / ${spdStr}（离地按 P 接通 AP）`
          : `航线自动驾驶 (LNAV/VNAV) 已接通 · 自动跟踪航点与计划爬升/巡航/下降高度 (${alt} FT) 及速度 (${spdStr})`,
        3200,
      );
    } else {
      this.instrumentsUI.showToast('已关闭航线自动驾驶（转为手动 AP 航向/高度/速度保持）', 2200);
    }
  }

  _toggleAutoThrottle() {
    if (!this.physics) return;
    const on = this.physics.toggleAutoThrottle();
    const isMach = !this.physics.spec?.physics?.vtol && this.physics.ap.speedMode === 'mach';
    const spdStr = isMach ? `M${this.physics.ap.targetMach.toFixed(2)}` : `${Math.round(this.physics.ap.targetSpeedKt)} IAS`;
    this.instrumentsUI.showToast(
      on
        ? `自动油门 A/THR 已开启 · 自动稳住目标速度 ${spdStr}（手飞姿态不再需要反复推拉油门）`
        : '自动油门 A/THR 已断开（恢复手动油门）',
      2600,
    );
  }

  _toggleLandingPanel() {
    const open = this.landingGuidance.togglePanel();
    const activeParts = [];
    if (this.landingGuidance.enabled) activeParts.push('ILS');
    if (this.landingGuidance.show3DPath) activeParts.push('3D 航线');
    const msg = open
      ? activeParts.length > 0
        ? '着陆辅助面板已展开（按 L 可随时隐藏）'
        : '着陆辅助面板已展开（可在面板内开启 ILS 或 3D 航线）'
      : activeParts.length > 0
        ? `着陆辅助面板已隐藏（${activeParts.join(' 与 ')} 保持开启）`
        : '着陆辅助面板已隐藏';
    this.instrumentsUI.showToast(msg, 1800);
  }

  _toggleLandingAid() {
    const on = this.landingGuidance.toggleEnabled();
    this.menuUI.syncLandingAidOptions(this.landingGuidance.enabled, this.landingGuidance.show3DPath);
    this.instrumentsUI.showToast(
      on ? 'ILS 仪表降落指引已开启' : 'ILS 仪表降落指引已关闭',
      1800,
    );
  }

  _toggleLanding3D() {
    const on = this.landingGuidance.toggle3DPath();
    this.menuUI.syncLandingAidOptions(this.landingGuidance.enabled, this.landingGuidance.show3DPath);
    this.instrumentsUI.showToast(
      on ? '3D 五边天路航线与门框已开启' : '3D 五边天路航线已隐藏',
      1600,
    );
  }

  toggleMenu() {
    if (this._startingFlight) return;
    if (!this.hasStartedFlight) {
      // Pressing ESC on the initial pre-flight screen exits setup and launches the 3D simulation
      this._startInitialFlight({ ...this.menuUI.state });
      return;
    }
    if (this.mapNavModal?.isOpen()) {
      this.mapNavModal.close();
    }
    const opened = this.menuUI.toggle();
    this.paused = opened;
    if (opened) {
      this.cockpitVoice.stopAllSpeech();
      if (this.physics && this.hasStartedFlight) {
        const ll = this.projection.xzToLatLon(this.physics.position.x, this.physics.position.z);
        this.missionPlanner?.updatePlayerPosition(ll.lat, ll.lon, this.physics.headingDeg);
      }
    } else {
      this._syncPendingMissionOnMenuClose();
    }
  }

  async _syncPendingMissionOnMenuClose() {
    if (this.missionPlanner?.hasPendingChanges) {
      const plan = this.missionPlanner.getFlightPlan();
      this.missionPlanner.markApplied();
      const nextDepIdx = plan?.depRunwayIndex ?? this.config.runwayIndex;
      const nextDepEnd = (plan?.depRunwayEnd ?? this.config.runwayEnd) === 'he' ? 'he' : 'le';
      const depRunwayChangedOnGround =
        Boolean(this.physics?.onGround && (this.physics.groundSpeedMs || 0) < 3.0) &&
        (nextDepIdx !== this.config.runwayIndex || nextDepEnd !== this.config.runwayEnd);
      this.config.runwayIndex = nextDepIdx;
      this.config.runwayEnd = nextDepEnd;
      this.menuUI?.syncDepartureRunway(nextDepIdx, nextDepEnd);
      if (depRunwayChangedOnGround) {
        this.activeFlightPlan = plan?.legs?.length > 0 ? plan : null;
        await this.deployFlight(false);
        await this.applyFlightPlan(plan, false);
      } else {
        await this.applyFlightPlan(plan, false);
      }
    }
  }

  _toggleMapNavModal() {
    if (!this.hasStartedFlight || this.menuUI?.isOpen) return;
    const opened = this.mapNavModal?.toggle();
    this.instrumentsUI.showToast(
      opened ? '已打开地图与机载导航视图（Ctrl+M 关闭）' : '已关闭地图与机载导航视图',
      1500,
    );
  }

  /** Instantly swaps the player's 3D aircraft model and/or airline livery (zero GLB reload for livery-only swaps!). */
  async swapAircraftLive(aircraftId, useNoLogo = false, liveryId = null) {
    const spec = this.modelLoader.getSpec(aircraftId);
    if (!spec) return;
    const meshKey = `${spec.id}_${useNoLogo ? 'nologo' : 'std'}`;
    const resolvedLivery = !useNoLogo && isAirlinerWithLiveries(spec.id)
      ? (liveryId || this.config.liveryId || spec.defaultLivery || 'american')
      : null;
    const presetMeta = resolvedLivery ? getPresetAirlineById(resolvedLivery) : null;

    // Fast path: same airframe model, hot-swap airline livery textures in place (< 80ms!)
    if (this.playerMesh?.userData?.aircraftKey === meshKey) {
      if (resolvedLivery && this.playerMesh.userData.activeLiveryId !== resolvedLivery) {
        await this.modelLoader.setAircraftLivery(this.playerMesh, spec.id, resolvedLivery);
        AircraftModelLoader.updateVisuals(this.playerMesh, this.elapsed, {
          dt: 0.016,
          gearPos: this.physics.gearPos,
          groundSpeedMs: this.physics.groundSpeedMs,
          onGround: this.physics.onGround,
          lightsBoost: this.environment.isNightOrDusk(),
          timeOfDay: this.environment.timeOfDay,
          weather: this.config.weather,
          solarElevationDeg: this.environment.solarState?.elevationDeg ?? null,
          cockpitLightOn: this.config.cockpitLightOn,
          flapAngleDeg: this.physics.flapAngleDeg,
          speedbrakePos: this.physics.speedbrakePos,
          ctrlPitch: this.physics.ctrlPitch,
          ctrlRoll: this.physics.ctrlRoll,
          ctrlYaw: this.physics.ctrlYaw,
          reversePos: this.physics.reversePos,
        });
        const label = presetMeta ? `${presetMeta.airlineCn} · ${presetMeta.airlineEn}` : resolvedLivery;
        this.instrumentsUI.showToast(`已切换涂装：${spec.id} [${label}]`, 2400);
      }
      return;
    }

    const newMesh = await this.modelLoader.createInstance(spec.id, {
      isNpc: false,
      useNoLogo,
      liveryId: resolvedLivery,
    });
    newMesh.userData.aircraftId = spec.id;
    newMesh.userData.aircraftKey = meshKey;

    if (this.playerMesh) this.scene.remove(this.playerMesh);
    this.playerMesh = newMesh;
    this.scene.add(this.playerMesh);

    this.physics.setSpec(spec);
    if (spec.physics.vtol && this.physics.flapIndex > 0) {
      this.physics.flapIndex = 0;
      this.physics.flapAngleDeg = 0;
    }
    this.physics.applyToMesh(this.playerMesh);
    AircraftModelLoader.updateVisuals(this.playerMesh, this.elapsed, {
      dt: 0.016,
      gearPos: this.physics.gearPos,
      groundSpeedMs: this.physics.groundSpeedMs,
      onGround: this.physics.onGround,
      lightsBoost: this.environment.isNightOrDusk(),
      timeOfDay: this.environment.timeOfDay,
      weather: this.config.weather,
      solarElevationDeg: this.environment.solarState?.elevationDeg ?? null,
      cockpitLightOn: this.config.cockpitLightOn,
      flapAngleDeg: this.physics.flapAngleDeg,
      speedbrakePos: this.physics.speedbrakePos,
      ctrlPitch: this.physics.ctrlPitch,
      ctrlRoll: this.physics.ctrlRoll,
      ctrlYaw: this.physics.ctrlYaw,
      reversePos: this.physics.reversePos,
    });

    if (this.audioInitialized) {
      this.audio.setProfile(spec.audioProfile || 'jet');
    }
    this.missionPlanner?.setDepartureAirport(this.activeAirport, spec);
    if (this.routeStaticProfile) {
      this.routeAutoPlan = this.routeProfileEngine.buildAutoFlightProfile(this.routeStaticProfile, spec);
    }
    this.cameraCtrl.snapToTarget(this.playerMesh, spec);
    const liveryLabel = useNoLogo
      ? '（素模）'
      : presetMeta
        ? ` [${presetMeta.airlineCn} · ${presetMeta.airlineEn}]`
        : spec.livery
          ? ` [${spec.livery}]`
          : '';
    this.instrumentsUI.showToast(
      `已切换机型：${spec.id} ${spec.name}${liveryLabel}`,
      2600,
    );
  }

  /**
   * Activates a flight plan created in the Mission Planner (Transfer or Free Flight with waypoints),
   * projects all legs into local 3D coordinates, and builds the destination airport's 3D runway if Transfer mode.
   */
  async applyFlightPlan(plan, silent = false, { loadPlannedFuel = false } = {}) {
    const approachType = plan?.approachType || this.config.approachType || 'final_ils';
    const approachMeta = MISSION_APPROACH_MODES[approachType] || MISSION_APPROACH_MODES.final_ils;
    this.config.approachType = approachMeta.id;
    this.menuUI?.syncApproachType(approachMeta.id);

    const hasLegs = Boolean(plan && Array.isArray(plan.legs) && plan.legs.length > 0);
    if (typeof plan?.fuelEnabled === 'boolean') {
      this.config.fuelEnabled = plan.fuelEnabled;
      this.physics?.setFuelEnabled(plan.fuelEnabled);
    }
    if (!hasLegs) {
      this.activeFlightPlan = null;
      this.flightPlanLocal = null;
      this.routeStaticProfile = null;
      this.routeAutoPlan = null;
      this._routeProfileSeq++;
      this.physics?.setNavManaged(false);
      this.destRunwaysLocal = [];
      this.destAirport = null;
      this.destBaseElevM = null;
      this.stopoverAirportsLocal = [];
      this.stopoverRunwaysLocal = [];
      this.airportBuilder?.clearDestination();
      if (this.roadNetwork && this.activeRunwaysLocal) {
        this.roadNetwork.resetForWorld(
          this.activeRunwaysLocal,
          [],
          this.terrain,
          this.activeBaseElevM,
          this.activeFacilityZones,
        );
      }
      if (this.cityBuildings && this.activeRunwaysLocal) {
        this.cityBuildings.resetForWorld(
          this.activeRunwaysLocal,
          [],
          this.activeBaseElevM,
          false,
          this.activeFacilityZones,
        );
      }
      this.landingGuidance?.applyMissionApproachType(approachMeta.id, this.config.runwayEnd);
      this.mapNavModal?.onFlightPlanUpdated(null, null);
      if (!silent) {
        this.instrumentsUI.showToast('当前飞行任务为空（自由飞行）', 2600);
      }
      return;
    }

    this.activeFlightPlan = {
      ...plan,
      approachType: approachMeta.id,
      approachMeta,
    };
    const projectedLegs = (plan.legs || []).map((leg) => {
      const xz = this.projection.latLonToXZ(leg.lat, leg.lon);
      return {
        ...leg,
        x: xz.x,
        z: xz.z,
        elevM: this.activeBaseElevM,
        isRefuelStop: Boolean(leg.isRefuelStop),
        refuelCompleted: false,
      };
    });

    const destRwyIdx = Number(plan.destRunwayIndex) || 0;
    const destRwyEnd = plan.destRunwayEnd === 'he' ? 'he' : 'le';
    this.config.destRunwayIndex = destRwyIdx;
    this.config.destRunwayEnd = destRwyEnd;

    this.flightPlanLocal = {
      mode: plan.mode,
      approachType: approachMeta.id,
      approachShort: approachMeta.short,
      departure: plan.departure || this.activeAirport,
      destination: plan.destination || null,
      destinationIcao: plan.destination?.icao || null,
      depRunwayIndex: plan.depRunwayIndex ?? this.config.runwayIndex,
      depRunwayEnd: plan.depRunwayEnd === 'he' ? 'he' : this.config.runwayEnd,
      destRunwayIndex: destRwyIdx,
      destRunwayEnd: destRwyEnd,
      destRunwayIdent: plan.destRunwayIdent || null,
      activeLegIndex: 0,
      legs: projectedLegs,
    };

    // Build 3D runways & lights for all intermediate refueling stops AND transfer destination airport
    const transferEntries = [];
    const seenTransferIcao = new Set();
    this.stopoverAirportsLocal = [];
    this.stopoverRunwaysLocal = [];
    this.destRunwaysLocal = [];
    this.destAirport = null;
    this.destBaseElevM = null;

    const sampleSafeElev = async (ap) => {
      const offlineElev = await this.terrain.sampleOfflineElevationAtLatLon(ap.lat, ap.lon);
      if (offlineElev != null) {
        return ap.elevationM != null ? ap.elevationM * 0.5 + offlineElev * 0.5 : offlineElev;
      }
      return ap.elevationM ?? this.activeBaseElevM ?? 35;
    };

    for (let i = 0; i < projectedLegs.length; i++) {
      const lg = projectedLegs[i];
      if (!lg.isRefuelStop || !lg.icao || lg.icao === this.activeAirport?.icao) continue;
      if (seenTransferIcao.has(lg.icao)) continue;
      const stopAp = this.airports.find((a) => a.icao === lg.icao);
      if (!stopAp) continue;
      seenTransferIcao.add(stopAp.icao);
      const stopRwys = resolveAirportRunwaysLocal(stopAp, this.projection);
      const stopElevM = await sampleSafeElev(stopAp);
      lg.elevM = stopElevM;
      this.stopoverAirportsLocal.push({
        airport: stopAp,
        icao: stopAp.icao,
        runwaysLocal: stopRwys,
        elevM: stopElevM,
        legIndex: i,
      });
      this.stopoverRunwaysLocal.push(...stopRwys);
      transferEntries.push({
        airport: stopAp,
        runwaysLocal: stopRwys,
        elevM: stopElevM,
        isRefuelStop: true,
      });
    }

    if (plan.mode === 'transfer' && plan.destination && plan.destination.icao !== this.activeAirport?.icao) {
      const destAp = plan.destination;
      const destRunwaysLocal = resolveAirportRunwaysLocal(destAp, this.projection);
      const destElevM = await sampleSafeElev(destAp);
      this.destRunwaysLocal = destRunwaysLocal;
      this.destAirport = destAp;
      this.destBaseElevM = destElevM;
      const lastLeg = projectedLegs[projectedLegs.length - 1];
      if (lastLeg && lastLeg.isDestination) lastLeg.elevM = destElevM;
      if (!seenTransferIcao.has(destAp.icao)) {
        transferEntries.push({
          airport: destAp,
          runwaysLocal: destRunwaysLocal,
          elevM: destElevM,
          isRefuelStop: false,
        });
      }
    }

    if (transferEntries.length > 0) {
      await this.airportBuilder.buildTransferAirports(transferEntries);
    } else {
      this.airportBuilder.clearDestination();
    }
    this.roadNetwork.resetForWorld(
      this.activeRunwaysLocal,
      [...this.stopoverRunwaysLocal, ...this.destRunwaysLocal],
      this.terrain,
      this.activeBaseElevM,
      this.activeFacilityZones,
    );
    this.cityBuildings?.resetForWorld(
      this.activeRunwaysLocal,
      [...this.stopoverRunwaysLocal, ...this.destRunwaysLocal],
      this.activeBaseElevM,
      false,
      this.activeFacilityZones,
    );

    // Load planned takeoff fuel when fuel simulation is ON and aircraft is on ground or starting a cruise mission
    if (
      this.config.fuelEnabled &&
      (this.physics?.onGround || loadPlannedFuel) &&
      plan.fuelPlan?.plannedTakeoffFuelKg != null
    ) {
      this.physics.setFuelKg(plan.fuelPlan.plannedTakeoffFuelKg);
    }

    // Sync mission's chosen 5-mode professional approach & landing runway end onto LandingGuidance & crosswind weather
    const preferredLandingEnd =
      plan.mode === 'transfer' && this.destRunwaysLocal?.length > 0 ? destRwyEnd : this.config.runwayEnd;
    this.landingGuidance.applyMissionApproachType(approachMeta.id, preferredLandingEnd);
    if (this.config.scenario !== 'emergency' || this.config.emergencyType !== 'wind_shear') {
      if (approachMeta.id === 'crosswind_circling') {
        const rawTargetRwy =
          (this.destRunwaysLocal?.length > 0
            ? this.destRunwaysLocal[clamp(destRwyIdx, 0, this.destRunwaysLocal.length - 1)]
            : null) ||
          this.activeRunwaysLocal?.[clamp(this.config.runwayIndex, 0, Math.max(0, this.activeRunwaysLocal.length - 1))];
        const targetRwy = this._orientRunway(rawTargetRwy, preferredLandingEnd);
        if (targetRwy) {
          const spec = this.modelLoader.getSpec(this.config.aircraftId);
          const isVtol = Boolean(spec?.physics?.vtol);
          const crosswindFromDeg = normalizeHeadingDeg(targetRwy.reverseHeadingDeg + 75);
          this.environment.setWindOverride({
            fromDeg: crosswindFromDeg,
            speedMs: isVtol ? 9.5 : 15.5,
            turbulence: 0.42,
          });
        }
      } else {
        this.environment.setWindOverride(null);
      }
    }

    // Build terrain + auto-planned altitude & speed profile and arm AP LNAV/VNAV
    const curSpec = this.modelLoader.getSpec(this.config.aircraftId);
    const profSeq = ++this._routeProfileSeq;
    if (plan.autoProfile && !plan.autoProfile.isApproximate) {
      this.routeStaticProfile = plan.autoProfile.staticProfile;
      this.routeAutoPlan = this.routeProfileEngine.buildAutoFlightProfile(this.routeStaticProfile, curSpec);
    } else {
      const quickStatic = this.routeProfileEngine.buildQuickStaticProfile(
        this.flightPlanLocal,
        this.activeAirport,
        this.activeBaseElevM,
        this.destBaseElevM,
      );
      this.routeStaticProfile = quickStatic;
      this.routeAutoPlan = quickStatic
        ? this.routeProfileEngine.buildAutoFlightProfile(quickStatic, curSpec)
        : null;

      this.routeProfileEngine
        .buildStaticProfile(
          this.flightPlanLocal,
          this.activeAirport,
          this.activeBaseElevM,
          this.destBaseElevM,
        )
        .then((staticProf) => {
          if (profSeq !== this._routeProfileSeq || !staticProf || !this.flightPlanLocal) return;
          this.routeStaticProfile = staticProf;
          const liveSpec = this.modelLoader.getSpec(this.config.aircraftId);
          this.routeAutoPlan = this.routeProfileEngine.buildAutoFlightProfile(staticProf, liveSpec);
          if (this.physics?.ap?.navManaged) {
            this._updateApRouteGuidance(liveSpec, this.environment?.getWindAt?.(this.physics.altitudeM));
          }
        })
        .catch(() => {});
    }

    if (this.physics) {
      this.physics.setNavManaged(true);
      this._updateApRouteGuidance(curSpec, this.environment?.getWindAt?.(this.physics.altitudeM));
    }

    this.mapNavModal?.onFlightPlanUpdated(this.flightPlanLocal, this.activeFlightPlan);

    if (!silent) {
      const planNote = this.routeAutoPlan
        ? ` · AP计划巡航 ${this.routeAutoPlan.cruiseAltFt}ft / ${this.routeAutoPlan.cruiseUseMach ? `M${this.routeAutoPlan.cruiseMach.toFixed(2)}` : `${this.routeAutoPlan.cruiseSpeedKt}KT`}`
        : '';
      if (plan.mode === 'transfer' && plan.destination) {
        const wptNote = plan.waypoints.length > 0 ? `经 ${plan.waypoints.length} 个路点 · ` : '直飞 · ';
        const depRwyTag = plan.depRunwayIdent ? `(${plan.depRunwayIdent})` : '';
        const destRwyTag = plan.destRunwayIdent ? `(${plan.destRunwayIdent})` : '';
        this.instrumentsUI.showToast(
          `转场任务已设定：${this.activeAirport.icao}${depRwyTag} → ${plan.destination.icao}${destRwyTag} ${plan.destination.cnName}（${wptNote}进近：${approachMeta.short}${planNote}）`,
          4400,
        );
      } else if (plan.waypoints.length > 0) {
        this.instrumentsUI.showToast(
          `自由飞行航线已设定：共 ${plan.waypoints.length} 个路点 · 进近：${approachMeta.short}${planNote}`,
          3800,
        );
      } else {
        this.instrumentsUI.showToast(
          `自由飞行已设定（无固定路点 · 进近：${approachMeta.short}）`,
          2800,
        );
      }
    }
  }

  /**
   * Computes LNAV lateral waypoint steering (with cross-track intercept & wind correction)
   * plus VNAV climb/cruise/descent altitude & planned speed hold for the AP autopilot.
   */
  _updateApRouteGuidance(spec, wind = null) {
    if (!this.physics || !this.flightPlanLocal?.legs?.length) return;
    if (this.physics.damage?.crashed) return;

    const fp = this.flightPlanLocal;
    const idx = clamp(fp.activeLegIndex || 0, 0, fp.legs.length - 1);
    const leg = fp.legs[idx];
    if (!leg) return;

    const px = this.physics.position.x;
    const pz = this.physics.position.z;

    // 1. Auto-sequence regular intermediate waypoints with speed-adaptive turn anticipation
    //    (NEVER auto-sequence past an uncompleted refueling stop — must land & stop to refuel!)
    const distM = Math.hypot(leg.x - px, leg.z - pz);
    const isPendingRefuelStop = Boolean(leg.isRefuelStop && !leg.refuelCompleted);
    const captureM = !leg.isDestination && !isPendingRefuelStop
      ? clamp(Math.max(this.physics.groundSpeedMs * 9, 1500), 1500, 3200)
      : 0;
    if (!leg.isDestination && !isPendingRefuelStop && !this.physics.onGround && distM < captureM && idx < fp.legs.length - 1) {
      fp.activeLegIndex = idx + 1;
      const nextLeg = fp.legs[fp.activeLegIndex];
      // Immediately update AP heading/altitude/speed to the newly sequenced waypoint before announcing!
      this._updateApRouteGuidance(spec, wind);
      const hdgTxt = String(Math.round(this.physics.ap.targetHeadingDeg) % 360).padStart(3, '0');
      const altTxt = Math.round(this.physics.ap.targetAltitudeFt);
      const spdTxt =
        !spec?.physics?.vtol && this.physics.ap.speedMode === 'mach'
          ? `M${this.physics.ap.targetMach.toFixed(2)}`
          : `${Math.round(this.physics.ap.targetSpeedKt)} IAS`;
      const apSummary = this.physics.ap.navManaged
        ? `（AP切换 → ${hdgTxt}° / ${altTxt} FT / ${spdTxt}）`
        : '';
      this.instrumentsUI.showToast(
        `已到达航点 ${leg.shortName || leg.name} → 下一航点 ${nextLeg.shortName || nextLeg.name}${apSummary}`,
        3600,
      );
      this.mapNavModal?.onFlightPlanUpdated(this.flightPlanLocal, this.activeFlightPlan);
      return;
    }

    if (!this.physics.ap.navManaged) return;

    // 2. LNAV Lateral Steering: track centerline with gentle cross-track error (XTE) intercept
    const dep = fp.departure || this.activeAirport;
    let prevX = px;
    let prevZ = pz;
    if (idx > 0) {
      prevX = fp.legs[idx - 1].x;
      prevZ = fp.legs[idx - 1].z;
    } else if (dep && this.projection) {
      const depXZ = this.projection.latLonToXZ(dep.lat, dep.lon);
      prevX = depXZ.x;
      prevZ = depXZ.z;
    }

    const directBearingDeg = normalizeHeadingDeg((Math.atan2(leg.x - px, -(leg.z - pz)) * 180) / Math.PI);
    let desiredTrackDeg = directBearingDeg;

    // Only apply gentle centerline cross-track intercept when airborne and actively traversing an en-route leg (idx > 0)
    // past its starting waypoint; on takeoff / runway / Direct-To, steer straight along the exact bearing to the active waypoint!
    const segDx = leg.x - prevX;
    const segDz = leg.z - prevZ;
    const segLen = Math.hypot(segDx, segDz);
    if (!this.physics.onGround && idx > 0 && segLen > 1200 && distM > 2000) {
      const ux = segDx / segLen;
      const uz = segDz / segLen;
      const alongM = (px - prevX) * ux + (pz - prevZ) * uz;
      if (alongM > 0 && alongM < segLen) {
        // Right-hand perpendicular in ENU (+X East, -Z North)
        const rx = -uz;
        const rz = ux;
        const xteM = (px - prevX) * rx + (pz - prevZ) * rz;
        if (Math.abs(xteM) < 4000) {
          const segBearingDeg = normalizeHeadingDeg((Math.atan2(segDx, -segDz) * 180) / Math.PI);
          const interceptDeg = clamp(xteM / 1800, -1, 1) * 15;
          desiredTrackDeg = normalizeHeadingDeg(segBearingDeg - interceptDeg);
        }
      }
    }

    // Gentle wind drift compensation when airborne
    let desiredHdgDeg = desiredTrackDeg;
    if (!this.physics.onGround && wind && this.physics.airspeedMs > 30) {
      const trkRad = desiredTrackDeg * DEG2RAD;
      const trkRightX = Math.cos(trkRad);
      const trkRightZ = Math.sin(trkRad);
      const crosswindMs = (wind.vx || 0) * trkRightX + (wind.vz || 0) * trkRightZ;
      const wcaDeg = (Math.asin(clamp(-crosswindMs / Math.max(this.physics.airspeedMs, 35), -0.32, 0.32)) * 180) / Math.PI;
      desiredHdgDeg = normalizeHeadingDeg(desiredTrackDeg + wcaDeg);
    }

    this.physics.ap.targetHeadingDeg = desiredHdgDeg;
    this.physics.ap.navTargetName = leg.shortName || leg.name;

    // 3. VNAV Planned Altitude & Speed Schedule
    if (this.routeAutoPlan?.staticProfile?.legSegments?.length && this.projection) {
      const seg = this.routeAutoPlan.staticProfile.legSegments[idx];
      let playerDistKm = 0;
      if (seg) {
        const pLL = this.projection.xzToLatLon(px, pz);
        const toEndKm = haversineKmAndBearing(pLL.lat, pLL.lon, seg.toLat, seg.toLon).distKm;
        playerDistKm = clamp(seg.endDistKm - toEndKm, 0, this.routeAutoPlan.totalDistKm);
      }
      const curAltFt = this.physics.altitudeM * M_TO_FT;
      const guide = RouteProfileEngine.evaluateApGuidanceAtDistance(this.routeAutoPlan, playerDistKm, idx, curAltFt);
      if (guide) {
        const altBounds = this.physics.getApAltBounds();
        const spdBounds = this.physics.getApSpeedBounds();
        const machBounds = this.physics.getApMachBounds();

        this.physics.ap.navPhase = guide.phase;
        this.physics.ap.targetAltitudeFt = clamp(guide.targetAltFt, altBounds.min, altBounds.max);

        // Flap VFE safety cap only when airborne with high flaps (>= 15°) so runway takeoff flaps (10°)
        // never override the exact planned waypoint speed displayed on the AP instrument panel!
        const isVtol = Boolean(spec?.physics?.vtol);
        if (!isVtol && !this.physics.onGround && this.physics.ap.enabled && this.physics.flapAngleDeg >= 14.0) {
          const vfeCap = this.physics.flapAngleDeg >= 30 ? 170 : 195;
          this.physics.ap.speedMode = 'ias';
          this.physics.ap.targetSpeedKt = clamp(Math.min(guide.targetSpeedKt, vfeCap), spdBounds.min, spdBounds.max);
        } else {
          this.physics.ap.speedMode = isVtol ? 'ias' : guide.speedMode;
          this.physics.ap.targetSpeedKt = clamp(guide.targetSpeedKt, spdBounds.min, spdBounds.max);
          this.physics.ap.targetMach = clamp(guide.targetMach, machBounds.min, machBounds.max);
        }
      }
    }

    // 4. Gently step AP altitude/speed down when closing within 45 km of an uncompleted refueling stop
    if (isPendingRefuelStop && distM < 45000 && !this.physics.onGround) {
      const stopElevFt = Math.round((leg.elevM ?? this.activeBaseElevM ?? 35) * M_TO_FT);
      const approachAltFt = stopElevFt + (spec?.physics?.vtol ? 600 : 1800);
      const altBounds = this.physics.getApAltBounds();
      const spdBounds = this.physics.getApSpeedBounds();
      this.physics.ap.navPhase = 'APP';
      if (this.physics.ap.targetAltitudeFt > approachAltFt) {
        const blend = clamp(distM / 45000, 0, 1);
        const stepAlt = Math.round((approachAltFt + (this.physics.ap.targetAltitudeFt - approachAltFt) * blend) / 100) * 100;
        this.physics.ap.targetAltitudeFt = clamp(stepAlt, altBounds.min, altBounds.max);
      }
      if (!spec?.physics?.vtol && distM < 22000) {
        this.physics.ap.speedMode = 'ias';
        this.physics.ap.targetSpeedKt = clamp(Math.min(this.physics.ap.targetSpeedKt, 195), spdBounds.min, spdBounds.max);
      }
    }
  }

  /**
   * Automatic refueling after landing and coming to a complete stop (fuelEnabled === true).
   * Calculates remaining segment distance to next refueling stop or final destination,
   * smoothly pumps fuel up to required mass, and advances any planned refuel-stop leg.
   */
  _updateAutoRefueling(simDt, spec) {
    if (!this.physics || !spec) return;
    if (!this.physics.fuelEnabled || this.physics.damage.crashed) {
      this.physics.refueling.active = false;
      this._stopStableTimer = 0;
      return;
    }

    const fuelSpec = getFuelSpec(spec);
    if (!this.physics.onGround && this.physics.aglM > 10) {
      this._airborneSinceRefuel = true;
    }
    if (this.physics.onGround && this.physics.groundSpeedMs < 0.8) {
      this._stopStableTimer += simDt;
    } else {
      this._stopStableTimer = 0;
    }

    const ref = this.physics.refueling;
    if (ref.active) {
      if (!this.physics.onGround || this.physics.groundSpeedMs > 2.5) {
        ref.active = false;
        this.instrumentsUI.showToast('飞机移动，加油管已断开', 2400);
        return;
      }
      const addKg = Math.min(ref.rateKgPerSec * simDt, Math.max(0, ref.targetKg - this.physics.fuelKg));
      this.physics.setFuelKg(this.physics.fuelKg + addKg);
      if (this.physics.fuelKg >= ref.targetKg - 0.05) {
        this.physics.setFuelKg(ref.targetKg);
        ref.active = false;
        this._airborneSinceRefuel = false;
        this._stopStableTimer = 0;
        if (ref.legIndex != null && this.flightPlanLocal?.legs?.[ref.legIndex]) {
          const doneLeg = this.flightPlanLocal.legs[ref.legIndex];
          doneLeg.refuelCompleted = true;
          if (ref.legIndex < this.flightPlanLocal.legs.length - 1) {
            this.flightPlanLocal.activeLegIndex = ref.legIndex + 1;
            if (this.routeStaticProfile) {
              this.routeAutoPlan = this.routeProfileEngine.buildAutoFlightProfile(this.routeStaticProfile, spec);
            }
            this.mapNavModal?.onFlightPlanUpdated(this.flightPlanLocal, this.activeFlightPlan);
          }
        }
        this.instrumentsUI.showToast(
          `✅ 加油完成！当前油量 ${formatFuelWeight(ref.targetKg, fuelSpec.capacityKg)}，已满足剩余 ${Math.round(ref.remainDistKm)} km 航程，可继续起飞！`,
          4200,
        );
      }
      return;
    }

    if (!this._airborneSinceRefuel || this._stopStableTimer < 1.5) return;

    const pLL = this.projection.xzToLatLon(this.physics.position.x, this.physics.position.z);
    const legs = this.flightPlanLocal?.legs || [];
    let matchedLegIndex = null;
    let nearestAp = null;
    let bestDistKm = Infinity;

    // Prioritize an uncompleted planned refueling-stop airport within 6.5 km
    for (let i = 0; i < legs.length; i++) {
      const lg = legs[i];
      if (!lg.isRefuelStop || lg.refuelCompleted) continue;
      const dKm = greatCircleKm(pLL.lat, pLL.lon, lg.lat, lg.lon);
      if (dKm <= 6.5 && dKm < bestDistKm) {
        bestDistKm = dKm;
        matchedLegIndex = i;
        nearestAp = this.airports.find((a) => a.icao === lg.icao) || {
          icao: lg.icao || 'STOP',
          cnName: lg.name || lg.shortName || '经停加油站',
          lat: lg.lat,
          lon: lg.lon,
        };
      }
    }

    // Otherwise check any airport within 5.5 km (mid-route diversion refueling)
    if (!nearestAp) {
      for (const ap of this.airports || []) {
        const dKm = greatCircleKm(pLL.lat, pLL.lon, ap.lat, ap.lon);
        if (dKm <= 5.5 && dKm < bestDistKm) {
          bestDistKm = dKm;
          nearestAp = ap;
        }
      }
    }

    if (!nearestAp || legs.length === 0) return;

    // Calculate remaining segment distance to the next uncompleted refueling stop or final destination
    const remInfo = computeRemainingSegmentKmAfterStop(
      legs,
      { lat: nearestAp.lat, lon: nearestAp.lon },
      matchedLegIndex,
      this.flightPlanLocal.activeLegIndex || 0,
    );
    if (matchedLegIndex == null && (this.flightPlanLocal.activeLegIndex || 0) >= legs.length) {
      this._airborneSinceRefuel = false;
      return;
    }

    if (!remInfo.hasRemaining) {
      if (matchedLegIndex != null && legs[matchedLegIndex]) {
        legs[matchedLegIndex].refuelCompleted = true;
        if (matchedLegIndex < legs.length - 1) {
          this.flightPlanLocal.activeLegIndex = matchedLegIndex + 1;
          this.mapNavModal?.onFlightPlanUpdated(this.flightPlanLocal, this.activeFlightPlan);
        }
      }
      this._airborneSinceRefuel = false;
      return;
    }

    const nextSegDistKm = remInfo.remainDistKm;

    const segPlan = computeSegmentFuelPlan(spec, nextSegDistKm);
    const targetKg = Math.min(fuelSpec.capacityKg, Math.max(this.physics.fuelKg, segPlan.requiredFuelKg));
    if (targetKg > this.physics.fuelKg + 0.5) {
      ref.active = true;
      ref.startKg = this.physics.fuelKg;
      ref.targetKg = targetKg;
      ref.rateKgPerSec = Math.max(0.5, (targetKg - this.physics.fuelKg) / 3.5);
      ref.airportIcao = nearestAp.icao || '';
      ref.airportName = nearestAp.cnName || nearestAp.icao || '';
      ref.remainDistKm = nextSegDistKm;
      ref.legIndex = matchedLegIndex;
      this.instrumentsUI.showToast(
        `⛽ 已于 ${ref.airportIcao} ${ref.airportName} 停稳，按剩余航程 (${Math.round(nextSegDistKm)} km) 自动加注燃油至 ${formatFuelWeight(targetKg, fuelSpec.capacityKg)}...`,
        4000,
      );
    } else {
      if (matchedLegIndex != null && legs[matchedLegIndex]) {
        legs[matchedLegIndex].refuelCompleted = true;
        if (matchedLegIndex < legs.length - 1) {
          this.flightPlanLocal.activeLegIndex = matchedLegIndex + 1;
          this.mapNavModal?.onFlightPlanUpdated(this.flightPlanLocal, this.activeFlightPlan);
        }
        this.instrumentsUI.showToast('油量已满足剩余航程，已切换至下一航段！', 3000);
      }
      this._airborneSinceRefuel = false;
    }
  }

  setQualityPreset(qualityId) {
    const preset = getQualityPreset(qualityId);
    this.config.qualityPreset = preset.id;
    this.quality = preset;
    saveQualityId(preset.id);

    this.postPipeline.applyQuality(preset);
    this.postPipeline.setAtmosphere(this.environment.timeOfDay, this.config.weather);
    this.environment.applyQuality(preset);
    this.terrain.applyQuality(preset, this.renderer);
    this.waterLayer.setEnabled(preset.enableWater);
    this.waterLayer.syncAtmosphere(this.environment);
    this.terrain.syncAtmosphere(this.environment);
    this.airportBuilder.applyQuality(preset);

    this.instrumentsUI.showToast(`渲染画质已切换：${preset.label}（${preset.description}）`, 3200);
  }

  cycleCamera() {
    const next = this.cameraCtrl.cycleMode();
    this.config.cameraMode = next;
    this.menuUI.syncCamera(next);
    this.cockpitInstrumentsOverride = null;
    this._syncInstrumentsVisibility();
    const names = { chase: '尾随视角', orbit: '环绕视角', cockpit: '驾驶舱视角' };
    const extra = next === 'cockpit' && this.cockpit3D?.hasCockpit(this.config.aircraftId)
      ? `（${this.cockpit3D.getActiveSeatLabel()} · Shift+C 切机位 · H 显隐仪表盘）`
      : '';
    this.instrumentsUI.showToast(`视角已切换：${names[next]}${extra}`, 2600);
  }

  _syncInstrumentsVisibility() {
    const autoHideInCockpit =
      this.config.cameraMode === 'cockpit' && Boolean(this.cockpit3D?.hasCockpit(this.config.aircraftId));
    const hidden = autoHideInCockpit
      ? (this.cockpitInstrumentsOverride ?? true)
      : this.userInstrumentsHidden;
    this.instrumentsHidden = hidden;
    document.body.classList.toggle('instruments-hidden', hidden);
  }

  _toggleInstrumentsHidden() {
    const autoHideInCockpit =
      this.config.cameraMode === 'cockpit' && Boolean(this.cockpit3D?.hasCockpit(this.config.aircraftId));
    if (autoHideInCockpit) {
      const nextHidden = !this.instrumentsHidden;
      this.cockpitInstrumentsOverride = nextHidden;
    } else {
      this.userInstrumentsHidden = !this.userInstrumentsHidden;
    }
    this._syncInstrumentsVisibility();
    this.instrumentsUI.showToast(
      this.instrumentsHidden ? '已隐藏飞行仪表盘（按 H 恢复显示）' : '已恢复显示飞行仪表盘',
      1800,
    );
  }

  _bindEvents() {
    window.addEventListener('resize', () => {
      this.hud.resize(window.innerWidth, window.innerHeight);
      if (this.worldInitialized && this.camera && this.postPipeline) {
        this.camera.aspect = window.innerWidth / window.innerHeight;
        this.camera.updateProjectionMatrix();
        this.postPipeline.resize(window.innerWidth, window.innerHeight);
      }
      if (this.menuUI?.isOpen && document.querySelector('.menu-tab-btn.active')?.dataset?.tab === 'mission') {
        this.missionPlanner?.onTabShown();
      }
    });

    // Unlock Web Audio on first user interaction
    const unlockAudio = () => {
      this._ensureAudioStarted();
    };
    window.addEventListener('pointerdown', unlockAudio, { once: true });
    window.addEventListener('keydown', unlockAudio, { once: true });

    window.addEventListener('keydown', (e) => {
      // Ignore shortcuts while typing in inputs/selects unless Escape / Ctrl+M
      const tag = e.target?.tagName;
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyM') {
        e.preventDefault();
        // Release held Ctrl from throttle-down key set so Ctrl+M doesn't nudge throttle
        this.keys.delete('ControlLeft');
        this.keys.delete('ControlRight');
        if (!e.repeat) this._toggleMapNavModal();
        return;
      }
      if (e.code === 'Escape') {
        e.preventDefault();
        if (this._startingFlight) return;
        if (this.mapNavModal?.isOpen()) {
          this.mapNavModal.close();
          return;
        }
        this.toggleMenu();
        return;
      }
      if (this.paused || !this.hasStartedFlight || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;

      // Shift+H: toggle optional center green aviation HUD overlay
      if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && e.code === 'KeyH') {
        e.preventDefault();
        // Release held Shift from throttle-up key set so Shift+H doesn't nudge throttle
        this.keys.delete('ShiftLeft');
        this.keys.delete('ShiftRight');
        if (!e.repeat) {
          this.showCenterHud = !this.showCenterHud;
          if (this.instrumentsHidden) {
            this.instrumentsUI.showToast('仪表盘当前已隐藏（按 H 恢复显示）', 1800);
          } else {
            this.instrumentsUI.showToast(this.showCenterHud ? '平视显示器 HUD 开启' : '平视显示器 HUD 关闭', 1500);
          }
        }
        return;
      }

      // Shift+C: toggle 3D cockpit seat viewpoint (Captain Left-Seat <-> Panoramic Center)
      if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && e.code === 'KeyC') {
        e.preventDefault();
        this.keys.delete('ShiftLeft');
        this.keys.delete('ShiftRight');
        if (!e.repeat && this.config.cameraMode === 'cockpit' && this.cockpit3D?.hasCockpit(this.config.aircraftId)) {
          this.cockpit3D.toggleSeatMode();
          this.cameraCtrl.cockpitLookYaw = 0;
          this.cameraCtrl.cockpitLookPitch = 0;
          this.instrumentsUI.showToast(`驾驶舱机位：${this.cockpit3D.getActiveSeatLabel()}`, 1800);
        }
        return;
      }

      this.keys.add(e.code);

      if (e.repeat) return;

      switch (e.code) {
        case 'KeyF':
          this.physics?.stepFlaps(1);
          break;
        case 'KeyV':
          this.physics?.stepFlaps(-1);
          break;
        case 'KeyK':
          this.physics?.toggleSpeedbrake();
          break;
        case 'KeyB':
          this.physics?.toggleBrakes();
          break;
        case 'KeyG':
          this._toggleGear();
          break;
        case 'KeyR':
          this.physics?.toggleReverseThrust();
          break;
        case 'KeyJ':
          if (!e.ctrlKey && !e.metaKey && !e.altKey) {
            this._toggleFuelDump();
          }
          break;
        case 'KeyI':
          if (!e.ctrlKey && !e.metaKey && !e.altKey) {
            this._toggleCockpitLight();
          }
          break;
        case 'KeyP':
          this._toggleAutopilot();
          break;
        case 'KeyN':
          this._toggleApNavManaged();
          break;
        case 'KeyT':
          this._toggleAutoThrottle();
          break;
        case 'KeyC':
          this.cycleCamera();
          break;
        case 'KeyH':
          if (!e.ctrlKey && !e.metaKey && !e.altKey) {
            this._toggleInstrumentsHidden();
          }
          break;
        case 'KeyL':
          this._toggleLandingPanel();
          break;
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });
    window.addEventListener('blur', () => {
      this.keys.clear();
    });
  }

  _readFlightInput() {
    const k = this.keys;
    // Aviation standard: S / ArrowDown = pull stick back (pitch UP +1), W / ArrowUp = push forward (pitch DOWN -1)
    let pitch = 0;
    if (k.has('KeyS') || k.has('ArrowDown')) pitch += 1;
    if (k.has('KeyW') || k.has('ArrowUp')) pitch -= 1;

    let roll = 0;
    if (k.has('KeyD') || k.has('ArrowRight')) roll += 1;
    if (k.has('KeyA') || k.has('ArrowLeft')) roll -= 1;

    let yaw = 0;
    if (k.has('KeyE')) yaw += 1;
    if (k.has('KeyQ')) yaw -= 1;

    let throttleDelta = 0;
    if (k.has('ShiftLeft') || k.has('ShiftRight') || k.has('Equal') || k.has('NumpadAdd')) throttleDelta += 1;
    if (k.has('ControlLeft') || k.has('ControlRight') || k.has('Minus') || k.has('NumpadSubtract')) throttleDelta -= 1;

    return { pitch, roll, yaw, throttleDelta };
  }

  _getCurrentGeoPosition(airportOverride = null) {
    if (airportOverride) {
      return {
        lat: airportOverride.lat,
        lon: airportOverride.lon,
        country: airportOverride.country || '',
      };
    }
    if (this.hasStartedFlight && this.physics && this.projection) {
      const ll = this.projection.xzToLatLon(this.physics.position.x, this.physics.position.z);
      return {
        lat: ll.lat,
        lon: ll.lon,
        country: this.activeAirport?.country || '',
      };
    }
    const ap =
      this.activeAirport ||
      this.airports.find((a) => a.icao === (this.menuUI?.state?.airportIcao || this.config.airportIcao)) ||
      this.airports[0];
    return {
      lat: ap?.lat ?? 40.08,
      lon: ap?.lon ?? 116.6,
      country: ap?.country || '中国',
    };
  }

  _applyTimePreset(presetId, { forceEnvMap = true, airportOverride = null } = {}) {
    const geo = this._getCurrentGeoPosition(airportOverride);
    this.simTimeMs = computePresetUtcMs(this.simTimeMs, presetId || 'realtime', geo.lat, geo.lon, geo.country);
    if (!this.worldInitialized || !this.environment) return;
    this.environment.syncSolarTime(this.simTimeMs, geo.lat, geo.lon, { forceEnvMap });
    this.roadNetwork?.update(0, this.physics?.position, this.environment.timeOfDay, this.terrain);
    this.cityBuildings?.update(0, this.physics?.position, this.environment.timeOfDay, this.terrain);
  }

  _setCockpitLight(isOn, showToast = true) {
    this.config.cockpitLightOn = Boolean(isOn);
    this.menuUI?.syncCockpitLight(this.config.cockpitLightOn);
    if (showToast && this.hasStartedFlight) {
      this.instrumentsUI.showToast(
        this.config.cockpitLightOn
          ? '驾驶舱灯光：已开启（玻璃内透暖光 + 反光）'
          : '驾驶舱灯光：已关闭（暗舱微光 + 玻璃反光）',
        2000,
      );
    }
  }

  _toggleCockpitLight() {
    this._setCockpitLight(!this.config.cockpitLightOn, true);
  }

  _setSimRate(nextRate) {
    if (!this.SIM_RATES.includes(nextRate)) return;
    this.simRate = nextRate;
    const msg =
      nextRate === 1
        ? '模拟倍速：1× 实时自然时间'
        : `模拟倍速：${nextRate}× 快进（可点击 − / + 随时调慢或加快）`;
    this.instrumentsUI.showToast(msg, 2200);
  }

  _stepSimRate(delta) {
    const idx = this.SIM_RATES.indexOf(this.simRate);
    const nextIdx = clamp((idx === -1 ? 0 : idx) + delta, 0, this.SIM_RATES.length - 1);
    if (this.SIM_RATES[nextIdx] !== this.simRate) {
      this._setSimRate(this.SIM_RATES[nextIdx]);
    }
  }

  _cycleSimRate() {
    const idx = this.SIM_RATES.indexOf(this.simRate);
    const nextIdx = ((idx === -1 ? 0 : idx) + 1) % this.SIM_RATES.length;
    this._setSimRate(this.SIM_RATES[nextIdx]);
  }

  _loop() {
    requestAnimationFrame(() => this._loop());

    const now = performance.now();
    const rawDt = (now - this._lastTime) / 1000;
    this._lastTime = now;
    const dt = Math.min(rawDt, 0.05);
    const simDt = dt * this.simRate;

    const spec = this.modelLoader.getSpec(this.config.aircraftId);
    const wind = this.environment.getWind(this.physics.altitudeM);

    if (!this.paused) {
      this.elapsed += simDt;
      this.simTimeMs += simDt * 1000;
      const input = this._readFlightInput();

      // Update AP Route LNAV/VNAV guidance & waypoint sequencing before stepping physics
      if (this.flightPlanLocal && this.flightPlanLocal.legs.length > 0) {
        this._updateApRouteGuidance(spec, wind);
      }

      // Post-spawn async DEM guard for low-altitude cruise while finer Clipmap tiles finish streaming
      if (
        this._spawnTerrainGuard &&
        this._spawnTerrainGuard.timer > 0 &&
        !this.physics.onGround &&
        !this.physics.damage.crashed
      ) {
        this._spawnTerrainGuard.timer -= simDt;
        const px = this.physics.position.x;
        const pz = this.physics.position.z;
        const hRad = this.physics.headingDeg * DEG2RAD;
        const fx = Math.sin(hRad);
        const fz = -Math.cos(hRad);
        let liveMaxGround = this.terrain.getElevationAt(px, pz);
        const lookSpd = Math.max(25, this.physics.groundSpeedMs || 0);
        for (const tSec of [2.5, 6.0, 11.0]) {
          const dist = lookSpd * tSec;
          const g = this.terrain.getElevationAt(px + fx * dist, pz + fz * dist);
          if (Number.isFinite(g) && g > liveMaxGround) liveMaxGround = g;
        }
        const floorY = liveMaxGround + this._spawnTerrainGuard.minAglM;
        if (this.physics.position.y < floorY) {
          this.physics.position.y = floorY;
          this.physics.altitudeM = floorY;
          this.physics.aglM = Math.max(
            this._spawnTerrainGuard.minAglM,
            floorY - this.terrain.getElevationAt(px, pz),
          );
          if (this.physics.velocity.y < 0) this.physics.velocity.y = 0;
          const safeAltFt = Math.ceil(((floorY + 60) * M_TO_FT) / 100) * 100;
          if (this.physics.ap.enabled && this.physics.ap.targetAltitudeFt < safeAltFt) {
            this.physics.ap.targetAltitudeFt = Math.min(this.physics.getApAltBounds().max, safeAltFt);
          }
        }
      }

      // Fixed micro-step sub-stepping keeps flight aerodynamics, AP PID, ground gear & collisions
      // rock-solid and oscillation-free at 2x, 5x, and 10x fast-forward speeds!
      const MAX_PHYS_STEP = 1 / 45;
      const subSteps = Math.max(1, Math.ceil(simDt / MAX_PHYS_STEP));
      const stepDt = simDt / subSteps;
      const getElev = (x, z) => this.terrain.getElevationAt(x, z);
      const isPaved = (x, z) => this._isOnPavedRunway(x, z);

      for (let s = 0; s < subSteps; s++) {
        this.physics.step(stepDt, input, getElev, wind, isPaved);

        // Check realistic 3D mid-air / runway collision with NPC aircraft on every sub-step
        if (this.physics.damageEnabled && !this.physics.damage.crashed && !this.physics.onGround) {
          const pPos = this.physics.position;
          for (const npc of this.npcTraffic.npcs) {
            const dist3D = pPos.distanceTo(npc.position);
            if (dist3D < 34) {
              this.physics.triggerCrash(`空中与 ${npc.callsign} (${npc.modelId}) 发生碰撞`);
              break;
            }
          }
        }

        // Advance NPC air traffic smoothly at matching simulation rate
        this.npcTraffic.update(
          stepDt,
          this.environment.isNightOrDusk(),
          {
            position: this.physics.position,
            onGround: this.physics.onGround,
            groundSpeedMs: this.physics.groundSpeedMs,
            aglM: this.physics.aglM,
            headingDeg: this.physics.headingDeg,
            verticalSpeedMs: this.physics.verticalSpeedMs,
            scenario: this.config.scenario,
            activeRunwayIndex: this.config.runwayIndex,
            guidanceRunwayId: this._lastGuidance?.runway?.id ?? null,
          },
          {
            timeOfDay: this.environment.timeOfDay,
            weather: this.config.weather,
            solarElevationDeg: this.environment.solarState?.elevationDeg ?? null,
          },
        );

        if (this.physics.damage.crashed) {
          this.simRate = 1;
          break;
        }
      }

      this.physics.applyToMesh(this.playerMesh);

      // Automatic refueling when landed and completely stopped at an intermediate stop or airport
      this._updateAutoRefueling(simDt, spec);

      // Update 3D fire, smoke, sparks, fuel jettison mist & crash debris VFX
      this.damageEffects.update(
        simDt,
        this.physics,
        this.playerMesh,
        getElev,
        wind,
      );

      // Update aircraft beacons, detailed landing gear & 3D aerodynamic control surfaces
      AircraftModelLoader.updateVisuals(this.playerMesh, this.elapsed, {
        dt: simDt,
        gearPos: this.physics.gearPos,
        groundSpeedMs: this.physics.groundSpeedMs,
        onGround: this.physics.onGround,
        lightsBoost: this.environment.isNightOrDusk(),
        timeOfDay: this.environment.timeOfDay,
        weather: this.config.weather,
        solarElevationDeg: this.environment.solarState?.elevationDeg ?? null,
        cockpitLightOn: this.config.cockpitLightOn,
        flapAngleDeg: this.physics.flapAngleDeg,
        speedbrakePos: this.physics.speedbrakePos,
        ctrlPitch: this.physics.ctrlPitch,
        ctrlRoll: this.physics.ctrlRoll,
        ctrlYaw: this.physics.ctrlYaw,
        reversePos: this.physics.reversePos,
        aglM: this.physics.aglM,
        enableLandingSpot: this.quality?.enableLandingSpots ?? true,
        n1Pct: this.physics.n1Pct,
      });

      // Stream GPU Clipmap terrain using AIRCRAFT heading (never camera orbit look-dir!)
      // so rotating the Orbit camera 360° never shifts clipmap tiers or evicts/reloads fine tiles!
      const acftHdgRad = (this.physics.headingDeg || 0) * DEG2RAD;
      this.terrain.updateTime(simDt);
      this.terrain.update(
        this.physics.position.x,
        this.physics.position.z,
        false,
        Math.sin(acftHdgRad),
        -Math.cos(acftHdgRad),
        this.physics.aglM || 0,
      );
      this.waterLayer.update(simDt, this.physics.position);
      this.roadNetwork.update(simDt, this.physics.position, this.environment.timeOfDay, this.terrain);
      this.cityBuildings.update(simDt, this.physics.position, this.environment.timeOfDay, this.terrain);

      // Update airport radar, windsock, backlit shoulder grass & PAPI glide lights
      this.airportBuilder.update(simDt, this.physics.position, this.environment.isNightOrDusk(), wind);

      // Match astronomical solar elevation & sky lighting continuously to current UTC date/time & aircraft lat/lon
      const liveLL = this.projection.xzToLatLon(this.physics.position.x, this.physics.position.z);
      this.environment.syncSolarTime(this.simTimeMs, liveLL.lat, liveLL.lon);

      // Update sky, volumetric clouds, rain/snow particles
      this.environment.update(simDt, this.physics.position, this.camera.position, this.physics.airspeedMs);

      // Record full lossless flight track trail (heading-adaptive spacing, never evicts old points)
      const px = this.physics.position.x;
      const pz = this.physics.position.z;
      const hdg = this.physics.headingDeg;
      let shouldRecordTrail = !this._lastTrailMeta;
      if (!shouldRecordTrail) {
        const distM = Math.hypot(px - this._lastTrailMeta.x, pz - this._lastTrailMeta.z);
        const hdgDelta = Math.abs(shortestAngleDiffDeg(hdg, this._lastTrailMeta.headingDeg));
        if (
          (distM >= 45 && hdgDelta >= 2.5) ||
          (distM >= 120 && hdgDelta >= 0.8) ||
          distM >= 250
        ) {
          shouldRecordTrail = true;
        }
      }
      if (shouldRecordTrail) {
        const ll = this.projection.xzToLatLon(px, pz);
        this.flightTrail.push(ll);
        this._lastTrailMeta = { x: px, z: pz, headingDeg: hdg };
      }

      // Update Web Audio mixer (track actual spooled N1 RPM so turbine spool-up/spool-down & reverser sound realistic)
      const audioPower = spec?.physics?.vtol
        ? this.physics.effectiveThrottle
        : clamp((this.physics.n1Pct - 22) / 78, 0, 1);
      this.audio.update({
        throttle: audioPower,
        airspeedMs: this.physics.airspeedMs,
        stall: this.physics.stall,
        terrainWarning: this.physics.terrainWarning,
        suppressLegacyWarnings: this.cockpitVoice.enabled,
      });
    } else if (this.playerMesh && this.physics) {
      // Keep cockpit glass lighting & cabin window glow live-previewing while ESC menu is open
      AircraftModelLoader.updateVisuals(this.playerMesh, this.elapsed, {
        dt,
        gearPos: this.physics.gearPos,
        groundSpeedMs: 0,
        onGround: this.physics.onGround,
        lightsBoost: this.environment.isNightOrDusk(),
        timeOfDay: this.environment.timeOfDay,
        weather: this.config.weather,
        solarElevationDeg: this.environment.solarState?.elevationDeg ?? null,
        cockpitLightOn: this.config.cockpitLightOn,
        flapAngleDeg: this.physics.flapAngleDeg,
        speedbrakePos: this.physics.speedbrakePos,
        ctrlPitch: this.physics.ctrlPitch,
        ctrlRoll: this.physics.ctrlRoll,
        ctrlYaw: this.physics.ctrlYaw,
        reversePos: this.physics.reversePos,
        aglM: this.physics.aglM,
        enableLandingSpot: this.quality?.enableLandingSpots ?? true,
        n1Pct: 0,
      });
    }

    // Compute real-time ILS & 5-Leg Approach Guidance and update 3D HITS Sky Corridor
    const guidance = this.landingGuidance.update({
      physics: this.physics,
      spec,
      wind,
      activeAirport: this.activeAirport,
      activeRunwaysLocal: this.activeRunwaysLocal,
      activeBaseElevM: this.activeBaseElevM,
      runwayIndex: this.config.runwayIndex,
      runwayEnd: this.config.runwayEnd,
      flightPlanLocal: this.flightPlanLocal,
      destRunwaysLocal: this.destRunwaysLocal,
      destAirport: this.destAirport,
      destBaseElevM: this.destBaseElevM,
      destRunwayIndex: this.flightPlanLocal?.destRunwayIndex ?? this.config.destRunwayIndex,
      destRunwayEnd: this.flightPlanLocal?.destRunwayEnd ?? this.config.destRunwayEnd,
      stopoverAirportsLocal: this.stopoverAirportsLocal,
    });
    if (!this.paused) {
      this.cockpitVoice.update({ dt, physics: this.physics, spec, guidance });
    }
    this._lastGuidance = guidance;
    this.approachPathVisual.update(this.paused ? 0 : dt, guidance);

    // Sync 3D WebGPU Cockpit (dynamic avionics + mechanical control pivots + hide exterior nose shell in cockpit view)
    const cockpit3DActive = this.cockpit3D.setActive(
      this.config.aircraftId,
      this.config.cameraMode === 'cockpit',
    );
    if (this.playerMesh) {
      this.playerMesh.visible = !cockpit3DActive;
    }
    if (cockpit3DActive) {
      this.cockpit3D.update(dt, {
        aircraftMesh: this.playerMesh,
        spec,
        physics: this.physics,
        guidance,
        activeAirport: this.activeAirport,
        destAirport: this.destAirport,
        flightPlanLocal: this.flightPlanLocal,
        allAirportsLocal: this.allAirportsLocal,
        wind,
        isNightOrDusk: this.environment.isNightOrDusk(),
        cockpitLightOn: this.config.cockpitLightOn,
      });
    }

    // Update camera even when paused so live camera switching works inside ESC menu!
    this.cameraCtrl.update(dt, this.playerMesh, spec, false, this.cockpit3D);

    // Lock SkyMesh & starfield to exact final camera position (zero lag at any distance/altitude)
    this.environment.syncSkyToCamera(this.camera.position);

    // Render-Time Floating Origin (4096 m snapped grid with 6144 m hysteresis):
    // Keeps camera, aircraft, shadow-map frustums, and all world-space TSL shaders within ±6.1 km of (0, y, 0)
    // even thousands of km into long-haul cruise — completely eliminating float32 mesh/reverser/shadow jitter!
    const REBASE_STEP = 4096;
    const REBASE_THRESHOLD = 6144;
    if (
      Math.abs(this.camera.position.x - this._renderOriginX) > REBASE_THRESHOLD ||
      Math.abs(this.camera.position.z - this._renderOriginZ) > REBASE_THRESHOLD
    ) {
      this._renderOriginX = Math.round(this.camera.position.x / REBASE_STEP) * REBASE_STEP;
      this._renderOriginZ = Math.round(this.camera.position.z / REBASE_STEP) * REBASE_STEP;
    }
    const ox = this._renderOriginX;
    const oz = this._renderOriginZ;
    this.environment.volumetricClouds?.setOriginOffset?.(ox, oz);
    this.terrain?.setOriginOffset?.(ox, oz);

    if (ox !== 0 || oz !== 0) {
      this.scene.position.set(-ox, 0, -oz);
      this.scene.updateMatrixWorld(true);
      this.camera.position.x -= ox;
      this.camera.position.z -= oz;
      this.camera.updateMatrixWorld(true);
    }

    try {
      // Update directional sun glare screen-space projection & render via HDR PostProcessingPipeline
      this.postPipeline.updateSun(this.environment.sunVec, this.camera);
      this.postPipeline.render();
    } finally {
      if (ox !== 0 || oz !== 0) {
        this.scene.position.set(0, 0, 0);
        this.scene.updateMatrixWorld(true);
        this.camera.position.x += ox;
        this.camera.position.z += oz;
        this.camera.updateMatrixWorld(true);
      }
    }

    // Render optional center 2D FlightHUD (auto-on in cockpit fallback; when 3D HUD glass is active, toggleable via H)
    const hudVisible = !this.instrumentsHidden && (
      this.showCenterHud || (this.config.cameraMode === 'cockpit' && !cockpit3DActive)
    );
    this.hudCanvas.style.display = hudVisible ? 'block' : 'none';
    if (hudVisible) {
      const rwyIdx = clamp(this.config.runwayIndex, 0, Math.max(0, this.activeRunwaysLocal.length - 1));
      const gRwy = guidance?.runway;
      const fallbackRwy = this.activeRunwaysLocal[rwyIdx] || this.activeRunwaysLocal[0];
      const tgtX = gRwy ? gRwy.tdX : (fallbackRwy?.leX || 0);
      const tgtZ = gRwy ? gRwy.tdZ : (fallbackRwy?.leZ || 0);
      const dx = tgtX - this.physics.position.x;
      const dz = tgtZ - this.physics.position.z;
      this.hud.render({
        airspeedMs: this.physics.airspeedMs,
        iasMs: this.physics.iasMs,
        mach: this.physics.mach,
        altitudeM: this.physics.altitudeM,
        aglM: this.physics.aglM,
        verticalSpeedMs: this.physics.verticalSpeedMs,
        headingDeg: this.physics.headingDeg,
        pitchDeg: this.physics.pitchDeg,
        rollDeg: this.physics.rollDeg,
        aoaDeg: this.physics.aoaDeg,
        sideslipDeg: this.physics.sideslipDeg,
        throttle: this.physics.throttle,
        gearDown: this.physics.gearDown,
        flaps: this.physics.flapAngleDeg / 40,
        brakes: this.physics.brakes,
        autopilot: this.physics.ap.enabled,
        stall: this.physics.stall,
        overspeed: this.physics.overspeed,
        overspeedReason: this.physics.overspeedReason,
        overspeedLimitKt: this.physics.overspeedLimitKt,
        terrainWarning: this.physics.terrainWarning,
        aircraftName: spec.id,
        landingGuidance: guidance,
        fuelEnabled: this.physics.fuelEnabled,
        fuelKg: this.physics.fuelKg,
        fuelCapacityKg: this.physics.fuelCapacityKg,
        fuelDumpActive: this.physics.fuelDumpActive,
        fuelLow: this.physics.fuelLow,
        fuelExhausted: this.physics.fuelExhausted,
        targetAirport: {
          icao: gRwy?.icao || this.activeAirport.icao,
          distKm: Math.hypot(dx, dz) / 1000,
          bearingDeg: normalizeHeadingDeg((Math.atan2(dx, -dz) * 180) / Math.PI),
        },
      });
    }

    const npcSnapshots = this.npcTraffic.getTrafficSnapshots();

    // Update top-left telemetry + bottom 5-panel instrument deck + top-right ILS landing assistant + NPC radar/labels
    const uiLL = this.projection.xzToLatLon(this.physics.position.x, this.physics.position.z);
    const localTzOffsetMin = getTimeZoneOffsetMinutes(uiLL.lat, uiLL.lon, this.activeAirport?.country || '');
    this.instrumentsUI.update({
      physics: this.physics,
      spec,
      liveryLabel: !this.config.useNoLogo && isAirlinerWithLiveries(spec.id)
        ? (getPresetAirlineById(this.config.liveryId)?.airlineCn || '')
        : '',
      airport: this.activeAirport,
      runwaysLocal: this.activeRunwaysLocal,
      destRunwaysLocal: this.destRunwaysLocal,
      allAirportsLocal: this.allAirportsLocal,
      flightPlanLocal: this.flightPlanLocal,
      npcs: npcSnapshots,
      wind,
      weather: this.config.weather,
      timeOfDay: this.environment.timeOfDay,
      cameraMode: this.config.cameraMode,
      scenario: this.config.scenario,
      isWonderMode: Boolean(this.config.isWonderMode),
      approachType: this.config.approachType,
      camera: this.camera,
      viewportW: window.innerWidth,
      viewportH: window.innerHeight,
      landingGuidance: guidance,
      activeRunwayIndex: this.config.runwayIndex,
      has3DCockpit: cockpit3DActive,
      simTimeMs: this.simTimeMs,
      localTzOffsetMin,
      simRate: this.simRate,
      solarElevationDeg: this.environment.solarState?.elevationDeg ?? null,
      cockpitLightOn: this.config.cockpitLightOn,
    });

    // Update enlarged 2-tab Map & Navigation modal when open
    this.mapNavModal?.update({
      physics: this.physics,
      projection: this.projection,
      airport: this.activeAirport,
      airports: this.airports,
      runwaysLocal: this.activeRunwaysLocal,
      destRunwaysLocal: this.destRunwaysLocal,
      allAirportsLocal: this.allAirportsLocal,
      flightPlanLocal: this.flightPlanLocal,
      activeFlightPlan: this.activeFlightPlan,
      npcs: npcSnapshots,
      wind,
      landingGuidance: guidance,
      activeRunwayIndex: this.config.runwayIndex,
      trailPts: this.flightTrail,
    });
  }
}

const app = new FlightSimulatorApp();
window.__flightSim = app; // Helpful for inspection/testing
app.init();
