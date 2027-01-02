/**
 * Rôle : Proxy côté thread principal exposant la même API que TramSimulationEngine, synchronisant l'état reçu du Web Worker (avec repli local hors navigateur/sans Worker) et rejouant les événements audio.
 * Lit : WorkerOutboundMessage (workerTypes), audioEngine, frameExtractor, snapshotUtils, lineRegistry, t9LineData, trackTopology.
 * Modifie : Son cache miroir local (frame, geometry, snapshot), la file de messages vers le worker et déclenche audioEngine côté client.
 * Ne doit pas : Dessiner sur Canvas ou faire tourner une physique divergente lorsque le worker est actif.
 */
import {
  audioEngine,
  AudioListenerSpec,
  ContinuousAiTramAudioSpec,
  TramAudioTrackerFn,
} from '../audioEngine';
import { getLineConfig, getOppositeTrackCenterOffsetForLine } from '../lineRegistry';
import {
  getTerminusTiroirEntryAspectImpl,
  getOriginTiroirEntryAspectImpl,
  isTerminusTiroirBranchExitOpenImpl,
  isOriginTiroirBranchExitOpenImpl,
  isTrack1OriginDepartureClearImpl,
  isTrack2TerminusDepartureClearImpl,
  getCabWorldPositionsImpl,
  getTramCenterXAtWorldSImpl,
  getAheadTramCenterXImpl,
  getOppositeTramCenterXImpl,
  getLineTerminusStationImpl,
  getLineTerminusSImpl,
  getActiveTerminusStationImpl,
  getActiveTerminusSImpl,
  getCrossoverSignalsImpl,
  isOriginTiroirBranchOccupiedImpl,
  isOriginTiroirSlot1OccupiedImpl,
  isOriginTiroirSlot2OccupiedImpl,
  isOriginThroatBusyImpl,
  isTerminusTiroirBranchOccupiedImpl,
  getTerminusTiroirOccupantImpl,
  getOriginTiroirOccupantImpl,
  isTerminusTiroirSlot1OccupiedImpl,
  isTerminusTiroirSlot2OccupiedImpl,
  isTerminusThroatBusyImpl,
  isOriginTiroirClearImpl,
  isOriginCompletelyEmptyImpl,
  isOriginTiroirEntryOpenImpl,
  isCrossoverDiagonalBusyImpl,
  isTrack1ProvisionalTurnClearImpl,
  isTerminusTiroirClearImpl,
  isTerminusCompletelyEmptyImpl,
  canTakeOrlyDiagonalTurnoutImpl,
  shouldUseTerminusFastDiagonalImpl,
  hasOrlyDepotLeadBusyImpl,
  isTerminusTiroirEntryOpenImpl,
  hasTerminusArrivalBlockageImpl,
  hasOriginArrivalBlockageImpl,
  isT14SingleTrackSectionOccupiedImpl,
} from '../modules/trackTopology';
import { getPlatformSideForActiveCabImpl } from '../modules/doorController';
import { reconcileSnapshot } from '../snapshotUtils';
import { getSceneryAt, getSmoothCurvatureAt } from '../t9LineData';
import {
  buildTunnelZonesForLine,
  classifyTrackSurface,
  computeTunnelFactor,
  type TrackSurfaceKind,
  type TunnelZone,
} from '../immersionPhysics';
import type { EsblyHubSnapshot, T14BranchTramState } from '../t14HubLogic';
import { TramSimulationEngine } from '../tramEngine';
import type {
  ActiveRadioIncident,
  AheadTram,
  BackgroundIncidentKind,
  CabMotionState,
  CrossoverSignalInfo,
  Direction,
  DoorOpenMode,
  DoorSide,
  LineId,
  ManualSwitchFault,
  OppositeTram,
  OrlyDepotSignal,
  ParallelVehicle,
  PccRegulationState,
  PccTramDebugAction,
  PlayerRole,
  PlayerServiceMode,
  PlayerWalkState,
  PowerSectionZone,
  R17Aspect,
  RailStructureLandmark,
  RealismLevel,
  RegulationPaceMode,
  RouteStation,
  SandboxSettings,
  SimulationSnapshot,
  SpeedZone,
  StationSielInfo,
  T14MissionCode,
  T3aCrossingTram,
  TerminusSwitchAspect,
  TerminusSwitchSignal,
  TrackSegment,
  TrackSign,
  TramState,
  VisibleIncidentScene,
  WeatherMode,
  WeatherState,
  WorkZoneState,
} from '../types';
import { extractWorkerGeometry, extractWorkerRenderFrame } from './frameExtractor';
import type {
  StartRunOptionsPayload,
  WorkerGeometryBundle,
  WorkerInboundMessage,
  WorkerOutboundMessage,
  WorkerRenderFrame,
} from './workerTypes';

/**
 * Proxy principal sur le thread UI qui héberge un Web Worker de simulation dédié
 * tout en exposant exactement la même API synchrone pour CabCockpit et les renderers.
 * Bascule automatiquement sur un moteur local si Web Worker est indisponible.
 */
export class SimWorkerProxy {
  private worker: Worker | null = null;
  private workerReady = false;
  private fallbackEngine: TramSimulationEngine | null = null;
  private useFallbackOnly = false;
  private disposed = false;

  private stepSeq = 0;
  private inFlightSteps = 0;
  private lastStepSentAtMs = 0;
  private pendingDt = 0;
  private lastLookInputAtMs = 0;
  private lastAudioTimeScale = 1;
  private prevAudioListenerS = 0;
  private prevAudioListenerX = 0;
  private prevAudioInsideTramId: string | null = 'PLAYER';

  // État synchronisé pour CabCockpit, CabViewRenderer et OverheadMapRenderer
  private _status: 'BRIEFING' | 'RUNNING' | 'PAUSED' | 'FINISHED' = 'BRIEFING';
  public get status(): 'BRIEFING' | 'RUNNING' | 'PAUSED' | 'FINISHED' {
    return this._status;
  }
  public set status(nextStatus: 'BRIEFING' | 'RUNNING' | 'PAUSED' | 'FINISHED') {
    this.setSimulationStatus(nextStatus);
  }
  public direction: Direction = 'SOUTHBOUND';
  public lineId: LineId = 'T9';
  public isSingleTrack = false;
  public routeLengthM = 12840;
  public nextStationIndex = 0;
  public tram!: TramState;
  public walk!: PlayerWalkState;
  public weather!: WeatherState;
  public stations: RouteStation[] = [];
  public intersections: import('../types').IntersectionState[] = [];
  public signs: TrackSign[] = [];
  public speedZones: SpeedZone[] = [];
  public segments: TrackSegment[] = [];
  public structures: RailStructureLandmark[] = [];
  public aheadTrams: AheadTram[] = [];
  public oppositeTrams: OppositeTram[] = [];
  public parallelCars: ParallelVehicle[] = [];
  public workZone: WorkZoneState | null = null;
  public terminusSwitch: TerminusSwitchSignal | null = null;
  public originSwitch: TerminusSwitchSignal | null = null;
  public orlyDepotSignal: OrlyDepotSignal | null = null;
  public cabMotion!: CabMotionState;
  public cabLookYaw = 0;
  public cabLookPitch = 0;
  public stormFlashIntensity = 0;
  public orlyPlaneProgress = -1;
  public emergencyVehicleIxId: string | null = null;
  public blockingCarIxId: string | null = null;
  public visibleIncidents: VisibleIncidentScene[] = [];
  public t3aTrams: T3aCrossingTram[] = [];
  public t3aSignalAspect: R17Aspect = 'VERTICAL';
  public pccRegulation!: PccRegulationState;
  public evacuatedEmptyRun = false;
  public playerShortTurnStationId: string | null = null;
  public sandbox!: SandboxSettings;
  public activeRadioIncident: ActiveRadioIncident | null = null;
  public startMinuteOfDay = 480;
  public playerRoutedToOrlyDepot = false;
  public interruptionZoneMinS: number | null = null;
  public interruptionZoneMaxS: number | null = null;
  public lastTrack1DepartSimSec = 0;
  public lastTrack2DepartSimSec = 0;
  public telemetry: { simTimeSec: number; clockTimeSec: number } = { simTimeSec: 0, clockTimeSec: 0 };
  public stationById = new Map<string, RouteStation>();
  public t14MissionCode: T14MissionCode = 'T14-A';
  public t14ExpressMode = false;
  public powerSections: PowerSectionZone[] = [];
  public manualSwitchFaults: ManualSwitchFault[] = [];
  public t14BranchTrams: T14BranchTramState[] = [];
  public esblyHub: EsblyHubSnapshot | null = null;
  public tunnelZones: TunnelZone[] = [];
  public tunnelFactor = 0;
  public activeTunnelLabel: string | null = null;
  public trackSurface: TrackSurfaceKind = 'BETON';
  public tractionEngaging = false;

