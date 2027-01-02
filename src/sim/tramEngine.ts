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
import { getPlayerSaeivDirectionStatus } from './collisionProcedure';
import {
  createInitialT14BranchFleet,
  stepT14BranchFleet,
  type EsblyHubSnapshot,
  type T14BranchTramState,
} from './t14HubLogic';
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
  getSmoothCurvatureAt,
  getSmoothGradePerMilleAt,
  getSpeedLimitAt,
} from './t9LineData';
import {
  buildTunnelZonesForLine,
  classifyTrackSurface,
  computeTunnelFactor,
  findActiveTunnelZone,
  type TrackSurfaceKind,
  type TractionDelayState,
  type TunnelZone,
} from './immersionPhysics';
import {
  computeIntersectionWaitTimeSec,
  computeSpacingSwitchWaitTimeSec,
  computeStationEntryWaitTimeSec,
  computeStationExitWaitTimeSec,
  DISRUPTION_DELAY_THRESHOLD_SEC,
  type DisruptionLevel,
  evaluateDisruptionLevel,
  getAutoCloseStage,
  getCarPhaseFromRemainingWait,
  isPreOpenExclamationActive,
  resolveR17DisplayAspect,
  rollR25Sequence,
  rollSignalDetectionRangeM,
  rollSignalOpenDurationSec,
} from './signalStateMachine';
import { isClosingWarningAnnouncement } from './doorBlockingModel';
import {
  isApproachingOrangeSwitchForStation,
  resolveExpectedPlatformSide,
} from './doorSideAndPis';
import { stepCabDoorOpening } from './cabBulkhead';
import {
  getPccNominalReply,
  getPccPassengerAlarmReply,
  getPccInterruptionReply,
  getPccSectorInterruptionReply,
  getPccProvisionalTerminusReply,
  getPccSacFaultReply,
  getPccBlockingCarReply,
  getPccEmergencyVehicleReply,
  getPccWorkZoneReply,
  getPccSpacingAheadReply,
  getPccRadioAckMessage,
} from './data/pccMessages';
import { getDynamicPresetAnnouncement, PRESET_ANNOUNCEMENTS } from './data/announcements';
import { buildBackgroundRadioIncident } from './data/incidentCatalog';
import { TOASTS } from './data/toastMessages';
import { isT14SingleTrackSectionOccupiedImpl, getT14HalfCycleSecImpl, computeT14TerminusDepSecImpl, computePlayerReturnDepartureSecImpl, initReturnScheduleImpl, isolateProvisionalCutOffImpl, restoreLineTerminusSwitchGeometryImpl, restoreLineOriginSwitchGeometryImpl, resetIsolatedDoorsAtTerminusImpl, applyCabSwitchGeometryAndScheduleImpl, isCabSwitchBlockedByOrlyLockImpl, switchToCabImpl, getLineTerminusStationImpl, getLineTerminusSImpl, getActiveTerminusStationImpl, getActiveTerminusSImpl, getCabWorldPositionsImpl, getTramCenterXAtWorldSImpl, getAheadTramCenterXImpl, getOppositeTramCenterXImpl, isTrack1OriginDepartureClearImpl, isOriginTiroirBranchOccupiedImpl, isOriginTiroirSlot1OccupiedImpl, isOriginTiroirSlot2OccupiedImpl, isOriginThroatBusyImpl, isTerminusTiroirBranchOccupiedImpl, getTerminusTiroirOccupantImpl, getOriginTiroirOccupantImpl, isTerminusTiroirSlot1OccupiedImpl, isTerminusTiroirSlot2OccupiedImpl, isTerminusThroatBusyImpl, isOriginTiroirClearImpl, isOriginCompletelyEmptyImpl, isOriginTiroirEntryOpenImpl, isCrossoverDiagonalBusyImpl, isTrack1ProvisionalTurnClearImpl, isTrack2TerminusDepartureClearImpl, getCrossoverSignalsImpl, isTerminusTiroirClearImpl, isTerminusCompletelyEmptyImpl, canTakeOrlyDiagonalTurnoutImpl, shouldUseTerminusFastDiagonalImpl, hasOrlyDepotLeadBusyImpl, computeOrlyDepotDepartureSlotImpl, isTerminusTiroirEntryOpenImpl, getTerminusTiroirEntryAspectImpl, getOriginTiroirEntryAspectImpl, hasTerminusArrivalBlockageImpl, hasOriginArrivalBlockageImpl, isTerminusTiroirBranchExitOpenImpl, isOriginTiroirBranchExitOpenImpl, switchActiveCabFreeImpl } from './modules/trackTopology';
import { handleStationPlatformDoorArrivalImpl, isSideAuthorizedImpl, getDoorDemandActiveImpl, seedPassengerDoorButtonsImpl, handleAllDoorsClosedAndLockedImpl, syncAggregateDoorStateImpl, armStationExitSignalForPlatformImpl, beginSideClosingImpl, beginDoorClosingImpl, setDoorOpenModeImpl, toggleDoorOpenModeImpl, setDoorAutoCloseEnabledImpl, toggleDoorAutoCloseImpl, pressPassengerDoorButtonImpl, lockDoorsImpl, pressDoorSideImpl, forceOpenSideDoorsImpl, forceOpenAllDoorsImpl, autoCloseDoorsUnlockedImpl, forceCloseDoorsImpl, toggleDoorsImpl, toggleSingleCabDoorImpl, getAiTramDoorOpeningImpl, getFaultyDoorWorldPosImpl, getPlatformSideForActiveCabImpl } from './modules/doorController';
import { standUpFromSeatImpl, sitBackInCabImpl, exitDriverSeatImpl, toggleSitWalkImpl, setWalkInputImpl, adjustWalkLookImpl, adjustCabLookImpl, resetCabLookImpl, recenterWalkLookTowardTargetImpl, interactWalkImpl, takeControlOfRidingAiTramImpl, isPointOnConcretePlatformImpl, getGroundElevationAtImpl, computeInteractActionImpl, stepWalkingSimulationImpl, updateWalkingListenerPassingWhooshImpl, updateAiWalkingSpatialAudioImpl } from './modules/walkController';
import { computeHeadwayNeighborsImpl, roundDelayToMinuteSecImpl, computeEffectiveSpacingDelaySecImpl, computeRawPlayerScheduleDelaySecImpl, computeCurrentDelaySecondsImpl, isPlayerNoPassengersImpl, getPlayerNoPassengersDisplayImpl, isAiTramNoPassengersImpl, getAiNoPassengersDisplayImpl, getPlayerDestinationInfoImpl, findPlatformAtTramImpl, refreshStationDynamicMetaImpl, seedInitialStationPassengersImpl, serveStationArrivalImpl, updateStationVoiceAnnouncementsImpl, formatClockHhMmImpl, getCanonicalStationDestImpl, getCanonicalForwardDestImpl, getCanonicalReverseDestImpl, getOppScheduleElapsedAtImpl, getSielClockLabelImpl, computeRegulatedDepartureSecImpl, getLinePositionForRelTimeImpl, getTargetTotalFleetCountImpl, updateStationPassengersImpl, getStationSielInfoImpl } from './modules/scheduleSielController';
import { getMaxTramAdvanceSecImpl, isTramAdvanceOver2MinImpl, hasTramRearClearedCrossingImpl, forceSignalDetectionAtCabImpl, updateIntersectionsImpl, updateIntersectionVehiclesImpl, updateTerminusSwitchImpl, updateOriginSwitchImpl, updateOrlyDepotSignalImpl, updateT3aCrossingImpl } from './modules/intersectionController';
import { updateAntiBugWatchdogImpl, initParallelTrafficImpl, updateParallelTrafficImpl, initOppositeTramsImpl, notifyBotIncidentDecisionImpl, rollBotStationIncidentImpl, resolveBotBlockedSituationImpl, updateOppositeTramsImpl, initAheadTramsImpl, updateAheadTramsImpl } from './modules/aiTrafficController';
import { callPccImpl, requestSignalPriorityFromPccImpl, reportCrowdToPccImpl, acknowledgePccHoldImpl, isTrafficInterruptedAtImpl, getLocalBoundingCrossoversImpl, clearLocalInterruptionStateImpl, maintainLocalParcelleTurnbacksImpl, triggerLocalParcelleInterruptionImpl, isTrack1StationPlatformOccupiedImpl, isTrack2StationPlatformOccupiedImpl, getInterruptionStationEntryStopSImpl, hasInterruptionPhysicalHazardNearImpl, getInterruptionTrackHazardStopSImpl, findNearestStationAheadForInterruptionImpl, updatePccRegulationImpl, checkTerminusSaturationReliefImpl, equalizeHeadwaysWithPccImpl, updateEndOfServicePolicyImpl, dispatchOrlyDepotTramIfNeededImpl, assignRareAiProvisionalTerminusIfNeededImpl, togglePccAutoRegulationImpl, logPccDecisionImpl, pccManualDispatchOrlyImpl, pccManualSetProvisionalTerminusImpl, pccManualForceEqualizeImpl, pccManualHoldOrReleaseTramImpl, dismissSaeivPaceNoticeImpl, scheduleOrApplyPlayerPaceImpl, pccManualSendToOrlyDepotImpl, pccManualSetTramPaceImpl, pccDebugTramActionImpl, pccDebugResetAllSignalsImpl, pccDebugRecalculateAllSchedulesImpl, pccManualSkipNextStopImpl, pccManualSetTramProvisionalTerminusImpl, pccManualToggleLocalInterruptionImpl, pccToggleStationSectionInterruptionImpl, pccSetStationClosedImpl, pccStationHoldActionImpl, pccStationSignalControlImpl, pccStationCrowdActionImpl, pccStationAnnouncementImpl, pccStationIncidentActionImpl, pccTramExtraActionImpl, pccManualToggleTrafficInterruptionImpl, pccManualClearDisruptionsImpl } from './modules/pccController';
import { resolveRadioIncidentImpl, spawnBackgroundRadioIncidentImpl, checkTramCollisionsImpl, checkRoadVehicleCollisionsImpl, triggerVehicleAccidentImpl, startAccidentEvacuationImpl, chooseAccidentRemovalImpl, cancelAccidentHlpModeImpl, completeAccidentClearanceImpl, finalizeAccidentRecoveryImpl, updateAccidentRecoveryImpl, updateVisibleIncidentsImpl, callPccForCollisionImpl, announceCollisionImpl, cut750vForCollisionImpl, completeCollisionInspectionImpl, finishCollisionMissionImpl } from './modules/incidentController';
import { stepDrivingSimulationImpl, updatePlayerTramAutopilotImpl, triggerTrackJoltImpl, updateCabMotionPhysicsImpl, initWorkZoneImpl, preparePlayerTramForAutopilotImpl } from './modules/physicsAndAutopilot';
import {
  CAR_COLORS,
  EMPTY_MASS_KG,
  GRAVITY,
  MAX_EMERGENCY_BRAKE_N,
  MAX_SERVICE_BRAKE_N,
  MAX_TRACTION_N,
  TRAM_LENGTH_M,
} from './modules/constants';
import { PassengerManager } from './modules/passengerManager';
import { TrafficManager } from './modules/trafficManager';
import { WEATHER_PROFILES, WeatherManager } from './modules/weatherManager';
import {
  AccidentRecoveryState,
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
  ManualSwitchFault,
  OppositeTram,
  OrlyDepotSignal,
  ParallelVehicle,
  PccDecisionCategory,
  PccDecisionLogEntry,
  PccMessageBanner,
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
  RoadVehicle,
  RouteStation,
  SaeivPaceNotice,
  SandboxSettings,
  SimulationSnapshot,
  SpeedZone,
  StationArrivalEntry,
  StationSielInfo,
  StationTelemetrySample,
  T14MissionCode,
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
  VoltageMode,
  WeatherMode,
  WeatherState,
  WorkZoneState,
} from './types';
import {
  computeShoulderStopOffsetM,
  getHornModeForVoltage,
} from './tramTrainSystems';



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
  public t14MissionCode: T14MissionCode = 'T14-A';
  public t14ExpressMode = false;
  public isSingleTrack = false;
  public structures: RailStructureLandmark[] = [];
  public powerSections: PowerSectionZone[] = [];
  public manualSwitchFaults: ManualSwitchFault[] = [];
  public t14BranchTrams: T14BranchTramState[] = [];
  public t14NextMlvTrack: 1 | 3 = 3;
  public esblyHub: EsblyHubSnapshot | null = null;
  public tunnelZones: TunnelZone[] = [];
  public tunnelFactor = 0;
  public activeTunnelLabel: string | null = null;
  public trackSurface: TrackSurfaceKind = 'BETON';
  public tractionDelayState: TractionDelayState = {
    appliedThrottle: 0,
    delayRemainingSec: 0,
    engaging: false,
    wasInTraction: false,
  };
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
    return isT14SingleTrackSectionOccupiedImpl(this, section, forTramId);
  }

  public tram: TramState;
  public walk: PlayerWalkState;
  public oppositeTrams: OppositeTram[] = [];
  public aheadTrams: AheadTram[] = [];
  public parallelCars: ParallelVehicle[] = [];
  public workZone: WorkZoneState | null = null;
  public weatherManager = new WeatherManager('DRY');
  public passengerManager = new PassengerManager();
  public trafficManager = new TrafficManager();
  public isWorkerHost = false;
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

  public prevAudioListenerS = 0;
  public prevAudioListenerX = 0;
  public prevAudioInsideTramId: string | null = 'PLAYER';

  public pitchVel = 0;
  public rollVel = 0;
  public bounceVel = 0;
  public yawVel = 0;
  public lastCamJointS = 0;
  public prevEffGradePerMille = 0;
  public vacmaBeepCooldown = 0;
  public emergencyVehicleTimer = 0;
  public blockingCarTimer = 0;
  public openSignalStrandedHonks = 0;
  public openSignalStrandedCooldownSec = 160;
  public strandedCheckRolledIds = new Set<string>();
  public stationDoorFailCount = 0;
  public doorOpenDurationAtStopSec = 0;
  public doorReopenCountAtStop = 0;
  public doorBlockReopenPhaseTimer = 0;
  public doorForcedPushTimer = 0;
  public doorForcedPushWillSucceed = false;
  public doorClosingWarningSimSec = -999;
  public doorBlockedGapByIdx: Record<number, number> = {};
  public pendingLockOnClose = true;
  public doorLeftIdleTimers = [0, 0, 0, 0, 0, 0];
  public doorRightIdleTimers = [0, 0, 0, 0, 0, 0];
  public doorLeftBusyTimers = [0, 0, 0, 0, 0, 0];
  public doorRightBusyTimers = [0, 0, 0, 0, 0, 0];
  public doorCloseSignalDelayLeft = [0, 0, 0, 0, 0, 0];
  public doorCloseSignalDelayRight = [0, 0, 0, 0, 0, 0];
  public readonly doorLeftAutoDelays = [2.3, 2.6, 2.4, 2.8, 2.5, 2.7];
  public readonly doorRightAutoDelays = [2.4, 2.7, 2.3, 2.9, 2.5, 2.6];
  public doorDemandCooldownSec = 0;
  public doorAutoChimeCooldownSec = 0;
  public lastCrossingJointS = -9999;
  public oppPassShakeTimer = 0;
  public oppPassRollImpulse = 0;
  public pendingStationIntervention: {
    incidentKind: BackgroundIncidentKind;
    stationId: string;
    stationName: string;
    holdSec: number;
    optionId: string;
    title: string;
    outcomeText: string;
    doorSide: DoorSide;
  } | null = null;
  public emergencySirenCooldown = 0;
  public passengerAlarmRolled = false;
  public workZoneRolled = false;
  public pccMessage: PccMessageBanner | null = null;
  public activeRadioIncident: ActiveRadioIncident | null = null;
  public visibleIncidents: VisibleIncidentScene[] = [];
  public nextRadioIncidentSimSec = 240;
  public usedIncidentKinds = new Set<BackgroundIncidentKind>();
  public radioIncidentHoldTimer = 0;
  public radioIncidentHoldReason: string | null = null;
  public radioIncidentSpeedCapKmh: number | null = null;
  public radioIncidentSpeedCapTimer = 0;
  public activeIncidentTargetIxId: string | null = null;
  public activeIncidentDoorTarget: { index: number; side: DoorSide } | null = null;
  public activeIncidentPlatformS: number | null = null;
  public evacuatedEmptyRun = false;
  public totalDistanceM = 0;
  public stationMetricsMap = new Map<string, StationTelemetrySample>();
  public emptyTelemetryHistory: TelemetrySample[] = [];
  public cachedMetricsSimSec = -999;
  public cachedMetricsCount = -1;
  public cachedMetricsSnapshot: StationTelemetrySample[] = [];
  public pccOverrideSignalId: string | null = null;
  public pccOverrideSignalMaxKmh: number | null = null;
  public exitSigArmedId: string | null = null;
  public exitSigElapsedSec = 0;
  public exitSigTimedOutId: string | null = null;
  public exitSigTimeoutS = 0;
  public pccEvalAccum = 0;
  public pccInterruptionRolled = false;
  public pccProvisionalRolled = false;
  public pccHoldRolled = false;
  public pccSecondAnnounceDone = false;
  public pccPriorityCooldown = 0;
  public endOfServiceAnnounced = false;
  public activeStopAlightLeft = 0;
  public activeStopPaxFracAccum = 0;
  public paxRollTarget = 0;
  public paxRollTimer = 0;

  public announcement: AnnouncementBanner | null = null;
  public lastAnnouncementSimSec = -25;
  public autoSaeivCooldownSec = 36;
  public autoSaeivSeq = 0;
  public toast: InfractionToast | null = null;
  public bannerSeq = 1;
  public announcedApproachSet = new Set<string>();
  public announcedArrivalSet = new Set<string>();
  public departedAnnouncedSet = new Set<string>();
  public doorBlockedTriggeredForStop = new Set<string>();
  public faultedSignalIds = new Set<string>();
  public faultCheckRolledIds = new Set<string>();
  public signalFaultCooldownSec = 140;
  public blockedAutoClearTimer = 0;
  public terminusApproachRolled = false;
  public terminusSwitchNotified = false;
  public originApproachRolled = false;
  public originSwitchNotified = false;
  public footstepAccum = 0;
  public activeIncident: string | null = null;
  public overspeedAccum = 0;
  public dynamicWeatherIdx = 0;
  public targetWeather: ActiveWeather = 'DRY';
  public startMinuteOfDay = 480; // 08:00 par défaut
  public vehicleSeq = 100;
  public prevAccel = 0;
  public prevTramS = 0;
  public lastWiperAngle = 0;
  public wasMoving = false;
  public wasSlipping = false;
  public wasTrackBrakesActive = false;
  public stormThunderTimer = 14;
  public passedSwitchIds = new Set<string>();
  public passedTrackFeatureS = new Map<string, number>();
  public trackJoltTimer = 0;
  public trackJoltAmp = 0;
  public trackJoltDir = 1;
  public passedOppWhooshIds = new Set<string>();
  public passedListenerWhooshIds = new Set<string>();
  public orlyPlaneSfxPlayed = false;
  public aiSeq = 100;
  public aiDriverDwellTimer = 0;
  public aiIncidentCooldownSec = 24;
  public aiRadioDecisionTimer = 0;
  public aiAutopilotFaultWaitSec = 0;
  public aiAutopilotHornCooldownSec = 0;
  public returnSchedule: { arrivalSec: number; departureSec: number }[] = [];
  public returnServedIds = new Set<string>();
  public lastTrack1DepartSimSec = 0;
  public lastTrack2DepartSimSec = 0;
  public nextTrack1SlotSimSec = 0;
  public nextTrack2SlotSimSec = 0;
  public track1CloseUpCredits = 0;
  public track2CloseUpCredits = 0;
  public track1RecoveryBatchUsed = 0;
  public track2RecoveryBatchUsed = 0;
  public track1RecoveryCooldownUntil = 0;
  public track2RecoveryCooldownUntil = 0;
  public track1EarlyReliefCooldownUntil = 0;
  public track2EarlyReliefCooldownUntil = 0;
  public pccSatReliefAccum = 0;
  public lastTrack1RecoveryBatch = false;
  public lastTrack2RecoveryBatch = false;
  public recoveryAssignSeq = 0;
  public aiDtAccum = 0;
  public stationById = new Map<string, RouteStation>();
  public sielCache = new Map<string, { bucket: number; key: string; data: StationSielInfo }>();
  public cachedPccLogLen = -1;
  public cachedPccLogSnapshot: PccDecisionLogEntry[] = [];
  public lineDisruption: {
    active: boolean;
    message: string;
    severity: 'WARNING' | 'CRITICAL';
    level?: 'DISRUPTED' | 'VERY_DISRUPTED';
    levelLabel?: string;
    maxGapSec: number;
    isRecovery?: boolean;
  } | null = null;
  public lastLineDisruptionLevel: DisruptionLevel = 'NONE';
  public lineDisruptionAnnounced = false;
  public lineDisruptionEvalAccum = 0;
  public lineDisruptionPhase: 'NONE' | 'ACTIVE' | 'RECOVERED_BANNER' = 'NONE';
  public lineDisruptionStabilizedSec = 0;
  public lineDisruptionRecoverySec = 0;
  public interruptionResumeSimSec: number | null = null;
  public playerClosedStallSec = 0;
  public pccEqualizeAccum = 0;
  public pccMidlineHoldCooldown = 45;
  public orlyDepotDispatchesUsed = 0;
  public orlyDepotCooldownSec = 90;
  public aiProvisionalCooldownSec = 140;
  public farVehicleDtAccum = 0;
  public farParallelDtAccum = 0;
  public passengerTickAccum = 0;
  public cachedPlayerDelaySec = 0;
  public cachedPlayerDelaySimSec = -999;
  public cachedPlayerDelayS = -999;
  public cachedPlayerDelayCab: 'A' | 'B' = 'A';
  public schedDelayCalcAtSec = new Map<string, number>();
  public pccDecisionLog: PccDecisionLogEntry[] = [];
  public pccDecisionSeq = 1;
  public pccFastTramIds = new Set<string>();
  public paceAssignedAtSec = new Map<string, number>();
  public playerPaceSetAtSimSec = -999;
  public playerPaceMode: RegulationPaceMode = 'NORMAL';
  public pendingPlayerPaceMode: RegulationPaceMode | null = null;
  public pendingPlayerPaceApplyAtSimSec: number | null = null;
  public saeivPaceNotice: SaeivPaceNotice | null = null;
  public saeivPaceNoticeSeq = 1;
  public playerRoutedToOrlyDepot = false;
  public playerLockedToOrlyDepot = false;
  public orlyDepotParkedNotified = false;
  public playerSkipNextStop = false;
  public playerSkipTargetStationId: string | null = null;
  public playerShortTurnStationId: string | null = null;
  public pccAutoRegulationEnabled = true;
  public t3aTrams: T3aCrossingTram[] = [];
  public t3aSeq = 1;
  public t3aSpawnCooldownSec = 4;
  public t3aSignalAspect: R17Aspect = 'VERTICAL';
  public t3aCrossingS: number | null = null;
  public lastT3aLogAspect: R17Aspect | null = null;
  public playerEarlyReliefDeparture = false;
  public lastTerminusTiroirAspect: TerminusSwitchAspect = 'GREEN_VERTICAL';
  public lastOriginTiroirAspect: TerminusSwitchAspect = 'GREEN_VERTICAL';
  public aiTramWasMoving = new Map<string, boolean>();
  public aiFeatureCooldownMap = new Map<string, number>();
  public aiLastFeatureS = new Map<string, number>();
  public aiVoiceApproachMap = new Map<string, string>();
  public aiVoiceDepartMap = new Map<string, string>();
  public aiDoorOpenElapsedMap = new Map<string, number>();
  public aiDoorReopenCountMap = new Map<string, number>();
  public aiBoardingAccumMap = new Map<string, number>();
  public stationVoiceSpokenThresholds = new Map<string, number>();
  public lastStationVoiceDisruptKey = '';
  public collisionCooldownSec = 0;
  public interruptionZoneMinS: number | null = null;
  public interruptionZoneMaxS: number | null = null;
  public interruptionUpstreamTpId: string | null = null;
  public interruptionDownstreamTpId: string | null = null;
  public playerScheduleShiftSec = 0;
  public pnBellCooldown = 0;
  public closedStationIds = new Set<string>();
  public stationSignalOverrides = new Map<string, 'FORCE_OPEN' | 'HOLD_RED'>();
  public stationIncidents = new Map<string, string>();
  public obstacleWarnCooldownSec = 0;
  public roundaboutScratchSample: RoundaboutRampSample = { x: 0, sOff: 0, headingRad: 0 };
  public playerGongCount = 0;
  public playerGongLastRealSec = -999;
  public lastGongAtSimSec = -999;
  public playerStoppedAtPlatformSec = 0;
  public warnedStationPassIds = new Set<string>();
  public accidentRecovery: AccidentRecoveryState | null = null;
  public antiBugCheckAccumSec = 0;
  public signalCloseStopSec = new Map<string, number>();
  public signalCloseStopCooldownSec = new Map<string, number>();
  public aiAutopilotSignalWaitSec = 0;

  constructor() {
    this.tram = this.createInitialTramState(0);
    this.walk = this.createInitialWalkState(0);
    this.weather = this.createInitialWeather('DRY');
    this.telemetry = this.createInitialTelemetry(22);
    this.reset('SOUTHBOUND', 'DRY', 0);
  }

  public createInitialWalkState(s: number): PlayerWalkState {
    return {
      s,
      x: -5.4,
      y: 1.74,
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

  public createInitialTramState(startS: number): TramState {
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
      blockedDoorIndices: [],
      doorBlockMode: 'NONE',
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
      cabADoorOpen: false,
      cabBDoorOpen: false,
      cabADoorOpening: 0,
      cabBDoorOpening: 0,
      voltageMode: this.lineId === 'T14' ? '25kV' : '750V',
      targetVoltageMode: this.lineId === 'T14' ? '25kV' : '750V',
      djTripped: false,
      djTripReason: null,
      djArcFlashTimer: 0,
      defoggerOn: false,
      windshieldFog: 0,
      pmrRampState: 'RETRACTED',
      pmrRampProgress: 0,
      pmrBoardingActive: false,
      pmrBoardingProgress: 0,
      cruiseControlKmh: null,
      highBeamsOn: false,
      reverserPosition: 'AV',
      cabLightLevel: 1,
      saloonLightLevel: 2,
      hvacMode: 'VENT',
      washerActiveTimer: 0,
      kvbWarning: false,
      t14MissionCode: this.t14MissionCode,
      t14ExpressMode: this.t14ExpressMode,
    };
  }

  public createInitialWeather(mode: WeatherMode): WeatherState {
    return this.weatherManager.createWeatherState(mode);
  }

  public createInitialTelemetry(totalStations: number): TelemetryStats {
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

  public isFirstMorningDepotStart(): boolean {
    return this.lineId === 'T9' && !this.isSingleTrack && this.startMinuteOfDay <= 300;
  }

  public getCurrentServiceMinuteContinuous(): number {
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
    const built = buildRouteForLine(
      lineId,
      effDirection,
      effStartStationIdx,
      this.t14MissionCode,
      this.t14ExpressMode
    );
    this.stations = built.stations;
    this.stationById = new Map(this.stations.map((s) => [s.id, s]));
    this.intersections = built.intersections.map((ix, idx) =>
      ix.kind === 'STATION_EXIT'
        ? {
            ...ix,
            carGreenElapsed: ix.carGreenElapsed ?? (idx % 6) * 1.5,
            timedOutAwaitingRedetect: false,
          }
        : {
            ...ix,
            loopRangeM: rollSignalDetectionRangeM(),
            carGreenElapsed: ix.carGreenElapsed ?? (idx % 6) * 1.5,
            timedOutAwaitingRedetect: false,
          }
    );
    this.signs = built.signs;
    this.speedZones = built.speedZones;
    this.segments = built.segments;
    this.structures = built.structures ?? [];
    this.powerSections = built.powerSections ?? [];
    this.manualSwitchFaults = built.manualSwitchFaults ?? [];
    if (lineId === 'T14') {
      const initFleet = createInitialT14BranchFleet();
      this.t14BranchTrams = initFleet.trams;
      this.t14NextMlvTrack = initFleet.nextMlvTrack;
      const stepped = stepT14BranchFleet(this.t14BranchTrams, this.t14NextMlvTrack, 0);
      this.t14BranchTrams = stepped.trams;
      this.esblyHub = stepped.hub;
    } else {
      this.t14BranchTrams = [];
      this.esblyHub = null;
    }
    this.terminusSwitch = built.terminusSwitch;
    this.originSwitch = built.originSwitch;
    this.orlyDepotSignal = built.orlyDepotSignal;
    this.routeLengthM = built.routeLengthM;
    this.tunnelZones = buildTunnelZonesForLine(lineId, built.routeLengthM, this.t14MissionCode, this.direction);
    this.tunnelFactor = 0;
    this.activeTunnelLabel = null;
    this.trackSurface = 'BETON';
    this.tractionDelayState = {
      appliedThrottle: 0,
      delayRemainingSec: 0,
      engaging: false,
      wasInTraction: false,
    };
    this.nextStationIndex = isMorningOrlySolo
      ? 0
      : Math.min(effStartStationIdx + 1, this.stations.length - 1);

    this.tram = this.createInitialTramState(built.startS);
    const startVolt: VoltageMode = built.initialVoltageMode ?? (lineId === 'T14' ? '25kV' : '750V');
    this.tram.voltageMode = startVolt;
    this.tram.targetVoltageMode = startVolt;
    this.tram.t14MissionCode = this.t14MissionCode;
    this.tram.t14ExpressMode = this.t14ExpressMode;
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
    this.aiVoiceApproachMap.clear();
    this.aiVoiceDepartMap.clear();
    this.aiDoorOpenElapsedMap.clear();
    this.aiDoorReopenCountMap.clear();
    this.aiBoardingAccumMap.clear();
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
    this.doorReopenCountAtStop = 0;
    this.doorBlockReopenPhaseTimer = 0;
    this.doorForcedPushTimer = 0;
    this.doorForcedPushWillSucceed = false;
    this.doorClosingWarningSimSec = -999;
    this.doorBlockedGapByIdx = {};
    this.pendingLockOnClose = isMorningOrlySolo;
    this.doorLeftIdleTimers = Array(this.getDoorCount()).fill(0);
    this.doorRightIdleTimers = Array(this.getDoorCount()).fill(0);
    this.doorLeftBusyTimers = Array(this.getDoorCount()).fill(0);
    this.doorRightBusyTimers = Array(this.getDoorCount()).fill(0);
    if (!isMorningOrlySolo && this.stations[effStartStationIdx]) {
      const startSt = this.stations[effStartStationIdx];
      const openSide = this.getPlatformSideForActiveCab(startSt);
      const states = openSide === 'LEFT' ? this.tram.doorLeftStates : this.tram.doorRightStates;
      const openings = openSide === 'LEFT' ? this.tram.doorLeftOpenings : this.tram.doorRightOpenings;
      const iso = openSide === 'LEFT' ? this.tram.isolatedLeftDoors : this.tram.isolatedRightDoors;
      const busy = openSide === 'LEFT' ? this.doorLeftBusyTimers : this.doorRightBusyTimers;
      for (let d = 0; d < this.getDoorCount(); d++) {
        if (!iso[d]) {
          states[d] = 'OPEN';
          openings[d] = 1;
          busy[d] = 4.5;
        }
      }
      this.tram.doorState = 'OPEN';
      this.tram.openSide = openSide;
      this.tram.authorizedSide = openSide;
      this.tram.doorsLocked = false;
      this.tram.doorTimer = 0;
      startSt.platformPassengers = Math.max(startSt.platformPassengers, 24);
      this.tram.passengerCount = Math.min(
        this.tram.passengerCount,
        Math.max(0, this.tram.maxPassengers - 28)
      );
      this.activeStopAlightLeft = 0;
      this.activeStopPaxFracAccum = 0.6;
    }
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
      realismLevel === 'CALM' ? 600 : realismLevel === 'INTENSE' ? 280 : 440;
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
    this.signalCloseStopSec.clear();
    this.signalCloseStopCooldownSec.clear();
    this.aiAutopilotSignalWaitSec = 0;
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
    this.lastLineDisruptionLevel = 'NONE';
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
    this.playerGongCount = 0;
    this.playerGongLastRealSec = -999;
    this.lastGongAtSimSec = -999;
    this.playerStoppedAtPlatformSec = 0;
    this.warnedStationPassIds.clear();
    this.accidentRecovery = null;
    this.antiBugCheckAccumSec = 0;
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
      t14MissionCode?: T14MissionCode;
      t14ExpressMode?: boolean;
    }
  ) {
    const chosenLine = opts?.lineId ?? this.lineId;
    this.lineId = chosenLine;
    if (opts?.t14MissionCode) this.t14MissionCode = opts.t14MissionCode;
    if (opts?.t14ExpressMode !== undefined) this.t14ExpressMode = opts.t14ExpressMode;
    this.sandbox.enabled = opts?.sandboxEnabled ?? true;
    this.sandbox.unlimitedMode = true;
    this.sandbox.timeScale = 1;
    audioEngine.setTimeScale(1);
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
        'Début de service 05h00 : vous sortez seul du dépôt d’Orly vers Aéroport d’Orly avant la mise en place de la ligne.',
        'INFO'
      );
    } else {
      this.pushToast(TOASTS.STATION_BOARDING, 'INFO');
    }

    this.triggerAnnouncement(
      `Départ imminent de ${origin.name}, direction ${terminus.name}.`,
      'DEPARTURE'
    );
  }

  public setWeatherMode(mode: WeatherMode) {
    this.weatherManager.setMode(mode, this.weather);
    this.targetWeather = this.weatherManager.targetWeather;
  }

  public applyActiveWeather(active: ActiveWeather) {
    this.weatherManager.applyActiveWeather(active, this.weather);
    this.targetWeather = active;
  }

  public setThrottleCommand(cmd: number) {
    if (this.status !== 'RUNNING') return;
    if (this.tram.controlMode !== 'DRIVING') return;
    if (this.sandbox.aiPlayerTramAutopilot) return;
    if (!this.tram.powered && cmd > 0) {
      this.pushToast(TOASTS.TRAM_UNPOWERED, 'WARNING');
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

  public resetVacma(withSound = false) {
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
      this.pushToast(TOASTS.ALARM_RESET_OK, 'INFO');
    }
  }

  public callPcc(fromAutopilot = false) {
    return callPccImpl(this, fromAutopilot);
  }

  public playCustomAnnouncement(presetId: string) {
    if (this.status !== 'RUNNING' || !this.tram.powered) return;
    if (presetId === 'NEXT_STOP') {
      this.manualNextStopAnnouncement();
      return;
    }

    const next = this.stations[this.nextStationIndex];
    const term =
      this.tram.activeCab === 'B'
        ? this.stations[0]
        : this.getActiveTerminusStation();

    const preset = PRESET_ANNOUNCEMENTS[presetId];
    if (preset) {
      this.triggerAnnouncement(preset.text, preset.type, 1.0, true);
      return;
    }

    const refSt = this.findPlatformAtTram() ?? next ?? this.stations[this.nextStationIndex];
    const willCrossDiag =
      refSt !== undefined &&
      isApproachingOrangeSwitchForStation({
        activeCab: this.tram.activeCab,
        tramS: this.tram.s,
        tramOnDepartureTrack: this.tram.onDepartureTrack,
        stationS: refSt.s,
        switchSignal: this.tram.activeCab === 'A' ? this.terminusSwitch : this.originSwitch,
      });
    const side = refSt
      ? resolveExpectedPlatformSide({
          activeCab: this.tram.activeCab,
          currentLateralX: this.tram.lateralX,
          stationPlatformSide: refSt.platformSide,
          willCrossDiagonalToDeparture: willCrossDiag,
        })
      : 'RIGHT';
    const provTarget =
      this.pccRegulation.provisionalTerminusName ??
      (this.playerShortTurnStationId
        ? this.stationById.get(this.playerShortTurnStationId)?.name
        : undefined) ??
      term?.name;
    const skipName =
      (this.playerSkipTargetStationId
        ? this.stationById.get(this.playerSkipTargetStationId)?.name
        : undefined) ?? next?.name;

    const dyn = getDynamicPresetAnnouncement(presetId, {
      termName: term?.name,
      nextName: next?.name,
      side,
      provTarget,
      skipName,
    });
    this.triggerAnnouncement(dyn.text, dyn.type, 1.0, true);
  }

  public requestSignalPriorityFromPcc() {
    return requestSignalPriorityFromPccImpl(this);
  }

  public reportCrowdToPcc() {
    return reportCrowdToPccImpl(this);
  }

  public acknowledgePccHold() {
    return acknowledgePccHoldImpl(this);
  }

  public computeHeadwayNeighbors(
    track: 1 | 2,
    selfId: string,
    selfS: number
  ): {
    gapFrontSec: number | null;
    gapFrontM: number;
    gapBackSec: number | null;
    leaderDelaySec: number;
  } {
    return computeHeadwayNeighborsImpl(this, track, selfId, selfS);
  }

  public roundDelayToMinuteSec(sec: number): number {
    return roundDelayToMinuteSecImpl(this, sec);
  }

  public computeEffectiveSpacingDelaySec(
    rawDelaySec: number,
    gapFrontSec: number | null,
    hwSec: number
  ): number {
    return computeEffectiveSpacingDelaySecImpl(this, rawDelaySec, gapFrontSec, hwSec);
  }

  public isTrafficInterruptedAt(s: number): boolean {
    return isTrafficInterruptedAtImpl(this, s);
  }

  public getLocalBoundingCrossovers(centerS: number): {
    upstreamTpSt: RouteStation | null;
    downstreamTpSt: RouteStation | null;
    minZone: number;
    maxZone: number;
  } {
    return getLocalBoundingCrossoversImpl(this, centerS);
  }

  public clearLocalInterruptionState() {
    return clearLocalInterruptionStateImpl(this);
  }

  public maintainLocalParcelleTurnbacks() {
    return maintainLocalParcelleTurnbacksImpl(this);
  }

  public triggerLocalParcelleInterruption(
    reasonTitle: string,
    centerS: number,
    durSec: number,
    barrierLabel?: string,
    logSummary?: string
  ) {
    return triggerLocalParcelleInterruptionImpl(this, reasonTitle, centerS, durSec, barrierLabel, logSummary);
  }

  public isTrack1StationPlatformOccupied(st: RouteStation, excludeTramId?: string): boolean {
    return isTrack1StationPlatformOccupiedImpl(this, st, excludeTramId);
  }

  public isTrack2StationPlatformOccupied(st: RouteStation, excludeTramId?: string): boolean {
    return isTrack2StationPlatformOccupiedImpl(this, st, excludeTramId);
  }

  public getInterruptionStationEntryStopS(track: 1 | 2, st: RouteStation): number {
    return getInterruptionStationEntryStopSImpl(this, track, st);
  }

  public hasInterruptionPhysicalHazardNear(sCenter: number, spanM = 34): boolean {
    return hasInterruptionPhysicalHazardNearImpl(this, sCenter, spanM);
  }

  public getInterruptionTrackHazardStopS(
    track: 1 | 2,
    fromS: number,
    maxLimitS: number,
    excludeTramId?: string
  ): number | null {
    return getInterruptionTrackHazardStopSImpl(this, track, fromS, maxLimitS, excludeTramId);
  }

  public findNearestStationAheadForInterruption(
    track: 1 | 2,
    fromS: number,
    limitTermS?: number
  ): RouteStation | null {
    return findNearestStationAheadForInterruptionImpl(this, track, fromS, limitTermS);
  }

  public computeRawPlayerScheduleDelaySec(): number {
    return computeRawPlayerScheduleDelaySecImpl(this);
  }

  public computeCurrentDelaySeconds(): number {
    return computeCurrentDelaySecondsImpl(this);
  }

  public resolveRadioIncident(optionId: string, fromAutopilot = false) {
    return resolveRadioIncidentImpl(this, optionId, fromAutopilot);
  }

  public spawnBackgroundRadioIncident(forcedKind?: BackgroundIncidentKind) {
    return spawnBackgroundRadioIncidentImpl(this, forcedKind);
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

  public handleStationPlatformDoorArrival(platform: RouteStation) {
    return handleStationPlatformDoorArrivalImpl(this, platform);
  }

  public isSideAuthorized(side: DoorSide): boolean {
    return isSideAuthorizedImpl(this, side);
  }

  public getDoorDemandActive(atStation: RouteStation | null): boolean {
    return getDoorDemandActiveImpl(this, atStation);
  }

  public seedPassengerDoorButtons(side: DoorSide, atStation: RouteStation | null) {
    return seedPassengerDoorButtonsImpl(this, side, atStation);
  }

  public handleAllDoorsClosedAndLocked(atStation: RouteStation | null) {
    return handleAllDoorsClosedAndLockedImpl(this, atStation);
  }

  public syncAggregateDoorState(atStation: RouteStation | null) {
    return syncAggregateDoorStateImpl(this, atStation);
  }

  public armStationExitSignalForPlatform(platform: RouteStation | null) {
    return armStationExitSignalForPlatformImpl(this, platform);
  }

  public beginSideClosing(side: DoorSide | 'BOTH', lockOnClose: boolean, forced = false) {
    return beginSideClosingImpl(this, side, lockOnClose, forced);
  }

  public beginDoorClosing(lockOnClose: boolean, forced = false) {
    return beginDoorClosingImpl(this, lockOnClose, forced);
  }

  public setDoorOpenMode(mode: DoorOpenMode) {
    return setDoorOpenModeImpl(this, mode);
  }

  public toggleDoorOpenMode() {
    return toggleDoorOpenModeImpl(this);
  }

  public setDoorAutoCloseEnabled(enabled: boolean) {
    return setDoorAutoCloseEnabledImpl(this, enabled);
  }

  public toggleDoorAutoClose() {
    return toggleDoorAutoCloseImpl(this);
  }

  /**
   * Actionne le bouton d'ouverture voyageur sur les portes du tram.
   * Si les portes sont fermées mais non verrouillées, les ouvre immédiatement.
   */
  public pressPassengerDoorButton(side?: DoorSide, specificDoorIdx?: number) {
    return pressPassengerDoorButtonImpl(this, side, specificDoorIdx);
  }

  /** Boutons 1 & 2 du pupitre à quai : Autoriser/Ouvrir Droite ou Gauche (en rappuyant : ferme & verrouille) */
  public lockDoors() {
    return lockDoorsImpl(this);
  }

  public pressDoorSide(side: DoorSide) {
    return pressDoorSideImpl(this, side);
  }

  /** Forcer l'ouverture de toutes les portes d'un seul côté (gauche ou droite selon le quai actif) */
  public forceOpenSideDoors(preferredSide?: DoorSide) {
    return forceOpenSideDoorsImpl(this, preferredSide);
  }

  /** Compatibilité : redirige vers l'ouverture forcée du côté pertinent */
  public forceOpenAllDoors() {
    return forceOpenAllDoorsImpl(this);
  }

  /** Fermeture automatique ponctuelle sans verrouiller (rétrocompatibilité) */
  public autoCloseDoorsUnlocked() {
    return autoCloseDoorsUnlockedImpl(this);
  }

  /** Forcer la fermeture immédiate & verrouiller (dès 3 essais, propose l'intervention manuelle tout en laissant continuer) */
  public forceCloseDoors(fromAutopilot = false) {
    return forceCloseDoorsImpl(this, fromAutopilot);
  }

  public toggleDoors(requestedSide?: DoorSide, fromAutopilot = false) {
    return toggleDoorsImpl(this, requestedSide, fromAutopilot);
  }

  public toggleSingleCabDoor(side: DoorSide) {
    return toggleSingleCabDoorImpl(this, side);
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
    return standUpFromSeatImpl(this);
  }

  public sitBackInCab(targetCab?: 'A' | 'B') {
    return sitBackInCabImpl(this, targetCab);
  }

  public exitDriverSeat() {
    return exitDriverSeatImpl(this);
  }

  public toggleSitWalk() {
    return toggleSitWalkImpl(this);
  }

  public setWalkInput(moveForward: number, moveStrafe: number) {
    return setWalkInputImpl(this, moveForward, moveStrafe);
  }

  public adjustWalkLook(deltaYaw: number, deltaPitch = 0) {
    return adjustWalkLookImpl(this, deltaYaw, deltaPitch);
  }

  public adjustCabLook(deltaYaw: number, deltaPitch = 0) {
    return adjustCabLookImpl(this, deltaYaw, deltaPitch);
  }

  public resetCabLook() {
    return resetCabLookImpl(this);
  }

  public recenterWalkLookTowardTarget() {
    return recenterWalkLookTowardTargetImpl(this);
  }

  public interactWalk() {
    return interactWalkImpl(this);
  }

  public toggleCabBulkheadDoor(cab?: 'A' | 'B') {
    const targetCab = cab ?? this.tram.activeCab;
    if (targetCab === 'A') {
      this.tram.cabADoorOpen = !(this.tram.cabADoorOpen ?? false);
    } else {
      this.tram.cabBDoorOpen = !(this.tram.cabBDoorOpen ?? false);
    }
    audioEngine.playCabDoor();
  }

  public turnWalk180() {
    this.adjustWalkLook(Math.PI, 0);
  }

  public takeControlOfRidingAiTram() {
    return takeControlOfRidingAiTramImpl(this);
  }

  public getT14HalfCycleSec(): number {
    return getT14HalfCycleSecImpl(this);
  }

  public computeT14TerminusDepSec(
    forDirection: 'TRACK1_FROM_ORIGIN' | 'TRACK2_FROM_TERMINUS',
    minLayoverSec = 25
  ): number {
    return computeT14TerminusDepSecImpl(this, forDirection, minLayoverSec);
  }

  public computePlayerReturnDepartureSec(isInTiroir: boolean): number {
    return computePlayerReturnDepartureSecImpl(this, isInTiroir);
  }

  public initReturnSchedule(baseDepSimSec: number) {
    return initReturnScheduleImpl(this, baseDepSimSec);
  }

  public isolateProvisionalCutOff(provTermS: number) {
    return isolateProvisionalCutOffImpl(this, provTermS);
  }

  public restoreLineTerminusSwitchGeometry() {
    return restoreLineTerminusSwitchGeometryImpl(this);
  }

  public restoreLineOriginSwitchGeometry() {
    return restoreLineOriginSwitchGeometryImpl(this);
  }

  public resetIsolatedDoorsAtTerminus(notify = true) {
    return resetIsolatedDoorsAtTerminusImpl(this, notify);
  }

  public applyCabSwitchGeometryAndSchedule(targetCab: 'A' | 'B', keepAutopilot = false) {
    return applyCabSwitchGeometryAndScheduleImpl(this, targetCab, keepAutopilot);
  }

  public isCabSwitchBlockedByOrlyLock(targetCab: 'A' | 'B'): boolean {
    return isCabSwitchBlockedByOrlyLockImpl(this, targetCab);
  }

  public switchToCab(targetCab: 'A' | 'B') {
    return switchToCabImpl(this, targetCab);
  }

  public finishMissionNow() {
    this.status = 'FINISHED';
    audioEngine.updateContinuous(0, 0, this.tram.s, 0, false, true, false);
  }

  public getLineTerminusStation(): RouteStation {
    return getLineTerminusStationImpl(this);
  }

  public getLineTerminusS(): number {
    return getLineTerminusSImpl(this);
  }

  public getActiveTerminusStation(): RouteStation {
    return getActiveTerminusStationImpl(this);
  }

  public getActiveTerminusS(): number {
    return getActiveTerminusSImpl(this);
  }

  public isPlayerNoPassengers(): boolean {
    return isPlayerNoPassengersImpl(this);
  }

  public getPlayerNoPassengersDisplay(): string | null {
    return getPlayerNoPassengersDisplayImpl(this);
  }

  public setPlayerServiceMode(mode: PlayerServiceMode) {
    this.tram.serviceMode = mode;
    this.sielCache.clear();
    if (mode === 'SANS_VOYAGEURS' || mode === 'HORS_SERVICE' || mode === 'DEPOT') {
      this.evacuatedEmptyRun = mode === 'SANS_VOYAGEURS';
      this.playerRoutedToOrlyDepot = mode === 'DEPOT';
      if (this.tram.passengerCount > 0) {
        this.activeStopAlightLeft = Math.max(this.activeStopAlightLeft, this.tram.passengerCount);
      }
      const label =
        mode === 'SANS_VOYAGEURS'
          ? 'Sans voyageurs'
          : mode === 'HORS_SERVICE'
            ? 'Hors service'
            : 'Dépôt';
      this.pushToast(
        `Girouette / SAEIV : ${label} — arrêts barrés, aucun embarquement (descente intégrale à quai, passage ≤ 20 km/h + gong).`,
        'INFO'
      );
    } else {
      this.evacuatedEmptyRun = false;
      this.playerRoutedToOrlyDepot = false;
      const destLabel =
        mode === 'COMMERCIAL_FWD' ? this.getCanonicalForwardDest() : this.getCanonicalReverseDest();
      this.pushToast(`Girouette / SAEIV : service commercial direction ${destLabel}.`, 'INFO');
    }
    this.logPccDecision('MANUAL', 'Mode girouette manuel', `Rame joueur basculée en ${mode}.`);
  }

  public isAiTramNoPassengers(ai: AheadTram | OppositeTram): boolean {
    return isAiTramNoPassengersImpl(this, ai);
  }

  public getAiNoPassengersDisplay(ai: AheadTram | OppositeTram): string | null {
    return getAiNoPassengersDisplayImpl(this, ai);
  }

  public getMaxTramAdvanceSec(ix: IntersectionState): number {
    return getMaxTramAdvanceSecImpl(this, ix);
  }

  public isTramAdvanceOver2Min(ix: IntersectionState): boolean {
    return isTramAdvanceOver2MinImpl(this, ix);
  }

  public hasTramRearClearedCrossing(ix: IntersectionState): boolean {
    return hasTramRearClearedCrossingImpl(this, ix);
  }

  public getPlayerDestinationInfo(): {
    station: RouteStation;
    label: string;
    isShortTurn: boolean;
  } {
    return getPlayerDestinationInfoImpl(this);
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
    return getCabWorldPositionsImpl(this);
  }

  public getTramCenterXAtWorldS(worldS: number): number {
    return getTramCenterXAtWorldSImpl(this, worldS);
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
    if (this.isWorkerHost) return;
    const listener = this.getAudioListenerPosition();
    this.prevAudioListenerS = listener.s;
    this.prevAudioListenerX = listener.x;
    this.prevAudioInsideTramId = listener.insideTramId;
    audioEngine.syncSpatialSources(listener, this.getAudioTramTracker(), instantCut);
  }

  public getAudioListenerPosition(): AudioListenerSpec {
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

  public isPlayerInPlayerCabOrSaloon(): boolean {
    return (
      this.tram.controlMode === 'DRIVING' ||
      (this.walk.insideTram && (this.walk.ridingTramId ?? 'PLAYER') === 'PLAYER')
    );
  }

  public computeSpatialAudio(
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

  public getPointSpatialAudio(
    worldS: number,
    worldX = 0,
    maxHearDistM = 95
  ): { gain: number; pan: number } {
    return this.computeSpatialAudio(worldS, worldX, maxHearDistM);
  }

  public getPointSpatialScale(worldS: number, worldX = 0, maxHearDistM = 95): number {
    return this.computeSpatialAudio(worldS, worldX, maxHearDistM).gain;
  }

  public getTramSpatialAudio(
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

  public getTramSpatialScale(
    frontS: number,
    rearS: number,
    centerX: number,
    maxHearDistM = 95
  ): number {
    return this.getTramSpatialAudio(frontS, rearS, centerX, maxHearDistM).gain;
  }

  public getPlayerTramSpatialAudio(maxHearDistM = 95): { gain: number; pan: number } {
    if (this.isPlayerInPlayerCabOrSaloon()) return { gain: 1.0, pan: 0 };
    const cabPos = this.getCabWorldPositions();
    const midX = (cabPos.cabAX + cabPos.cabBX) * 0.5;
    return this.getTramSpatialAudio(cabPos.cabAS, cabPos.cabBS, midX, maxHearDistM);
  }

  public getPlayerTramSpatialScale(maxHearDistM = 95): number {
    return this.getPlayerTramSpatialAudio(maxHearDistM).gain;
  }

  public getAudioEnvironmentAtListener(listener: AudioListenerSpec | number): {
    nearestStationDistM: number;
    nearestStationPan?: number;
    stationCrowdCount?: number;
    nearestIxDistM?: number;
    nearestIxPan?: number;
    isRuralLine: boolean;
    exteriorTrafficFactor: number;
    trackSurface: TrackSurfaceKind;
    tunnelFactor: number;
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

  public getAheadTramCenterX(ahead: AheadTram, worldS: number): number {
    return getAheadTramCenterXImpl(this, ahead, worldS);
  }

  public getOppositeTramCenterX(opp: OppositeTram, worldS: number): number {
    return getOppositeTramCenterXImpl(this, opp, worldS);
  }

  public isPointOnConcretePlatform(worldS: number, worldX: number): boolean {
    return isPointOnConcretePlatformImpl(this, worldS, worldX);
  }

  public getGroundElevationAt(worldS: number, worldX: number): number {
    return getGroundElevationAtImpl(this, worldS, worldX);
  }

  public getAiTramDoorOpening(doorState: TramState['doorState'], dwellTimer: number): number {
    return getAiTramDoorOpeningImpl(this, doorState, dwellTimer);
  }

  public getFaultyDoorWorldPos(): {
    s: number;
    x: number;
    doorNumber: number;
    side: DoorSide;
  } | null {
    return getFaultyDoorWorldPosImpl(this);
  }

  public computeInteractAction(): InteractActionInfo | null {
    return computeInteractActionImpl(this);
  }

  public getPlatformSideForActiveCab(station: RouteStation): DoorSide {
    return getPlatformSideForActiveCabImpl(this, station);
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

  public toggleHighBeams() {
    if (!this.tram.powered) return;
    this.resetVacma(false);
    this.tram.highBeamsOn = !this.tram.highBeamsOn;
    audioEngine.playSwitchClick(false);
    this.pushToast(
      this.tram.highBeamsOn ? 'Feux de route (plein phare) activés.' : 'Feux de croisement rétablis.',
      'INFO'
    );
  }

  public setT14Mission(code: T14MissionCode, expressMode = false) {
    this.t14MissionCode = code;
    this.t14ExpressMode = expressMode;
  }

  public toggleVoltageMode(target?: VoltageMode) {
    if (!this.tram.powered) return;
    this.resetVacma(false);
    const cur: VoltageMode = this.tram.voltageMode ?? '750V';
    const next: VoltageMode = target ?? (cur === '25kV' ? '750V' : '25kV');
    if (this.tram.throttleCommand > 0.05) {
      this.tram.djTripped = true;
      this.tram.djArcFlashTimer = 0.65;
      this.tram.djTripReason = 'Bascule 25kV/750V effectuée sous traction — mettez le manipulateur à 0 avant de changer de mode.';
      this.tram.throttleCommand = 0;
      this.tram.notch = 0;
      this.pushToast('Disjoncteur déclenché ! Manipulateur sur 0 puis réarmez le DJ.', 'CRITICAL');
      return;
    }
    this.tram.voltageMode = next;
    audioEngine.playSwitchClick(true);
    this.pushToast(
      next === '25kV'
        ? 'Mode ferroviaire 25 kV activé (Klaxon SNCF bi-ton · KVB actif).'
        : 'Mode urbain 750 V CC activé (Gong tramway).',
      'INFO'
    );
  }

  public resetCircuitBreaker() {
    this.resetVacma(false);
    if (!this.tram.djTripped) {
      this.pushToast('Disjoncteur principal déjà armé (OK).', 'INFO');
      return;
    }
    if (this.tram.throttleCommand > 0.05) {
      this.pushToast('Ramenez le manipulateur sur 0 (erre) avant de réarmer le disjoncteur.', 'WARNING');
      return;
    }
    this.tram.djTripped = false;
    this.tram.djTripReason = null;
    if (this.tram.targetVoltageMode) {
      this.tram.voltageMode = this.tram.targetVoltageMode;
    }
    audioEngine.playSwitchClick(true);
    this.pushToast(`Disjoncteur réarmé — alimentation ${this.tram.voltageMode ?? '750V'} rétablie.`, 'INFO');
  }

  public toggleDefogger() {
    this.resetVacma(false);
    this.tram.defoggerOn = !this.tram.defoggerOn;
    audioEngine.playSwitchClick(false);
    this.pushToast(
      this.tram.defoggerOn ? 'Désembuage pare-brise activé.' : 'Désembuage pare-brise arrêté.',
      'INFO'
    );
  }

  public togglePmrRamp() {
    this.resetVacma(false);
    const curState = this.tram.pmrRampState ?? 'RETRACTED';
    if (curState === 'RETRACTED' || curState === 'RETRACTING') {
      const door1Open =
        (this.tram.doorRightOpenings[0] ?? 0) > 0.7 ||
        (this.tram.doorLeftOpenings[0] ?? 0) > 0.7;
      if (Math.abs(this.tram.speedKmh) > 0.5 || !door1Open) {
        this.pushToast(
          'Ouvrez d’abord la porte 1 à l’arrêt pour déployer la palette PMR.',
          'WARNING'
        );
        return;
      }
      this.tram.pmrRampState = 'DEPLOYING';
      audioEngine.playDoorChime(false, this.getPlayerTramSpatialScale(80), this.sandbox.timeScale);
      this.pushToast('Déploiement de la palette PMR (porte 1) — sécurité anti-départ active.', 'INFO');
    } else {
      if (this.tram.pmrBoardingActive) {
        this.pushToast('Attendez la fin de la montée du voyageur en fauteuil roulant !', 'WARNING');
        return;
      }
      this.tram.pmrRampState = 'RETRACTING';
      audioEngine.playDoorChime(true, this.getPlayerTramSpatialScale(80), this.sandbox.timeScale);
      this.pushToast('Rentrage de la palette PMR (porte 1)…', 'INFO');
    }
  }

  public setCruiseControlKmh(kmh: number | null) {
    this.resetVacma(false);
    this.tram.cruiseControlKmh = kmh;
    audioEngine.playSwitchClick(false);
    this.pushToast(
      kmh === null ? 'Vitesse Imposée (VI) désactivée.' : `Vitesse Imposée (VI) réglée sur ${kmh} km/h.`,
      'INFO'
    );
  }

  public setReverserPosition(pos: 'AV' | 'N' | 'AR') {
    this.resetVacma(false);
    if (Math.abs(this.tram.speedKmh) > 1.2) {
      this.pushToast('Arrêtez complètement la rame avant de basculer l’inverseur.', 'WARNING');
      return;
    }
    this.tram.reverserPosition = pos;
    if (pos === 'N' && this.tram.throttleCommand > 0) {
      this.tram.throttleCommand = 0;
      this.tram.notch = 0;
    }
    audioEngine.playSwitchClick(true);
    const label =
      pos === 'AV'
        ? 'Inverseur : Marche Avant (AV)'
        : pos === 'AR'
          ? 'Inverseur : Marche Arrière lente (AR · max 12 km/h)'
          : 'Inverseur : Neutre (N · traction inhibée)';
    this.pushToast(label, 'INFO');
  }

  public setCabLightLevel(level: 0 | 1 | 2) {
    this.resetVacma(false);
    this.tram.cabLightLevel = level;
    audioEngine.playSwitchClick(false);
  }

  public cycleCabLight() {
    const cur = this.tram.cabLightLevel ?? 1;
    const next = ((cur + 1) % 3) as 0 | 1 | 2;
    this.setCabLightLevel(next);
  }

  public setSaloonLightLevel(level: 0 | 1 | 2) {
    this.resetVacma(false);
    this.tram.saloonLightLevel = level;
    audioEngine.playSwitchClick(false);
  }

  public cycleSaloonLight() {
    const cur = this.tram.saloonLightLevel ?? 2;
    const next = ((cur + 1) % 3) as 0 | 1 | 2;
    this.setSaloonLightLevel(next);
  }

  public setHvacMode(mode: 'OFF' | 'AC' | 'VENT' | 'HEAT') {
    this.resetVacma(false);
    this.tram.hvacMode = mode;
    audioEngine.playSwitchClick(false);
    const labels: Record<'OFF' | 'AC' | 'VENT' | 'HEAT', string> = {
      OFF: 'Climatisation / Chauffage cabine coupé',
      AC: 'Climatisation froide (AC) activée',
      VENT: 'Ventilation pare-brise active',
      HEAT: 'Chauffage & désembuage thermique activé',
    };
    this.pushToast(labels[mode], 'INFO');
  }

  public cycleHvacMode() {
    const order: Array<'OFF' | 'AC' | 'VENT' | 'HEAT'> = ['OFF', 'AC', 'VENT', 'HEAT'];
    const cur = this.tram.hvacMode ?? 'VENT';
    const next = order[(order.indexOf(cur) + 1) % order.length];
    this.setHvacMode(next);
  }

  public triggerWasherPulse() {
    if (!this.tram.powered) return;
    this.resetVacma(false);
    this.tram.washerActiveTimer = 2.2;
    this.tram.windshieldFog = Math.max(0, (this.tram.windshieldFog ?? 0) * 0.25);
    audioEngine.playSwitchClick(false);
    this.pushToast('Lave-glace pare-brise actionné.', 'INFO');
  }

  public triggerManualSwitchFault(switchId?: string) {
    const target =
      (switchId ? this.manualSwitchFaults.find((f) => f.id === switchId) : null) ??
      this.manualSwitchFaults.find((f) => f.s >= this.tram.s - 20 && f.state === 'NORMAL') ??
      this.manualSwitchFaults[0];
    if (!target) {
      this.pushToast('Aucun aiguillage manuel sur ce tronçon.', 'INFO');
      return;
    }
    target.state = 'FAULTED';
    target.faultReason = 'Défaut de contrôle lame d’aiguille — manœuvre manuelle requise au levier.';
    this.pushToast(
      `Défaut d’aiguillage : ${target.name} ! Arrêtez-vous, levez-vous [L] et basculez-le manuellement.`,
      'CRITICAL'
    );
  }

  public throwManualSwitch(switchId?: string) {
    const target =
      (switchId ? this.manualSwitchFaults.find((f) => f.id === switchId) : null) ??
      this.manualSwitchFaults.find((f) => f.state === 'FAULTED');
    if (!target) return;
    target.state = 'THROWN';
    target.faultReason = undefined;
    this.telemetry.incidentsResolved += 1;
    audioEngine.playSwitchClick(true);
    this.pushToast(`${target.name} basculé et verrouillé manuellement — vous pouvez repartir !`, 'INFO');
  }

  public ringGong(fromAutopilot = false) {
    if (!this.tram.powered) return;
    this.resetVacma(false);
    this.lastGongAtSimSec = this.telemetry.simTimeSec;
    const gongAudio = this.getPlayerTramSpatialAudio(110);
    if (gongAudio.gain > 0.02) {
      const hornMode = getHornModeForVoltage(this.tram.voltageMode ?? '750V');
      if (hornMode === 'BI_TONE_SNCF') {
        audioEngine.playHorn(gongAudio.gain, gongAudio.pan);
      } else {
        audioEngine.playGong(gongAudio.gain, gongAudio.pan);
      }
    }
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
    // Alert nearby road cars (never honk crashed cars away)
    for (const ix of this.intersections) {
      if (Math.abs(ix.s - this.tram.s) < 90) {
        for (const v of ix.vehicles) {
          if (!v.crashed) v.honkedAt = true;
        }
      }
    }
    // Plusieurs coups de gong devant un signal qui ne nous détecte pas forcent la détection (apparition du losange)
    if (!fromAutopilot) {
      const nowReal = performance.now() * 0.001;
      if (nowReal - this.playerGongLastRealSec <= 6.0) {
        this.playerGongCount += 1;
      } else {
        this.playerGongCount = 1;
      }
      this.playerGongLastRealSec = nowReal;
      const neededGongs = Math.abs(this.tram.speedKmh) < 12 ? 2 : 3;
      if (this.playerGongCount >= neededGongs) {
        const isCabA = this.tram.activeCab === 'A';
        let targetIx: IntersectionState | null = null;
        let bestDist = Infinity;
        for (const ix of this.intersections) {
          if ((ix.faultTimer ?? 0) > 0 || this.isTrafficInterruptedAt(ix.s)) continue;
          const distAhead = isCabA ? ix.s - this.tram.s : this.tram.s - ix.s;
          const gongRange = Math.max(68, ix.loopRangeM + 5);
          if (distAhead < -3 || distAhead > gongRange) continue;
          const closedHere = isCabA ? ix.r17 === 'HORIZONTAL' : ix.r17Rev === 'HORIZONTAL';
          const diamondHere = isCabA ? ix.sacDiamond : (ix.sacDiamondRev ?? ix.sacDiamond);
          const isPlayerExitSig = isCabA
            ? ix.kind === 'STATION_EXIT'
            : ix.kind === 'STATION_ENTRY';
          const notArmedExit = isPlayerExitSig && this.exitSigArmedId !== ix.id;
          if (
            closedHere &&
            (!diamondHere || !ix.loopTriggered || notArmedExit || ix.timedOutAwaitingRedetect) &&
            distAhead < bestDist
          ) {
            bestDist = distAhead;
            targetIx = ix;
          }
        }
        if (targetIx) {
          this.forceSignalDetectionAtCab(targetIx, isCabA, false);
          this.playerGongCount = 0;
        }
      }
      // Si plusieurs coups de gong rapides à faible vitesse, force une voiture non accidentée trop proche des rails à dégager
      if (this.playerGongCount >= 2 && Math.abs(this.tram.speedKmh) < 10) {
        let clearedAny = false;
        for (const ix of this.intersections) {
          if (ix.kind !== 'INTERSECTION' || Math.abs(ix.s - this.tram.s) > 45) continue;
          const isRb = Boolean(ix.isRoundabout);
          const rbRadius = ix.roundaboutRadiusM ?? 20;
          const cx = -1.8;
          for (const v of ix.vehicles) {
            if (v.crashed || v.strandedOnRails || v.forceClearRails || v.speedMs >= 2.2) continue;
            if (isRb) {
              if ((v.roundaboutPhase ?? 'RING') !== 'RING') continue;
              const laneR =
                v.roundaboutRingRadiusM ??
                getRoundaboutLaneRadius(rbRadius, v.roundaboutLaneIdx ?? 0);
              const ang = v.roundaboutAngleRad ?? 0;
              const xPos = cx + Math.cos(ang) * laneR;
              const sinA = Math.sin(ang);
              if (Math.abs(sinA) > 0.35 && xPos >= -14.5 && xPos <= 11.0) {
                v.forceClearRails = true;
                v.honkedAt = true;
                v.braking = false;
                clearedAny = true;
              }
            } else if (Math.abs(v.lateralPos) < 10.5) {
              v.forceClearRails = true;
              v.honkedAt = true;
              v.braking = false;
              clearedAny = true;
            }
          }
        }
        if (clearedAny) {
          this.playerGongCount = 0;
          this.pushToast('La voiture avance pour dégager les rails.', 'INFO');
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
          if (!v.crashed) v.honkedAt = true;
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

  public triggerAnnouncement(
    text: string,
    type: AnnouncementBanner['type'],
    volumeScale = 1.0,
    forceManual = false
  ) {
    if (!forceManual && type !== 'ALERT' && !this.sandbox.aiPlayerTramAutopilot) {
      const saeivStatus = getPlayerSaeivDirectionStatus({
        serviceMode: this.tram.serviceMode,
        activeCab: this.tram.activeCab,
        evacuatedEmptyRun: this.evacuatedEmptyRun,
        powered: this.tram.powered,
      });
      if (saeivStatus !== 'OK') {
        return;
      }
    }
    this.lastAnnouncementSimSec = this.telemetry.simTimeSec;
    if (isClosingWarningAnnouncement(text)) {
      this.doorClosingWarningSimSec = this.telemetry.simTimeSec;
    }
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

  public pushToast(message: string, severity: InfractionToast['severity'], allowWhenAi = false) {
    if (this.sandbox.aiPlayerTramAutopilot && !allowWhenAi) return;
    this.toast = {
      id: this.bannerSeq++,
      message,
      severity,
      expiresAt: this.telemetry.simTimeSec + 4.5,
    };
  }

  public findPlatformAtTram(): RouteStation | null {
    return findPlatformAtTramImpl(this);
  }

  public refreshStationDynamicMeta(st: RouteStation) {
    return refreshStationDynamicMetaImpl(this, st);
  }

  public seedInitialStationPassengers(startStationIdx: number) {
    return seedInitialStationPassengersImpl(this, startStationIdx);
  }

  public serveStationArrival(station: RouteStation) {
    return serveStationArrivalImpl(this, station);
  }

  public update(dtRaw: number) {
    if (this.status !== 'RUNNING') {
      if (!this.isWorkerHost) {
        this.syncAudioStateNow(false);
        audioEngine.updateContinuous(0, 0, this.tram.s, 0, false, true, this.tram.powered, 0, false, 0);
      }
      return;
    }

    const timeScale = this.sandbox.timeScale;
    audioEngine.setTimeScale(timeScale);
    const isFastScale = timeScale > 6;

    if (isFastScale) {
      // Pour toutes les vitesses élevées (> x6 : x8, x12, x16, x20) : sous-pas fins synchronisés
      // entre physique, signaux et IA pour garantir le passage ◇ -> ! -> VERTICAL sans saut de boucle.
      const totalSimDt = Math.min(0.64, Math.max(0.001, dtRaw * timeScale));
      const subSteps = Math.min(16, Math.max(2, Math.ceil(totalSimDt / 0.04)));
      const subDt = totalSimDt / subSteps;
      for (let s = 0; s < subSteps; s++) {
        this.stepSimulation(subDt, subDt, subDt);
      }
    } else {
      const baseDt = Math.min(0.04, Math.max(0.001, dtRaw));
      const steps = Math.max(1, Math.min(6, timeScale));
      for (let s = 0; s < steps; s++) {
        this.stepSimulation(baseDt, baseDt, baseDt);
      }
    }

    if (this.isWorkerHost) return;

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
    const tramTunnelF = computeTunnelFactor(this.tunnelZones, this.tram.s, 10);
    const activeTun = findActiveTunnelZone(this.tunnelZones, this.tram.s);
    this.tunnelFactor = tramTunnelF;
    this.activeTunnelLabel = activeTun ? activeTun.label : null;
    const segPlayer = getSceneryAt(this.segments, this.tram.s);
    this.trackSurface = classifyTrackSurface({
      lineId: this.lineId,
      grassTrack: Boolean(segPlayer.grassTrack),
      scenery: segPlayer.scenery,
      inTunnel: tramTunnelF >= 0.45,
    });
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
        const aheadObj = this.aheadTrams.find((a) => a.id === ridingId);
        const oppObj = !aheadObj ? this.oppositeTrams.find((o) => o.id === ridingId) : undefined;
        const aiTram = aheadObj ?? oppObj;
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

  public stepSimulation(dt: number, worldAiDt = dt, tramAiDt = worldAiDt) {
    const clockMult = this.getClockMultiplier();
    const clockDt = dt * clockMult;
    this.telemetry.simTimeSec += dt;
    this.telemetry.clockTimeSec += clockDt;
    this.telemetry.elapsedRunSec += dt;
    if (this.lineId === 'T14' && this.t14BranchTrams.length > 0) {
      const stepped = stepT14BranchFleet(this.t14BranchTrams, this.t14NextMlvTrack, tramAiDt);
      this.t14BranchTrams = stepped.trams;
      this.t14NextMlvTrack = stepped.hub.nextMlvTrack;
      this.esblyHub = stepped.hub;
    }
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

    // 1. Dynamic weather cycle + storm thunder (gérés par WeatherManager)
    const weatherTick = this.weatherManager.update(dt, clockDt, isFastScale, this.weather, (label) => {
      this.pushToast(TOASTS.WEATHER_EVOLVED(label), 'INFO');
    });
    this.targetWeather = this.weatherManager.targetWeather;
    this.dynamicWeatherIdx = this.weatherManager.dynamicIdx;
    this.stormThunderTimer = this.weatherManager.stormThunderTimer;
    this.stormFlashIntensity = weatherTick.flashIntensity;
    if (weatherTick.thunder) {
      audioEngine.playThunderClap();
    }

    // 2. Wiper sweep animation + stroke SFX (+ lave-glace automatique)
    if ((this.tram.washerActiveTimer ?? 0) > 0) {
      this.tram.washerActiveTimer = Math.max(0, (this.tram.washerActiveTimer ?? 0) - dt);
    }
    const washerSweeping = this.tram.powered && (this.tram.washerActiveTimer ?? 0) > 0;
    if (this.tram.powered && (this.tram.wiperLevel > 0 || washerSweeping)) {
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

    // 2a. Approche avion d'Orly (coupé aux vitesses rapides >= x12)
    if (!isFastScale) {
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

    // 2a. Smooth sliding bulkhead door animation (runs while walking or driving)
    this.tram.cabADoorOpening = stepCabDoorOpening(
      this.tram.cabADoorOpening ?? 0,
      Boolean(this.tram.cabADoorOpen),
      dt
    );
    this.tram.cabBDoorOpening = stepCabDoorOpening(
      this.tram.cabBDoorOpening ?? 0,
      Boolean(this.tram.cabBDoorOpen),
      dt
    );

    // 2b. Walking mode movement & collisions complètes (portes ouvertes, quais, mobilier, poteaux, bâtiments, rames, voitures)
    if (this.tram.controlMode === 'WALKING') {
      this.stepWalkingSimulation(dt);
    }

    this.stepDrivingSimulation(dt, worldAiDt, tramAiDt, clockMult, isFastScale);
  }

  public stepWalkingSimulation(dt: number) {
    return stepWalkingSimulationImpl(this, dt);
  }

  public stepDrivingSimulation(
    dt: number,
    worldAiDt: number,
    tramAiDt: number,
    clockMult: number,
    isFastScale: boolean
  ) {
    return stepDrivingSimulationImpl(this, dt, worldAiDt, tramAiDt, clockMult, isFastScale);
  }

  public checkTramCollisions() {
    return checkTramCollisionsImpl(this);
  }

  public forceSignalDetectionAtCab(
    ix: IntersectionState,
    isCabA: boolean,
    fromBot: boolean,
    sourceLabel?: string
  ) {
    return forceSignalDetectionAtCabImpl(this, ix, isCabA, fromBot, sourceLabel);
  }

  public checkRoadVehicleCollisions(
    playerMinS: number,
    playerMaxS: number,
    playerMidX: number,
    playerMovingPosS: boolean
  ) {
    return checkRoadVehicleCollisionsImpl(this, playerMinS, playerMaxS, playerMidX, playerMovingPosS);
  }

  public triggerVehicleAccident(
    contactS: number,
    contactX: number,
    summary: string,
    playerEnd: 'POS_S' | 'NEG_S',
    ix: IntersectionState | null,
    vehicle: RoadVehicle | null
  ) {
    return triggerVehicleAccidentImpl(this, contactS, contactX, summary, playerEnd, ix, vehicle);
  }

  public startAccidentEvacuation() {
    return startAccidentEvacuationImpl(this);
  }

  public chooseAccidentRemoval(mode: 'HLP_DEPOT' | 'TOW_DEPOT' | 'SIDING_CLEAR') {
    return chooseAccidentRemovalImpl(this, mode);
  }

  public cancelAccidentHlpMode() {
    return cancelAccidentHlpModeImpl(this);
  }

  public completeAccidentClearance() {
    return completeAccidentClearanceImpl(this);
  }

  public finalizeAccidentRecovery() {
    return finalizeAccidentRecoveryImpl(this);
  }

  public callPccForCollision() {
    return callPccForCollisionImpl(this);
  }

  public announceCollision() {
    return announceCollisionImpl(this);
  }

  public cut750vForCollision() {
    return cut750vForCollisionImpl(this);
  }

  public completeCollisionInspection() {
    return completeCollisionInspectionImpl(this);
  }

  public finishCollisionMission() {
    return finishCollisionMissionImpl(this);
  }

  public updateAntiBugWatchdog(dt: number) {
    return updateAntiBugWatchdogImpl(this, dt);
  }

  public updateAccidentRecovery(dt: number) {
    return updateAccidentRecoveryImpl(this, dt);
  }

  public updateWalkingListenerPassingWhoosh() {
    return updateWalkingListenerPassingWhooshImpl(this);
  }

  public updatePlayerTramAutopilot(dt: number) {
    return updatePlayerTramAutopilotImpl(this, dt);
  }

  public triggerTrackJolt(
    amp: number,
    latSign: number,
    kind: 'SWITCH' | 'CROSSING' | 'DOUBLE_TRACK',
    spatialScale: number,
    pan = 0
  ) {
    return triggerTrackJoltImpl(this, amp, latSign, kind, spatialScale, pan);
  }

  public updateCabMotionPhysics(
    dt: number,
    seg: TrackSegment,
    nextSpeed: number,
    prevSpeed: number,
    accel: number
  ) {
    return updateCabMotionPhysicsImpl(this, dt, seg, nextSpeed, prevSpeed, accel);
  }

  public initParallelTraffic(_playerStartS: number) {
    return initParallelTrafficImpl(this, _playerStartS);
  }

  public updateParallelTraffic(dt: number) {
    return updateParallelTrafficImpl(this, dt);
  }

  public initWorkZone(playerStartS: number) {
    return initWorkZoneImpl(this, playerStartS);
  }

  public isTrack1OriginDepartureClear(excludeTramId?: string): boolean {
    return isTrack1OriginDepartureClearImpl(this, excludeTramId);
  }

  public isOriginTiroirBranchOccupied(branch: 1 | 2, excludeTramId?: string): boolean {
    return isOriginTiroirBranchOccupiedImpl(this, branch, excludeTramId);
  }

  public isOriginTiroirSlot1Occupied(excludeTramId?: string): boolean {
    return isOriginTiroirSlot1OccupiedImpl(this, excludeTramId);
  }

  public isOriginTiroirSlot2Occupied(excludeTramId?: string): boolean {
    return isOriginTiroirSlot2OccupiedImpl(this, excludeTramId);
  }

  public isOriginThroatBusy(excludeTramId?: string): boolean {
    return isOriginThroatBusyImpl(this, excludeTramId);
  }

  public isTerminusTiroirBranchOccupied(branch: 1 | 2, termS: number, excludeTramId?: string): boolean {
    return isTerminusTiroirBranchOccupiedImpl(this, branch, termS, excludeTramId);
  }

  public getTerminusTiroirOccupant(termS: number, branch: 1 | 2): { id: string; entrySimSec: number } | null {
    return getTerminusTiroirOccupantImpl(this, termS, branch);
  }

  public getOriginTiroirOccupant(branch: 1 | 2): { id: string; entrySimSec: number } | null {
    return getOriginTiroirOccupantImpl(this, branch);
  }

  public isTerminusTiroirSlot1Occupied(termS: number, excludeTramId?: string): boolean {
    return isTerminusTiroirSlot1OccupiedImpl(this, termS, excludeTramId);
  }

  public isTerminusTiroirSlot2Occupied(termS: number, excludeTramId?: string): boolean {
    return isTerminusTiroirSlot2OccupiedImpl(this, termS, excludeTramId);
  }

  public isTerminusThroatBusy(termS: number, excludeTramId?: string): boolean {
    return isTerminusThroatBusyImpl(this, termS, excludeTramId);
  }

  public isOriginTiroirClear(excludeTramId?: string): boolean {
    return isOriginTiroirClearImpl(this, excludeTramId);
  }

  public isOriginCompletelyEmpty(excludeTramId?: string): boolean {
    return isOriginCompletelyEmptyImpl(this, excludeTramId);
  }

  public isOriginTiroirEntryOpen(excludeTramId = 'PLAYER'): boolean {
    return isOriginTiroirEntryOpenImpl(this, excludeTramId);
  }

  public isCrossoverDiagonalBusy(sCenter: number, excludeTramId?: string): boolean {
    return isCrossoverDiagonalBusyImpl(this, sCenter, excludeTramId);
  }

  public isTrack1ProvisionalTurnClear(tpS: number, excludeTramId?: string): boolean {
    return isTrack1ProvisionalTurnClearImpl(this, tpS, excludeTramId);
  }

  public isTrack2TerminusDepartureClear(termS: number, excludeTramId?: string): boolean {
    return isTrack2TerminusDepartureClearImpl(this, termS, excludeTramId);
  }

  public getCrossoverSignals(): CrossoverSignalInfo[] {
    return getCrossoverSignalsImpl(this);
  }

  public isTerminusTiroirClear(termS: number, excludeTramId?: string): boolean {
    return isTerminusTiroirClearImpl(this, termS, excludeTramId);
  }

  public isTerminusCompletelyEmpty(termS: number, excludeTramId?: string): boolean {
    return isTerminusCompletelyEmptyImpl(this, termS, excludeTramId);
  }

  public canTakeOrlyDiagonalTurnout(
    forDirection: 'TRACK1_FROM_ORIGIN' | 'TRACK2_FROM_TERMINUS',
    termS: number,
    estArrSec: number,
    estDepSec: number,
    excludeTramId?: string
  ): boolean {
    return canTakeOrlyDiagonalTurnoutImpl(this, forDirection, termS, estArrSec, estDepSec, excludeTramId);
  }

  public shouldUseTerminusFastDiagonal(
    forDirection: 'TRACK1_FROM_ORIGIN' | 'TRACK2_FROM_TERMINUS',
    termS: number,
    estArrSec: number,
    excludeTramId?: string,
    retiringToDepot = false
  ): boolean {
    return shouldUseTerminusFastDiagonalImpl(this, forDirection, termS, estArrSec, excludeTramId, retiringToDepot);
  }

  public hasOrlyDepotLeadBusy(): boolean {
    return hasOrlyDepotLeadBusyImpl(this);
  }

  public computeOrlyDepotDepartureSlot(
    forDirection: 'TRACK1_FROM_ORIGIN' | 'TRACK2_FROM_TERMINUS'
  ): number {
    return computeOrlyDepotDepartureSlotImpl(this, forDirection);
  }

  public isTerminusTiroirEntryOpen(termS: number, excludeTramId = 'PLAYER'): boolean {
    return isTerminusTiroirEntryOpenImpl(this, termS, excludeTramId);
  }

  public getTerminusTiroirEntryAspect(termS: number, excludeTramId = 'PLAYER'): TerminusSwitchAspect {
    return getTerminusTiroirEntryAspectImpl(this, termS, excludeTramId);
  }

  public getOriginTiroirEntryAspect(excludeTramId = 'PLAYER'): TerminusSwitchAspect {
    return getOriginTiroirEntryAspectImpl(this, excludeTramId);
  }

  public hasTerminusArrivalBlockage(termS: number, excludeTramId?: string): { onPlatform: boolean; inThroat: boolean } {
    return hasTerminusArrivalBlockageImpl(this, termS, excludeTramId);
  }

  public hasOriginArrivalBlockage(excludeTramId?: string): { onPlatform: boolean; inThroat: boolean } {
    return hasOriginArrivalBlockageImpl(this, excludeTramId);
  }

  public isTerminusTiroirBranchExitOpen(termS: number, branch: 1 | 2, excludeTramId = 'PLAYER'): boolean {
    return isTerminusTiroirBranchExitOpenImpl(this, termS, branch, excludeTramId);
  }

  public isOriginTiroirBranchExitOpen(branch: 1 | 2, excludeTramId = 'PLAYER'): boolean {
    return isOriginTiroirBranchExitOpenImpl(this, branch, excludeTramId);
  }

  public updateStationVoiceAnnouncements() {
    return updateStationVoiceAnnouncementsImpl(this);
  }

  public updateAiWalkingSpatialAudio() {
    return updateAiWalkingSpatialAudioImpl(this);
  }

  public formatClockHhMm(simTimeSec: number): string {
    return formatClockHhMmImpl(this, simTimeSec);
  }

  public getCanonicalStationDest(st: RouteStation | undefined): string {
    return getCanonicalStationDestImpl(this, st);
  }

  public getCanonicalForwardDest(): string {
    return getCanonicalForwardDestImpl(this);
  }

  public getCanonicalReverseDest(): string {
    return getCanonicalReverseDestImpl(this);
  }

  public getOppScheduleElapsedAt(s: number): number {
    return getOppScheduleElapsedAtImpl(this, s);
  }

  public getSielClockLabel(): string {
    return getSielClockLabelImpl(this);
  }

  public computeRegulatedDepartureSec(
    forDirection: 'TRACK1_FROM_ORIGIN' | 'TRACK2_FROM_TERMINUS',
    scheduleDelaySec: number,
    termS: number,
    minLayoverSec = 18
  ): number {
    return computeRegulatedDepartureSecImpl(this, forDirection, scheduleDelaySec, termS, minLayoverSec);
  }

  public getLinePositionForRelTime(relSec: number): number | null {
    return getLinePositionForRelTimeImpl(this, relSec);
  }

  public getTargetTotalFleetCount(): number {
    return getTargetTotalFleetCountImpl(this);
  }

  public initOppositeTrams(playerStartS: number) {
    return initOppositeTramsImpl(this, playerStartS);
  }

  public notifyBotIncidentDecision(
    tramLabel: string,
    sPos: number,
    incidentTitle: string,
    choiceLabel: string
  ) {
    return notifyBotIncidentDecisionImpl(this, tramLabel, sPos, incidentTitle, choiceLabel);
  }

  public rollBotStationIncident(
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
    return rollBotStationIncidentImpl(this, tramLabel, sPos, stationName, paxCount, platformPax, boarded, isHub);
  }

  public resolveBotBlockedSituation(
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
    return resolveBotBlockedSituationImpl(this, tramLabel, sPos, blockingIx, blockingScene);
  }

  public updateOppositeTrams(dt: number) {
    return updateOppositeTramsImpl(this, dt);
  }

  public updateStationPassengers(dt: number) {
    return updateStationPassengersImpl(this, dt);
  }

  public updatePccRegulation(dt: number) {
    return updatePccRegulationImpl(this, dt);
  }

  /**
   * Règles 3 & 5 : Exception anti-saturation stricte aux deux terminus.
   * Si quai d'arrivée + tiroir + quai de départ sont TOUS pleins ET qu'une rame attend derrière pour entrer,
   * la rame en tête au quai de départ part immédiatement, et la suivante ne s'enchaîne pas derrière.
   */
  public checkTerminusSaturationRelief(now: number) {
    return checkTerminusSaturationReliefImpl(this, now);
  }

  /**
   * IA de régulation PCC : lisse dynamiquement les intervalles de départ aux terminus et en ligne
   * (y compris pour la rame du joueur) afin d'éviter les trains groupés suivis d'un gros trou.
   */
  public equalizeHeadwaysWithPcc() {
    return equalizeHeadwaysWithPccImpl(this);
  }

  public updateEndOfServicePolicy() {
    return updateEndOfServicePolicyImpl(this);
  }

  /**
   * Injection contrôlée de rames de réserve depuis le dépôt d'Orly (uniquement côté Orly, jamais depuis Place d'Italie).
   */
  public dispatchOrlyDepotTramIfNeeded() {
    return dispatchOrlyDepotTramIfNeededImpl(this);
  }

  /**
   * Rare terminus provisoire ponctuel pour une rame IA très retardée afin de combler un trou dans l'autre sens.
   */
  public assignRareAiProvisionalTerminusIfNeeded() {
    return assignRareAiProvisionalTerminusIfNeededImpl(this);
  }

  public initAheadTrams(playerStartS: number) {
    return initAheadTramsImpl(this, playerStartS);
  }

  public updateAheadTrams(dt: number) {
    return updateAheadTramsImpl(this, dt);
  }

  public updateIntersections(dt: number) {
    return updateIntersectionsImpl(this, dt);
  }

  public updateIntersectionVehicles(ix: IntersectionState, dt: number) {
    return updateIntersectionVehiclesImpl(this, ix, dt);
  }

  public updateTerminusSwitch(_dt: number) {
    return updateTerminusSwitchImpl(this, _dt);
  }

  public updateOriginSwitch(_dt: number) {
    return updateOriginSwitchImpl(this, _dt);
  }

  public updateOrlyDepotSignal() {
    return updateOrlyDepotSignalImpl(this);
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
            displayAspect: resolveR17DisplayAspect(ix.r17, ix.faultTimer, ix.faultMode),
            faultMode: (ix.faultTimer ?? 0) > 0 ? (ix.faultMode ?? 'FLASHING_DISC') : null,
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
          const revR17 = ix.r17Rev ?? ix.r17;
          nextIx = {
            name: ix.name,
            distanceM: Math.max(0, Math.round(d)),
            r17: revR17,
            displayAspect: resolveR17DisplayAspect(revR17, ix.faultTimer, ix.faultMode),
            faultMode: (ix.faultTimer ?? 0) > 0 ? (ix.faultMode ?? 'FLASHING_DISC') : null,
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
    const nextPowerSec = (() => {
      for (const ps of this.powerSections) {
        const d = ps.startS - this.tram.s;
        if (d >= -25 && d <= 450) {
          return {
            kind: ps.kind,
            distanceM: Math.max(0, Math.round(d)),
            toVoltage: ps.toVoltage,
            label: ps.label,
          };
        }
      }
      return null;
    })();
    const activeFault = (() => {
      for (const f of this.manualSwitchFaults) {
        if (f.state === 'FAULTED') {
          return {
            id: f.id,
            name: f.name,
            distanceM: Math.round(f.s - this.tram.s),
            targetBranch: f.targetBranch,
            reason: f.faultReason,
          };
        }
      }
      return null;
    })();
    const atPlatformStation = this.findPlatformAtTram();
    const nextStRef = this.stations[this.nextStationIndex];
    const stopRefS = atPlatformStation?.s ?? (nextStRef && Math.abs(nextStRef.s - this.tram.s) < 90 ? nextStRef.s : null);
    const shoulderStopErrorM = stopRefS !== null ? computeShoulderStopOffsetM(this.tram.s, stopRefS) : null;

    return {
      status: this.status,
      direction: this.direction,
      lineId: this.lineId,
      lineShortCode: this.lineId === 'T14' ? this.t14MissionCode : lineCfg.shortCode,
      lineColorHex: lineCfg.colorHex,
      lineAccentHex: lineCfg.accentHex,
      rollingStockName: lineCfg.rollingStockName,
      isSingleTrack: this.isSingleTrack,
      t14MissionCode: this.t14MissionCode,
      t14ExpressMode: this.t14ExpressMode,
      powerSections: this.powerSections,
      nextPowerSection: nextPowerSec,
      manualSwitchFaults: this.manualSwitchFaults.map((f) => ({ ...f })),
      activeManualSwitchFault: activeFault,
      shoulderStopErrorM,
      t14BranchTrams: this.lineId === 'T14' ? this.t14BranchTrams.map((t) => ({ ...t })) : undefined,
      esblyHub: this.lineId === 'T14' && this.esblyHub ? { ...this.esblyHub } : null,
      tunnelFactor: this.tunnelFactor,
      activeTunnelLabel: this.activeTunnelLabel,
      trackSurface: this.trackSurface,
      tractionEngaging: this.tractionDelayState.engaging,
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
        blockedDoorIndices: this.tram.blockedDoorIndices ? [...this.tram.blockedDoorIndices] : [],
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
      accidentRecovery: this.accidentRecovery ? { ...this.accidentRecovery } : null,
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
    return getStationSielInfoImpl(this, stationId);
  }

  public togglePccAutoRegulation(enabled?: boolean) {
    return togglePccAutoRegulationImpl(this, enabled);
  }

  public preparePlayerTramForAutopilot() {
    return preparePlayerTramForAutopilotImpl(this);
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
    audioEngine.setTimeScale(scale);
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
        this.walk.y = 1.78;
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
    this.walk.y = 1.78;
    this.walk.yaw = 0;
    this.walk.pitch = 0;
    this.syncAudioStateNow(true);
    this.pushToast(`Téléporté à pied sur le quai de ${st.name}.`, 'INFO');
  }

  public switchActiveCabFree(targetCab: 'A' | 'B') {
    return switchActiveCabFreeImpl(this, targetCab);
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
    this.tram.blockedDoorIndices = [];
    this.tram.doorBlockMode = 'NONE';
    this.tram.doorForceCloseNeeded = false;
    this.doorBlockedGapByIdx = {};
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
      ix.faultMode = null;
      ix.faultRuleWarned = false;
      ix.faultFullStopMade = false;
      ix.vehicles = ix.vehicles.filter((v) => !v.strandedOnRails && !v.crashed);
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
    return logPccDecisionImpl(this, category, title, detail);
  }

  public updateT3aCrossing(dt: number) {
    return updateT3aCrossingImpl(this, dt);
  }

  public pccManualDispatchOrly() {
    return pccManualDispatchOrlyImpl(this);
  }

  public pccManualSetProvisionalTerminus(stationId: string | null) {
    return pccManualSetProvisionalTerminusImpl(this, stationId);
  }

  public pccManualForceEqualize() {
    return pccManualForceEqualizeImpl(this);
  }

  public pccManualHoldOrReleaseTram(tramId: string, action: 'HOLD_60' | 'RELEASE') {
    return pccManualHoldOrReleaseTramImpl(this, tramId, action);
  }

  public dismissSaeivPaceNotice() {
    return dismissSaeivPaceNoticeImpl(this);
  }

  public scheduleOrApplyPlayerPace(
    mode: RegulationPaceMode,
    source: 'AUTO' | 'MANUAL',
    delayHintSec = 0
  ) {
    return scheduleOrApplyPlayerPaceImpl(this, mode, source, delayHintSec);
  }

  public pccManualSendToOrlyDepot(tramId: string) {
    return pccManualSendToOrlyDepotImpl(this, tramId);
  }

  public pccManualSetTramPace(tramId: string, mode: 'CATCHUP' | 'SLOW' | 'NORMAL') {
    return pccManualSetTramPaceImpl(this, tramId, mode);
  }

  public pccDebugTramAction(tramId: string, action: PccTramDebugAction) {
    return pccDebugTramActionImpl(this, tramId, action);
  }

  public pccDebugResetAllSignals() {
    return pccDebugResetAllSignalsImpl(this);
  }

  public pccDebugRecalculateAllSchedules() {
    return pccDebugRecalculateAllSchedulesImpl(this);
  }

  public pccManualSkipNextStop(tramId: string) {
    return pccManualSkipNextStopImpl(this, tramId);
  }

  public pccManualSetTramProvisionalTerminus(tramId: string, stationId: string | null) {
    return pccManualSetTramProvisionalTerminusImpl(this, tramId, stationId);
  }

  public pccManualToggleLocalInterruption() {
    return pccManualToggleLocalInterruptionImpl(this);
  }

  public pccToggleStationSectionInterruption(stationId: string) {
    return pccToggleStationSectionInterruptionImpl(this, stationId);
  }

  public pccSetStationClosed(stationId: string, closed?: boolean) {
    return pccSetStationClosedImpl(this, stationId, closed);
  }

  public pccStationHoldAction(stationId: string, action: 'HOLD_60' | 'RELEASE') {
    return pccStationHoldActionImpl(this, stationId, action);
  }

  public pccStationSignalControl(
    stationId: string,
    mode: 'AUTO' | 'FORCE_OPEN' | 'HOLD_RED'
  ) {
    return pccStationSignalControlImpl(this, stationId, mode);
  }

  public pccStationCrowdAction(
    stationId: string,
    action: 'EVACUATE' | 'SURGE',
    direction: 'DIR1' | 'DIR2' | 'BOTH' = 'BOTH'
  ) {
    return pccStationCrowdActionImpl(this, stationId, action, direction);
  }

  public pccStationAnnouncement(
    stationId: string,
    preset: 'PERTURBATION' | 'RETARD' | 'EVACUATION' | 'NORMAL'
  ) {
    return pccStationAnnouncementImpl(this, stationId, preset);
  }

  public pccStationIncidentAction(
    stationId: string,
    kind: 'BAGAGE_OUBLIE' | 'MALAISE_VOYAGEUR' | 'DEFAUT_SIGNAL' | 'CLEAR'
  ) {
    return pccStationIncidentActionImpl(this, stationId, kind);
  }

  public pccTramExtraAction(
    tramId: string,
    action: 'HOLD_30' | 'EVACUATE_HLP' | 'RADIO_CALL'
  ) {
    return pccTramExtraActionImpl(this, tramId, action);
  }

  public pccManualToggleTrafficInterruption() {
    return pccManualToggleTrafficInterruptionImpl(this);
  }

  public pccManualClearDisruptions() {
    return pccManualClearDisruptionsImpl(this);
  }

  public updateVisibleIncidents(dt: number) {
    return updateVisibleIncidentsImpl(this, dt);
  }

  public cleanup() {
    this.aheadTrams.length = 0;
    this.oppositeTrams.length = 0;
    this.visibleIncidents.length = 0;
    this.t3aTrams.length = 0;
    this.pccDecisionLog.length = 0;
    this.sielCache.clear();
    this.schedDelayCalcAtSec.clear();
    this.paceAssignedAtSec.clear();
    this.pccFastTramIds.clear();
    this.passedTrackFeatureS.clear();
    this.passengerTickAccum = 0;
    this.farVehicleDtAccum = 0;
    this.farParallelDtAccum = 0;
    this.toast = null;
    this.pccMessage = null;
    if (!this.isWorkerHost) {
      audioEngine.cleanup();
    }
  }
}

export function nextStationConn(conns: string[]): string {
  return conns.join(', ');
}

