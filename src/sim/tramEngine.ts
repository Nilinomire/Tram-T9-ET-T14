import {
  audioEngine,
  AudioListenerSpec,
  AudioSourceSpec,
  ContinuousAiTramAudioSpec,
  SpeechSourceSpec,
  TramAudioTrackerFn,
} from './audioEngine';
import {
  buildRouteForLine,
  getHeadwayMinutesAtHourForLine,
  getLineConfig,
  getOppositeTrackCenterOffsetForLine,
} from './lineRegistry';
import {
  PROVISIONAL_CROSSOVER_STATION_IDS,
  ROUNDABOUT_CENTER_X,
  ROUNDABOUT_JOIN_ALPHA,
  RoundaboutRampSample,
  buildRouteData,
  evaluateDiagonalTurnoutX,
  evaluateOriginDiagonalTurnoutX,
  evaluateOriginTiroirBranchX,
  evaluateOriginTiroirCrossoverX,
  evaluateOrlyDepotBranchX,
  evaluateRoundaboutRampPoint,
  evaluateTerminusTiroirBranchX,
  evaluateTiroirCrossoverX,
  getHeadwayMinutesAtHour,
  getOppositeTrackCenterOffsetAt,
  getRoundaboutLaneRadius,
  getSceneryAt,
  getScheduledPositionAtTime,
  getScheduledTimeAtPosition,
  getSmoothGradePerMilleAt,
  getSpeedLimitAt,
} from './t9LineData';
import {
  ActiveRadioIncident,
  ActiveWeather,
  AheadTram,
  AnnouncementBanner,
  BackgroundIncidentKind,
  CabMotionState,
  CrossoverSignalInfo,
  Direction,
  DoorOpenMode,
  DoorSide,
  DoorState,
  InfractionToast,
  InteractActionInfo,
  IntersectionState,
  LineId,
  OppositeTram,
  OrlyDepotSignal,
  ParallelVehicle,
  PccDecisionCategory,
  PccDecisionLogEntry,
  PccMessageBanner,
  PccRegulationState,
  PccTramDebugAction,
  PlayerRole,
  PlayerWalkState,
  R17Aspect,
  RailStructureLandmark,
  RealismLevel,
  RegulationPaceMode,
  RoadVehicle,
  RouteStation,
  SaeivPaceNotice,
  SandboxSettings,
  SimulationSnapshot,
  SpeedZone,
  StationArrivalEntry,
  StationSielInfo,
  StationTelemetrySample,
  T3aCrossingTram,
  TelemetrySample,
  TelemetryStats,
  TerminusSwitchAspect,
  TerminusSwitchSignal,
  TrackSegment,
  TrackSign,
  TrafficInterruptionElement,
  TramState,
  VisibleIncidentScene,
  WeatherMode,
  WeatherState,
  WorkZoneState,
} from './types';

const GRAVITY = 9.81;
const EMPTY_MASS_KG = 56000;
const TRAM_LENGTH_M = 45;
const MAX_TRACTION_N = 92000;
const MAX_SERVICE_BRAKE_N = 108000;
const MAX_EMERGENCY_BRAKE_N = 185000;
const CAR_COLORS = ['#E2E8F0', '#334155', '#1D4ED8', '#DC2626', '#475569', '#0D9488', '#D97706'];

const WEATHER_PROFILES: Record<
  ActiveWeather,
  { mu: number; vis: number; rain: number; fog: number; frost: number }
> = {
  DRY: { mu: 0.25, vis: 950, rain: 0, fog: 0, frost: 0 },
  LIGHT_RAIN: { mu: 0.14, vis: 520, rain: 0.45, fog: 0.15, frost: 0 },
  STORM: { mu: 0.095, vis: 260, rain: 1.0, fog: 0.32, frost: 0 },
  FOG: { mu: 0.16, vis: 130, rain: 0.05, fog: 0.88, frost: 0.1 },
  ICE: { mu: 0.06, vis: 440, rain: 0.12, fog: 0.25, frost: 0.9 },
};

const DYNAMIC_SEQUENCE: ActiveWeather[] = ['DRY', 'LIGHT_RAIN', 'STORM', 'FOG', 'LIGHT_RAIN', 'ICE', 'DRY'];

export class TramSimulationEngine {
  public status: 'BRIEFING' | 'RUNNING' | 'PAUSED' | 'FINISHED' = 'BRIEFING';
  public direction: Direction = 'SOUTHBOUND';
  public realismLevel: RealismLevel = 'REALISTIC';
  public playerRole: PlayerRole = 'DRIVER';
  public sandbox: SandboxSettings = {
    enabled: true,
    timeScale: 1,
    headwayOverrideMin: null,
    vacmaEnabled: true,
    autoIncidentsEnabled: true,
    unlimitedMode: true,
    aiPlayerTramAutopilot: false,
    passengerDemandMultiplier: 1,
    aiDrivingStyle: 'NORMAL',
    signalPriorityMode: 'NORMAL',
    incidentFrequency: 'NORMAL',
    stationVoiceEnabled: true,
    minStationDwellSec: 15,
    fastClockEnabled: false,
  };
  public lineId: LineId = 'T9';
  public isSingleTrack = false;
  public structures: RailStructureLandmark[] = [];
  public routeLengthM = 12840;
  public stations: RouteStation[] = [];
  public intersections: IntersectionState[] = [];
  public signs: TrackSign[] = [];
  public speedZones: SpeedZone[] = [];
  public segments: TrackSegment[] = [];
  public terminusSwitch: TerminusSwitchSignal | null = null;
  public originSwitch: TerminusSwitchSignal | null = null;
  public orlyDepotSignal: OrlyDepotSignal | null = null;
  public nextStationIndex = 0;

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

  public getMaxPassengers(): number {
    return this.lineId === 'T14' ? 240 : 300;
  }

  public getOppTrackOffsetAt(worldS: number): number {
    return getOppositeTrackCenterOffsetForLine(this.lineId, this.stations, worldS);
  }

  public isT14SingleTrackSectionOccupied(section: 'NORTH' | 'SOUTH', forTramId: string): boolean {
    if (!this.isSingleTrack) return false;
    const cS = this.stationById.get('couilly-saint-germain-quincy')?.s ?? 4300;
    const minS = section === 'NORTH' ? 18 : cS + 95;
    const maxS = section === 'NORTH' ? cS - 95 : this.routeLengthM - 18;
    const tramLen = this.getTramLengthM();
    const cabPos = this.getCabWorldPositions();
    if (forTramId !== 'PLAYER') {
      const pMin = Math.min(cabPos.cabAS, cabPos.cabBS);
      const pMax = Math.max(cabPos.cabAS, cabPos.cabBS);
      if (pMax >= minS && pMin <= maxS) return true;
    }
    for (let i = 0; i < this.aheadTrams.length; i++) {
      const a = this.aheadTrams[i];
      if (a.id === forTramId) continue;
      if (a.s >= minS && a.s - tramLen <= maxS) return true;
    }
    for (let j = 0; j < this.oppositeTrams.length; j++) {
      const o = this.oppositeTrams[j];
      if (o.id === forTramId) continue;
      if (o.s + tramLen >= minS && o.s <= maxS) return true;
    }
    return false;
  }

  public tram: TramState;
  public walk: PlayerWalkState;
  public oppositeTrams: OppositeTram[] = [];
  public aheadTrams: AheadTram[] = [];
  public parallelCars: ParallelVehicle[] = [];
  public workZone: WorkZoneState | null = null;
  public weather: WeatherState;
  public telemetry: TelemetryStats;

  public cabMotion: CabMotionState = {
    pitchOffsetPx: 0,
    rollRad: 0,
    bounceY: 0,
    yawOffsetRad: 0,
    cabSwayX: 0,
    cabSwayY: 0,
    shakeIntensity: 0,
  };
  public stormFlashIntensity = 0;
  public orlyPlaneProgress = -1;
  public emergencyVehicleIxId: string | null = null;
  public blockingCarIxId: string | null = null;
  public openSignalStrandedIxId: string | null = null;
  public cabLookYaw = 0;
  public cabLookPitch = 0;

  public pccRegulation: PccRegulationState = {
    mode: 'NORMAL',
    reason: null,
    provisionalTerminusId: null,
    provisionalTerminusName: null,
    provisionalTerminusS: null,
    interruptionRemainingSec: 0,
    interruptionHoldSignalId: null,
    interruptionElements: [],
    disruptionAnnouncedCount: 0,
    holdUntilNotice: false,
    holdReason: null,
    holdRemainingSec: 0,
  };

  private prevAudioListenerS = 0;
  private prevAudioListenerX = 0;
  private prevAudioInsideTramId: string | null = 'PLAYER';

  private pitchVel = 0;
  private rollVel = 0;
  private bounceVel = 0;
  private yawVel = 0;
  private lastCamJointS = 0;
  private prevEffGradePerMille = 0;
  private vacmaBeepCooldown = 0;
  private emergencyVehicleTimer = 0;
  private blockingCarTimer = 0;
  private openSignalStrandedHonks = 0;
  private openSignalStrandedCooldownSec = 160;
  private strandedCheckRolledIds = new Set<string>();
  private stationDoorFailCount = 0;
  private doorOpenDurationAtStopSec = 0;
  private pendingLockOnClose = true;
  private doorLeftIdleTimers = [0, 0, 0, 0, 0, 0];
  private doorRightIdleTimers = [0, 0, 0, 0, 0, 0];
  private doorLeftBusyTimers = [0, 0, 0, 0, 0, 0];
  private doorRightBusyTimers = [0, 0, 0, 0, 0, 0];
  private doorCloseSignalDelayLeft = [0, 0, 0, 0, 0, 0];
  private doorCloseSignalDelayRight = [0, 0, 0, 0, 0, 0];
  private readonly doorLeftAutoDelays = [2.3, 2.6, 2.4, 2.8, 2.5, 2.7];
  private readonly doorRightAutoDelays = [2.4, 2.7, 2.3, 2.9, 2.5, 2.6];
  private doorDemandCooldownSec = 0;
  private doorAutoChimeCooldownSec = 0;
  private lastCrossingJointS = -9999;
  private oppPassShakeTimer = 0;
  private oppPassRollImpulse = 0;
  private pendingStationIntervention: {
    incidentKind: BackgroundIncidentKind;
    stationId: string;
    stationName: string;
    holdSec: number;
    optionId: string;
    title: string;
    outcomeText: string;
    doorSide: DoorSide;
  } | null = null;
  private emergencySirenCooldown = 0;
  private passengerAlarmRolled = false;
  private workZoneRolled = false;
  private pccMessage: PccMessageBanner | null = null;
  public activeRadioIncident: ActiveRadioIncident | null = null;
  public visibleIncidents: VisibleIncidentScene[] = [];
  private nextRadioIncidentSimSec = 240;
  private usedIncidentKinds = new Set<BackgroundIncidentKind>();
  private radioIncidentHoldTimer = 0;
  private radioIncidentHoldReason: string | null = null;
  private radioIncidentSpeedCapKmh: number | null = null;
  private radioIncidentSpeedCapTimer = 0;
  private activeIncidentTargetIxId: string | null = null;
  private activeIncidentDoorTarget: { index: number; side: DoorSide } | null = null;
  private activeIncidentPlatformS: number | null = null;
  public evacuatedEmptyRun = false;
  private totalDistanceM = 0;
  private stationMetricsMap = new Map<string, StationTelemetrySample>();
  private emptyTelemetryHistory: TelemetrySample[] = [];
  private cachedMetricsSimSec = -999;
  private cachedMetricsCount = -1;
  private cachedMetricsSnapshot: StationTelemetrySample[] = [];
  private pccOverrideSignalId: string | null = null;
  private pccOverrideSignalMaxKmh: number | null = null;
  private exitSigArmedId: string | null = null;
  private exitSigElapsedSec = 0;
  private exitSigTimedOutId: string | null = null;
  private exitSigTimeoutS = 0;
  private pccEvalAccum = 0;
  private pccInterruptionRolled = false;
  private pccProvisionalRolled = false;
  private pccHoldRolled = false;
  private pccSecondAnnounceDone = false;
  private pccPriorityCooldown = 0;
  private endOfServiceAnnounced = false;
  public activeStopAlightLeft = 0;
  private activeStopPaxFracAccum = 0;
  private paxRollTarget = 0;
  private paxRollTimer = 0;

  private announcement: AnnouncementBanner | null = null;
  private lastAnnouncementSimSec = -25;
  private autoSaeivCooldownSec = 36;
  private autoSaeivSeq = 0;
  private toast: InfractionToast | null = null;
  private bannerSeq = 1;
  private announcedApproachSet = new Set<string>();
  private announcedArrivalSet = new Set<string>();
  private departedAnnouncedSet = new Set<string>();
  private doorBlockedTriggeredForStop = new Set<string>();
  private faultedSignalIds = new Set<string>();
  private faultCheckRolledIds = new Set<string>();
  private signalFaultCooldownSec = 140;
  private blockedAutoClearTimer = 0;
  private terminusApproachRolled = false;
  private terminusSwitchNotified = false;
  private originApproachRolled = false;
  private originSwitchNotified = false;
  private footstepAccum = 0;
  private activeIncident: string | null = null;
  private overspeedAccum = 0;
  private dynamicWeatherIdx = 0;
  private targetWeather: ActiveWeather = 'DRY';
  public startMinuteOfDay = 480; // 08:00 par défaut
  private vehicleSeq = 100;
  private prevAccel = 0;
  private prevTramS = 0;
  private lastWiperAngle = 0;
  private wasMoving = false;
  private wasSlipping = false;
  private wasTrackBrakesActive = false;
  private stormThunderTimer = 14;
  private passedSwitchIds = new Set<string>();
  private passedTrackFeatureS = new Map<string, number>();
  private trackJoltTimer = 0;
  private trackJoltAmp = 0;
  private trackJoltDir = 1;
  private passedOppWhooshIds = new Set<string>();
  private passedListenerWhooshIds = new Set<string>();
  private orlyPlaneSfxPlayed = false;
  private aiSeq = 100;
  private aiDriverDwellTimer = 0;
  private aiIncidentCooldownSec = 24;
  private aiRadioDecisionTimer = 0;
  private aiAutopilotFaultWaitSec = 0;
  private aiAutopilotHornCooldownSec = 0;
  private returnSchedule: { arrivalSec: number; departureSec: number }[] = [];
  private returnServedIds = new Set<string>();
  private lastTrack1DepartSimSec = 0;
  private lastTrack2DepartSimSec = 0;
  private nextTrack1SlotSimSec = 0;
  private nextTrack2SlotSimSec = 0;
  private track1CloseUpCredits = 0;
  private track2CloseUpCredits = 0;
  private track1RecoveryBatchUsed = 0;
  private track2RecoveryBatchUsed = 0;
  private track1RecoveryCooldownUntil = 0;
  private track2RecoveryCooldownUntil = 0;
  private track1EarlyReliefCooldownUntil = 0;
  private track2EarlyReliefCooldownUntil = 0;
  private pccSatReliefAccum = 0;
  private lastTrack1RecoveryBatch = false;
  private lastTrack2RecoveryBatch = false;
  private recoveryAssignSeq = 0;
  private aiDtAccum = 0;
  private stationById = new Map<string, RouteStation>();
  private sielCache = new Map<string, { bucket: number; key: string; data: StationSielInfo }>();
  private cachedPccLogLen = -1;
  private cachedPccLogSnapshot: PccDecisionLogEntry[] = [];
  private lineDisruption: {
    active: boolean;
    message: string;
    severity: 'WARNING' | 'CRITICAL';
    maxGapSec: number;
    isRecovery?: boolean;
  } | null = null;
  private lineDisruptionAnnounced = false;
  private lineDisruptionEvalAccum = 0;
  private lineDisruptionPhase: 'NONE' | 'ACTIVE' | 'RECOVERED_BANNER' = 'NONE';
  private lineDisruptionStabilizedSec = 0;
  private lineDisruptionRecoverySec = 0;
  private interruptionResumeSimSec: number | null = null;
  private playerClosedStallSec = 0;
  private pccEqualizeAccum = 0;
  private pccMidlineHoldCooldown = 45;
  private orlyDepotDispatchesUsed = 0;
  private orlyDepotCooldownSec = 90;
  private aiProvisionalCooldownSec = 140;
  private farVehicleDtAccum = 0;
  private farParallelDtAccum = 0;
  private cachedPlayerDelaySec = 0;
  private cachedPlayerDelaySimSec = -999;
  private cachedPlayerDelayS = -999;
  private cachedPlayerDelayCab: 'A' | 'B' = 'A';
  private schedDelayCalcAtSec = new Map<string, number>();
  public pccDecisionLog: PccDecisionLogEntry[] = [];
  private pccDecisionSeq = 1;
  private pccFastTramIds = new Set<string>();
  private paceAssignedAtSec = new Map<string, number>();
  private playerPaceSetAtSimSec = -999;
  public playerPaceMode: RegulationPaceMode = 'NORMAL';
  private pendingPlayerPaceMode: RegulationPaceMode | null = null;
  private pendingPlayerPaceApplyAtSimSec: number | null = null;
  private saeivPaceNotice: SaeivPaceNotice | null = null;
  private saeivPaceNoticeSeq = 1;
  private playerRoutedToOrlyDepot = false;
  private playerLockedToOrlyDepot = false;
  private orlyDepotParkedNotified = false;
  public playerSkipNextStop = false;
  private playerSkipTargetStationId: string | null = null;
  public playerShortTurnStationId: string | null = null;
  public pccAutoRegulationEnabled = true;
  public t3aTrams: T3aCrossingTram[] = [];
  private t3aSeq = 1;
  private t3aSpawnCooldownSec = 4;
  public t3aSignalAspect: R17Aspect = 'VERTICAL';
  public t3aCrossingS: number | null = null;
  private lastT3aLogAspect: R17Aspect | null = null;
  private playerEarlyReliefDeparture = false;
  private lastTerminusTiroirAspect: TerminusSwitchAspect = 'GREEN_VERTICAL';
  private lastOriginTiroirAspect: TerminusSwitchAspect = 'GREEN_VERTICAL';
  private aiTramWasMoving = new Map<string, boolean>();
  private aiFeatureCooldownMap = new Map<string, number>();
  private aiLastFeatureS = new Map<string, number>();
  private stationVoiceSpokenThresholds = new Map<string, number>();
  private lastStationVoiceDisruptKey = '';
  private collisionCooldownSec = 0;
  private interruptionZoneMinS: number | null = null;
  private interruptionZoneMaxS: number | null = null;
  private interruptionUpstreamTpId: string | null = null;
  private interruptionDownstreamTpId: string | null = null;
  private playerScheduleShiftSec = 0;
  private pnBellCooldown = 0;
  private closedStationIds = new Set<string>();
  private stationSignalOverrides = new Map<string, 'FORCE_OPEN' | 'HOLD_RED'>();
  private stationIncidents = new Map<string, string>();
  private obstacleWarnCooldownSec = 0;
  private roundaboutScratchSample: RoundaboutRampSample = { x: 0, sOff: 0, headingRad: 0 };

  constructor() {
    this.tram = this.createInitialTramState(0);
    this.walk = this.createInitialWalkState(0);
    this.weather = this.createInitialWeather('DRY');
    this.telemetry = this.createInitialTelemetry(22);
    this.reset('SOUTHBOUND', 'DRY', 0);
  }

  private createInitialWalkState(s: number): PlayerWalkState {
    return {
      s,
      x: -5.4,
      y: 1.99,
      yaw: Math.PI,
      pitch: 0,
      insideTram: false,
      bobPhase: 0,
      moveForward: 0,
      moveStrafe: 0,
      seated: false,
      seatKind: null,
      ridingTramId: null,
      ridingRelS: 0,
      ridingRelX: 0,
    };
  }

  private createInitialTramState(startS: number): TramState {
    return {
      s: startS,
      lengthM: this.getTramLengthM(),
      speedMs: 0,
      speedKmh: 0,
      accelMs2: 0,
      jerkMs3: 0,
      throttleCommand: 0,
      notch: 0,
      tractionForceKn: 0,
      isEmergencyBrake: false,
      emergencyReason: null,
      isSlipping: false,
      isSliding: false,
      sandingActive: false,
      sandReservePct: 100,
      doorState: 'CLOSED',
      openSide: null,
      authorizedSide: null,
      doorOpenMode: 'AUTO',
      doorAutoCloseEnabled: false,
      doorsLocked: true,
      doorTimer: 0,
      doorLeftOpenings: Array(this.getDoorCount()).fill(0),
      doorRightOpenings: Array(this.getDoorCount()).fill(0),
      doorLeftStates: Array.from({ length: this.getDoorCount() }, () => 'CLOSED' as const),
      doorRightStates: Array.from({ length: this.getDoorCount() }, () => 'CLOSED' as const),
      doorLeftRequests: Array(this.getDoorCount()).fill(false),
      doorRightRequests: Array(this.getDoorCount()).fill(false),
      isolatedLeftDoors: Array(this.getDoorCount()).fill(false),
      isolatedRightDoors: Array(this.getDoorCount()).fill(false),
      forceCloseAttempts: 0,
      blockedDoorIndex: null,
      blockedDoorSide: null,
      doorForceCloseNeeded: false,
      doorManualFixNeeded: false,
      doorManualPhase: 'NONE',
      doorCloseSlowed: false,
      stationDwellProgress: 0,
      wiperLevel: 0,
      wiperAngle: 0,
      headlights: false,
      passengerCount: 28,
      maxPassengers: this.getMaxPassengers(),
      powered: true,
      activeCab: 'A',
      controlMode: 'DRIVING',
      lateralX: 0,
      tailLateralX: 0,
      onDepartureTrack: false,
      terminusPhase: 'NONE',
      departureCountdownSec: null,
      departureAuthorized: false,
      returnDepartureSimSec: null,
      tiroirShuntOpen: false,
      tiroirBranch: 1,
      vacmaTimerSec: 0,
      vacmaWarning: false,
      vacmaAlarmSec: 0,
      passengerAlarmActive: false,
      brakeMode: 'NONE',
      trackBrakesActive: false,
      regenEnergyKwh: 0,
      coasting: false,
      damaged: false,
    };
  }

  private createInitialWeather(mode: WeatherMode): WeatherState {
    const active: ActiveWeather = mode === 'DYNAMIC' ? 'DRY' : mode;
    const prof = WEATHER_PROFILES[active];
    return {
      mode,
      active,
      adhesionMu: prof.mu,
      effectiveMu: prof.mu,
      visibilityM: prof.vis,
      rainIntensity: prof.rain,
      fogIntensity: prof.fog,
      frostIntensity: prof.frost,
      windStrength: active === 'STORM' ? 0.8 : 0.15,
      nextChangeInSec: 260,
    };
  }

  private createInitialTelemetry(totalStations: number): TelemetryStats {
    return {
      simTimeSec: 0,
      clockTimeSec: 0,
      elapsedRunSec: 0,
      distanceKm: 0,
      totalDwellSec: 0,
      stationsServed: 0,
      totalStations,
      r17Infractions: 0,
      overspeedSeconds: 0,
      emergencyStops: 0,
      comfortScore: 100,
      punctualityScore: 100,
      maxSpeedReachedKmh: 0,
      stopErrorSumM: 0,
      precisionStopsCount: 0,
      incidentsResolved: 0,
      vacmaTrips: 0,
    };
  }

  public getClockMultiplier(): number {
    return this.sandbox.fastClockEnabled ? 6 : 1;
  }

  public simSecToClockSec(targetSimSec: number): number {
    return (
      this.telemetry.clockTimeSec +
      (targetSimSec - this.telemetry.simTimeSec) * this.getClockMultiplier()
    );
  }

  public getEffectiveHeadwayPhysicalSec(): number {
    return Math.max(60, this.getEffectiveHeadwayMinutes() * 60);
  }

  private isFirstMorningDepotStart(): boolean {
    return this.lineId === 'T9' && !this.isSingleTrack && this.startMinuteOfDay <= 300;
  }

  private getCurrentServiceMinuteContinuous(): number {
    const rawMin = ((this.startMinuteOfDay + this.telemetry.clockTimeSec / 60) % 1440 + 1440) % 1440;
    return rawMin < 270 ? rawMin + 1440 : rawMin;
  }

  public getCurrentHourDecimal(): number {
    return (
      (((this.startMinuteOfDay * 60 + this.telemetry.clockTimeSec) / 3600) % 24 + 24) % 24
    );
  }

  public getEffectiveHeadwayMinutes(): number {
    return (
      this.sandbox.headwayOverrideMin ??
      getHeadwayMinutesAtHourForLine(this.lineId, this.getCurrentHourDecimal())
    );
  }

  public getHeadwayMinutes(): number {
    return this.getEffectiveHeadwayMinutes();
  }

  public reset(
    direction: Direction,
    weatherMode: WeatherMode,
    startStationIdx = 0,
    startMinuteOfDay = this.startMinuteOfDay,
    realismLevel: RealismLevel = this.realismLevel,
    lineId: LineId = this.lineId
  ) {
    this.lineId = lineId;
    const lineCfg = getLineConfig(lineId);
    this.isSingleTrack = lineCfg.isSingleTrack;
    this.startMinuteOfDay = startMinuteOfDay;
    this.realismLevel = realismLevel;
    const isMorningOrlySolo = lineId === 'T9' && !lineCfg.isSingleTrack && startMinuteOfDay <= 300;
    const effDirection: Direction = isMorningOrlySolo ? 'NORTHBOUND' : direction;
    const effStartStationIdx = isMorningOrlySolo ? 0 : startStationIdx;
    this.direction = effDirection;
    const built = buildRouteForLine(lineId, effDirection, effStartStationIdx);
    this.stations = built.stations;
    this.stationById = new Map(this.stations.map((s) => [s.id, s]));
    this.intersections = built.intersections;
    this.signs = built.signs;
    this.speedZones = built.speedZones;
    this.segments = built.segments;
    this.structures = built.structures ?? [];
    this.terminusSwitch = built.terminusSwitch;
    this.originSwitch = built.originSwitch;
    this.orlyDepotSignal = built.orlyDepotSignal;
    this.routeLengthM = built.routeLengthM;
    this.nextStationIndex = isMorningOrlySolo
      ? 0
      : Math.min(effStartStationIdx + 1, this.stations.length - 1);

    this.tram = this.createInitialTramState(built.startS);
    this.walk = this.createInitialWalkState(built.startS);
    if (isMorningOrlySolo) {
      this.tram.s = -480;
      this.tram.terminusPhase = 'FROM_DEPOT';
      this.tram.tiroirBranch = 1;
      this.tram.lateralX = evaluateOrlyDepotBranchX(-480, 0, 'NORTHBOUND');
      this.tram.tailLateralX = evaluateOrlyDepotBranchX(-480 - TRAM_LENGTH_M, 0, 'NORTHBOUND');
      this.tram.doorState = 'CLOSED';
      this.tram.doorsLocked = true;
      this.walk.s = -492;
      this.walk.x = this.tram.lateralX;
    }
    this.weather = this.createInitialWeather(weatherMode);
    this.targetWeather = this.weather.active;
    this.dynamicWeatherIdx = 0;

    if (this.stations[effStartStationIdx] && !isMorningOrlySolo) {
      this.stations[effStartStationIdx].served = true;
      this.stations[effStartStationIdx].actualArrivalSec = 0;
      this.stations[effStartStationIdx].actualDepartureSec = null;
    }

    this.telemetry = this.createInitialTelemetry(
      isMorningOrlySolo ? this.stations.length : this.stations.length - effStartStationIdx
    );
    this.telemetry.stationsServed = isMorningOrlySolo ? 0 : 1;
    this.endOfServiceAnnounced = false;

    const initHwSec = this.getEffectiveHeadwayPhysicalSec();
    if (this.isSingleTrack) {
      const firstDep = this.stations[0]?.scheduledDepartureSec ?? 0;
      const lastArr = this.stations[this.stations.length - 1]?.scheduledArrivalSec ?? 826;
      const oneWaySec = Math.max(600, lastArr - firstDep);
      const halfCycleSec = Math.max(oneWaySec + 45, Math.round(initHwSec * 0.5));
      const startOffsetSec =
        effStartStationIdx > 0 && this.stations[effStartStationIdx]
          ? Math.round((this.stations[effStartStationIdx].s / Math.max(1, this.routeLengthM)) * oneWaySec)
          : 0;
      this.lastTrack1DepartSimSec = -startOffsetSec;
      this.lastTrack2DepartSimSec = -startOffsetSec - halfCycleSec;
      this.nextTrack1SlotSimSec = -startOffsetSec + 2 * halfCycleSec;
      this.nextTrack2SlotSimSec = -startOffsetSec + halfCycleSec;
    } else if (isMorningOrlySolo) {
      this.lastTrack1DepartSimSec = -initHwSec;
      this.lastTrack2DepartSimSec = -initHwSec;
      this.nextTrack1SlotSimSec = initHwSec;
      this.nextTrack2SlotSimSec = initHwSec;
    } else {
      this.lastTrack1DepartSimSec = 0;
      this.lastTrack2DepartSimSec = -Math.round(initHwSec * 0.5);
      this.nextTrack1SlotSimSec = initHwSec;
      this.nextTrack2SlotSimSec = Math.round(initHwSec * 1.5);
    }
    this.track1CloseUpCredits = 0;
    this.track2CloseUpCredits = 0;
    this.track1RecoveryBatchUsed = 0;
    this.track2RecoveryBatchUsed = 0;
    this.track1RecoveryCooldownUntil = 0;
    this.track2RecoveryCooldownUntil = 0;
    this.track1EarlyReliefCooldownUntil = 0;
    this.track2EarlyReliefCooldownUntil = 0;
    this.pccSatReliefAccum = 0;
    this.lastTrack1RecoveryBatch = false;
    this.lastTrack2RecoveryBatch = false;
    this.recoveryAssignSeq = 0;

    this.initOppositeTrams(built.startS);
    this.initAheadTrams(built.startS);
    this.seedInitialStationPassengers(startStationIdx);
    this.initParallelTraffic(built.startS);
    this.initWorkZone(built.startS);

    this.announcedApproachSet.clear();
    this.announcedArrivalSet.clear();
    this.departedAnnouncedSet.clear();
    this.doorBlockedTriggeredForStop.clear();
    this.faultedSignalIds.clear();
    this.faultCheckRolledIds.clear();
    this.strandedCheckRolledIds.clear();
    this.signalFaultCooldownSec =
      realismLevel === 'INTENSE' ? 140 : realismLevel === 'CALM' ? 320 : 240;
    this.openSignalStrandedIxId = null;
    this.openSignalStrandedHonks = 0;
    this.openSignalStrandedCooldownSec =
      realismLevel === 'INTENSE' ? 150 : realismLevel === 'CALM' ? 340 : 250;
    this.stationDoorFailCount = 0;
    this.doorOpenDurationAtStopSec = 0;
    this.pendingLockOnClose = true;
    this.doorLeftIdleTimers = Array(this.getDoorCount()).fill(0);
    this.doorRightIdleTimers = Array(this.getDoorCount()).fill(0);
    this.doorLeftBusyTimers = Array(this.getDoorCount()).fill(0);
    this.doorRightBusyTimers = Array(this.getDoorCount()).fill(0);
    this.doorCloseSignalDelayLeft = Array(this.getDoorCount()).fill(0);
    this.doorCloseSignalDelayRight = Array(this.getDoorCount()).fill(0);
    this.doorDemandCooldownSec = 0;
    this.doorAutoChimeCooldownSec = 0;
    this.lastCrossingJointS = -9999;
    this.oppPassShakeTimer = 0;
    this.oppPassRollImpulse = 0;
    this.pendingStationIntervention = null;
    this.blockedAutoClearTimer = 0;
    this.terminusApproachRolled = false;
    this.terminusSwitchNotified = false;
    this.originApproachRolled = false;
    this.originSwitchNotified = false;
    this.footstepAccum = 0;
    this.activeIncident = null;
    this.announcement = null;
    this.toast = null;
    this.overspeedAccum = 0;
    this.wasTrackBrakesActive = false;
    this.passedOppWhooshIds.clear();
    this.passedListenerWhooshIds.clear();
    this.passedSwitchIds.clear();
    this.passedTrackFeatureS.clear();
    this.trackJoltTimer = 0;
    this.trackJoltAmp = 0;
    this.trackJoltDir = 1;
    this.cachedPccLogLen = -1;
    this.cachedPccLogSnapshot = [];
    this.prevAccel = 0;
    this.prevTramS = built.startS;
    this.lastCamJointS = built.startS;
    this.prevEffGradePerMille = 0;
    this.lastWiperAngle = 0;
    this.wasMoving = false;
    this.wasSlipping = false;
    this.stormThunderTimer = 14;
    this.stormFlashIntensity = 0;
    this.orlyPlaneProgress = -1;
    this.cabLookYaw = 0;
    this.cabLookPitch = 0;
    this.orlyPlaneSfxPlayed = false;
    this.emergencyVehicleIxId = null;
    this.emergencyVehicleTimer = 0;
    this.blockingCarIxId = null;
    this.blockingCarTimer = 0;
    this.emergencySirenCooldown = 0;
    this.passengerAlarmRolled = false;
    this.pccMessage = null;
    this.activeRadioIncident = null;
    this.visibleIncidents = [];
    this.nextRadioIncidentSimSec =
      realismLevel === 'CALM' ? 360 : realismLevel === 'INTENSE' ? 150 : 240;
    this.usedIncidentKinds.clear();
    this.radioIncidentHoldTimer = 0;
    this.radioIncidentHoldReason = null;
    this.radioIncidentSpeedCapKmh = null;
    this.radioIncidentSpeedCapTimer = 0;
    this.activeIncidentTargetIxId = null;
    this.activeIncidentDoorTarget = null;
    this.activeIncidentPlatformS = null;
    this.evacuatedEmptyRun = false;
    this.totalDistanceM = 0;
    this.playerEarlyReliefDeparture = false;
    this.lastTerminusTiroirAspect = 'GREEN_VERTICAL';
    this.lastOriginTiroirAspect = 'GREEN_VERTICAL';
    this.aiTramWasMoving.clear();
    this.aiFeatureCooldownMap.clear();
    this.aiLastFeatureS.clear();
    this.stationVoiceSpokenThresholds.clear();
    this.lastStationVoiceDisruptKey = '';
    this.stationMetricsMap.clear();
    this.pccOverrideSignalId = null;
    this.pccOverrideSignalMaxKmh = null;
    this.exitSigArmedId = null;
    this.exitSigElapsedSec = 0;
    this.exitSigTimedOutId = null;
    this.exitSigTimeoutS = 0;
    this.pccEvalAccum = 0;
    this.pccInterruptionRolled = false;
    this.pccProvisionalRolled = false;
    this.pccHoldRolled = false;
    this.pccSecondAnnounceDone = false;
    this.pccPriorityCooldown = 0;
    this.activeStopAlightLeft = 0;
    this.activeStopPaxFracAccum = 0;
    this.paxRollTarget = 0;
    this.paxRollTimer = 0;
    this.lastAnnouncementSimSec = -25;
    this.autoSaeivCooldownSec = 34 + Math.random() * 18;
    this.autoSaeivSeq = 0;
    this.aiIncidentCooldownSec = 24;
    this.aiRadioDecisionTimer = 0;
    this.aiAutopilotFaultWaitSec = 0;
    this.aiAutopilotHornCooldownSec = 0;
    this.returnSchedule = [];
    this.returnServedIds.clear();
    this.aiDtAccum = 0;
    this.sielCache.clear();
    this.lineDisruption = null;
    this.lineDisruptionAnnounced = false;
    this.lineDisruptionEvalAccum = 0;
    this.lineDisruptionPhase = 'NONE';
    this.lineDisruptionStabilizedSec = 0;
    this.lineDisruptionRecoverySec = 0;
    this.interruptionResumeSimSec = null;
    this.playerClosedStallSec = 0;
    this.pccEqualizeAccum = 0;
    this.pccMidlineHoldCooldown = 45;
    this.orlyDepotDispatchesUsed = 0;
    this.orlyDepotCooldownSec = 90;
    this.aiProvisionalCooldownSec = 140;
    this.farVehicleDtAccum = 0;
    this.farParallelDtAccum = 0;
    this.cachedPlayerDelaySec = 0;
    this.cachedPlayerDelaySimSec = -999;
    this.schedDelayCalcAtSec.clear();
    this.pccDecisionLog = [];
    this.pccDecisionSeq = 1;
    this.pccFastTramIds.clear();
    this.collisionCooldownSec = 0;
    this.interruptionZoneMinS = null;
    this.interruptionZoneMaxS = null;
    this.interruptionUpstreamTpId = null;
    this.interruptionDownstreamTpId = null;
    this.playerScheduleShiftSec = 0;
    this.pnBellCooldown = 0;
    this.closedStationIds.clear();
    this.stationSignalOverrides.clear();
    this.stationIncidents.clear();
    this.obstacleWarnCooldownSec = 0;
    this.paceAssignedAtSec.clear();
    this.playerPaceSetAtSimSec = -999;
    this.playerPaceMode = 'NORMAL';
    this.pendingPlayerPaceMode = null;
    this.pendingPlayerPaceApplyAtSimSec = null;
    this.saeivPaceNotice = null;
    this.playerRoutedToOrlyDepot = false;
    this.playerLockedToOrlyDepot = false;
    this.orlyDepotParkedNotified = false;
    this.playerSkipNextStop = false;
    this.playerSkipTargetStationId = null;
    this.playerShortTurnStationId = null;
    this.pccAutoRegulationEnabled = true;
    const t3aIx = this.intersections.find((ix) => ix.isT3aCrossing);
    this.t3aCrossingS = t3aIx ? t3aIx.s : null;
    this.t3aSignalAspect = 'VERTICAL';
    this.lastT3aLogAspect = null;
    this.t3aSpawnCooldownSec = 4;
    this.t3aTrams =
      this.t3aCrossingS !== null
        ? [
            {
              id: `t3a-${this.t3aSeq++}`,
              x: -54,
              sTrack: this.t3aCrossingS - 2.1,
              dir: 1,
              speedMs: 7.5,
              braking: false,
              destinationLabel: 'Pont du Garigliano',
              inCrossingBox: false,
            },
            {
              id: `t3a-${this.t3aSeq++}`,
              x: 46,
              sTrack: this.t3aCrossingS + 2.1,
              dir: -1,
              speedMs: 7.5,
              braking: false,
              destinationLabel: 'Porte de Vincennes',
              inCrossingBox: false,
            },
          ]
        : [];
    this.pccRegulation = {
      mode: 'NORMAL',
      reason: null,
      provisionalTerminusId: null,
      provisionalTerminusName: null,
      provisionalTerminusS: null,
      interruptionRemainingSec: 0,
      interruptionHoldSignalId: null,
      interruptionElements: [],
      disruptionAnnouncedCount: 0,
      holdUntilNotice: false,
      holdReason: null,
      holdRemainingSec: 0,
    };
    this.vacmaBeepCooldown = 0;
    this.pitchVel = 0;
    this.rollVel = 0;
    this.bounceVel = 0;
    this.yawVel = 0;
    this.cabMotion = {
      pitchOffsetPx: 0,
      rollRad: 0,
      bounceY: 0,
      yawOffsetRad: 0,
      cabSwayX: 0,
      cabSwayY: 0,
      shakeIntensity: 0,
    };

    if (this.weather.rainIntensity > 0.35) {
      this.tram.wiperLevel = this.weather.rainIntensity > 0.7 ? 2 : 1;
    }
    this.syncAudioStateNow(true);
  }

  public startRun(
    direction: Direction,
    weatherMode: WeatherMode,
    startStationIdx = 0,
    startMinuteOfDay = 480,
    realismLevel: RealismLevel = 'REALISTIC',
    opts?: {
      sandboxEnabled?: boolean;
      initialRole?: PlayerRole;
      lineId?: LineId;
      fastClockEnabled?: boolean;
    }
  ) {
    const chosenLine = opts?.lineId ?? this.lineId;
    this.lineId = chosenLine;
    this.sandbox.enabled = opts?.sandboxEnabled ?? true;
    this.sandbox.unlimitedMode = true;
    this.sandbox.timeScale = 1;
    if (opts?.fastClockEnabled !== undefined) {
      this.sandbox.fastClockEnabled = opts.fastClockEnabled;
    }
    this.playerRole = opts?.initialRole ?? 'DRIVER';
    this.sandbox.aiPlayerTramAutopilot = this.playerRole === 'PASSENGER';

    const isMorningOrlySolo = this.isFirstMorningDepotStart();
    const effDir: Direction = isMorningOrlySolo ? 'NORTHBOUND' : direction;
    const effStartIdx = isMorningOrlySolo ? 0 : startStationIdx;

    this.reset(effDir, weatherMode, effStartIdx, startMinuteOfDay, realismLevel, chosenLine);
    this.status = 'RUNNING';
    this.aiDriverDwellTimer = 6;
    const origin = this.stations[effStartIdx];
    const terminus = this.stations[this.stations.length - 1];

    // Charge initiale réaliste si prise de service en cours de ligne (vide en sortie dépôt 05h00)
    this.tram.passengerCount = isMorningOrlySolo
      ? 0
      : effStartIdx === 0
        ? 18
        : Math.min(235, 70 + effStartIdx * 10);

    // Démarrage à quai portes ouvertes (sauf première rame au dépôt d'Orly à 05h00)
    if (!isMorningOrlySolo && origin && origin.order < this.stations.length) {
      const openSide = this.getPlatformSideForActiveCab(origin);
      const doorCount = this.getDoorCount();
      this.tram.doorState = 'OPEN';
      this.tram.openSide = openSide;
      this.tram.doorsLocked = false;
      if (openSide === 'RIGHT') {
        this.tram.doorRightOpenings = Array(doorCount).fill(1);
      } else {
        this.tram.doorLeftOpenings = Array(doorCount).fill(1);
      }
      this.tram.stationDwellProgress = 0.25;
      this.activeStopAlightLeft = effStartIdx === 0 ? 0 : Math.min(this.tram.passengerCount, 12);
    }

    if (this.playerRole === 'PASSENGER' && origin) {
      this.tram.controlMode = 'WALKING';
      this.walk = {
        s: isMorningOrlySolo ? Math.max(-45, origin.s - 22) : Math.max(-45, origin.s - 22),
        x: 2.8,
        y: 2.03,
        yaw: isMorningOrlySolo ? Math.PI : -0.25,
        pitch: 0,
        insideTram: false,
        bobPhase: 0,
        moveForward: 0,
        moveStrafe: 0,
        seated: false,
        seatKind: null,
        ridingTramId: null,
        ridingRelS: 0,
        ridingRelX: 0,
      };
      this.syncAudioStateNow(true);
      this.pushToast(
        isMorningOrlySolo
          ? `Début de service 05h00 à ${origin.name} : première rame en sortie du dépôt d’Orly en approche du quai !`
          : `Mode Voyageur libre à ${origin.name} : regardez le ${this.isSingleTrack ? 'panneau Infogare' : 'SIEL'}, asseyez-vous ou montez dans n'importe quel tram !`,
        'INFO'
      );
    } else if (isMorningOrlySolo) {
      this.pushToast(
        'Début de service 05h00 : vous sortez seul du dépôt d’Orly vers Aéroport d’Orly T4 avant la mise en place de la ligne.',
        'INFO'
      );
    } else {
      this.pushToast('À quai : embarquement en cours — fermez les portes (D) pour partir.', 'INFO');
    }

    this.triggerAnnouncement(
      `Départ imminent de ${origin.name}, direction ${terminus.name}.`,
      'DEPARTURE'
    );
  }

  public setWeatherMode(mode: WeatherMode) {
    const active: ActiveWeather = mode === 'DYNAMIC' ? this.weather.active : mode;
    this.weather.mode = mode;
    this.targetWeather = active;
    this.applyActiveWeather(active);
  }

  private applyActiveWeather(active: ActiveWeather) {
    const prof = WEATHER_PROFILES[active];
    this.targetWeather = active;
    this.weather.active = active;
    this.weather.adhesionMu = prof.mu;
    this.weather.visibilityM = prof.vis;
    this.weather.rainIntensity = prof.rain;
    this.weather.fogIntensity = prof.fog;
    this.weather.frostIntensity = prof.frost;
    this.weather.windStrength = active === 'STORM' ? 0.85 : active === 'LIGHT_RAIN' ? 0.35 : 0.1;
  }

  public setThrottleCommand(cmd: number) {
    if (this.status !== 'RUNNING') return;
    if (this.tram.controlMode !== 'DRIVING') return;
    if (this.sandbox.aiPlayerTramAutopilot) return;
    if (!this.tram.powered && cmd > 0) {
      this.pushToast('Rame éteinte : mettez le tram en marche avant de tracter.', 'WARNING');
      return;
    }
    if (this.tram.doorState === 'CLOSED' && !this.tram.doorsLocked && cmd > 0) {
      this.pushToast(
        'Portes fermées sans verrouillage — appuyez sur Droite ou Gauche pour verrouiller et libérer le départ.',
        'WARNING'
      );
      return;
    }
    if (this.tram.isEmergencyBrake && cmd > 0) return; // Must reset FU first or reach 0 speed
    this.resetVacma(false);
    const clamped = Math.max(-1, Math.min(1, cmd));
    const prevNotch = this.tram.notch;
    const nextNotch = Math.round(clamped * 4);
    this.tram.throttleCommand = clamped;
    this.tram.notch = nextNotch;
    if (nextNotch !== prevNotch) {
      audioEngine.playManipulatorDetent(nextNotch);
    }
  }

  private resetVacma(withSound = false) {
    if (this.tram.vacmaWarning && withSound) {
      audioEngine.playVacmaAck();
    }
    this.tram.vacmaTimerSec = 0;
    this.tram.vacmaWarning = false;
    this.tram.vacmaAlarmSec = 0;
  }

  public acknowledgeVacma() {
    if (this.status !== 'RUNNING' || !this.tram.powered) return;
    this.resetVacma(true);
    if (this.tram.passengerAlarmActive && this.tram.speedKmh < 0.8) {
      this.tram.passengerAlarmActive = false;
      this.telemetry.incidentsResolved += 1;
      this.activeIncident = null;
      this.pushToast('Signal d’alarme voyageur réarmé à l’arrêt.', 'INFO');
    }
  }

  public callPcc(fromAutopilot = false) {
    if (this.status !== 'RUNNING' || !this.tram.powered) return;
    this.resetVacma(false);
    if (!fromAutopilot) {
      audioEngine.playRadioChirp(true);
    }

    const faultAhead = this.intersections.find(
      (ix) =>
        (ix.faultTimer ?? 0) > 0 &&
        ix.s - this.tram.s >= -2 &&
        ix.s - this.tram.s < 160
    );

    let reply = `PCC ${this.lineId} reçu : ligne fluide, poursuivez selon la marche horaire SAEIV.`;

    if (this.tram.passengerAlarmActive) {
      if (this.tram.speedKmh < 1) {
        this.tram.passengerAlarmActive = false;
        this.activeIncident = null;
        this.telemetry.incidentsResolved += 1;
        reply = `PCC ${this.lineId} : Alarme voyageur vérifiée par caméra embarquée — réarmement validé, reprenez le service.`;
      } else {
        reply = `PCC ${this.lineId} : Immobilisez la rame au plus vite pour vérifier et réarmer l’alarme voyageur !`;
      }
    } else if (this.isTrafficInterruptedAt(this.tram.s)) {
      const minsLeft = Math.max(1, Math.round(this.pccRegulation.interruptionRemainingSec / 60));
      const nearestSt = this.findNearestStationAheadForInterruption(
        this.tram.activeCab === 'B' ? 2 : 1,
        this.tram.s
      );
      const stLabel = nearestSt ? ` (${nearestSt.name})` : '';
      reply = `PCC ${this.lineId} : ${this.pccRegulation.reason ?? 'Interruption de trafic en cours'}. Reprise estimée dans ~${minsLeft} min — rejoignez la station la plus proche${stLabel} (ou attendez devant le signal d’entrée si le quai est occupé).`;
    } else if (this.pccRegulation.mode === 'TRAFFIC_INTERRUPTED') {
      const minsLeft = Math.max(1, Math.round(this.pccRegulation.interruptionRemainingSec / 60));
      reply = `PCC ${this.lineId} : Interruption localisée sur un autre secteur (${this.pccRegulation.reason ?? 'incident'}, ~${minsLeft} min). Votre secteur reste circulable.`;
    } else if (this.pccRegulation.mode === 'PROVISIONAL_TERMINUS') {
      reply = `PCC ${this.lineId} : Maintenez l’ordre de régulation — terminus provisoire confirmé à ${this.pccRegulation.provisionalTerminusName}.`;
    } else if (faultAhead) {
      this.pccOverrideSignalId = faultAhead.id;
      faultAhead.faultTimer = Math.min(faultAhead.faultTimer ?? 3, 1.4);
      this.telemetry.incidentsResolved += 1;
      reply = `PCC ${this.lineId} : Boucle SAC de ${faultAhead.name} réinitialisée à distance. Passage imminent (marche prudente).`;
    } else if (this.blockingCarIxId) {
      const ix = this.intersections.find((i) => i.id === this.blockingCarIxId);
      this.blockingCarTimer = Math.min(this.blockingCarTimer, 1.5);
      reply = `PCC ${this.lineId} : Véhicule gênant signalé à ${ix?.name ?? 'carrefour'} — maintenez le gong/klaxon, police municipale prévenue.`;
    } else if (this.emergencyVehicleIxId) {
      reply = `PCC ${this.lineId} : Priorité absolue accordée aux secours sur l’axe routier, patientez quelques secondes.`;
    } else if (this.workZone && this.tram.s >= this.workZone.startS - 180 && this.tram.s <= this.workZone.endS) {
      reply = `PCC ${this.lineId} : Zone de travaux confirmée (${this.workZone.reason}). Respectez la limitation ${this.workZone.limitKmh} km/h.`;
    } else {
      const ahead = this.aheadTrams.find((a) => a.s > this.tram.s && a.s - this.tram.s < 320);
      if (ahead) {
        const gap = Math.max(0, Math.round(ahead.s - this.getTramLengthM() - this.tram.s));
        reply = ahead.delayedReason
          ? `PCC ${this.lineId} : Rame devant à ${gap} m retenue en station. Adaptez votre allure.`
          : `PCC ${this.lineId} : Vous rattrapez la rame précédente (${gap} m). Conduite souple recommandée.`;
      }
    }

    if (!fromAutopilot) {
      this.pccMessage = {
        id: this.bannerSeq++,
        text: reply,
        expiresAt: this.telemetry.simTimeSec + 7.5,
      };
      this.pushToast(reply, 'INFO');
      window.setTimeout(() => {
        if (this.status === 'RUNNING') audioEngine.playRadioChirp(false);
      }, 320);
    }
  }

  public playCustomAnnouncement(presetId: string) {
    if (this.status !== 'RUNNING' || !this.tram.powered) return;
    const next = this.stations[this.nextStationIndex];
    const term =
      this.tram.activeCab === 'B'
        ? this.stations[0]
        : this.getActiveTerminusStation();

    let text = '';
    let type: AnnouncementBanner['type'] = 'ALERT';

    switch (presetId) {
      case 'LET_ALIGHT':
        text =
          'Mesdames, messieurs, merci de laisser descendre les voyageurs avant de monter à bord.';
        type = 'ALERT';
        break;
      case 'NEXT_STOP':
        this.manualNextStopAnnouncement();
        return;
      case 'REGULATION_WAIT':
        text =
          'Mesdames, messieurs, nous patientons quelques instants en station pour régulation du trafic. Merci de votre patience.';
        type = 'ALERT';
        break;
      case 'DOORS_CLOSING':
        text =
          'Attention à la fermeture automatique des portes, veuillez vous éloigner du seuil.';
        type = 'DEPARTURE';
        break;
      case 'DISRUPTION_SLOW':
        text =
          'Information trafic : en raison d’une perturbation sur la ligne, notre marche est momentanément ralentie.';
        type = 'ALERT';
        break;
      case 'PCC_STOP_HOLD':
        text =
          'Mesdames, messieurs, sur ordre du poste de régulation, notre rame marque un arrêt momentané. Merci de rester à bord.';
        type = 'ALERT';
        break;
      case 'TERMINUS_ALIGHT':
        text = `Terminus ${term?.name ?? ''}. Tous les voyageurs sont invités à descendre. Merci d’avoir voyagé sur cette ligne.`;
        type = 'ARRIVAL';
        break;
      default:
        text = next
          ? `Direction ${term?.name ?? ''}. Prochain arrêt : ${next.name}.`
          : 'Merci de votre attention à bord.';
        type = 'APPROACH';
        break;
    }

    this.triggerAnnouncement(text, type);
  }

  public requestSignalPriorityFromPcc() {
    if (this.status !== 'RUNNING' || !this.tram.powered) return;
    audioEngine.playRadioChirp(true);
    if (this.pccPriorityCooldown > 0) {
      const waitMsg = `PCC ${this.lineId} : Demande déjà enregistrée, patientez ${Math.ceil(this.pccPriorityCooldown)} s.`;
      this.pccMessage = {
        id: this.bannerSeq++,
        text: waitMsg,
        expiresAt: this.telemetry.simTimeSec + 5.5,
      };
      this.pushToast(waitMsg, 'INFO');
      return;
    }

    const nextIx = this.intersections.find(
      (ix) => ix.s - this.tram.s >= -2 && ix.s - this.tram.s < 110 && ix.r17 === 'HORIZONTAL'
    );
    this.pccPriorityCooldown = 20;

    let msg = `PCC ${this.lineId} : Priorité feu vérifiée — aucun signal bloquant à proximité.`;
    if (nextIx) {
      nextIx.minRoadGreenLeft = Math.min(nextIx.minRoadGreenLeft, 0.8);
      nextIx.phaseTimer = Math.min(nextIx.phaseTimer, 0.9);
      nextIx.faultTimer = Math.min(nextIx.faultTimer ?? 0, 0.8);
      nextIx.sacDiamond = true;
      msg = `PCC ${this.lineId} : Priorité accordée à ${nextIx.name} — ouverture R17 imminente.`;
    }
    this.pccMessage = {
      id: this.bannerSeq++,
      text: msg,
      expiresAt: this.telemetry.simTimeSec + 6.5,
    };
    this.pushToast(msg, 'INFO');
  }

  public reportCrowdToPcc() {
    if (this.status !== 'RUNNING' || !this.tram.powered) return;
    audioEngine.playRadioChirp(true);
    const loadPct = Math.round((this.tram.passengerCount / Math.max(1, this.tram.maxPassengers)) * 100);
    const msg =
      loadPct >= 75
        ? `PCC ${this.lineId} : Forte affluence notée (${this.tram.passengerCount}/${this.tram.maxPassengers} voy.). Renfort de régulation sur la ligne.`
        : `PCC ${this.lineId} : Charge à bord enregistrée (${this.tram.passengerCount}/${this.tram.maxPassengers} voy., ${loadPct}%).`;
    this.pccMessage = {
      id: this.bannerSeq++,
      text: msg,
      expiresAt: this.telemetry.simTimeSec + 6.5,
    };
    this.pushToast(msg, 'INFO');
  }

  public acknowledgePccHold() {
    if (this.status !== 'RUNNING' || !this.tram.powered) return;
    audioEngine.playRadioChirp(true);
    if (this.pccRegulation.holdUntilNotice) {
      this.pccRegulation.holdRemainingSec = Math.max(3, this.pccRegulation.holdRemainingSec - 4);
      const msg = `PCC ${this.lineId} : Arrêt confirmé — maintenez la rame immobilisée, autorisation de reprise imminente (~${Math.ceil(this.pccRegulation.holdRemainingSec)} s).`;
      this.pccMessage = {
        id: this.bannerSeq++,
        text: msg,
        expiresAt: this.telemetry.simTimeSec + 6,
      };
      this.pushToast(msg, 'INFO');
      return;
    }
    if (this.isTrafficInterruptedAt(this.tram.s)) {
      if (this.tram.speedKmh >= 1.5) {
        const stopFirstMsg =
          `PCC ${this.lineId} : Rejoignez d’abord la station la plus proche (ou immobilisez la rame devant le signal d’entrée si la station est occupée).`;
        this.pccMessage = {
          id: this.bannerSeq++,
          text: stopFirstMsg,
          expiresAt: this.telemetry.simTimeSec + 6,
        };
        this.pushToast(stopFirstMsg, 'WARNING');
        return;
      }

      const remSec = Math.max(0, Math.ceil(this.pccRegulation.interruptionRemainingSec));
      const remLabel =
        remSec >= 60
          ? `${Math.floor(remSec / 60)}m ${String(remSec % 60).padStart(2, '0')}s`
          : `${remSec} s`;
      const atSt = this.findPlatformAtTram();
      const msg = atSt
        ? `PCC ${this.lineId} : Stationnement confirmé à ${atSt.name} — attente de reprise (${remLabel} restantes).`
        : `PCC ${this.lineId} : Arrêt confirmé devant le signal d’entrée — attente de libération / reprise (${remLabel} restantes).`;
      this.pccMessage = {
        id: this.bannerSeq++,
        text: msg,
        expiresAt: this.telemetry.simTimeSec + 6,
      };
      this.pushToast(msg, 'INFO');
      return;
    }
    this.callPcc();
  }

  private computeHeadwayNeighbors(
    track: 1 | 2,
    selfId: string,
    selfS: number
  ): {
    gapFrontSec: number | null;
    gapFrontM: number;
    gapBackSec: number | null;
    leaderDelaySec: number;
  } {
    const cabPos = this.getCabWorldPositions();
    let leaderS: number | null = null;
    let leaderDelaySec = 0;
    let followerS: number | null = null;

    if (track === 1) {
      for (const a of this.aheadTrams) {
        if (a.id === selfId || (a.turnaroundPhase ?? 'NONE') !== 'NONE') continue;
        if (a.s > selfS) {
          if (leaderS === null || a.s < leaderS) {
            leaderS = a.s;
            leaderDelaySec = a.scheduleDelaySec ?? 0;
          }
        } else if (a.s < selfS) {
          if (followerS === null || a.s > followerS) {
            followerS = a.s;
          }
        }
      }
      if (
        selfId !== 'PLAYER' &&
        !this.evacuatedEmptyRun &&
        this.tram.activeCab === 'A' &&
        Math.abs(cabPos.cabAX) < 1.8 &&
        (this.tram.terminusPhase === 'NONE' || this.tram.terminusPhase === 'RETURN_READY')
      ) {
        if (this.tram.s > selfS) {
          if (leaderS === null || this.tram.s < leaderS) {
            leaderS = this.tram.s;
            leaderDelaySec = this.computeRawPlayerScheduleDelaySec();
          }
        } else if (this.tram.s < selfS) {
          if (followerS === null || this.tram.s > followerS) {
            followerS = this.tram.s;
          }
        }
      }
      const selfSched = getScheduledTimeAtPosition(this.stations, selfS);
      const gapFrontSec =
        leaderS !== null
          ? Math.max(0, getScheduledTimeAtPosition(this.stations, leaderS) - selfSched)
          : null;
      const gapBackSec =
        followerS !== null
          ? Math.max(0, selfSched - getScheduledTimeAtPosition(this.stations, followerS))
          : null;
      const gapFrontM =
        leaderS !== null ? Math.max(0, leaderS - TRAM_LENGTH_M - selfS) : 99999;
      return { gapFrontSec, gapFrontM, gapBackSec, leaderDelaySec };
    }

    for (const o of this.oppositeTrams) {
      if (o.id === selfId || (o.turnaroundPhase ?? 'NONE') !== 'NONE') continue;
      if (o.s < selfS) {
        if (leaderS === null || o.s > leaderS) {
          leaderS = o.s;
          leaderDelaySec = o.scheduleDelaySec ?? 0;
        }
      } else if (o.s > selfS) {
        if (followerS === null || o.s < followerS) {
          followerS = o.s;
        }
      }
    }
    if (
      selfId !== 'PLAYER' &&
      !this.evacuatedEmptyRun &&
      this.tram.activeCab === 'B' &&
      cabPos.cabBX < -1.8 &&
      (this.tram.terminusPhase === 'NONE' || this.tram.terminusPhase === 'RETURN_READY')
    ) {
      if (this.tram.s < selfS) {
        if (leaderS === null || this.tram.s > leaderS) {
          leaderS = this.tram.s;
          leaderDelaySec = this.computeRawPlayerScheduleDelaySec();
        }
      } else if (this.tram.s > selfS) {
        if (followerS === null || this.tram.s < followerS) {
          followerS = this.tram.s;
        }
      }
    }
    const selfElapsed = this.getOppScheduleElapsedAt(selfS);
    const gapFrontSec =
      leaderS !== null
        ? Math.max(0, selfElapsed - this.getOppScheduleElapsedAt(leaderS))
        : null;
    const gapBackSec =
      followerS !== null
        ? Math.max(0, this.getOppScheduleElapsedAt(followerS) - selfElapsed)
        : null;
    const gapFrontM =
      leaderS !== null ? Math.max(0, selfS - (leaderS + TRAM_LENGTH_M)) : 99999;
    return { gapFrontSec, gapFrontM, gapBackSec, leaderDelaySec };
  }

  private roundDelayToMinuteSec(sec: number): number {
    const rounded = Math.round(sec / 60) * 60;
    return rounded === 0 ? 0 : rounded;
  }

  private computeEffectiveSpacingDelaySec(
    rawDelaySec: number,
    gapFrontSec: number | null,
    hwSec: number
  ): number {
    if (gapFrontSec !== null && gapFrontSec > hwSec + 55) {
      return this.roundDelayToMinuteSec(Math.max(rawDelaySec, gapFrontSec - hwSec));
    }
    return this.roundDelayToMinuteSec(rawDelaySec);
  }

  public isTrafficInterruptedAt(s: number): boolean {
    if (this.pccRegulation.mode !== 'TRAFFIC_INTERRUPTED') return false;
    if (this.interruptionZoneMinS !== null && this.interruptionZoneMaxS !== null) {
      return s >= this.interruptionZoneMinS && s <= this.interruptionZoneMaxS;
    }
    return true;
  }

  private getLocalBoundingCrossovers(centerS: number): {
    upstreamTpSt: RouteStation | null;
    downstreamTpSt: RouteStation | null;
    minZone: number;
    maxZone: number;
  } {
    const crossoverSet = new Set<string>(PROVISIONAL_CROSSOVER_STATION_IDS);
    const crossoverPoints = this.stations
      .filter((st, idx) => idx === 0 || idx === this.stations.length - 1 || crossoverSet.has(st.id))
      .sort((a, b) => a.s - b.s);
    const upCand = [...crossoverPoints].reverse().find((st) => st.s <= centerS - 95) ?? null;
    const downCand = crossoverPoints.find((st) => st.s >= centerS + 95) ?? null;
    const upstreamTpSt =
      upCand && upCand.order > 1 && upCand.order < this.stations.length ? upCand : null;
    const downstreamTpSt =
      downCand && downCand.order > 1 && downCand.order < this.stations.length ? downCand : null;
    const minZone = upstreamTpSt ? upstreamTpSt.s + 32 : -120;
    const maxZone = downstreamTpSt ? downstreamTpSt.s - 62 : this.routeLengthM + 120;
    return { upstreamTpSt, downstreamTpSt, minZone, maxZone };
  }

  private clearLocalInterruptionState() {
    const hadLocalTp =
      this.interruptionUpstreamTpId !== null || this.interruptionDownstreamTpId !== null;
    const prevUpId = this.interruptionUpstreamTpId;
    const prevDownId = this.interruptionDownstreamTpId;
    this.interruptionZoneMinS = null;
    this.interruptionZoneMaxS = null;
    this.interruptionUpstreamTpId = null;
    this.interruptionDownstreamTpId = null;
    if (hadLocalTp) {
      const fullFwd = this.getCanonicalForwardDest();
      const fullRev = this.getCanonicalReverseDest();
      const termS = this.getLineTerminusS();
      for (const a of this.aheadTrams) {
        if (prevUpId && a.shortTurnStationId === prevUpId) {
          a.provisionalShortTurnS = null;
          a.shortTurnStationId = null;
          a.shortTurnStationName = null;
          if ((a.turnaroundPhase ?? 'NONE') === 'NONE') {
            a.turnoutTargetS = termS;
            a.useDiagonalTurnout = false;
            a.destinationLabel = a.retiringToOrlyDepot ? 'Orly · Rentrée Dépôt' : fullFwd;
          }
        }
      }
      for (const o of this.oppositeTrams) {
        if (prevDownId && o.shortTurnStationId === prevDownId) {
          o.provisionalShortTurnS = null;
          o.shortTurnStationId = null;
          o.shortTurnStationName = null;
          if ((o.turnaroundPhase ?? 'NONE') === 'NONE') {
            o.turnoutTargetS = 0;
            o.useDiagonalTurnout = false;
            o.destinationLabel = o.retiringToOrlyDepot ? 'Orly · Rentrée Dépôt' : fullRev;
          }
        }
      }
    }
    this.sielCache.clear();
  }

  private maintainLocalParcelleTurnbacks() {
    if (
      this.isSingleTrack ||
      this.pccRegulation.mode !== 'TRAFFIC_INTERRUPTED' ||
      this.interruptionZoneMinS === null ||
      this.interruptionZoneMaxS === null
    ) {
      return;
    }
    const minZone = this.interruptionZoneMinS;
    const maxZone = this.interruptionZoneMaxS;
    const upSt = this.interruptionUpstreamTpId
      ? (this.stationById.get(this.interruptionUpstreamTpId) ?? null)
      : null;
    const downSt = this.interruptionDownstreamTpId
      ? (this.stationById.get(this.interruptionDownstreamTpId) ?? null)
      : null;
    const fullFwd = this.getCanonicalForwardDest();
    const fullRev = this.getCanonicalReverseDest();

    for (const a of this.aheadTrams) {
      if (a.retiringToOrlyDepot || (a.turnaroundPhase ?? 'NONE') !== 'NONE') continue;
      if (upSt && a.s < minZone) {
        const upLabel = `Terminus prov. ${this.getCanonicalStationDest(upSt)}`;
        if (a.shortTurnStationId !== upSt.id || a.provisionalShortTurnS !== upSt.s) {
          a.provisionalShortTurnS = upSt.s;
          a.shortTurnStationId = upSt.id;
          a.shortTurnStationName = upSt.name;
          a.turnoutTargetS = upSt.s;
          a.destinationLabel = upLabel;
        }
        if (a.s >= upSt.s - 210 && a.s <= upSt.s + 5) {
          a.useDiagonalTurnout = true;
        }
      } else if (a.s > maxZone && a.shortTurnStationId === this.interruptionUpstreamTpId) {
        a.provisionalShortTurnS = null;
        a.shortTurnStationId = null;
        a.shortTurnStationName = null;
        a.turnoutTargetS = this.getLineTerminusS();
        a.useDiagonalTurnout = false;
        a.destinationLabel = fullFwd;
      }
    }

    for (const o of this.oppositeTrams) {
      if (o.retiringToOrlyDepot || (o.turnaroundPhase ?? 'NONE') !== 'NONE') continue;
      if (downSt && o.s > maxZone) {
        const downLabel = `Terminus prov. ${this.getCanonicalStationDest(downSt)}`;
        if (o.shortTurnStationId !== downSt.id || o.provisionalShortTurnS !== downSt.s) {
          o.provisionalShortTurnS = downSt.s;
          o.shortTurnStationId = downSt.id;
          o.shortTurnStationName = downSt.name;
          o.turnoutTargetS = downSt.s;
          o.destinationLabel = downLabel;
        }
        if (o.s <= downSt.s + 210 && o.s >= downSt.s - 5) {
          o.useDiagonalTurnout = true;
        }
      } else if (o.s < minZone && o.shortTurnStationId === this.interruptionDownstreamTpId) {
        o.provisionalShortTurnS = null;
        o.shortTurnStationId = null;
        o.shortTurnStationName = null;
        o.turnoutTargetS = 0;
        o.useDiagonalTurnout = false;
        o.destinationLabel = fullRev;
      }
    }
  }

  private triggerLocalParcelleInterruption(
    reasonTitle: string,
    centerS: number,
    durSec: number,
    barrierLabel?: string,
    logSummary?: string
  ) {
    const { upstreamTpSt, downstreamTpSt, minZone, maxZone } =
      this.getLocalBoundingCrossovers(centerS);
    this.interruptionZoneMinS = minZone;
    this.interruptionZoneMaxS = maxZone;
    this.interruptionUpstreamTpId = upstreamTpSt?.id ?? null;
    this.interruptionDownstreamTpId = downstreamTpSt?.id ?? null;
    this.interruptionResumeSimSec = this.telemetry.simTimeSec + durSec;
    const resumeClock = this.formatClockHhMm(this.interruptionResumeSimSec);

    const tpBoundsDesc = [
      upstreamTpSt ? `${upstreamTpSt.name} (Voie 1→2)` : null,
      downstreamTpSt ? `${downstreamTpSt.name} (Voie 2→1)` : null,
    ]
      .filter(Boolean)
      .join(' et ');

    this.pccRegulation = {
      ...this.pccRegulation,
      mode: 'TRAFFIC_INTERRUPTED',
      reason: reasonTitle,
      interruptionRemainingSec: durSec,
      interruptionHoldSignalId: null,
      interruptionElements: barrierLabel
        ? [
            {
              id: `local-bar-${this.bannerSeq++}`,
              s: centerS + 14,
              kind: 'POLICE_BARRIER',
              label: barrierLabel,
            },
          ]
        : [],
      disruptionAnnouncedCount: this.pccRegulation.disruptionAnnouncedCount + 1,
    };

    this.maintainLocalParcelleTurnbacks();
    this.sielCache.clear();
    this.logPccDecision(
      'MANUAL',
      `Interruption locale · ${reasonTitle}`,
      logSummary ??
        `Parcelle fermée (${Math.round(minZone)}m–${Math.round(maxZone)}m) jusqu'à ${resumeClock}. Service maintenu de part et d'autre via retournement en diagonale${tpBoundsDesc ? ` à ${tpBoundsDesc}` : ''}.`
    );
  }

  private isTrack1StationPlatformOccupied(st: RouteStation, excludeTramId?: string): boolean {
    const cabPos = this.getCabWorldPositions();
    if (
      excludeTramId !== 'PLAYER' &&
      !this.tram.onDepartureTrack &&
      this.tram.terminusPhase !== 'TO_DEPOT' &&
      Math.abs(cabPos.cabAX) < 1.8 &&
      cabPos.cabAS >= st.s - 46 &&
      cabPos.cabBS <= st.s + 12
    ) {
      return true;
    }
    return this.aheadTrams.some(
      (a) =>
        a.id !== excludeTramId &&
        a.turnaroundPhase !== 'TO_DEPOT' &&
        Math.abs(this.getAheadTramCenterX(a, a.s)) < 1.8 &&
        a.s >= st.s - 46 &&
        a.s - TRAM_LENGTH_M <= st.s + 12
    );
  }

  private isTrack2StationPlatformOccupied(st: RouteStation, excludeTramId?: string): boolean {
    const cabPos = this.getCabWorldPositions();
    if (
      excludeTramId !== 'PLAYER' &&
      !this.tram.onDepartureTrack &&
      this.tram.terminusPhase !== 'TO_DEPOT' &&
      cabPos.cabBX < -1.8 &&
      cabPos.cabBS <= st.s + 12 &&
      cabPos.cabAS >= st.s - 48
    ) {
      return true;
    }
    return this.oppositeTrams.some(
      (o) =>
        o.id !== excludeTramId &&
        o.turnaroundPhase !== 'TO_DEPOT' &&
        this.getOppositeTramCenterX(o, o.s) < -1.8 &&
        o.s <= st.s + 12 &&
        o.s + TRAM_LENGTH_M >= st.s - 48
    );
  }

  private getInterruptionStationEntryStopS(track: 1 | 2, st: RouteStation): number {
    if (track === 1) {
      const termSt = this.getActiveTerminusStation();
      if (st.id === termSt.id || st.order === this.stations.length) {
        return st.s - 99;
      }
      if (st.order === 1) {
        return st.s - 52;
      }
      return st.s - 60;
    }
    if (st.order === 1) {
      return st.s + 77.2;
    }
    return st.s + 22.2;
  }

  private hasInterruptionPhysicalHazardNear(sCenter: number, spanM = 34): boolean {
    for (const ie of this.pccRegulation.interruptionElements) {
      if (Math.abs(ie.s - sCenter) <= spanM) return true;
    }
    for (const sc of this.visibleIncidents) {
      if (
        (sc.kind === 'CRASH_DEBRIS' ||
          sc.kind === 'BLOCKING_VEHICLE' ||
          sc.kind === 'SAMU_AMBULANCE' ||
          sc.kind === 'POLICE_INTERVENTION') &&
        Math.abs(sc.s - sCenter) <= spanM
      ) {
        return true;
      }
    }
    for (const a of this.aheadTrams) {
      if (a.damaged && a.s >= sCenter - spanM && a.s - TRAM_LENGTH_M <= sCenter + spanM) return true;
    }
    for (const o of this.oppositeTrams) {
      if (o.damaged && o.s + TRAM_LENGTH_M >= sCenter - spanM && o.s <= sCenter + spanM) return true;
    }
    return false;
  }

  private getInterruptionTrackHazardStopS(
    track: 1 | 2,
    fromS: number,
    maxLimitS: number,
    excludeTramId?: string
  ): number | null {
    let bestStop: number | null = null;
    const consider = (candS: number) => {
      if (track === 1) {
        if (candS >= fromS - 1 && candS <= maxLimitS) {
          bestStop = bestStop === null ? Math.max(fromS, candS) : Math.min(bestStop, Math.max(fromS, candS));
        }
      } else {
        if (candS <= fromS + 1 && candS >= maxLimitS) {
          bestStop = bestStop === null ? Math.min(fromS, candS) : Math.max(bestStop, Math.min(fromS, candS));
        }
      }
    };

    for (const ie of this.pccRegulation.interruptionElements) {
      consider(track === 1 ? ie.s - 18 : ie.s + 18);
    }
    for (const sc of this.visibleIncidents) {
      if (
        sc.kind !== 'CRASH_DEBRIS' &&
        sc.kind !== 'BLOCKING_VEHICLE' &&
        sc.kind !== 'SAMU_AMBULANCE' &&
        sc.kind !== 'POLICE_INTERVENTION'
      ) {
        continue;
      }
      const onTrack =
        track === 1
          ? Math.abs(sc.lateralX) < 2.2
          : sc.lateralX < -1.2 && sc.lateralX > -6.0;
      if (onTrack) {
        consider(track === 1 ? sc.s - 18 : sc.s + 18);
      }
    }
    if (excludeTramId !== 'PLAYER' && this.tram.damaged) {
      const cabPos = this.getCabWorldPositions();
      const onTrack =
        track === 1
          ? Math.abs(this.tram.lateralX) < 1.8
          : this.tram.lateralX < -1.8;
      if (onTrack) {
        consider(
          track === 1
            ? Math.min(cabPos.cabAS, cabPos.cabBS) - 6
            : Math.max(cabPos.cabAS, cabPos.cabBS) + 6
        );
      }
    }
    return bestStop;
  }

  private findNearestStationAheadForInterruption(
    track: 1 | 2,
    fromS: number,
    limitTermS?: number
  ): RouteStation | null {
    if (track === 1) {
      for (let i = 0; i < this.stations.length; i++) {
        const st = this.stations[i];
        if (limitTermS !== undefined && st.s > limitTermS + 2) break;
        if (st.s >= fromS - 2.5) return st;
      }
      return null;
    }
    for (let i = this.stations.length - 1; i >= 0; i--) {
      const st = this.stations[i];
      if (limitTermS !== undefined && st.s < limitTermS - 2) continue;
      if (st.s - 45 <= fromS + 2.5) return st;
    }
    return null;
  }

  private computeRawPlayerScheduleDelaySec(): number {
    if (this.tram.activeCab === 'B') {
      const atDepartureWait =
        this.tram.terminusPhase === 'IN_TIROIR' ||
        this.tram.terminusPhase === 'SHUNT_TO_DEPARTURE' ||
        this.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM';
      if (atDepartureWait && this.tram.returnDepartureSimSec !== null) {
        return Math.round(this.telemetry.simTimeSec - this.tram.returnDepartureSimSec);
      }
      const atPlatform = this.findPlatformAtTram();
      if (atPlatform) {
        const sched = this.returnSchedule[atPlatform.order - 1];
        if (sched) {
          return Math.round(this.telemetry.simTimeSec - sched.arrivalSec);
        }
      }
      const nextSt = this.stations[this.nextStationIndex];
      const nextSched = nextSt ? this.returnSchedule[nextSt.order - 1] : undefined;
      if (nextSt && nextSched) {
        const targetS = nextSt.s - this.getTramLengthM();
        const distLeft = Math.max(0, this.tram.s - targetS);
        const estCruiseSpeed = Math.max(8.5, this.tram.speedMs);
        const estEta = this.telemetry.simTimeSec + distLeft / estCruiseSpeed;
        return Math.round(estEta - nextSched.arrivalSec);
      }
      if (this.tram.returnDepartureSimSec !== null) {
        return Math.round(this.telemetry.simTimeSec - this.tram.returnDepartureSimSec);
      }
      return 0;
    }
    if (this.evacuatedEmptyRun) {
      const term = this.getActiveTerminusStation();
      const distLeft = Math.max(0, term.s - this.tram.s);
      const estCruiseSpeed = Math.max(9.0, this.tram.speedMs);
      return Math.round(this.telemetry.simTimeSec + distLeft / estCruiseSpeed - term.scheduledArrivalSec);
    }
    if (this.tram.activeCab === 'A' && (this.tram.terminusPhase === 'FROM_DEPOT' || this.tram.s < -10)) {
      return 0;
    }
    const atPlatform = this.findPlatformAtTram();
    if (atPlatform) {
      return Math.round(this.telemetry.simTimeSec + this.playerScheduleShiftSec - atPlatform.scheduledArrivalSec);
    }
    const nextSt = this.stations[this.nextStationIndex];
    if (!nextSt) {
      return 0;
    }
    const distLeft = Math.max(0, nextSt.s - this.tram.s);
    const estCruiseSpeed = Math.max(8.5, this.tram.speedMs);
    const estEta = this.telemetry.simTimeSec + this.playerScheduleShiftSec + distLeft / estCruiseSpeed;
    return Math.round(estEta - nextSt.scheduledArrivalSec);
  }

  private computeCurrentDelaySeconds(): number {
    const nowSec = this.telemetry.simTimeSec;
    if (
      Math.abs(nowSec - this.cachedPlayerDelaySimSec) < 1.5 &&
      Math.abs(this.tram.s - this.cachedPlayerDelayS) < 25 &&
      this.tram.activeCab === this.cachedPlayerDelayCab
    ) {
      return this.cachedPlayerDelaySec;
    }
    const rawDelay = this.computeRawPlayerScheduleDelaySec();
    let result: number;
    if (this.evacuatedEmptyRun || this.isSingleTrack) {
      result = this.roundDelayToMinuteSec(rawDelay);
    } else if (this.tram.activeCab === 'A' && (this.tram.terminusPhase === 'FROM_DEPOT' || this.tram.s < -10)) {
      result = 0;
    } else {
      const hwSec = this.getEffectiveHeadwayPhysicalSec();
      const depHoleThresh = 55;
      if (this.tram.terminusPhase === 'NONE' || this.tram.terminusPhase === 'RETURN_READY') {
        const track: 1 | 2 = this.tram.activeCab === 'B' ? 2 : 1;
        const { gapFrontSec } = this.computeHeadwayNeighbors(track, 'PLAYER', this.tram.s);
        const spacingExcessSec =
          gapFrontSec !== null && gapFrontSec > hwSec + depHoleThresh
            ? gapFrontSec - hwSec
            : -Infinity;
        result = this.roundDelayToMinuteSec(Math.max(rawDelay, spacingExcessSec));
      } else if (
        this.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM' ||
        this.tram.terminusPhase === 'IN_TIROIR' ||
        this.tram.terminusPhase === 'SHUNT_TO_DEPARTURE'
      ) {
        const lastDep =
          this.tram.activeCab === 'B'
            ? this.lastTrack2DepartSimSec
            : this.lastTrack1DepartSimSec;
        const sinceLastDep = nowSec - lastDep;
        if (sinceLastDep > hwSec + depHoleThresh) {
          result = this.roundDelayToMinuteSec(
            Math.max(rawDelay, sinceLastDep - hwSec)
          );
        } else {
          result = this.roundDelayToMinuteSec(rawDelay);
        }
      } else {
        result = this.roundDelayToMinuteSec(rawDelay);
      }
    }
    this.cachedPlayerDelaySec = result;
    this.cachedPlayerDelaySimSec = nowSec;
    this.cachedPlayerDelayS = this.tram.s;
    this.cachedPlayerDelayCab = this.tram.activeCab;
    return result;
  }

  public resolveRadioIncident(optionId: string, fromAutopilot = false) {
    const inc = this.activeRadioIncident;
    if (!inc) return;
    const opt = inc.options.find((o) => o.id === optionId);
    if (!opt) return;

    this.activeRadioIncident = null;
    this.telemetry.incidentsResolved += 1;

    // Temps réel intégral : aucun saut d'horloge (le décompte de l'incident s'écoule seconde par seconde).
    this.nextRadioIncidentSimSec = Math.max(
      this.nextRadioIncidentSimSec,
      this.telemetry.simTimeSec + 175
    );

    this.telemetry.comfortScore = Math.max(
      20,
      Math.min(100, this.telemetry.comfortScore + opt.comfortDelta)
    );

    const atPlat = this.findPlatformAtTram();
    const isStoppedAtStation = atPlat !== null && Math.abs(this.tram.speedKmh) < 2.0;
    const isStationDeferredKind =
      (inc.kind === 'MALAISE_VOYAGEUR' && (opt.id === 'samu-quai' || opt.id === 'appel-medecin')) ||
      (inc.kind === 'COLIS_SUSPECT' && (opt.id === 'evacuer-quai' || opt.id === 'controle-cameras'));

    // Pour malaise voyageur / colis suspect hors station : on n'immobilise pas en pleine voie et on laisse le conducteur rouler jusqu'au prochain quai !
    if (opt.holdSec > 0 && !(isStationDeferredKind && !isStoppedAtStation)) {
      this.radioIncidentHoldTimer = opt.holdSec;
      this.radioIncidentHoldReason = opt.label;
    }
    // Marche à vue sur signal en panne : ne pas brider la vitesse globalement avant le signal (contrôle exact au franchissement)
    const isSignalFaultSightOption =
      inc.kind === 'SIGNAL_DEFAILLANT' &&
      (opt.id === 'ordre-ecrit' || opt.id === 'marche-prudente');
    if (
      !isSignalFaultSightOption &&
      opt.speedLimitCapKmh &&
      opt.speedCapDurationSec &&
      !(isStationDeferredKind && !isStoppedAtStation)
    ) {
      this.radioIncidentSpeedCapKmh = opt.speedLimitCapKmh;
      this.radioIncidentSpeedCapTimer = opt.speedCapDurationSec;
    }

    const termS = this.getActiveTerminusS();
    const nextUpcomingSt =
      atPlat ??
      this.stations.find((st) => st.s >= this.tram.s + 12) ??
      this.stations[this.nextStationIndex] ??
      this.stations[this.stations.length - 1];

    // Déploiement visuel des intervenants et résolution concrète de l'obstacle selon le choix
    if (opt.id === 'interrompre-parcelle') {
      const durSec = 900 + Math.random() * 300;
      const centerS = this.tram.s;
      const sectorLabel = atPlat?.name ?? nextUpcomingSt?.name ?? `Ligne ${this.lineId}`;
      const side = this.activeIncidentDoorTarget?.side ?? 'RIGHT';
      if (inc.kind === 'COLIS_SUSPECT') {
        this.triggerLocalParcelleInterruption(
          `Bagage oublié · Parcelle ${sectorLabel}`,
          centerS,
          durSec,
          `Périmètre bagage oublié (${sectorLabel})`
        );
        this.visibleIncidents.push({
          id: `resp-pol-${this.bannerSeq++}`,
          incidentKind: 'COLIS_SUSPECT',
          kind: 'POLICE_INTERVENTION',
          s: centerS - 8,
          lateralX: side === 'LEFT' ? -5.8 : 3.2,
          label: `Déminage & Police (${sectorLabel})`,
          phase: 'RESPONDER_ARRIVING',
          remainingSec: Math.min(180, durSec),
          totalSec: Math.min(180, durSec),
          side,
        });
        if (atPlat && this.tram.doorState === 'CLOSED' && !this.tram.doorsLocked) {
          this.toggleDoors(
            this.getPlatformSideForActiveCab(atPlat),
            this.sandbox.aiPlayerTramAutopilot
          );
        }
      } else if (inc.kind === 'MALAISE_VOYAGEUR') {
        this.triggerLocalParcelleInterruption(
          `Malaise voyageur · Parcelle ${sectorLabel}`,
          centerS,
          durSec,
          `Secours SAMU (${sectorLabel})`
        );
        if (atPlat) {
          this.visibleIncidents.push({
            id: `resp-samu-${this.bannerSeq++}`,
            incidentKind: 'MALAISE_VOYAGEUR',
            kind: 'SAMU_AMBULANCE',
            s: atPlat.s - 22,
            lateralX: side === 'LEFT' ? -9.6 : 6.9,
            label: 'SAMU · Secours d’urgence',
            phase: 'RESPONDER_ARRIVING',
            remainingSec: Math.min(150, durSec),
            totalSec: Math.min(150, durSec),
            side,
          });
          if (this.tram.doorState === 'CLOSED' && !this.tram.doorsLocked) {
            this.toggleDoors(
              this.getPlatformSideForActiveCab(atPlat),
              this.sandbox.aiPlayerTramAutopilot
            );
          }
        }
      } else if (inc.kind === 'DEFAUT_PORTE') {
        this.tram.doorManualFixNeeded = false;
        this.tram.doorManualPhase = 'NONE';
        this.blockedAutoClearTimer = 8;
        this.triggerLocalParcelleInterruption(
          `Défaut porte en ligne · Parcelle ${sectorLabel}`,
          centerS,
          durSec,
          `Intervention maintenance (${sectorLabel})`
        );
      } else {
        this.triggerLocalParcelleInterruption(
          `${inc.title} · Parcelle ${sectorLabel}`,
          centerS,
          durSec,
          `Zone sécurisée (${sectorLabel})`
        );
        if (inc.kind === 'SIGNAL_DEFAILLANT') {
          const targetIx =
            (this.activeIncidentTargetIxId
              ? this.intersections.find((ix) => ix.id === this.activeIncidentTargetIxId)
              : undefined) ??
            this.intersections.find((ix) => (ix.faultTimer ?? 0) > 0);
          if (targetIx) {
            targetIx.faultTimer = Math.min(targetIx.faultTimer ?? 60, 60);
          }
        } else if (inc.kind === 'ENCOMBREMENT_VOIE') {
          const vehScene = this.visibleIncidents.find(
            (v) => v.incidentKind === 'ENCOMBREMENT_VOIE' && v.kind === 'BLOCKING_VEHICLE'
          );
          if (vehScene) {
            vehScene.phase = 'CLEARING';
            vehScene.remainingSec = 24;
            vehScene.totalSec = 24;
          }
        }
      }
      if (!fromAutopilot) {
        const upName = this.interruptionUpstreamTpId
          ? this.stationById.get(this.interruptionUpstreamTpId)?.name
          : null;
        const downName = this.interruptionDownstreamTpId
          ? this.stationById.get(this.interruptionDownstreamTpId)?.name
          : null;
        const boundsMsg =
          upName && downName
            ? ` Le trafic reste assuré de part et d’autre via les terminus provisoires de ${upName} et ${downName}.`
            : upName
              ? ` Le service reste assuré jusqu’à ${upName}.`
              : downName
                ? ` Le service reste assuré depuis ${downName}.`
                : '';
        this.triggerAnnouncement(
          `Mesdames et messieurs, en raison d’un incident sur notre rame, le trafic est momentanément interrompu sur cette section.${boundsMsg}`,
          'ALERT'
        );
      }
    } else if (inc.kind === 'ENCOMBREMENT_VOIE') {
      const vehScene = this.visibleIncidents.find(
        (v) => v.incidentKind === 'ENCOMBREMENT_VOIE' && v.kind === 'BLOCKING_VEHICLE'
      );
      if (vehScene) {
        if (opt.id === 'police-municipale') {
          const dur = Math.max(8, opt.holdSec);
          vehScene.phase = 'CLEARING';
          vehScene.remainingSec = dur;
          vehScene.totalSec = dur;
          this.visibleIncidents.push({
            id: `resp-pol-${this.bannerSeq++}`,
            incidentKind: 'ENCOMBREMENT_VOIE',
            kind: 'POLICE_INTERVENTION',
            s: vehScene.s - 5.5,
            lateralX: 3.1,
            label: 'Police municipale',
            phase: 'RESPONDER_ARRIVING',
            remainingSec: dur,
            totalSec: dur,
          });
        } else if (opt.id === 'marche-vue-gong') {
          vehScene.phase = 'CLEARING';
          vehScene.remainingSec = 14;
          vehScene.totalSec = 14;
        } else {
          const dur = Math.max(5, opt.holdSec);
          vehScene.phase = 'CLEARING';
          vehScene.remainingSec = dur;
          vehScene.totalSec = dur;
        }
      }
    } else if (inc.kind === 'COLIS_SUSPECT') {
      const bagScene = this.visibleIncidents.find(
        (v) => v.incidentKind === 'COLIS_SUSPECT' && v.kind === 'SUSPECT_BAG'
      );
      const side = this.activeIncidentDoorTarget?.side ?? 'RIGHT';
      if (opt.id === 'evacuer-quai' || opt.id === 'controle-cameras') {
        if (isStoppedAtStation && atPlat) {
          const dur = Math.max(8, opt.holdSec);
          if (bagScene) {
            bagScene.phase = 'CLEARING';
            bagScene.remainingSec = dur;
            bagScene.totalSec = dur;
          }
          if (opt.id === 'evacuer-quai') {
            this.visibleIncidents.push({
              id: `resp-pol-${this.bannerSeq++}`,
              incidentKind: 'COLIS_SUSPECT',
              kind: 'POLICE_INTERVENTION',
              s: atPlat.s - 18 - 4,
              lateralX: side === 'LEFT' ? -9.6 : 6.8,
              label: 'Police & Équipe Vigipirate',
              phase: 'RESPONDER_ARRIVING',
              remainingSec: dur,
              totalSec: dur,
              side,
            });
          }
          this.visibleIncidents.push({
            id: `resp-tech-${this.bannerSeq++}`,
            incidentKind: 'COLIS_SUSPECT',
            kind: 'DOOR_TECH_INTERVENTION',
            s: atPlat.s - 18,
            lateralX: side === 'LEFT' ? -5.1 : 1.7,
            label: opt.id === 'evacuer-quai' ? 'Contrôle sûreté P3' : 'Agent RATP · Levée de doute',
            phase: 'RESPONDER_ARRIVING',
            remainingSec: dur,
            totalSec: dur,
            doorIndex: 3,
            side,
          });
          if (this.tram.doorState === 'CLOSED') {
            this.toggleDoors(
              this.getPlatformSideForActiveCab(atPlat),
              this.sandbox.aiPlayerTramAutopilot
            );
          }
        } else if (nextUpcomingSt) {
          if (bagScene) {
            this.visibleIncidents = this.visibleIncidents.filter((v) => v.id !== bagScene.id);
          }
          this.pendingStationIntervention = {
            incidentKind: 'COLIS_SUSPECT',
            stationId: nextUpcomingSt.id,
            stationName: nextUpcomingSt.name,
            holdSec: Math.max(7, opt.holdSec),
            optionId: opt.id,
            title: inc.title,
            outcomeText: opt.outcomeText,
            doorSide: this.getPlatformSideForActiveCab(nextUpcomingSt),
          };
        }
      } else if (bagScene) {
        bagScene.phase = 'CLEARING';
        bagScene.remainingSec = 10;
        bagScene.totalSec = 10;
      }
    } else if (inc.kind === 'MALAISE_VOYAGEUR') {
      const paxScene = this.visibleIncidents.find(
        (v) => v.incidentKind === 'MALAISE_VOYAGEUR' && v.kind === 'PAX_DISTRESS'
      );
      const side = this.activeIncidentDoorTarget?.side ?? 'RIGHT';
      if (opt.id === 'samu-quai' || opt.id === 'appel-medecin') {
        if (isStoppedAtStation && atPlat) {
          const dur = Math.max(8, opt.holdSec);
          if (paxScene) {
            paxScene.phase = 'CLEARING';
            paxScene.remainingSec = dur;
            paxScene.totalSec = dur;
          }
          if (opt.id === 'samu-quai') {
            this.visibleIncidents.push({
              id: `resp-samu-${this.bannerSeq++}`,
              incidentKind: 'MALAISE_VOYAGEUR',
              kind: 'SAMU_AMBULANCE',
              s: atPlat.s - 22,
              lateralX: side === 'LEFT' ? -9.6 : 6.9,
              label: 'SAMU · Secours d’urgence',
              phase: 'RESPONDER_ARRIVING',
              remainingSec: dur,
              totalSec: dur,
              side,
            });
          }
          this.visibleIncidents.push({
            id: `resp-med-${this.bannerSeq++}`,
            incidentKind: 'MALAISE_VOYAGEUR',
            kind: 'DOOR_TECH_INTERVENTION',
            s: atPlat.s - 18,
            lateralX: side === 'LEFT' ? -5.1 : 1.7,
            label: opt.id === 'samu-quai' ? 'Secouristes SAMU P3' : 'Secouriste à quai P3',
            phase: 'RESPONDER_ARRIVING',
            remainingSec: dur,
            totalSec: dur,
            doorIndex: 3,
            side,
          });
          if (this.tram.doorState === 'CLOSED') {
            this.toggleDoors(
              this.getPlatformSideForActiveCab(atPlat),
              this.sandbox.aiPlayerTramAutopilot
            );
          }
        } else if (nextUpcomingSt) {
          // Attente de l'arrêt complet à la prochaine station : aucune ambulance sur les rails, aucune retenue en pleine voie !
          if (paxScene) {
            this.visibleIncidents = this.visibleIncidents.filter((v) => v.id !== paxScene.id);
          }
          this.pendingStationIntervention = {
            incidentKind: 'MALAISE_VOYAGEUR',
            stationId: nextUpcomingSt.id,
            stationName: nextUpcomingSt.name,
            holdSec: Math.max(8, opt.holdSec),
            optionId: opt.id,
            title: inc.title,
            outcomeText: opt.outcomeText,
            doorSide: this.getPlatformSideForActiveCab(nextUpcomingSt),
          };
        }
      } else if (paxScene) {
        paxScene.phase = 'CLEARING';
        paxScene.remainingSec = 10;
        paxScene.totalSec = 10;
      }
    } else if (inc.kind === 'SIGNAL_DEFAILLANT') {
      const targetIx =
        (this.activeIncidentTargetIxId
          ? this.intersections.find((ix) => ix.id === this.activeIncidentTargetIxId)
          : undefined) ??
        this.intersections.find(
          (ix) => (ix.faultTimer ?? 0) > 0 && ix.s - this.tram.s > -5 && ix.s - this.tram.s < 260
        );
      if (targetIx) {
        if (opt.id === 'ordre-ecrit' || opt.id === 'marche-prudente') {
          this.pccOverrideSignalId = targetIx.id;
          this.pccOverrideSignalMaxKmh =
            opt.speedLimitCapKmh ?? (opt.id === 'marche-prudente' ? 40 : 20);
          targetIx.faultTimer = Math.max(targetIx.faultTimer ?? 0, 26);
          this.pushToast(
            `Marche à vue autorisée : franchissez le signal ${targetIx.name} à moins de ${this.pccOverrideSignalMaxKmh} km/h.`,
            'INFO'
          );
        } else if (opt.id === 'attente-reinit') {
          const dur = Math.max(8, opt.holdSec);
          targetIx.faultTimer = dur;
          this.visibleIncidents.push({
            id: `resp-sig-${this.bannerSeq++}`,
            incidentKind: 'SIGNAL_DEFAILLANT',
            kind: 'SIGNAL_TECH_CREW',
            s: targetIx.s - targetIx.widthM * 0.5 - 3,
            lateralX: 3.4,
            label: `Techniciens SLT (${targetIx.name})`,
            phase: 'RESPONDER_ARRIVING',
            remainingSec: dur,
            totalSec: dur,
          });
        } else {
          targetIx.faultTimer = Math.min(targetIx.faultTimer ?? 4, 4);
        }
      }
    } else if (inc.kind === 'DEFAUT_PORTE') {
      const doorIdx = this.activeIncidentDoorTarget?.index ?? 2;
      const doorSide = this.activeIncidentDoorTarget?.side ?? 'RIGHT';
      if (opt.id === 'intervention-conducteur') {
        this.tram.blockedDoorIndex = doorIdx;
        this.tram.blockedDoorSide = doorSide;
        this.tram.doorForceCloseNeeded = true;
        this.tram.doorManualFixNeeded = true;
        this.tram.doorManualPhase = 'KEY_ISOLATE';
        this.blockedAutoClearTimer = 999999;
        this.activeIncident = `Porte ${doorSide === 'LEFT' ? 'G' : 'D'}${6 - doorIdx} en défaut : sortez de cabine pour verrouiller au carré`;
      } else if (opt.id === 'isoler-porte' || opt.id === 'rearmement') {
        const dur = Math.max(4, opt.holdSec);
        this.tram.doorManualFixNeeded = false;
        this.tram.doorManualPhase = 'NONE';
        this.blockedAutoClearTimer = dur;
        this.visibleIncidents.push({
          id: `resp-door-${this.bannerSeq++}`,
          incidentKind: 'DEFAUT_PORTE',
          kind: 'DOOR_TECH_INTERVENTION',
          s: atPlat ? atPlat.s - 25 : Math.min(termS - 60, this.tram.s + 16),
          lateralX: atPlat ? (doorSide === 'LEFT' ? -5.1 : 1.7) : 2.3,
          label: opt.id === 'isoler-porte' ? 'Isolation porte n°4' : 'Réarmement capteur P4',
          phase: 'RESPONDER_ARRIVING',
          remainingSec: dur,
          totalSec: dur,
          doorIndex: doorIdx,
          side: doorSide,
        });
      } else {
        this.tram.doorManualFixNeeded = false;
        this.tram.doorManualPhase = 'NONE';
        this.blockedAutoClearTimer = 2.5;
      }
    }

    // Terminus provisoire sélectionné : on ne fait PAS évacuer les voyageurs avant, annonce dédiée et poursuite normale du service jusqu'au terminus provisoire !
    let turnbackNotice = '';
    if (inc.kind === 'COLIS_SUSPECT' && opt.id === 'terminus-provisoire') {
      this.evacuatedEmptyRun = false;
      const crossoverIds = ['porte-de-choisy', 'mairie-de-vitry', 'rouget-de-lisle', 'les-saules'];
      const candidate =
        this.stations.find(
          (st) =>
            crossoverIds.includes(st.id) &&
            st.s - this.tram.s >= 120 &&
            st.order < this.stations.length
        ) ?? this.stations[this.stations.length - 1];

      if (candidate) {
        this.pccProvisionalRolled = true;
        const provReason = 'un bagage oublié signalé sur la ligne';
        this.pccRegulation = {
          ...this.pccRegulation,
          mode: 'PROVISIONAL_TERMINUS',
          reason: `Terminus provisoire à ${candidate.name} (bagage oublié)`,
          provisionalTerminusId: candidate.id,
          provisionalTerminusName: candidate.name,
          provisionalTerminusS: candidate.s,
          disruptionAnnouncedCount: this.pccRegulation.disruptionAnnouncedCount + 1,
        };

        const platStartS = candidate.s - 46;
        if (candidate.order < this.stations.length) {
          candidate.platformPassengers = 0;
          this.refreshStationDynamicMeta(candidate);
          this.terminusSwitch = {
            id: `term-sw-prov-${candidate.id}`,
            name: `Aiguille Terminus Provisoire ${candidate.name}`,
            s: platStartS - 50,
            switchStartS: platStartS - 30,
            switchEndS: platStartS,
            aspect: 'ORANGE_DIAGONAL',
            occupiedTimer: 0,
            directToDeparture: true,
            violationLogged: false,
          };
          this.terminusApproachRolled = true;
          this.terminusSwitchNotified = false;
          this.telemetry.totalStations = candidate.order;
          this.isolateProvisionalCutOff(candidate.s);
        }
        const provDest = this.getCanonicalForwardDest();
        for (const a of this.aheadTrams) {
          if (a.s <= candidate.s + 25) {
            a.destinationLabel = provDest;
          }
        }

        turnbackNotice = ` Terminus provisoire à ${candidate.name} en raison de ${provReason} : la desserte se poursuit normalement jusqu’à ${candidate.name} où tous les voyageurs descendront avant l’aiguillage.`;
      }
    }

    if (!fromAutopilot) {
      if (opt.id === 'interrompre-parcelle') {
        // Annonce déjà déclenchée dans le bloc interruption locale ci-dessus
      } else if (inc.kind === 'COLIS_SUSPECT' && opt.id === 'terminus-provisoire') {
        const provName = this.pccRegulation.provisionalTerminusName ?? 'ce terminus';
        this.triggerAnnouncement(
          `Mesdames et messieurs, ce tramway a pour terminus provisoire ${provName} en raison d’un bagage oublié signalé à bord. La desserte continue normalement jusqu’à ${provName}, où tous les voyageurs sont invités à descendre.`,
          'ALERT'
        );
      } else if (inc.kind === 'MALAISE_VOYAGEUR' || inc.kind === 'COLIS_SUSPECT') {
        const arrivalSuffix =
          this.pendingStationIntervention && !isStoppedAtStation
            ? ` Prise en charge prévue à l’arrivée en station ${this.pendingStationIntervention.stationName}.`
            : '';
        this.triggerAnnouncement(`${opt.outcomeText}${arrivalSuffix}`, 'ALERT');
      }
    }

    // Retard réel calculé directement sur la nouvelle heure du jeu (simTimeSec déjà avancé)
    const projectedDelay = this.computeCurrentDelaySeconds();
    const projectedLabel =
      projectedDelay <= -12
        ? `reste ${Math.floor(Math.abs(projectedDelay) / 60)}m${String(Math.abs(projectedDelay) % 60).padStart(2, '0')}s d’avance`
        : projectedDelay >= 12
          ? `retard ${Math.floor(projectedDelay / 60)}m${String(projectedDelay % 60).padStart(2, '0')}s`
          : 'à l’heure';

    const pccSuffix =
      this.pendingStationIntervention && !isStoppedAtStation
        ? ` Poursuivez jusqu’à ${this.pendingStationIntervention.stationName} : l’équipe attend à quai.`
        : turnbackNotice;
    if (!fromAutopilot) {
      this.pccMessage = {
        id: this.bannerSeq++,
        text: `PCC ${this.lineId} · ${inc.title} : ${opt.outcomeText}${pccSuffix} (${projectedLabel})`,
        expiresAt: this.telemetry.simTimeSec + 10,
      };
    }
    this.activeIncident =
      opt.holdSec > 0 && !(isStationDeferredKind && !isStoppedAtStation)
        ? `${inc.title} (${Math.ceil(opt.holdSec)} s)`
        : this.pendingStationIntervention
          ? `${inc.title} · Intervention à ${this.pendingStationIntervention.stationName}`
          : this.activeIncident;
    if (!fromAutopilot) {
      this.pushToast(
        this.pendingStationIntervention && !isStoppedAtStation
          ? `Décision enregistrée — poursuivez votre marche, secours à quai à ${this.pendingStationIntervention.stationName}`
          : `Décision PCC : ${opt.label} (${projectedLabel})`,
        opt.comfortDelta < 0 ? 'WARNING' : 'INFO'
      );
      if (this.tram.controlMode === 'DRIVING') {
        audioEngine.playRadioChirp(true);
      }
    }
  }

  private spawnBackgroundRadioIncident(forcedKind?: BackgroundIncidentKind) {
    const atPlat = this.findPlatformAtTram();
    const termS = this.getActiveTerminusS();
    const targetObsIx =
      this.intersections.find(
        (ix) =>
          ix.kind === 'INTERSECTION' &&
          ix.s - this.tram.s >= 190 &&
          ix.s - this.tram.s <= 480 &&
          ix.s < termS - 110
      ) ??
      (forcedKind === 'ENCOMBREMENT_VOIE'
        ? this.intersections.find(
            (ix) => ix.kind === 'INTERSECTION' && ix.s > this.tram.s + 25
          ) ?? this.intersections.find((ix) => ix.kind === 'INTERSECTION')
        : undefined);
    const allKinds: BackgroundIncidentKind[] = [
      'COLIS_SUSPECT',
      'MALAISE_VOYAGEUR',
      'SIGNAL_DEFAILLANT',
      'DEFAUT_PORTE',
      'ENCOMBREMENT_VOIE',
    ];
    let kind: BackgroundIncidentKind;
    if (forcedKind) {
      kind = forcedKind;
    } else {
      const contextValid = allKinds.filter((k) => {
        if (k === 'DEFAUT_PORTE') {
          return atPlat !== null && this.tram.speedKmh < 2.5 && !this.tram.doorManualFixNeeded;
        }
        if (k === 'SIGNAL_DEFAILLANT') {
          return atPlat === null && this.tram.s < termS - 260;
        }
        if (k === 'ENCOMBREMENT_VOIE') {
          return atPlat === null && Boolean(targetObsIx);
        }
        if (k === 'COLIS_SUSPECT' || k === 'MALAISE_VOYAGEUR') {
          return (
            this.tram.passengerCount > 5 &&
            !this.evacuatedEmptyRun &&
            !this.pendingStationIntervention &&
            this.pccRegulation.mode !== 'PROVISIONAL_TERMINUS'
          );
        }
        return true;
      });
      if (contextValid.length === 0) {
        this.nextRadioIncidentSimSec = this.telemetry.simTimeSec + 45;
        return;
      }

      const available = contextValid.filter((k) => !this.usedIncidentKinds.has(k));
      const pool = available.length > 0 ? available : contextValid;
      kind = pool[Math.floor(Math.random() * pool.length)];
    }
    this.usedIncidentKinds.add(kind);

    const nextSt = this.stations[this.nextStationIndex];
    const curSt =
      atPlat ??
      this.stations[Math.max(0, this.nextStationIndex - 1)] ??
      this.stations[0];
    const stationContext = nextSt ? `${curSt.name} → ${nextSt.name}` : curSt.name;

    this.activeIncidentTargetIxId = null;
    this.activeIncidentDoorTarget = null;
    this.activeIncidentPlatformS = null;

    let incident: ActiveRadioIncident;
    switch (kind) {
      case 'COLIS_SUSPECT': {
        const targetSt = atPlat ?? nextSt ?? curSt;
        const bagSide = this.getPlatformSideForActiveCab(targetSt);
        const crossoverIds = ['porte-de-choisy', 'mairie-de-vitry', 'rouget-de-lisle', 'les-saules'];
        const provCandidate = this.stations.find(
          (st) =>
            crossoverIds.includes(st.id) &&
            st.s - this.tram.s >= 140 &&
            st.order < this.stations.length
        );
        this.activeIncidentPlatformS = targetSt.s;
        this.activeIncidentDoorTarget = { index: 3, side: bagSide };
        if (atPlat && Math.abs(this.tram.speedKmh) < 2) {
          this.visibleIncidents.push({
            id: `inc-bag-${this.bannerSeq}`,
            incidentKind: 'COLIS_SUSPECT',
            kind: 'SUSPECT_BAG',
            s: atPlat.s - 18,
            lateralX: bagSide === 'LEFT' ? -4.85 : 1.55,
            label: `Bagage oublié (${atPlat.name})`,
            phase: 'PROBLEM',
            remainingSec: 999,
            totalSec: 999,
            doorIndex: 3,
            side: bagSide,
          });
        }
        incident = {
          id: this.bannerSeq++,
          kind,
          title: 'Bagage oublié signalé en voiture 3',
          stationContext,
          radioPrompt: `PCC ${this.lineId} : Un bagage abandonné est signalé en voiture 3 (${atPlat ? 'à quai devant vous' : `intervention préparée pour ${targetSt.name}`}). Quelle procédure appliquez-vous ?`,
          severity: 'CRITICAL',
          triggeredAtSimSec: this.telemetry.simTimeSec,
          expiresAtSimSec: this.telemetry.simTimeSec + 45,
          options: [
            provCandidate
              ? {
                  id: 'terminus-provisoire',
                  label: `Terminus provisoire à ${provCandidate.name} (sans évacuation anticipée)`,
                  summary: `Annonce voyageurs, poursuite normale jusqu’à ${provCandidate.name} puis descente & aiguillage.`,
                  delayImpactLabel: '+1m30s horaire',
                  delayImpactSec: 90,
                  holdSec: 0,
                  comfortDelta: 1,
                  outcomeText: `Service limité à ${provCandidate.name} pour contrôle sûreté à l’arrivée.`,
                }
              : {
                  id: 'evacuer-quai',
                  label: atPlat
                    ? 'Contrôle Police / Vigipirate à quai'
                    : `Attendre Police / Vigipirate au quai ${targetSt.name}`,
                  summary: 'Poursuite normale jusqu’à la station puis contrôle sûreté à quai (1m20s réel).',
                  delayImpactLabel: '+1m20s réel',
                  delayImpactSec: 80,
                  holdSec: 80,
                  comfortDelta: 2,
                  outcomeText: 'Équipes Police / Vigipirate dépêchées sur le quai.',
                },
            {
              id: 'controle-cameras',
              label: atPlat
                ? 'Levée de doute par agent RATP à quai'
                : `Agent RATP à quai à ${targetSt.name}`,
              summary: 'Vous roulez normalement et l’agent intervient une fois arrêté à quai (55s réel).',
              delayImpactLabel: '+55s réel',
              delayImpactSec: 55,
              holdSec: 55,
              comfortDelta: 0,
              outcomeText:
                'Agent RATP sur quai pour levée de doute : bagage contrôlé et dégagé.',
            },
            {
              id: 'interrompre-parcelle',
              label: 'Interrompre le trafic sur cette parcelle (Périmètre sûreté)',
              summary: 'Interruption localisée uniquement sur le tronçon de votre rame (~15 min) sans bloquer le reste de la ligne.',
              delayImpactLabel: 'Interruption locale',
              delayImpactSec: 900,
              holdSec: 0,
              comfortDelta: 2,
              outcomeText: 'Périmètre de sécurité établi sur la parcelle — déminage en cours.',
            },
            {
              id: 'interphone',
              label: 'Appel micro salle sans arrêt prolongé',
              summary: 'Gain horaire maximal, contrôle visuel minimal.',
              delayImpactLabel: 'Immédiat',
              delayImpactSec: 0,
              holdSec: 0,
              comfortDelta: -5,
              outcomeText:
                'Annonce sonore diffusée à bord. Surveillance maintenue jusqu’au prochain arrêt.',
            },
          ],
        };
        break;
      }
      case 'MALAISE_VOYAGEUR': {
        const targetSt = atPlat ?? nextSt ?? curSt;
        const paxSide = this.getPlatformSideForActiveCab(targetSt);
        this.activeIncidentPlatformS = targetSt.s;
        this.activeIncidentDoorTarget = { index: 3, side: paxSide };
        if (atPlat && Math.abs(this.tram.speedKmh) < 2) {
          this.visibleIncidents.push({
            id: `inc-pax-${this.bannerSeq}`,
            incidentKind: 'MALAISE_VOYAGEUR',
            kind: 'PAX_DISTRESS',
            s: atPlat.s - 18,
            lateralX: paxSide === 'LEFT' ? -4.85 : 1.55,
            label: `Malaise voyageur (${atPlat.name})`,
            phase: 'PROBLEM',
            remainingSec: 999,
            totalSec: 999,
            doorIndex: 3,
            side: paxSide,
          });
        }
        incident = {
          id: this.bannerSeq++,
          kind,
          title: 'Malaise voyageur en rame',
          stationContext,
          radioPrompt: `PCC ${this.lineId} : Alerte interphone pour malaise voyageur porte 3 (${atPlat ? 'à quai' : `accueil prévu à l’arrêt en station ${targetSt.name}`}). Confirmez la prise en charge :`,
          severity: 'CRITICAL',
          triggeredAtSimSec: this.telemetry.simTimeSec,
          expiresAtSimSec: this.telemetry.simTimeSec + 45,
          options: [
            {
              id: 'samu-quai',
              label: atPlat
                ? 'Prise en charge SAMU à quai'
                : `Déclencher SAMU au quai ${targetSt.name}`,
              summary: atPlat
                ? 'Ambulance SAMU et secouristes visibles immédiatement à quai (1m20s réel).'
                : `Vous continuez jusqu’à ${targetSt.name} ; le SAMU vous y attend à l’arrêt (1m20s réel).`,
              delayImpactLabel: '+1m20s réel',
              delayImpactSec: 80,
              holdSec: 80,
              comfortDelta: 4,
              outcomeText:
                'Ambulance SAMU mobilisée sur le quai pour prise en charge médicale.',
            },
            {
              id: 'appel-medecin',
              label: atPlat
                ? 'Secouriste & agent RATP à quai'
                : `Secouriste & agent RATP à ${targetSt.name}`,
              summary: 'Prise en charge dès votre arrêt complet en station (45s réel).',
              delayImpactLabel: '+45s réel',
              delayImpactSec: 45,
              holdSec: 45,
              comfortDelta: 1,
              outcomeText:
                'Un secouriste prend le relais dès l’arrêt complet en station.',
            },
            {
              id: 'interrompre-parcelle',
              label: 'Interrompre la parcelle & limiter aux terminus provisoires',
              summary: 'Ferme votre section avec retournement en diagonale des autres rames de part et d’autre.',
              delayImpactLabel: 'Coupure locale',
              delayImpactSec: 900,
              holdSec: 0,
              comfortDelta: 2,
              outcomeText: 'Section fermée pour prise en charge médicale ; trafic maintenu de part et d’autre.',
            },
            {
              id: 'continuer',
              label: 'Maintenir la marche normale jusqu’au terminus',
              summary: 'Préserve l’horaire immédiat mais dégrade fortement le confort.',
              delayImpactLabel: 'Immédiat',
              delayImpactSec: 0,
              holdSec: 0,
              comfortDelta: -8,
              outcomeText:
                'Poursuite de mission sous surveillance caméra cabine. Voyageurs inquiets.',
            },
          ],
        };
        break;
      }
      case 'SIGNAL_DEFAILLANT': {
        const targetIx =
          this.intersections.find(
            (ix) => ix.s - this.tram.s > 85 && ix.s - this.tram.s < 280
          ) ??
          this.intersections.find((ix) => ix.s - this.tram.s > 35);
        if (targetIx) {
          this.activeIncidentTargetIxId = targetIx.id;
          targetIx.faultTimer = 55;
          targetIx.faultReason = 'Défaut armoire SLT / R17';
          targetIx.r17 = 'HORIZONTAL';
          targetIx.phase = 'ROAD_GREEN';
          targetIx.loopTriggered = true;
          targetIx.sacDiamond = true;
        }
        const ixLabel = targetIx ? `${targetIx.name} (${Math.max(10, Math.round(targetIx.s - this.tram.s))} m)` : 'secteur aval';
        incident = {
          id: this.bannerSeq++,
          kind,
          title: `Signal R17 en défaut · ${targetIx?.name ?? 'Carrefour'}`,
          stationContext,
          radioPrompt: `PCC ${this.lineId} : Armoire SLT en défaut sur le signal ${ixLabel} (voyant HS clignotant devant vous). Quelle consigne validez-vous ?`,
          severity: 'WARNING',
          triggeredAtSimSec: this.telemetry.simTimeSec,
          expiresAtSimSec: this.telemetry.simTimeSec + 45,
          options: [
            {
              id: 'ordre-ecrit',
              label: 'Ordre écrit de franchissement à vue (20 km/h)',
              summary: 'Autorisation PCC : franchissez uniquement ce signal en panne à moins de 20 km/h.',
              delayImpactLabel: 'Signal < 20 km/h',
              delayImpactSec: 0,
              holdSec: 0,
              comfortDelta: 1,
              speedLimitCapKmh: 20,
              speedCapDurationSec: 24,
              outcomeText:
                'Autorisation validée : franchissez le signal en panne à moins de 20 km/h.',
            },
            {
              id: 'attente-reinit',
              label: 'Patienter l’équipe maintenance SLT sur place',
              summary: 'Dépannage visible de l’armoire par les techniciens au pied du signal (1m15s réel).',
              delayImpactLabel: '+1m15s réel',
              delayImpactSec: 75,
              holdSec: 75,
              comfortDelta: 2,
              outcomeText:
                'Équipe signalisation sur place : armoire SLT réinitialisée.',
            },
            {
              id: 'interrompre-parcelle',
              label: 'Interrompre la parcelle & limiter aux terminus provisoires',
              summary: 'Ferme votre section en sécurité avec retournement en diagonale aux terminus provisoires voisins.',
              delayImpactLabel: 'Coupure locale',
              delayImpactSec: 900,
              holdSec: 0,
              comfortDelta: 1,
              outcomeText: 'Parcelle fermée au trafic ; exploitation maintenue sur les portions ouvertes.',
            },
            {
              id: 'marche-prudente',
              label: 'Poursuivre en marche prudente (40 km/h)',
              summary: 'Autorise le franchissement de ce signal en panne à moins de 40 km/h.',
              delayImpactLabel: 'Signal < 40 km/h',
              delayImpactSec: 0,
              holdSec: 0,
              comfortDelta: -3,
              speedLimitCapKmh: 40,
              speedCapDurationSec: 35,
              outcomeText:
                'Autorisation validée : franchissez le signal en panne à moins de 40 km/h.',
            },
          ],
        };
        break;
      }
      case 'DEFAUT_PORTE': {
        const currentSide: DoorSide =
          this.tram.openSide === 'LEFT' || this.tram.openSide === 'RIGHT'
            ? this.tram.openSide
            : atPlat
              ? this.getPlatformSideForActiveCab(atPlat)
              : nextSt
                ? this.getPlatformSideForActiveCab(nextSt)
                : this.isSingleTrack && this.tram.activeCab === 'B'
                  ? 'LEFT'
                  : 'RIGHT';
        const doorSide = atPlat ? this.getPlatformSideForActiveCab(atPlat) : currentSide;
        const doorCount = this.getDoorCount();
        const doorIdx = Math.min(2, doorCount - 1);
        const doorNum = doorCount - doorIdx;
        this.tram.blockedDoorIndex = doorIdx;
        this.tram.blockedDoorSide = doorSide;
        this.tram.doorForceCloseNeeded = true;
        this.blockedAutoClearTimer = 999;
        this.activeIncidentDoorTarget = { index: doorIdx, side: doorSide };
        incident = {
          id: this.bannerSeq++,
          kind,
          title: `Défaut capteur porte latérale ${doorSide === 'LEFT' ? 'G' : 'D'}${doorNum}`,
          stationContext,
          radioPrompt: `PCC ${this.lineId} : Défaut capteur visible au synoptique sur la porte n°${doorNum} (${doorSide === 'LEFT' ? 'gauche' : 'droite'}). Action souhaitée ?`,
          severity: 'WARNING',
          triggeredAtSimSec: this.telemetry.simTimeSec,
          expiresAtSimSec: this.telemetry.simTimeSec + 45,
          options: [
            {
              id: 'intervention-conducteur',
              label: 'Sortir fermer & verrouiller manuellement (Carré)',
              summary: `Procédure complète sur le quai : sortir de cabine et isoler P${doorNum}.`,
              delayImpactLabel: 'Manuel quai',
              delayImpactSec: 0,
              holdSec: 0,
              comfortDelta: 2,
              outcomeText:
                `Procédure manuelle conducteur engagée : sortez sur le quai pour verrouiller la porte n°${doorNum}.`,
            },
            {
              id: 'isoler-porte',
              label: 'Intervention agent RATP sur quai pour isoler P4',
              summary: 'Neutralisation du vantail par l’équipe d’intervention (45s réel).',
              delayImpactLabel: '+45s réel',
              delayImpactSec: 45,
              holdSec: 45,
              comfortDelta: 1,
              outcomeText:
                'Agent d’intervention sur porte n°4 : vantail isolé en sécurité.',
            },
            {
              id: 'interrompre-parcelle',
              label: 'Interrompre la parcelle & maintenir le reste de la ligne',
              summary: 'Immobilise la section et retourne les autres rames en diagonale aux terminus provisoires.',
              delayImpactLabel: 'Coupure locale',
              delayImpactSec: 900,
              holdSec: 0,
              comfortDelta: 1,
              outcomeText: 'Section coupée pour dépannage rame ; reste de la ligne exploité en terminus provisoires.',
            },
            {
              id: 'rearmement',
              label: 'Réarmement boucle de sécurité depuis cabine',
              summary: 'Réinitialisation rapide depuis la cabine sous contrôle (15s réel).',
              delayImpactLabel: '+15s réel',
              delayImpactSec: 15,
              holdSec: 15,
              comfortDelta: 0,
              outcomeText:
                'Boucle sécurité porte n°4 réarmée avec succès.',
            },
          ],
        };
        break;
      }
      default: {
        const obsIx = targetObsIx!;
        const obsS = obsIx.s;
        const obsDist = Math.max(40, Math.round(obsS - this.tram.s));
        this.activeIncidentTargetIxId = obsIx.id;
        this.visibleIncidents.push({
          id: `inc-veh-${this.bannerSeq}`,
          incidentKind: 'ENCOMBREMENT_VOIE',
          kind: 'BLOCKING_VEHICLE',
          s: obsS,
          lateralX: 0.72,
          label: `Utilitaire bloqué (${obsIx.name})`,
          phase: 'PROBLEM',
          remainingSec: 999,
          totalSec: 999,
        });
        incident = {
          id: this.bannerSeq++,
          kind: 'ENCOMBREMENT_VOIE',
          title: `Utilitaire bloquant à ${obsIx.name} (~${obsDist} m)`,
          stationContext,
          radioPrompt: `PCC ${this.lineId} : Un utilitaire empiète directement sur les rails au carrefour ${obsIx.name} (~${obsDist} m devant vous). Quelle décision prenez-vous ?`,
          severity: 'WARNING',
          triggeredAtSimSec: this.telemetry.simTimeSec,
          expiresAtSimSec: this.telemetry.simTimeSec + 45,
          options: [
            {
              id: 'police-municipale',
              label: 'Arrêt et attendre dégagement police municipale',
              summary: 'Intervention police visible au carrefour pour évacuer le véhicule (1m20s réel).',
              delayImpactLabel: '+1m20s réel',
              delayImpactSec: 80,
              holdSec: 80,
              comfortDelta: 2,
              outcomeText:
                'Police municipale sur place : utilitaire dégagé hors du carrefour.',
            },
            {
              id: 'interrompre-parcelle',
              label: 'Interrompre cette parcelle & limiter aux terminus provisoires',
              summary: 'Ferme votre section et retourne les autres trams en diagonale de part et d’autre.',
              delayImpactLabel: 'Coupure locale',
              delayImpactSec: 900,
              holdSec: 0,
              comfortDelta: 1,
              outcomeText: 'Section coupée pendant le dégagement ; trafic maintenu sur les tronçons ouverts.',
            },
            {
              id: 'marche-vue-gong',
              label: 'Franchir au pas (15 km/h) avec gong préventif',
              summary: 'L’utilitaire se décale légèrement : passage prudent au pas.',
              delayImpactLabel: 'Au pas 15 km/h',
              delayImpactSec: 0,
              holdSec: 0,
              comfortDelta: 0,
              speedLimitCapKmh: 15,
              speedCapDurationSec: 25,
              outcomeText:
                'Franchissement à vue 15 km/h validé pendant le dégagement.',
            },
            {
              id: 'regulation-quai',
              label: 'Retenue courte le temps que le conducteur dégage',
              summary: 'Attente de sécurité avant reprise en ligne (50s réel).',
              delayImpactLabel: '+50s réel',
              delayImpactSec: 50,
              holdSec: 50,
              comfortDelta: 1,
              outcomeText:
                'Carrefour dégagé par le conducteur du véhicule.',
            },
          ],
        };
        break;
      }
    }

    this.activeRadioIncident = incident;
    if (this.tram.controlMode === 'DRIVING') {
      audioEngine.playRadioChirp(false);
    }
    this.pushToast(`APPEL RADIO PCC : ${incident.title} — Répondez sur le SAEIV`, 'WARNING');
  }

  public stepNotch(delta: number) {
    const nextNotch = Math.max(-4, Math.min(4, this.tram.notch + delta));
    this.setThrottleCommand(nextNotch / 4);
  }

  public triggerEmergencyBrake(reason = 'Freinage d’urgence conducteur') {
    if (this.tram.isEmergencyBrake) return;
    this.tram.isEmergencyBrake = true;
    this.tram.emergencyReason = reason;
    this.tram.throttleCommand = -1;
    this.tram.notch = -4;
    this.telemetry.emergencyStops += 1;
    if (this.tram.controlMode === 'DRIVING') {
      audioEngine.playEmergencyAlarm();
    }
    this.pushToast(`ARRÊT D'URGENCE : ${reason}`, 'CRITICAL');
  }

  public releaseEmergencyBrake() {
    if (this.tram.speedKmh > 1) {
      this.pushToast("Attendez l'arrêt complet pour réarmer le FU.", 'WARNING');
      return;
    }
    this.tram.isEmergencyBrake = false;
    this.tram.emergencyReason = null;
    this.tram.trackBrakesActive = false;
    this.tram.throttleCommand = 0;
    this.tram.notch = 0;
    this.pushToast('Freinage d’urgence réarmé.', 'INFO');
  }

  private handleStationPlatformDoorArrival(platform: RouteStation) {
    const activeTerm = this.getActiveTerminusStation();
    if (this.evacuatedEmptyRun && platform.id !== activeTerm.id && this.tram.passengerCount === 0) {
      this.pushToast(
        `Rame évacuée (HLP) : poursuivez sans arrêt jusqu’à l’aiguillage de ${activeTerm.name}.`,
        'INFO'
      );
    }
    this.serveStationArrival(platform);
    const isPlayerCabATp = this.tram.activeCab === 'A' && platform.id === this.playerShortTurnStationId;
    const isPlayerCabBTp = this.tram.activeCab === 'B' && platform.id === this.playerShortTurnStationId;
    const isFinalTerm =
      (this.tram.activeCab === 'A' &&
        (platform.order === this.stations.length ||
          platform.id === this.pccRegulation.provisionalTerminusId ||
          isPlayerCabATp)) ||
      (this.tram.activeCab === 'B' && (platform.order === 1 || isPlayerCabBTp));
    if (isFinalTerm) {
      if (this.tram.onDepartureTrack) {
        this.tram.terminusPhase = 'AT_DEPARTURE_PLATFORM';
        if (this.tram.returnDepartureSimSec === null) {
          this.tram.returnDepartureSimSec =
            isPlayerCabATp || isPlayerCabBTp
              ? this.telemetry.simTimeSec + 18
              : this.computePlayerReturnDepartureSec(false);
        }
        if (this.tram.activeCab === 'A') {
          this.initReturnSchedule(this.tram.returnDepartureSimSec);
        }
        const remPause = Math.max(
          0,
          Math.round(this.tram.returnDepartureSimSec - this.telemetry.simTimeSec)
        );
        this.tram.departureCountdownSec = remPause;
        this.tram.departureAuthorized = remPause <= 0;
        if (this.tram.activeCab === 'A') {
          if (this.playerShortTurnStationId && platform.id === this.playerShortTurnStationId) {
            this.pushToast(
              'Quai de départ (TP) : descente puis embarquement sur place avant inversion en Cabine B.',
              'INFO'
            );
          } else {
            this.pushToast(
              'Quai de départ (diagonale) : descente puis embarquement sur place — inversez de cabine pour repartir à l’heure.',
              'INFO'
            );
          }
        } else {
          this.pushToast('Embarquement au quai de départ — suivez l’horaire SAEIV.', 'INFO');
        }
      } else {
        this.tram.terminusPhase = this.isSingleTrack ? 'AT_DEPARTURE_PLATFORM' : 'AT_ARRIVAL_PLATFORM';
        if (this.tram.returnDepartureSimSec === null) {
          this.tram.returnDepartureSimSec =
            isPlayerCabATp || isPlayerCabBTp
              ? this.telemetry.simTimeSec + 18
              : this.computePlayerReturnDepartureSec(!this.isSingleTrack);
        }
      }
    }
  }

  private isSideAuthorized(side: DoorSide): boolean {
    return this.tram.authorizedSide === side || this.tram.authorizedSide === 'BOTH';
  }

  private getDoorDemandActive(atStation: RouteStation | null): boolean {
    if (!atStation) return false;
    const activeTermSt = this.getActiveTerminusStation();
    const isArrivalTermStop =
      !this.tram.onDepartureTrack &&
      ((atStation.id === activeTermSt.id && this.tram.activeCab === 'A') ||
        ((atStation.order === 1 || atStation.id === this.playerShortTurnStationId) &&
          this.tram.activeCab === 'B'));
    if (this.activeStopAlightLeft > 0) return true;
    return (
      !isArrivalTermStop &&
      !this.evacuatedEmptyRun &&
      atStation.platformPassengers > 0 &&
      this.tram.passengerCount < this.tram.maxPassengers
    );
  }

  private seedPassengerDoorButtons(side: DoorSide, atStation: RouteStation | null) {
    if (!this.getDoorDemandActive(atStation)) return;
    const iso = side === 'LEFT' ? this.tram.isolatedLeftDoors : this.tram.isolatedRightDoors;
    const states = side === 'LEFT' ? this.tram.doorLeftStates : this.tram.doorRightStates;
    const requests = side === 'LEFT' ? this.tram.doorLeftRequests : this.tram.doorRightRequests;
    const candidates: number[] = [];
    for (let d = 0; d < this.getDoorCount(); d++) {
      if (!iso[d] && states[d] === 'CLOSED') {
        candidates.push(d);
      }
    }
    if (candidates.length === 0) return;
    const demandCount =
      this.activeStopAlightLeft + (atStation ? Math.min(40, atStation.platformPassengers) : 0);
    const desiredPresses = Math.min(
      candidates.length,
      demandCount >= 22 ? 3 : demandCount >= 7 ? 2 : 1
    );
    // Mélange léger pour simuler des appuis naturels à différentes portes
    const pool = [...candidates];
    for (let i = 0; i < desiredPresses; i++) {
      const pickIdx = Math.floor(Math.random() * pool.length);
      const d = pool.splice(pickIdx, 1)[0];
      requests[d] = true;
    }
    this.doorDemandCooldownSec = 0.25;
  }

  private handleAllDoorsClosedAndLocked(atStation: RouteStation | null) {
    const activeTermSt = this.getActiveTerminusStation();
    if (!atStation) return;
    atStation.actualDepartureSec = this.telemetry.simTimeSec;
    if (this.tram.activeCab === 'B') {
      atStation.lastServedOppSimSec = this.telemetry.simTimeSec;
      if (
        atStation.id === activeTermSt.id &&
        !this.playerEarlyReliefDeparture &&
        this.tram.terminusPhase !== 'AT_DEPARTURE_PLATFORM'
      ) {
        this.lastTrack2DepartSimSec = this.telemetry.simTimeSec;
      }
    } else {
      atStation.lastServedSimSec = this.telemetry.simTimeSec;
      if (
        atStation.order === 1 &&
        !this.playerEarlyReliefDeparture &&
        this.tram.terminusPhase !== 'AT_DEPARTURE_PLATFORM'
      ) {
        this.lastTrack1DepartSimSec = this.telemetry.simTimeSec;
      }
    }
    this.playerEarlyReliefDeparture = false;
    const isPlayerPersonalCabATp =
      this.tram.activeCab === 'A' &&
      this.playerShortTurnStationId !== null &&
      atStation.id === this.playerShortTurnStationId &&
      this.pccRegulation.provisionalTerminusId !== atStation.id;
    const isPlayerPersonalCabBTp =
      this.tram.activeCab === 'B' &&
      this.playerShortTurnStationId !== null &&
      atStation.id === this.playerShortTurnStationId;

    if (this.isSingleTrack) {
      const termName = activeTermSt.name;
      const origName = this.stations[0]?.name ?? 'Esbly';
      if (atStation.id === activeTermSt.id && this.tram.activeCab === 'A') {
        this.tram.terminusPhase = 'AT_DEPARTURE_PLATFORM';
        this.tram.onDepartureTrack = true;
        if (this.tram.returnDepartureSimSec === null) {
          this.tram.returnDepartureSimSec = this.computePlayerReturnDepartureSec(false);
        }
        if (this.sandbox.aiPlayerTramAutopilot) {
          this.applyCabSwitchGeometryAndSchedule('B', true);
        } else {
          this.pushToast(
            `Terminus ${termName} : retournement à quai. Éteignez la cabine (P) et passez en Cabine B pour repartir.`,
            'INFO'
          );
        }
        return;
      } else if (atStation.order === 1 && this.tram.activeCab === 'B') {
        this.tram.terminusPhase = 'AT_DEPARTURE_PLATFORM';
        this.tram.onDepartureTrack = false;
        if (this.tram.returnDepartureSimSec === null) {
          this.tram.returnDepartureSimSec = this.computePlayerReturnDepartureSec(false);
        }
        if (this.sandbox.aiPlayerTramAutopilot) {
          this.applyCabSwitchGeometryAndSchedule('A', true);
        } else {
          this.pushToast(
            `Terminus ${origName} : retournement à quai. Éteignez la cabine (P) et passez en Cabine A pour repartir.`,
            'INFO'
          );
        }
        return;
      }
    }

    if (atStation.id === activeTermSt.id && this.tram.activeCab === 'A') {
      if (!this.tram.onDepartureTrack) {
        if (this.playerLockedToOrlyDepot && this.direction === 'SOUTHBOUND' && !this.isSingleTrack) {
          this.tram.tiroirBranch = 1;
          this.tram.terminusPhase = 'SHUNT_TO_TIROIR';
          this.tram.tiroirEntrySimSec = this.telemetry.simTimeSec;
          this.tram.tiroirShuntOpen = this.isTerminusTiroirEntryOpen(activeTermSt.s, 'PLAYER');
          this.tram.returnDepartureSimSec = null;
          this.tram.departureCountdownSec = null;
          this.tram.departureAuthorized = false;
          this.evacuatedEmptyRun = true;
          this.sielCache.clear();
          this.pushToast(
            'Fin de service : aiguillage verrouillé Voie 1 directe vers le dépôt d’Orly (retournement désactivé).',
            'INFO'
          );
        } else if (isPlayerPersonalCabATp && atStation.order < this.stations.length) {
          this.tram.terminusPhase = 'AT_ARRIVAL_PLATFORM';
          if (this.tram.returnDepartureSimSec === null) {
            this.tram.returnDepartureSimSec = this.telemetry.simTimeSec + 18;
          }
          this.pushToast(
            `Terminus provisoire ${atStation.name} : éteignez le tram et passez en Cabine B pour repartir.`,
            'INFO'
          );
        } else {
          const entryAspect = this.getTerminusTiroirEntryAspect(activeTermSt.s, 'PLAYER');
          this.tram.tiroirBranch = entryAspect === 'ORANGE_DIAGONAL' ? 2 : 1;
          this.tram.terminusPhase = 'SHUNT_TO_TIROIR';
          this.tram.tiroirEntrySimSec = this.telemetry.simTimeSec;
          this.tram.tiroirShuntOpen = entryAspect !== 'RED_HORIZONTAL';
          if (this.tram.returnDepartureSimSec === null) {
            this.tram.returnDepartureSimSec = this.computePlayerReturnDepartureSec(true);
          }
          this.pushToast(
            this.tram.tiroirBranch === 2
              ? 'Tiroir Voie 2 déviée ouvert — avancez dans la voie de rangement parallèle (+92 m).'
              : 'Tiroir Voie 1 directe ouvert — avancez tout droit jusqu’au repère TIROIR (+92 m).',
            'INFO'
          );
        }
      } else if (this.sandbox.aiPlayerTramAutopilot) {
        this.applyCabSwitchGeometryAndSchedule('B', true);
      }
    } else if ((atStation.order === 1 || isPlayerPersonalCabBTp) && this.tram.activeCab === 'B') {
      if (!this.tram.onDepartureTrack) {
        if (this.playerLockedToOrlyDepot && this.direction === 'NORTHBOUND' && !this.isSingleTrack && atStation.order === 1) {
          this.tram.tiroirBranch = 1;
          this.tram.terminusPhase = 'SHUNT_TO_TIROIR';
          this.tram.tiroirEntrySimSec = this.telemetry.simTimeSec;
          this.tram.tiroirShuntOpen = this.isOriginTiroirEntryOpen('PLAYER');
          this.tram.returnDepartureSimSec = null;
          this.tram.departureCountdownSec = null;
          this.tram.departureAuthorized = false;
          this.evacuatedEmptyRun = true;
          this.sielCache.clear();
          this.pushToast(
            'Fin de service : aiguillage verrouillé Voie 1 directe vers le dépôt d’Orly (retournement désactivé).',
            'INFO'
          );
        } else if (isPlayerPersonalCabBTp && atStation.order > 1) {
          this.tram.terminusPhase = 'AT_ARRIVAL_PLATFORM';
          if (this.tram.returnDepartureSimSec === null) {
            this.tram.returnDepartureSimSec = this.telemetry.simTimeSec + 18;
          }
          this.pushToast(
            `Terminus provisoire ${atStation.name} : éteignez le tram et passez en Cabine A pour repartir.`,
            'INFO'
          );
        } else {
          const entryAspect = this.getOriginTiroirEntryAspect('PLAYER');
          this.tram.tiroirBranch = entryAspect === 'ORANGE_DIAGONAL' ? 2 : 1;
          this.tram.terminusPhase = 'SHUNT_TO_TIROIR';
          this.tram.tiroirEntrySimSec = this.telemetry.simTimeSec;
          this.tram.tiroirShuntOpen = entryAspect !== 'RED_HORIZONTAL';
          if (this.tram.returnDepartureSimSec === null) {
            this.tram.returnDepartureSimSec = this.computePlayerReturnDepartureSec(true);
          }
          this.pushToast(
            this.tram.tiroirBranch === 2
              ? 'Tiroir origine Voie 2 déviée ouvert — avancez jusqu’au repère TIROIR pour rebrousser.'
              : 'Tiroir origine Voie 1 directe ouvert — avancez jusqu’au repère TIROIR pour rebrousser.',
            'INFO'
          );
        }
      } else if (this.sandbox.aiPlayerTramAutopilot) {
        this.applyCabSwitchGeometryAndSchedule('A', true);
      }
    } else if (
      (this.tram.activeCab === 'B' || this.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM') &&
      this.tram.departureAuthorized
    ) {
      if (this.tram.activeCab === 'A' && atStation.order === 1) {
        atStation.served = true;
        this.nextStationIndex = Math.min(this.stations.length - 1, 1);
      } else if (this.tram.activeCab === 'B' && atStation.id === activeTermSt.id) {
        this.returnServedIds.add(atStation.id);
      }
      this.tram.terminusPhase = this.tram.activeCab === 'B' ? 'RETURN_READY' : 'NONE';
      this.pushToast('Portes fermées & verrouillées — Départ autorisé !', 'INFO');
    }
  }

  private syncAggregateDoorState(atStation: RouteStation | null) {
    let anyOpen = false;
    let anyOpening = false;
    let anyClosing = false;
    let leftActive = false;
    let rightActive = false;

    for (let d = 0; d < this.getDoorCount(); d++) {
      const ls = this.tram.doorLeftStates[d];
      const rs = this.tram.doorRightStates[d];
      if (ls !== 'CLOSED') leftActive = true;
      if (rs !== 'CLOSED') rightActive = true;
      if (ls === 'OPEN' || rs === 'OPEN') anyOpen = true;
      else if (ls === 'OPENING' || rs === 'OPENING') anyOpening = true;
      else if (ls === 'CLOSING' || rs === 'CLOSING') anyClosing = true;
    }

    const nextState: TramState['doorState'] = anyOpen
      ? 'OPEN'
      : anyOpening
        ? 'OPENING'
        : anyClosing
          ? 'CLOSING'
          : 'CLOSED';

    this.tram.doorState = nextState;
    if (nextState === 'CLOSED') {
      this.tram.openSide = null;
      this.tram.doorCloseSlowed = false;
      if (this.pendingLockOnClose && !this.tram.doorsLocked && this.tram.authorizedSide === null) {
        this.tram.doorsLocked = true;
        this.pendingLockOnClose = false;
        this.tram.doorForceCloseNeeded = false;
        this.tram.doorManualFixNeeded = false;
        this.tram.doorManualPhase = 'NONE';
        this.stationDoorFailCount = 0;
        this.tram.forceCloseAttempts = 0;
        this.handleAllDoorsClosedAndLocked(atStation);
      }
    } else {
      this.tram.openSide =
        leftActive && rightActive
          ? 'BOTH'
          : leftActive
            ? 'LEFT'
            : rightActive
              ? 'RIGHT'
              : (this.tram.authorizedSide ?? this.tram.openSide);
    }
  }

  private armStationExitSignalForPlatform(platform: RouteStation | null) {
    if (!platform) return;
    const exitIx = this.intersections.find(
      (ix) => ix.kind === 'STATION_EXIT' && ix.stationId === platform.id
    );
    if (!exitIx) return;
    this.exitSigArmedId = exitIx.id;
    this.exitSigElapsedSec = 0;
    if (this.exitSigTimedOutId === exitIx.id) {
      this.exitSigTimedOutId = null;
    }
  }

  private beginSideClosing(side: DoorSide | 'BOTH', lockOnClose: boolean, forced = false) {
    const platform = this.findPlatformAtTram();
    if (side === 'BOTH') {
      this.tram.authorizedSide = null;
    }
    const wasForcedReclose =
      forced || this.tram.blockedDoorIndex !== null || this.tram.doorForceCloseNeeded;
    if (wasForcedReclose) {
      this.tram.blockedDoorIndex = null;
      this.tram.blockedDoorSide = null;
      this.tram.doorForceCloseNeeded = false;
      this.blockedAutoClearTimer = 0;
      this.activeIncident = null;
      if (forced) {
        this.telemetry.incidentsResolved += 1;
      }
    }
    const crowdStress = Math.max(
      this.tram.passengerCount / Math.max(1, this.tram.maxPassengers),
      platform ? platform.platformPassengers / 85 : 0
    );
    if (lockOnClose) {
      this.pendingLockOnClose = true;
      // Le signal de sortie s'active uniquement sur demande normale de fermeture avec verrouillage (pas fermeture auto sans verrou)
      this.armStationExitSignalForPlatform(platform);
    }
    this.tram.doorCloseSlowed = !forced && crowdStress > 0.72;
    this.tram.doorTimer = forced ? 2.2 : 6.0;
    const signalDelaySec = forced ? 0.55 : 2.2;

    let anyClosingStarted = false;
    const applySide = (s: DoorSide) => {
      const states = s === 'LEFT' ? this.tram.doorLeftStates : this.tram.doorRightStates;
      const requests = s === 'LEFT' ? this.tram.doorLeftRequests : this.tram.doorRightRequests;
      const idle = s === 'LEFT' ? this.doorLeftIdleTimers : this.doorRightIdleTimers;
      const sigDelay = s === 'LEFT' ? this.doorCloseSignalDelayLeft : this.doorCloseSignalDelayRight;
      for (let d = 0; d < this.getDoorCount(); d++) {
        requests[d] = false;
        idle[d] = 0;
        if (states[d] === 'OPEN' || states[d] === 'OPENING') {
          states[d] = 'CLOSING';
          sigDelay[d] = signalDelaySec;
          anyClosingStarted = true;
        }
      }
    };
    if (side === 'LEFT' || side === 'BOTH') applySide('LEFT');
    if (side === 'RIGHT' || side === 'BOTH') applySide('RIGHT');

    if (anyClosingStarted) {
      this.tram.doorState = 'CLOSING';
      if (forced) {
        audioEngine.playHarshForceCloseSound(
          this.getPlayerTramSpatialScale(100),
          this.sandbox.timeScale
        );
      } else {
        audioEngine.playDoorChime(
          true,
          this.getPlayerTramSpatialScale(95),
          this.sandbox.timeScale
        );
      }
    }
    this.syncAggregateDoorState(platform);
  }

  private beginDoorClosing(lockOnClose: boolean, forced = false) {
    this.beginSideClosing(this.tram.openSide ?? 'BOTH', lockOnClose, forced);
  }

  public setDoorOpenMode(mode: DoorOpenMode) {
    if (this.tram.doorOpenMode === mode) return;
    this.tram.doorOpenMode = mode;
    if (
      mode === 'AUTO' &&
      this.tram.speedKmh <= 0.6 &&
      this.tram.powered &&
      !this.tram.doorsLocked &&
      this.tram.authorizedSide !== null &&
      !this.tram.doorManualFixNeeded
    ) {
      let openedAny = false;
      const openAllOnSide = (side: DoorSide) => {
        const iso = side === 'LEFT' ? this.tram.isolatedLeftDoors : this.tram.isolatedRightDoors;
        const states = side === 'LEFT' ? this.tram.doorLeftStates : this.tram.doorRightStates;
        const requests = side === 'LEFT' ? this.tram.doorLeftRequests : this.tram.doorRightRequests;
        const busy = side === 'LEFT' ? this.doorLeftBusyTimers : this.doorRightBusyTimers;
        const idle = side === 'LEFT' ? this.doorLeftIdleTimers : this.doorRightIdleTimers;
        const sigDelay = side === 'LEFT' ? this.doorCloseSignalDelayLeft : this.doorCloseSignalDelayRight;
        for (let d = 0; d < this.getDoorCount(); d++) {
          if (!iso[d] && (states[d] === 'CLOSED' || states[d] === 'CLOSING')) {
            states[d] = 'OPENING';
            requests[d] = false;
            busy[d] = 1.2;
            idle[d] = 0;
            sigDelay[d] = 0;
            openedAny = true;
          }
        }
      };
      if (this.tram.authorizedSide === 'LEFT' || this.tram.authorizedSide === 'BOTH') {
        openAllOnSide('LEFT');
      }
      if (this.tram.authorizedSide === 'RIGHT' || this.tram.authorizedSide === 'BOTH') {
        openAllOnSide('RIGHT');
      }
      if (openedAny) {
        this.pendingLockOnClose = false;
        this.tram.doorTimer = Math.max(this.tram.doorTimer, 2.6);
        audioEngine.playDoorChime(false, this.getPlayerTramSpatialScale(95), this.sandbox.timeScale);
      }
      this.syncAggregateDoorState(this.findPlatformAtTram());
    } else if (
      mode === 'MANUAL' &&
      this.tram.speedKmh <= 0.6 &&
      this.tram.powered &&
      !this.tram.doorsLocked &&
      this.tram.authorizedSide !== null
    ) {
      const plat = this.findPlatformAtTram();
      if (this.tram.authorizedSide === 'LEFT' || this.tram.authorizedSide === 'BOTH') {
        this.seedPassengerDoorButtons('LEFT', plat);
      }
      if (this.tram.authorizedSide === 'RIGHT' || this.tram.authorizedSide === 'BOTH') {
        this.seedPassengerDoorButtons('RIGHT', plat);
      }
    }
    this.pushToast(
      mode === 'AUTO'
        ? 'Mode portes : Ouverture automatique de toutes les portes.'
        : 'Mode portes : Ouverture manuelle par les voyageurs (boutons).',
      'INFO'
    );
  }

  public toggleDoorOpenMode() {
    this.setDoorOpenMode(this.tram.doorOpenMode === 'AUTO' ? 'MANUAL' : 'AUTO');
  }

  public setDoorAutoCloseEnabled(enabled: boolean) {
    if (this.tram.doorAutoCloseEnabled === enabled) return;
    this.tram.doorAutoCloseEnabled = enabled;
    if (enabled) {
      for (let d = 0; d < this.getDoorCount(); d++) {
        this.doorLeftIdleTimers[d] = 0;
        this.doorRightIdleTimers[d] = 0;
      }
      this.pushToast(
        'Fermeture auto activée (ON) : chaque porte vide se referme seule sans verrouiller.',
        'INFO'
      );
    } else {
      this.pushToast(
        'Fermeture auto désactivée (OFF) : les portes restent ouvertes jusqu’à commande conducteur.',
        'INFO'
      );
    }
  }

  public toggleDoorAutoClose() {
    this.setDoorAutoCloseEnabled(!this.tram.doorAutoCloseEnabled);
  }

  /**
   * Actionne le bouton d'ouverture voyageur sur les portes du tram.
   * Si les portes sont fermées mais non verrouillées, les ouvre immédiatement.
   */
  public pressPassengerDoorButton(side?: DoorSide, specificDoorIdx?: number) {
    if (this.tram.doorsLocked) {
      this.pushToast('Portes verrouillées : ouverture interdite par la cabine.', 'WARNING');
      return;
    }
    if (this.tram.speedKmh > 0.8) {
      this.pushToast('Ouverture interdite en circulation (> 0,5 km/h).', 'WARNING');
      return;
    }
    const platform = this.findPlatformAtTram();
    const effSide: DoorSide =
      side ??
      (this.tram.authorizedSide === 'LEFT' || this.tram.authorizedSide === 'RIGHT'
        ? this.tram.authorizedSide
        : platform
          ? this.getPlatformSideForActiveCab(platform)
          : this.tram.openSide === 'LEFT'
            ? 'LEFT'
            : this.isSingleTrack && this.tram.activeCab === 'B'
              ? 'LEFT'
              : 'RIGHT');
    const sideStates = effSide === 'LEFT' ? this.tram.doorLeftStates : this.tram.doorRightStates;
    const isoArr = effSide === 'LEFT' ? this.tram.isolatedLeftDoors : this.tram.isolatedRightDoors;
    const busy = effSide === 'LEFT' ? this.doorLeftBusyTimers : this.doorRightBusyTimers;
    const idle = effSide === 'LEFT' ? this.doorLeftIdleTimers : this.doorRightIdleTimers;
    const requests = effSide === 'LEFT' ? this.tram.doorLeftRequests : this.tram.doorRightRequests;
    const sigDelay = effSide === 'LEFT' ? this.doorCloseSignalDelayLeft : this.doorCloseSignalDelayRight;

    let anyOpened = false;
    for (let d = 0; d < this.getDoorCount(); d++) {
      if (specificDoorIdx !== undefined && d !== specificDoorIdx) continue;
      if (!isoArr[d] && sideStates[d] !== 'OPEN' && sideStates[d] !== 'OPENING') {
        sideStates[d] = 'OPENING';
        busy[d] = 1.25;
        idle[d] = 0;
        sigDelay[d] = 0;
        requests[d] = false;
        anyOpened = true;
      }
    }
    if (anyOpened) {
      this.tram.doorTimer = Math.max(this.tram.doorTimer, 3.2);
      if (!this.tram.authorizedSide) {
        this.tram.authorizedSide = effSide;
      } else if (this.tram.authorizedSide !== effSide) {
        this.tram.authorizedSide = 'BOTH';
      }
      audioEngine.playSwitchClick(true);
      const chimeScale = this.getPlayerTramSpatialScale(95);
      if (chimeScale > 0.02) audioEngine.playDoorChime(false, chimeScale, this.sandbox.timeScale);
      this.syncAggregateDoorState(platform);
      const sideWord = effSide === 'LEFT' ? 'gauche' : 'droite';
      const doorCode = specificDoorIdx !== undefined ? `${effSide === 'LEFT' ? 'G' : 'D'}${6 - specificDoorIdx}` : null;
      this.pushToast(
        doorCode
          ? `Bouton porte ${doorCode} actionné · Ouverture de la porte (${sideWord}).`
          : `Bouton porte actionné · Ouverture des portes (${sideWord}).`,
        'INFO'
      );
    }
  }

  /** Boutons 1 & 2 du pupitre à quai : Autoriser/Ouvrir Droite ou Gauche (en rappuyant : ferme & verrouille) */
  public lockDoors() {
    if (this.tram.doorState === 'CLOSED') {
      const platform = this.findPlatformAtTram();
      this.tram.doorsLocked = true;
      this.tram.authorizedSide = null;
      this.tram.openSide = null;
      this.tram.doorTimer = 0;
      this.pendingLockOnClose = false;
      this.tram.blockedDoorIndex = null;
      this.tram.blockedDoorSide = null;
      this.tram.doorForceCloseNeeded = false;
      this.tram.doorManualFixNeeded = false;
      this.tram.doorManualPhase = 'NONE';
      this.stationDoorFailCount = 0;
      this.doorOpenDurationAtStopSec = 0;
      this.tram.forceCloseAttempts = 0;
      audioEngine.playSwitchClick(true);
      if (platform) {
        const isCabB = this.tram.activeCab === 'B';
        const alreadyServed = isCabB ? this.returnServedIds.has(platform.id) : platform.served;
        if (!alreadyServed && this.tram.terminusPhase !== 'AT_ARRIVAL_PLATFORM' && this.tram.terminusPhase !== 'AT_DEPARTURE_PLATFORM') {
          this.serveStationArrival(platform);
        }
      }
      this.handleAllDoorsClosedAndLocked(platform);
      this.pushToast('Portes verrouillées — interdiction d’ouverture engagée.', 'INFO');
    }
  }

  public pressDoorSide(side: DoorSide) {
    if (this.status !== 'RUNNING' || this.tram.controlMode !== 'DRIVING') return;
    if (!this.tram.powered) {
      this.pushToast('Rame éteinte : rallumez le tram pour manœuvrer les portes.', 'WARNING');
      return;
    }
    if (this.tram.speedKmh > 0.6) {
      this.pushToast('Ouverture impossible en circulation (> 0,5 km/h).', 'WARNING');
      return;
    }
    // On autorise toujours le conducteur à rouvrir / refermer même si un blocage recommande une intervention manuelle

    // Si les portes sont fermées mais non verrouillées, le conducteur verrouille les portes pour interdire l'ouverture
    if (this.tram.doorState === 'CLOSED' && !this.tram.doorsLocked) {
      this.lockDoors();
      return;
    }

    const platform = this.findPlatformAtTram();
    const otherSide: DoorSide = side === 'LEFT' ? 'RIGHT' : 'LEFT';
    const isThisAuthorized = this.isSideAuthorized(side);
    const otherAuthorized = this.isSideAuthorized(otherSide);
    const sideStates = side === 'LEFT' ? this.tram.doorLeftStates : this.tram.doorRightStates;
    const otherStates = otherSide === 'LEFT' ? this.tram.doorLeftStates : this.tram.doorRightStates;
    const sideHasActive = sideStates.some((s) => s === 'OPEN' || s === 'OPENING');
    const otherHasActive = otherStates.some((s) => s === 'OPEN' || s === 'OPENING');

    // Si ce côté est déjà autorisé ou ouvert -> fermer & verrouiller
    if (
      isThisAuthorized ||
      sideHasActive
    ) {
      this.tram.authorizedSide = otherAuthorized || otherHasActive ? otherSide : null;
      const shouldLock = this.tram.authorizedSide === null;
      if (sideHasActive) {
        this.beginSideClosing(side, shouldLock, false);
        this.pushToast(
          shouldLock
            ? `Fermeture & verrouillage des portes (${side === 'LEFT' ? 'gauche' : 'droite'}).`
            : `Fermeture côté ${side === 'LEFT' ? 'GAUCHE' : 'DROIT'} (côté ${otherSide === 'LEFT' ? 'gauche' : 'droit'} encore autorisé).`,
          'INFO'
        );
      } else {
        if (shouldLock && !this.tram.doorsLocked) {
          this.tram.doorsLocked = true;
          this.pendingLockOnClose = false;
          audioEngine.playSwitchClick(true);
          this.handleAllDoorsClosedAndLocked(platform);
          this.pushToast('Portes verrouillées — signal de sortie de station libéré.', 'INFO');
        }
        this.syncAggregateDoorState(platform);
      }
      return;
    }

    const isoArr =
      side === 'LEFT' ? this.tram.isolatedLeftDoors : this.tram.isolatedRightDoors;
    if (isoArr.every(Boolean)) {
      this.pushToast(
        `Toutes les portes côté ${side === 'LEFT' ? 'GAUCHE' : 'DROITE'} sont isolées manuellement.`,
        'WARNING'
      );
      return;
    }

    this.tram.blockedDoorIndex = null;
    this.tram.blockedDoorSide = null;
    this.tram.doorForceCloseNeeded = false;
    this.tram.doorCloseSlowed = false;
    this.tram.forceCloseAttempts = 0;
    this.stationDoorFailCount = 0;
    this.tram.doorsLocked = false;
    this.pendingLockOnClose = false;
    this.tram.authorizedSide = otherAuthorized || otherHasActive ? 'BOTH' : side;

    if (platform) {
      const expectedSide = this.getPlatformSideForActiveCab(platform);
      if (side !== expectedSide) {
        this.pushToast(
          `Attention : le quai de ${platform.name} est côté ${expectedSide === 'LEFT' ? 'GAUCHE' : 'DROITE'} !`,
          'WARNING'
        );
      }
      this.handleStationPlatformDoorArrival(platform);
    }

    const requests = side === 'LEFT' ? this.tram.doorLeftRequests : this.tram.doorRightRequests;
    const busy = side === 'LEFT' ? this.doorLeftBusyTimers : this.doorRightBusyTimers;
    const idle = side === 'LEFT' ? this.doorLeftIdleTimers : this.doorRightIdleTimers;
    const sigDelay = side === 'LEFT' ? this.doorCloseSignalDelayLeft : this.doorCloseSignalDelayRight;

    if (this.tram.doorOpenMode === 'AUTO') {
      for (let d = 0; d < this.getDoorCount(); d++) {
        requests[d] = false;
        idle[d] = 0;
        sigDelay[d] = 0;
        if (!isoArr[d]) {
          sideStates[d] = 'OPENING';
          busy[d] = 1.25;
        }
      }
      this.tram.doorTimer = 3.0;
      audioEngine.playDoorChime(false, this.getPlayerTramSpatialScale(95), this.sandbox.timeScale);
      this.syncAggregateDoorState(platform);
    } else {
      // Ouverture manuelle par les voyageurs (boutons) : restent fermées jusqu'à appui bouton
      for (let d = 0; d < this.getDoorCount(); d++) {
        requests[d] = false;
        idle[d] = 0;
      }
      this.seedPassengerDoorButtons(side, platform);
      this.syncAggregateDoorState(platform);
      this.pushToast(
        `Ouverture ${side === 'LEFT' ? 'GAUCHE' : 'DROITE'} autorisée (mode boutons voyageurs).`,
        'INFO'
      );
    }
  }

  /** Forcer l'ouverture de toutes les portes d'un seul côté (gauche ou droite selon le quai actif) */
  public forceOpenSideDoors(preferredSide?: DoorSide) {
    if (this.status !== 'RUNNING' || this.tram.controlMode !== 'DRIVING') return;
    if (!this.tram.powered) {
      this.pushToast('Rame éteinte : rallumez le tram pour manœuvrer les portes.', 'WARNING');
      return;
    }
    if (this.tram.speedKmh > 0.6) {
      this.pushToast('Ouverture impossible en circulation (> 0,5 km/h).', 'WARNING');
      return;
    }
    const platform = this.findPlatformAtTram();
    const side: DoorSide =
      preferredSide ??
      this.tram.blockedDoorSide ??
      (this.tram.openSide === 'LEFT' || this.tram.openSide === 'RIGHT'
        ? this.tram.openSide
        : platform
          ? this.getPlatformSideForActiveCab(platform)
          : this.isSingleTrack && this.tram.activeCab === 'B'
            ? 'LEFT'
            : 'RIGHT');

    if (this.tram.blockedDoorSide === side || this.tram.blockedDoorSide === null) {
      this.tram.blockedDoorIndex = null;
      this.tram.blockedDoorSide = null;
      this.tram.doorForceCloseNeeded = false;
      this.blockedAutoClearTimer = 0;
    }
    this.tram.doorCloseSlowed = false;
    this.tram.doorsLocked = false;
    this.pendingLockOnClose = false;
    this.tram.authorizedSide = side;

    const states = side === 'LEFT' ? this.tram.doorLeftStates : this.tram.doorRightStates;
    const reqs = side === 'LEFT' ? this.tram.doorLeftRequests : this.tram.doorRightRequests;
    const idle = side === 'LEFT' ? this.doorLeftIdleTimers : this.doorRightIdleTimers;
    const sigDelay = side === 'LEFT' ? this.doorCloseSignalDelayLeft : this.doorCloseSignalDelayRight;
    const busy = side === 'LEFT' ? this.doorLeftBusyTimers : this.doorRightBusyTimers;
    const iso = side === 'LEFT' ? this.tram.isolatedLeftDoors : this.tram.isolatedRightDoors;

    for (let d = 0; d < this.getDoorCount(); d++) {
      reqs[d] = false;
      idle[d] = 0;
      sigDelay[d] = 0;
      if (!iso[d]) {
        states[d] = 'OPENING';
        busy[d] = 1.25;
      }
    }
    this.tram.doorTimer = 3.0;
    audioEngine.playDoorChime(false, this.getPlayerTramSpatialScale(95), this.sandbox.timeScale);
    const isoCount = iso.filter(Boolean).length;
    const sideLabel = side === 'LEFT' ? 'GAUCHE' : 'DROITE';
    this.pushToast(
      isoCount > 0
        ? `Ouverture forcée côté ${sideLabel} (${isoCount} porte(s) isolée(s) restent condamnées).`
        : `Ouverture forcée de toutes les portes côté ${sideLabel}.`,
      'INFO'
    );
    if (platform) {
      this.handleStationPlatformDoorArrival(platform);
    }
    this.syncAggregateDoorState(platform);
  }

  /** Compatibilité : redirige vers l'ouverture forcée du côté pertinent */
  public forceOpenAllDoors() {
    this.forceOpenSideDoors();
  }

  /** Fermeture automatique ponctuelle sans verrouiller (rétrocompatibilité) */
  public autoCloseDoorsUnlocked() {
    if (this.status !== 'RUNNING' || this.tram.controlMode !== 'DRIVING') return;
    if (!this.tram.powered) {
      this.pushToast('Rame éteinte : impossible de commander la fermeture auto.', 'WARNING');
      return;
    }
    if (this.tram.doorState !== 'OPEN' && this.tram.doorState !== 'OPENING') {
      this.pushToast('Les portes sont déjà fermées.', 'INFO');
      return;
    }
    if (this.tram.doorManualFixNeeded || this.tram.blockedDoorIndex !== null) {
      audioEngine.playDoorBlockedBeep(this.getPlayerTramSpatialScale(95), this.sandbox.timeScale);
      this.pushToast(
        'Fermeture auto impossible : une porte est bloquée ! Utilisez Forcer fermeture ou intervenez.',
        'WARNING'
      );
      return;
    }

    const atStation = this.findPlatformAtTram();
    if (this.getDoorDemandActive(atStation) && this.tram.stationDwellProgress < 0.85) {
      audioEngine.playDoorBlockedBeep(this.getPlayerTramSpatialScale(95), this.sandbox.timeScale);
      this.pushToast(
        'Passage voyageurs en cours devant les cellules : fermeture automatique impossible tant qu’un voyageur passe.',
        'WARNING'
      );
      return;
    }

    this.beginDoorClosing(false, false);
    this.pushToast(
      'Fermeture automatique lancée (sans verrouillage — signal de sortie non activé).',
      'INFO'
    );
  }

  /** Forcer la fermeture immédiate & verrouiller (dès 3 essais, propose l'intervention manuelle tout en laissant continuer) */
  public forceCloseDoors(fromAutopilot = false) {
    if (
      this.status !== 'RUNNING' ||
      (this.tram.controlMode !== 'DRIVING' && !this.sandbox.aiPlayerTramAutopilot)
    ) {
      return;
    }
    if (!this.tram.powered) {
      this.pushToast('Rame éteinte : impossible de forcer la fermeture.', 'WARNING');
      return;
    }

    const atStation = this.findPlatformAtTram();
    this.tram.authorizedSide = null;
    this.pendingLockOnClose = true;
    // Active le signal de sortie dès la demande de fermeture (même si une porte reste bloquée)
    this.armStationExitSignalForPlatform(atStation);

    if (this.tram.doorState === 'CLOSED') {
      if (!this.tram.doorsLocked) {
        this.tram.doorsLocked = true;
        this.pendingLockOnClose = false;
        audioEngine.playSwitchClick(true);
        this.handleAllDoorsClosedAndLocked(atStation);
        this.pushToast('Portes verrouillées.', 'INFO');
      }
      return;
    }

    const activeTermSt = this.getActiveTerminusStation();
    const isArrivalTermStop =
      atStation !== null &&
      !this.tram.onDepartureTrack &&
      ((atStation.id === activeTermSt.id && this.tram.activeCab === 'A') ||
        (atStation.order === 1 && this.tram.activeCab === 'B'));
    const closedEarlyOrCrowded =
      this.tram.blockedDoorIndex !== null ||
      this.tram.stationDwellProgress < 0.82 ||
      this.tram.passengerCount >= Math.round(this.tram.maxPassengers * 0.82) ||
      (atStation !== null && !isArrivalTermStop && atStation.platformPassengers > 8);

    this.tram.forceCloseAttempts += 1;
    const attempt = this.tram.forceCloseAttempts;

    const loadNorm = Math.min(
      1,
      Math.max(
        this.tram.passengerCount / 300,
        (this.tram.passengerCount / Math.max(1, this.tram.maxPassengers)) * 0.92
      )
    );
    const expLoad = (Math.exp(4.2 * loadNorm) - 1) / (Math.exp(4.2) - 1);
    const openDurFactor = Math.min(
      0.22,
      Math.max(0, (this.doorOpenDurationAtStopSec - 8) / 38) * 0.22
    );
    const baseForceRisk = Math.min(
      0.92,
      (this.tram.blockedDoorIndex !== null ? 0.34 : 0.14) +
        0.38 * expLoad +
        openDurFactor +
        (closedEarlyOrCrowded ? 0.12 : 0)
    );
    const attemptFactor = attempt <= 1 ? 1.0 : attempt === 2 ? 0.62 : Math.max(0.18, 0.38 - (attempt - 3) * 0.05);
    const jamChance = this.sandbox.aiPlayerTramAutopilot
      ? 0
      : Math.min(0.88, baseForceRisk * attemptFactor);

    if (Math.random() < jamChance) {
      this.stationDoorFailCount = attempt;
      const defaultSide: DoorSide =
        this.tram.openSide === 'LEFT'
          ? 'LEFT'
          : this.tram.openSide === 'RIGHT'
            ? 'RIGHT'
            : atStation
              ? this.getPlatformSideForActiveCab(atStation)
              : 'RIGHT';
      const blockedSide = this.tram.blockedDoorSide ?? defaultSide;
      const isoList =
        blockedSide === 'LEFT' ? this.tram.isolatedLeftDoors : this.tram.isolatedRightDoors;
      let blockedIdx = this.tram.blockedDoorIndex ?? 1 + Math.floor(Math.random() * 4);
      if (isoList[blockedIdx]) {
        const freeIdx = isoList.findIndex((x) => !x);
        if (freeIdx >= 0) blockedIdx = freeIdx;
      }
      const doorNum = 6 - blockedIdx;
      const sideChar = blockedSide === 'LEFT' ? 'G' : 'D';
      this.tram.blockedDoorIndex = blockedIdx;
      this.tram.blockedDoorSide = blockedSide;
      this.tram.doorForceCloseNeeded = true;
      const blockedStates =
        blockedSide === 'LEFT' ? this.tram.doorLeftStates : this.tram.doorRightStates;
      blockedStates[blockedIdx] = 'OPEN';
      this.tram.doorState = 'OPEN';
      this.tram.doorTimer = 0;
      audioEngine.playDoorBlockedBeep(this.getPlayerTramSpatialScale(95), this.sandbox.timeScale);

      if (attempt >= 3) {
        this.tram.doorManualFixNeeded = true;
        this.tram.doorManualPhase = 'UNBLOCK_PAX';
        this.blockedAutoClearTimer = 999999;
        this.activeIncident = `Porte ${sideChar}${doorNum} bloquée (${attempt} essais) — Sortie manuelle conseillée ou continuez à forcer`;
        this.pushToast(
          `Porte ${sideChar}${doorNum} toujours bloquée (${attempt} essais) : vous pouvez descendre la fermer manuellement ou continuer à forcer la fermeture.`,
          'WARNING'
        );
      } else {
        this.tram.doorManualFixNeeded = false;
        this.tram.doorManualPhase = 'NONE';
        this.blockedAutoClearTimer = 14 + Math.random() * 4.0;
        this.activeIncident = `Fermeture forcée (essai ${attempt}) gênée sur ${sideChar}${doorNum} — Réessayez Forcer fermeture`;
        this.pushToast(
          `Échec (essai ${attempt}) : la porte ${sideChar}${doorNum} reste coincée par un obstacle. Répétez Forcer fermeture.`,
          'WARNING'
        );
      }
      return;
    }

    this.tram.doorManualFixNeeded = false;
    this.tram.doorManualPhase = 'NONE';
    this.beginSideClosing('BOTH', true, true);
    this.pushToast('Fermeture forcée réussie — verrouillage des vantaux engagé.', 'INFO');
  }

  public toggleDoors(requestedSide?: DoorSide, fromAutopilot = false) {
    if (
      this.status !== 'RUNNING' ||
      (this.tram.controlMode !== 'DRIVING' && !(fromAutopilot && this.sandbox.aiPlayerTramAutopilot))
    ) {
      return;
    }
    if (!this.tram.powered) {
      this.pushToast('Rame éteinte : rallumez le tram pour manœuvrer les portes.', 'WARNING');
      return;
    }
    if (this.tram.speedKmh > 0.6) {
      this.pushToast('Ouverture impossible en circulation (> 0,5 km/h).', 'WARNING');
      return;
    }

    const platform = this.findPlatformAtTram();
    if (this.tram.doorState === 'CLOSED') {
      if (!this.tram.doorsLocked && (!requestedSide || fromAutopilot || this.tram.authorizedSide === null)) {
        this.tram.authorizedSide = null;
        this.tram.doorsLocked = true;
        this.pendingLockOnClose = false;
        audioEngine.playSwitchClick(true);
        this.handleAllDoorsClosedAndLocked(platform);
        this.pushToast('Portes verrouillées — signal de sortie libéré.', 'INFO');
        return;
      }
      const expectedSide = platform
        ? this.getPlatformSideForActiveCab(platform)
        : this.isSingleTrack && this.tram.activeCab === 'B'
          ? 'LEFT'
          : 'RIGHT';
      const side = requestedSide ?? expectedSide;
      if (platform && side !== expectedSide && !fromAutopilot) {
        this.pushToast(
          `Attention : le quai de ${platform.name} est à ${expectedSide === 'LEFT' ? 'GAUCHE' : 'DROITE'} !`,
          'WARNING'
        );
        return;
      }
      this.tram.blockedDoorIndex = null;
      this.tram.blockedDoorSide = null;
      this.tram.doorForceCloseNeeded = false;
      this.tram.doorCloseSlowed = false;
      this.tram.forceCloseAttempts = 0;
      this.stationDoorFailCount = 0;
      this.tram.doorsLocked = false;
      this.pendingLockOnClose = false;
      this.tram.authorizedSide = side;
      if (platform) {
        this.handleStationPlatformDoorArrival(platform);
      }
      const sideStates = side === 'LEFT' ? this.tram.doorLeftStates : this.tram.doorRightStates;
      const iso = side === 'LEFT' ? this.tram.isolatedLeftDoors : this.tram.isolatedRightDoors;
      const reqs = side === 'LEFT' ? this.tram.doorLeftRequests : this.tram.doorRightRequests;
      const busy = side === 'LEFT' ? this.doorLeftBusyTimers : this.doorRightBusyTimers;
      const idle = side === 'LEFT' ? this.doorLeftIdleTimers : this.doorRightIdleTimers;
      if (fromAutopilot || this.tram.doorOpenMode === 'AUTO') {
        for (let d = 0; d < this.getDoorCount(); d++) {
          reqs[d] = false;
          idle[d] = 0;
          if (!iso[d]) {
            sideStates[d] = 'OPENING';
            busy[d] = 1.25;
          }
        }
        this.tram.doorTimer = 3.0;
        audioEngine.playDoorChime(false, this.getPlayerTramSpatialScale(95), this.sandbox.timeScale);
      } else {
        for (let d = 0; d < this.getDoorCount(); d++) {
          reqs[d] = false;
          idle[d] = 0;
        }
        this.seedPassengerDoorButtons(side, platform);
      }
      this.syncAggregateDoorState(platform);
    } else if (this.tram.doorState === 'OPEN' || this.tram.doorState === 'OPENING') {
      if (this.tram.doorManualFixNeeded && !fromAutopilot) {
        const doorCount = this.getDoorCount();
        const doorNum = doorCount - (this.tram.blockedDoorIndex ?? Math.min(2, doorCount - 1));
        const sideChar = (this.tram.blockedDoorSide ?? 'RIGHT') === 'LEFT' ? 'G' : 'D';
        audioEngine.playDoorBlockedBeep(this.getPlayerTramSpatialScale(95), this.sandbox.timeScale);
        this.pushToast(
          `Porte ${sideChar}${doorNum} bloquée : sortez de cabine (bouton Sortir) pour dégager et verrouiller au carré !`,
          'WARNING'
        );
        return;
      }
      this.tram.authorizedSide = null;
      const shouldForce = this.tram.blockedDoorIndex !== null || this.tram.doorForceCloseNeeded;
      this.beginSideClosing('BOTH', true, shouldForce);
      if (shouldForce) {
        this.pushToast('Réouverture / fermeture forcée des portes engagée !', 'INFO');
      }
    }
  }

  public powerOffTram() {
    if (this.status !== 'RUNNING' || this.tram.controlMode !== 'DRIVING') return;
    if (this.tram.speedKmh > 0.3) {
      this.pushToast("Arrêtez complètement la rame avant d'éteindre le tram.", 'WARNING');
      return;
    }
    if (!this.canPowerOffNow()) {
      this.pushToast(
        this.tram.terminusPhase === 'AT_ARRIVAL_PLATFORM'
          ? 'Fermez les portes et avancez d’abord dans la voie de rangement.'
          : 'Ouvrez les portes au quai de départ ou arrêtez-vous en voie de rangement.',
        'WARNING'
      );
      return;
    }
    this.tram.powered = false;
    this.tram.headlights = false;
    this.tram.throttleCommand = 0;
    this.tram.notch = 0;
    this.tram.sandingActive = false;
    this.tram.wiperLevel = 0;
    audioEngine.playPowerToggle(false);
    this.pushToast('Tramway hors tension — vous pouvez maintenant sortir du siège.', 'INFO');
  }

  public powerOnTram() {
    if (this.status !== 'RUNNING' || this.tram.controlMode !== 'DRIVING') return;
    if (this.tram.powered) return;
    this.tram.powered = true;
    this.tram.headlights = true;
    this.cabLookYaw = 0;
    this.cabLookPitch = 0;
    audioEngine.playPowerToggle(true);

    if (this.playerLockedToOrlyDepot) {
      this.tram.returnDepartureSimSec = null;
      this.tram.departureCountdownSec = null;
      this.tram.departureAuthorized = false;
      this.evacuatedEmptyRun = true;
      if (this.tram.terminusPhase === 'IN_TIROIR' || this.tram.terminusPhase === 'TO_DEPOT') {
        this.tram.terminusPhase = 'TO_DEPOT';
        this.tram.tiroirEntrySimSec = undefined;
        this.tram.tiroirShuntOpen = true;
        this.pushToast(
          'Fin de service : voie verrouillée uniquement vers le dépôt d’Orly (retournement désactivé).',
          'INFO'
        );
        return;
      }
    }

    if (this.tram.activeCab === 'B') {
      const origin = this.stations[0];
      if (this.tram.returnDepartureSimSec === null) {
        this.tram.returnDepartureSimSec = this.computePlayerReturnDepartureSec(
          this.tram.terminusPhase === 'IN_TIROIR'
        );
      }
      if (this.returnSchedule.length === 0) {
        this.initReturnSchedule(this.tram.returnDepartureSimSec);
      }
      this.evacuatedEmptyRun = false;
      const activeTermS = this.getActiveTerminusS();
      if (this.tram.terminusPhase === 'IN_TIROIR') {
        this.tram.terminusPhase = 'SHUNT_TO_DEPARTURE';
        this.tram.tiroirEntrySimSec = undefined;
        this.tram.tiroirShuntOpen = this.isTrack2TerminusDepartureClear(activeTermS, 'PLAYER');
        this.pushToast(
          this.tram.tiroirShuntOpen
            ? 'Cabine B sous tension · Aiguillage tiroir ouvert vers la voie de départ (max 20 km/h).'
            : 'Cabine B sous tension · Aiguillage tiroir FERMÉ (quai départ occupé), attendez l’ouverture.',
          this.tram.tiroirShuntOpen ? 'INFO' : 'WARNING'
        );
        this.triggerAnnouncement(
          `Mise en service cabine B. Direction ${origin.name}.`,
          'DEPARTURE'
        );
      } else if (
        this.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM' ||
        this.tram.terminusPhase === 'AT_ARRIVAL_PLATFORM' ||
        this.tram.terminusPhase === 'SHUNT_TO_DEPARTURE'
      ) {
        this.tram.terminusPhase = 'AT_DEPARTURE_PLATFORM';
        const remPause = Math.max(
          0,
          Math.round(this.tram.returnDepartureSimSec - this.telemetry.simTimeSec)
        );
        this.tram.departureCountdownSec = remPause;
        this.tram.departureAuthorized = remPause <= 0;
        const minsLabel =
          remPause >= 60
            ? `${Math.floor(remPause / 60)}m${String(remPause % 60).padStart(2, '0')}s`
            : `${remPause} s`;
        this.pushToast(
          remPause > 0
            ? `Cabine B active · Départ prévu vers ${origin.name} dans ${minsLabel}.`
            : `Cabine B active · Départ autorisé vers ${origin.name} !`,
          'INFO'
        );
      } else {
        this.pushToast(`Cabine B remise sous tension · Direction ${origin.name}.`, 'INFO');
      }
    } else {
      if (this.tram.s <= -50 && this.tram.terminusPhase === 'IN_TIROIR') {
        this.tram.terminusPhase = 'SHUNT_TO_DEPARTURE';
        this.tram.tiroirEntrySimSec = undefined;
        this.tram.tiroirShuntOpen = this.isTrack1OriginDepartureClear('PLAYER');
        this.pushToast(
          this.tram.tiroirShuntOpen
            ? 'Cabine A sous tension · Aiguillage tiroir origine ouvert vers le quai de départ (max 20 km/h).'
            : 'Cabine A sous tension · Aiguillage tiroir origine FERMÉ (voie de départ occupée), attendez l’ouverture.',
          this.tram.tiroirShuntOpen ? 'INFO' : 'WARNING'
        );
      } else {
        this.pushToast('Tramway remis sous tension.', 'INFO');
      }
    }
  }

  public standUpFromSeat() {
    this.exitDriverSeat();
  }

  public sitBackInCab(targetCab?: 'A' | 'B') {
    if (this.status !== 'RUNNING') return;
    if (this.tram.controlMode === 'DRIVING') return;
    this.playerRole = 'DRIVER';
    this.sandbox.aiPlayerTramAutopilot = false;
    this.walk.seated = false;
    this.walk.seatKind = null;
    this.walk.ridingTramId = null;
    this.walk.insideTram = false;
    this.switchToCab(targetCab ?? this.tram.activeCab);
  }

  public exitDriverSeat() {
    if (this.status !== 'RUNNING' || this.tram.controlMode !== 'DRIVING') return;
    if (Math.abs(this.tram.speedKmh) >= 1.2) {
      this.pushToast('Immobilisez d’abord la rame (< 1 km/h) pour vous lever.', 'WARNING');
      return;
    }

    this.tram.throttleCommand = 0;
    this.tram.notch = 0;
    this.tram.sandingActive = false;

    const cabPos = this.getCabWorldPositions();
    const atPlat = this.findPlatformAtTram();
    const doorTarget = this.getFaultyDoorWorldPos();

    // Si une porte est en défaut manuel, sortie directe sur le quai face à la porte bloquée
    if (this.tram.doorManualFixNeeded && doorTarget) {
      let spawnSideX = this.tram.onDepartureTrack ? -5.6 : 2.35;
      if (!this.tram.onDepartureTrack && atPlat) {
        const side = this.getPlatformSideForActiveCab(atPlat);
        spawnSideX = side === 'LEFT' ? -2.25 : 2.35;
      }
      const spawnS = this.tram.activeCab === 'A' ? cabPos.cabAS - 2.2 : cabPos.cabBS + 2.2;
      const isOnPlatform = this.isPointOnConcretePlatform(spawnS, spawnSideX);
      const initYaw = Math.atan2(doorTarget.x - spawnSideX, doorTarget.s - spawnS);

      this.tram.controlMode = 'WALKING';
      this.walk = {
        s: spawnS,
        x: spawnSideX,
        y: isOnPlatform ? 2.03 : 1.79,
        yaw: initYaw,
        pitch: 0,
        insideTram: false,
        bobPhase: 0,
        moveForward: 0,
        moveStrafe: 0,
        seated: false,
        seatKind: null,
        ridingTramId: null,
        ridingRelS: 0,
        ridingRelX: 0,
      };
      this.syncAudioStateNow(true);
      audioEngine.playCabDoor();
      audioEngine.playSeatSwivel();
      const sideChar = doorTarget.side === 'LEFT' ? 'G' : 'D';
      this.pushToast(
        `Sorti sur le quai : rejoignez la porte ${sideChar}${doorTarget.doorNumber} pour la fermer manuellement.`,
        'INFO'
      );
      return;
    }

    // Mode libre : le conducteur se lève directement dans le salon de sa rame Citadis 405
    const spawnS = this.tram.activeCab === 'A' ? cabPos.cabAS - 2.0 : cabPos.cabBS + 2.0;
    const centerX = this.getTramCenterXAtWorldS(spawnS);
    const initYaw = this.tram.activeCab === 'A' ? Math.PI : 0;

    this.tram.controlMode = 'WALKING';
    this.walk = {
      s: spawnS,
      x: centerX,
      y: 2.04,
      yaw: initYaw,
      pitch: 0,
      insideTram: true,
      bobPhase: 0,
      moveForward: 0,
      moveStrafe: 0,
      seated: false,
      seatKind: null,
      ridingTramId: 'PLAYER',
      ridingRelS: spawnS - cabPos.cabBS,
      ridingRelX: 0,
    };
    this.syncAudioStateNow(true);
    audioEngine.playCabDoor();
    audioEngine.playSeatSwivel();
    this.pushToast(
      'Vous êtes debout dans votre rame : marchez, descendez (E) ou reprenez le poste à tout moment.',
      'INFO'
    );
  }

  public toggleSitWalk() {
    if (this.status !== 'RUNNING' || this.tram.controlMode !== 'WALKING') return;
    if (this.walk.seated) {
      this.walk.seated = false;
      this.walk.seatKind = null;
      this.walk.y = this.walk.insideTram
        ? 2.04
        : this.isPointOnConcretePlatform(this.walk.s, this.walk.x)
          ? 2.03
          : 1.79;
      this.pushToast('Vous êtes de nouveau debout.', 'INFO');
      return;
    }

    if (this.walk.insideTram) {
      this.walk.seated = true;
      this.walk.seatKind = 'TRAM_SEAT';
      this.walk.y = 1.46;
      this.walk.moveForward = 0;
      this.walk.moveStrafe = 0;
      this.pushToast('Installé sur un siège passager du Citadis 405.', 'INFO');
      return;
    }

    if (this.isPointOnConcretePlatform(this.walk.s, this.walk.x)) {
      this.walk.seated = true;
      this.walk.seatKind = 'BENCH';
      this.walk.y = 1.44;
      this.walk.moveForward = 0;
      this.walk.moveStrafe = 0;
      this.pushToast(
        `Assis sur le banc de la station — observez le trafic et les ${this.isSingleTrack ? 'écrans Infogare' : 'panneaux SIEL'}.`,
        'INFO'
      );
      return;
    }

    this.pushToast('Approchez un banc de station ou montez dans une rame pour vous asseoir.', 'INFO');
  }

  public setWalkInput(moveForward: number, moveStrafe: number) {
    this.walk.moveForward = Math.max(-1, Math.min(1, moveForward));
    this.walk.moveStrafe = Math.max(-1, Math.min(1, moveStrafe));
  }

  public adjustWalkLook(deltaYaw: number, deltaPitch = 0) {
    if (this.tram.controlMode !== 'WALKING') return;
    this.walk.yaw += deltaYaw;
    this.walk.pitch = Math.max(-0.28, Math.min(0.28, this.walk.pitch + deltaPitch));
  }

  public adjustCabLook(deltaYaw: number, deltaPitch = 0) {
    if (this.tram.controlMode !== 'DRIVING') return;
    this.cabLookYaw = Math.max(-0.85, Math.min(0.85, this.cabLookYaw + deltaYaw));
    this.cabLookPitch = Math.max(-0.28, Math.min(0.28, this.cabLookPitch + deltaPitch));
  }

  public resetCabLook() {
    this.cabLookYaw = 0;
    this.cabLookPitch = 0;
  }

  public recenterWalkLookTowardTarget() {
    if (this.tram.controlMode !== 'WALKING') return;
    const doorTarget = this.getFaultyDoorWorldPos();
    if (
      doorTarget &&
      this.tram.doorManualFixNeeded &&
      this.tram.doorManualPhase !== 'DONE' &&
      this.tram.doorManualPhase !== 'NONE'
    ) {
      this.walk.yaw = Math.atan2(doorTarget.x - this.walk.x, doorTarget.s - this.walk.s);
      this.walk.pitch = 0;
      return;
    }
    const cabPos = this.getCabWorldPositions();
    const goToSameCab =
      this.tram.terminusPhase === 'NONE' && !this.tram.onDepartureTrack;
    const targetCab = goToSameCab
      ? this.tram.activeCab
      : this.tram.activeCab === 'A'
        ? 'B'
        : 'A';
    const targetS = targetCab === 'B' ? cabPos.cabBS : cabPos.cabAS;
    const targetX = targetCab === 'B' ? cabPos.cabBX : cabPos.cabAX;
    const dx = targetX - this.walk.x;
    const ds = targetS - this.walk.s;
    this.walk.yaw = Math.atan2(dx, ds);
    this.walk.pitch = 0;
  }

  public interactWalk() {
    if (this.status !== 'RUNNING' || this.tram.controlMode !== 'WALKING') return;
    const action = this.computeInteractAction();
    if (!action) {
      this.pushToast('Rapprochez-vous d’une porte, d’un tram ou d’une cabine.', 'INFO');
      return;
    }

    if (action.kind === 'STAND_UP') {
      this.toggleSitWalk();
      return;
    }

    if (action.kind === 'PRESS_DOOR_BUTTON') {
      this.pressPassengerDoorButton(action.doorSide, action.doorIndex);
      return;
    }

    if (action.kind === 'UNBLOCK_DOOR') {
      const doorTarget = this.getFaultyDoorWorldPos();
      const doorNum = doorTarget?.doorNumber ?? 4;
      const sideChar = doorTarget?.side === 'LEFT' ? 'G' : 'D';
      this.tram.doorManualPhase = 'KEY_ISOLATE';
      const doorChimeScale = this.getPlayerTramSpatialScale(95);
      if (doorChimeScale > 0.02) audioEngine.playDoorChime(false, doorChimeScale, this.sandbox.timeScale);
      this.pushToast(
        `Seuil porte ${sideChar}${doorNum} dégagé — actionnez maintenant la clé carré (E) pour fermer & verrouiller !`,
        'INFO'
      );
      return;
    }

    if (action.kind === 'MANUAL_CLOSE_DOOR') {
      const doorTarget = this.getFaultyDoorWorldPos();
      const doorNum = doorTarget?.doorNumber ?? 4;
      const sideChar = doorTarget?.side === 'LEFT' ? 'G' : 'D';
      const faultyCabIdx = this.tram.blockedDoorIndex ?? 2;
      const faultyCabSide = this.tram.blockedDoorSide ?? doorTarget?.side ?? 'RIGHT';
      const activeSide =
        this.tram.openSide ?? this.tram.blockedDoorSide ?? doorTarget?.side ?? 'RIGHT';
      this.tram.blockedDoorIndex = null;
      this.tram.blockedDoorSide = null;
      this.tram.doorForceCloseNeeded = false;
      this.tram.doorManualFixNeeded = false;
      this.tram.doorManualPhase = 'DONE';
      this.blockedAutoClearTimer = 0;
      this.stationDoorFailCount = 0;
      this.tram.forceCloseAttempts = 0;
      this.activeIncident = null;
      this.telemetry.incidentsResolved += 1;

      // Isoler définitivement cette porte (elle ne pourra plus jamais s'ouvrir) tout en gardant les autres portes ouvertes pour remonter
      if (faultyCabSide === 'LEFT') {
        this.tram.isolatedLeftDoors[faultyCabIdx] = true;
        this.tram.doorLeftOpenings = this.tram.doorLeftOpenings.map((v, i) =>
          i === faultyCabIdx ? 0 : Math.max(0.85, v)
        );
      } else {
        this.tram.isolatedRightDoors[faultyCabIdx] = true;
        this.tram.doorRightOpenings = this.tram.doorRightOpenings.map((v, i) =>
          i === faultyCabIdx ? 0 : Math.max(0.85, v)
        );
      }
      this.tram.openSide = activeSide;
      this.tram.doorState = 'OPEN';
      this.tram.doorTimer = 0;
      audioEngine.playSwitchClick(true);
      const manualChimeScale = this.getPlayerTramSpatialScale(95);
      if (manualChimeScale > 0.02) audioEngine.playDoorChime(true, manualChimeScale, this.sandbox.timeScale);
      this.pushToast(
        `Porte ${sideChar}${doorNum} isolée & fermée manuellement ! Elle sera débloquée au terminus. Regagnez la cabine ${this.tram.activeCab}.`,
        'INFO'
      );
      return;
    }

    audioEngine.playCabDoor();
    if (action.kind === 'TAKE_CONTROL_AI_TRAM') {
      this.takeControlOfRidingAiTram();
    } else if (action.kind === 'ENTER_CAB_B') {
      this.switchToCab('B');
    } else if (action.kind === 'ENTER_CAB_A') {
      this.switchToCab('A');
    }
  }

  private takeControlOfRidingAiTram() {
    const ridingId = this.walk.ridingTramId;
    if (!ridingId || ridingId === 'PLAYER') return;
    const aheadIdx = this.aheadTrams.findIndex((a) => a.id === ridingId);
    const oppIdx = aheadIdx < 0 ? this.oppositeTrams.findIndex((o) => o.id === ridingId) : -1;
    if (aheadIdx < 0 && oppIdx < 0) return;

    // 1. Transforme l'ancienne rame du joueur en rame IA pour qu'elle reste sur le réseau
    const oldPhase = this.tram.terminusPhase;
    if (this.tram.activeCab === 'A') {
      const oldS = this.tram.s;
      this.aheadTrams.push({
        id: `ahead-${this.aiSeq++}`,
        s: oldS,
        speedMs: this.tram.speedMs,
        doorState: this.tram.doorState,
        dwellTimer: this.tram.doorState === 'CLOSED' ? 0 : Math.max(4.2, this.tram.doorTimer),
        lastServedStationId: null,
        braking: this.tram.speedMs < 0.4,
        delayedReason: this.tram.damaged ? 'Rame endommagée' : null,
        delayTimer: 0,
        destinationLabel: this.getPlayerDestinationInfo().label,
        scheduleLeadSec: this.playerScheduleShiftSec,
        passengerCount: this.tram.passengerCount,
        maxPassengers: this.tram.maxPassengers,
        turnaroundPhase:
          oldPhase === 'NONE' || oldPhase === 'RETURN_READY' ? 'NONE' : oldPhase,
        turnaroundTimer: 0,
        returnDepartureSimSec: this.tram.returnDepartureSimSec,
        useDiagonalTurnout: this.tram.onDepartureTrack,
        turnoutTargetS: this.getActiveTerminusS(),
        tiroirBranch: this.tram.tiroirBranch,
        shortTurnStationId: this.playerShortTurnStationId,
        shortTurnStationName: null,
        provisionalShortTurnS: null,
        lateralX: this.tram.lateralX,
        tailLateralX: this.tram.tailLateralX,
        damaged: this.tram.damaged,
        damagedWorldEnd: this.tram.damagedWorldEnd,
      });
    } else {
      const oldS = this.tram.s;
      this.oppositeTrams.push({
        id: `opp-${this.aiSeq++}`,
        s: oldS,
        speedMs: this.tram.speedMs,
        headlights: this.tram.headlights,
        braking: this.tram.speedMs < 0.4,
        doorState: this.tram.doorState,
        dwellTimer: this.tram.doorState === 'CLOSED' ? 0 : Math.max(4.2, this.tram.doorTimer),
        lastServedStationId: null,
        delayedReason: this.tram.damaged ? 'Rame endommagée' : null,
        delayTimer: 0,
        destinationLabel: this.getPlayerDestinationInfo().label,
        scheduleLeadSec: 0,
        passengerCount: this.tram.passengerCount,
        maxPassengers: this.tram.maxPassengers,
        turnaroundPhase:
          oldPhase === 'RETURN_READY' || oldPhase === 'NONE' ? 'NONE' : oldPhase,
        turnaroundTimer: 0,
        returnDepartureSimSec: this.tram.returnDepartureSimSec,
        useDiagonalTurnout: this.tram.onDepartureTrack,
        turnoutTargetS: 0,
        tiroirBranch: this.tram.tiroirBranch,
        shortTurnStationId: this.playerShortTurnStationId,
        shortTurnStationName: null,
        provisionalShortTurnS: null,
        lateralX: this.tram.lateralX,
        tailLateralX: this.tram.tailLateralX,
        damaged: this.tram.damaged,
        damagedWorldEnd: this.tram.damagedWorldEnd,
      });
    }

    // 2. Réinitialisation commune du poste de conduite joueur
    this.playerRole = 'DRIVER';
    this.sandbox.aiPlayerTramAutopilot = false;
    this.tram.controlMode = 'DRIVING';
    this.tram.powered = true;
    this.tram.headlights = true;
    this.tram.throttleCommand = 0;
    this.tram.notch = 0;
    this.tram.isEmergencyBrake = false;
    this.tram.emergencyReason = null;
    this.tram.blockedDoorIndex = null;
    this.tram.blockedDoorSide = null;
    this.tram.doorForceCloseNeeded = false;
    this.tram.doorManualFixNeeded = false;
    this.tram.doorManualPhase = 'NONE';
    this.tram.passengerAlarmActive = false;
    this.tram.forceCloseAttempts = 0;
    this.activeStopAlightLeft = 0;
    this.activeStopPaxFracAccum = 0;
    this.pendingStationIntervention = null;
    this.activeRadioIncident = null;
    this.radioIncidentSpeedCapKmh = null;
    this.radioIncidentSpeedCapTimer = 0;
    this.pendingLockOnClose = false;
    this.aiDriverDwellTimer = 0;
    this.stationDoorFailCount = 0;
    this.playerClosedStallSec = 0;
    this.radioIncidentHoldTimer = 0;
    this.radioIncidentHoldReason = null;
    this.pccRegulation.holdUntilNotice = false;
    this.pccRegulation.holdReason = null;
    this.pccRegulation.holdRemainingSec = 0;
    this.walk.insideTram = false;
    this.walk.seated = false;
    this.walk.seatKind = null;
    this.walk.ridingTramId = null;
    this.walk.moveForward = 0;
    this.walk.moveStrafe = 0;
    this.announcedApproachSet.clear();
    this.announcedArrivalSet.clear();
    this.departedAnnouncedSet.clear();
    this.returnServedIds.clear();
    this.passedSwitchIds.clear();
    this.passedTrackFeatureS.clear();
    this.sielCache.clear();

    const applyAiDoorsToPlayer = (
      doorState: DoorState,
      dwellTimer: number,
      platSide: DoorSide
    ) => {
      if (doorState === 'CLOSED') {
        this.tram.doorState = 'CLOSED';
        this.tram.doorsLocked = true;
        this.pendingLockOnClose = false;
        this.tram.authorizedSide = null;
        this.tram.openSide = null;
        this.tram.doorTimer = 0;
        this.tram.doorLeftOpenings = [0, 0, 0, 0, 0, 0];
        this.tram.doorRightOpenings = [0, 0, 0, 0, 0, 0];
        this.tram.doorLeftStates = ['CLOSED', 'CLOSED', 'CLOSED', 'CLOSED', 'CLOSED', 'CLOSED'];
        this.tram.doorRightStates = ['CLOSED', 'CLOSED', 'CLOSED', 'CLOSED', 'CLOSED', 'CLOSED'];
      } else {
        this.tram.doorState = doorState === 'CLOSING' ? 'OPEN' : doorState;
        this.tram.doorsLocked = false;
        this.pendingLockOnClose = false;
        this.tram.authorizedSide = platSide;
        this.tram.openSide = platSide;
        this.tram.doorTimer = Math.max(1.5, dwellTimer);
        if (platSide === 'LEFT') {
          this.tram.doorLeftOpenings = [1, 1, 1, 1, 1, 1];
          this.tram.doorRightOpenings = [0, 0, 0, 0, 0, 0];
          this.tram.doorLeftStates = ['OPEN', 'OPEN', 'OPEN', 'OPEN', 'OPEN', 'OPEN'];
          this.tram.doorRightStates = ['CLOSED', 'CLOSED', 'CLOSED', 'CLOSED', 'CLOSED', 'CLOSED'];
        } else {
          this.tram.doorRightOpenings = [1, 1, 1, 1, 1, 1];
          this.tram.doorLeftOpenings = [0, 0, 0, 0, 0, 0];
          this.tram.doorRightStates = ['OPEN', 'OPEN', 'OPEN', 'OPEN', 'OPEN', 'OPEN'];
          this.tram.doorLeftStates = ['CLOSED', 'CLOSED', 'CLOSED', 'CLOSED', 'CLOSED', 'CLOSED'];
        }
      }
    };

    if (aheadIdx >= 0) {
      const ahead = this.aheadTrams[aheadIdx];
      this.aheadTrams.splice(aheadIdx, 1);
      this.tram.activeCab = 'A';
      this.tram.s = ahead.s;
      this.prevTramS = ahead.s;
      this.tram.speedMs = ahead.speedMs;
      this.tram.speedKmh = ahead.speedMs * 3.6;
      this.tram.passengerCount = ahead.passengerCount;
      this.tram.maxPassengers = ahead.maxPassengers;
      this.tram.damaged = Boolean(ahead.damaged);
      this.tram.damagedWorldEnd = ahead.damagedWorldEnd;
      this.tram.lateralX = ahead.lateralX ?? 0;
      this.tram.tailLateralX = ahead.tailLateralX ?? 0;
      this.tram.onDepartureTrack = Boolean(
        ahead.useDiagonalTurnout && ahead.s >= this.getLineTerminusS() - 100
      );
      this.tram.tiroirBranch = ahead.turnaroundPhase === 'FROM_DEPOT' ? 1 : (ahead.tiroirBranch ?? 1);
      this.tram.returnDepartureSimSec = ahead.returnDepartureSimSec ?? null;
      this.tram.terminusPhase =
        ahead.turnaroundPhase === 'FROM_DEPOT'
          ? ahead.s <= -200
            ? 'SHUNT_TO_TIROIR'
            : ahead.s <= -155
              ? 'IN_TIROIR'
              : 'SHUNT_TO_DEPARTURE'
          : ahead.turnaroundPhase
            ? ahead.turnaroundPhase
            : 'NONE';
      this.tram.departureCountdownSec =
        this.tram.returnDepartureSimSec !== null
          ? Math.max(0, Math.round(this.tram.returnDepartureSimSec - this.telemetry.simTimeSec))
          : null;
      this.tram.departureAuthorized =
        this.tram.terminusPhase !== 'AT_DEPARTURE_PLATFORM' ||
        (this.tram.departureCountdownSec ?? 0) <= 0;
      this.playerScheduleShiftSec = ahead.scheduleLeadSec ?? 0;
      this.playerShortTurnStationId = ahead.shortTurnStationId ?? null;

      let bestIdx = this.stations.length - 1;
      for (let i = 0; i < this.stations.length; i++) {
        if (this.stations[i].s >= this.tram.s - 15) {
          bestIdx = i;
          break;
        }
      }
      this.nextStationIndex = bestIdx;
      for (let i = 0; i < this.stations.length; i++) {
        this.stations[i].served = i < bestIdx;
      }
      if (
        ahead.doorState === 'CLOSED' &&
        this.stations[bestIdx] &&
        ahead.lastServedStationId === this.stations[bestIdx].id
      ) {
        this.stations[bestIdx].served = true;
        this.nextStationIndex = Math.min(this.stations.length - 1, bestIdx + 1);
      }
      const nearSt = this.stations[bestIdx] ?? this.stations[0];
      const side = nearSt ? this.getPlatformSideForActiveCab(nearSt) : 'RIGHT';
      applyAiDoorsToPlayer(ahead.doorState, ahead.dwellTimer, side);

      audioEngine.playSeatSwivel();
      this.pushToast(
        `Vous pilotez désormais la rame #${ahead.id.replace('ahead-', '')} (Cab. A · Dir. ${this.getPlayerDestinationInfo().station.name}).`,
        'INFO'
      );
    } else if (oppIdx >= 0) {
      const opp = this.oppositeTrams[oppIdx];
      this.oppositeTrams.splice(oppIdx, 1);
      this.tram.activeCab = 'B';
      this.tram.s = opp.s;
      this.prevTramS = opp.s;
      this.tram.speedMs = opp.speedMs;
      this.tram.speedKmh = opp.speedMs * 3.6;
      this.tram.passengerCount = opp.passengerCount ?? 85;
      this.tram.maxPassengers = opp.maxPassengers ?? 300;
      this.tram.damaged = Boolean(opp.damaged);
      this.tram.damagedWorldEnd = opp.damagedWorldEnd;
      this.tram.lateralX = opp.lateralX ?? -3.6;
      this.tram.tailLateralX = opp.tailLateralX ?? -3.6;
      this.tram.onDepartureTrack = Boolean(opp.useDiagonalTurnout && opp.s <= 45);
      this.tram.tiroirBranch = opp.turnaroundPhase === 'FROM_DEPOT' ? 1 : (opp.tiroirBranch ?? 1);
      this.tram.returnDepartureSimSec = opp.returnDepartureSimSec ?? null;
      const lineTermS = this.getLineTerminusS();
      this.tram.terminusPhase =
        opp.turnaroundPhase === 'FROM_DEPOT'
          ? opp.s >= lineTermS + 104
            ? 'SHUNT_TO_TIROIR'
            : opp.s >= lineTermS + 100
              ? 'IN_TIROIR'
              : 'SHUNT_TO_DEPARTURE'
          : opp.turnaroundPhase && opp.turnaroundPhase !== 'NONE'
            ? opp.turnaroundPhase
            : 'RETURN_READY';
      this.tram.departureCountdownSec =
        this.tram.returnDepartureSimSec !== null
          ? Math.max(0, Math.round(this.tram.returnDepartureSimSec - this.telemetry.simTimeSec))
          : null;
      this.tram.departureAuthorized =
        this.tram.terminusPhase !== 'AT_DEPARTURE_PLATFORM' ||
        (this.tram.departureCountdownSec ?? 0) <= 0;
      this.playerScheduleShiftSec = 0;
      this.playerShortTurnStationId = opp.shortTurnStationId ?? null;

      let bestIdx = 0;
      for (let i = this.stations.length - 1; i >= 0; i--) {
        if (this.stations[i].s - 45 <= this.tram.s + 15) {
          bestIdx = i;
          break;
        }
      }
      this.nextStationIndex = bestIdx;
      this.returnServedIds.clear();
      for (let i = this.stations.length - 1; i > bestIdx; i--) {
        this.returnServedIds.add(this.stations[i].id);
      }
      if (
        opp.doorState === 'CLOSED' &&
        this.stations[bestIdx] &&
        opp.lastServedStationId === this.stations[bestIdx].id
      ) {
        this.returnServedIds.add(this.stations[bestIdx].id);
      }
      const oppDelayOffset = opp.scheduleDelaySec ?? 0;
      this.initReturnSchedule(this.telemetry.simTimeSec - oppDelayOffset);
      const nearSt = this.stations[bestIdx] ?? this.stations[this.stations.length - 1];
      const side = nearSt ? this.getPlatformSideForActiveCab(nearSt) : 'LEFT';
      applyAiDoorsToPlayer(opp.doorState, opp.dwellTimer, side);

      audioEngine.playSeatSwivel();
      this.pushToast(
        `Vous pilotez désormais la rame #${opp.id.replace('opp-', '')} (Cab. B · Dir. ${this.getPlayerDestinationInfo().station.name}).`,
        'INFO'
      );
    }
    this.syncAudioStateNow(true);
  }

  private getT14HalfCycleSec(): number {
    const hwSec = this.getEffectiveHeadwayPhysicalSec();
    const firstDep = this.stations[0]?.scheduledDepartureSec ?? 0;
    const lastArr = this.stations[this.stations.length - 1]?.scheduledArrivalSec ?? 826;
    const oneWaySec = Math.max(600, lastArr - firstDep);
    return Math.max(oneWaySec + 45, Math.round(hwSec * 0.5));
  }

  private computeT14TerminusDepSec(
    forDirection: 'TRACK1_FROM_ORIGIN' | 'TRACK2_FROM_TERMINUS',
    minLayoverSec = 25
  ): number {
    const now = this.telemetry.simTimeSec;
    const halfCycleSec = this.getT14HalfCycleSec();
    const anchorDepart =
      forDirection === 'TRACK1_FROM_ORIGIN'
        ? this.lastTrack2DepartSimSec
        : this.lastTrack1DepartSimSec;
    const schedSlot = anchorDepart + halfCycleSec;
    const earliestReady = now + Math.max(15, minLayoverSec);
    // Plafonne l'attente de retournement à ~3-4 min réelles pour tenir la régulation sans retenue excessive (15 min)
    const maxRegHold = now + Math.max(180, minLayoverSec + 60);
    const boundedSlot = Math.min(schedSlot, maxRegHold);
    return Math.max(earliestReady, Math.round(boundedSlot / 15) * 15);
  }

  private computePlayerReturnDepartureSec(isInTiroir: boolean): number {
    const activeTerm = this.getActiveTerminusStation();
    const isOriginTurn = this.tram.activeCab === 'B' && this.tram.s <= 45;
    const dirKey = isOriginTurn ? 'TRACK1_FROM_ORIGIN' : 'TRACK2_FROM_TERMINUS';
    const schedRef = isOriginTurn ? this.stations[0]?.scheduledArrivalSec ?? 0 : activeTerm.scheduledArrivalSec;
    const arrDelay = this.telemetry.simTimeSec - schedRef;
    const minLayover = this.isSingleTrack ? 25 : isInTiroir ? 48 : 24;
    return this.computeRegulatedDepartureSec(dirKey, arrDelay, activeTerm.s, minLayover);
  }

  private initReturnSchedule(baseDepSimSec: number) {
    const activeTerm = this.getActiveTerminusStation();
    const termIdx = Math.max(
      0,
      this.stations.findIndex((s) => s.id === activeTerm.id)
    );
    const arr = this.stations.map(() => ({ arrivalSec: baseDepSimSec, departureSec: baseDepSimSec }));
    arr[termIdx] = { arrivalSec: baseDepSimSec, departureSec: baseDepSimSec };
    let cursor = baseDepSimSec;
    for (let i = termIdx - 1; i >= 0; i--) {
      const distM = Math.max(0, this.stations[i + 1].s - this.stations[i].s);
      const t14ForwardLeg = Math.max(
        60,
        this.stations[i + 1].scheduledArrivalSec - this.stations[i].scheduledDepartureSec
      );
      const travelSec =
        this.lineId === 'T14' ? t14ForwardLeg : Math.round(distM / 8.2 + 12);
      cursor += travelSec;
      const arrivalSec = cursor;
      const dwell = i === 0 ? 0 : this.stations[i].dwellSeconds;
      cursor += dwell;
      arr[i] = { arrivalSec, departureSec: cursor };
    }
    this.returnSchedule = arr;
  }

  private isolateProvisionalCutOff(provTermS: number) {
    // Conserve visibles toutes les rames déjà présentes dans le tronçon interrompu (girouette "Sans voyageurs", noires sur PCC)
    for (const o of this.oppositeTrams) {
      const isTurningAtProv =
        o.turnoutTargetS !== null &&
        o.turnoutTargetS !== undefined &&
        Math.abs(o.turnoutTargetS - provTermS) < 15 &&
        o.s <= provTermS + 98;
      if (o.s > provTermS + 15 && !isTurningAtProv) {
        o.inInterruptedZone = true;
        o.destinationLabel = 'Sans voyageurs';
        o.delayedReason = 'Zone interrompue · Sans voyageurs';
        o.doorState = 'CLOSED';
      } else {
        o.inInterruptedZone = false;
      }
    }
    for (const a of this.aheadTrams) {
      const isTurningAtProv =
        a.turnoutTargetS !== null &&
        a.turnoutTargetS !== undefined &&
        Math.abs(a.turnoutTargetS - provTermS) < 15 &&
        a.s <= provTermS + 98;
      if (a.s > provTermS + 25 && !isTurningAtProv) {
        a.inInterruptedZone = true;
        a.destinationLabel = 'Sans voyageurs';
        a.delayedReason = 'Zone interrompue · Sans voyageurs';
        a.doorState = 'CLOSED';
        a.speedMs = 0;
      } else if (a.s <= provTermS + 10) {
        a.inInterruptedZone = false;
        a.turnoutTargetS = provTermS;
        if (a.s >= provTermS - 65) {
          a.useDiagonalTurnout = true;
        }
      }
    }
    for (const st of this.stations) {
      if (st.s > provTermS + 5) {
        st.platformPassengers = 0;
        this.refreshStationDynamicMeta(st);
      }
    }
  }

  private restoreLineTerminusSwitchGeometry() {
    const lineTerm = this.getLineTerminusStation();
    const platStartS = lineTerm.s - 46;
    const isProv = Boolean(this.pccRegulation.provisionalTerminusId);
    this.terminusSwitch = {
      id: isProv ? `term-sw-prov-${lineTerm.id}` : `term-sw-final-${lineTerm.id}`,
      name: isProv ? `Aiguille Terminus Provisoire ${lineTerm.name}` : `Aiguille Terminus ${lineTerm.name}`,
      s: platStartS - 50,
      switchStartS: platStartS - 30,
      switchEndS: platStartS,
      aspect: isProv ? 'ORANGE_DIAGONAL' : 'GREEN_VERTICAL',
      occupiedTimer: 0,
      directToDeparture: isProv,
      violationLogged: false,
    };
    this.terminusApproachRolled = isProv;
    this.terminusSwitchNotified = false;
  }

  private restoreLineOriginSwitchGeometry() {
    const origSt = this.stations[0];
    const origS = origSt ? origSt.s : 0;
    this.originSwitch = {
      id: `orig-sw-${origSt ? origSt.id : 'origin'}`,
      name: `Aiguille Origine ${origSt ? origSt.name : 'Porte de Choisy'}`,
      s: origS + 76,
      switchStartS: origS + 54,
      switchEndS: origS + 24,
      aspect: 'GREEN_VERTICAL',
      occupiedTimer: 0,
      directToDeparture: false,
      violationLogged: false,
    };
    this.originApproachRolled = false;
    this.originSwitchNotified = false;
  }

  private resetIsolatedDoorsAtTerminus(notify = true) {
    const hadIsolated =
      this.tram.isolatedLeftDoors.some(Boolean) ||
      this.tram.isolatedRightDoors.some(Boolean) ||
      this.tram.doorManualFixNeeded ||
      this.tram.blockedDoorIndex !== null;
    if (!hadIsolated) return;
    const hadCondemned =
      this.tram.isolatedLeftDoors.some(Boolean) ||
      this.tram.isolatedRightDoors.some(Boolean);
    const doorCount = this.getDoorCount();
    this.tram.isolatedLeftDoors = Array(doorCount).fill(false);
    this.tram.isolatedRightDoors = Array(doorCount).fill(false);
    this.tram.blockedDoorIndex = null;
    this.tram.blockedDoorSide = null;
    this.tram.doorForceCloseNeeded = false;
    this.tram.doorManualFixNeeded = false;
    this.tram.doorManualPhase = 'NONE';
    this.tram.forceCloseAttempts = 0;
    if (this.activeIncident?.includes('Porte')) {
      this.activeIncident = null;
    }
    if (notify && hadCondemned) {
      this.pushToast(
        'Terminus : réinitialisation et déblocage de toutes les portes isolées.',
        'INFO'
      );
    }
  }

  private applyCabSwitchGeometryAndSchedule(targetCab: 'A' | 'B', keepAutopilot = false) {
    const cabPos = this.getCabWorldPositions();
    const changed = this.tram.activeCab !== targetCab;
    if (changed) {
      const prevCab = this.tram.activeCab;
      const personalTpStForReset = this.playerShortTurnStationId
        ? this.stationById.get(this.playerShortTurnStationId) ?? null
        : null;
      const activeTermForReset = this.getActiveTerminusStation();
      const tramLen = this.getTramLengthM();
      const atAnyTerminus =
        this.tram.terminusPhase !== 'NONE' ||
        cabPos.cabAS >= activeTermForReset.s - 65 ||
        cabPos.cabBS <= 45 ||
        (personalTpStForReset !== null &&
          (Math.abs(cabPos.cabAS - personalTpStForReset.s) <= 85 ||
            Math.abs(cabPos.cabBS - (personalTpStForReset.s - tramLen)) <= 45));
      if (atAnyTerminus) {
        this.resetIsolatedDoorsAtTerminus(true);
      }

      const prevLeft = [...this.tram.doorLeftOpenings];
      const prevRight = [...this.tram.doorRightOpenings];
      const prevLeftStates = [...this.tram.doorLeftStates];
      const prevRightStates = [...this.tram.doorRightStates];
      const prevLeftReqs = [...this.tram.doorLeftRequests];
      const prevRightReqs = [...this.tram.doorRightRequests];
      const prevLeftIdle = [...this.doorLeftIdleTimers];
      const prevRightIdle = [...this.doorRightIdleTimers];
      const prevLeftBusy = [...this.doorLeftBusyTimers];
      const prevRightBusy = [...this.doorRightBusyTimers];
      const prevIsoLeft = [...this.tram.isolatedLeftDoors];
      const prevIsoRight = [...this.tram.isolatedRightDoors];
      this.tram.doorLeftOpenings = prevRight.reverse();
      this.tram.doorRightOpenings = prevLeft.reverse();
      this.tram.doorLeftStates = prevRightStates.reverse();
      this.tram.doorRightStates = prevLeftStates.reverse();
      this.tram.doorLeftRequests = prevRightReqs.reverse();
      this.tram.doorRightRequests = prevLeftReqs.reverse();
      this.doorLeftIdleTimers = prevRightIdle.reverse();
      this.doorRightIdleTimers = prevLeftIdle.reverse();
      this.doorLeftBusyTimers = prevRightBusy.reverse();
      this.doorRightBusyTimers = prevLeftBusy.reverse();
      this.tram.isolatedLeftDoors = prevIsoRight.reverse();
      this.tram.isolatedRightDoors = prevIsoLeft.reverse();
      if (this.tram.openSide === 'LEFT' || this.tram.openSide === 'RIGHT') {
        this.tram.openSide = this.tram.openSide === 'LEFT' ? 'RIGHT' : 'LEFT';
      }
      if (this.tram.authorizedSide === 'LEFT' || this.tram.authorizedSide === 'RIGHT') {
        this.tram.authorizedSide = this.tram.authorizedSide === 'LEFT' ? 'RIGHT' : 'LEFT';
      }
      if (this.tram.blockedDoorSide) {
        this.tram.blockedDoorSide = this.tram.blockedDoorSide === 'LEFT' ? 'RIGHT' : 'LEFT';
      }
      const wasPlayerTp = Boolean(this.playerShortTurnStationId);
      const personalTpSt = this.playerShortTurnStationId
        ? this.stationById.get(this.playerShortTurnStationId) ?? null
        : null;
      const turningAtCabATp =
        prevCab === 'A' &&
        personalTpSt !== null &&
        Math.abs(cabPos.cabAS - personalTpSt.s) <= 85;
      const turningAtCabBTp =
        prevCab === 'B' &&
        personalTpSt !== null &&
        Math.abs(cabPos.cabBS - (personalTpSt.s - tramLen)) <= 45;

      this.tram.activeCab = targetCab;
      if (targetCab === 'B') {
        this.tram.s = cabPos.cabBS;
        this.tram.lateralX = this.isSingleTrack ? 0 : cabPos.cabBX;
        this.tram.tailLateralX = this.isSingleTrack ? 0 : cabPos.cabAX;
      } else {
        this.tram.s = cabPos.cabAS;
        this.tram.lateralX = this.isSingleTrack ? 0 : cabPos.cabAX;
        this.tram.tailLateralX = this.isSingleTrack ? 0 : cabPos.cabBX;
      }
      this.prevTramS = this.tram.s;

      this.announcedApproachSet.clear();
      this.announcedArrivalSet.clear();
      this.departedAnnouncedSet.clear();
      this.passedSwitchIds.clear();
      this.terminusApproachRolled = false;
      this.terminusSwitchNotified = false;
      this.originApproachRolled = false;
      this.originSwitchNotified = false;
      for (const ix of this.intersections) {
        ix.violationLogged = false;
      }

      if (targetCab === 'B') {
        this.evacuatedEmptyRun = false;
        this.returnServedIds.clear();
        const turnTerm =
          turningAtCabATp && personalTpSt ? personalTpSt : this.getLineTerminusStation();
        const termIdx = Math.max(
          0,
          this.stations.findIndex((s) => s.id === turnTerm.id)
        );
        if (turningAtCabATp) {
          this.playerShortTurnStationId = null;
          this.restoreLineTerminusSwitchGeometry();
        }
        if (this.tram.s >= turnTerm.s - 65) {
          this.nextStationIndex = termIdx;
          if (this.tram.returnDepartureSimSec === null) {
            this.tram.returnDepartureSimSec = turningAtCabATp
              ? this.telemetry.simTimeSec + 18
              : this.computePlayerReturnDepartureSec(this.tram.terminusPhase === 'IN_TIROIR');
          }
          this.initReturnSchedule(this.tram.returnDepartureSimSec);
          if (!this.isSingleTrack && this.tram.terminusPhase === 'IN_TIROIR') {
            this.tram.tiroirShuntOpen = this.isTerminusTiroirBranchExitOpen(
              turnTerm.s,
              this.tram.tiroirBranch ?? 1,
              'PLAYER'
            );
            if (this.tram.powered) {
              this.tram.terminusPhase = 'SHUNT_TO_DEPARTURE';
            }
          } else if (
            this.isSingleTrack ||
            this.tram.onDepartureTrack ||
            this.tram.terminusPhase === 'AT_ARRIVAL_PLATFORM' ||
            this.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM' ||
            this.tram.terminusPhase === 'NONE'
          ) {
            this.tram.lateralX = this.isSingleTrack ? 0 : -3.6;
            this.tram.tailLateralX = this.isSingleTrack ? 0 : -3.6;
            this.tram.onDepartureTrack = false;
            if (turningAtCabATp && personalTpSt) {
              this.tram.s = personalTpSt.s - tramLen;
              this.prevTramS = this.tram.s;
            }
            const remPause = Math.max(
              0,
              Math.round(this.tram.returnDepartureSimSec - this.telemetry.simTimeSec)
            );
            this.tram.departureCountdownSec = remPause;
            this.tram.departureAuthorized = remPause <= 0;
            if (this.tram.doorState === 'CLOSED' && this.tram.doorsLocked && remPause <= 0) {
              this.tram.terminusPhase = 'RETURN_READY';
              this.returnServedIds.add(turnTerm.id);
              turnTerm.lastServedOppSimSec = this.telemetry.simTimeSec;
            } else {
              this.tram.terminusPhase = 'AT_DEPARTURE_PLATFORM';
            }
          }
        } else {
          let bestIdx = 0;
          for (let i = this.stations.length - 1; i >= 0; i--) {
            if (this.stations[i].s - tramLen <= this.tram.s + 15) {
              bestIdx = i;
              break;
            }
          }
          this.nextStationIndex = bestIdx;
          this.initReturnSchedule(this.telemetry.simTimeSec);
          this.tram.terminusPhase = 'RETURN_READY';
          this.tram.departureAuthorized = true;
          this.tram.departureCountdownSec = null;
          this.tram.onDepartureTrack = false;
        }
      } else {
        const now = this.telemetry.simTimeSec;
        if (turningAtCabBTp && personalTpSt) {
          const tpIdx = Math.max(
            0,
            this.stations.findIndex((s) => s.id === personalTpSt.id)
          );
          this.playerShortTurnStationId = null;
          this.restoreLineTerminusSwitchGeometry();
          this.restoreLineOriginSwitchGeometry();
          this.tram.s = personalTpSt.s;
          this.prevTramS = personalTpSt.s;
          this.tram.lateralX = 0;
          this.tram.tailLateralX = 0;
          this.tram.onDepartureTrack = false;
          for (let i = 0; i < this.stations.length; i++) {
            this.stations[i].served = i < tpIdx;
            this.stations[i].actualArrivalSec = null;
            this.stations[i].actualDepartureSec = null;
            this.stations[i].stopErrorM = null;
          }
          const deltaTp = now - personalTpSt.scheduledDepartureSec;
          for (const st of this.stations) {
            st.scheduledArrivalSec += deltaTp;
            st.scheduledDepartureSec += deltaTp;
          }
          this.nextStationIndex = tpIdx;
          const prevRemTp =
            this.tram.returnDepartureSimSec !== null
              ? Math.max(0, Math.round(this.tram.returnDepartureSimSec - now))
              : 18;
          this.tram.returnDepartureSimSec = this.tram.returnDepartureSimSec ?? now + 18;
          this.tram.departureCountdownSec = prevRemTp;
          this.tram.departureAuthorized = prevRemTp <= 0;
          if (this.tram.doorState === 'CLOSED' && this.tram.doorsLocked && prevRemTp <= 0) {
            personalTpSt.served = true;
            this.nextStationIndex = Math.min(this.stations.length - 1, tpIdx + 1);
            this.tram.terminusPhase = 'NONE';
          } else {
            this.tram.terminusPhase = 'AT_DEPARTURE_PLATFORM';
          }
        } else if (this.tram.s <= 45) {
          if (wasPlayerTp && personalTpSt && personalTpSt.order === 1) {
            this.playerShortTurnStationId = null;
            this.restoreLineOriginSwitchGeometry();
          }
          this.nextStationIndex = 0;
          for (const st of this.stations) {
            st.served = false;
            st.actualArrivalSec = null;
            st.actualDepartureSec = null;
            st.stopErrorM = null;
          }
          const deltaOrigin = now - (this.stations[0]?.scheduledDepartureSec ?? 0);
          for (const st of this.stations) {
            st.scheduledArrivalSec += deltaOrigin;
            st.scheduledDepartureSec += deltaOrigin;
          }
          if (this.tram.returnDepartureSimSec === null) {
            this.tram.returnDepartureSimSec = this.computeRegulatedDepartureSec(
              'TRACK1_FROM_ORIGIN',
              0,
              this.getLineTerminusS(),
              this.isSingleTrack ? 25 : this.tram.s <= -50 ? 40 : 18
            );
          }
          const remOrigin = Math.max(
            0,
            Math.round(this.tram.returnDepartureSimSec - this.telemetry.simTimeSec)
          );
          this.tram.departureCountdownSec = remOrigin;
          this.tram.departureAuthorized = remOrigin <= 0;
          if (!this.isSingleTrack && this.tram.s <= -50) {
            this.tram.onDepartureTrack = false;
            this.tram.tiroirShuntOpen = this.isOriginTiroirBranchExitOpen(
              this.tram.tiroirBranch ?? 1,
              'PLAYER'
            );
            this.tram.terminusPhase = this.tram.powered ? 'SHUNT_TO_DEPARTURE' : 'IN_TIROIR';
          } else {
            this.tram.onDepartureTrack = false;
            if (this.tram.doorState === 'CLOSED' && this.tram.doorsLocked && remOrigin <= 0) {
              if (this.stations[0]) this.stations[0].served = true;
              this.nextStationIndex = Math.min(this.stations.length - 1, 1);
              this.tram.terminusPhase = 'NONE';
            } else {
              this.tram.terminusPhase = 'AT_DEPARTURE_PLATFORM';
            }
          }
        } else {
          let bestIdx = this.stations.length - 1;
          for (let i = 0; i < this.stations.length; i++) {
            if (this.stations[i].s >= this.tram.s - 15) {
              bestIdx = i;
              break;
            }
          }
          this.nextStationIndex = bestIdx;
          this.tram.terminusPhase = 'NONE';
          this.tram.departureAuthorized = true;
          this.tram.departureCountdownSec = null;
        }
      }

      if (keepAutopilot && this.walk.insideTram && this.walk.ridingTramId === 'PLAYER') {
        const afterCab = this.getCabWorldPositions();
        this.walk.s = afterCab.cabBS + (this.walk.ridingRelS ?? 22);
        this.walk.x = this.getTramCenterXAtWorldS(this.walk.s) + (this.walk.ridingRelX ?? 0);
      }
      this.sielCache.clear();
    }

    if (!keepAutopilot) {
      this.playerRole = 'DRIVER';
      this.sandbox.aiPlayerTramAutopilot = false;
      this.tram.controlMode = 'DRIVING';
      this.walk.insideTram = false;
      this.walk.seated = false;
      this.walk.seatKind = null;
      this.walk.ridingTramId = null;
      this.walk.moveForward = 0;
      this.walk.moveStrafe = 0;
    }
  }

  private isCabSwitchBlockedByOrlyLock(targetCab: 'A' | 'B'): boolean {
    if (!this.playerLockedToOrlyDepot || this.isSingleTrack) return false;
    const depotCab: 'A' | 'B' = this.direction === 'SOUTHBOUND' ? 'A' : 'B';
    return targetCab !== depotCab;
  }

  private switchToCab(targetCab: 'A' | 'B') {
    if (this.isCabSwitchBlockedByOrlyLock(targetCab)) {
      this.pushToast(
        'Fin de service : retournement vers Porte de Choisy désactivé — rentrez au dépôt d’Orly.',
        'WARNING'
      );
      return;
    }
    this.applyCabSwitchGeometryAndSchedule(targetCab, false);
    this.syncAudioStateNow(true);
    audioEngine.playSeatSwivel();
    const activeDestName = this.getPlayerDestinationInfo().station.name;
    this.pushToast(
      this.tram.powered
        ? `Aux commandes en cabine ${targetCab} · SAEIV actualisé (Dir. ${activeDestName}).`
        : `Installé en cabine ${targetCab} · SAEIV actualisé (Dir. ${activeDestName}). Mettez le tram en marche.`,
      'INFO'
    );
  }

  public finishMissionNow() {
    this.status = 'FINISHED';
    audioEngine.updateContinuous(0, 0, this.tram.s, 0, false, true, false);
  }

  public getLineTerminusStation(): RouteStation {
    if (this.pccRegulation.provisionalTerminusId) {
      const prov = this.stationById.get(this.pccRegulation.provisionalTerminusId);
      if (prov) return prov;
    }
    return this.stations[this.stations.length - 1];
  }

  public getLineTerminusS(): number {
    return this.pccRegulation.provisionalTerminusS ?? this.routeLengthM;
  }

  public getActiveTerminusStation(): RouteStation {
    if (this.tram.activeCab === 'A' && this.playerShortTurnStationId && !this.pccRegulation.provisionalTerminusId) {
      const playerTp = this.stationById.get(this.playerShortTurnStationId);
      if (playerTp) return playerTp;
    }
    return this.getLineTerminusStation();
  }

  public getActiveTerminusS(): number {
    if (this.tram.activeCab === 'A' && this.playerShortTurnStationId && !this.pccRegulation.provisionalTerminusId) {
      const playerTp = this.stationById.get(this.playerShortTurnStationId);
      if (playerTp) return playerTp.s;
    }
    return this.getLineTerminusS();
  }

  public getPlayerDestinationInfo(): {
    station: RouteStation;
    label: string;
    isShortTurn: boolean;
  } {
    if (this.playerLockedToOrlyDepot && !this.isSingleTrack) {
      const orlyDepotStation =
        this.direction === 'SOUTHBOUND'
          ? this.stations[this.stations.length - 1]
          : this.stations[0];
      return {
        station: orlyDepotStation,
        label: 'Dépôt d’Orly · Fin de service',
        isShortTurn: false,
      };
    }

    if (this.tram.activeCab === 'A') {
      if (this.playerShortTurnStationId) {
        const playerTp = this.stationById.get(this.playerShortTurnStationId);
        if (
          playerTp &&
          (this.pccRegulation.provisionalTerminusS === null ||
            playerTp.s <= this.pccRegulation.provisionalTerminusS)
        ) {
          return {
            station: playerTp,
            label: `Terminus prov. ${this.getCanonicalStationDest(playerTp)}`,
            isShortTurn: true,
          };
        }
      }
      const lineTerm = this.getLineTerminusStation();
      return {
        station: lineTerm,
        label: this.getCanonicalForwardDest(),
        isShortTurn: Boolean(this.pccRegulation.provisionalTerminusId),
      };
    }

    if (this.playerShortTurnStationId) {
      const playerTp = this.stationById.get(this.playerShortTurnStationId);
      if (playerTp) {
        return {
          station: playerTp,
          label: `Terminus prov. ${this.getCanonicalStationDest(playerTp)}`,
          isShortTurn: true,
        };
      }
    }
    const originSt = this.stations[0];
    return {
      station: originSt,
      label: this.getCanonicalReverseDest(),
      isShortTurn: false,
    };
  }

  public canPowerOffNow(): boolean {
    if (!this.tram.powered || this.tram.controlMode !== 'DRIVING' || this.tram.speedKmh > 0.3) {
      return false;
    }
    if (this.tram.doorManualFixNeeded) {
      return true;
    }
    const termS = this.getActiveTerminusS();
    const atOrlyDepotStop =
      this.tram.terminusPhase === 'TO_DEPOT' &&
      ((this.direction === 'SOUTHBOUND' && this.tram.s >= termS + 440) ||
        (this.direction === 'NORTHBOUND' && this.tram.s <= -490));
    const atTiroirStop =
      this.tram.terminusPhase === 'IN_TIROIR' ||
      atOrlyDepotStop ||
      (!this.tram.onDepartureTrack && this.tram.activeCab === 'A' && this.tram.s >= termS + 68) ||
      (!this.tram.onDepartureTrack && this.tram.activeCab === 'B' && this.tram.s <= -120);
    const personalTpSt = this.playerShortTurnStationId
      ? this.stationById.get(this.playerShortTurnStationId) ?? null
      : null;
    const atCabATpStop =
      this.tram.activeCab === 'A' &&
      ((personalTpSt !== null && Math.abs(this.tram.s - personalTpSt.s) <= 22) ||
        (this.tram.onDepartureTrack && Math.abs(this.tram.s - termS) <= 22)) &&
      ((this.tram.doorState === 'OPEN' && this.tram.passengerCount === 0) ||
        this.evacuatedEmptyRun ||
        this.tram.terminusPhase === 'AT_ARRIVAL_PLATFORM' ||
        this.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM');
    const atCabBTpOrOriginStop =
      this.tram.activeCab === 'B' &&
      ((personalTpSt !== null && Math.abs(this.tram.s - (personalTpSt.s - 45)) <= 22) ||
        (this.tram.onDepartureTrack && Math.abs(this.tram.s - -45) <= 22)) &&
      ((this.tram.doorState === 'OPEN' && this.tram.passengerCount === 0) ||
        this.evacuatedEmptyRun ||
        this.tram.terminusPhase === 'AT_ARRIVAL_PLATFORM' ||
        this.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM');
    if (this.isSingleTrack) {
      const tramLen = this.getTramLengthM();
      const atTerminusPlatform =
        (this.tram.activeCab === 'A' && Math.abs(this.tram.s - termS) <= 24) ||
        (this.tram.activeCab === 'B' &&
          (Math.abs(this.tram.s + tramLen) <= 24 || Math.abs(this.tram.s) <= 24));
      if (atTerminusPlatform) return true;
    }
    return atTiroirStop || atCabATpStop || atCabBTpOrOriginStop;
  }

  public getCabWorldPositions() {
    const tramLen = this.getTramLengthM();
    if (this.tram.activeCab === 'A') {
      return {
        cabAS: this.tram.s,
        cabBS: this.tram.s - tramLen,
        cabAX: this.tram.lateralX,
        cabBX: this.tram.tailLateralX,
      };
    }
    return {
      cabBS: this.tram.s,
      cabAS: this.tram.s + tramLen,
      cabBX: this.tram.lateralX,
      cabAX: this.tram.tailLateralX,
    };
  }

  private getTramCenterXAtWorldS(worldS: number): number {
    const cabPos = this.getCabWorldPositions();
    if (
      this.direction === 'SOUTHBOUND' &&
      !this.tram.onDepartureTrack &&
      worldS >= this.routeLengthM + 168 &&
      (this.orlyDepotSignal?.aspect === 'TO_DEPOT' || cabPos.cabAS > this.routeLengthM + 168)
    ) {
      return evaluateOrlyDepotBranchX(worldS, this.routeLengthM, 'SOUTHBOUND');
    }
    if (
      this.direction === 'NORTHBOUND' &&
      !this.tram.onDepartureTrack &&
      worldS <= -220 &&
      (this.orlyDepotSignal?.aspect === 'TO_DEPOT' || cabPos.cabBS < -220)
    ) {
      return evaluateOrlyDepotBranchX(worldS, 0, 'NORTHBOUND');
    }
    if (this.tram.tiroirBranch === 2) {
      if (worldS >= this.routeLengthM + 48) {
        return evaluateTerminusTiroirBranchX(worldS, this.routeLengthM, 2);
      }
      if (worldS <= -48) {
        return evaluateOriginTiroirBranchX(worldS, 0, 2);
      }
    }
    const t = Math.max(0, Math.min(1, (worldS - cabPos.cabBS) / Math.max(1, this.getTramLengthM())));
    return cabPos.cabBX * (1 - t) + cabPos.cabAX * t;
  }

  public getAudioTramTracker(): TramAudioTrackerFn {
    const cabPos = this.getCabWorldPositions();
    const playerLen = this.getTramLengthM();
    return (tramId: string) => {
      if (tramId === 'PLAYER') {
        return {
          frontS: cabPos.cabAS,
          rearS: cabPos.cabBS,
          centerX: (cabPos.cabAX + cabPos.cabBX) * 0.5,
          doorsOpen: this.tram.doorState !== 'CLOSED',
        };
      }
      const ahead = this.aheadTrams.find((a) => a.id === tramId);
      if (ahead) {
        return {
          frontS: ahead.s,
          rearS: ahead.s - playerLen,
          centerX: this.getAheadTramCenterX(ahead, ahead.s),
          doorsOpen: ahead.doorState !== 'CLOSED',
        };
      }
      const opp = this.oppositeTrams.find((o) => o.id === tramId);
      if (opp) {
        return {
          frontS: opp.s + playerLen,
          rearS: opp.s,
          centerX: this.getOppositeTramCenterX(opp, opp.s),
          doorsOpen: opp.doorState !== 'CLOSED',
        };
      }
      return null;
    };
  }

  public syncAudioStateNow(instantCut = false) {
    const listener = this.getAudioListenerPosition();
    this.prevAudioListenerS = listener.s;
    this.prevAudioListenerX = listener.x;
    this.prevAudioInsideTramId = listener.insideTramId;
    audioEngine.syncSpatialSources(listener, this.getAudioTramTracker(), instantCut);
  }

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

  private isPlayerInPlayerCabOrSaloon(): boolean {
    return (
      this.tram.controlMode === 'DRIVING' ||
      (this.walk.insideTram && (this.walk.ridingTramId ?? 'PLAYER') === 'PLAYER')
    );
  }

  private computeSpatialAudio(
    worldS: number,
    worldX: number,
    maxHearDistM = 95
  ): { gain: number; pan: number } {
    const listener = this.getAudioListenerPosition();
    const dz = worldS - listener.s;
    const dx = worldX - listener.x;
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

  private getPointSpatialAudio(
    worldS: number,
    worldX = 0,
    maxHearDistM = 95
  ): { gain: number; pan: number } {
    return this.computeSpatialAudio(worldS, worldX, maxHearDistM);
  }

  private getPointSpatialScale(worldS: number, worldX = 0, maxHearDistM = 95): number {
    return this.computeSpatialAudio(worldS, worldX, maxHearDistM).gain;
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
    return this.computeSpatialAudio(clampedS, centerX, maxHearDistM);
  }

  private getTramSpatialScale(
    frontS: number,
    rearS: number,
    centerX: number,
    maxHearDistM = 95
  ): number {
    return this.getTramSpatialAudio(frontS, rearS, centerX, maxHearDistM).gain;
  }

  private getPlayerTramSpatialAudio(maxHearDistM = 95): { gain: number; pan: number } {
    if (this.isPlayerInPlayerCabOrSaloon()) return { gain: 1.0, pan: 0 };
    const cabPos = this.getCabWorldPositions();
    const midX = (cabPos.cabAX + cabPos.cabBX) * 0.5;
    return this.getTramSpatialAudio(cabPos.cabAS, cabPos.cabBS, midX, maxHearDistM);
  }

  private getPlayerTramSpatialScale(maxHearDistM = 95): number {
    return this.getPlayerTramSpatialAudio(maxHearDistM).gain;
  }

  private getAudioEnvironmentAtListener(listener: AudioListenerSpec | number): {
    nearestStationDistM: number;
    nearestStationPan?: number;
    stationCrowdCount?: number;
    nearestIxDistM?: number;
    nearestIxPan?: number;
    isRuralLine: boolean;
    exteriorTrafficFactor: number;
  } {
    const listenerS = typeof listener === 'number' ? listener : listener.s;
    const listenerX = typeof listener === 'number' ? 0 : listener.x;
    const listenerYaw = typeof listener === 'number' ? 0 : listener.yaw;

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
        const dx = 0 - listenerX;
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
    return {
      nearestStationDistM,
      nearestStationPan,
      stationCrowdCount,
      nearestIxDistM,
      nearestIxPan,
      isRuralLine: this.isSingleTrack,
      exteriorTrafficFactor,
    };
  }

  public getAheadTramCenterX(ahead: AheadTram, worldS: number): number {
    const phase = ahead.turnaroundPhase ?? 'NONE';
    if (
      this.direction === 'SOUTHBOUND' &&
      (phase === 'TO_DEPOT' || worldS > this.routeLengthM + 168)
    ) {
      return evaluateOrlyDepotBranchX(worldS, this.routeLengthM, 'SOUTHBOUND');
    }
    if (
      this.direction === 'NORTHBOUND' &&
      (phase === 'FROM_DEPOT' || phase === 'TO_DEPOT' || worldS < -220)
    ) {
      return evaluateOrlyDepotBranchX(worldS, 0, 'NORTHBOUND');
    }
    if ((ahead.tiroirBranch ?? 1) === 2 && worldS <= -102) {
      return evaluateOriginTiroirBranchX(worldS, 0, 2);
    }
    if (phase === 'SHUNT_TO_DEPARTURE' && worldS <= 8) {
      return evaluateOriginTiroirCrossoverX(worldS, 0);
    }
    if ((ahead.tiroirBranch ?? 1) === 2 && worldS >= this.routeLengthM + 48) {
      return evaluateTerminusTiroirBranchX(worldS, ahead.turnoutTargetS ?? this.getLineTerminusS(), 2);
    }
    if (ahead.useDiagonalTurnout) {
      const targetS = ahead.turnoutTargetS ?? this.getLineTerminusS();
      return evaluateDiagonalTurnoutX(worldS, targetS);
    }
    return 0;
  }

  public getOppositeTramCenterX(opp: OppositeTram, worldS: number): number {
    const phase = opp.turnaroundPhase ?? 'NONE';
    if (this.direction === 'NORTHBOUND' && (phase === 'TO_DEPOT' || worldS < -220)) {
      return evaluateOrlyDepotBranchX(worldS, 0, 'NORTHBOUND');
    }
    if (
      this.direction === 'SOUTHBOUND' &&
      (phase === 'FROM_DEPOT' || phase === 'TO_DEPOT' || worldS > this.routeLengthM + 168)
    ) {
      return evaluateOrlyDepotBranchX(worldS, this.routeLengthM, 'SOUTHBOUND');
    }
    const activeTermS = opp.turnoutTargetS ?? this.getLineTerminusS();
    if ((opp.tiroirBranch ?? 1) === 2 && worldS >= activeTermS + 48) {
      return evaluateTerminusTiroirBranchX(worldS, activeTermS, 2);
    }
    if (phase === 'SHUNT_TO_DEPARTURE' && worldS >= activeTermS - 46) {
      return evaluateTiroirCrossoverX(worldS, activeTermS);
    }
    if ((opp.tiroirBranch ?? 1) === 2 && worldS <= -48) {
      return evaluateOriginTiroirBranchX(worldS, 0, 2);
    }
    if (opp.useDiagonalTurnout) {
      if (opp.provisionalShortTurnS != null && opp.provisionalShortTurnS > 0) {
        return evaluateOriginDiagonalTurnoutX(worldS, opp.provisionalShortTurnS);
      }
      if (worldS <= 65) {
        return evaluateOriginDiagonalTurnoutX(worldS, 0);
      }
      return evaluateDiagonalTurnoutX(worldS, activeTermS);
    }
    return getOppositeTrackCenterOffsetAt(this.stations, worldS);
  }

  private isPointOnConcretePlatform(worldS: number, worldX: number): boolean {
    const onPlatWidth =
      (!this.isSingleTrack && worldX <= -4.95 && worldX >= -8.95) ||
      (worldX >= 1.35 && worldX <= 5.35);
    if (!onPlatWidth) return false;
    return this.stations.some((st) => worldS >= st.s - 61 && worldS <= st.s + 11);
  }

  private getGroundElevationAt(worldS: number, worldX: number): number {
    const onTrack2PlatX = !this.isSingleTrack && worldX <= -4.95 && worldX >= -8.95;
    const onTrack1PlatX = worldX >= 1.35 && worldX <= 5.35;
    if (onTrack2PlatX || onTrack1PlatX) {
      for (const st of this.stations) {
        const sStart = st.s - 56;
        const sEnd = st.s + 6;
        if (worldS >= sStart && worldS <= sEnd) {
          return 2.03;
        }
        if (worldS >= sStart - 5 && worldS < sStart) {
          const t = (worldS - (sStart - 5)) / 5;
          return 1.79 + t * (2.03 - 1.79);
        }
        if (worldS > sEnd && worldS <= sEnd + 5) {
          const t = (sEnd + 5 - worldS) / 5;
          return 1.79 + t * (2.03 - 1.79);
        }
      }
    }
    if (!this.isSingleTrack && Math.abs(worldX) >= 14.2) {
      return 1.93;
    }
    return 1.79;
  }

  private getAiTramDoorOpening(doorState: TramState['doorState'], dwellTimer: number): number {
    if (doorState === 'OPEN') return 1;
    if (doorState === 'CLOSED') return 0;
    if (doorState === 'OPENING') return Math.max(0.25, Math.min(1, 1 - Math.max(0, dwellTimer - 4.8) / 2.0));
    // 3 s d'avertisseur sonore portes ouvertes, puis 3 s de fermeture effective des vantaux
    if (dwellTimer > 3.0) return 1;
    return Math.max(0, Math.min(1, dwellTimer / 3.0));
  }

  public getFaultyDoorWorldPos(): {
    s: number;
    x: number;
    doorNumber: number;
    side: DoorSide;
  } | null {
    if (this.tram.blockedDoorIndex === null || !this.tram.blockedDoorSide) return null;
    const doorCentersFromCabB = this.getDoorCentersFromCabB();
    const doorCount = this.getDoorCount();
    const cabPos = this.getCabWorldPositions();
    const idx = this.tram.blockedDoorIndex;
    const worldArrayIdx = this.tram.activeCab === 'A' ? idx : Math.max(0, doorCount - 1 - idx);
    const doorS =
      cabPos.cabBS +
      (doorCentersFromCabB[worldArrayIdx] ?? doorCentersFromCabB[Math.floor(doorCount / 2)] ?? 21.0);
    const centerX = this.getTramCenterXAtWorldS(doorS);
    const side = this.tram.blockedDoorSide;
    const worldSideSign =
      this.tram.activeCab === 'A'
        ? side === 'LEFT'
          ? -1
          : 1
        : side === 'LEFT'
          ? 1
          : -1;
    return {
      s: doorS,
      x: centerX + worldSideSign * 1.48,
      doorNumber: doorCount - idx,
      side,
    };
  }

  private computeInteractAction(): InteractActionInfo | null {
    const cabPos = this.getCabWorldPositions();
    const doorTarget = this.getFaultyDoorWorldPos();

    if (
      !this.walk.insideTram &&
      doorTarget &&
      this.tram.doorManualFixNeeded &&
      this.tram.doorManualPhase !== 'DONE' &&
      this.tram.doorManualPhase !== 'NONE'
    ) {
      const distDoor = Math.hypot(this.walk.s - doorTarget.s, this.walk.x - doorTarget.x);
      if (distDoor <= 3.6) {
        const sideChar = doorTarget.side === 'LEFT' ? 'G' : 'D';
        if (this.tram.doorManualPhase === 'UNBLOCK_PAX') {
          return {
            label: `Dégager seuil porte ${sideChar}${doorTarget.doorNumber}`,
            kind: 'UNBLOCK_DOOR',
            distanceM: Math.round(distDoor * 10) / 10,
          };
        }
        return {
          label: `Fermer & verrouiller Carré P${doorTarget.doorNumber}`,
          kind: 'MANUAL_CLOSE_DOOR',
          distanceM: Math.round(distDoor * 10) / 10,
        };
      }
    }

    if (this.walk.seated) {
      return { label: 'Se relever', kind: 'STAND_UP', distanceM: 0 };
    }

    // Bouton d'ouverture voyageur individuel sur la porte la plus proche si déverrouillée et fermée
    if (
      !this.tram.doorsLocked &&
      !this.tram.doorManualFixNeeded &&
      this.tram.speedKmh <= 0.8
    ) {
      const doorCentersFromCabB = this.getDoorCentersFromCabB();
      const doorCount = this.getDoorCount();
      const platform = this.findPlatformAtTram();
      const prefSide: DoorSide | null =
        this.tram.authorizedSide === 'LEFT' || this.tram.authorizedSide === 'RIGHT'
          ? this.tram.authorizedSide
          : platform
            ? this.getPlatformSideForActiveCab(platform)
            : null;
      let bestDoor: { dist: number; score: number; side: DoorSide; cabIdx: number } | null = null;

      for (let i = 0; i < doorCentersFromCabB.length; i++) {
        const dS = cabPos.cabBS + doorCentersFromCabB[i];
        const dX = this.getTramCenterXAtWorldS(dS);
        const cabIdx = this.tram.activeCab === 'A' ? i : doorCount - 1 - i;
        const sideNegX: DoorSide = this.tram.activeCab === 'A' ? 'LEFT' : 'RIGHT';
        const sidePosX: DoorSide = this.tram.activeCab === 'A' ? 'RIGHT' : 'LEFT';

        const candidates: Array<{ x: number; side: DoorSide }> = [
          { x: dX - 1.48, side: sideNegX },
          { x: dX + 1.48, side: sidePosX },
        ];
        for (const cand of candidates) {
          if (this.tram.authorizedSide !== null && !this.isSideAuthorized(cand.side)) continue;
          const isoArr = cand.side === 'LEFT' ? this.tram.isolatedLeftDoors : this.tram.isolatedRightDoors;
          const stateArr = cand.side === 'LEFT' ? this.tram.doorLeftStates : this.tram.doorRightStates;
          if (isoArr[cabIdx] || stateArr[cabIdx] === 'OPEN' || stateArr[cabIdx] === 'OPENING') continue;
          const dist = Math.hypot(this.walk.s - dS, this.walk.x - cand.x);
          if (dist <= 2.8) {
            const prefBonus = prefSide && cand.side === prefSide ? -0.35 : 0;
            const score = dist + prefBonus;
            if (!bestDoor || score < bestDoor.score) {
              bestDoor = { dist, score, side: cand.side, cabIdx };
            }
          }
        }
      }

      if (bestDoor) {
        const sideChar = bestDoor.side === 'LEFT' ? 'G' : 'D';
        return {
          label: `Bouton porte ${sideChar}${doorCount - bestDoor.cabIdx} (Ouvrir)`,
          kind: 'PRESS_DOOR_BUTTON',
          distanceM: Math.round(bestDoor.dist * 10) / 10,
          doorSide: bestDoor.side,
          doorIndex: bestDoor.cabIdx,
        };
      }
    }

    // Prise de poste uniquement une fois physiquement à l'intérieur d'une rame (joueur ou rame IA)
    if (this.walk.insideTram && this.walk.ridingTramId === 'PLAYER') {
      const distB = Math.hypot(this.walk.s - cabPos.cabBS, this.walk.x - cabPos.cabBX);
      const distA = Math.hypot(this.walk.s - cabPos.cabAS, this.walk.x - cabPos.cabAX);

      if (distB <= 4.8 && !this.isCabSwitchBlockedByOrlyLock('B')) {
        return { label: 'Prendre le poste (Cab. B)', kind: 'ENTER_CAB_B', distanceM: Math.round(distB * 10) / 10 };
      }
      if (distA <= 4.8 && !this.isCabSwitchBlockedByOrlyLock('A')) {
        return { label: 'Prendre le poste (Cab. A)', kind: 'ENTER_CAB_A', distanceM: Math.round(distA * 10) / 10 };
      }
    } else if (this.walk.insideTram && this.walk.ridingTramId && this.walk.ridingTramId !== 'PLAYER') {
      const ridingId = this.walk.ridingTramId;
      const aheadObj = this.aheadTrams.find((a) => a.id === ridingId);
      const oppObj = !aheadObj ? this.oppositeTrams.find((o) => o.id === ridingId) : undefined;
      if (aheadObj) {
        const driverS = aheadObj.s;
        const driverX = this.getAheadTramCenterX(aheadObj, driverS);
        const distDriver = Math.hypot(this.walk.s - driverS, this.walk.x - driverX);
        if (distDriver <= 5.2) {
          return {
            label: 'Prendre les commandes de cette rame',
            kind: 'TAKE_CONTROL_AI_TRAM',
            distanceM: Math.round(distDriver * 10) / 10,
          };
        }
      } else if (oppObj) {
        const isShunt = oppObj.turnaroundPhase === 'SHUNT_TO_DEPARTURE';
        const driverS = isShunt ? oppObj.s + TRAM_LENGTH_M : oppObj.s;
        const driverX = this.getOppositeTramCenterX(oppObj, driverS);
        const distDriver = Math.hypot(this.walk.s - driverS, this.walk.x - driverX);
        if (distDriver <= 5.2) {
          return {
            label: 'Prendre les commandes de cette rame',
            kind: 'TAKE_CONTROL_AI_TRAM',
            distanceM: Math.round(distDriver * 10) / 10,
          };
        }
      }
    }

    return null;
  }

  private getPlatformSideForActiveCab(station: RouteStation): DoorSide {
    if (this.tram.lateralX <= -1.8) {
      return this.tram.activeCab === 'A' ? 'LEFT' : 'RIGHT';
    }
    return this.tram.activeCab === 'A' ? station.platformSide : 'LEFT';
  }

  public toggleSanding() {
    if (this.tram.sandReservePct <= 0) {
      this.tram.sandingActive = false;
      this.pushToast('Réserve de sable épuisée !', 'WARNING');
      return;
    }
    this.resetVacma(false);
    this.tram.sandingActive = !this.tram.sandingActive;
    audioEngine.playSwitchClick(true);
  }

  public cycleWipers() {
    this.resetVacma(false);
    this.tram.wiperLevel = ((this.tram.wiperLevel + 1) % 3) as 0 | 1 | 2;
    audioEngine.playSwitchClick(false);
  }

  public toggleHeadlights() {
    if (!this.tram.powered) return;
    this.resetVacma(false);
    this.tram.headlights = !this.tram.headlights;
    audioEngine.playSwitchClick(false);
  }

  public ringGong(fromAutopilot = false) {
    if (!this.tram.powered) return;
    this.resetVacma(false);
    const gongAudio = this.getPlayerTramSpatialAudio(110);
    if (gongAudio.gain > 0.02) audioEngine.playGong(gongAudio.gain, gongAudio.pan);
    if (this.tram.blockedDoorIndex !== null) {
      if (this.tram.doorManualFixNeeded) {
        const doorNum = 6 - this.tram.blockedDoorIndex;
        const sideChar = (this.tram.blockedDoorSide ?? 'RIGHT') === 'LEFT' ? 'G' : 'D';
        const beepScale = this.getPlayerTramSpatialScale(95);
        if (beepScale > 0.02 && !fromAutopilot) {
          audioEngine.playDoorBlockedBeep(beepScale, this.sandbox.timeScale);
        }
        this.pushToast(
          `Porte ${sideChar}${doorNum} bloquée : sortez de cabine pour fermer manuellement sur le quai !`,
          'WARNING'
        );
      } else {
        this.beginDoorClosing(this.pendingLockOnClose, false);
        this.telemetry.incidentsResolved += 1;
        this.pushToast('Voyageur dégagé — fermeture des portes en cours.', 'INFO');
      }
    }
    if (this.blockingCarIxId) {
      const ix = this.intersections.find((i) => i.id === this.blockingCarIxId);
      if (ix && Math.abs(ix.s - this.tram.s) < 110) {
        this.blockingCarIxId = null;
        this.blockingCarTimer = 0;
        this.activeIncident = null;
        this.telemetry.incidentsResolved += 1;
        this.pushToast('L’automobiliste recule hors du gabarit après votre gong !', 'INFO');
      }
    }
    if (this.openSignalStrandedIxId) {
      const ix = this.intersections.find((i) => i.id === this.openSignalStrandedIxId);
      if (ix && Math.abs(ix.s - this.tram.s) < 115) {
        this.openSignalStrandedHonks += 1;
        if (this.openSignalStrandedHonks >= 2) {
          for (const v of ix.vehicles) {
            if (v.strandedOnRails) v.honkedAt = true;
          }
          this.pushToast('Le véhicule accélère et dégage enfin les rails !', 'INFO');
        } else {
          this.pushToast('Le conducteur réagit à peine — klaxonnez fort (H) pour qu’il dégage !', 'WARNING');
        }
      }
    }
    // Alert nearby road cars
    for (const ix of this.intersections) {
      if (Math.abs(ix.s - this.tram.s) < 90) {
        for (const v of ix.vehicles) {
          v.honkedAt = true;
        }
      }
    }
  }

  public soundHorn(fromAutopilot = false) {
    if (!this.tram.powered) return;
    this.resetVacma(false);
    const hornAudio = this.getPlayerTramSpatialAudio(140);
    if (hornAudio.gain > 0.02) {
      if (this.lineId === 'T14') {
        audioEngine.playSncfHorn(hornAudio.gain, hornAudio.pan);
      } else {
        audioEngine.playHorn(hornAudio.gain, hornAudio.pan);
      }
    }
    if (this.blockingCarIxId) {
      const ix = this.intersections.find((i) => i.id === this.blockingCarIxId);
      if (ix && Math.abs(ix.s - this.tram.s) < 150) {
        this.blockingCarIxId = null;
        this.blockingCarTimer = 0;
        this.activeIncident = null;
        this.telemetry.incidentsResolved += 1;
        this.pushToast('Voie libre ! Le véhicule gênant a dégagé le carrefour.', 'INFO');
      }
    }
    if (this.openSignalStrandedIxId) {
      const ix = this.intersections.find((i) => i.id === this.openSignalStrandedIxId);
      if (ix && Math.abs(ix.s - this.tram.s) < 165) {
        this.openSignalStrandedHonks += 1;
        if (this.openSignalStrandedHonks >= 2) {
          for (const v of ix.vehicles) {
            if (v.strandedOnRails) v.honkedAt = true;
          }
          this.pushToast('Bien klaxonné ! Le véhicule dégage les rails.', 'INFO');
        } else {
          this.pushToast('Le véhicule avance doucement — klaxonnez encore une fois (H) !', 'WARNING');
        }
      }
    }
    for (const ix of this.intersections) {
      if (Math.abs(ix.s - this.tram.s) < 130) {
        for (const v of ix.vehicles) {
          v.honkedAt = true;
        }
      }
    }
  }

  public manualNextStopAnnouncement() {
    if (!this.tram.powered) return;
    if (this.tram.blockedDoorIndex !== null || this.tram.doorForceCloseNeeded) {
      if (this.tram.doorManualFixNeeded) {
        const beepScale = this.getPlayerTramSpatialScale(95);
        if (beepScale > 0.02) audioEngine.playDoorBlockedBeep(beepScale, this.sandbox.timeScale);
        this.pushToast(
          'Intervention manuelle requise sur le quai — sortez de cabine pour fermer la porte.',
          'WARNING'
        );
        return;
      }
      this.beginDoorClosing(this.pendingLockOnClose, false);
      this.telemetry.incidentsResolved += 1;
      this.triggerAnnouncement(
        'Attention à la fermeture automatique des portes, veuillez vous éloigner du seuil.',
        'APPROACH'
      );
      return;
    }
    const next = this.stations[this.nextStationIndex];
    if (!next) return;
    const term =
      this.tram.activeCab === 'B'
        ? this.stations[0]
        : this.getActiveTerminusStation();
    const corr =
      next.connections.length > 0
        ? ` Correspondance : ${next.connections.join(', ')}.`
        : '';
    const dirPart = term ? `Direction ${term.name}. ` : '';
    this.triggerAnnouncement(`${dirPart}Prochain arrêt : ${next.name}.${corr}`, 'APPROACH');
  }

  private triggerAnnouncement(
    text: string,
    type: AnnouncementBanner['type'],
    volumeScale = 1.0
  ) {
    this.lastAnnouncementSimSec = this.telemetry.simTimeSec;
    const insidePlayerTram = this.isPlayerInPlayerCabOrSaloon();
    const extScale = !insidePlayerTram && this.tram.doorState !== 'CLOSED'
      ? this.getPlayerTramSpatialScale(35)
      : 0;
    if (insidePlayerTram || extScale > 0.05) {
      if (!this.sandbox.aiPlayerTramAutopilot) {
        this.announcement = {
          id: this.bannerSeq++,
          text,
          type,
          timestamp: performance.now(),
        };
      }
      // Émis depuis l'écran d'information voyageur situé en salle voyageurs (légèrement atténué depuis la cabine)
      const pisWorldS = this.tram.activeCab === 'B' ? this.tram.s + 14 : this.tram.s - 14;
      const speechSource: SpeechSourceSpec = {
        kind: 'SALOON_PIS',
        tramId: 'PLAYER',
        worldS: pisWorldS,
        worldX: this.tram.lateralX,
        maxDistM: 28,
      };
      audioEngine.speakAnnouncement(text, true, false, volumeScale, speechSource);
    }
  }

  private pushToast(message: string, severity: InfractionToast['severity'], allowWhenAi = false) {
    if (this.sandbox.aiPlayerTramAutopilot && !allowWhenAi) return;
    this.toast = {
      id: this.bannerSeq++,
      message,
      severity,
      expiresAt: this.telemetry.simTimeSec + 4.5,
    };
  }

  private findPlatformAtTram(): RouteStation | null {
    const stations = this.stations;
    const len = stations.length;
    if (len === 0) return null;
    const isCabB = this.tram.activeCab === 'B';
    const queryS = isCabB ? this.tram.s + this.getTramLengthM() : this.tram.s;
    let lo = 0;
    let hi = len - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const st = stations[mid];
      const delta = st.s - queryS;
      if (Math.abs(delta) <= 11) {
        return st;
      }
      if (delta < 0) {
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return null;
  }

  private refreshStationDynamicMeta(st: RouteStation) {
    st.crowdLevel =
      st.platformPassengers >= 45
        ? 'HIGH'
        : st.platformPassengers >= 15
          ? 'MEDIUM'
          : 'LOW';
    st.dwellSeconds = Math.max(
      12,
      Math.min(38, Math.round(11 + st.platformPassengers * 0.34))
    );
  }

  private seedInitialStationPassengers(startStationIdx: number) {
    const clockMult = this.getClockMultiplier();
    const headwayClockSec = this.getHeadwayMinutes() * 60;
    const headwayPhysicalSec = this.getEffectiveHeadwayPhysicalSec();
    const hour = this.getCurrentHourDecimal();
    const todFactor =
      (hour >= 7 && hour < 9) || (hour >= 16 && hour < 20)
        ? 1.15
        : hour >= 20 || hour < 6
          ? 0.72
          : 1.0;

    for (let i = 0; i < this.stations.length; i++) {
      const st = this.stations[i];
      if (i === this.stations.length - 1) {
        st.platformPassengers = 0;
        st.lastServedSimSec = -headwayPhysicalSec * 0.5;
        st.lastServedOppSimSec = -headwayPhysicalSec * 0.5;
        this.refreshStationDynamicMeta(st);
        continue;
      }

      // Temps écoulé depuis le passage du tram IA précédent sur cette station (Voie 1 & Voie 2)
      let bestGapSec = headwayPhysicalSec * (0.65 + (i % 3) * 0.12);
      for (const ahead of this.aheadTrams) {
        if (ahead.s >= st.s) {
          const distPast = ahead.s - st.s;
          const timeSincePass = distPast / 6.3;
          if (timeSincePass < bestGapSec) {
            bestGapSec = timeSincePass;
          }
        }
      }
      let bestOppGapSec = headwayPhysicalSec * (0.58 + ((i + 1) % 3) * 0.14);
      const oppStopS = st.s - 45;
      for (const opp of this.oppositeTrams) {
        if (opp.s <= oppStopS) {
          const distPast = oppStopS - opp.s;
          const timeSincePass = distPast / 7.2;
          if (timeSincePass < bestOppGapSec) {
            bestOppGapSec = timeSincePass;
          }
        }
      }

      if (i === startStationIdx) {
        // Quai de départ : pleine période d'intervalle accumulée prête à monter
        const intervals30s = Math.max(4, (headwayClockSec / 30) * 0.92);
        st.platformPassengers = Math.round(st.paxPer30Sec * intervals30s * todFactor);
        st.lastServedSimSec = -headwayPhysicalSec;
        st.lastServedOppSimSec = -bestOppGapSec;
        this.refreshStationDynamicMeta(st);
        continue;
      }

      const intervals30s = Math.max(0.15, (bestGapSec * clockMult) / 30);
      st.platformPassengers = Math.min(
        320,
        Math.round(st.paxPer30Sec * intervals30s * todFactor * (0.9 + Math.random() * 0.2))
      );
      st.lastServedSimSec = -bestGapSec;
      st.lastServedOppSimSec = -bestOppGapSec;
      this.refreshStationDynamicMeta(st);
    }
  }

  private serveStationArrival(station: RouteStation) {
    const activeTerm = this.getActiveTerminusStation();
    const isCabB = this.tram.activeCab === 'B';
    const isCabBTp = isCabB && station.id === this.playerShortTurnStationId;
    const isArrivalTerminus =
      (station.id === activeTerm.id && !isCabB) || ((station.order === 1 || isCabBTp) && isCabB);
    const alreadyServed = isCabB ? this.returnServedIds.has(station.id) : station.served;

    if (isArrivalTerminus || this.evacuatedEmptyRun) {
      this.activeStopAlightLeft = Math.max(this.activeStopAlightLeft, this.tram.passengerCount);
      const isSingleStopDiag =
        !this.evacuatedEmptyRun &&
        (this.tram.onDepartureTrack ||
          isCabBTp ||
          (!isCabB && station.id === this.playerShortTurnStationId));
      if (isSingleStopDiag) {
        if (station.platformPassengers < 14) {
          station.platformPassengers = 18 + Math.floor(Math.random() * 18);
        }
      } else {
        station.platformPassengers = 0;
      }
      this.refreshStationDynamicMeta(station);
    }

    if (!alreadyServed) {
      this.stationDoorFailCount = 0;
      if (isCabB) {
        this.returnServedIds.add(station.id);
      } else {
        station.served = true;
      }
      station.actualArrivalSec = this.telemetry.simTimeSec;
      const targetStopS = isCabB ? station.s - this.getTramLengthM() : station.s;
      const errM = Math.round((this.tram.s - targetStopS) * 10) / 10;
      station.stopErrorM = errM;
      this.telemetry.stationsServed += 1;
      this.telemetry.stopErrorSumM += Math.abs(errM);
      this.telemetry.precisionStopsCount += 1;

      if (Math.abs(errM) <= 0.85 && station.order > 1 && station.id !== activeTerm.id) {
        this.telemetry.comfortScore = Math.min(100, this.telemetry.comfortScore + 1);
        if (this.tram.controlMode === 'DRIVING') {
          audioEngine.playPrecisionStopChime();
        }
        this.pushToast(`Arrêt précis à quai (±${Math.abs(errM).toFixed(1)} m) !`, 'INFO');
      }

      if (!this.evacuatedEmptyRun) {
        const schedArr = isCabB
          ? (this.returnSchedule[station.order - 1]?.arrivalSec ?? station.scheduledArrivalSec)
          : station.scheduledArrivalSec;
        const delta = this.telemetry.simTimeSec - schedArr;
        if (delta > 35) {
          this.telemetry.punctualityScore = Math.max(40, this.telemetry.punctualityScore - 2.5);
        } else if (delta < -20) {
          this.telemetry.punctualityScore = Math.max(50, this.telemetry.punctualityScore - 1.5);
        }
      }

      // Descente réaliste selon la taille de station (ou totale au terminus d'arrivée final / provisoire / rame évacuée)
      if (isArrivalTerminus || this.evacuatedEmptyRun) {
        this.activeStopAlightLeft = this.tram.passengerCount;
      } else {
        const isMajorHub = station.connections.length > 0 || station.paxPer30Sec >= 7;
        const alightFrac = isMajorHub
          ? 0.24 + Math.random() * 0.14
          : 0.08 + Math.random() * 0.09;
        this.activeStopAlightLeft = Math.min(
          this.tram.passengerCount,
          Math.max(2, Math.round(this.tram.passengerCount * alightFrac))
        );
      }
      this.activeStopPaxFracAccum = 0;
    }

    if (!this.announcedArrivalSet.has(station.id)) {
      this.announcedArrivalSet.add(station.id);
      const isProvTerm =
        (!isCabB &&
          (station.id === this.pccRegulation.provisionalTerminusId ||
            station.id === this.playerShortTurnStationId)) ||
        isCabBTp;
      const isLast = isArrivalTerminus || isProvTerm;
      if (isLast) {
        let provWaitText = '';
        if (isProvTerm && this.lineId !== 'T14') {
          const sielInfo = this.getStationSielInfo(station.id);
          const nextArr =
            sielInfo.dir2Arrivals.find((a) => !a.delayed && a.etaMinutes > 0) ??
            sielInfo.dir1Arrivals.find((a) => !a.delayed && a.etaMinutes > 0);
          provWaitText = nextArr
            ? ` Prochain train dans ${nextArr.etaMinutes} min.`
            : ' Prochain train prochainement.';
        }
        this.triggerAnnouncement(
          isProvTerm
            ? `Terminus provisoire ${station.name}.${provWaitText} Tous les voyageurs sont invités à descendre en raison des perturbations.`
            : `Terminus ${station.name}. Tous les voyageurs sont invités à descendre. Merci d'avoir voyagé sur le réseau.`,
          'ARRIVAL'
        );
      } else {
        const corr =
          station.connections.length > 0
            ? ` Correspondance ${station.connections.join(', ')}.`
            : '';
        this.triggerAnnouncement(`${station.name}.${corr}`, 'ARRIVAL');
      }
    }
  }

  public update(dtRaw: number) {
    if (this.status !== 'RUNNING') {
      this.syncAudioStateNow(false);
      audioEngine.updateContinuous(0, 0, this.tram.s, 0, false, true, this.tram.powered, 0, false, 0);
      return;
    }

    const timeScale = this.sandbox.timeScale;
    const isFastScale = timeScale >= 12;

    if (isFastScale) {
      // Pour les vitesses élevées (x12, x16, x20) : sous-pas fins synchronisés entre physique, signaux et IA pour éviter tout blocage
      const totalSimDt = Math.min(0.55, Math.max(0.001, dtRaw * timeScale));
      const subSteps = Math.min(10, Math.max(1, Math.ceil(totalSimDt / 0.055)));
      const subDt = totalSimDt / subSteps;
      for (let s = 0; s < subSteps; s++) {
        this.stepSimulation(subDt, subDt, subDt);
      }
    } else {
      const baseDt = Math.min(0.04, Math.max(0.001, dtRaw));
      const steps = Math.max(1, Math.min(8, timeScale));
      for (let s = 0; s < steps; s++) {
        this.stepSimulation(baseDt, baseDt, baseDt);
      }
    }

    // Audio continu attaché à l'écouteur réel (personnage en mode voyageur/marche, sinon poste de conduite)
    const listenerPos = this.getAudioListenerPosition();
    const tracker = this.getAudioTramTracker();
    const isTeleportJump =
      Math.hypot(listenerPos.s - this.prevAudioListenerS, listenerPos.x - this.prevAudioListenerX) > 28 ||
      listenerPos.insideTramId !== this.prevAudioInsideTramId;
    audioEngine.syncSpatialSources(listenerPos, tracker, isTeleportJump);
    this.prevAudioListenerS = listenerPos.s;
    this.prevAudioListenerX = listenerPos.x;
    this.prevAudioInsideTramId = listenerPos.insideTramId;
    const audioEnv = this.getAudioEnvironmentAtListener(listenerPos);
    if (this.tram.controlMode === 'DRIVING') {
      const seg = getSceneryAt(this.segments, this.tram.s);
      audioEngine.updateContinuous(
        this.tram.speedKmh,
        this.tram.throttleCommand,
        this.tram.s,
        this.weather.rainIntensity,
        this.tram.isSliding,
        false,
        this.tram.powered,
        Math.abs(seg.curvature),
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
        const seg = getSceneryAt(this.segments, this.tram.s);
        audioEngine.updateContinuous(
          this.tram.speedKmh,
          this.tram.throttleCommand,
          this.tram.s,
          this.weather.rainIntensity,
          this.tram.isSliding,
          false,
          this.tram.powered,
          Math.abs(seg.curvature),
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
        const aheadObj = this.aheadTrams.find((a) => a.id === ridingId);
        const oppObj = !aheadObj ? this.oppositeTrams.find((o) => o.id === ridingId) : undefined;
        const aiTram = aheadObj ?? oppObj;
        if (aiTram) {
          const segAi = getSceneryAt(this.segments, aiTram.s);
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
            Math.abs(segAi.curvature),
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
        } else {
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
            audioEnv
          );
        }
      }
    } else {
      // Sur le quai / voie publique : entendre la rame dominante + jusqu'à 2 rames IA secondaires en parallèle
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
            curv: Math.abs(getSceneryAt(this.segments, this.tram.s).curvature),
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
            curv: Math.abs(getSceneryAt(this.segments, a.s).curvature),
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
            curv: Math.abs(getSceneryAt(this.segments, o.s).curvature),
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

  private stepSimulation(dt: number, worldAiDt = dt, tramAiDt = worldAiDt) {
    const clockMult = this.getClockMultiplier();
    const clockDt = dt * clockMult;
    this.telemetry.simTimeSec += dt;
    this.telemetry.clockTimeSec += clockDt;
    this.telemetry.elapsedRunSec += dt;
    this.collisionCooldownSec = Math.max(0, this.collisionCooldownSec - dt);
    this.aiIncidentCooldownSec = Math.max(0, this.aiIncidentCooldownSec - dt);
    this.aiAutopilotHornCooldownSec = Math.max(0, this.aiAutopilotHornCooldownSec - dt);

    if (this.toast && this.telemetry.simTimeSec > this.toast.expiresAt) {
      this.toast = null;
    }
    if (this.pccMessage && this.telemetry.simTimeSec > this.pccMessage.expiresAt) {
      this.pccMessage = null;
    }
    if (
      this.pendingPlayerPaceMode !== null &&
      this.pendingPlayerPaceApplyAtSimSec !== null &&
      this.telemetry.simTimeSec >= this.pendingPlayerPaceApplyAtSimSec
    ) {
      const targetMode = this.pendingPlayerPaceMode;
      this.playerPaceMode = targetMode;
      this.playerPaceSetAtSimSec = this.telemetry.simTimeSec;
      this.pendingPlayerPaceMode = null;
      this.pendingPlayerPaceApplyAtSimSec = null;
      if (targetMode === 'CATCHUP') {
        this.pccFastTramIds.add('PLAYER');
        this.pccRegulation.holdUntilNotice = false;
        this.pccRegulation.holdReason = null;
        this.pccRegulation.holdRemainingSec = 0;
      } else {
        this.pccFastTramIds.delete('PLAYER');
      }
      if (this.saeivPaceNotice && this.saeivPaceNotice.targetMode === targetMode) {
        this.saeivPaceNotice = {
          ...this.saeivPaceNotice,
          applyAtSimSec: null,
        };
      }
      this.sielCache.clear();
    }

    const isFastScale = this.sandbox.timeScale >= 12;

    // 1. Dynamic weather cycle (synchronisé avec l'horloge du jeu ×clockMult)
    if (!isFastScale && this.weather.mode === 'DYNAMIC') {
      this.weather.nextChangeInSec -= clockDt;
      if (this.weather.nextChangeInSec <= 0) {
        this.dynamicWeatherIdx = (this.dynamicWeatherIdx + 1) % DYNAMIC_SEQUENCE.length;
        const nextW = DYNAMIC_SEQUENCE[this.dynamicWeatherIdx];
        this.targetWeather = nextW;
        this.weather.active = nextW;
        this.weather.windStrength = nextW === 'STORM' ? 0.85 : nextW === 'LIGHT_RAIN' ? 0.35 : 0.1;
        this.weather.nextChangeInSec = 240 + Math.random() * 150;
        const labels: Record<ActiveWeather, string> = {
          DRY: 'Éclaircie — Rails secs',
          LIGHT_RAIN: 'Averse — Adhérence réduite',
          STORM: 'Orage fort — Risque d’enrayage élevé',
          FOG: 'Brouillard dense — Visibilité réduite',
          ICE: 'Gel sur les rails — Adhérence critique',
        };
        this.pushToast(`Météo évolutive : ${labels[nextW]}`, 'INFO');
      }

      const targetProf = WEATHER_PROFILES[this.targetWeather];
      const blendRate = Math.min(1, clockDt * 0.08);
      this.weather.adhesionMu += (targetProf.mu - this.weather.adhesionMu) * blendRate;
      this.weather.visibilityM += (targetProf.vis - this.weather.visibilityM) * blendRate;
      this.weather.rainIntensity += (targetProf.rain - this.weather.rainIntensity) * blendRate;
      this.weather.fogIntensity += (targetProf.fog - this.weather.fogIntensity) * blendRate;
      this.weather.frostIntensity += (targetProf.frost - this.weather.frostIntensity) * blendRate;
    }

    // 2. Wiper sweep animation + stroke SFX
    if (this.tram.powered && this.tram.wiperLevel > 0) {
      const freq = this.tram.wiperLevel === 2 ? 2.1 : 1.05;
      const nextAngle = (this.tram.wiperAngle + dt * freq) % 1;
      if (
        (this.lastWiperAngle < 0.5 && nextAngle >= 0.5) ||
        nextAngle < this.lastWiperAngle
      ) {
        if (!isFastScale && this.isPlayerInPlayerCabOrSaloon()) {
          audioEngine.playWiperStroke(this.tram.wiperLevel === 2);
        }
      }
      this.lastWiperAngle = nextAngle;
      this.tram.wiperAngle = nextAngle;
    } else {
      this.tram.wiperAngle = Math.max(0, this.tram.wiperAngle - dt * 1.5);
      this.lastWiperAngle = this.tram.wiperAngle;
    }

    // 2a. Orage : éclair visuel + tonnerre périodique & approche avion d'Orly (coupé aux vitesses rapides >= x12)
    this.stormFlashIntensity = Math.max(0, this.stormFlashIntensity - dt * 2.6);
    if (!isFastScale) {
      if (this.weather.active === 'STORM') {
        this.stormThunderTimer -= dt;
        if (this.stormThunderTimer <= 0) {
          this.stormThunderTimer = 18 + Math.random() * 16;
          this.stormFlashIntensity = 0.9;
          audioEngine.playThunderClap();
        }
      }
      const orlySt = this.stationById.get('aeroport-orly-t4');
      const listenerRefS = this.tram.controlMode === 'WALKING' ? this.walk.s : this.tram.s;
      if (orlySt && Math.abs(listenerRefS - orlySt.s) < 650) {
        if (this.orlyPlaneProgress < 0) {
          this.orlyPlaneProgress = 0;
        } else {
          this.orlyPlaneProgress = (this.orlyPlaneProgress + dt * 0.045) % 1.35;
        }
        if (!this.orlyPlaneSfxPlayed && Math.abs(listenerRefS - orlySt.s) < 160) {
          this.orlyPlaneSfxPlayed = true;
          audioEngine.playAirportPlaneFlyover();
        }
      } else {
        this.orlyPlaneProgress = -1;
      }
    } else {
      this.orlyPlaneProgress = -1;
    }

    // 2b. Walking mode movement & collisions complètes (portes ouvertes, quais, mobilier, poteaux, bâtiments, rames, voitures)
    if (this.tram.controlMode === 'WALKING') {
      const tramLen = this.getTramLengthM();
      const DOOR_CENTERS = this.getDoorCentersFromCabB();
      const mag = this.walk.seated ? 0 : Math.hypot(this.walk.moveForward, this.walk.moveStrafe);
      let stepPending = false;
      let ds = 0;
      let dx = 0;
      if (mag > 0.08) {
        const walkSpeed = 4.9;
        const normF = this.walk.moveForward / Math.max(1, mag);
        const normS = this.walk.moveStrafe / Math.max(1, mag);
        const cosY = Math.cos(this.walk.yaw);
        const sinY = Math.sin(this.walk.yaw);
        ds = (cosY * normF - sinY * normS) * walkSpeed * dt;
        dx = (sinY * normF + cosY * normS) * walkSpeed * dt;

        const prevBob = Math.floor(this.walk.bobPhase / Math.PI);
        this.walk.bobPhase += dt * 9.5 * Math.min(1, mag);
        if (Math.floor(this.walk.bobPhase / Math.PI) !== prevBob) {
          stepPending = true;
        }
      } else {
        this.walk.bobPhase = 0;
      }

      const cabPos = this.getCabWorldPositions();

      if (this.walk.insideTram) {
        const ridingId = this.walk.ridingTramId ?? 'PLAYER';
        let rearS = cabPos.cabBS;
        let frontS = cabPos.cabAS;
        let speedMs = this.tram.speedMs;
        let getCenter = (ws: number) => this.getTramCenterXAtWorldS(ws);
        let playerNegOps: number[] | null =
          this.tram.activeCab === 'A'
            ? this.tram.doorLeftOpenings
            : [...this.tram.doorRightOpenings].reverse();
        let playerPosOps: number[] | null =
          this.tram.activeCab === 'A'
            ? this.tram.doorRightOpenings
            : [...this.tram.doorLeftOpenings].reverse();
        let aiNegOp = 0;
        let aiPosOp = 0;
        let validTram = true;

        if (ridingId !== 'PLAYER') {
          playerNegOps = null;
          playerPosOps = null;
          const aheadObj = this.aheadTrams.find((a) => a.id === ridingId);
          const oppObj = !aheadObj ? this.oppositeTrams.find((o) => o.id === ridingId) : undefined;
          if (aheadObj) {
            rearS = aheadObj.s - tramLen;
            frontS = aheadObj.s;
            speedMs = aheadObj.speedMs;
            getCenter = (ws) => this.getAheadTramCenterX(aheadObj, ws);
            const aiOp = this.getAiTramDoorOpening(aheadObj.doorState, aheadObj.dwellTimer);
            const centerX = this.getAheadTramCenterX(aheadObj, aheadObj.s - tramLen * 0.5);
            const nearSt = this.stations.find((st) => Math.abs(st.s - aheadObj.s) < 60);
            const side = centerX < -1.8 ? 'LEFT' : (nearSt?.platformSide ?? 'RIGHT');
            aiNegOp = side === 'LEFT' ? aiOp : 0;
            aiPosOp = side === 'RIGHT' ? aiOp : 0;
          } else if (oppObj) {
            rearS = oppObj.s;
            frontS = oppObj.s + tramLen;
            speedMs = oppObj.speedMs;
            getCenter = (ws) => this.getOppositeTramCenterX(oppObj, ws);
            const aiOp = this.getAiTramDoorOpening(oppObj.doorState, oppObj.dwellTimer);
            const centerX = this.getOppositeTramCenterX(oppObj, oppObj.s + tramLen * 0.5);
            const onTrack1Side = centerX > -1.8;
            aiNegOp = onTrack1Side ? 0 : aiOp;
            aiPosOp = onTrack1Side ? aiOp : 0;
          } else {
            validTram = false;
          }
        }

        if (!validTram) {
          this.walk.insideTram = false;
          this.walk.seated = false;
          this.walk.seatKind = null;
          this.walk.ridingTramId = null;
          this.walk.s = Math.max(0, Math.min(this.routeLengthM, this.walk.s));
          this.walk.x = 2.6;
          this.walk.y = this.getGroundElevationAt(this.walk.s, this.walk.x);
        } else {
          if (!this.walk.seated) {
            const nextRelS = Math.max(1.25, Math.min(tramLen - 1.25, (this.walk.ridingRelS ?? tramLen * 0.5) + ds));
            let nextRelX = (this.walk.ridingRelX ?? 0) + dx;

            // Collisions douces avec les rangées de sièges sur les côtés (hors plateformes de portes)
            const inDoorVestibule = DOOR_CENTERS.some((dc) => Math.abs(dc - nextRelS) < 1.12);
            if (!inDoorVestibule && Math.abs(nextRelX) > 0.62) {
              // Ralentit/bloque dans les coffres de sièges
              if (Math.abs(this.walk.ridingRelX ?? 0) <= 0.62) {
                nextRelX = Math.sign(nextRelX) * 0.62;
              }
            }

            // Sortie physique UNIQUEMENT par une porte OUVERTE à l'arrêt
            let exitedThroughDoor = false;
            if (Math.abs(nextRelX) >= 0.98) {
              const sideSign = nextRelX < 0 ? -1 : 1;
              const sideOpenings =
                playerNegOps && playerPosOps
                  ? sideSign < 0
                    ? playerNegOps
                    : playerPosOps
                  : null;
              const aiOpenAmt = sideSign < 0 ? aiNegOp : aiPosOp;
              const openIdx = DOOR_CENTERS.findIndex(
                (dc, idx) =>
                  Math.abs(dc - nextRelS) <= 0.66 &&
                  (sideOpenings ? (sideOpenings[idx] ?? 0) : aiOpenAmt) >= 0.45
              );
              if (openIdx >= 0 && speedMs < 1.2) {
                const worldS = rearS + nextRelS;
                const centerX = getCenter(worldS);
                this.walk.insideTram = false;
                this.walk.seated = false;
                this.walk.seatKind = null;
                this.walk.ridingTramId = null;
                this.walk.s = worldS;
                this.walk.x = centerX + sideSign * 1.72;
                this.walk.y = this.getGroundElevationAt(this.walk.s, this.walk.x);
                exitedThroughDoor = true;
                audioEngine.playCabDoor();
                this.pushToast('Sorti de la rame par la porte ouverte.', 'INFO');
              } else {
                nextRelX = Math.sign(nextRelX) * 0.96;
              }
            }

            if (!exitedThroughDoor) {
              this.walk.ridingRelS = nextRelS;
              this.walk.ridingRelX = nextRelX;
              this.walk.s = rearS + nextRelS;
              this.walk.x = getCenter(this.walk.s) + nextRelX;
              this.walk.y = 2.04;
            }
            if (stepPending) audioEngine.playFootstep('SALOON');
          } else {
            this.walk.s = rearS + (this.walk.ridingRelS ?? 22);
            this.walk.x = getCenter(this.walk.s) + (this.walk.ridingRelX ?? 0);
            this.walk.y = 1.54;
          }
        }
      } else {
        if (!this.walk.seated) {
          const prevS = this.walk.s;
          const prevX = this.walk.x;
          this.walk.s += ds;
          this.walk.x += dx;

          // Limites longitudinales du réseau et façades des immeubles le long de la ligne
          const originS = this.stations[0]?.s ?? 0;
          const physicalEndS = this.stations[this.stations.length - 1]?.s ?? this.routeLengthM;
          if (this.isSingleTrack) {
            this.walk.s = Math.max(originS - 64, Math.min(physicalEndS + 28, this.walk.s));
            this.walk.x = Math.max(-16.2, Math.min(16.2, this.walk.x));
          } else {
            this.walk.s = Math.max(originS - 214, Math.min(physicalEndS + 162, this.walk.s));
            const segWalk = getSceneryAt(this.segments, this.walk.s);
            const wallHalfSpan =
              segWalk.scenery === 'PARIS_HAUSSMANN' || segWalk.scenery === 'PARIS_13E_DALLE'
                ? 17.6
                : 19.8;
            this.walk.x = Math.max(-wallHalfSpan, Math.min(wallHalfSpan, this.walk.x));
          }

          const PLAYER_R = 0.25;
          const pushCircle = (cx: number, cs: number, radius: number) => {
            const diffX = this.walk.x - cx;
            const diffS = this.walk.s - cs;
            const d = Math.hypot(diffX, diffS);
            const minD = radius + PLAYER_R;
            if (d < minD) {
              if (d < 0.001) {
                this.walk.x = cx + minD;
              } else {
                this.walk.x = cx + (diffX / d) * minD;
                this.walk.s = cs + (diffS / d) * minD;
              }
            }
          };

          const pushAABB = (x0: number, x1: number, s0: number, s1: number) => {
            const minX = Math.min(x0, x1) - PLAYER_R;
            const maxX = Math.max(x0, x1) + PLAYER_R;
            const minS = Math.min(s0, s1) - PLAYER_R;
            const maxS = Math.max(s0, s1) + PLAYER_R;
            if (this.walk.x > minX && this.walk.x < maxX && this.walk.s > minS && this.walk.s < maxS) {
              const penLeft = this.walk.x - minX;
              const penRight = maxX - this.walk.x;
              const penBack = this.walk.s - minS;
              const penFront = maxS - this.walk.s;
              const minPen = Math.min(penLeft, penRight, penBack, penFront);
              if (minPen === penLeft) this.walk.x = minX;
              else if (minPen === penRight) this.walk.x = maxX;
              else if (minPen === penBack) this.walk.s = minS;
              else this.walk.s = maxS;
            }
          };

          // 1. Interaction & collisions physiques avec TOUTES les rames (Joueur + IA Voie 1 + IA Voie 2) sans allocation de tableaux
          const checkWalkingTramCollision = (
            id: string,
            rearS: number,
            frontS: number,
            speedMs: number,
            getCenter: (ws: number) => number,
            playerNegOp: number[] | null,
            playerPosOp: number[] | null,
            aiNegOpVal: number,
            aiPosOpVal: number,
            label: string
          ): boolean => {
            if (this.walk.s < rearS - PLAYER_R || this.walk.s > frontS + PLAYER_R) {
              return false;
            }
            const cX = getCenter(Math.max(rearS, Math.min(frontS, this.walk.s)));
            const halfTramClear = 1.32 + PLAYER_R;
            if (Math.abs(this.walk.x - cX) < halfTramClear) {
              const relS = this.walk.s - rearS;
              const approachSide: -1 | 1 = (prevX - cX) < 0 ? -1 : 1;
              const sideOps =
                playerNegOp && playerPosOp
                  ? approachSide < 0
                    ? playerNegOp
                    : playerPosOp
                  : null;
              const aiSideOp = approachSide < 0 ? aiNegOpVal : aiPosOpVal;
              const openDoorIdx = DOOR_CENTERS.findIndex(
                (dc, idx) =>
                  Math.abs(dc - relS) <= 0.68 &&
                  (sideOps ? (sideOps[idx] ?? 0) : aiSideOp) >= 0.45
              );
              if (
                openDoorIdx >= 0 &&
                speedMs < 1.2 &&
                relS > 1.2 &&
                relS < tramLen - 1.2
              ) {
                this.walk.insideTram = true;
                this.walk.seated = false;
                this.walk.seatKind = null;
                this.walk.ridingTramId = id;
                this.walk.ridingRelS = relS;
                this.walk.ridingRelX = approachSide * 0.78;
                this.walk.x = cX + approachSide * 0.78;
                this.walk.y = 2.04;
                audioEngine.playCabDoor();
                this.pushToast(`Monté à bord (${label}) par la porte ouverte.`, 'INFO');
                return true;
              } else {
                const penX = halfTramClear - Math.abs(this.walk.x - cX);
                const penRear = this.walk.s - (rearS - PLAYER_R);
                const penFront = frontS + PLAYER_R - this.walk.s;
                if (Math.min(penRear, penFront) < penX && (prevS < rearS || prevS > frontS)) {
                  this.walk.s = prevS < rearS ? rearS - PLAYER_R : frontS + PLAYER_R;
                } else {
                  const pushSign = (prevX !== cX ? prevX - cX : this.walk.x - cX) < 0 ? -1 : 1;
                  this.walk.x = cX + pushSign * halfTramClear;
                }
              }
            }
            return false;
          };

          let enteredTram = false;
          if (this.walk.s >= cabPos.cabBS - 2 && this.walk.s <= cabPos.cabAS + 2) {
            const pNeg =
              this.tram.activeCab === 'A'
                ? this.tram.doorLeftOpenings
                : [...this.tram.doorRightOpenings].reverse();
            const pPos =
              this.tram.activeCab === 'A'
                ? this.tram.doorRightOpenings
                : [...this.tram.doorLeftOpenings].reverse();
            enteredTram = checkWalkingTramCollision(
              'PLAYER',
              cabPos.cabBS,
              cabPos.cabAS,
              this.tram.speedMs,
              (ws) => this.getTramCenterXAtWorldS(ws),
              pNeg,
              pPos,
              0,
              0,
              this.lineId === 'T14' ? 'votre Citadis Dualis' : 'votre Citadis 405'
            );
          }
          if (!enteredTram) {
            for (const a of this.aheadTrams) {
              if (a.s >= this.walk.s - 6 && a.s - tramLen <= this.walk.s + 6) {
                const op = this.getAiTramDoorOpening(a.doorState, a.dwellTimer);
                const centerX = this.getAheadTramCenterX(a, a.s - tramLen * 0.5);
                const nearSt = this.stations.find((st) => Math.abs(st.s - a.s) < 60);
                const side = centerX < -1.8 ? 'LEFT' : (nearSt?.platformSide ?? 'RIGHT');
                if (
                  checkWalkingTramCollision(
                    a.id,
                    a.s - tramLen,
                    a.s,
                    a.speedMs,
                    (ws) => this.getAheadTramCenterX(a, ws),
                    null,
                    null,
                    side === 'LEFT' ? op : 0,
                    side === 'RIGHT' ? op : 0,
                    `rame ${this.lineId} (${a.destinationLabel})`
                  )
                ) {
                  enteredTram = true;
                  break;
                }
              }
            }
          }
          if (!enteredTram) {
            for (const o of this.oppositeTrams) {
              if (o.s + tramLen >= this.walk.s - 6 && o.s <= this.walk.s + 6) {
                const op = this.getAiTramDoorOpening(o.doorState, o.dwellTimer);
                const centerX = this.getOppositeTramCenterX(o, o.s + tramLen * 0.5);
                const onTrack1Side = centerX > -1.8;
                if (
                  checkWalkingTramCollision(
                    o.id,
                    o.s,
                    o.s + tramLen,
                    o.speedMs,
                    (ws) => this.getOppositeTramCenterX(o, ws),
                    null,
                    null,
                    onTrack1Side ? 0 : op,
                    onTrack1Side ? op : 0,
                    `rame ${this.lineId} (${o.destinationLabel})`
                  )
                ) {
                  enteredTram = true;
                  break;
                }
              }
            }
          }

          if (!enteredTram) {
            // 2. Collisions avec quais & mobilier urbain des stations proches
            for (const st of this.stations) {
              if (Math.abs(this.walk.s - st.s) > 75) continue;
              const sStart = st.s - 56;
              const sEnd = st.s + 6;
              const span = sEnd - sStart;
              const isPhysicalEnd = st.order === this.stations.length;

              if (this.isSingleTrack) {
                // Quai unique Voie 1 T14 (1.35..5.35)
                const xTrackEdge = 1.35;
                const xOuterEdge = 5.35;
                // Bordure basse extérieure 3D (accès ouverts aux extrémités)
                pushAABB(xOuterEdge - 0.12, xOuterEdge + 0.1, sStart + 3.5, sEnd - 3.5);

                // Abri Transilien T14 (paroi vitrée arrière + poteaux avant uniquement, passage libre)
                const shelterStart = sStart + span * 0.3;
                const shelterEnd = sStart + span * 0.7;
                const shelterInnerX = xTrackEdge + 1.45;
                const shelterOuterX = xOuterEdge - 0.25;
                pushAABB(shelterOuterX - 0.04, shelterOuterX + 0.04, shelterStart, shelterEnd);
                for (const supportS of [shelterStart, (shelterStart + shelterEnd) * 0.5, shelterEnd]) {
                  pushCircle(shelterInnerX, supportS, 0.08);
                }

                // Banc bois + poubelle
                const benchS = (shelterStart + shelterEnd) * 0.5;
                const benchX = shelterOuterX - 0.46;
                pushAABB(benchX - 0.24, benchX + 0.24, benchS - 1.45, benchS + 1.45);
                const binS = shelterEnd + 1.25;
                const binX = shelterOuterX - 0.52;
                pushAABB(binX - 0.22, binX + 0.22, binS - 0.22, binS + 0.22);

                // Écran Infogare centré dans le quai (boardX = 4.20m)
                const boardS = sStart + span * 0.8;
                const boardX = xOuterEdge - 1.15;
                pushAABB(boardX - 0.86, boardX + 0.86, boardS - 0.11, boardS + 0.11);

                // Plaques SNCF décalées sur la bordure extérieure (x = 4.99m)
                const signX = xOuterEdge - 0.36;
                for (const signS of [sStart + 9, sEnd - 9]) {
                  pushCircle(signX, signS - 1.15, 0.08);
                  pushCircle(signX, signS + 1.15, 0.08);
                }
                continue;
              }

              // T9 : Bouches de métro, monuments & hall terminus
              if (st.id === 'aeroport-orly-t4') {
                pushAABB(5.6, 15.8, st.s + 8, st.s + 15.5);
                pushAABB(16.95, 18.05, st.s + 25.45, st.s + 26.55);
              } else if (st.id === 'place-ditalie') {
                const sMetro = isPhysicalEnd ? st.s + 10 : st.s - 12;
                pushAABB(6.8, 9.5, sMetro, sMetro + 4.8);
                pushCircle(6.45, sMetro, 0.22);
                const sMon = isPhysicalEnd ? st.s + 24 : st.s - 22;
                pushCircle(11.4, sMon, 1.95);
              } else if (st.order === 1 || st.id === 'porte-de-choisy' || isPhysicalEnd) {
                const sMetro = isPhysicalEnd ? st.s + 10 : st.s - 20;
                pushAABB(6.6, 9.4, sMetro, sMetro + 4.8);
                pushCircle(6.35, sMetro, 0.22);
              }

              // Plateformes T9 Voie 2 (-8.95..-4.95) & Voie 1 (1.35..5.35) avec symétrie centrale exacte
              for (const plat of [
                { xTrackEdge: -4.95, xOuterEdge: -8.95 },
                { xTrackEdge: 1.35, xOuterEdge: 5.35 },
              ]) {
                const dirSign = plat.xOuterEdge > plat.xTrackEdge ? 1 : -1;
                const isRightPlat = dirSign > 0;
                const shStart = isRightPlat ? sEnd - 35 : sStart + 12;
                const shEnd = isRightPlat ? sEnd - 12 : sStart + 35;

                const wallIn = plat.xOuterEdge - dirSign * 0.16;
                const wallOut = plat.xOuterEdge + dirSign * 0.14;
                pushAABB(wallIn, wallOut, sStart + 3.9, sEnd - 3.9);

                // Kiosque billetterie « Tickets - navigo »
                const kioskS = isRightPlat ? sStart + 8.5 : sEnd - 8.5;
                const kioskBackX = plat.xOuterEdge - dirSign * 0.25;
                const kioskFrontX = plat.xOuterEdge - dirSign * 0.92;
                const faceX = kioskFrontX + dirSign * 0.32;
                pushAABB(kioskBackX, faceX, kioskS - 2.48, kioskS + 2.48);

                // Paroi vitrée arrière de l'aubette + 2 arches extrêmes
                const shBackX = plat.xOuterEdge - dirSign * 0.44;
                const shFrontX = plat.xTrackEdge + dirSign * 1.32;
                pushAABB(shBackX - 0.1, shBackX + 0.1, shStart, shEnd);
                for (const archS of [shStart, shEnd]) {
                  pushAABB(shBackX, shFrontX + dirSign * 0.55, archS - 0.18, archS + 0.18);
                }

                // 3 bancs pierre
                for (const benchS of [shStart + 4.5, shStart + 11.5, shStart + 18.5]) {
                  const benchX = shBackX - dirSign * 0.48;
                  pushAABB(benchX - 0.28, benchX + 0.28, benchS - 1.6, benchS + 1.6);
                }

                // Poubelle, Totem T9, Poteau 45m & Poteaux panneau fin de quai
                const binS = isRightPlat ? shEnd + 1.1 : shStart - 1.1;
                const binX = shBackX - dirSign * 0.95;
                pushAABB(binX - 0.22, binX + 0.22, binS - 0.22, binS + 0.22);

                const totemS = isRightPlat ? sEnd - 8.2 : sStart + 8.2;
                const totemX = plat.xOuterEdge - dirSign * 0.62;
                pushAABB(totemX - 0.26, totemX + 0.26, totemS - 0.16, totemS + 0.16);

                const stopMarkS = isRightPlat ? sEnd - 6 : sStart + 6;
                pushCircle(plat.xTrackEdge + dirSign * 0.32, stopMarkS, 0.22);

                const signZ = isRightPlat ? sEnd - 3.6 : sStart + 3.6;
                const signX0 = plat.xTrackEdge + dirSign * 0.38;
                const signX1 = plat.xTrackEdge + dirSign * 2.98;
                pushCircle(signX0 + dirSign * 0.25, signZ, 0.14);
                pushCircle(signX1 - dirSign * 0.25, signZ, 0.14);
              }
            }

            // 3. Mâts caténaires, décors fixes, signaux, panneaux, passages à niveau & heurtoirs
            const activeTermS = this.getActiveTerminusS();
            const startMastS = Math.floor((this.walk.s - 36) / 36) * 36;
            if (this.isSingleTrack) {
              for (let mS = startMastS; mS <= this.walk.s + 36; mS += 36) {
                if (mS < originS - 54 || mS > physicalEndS + 20) continue;
                pushCircle(-3.2, mS, 0.24);
              }
            } else {
              const firstMastLimit = this.direction === 'NORTHBOUND' ? originS - 555 : originS - 208;
              const lastMastLimit =
                this.direction === 'SOUTHBOUND' ? this.routeLengthM + 505 : this.routeLengthM + 156;
              for (let mS = startMastS; mS <= this.walk.s + 36; mS += 36) {
                if (mS < firstMastLimit || mS > lastMastLimit) continue;
                if (
                  (this.direction === 'SOUTHBOUND' && mS > physicalEndS + 205) ||
                  (this.direction === 'NORTHBOUND' && mS < originS - 255)
                ) {
                  const depotCx = evaluateOrlyDepotBranchX(
                    mS,
                    this.direction === 'SOUTHBOUND' ? this.routeLengthM : 0,
                    this.direction
                  );
                  pushCircle(depotCx - 3.3, mS, 0.22);
                  continue;
                }
                const inSwitchZone =
                  (mS >= activeTermS - 82 && mS <= activeTermS - 42) ||
                  (mS >= activeTermS + 3 && mS <= activeTermS + 46) ||
                  (mS >= originS - 102 && mS <= originS - 56) ||
                  (mS >= originS + 18 && mS <= originS + 62);
                const inTiroir = mS > physicalEndS + 46 || mS < originS - 56;
                const oppC = getOppositeTrackCenterOffsetAt(this.stations, mS);
                if (mS < originS - 64) {
                  pushCircle(oppC - 3.3, mS, 0.22);
                } else if (inSwitchZone || inTiroir) {
                  pushCircle(3.35, mS, 0.22);
                } else {
                  pushCircle(oppC * 0.5, mS, 0.24);
                }
              }
            }

            const startPoleS = Math.floor((this.walk.s - 24) / 24) * 24;
            for (let pS = startPoleS; pS <= this.walk.s + 24; pS += 24) {
              const nearIx = this.intersections.some(
                (ix) => ix.kind === 'INTERSECTION' && ix.s > pS - 14 && ix.s < pS + 34
              );
              if (nearIx) continue;
              if (this.isSingleTrack) {
                const inBridgeSpan = this.structures.some(
                  (str) =>
                    (str.kind === 'CANAL_BRIDGE' || str.kind === 'MORIN_RIVER_BRIDGE') &&
                    pS >= str.startS - 16 &&
                    pS <= str.endS + 8
                );
                if (inBridgeSpan) continue;
                const suppressRightFence = this.stations.some(
                  (st) => pS + 24 >= st.s - 58 && pS <= st.s + 10
                );
                pushAABB(-5.0, -4.8, pS, pS + 24);
                if (!suppressRightFence) {
                  pushAABB(4.8, 5.0, pS, pS + 24);
                }
                const segP = getSceneryAt(this.segments, pS);
                const isVillage =
                  segP.scenery === 'ESBLY_GARE_P' ||
                  segP.scenery === 'BRIE_VILLAGE' ||
                  segP.scenery === 'CRECY_HISTORIQUE';
                for (const side of [-1, 1] as const) {
                  const hash = Math.abs(Math.sin(pS * 0.317 + side * 17.3) * 10000) % 1;
                  const hash2 = Math.abs(Math.sin(pS * 0.719 + side * 31.1) * 10000) % 1;
                  const hasBriardHouse = isVillage && hash > 0.62;
                  const treeSlot = !hasBriardHouse || hash < 0.86;
                  if (treeSlot && hash > 0.32) {
                    pushCircle(side * (7.8 + hash2 * 5.2), pS + 10, 0.35);
                  }
                }
              } else {
                const hash = Math.abs(Math.sin(pS * 0.173) * 10000) % 1;
                const segP = getSceneryAt(this.segments, pS);
                for (const side of [-1, 1] as const) {
                  pushCircle(side * 14.8, pS, 0.22); // Lampadaires
                  if (segP.scenery === 'GREEN_AVENUE' || hash > 0.24) {
                    pushCircle(side * 16.55, pS, 0.42); // Troncs d'arbres
                  }
                }
              }
            }

            const revMastX = this.isSingleTrack ? -2.25 : -5.85;
            for (const ix of this.intersections) {
              if (Math.abs(ix.s - this.walk.s) > 36) continue;
              const sSignal = ix.s - ix.widthM * 0.5 - 2.5;
              const sSignalRev = ix.s + ix.widthM * 0.5 + 2.5;
              pushCircle(2.25, sSignal, 0.24);
              pushCircle(revMastX, sSignalRev, 0.24);
              if (this.isSingleTrack && ix.isLevelCrossing) {
                pushAABB(-4.82, -4.28, ix.s - 5.02, ix.s - 4.48);
                pushAABB(4.28, 4.82, ix.s + 4.48, ix.s + 5.02);
              } else if (ix.kind === 'INTERSECTION' && !ix.isLevelCrossing) {
                pushCircle(-4.8, sSignal, 0.22);
                pushCircle(2.65, sSignalRev, 0.22);
                if (ix.isT3aCrossing) {
                  pushCircle(-8.2, ix.s - 4.3, 0.22);
                  pushCircle(4.8, ix.s + 4.3, 0.22);
                }
              } else if (ix.kind === 'PEDESTRIAN') {
                pushCircle(-2.4, sSignal, 0.2);
                pushCircle(1.325, sSignalRev, 0.2);
              }
              for (const v of ix.vehicles) {
                pushAABB(
                  v.lateralPos - v.lengthM * 0.5,
                  v.lateralPos + v.lengthM * 0.5,
                  ix.s + (v.lane === 0 ? -2.2 : 0.2) - 0.9,
                  ix.s + (v.lane === 0 ? -2.2 : 0.2) + 0.9
                );
              }
            }

            const revSpeedSignX = this.isSingleTrack ? -2.6 : -6.2;
            for (const z of this.speedZones) {
              if (Math.abs(z.startS - this.walk.s) < 6) pushCircle(2.6, z.startS, 0.22);
              if (z.endS < this.routeLengthM && Math.abs(z.endS - this.walk.s) < 6) {
                pushCircle(revSpeedSignX, z.endS, 0.22);
              }
            }
            for (const sg of this.signs) {
              if (Math.abs(sg.s - this.walk.s) < 6) {
                const xPos = sg.lateralX ?? (sg.kind === 'STOP_45M' || sg.kind === 'TIROIR_STOP' ? 1.85 : 2.5);
                pushCircle(xPos, sg.s, 0.22);
              }
            }

            if (this.isSingleTrack) {
              // Heurtoirs physiques aux deux extrémités de la voie unique T14
              pushAABB(-1.15, 1.15, originS - 60.8, originS - 59.2);
              pushAABB(-1.15, 1.15, physicalEndS + 23.2, physicalEndS + 24.8);
            } else {
              if (this.terminusSwitch && Math.abs(this.terminusSwitch.s - this.walk.s) < 6) {
                pushCircle(2.25, this.terminusSwitch.s, 0.24);
              }
              if (this.originSwitch && Math.abs(this.originSwitch.s - this.walk.s) < 6) {
                pushCircle(-5.85, this.originSwitch.s, 0.24);
              }
              if (Math.abs(physicalEndS + 11 - this.walk.s) < 6) {
                pushCircle(1.65, physicalEndS + 11, 0.22);
              }
              if (Math.abs(originS - 57 - this.walk.s) < 6) {
                pushCircle(-5.25, originS - 57, 0.22);
              }
              if (Math.abs(physicalEndS + 90 - this.walk.s) < 6) {
                pushCircle(1.55, physicalEndS + 90, 0.22);
                pushCircle(-5.15, physicalEndS + 90, 0.22);
              }
              if (Math.abs(originS - 144 - this.walk.s) < 6) {
                pushCircle(-5.15, originS - 144, 0.22);
                pushCircle(1.55, originS - 144, 0.22);
              }
              if (this.direction === 'SOUTHBOUND') {
                pushAABB(-4.75, -2.45, originS - 210.8, originS - 209.2);
              }
              pushAABB(-1.15, 1.15, originS - 210.8, originS - 209.2);
              pushAABB(-4.75, -2.45, physicalEndS + 157.2, physicalEndS + 158.8);

              if (this.orlyDepotSignal) {
                const depSigX = this.direction === 'SOUTHBOUND' ? 2.05 : -5.65;
                if (Math.abs(this.orlyDepotSignal.s - this.walk.s) < 6) {
                  pushCircle(depSigX, this.orlyDepotSignal.s, 0.24);
                }
                const depotHallAnchorX = this.direction === 'SOUTHBOUND' ? 4.0 : -7.6;
                pushAABB(
                  depotHallAnchorX - 1.15,
                  depotHallAnchorX + 1.15,
                  this.orlyDepotSignal.depotEndS - 0.8,
                  this.orlyDepotSignal.depotEndS + 0.8
                );
              }
            }

            // Zone de travaux (cônes + TIV 25)
            if (this.workZone && this.walk.s >= this.workZone.startS - 4 && this.walk.s <= this.workZone.endS + 4) {
              pushCircle(2.55, this.workZone.startS, 0.22);
              for (let sC = this.workZone.startS; sC <= this.workZone.endS; sC += 16) {
                if (Math.abs(sC - this.walk.s) < 3) {
                  pushCircle(-2.05, sC, 0.26);
                  pushCircle(2.05, sC, 0.26);
                }
              }
            }

            // Véhicules parallèles + incidents visibles
            for (const pv of this.parallelCars) {
              if (Math.abs(pv.s - this.walk.s) > 10) continue;
              const isBus = pv.type === 'BUS_RATP';
              const len = isBus ? 11.4 : pv.type === 'VAN' ? 5.2 : 4.35;
              const w = isBus ? 2.48 : 1.88;
              pushAABB(pv.laneX - w * 0.5, pv.laneX + w * 0.5, pv.s - len * 0.5, pv.s + len * 0.5);
            }
            for (const sc of this.visibleIncidents) {
              if (Math.abs(sc.s - this.walk.s) > 8) continue;
              if (
                sc.kind === 'BLOCKING_VEHICLE' ||
                sc.kind === 'SAMU_AMBULANCE' ||
                sc.kind === 'POLICE_INTERVENTION'
              ) {
                pushAABB(sc.lateralX - 1.0, sc.lateralX + 1.0, sc.s - 2.3, sc.s + 2.3);
              }
            }
          }
        }
        if (!this.walk.insideTram) {
          const groundY = this.getGroundElevationAt(this.walk.s, this.walk.x);
          this.walk.y = this.walk.seated ? groundY - 0.54 : groundY;
          if (stepPending) {
            const onPlat = this.isPointOnConcretePlatform(this.walk.s, this.walk.x);
            audioEngine.playFootstep(onPlat ? 'CONCRETE' : 'BALLAST');
          }
        }
      }
    }

    // 2b-bis. Pilote automatique optionnel sur la rame du joueur (en conduite ou en voyageur libre)
    if (this.sandbox.aiPlayerTramAutopilot) {
      this.updatePlayerTramAutopilot(dt);
    }

    // 2c. Accumulation dynamique des voyageurs sur tous les quais (cadence groupée pour x4/x6/x8)
    if (worldAiDt > 0) {
      this.updateStationPassengers(worldAiDt * clockMult);
    }

    // 3. Door state machine, crowd dwell & passenger obstruction incident + auto-clear delay
    const atStation = this.findPlatformAtTram();
    const activeTermSt = this.getActiveTerminusStation();
    const isArrivalTermStop =
      atStation !== null &&
      !this.tram.onDepartureTrack &&
      ((atStation.id === activeTermSt.id && this.tram.activeCab === 'A') ||
        ((atStation.order === 1 || atStation.id === this.playerShortTurnStationId) &&
          this.tram.activeCab === 'B'));

    // Déclenchement d'une prise en charge en station différée (malaise / bagage) dès l'arrêt complet à quai
    if (
      this.pendingStationIntervention &&
      atStation &&
      Math.abs(this.tram.speedKmh) < 1.2
    ) {
      const pending = this.pendingStationIntervention;
      const targetSt = this.stations.find((s) => s.id === pending.stationId);
      if (atStation.id === pending.stationId || (targetSt && atStation.s >= targetSt.s)) {
        const side = this.getPlatformSideForActiveCab(atStation);
        const dur = pending.holdSec;
        this.pendingStationIntervention = null;
        this.radioIncidentHoldTimer = dur;
        this.radioIncidentHoldReason = `${pending.title} — prise en charge à ${atStation.name}`;
        if (this.tram.doorState === 'CLOSED') {
          this.toggleDoors(side, this.sandbox.aiPlayerTramAutopilot);
        }
        if (pending.incidentKind === 'MALAISE_VOYAGEUR') {
          if (pending.optionId === 'samu-quai') {
            this.visibleIncidents.push({
              id: `resp-samu-${this.bannerSeq++}`,
              incidentKind: 'MALAISE_VOYAGEUR',
              kind: 'SAMU_AMBULANCE',
              s: atStation.s - 22,
              lateralX: side === 'LEFT' ? -9.6 : 6.9,
              label: 'SAMU · Secours d’urgence',
              phase: 'RESPONDER_ARRIVING',
              remainingSec: dur,
              totalSec: dur,
              side,
            });
          }
          this.visibleIncidents.push({
            id: `resp-med-${this.bannerSeq++}`,
            incidentKind: 'MALAISE_VOYAGEUR',
            kind: 'DOOR_TECH_INTERVENTION',
            s: atStation.s - 18,
            lateralX: side === 'LEFT' ? -5.1 : 1.7,
            label: pending.optionId === 'samu-quai' ? 'Secouristes SAMU P3' : 'Secouriste à quai P3',
            phase: 'RESPONDER_ARRIVING',
            remainingSec: dur,
            totalSec: dur,
            doorIndex: 3,
            side,
          });
        } else if (pending.incidentKind === 'COLIS_SUSPECT') {
          if (pending.optionId === 'evacuer-quai') {
            this.visibleIncidents.push({
              id: `resp-pol-${this.bannerSeq++}`,
              incidentKind: 'COLIS_SUSPECT',
              kind: 'POLICE_INTERVENTION',
              s: atStation.s - 24,
              lateralX: side === 'LEFT' ? -9.4 : 6.6,
              label: 'Police nationale · Périmètre',
              phase: 'RESPONDER_ARRIVING',
              remainingSec: dur,
              totalSec: dur,
              side,
            });
          }
          this.visibleIncidents.push({
            id: `resp-bag-${this.bannerSeq++}`,
            incidentKind: 'COLIS_SUSPECT',
            kind: 'DOOR_TECH_INTERVENTION',
            s: atStation.s - 18,
            lateralX: side === 'LEFT' ? -5.1 : 1.7,
            label: pending.optionId === 'evacuer-quai' ? 'Contrôle sûreté P3' : 'Agent RATP · Levée de doute',
            phase: 'RESPONDER_ARRIVING',
            remainingSec: dur,
            totalSec: dur,
            doorIndex: 3,
            side,
          });
        }
        if (this.tram.controlMode === 'DRIVING') {
          audioEngine.playRadioChirp(false);
        }
        this.pushToast(
          `Prise en charge en station ${atStation.name} (${Math.ceil(dur)} s) — secours présents à quai.`,
          'INFO'
        );
      }
    }

    // 3b-pre. Décompte des temporisateurs individuels des portes (busy / demande voyageurs / fermeture auto)
    if (this.doorDemandCooldownSec > 0) {
      this.doorDemandCooldownSec = Math.max(0, this.doorDemandCooldownSec - dt);
    }
    if (this.doorAutoChimeCooldownSec > 0) {
      this.doorAutoChimeCooldownSec = Math.max(0, this.doorAutoChimeCooldownSec - dt);
    }
    for (let d = 0; d < this.getDoorCount(); d++) {
      if (this.doorLeftBusyTimers[d] > 0) {
        this.doorLeftBusyTimers[d] = Math.max(0, this.doorLeftBusyTimers[d] - dt);
      }
      if (this.doorRightBusyTimers[d] > 0) {
        this.doorRightBusyTimers[d] = Math.max(0, this.doorRightBusyTimers[d] - dt);
      }
    }

    // Demandes individuelles des voyageurs (boutons) lorsque le mode d'ouverture est MANUEL et le côté autorisé
    const doorDemandNow = this.getDoorDemandActive(atStation);
    if (
      this.tram.powered &&
      this.tram.speedKmh <= 0.6 &&
      !this.tram.doorsLocked &&
      this.tram.authorizedSide !== null &&
      !this.tram.doorManualFixNeeded &&
      !this.pendingLockOnClose &&
      this.tram.doorOpenMode === 'MANUAL' &&
      !this.sandbox.aiPlayerTramAutopilot
    ) {
      if (doorDemandNow && this.doorDemandCooldownSec <= 0) {
        this.doorDemandCooldownSec = 0.75 + Math.random() * 0.75;
        const authSides: DoorSide[] =
          this.tram.authorizedSide === 'BOTH' ? ['LEFT', 'RIGHT'] : [this.tram.authorizedSide];
        for (const authSide of authSides) {
          const iso = authSide === 'LEFT' ? this.tram.isolatedLeftDoors : this.tram.isolatedRightDoors;
          const states = authSide === 'LEFT' ? this.tram.doorLeftStates : this.tram.doorRightStates;
          const reqs = authSide === 'LEFT' ? this.tram.doorLeftRequests : this.tram.doorRightRequests;
          const closedCands: number[] = [];
          for (let d = 0; d < this.getDoorCount(); d++) {
            if (!iso[d] && states[d] === 'CLOSED' && !reqs[d]) {
              closedCands.push(d);
            }
          }
          if (closedCands.length > 0 && (states.every((s) => s === 'CLOSED') || Math.random() < 0.45)) {
            const pick = closedCands[Math.floor(Math.random() * closedCands.length)];
            reqs[pick] = true;
          }
        }
      }

      // Ouvre uniquement la porte dont le bouton voyageur a été actionné
      let chimePlayedNow = false;
      const processRequests = (side: DoorSide) => {
        if (!this.isSideAuthorized(side)) return;
        const iso = side === 'LEFT' ? this.tram.isolatedLeftDoors : this.tram.isolatedRightDoors;
        const states = side === 'LEFT' ? this.tram.doorLeftStates : this.tram.doorRightStates;
        const reqs = side === 'LEFT' ? this.tram.doorLeftRequests : this.tram.doorRightRequests;
        const busy = side === 'LEFT' ? this.doorLeftBusyTimers : this.doorRightBusyTimers;
        const idle = side === 'LEFT' ? this.doorLeftIdleTimers : this.doorRightIdleTimers;
        for (let d = 0; d < this.getDoorCount(); d++) {
          if (reqs[d] && !iso[d] && (states[d] === 'CLOSED' || states[d] === 'CLOSING')) {
            states[d] = 'OPENING';
            reqs[d] = false;
            busy[d] = 1.45;
            idle[d] = 0;
            if (!chimePlayedNow && this.doorAutoChimeCooldownSec <= 0) {
              chimePlayedNow = true;
              this.doorAutoChimeCooldownSec = 1.2;
              audioEngine.playDoorChime(false, this.getPlayerTramSpatialScale(95), this.sandbox.timeScale);
            }
          }
        }
      };
      processRequests('LEFT');
      processRequests('RIGHT');
    }

    // Transfert progressif des voyageurs quand au moins une porte est ouverte à quai
    const activeLeftDoors: number[] = [];
    const activeRightDoors: number[] = [];
    for (let d = 0; d < this.getDoorCount(); d++) {
      if (!this.tram.isolatedLeftDoors[d] && this.tram.doorLeftOpenings[d] >= 0.55) {
        activeLeftDoors.push(d);
      }
      if (!this.tram.isolatedRightDoors[d] && this.tram.doorRightOpenings[d] >= 0.55) {
        activeRightDoors.push(d);
      }
    }
    const anyDoorPassable = activeLeftDoors.length > 0 || activeRightDoors.length > 0;
    if (atStation && anyDoorPassable) {
      const openFactor = Math.min(1, (activeLeftDoors.length + activeRightDoors.length) / 3);
      this.activeStopPaxFracAccum += dt * (2.2 + 3.0 * openFactor);
      const stepPax = Math.floor(this.activeStopPaxFracAccum);
      const platSideSign =
        (this.tram.openSide === 'RIGHT' ? 1 : -1) * (this.tram.activeCab === 'A' ? 1 : -1);
      if (stepPax > 0) {
        this.activeStopPaxFracAccum -= stepPax;
        let movedNow = 0;
        let isBoarding = false;
        if (this.activeStopAlightLeft > 0) {
          const alightNow = Math.min(this.activeStopAlightLeft, stepPax, this.tram.passengerCount);
          this.activeStopAlightLeft -= alightNow;
          this.tram.passengerCount = Math.max(0, this.tram.passengerCount - alightNow);
          movedNow = alightNow;
        } else if (
          !isArrivalTermStop &&
          !this.evacuatedEmptyRun &&
          atStation.platformPassengers > 0
        ) {
          const freeCap = Math.max(0, this.tram.maxPassengers - this.tram.passengerCount);
          if (freeCap > 0) {
            const boardNow = Math.min(freeCap, atStation.platformPassengers, stepPax);
            this.tram.passengerCount += boardNow;
            atStation.platformPassengers -= boardNow;
            atStation.lastServedSimSec = this.telemetry.simTimeSec;
            this.refreshStationDynamicMeta(atStation);
            movedNow = boardNow;
            isBoarding = true;
          }
        }
        if (movedNow > 0) {
          // Maintient actives uniquement les portes réellement empruntées par ces voyageurs (timer indépendant par porte)
          const markDoorActivity = (doors: number[], busyArr: number[], idleArr: number[]) => {
            if (doors.length === 0) return;
            const d = doors[Math.floor(Math.random() * doors.length)];
            busyArr[d] = 0.75 + Math.random() * 0.55;
            idleArr[d] = 0;
          };
          const paxLeftAfter =
            this.activeStopAlightLeft +
            (!isArrivalTermStop && !this.evacuatedEmptyRun ? atStation.platformPassengers : 0);
          if (paxLeftAfter > 0 || movedNow > 1) {
            markDoorActivity(activeLeftDoors, this.doorLeftBusyTimers, this.doorLeftIdleTimers);
            markDoorActivity(activeRightDoors, this.doorRightBusyTimers, this.doorRightIdleTimers);
          }
          // Roulis réaliste de caisse sur les suspensions secondaires lors de la montée / descente
          const weightDir = Math.random() < 0.36 ? -platSideSign : platSideSign;
          const amp = (0.0085 + Math.min(0.009, movedNow * 0.0032)) * (isBoarding ? 1.15 : 0.95);
          this.paxRollTarget = weightDir * amp;
          this.paxRollTimer = 0.65;
          this.rollVel += weightDir * (0.045 + Math.random() * 0.035);
          this.bounceVel -= (isBoarding ? 0.011 : -0.007) * Math.min(2.5, movedNow);
        }
      }
    }

    if (this.tram.blockedDoorIndex !== null) {
      this.blockedAutoClearTimer -= dt;
      if (this.blockedAutoClearTimer <= 0) {
        this.tram.blockedDoorIndex = null;
        this.tram.blockedDoorSide = null;
        this.tram.doorForceCloseNeeded = false;
        this.blockedAutoClearTimer = 0;
        this.activeIncident = null;
        this.beginSideClosing('BOTH', this.pendingLockOnClose, false);
        this.pushToast('Voyageur dégagé après délai — reprise de la fermeture.', 'INFO');
      } else if (atStation) {
        this.tram.stationDwellProgress = Math.min(
          1,
          this.tram.stationDwellProgress + dt / Math.max(4, atStation.dwellSeconds)
        );
      }
    } else {
      if (this.tram.doorState === 'OPENING') {
        this.tram.doorTimer = Math.max(0, this.tram.doorTimer - dt);
        if (this.tram.doorTimer <= 0) {
          this.tram.stationDwellProgress = Math.max(this.tram.stationDwellProgress, 0.12);
        }
      }
      if (this.tram.doorState === 'OPEN' || this.tram.doorState === 'OPENING') {
        this.doorOpenDurationAtStopSec += dt;
        if (atStation) {
          const boardingDone =
            isArrivalTermStop || this.evacuatedEmptyRun
              ? this.activeStopAlightLeft <= 0
              : atStation.platformPassengers === 0 ||
                this.tram.passengerCount >= this.tram.maxPassengers;
          const speedMult = boardingDone ? 0.95 : 0.56;
          this.tram.stationDwellProgress = Math.min(
            1,
            this.tram.stationDwellProgress + (dt * speedMult) / Math.max(8, atStation.dwellSeconds)
          );
        } else {
          this.tram.stationDwellProgress = 1;
        }
      } else if (this.tram.doorState === 'CLOSED') {
        this.doorOpenDurationAtStopSec = 0;
      }
      if (this.tram.doorState === 'CLOSING') {
        const prevTimer = this.tram.doorTimer;
        this.tram.doorTimer = Math.max(0, this.tram.doorTimer - dt);

        const closedTooEarly =
          this.tram.stationDwellProgress < 0.85 ||
          (atStation !== null &&
            !isArrivalTermStop &&
            atStation.platformPassengers > 6 &&
            this.tram.passengerCount < this.tram.maxPassengers - 5);
        const loadNorm = Math.min(
          1,
          Math.max(
            this.tram.passengerCount / 300,
            (this.tram.passengerCount / Math.max(1, this.tram.maxPassengers)) * 0.92
          )
        );
        const expLoad = (Math.exp(4.2 * loadNorm) - 1) / (Math.exp(4.2) - 1);
        const openDurFactor = Math.min(
          0.26,
          Math.max(0, (this.doorOpenDurationAtStopSec - 8) / 38) * 0.26
        );
        const isOvercrowded =
          this.tram.passengerCount >= Math.round(this.tram.maxPassengers * 0.85) ||
          (atStation !== null && atStation.platformPassengers >= 24);

        const canTriggerBlock =
          this.pendingLockOnClose &&
          this.sandbox.autoIncidentsEnabled &&
          !this.sandbox.aiPlayerTramAutopilot &&
          prevTimer > 2.75 &&
          this.tram.doorTimer <= 2.75 &&
          atStation &&
          atStation.id !== activeTermSt.id &&
          this.tram.blockedDoorIndex === null &&
          (!this.doorBlockedTriggeredForStop.has(atStation.id) ||
            (this.stationDoorFailCount < 3 &&
              (closedTooEarly || isOvercrowded || atStation.crowdLevel === 'HIGH')));

        if (canTriggerBlock && atStation) {
          this.doorBlockedTriggeredForStop.add(atStation.id);
          const crowdBonus =
            atStation.crowdLevel === 'HIGH'
              ? 0.08
              : atStation.crowdLevel === 'MEDIUM'
                ? 0.03
                : 0;
          const earlyPenalty = closedTooEarly
            ? atStation.crowdLevel === 'HIGH' || isOvercrowded
              ? 0.32
              : 0.18
            : 0;
          const blockProb = Math.min(
            0.90,
            Math.max(0.015, 0.015 + 0.54 * expLoad + openDurFactor + crowdBonus + earlyPenalty)
          );

          if (Math.random() < blockProb) {
            if (!closedTooEarly && isOvercrowded && this.stationDoorFailCount === 0 && Math.random() < 0.35) {
              this.tram.doorTimer += 1.8;
              this.tram.doorCloseSlowed = true;
              const slowBeepScale = this.getPlayerTramSpatialScale(95);
              if (slowBeepScale > 0.02) audioEngine.playDoorBlockedBeep(slowBeepScale, this.sandbox.timeScale);
              this.pushToast(
                'Forte affluence : fermeture des portes ralentie mais maintenue (+1,8 s).',
                'WARNING'
              );
            } else {
              this.stationDoorFailCount += 1;
              this.tram.forceCloseAttempts = Math.max(
                this.tram.forceCloseAttempts,
                this.stationDoorFailCount
              );
              const fallbackSide: DoorSide =
                this.tram.openSide === 'LEFT' || this.tram.openSide === 'RIGHT'
                  ? this.tram.openSide
                  : this.getPlatformSideForActiveCab(atStation);
              const isoList =
                fallbackSide === 'LEFT'
                  ? this.tram.isolatedLeftDoors
                  : this.tram.isolatedRightDoors;
              const doorCount = this.getDoorCount();
              let blockedIdx =
                this.tram.blockedDoorIndex ??
                1 + Math.floor(Math.random() * Math.max(1, doorCount - 2));
              if (isoList[blockedIdx]) {
                const freeIdx = isoList.findIndex((x) => !x);
                if (freeIdx >= 0) blockedIdx = freeIdx;
              }
              const blockedSide = fallbackSide;
              const doorNum = doorCount - blockedIdx;
              const sideChar = blockedSide === 'LEFT' ? 'G' : 'D';
              this.tram.blockedDoorIndex = blockedIdx;
              this.tram.blockedDoorSide = blockedSide;
              this.tram.doorForceCloseNeeded = true;
              const blockedStates =
                blockedSide === 'LEFT' ? this.tram.doorLeftStates : this.tram.doorRightStates;
              blockedStates[blockedIdx] = 'OPEN';
              this.tram.doorState = 'OPEN';
              this.tram.doorTimer = 0;
              const blockBeepScale = this.getPlayerTramSpatialScale(95);
              if (blockBeepScale > 0.02) audioEngine.playDoorBlockedBeep(blockBeepScale, this.sandbox.timeScale);

              if (
                this.tram.forceCloseAttempts >= 3 &&
                !this.sandbox.aiPlayerTramAutopilot
              ) {
                this.tram.doorManualFixNeeded = true;
                this.tram.doorManualPhase = 'UNBLOCK_PAX';
                this.blockedAutoClearTimer = 999999;
                this.activeIncident = `Porte ${sideChar}${doorNum} en défaut (${this.tram.forceCloseAttempts}/3) — Sortez sur le quai fermer manuellement !`;
                this.pushToast(
                  `Porte ${sideChar}${doorNum} bloquée après 3 tentatives ! Sortez de cabine sur le quai pour la fermer manuellement.`,
                  'CRITICAL'
                );
              } else {
                this.tram.doorManualFixNeeded = false;
                this.tram.doorManualPhase = 'NONE';
                this.blockedAutoClearTimer = 14 + Math.random() * 4.0;
                const reasonHint = closedTooEarly
                  ? ' (fermeture trop rapide)'
                  : isOvercrowded
                    ? ' (rame bondée)'
                    : '';
                this.activeIncident = `Porte ${sideChar}${doorNum} bloquée (${this.tram.forceCloseAttempts}/3)${reasonHint} — Forcer fermeture`;
                this.pushToast(
                  closedTooEarly
                    ? `Fermeture trop rapide ! ${sideChar}${doorNum} bloquée (${this.tram.forceCloseAttempts}/3) — Forcez la fermeture.`
                    : `Affluence : porte ${sideChar}${doorNum} bloquée (${this.tram.forceCloseAttempts}/3) — Forcez la fermeture.`,
                  'WARNING'
                );
              }
            }
          }
        }
      }

      // Fermeture automatique individuelle par porte (sans verrouillage) lorsque l'interrupteur est ON
      if (
        this.tram.doorAutoCloseEnabled &&
        this.tram.powered &&
        !this.pendingLockOnClose &&
        !this.tram.doorManualFixNeeded &&
        !this.sandbox.aiPlayerTramAutopilot
      ) {
        const autoCloseSide = (side: DoorSide) => {
          const states = side === 'LEFT' ? this.tram.doorLeftStates : this.tram.doorRightStates;
          const busy = side === 'LEFT' ? this.doorLeftBusyTimers : this.doorRightBusyTimers;
          const idle = side === 'LEFT' ? this.doorLeftIdleTimers : this.doorRightIdleTimers;
          const sigDelay = side === 'LEFT' ? this.doorCloseSignalDelayLeft : this.doorCloseSignalDelayRight;
          const delays = side === 'LEFT' ? this.doorLeftAutoDelays : this.doorRightAutoDelays;
          const iso = side === 'LEFT' ? this.tram.isolatedLeftDoors : this.tram.isolatedRightDoors;
          for (let d = 0; d < this.getDoorCount(); d++) {
            if (iso[d] || states[d] !== 'OPEN') {
              idle[d] = 0;
              continue;
            }
            const isBlockedDoor =
              this.tram.blockedDoorIndex === d && this.tram.blockedDoorSide === side;
            if (isBlockedDoor || busy[d] > 0) {
              idle[d] = 0;
              continue;
            }
            idle[d] += dt;
            if (idle[d] >= delays[d]) {
              states[d] = 'CLOSING';
              sigDelay[d] = 3.0;
              idle[d] = 0;
              this.tram.doorsLocked = false;
              if (this.doorAutoChimeCooldownSec <= 0) {
                this.doorAutoChimeCooldownSec = 3.2;
                audioEngine.playDoorChime(true, this.getPlayerTramSpatialScale(95), this.sandbox.timeScale);
              }
            }
          }
        };
        autoCloseSide('LEFT');
        autoCloseSide('RIGHT');
      }
    }

    // 3b. SAEIV Décompte de départ au quai de départ (Cabine B ou Cabine A après retournement)
    if (
      this.tram.returnDepartureSimSec !== null &&
      (this.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM' ||
        this.tram.terminusPhase === 'SHUNT_TO_DEPARTURE' ||
        this.tram.terminusPhase === 'IN_TIROIR')
    ) {
      const remSec = Math.max(0, this.tram.returnDepartureSimSec - this.telemetry.simTimeSec);
      this.tram.departureCountdownSec = remSec;
      if (
        this.tram.powered &&
        !this.tram.departureAuthorized &&
        remSec <= 0 &&
        this.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM'
      ) {
        this.tram.departureAuthorized = true;
        if (this.tram.doorState === 'CLOSED' && this.tram.doorsLocked) {
          if (this.tram.activeCab === 'A' && this.tram.s <= 20 && this.stations[0]) {
            this.stations[0].served = true;
            this.stations[0].actualDepartureSec = this.telemetry.simTimeSec;
            this.nextStationIndex = Math.min(this.stations.length - 1, 1);
            if (!this.playerEarlyReliefDeparture) {
              this.lastTrack1DepartSimSec = this.telemetry.simTimeSec;
            }
            this.playerEarlyReliefDeparture = false;
          } else if (this.tram.activeCab === 'B') {
            const termStNow = this.getActiveTerminusStation();
            if (this.tram.s >= termStNow.s - 65) {
              this.returnServedIds.add(termStNow.id);
              termStNow.lastServedOppSimSec = this.telemetry.simTimeSec;
              if (!this.playerEarlyReliefDeparture) {
                this.lastTrack2DepartSimSec = this.telemetry.simTimeSec;
              }
              this.playerEarlyReliefDeparture = false;
            }
          }
          this.tram.terminusPhase = this.tram.activeCab === 'B' ? 'RETURN_READY' : 'NONE';
        }
        if (this.tram.controlMode === 'DRIVING' && !this.sandbox.aiPlayerTramAutopilot) {
          audioEngine.playSaeivDepartureBeep();
        }
        const destInfo = this.getPlayerDestinationInfo();
        if (!this.sandbox.aiPlayerTramAutopilot) {
          this.triggerAnnouncement(
            this.tram.doorState === 'CLOSED' && this.tram.doorsLocked
              ? `Départ autorisé direction ${destInfo.station.name}. Vous pouvez engager la marche.`
              : `Départ autorisé direction ${destInfo.station.name}. Fermez les portes et engagez la marche.`,
            'DEPARTURE'
          );
        }
        this.pushToast(
          this.tram.doorState === 'CLOSED' && this.tram.doorsLocked
            ? 'SAEIV : Heure de départ atteinte — Départ autorisé !'
            : 'SAEIV : Heure de départ atteinte ! Fermez les portes et démarrez.',
          'INFO'
        );
      }
    }

    // Animation indépendante de chacun des 12 vantaux doubles (3s signal sonore + 3s fermeture effective)
    const doorStaggers = [0.0, 0.08, 0.14, 0.05, 0.18, 0.11];
    const hasBlockedDoor =
      this.tram.blockedDoorIndex !== null && this.tram.blockedDoorSide !== null;

    for (let d = 0; d < this.getDoorCount(); d++) {
      const openRate = 0.42 - doorStaggers[d] * 0.14;
      const closeRate = (this.tram.doorCloseSlowed ? 0.34 : 0.37) - doorStaggers[d] * 0.16;

      // Côté Gauche
      if (this.tram.isolatedLeftDoors[d]) {
        this.tram.doorLeftOpenings[d] = 0;
        this.tram.doorLeftStates[d] = 'CLOSED';
        this.doorCloseSignalDelayLeft[d] = 0;
      } else if (hasBlockedDoor && this.tram.blockedDoorIndex === d && this.tram.blockedDoorSide === 'LEFT') {
        this.doorCloseSignalDelayLeft[d] = 0;
        if (this.tram.doorLeftOpenings[d] > 0.84) {
          this.tram.doorLeftOpenings[d] = Math.max(0.84, this.tram.doorLeftOpenings[d] - dt * closeRate);
        } else if (this.tram.doorLeftOpenings[d] < 0.84) {
          this.tram.doorLeftOpenings[d] = Math.min(0.84, this.tram.doorLeftOpenings[d] + dt * openRate);
        }
        this.tram.doorLeftStates[d] = 'OPEN';
      } else {
        const ls = this.tram.doorLeftStates[d];
        if (ls === 'OPENING') {
          this.doorCloseSignalDelayLeft[d] = 0;
          this.tram.doorLeftOpenings[d] = Math.min(1, this.tram.doorLeftOpenings[d] + dt * openRate);
          if (this.tram.doorLeftOpenings[d] >= 0.995) {
            this.tram.doorLeftOpenings[d] = 1;
            this.tram.doorLeftStates[d] = 'OPEN';
            this.doorLeftIdleTimers[d] = 0;
          }
        } else if (ls === 'OPEN') {
          this.doorCloseSignalDelayLeft[d] = 0;
          this.tram.doorLeftOpenings[d] = 1;
        } else if (ls === 'CLOSING') {
          if (this.doorCloseSignalDelayLeft[d] > 0) {
            this.doorCloseSignalDelayLeft[d] = Math.max(0, this.doorCloseSignalDelayLeft[d] - dt);
          } else {
            this.tram.doorLeftOpenings[d] = Math.max(0, this.tram.doorLeftOpenings[d] - dt * closeRate);
            if (this.tram.doorLeftOpenings[d] <= 0.005) {
              this.tram.doorLeftOpenings[d] = 0;
              this.tram.doorLeftStates[d] = 'CLOSED';
              this.tram.doorLeftRequests[d] = false;
              this.doorLeftIdleTimers[d] = 0;
            }
          }
        } else {
          this.doorCloseSignalDelayLeft[d] = 0;
          this.tram.doorLeftOpenings[d] = 0;
        }
      }

      // Côté Droit
      if (this.tram.isolatedRightDoors[d]) {
        this.tram.doorRightOpenings[d] = 0;
        this.tram.doorRightStates[d] = 'CLOSED';
        this.doorCloseSignalDelayRight[d] = 0;
      } else if (hasBlockedDoor && this.tram.blockedDoorIndex === d && this.tram.blockedDoorSide === 'RIGHT') {
        this.doorCloseSignalDelayRight[d] = 0;
        if (this.tram.doorRightOpenings[d] > 0.84) {
          this.tram.doorRightOpenings[d] = Math.max(0.84, this.tram.doorRightOpenings[d] - dt * closeRate);
        } else if (this.tram.doorRightOpenings[d] < 0.84) {
          this.tram.doorRightOpenings[d] = Math.min(0.84, this.tram.doorRightOpenings[d] + dt * openRate);
        }
        this.tram.doorRightStates[d] = 'OPEN';
      } else {
        const rs = this.tram.doorRightStates[d];
        if (rs === 'OPENING') {
          this.doorCloseSignalDelayRight[d] = 0;
          this.tram.doorRightOpenings[d] = Math.min(1, this.tram.doorRightOpenings[d] + dt * openRate);
          if (this.tram.doorRightOpenings[d] >= 0.995) {
            this.tram.doorRightOpenings[d] = 1;
            this.tram.doorRightStates[d] = 'OPEN';
            this.doorRightIdleTimers[d] = 0;
          }
        } else if (rs === 'OPEN') {
          this.doorCloseSignalDelayRight[d] = 0;
          this.tram.doorRightOpenings[d] = 1;
        } else if (rs === 'CLOSING') {
          if (this.doorCloseSignalDelayRight[d] > 0) {
            this.doorCloseSignalDelayRight[d] = Math.max(0, this.doorCloseSignalDelayRight[d] - dt);
          } else {
            this.tram.doorRightOpenings[d] = Math.max(0, this.tram.doorRightOpenings[d] - dt * closeRate);
            if (this.tram.doorRightOpenings[d] <= 0.005) {
              this.tram.doorRightOpenings[d] = 0;
              this.tram.doorRightStates[d] = 'CLOSED';
              this.tram.doorRightRequests[d] = false;
              this.doorRightIdleTimers[d] = 0;
            }
          }
        } else {
          this.doorCloseSignalDelayRight[d] = 0;
          this.tram.doorRightOpenings[d] = 0;
        }
      }
    }

    this.syncAggregateDoorState(atStation);
    if (this.tram.doorState === 'CLOSED') {
      this.doorOpenDurationAtStopSec = 0;
    }

    // 4. Sanding reserve & effective adhesion
    if (this.tram.sandingActive && this.tram.speedMs > 0.2) {
      this.tram.sandReservePct = Math.max(0, this.tram.sandReservePct - dt * 2.8);
      if (this.tram.sandReservePct <= 0) {
        this.tram.sandingActive = false;
      }
    }
    const sandBonus = this.tram.sandingActive && this.tram.sandReservePct > 0 ? 0.075 : 0;
    this.weather.effectiveMu = Math.min(0.30, this.weather.adhesionMu + sandBonus);

    // 5. Physics & Wheel-Rail Adhesion
    const totalMass = EMPTY_MASS_KG + this.tram.passengerCount * 70;
    const seg = getSceneryAt(this.segments, this.tram.s);
    const smoothGrade = getSmoothGradePerMilleAt(this.segments, this.tram.s);
    const gradeRatio = smoothGrade / 1000;
    const gradeForce = -totalMass * GRAVITY * gradeRatio * (this.tram.activeCab === 'A' ? 1 : -1);

    const v = this.tram.speedMs;
    const resistance = 1150 + 38 * v + 4.8 * v * v;

    let cmd = this.tram.throttleCommand;
    if ((!this.tram.powered || this.tram.damaged) && cmd > 0) {
      cmd = 0;
    }
    if (this.tram.doorState !== 'CLOSED' && cmd > 0) {
      cmd = 0;
    }
    if (!this.tram.doorsLocked && cmd > 0) {
      cmd = 0;
    }
    this.obstacleWarnCooldownSec = Math.max(0, this.obstacleWarnCooldownSec - dt);

    const canElectrical = this.tram.powered;
    const speedKmhCur = v * 3.6;

    let targetForce = 0;
    let trackBrakesOn = false;
    let brakeMode: TramState['brakeMode'] = 'NONE';
    if (this.tram.isEmergencyBrake) {
      targetForce = -MAX_EMERGENCY_BRAKE_N;
      trackBrakesOn = v > 0.35;
      brakeMode = 'EMERGENCY_TRACK';
    } else if (cmd > 0) {
      const powerFactor = v > 12 ? Math.min(1, 12 / v) : 1;
      targetForce = cmd * MAX_TRACTION_N * (0.50 + 0.50 * powerFactor);
    } else if (cmd < -0.02) {
      targetForce = cmd * MAX_SERVICE_BRAKE_N;
      if (canElectrical && speedKmhCur > 7.0) {
        brakeMode = 'REGEN';
      } else {
        brakeMode = 'DISC';
      }
    }

    const maxAdhesionForce = this.weather.effectiveMu * totalMass * GRAVITY;
    this.tram.isSlipping = false;
    this.tram.isSliding = false;

    let appliedForce = targetForce;
    if (targetForce > maxAdhesionForce && v < 18) {
      this.tram.isSlipping = true;
      appliedForce = maxAdhesionForce * 0.72;
    } else if (targetForce < -maxAdhesionForce && v > 0.4) {
      this.tram.isSliding = true;
      appliedForce = -maxAdhesionForce * 0.68;
      if (cmd < -0.75 && !trackBrakesOn && v > 1.2) {
        // Patins magnétiques déclenchés en renfort sur enrayage fort (indépendants de l'adhérence)
        trackBrakesOn = true;
        brakeMode = 'EMERGENCY_TRACK';
      }
    }

    if (trackBrakesOn) {
      // Effort électromagnétique indépendant du coefficient d'adhérence roue-rail
      appliedForce -= 28000;
    }

    const mechAudio = this.getPlayerTramSpatialAudio(85);
    const mechSfxScale = mechAudio.gain;
    if (trackBrakesOn && !this.wasTrackBrakesActive) {
      if (mechSfxScale > 0.02) audioEngine.playTrackBrakeClamp(mechSfxScale);
    }
    this.wasTrackBrakesActive = trackBrakesOn;
    this.tram.trackBrakesActive = trackBrakesOn;
    this.tram.brakeMode = v <= 0.12 && !this.tram.isEmergencyBrake ? 'NONE' : brakeMode;

    if (this.tram.isSlipping && !this.wasSlipping) {
      if (mechSfxScale > 0.02) audioEngine.playWheelSlipChirp(mechSfxScale, mechAudio.pan);
    }
    this.wasSlipping = this.tram.isSlipping;

    this.tram.tractionForceKn = Math.round(appliedForce / 1000);

    // Récupération d'énergie au freinage
    if (canElectrical && brakeMode === 'REGEN' && v > 2) {
      const regenPowerKw = Math.min(540, (Math.abs(appliedForce) * v) / 1000 * 0.78);
      this.tram.regenEnergyKwh =
        Math.round((this.tram.regenEnergyKwh + (regenPowerKw * dt) / 3600) * 1000) / 1000;
    }

    let netForce = appliedForce + gradeForce - Math.sign(v) * resistance;
    const holdStandstill =
      this.tram.damaged ||
      (v <= 0.08 && appliedForce <= 0) ||
      (v < 0.28 && cmd <= 0 && !this.tram.powered) ||
      (v < 0.28 && this.tram.doorState !== 'CLOSED' && cmd <= 0) ||
      (v < 0.22 && cmd === 0);
    if (holdStandstill) {
      netForce = 0;
      this.tram.speedMs = 0;
    }

    let nextAccel = holdStandstill ? 0 : netForce / totalMass;
    let nextSpeed = holdStandstill ? 0 : v + nextAccel * dt;
    if (this.tram.damaged || (nextSpeed <= 0.02 && appliedForce <= 0)) {
      nextSpeed = 0;
      nextAccel = 0;
    }
    const maxPhysicalSpeedMs = 100 / 3.6;
    if (nextSpeed > maxPhysicalSpeedMs) {
      nextSpeed = maxPhysicalSpeedMs;
    }

    if (!this.wasMoving && nextSpeed > 0.15 && this.tram.powered) {
      if (mechSfxScale > 0.02) audioEngine.playParkingBrakeRelease(mechSfxScale, mechAudio.pan);
    } else if (this.wasMoving && nextSpeed === 0 && v > 0.05) {
      if (mechSfxScale > 0.02) audioEngine.playBrakeStopSqueak(mechSfxScale, mechAudio.pan);
    }
    this.wasMoving = nextSpeed > 0.12;

    this.tram.coasting =
      Math.abs(cmd) < 0.03 && nextSpeed > 1.5 && canElectrical && !this.tram.isEmergencyBrake;
    this.tram.jerkMs3 = (nextAccel - this.prevAccel) / dt;
    this.prevAccel = nextAccel;
    this.tram.accelMs2 = nextAccel;
    this.tram.speedMs = nextSpeed;
    this.tram.speedKmh = nextSpeed * 3.6;

    this.prevTramS = this.tram.s;
    const termS = this.getActiveTerminusS();
    if (!this.playerLockedToOrlyDepot) {
      if (this.direction === 'SOUTHBOUND' && this.tram.s < termS - 10) {
        this.playerRoutedToOrlyDepot = false;
        this.orlyDepotParkedNotified = false;
      } else if (this.direction === 'NORTHBOUND' && this.tram.s > 10) {
        this.playerRoutedToOrlyDepot = false;
        this.orlyDepotParkedNotified = false;
      }
    }

    if (this.tram.activeCab === 'A') {
      const isOrlyTerminusSB = this.direction === 'SOUTHBOUND' && termS === this.routeLengthM;
      const isOrlyDepotOpen =
        isOrlyTerminusSB &&
        this.orlyDepotSignal !== null &&
        (this.orlyDepotSignal.aspect === 'TO_DEPOT' || this.tram.s > termS + 168);
      const maxForwardS = this.isSingleTrack
        ? termS + 20
        : !this.tram.onDepartureTrack &&
          (this.tram.terminusPhase === 'SHUNT_TO_TIROIR' ||
            this.tram.terminusPhase === 'TO_DEPOT' ||
            this.tram.s >= termS + 2)
          ? isOrlyDepotOpen
            ? termS + 512
            : termS + 156
          : termS + 8;
      this.tram.s = Math.min(maxForwardS, this.tram.s + nextSpeed * dt);
      if (this.isSingleTrack) {
        this.tram.lateralX = 0;
        this.tram.tailLateralX = 0;
        this.tram.onDepartureTrack = false;
        if (this.tram.s >= termS + 19.5 && this.tram.speedMs > 0.4) {
          this.tram.speedMs = 0;
          this.tram.speedKmh = 0;
          this.pushToast(`Heurtoir de fin de voie (${this.getActiveTerminusStation().name}).`, 'WARNING');
        }
      }
      this.totalDistanceM += Math.max(0, this.tram.s - this.prevTramS);

      // Enchaînement aiguillage diagonal (30m avant début du quai) si signal Orange
      if (
        !this.isSingleTrack &&
        !this.tram.onDepartureTrack &&
        this.terminusSwitch &&
        this.terminusSwitch.aspect === 'ORANGE_DIAGONAL' &&
        this.tram.s >= this.terminusSwitch.switchStartS
      ) {
        this.tram.onDepartureTrack = true;
      }

      if (
        this.tram.terminusPhase === 'FROM_DEPOT' &&
        this.tram.s >= -155
      ) {
        this.tram.terminusPhase = 'SHUNT_TO_DEPARTURE';
      }

      if (
        (this.tram.terminusPhase === 'SHUNT_TO_DEPARTURE' ||
          this.tram.terminusPhase === 'FROM_DEPOT') &&
        Math.abs(this.tram.s) <= 8 &&
        this.tram.speedKmh < 0.5
      ) {
        this.tram.terminusPhase = 'AT_DEPARTURE_PLATFORM';
        this.tram.onDepartureTrack = false;
        this.tram.lateralX = 0;
        this.tram.tailLateralX = 0;
        this.resetIsolatedDoorsAtTerminus(true);
        if (this.tram.returnDepartureSimSec === null) {
          this.tram.returnDepartureSimSec = this.computePlayerReturnDepartureSec(false);
        }
        const remPauseA = Math.max(
          0,
          Math.round(this.tram.returnDepartureSimSec - this.telemetry.simTimeSec)
        );
        this.tram.departureCountdownSec = remPauseA;
        this.tram.departureAuthorized = remPauseA <= 0;
        this.pushToast(
          'En place au quai de départ ! Ouvrez les portes pour embarquer.',
          'INFO'
        );
      } else if (
        this.tram.s <= -40 &&
        (this.tram.terminusPhase === 'FROM_DEPOT' ||
          this.tram.terminusPhase === 'SHUNT_TO_DEPARTURE' ||
          this.tram.terminusPhase === 'IN_TIROIR' ||
          this.tram.terminusPhase === 'SHUNT_TO_TIROIR' ||
          this.tram.lateralX < -0.5)
      ) {
        const evalOrigPlayerX = (ws: number): number => {
          if (ws <= -160) {
            return evaluateOrlyDepotBranchX(ws, 0, 'NORTHBOUND');
          }
          if ((this.tram.tiroirBranch ?? 1) === 2 && ws <= -102 && !this.tram.onDepartureTrack) {
            return evaluateOriginTiroirBranchX(ws, 0, 2);
          }
          return evaluateOriginTiroirCrossoverX(ws, 0);
        };
        this.tram.lateralX = evalOrigPlayerX(this.tram.s);
        this.tram.tailLateralX = evalOrigPlayerX(this.tram.s - TRAM_LENGTH_M);
      } else if (this.tram.onDepartureTrack) {
        this.tram.lateralX = evaluateDiagonalTurnoutX(this.tram.s, termS);
        this.tram.tailLateralX = evaluateDiagonalTurnoutX(this.tram.s - TRAM_LENGTH_M, termS);
      } else if (isOrlyTerminusSB && this.tram.s > termS + 168) {
        this.tram.lateralX = evaluateOrlyDepotBranchX(this.tram.s, this.routeLengthM, 'SOUTHBOUND');
        this.tram.tailLateralX = evaluateOrlyDepotBranchX(
          this.tram.s - TRAM_LENGTH_M,
          this.routeLengthM,
          'SOUTHBOUND'
        );
      } else if ((this.tram.tiroirBranch ?? 1) === 2 && this.tram.s >= termS + 48) {
        this.tram.lateralX = evaluateTerminusTiroirBranchX(this.tram.s, termS, 2);
        this.tram.tailLateralX = evaluateTerminusTiroirBranchX(this.tram.s - TRAM_LENGTH_M, termS, 2);
      } else {
        this.tram.lateralX = 0;
        this.tram.tailLateralX = 0;
      }
      if (this.tram.s > 22 && this.tram.s < termS - 80) {
        if (this.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM') {
          this.tram.terminusPhase = 'NONE';
          if (this.stations[0] && (this.isSingleTrack || !this.stations[0].served)) {
            this.stations[0].served = true;
            this.stations[0].actualDepartureSec = this.telemetry.simTimeSec;
            this.telemetry.stationsServed = Math.max(this.telemetry.stationsServed, 1);
            this.nextStationIndex = Math.max(this.nextStationIndex, Math.min(this.stations.length - 1, 1));
            this.lastTrack1DepartSimSec = this.telemetry.simTimeSec;
          }
        }
        if (this.tram.onDepartureTrack) {
          this.tram.onDepartureTrack = false;
        }
        if (this.tram.returnDepartureSimSec !== null || this.tram.departureCountdownSec !== null) {
          this.tram.returnDepartureSimSec = null;
          this.tram.departureCountdownSec = null;
        }
      } else if (
        this.tram.terminusPhase === 'NONE' &&
        (this.tram.returnDepartureSimSec !== null || this.tram.departureCountdownSec !== null)
      ) {
        this.tram.returnDepartureSimSec = null;
        this.tram.departureCountdownSec = null;
      }

      // Engagement sur la voie du dépôt d'Orly au-delà du tiroir 2 emplacements (hors voie unique)
      if (!this.isSingleTrack) {
        if (!this.tram.onDepartureTrack && isOrlyTerminusSB && this.tram.s >= termS + 195) {
          if (this.tram.terminusPhase !== 'TO_DEPOT') {
            this.tram.terminusPhase = 'TO_DEPOT';
            this.pushToast("Engagement sur la voie de rentrée au dépôt d'Orly.", 'INFO');
          }
          if (
            this.tram.s >= termS + 460 &&
            this.tram.speedKmh < 0.35 &&
            !this.orlyDepotParkedNotified
          ) {
            this.orlyDepotParkedNotified = true;
            this.pushToast("Rame garée au dépôt d'Orly — vous pouvez terminer le service.", 'INFO');
          }
        } else if (
          !this.tram.onDepartureTrack &&
          this.tram.s >= termS + 70 &&
          this.tram.s <= termS + 156 &&
          this.tram.speedKmh < 0.35
        ) {
          if (this.tram.terminusPhase !== 'IN_TIROIR') {
            this.tram.terminusPhase = 'IN_TIROIR';
            this.resetIsolatedDoorsAtTerminus(true);
            this.pushToast(
              isOrlyDepotOpen
                ? 'Arrêté en tiroir Orly : poursuivez vers le dépôt ou changez de cabine.'
                : 'Arrêté en voie de rangement : éteignez tout le tram puis sortez du siège.',
              'INFO'
            );
          }
        }
        // Arrêt en heurtoir dépôt ou tiroir
        if (!this.tram.onDepartureTrack && isOrlyDepotOpen) {
          if (this.tram.s >= termS + 510 && this.tram.speedKmh > 1) {
            this.tram.speedMs = 0;
            this.tram.speedKmh = 0;
            this.pushToast('Fin de voie dépôt d’Orly (heurtoir).', 'WARNING');
          }
        } else if (
          !this.tram.onDepartureTrack &&
          this.tram.s >= termS + 155 &&
          this.tram.speedKmh > 1
        ) {
          this.tram.speedMs = 0;
          this.tram.speedKmh = 0;
          this.pushToast('Fin de voie de rangement (heurtoir).', 'WARNING');
        }
      }
    } else {
      // Conduite depuis la cabine B (sens retour : s décroît de façon continue sans réinitialiser la partie)
      const isOrlyOriginNB = this.direction === 'NORTHBOUND';
      const isOrlyDepotOpenNB =
        isOrlyOriginNB &&
        !this.tram.onDepartureTrack &&
        this.orlyDepotSignal !== null &&
        (this.orlyDepotSignal.aspect === 'TO_DEPOT' || this.tram.s < -220);
      const minBackS = this.isSingleTrack
        ? -58
        : this.tram.terminusPhase === 'SHUNT_TO_TIROIR' ||
          this.tram.terminusPhase === 'TO_DEPOT' ||
          this.tram.s <= -50
          ? isOrlyDepotOpenNB
            ? -562
            : -208
          : -55;
      this.tram.s = Math.max(minBackS, this.tram.s - nextSpeed * dt);
      if (this.isSingleTrack) {
        this.tram.lateralX = 0;
        this.tram.tailLateralX = 0;
        this.tram.onDepartureTrack = false;
        if (this.tram.s <= -57.5 && this.tram.speedMs > 0.4) {
          this.tram.speedMs = 0;
          this.tram.speedKmh = 0;
          this.pushToast(
            `Heurtoir de fin de voie (${this.stations[0]?.name ?? 'Esbly'}).`,
            'WARNING'
          );
        }
      }
      this.totalDistanceM += Math.max(0, this.prevTramS - this.tram.s);

      if (this.isSingleTrack) {
        if (this.tram.s < termS - 62 && this.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM') {
          this.tram.terminusPhase = 'RETURN_READY';
          const termStNow = this.getActiveTerminusStation();
          this.returnServedIds.add(termStNow.id);
          termStNow.lastServedOppSimSec = this.telemetry.simTimeSec;
          this.lastTrack2DepartSimSec = this.telemetry.simTimeSec;
          this.tram.returnDepartureSimSec = null;
          this.tram.departureCountdownSec = null;
        }
      } else if (
        this.tram.terminusPhase === 'SHUNT_TO_DEPARTURE' ||
        (this.tram.s >= termS - 56 &&
          (this.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM' ||
            this.tram.terminusPhase === 'IN_TIROIR' ||
            this.tram.terminusPhase === 'SHUNT_TO_TIROIR' ||
            this.tram.s > termS - 40))
      ) {
        const evalTermPlayerX = (ws: number): number => {
          if ((this.tram.tiroirBranch ?? 1) === 2 && ws >= termS + 48 && !this.tram.onDepartureTrack) {
            return evaluateTerminusTiroirBranchX(ws, termS, 2);
          }
          return evaluateTiroirCrossoverX(ws, termS);
        };
        this.tram.lateralX = evalTermPlayerX(this.tram.s);
        this.tram.tailLateralX = evalTermPlayerX(this.tram.s + TRAM_LENGTH_M);
        if (this.tram.terminusPhase === 'SHUNT_TO_DEPARTURE' && this.tram.s <= termS + 6 && this.tram.s > termS - 44) {
          this.tram.onDepartureTrack = true;
        } else if (
          (this.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM' || this.tram.terminusPhase === 'RETURN_READY') &&
          this.tram.s <= termS - 40
        ) {
          this.tram.onDepartureTrack = false;
        }
        if (
          this.tram.terminusPhase === 'SHUNT_TO_DEPARTURE' &&
          Math.abs(this.tram.s - (termS - 45)) <= 10 &&
          this.tram.speedKmh < 0.45
        ) {
          this.tram.terminusPhase = 'AT_DEPARTURE_PLATFORM';
          this.tram.onDepartureTrack = false;
          this.resetIsolatedDoorsAtTerminus(true);
          if (this.tram.returnDepartureSimSec === null) {
            this.tram.returnDepartureSimSec = this.computePlayerReturnDepartureSec(false);
            this.initReturnSchedule(this.tram.returnDepartureSimSec);
          }
          const remPause = Math.max(
            0,
            Math.round(this.tram.returnDepartureSimSec - this.telemetry.simTimeSec)
          );
          this.tram.departureCountdownSec = remPause;
          this.tram.departureAuthorized = remPause <= 0;
          this.pushToast(
            'En place au quai de départ ! Ouvrez les portes à DROITE pour embarquer.',
            'INFO'
          );
        }
      } else {
        const personalTpSt = this.playerShortTurnStationId
          ? (this.stationById.get(this.playerShortTurnStationId) ?? null)
          : null;
        const diagAnchorS =
          personalTpSt &&
          personalTpSt.order > 1 &&
          this.tram.s <= personalTpSt.s + 65 &&
          this.tram.s >= personalTpSt.s - 62
            ? personalTpSt.s
            : this.tram.s <= 65
              ? 0
              : null;
        if (diagAnchorS !== null) {
          const switchMatchesAnchor =
            Math.abs((this.originSwitch?.switchStartS ?? 54) - (diagAnchorS + 54)) < 10;
          if (
            switchMatchesAnchor &&
            this.originSwitch?.aspect === 'ORANGE_DIAGONAL' &&
            this.tram.s <= diagAnchorS + 54 &&
            !this.tram.onDepartureTrack &&
            this.tram.terminusPhase !== 'SHUNT_TO_TIROIR' &&
            this.tram.terminusPhase !== 'TO_DEPOT'
          ) {
            this.tram.onDepartureTrack = true;
          }
          if (this.tram.onDepartureTrack) {
            this.tram.lateralX = evaluateOriginDiagonalTurnoutX(this.tram.s, diagAnchorS);
            this.tram.tailLateralX = evaluateOriginDiagonalTurnoutX(this.tram.s + TRAM_LENGTH_M, diagAnchorS);
          } else if (isOrlyOriginNB && diagAnchorS === 0 && this.tram.s < -220) {
            this.tram.lateralX = evaluateOrlyDepotBranchX(this.tram.s, 0, 'NORTHBOUND');
            this.tram.tailLateralX = evaluateOrlyDepotBranchX(
              this.tram.s + TRAM_LENGTH_M,
              0,
              'NORTHBOUND'
            );
          } else if (diagAnchorS === 0 && (this.tram.tiroirBranch ?? 1) === 2 && this.tram.s <= -48) {
            this.tram.lateralX = evaluateOriginTiroirBranchX(this.tram.s, 0, 2);
            this.tram.tailLateralX = evaluateOriginTiroirBranchX(this.tram.s + TRAM_LENGTH_M, 0, 2);
          } else {
            this.tram.lateralX = -3.6;
            this.tram.tailLateralX = -3.6;
          }
          if (
            isOrlyOriginNB &&
            diagAnchorS === 0 &&
            !this.tram.onDepartureTrack &&
            this.tram.s <= -245
          ) {
            if (this.tram.terminusPhase !== 'TO_DEPOT') {
              this.tram.terminusPhase = 'TO_DEPOT';
              this.pushToast("Engagement sur la voie de rentrée au dépôt d'Orly.", 'INFO');
            }
            if (
              this.tram.s <= -510 &&
              this.tram.speedKmh < 0.35 &&
              !this.orlyDepotParkedNotified
            ) {
              this.orlyDepotParkedNotified = true;
              this.pushToast("Rame garée au dépôt d'Orly — vous pouvez terminer le service.", 'INFO');
            }
          } else if (
            diagAnchorS === 0 &&
            !this.tram.onDepartureTrack &&
            this.tram.s <= -132 &&
            this.tram.s >= -208 &&
            this.tram.speedKmh < 0.35
          ) {
            if (this.tram.terminusPhase !== 'IN_TIROIR') {
              this.tram.terminusPhase = 'IN_TIROIR';
              this.pushToast(
                isOrlyDepotOpenNB
                  ? 'Arrêté en tiroir Orly : poursuivez vers le dépôt ou passez en Cabine A.'
                  : 'Arrêté en tiroir origine : passez en Cabine A pour repartir vers Orly.',
                'INFO'
              );
            }
          }
          if (diagAnchorS === 0 && !this.tram.onDepartureTrack && isOrlyDepotOpenNB) {
            if (this.tram.s <= -560 && this.tram.speedKmh > 1) {
              this.tram.speedMs = 0;
              this.tram.speedKmh = 0;
              this.pushToast('Fin de voie dépôt d’Orly (heurtoir).', 'WARNING');
            }
          } else if (
            diagAnchorS === 0 &&
            !this.tram.onDepartureTrack &&
            this.tram.s <= -207 &&
            this.tram.speedKmh > 1
          ) {
            this.tram.speedMs = 0;
            this.tram.speedKmh = 0;
            this.pushToast('Fin de tiroir origine (heurtoir).', 'WARNING');
          }
        } else {
          this.tram.onDepartureTrack = false;
          if (this.tram.terminusPhase !== 'RETURN_READY') {
            this.tram.terminusPhase = 'RETURN_READY';
          }
          if (
            this.tram.returnDepartureSimSec !== null ||
            this.tram.departureCountdownSec !== null
          ) {
            this.tram.returnDepartureSimSec = null;
            this.tram.departureCountdownSec = null;
          }
          this.tram.lateralX = -3.6;
          this.tram.tailLateralX = -3.6;
        }
      }
    }

    // Suivi télémétrie D3.js (distance et temps d'arrêt en station)
    this.telemetry.distanceKm = Math.round((this.totalDistanceM / 1000) * 100) / 100;

    const currentStopPlatform = this.findPlatformAtTram();
    if (currentStopPlatform && this.tram.speedKmh < 0.8) {
      this.telemetry.totalDwellSec += dt;
      const existingMetric = this.stationMetricsMap.get(currentStopPlatform.id);
      const stopDelay = this.computeCurrentDelaySeconds();
      if (existingMetric) {
        existingMetric.dwellSec += dt;
        existingMetric.delaySeconds = stopDelay;
      } else {
        this.stationMetricsMap.set(currentStopPlatform.id, {
          stationId: currentStopPlatform.id,
          stationName: currentStopPlatform.name,
          order: currentStopPlatform.order,
          dwellSec: dt,
          delaySeconds: stopDelay,
        });
      }
    }

    if (this.tram.speedKmh > this.telemetry.maxSpeedReachedKmh) {
      this.telemetry.maxSpeedReachedKmh = this.tram.speedKmh;
    }

    if (!this.tram.isEmergencyBrake && Math.abs(this.tram.jerkMs3) > 3.2 && this.tram.speedKmh > 3) {
      this.telemetry.comfortScore = Math.max(30, this.telemetry.comfortScore - dt * 3.5);
    }

    // 5b. Dynamique de caméra cabine (tangage accélération/freinage, roulis virage, cap aiguillage en diagonale & secousses)
    this.updateCabMotionPhysics(dt, seg, nextSpeed, v, nextAccel);

    // 5c. Veille automatique VACMA (active > 3 km/h en conduite, désactivable en Bac à Sable)
    if (
      this.sandbox.vacmaEnabled &&
      this.tram.controlMode === 'DRIVING' &&
      this.tram.powered &&
      this.tram.speedKmh > 3 &&
      !this.tram.isEmergencyBrake
    ) {
      this.tram.vacmaTimerSec += dt;
      this.vacmaBeepCooldown = Math.max(0, this.vacmaBeepCooldown - dt);
      if (this.tram.vacmaTimerSec >= 24) {
        this.tram.vacmaWarning = true;
        this.tram.vacmaAlarmSec = Math.min(5.5, this.tram.vacmaTimerSec - 24);
        if (this.vacmaBeepCooldown <= 0) {
          this.vacmaBeepCooldown = this.tram.vacmaAlarmSec > 3 ? 0.55 : 1.05;
          if (this.tram.controlMode === 'DRIVING') {
            audioEngine.playVacmaWarning(this.tram.vacmaAlarmSec > 3);
          }
        }
        if (this.tram.vacmaTimerSec >= 29.5) {
          this.telemetry.vacmaTrips += 1;
          this.triggerEmergencyBrake('Veille automatique VACMA non acquittée');
          this.resetVacma(false);
        }
      }
    } else {
      this.resetVacma(false);
    }

    // 5d. Alarme voyageur vraiment rare en ligne (pondérée par dt, max 1 fois par trajet)
    const alarmRatePerSec =
      this.realismLevel === 'INTENSE' ? 0.00028 : 0.00011;
    if (
      this.sandbox.autoIncidentsEnabled &&
      !this.passengerAlarmRolled &&
      this.realismLevel !== 'CALM' &&
      this.tram.activeCab === 'A' &&
      this.tram.speedKmh > 25 &&
      this.tram.passengerCount > 90 &&
      this.telemetry.elapsedRunSec > 180 &&
      Math.random() < alarmRatePerSec * dt
    ) {
      this.passengerAlarmRolled = true;
      this.tram.passengerAlarmActive = true;
      if (this.isPlayerInPlayerCabOrSaloon()) {
        audioEngine.playPassengerAlarmBuzzer();
      }
      this.pushToast('Signal d’alarme voyageur déclenché ! Arrêtez-vous et contactez le PCC (R) ou VACMA.', 'CRITICAL');
    }

    // 5e. Incidents aléatoires en arrière-plan + scènes d'intervention visibles en 3D et caméra quai
    if (this.radioIncidentHoldTimer > 0) {
      const holdTickRate = this.tram.speedKmh < 1.5 ? 1.0 : 0.25;
      this.radioIncidentHoldTimer = Math.max(0, this.radioIncidentHoldTimer - dt * holdTickRate);
      if (this.radioIncidentHoldTimer === 0) {
        this.radioIncidentHoldReason = null;
        if (this.activeIncident && !this.tram.passengerAlarmActive && this.tram.blockedDoorIndex === null) {
          this.activeIncident = null;
        }
        this.pushToast('Intervention terminée sur site — reprise de marche autorisée.', 'INFO');
      } else if (this.radioIncidentHoldReason) {
        this.activeIncident = `${this.radioIncidentHoldReason} (${Math.ceil(this.radioIncidentHoldTimer)} s)`;
      }
    }
    if (worldAiDt > 0) {
      this.updateVisibleIncidents(worldAiDt);
    }

    if (this.radioIncidentSpeedCapTimer > 0) {
      this.radioIncidentSpeedCapTimer = Math.max(0, this.radioIncidentSpeedCapTimer - dt);
      if (this.radioIncidentSpeedCapTimer === 0) {
        this.radioIncidentSpeedCapKmh = null;
      }
    }
    if (this.activeRadioIncident) {
      if (this.telemetry.simTimeSec >= this.activeRadioIncident.expiresAtSimSec) {
        const fallbackOpt = this.activeRadioIncident.options[1] ?? this.activeRadioIncident.options[0];
        if (fallbackOpt) {
          this.resolveRadioIncident(fallbackOpt.id);
        } else {
          this.activeRadioIncident = null;
        }
      }
    } else if (
      this.sandbox.autoIncidentsEnabled &&
      (this.sandbox.incidentFrequency ?? 'NORMAL') !== 'OFF' &&
      this.tram.powered &&
      this.tram.activeCab === 'A' &&
      this.tram.controlMode === 'DRIVING' &&
      this.tram.terminusPhase === 'NONE' &&
      this.telemetry.simTimeSec >= this.nextRadioIncidentSimSec &&
      this.telemetry.simTimeSec < 1200
    ) {
      const freqMult =
        this.sandbox.incidentFrequency === 'HIGH'
          ? 0.55
          : this.sandbox.incidentFrequency === 'LOW'
            ? 1.9
            : 1.0;
      const gap =
        (this.realismLevel === 'INTENSE'
          ? 220 + Math.random() * 80
          : this.realismLevel === 'CALM'
            ? 460 + Math.random() * 120
            : 340 + Math.random() * 100) * freqMult;
      this.nextRadioIncidentSimSec = this.telemetry.simTimeSec + gap;
      this.spawnBackgroundRadioIncident();
    }

    // Speed limit enforcement (incluant zone de travaux temporaire à 25 km/h et consigne radio temporaire)
    let limitKmh = getSpeedLimitAt(this.speedZones, this.tram.s);
    if (this.workZone && this.tram.s >= this.workZone.startS && this.tram.s <= this.workZone.endS) {
      limitKmh = Math.min(limitKmh, this.workZone.limitKmh);
    }
    if (this.radioIncidentSpeedCapKmh !== null) {
      limitKmh = Math.min(limitKmh, this.radioIncidentSpeedCapKmh);
    }
    if (this.playerPaceMode === 'SLOW') {
      limitKmh = Math.min(limitKmh, 30);
    }
    if (this.tram.speedKmh > limitKmh + 4) {
      this.overspeedAccum += dt;
      this.telemetry.overspeedSeconds += dt;
      if (this.tram.speedKmh > limitKmh + 14 && this.obstacleWarnCooldownSec <= 0) {
        this.obstacleWarnCooldownSec = 3.5;
        this.pushToast(
          `Survitesse détectée (${Math.round(this.tram.speedKmh)} / ${limitKmh} km/h) — ralentissez.`,
          'WARNING'
        );
      }
    }

    // 6. Station pointer & announcements (Cab A en ligne normale)
    if (this.tram.activeCab === 'A') {
      while (
        this.nextStationIndex < this.stations.length - 1 &&
        this.tram.s > this.stations[this.nextStationIndex].s + 28
      ) {
        this.nextStationIndex += 1;
      }

      const terminus = this.getActiveTerminusStation();
      if (!this.evacuatedEmptyRun) {
        for (let i = 0; i < this.stations.length - 1; i++) {
          const st = this.stations[i];
          if (
            st.served &&
            st.id !== terminus.id &&
            !this.departedAnnouncedSet.has(st.id) &&
            this.tram.s >= st.s + 50 &&
            this.tram.s <= st.s + 160
          ) {
            this.departedAnnouncedSet.add(st.id);
            const targetNext = this.stations[i + 1];
            if (targetNext && terminus) {
              const corr =
                targetNext.connections.length > 0
                  ? ` Correspondance : ${nextStationConn(targetNext.connections)}.`
                  : '';
              this.triggerAnnouncement(
                `Direction ${terminus.name}. Prochain arrêt : ${targetNext.name}.${corr}`,
                'DEPARTURE'
              );
            }
          }
        }
      }

      const upcomingStation = this.stations[this.nextStationIndex];
      if (upcomingStation) {
        const distToSt = upcomingStation.s - this.tram.s;
        if (
          this.playerSkipNextStop &&
          this.playerSkipTargetStationId === upcomingStation.id &&
          this.tram.s > upcomingStation.s + 14
        ) {
          this.playerSkipNextStop = false;
          this.playerSkipTargetStationId = null;
          this.sielCache.clear();
        }
        const isSkippedHere =
          this.playerSkipNextStop && this.playerSkipTargetStationId === upcomingStation.id;
        if (distToSt > 35 && distToSt < 135 && !this.announcedApproachSet.has(upcomingStation.id)) {
          this.announcedApproachSet.add(upcomingStation.id);
          if (isSkippedHere) {
            this.triggerAnnouncement(
              `Information voyageurs : cette rame ne s’arrêtera pas à ${upcomingStation.name}.`,
              'ALERT'
            );
          } else if (this.evacuatedEmptyRun) {
            if (upcomingStation.id === terminus.id) {
              this.triggerAnnouncement(
                `Approche de ${upcomingStation.name}, communication de demi-tour.`,
                'APPROACH'
              );
            }
          } else {
            const corr =
              upcomingStation.connections.length > 0
                ? ` Correspondance : ${upcomingStation.connections.join(', ')}.`
                : '';
            this.triggerAnnouncement(
              `Arrivée prochaine à ${upcomingStation.name}.${corr}`,
              'APPROACH'
            );
          }
        }
      }
    } else {
      // Station pointer & annonces en Cabine B (sens retour -s vers Porte de Choisy)
      const tramLenB = this.getTramLengthM();
      while (
        this.nextStationIndex > 0 &&
        this.tram.s < this.stations[this.nextStationIndex].s - tramLenB - 28
      ) {
        this.nextStationIndex -= 1;
      }
      const originTerm = this.getPlayerDestinationInfo().station;
      for (let i = this.stations.length - 1; i > 0; i--) {
        const st = this.stations[i];
        const stopS = st.s - tramLenB;
        if (
          this.returnServedIds.has(st.id) &&
          st.id !== originTerm.id &&
          !this.departedAnnouncedSet.has(st.id) &&
          this.tram.s <= stopS - 50 &&
          this.tram.s >= stopS - 160
        ) {
          this.departedAnnouncedSet.add(st.id);
          const targetNext = this.stations[i - 1];
          if (targetNext && originTerm) {
            const corr =
              targetNext.connections.length > 0
                ? ` Correspondance : ${nextStationConn(targetNext.connections)}.`
                : '';
            this.triggerAnnouncement(
              `Direction ${originTerm.name}. Prochain arrêt : ${targetNext.name}.${corr}`,
              'DEPARTURE'
            );
          }
        }
      }
      const upcomingStation = this.stations[this.nextStationIndex];
      if (upcomingStation && upcomingStation.order < this.stations.length) {
        const distToSt = this.tram.s - (upcomingStation.s - tramLenB);
        if (
          this.playerSkipNextStop &&
          this.playerSkipTargetStationId === upcomingStation.id &&
          this.tram.s < upcomingStation.s - tramLenB - 14
        ) {
          this.playerSkipNextStop = false;
          this.playerSkipTargetStationId = null;
          this.sielCache.clear();
        }
        const isSkippedHere =
          this.playerSkipNextStop && this.playerSkipTargetStationId === upcomingStation.id;
        if (distToSt > 35 && distToSt < 135 && !this.announcedApproachSet.has(upcomingStation.id)) {
          this.announcedApproachSet.add(upcomingStation.id);
          if (isSkippedHere) {
            this.triggerAnnouncement(
              `Information voyageurs : cette rame ne s’arrêtera pas à ${upcomingStation.name}.`,
              'ALERT'
            );
          } else {
            const corr =
              upcomingStation.connections.length > 0
                ? ` Correspondance : ${upcomingStation.connections.join(', ')}.`
                : '';
            this.triggerAnnouncement(
              `Arrivée prochaine à ${upcomingStation.name}.${corr}`,
              'APPROACH'
            );
          }
        }
      }
    }

    // Suivi d'immobilisation imprévue portes fermées en ligne (hors attente planifiée PCC/terminus)
    if (
      this.tram.doorState === 'CLOSED' &&
      Math.abs(this.tram.speedMs) < 0.25 &&
      this.tram.terminusPhase === 'NONE' &&
      !this.pccRegulation.holdUntilNotice &&
      this.radioIncidentHoldTimer <= 0
    ) {
      this.playerClosedStallSec += dt;
    } else {
      this.playerClosedStallSec = 0;
    }

    // 7. Régulation autonome PCC, carrefours, circulation IA & trafic parallèle
    if (worldAiDt > 0) {
      this.updatePccRegulation(worldAiDt);
      this.updateIntersections(worldAiDt);
      this.updateT3aCrossing(worldAiDt);
    }
    if (tramAiDt > 0) {
      this.updateOppositeTrams(tramAiDt);
      this.updateAheadTrams(tramAiDt);
    }
    if (!Number.isFinite(this.tram.s)) this.tram.s = this.prevTramS || 0;
    if (!Number.isFinite(this.tram.speedMs)) {
      this.tram.speedMs = 0;
      this.tram.speedKmh = 0;
    }
    if (!Number.isFinite(this.tram.lateralX)) this.tram.lateralX = 0;
    if (!Number.isFinite(this.tram.tailLateralX)) this.tram.tailLateralX = 0;
    this.checkTramCollisions();

    // 7e. Update terminus and origin switch signals + Orly depot signal + tiroir switch signals
    this.updateTerminusSwitch(dt);
    this.updateOriginSwitch(dt);
    this.updateOrlyDepotSignal();
    if (!isFastScale) {
      this.updateAiWalkingSpatialAudio();
    }
    {
      const activeTermS = this.getActiveTerminusS();
      const termEntryAspect = this.getTerminusTiroirEntryAspect(activeTermS, 'PLAYER');
      if (this.lastTerminusTiroirAspect !== termEntryAspect) {
        if (!isFastScale && this.lastTerminusTiroirAspect !== null) {
          const swAudio = this.getPointSpatialAudio(activeTermS + 52, 0, 75);
          if (swAudio.gain > 0.03) {
            audioEngine.playSwitchMotorThrow(Math.max(0.15, swAudio.gain), swAudio.pan);
          }
        }
        this.lastTerminusTiroirAspect = termEntryAspect;
      }
      const origEntryAspect = this.getOriginTiroirEntryAspect('PLAYER');
      if (this.lastOriginTiroirAspect !== origEntryAspect) {
        if (!isFastScale && this.lastOriginTiroirAspect !== null) {
          const swAudio = this.getPointSpatialAudio(-106, 0, 75);
          if (swAudio.gain > 0.03) {
            audioEngine.playSwitchMotorThrow(Math.max(0.15, swAudio.gain), swAudio.pan);
          }
        }
        this.lastOriginTiroirAspect = origEntryAspect;
      }

      if (this.tram.s <= -40) {
        const branch = this.tram.tiroirBranch ?? 1;
        const excludeSelfOrig =
          this.tram.terminusPhase === 'IN_TIROIR' || this.tram.terminusPhase === 'SHUNT_TO_DEPARTURE'
            ? 'PLAYER'
            : undefined;
        this.tram.tiroirShuntOpen =
          this.isOriginTiroirBranchExitOpen(branch, excludeSelfOrig) ||
          (this.tram.activeCab === 'A' &&
            this.tram.s > -144 &&
            this.tram.s <= 6 &&
            this.tram.terminusPhase === 'SHUNT_TO_DEPARTURE');

        if (branch === 2 && this.tram.s <= -102 && !this.tram.onDepartureTrack) {
          this.tram.lateralX = evaluateOriginTiroirBranchX(this.tram.s, 0, 2);
          this.tram.tailLateralX = evaluateOriginTiroirBranchX(this.tram.s + TRAM_LENGTH_M, 0, 2);
        }

        if (
          this.tram.activeCab === 'B' &&
          !this.tram.onDepartureTrack &&
          this.prevTramS >= -57 &&
          this.tram.s < -57
        ) {
          if (!this.isOriginTiroirEntryOpen('PLAYER') && this.tram.speedKmh > 2.5) {
            this.telemetry.r17Infractions += 1;
            this.pushToast('Franchissement signal entrée tiroir origine fermé (infraction consignée).', 'WARNING');
          }
          if (
            this.tram.terminusPhase === 'NONE' ||
            this.tram.terminusPhase === 'AT_ARRIVAL_PLATFORM'
          ) {
            this.tram.tiroirBranch = origEntryAspect === 'ORANGE_DIAGONAL' ? 2 : 1;
            this.tram.tiroirEntrySimSec = this.tram.tiroirEntrySimSec ?? this.telemetry.simTimeSec;
            this.tram.terminusPhase = 'SHUNT_TO_TIROIR';
          }
        }

        const exitS = -144;
        if (
          this.tram.activeCab === 'A' &&
          this.prevTramS <= exitS &&
          this.tram.s > exitS
        ) {
          if (!this.tram.tiroirShuntOpen && this.tram.speedKmh > 2.5) {
            this.telemetry.r17Infractions += 1;
            this.pushToast('Franchissement signal sortie tiroir origine fermé (infraction consignée).', 'WARNING');
          }
          if (this.tram.terminusPhase === 'IN_TIROIR') {
            this.tram.terminusPhase = 'SHUNT_TO_DEPARTURE';
            this.tram.tiroirEntrySimSec = undefined;
          }
        }
      } else {
        const branch = this.tram.tiroirBranch ?? 1;
        const excludeSelfTerm =
          this.tram.terminusPhase === 'IN_TIROIR' || this.tram.terminusPhase === 'SHUNT_TO_DEPARTURE'
            ? 'PLAYER'
            : undefined;
        this.tram.tiroirShuntOpen =
          this.isTerminusTiroirBranchExitOpen(activeTermS, branch, excludeSelfTerm) ||
          (this.tram.activeCab === 'B' &&
            this.tram.s < activeTermS + 90 &&
            this.tram.terminusPhase === 'SHUNT_TO_DEPARTURE');

        if (branch === 2 && this.tram.s >= activeTermS + 48 && !this.tram.onDepartureTrack) {
          this.tram.lateralX = evaluateTerminusTiroirBranchX(this.tram.s, activeTermS, 2);
          this.tram.tailLateralX = evaluateTerminusTiroirBranchX(this.tram.s - TRAM_LENGTH_M, activeTermS, 2);
        }

        if (
          this.tram.activeCab === 'A' &&
          !this.tram.onDepartureTrack &&
          this.prevTramS <= activeTermS + 11 &&
          this.tram.s > activeTermS + 11
        ) {
          if (!this.isTerminusTiroirEntryOpen(activeTermS, 'PLAYER') && this.tram.speedKmh > 2.5) {
            this.telemetry.r17Infractions += 1;
            this.pushToast('Franchissement signal entrée tiroir fermé (infraction consignée).', 'WARNING');
          }
          if (
            this.tram.terminusPhase === 'NONE' ||
            this.tram.terminusPhase === 'AT_ARRIVAL_PLATFORM'
          ) {
            this.tram.tiroirBranch = termEntryAspect === 'ORANGE_DIAGONAL' ? 2 : 1;
            this.tram.tiroirEntrySimSec = this.tram.tiroirEntrySimSec ?? this.telemetry.simTimeSec;
            this.tram.terminusPhase = 'SHUNT_TO_TIROIR';
          }
        }

        const exitS = activeTermS + 90;
        if (
          this.tram.activeCab === 'B' &&
          this.prevTramS >= exitS &&
          this.tram.s < exitS
        ) {
          if (!this.tram.tiroirShuntOpen && this.tram.speedKmh > 2.5) {
            this.telemetry.r17Infractions += 1;
            this.pushToast('Franchissement signal sortie tiroir fermé (infraction consignée).', 'WARNING');
          }
          if (this.tram.terminusPhase === 'IN_TIROIR') {
            this.tram.terminusPhase = 'SHUNT_TO_DEPARTURE';
            this.tram.tiroirEntrySimSec = undefined;
          }
        }
      }
    }

    // 7e-bis. Trafic routier parallèle continu le long des avenues (coupé aux vitesses rapides >= x12)
    if (worldAiDt > 0 && !isFastScale) {
      this.updateParallelTraffic(worldAiDt);
    }

    // 7f. Vibrations & SFX synchronisés au franchissement d'aiguilles, croisements (T3a/voirie) et doubles voies
    if (!isFastScale) {
      if (this.passedTrackFeatureS.size > 0) {
        for (const [k, sTrig] of this.passedTrackFeatureS) {
          if (Math.abs(this.tram.s - sTrig) > 55) {
            this.passedTrackFeatureS.delete(k);
          }
        }
      }
      if (this.tram.speedKmh > 0.5) {
        const turnoutAudio = this.getPlayerTramSpatialAudio(78);
        const tryFeature = (
          key: string,
          featureS: number,
          windowM: number,
          amp: number,
          latSign: number,
          kind: 'SWITCH' | 'CROSSING' | 'DOUBLE_TRACK'
        ) => {
          if (!this.passedTrackFeatureS.has(key) && Math.abs(this.tram.s - featureS) < windowM) {
            this.passedTrackFeatureS.set(key, featureS);
            this.triggerTrackJolt(amp, latSign, kind, turnoutAudio.gain, turnoutAudio.pan);
          }
        };

        for (let i = 0; i < this.intersections.length; i++) {
          const ix = this.intersections[i];
          if (Math.abs(this.tram.s - ix.s) > 8) continue;
          if (ix.hasSwitchIndicator) {
            tryFeature(`sw-${ix.id}`, ix.s, 3.0, 0.92, i % 2 === 0 ? 1 : -1, 'SWITCH');
          } else if (ix.isT3aCrossing) {
            tryFeature('t3a-cross', ix.s, 3.2, 1.25, 1, 'CROSSING');
          } else if (ix.kind === 'INTERSECTION') {
            tryFeature(`rd-${ix.id}`, ix.s, 2.4, 0.52, i % 2 === 0 ? -1 : 1, 'CROSSING');
          }
        }
        if (this.terminusSwitch) {
          tryFeature('term-diag-in', this.terminusSwitch.switchStartS, 3.0, 1.15, -1, 'DOUBLE_TRACK');
          if (this.terminusSwitch.directToDeparture) {
            tryFeature('term-diag-out', this.terminusSwitch.switchEndS, 3.0, 1.05, 1, 'DOUBLE_TRACK');
          }
        }
        if (this.originSwitch) {
          tryFeature('orig-diag-in', this.originSwitch.switchStartS, 3.0, 1.12, 1, 'DOUBLE_TRACK');
          if (this.originSwitch.directToDeparture) {
            tryFeature('orig-diag-out', this.originSwitch.switchEndS, 3.0, 1.02, -1, 'DOUBLE_TRACK');
          }
        }
        if (this.tram.activeCab === 'B' && this.playerShortTurnStationId) {
          const tpSt = this.stationById.get(this.playerShortTurnStationId);
          if (tpSt && tpSt.order > 1) {
            tryFeature(`tp-b-in-${tpSt.id}`, tpSt.s + 54, 3.0, 1.12, 1, 'DOUBLE_TRACK');
            tryFeature(`tp-b-out-${tpSt.id}`, tpSt.s + 24, 3.0, 1.02, -1, 'DOUBLE_TRACK');
          }
        }
        const activeTermS = this.getActiveTerminusS();
        tryFeature('term-tiroir-in', activeTermS + 10, 3.0, 1.0, 1, 'DOUBLE_TRACK');
        tryFeature('term-tiroir-out', activeTermS + 40, 3.0, 1.08, -1, 'DOUBLE_TRACK');
        if (this.tram.activeCab === 'B') {
          tryFeature('term-tiroir-plat', activeTermS + 6, 3.0, 1.0, 1, 'DOUBLE_TRACK');
        }
        if (this.tram.activeCab === 'A') {
          tryFeature('orig-tiroir-out', -96, 3.0, 1.05, 1, 'DOUBLE_TRACK');
          tryFeature('orig-tiroir-plat', -60, 3.0, 1.0, -1, 'DOUBLE_TRACK');
        }
        const orlySwS = this.direction === 'SOUTHBOUND' ? this.routeLengthM + 168 : -220;
        tryFeature('orly-depot-sw', orlySwS, 3.0, 0.95, 1, 'SWITCH');
      }

      // 7f-bis. Souffle Doppler des rames passantes + annonces vocales de stations
      this.updateWalkingListenerPassingWhoosh();
      this.updateStationVoiceAnnouncements();

      // 7g. Annonces SAEIV automatisées d'ambiance intérieure (modulées par l'affluence)
      if (this.tram.powered && this.tram.controlMode !== 'WALKING') {
        this.autoSaeivCooldownSec -= dt;
        if (
          this.autoSaeivCooldownSec <= 0 &&
          this.telemetry.simTimeSec - this.lastAnnouncementSimSec > 13
        ) {
          const crowdRatio = Math.min(
            1,
            this.tram.passengerCount / Math.max(1, this.tram.maxPassengers)
          );
          this.autoSaeivCooldownSec = 42 - crowdRatio * 14 + Math.random() * 18;
          if (this.tram.passengerCount >= 12 || this.tram.doorState !== 'CLOSED') {
            const saeivAmbientScale = 0.55 + crowdRatio * 0.45;
            const seq = this.autoSaeivSeq++;
            let msg =
              'Pour votre confort et votre sécurité, merci de valider votre titre de transport à chaque montée.';
            if (this.tram.doorState === 'OPEN') {
              msg =
                this.tram.passengerCount >= 220
                  ? 'Forte affluence à bord : merci de vous avancer dans les allées et de faciliter la montée et la descente.'
                  : 'Merci de laisser descendre les voyageurs avant de monter à bord du tramway.';
            } else if (crowdRatio > 0.72) {
              msg =
                seq % 2 === 0
                  ? 'Pour fluidifier les échanges en station, merci de bien vouloir vous répartir dans l’ensemble de la rame.'
                  : 'Attention aux pickpockets et veillez à ne pas gêner la fermeture des portes.';
            } else if (seq % 2 === 1) {
              msg =
                'Nous vous rappelons qu’il est interdit de fumer ou de vapoter à bord du tramway et sur les quais.';
            }
            this.triggerAnnouncement(msg, 'APPROACH', saeivAmbientScale);
          }
        }
      }
    }

    // 8. Continuous Audio gérée dans update() après sous-pas bac à sable
  }

  private checkTramCollisions() {
    if (this.telemetry.elapsedRunSec < 3.0) return;

    const cabPos = this.getCabWorldPositions();
    let playerMinS = Math.min(cabPos.cabBS, cabPos.cabAS);
    let playerMaxS = Math.max(cabPos.cabBS, cabPos.cabAS);
    const playerMidX = (this.tram.lateralX + this.tram.tailLateralX) * 0.5;
    const playerMovingPosS = this.tram.activeCab === 'A';

    const shiftPlayerS = (deltaS: number) => {
      if (Math.abs(deltaS) < 1e-4) return;
      this.tram.s += deltaS;
      this.prevTramS = this.tram.s;
      playerMinS += deltaS;
      playerMaxS += deltaS;
    };

    const mergeDamagedEnd = (
      cur: 'POS_S' | 'NEG_S' | 'BOTH' | undefined,
      add: 'POS_S' | 'NEG_S'
    ): 'POS_S' | 'NEG_S' | 'BOTH' => {
      if (!cur) return add;
      if (cur === add || cur === 'BOTH') return cur;
      return 'BOTH';
    };

    const triggerCollision = (
      contactS: number,
      latX: number,
      summary: string,
      involvingPlayer: boolean,
      playerEnd?: 'POS_S' | 'NEG_S',
      aheadA?: AheadTram,
      aheadAEnd?: 'POS_S' | 'NEG_S',
      aheadB?: AheadTram,
      aheadBEnd?: 'POS_S' | 'NEG_S',
      oppA?: OppositeTram,
      oppAEnd?: 'POS_S' | 'NEG_S',
      oppB?: OppositeTram,
      oppBEnd?: 'POS_S' | 'NEG_S'
    ) => {
      this.collisionCooldownSec = 10;
      const durSec = 960 + Math.random() * 420; // 16 à 23 min en temps simulation
      const isNearTerminus = contactS <= 95 || contactS >= this.routeLengthM - 95;
      const isPartial = !isNearTerminus && !involvingPlayer && Math.random() < 0.65;

      if (involvingPlayer) {
        this.tram.damaged = true;
        this.tram.damagedWorldEnd = mergeDamagedEnd(
          this.tram.damagedWorldEnd,
          playerEnd ?? (playerMovingPosS ? 'POS_S' : 'NEG_S')
        );
        this.tram.speedMs = 0;
        this.tram.speedKmh = 0;
        this.tram.accelMs2 = 0;
        this.tram.throttleCommand = 0;
        this.tram.notch = 0;
        this.telemetry.comfortScore = Math.max(15, this.telemetry.comfortScore - 25);
        this.triggerEmergencyBrake(`COLLISION : ${summary} — Secours mobilisés`);
      }

      const markAiDamaged = (
        ai: AheadTram | OppositeTram | undefined,
        end: 'POS_S' | 'NEG_S' | undefined
      ) => {
        if (!ai) return;
        ai.damaged = true;
        if (end) {
          ai.damagedWorldEnd = mergeDamagedEnd(ai.damagedWorldEnd, end);
        }
        ai.speedMs = 0;
        ai.braking = true;
        ai.delayedReason = 'Collision — Secours sur place';
        ai.delayTimer = durSec;
      };
      markAiDamaged(aheadA, aheadAEnd);
      markAiDamaged(aheadB, aheadBEnd);
      markAiDamaged(oppA, oppAEnd);
      markAiDamaged(oppB, oppBEnd);

      if (this.sandbox.timeScale <= 8) {
        audioEngine.playCrashBoom(involvingPlayer ? 1.3 : 0.9);
      }

      if (isPartial) {
        this.interruptionZoneMinS = Math.max(-140, contactS - 650);
        this.interruptionZoneMaxS = Math.min(this.routeLengthM + 140, contactS + 650);
      } else {
        this.interruptionZoneMinS = null;
        this.interruptionZoneMaxS = null;
      }

      this.interruptionResumeSimSec = this.telemetry.simTimeSec + durSec;
      const resumeClock = this.formatClockHhMm(this.interruptionResumeSimSec);
      this.pccRegulation = {
        ...this.pccRegulation,
        mode: 'TRAFFIC_INTERRUPTED',
        reason: isPartial
          ? `Collision entre rames (interruption partielle)`
          : `Collision entre rames (interruption totale)`,
        interruptionRemainingSec: durSec,
        interruptionHoldSignalId: null,
        interruptionElements: [
          {
            id: `crash-bar-${this.bannerSeq++}`,
            s: contactS,
            kind: 'ROAD_ACCIDENT',
            label: 'Collision trams · Secours SAMU/Pompiers',
          },
        ],
        disruptionAnnouncedCount: this.pccRegulation.disruptionAnnouncedCount + 1,
      };

      this.visibleIncidents.push(
        {
          id: `crash-debris-${this.bannerSeq++}`,
          incidentKind: 'ENCOMBREMENT_VOIE',
          kind: 'CRASH_DEBRIS',
          s: contactS,
          lateralX: latX,
          label: 'Débris collision Citadis 405',
          phase: 'PROBLEM',
          remainingSec: durSec,
          totalSec: durSec,
        },
        {
          id: `crash-samu-${this.bannerSeq++}`,
          incidentKind: 'MALAISE_VOYAGEUR',
          kind: 'SAMU_AMBULANCE',
          s: contactS - 6,
          lateralX: latX + 3.2,
          label: 'SAMU & Pompiers · Collision',
          phase: 'RESPONDER_ARRIVING',
          remainingSec: Math.min(240, durSec),
          totalSec: Math.min(240, durSec),
        },
        {
          id: `crash-pol-${this.bannerSeq++}`,
          incidentKind: 'ENCOMBREMENT_VOIE',
          kind: 'POLICE_INTERVENTION',
          s: contactS + 6,
          lateralX: latX - 3.2,
          label: 'Périmètre Police · Constatation',
          phase: 'RESPONDER_ARRIVING',
          remainingSec: Math.min(240, durSec),
          totalSec: Math.min(240, durSec),
        }
      );

      const crashMsg = `BOOM · Collision (${summary}) ! Les 2 rames sont endommagées — ${isPartial ? 'trafic interrompu partiellement' : 'trafic interrompu'} jusqu’à ${resumeClock}.`;
      this.pccMessage = {
        id: this.bannerSeq++,
        text: crashMsg,
        expiresAt: this.telemetry.simTimeSec + 12,
      };
      this.pushToast(crashMsg, 'CRITICAL');
      this.logPccDecision('RECOVERY', 'Collision détectée', crashMsg);
      this.triggerAnnouncement(
        `Attention voyageurs : suite à un choc entre deux rames, le trafic est ${isPartial ? 'partiellement' : 'totalement'} interrompu jusqu’aux environs de ${resumeClock} le temps de l’intervention des secours.`,
        'ALERT'
      );
    };

    let collisionTriggered = false;

    // 1. Joueur vs AheadTrams (Voie 1 / aiguilles) — barrière anti-traversée systématique + choc
    for (let i = 0; i < this.aheadTrams.length; i++) {
      const a = this.aheadTrams[i];
      if (a.turnaroundPhase === 'TO_DEPOT' || a.turnaroundPhase === 'FROM_DEPOT') continue;
      const aMinS = a.s - TRAM_LENGTH_M;
      const aMaxS = a.s;
      const overlapS = Math.min(playerMaxS, aMaxS) - Math.max(playerMinS, aMinS);
      if (overlapS <= 0.005) continue;
      const aMidX = ((a.lateralX ?? 0) + (a.tailLateralX ?? 0)) * 0.5;
      if (Math.abs(playerMidX - aMidX) >= 1.75) continue;

      const playerMidS = (playerMinS + playerMaxS) * 0.5;
      const aMidS = (aMinS + aMaxS) * 0.5;
      const playerOnNegSide = playerMidS <= aMidS;
      const pEnd: 'POS_S' | 'NEG_S' = playerOnNegSide ? 'POS_S' : 'NEG_S';
      const aEnd: 'POS_S' | 'NEG_S' = playerOnNegSide ? 'NEG_S' : 'POS_S';
      const contactS = playerOnNegSide ? aMinS : playerMinS;
      const combinedSpeed = Math.abs(this.tram.speedMs) + Math.abs(a.speedMs);
      const isFreshHit =
        !collisionTriggered &&
        this.collisionCooldownSec <= 0 &&
        overlapS > 0.04 &&
        combinedSpeed > 0.6 &&
        !(this.tram.damaged && a.damaged);

      // Immobilisation physique au contact exact (zéro chevauchement / zéro traversée)
      if (playerOnNegSide) {
        if (playerMovingPosS || a.damaged || this.tram.speedMs >= a.speedMs) {
          shiftPlayerS(-overlapS);
        } else {
          a.s += overlapS;
        }
      } else {
        if (!a.damaged && (a.speedMs >= this.tram.speedMs || this.tram.damaged)) {
          a.s -= overlapS;
        } else {
          shiftPlayerS(overlapS);
        }
      }
      this.tram.speedMs = 0;
      this.tram.speedKmh = 0;
      this.tram.accelMs2 = 0;
      a.speedMs = 0;
      a.braking = true;

      if (isFreshHit) {
        collisionTriggered = true;
        triggerCollision(
          contactS,
          (playerMidX + aMidX) * 0.5,
          `Rame joueur / Rame #${a.id.replace('ahead-', '')}`,
          true,
          pEnd,
          a,
          aEnd
        );
      }
    }

    // 2. Joueur vs OppositeTrams
    for (let i = 0; i < this.oppositeTrams.length; i++) {
      const o = this.oppositeTrams[i];
      if (o.turnaroundPhase === 'TO_DEPOT' || o.turnaroundPhase === 'FROM_DEPOT') continue;
      const oMinS = o.s;
      const oMaxS = o.s + TRAM_LENGTH_M;
      const overlapS = Math.min(playerMaxS, oMaxS) - Math.max(playerMinS, oMinS);
      if (overlapS <= 0.005) continue;
      const oMidX = ((o.lateralX ?? -3.6) + (o.tailLateralX ?? -3.6)) * 0.5;
      if (Math.abs(playerMidX - oMidX) >= 1.75) continue;

      const playerMidS = (playerMinS + playerMaxS) * 0.5;
      const oMidS = (oMinS + oMaxS) * 0.5;
      const playerOnNegSide = playerMidS <= oMidS;
      const pEnd: 'POS_S' | 'NEG_S' = playerOnNegSide ? 'POS_S' : 'NEG_S';
      const oEnd: 'POS_S' | 'NEG_S' = playerOnNegSide ? 'NEG_S' : 'POS_S';
      const contactS = playerOnNegSide ? oMinS : oMaxS;
      const combinedSpeed = Math.abs(this.tram.speedMs) + Math.abs(o.speedMs);
      const isFreshHit =
        !collisionTriggered &&
        this.collisionCooldownSec <= 0 &&
        overlapS > 0.04 &&
        combinedSpeed > 0.6 &&
        !(this.tram.damaged && o.damaged);

      if (playerOnNegSide) {
        if (!this.tram.damaged && (playerMovingPosS || o.damaged || this.tram.speedMs >= o.speedMs)) {
          shiftPlayerS(-overlapS);
        } else {
          o.s += overlapS;
        }
      } else {
        if (!this.tram.damaged && (!playerMovingPosS || o.damaged || this.tram.speedMs >= o.speedMs)) {
          shiftPlayerS(overlapS);
        } else {
          o.s -= overlapS;
        }
      }
      this.tram.speedMs = 0;
      this.tram.speedKmh = 0;
      this.tram.accelMs2 = 0;
      o.speedMs = 0;
      o.braking = true;

      if (isFreshHit) {
        collisionTriggered = true;
        triggerCollision(
          contactS,
          (playerMidX + oMidX) * 0.5,
          `Rame joueur / Rame #${o.id.replace('opp-', '')}`,
          true,
          pEnd,
          undefined,
          undefined,
          undefined,
          undefined,
          o,
          oEnd
        );
      }
    }

    // 3. AI Ahead vs Opposite (aiguillages / tiroirs / contre-sens)
    for (let i = 0; i < this.aheadTrams.length; i++) {
      const a = this.aheadTrams[i];
      if (a.turnaroundPhase === 'TO_DEPOT' || a.turnaroundPhase === 'FROM_DEPOT') continue;
      const aMidX = ((a.lateralX ?? 0) + (a.tailLateralX ?? 0)) * 0.5;
      for (let j = 0; j < this.oppositeTrams.length; j++) {
        const o = this.oppositeTrams[j];
        if (o.turnaroundPhase === 'TO_DEPOT' || o.turnaroundPhase === 'FROM_DEPOT') continue;
        const aMinS = a.s - TRAM_LENGTH_M;
        const aMaxS = a.s;
        const oMinS = o.s;
        const oMaxS = o.s + TRAM_LENGTH_M;
        const overlapS = Math.min(aMaxS, oMaxS) - Math.max(aMinS, oMinS);
        if (overlapS <= 0.005) continue;
        const oMidX = ((o.lateralX ?? -3.6) + (o.tailLateralX ?? -3.6)) * 0.5;
        if (Math.abs(aMidX - oMidX) >= 1.75) continue;

        const aOnNegSide = (aMinS + aMaxS) * 0.5 <= (oMinS + oMaxS) * 0.5;
        const aEnd: 'POS_S' | 'NEG_S' = aOnNegSide ? 'POS_S' : 'NEG_S';
        const oEnd: 'POS_S' | 'NEG_S' = aOnNegSide ? 'NEG_S' : 'POS_S';
        const contactS = aOnNegSide ? oMinS : aMinS;
        const combinedSpeed = Math.abs(a.speedMs) + Math.abs(o.speedMs);
        const isFreshHit =
          !collisionTriggered &&
          this.collisionCooldownSec <= 0 &&
          overlapS > 0.04 &&
          combinedSpeed > 0.6 &&
          !(a.damaged && o.damaged);

        if (aOnNegSide) {
          if (!a.damaged && (a.speedMs >= o.speedMs || o.damaged)) {
            a.s -= overlapS;
          } else {
            o.s += overlapS;
          }
        } else {
          if (!o.damaged && (o.speedMs >= a.speedMs || a.damaged)) {
            o.s -= overlapS;
          } else {
            a.s += overlapS;
          }
        }
        a.speedMs = 0;
        a.braking = true;
        o.speedMs = 0;
        o.braking = true;

        if (isFreshHit) {
          collisionTriggered = true;
          triggerCollision(
            contactS,
            (aMidX + oMidX) * 0.5,
            `Rame #${a.id.replace('ahead-', '')} / Rame #${o.id.replace('opp-', '')}`,
            false,
            undefined,
            a,
            aEnd,
            undefined,
            undefined,
            o,
            oEnd
          );
        }
      }
    }

    // 4. AI Ahead vs Ahead (rattrapage sur Voie 1 : +s)
    for (let i = 0; i < this.aheadTrams.length; i++) {
      const a = this.aheadTrams[i];
      if (a.turnaroundPhase === 'TO_DEPOT' || a.turnaroundPhase === 'FROM_DEPOT') continue;
      const aMidX = ((a.lateralX ?? 0) + (a.tailLateralX ?? 0)) * 0.5;
      for (let j = i + 1; j < this.aheadTrams.length; j++) {
        const b = this.aheadTrams[j];
        if (b.turnaroundPhase === 'TO_DEPOT' || b.turnaroundPhase === 'FROM_DEPOT') continue;
        const aMinS = a.s - TRAM_LENGTH_M;
        const aMaxS = a.s;
        const bMinS = b.s - TRAM_LENGTH_M;
        const bMaxS = b.s;
        const overlapS = Math.min(aMaxS, bMaxS) - Math.max(aMinS, bMinS);
        if (overlapS <= 0.005) continue;
        const bMidX = ((b.lateralX ?? 0) + (b.tailLateralX ?? 0)) * 0.5;
        if (Math.abs(aMidX - bMidX) >= 1.75) continue;

        const aIsRear = aMaxS <= bMaxS;
        const rear = aIsRear ? a : b;
        const front = aIsRear ? b : a;
        const contactS = front.s - TRAM_LENGTH_M;
        const combinedSpeed = Math.abs(a.speedMs) + Math.abs(b.speedMs);
        const isFreshHit =
          !collisionTriggered &&
          this.collisionCooldownSec <= 0 &&
          overlapS > 0.04 &&
          combinedSpeed > 0.6 &&
          !(a.damaged && b.damaged);

        // Immobilisation immédiate du tram arrière au contact exact du pare-chocs du tram avant
        rear.s = front.s - TRAM_LENGTH_M;
        rear.speedMs = 0;
        rear.braking = true;
        front.speedMs = 0;
        front.braking = true;

        if (isFreshHit) {
          collisionTriggered = true;
          triggerCollision(
            contactS,
            (aMidX + bMidX) * 0.5,
            `Rame #${rear.id.replace('ahead-', '')} / Rame #${front.id.replace('ahead-', '')}`,
            false,
            undefined,
            rear,
            'POS_S',
            front,
            'NEG_S'
          );
        }
      }
    }

    // 5. AI Opposite vs Opposite (rattrapage sur Voie 2 : -s)
    for (let i = 0; i < this.oppositeTrams.length; i++) {
      const a = this.oppositeTrams[i];
      if (a.turnaroundPhase === 'TO_DEPOT' || a.turnaroundPhase === 'FROM_DEPOT') continue;
      const aMidX = ((a.lateralX ?? -3.6) + (a.tailLateralX ?? -3.6)) * 0.5;
      for (let j = i + 1; j < this.oppositeTrams.length; j++) {
        const b = this.oppositeTrams[j];
        if (b.turnaroundPhase === 'TO_DEPOT' || b.turnaroundPhase === 'FROM_DEPOT') continue;
        const aMinS = a.s;
        const aMaxS = a.s + TRAM_LENGTH_M;
        const bMinS = b.s;
        const bMaxS = b.s + TRAM_LENGTH_M;
        const overlapS = Math.min(aMaxS, bMaxS) - Math.max(aMinS, bMinS);
        if (overlapS <= 0.005) continue;
        const bMidX = ((b.lateralX ?? -3.6) + (b.tailLateralX ?? -3.6)) * 0.5;
        if (Math.abs(aMidX - bMidX) >= 1.75) continue;

        // Sur Voie 2 (-s), la rame arrière est celle avec le s le plus grand (son nez a.s heurte b.s + TRAM_LENGTH_M)
        const aIsRear = aMinS >= bMinS;
        const rear = aIsRear ? a : b;
        const front = aIsRear ? b : a;
        const contactS = front.s + TRAM_LENGTH_M;
        const combinedSpeed = Math.abs(a.speedMs) + Math.abs(b.speedMs);
        const isFreshHit =
          !collisionTriggered &&
          this.collisionCooldownSec <= 0 &&
          overlapS > 0.04 &&
          combinedSpeed > 0.6 &&
          !(a.damaged && b.damaged);

        rear.s = front.s + TRAM_LENGTH_M;
        rear.speedMs = 0;
        rear.braking = true;
        front.speedMs = 0;
        front.braking = true;

        if (isFreshHit) {
          collisionTriggered = true;
          triggerCollision(
            contactS,
            (aMidX + bMidX) * 0.5,
            `Rame #${rear.id.replace('opp-', '')} / Rame #${front.id.replace('opp-', '')}`,
            false,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            rear,
            'NEG_S',
            front,
            'POS_S'
          );
        }
      }
    }
  }

  private updateWalkingListenerPassingWhoosh() {
    if (this.tram.controlMode !== 'WALKING' || this.sandbox.timeScale > 4) return;
    const listener = this.getAudioListenerPosition();
    const saloonMult = this.walk.insideTram ? 0.62 : 1.0;

    const checkWhooshTram = (
      id: string,
      frontS: number,
      rearS: number,
      centerX: number,
      speedMs: number
    ) => {
      if (listener.insideTramId === id) return;
      const minS = Math.min(frontS, rearS);
      const maxS = Math.max(frontS, rearS);
      const clampedS = Math.max(minS, Math.min(maxS, listener.s));
      const dLong = Math.abs(clampedS - listener.s);
      const dLat = Math.abs(centerX - listener.x);
      const dist = Math.hypot(dLong, dLat);
      if (dist < 11 && dLat > 1.4 && dLat < 7.5 && !this.passedListenerWhooshIds.has(id)) {
        const speedKmh = speedMs * 3.6;
        if (speedKmh > 22) {
          this.passedListenerWhooshIds.add(id);
          const scale = Math.max(0.15, Math.min(1, 1 - dLat / 9.5)) * saloonMult;
          const whooshAudio = this.getTramSpatialAudio(frontS, rearS, centerX, 24);
          audioEngine.playPassingTramWhoosh(speedKmh, scale, whooshAudio.pan);
        }
      } else if (dist > 45 && this.passedListenerWhooshIds.has(id)) {
        this.passedListenerWhooshIds.delete(id);
      }
    };

    const cabPos = this.getCabWorldPositions();
    checkWhooshTram(
      'PLAYER',
      cabPos.cabAS,
      cabPos.cabBS,
      (cabPos.cabAX + cabPos.cabBX) * 0.5,
      this.tram.speedMs
    );
    for (let i = 0; i < this.aheadTrams.length; i++) {
      const a = this.aheadTrams[i];
      if (Math.abs(a.s - listener.s) > 95) continue;
      checkWhooshTram(a.id, a.s, a.s - TRAM_LENGTH_M, a.lateralX ?? 0, a.speedMs);
    }
    for (let i = 0; i < this.oppositeTrams.length; i++) {
      const o = this.oppositeTrams[i];
      if (Math.abs(o.s - listener.s) > 95) continue;
      checkWhooshTram(o.id, o.s + TRAM_LENGTH_M, o.s, o.lateralX ?? -3.6, o.speedMs);
    }
  }

  private updatePlayerTramAutopilot(dt: number) {
    if (!this.tram.powered) {
      this.tram.powered = true;
      this.tram.headlights = true;
    }
    if (this.tram.isEmergencyBrake && this.tram.speedKmh < 0.5) {
      this.tram.isEmergencyBrake = false;
      this.tram.emergencyReason = null;
    }
    if (this.tram.doorManualFixNeeded) {
      this.tram.doorManualFixNeeded = false;
      this.tram.doorManualPhase = 'NONE';
      this.tram.blockedDoorIndex = null;
      this.tram.blockedDoorSide = null;
      this.tram.doorForceCloseNeeded = false;
    }
    if (this.tram.passengerAlarmActive && this.tram.speedKmh < 1.0) {
      this.tram.passengerAlarmActive = false;
    }
    this.resetVacma(false);

    // Réponse autonome du conducteur IA en cas d'appel radio PCC sur la rame joueur
    if (this.activeRadioIncident) {
      this.aiRadioDecisionTimer += dt;
      if (this.aiRadioDecisionTimer >= 3.2) {
        this.aiRadioDecisionTimer = 0;
        const opts = this.activeRadioIncident.options;
        const chosen =
          opts.find((o) => o.id === 'ordre-ecrit' || o.id === 'marche-vue-gong' || o.id === 'rearmement' || o.id === 'appel-medecin' || o.id === 'controle-cameras') ??
          opts[1] ??
          opts[0];
        if (chosen) {
          this.resolveRadioIncident(chosen.id);
        }
      }
    } else {
      this.aiRadioDecisionTimer = 0;
    }

    // Dégagement autonome porte bloquée si pas d'intervention manuelle obligatoire
    if (this.tram.blockedDoorIndex !== null && !this.tram.doorManualFixNeeded) {
      this.aiDriverDwellTimer -= dt;
      if (this.aiDriverDwellTimer <= 0) {
        this.ringGong();
        this.aiDriverDwellTimer = 3.5;
      }
    }

    const isCabA = this.tram.activeCab === 'A';
    const termS = this.getActiveTerminusS();
    const activeTermSt = this.getActiveTerminusStation();
    const origSt = this.stations[0];
    const personalTpSt = this.playerShortTurnStationId
      ? this.stationById.get(this.playerShortTurnStationId) ?? null
      : null;

    const playerInterruptedHere = this.isTrafficInterruptedAt(this.tram.s);
    const atPlatEarly = this.findPlatformAtTram();
    if (this.pccRegulation.holdUntilNotice) {
      this.tram.throttleCommand = -0.55;
      this.tram.notch = -2;
      return;
    }
    if (playerInterruptedHere) {
      if (
        (atPlatEarly && this.tram.speedKmh < 1.8) ||
        this.tram.doorState !== 'CLOSED' ||
        (this.tram.terminusPhase !== 'NONE' && this.tram.terminusPhase !== 'RETURN_READY')
      ) {
        this.tram.throttleCommand = -0.55;
        this.tram.notch = -2;
        if (atPlatEarly && this.tram.speedKmh < 1.2 && this.tram.doorState === 'CLOSED') {
          this.toggleDoors(this.getPlatformSideForActiveCab(atPlatEarly), true);
        }
        return;
      }
    }

    // 0. Sortie initiale du dépôt d'Orly (05h00, Cab A en s < -155)
    if (this.tram.terminusPhase === 'FROM_DEPOT') {
      if (this.tram.doorState !== 'CLOSED' || !this.tram.doorsLocked) {
        this.tram.throttleCommand = 0;
        this.tram.notch = 0;
        if (this.tram.doorState === 'CLOSED') {
          this.lockDoors();
        } else if (this.tram.doorState === 'CLOSING') {
          this.pendingLockOnClose = true;
          this.tram.authorizedSide = null;
        } else {
          this.tram.authorizedSide = null;
          this.beginSideClosing('BOTH', true, false);
        }
        return;
      }
      const depDist = Math.max(0, 0 - this.tram.s);
      if (depDist <= 1.2) {
        this.tram.speedMs = 0;
        this.tram.speedKmh = 0;
        this.tram.throttleCommand = 0;
        this.tram.notch = 0;
      } else {
        const req = Math.sqrt(2 * 0.9 * depDist);
        if (this.tram.speedMs > Math.min(5.2, req)) {
          this.tram.throttleCommand = -0.45;
          this.tram.notch = -2;
        } else {
          this.tram.throttleCommand = 0.35;
          this.tram.notch = 1;
        }
      }
      return;
    }

    // 1. Manœuvre vers l'un des 2 tiroirs parallèles (Branche 1 ou Branche 2 en dérivation Y)
    if (this.tram.terminusPhase === 'SHUNT_TO_TIROIR') {
      if (this.tram.doorState !== 'CLOSED' || !this.tram.doorsLocked) {
        this.tram.throttleCommand = 0;
        this.tram.notch = 0;
        if (this.tram.doorState === 'CLOSED') {
          this.lockDoors();
        } else if (this.tram.doorState === 'CLOSING') {
          this.pendingLockOnClose = true;
          this.tram.authorizedSide = null;
        } else {
          this.tram.authorizedSide = null;
          this.beginSideClosing('BOTH', true, false);
        }
        return;
      }
      const tiroirEntryBlocked = isCabA
        ? this.tram.s <= termS + 11 && !this.isTerminusTiroirEntryOpen(termS, 'PLAYER')
        : this.tram.s >= -57 && !this.isOriginTiroirEntryOpen('PLAYER');
      const desiredTiroirS = isCabA ? termS + 148 : -200;
      const tiroirDist = isCabA ? desiredTiroirS - this.tram.s : this.tram.s - desiredTiroirS;
      const stopTargetDist = tiroirEntryBlocked
        ? Math.max(0, isCabA ? termS + 5 - this.tram.s : this.tram.s - -52)
        : Math.max(0, tiroirDist);
      if (stopTargetDist <= 1.2) {
        this.tram.speedMs = 0;
        this.tram.speedKmh = 0;
        this.tram.throttleCommand = 0;
        this.tram.notch = 0;
      } else {
        const req = Math.sqrt(2 * 0.9 * stopTargetDist);
        if (this.tram.speedMs > Math.min(5.2, req)) {
          this.tram.throttleCommand = -0.45;
          this.tram.notch = -2;
        } else {
          this.tram.throttleCommand = 0.35;
          this.tram.notch = 1;
        }
      }
      return;
    }

    // 2. Attente en tiroir parallèle -> changement de cabine autonome (sauf si verrouillé Dépôt d'Orly)
    if (this.tram.terminusPhase === 'IN_TIROIR') {
      this.tram.speedMs = 0;
      this.tram.speedKmh = 0;
      this.tram.throttleCommand = 0;
      this.tram.notch = 0;
      if (this.playerLockedToOrlyDepot || (this.playerRoutedToOrlyDepot && !this.isSingleTrack && ((this.direction === 'SOUTHBOUND' && isCabA) || (this.direction === 'NORTHBOUND' && !isCabA)))) {
        this.evacuatedEmptyRun = true;
        this.tram.returnDepartureSimSec = null;
        this.tram.departureCountdownSec = null;
        this.tram.departureAuthorized = false;
        this.tram.terminusPhase = 'TO_DEPOT';
        return;
      }
      this.aiDriverDwellTimer = Math.max(0, this.aiDriverDwellTimer - dt);
      const branch = this.tram.tiroirBranch ?? 1;
      const shuntClear = isCabA
        ? this.isTerminusTiroirBranchExitOpen(this.getLineTerminusS(), branch, 'PLAYER')
        : this.isOriginTiroirBranchExitOpen(branch, 'PLAYER');
      if (this.aiDriverDwellTimer <= 0 && shuntClear) {
        this.applyCabSwitchGeometryAndSchedule(isCabA ? 'B' : 'A', true);
        this.aiDriverDwellTimer = 6.0;
      }
      return;
    }

    // 2b. Rentrée directe au dépôt d'Orly en pilote automatique
    if (this.tram.terminusPhase === 'TO_DEPOT') {
      if (this.tram.doorState !== 'CLOSED' || !this.tram.doorsLocked) {
        this.tram.throttleCommand = 0;
        this.tram.notch = 0;
        if (this.tram.doorState === 'CLOSED') {
          this.lockDoors();
        } else if (this.tram.doorState === 'CLOSING') {
          this.pendingLockOnClose = true;
          this.tram.authorizedSide = null;
        } else {
          this.tram.authorizedSide = null;
          this.beginSideClosing('BOTH', true, false);
        }
        return;
      }
      const depotStopS = this.direction === 'SOUTHBOUND' ? this.routeLengthM + 485 : -535;
      const depotDist = isCabA ? depotStopS - this.tram.s : this.tram.s - depotStopS;
      const sigBlocked =
        this.orlyDepotSignal !== null &&
        this.orlyDepotSignal.aspect === 'CLOSED' &&
        (isCabA ? this.tram.s < this.routeLengthM + 168 : this.tram.s > -220);
      if (sigBlocked || depotDist <= 1.2) {
        this.tram.speedMs = 0;
        this.tram.speedKmh = 0;
        this.tram.throttleCommand = 0;
        this.tram.notch = 0;
      } else {
        const req = Math.sqrt(2 * 0.85 * Math.max(0, depotDist));
        if (this.tram.speedMs > Math.min(5.6, req)) {
          this.tram.throttleCommand = -0.45;
          this.tram.notch = -2;
        } else {
          this.tram.throttleCommand = 0.35;
          this.tram.notch = 1;
        }
      }
      return;
    }

    // 3. Reprise du quai de départ après tiroir (Cab B: -s vers termS - 45, Cab A: +s vers 0)
    if (this.tram.terminusPhase === 'SHUNT_TO_DEPARTURE') {
      if (this.tram.doorState !== 'CLOSED' || !this.tram.doorsLocked) {
        this.tram.throttleCommand = 0;
        this.tram.notch = 0;
        if (this.tram.doorState === 'CLOSED') {
          this.lockDoors();
        } else if (this.tram.doorState === 'CLOSING') {
          this.pendingLockOnClose = true;
          this.tram.authorizedSide = null;
        } else {
          this.tram.authorizedSide = null;
          this.beginSideClosing('BOTH', true, false);
        }
        return;
      }
      const branch = this.tram.tiroirBranch ?? 1;
      const alreadyPassedExitSignal = isCabA
        ? this.tram.s > -144
        : this.tram.s < this.getLineTerminusS() + 90;
      this.tram.tiroirShuntOpen =
        alreadyPassedExitSignal ||
        (isCabA
          ? this.isOriginTiroirBranchExitOpen(branch, 'PLAYER')
          : this.isTerminusTiroirBranchExitOpen(this.getLineTerminusS(), branch, 'PLAYER'));
      const depStopS = isCabA ? 0 : this.getLineTerminusS() - 45;
      const depDist = isCabA ? depStopS - this.tram.s : this.tram.s - depStopS;
      if (!this.tram.tiroirShuntOpen || depDist <= 1.2) {
        this.tram.speedMs = 0;
        this.tram.speedKmh = 0;
        this.tram.throttleCommand = 0;
        this.tram.notch = 0;
      } else {
        const req = Math.sqrt(2 * 0.9 * depDist);
        if (this.tram.speedMs > Math.min(5.0, req)) {
          this.tram.throttleCommand = -0.45;
          this.tram.notch = -2;
        } else {
          this.tram.throttleCommand = 0.35;
          this.tram.notch = 1;
        }
      }
      return;
    }

    // 4. Fin de dépose à quai d'arrivée (terminus provisoire sans tiroir ou diagonal) -> ouverture/dépose/fermeture normale puis rebroussement
    if (this.tram.terminusPhase === 'AT_ARRIVAL_PLATFORM') {
      this.tram.speedMs = 0;
      this.tram.speedKmh = 0;
      this.tram.throttleCommand = 0;
      this.tram.notch = 0;
      const arrPlat = this.findPlatformAtTram();
      if (this.tram.passengerCount > 0) {
        this.activeStopAlightLeft = Math.max(this.activeStopAlightLeft, this.tram.passengerCount);
      }
      if (this.tram.doorState === 'CLOSED' && this.tram.passengerCount > 0 && arrPlat) {
        this.toggleDoors(this.getPlatformSideForActiveCab(arrPlat), true);
        this.aiDriverDwellTimer = 4.5;
        return;
      }
      this.aiDriverDwellTimer = Math.max(0, this.aiDriverDwellTimer - dt);
      if (
        (this.tram.doorState === 'OPEN' || this.tram.doorState === 'OPENING') &&
        this.tram.passengerCount === 0 &&
        this.aiDriverDwellTimer <= 0
      ) {
        if (arrPlat) {
          this.toggleDoors(this.getPlatformSideForActiveCab(arrPlat), true);
        } else {
          this.tram.authorizedSide = null;
          this.beginSideClosing('BOTH', true, false);
        }
        return;
      }
      if (this.tram.doorState === 'CLOSING') {
        this.pendingLockOnClose = true;
        this.tram.authorizedSide = null;
        return;
      }
      if (this.tram.doorState === 'CLOSED') {
        if (!this.tram.doorsLocked) {
          this.lockDoors();
          return;
        }
        if (this.tram.passengerCount === 0) {
          const targetOther = isCabA ? 'B' : 'A';
          this.applyCabSwitchGeometryAndSchedule(targetOther, true);
          this.aiDriverDwellTimer = 7.0;
          return;
        }
      }
      return;
    }

    // 5. Quai de départ (terminus ou TP) : ouverture, régulation SAEIV, fermeture normale + verrouillage puis départ
    if (this.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM') {
      this.tram.speedMs = 0;
      this.tram.speedKmh = 0;
      this.tram.throttleCommand = 0;
      this.tram.notch = 0;

      if (
        isCabA &&
        ((this.tram.onDepartureTrack && this.tram.s >= termS - 65) ||
          (personalTpSt && Math.abs(this.tram.s - personalTpSt.s) <= 22))
      ) {
        const platHere = this.findPlatformAtTram();
        if (this.tram.passengerCount > 0) {
          this.activeStopAlightLeft = Math.max(this.activeStopAlightLeft, this.tram.passengerCount);
        }
        if (this.tram.doorState === 'CLOSED' && platHere) {
          this.toggleDoors(this.getPlatformSideForActiveCab(platHere), true);
          this.aiDriverDwellTimer = 5.5;
          return;
        }
        if (this.tram.doorState === 'OPENING' || this.tram.doorState === 'OPEN') {
          this.applyCabSwitchGeometryAndSchedule('B', true);
          this.aiDriverDwellTimer = this.playerPaceMode === 'CATCHUP' ? 5.0 : 7.0;
          return;
        }
        if (this.tram.doorState === 'CLOSING') {
          this.pendingLockOnClose = true;
          this.tram.authorizedSide = null;
          return;
        }
        return;
      }

      if (
        !isCabA &&
        ((personalTpSt && Math.abs(this.tram.s - (personalTpSt.s - 45)) <= 22) ||
          (this.tram.onDepartureTrack && this.tram.s <= 15))
      ) {
        const platHere = this.findPlatformAtTram();
        if (this.tram.passengerCount > 0) {
          this.activeStopAlightLeft = Math.max(this.activeStopAlightLeft, this.tram.passengerCount);
        }
        if (this.tram.doorState === 'CLOSED' && platHere) {
          this.toggleDoors(this.getPlatformSideForActiveCab(platHere), true);
          this.aiDriverDwellTimer = 5.5;
          return;
        }
        if (this.tram.doorState === 'OPENING' || this.tram.doorState === 'OPEN') {
          this.applyCabSwitchGeometryAndSchedule('A', true);
          this.aiDriverDwellTimer = this.playerPaceMode === 'CATCHUP' ? 5.0 : 7.0;
          return;
        }
        if (this.tram.doorState === 'CLOSING') {
          this.pendingLockOnClose = true;
          this.tram.authorizedSide = null;
          return;
        }
        return;
      }

      const depPlat = this.findPlatformAtTram();
      const awayFromDeparturePlat =
        !depPlat &&
        ((isCabA && this.tram.s > 16 && this.tram.s < termS - 70) ||
          (!isCabA && this.tram.s < termS - 62 && this.tram.s > 16));
      if (awayFromDeparturePlat) {
        this.tram.onDepartureTrack = false;
        this.tram.terminusPhase = isCabA ? 'NONE' : 'RETURN_READY';
        this.tram.returnDepartureSimSec = null;
        this.tram.departureCountdownSec = null;
      } else {
        if (this.tram.returnDepartureSimSec === null) {
          this.tram.returnDepartureSimSec = this.telemetry.simTimeSec;
        }
        const remDepSec = this.tram.returnDepartureSimSec - this.telemetry.simTimeSec;
        this.aiDriverDwellTimer = Math.max(0, this.aiDriverDwellTimer - dt);
        if (this.activeStopAlightLeft > 0) {
          this.aiDriverDwellTimer = Math.max(
            this.aiDriverDwellTimer,
            this.playerPaceMode === 'CATCHUP' ? 2.4 : 3.2
          );
        }

        if (this.tram.doorState === 'CLOSING') {
          this.pendingLockOnClose = true;
          this.tram.authorizedSide = null;
          return;
        }

        if (this.tram.doorState === 'CLOSED' && !this.tram.doorsLocked) {
          this.lockDoors();
          return;
        }

        if (
          this.tram.doorState === 'CLOSED' &&
          !this.tram.departureAuthorized &&
          remDepSec > 3.5 &&
          depPlat
        ) {
          this.toggleDoors(this.getPlatformSideForActiveCab(depPlat), true);
          this.aiDriverDwellTimer = this.playerPaceMode === 'CATCHUP' ? 4.5 : 7.0;
          return;
        }

        if (
          this.tram.doorState === 'OPEN' &&
          this.activeStopAlightLeft <= 0 &&
          this.aiDriverDwellTimer <= 0 &&
          (remDepSec <= 3.0 || this.tram.departureAuthorized || remDepSec <= 0.5)
        ) {
          if (depPlat) {
            this.toggleDoors(this.getPlatformSideForActiveCab(depPlat), true);
          } else {
            this.tram.authorizedSide = null;
            this.beginSideClosing('BOTH', true, false);
          }
          return;
        }

        if (
          this.tram.doorState === 'CLOSED' &&
          this.tram.doorsLocked &&
          (this.tram.departureAuthorized || remDepSec <= 1.5)
        ) {
          this.tram.departureAuthorized = true;
          this.tram.departureCountdownSec = 0;
          if (isCabA && this.stations[0]) {
            this.stations[0].served = true;
            this.stations[0].actualDepartureSec = this.telemetry.simTimeSec;
            this.nextStationIndex = Math.min(this.stations.length - 1, 1);
            this.lastTrack1DepartSimSec = this.telemetry.simTimeSec;
            this.tram.terminusPhase = 'NONE';
          } else {
            if (depPlat) {
              this.returnServedIds.add(depPlat.id);
              depPlat.lastServedOppSimSec = this.telemetry.simTimeSec;
            } else if (this.tram.s >= termS - 65) {
              this.returnServedIds.add(activeTermSt.id);
              activeTermSt.lastServedOppSimSec = this.telemetry.simTimeSec;
            }
            this.lastTrack2DepartSimSec = this.telemetry.simTimeSec;
            this.tram.terminusPhase = 'RETURN_READY';
          }
        } else {
          return;
        }
      }
    }

    const atPlat = this.findPlatformAtTram();
    if (atPlat && (this.tram.doorState !== 'CLOSED' || !this.tram.doorsLocked)) {
      this.tram.throttleCommand = 0;
      this.tram.notch = 0;
      this.aiDriverDwellTimer = Math.max(0, this.aiDriverDwellTimer - dt);
      const isTermPlat = isCabA
        ? atPlat.id === activeTermSt.id && this.tram.passengerCount > 0
        : (atPlat.id === origSt.id || atPlat.id === personalTpSt?.id) && this.tram.passengerCount > 0;
      if (isTermPlat) {
        this.activeStopAlightLeft = Math.max(this.activeStopAlightLeft, this.tram.passengerCount);
      }
      if (
        (this.tram.doorState === 'OPEN' || this.tram.doorState === 'OPENING') &&
        this.aiDriverDwellTimer <= 0 &&
        !isTermPlat
      ) {
        this.toggleDoors(this.getPlatformSideForActiveCab(atPlat), true);
      } else if (this.tram.doorState === 'CLOSING') {
        this.pendingLockOnClose = true;
        this.tram.authorizedSide = null;
      } else if (this.tram.doorState === 'CLOSED' && !this.tram.doorsLocked) {
        this.lockDoors();
      }
      return;
    }
    if (!atPlat && (this.tram.doorState !== 'CLOSED' || !this.tram.doorsLocked)) {
      this.tram.throttleCommand = 0;
      this.tram.notch = 0;
      if (this.tram.doorState === 'CLOSED') {
        this.lockDoors();
      } else if (this.tram.doorState === 'CLOSING') {
        this.pendingLockOnClose = true;
        this.tram.authorizedSide = null;
      } else if (this.tram.blockedDoorIndex !== null || this.tram.doorForceCloseNeeded) {
        this.forceCloseDoors(true);
      } else {
        this.tram.authorizedSide = null;
        this.beginSideClosing('BOTH', true, false);
      }
      return;
    }

    // Prochaine station devant la rame joueur (Cab A sens +s, Cab B sens -s), en respectant Sauter arrêt & TP individuel
    // Ne jamais marquer une station comme desservie avant d'avoir quitté la zone de quai (±11.5 m)
    const tramLenAuto = this.getTramLengthM();
    let nextStopS: number | null = null;
    let nextStopSt: RouteStation | null = null;
    const closedPastTol = 11.5;
    if (isCabA) {
      for (const st of this.stations) {
        if (personalTpSt && st.s > personalTpSt.s + 2) break;
        if (st.s < this.tram.s - closedPastTol && st.id !== activeTermSt.id) {
          st.served = true;
          continue;
        }
        const isSkipped =
          ((this.playerSkipNextStop && this.playerSkipTargetStationId === st.id) ||
            this.closedStationIds.has(st.id)) &&
          st.id !== activeTermSt.id;
        if (
          st.order === 1 &&
          !st.served &&
          this.tram.terminusPhase === 'NONE' &&
          this.tram.departureAuthorized &&
          this.tram.s >= -10 &&
          this.tram.s <= 18
        ) {
          st.served = true;
          continue;
        }
        if (!st.served && !isSkipped && st.s >= this.tram.s - closedPastTol) {
          nextStopS = st.s;
          nextStopSt = st;
          break;
        }
      }
    } else {
      for (let i = this.stations.length - 1; i >= 0; i--) {
        const st = this.stations[i];
        const stopS = st.s - tramLenAuto;
        if (personalTpSt && st.s < personalTpSt.s - 2) break;
        const isFinalB = st.id === origSt.id || st.id === personalTpSt?.id;
        if (stopS > this.tram.s + closedPastTol && !isFinalB) {
          this.returnServedIds.add(st.id);
          continue;
        }
        if (
          this.tram.terminusPhase === 'RETURN_READY' &&
          st.id === activeTermSt.id &&
          this.tram.s >= termS - 65
        ) {
          continue;
        }
        const isSkipped =
          ((this.playerSkipNextStop && this.playerSkipTargetStationId === st.id) ||
            this.closedStationIds.has(st.id)) &&
          !isFinalB;
        if (!this.returnServedIds.has(st.id) && !isSkipped && stopS <= this.tram.s + closedPastTol) {
          nextStopS = stopS;
          nextStopSt = st;
          break;
        }
      }
    }

    if (playerInterruptedHere) {
      const intSt = this.findNearestStationAheadForInterruption(
        isCabA ? 1 : 2,
        this.tram.s,
        isCabA ? (personalTpSt ? personalTpSt.s : termS) : personalTpSt?.s
      );
      if (intSt) {
        nextStopSt = intSt;
        nextStopS = isCabA ? intSt.s : intSt.s - 45;
      }
    }

    // Feux R17, aiguillage terminus/origine, incidents ou véhicules en voie devant (Cab A et Cab B)
    let redStopS: number | null = null;
    let blockingFaultIx: IntersectionState | null = null;
    let blockingObstacleIxId: string | null = null;
    const playerDivertedToTermDep =
      isCabA && this.tram.onDepartureTrack && this.tram.s >= termS - 95;
    const playerDepartingTermB =
      !isCabA && this.tram.s >= termS - 65 && this.tram.s <= termS + 20;
    const diagOrigAnchorS =
      personalTpSt && personalTpSt.order > 1 && this.tram.s >= personalTpSt.s - 62
        ? personalTpSt.s
        : 0;
    const playerDivertedToOrigDep =
      !isCabA &&
      this.tram.onDepartureTrack &&
      this.tram.s <= diagOrigAnchorS + 68 &&
      this.tram.s >= diagOrigAnchorS - 62;

    const autoLookaheadM = 400;
    for (const ix of this.intersections) {
      if (isCabA) {
        const isTrack1TermRailSignal =
          (ix.kind === 'STATION_ENTRY' ||
            ix.kind === 'STATION_EXIT' ||
            ix.kind === 'SPACING_SWITCH') &&
          ix.s >= termS - 85 &&
          ix.s <= termS + 25;
        if (playerDivertedToTermDep && isTrack1TermRailSignal) continue;
        const lineS = ix.s - ix.widthM * 0.5 - 3.5;
        const distToLine = lineS - this.tram.s;
        if (distToLine < -0.5 || distToLine >= autoLookaheadM) continue;

        const hasFaultOverride = (ix.faultTimer ?? 0) > 0 && this.pccOverrideSignalId === ix.id;
        const carOnRails =
          ix.kind === 'INTERSECTION' &&
          ix.vehicles.some((v) => Math.abs(v.lateralPos) < 2.2 && (v.strandedOnRails || v.speedMs < 4.5));
        const discStop = ix.r17 === 'DISC' && (distToLine > 18 || this.tram.speedMs < 5.5);
        const obstacleBlocking =
          this.emergencyVehicleIxId === ix.id ||
          this.blockingCarIxId === ix.id ||
          this.openSignalStrandedIxId === ix.id;
        if (
          (ix.r17 === 'HORIZONTAL' && !hasFaultOverride) ||
          discStop ||
          carOnRails ||
          ((ix.faultTimer ?? 0) > 0 && !hasFaultOverride) ||
          obstacleBlocking
        ) {
          const cand = Math.max(this.tram.s, lineS);
          if (redStopS === null || cand < redStopS) {
            redStopS = cand;
            blockingFaultIx = (ix.faultTimer ?? 0) > 0 && !hasFaultOverride ? ix : null;
            blockingObstacleIxId =
              this.openSignalStrandedIxId === ix.id || this.blockingCarIxId === ix.id ? ix.id : null;
          }
        }
      } else {
        if (
          playerDepartingTermB &&
          ix.kind === 'STATION_EXIT' &&
          ix.stationId === activeTermSt.id
        ) {
          continue;
        }
        if (
          playerDivertedToOrigDep &&
          (ix.kind === 'STATION_EXIT' || ix.kind === 'STATION_ENTRY' || ix.kind === 'SPACING_SWITCH') &&
          ix.s >= diagOrigAnchorS - 55 &&
          ix.s <= diagOrigAnchorS + 30
        ) {
          continue;
        }
        const stopLineS = ix.s + ix.widthM * 0.5 + 3.5;
        const distToLine = this.tram.s - stopLineS;
        if (distToLine < -0.5 || distToLine >= autoLookaheadM) continue;

        const hasFaultOverride = (ix.faultTimer ?? 0) > 0 && this.pccOverrideSignalId === ix.id;
        const carOnRails =
          ix.kind === 'INTERSECTION' &&
          ix.vehicles.some(
            (v) =>
              v.lateralPos > -5.5 &&
              v.lateralPos < -1.7 &&
              (v.strandedOnRails || v.speedMs < 4.5)
          );
        const revAspect = ix.r17Rev ?? ix.r17;
        const discStop = revAspect === 'DISC' && (distToLine > 18 || this.tram.speedMs < 5.5);
        const obstacleBlocking =
          this.emergencyVehicleIxId === ix.id ||
          this.blockingCarIxId === ix.id ||
          this.openSignalStrandedIxId === ix.id;
        if (
          (revAspect === 'HORIZONTAL' && !hasFaultOverride) ||
          discStop ||
          carOnRails ||
          ((ix.faultTimer ?? 0) > 0 && !hasFaultOverride) ||
          obstacleBlocking
        ) {
          const cand = Math.min(this.tram.s, stopLineS);
          if (redStopS === null || cand > redStopS) {
            redStopS = cand;
            blockingFaultIx = (ix.faultTimer ?? 0) > 0 && !hasFaultOverride ? ix : null;
            blockingObstacleIxId =
              this.openSignalStrandedIxId === ix.id || this.blockingCarIxId === ix.id ? ix.id : null;
          }
        }
      }
    }

    if (isCabA && this.terminusSwitch && this.terminusSwitch.aspect === 'RED_HORIZONTAL') {
      const swDist = this.terminusSwitch.s - 3 - this.tram.s;
      if (swDist >= -0.5 && swDist < autoLookaheadM) {
        redStopS = Math.min(redStopS ?? Infinity, Math.max(this.tram.s, this.terminusSwitch.s - 3));
      }
    }
    if (!isCabA && this.originSwitch && this.originSwitch.aspect === 'RED_HORIZONTAL') {
      const swDist = this.tram.s - (this.originSwitch.s + 3);
      if (swDist >= -0.5 && swDist < autoLookaheadM) {
        redStopS = Math.max(redStopS ?? -Infinity, Math.min(this.tram.s, this.originSwitch.s + 3));
      }
    }

    for (const sc of this.visibleIncidents) {
      if (
        sc.kind === 'BLOCKING_VEHICLE' ||
        sc.kind === 'POLICE_INTERVENTION' ||
        sc.kind === 'SAMU_AMBULANCE'
      ) {
        if (isCabA && Math.abs(sc.lateralX) < 2.0) {
          const stopS = sc.s - 18;
          if (stopS >= this.tram.s - 0.5 && stopS - this.tram.s < autoLookaheadM) {
            redStopS = Math.min(redStopS ?? Infinity, Math.max(this.tram.s, stopS));
          }
        } else if (!isCabA && sc.lateralX < -1.2 && sc.lateralX > -6.0) {
          const stopS = sc.s + 18;
          if (stopS <= this.tram.s + 0.5 && this.tram.s - stopS < autoLookaheadM) {
            redStopS = Math.max(redStopS ?? -Infinity, Math.min(this.tram.s, stopS));
          }
        }
      }
    }

    if (isCabA) {
      for (const a of this.aheadTrams) {
        if (
          Math.abs((a.lateralX ?? 0) - this.tram.lateralX) < 1.8 &&
          a.s > this.tram.s &&
          a.s - this.tram.s < autoLookaheadM
        ) {
          redStopS = Math.min(redStopS ?? Infinity, Math.max(this.tram.s, a.s - TRAM_LENGTH_M - 18));
        }
      }
    } else {
      for (const o of this.oppositeTrams) {
        if (
          Math.abs((o.lateralX ?? -3.6) - this.tram.lateralX) < 1.8 &&
          o.s < this.tram.s &&
          this.tram.s - o.s < autoLookaheadM
        ) {
          redStopS = Math.max(redStopS ?? -Infinity, Math.min(this.tram.s, o.s + TRAM_LENGTH_M + 18));
        }
      }
    }

    if (playerInterruptedHere && nextStopSt && nextStopS !== null) {
      const intTrack: 1 | 2 = isCabA ? 1 : 2;
      const intOccupied =
        intTrack === 1
          ? this.isTrack1StationPlatformOccupied(nextStopSt, 'PLAYER')
          : this.isTrack2StationPlatformOccupied(nextStopSt, 'PLAYER');
      if (intOccupied) {
        const entryStop = this.getInterruptionStationEntryStopS(intTrack, nextStopSt);
        if (isCabA && entryStop >= this.tram.s - 1.5) {
          redStopS = Math.min(redStopS ?? Infinity, Math.max(this.tram.s, entryStop));
        } else if (!isCabA && entryStop <= this.tram.s + 1.5) {
          redStopS = Math.max(redStopS ?? -Infinity, Math.min(this.tram.s, entryStop));
        }
      }
      const hazStop = this.getInterruptionTrackHazardStopS(intTrack, this.tram.s, nextStopS, 'PLAYER');
      if (hazStop !== null) {
        redStopS = isCabA
          ? Math.min(redStopS ?? Infinity, hazStop)
          : Math.max(redStopS ?? -Infinity, hazStop);
      }
    }

    // Actions autonomes de l'autopilote face aux obstacles & feux en défaut
    const distToRed =
      redStopS !== null ? (isCabA ? redStopS - this.tram.s : this.tram.s - redStopS) : 999;
    if (
      blockingObstacleIxId &&
      redStopS !== null &&
      distToRed < 32 &&
      this.aiAutopilotHornCooldownSec <= 0
    ) {
      this.aiAutopilotHornCooldownSec = 2.0;
      if (this.openSignalStrandedIxId === blockingObstacleIxId) {
        this.soundHorn();
      } else {
        this.ringGong();
      }
    }
    if (
      blockingFaultIx &&
      redStopS !== null &&
      distToRed < 14 &&
      this.tram.speedKmh < 1.0
    ) {
      this.aiAutopilotFaultWaitSec += dt;
      if (this.aiAutopilotFaultWaitSec >= 3.0) {
        this.aiAutopilotFaultWaitSec = 0;
        this.callPcc();
      }
    } else {
      this.aiAutopilotFaultWaitSec = 0;
    }

    let targetStopS = nextStopS;
    if (redStopS !== null) {
      if (targetStopS === null || (isCabA ? redStopS < targetStopS : redStopS > targetStopS)) {
        targetStopS = redStopS;
      }
    }

    // Décélération sécurisée adaptée à l'adhérence météo (gel/neige, orage, pluie), sablière et pente
    const smoothGradeNow = getSmoothGradePerMilleAt(this.segments, this.tram.s);
    const gradeAccel = -GRAVITY * (smoothGradeNow / 1000) * (isCabA ? 1 : -1);
    const autoCanSand = this.weather.adhesionMu < 0.145 && this.tram.sandReservePct > 2;
    const expectedMu = Math.min(0.30, this.weather.adhesionMu + (autoCanSand ? 0.068 : 0));
    const rawSafeDecel = Math.max(0.38, Math.min(0.84, 0.25 + expectedMu * 2.5));
    const effSafeDecel = Math.max(0.32, rawSafeDecel + Math.min(0, gradeAccel * 0.85));

    // Limitation actuelle + anticipation zones de vitesse / chantier jusqu'à 400 m + allure PCC
    let limitKmh = getSpeedLimitAt(this.speedZones, this.tram.s);
    if (this.workZone && this.tram.s >= this.workZone.startS - 25 && this.tram.s <= this.workZone.endS) {
      limitKmh = Math.min(limitKmh, this.workZone.limitKmh);
    }
    if (this.radioIncidentSpeedCapKmh !== null) {
      limitKmh = Math.min(limitKmh, this.radioIncidentSpeedCapKmh);
    }
    if (this.playerPaceMode === 'SLOW') {
      limitKmh = Math.min(limitKmh, 30);
    }
    let upcomingLimitMs = limitKmh / 3.6;
    for (const z of this.speedZones) {
      if (isCabA) {
        if (z.startS > this.tram.s && z.startS - this.tram.s < autoLookaheadM && z.limitKmh < limitKmh) {
          const dZone = z.startS - this.tram.s;
          upcomingLimitMs = Math.min(
            upcomingLimitMs,
            Math.sqrt((z.limitKmh / 3.6) ** 2 + 2 * effSafeDecel * dZone)
          );
        }
      } else if (z.endS < this.tram.s && this.tram.s - z.endS < autoLookaheadM && z.limitKmh < limitKmh) {
        const dZone = this.tram.s - z.endS;
        upcomingLimitMs = Math.min(
          upcomingLimitMs,
          Math.sqrt((z.limitKmh / 3.6) ** 2 + 2 * effSafeDecel * dZone)
        );
      }
    }
    if (this.workZone) {
      if (isCabA && this.workZone.startS > this.tram.s && this.workZone.startS - this.tram.s < autoLookaheadM) {
        const dw = this.workZone.startS - this.tram.s;
        upcomingLimitMs = Math.min(
          upcomingLimitMs,
          Math.sqrt((this.workZone.limitKmh / 3.6) ** 2 + 2 * effSafeDecel * dw)
        );
      } else if (!isCabA && this.workZone.endS < this.tram.s && this.tram.s - this.workZone.endS < autoLookaheadM) {
        const dw = this.tram.s - this.workZone.endS;
        upcomingLimitMs = Math.min(
          upcomingLimitMs,
          Math.sqrt((this.workZone.limitKmh / 3.6) ** 2 + 2 * effSafeDecel * dw)
        );
      }
    }
    const paceFactor =
      this.playerPaceMode === 'SLOW' ? 0.96 : this.playerPaceMode === 'CATCHUP' ? 1.0 : 0.95;
    const maxCruiseMs = Math.min(
      this.playerPaceMode === 'SLOW' ? 8.33 : 26.5,
      Math.min((limitKmh / 3.6) * paceFactor, upcomingLimitMs)
    );

    const totalMassAuto = EMPTY_MASS_KG + this.tram.passengerCount * 70;
    const maxNoSlideBrakeCmd = Math.max(
      0.24,
      Math.min(0.92, (this.weather.effectiveMu * totalMassAuto * GRAVITY * 0.9) / MAX_SERVICE_BRAKE_N)
    );

    if (targetStopS !== null) {
      const dist = Math.max(0, isCabA ? targetStopS - this.tram.s : this.tram.s - targetStopS);
      const isStationStop =
        nextStopS !== null && Math.abs(targetStopS - nextStopS) < 0.5 && nextStopSt !== null;
      const overshotInsidePlat =
        isStationStop &&
        nextStopSt !== null &&
        atPlat?.id === nextStopSt.id &&
        (isCabA ? this.tram.s >= nextStopS! - 1.8 : this.tram.s <= nextStopS! + 1.8);
      if (isStationStop && (dist <= 1.8 || overshotInsidePlat) && nextStopSt) {
        this.tram.sandingActive = this.weather.adhesionMu < 0.145 && this.tram.speedMs > 0.6 && this.tram.sandReservePct > 1;
        this.tram.throttleCommand = overshotInsidePlat && this.tram.speedKmh > 6 ? -0.88 : -Math.min(0.82, maxNoSlideBrakeCmd + 0.12);
        this.tram.notch = -3;
        if (this.tram.speedKmh < 1.2) {
          this.tram.speedMs = 0;
          this.tram.speedKmh = 0;
          this.tram.sandingActive = false;
          this.tram.throttleCommand = 0;
          this.tram.notch = 0;
          this.aiDriverDwellTimer = this.playerPaceMode === 'CATCHUP' ? 4.8 : 7.5;
          if (this.tram.doorState === 'CLOSED') {
            this.toggleDoors(this.getPlatformSideForActiveCab(nextStopSt), true);
          }
        }
        return;
      }
      if (!isStationStop && dist <= 2.2) {
        this.tram.sandingActive = this.weather.adhesionMu < 0.145 && this.tram.speedMs > 0.6 && this.tram.sandReservePct > 1;
        this.tram.throttleCommand = -0.82;
        this.tram.notch = -3;
        if (this.tram.speedMs < 0.35) {
          this.tram.speedMs = 0;
          this.tram.speedKmh = 0;
          this.tram.sandingActive = false;
          this.tram.throttleCommand = 0;
          this.tram.notch = 0;
        }
        return;
      }
      const reqSpeed = Math.sqrt(Math.max(0, 2 * effSafeDecel * Math.max(0, dist - 0.5)));
      if (this.tram.speedMs > reqSpeed + 0.25 || this.tram.speedMs > maxCruiseMs + 0.6) {
        const overspeedErr = Math.max(this.tram.speedMs - reqSpeed, this.tram.speedMs - maxCruiseMs);
        const urgentBrake = overspeedErr > 1.35 || (dist < 28 && this.tram.speedMs > reqSpeed + 0.5);
        this.tram.sandingActive =
          (this.tram.isSliding || this.weather.adhesionMu < 0.145) &&
          this.tram.speedMs > 1.0 &&
          this.tram.sandReservePct > 1;
        const desiredCmd = urgentBrake
          ? -Math.min(0.9, Math.max(0.68, maxNoSlideBrakeCmd + 0.14))
          : -Math.min(0.75, Math.max(0.32, maxNoSlideBrakeCmd * (overspeedErr > 0.7 ? 0.96 : 0.72)));
        this.tram.throttleCommand = desiredCmd;
        this.tram.notch = urgentBrake ? -3 : -2;
      } else if (this.tram.speedMs < Math.min(maxCruiseMs, reqSpeed - 0.5)) {
        this.tram.sandingActive = false;
        const lowAdhScale = this.weather.adhesionMu < 0.10 ? 0.38 : 0.52;
        this.tram.throttleCommand = lowAdhScale;
        this.tram.notch = 2;
      } else {
        this.tram.sandingActive = false;
        this.tram.throttleCommand = 0;
        this.tram.notch = 0;
      }
    } else if (this.tram.speedMs > maxCruiseMs + 0.6) {
      this.tram.sandingActive =
        (this.tram.isSliding || this.weather.adhesionMu < 0.145) &&
        this.tram.speedMs > 1.5 &&
        this.tram.sandReservePct > 1;
      this.tram.throttleCommand = -Math.min(0.62, maxNoSlideBrakeCmd * 0.85);
      this.tram.notch = -2;
    } else if (this.tram.speedMs < maxCruiseMs - 0.7) {
      this.tram.sandingActive = false;
      this.tram.throttleCommand = this.weather.adhesionMu < 0.10 ? 0.42 : 0.54;
      this.tram.notch = 2;
    } else {
      this.tram.sandingActive = false;
      this.tram.throttleCommand = 0;
      this.tram.notch = 0;
    }
  }

  private triggerTrackJolt(
    amp: number,
    latSign: number,
    kind: 'SWITCH' | 'CROSSING' | 'DOUBLE_TRACK',
    spatialScale: number,
    pan = 0
  ) {
    if (spatialScale > 0.02) {
      audioEngine.playCrossingClack(this.tram.speedKmh, kind, spatialScale, pan);
    }
    if (this.tram.controlMode === 'WALKING') return;
    const speedFactor = Math.min(1.25, Math.max(0.45, this.tram.speedMs / 10));
    const effAmp = amp * speedFactor;
    this.trackJoltTimer = 0.16;
    this.trackJoltAmp = effAmp;
    this.trackJoltDir = latSign >= 0 ? 1 : -1;
    this.bounceVel -= 0.125 * effAmp;
    this.rollVel += this.trackJoltDir * 0.048 * effAmp;
    this.pitchVel += (this.trackJoltDir > 0 ? 1 : -1) * 14 * effAmp;
  }

  private updateCabMotionPhysics(
    dt: number,
    seg: TrackSegment,
    nextSpeed: number,
    prevSpeed: number,
    accel: number
  ) {
    if (this.tram.controlMode === 'WALKING') {
      this.cabMotion = {
        pitchOffsetPx: 0,
        rollRad: 0,
        bounceY: 0,
        yawOffsetRad: 0,
        cabSwayX: 0,
        cabSwayY: 0,
        shakeIntensity: 0,
      };
      return;
    }

    const termS = this.getActiveTerminusS();
    const isCabA = this.tram.activeCab === 'A';
    const dirSign = isCabA ? 1 : -1;

    // 1. Cap local du rail en aiguillage diagonal (ou sortie tiroir terminus / origine)
    let turnoutSlope = 0;
    let turnoutCurvature = 0;
    if (
      isCabA &&
      this.tram.s <= -40 &&
      (this.tram.terminusPhase === 'SHUNT_TO_DEPARTURE' ||
        this.tram.terminusPhase === 'IN_TIROIR' ||
        this.tram.lateralX < -0.02 ||
        this.tram.s <= -56)
    ) {
      const evalOrigX = (ws: number) =>
        (this.tram.tiroirBranch ?? 1) === 2 && ws <= -102 && !this.tram.onDepartureTrack
          ? evaluateOriginTiroirBranchX(ws, 0, 2)
          : evaluateOriginTiroirCrossoverX(ws, 0);
      const xm = evalOrigX(this.tram.s - 0.6);
      const x0 = evalOrigX(this.tram.s);
      const xp = evalOrigX(this.tram.s + 0.6);
      turnoutSlope = (xp - xm) / 1.2;
      turnoutCurvature = (xp - 2 * x0 + xm) / 0.36;
    } else if (isCabA && this.tram.onDepartureTrack && this.tram.s >= termS - 78 && this.tram.s <= termS - 44) {
      const xm = evaluateDiagonalTurnoutX(this.tram.s - 0.6, termS);
      const x0 = evaluateDiagonalTurnoutX(this.tram.s, termS);
      const xp = evaluateDiagonalTurnoutX(this.tram.s + 0.6, termS);
      turnoutSlope = (xp - xm) / 1.2;
      turnoutCurvature = (xp - 2 * x0 + xm) / 0.36;
    } else if (!isCabA && (this.tram.terminusPhase === 'SHUNT_TO_DEPARTURE' || this.tram.s >= termS + 2)) {
      const evalTermX = (ws: number) =>
        (this.tram.tiroirBranch ?? 1) === 2 && ws >= termS + 48 && !this.tram.onDepartureTrack
          ? evaluateTerminusTiroirBranchX(ws, termS, 2)
          : evaluateTiroirCrossoverX(ws, termS);
      const xm = evalTermX(this.tram.s - 0.6);
      const x0 = evalTermX(this.tram.s);
      const xp = evalTermX(this.tram.s + 0.6);
      turnoutSlope = (xp - xm) / 1.2;
      turnoutCurvature = (xp - 2 * x0 + xm) / 0.36;
    } else if (!isCabA && this.tram.onDepartureTrack) {
      const personalTpSt = this.playerShortTurnStationId
        ? (this.stationById.get(this.playerShortTurnStationId) ?? null)
        : null;
      const diagAnchorS =
        personalTpSt &&
        personalTpSt.order > 1 &&
        this.tram.s >= personalTpSt.s + 18 &&
        this.tram.s <= personalTpSt.s + 60
          ? personalTpSt.s
          : this.tram.s >= 18 && this.tram.s <= 60
            ? 0
            : null;
      if (diagAnchorS !== null) {
        const xm = evaluateOriginDiagonalTurnoutX(this.tram.s - 0.6, diagAnchorS);
        const x0 = evaluateOriginDiagonalTurnoutX(this.tram.s, diagAnchorS);
        const xp = evaluateOriginDiagonalTurnoutX(this.tram.s + 0.6, diagAnchorS);
        turnoutSlope = (xp - xm) / 1.2;
        turnoutCurvature = (xp - 2 * x0 + xm) / 0.36;
      }
    } else if (
      isCabA &&
      this.direction === 'SOUTHBOUND' &&
      !this.tram.onDepartureTrack &&
      termS === this.routeLengthM &&
      this.tram.s >= termS + 166 &&
      this.tram.s <= termS + 220 &&
      (this.orlyDepotSignal?.aspect === 'TO_DEPOT' || this.tram.s > termS + 168)
    ) {
      const xm = evaluateOrlyDepotBranchX(this.tram.s - 0.6, this.routeLengthM, 'SOUTHBOUND');
      const x0 = evaluateOrlyDepotBranchX(this.tram.s, this.routeLengthM, 'SOUTHBOUND');
      const xp = evaluateOrlyDepotBranchX(this.tram.s + 0.6, this.routeLengthM, 'SOUTHBOUND');
      turnoutSlope = (xp - xm) / 1.2;
      turnoutCurvature = (xp - 2 * x0 + xm) / 0.36;
    } else if (
      !isCabA &&
      this.direction === 'NORTHBOUND' &&
      !this.tram.onDepartureTrack &&
      this.tram.s <= -218 &&
      this.tram.s >= -272 &&
      (this.orlyDepotSignal?.aspect === 'TO_DEPOT' || this.tram.s < -220)
    ) {
      const xm = evaluateOrlyDepotBranchX(this.tram.s - 0.6, 0, 'NORTHBOUND');
      const x0 = evaluateOrlyDepotBranchX(this.tram.s, 0, 'NORTHBOUND');
      const xp = evaluateOrlyDepotBranchX(this.tram.s + 0.6, 0, 'NORTHBOUND');
      turnoutSlope = (xp - xm) / 1.2;
      turnoutCurvature = (xp - 2 * x0 + xm) / 0.36;
    }

    const motionDt = Math.min(0.025, Math.max(0.001, dt));

    // Signe physique unifié (sans inversion en Cab B) pour suivre exactement l'arc du rail à la sortie du tiroir
    const targetYawRad = Math.atan(turnoutSlope) * 1.32;
    const yawAcc = (targetYawRad - this.cabMotion.yawOffsetRad) * 28 - this.yawVel * 8.6;
    this.yawVel += yawAcc * motionDt;
    this.cabMotion.yawOffsetRad += this.yawVel * motionDt;

    // 2. Tangage suspension (accélération = cabrage léger / freinage = plongée / pente & sommet de rampe / rebond à l'arrêt)
    const smoothGradePerMille = getSmoothGradePerMilleAt(this.segments, this.tram.s);
    const effGradePerMille = smoothGradePerMille * dirSign;
    const gradeDelta = effGradePerMille - this.prevEffGradePerMille;
    this.prevEffGradePerMille = effGradePerMille;
    const gradePitchPx = Math.max(-9.5, Math.min(9.5, effGradePerMille * 0.22));
    const jerkDelta = accel - this.prevAccel;
    const targetPitchPx = Math.max(-28, Math.min(28, accel * 17.5 + jerkDelta * 3.8 + gradePitchPx));
    if (prevSpeed > 0.35 && nextSpeed === 0) {
      // Coup de raquette réaliste des ressorts au blocage final
      this.pitchVel += Math.min(62, Math.max(22, Math.abs(this.prevAccel) * 32));
      this.bounceVel -= 0.056;
    }
    const pitchSpring = (targetPitchPx - this.cabMotion.pitchOffsetPx) * 32 - this.pitchVel * 8.2;
    this.pitchVel += pitchSpring * motionDt;
    this.cabMotion.pitchOffsetPx += this.pitchVel * motionDt;

    // 3. Roulis centrifuge en virage, aiguillage S-curve, souffle latéral croisement rame & vent, lacet haute vitesse
    this.paxRollTimer = Math.max(0, this.paxRollTimer - motionDt);
    if (this.paxRollTimer <= 0) {
      this.paxRollTarget *= Math.max(0, 1 - motionDt * 4.5);
    }
    this.oppPassShakeTimer = Math.max(0, this.oppPassShakeTimer - motionDt);
    if (this.oppPassShakeTimer <= 0) {
      this.oppPassRollImpulse *= Math.max(0, 1 - motionDt * 6.5);
    }
    if (this.trackJoltTimer > 0) {
      this.trackJoltTimer = Math.max(0, this.trackJoltTimer - motionDt);
    }

    const tSway = this.telemetry.elapsedRunSec;
    const paxSwayOsc =
      this.paxRollTimer > 0
        ? this.paxRollTarget + Math.sin(tSway * 3.8) * 0.0055 + Math.cos(tSway * 6.3) * 0.003
        : this.tram.doorState === 'OPEN' && nextSpeed < 0.25 && this.tram.passengerCount > 0
          ? Math.sin(tSway * 2.1) * 0.0022
          : 0;
    const speedRatio = Math.min(1, nextSpeed / 19);
    if (Math.abs(gradeDelta) > 0.25 && nextSpeed > 2) {
      this.bounceVel -= Math.max(-0.042, Math.min(0.042, gradeDelta * 0.0014 * speedRatio));
    }
    const trackMicroWave =
      Math.sin(this.tram.s * 0.095) * 0.45 +
      Math.cos(this.tram.s * 0.23) * 0.35 +
      Math.sin(this.tram.s * 0.51) * 0.2;
    const railHuntingRoll =
      nextSpeed > 4.5
        ? (Math.sin(this.tram.s * 0.16) * 0.0024 +
            Math.cos(this.tram.s * 0.068) * 0.0014 +
            trackMicroWave * 0.0013) *
          Math.min(1, (nextSpeed - 4.5) / 11)
        : 0;
    const windBuffetRoll =
      this.weather.windStrength > 0.15 && nextSpeed > 3
        ? Math.sin(tSway * 1.45) * this.weather.windStrength * (0.0018 + speedRatio * 0.0032)
        : 0;

    const turnoutLatSpeedSq = nextSpeed > 0.45 ? Math.max(nextSpeed * nextSpeed, nextSpeed * 9.5) : 0;
    const lateralAcc =
      seg.curvature * 1.55 * dirSign * nextSpeed * nextSpeed +
      turnoutCurvature * dirSign * 1.2 * turnoutLatSpeedSq;
    const targetRollRad = Math.max(
      -0.056,
      Math.min(
        0.056,
        -lateralAcc * 0.025 + paxSwayOsc + railHuntingRoll + windBuffetRoll + this.oppPassRollImpulse
      )
    );
    const rollSpring = (targetRollRad - this.cabMotion.rollRad) * 27 - this.rollVel * 7.0;
    this.rollVel += rollSpring * motionDt;
    this.cabMotion.rollRad += this.rollVel * motionDt;

    // 4. Micro-rebond vertical des bogies (joints rail 18m + irrégularités voie + roulage rapide)
    if (nextSpeed > 2.2 && Math.abs(this.tram.s - this.lastCamJointS) >= 18) {
      this.lastCamJointS = this.tram.s;
      this.bounceVel -= Math.min(0.145, 0.036 + speedRatio * 0.085);
    }
    const trackIrregularityForce =
      nextSpeed > 3 ? trackMicroWave * (0.032 + speedRatio * 0.065) : 0;
    const bounceSpring =
      -this.cabMotion.bounceY * 92 - this.bounceVel * 11.2 + trackIrregularityForce;
    this.bounceVel += bounceSpring * motionDt;
    this.cabMotion.bounceY = Math.max(-0.105, Math.min(0.105, this.cabMotion.bounceY + this.bounceVel * motionDt));

    // 5. Vibration cabine dynamique : roulage + légère vibration continue en virage + brefs à-coups secs sur aiguilles/croisements
    const slideTremor = this.tram.isSliding ? 2.8 : 0;
    const slipTremor = this.tram.isSlipping ? 2.1 : 0;
    const trackBrakeTremor = this.tram.trackBrakesActive && nextSpeed > 0.6 ? 2.4 : 0;
    const turnoutTremor = Math.abs(turnoutSlope) > 0.015 && nextSpeed > 0.8 ? 1.65 : 0;
    const passByTremor = this.oppPassShakeTimer > 0 ? this.oppPassShakeTimer * 4.5 : 0;
    const absCurv = Math.abs(seg.curvature) + Math.abs(turnoutCurvature) * 0.45;
    const curveVib =
      absCurv > 0.0005 && nextSpeed > 1.2
        ? Math.min(1, (absCurv - 0.0005) / 0.003) * Math.min(1, nextSpeed / 13.5)
        : 0;
    const roadHarmonic =
      speedRatio > 0.1
        ? speedRatio * (1.1 + 0.3 * Math.sin(this.tram.s * 0.35) + 0.2 * Math.abs(trackMicroWave))
        : 0;
    const shake =
      roadHarmonic +
      curveVib * 1.35 +
      slideTremor +
      slipTremor +
      trackBrakeTremor +
      turnoutTremor +
      passByTremor +
      (this.tram.isEmergencyBrake && nextSpeed > 1 ? 1.9 : 0);
    const tOsc = this.telemetry.elapsedRunSec;
    const joltEnv = this.trackJoltTimer > 0 ? this.trackJoltTimer / 0.16 : 0;
    const joltX = joltEnv * Math.sin(joltEnv * Math.PI * 2.1) * 4.8 * this.trackJoltAmp * this.trackJoltDir;
    const joltY = -joltEnv * joltEnv * 4.4 * this.trackJoltAmp;
    this.cabMotion.shakeIntensity = Number.isFinite(shake) ? shake : 0;
    this.cabMotion.cabSwayX =
      -this.cabMotion.rollRad * 210 -
      this.cabMotion.yawOffsetRad * 62 +
      (Math.sin(tOsc * 11.7) * 0.72 + Math.sin(tOsc * 23.4) * 0.28) * shake * 1.12 +
      Math.sin(tOsc * 27.5) * curveVib * 1.4 +
      joltX;
    this.cabMotion.cabSwayY =
      this.cabMotion.pitchOffsetPx * 0.34 +
      this.cabMotion.bounceY * 112 +
      (Math.cos(tOsc * 14.9) * 0.74 + Math.sin(tOsc * 29.1) * 0.26) * shake * 0.86 +
      Math.cos(tOsc * 31.8) * curveVib * 0.95 +
      joltY;

    // Sécurité absolue contre NaN / infini pour empêcher tout écran noir ou blocage
    if (!Number.isFinite(this.cabMotion.pitchOffsetPx)) { this.cabMotion.pitchOffsetPx = 0; this.pitchVel = 0; }
    if (!Number.isFinite(this.cabMotion.rollRad)) { this.cabMotion.rollRad = 0; this.rollVel = 0; }
    if (!Number.isFinite(this.cabMotion.yawOffsetRad)) { this.cabMotion.yawOffsetRad = 0; this.yawVel = 0; }
    if (!Number.isFinite(this.cabMotion.bounceY)) { this.cabMotion.bounceY = 0; this.bounceVel = 0; }
    if (!Number.isFinite(this.cabMotion.cabSwayX)) this.cabMotion.cabSwayX = 0;
    if (!Number.isFinite(this.cabMotion.cabSwayY)) this.cabMotion.cabSwayY = 0;
    if (!Number.isFinite(this.cabMotion.shakeIntensity)) this.cabMotion.shakeIntensity = 0;
  }

  private initParallelTraffic(_playerStartS: number) {
    this.parallelCars = [];
    const density = this.realismLevel === 'CALM' ? 28 : this.realismLevel === 'INTENSE' ? 72 : 48;
    const span = Math.max(1200, this.routeLengthM - 160);
    // 4 voies parallèles hors gabarit quais [-8.95, +5.35] :
    // Gauche (-s) : -10.4 (rapide), -12.9 (bus/droite) | Droite (+s) : +7.8 (rapide), +11.6 (bus/droite)
    const lanes: { laneX: number; dir: 1 | -1; outer: boolean }[] = [
      { laneX: -10.4, dir: -1, outer: false },
      { laneX: -12.9, dir: -1, outer: true },
      { laneX: 7.8, dir: 1, outer: false },
      { laneX: 11.6, dir: 1, outer: true },
    ];
    const palette = [
      '#F8FAFC',
      '#1E293B',
      '#2563EB',
      '#B91C1C',
      '#475569',
      '#0F766E',
      '#D97706',
      '#64748B',
      '#312E81',
    ];
    for (let i = 0; i < density; i++) {
      const laneSpec = lanes[i % lanes.length];
      const s = 45 + ((i + 0.4 * Math.random()) / density) * span;
      const carTypes: ParallelVehicle['type'][] = ['SEDAN', 'SUV', 'VAN'];
      const type: ParallelVehicle['type'] =
        laneSpec.outer && i % 5 === 0 ? 'BUS_RATP' : carTypes[i % carTypes.length];
      this.parallelCars.push({
        id: `pcar-${i}`,
        s,
        laneX: laneSpec.laneX,
        speedMs: type === 'BUS_RATP' ? 9.5 : 10.8 + (i % 4) * 1.15,
        dir: laneSpec.dir,
        color: type === 'BUS_RATP' ? '#00AA91' : palette[i % palette.length],
        type,
        braking: false,
      });
    }
  }

  private updateParallelTraffic(dt: number) {
    const cars = this.parallelCars;
    const camS = this.tram.controlMode === 'WALKING' ? this.walk.s : this.tram.s;
    this.farParallelDtAccum += dt;
    const stepFar = this.farParallelDtAccum >= 0.25;
    const farDt = stepFar ? this.farParallelDtAccum : 0;
    if (stepFar) this.farParallelDtAccum = 0;

    for (let i = 0; i < cars.length; i++) {
      const car = cars[i];
      const isFar = Math.abs(car.s - camS) > 360;
      if (isFar && !stepFar) continue;
      const effDt = isFar ? farDt : dt;

      let stopForIx = false;
      for (const ix of this.intersections) {
        if (ix.kind !== 'INTERSECTION') continue;
        const d = (ix.s - car.s) * car.dir;
        if (ix.isRoundabout) {
          const rbR = ix.roundaboutRadiusM ?? 38;
          if (d > rbR + 2 && d < rbR + 22 && ix.phase !== 'ROAD_GREEN') {
            stopForIx = true;
            break;
          }
        } else if (d > 4 && d < 28 && ix.phase !== 'ROAD_GREEN') {
          stopForIx = true;
          break;
        }
      }

      // Distance de sécurité inter-véhicules dans la même file (avec rejet longitudinal rapide O(1))
      let leadCarSpeed: number | null = null;
      let minLeadGap = 999;
      for (let j = 0; j < cars.length; j++) {
        if (i === j) continue;
        const other = cars[j];
        if (Math.abs(other.s - car.s) > 30) continue;
        if (other.dir !== car.dir || Math.abs(other.laneX - car.laneX) > 1.0) continue;
        const gap = (other.s - car.s) * car.dir;
        if (gap > 0 && gap < minLeadGap) {
          minLeadGap = gap;
          leadCarSpeed = other.speedMs;
        }
      }

      const cruiseSpd = car.type === 'BUS_RATP' ? 9.6 : car.type === 'VAN' ? 11.4 : 12.6;
      let targetSpd = stopForIx ? 0 : cruiseSpd;
      if (minLeadGap < 11.5) {
        targetSpd = 0;
      } else if (minLeadGap < 23 && leadCarSpeed !== null) {
        targetSpd = Math.min(targetSpd, Math.max(0, leadCarSpeed * 0.92));
      }

      car.braking = targetSpd < car.speedMs - 0.8 || (targetSpd === 0 && car.speedMs < 0.6);
      const accelRate = targetSpd < car.speedMs ? 4.4 : 2.6;
      car.speedMs += (targetSpd - car.speedMs) * Math.min(1, effDt * accelRate);
      if ((stopForIx || minLeadGap < 11.5) && car.speedMs < 0.25) car.speedMs = 0;
      car.s += car.dir * car.speedMs * effDt;

      if (car.s > this.routeLengthM - 80) {
        car.s = 35;
      } else if (car.s < 35) {
        car.s = this.routeLengthM - 80;
      }
    }
  }

  private initWorkZone(playerStartS: number) {
    if (this.realismLevel === 'CALM' || this.workZoneRolled) {
      this.workZone = null;
      return;
    }
    this.workZoneRolled = true;
    // Zone de travaux réaliste sur un tronçon dégagé en aval du point de départ
    const minStart = Math.max(950, playerStartS + 680);
    const maxStart = this.routeLengthM - 950;
    if (minStart >= maxStart) {
      this.workZone = null;
      return;
    }
    const candidateS = minStart + Math.floor(Math.random() * Math.min(2800, maxStart - minStart));
    this.workZone = {
      id: 'wz-1',
      startS: candidateS,
      endS: candidateS + 190,
      limitKmh: 25,
      reason: 'Intervention voie / entretien gazon RD5',
    };
  }

  public isTrack1OriginDepartureClear(excludeTramId?: string): boolean {
    if (this.isCrossoverDiagonalBusy(0, excludeTramId)) return false;
    const cabPos = this.getCabWorldPositions();
    if (
      excludeTramId !== 'PLAYER' &&
      (((this.tram.terminusPhase === 'SHUNT_TO_DEPARTURE' ||
        this.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM') &&
        Math.max(cabPos.cabAS, cabPos.cabBS) >= -210 &&
        Math.min(cabPos.cabAS, cabPos.cabBS) <= 40) ||
        (this.tram.onDepartureTrack && cabPos.cabAS >= -60 && cabPos.cabBS <= 40) ||
        (Math.abs(cabPos.cabAX) < 1.8 && cabPos.cabAS >= -58 && cabPos.cabBS <= 28) ||
        (Math.abs(cabPos.cabBX) < 1.8 && cabPos.cabBS <= 28 && cabPos.cabAS >= -58))
    ) {
      return false;
    }
    if (
      this.aheadTrams.some(
        (a) =>
          a.id !== excludeTramId &&
          (((a.turnaroundPhase === 'SHUNT_TO_DEPARTURE' ||
            a.turnaroundPhase === 'AT_DEPARTURE_PLATFORM') &&
            a.s <= 40) ||
            (a.s >= -58 && a.s - TRAM_LENGTH_M <= 28))
      )
    ) {
      return false;
    }
    if (
      this.oppositeTrams.some(
        (o) =>
          o.id !== excludeTramId &&
          o.s <= 65 &&
          o.s >= -58 &&
          (o.turnaroundPhase === 'SHUNT_TO_DEPARTURE' ||
            o.turnaroundPhase === 'AT_DEPARTURE_PLATFORM' ||
            o.useDiagonalTurnout)
      )
    ) {
      return false;
    }
    return true;
  }

  private isOriginTiroirBranchOccupied(branch: 1 | 2, excludeTramId?: string): boolean {
    const cabPos = this.getCabWorldPositions();
    if (
      excludeTramId !== 'PLAYER' &&
      !this.tram.onDepartureTrack &&
      this.tram.terminusPhase !== 'TO_DEPOT' &&
      (this.tram.tiroirBranch ?? 1) === branch &&
      Math.min(cabPos.cabAS, cabPos.cabBS) <= -55 &&
      Math.max(cabPos.cabAS, cabPos.cabBS) >= -208
    ) {
      return true;
    }
    return this.oppositeTrams.some(
      (o) =>
        o.id !== excludeTramId &&
        o.turnaroundPhase !== 'TO_DEPOT' &&
        (o.tiroirBranch ?? 1) === branch &&
        o.s <= -55 &&
        o.s + TRAM_LENGTH_M >= -208
    ) || this.aheadTrams.some(
      (a) =>
        a.id !== excludeTramId &&
        (a.turnaroundPhase === 'SHUNT_TO_DEPARTURE' ||
          a.turnaroundPhase === 'IN_TIROIR' ||
          (branch === 1 && a.turnaroundPhase === 'FROM_DEPOT' && a.s >= -275)) &&
        (a.tiroirBranch ?? 1) === branch &&
        a.s - TRAM_LENGTH_M <= -55 &&
        a.s >= -275
    );
  }

  private isOriginTiroirSlot1Occupied(excludeTramId?: string): boolean {
    return this.isOriginTiroirBranchOccupied(1, excludeTramId);
  }

  private isOriginTiroirSlot2Occupied(excludeTramId?: string): boolean {
    return this.isOriginTiroirBranchOccupied(2, excludeTramId);
  }

  private isOriginThroatBusy(excludeTramId?: string): boolean {
    const cabPos = this.getCabWorldPositions();
    if (excludeTramId !== 'PLAYER' && !this.tram.onDepartureTrack && this.tram.terminusPhase !== 'TO_DEPOT') {
      const enteringThroat = cabPos.cabBS < -57 && cabPos.cabAS > -142;
      const exitingThroat =
        this.tram.terminusPhase === 'SHUNT_TO_DEPARTURE' && cabPos.cabAS >= -155 && cabPos.cabBS < -58;
      if (enteringThroat || exitingThroat) {
        return true;
      }
    }
    if (
      this.oppositeTrams.some(
        (o) =>
          o.id !== excludeTramId &&
          o.turnaroundPhase !== 'TO_DEPOT' &&
          !o.useDiagonalTurnout &&
          o.s < -57 &&
          o.s + TRAM_LENGTH_M > -142
      )
    ) {
      return true;
    }
    if (
      this.aheadTrams.some(
        (a) =>
          a.id !== excludeTramId &&
          a.turnaroundPhase === 'SHUNT_TO_DEPARTURE' &&
          a.s <= 4 &&
          a.s - TRAM_LENGTH_M < -58
      )
    ) {
      return true;
    }
    return false;
  }

  private isTerminusTiroirBranchOccupied(branch: 1 | 2, termS: number, excludeTramId?: string): boolean {
    const cabPos = this.getCabWorldPositions();
    if (
      excludeTramId !== 'PLAYER' &&
      !this.tram.onDepartureTrack &&
      this.tram.terminusPhase !== 'TO_DEPOT' &&
      (this.tram.tiroirBranch ?? 1) === branch &&
      Math.max(cabPos.cabAS, cabPos.cabBS) >= termS + 10 &&
      Math.min(cabPos.cabAS, cabPos.cabBS) <= termS + 166
    ) {
      return true;
    }
    return this.aheadTrams.some(
      (a) =>
        a.id !== excludeTramId &&
        !a.useDiagonalTurnout &&
        a.turnaroundPhase !== 'TO_DEPOT' &&
        (a.tiroirBranch ?? 1) === branch &&
        a.s >= termS + 10 &&
        a.s - TRAM_LENGTH_M <= termS + 166
    ) || this.oppositeTrams.some(
      (o) =>
        o.id !== excludeTramId &&
        (o.turnaroundPhase === 'SHUNT_TO_DEPARTURE' ||
          o.turnaroundPhase === 'IN_TIROIR' ||
          (branch === 1 && o.turnaroundPhase === 'FROM_DEPOT' && o.s <= termS + 225)) &&
        (o.tiroirBranch ?? 1) === branch &&
        o.s + TRAM_LENGTH_M >= termS + 10 &&
        o.s <= termS + 225
    );
  }

  public getTerminusTiroirOccupant(termS: number, branch: 1 | 2): { id: string; entrySimSec: number } | null {
    const cabPos = this.getCabWorldPositions();
    if (
      !this.tram.onDepartureTrack &&
      this.tram.terminusPhase !== 'TO_DEPOT' &&
      (this.tram.tiroirBranch ?? 1) === branch &&
      Math.max(cabPos.cabAS, cabPos.cabBS) >= termS + 10 &&
      Math.min(cabPos.cabAS, cabPos.cabBS) <= termS + 166
    ) {
      return { id: 'PLAYER', entrySimSec: this.tram.tiroirEntrySimSec ?? 0 };
    }
    for (const a of this.aheadTrams) {
      if (
        !a.useDiagonalTurnout &&
        a.turnaroundPhase !== 'TO_DEPOT' &&
        (a.tiroirBranch ?? 1) === branch &&
        a.s >= termS + 10 &&
        a.s - TRAM_LENGTH_M <= termS + 166
      ) {
        return { id: a.id, entrySimSec: a.tiroirEntrySimSec ?? 0 };
      }
    }
    for (const o of this.oppositeTrams) {
      if (
        (o.turnaroundPhase === 'SHUNT_TO_DEPARTURE' ||
          o.turnaroundPhase === 'IN_TIROIR' ||
          (branch === 1 && o.turnaroundPhase === 'FROM_DEPOT' && o.s <= termS + 225)) &&
        (o.tiroirBranch ?? 1) === branch &&
        o.s + TRAM_LENGTH_M >= termS + 10 &&
        o.s <= termS + 225
      ) {
        return { id: o.id, entrySimSec: o.tiroirEntrySimSec ?? 0 };
      }
    }
    return null;
  }

  public getOriginTiroirOccupant(branch: 1 | 2): { id: string; entrySimSec: number } | null {
    const cabPos = this.getCabWorldPositions();
    if (
      !this.tram.onDepartureTrack &&
      this.tram.terminusPhase !== 'TO_DEPOT' &&
      (this.tram.tiroirBranch ?? 1) === branch &&
      Math.min(cabPos.cabAS, cabPos.cabBS) <= -55 &&
      Math.max(cabPos.cabAS, cabPos.cabBS) >= -208
    ) {
      return { id: 'PLAYER', entrySimSec: this.tram.tiroirEntrySimSec ?? 0 };
    }
    for (const o of this.oppositeTrams) {
      if (
        o.turnaroundPhase !== 'TO_DEPOT' &&
        (o.tiroirBranch ?? 1) === branch &&
        o.s <= -55 &&
        o.s + TRAM_LENGTH_M >= -208
      ) {
        return { id: o.id, entrySimSec: o.tiroirEntrySimSec ?? 0 };
      }
    }
    for (const a of this.aheadTrams) {
      if (
        (a.turnaroundPhase === 'SHUNT_TO_DEPARTURE' ||
          a.turnaroundPhase === 'IN_TIROIR' ||
          (branch === 1 && a.turnaroundPhase === 'FROM_DEPOT' && a.s >= -275)) &&
        (a.tiroirBranch ?? 1) === branch &&
        a.s - TRAM_LENGTH_M <= -55 &&
        a.s >= -275
      ) {
        return { id: a.id, entrySimSec: a.tiroirEntrySimSec ?? 0 };
      }
    }
    return null;
  }

  private isTerminusTiroirSlot1Occupied(termS: number, excludeTramId?: string): boolean {
    return this.isTerminusTiroirBranchOccupied(1, termS, excludeTramId);
  }

  private isTerminusTiroirSlot2Occupied(termS: number, excludeTramId?: string): boolean {
    return this.isTerminusTiroirBranchOccupied(2, termS, excludeTramId);
  }

  private isTerminusThroatBusy(termS: number, excludeTramId?: string): boolean {
    const cabPos = this.getCabWorldPositions();
    if (excludeTramId !== 'PLAYER' && !this.tram.onDepartureTrack && this.tram.terminusPhase !== 'TO_DEPOT') {
      const enteringThroat = cabPos.cabAS > termS + 11 && cabPos.cabBS < termS + 88;
      const exitingThroat =
        this.tram.terminusPhase === 'SHUNT_TO_DEPARTURE' && cabPos.cabBS <= termS + 105 && cabPos.cabAS > termS + 4;
      if (enteringThroat || exitingThroat) {
        return true;
      }
    }
    if (
      this.aheadTrams.some(
        (a) =>
          a.id !== excludeTramId &&
          a.turnaroundPhase !== 'TO_DEPOT' &&
          !a.useDiagonalTurnout &&
          a.s > termS + 11 &&
          a.s - TRAM_LENGTH_M < termS + 88
      )
    ) {
      return true;
    }
    if (
      this.oppositeTrams.some(
        (o) =>
          o.id !== excludeTramId &&
          o.turnaroundPhase === 'SHUNT_TO_DEPARTURE' &&
          o.s >= termS - 45 &&
          o.s + TRAM_LENGTH_M > termS + 4
      )
    ) {
      return true;
    }
    return false;
  }

  private isOriginTiroirClear(excludeTramId?: string): boolean {
    return !this.isOriginTiroirSlot1Occupied(excludeTramId) || !this.isOriginTiroirSlot2Occupied(excludeTramId);
  }

  private isOriginCompletelyEmpty(excludeTramId?: string): boolean {
    if (!this.isTrack1OriginDepartureClear(excludeTramId)) return false;
    if (
      this.isOriginTiroirSlot1Occupied(excludeTramId) ||
      this.isOriginTiroirSlot2Occupied(excludeTramId) ||
      this.isOriginThroatBusy(excludeTramId)
    ) {
      return false;
    }
    const cabPos = this.getCabWorldPositions();
    if (
      excludeTramId !== 'PLAYER' &&
      this.tram.terminusPhase !== 'TO_DEPOT' &&
      Math.min(cabPos.cabAS, cabPos.cabBS) <= 35 &&
      Math.max(cabPos.cabAS, cabPos.cabBS) >= -220
    ) {
      return false;
    }
    if (
      this.oppositeTrams.some(
        (o) =>
          o.id !== excludeTramId &&
          o.turnaroundPhase !== 'TO_DEPOT' &&
          o.s <= 10 &&
          o.s + TRAM_LENGTH_M >= -58
      )
    ) {
      return false;
    }
    if (
      this.aheadTrams.some(
        (a) =>
          a.id !== excludeTramId &&
          (a.turnaroundPhase === 'FROM_DEPOT' ||
            a.turnaroundPhase === 'IN_TIROIR' ||
            a.turnaroundPhase === 'SHUNT_TO_DEPARTURE') &&
          a.s >= -230
      )
    ) {
      return false;
    }
    return true;
  }

  public isOriginTiroirEntryOpen(excludeTramId = 'PLAYER'): boolean {
    return (
      !this.isTrafficInterruptedAt(-55) &&
      this.isOriginTiroirClear(excludeTramId) &&
      !this.isOriginThroatBusy(excludeTramId)
    );
  }

  public isCrossoverDiagonalBusy(sCenter: number, excludeTramId?: string): boolean {
    const cabPos = this.getCabWorldPositions();
    if (excludeTramId !== 'PLAYER') {
      const playerMinS = Math.min(cabPos.cabAS, cabPos.cabBS);
      const playerMaxS = Math.max(cabPos.cabAS, cabPos.cabBS);
      const inDiagS = playerMaxS >= sCenter - 82 && playerMinS <= sCenter + 60;
      const inDiagX =
        (cabPos.cabAX < -0.25 && cabPos.cabAX > -3.35) ||
        (cabPos.cabBX < -0.25 && cabPos.cabBX > -3.35);
      if (inDiagS && (inDiagX || this.tram.terminusPhase === 'SHUNT_TO_DEPARTURE')) {
        return true;
      }
      if (
        this.tram.activeCab === 'A' &&
        this.terminusSwitch?.aspect === 'ORANGE_DIAGONAL' &&
        Math.abs(this.terminusSwitch.switchEndS - sCenter) < 12 &&
        this.tram.s >= sCenter - 96 &&
        this.tram.s <= sCenter + 5
      ) {
        return true;
      }
      if (
        this.tram.activeCab === 'B' &&
        this.originSwitch?.aspect === 'ORANGE_DIAGONAL' &&
        Math.abs(this.originSwitch.switchEndS - sCenter) < 12 &&
        this.tram.s <= sCenter + 76 &&
        this.tram.s >= sCenter - 45
      ) {
        return true;
      }
    }
    if (
      this.aheadTrams.some((a) => {
        if (a.id === excludeTramId || !a.useDiagonalTurnout) return false;
        const targetS = a.turnoutTargetS ?? this.getLineTerminusS();
        return (
          Math.abs(targetS - sCenter) < 12 &&
          a.s >= sCenter - 96 &&
          a.s - TRAM_LENGTH_M <= sCenter + 15
        );
      })
    ) {
      return true;
    }
    if (
      this.oppositeTrams.some((o) => {
        if (o.id === excludeTramId || !o.useDiagonalTurnout) return false;
        const targetS = o.provisionalShortTurnS ?? o.turnoutTargetS ?? 0;
        return (
          Math.abs(targetS - sCenter) < 12 &&
          o.s <= sCenter + 76 &&
          o.s + TRAM_LENGTH_M >= sCenter - 45
        );
      })
    ) {
      return true;
    }
    return false;
  }

  public isTrack1ProvisionalTurnClear(tpS: number, excludeTramId?: string): boolean {
    if (this.isTrafficInterruptedAt(tpS - 45)) return false;
    if (this.isCrossoverDiagonalBusy(tpS, excludeTramId)) return false;
    const cabPos = this.getCabWorldPositions();
    if (
      excludeTramId !== 'PLAYER' &&
      (Math.abs(cabPos.cabAX) < 1.8 ||
        Math.abs(cabPos.cabBX) < 1.8 ||
        this.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM') &&
      Math.max(cabPos.cabAS, cabPos.cabBS) >= tpS - 62 &&
      Math.min(cabPos.cabAS, cabPos.cabBS) <= tpS + 25
    ) {
      return false;
    }
    if (
      this.aheadTrams.some(
        (a) =>
          a.id !== excludeTramId &&
          Math.abs(this.getAheadTramCenterX(a, a.s)) < 1.8 &&
          a.s >= tpS - 62 &&
          a.s - TRAM_LENGTH_M <= tpS + 25
      )
    ) {
      return false;
    }
    if (
      this.oppositeTrams.some(
        (o) =>
          o.id !== excludeTramId &&
          (o.turnaroundPhase === 'AT_DEPARTURE_PLATFORM' ||
            o.useDiagonalTurnout ||
            Math.abs(o.lateralX ?? -3.6) < 1.8) &&
          o.s >= tpS - 62 &&
          o.s <= tpS + 25
      )
    ) {
      return false;
    }
    return true;
  }

  public isTrack2TerminusDepartureClear(termS: number, excludeTramId?: string): boolean {
    if (this.isCrossoverDiagonalBusy(termS, excludeTramId)) return false;
    const cabPos = this.getCabWorldPositions();
    if (
      excludeTramId !== 'PLAYER' &&
      (((this.tram.terminusPhase === 'SHUNT_TO_DEPARTURE' ||
        this.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM') &&
        Math.max(cabPos.cabAS, cabPos.cabBS) >= termS - 60 &&
        Math.min(cabPos.cabAS, cabPos.cabBS) <= termS + 166) ||
        ((this.tram.onDepartureTrack || cabPos.cabAX < -1.8 || cabPos.cabBX < -1.8) &&
          Math.max(cabPos.cabAS, cabPos.cabBS) >= termS - 60 &&
          Math.min(cabPos.cabAS, cabPos.cabBS) <= termS + 45))
    ) {
      return false;
    }
    if (
      this.oppositeTrams.some(
        (o) =>
          o.id !== excludeTramId &&
          ((o.turnaroundPhase === 'SHUNT_TO_DEPARTURE' &&
            o.s >= termS - 60 &&
            o.s <= termS + 166) ||
            ((o.turnaroundPhase === 'AT_DEPARTURE_PLATFORM' ||
              o.useDiagonalTurnout ||
              (o.lateralX ?? -3.6) < -1.8) &&
              o.s >= termS - 60 &&
              o.s <= termS + 45))
      )
    ) {
      return false;
    }
    if (
      this.aheadTrams.some(
        (a) =>
          a.id !== excludeTramId &&
          a.s >= termS - 110 &&
          a.s <= termS + 166 &&
          (a.turnaroundPhase === 'SHUNT_TO_DEPARTURE' ||
            a.turnaroundPhase === 'AT_DEPARTURE_PLATFORM' ||
            (a.useDiagonalTurnout && a.s <= termS + 12))
      )
    ) {
      return false;
    }
    return true;
  }

  public getCrossoverSignals(): CrossoverSignalInfo[] {
    if (this.isSingleTrack) return [];
    const crossoverSet = new Set<string>(PROVISIONAL_CROSSOVER_STATION_IDS);
    const termS = this.getLineTerminusS();
    const list: CrossoverSignalInfo[] = [];

    for (const st of this.stations) {
      if (!crossoverSet.has(st.id)) continue;
      const vo1SignalS = st.s - 96;
      const vo2SignalS = st.s + 76;

      let vo1ActiveId: string | undefined;
      if (
        this.tram.activeCab === 'A' &&
        this.terminusSwitch &&
        Math.abs(this.terminusSwitch.switchEndS - st.s) < 12 &&
        this.terminusSwitch.aspect === 'ORANGE_DIAGONAL' &&
        this.tram.s >= st.s - 220 &&
        this.tram.s <= st.s + 5
      ) {
        vo1ActiveId = 'PLAYER';
      } else {
        const aDiag = this.aheadTrams.find(
          (a) =>
            a.useDiagonalTurnout &&
            Math.abs((a.turnoutTargetS ?? termS) - st.s) < 12 &&
            a.s >= st.s - 220 &&
            a.s <= st.s + 5
        );
        if (aDiag) vo1ActiveId = aDiag.id;
      }

      let vo2ActiveId: string | undefined;
      if (
        this.tram.activeCab === 'B' &&
        this.originSwitch &&
        Math.abs(this.originSwitch.switchEndS - st.s) < 12 &&
        this.originSwitch.aspect === 'ORANGE_DIAGONAL' &&
        this.tram.s <= st.s + 220 &&
        this.tram.s >= st.s - 45
      ) {
        vo2ActiveId = 'PLAYER';
      } else {
        const oDiag = this.oppositeTrams.find(
          (o) =>
            o.useDiagonalTurnout &&
            Math.abs((o.provisionalShortTurnS ?? o.turnoutTargetS ?? 0) - st.s) < 12 &&
            o.s <= st.s + 220 &&
            o.s >= st.s - 45
        );
        if (oDiag) vo2ActiveId = oDiag.id;
      }

      const vo1DiagActive = vo1ActiveId !== undefined;
      const vo2DiagActive = vo2ActiveId !== undefined;

      const vo1Blocked =
        (this.isTrafficInterruptedAt(st.s - 45) &&
          this.interruptionUpstreamTpId !== st.id) ||
        (vo1DiagActive && !this.isTrack2TerminusDepartureClear(st.s, vo1ActiveId));
      const vo2Blocked =
        (this.isTrafficInterruptedAt(st.s - 45) &&
          this.interruptionDownstreamTpId !== st.id) ||
        (vo2DiagActive && !this.isTrack1ProvisionalTurnClear(st.s, vo2ActiveId));

      const vo1Aspect: TerminusSwitchAspect = vo1Blocked
        ? 'RED_HORIZONTAL'
        : vo1DiagActive
          ? 'ORANGE_DIAGONAL'
          : 'GREEN_VERTICAL';
      const vo2Aspect: TerminusSwitchAspect = vo2Blocked
        ? 'RED_HORIZONTAL'
        : vo2DiagActive
          ? 'ORANGE_DIAGONAL'
          : 'GREEN_VERTICAL';

      list.push({
        stationId: st.id,
        stationName: st.name,
        s: st.s,
        vo1Aspect,
        vo2Aspect,
        vo1DiagActive,
        vo2DiagActive,
        vo1SignalS,
        vo2SignalS,
      });
    }
    return list;
  }

  private isTerminusTiroirClear(termS: number, excludeTramId?: string): boolean {
    return !this.isTerminusTiroirSlot1Occupied(termS, excludeTramId) || !this.isTerminusTiroirSlot2Occupied(termS, excludeTramId);
  }

  private isTerminusCompletelyEmpty(termS: number, excludeTramId?: string): boolean {
    if (!this.isTrack2TerminusDepartureClear(termS, excludeTramId)) return false;
    if (
      this.isTerminusTiroirSlot1Occupied(termS, excludeTramId) ||
      this.isTerminusTiroirSlot2Occupied(termS, excludeTramId) ||
      this.isTerminusThroatBusy(termS, excludeTramId)
    ) {
      return false;
    }
    const cabPos = this.getCabWorldPositions();
    if (
      excludeTramId !== 'PLAYER' &&
      this.tram.terminusPhase !== 'TO_DEPOT' &&
      Math.max(cabPos.cabAS, cabPos.cabBS) >= termS - 55 &&
      Math.min(cabPos.cabAS, cabPos.cabBS) <= termS + 210
    ) {
      return false;
    }
    if (
      this.aheadTrams.some(
        (a) =>
          a.id !== excludeTramId &&
          a.turnaroundPhase !== 'TO_DEPOT' &&
          a.s >= termS - 55 &&
          a.s - TRAM_LENGTH_M <= termS + 220
      )
    ) {
      return false;
    }
    if (
      this.oppositeTrams.some(
        (o) =>
          o.id !== excludeTramId &&
          (o.turnaroundPhase === 'FROM_DEPOT' ||
            o.turnaroundPhase === 'IN_TIROIR' ||
            o.turnaroundPhase === 'SHUNT_TO_DEPARTURE') &&
          o.s <= termS + 230
      )
    ) {
      return false;
    }
    return true;
  }

  private canTakeOrlyDiagonalTurnout(
    forDirection: 'TRACK1_FROM_ORIGIN' | 'TRACK2_FROM_TERMINUS',
    termS: number,
    estArrSec: number,
    estDepSec: number,
    excludeTramId?: string
  ): boolean {
    const cabPos = this.getCabWorldPositions();
    if (forDirection === 'TRACK2_FROM_TERMINUS') {
      if (!this.isTrack2TerminusDepartureClear(termS, excludeTramId)) return false;
      const sw = this.terminusSwitch;
      if (sw) {
        const bladesBusy =
          this.aheadTrams.some(
            (a) =>
              a.id !== excludeTramId &&
              (a.turnaroundPhase ?? 'NONE') !== 'TO_DEPOT' &&
              a.s > sw.s - 2 &&
              a.s - TRAM_LENGTH_M < sw.switchEndS + 2
          ) ||
          (excludeTramId !== 'PLAYER' &&
            this.tram.terminusPhase !== 'TO_DEPOT' &&
            Math.max(cabPos.cabAS, cabPos.cabBS) > sw.s - 2 &&
            Math.min(cabPos.cabAS, cabPos.cabBS) < sw.switchEndS + 2);
        if (bladesBusy) return false;
      }
      // Si une rame est déjà en tiroir/dépôt avec un départ imminent avant nous, on lui laisse le quai de départ
      const tiroirHasPriority =
        (excludeTramId !== 'PLAYER' &&
          !this.tram.onDepartureTrack &&
          this.tram.terminusPhase !== 'TO_DEPOT' &&
          this.tram.s >= termS + 2 &&
          (this.tram.returnDepartureSimSec ?? estArrSec) <= Math.max(estArrSec + 90, estDepSec - 25)) ||
        this.aheadTrams.some(
          (a) =>
            a.id !== excludeTramId &&
            !a.retiringToOrlyDepot &&
            (a.turnaroundPhase === 'IN_TIROIR' || a.turnaroundPhase === 'SHUNT_TO_DEPARTURE') &&
            (a.returnDepartureSimSec ?? estArrSec) <= Math.max(estArrSec + 90, estDepSec - 25)
        ) ||
        this.oppositeTrams.some(
          (o) =>
            o.id !== excludeTramId &&
            !o.retiringToOrlyDepot &&
            (o.turnaroundPhase === 'FROM_DEPOT' ||
              o.turnaroundPhase === 'IN_TIROIR' ||
              o.turnaroundPhase === 'SHUNT_TO_DEPARTURE') &&
            o.s <= termS + 245 &&
            (o.returnDepartureSimSec ?? estArrSec) <= Math.max(estArrSec + 90, estDepSec - 25)
        );
      if (tiroirHasPriority) return false;
      return true;
    }

    if (!this.isTrack1OriginDepartureClear(excludeTramId)) return false;
    const sw = this.originSwitch;
    if (sw) {
      const bladesBusy =
        this.oppositeTrams.some(
          (o) =>
            o.id !== excludeTramId &&
            (o.turnaroundPhase ?? 'NONE') !== 'TO_DEPOT' &&
            o.s < sw.s + 2 &&
            o.s + TRAM_LENGTH_M > sw.switchEndS - 2
        ) ||
        (excludeTramId !== 'PLAYER' &&
          this.tram.terminusPhase !== 'TO_DEPOT' &&
          Math.min(cabPos.cabAS, cabPos.cabBS) < sw.s + 2 &&
          Math.max(cabPos.cabAS, cabPos.cabBS) > sw.switchEndS - 2);
      if (bladesBusy) return false;
    }
    const tiroirHasPriority =
      (excludeTramId !== 'PLAYER' &&
        !this.tram.onDepartureTrack &&
        this.tram.terminusPhase !== 'TO_DEPOT' &&
        this.tram.s <= -2 &&
        (this.tram.returnDepartureSimSec ?? estArrSec) <= Math.max(estArrSec + 90, estDepSec - 25)) ||
      this.oppositeTrams.some(
        (o) =>
          o.id !== excludeTramId &&
          !o.retiringToOrlyDepot &&
          (o.turnaroundPhase === 'IN_TIROIR' || o.turnaroundPhase === 'SHUNT_TO_DEPARTURE') &&
          (o.returnDepartureSimSec ?? estArrSec) <= Math.max(estArrSec + 90, estDepSec - 25)
      ) ||
      this.aheadTrams.some(
        (a) =>
          a.id !== excludeTramId &&
          !a.retiringToOrlyDepot &&
          (a.turnaroundPhase === 'FROM_DEPOT' ||
            a.turnaroundPhase === 'IN_TIROIR' ||
            a.turnaroundPhase === 'SHUNT_TO_DEPARTURE') &&
          a.s >= -280 &&
          (a.returnDepartureSimSec ?? estArrSec) <= Math.max(estArrSec + 90, estDepSec - 25)
      );
    if (tiroirHasPriority) return false;
    return true;
  }

  private shouldUseTerminusFastDiagonal(
    forDirection: 'TRACK1_FROM_ORIGIN' | 'TRACK2_FROM_TERMINUS',
    termS: number,
    estArrSec: number,
    excludeTramId?: string,
    retiringToDepot = false
  ): boolean {
    if (retiringToDepot) return false;

    const hwSec = this.getEffectiveHeadwayPhysicalSec();
    const lastDep =
      forDirection === 'TRACK1_FROM_ORIGIN'
        ? this.lastTrack1DepartSimSec
        : this.lastTrack2DepartSimSec;
    const nextSlot =
      forDirection === 'TRACK1_FROM_ORIGIN'
        ? this.nextTrack1SlotSimSec
        : this.nextTrack2SlotSimSec;
    const estReadySec = estArrSec + 18;
    const estDepSec = Math.max(
      estReadySec,
      lastDep + hwSec,
      nextSlot > estArrSec - 30 ? nextSlot : 0
    );

    const isOrlyEnd =
      (forDirection === 'TRACK2_FROM_TERMINUS' &&
        this.direction === 'SOUTHBOUND' &&
        termS === this.routeLengthM) ||
      (forDirection === 'TRACK1_FROM_ORIGIN' && this.direction === 'NORTHBOUND');

    if (isOrlyEnd) {
      if (!this.canTakeOrlyDiagonalTurnout(forDirection, termS, estArrSec, estDepSec, excludeTramId)) {
        return false;
      }
      const orlyS = this.routeLengthM;
      const anyReadyForOrlyDep =
        forDirection === 'TRACK2_FROM_TERMINUS'
          ? this.oppositeTrams.some(
              (o) =>
                o.id !== excludeTramId &&
                !o.retiringToOrlyDepot &&
                (o.turnaroundPhase === 'AT_DEPARTURE_PLATFORM' ||
                  o.turnaroundPhase === 'SHUNT_TO_DEPARTURE' ||
                  o.turnaroundPhase === 'IN_TIROIR') &&
                o.s >= orlyS - 65
            )
          : this.aheadTrams.some(
              (a) =>
                a.id !== excludeTramId &&
                !a.retiringToOrlyDepot &&
                (a.turnaroundPhase === 'AT_DEPARTURE_PLATFORM' ||
                  a.turnaroundPhase === 'SHUNT_TO_DEPARTURE' ||
                  a.turnaroundPhase === 'IN_TIROIR') &&
                a.s <= 65
            );
      return (
        !anyReadyForOrlyDep ||
        estDepSec - estArrSec <= Math.max(this.sandbox.fastClockEnabled ? 85 : 480, hwSec * 1.45) ||
        estArrSec - lastDep >= hwSec * 0.25
      );
    }

    const isTermEmpty =
      forDirection === 'TRACK2_FROM_TERMINUS'
        ? this.isTerminusCompletelyEmpty(termS, excludeTramId)
        : this.isOriginCompletelyEmpty(excludeTramId);
    if (!isTermEmpty) return false;

    return (
      estDepSec - estArrSec <= Math.max(this.sandbox.fastClockEnabled ? 55 : 300, hwSec * 1.05) ||
      estArrSec - lastDep >= hwSec * 0.35
    );
  }

  private hasOrlyDepotLeadBusy(): boolean {
    const isDepotPhase = (phase?: string) =>
      phase === 'FROM_DEPOT' || phase === 'TO_DEPOT';
    if (isDepotPhase(this.tram.terminusPhase)) return true;
    return (
      this.oppositeTrams.some((o) => isDepotPhase(o.turnaroundPhase)) ||
      this.aheadTrams.some((a) => isDepotPhase(a.turnaroundPhase))
    );
  }

  private computeOrlyDepotDepartureSlot(
    forDirection: 'TRACK1_FROM_ORIGIN' | 'TRACK2_FROM_TERMINUS'
  ): number {
    const now = this.telemetry.simTimeSec;
    const hwSec = this.getEffectiveHeadwayPhysicalSec();
    const earliestReadySec = now + 125;
    const termS = this.getLineTerminusS();
    const lastDep =
      forDirection === 'TRACK1_FROM_ORIGIN'
        ? this.lastTrack1DepartSimSec
        : this.lastTrack2DepartSimSec;
    const existingSlots: number[] = [];

    if (forDirection === 'TRACK1_FROM_ORIGIN') {
      for (const a of this.aheadTrams) {
        if (a.retiringToOrlyDepot || a.turnaroundPhase === 'TO_DEPOT') continue;
        if (a.s <= 45 && a.returnDepartureSimSec && a.returnDepartureSimSec > now - 10) {
          existingSlots.push(a.returnDepartureSimSec);
        }
      }
      for (const o of this.oppositeTrams) {
        if (o.retiringToOrlyDepot || o.turnaroundPhase === 'TO_DEPOT') continue;
        if (o.s <= 260 && o.returnDepartureSimSec && o.returnDepartureSimSec > now - 10) {
          existingSlots.push(o.returnDepartureSimSec);
        }
      }
      if (this.tram.activeCab === 'A' && this.tram.s <= 45 && this.tram.returnDepartureSimSec && this.tram.returnDepartureSimSec > now - 10) {
        existingSlots.push(this.tram.returnDepartureSimSec);
      }
    } else {
      for (const o of this.oppositeTrams) {
        if (o.retiringToOrlyDepot || o.turnaroundPhase === 'TO_DEPOT') continue;
        if (o.s >= termS - 65 && o.returnDepartureSimSec && o.returnDepartureSimSec > now - 10) {
          existingSlots.push(o.returnDepartureSimSec);
        }
      }
      for (const a of this.aheadTrams) {
        if (a.retiringToOrlyDepot || a.turnaroundPhase === 'TO_DEPOT') continue;
        if (a.s >= termS - 260 && a.returnDepartureSimSec && a.returnDepartureSimSec > now - 10) {
          existingSlots.push(a.returnDepartureSimSec);
        }
      }
      if (this.tram.s >= termS - 65 && this.tram.returnDepartureSimSec && this.tram.returnDepartureSimSec > now - 10) {
        existingSlots.push(this.tram.returnDepartureSimSec);
      }
    }

    existingSlots.sort((x, y) => x - y);
    const minDepotStep = Math.max(this.sandbox.fastClockEnabled ? 22 : 90, hwSec * 0.85);
    let cursor = Math.max(earliestReadySec, lastDep + minDepotStep);
    for (const s of existingSlots) {
      if (s - cursor >= hwSec * 0.72) {
        break;
      }
      cursor = Math.max(cursor, s + minDepotStep);
    }

    const baseSlot =
      forDirection === 'TRACK1_FROM_ORIGIN'
        ? this.nextTrack1SlotSimSec
        : this.nextTrack2SlotSimSec;
    if (existingSlots.length === 0) {
      cursor = Math.max(cursor, lastDep + hwSec, baseSlot);
    }
    const aligned = Math.max(earliestReadySec, Math.ceil(cursor / 15) * 15);
    if (forDirection === 'TRACK1_FROM_ORIGIN') {
      this.nextTrack1SlotSimSec = Math.max(this.nextTrack1SlotSimSec, aligned + hwSec);
    } else {
      this.nextTrack2SlotSimSec = Math.max(this.nextTrack2SlotSimSec, aligned + hwSec);
    }
    return aligned;
  }

  public isTerminusTiroirEntryOpen(termS: number, excludeTramId = 'PLAYER'): boolean {
    return (
      !this.isTrafficInterruptedAt(termS + 5) &&
      this.isTerminusTiroirClear(termS, excludeTramId) &&
      !this.isTerminusThroatBusy(termS, excludeTramId)
    );
  }

  public getTerminusTiroirEntryAspect(termS: number, excludeTramId = 'PLAYER'): TerminusSwitchAspect {
    if (this.isTrafficInterruptedAt(termS + 5)) return 'RED_HORIZONTAL';
    if (this.isTerminusThroatBusy(termS, excludeTramId)) return 'RED_HORIZONTAL';
    const b1Occ = this.isTerminusTiroirSlot1Occupied(termS, excludeTramId);
    const b2Occ = this.isTerminusTiroirSlot2Occupied(termS, excludeTramId);
    const requiresBranch1 =
      (excludeTramId === 'PLAYER' &&
        (this.playerLockedToOrlyDepot || this.playerRoutedToOrlyDepot) &&
        this.direction === 'SOUTHBOUND') ||
      (excludeTramId !== 'PLAYER' &&
        this.direction === 'SOUTHBOUND' &&
        Boolean(this.aheadTrams.find((a) => a.id === excludeTramId)?.retiringToOrlyDepot));
    if (requiresBranch1) {
      return b1Occ ? 'RED_HORIZONTAL' : 'GREEN_VERTICAL';
    }
    if (b1Occ && b2Occ) return 'RED_HORIZONTAL';
    if (!b1Occ) return 'GREEN_VERTICAL';
    return 'ORANGE_DIAGONAL';
  }

  public getOriginTiroirEntryAspect(excludeTramId = 'PLAYER'): TerminusSwitchAspect {
    if (this.isTrafficInterruptedAt(-55)) return 'RED_HORIZONTAL';
    if (this.isOriginThroatBusy(excludeTramId)) return 'RED_HORIZONTAL';
    const b1Occ = this.isOriginTiroirSlot1Occupied(excludeTramId);
    const b2Occ = this.isOriginTiroirSlot2Occupied(excludeTramId);
    const requiresBranch1 =
      (excludeTramId === 'PLAYER' &&
        (this.playerLockedToOrlyDepot || this.playerRoutedToOrlyDepot) &&
        this.direction === 'NORTHBOUND') ||
      (excludeTramId !== 'PLAYER' &&
        this.direction === 'NORTHBOUND' &&
        Boolean(this.oppositeTrams.find((o) => o.id === excludeTramId)?.retiringToOrlyDepot));
    if (requiresBranch1) {
      return b1Occ ? 'RED_HORIZONTAL' : 'GREEN_VERTICAL';
    }
    if (b1Occ && b2Occ) return 'RED_HORIZONTAL';
    if (!b1Occ) return 'GREEN_VERTICAL';
    return 'ORANGE_DIAGONAL';
  }

  private hasTerminusArrivalBlockage(termS: number, excludeTramId?: string): { onPlatform: boolean; inThroat: boolean } {
    const cabPos = this.getCabWorldPositions();
    let onPlatform = false;
    let inThroat = false;
    if (
      excludeTramId !== 'PLAYER' &&
      !this.tram.onDepartureTrack &&
      Math.abs(cabPos.cabAX) < 1.8 &&
      cabPos.cabAS >= termS - 46 &&
      cabPos.cabBS <= termS + 10
    ) {
      if (cabPos.cabAS > termS + 2) inThroat = true;
      else onPlatform = true;
    }
    for (const a of this.aheadTrams) {
      if (a.id === excludeTramId || a.useDiagonalTurnout || a.turnaroundPhase === 'TO_DEPOT') continue;
      if (a.s >= termS - 46 && a.s - TRAM_LENGTH_M <= termS + 10) {
        if (a.s > termS + 2 && a.s <= termS + 12) inThroat = true;
        else if (a.s <= termS + 2) onPlatform = true;
      }
    }
    return { onPlatform, inThroat };
  }

  private hasOriginArrivalBlockage(excludeTramId?: string): { onPlatform: boolean; inThroat: boolean } {
    const cabPos = this.getCabWorldPositions();
    let onPlatform = false;
    let inThroat = false;
    if (
      excludeTramId !== 'PLAYER' &&
      !this.tram.onDepartureTrack &&
      cabPos.cabBX < -1.8 &&
      cabPos.cabBS <= 2 &&
      cabPos.cabAS >= -56
    ) {
      if (cabPos.cabBS < -47) inThroat = true;
      else onPlatform = true;
    }
    for (const o of this.oppositeTrams) {
      if (o.id === excludeTramId || o.useDiagonalTurnout || o.turnaroundPhase === 'TO_DEPOT') continue;
      if (o.s <= 2 && o.s + TRAM_LENGTH_M >= -56) {
        if (o.s < -47 && o.s >= -58) inThroat = true;
        else if (o.s >= -47) onPlatform = true;
      }
    }
    return { onPlatform, inThroat };
  }

  public isTerminusTiroirBranchExitOpen(termS: number, branch: 1 | 2, excludeTramId = 'PLAYER'): boolean {
    if (this.isTrafficInterruptedAt(termS + 5)) return false;
    if (!this.isTrack2TerminusDepartureClear(termS, excludeTramId)) return false;
    if (this.isTerminusThroatBusy(termS, excludeTramId)) return false;
    const arr = this.hasTerminusArrivalBlockage(termS, excludeTramId);
    if (arr.inThroat) return false;

    // Détection d'occupation globale des 2 tiroirs sans exclusion d'aucun tram
    const occ1 = this.getTerminusTiroirOccupant(termS, 1);
    const occ2 = this.getTerminusTiroirOccupant(termS, 2);

    if (occ1 && occ2 && occ1.id !== occ2.id) {
      // Les deux tiroirs sont pleins : priorité absolue FIFO à la rame arrivée en premier
      const priorityBranch: 1 | 2 = occ1.entrySimSec <= occ2.entrySimSec ? 1 : 2;
      if (branch !== priorityBranch) {
        return false;
      }
    }

    return true;
  }

  public isOriginTiroirBranchExitOpen(branch: 1 | 2, excludeTramId = 'PLAYER'): boolean {
    if (this.isTrafficInterruptedAt(-55)) return false;
    if (!this.isTrack1OriginDepartureClear(excludeTramId)) return false;
    if (this.isOriginThroatBusy(excludeTramId)) return false;
    const arr = this.hasOriginArrivalBlockage(excludeTramId);
    if (arr.inThroat) return false;

    // Détection d'occupation globale des 2 tiroirs sans exclusion d'aucun tram
    const occ1 = this.getOriginTiroirOccupant(1);
    const occ2 = this.getOriginTiroirOccupant(2);

    if (occ1 && occ2 && occ1.id !== occ2.id) {
      // Les deux tiroirs sont pleins : priorité absolue FIFO à la rame arrivée en premier
      const priorityBranch: 1 | 2 = occ1.entrySimSec <= occ2.entrySimSec ? 1 : 2;
      if (branch !== priorityBranch) {
        return false;
      }
    }

    return true;
  }

  private updateStationVoiceAnnouncements() {
    if (
      this.sandbox.timeScale >= 12 ||
      this.sandbox.stationVoiceEnabled === false ||
      this.tram.controlMode !== 'WALKING' ||
      this.walk.insideTram
    ) {
      return;
    }
    let nearestSt: RouteStation | null = null;
    let minD = 85;
    for (let i = 0; i < this.stations.length; i++) {
      const st = this.stations[i];
      const d = Math.abs(st.s - 23 - this.walk.s);
      if (d < minD) {
        minD = d;
        nearestSt = st;
      }
    }
    if (!nearestSt) return;
    const platX = nearestSt.platformSide === 'RIGHT' ? 2.8 : -2.8;
    const stationSource: SpeechSourceSpec = {
      kind: 'STATION_PA',
      worldS: nearestSt.s,
      worldX: platX,
      maxDistM: 75,
    };
    const siel = this.getStationSielInfo(nearestSt.id);
    const provName = this.pccRegulation.provisionalTerminusName;
    const provId = this.pccRegulation.provisionalTerminusId;
    const provSt = provId ? this.stationById.get(provId) : undefined;
    const isProvActive =
      this.pccRegulation.mode === 'PROVISIONAL_TERMINUS' && Boolean(provName && provSt);
    const disruptKey = `${this.pccRegulation.mode}|${provId ?? ''}|${siel.lineDisruptionMessage ?? ''}`;
    let spokeProvOnChange = false;
    if (disruptKey !== this.lastStationVoiceDisruptKey) {
      this.lastStationVoiceDisruptKey = disruptKey;
      if (this.pccRegulation.mode === 'TRAFFIC_INTERRUPTED') {
        audioEngine.speakAnnouncement(
          'Information voyageurs : en raison d’un incident sur la ligne, le trafic est actuellement interrompu.',
          true,
          false,
          0.9,
          stationSource
        );
      } else if (isProvActive && provName && provSt) {
        if (nearestSt.order < provSt.order) {
          const nextEntry = siel.dir1Arrivals.find((a) => !a.delayed && a.etaMinutes > 0);
          const waitText = nextEntry
            ? `prochain train dans ${nextEntry.etaMinutes === 1 ? '1 minute' : `${nextEntry.etaMinutes} minutes`}`
            : 'prochain train prochainement';
          if (nextEntry) {
            this.stationVoiceSpokenThresholds.set(`${nearestSt.id}:dir1`, nextEntry.etaMinutes);
          }
          spokeProvOnChange = true;
          audioEngine.speakAnnouncement(
            `Terminus provisoire ${provName}, ${waitText}.`,
            true,
            false,
            0.9,
            stationSource
          );
        }
      } else if (siel.lineDisruptionMessage && !this.lineDisruption?.isRecovery) {
        audioEngine.speakAnnouncement(siel.lineDisruptionMessage, true, false, 0.9, stationSource);
      }
    }
    const milestones = [14, 10, 7, 4, 1];
    const checkDir = (
      dirKey: string,
      label: string,
      first?: StationArrivalEntry,
      provisionalLabel?: string
    ) => {
      if (!first || first.delayed || first.atPlatform || first.approaching || first.departingImminent) return;
      const eta = first.etaMinutes;
      if (!milestones.includes(eta)) return;
      const mapKey = `${nearestSt!.id}:${dirKey}`;
      if (this.stationVoiceSpokenThresholds.get(mapKey) === eta) return;
      this.stationVoiceSpokenThresholds.set(mapKey, eta);
      const minText = eta === 1 ? '1 minute' : `${eta} minutes`;
      const isTerminus = nearestSt!.order === 1 || nearestSt!.order === this.stations.length;
      const phrase = provisionalLabel
        ? `Terminus provisoire ${provisionalLabel}, prochain train dans ${minText}.`
        : isTerminus
          ? `Départ direction ${label} dans ${minText}.`
          : `Direction ${label}, prochain tramway dans ${minText}.`;
      audioEngine.speakAnnouncement(phrase, true, false, 0.9, stationSource);
    };
    if (this.isSingleTrack) {
      const nextSingle = siel.combinedArrivals?.[0];
      if (nextSingle) {
        checkDir('single', nextSingle.destinationLabel || siel.dir1Label, nextSingle);
      }
    } else {
      if (nearestSt.order < this.stations.length) {
        if (isProvActive && provSt && provName) {
          if (nearestSt.order < provSt.order && !spokeProvOnChange) {
            checkDir('dir1', provName, siel.dir1Arrivals[0], provName);
          }
        } else {
          checkDir('dir1', siel.dir1Label, siel.dir1Arrivals[0]);
        }
      }
      if (nearestSt.order > 1) {
        checkDir('dir2', siel.dir2Label, siel.dir2Arrivals[0]);
      }
    }
  }

  private updateAiWalkingSpatialAudio() {
    if (this.tram.controlMode !== 'WALKING') return;
    for (const opp of this.oppositeTrams) {
      const isMoving = opp.speedMs > 0.4;
      const wasMoving = this.aiTramWasMoving.get(opp.id) ?? false;
      const oppAudio = this.getTramSpatialAudio(opp.s + TRAM_LENGTH_M, opp.s, opp.lateralX ?? -3.6, 85);
      if (oppAudio.gain > 0.03) {
        if (!wasMoving && isMoving) {
          audioEngine.playParkingBrakeRelease(oppAudio.gain, oppAudio.pan);
        } else if (wasMoving && !isMoving && opp.speedMs < 0.1) {
          audioEngine.playBrakeStopSqueak(oppAudio.gain, oppAudio.pan);
        }
      }
      this.aiTramWasMoving.set(opp.id, isMoving);
    }
    for (const ahead of this.aheadTrams) {
      const isMoving = ahead.speedMs > 0.4;
      const wasMoving = this.aiTramWasMoving.get(ahead.id) ?? false;
      const aheadAudio = this.getTramSpatialAudio(ahead.s, ahead.s - TRAM_LENGTH_M, ahead.lateralX ?? 0, 85);
      if (aheadAudio.gain > 0.03) {
        if (!wasMoving && isMoving) {
          audioEngine.playParkingBrakeRelease(aheadAudio.gain, aheadAudio.pan);
        } else if (wasMoving && !isMoving && ahead.speedMs < 0.1) {
          audioEngine.playBrakeStopSqueak(aheadAudio.gain, aheadAudio.pan);
        }
      }
      this.aiTramWasMoving.set(ahead.id, isMoving);
    }
  }

  public formatClockHhMm(simTimeSec: number): string {
    const clockSec = this.simSecToClockSec(simTimeSec);
    const totalSec =
      ((Math.round(this.startMinuteOfDay * 60 + clockSec) % 86400) + 86400) % 86400;
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    return `${String(h).padStart(2, '0')}h${String(m).padStart(2, '0')}`;
  }

  public getCanonicalStationDest(st: RouteStation | undefined): string {
    if (!st) {
      if (this.lineId === 'T14') {
        return this.direction === 'SOUTHBOUND' ? 'Crécy-la-Chapelle' : 'Esbly';
      }
      return this.direction === 'SOUTHBOUND' ? 'Orly T4' : "Place d'Italie";
    }
    if (st.id === 'aeroport-orly-t4') return 'Orly T4';
    if (st.id === 'place-ditalie') return "Place d'Italie";
    if (st.id === 'porte-de-choisy') return 'Porte de Choisy';
    return st.name;
  }

  public getCanonicalForwardDest(): string {
    if (
      this.pccRegulation.mode === 'PROVISIONAL_TERMINUS' &&
      this.pccRegulation.provisionalTerminusName
    ) {
      return this.pccRegulation.provisionalTerminusName;
    }
    return this.getCanonicalStationDest(this.getLineTerminusStation());
  }

  public getCanonicalReverseDest(): string {
    return this.getCanonicalStationDest(this.stations[0]);
  }

  private getOppScheduleElapsedAt(s: number): number {
    const totalRunSec =
      this.stations.length > 0
        ? this.stations[this.stations.length - 1].scheduledArrivalSec
        : 2400;
    return Math.max(0, totalRunSec - getScheduledTimeAtPosition(this.stations, s));
  }

  private getSielClockLabel(): string {
    const totalSec =
      ((Math.round(this.startMinuteOfDay * 60 + this.telemetry.clockTimeSec) % 86400) + 86400) %
      86400;
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    return `${String(h).padStart(2, '0')}H${String(m).padStart(2, '0')}`;
  }

  private computeRegulatedDepartureSec(
    forDirection: 'TRACK1_FROM_ORIGIN' | 'TRACK2_FROM_TERMINUS',
    scheduleDelaySec: number,
    termS: number,
    minLayoverSec = 18
  ): number {
    if (this.isSingleTrack) {
      return this.computeT14TerminusDepSec(forDirection, minLayoverSec);
    }
    const now = this.telemetry.simTimeSec;
    const headwaySec = this.getEffectiveHeadwayPhysicalSec();
    const cabPos = this.getCabWorldPositions();
    const earliestReadySec = now + Math.max(10, minLayoverSec);
    let gapM = 99999;
    let latestReservedSlotSec =
      forDirection === 'TRACK1_FROM_ORIGIN'
        ? this.lastTrack1DepartSimSec
        : this.lastTrack2DepartSimSec;

    if (forDirection === 'TRACK1_FROM_ORIGIN') {
      for (const a of this.aheadTrams) {
        if ((a.turnaroundPhase ?? 'NONE') === 'NONE' && a.s > 25) {
          gapM = Math.min(gapM, a.s - TRAM_LENGTH_M);
        }
        if (a.returnDepartureSimSec && a.s <= 40) {
          latestReservedSlotSec = Math.max(latestReservedSlotSec, a.returnDepartureSimSec);
        }
      }
      for (const o of this.oppositeTrams) {
        if (o.returnDepartureSimSec && o.s <= 40) {
          latestReservedSlotSec = Math.max(latestReservedSlotSec, o.returnDepartureSimSec);
        }
      }
      if (this.tram.activeCab === 'A' && Math.abs(cabPos.cabAX) < 1.8 && this.tram.s > 25) {
        gapM = Math.min(gapM, cabPos.cabBS);
      }
      if (this.tram.returnDepartureSimSec && this.tram.s <= 45) {
        latestReservedSlotSec = Math.max(latestReservedSlotSec, this.tram.returnDepartureSimSec);
      }
    } else {
      for (const o of this.oppositeTrams) {
        if ((o.turnaroundPhase ?? 'NONE') === 'NONE' && o.s < termS - 65) {
          gapM = Math.min(gapM, termS - 45 - (o.s + TRAM_LENGTH_M));
        }
        if (o.returnDepartureSimSec && o.s >= termS - 65) {
          latestReservedSlotSec = Math.max(latestReservedSlotSec, o.returnDepartureSimSec);
        }
      }
      for (const a of this.aheadTrams) {
        if (a.returnDepartureSimSec && a.s >= termS - 65) {
          latestReservedSlotSec = Math.max(latestReservedSlotSec, a.returnDepartureSimSec);
        }
      }
      if (this.tram.activeCab === 'B' && cabPos.cabBX < -1.8 && this.tram.s < termS - 65) {
        gapM = Math.min(gapM, termS - 45 - cabPos.cabAS);
      }
      if (this.tram.returnDepartureSimSec && this.tram.s >= termS - 65) {
        latestReservedSlotSec = Math.max(latestReservedSlotSec, this.tram.returnDepartureSimSec);
      }
    }

    const lastDepartSimSec =
      forDirection === 'TRACK1_FROM_ORIGIN'
        ? this.lastTrack1DepartSimSec
        : this.lastTrack2DepartSimSec;
    const estLeadGapSec = Math.min(Math.max(0, gapM) / 8.8, Math.max(0, now - lastDepartSimSec));
    const depStation =
      forDirection === 'TRACK1_FROM_ORIGIN'
        ? this.stations[0]
        : this.stations.find((st) => Math.abs(st.s - termS) < 15) ?? this.getLineTerminusStation();
    let queuedCount = 0;
    if (forDirection === 'TRACK1_FROM_ORIGIN') {
      for (const a of this.aheadTrams) {
        if (a.s <= 55 && a.turnaroundPhase && a.turnaroundPhase !== 'NONE') queuedCount++;
      }
      for (const o of this.oppositeTrams) {
        if (o.s <= 260) queuedCount++;
      }
    } else {
      for (const o of this.oppositeTrams) {
        if (o.s >= termS - 65 && o.turnaroundPhase && o.turnaroundPhase !== 'NONE') queuedCount++;
      }
      for (const a of this.aheadTrams) {
        if (a.s >= termS - 260) queuedCount++;
      }
    }

    const severeFloor = 600;
    const severeDelaySec = Math.max(severeFloor, headwaySec * 1.85);
    const actualHoleSec = now - lastDepartSimSec;
    const severeDelayOrHole =
      scheduleDelaySec >= severeFloor ||
      actualHoleSec >= severeDelaySec ||
      estLeadGapSec >= severeDelaySec ||
      (this.lineDisruption !== null && actualHoleSec >= Math.max(severeFloor, headwaySec * 1.6));
    const heavySurge = depStation ? depStation.platformPassengers >= 42 : false;
    const earlyReliefCooldownUntil =
      forDirection === 'TRACK1_FROM_ORIGIN'
        ? this.track1EarlyReliefCooldownUntil
        : this.track2EarlyReliefCooldownUntil;
    const recoveryCooldownUntil =
      forDirection === 'TRACK1_FROM_ORIGIN'
        ? this.track1RecoveryCooldownUntil
        : this.track2RecoveryCooldownUntil;
    const batchUsed =
      forDirection === 'TRACK1_FROM_ORIGIN'
        ? this.track1RecoveryBatchUsed
        : this.track2RecoveryBatchUsed;

    const allowLargeDelayRecovery =
      severeDelayOrHole &&
      (heavySurge || queuedCount >= 1) &&
      now >= earlyReliefCooldownUntil &&
      now >= recoveryCooldownUntil &&
      batchUsed < 2;

    if (allowLargeDelayRecovery) {
      // Règle 4 : Gros retard (10–15+ min) + afflux -> 2 à 3 rames maximum rapprochées, puis retour immédiat à la fréquence normale
      const nextBatchUsed = batchUsed + 1;
      if (forDirection === 'TRACK1_FROM_ORIGIN') {
        this.track1RecoveryBatchUsed = nextBatchUsed >= 2 ? 0 : nextBatchUsed;
        if (nextBatchUsed >= 2) {
          this.track1RecoveryCooldownUntil = now + headwaySec * 1.75;
        }
      } else {
        this.track2RecoveryBatchUsed = nextBatchUsed >= 2 ? 0 : nextBatchUsed;
        if (nextBatchUsed >= 2) {
          this.track2RecoveryCooldownUntil = now + headwaySec * 1.75;
        }
      }

      const recoverySpacingSec = Math.max(
        48,
        Math.round(headwaySec * 0.36)
      );
      const leaderLeftRecently = latestReservedSlotSec >= now - 15 || actualHoleSec < headwaySec;
      const candidateSlot = leaderLeftRecently
        ? Math.max(earliestReadySec, latestReservedSlotSec + recoverySpacingSec)
        : earliestReadySec;
      const snapSec = 15;
      const roundedSlot = Math.max(earliestReadySec, Math.round(candidateSlot / snapSec) * snapSec);
      const isTrailingRecovery = roundedSlot - Math.max(lastDepartSimSec, latestReservedSlotSec) < headwaySec * 0.68;

      if (forDirection === 'TRACK1_FROM_ORIGIN') {
        this.lastTrack1RecoveryBatch = isTrailingRecovery;
        this.nextTrack1SlotSimSec = roundedSlot + headwaySec;
      } else {
        this.lastTrack2RecoveryBatch = isTrailingRecovery;
        this.nextTrack2SlotSimSec = roundedSlot + headwaySec;
      }
      return roundedSlot;
    }

    // Règles 1 & 2 : Respect strict de la fréquence configurée, attente patiente à quai sans départs en chaîne
    if (!severeDelayOrHole) {
      if (forDirection === 'TRACK1_FROM_ORIGIN') {
        this.track1RecoveryBatchUsed = 0;
      } else {
        this.track2RecoveryBatchUsed = 0;
      }
    }

    const baseGridCursor =
      forDirection === 'TRACK1_FROM_ORIGIN' ? this.nextTrack1SlotSimSec : this.nextTrack2SlotSimSec;
    const minAntiChainAnchor =
      now < earlyReliefCooldownUntil ? lastDepartSimSec + headwaySec : earliestReadySec;
    const maxSensibleCursor = Math.max(
      earliestReadySec,
      lastDepartSimSec + headwaySec,
      latestReservedSlotSec + headwaySec
    );
    const cappedGridCursor = Math.min(baseGridCursor, maxSensibleCursor);
    const nextGridSlot = Math.max(
      earliestReadySec,
      minAntiChainAnchor,
      latestReservedSlotSec + headwaySec,
      cappedGridCursor
    );
    const snapSec = 15;
    let alignedSlot = Math.max(earliestReadySec, Math.round(nextGridSlot / snapSec) * snapSec);
    if (queuedCount <= 1) {
      alignedSlot = Math.min(
        alignedSlot,
        Math.max(
          earliestReadySec,
          now + Math.max(headwaySec * 1.45, 360)
        )
      );
    }
    if (forDirection === 'TRACK1_FROM_ORIGIN') {
      this.lastTrack1RecoveryBatch = false;
      this.nextTrack1SlotSimSec = alignedSlot + headwaySec;
    } else {
      this.lastTrack2RecoveryBatch = false;
      this.nextTrack2SlotSimSec = alignedSlot + headwaySec;
    }
    return alignedSlot;
  }

  private getLinePositionForRelTime(relSec: number): number | null {
    if (this.stations.length < 2) return null;
    const minT = this.stations[0].scheduledDepartureSec;
    const maxT = this.stations[this.stations.length - 1].scheduledArrivalSec;
    if (relSec < minT || relSec > maxT) return null;
    for (let i = 0; i < this.stations.length - 1; i++) {
      const cur = this.stations[i];
      const next = this.stations[i + 1];
      if (relSec <= cur.scheduledDepartureSec) return cur.s;
      if (relSec <= next.scheduledArrivalSec) {
        const span = Math.max(1, next.scheduledArrivalSec - cur.scheduledDepartureSec);
        const frac = Math.max(0, Math.min(1, (relSec - cur.scheduledDepartureSec) / span));
        return cur.s + (next.s - cur.s) * frac;
      }
    }
    return this.stations[this.stations.length - 1].s;
  }

  private getTargetTotalFleetCount(): number {
    if (this.isSingleTrack) return 1;
    const firstDep = this.stations[0]?.scheduledDepartureSec ?? 0;
    const lastArr = this.stations[this.stations.length - 1]?.scheduledArrivalSec ?? 2400;
    const oneWaySec = Math.max(1200, lastArr - firstDep);
    const hwSec = Math.max(120, this.getEffectiveHeadwayPhysicalSec());
    const totalCycleSec = oneWaySec * 2 + Math.max(420, hwSec * 1.8);
    return Math.max(8, Math.min(28, Math.ceil(totalCycleSec / hwSec)));
  }

  private initOppositeTrams(playerStartS: number) {
    const destLabel = this.getCanonicalReverseDest();
    const headwaySec = this.getEffectiveHeadwayPhysicalSec();
    const origDep = this.stations[0]?.scheduledDepartureSec ?? 0;
    const termArr = this.stations[this.stations.length - 1]?.scheduledArrivalSec ?? 2400;
    const totalRunSec = Math.max(1200, termArr - origDep);
    this.oppositeTrams = [];

    if (this.isSingleTrack || this.isFirstMorningDepotStart()) {
      return;
    }

    // Espacement temporel exact par 1×headway (décalé d'un demi-intervalle du sens Voie 1) sur toute la ligne
    for (let k = 0; k < 22; k++) {
      const elapsedSec = (k + 0.5) * headwaySec;
      if (elapsedSec > totalRunSec - 35) break;
      const track1RelTime = termArr - elapsedSec;
      const s = this.getLinePositionForRelTime(track1RelTime);
      if (s === null || s < 90 || s > this.routeLengthM - 135) continue;
      if (this.oppositeTrams.some((o) => Math.abs(o.s - s) < 120)) continue;
      const progressFrac = Math.max(0, Math.min(1, (this.routeLengthM - s) / this.routeLengthM));
      this.oppositeTrams.push({
        id: `opp-${this.aiSeq++}`,
        s,
        speedMs: 11.5,
        doorState: 'CLOSED' as const,
        dwellTimer: 0,
        lastServedStationId: null,
        headlights: true,
        braking: false,
        destinationLabel: destLabel,
        delayedReason: null,
        delayTimer: 0,
        aiIncidentChoice: null,
        aiCautionSpeedKmh: null,
        aiCautionTimer: 0,
        signalWaitSec: 0,
        turnaroundPhase: 'NONE',
        turnaroundTimer: 0,
        returnDepartureSimSec: null,
        useDiagonalTurnout: false,
        turnoutTargetS: null,
        lateralX: getOppositeTrackCenterOffsetAt(this.stations, s),
        tailLateralX: getOppositeTrackCenterOffsetAt(this.stations, s + TRAM_LENGTH_M),
        passengerCount: Math.min(265, Math.round(45 + progressFrac * 165 + (k % 3) * 12)),
        maxPassengers: 300,
        scheduleLeadSec: elapsedSec,
        scheduleDelaySec: 0,
      });
    }

    // Une rame prête au quai de départ Voie 2 au terminus aval pour assurer le tout premier créneau
    const termPlatS = this.routeLengthM - TRAM_LENGTH_M;
    if (
      playerStartS < this.routeLengthM - 140 &&
      !this.oppositeTrams.some((o) => o.s >= termPlatS - 85)
    ) {
      const firstDep2 = Math.max(25, Math.round(headwaySec * 0.5));
      this.oppositeTrams.push({
        id: `opp-${this.aiSeq++}`,
        s: termPlatS,
        speedMs: 0,
        doorState: 'OPEN',
        dwellTimer: 10,
        lastServedStationId: null,
        headlights: true,
        braking: false,
        destinationLabel: destLabel,
        delayedReason: null,
        delayTimer: 0,
        aiIncidentChoice: null,
        aiCautionSpeedKmh: null,
        aiCautionTimer: 0,
        signalWaitSec: 0,
        turnaroundPhase: 'AT_DEPARTURE_PLATFORM',
        turnaroundTimer: 8,
        returnDepartureSimSec: firstDep2,
        useDiagonalTurnout: false,
        turnoutTargetS: this.routeLengthM,
        lateralX: -3.6,
        tailLateralX: -3.6,
        passengerCount: 28,
        maxPassengers: 300,
        scheduleLeadSec: 0,
        scheduleDelaySec: 0,
      });
      this.lastTrack2DepartSimSec = firstDep2 - headwaySec;
      this.nextTrack2SlotSimSec = firstDep2 + headwaySec;
    } else {
      this.lastTrack2DepartSimSec = -Math.round(headwaySec * 0.5);
      this.nextTrack2SlotSimSec = Math.round(headwaySec * 0.5);
    }
  }

  private notifyBotIncidentDecision(
    tramLabel: string,
    sPos: number,
    incidentTitle: string,
    choiceLabel: string
  ) {
    if (Math.abs(sPos - this.tram.s) > 360 || this.aiIncidentCooldownSec > 0) return;
    this.aiIncidentCooldownSec = 26;
    const msg = `PCC ${this.lineId} · ${tramLabel} (${incidentTitle}) : choix IA → ${choiceLabel}`;
    this.pccMessage = {
      id: this.bannerSeq++,
      text: msg,
      expiresAt: this.telemetry.simTimeSec + 7.0,
    };
    this.pushToast(msg, 'INFO');
  }

  private rollBotStationIncident(
    tramLabel: string,
    sPos: number,
    stationName: string,
    paxCount: number,
    platformPax: number,
    boarded: number,
    isHub: boolean
  ): {
    delayTimer: number;
    delayedReason: string | null;
    aiIncidentChoice: string | null;
    aiCautionSpeedKmh: number | null;
    aiCautionTimer: number;
  } {
    if (!this.sandbox.autoIncidentsEnabled || (this.sandbox.incidentFrequency ?? 'NORMAL') === 'OFF') {
      return {
        delayTimer: 0,
        delayedReason: null,
        aiIncidentChoice: null,
        aiCautionSpeedKmh: null,
        aiCautionTimer: 0,
      };
    }

    const incScale =
      this.sandbox.incidentFrequency === 'HIGH'
        ? 1.9
        : this.sandbox.incidentFrequency === 'LOW'
          ? 0.42
          : 1.0;
    const overloaded = paxCount >= 265 || platformPax > 8 || boarded > 52;
    const doorChance = (overloaded ? 0.045 : 0.006) * incScale;
    const roll = Math.random();

    if (roll < doorChance) {
      const useIsolate = overloaded && Math.random() < 0.45;
      const choiceLabel = useIsolate
        ? 'Isolation vantail au carré (P4)'
        : 'Réarmement boucle portes depuis cabine';
      const delayTimer = useIsolate ? 9 + Math.random() * 4 : 5 + Math.random() * 3.5;
      const delayedReason = overloaded
        ? `Rame bondée à ${stationName} : ${choiceLabel}`
        : `Défaut porte à ${stationName} : ${choiceLabel}`;
      this.notifyBotIncidentDecision(tramLabel, sPos, 'Défaut porte IA', choiceLabel);
      return {
        delayTimer,
        delayedReason,
        aiIncidentChoice: choiceLabel,
        aiCautionSpeedKmh: null,
        aiCautionTimer: 0,
      };
    }

    const rareChance = (isHub && paxCount > 45 ? 0.004 : paxCount > 45 ? 0.0015 : 0) * incScale;
    if (roll < doorChance + rareChance) {
      if (Math.random() < 0.55) {
        // Malaise voyageur à bord : l'IA choisit secours à quai ou poursuite sous vigilance
        const waitSamu = Math.random() < 0.58;
        if (waitSamu) {
          const choiceLabel = 'Secours SAMU / Secouriste à quai';
          this.notifyBotIncidentDecision(tramLabel, sPos, `Malaise à ${stationName}`, choiceLabel);
          return {
            delayTimer: 11 + Math.random() * 5,
            delayedReason: `Malaise voyageur (${stationName}) : prise en charge à quai`,
            aiIncidentChoice: choiceLabel,
            aiCautionSpeedKmh: null,
            aiCautionTimer: 0,
          };
        }
        const choiceLabel = 'Poursuite régulée sous vigilance (40 km/h)';
        this.notifyBotIncidentDecision(tramLabel, sPos, `Malaise à ${stationName}`, choiceLabel);
        return {
          delayTimer: 3.0,
          delayedReason: `Malaise voyageur (${stationName}) : vigilance 40 km/h`,
          aiIncidentChoice: choiceLabel,
          aiCautionSpeedKmh: 40,
          aiCautionTimer: 16,
        };
      }

      // Colis suspect : l'IA choisit levée de doute à quai ou appel salle
      const agentCheck = Math.random() < 0.55;
      if (agentCheck) {
        const choiceLabel = 'Levée de doute agent RATP à quai';
        this.notifyBotIncidentDecision(tramLabel, sPos, `Bagage oublié (${stationName})`, choiceLabel);
        return {
          delayTimer: 8 + Math.random() * 4,
          delayedReason: `Bagage oublié (${stationName}) : levée de doute à quai`,
          aiIncidentChoice: choiceLabel,
          aiCautionSpeedKmh: null,
          aiCautionTimer: 0,
        };
      }
      const choiceLabel = 'Appel salle & surveillance caméra (40 km/h)';
      this.notifyBotIncidentDecision(tramLabel, sPos, `Bagage oublié (${stationName})`, choiceLabel);
      return {
        delayTimer: 2.5,
        delayedReason: null,
        aiIncidentChoice: choiceLabel,
        aiCautionSpeedKmh: 40,
        aiCautionTimer: 14,
      };
    }

    return {
      delayTimer: 0,
      delayedReason: null,
      aiIncidentChoice: null,
      aiCautionSpeedKmh: null,
      aiCautionTimer: 0,
    };
  }

  private resolveBotBlockedSituation(
    tramLabel: string,
    sPos: number,
    blockingIx: IntersectionState | null,
    blockingScene: VisibleIncidentScene | null
  ): {
    delayTimerDelta: number;
    delayedReason?: string | null;
    aiIncidentChoice?: string | null;
    aiCautionSpeedKmh?: number | null;
    aiCautionTimer?: number;
    clearedWait: boolean;
  } | null {
    if (blockingScene && blockingScene.kind === 'BLOCKING_VEHICLE') {
      const cautiousPass = Math.random() < 0.6;
      blockingScene.phase = 'CLEARING';
      if (cautiousPass) {
        blockingScene.totalSec = 14;
        blockingScene.remainingSec = 14;
        const choice = 'Franchissement à vue 15 km/h + Gong';
        this.notifyBotIncidentDecision(tramLabel, sPos, blockingScene.label, choice);
        return {
          delayTimerDelta: 0,
          delayedReason: null,
          aiIncidentChoice: choice,
          aiCautionSpeedKmh: 15,
          aiCautionTimer: 14,
          clearedWait: true,
        };
      }
      blockingScene.totalSec = 6;
      blockingScene.remainingSec = 6;
      const choice = 'Attente dégagement police / conducteur';
      this.notifyBotIncidentDecision(tramLabel, sPos, blockingScene.label, choice);
      return {
        delayTimerDelta: 5.5,
        delayedReason: `${blockingScene.label} : dégagement en cours`,
        aiIncidentChoice: choice,
        aiCautionSpeedKmh: null,
        aiCautionTimer: 0,
        clearedWait: true,
      };
    }

    if (!blockingIx) return null;

    if (this.openSignalStrandedIxId === blockingIx.id) {
      let honkedAny = false;
      for (const v of blockingIx.vehicles) {
        if (v.strandedOnRails) {
          v.honkedAt = true;
          honkedAny = true;
        }
      }
      if (!honkedAny) {
        this.openSignalStrandedIxId = null;
        this.openSignalStrandedHonks = 0;
      } else {
        const hAudio = this.getPointSpatialAudio(blockingIx.s, 0, 140);
        if (hAudio.gain > 0.03) audioEngine.playHorn(hAudio.gain, hAudio.pan);
      }
      const choice = 'Klaxon prolongé — dégagement véhicule';
      this.notifyBotIncidentDecision(tramLabel, sPos, `Voie engagée (${blockingIx.name})`, choice);
      return {
        delayTimerDelta: 0,
        aiIncidentChoice: choice,
        clearedWait: true,
      };
    }

    if (this.blockingCarIxId === blockingIx.id) {
      this.blockingCarTimer = Math.min(this.blockingCarTimer, 0.8);
      const gAudio = this.getPointSpatialAudio(blockingIx.s, 0, 110);
      if (gAudio.gain > 0.03) audioEngine.playGong(gAudio.gain, gAudio.pan);
      const choice = 'Gong préventif + appel PCC';
      this.notifyBotIncidentDecision(tramLabel, sPos, `Gabarit engagé (${blockingIx.name})`, choice);
      return {
        delayTimerDelta: 0,
        aiIncidentChoice: choice,
        clearedWait: true,
      };
    }

    if ((blockingIx.faultTimer ?? 0) > 0) {
      const writtenOrder = Math.random() < 0.68;
      if (writtenOrder) {
        const choice = 'Ordre écrit PCC (20 km/h)';
        this.notifyBotIncidentDecision(tramLabel, sPos, `Signal HS (${blockingIx.name})`, choice);
        return {
          delayTimerDelta: 0,
          delayedReason: null,
          aiIncidentChoice: choice,
          aiCautionSpeedKmh: 20,
          aiCautionTimer: 15,
          clearedWait: true,
        };
      }
      blockingIx.faultTimer = Math.min(blockingIx.faultTimer ?? 4.5, 4.2);
      const choice = 'Réarmement armoire SLT via PCC';
      this.notifyBotIncidentDecision(tramLabel, sPos, `Signal HS (${blockingIx.name})`, choice);
      return {
        delayTimerDelta: 4.2,
        delayedReason: `Défaut signal ${blockingIx.name} : réarmement SLT`,
        aiIncidentChoice: choice,
        aiCautionSpeedKmh: null,
        aiCautionTimer: 0,
        clearedWait: true,
      };
    }

    return null;
  }

  private updateOppositeTrams(dt: number) {
    if (this.isSingleTrack) {
      this.oppositeTrams = [];
      return;
    }
    const isTrafficSuspendedGlobal = this.pccRegulation.mode === 'TRAFFIC_INTERRUPTED';
    const isLineDisrupted =
      this.pccRegulation.mode === 'DISRUPTED_ANNOUNCED' ||
      this.pccRegulation.mode === 'PROVISIONAL_TERMINUS';
    const cabPos = this.getCabWorldPositions();
    const origStation = this.stations[0];
    const track1DestLabel = this.getCanonicalForwardDest();
    const track2DestLabel = this.getCanonicalReverseDest();
    const convertedToAheadIds = new Set<string>();
    const newlyConvertedAhead: AheadTram[] = [];

    const provTermS = this.pccRegulation.provisionalTerminusS;
    let activeZoneNeedsOppReturn = false;
    if (provTermS !== null) {
      const activeTargetFleet = Math.max(
        4,
        Math.round(this.getTargetTotalFleetCount() * (provTermS / Math.max(1, this.routeLengthM)))
      );
      const activeNonInterrupted =
        (this.tram.s <= provTermS + 25 ? 1 : 0) +
        this.aheadTrams.filter(
          (a) => !a.inInterruptedZone && !a.retiringToOrlyDepot && (a.turnaroundPhase ?? 'NONE') !== 'TO_DEPOT'
        ).length +
        this.oppositeTrams.filter(
          (o) => !o.inInterruptedZone && !o.retiringToOrlyDepot && (o.turnaroundPhase ?? 'NONE') !== 'TO_DEPOT'
        ).length;
      const activeTrack2Count = this.oppositeTrams.filter(
        (o) => !o.inInterruptedZone && (o.turnaroundPhase ?? 'NONE') === 'NONE' && o.s <= provTermS + 2
      ).length;
      activeZoneNeedsOppReturn =
        activeNonInterrupted < activeTargetFleet ||
        activeTrack2Count < Math.max(2, Math.ceil(activeTargetFleet * 0.45));
    }

    for (let idx = 0; idx < this.oppositeTrams.length; idx++) {
      const opp = this.oppositeTrams[idx];
      const prevS = opp.s;
      const tramLabel = `Rame V2 #${opp.id.replace('opp-', '')}`;

      // Souffle Doppler & onde aérodynamique cabine au croisement d'une rame opposée (en poste de conduite)
      const relDistS = Math.abs(opp.s - this.tram.s);
      if (this.tram.controlMode === 'DRIVING') {
        if (relDistS < 12 && !this.passedOppWhooshIds.has(opp.id)) {
          const combinedKmh = opp.speedMs * 3.6 + this.tram.speedKmh;
          if (combinedKmh > 24 && Math.abs((opp.lateralX ?? -3.6) - this.tram.lateralX) > 1.5) {
            this.passedOppWhooshIds.add(opp.id);
            const oppLateral = opp.lateralX ?? -3.6;
            const pushSign = oppLateral < this.tram.lateralX ? 1 : -1;
            const cabPan = Math.max(
              -0.9,
              Math.min(0.9, (oppLateral < this.tram.lateralX ? -0.78 : 0.78) * (this.tram.activeCab === 'B' ? -1 : 1))
            );
            audioEngine.playPassingTramWhoosh(combinedKmh, 1.0, cabPan);
            this.oppPassShakeTimer = 0.55;
            this.oppPassRollImpulse = pushSign * Math.min(0.014, (combinedKmh / 100) * 0.012);
            this.rollVel += pushSign * 0.042;
          }
        } else if (relDistS > 65 && this.passedOppWhooshIds.has(opp.id)) {
          this.passedOppWhooshIds.delete(opp.id);
        }
      }

      if ((opp.aiCautionTimer ?? 0) > 0) {
        opp.aiCautionTimer = Math.max(0, (opp.aiCautionTimer ?? 0) - dt);
        if (opp.aiCautionTimer <= 0) {
          opp.aiCautionSpeedKmh = null;
          if (opp.aiIncidentChoice === 'Ordre écrit PCC (20 km/h)') {
            opp.aiIncidentChoice = null;
          }
        }
      }
      if ((opp.delayTimer ?? 0) > 0 && opp.doorState === 'CLOSED') {
        opp.delayTimer = Math.max(0, (opp.delayTimer ?? 0) - dt);
        if (opp.delayTimer <= 0) {
          opp.delayedReason = null;
          opp.aiIncidentChoice = null;
        }
      }

      const phase = opp.turnaroundPhase ?? 'NONE';
      const oppHwSec = this.getEffectiveHeadwayPhysicalSec();
      const lastCalcOpp = this.schedDelayCalcAtSec.get(opp.id) ?? -999;
      if (opp.scheduleDelaySec === undefined || Math.abs(this.telemetry.simTimeSec - lastCalcOpp) >= 2.0) {
        this.schedDelayCalcAtSec.set(opp.id, this.telemetry.simTimeSec);
        if (phase === 'NONE') {
          const curOppSched =
            this.telemetry.simTimeSec + (opp.scheduleLeadSec ?? 0) - this.getOppScheduleElapsedAt(opp.s);
          const { gapFrontSec } = this.computeHeadwayNeighbors(2, opp.id, opp.s);
          opp.scheduleDelaySec = this.computeEffectiveSpacingDelaySec(
            curOppSched + (opp.delayTimer ?? 0),
            gapFrontSec,
            oppHwSec
          );
        } else if (opp.returnDepartureSimSec != null) {
          opp.scheduleDelaySec = this.roundDelayToMinuteSec(
            Math.max(0, this.telemetry.simTimeSec - opp.returnDepartureSimSec)
          );
        } else {
          opp.scheduleDelaySec = this.roundDelayToMinuteSec(opp.delayTimer ?? 0);
        }
      }
      if ((opp.plannedHoldSec ?? 0) > 0) {
        opp.plannedHoldSec = Math.max(0, (opp.plannedHoldSec ?? 0) - dt);
      }
      if (phase === 'NONE' && opp.doorState === 'CLOSED' && opp.speedMs < 0.25 && (opp.delayTimer ?? 0) <= 0) {
        opp.closedStallSec = (opp.closedStallSec ?? 0) + dt;
      } else {
        opp.closedStallSec = 0;
      }
      const oppTermS = opp.provisionalShortTurnS ?? opp.turnoutTargetS ?? this.getLineTerminusS();
      const activeTermS = oppTermS;
      const oppHasPersonalTp = opp.provisionalShortTurnS != null;

      if (opp.damaged) {
        opp.speedMs = 0;
        opp.braking = true;
        opp.delayTimer = Math.max(0, (opp.delayTimer ?? 0) - dt);
        continue;
      }

      // Gestion du retournement physique au terminus opposé (sortie tiroir ou départ), TP individuel et à l'origine (s = 0)
      if (phase !== 'NONE') {
        if (phase === 'SHUNT_TO_DEPARTURE') {
          // Rame convertie au terminus : sort du tiroir en reculant (-s) sur la diagonale de sortie jusqu'au quai de départ (termS - 45)
          const targetDepS = activeTermS - 45;
          const dist = Math.max(0, opp.s - targetDepS);
          const shuntMaxMs = 5.6;
          if (dist <= 0.6) {
            opp.s = targetDepS;
            opp.speedMs = 0;
            opp.braking = false;
            opp.turnaroundPhase = 'AT_DEPARTURE_PLATFORM';
            opp.useDiagonalTurnout = false;
            opp.doorState = 'OPENING';
            opp.dwellTimer = 10;
            opp.turnaroundTimer = 9.0;
            if (!opp.damaged) {
              opp.delayTimer = 0;
              opp.delayedReason = null;
              opp.aiIncidentChoice = null;
            }
            opp.plannedHoldSec = 0;
            opp.signalWaitSec = 0;
            const delayEst = (opp.delayTimer ?? 0) + (opp.scheduleLeadSec ?? 0);
            const hwSecDep = this.getEffectiveHeadwayPhysicalSec();
            const minSafeDep = this.telemetry.simTimeSec + 16;
            const minAfterLastDep =
              this.lastTrack2DepartSimSec +
              Math.max(90, hwSecDep * 0.65);
            const hasEarlierOppSlot = this.oppositeTrams.some(
              (other) =>
                other !== opp &&
                other.s >= activeTermS - 75 &&
                other.returnDepartureSimSec != null &&
                other.returnDepartureSimSec > this.telemetry.simTimeSec + 5
            );
            const existingTooFar =
              opp.returnDepartureSimSec != null &&
              !hasEarlierOppSlot &&
              opp.returnDepartureSimSec - this.telemetry.simTimeSec >
                Math.max(hwSecDep * 1.75, 420);
            opp.returnDepartureSimSec =
              opp.returnDepartureSimSec != null && !existingTooFar
                ? Math.max(opp.returnDepartureSimSec, minSafeDep, minAfterLastDep)
                : this.computeRegulatedDepartureSec(
                    'TRACK2_FROM_TERMINUS',
                    delayEst,
                    activeTermS,
                    16
                  );
            if (this.lastTrack2RecoveryBatch && (opp.recoveryRegulationMode ?? 'NONE') === 'NONE') {
              opp.recoveryRegulationMode =
                this.recoveryAssignSeq++ % 2 === 0 ? 'RECOVER_HOLD' : 'RECOVER_SLOW';
              opp.recoveryHoldStopsLeft = 2 + (this.recoveryAssignSeq % 2);
            }
            opp.destinationLabel = track2DestLabel;
          } else {
            const req = Math.sqrt(2 * 1.1 * dist);
            if (opp.speedMs > req + 0.1) {
              opp.braking = true;
              opp.speedMs = Math.max(0, opp.speedMs - 1.4 * dt);
            } else {
              opp.braking = false;
              opp.speedMs = Math.min(shuntMaxMs, req, opp.speedMs + 0.9 * dt);
            }
            opp.s = Math.max(targetDepS, opp.s - opp.speedMs * dt);
          }
          opp.lateralX = this.getOppositeTramCenterX(opp, opp.s);
          opp.tailLateralX = this.getOppositeTramCenterX(opp, opp.s + TRAM_LENGTH_M);
          continue;
        }

        if (phase === 'AT_DEPARTURE_PLATFORM') {
          // Attente au quai départ du terminus (embarquement + régulation SAEIV)
          opp.speedMs = 0;
          opp.braking = false;
          opp.lateralX = this.getOppositeTramCenterX(opp, opp.s);
          opp.tailLateralX = this.getOppositeTramCenterX(opp, opp.s + TRAM_LENGTH_M);
          if (!opp.damaged && (opp.delayTimer ?? 0) > 0) {
            opp.delayTimer = Math.max(0, (opp.delayTimer ?? 0) - dt);
            if (opp.delayTimer <= 0) {
              opp.aiIncidentChoice = null;
              if (opp.delayedReason && !opp.delayedReason.startsWith('Régulation SAEIV')) {
                opp.delayedReason = null;
              }
            }
          }
          if (opp.turnaroundTimer !== undefined && opp.turnaroundTimer > 0) {
            opp.turnaroundTimer = Math.max(0, opp.turnaroundTimer - dt);
          }
          const boardTermSt =
            this.stations.find((st) => Math.abs(st.s - activeTermS) < 12) ??
            this.getLineTerminusStation();
          const depDue = opp.returnDepartureSimSec ?? this.telemetry.simTimeSec;
          const remainingRegSec = depDue - this.telemetry.simTimeSec;

          if (opp.doorState === 'OPENING') {
            if (!Number.isFinite(opp.dwellTimer) || opp.dwellTimer > 11.5) opp.dwellTimer = 10.5;
            opp.dwellTimer -= dt;
            if (opp.dwellTimer <= 8.5) {
              opp.doorState = 'OPEN';
              if (!opp.alightBeforeBoardPending) {
                const freeCap = opp.maxPassengers ?? 300;
                const fromPlat = Math.min(freeCap, boardTermSt.platformPassengers);
                boardTermSt.platformPassengers = Math.max(0, boardTermSt.platformPassengers - fromPlat);
                this.refreshStationDynamicMeta(boardTermSt);
                const targetBoard = Math.max(
                  fromPlat,
                  Math.min(freeCap, 32 + Math.floor(Math.random() * 48))
                );
                opp.passengerCount = Math.max(opp.passengerCount ?? 0, targetBoard);
              }
            }
            continue;
          }
          if (opp.doorState === 'OPEN') {
            if (opp.alightBeforeBoardPending) {
              if ((opp.turnaroundTimer ?? 0) > 4.6) {
                opp.passengerCount = Math.max(0, Math.round((opp.passengerCount ?? 0) - 95 * dt));
                continue;
              }
              opp.alightBeforeBoardPending = false;
              const freeCap = opp.maxPassengers ?? 300;
              const fromPlat = Math.min(freeCap, boardTermSt.platformPassengers);
              boardTermSt.platformPassengers = Math.max(0, boardTermSt.platformPassengers - fromPlat);
              this.refreshStationDynamicMeta(boardTermSt);
              opp.passengerCount = Math.max(
                fromPlat,
                Math.min(freeCap, 28 + Math.floor(Math.random() * 42))
              );
            }
            if (this.isTrafficInterruptedAt(opp.s) || (opp.turnaroundTimer ?? 0) > 0 || remainingRegSec > 6.0) {
              if (remainingRegSec > 12) {
                opp.delayedReason = 'Régulation SAEIV : attente horaire départ';
              }
              continue;
            }
            opp.delayedReason = null;
            opp.doorState = 'CLOSING';
            opp.dwellTimer = 6.0;
            if (this.sandbox.timeScale <= 20) {
              const sa = this.getTramSpatialAudio(opp.s + TRAM_LENGTH_M, opp.s, opp.lateralX ?? -3.6, 75);
              if (sa.gain > 0.04) audioEngine.playDoorChime(true, sa.gain, this.sandbox.timeScale, sa.pan);
            }
            continue;
          }
          if (opp.doorState === 'CLOSING') {
            if (!Number.isFinite(opp.dwellTimer) || opp.dwellTimer > 6.5) opp.dwellTimer = 6.0;
            opp.dwellTimer -= dt;
            if (opp.dwellTimer <= 0) {
              opp.dwellTimer = 0;
              opp.doorState = 'CLOSED';
            }
            continue;
          }
          // Portes fermées : vérifie que l'aval est dégagé avant de s'élancer en ligne
          if (!this.isTrafficInterruptedAt(opp.s)) {
            if (!opp.damaged) opp.delayTimer = 0;
            opp.delayedReason = null;
            opp.closedStallSec = 0;
            opp.lastServedStationId = boardTermSt.id;
            boardTermSt.lastServedOppSimSec = this.telemetry.simTimeSec;
            this.lastTrack2DepartSimSec = this.telemetry.simTimeSec;
            opp.turnaroundPhase = 'NONE';
            opp.useDiagonalTurnout = false;
            opp.turnoutTargetS = null;
            opp.returnDepartureSimSec = null;
            opp.scheduleLeadSec =
              this.getOppScheduleElapsedAt(opp.s) - this.telemetry.simTimeSec;
          }
          continue;
        }

        if (phase === 'AT_ARRIVAL_PLATFORM') {
          // Arrêt d'arrivée au terminus origine (s = -45) ou TP individuel Voie 2 : dépose complète de tous les voyageurs
          opp.speedMs = 0;
          opp.braking = false;
          opp.lateralX = this.getOppositeTramCenterX(opp, opp.s);
          opp.tailLateralX = this.getOppositeTramCenterX(opp, opp.s + TRAM_LENGTH_M);
          if (opp.returnDepartureSimSec === null || opp.returnDepartureSimSec === undefined) {
            if (opp.retiringToOrlyDepot && this.direction === 'NORTHBOUND') {
              opp.returnDepartureSimSec = null;
            } else {
              const totalRunSec = this.getOppScheduleElapsedAt(0);
              const oppDelayEst =
                this.telemetry.simTimeSec + (opp.scheduleLeadSec ?? 0) - totalRunSec;
              opp.returnDepartureSimSec = oppHasPersonalTp
                ? this.telemetry.simTimeSec + 16
                : this.computeRegulatedDepartureSec(
                    'TRACK1_FROM_ORIGIN',
                    oppDelayEst,
                    this.getLineTerminusS(),
                    opp.useDiagonalTurnout ? 18 : 52
                  );
            }
          }
          if (opp.doorState !== 'CLOSED') {
            opp.dwellTimer -= dt;
            if (opp.doorState === 'OPENING' && opp.dwellTimer <= 4.6) {
              opp.doorState = 'OPEN';
              opp.passengerCount = 0;
            } else if (opp.doorState === 'OPEN' && opp.dwellTimer <= 0) {
              opp.doorState = 'CLOSING';
              opp.dwellTimer = 6.0;
              if (this.sandbox.timeScale <= 20) {
                const sa = this.getTramSpatialAudio(opp.s + TRAM_LENGTH_M, opp.s, opp.lateralX ?? -3.6, 75);
                if (sa.gain > 0.04) audioEngine.playDoorChime(true, sa.gain, this.sandbox.timeScale, sa.pan);
              }
            } else if (opp.doorState === 'CLOSING' && opp.dwellTimer <= 0) {
              opp.dwellTimer = 0;
              opp.doorState = 'CLOSED';
            }
            continue;
          }
          if (opp.useDiagonalTurnout || oppHasPersonalTp) {
            // Déjà sur la voie de départ Voie 1 à [tpS - 45, tpS] ou [-45, 0] : conversion directe en rame montante
            const newId = `ahead-${this.aiSeq++}`;
            if (this.walk.insideTram && this.walk.ridingTramId === opp.id) {
              this.walk.ridingTramId = newId;
            }
            const nextNoseS = opp.s + TRAM_LENGTH_M;
            const depSec = oppHasPersonalTp
              ? this.telemetry.simTimeSec + 14
              : opp.returnDepartureSimSec ??
                this.computeRegulatedDepartureSec(
                  'TRACK1_FROM_ORIGIN',
                  opp.scheduleLeadSec ?? 0,
                  this.getLineTerminusS(),
                  18
                );
            const isRec1 = !oppHasPersonalTp && this.lastTrack1RecoveryBatch;
            const recMode1 = isRec1
              ? (this.recoveryAssignSeq++ % 2 === 0 ? 'RECOVER_HOLD' : 'RECOVER_SLOW')
              : 'NONE';
            const recStops1 = isRec1 ? 2 + (this.recoveryAssignSeq % 2) : 0;
            newlyConvertedAhead.push({
              id: newId,
              s: nextNoseS,
              speedMs: 0,
              doorState: 'OPENING',
              dwellTimer: 10,
              lastServedStationId: null,
              braking: false,
              delayedReason: null,
              delayTimer: 0,
              destinationLabel: track1DestLabel,
              scheduleLeadSec: oppHasPersonalTp
                ? getScheduledTimeAtPosition(this.stations, nextNoseS) - this.telemetry.simTimeSec
                : 0,
              passengerCount: 0,
              maxPassengers: opp.maxPassengers ?? 300,
              turnaroundPhase: 'AT_DEPARTURE_PLATFORM',
              turnaroundTimer: 8.5,
              returnDepartureSimSec: depSec,
              useDiagonalTurnout: false,
              turnoutTargetS: oppHasPersonalTp ? activeTermS : 0,
              shortTurnStationId: null,
              shortTurnStationName: null,
              provisionalShortTurnS: null,
              paceMode: opp.paceMode ?? 'NORMAL',
              skipNextStop: false,
              skipTargetStationId: null,
              skipTargetStationName: null,
              lateralX: 0,
              tailLateralX: 0,
              recoveryRegulationMode: recMode1,
              recoveryHoldStopsLeft: recStops1,
            });
            convertedToAheadIds.add(opp.id);
            continue;
          }
          // Non aiguillée en diagonale : attend qu'un des deux tiroirs parallèles et la zone d'aiguillage soient libres
          const slot1Busy = this.isOriginTiroirSlot1Occupied(opp.id);
          const depotNeedsBranch1 = Boolean(opp.retiringToOrlyDepot && this.direction === 'NORTHBOUND');
          if (this.isOriginTiroirEntryOpen(opp.id) && (!depotNeedsBranch1 || !slot1Busy)) {
            opp.tiroirBranch = depotNeedsBranch1 || !slot1Busy ? 1 : 2;
            opp.turnaroundPhase = 'SHUNT_TO_TIROIR';
            opp.tiroirEntrySimSec = this.telemetry.simTimeSec;
            opp.delayedReason = null;
          } else {
            opp.delayedReason = 'Attente libération tiroir origine';
          }
          continue;
        }

        if (phase === 'FROM_DEPOT') {
          // Sortie du dépôt d'Orly vers le tiroir 1 (tête opp.s = activeTermS + 103, queue à +148)
          const tiroirTargetS = activeTermS + 103;
          const waitSpotS = activeTermS + 226;
          const retiringBlocking =
            this.aheadTrams.some(
              (a) => a.turnaroundPhase === 'TO_DEPOT' && a.s >= activeTermS + 100 && a.s <= activeTermS + 430
            ) ||
            (this.tram.terminusPhase === 'TO_DEPOT' && this.tram.s >= activeTermS + 100);
          const outsideJunction = opp.s > activeTermS + 222;
          const entryBlocked =
            outsideJunction &&
            (this.isTerminusTiroirSlot1Occupied(activeTermS, opp.id) ||
              this.isTerminusThroatBusy(activeTermS, opp.id) ||
              retiringBlocking);
          const effTargetS = entryBlocked ? waitSpotS : tiroirTargetS;
          const dist = Math.max(0, opp.s - effTargetS);
          const shuntMaxMs = 5.2;
          if (!outsideJunction && !opp.tiroirEntrySimSec) {
            opp.tiroirEntrySimSec = this.telemetry.simTimeSec;
          }
          if (!entryBlocked && dist <= 0.6) {
            opp.s = tiroirTargetS;
            opp.speedMs = 0;
            opp.braking = false;
            opp.turnaroundPhase = 'IN_TIROIR';
            opp.tiroirBranch = 1;
            opp.turnaroundTimer = 6.0;
            if (!opp.tiroirEntrySimSec) opp.tiroirEntrySimSec = this.telemetry.simTimeSec;
            opp.delayedReason = null;
            this.pushToast(`Rame ${opp.id} en tiroir 1 (inversion cabine & contrôle aiguille sortie).`, 'INFO');
          } else if (entryBlocked && dist <= 0.6) {
            opp.s = waitSpotS;
            opp.speedMs = 0;
            opp.braking = true;
            opp.delayedReason = 'Régulation SAEIV : attente libération tiroir 1';
          } else {
            if (entryBlocked) {
              opp.delayedReason = 'Régulation SAEIV : attente libération tiroir 1';
            } else if (opp.delayedReason === 'Régulation SAEIV : attente libération tiroir 1') {
              opp.delayedReason = null;
            }
            const req = Math.sqrt(2 * 1.0 * dist);
            if (opp.speedMs > req + 0.1) {
              opp.braking = true;
              opp.speedMs = Math.max(0, opp.speedMs - 1.2 * dt);
            } else {
              opp.braking = false;
              opp.speedMs = Math.min(shuntMaxMs, req, opp.speedMs + 0.8 * dt);
            }
            opp.s = Math.max(effTargetS, opp.s - opp.speedMs * dt);
          }
          opp.lateralX = evaluateOrlyDepotBranchX(opp.s, this.routeLengthM, 'SOUTHBOUND');
          opp.tailLateralX = evaluateOrlyDepotBranchX(opp.s + TRAM_LENGTH_M, this.routeLengthM, 'SOUTHBOUND');
          continue;
        }

        if (phase === 'SHUNT_TO_TIROIR') {
          const branch = opp.tiroirBranch ?? 1;
          if (!opp.tiroirBranch) {
            opp.tiroirBranch = this.isOriginTiroirSlot1Occupied(opp.id) ? 2 : 1;
          }
          const tiroirStopS = -200;
          let effStopS = tiroirStopS;
          if (opp.s > -57 && !this.isOriginTiroirEntryOpen(opp.id)) {
            effStopS = -52;
          }
          const dist = Math.max(0, opp.s - effStopS);
          const shuntMaxMs = 5.8;
          if (effStopS === tiroirStopS && dist <= 0.6) {
            opp.s = tiroirStopS;
            opp.speedMs = 0;
            opp.braking = false;
            opp.turnaroundPhase = 'IN_TIROIR';
            opp.turnaroundTimer = 5.5 + Math.random() * 2.5;
            if (!opp.tiroirEntrySimSec) opp.tiroirEntrySimSec = this.telemetry.simTimeSec;
          } else if (dist <= 0.6) {
            opp.speedMs = 0;
            opp.braking = true;
          } else {
            const req = Math.sqrt(2 * 1.1 * dist);
            if (opp.speedMs > req + 0.1) {
              opp.braking = true;
              opp.speedMs = Math.max(0, opp.speedMs - 1.4 * dt);
            } else {
              opp.braking = false;
              opp.speedMs = Math.min(shuntMaxMs, req, opp.speedMs + 0.9 * dt);
            }
            opp.s = Math.max(effStopS, opp.s - opp.speedMs * dt);
          }
          opp.lateralX = this.getOppositeTramCenterX(opp, opp.s);
          opp.tailLateralX = this.getOppositeTramCenterX(opp, opp.s + TRAM_LENGTH_M);
          continue;
        }

        if (phase === 'IN_TIROIR') {
          const branch = opp.tiroirBranch ?? 1;
          opp.speedMs = 0;
          opp.braking = false;
          opp.passengerCount = 0;
          opp.lateralX = this.getOppositeTramCenterX(opp, opp.s);
          opp.tailLateralX = this.getOppositeTramCenterX(opp, opp.s + TRAM_LENGTH_M);
          opp.turnaroundTimer = Math.max(0, (opp.turnaroundTimer ?? 0) - dt);

          // Si la rame est au terminus Orly (ex: issue du dépôt d'Orly en SOUTHBOUND)
          if (opp.s >= activeTermS - 40) {
            const occ1 = this.getTerminusTiroirOccupant(activeTermS, 1);
            const occ2 = this.getTerminusTiroirOccupant(activeTermS, 2);
            if (occ1 && occ2) {
              const prioBranch = occ1.entrySimSec <= occ2.entrySimSec ? 1 : 2;
              if (branch === prioBranch && (opp.turnaroundTimer ?? 0) > 1.5) {
                opp.turnaroundTimer = 1.5;
              }
            }
            if (
              opp.turnaroundTimer <= 0 &&
              this.isTerminusTiroirBranchExitOpen(activeTermS, branch, opp.id)
            ) {
              opp.turnaroundPhase = 'SHUNT_TO_DEPARTURE';
              opp.tiroirEntrySimSec = undefined;
              opp.tiroirBranch = branch;
              opp.destinationLabel = track2DestLabel;
              opp.delayedReason = null;
            }
            continue;
          }

          // Priorité FIFO au tiroir origine
          const origOcc1 = this.getOriginTiroirOccupant(1);
          const origOcc2 = this.getOriginTiroirOccupant(2);
          if (origOcc1 && origOcc2) {
            const prioBranch = origOcc1.entrySimSec <= origOcc2.entrySimSec ? 1 : 2;
            if (branch === prioBranch && (opp.turnaroundTimer ?? 0) > 1.5) {
              opp.turnaroundTimer = 1.5;
            }
          }

          if (opp.retiringToOrlyDepot && this.direction === 'NORTHBOUND') {
            if (opp.turnaroundTimer <= 3.5 && branch === 1) {
              if (this.walk.insideTram && this.walk.ridingTramId === opp.id) {
                this.walk.insideTram = false;
                this.walk.ridingTramId = null;
                this.walk.seated = false;
                this.walk.seatKind = null;
                this.walk.s = -15;
                this.walk.x = -6.2;
                this.walk.y = this.getGroundElevationAt(this.walk.s, this.walk.x);
                this.pushToast("Cette rame rentre au dépôt d'Orly — vous êtes descendu sur le quai.", 'INFO');
              }
              opp.turnaroundPhase = 'TO_DEPOT';
              opp.delayedReason = "Rentrée vers le dépôt d'Orly";
              opp.destinationLabel = 'Dépôt Orly · HLP';
            }
            continue;
          }
          if (
            opp.turnaroundTimer <= 0 &&
            this.isOriginTiroirBranchExitOpen(branch, opp.id)
          ) {
            const newId = `ahead-${this.aiSeq++}`;
            if (this.walk.insideTram && this.walk.ridingTramId === opp.id) {
              this.walk.ridingTramId = newId;
            }
            const retDep1 =
              opp.returnDepartureSimSec ??
              this.computeRegulatedDepartureSec(
                'TRACK1_FROM_ORIGIN',
                opp.scheduleLeadSec ?? 0,
                this.getLineTerminusS(),
                22
              );
            const isRecTir1 = this.lastTrack1RecoveryBatch;
            const recModeTir1 = isRecTir1
              ? (this.recoveryAssignSeq++ % 2 === 0 ? 'RECOVER_HOLD' : 'RECOVER_SLOW')
              : 'NONE';
            const recStopsTir1 = isRecTir1 ? 2 + (this.recoveryAssignSeq % 2) : 0;
            const convAhead: AheadTram = {
              id: newId,
              s: opp.s + TRAM_LENGTH_M,
              speedMs: 0,
              doorState: 'CLOSED',
              dwellTimer: 0,
              lastServedStationId: null,
              braking: false,
              delayedReason: null,
              delayTimer: 0,
              destinationLabel: track1DestLabel,
              scheduleLeadSec: opp.scheduleLeadSec ?? 0,
              passengerCount: 0,
              maxPassengers: opp.maxPassengers ?? 300,
              turnaroundPhase: 'SHUNT_TO_DEPARTURE',
              turnaroundTimer: 0,
              returnDepartureSimSec: retDep1,
              useDiagonalTurnout: false,
              turnoutTargetS: 0,
              tiroirBranch: branch,
              lateralX: branch === 2 ? 0 : -3.6,
              tailLateralX: branch === 2 ? 0 : -3.6,
              recoveryRegulationMode: recModeTir1,
              recoveryHoldStopsLeft: recStopsTir1,
            };
            newlyConvertedAhead.push(convAhead);
            convertedToAheadIds.add(opp.id);
          }
          continue;
        }

        if (phase === 'TO_DEPOT') {
          const depotTargetS = -545;
          const dist = Math.max(0, opp.s - depotTargetS);
          const depotMaxMs = 6.4;
          if (dist <= 0.8) {
            this.logPccDecision(
              'DEPOT',
              "Rentrée dépôt d'Orly",
              `Rame excédentaire ${opp.id} garée au dépôt d'Orly sans altérer la fréquence.`
            );
            convertedToAheadIds.add(opp.id);
            continue;
          }
          const req = Math.sqrt(2 * 1.1 * dist);
          if (opp.speedMs > req + 0.1) {
            opp.braking = true;
            opp.speedMs = Math.max(0, opp.speedMs - 1.3 * dt);
          } else {
            opp.braking = false;
            opp.speedMs = Math.min(depotMaxMs, req, opp.speedMs + 0.9 * dt);
          }
          opp.s = Math.max(depotTargetS, opp.s - opp.speedMs * dt);
          opp.lateralX = evaluateOrlyDepotBranchX(opp.s, 0, 'NORTHBOUND');
          opp.tailLateralX = evaluateOrlyDepotBranchX(opp.s + TRAM_LENGTH_M, 0, 'NORTHBOUND');
          continue;
        }
      }

      // Station dwell handling en ligne normale Voie 2
      if (opp.doorState !== 'CLOSED') {
        opp.speedMs = 0;
        opp.braking = false;
        opp.signalWaitSec = 0;
        if ((opp.delayTimer ?? 0) > 0) {
          opp.delayTimer = Math.max(0, (opp.delayTimer ?? 0) - dt);
          if (opp.delayTimer <= 0) {
            opp.delayedReason = null;
            opp.aiIncidentChoice = null;
          } else {
            opp.doorState = 'OPEN';
            continue;
          }
        }
        const isTrafficSuspendedHere = this.isTrafficInterruptedAt(opp.s);
        if (isTrafficSuspendedHere) {
          opp.doorState = 'OPEN';
          opp.delayedReason = 'Trafic interrompu (PCC)';
          continue;
        } else if (opp.delayedReason?.startsWith('Trafic interrompu')) {
          opp.delayedReason = null;
          if (opp.doorState !== 'CLOSING') {
            opp.dwellTimer = Math.min(opp.dwellTimer, 2.2);
          }
        }
        const prevOppDwell = opp.dwellTimer;
        opp.dwellTimer -= dt;
        if (opp.doorState === 'OPENING' && opp.dwellTimer <= 4.6) {
          opp.doorState = 'OPEN';
        } else if (opp.doorState === 'OPEN' && opp.dwellTimer <= 0) {
          const oppLoadRatio = (opp.passengerCount ?? 95) / Math.max(1, opp.maxPassengers ?? 300);
          if (
            this.sandbox.autoIncidentsEnabled &&
            (this.sandbox.incidentFrequency ?? 'NORMAL') !== 'OFF' &&
            !opp.delayedReason &&
            prevOppDwell > 0 &&
            oppLoadRatio >= 0.72 &&
            Math.random() < (oppLoadRatio >= 0.9 ? 0.38 : 0.20)
          ) {
            opp.dwellTimer = 4.5 + Math.random() * 4.0;
            opp.delayedReason = 'Forte affluence : blocage porte';
            if (this.sandbox.timeScale <= 20) {
              const sa = this.getTramSpatialAudio(opp.s + TRAM_LENGTH_M, opp.s, opp.lateralX ?? -3.6, 75);
              if (sa.gain > 0.04) audioEngine.playDoorBlockedBeep(sa.gain, this.sandbox.timeScale, sa.pan);
            }
            continue;
          }
          opp.doorState = 'CLOSING';
          opp.dwellTimer = 6.0;
          if (this.sandbox.timeScale <= 20) {
            const sa = this.getTramSpatialAudio(opp.s + TRAM_LENGTH_M, opp.s, opp.lateralX ?? -3.6, 75);
            if (sa.gain > 0.04) audioEngine.playDoorChime(true, sa.gain, this.sandbox.timeScale, sa.pan);
          }
        } else if (opp.doorState === 'CLOSING' && opp.dwellTimer <= 0) {
          opp.dwellTimer = 0;
          opp.doorState = 'CLOSED';
          opp.plannedHoldSec = 0;
          if (opp.delayedReason?.startsWith('Régulation SAEIV') || opp.delayedReason === 'Forte affluence : blocage porte') {
            opp.delayedReason = null;
          }
        }
        continue;
      }

      const isTrafficSuspendedHere = this.isTrafficInterruptedAt(opp.s);
      const approachingLocalStop =
        isTrafficSuspendedGlobal &&
        this.interruptionZoneMaxS !== null &&
        opp.s > this.interruptionZoneMaxS &&
        opp.s <= this.interruptionZoneMaxS + 75 &&
        !(
          this.interruptionDownstreamTpId !== null &&
          opp.shortTurnStationId === this.interruptionDownstreamTpId
        );
      const interruptionStaging = isTrafficSuspendedHere || approachingLocalStop;
      if (interruptionStaging && (opp.turnaroundPhase ?? 'NONE') !== 'NONE') {
        opp.braking = opp.speedMs > 0.2;
        opp.speedMs = Math.max(0, opp.speedMs - 1.5 * dt);
        opp.s -= opp.speedMs * dt;
        opp.delayedReason = 'Trafic interrompu (PCC)';
        opp.lateralX = this.getOppositeTramCenterX(opp, opp.s);
        opp.tailLateralX = this.getOppositeTramCenterX(opp, opp.s + TRAM_LENGTH_M);
        continue;
      } else if (!interruptionStaging && opp.delayedReason?.startsWith('Trafic interrompu')) {
        opp.delayedReason = null;
      }

      if (opp.inInterruptedZone) {
        if (provTermS === null) {
          opp.inInterruptedZone = false;
          opp.destinationLabel = opp.retiringToOrlyDepot ? 'Orly · Rentrée Dépôt' : track2DestLabel;
          if (opp.delayedReason === 'Zone interrompue · Sans voyageurs') {
            opp.delayedReason = null;
          }
        } else if (opp.s <= provTermS + 2) {
          opp.inInterruptedZone = false;
          opp.destinationLabel = opp.retiringToOrlyDepot ? 'Orly · Rentrée Dépôt' : track2DestLabel;
          opp.delayedReason = null;
          this.logPccDecision(
            'PROVISIONAL',
            `Réinjection rame ${opp.id}`,
            'Rame sans voyageurs orientée vers la zone active réintégrée en service voyageurs.'
          );
        } else {
          const oppCanReturn =
            !opp.damaged &&
            !opp.retiringToOrlyDepot &&
            phase === 'NONE' &&
            activeZoneNeedsOppReturn;
          opp.destinationLabel = 'Sans voyageurs';
          opp.doorState = 'CLOSED';
          if (!oppCanReturn) {
            opp.braking = opp.speedMs > 0.2;
            opp.speedMs = Math.max(0, opp.speedMs - 1.4 * dt);
            opp.s = Math.max(provTermS + 8, opp.s - opp.speedMs * dt);
            opp.delayedReason = 'Zone interrompue · Sans voyageurs';
            opp.lateralX = this.getOppositeTramCenterX(opp, opp.s);
            opp.tailLateralX = this.getOppositeTramCenterX(opp, opp.s + TRAM_LENGTH_M);
            continue;
          }
          opp.delayedReason = 'Réacheminement HLP vers zone active';
        }
      }

      // Hold en ligne uniquement si une attente active d'incident reste non nulle
      if ((opp.delayTimer ?? 0) > 0) {
        opp.speedMs = 0;
        opp.braking = true;
        continue;
      }

      // Décision d'aiguillage à l'approche du terminus origine (s = 0) ou d'un TP individuel Voie 2
      if (opp.retiringToOrlyDepot && this.direction === 'NORTHBOUND') {
        opp.turnoutTargetS = 0;
        opp.useDiagonalTurnout = false;
      } else if (opp.provisionalShortTurnS != null && opp.provisionalShortTurnS > 0) {
        const oppTpS = opp.provisionalShortTurnS;
        if (opp.s <= oppTpS + 210 && opp.s > oppTpS + 24) {
          opp.turnoutTargetS = oppTpS;
          opp.useDiagonalTurnout = true;
        }
      } else if (this.originSwitch && opp.s <= this.originSwitch.s + 210 && opp.s > this.originSwitch.switchStartS + 4) {
        opp.turnoutTargetS = 0;
        const estArrSec =
          this.telemetry.simTimeSec + Math.max(0, (opp.s + 45) / Math.max(4, opp.speedMs || 7));
        opp.useDiagonalTurnout = this.shouldUseTerminusFastDiagonal(
          'TRACK1_FROM_ORIGIN',
          0,
          estArrSec,
          opp.id,
          Boolean(opp.retiringToOrlyDepot && this.direction === 'NORTHBOUND')
        );
      }

      // Auto-nettoyage du saut d'arrêt une fois la station dépassée (> 14 m)
      if (opp.skipNextStop && opp.skipTargetStationId) {
        const skipSt = this.stationById.get(opp.skipTargetStationId);
        if (skipSt && opp.s < skipSt.s - 45 - 14) {
          opp.skipNextStop = false;
          opp.skipTargetStationId = null;
          opp.skipTargetStationName = null;
          this.sielCache.clear();
        }
      }

      const oppMu = this.weather.adhesionMu;
      const oppSafeDecel = Math.max(0.46, Math.min(1.05, 0.30 + oppMu * 3.1));
      const oppMaxBrakeDecel = Math.max(0.76, Math.min(1.48, 0.56 + oppMu * 3.8));
      const oppAccelRate = Math.max(0.68, Math.min(0.95, 0.58 + oppMu * 1.6));
      const oppLookaheadM = 420;

      // Find next opposite station stop point ahead in decreasing s (nose stops at st.s - 45, donc -45 à l'origine)
      let targetStopS: number | null = null;
      let targetStationId: string | null = null;
      let targetStationObj: RouteStation | null = null;
      if (opp.inInterruptedZone) {
        targetStopS = null;
        targetStationId = null;
        targetStationObj = null;
      } else if (interruptionStaging) {
        const nearestIntSt = this.findNearestStationAheadForInterruption(
          2,
          opp.s,
          opp.provisionalShortTurnS ?? undefined
        );
        if (nearestIntSt) {
          targetStopS = nearestIntSt.s - 45;
          targetStationId = nearestIntSt.id;
          targetStationObj = nearestIntSt;
        }
      } else {
        for (let i = this.stations.length - 1; i >= 0; i--) {
          const st = this.stations[i];
          const stopNoseS = st.s - 45;
          const isOppPersonalTp =
            opp.provisionalShortTurnS != null &&
            Math.abs(st.s - opp.provisionalShortTurnS) < 12;
          const isOppFinal = st.id === origStation.id || isOppPersonalTp;
          const isSkipped =
            ((opp.skipNextStop && opp.skipTargetStationId === st.id) ||
              this.closedStationIds.has(st.id)) &&
            !isOppFinal;
          if (opp.provisionalShortTurnS != null && st.s < opp.provisionalShortTurnS - 12) {
            continue;
          }
          if (
            st.id !== opp.lastServedStationId &&
            !isSkipped &&
            stopNoseS <= opp.s + 9.5 &&
            opp.s - stopNoseS < oppLookaheadM
          ) {
            targetStopS = stopNoseS;
            targetStationId = st.id;
            targetStationObj = st;
            break;
          }
        }
      }

      // Arrêt devant carrefour / signal R17 voie 2, aiguillage origine, défaut signalisation ou incident
      let redIxStopS: number | null = null;
      let blockingIx: IntersectionState | null = null;
      let blockingScene: VisibleIncidentScene | null = null;
      for (let i = this.intersections.length - 1; i >= 0; i--) {
        const ix = this.intersections[i];
        if (
          opp.useDiagonalTurnout &&
          opp.provisionalShortTurnS != null &&
          opp.s <= opp.provisionalShortTurnS + 62 &&
          opp.s >= opp.provisionalShortTurnS - 50 &&
          (ix.kind === 'STATION_ENTRY' ||
            ix.kind === 'STATION_EXIT' ||
            ix.kind === 'SPACING_SWITCH') &&
          ix.s >= opp.provisionalShortTurnS - 50 &&
          ix.s <= opp.provisionalShortTurnS + 30
        ) {
          continue;
        }
        if (
          opp.useDiagonalTurnout &&
          opp.provisionalShortTurnS == null &&
          opp.s <= 62 &&
          (ix.kind === 'STATION_ENTRY' ||
            ix.kind === 'STATION_EXIT' ||
            ix.kind === 'SPACING_SWITCH') &&
          ix.s <= 30
        ) {
          continue;
        }
        const isRoadOrPed = ix.kind === 'INTERSECTION' || ix.kind === 'PEDESTRIAN';
        const stopLineS = ix.s + ix.widthM * 0.5 + 3.2;
        const distToStop = opp.s - stopLineS;
        if (distToStop < -0.35 || distToStop >= oppLookaheadM) continue;

        const hasFaultOverride =
          (ix.faultTimer ?? 0) > 0 &&
          (opp.aiCautionTimer ?? 0) > 0 &&
          opp.aiIncidentChoice === 'Ordre écrit PCC (20 km/h)';
        const ixFaultBlocking = (ix.faultTimer ?? 0) > 0 && !hasFaultOverride;
        const ixObstacleBlocking =
          this.emergencyVehicleIxId === ix.id ||
          this.blockingCarIxId === ix.id ||
          this.openSignalStrandedIxId === ix.id;
        const carOnRails =
          isRoadOrPed &&
          ix.vehicles.some(
            (v) =>
              v.lateralPos > -5.5 &&
              v.lateralPos < -1.7 &&
              (v.strandedOnRails || v.speedMs < 4.5)
          );
        const revAspect = ix.r17Rev ?? ix.r17;
        const signalClosed =
          revAspect === 'HORIZONTAL' ||
          (revAspect === 'DISC' && (distToStop > 18 || opp.speedMs < 5.5));

        if (signalClosed || carOnRails || ixFaultBlocking || ixObstacleBlocking) {
          const candStop = Math.min(opp.s, stopLineS);
          if (redIxStopS === null || candStop > redIxStopS) {
            redIxStopS = candStop;
            blockingIx = ix;
          }
        }
      }
      if (
        opp.provisionalShortTurnS != null &&
        opp.provisionalShortTurnS > 0 &&
        opp.s > opp.provisionalShortTurnS + 78 &&
        opp.s - (opp.provisionalShortTurnS + 78) < oppLookaheadM
      ) {
        if (!this.isTrack1ProvisionalTurnClear(opp.provisionalShortTurnS, opp.id)) {
          const cand = Math.min(opp.s, opp.provisionalShortTurnS + 78);
          if (redIxStopS === null || cand > redIxStopS) {
            redIxStopS = cand;
            blockingIx = null;
          }
        }
      } else if (this.originSwitch && opp.s > this.originSwitch.s + 2.5 && opp.s - this.originSwitch.s < oppLookaheadM) {
        const diagBlocked = Boolean(opp.useDiagonalTurnout) && !this.isTrack1OriginDepartureClear(opp.id);
        const arrivalPlatBusy =
          !opp.useDiagonalTurnout &&
          (this.oppositeTrams.some(
            (other) =>
              other.id !== opp.id &&
              !other.useDiagonalTurnout &&
              other.turnaroundPhase !== 'TO_DEPOT' &&
              other.s <= 10 &&
              other.s + TRAM_LENGTH_M >= -48
          ) ||
            (!this.tram.onDepartureTrack &&
              cabPos.cabBX < -1.8 &&
              cabPos.cabBS <= 10 &&
              cabPos.cabAS >= -48));
        if (this.originSwitch.aspect === 'RED_HORIZONTAL' || diagBlocked || arrivalPlatBusy) {
          const cand = Math.min(opp.s, this.originSwitch.s + 3.2);
          if (redIxStopS === null || cand > redIxStopS) {
            redIxStopS = cand;
            blockingIx = null;
          }
        }
      }
      for (const sc of this.visibleIncidents) {
        if (
          (sc.kind === 'BLOCKING_VEHICLE' || sc.kind === 'CRASH_DEBRIS') &&
          (sc.kind === 'CRASH_DEBRIS' || sc.phase === 'PROBLEM') &&
          sc.lateralX < -1.2 &&
          sc.lateralX > -6.0
        ) {
          const stopS = sc.s + 18;
          if (stopS <= opp.s + 0.5 && opp.s - stopS < oppLookaheadM && (redIxStopS === null || stopS > redIxStopS)) {
            redIxStopS = Math.min(opp.s, stopS);
            blockingScene = sc;
            blockingIx = null;
          }
        }
      }
      if (interruptionStaging && targetStationObj && targetStopS !== null) {
        const oppStOcc = this.isTrack2StationPlatformOccupied(targetStationObj, opp.id);
        if (oppStOcc) {
          const entryStopS = this.getInterruptionStationEntryStopS(2, targetStationObj);
          if (entryStopS <= opp.s + 1.5 && opp.s - entryStopS < oppLookaheadM) {
            const cand = Math.min(opp.s, entryStopS);
            if (redIxStopS === null || cand > redIxStopS) {
              redIxStopS = cand;
              blockingIx = null;
            }
            if (opp.s - entryStopS <= 4.5) {
              opp.delayedReason = 'Trafic interrompu · Station occupée (signal d’entrée)';
            }
          }
        }
        const hazStop = this.getInterruptionTrackHazardStopS(2, opp.s, targetStopS, opp.id);
        if (hazStop !== null && (redIxStopS === null || hazStop > redIxStopS)) {
          redIxStopS = hazStop;
          blockingIx = null;
          opp.delayedReason = 'Trafic interrompu (PCC)';
        }
        if (opp.delayedReason == null || opp.delayedReason === 'Trafic interrompu (PCC)') {
          opp.delayedReason =
            oppStOcc && redIxStopS !== null
              ? 'Trafic interrompu · Station occupée (signal d’entrée)'
              : 'Trafic interrompu · Repli vers station';
        }
      }

      // Respect distance de sécurité entre rames voie 2 (et devant rame joueur sur voie 2 en Cab B)
      let gapStopS: number | null = null;
      for (let j = 0; j < this.oppositeTrams.length; j++) {
        if (j === idx) continue;
        const other = this.oppositeTrams[j];
        if (
          Math.abs((other.lateralX ?? -3.6) - (opp.lateralX ?? -3.6)) < 1.8 &&
          other.s < opp.s &&
          opp.s - other.s < oppLookaheadM
        ) {
          const candStop = Math.min(opp.s, other.s + TRAM_LENGTH_M + 18);
          gapStopS = gapStopS === null ? candStop : Math.max(gapStopS, candStop);
        }
      }
      if (
        (this.tram.activeCab === 'B' || this.tram.onDepartureTrack) &&
        cabPos.cabBX < -1.8 &&
        cabPos.cabBS < opp.s + 2 &&
        opp.s - cabPos.cabBS < oppLookaheadM
      ) {
        const playerBackStop = Math.min(opp.s, cabPos.cabAS + 18);
        gapStopS = gapStopS === null ? playerBackStop : Math.max(gapStopS, playerBackStop);
      }

      // Limitation de vitesse + anticipation météo jusqu'à 420m + zone travaux + marche prudente IA
      let limitKmh = getSpeedLimitAt(this.speedZones, opp.s);
      if (opp.s < 60) {
        limitKmh = Math.min(limitKmh, 20);
      }
      if (this.workZone && opp.s >= this.workZone.startS - 25 && opp.s <= this.workZone.endS + 25) {
        limitKmh = Math.min(limitKmh, this.workZone.limitKmh);
      }
      if (opp.aiCautionSpeedKmh && (opp.aiCautionTimer ?? 0) > 0) {
        limitKmh = Math.min(limitKmh, opp.aiCautionSpeedKmh);
      }
      const oppPaceCmd = opp.paceMode ?? (this.pccFastTramIds.has(opp.id) ? 'CATCHUP' : 'NORMAL');
      if (oppPaceCmd === 'SLOW') {
        limitKmh = Math.min(limitKmh, 30);
      }
      let effLimitMs = limitKmh / 3.6;
      for (const z of this.speedZones) {
        if (z.endS < opp.s && opp.s - z.endS < oppLookaheadM && z.limitKmh < limitKmh) {
          const dZone = opp.s - z.endS;
          const approachMs = Math.sqrt((z.limitKmh / 3.6) ** 2 + 2 * oppSafeDecel * dZone);
          effLimitMs = Math.min(effLimitMs, approachMs);
        }
      }
      if (this.workZone && this.workZone.endS < opp.s && opp.s - this.workZone.endS < oppLookaheadM) {
        const dw = opp.s - this.workZone.endS;
        const wzMs = Math.sqrt((this.workZone.limitKmh / 3.6) ** 2 + 2 * oppSafeDecel * dw);
        effLimitMs = Math.min(effLimitMs, wzMs);
      }
      const headwaySecOpp = this.getEffectiveHeadwayMinutes() * 60;
      const oppSchedElapsed = this.telemetry.simTimeSec + (opp.scheduleLeadSec ?? 0);
      const oppSchedDelaySec = oppSchedElapsed - this.getOppScheduleElapsedAt(opp.s);
      let oppLeaderGapM = 99999;
      let oppLeaderDelayed = false;
      for (let j = 0; j < this.oppositeTrams.length; j++) {
        if (j === idx) continue;
        const other = this.oppositeTrams[j];
        if ((other.turnaroundPhase ?? 'NONE') !== 'NONE') continue;
        if (other.s < opp.s) {
          const gM = Math.max(0, opp.s - (other.s + TRAM_LENGTH_M));
          if (gM < oppLeaderGapM) oppLeaderGapM = gM;
          if (opp.s - other.s <= 2600) {
            const otherDelay =
              this.telemetry.simTimeSec +
              (other.scheduleLeadSec ?? 0) -
              this.getOppScheduleElapsedAt(other.s);
            if ((other.delayTimer ?? 0) > 8 || otherDelay > headwaySecOpp * 0.45) {
              oppLeaderDelayed = true;
            }
          }
        }
      }
      if (this.tram.activeCab === 'B' && cabPos.cabBX < -1.8 && cabPos.cabBS < opp.s) {
        const pg = Math.max(0, opp.s - cabPos.cabAS);
        if (pg < oppLeaderGapM) oppLeaderGapM = pg;
      }
      const idealSpacingOppM = Math.max(580, Math.min(3400, headwaySecOpp * 7.8));
      const oppRecMode = opp.recoveryRegulationMode ?? 'NONE';
      const oppRecStopsLeft = opp.recoveryHoldStopsLeft ?? 0;
      const oppPlatCrowded = targetStationObj ? targetStationObj.platformPassengers >= 34 : false;
      if (oppRecMode !== 'NONE' && oppRecStopsLeft <= 1 && oppLeaderGapM >= idealSpacingOppM * 0.76) {
        opp.recoveryRegulationMode = 'NONE';
        opp.recoveryHoldStopsLeft = 0;
      }
      const oppCrowdCatchup =
        oppPaceCmd === 'CATCHUP' ||
        (oppPlatCrowded && oppSchedDelaySec >= -15) ||
        (oppRecMode !== 'NONE' && oppRecStopsLeft > 1) ||
        ((isLineDisrupted || this.lineDisruption !== null) && oppLeaderDelayed && oppSchedDelaySec >= -15);
      let oppPaceFactor = isLineDisrupted ? 0.86 : 0.88;
      if (oppPaceCmd === 'SLOW') {
        oppPaceFactor = 0.96;
      } else if (oppRecMode === 'RECOVER_SLOW' && oppRecStopsLeft <= 1 && (!oppPlatCrowded || oppSchedDelaySec < -15)) {
        oppPaceFactor = 0.63;
      } else if (!oppCrowdCatchup && oppLeaderGapM < idealSpacingOppM * 0.72) {
        oppPaceFactor =
          oppLeaderGapM < idealSpacingOppM * 0.35
            ? 0.52
            : oppLeaderGapM < idealSpacingOppM * 0.55
              ? 0.64
              : 0.74;
      } else if (oppSchedDelaySec < -5) {
        oppPaceFactor = oppSchedDelaySec < -35 ? 0.54 : oppSchedDelaySec < -15 ? 0.66 : 0.78;
      } else if (oppSchedDelaySec > 20 || oppCrowdCatchup) {
        oppPaceFactor = oppSchedDelaySec > 60 || oppCrowdCatchup ? 1.0 : 0.96;
      }
      if (oppPaceCmd === 'CATCHUP' || this.pccFastTramIds.has(opp.id)) {
        oppPaceFactor = Math.max(oppPaceFactor, 1.06);
      }
      const aiStyleScale =
        this.sandbox.aiDrivingStyle === 'SPORT'
          ? 1.09
          : this.sandbox.aiDrivingStyle === 'ECO'
            ? 0.90
            : 1.0;
      let maxSpeedMs = effLimitMs * oppPaceFactor * aiStyleScale;
      if (oppPaceCmd !== 'CATCHUP' && !this.pccFastTramIds.has(opp.id) && oppSchedDelaySec < -15) {
        maxSpeedMs = Math.min(maxSpeedMs, oppSchedDelaySec < -45 ? 7.8 : 9.2);
      }

      let desiredStopS: number | null = targetStopS;
      if (redIxStopS !== null && (desiredStopS === null || redIxStopS > desiredStopS)) {
        desiredStopS = redIxStopS;
      }
      if (gapStopS !== null && (desiredStopS === null || gapStopS > desiredStopS)) {
        desiredStopS = gapStopS;
      }

      // Décision autonome IA si bloquée devant un incident signalisation ou véhicule sur voie
      const isStoppedAtSignalIncident =
        redIxStopS !== null &&
        desiredStopS === redIxStopS &&
        opp.s - redIxStopS <= 2.4 &&
        opp.speedMs < 0.25 &&
        (blockingScene !== null ||
          (blockingIx !== null &&
            (this.openSignalStrandedIxId === blockingIx.id ||
              this.blockingCarIxId === blockingIx.id ||
              (blockingIx.faultTimer ?? 0) > 0)));
      if (isStoppedAtSignalIncident) {
        opp.signalWaitSec = (opp.signalWaitSec ?? 0) + dt;
        const waitThresh = (blockingIx?.faultTimer ?? 0) > 0 ? 2.8 : 2.0;
        if (opp.signalWaitSec >= waitThresh) {
          const res = this.resolveBotBlockedSituation(tramLabel, opp.s, blockingIx, blockingScene);
          if (res) {
            if (res.clearedWait) opp.signalWaitSec = 0;
            if (res.delayTimerDelta > 0) opp.delayTimer = res.delayTimerDelta;
            if (res.delayedReason !== undefined) opp.delayedReason = res.delayedReason;
            if (res.aiIncidentChoice !== undefined) opp.aiIncidentChoice = res.aiIncidentChoice;
            if (res.aiCautionSpeedKmh !== undefined) opp.aiCautionSpeedKmh = res.aiCautionSpeedKmh;
            if (res.aiCautionTimer !== undefined) opp.aiCautionTimer = res.aiCautionTimer;
          }
        }
      } else {
        opp.signalWaitSec = 0;
      }

      if (desiredStopS !== null) {
        const rawDelta = opp.s - desiredStopS;
        const dist = Math.max(0, rawDelta);
        const reqSpeed = Math.sqrt(2 * oppSafeDecel * Math.max(0, dist - 0.3));
        const isStationArrival =
          targetStopS !== null &&
          targetStopS === desiredStopS &&
          targetStationObj !== null &&
          targetStationId !== null;
        if (isStationArrival && rawDelta <= 1.5) {
          if (opp.speedMs > 3.8 && rawDelta > -7.5) {
            opp.braking = true;
            opp.speedMs = Math.max(0, opp.speedMs - (oppMaxBrakeDecel + 0.55) * dt);
            opp.s -= opp.speedMs * dt;
            opp.lateralX = this.getOppositeTramCenterX(opp, opp.s);
            opp.tailLateralX = this.getOppositeTramCenterX(opp, opp.s + TRAM_LENGTH_M);
            continue;
          }
          const prevSpdMs = opp.speedMs;
          opp.s = Math.max(targetStopS! - 4, Math.min(targetStopS!, opp.s));
          opp.speedMs = 0;
          opp.braking = false;
          opp.doorState = 'OPENING';
          opp.lastServedStationId = targetStationId;
          if (this.sandbox.timeScale <= 20) {
            const sa = this.getTramSpatialAudio(opp.s + TRAM_LENGTH_M, opp.s, opp.lateralX ?? -3.6, 75);
            if (sa.gain > 0.04) {
              if (prevSpdMs > 0.3 && this.sandbox.timeScale <= 8) audioEngine.playBrakeStopSqueak(sa.gain * 0.7, sa.pan);
              audioEngine.playDoorChime(false, sa.gain, this.sandbox.timeScale, sa.pan);
            }
          }

          const isOppTpHere =
            opp.provisionalShortTurnS != null &&
            Math.abs(targetStationObj!.s - opp.provisionalShortTurnS) < 12;
          if (targetStationObj!.id === origStation.id || isOppTpHere) {
            const totalRunSec =
              this.stations.length > 0
                ? this.stations[this.stations.length - 1].scheduledArrivalSec
                : 2400;
            const diagReturnAtPlat = Boolean(
              !(opp.retiringToOrlyDepot && this.direction === 'NORTHBOUND') &&
                (opp.useDiagonalTurnout || isOppTpHere)
            );
            if (diagReturnAtPlat) {
              // Retournement en diagonale : un seul arrêt pour descente puis montée sur place avant départ en sens inverse
              const newId = `ahead-${this.aiSeq++}`;
              if (this.walk.insideTram && this.walk.ridingTramId === opp.id) {
                this.walk.ridingTramId = newId;
              }
              const nextNoseS = opp.s + TRAM_LENGTH_M;
              const depSec = isOppTpHere
                ? this.telemetry.simTimeSec + 16
                : this.computeRegulatedDepartureSec(
                    'TRACK1_FROM_ORIGIN',
                    oppSchedElapsed - totalRunSec,
                    this.getLineTerminusS(),
                    18
                  );
              const isRec1 = !isOppTpHere && this.lastTrack1RecoveryBatch;
              const recMode1 = isRec1
                ? (this.recoveryAssignSeq++ % 2 === 0 ? 'RECOVER_HOLD' : 'RECOVER_SLOW')
                : 'NONE';
              const recStops1 = isRec1 ? 2 + (this.recoveryAssignSeq % 2) : 0;
              newlyConvertedAhead.push({
                id: newId,
                s: nextNoseS,
                speedMs: 0,
                doorState: 'OPENING',
                dwellTimer: 10.5,
                lastServedStationId: null,
                braking: false,
                delayedReason: null,
                delayTimer: 0,
                destinationLabel: track1DestLabel,
                scheduleLeadSec: isOppTpHere
                  ? getScheduledTimeAtPosition(this.stations, nextNoseS) - this.telemetry.simTimeSec
                  : 0,
                passengerCount: opp.passengerCount ?? 0,
                maxPassengers: opp.maxPassengers ?? 300,
                alightBeforeBoardPending: (opp.passengerCount ?? 0) > 0,
                turnaroundPhase: 'AT_DEPARTURE_PLATFORM',
                turnaroundTimer: 7.5,
                returnDepartureSimSec: depSec,
                useDiagonalTurnout: false,
                turnoutTargetS: isOppTpHere ? targetStationObj!.s : 0,
                shortTurnStationId: null,
                shortTurnStationName: null,
                provisionalShortTurnS: null,
                paceMode: opp.paceMode ?? 'NORMAL',
                skipNextStop: false,
                skipTargetStationId: null,
                skipTargetStationName: null,
                lateralX: 0,
                tailLateralX: 0,
                recoveryRegulationMode: recMode1,
                recoveryHoldStopsLeft: recStops1,
              });
              convertedToAheadIds.add(opp.id);
              continue;
            }
            // Arrivée au terminus origine (s = -45) : dépose voyageurs avant garage/tiroir
            opp.turnaroundPhase = 'AT_ARRIVAL_PLATFORM';
            opp.turnoutTargetS = targetStationObj!.s;
            opp.useDiagonalTurnout = isOppTpHere ? true : opp.useDiagonalTurnout;
            opp.dwellTimer = 6.6;
            opp.passengerCount = 0;
            opp.returnDepartureSimSec = opp.retiringToOrlyDepot && this.direction === 'NORTHBOUND'
              ? null
              : isOppTpHere
                ? this.telemetry.simTimeSec + 16
                : this.computeRegulatedDepartureSec(
                    'TRACK1_FROM_ORIGIN',
                    oppSchedElapsed - totalRunSec,
                    this.getLineTerminusS(),
                    52
                  );
          } else {
            targetStationObj!.lastServedOppSimSec = this.telemetry.simTimeSec;
            const basePaxDwell =
              oppPaceCmd === 'CATCHUP'
                ? Math.min(11.0, 6.8 + targetStationObj!.paxPer30Sec * 0.30)
                : oppSchedDelaySec > 22 || oppCrowdCatchup
                  ? Math.min(16.0, 8.5 + targetStationObj!.paxPer30Sec * 0.45)
                  : Math.min(26.0, 11.5 + targetStationObj!.paxPer30Sec * 0.85);
            if ((opp.recoveryHoldStopsLeft ?? 0) > 0) {
              opp.recoveryHoldStopsLeft = Math.max(0, (opp.recoveryHoldStopsLeft ?? 0) - 1);
            }
            const earlyHoldSec =
              oppPaceCmd !== 'CATCHUP' && oppSchedDelaySec < -135 && !oppCrowdCatchup
                ? Math.min(34, (-oppSchedDelaySec - 30) * 0.65)
                : 0;
            const spacingHoldSec =
              oppPaceCmd !== 'CATCHUP' && !oppCrowdCatchup && oppLeaderGapM < idealSpacingOppM * 0.58
                ? Math.min(22, 7 + (1 - oppLeaderGapM / (idealSpacingOppM * 0.58)) * 15)
                : 0;
            let recoveryHoldSec = 0;
            if (
              oppRecMode === 'RECOVER_HOLD' &&
              (opp.recoveryHoldStopsLeft ?? 0) === 0 &&
              !oppPlatCrowded
            ) {
              recoveryHoldSec = 16 + Math.min(12, Math.max(0, (idealSpacingOppM * 0.72 - oppLeaderGapM) * 0.025));
              opp.recoveryRegulationMode = 'NONE';
            } else if (oppRecMode === 'RECOVER_SLOW' && (opp.recoveryHoldStopsLeft ?? 0) === 0) {
              if (oppLeaderGapM >= idealSpacingOppM * 0.75) {
                opp.recoveryRegulationMode = 'NONE';
              } else {
                opp.recoveryHoldStopsLeft = 1;
              }
            }
            const totalPlannedHoldOpp = earlyHoldSec + spacingHoldSec + recoveryHoldSec;
            const minDwellOpp = Math.max(0, this.sandbox.minStationDwellSec ?? 0);
            opp.dwellTimer =
              Math.max(
                minDwellOpp,
                isLineDisrupted && oppSchedDelaySec <= 15 ? basePaxDwell + 2.0 : basePaxDwell
              ) + totalPlannedHoldOpp;
            if (totalPlannedHoldOpp >= 5) {
              opp.plannedHoldSec = totalPlannedHoldOpp;
            }
            if (!opp.delayedReason) {
              if (recoveryHoldSec >= 8) {
                opp.delayedReason = 'Régulation SAEIV : rééquilibrage fréquence';
              } else if (earlyHoldSec >= 5) {
                opp.delayedReason = 'Régulation SAEIV : avance horaire';
              } else if (spacingHoldSec >= 6) {
                opp.delayedReason = 'Régulation SAEIV : espacement rames';
              }
            }
            const isHub =
              targetStationObj!.connections.length > 0 || targetStationObj!.paxPer30Sec >= 7;
            const incOutcome = this.rollBotStationIncident(
              tramLabel,
              opp.s,
              targetStationObj!.name,
              opp.passengerCount ?? 95,
              targetStationObj!.platformPassengers,
              10,
              isHub
            );
            if (incOutcome.delayTimer > 0) opp.delayTimer = incOutcome.delayTimer;
            if (incOutcome.delayedReason) opp.delayedReason = incOutcome.delayedReason;
            if (incOutcome.aiIncidentChoice) opp.aiIncidentChoice = incOutcome.aiIncidentChoice;
            if (incOutcome.aiCautionSpeedKmh) {
              opp.aiCautionSpeedKmh = incOutcome.aiCautionSpeedKmh;
              opp.aiCautionTimer = incOutcome.aiCautionTimer;
            }
          }
          opp.lateralX = this.getOppositeTramCenterX(opp, opp.s);
          opp.tailLateralX = this.getOppositeTramCenterX(opp, opp.s + TRAM_LENGTH_M);
          continue;
        } else if (!isStationArrival && dist <= 1.5) {
          // Arrêt net sans aucun rampement au rouge ou derrière une rame
          opp.speedMs = 0;
          opp.braking = true;
          opp.s = Math.max(opp.s, desiredStopS);
        } else if (opp.speedMs > reqSpeed + 0.1 || opp.speedMs > maxSpeedMs + 0.5) {
          opp.braking = true;
          const extraDecel = opp.speedMs > reqSpeed + 1.4 || dist < 16 ? 0.25 : 0;
          opp.speedMs = Math.max(0, opp.speedMs - (oppMaxBrakeDecel + extraDecel) * dt);
        } else {
          opp.braking = false;
          const accelTarget = dist > 12 ? Math.max(2.6, reqSpeed) : Math.max(1.2, reqSpeed);
          opp.speedMs = Math.min(maxSpeedMs, accelTarget, opp.speedMs + oppAccelRate * dt);
        }
      } else {
        opp.braking = opp.speedMs > maxSpeedMs + 0.5;
        if (opp.braking) {
          opp.speedMs = Math.max(maxSpeedMs, opp.speedMs - oppMaxBrakeDecel * dt);
        } else {
          opp.speedMs = Math.min(maxSpeedMs, opp.speedMs + oppAccelRate * dt);
        }
      }

      opp.s -= opp.speedMs * dt;
      opp.lateralX = this.getOppositeTramCenterX(opp, opp.s);
      opp.tailLateralX = this.getOppositeTramCenterX(opp, opp.s + TRAM_LENGTH_M);
    }

    if (convertedToAheadIds.size > 0) {
      this.oppositeTrams = this.oppositeTrams.filter((o) => !convertedToAheadIds.has(o.id));
    }
    if (newlyConvertedAhead.length > 0) {
      this.aheadTrams.push(...newlyConvertedAhead);
    }
  }

  private updateStationPassengers(dt: number) {
    const hour = this.getCurrentHourDecimal();
    const todFactor =
      (hour >= 7 && hour < 9) || (hour >= 16 && hour < 20)
        ? 1.18
        : hour >= 20 || hour < 6
          ? 0.68
          : 1.0;
    const headwaySec = this.getEffectiveHeadwayPhysicalSec();
    const minRecentlyServedSec = 75;
    const lineTerm = this.getLineTerminusStation();
    const disruptionFactor =
      this.pccRegulation.mode === 'TRAFFIC_INTERRUPTED' ||
      this.pccRegulation.mode === 'DISRUPTED_ANNOUNCED'
        ? 1.25
        : 1.0;

    for (let i = 0; i < this.stations.length; i++) {
      const st = this.stations[i];
      // Pas d'attente sur le quai d'arrivée du terminus de la ligne
      if (
        i === this.stations.length - 1 ||
        st.id === lineTerm.id
      ) {
        st.platformPassengers = 0;
        this.refreshStationDynamicMeta(st);
        continue;
      }

      st.paxAccumTimerSec += dt;
      if (st.paxAccumTimerSec >= 30) {
        st.paxAccumTimerSec -= 30;
        const sinceServed = this.telemetry.simTimeSec - st.lastServedSimSec;
        const aiCloseAhead = this.aheadTrams.some(
          (a) => a.s < this.routeLengthM - 100 && a.s >= st.s - 260 && a.s <= st.s + 110
        );
        const aiUpstreamPresent = this.aheadTrams.some(
          (a) => a.s < this.routeLengthM - 100 && a.s >= st.s - 1600 && a.s < st.s
        );
        // Suivi rapproché derrière une rame IA -> très peu de monde ; absence de rame IA en amont -> forte affluence
        let aiFactor = 1.0;
        if (aiCloseAhead || sinceServed < minRecentlyServedSec) {
          aiFactor = 0.25;
        } else if (!aiUpstreamPresent || sinceServed > headwaySec * 1.25) {
          aiFactor = 1.55;
        }

        const demandMult = Math.max(0.25, Math.min(3.0, this.sandbox.passengerDemandMultiplier ?? 1));
        const arrivingNow = Math.max(
          0,
          Math.round(
            st.paxPer30Sec *
              todFactor *
              aiFactor *
              disruptionFactor *
              demandMult *
              (0.85 + Math.random() * 0.3)
          )
        );
        if (arrivingNow > 0) {
          st.platformPassengers = Math.min(360, st.platformPassengers + arrivingNow);
          this.refreshStationDynamicMeta(st);
        }
      }
    }
  }

  private updatePccRegulation(dt: number) {
    if (this.pccPriorityCooldown > 0) {
      this.pccPriorityCooldown = Math.max(0, this.pccPriorityCooldown - dt);
    }
    if (this.pccMidlineHoldCooldown > 0) {
      this.pccMidlineHoldCooldown = Math.max(0, this.pccMidlineHoldCooldown - dt);
    }
    if (this.orlyDepotCooldownSec > 0) {
      this.orlyDepotCooldownSec = Math.max(0, this.orlyDepotCooldownSec - dt);
    }
    if (this.aiProvisionalCooldownSec > 0) {
      this.aiProvisionalCooldownSec = Math.max(0, this.aiProvisionalCooldownSec - dt);
    }

    // Gestion de l'ordre PCC "Arrêtez-vous et attendez jusqu'à nouvel ordre"
    if (this.pccRegulation.holdUntilNotice) {
      // Le décompte s'écoule principalement une fois la rame arrêtée (ou en cours d'immobilisation)
      const tickRate = this.tram.speedKmh < 1.5 ? 1.0 : 0.25;
      this.pccRegulation.holdRemainingSec = Math.max(
        0,
        this.pccRegulation.holdRemainingSec - dt * tickRate
      );
      if (this.pccRegulation.holdRemainingSec <= 0) {
        this.pccRegulation.holdUntilNotice = false;
        this.pccRegulation.holdReason = null;
        this.pccRegulation.holdRemainingSec = 0;
        const releaseMsg =
          `PCC Régulation ${this.lineId} : Fin de retenue — vous pouvez reprendre votre marche.`;
        this.pccMessage = {
          id: this.bannerSeq++,
          text: releaseMsg,
          expiresAt: this.telemetry.simTimeSec + 7.5,
        };
        this.pushToast(releaseMsg, 'INFO');
        if (this.tram.controlMode === 'DRIVING') {
          audioEngine.playRadioChirp(false);
          audioEngine.playSaeivDepartureBeep();
        }
      }
    }

    // Contrôle rapide anti-saturation des terminus (Règles 3 & 5)
    this.pccSatReliefAccum += dt;
    if (this.pccSatReliefAccum >= 1.5) {
      this.pccSatReliefAccum = 0;
      if (this.pccRegulation.mode !== 'TRAFFIC_INTERRUPTED') {
        this.checkTerminusSaturationRelief(this.telemetry.simTimeSec);
      }
    }

    // Régulation active PCC IA : lissage dynamique des intervalles (terminus & en ligne) + injection Orly + fin de service + TP IA rare
    this.pccEqualizeAccum += dt;
    if (this.pccEqualizeAccum >= 4.0) {
      this.pccEqualizeAccum = 0;
      this.updateEndOfServicePolicy();
      if (this.pccRegulation.mode !== 'TRAFFIC_INTERRUPTED') {
        this.equalizeHeadwaysWithPcc();
        this.dispatchOrlyDepotTramIfNeeded();
        this.assignRareAiProvisionalTerminusIfNeeded();
      }
    }

    // Détection automatique & fin de perturbation globale sur la ligne T9
    this.lineDisruptionEvalAccum += dt;
    if (this.lineDisruptionEvalAccum >= 2.0) {
      const stepSec = this.lineDisruptionEvalAccum;
      this.lineDisruptionEvalAccum = 0;
      const hwSec = this.getEffectiveHeadwayPhysicalSec();
      const now = this.telemetry.simTimeSec;
      const cabPos = this.getCabWorldPositions();

      const t1Positions: number[] = [];
      for (const a of this.aheadTrams) {
        if (!a.inInterruptedZone && (a.turnaroundPhase ?? 'NONE') === 'NONE') t1Positions.push(a.s);
      }
      if (this.tram.activeCab === 'A' && Math.abs(cabPos.cabAX) < 1.8 && this.tram.terminusPhase === 'NONE') {
        t1Positions.push(this.tram.s);
      }
      t1Positions.sort((a, b) => a - b);

      const t2Positions: number[] = [];
      for (const o of this.oppositeTrams) {
        if (!o.inInterruptedZone && (o.turnaroundPhase ?? 'NONE') === 'NONE') t2Positions.push(o.s);
      }
      if (this.tram.activeCab === 'B' && cabPos.cabBX < -1.8 && (this.tram.terminusPhase === 'NONE' || this.tram.terminusPhase === 'RETURN_READY')) {
        t2Positions.push(this.tram.s);
      }
      t2Positions.sort((a, b) => a - b);

      let maxGapSec = 0;
      if (!this.isSingleTrack) {
        for (let i = 1; i < t1Positions.length; i++) {
          maxGapSec = Math.max(maxGapSec, (t1Positions[i] - t1Positions[i - 1]) / 8.8);
        }
        for (let i = 1; i < t2Positions.length; i++) {
          maxGapSec = Math.max(maxGapSec, (t2Positions[i] - t2Positions[i - 1]) / 8.8);
        }
        const activeTermS = this.getLineTerminusS();
        if (t1Positions.length > 0) {
          maxGapSec = Math.max(maxGapSec, Math.min(t1Positions[0] / 8.8, Math.max(0, now - this.lastTrack1DepartSimSec)));
        }
        if (t2Positions.length > 0) {
          maxGapSec = Math.max(maxGapSec, Math.min((activeTermS - t2Positions[t2Positions.length - 1]) / 8.8, Math.max(0, now - this.lastTrack2DepartSimSec)));
        }
      }

      let delayedCount = 0;
      let maxTramDelaySec = Math.max(0, this.computeCurrentDelaySeconds());
      if (maxTramDelaySec > Math.max(125, hwSec * 0.75)) delayedCount += 1;
      for (const a of this.aheadTrams) {
        if (a.inInterruptedZone || (a.turnaroundPhase ?? 'NONE') !== 'NONE') continue;
        const d = now + a.scheduleLeadSec - getScheduledTimeAtPosition(this.stations, a.s) + a.delayTimer;
        if (d > Math.max(125, hwSec * 0.75) || a.delayTimer > 12 || (a.closedStallSec ?? 0) >= 25) delayedCount += 1;
        maxTramDelaySec = Math.max(maxTramDelaySec, d);
      }
      for (const o of this.oppositeTrams) {
        if (o.inInterruptedZone || (o.turnaroundPhase ?? 'NONE') !== 'NONE') continue;
        const d = now + (o.scheduleLeadSec ?? 0) - this.getOppScheduleElapsedAt(o.s) + (o.delayTimer ?? 0);
        if (d > Math.max(125, hwSec * 0.75) || (o.delayTimer ?? 0) > 12 || (o.closedStallSec ?? 0) >= 25) delayedCount += 1;
        maxTramDelaySec = Math.max(maxTramDelaySec, d);
      }

      const gapThresholdSec = Math.max(hwSec * 1.75, hwSec + 170);
      const hardDisruptionCondition =
        this.pccRegulation.mode === 'TRAFFIC_INTERRUPTED' ||
        this.pccRegulation.mode === 'PROVISIONAL_TERMINUS' ||
        maxGapSec >= gapThresholdSec ||
        delayedCount >= 2 ||
        maxTramDelaySec >= Math.max(210, hwSec * 1.35);

      const trafficHealthy =
        this.pccRegulation.mode !== 'TRAFFIC_INTERRUPTED' &&
        this.pccRegulation.mode !== 'PROVISIONAL_TERMINUS' &&
        maxGapSec < hwSec * 1.35 &&
        delayedCount === 0 &&
        maxTramDelaySec < 115 &&
        !this.activeRadioIncident &&
        this.radioIncidentHoldTimer <= 0 &&
        !this.pccRegulation.holdUntilNotice;

      if (
        hardDisruptionCondition ||
        (this.pccRegulation.mode === 'DISRUPTED_ANNOUNCED' && !trafficHealthy)
      ) {
        this.lineDisruptionPhase = 'ACTIVE';
        this.lineDisruptionStabilizedSec = 0;
        this.lineDisruptionRecoverySec = 0;
        const isCritical =
          this.pccRegulation.mode === 'TRAFFIC_INTERRUPTED' ||
          maxGapSec >= gapThresholdSec * 1.25 ||
          maxTramDelaySec >= 300;
        let etaSuffix = '';
        if (
          this.pccRegulation.mode === 'TRAFFIC_INTERRUPTED' &&
          (this.interruptionResumeSimSec !== null || this.pccRegulation.interruptionRemainingSec > 0)
        ) {
          const resumeSec =
            this.interruptionResumeSimSec ?? now + this.pccRegulation.interruptionRemainingSec;
          etaSuffix = ` Retour à la normale prévu vers ${this.formatClockHhMm(resumeSec)}.`;
        } else if (
          this.pccRegulation.holdUntilNotice &&
          this.pccRegulation.holdRemainingSec > 0
        ) {
          etaSuffix = ` Reprise estimée vers ${this.formatClockHhMm(now + this.pccRegulation.holdRemainingSec)}.`;
        } else if (this.radioIncidentHoldTimer > 0) {
          etaSuffix = ` Reprise estimée vers ${this.formatClockHhMm(now + this.radioIncidentHoldTimer)}.`;
        }
        const disruptionMsg =
          this.pccRegulation.mode === 'TRAFFIC_INTERRUPTED'
            ? `Trafic interrompu sur la ligne ${this.lineId} (${this.pccRegulation.reason ?? 'incident'}).${etaSuffix}`
            : `Trafic perturbé sur l’ensemble de la ligne ${this.lineId} : d’importants retards entraînent des temps d’attente irréguliers.${etaSuffix}`;
        this.lineDisruption = {
          active: true,
          message: disruptionMsg,
          severity: isCritical ? 'CRITICAL' : 'WARNING',
          maxGapSec: Math.round(maxGapSec),
          isRecovery: false,
        };
        if (!this.lineDisruptionAnnounced) {
          this.lineDisruptionAnnounced = true;
          const bannerMsg =
            `Info Trafic ${this.lineId} : Trafic perturbé sur l’ensemble de la ligne — affichage ${this.isSingleTrack ? 'Infogare' : 'SIEL'} activé en stations.`;
          this.pccMessage = {
            id: this.bannerSeq++,
            text: bannerMsg,
            expiresAt: now + 8.0,
          };
          this.pushToast(bannerMsg, 'WARNING');
          this.logPccDecision(
            'RECOVERY',
            'Alerte trafic perturbé',
            `Écart max ~${Math.max(1, Math.round(maxGapSec / 60))} min détecté sur la ligne.`
          );
        }
      } else if (this.lineDisruptionPhase === 'ACTIVE' && trafficHealthy) {
        this.lineDisruptionStabilizedSec += stepSec;
        if (this.lineDisruptionStabilizedSec >= 16.0) {
          if (this.pccRegulation.mode === 'DISRUPTED_ANNOUNCED') {
            this.pccRegulation.mode = 'NORMAL';
            this.pccRegulation.reason = null;
            this.pccRegulation.disruptionAnnouncedCount = 0;
            this.pccSecondAnnounceDone = false;
          }
          this.lineDisruptionPhase = 'RECOVERED_BANNER';
          this.lineDisruptionRecoverySec = 120;
          const recoveryMsg = `Fin de perturbation sur la ligne ${this.lineId} : trafic rétabli à la normale.`;
          this.lineDisruption = {
            active: true,
            message: recoveryMsg,
            severity: 'WARNING',
            maxGapSec: Math.round(maxGapSec),
            isRecovery: true,
          };
          const bannerMsg =
            `Info Trafic ${this.lineId} : Fin de perturbation — trafic rétabli à la normale sur l’ensemble de la ligne.`;
          this.pccMessage = {
            id: this.bannerSeq++,
            text: bannerMsg,
            expiresAt: now + 9.0,
          };
          this.pushToast(bannerMsg, 'INFO');
          if (this.tram.controlMode === 'DRIVING') {
            audioEngine.playRadioChirp(false);
          }
          this.triggerAnnouncement(
            `Information trafic : la perturbation est terminée, le trafic est désormais rétabli à la normale sur l’ensemble de la ligne ${this.lineId}.`,
            'ALERT'
          );
          this.logPccDecision(
            'RECOVERY',
            `Fin de perturbation ${this.lineId}`,
            this.isSingleTrack
              ? 'Fréquences rétablies à la normale sur la voie unique.'
              : 'Fréquences rétablies à la normale sur Voie 1 et Voie 2.'
          );
        }
      } else if (this.lineDisruptionPhase === 'RECOVERED_BANNER') {
        this.lineDisruptionRecoverySec -= stepSec;
        if (this.lineDisruptionRecoverySec <= 0) {
          this.lineDisruptionPhase = 'NONE';
          this.lineDisruption = null;
          this.lineDisruptionAnnounced = false;
          this.lineDisruptionStabilizedSec = 0;
        }
      }
    }

    // Gestion d'une interruption temporaire de trafic en cours
    if (this.pccRegulation.mode === 'TRAFFIC_INTERRUPTED') {
      if (this.interruptionZoneMinS !== null && this.interruptionZoneMaxS !== null) {
        this.maintainLocalParcelleTurnbacks();
      }
      this.pccRegulation.interruptionRemainingSec = Math.max(
        0,
        this.pccRegulation.interruptionRemainingSec - dt
      );
      if (this.pccRegulation.interruptionRemainingSec <= 0) {
        this.pccRegulation.mode =
          this.pccRegulation.disruptionAnnouncedCount > 0
            ? 'DISRUPTED_ANNOUNCED'
            : 'NORMAL';
        this.pccRegulation.reason = null;
        this.pccRegulation.interruptionHoldSignalId = null;
        this.pccRegulation.interruptionElements = [];
        this.clearLocalInterruptionState();
        this.interruptionResumeSimSec = null;
        this.tram.damaged = false;
        this.tram.damagedWorldEnd = undefined;
        for (const a of this.aheadTrams) {
          if (a.damaged) {
            a.damaged = false;
            a.damagedWorldEnd = undefined;
            a.delayTimer = 0;
            a.delayedReason = null;
          }
        }
        for (const o of this.oppositeTrams) {
          if (o.damaged) {
            o.damaged = false;
            o.damagedWorldEnd = undefined;
            o.delayTimer = 0;
            o.delayedReason = null;
          }
        }
        this.visibleIncidents = this.visibleIncidents.filter((v) => v.kind !== 'CRASH_DEBRIS');
        this.radioIncidentSpeedCapKmh = null;
        this.radioIncidentSpeedCapTimer = 0;
        if (this.activeIncident?.startsWith('TRAFIC INTERROMPU')) {
          this.activeIncident = null;
        }
        this.telemetry.incidentsResolved += 1;
        const resumeMsg =
          `PCC Régulation ${this.lineId} : Incident terminé — reprise progressive du trafic sur l’ensemble de la ligne !`;
        this.pccMessage = {
          id: this.bannerSeq++,
          text: resumeMsg,
          expiresAt: this.telemetry.simTimeSec + 8,
        };
        this.pushToast(resumeMsg, 'INFO');
        if (this.tram.controlMode === 'DRIVING') {
          audioEngine.playRadioChirp(false);
        }
        this.triggerAnnouncement(
          'Mesdames et messieurs, le trafic reprend progressivement sur la ligne. Nous vous remercions pour votre patience.',
          'ALERT'
        );
      }
      return;
    }


    this.pccEvalAccum += dt;
    if (this.pccEvalAccum < 4.0) return;
    this.pccEvalAccum = 0;

    if (
      this.isSingleTrack ||
      !this.sandbox.autoIncidentsEnabled ||
      this.tram.controlMode === 'WALKING' ||
      this.tram.activeCab !== 'A' ||
      this.tram.terminusPhase !== 'NONE'
    ) {
      return;
    }

    const currentDelaySec = this.computeCurrentDelaySeconds();
    const minAheadDelayed = this.aheadTrams.some(
      (a) => a.s > this.tram.s && a.s - this.tram.s < 850 && a.delayTimer > 6
    );
    const intenseMode = this.realismLevel === 'INTENSE';

    // 1. Annonce officielle de perturbation PCC si retard important ou rame devant retenue
    const announceThresh = intenseMode ? 105 : 155;
    if (
      this.pccRegulation.disruptionAnnouncedCount === 0 &&
      (currentDelaySec >= announceThresh || (minAheadDelayed && currentDelaySec >= 75))
    ) {
      this.pccRegulation.disruptionAnnouncedCount = 1;
      if (this.pccRegulation.mode === 'NORMAL') {
        this.pccRegulation.mode = 'DISRUPTED_ANNOUNCED';
      }
      this.pccRegulation.reason =
        'Forte affluence et retards cumulés sur la ligne';
      const pccText =
        `PCC Régulation ${this.lineId} : Ligne fortement perturbée — annonce voyageurs diffusée, poursuivez avec prudence.`;
      this.pccMessage = {
        id: this.bannerSeq++,
        text: pccText,
        expiresAt: this.telemetry.simTimeSec + 8.5,
      };
      if (this.tram.controlMode === 'DRIVING') {
        audioEngine.playRadioChirp(true);
      }
      this.pushToast(pccText, 'WARNING');
      this.triggerAnnouncement(
        'Information trafic : en raison d’une forte affluence et d’incidents sur la ligne, le trafic est fortement perturbé. Nous vous prions de nous excuser pour la gêne occasionnée.',
        'ALERT'
      );
      return;
    }

    // 2. Interruption temporaire du trafic avec éléments physiques sur voie (rare, retard sévère)
    const interruptThresh = intenseMode ? 175 : 250;
    if (
      this.realismLevel !== 'CALM' &&
      !this.pccInterruptionRolled &&
      currentDelaySec >= interruptThresh &&
      this.tram.speedKmh < 55
    ) {
      const targetIx = this.intersections.find(
        (ix) =>
          (ix.kind === 'INTERSECTION' || ix.kind === 'PEDESTRIAN') &&
          ix.s - this.tram.s > 190 &&
          ix.s - this.tram.s < 460
      );
      if (targetIx) {
        this.pccInterruptionRolled = true;
        const kinds: TrafficInterruptionElement['kind'][] =
          targetIx.kind === 'INTERSECTION'
            ? ['MAINTENANCE_CREW', 'POLICE_BARRIER', 'ROAD_ACCIDENT']
            : ['MAINTENANCE_CREW', 'POLICE_BARRIER'];
        const chosenKind = kinds[Math.floor(Math.random() * kinds.length)];
        const reasonText =
          chosenKind === 'MAINTENANCE_CREW'
            ? 'Intervention urgente équipes caténaire/voie'
            : chosenKind === 'POLICE_BARRIER'
              ? 'Intervention forces de l’ordre aux abords des voies'
              : `Accident routier au carrefour ${targetIx.name}`;
        const elem: TrafficInterruptionElement = {
          id: `pcc-int-${Date.now()}`,
          s: targetIx.s,
          kind: chosenKind,
          label: reasonText,
        };
        const intDurationSec = 900 + Math.random() * 480;
        this.interruptionZoneMinS = null;
        this.interruptionZoneMaxS = null;
        this.interruptionResumeSimSec = this.telemetry.simTimeSec + intDurationSec;
        const resumeClock = this.formatClockHhMm(this.interruptionResumeSimSec);
        this.pccRegulation = {
          ...this.pccRegulation,
          mode: 'TRAFFIC_INTERRUPTED',
          reason: reasonText,
          interruptionRemainingSec: intDurationSec,
          interruptionHoldSignalId: targetIx.id,
          interruptionElements: [elem],
          disruptionAnnouncedCount: this.pccRegulation.disruptionAnnouncedCount + 1,
        };
        targetIx.phase = 'ROAD_GREEN';
        targetIx.r17 = 'HORIZONTAL';
        const msg = `PCC Régulation ${this.lineId} : INTERRUPTION DE TRAFIC (${reasonText} à ${targetIx.name}) — retour à la normale estimé vers ${resumeClock}.`;
        this.pccMessage = {
          id: this.bannerSeq++,
          text: msg,
          expiresAt: this.telemetry.simTimeSec + 10,
        };
        if (this.tram.controlMode === 'DRIVING') {
          audioEngine.playRadioChirp(true);
        }
        this.pushToast(msg, 'CRITICAL');
        this.triggerAnnouncement(
          `Attention voyageurs : en raison d’un incident (${reasonText.toLowerCase()}), le trafic est momentanément interrompu. Retour à la normale estimé vers ${resumeClock}. Merci de patienter à bord.`,
          'ALERT'
        );
        return;
      }
    }

    // 2b. Ordre ponctuel du PCC : uniquement lorsque la rame est déjà arrêtée en STATION (jamais en pleine interstation)
    const atPlatHold = this.findPlatformAtTram();
    const aheadClose = this.aheadTrams.some(
      (a) => a.s > this.tram.s && a.s - this.tram.s < 240
    );
    if (
      !this.pccHoldRolled &&
      !this.pccRegulation.holdUntilNotice &&
      atPlatHold !== null &&
      this.tram.speedKmh < 2.2 &&
      this.telemetry.elapsedRunSec > 160 &&
      (aheadClose || currentDelaySec < -135 || (this.realismLevel !== 'CALM' && Math.random() < 0.008))
    ) {
      this.pccHoldRolled = true;
      const holdReason = aheadClose
        ? 'Régulation PCC : espacement rame précédente — retenue à quai'
        : currentDelaySec < -135
          ? 'Régulation PCC : avance horaire importante — retenue en station'
          : 'Régulation PCC : lissage fréquence en station';
      this.pccRegulation.holdUntilNotice = true;
      this.pccRegulation.holdReason = holdReason;
      this.pccRegulation.holdRemainingSec = 14 + Math.random() * 8;
      const holdMsg = `PCC Régulation ${this.lineId} (${atPlatHold.name}) : STOP — Restez à quai jusqu’à nouvel ordre (${holdReason}).`;
      this.pccMessage = {
        id: this.bannerSeq++,
        text: holdMsg,
        expiresAt: this.telemetry.simTimeSec + 9,
      };
      if (this.tram.controlMode === 'DRIVING') {
        audioEngine.playRadioChirp(true);
      }
      this.pushToast(holdMsg, 'CRITICAL');
      return;
    }

    // 3. Décision rare de Terminus Provisoire conducteur pour résorber un retard sévère
    const provThresh = intenseMode ? 195 : 255;
    if (
      !this.pccProvisionalRolled &&
      currentDelaySec >= provThresh &&
      this.pccRegulation.mode !== 'PROVISIONAL_TERMINUS'
    ) {
      const crossoverIds = ['porte-de-choisy', 'mairie-de-vitry', 'rouget-de-lisle', 'les-saules'];
      const candidate = this.stations.find(
        (st) =>
          crossoverIds.includes(st.id) &&
          st.s - this.tram.s >= 340 &&
          st.order <= this.stations.length - 3
      );
      if (candidate) {
        this.pccProvisionalRolled = true;
        candidate.platformPassengers = 0;
        this.refreshStationDynamicMeta(candidate);
        this.pccRegulation = {
          ...this.pccRegulation,
          mode: 'PROVISIONAL_TERMINUS',
          reason: `Régulation PCC (+${Math.round(currentDelaySec / 60)} min de retard)`,
          provisionalTerminusId: candidate.id,
          provisionalTerminusName: candidate.name,
          provisionalTerminusS: candidate.s,
          disruptionAnnouncedCount: this.pccRegulation.disruptionAnnouncedCount + 1,
        };
        const platStartS = candidate.s - 46;
        this.terminusSwitch = {
          id: `term-sw-prov-${candidate.id}`,
          name: `Aiguille Terminus Provisoire ${candidate.name}`,
          s: platStartS - 50,
          switchStartS: platStartS - 30,
          switchEndS: platStartS,
          aspect: 'ORANGE_DIAGONAL',
          occupiedTimer: 0,
          directToDeparture: true,
          violationLogged: false,
        };
        this.terminusApproachRolled = true;
        this.terminusSwitchNotified = false;
        this.telemetry.totalStations = candidate.order;
        this.isolateProvisionalCutOff(candidate.s);
        const provDest = this.getCanonicalForwardDest();
        for (const a of this.aheadTrams) {
          if (a.s <= candidate.s + 25) {
            a.destinationLabel = provDest;
          }
        }

        const pccOrder = `PCC Régulation ${this.lineId} : Retard critique — service limité ! TERMINUS PROVISOIRE ordonné à ${candidate.name} (aiguillage en diagonale).`;
        this.pccMessage = {
          id: this.bannerSeq++,
          text: pccOrder,
          expiresAt: this.telemetry.simTimeSec + 10,
        };
        if (this.tram.controlMode === 'DRIVING') {
          audioEngine.playRadioChirp(true);
        }
        this.pushToast(pccOrder, 'CRITICAL');
        this.logPccDecision(
          'PROVISIONAL',
          `Terminus provisoire · ${candidate.name}`,
          `Retard joueur +${Math.round(currentDelaySec / 60)} min : retournement anticipé activé.`
        );
        this.triggerAnnouncement(
          `Mesdames et messieurs, ce tramway a pour terminus provisoire ${candidate.name} en raison d’importantes perturbations sur la ligne. La desserte continue jusqu’à ${candidate.name} où tous les voyageurs seront invités à descendre.`,
          'ALERT'
        );
      }
    } else if (
      !this.pccSecondAnnounceDone &&
      currentDelaySec >= 145 &&
      this.pccRegulation.disruptionAnnouncedCount === 1
    ) {
      this.pccSecondAnnounceDone = true;
      this.triggerAnnouncement(
        'Nous vous rappelons que le trafic reste très perturbé sur l’ensemble de la ligne. Merci de faciliter la montée et la descente aux portes.',
        'ALERT'
      );
    }
  }

  /**
   * Règles 3 & 5 : Exception anti-saturation stricte aux deux terminus.
   * Si quai d'arrivée + tiroir + quai de départ sont TOUS pleins ET qu'une rame attend derrière pour entrer,
   * la rame en tête au quai de départ part immédiatement, et la suivante ne s'enchaîne pas derrière.
   */
  private checkTerminusSaturationRelief(now: number) {
    if (this.isSingleTrack) return;
    const hwSec = this.getEffectiveHeadwayPhysicalSec();
    const termS = this.getLineTerminusS();
    const cabPos = this.getCabWorldPositions();

    // 1. Terminus Origine (s ≈ 0, départs Voie 1)
    if (now >= this.track1EarlyReliefCooldownUntil) {
      let leadAiDep: AheadTram | null = null;
      let leadPlayerDep = false;
      let minDepDue = Infinity;

      for (let i = 0; i < this.aheadTrams.length; i++) {
        const a = this.aheadTrams[i];
        if (
          a.turnaroundPhase === 'AT_DEPARTURE_PLATFORM' &&
          a.s <= 20 &&
          (a.returnDepartureSimSec ?? 0) > now + 3
        ) {
          const d = a.returnDepartureSimSec ?? Infinity;
          if (d < minDepDue) {
            minDepDue = d;
            leadAiDep = a;
            leadPlayerDep = false;
          }
        }
      }
      if (
        !this.evacuatedEmptyRun &&
        this.tram.activeCab === 'A' &&
        this.tram.s <= 25 &&
        this.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM' &&
        !this.tram.departureAuthorized &&
        this.tram.returnDepartureSimSec !== null &&
        this.tram.returnDepartureSimSec > now + 3 &&
        this.tram.returnDepartureSimSec < minDepDue
      ) {
        leadPlayerDep = true;
        leadAiDep = null;
      }

      if (leadAiDep || leadPlayerDep) {
        const tiroirBusy =
          !this.isOriginTiroirClear() ||
          this.isOriginThroatBusy();

        const arrPlatBusy =
          this.oppositeTrams.some((o) => o.turnaroundPhase === 'AT_ARRIVAL_PLATFORM' && o.s <= 15) ||
          (this.tram.activeCab === 'B' &&
            !this.tram.onDepartureTrack &&
            this.tram.s <= 15 &&
            this.tram.s >= -55 &&
            (this.tram.terminusPhase === 'NONE' || this.tram.terminusPhase === 'AT_ARRIVAL_PLATFORM') &&
            this.tram.speedKmh < 1.5);

        const waitingBehind =
          this.oppositeTrams.some(
            (o) => (o.turnaroundPhase ?? 'NONE') === 'NONE' && o.s > 5 && o.s <= 420
          ) ||
          (this.tram.activeCab === 'B' &&
            !this.tram.onDepartureTrack &&
            cabPos.cabBS > 5 &&
            cabPos.cabBS <= 420);

        if (tiroirBusy && arrPlatBusy && waitingBehind) {
          if (leadAiDep) {
            leadAiDep.returnDepartureSimSec = now;
            leadAiDep.turnaroundTimer = 0;
            leadAiDep.delayedReason = 'Départ anticipé anti-saturation terminus';
          } else if (leadPlayerDep) {
            this.tram.returnDepartureSimSec = now;
            this.tram.departureCountdownSec = 0;
            this.tram.departureAuthorized = true;
            const msg =
              `PCC Régulation ${this.lineId} : Terminus saturé — départ immédiat autorisé pour libérer la file.`;
            this.pccMessage = { id: this.bannerSeq++, text: msg, expiresAt: now + 8 };
            this.pushToast(msg, 'INFO');
            if (this.tram.controlMode === 'DRIVING') {
              audioEngine.playRadioChirp(false);
              audioEngine.playSaeivDepartureBeep();
            }
          }

          // Règle 5 : Verrou anti-enchaînement pour la rame suivante
          const minNextSlot = now + hwSec;
          this.track1EarlyReliefCooldownUntil =
            now + Math.max(150, Math.round(hwSec * 0.85));
          this.nextTrack1SlotSimSec = Math.max(this.nextTrack1SlotSimSec, minNextSlot);
          for (const a of this.aheadTrams) {
            if (a !== leadAiDep && a.s <= 30 && a.turnaroundPhase && a.turnaroundPhase !== 'NONE') {
              a.returnDepartureSimSec = Math.max(a.returnDepartureSimSec ?? 0, minNextSlot);
            }
          }
          for (const o of this.oppositeTrams) {
            if (o.s <= 10 && o.turnaroundPhase && o.turnaroundPhase !== 'NONE') {
              o.returnDepartureSimSec = Math.max(o.returnDepartureSimSec ?? 0, minNextSlot);
            }
          }
          if (!leadPlayerDep && this.tram.activeCab === 'A' && this.tram.s <= 35 && this.tram.returnDepartureSimSec !== null) {
            this.tram.returnDepartureSimSec = Math.max(this.tram.returnDepartureSimSec, minNextSlot);
          }
          this.logPccDecision(
            'EQUALIZE',
            `Anti-saturation · ${this.stations[0]?.name ?? 'Origine'}`,
            'Quais et tiroir pleins avec rame en attente : départ tête avancé, rame suivante maintenue à la fréquence.'
          );
        }
      }
    }

    // 2. Terminus Aval (s ≈ termS, départs Voie 2)
    if (now >= this.track2EarlyReliefCooldownUntil) {
      let leadAiDep: OppositeTram | null = null;
      let leadPlayerDep = false;
      let minDepDue = Infinity;

      for (let i = 0; i < this.oppositeTrams.length; i++) {
        const o = this.oppositeTrams[i];
        if (
          o.turnaroundPhase === 'AT_DEPARTURE_PLATFORM' &&
          o.s >= termS - 65 &&
          (o.returnDepartureSimSec ?? 0) > now + 3
        ) {
          const d = o.returnDepartureSimSec ?? Infinity;
          if (d < minDepDue) {
            minDepDue = d;
            leadAiDep = o;
            leadPlayerDep = false;
          }
        }
      }
      if (
        !this.evacuatedEmptyRun &&
        (this.tram.activeCab === 'B' || this.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM') &&
        this.tram.s >= termS - 65 &&
        this.tram.s <= termS + 10 &&
        !this.tram.departureAuthorized &&
        this.tram.returnDepartureSimSec !== null &&
        this.tram.returnDepartureSimSec > now + 3 &&
        this.tram.returnDepartureSimSec < minDepDue
      ) {
        leadPlayerDep = true;
        leadAiDep = null;
      }

      if (leadAiDep || leadPlayerDep) {
        const tiroirBusy =
          !this.isTerminusTiroirClear(termS) ||
          this.isTerminusThroatBusy(termS);

        const arrPlatBusy =
          this.aheadTrams.some(
            (a) => a.turnaroundPhase === 'AT_ARRIVAL_PLATFORM' && a.s >= termS - 20
          ) ||
          (this.tram.activeCab === 'A' &&
            !this.tram.onDepartureTrack &&
            this.tram.s >= termS - 20 &&
            this.tram.s <= termS + 15 &&
            (this.tram.terminusPhase === 'NONE' || this.tram.terminusPhase === 'AT_ARRIVAL_PLATFORM') &&
            this.tram.speedKmh < 1.5);

        const waitingBehind =
          this.aheadTrams.some(
            (a) => (a.turnaroundPhase ?? 'NONE') === 'NONE' && a.s >= termS - 420 && a.s < termS - 18
          ) ||
          (this.tram.activeCab === 'A' &&
            !this.tram.onDepartureTrack &&
            cabPos.cabAS >= termS - 420 &&
            cabPos.cabAS < termS - 18);

        if (tiroirBusy && arrPlatBusy && waitingBehind) {
          if (leadAiDep) {
            leadAiDep.returnDepartureSimSec = now;
            leadAiDep.turnaroundTimer = 0;
            leadAiDep.delayedReason = 'Départ anticipé anti-saturation terminus';
          } else if (leadPlayerDep) {
            this.tram.returnDepartureSimSec = now;
            this.tram.departureCountdownSec = 0;
            this.tram.departureAuthorized = true;
            this.initReturnSchedule(now);
            const msg =
              `PCC Régulation ${this.lineId} : Terminus saturé — départ immédiat autorisé pour libérer la file.`;
            this.pccMessage = { id: this.bannerSeq++, text: msg, expiresAt: now + 8 };
            this.pushToast(msg, 'INFO');
            if (this.tram.controlMode === 'DRIVING') {
              audioEngine.playRadioChirp(false);
              audioEngine.playSaeivDepartureBeep();
            }
          }

          // Règle 5 : Verrou anti-enchaînement pour la rame suivante
          const minNextSlot = now + hwSec;
          this.track2EarlyReliefCooldownUntil =
            now + Math.max(150, Math.round(hwSec * 0.85));
          this.nextTrack2SlotSimSec = Math.max(this.nextTrack2SlotSimSec, minNextSlot);
          for (const o of this.oppositeTrams) {
            if (o !== leadAiDep && o.s >= termS - 65 && o.turnaroundPhase && o.turnaroundPhase !== 'NONE') {
              o.returnDepartureSimSec = Math.max(o.returnDepartureSimSec ?? 0, minNextSlot);
            }
          }
          for (const a of this.aheadTrams) {
            if (a.s >= termS - 25 && a.turnaroundPhase && a.turnaroundPhase !== 'NONE') {
              a.returnDepartureSimSec = Math.max(a.returnDepartureSimSec ?? 0, minNextSlot);
            }
          }
          if (
            !leadPlayerDep &&
            this.tram.s >= termS - 65 &&
            this.tram.returnDepartureSimSec !== null
          ) {
            this.tram.returnDepartureSimSec = Math.max(this.tram.returnDepartureSimSec, minNextSlot);
          }
          this.logPccDecision(
            'EQUALIZE',
            `Anti-saturation · ${this.getLineTerminusStation().name}`,
            'Quais et tiroir pleins avec rame en attente : départ tête avancé, rame suivante maintenue à la fréquence.'
          );
        }
      }
    }
  }

  /**
   * IA de régulation PCC : lisse dynamiquement les intervalles de départ aux terminus et en ligne
   * (y compris pour la rame du joueur) afin d'éviter les trains groupés suivis d'un gros trou.
   */
  private equalizeHeadwaysWithPcc() {
    if (this.isSingleTrack) return;
    const now = this.telemetry.simTimeSec;
    const hwSec = this.getEffectiveHeadwayPhysicalSec();
    const activeTermS = this.getLineTerminusS();

    interface SlotItem {
      depSec: number;
      adjustable: boolean;
      apply: (newDepSec: number) => void;
    }

    const equalizeTerminusQueue = (
      items: SlotItem[],
      lastDepartSec: number,
      termLabel: string
    ) => {
      if (items.length < 2) return;
      items.sort((a, b) => a.depSec - b.depSec);
      const minGapTrigger = Math.max(hwSec * 1.45, 220);
      const minSafeFloor = 120;
      const snapStep = 15;

      // Passe arrière-avant : ne jamais retarder la rame de tête déjà à quai de départ (i === 0)
      for (let i = 1; i < items.length - 1; i++) {
        const curr = items[i];
        if (!curr.adjustable) continue;
        const next = items[i + 1];
        const gapAfter = next.depSec - curr.depSec;
        if (gapAfter <= minGapTrigger) continue;

        const prevAnchor = items[i - 1].depSec;
        const minSafeAfterPrev = prevAnchor + Math.max(minSafeFloor, hwSec * 0.85);
        const midTarget = (Math.max(now + 20, prevAnchor) + next.depSec) * 0.5;
        const maxHoldCap = now + Math.min(420, Math.max(240, hwSec * 1.5));
        const clamped = Math.max(
          minSafeAfterPrev,
          Math.min(
            next.depSec - Math.max(minSafeFloor, hwSec * 0.85),
            maxHoldCap,
            midTarget
          )
        );
        const snapped = Math.max(curr.depSec, Math.round(clamped / snapStep) * snapStep);
        if (
          snapped - curr.depSec >= 35 &&
          next.depSec - snapped >= Math.max(minSafeFloor, hwSec * 0.72)
        ) {
          curr.depSec = snapped;
          curr.apply(snapped);
          this.logPccDecision(
            'EQUALIZE',
            `Lissage départ · ${termLabel}`,
            `Départ recalé à ${this.formatClockHhMm(snapped)} pour résorber un trou aval.`
          );
        }
      }
    };

    // 1a. Terminus Origine (s = 0, départs Voie 1)
    const originQueue: SlotItem[] = [];
    for (const a of this.aheadTrams) {
      const p = a.turnaroundPhase ?? 'NONE';
      if (a.retiringToOrlyDepot || p === 'TO_DEPOT') continue;
      if (
        a.s <= 40 &&
        (p === 'AT_DEPARTURE_PLATFORM' ||
          p === 'SHUNT_TO_DEPARTURE' ||
          p === 'IN_TIROIR' ||
          p === 'FROM_DEPOT' ||
          p === 'RETURN_READY')
      ) {
        const dep = a.returnDepartureSimSec ?? now + 35;
        originQueue.push({
          depSec: dep,
          adjustable: p === 'AT_DEPARTURE_PLATFORM' && dep - now > 12,
          apply: (newDep) => {
            a.returnDepartureSimSec = newDep;
            a.plannedHoldSec = Math.max(0, newDep - now);
            a.delayedReason = 'Régulation SAEIV : rééquilibrage fréquence';
            this.nextTrack1SlotSimSec = Math.max(this.nextTrack1SlotSimSec, newDep + hwSec);
          },
        });
      }
    }
    for (const o of this.oppositeTrams) {
      const p = o.turnaroundPhase ?? 'NONE';
      if (o.retiringToOrlyDepot || p === 'TO_DEPOT') continue;
      if (p === 'AT_ARRIVAL_PLATFORM' || p === 'SHUNT_TO_TIROIR' || p === 'IN_TIROIR') {
        const estReady =
          now + (p === 'IN_TIROIR' ? (o.turnaroundTimer ?? 15) + 22 : o.useDiagonalTurnout ? 20 : 52);
        originQueue.push({
          depSec: o.returnDepartureSimSec ?? Math.max(estReady, this.lastTrack1DepartSimSec + hwSec),
          adjustable: false,
          apply: () => undefined,
        });
      } else if (p === 'NONE' && o.s > 25 && o.s <= 2200) {
        const etaArr = Math.max(0, o.s / 5.8);
        originQueue.push({
          depSec: now + etaArr + 45,
          adjustable: false,
          apply: () => undefined,
        });
      }
    }
    if (
      !this.evacuatedEmptyRun &&
      this.tram.activeCab === 'A' &&
      this.tram.s <= 45 &&
      !this.tram.departureAuthorized &&
      this.tram.returnDepartureSimSec !== null
    ) {
      const pDep = this.tram.returnDepartureSimSec;
      originQueue.push({
        depSec: pDep,
        adjustable: this.tram.speedKmh < 1.5 && pDep - now > 15,
        apply: (newDep) => {
          this.tram.returnDepartureSimSec = newDep;
          this.tram.departureCountdownSec = Math.max(0, Math.round(newDep - now));
          this.nextTrack1SlotSimSec = Math.max(this.nextTrack1SlotSimSec, newDep + hwSec);
          const msg = `PCC Régulation ${this.lineId} : Trou important en approche — votre départ est régulé à ${this.formatClockHhMm(newDep)} pour lisser la fréquence.`;
          this.pccMessage = { id: this.bannerSeq++, text: msg, expiresAt: now + 9 };
          this.pushToast(msg, 'INFO');
          if (this.tram.controlMode === 'DRIVING') {
            audioEngine.playRadioChirp(false);
          }
        },
      });
    }
    equalizeTerminusQueue(originQueue, this.lastTrack1DepartSimSec, this.stations[0]?.name ?? 'Origine');

    // 1b. Terminus Aval (s = activeTermS, départs Voie 2)
    const termQueue: SlotItem[] = [];
    for (const o of this.oppositeTrams) {
      const p = o.turnaroundPhase ?? 'NONE';
      if (o.retiringToOrlyDepot || p === 'TO_DEPOT') continue;
      if (
        o.s >= activeTermS - 65 &&
        (p === 'AT_DEPARTURE_PLATFORM' ||
          p === 'SHUNT_TO_DEPARTURE' ||
          p === 'IN_TIROIR' ||
          p === 'FROM_DEPOT' ||
          p === 'RETURN_READY')
      ) {
        const dep = o.returnDepartureSimSec ?? now + 35;
        termQueue.push({
          depSec: dep,
          adjustable: p === 'AT_DEPARTURE_PLATFORM' && dep - now > 12,
          apply: (newDep) => {
            o.returnDepartureSimSec = newDep;
            o.plannedHoldSec = Math.max(0, newDep - now);
            o.delayedReason = 'Régulation SAEIV : rééquilibrage fréquence';
            this.nextTrack2SlotSimSec = Math.max(this.nextTrack2SlotSimSec, newDep + hwSec);
          },
        });
      }
    }
    for (const a of this.aheadTrams) {
      const p = a.turnaroundPhase ?? 'NONE';
      if (a.retiringToOrlyDepot || p === 'TO_DEPOT') continue;
      if (p === 'AT_ARRIVAL_PLATFORM' || p === 'SHUNT_TO_TIROIR' || p === 'IN_TIROIR') {
        const estReady =
          now + (p === 'IN_TIROIR' ? (a.turnaroundTimer ?? 15) + 22 : a.useDiagonalTurnout ? 20 : 52);
        termQueue.push({
          depSec: a.returnDepartureSimSec ?? Math.max(estReady, this.lastTrack2DepartSimSec + hwSec),
          adjustable: false,
          apply: () => undefined,
        });
      } else if (p === 'NONE' && a.s < activeTermS - 20 && activeTermS - a.s <= 2200) {
        const etaArr = Math.max(0, (activeTermS - a.s) / 5.8);
        termQueue.push({
          depSec: now + etaArr + 45,
          adjustable: false,
          apply: () => undefined,
        });
      }
    }
    if (
      !this.evacuatedEmptyRun &&
      (this.tram.activeCab === 'B' || this.tram.terminusPhase === 'SHUNT_TO_DEPARTURE' || this.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM') &&
      this.tram.s >= activeTermS - 65 &&
      !this.tram.departureAuthorized &&
      this.tram.returnDepartureSimSec !== null
    ) {
      const pDep = this.tram.returnDepartureSimSec;
      termQueue.push({
        depSec: pDep,
        adjustable: this.tram.speedKmh < 1.5 && pDep - now > 15,
        apply: (newDep) => {
          this.tram.returnDepartureSimSec = newDep;
          this.tram.departureCountdownSec = Math.max(0, Math.round(newDep - now));
          this.initReturnSchedule(newDep);
          this.nextTrack2SlotSimSec = Math.max(this.nextTrack2SlotSimSec, newDep + hwSec);
          const msg = `PCC Régulation ${this.lineId} : Rame suivante très retardée — votre départ est lissé à ${this.formatClockHhMm(newDep)} pour maintenir la fréquence.`;
          this.pccMessage = { id: this.bannerSeq++, text: msg, expiresAt: now + 9 };
          this.pushToast(msg, 'INFO');
          if (this.tram.controlMode === 'DRIVING') {
            audioEngine.playRadioChirp(false);
          }
        },
      });
    }
    equalizeTerminusQueue(termQueue, this.lastTrack2DepartSimSec, this.getLineTerminusStation().name);

    // 2. Régulation en ligne : si une rame arrêtée en station est collée à la précédente mais suivie d'un trou,
    // le PCC la retient le temps nécessaire pour recouper l'écart à parts égales.
    for (let i = 0; i < this.aheadTrams.length; i++) {
      const a = this.aheadTrams[i];
      if ((a.turnaroundPhase ?? 'NONE') !== 'NONE' || a.doorState === 'CLOSED' || (a.delayTimer ?? 0) > 0) {
        continue;
      }
      if (!a.lastServedStationId || a.lastPccHoldStationId === a.lastServedStationId) continue;

      let leaderS = activeTermS;
      let followerS = 0;
      for (const other of this.aheadTrams) {
        if (other.id === a.id || (other.turnaroundPhase ?? 'NONE') !== 'NONE') continue;
        if (other.s > a.s && other.s < leaderS) leaderS = other.s;
        if (other.s < a.s && other.s > followerS) followerS = other.s;
      }
      const gapFrontSec = Math.max(0, getScheduledTimeAtPosition(this.stations, leaderS) - getScheduledTimeAtPosition(this.stations, a.s));
      const gapBackSec = Math.max(0, getScheduledTimeAtPosition(this.stations, a.s) - getScheduledTimeAtPosition(this.stations, followerS));
      if (gapFrontSec < hwSec * 0.52 && gapBackSec > Math.max(hwSec * 1.55, gapFrontSec * 2.4)) {
        const addHoldSec = Math.round(Math.max(25, Math.min(180, hwSec * 0.75, (gapBackSec - gapFrontSec) * 0.38)));
        a.lastPccHoldStationId = a.lastServedStationId;
        a.dwellTimer += addHoldSec;
        a.plannedHoldSec = (a.plannedHoldSec ?? 0) + addHoldSec;
        a.delayedReason = 'Régulation SAEIV : rééquilibrage fréquence';
      }
    }

    for (let i = 0; i < this.oppositeTrams.length; i++) {
      const o = this.oppositeTrams[i];
      if ((o.turnaroundPhase ?? 'NONE') !== 'NONE' || o.doorState === 'CLOSED' || (o.delayTimer ?? 0) > 0) {
        continue;
      }
      if (!o.lastServedStationId || o.lastPccHoldStationId === o.lastServedStationId) continue;

      let leaderS = 0;
      let followerS = activeTermS;
      for (const other of this.oppositeTrams) {
        if (other.id === o.id || (other.turnaroundPhase ?? 'NONE') !== 'NONE') continue;
        if (other.s < o.s && other.s > leaderS) leaderS = other.s;
        if (other.s > o.s && other.s < followerS) followerS = other.s;
      }
      const oElapsed = this.getOppScheduleElapsedAt(o.s);
      const gapFrontSec = Math.max(0, oElapsed - this.getOppScheduleElapsedAt(leaderS));
      const gapBackSec = Math.max(0, this.getOppScheduleElapsedAt(followerS) - oElapsed);
      if (gapFrontSec < hwSec * 0.52 && gapBackSec > Math.max(hwSec * 1.55, gapFrontSec * 2.4)) {
        const addHoldSec = Math.round(Math.max(25, Math.min(180, hwSec * 0.75, (gapBackSec - gapFrontSec) * 0.38)));
        o.lastPccHoldStationId = o.lastServedStationId;
        o.dwellTimer += addHoldSec;
        o.plannedHoldSec = (o.plannedHoldSec ?? 0) + addHoldSec;
        o.delayedReason = 'Régulation SAEIV : rééquilibrage fréquence';
      }
    }

    // Retenue de régulation ponctuelle si la rame joueur (conducteur ou déléguée IA) à quai intermédiaire est collée devant un trou arrière
    if (
      this.pccMidlineHoldCooldown <= 0 &&
      !this.pccRegulation.holdUntilNotice &&
      (this.tram.controlMode === 'DRIVING' || this.sandbox.aiPlayerTramAutopilot) &&
      this.tram.terminusPhase === 'NONE' &&
      this.tram.speedKmh < 1.5 &&
      this.telemetry.elapsedRunSec > 120
    ) {
      const atPlat = this.findPlatformAtTram();
      if (atPlat && atPlat.order > 1 && atPlat.order < this.stations.length - 1) {
        const hwCheckMin = hwSec;
        let gapFrontSec = 9999;
        let gapBackSec = 0;
        if (this.tram.activeCab === 'A') {
          let leaderS = activeTermS;
          let followerS = 0;
          for (const a of this.aheadTrams) {
            if ((a.turnaroundPhase ?? 'NONE') !== 'NONE') continue;
            if (a.s > this.tram.s && a.s < leaderS) leaderS = a.s;
            if (a.s < this.tram.s && a.s > followerS) followerS = a.s;
          }
          gapFrontSec = Math.max(0, getScheduledTimeAtPosition(this.stations, leaderS) - getScheduledTimeAtPosition(this.stations, this.tram.s));
          gapBackSec = Math.max(0, getScheduledTimeAtPosition(this.stations, this.tram.s) - getScheduledTimeAtPosition(this.stations, followerS));
        } else {
          let leaderS = 0;
          let followerS = activeTermS;
          for (const o of this.oppositeTrams) {
            if ((o.turnaroundPhase ?? 'NONE') !== 'NONE') continue;
            if (o.s < this.tram.s && o.s > leaderS) leaderS = o.s;
            if (o.s > this.tram.s && o.s < followerS) followerS = o.s;
          }
          const curEl = this.getOppScheduleElapsedAt(this.tram.s);
          gapFrontSec = Math.max(0, curEl - this.getOppScheduleElapsedAt(leaderS));
          gapBackSec = Math.max(0, this.getOppScheduleElapsedAt(followerS) - curEl);
        }
        if (gapFrontSec < hwCheckMin * 0.5 && gapBackSec > Math.max(hwCheckMin * 1.65, gapFrontSec * 2.5)) {
          const holdSec = Math.round(Math.max(28, Math.min(95, (gapBackSec - gapFrontSec) * 0.34)));
          this.pccMidlineHoldCooldown = 210;
          this.pccRegulation.holdUntilNotice = true;
          this.pccRegulation.holdReason = `Régulation PCC : trou d’intervalle en amont à ${atPlat.name}`;
          this.pccRegulation.holdRemainingSec = holdSec;
          const holdMsg = `PCC Régulation ${this.lineId} (${atPlat.name}) : Patientez ${holdSec} s à quai pour résorber le trou de desserte en amont.`;
          this.pccMessage = { id: this.bannerSeq++, text: holdMsg, expiresAt: now + 9 };
          this.pushToast(holdMsg, 'INFO');
          if (this.tram.controlMode === 'DRIVING') {
            audioEngine.playRadioChirp(false);
          }
          this.logPccDecision(
            'HOLD',
            `Retenue régulation · ${atPlat.name}`,
            `Maintien à quai ${holdSec} s pour équilibrer les intervalles.`
          );
        }
      }
    }

    // 2b. Régulation automatique de l'allure (Rattraper si très en retard, 30 km/h si avance/rattrapage d'un bouchon, retour à Normal dès retour dans les temps)
    if (this.pccAutoRegulationEnabled) {
      const applyAiPace = (
        tram: AheadTram | OppositeTram,
        tramLabel: string,
        mode: 'CATCHUP' | 'SLOW' | 'NORMAL',
        reasonLog: string
      ) => {
        tram.paceMode = mode;
        this.paceAssignedAtSec.set(tram.id, now);
        if (mode === 'CATCHUP') {
          this.pccFastTramIds.add(tram.id);
          if (tram.aiCautionSpeedKmh === 30) {
            tram.aiCautionSpeedKmh = null;
            tram.aiCautionTimer = 0;
          }
          tram.recoveryRegulationMode = 'NONE';
          tram.recoveryHoldStopsLeft = 0;
          tram.plannedHoldSec = 0;
          if (tram.doorState === 'OPEN' || tram.doorState === 'OPENING') {
            tram.dwellTimer = Math.min(tram.dwellTimer, 1.5);
          }
          this.logPccDecision('EQUALIZE', `Rattrapage auto · ${tramLabel}`, reasonLog);
        } else if (mode === 'SLOW') {
          this.pccFastTramIds.delete(tram.id);
          tram.aiCautionSpeedKmh = 30;
          tram.aiCautionTimer = 180;
          tram.recoveryRegulationMode = 'RECOVER_SLOW';
          tram.recoveryHoldStopsLeft = 2;
          this.logPccDecision('EQUALIZE', `Marche 30 km/h · ${tramLabel}`, reasonLog);
        } else {
          this.pccFastTramIds.delete(tram.id);
          if (tram.aiCautionSpeedKmh === 30) {
            tram.aiCautionSpeedKmh = null;
            tram.aiCautionTimer = 0;
          }
          tram.recoveryRegulationMode = 'NONE';
          tram.recoveryHoldStopsLeft = 0;
          this.logPccDecision('RECOVERY', `Allure normale · ${tramLabel}`, reasonLog);
        }
      };

      const evaluatePace = (
        id: string,
        currentPace: 'CATCHUP' | 'SLOW' | 'NORMAL',
        sinceAssigned: number,
        effectiveDelaySec: number,
        gapFrontSec: number | null,
        gapFrontM: number,
        gapBackSec: number | null,
        leaderDelaySec: number
      ): 'CATCHUP' | 'SLOW' | 'NORMAL' | null => {
        if (currentPace === 'CATCHUP') {
          const backOnTime =
            effectiveDelaySec <= 65 &&
            (gapFrontSec === null || gapFrontSec <= hwSec * 1.25);
          const caughtLeader =
            gapFrontM < 200 || (gapFrontSec !== null && gapFrontSec < hwSec * 0.70);
          if ((sinceAssigned >= 18 && backOnTime) || caughtLeader) {
            return 'NORMAL';
          }
          return null;
        }
        if (currentPace === 'SLOW') {
          const spaceRestored =
            effectiveDelaySec >= -35 &&
            (gapFrontSec === null || gapFrontSec >= hwSec * 0.65);
          if (effectiveDelaySec >= 45 || (sinceAssigned >= 18 && spaceRestored)) {
            return 'NORMAL';
          }
          return null;
        }
        if (sinceAssigned < 18) return null;
        const veryLate =
          effectiveDelaySec >= 115 ||
          (gapFrontSec !== null && gapFrontSec >= Math.max(hwSec * 1.45, hwSec + 115));
        const clearFrontForCatchup =
          gapFrontM >= 260 && (gapFrontSec === null || gapFrontSec >= hwSec * 0.78);
        if (veryLate && clearFrontForCatchup) {
          return 'CATCHUP';
        }
        const tooEarlyOrBunched =
          effectiveDelaySec <= -150 ||
          (gapFrontSec !== null &&
            gapFrontSec < hwSec * 0.45 &&
            ((leaderDelaySec > 90 && effectiveDelaySec <= -15) ||
              (gapBackSec !== null && gapBackSec > hwSec * 1.35 && effectiveDelaySec <= -135)));
        if (tooEarlyOrBunched && (id !== 'PLAYER' || this.telemetry.elapsedRunSec >= 60)) {
          return 'SLOW';
        }
        return null;
      };

      for (const a of this.aheadTrams) {
        if ((a.turnaroundPhase ?? 'NONE') !== 'NONE') continue;
        const curPace = a.paceMode ?? (this.pccFastTramIds.has(a.id) ? 'CATCHUP' : 'NORMAL');
        const sinceAssigned = now - (this.paceAssignedAtSec.get(a.id) ?? -999);
        const { gapFrontSec, gapFrontM, gapBackSec, leaderDelaySec } =
          this.computeHeadwayNeighbors(1, a.id, a.s);
        const effDelay = a.scheduleDelaySec ?? 0;
        const nextPace = evaluatePace(
          a.id,
          curPace,
          sinceAssigned,
          effDelay,
          gapFrontSec,
          gapFrontM,
          gapBackSec,
          leaderDelaySec
        );
        if (nextPace) {
          const lbl = `Rame V1 #${a.id.replace('ahead-', '')}`;
          const msg =
            nextPace === 'CATCHUP'
              ? `Retard/trou (+${Math.max(1, Math.round(effDelay / 60))} min) : rattrapage activé.`
              : nextPace === 'SLOW'
                ? 'Avance / rapprochement : marche limitée à 30 km/h.'
                : 'Rame revenue dans la tolérance (~1 min) : restrictions levées.';
          applyAiPace(a, lbl, nextPace, msg);
        }
      }

      for (const o of this.oppositeTrams) {
        if ((o.turnaroundPhase ?? 'NONE') !== 'NONE') continue;
        const curPace = o.paceMode ?? (this.pccFastTramIds.has(o.id) ? 'CATCHUP' : 'NORMAL');
        const sinceAssigned = now - (this.paceAssignedAtSec.get(o.id) ?? -999);
        const { gapFrontSec, gapFrontM, gapBackSec, leaderDelaySec } =
          this.computeHeadwayNeighbors(2, o.id, o.s);
        const effDelay = o.scheduleDelaySec ?? 0;
        const nextPace = evaluatePace(
          o.id,
          curPace,
          sinceAssigned,
          effDelay,
          gapFrontSec,
          gapFrontM,
          gapBackSec,
          leaderDelaySec
        );
        if (nextPace) {
          const lbl = `Rame V2 #${o.id.replace('opp-', '')}`;
          const msg =
            nextPace === 'CATCHUP'
              ? `Retard/trou (+${Math.max(1, Math.round(effDelay / 60))} min) : rattrapage activé.`
              : nextPace === 'SLOW'
                ? 'Avance / rapprochement : marche limitée à 30 km/h.'
                : 'Rame revenue dans la tolérance (~1 min) : restrictions levées.';
          applyAiPace(o, lbl, nextPace, msg);
        }
      }

      if (
        !this.evacuatedEmptyRun &&
        this.pendingPlayerPaceMode === null &&
        (this.tram.terminusPhase === 'NONE' || this.tram.terminusPhase === 'RETURN_READY')
      ) {
        const pTrack: 1 | 2 = this.tram.activeCab === 'B' ? 2 : 1;
        const { gapFrontSec, gapFrontM, gapBackSec, leaderDelaySec } =
          this.computeHeadwayNeighbors(pTrack, 'PLAYER', this.tram.s);
        const pDelay = this.computeCurrentDelaySeconds();
        const sinceP = now - this.playerPaceSetAtSimSec;
        const nextPlayerPace = evaluatePace(
          'PLAYER',
          this.playerPaceMode,
          sinceP,
          pDelay,
          gapFrontSec,
          gapFrontM,
          gapBackSec,
          leaderDelaySec
        );
        if (nextPlayerPace) {
          this.scheduleOrApplyPlayerPace(nextPlayerPace, 'AUTO', pDelay);
        }
      }
    }

    // 3. Réduction de fréquence / sur-dotation : envoi au dépôt d'Orly UNIQUEMENT sans créer de trou au départ d'Orly vers Place d'Italie
    const activeFleet =
      1 +
      this.aheadTrams.filter((a) => !a.retiringToOrlyDepot && (a.turnaroundPhase ?? 'NONE') !== 'TO_DEPOT').length +
      this.oppositeTrams.filter((o) => !o.retiringToOrlyDepot && (o.turnaroundPhase ?? 'NONE') !== 'TO_DEPOT').length;
    const targetFleet = this.getTargetTotalFleetCount();
    const orlyS = this.routeLengthM;
    const sinceOrlyDep =
      this.direction === 'SOUTHBOUND'
        ? now - this.lastTrack2DepartSimSec
        : now - this.lastTrack1DepartSimSec;
    const orlyToPdiTrams =
      this.direction === 'SOUTHBOUND'
        ? this.oppositeTrams.filter((o) => !o.retiringToOrlyDepot && (o.turnaroundPhase ?? 'NONE') !== 'TO_DEPOT')
        : this.aheadTrams.filter((a) => !a.retiringToOrlyDepot && (a.turnaroundPhase ?? 'NONE') !== 'TO_DEPOT');
    const orlyDirCount =
      orlyToPdiTrams.length +
      ((this.direction === 'SOUTHBOUND' ? this.tram.activeCab === 'B' : this.tram.activeCab === 'A') &&
      !this.playerRoutedToOrlyDepot &&
      this.tram.terminusPhase !== 'TO_DEPOT'
        ? 1
        : 0);
    const hasReadyNotDepartedAtOrly =
      this.direction === 'SOUTHBOUND'
        ? this.oppositeTrams.some(
            (o) =>
              !o.retiringToOrlyDepot &&
              (o.turnaroundPhase === 'AT_DEPARTURE_PLATFORM' ||
                o.turnaroundPhase === 'SHUNT_TO_DEPARTURE' ||
                o.turnaroundPhase === 'IN_TIROIR' ||
                o.turnaroundPhase === 'FROM_DEPOT' ||
                o.s >= orlyS - 65)
          ) ||
          this.aheadTrams.some(
            (a) => !a.retiringToOrlyDepot && a.turnaroundPhase !== 'TO_DEPOT' && a.s >= orlyS - 550
          ) ||
          (!this.evacuatedEmptyRun && !this.playerRoutedToOrlyDepot && this.tram.s >= orlyS - 650)
        : this.aheadTrams.some(
            (a) =>
              !a.retiringToOrlyDepot &&
              (a.turnaroundPhase === 'AT_DEPARTURE_PLATFORM' ||
                a.turnaroundPhase === 'SHUNT_TO_DEPARTURE' ||
                a.turnaroundPhase === 'IN_TIROIR' ||
                a.turnaroundPhase === 'FROM_DEPOT' ||
                a.s <= 65)
          ) ||
          this.oppositeTrams.some(
            (o) => !o.retiringToOrlyDepot && o.turnaroundPhase !== 'TO_DEPOT' && o.s <= 550
          ) ||
          (!this.evacuatedEmptyRun && !this.playerRoutedToOrlyDepot && this.tram.s <= 650);

    let maxOrlyDirGapSec = sinceOrlyDep;
    const dirPos = orlyToPdiTrams
      .filter((t) => (t.turnaroundPhase ?? 'NONE') === 'NONE')
      .map((t) => t.s)
      .sort((x, y) => x - y);
    for (let i = 1; i < dirPos.length; i++) {
      maxOrlyDirGapSec = Math.max(maxOrlyDirGapSec, (dirPos[i] - dirPos[i - 1]) / 8.8);
    }

    const orlyNeedsTrams =
      sinceOrlyDep > hwSec * 0.72 ||
      !hasReadyNotDepartedAtOrly ||
      orlyDirCount < Math.ceil(targetFleet * 0.48) ||
      maxOrlyDirGapSec > hwSec * 1.35;

    const hasLineGapOrDelay =
      this.pccRegulation.mode !== 'NORMAL' ||
      Boolean(this.lineDisruption?.active && !this.lineDisruption?.isRecovery) ||
      this.aheadTrams.some((a) => (a.scheduleDelaySec ?? 0) > 90 || a.delayTimer > 8) ||
      this.oppositeTrams.some((o) => (o.scheduleDelaySec ?? 0) > 90 || (o.delayTimer ?? 0) > 8) ||
      this.computeCurrentDelaySeconds() > 90;

    const isEndOfServiceWindow = this.getCurrentServiceMinuteContinuous() >= 1500;
    if (!isEndOfServiceWindow && (hasLineGapOrDelay || activeFleet <= targetFleet || orlyNeedsTrams)) {
      // Annuler toute rentrée au dépôt non encore engagée si la ligne ou Orly a besoin de rames (hors fin de service)
      for (const a of this.aheadTrams) {
        if (
          a.retiringToOrlyDepot &&
          (a.turnaroundPhase ?? 'NONE') !== 'IN_TIROIR' &&
          (a.turnaroundPhase ?? 'NONE') !== 'TO_DEPOT'
        ) {
          a.retiringToOrlyDepot = false;
          a.destinationLabel = this.getCanonicalForwardDest();
        }
      }
      for (const o of this.oppositeTrams) {
        if (
          o.retiringToOrlyDepot &&
          (o.turnaroundPhase ?? 'NONE') !== 'IN_TIROIR' &&
          (o.turnaroundPhase ?? 'NONE') !== 'TO_DEPOT'
        ) {
          o.retiringToOrlyDepot = false;
          o.destinationLabel = this.getCanonicalReverseDest();
        }
      }
    } else if (
      this.pccRegulation.provisionalTerminusS === null &&
      activeFleet >= targetFleet + 2 &&
      sinceOrlyDep < hwSec * 0.60 &&
      orlyDirCount >= Math.floor(targetFleet * 0.5) &&
      maxOrlyDirGapSec <= hwSec * 1.25
    ) {
      let excess = Math.min(1, activeFleet - (targetFleet + 1));
      if (this.direction === 'SOUTHBOUND') {
        const candidates = this.aheadTrams
          .filter(
            (a) =>
              !a.retiringToOrlyDepot &&
              (a.turnaroundPhase ?? 'NONE') === 'NONE' &&
              a.s >= orlyS - 1800 &&
              a.s <= orlyS - 35
          )
          .sort((x, y) => y.s - x.s);
        for (const c of candidates) {
          if (excess <= 0) break;
          const otherCovers =
            this.oppositeTrams.some(
              (o) =>
                !o.retiringToOrlyDepot &&
                (o.turnaroundPhase === 'AT_DEPARTURE_PLATFORM' ||
                  o.turnaroundPhase === 'SHUNT_TO_DEPARTURE' ||
                  o.turnaroundPhase === 'IN_TIROIR' ||
                  o.s >= orlyS - 65)
            ) ||
            this.aheadTrams.some(
              (a) =>
                a.id !== c.id &&
                !a.retiringToOrlyDepot &&
                a.turnaroundPhase !== 'TO_DEPOT' &&
                a.s >= orlyS - 750
            );
          if (!otherCovers) break;
          c.retiringToOrlyDepot = true;
          c.useDiagonalTurnout = false;
          c.turnoutTargetS = orlyS;
          c.destinationLabel = 'Orly · Rentrée Dépôt';
          excess -= 1;
          this.logPccDecision(
            'DEPOT',
            "Programme retrait dépôt d'Orly",
            `Rame excédentaire ${c.id} désignée pour rentrer au dépôt d'Orly (fréquence préservée).`
          );
        }
      } else {
        const candidates = this.oppositeTrams
          .filter(
            (o) =>
              !o.retiringToOrlyDepot &&
              (o.turnaroundPhase ?? 'NONE') === 'NONE' &&
              o.s <= 1800 &&
              o.s >= 35
          )
          .sort((x, y) => x.s - y.s);
        for (const c of candidates) {
          if (excess <= 0) break;
          const otherCovers =
            this.aheadTrams.some(
              (a) =>
                !a.retiringToOrlyDepot &&
                (a.turnaroundPhase === 'AT_DEPARTURE_PLATFORM' ||
                  a.turnaroundPhase === 'SHUNT_TO_DEPARTURE' ||
                  a.turnaroundPhase === 'IN_TIROIR' ||
                  a.s <= 65)
            ) ||
            this.oppositeTrams.some(
              (o) =>
                o.id !== c.id &&
                !o.retiringToOrlyDepot &&
                o.turnaroundPhase !== 'TO_DEPOT' &&
                o.s <= 750
            );
          if (!otherCovers) break;
          c.retiringToOrlyDepot = true;
          c.useDiagonalTurnout = false;
          c.turnoutTargetS = 0;
          c.destinationLabel = 'Orly · Rentrée Dépôt';
          excess -= 1;
          this.logPccDecision(
            'DEPOT',
            "Programme retrait dépôt d'Orly",
            `Rame excédentaire ${c.id} désignée pour rentrer au dépôt d'Orly (fréquence préservée).`
          );
        }
      }
    }
  }

  private updateEndOfServicePolicy() {
    const svcMin = this.getCurrentServiceMinuteContinuous();
    if (svcMin < 1500) return;

    if (!this.endOfServiceAnnounced) {
      this.endOfServiceAnnounced = true;
      this.logPccDecision(
        'DEPOT',
        this.isSingleTrack
          ? 'Fin de service · Dernier train'
          : 'Fin de service · Rentrée dépôt Orly',
        this.isSingleTrack
          ? 'Derniers circulations de fin de service en cours (fin vers 01h30).'
          : 'Derniers départs vers 01h00 : rentrée progressive des rames vers le dépôt d’Orly (fin vers 01h30).'
      );
      this.pushToast(
        this.isSingleTrack
          ? 'Fin de service (01h00–01h30) : derniers trains en circulation.'
          : 'Fin de service (01h00–01h30) : derniers départs en cours, rentrée progressive au dépôt d’Orly.',
        'INFO'
      );
      this.sielCache.clear();
    }

    if (this.isSingleTrack || this.pccRegulation.provisionalTerminusS !== null) return;

    if (this.direction === 'SOUTHBOUND') {
      const orlyS = this.routeLengthM;
      for (const a of this.aheadTrams) {
        const p = a.turnaroundPhase ?? 'NONE';
        if (
          !a.retiringToOrlyDepot &&
          p !== 'TO_DEPOT' &&
          (p === 'NONE' || p === 'AT_ARRIVAL_PLATFORM' || p === 'SHUNT_TO_TIROIR' || p === 'IN_TIROIR')
        ) {
          a.retiringToOrlyDepot = true;
          a.useDiagonalTurnout = false;
          a.turnoutTargetS = orlyS;
          a.destinationLabel = 'Orly · Fin de service';
        }
      }
      if (svcMin >= 1515) {
        for (const o of this.oppositeTrams) {
          if (
            (o.turnaroundPhase === 'AT_DEPARTURE_PLATFORM' ||
              o.turnaroundPhase === 'SHUNT_TO_DEPARTURE') &&
            o.s >= orlyS - 65
          ) {
            o.retiringToOrlyDepot = true;
            o.turnaroundPhase = 'TO_DEPOT';
            o.doorState = 'CLOSED';
            o.destinationLabel = 'Dépôt Orly · HLP';
            o.delayedReason = "Fin de service · Rentrée au dépôt d'Orly";
          }
        }
      }

      const playerShouldLockOrlySB =
        (this.tram.activeCab === 'A' && this.tram.s >= orlyS - 650) ||
        (svcMin >= 1515 && this.tram.s >= orlyS - 65);
      if (playerShouldLockOrlySB) {
        const justLocked = !this.playerLockedToOrlyDepot;
        this.playerLockedToOrlyDepot = true;
        this.playerRoutedToOrlyDepot = true;
        this.tram.returnDepartureSimSec = null;
        this.tram.departureCountdownSec = null;
        this.tram.departureAuthorized = false;
        if (this.tram.s >= orlyS - 65 && this.tram.terminusPhase !== 'NONE') {
          this.evacuatedEmptyRun = true;
        }
        if (
          svcMin >= 1515 &&
          this.tram.s >= orlyS - 65 &&
          (this.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM' ||
            this.tram.terminusPhase === 'SHUNT_TO_DEPARTURE')
        ) {
          if (this.tram.activeCab !== 'A') {
            this.applyCabSwitchGeometryAndSchedule('A', this.sandbox.aiPlayerTramAutopilot);
          }
          this.tram.onDepartureTrack = false;
          this.tram.tiroirBranch = 1;
          this.tram.terminusPhase = 'TO_DEPOT';
          this.tram.returnDepartureSimSec = null;
          this.tram.departureCountdownSec = null;
          this.tram.departureAuthorized = false;
          this.evacuatedEmptyRun = true;
          this.sielCache.clear();
          this.pushToast(
            'Fin de service : retournement vers Porte de Choisy désactivé — rentrez au dépôt d’Orly.',
            'INFO'
          );
        } else if (justLocked) {
          this.sielCache.clear();
          this.logPccDecision(
            'DEPOT',
            'Verrouillage Dépôt Orly · Rame Joueur',
            'Fin de service : aiguillage d’Orly verrouillé vers le dépôt, retournement commercial désactivé.'
          );
          this.pushToast(
            'Fin de service : arrivée verrouillée vers le dépôt d’Orly (retournement désactivé).',
            'INFO'
          );
        }
      }
    } else {
      for (const o of this.oppositeTrams) {
        const p = o.turnaroundPhase ?? 'NONE';
        if (
          !o.retiringToOrlyDepot &&
          p !== 'TO_DEPOT' &&
          (p === 'NONE' || p === 'AT_ARRIVAL_PLATFORM' || p === 'SHUNT_TO_TIROIR' || p === 'IN_TIROIR')
        ) {
          o.retiringToOrlyDepot = true;
          o.useDiagonalTurnout = false;
          o.turnoutTargetS = 0;
          o.destinationLabel = 'Orly · Fin de service';
        }
      }
      if (svcMin >= 1515) {
        for (const a of this.aheadTrams) {
          if (
            (a.turnaroundPhase === 'AT_DEPARTURE_PLATFORM' ||
              a.turnaroundPhase === 'SHUNT_TO_DEPARTURE') &&
            a.s <= 65
          ) {
            a.retiringToOrlyDepot = true;
            a.turnaroundPhase = 'TO_DEPOT';
            a.doorState = 'CLOSED';
            a.destinationLabel = 'Dépôt Orly · HLP';
            a.delayedReason = "Fin de service · Rentrée au dépôt d'Orly";
          }
        }
      }

      const playerShouldLockOrlyNB =
        (this.tram.activeCab === 'B' && this.tram.s <= 650) ||
        (svcMin >= 1515 && this.tram.s <= 65);
      if (playerShouldLockOrlyNB) {
        const justLocked = !this.playerLockedToOrlyDepot;
        this.playerLockedToOrlyDepot = true;
        this.playerRoutedToOrlyDepot = true;
        this.tram.returnDepartureSimSec = null;
        this.tram.departureCountdownSec = null;
        this.tram.departureAuthorized = false;
        if (this.tram.s <= 65 && this.tram.terminusPhase !== 'NONE' && this.tram.terminusPhase !== 'RETURN_READY') {
          this.evacuatedEmptyRun = true;
        }
        if (
          svcMin >= 1515 &&
          this.tram.s <= 65 &&
          (this.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM' ||
            this.tram.terminusPhase === 'SHUNT_TO_DEPARTURE')
        ) {
          if (this.tram.activeCab !== 'B') {
            this.applyCabSwitchGeometryAndSchedule('B', this.sandbox.aiPlayerTramAutopilot);
          }
          this.tram.onDepartureTrack = false;
          this.tram.tiroirBranch = 1;
          this.tram.terminusPhase = 'TO_DEPOT';
          this.tram.returnDepartureSimSec = null;
          this.tram.departureCountdownSec = null;
          this.tram.departureAuthorized = false;
          this.evacuatedEmptyRun = true;
          this.sielCache.clear();
          this.pushToast(
            'Fin de service : retournement vers Porte de Choisy désactivé — rentrez au dépôt d’Orly.',
            'INFO'
          );
        } else if (justLocked) {
          this.sielCache.clear();
          this.logPccDecision(
            'DEPOT',
            'Verrouillage Dépôt Orly · Rame Joueur',
            'Fin de service : aiguillage d’Orly verrouillé vers le dépôt, retournement commercial désactivé.'
          );
          this.pushToast(
            'Fin de service : arrivée verrouillée vers le dépôt d’Orly (retournement désactivé).',
            'INFO'
          );
        }
      }
    }
    this.updateOrlyDepotSignal();
  }

  /**
   * Injection contrôlée de rames de réserve depuis le dépôt d'Orly (uniquement côté Orly, jamais depuis Place d'Italie).
   */
  private dispatchOrlyDepotTramIfNeeded() {
    if (
      this.isSingleTrack ||
      this.orlyDepotCooldownSec > 0 ||
      this.pccRegulation.provisionalTerminusS !== null ||
      this.hasOrlyDepotLeadBusy() ||
      this.getCurrentServiceMinuteContinuous() >= 1500
    ) {
      return;
    }
    const activeFleet =
      1 +
      this.aheadTrams.filter((a) => !a.retiringToOrlyDepot && (a.turnaroundPhase ?? 'NONE') !== 'TO_DEPOT').length +
      this.oppositeTrams.filter((o) => !o.retiringToOrlyDepot && (o.turnaroundPhase ?? 'NONE') !== 'TO_DEPOT').length;
    const totalPhysicalFleet = this.aheadTrams.length + this.oppositeTrams.length;
    const maxPhysicalFleet = 28;
    if (totalPhysicalFleet >= maxPhysicalFleet) return;

    const targetFleet = this.getTargetTotalFleetCount();
    const now = this.telemetry.simTimeSec;
    const hwSec = this.getEffectiveHeadwayPhysicalSec();
    const sinceOrlyDep =
      this.direction === 'SOUTHBOUND'
        ? now - this.lastTrack2DepartSimSec
        : now - this.lastTrack1DepartSimSec;
    const orlyDirCount =
      (this.direction === 'SOUTHBOUND'
        ? this.oppositeTrams.filter((o) => !o.retiringToOrlyDepot && (o.turnaroundPhase ?? 'NONE') !== 'TO_DEPOT').length
        : this.aheadTrams.filter((a) => !a.retiringToOrlyDepot && (a.turnaroundPhase ?? 'NONE') !== 'TO_DEPOT').length);

    const needsScaleUp = activeFleet < targetFleet || orlyDirCount < Math.ceil(targetFleet * 0.45);
    const hasMajorOrlyHole = sinceOrlyDep > Math.max(hwSec * 1.30, 220);
    if (!needsScaleUp && !hasMajorOrlyHole && this.orlyDepotDispatchesUsed >= 6) {
      return;
    }

    const morningRamp = this.isFirstMorningDepotStart() && activeFleet < targetFleet;
    const minHoleSec = morningRamp
      ? Math.max(45, hwSec * 0.72)
      : needsScaleUp
        ? Math.max(hwSec * 0.65, 110)
        : Math.max(hwSec * 0.95, 165);

    if (this.direction === 'SOUTHBOUND') {
      const orlyS = this.routeLengthM;
      // Ne compter que les rames encore présentes/en retournement à Orly ou en approche (<850 m), PAS celles déjà parties vers Place d'Italie
      const hasReadyOrArrivingAtOrly =
        this.oppositeTrams.some(
          (o) =>
            !o.retiringToOrlyDepot &&
            o.turnaroundPhase !== 'TO_DEPOT' &&
            ((o.turnaroundPhase ?? 'NONE') !== 'NONE' || o.s >= orlyS - 65)
        ) ||
        this.aheadTrams.some(
          (a) =>
            !a.retiringToOrlyDepot &&
            a.turnaroundPhase !== 'TO_DEPOT' &&
            a.s >= orlyS - (needsScaleUp ? 500 : 820)
        ) ||
        (this.tram.s >= orlyS - 820 && !this.evacuatedEmptyRun && !this.playerRoutedToOrlyDepot);
      if (
        !hasReadyOrArrivingAtOrly &&
        sinceOrlyDep > minHoleSec
      ) {
        if (!needsScaleUp) this.orlyDepotDispatchesUsed += 1;
        this.orlyDepotCooldownSec = morningRamp ? 35 : needsScaleUp ? 55 : 135;
        const depSec = this.computeOrlyDepotDepartureSlot('TRACK2_FROM_TERMINUS');
        const destLabel = this.getCanonicalReverseDest();
        const newId = `opp-orly-${this.aiSeq++}`;
        const spawnS = orlyS + 440;
        this.oppositeTrams.push({
          id: newId,
          s: spawnS,
          speedMs: 0,
          doorState: 'CLOSED',
          dwellTimer: 0,
          lastServedStationId: null,
          headlights: true,
          braking: false,
          destinationLabel: destLabel,
          delayedReason: null,
          delayTimer: 0,
          turnaroundPhase: 'FROM_DEPOT',
          turnaroundTimer: 0,
          returnDepartureSimSec: depSec,
          useDiagonalTurnout: false,
          turnoutTargetS: orlyS,
          tiroirBranch: 1,
          lateralX: evaluateOrlyDepotBranchX(spawnS, orlyS, 'SOUTHBOUND'),
          tailLateralX: evaluateOrlyDepotBranchX(spawnS + TRAM_LENGTH_M, orlyS, 'SOUTHBOUND'),
          passengerCount: 0,
          maxPassengers: 300,
          scheduleLeadSec: 0,
          scheduleDelaySec: 0,
        });
        const msg = `PCC Régulation T9 : Rame de réserve sortie du dépôt d’Orly via le tiroir 1 (départ ${this.formatClockHhMm(depSec)}).`;
        this.pccMessage = { id: this.bannerSeq++, text: msg, expiresAt: now + 9 };
        this.pushToast(msg, 'INFO');
        if (this.tram.controlMode === 'DRIVING') {
          audioEngine.playRadioChirp(false);
        }
        this.logPccDecision(
          'DEPOT',
          "Injection dépôt d'Orly",
          `Rame ${newId} engagée depuis le dépôt d'Orly vers le tiroir 1 puis quai départ Voie 2 (départ ${this.formatClockHhMm(depSec)}).`
        );
      }
    } else {
      const hasReadyOrArrivingAtOrly =
        this.aheadTrams.some(
          (a) =>
            !a.retiringToOrlyDepot &&
            a.turnaroundPhase !== 'TO_DEPOT' &&
            ((a.turnaroundPhase ?? 'NONE') !== 'NONE' || a.s <= 65)
        ) ||
        this.oppositeTrams.some(
          (o) =>
            !o.retiringToOrlyDepot &&
            o.turnaroundPhase !== 'TO_DEPOT' &&
            o.s <= (needsScaleUp ? 500 : 820)
        ) ||
        (this.tram.s <= 820 && !this.evacuatedEmptyRun && !this.playerRoutedToOrlyDepot);
      if (
        !hasReadyOrArrivingAtOrly &&
        sinceOrlyDep > minHoleSec
      ) {
        if (!needsScaleUp) this.orlyDepotDispatchesUsed += 1;
        this.orlyDepotCooldownSec = morningRamp ? 35 : needsScaleUp ? 55 : 135;
        const depSec = this.computeOrlyDepotDepartureSlot('TRACK1_FROM_ORIGIN');
        const destLabel = this.getCanonicalForwardDest();
        const newId = `ahead-orly-${this.aiSeq++}`;
        const spawnS = -480;
        this.aheadTrams.push({
          id: newId,
          s: spawnS,
          speedMs: 0,
          doorState: 'CLOSED',
          dwellTimer: 0,
          lastServedStationId: null,
          braking: false,
          delayedReason: null,
          delayTimer: 0,
          destinationLabel: destLabel,
          scheduleLeadSec: 0,
          scheduleDelaySec: 0,
          passengerCount: 0,
          maxPassengers: 300,
          turnaroundPhase: 'FROM_DEPOT',
          turnaroundTimer: 0,
          returnDepartureSimSec: depSec,
          useDiagonalTurnout: false,
          turnoutTargetS: 0,
          tiroirBranch: 1,
          lateralX: evaluateOrlyDepotBranchX(spawnS, 0, 'NORTHBOUND'),
          tailLateralX: evaluateOrlyDepotBranchX(spawnS - TRAM_LENGTH_M, 0, 'NORTHBOUND'),
        });
        const msg = `PCC Régulation T9 : Rame de réserve sortie du dépôt d’Orly via le tiroir 1 (départ ${this.formatClockHhMm(depSec)}).`;
        this.pccMessage = { id: this.bannerSeq++, text: msg, expiresAt: now + 9 };
        this.pushToast(msg, 'INFO');
        if (this.tram.controlMode === 'DRIVING') {
          audioEngine.playRadioChirp(false);
        }
        this.logPccDecision(
          'DEPOT',
          "Injection dépôt d'Orly",
          `Rame ${newId} engagée depuis le dépôt d'Orly vers le tiroir 1 puis quai départ Voie 1 (départ ${this.formatClockHhMm(depSec)}).`
        );
      }
    }
  }

  /**
   * Rare terminus provisoire ponctuel pour une rame IA très retardée afin de combler un trou dans l'autre sens.
   */
  private assignRareAiProvisionalTerminusIfNeeded() {
    if (
      this.isSingleTrack ||
      this.aiProvisionalCooldownSec > 0 ||
      this.pccRegulation.provisionalTerminusS !== null ||
      this.aheadTrams.length < 3
    ) {
      return;
    }
    const now = this.telemetry.simTimeSec;
    const hwSec = this.getEffectiveHeadwayPhysicalSec();
    const delayThresh = Math.max(210, hwSec * 1.2);
    const crossoverIds = ['porte-de-choisy', 'mairie-de-vitry', 'rouget-de-lisle', 'les-saules'];

    for (const a of this.aheadTrams) {
      if ((a.turnaroundPhase ?? 'NONE') !== 'NONE' || a.provisionalShortTurnS != null) continue;
      const d = now + a.scheduleLeadSec - getScheduledTimeAtPosition(this.stations, a.s) + a.delayTimer;
      if (d < delayThresh) continue;

      const candidate = this.stations.find(
        (st) =>
          crossoverIds.includes(st.id) &&
          st.s - a.s >= 340 &&
          st.s - a.s <= 950
      );
      if (!candidate) continue;

      // Vérifie un trou marqué dans le sens opposé en aval de cette station
      const oppGapSec = this.oppositeTrams
        .filter((o) => (o.turnaroundPhase ?? 'NONE') === 'NONE' && o.s >= candidate.s - 45)
        .reduce((minSec, o) => {
          const dt = this.getOppScheduleElapsedAt(o.s) - this.getOppScheduleElapsedAt(candidate.s - 45);
          return Math.min(minSec, Math.max(0, dt));
        }, 9999);
      if (oppGapSec >= Math.max(hwSec * 1.65, 420) && this.isTrack2TerminusDepartureClear(candidate.s, a.id)) {
        this.aiProvisionalCooldownSec = 320;
        a.provisionalShortTurnS = candidate.s;
        a.shortTurnStationId = candidate.id;
        a.shortTurnStationName = candidate.name;
        a.turnoutTargetS = candidate.s;
        a.useDiagonalTurnout = true;
        a.destinationLabel = `Terminus prov. ${this.getCanonicalStationDest(candidate)}`;
        this.logPccDecision(
          'PROVISIONAL',
          `Retournement IA · ${candidate.name}`,
          `Rame ${a.id} limitée à ${candidate.name} (+${Math.round(d / 60)} min retard) pour couvrir Voie 2.`
        );
        break;
      }
    }
  }

  private initAheadTrams(playerStartS: number) {
    this.aheadTrams = [];
    if (this.isSingleTrack || this.isFirstMorningDepotStart()) {
      return;
    }
    const destLabel = this.getCanonicalForwardDest();
    const headwaySec = this.getEffectiveHeadwayPhysicalSec();
    const origDep = this.stations[0]?.scheduledDepartureSec ?? 0;

    // 1. Rames précédentes devant (+1×H .. +20×H) espacées exactement de headwaySec
    for (let k = 1; k <= 20; k++) {
      const leadSec = k * headwaySec;
      const schedS = this.getLinePositionForRelTime(leadSec);
      if (schedS === null || schedS < Math.max(90, playerStartS + 85) || schedS > this.routeLengthM - 90) {
        continue;
      }
      if (this.aheadTrams.some((a) => Math.abs(a.s - schedS) < 110)) continue;
      const progressFrac = Math.max(0, Math.min(1, schedS / this.routeLengthM));
      const initPax = Math.min(278, Math.round(92 + progressFrac * 172 + (k % 3) * 8));
      this.aheadTrams.push({
        id: `ahead-${this.aiSeq++}`,
        s: schedS,
        speedMs: 10.5,
        doorState: 'CLOSED',
        dwellTimer: 0,
        lastServedStationId: null,
        braking: false,
        delayedReason: null,
        delayTimer: 0,
        destinationLabel: destLabel,
        scheduleLeadSec: leadSec,
        passengerCount: initPax,
        maxPassengers: 300,
        turnaroundPhase: 'NONE',
        turnaroundTimer: 0,
        returnDepartureSimSec: null,
        useDiagonalTurnout: false,
        turnoutTargetS: null,
        lateralX: 0,
        tailLateralX: 0,
        scheduleDelaySec: 0,
      });
    }

    // 2. Rames derrière le joueur espacées en temps exact (-1×H, -2×H...) jusqu'au terminus d'origine
    let lastOrigDepSec = origDep;
    let placedBehind = false;
    let justLeftOriginSlot = false;
    for (let k = 1; k <= 20; k++) {
      const leadSec = -k * headwaySec;
      if (leadSec < origDep - 15) break;
      const schedS = this.getLinePositionForRelTime(leadSec);
      if (schedS === null || schedS > playerStartS - 85) continue;
      if (schedS < 55) {
        justLeftOriginSlot = true;
        continue;
      }
      if (this.aheadTrams.some((a) => Math.abs(a.s - schedS) < 110)) continue;
      placedBehind = true;
      lastOrigDepSec = Math.max(lastOrigDepSec, origDep - leadSec);
      const progressFrac = Math.max(0, Math.min(1, schedS / this.routeLengthM));
      this.aheadTrams.push({
        id: `ahead-${this.aiSeq++}`,
        s: schedS,
        speedMs: 10.0,
        doorState: 'CLOSED',
        dwellTimer: 0,
        lastServedStationId: null,
        braking: false,
        delayedReason: null,
        delayTimer: 0,
        destinationLabel: destLabel,
        scheduleLeadSec: leadSec,
        passengerCount: Math.max(24, Math.round(40 + progressFrac * 140)),
        maxPassengers: 300,
        turnaroundPhase: 'NONE',
        turnaroundTimer: 0,
        returnDepartureSimSec: null,
        useDiagonalTurnout: false,
        turnoutTargetS: null,
        lateralX: 0,
        tailLateralX: 0,
        scheduleDelaySec: 0,
      });
    }

    // 3. Si le joueur démarre en aval du terminus d'origine, placer une rame au quai de départ origine
    if (playerStartS >= 140) {
      const refLastDep = justLeftOriginSlot
        ? 18 - headwaySec
        : placedBehind
          ? lastOrigDepSec
          : origDep;
      const nextDep1 = justLeftOriginSlot
        ? 18
        : Math.max(20, Math.round(refLastDep + headwaySec));
      if (!this.aheadTrams.some((a) => a.s <= 75)) {
        this.aheadTrams.push({
          id: `ahead-${this.aiSeq++}`,
          s: 0,
          speedMs: 0,
          doorState: 'OPEN',
          dwellTimer: 10,
          lastServedStationId: null,
          braking: false,
          delayedReason: null,
          delayTimer: 0,
          destinationLabel: destLabel,
          scheduleLeadSec: origDep,
          passengerCount: 22,
          maxPassengers: 300,
          turnaroundPhase: 'AT_DEPARTURE_PLATFORM',
          turnaroundTimer: 8,
          returnDepartureSimSec: nextDep1,
          useDiagonalTurnout: false,
          turnoutTargetS: 0,
          lateralX: 0,
          tailLateralX: 0,
          scheduleDelaySec: 0,
        });
      }
      this.lastTrack1DepartSimSec = refLastDep;
      this.nextTrack1SlotSimSec = nextDep1 + headwaySec;
    } else {
      this.lastTrack1DepartSimSec = 0;
      this.nextTrack1SlotSimSec = headwaySec;
    }
  }

  private updateAheadTrams(dt: number) {
    if (this.isSingleTrack) {
      this.aheadTrams = [];
      return;
    }
    const isTrafficSuspendedGlobal = this.pccRegulation.mode === 'TRAFFIC_INTERRUPTED';
    const isLineDisrupted =
      this.pccRegulation.mode === 'DISRUPTED_ANNOUNCED' ||
      this.pccRegulation.mode === 'PROVISIONAL_TERMINUS';
    const provTermS = this.pccRegulation.provisionalTerminusS;
    const provTermId = this.pccRegulation.provisionalTerminusId;
    const cabPos = this.getCabWorldPositions();
    const headwayMin = this.getEffectiveHeadwayMinutes();
    const headwaySec = this.getEffectiveHeadwayPhysicalSec();
    const track1DestLabel = this.getCanonicalForwardDest();
    const track2DestLabel = this.getCanonicalReverseDest();

    const convertedToOppIds = new Set<string>();
    const newlyConvertedOpp: OppositeTram[] = [];

    for (let idx = 0; idx < this.aheadTrams.length; idx++) {
      const ahead = this.aheadTrams[idx];
      const aheadSchedTime = this.telemetry.simTimeSec + ahead.scheduleLeadSec;
      const tramLabel = `Rame V1 #${ahead.id.replace('ahead-', '')}`;

      if ((ahead.aiCautionTimer ?? 0) > 0) {
        ahead.aiCautionTimer = Math.max(0, (ahead.aiCautionTimer ?? 0) - dt);
        if (ahead.aiCautionTimer <= 0) {
          ahead.aiCautionSpeedKmh = null;
          if (ahead.aiIncidentChoice === 'Ordre écrit PCC (20 km/h)') {
            ahead.aiIncidentChoice = null;
          }
        }
      }
      if (ahead.delayTimer > 0 && ahead.doorState === 'CLOSED') {
        ahead.delayTimer = Math.max(0, ahead.delayTimer - dt);
        if (ahead.delayTimer <= 0) {
          ahead.delayedReason = null;
          ahead.aiIncidentChoice = null;
        }
      }

      const phase = ahead.turnaroundPhase ?? 'NONE';
      const lastCalcAhead = this.schedDelayCalcAtSec.get(ahead.id) ?? -999;
      if (ahead.scheduleDelaySec === undefined || Math.abs(this.telemetry.simTimeSec - lastCalcAhead) >= 2.0) {
        this.schedDelayCalcAtSec.set(ahead.id, this.telemetry.simTimeSec);
        if (phase === 'NONE') {
          const curAheadSched = aheadSchedTime - getScheduledTimeAtPosition(this.stations, ahead.s);
          const { gapFrontSec } = this.computeHeadwayNeighbors(1, ahead.id, ahead.s);
          ahead.scheduleDelaySec = this.computeEffectiveSpacingDelaySec(
            curAheadSched + ahead.delayTimer,
            gapFrontSec,
            headwaySec
          );
        } else if (ahead.returnDepartureSimSec != null) {
          ahead.scheduleDelaySec = this.roundDelayToMinuteSec(
            Math.max(0, this.telemetry.simTimeSec - ahead.returnDepartureSimSec)
          );
        } else {
          ahead.scheduleDelaySec = this.roundDelayToMinuteSec(ahead.delayTimer);
        }
      }
      if ((ahead.plannedHoldSec ?? 0) > 0) {
        ahead.plannedHoldSec = Math.max(0, (ahead.plannedHoldSec ?? 0) - dt);
      }
      if (phase === 'NONE' && ahead.doorState === 'CLOSED' && ahead.speedMs < 0.25 && ahead.delayTimer <= 0) {
        ahead.closedStallSec = (ahead.closedStallSec ?? 0) + dt;
      } else {
        ahead.closedStallSec = 0;
      }

      const targetTermS =
        provTermS !== null && ahead.provisionalShortTurnS != null
          ? Math.min(provTermS, ahead.provisionalShortTurnS)
          : provTermS !== null && ahead.s <= provTermS + 25
            ? provTermS
            : (ahead.provisionalShortTurnS ?? ahead.turnoutTargetS ?? this.routeLengthM);
      const targetTermSt =
        this.stations.find((st) => Math.abs(st.s - targetTermS) < 12) ??
        this.getLineTerminusStation();
      const isProvisionalTerm =
        (provTermS !== null && Math.abs(targetTermS - provTermS) < 12) ||
        (ahead.provisionalShortTurnS != null &&
          Math.abs(targetTermS - ahead.provisionalShortTurnS) < 12);
      if (isProvisionalTerm && ahead.s >= targetTermS - 75 && ahead.s <= targetTermS + 5) {
        ahead.useDiagonalTurnout = true;
        ahead.turnoutTargetS = targetTermS;
      }
      if (
        ahead.provisionalShortTurnS == null &&
        (phase === 'NONE' ||
          phase === 'AT_ARRIVAL_PLATFORM' ||
          phase === 'SHUNT_TO_DEPARTURE' ||
          phase === 'AT_DEPARTURE_PLATFORM') &&
        (provTermS === null || ahead.s <= provTermS + 25)
      ) {
        ahead.destinationLabel = track1DestLabel;
      }

      if (ahead.damaged) {
        ahead.speedMs = 0;
        ahead.braking = true;
        ahead.delayTimer = Math.max(0, ahead.delayTimer - dt);
        continue;
      }

      // Gestion des phases de retournement physique (tiroir/diagonale au terminus et sortie tiroir à l'origine)
      if (phase !== 'NONE') {
        if (phase === 'SHUNT_TO_DEPARTURE') {
          // Sortie du tiroir origine (-103 -> 0) le long de evaluateOriginTiroirCrossoverX
          const targetDepS = 0;
          const dist = Math.max(0, targetDepS - ahead.s);
          const shuntMaxMs = 5.6;
          if (dist <= 0.6) {
            ahead.s = targetDepS;
            ahead.speedMs = 0;
            ahead.braking = false;
            ahead.turnaroundPhase = 'AT_DEPARTURE_PLATFORM';
            ahead.useDiagonalTurnout = false;
            ahead.doorState = 'OPENING';
            ahead.dwellTimer = 10;
            ahead.turnaroundTimer = 9.0;
            if (!ahead.damaged) {
              ahead.delayTimer = 0;
              ahead.delayedReason = null;
              ahead.aiIncidentChoice = null;
            }
            ahead.plannedHoldSec = 0;
            ahead.signalWaitSec = 0;
            const delayEst = ahead.delayTimer + ahead.scheduleLeadSec;
            const hwSecDep = this.getEffectiveHeadwayPhysicalSec();
            const minSafeDep = this.telemetry.simTimeSec + 16;
            const minAfterLastDep =
              this.lastTrack1DepartSimSec +
              Math.max(90, hwSecDep * 0.65);
            const hasEarlierAheadSlot = this.aheadTrams.some(
              (other) =>
                other !== ahead &&
                other.s <= 40 &&
                other.returnDepartureSimSec != null &&
                other.returnDepartureSimSec > this.telemetry.simTimeSec + 5
            );
            const existingTooFar =
              ahead.returnDepartureSimSec != null &&
              !hasEarlierAheadSlot &&
              ahead.returnDepartureSimSec - this.telemetry.simTimeSec >
                Math.max(hwSecDep * 1.75, 420);
            ahead.returnDepartureSimSec =
              ahead.returnDepartureSimSec != null && !existingTooFar
                ? Math.max(ahead.returnDepartureSimSec, minSafeDep, minAfterLastDep)
                : this.computeRegulatedDepartureSec(
                    'TRACK1_FROM_ORIGIN',
                    delayEst,
                    this.getLineTerminusS(),
                    16
                  );
            if (this.lastTrack1RecoveryBatch && (ahead.recoveryRegulationMode ?? 'NONE') === 'NONE') {
              ahead.recoveryRegulationMode =
                this.recoveryAssignSeq++ % 2 === 0 ? 'RECOVER_HOLD' : 'RECOVER_SLOW';
              ahead.recoveryHoldStopsLeft = 2 + (this.recoveryAssignSeq % 2);
            }
            ahead.destinationLabel = track1DestLabel;
          } else {
            const req = Math.sqrt(2 * 1.1 * dist);
            if (ahead.speedMs > req + 0.1) {
              ahead.braking = true;
              ahead.speedMs = Math.max(0, ahead.speedMs - 1.4 * dt);
            } else {
              ahead.braking = false;
              ahead.speedMs = Math.min(shuntMaxMs, req, ahead.speedMs + 0.9 * dt);
            }
            ahead.s = Math.min(targetDepS, ahead.s + ahead.speedMs * dt);
          }
          ahead.lateralX = this.getAheadTramCenterX(ahead, ahead.s);
          ahead.tailLateralX = this.getAheadTramCenterX(ahead, ahead.s - TRAM_LENGTH_M);
          continue;
        }

        if (phase === 'AT_DEPARTURE_PLATFORM') {
          // Embarquement + régulation SAEIV au quai départ (origine ou TP Voie 1)
          ahead.speedMs = 0;
          ahead.braking = false;
          ahead.lateralX = 0;
          ahead.tailLateralX = 0;
          if (!ahead.damaged && ahead.delayTimer > 0) {
            ahead.delayTimer = Math.max(0, ahead.delayTimer - dt);
            if (ahead.delayTimer <= 0) {
              ahead.aiIncidentChoice = null;
              if (ahead.delayedReason && !ahead.delayedReason.startsWith('Régulation SAEIV')) {
                ahead.delayedReason = null;
              }
            }
          }
          if (ahead.turnaroundTimer !== undefined && ahead.turnaroundTimer > 0) {
            ahead.turnaroundTimer = Math.max(0, ahead.turnaroundTimer - dt);
          }
          const origSt =
            this.stations.find((st) => Math.abs(st.s - ahead.s) < 12) ?? this.stations[0];
          const depDue = ahead.returnDepartureSimSec ?? this.telemetry.simTimeSec;
          const remainingRegSec = depDue - this.telemetry.simTimeSec;

          if (ahead.doorState === 'OPENING') {
            if (!Number.isFinite(ahead.dwellTimer) || ahead.dwellTimer > 11.5) ahead.dwellTimer = 10.5;
            ahead.dwellTimer -= dt;
            if (ahead.dwellTimer <= 8.5) {
              ahead.doorState = 'OPEN';
              if (!ahead.alightBeforeBoardPending) {
                const freeCap = Math.max(0, ahead.maxPassengers - ahead.passengerCount);
                const boarded = Math.min(freeCap, origSt.platformPassengers);
                ahead.passengerCount += boarded;
                origSt.platformPassengers -= boarded;
                origSt.lastServedSimSec = this.telemetry.simTimeSec;
                this.refreshStationDynamicMeta(origSt);
                if (ahead.passengerCount < 24) {
                  ahead.passengerCount = Math.min(
                    ahead.maxPassengers,
                    ahead.passengerCount + 22 + Math.floor(Math.random() * 24)
                  );
                }
              }
            }
            continue;
          }
          if (ahead.doorState === 'OPEN') {
            if (ahead.alightBeforeBoardPending) {
              if ((ahead.turnaroundTimer ?? 0) > 4.6) {
                ahead.passengerCount = Math.max(0, Math.round(ahead.passengerCount - 95 * dt));
                continue;
              }
              ahead.alightBeforeBoardPending = false;
              const freeCap = Math.max(0, ahead.maxPassengers);
              const boarded = Math.min(freeCap, origSt.platformPassengers);
              ahead.passengerCount = boarded;
              origSt.platformPassengers -= boarded;
              origSt.lastServedSimSec = this.telemetry.simTimeSec;
              this.refreshStationDynamicMeta(origSt);
              if (ahead.passengerCount < 24) {
                ahead.passengerCount = Math.min(
                  ahead.maxPassengers,
                  ahead.passengerCount + 22 + Math.floor(Math.random() * 24)
                );
              }
            }
            if (this.isTrafficInterruptedAt(ahead.s) || (ahead.turnaroundTimer ?? 0) > 0 || remainingRegSec > 6.0) {
              if (remainingRegSec > 12) {
                ahead.delayedReason = 'Régulation SAEIV : attente horaire départ';
              }
              continue;
            }
            ahead.delayedReason = null;
            ahead.doorState = 'CLOSING';
            ahead.dwellTimer = 6.0;
            if (this.sandbox.timeScale <= 20) {
              const sa = this.getTramSpatialAudio(ahead.s, ahead.s - TRAM_LENGTH_M, ahead.lateralX ?? 0, 75);
              if (sa.gain > 0.04) audioEngine.playDoorChime(true, sa.gain, this.sandbox.timeScale, sa.pan);
            }
            continue;
          }
          if (ahead.doorState === 'CLOSING') {
            if (!Number.isFinite(ahead.dwellTimer) || ahead.dwellTimer > 6.5) ahead.dwellTimer = 6.0;
            ahead.dwellTimer -= dt;
            if (ahead.dwellTimer <= 0) {
              ahead.dwellTimer = 0;
              ahead.doorState = 'CLOSED';
            }
            continue;
          }
          if (!this.isTrafficInterruptedAt(ahead.s)) {
            if (!ahead.damaged) ahead.delayTimer = 0;
            ahead.delayedReason = null;
            ahead.closedStallSec = 0;
            ahead.lastServedStationId = origSt.id;
            origSt.lastServedSimSec = this.telemetry.simTimeSec;
            if (origSt.order === 1) {
              this.lastTrack1DepartSimSec = this.telemetry.simTimeSec;
            }
            ahead.turnaroundPhase = 'NONE';
            ahead.useDiagonalTurnout = false;
            ahead.turnoutTargetS = null;
            ahead.returnDepartureSimSec = null;
            ahead.scheduleLeadSec =
              getScheduledTimeAtPosition(this.stations, origSt.s) - this.telemetry.simTimeSec;
          }
          continue;
        }

        if (phase === 'AT_ARRIVAL_PLATFORM') {
          // Arrivée au terminus (final ou provisoire) : dépose complète des voyageurs
          ahead.speedMs = 0;
          ahead.braking = false;
          ahead.lateralX = this.getAheadTramCenterX(ahead, ahead.s);
          ahead.tailLateralX = this.getAheadTramCenterX(ahead, ahead.s - TRAM_LENGTH_M);
          if (ahead.returnDepartureSimSec === null || ahead.returnDepartureSimSec === undefined) {
            if (ahead.retiringToOrlyDepot && this.direction === 'SOUTHBOUND') {
              ahead.returnDepartureSimSec = null;
            } else {
              const delayEst =
                aheadSchedTime - targetTermSt.scheduledArrivalSec + ahead.delayTimer;
              ahead.returnDepartureSimSec = isProvisionalTerm
                ? this.telemetry.simTimeSec + 16
                : this.computeRegulatedDepartureSec(
                    'TRACK2_FROM_TERMINUS',
                    delayEst,
                    targetTermS,
                    ahead.useDiagonalTurnout ? 18 : 52
                  );
            }
          }
          if (ahead.doorState !== 'CLOSED') {
            ahead.dwellTimer -= dt;
            if (ahead.doorState === 'OPENING' && ahead.dwellTimer <= 4.6) {
              ahead.doorState = 'OPEN';
              ahead.passengerCount = 0;
            } else if (ahead.doorState === 'OPEN' && ahead.dwellTimer <= 0) {
              ahead.doorState = 'CLOSING';
              ahead.dwellTimer = 6.0;
              if (this.sandbox.timeScale <= 20) {
                const sa = this.getTramSpatialAudio(ahead.s, ahead.s - TRAM_LENGTH_M, ahead.lateralX ?? 0, 75);
                if (sa.gain > 0.04) audioEngine.playDoorChime(true, sa.gain, this.sandbox.timeScale, sa.pan);
              }
            } else if (ahead.doorState === 'CLOSING' && ahead.dwellTimer <= 0) {
              ahead.dwellTimer = 0;
              ahead.doorState = 'CLOSED';
            }
            continue;
          }

          if (ahead.useDiagonalTurnout || isProvisionalTerm) {
            // Aiguillée en diagonale sur la voie de départ : conversion directe vers Voie 2
            const newId = `opp-${this.aiSeq++}`;
            if (this.walk.insideTram && this.walk.ridingTramId === ahead.id) {
              this.walk.ridingTramId = newId;
            }
            const delayEst =
              aheadSchedTime - targetTermSt.scheduledArrivalSec + ahead.delayTimer;
            const depSec =
              ahead.returnDepartureSimSec ??
              this.computeRegulatedDepartureSec(
                'TRACK2_FROM_TERMINUS',
                delayEst,
                targetTermS,
                18
              );
            const isRec2 = this.lastTrack2RecoveryBatch;
            const recMode2 = isRec2
              ? (this.recoveryAssignSeq++ % 2 === 0 ? 'RECOVER_HOLD' : 'RECOVER_SLOW')
              : 'NONE';
            const recStops2 = isRec2 ? 2 + (this.recoveryAssignSeq % 2) : 0;
            newlyConvertedOpp.push({
              id: newId,
              s: ahead.s - TRAM_LENGTH_M,
              speedMs: 0,
              doorState: 'OPENING',
              dwellTimer: 10,
              lastServedStationId: null,
              headlights: true,
              braking: false,
              destinationLabel: track2DestLabel,
              delayedReason: null,
              delayTimer: 0,
              aiIncidentChoice: null,
              aiCautionSpeedKmh: null,
              aiCautionTimer: 0,
              signalWaitSec: 0,
              turnaroundPhase: 'AT_DEPARTURE_PLATFORM',
              turnaroundTimer: 8.5,
              returnDepartureSimSec: depSec,
              useDiagonalTurnout: false,
              turnoutTargetS: targetTermS,
              shortTurnStationId: null,
              shortTurnStationName: null,
              provisionalShortTurnS: null,
              paceMode: ahead.paceMode ?? 'NORMAL',
              skipNextStop: false,
              skipTargetStationId: null,
              skipTargetStationName: null,
              lateralX: -3.6,
              tailLateralX: -3.6,
              passengerCount: 0,
              maxPassengers: ahead.maxPassengers,
              scheduleLeadSec: delayEst,
              recoveryRegulationMode: recMode2,
              recoveryHoldStopsLeft: recStops2,
            });
            convertedToOppIds.add(ahead.id);
            continue;
          }

          // Voie d'arrivée directe : attend qu'un des deux tiroirs parallèles et la zone d'aiguillage soient libres
          const slot1Busy = this.isTerminusTiroirSlot1Occupied(targetTermS, ahead.id);
          const depotNeedsBranch1 = Boolean(ahead.retiringToOrlyDepot && this.direction === 'SOUTHBOUND');
          if (this.isTerminusTiroirEntryOpen(targetTermS, ahead.id) && (!depotNeedsBranch1 || !slot1Busy)) {
            ahead.tiroirBranch = depotNeedsBranch1 || !slot1Busy ? 1 : 2;
            ahead.turnaroundPhase = 'SHUNT_TO_TIROIR';
            ahead.tiroirEntrySimSec = this.telemetry.simTimeSec;
            ahead.delayedReason = null;
          } else {
            ahead.delayedReason = 'Attente libération tiroir terminus';
          }
          continue;
        }

        if (phase === 'FROM_DEPOT') {
          // Sortie du dépôt d'Orly vers le tiroir 1 origine (tête ahead.s = -155, queue à -200)
          const tiroirTargetS = -155;
          const waitSpotS = -276;
          const retiringBlocking =
            this.oppositeTrams.some(
              (o) => o.turnaroundPhase === 'TO_DEPOT' && o.s <= -100 && o.s >= -430
            ) ||
            (this.tram.terminusPhase === 'TO_DEPOT' && this.tram.s <= -100);
          const outsideJunction = ahead.s < -274;
          const entryBlocked =
            outsideJunction &&
            (this.isOriginTiroirSlot1Occupied(ahead.id) ||
              this.isOriginThroatBusy(ahead.id) ||
              retiringBlocking);
          const effTargetS = entryBlocked ? waitSpotS : tiroirTargetS;
          const dist = Math.max(0, effTargetS - ahead.s);
          const shuntMaxMs = 5.2;
          if (!outsideJunction && !ahead.tiroirEntrySimSec) {
            ahead.tiroirEntrySimSec = this.telemetry.simTimeSec;
          }
          if (!entryBlocked && dist <= 0.6) {
            ahead.s = tiroirTargetS;
            ahead.speedMs = 0;
            ahead.braking = false;
            ahead.turnaroundPhase = 'IN_TIROIR';
            ahead.tiroirBranch = 1;
            ahead.turnaroundTimer = 6.0;
            if (!ahead.tiroirEntrySimSec) ahead.tiroirEntrySimSec = this.telemetry.simTimeSec;
            ahead.delayedReason = null;
            this.pushToast(`Rame ${ahead.id} en tiroir 1 (inversion cabine & contrôle aiguille sortie).`, 'INFO');
          } else if (entryBlocked && dist <= 0.6) {
            ahead.s = waitSpotS;
            ahead.speedMs = 0;
            ahead.braking = true;
            ahead.delayedReason = 'Régulation SAEIV : attente libération tiroir 1';
          } else {
            if (entryBlocked) {
              ahead.delayedReason = 'Régulation SAEIV : attente libération tiroir 1';
            } else if (ahead.delayedReason === 'Régulation SAEIV : attente libération tiroir 1') {
              ahead.delayedReason = null;
            }
            const req = Math.sqrt(2 * 1.0 * dist);
            if (ahead.speedMs > req + 0.1) {
              ahead.braking = true;
              ahead.speedMs = Math.max(0, ahead.speedMs - 1.2 * dt);
            } else {
              ahead.braking = false;
              ahead.speedMs = Math.min(shuntMaxMs, req, ahead.speedMs + 0.8 * dt);
            }
            ahead.s = Math.min(effTargetS, ahead.s + ahead.speedMs * dt);
          }
          ahead.lateralX = evaluateOrlyDepotBranchX(ahead.s, 0, 'NORTHBOUND');
          ahead.tailLateralX = evaluateOrlyDepotBranchX(ahead.s - TRAM_LENGTH_M, 0, 'NORTHBOUND');
          continue;
        }

        if (phase === 'SHUNT_TO_TIROIR') {
          if (!ahead.tiroirBranch) {
            ahead.tiroirBranch = this.isTerminusTiroirSlot1Occupied(targetTermS, ahead.id) ? 2 : 1;
          }
          const tiroirStopS = targetTermS + 148;
          let effStopS = tiroirStopS;
          if (ahead.s < targetTermS + 11 && !this.isTerminusTiroirEntryOpen(targetTermS, ahead.id)) {
            effStopS = targetTermS + 5;
          }
          const dist = Math.max(0, effStopS - ahead.s);
          const shuntMaxMs = 5.8;
          if (effStopS === tiroirStopS && dist <= 0.6) {
            ahead.s = tiroirStopS;
            ahead.speedMs = 0;
            ahead.braking = false;
            ahead.turnaroundPhase = 'IN_TIROIR';
            ahead.turnaroundTimer = 5.5 + Math.random() * 2.5;
            if (!ahead.tiroirEntrySimSec) ahead.tiroirEntrySimSec = this.telemetry.simTimeSec;
          } else if (dist <= 0.6) {
            ahead.speedMs = 0;
            ahead.braking = true;
          } else {
            const req = Math.sqrt(2 * 1.1 * dist);
            if (ahead.speedMs > req + 0.1) {
              ahead.braking = true;
              ahead.speedMs = Math.max(0, ahead.speedMs - 1.4 * dt);
            } else {
              ahead.braking = false;
              ahead.speedMs = Math.min(shuntMaxMs, req, ahead.speedMs + 0.9 * dt);
            }
            ahead.s = Math.min(effStopS, ahead.s + ahead.speedMs * dt);
          }
          ahead.lateralX = this.getAheadTramCenterX(ahead, ahead.s);
          ahead.tailLateralX = this.getAheadTramCenterX(ahead, ahead.s - TRAM_LENGTH_M);
          continue;
        }

        if (phase === 'IN_TIROIR') {
          const branch = ahead.tiroirBranch ?? 1;
          ahead.speedMs = 0;
          ahead.braking = false;
          ahead.passengerCount = 0;
          ahead.lateralX = this.getAheadTramCenterX(ahead, ahead.s);
          ahead.tailLateralX = this.getAheadTramCenterX(ahead, ahead.s - TRAM_LENGTH_M);
          ahead.turnaroundTimer = Math.max(0, (ahead.turnaroundTimer ?? 0) - dt);

          // Si la rame est au tiroir origine (ex: issue du dépôt en NORTHBOUND)
          if (ahead.s <= 15) {
            const occ1 = this.getOriginTiroirOccupant(1);
            const occ2 = this.getOriginTiroirOccupant(2);
            if (occ1 && occ2) {
              const prioBranch = occ1.entrySimSec <= occ2.entrySimSec ? 1 : 2;
              if (branch === prioBranch && (ahead.turnaroundTimer ?? 0) > 1.5) {
                ahead.turnaroundTimer = 1.5;
              }
            }
            if (
              ahead.turnaroundTimer <= 0 &&
              this.isOriginTiroirBranchExitOpen(branch, ahead.id)
            ) {
              ahead.turnaroundPhase = 'SHUNT_TO_DEPARTURE';
              ahead.tiroirEntrySimSec = undefined;
              ahead.tiroirBranch = branch;
              ahead.destinationLabel = track1DestLabel;
              ahead.delayedReason = null;
            }
            continue;
          }

          // Priorité FIFO au terminus Orly
          const termOcc1 = this.getTerminusTiroirOccupant(targetTermS, 1);
          const termOcc2 = this.getTerminusTiroirOccupant(targetTermS, 2);
          if (termOcc1 && termOcc2) {
            const prioBranch = termOcc1.entrySimSec <= termOcc2.entrySimSec ? 1 : 2;
            if (branch === prioBranch && (ahead.turnaroundTimer ?? 0) > 1.5) {
              ahead.turnaroundTimer = 1.5;
            }
          }

          if (ahead.retiringToOrlyDepot && this.direction === 'SOUTHBOUND') {
            if (ahead.turnaroundTimer <= 3.5 && branch === 1) {
              if (this.walk.insideTram && this.walk.ridingTramId === ahead.id) {
                this.walk.insideTram = false;
                this.walk.ridingTramId = null;
                this.walk.seated = false;
                this.walk.seatKind = null;
                this.walk.s = this.routeLengthM - 15;
                this.walk.x = 2.6;
                this.walk.y = this.getGroundElevationAt(this.walk.s, this.walk.x);
                this.pushToast("Cette rame rentre au dépôt d'Orly — vous êtes descendu sur le quai.", 'INFO');
              }
              ahead.turnaroundPhase = 'TO_DEPOT';
              ahead.delayedReason = "Rentrée vers le dépôt d'Orly";
              ahead.destinationLabel = 'Dépôt Orly · HLP';
            }
            continue;
          }
          if (
            ahead.turnaroundTimer <= 0 &&
            this.isTerminusTiroirBranchExitOpen(targetTermS, branch, ahead.id)
          ) {
            const newId = `opp-${this.aiSeq++}`;
            if (this.walk.insideTram && this.walk.ridingTramId === ahead.id) {
              this.walk.ridingTramId = newId;
            }
            const delayEst =
              aheadSchedTime - targetTermSt.scheduledArrivalSec + ahead.delayTimer;
            const retDep2 =
              ahead.returnDepartureSimSec ??
              this.computeRegulatedDepartureSec(
                'TRACK2_FROM_TERMINUS',
                delayEst,
                targetTermS,
                22
              );
            const isRecTir2 = this.lastTrack2RecoveryBatch;
            const recModeTir2 = isRecTir2
              ? (this.recoveryAssignSeq++ % 2 === 0 ? 'RECOVER_HOLD' : 'RECOVER_SLOW')
              : 'NONE';
            const recStopsTir2 = isRecTir2 ? 2 + (this.recoveryAssignSeq % 2) : 0;
            newlyConvertedOpp.push({
              id: newId,
              s: ahead.s - TRAM_LENGTH_M,
              speedMs: 0,
              doorState: 'CLOSED',
              dwellTimer: 0,
              lastServedStationId: null,
              headlights: true,
              braking: false,
              destinationLabel: track2DestLabel,
              delayedReason: null,
              delayTimer: 0,
              aiIncidentChoice: null,
              aiCautionSpeedKmh: null,
              aiCautionTimer: 0,
              signalWaitSec: 0,
              turnaroundPhase: 'SHUNT_TO_DEPARTURE',
              turnaroundTimer: 0,
              returnDepartureSimSec: retDep2,
              useDiagonalTurnout: false,
              turnoutTargetS: targetTermS,
              tiroirBranch: branch,
              shortTurnStationId: null,
              shortTurnStationName: null,
              provisionalShortTurnS: null,
              paceMode: ahead.paceMode ?? 'NORMAL',
              skipNextStop: false,
              skipTargetStationId: null,
              skipTargetStationName: null,
              lateralX: branch === 2 ? -3.6 : 0,
              tailLateralX: branch === 2 ? -3.6 : 0,
              passengerCount: 0,
              maxPassengers: ahead.maxPassengers,
              scheduleLeadSec: delayEst,
              recoveryRegulationMode: recModeTir2,
              recoveryHoldStopsLeft: recStopsTir2,
            });
            convertedToOppIds.add(ahead.id);
          }
          continue;
        }

        if (phase === 'TO_DEPOT') {
          const depotTargetS = this.routeLengthM + 495;
          const dist = Math.max(0, depotTargetS - ahead.s);
          const depotMaxMs = 6.4;
          if (dist <= 0.8) {
            this.logPccDecision(
              'DEPOT',
              "Rentrée dépôt d'Orly",
              `Rame excédentaire ${ahead.id} garée au dépôt d'Orly sans altérer la fréquence.`
            );
            convertedToOppIds.add(ahead.id);
            continue;
          }
          const req = Math.sqrt(2 * 1.1 * dist);
          if (ahead.speedMs > req + 0.1) {
            ahead.braking = true;
            ahead.speedMs = Math.max(0, ahead.speedMs - 1.3 * dt);
          } else {
            ahead.braking = false;
            ahead.speedMs = Math.min(depotMaxMs, req, ahead.speedMs + 0.9 * dt);
          }
          ahead.s = Math.min(depotTargetS, ahead.s + ahead.speedMs * dt);
          ahead.lateralX = evaluateOrlyDepotBranchX(ahead.s, this.routeLengthM, 'SOUTHBOUND');
          ahead.tailLateralX = evaluateOrlyDepotBranchX(
            ahead.s - TRAM_LENGTH_M,
            this.routeLengthM,
            'SOUTHBOUND'
          );
          continue;
        }
      }

      // Attente / régulation horaire ou perturbation en station
      if (ahead.doorState !== 'CLOSED') {
        ahead.speedMs = 0;
        ahead.braking = false;
        ahead.signalWaitSec = 0;
        if (ahead.delayTimer > 0) {
          ahead.delayTimer -= dt;
          if (ahead.delayTimer <= 0) {
            ahead.delayTimer = 0;
            ahead.delayedReason = null;
            ahead.aiIncidentChoice = null;
          } else {
            ahead.doorState = 'OPEN';
            continue;
          }
        }

        const isTrafficSuspendedHere = this.isTrafficInterruptedAt(ahead.s);
        if (isTrafficSuspendedHere) {
          ahead.doorState = 'OPEN';
          ahead.delayedReason = 'Trafic interrompu (PCC)';
          continue;
        } else if (ahead.delayedReason?.startsWith('Trafic interrompu')) {
          ahead.delayedReason = null;
          if (ahead.doorState !== 'CLOSING') {
            ahead.dwellTimer = Math.min(ahead.dwellTimer, 2.2);
          }
        }

        const prevAheadDwell = ahead.dwellTimer;
        ahead.dwellTimer -= dt;
        if (ahead.doorState === 'OPENING' && ahead.dwellTimer <= 4.8) {
          ahead.doorState = 'OPEN';
        } else if (ahead.doorState === 'OPEN' && ahead.dwellTimer <= 0) {
          const aheadLoadRatio = (ahead.passengerCount ?? 95) / Math.max(1, ahead.maxPassengers ?? 300);
          if (
            this.sandbox.autoIncidentsEnabled &&
            (this.sandbox.incidentFrequency ?? 'NORMAL') !== 'OFF' &&
            !ahead.delayedReason &&
            prevAheadDwell > 0 &&
            aheadLoadRatio >= 0.72 &&
            Math.random() < (aheadLoadRatio >= 0.9 ? 0.38 : 0.20)
          ) {
            ahead.dwellTimer = 4.5 + Math.random() * 4.0;
            ahead.delayedReason = 'Forte affluence : blocage porte';
            if (this.sandbox.timeScale <= 20) {
              const sa = this.getTramSpatialAudio(ahead.s, ahead.s - TRAM_LENGTH_M, ahead.lateralX ?? 0, 75);
              if (sa.gain > 0.04) audioEngine.playDoorBlockedBeep(sa.gain, this.sandbox.timeScale, sa.pan);
            }
            continue;
          }
          ahead.doorState = 'CLOSING';
          ahead.dwellTimer = 6.0;
          if (this.sandbox.timeScale <= 20) {
            const sa = this.getTramSpatialAudio(ahead.s, ahead.s - TRAM_LENGTH_M, ahead.lateralX ?? 0, 75);
            if (sa.gain > 0.04) audioEngine.playDoorChime(true, sa.gain, this.sandbox.timeScale, sa.pan);
          }
        } else if (ahead.doorState === 'CLOSING' && ahead.dwellTimer <= 0) {
          ahead.dwellTimer = 0;
          ahead.doorState = 'CLOSED';
          ahead.plannedHoldSec = 0;
          if (ahead.delayedReason?.startsWith('Régulation SAEIV') || ahead.delayedReason === 'Forte affluence : blocage porte') {
            ahead.delayedReason = null;
          }
        }
        continue;
      }

      const isTrafficSuspendedHere = this.isTrafficInterruptedAt(ahead.s);
      const approachingLocalStop =
        isTrafficSuspendedGlobal &&
        this.interruptionZoneMinS !== null &&
        ahead.s < this.interruptionZoneMinS &&
        ahead.s >= this.interruptionZoneMinS - 75 &&
        !(
          this.interruptionUpstreamTpId !== null &&
          ahead.shortTurnStationId === this.interruptionUpstreamTpId
        );
      const interruptionStaging = isTrafficSuspendedHere || approachingLocalStop;
      if (interruptionStaging && (ahead.turnaroundPhase ?? 'NONE') !== 'NONE') {
        ahead.braking = ahead.speedMs > 0.2;
        ahead.speedMs = Math.max(0, ahead.speedMs - 1.5 * dt);
        ahead.s += ahead.speedMs * dt;
        ahead.delayedReason = 'Trafic interrompu (PCC)';
        ahead.lateralX = this.getAheadTramCenterX(ahead, ahead.s);
        ahead.tailLateralX = this.getAheadTramCenterX(ahead, ahead.s - TRAM_LENGTH_M);
        continue;
      } else if (!interruptionStaging && ahead.delayedReason?.startsWith('Trafic interrompu')) {
        ahead.delayedReason = null;
      }

      if (ahead.inInterruptedZone) {
        if (provTermS === null) {
          ahead.inInterruptedZone = false;
          ahead.destinationLabel = ahead.retiringToOrlyDepot ? 'Orly · Rentrée Dépôt' : track1DestLabel;
          if (ahead.delayedReason === 'Zone interrompue · Sans voyageurs') {
            ahead.delayedReason = null;
          }
        } else if (ahead.s > provTermS + 25) {
          // Rame orientée vers la zone coupée au-delà du terminus provisoire : immobilisée Sans voyageurs
          ahead.destinationLabel = 'Sans voyageurs';
          ahead.delayedReason = 'Zone interrompue · Sans voyageurs';
          ahead.doorState = 'CLOSED';
          ahead.braking = ahead.speedMs > 0.2;
          ahead.speedMs = Math.max(0, ahead.speedMs - 1.4 * dt);
          ahead.s += ahead.speedMs * dt;
          ahead.lateralX = this.getAheadTramCenterX(ahead, ahead.s);
          ahead.tailLateralX = this.getAheadTramCenterX(ahead, ahead.s - TRAM_LENGTH_M);
          continue;
        }
      }

      if (ahead.delayTimer > 0) {
        ahead.speedMs = 0;
        ahead.braking = true;
        continue;
      }

      // Choix d'aiguillage à l'approche du terminus (provisoire ou final)
      const swS = targetTermS - 96;
      if (ahead.retiringToOrlyDepot && this.direction === 'SOUTHBOUND') {
        ahead.turnoutTargetS = targetTermS;
        ahead.useDiagonalTurnout = false;
      } else if (ahead.s >= swS - 210 && ahead.s < swS - 4) {
        ahead.turnoutTargetS = targetTermS;
        if (isProvisionalTerm) {
          ahead.useDiagonalTurnout = true;
        } else {
          const estArrSec =
            this.telemetry.simTimeSec +
            Math.max(0, (targetTermS - ahead.s) / Math.max(4, ahead.speedMs || 7));
          ahead.useDiagonalTurnout = this.shouldUseTerminusFastDiagonal(
            'TRACK2_FROM_TERMINUS',
            targetTermS,
            estArrSec,
            ahead.id,
            Boolean(ahead.retiringToOrlyDepot && this.direction === 'SOUTHBOUND')
          );
        }
      }

      // Auto-nettoyage du saut d'arrêt une fois la station dépassée (> 14 m)
      if (ahead.skipNextStop && ahead.skipTargetStationId) {
        const skipSt = this.stationById.get(ahead.skipTargetStationId);
        if (skipSt && ahead.s > skipSt.s + 14) {
          ahead.skipNextStop = false;
          ahead.skipTargetStationId = null;
          ahead.skipTargetStationName = null;
          this.sielCache.clear();
        }
      }

      const aheadMu = this.weather.adhesionMu;
      const aheadSafeDecel = Math.max(0.46, Math.min(1.05, 0.30 + aheadMu * 3.1));
      const aheadMaxBrakeDecel = Math.max(0.76, Math.min(1.48, 0.56 + aheadMu * 3.8));
      const aheadAccelRate = Math.max(0.68, Math.min(0.95, 0.58 + aheadMu * 1.6));
      const aheadLookaheadM = 420;

      // Prochaine station devant la rame
      let targetStopS: number | null = null;
      let targetStation: RouteStation | null = null;
      if (interruptionStaging) {
        const nearestIntSt = this.findNearestStationAheadForInterruption(1, ahead.s, targetTermS);
        if (nearestIntSt) {
          targetStopS = nearestIntSt.s;
          targetStation = nearestIntSt;
        }
      } else {
        for (let i = 0; i < this.stations.length; i++) {
          const st = this.stations[i];
          if (st.s > targetTermS + 2) break;
          if (
            ((ahead.skipNextStop && ahead.skipTargetStationId === st.id) ||
              this.closedStationIds.has(st.id)) &&
            st.id !== targetTermSt.id
          ) {
            continue;
          }
          if (
            st.id !== ahead.lastServedStationId &&
            st.s >= ahead.s - 9.5 &&
            st.s - ahead.s < aheadLookaheadM
          ) {
            targetStopS = st.s;
            targetStation = st;
            break;
          }
        }
      }

      // Signaux R17 fermés, aiguillage terminus fermé ou véhicules/incidents devant la rame IA
      let redIxStopS: number | null = null;
      let blockingIx: IntersectionState | null = null;
      let blockingScene: VisibleIncidentScene | null = null;
      for (const ix of this.intersections) {
        if (
          ahead.useDiagonalTurnout &&
          ahead.s >= targetTermS - 85 &&
          (ix.kind === 'STATION_ENTRY' ||
            ix.kind === 'STATION_EXIT' ||
            ix.kind === 'SPACING_SWITCH') &&
          ix.s >= targetTermS - 85 &&
          ix.s <= targetTermS + 25
        ) {
          continue;
        }
        const stopLineS = ix.s - ix.widthM * 0.5 - 3.0;
        const distToStop = stopLineS - ahead.s;
        if (distToStop < -0.35 || distToStop >= aheadLookaheadM) continue;

        const hasFaultOverride =
          (ix.faultTimer ?? 0) > 0 &&
          (ahead.aiCautionTimer ?? 0) > 0 &&
          ahead.aiIncidentChoice === 'Ordre écrit PCC (20 km/h)';
        const ixFaultBlocking = (ix.faultTimer ?? 0) > 0 && !hasFaultOverride;
        const ixObstacleBlocking =
          this.emergencyVehicleIxId === ix.id ||
          this.blockingCarIxId === ix.id ||
          this.openSignalStrandedIxId === ix.id;
        const carOnRails =
          ix.kind === 'INTERSECTION' &&
          ix.vehicles.some(
            (v) => Math.abs(v.lateralPos) < 1.9 && (v.strandedOnRails || v.speedMs < 4.5)
          );
        const signalClosed =
          ix.r17 === 'HORIZONTAL' ||
          (ix.r17 === 'DISC' && (distToStop > 18 || ahead.speedMs < 5.5));

        if (signalClosed || carOnRails || ixFaultBlocking || ixObstacleBlocking) {
          const candStop = Math.max(ahead.s, stopLineS);
          if (redIxStopS === null || candStop < redIxStopS) {
            redIxStopS = candStop;
            blockingIx = ix;
          }
        }
      }
      if (ahead.s < swS - 2.2 && swS - ahead.s < aheadLookaheadM) {
        const diagBlocked = Boolean(ahead.useDiagonalTurnout) && !this.isTrack2TerminusDepartureClear(targetTermS, ahead.id);
        const arrivalPlatBusy =
          !ahead.useDiagonalTurnout &&
          (this.aheadTrams.some(
            (other) =>
              other.id !== ahead.id &&
              !other.useDiagonalTurnout &&
              other.turnaroundPhase !== 'TO_DEPOT' &&
              other.s >= targetTermS - 48 &&
              other.s - TRAM_LENGTH_M <= targetTermS + 2
          ) ||
            (!this.tram.onDepartureTrack &&
              Math.abs(cabPos.cabAX) < 1.8 &&
              this.tram.s >= targetTermS - 48 &&
              cabPos.cabBS <= targetTermS + 2));
        const sharedSwitchRed =
          this.terminusSwitch &&
          Math.abs(this.terminusSwitch.s - swS) < 15 &&
          this.terminusSwitch.aspect === 'RED_HORIZONTAL';
        if (sharedSwitchRed || diagBlocked || arrivalPlatBusy) {
          const cand = Math.max(ahead.s, swS - 3);
          if (redIxStopS === null || cand < redIxStopS) {
            redIxStopS = cand;
            blockingIx = null;
          }
        }
      }
      for (const sc of this.visibleIncidents) {
        if (
          (sc.kind === 'BLOCKING_VEHICLE' || sc.kind === 'CRASH_DEBRIS') &&
          (sc.kind === 'CRASH_DEBRIS' || sc.phase === 'PROBLEM') &&
          Math.abs(sc.lateralX) < 1.9
        ) {
          const stopS = sc.s - 18;
          if (stopS >= ahead.s - 0.5 && stopS - ahead.s < aheadLookaheadM && (redIxStopS === null || stopS < redIxStopS)) {
            redIxStopS = Math.max(ahead.s, stopS);
            blockingScene = sc;
            blockingIx = null;
          }
        }
      }
      if (interruptionStaging && targetStation && targetStopS !== null) {
        const aheadStOcc = this.isTrack1StationPlatformOccupied(targetStation, ahead.id);
        if (aheadStOcc) {
          const entryStopS = this.getInterruptionStationEntryStopS(1, targetStation);
          if (entryStopS >= ahead.s - 1.5 && entryStopS - ahead.s < aheadLookaheadM) {
            const cand = Math.max(ahead.s, entryStopS);
            if (redIxStopS === null || cand < redIxStopS) {
              redIxStopS = cand;
              blockingIx = null;
            }
            if (entryStopS - ahead.s <= 4.5) {
              ahead.delayedReason = 'Trafic interrompu · Station occupée (signal d’entrée)';
            }
          }
        }
        const hazStop = this.getInterruptionTrackHazardStopS(1, ahead.s, targetStopS, ahead.id);
        if (hazStop !== null && (redIxStopS === null || hazStop < redIxStopS)) {
          redIxStopS = hazStop;
          blockingIx = null;
          ahead.delayedReason = 'Trafic interrompu (PCC)';
        }
        if (!ahead.delayedReason || ahead.delayedReason === 'Trafic interrompu (PCC)') {
          ahead.delayedReason =
            aheadStOcc && redIxStopS !== null
              ? 'Trafic interrompu · Station occupée (signal d’entrée)'
              : 'Trafic interrompu · Repli vers station';
        }
      }

      // Respect distance de sécurité : file d'attente derrière une autre rame IA OU derrière la rame du joueur !
      let aheadGapStopS: number | null = null;
      for (let j = 0; j < this.aheadTrams.length; j++) {
        if (j === idx) continue;
        const other = this.aheadTrams[j];
        if (
          Math.abs((other.lateralX ?? 0) - (ahead.lateralX ?? 0)) < 1.8 &&
          other.s > ahead.s &&
          other.s - ahead.s < aheadLookaheadM
        ) {
          const candStop = Math.max(ahead.s, other.s - TRAM_LENGTH_M - 18);
          aheadGapStopS = aheadGapStopS === null ? candStop : Math.min(aheadGapStopS, candStop);
        }
      }
      if (
        Math.abs(cabPos.cabBX) < 1.8 &&
        cabPos.cabBS > ahead.s - 2 &&
        cabPos.cabBS - ahead.s < aheadLookaheadM
      ) {
        const behindPlayerStop = Math.max(ahead.s, cabPos.cabBS - 16);
        aheadGapStopS =
          aheadGapStopS === null ? behindPlayerStop : Math.min(aheadGapStopS, behindPlayerStop);
      }

      let limitKmh = getSpeedLimitAt(this.speedZones, ahead.s);
      if (this.workZone && ahead.s >= this.workZone.startS - 25 && ahead.s <= this.workZone.endS) {
        limitKmh = Math.min(limitKmh, this.workZone.limitKmh);
      }
      if (ahead.aiCautionSpeedKmh && (ahead.aiCautionTimer ?? 0) > 0) {
        limitKmh = Math.min(limitKmh, ahead.aiCautionSpeedKmh);
      }
      const aheadPaceCmd = ahead.paceMode ?? (this.pccFastTramIds.has(ahead.id) ? 'CATCHUP' : 'NORMAL');
      if (aheadPaceCmd === 'SLOW') {
        limitKmh = Math.min(limitKmh, 30);
      }
      let effLimitMs = limitKmh / 3.6;
      for (const z of this.speedZones) {
        if (z.startS > ahead.s && z.startS - ahead.s < aheadLookaheadM && z.limitKmh < limitKmh) {
          const dZone = z.startS - ahead.s;
          const approachMs = Math.sqrt((z.limitKmh / 3.6) ** 2 + 2 * aheadSafeDecel * dZone);
          effLimitMs = Math.min(effLimitMs, approachMs);
        }
      }
      if (this.workZone && this.workZone.startS > ahead.s && this.workZone.startS - ahead.s < aheadLookaheadM) {
        const dw = this.workZone.startS - ahead.s;
        const wzMs = Math.sqrt((this.workZone.limitKmh / 3.6) ** 2 + 2 * aheadSafeDecel * dw);
        effLimitMs = Math.min(effLimitMs, wzMs);
      }

      const aheadSchedDelaySec =
        aheadSchedTime - getScheduledTimeAtPosition(this.stations, ahead.s);
      let aheadLeaderGapM = 99999;
      let aheadLeaderDelayed = false;
      for (let j = 0; j < this.aheadTrams.length; j++) {
        if (j === idx) continue;
        const other = this.aheadTrams[j];
        if ((other.turnaroundPhase ?? 'NONE') !== 'NONE') continue;
        if (other.s > ahead.s) {
          const gM = Math.max(0, other.s - TRAM_LENGTH_M - ahead.s);
          if (gM < aheadLeaderGapM) aheadLeaderGapM = gM;
          if (other.s - ahead.s <= 2600) {
            const otherDelay =
              this.telemetry.simTimeSec +
              other.scheduleLeadSec -
              getScheduledTimeAtPosition(this.stations, other.s);
            if (other.delayTimer > 8 || otherDelay > headwaySec * 0.45) {
              aheadLeaderDelayed = true;
            }
          }
        }
      }
      if (this.tram.activeCab === 'A' && Math.abs(cabPos.cabBX) < 1.8 && cabPos.cabBS > ahead.s) {
        const pg = Math.max(0, cabPos.cabBS - ahead.s);
        if (pg < aheadLeaderGapM) aheadLeaderGapM = pg;
      }
      const idealSpacingAheadM = Math.max(580, Math.min(3400, headwaySec * 7.8));
      const aheadRecMode = ahead.recoveryRegulationMode ?? 'NONE';
      const aheadRecStopsLeft = ahead.recoveryHoldStopsLeft ?? 0;
      const aheadPlatCrowded = targetStation ? targetStation.platformPassengers >= 34 : false;
      if (
        aheadRecMode !== 'NONE' &&
        aheadRecStopsLeft <= 1 &&
        aheadLeaderGapM >= idealSpacingAheadM * 0.76
      ) {
        ahead.recoveryRegulationMode = 'NONE';
        ahead.recoveryHoldStopsLeft = 0;
      }
      const aheadCrowdCatchup =
        aheadPaceCmd === 'CATCHUP' ||
        (aheadPlatCrowded && aheadSchedDelaySec >= -15) ||
        (aheadRecMode !== 'NONE' && aheadRecStopsLeft > 1) ||
        ((isLineDisrupted || this.lineDisruption !== null) && aheadLeaderDelayed && aheadSchedDelaySec >= -15);
      let aheadPaceFactor = isLineDisrupted ? 0.86 : 0.88;
      if (aheadPaceCmd === 'SLOW') {
        aheadPaceFactor = 0.96;
      } else if (aheadRecMode === 'RECOVER_SLOW' && aheadRecStopsLeft <= 1 && (!aheadPlatCrowded || aheadSchedDelaySec < -15)) {
        aheadPaceFactor = 0.63;
      } else if (!aheadCrowdCatchup && aheadLeaderGapM < idealSpacingAheadM * 0.72) {
        aheadPaceFactor =
          aheadLeaderGapM < idealSpacingAheadM * 0.35
            ? 0.52
            : aheadLeaderGapM < idealSpacingAheadM * 0.55
              ? 0.64
              : 0.74;
      } else if (aheadSchedDelaySec < -5) {
        aheadPaceFactor = aheadSchedDelaySec < -35 ? 0.54 : aheadSchedDelaySec < -15 ? 0.66 : 0.78;
      } else if (aheadSchedDelaySec > 20 || aheadCrowdCatchup) {
        aheadPaceFactor = aheadSchedDelaySec > 60 || aheadCrowdCatchup ? 1.0 : 0.96;
      }
      if (aheadPaceCmd === 'CATCHUP' || this.pccFastTramIds.has(ahead.id)) {
        aheadPaceFactor = Math.max(aheadPaceFactor, 1.06);
      }
      const aiStyleScale =
        this.sandbox.aiDrivingStyle === 'SPORT'
          ? 1.09
          : this.sandbox.aiDrivingStyle === 'ECO'
            ? 0.90
            : 1.0;
      let maxSpeedMs = effLimitMs * aheadPaceFactor * aiStyleScale;
      if (aheadPaceCmd !== 'CATCHUP' && !this.pccFastTramIds.has(ahead.id) && aheadSchedDelaySec < -15) {
        maxSpeedMs = Math.min(maxSpeedMs, aheadSchedDelaySec < -45 ? 7.8 : 9.2);
      }

      let desiredStopS: number | null = targetStopS;
      if (redIxStopS !== null && (desiredStopS === null || redIxStopS < desiredStopS)) {
        desiredStopS = redIxStopS;
      }
      if (aheadGapStopS !== null && (desiredStopS === null || aheadGapStopS < desiredStopS)) {
        desiredStopS = aheadGapStopS;
      }

      // Décision autonome IA si bloquée devant un incident signalisation ou véhicule sur voie
      const isStoppedAtSignalIncident =
        redIxStopS !== null &&
        desiredStopS === redIxStopS &&
        redIxStopS - ahead.s <= 2.4 &&
        ahead.speedMs < 0.25 &&
        (blockingScene !== null ||
          (blockingIx !== null &&
            (this.openSignalStrandedIxId === blockingIx.id ||
              this.blockingCarIxId === blockingIx.id ||
              (blockingIx.faultTimer ?? 0) > 0)));
      if (isStoppedAtSignalIncident) {
        ahead.signalWaitSec = (ahead.signalWaitSec ?? 0) + dt;
        const waitThresh = (blockingIx?.faultTimer ?? 0) > 0 ? 2.8 : 2.0;
        if (ahead.signalWaitSec >= waitThresh) {
          const res = this.resolveBotBlockedSituation(tramLabel, ahead.s, blockingIx, blockingScene);
          if (res) {
            if (res.clearedWait) ahead.signalWaitSec = 0;
            if (res.delayTimerDelta > 0) ahead.delayTimer = res.delayTimerDelta;
            if (res.delayedReason !== undefined) ahead.delayedReason = res.delayedReason;
            if (res.aiIncidentChoice !== undefined) ahead.aiIncidentChoice = res.aiIncidentChoice;
            if (res.aiCautionSpeedKmh !== undefined) ahead.aiCautionSpeedKmh = res.aiCautionSpeedKmh;
            if (res.aiCautionTimer !== undefined) ahead.aiCautionTimer = res.aiCautionTimer;
          }
        }
      } else {
        ahead.signalWaitSec = 0;
      }

      if (desiredStopS !== null) {
        const rawDelta = desiredStopS - ahead.s;
        const dist = Math.max(0, rawDelta);
        const reqSpeed = Math.sqrt(2 * aheadSafeDecel * Math.max(0, dist - 0.3));
        const isStationArrival =
          targetStopS !== null && targetStopS === desiredStopS && targetStation !== null;
        if (isStationArrival && rawDelta <= 1.5) {
          if (ahead.speedMs > 3.8 && rawDelta > -7.5) {
            ahead.braking = true;
            ahead.speedMs = Math.max(0, ahead.speedMs - (aheadMaxBrakeDecel + 0.55) * dt);
            ahead.s += ahead.speedMs * dt;
            ahead.lateralX = this.getAheadTramCenterX(ahead, ahead.s);
            ahead.tailLateralX = this.getAheadTramCenterX(ahead, ahead.s - TRAM_LENGTH_M);
            continue;
          }
          const prevSpdMs = ahead.speedMs;
          ahead.s = Math.min(targetStopS! + 4, Math.max(targetStopS!, ahead.s));
          ahead.speedMs = 0;
          ahead.braking = false;
          ahead.doorState = 'OPENING';
          ahead.lastServedStationId = targetStation!.id;
          if (this.sandbox.timeScale <= 20) {
            const sa = this.getTramSpatialAudio(ahead.s, ahead.s - TRAM_LENGTH_M, ahead.lateralX ?? 0, 75);
            if (sa.gain > 0.04) {
              if (prevSpdMs > 0.3 && this.sandbox.timeScale <= 8) audioEngine.playBrakeStopSqueak(sa.gain * 0.7, sa.pan);
              audioEngine.playDoorChime(false, sa.gain, this.sandbox.timeScale, sa.pan);
            }
          }

          const isFinal =
            targetStation!.order === this.stations.length ||
            targetStation!.id === provTermId ||
            (ahead.provisionalShortTurnS != null &&
              Math.abs(targetStation!.s - ahead.provisionalShortTurnS) < 12);
          if (isFinal) {
            const diagReturnAtPlat = Boolean(
              !(ahead.retiringToOrlyDepot && this.direction === 'SOUTHBOUND') &&
                (ahead.useDiagonalTurnout || isProvisionalTerm)
            );
            const delayEst = aheadSchedTime - targetStation!.scheduledArrivalSec + ahead.delayTimer;
            if (diagReturnAtPlat) {
              // Retournement en diagonale : un seul arrêt pour descente puis montée sur place avant départ en sens inverse
              const newId = `opp-${this.aiSeq++}`;
              if (this.walk.insideTram && this.walk.ridingTramId === ahead.id) {
                this.walk.ridingTramId = newId;
              }
              const depSec = isProvisionalTerm
                ? this.telemetry.simTimeSec + 16
                : this.computeRegulatedDepartureSec(
                    'TRACK2_FROM_TERMINUS',
                    delayEst,
                    targetStation!.s,
                    18
                  );
              const isRec2 = !isProvisionalTerm && this.lastTrack2RecoveryBatch;
              const recMode2 = isRec2
                ? (this.recoveryAssignSeq++ % 2 === 0 ? 'RECOVER_HOLD' : 'RECOVER_SLOW')
                : 'NONE';
              const recStops2 = isRec2 ? 2 + (this.recoveryAssignSeq % 2) : 0;
              newlyConvertedOpp.push({
                id: newId,
                s: ahead.s - TRAM_LENGTH_M,
                speedMs: 0,
                doorState: 'OPENING',
                dwellTimer: 10.5,
                lastServedStationId: null,
                headlights: true,
                braking: false,
                destinationLabel: track2DestLabel,
                delayedReason: null,
                delayTimer: 0,
                aiIncidentChoice: null,
                aiCautionSpeedKmh: null,
                aiCautionTimer: 0,
                signalWaitSec: 0,
                turnaroundPhase: 'AT_DEPARTURE_PLATFORM',
                turnaroundTimer: 7.5,
                returnDepartureSimSec: depSec,
                useDiagonalTurnout: false,
                turnoutTargetS: targetStation!.s,
                shortTurnStationId: null,
                shortTurnStationName: null,
                provisionalShortTurnS: null,
                paceMode: ahead.paceMode ?? 'NORMAL',
                skipNextStop: false,
                skipTargetStationId: null,
                skipTargetStationName: null,
                lateralX: -3.6,
                tailLateralX: -3.6,
                passengerCount: ahead.passengerCount,
                maxPassengers: ahead.maxPassengers,
                alightBeforeBoardPending: ahead.passengerCount > 0,
                scheduleLeadSec: delayEst,
                recoveryRegulationMode: recMode2,
                recoveryHoldStopsLeft: recStops2,
              });
              convertedToOppIds.add(ahead.id);
              continue;
            }
            ahead.turnaroundPhase = 'AT_ARRIVAL_PLATFORM';
            ahead.turnoutTargetS = targetStation!.s;
            ahead.useDiagonalTurnout = isProvisionalTerm ? true : ahead.useDiagonalTurnout;
            ahead.provisionalShortTurnS = null;
            ahead.shortTurnStationId = null;
            ahead.shortTurnStationName = null;
            ahead.passengerCount = 0;
            ahead.dwellTimer = 6.6;
            ahead.returnDepartureSimSec = isProvisionalTerm
              ? this.telemetry.simTimeSec + 16
              : this.computeRegulatedDepartureSec(
                  'TRACK2_FROM_TERMINUS',
                  delayEst,
                  targetStation!.s,
                  52
                );
          } else {
            const isHub =
              targetStation!.connections.length > 0 || targetStation!.paxPer30Sec >= 7;
            const alightRatio = isHub ? 0.28 : 0.12;
            const alighting = Math.min(
              ahead.passengerCount,
              Math.round(ahead.passengerCount * alightRatio)
            );
            ahead.passengerCount -= alighting;
            const freeCap = Math.max(0, ahead.maxPassengers - ahead.passengerCount);
            const boarded = Math.min(freeCap, targetStation!.platformPassengers);
            ahead.passengerCount += boarded;
            targetStation!.platformPassengers -= boarded;
            targetStation!.lastServedSimSec = this.telemetry.simTimeSec;
            this.refreshStationDynamicMeta(targetStation!);

            const totalMoved = alighting + boarded;
            const isFastAhead = aheadPaceCmd === 'CATCHUP' || this.pccFastTramIds.has(ahead.id);
            const baseDwell =
              isFastAhead || aheadSchedDelaySec > 22 || aheadCrowdCatchup
                ? Math.max(8.5, Math.min(18.0, 7.5 + totalMoved * 0.14))
                : Math.max(12.5, Math.min(32.0, 10.5 + totalMoved * 0.24));
            if ((ahead.recoveryHoldStopsLeft ?? 0) > 0) {
              ahead.recoveryHoldStopsLeft = Math.max(0, (ahead.recoveryHoldStopsLeft ?? 0) - 1);
            }
            const earlyMargin =
              !isFastAhead && aheadSchedDelaySec < -135 && !aheadCrowdCatchup
                ? Math.min(34, (-aheadSchedDelaySec - 30) * 0.65)
                : 0;
            const spacingHoldSec =
              !isFastAhead && !aheadCrowdCatchup && aheadLeaderGapM < idealSpacingAheadM * 0.58
                ? Math.min(22, 7 + (1 - aheadLeaderGapM / (idealSpacingAheadM * 0.58)) * 15)
                : 0;
            let recoveryHoldSec = 0;
            if (
              aheadRecMode === 'RECOVER_HOLD' &&
              (ahead.recoveryHoldStopsLeft ?? 0) === 0 &&
              !aheadPlatCrowded
            ) {
              recoveryHoldSec = 16 + Math.min(12, Math.max(0, (idealSpacingAheadM * 0.72 - aheadLeaderGapM) * 0.025));
              ahead.recoveryRegulationMode = 'NONE';
            } else if (aheadRecMode === 'RECOVER_SLOW' && (ahead.recoveryHoldStopsLeft ?? 0) === 0) {
              if (aheadLeaderGapM >= idealSpacingAheadM * 0.75) {
                ahead.recoveryRegulationMode = 'NONE';
              } else {
                ahead.recoveryHoldStopsLeft = 1;
              }
            }
            const totalPlannedHoldAhead = earlyMargin + spacingHoldSec + recoveryHoldSec;
            const minDwellAhead = Math.max(0, this.sandbox.minStationDwellSec ?? 0);
            ahead.dwellTimer = Math.max(minDwellAhead, baseDwell) + totalPlannedHoldAhead;
            if (totalPlannedHoldAhead >= 5) {
              ahead.plannedHoldSec = totalPlannedHoldAhead;
            }
            if (!ahead.delayedReason) {
              if (recoveryHoldSec >= 8) {
                ahead.delayedReason = 'Régulation SAEIV : rééquilibrage fréquence';
              } else if (earlyMargin >= 5) {
                ahead.delayedReason = 'Régulation SAEIV : avance horaire';
              } else if (spacingHoldSec >= 6) {
                ahead.delayedReason = 'Régulation SAEIV : espacement rames';
              }
            }

            const incOutcome = this.rollBotStationIncident(
              tramLabel,
              ahead.s,
              targetStation!.name,
              ahead.passengerCount,
              targetStation!.platformPassengers,
              boarded,
              isHub
            );
            if (incOutcome.delayTimer > 0) ahead.delayTimer = incOutcome.delayTimer;
            if (incOutcome.delayedReason) ahead.delayedReason = incOutcome.delayedReason;
            if (incOutcome.aiIncidentChoice) ahead.aiIncidentChoice = incOutcome.aiIncidentChoice;
            if (incOutcome.aiCautionSpeedKmh) {
              ahead.aiCautionSpeedKmh = incOutcome.aiCautionSpeedKmh;
              ahead.aiCautionTimer = incOutcome.aiCautionTimer;
            }
          }
          ahead.lateralX = this.getAheadTramCenterX(ahead, ahead.s);
          ahead.tailLateralX = this.getAheadTramCenterX(ahead, ahead.s - TRAM_LENGTH_M);
          continue;
        } else if (!isStationArrival && dist <= 1.5) {
          // Arrêt ferme sans aucun rampement au signal ou en file
          ahead.speedMs = 0;
          ahead.braking = true;
          ahead.s = Math.min(ahead.s, desiredStopS);
        } else if (ahead.speedMs > reqSpeed + 0.1 || ahead.speedMs > maxSpeedMs + 0.5) {
          ahead.braking = true;
          const extraDecel = ahead.speedMs > reqSpeed + 1.4 || dist < 16 ? 0.25 : 0;
          ahead.speedMs = Math.max(0, ahead.speedMs - (aheadMaxBrakeDecel + extraDecel) * dt);
        } else {
          ahead.braking = false;
          const accelTarget = dist > 12 ? Math.max(2.6, reqSpeed) : Math.max(1.2, reqSpeed);
          ahead.speedMs = Math.min(maxSpeedMs, accelTarget, ahead.speedMs + aheadAccelRate * dt);
        }
      } else {
        ahead.braking = ahead.speedMs > maxSpeedMs + 0.5;
        if (ahead.braking) {
          ahead.speedMs = Math.max(maxSpeedMs, ahead.speedMs - aheadMaxBrakeDecel * dt);
        } else {
          ahead.speedMs = Math.min(maxSpeedMs, ahead.speedMs + aheadAccelRate * dt);
        }
      }

      ahead.s += ahead.speedMs * dt;
      ahead.lateralX = this.getAheadTramCenterX(ahead, ahead.s);
      ahead.tailLateralX = this.getAheadTramCenterX(ahead, ahead.s - TRAM_LENGTH_M);
    }

    if (convertedToOppIds.size > 0) {
      this.aheadTrams = this.aheadTrams.filter((a) => !convertedToOppIds.has(a.id));
    }
    if (newlyConvertedOpp.length > 0) {
      this.oppositeTrams.push(...newlyConvertedOpp);
    }

    // Synthèse des incidents actifs (hors blocage porte joueur, sans immobilisation par proximité d'une autre rame)
    let closestGap: number | null = null;
    let closestReason: string | null = null;
    let closestDelaySec = 0;
    if (this.tram.activeCab === 'A' && !this.tram.onDepartureTrack) {
      for (const ahead of this.aheadTrams) {
        if (
          Math.abs((ahead.lateralX ?? 0) - this.tram.lateralX) < 1.8 &&
          ahead.s > this.tram.s
        ) {
          const gap = ahead.s - TRAM_LENGTH_M - this.tram.s;
          if (closestGap === null || gap < closestGap) {
            closestGap = gap;
            closestReason = ahead.delayedReason;
            closestDelaySec = ahead.delayTimer;
          }
        }
      }
    }

    const activeFaultIx = this.intersections.find(
      (ix) =>
        (ix.faultTimer ?? 0) > 0 &&
        ix.s - this.tram.s >= -2 &&
        ix.s - this.tram.s < 160
    );

    if (this.tram.blockedDoorIndex === null && !this.tram.doorManualFixNeeded) {
      if (this.pccRegulation.mode === 'TRAFFIC_INTERRUPTED') {
        const remSec = Math.ceil(this.pccRegulation.interruptionRemainingSec);
        const remStr =
          remSec >= 60
            ? `~${Math.floor(remSec / 60)}m ${String(remSec % 60).padStart(2, '0')}s`
            : `${remSec} s`;
        this.activeIncident = this.isTrafficInterruptedAt(this.tram.s)
          ? `TRAFIC INTERROMPU (PCC) : ${this.pccRegulation.reason ?? 'Incident ligne'} · ${remStr}`
          : `TRAFIC INTERROMPU LOCALEMENT : ${this.pccRegulation.reason ?? 'Incident secteur'} · ${remStr} (Votre secteur circule)`;
      } else if (this.tram.passengerAlarmActive) {
        this.activeIncident = 'Alarme voyageur : arrêtez la rame et acquittez (VACMA/PCC)';
      } else if (this.openSignalStrandedIxId) {
        const sIx = this.intersections.find((i) => i.id === this.openSignalStrandedIxId);
        this.activeIncident = `Véhicule immobilisé sur rails (${sIx?.name ?? 'carrefour'}) — Klaxonnez (H) !`;
      } else if (this.emergencyVehicleIxId) {
        const eIx = this.intersections.find((i) => i.id === this.emergencyVehicleIxId);
        this.activeIncident = `Véhicule prioritaire (SAMU/Pompiers) à ${eIx?.name ?? 'carrefour'}`;
      } else if (this.blockingCarIxId) {
        const bIx = this.intersections.find((i) => i.id === this.blockingCarIxId);
        this.activeIncident = `Véhicule empiète gabarit (${bIx?.name ?? 'carrefour'}) — Gong (G) / Klaxon (H)`;
      } else if (activeFaultIx) {
        this.activeIncident = `Perturbation signalisation (${activeFaultIx.name}) — ${Math.ceil(activeFaultIx.faultTimer!)} s (Radio R)`;
      } else if (this.pendingStationIntervention) {
        this.activeIncident = `${this.pendingStationIntervention.title} — Secours attendus à ${this.pendingStationIntervention.stationName}`;
      } else if (this.workZone && this.tram.s >= this.workZone.startS - 140 && this.tram.s <= this.workZone.endS) {
        this.activeIncident = `Chantier voie (${this.workZone.limitKmh} km/h max) : ${this.workZone.reason}`;
      } else if (closestGap !== null && closestGap < 160 && closestReason) {
        this.activeIncident = `${closestReason} (${Math.round(Math.max(0, closestGap))} m · ~${Math.ceil(closestDelaySec)} s)`;
      } else if (closestGap !== null && closestGap < 85) {
        this.activeIncident = `Rame devant à ${Math.round(Math.max(0, closestGap))} m — Ralentissez`;
      } else if (this.pccRegulation.mode === 'PROVISIONAL_TERMINUS') {
        this.activeIncident = `Régulation PCC : Terminus provisoire à ${this.pccRegulation.provisionalTerminusName}`;
      } else {
        this.activeIncident = null;
      }
    }
  }

  private updateIntersections(dt: number) {
    this.signalFaultCooldownSec = Math.max(0, this.signalFaultCooldownSec - dt);
    this.openSignalStrandedCooldownSec = Math.max(0, this.openSignalStrandedCooldownSec - dt);
    this.emergencySirenCooldown = Math.max(0, this.emergencySirenCooldown - dt);
    if (this.emergencyVehicleIxId) {
      this.emergencyVehicleTimer = Math.max(0, this.emergencyVehicleTimer - dt);
      if (this.emergencyVehicleTimer <= 0) {
        this.emergencyVehicleIxId = null;
        this.telemetry.incidentsResolved += 1;
        this.pushToast('Véhicule prioritaire passé — reprise de priorité.', 'INFO');
      }
    }
    if (this.blockingCarIxId) {
      this.blockingCarTimer = Math.max(0, this.blockingCarTimer - dt);
      if (this.blockingCarTimer <= 0) {
        this.blockingCarIxId = null;
        this.telemetry.incidentsResolved += 1;
        this.pushToast('Le véhicule a dégagé la traversée.', 'INFO');
      }
    }

    const isCabA = this.tram.activeCab === 'A';
    const ixIncMult =
      this.sandbox.incidentFrequency === 'OFF'
        ? 0
        : this.sandbox.incidentFrequency === 'HIGH'
          ? 1.9
          : this.sandbox.incidentFrequency === 'LOW'
            ? 0.42
            : 1.0;
    const faultChance =
      (this.realismLevel === 'CALM' ? 0.002 : this.realismLevel === 'INTENSE' ? 0.016 : 0.006) *
      ixIncMult;
    const roadEventChance =
      (this.realismLevel === 'CALM' ? 0.002 : this.realismLevel === 'INTENSE' ? 0.016 : 0.006) *
      ixIncMult;
    const strandedChance =
      (this.realismLevel === 'CALM' ? 0.005 : this.realismLevel === 'INTENSE' ? 0.025 : 0.011) *
      ixIncMult;

    const cabPos = this.getCabWorldPositions();
    const camS = this.tram.controlMode === 'WALKING' ? this.walk.s : this.tram.s;
    const activeTerm = this.getActiveTerminusStation();
    const activeTermS = activeTerm.s;
    const playerDivertedToTermDep =
      isCabA && this.tram.onDepartureTrack && this.tram.s >= activeTermS - 95;
    const playerInTermTiroirShunt =
      !isCabA &&
      this.tram.s >= activeTermS - 65 &&
      (this.tram.terminusPhase === 'SHUNT_TO_DEPARTURE' ||
        this.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM');
    const personalTpSt = this.playerShortTurnStationId
      ? (this.stationById.get(this.playerShortTurnStationId) ?? null)
      : null;
    const diagOrigAnchorS =
      personalTpSt && personalTpSt.order > 1 && this.tram.s >= personalTpSt.s - 62
        ? personalTpSt.s
        : 0;
    const playerDivertedToOrigDep =
      !isCabA &&
      this.tram.onDepartureTrack &&
      this.tram.s <= diagOrigAnchorS + 68 &&
      this.tram.s >= diagOrigAnchorS - 62;

    this.farVehicleDtAccum += dt;
    const runFarVehicles = this.farVehicleDtAccum >= 0.35;
    const farVehDt = runFarVehicles ? this.farVehicleDtAccum : 0;
    if (runFarVehicles) this.farVehicleDtAccum = 0;

    for (let ixIdx = 0; ixIdx < this.intersections.length; ixIdx++) {
      const ix = this.intersections[ixIdx];
      if (this.sandbox.timeScale >= 12 && ix.kind === 'INTERSECTION' && !ix.isT3aCrossing && ix.vehicles.length > 0) {
        // Purge les véhicules routiers non immobilisés pour éviter qu'une voiture figée sur les rails ne bloque les feux à >= x12
        let hasNormalVeh = false;
        for (let vi = 0; vi < ix.vehicles.length; vi++) {
          if (!ix.vehicles[vi].strandedOnRails) {
            hasNormalVeh = true;
            break;
          }
        }
        if (hasNormalVeh) {
          ix.vehicles = ix.vehicles.filter((v) => Boolean(v.strandedOnRails));
        }
      }
      if (this.openSignalStrandedIxId === ix.id && Math.abs(ix.s - this.tram.s) > 260) {
        for (const v of ix.vehicles) v.strandedOnRails = false;
        this.openSignalStrandedIxId = null;
        this.openSignalStrandedHonks = 0;
      }

      const dist = ix.s - this.tram.s; // positive = ahead, negative = passed
      const prevDist = ix.s - this.prevTramS;
      const signalDist = ix.widthM * 0.5 + 2.5; // Position physique du mât R17 avant le carrefour
      const isPureRailSignal =
        ix.kind === 'STATION_ENTRY' || ix.kind === 'SPACING_SWITCH';
      const isRoadOrPed =
        ix.kind === 'INTERSECTION' || ix.kind === 'PEDESTRIAN';
      const isTrack1TermRailSignal =
        (isPureRailSignal || ix.kind === 'STATION_EXIT') &&
        ix.s >= activeTermS - 85 &&
        ix.s <= activeTermS + 25;
      const bypassTrack1ForDivertedPlayer =
        playerDivertedToTermDep && isTrack1TermRailSignal;
      const bypassTrack2TermExitForShunt =
        playerInTermTiroirShunt &&
        ix.kind === 'STATION_EXIT' &&
        ix.stationId === activeTerm.id;
      const bypassTrack2OrigExitForDiag =
        playerDivertedToOrigDep &&
        (ix.kind === 'STATION_EXIT' || ix.kind === 'STATION_ENTRY' || ix.kind === 'SPACING_SWITCH') &&
        ix.s >= diagOrigAnchorS - 55 &&
        ix.s <= diagOrigAnchorS + 30;
      const speedTriggerBoost = Math.max(0, (this.tram.speedMs - 11.5) * 3.5);
      const closeTriggerRange = ix.isLevelCrossing
        ? Math.max(155, ix.loopRangeM * 0.92)
        : Math.max(62, Math.min(ix.loopRangeM, 82 + speedTriggerBoost));
      const anticipatedRange =
        ix.kind === 'STATION_EXIT'
          ? 20
          : ix.isLevelCrossing
            ? Math.max(175, ix.loopRangeM)
            : isPureRailSignal
              ? 125
              : 95;

      const playerUnattendedParked =
        this.tram.controlMode === 'WALKING' &&
        !this.sandbox.aiPlayerTramAutopilot &&
        this.tram.speedKmh < 0.5;
      const playerActiveApproachRange = playerUnattendedParked ? signalDist + 2 : anticipatedRange;
      const playerActiveTriggerRange = playerUnattendedParked ? signalDist + 2 : closeTriggerRange;

      // Anticipation multi-signaux : les signaux en aval prennent la demande uniquement si la rame joueur est active ou engagée
      const playerInApproach =
        isCabA &&
        !bypassTrack1ForDivertedPlayer &&
        dist <= playerActiveApproachRange &&
        dist >= -(this.tram.lengthM + ix.widthM + 10);
      const playerCloseToTrigger =
        !bypassTrack1ForDivertedPlayer &&
        (ix.kind === 'STATION_EXIT'
          ? isCabA && ix.loopTriggered
          : isCabA &&
            dist <= playerActiveTriggerRange &&
            dist >= -(this.tram.lengthM + ix.widthM + 10) &&
            (this.tram.doorState === 'CLOSED' || this.tram.speedKmh > 0.5 || dist < signalDist + 2));

      // Canton aval réel (48m au-delà du gabarit de traversée, ou sortie de quai pour STATION_ENTRY)
      const stationForEntry =
        ix.kind === 'STATION_ENTRY' && ix.stationId
          ? this.stationById.get(ix.stationId)
          : undefined;
      const clearAheadLimit =
        stationForEntry !== undefined
          ? stationForEntry.s - 10
          : ix.s + ix.widthM * 0.5 + 48;
      const playerOccupiesDownstreamBlock =
        isCabA &&
        !this.tram.onDepartureTrack &&
        Math.abs(cabPos.cabBX) < 1.8 &&
        this.tram.s > ix.s + 6 &&
        cabPos.cabBS < clearAheadLimit;

      // Passages uniques O(N) sans allocation de closures sur aheadTrams et oppositeTrams
      const tramLenPlayer = this.getTramLengthM();
      const aheadApproachSpan = isPureRailSignal ? 110 : 78;
      const aheadLowBound = -(tramLenPlayer + ix.widthM + 6);
      const tailSpan = tramLenPlayer + ix.widthM * 0.5 + 3.0;
      let aheadInApproach = false;
      let aheadBlockOccupied = playerOccupiesDownstreamBlock;
      let aheadInBox = false;
      let aheadRequestingTrack1 = false;
      let aheadJustPassed = false;
      let aheadWaitingAtStop = false;
      let aheadCloseMoving = false;
      for (let ai = 0; ai < this.aheadTrams.length; ai++) {
        const a = this.aheadTrams[ai];
        const ad = ix.s - a.s;
        if (ad > -68 && ad < 130) {
          const cx = this.getAheadTramCenterX(a, ix.s);
          const onT1 = cx >= -1.8;
          if (onT1) {
            const movingOrReady =
              a.doorState === 'CLOSED' || a.doorState === 'CLOSING' || a.speedMs > 0.35;
            if (
              ad <= aheadApproachSpan &&
              ad >= aheadLowBound &&
              (a.doorState === 'CLOSED' || a.doorState === 'CLOSING' || a.speedMs > 0.4 || ad <= 28)
            ) {
              aheadInApproach = true;
            }
            if (ad <= 115 && ad >= -6 && movingOrReady) {
              aheadRequestingTrack1 = true;
            }
            if (ad < signalDist - 0.3 && ad >= -tailSpan) {
              aheadInBox = true;
            }
            if (
              ad >= signalDist - 1 &&
              ad <= signalDist + 18 &&
              a.speedMs < 0.8 &&
              a.doorState === 'CLOSED'
            ) {
              aheadWaitingAtStop = true;
            }
            if (
              ad >= signalDist - 1 &&
              ad <= 45 &&
              a.doorState === 'CLOSED' &&
              (a.speedMs > 1.0 || ad <= 20)
            ) {
              aheadCloseMoving = true;
            }
          }
          if (!aheadBlockOccupied && a.s > ix.s + 6 && a.s - tramLenPlayer < clearAheadLimit) {
            if (this.getAheadTramCenterX(a, a.s) > -1.8) {
              aheadBlockOccupied = true;
            }
          }
          if (!aheadJustPassed && a.s > ix.s + tramLenPlayer + 2 && a.s < ix.s + 65) {
            aheadJustPassed = true;
          }
        }
      }
      const blockOccupiedByAhead = aheadBlockOccupied;

      const cabBOnTrack2 = !isCabA && (this.isSingleTrack || this.tram.lateralX < -1.8);
      const clearRevLimit = ix.s - ix.widthM * 0.5 - 48;
      const cabBApproachDist = ix.isLevelCrossing
        ? Math.max(165, ix.loopRangeM * 0.92)
        : isPureRailSignal
          ? 115
          : 82;
      const cabBInOppApproach =
        cabBOnTrack2 &&
        !bypassTrack2TermExitForShunt &&
        !bypassTrack2OrigExitForDiag &&
        this.tram.s - ix.s <= (playerUnattendedParked ? signalDist + 2 : cabBApproachDist) &&
        this.tram.s - ix.s >= -(tramLenPlayer + ix.widthM + 8);

      let oppInApproach = false;
      let track2BlockOccupied =
        cabBOnTrack2 &&
        this.tram.s < ix.s - 6 &&
        cabPos.cabAS > clearRevLimit;
      let track2OppApproaching = cabBInOppApproach;
      let oppInBox =
        cabBOnTrack2 &&
        !bypassTrack2TermExitForShunt &&
        !bypassTrack2OrigExitForDiag &&
        this.tram.s - ix.s < signalDist - 0.3 &&
        this.tram.s - ix.s >= -tailSpan;
      let oppAtPlatform: OppositeTram | undefined;
      let oppWaitingAtStop = false;
      let oppCloseMoving = false;
      const oppLowBound = -(tramLenPlayer + ix.widthM + 10);
      const isEntryForOpp = ix.kind === 'STATION_ENTRY';
      for (let oi = 0; oi < this.oppositeTrams.length; oi++) {
        const o = this.oppositeTrams[oi];
        const od = o.s - ix.s;
        if (od > -75 && od < 110) {
          const movingOrClosing =
            o.doorState === 'CLOSED' || o.doorState === 'CLOSING' || o.speedMs > 0.4;
          if (
            !isPureRailSignal &&
            ix.kind !== 'STATION_EXIT' &&
            od <= 78 &&
            od >= oppLowBound &&
            (movingOrClosing || od <= 28)
          ) {
            oppInApproach = true;
          }
          if (
            od <= 92 &&
            od >= -(tramLenPlayer + ix.widthM + 6) &&
            (movingOrClosing || od <= 28)
          ) {
            track2OppApproaching = true;
          }
          if (od < signalDist - 0.3 && od >= -tailSpan) {
            oppInBox = true;
          }
          if (
            od >= signalDist - 1 &&
            od <= signalDist + 18 &&
            o.speedMs < 0.8 &&
            o.doorState === 'CLOSED'
          ) {
            oppWaitingAtStop = true;
          }
          if (
            od >= signalDist - 1 &&
            od <= 45 &&
            o.doorState === 'CLOSED' &&
            (o.speedMs > 1.0 || od <= 20)
          ) {
            oppCloseMoving = true;
          }
          if (
            isEntryForOpp &&
            this.getOppositeTramCenterX(o, o.s) < -1.8 &&
            o.s >= ix.s - 2 &&
            o.s <= ix.s + 26
          ) {
            if (!oppAtPlatform || o.s < oppAtPlatform.s) {
              oppAtPlatform = o;
            }
          }
        }
        if (
          !track2BlockOccupied &&
          o.s < ix.s - 6 &&
          o.s + tramLenPlayer > clearRevLimit &&
          this.getOppositeTramCenterX(o, o.s) < -1.8
        ) {
          track2BlockOccupied = true;
        }
      }

      // Incident aléatoire plus rare (signalisation SAC, véhicule gênant ou SAMU/Pompiers)
      if (
        this.sandbox.autoIncidentsEnabled &&
        this.sandbox.timeScale < 12 &&
        isCabA &&
        !this.faultCheckRolledIds.has(ix.id) &&
        (ix.kind === 'INTERSECTION' || ix.kind === 'STATION_ENTRY' || ix.kind === 'SPACING_SWITCH') &&
        dist > 30 &&
        dist < 105 &&
        !blockOccupiedByAhead
      ) {
        this.faultCheckRolledIds.add(ix.id);
        if (this.signalFaultCooldownSec <= 0) {
          const r = Math.random();
          if (r < faultChance) {
            this.faultedSignalIds.add(ix.id);
            this.signalFaultCooldownSec = this.realismLevel === 'INTENSE' ? 180 : 280;
            ix.faultTimer = 5.5 + Math.random() * 4.0;
            ix.faultReason = 'Perturbation signalisation (boucle SAC)';
            ix.loopTriggered = true;
            ix.sacDiamond = true;
            this.pushToast(
              `Perturbation signalisation (${ix.name}) : priorité différée (~${Math.ceil(ix.faultTimer)} s) · Appel PCC (R) possible.`,
              'WARNING'
            );
          } else if (
            ix.kind === 'INTERSECTION' &&
            ix.phase === 'ROAD_GREEN' &&
            !this.emergencyVehicleIxId &&
            !this.blockingCarIxId &&
            !this.openSignalStrandedIxId &&
            r < faultChance + roadEventChance
          ) {
            this.signalFaultCooldownSec = 220;
            if (Math.random() < 0.5) {
              this.emergencyVehicleIxId = ix.id;
              this.emergencyVehicleTimer = 6.2;
              if (this.emergencySirenCooldown <= 0) {
                this.emergencySirenCooldown = 12;
                const sirenAudio = this.getPointSpatialAudio(ix.s, 0, 130);
                if (sirenAudio.gain > 0.03) audioEngine.playEmergencySiren(sirenAudio.gain, sirenAudio.pan);
              }
              this.pushToast(`Véhicule prioritaire SAMU/Pompiers à ${ix.name} — Priorité différée.`, 'WARNING');
            } else {
              this.blockingCarIxId = ix.id;
              this.blockingCarTimer = 11.5;
              this.pushToast(`Voiture bloquée près du gabarit (${ix.name}) ! Actionnez le Gong (G) ou Klaxon (H).`, 'WARNING');
            }
          }
        }
      }

      // Nouvel incident rare : même à signal ouvert (VERTICAL), un véhicule reste immobilisé sur les rails -> il faut bien klaxonner !
      if (
        this.sandbox.autoIncidentsEnabled &&
        this.sandbox.timeScale < 12 &&
        isCabA &&
        ix.kind === 'INTERSECTION' &&
        ix.phase === 'TRAM_ACTIVE' &&
        ix.r17 === 'VERTICAL' &&
        dist > 45 &&
        dist < 155 &&
        !this.strandedCheckRolledIds.has(ix.id) &&
        !this.openSignalStrandedIxId &&
        !this.emergencyVehicleIxId &&
        !this.blockingCarIxId &&
        this.openSignalStrandedCooldownSec <= 0
      ) {
        this.strandedCheckRolledIds.add(ix.id);
        if (Math.random() < strandedChance) {
          this.openSignalStrandedIxId = ix.id;
          this.openSignalStrandedHonks = 0;
          this.openSignalStrandedCooldownSec = this.realismLevel === 'INTENSE' ? 130 : 220;
          const lane: 0 | 1 = Math.random() > 0.5 ? 0 : 1;
          ix.vehicles.push({
            id: `veh-strand-${this.vehicleSeq++}`,
            lane,
            lateralPos: lane === 0 ? -0.35 : 0.35,
            speedMs: 0,
            maxSpeedMs: 12.8,
            lengthM: 4.4,
            color: CAR_COLORS[this.vehicleSeq % CAR_COLORS.length],
            type: 'SEDAN',
            braking: true,
            honkedAt: false,
            strandedOnRails: true,
          });
          this.pushToast(
            `Alerte voie (${ix.name}) : véhicule immobilisé sur les rails malgré le signal ouvert ! Klaxonnez (H) pour le faire dégager.`,
            'WARNING'
          );
        }
      }

      // Alerte visuelle si un véhicule reste immobilisé sur les rails (sans frein forcé)
      if (this.openSignalStrandedIxId === ix.id && isCabA) {
        const stillOnRails = ix.vehicles.some(
          (v) => v.strandedOnRails && Math.abs(v.lateralPos) < 1.85
        );
        if (
          stillOnRails &&
          Math.abs(ix.s - this.tram.s) < 9.5 &&
          this.tram.speedKmh > 2 &&
          this.obstacleWarnCooldownSec <= 0
        ) {
          this.obstacleWarnCooldownSec = 3.0;
          this.pushToast(
            `Véhicule engagé sur les rails (${ix.name}) — klaxonnez (H) pour dégager.`,
            'WARNING'
          );
        }
      }

      // Forçage manuel PCC d'un signal de station
      const stSigOverride = ix.stationId ? this.stationSignalOverrides.get(ix.stationId) : undefined;
      if (stSigOverride === 'HOLD_RED') {
        ix.sacBlinkPhase = (ix.sacBlinkPhase + dt / 0.9) % 1;
        ix.r17 = 'HORIZONTAL';
        ix.r17Rev = 'HORIZONTAL';
        ix.phase = 'ROAD_GREEN';
        ix.sacDiamond = ix.loopTriggered;
        ix.sacDiamondRev = ix.loopTriggered;
        ix.sacExclamation = false;
        ix.sacExclamationRev = false;
        ix.sacExclamationActive = false;
        if (
          ix.kind === 'INTERSECTION' &&
          (this.sandbox.timeScale < 12 || ix.vehicles.some((v) => Boolean(v.strandedOnRails)))
        ) {
          this.updateIntersectionVehicles(ix, dt);
        }
        continue;
      }
      if (stSigOverride === 'FORCE_OPEN') {
        ix.faultTimer = 0;
        ix.faultReason = null;
        ix.r17 = 'VERTICAL';
        ix.r17Rev = 'VERTICAL';
        ix.phase = 'TRAM_ACTIVE';
        ix.sacDiamond = false;
        ix.sacDiamondRev = false;
        ix.sacExclamation = false;
        ix.sacExclamationRev = false;
        ix.sacExclamationActive = false;
        if (
          ix.kind === 'INTERSECTION' &&
          (this.sandbox.timeScale < 12 || ix.vehicles.some((v) => Boolean(v.strandedOnRails)))
        ) {
          this.updateIntersectionVehicles(ix, dt);
        }
        continue;
      }

      const ixInterrupted = this.isTrafficInterruptedAt(ix.s);
      const hazardNearIx = ixInterrupted && this.hasInterruptionPhysicalHazardNear(ix.s, 42);
      if (
        this.emergencyVehicleIxId === ix.id ||
        this.blockingCarIxId === ix.id ||
        hazardNearIx ||
        (ixInterrupted &&
          this.pccRegulation.interruptionHoldSignalId === ix.id &&
          this.hasInterruptionPhysicalHazardNear(ix.s, 55))
      ) {
        ix.sacBlinkPhase = (ix.sacBlinkPhase + dt / 0.9) % 1;
        ix.r17 = 'HORIZONTAL';
        ix.r17Rev = 'HORIZONTAL';
        ix.phase = 'ROAD_GREEN';
        ix.sacDiamond = true;
        ix.sacDiamondRev = true;
        ix.sacExclamation = false;
        ix.sacExclamationRev = false;
        if (
          ix.kind === 'INTERSECTION' &&
          (this.sandbox.timeScale < 12 || ix.vehicles.some((v) => Boolean(v.strandedOnRails)))
        ) {
          this.updateIntersectionVehicles(ix, dt);
        }
        continue;
      }

      if ((ix.faultTimer ?? 0) > 0) {
        ix.faultTimer = Math.max(0, (ix.faultTimer ?? 0) - dt);
        ix.sacBlinkPhase = (ix.sacBlinkPhase + dt / 0.9) % 1;
        ix.r17 = 'HORIZONTAL';
        ix.r17Rev = 'HORIZONTAL';
        ix.phase = 'ROAD_GREEN';
        ix.sacDiamond = true;
        ix.sacDiamondRev = true;
        ix.sacExclamation = false;
        ix.sacExclamationRev = false;
        if (ix.faultTimer <= 0) {
          ix.faultReason = null;
          ix.minRoadGreenLeft = 0.25;
          if (this.pccOverrideSignalId === ix.id) {
            this.pccOverrideSignalId = null;
            this.pccOverrideSignalMaxKmh = null;
          }
          this.pushToast(`Signalisation rétablie (${ix.name}) — Passage imminent.`, 'INFO');
        }
        if (
          ix.kind === 'INTERSECTION' &&
          (this.sandbox.timeScale < 12 || ix.vehicles.some((v) => Boolean(v.strandedOnRails)))
        ) {
          this.updateIntersectionVehicles(ix, dt);
        }
        continue;
      }

      // Présence effective dans le gabarit de franchissement (après la ligne de signal)
      const playerInBox =
        isCabA &&
        !bypassTrack1ForDivertedPlayer &&
        dist < signalDist - 0.3 &&
        dist >= -tailSpan;
      const anyTramCrossingSignalOrBox = playerInBox || aheadInBox || oppInBox;

      // Signaux purement ferroviaires (Entrée station & Espacement/Aiguillage) :
      // cantons Voie 1 et Voie 2 100 % indépendants — repos FERMÉ (HORIZONTAL) tant qu'aucune rame n'approche ou si station/canton occupé !
      if (isPureRailSignal) {
        ix.sacBlinkPhase = (ix.sacBlinkPhase + dt / 0.75) % 1;
        ix.phase = 'TRAM_ACTIVE';

        const playerRequestingTrack1 =
          isCabA &&
          !bypassTrack1ForDivertedPlayer &&
          !playerUnattendedParked &&
          !this.tram.onDepartureTrack &&
          Math.abs(cabPos.cabAX) < 1.8 &&
          dist <= 125 &&
          dist >= -6;
        const track1DemandActive = playerRequestingTrack1 || aheadRequestingTrack1;
        let singleTrackLocked = false;
        if (this.isSingleTrack) {
          if (ix.id === 't14-out-esbly' || ix.id === 't14-blk-couilly-n') {
            singleTrackLocked = this.isT14SingleTrackSectionOccupied('NORTH', playerInApproach ? 'PLAYER' : 'NONE');
          } else if (ix.id === 't14-blk-couilly-s' || ix.id === 't14-out-crecy-la-chapelle') {
            singleTrackLocked = this.isT14SingleTrackSectionOccupied('SOUTH', playerInApproach ? 'PLAYER' : 'NONE');
          }
        }
        // Les signaux d'entrée de station se referment dès que la tête de la rame a franchi le mât ou si la station est occupée
        const playerPassedEntryMast =
          isCabA &&
          ix.kind === 'STATION_ENTRY' &&
          dist < signalDist - 2.0 &&
          dist > -tailSpan;
        const canOpenTrack1 =
          !hazardNearIx &&
          track1DemandActive &&
          !blockOccupiedByAhead &&
          !singleTrackLocked &&
          !playerPassedEntryMast;
        let sacExcl1 = false;
        if (ix.r17 === 'VERTICAL') {
          if (
            playerPassedEntryMast ||
            (!canOpenTrack1 && (ix.kind === 'STATION_ENTRY' || (!playerInBox && !aheadInBox)))
          ) {
            ix.r17 = 'HORIZONTAL';
          }
          ix.preOpenTimer = 0;
        } else if (canOpenTrack1) {
          if (playerInBox || aheadInBox) {
            ix.r17 = ix.kind === 'STATION_ENTRY' && playerPassedEntryMast ? 'HORIZONTAL' : 'VERTICAL';
            ix.preOpenTimer = 0;
          } else {
            if ((ix.preOpenTimer ?? 0) <= 0) {
              ix.preOpenTimer = 2.25;
              if ((ix.preOpenRevTimer ?? 0) <= 0) ix.sacBlinkPhase = 0;
            } else {
              ix.preOpenTimer = Math.max(0, (ix.preOpenTimer ?? 0) - dt);
            }
            if ((ix.preOpenTimer ?? 0) <= 0) {
              ix.r17 = 'VERTICAL';
              if (isCabA && dist > -2 && dist < 110 && this.tram.controlMode === 'DRIVING') {
                audioEngine.playSignalOpenChime();
              }
            } else {
              sacExcl1 = ix.sacBlinkPhase < 0.65;
            }
          }
        } else {
          ix.preOpenTimer = 0;
        }

        let sacExcl2 = false;
        if (ix.kind === 'STATION_ENTRY') {
          // Pour la Voie 2, st-in sert de signal de départ en bout de quai : fermé tant que la rame est à quai portes ouvertes ou si trafic interrompu
          const cabBAtPlat =
            cabBOnTrack2 && this.tram.s >= ix.s && this.tram.s <= ix.s + 26;
          const cabBDwellingAtExit =
            cabBAtPlat &&
            (this.tram.doorState === 'OPEN' ||
              this.tram.doorState === 'OPENING' ||
              playerUnattendedParked ||
              !this.tram.powered);
          const oppDwellingAtExit =
            (oppAtPlatform !== undefined &&
              (oppAtPlatform.doorState === 'OPEN' ||
                oppAtPlatform.doorState === 'OPENING' ||
                (oppAtPlatform.delayTimer ?? 0) > 0)) ||
            cabBDwellingAtExit;
          const oppReadyToLeave =
            (oppAtPlatform !== undefined &&
              (oppAtPlatform.delayTimer ?? 0) <= 0 &&
              (oppAtPlatform.doorState === 'CLOSING' || oppAtPlatform.doorState === 'CLOSED')) ||
            (cabBAtPlat &&
              !cabBDwellingAtExit &&
              (this.tram.doorState === 'CLOSED' || this.tram.doorState === 'CLOSING'));
          const oppCrossingNow = oppInBox || (cabBOnTrack2 && Math.abs(this.tram.s - ix.s) < ix.widthM * 0.5 + 3);
          const allowRevOpen =
            !ixInterrupted &&
            (!track2BlockOccupied || oppCrossingNow) &&
            !oppDwellingAtExit &&
            (oppReadyToLeave || oppCrossingNow);
          if (ix.r17Rev === 'VERTICAL') {
            if (!allowRevOpen && !oppCrossingNow) {
              ix.r17Rev = 'HORIZONTAL';
            }
            ix.preOpenRevTimer = 0;
          } else if (allowRevOpen) {
            if (oppCrossingNow) {
              ix.r17Rev = 'VERTICAL';
              ix.preOpenRevTimer = 0;
            } else {
              if ((ix.preOpenRevTimer ?? 0) <= 0) {
                ix.preOpenRevTimer = 2.25;
                if ((ix.preOpenTimer ?? 0) <= 0) ix.sacBlinkPhase = 0;
              } else {
                ix.preOpenRevTimer = Math.max(0, (ix.preOpenRevTimer ?? 0) - dt);
              }
              if ((ix.preOpenRevTimer ?? 0) <= 0) {
                ix.r17Rev = 'VERTICAL';
              } else {
                sacExcl2 = ix.sacBlinkPhase < 0.65;
              }
            }
          } else {
            ix.preOpenRevTimer = 0;
          }
          ix.sacDiamondRev =
            ix.r17Rev === 'HORIZONTAL' &&
            (oppDwellingAtExit || (track2OppApproaching && !allowRevOpen) || sacExcl2);
        } else {
          const track2Demand =
            track2OppApproaching || cabBInOppApproach || oppInBox;
          const canOpenTrack2 = !hazardNearIx && track2Demand && (!track2BlockOccupied || oppInBox);
          if (ix.r17Rev === 'VERTICAL') {
            if (!canOpenTrack2 && !oppInBox) {
              ix.r17Rev = 'HORIZONTAL';
            }
            ix.preOpenRevTimer = 0;
          } else if (canOpenTrack2) {
            if (oppInBox) {
              ix.r17Rev = 'VERTICAL';
              ix.preOpenRevTimer = 0;
            } else {
              if ((ix.preOpenRevTimer ?? 0) <= 0) {
                ix.preOpenRevTimer = 2.25;
                if ((ix.preOpenTimer ?? 0) <= 0) ix.sacBlinkPhase = 0;
              } else {
                ix.preOpenRevTimer = Math.max(0, (ix.preOpenRevTimer ?? 0) - dt);
              }
              if ((ix.preOpenRevTimer ?? 0) <= 0) {
                ix.r17Rev = 'VERTICAL';
              } else {
                sacExcl2 = ix.sacBlinkPhase < 0.65;
              }
            }
          } else {
            ix.preOpenRevTimer = 0;
          }
          ix.sacDiamondRev = ix.r17Rev === 'HORIZONTAL' && (track2OppApproaching || cabBInOppApproach);
        }
        ix.loopTriggered =
          (ix.r17 === 'HORIZONTAL' && (playerRequestingTrack1 || aheadRequestingTrack1)) ||
          (ix.r17Rev === 'HORIZONTAL' && (track2OppApproaching || cabBInOppApproach));
        ix.sacDiamond = ix.r17 === 'HORIZONTAL' && (playerRequestingTrack1 || aheadRequestingTrack1);
        ix.sacExclamation = sacExcl1;
        ix.sacExclamationRev = sacExcl2;
        ix.sacExclamationActive =
          sacExcl1 || sacExcl2 || (ix.preOpenTimer ?? 0) > 0 || (ix.preOpenRevTimer ?? 0) > 0;
      } else {
        const wasLoopTriggered = ix.loopTriggered;
        const wasExclamationActive = Boolean(ix.sacExclamationActive);

        let stationExitHasDemand = false;
        if (ix.kind === 'STATION_EXIT') {
          const st = ix.stationId
            ? this.stationById.get(ix.stationId)
            : undefined;
          const playerAtExit =
            isCabA &&
            st !== undefined &&
            !this.tram.onDepartureTrack &&
            Math.abs(cabPos.cabAX) < 1.8 &&
            this.tram.s >= st.s - 12 &&
            this.tram.s <= ix.s + 2;
          let aheadAtExit: AheadTram | undefined;
          if (st) {
            for (const a of this.aheadTrams) {
              if (
                Math.abs(this.getAheadTramCenterX(a, a.s)) < 1.8 &&
                a.s >= st.s - 12 &&
                a.s <= ix.s + 2
              ) {
                if (!aheadAtExit || a.s > aheadAtExit.s) {
                  aheadAtExit = a;
                }
              }
            }
          }

          // Nettoyage une fois la rame sortie de la station
          if (!playerAtExit) {
            if (this.exitSigArmedId === ix.id && (!isCabA || this.tram.s > ix.s + 2)) {
              this.exitSigArmedId = null;
              this.exitSigElapsedSec = 0;
            }
            if (this.exitSigTimedOutId === ix.id && (!isCabA || this.tram.s > ix.s + 2)) {
              this.exitSigTimedOutId = null;
            }
          }

          // Réactivation automatique après expiration : si portes fermées & verrouillées et légère avancée du tram
          if (
            playerAtExit &&
            this.exitSigTimedOutId === ix.id &&
            this.tram.doorState === 'CLOSED' &&
            this.tram.doorsLocked &&
            this.tram.blockedDoorIndex === null &&
            (this.tram.speedKmh >= 0.8 || this.tram.s - this.exitSigTimeoutS >= 0.8)
          ) {
            this.exitSigTimedOutId = null;
            this.exitSigArmedId = ix.id;
            this.exitSigElapsedSec = 0;
          }

          // Si armé par le bouton fermer les portes (hors fermeture auto sans verrouillage), compte le délai d'attente avant fermeture auto
          if (playerAtExit && this.exitSigArmedId === ix.id) {
            if (!playerInBox && this.tram.speedKmh < 1.5) {
              this.exitSigElapsedSec += dt;
              if (this.exitSigElapsedSec >= 22) {
                this.exitSigArmedId = null;
                this.exitSigElapsedSec = 0;
                this.exitSigTimedOutId = ix.id;
                this.exitSigTimeoutS = this.tram.s;
              }
            }
          }

          // Le signal de sortie s'active pour le joueur UNIQUEMENT lorsqu'on a appuyé sur fermer les portes (même si une porte est bloquée)
          const playerReadyToDepart =
            playerAtExit &&
            this.exitSigArmedId === ix.id &&
            !playerUnattendedParked &&
            this.tram.powered;

          const aheadWaitingReg =
            aheadAtExit !== undefined &&
            aheadAtExit.turnaroundPhase === 'AT_DEPARTURE_PLATFORM' &&
            (aheadAtExit.returnDepartureSimSec ?? 0) > this.telemetry.simTimeSec + 2.5;
          const aheadDwelling =
            aheadAtExit !== undefined &&
            (aheadAtExit.doorState === 'OPEN' ||
              aheadAtExit.doorState === 'OPENING' ||
              aheadAtExit.delayTimer > 0 ||
              aheadWaitingReg);
          const aheadReadyToDepart =
            aheadAtExit !== undefined &&
            !aheadWaitingReg &&
            aheadAtExit.delayTimer <= 0 &&
            (aheadAtExit.doorState === 'CLOSING' || aheadAtExit.doorState === 'CLOSED');

          const blockingDwelling =
            playerAtExit && (!aheadAtExit || this.tram.s > aheadAtExit.s + 2)
              ? !playerReadyToDepart
              : aheadAtExit !== undefined
                ? aheadDwelling
                : false;

          if (blockingDwelling) {
            ix.loopTriggered = false;
            ix.sacDiamond = false;
            ix.sacExclamation = false;
            ix.sacExclamationActive = false;
            if (ix.phase !== 'ROAD_GREEN') {
              ix.phase = 'ROAD_GREEN';
              ix.phaseTimer = 14;
            }
            ix.minRoadGreenLeft = 0.6 + Math.random() * 1.4;
          } else if (playerReadyToDepart || aheadReadyToDepart) {
            if (!ix.loopTriggered) {
              ix.loopTriggered = true;
              ix.sacDiamond = true;
              ix.minRoadGreenLeft =
                aheadAtExit?.turnaroundPhase === 'NONE' || aheadAtExit?.doorState === 'CLOSED'
                  ? 0.25 + Math.random() * 0.45
                  : 0.4 + Math.random() * 1.0;
            }
          } else if (!playerAtExit && !aheadAtExit) {
            ix.loopTriggered = false;
            ix.sacDiamond = false;
            ix.sacExclamation = false;
            ix.sacExclamationActive = false;
          }
          stationExitHasDemand =
            !ixInterrupted &&
            ix.loopTriggered &&
            (playerReadyToDepart || aheadReadyToDepart || playerInBox || aheadInBox);
        } else {
          if (
            playerCloseToTrigger ||
            oppInApproach ||
            aheadInApproach ||
            cabBInOppApproach
          ) {
            if (!ix.loopTriggered) {
              ix.loopTriggered = true;
              ix.sacDiamond = true;
            }
          }

          if (!playerInApproach && !oppInApproach && !aheadInApproach && !cabBInOppApproach) {
            ix.loopTriggered = false;
            ix.sacDiamond = false;
            ix.sacExclamation = false;
            ix.sacExclamationActive = false;
          }
        }

        const playerActiveDirDist = isCabA ? dist : this.tram.s - ix.s;
        if (
          !wasLoopTriggered &&
          ix.loopTriggered &&
          (isCabA || cabBOnTrack2) &&
          playerActiveDirDist > -1 &&
          playerActiveDirDist < 190 &&
          this.tram.controlMode === 'DRIVING'
        ) {
          audioEngine.playSacDetectionPing();
        }

        ix.phaseTimer -= dt;
        const blinkPeriod = ix.phase === 'ALL_RED_CLEARANCE' ? 0.75 : 0.9;
        ix.sacBlinkPhase = (ix.sacBlinkPhase + dt / blinkPeriod) % 1;
        const blinkOn = ix.sacBlinkPhase < 0.5;

        const track1Demand =
          !blockOccupiedByAhead &&
          (ix.kind === 'STATION_EXIT'
            ? stationExitHasDemand || playerInBox || aheadInBox
            : playerCloseToTrigger || aheadInApproach);
        const track2Demand =
          ix.kind !== 'STATION_EXIT' &&
          !track2BlockOccupied &&
          (oppInApproach || cabBInOppApproach);

        const anyStoppedWaitingAtStopLine =
          (track1Demand &&
            ((isCabA && !bypassTrack1ForDivertedPlayer && !playerUnattendedParked && dist >= signalDist - 1 && dist <= signalDist + 18 && this.tram.speedKmh < 2.5) ||
              aheadWaitingAtStop)) ||
          (track2Demand && oppWaitingAtStop);

        const anyCloseMovingApproach =
          (track1Demand &&
            ((isCabA && !bypassTrack1ForDivertedPlayer && !playerUnattendedParked && dist >= signalDist - 1 && dist <= 52 && (this.tram.speedMs > 1.0 || dist <= 22)) ||
              aheadCloseMoving)) ||
          (track2Demand && oppCloseMoving);

        switch (ix.phase) {
          case 'ROAD_GREEN': {
            ix.r17 = 'HORIZONTAL';
            ix.sacDiamond =
              ix.kind === 'STATION_EXIT'
                ? ix.loopTriggered
                : ix.loopTriggered || playerInApproach;
            ix.sacExclamation = false;
            ix.sacExclamationActive = false;
            ix.tramActiveElapsed = 0;
            let anyT3aCrossingHold = false;
            if (ix.isT3aCrossing) {
              for (let ti = 0; ti < this.t3aTrams.length; ti++) {
                const t = this.t3aTrams[ti];
                if (
                  t.inCrossingBox ||
                  (t.dir === 1
                    ? t.x > -24 && t.x <= -6.8 && t.speedMs > 1.2
                    : t.x < 21 && t.x >= 3.3 && t.speedMs > 1.2)
                ) {
                  anyT3aCrossingHold = true;
                  break;
                }
              }
            }
            if (anyT3aCrossingHold) {
              ix.minRoadGreenLeft = Math.max(ix.minRoadGreenLeft, 0.45);
            } else {
              let carsCrossing = false;
              if (ix.kind === 'INTERSECTION' && this.sandbox.timeScale < 12) {
                for (let vi = 0; vi < ix.vehicles.length; vi++) {
                  const v = ix.vehicles[vi];
                  if (Math.abs(v.lateralPos) < 16 && v.speedMs > 1.2) {
                    carsCrossing = true;
                    break;
                  }
                }
              }
              if (this.sandbox.timeScale >= 12) {
                ix.minRoadGreenLeft = Math.min(ix.minRoadGreenLeft, 1.5);
              }
              const sigMode = this.sandbox.signalPriorityMode ?? 'NORMAL';
              const prioRateMult =
                sigMode === 'ABSOLUTE' ? 1.65 : sigMode === 'DEGRADED' ? 0.65 : 1.0;
              const waitBoost = !carsCrossing && anyStoppedWaitingAtStopLine ? 1.35 : 1.0;
              const rate = (carsCrossing ? 0.65 : 1.0) * prioRateMult * waitBoost;
              ix.minRoadGreenLeft = Math.max(0, ix.minRoadGreenLeft - dt * rate);
            }
            const readyToAdvance =
              !anyT3aCrossingHold && ix.loopTriggered && (track1Demand || track2Demand);
            if (readyToAdvance && ix.minRoadGreenLeft <= 0) {
              if (ix.kind === 'STATION_EXIT') {
                ix.phase = 'ALL_RED_CLEARANCE';
                ix.phaseTimer = 2.25;
                ix.sacBlinkPhase = 0;
              } else {
                ix.phase = 'ROAD_AMBER';
                ix.phaseTimer = ix.isRoundabout ? 2.8 : 1.5;
              }
            } else if (ix.phaseTimer <= 0) {
              ix.phaseTimer = 14;
            }
            break;
          }

          case 'ROAD_AMBER':
            ix.r17 = 'HORIZONTAL';
            ix.sacDiamond = ix.loopTriggered;
            ix.sacExclamation = false;
            ix.sacExclamationActive = false;
            if (ix.phaseTimer <= 0) {
              ix.phase = 'ALL_RED_CLEARANCE';
              ix.phaseTimer = ix.isRoundabout ? 4.2 : 2.25;
              ix.sacBlinkPhase = 0;
            }
            break;

          case 'ALL_RED_CLEARANCE': {
            ix.r17 = 'HORIZONTAL';
            ix.sacDiamond = ix.loopTriggered;
            const showPreOpenExcl = (track1Demand || track2Demand) && !ixInterrupted;
            ix.sacExclamation = showPreOpenExcl && ix.sacBlinkPhase < 0.65;
            ix.sacExclamationActive = showPreOpenExcl;
            if (!track1Demand && !track2Demand && !anyTramCrossingSignalOrBox) {
              ix.phase = 'ROAD_GREEN';
              ix.phaseTimer = 14;
              ix.minRoadGreenLeft = 1.2;
              ix.sacExclamation = false;
              ix.sacExclamationActive = false;
              break;
            }
            if (ix.isT3aCrossing) {
              for (let ti = 0; ti < this.t3aTrams.length; ti++) {
                if (this.t3aTrams[ti].inCrossingBox) {
                  ix.phaseTimer = Math.max(ix.phaseTimer, 0.55);
                  break;
                }
              }
            }
            if (ix.kind === 'INTERSECTION' && this.sandbox.timeScale < 12) {
              if (ix.isRoundabout) {
                const rbR = ix.roundaboutRadiusM ?? 28;
                for (let vi = 0; vi < ix.vehicles.length; vi++) {
                  const v = ix.vehicles[vi];
                  if (v.strandedOnRails || (v.roundaboutPhase ?? 'RING') !== 'RING') continue;
                  const laneR =
                    v.roundaboutRingRadiusM ??
                    getRoundaboutLaneRadius(rbR, v.roundaboutLaneIdx ?? 0);
                  const ang = v.roundaboutAngleRad ?? 0;
                  const xPos = ROUNDABOUT_CENTER_X + Math.cos(ang) * laneR;
                  const sinA = Math.sin(ang);
                  if (xPos >= -6.4 && xPos <= 2.8 && Math.abs(sinA) > 0.45 && v.speedMs > 0.4) {
                    ix.phaseTimer = Math.max(ix.phaseTimer, 0.6);
                    break;
                  }
                }
              } else {
                const railClearBound = ix.isLevelCrossing ? 4.4 : 6.8;
                for (let vi = 0; vi < ix.vehicles.length; vi++) {
                  const v = ix.vehicles[vi];
                  if (!v.strandedOnRails && Math.abs(v.lateralPos) < railClearBound && v.speedMs > 0.8) {
                    ix.phaseTimer = Math.max(ix.phaseTimer, 0.45);
                    break;
                  }
                }
              }
            }
            const barrierReadyForR17 = !ix.isLevelCrossing || (ix.barrierCloseFrac ?? 0) >= 0.9;
            if (ix.phaseTimer <= 0 && barrierReadyForR17) {
              const sigMode = this.sandbox.signalPriorityMode ?? 'NORMAL';
              const modeShift = sigMode === 'ABSOLUTE' ? 1.0 : sigMode === 'DEGRADED' ? -1.0 : 0;
              const preWarnSec = Math.max(7.0, 8.0 + Math.random() * 2.0 + modeShift);
              ix.phase = 'TRAM_ACTIVE';
              ix.openDurationSec = preWarnSec + 3.0; // 8–10 s ouvert puis ! 3x en 3 s puis disque puis barre horizontale
              ix.phaseTimer = ix.openDurationSec;
              ix.tramActiveElapsed = 0;
              ix.sacDiamond = false;
              ix.sacExclamation = false;
              ix.sacExclamationActive = false;
              if (
                (isCabA || cabBOnTrack2) &&
                playerActiveDirDist > -2 &&
                playerActiveDirDist < 190 &&
                this.tram.controlMode === 'DRIVING'
              ) {
                audioEngine.playSignalOpenChime();
              }
            }
            break;
          }

          case 'TRAM_ACTIVE': {
            ix.r17 = blockOccupiedByAhead && !playerInBox && !aheadInBox ? 'HORIZONTAL' : 'VERTICAL';
            ix.sacDiamond = false;
            ix.tramActiveElapsed += dt;
            if (this.openSignalStrandedIxId === ix.id) {
              ix.tramActiveElapsed = Math.min(ix.tramActiveElapsed, 3.0);
            }

            const openDur = ix.openDurationSec ?? 12.0;
            const warnStart = Math.max(7.0, openDur - 3.0);

            // Maintient l'ouverture (max +5.5 s) si une rame est déjà en approche rapprochée avant l'alerte de fermeture
            if (
              (anyCloseMovingApproach || anyTramCrossingSignalOrBox) &&
              !ix.sacExclamationActive &&
              ix.tramActiveElapsed >= warnStart - 0.12 &&
              ix.phaseTimer > -5.5
            ) {
              ix.tramActiveElapsed = warnStart - 0.12;
            }

            // Si plus aucune rame n'approche ni ne franchit le carrefour, on déclenche la séquence de fermeture (! 3x 3s -> disque -> barre horizontale)
            if (
              !track1Demand &&
              !track2Demand &&
              !anyTramCrossingSignalOrBox &&
              this.openSignalStrandedIxId !== ix.id &&
              ix.tramActiveElapsed >= 2.2 &&
              ix.tramActiveElapsed < warnStart
            ) {
              ix.tramActiveElapsed = warnStart;
            }

            if (ix.tramActiveElapsed >= warnStart && ix.tramActiveElapsed < openDur) {
              if (!ix.sacExclamationActive) {
                ix.sacExclamationActive = true;
                if (
                  !wasExclamationActive &&
                  isCabA &&
                  dist > -2 &&
                  dist < 110 &&
                  this.tram.controlMode === 'DRIVING'
                ) {
                  audioEngine.playSignalWarningTone();
                }
              }
              const warnElapsed = ix.tramActiveElapsed - warnStart;
              ix.sacExclamation = warnElapsed < 3.0 && warnElapsed % 1.0 < 0.55;
            } else if (ix.tramActiveElapsed >= openDur && this.openSignalStrandedIxId !== ix.id) {
              ix.sacExclamation = false;
              ix.sacExclamationActive = false;
              ix.phase = 'TRAM_CLOSING';
              ix.phaseTimer = 2.2;
            } else {
              ix.sacExclamation = false;
              ix.sacExclamationActive = false;
            }
            break;
          }

          case 'TRAM_CLOSING':
            ix.r17 = blockOccupiedByAhead && !playerInBox && !aheadInBox ? 'HORIZONTAL' : 'DISC';
            ix.sacDiamond = false;
            ix.sacExclamation = false;
            ix.sacExclamationActive = false;
            if (ix.phaseTimer <= 0 && !anyTramCrossingSignalOrBox) {
              const sigMode = this.sandbox.signalPriorityMode ?? 'NORMAL';
              const roadGreenMult =
                sigMode === 'ABSOLUTE' ? 0.5 : sigMode === 'DEGRADED' ? 1.45 : 1.0;
              ix.phase = 'ROAD_GREEN';
              ix.phaseTimer = 14.0;
              ix.minRoadGreenLeft =
                this.sandbox.timeScale >= 12
                  ? 1.2
                  : (ix.kind === 'INTERSECTION'
                      ? ix.isRoundabout
                        ? 12.0 + Math.random() * 3.0
                        : 8.5 + Math.random() * 2.5
                      : ix.kind === 'PEDESTRIAN'
                        ? 5.0 + Math.random() * 1.5
                        : 2.6 + Math.random() * 1.2) * roadGreenMult;
            }
            break;
        }

        // Calcul des optiques voie 2 (sens retour -s) indépendamment du blocage voie 1
        if (isRoadOrPed) {
          if (ix.phase === 'TRAM_ACTIVE' || ix.phase === 'TRAM_CLOSING') {
            ix.r17Rev =
              track2BlockOccupied && !oppInBox
                ? 'HORIZONTAL'
                : ix.phase === 'TRAM_ACTIVE'
                  ? 'VERTICAL'
                  : 'DISC';
          } else {
            ix.r17Rev = 'HORIZONTAL';
          }
          ix.sacDiamondRev = track2OppApproaching && ix.r17Rev === 'HORIZONTAL';
          ix.sacExclamationRev = ix.sacExclamation;
        } else {
          // STATION_EXIT : optique voie 2 = signal d'entrée de quai en sens retour (-s).
          // Se referme au repos (HORIZONTAL) et dès que la tête de la rame franchit le mât ou si le quai est occupé.
          const cabBPassedEntryRev =
            cabBOnTrack2 &&
            this.tram.s - ix.s < signalDist - 2.0 &&
            this.tram.s - ix.s > -tailSpan;
          const revBlocked =
            hazardNearIx ||
            cabBPassedEntryRev ||
            (!bypassTrack2TermExitForShunt && !bypassTrack2OrigExitForDiag && track2BlockOccupied && !oppInBox);
          let sacExclRevExit = false;
          if (revBlocked) {
            ix.r17Rev = 'HORIZONTAL';
            ix.preOpenRevTimer = 0;
          } else if (ix.r17Rev === 'HORIZONTAL') {
            if ((track2OppApproaching || cabBInOppApproach) && !oppInBox) {
              if ((ix.preOpenRevTimer ?? 0) <= 0) {
                ix.preOpenRevTimer = 2.25;
              } else {
                ix.preOpenRevTimer = Math.max(0, (ix.preOpenRevTimer ?? 0) - dt);
              }
              if ((ix.preOpenRevTimer ?? 0) <= 0) {
                ix.r17Rev = 'VERTICAL';
              } else {
                sacExclRevExit = ix.sacBlinkPhase < 0.65;
              }
            } else {
              ix.r17Rev = 'HORIZONTAL';
              ix.preOpenRevTimer = 0;
            }
          } else {
            // Referme l'entrée de quai voie 2 dès qu'aucune rame ne demande le passage
            if (!track2OppApproaching && !cabBInOppApproach && !oppInBox) {
              ix.r17Rev = 'HORIZONTAL';
            }
            ix.preOpenRevTimer = 0;
          }
          ix.sacDiamondRev =
            !bypassTrack2TermExitForShunt &&
            !bypassTrack2OrigExitForDiag &&
            (track2OppApproaching || cabBInOppApproach) &&
            ix.r17Rev === 'HORIZONTAL';
          ix.sacExclamationRev = sacExclRevExit;
        }
      }

      // Contrôle exact au droit du mât R17 (Voie 1 Cab A, ou Voie 2 Cab B)
      // Passage toléré sans arrêt d'urgence si le signal affiche ! sur le point de s'ouvrir (ALL_RED_CLEARANCE)
      const isAboutToOpen1 =
        ix.phase === 'ALL_RED_CLEARANCE' ||
        ((ix.sacExclamation || ix.sacExclamationActive) && ix.phase !== 'TRAM_CLOSING');
      const allowTrack1Check =
        !bypassTrack1ForDivertedPlayer &&
        (isRoadOrPed || (!this.tram.onDepartureTrack && Math.abs(cabPos.cabAX) < 1.8));
      const justCrossedSignal =
        isCabA &&
        allowTrack1Check &&
        !ix.violationLogged &&
        prevDist >= signalDist - 0.8 &&
        dist < signalDist - 0.8 &&
        dist > -(ix.widthM + 8);
      if (justCrossedSignal) {
        if (ix.r17 === 'VERTICAL' || ix.r17 === 'DISC') {
          ix.violationLogged = true;
        } else if (ix.r17 === 'HORIZONTAL' && isAboutToOpen1) {
          ix.violationLogged = true;
          ix.phase = 'TRAM_ACTIVE';
          ix.r17 = 'VERTICAL';
          if (isRoadOrPed) ix.r17Rev = 'VERTICAL';
          ix.openDurationSec = 8.0 + Math.random() * 2.0 + 3.0;
          ix.phaseTimer = ix.openDurationSec;
          ix.tramActiveElapsed = 0;
          ix.preOpenTimer = 0;
          ix.sacDiamond = false;
          ix.sacExclamation = false;
          ix.sacExclamationActive = false;
        } else if (ix.r17 === 'HORIZONTAL' && this.pccOverrideSignalId === ix.id) {
          ix.violationLogged = true;
          const maxKmh = this.pccOverrideSignalMaxKmh ?? 20;
          if (this.tram.speedKmh > maxKmh + 1) {
            this.telemetry.r17Infractions += 1;
            this.pushToast(
              `Franchissement à vue dépassé (${ix.name}) : ${Math.round(this.tram.speedKmh)} km/h (max ${maxKmh} km/h).`,
              'WARNING'
            );
          } else {
            this.pushToast(
              `Signal en panne franchi à vue à ${Math.round(this.tram.speedKmh)} km/h (max ${maxKmh} km/h).`,
              'INFO'
            );
          }
          this.pccOverrideSignalId = null;
          this.pccOverrideSignalMaxKmh = null;
        } else if (
          ix.r17 === 'HORIZONTAL' &&
          this.pccOverrideSignalId !== ix.id &&
          this.tram.speedKmh > 3
        ) {
          ix.violationLogged = true;
          this.telemetry.r17Infractions += 1;
          this.pushToast(`Franchissement feu R17 fermé (${ix.name}) — infraction consignée.`, 'WARNING');
        }
      }

      if (
        cabBOnTrack2 &&
        !bypassTrack2TermExitForShunt &&
        !bypassTrack2OrigExitForDiag &&
        this.tram.speedKmh > 3
      ) {
        const revDist = this.tram.s - ix.s;
        const prevRevDist = this.prevTramS - ix.s;
        const isAboutToOpen2 =
          ix.phase === 'ALL_RED_CLEARANCE' ||
          ((ix.sacExclamationRev || ix.sacExclamation || ix.sacExclamationActive) &&
            ix.phase !== 'TRAM_CLOSING');
        const justCrossedRev =
          !ix.violationLogged &&
          prevRevDist >= signalDist - 0.8 &&
          revDist < signalDist - 0.8 &&
          revDist > -(ix.widthM + 8);
        if (justCrossedRev && ix.r17Rev === 'HORIZONTAL' && isAboutToOpen2) {
          ix.violationLogged = true;
          ix.phase = 'TRAM_ACTIVE';
          ix.r17Rev = 'VERTICAL';
          if (isRoadOrPed) ix.r17 = 'VERTICAL';
          ix.openDurationSec = 8.0 + Math.random() * 2.0 + 3.0;
          ix.phaseTimer = ix.openDurationSec;
          ix.tramActiveElapsed = 0;
          ix.preOpenRevTimer = 0;
          ix.sacDiamond = false;
          ix.sacDiamondRev = false;
          ix.sacExclamation = false;
          ix.sacExclamationRev = false;
          ix.sacExclamationActive = false;
        } else if (justCrossedRev && ix.r17Rev === 'HORIZONTAL' && this.pccOverrideSignalId === ix.id) {
          ix.violationLogged = true;
          const maxKmh = this.pccOverrideSignalMaxKmh ?? 20;
          if (this.tram.speedKmh > maxKmh + 1) {
            this.telemetry.r17Infractions += 1;
            this.pushToast(
              `Franchissement à vue dépassé voie 2 (${ix.name}) : ${Math.round(this.tram.speedKmh)} km/h (max ${maxKmh} km/h).`,
              'WARNING'
            );
          } else {
            this.pushToast(
              `Signal voie 2 en panne franchi à vue à ${Math.round(this.tram.speedKmh)} km/h (max ${maxKmh} km/h).`,
              'INFO'
            );
          }
          this.pccOverrideSignalId = null;
          this.pccOverrideSignalMaxKmh = null;
        } else if (justCrossedRev && ix.r17Rev === 'HORIZONTAL' && this.pccOverrideSignalId !== ix.id) {
          ix.violationLogged = true;
          this.telemetry.r17Infractions += 1;
          this.pushToast(`Franchissement feu R17 voie 2 fermé (${ix.name}) — infraction consignée.`, 'WARNING');
        }
      }

      if (!playerInApproach && !cabBInOppApproach && Math.abs(dist) > 195) {
        ix.violationLogged = false;
      }

      if (ix.isLevelCrossing) {
        const tramApproachingOrInLoop =
          ix.phase === 'ROAD_AMBER' ||
          ix.phase === 'ALL_RED_CLEARANCE' ||
          ix.phase === 'TRAM_ACTIVE' ||
          ix.phase === 'TRAM_CLOSING' ||
          ix.loopTriggered ||
          playerInApproach ||
          cabBInOppApproach ||
          aheadInApproach ||
          oppInApproach;
        if (tramApproachingOrInLoop) {
          // Descente lente et réaliste (~4 s) des demi-barrières avant l'arrivée du tram
          ix.barrierCloseFrac = Math.min(1, (ix.barrierCloseFrac ?? 0) + dt * 0.25);
        } else {
          ix.barrierCloseFrac = Math.max(0, (ix.barrierCloseFrac ?? 0) - dt * 0.3);
        }
        const frac = ix.barrierCloseFrac ?? 0;
        const pnBellActive = tramApproachingOrInLoop && frac > 0.02 && frac < 0.99;
        if (pnBellActive && this.pnBellCooldown <= 0 && Math.abs(ix.s - camS) < 195) {
          this.pnBellCooldown = 0.88;
          const bellAudio = this.getPointSpatialAudio(ix.s, 0, 185);
          if (bellAudio.gain > 0.03) {
            audioEngine.playLevelCrossingBell(bellAudio.gain, bellAudio.pan);
          }
        }
      }

      // Tout le monde vit sur l'ensemble de la ligne (trafic routier coupé aux vitesses rapides >= x12 pour stabilité)
      if (this.sandbox.timeScale < 12) {
        if (ix.kind === 'INTERSECTION' && !ix.isT3aCrossing) {
          const isNearVehUpdate =
            Math.abs(ix.s - camS) <= 320 ||
            aheadInApproach ||
            oppInApproach ||
            anyTramCrossingSignalOrBox;
          if (isNearVehUpdate) {
            this.updateIntersectionVehicles(ix, dt);
          } else if (farVehDt > 0) {
            this.updateIntersectionVehicles(ix, farVehDt);
          }
        } else if (ix.kind === 'PEDESTRIAN') {
          if (ix.phase === 'ROAD_GREEN') {
            ix.pedestriansOffset = (ix.pedestriansOffset + dt * 1.35) % 10;
          }
        }
      } else if (
        ix.kind === 'INTERSECTION' &&
        !ix.isT3aCrossing &&
        ix.vehicles.some((v) => Boolean(v.strandedOnRails))
      ) {
        this.updateIntersectionVehicles(ix, dt);
      }
    }
    if (this.pnBellCooldown > 0) {
      this.pnBellCooldown = Math.max(0, this.pnBellCooldown - dt);
    }
  }

  private updateIntersectionVehicles(ix: IntersectionState, dt: number) {
    if (ix.isT3aCrossing) return;
    const barrierFrac = ix.barrierCloseFrac ?? 0;
    const roadIsGreen = ix.isLevelCrossing
      ? barrierFrac < 0.03 && ix.phase === 'ROAD_GREEN'
      : ix.phase === 'ROAD_GREEN';
    const roadIsAmber = ix.isLevelCrossing
      ? ix.phase === 'ROAD_AMBER' && barrierFrac < 0.06
      : ix.phase === 'ROAD_AMBER';

    if (ix.isRoundabout) {
      const rbRadius = ix.roundaboutRadiusM ?? 28;
      const cx = ROUNDABOUT_CENTER_X;
      const twoPi = Math.PI * 2;
      const tramLenVeh = this.getTramLengthM();
      const outerLaneR = getRoundaboutLaneRadius(rbRadius, 0);
      const halfSpanS = outerLaneR + 6.5;

      let tramNearRing = false;
      const pd = this.tram.activeCab === 'A' ? ix.s - this.tram.s : this.tram.s - ix.s;
      const approachAheadM = roadIsGreen ? halfSpanS : 56;
      if (pd < approachAheadM && pd > -(tramLenVeh + halfSpanS)) {
        tramNearRing = true;
      }
      if (!tramNearRing) {
        for (let ai = 0; ai < this.aheadTrams.length; ai++) {
          const a = this.aheadTrams[ai];
          const ad = ix.s - a.s;
          if (ad < (roadIsGreen ? halfSpanS : 62) && ad > -(TRAM_LENGTH_M + halfSpanS)) {
            tramNearRing = true;
            break;
          }
        }
      }
      if (!tramNearRing) {
        for (let oi = 0; oi < this.oppositeTrams.length; oi++) {
          const o = this.oppositeTrams[oi];
          const od = o.s - ix.s;
          if (od < (roadIsGreen ? halfSpanS : 62) && od > -(TRAM_LENGTH_M + halfSpanS)) {
            tramNearRing = true;
            break;
          }
        }
      }

      ix.spawnCooldown -= dt;
      if (ix.spawnCooldown <= 0 && ix.vehicles.length < 11) {
        ix.spawnCooldown = 1.45 + Math.random() * 1.75;
        const armSide: 1 | -1 = Math.random() > 0.5 ? 1 : -1;
        const laneIdx: 0 | 1 = Math.random() > 0.42 ? 0 : 1;
        const laneR = getRoundaboutLaneRadius(rbRadius, laneIdx);
        evaluateRoundaboutRampPoint(
          rbRadius,
          armSide,
          'APPROACH',
          laneR,
          0,
          this.roundaboutScratchSample
        );
        let armBlocked = false;
        for (let vi = 0; vi < ix.vehicles.length; vi++) {
          const v = ix.vehicles[vi];
          if (
            v.roundaboutPhase === 'APPROACH' &&
            v.roundaboutArmSide === armSide &&
            (v.roundaboutArmProgress ?? 0) < 0.25
          ) {
            armBlocked = true;
            break;
          }
        }
        if (!armBlocked) {
          const types: RoadVehicle['type'][] = ['SEDAN', 'SEDAN', 'SUV', 'VAN', 'BUS'];
          const type = types[Math.floor(Math.random() * types.length)];
          ix.vehicles.push({
            id: `veh-rb-${this.vehicleSeq++}`,
            lane: armSide === 1 ? 1 : 0,
            lateralPos: this.roundaboutScratchSample.x,
            roundaboutPhase: 'APPROACH',
            roundaboutArmSide: armSide,
            roundaboutArmS: this.roundaboutScratchSample.sOff,
            roundaboutArmProgress: 0,
            roundaboutLaneIdx: laneIdx,
            roundaboutRingRadiusM: laneR,
            roundaboutRingDistM: 0,
            roundaboutAngleRad: armSide === 1 ? ROUNDABOUT_JOIN_ALPHA : Math.PI + ROUNDABOUT_JOIN_ALPHA,
            roundaboutHeadingRad: this.roundaboutScratchSample.headingRad,
            speedMs: 8.6,
            maxSpeedMs: type === 'BUS' ? 8.2 : 10.2,
            lengthM: type === 'BUS' ? 9.0 : type === 'VAN' ? 5.0 : 4.2,
            color: CAR_COLORS[this.vehicleSeq % CAR_COLORS.length],
            type,
            braking: false,
            honkedAt: false,
          });
        }
      }

      const sample = this.roundaboutScratchSample;
      for (let i = ix.vehicles.length - 1; i >= 0; i--) {
        const veh = ix.vehicles[i];
        const phase = veh.roundaboutPhase ?? 'RING';
        const laneIdx: 0 | 1 = veh.roundaboutLaneIdx ?? (veh.lane === 0 ? 0 : 1);
        const laneR = veh.roundaboutRingRadiusM ?? getRoundaboutLaneRadius(rbRadius, laneIdx);

        if (phase === 'APPROACH') {
          const armSide: 1 | -1 = veh.roundaboutArmSide ?? (veh.lateralPos >= cx ? 1 : -1);
          const uCur = veh.roundaboutArmProgress ?? 0;
          const rampLenM = Math.max(26, (rbRadius + 34 - laneR * Math.cos(ROUNDABOUT_JOIN_ALPHA)) * 1.15);
          let shouldStop = false;

          // Respect des distances sur la bretelle d'entrée (anti-chevauchement)
          for (let j = 0; j < ix.vehicles.length; j++) {
            if (i === j) continue;
            const other = ix.vehicles[j];
            if (other.roundaboutPhase === 'APPROACH' && other.roundaboutArmSide === armSide) {
              const duAhead = (other.roundaboutArmProgress ?? 0) - uCur;
              const gapM = duAhead * rampLenM - (other.lengthM + veh.lengthM) * 0.5;
              if (gapM > 0 && gapM < 6.2) {
                shouldStop = true;
                break;
              }
            }
          }

          // Cédez-le-passage à l'anneau avant d'entrer sur le giratoire
          const entryAng = armSide === 1 ? ROUNDABOUT_JOIN_ALPHA : Math.PI + ROUNDABOUT_JOIN_ALPHA;
          if (!shouldStop && uCur > 0.72) {
            for (let j = 0; j < ix.vehicles.length; j++) {
              if (j === i) continue;
              const other = ix.vehicles[j];
              if ((other.roundaboutPhase ?? 'RING') !== 'RING') continue;
              const oAng = (((other.roundaboutAngleRad ?? 0) % twoPi) + twoPi) % twoPi;
              const dBehind = (entryAng - oAng + twoPi) % twoPi;
              if (dBehind < 0.68 || dBehind > twoPi - 0.30) {
                shouldStop = true;
                break;
              }
            }
          }

          if (shouldStop) {
            veh.braking = true;
            veh.speedMs = Math.max(0, veh.speedMs - 8.4 * dt);
          } else {
            veh.braking = false;
            veh.speedMs = Math.min(veh.maxSpeedMs, veh.speedMs + 3.6 * dt);
          }

          const uNext = uCur + (veh.speedMs * dt) / rampLenM;
          if (uNext >= 1.0) {
            veh.roundaboutPhase = 'RING';
            veh.roundaboutAngleRad = entryAng;
            veh.roundaboutRingRadiusM = laneR;
            veh.roundaboutRingDistM = 0;
            veh.roundaboutArmProgress = 1;
            veh.roundaboutArmS = Math.sin(entryAng) * laneR;
            veh.lateralPos = cx + Math.cos(entryAng) * laneR;
            veh.roundaboutHeadingRad = entryAng + Math.PI * 0.5;
            veh.lane = Math.sin(entryAng) >= 0 ? 1 : 0;
          } else {
            veh.roundaboutArmProgress = uNext;
            evaluateRoundaboutRampPoint(rbRadius, armSide, 'APPROACH', laneR, uNext, sample);
            veh.lateralPos = sample.x;
            veh.roundaboutArmS = sample.sOff;
            veh.roundaboutHeadingRad = sample.headingRad;
          }
          continue;
        }

        if (phase === 'EXIT') {
          const armSide: 1 | -1 = veh.roundaboutArmSide ?? (veh.lateralPos >= cx ? 1 : -1);
          const uCur = veh.roundaboutArmProgress ?? 0;
          const rampLenM = Math.max(26, (rbRadius + 34 - laneR * Math.cos(ROUNDABOUT_JOIN_ALPHA)) * 1.15);
          let shouldStop = false;
          for (let j = 0; j < ix.vehicles.length; j++) {
            if (i === j) continue;
            const other = ix.vehicles[j];
            if (other.roundaboutPhase === 'EXIT' && other.roundaboutArmSide === armSide) {
              const duAhead = (other.roundaboutArmProgress ?? 0) - uCur;
              const gapM = duAhead * rampLenM - (other.lengthM + veh.lengthM) * 0.5;
              if (gapM > 0 && gapM < 6.0) {
                shouldStop = true;
                break;
              }
            }
          }
          if (shouldStop) {
            veh.braking = true;
            veh.speedMs = Math.max(0, veh.speedMs - 8.2 * dt);
          } else {
            veh.braking = false;
            veh.speedMs = Math.min(veh.maxSpeedMs, veh.speedMs + 4.4 * dt);
          }
          const uNext = uCur + (veh.speedMs * dt) / rampLenM;
          if (uNext >= 1.0) {
            ix.vehicles.splice(i, 1);
          } else {
            veh.roundaboutArmProgress = uNext;
            evaluateRoundaboutRampPoint(rbRadius, armSide, 'EXIT', laneR, uNext, sample);
            veh.lateralPos = sample.x;
            veh.roundaboutArmS = sample.sOff;
            veh.roundaboutHeadingRad = sample.headingRad;
          }
          continue;
        }

        // Phase 'RING' : circulation giratoire anti-horaire sur 2 voies concentriques
        let ang = veh.roundaboutAngleRad ?? (laneIdx === 0 ? 3.5 : 0.4);
        ang = ((ang % twoPi) + twoPi) % twoPi;

        const xPos = cx + Math.cos(ang) * laneR;
        const sinA = Math.sin(ang);
        const insideRailsBox = xPos >= -6.4 && xPos <= 2.8 && Math.abs(sinA) > 0.45;

        // Marge d'arrêt stricte AVANT la zone de conflit tram (corridor x ∈ [-5.8, +2.2])
        const beforeTopCrossing = sinA > 0.35 && xPos >= 3.2 && xPos <= 11.2;
        const beforeBotCrossing = sinA < -0.35 && xPos <= -6.8 && xPos >= -14.8;
        const beforeTrackStop = beforeTopCrossing || beforeBotCrossing;

        let shouldStop = false;
        if (!insideRailsBox && beforeTrackStop && (!roadIsGreen || tramNearRing)) {
          if (!(roadIsAmber && veh.speedMs > 7.4 && !veh.honkedAt)) {
            shouldStop = true;
          }
        }

        for (let j = 0; j < ix.vehicles.length; j++) {
          if (i === j) continue;
          const other = ix.vehicles[j];
          if ((other.roundaboutPhase ?? 'RING') !== 'RING') continue;
          const oLaneR =
            other.roundaboutRingRadiusM ??
            getRoundaboutLaneRadius(rbRadius, other.roundaboutLaneIdx ?? 0);
          if (Math.abs(oLaneR - laneR) >= 2.2) continue;
          const oAng = (((other.roundaboutAngleRad ?? 0) % twoPi) + twoPi) % twoPi;
          const dAng = (oAng - ang + twoPi) % twoPi;
          const arcGap = dAng * laneR - (other.lengthM + veh.lengthM) * 0.5;
          if (arcGap > 0 && arcGap < 5.8 && !insideRailsBox) {
            shouldStop = true;
            break;
          }
        }

        if (shouldStop) {
          veh.braking = true;
          veh.speedMs = Math.max(0, veh.speedMs - (veh.honkedAt ? 10.5 : 8.0) * dt);
        } else {
          veh.braking = false;
          veh.speedMs = Math.min(veh.maxSpeedMs, veh.speedMs + (insideRailsBox ? 7.0 : 3.3) * dt);
        }

        const dsRing = veh.speedMs * dt;
        ang = (ang + dsRing / Math.max(8, laneR)) % twoPi;
        veh.roundaboutRingDistM = (veh.roundaboutRingDistM ?? 0) + dsRing;
        veh.roundaboutAngleRad = ang;
        veh.roundaboutRingRadiusM = laneR;
        veh.lateralPos = cx + Math.cos(ang) * laneR;
        veh.roundaboutArmS = Math.sin(ang) * laneR;
        veh.roundaboutHeadingRad = ang + Math.PI * 0.5;
        veh.lane = Math.sin(ang) >= 0 ? 1 : 0;

        if ((veh.roundaboutRingDistM ?? 0) >= laneR * 2.5) {
          const eastExitAng = twoPi - ROUNDABOUT_JOIN_ALPHA;
          const westExitAng = Math.PI - ROUNDABOUT_JOIN_ALPHA;
          if (Math.abs(ang - eastExitAng) <= 0.14) {
            veh.roundaboutPhase = 'EXIT';
            veh.roundaboutArmSide = 1;
            veh.roundaboutArmProgress = 0;
            evaluateRoundaboutRampPoint(rbRadius, 1, 'EXIT', laneR, 0, sample);
            veh.lateralPos = sample.x;
            veh.roundaboutArmS = sample.sOff;
            veh.roundaboutHeadingRad = sample.headingRad;
            veh.lane = 0;
          } else if (Math.abs(ang - westExitAng) <= 0.14) {
            veh.roundaboutPhase = 'EXIT';
            veh.roundaboutArmSide = -1;
            veh.roundaboutArmProgress = 0;
            evaluateRoundaboutRampPoint(rbRadius, -1, 'EXIT', laneR, 0, sample);
            veh.lateralPos = sample.x;
            veh.roundaboutArmS = sample.sOff;
            veh.roundaboutHeadingRad = sample.headingRad;
            veh.lane = 1;
          }
        }
      }
      return;
    }

    const stopLineOffset = ix.isLevelCrossing ? 6.8 : 7.5; // meters from track center

    // Spawn new cars periodically (trafic routier plus riche)
    ix.spawnCooldown -= dt;
    if (ix.spawnCooldown <= 0 && ix.vehicles.length < 8) {
      ix.spawnCooldown = 1.5 + Math.random() * 2.1;
      const lane: 0 | 1 = Math.random() > 0.5 ? 0 : 1;
      const spawnX = lane === 0 ? -42 : 42;
      const blocked = ix.vehicles.some(
        (v) => v.lane === lane && Math.abs(v.lateralPos - spawnX) < 11
      );
      if (!blocked) {
        const types: RoadVehicle['type'][] = ['SEDAN', 'SEDAN', 'SUV', 'VAN', 'BUS'];
        const type = types[Math.floor(Math.random() * types.length)];
        ix.vehicles.push({
          id: `veh-${this.vehicleSeq++}`,
          lane,
          lateralPos: spawnX,
          speedMs: 11,
          maxSpeedMs: type === 'BUS' ? 10 : 12.8,
          lengthM: type === 'BUS' ? 9.5 : type === 'VAN' ? 5.2 : 4.3,
          color: CAR_COLORS[this.vehicleSeq % CAR_COLORS.length],
          type,
          braking: false,
          honkedAt: false,
        });
      }
    }

    for (let i = ix.vehicles.length - 1; i >= 0; i--) {
      const veh = ix.vehicles[i];
      const dir = veh.lane === 0 ? 1 : -1;

      // Véhicule immobilisé sur les rails malgré le signal R17 ouvert -> accélère et dégage uniquement après klaxon (H/G)
      if (veh.strandedOnRails) {
        if (!veh.honkedAt) {
          const creep =
            this.openSignalStrandedIxId === ix.id && this.openSignalStrandedHonks === 1;
          veh.braking = !creep;
          veh.speedMs = creep ? 2.4 : 0;
        } else {
          veh.braking = false;
          veh.speedMs = Math.min(veh.maxSpeedMs, veh.speedMs + 6.8 * dt);
        }
        veh.lateralPos += dir * veh.speedMs * dt;
        if (Math.abs(veh.lateralPos) > 5.5) {
          veh.strandedOnRails = false;
          if (this.openSignalStrandedIxId === ix.id) {
            this.openSignalStrandedIxId = null;
            this.openSignalStrandedHonks = 0;
            this.telemetry.incidentsResolved += 1;
            this.pushToast(`Le véhicule a accéléré et libéré les rails (${ix.name}).`, 'INFO');
          }
        }
        if (Math.abs(veh.lateralPos) > 52) {
          ix.vehicles.splice(i, 1);
        }
        continue;
      }

      const distToStopLine =
        veh.lane === 0 ? -stopLineOffset - veh.lateralPos : veh.lateralPos - stopLineOffset;

      let shouldStop = false;

      // Check red/amber light or closing barrier before stop line
      const stopDetectSpan = ix.isLevelCrossing ? 36 : 28;
      if (!roadIsGreen && distToStopLine > -0.3 && distToStopLine < stopDetectSpan) {
        if (roadIsAmber && distToStopLine < 4.5 && veh.speedMs > 8 && !veh.honkedAt) {
          shouldStop = false;
        } else {
          shouldStop = true;
        }
      }

      // Ne s'arrêter pour un tram pendant ROAD_GREEN que si une rame occupe physiquement la traversée ;
      // lorsque le feu voiture est fermé/orange, retenir dès qu'une rame approche ou traverse.
      const halfBoxClear = ix.widthM * 0.5 + 3.0;
      const tramLenVeh = this.getTramLengthM();
      let tramNearBox = false;
      if (roadIsGreen) {
        const pd =
          this.tram.activeCab === 'A' ? ix.s - this.tram.s : this.tram.s - ix.s;
        if (pd < halfBoxClear && pd > -(tramLenVeh + halfBoxClear)) {
          tramNearBox = true;
        }
        if (!tramNearBox) {
          for (let ai = 0; ai < this.aheadTrams.length; ai++) {
            const ad = ix.s - this.aheadTrams[ai].s;
            if (ad < halfBoxClear && ad > -(TRAM_LENGTH_M + halfBoxClear)) {
              tramNearBox = true;
              break;
            }
          }
        }
        if (!tramNearBox) {
          for (let oi = 0; oi < this.oppositeTrams.length; oi++) {
            const od = this.oppositeTrams[oi].s - ix.s;
            if (od < halfBoxClear && od > -(TRAM_LENGTH_M + halfBoxClear)) {
              tramNearBox = true;
              break;
            }
          }
        }
      } else {
        const pd =
          this.tram.activeCab === 'A' ? ix.s - this.tram.s : this.tram.s - ix.s;
        if (pd < (ix.isLevelCrossing ? 150 : 42) && pd > -(tramLenVeh + 8)) {
          tramNearBox = true;
        }
        if (!tramNearBox) {
          for (let ai = 0; ai < this.aheadTrams.length; ai++) {
            const a = this.aheadTrams[ai];
            const ad = ix.s - a.s;
            if (ad <= 52 && ad >= -14 && (a.speedMs > 0.4 || ad <= 22)) {
              tramNearBox = true;
              break;
            }
          }
        }
        if (!tramNearBox) {
          for (let oi = 0; oi < this.oppositeTrams.length; oi++) {
            const o = this.oppositeTrams[oi];
            const od = o.s - ix.s;
            if (od <= 52 && od >= -14 && (o.speedMs > 0.4 || od <= 22)) {
              tramNearBox = true;
              break;
            }
          }
        }
      }

      const insideRailsBox = Math.abs(veh.lateralPos) < (ix.isLevelCrossing ? 3.5 : 7.2);
      if (insideRailsBox) {
        // Véhicule engagé dans le gabarit des voies : accélère franchement pour libérer les voies sans bloquer les trams !
        shouldStop = false;
      } else if (tramNearBox && distToStopLine > -0.5 && distToStopLine < (ix.isLevelCrossing ? 34 : 22)) {
        shouldStop = true;
      }

      // Check car ahead in same lane
      for (let j = 0; j < ix.vehicles.length; j++) {
        if (i === j) continue;
        const other = ix.vehicles[j];
        if (other.lane !== veh.lane) continue;
        const gap = (other.lateralPos - veh.lateralPos) * dir - (other.lengthM + veh.lengthM) * 0.5;
        if (gap > 0 && gap < 8.5 && !insideRailsBox) {
          shouldStop = true;
          break;
        }
      }

      if (shouldStop) {
        veh.braking = true;
        const decel = veh.honkedAt ? 11.5 : 8.2;
        veh.speedMs = Math.max(0, veh.speedMs - decel * dt);
      } else {
        veh.braking = false;
        veh.speedMs = Math.min(veh.maxSpeedMs, veh.speedMs + (insideRailsBox ? 7.2 : 3.6) * dt);
      }

      veh.lateralPos += dir * veh.speedMs * dt;

      if (Math.abs(veh.lateralPos) > 52) {
        ix.vehicles.splice(i, 1);
      }
    }
  }

  private updateTerminusSwitch(_dt: number) {
    const sw = this.terminusSwitch;
    if (!sw) return;

    sw.occupiedTimer = 0;
    const distSw = sw.s - this.tram.s;
    const terminusSt = this.getActiveTerminusStation();
    const activeTermS = this.getActiveTerminusS();
    const delaySec = terminusSt
      ? Math.round(this.telemetry.simTimeSec - terminusSt.scheduledArrivalSec)
      : 0;

    const hasPersonalTpA =
      this.tram.activeCab === 'A' &&
      Boolean(this.playerShortTurnStationId && terminusSt.id === this.playerShortTurnStationId);
    const hasGlobalTp = this.pccRegulation.mode === 'PROVISIONAL_TERMINUS';
    const playerApproaching =
      this.tram.activeCab === 'A' && distSw > -20 && distSw < 220;

    if (!(this.tram.activeCab === 'A' && distSw > -20 && distSw < 260)) {
      this.terminusApproachRolled = false;
      this.terminusSwitchNotified = false;
    }

    let aheadApproaching: AheadTram | undefined;
    for (const a of this.aheadTrams) {
      if (
        (a.turnaroundPhase ?? 'NONE') === 'NONE' &&
        a.s > sw.s - 220 &&
        a.s < sw.switchStartS + 5
      ) {
        if (!aheadApproaching || a.s > aheadApproaching.s) {
          aheadApproaching = a;
        }
      }
    }

    if (playerApproaching) {
      this.terminusApproachRolled = true;
      if (this.playerLockedToOrlyDepot && this.direction === 'SOUTHBOUND' && !this.isSingleTrack) {
        sw.directToDeparture = false;
      } else if (this.tram.onDepartureTrack && this.tram.s >= sw.switchStartS) {
        sw.directToDeparture = true;
      } else if (hasPersonalTpA || hasGlobalTp) {
        sw.directToDeparture = true;
      } else {
        const estArrSec =
          this.telemetry.simTimeSec +
          Math.max(0, (activeTermS - this.tram.s) / Math.max(4, this.tram.speedMs || 7));
        sw.directToDeparture = this.shouldUseTerminusFastDiagonal(
          'TRACK2_FROM_TERMINUS',
          activeTermS,
          estArrSec,
          'PLAYER',
          this.playerRoutedToOrlyDepot || this.playerLockedToOrlyDepot
        );
      }
    } else if (aheadApproaching) {
      sw.directToDeparture =
        !aheadApproaching.retiringToOrlyDepot &&
        (hasGlobalTp || Boolean(aheadApproaching.useDiagonalTurnout));
    } else {
      sw.directToDeparture = hasGlobalTp;
    }

    const wantDiag = sw.directToDeparture;
    const approachExcludeId = playerApproaching ? 'PLAYER' : aheadApproaching?.id;
    const cabPos = this.getCabWorldPositions();

    const bladesBusy =
      this.aheadTrams.some(
        (a) =>
          (a.turnaroundPhase ?? 'NONE') !== 'TO_DEPOT' &&
          a.s > sw.s + 1 &&
          a.s - TRAM_LENGTH_M < sw.switchEndS - 1
      ) ||
      (!playerApproaching &&
        this.tram.s > sw.s + 1 &&
        Math.min(cabPos.cabAS, cabPos.cabBS) < sw.switchEndS - 1 &&
        this.tram.terminusPhase !== 'TO_DEPOT');

    const straightPlatBusy =
      !wantDiag &&
      (this.aheadTrams.some(
        (a) =>
          a.id !== approachExcludeId &&
          !a.useDiagonalTurnout &&
          (a.turnaroundPhase ?? 'NONE') !== 'TO_DEPOT' &&
          a.s >= activeTermS - 46 &&
          a.s - TRAM_LENGTH_M < activeTermS + 2
      ) ||
        (!playerApproaching &&
          !this.tram.onDepartureTrack &&
          this.tram.terminusPhase !== 'TO_DEPOT' &&
          Math.abs(cabPos.cabAX) < 1.8 &&
          cabPos.cabAS >= activeTermS - 46 &&
          cabPos.cabBS < activeTermS + 2));

    const diagTargetBusy =
      wantDiag && !this.isTrack2TerminusDepartureClear(activeTermS, approachExcludeId);

    const prevAspect = sw.aspect;
    if (sw.occupiedTimer > 0 || bladesBusy || straightPlatBusy || diagTargetBusy) {
      sw.aspect = 'RED_HORIZONTAL';
    } else {
      sw.aspect = wantDiag ? 'ORANGE_DIAGONAL' : 'GREEN_VERTICAL';
    }

    if (
      playerApproaching &&
      distSw < 180 &&
      distSw > 0 &&
      (!this.terminusSwitchNotified || prevAspect !== sw.aspect)
    ) {
      this.terminusSwitchNotified = true;
      if (sw.aspect === 'ORANGE_DIAGONAL' || (prevAspect !== sw.aspect && sw.aspect === 'RED_HORIZONTAL')) {
        const swAudio = this.getPointSpatialAudio(sw.s, 0, 75);
        if (swAudio.gain > 0.03) audioEngine.playSwitchMotorThrow(swAudio.gain, swAudio.pan);
      }
      if (sw.aspect === 'RED_HORIZONTAL') {
        this.pushToast("Aiguillage terminus occupé — arrêt devant la barre rouge.", 'WARNING');
      } else if (sw.aspect === 'ORANGE_DIAGONAL') {
        this.pushToast(
          'Signal aiguillage ORANGE : déviation 30m avant quai vers voie de départ.',
          'INFO'
        );
      } else {
        this.pushToast('Signal aiguillage VERT : voie libre tout droit vers quai d’arrivée.', 'INFO');
      }
    }

    if (
      this.tram.activeCab === 'A' &&
      !sw.violationLogged &&
      sw.aspect === 'RED_HORIZONTAL' &&
      distSw < -1.5 &&
      distSw > -12 &&
      this.tram.speedKmh > 3
    ) {
      sw.violationLogged = true;
      this.telemetry.r17Infractions += 1;
      this.pushToast(`Franchissement aiguille terminus fermée (${sw.name}) — infraction consignée.`, 'WARNING');
    }
  }

  private updateOriginSwitch(_dt: number) {
    const sw = this.originSwitch;
    if (!sw) return;

    sw.occupiedTimer = 0;

    const personalTpSt = this.playerShortTurnStationId
      ? (this.stationById.get(this.playerShortTurnStationId) ?? null)
      : null;
    const isPlayerTpActive =
      this.tram.activeCab === 'B' &&
      personalTpSt !== null &&
      personalTpSt.order > 1 &&
      Math.abs(sw.switchEndS - (personalTpSt.s + 24)) < 10;
    const anchorS = isPlayerTpActive && personalTpSt ? personalTpSt.s : 0;

    const distPlayerB = this.tram.activeCab === 'B' ? this.tram.s - sw.s : 9999;
    const playerApproachingOrigin =
      this.tram.activeCab === 'B' && distPlayerB > -20 && distPlayerB < 220;
    if (!isPlayerTpActive && !(this.tram.activeCab === 'B' && distPlayerB > -20 && distPlayerB < 260)) {
      this.originApproachRolled = false;
      this.originSwitchNotified = false;
    }

    let oppApproaching: OppositeTram | undefined;
    for (const o of this.oppositeTrams) {
      if (
        (o.turnaroundPhase ?? 'NONE') === 'NONE' &&
        o.s > sw.switchStartS - 5 &&
        o.s < sw.s + 220
      ) {
        if (!oppApproaching || o.s < oppApproaching.s) {
          oppApproaching = o;
        }
      }
    }

    const cabPos = this.getCabWorldPositions();
    let wantDiag = Boolean(oppApproaching?.useDiagonalTurnout) && !oppApproaching?.retiringToOrlyDepot;
    if (playerApproachingOrigin) {
      this.originApproachRolled = true;
      if (this.playerLockedToOrlyDepot && this.direction === 'NORTHBOUND' && !this.isSingleTrack && anchorS === 0) {
        sw.directToDeparture = false;
      } else if (this.tram.onDepartureTrack && this.tram.s <= anchorS + 54) {
        sw.directToDeparture = true;
      } else if (isPlayerTpActive) {
        sw.directToDeparture = true;
      } else {
        const estArrSec =
          this.telemetry.simTimeSec +
          Math.max(0, (this.tram.s + 45) / Math.max(4, this.tram.speedMs || 7));
        sw.directToDeparture = this.shouldUseTerminusFastDiagonal(
          'TRACK1_FROM_ORIGIN',
          0,
          estArrSec,
          'PLAYER',
          this.playerRoutedToOrlyDepot || this.playerLockedToOrlyDepot
        );
      }
      wantDiag = sw.directToDeparture;
    } else {
      sw.directToDeparture = wantDiag;
    }

    const approachExcludeId = playerApproachingOrigin ? 'PLAYER' : oppApproaching?.id;
    const bladesBusy =
      this.oppositeTrams.some(
        (o) =>
          (o.turnaroundPhase ?? 'NONE') !== 'TO_DEPOT' &&
          o.s <= sw.s - 1 &&
          o.s + TRAM_LENGTH_M >= sw.switchEndS + 1
      ) ||
      (!playerApproachingOrigin &&
        this.tram.s < sw.s - 1 &&
        Math.max(cabPos.cabAS, cabPos.cabBS) >= sw.switchEndS + 1 &&
        this.tram.terminusPhase !== 'TO_DEPOT');

    const straightPlatBusy =
      !wantDiag &&
      (this.oppositeTrams.some(
        (o) =>
          o.id !== approachExcludeId &&
          (o.turnaroundPhase ?? 'NONE') !== 'TO_DEPOT' &&
          !o.useDiagonalTurnout &&
          o.s <= anchorS + 2 &&
          o.s + TRAM_LENGTH_M >= anchorS - 47
      ) ||
        (!playerApproachingOrigin &&
          !this.tram.onDepartureTrack &&
          this.tram.terminusPhase !== 'TO_DEPOT' &&
          cabPos.cabBX < -1.8 &&
          Math.min(cabPos.cabAS, cabPos.cabBS) <= anchorS + 2 &&
          Math.max(cabPos.cabAS, cabPos.cabBS) >= anchorS - 47));

    const prevAspect = sw.aspect;
    const diagBusy =
      wantDiag &&
      (isPlayerTpActive
        ? !this.isTrack1ProvisionalTurnClear(anchorS, 'PLAYER')
        : !this.isTrack1OriginDepartureClear(approachExcludeId));

    if (sw.occupiedTimer > 0 || bladesBusy || straightPlatBusy || diagBusy) {
      sw.aspect = 'RED_HORIZONTAL';
    } else {
      sw.aspect = wantDiag ? 'ORANGE_DIAGONAL' : 'GREEN_VERTICAL';
    }

    if (
      playerApproachingOrigin &&
      distPlayerB > 0 &&
      distPlayerB < 180 &&
      (!this.originSwitchNotified || prevAspect !== sw.aspect)
    ) {
      this.originSwitchNotified = true;
      if (sw.aspect === 'ORANGE_DIAGONAL' || (prevAspect !== sw.aspect && sw.aspect === 'RED_HORIZONTAL')) {
        const swAudio = this.getPointSpatialAudio(sw.s, 0, 75);
        if (swAudio.gain > 0.03) audioEngine.playSwitchMotorThrow(swAudio.gain, swAudio.pan);
      }
      if (sw.aspect === 'RED_HORIZONTAL') {
        this.pushToast('Aiguillage origine occupé — arrêt devant la barre rouge.', 'WARNING');
      } else if (sw.aspect === 'ORANGE_DIAGONAL') {
        this.pushToast(
          'Signal aiguillage ORANGE : déviation directe vers voie de départ origine.',
          'INFO'
        );
      } else {
        this.pushToast('Signal aiguillage VERT : arrivée directe puis tiroir origine.', 'INFO');
      }
    }

    if (
      this.tram.activeCab === 'B' &&
      !sw.violationLogged &&
      sw.aspect === 'RED_HORIZONTAL' &&
      distPlayerB < -1.5 &&
      distPlayerB > -12 &&
      this.tram.speedKmh > 3
    ) {
      sw.violationLogged = true;
      this.telemetry.r17Infractions += 1;
      this.pushToast(`Franchissement aiguille origine fermée (${sw.name}) — infraction consignée.`, 'WARNING');
    }
  }

  private updateOrlyDepotSignal() {
    if (!this.orlyDepotSignal || this.isSingleTrack) return;
    if (this.direction === 'SOUTHBOUND') {
      const orlyS = this.routeLengthM;
      const wantsDepot =
        this.pccRegulation.provisionalTerminusS === null &&
        (this.playerRoutedToOrlyDepot ||
          this.tram.terminusPhase === 'TO_DEPOT' ||
          this.aheadTrams.some(
            (a) =>
              a.retiringToOrlyDepot &&
              (a.turnaroundPhase === 'SHUNT_TO_TIROIR' ||
                a.turnaroundPhase === 'IN_TIROIR' ||
                a.turnaroundPhase === 'TO_DEPOT' ||
                a.s >= orlyS - 20)
          ));
      const depotThroatBusy =
        this.aheadTrams.some(
          (a) =>
            a.turnaroundPhase === 'TO_DEPOT' &&
            a.s > orlyS + 158 &&
            a.s - TRAM_LENGTH_M < orlyS + 230
        ) ||
        this.oppositeTrams.some(
          (o) =>
            o.turnaroundPhase === 'FROM_DEPOT' &&
            o.s > orlyS + 160 &&
            o.s <= orlyS + 235
        );
      this.orlyDepotSignal.routedToDepot = wantsDepot;
      this.orlyDepotSignal.aspect =
        wantsDepot && depotThroatBusy
          ? 'CLOSED'
          : wantsDepot
            ? 'TO_DEPOT'
            : 'TO_LINE';
    } else {
      const wantsDepot =
        this.playerRoutedToOrlyDepot ||
        this.tram.terminusPhase === 'TO_DEPOT' ||
        this.oppositeTrams.some(
          (o) =>
            o.retiringToOrlyDepot &&
            (o.turnaroundPhase === 'SHUNT_TO_TIROIR' ||
              o.turnaroundPhase === 'IN_TIROIR' ||
              o.turnaroundPhase === 'TO_DEPOT' ||
              o.s <= 20)
        );
      const depotThroatBusy =
        this.oppositeTrams.some(
          (o) =>
            o.turnaroundPhase === 'TO_DEPOT' &&
            o.s < -210 &&
            o.s + TRAM_LENGTH_M > -285
        ) ||
        this.aheadTrams.some(
          (a) =>
            a.turnaroundPhase === 'FROM_DEPOT' &&
            a.s < -215 &&
            a.s >= -285
        );
      this.orlyDepotSignal.routedToDepot = wantsDepot;
      this.orlyDepotSignal.aspect =
        wantsDepot && depotThroatBusy
          ? 'CLOSED'
          : wantsDepot
            ? 'TO_DEPOT'
            : 'TO_LINE';
    }
  }

  public getSnapshot(): SimulationSnapshot {
    let limitKmh = getSpeedLimitAt(this.speedZones, this.tram.s);
    if (this.workZone && this.tram.s >= this.workZone.startS && this.tram.s <= this.workZone.endS) {
      limitKmh = Math.min(limitKmh, this.workZone.limitKmh);
    }
    if (this.radioIncidentSpeedCapKmh !== null) {
      limitKmh = Math.min(limitKmh, this.radioIncidentSpeedCapKmh);
    }
    if (this.playerPaceMode === 'SLOW') {
      limitKmh = Math.min(limitKmh, 30);
    }

    // Find upcoming speed limit change (including temporary workzone)
    let upcomingSpeedLimit: SimulationSnapshot['upcomingSpeedLimit'] = null;
    if (this.tram.activeCab === 'A') {
      for (const z of this.speedZones) {
        if (z.startS > this.tram.s && z.limitKmh !== limitKmh) {
          const d = z.startS - this.tram.s;
          if (d < 350) {
            upcomingSpeedLimit = { limitKmh: z.limitKmh, distanceM: Math.round(d) };
          }
          break;
        }
      }
      if (this.workZone && this.workZone.startS > this.tram.s) {
        const dw = this.workZone.startS - this.tram.s;
        if (dw < 350 && (!upcomingSpeedLimit || dw < upcomingSpeedLimit.distanceM)) {
          upcomingSpeedLimit = { limitKmh: this.workZone.limitKmh, distanceM: Math.round(dw) };
        }
      }
    } else {
      for (let i = this.speedZones.length - 1; i >= 0; i--) {
        const z = this.speedZones[i];
        if (z.endS < this.tram.s && z.limitKmh !== limitKmh) {
          const d = this.tram.s - z.endS;
          if (d < 350) {
            upcomingSpeedLimit = { limitKmh: z.limitKmh, distanceM: Math.round(d) };
          }
          break;
        }
      }
      if (this.workZone && this.workZone.endS < this.tram.s) {
        const dw = this.tram.s - this.workZone.endS;
        if (dw < 350 && (!upcomingSpeedLimit || dw < upcomingSpeedLimit.distanceM)) {
          upcomingSpeedLimit = { limitKmh: this.workZone.limitKmh, distanceM: Math.round(dw) };
        }
      }
    }

    // Find next intersection ahead (Cab A sens +s, ou Cab B sens -s)
    const activeTerm = this.getActiveTerminusStation();
    const activeTermS = activeTerm.s;
    const playerDivertedToTermDep =
      this.tram.activeCab === 'A' &&
      this.tram.onDepartureTrack &&
      this.tram.s >= activeTermS - 95;
    const playerInTermTiroirShunt =
      this.tram.activeCab === 'B' &&
      this.tram.s >= activeTermS - 65 &&
      (this.tram.terminusPhase === 'SHUNT_TO_DEPARTURE' ||
        this.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM');
    const playerDivertedToOrigDep =
      this.tram.activeCab === 'B' &&
      this.tram.onDepartureTrack &&
      this.tram.s <= 68;
    let nextIx: SimulationSnapshot['nextIntersection'] = null;
    if (this.tram.activeCab === 'A') {
      for (const ix of this.intersections) {
        if (
          playerDivertedToTermDep &&
          (ix.kind === 'STATION_ENTRY' ||
            ix.kind === 'STATION_EXIT' ||
            ix.kind === 'SPACING_SWITCH') &&
          ix.s >= activeTermS - 85 &&
          ix.s <= activeTermS + 25
        ) {
          continue;
        }
        const d = ix.s - this.tram.s;
        if (d >= -4 && d < 420) {
          nextIx = {
            name: ix.name,
            distanceM: Math.max(0, Math.round(d)),
            r17: ix.r17,
            sacDiamond: ix.sacDiamond,
            sacDiamondLit: ix.sacDiamond && ix.sacBlinkPhase < 0.5,
            sacExclamation: ix.sacExclamation,
            phase: ix.phase,
            isLevelCrossing: ix.isLevelCrossing,
            barrierCloseFrac: ix.barrierCloseFrac,
          };
          break;
        }
      }
    } else {
      for (let i = this.intersections.length - 1; i >= 0; i--) {
        const ix = this.intersections[i];
        if (
          playerInTermTiroirShunt &&
          ix.kind === 'STATION_EXIT' &&
          ix.stationId === activeTerm.id
        ) {
          continue;
        }
        if (playerDivertedToOrigDep && ix.kind === 'STATION_EXIT' && ix.s <= 30) {
          continue;
        }
        const d = this.tram.s - ix.s;
        if (d >= -4 && d < 420) {
          const revDiam = ix.sacDiamondRev ?? ix.sacDiamond;
          nextIx = {
            name: ix.name,
            distanceM: Math.max(0, Math.round(d)),
            r17: ix.r17Rev ?? ix.r17,
            sacDiamond: revDiam,
            sacDiamondLit: revDiam && ix.sacBlinkPhase < 0.5,
            sacExclamation: ix.sacExclamationRev ?? ix.sacExclamation,
            phase: ix.phase,
            isLevelCrossing: ix.isLevelCrossing,
            barrierCloseFrac: ix.barrierCloseFrac,
          };
          break;
        }
      }
    }

    // Terminus switch signal (50m avant le début du quai terminus)
    let terminusSwitchSnap: SimulationSnapshot['terminusSwitch'] = null;
    if (this.tram.activeCab === 'A' && this.terminusSwitch) {
      const dSw = this.terminusSwitch.s - this.tram.s;
      if (dSw >= -4 && dSw < 380) {
        terminusSwitchSnap = {
          name: this.terminusSwitch.name,
          distanceM: Math.max(0, Math.round(dSw)),
          aspect: this.terminusSwitch.aspect,
          directToDeparture: this.terminusSwitch.directToDeparture,
        };
      }
    } else if (this.tram.activeCab === 'B' && this.originSwitch) {
      const dSw = this.tram.s - this.originSwitch.s;
      if (dSw >= -4 && dSw < 380) {
        terminusSwitchSnap = {
          name: this.originSwitch.name,
          distanceM: Math.max(0, Math.round(dSw)),
          aspect: this.originSwitch.aspect,
          directToDeparture: this.originSwitch.directToDeparture,
        };
      }
    }

    // Feu d'aiguillage sortie de tiroir (terminus aval & origine, visible dans les deux cabines en tiroir)
    let tiroirSwitchSnap: SimulationSnapshot['tiroirSwitch'] = null;
    if (this.tram.s <= -20) {
      const dOrigTiroir = -102 - this.tram.s;
      if (dOrigTiroir >= -4 && dOrigTiroir < 180) {
        tiroirSwitchSnap = {
          name: 'Aiguille tiroir origine → Voie départ',
          distanceM: Math.max(0, Math.round(dOrigTiroir)),
          open:
            this.isTrack1OriginDepartureClear('PLAYER') &&
            !this.isTrafficInterruptedAt(-55),
        };
      }
    } else if (this.tram.activeCab === 'B' || this.tram.s >= activeTermS + 10) {
      const dTiroir = this.tram.s - (activeTermS + 46);
      if (dTiroir >= -4 && dTiroir < 240) {
        tiroirSwitchSnap = {
          name: 'Aiguille sortie tiroir → Voie départ',
          distanceM: Math.max(0, Math.round(dTiroir)),
          open: this.tram.tiroirShuntOpen,
        };
      }
    }

    let orlyDepotSignalSnap: SimulationSnapshot['orlyDepotSignal'] = null;
    if (this.orlyDepotSignal) {
      if (
        this.direction === 'SOUTHBOUND' &&
        this.tram.activeCab === 'A' &&
        this.pccRegulation.provisionalTerminusS === null &&
        !this.tram.onDepartureTrack
      ) {
        const dDep = this.orlyDepotSignal.s - this.tram.s;
        if (dDep >= -4 && dDep < 260) {
          orlyDepotSignalSnap = {
            ...this.orlyDepotSignal,
            distanceM: Math.max(0, Math.round(dDep)),
          };
        }
      } else if (
        this.direction === 'NORTHBOUND' &&
        this.tram.activeCab === 'B' &&
        !this.tram.onDepartureTrack
      ) {
        const dDep = this.tram.s - this.orlyDepotSignal.s;
        if (dDep >= -4 && dDep < 260) {
          orlyDepotSignalSnap = {
            ...this.orlyDepotSignal,
            distanceM: Math.max(0, Math.round(dDep)),
          };
        }
      }
    }

    const effDecel = Math.max(0.4, this.weather.effectiveMu * GRAVITY * 0.85);
    const estStopM = (this.tram.speedMs * this.tram.speedMs) / (2 * effDecel);

    const rawAtPlatform = this.findPlatformAtTram();
    const atPlatform = rawAtPlatform
      ? {
          ...rawAtPlatform,
          platformSide: this.getPlatformSideForActiveCab(rawAtPlatform),
        }
      : null;
    const platformErr = atPlatform
      ? Math.round((this.tram.s - (this.tram.activeCab === 'B' ? atPlatform.s - 45 : atPlatform.s)) * 10) / 10
      : null;

    const delaySeconds = this.computeCurrentDelaySeconds();

    let aheadTramDistanceM: number | null = null;
    if (this.tram.activeCab === 'A') {
      for (const ahead of this.aheadTrams) {
        if (Math.abs((ahead.lateralX ?? 0) - this.tram.lateralX) < 1.8 && ahead.s > this.tram.s) {
          const gap = Math.max(0, Math.round(ahead.s - TRAM_LENGTH_M - this.tram.s));
          if (aheadTramDistanceM === null || gap < aheadTramDistanceM) {
            aheadTramDistanceM = gap;
          }
        }
      }
    } else {
      for (const opp of this.oppositeTrams) {
        if (Math.abs((opp.lateralX ?? -3.6) - this.tram.lateralX) < 1.8 && opp.s < this.tram.s) {
          const gap = Math.max(0, Math.round(this.tram.s - (opp.s + TRAM_LENGTH_M)));
          if (aheadTramDistanceM === null || gap < aheadTramDistanceM) {
            aheadTramDistanceM = gap;
          }
        }
      }
    }

    const cabPos = this.getCabWorldPositions();
    const targetCab = this.tram.activeCab === 'A' ? 'B' : 'A';
    const targetCabS = targetCab === 'B' ? cabPos.cabBS : cabPos.cabAS;
    const targetCabX = targetCab === 'B' ? cabPos.cabBX : cabPos.cabAX;
    const cabBDistanceM =
      Math.round(Math.hypot(this.walk.s - targetCabS, this.walk.x - targetCabX) * 10) / 10;

    const faultyDoor = this.getFaultyDoorWorldPos();
    const doorManualTarget: SimulationSnapshot['doorManualTarget'] = faultyDoor
      ? {
          doorNumber: faultyDoor.doorNumber,
          side: faultyDoor.side,
          distanceM:
            Math.round(
              Math.hypot(this.walk.s - faultyDoor.s, this.walk.x - faultyDoor.x) * 10
            ) / 10,
          phase: this.tram.doorManualPhase,
        }
      : null;

    // Calcul de la file d'attente de rames IA derrière la rame du joueur (même voie uniquement)
    let behindQueueCount = 0;
    let closestBehindDistanceM: number | null = null;
    if (this.tram.activeCab === 'A') {
      for (const ahead of this.aheadTrams) {
        if (Math.abs((ahead.lateralX ?? 0) - this.tram.lateralX) < 1.8 && ahead.s < cabPos.cabBS) {
          const gap = Math.max(0, Math.round(cabPos.cabBS - ahead.s));
          if (closestBehindDistanceM === null || gap < closestBehindDistanceM) {
            closestBehindDistanceM = gap;
          }
          if (gap < 280) {
            behindQueueCount += 1;
          }
        }
      }
    } else {
      for (const opp of this.oppositeTrams) {
        if (Math.abs((opp.lateralX ?? -3.6) - this.tram.lateralX) < 1.8 && opp.s > cabPos.cabAS) {
          const gap = Math.max(0, Math.round(opp.s - cabPos.cabAS));
          if (closestBehindDistanceM === null || gap < closestBehindDistanceM) {
            closestBehindDistanceM = gap;
          }
          if (gap < 280) {
            behindQueueCount += 1;
          }
        }
      }
    }

    // Station proche pour affichage SIEL en temps réel (uniquement en mode marche à l'extérieur sur le quai)
    let nearbyStationSiel: StationSielInfo | null = null;
    if (this.tram.controlMode === 'WALKING' && !this.walk.insideTram) {
      const refS = this.walk.s;
      let nearbyStation: RouteStation | null = null;
      let minStDist = 110;
      for (const st of this.stations) {
        const d = Math.abs(st.s - refS);
        if (d < minStDist) {
          minStDist = d;
          nearbyStation = st;
        }
      }
      if (nearbyStation) {
        nearbyStationSiel = this.getStationSielInfo(nearbyStation.id);
      }
    }

    const snapshotStations =
      this.tram.activeCab === 'B'
        ? this.stations.map((s, idx) => {
            const retSched = this.returnSchedule[idx];
            return {
              ...s,
              served: this.returnServedIds.has(s.id),
              scheduledArrivalSec: retSched ? retSched.arrivalSec : s.scheduledArrivalSec,
              scheduledDepartureSec: retSched ? retSched.departureSec : s.scheduledDepartureSec,
            };
          })
        : this.stations.map((s) => ({ ...s }));

    const lineCfg = getLineConfig(this.lineId);
    return {
      status: this.status,
      direction: this.direction,
      lineId: this.lineId,
      lineShortCode: lineCfg.shortCode,
      lineColorHex: lineCfg.colorHex,
      lineAccentHex: lineCfg.accentHex,
      rollingStockName: lineCfg.rollingStockName,
      isSingleTrack: this.isSingleTrack,
      structures: this.structures,
      routeLengthM: this.routeLengthM,
      playerRole: this.playerRole,
      sandbox: { ...this.sandbox },
      tram: {
        ...this.tram,
        doorLeftOpenings: [...this.tram.doorLeftOpenings],
        doorRightOpenings: [...this.tram.doorRightOpenings],
        doorLeftStates: [...this.tram.doorLeftStates],
        doorRightStates: [...this.tram.doorRightStates],
        doorLeftRequests: [...this.tram.doorLeftRequests],
        doorRightRequests: [...this.tram.doorRightRequests],
        isolatedLeftDoors: [...this.tram.isolatedLeftDoors],
        isolatedRightDoors: [...this.tram.isolatedRightDoors],
      },
      walk: { ...this.walk },
      interactAction: this.tram.controlMode === 'WALKING' ? this.computeInteractAction() : null,
      cabBDistanceM,
      doorManualTarget,
      canPowerOff: this.canPowerOffNow(),
      canPowerOn: !this.tram.powered && this.tram.controlMode === 'DRIVING',
      canExitSeat:
        this.tram.controlMode === 'DRIVING' &&
        Math.abs(this.tram.speedKmh) < 1.2,
      oppositeTrams: this.oppositeTrams.map((t) => ({ ...t })),
      aheadTrams: this.aheadTrams.map((t) => ({ ...t })),
      aheadTramDistanceM,
      behindQueueCount,
      closestBehindDistanceM,
      nearbyStationSiel,
      activeIncident: this.activeIncident,
      activeRadioIncident: this.activeRadioIncident
        ? {
            ...this.activeRadioIncident,
            options: this.activeRadioIncident.options.map((o) => ({ ...o })),
          }
        : null,
      radioHoldRemainingSec: Math.max(0, Math.ceil(this.radioIncidentHoldTimer)),
      evacuatedEmptyRun: this.evacuatedEmptyRun,
      canCallPcc: this.tram.powered && this.tram.controlMode === 'DRIVING',
      pccMessage: this.pccMessage,
      pccRegulation: {
        ...this.pccRegulation,
        interruptionElements: [...this.pccRegulation.interruptionElements],
        interruptionZoneMinS: this.interruptionZoneMinS,
        interruptionZoneMaxS: this.interruptionZoneMaxS,
        interruptionUpstreamTpId: this.interruptionUpstreamTpId,
        interruptionUpstreamTpName: this.interruptionUpstreamTpId
          ? (this.stationById.get(this.interruptionUpstreamTpId)?.name ?? null)
          : null,
        interruptionDownstreamTpId: this.interruptionDownstreamTpId,
        interruptionDownstreamTpName: this.interruptionDownstreamTpId
          ? (this.stationById.get(this.interruptionDownstreamTpId)?.name ?? null)
          : null,
        closedStationIds: Array.from(this.closedStationIds),
        stationSignalOverrides: Object.fromEntries(this.stationSignalOverrides),
        stationIncidents: Object.fromEntries(this.stationIncidents),
      },
      crossoverSignals: this.getCrossoverSignals(),
      pccDecisionLog: (() => {
        if (this.cachedPccLogLen !== this.pccDecisionLog.length) {
          this.cachedPccLogLen = this.pccDecisionLog.length;
          this.cachedPccLogSnapshot = this.pccDecisionLog.map((d) => ({ ...d }));
        }
        return this.cachedPccLogSnapshot;
      })(),
      playerPaceMode: this.playerPaceMode,
      pendingPlayerPaceMode: this.pendingPlayerPaceMode,
      pendingPlayerPaceApplyAtSimSec: this.pendingPlayerPaceApplyAtSimSec,
      saeivPaceNotice: this.saeivPaceNotice ? { ...this.saeivPaceNotice } : null,
      playerSkipNextStop: this.playerSkipNextStop,
      playerSkipTargetStationName: this.playerSkipTargetStationId
        ? (this.stationById.get(this.playerSkipTargetStationId)?.name ?? null)
        : null,
      playerShortTurnStationId: this.playerShortTurnStationId,
      playerShortTurnStationName: this.playerShortTurnStationId
        ? (this.stationById.get(this.playerShortTurnStationId)?.name ?? null)
        : null,
      endOfService: this.getCurrentServiceMinuteContinuous() >= 1500,
      playerLockedToOrlyDepot: this.playerLockedToOrlyDepot,
      pccAutoRegulationEnabled: this.pccAutoRegulationEnabled,
      t3aTrams: this.t3aTrams.map((t) => ({ ...t })),
      t3aCrossingS: this.t3aCrossingS,
      t3aSignalAspect: this.t3aSignalAspect,
      lineDisruption: this.lineDisruption ? { ...this.lineDisruption } : null,
      visibleIncidents: this.visibleIncidents.map((v) => ({ ...v })),
      realismLevel: this.realismLevel,
      weather: { ...this.weather },
      stations: snapshotStations,
      nextStationIndex: this.nextStationIndex,
      currentSpeedLimitKmh: limitKmh,
      upcomingSpeedLimit,
      nextIntersection: nextIx,
      terminusSwitch: terminusSwitchSnap,
      tiroirSwitch: tiroirSwitchSnap,
      orlyDepotSignal: orlyDepotSignalSnap,
      terminusTiroirSignals: {
        entryAspect: this.getTerminusTiroirEntryAspect(activeTermS, 'PLAYER'),
        branch1ExitOpen: this.isTerminusTiroirBranchExitOpen(
          activeTermS,
          1,
          this.tram.s >= activeTermS - 50 &&
            (this.tram.terminusPhase === 'IN_TIROIR' ||
              this.tram.terminusPhase === 'SHUNT_TO_DEPARTURE')
            ? 'PLAYER'
            : undefined
        ),
        branch2ExitOpen: this.isTerminusTiroirBranchExitOpen(
          activeTermS,
          2,
          this.tram.s >= activeTermS - 50 &&
            (this.tram.terminusPhase === 'IN_TIROIR' ||
              this.tram.terminusPhase === 'SHUNT_TO_DEPARTURE')
            ? 'PLAYER'
            : undefined
        ),
      },
      originTiroirSignals: {
        entryAspect: this.getOriginTiroirEntryAspect('PLAYER'),
        branch1ExitOpen: this.isOriginTiroirBranchExitOpen(
          1,
          this.tram.s <= 75 &&
            (this.tram.terminusPhase === 'IN_TIROIR' ||
              this.tram.terminusPhase === 'SHUNT_TO_DEPARTURE')
            ? 'PLAYER'
            : undefined
        ),
        branch2ExitOpen: this.isOriginTiroirBranchExitOpen(
          2,
          this.tram.s <= 75 &&
            (this.tram.terminusPhase === 'IN_TIROIR' ||
              this.tram.terminusPhase === 'SHUNT_TO_DEPARTURE')
            ? 'PLAYER'
            : undefined
        ),
      },
      estimatedStopDistanceM: Math.round(estStopM),
      atPlatformStation: atPlatform,
      platformAlignmentErrorM: platformErr,
      delaySeconds,
      startMinuteOfDay: this.startMinuteOfDay,
      currentHourDecimal: this.getCurrentHourDecimal(),
      headwayMinutes: this.getHeadwayMinutes(),
      announcement: this.announcement,
      toast: this.toast,
      telemetry: { ...this.telemetry },
      telemetryHistory: this.emptyTelemetryHistory,
      stationMetrics: (() => {
        const nowSec = this.telemetry.simTimeSec;
        if (
          this.cachedMetricsCount !== this.stationMetricsMap.size ||
          Math.abs(nowSec - this.cachedMetricsSimSec) >= 1.5
        ) {
          this.cachedMetricsCount = this.stationMetricsMap.size;
          this.cachedMetricsSimSec = nowSec;
          this.cachedMetricsSnapshot = Array.from(this.stationMetricsMap.values()).sort(
            (a, b) => a.order - b.order
          );
        }
        return this.cachedMetricsSnapshot;
      })(),
      currentGradePerMille:
        Math.round(
          getSmoothGradePerMilleAt(this.segments, this.tram.s) *
            (this.tram.activeCab === 'A' ? 1 : -1) *
            10
        ) / 10,
    };
  }

  public getStationSielInfo(stationId: string): StationSielInfo {
    const sielBucket = Math.floor(this.telemetry.simTimeSec / 2);
    const disruptTag = this.lineDisruption?.active ? (this.lineDisruption.isRecovery ? 2 : 1) : 0;
    const st = this.stationById.get(stationId) ?? this.stations[0];
    const provTermS = this.pccRegulation.provisionalTerminusS;
    const isBeyondProvisional = provTermS !== null && st.s > provTermS + 10;
    const isTrafficInterrupted = this.isTrafficInterruptedAt(st.s);
    const isClosedStation = this.closedStationIds.has(st.id);
    const stationIncidentLabel = this.stationIncidents.get(st.id) ?? null;
    const interruptedZone = isBeyondProvisional || isTrafficInterrupted || isClosedStation;
    const svcMin = this.getCurrentServiceMinuteContinuous();
    const isEndOfServiceTime = svcMin >= 1500;
    const sielKey = `${this.sandbox.fastClockEnabled ? 1 : 0}|${this.sandbox.headwayOverrideMin ?? 'auto'}|${this.playerRole}|${this.pccRegulation.mode}|${this.pccRegulation.provisionalTerminusId ?? ''}|${this.interruptionZoneMinS ?? 'none'}|${this.interruptionZoneMaxS ?? 'none'}|${interruptedZone ? 1 : 0}|${isClosedStation ? 1 : 0}|${stationIncidentLabel ?? ''}|${this.playerShortTurnStationId ?? ''}|${this.playerSkipNextStop ? (this.playerSkipTargetStationId ?? '') : ''}|${this.playerPaceMode}|${this.tram.activeCab}|${this.tram.terminusPhase}|${Math.round(this.tram.returnDepartureSimSec ?? 0)}|${Math.round(this.pccRegulation.holdRemainingSec)}|${disruptTag}|${isEndOfServiceTime ? 1 : 0}|${this.playerLockedToOrlyDepot ? 1 : 0}|${Math.round(this.tram.s / 35)}`;
    const cachedSiel = this.sielCache.get(stationId);
    if (cachedSiel && cachedSiel.bucket === sielBucket && cachedSiel.key === sielKey) {
      return cachedSiel.data;
    }

    const activeTerm = this.getLineTerminusStation();
    const playerTpSt = this.playerShortTurnStationId
      ? (this.stationById.get(this.playerShortTurnStationId) ?? null)
      : null;
    const playerDestLabel = this.getPlayerDestinationInfo().label;
    const dir1Label = this.getCanonicalForwardDest();
    const dir2Label = this.getCanonicalReverseDest();
    const headwayMin = this.getEffectiveHeadwayMinutes();
    const headwaySec = this.getEffectiveHeadwayPhysicalSec();
    const now = this.telemetry.simTimeSec;
    const isPlannedHoldReason = (reason?: string | null) =>
      Boolean(reason && (reason.startsWith('Régulation SAEIV') || reason.startsWith('Régulation PCC')));
    const toClockEtaMin = (etaSec: number, atQuai = false, approaching = false) => {
      if (atQuai || approaching) return 0;
      return etaSec <= 25 ? 1 : Math.max(1, Math.round(etaSec / 60));
    };

    const computeRouteEtaSec = (
      fromS: number,
      toS: number,
      isTrack2: boolean,
      speedMs: number,
      paceScale = 1.0
    ): number => {
      const dist = isTrack2 ? Math.max(0, fromS - toS) : Math.max(0, toS - fromS);
      if (dist <= 0) return 0;
      const schedSec = isTrack2
        ? Math.max(0, this.getOppScheduleElapsedAt(toS) - this.getOppScheduleElapsedAt(fromS))
        : Math.max(0, getScheduledTimeAtPosition(this.stations, toS) - getScheduledTimeAtPosition(this.stations, fromS));
      const kinSpeed = Math.max(5.5, Math.min(11.0, speedMs * 0.5 + 6.5));
      const kinSec = dist / kinSpeed;
      const blend = Math.min(1, dist / 450);
      return (kinSec * (1 - blend) + Math.max(kinSec, schedSec) * blend) * paceScale;
    };

    type RawSielEntry = StationArrivalEntry & {
      _etaSec: number;
      _distM: number;
      _isPlannedHold?: boolean;
      _schedDelaySec?: number;
    };
    const dir1Raw: RawSielEntry[] = [];

    const buildTerminusDepEntry = (
      depSec: number,
      isPlayer: boolean,
      destinationLabel: string,
      tramId: string,
      forceDelayed: boolean
    ): RawSielEntry => {
      const remDepSec = depSec - now;
      const delayed = forceDelayed || isTrafficInterrupted || remDepSec < -40;
      const imminentPhysicalSec = 25;
      const departingImminent = !delayed && remDepSec <= imminentPhysicalSec;
      const etaMinutes =
        delayed || departingImminent ? 0 : Math.max(1, Math.round(remDepSec / 60));
      return {
        etaMinutes,
        isPlayer,
        atPlatform: false,
        approaching: false,
        departingImminent,
        delayed,
        destinationLabel,
        tramId,
        _etaSec: Math.max(0, remDepSec),
        _distM: 0,
        _isPlannedHold: remDepSec > imminentPhysicalSec,
        _schedDelaySec: remDepSec < 0 ? -remDepSec : 0,
      };
    };

    if (this.isSingleTrack) {
      const firstSt = this.stations[0];
      const lastSt = this.stations[this.stations.length - 1];
      const termS = lastSt ? lastSt.s : this.routeLengthM;
      const singleDir1Label = this.getCanonicalStationDest(lastSt);
      const singleDir2Label = this.getCanonicalStationDest(firstSt);
      const tramLen = this.getTramLengthM();
      const halfCycleSec = this.getT14HalfCycleSec();
      const firstDep = firstSt?.scheduledDepartureSec ?? 0;
      const lastArr = lastSt?.scheduledArrivalSec ?? 826;
      const oneWaySec = Math.max(600, lastArr - firstDep);
      const isOriginTerm = st.order === 1;
      const isEndTerm = st.order === this.stations.length;

      const computeT14EtaSec = (
        fromS: number,
        toS: number,
        isTrack2: boolean,
        speedMs: number,
        paceScale = 1.0
      ): number => {
        const dist = isTrack2 ? Math.max(0, fromS - toS) : Math.max(0, toS - fromS);
        if (dist <= 0) return 0;
        const schedSec = isTrack2
          ? Math.max(0, this.getOppScheduleElapsedAt(toS) - this.getOppScheduleElapsedAt(fromS))
          : Math.max(0, getScheduledTimeAtPosition(this.stations, toS) - getScheduledTimeAtPosition(this.stations, fromS));
        const kinSpeed = Math.max(5.5, Math.min(15.0, speedMs * 0.5 + 7.5));
        const kinSec = dist / kinSpeed;
        const blend = Math.min(1, dist / 250);
        return (kinSec * (1 - blend) + (schedSec > 0 ? schedSec : dist / 12.2) * blend) * paceScale;
      };

      const playerPlannedHold = this.pccRegulation.holdUntilNotice
        ? Math.max(0, this.pccRegulation.holdRemainingSec)
        : 0;
      const isPlayerPlannedPcc =
        this.pccRegulation.holdUntilNotice &&
        isPlannedHoldReason(this.pccRegulation.holdReason);
      const parkedExtraSec =
        this.playerRole === 'DRIVER' &&
        this.tram.controlMode === 'WALKING' &&
        !this.sandbox.aiPlayerTramAutopilot &&
        this.tram.speedMs < 0.25 &&
        !isPlayerPlannedPcc
          ? 60
          : 0;
      const playerPaceScale =
        this.playerPaceMode === 'SLOW' ? 1.25 : this.playerPaceMode === 'CATCHUP' ? 0.92 : 1.0;
      const curPlayerDelay = this.computeCurrentDelaySeconds();
      const playerFaultDelayed =
        isTrafficInterrupted ||
        this.radioIncidentHoldTimer > 0 ||
        this.tram.blockedDoorIndex !== null ||
        this.tram.doorManualFixNeeded ||
        this.tram.passengerAlarmActive ||
        this.playerClosedStallSec >= 25 ||
        (this.pccRegulation.holdUntilNotice && !isPlayerPlannedPcc);
      const totalHoldSec =
        playerPlannedHold +
        this.radioIncidentHoldTimer +
        parkedExtraSec;

      const combinedRaw: RawSielEntry[] = [];
      const oppStopS = st.s - tramLen;
      const isCabA = this.tram.activeCab === 'A';

      let curDir: 1 | -1 = isCabA ? 1 : -1;
      let curS = this.tram.s;
      let curSpeed = this.tram.speedMs;
      let curLegDepAnchorSec = isCabA ? this.lastTrack1DepartSimSec : this.lastTrack2DepartSimSec;
      let waitingAtOriginDep = false;
      let waitingAtTermDep = false;

      if (isCabA) {
        if (this.tram.s <= 25 && (this.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM' || this.tram.s <= 12)) {
          waitingAtOriginDep = true;
        } else if (this.tram.s >= termS - 25 && this.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM') {
          curDir = -1;
          curS = termS - tramLen;
          curSpeed = 0;
          waitingAtTermDep = true;
        }
      } else {
        if (
          this.tram.s >= termS - tramLen - 25 &&
          (this.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM' || this.tram.s >= termS - tramLen - 12)
        ) {
          waitingAtTermDep = true;
        } else if (this.tram.s <= 12 && this.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM') {
          curDir = 1;
          curS = 0;
          curSpeed = 0;
          waitingAtOriginDep = true;
        }
      }

      let cursorTimeSec = now;
      if (waitingAtOriginDep) {
        const depOrigSec =
          this.tram.returnDepartureSimSec ??
          (this.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM'
            ? this.computeT14TerminusDepSec('TRACK1_FROM_ORIGIN', 25)
            : now + (this.tram.doorState === 'CLOSED' && this.tram.doorsLocked ? 0 : 12));
        cursorTimeSec = Math.max(now, depOrigSec);
        curLegDepAnchorSec = depOrigSec;
      } else if (waitingAtTermDep) {
        const depTermSec =
          this.tram.returnDepartureSimSec ??
          (this.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM'
            ? this.computeT14TerminusDepSec('TRACK2_FROM_TERMINUS', 25)
            : now + (this.tram.doorState === 'CLOSED' && this.tram.doorsLocked ? 0 : 12));
        cursorTimeSec = Math.max(now, depTermSec);
        curLegDepAnchorSec = depTermSec;
      }

      const clockMult = this.getClockMultiplier();
      for (let leg = 0; leg < 8 && combinedRaw.length < 4; leg++) {
        if (leg > 0 && isEndOfServiceTime) {
          const legSvcMin = svcMin + (Math.max(0, cursorTimeSec - now) * clockMult) / 60;
          if (legSvcMin >= 1515) break;
        }
        const destLabel = curDir === 1 ? singleDir1Label : singleDir2Label;
        if (leg === 0) {
          if (curDir === 1) {
            if (isOriginTerm) {
              if (waitingAtOriginDep || this.tram.s <= 12) {
                const depSec = waitingAtOriginDep
                  ? (this.tram.returnDepartureSimSec ?? cursorTimeSec)
                  : now + (this.tram.doorState === 'CLOSED' && this.tram.doorsLocked ? 0 : 12);
                combinedRaw.push(
                  buildTerminusDepEntry(depSec, true, destLabel, 'PLAYER', playerFaultDelayed)
                );
              }
            } else if (!isEndTerm) {
              const atQuai =
                isCabA &&
                !waitingAtOriginDep &&
                Math.abs(st.s - this.tram.s) <= 8 &&
                Math.abs(this.tram.speedKmh) < 2.2;
              if (curS <= st.s + 3 || atQuai) {
                const dist = Math.max(0, st.s - curS);
                const approaching =
                  !atQuai &&
                  !waitingAtOriginDep &&
                  dist <= 185 &&
                  (this.tram.speedMs > 1.0 || dist <= 45);
                const waitDep = waitingAtOriginDep ? Math.max(0, cursorTimeSec - now) : 0;
                const travelEta = computeT14EtaSec(
                  Math.max(0, curS),
                  st.s,
                  false,
                  curSpeed,
                  playerPaceScale
                );
                const etaSec = waitDep + travelEta + (atQuai ? 0 : totalHoldSec);
                const etaMin = toClockEtaMin(etaSec, atQuai, approaching);
                const delayed =
                  !atQuai &&
                  (playerFaultDelayed ||
                    (curPlayerDelay >= 150 && !isPlayerPlannedPcc) ||
                    (parkedExtraSec > 0 && dist > 35 && !waitingAtOriginDep));
                combinedRaw.push({
                  etaMinutes: etaMin,
                  isPlayer: true,
                  atPlatform: atQuai,
                  approaching,
                  delayed,
                  destinationLabel: destLabel,
                  tramId: 'PLAYER',
                  _etaSec: etaSec,
                  _distM: dist,
                  _isPlannedHold: isPlayerPlannedPcc || waitingAtOriginDep,
                  _schedDelaySec: Math.max(0, curPlayerDelay),
                });
              }
            }
            const waitOrigRem = waitingAtOriginDep ? Math.max(0, cursorTimeSec - now) : 0;
            const toTermTravel =
              curS >= termS - 2
                ? 0
                : computeT14EtaSec(Math.max(0, curS), termS, false, curSpeed, playerPaceScale) +
                  totalHoldSec;
            const arrTermSec = now + waitOrigRem + toTermTravel;
            const rawNextTermSlot = Math.max(
              arrTermSec + 35,
              Math.round((curLegDepAnchorSec + halfCycleSec) / 15) * 15
            );
            const maxTurnWaitTerm = 240;
            const nextDepTermSec = Math.min(rawNextTermSlot, arrTermSec + maxTurnWaitTerm);
            cursorTimeSec = nextDepTermSec;
            curLegDepAnchorSec = nextDepTermSec;
            curDir = -1;
            curS = termS - tramLen;
            curSpeed = 12.5;
          } else {
            if (isEndTerm) {
              if (waitingAtTermDep || this.tram.s >= termS - tramLen - 12) {
                const depSec = waitingAtTermDep
                  ? (this.tram.returnDepartureSimSec ?? cursorTimeSec)
                  : now + (this.tram.doorState === 'CLOSED' && this.tram.doorsLocked ? 0 : 12);
                combinedRaw.push(
                  buildTerminusDepEntry(depSec, true, destLabel, 'PLAYER', playerFaultDelayed)
                );
              }
            } else if (!isOriginTerm) {
              const atQuai =
                !isCabA &&
                !waitingAtTermDep &&
                Math.abs(oppStopS - this.tram.s) <= 8 &&
                Math.abs(this.tram.speedKmh) < 2.2;
              if (curS >= oppStopS - 3 || atQuai) {
                const dist = Math.max(0, curS - oppStopS);
                const approaching =
                  !atQuai &&
                  !waitingAtTermDep &&
                  dist <= 185 &&
                  (this.tram.speedMs > 1.0 || dist <= 45);
                const waitDep = waitingAtTermDep ? Math.max(0, cursorTimeSec - now) : 0;
                const travelEta = computeT14EtaSec(
                  curS,
                  oppStopS,
                  true,
                  curSpeed,
                  playerPaceScale
                );
                const etaSec = waitDep + travelEta + (atQuai ? 0 : totalHoldSec);
                const etaMin = toClockEtaMin(etaSec, atQuai, approaching);
                const delayed =
                  !atQuai &&
                  (playerFaultDelayed ||
                    (curPlayerDelay >= 150 && !isPlayerPlannedPcc) ||
                    (parkedExtraSec > 0 && dist > 35 && !waitingAtTermDep));
                combinedRaw.push({
                  etaMinutes: etaMin,
                  isPlayer: true,
                  atPlatform: atQuai,
                  approaching,
                  delayed,
                  destinationLabel: destLabel,
                  tramId: 'PLAYER',
                  _etaSec: etaSec,
                  _distM: dist,
                  _isPlannedHold: isPlayerPlannedPcc || waitingAtTermDep,
                  _schedDelaySec: Math.max(0, curPlayerDelay),
                });
              }
            }
            const waitTermRem = waitingAtTermDep ? Math.max(0, cursorTimeSec - now) : 0;
            const toOrigTravel =
              curS <= 2
                ? 0
                : computeT14EtaSec(curS, 0, true, curSpeed, playerPaceScale) + totalHoldSec;
            const arrOrigSec = now + waitTermRem + toOrigTravel;
            const rawNextOrigSlot = Math.max(
              arrOrigSec + 35,
              Math.round((curLegDepAnchorSec + halfCycleSec) / 15) * 15
            );
            const maxTurnWaitOrig = 240;
            const nextDepOrigSec = Math.min(rawNextOrigSlot, arrOrigSec + maxTurnWaitOrig);
            cursorTimeSec = nextDepOrigSec;
            curLegDepAnchorSec = nextDepOrigSec;
            curDir = 1;
            curS = 0;
            curSpeed = 12.5;
          }
        } else {
          if (curDir === 1) {
            if (isOriginTerm) {
              combinedRaw.push(
                buildTerminusDepEntry(cursorTimeSec, true, destLabel, 'PLAYER', isTrafficInterrupted)
              );
            } else if (!isEndTerm) {
              const travelToSt = computeT14EtaSec(0, st.s, false, 12.5, 1.0);
              const etaSec = Math.max(0, cursorTimeSec + travelToSt - now);
              combinedRaw.push({
                etaMinutes: toClockEtaMin(etaSec),
                isPlayer: false,
                atPlatform: false,
                approaching: false,
                delayed: isTrafficInterrupted,
                destinationLabel: destLabel,
                tramId: `T14-L${leg}`,
                _etaSec: etaSec,
                _distM: st.s,
                _isPlannedHold: true,
                _schedDelaySec: 0,
              });
            }
            const arrNextTerm = cursorTimeSec + oneWaySec;
            const rawNextDepTerm = Math.max(
              arrNextTerm + 35,
              Math.round((curLegDepAnchorSec + halfCycleSec) / 15) * 15
            );
            const maxTurnNextTerm = 240;
            const nextDepTerm = Math.min(rawNextDepTerm, arrNextTerm + maxTurnNextTerm);
            cursorTimeSec = nextDepTerm;
            curLegDepAnchorSec = nextDepTerm;
            curDir = -1;
          } else {
            if (isEndTerm) {
              combinedRaw.push(
                buildTerminusDepEntry(cursorTimeSec, true, destLabel, 'PLAYER', isTrafficInterrupted)
              );
            } else if (!isOriginTerm) {
              const travelToSt = computeT14EtaSec(termS - tramLen, oppStopS, true, 12.5, 1.0);
              const etaSec = Math.max(0, cursorTimeSec + travelToSt - now);
              combinedRaw.push({
                etaMinutes: toClockEtaMin(etaSec),
                isPlayer: false,
                atPlatform: false,
                approaching: false,
                delayed: isTrafficInterrupted,
                destinationLabel: destLabel,
                tramId: `T14-L${leg}`,
                _etaSec: etaSec,
                _distM: Math.max(0, termS - tramLen - oppStopS),
                _isPlannedHold: true,
                _schedDelaySec: 0,
              });
            }
            const arrNextOrig = cursorTimeSec + oneWaySec;
            const rawNextDepOrig = Math.max(
              arrNextOrig + 35,
              Math.round((curLegDepAnchorSec + halfCycleSec) / 15) * 15
            );
            const maxTurnNextOrig = 240;
            const nextDepOrig = Math.min(rawNextDepOrig, arrNextOrig + maxTurnNextOrig);
            cursorTimeSec = nextDepOrig;
            curLegDepAnchorSec = nextDepOrig;
            curDir = 1;
          }
        }
      }

      const combinedArrivals: StationArrivalEntry[] = combinedRaw
        .slice(0, 4)
        .map(({ _etaSec: _i1, _distM: _i2, _isPlannedHold: _i3, _schedDelaySec: _i4, ...entry }) => entry);

      if (isEndOfServiceTime && combinedArrivals.length > 0 && combinedRaw.length < 4) {
        const nextSvcMin = svcMin + (Math.max(0, cursorTimeSec - now) * clockMult) / 60;
        if (nextSvcMin >= 1515 || combinedArrivals.length === 1) {
          combinedArrivals[combinedArrivals.length - 1] = {
            ...combinedArrivals[combinedArrivals.length - 1],
            isLastTram: true,
          };
        }
      }

      const t14Dir1Arrivals = isEndTerm
        ? []
        : combinedArrivals.filter((e) => e.destinationLabel === singleDir1Label);
      const t14Dir2Arrivals = isOriginTerm
        ? []
        : combinedArrivals.filter((e) => e.destinationLabel === singleDir2Label);
      const t14EndOfService = isEndOfServiceTime && combinedArrivals.length === 0;
      const singleResult: StationSielInfo = {
        stationId: st.id,
        stationName: st.name,
        lineId: this.lineId,
        clockLabel: this.getSielClockLabel(),
        lineDisruptionMessage: isClosedStation
          ? `STATION FERMÉE · TRAMS SANS ARRÊT${stationIncidentLabel ? ` (${stationIncidentLabel})` : ''}`
          : stationIncidentLabel
            ? `${stationIncidentLabel} · Ralentissement possible`
            : this.lineDisruption?.active
              ? this.lineDisruption.message
              : null,
        interruptedZone,
        dir1Label: singleDir1Label,
        dir1Arrivals: t14Dir1Arrivals,
        dir1Stops: this.stations.map((s) => s.name),
        dir1EndOfService: isEndOfServiceTime && t14Dir1Arrivals.length === 0,
        dir2Label: singleDir2Label,
        dir2Arrivals: t14Dir2Arrivals,
        dir2Stops: [...this.stations].reverse().map((s) => s.name),
        dir2EndOfService: isEndOfServiceTime && t14Dir2Arrivals.length === 0,
        combinedArrivals,
        endOfService: t14EndOfService,
        endOfServiceMessage: t14EndOfService
          ? 'FIN DE SERVICE · DERNIER TRAIN PASSÉ'
          : isEndOfServiceTime
            ? 'FIN DE SERVICE · DERNIER TRAIN'
            : null,
      };
      this.sielCache.set(stationId, { bucket: sielBucket, key: sielKey, data: singleResult });
      return singleResult;
    }

    const isOriginDep = st.order === 1;
    if (!isBeyondProvisional) {
      for (const a of this.aheadTrams) {
        if (a.inInterruptedZone) continue;
        const phase = a.turnaroundPhase ?? 'NONE';
        if (phase === 'TO_DEPOT') continue;
        if (!isOriginDep && (phase === 'SHUNT_TO_TIROIR' || phase === 'IN_TIROIR' || phase === 'FROM_DEPOT')) continue;
        if (
          phase === 'AT_ARRIVAL_PLATFORM' &&
          (st.id === activeTerm.id ||
            (a.provisionalShortTurnS != null && Math.abs(st.s - a.provisionalShortTurnS) < 12))
        ) {
          continue;
        }
        if (
          ((a.skipNextStop && a.skipTargetStationId === st.id) || isClosedStation) &&
          !isOriginDep &&
          st.id !== activeTerm.id
        ) {
          continue;
        }
        if (a.provisionalShortTurnS != null && st.s > a.provisionalShortTurnS + 10) continue;

        if (isOriginDep) {
          const isTurningAtOrigin =
            a.s <= 18 &&
            (phase === 'AT_DEPARTURE_PLATFORM' ||
              phase === 'RETURN_READY' ||
              phase === 'SHUNT_TO_DEPARTURE' ||
              phase === 'IN_TIROIR' ||
              phase === 'FROM_DEPOT');
          if (!isTurningAtOrigin && a.s > st.s + 3) continue;
          const depSec =
            a.returnDepartureSimSec ??
            (phase === 'IN_TIROIR' || phase === 'SHUNT_TO_DEPARTURE' || phase === 'FROM_DEPOT'
              ? Math.max(now + 45, this.lastTrack1DepartSimSec + headwaySec)
              : st.scheduledDepartureSec + (a.delayTimer || 0));
          dir1Raw.push(
            buildTerminusDepEntry(
              depSec,
              false,
              a.provisionalShortTurnS != null
                ? a.destinationLabel
                : provTermS !== null
                  ? dir1Label
                  : (a.destinationLabel || dir1Label),
              a.id,
              a.delayTimer > 0 && depSec - now < 15
            )
          );
          continue;
        }

        const atQuai =
          (Math.abs(st.s - a.s) <= 8 || phase === 'AT_DEPARTURE_PLATFORM') &&
          a.s >= st.s - 10 &&
          a.s <= st.s + 10 &&
          a.speedMs < 0.8 &&
          (a.doorState !== 'CLOSED' || a.lastServedStationId === st.id || phase === 'AT_DEPARTURE_PLATFORM');
        if (a.s <= st.s + 3 || atQuai) {
          const dist = Math.max(0, st.s - a.s);
          const approaching =
            !atQuai &&
            dist <= 185 &&
            (a.speedMs > 1.0 || dist <= 45 || phase === 'SHUNT_TO_DEPARTURE');
          const regRem =
            phase === 'AT_DEPARTURE_PLATFORM' && a.returnDepartureSimSec
              ? Math.max(0, a.returnDepartureSimSec - now)
              : 0;
          const dwellRem = Math.max(
            regRem,
            a.plannedHoldSec ?? 0,
            a.doorState !== 'CLOSED' ? Math.max(0, a.dwellTimer) : 0
          );
          const paceScale =
            a.recoveryRegulationMode === 'RECOVER_SLOW' || (a.aiCautionSpeedKmh ?? 99) < 35
              ? 1.25
              : 1.0;
          const travelEta = computeRouteEtaSec(a.s, st.s, false, a.speedMs, paceScale);
          const stallExtra =
            (a.closedStallSec ?? 0) >= 25 && a.delayTimer <= 0 ? 60 : 0;
          const etaSec = travelEta + dwellRem + (a.delayTimer || 0) + stallExtra;
          const etaMin = toClockEtaMin(etaSec, atQuai, approaching);
          const hasPlannedHold =
            (a.plannedHoldSec ?? 0) > 1 ||
            regRem > 2 ||
            isPlannedHoldReason(a.delayedReason);
          const realIncidentReason =
            Boolean(a.delayedReason) && !isPlannedHoldReason(a.delayedReason);
          const unexpectedStall =
            (a.closedStallSec ?? 0) >= 25 && !hasPlannedHold && phase === 'NONE' && dist > 35;
          const delayed =
            !atQuai &&
            (a.delayTimer > 0 ||
              realIncidentReason ||
              isTrafficInterrupted ||
              unexpectedStall);
          const schedDelay = Math.max(
            a.scheduleDelaySec ?? 0,
            now + a.scheduleLeadSec - getScheduledTimeAtPosition(this.stations, a.s)
          );
          dir1Raw.push({
            etaMinutes: etaMin,
            isPlayer: false,
            atPlatform: atQuai,
            approaching,
            delayed,
            destinationLabel:
              a.provisionalShortTurnS != null
                ? a.destinationLabel
                : provTermS !== null
                  ? dir1Label
                  : (a.destinationLabel || dir1Label),
            tramId: a.id,
            _etaSec: etaSec,
            _distM: dist,
            _isPlannedHold: hasPlannedHold,
            _schedDelaySec: Math.max(0, schedDelay),
          });
        }
      }

      const isLocalDownstreamTp =
        this.interruptionDownstreamTpId !== null && st.id === this.interruptionDownstreamTpId;
      if (isOriginDep || isLocalDownstreamTp) {
        // Inclut aussi les rames Voie 2 en approche / retournement au terminus d'origine ou terminus provisoire aval
        let cursorDir1Slot = this.lastTrack1DepartSimSec;
        for (const e of dir1Raw) {
          cursorDir1Slot = Math.max(cursorDir1Slot, now + e._etaSec);
        }
        const turningOpps = this.oppositeTrams
          .filter((opp) => {
            if (opp.retiringToOrlyDepot) return false;
            const oppPhase = opp.turnaroundPhase ?? 'NONE';
            if (oppPhase === 'TO_DEPOT') return false;
            if (isLocalDownstreamTp) {
              const matchesLocalTp =
                opp.provisionalShortTurnS != null &&
                Math.abs(opp.provisionalShortTurnS - st.s) < 15;
              if (!matchesLocalTp) return false;
              return (
                (opp.s <= st.s + 60 &&
                  (oppPhase === 'AT_ARRIVAL_PLATFORM' ||
                    oppPhase === 'SHUNT_TO_TIROIR' ||
                    oppPhase === 'IN_TIROIR' ||
                    oppPhase === 'SHUNT_TO_DEPARTURE' ||
                    oppPhase === 'AT_DEPARTURE_PLATFORM')) ||
                oppPhase === 'NONE'
              );
            }
            if (opp.provisionalShortTurnS != null && opp.provisionalShortTurnS > 10) return false;
            return (
              (opp.s <= 45 &&
                (oppPhase === 'AT_ARRIVAL_PLATFORM' ||
                  oppPhase === 'SHUNT_TO_TIROIR' ||
                  oppPhase === 'IN_TIROIR')) ||
              oppPhase === 'NONE'
            );
          })
          .sort((x, y) => x.s - y.s)
          .slice(0, 3);
        for (const opp of turningOpps) {
          const oppPhase = opp.turnaroundPhase ?? 'NONE';
          const targetArrS = isLocalDownstreamTp ? st.s : 0;
          const estTurnArrivalSec =
            oppPhase === 'NONE' ? computeRouteEtaSec(opp.s, targetArrS, true, opp.speedMs) : 0;
          const estReadySec =
            now +
            estTurnArrivalSec +
            (oppPhase === 'IN_TIROIR'
              ? (opp.turnaroundTimer ?? 15) + 22
              : opp.useDiagonalTurnout
                ? 20
                : 52);
          const depSec =
            opp.returnDepartureSimSec ?? Math.max(estReadySec, cursorDir1Slot + headwaySec);
          cursorDir1Slot = Math.max(cursorDir1Slot, depSec);
          dir1Raw.push(
            buildTerminusDepEntry(
              depSec,
              false,
              dir1Label,
              opp.id,
              false
            )
          );
        }
      }

      const playerBeyondTpDir1 =
        this.tram.activeCab === 'A' && playerTpSt !== null && st.s > playerTpSt.s + 10;
      const playerSkipsDir1 =
        ((this.playerSkipNextStop && this.playerSkipTargetStationId === st.id) ||
          isClosedStation) &&
        !isOriginDep &&
        st.id !== playerTpSt?.id &&
        st.id !== activeTerm.id;
      const playerAtQuai1 =
        this.tram.activeCab === 'A' &&
        Math.abs(st.s - this.tram.s) <= 8 &&
        Math.abs(this.tram.speedKmh) < 2.2;
      const playerOutOfServiceOrly =
        this.playerLockedToOrlyDepot &&
        (this.direction === 'NORTHBOUND' ||
          this.tram.terminusPhase === 'TO_DEPOT' ||
          this.tram.terminusPhase === 'IN_TIROIR' ||
          this.tram.terminusPhase === 'SHUNT_TO_TIROIR');
      if (
        !playerBeyondTpDir1 &&
        !playerSkipsDir1 &&
        !playerOutOfServiceOrly &&
        this.tram.activeCab === 'A' &&
        (this.tram.s <= st.s + 3 || playerAtQuai1) &&
        !this.evacuatedEmptyRun
      ) {
        if (isOriginDep) {
          const depSec = this.tram.returnDepartureSimSec ?? st.scheduledDepartureSec;
          dir1Raw.push(
            buildTerminusDepEntry(
              depSec,
              true,
              playerDestLabel,
              'PLAYER',
              this.tram.blockedDoorIndex !== null ||
                this.tram.doorManualFixNeeded ||
                this.tram.passengerAlarmActive
            )
          );
        } else {
          const dist = Math.max(0, st.s - this.tram.s);
          const approaching =
            !playerAtQuai1 && dist <= 185 && (this.tram.speedMs > 1.0 || dist <= 45);
          const playerPlannedHold = this.pccRegulation.holdUntilNotice
            ? Math.max(0, this.pccRegulation.holdRemainingSec)
            : 0;
          const isPlayerPlannedPcc =
            this.pccRegulation.holdUntilNotice &&
            isPlannedHoldReason(this.pccRegulation.holdReason);
          const parkedExtraSec =
            this.playerRole === 'DRIVER' &&
            this.tram.controlMode === 'WALKING' &&
            !this.sandbox.aiPlayerTramAutopilot &&
            this.tram.speedMs < 0.25 &&
            !playerAtQuai1 &&
            !isPlayerPlannedPcc
              ? 60
              : 0;
          const playerPaceScale =
            this.playerPaceMode === 'SLOW' ? 1.25 : this.playerPaceMode === 'CATCHUP' ? 0.92 : 1.0;
          const travelEta = computeRouteEtaSec(
            this.tram.s,
            st.s,
            false,
            this.tram.speedMs,
            playerPaceScale
          );
          const etaSec =
            travelEta +
            playerPlannedHold +
            this.radioIncidentHoldTimer +
            parkedExtraSec;
          const etaMin = toClockEtaMin(etaSec, playerAtQuai1, approaching);
          const curPlayerDelay = this.computeCurrentDelaySeconds();
          const delayed =
            !playerAtQuai1 &&
            (isTrafficInterrupted ||
              this.radioIncidentHoldTimer > 0 ||
              this.tram.blockedDoorIndex !== null ||
              this.tram.doorManualFixNeeded ||
              this.tram.passengerAlarmActive ||
              this.playerClosedStallSec >= 25 ||
              (this.pccRegulation.holdUntilNotice && !isPlayerPlannedPcc) ||
              (curPlayerDelay >= 150 && !isPlayerPlannedPcc) ||
              (this.playerRole === 'DRIVER' &&
                this.tram.controlMode === 'WALKING' &&
                !this.sandbox.aiPlayerTramAutopilot &&
                this.tram.speedMs < 0.25 &&
                dist > 35));
          dir1Raw.push({
            etaMinutes: etaMin,
            isPlayer: true,
            atPlatform: playerAtQuai1,
            approaching,
            delayed,
            destinationLabel: playerDestLabel,
            tramId: 'PLAYER',
            _etaSec: etaSec,
            _distM: dist,
            _isPlannedHold: isPlayerPlannedPcc,
            _schedDelaySec: Math.max(0, curPlayerDelay),
          });
        }
      }
    }

    dir1Raw.sort((a, b) => {
      if (Boolean(a.departingImminent) !== Boolean(b.departingImminent))
        return a.departingImminent ? -1 : 1;
      if (a.atPlatform !== b.atPlatform) return a.atPlatform ? -1 : 1;
      if (Boolean(a.approaching) !== Boolean(b.approaching)) return a.approaching ? -1 : 1;
      return a._etaSec - b._etaSec || (a.isPlayer ? -1 : 1);
    });
    const sinceLastTrack1 = Math.max(0, now - st.lastServedSimSec);
    const dir1ArrivalsRaw = dir1Raw.slice(0, 2);
    if (!isBeyondProvisional && dir1ArrivalsRaw.length > 0) {
      const first = dir1ArrivalsRaw[0];
      if (
        !first.atPlatform &&
        !first.departingImminent &&
        !first._isPlannedHold &&
        (first._schedDelaySec ?? 0) >= 120 &&
        (isOriginDep
          ? now - this.lastTrack1DepartSimSec > headwaySec + 75
          : first._distM > 180 && sinceLastTrack1 + first._etaSec > headwaySec + 90)
      ) {
        first.delayed = true;
      }
      if (dir1ArrivalsRaw.length > 1) {
        const second = dir1ArrivalsRaw[1];
        if (
          !second.atPlatform &&
          !second.departingImminent &&
          !second._isPlannedHold &&
          (second._schedDelaySec ?? 0) >= 120 &&
          second._etaSec - first._etaSec > headwaySec + 90
        ) {
          second.delayed = true;
        }
      }
    }
    const dir1Arrivals: StationArrivalEntry[] = dir1ArrivalsRaw.map(
      ({ _etaSec: _ignoredEta, _distM: _ignoredDist, _isPlannedHold: _p1, _schedDelaySec: _d1, ...entry }) => entry
    );
    if (isEndOfServiceTime && dir1Arrivals.length > 0 && dir1Raw.length === dir1Arrivals.length) {
      const noUpstreamOppFeedingDir1 =
        this.direction === 'NORTHBOUND'
          ? true
          : !this.oppositeTrams.some(
              (o) =>
                !o.retiringToOrlyDepot &&
                (o.turnaroundPhase ?? 'NONE') !== 'TO_DEPOT' &&
                o.s <= st.s + 120
            );
      if (noUpstreamOppFeedingDir1) {
        dir1Arrivals[dir1Arrivals.length - 1] = {
          ...dir1Arrivals[dir1Arrivals.length - 1],
          isLastTram: true,
        };
      }
    }
    if (!isEndOfServiceTime) {
      while (dir1Arrivals.length < 2) {
        const prevEta = dir1Arrivals.length > 0 ? dir1Arrivals[dir1Arrivals.length - 1].etaMinutes : 0;
        const holeOverHeadway =
          !isBeyondProvisional &&
          dir1Arrivals.length === 0 &&
          (isOriginDep
            ? now - this.lastTrack1DepartSimSec > headwaySec + 60
            : sinceLastTrack1 > headwaySec + 60);
        dir1Arrivals.push({
          etaMinutes: isBeyondProvisional ? 0 : Math.max(1, prevEta + headwayMin),
          isPlayer: false,
          atPlatform: false,
          approaching: false,
          delayed: isTrafficInterrupted || isBeyondProvisional || holeOverHeadway,
          destinationLabel: dir1Label,
        });
      }
    }

    const dir2Raw: RawSielEntry[] = [];
    const oppStopS = st.s - 45;
    const isTermDepPlatform = st.id === activeTerm.id;
    if (!isBeyondProvisional) {
      for (const opp of this.oppositeTrams) {
        if (opp.inInterruptedZone) continue;
        const phase = opp.turnaroundPhase ?? 'NONE';
        if (phase === 'TO_DEPOT') continue;
        if (!isTermDepPlatform && (phase === 'SHUNT_TO_TIROIR' || phase === 'IN_TIROIR' || phase === 'FROM_DEPOT')) {
          continue;
        }
        if (
          phase === 'AT_ARRIVAL_PLATFORM' &&
          (st.order === 1 ||
            (opp.provisionalShortTurnS != null && Math.abs(st.s - opp.provisionalShortTurnS) < 12))
        ) {
          continue;
        }
        if (
          ((opp.skipNextStop && opp.skipTargetStationId === st.id) || isClosedStation) &&
          !isTermDepPlatform &&
          !isOriginDep
        ) {
          continue;
        }
        if (opp.provisionalShortTurnS != null && st.s < opp.provisionalShortTurnS - 10) continue;

        if (isTermDepPlatform) {
          const isTurningAtTerm =
            opp.s >= activeTerm.s - 58 &&
            (phase === 'AT_DEPARTURE_PLATFORM' ||
              phase === 'RETURN_READY' ||
              phase === 'SHUNT_TO_DEPARTURE' ||
              phase === 'IN_TIROIR' ||
              phase === 'FROM_DEPOT');
          if (!isTurningAtTerm && opp.s < oppStopS - 3) continue;
          const depSec =
            opp.returnDepartureSimSec ??
            Math.max(
              now + (phase === 'AT_DEPARTURE_PLATFORM' ? 25 : 48),
              this.lastTrack2DepartSimSec + headwaySec
            );
          dir2Raw.push(
            buildTerminusDepEntry(
              depSec,
              false,
              opp.destinationLabel || dir2Label,
              opp.id,
              (opp.delayTimer ?? 0) > 0 && depSec - now < 15
            )
          );
          continue;
        }

        const atQuai =
          (Math.abs(opp.s - oppStopS) <= 8 || phase === 'AT_DEPARTURE_PLATFORM') &&
          opp.s >= oppStopS - 10 &&
          opp.s <= oppStopS + 10 &&
          opp.speedMs < 0.8 &&
          (opp.doorState !== 'CLOSED' || opp.lastServedStationId === st.id || phase === 'AT_DEPARTURE_PLATFORM');
        if (opp.s >= oppStopS - 3 || atQuai) {
          const dist = Math.max(0, opp.s - oppStopS);
          const approaching =
            !atQuai &&
            dist <= 185 &&
            (opp.speedMs > 1.0 || dist <= 45 || phase === 'SHUNT_TO_DEPARTURE');
          const regRem =
            phase === 'AT_DEPARTURE_PLATFORM' && opp.returnDepartureSimSec
              ? Math.max(0, opp.returnDepartureSimSec - now)
              : 0;
          const dwellRem = Math.max(
            regRem,
            opp.plannedHoldSec ?? 0,
            opp.doorState !== 'CLOSED' ? Math.max(0, opp.dwellTimer) : 0
          );
          const paceScale =
            opp.recoveryRegulationMode === 'RECOVER_SLOW' || (opp.aiCautionSpeedKmh ?? 99) < 35
              ? 1.25
              : 1.0;
          const travelEta = computeRouteEtaSec(opp.s, oppStopS, true, opp.speedMs, paceScale);
          const stallExtra =
            (opp.closedStallSec ?? 0) >= 25 && (opp.delayTimer ?? 0) <= 0 ? 60 : 0;
          const etaSec = travelEta + dwellRem + (opp.delayTimer ?? 0) + stallExtra;
          const etaMin = toClockEtaMin(etaSec, atQuai, approaching);
          const hasPlannedHold =
            (opp.plannedHoldSec ?? 0) > 1 ||
            regRem > 2 ||
            isPlannedHoldReason(opp.delayedReason);
          const realIncidentReason =
            Boolean(opp.delayedReason) && !isPlannedHoldReason(opp.delayedReason);
          const unexpectedStall =
            (opp.closedStallSec ?? 0) >= 25 && !hasPlannedHold && phase === 'NONE' && dist > 35;
          const delayed =
            !atQuai &&
            ((opp.delayTimer ?? 0) > 0 ||
              realIncidentReason ||
              isTrafficInterrupted ||
              unexpectedStall);
          const schedDelay = Math.max(
            opp.scheduleDelaySec ?? 0,
            now + (opp.scheduleLeadSec ?? 0) - this.getOppScheduleElapsedAt(opp.s)
          );
          dir2Raw.push({
            etaMinutes: etaMin,
            isPlayer: false,
            atPlatform: atQuai,
            approaching,
            delayed,
            destinationLabel: opp.destinationLabel || dir2Label,
            tramId: opp.id,
            _etaSec: etaSec,
            _distM: dist,
            _isPlannedHold: hasPlannedHold,
            _schedDelaySec: Math.max(0, schedDelay),
          });
        }
      }

      const isLocalUpstreamTp =
        this.interruptionUpstreamTpId !== null && st.id === this.interruptionUpstreamTpId;
      if (isTermDepPlatform || isLocalUpstreamTp) {
        // Inclut aussi les rames Voie 1 en train d'arriver ou de retourner au terminus (ou terminus provisoire amont)
        let cursorDir2Slot = this.lastTrack2DepartSimSec;
        for (const e of dir2Raw) {
          cursorDir2Slot = Math.max(cursorDir2Slot, now + e._etaSec);
        }
        const turningAheads = this.aheadTrams
          .filter((a) => {
            if (a.retiringToOrlyDepot) return false;
            const targetTpS = isLocalUpstreamTp ? st.s : activeTerm.s;
            if (isLocalUpstreamTp) {
              if (
                a.provisionalShortTurnS == null ||
                Math.abs(a.provisionalShortTurnS - targetTpS) > 15
              ) {
                return false;
              }
            } else if (
              a.provisionalShortTurnS != null &&
              Math.abs(a.provisionalShortTurnS - activeTerm.s) > 15
            ) {
              return false;
            }
            const aPhase = a.turnaroundPhase ?? 'NONE';
            if (aPhase === 'TO_DEPOT') return false;
            const isTurningHere =
              aPhase === 'AT_ARRIVAL_PLATFORM' ||
              aPhase === 'SHUNT_TO_TIROIR' ||
              aPhase === 'IN_TIROIR' ||
              aPhase === 'SHUNT_TO_DEPARTURE' ||
              aPhase === 'AT_DEPARTURE_PLATFORM';
            const isApproaching = aPhase === 'NONE' && a.s <= targetTpS + 5;
            return isTurningHere || isApproaching;
          })
          .sort((x, y) => y.s - x.s)
          .slice(0, 3);
        for (const a of turningAheads) {
          const aPhase = a.turnaroundPhase ?? 'NONE';
          const targetTpS = isLocalUpstreamTp ? st.s : activeTerm.s;
          const estTurnArrivalSec =
            aPhase === 'NONE' ? computeRouteEtaSec(a.s, targetTpS, false, a.speedMs) : 0;
          const estReadySec =
            now +
            estTurnArrivalSec +
            (aPhase === 'IN_TIROIR'
              ? (a.turnaroundTimer ?? 15) + 22
              : a.useDiagonalTurnout
                ? 20
                : 52);
          const depSec =
            a.returnDepartureSimSec ?? Math.max(estReadySec, cursorDir2Slot + headwaySec);
          cursorDir2Slot = Math.max(cursorDir2Slot, depSec);
          dir2Raw.push(
            buildTerminusDepEntry(
              depSec,
              false,
              dir2Label,
              a.id,
              a.delayTimer > 0 && depSec - now < 15
            )
          );
        }
      }

      const playerBeyondTpDir2 =
        this.tram.activeCab === 'B' && playerTpSt !== null && st.s < playerTpSt.s - 10;
      const playerSkipsDir2 =
        ((this.playerSkipNextStop && this.playerSkipTargetStationId === st.id) ||
          isClosedStation) &&
        st.order > 1 &&
        st.id !== playerTpSt?.id;
      const playerLockedOutOfDir2 =
        this.playerLockedToOrlyDepot &&
        (this.direction === 'SOUTHBOUND' ||
          this.tram.terminusPhase === 'TO_DEPOT' ||
          this.tram.terminusPhase === 'IN_TIROIR' ||
          this.tram.terminusPhase === 'SHUNT_TO_TIROIR');
      const playerAtTermDep =
        !playerLockedOutOfDir2 &&
        ((isTermDepPlatform &&
          (this.tram.activeCab === 'B' || this.tram.s >= activeTerm.s - 55) &&
          (this.tram.s >= oppStopS - 12 || this.tram.activeCab === 'A')) ||
          (playerTpSt !== null &&
            st.id === playerTpSt.id &&
            this.tram.activeCab === 'A' &&
            (this.tram.terminusPhase === 'AT_ARRIVAL_PLATFORM' ||
              this.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM'))) &&
        !this.evacuatedEmptyRun;
      if (playerAtTermDep) {
        const depSec =
          this.tram.returnDepartureSimSec ??
          (this.tram.departureCountdownSec !== null
            ? now + this.tram.departureCountdownSec
            : Math.max(now + 45, this.lastTrack2DepartSimSec + headwaySec));
        dir2Raw.push(
          buildTerminusDepEntry(
            depSec,
            true,
            this.tram.activeCab === 'B' ? playerDestLabel : dir2Label,
            'PLAYER',
            this.tram.blockedDoorIndex !== null ||
              this.tram.doorManualFixNeeded ||
              this.tram.passengerAlarmActive
          )
        );
      } else if (!playerLockedOutOfDir2) {
        const playerAtQuai2 =
          this.tram.activeCab === 'B' &&
          Math.abs(this.tram.s - oppStopS) <= 8 &&
          Math.abs(this.tram.speedKmh) < 2.2;
        if (
          !playerBeyondTpDir2 &&
          !playerSkipsDir2 &&
          this.tram.activeCab === 'B' &&
          (this.tram.s >= oppStopS - 3 || playerAtQuai2) &&
          !this.evacuatedEmptyRun
        ) {
          const dist = Math.max(0, this.tram.s - oppStopS);
          const approaching =
            !playerAtQuai2 && dist <= 185 && (this.tram.speedMs > 1.0 || dist <= 45);
          const playerPlannedHold = this.pccRegulation.holdUntilNotice
            ? Math.max(0, this.pccRegulation.holdRemainingSec)
            : 0;
          const isPlayerPlannedPcc =
            this.pccRegulation.holdUntilNotice &&
            isPlannedHoldReason(this.pccRegulation.holdReason);
          const playerPaceScale =
            this.playerPaceMode === 'SLOW' ? 1.25 : this.playerPaceMode === 'CATCHUP' ? 0.92 : 1.0;
          const travelEta = computeRouteEtaSec(
            this.tram.s,
            oppStopS,
            true,
            this.tram.speedMs,
            playerPaceScale
          );
          const etaSec = travelEta + playerPlannedHold + this.radioIncidentHoldTimer;
          const etaMin = toClockEtaMin(etaSec, playerAtQuai2, approaching);
          const curPlayerDelay = this.computeCurrentDelaySeconds();
          const delayed =
            !playerAtQuai2 &&
            (isTrafficInterrupted ||
              this.radioIncidentHoldTimer > 0 ||
              this.playerClosedStallSec >= 25 ||
              (this.pccRegulation.holdUntilNotice && !isPlayerPlannedPcc) ||
              (curPlayerDelay >= 150 && !isPlayerPlannedPcc));
          dir2Raw.push({
            etaMinutes: etaMin,
            isPlayer: true,
            atPlatform: playerAtQuai2,
            approaching,
            delayed,
            destinationLabel: playerDestLabel,
            tramId: 'PLAYER',
            _etaSec: etaSec,
            _distM: dist,
            _isPlannedHold: isPlayerPlannedPcc,
            _schedDelaySec: Math.max(0, curPlayerDelay),
          });
        }
      }
    }

    dir2Raw.sort((a, b) => {
      if (Boolean(a.departingImminent) !== Boolean(b.departingImminent))
        return a.departingImminent ? -1 : 1;
      if (a.atPlatform !== b.atPlatform) return a.atPlatform ? -1 : 1;
      if (Boolean(a.approaching) !== Boolean(b.approaching)) return a.approaching ? -1 : 1;
      return a._etaSec - b._etaSec || (a.isPlayer ? -1 : 1);
    });
    const sinceLastTrack2 = Math.max(0, now - (st.lastServedOppSimSec ?? now - 60));
    const dir2ArrivalsRaw = dir2Raw.slice(0, 2);
    if (!isBeyondProvisional && dir2ArrivalsRaw.length > 0) {
      const first = dir2ArrivalsRaw[0];
      if (
        !first.atPlatform &&
        !first.departingImminent &&
        !first._isPlannedHold &&
        (first._schedDelaySec ?? 0) >= 120 &&
        (isTermDepPlatform
          ? now - this.lastTrack2DepartSimSec > headwaySec + 75
          : first._distM > 180 && sinceLastTrack2 + first._etaSec > headwaySec + 90)
      ) {
        first.delayed = true;
      }
      if (dir2ArrivalsRaw.length > 1) {
        const second = dir2ArrivalsRaw[1];
        if (
          !second.atPlatform &&
          !second.departingImminent &&
          !second._isPlannedHold &&
          (second._schedDelaySec ?? 0) >= 120 &&
          second._etaSec - first._etaSec > headwaySec + 90
        ) {
          second.delayed = true;
        }
      }
    }
    const dir2Arrivals: StationArrivalEntry[] = dir2ArrivalsRaw.map(
      ({ _etaSec: _ignoredEta, _distM: _ignoredDist, _isPlannedHold: _p2, _schedDelaySec: _d2, ...entry }) => entry
    );
    if (isEndOfServiceTime && dir2Arrivals.length > 0 && dir2Raw.length === dir2Arrivals.length) {
      const noUpstreamAheadFeedingDir2 =
        this.direction === 'SOUTHBOUND'
          ? true
          : !this.aheadTrams.some(
              (a) =>
                !a.retiringToOrlyDepot &&
                (a.turnaroundPhase ?? 'NONE') !== 'TO_DEPOT' &&
                a.s >= st.s - 120
            );
      if (noUpstreamAheadFeedingDir2) {
        dir2Arrivals[dir2Arrivals.length - 1] = {
          ...dir2Arrivals[dir2Arrivals.length - 1],
          isLastTram: true,
        };
      }
    }
    if (!isEndOfServiceTime) {
      while (dir2Arrivals.length < 2) {
        const prevEta = dir2Arrivals.length > 0 ? dir2Arrivals[dir2Arrivals.length - 1].etaMinutes : 0;
        const holeOverHeadway =
          !isBeyondProvisional &&
          dir2Arrivals.length === 0 &&
          (isTermDepPlatform
            ? now - this.lastTrack2DepartSimSec > headwaySec + 60
            : sinceLastTrack2 > headwaySec + 60);
        dir2Arrivals.push({
          etaMinutes: isBeyondProvisional ? 0 : Math.max(1, prevEta + headwayMin),
          isPlayer: false,
          atPlatform: false,
          approaching: false,
          delayed: isTrafficInterrupted || isBeyondProvisional || holeOverHeadway,
          destinationLabel: dir2Label,
        });
      }
    }

    const dir1EndOfService = isEndOfServiceTime && dir1Arrivals.length === 0;
    const dir2EndOfService = isEndOfServiceTime && dir2Arrivals.length === 0;
    const sielEndOfService = dir1EndOfService && dir2EndOfService;
    const endOfServiceMessage =
      dir1EndOfService || dir2EndOfService
        ? 'FIN DE SERVICE · DERNIER TRAM PASSÉ'
        : isEndOfServiceTime
          ? 'DERNIER TRAM · FIN DE SERVICE'
          : null;

    const sielResult: StationSielInfo = {
      stationId: st.id,
      stationName: st.name,
      lineId: this.lineId,
      clockLabel: this.getSielClockLabel(),
      lineDisruptionMessage: isClosedStation
        ? `STATION FERMÉE · PAS D'ARRÊT${stationIncidentLabel ? ` (${stationIncidentLabel})` : ''}`
        : stationIncidentLabel
          ? `${stationIncidentLabel} · Régulation en cours`
          : this.lineDisruption?.active
            ? this.lineDisruption.message
            : null,
      interruptedZone,
      dir1Label,
      dir1Arrivals,
      dir1Stops: this.stations.map((s) => s.name),
      dir1EndOfService,
      dir2Label,
      dir2Arrivals,
      dir2Stops: [...this.stations].reverse().map((s) => s.name),
      dir2EndOfService,
      endOfService: sielEndOfService,
      endOfServiceMessage,
    };
    this.sielCache.set(stationId, { bucket: sielBucket, key: sielKey, data: sielResult });
    return sielResult;
  }

  public togglePccAutoRegulation(enabled?: boolean) {
    this.pccAutoRegulationEnabled = enabled !== undefined ? enabled : !this.pccAutoRegulationEnabled;
    this.logPccDecision(
      'MANUAL',
      this.pccAutoRegulationEnabled ? 'Régulation auto PCC activée' : 'Régulation auto PCC suspendue',
      this.pccAutoRegulationEnabled
        ? 'Lissage dynamique et reprise automatique réactivés.'
        : 'Pilotage manuel exclusif depuis le pupitre PCC.'
    );
    this.pushToast(
      this.pccAutoRegulationEnabled
        ? 'Régulation automatique PCC réactivée.'
        : 'Régulation automatique PCC mise en pause.',
      'INFO'
    );
  }

  private preparePlayerTramForAutopilot() {
    this.tram.powered = true;
    this.tram.headlights = true;
    this.tram.throttleCommand = 0;
    this.tram.notch = 0;
    this.tram.doorManualFixNeeded = false;
    this.tram.doorManualPhase = 'NONE';
    this.tram.blockedDoorIndex = null;
    this.tram.blockedDoorSide = null;
    this.tram.doorForceCloseNeeded = false;
    this.tram.forceCloseAttempts = 0;
    this.tram.passengerAlarmActive = false;
    this.tram.isEmergencyBrake = false;
    this.tram.emergencyReason = null;
    this.radioIncidentHoldTimer = 0;
    this.radioIncidentHoldReason = null;
    this.pccRegulation.holdUntilNotice = false;
    this.pccRegulation.holdReason = null;
    this.pccRegulation.holdRemainingSec = 0;
    this.pendingLockOnClose = false;
    this.playerClosedStallSec = 0;
    this.aiAutopilotFaultWaitSec = 0;
    this.resetVacma(false);

    if (this.tram.doorState === 'CLOSED' && !this.tram.doorsLocked) {
      this.tram.doorsLocked = true;
      this.tram.authorizedSide = null;
    }

    const isCabA = this.tram.activeCab === 'A';
    const activeTermSt = this.getActiveTerminusStation();
    const origSt = this.stations[0];
    const personalTpSt = this.playerShortTurnStationId
      ? this.stationById.get(this.playerShortTurnStationId) ?? null
      : null;
    const atPlat = this.findPlatformAtTram();

    if (!atPlat) {
      this.activeStopAlightLeft = 0;
    }

    if (
      this.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM' &&
      !atPlat &&
      ((isCabA &&
        this.tram.s > 16 &&
        this.tram.s < activeTermSt.s - 70 &&
        !(personalTpSt && Math.abs(this.tram.s - personalTpSt.s) <= 16)) ||
        (!isCabA && this.tram.s < activeTermSt.s - 62 && this.tram.s > 16))
    ) {
      this.tram.terminusPhase = isCabA ? 'NONE' : 'RETURN_READY';
      this.tram.onDepartureTrack = false;
      this.tram.returnDepartureSimSec = null;
      this.tram.departureCountdownSec = null;
    }

    if (isCabA) {
      const passTol = this.tram.doorState === 'CLOSED' ? 0.5 : 3.5;
      let bestIdx = 0;
      for (let i = 0; i < this.stations.length; i++) {
        const st = this.stations[i];
        if (st.s < this.tram.s - passTol && st.id !== activeTermSt.id) {
          st.served = true;
          bestIdx = Math.min(this.stations.length - 1, i + 1);
        }
      }
      if (
        atPlat &&
        this.tram.doorState === 'CLOSED' &&
        this.tram.doorsLocked &&
        atPlat.id !== activeTermSt.id &&
        this.tram.terminusPhase !== 'AT_ARRIVAL_PLATFORM' &&
        this.tram.terminusPhase !== 'AT_DEPARTURE_PLATFORM'
      ) {
        atPlat.served = true;
        bestIdx = Math.min(this.stations.length - 1, atPlat.order);
      }
      this.nextStationIndex = Math.max(this.nextStationIndex, bestIdx);
    } else {
      const passTol = this.tram.doorState === 'CLOSED' ? 0.5 : 3.5;
      let bestIdx = this.stations.length - 1;
      for (let i = this.stations.length - 1; i >= 0; i--) {
        const st = this.stations[i];
        const stopS = st.s - 45;
        const isFinalB = st.id === origSt.id || st.id === personalTpSt?.id;
        if (stopS > this.tram.s + passTol && !isFinalB) {
          this.returnServedIds.add(st.id);
          bestIdx = Math.max(0, i - 1);
        }
      }
      if (
        atPlat &&
        this.tram.doorState === 'CLOSED' &&
        this.tram.doorsLocked &&
        atPlat.id !== origSt.id &&
        atPlat.id !== personalTpSt?.id &&
        this.tram.terminusPhase !== 'AT_ARRIVAL_PLATFORM' &&
        this.tram.terminusPhase !== 'AT_DEPARTURE_PLATFORM'
      ) {
        this.returnServedIds.add(atPlat.id);
        bestIdx = Math.max(0, atPlat.order - 2);
      }
      this.nextStationIndex = Math.min(this.nextStationIndex, bestIdx);
    }

    if (atPlat && this.tram.doorState !== 'CLOSED') {
      this.aiDriverDwellTimer = Math.min(
        this.aiDriverDwellTimer > 0 ? this.aiDriverDwellTimer : 3.5,
        4.5
      );
    }
  }

  public setSandboxSettings(partial: Partial<SandboxSettings>) {
    const wasAutopilot = this.sandbox.aiPlayerTramAutopilot;
    this.sandbox = { ...this.sandbox, ...partial };
    if (partial.aiPlayerTramAutopilot === true && !wasAutopilot) {
      this.preparePlayerTramForAutopilot();
      this.sielCache.clear();
    }
    if (partial.headwayOverrideMin !== undefined) {
      this.orlyDepotCooldownSec = Math.min(this.orlyDepotCooldownSec, 4);
      this.sielCache.clear();
    }
    this.pushToast('Paramètres Bac à Sable mis à jour.', 'INFO');
  }

  public setHeadwayOverride(headwayMin: number | null) {
    if (this.sandbox.headwayOverrideMin === headwayMin) return;
    this.sandbox = { ...this.sandbox, headwayOverrideMin: headwayMin };
    this.orlyDepotCooldownSec = Math.min(this.orlyDepotCooldownSec, 4);
    if (
      this.isSingleTrack &&
      this.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM' &&
      this.tram.returnDepartureSimSec !== null
    ) {
      this.tram.returnDepartureSimSec = this.computePlayerReturnDepartureSec(false);
      const remPause = Math.max(
        0,
        Math.round(this.tram.returnDepartureSimSec - this.telemetry.simTimeSec)
      );
      this.tram.departureCountdownSec = remPause;
      this.tram.departureAuthorized = remPause <= 0;
    }
    this.sielCache.clear();
    const label =
      headwayMin === null ? 'Automatique (selon plage horaire)' : `1 tram / ${headwayMin} min`;
    this.logPccDecision(
      'MANUAL',
      headwayMin === null ? 'Fréquence automatique rétablie' : `Fréquence cible · ${headwayMin} min`,
      `Cadencement de la ligne ajusté sur ${label}.`
    );
    this.pushToast(`Fréquence de ligne réglée : ${label}.`, 'INFO');
    audioEngine.playRadioChirp(false);
  }

  public setSandboxTimeScale(scale: 1 | 2 | 4 | 6 | 8 | 12 | 16 | 20) {
    this.sandbox.timeScale = scale;
    this.pushToast(`Vitesse simulation : ×${scale}`, 'INFO');
  }

  public setTimeOfDayMinute(minute: number) {
    const normMin = ((Math.round(minute) % 1440) + 1440) % 1440;
    const elapsedMin = Math.floor(this.telemetry.clockTimeSec / 60);
    this.startMinuteOfDay = ((normMin - elapsedMin) % 1440 + 1440) % 1440;
    this.pushToast(
      `Heure du réseau réglée à ${String(Math.floor(normMin / 60)).padStart(2, '0')}h${String(normMin % 60).padStart(2, '0')}.`,
      'INFO'
    );
  }

  public setPlayerRole(role: PlayerRole) {
    if (this.playerRole === role && (role !== 'PASSENGER' || this.sandbox.aiPlayerTramAutopilot)) {
      return;
    }
    this.playerRole = role;
    this.sielCache.clear();
    if (role === 'PASSENGER') {
      this.sandbox.aiPlayerTramAutopilot = true;
      this.preparePlayerTramForAutopilot();
      if (this.tram.controlMode === 'DRIVING') {
        const cabPos = this.getCabWorldPositions();
        this.tram.controlMode = 'WALKING';
        this.walk.insideTram = true;
        this.walk.ridingTramId = 'PLAYER';
        this.walk.ridingRelS = this.tram.activeCab === 'A' ? this.getTramLengthM() - 4.2 : 4.2;
        this.walk.ridingRelX = 0;
        this.walk.s = cabPos.cabBS + this.walk.ridingRelS;
        this.walk.x = this.getTramCenterXAtWorldS(this.walk.s);
        this.walk.y = 2.04;
      }
      this.logPccDecision(
        'MANUAL',
        'Mode Voyageur libre activé',
        'Rame joueur confiée à la conduite automatique IA.'
      );
      this.pushToast('Mode Voyageur libre activé — votre rame passe en conduite IA !', 'INFO');
    } else {
      this.sandbox.aiPlayerTramAutopilot = false;
      const boardLabel = this.isSingleTrack ? 'écrans Infogare' : 'tableaux SIEL';
      this.logPccDecision(
        'MANUAL',
        'Mode Conducteur activé',
        `Reprise manuelle de la rame et intégration aux ${boardLabel}.`
      );
      this.pushToast(
        `Mode Conducteur activé — vous êtes intégré aux ${this.isSingleTrack ? 'Infogare' : 'SIEL'} des stations.`,
        'INFO'
      );
    }
  }

  public teleportTramToStation(stationIndex: number) {
    const st = this.stations[Math.max(0, Math.min(this.stations.length - 1, stationIndex))];
    if (!st) return;
    this.tram.activeCab = 'A';
    this.tram.s = st.s;
    this.tram.lateralX = 0;
    this.tram.tailLateralX = 0;
    this.tram.onDepartureTrack = false;
    this.tram.terminusPhase = 'NONE';
    this.tram.speedMs = 0;
    this.tram.speedKmh = 0;
    this.tram.throttleCommand = 0;
    this.tram.notch = 0;
    this.tram.isEmergencyBrake = false;
    this.tram.emergencyReason = null;
    this.prevTramS = st.s;
    this.playerPaceMode = 'NORMAL';
    this.pendingPlayerPaceMode = null;
    this.pendingPlayerPaceApplyAtSimSec = null;
    this.saeivPaceNotice = null;
    this.playerRoutedToOrlyDepot = false;
    this.orlyDepotParkedNotified = false;
    this.playerSkipNextStop = false;
    this.playerSkipTargetStationId = null;
    this.playerShortTurnStationId = null;
    this.pccFastTramIds.delete('PLAYER');
    this.sielCache.clear();
    if (st.s < this.getActiveTerminusS() - 230) {
      this.terminusApproachRolled = false;
      this.terminusSwitchNotified = false;
    }
    this.nextStationIndex = Math.min(this.stations.length - 1, stationIndex + 1);
    for (let i = 0; i <= stationIndex; i++) {
      this.stations[i].served = true;
    }
    for (let i = stationIndex + 1; i < this.stations.length; i++) {
      this.stations[i].served = false;
    }
    this.tram.authorizedSide = st.platformSide;
    this.tram.doorsLocked = false;
    this.pendingLockOnClose = false;
    this.tram.doorState = 'OPEN';
    this.tram.openSide = st.platformSide;
    const doorCount = this.getDoorCount();
    this.doorLeftIdleTimers = Array(doorCount).fill(0);
    this.doorRightIdleTimers = Array(doorCount).fill(0);
    this.doorLeftBusyTimers = Array(doorCount).fill(0);
    this.doorRightBusyTimers = Array(doorCount).fill(0);
    this.tram.doorLeftRequests = Array(doorCount).fill(false);
    this.tram.doorRightRequests = Array(doorCount).fill(false);
    if (st.platformSide === 'RIGHT') {
      this.tram.doorRightOpenings = Array(doorCount).fill(1);
      this.tram.doorLeftOpenings = Array(doorCount).fill(0);
      this.tram.doorRightStates = Array(doorCount).fill('OPEN');
      this.tram.doorLeftStates = Array(doorCount).fill('CLOSED');
    } else {
      this.tram.doorLeftOpenings = Array(doorCount).fill(1);
      this.tram.doorRightOpenings = Array(doorCount).fill(0);
      this.tram.doorLeftStates = Array(doorCount).fill('OPEN');
      this.tram.doorRightStates = Array(doorCount).fill('CLOSED');
    }
    if (this.tram.controlMode === 'WALKING' && this.walk.insideTram && this.walk.ridingTramId === 'PLAYER') {
      const cabPos = this.getCabWorldPositions();
      this.walk.s = cabPos.cabBS + (this.walk.ridingRelS ?? 22);
      this.walk.x = this.getTramCenterXAtWorldS(this.walk.s) + (this.walk.ridingRelX ?? 0);
    }
    this.syncAudioStateNow(true);
    this.pushToast(`Rame téléportée à quai : ${st.name}.`, 'INFO');
  }

  public teleportWalkToStation(stationIndex: number) {
    const st = this.stations[Math.max(0, Math.min(this.stations.length - 1, stationIndex))];
    if (!st) return;
    if (this.tram.controlMode === 'DRIVING') {
      this.tram.controlMode = 'WALKING';
    }
    this.walk.insideTram = false;
    this.walk.seated = false;
    this.walk.seatKind = null;
    this.walk.ridingTramId = null;
    this.walk.s = st.s - 22;
    this.walk.x = st.platformSide === 'RIGHT' ? 2.6 : -6.2;
    this.walk.y = 2.03;
    this.walk.yaw = 0;
    this.walk.pitch = 0;
    this.syncAudioStateNow(true);
    this.pushToast(`Téléporté à pied sur le quai de ${st.name}.`, 'INFO');
  }

  public switchActiveCabFree(targetCab: 'A' | 'B') {
    if (Math.abs(this.tram.speedKmh) >= 1.2) {
      this.pushToast('Immobilisez d’abord la rame (< 1 km/h) pour changer de cabine.', 'WARNING');
      return;
    }
    this.switchToCab(targetCab);
  }

  public spawnExtraAiTram(kind: 'BEHIND' | 'OPPOSITE') {
    if (kind === 'BEHIND') {
      const destLabel = this.getCanonicalForwardDest();
      const cabPos = this.getCabWorldPositions();
      let anchorS = cabPos.cabBS - 28;
      let changed = true;
      let guard = 0;
      while (changed && guard < 12) {
        changed = false;
        guard += 1;
        for (const a of this.aheadTrams) {
          if (Math.abs(a.s - anchorS) < TRAM_LENGTH_M + 18) {
            anchorS = a.s - (TRAM_LENGTH_M + 20);
            changed = true;
          }
        }
      }
      const spawnS = Math.max(-35, anchorS);
      const leadSec =
        getScheduledTimeAtPosition(this.stations, spawnS) - this.telemetry.simTimeSec;
      this.aheadTrams.push({
        id: `ahead-${this.aiSeq++}`,
        s: spawnS,
        speedMs: cabPos.cabBS - spawnS < 45 ? 0 : 9.2,
        doorState: 'CLOSED',
        dwellTimer: 0,
        lastServedStationId: null,
        braking: false,
        delayedReason: null,
        delayTimer: 0,
        destinationLabel: destLabel,
        scheduleLeadSec: leadSec,
        passengerCount: 54,
        maxPassengers: 300,
        turnaroundPhase: 'NONE',
        lateralX: 0,
        tailLateralX: 0,
        scheduleDelaySec: 0,
      });
      this.pushToast('Rame IA ajoutée en amont (file derrière votre rame).', 'INFO');
    } else {
      const destLabel = this.getCanonicalReverseDest();
      const maxTermS = (this.pccRegulation.provisionalTerminusS ?? this.routeLengthM) - 45;
      let spawnS = Math.min(maxTermS, Math.max(80, Math.min(maxTermS - 20, this.tram.s + 260)));
      for (const o of this.oppositeTrams) {
        if (Math.abs(o.s - spawnS) < TRAM_LENGTH_M + 20) {
          spawnS = Math.min(maxTermS, o.s + TRAM_LENGTH_M + 24);
        }
      }
      this.oppositeTrams.push({
        id: `opp-${this.aiSeq++}`,
        s: spawnS,
        speedMs: 11.2,
        doorState: 'CLOSED',
        dwellTimer: 0,
        lastServedStationId: null,
        headlights: true,
        braking: false,
        destinationLabel: destLabel,
        turnaroundPhase: 'NONE',
        lateralX: -3.6,
        tailLateralX: -3.6,
        passengerCount: 72,
        maxPassengers: 300,
        scheduleDelaySec: 0,
      });
      this.pushToast('Rame IA en sens opposé injectée à ~260 m devant vous.', 'INFO');
    }
  }

  public spawnSandboxIncident(kind: BackgroundIncidentKind) {
    this.spawnBackgroundRadioIncident(kind);
    this.pushToast('Incident Bac à Sable déclenché.', 'WARNING');
  }

  public clearAllSandboxIncidents() {
    this.activeIncident = null;
    this.activeRadioIncident = null;
    this.visibleIncidents = [];
    this.pendingStationIntervention = null;
    this.emergencyVehicleIxId = null;
    this.blockingCarIxId = null;
    this.openSignalStrandedIxId = null;
    this.radioIncidentHoldTimer = 0;
    this.radioIncidentHoldReason = null;
    this.radioIncidentSpeedCapKmh = null;
    this.radioIncidentSpeedCapTimer = 0;
    this.tram.blockedDoorIndex = null;
    this.tram.blockedDoorSide = null;
    this.tram.doorForceCloseNeeded = false;
    this.tram.doorManualFixNeeded = false;
    this.tram.doorManualPhase = 'NONE';
    this.tram.passengerAlarmActive = false;
    const hadProvisional = this.pccRegulation.provisionalTerminusId !== null;
    this.pccRegulation.mode = 'NORMAL';
    this.pccRegulation.reason = null;
    this.pccRegulation.provisionalTerminusId = null;
    this.pccRegulation.provisionalTerminusName = null;
    this.pccRegulation.provisionalTerminusS = null;
    this.pccRegulation.holdUntilNotice = false;
    this.pccRegulation.holdRemainingSec = 0;
    this.pccRegulation.interruptionRemainingSec = 0;
    this.pccRegulation.interruptionHoldSignalId = null;
    this.pccRegulation.interruptionElements = [];
    this.clearLocalInterruptionState();
    this.interruptionResumeSimSec = null;
    this.tram.damaged = false;
    this.tram.damagedWorldEnd = undefined;
    this.visibleIncidents = this.visibleIncidents.filter((v) => v.kind !== 'CRASH_DEBRIS');
    if (hadProvisional) {
      const finalSt = this.stations[this.stations.length - 1];
      if (finalSt) {
        const platStartS = finalSt.s - 46;
        this.terminusSwitch = {
          id: `term-sw-${finalSt.id}`,
          name: `Aiguille Terminus ${finalSt.name}`,
          s: platStartS - 50,
          switchStartS: platStartS - 30,
          switchEndS: platStartS,
          aspect: 'GREEN_VERTICAL',
          occupiedTimer: 0,
          directToDeparture: false,
          violationLogged: false,
        };
        this.terminusApproachRolled = false;
        this.terminusSwitchNotified = false;
        this.telemetry.totalStations = this.stations.length;
        const fullDest = this.getCanonicalForwardDest();
        for (const a of this.aheadTrams) {
          a.destinationLabel = fullDest;
          a.turnoutTargetS = finalSt.s;
          a.provisionalShortTurnS = null;
        }
      }
    }
    this.lineDisruption = null;
    this.lineDisruptionAnnounced = false;
    this.lineDisruptionPhase = 'NONE';
    this.lineDisruptionStabilizedSec = 0;
    this.lineDisruptionRecoverySec = 0;
    this.playerClosedStallSec = 0;
    this.playerPaceMode = 'NORMAL';
    this.pendingPlayerPaceMode = null;
    this.pendingPlayerPaceApplyAtSimSec = null;
    this.saeivPaceNotice = null;
    this.playerRoutedToOrlyDepot = false;
    this.playerLockedToOrlyDepot = false;
    this.orlyDepotParkedNotified = false;
    this.playerSkipNextStop = false;
    this.playerSkipTargetStationId = null;
    this.playerShortTurnStationId = null;
    this.closedStationIds.clear();
    this.stationSignalOverrides.clear();
    this.stationIncidents.clear();
    this.sielCache.clear();
    for (const ix of this.intersections) {
      ix.faultTimer = 0;
      ix.faultReason = null;
      ix.vehicles = ix.vehicles.filter((v) => !v.strandedOnRails);
    }
    for (const a of this.aheadTrams) {
      a.damaged = false;
      a.damagedWorldEnd = undefined;
      a.delayedReason = null;
      a.delayTimer = 0;
      a.plannedHoldSec = 0;
      a.closedStallSec = 0;
      a.aiIncidentChoice = null;
      a.aiCautionSpeedKmh = null;
      a.aiCautionTimer = 0;
      a.signalWaitSec = 0;
      a.paceMode = 'NORMAL';
      a.skipNextStop = false;
      a.skipTargetStationId = null;
      a.skipTargetStationName = null;
      a.shortTurnStationId = null;
      a.shortTurnStationName = null;
      a.provisionalShortTurnS = null;
    }
    for (const o of this.oppositeTrams) {
      o.damaged = false;
      o.damagedWorldEnd = undefined;
      o.delayedReason = null;
      o.delayTimer = 0;
      o.plannedHoldSec = 0;
      o.closedStallSec = 0;
      o.aiIncidentChoice = null;
      o.aiCautionSpeedKmh = null;
      o.aiCautionTimer = 0;
      o.signalWaitSec = 0;
      o.paceMode = 'NORMAL';
      o.skipNextStop = false;
      o.skipTargetStationId = null;
      o.skipTargetStationName = null;
      o.shortTurnStationId = null;
      o.shortTurnStationName = null;
      o.provisionalShortTurnS = null;
    }
    this.pccFastTramIds.clear();
    this.pushToast('Tous les incidents et retenues PCC ont été levés.', 'INFO');
  }

  public logPccDecision(
    category: PccDecisionCategory,
    title: string,
    detail: string
  ) {
    const now = this.telemetry.simTimeSec;
    const prev = this.pccDecisionLog[0];
    if (
      prev &&
      prev.category === category &&
      prev.title === title &&
      prev.detail === detail &&
      Math.abs(now - prev.simTimeSec) < 12
    ) {
      return;
    }
    this.pccDecisionLog.unshift({
      id: this.pccDecisionSeq++,
      simTimeSec: now,
      clockLabel: this.formatClockHhMm(now),
      category,
      title,
      detail,
    });
    if (this.pccDecisionLog.length > 60) {
      this.pccDecisionLog.length = 60;
    }
  }

  private updateT3aCrossing(dt: number) {
    const ix = this.intersections.find((i) => i.isT3aCrossing);
    if (!ix) {
      this.t3aSignalAspect = 'VERTICAL';
      return;
    }
    this.t3aCrossingS = ix.s;
    const viewS = this.tram.controlMode === 'WALKING' ? this.walk.s : this.tram.s;
    if (Math.abs(viewS - ix.s) > 260) {
      this.t3aSignalAspect = 'VERTICAL';
      return;
    }

    const T3A_LEN = 32;
    const cabPos = this.getCabWorldPositions();
    const boxPad = ix.widthM * 0.5 + 4;
    const t9OccupiesBox =
      (cabPos.cabAS > ix.s - boxPad && cabPos.cabBS < ix.s + boxPad) ||
      this.aheadTrams.some((a) => a.s > ix.s - boxPad && a.s - TRAM_LENGTH_M < ix.s + boxPad) ||
      this.oppositeTrams.some((o) => o.s + TRAM_LENGTH_M > ix.s - boxPad && o.s < ix.s + boxPad);

    const t3aOpen =
      !t9OccupiesBox && (ix.phase === 'ROAD_GREEN' || this.isTrafficInterruptedAt(ix.s));
    this.t3aSignalAspect = t3aOpen ? 'VERTICAL' : 'HORIZONTAL';

    if (this.lastT3aLogAspect !== this.t3aSignalAspect) {
      const prevAspect = this.lastT3aLogAspect;
      this.lastT3aLogAspect = this.t3aSignalAspect;
      if (prevAspect !== null && this.t3aTrams.some((t) => Math.abs(t.x) < 42)) {
        this.logPccDecision(
          'T3A',
          this.t3aSignalAspect === 'HORIZONTAL'
            ? 'Enclenchement T3a fermé (priorité T9)'
            : 'Libération croisement T3a Bd Masséna',
          this.t3aSignalAspect === 'HORIZONTAL'
            ? 'Signal R17 T3a fermé — passage sécurisé T9 sans conflit.'
            : 'T3a autorisé à franchir Porte de Choisy · Bd Masséna.'
        );
      }
    }

    this.t3aSpawnCooldownSec -= dt;
    if (this.t3aSpawnCooldownSec <= 0 && this.t3aTrams.length < 3) {
      const t9HeadwaySec = Math.max(60, this.getEffectiveHeadwayPhysicalSec());
      this.t3aSpawnCooldownSec = t9HeadwaySec;
      const dir: 1 | -1 = Math.random() > 0.5 ? 1 : -1;
      const spawnX = dir === 1 ? -64 : 60;
      const clearSameDir = !this.t3aTrams.some(
        (t) => t.dir === dir && Math.abs(t.x - spawnX) < 46
      );
      if (clearSameDir) {
        this.t3aTrams.push({
          id: `t3a-${this.t3aSeq++}`,
          x: spawnX,
          sTrack: ix.s + (dir === 1 ? -2.1 : 2.1),
          dir,
          speedMs: 7.5,
          braking: false,
          destinationLabel: dir === 1 ? 'Pont du Garigliano' : 'Porte de Vincennes',
          inCrossingBox: false,
        });
      }
    }

    for (let i = this.t3aTrams.length - 1; i >= 0; i--) {
      const t = this.t3aTrams[i];
      const maxSpeedMs = 8.4; // ~30 km/h sur carrefour Bd Masséna
      const stopLineX = t.dir === 1 ? -7.6 : 4.3;
      const beforeStopLine = t.dir === 1 ? t.x <= stopLineX + 0.6 : t.x >= stopLineX - 0.6;
      const leaderGap = this.t3aTrams.reduce((minG, other) => {
        if (other.id === t.id || other.dir !== t.dir) return minG;
        const gap = t.dir === 1 ? other.x - T3A_LEN - t.x : t.x - (other.x + T3A_LEN);
        return gap > -2 && gap < minG ? gap : minG;
      }, 999);

      let targetStopDist = leaderGap < 42 ? Math.max(0, leaderGap - 8) : 999;
      if (this.t3aSignalAspect === 'HORIZONTAL' && beforeStopLine) {
        const stopDist = Math.max(0, t.dir === 1 ? stopLineX - t.x : t.x - stopLineX);
        targetStopDist = Math.min(targetStopDist, stopDist);
      }

      if (targetStopDist < 34) {
        if (targetStopDist <= 0.7) {
          t.speedMs = 0;
          t.braking = true;
        } else {
          const req = Math.sqrt(2 * 1.15 * targetStopDist);
          if (t.speedMs > req + 0.1) {
            t.braking = true;
            t.speedMs = Math.max(0, t.speedMs - 1.55 * dt);
          } else {
            t.braking = false;
            t.speedMs = Math.min(maxSpeedMs, req, t.speedMs + 0.9 * dt);
          }
        }
      } else {
        t.braking = false;
        t.speedMs = Math.min(maxSpeedMs, t.speedMs + 1.0 * dt);
      }

      t.x += t.dir * t.speedMs * dt;
      t.inCrossingBox =
        t.dir === 1
          ? t.x > -7.0 && t.x - T3A_LEN < 3.2
          : t.x < 3.5 && t.x + T3A_LEN > -6.8;

      if ((t.dir === 1 && t.x - T3A_LEN > 74) || (t.dir === -1 && t.x + T3A_LEN < -76)) {
        this.t3aTrams.splice(i, 1);
      }
    }
  }

  public pccManualDispatchOrly() {
    const totalFleet = this.aheadTrams.length + this.oppositeTrams.length;
    if (totalFleet >= 34) {
      this.pushToast('Parc en ligne complet (34 rames) — injection Orly différée.', 'WARNING');
      return;
    }
    if (this.hasOrlyDepotLeadBusy()) {
      this.pushToast("Voie de sortie du dépôt d'Orly déjà engagée — patientez avant la prochaine injection.", 'WARNING');
      return;
    }
    if (this.direction === 'SOUTHBOUND') {
      const orlyS = this.routeLengthM;
      const depSec = this.computeOrlyDepotDepartureSlot('TRACK2_FROM_TERMINUS');
      const destLabel = this.getCanonicalReverseDest();
      const newId = `opp-orly-depot-${this.aiSeq++}`;
      // Apparition physique au faisceau du dépôt d'Orly (s = orlyS + 440)
      const spawnS = orlyS + 440;
      const initX = evaluateOrlyDepotBranchX(spawnS, orlyS, 'SOUTHBOUND');
      const tailX = evaluateOrlyDepotBranchX(spawnS + TRAM_LENGTH_M, orlyS, 'SOUTHBOUND');
      this.oppositeTrams.push({
        id: newId,
        s: spawnS,
        speedMs: 0,
        doorState: 'CLOSED',
        dwellTimer: 0,
        lastServedStationId: null,
        headlights: true,
        braking: false,
        destinationLabel: destLabel,
        delayedReason: null,
        delayTimer: 0,
        turnaroundPhase: 'FROM_DEPOT',
        turnaroundTimer: 0,
        returnDepartureSimSec: depSec,
        useDiagonalTurnout: false,
        turnoutTargetS: orlyS,
        tiroirBranch: 1,
        lateralX: initX,
        tailLateralX: tailX,
        passengerCount: 0,
        maxPassengers: 300,
        scheduleLeadSec: 0,
        scheduleDelaySec: 0,
      });
      this.logPccDecision(
        'MANUAL',
        "Commande PCC : Sortie dépôt d'Orly",
        `Rame ${newId} engagée depuis le dépôt vers le tiroir 1 puis le quai départ (départ prévu SAEIV : ${this.formatClockHhMm(depSec)}).`
      );
      this.pushToast(
        `Rame ${newId} en sortie du dépôt d’Orly via le tiroir 1 · Départ quai à ${this.formatClockHhMm(depSec)}.`,
        'INFO'
      );
    } else {
      const depSec = this.computeOrlyDepotDepartureSlot('TRACK1_FROM_ORIGIN');
      const destLabel = this.getCanonicalForwardDest();
      const newId = `ahead-orly-depot-${this.aiSeq++}`;
      // En NORTHBOUND, le dépôt d'Orly est au raccordement origine (s = -480)
      const spawnS = -480;
      const initX = evaluateOrlyDepotBranchX(spawnS, 0, 'NORTHBOUND');
      const tailX = evaluateOrlyDepotBranchX(spawnS - TRAM_LENGTH_M, 0, 'NORTHBOUND');
      this.aheadTrams.push({
        id: newId,
        s: spawnS,
        speedMs: 0,
        doorState: 'CLOSED',
        dwellTimer: 0,
        lastServedStationId: null,
        braking: false,
        delayedReason: null,
        delayTimer: 0,
        destinationLabel: destLabel,
        scheduleLeadSec: 0,
        scheduleDelaySec: 0,
        passengerCount: 0,
        maxPassengers: 300,
        turnaroundPhase: 'FROM_DEPOT',
        turnaroundTimer: 0,
        returnDepartureSimSec: depSec,
        useDiagonalTurnout: false,
        turnoutTargetS: 0,
        tiroirBranch: 1,
        lateralX: initX,
        tailLateralX: tailX,
      });
      this.logPccDecision(
        'MANUAL',
        "Commande PCC : Sortie dépôt d'Orly",
        `Rame ${newId} engagée depuis le dépôt vers le tiroir 1 puis le quai départ (départ prévu SAEIV : ${this.formatClockHhMm(depSec)}).`
      );
      this.pushToast(
        `Rame ${newId} en sortie du dépôt d’Orly via le tiroir 1 · Départ quai à ${this.formatClockHhMm(depSec)}.`,
        'INFO'
      );
    }
    audioEngine.playRadioChirp(false);
  }

  public pccManualSetProvisionalTerminus(stationId: string | null) {
    if (!stationId) {
      if (this.pccRegulation.provisionalTerminusId === null) return;
      const finalSt = this.stations[this.stations.length - 1];
      const finalPlatStartS = finalSt.s - 46;
      this.pccRegulation = {
        ...this.pccRegulation,
        mode: this.lineDisruption?.active && !this.lineDisruption.isRecovery ? 'DISRUPTED_ANNOUNCED' : 'NORMAL',
        reason: null,
        provisionalTerminusId: null,
        provisionalTerminusName: null,
        provisionalTerminusS: null,
      };
      this.pccProvisionalRolled = false;
      this.telemetry.totalStations = this.stations.length;
      this.terminusSwitch = {
        id: `term-sw-final-${finalSt.id}`,
        name: `Aiguille Terminus ${finalSt.name}`,
        s: finalPlatStartS - 50,
        switchStartS: finalPlatStartS - 30,
        switchEndS: finalPlatStartS,
        aspect: 'GREEN_VERTICAL',
        occupiedTimer: 0,
        directToDeparture: false,
        violationLogged: false,
      };
      const fullDest = this.getCanonicalForwardDest();
      const revDest = this.getCanonicalReverseDest();
      for (const a of this.aheadTrams) {
        a.inInterruptedZone = false;
        if (a.delayedReason === 'Zone interrompue · Sans voyageurs') {
          a.delayedReason = null;
        }
        if ((a.turnaroundPhase ?? 'NONE') === 'NONE') {
          a.destinationLabel = a.retiringToOrlyDepot ? 'Orly · Rentrée Dépôt' : fullDest;
        }
      }
      for (const o of this.oppositeTrams) {
        o.inInterruptedZone = false;
        if (
          o.delayedReason === 'Zone interrompue · Sans voyageurs' ||
          o.delayedReason === 'Réacheminement HLP vers zone active'
        ) {
          o.delayedReason = null;
        }
        if ((o.turnaroundPhase ?? 'NONE') === 'NONE') {
          o.destinationLabel = o.retiringToOrlyDepot ? 'Orly · Rentrée Dépôt' : revDest;
        }
      }
      this.sielCache.clear();
      if (this.activeIncident?.startsWith('Régulation PCC : Terminus provisoire')) {
        this.activeIncident = null;
      }
      this.logPccDecision(
        'MANUAL',
        'Levée terminus provisoire',
        `Desserte rétablie jusqu'au terminus ${finalSt.name}.`
      );
      this.pushToast(`Terminus provisoire levé — desserte complète jusqu’à ${finalSt.name}.`, 'INFO');
      audioEngine.playRadioChirp(false);
      return;
    }

    const target = this.stationById.get(stationId);
    if (!target || target.order >= this.stations.length) return;
    if (target.s <= this.tram.s + 60 && this.tram.activeCab === 'A') {
      this.pushToast(
        `Impossible d'activer un terminus provisoire derrière votre rame (${target.name}).`,
        'WARNING'
      );
      return;
    }
    this.pccProvisionalRolled = true;
    target.platformPassengers = 0;
    this.refreshStationDynamicMeta(target);
    this.pccRegulation = {
      ...this.pccRegulation,
      mode: 'PROVISIONAL_TERMINUS',
      reason: `Commande PCC manuelle : Terminus provisoire à ${target.name}`,
      provisionalTerminusId: target.id,
      provisionalTerminusName: target.name,
      provisionalTerminusS: target.s,
      disruptionAnnouncedCount: this.pccRegulation.disruptionAnnouncedCount + 1,
    };
    const platStartS = target.s - 46;
    this.terminusSwitch = {
      id: `term-sw-prov-${target.id}`,
      name: `Aiguille Terminus Provisoire ${target.name}`,
      s: platStartS - 50,
      switchStartS: platStartS - 30,
      switchEndS: platStartS,
      aspect: 'ORANGE_DIAGONAL',
      occupiedTimer: 0,
      directToDeparture: true,
      violationLogged: false,
    };
    this.terminusApproachRolled = true;
    this.terminusSwitchNotified = false;
    this.telemetry.totalStations = target.order;
    this.isolateProvisionalCutOff(target.s);
    const provDest = this.getCanonicalForwardDest();
    for (const a of this.aheadTrams) {
      if (a.s <= target.s + 25) {
        a.destinationLabel = provDest;
      }
    }
    this.logPccDecision(
      'MANUAL',
      `Commande PCC : TP ${target.name}`,
      `Terminus provisoire imposé à ${target.name} (coupure aval).`
    );
    this.pushToast(`Terminus provisoire activé manuellement à ${target.name}.`, 'WARNING');
    const tpSiel = this.getStationSielInfo(target.id);
    const tpNext =
      tpSiel.dir2Arrivals.find((a) => !a.delayed && a.etaMinutes > 0) ??
      tpSiel.dir1Arrivals.find((a) => !a.delayed && a.etaMinutes > 0);
    const tpWaitPhrase = tpNext
      ? `prochain train dans ${tpNext.etaMinutes === 1 ? '1 minute' : `${tpNext.etaMinutes} minutes`}`
      : 'prochain train prochainement';
    this.triggerAnnouncement(
      `Terminus provisoire ${target.name}, ${tpWaitPhrase}.`,
      'ALERT'
    );
    audioEngine.playRadioChirp(true);
  }

  public pccManualForceEqualize() {
    this.equalizeHeadwaysWithPcc();
    this.logPccDecision(
      'MANUAL',
      'Lissage général des intervalles',
      'Rééquilibrage forcé aux terminus et sur les rames groupées.'
    );
    this.pushToast('Lissage PCC exécuté sur les départs et rames en ligne.', 'INFO');
    audioEngine.playRadioChirp(false);
  }

  public pccManualHoldOrReleaseTram(tramId: string, action: 'HOLD_60' | 'RELEASE') {
    const now = this.telemetry.simTimeSec;
    if (tramId === 'PLAYER') {
      if (action === 'HOLD_60') {
        if (this.tram.returnDepartureSimSec != null && this.tram.terminusPhase !== 'NONE') {
          this.tram.returnDepartureSimSec += 60;
          this.tram.departureCountdownSec = Math.max(
            0,
            Math.round(this.tram.returnDepartureSimSec - now)
          );
          this.tram.departureAuthorized = false;
        } else {
          this.pccRegulation.holdUntilNotice = true;
          this.pccRegulation.holdReason = 'Ordre manuel PCC (+60 s)';
          this.pccRegulation.holdRemainingSec += 60;
        }
        this.logPccDecision('MANUAL', 'Retenue +60 s · Rame Joueur', 'Ordre d’attente appliqué depuis le panneau IA Régulation.');
        this.pushToast('PCC Régulation : Retenue +60 s appliquée à votre rame.', 'WARNING');
      } else {
        this.pccRegulation.holdUntilNotice = false;
        this.pccRegulation.holdReason = null;
        this.pccRegulation.holdRemainingSec = 0;
        if (this.tram.returnDepartureSimSec != null && this.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM') {
          this.tram.returnDepartureSimSec = now;
          this.tram.departureCountdownSec = 0;
          this.tram.departureAuthorized = true;
        }
        this.logPccDecision('MANUAL', 'Libération · Rame Joueur', 'Départ autorisé immédiatement.');
        this.pushToast('PCC Régulation : Retenue levée sur votre rame.', 'INFO');
      }
      audioEngine.playRadioChirp(action === 'HOLD_60');
      return;
    }

    const ahead = this.aheadTrams.find((a) => a.id === tramId);
    if (ahead) {
      if (action === 'HOLD_60') {
        if (ahead.returnDepartureSimSec != null && (ahead.turnaroundPhase ?? 'NONE') !== 'NONE') {
          ahead.returnDepartureSimSec += 60;
        } else {
          ahead.dwellTimer = Math.max(ahead.dwellTimer, 0) + 60;
        }
        ahead.plannedHoldSec = (ahead.plannedHoldSec ?? 0) + 60;
        ahead.delayedReason = 'Régulation PCC : retenue manuelle +60 s';
        this.logPccDecision('MANUAL', `Retenue +60 s · ${ahead.id}`, 'Maintien en station/départ appliqué sur Voie 1.');
        this.pushToast(`Rame ${ahead.id} retenue +60 s par le PCC.`, 'INFO');
      } else {
        if (ahead.doorState !== 'CLOSING') {
          ahead.dwellTimer = Math.min(ahead.dwellTimer, 0.5);
        }
        ahead.delayTimer = 0;
        ahead.plannedHoldSec = 0;
        ahead.delayedReason = null;
        if (ahead.returnDepartureSimSec != null) {
          ahead.returnDepartureSimSec = Math.min(ahead.returnDepartureSimSec, now);
        }
        this.logPccDecision('MANUAL', `Libération · ${ahead.id}`, 'Retenue et temporisation levées sur Voie 1.');
        this.pushToast(`Rame ${ahead.id} libérée immédiatement.`, 'INFO');
      }
      return;
    }

    const opp = this.oppositeTrams.find((o) => o.id === tramId);
    if (opp) {
      if (action === 'HOLD_60') {
        if (opp.returnDepartureSimSec != null && (opp.turnaroundPhase ?? 'NONE') !== 'NONE') {
          opp.returnDepartureSimSec += 60;
        } else {
          opp.dwellTimer = Math.max(opp.dwellTimer, 0) + 60;
        }
        opp.plannedHoldSec = (opp.plannedHoldSec ?? 0) + 60;
        opp.delayedReason = 'Régulation PCC : retenue manuelle +60 s';
        this.logPccDecision('MANUAL', `Retenue +60 s · ${opp.id}`, 'Maintien en station/départ appliqué sur Voie 2.');
        this.pushToast(`Rame ${opp.id} retenue +60 s par le PCC.`, 'INFO');
      } else {
        if (opp.doorState !== 'CLOSING') {
          opp.dwellTimer = Math.min(opp.dwellTimer, 0.5);
        }
        opp.delayTimer = 0;
        opp.plannedHoldSec = 0;
        opp.delayedReason = null;
        if (opp.returnDepartureSimSec != null) {
          opp.returnDepartureSimSec = Math.min(opp.returnDepartureSimSec, now);
        }
        this.logPccDecision('MANUAL', `Libération · ${opp.id}`, 'Retenue et temporisation levées sur Voie 2.');
        this.pushToast(`Rame ${opp.id} libérée immédiatement.`, 'INFO');
      }
    }
  }

  public dismissSaeivPaceNotice() {
    this.saeivPaceNotice = null;
  }

  private scheduleOrApplyPlayerPace(
    mode: RegulationPaceMode,
    source: 'AUTO' | 'MANUAL',
    delayHintSec = 0
  ) {
    const now = this.telemetry.simTimeSec;
    if (mode === 'SLOW' || mode === 'CATCHUP') {
      if (this.pendingPlayerPaceMode === mode) return;
      if (this.playerPaceMode === mode && this.pendingPlayerPaceMode === null) return;
      const currentSpeedKmh = Math.max(0, this.tram.speedKmh);
      let applyDelaySec: number;
      if (mode === 'SLOW') {
        const speedDelta = Math.max(0, currentSpeedKmh - 30);
        applyDelaySec = Math.round(Math.max(2, Math.min(20, 2 + speedDelta * 0.36)));
      } else {
        const lineLimit = getSpeedLimitAt(this.speedZones, this.tram.s);
        const targetKmh = Math.min(80, Math.max(35, lineLimit));
        const speedDelta = Math.max(0, targetKmh - currentSpeedKmh);
        applyDelaySec = Math.round(Math.max(2, Math.min(18, 2 + speedDelta * 0.28)));
      }
      const applyAt = now + applyDelaySec;
      this.pendingPlayerPaceMode = mode;
      this.pendingPlayerPaceApplyAtSimSec = applyAt;
      this.playerPaceSetAtSimSec = now;
      if (mode === 'SLOW') {
        const msg =
          source === 'MANUAL'
            ? `Décision PCC : marche limitée à 30 km/h envoyée à votre rame. Préparez votre vitesse — application effective dans ${applyDelaySec} s.`
            : `Décision PCC : avance ou rapprochement détecté, limitation à 30 km/h envoyée. Application effective dans ${applyDelaySec} s.`;
        this.saeivPaceNotice = {
          id: this.saeivPaceNoticeSeq++,
          targetMode: 'SLOW',
          title: 'CONSIGNE PCC · MARCHE 30 KM/H',
          message: msg,
          issuedAtSimSec: now,
          applyAtSimSec: applyAt,
        };
        this.logPccDecision(
          source === 'MANUAL' ? 'MANUAL' : 'EQUALIZE',
          'Marche 30 km/h · Rame Joueur',
          `Consigne 30 km/h envoyée sur SAEIV PCC (application sous ${applyDelaySec} s).`
        );
      } else {
        const minLate = Math.max(1, Math.round(Math.max(0, delayHintSec) / 60));
        const msg =
          source === 'MANUAL'
            ? `Décision PCC : mode rattrapage horaire envoyé à votre rame. Préparez la reprise — application effective dans ${applyDelaySec} s.`
            : `Décision PCC : retard/trou (+${minLate} min), mode rattrapage envoyé. Application effective dans ${applyDelaySec} s.`;
        this.saeivPaceNotice = {
          id: this.saeivPaceNoticeSeq++,
          targetMode: 'CATCHUP',
          title: 'CONSIGNE PCC · RATTRAPAGE',
          message: msg,
          issuedAtSimSec: now,
          applyAtSimSec: applyAt,
        };
        this.logPccDecision(
          source === 'MANUAL' ? 'MANUAL' : 'EQUALIZE',
          'Rattrapage · Rame Joueur',
          `Consigne Rattraper envoyée sur SAEIV PCC (application sous ${applyDelaySec} s).`
        );
      }
      if (this.tram.controlMode === 'DRIVING' || source === 'MANUAL') {
        audioEngine.playRadioChirp(false);
      }
      this.sielCache.clear();
      return;
    }

    if (this.playerPaceMode === 'NORMAL' && this.pendingPlayerPaceMode === null) return;
    this.pendingPlayerPaceMode = null;
    this.pendingPlayerPaceApplyAtSimSec = null;
    this.playerPaceMode = 'NORMAL';
    this.playerPaceSetAtSimSec = now;
    this.pccFastTramIds.delete('PLAYER');
    this.saeivPaceNotice = {
      id: this.saeivPaceNoticeSeq++,
      targetMode: 'NORMAL',
      title: 'CONSIGNE PCC · ALLURE NORMALE',
      message:
        source === 'MANUAL'
          ? 'Décision PCC : restrictions d’allure levées, reprise de la marche nominale SAEIV.'
          : 'Rame revenue dans la tolérance horaire (~1 min) : restrictions 30 km/h / rattrapage levées.',
      issuedAtSimSec: now,
      applyAtSimSec: null,
    };
    this.logPccDecision(
      source === 'MANUAL' ? 'MANUAL' : 'RECOVERY',
      'Allure normale · Rame Joueur',
      'Restrictions 30 km/h / rattrapage levées sur SAEIV PCC.'
    );
    if (this.tram.controlMode === 'DRIVING' || source === 'MANUAL') {
      audioEngine.playRadioChirp(false);
    }
    this.sielCache.clear();
  }

  public pccManualSendToOrlyDepot(tramId: string) {
    if (this.pccRegulation.provisionalTerminusS !== null) {
      this.pushToast('Impossible : terminus provisoire actif sur la ligne.', 'WARNING');
      return;
    }
    if (tramId === 'PLAYER') {
      if (this.playerLockedToOrlyDepot && this.playerRoutedToOrlyDepot) {
        this.pushToast("Fin de service : rentrée au dépôt d’Orly verrouillée.", 'WARNING');
        return;
      }
      this.playerRoutedToOrlyDepot = !this.playerRoutedToOrlyDepot;
      this.updateOrlyDepotSignal();
      if (this.playerRoutedToOrlyDepot) {
        this.logPccDecision(
          'MANUAL',
          "Itinéraire Dépôt Orly · Rame Joueur",
          "Signal dépôt d'Orly ouvert après le tiroir pour garage."
        );
        this.pushToast("Rame Joueur dirigée vers le dépôt d'Orly après le tiroir.", 'INFO');
      } else {
        this.logPccDecision(
          'MANUAL',
          "Annulation Dépôt Orly · Rame Joueur",
          "Rame maintenue en service commercial au terminus d'Orly."
        );
        this.pushToast("Rentrée dépôt annulée pour votre rame.", 'INFO');
      }
      audioEngine.playRadioChirp(false);
      return;
    }

    const ahead = this.aheadTrams.find((a) => a.id === tramId);
    if (ahead && this.direction === 'SOUTHBOUND') {
      if (ahead.turnaroundPhase === 'TO_DEPOT') return;
      ahead.retiringToOrlyDepot = !ahead.retiringToOrlyDepot;
      ahead.useDiagonalTurnout = false;
      ahead.turnoutTargetS = this.routeLengthM;
      ahead.destinationLabel = ahead.retiringToOrlyDepot
        ? 'Orly · Rentrée Dépôt'
        : this.getCanonicalForwardDest();
      this.updateOrlyDepotSignal();
      this.sielCache.clear();
      this.logPccDecision(
        'MANUAL',
        ahead.retiringToOrlyDepot
          ? `Rentrée Dépôt Orly · ${ahead.id}`
          : `Maintien ligne · ${ahead.id}`,
        ahead.retiringToOrlyDepot
          ? "Rame dirigée au dépôt d'Orly après le tiroir."
          : 'Rentrée dépôt annulée.'
      );
      audioEngine.playRadioChirp(false);
      return;
    }

    const opp = this.oppositeTrams.find((o) => o.id === tramId);
    if (opp && this.direction === 'NORTHBOUND') {
      if (opp.turnaroundPhase === 'TO_DEPOT') return;
      opp.retiringToOrlyDepot = !opp.retiringToOrlyDepot;
      opp.useDiagonalTurnout = false;
      opp.turnoutTargetS = 0;
      opp.destinationLabel = opp.retiringToOrlyDepot
        ? 'Orly · Rentrée Dépôt'
        : this.getCanonicalReverseDest();
      this.updateOrlyDepotSignal();
      this.sielCache.clear();
      this.logPccDecision(
        'MANUAL',
        opp.retiringToOrlyDepot
          ? `Rentrée Dépôt Orly · ${opp.id}`
          : `Maintien ligne · ${opp.id}`,
        opp.retiringToOrlyDepot
          ? "Rame dirigée au dépôt d'Orly après le tiroir."
          : 'Rentrée dépôt annulée.'
      );
      audioEngine.playRadioChirp(false);
    }
  }

  public pccManualSetTramPace(tramId: string, mode: 'CATCHUP' | 'SLOW' | 'NORMAL') {
    if (tramId === 'PLAYER') {
      this.scheduleOrApplyPlayerPace(mode, 'MANUAL', this.computeCurrentDelaySeconds());
      return;
    }

    const tram =
      this.aheadTrams.find((a) => a.id === tramId) ??
      this.oppositeTrams.find((o) => o.id === tramId);
    if (!tram) return;

    tram.paceMode = mode;
    this.paceAssignedAtSec.set(tramId, this.telemetry.simTimeSec);
    if (mode === 'SLOW') {
      this.pccFastTramIds.delete(tramId);
      tram.aiCautionSpeedKmh = 30;
      tram.aiCautionTimer = 180;
      tram.recoveryRegulationMode = 'RECOVER_SLOW';
      tram.recoveryHoldStopsLeft = 3;
      this.logPccDecision('MANUAL', `Ralentissement · ${tramId}`, 'Marche lente (30 km/h max) appliquée pour recréer de l’espace.');
      this.pushToast(`Consigne marche lente appliquée à ${tramId}.`, 'INFO');
    } else if (mode === 'CATCHUP') {
      this.pccFastTramIds.add(tramId);
      tram.aiCautionSpeedKmh = null;
      tram.aiCautionTimer = 0;
      tram.recoveryRegulationMode = 'NONE';
      tram.recoveryHoldStopsLeft = 0;
      tram.plannedHoldSec = 0;
      if (tram.doorState === 'OPEN' || tram.doorState === 'OPENING') {
        tram.dwellTimer = Math.min(tram.dwellTimer, 1.5);
      }
      this.logPccDecision('MANUAL', `Rattrapage · ${tramId}`, 'Marche tendue et arrêts réduits ordonnés.');
      this.pushToast(`Consigne de rattrapage horaire appliquée à ${tramId}.`, 'INFO');
    } else {
      this.pccFastTramIds.delete(tramId);
      tram.aiCautionSpeedKmh = null;
      tram.aiCautionTimer = 0;
      tram.recoveryRegulationMode = 'NONE';
      tram.recoveryHoldStopsLeft = 0;
      this.logPccDecision('MANUAL', `Allure normale · ${tramId}`, 'Rame replacée en marche nominale SAEIV.');
      this.pushToast(`Allure nominale rétablie pour ${tramId}.`, 'INFO');
    }
    this.sielCache.clear();
  }

  public pccDebugTramAction(tramId: string, action: PccTramDebugAction) {
    const now = this.telemetry.simTimeSec;
    const isPlayer = tramId === 'PLAYER';
    const ahead = !isPlayer ? this.aheadTrams.find((a) => a.id === tramId) : undefined;
    const opp = !isPlayer && !ahead ? this.oppositeTrams.find((o) => o.id === tramId) : undefined;
    if (!isPlayer && !ahead && !opp) return;

    const resetPlayerDoorsClosedLocked = () => {
      this.tram.doorLeftStates = ['CLOSED', 'CLOSED', 'CLOSED', 'CLOSED', 'CLOSED', 'CLOSED'];
      this.tram.doorRightStates = ['CLOSED', 'CLOSED', 'CLOSED', 'CLOSED', 'CLOSED', 'CLOSED'];
      this.tram.doorLeftOpenings = [0, 0, 0, 0, 0, 0];
      this.tram.doorRightOpenings = [0, 0, 0, 0, 0, 0];
      this.tram.doorLeftRequests = [false, false, false, false, false, false];
      this.tram.doorRightRequests = [false, false, false, false, false, false];
      this.tram.isolatedLeftDoors = [false, false, false, false, false, false];
      this.tram.isolatedRightDoors = [false, false, false, false, false, false];
      this.tram.doorState = 'CLOSED';
      this.tram.openSide = null;
      this.tram.authorizedSide = null;
      this.tram.doorsLocked = true;
      this.pendingLockOnClose = false;
      this.tram.doorTimer = 0;
      this.tram.blockedDoorIndex = null;
      this.tram.blockedDoorSide = null;
      this.tram.doorForceCloseNeeded = false;
      this.tram.doorManualFixNeeded = false;
      this.tram.doorManualPhase = 'NONE';
      this.tram.forceCloseAttempts = 0;
      this.stationDoorFailCount = 0;
      this.blockedAutoClearTimer = 0;
      this.activeStopAlightLeft = 0;
    };

    if (action === 'DELETE') {
      if (!isPlayer) {
        if (this.walk.insideTram && this.walk.ridingTramId === tramId) {
          this.walk.insideTram = false;
          this.walk.seated = false;
          this.walk.seatKind = null;
          this.walk.ridingTramId = null;
          const ws = ahead ? ahead.s - 10 : (opp ? opp.s + 10 : this.walk.s);
          this.walk.s = ws;
          this.walk.x = ahead ? 2.4 : -6.2;
          this.walk.y = this.isPointOnConcretePlatform(this.walk.s, this.walk.x) ? 2.03 : 1.79;
        }
        if (ahead) {
          this.aheadTrams = this.aheadTrams.filter((a) => a.id !== tramId);
        } else if (opp) {
          this.oppositeTrams = this.oppositeTrams.filter((o) => o.id !== tramId);
        }
        this.pccFastTramIds.delete(tramId);
        this.sielCache.clear();
        this.logPccDecision('MANUAL', `Debug · Suppression ${tramId}`, 'Rame IA supprimée du réseau.');
        this.pushToast(`Debug : rame ${tramId} supprimée du réseau.`, 'INFO');
        return;
      }

      const donorAhead = this.aheadTrams[0];
      const donorOpp = !donorAhead ? this.oppositeTrams[0] : undefined;
      if (donorAhead || donorOpp) {
        const donorId = donorAhead ? donorAhead.id : donorOpp!.id;
        const prevCab = this.tram.activeCab;
        this.walk.ridingTramId = donorId;
        this.takeControlOfRidingAiTram();
        if (prevCab === 'A') {
          this.aheadTrams.pop();
        } else {
          this.oppositeTrams.pop();
        }
        this.sielCache.clear();
        this.logPccDecision(
          'MANUAL',
          'Debug · Suppression Rame Joueur',
          `Ancienne rame supprimée — bascule automatique sur ${donorId}.`
        );
        this.pushToast(`Debug : ancienne rame supprimée, prise de contrôle de ${donorId}.`, 'INFO');
      } else {
        this.teleportTramToStation(0);
        resetPlayerDoorsClosedLocked();
        this.tram.damaged = false;
        this.tram.damagedWorldEnd = undefined;
        this.sielCache.clear();
        this.pushToast('Debug : rame joueur réinitialisée à l’origine (aucune autre rame active).', 'INFO');
      }
      return;
    }

    if (action === 'RESET_AI') {
      if (isPlayer) {
        resetPlayerDoorsClosedLocked();
        this.tram.damaged = false;
        this.tram.damagedWorldEnd = undefined;
        this.activeIncident = null;
        this.activeRadioIncident = null;
        this.pendingStationIntervention = null;
        this.preparePlayerTramForAutopilot();
        if (this.playerRole === 'PASSENGER') {
          this.sandbox.aiPlayerTramAutopilot = true;
        }
        this.sielCache.clear();
        this.logPccDecision('MANUAL', 'Debug · Réinit. IA Joueur', 'IA et séquences de conduite réinitialisées.');
        this.pushToast('Debug : IA de votre rame réinitialisée.', 'INFO');
        return;
      }

      const ai = (ahead ?? opp)!;
      ai.speedMs = Math.min(ai.speedMs, 0);
      ai.braking = false;
      ai.doorState = 'CLOSED';
      ai.dwellTimer = 0;
      ai.delayTimer = 0;
      ai.delayedReason = null;
      ai.aiIncidentChoice = null;
      ai.aiCautionSpeedKmh = null;
      ai.aiCautionTimer = 0;
      ai.signalWaitSec = 0;
      ai.plannedHoldSec = 0;
      ai.closedStallSec = 0;
      ai.alightBeforeBoardPending = false;
      ai.damaged = false;
      ai.damagedWorldEnd = undefined;
      if (ai.turnaroundPhase === 'AT_DEPARTURE_PLATFORM' || ai.turnaroundPhase === 'IN_TIROIR') {
        ai.turnaroundTimer = 0;
        ai.returnDepartureSimSec = Math.min(ai.returnDepartureSimSec ?? now, now + 1);
      } else if (ai.turnaroundPhase === 'AT_ARRIVAL_PLATFORM') {
        ai.passengerCount = 0;
        ai.dwellTimer = 0;
      }
      this.sielCache.clear();
      this.logPccDecision('MANUAL', `Debug · Réinit. IA ${tramId}`, 'Timers, blocages et arrêts IA réinitialisés.');
      this.pushToast(`Debug : IA de ${tramId} réinitialisée.`, 'INFO');
      return;
    }

    if (action === 'RESET_FULL') {
      if (isPlayer) {
        resetPlayerDoorsClosedLocked();
        this.tram.powered = true;
        this.tram.headlights = false;
        this.tram.speedMs = 0;
        this.tram.speedKmh = 0;
        this.tram.throttleCommand = 0;
        this.tram.notch = 0;
        this.tram.isEmergencyBrake = false;
        this.tram.emergencyReason = null;
        this.tram.passengerAlarmActive = false;
        this.tram.damaged = false;
        this.tram.damagedWorldEnd = undefined;
        this.tram.onDepartureTrack = false;
        this.tram.terminusPhase = this.tram.activeCab === 'B' ? 'RETURN_READY' : 'NONE';
        this.tram.returnDepartureSimSec = null;
        this.tram.departureCountdownSec = null;
        this.tram.departureAuthorized = true;
        this.tram.lateralX = this.tram.activeCab === 'B' ? -3.6 : 0;
        this.tram.tailLateralX = this.tram.lateralX;
        this.activeIncident = null;
        this.activeRadioIncident = null;
        this.pendingStationIntervention = null;
        this.radioIncidentHoldTimer = 0;
        this.radioIncidentHoldReason = null;
        this.radioIncidentSpeedCapKmh = null;
        this.radioIncidentSpeedCapTimer = 0;
        this.playerPaceMode = 'NORMAL';
        this.pendingPlayerPaceMode = null;
        this.pendingPlayerPaceApplyAtSimSec = null;
        this.saeivPaceNotice = null;
        this.pccFastTramIds.delete('PLAYER');
        this.playerSkipNextStop = false;
        this.playerSkipTargetStationId = null;
        this.playerShortTurnStationId = null;
        this.playerRoutedToOrlyDepot = false;
        this.playerLockedToOrlyDepot = false;
        this.orlyDepotParkedNotified = false;
        this.pccRegulation.holdUntilNotice = false;
        this.pccRegulation.holdReason = null;
        this.pccRegulation.holdRemainingSec = 0;
        this.preparePlayerTramForAutopilot();
        this.sielCache.clear();
        this.logPccDecision(
          'MANUAL',
          'Debug · Réinit. complète Joueur',
          'Rame et toutes consignes de régulation remises à zéro.'
        );
        this.pushToast('Debug : rame et régulations réinitialisées intégralement.', 'INFO');
        return;
      }

      const ai = (ahead ?? opp)!;
      ai.speedMs = 0;
      ai.braking = false;
      ai.doorState = 'CLOSED';
      ai.dwellTimer = 0;
      ai.delayTimer = 0;
      ai.delayedReason = null;
      ai.aiIncidentChoice = null;
      ai.aiCautionSpeedKmh = null;
      ai.aiCautionTimer = 0;
      ai.signalWaitSec = 0;
      ai.plannedHoldSec = 0;
      ai.closedStallSec = 0;
      ai.damaged = false;
      ai.damagedWorldEnd = undefined;
      ai.paceMode = 'NORMAL';
      ai.recoveryRegulationMode = 'NONE';
      ai.recoveryHoldStopsLeft = 0;
      ai.skipNextStop = false;
      ai.skipTargetStationId = null;
      ai.skipTargetStationName = null;
      ai.shortTurnStationId = null;
      ai.shortTurnStationName = null;
      ai.provisionalShortTurnS = null;
      ai.retiringToOrlyDepot = false;
      ai.useDiagonalTurnout = false;
      ai.alightBeforeBoardPending = false;
      ai.turnaroundPhase = 'NONE';
      ai.turnaroundTimer = 0;
      ai.returnDepartureSimSec = null;
      ai.turnoutTargetS = null;
      this.pccFastTramIds.delete(tramId);
      if (ahead) {
        ahead.lateralX = 0;
        ahead.tailLateralX = 0;
        ahead.destinationLabel = this.getCanonicalForwardDest();
        ahead.scheduleLeadSec = getScheduledTimeAtPosition(this.stations, ahead.s) - now;
      } else if (opp) {
        opp.lateralX = -3.6;
        opp.tailLateralX = -3.6;
        opp.destinationLabel = this.getCanonicalReverseDest();
        opp.scheduleLeadSec = this.getOppScheduleElapsedAt(opp.s) - now;
      }
      this.sielCache.clear();
      this.logPccDecision(
        'MANUAL',
        `Debug · Réinit. complète ${tramId}`,
        'Rame, phase de retournement et toutes options de régulation réinitialisées.'
      );
      this.pushToast(`Debug : ${tramId} + régulations réinitialisées à zéro.`, 'INFO');
      return;
    }

    if (action === 'FORCE_DEPART') {
      if (isPlayer) {
        resetPlayerDoorsClosedLocked();
        this.tram.powered = true;
        this.tram.isEmergencyBrake = false;
        this.tram.emergencyReason = null;
        this.radioIncidentHoldTimer = 0;
        this.radioIncidentHoldReason = null;
        this.pccRegulation.holdUntilNotice = false;
        this.pccRegulation.holdReason = null;
        this.pccRegulation.holdRemainingSec = 0;
        this.tram.departureAuthorized = true;
        this.tram.departureCountdownSec = 0;
        this.tram.returnDepartureSimSec = now;
        const atPlat = this.findPlatformAtTram();
        if (atPlat) {
          if (this.tram.activeCab === 'A') {
            atPlat.served = true;
            this.nextStationIndex = Math.max(this.nextStationIndex, Math.min(this.stations.length - 1, atPlat.order));
          } else {
            this.returnServedIds.add(atPlat.id);
          }
        }
        this.tram.onDepartureTrack = false;
        this.tram.terminusPhase = this.tram.activeCab === 'B' ? 'RETURN_READY' : 'NONE';
        this.sielCache.clear();
        this.pushToast('Debug : départ immédiat forcé pour votre rame.', 'INFO');
        return;
      }

      const ai = (ahead ?? opp)!;
      ai.doorState = 'CLOSED';
      ai.dwellTimer = 0;
      ai.delayTimer = 0;
      ai.delayedReason = null;
      ai.plannedHoldSec = 0;
      ai.closedStallSec = 0;
      ai.turnaroundTimer = 0;
      ai.alightBeforeBoardPending = false;
      ai.returnDepartureSimSec = now;
      ai.turnaroundPhase = 'NONE';
      ai.useDiagonalTurnout = false;
      ai.turnoutTargetS = null;
      if (ahead) {
        ahead.lateralX = 0;
        ahead.tailLateralX = 0;
      } else if (opp) {
        opp.lateralX = -3.6;
        opp.tailLateralX = -3.6;
      }
      this.sielCache.clear();
      this.pushToast(`Debug : départ immédiat forcé pour ${tramId}.`, 'INFO');
      return;
    }

    if (action === 'REPAIR_DOORS') {
      if (isPlayer) {
        resetPlayerDoorsClosedLocked();
        this.tram.damaged = false;
        this.tram.damagedWorldEnd = undefined;
        this.tram.passengerAlarmActive = false;
        this.activeIncident = null;
        this.pushToast('Debug : caisse et toutes les portes réparées & verrouillées.', 'INFO');
        return;
      }
      const ai = (ahead ?? opp)!;
      ai.damaged = false;
      ai.damagedWorldEnd = undefined;
      ai.doorState = 'CLOSED';
      ai.dwellTimer = 0;
      ai.delayTimer = 0;
      if (ai.delayedReason?.includes('porte') || ai.delayedReason?.includes('endommag')) {
        ai.delayedReason = null;
      }
      this.pushToast(`Debug : portes et caisse de ${tramId} réparées.`, 'INFO');
      return;
    }

    if (action === 'REALIGN_TRACK') {
      if (isPlayer) {
        this.tram.onDepartureTrack = false;
        if (this.tram.activeCab === 'A') {
          this.tram.lateralX = 0;
          this.tram.tailLateralX = 0;
          if (this.tram.s > 20 && this.tram.s < this.getActiveTerminusS() - 60) {
            this.tram.terminusPhase = 'NONE';
          }
        } else {
          this.tram.lateralX = -3.6;
          this.tram.tailLateralX = -3.6;
          if (this.tram.s > 45 && this.tram.s < this.getActiveTerminusS() - 60) {
            this.tram.terminusPhase = 'RETURN_READY';
          }
        }
        this.pushToast('Debug : géométrie voie de votre rame réalignée.', 'INFO');
        return;
      }
      if (ahead) {
        ahead.useDiagonalTurnout = false;
        ahead.lateralX = this.getAheadTramCenterX(ahead, ahead.s);
        ahead.tailLateralX = this.getAheadTramCenterX(ahead, ahead.s - TRAM_LENGTH_M);
      } else if (opp) {
        opp.useDiagonalTurnout = false;
        opp.lateralX = this.getOppositeTramCenterX(opp, opp.s);
        opp.tailLateralX = this.getOppositeTramCenterX(opp, opp.s + TRAM_LENGTH_M);
      }
      this.pushToast(`Debug : trajectoire de ${tramId} réalignée sur voie.`, 'INFO');
      return;
    }

    if (action === 'TELEPORT_TO_TRAM') {
      if (isPlayer) {
        if (this.playerRole === 'DRIVER') {
          if (this.tram.controlMode !== 'DRIVING') {
            this.switchToCab(this.tram.activeCab);
          }
        } else {
          this.tram.controlMode = 'WALKING';
          const tramLen = this.getTramLengthM();
          const relS = tramLen * 0.5;
          const worldS = this.tram.s - relS;
          this.walk = {
            ...this.walk,
            insideTram: true,
            seated: true,
            seatKind: 'TRAM_SEAT',
            ridingTramId: 'PLAYER',
            ridingRelS: relS,
            ridingRelX: 0.55,
            moveForward: 0,
            moveStrafe: 0,
            s: worldS,
            x: this.tram.lateralX + 0.55,
            y: 2.04,
            yaw: this.tram.activeCab === 'A' ? 0 : Math.PI,
            pitch: 0,
          };
        }
        this.syncAudioStateNow(true);
        this.pushToast('Caméra / joueur téléporté dans votre rame.', 'INFO');
        return;
      }

      const tramLen = this.getTramLengthM();
      this.tram.controlMode = 'WALKING';
      if (ahead) {
        const relS = tramLen - 6.5;
        const worldS = ahead.s - relS;
        const centerX = this.getAheadTramCenterX(ahead, worldS);
        this.walk = {
          ...this.walk,
          insideTram: true,
          seated: true,
          seatKind: 'TRAM_SEAT',
          ridingTramId: ahead.id,
          ridingRelS: relS,
          ridingRelX: 0.55,
          moveForward: 0,
          moveStrafe: 0,
          s: worldS,
          x: centerX + 0.55,
          y: 2.04,
          yaw: 0,
          pitch: 0,
        };
      } else if (opp) {
        const relS = 6.5;
        const worldS = opp.s + relS;
        const centerX = this.getOppositeTramCenterX(opp, worldS);
        this.walk = {
          ...this.walk,
          insideTram: true,
          seated: true,
          seatKind: 'TRAM_SEAT',
          ridingTramId: opp.id,
          ridingRelS: relS,
          ridingRelX: -0.55,
          moveForward: 0,
          moveStrafe: 0,
          s: worldS,
          x: centerX - 0.55,
          y: 2.04,
          yaw: Math.PI,
          pitch: 0,
        };
      }
      this.syncAudioStateNow(true);
      this.pushToast(`Debug : caméra / joueur téléporté dans la rame ${tramId}.`, 'INFO');
    }
  }

  public pccDebugResetAllSignals() {
    this.faultedSignalIds.clear();
    this.faultCheckRolledIds.clear();
    this.strandedCheckRolledIds.clear();
    this.openSignalStrandedIxId = null;
    this.openSignalStrandedHonks = 0;
    this.blockingCarIxId = null;
    this.blockingCarTimer = 0;
    this.emergencyVehicleIxId = null;
    this.emergencyVehicleTimer = 0;
    this.pccOverrideSignalId = null;

    for (const ix of this.intersections) {
      ix.faultTimer = 0;
      ix.faultReason = null;
      ix.violationLogged = false;
      ix.preOpenTimer = 0;
      ix.preOpenRevTimer = 0;
      ix.sacExclamation = false;
      ix.sacExclamationActive = false;
      ix.vehicles = ix.vehicles.filter((v) => !v.strandedOnRails);
      ix.phase = 'ROAD_GREEN';
      ix.phaseTimer = 1.5;
      ix.tramActiveElapsed = 0;
      ix.r17 = ix.isT3aCrossing ? 'VERTICAL' : 'HORIZONTAL';
      if (ix.r17Rev !== undefined) {
        ix.r17Rev = 'HORIZONTAL';
      }
      ix.barrierCloseFrac = 0;
    }

    if (this.terminusSwitch) {
      this.terminusSwitch.occupiedTimer = 0;
      this.terminusSwitch.violationLogged = false;
    }
    if (this.originSwitch) {
      this.originSwitch.occupiedTimer = 0;
      this.originSwitch.violationLogged = false;
    }

    this.updateIntersections(0);
    this.updateTerminusSwitch(0);
    this.updateOriginSwitch(0);
    this.updateOrlyDepotSignal();
    this.updateT3aCrossing(0);
    this.sielCache.clear();
    this.logPccDecision(
      'MANUAL',
      'Debug · Réinit. tous les signaux',
      'Signaux R17, aiguillages, T3a et défauts recalculés.'
    );
    this.pushToast('Debug : tous les signaux ont été réinitialisés et recalculés.', 'INFO');
    audioEngine.playRadioChirp(false);
  }

  public pccManualSkipNextStop(tramId: string) {
    if (tramId === 'PLAYER') {
      if (this.playerSkipNextStop) {
        this.playerSkipNextStop = false;
        this.playerSkipTargetStationId = null;
        this.sielCache.clear();
        this.logPccDecision('MANUAL', 'Annulation saut arrêt · Rame Joueur', 'Desserte normale rétablie.');
        this.pushToast('Saut d’arrêt annulé sur votre rame.', 'INFO');
        audioEngine.playRadioChirp(false);
        return;
      }
      const activeTermSt = this.getActiveTerminusStation();
      let nextSt: RouteStation | null = null;
      if (this.tram.activeCab === 'A') {
        nextSt =
          this.stations.find(
            (st) =>
              !st.served &&
              st.s > this.tram.s - 2 &&
              st.id !== activeTermSt.id &&
              st.order < this.stations.length
          ) ?? null;
      } else {
        for (let i = this.stations.length - 1; i >= 0; i--) {
          const st = this.stations[i];
          if (
            !this.returnServedIds.has(st.id) &&
            st.s - 45 < this.tram.s + 2 &&
            st.id !== activeTermSt.id &&
            st.order > 1
          ) {
            nextSt = st;
            break;
          }
        }
      }
      if (!nextSt) {
        this.pushToast('Aucun arrêt intermédiaire à sauter avant le terminus.', 'WARNING');
        return;
      }
      this.playerSkipNextStop = true;
      this.playerSkipTargetStationId = nextSt.id;
      this.sielCache.clear();
      this.logPccDecision(
        'MANUAL',
        `Saut arrêt · Rame Joueur (${nextSt.name})`,
        `Arrêt à ${nextSt.name} supprimé sur ordre du PCC.`
      );
      this.pushToast(`Ordre PCC : votre rame ne marquera pas l’arrêt à ${nextSt.name}.`, 'WARNING');
      this.triggerAnnouncement(
        `Information voyageurs : sur ordre du poste de commandement, cette rame ne marquera pas l’arrêt à ${nextSt.name}.`,
        'ALERT'
      );
      audioEngine.playRadioChirp(true);
      return;
    }

    const ahead = this.aheadTrams.find((a) => a.id === tramId);
    if (ahead) {
      if ((ahead.turnaroundPhase ?? 'NONE') !== 'NONE') {
        this.pushToast(`Impossible : ${tramId} est en cours de retournement au terminus.`, 'WARNING');
        return;
      }
      if (ahead.skipNextStop) {
        ahead.skipNextStop = false;
        ahead.skipTargetStationId = null;
        ahead.skipTargetStationName = null;
        this.sielCache.clear();
        this.logPccDecision('MANUAL', `Annulation saut arrêt · ${tramId}`, 'Desserte normale rétablie sur Voie 1.');
        this.pushToast(`Saut d’arrêt annulé sur ${tramId}.`, 'INFO');
        return;
      }
      const termS = ahead.provisionalShortTurnS ?? this.getLineTerminusS();
      const nextSt =
        this.stations.find(
          (st) =>
            st.id !== ahead.lastServedStationId &&
            st.s >= ahead.s - 2 &&
            st.s < termS - 12 &&
            st.order < this.stations.length
        ) ?? null;
      if (!nextSt) {
        this.pushToast(`Aucun arrêt intermédiaire à sauter devant ${tramId}.`, 'WARNING');
        return;
      }
      ahead.skipNextStop = true;
      ahead.skipTargetStationId = nextSt.id;
      ahead.skipTargetStationName = nextSt.name;
      this.sielCache.clear();
      this.logPccDecision(
        'MANUAL',
        `Saut arrêt · ${tramId} (${nextSt.name})`,
        `Passage sans arrêt à ${nextSt.name} ordonné sur Voie 1.`
      );
      this.pushToast(`${tramId} ne marquera pas l’arrêt à ${nextSt.name}.`, 'INFO');
      audioEngine.playRadioChirp(false);
      return;
    }

    const opp = this.oppositeTrams.find((o) => o.id === tramId);
    if (opp) {
      if ((opp.turnaroundPhase ?? 'NONE') !== 'NONE') {
        this.pushToast(`Impossible : ${tramId} est en cours de retournement au terminus.`, 'WARNING');
        return;
      }
      if (opp.skipNextStop) {
        opp.skipNextStop = false;
        opp.skipTargetStationId = null;
        opp.skipTargetStationName = null;
        this.sielCache.clear();
        this.logPccDecision('MANUAL', `Annulation saut arrêt · ${tramId}`, 'Desserte normale rétablie sur Voie 2.');
        this.pushToast(`Saut d’arrêt annulé sur ${tramId}.`, 'INFO');
        return;
      }
      const termS = opp.provisionalShortTurnS ?? 0;
      let nextSt: RouteStation | null = null;
      for (let i = this.stations.length - 1; i >= 0; i--) {
        const st = this.stations[i];
        if (
          st.id !== opp.lastServedStationId &&
          st.s - 45 <= opp.s + 2 &&
          st.s > termS + 12 &&
          st.order > 1
        ) {
          nextSt = st;
          break;
        }
      }
      if (!nextSt) {
        this.pushToast(`Aucun arrêt intermédiaire à sauter devant ${tramId}.`, 'WARNING');
        return;
      }
      opp.skipNextStop = true;
      opp.skipTargetStationId = nextSt.id;
      opp.skipTargetStationName = nextSt.name;
      this.sielCache.clear();
      this.logPccDecision(
        'MANUAL',
        `Saut arrêt · ${tramId} (${nextSt.name})`,
        `Passage sans arrêt à ${nextSt.name} ordonné sur Voie 2.`
      );
      this.pushToast(`${tramId} ne marquera pas l’arrêt à ${nextSt.name}.`, 'INFO');
      audioEngine.playRadioChirp(false);
    }
  }

  public pccManualSetTramProvisionalTerminus(tramId: string, stationId: string | null) {
    if (tramId === 'PLAYER') {
      if (!stationId) {
        if (!this.playerShortTurnStationId) return;
        this.playerShortTurnStationId = null;
        const lineTermSt = this.getLineTerminusStation();
        const platStartS = lineTermSt.s - 46;
        this.terminusSwitch = {
          id: `term-sw-${lineTermSt.id}`,
          name: `Aiguille Terminus ${lineTermSt.name}`,
          s: platStartS - 50,
          switchStartS: platStartS - 30,
          switchEndS: platStartS,
          aspect: this.pccRegulation.mode === 'PROVISIONAL_TERMINUS' ? 'ORANGE_DIAGONAL' : 'GREEN_VERTICAL',
          occupiedTimer: 0,
          directToDeparture: this.pccRegulation.mode === 'PROVISIONAL_TERMINUS',
          violationLogged: false,
        };
        this.terminusApproachRolled = this.pccRegulation.mode === 'PROVISIONAL_TERMINUS';
        this.restoreLineOriginSwitchGeometry();
        this.telemetry.totalStations =
          this.tram.activeCab === 'A'
            ? lineTermSt.order
            : this.stations.length;
        this.sielCache.clear();
        this.logPccDecision(
          'MANUAL',
          'Levée TP individuel · Rame Joueur',
          `Rame replacée jusqu’au terminus ${lineTermSt.name}.`
        );
        this.pushToast('Terminus provisoire individuel levé sur votre rame.', 'INFO');
        audioEngine.playRadioChirp(false);
        return;
      }

      const target = this.stationById.get(stationId);
      if (!target) return;
      if (this.tram.activeCab === 'A') {
        if (target.s <= this.tram.s + 35 || target.order >= this.stations.length) {
          this.pushToast(
            `Impossible de placer un terminus provisoire derrière votre rame (${target.name}).`,
            'WARNING'
          );
          return;
        }
      } else {
        if (target.s - 45 >= this.tram.s - 35 || target.order <= 1) {
          this.pushToast(
            `Impossible de placer un terminus provisoire derrière votre rame (${target.name}).`,
            'WARNING'
          );
          return;
        }
      }

      this.playerShortTurnStationId = target.id;
      if (this.tram.activeCab === 'A') {
        const platStartS = target.s - 46;
        this.terminusSwitch = {
          id: `term-sw-player-${target.id}`,
          name: `Aiguille Terminus Provisoire ${target.name}`,
          s: platStartS - 50,
          switchStartS: platStartS - 30,
          switchEndS: platStartS,
          aspect: 'ORANGE_DIAGONAL',
          occupiedTimer: 0,
          directToDeparture: true,
          violationLogged: false,
        };
        this.terminusApproachRolled = true;
        this.terminusSwitchNotified = false;
        this.telemetry.totalStations = target.order;
      } else {
        this.originSwitch = {
          id: `orig-sw-player-${target.id}`,
          name: `Aiguille Terminus Provisoire ${target.name}`,
          s: target.s + 76,
          switchStartS: target.s + 54,
          switchEndS: target.s + 24,
          aspect: 'ORANGE_DIAGONAL',
          occupiedTimer: 0,
          directToDeparture: true,
          violationLogged: false,
        };
        this.originApproachRolled = true;
        this.originSwitchNotified = false;
        this.telemetry.totalStations = Math.max(1, this.stations.length - target.order + 1);
      }
      this.sielCache.clear();
      this.logPccDecision(
        'MANUAL',
        `TP individuel · Rame Joueur → ${target.name}`,
        `Retournement partiel programmé uniquement pour votre rame à ${target.name}.`
      );
      this.pushToast(`Terminus provisoire individuel fixé à ${target.name} pour votre rame.`, 'WARNING');
      this.triggerAnnouncement(
        `Information voyageurs : exceptionnellement, ce tramway a pour terminus ${target.name}.`,
        'ALERT'
      );
      audioEngine.playRadioChirp(true);
      return;
    }

    const ahead = this.aheadTrams.find((a) => a.id === tramId);
    if (ahead) {
      if (!stationId) {
        ahead.shortTurnStationId = null;
        ahead.shortTurnStationName = null;
        ahead.provisionalShortTurnS = null;
        ahead.useDiagonalTurnout = false;
        ahead.turnoutTargetS = null;
        ahead.destinationLabel = this.getCanonicalForwardDest();
        this.sielCache.clear();
        this.logPccDecision('MANUAL', `Levée TP individuel · ${tramId}`, 'Mission rétablie jusqu’au terminus normal.');
        this.pushToast(`Terminus provisoire individuel annulé sur ${tramId}.`, 'INFO');
        audioEngine.playRadioChirp(false);
        return;
      }
      const target = this.stationById.get(stationId);
      if (!target || target.s <= ahead.s + 25 || target.order >= this.stations.length) {
        this.pushToast(
          `Impossible : ${target?.name ?? 'station'} se trouve déjà derrière ou au niveau de ${tramId}.`,
          'WARNING'
        );
        return;
      }
      ahead.shortTurnStationId = target.id;
      ahead.shortTurnStationName = target.name;
      ahead.provisionalShortTurnS = target.s;
      ahead.turnoutTargetS = target.s;
      ahead.useDiagonalTurnout = true;
      ahead.destinationLabel = `Terminus prov. ${this.getCanonicalStationDest(target)}`;
      this.sielCache.clear();
      this.logPccDecision(
        'MANUAL',
        `TP individuel · ${tramId} → ${target.name}`,
        `Retournement partiel Voie 1→Voie 2 à ${target.name} uniquement pour ${tramId}.`
      );
      this.pushToast(`TP individuel à ${target.name} appliqué à ${tramId}.`, 'INFO');
      audioEngine.playRadioChirp(true);
      return;
    }

    const opp = this.oppositeTrams.find((o) => o.id === tramId);
    if (opp) {
      if (!stationId) {
        opp.shortTurnStationId = null;
        opp.shortTurnStationName = null;
        opp.provisionalShortTurnS = null;
        opp.useDiagonalTurnout = false;
        opp.turnoutTargetS = null;
        opp.destinationLabel = this.getCanonicalReverseDest();
        this.sielCache.clear();
        this.logPccDecision('MANUAL', `Levée TP individuel · ${tramId}`, 'Mission rétablie jusqu’au terminus normal.');
        this.pushToast(`Terminus provisoire individuel annulé sur ${tramId}.`, 'INFO');
        audioEngine.playRadioChirp(false);
        return;
      }
      const target = this.stationById.get(stationId);
      if (!target || target.s - 45 >= opp.s - 25 || target.order <= 1) {
        this.pushToast(
          `Impossible : ${target?.name ?? 'station'} se trouve déjà derrière ou au niveau de ${tramId}.`,
          'WARNING'
        );
        return;
      }
      opp.shortTurnStationId = target.id;
      opp.shortTurnStationName = target.name;
      opp.provisionalShortTurnS = target.s;
      opp.turnoutTargetS = target.s;
      opp.useDiagonalTurnout = true;
      opp.destinationLabel = `Terminus prov. ${this.getCanonicalStationDest(target)}`;
      this.sielCache.clear();
      this.logPccDecision(
        'MANUAL',
        `TP individuel · ${tramId} → ${target.name}`,
        `Retournement partiel Voie 2→Voie 1 à ${target.name} uniquement pour ${tramId}.`
      );
      this.pushToast(`TP individuel à ${target.name} appliqué à ${tramId}.`, 'INFO');
      audioEngine.playRadioChirp(true);
    }
  }

  public pccManualToggleLocalInterruption() {
    if (
      this.pccRegulation.mode === 'TRAFFIC_INTERRUPTED' &&
      this.interruptionZoneMinS !== null &&
      this.interruptionZoneMaxS !== null
    ) {
      this.pccRegulation.mode = 'NORMAL';
      this.pccRegulation.reason = null;
      this.pccRegulation.interruptionRemainingSec = 0;
      this.pccRegulation.interruptionHoldSignalId = null;
      this.pccRegulation.interruptionElements = [];
      this.clearLocalInterruptionState();
      this.interruptionResumeSimSec = null;
      if (this.activeIncident?.startsWith('TRAFIC INTERROMPU')) {
        this.activeIncident = null;
      }
      this.logPccDecision(
        'MANUAL',
        'Levée coupure locale parcelle',
        'Section réouverte et suppression des retournements provisoires.'
      );
      this.pushToast('Coupure locale levée : reprise normale sur la section.', 'INFO');
      this.triggerAnnouncement(
        `Information trafic : la circulation reprend normalement sur l’ensemble de la ligne ${this.lineId}.`,
        'ALERT'
      );
      audioEngine.playRadioChirp(false);
    } else {
      const durSec = 900;
      const atPlat = this.findPlatformAtTram();
      const nearSt =
        atPlat ??
        this.stations.find((st) => st.s >= this.tram.s - 25) ??
        this.stations[0];
      const sectorLabel = nearSt?.name ?? `Ligne ${this.lineId}`;
      this.triggerLocalParcelleInterruption(
        `Coupure locale PCC · ${sectorLabel}`,
        this.tram.s,
        durSec,
        `Zone coupée PCC (${sectorLabel})`
      );
      this.pushToast(
        `Coupure locale activée sur la parcelle (${sectorLabel}). Retournements en diagonale engagés.`,
        'CRITICAL'
      );
      this.triggerAnnouncement(
        `Attention voyageurs : suite à un incident sur cette section, le trafic est interrompu localement autour de ${sectorLabel}.`,
        'ALERT'
      );
      audioEngine.playRadioChirp(true);
    }
  }

  public pccToggleStationSectionInterruption(stationId: string) {
    const st = this.stationById.get(stationId);
    if (!st) return;

    const alreadyCutHere =
      this.pccRegulation.mode === 'TRAFFIC_INTERRUPTED' &&
      this.interruptionZoneMinS !== null &&
      this.interruptionZoneMaxS !== null &&
      st.s >= this.interruptionZoneMinS - 65 &&
      st.s <= this.interruptionZoneMaxS + 65;

    if (alreadyCutHere) {
      this.pccRegulation.mode = 'NORMAL';
      this.pccRegulation.reason = null;
      this.pccRegulation.interruptionRemainingSec = 0;
      this.pccRegulation.interruptionHoldSignalId = null;
      this.pccRegulation.interruptionElements = [];
      this.clearLocalInterruptionState();
      this.interruptionResumeSimSec = null;
      if (this.activeIncident?.startsWith('TRAFIC INTERROMPU')) {
        this.activeIncident = null;
      }
      this.logPccDecision(
        'MANUAL',
        `Réouverture section · ${st.name}`,
        `Coupure partielle levée autour de ${st.name} ; reprise des liaisons normales.`
      );
      this.pushToast(`Section autour de ${st.name} réouverte au trafic.`, 'INFO');
      this.triggerAnnouncement(
        `Information trafic : la circulation reprend normalement autour de ${st.name} sur la ligne ${this.lineId}.`,
        'ALERT'
      );
      audioEngine.playRadioChirp(false);
      return;
    }

    const durSec = 900;
    this.triggerLocalParcelleInterruption(
      `Coupure partielle PCC · ${st.name}`,
      st.s,
      durSec,
      `Section fermée (${st.name})`
    );
    this.pushToast(
      `Section interrompue autour de ${st.name} : retournements provisoires engagés de part et d’autre.`,
      'CRITICAL'
    );
    this.triggerAnnouncement(
      `Attention voyageurs : le trafic est momentanément interrompu au secteur ${st.name}. Des terminus provisoires sont mis en place de part et d’autre.`,
      'ALERT'
    );
    audioEngine.playRadioChirp(true);
  }

  public pccSetStationClosed(stationId: string, closed?: boolean) {
    const st = this.stationById.get(stationId);
    if (!st) return;
    const isFinalOrig = st.order === 1;
    const isFinalTerm = st.order === this.stations.length;
    if (isFinalOrig || isFinalTerm) {
      this.pushToast(
        `Impossible de fermer le terminus principal ${st.name} aux arrêts.`,
        'WARNING'
      );
      return;
    }
    const nextClosed = closed !== undefined ? closed : !this.closedStationIds.has(stationId);
    if (nextClosed) {
      this.closedStationIds.add(stationId);
      this.logPccDecision(
        'MANUAL',
        `Fermeture station · ${st.name}`,
        'Passage sans arrêt de toutes les rames et affichage SIEL fermé.'
      );
      this.pushToast(`Station ${st.name} fermée : passage sans arrêt des rames.`, 'WARNING');
      this.triggerAnnouncement(
        `Information voyageurs : la station ${st.name} est temporairement fermée, aucun arrêt ne sera effectué.`,
        'ALERT'
      );
    } else {
      this.closedStationIds.delete(stationId);
      this.logPccDecision(
        'MANUAL',
        `Réouverture station · ${st.name}`,
        'Desserte commerciale normale rétablie.'
      );
      this.pushToast(`Station ${st.name} réouverte à la desserte.`, 'INFO');
    }
    this.sielCache.clear();
    audioEngine.playRadioChirp(nextClosed);
  }

  public pccStationHoldAction(stationId: string, action: 'HOLD_60' | 'RELEASE') {
    const st = this.stationById.get(stationId);
    if (!st) return;
    let count = 0;

    if (Math.abs(this.tram.s - st.s) <= 65 || Math.abs(this.tram.s - (st.s - 45)) <= 65) {
      this.pccManualHoldOrReleaseTram('PLAYER', action);
      count++;
    }
    for (const a of this.aheadTrams) {
      if (Math.abs(a.s - st.s) <= 65) {
        this.pccManualHoldOrReleaseTram(a.id, action);
        count++;
      }
    }
    for (const o of this.oppositeTrams) {
      if (Math.abs(o.s - (st.s - 45)) <= 65 || Math.abs(o.s - st.s) <= 65) {
        this.pccManualHoldOrReleaseTram(o.id, action);
        count++;
      }
    }

    if (action === 'HOLD_60') {
      this.stationSignalOverrides.set(stationId, 'HOLD_RED');
      this.logPccDecision(
        'MANUAL',
        `Retenue station · ${st.name}`,
        `Maintien à quai (+60 s) et signal de sortie maintenu fermé (${count} rame(s)).`
      );
      this.pushToast(`Retenue +60 s et signal bloqué appliqués à ${st.name}.`, 'WARNING');
    } else {
      if (this.stationSignalOverrides.get(stationId) === 'HOLD_RED') {
        this.stationSignalOverrides.delete(stationId);
      }
      this.logPccDecision(
        'MANUAL',
        `Libération station · ${st.name}`,
        `Retenues à quai et blocage signal levés (${count} rame(s)).`
      );
      this.pushToast(`Libération des rames à ${st.name}.`, 'INFO');
    }
    this.sielCache.clear();
    audioEngine.playRadioChirp(action === 'HOLD_60');
  }

  public pccStationSignalControl(
    stationId: string,
    mode: 'AUTO' | 'FORCE_OPEN' | 'HOLD_RED'
  ) {
    const st = this.stationById.get(stationId);
    if (!st) return;
    if (mode === 'AUTO') {
      this.stationSignalOverrides.delete(stationId);
      this.logPccDecision(
        'MANUAL',
        `Signaux Auto · ${st.name}`,
        'Signalisation entrée/sortie de station remise en gestion automatique SAC.'
      );
      this.pushToast(`Signaux de ${st.name} rétablis en mode automatique.`, 'INFO');
    } else if (mode === 'FORCE_OPEN') {
      this.stationSignalOverrides.set(stationId, 'FORCE_OPEN');
      this.logPccDecision(
        'MANUAL',
        `Ouverture forcée · ${st.name}`,
        'Signaux entrée/sortie de station forcés à voie libre.'
      );
      this.pushToast(`Signaux de ${st.name} forcés au vert.`, 'INFO');
    } else {
      this.stationSignalOverrides.set(stationId, 'HOLD_RED');
      this.logPccDecision(
        'MANUAL',
        `Maintien rouge · ${st.name}`,
        'Signaux de protection maintenus fermés (barre horizontale) en station.'
      );
      this.pushToast(`Signaux de ${st.name} maintenus fermés.`, 'WARNING');
    }
    this.updateIntersections(0);
    this.sielCache.clear();
    audioEngine.playRadioChirp(mode === 'HOLD_RED');
  }

  public pccStationCrowdAction(stationId: string, action: 'EVACUATE' | 'SURGE') {
    const st = this.stationById.get(stationId);
    if (!st) return;
    if (action === 'EVACUATE') {
      st.platformPassengers = 0;
      this.logPccDecision(
        'MANUAL',
        `Évacuation quai · ${st.name}`,
        'Quai évacué par les équipes d’exploitation.'
      );
      this.pushToast(`Quais de ${st.name} évacués.`, 'INFO');
    } else {
      st.platformPassengers = Math.min(260, (st.platformPassengers ?? 25) + 65);
      this.logPccDecision(
        'MANUAL',
        `Affluence accrue · ${st.name}`,
        `Flux voyageurs augmenté à ${st.platformPassengers} personnes en attente.`
      );
      this.pushToast(`Forte affluence injectée à ${st.name} (${st.platformPassengers} voy.).`, 'WARNING');
    }
    this.sielCache.clear();
  }

  public pccStationAnnouncement(
    stationId: string,
    preset: 'PERTURBATION' | 'RETARD' | 'EVACUATION' | 'NORMAL'
  ) {
    const st = this.stationById.get(stationId);
    if (!st) return;
    let msg = '';
    if (preset === 'PERTURBATION') {
      msg = `Information station ${st.name} : suite à un incident d’exploitation, la circulation est perturbée sur la ligne ${this.lineId}.`;
    } else if (preset === 'RETARD') {
      msg = `Annonce quai ${st.name} : des retards ponctuels sont à prévoir. Merci de votre patience.`;
    } else if (preset === 'EVACUATION') {
      msg = `Attention en station ${st.name} : nous vous demandons d’évacuer immédiatement les quais sur instruction du poste de commandement.`;
    } else {
      msg = `Information station ${st.name} : le trafic redevient normal sur la ligne ${this.lineId}.`;
    }
    this.triggerAnnouncement(msg, 'ALERT');
    const stSource: SpeechSourceSpec = {
      kind: 'STATION_PA',
      worldS: st.s,
      worldX: -5.4,
      maxDistM: 130,
    };
    audioEngine.speakAnnouncement(msg, true, false, 0.95, stSource);
    this.logPccDecision('MANUAL', `Annonce quai · ${st.name}`, msg);
    this.pushToast(`Annonce diffusée sur les quais de ${st.name}.`, 'INFO');
  }

  public pccStationIncidentAction(
    stationId: string,
    kind: 'BAGAGE_OUBLIE' | 'MALAISE_VOYAGEUR' | 'DEFAUT_SIGNAL' | 'CLEAR'
  ) {
    const st = this.stationById.get(stationId);
    if (!st) return;
    if (kind === 'CLEAR') {
      this.stationIncidents.delete(stationId);
      for (const ix of this.intersections) {
        if (ix.stationId === stationId) {
          ix.faultTimer = 0;
          ix.faultReason = null;
        }
      }
      if (this.stationSignalOverrides.get(stationId) === 'HOLD_RED') {
        this.stationSignalOverrides.delete(stationId);
      }
      this.visibleIncidents = this.visibleIncidents.filter(
        (sc) => Math.abs(sc.s - st.s) > 45 || sc.kind === 'CRASH_DEBRIS'
      );
      this.sielCache.clear();
      this.logPccDecision('MANUAL', `Fin d’incident · ${st.name}`, 'Incident local levé en station.');
      this.pushToast(`Incident levé en station ${st.name}.`, 'INFO');
      audioEngine.playRadioChirp(false);
      return;
    }

    if (kind === 'BAGAGE_OUBLIE') {
      this.stationIncidents.set(stationId, 'Bagage oublié en station');
      this.visibleIncidents.push({
        id: `st-inc-${this.bannerSeq++}`,
        incidentKind: 'COLIS_SUSPECT',
        kind: 'POLICE_INTERVENTION',
        s: st.s + 6,
        lateralX: -5.2,
        phase: 'CLEARING',
        remainingSec: 240,
        totalSec: 240,
        label: `Périmètre sécurité · ${st.name}`,
      });
      this.triggerLocalParcelleInterruption(
        `Bagage oublié · ${st.name}`,
        st.s,
        900,
        `Bagage suspect (${st.name})`
      );
      this.pushToast(`Bagage oublié déclenché à ${st.name} : section interrompue.`, 'CRITICAL');
      this.triggerAnnouncement(
        `Attention voyageurs : en raison d’un bagage oublié à ${st.name}, le trafic est interrompu dans ce secteur.`,
        'ALERT'
      );
    } else if (kind === 'MALAISE_VOYAGEUR') {
      this.stationIncidents.set(stationId, 'Malaise voyageur · Secours sur quai');
      this.visibleIncidents.push({
        id: `st-inc-${this.bannerSeq++}`,
        incidentKind: 'MALAISE_VOYAGEUR',
        kind: 'SAMU_AMBULANCE',
        s: st.s - 4,
        lateralX: -5.2,
        phase: 'CLEARING',
        remainingSec: 120,
        totalSec: 120,
        label: `Secours SAMU · ${st.name}`,
      });
      this.pccStationHoldAction(stationId, 'HOLD_60');
      this.pushToast(`Malaise voyageur signalé à ${st.name} (secours sur quai).`, 'WARNING');
      this.triggerAnnouncement(
        `Information trafic : intervention des secours pour un malaise voyageur en station ${st.name}.`,
        'ALERT'
      );
    } else if (kind === 'DEFAUT_SIGNAL') {
      this.stationIncidents.set(stationId, 'Défaut signalisation en station');
      for (const ix of this.intersections) {
        if (ix.stationId === stationId) {
          ix.faultTimer = 45;
          ix.faultReason = `Défaut signalisation PCC (${st.name})`;
        }
      }
      this.pushToast(`Défaut de signalisation injecté à ${st.name} (45 s).`, 'WARNING');
    }
    this.sielCache.clear();
    audioEngine.playRadioChirp(true);
  }

  public pccTramExtraAction(
    tramId: string,
    action: 'HOLD_30' | 'EVACUATE_HLP' | 'RADIO_CALL'
  ) {
    const now = this.telemetry.simTimeSec;
    if (action === 'HOLD_30') {
      if (tramId === 'PLAYER') {
        if (this.tram.returnDepartureSimSec != null && this.tram.terminusPhase !== 'NONE') {
          this.tram.returnDepartureSimSec += 30;
          this.tram.departureCountdownSec = Math.max(
            0,
            Math.round(this.tram.returnDepartureSimSec - now)
          );
        } else {
          this.pccRegulation.holdUntilNotice = true;
          this.pccRegulation.holdReason = 'Ordre manuel PCC (+30 s)';
          this.pccRegulation.holdRemainingSec += 30;
        }
        this.logPccDecision('MANUAL', 'Retenue +30 s · Rame Joueur', 'Temporisation courte appliquée.');
        this.pushToast('PCC Régulation : Retenue +30 s appliquée à votre rame.', 'WARNING');
      } else {
        const ai =
          this.aheadTrams.find((a) => a.id === tramId) ??
          this.oppositeTrams.find((o) => o.id === tramId);
        if (ai) {
          if (ai.returnDepartureSimSec != null && (ai.turnaroundPhase ?? 'NONE') !== 'NONE') {
            ai.returnDepartureSimSec += 30;
          } else {
            ai.dwellTimer = Math.max(ai.dwellTimer, 0) + 30;
          }
          ai.plannedHoldSec = (ai.plannedHoldSec ?? 0) + 30;
          ai.delayedReason = 'Régulation PCC : retenue +30 s';
          this.logPccDecision('MANUAL', `Retenue +30 s · ${tramId}`, 'Temporisation courte appliquée.');
          this.pushToast(`Rame ${tramId} retenue +30 s par le PCC.`, 'INFO');
        }
      }
      audioEngine.playRadioChirp(true);
      return;
    }

    if (action === 'EVACUATE_HLP') {
      if (tramId === 'PLAYER') {
        this.evacuatedEmptyRun = !this.evacuatedEmptyRun;
        if (this.evacuatedEmptyRun) {
          this.tram.passengerCount = 0;
          this.logPccDecision('MANUAL', 'Évacuation HLP · Rame Joueur', 'Rame vidée, mise en haut-le-pied (sans voyageurs).');
          this.pushToast('Rame Joueur passée en HLP (évacuation voyageurs).', 'WARNING');
          this.triggerAnnouncement(
            'Information voyageurs : ce tramway ne prend plus de voyageurs. Merci de descendre à quai.',
            'ALERT'
          );
        } else {
          this.logPccDecision('MANUAL', 'Reprise commerciale · Rame Joueur', 'Rame replacée en service voyageurs.');
          this.pushToast('Rame Joueur remise en service commercial.', 'INFO');
        }
      } else {
        const ai =
          this.aheadTrams.find((a) => a.id === tramId) ??
          this.oppositeTrams.find((o) => o.id === tramId);
        if (ai) {
          const makeHlp = ai.destinationLabel !== 'HLP · Sans voyageurs';
          if (makeHlp) {
            ai.passengerCount = 0;
            ai.destinationLabel = 'HLP · Sans voyageurs';
            ai.delayedReason = 'Rame évacuée HLP par PCC';
            this.logPccDecision('MANUAL', `Évacuation HLP · ${tramId}`, 'Voyageurs débarqués, rame sans service commercial.');
            this.pushToast(`${tramId} évacuée en haut-le-pied (HLP).`, 'WARNING');
          } else {
            ai.destinationLabel = this.aheadTrams.some((a) => a.id === tramId)
              ? this.getCanonicalForwardDest()
              : this.getCanonicalReverseDest();
            ai.delayedReason = null;
            this.logPccDecision('MANUAL', `Reprise commerciale · ${tramId}`, 'Rame remise en service voyageurs.');
            this.pushToast(`${tramId} remise en service voyageurs.`, 'INFO');
          }
        }
      }
      this.sielCache.clear();
      audioEngine.playRadioChirp(true);
      return;
    }

    if (action === 'RADIO_CALL') {
      if (tramId === 'PLAYER') {
        this.callPcc(false);
      } else {
        this.pccMessage = {
          id: this.bannerSeq++,
          text: `CONTACT RADIO · ${tramId} : « Bien reçu PCC, rame sous contrôle, RAS sur le parcours. »`,
          expiresAt: now + 7,
        };
        this.logPccDecision('MANUAL', `Appel radio · ${tramId}`, 'Contrôle radio effectué avec le conducteur.');
        this.pushToast(`Liaison radio établie avec ${tramId}.`, 'INFO');
        audioEngine.playRadioChirp(false);
      }
    }
  }

  public pccManualToggleTrafficInterruption() {
    if (this.pccRegulation.mode === 'TRAFFIC_INTERRUPTED') {
      this.pccRegulation.mode = 'NORMAL';
      this.pccRegulation.reason = null;
      this.pccRegulation.interruptionRemainingSec = 0;
      this.pccRegulation.interruptionHoldSignalId = null;
      this.pccRegulation.interruptionElements = [];
      this.clearLocalInterruptionState();
      this.interruptionResumeSimSec = null;
      this.tram.damaged = false;
      this.tram.damagedWorldEnd = undefined;
      for (const a of this.aheadTrams) { if (a.damaged) { a.damaged = false; a.damagedWorldEnd = undefined; a.delayTimer = 0; a.delayedReason = null; } }
      for (const o of this.oppositeTrams) { if (o.damaged) { o.damaged = false; o.damagedWorldEnd = undefined; o.delayTimer = 0; o.delayedReason = null; } }
      this.visibleIncidents = this.visibleIncidents.filter((v) => v.kind !== 'CRASH_DEBRIS');
      if (this.activeIncident?.startsWith('TRAFIC INTERROMPU')) {
        this.activeIncident = null;
      }
      this.logPccDecision('MANUAL', 'Reprise manuelle du trafic', 'Interruption générale levée par le régulateur PCC.');
      this.pushToast('Reprise générale du trafic ordonnée par le PCC.', 'INFO');
      this.triggerAnnouncement(`Information trafic : le trafic reprend progressivement sur l’ensemble de la ligne ${this.lineId}.`, 'ALERT');
      audioEngine.playRadioChirp(false);
    } else {
      const durationSec = 1200;
      this.clearLocalInterruptionState();
      this.interruptionResumeSimSec = this.telemetry.simTimeSec + durationSec;
      this.pccRegulation = {
        ...this.pccRegulation,
        mode: 'TRAFFIC_INTERRUPTED',
        reason: 'Interruption générale décidée depuis PCC',
        interruptionRemainingSec: durationSec,
        interruptionHoldSignalId: null,
        interruptionElements: [],
        disruptionAnnouncedCount: this.pccRegulation.disruptionAnnouncedCount + 1,
      };
      this.logPccDecision('MANUAL', `Interruption générale ${this.lineId}`, 'Toutes les rames maintenues à l’arrêt en sécurité.');
      this.pushToast(`Interruption générale du trafic ${this.lineId} activée.`, 'CRITICAL');
      this.triggerAnnouncement(`Attention voyageurs : le trafic est momentanément interrompu sur l’ensemble de la ligne ${this.lineId}.`, 'ALERT');
      audioEngine.playRadioChirp(true);
    }
  }

  public pccManualClearDisruptions() {
    this.clearAllSandboxIncidents();
    this.logPccDecision(
      'MANUAL',
      'Remise à zéro incidents',
      'Retenues, défauts signaux et messages de perturbation effacés.'
    );
  }

  private updateVisibleIncidents(dt: number) {
    const tickRate = this.radioIncidentHoldTimer > 0 && this.tram.speedKmh >= 1.5 ? 0.25 : 1.0;

    for (let i = this.visibleIncidents.length - 1; i >= 0; i--) {
      const sc = this.visibleIncidents[i];

      // Alerte visuelle si un véhicule utilitaire bloque encore le gabarit voie 1 (sans frein forcé)
      if (
        sc.kind === 'BLOCKING_VEHICLE' &&
        this.tram.activeCab === 'A' &&
        Math.abs(sc.lateralX) < 1.85 &&
        sc.s - this.tram.s > 0.5 &&
        sc.s - this.tram.s < 9.5 &&
        this.tram.speedKmh > 1 &&
        this.obstacleWarnCooldownSec <= 0
      ) {
        this.obstacleWarnCooldownSec = 3.0;
        this.pushToast('Obstacle sur voie : véhicule utilitaire sur gabarit — klaxonnez (H).', 'WARNING');
      }

      if (sc.phase === 'PROBLEM') {
        if (sc.s < this.tram.s - 65) {
          this.visibleIncidents.splice(i, 1);
        }
        continue;
      }

      sc.remainingSec = Math.max(0, sc.remainingSec - dt * tickRate);

      // Animation réaliste du véhicule utilitaire qui dégage progressivement hors des rails
      if (sc.kind === 'BLOCKING_VEHICLE' && sc.phase === 'CLEARING') {
        const progress = 1 - sc.remainingSec / Math.max(1, sc.totalSec);
        if (sc.totalSec === 14) {
          // Option "Franchir au pas" : se déporte légèrement à 2.45m pour laisser passer à 15 km/h
          sc.lateralX = 0.72 + Math.min(1, progress * 2.5) * 1.73;
        } else if (progress > 0.52) {
          const exitT = Math.min(1, (progress - 0.52) / 0.48);
          sc.lateralX = 0.72 + exitT * 6.8;
        }
      }

      if (sc.remainingSec <= 0) {
        this.visibleIncidents.splice(i, 1);
      }
    }
  }
}

function nextStationConn(conns: string[]): string {
  return conns.join(', ');
}