  private cachedGeometryVersion = -1;
  private cachedHourDecimal = 8;
  private cachedEffectiveHeadwaySec = 360;
  private cachedForwardDest = '';
  private cachedReverseDest = '';
  private cachedPlayerDestInfo: { station: RouteStation; label: string; isShortTurn: boolean } = {
    station: {
      id: 'fallback',
      order: 0,
      name: '',
      city: '',
      s: 0,
      connections: [],
      platformSide: 'RIGHT',
      scenery: 'PARIS_HAUSSMANN',
      scheduledArrivalSec: 0,
      scheduledDepartureSec: 0,
      actualArrivalSec: null,
      actualDepartureSec: null,
      served: false,
      stopErrorM: null,
      dwellSeconds: 12,
      crowdLevel: 'MEDIUM',
      platformPassengers: 0,
      paxPer30Sec: 0,
      paxAccumTimerSec: 0,
      lastServedSimSec: 0,
    },
    label: '',
    isShortTurn: false,
  };
  private cachedPlayerNoPax: string | null = null;
  private cachedAiNoPax: Record<string, string | null> = {};
  private cachedSielMap: Record<string, StationSielInfo> = {};
  private latestSnapshot!: SimulationSnapshot;

  private asEngine(): TramSimulationEngine {
    return this as unknown as TramSimulationEngine;
  }

  private applyGeometry(geo: WorkerGeometryBundle) {
    this.cachedGeometryVersion = geo.geometryVersion;
    this.lineId = geo.lineId;
    this.isSingleTrack = geo.isSingleTrack;
    this.routeLengthM = geo.routeLengthM;
    this.segments = geo.segments;
    this.signs = geo.signs;
    this.speedZones = geo.speedZones;
    this.structures = geo.structures;
  }

  private applyFrame(frame: WorkerRenderFrame) {
    this._status = frame.status;
    this.direction = frame.direction;
    this.lineId = frame.lineId;
    this.isSingleTrack = frame.isSingleTrack;
    this.routeLengthM = frame.routeLengthM;
    this.nextStationIndex = frame.nextStationIndex;

    const keepOptimisticLook = performance.now() - this.lastLookInputAtMs < 95;
    const prevCabYaw = this.cabLookYaw;
    const prevCabPitch = this.cabLookPitch;
    const prevWalkYaw = this.walk?.yaw ?? 0;
    const prevWalkPitch = this.walk?.pitch ?? 0;
    const prevMoveF = this.walk?.moveForward ?? 0;
    const prevMoveS = this.walk?.moveStrafe ?? 0;

    this.tram = frame.tram;
    this.walk = frame.walk;
    if (keepOptimisticLook) {
      this.cabLookYaw = prevCabYaw;
      this.cabLookPitch = prevCabPitch;
      this.walk.yaw = prevWalkYaw;
      this.walk.pitch = prevWalkPitch;
      this.walk.moveForward = prevMoveF;
      this.walk.moveStrafe = prevMoveS;
    } else {
      this.cabLookYaw = frame.cabLookYaw;
      this.cabLookPitch = frame.cabLookPitch;
    }

    this.weather = frame.weather;
    this.stations = frame.stations;
    this.stationById.clear();
    for (let i = 0; i < frame.stations.length; i++) {
      this.stationById.set(frame.stations[i].id, frame.stations[i]);
    }
    this.intersections = frame.intersections;
    this.aheadTrams = frame.aheadTrams;
    this.oppositeTrams = frame.oppositeTrams;
    this.parallelCars = frame.parallelCars;
    this.workZone = frame.workZone;
    this.terminusSwitch = frame.terminusSwitch;
    this.originSwitch = frame.originSwitch;
    this.orlyDepotSignal = frame.orlyDepotSignal;
    this.cabMotion = frame.cabMotion;
    this.stormFlashIntensity = frame.stormFlashIntensity;
    this.orlyPlaneProgress = frame.orlyPlaneProgress;
    this.emergencyVehicleIxId = frame.emergencyVehicleIxId;
    this.blockingCarIxId = frame.blockingCarIxId;
    this.visibleIncidents = frame.visibleIncidents;
    this.t3aTrams = frame.t3aTrams;
    this.t3aSignalAspect = frame.t3aSignalAspect;
    this.pccRegulation = frame.pccRegulation;
    this.evacuatedEmptyRun = frame.evacuatedEmptyRun;
    this.playerShortTurnStationId = frame.playerShortTurnStationId;
    this.sandbox = frame.sandbox;
    this.activeRadioIncident = frame.activeRadioIncident;
    this.startMinuteOfDay = frame.startMinuteOfDay;
    this.playerRoutedToOrlyDepot = frame.playerRoutedToOrlyDepot;
    this.interruptionZoneMinS = frame.interruptionZoneMinS;
    this.interruptionZoneMaxS = frame.interruptionZoneMaxS;
    this.lastTrack1DepartSimSec = frame.lastTrack1DepartSimSec;
    this.lastTrack2DepartSimSec = frame.lastTrack2DepartSimSec;
    this.telemetry.simTimeSec = frame.simTimeSec;
    this.telemetry.clockTimeSec = frame.clockTimeSec;

    this.cachedHourDecimal = frame.currentHourDecimal;
    this.cachedEffectiveHeadwaySec = frame.effectiveHeadwayPhysicalSec;
    this.cachedForwardDest = frame.canonicalForwardDest;
    this.cachedReverseDest = frame.canonicalReverseDest;
    this.cachedPlayerDestInfo = frame.playerDestinationInfo;
    this.cachedPlayerNoPax = frame.playerNoPassengersDisplay;
    this.cachedAiNoPax = frame.aiNoPassengersById;
    for (const [stId, siel] of Object.entries(frame.sielByStationId)) {
      this.cachedSielMap[stId] = siel;
    }
    const missionChanged = this.t14MissionCode !== frame.t14MissionCode;
    this.t14MissionCode = frame.t14MissionCode;
    this.t14ExpressMode = frame.t14ExpressMode;
    this.powerSections = frame.powerSections;
    this.manualSwitchFaults = frame.manualSwitchFaults;
    this.t14BranchTrams = frame.t14BranchTrams;
    this.esblyHub = frame.esblyHub;
    this.tunnelFactor = frame.tunnelFactor ?? 0;
    this.activeTunnelLabel = frame.activeTunnelLabel ?? null;
    this.trackSurface = frame.trackSurface ?? 'BETON';
    this.tractionEngaging = frame.tractionEngaging ?? false;
    if (this.tunnelZones.length === 0 || missionChanged) {
      this.tunnelZones = buildTunnelZonesForLine(this.lineId, this.routeLengthM, this.t14MissionCode, this.direction);
    }
  }

  public startRun(
    direction: Direction,
    weatherMode: WeatherMode,
    startStationIdx = 0,
    startMinuteOfDay = 480,
    realismLevel: RealismLevel = 'REALISTIC',
    opts?: StartRunOptionsPayload
  ) {
    // Création immédiate de la trame initiale synchrone pour un premier rendu sans délai
    const bootstrap = new TramSimulationEngine();
    bootstrap.isWorkerHost = true;
    bootstrap.startRun(direction, weatherMode, startStationIdx, startMinuteOfDay, realismLevel, opts);
    const geo = extractWorkerGeometry(bootstrap, 1);
    const { frame } = extractWorkerRenderFrame(bootstrap, 1, 0, true);
    this.applyGeometry(geo);
    this.applyFrame(frame);
    this.latestSnapshot = bootstrap.getSnapshot();

    if (typeof Worker === 'undefined') {
      bootstrap.isWorkerHost = false;
      this.fallbackEngine = bootstrap;
      this.useFallbackOnly = true;
      return;
    }

    try {
      this.worker = new Worker(new URL('./simWorker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (ev: MessageEvent<WorkerOutboundMessage>) => {
        if (this.disposed) return;
        const msg = ev.data;
        if (msg.type === 'STATE') {
          if (msg.seq !== undefined) {
            this.inFlightSteps = Math.max(0, this.inFlightSteps - 1);
          }
          if (!this.workerReady) {
            this.workerReady = true;
            this.fallbackEngine = null;
          }
          if (msg.geometry) {
            this.applyGeometry(msg.geometry);
          }
          this.applyFrame(msg.frame);
          if (msg.snapshot) {
            const merged = reconcileSnapshot(this.latestSnapshot, msg.snapshot);
            this.latestSnapshot =
              merged.status === this._status ? merged : { ...merged, status: this._status };
          }
          if (msg.audioEvents.length > 0) {
            audioEngine.replayWorkerEvents(msg.audioEvents);
          }
        } else if (msg.type === 'SIEL') {
          this.cachedSielMap[msg.stationId] = msg.info;
        } else if (msg.type === 'ERROR') {
          this.enableLocalFallback();
        }
      };
      this.worker.onerror = () => {
        this.enableLocalFallback();
      };

      this.postToWorker({
        type: 'START_RUN',
        direction,
        weatherMode,
        startStationIdx,
        startMinuteOfDay,
        realismLevel,
        opts,
      });
    } catch {
      bootstrap.isWorkerHost = false;
      this.fallbackEngine = bootstrap;
      this.useFallbackOnly = true;
    }
  }

  private enableLocalFallback() {
    if (this.useFallbackOnly) return;
    this.useFallbackOnly = true;
    this.worker?.terminate();
    this.worker = null;
    if (!this.fallbackEngine) {
      const eng = new TramSimulationEngine();
      eng.startRun(
        this.direction,
        this.weather.mode,
        0,
        this.startMinuteOfDay,
        'REALISTIC',
        { lineId: this.lineId, fastClockEnabled: this.sandbox.fastClockEnabled }
      );
      this.fallbackEngine = eng;
    } else {
      this.fallbackEngine.isWorkerHost = false;
    }
  }

  private postToWorker(msg: WorkerInboundMessage) {
    if (!this.worker || this.useFallbackOnly || this.disposed) return;
    this.worker.postMessage(msg);
  }

  private callRemote(method: string, ...args: unknown[]) {
    if (this.useFallbackOnly && this.fallbackEngine) {
      const fn = (this.fallbackEngine as unknown as Record<string, (...a: unknown[]) => unknown>)[method];
      if (typeof fn === 'function') fn.apply(this.fallbackEngine, args);
      return;
    }
    this.postToWorker({ type: 'CALL', method, args });
  }

  public dispose() {
    this.disposed = true;
    this.worker?.terminate();
    this.worker = null;
    this.cachedSielMap = {};
    this.fallbackEngine?.cleanup();
    this.fallbackEngine = null;
    audioEngine.cleanup();
  }

  public setSimulationStatus(nextStatus: 'BRIEFING' | 'RUNNING' | 'PAUSED' | 'FINISHED') {
    if (this._status === nextStatus && this.latestSnapshot?.status === nextStatus) return;
    this._status = nextStatus;
    if (this.latestSnapshot && this.latestSnapshot.status !== nextStatus) {
      this.latestSnapshot = { ...this.latestSnapshot, status: nextStatus };
    }
    if (this.useFallbackOnly && this.fallbackEngine) {
      this.fallbackEngine.status = nextStatus;
      return;
    }
    this.postToWorker({ type: 'SET_STATUS', status: nextStatus });
  }

  public update(dtRaw: number) {
    if (this.useFallbackOnly && this.fallbackEngine) {
      const isFastScale = this.fallbackEngine.sandbox.timeScale >= 12;
      if (!isFastScale && dtRaw > 0.025) {
        this.fallbackEngine.update(dtRaw * 0.5);
        this.fallbackEngine.update(dtRaw * 0.5);
      } else {
        this.fallbackEngine.update(dtRaw);
      }
      const { frame } = extractWorkerRenderFrame(this.fallbackEngine, 1, 0, false, false);
      this.applyFrame(frame);
      this.latestSnapshot = reconcileSnapshot(this.latestSnapshot, this.fallbackEngine.getSnapshot());
      return;
    }

    if (this.status !== 'RUNNING') {
      this.pendingDt = 0;
      this.syncContinuousAudioNow(false);
      audioEngine.updateContinuous(0, 0, this.tram.s, 0, false, true, this.tram.powered, 0, false, 0);
      return;
    }

    if (this.lastAudioTimeScale !== this.sandbox.timeScale) {
      this.lastAudioTimeScale = this.sandbox.timeScale;
      audioEngine.setTimeScale(this.sandbox.timeScale);
    }

    this.pendingDt = Math.min(0.06, this.pendingDt + dtRaw);
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (this.inFlightSteps >= 1 && this.lastStepSentAtMs > 0 && nowMs - this.lastStepSentAtMs > 1500) {
      this.inFlightSteps = 0;
    }
    if (this.inFlightSteps < 1 && this.pendingDt > 0) {
      const stepDt = this.pendingDt;
      this.pendingDt = 0;
      this.inFlightSteps += 1;
      this.stepSeq += 1;
      this.lastStepSentAtMs = nowMs;
      this.postToWorker({ type: 'STEP', dt: stepDt, seq: this.stepSeq });
    }
    this.syncContinuousAudioNow(false);
  }

  public notifyAppResumed(): void {
    this.inFlightSteps = 0;
    this.pendingDt = 0;
    this.lastStepSentAtMs = 0;
  }

  public getSnapshot(): SimulationSnapshot {
    if (this.useFallbackOnly && this.fallbackEngine) {
      return this.fallbackEngine.getSnapshot();
    }
    if (this.latestSnapshot.status !== this._status) {
      this.latestSnapshot = { ...this.latestSnapshot, status: this._status };
    }
    return this.latestSnapshot;
  }

  // --- Audio continu sur le thread principal ---
  private getAudioListenerPosition(): AudioListenerSpec {
    const playerDoorsOpen = this.tram.doorState !== 'CLOSED';
    if (this.tram.controlMode === 'WALKING') {
      return {
        s: this.walk.s,
        x: this.walk.x,
        yaw: this.walk.yaw,
        insideTramId: this.walk.insideTram ? (this.walk.ridingTramId ?? 'PLAYER') : null,
        insideSaloon: this.walk.insideTram,
        playerTramDoorsOpen: playerDoorsOpen,
      };
    }
    return {
      s: this.tram.s,
      x: this.tram.lateralX,
      yaw: (this.tram.activeCab === 'B' ? Math.PI : 0) + this.cabLookYaw,
      insideTramId: 'PLAYER',
      insideSaloon: false,
      playerTramDoorsOpen: playerDoorsOpen,
    };
  }

  public getAudioTramTracker(): TramAudioTrackerFn {
    const tramLen = this.getTramLengthM();
    return (tramId: string) => {
      if (tramId === 'PLAYER') {
        const cabPos = this.getCabWorldPositions();
        return {
          frontS: Math.max(cabPos.cabAS, cabPos.cabBS),
          rearS: Math.min(cabPos.cabAS, cabPos.cabBS),
          centerX: (cabPos.cabAX + cabPos.cabBX) * 0.5,
          speedMs: Math.abs(this.tram.speedMs),
          doorsOpen: this.tram.doorState !== 'CLOSED',
          doorOpeningMax: Math.max(...this.tram.doorLeftOpenings, ...this.tram.doorRightOpenings),
          sandingActive: this.tram.sandingActive,
          isSliding: this.tram.isSliding,
        };
      }
      const a = this.aheadTrams.find((t) => t.id === tramId);
      if (a) {
        return {
          frontS: a.s,
          rearS: a.s - tramLen,
          centerX: this.getAheadTramCenterX(a, a.s),
          speedMs: Math.abs(a.speedMs),
          doorsOpen: a.doorState !== 'CLOSED',
          doorOpeningMax: a.doorState === 'OPEN' ? 1 : a.doorState === 'CLOSED' ? 0 : 0.5,
          sandingActive: false,
          isSliding: false,
        };
      }
      const o = this.oppositeTrams.find((t) => t.id === tramId);
      if (o) {
        return {
          frontS: o.s + tramLen,
          rearS: o.s,
          centerX: this.getOppositeTramCenterX(o, o.s),
          speedMs: Math.abs(o.speedMs),
          doorsOpen: o.doorState !== 'CLOSED',
          doorOpeningMax: o.doorState === 'OPEN' ? 1 : o.doorState === 'CLOSED' ? 0 : 0.5,
          sandingActive: false,
          isSliding: false,
        };
      }
      return null;
    };
  }

  private getAudioEnvironmentAtListener(listener: AudioListenerSpec) {
    const listenerS = listener.s;
    const listenerX = listener.x;
    const listenerYaw = listener.yaw;
    let nearestStationDistM = 999;
    let nearestStationPan = 0;
    let stationCrowdCount = 0;
    for (let i = 0; i < this.stations.length; i++) {
      const st = this.stations[i];
      const d = Math.abs(st.s - listenerS);
      if (d < nearestStationDistM) {
        nearestStationDistM = d;
        stationCrowdCount = st.platformPassengers ?? 0;
        const platX = st.platformSide === 'LEFT' ? -3.8 : 3.8;
        const dz = st.s - listenerS;
        const dx = platX - listenerX;
        const cosY = Math.cos(listenerYaw);
        const sinY = Math.sin(listenerYaw);
        const rx = dx * cosY - dz * sinY;
        const rz = dz * cosY + dx * sinY;
        nearestStationPan = Math.max(-1, Math.min(1, rx / Math.max(3, Math.hypot(rx, rz))));
      }
    }
    let nearestIxDistM = 999;
    let nearestIxPan = 0;
    for (let i = 0; i < this.intersections.length; i++) {
      const ix = this.intersections[i];
      if (ix.kind !== 'INTERSECTION') continue;
      const d = Math.abs(ix.s - listenerS);
      if (d < nearestIxDistM) {
        nearestIxDistM = d;
        const dz = ix.s - listenerS;
        const dx = -listenerX;
        const cosY = Math.cos(listenerYaw);
        const sinY = Math.sin(listenerYaw);
        const rx = dx * cosY - dz * sinY;
        const rz = dz * cosY + dx * sinY;
        nearestIxPan = Math.max(-1, Math.min(1, rx / Math.max(3, Math.hypot(rx, rz))));
      }
    }
    const ixProximity = nearestIxDistM < 140 ? Math.max(0, 1 - nearestIxDistM / 140) : 0;
    const baseTraffic = this.isSingleTrack ? 0.12 : 0.36;
    const exteriorTrafficFactor = Math.max(0.08, Math.min(1, baseTraffic + ixProximity * 0.64));
    const tunnelFactor = computeTunnelFactor(this.tunnelZones, listenerS, 10);
    const segAtListener = getSceneryAt(this.segments, listenerS);
    const trackSurface = classifyTrackSurface({
      lineId: this.lineId,
      grassTrack: Boolean(segAtListener.grassTrack),
      scenery: segAtListener.scenery,
      inTunnel: tunnelFactor >= 0.45,
    });
    return {
      nearestStationDistM,
      nearestStationPan,
      stationCrowdCount,
      nearestIxDistM,
      nearestIxPan,
      isRuralLine: this.isSingleTrack,
      exteriorTrafficFactor,
      trackSurface,
      tunnelFactor,
    };
  }

  private getTramSpatialAudio(
    frontS: number,
    rearS: number,
    centerX: number,
    maxHearDistM = 95
  ): { gain: number; pan: number } {
    const listener = this.getAudioListenerPosition();
    const minS = Math.min(frontS, rearS);
    const maxS = Math.max(frontS, rearS);
    const clampedS = Math.max(minS, Math.min(maxS, listener.s));
    const dz = clampedS - listener.s;
    const dx = centerX - listener.x;
    const d = Math.hypot(dz, dx);
    if (d >= maxHearDistM) return { gain: 0, pan: 0 };
    const ratio = 1 - d / maxHearDistM;
    const nearSoft = 1 / (1 + (d / Math.max(12, maxHearDistM * 0.28)) * 1.15);
    const gain = Math.max(0, Math.min(1, ratio * ratio * (0.45 + 0.55 * nearSoft)));
    const cosY = Math.cos(listener.yaw);
    const sinY = Math.sin(listener.yaw);
    const rz = dz * cosY + dx * sinY;
    const rx = dx * cosY - dz * sinY;
    const pan = Math.max(-1, Math.min(1, rx / Math.max(2.5, Math.hypot(rx, rz))));
    return { gain, pan };
  }

  private syncContinuousAudioNow(instantCut: boolean) {
    const listenerPos = this.getAudioListenerPosition();
    const tracker = this.getAudioTramTracker();
    const isTeleportJump =
      instantCut ||
      Math.hypot(listenerPos.s - this.prevAudioListenerS, listenerPos.x - this.prevAudioListenerX) > 28 ||
      listenerPos.insideTramId !== this.prevAudioInsideTramId;
    audioEngine.syncSpatialSources(listenerPos, tracker, isTeleportJump);
    this.prevAudioListenerS = listenerPos.s;
    this.prevAudioListenerX = listenerPos.x;
    this.prevAudioInsideTramId = listenerPos.insideTramId;

    if (this.status !== 'RUNNING') return;

    const audioEnv = this.getAudioEnvironmentAtListener(listenerPos);
    if (this.tram.controlMode === 'DRIVING') {
      const smoothCurv = Math.abs(getSmoothCurvatureAt(this.segments, this.tram.s));
      audioEngine.updateContinuous(
        this.tram.speedKmh,
        this.tram.throttleCommand,
        this.tram.s,
        this.weather.rainIntensity,
        this.tram.isSliding,
        false,
        this.tram.powered,
        smoothCurv,
        this.tram.sandingActive,
        this.tram.tractionForceKn,
        {
          passengerCount: this.tram.passengerCount,
          maxPassengers: this.tram.maxPassengers,
          doorsOpen: this.tram.doorState !== 'CLOSED',
          insideSaloon: false,
          walkingOutside: false,
        },
        this.tram.brakeMode === 'REGEN',
        1.0,
        0,
        audioEnv
      );
    } else if (this.walk.insideTram) {
      const ridingId = this.walk.ridingTramId ?? 'PLAYER';
      if (ridingId === 'PLAYER') {
        const smoothCurv = Math.abs(getSmoothCurvatureAt(this.segments, this.tram.s));
        audioEngine.updateContinuous(
          this.tram.speedKmh,
          this.tram.throttleCommand,
          this.tram.s,
          this.weather.rainIntensity,
          this.tram.isSliding,
          false,
          this.tram.powered,
          smoothCurv,
          this.tram.sandingActive,
          this.tram.tractionForceKn,
          {
            passengerCount: this.tram.passengerCount,
            maxPassengers: this.tram.maxPassengers,
            doorsOpen: this.tram.doorState !== 'CLOSED',
            insideSaloon: true,
            walkingOutside: false,
          },
          this.tram.brakeMode === 'REGEN',
          1.0,
          0,
          audioEnv
        );
      } else {
        const aiTram =
          this.aheadTrams.find((a) => a.id === ridingId) ??
          this.oppositeTrams.find((o) => o.id === ridingId);
        if (aiTram) {
          const smoothCurvAi = Math.abs(getSmoothCurvatureAt(this.segments, aiTram.s));
          const aiSpeedKmh = aiTram.speedMs * 3.6;
          const aiThrottle = aiTram.braking ? -0.55 : aiTram.speedMs > 1 ? 0.52 : 0;
          audioEngine.updateContinuous(
            aiSpeedKmh,
            aiThrottle,
            aiTram.s,
            this.weather.rainIntensity,
            false,
            false,
            true,
            smoothCurvAi,
            false,
            aiTram.braking ? -90 : aiTram.speedMs > 0.5 ? 85 : 0,
            {
              passengerCount: aiTram.passengerCount ?? 80,
              maxPassengers: aiTram.maxPassengers ?? 300,
              doorsOpen: aiTram.doorState !== 'CLOSED',
              insideSaloon: true,
              walkingOutside: false,
            },
            aiTram.braking && aiSpeedKmh > 7,
            1.0,
            0,
            audioEnv
          );
        }
      }
    } else {
      const cabPos = this.getCabWorldPositions();
      const playerMidX = (cabPos.cabAX + cabPos.cabBX) * 0.5;
      const tramCandidates: Array<{
        id: string;
        scale: number;
        pan: number;
        speedKmh: number;
        throttle: number;
        s: number;
        frontS: number;
        rearS: number;
        centerX: number;
        sliding: boolean;
        powered: boolean;
        curv: number;
        sanding: boolean;
        forceKn: number;
        pax: number;
        maxPax: number;
        doorsOpen: boolean;
        regen: boolean;
      }> = [];

      if (this.tram.powered || this.tram.speedKmh > 0.2 || this.tram.doorState !== 'CLOSED') {
        const pAudio = this.getTramSpatialAudio(cabPos.cabAS, cabPos.cabBS, playerMidX, 95);
        if (pAudio.gain > 0.005) {
          tramCandidates.push({
            id: 'PLAYER',
            scale: pAudio.gain,
            pan: pAudio.pan,
            speedKmh: this.tram.speedKmh,
            throttle: this.tram.throttleCommand,
            s: this.tram.s,
            frontS: cabPos.cabAS,
            rearS: cabPos.cabBS,
            centerX: playerMidX,
            sliding: this.tram.isSliding,
            powered: this.tram.powered,
            curv: Math.abs(getSmoothCurvatureAt(this.segments, this.tram.s)),
            sanding: this.tram.sandingActive,
            forceKn: this.tram.tractionForceKn,
            pax: this.tram.passengerCount,
            maxPax: this.tram.maxPassengers,
            doorsOpen: this.tram.doorState !== 'CLOSED',
            regen: this.tram.brakeMode === 'REGEN',
          });
        }
      }

      const playerLen = this.getTramLengthM();
      for (let i = 0; i < this.aheadTrams.length; i++) {
        const a = this.aheadTrams[i];
        if (Math.abs(a.s - this.walk.s) > 130) continue;
        const cX = this.getAheadTramCenterX(a, a.s);
        const aAudio = this.getTramSpatialAudio(a.s, a.s - playerLen, cX, 95);
        if (aAudio.gain > 0.005) {
          const spdKmh = a.speedMs * 3.6;
          tramCandidates.push({
            id: a.id,
            scale: aAudio.gain,
            pan: aAudio.pan,
            speedKmh: spdKmh,
            throttle: a.braking ? -0.55 : a.speedMs > 1 ? 0.52 : 0,
            s: a.s,
            frontS: a.s,
            rearS: a.s - playerLen,
            centerX: cX,
            sliding: false,
            powered: true,
            curv: Math.abs(getSmoothCurvatureAt(this.segments, a.s)),
            sanding: false,
            forceKn: a.braking ? -90 : a.speedMs > 0.5 ? 85 : 0,
            pax: a.passengerCount,
            maxPax: a.maxPassengers,
            doorsOpen: a.doorState !== 'CLOSED',
            regen: a.braking && spdKmh > 7,
          });
        }
      }

      for (let i = 0; i < this.oppositeTrams.length; i++) {
        const o = this.oppositeTrams[i];
        if (Math.abs(o.s - this.walk.s) > 130) continue;
        const cX = this.getOppositeTramCenterX(o, o.s);
        const oAudio = this.getTramSpatialAudio(o.s + playerLen, o.s, cX, 95);
        if (oAudio.gain > 0.005) {
          const spdKmh = o.speedMs * 3.6;
          tramCandidates.push({
            id: o.id,
            scale: oAudio.gain,
            pan: oAudio.pan,
            speedKmh: spdKmh,
            throttle: o.braking ? -0.55 : o.speedMs > 1 ? 0.52 : 0,
            s: o.s,
            frontS: o.s + playerLen,
            rearS: o.s,
            centerX: cX,
            sliding: false,
            powered: true,
            curv: Math.abs(getSmoothCurvatureAt(this.segments, o.s)),
            sanding: false,
            forceKn: o.braking ? -90 : o.speedMs > 0.5 ? 85 : 0,
            pax: o.passengerCount ?? 80,
            maxPax: o.maxPassengers ?? 300,
            doorsOpen: o.doorState !== 'CLOSED',
            regen: o.braking && spdKmh > 7,
          });
        }
      }

      tramCandidates.sort((a, b) => b.scale - a.scale);
      const dominant = tramCandidates[0];
      if (!dominant || dominant.scale <= 0.01) {
        audioEngine.updateContinuous(
          0,
          0,
          this.walk.s,
          this.weather.rainIntensity,
          false,
          false,
          false,
          0,
          false,
          0,
          { passengerCount: 0, maxPassengers: 300, doorsOpen: false, insideSaloon: false, walkingOutside: true },
          false,
          0,
          0,
          audioEnv,
          []
        );
      } else {
        const extraTrams: ContinuousAiTramAudioSpec[] = tramCandidates.slice(1, 3).map((c) => ({
          id: c.id,
          frontS: c.frontS,
          rearS: c.rearS,
          centerX: c.centerX,
          speedKmh: c.speedKmh,
          braking: c.throttle < 0,
          throttle: c.throttle,
          doorsOpen: c.doorsOpen,
        }));
        audioEngine.updateContinuous(
          dominant.speedKmh,
          dominant.throttle,
          dominant.s,
          this.weather.rainIntensity,
          dominant.sliding,
          false,
          dominant.powered,
          dominant.curv,
          dominant.sanding,
          dominant.forceKn,
          {
            passengerCount: dominant.pax,
            maxPassengers: dominant.maxPax,
            doorsOpen: dominant.doorsOpen,
            insideSaloon: false,
            walkingOutside: true,
          },
          dominant.regen,
          dominant.scale,
          dominant.pan,
          audioEnv,
          extraTrams
        );
      }
    }
  }

  // --- Méthodes de requête géométrique / topologique en lecture seule ---
  public getTramLengthM(): number {
    return getLineConfig(this.lineId).tramLengthM;
  }
  public getDoorCount(): number {
    return this.lineId === 'T14' ? 4 : 6;
  }
  public getDoorCentersFromCabB(): number[] {
    return this.lineId === 'T14'
      ? [5.4, 15.8, 26.2, 36.6]
      : [8.5, 14.5, 20.0, 25.0, 30.5, 36.5];
  }
  public getOppTrackOffsetAt(worldS: number): number {
    return getOppositeTrackCenterOffsetForLine(this.lineId, this.stations, worldS);
  }
  public getEffectiveHeadwayPhysicalSec(): number {
    return this.cachedEffectiveHeadwaySec;
  }
  public getCurrentHourDecimal(): number {
    return this.cachedHourDecimal;
  }
  public getCanonicalForwardDest(): string {
    return this.cachedForwardDest;
  }
  public getCanonicalReverseDest(): string {
    return this.cachedReverseDest;
  }
  public getPlayerDestinationInfo(): { station: RouteStation; label: string; isShortTurn: boolean } {
    return this.cachedPlayerDestInfo;
  }
  public getPlayerNoPassengersDisplay(): string | null {
    return this.cachedPlayerNoPax;
  }
  public getAiNoPassengersDisplay(ai: AheadTram | OppositeTram): string | null {
    return this.cachedAiNoPax[ai.id] ?? null;
  }
  public getStationSielInfo(stationId: string): StationSielInfo {
    const cached = this.cachedSielMap[stationId];
    if (cached) return cached;
    if (this.useFallbackOnly && this.fallbackEngine) {
      return this.fallbackEngine.getStationSielInfo(stationId);
    }
    this.postToWorker({ type: 'GET_SIEL', stationId });
    return {
      lineId: this.lineId,
      stationId,
      stationName: this.stationById.get(stationId)?.name ?? '',
      clockLabel: '--:--',
      lineDisruptionMessage: null,
      dir1Label: this.cachedForwardDest,
      dir1Arrivals: [],
      dir2Label: this.cachedReverseDest,
      dir2Arrivals: [],
      combinedArrivals: [],
      interruptedZone: false,
      endOfService: false,
      endOfServiceMessage: null,
    };
  }

  public isTrafficInterruptedAt(s: number): boolean {
    if (this.pccRegulation.mode !== 'TRAFFIC_INTERRUPTED') return false;
    if (this.interruptionZoneMinS !== null && this.interruptionZoneMaxS !== null) {
      return s >= this.interruptionZoneMinS && s <= this.interruptionZoneMaxS;
    }
    return true;
  }

  public getLineTerminusStation(): RouteStation {
    return getLineTerminusStationImpl(this.asEngine());
  }
  public getLineTerminusS(): number {
    return getLineTerminusSImpl(this.asEngine());
  }
  public getActiveTerminusStation(): RouteStation {
    return getActiveTerminusStationImpl(this.asEngine());
  }
  public getActiveTerminusS(): number {
    return getActiveTerminusSImpl(this.asEngine());
  }
  public getCabWorldPositions() {
    return getCabWorldPositionsImpl(this.asEngine());
  }
  public getPlatformSideForActiveCab(station: RouteStation): DoorSide {
    return getPlatformSideForActiveCabImpl(this.asEngine(), station);
  }
  public getTramCenterXAtWorldS(worldS: number): number {
    return getTramCenterXAtWorldSImpl(this.asEngine(), worldS);
  }
  public getAheadTramCenterX(ahead: AheadTram, worldS: number): number {
    return getAheadTramCenterXImpl(this.asEngine(), ahead, worldS);
  }
  public getOppositeTramCenterX(opp: OppositeTram, worldS: number): number {
    return getOppositeTramCenterXImpl(this.asEngine(), opp, worldS);
  }
  public isT14SingleTrackSectionOccupied(section: 'NORTH' | 'SOUTH', forTramId: string): boolean {
    return isT14SingleTrackSectionOccupiedImpl(this.asEngine(), section, forTramId);
  }
  public isTrack1OriginDepartureClear(excludeTramId?: string): boolean {
    return isTrack1OriginDepartureClearImpl(this.asEngine(), excludeTramId);
  }
  public isOriginTiroirBranchOccupied(branch: 1 | 2, excludeTramId?: string): boolean {
    return isOriginTiroirBranchOccupiedImpl(this.asEngine(), branch, excludeTramId);
  }
  public isOriginTiroirSlot1Occupied(excludeTramId?: string): boolean {
    return isOriginTiroirSlot1OccupiedImpl(this.asEngine(), excludeTramId);
  }
  public isOriginTiroirSlot2Occupied(excludeTramId?: string): boolean {
    return isOriginTiroirSlot2OccupiedImpl(this.asEngine(), excludeTramId);
  }
  public isOriginThroatBusy(excludeTramId?: string): boolean {
    return isOriginThroatBusyImpl(this.asEngine(), excludeTramId);
  }
  public isTerminusTiroirBranchOccupied(branch: 1 | 2, termS: number, excludeTramId?: string): boolean {
    return isTerminusTiroirBranchOccupiedImpl(this.asEngine(), branch, termS, excludeTramId);
  }
  public getTerminusTiroirOccupant(termS: number, branch: 1 | 2) {
    return getTerminusTiroirOccupantImpl(this.asEngine(), termS, branch);
  }
  public getOriginTiroirOccupant(branch: 1 | 2) {
    return getOriginTiroirOccupantImpl(this.asEngine(), branch);
  }
  public isTerminusTiroirSlot1Occupied(termS: number, excludeTramId?: string): boolean {
    return isTerminusTiroirSlot1OccupiedImpl(this.asEngine(), termS, excludeTramId);
  }
  public isTerminusTiroirSlot2Occupied(termS: number, excludeTramId?: string): boolean {
    return isTerminusTiroirSlot2OccupiedImpl(this.asEngine(), termS, excludeTramId);
  }
  public isTerminusThroatBusy(termS: number, excludeTramId?: string): boolean {
    return isTerminusThroatBusyImpl(this.asEngine(), termS, excludeTramId);
  }
  public isOriginTiroirClear(excludeTramId?: string): boolean {
    return isOriginTiroirClearImpl(this.asEngine(), excludeTramId);
  }
  public isOriginCompletelyEmpty(excludeTramId?: string): boolean {
    return isOriginCompletelyEmptyImpl(this.asEngine(), excludeTramId);
  }
  public isOriginTiroirEntryOpen(excludeTramId = 'PLAYER'): boolean {
    return isOriginTiroirEntryOpenImpl(this.asEngine(), excludeTramId);
  }
  public isCrossoverDiagonalBusy(sCenter: number, excludeTramId?: string): boolean {
    return isCrossoverDiagonalBusyImpl(this.asEngine(), sCenter, excludeTramId);
  }
  public isTrack1ProvisionalTurnClear(tpS: number, excludeTramId?: string): boolean {
    return isTrack1ProvisionalTurnClearImpl(this.asEngine(), tpS, excludeTramId);
  }
  public isTrack2TerminusDepartureClear(termS: number, excludeTramId?: string): boolean {
    return isTrack2TerminusDepartureClearImpl(this.asEngine(), termS, excludeTramId);
  }
  public getCrossoverSignals(): CrossoverSignalInfo[] {
    return getCrossoverSignalsImpl(this.asEngine());
  }
  public isTerminusTiroirClear(termS: number, excludeTramId?: string): boolean {
    return isTerminusTiroirClearImpl(this.asEngine(), termS, excludeTramId);
  }
  public isTerminusCompletelyEmpty(termS: number, excludeTramId?: string): boolean {
    return isTerminusCompletelyEmptyImpl(this.asEngine(), termS, excludeTramId);
  }
  public canTakeOrlyDiagonalTurnout(
    forDirection: 'TRACK1_FROM_ORIGIN' | 'TRACK2_FROM_TERMINUS',
    termS: number,
    estArrSec: number,
    estDepSec: number,
    excludeTramId?: string
  ): boolean {
    return canTakeOrlyDiagonalTurnoutImpl(this.asEngine(), forDirection, termS, estArrSec, estDepSec, excludeTramId);
  }
  public shouldUseTerminusFastDiagonal(
    forDirection: 'TRACK1_FROM_ORIGIN' | 'TRACK2_FROM_TERMINUS',
    termS: number,
    estArrSec: number,
    excludeTramId?: string,
    retiringToDepot = false
  ): boolean {
    return shouldUseTerminusFastDiagonalImpl(this.asEngine(), forDirection, termS, estArrSec, excludeTramId, retiringToDepot);
  }
  public hasOrlyDepotLeadBusy(): boolean {
    return hasOrlyDepotLeadBusyImpl(this.asEngine());
  }
  public isTerminusTiroirEntryOpen(termS: number, excludeTramId = 'PLAYER'): boolean {
    return isTerminusTiroirEntryOpenImpl(this.asEngine(), termS, excludeTramId);
  }
  public getTerminusTiroirEntryAspect(termS: number, excludeTramId = 'PLAYER'): TerminusSwitchAspect {
    return getTerminusTiroirEntryAspectImpl(this.asEngine(), termS, excludeTramId);
  }
  public getOriginTiroirEntryAspect(excludeTramId = 'PLAYER'): TerminusSwitchAspect {
    return getOriginTiroirEntryAspectImpl(this.asEngine(), excludeTramId);
  }
  public hasTerminusArrivalBlockage(termS: number, excludeTramId?: string) {
    return hasTerminusArrivalBlockageImpl(this.asEngine(), termS, excludeTramId);
  }
  public hasOriginArrivalBlockage(excludeTramId?: string) {
    return hasOriginArrivalBlockageImpl(this.asEngine(), excludeTramId);
  }
  public isTerminusTiroirBranchExitOpen(termS: number, branch: 1 | 2, excludeTramId = 'PLAYER'): boolean {
    return isTerminusTiroirBranchExitOpenImpl(this.asEngine(), termS, branch, excludeTramId);
  }
  public isOriginTiroirBranchExitOpen(branch: 1 | 2, excludeTramId = 'PLAYER'): boolean {
    return isOriginTiroirBranchExitOpenImpl(this.asEngine(), branch, excludeTramId);
  }

  // --- Commandes envoyées au Web Worker ---
  public setWeatherMode(mode: WeatherMode) { this.callRemote('setWeatherMode', mode); }
  public setThrottleCommand(cmd: number) { this.callRemote('setThrottleCommand', cmd); }
  public stepNotch(delta: number) { this.callRemote('stepNotch', delta); }
  public triggerEmergencyBrake(reason?: string) { this.callRemote('triggerEmergencyBrake', reason); }
  public releaseEmergencyBrake() { this.callRemote('releaseEmergencyBrake'); }
  public acknowledgeVacma() { this.callRemote('acknowledgeVacma'); }
  public callPcc(fromAutopilot = false) { this.callRemote('callPcc', fromAutopilot); }
  public playCustomAnnouncement(presetId: string) { this.callRemote('playCustomAnnouncement', presetId); }
  public requestSignalPriorityFromPcc() { this.callRemote('requestSignalPriorityFromPcc'); }
  public reportCrowdToPcc() { this.callRemote('reportCrowdToPcc'); }
  public acknowledgePccHold() { this.callRemote('acknowledgePccHold'); }
  public dismissSaeivPaceNotice() { this.callRemote('dismissSaeivPaceNotice'); }
  public resolveRadioIncident(optionId: string, fromAutopilot = false) { this.callRemote('resolveRadioIncident', optionId, fromAutopilot); }
  public setDoorOpenMode(mode: DoorOpenMode) { this.callRemote('setDoorOpenMode', mode); }
  public toggleDoorOpenMode() { this.callRemote('toggleDoorOpenMode'); }
  public setDoorAutoCloseEnabled(enabled: boolean) { this.callRemote('setDoorAutoCloseEnabled', enabled); }
  public toggleDoorAutoClose() { this.callRemote('toggleDoorAutoClose'); }
  public pressPassengerDoorButton(side?: DoorSide, specificDoorIdx?: number) { this.callRemote('pressPassengerDoorButton', side, specificDoorIdx); }
  public lockDoors() { this.callRemote('lockDoors'); }
  public pressDoorSide(side: DoorSide) { this.callRemote('pressDoorSide', side); }
  public forceOpenSideDoors(preferredSide?: DoorSide) { this.callRemote('forceOpenSideDoors', preferredSide); }
  public forceOpenAllDoors() { this.callRemote('forceOpenAllDoors'); }
  public forceCloseDoors(fromAutopilot = false) { this.callRemote('forceCloseDoors', fromAutopilot); }
  public toggleDoors(requestedSide?: DoorSide, fromAutopilot = false) { this.callRemote('toggleDoors', requestedSide, fromAutopilot); }
  public toggleSingleCabDoor(side: DoorSide) { this.callRemote('toggleSingleCabDoor', side); }
  public powerOffTram() { this.callRemote('powerOffTram'); }
  public powerOnTram() { this.callRemote('powerOnTram'); }
  public standUpFromSeat() { this.callRemote('standUpFromSeat'); }
  public sitBackInCab(targetCab?: 'A' | 'B') { this.callRemote('sitBackInCab', targetCab); }
  public exitDriverSeat() { this.callRemote('exitDriverSeat'); }
  public toggleSitWalk() { this.callRemote('toggleSitWalk'); }
  public setWalkInput(moveForward: number, moveStrafe: number) {
    this.lastLookInputAtMs = performance.now();
    this.walk.moveForward = Math.max(-1, Math.min(1, moveForward));
    this.walk.moveStrafe = Math.max(-1, Math.min(1, moveStrafe));
    this.callRemote('setWalkInput', moveForward, moveStrafe);
  }
  public adjustWalkLook(deltaYaw: number, deltaPitch = 0) {
    this.lastLookInputAtMs = performance.now();
    this.walk.yaw += deltaYaw;
    this.walk.pitch = Math.max(-0.85, Math.min(0.85, this.walk.pitch + deltaPitch));
    this.callRemote('adjustWalkLook', deltaYaw, deltaPitch);
  }
  public adjustCabLook(deltaYaw: number, deltaPitch = 0) {
    this.lastLookInputAtMs = performance.now();
    this.cabLookYaw = Math.max(-0.78, Math.min(0.78, this.cabLookYaw + deltaYaw));
    this.cabLookPitch = Math.max(-0.38, Math.min(0.34, this.cabLookPitch + deltaPitch));
    this.callRemote('adjustCabLook', deltaYaw, deltaPitch);
  }
  public resetCabLook() {
    this.lastLookInputAtMs = performance.now();
    this.cabLookYaw = 0;
    this.cabLookPitch = 0;
    this.callRemote('resetCabLook');
  }
  public recenterWalkLookTowardTarget() {
    this.lastLookInputAtMs = performance.now();
    this.callRemote('recenterWalkLookTowardTarget');
  }
  public interactWalk() { this.callRemote('interactWalk'); }
  public toggleCabBulkheadDoor(cab?: 'A' | 'B') {
    this.callRemote('toggleCabBulkheadDoor', cab ?? this.tram.activeCab);
  }
  public turnWalk180() {
    this.adjustWalkLook(Math.PI, 0);
  }
  public finishMissionNow() { this.callRemote('finishMissionNow'); }
  public toggleSanding() { this.callRemote('toggleSanding'); }
  public cycleWipers() { this.callRemote('cycleWipers'); }
  public toggleHeadlights() { this.callRemote('toggleHeadlights'); }
  public ringGong() { this.callRemote('ringGong'); }
  public soundHorn(fromAutopilot = false) { this.callRemote('soundHorn', fromAutopilot); }
  public manualNextStopAnnouncement() { this.callRemote('manualNextStopAnnouncement'); }
  public startAccidentEvacuation() { this.callRemote('startAccidentEvacuation'); }
  public chooseAccidentRemoval(mode: 'HLP_DEPOT' | 'TOW_DEPOT' | 'SIDING_CLEAR') { this.callRemote('chooseAccidentRemoval', mode); }
  public cancelAccidentHlpMode() { this.callRemote('cancelAccidentHlpMode'); }
  public completeAccidentClearance() { this.callRemote('completeAccidentClearance'); }
  public setPlayerServiceMode(mode: PlayerServiceMode) {
    this.tram.serviceMode = mode;
    this.callRemote('setPlayerServiceMode', mode);
  }
  public callPccForCollision() { this.callRemote('callPccForCollision'); }
  public announceCollision() { this.callRemote('announceCollision'); }
  public cut750vForCollision() { this.callRemote('cut750vForCollision'); }
  public completeCollisionInspection() { this.callRemote('completeCollisionInspection'); }
  public finishCollisionMission() { this.callRemote('finishCollisionMission'); }
  public togglePccAutoRegulation(enabled?: boolean) { this.callRemote('togglePccAutoRegulation', enabled); }
  public setSandboxSettings(partial: Partial<SandboxSettings>) { this.callRemote('setSandboxSettings', partial); }
  public setHeadwayOverride(headwayMin: number | null) { this.callRemote('setHeadwayOverride', headwayMin); }
  public setSandboxTimeScale(scale: 1 | 2 | 4 | 6 | 8 | 12 | 16 | 20) { this.callRemote('setSandboxTimeScale', scale); }
  public setTimeOfDayMinute(minute: number) { this.callRemote('setTimeOfDayMinute', minute); }
  public setPlayerRole(role: PlayerRole) { this.callRemote('setPlayerRole', role); }
  public teleportTramToStation(stationIndex: number) { this.callRemote('teleportTramToStation', stationIndex); }
  public teleportWalkToStation(stationIndex: number) { this.callRemote('teleportWalkToStation', stationIndex); }
  public switchActiveCabFree(targetCab: 'A' | 'B') { this.callRemote('switchActiveCabFree', targetCab); }
  public spawnExtraAiTram(kind: 'BEHIND' | 'OPPOSITE') { this.callRemote('spawnExtraAiTram', kind); }
  public spawnSandboxIncident(kind: BackgroundIncidentKind) { this.callRemote('spawnSandboxIncident', kind); }
  public clearAllSandboxIncidents() { this.callRemote('clearAllSandboxIncidents'); }
  public pccManualDispatchOrly() { this.callRemote('pccManualDispatchOrly'); }
  public pccManualSetProvisionalTerminus(stationId: string | null) { this.callRemote('pccManualSetProvisionalTerminus', stationId); }
  public pccManualForceEqualize() { this.callRemote('pccManualForceEqualize'); }
  public pccManualHoldOrReleaseTram(tramId: string, action: 'HOLD_60' | 'RELEASE') { this.callRemote('pccManualHoldOrReleaseTram', tramId, action); }
  public pccManualSendToOrlyDepot(tramId: string) { this.callRemote('pccManualSendToOrlyDepot', tramId); }
  public pccManualSetTramPace(tramId: string, mode: 'CATCHUP' | 'SLOW' | 'NORMAL') { this.callRemote('pccManualSetTramPace', tramId, mode); }
  public pccDebugTramAction(tramId: string, action: PccTramDebugAction) { this.callRemote('pccDebugTramAction', tramId, action); }
  public pccDebugResetAllSignals() { this.callRemote('pccDebugResetAllSignals'); }
  public pccDebugRecalculateAllSchedules() { this.callRemote('pccDebugRecalculateAllSchedules'); }
  public pccManualSkipNextStop(tramId: string) { this.callRemote('pccManualSkipNextStop', tramId); }
  public pccManualSetTramProvisionalTerminus(tramId: string, stationId: string | null) { this.callRemote('pccManualSetTramProvisionalTerminus', tramId, stationId); }
  public pccManualToggleLocalInterruption() { this.callRemote('pccManualToggleLocalInterruption'); }
  public pccToggleStationSectionInterruption(stationId: string) { this.callRemote('pccToggleStationSectionInterruption', stationId); }
  public pccSetStationClosed(stationId: string, closed?: boolean) { this.callRemote('pccSetStationClosed', stationId, closed); }
  public pccStationHoldAction(stationId: string, action: 'HOLD_60' | 'RELEASE') { this.callRemote('pccStationHoldAction', stationId, action); }
  public pccStationSignalControl(stationId: string, mode: 'AUTO' | 'FORCE_OPEN' | 'HOLD_RED') { this.callRemote('pccStationSignalControl', stationId, mode); }
  public pccStationCrowdAction(
    stationId: string,
    action: 'EVACUATE' | 'SURGE',
    direction: 'DIR1' | 'DIR2' | 'BOTH' = 'BOTH'
  ) {
    this.callRemote('pccStationCrowdAction', stationId, action, direction);
  }
  public pccStationAnnouncement(stationId: string, preset: 'DELAY' | 'EVAC' | 'PICKPOCKET' | 'DISRUPT') { this.callRemote('pccStationAnnouncement', stationId, preset); }
  public pccStationIncidentAction(stationId: string, kind: 'CLEAR' | 'BAG' | 'PAX' | 'SIGNAL') { this.callRemote('pccStationIncidentAction', stationId, kind); }
  public pccTramExtraAction(tramId: string, action: 'DOORS_OPEN' | 'DOORS_CLOSE' | 'EMERGENCY_BRAKE' | 'CLEAR_INCIDENT') { this.callRemote('pccTramExtraAction', tramId, action); }
  public pccManualToggleTrafficInterruption() { this.callRemote('pccManualToggleTrafficInterruption'); }
  public pccManualClearDisruptions() { this.callRemote('pccManualClearDisruptions'); }
  public toggleHighBeams() { this.callRemote('toggleHighBeams'); }
  public setT14Mission(code: T14MissionCode, expressMode = false) {
    this.callRemote('setT14Mission', code, expressMode);
  }
  public toggleVoltageMode() { this.callRemote('toggleVoltageMode'); }
  public resetCircuitBreaker() { this.callRemote('resetCircuitBreaker'); }
  public toggleDefogger() { this.callRemote('toggleDefogger'); }
  public togglePmrRamp() { this.callRemote('togglePmrRamp'); }
  public setCruiseControlKmh(limitKmh: number | null) {
    this.callRemote('setCruiseControlKmh', limitKmh);
  }
  public setReverserPosition(pos: 'AV' | 'N' | 'AR') {
    this.callRemote('setReverserPosition', pos);
  }
  public setCabLightLevel(level: 0 | 1 | 2) {
    this.callRemote('setCabLightLevel', level);
  }
  public cycleCabLight() {
    this.callRemote('cycleCabLight');
  }
  public setSaloonLightLevel(level: 0 | 1 | 2) {
    this.callRemote('setSaloonLightLevel', level);
  }
  public cycleSaloonLight() {
    this.callRemote('cycleSaloonLight');
  }
  public setHvacMode(mode: 'OFF' | 'AC' | 'VENT' | 'HEAT') {
    this.callRemote('setHvacMode', mode);
  }
  public cycleHvacMode() {
    this.callRemote('cycleHvacMode');
  }
  public triggerWasherPulse() {
    this.callRemote('triggerWasherPulse');
  }
  public triggerManualSwitchFault(switchId?: string) {
    this.callRemote('triggerManualSwitchFault', switchId);
  }
  public throwManualSwitch(switchId: string) {
    this.callRemote('throwManualSwitch', switchId);
  }
}
