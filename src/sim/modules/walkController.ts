/**
 * Rôle : Gère le mode à pied/voyageur (déplacements, caméra, collisions quais/mobiliers/pupitre/siège/cloisons cabines, montée/descente, interactions portes/réparation et audio spatialisé à pied).
 * Lit : engine (walk, tram, stations, segments, aheadTrams, oppositeTrams, visibleIncidents), cabBulkhead, audioEngine, lineRegistry.
 * Modifie : engine.walk (s, x, y, yaw, pitch, insideTram, ridingTramId), engine.cabLookYaw/Pitch et engine.tram.controlMode lors d'une prise/sortie de poste.
 * Ne doit pas : Traverser la cloison cabine fermée, le pupitre ou la chaise, ni dessiner ou appeler React directement.
 */
import type { TramSimulationEngine } from '../tramEngine';
import {
  audioEngine,
  AudioListenerSpec,
  AudioSourceSpec,
  ContinuousAiTramAudioSpec,
  SpeechSourceSpec,
  TramAudioTrackerFn,
} from '../audioEngine';
import {
  buildRouteForLine,
  getHeadwayMinutesAtHourForLine,
  getLineConfig,
  getOppositeTrackCenterOffsetForLine,
} from '../lineRegistry';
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
} from '../t9LineData';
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
  rollR25Sequence,
  rollSignalDetectionRangeM,
  rollSignalOpenDurationSec,
} from '../signalStateMachine';
import { getTunnelGeometryMetrics } from '../immersionPhysics';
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
} from '../data/pccMessages';
import { getDynamicPresetAnnouncement, PRESET_ANNOUNCEMENTS } from '../data/announcements';
import { buildBackgroundRadioIncident } from '../data/incidentCatalog';
import { TOASTS } from '../data/toastMessages';
import {
  CAB_MIN_WALK_REL_S,
  findNearbyCabBulkheadDoor,
  getCabStandSpawnRelS,
  isInsideCabZone,
  resolveBulkheadCollision,
  resolveCabFurnitureCollision,
} from '../cabBulkhead';
import {
  CAR_COLORS,
  EMPTY_MASS_KG,
  GRAVITY,
  MAX_EMERGENCY_BRAKE_N,
  MAX_SERVICE_BRAKE_N,
  MAX_TRACTION_N,
  TRAM_LENGTH_M,
} from './constants';
import { PassengerManager } from './passengerManager';
import { TrafficManager } from './trafficManager';
import { WEATHER_PROFILES, WeatherManager } from './weatherManager';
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
} from '../types';

export function standUpFromSeatImpl(engine: TramSimulationEngine) {
    engine.exitDriverSeat();
  }

export function sitBackInCabImpl(engine: TramSimulationEngine, targetCab?: 'A' | 'B') {
    if (engine.status !== 'RUNNING') return;
    if (engine.tram.controlMode === 'DRIVING') return;
    engine.playerRole = 'DRIVER';
    engine.sandbox.aiPlayerTramAutopilot = false;
    engine.walk.seated = false;
    engine.walk.seatKind = null;
    engine.walk.ridingTramId = null;
    engine.walk.insideTram = false;
    engine.tram.cabADoorOpen = false;
    engine.tram.cabBDoorOpen = false;
    engine.switchToCab(targetCab ?? engine.tram.activeCab);
  }

export function exitDriverSeatImpl(engine: TramSimulationEngine) {
    if (engine.status !== 'RUNNING' || engine.tram.controlMode !== 'DRIVING') return;
    if (Math.abs(engine.tram.speedKmh) >= 1.2) {
      engine.pushToast('Immobilisez d’abord la rame (< 1 km/h) pour vous lever.', 'WARNING');
      return;
    }

    engine.tram.throttleCommand = 0;
    engine.tram.notch = 0;
    engine.tram.sandingActive = false;

    const cabPos = engine.getCabWorldPositions();
    const atPlat = engine.findPlatformAtTram();
    const doorTarget = engine.getFaultyDoorWorldPos();

    // Si une porte est en défaut manuel, sortie directe sur le quai face à la porte bloquée
    if (engine.tram.doorManualFixNeeded && doorTarget) {
      let spawnSideX = engine.tram.onDepartureTrack ? -5.6 : 2.35;
      if (!engine.tram.onDepartureTrack && atPlat) {
        const side = engine.getPlatformSideForActiveCab(atPlat);
        spawnSideX = side === 'LEFT' ? -2.25 : 2.35;
      }
      const spawnS = engine.tram.activeCab === 'A' ? cabPos.cabAS - 2.2 : cabPos.cabBS + 2.2;
      const isOnPlatform = engine.isPointOnConcretePlatform(spawnS, spawnSideX);
      const initYaw = Math.atan2(doorTarget.x - spawnSideX, doorTarget.s - spawnS);

      engine.tram.controlMode = 'WALKING';
      engine.walk = {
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
      engine.syncAudioStateNow(true);
      audioEngine.playCabDoor();
      audioEngine.playSeatSwivel();
      const sideChar = doorTarget.side === 'LEFT' ? 'G' : 'D';
      engine.pushToast(
        `Sorti sur le quai : rejoignez la porte ${sideChar}${doorTarget.doorNumber} pour la fermer manuellement.`,
        'INFO'
      );
      return;
    }

    // Mode libre : le conducteur se lève DANS sa cabine de conduite isolée (porte coulissante fermée derrière lui)
    const tramLen = engine.getTramLengthM();
    const spawnRelS = getCabStandSpawnRelS(tramLen, engine.tram.activeCab);
    const spawnS = cabPos.cabBS + spawnRelS;
    const centerX = engine.getTramCenterXAtWorldS(spawnS);
    // Face forward toward the windshield so turning 180° reveals the tinted glass bulkhead & sliding door
    const initYaw = engine.tram.activeCab === 'A' ? 0 : Math.PI;

    engine.tram.controlMode = 'WALKING';
    engine.tram.cabADoorOpen = false;
    engine.tram.cabBDoorOpen = false;
    engine.walk = {
      s: spawnS,
      x: centerX,
      y: 2.02,
      yaw: initYaw,
      pitch: 0,
      insideTram: true,
      bobPhase: 0,
      moveForward: 0,
      moveStrafe: 0,
      seated: false,
      seatKind: null,
      ridingTramId: 'PLAYER',
      ridingRelS: spawnRelS,
      ridingRelX: 0,
    };
    engine.syncAudioStateNow(true);
    audioEngine.playCabDoor();
    audioEngine.playSeatSwivel();
    engine.pushToast(
      'Vous êtes debout dans votre rame : marchez, descendez (E) ou reprenez le poste à tout moment.',
      'INFO'
    );
  }

export function toggleSitWalkImpl(engine: TramSimulationEngine) {
    if (engine.status !== 'RUNNING' || engine.tram.controlMode !== 'WALKING') return;
    if (engine.walk.seated) {
      engine.walk.seated = false;
      engine.walk.seatKind = null;
      engine.walk.y = engine.walk.insideTram
        ? 1.78
        : engine.isPointOnConcretePlatform(engine.walk.s, engine.walk.x)
          ? 1.78
          : 1.54;
      engine.pushToast('Vous êtes de nouveau debout.', 'INFO');
      return;
    }

    if (engine.walk.insideTram) {
      engine.walk.seated = true;
      engine.walk.seatKind = 'TRAM_SEAT';
      engine.walk.y = 1.28;
      engine.walk.moveForward = 0;
      engine.walk.moveStrafe = 0;
      engine.pushToast('Installé sur un siège passager du Citadis 405.', 'INFO');
      return;
    }

    if (engine.isPointOnConcretePlatform(engine.walk.s, engine.walk.x)) {
      engine.walk.seated = true;
      engine.walk.seatKind = 'BENCH';
      engine.walk.y = 1.26;
      engine.walk.moveForward = 0;
      engine.walk.moveStrafe = 0;
      engine.pushToast(
        `Assis sur le banc de la station — observez le trafic et les ${engine.isSingleTrack ? 'écrans Infogare' : 'panneaux SIEL'}.`,
        'INFO'
      );
      return;
    }

    engine.pushToast('Approchez un banc de station ou montez dans une rame pour vous asseoir.', 'INFO');
  }

export function setWalkInputImpl(engine: TramSimulationEngine, moveForward: number, moveStrafe: number) {
    engine.walk.moveForward = Math.max(-1, Math.min(1, moveForward));
    engine.walk.moveStrafe = Math.max(-1, Math.min(1, moveStrafe));
  }

export function adjustWalkLookImpl(engine: TramSimulationEngine, deltaYaw: number, deltaPitch = 0) {
    if (engine.tram.controlMode !== 'WALKING') return;
    engine.walk.yaw += deltaYaw;
    engine.walk.pitch = Math.max(-0.28, Math.min(0.28, engine.walk.pitch + deltaPitch));
  }

export function adjustCabLookImpl(engine: TramSimulationEngine, deltaYaw: number, deltaPitch = 0) {
    if (engine.tram.controlMode !== 'DRIVING') return;
    const maxYaw = 0.78;
    const minPitch = -0.38;
    const maxPitch = 0.34;
    engine.cabLookYaw = Math.max(-maxYaw, Math.min(maxYaw, engine.cabLookYaw + deltaYaw));
    engine.cabLookPitch = Math.max(minPitch, Math.min(maxPitch, engine.cabLookPitch + deltaPitch));
  }

export function resetCabLookImpl(engine: TramSimulationEngine) {
    engine.cabLookYaw = 0;
    engine.cabLookPitch = 0;
  }

export function recenterWalkLookTowardTargetImpl(engine: TramSimulationEngine) {
    if (engine.tram.controlMode !== 'WALKING') return;
    const doorTarget = engine.getFaultyDoorWorldPos();
    if (
      doorTarget &&
      engine.tram.doorManualFixNeeded &&
      engine.tram.doorManualPhase !== 'DONE' &&
      engine.tram.doorManualPhase !== 'NONE'
    ) {
      engine.walk.yaw = Math.atan2(doorTarget.x - engine.walk.x, doorTarget.s - engine.walk.s);
      engine.walk.pitch = 0;
      return;
    }
    const cabPos = engine.getCabWorldPositions();
    const goToSameCab =
      engine.tram.terminusPhase === 'NONE' && !engine.tram.onDepartureTrack;
    const targetCab = goToSameCab
      ? engine.tram.activeCab
      : engine.tram.activeCab === 'A'
        ? 'B'
        : 'A';
    const targetS = targetCab === 'B' ? cabPos.cabBS : cabPos.cabAS;
    const targetX = targetCab === 'B' ? cabPos.cabBX : cabPos.cabAX;
    const dx = targetX - engine.walk.x;
    const ds = targetS - engine.walk.s;
    engine.walk.yaw = Math.atan2(dx, ds);
    engine.walk.pitch = 0;
  }

export function interactWalkImpl(engine: TramSimulationEngine) {
    if (engine.status !== 'RUNNING' || engine.tram.controlMode !== 'WALKING') return;
    const action = engine.computeInteractAction();
    if (!action) {
      engine.pushToast('Rapprochez-vous d’une porte, d’un tram ou d’une cabine.', 'INFO');
      return;
    }

    if (action.kind === 'STAND_UP') {
      engine.toggleSitWalk();
      return;
    }

    if (action.kind === 'PRESS_DOOR_BUTTON') {
      engine.pressPassengerDoorButton(action.doorSide, action.doorIndex);
      return;
    }

    if (action.kind === 'UNBLOCK_DOOR') {
      const doorTarget = engine.getFaultyDoorWorldPos();
      const doorNum = doorTarget?.doorNumber ?? 4;
      const sideChar = doorTarget?.side === 'LEFT' ? 'G' : 'D';
      engine.tram.doorManualPhase = 'KEY_ISOLATE';
      const doorChimeScale = engine.getPlayerTramSpatialScale(95);
      if (doorChimeScale > 0.02) audioEngine.playDoorChime(false, doorChimeScale, engine.sandbox.timeScale);
      engine.pushToast(
        `Seuil porte ${sideChar}${doorNum} dégagé — actionnez maintenant la clé carré (E) pour fermer & verrouiller !`,
        'INFO'
      );
      return;
    }

    if (action.kind === 'MANUAL_CLOSE_DOOR') {
      const doorTarget = engine.getFaultyDoorWorldPos();
      const doorNum = doorTarget?.doorNumber ?? 4;
      const sideChar = doorTarget?.side === 'LEFT' ? 'G' : 'D';
      const faultyCabIdx = engine.tram.blockedDoorIndex ?? 2;
      const faultyCabSide = engine.tram.blockedDoorSide ?? doorTarget?.side ?? 'RIGHT';
      const activeSide =
        engine.tram.openSide ?? engine.tram.blockedDoorSide ?? doorTarget?.side ?? 'RIGHT';
      engine.tram.blockedDoorIndex = null;
      engine.tram.blockedDoorIndices = [];
      engine.tram.blockedDoorSide = null;
      engine.tram.doorBlockMode = 'NONE';
      engine.doorBlockedGapByIdx = {};
      engine.doorBlockReopenPhaseTimer = 0;
      engine.doorForcedPushTimer = 0;
      engine.tram.doorForceCloseNeeded = false;
      engine.tram.doorManualFixNeeded = false;
      engine.tram.doorManualPhase = 'DONE';
      engine.blockedAutoClearTimer = 0;
      engine.stationDoorFailCount = 0;
      engine.tram.forceCloseAttempts = 0;
      engine.activeIncident = null;
      engine.telemetry.incidentsResolved += 1;

      // Isoler définitivement cette porte (elle ne pourra plus jamais s'ouvrir) tout en gardant les autres portes ouvertes pour remonter
      if (faultyCabSide === 'LEFT') {
        engine.tram.isolatedLeftDoors[faultyCabIdx] = true;
        engine.tram.doorLeftOpenings = engine.tram.doorLeftOpenings.map((v, i) =>
          i === faultyCabIdx ? 0 : Math.max(0.85, v)
        );
      } else {
        engine.tram.isolatedRightDoors[faultyCabIdx] = true;
        engine.tram.doorRightOpenings = engine.tram.doorRightOpenings.map((v, i) =>
          i === faultyCabIdx ? 0 : Math.max(0.85, v)
        );
      }
      engine.tram.openSide = activeSide;
      engine.tram.doorState = 'OPEN';
      engine.tram.doorTimer = 0;
      audioEngine.playSwitchClick(true);
      const manualChimeScale = engine.getPlayerTramSpatialScale(95);
      if (manualChimeScale > 0.02) audioEngine.playDoorChime(true, manualChimeScale, engine.sandbox.timeScale);
      engine.pushToast(
        `Porte ${sideChar}${doorNum} isolée & fermée manuellement ! Elle sera débloquée au terminus. Regagnez la cabine ${engine.tram.activeCab}.`,
        'INFO'
      );
      return;
    }

    if (action.kind === 'TOGGLE_CAB_DOOR_A') {
      engine.toggleCabBulkheadDoor('A');
      return;
    }
    if (action.kind === 'TOGGLE_CAB_DOOR_B') {
      engine.toggleCabBulkheadDoor('B');
      return;
    }

    audioEngine.playCabDoor();
    if (action.kind === 'TAKE_CONTROL_AI_TRAM') {
      engine.takeControlOfRidingAiTram();
    } else if (action.kind === 'ENTER_CAB_B') {
      engine.tram.cabADoorOpen = false;
      engine.tram.cabBDoorOpen = false;
      engine.switchToCab('B');
    } else if (action.kind === 'ENTER_CAB_A') {
      engine.tram.cabADoorOpen = false;
      engine.tram.cabBDoorOpen = false;
      engine.switchToCab('A');
    }
  }

export function takeControlOfRidingAiTramImpl(engine: TramSimulationEngine) {
    const ridingId = engine.walk.ridingTramId;
    if (!ridingId || ridingId === 'PLAYER') return;
    const aheadIdx = engine.aheadTrams.findIndex((a) => a.id === ridingId);
    const oppIdx = aheadIdx < 0 ? engine.oppositeTrams.findIndex((o) => o.id === ridingId) : -1;
    if (aheadIdx < 0 && oppIdx < 0) return;

    // 1. Transforme l'ancienne rame du joueur en rame IA pour qu'elle reste sur le réseau
    const oldPhase = engine.tram.terminusPhase;
    if (engine.tram.activeCab === 'A') {
      const oldS = engine.tram.s;
      engine.aheadTrams.push({
        id: `ahead-${engine.aiSeq++}`,
        s: oldS,
        speedMs: engine.tram.speedMs,
        doorState: engine.tram.doorState,
        dwellTimer: engine.tram.doorState === 'CLOSED' ? 0 : Math.max(4.2, engine.tram.doorTimer),
        lastServedStationId: null,
        braking: engine.tram.speedMs < 0.4,
        delayedReason: engine.tram.damaged ? 'Rame endommagée' : null,
        delayTimer: 0,
        destinationLabel: engine.getPlayerDestinationInfo().label,
        scheduleLeadSec: engine.playerScheduleShiftSec,
        passengerCount: engine.tram.passengerCount,
        maxPassengers: engine.tram.maxPassengers,
        turnaroundPhase:
          oldPhase === 'NONE' || oldPhase === 'RETURN_READY' ? 'NONE' : oldPhase,
        turnaroundTimer: 0,
        returnDepartureSimSec: engine.tram.returnDepartureSimSec,
        useDiagonalTurnout: engine.tram.onDepartureTrack,
        turnoutTargetS: engine.getActiveTerminusS(),
        tiroirBranch: engine.tram.tiroirBranch,
        shortTurnStationId: engine.playerShortTurnStationId,
        shortTurnStationName: null,
        provisionalShortTurnS: null,
        lateralX: engine.tram.lateralX,
        tailLateralX: engine.tram.tailLateralX,
        damaged: engine.tram.damaged,
        damagedWorldEnd: engine.tram.damagedWorldEnd,
      });
    } else {
      const oldS = engine.tram.s;
      engine.oppositeTrams.push({
        id: `opp-${engine.aiSeq++}`,
        s: oldS,
        speedMs: engine.tram.speedMs,
        headlights: engine.tram.headlights,
        braking: engine.tram.speedMs < 0.4,
        doorState: engine.tram.doorState,
        dwellTimer: engine.tram.doorState === 'CLOSED' ? 0 : Math.max(4.2, engine.tram.doorTimer),
        lastServedStationId: null,
        delayedReason: engine.tram.damaged ? 'Rame endommagée' : null,
        delayTimer: 0,
        destinationLabel: engine.getPlayerDestinationInfo().label,
        scheduleLeadSec: 0,
        passengerCount: engine.tram.passengerCount,
        maxPassengers: engine.tram.maxPassengers,
        turnaroundPhase:
          oldPhase === 'RETURN_READY' || oldPhase === 'NONE' ? 'NONE' : oldPhase,
        turnaroundTimer: 0,
        returnDepartureSimSec: engine.tram.returnDepartureSimSec,
        useDiagonalTurnout: engine.tram.onDepartureTrack,
        turnoutTargetS: 0,
        tiroirBranch: engine.tram.tiroirBranch,
        shortTurnStationId: engine.playerShortTurnStationId,
        shortTurnStationName: null,
        provisionalShortTurnS: null,
        lateralX: engine.tram.lateralX,
        tailLateralX: engine.tram.tailLateralX,
        damaged: engine.tram.damaged,
        damagedWorldEnd: engine.tram.damagedWorldEnd,
      });
    }

    // 2. Réinitialisation commune du poste de conduite joueur
    engine.playerRole = 'DRIVER';
    engine.sandbox.aiPlayerTramAutopilot = false;
    engine.tram.controlMode = 'DRIVING';
    engine.tram.powered = true;
    engine.tram.headlights = true;
    engine.tram.hazardsOn = false;
    engine.tram.highVisVest = false;
    engine.walk.highVisVest = false;
    engine.tram.damaged = false;
    engine.tram.damagedWorldEnd = undefined;
    engine.tram.damageSeverity = undefined;
    engine.tram.damageDetails = undefined;
    engine.tram.serviceMode = undefined;
    engine.evacuatedEmptyRun = false;
    engine.playerLockedToOrlyDepot = false;
    engine.accidentRecovery = null;
    if (
      engine.activeIncident &&
      (engine.activeIncident.startsWith('ACCIDENT') ||
        engine.activeIncident.startsWith('COLLISION') ||
        engine.activeIncident.startsWith('TRAFIC INTERROMPU'))
    ) {
      engine.activeIncident = null;
    }
    engine.pccOverrideSignalId = null;
    engine.pccOverrideSignalMaxKmh = null;
    engine.exitSigArmedId = null;
    engine.exitSigElapsedSec = 0;
    engine.exitSigTimedOutId = null;
    engine.playerStoppedAtPlatformSec = 0;
    engine.tram.throttleCommand = 0;
    engine.tram.notch = 0;
    engine.tram.isEmergencyBrake = false;
    engine.tram.emergencyReason = null;
    engine.tram.blockedDoorIndex = null;
    engine.tram.blockedDoorIndices = [];
    engine.tram.blockedDoorSide = null;
    engine.tram.doorBlockMode = 'NONE';
    engine.doorBlockedGapByIdx = {};
    engine.doorBlockReopenPhaseTimer = 0;
    engine.doorForcedPushTimer = 0;
    engine.tram.doorForceCloseNeeded = false;
    engine.tram.doorManualFixNeeded = false;
    engine.tram.doorManualPhase = 'NONE';
    engine.tram.passengerAlarmActive = false;
    engine.tram.forceCloseAttempts = 0;
    engine.activeStopAlightLeft = 0;
    engine.activeStopPaxFracAccum = 0;
    engine.pendingStationIntervention = null;
    engine.activeRadioIncident = null;
    engine.radioIncidentSpeedCapKmh = null;
    engine.radioIncidentSpeedCapTimer = 0;
    engine.pendingLockOnClose = false;
    engine.aiDriverDwellTimer = 0;
    engine.stationDoorFailCount = 0;
    engine.playerClosedStallSec = 0;
    engine.radioIncidentHoldTimer = 0;
    engine.radioIncidentHoldReason = null;
    engine.pccRegulation.holdUntilNotice = false;
    engine.pccRegulation.holdReason = null;
    engine.pccRegulation.holdRemainingSec = 0;
    engine.walk.insideTram = false;
    engine.walk.seated = false;
    engine.walk.seatKind = null;
    engine.walk.ridingTramId = null;
    engine.walk.moveForward = 0;
    engine.walk.moveStrafe = 0;
    engine.announcedApproachSet.clear();
    engine.announcedArrivalSet.clear();
    engine.departedAnnouncedSet.clear();
    engine.returnServedIds.clear();
    engine.passedSwitchIds.clear();
    engine.passedTrackFeatureS.clear();
    engine.sielCache.clear();

    const applyAiDoorsToPlayer = (
      doorState: DoorState,
      dwellTimer: number,
      platSide: DoorSide
    ) => {
      if (doorState === 'CLOSED') {
        engine.tram.doorState = 'CLOSED';
        engine.tram.doorsLocked = true;
        engine.pendingLockOnClose = false;
        engine.tram.authorizedSide = null;
        engine.tram.openSide = null;
        engine.tram.doorTimer = 0;
        engine.tram.doorLeftOpenings = [0, 0, 0, 0, 0, 0];
        engine.tram.doorRightOpenings = [0, 0, 0, 0, 0, 0];
        engine.tram.doorLeftStates = ['CLOSED', 'CLOSED', 'CLOSED', 'CLOSED', 'CLOSED', 'CLOSED'];
        engine.tram.doorRightStates = ['CLOSED', 'CLOSED', 'CLOSED', 'CLOSED', 'CLOSED', 'CLOSED'];
      } else {
        engine.tram.doorState = doorState === 'CLOSING' ? 'OPEN' : doorState;
        engine.tram.doorsLocked = false;
        engine.pendingLockOnClose = false;
        engine.tram.authorizedSide = platSide;
        engine.tram.openSide = platSide;
        engine.tram.doorTimer = Math.max(1.5, dwellTimer);
        if (platSide === 'LEFT') {
          engine.tram.doorLeftOpenings = [1, 1, 1, 1, 1, 1];
          engine.tram.doorRightOpenings = [0, 0, 0, 0, 0, 0];
          engine.tram.doorLeftStates = ['OPEN', 'OPEN', 'OPEN', 'OPEN', 'OPEN', 'OPEN'];
          engine.tram.doorRightStates = ['CLOSED', 'CLOSED', 'CLOSED', 'CLOSED', 'CLOSED', 'CLOSED'];
        } else {
          engine.tram.doorRightOpenings = [1, 1, 1, 1, 1, 1];
          engine.tram.doorLeftOpenings = [0, 0, 0, 0, 0, 0];
          engine.tram.doorRightStates = ['OPEN', 'OPEN', 'OPEN', 'OPEN', 'OPEN', 'OPEN'];
          engine.tram.doorLeftStates = ['CLOSED', 'CLOSED', 'CLOSED', 'CLOSED', 'CLOSED', 'CLOSED'];
        }
      }
    };

    if (aheadIdx >= 0) {
      const ahead = engine.aheadTrams[aheadIdx];
      engine.aheadTrams.splice(aheadIdx, 1);
      engine.tram.activeCab = 'A';
      engine.tram.s = ahead.s;
      engine.prevTramS = ahead.s;
      engine.tram.speedMs = ahead.speedMs;
      engine.tram.speedKmh = ahead.speedMs * 3.6;
      engine.tram.passengerCount = ahead.passengerCount;
      engine.tram.maxPassengers = ahead.maxPassengers;
      engine.tram.damaged = Boolean(ahead.damaged);
      engine.tram.damagedWorldEnd = ahead.damagedWorldEnd;
      engine.tram.lateralX = ahead.lateralX ?? 0;
      engine.tram.tailLateralX = ahead.tailLateralX ?? 0;
      engine.tram.onDepartureTrack = Boolean(
        ahead.useDiagonalTurnout && ahead.s >= engine.getLineTerminusS() - 100
      );
      engine.tram.tiroirBranch = ahead.turnaroundPhase === 'FROM_DEPOT' ? 1 : (ahead.tiroirBranch ?? 1);
      engine.tram.returnDepartureSimSec = ahead.returnDepartureSimSec ?? null;
      engine.tram.terminusPhase =
        ahead.turnaroundPhase === 'FROM_DEPOT'
          ? ahead.s <= -200
            ? 'SHUNT_TO_TIROIR'
            : ahead.s <= -155
              ? 'IN_TIROIR'
              : 'SHUNT_TO_DEPARTURE'
          : ahead.turnaroundPhase
            ? ahead.turnaroundPhase
            : 'NONE';
      engine.tram.departureCountdownSec =
        engine.tram.returnDepartureSimSec !== null
          ? Math.max(0, Math.round(engine.tram.returnDepartureSimSec - engine.telemetry.simTimeSec))
          : null;
      engine.tram.departureAuthorized =
        engine.tram.terminusPhase !== 'AT_DEPARTURE_PLATFORM' ||
        (engine.tram.departureCountdownSec ?? 0) <= 0;
      engine.playerScheduleShiftSec = ahead.scheduleLeadSec ?? 0;
      engine.playerShortTurnStationId = ahead.shortTurnStationId ?? null;

      let bestIdx = engine.stations.length - 1;
      for (let i = 0; i < engine.stations.length; i++) {
        if (engine.stations[i].s >= engine.tram.s - 15) {
          bestIdx = i;
          break;
        }
      }
      engine.nextStationIndex = bestIdx;
      for (let i = 0; i < engine.stations.length; i++) {
        engine.stations[i].served = i < bestIdx;
      }
      if (
        ahead.doorState === 'CLOSED' &&
        engine.stations[bestIdx] &&
        ahead.lastServedStationId === engine.stations[bestIdx].id
      ) {
        engine.stations[bestIdx].served = true;
        engine.nextStationIndex = Math.min(engine.stations.length - 1, bestIdx + 1);
      }
      const nearSt = engine.stations[bestIdx] ?? engine.stations[0];
      const side = nearSt ? engine.getPlatformSideForActiveCab(nearSt) : 'RIGHT';
      applyAiDoorsToPlayer(ahead.doorState, ahead.dwellTimer, side);

      audioEngine.playSeatSwivel();
      engine.pushToast(
        `Vous pilotez désormais la rame #${ahead.id.replace('ahead-', '')} (Cab. A · Dir. ${engine.getPlayerDestinationInfo().station.name}).`,
        'INFO'
      );
    } else if (oppIdx >= 0) {
      const opp = engine.oppositeTrams[oppIdx];
      engine.oppositeTrams.splice(oppIdx, 1);
      engine.tram.activeCab = 'B';
      engine.tram.s = opp.s;
      engine.prevTramS = opp.s;
      engine.tram.speedMs = opp.speedMs;
      engine.tram.speedKmh = opp.speedMs * 3.6;
      engine.tram.passengerCount = opp.passengerCount ?? 85;
      engine.tram.maxPassengers = opp.maxPassengers ?? 300;
      engine.tram.damaged = Boolean(opp.damaged);
      engine.tram.damagedWorldEnd = opp.damagedWorldEnd;
      engine.tram.lateralX = opp.lateralX ?? -3.6;
      engine.tram.tailLateralX = opp.tailLateralX ?? -3.6;
      engine.tram.onDepartureTrack = Boolean(opp.useDiagonalTurnout && opp.s <= 45);
      engine.tram.tiroirBranch = opp.turnaroundPhase === 'FROM_DEPOT' ? 1 : (opp.tiroirBranch ?? 1);
      engine.tram.returnDepartureSimSec = opp.returnDepartureSimSec ?? null;
      const lineTermS = engine.getLineTerminusS();
      engine.tram.terminusPhase =
        opp.turnaroundPhase === 'FROM_DEPOT'
          ? opp.s >= lineTermS + 104
            ? 'SHUNT_TO_TIROIR'
            : opp.s >= lineTermS + 100
              ? 'IN_TIROIR'
              : 'SHUNT_TO_DEPARTURE'
          : opp.turnaroundPhase && opp.turnaroundPhase !== 'NONE'
            ? opp.turnaroundPhase
            : 'RETURN_READY';
      engine.tram.departureCountdownSec =
        engine.tram.returnDepartureSimSec !== null
          ? Math.max(0, Math.round(engine.tram.returnDepartureSimSec - engine.telemetry.simTimeSec))
          : null;
      engine.tram.departureAuthorized =
        engine.tram.terminusPhase !== 'AT_DEPARTURE_PLATFORM' ||
        (engine.tram.departureCountdownSec ?? 0) <= 0;
      engine.playerScheduleShiftSec = 0;
      engine.playerShortTurnStationId = opp.shortTurnStationId ?? null;

      let bestIdx = 0;
      for (let i = engine.stations.length - 1; i >= 0; i--) {
        if (engine.stations[i].s - 45 <= engine.tram.s + 15) {
          bestIdx = i;
          break;
        }
      }
      engine.nextStationIndex = bestIdx;
      engine.returnServedIds.clear();
      for (let i = engine.stations.length - 1; i > bestIdx; i--) {
        engine.returnServedIds.add(engine.stations[i].id);
      }
      if (
        opp.doorState === 'CLOSED' &&
        engine.stations[bestIdx] &&
        opp.lastServedStationId === engine.stations[bestIdx].id
      ) {
        engine.returnServedIds.add(engine.stations[bestIdx].id);
      }
      const oppDelayOffset = opp.scheduleDelaySec ?? 0;
      engine.initReturnSchedule(engine.telemetry.simTimeSec - oppDelayOffset);
      const nearSt = engine.stations[bestIdx] ?? engine.stations[engine.stations.length - 1];
      const side = nearSt ? engine.getPlatformSideForActiveCab(nearSt) : 'LEFT';
      applyAiDoorsToPlayer(opp.doorState, opp.dwellTimer, side);

      audioEngine.playSeatSwivel();
      engine.pushToast(
        `Vous pilotez désormais la rame #${opp.id.replace('opp-', '')} (Cab. B · Dir. ${engine.getPlayerDestinationInfo().station.name}).`,
        'INFO'
      );
    }
    engine.syncAudioStateNow(true);
  }

export function isPointOnConcretePlatformImpl(engine: TramSimulationEngine, worldS: number, worldX: number) : boolean {
    const onPlatWidth =
      (!engine.isSingleTrack && worldX <= -4.95 && worldX >= -8.95) ||
      (worldX >= 1.35 && worldX <= 5.35);
    if (!onPlatWidth) return false;
    return engine.stations.some((st) => worldS >= st.s - 56 && worldS <= st.s + 11);
  }

export function getGroundElevationAtImpl(engine: TramSimulationEngine, worldS: number, worldX: number) : number {
    const onTrack2PlatX = !engine.isSingleTrack && worldX <= -4.95 && worldX >= -8.95;
    const onTrack1PlatX = worldX >= 1.35 && worldX <= 5.35;
    if (onTrack2PlatX || onTrack1PlatX) {
      for (const st of engine.stations) {
        const sStart = st.s - 51;
        const sEnd = st.s + 6;
        if (worldS >= sStart && worldS <= sEnd) {
          return 1.78;
        }
        if (worldS >= sStart - 5 && worldS < sStart) {
          const t = (worldS - (sStart - 5)) / 5;
          return 1.54 + t * (1.78 - 1.54);
        }
        if (worldS > sEnd && worldS <= sEnd + 5) {
          const t = (sEnd + 5 - worldS) / 5;
          return 1.54 + t * (1.78 - 1.54);
        }
      }
    }
    if (!engine.isSingleTrack && Math.abs(worldX) >= 14.2) {
      return 1.68;
    }
    return 1.54;
  }

export function computeInteractActionImpl(engine: TramSimulationEngine) : InteractActionInfo | null {
    const cabPos = engine.getCabWorldPositions();
    const doorTarget = engine.getFaultyDoorWorldPos();

    if (
      !engine.walk.insideTram &&
      doorTarget &&
      engine.tram.doorManualFixNeeded &&
      engine.tram.doorManualPhase !== 'DONE' &&
      engine.tram.doorManualPhase !== 'NONE'
    ) {
      const distDoor = Math.hypot(engine.walk.s - doorTarget.s, engine.walk.x - doorTarget.x);
      if (distDoor <= 3.6) {
        const sideChar = doorTarget.side === 'LEFT' ? 'G' : 'D';
        if (engine.tram.doorManualPhase === 'UNBLOCK_PAX') {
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

    if (engine.walk.seated) {
      return { label: 'Se relever', kind: 'STAND_UP', distanceM: 0 };
    }

    // Bouton d'ouverture voyageur individuel sur la porte la plus proche si déverrouillée et fermée
    if (
      !engine.tram.doorsLocked &&
      !engine.tram.doorManualFixNeeded &&
      engine.tram.speedKmh <= 0.8
    ) {
      const doorCentersFromCabB = engine.getDoorCentersFromCabB();
      const doorCount = engine.getDoorCount();
      const platform = engine.findPlatformAtTram();
      const prefSide: DoorSide | null =
        engine.tram.authorizedSide === 'LEFT' || engine.tram.authorizedSide === 'RIGHT'
          ? engine.tram.authorizedSide
          : platform
            ? engine.getPlatformSideForActiveCab(platform)
            : null;
      let bestDoor: { dist: number; score: number; side: DoorSide; cabIdx: number } | null = null;

      for (let i = 0; i < doorCentersFromCabB.length; i++) {
        const dS = cabPos.cabBS + doorCentersFromCabB[i];
        const dX = engine.getTramCenterXAtWorldS(dS);
        const cabIdx = engine.tram.activeCab === 'A' ? i : doorCount - 1 - i;
        const sideNegX: DoorSide = engine.tram.activeCab === 'A' ? 'LEFT' : 'RIGHT';
        const sidePosX: DoorSide = engine.tram.activeCab === 'A' ? 'RIGHT' : 'LEFT';

        const candidates: Array<{ x: number; side: DoorSide }> = [
          { x: dX - 1.48, side: sideNegX },
          { x: dX + 1.48, side: sidePosX },
        ];
        for (const cand of candidates) {
          if (engine.tram.authorizedSide !== null && !engine.isSideAuthorized(cand.side)) continue;
          const isoArr = cand.side === 'LEFT' ? engine.tram.isolatedLeftDoors : engine.tram.isolatedRightDoors;
          const stateArr = cand.side === 'LEFT' ? engine.tram.doorLeftStates : engine.tram.doorRightStates;
          if (isoArr[cabIdx] || stateArr[cabIdx] === 'OPEN' || stateArr[cabIdx] === 'OPENING') continue;
          const dist = Math.hypot(engine.walk.s - dS, engine.walk.x - cand.x);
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

    // Prise de poste & porte coulissante isolée de cabine (Cab A / Cab B)
    if (engine.walk.insideTram && engine.walk.ridingTramId === 'PLAYER') {
      const tramLen = engine.getTramLengthM();
      const relS = engine.walk.ridingRelS ?? (engine.walk.s - cabPos.cabBS);
      const relX = engine.walk.ridingRelX ?? 0;

      // Priority 1: Sliding bulkhead door toggle when facing or right next to the glass door
      const nearDoor = findNearbyCabBulkheadDoor(relS, relX, tramLen);
      const inCabA = isInsideCabZone(relS, tramLen, 'A');
      const inCabB = isInsideCabZone(relS, tramLen, 'B');
      const lookCos = Math.cos(engine.walk.yaw);
      const lookingBackFromCabA = inCabA && lookCos < -0.25;
      const lookingBackFromCabB = inCabB && lookCos > 0.25;
      const onSaloonSide = !inCabA && !inCabB;

      if (nearDoor && (onSaloonSide || (nearDoor.cab === 'A' && lookingBackFromCabA) || (nearDoor.cab === 'B' && lookingBackFromCabB))) {
        const isOpen =
          nearDoor.cab === 'A'
            ? Boolean(engine.tram.cabADoorOpen)
            : Boolean(engine.tram.cabBDoorOpen);
        return {
          label: `${isOpen ? 'Fermer' : 'Ouvrir'} porte cabine ${nearDoor.cab}`,
          kind: nearDoor.cab === 'A' ? 'TOGGLE_CAB_DOOR_A' : 'TOGGLE_CAB_DOOR_B',
          distanceM: nearDoor.distM,
        };
      }

      if (inCabB && !engine.isCabSwitchBlockedByOrlyLock('B')) {
        const distB = Math.hypot(engine.walk.s - cabPos.cabBS, engine.walk.x - cabPos.cabBX);
        return { label: 'Prendre le poste (Cab. B)', kind: 'ENTER_CAB_B', distanceM: Math.round(distB * 10) / 10 };
      }
      if (inCabA && !engine.isCabSwitchBlockedByOrlyLock('A')) {
        const distA = Math.hypot(engine.walk.s - cabPos.cabAS, engine.walk.x - cabPos.cabAX);
        return { label: 'Prendre le poste (Cab. A)', kind: 'ENTER_CAB_A', distanceM: Math.round(distA * 10) / 10 };
      }
      if (nearDoor) {
        const isOpen =
          nearDoor.cab === 'A'
            ? Boolean(engine.tram.cabADoorOpen)
            : Boolean(engine.tram.cabBDoorOpen);
        return {
          label: `${isOpen ? 'Fermer' : 'Ouvrir'} porte cabine ${nearDoor.cab}`,
          kind: nearDoor.cab === 'A' ? 'TOGGLE_CAB_DOOR_A' : 'TOGGLE_CAB_DOOR_B',
          distanceM: nearDoor.distM,
        };
      }
    } else if (engine.walk.insideTram && engine.walk.ridingTramId && engine.walk.ridingTramId !== 'PLAYER') {
      const ridingId = engine.walk.ridingTramId;
      const aheadObj = engine.aheadTrams.find((a) => a.id === ridingId);
      const oppObj = !aheadObj ? engine.oppositeTrams.find((o) => o.id === ridingId) : undefined;
      if (aheadObj) {
        const driverS = aheadObj.s;
        const driverX = engine.getAheadTramCenterX(aheadObj, driverS);
        const distDriver = Math.hypot(engine.walk.s - driverS, engine.walk.x - driverX);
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
        const driverX = engine.getOppositeTramCenterX(oppObj, driverS);
        const distDriver = Math.hypot(engine.walk.s - driverS, engine.walk.x - driverX);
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

export function stepWalkingSimulationImpl(engine: TramSimulationEngine, dt: number) {
      const tramLen = engine.getTramLengthM();
      const DOOR_CENTERS = engine.getDoorCentersFromCabB();
      const mag = engine.walk.seated ? 0 : Math.hypot(engine.walk.moveForward, engine.walk.moveStrafe);
      let stepPending = false;
      let ds = 0;
      let dx = 0;
      if (mag > 0.08) {
        const walkSpeed = 4.9;
        const normF = engine.walk.moveForward / Math.max(1, mag);
        const normS = engine.walk.moveStrafe / Math.max(1, mag);
        const cosY = Math.cos(engine.walk.yaw);
        const sinY = Math.sin(engine.walk.yaw);
        ds = (cosY * normF - sinY * normS) * walkSpeed * dt;
        dx = (sinY * normF + cosY * normS) * walkSpeed * dt;

        const prevBob = Math.floor(engine.walk.bobPhase / Math.PI);
        engine.walk.bobPhase += dt * 9.5 * Math.min(1, mag);
        if (Math.floor(engine.walk.bobPhase / Math.PI) !== prevBob) {
          stepPending = true;
        }
      } else {
        engine.walk.bobPhase = 0;
      }

      const cabPos = engine.getCabWorldPositions();

      if (engine.walk.insideTram) {
        const ridingId = engine.walk.ridingTramId ?? 'PLAYER';
        let rearS = cabPos.cabBS;
        let frontS = cabPos.cabAS;
        let speedMs = engine.tram.speedMs;
        let getCenter = (ws: number) => engine.getTramCenterXAtWorldS(ws);
        let playerNegOps: number[] | null =
          engine.tram.activeCab === 'A'
            ? engine.tram.doorLeftOpenings
            : [...engine.tram.doorRightOpenings].reverse();
        let playerPosOps: number[] | null =
          engine.tram.activeCab === 'A'
            ? engine.tram.doorRightOpenings
            : [...engine.tram.doorLeftOpenings].reverse();
        let aiNegOp = 0;
        let aiPosOp = 0;
        let validTram = true;

        if (ridingId !== 'PLAYER') {
          playerNegOps = null;
          playerPosOps = null;
          const aheadObj = engine.aheadTrams.find((a) => a.id === ridingId);
          const oppObj = !aheadObj ? engine.oppositeTrams.find((o) => o.id === ridingId) : undefined;
          if (aheadObj) {
            rearS = aheadObj.s - tramLen;
            frontS = aheadObj.s;
            speedMs = aheadObj.speedMs;
            getCenter = (ws) => engine.getAheadTramCenterX(aheadObj, ws);
            const aiOp = engine.getAiTramDoorOpening(aheadObj.doorState, aheadObj.dwellTimer);
            const centerX = engine.getAheadTramCenterX(aheadObj, aheadObj.s - tramLen * 0.5);
            const nearSt = engine.stations.find((st) => Math.abs(st.s - aheadObj.s) < 60);
            const side = centerX < -1.8 ? 'LEFT' : (nearSt?.platformSide ?? 'RIGHT');
            aiNegOp = side === 'LEFT' ? aiOp : 0;
            aiPosOp = side === 'RIGHT' ? aiOp : 0;
          } else if (oppObj) {
            rearS = oppObj.s;
            frontS = oppObj.s + tramLen;
            speedMs = oppObj.speedMs;
            getCenter = (ws) => engine.getOppositeTramCenterX(oppObj, ws);
            const aiOp = engine.getAiTramDoorOpening(oppObj.doorState, oppObj.dwellTimer);
            const centerX = engine.getOppositeTramCenterX(oppObj, oppObj.s + tramLen * 0.5);
            const onTrack1Side = centerX > -1.8;
            aiNegOp = onTrack1Side ? 0 : aiOp;
            aiPosOp = onTrack1Side ? aiOp : 0;
          } else {
            validTram = false;
          }
        }

        if (!validTram) {
          engine.walk.insideTram = false;
          engine.walk.seated = false;
          engine.walk.seatKind = null;
          engine.walk.ridingTramId = null;
          engine.walk.s = Math.max(0, Math.min(engine.routeLengthM, engine.walk.s));
          engine.walk.x = 2.6;
          engine.walk.y = engine.getGroundElevationAt(engine.walk.s, engine.walk.x);
        } else {
          if (!engine.walk.seated) {
            const prevRelS = engine.walk.ridingRelS ?? tramLen * 0.5;
            const rawNextRelS = Math.max(CAB_MIN_WALK_REL_S, Math.min(tramLen - CAB_MIN_WALK_REL_S, prevRelS + ds));
            let nextRelX = (engine.walk.ridingRelX ?? 0) + dx;

            const INT_R = 0.17;
            // Cloison vitrée isolée & porte coulissante des cabines A et B
            const bulkheadRes = resolveBulkheadCollision(
              prevRelS,
              rawNextRelS,
              nextRelX,
              tramLen,
              ridingId === 'PLAYER' ? (engine.tram.cabADoorOpening ?? 0) : 0,
              ridingId === 'PLAYER' ? (engine.tram.cabBDoorOpening ?? 0) : 0,
              INT_R
            );
            let resolvedRelS = bulkheadRes.relS;
            nextRelX = bulkheadRes.relX;

            // Hitbox et collision physiques avec le pupitre et le siège conducteur dans les cabines A et B
            const cabFurnRes = resolveCabFurnitureCollision(
              resolvedRelS,
              nextRelX,
              tramLen,
              INT_R
            );
            resolvedRelS = cabFurnRes.relS;
            nextRelX = cabFurnRes.relX;

            // Collisions physiques avec toutes les rangées de sièges (hors cabines et plateformes de portes)
            const moduleCount = engine.isSingleTrack ? 4 : 7;
            const sliceCount = moduleCount === 4 ? 32 : 26;
            const pushSaloonBox = (x0: number, x1: number, s0: number, s1: number) => {
              const minX = Math.min(x0, x1) - INT_R;
              const maxX = Math.max(x0, x1) + INT_R;
              const minS = Math.min(s0, s1) - INT_R;
              const maxS = Math.max(s0, s1) + INT_R;
              if (nextRelX > minX && nextRelX < maxX && resolvedRelS > minS && resolvedRelS < maxS) {
                const penLeft = nextRelX - minX;
                const penRight = maxX - nextRelX;
                const penBack = resolvedRelS - minS;
                const penFront = maxS - resolvedRelS;
                const minPen = Math.min(penLeft, penRight, penBack, penFront);
                if (minPen === penLeft) nextRelX = minX;
                else if (minPen === penRight) nextRelX = maxX;
                else if (minPen === penBack) resolvedRelS = Math.max(CAB_MIN_WALK_REL_S, minS);
                else resolvedRelS = Math.min(tramLen - CAB_MIN_WALK_REL_S, maxS);
              }
            };

            for (let i = 0; i < sliceCount; i++) {
              const s0 = 0.6 + (i / sliceCount) * (tramLen - 1.2);
              const s1 = 0.6 + ((i + 1) / sliceCount) * (tramLen - 1.2);
              const localM = (s0 + s1) * 0.5;
              if (localM < 2.55 || localM > tramLen - 2.55) continue;
              if (Math.abs(localM - resolvedRelS) > 1.4) continue;
              if (DOOR_CENTERS.some((dc) => Math.abs(dc - localM) < 0.96)) continue;
              pushSaloonBox(-1.20, -0.66, localM - 0.24, localM + 0.24);
              pushSaloonBox(0.66, 1.20, localM - 0.24, localM + 0.24);
            }

            // Collisions avec valideurs Navigo intérieurs, cloisons pare-vent et corbeilles IDFM
            for (let dIdx = 0; dIdx < DOOR_CENTERS.length; dIdx++) {
              const dS = DOOR_CENTERS[dIdx];
              if (Math.abs(dS - resolvedRelS) > 2.2) continue;
              const valS = dS + (dIdx % 2 === 0 ? -0.92 : 0.92);
              for (const side of [-1, 1] as const) {
                // Valideur Navigo + poteau
                pushSaloonBox(side * 0.80, side * 1.08, valS - 0.14, valS + 0.14);
                // Cloisons pare-vent vitrées encadrant le vestibule
                pushSaloonBox(side * 0.86, side * 1.22, dS - 0.75, dS - 0.69);
                pushSaloonBox(side * 0.86, side * 1.22, dS + 0.69, dS + 0.75);
                // Corbeille près des portes paires
                if (dIdx % 2 === 1) {
                  pushSaloonBox(side * 1.02, side * 1.20, dS + 0.96, dS + 1.20);
                }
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
                  Math.abs(dc - resolvedRelS) <= 0.66 &&
                  (sideOpenings ? (sideOpenings[idx] ?? 0) : aiOpenAmt) >= 0.45
              );
              if (openIdx >= 0 && speedMs < 1.2) {
                const worldS = rearS + resolvedRelS;
                const centerX = getCenter(worldS);
                engine.walk.insideTram = false;
                engine.walk.seated = false;
                engine.walk.seatKind = null;
                engine.walk.ridingTramId = null;
                engine.walk.s = worldS;
                engine.walk.x = centerX + sideSign * 1.72;
                engine.walk.y = engine.getGroundElevationAt(engine.walk.s, engine.walk.x);
                exitedThroughDoor = true;
                audioEngine.playCabDoor();
                engine.pushToast('Sorti de la rame par la porte ouverte.', 'INFO');
              } else {
                nextRelX = Math.sign(nextRelX) * 0.96;
              }
            }

            if (!exitedThroughDoor) {
              engine.walk.ridingRelS = resolvedRelS;
              engine.walk.ridingRelX = nextRelX;
              engine.walk.s = rearS + resolvedRelS;
              engine.walk.x = getCenter(engine.walk.s) + nextRelX;
              engine.walk.y = 1.78;
            }
            if (stepPending) audioEngine.playFootstep('SALOON');
          } else {
            engine.walk.s = rearS + (engine.walk.ridingRelS ?? 22);
            engine.walk.x = getCenter(engine.walk.s) + (engine.walk.ridingRelX ?? 0);
            engine.walk.y = 1.28;
          }
        }
      } else {
        if (!engine.walk.seated) {
          const prevS = engine.walk.s;
          const prevX = engine.walk.x;
          engine.walk.s += ds;
          engine.walk.x += dx;

          // Limites longitudinales du réseau et façades des immeubles le long de la ligne
          const originS = engine.stations[0]?.s ?? 0;
          const physicalEndS = engine.stations[engine.stations.length - 1]?.s ?? engine.routeLengthM;
          if (engine.isSingleTrack) {
            engine.walk.s = Math.max(originS - 64, Math.min(physicalEndS + 28, engine.walk.s));
            engine.walk.x = Math.max(-16.2, Math.min(16.2, engine.walk.x));
          } else {
            engine.walk.s = Math.max(originS - 214, Math.min(physicalEndS + 162, engine.walk.s));
            const segWalk = getSceneryAt(engine.segments, engine.walk.s);
            const wallHalfSpan =
              segWalk.scenery === 'PARIS_HAUSSMANN' || segWalk.scenery === 'PARIS_13E_DALLE'
                ? 17.6
                : 19.8;
            engine.walk.x = Math.max(-wallHalfSpan, Math.min(wallHalfSpan, engine.walk.x));
          }

          const PLAYER_R = 0.25;
          const pushCircle = (cx: number, cs: number, radius: number) => {
            const diffX = engine.walk.x - cx;
            const diffS = engine.walk.s - cs;
            const d = Math.hypot(diffX, diffS);
            const minD = radius + PLAYER_R;
            if (d < minD) {
              if (d < 0.001) {
                engine.walk.x = cx + minD;
              } else {
                engine.walk.x = cx + (diffX / d) * minD;
                engine.walk.s = cs + (diffS / d) * minD;
              }
            }
          };

          const pushAABB = (x0: number, x1: number, s0: number, s1: number) => {
            const minX = Math.min(x0, x1) - PLAYER_R;
            const maxX = Math.max(x0, x1) + PLAYER_R;
            const minS = Math.min(s0, s1) - PLAYER_R;
            const maxS = Math.max(s0, s1) + PLAYER_R;
            if (engine.walk.x > minX && engine.walk.x < maxX && engine.walk.s > minS && engine.walk.s < maxS) {
              const penLeft = engine.walk.x - minX;
              const penRight = maxX - engine.walk.x;
              const penBack = engine.walk.s - minS;
              const penFront = maxS - engine.walk.s;
              const minPen = Math.min(penLeft, penRight, penBack, penFront);
              if (minPen === penLeft) engine.walk.x = minX;
              else if (minPen === penRight) engine.walk.x = maxX;
              else if (minPen === penBack) engine.walk.s = minS;
              else engine.walk.s = maxS;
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
            if (engine.walk.s < rearS - PLAYER_R || engine.walk.s > frontS + PLAYER_R) {
              return false;
            }
            const cX = getCenter(Math.max(rearS, Math.min(frontS, engine.walk.s)));
            const halfTramClear = 1.32 + PLAYER_R;
            if (Math.abs(engine.walk.x - cX) < halfTramClear) {
              const relS = engine.walk.s - rearS;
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
                engine.walk.insideTram = true;
                engine.walk.seated = false;
                engine.walk.seatKind = null;
                engine.walk.ridingTramId = id;
                engine.walk.ridingRelS = relS;
                engine.walk.ridingRelX = approachSide * 0.78;
                engine.walk.x = cX + approachSide * 0.78;
                engine.walk.y = 1.78;
                audioEngine.playCabDoor();
                engine.pushToast(`Monté à bord (${label}) par la porte ouverte.`, 'INFO');
                return true;
              } else {
                const penX = halfTramClear - Math.abs(engine.walk.x - cX);
                const penRear = engine.walk.s - (rearS - PLAYER_R);
                const penFront = frontS + PLAYER_R - engine.walk.s;
                if (Math.min(penRear, penFront) < penX && (prevS < rearS || prevS > frontS)) {
                  engine.walk.s = prevS < rearS ? rearS - PLAYER_R : frontS + PLAYER_R;
                } else {
                  const pushSign = (prevX !== cX ? prevX - cX : engine.walk.x - cX) < 0 ? -1 : 1;
                  engine.walk.x = cX + pushSign * halfTramClear;
                }
              }
            }
            return false;
          };

          let enteredTram = false;
          if (engine.walk.s >= cabPos.cabBS - 2 && engine.walk.s <= cabPos.cabAS + 2) {
            const pNeg =
              engine.tram.activeCab === 'A'
                ? engine.tram.doorLeftOpenings
                : [...engine.tram.doorRightOpenings].reverse();
            const pPos =
              engine.tram.activeCab === 'A'
                ? engine.tram.doorRightOpenings
                : [...engine.tram.doorLeftOpenings].reverse();
            enteredTram = checkWalkingTramCollision(
              'PLAYER',
              cabPos.cabBS,
              cabPos.cabAS,
              engine.tram.speedMs,
              (ws) => engine.getTramCenterXAtWorldS(ws),
              pNeg,
              pPos,
              0,
              0,
              engine.lineId === 'T14' ? 'votre Citadis Dualis' : 'votre Citadis 405'
            );
          }
          if (!enteredTram) {
            for (const a of engine.aheadTrams) {
              if (a.s >= engine.walk.s - 6 && a.s - tramLen <= engine.walk.s + 6) {
                const op = engine.getAiTramDoorOpening(a.doorState, a.dwellTimer);
                const centerX = engine.getAheadTramCenterX(a, a.s - tramLen * 0.5);
                const nearSt = engine.stations.find((st) => Math.abs(st.s - a.s) < 60);
                const side = centerX < -1.8 ? 'LEFT' : (nearSt?.platformSide ?? 'RIGHT');
                if (
                  checkWalkingTramCollision(
                    a.id,
                    a.s - tramLen,
                    a.s,
                    a.speedMs,
                    (ws) => engine.getAheadTramCenterX(a, ws),
                    null,
                    null,
                    side === 'LEFT' ? op : 0,
                    side === 'RIGHT' ? op : 0,
                    `rame ${engine.lineId} (${a.destinationLabel})`
                  )
                ) {
                  enteredTram = true;
                  break;
                }
              }
            }
          }
          if (!enteredTram) {
            for (const o of engine.oppositeTrams) {
              if (o.s + tramLen >= engine.walk.s - 6 && o.s <= engine.walk.s + 6) {
                const op = engine.getAiTramDoorOpening(o.doorState, o.dwellTimer);
                const centerX = engine.getOppositeTramCenterX(o, o.s + tramLen * 0.5);
                const onTrack1Side = centerX > -1.8;
                if (
                  checkWalkingTramCollision(
                    o.id,
                    o.s,
                    o.s + tramLen,
                    o.speedMs,
                    (ws) => engine.getOppositeTramCenterX(o, ws),
                    null,
                    null,
                    onTrack1Side ? 0 : op,
                    onTrack1Side ? op : 0,
                    `rame ${engine.lineId} (${o.destinationLabel})`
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
            for (const st of engine.stations) {
              if (Math.abs(engine.walk.s - st.s) > 75) continue;
              const sStart = st.s - 56;
              const sEnd = st.s + 6;
              const span = sEnd - sStart;
              const isPhysicalEnd = st.order === engine.stations.length;

              if (engine.isSingleTrack) {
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

                // Bancs bois 3D sous abri + poubelle
                for (const benchS of [
                  shelterStart + (shelterEnd - shelterStart) * 0.28,
                  shelterStart + (shelterEnd - shelterStart) * 0.72,
                ]) {
                  const benchX = shelterOuterX - 0.48;
                  pushAABB(benchX - 0.28, benchX + 0.28, benchS - 1.55, benchS + 1.55);
                }
                const binS = shelterEnd + 1.25;
                const binX = shelterOuterX - 0.52;
                pushAABB(binX - 0.25, binX + 0.25, binS - 0.25, binS + 0.25);

                // Valideurs Navigo sur pied (T14) + Automate de vente DAT
                for (const valS of [sStart + 5.8, shelterEnd + 3.2]) {
                  const valX = xOuterEdge - 0.95;
                  pushAABB(valX - 0.21, valX + 0.21, valS - 0.14, valS + 0.14);
                }
                const t14DatS = shelterStart - 2.6;
                const t14DatX = xOuterEdge - 0.68;
                pushAABB(t14DatX - 0.48, t14DatX + 0.48, t14DatS - 0.44, t14DatS + 0.44);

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
                  const benchX = shBackX - dirSign * 0.5;
                  pushAABB(benchX - 0.32, benchX + 0.32, benchS - 1.7, benchS + 1.7);
                }

                // Poubelles Vigipirate, Valideurs Navigo, Automate DAT, Panneau MUPI, Totem T9
                for (const binS of [shStart - 1.2, shEnd + 1.2]) {
                  const binX = shBackX - dirSign * 0.92;
                  pushAABB(binX - 0.26, binX + 0.26, binS - 0.26, binS + 0.26);
                }

                for (const valS of [sStart + 5.2, sEnd - 12.2]) {
                  const valX = plat.xOuterEdge - dirSign * 1.1;
                  pushAABB(valX - 0.21, valX + 0.21, valS - 0.14, valS + 0.14);
                }

                const datS = isRightPlat ? shStart - 4.2 : shEnd + 4.2;
                const datX = shBackX - dirSign * 0.65;
                pushAABB(datX - 0.52, datX + 0.52, datS - 0.46, datS + 0.46);

                const mupiS = isRightPlat ? shEnd + 4.4 : shStart - 4.4;
                const mupiX = shBackX - dirSign * 0.62;
                pushAABB(mupiX - 0.62, mupiX + 0.62, mupiS - 0.15, mupiS + 0.15);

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
            const activeTermS = engine.getActiveTerminusS();
            const startMastS = Math.floor((engine.walk.s - 36) / 36) * 36;
            if (engine.isSingleTrack) {
              for (let mS = startMastS; mS <= engine.walk.s + 36; mS += 36) {
                if (mS < originS - 54 || mS > physicalEndS + 20) continue;
                pushCircle(-3.2, mS, 0.24);
              }
            } else {
              const firstMastLimit = engine.direction === 'NORTHBOUND' ? originS - 555 : originS - 208;
              const lastMastLimit =
                engine.direction === 'SOUTHBOUND' ? engine.routeLengthM + 505 : engine.routeLengthM + 156;
              for (let mS = startMastS; mS <= engine.walk.s + 36; mS += 36) {
                if (mS < firstMastLimit || mS > lastMastLimit) continue;
                if (
                  (engine.direction === 'SOUTHBOUND' && mS > physicalEndS + 205) ||
                  (engine.direction === 'NORTHBOUND' && mS < originS - 255)
                ) {
                  const depotCx = evaluateOrlyDepotBranchX(
                    mS,
                    engine.direction === 'SOUTHBOUND' ? engine.routeLengthM : 0,
                    engine.direction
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
                const oppC = getOppositeTrackCenterOffsetAt(engine.stations, mS);
                if (mS < originS - 64) {
                  pushCircle(oppC - 3.3, mS, 0.22);
                } else if (inSwitchZone || inTiroir) {
                  pushCircle(3.35, mS, 0.22);
                } else {
                  pushCircle(oppC * 0.5, mS, 0.24);
                }
              }
            }

            const startPoleS = Math.floor((engine.walk.s - 24) / 24) * 24;
            for (let pS = startPoleS; pS <= engine.walk.s + 24; pS += 24) {
              const nearIx = engine.intersections.some(
                (ix) => ix.kind === 'INTERSECTION' && ix.s > pS - 14 && ix.s < pS + 34
              );
              if (nearIx) continue;
              if (engine.isSingleTrack) {
                const inBridgeSpan = engine.structures.some(
                  (str) =>
                    (str.kind === 'CANAL_BRIDGE' || str.kind === 'MORIN_RIVER_BRIDGE') &&
                    pS >= str.startS - 16 &&
                    pS <= str.endS + 8
                );
                if (inBridgeSpan) continue;
                const suppressRightFence = engine.stations.some(
                  (st) => pS + 24 >= st.s - 58 && pS <= st.s + 10
                );
                pushAABB(-5.0, -4.8, pS, pS + 24);
                if (!suppressRightFence) {
                  pushAABB(4.8, 5.0, pS, pS + 24);
                }
                const segP = getSceneryAt(engine.segments, pS);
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
                const segP = getSceneryAt(engine.segments, pS);
                for (const side of [-1, 1] as const) {
                  pushCircle(side * 14.8, pS, 0.22); // Lampadaires
                  if (segP.scenery === 'GREEN_AVENUE' || hash > 0.24) {
                    pushCircle(side * 16.55, pS, 0.42); // Troncs d'arbres
                  }
                }
              }
            }

            const revMastX = engine.isSingleTrack ? -2.25 : -5.85;
            for (const ix of engine.intersections) {
              if (Math.abs(ix.s - engine.walk.s) > 36) continue;
              const sSignal = ix.s - ix.widthM * 0.5 - 2.5;
              const sSignalRev = ix.s + ix.widthM * 0.5 + 2.5;
              // Socles béton des mâts R17 (0.60 × 0.60 m) correspondant au rendu 3D
              pushAABB(2.25 - 0.3, 2.25 + 0.3, sSignal - 0.3, sSignal + 0.3);
              pushAABB(revMastX - 0.3, revMastX + 0.3, sSignalRev - 0.3, sSignalRev + 0.3);
              // Armoire SLT de régulation carrefour à côté du mât R17 principal
              if (ix.kind === 'INTERSECTION' && !ix.isLevelCrossing && !ix.isT3aCrossing) {
                const cabX = 2.25 + 1.05;
                const cabS = sSignal - 0.6;
                pushAABB(cabX - 0.34, cabX + 0.34, cabS - 0.24, cabS + 0.24);
              }
              if (engine.isSingleTrack && ix.isLevelCrossing) {
                pushAABB(-4.82, -4.28, ix.s - 5.02, ix.s - 4.48);
                pushAABB(4.28, 4.82, ix.s + 4.48, ix.s + 5.02);
              } else if (ix.kind === 'INTERSECTION' && !ix.isLevelCrossing) {
                pushCircle(-4.8, sSignal, 0.22);
                pushCircle(2.65, sSignalRev, 0.22);
                if (ix.isT3aCrossing) {
                  pushCircle(-8.2, ix.s - 4.3, 0.22);
                  pushCircle(4.8, ix.s + 4.3, 0.22);
                }
              } else if (ix.kind === 'PEDESTRIAN_R25') {
                const r25RightX = engine.isSingleTrack ? 3.1 : 3.55;
                const r25LeftX = engine.isSingleTrack ? -3.1 : -7.15;
                const r25NearS = ix.s - ix.widthM * 0.5 - 0.9;
                const r25FarS = ix.s + ix.widthM * 0.5 + 0.9;
                pushCircle(r25RightX, r25NearS, 0.24);
                pushCircle(r25LeftX, r25NearS, 0.24);
                pushCircle(r25RightX, r25FarS, 0.24);
                pushCircle(r25LeftX, r25FarS, 0.24);
              } else if (ix.kind === 'PEDESTRIAN') {
                pushCircle(-2.4, sSignal, 0.2);
                pushCircle(1.325, sSignalRev, 0.2);
              } else if (ix.kind === 'SPACING_SWITCH' && !ix.hasSwitchIndicator && !engine.isSingleTrack) {
                pushCircle(-7.6, sSignal, 0.22);
                pushCircle(4.2, sSignalRev, 0.22);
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

            const revSpeedSignX = engine.isSingleTrack ? -2.6 : -6.2;
            for (const z of engine.speedZones) {
              if (Math.abs(z.startS - engine.walk.s) < 6) pushCircle(2.6, z.startS, 0.22);
              if (z.endS < engine.routeLengthM && Math.abs(z.endS - engine.walk.s) < 6) {
                pushCircle(revSpeedSignX, z.endS, 0.22);
              }
            }
            for (const sg of engine.signs) {
              if (Math.abs(sg.s - engine.walk.s) < 6) {
                const xPos = sg.lateralX ?? (sg.kind === 'STOP_45M' || sg.kind === 'TIROIR_STOP' ? 1.85 : 2.5);
                pushCircle(xPos, sg.s, 0.22);
              }
            }

            if (engine.isSingleTrack) {
              // Heurtoirs physiques aux deux extrémités de la voie unique T14
              pushAABB(-1.15, 1.15, originS - 60.8, originS - 59.2);
              pushAABB(-1.15, 1.15, physicalEndS + 23.2, physicalEndS + 24.8);
            } else {
              if (engine.terminusSwitch && Math.abs(engine.terminusSwitch.s - engine.walk.s) < 6) {
                pushCircle(2.25, engine.terminusSwitch.s, 0.24);
              }
              if (engine.originSwitch && Math.abs(engine.originSwitch.s - engine.walk.s) < 6) {
                pushCircle(-5.85, engine.originSwitch.s, 0.24);
              }
              if (Math.abs(physicalEndS + 11 - engine.walk.s) < 6) {
                pushCircle(1.65, physicalEndS + 11, 0.22);
              }
              if (Math.abs(originS - 57 - engine.walk.s) < 6) {
                pushCircle(-5.25, originS - 57, 0.22);
              }
              if (Math.abs(physicalEndS + 90 - engine.walk.s) < 6) {
                pushCircle(1.55, physicalEndS + 90, 0.22);
                pushCircle(-5.15, physicalEndS + 90, 0.22);
              }
              if (Math.abs(originS - 144 - engine.walk.s) < 6) {
                pushCircle(-5.15, originS - 144, 0.22);
                pushCircle(1.55, originS - 144, 0.22);
              }
              if (engine.direction === 'SOUTHBOUND') {
                pushAABB(-4.75, -2.45, originS - 210.8, originS - 209.2);
              }
              pushAABB(-1.15, 1.15, originS - 210.8, originS - 209.2);
              pushAABB(-4.75, -2.45, physicalEndS + 157.2, physicalEndS + 158.8);

              if (engine.orlyDepotSignal) {
                const depSigX = engine.direction === 'SOUTHBOUND' ? 2.05 : -5.65;
                if (Math.abs(engine.orlyDepotSignal.s - engine.walk.s) < 6) {
                  pushCircle(depSigX, engine.orlyDepotSignal.s, 0.24);
                }
                const depotHallAnchorX = engine.direction === 'SOUTHBOUND' ? 4.0 : -7.6;
                pushAABB(
                  depotHallAnchorX - 1.15,
                  depotHallAnchorX + 1.15,
                  engine.orlyDepotSignal.depotEndS - 0.8,
                  engine.orlyDepotSignal.depotEndS + 0.8
                );
              }
            }

            // Zone de travaux (cônes + TIV 25)
            if (engine.workZone && engine.walk.s >= engine.workZone.startS - 4 && engine.walk.s <= engine.workZone.endS + 4) {
              pushCircle(2.55, engine.workZone.startS, 0.22);
              for (let sC = engine.workZone.startS; sC <= engine.workZone.endS; sC += 16) {
                if (Math.abs(sC - engine.walk.s) < 3) {
                  pushCircle(-2.05, sC, 0.26);
                  pushCircle(2.05, sC, 0.26);
                }
              }
            }

            // Parois béton épaisses, piles de portails et banquettes des tunnels / trémies couvertes
            if (engine.tunnelZones && engine.tunnelZones.length > 0) {
              for (const tz of engine.tunnelZones) {
                if (engine.walk.s < tz.startS - 6 || engine.walk.s > tz.endS + 6) continue;
                const g = getTunnelGeometryMetrics(tz, engine.isSingleTrack);
                pushAABB(g.leftWall.minX, g.leftWall.maxX, g.leftWall.minS, g.leftWall.maxS);
                pushAABB(g.rightWall.minX, g.rightWall.maxX, g.rightWall.minS, g.rightWall.maxS);
                for (let pi = 0; pi < g.portalPiers.length; pi++) {
                  const pier = g.portalPiers[pi];
                  pushAABB(pier.minX, pier.maxX, pier.minS, pier.maxS);
                }
              }
            }

            // Véhicules parallèles + incidents visibles
            for (const pv of engine.parallelCars) {
              if (Math.abs(pv.s - engine.walk.s) > 10) continue;
              const isBus = pv.type === 'BUS_RATP';
              const len = isBus ? 11.4 : pv.type === 'VAN' ? 5.2 : 4.35;
              const w = isBus ? 2.48 : 1.88;
              pushAABB(pv.laneX - w * 0.5, pv.laneX + w * 0.5, pv.s - len * 0.5, pv.s + len * 0.5);
            }
            for (const sc of engine.visibleIncidents) {
              if (Math.abs(sc.s - engine.walk.s) > 8) continue;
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
        if (!engine.walk.insideTram) {
          const groundY = engine.getGroundElevationAt(engine.walk.s, engine.walk.x);
          engine.walk.y = engine.walk.seated ? groundY - 0.50 : groundY;
          if (stepPending) {
            const onPlat = engine.isPointOnConcretePlatform(engine.walk.s, engine.walk.x);
            audioEngine.playFootstep(onPlat ? 'CONCRETE' : 'BALLAST');
          }
        }
      }
  }

export function updateWalkingListenerPassingWhooshImpl(engine: TramSimulationEngine) {
    if (engine.tram.controlMode !== 'WALKING' || engine.sandbox.timeScale > 4) return;
    const listener = engine.getAudioListenerPosition();
    const saloonMult = engine.walk.insideTram ? 0.62 : 1.0;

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
      if (dist < 11 && dLat > 1.4 && dLat < 7.5 && !engine.passedListenerWhooshIds.has(id)) {
        const speedKmh = speedMs * 3.6;
        if (speedKmh > 22) {
          engine.passedListenerWhooshIds.add(id);
          const scale = Math.max(0.15, Math.min(1, 1 - dLat / 9.5)) * saloonMult;
          const whooshAudio = engine.getTramSpatialAudio(frontS, rearS, centerX, 24);
          audioEngine.playPassingTramWhoosh(speedKmh, scale, whooshAudio.pan);
        }
      } else if (dist > 45 && engine.passedListenerWhooshIds.has(id)) {
        engine.passedListenerWhooshIds.delete(id);
      }
    };

    const cabPos = engine.getCabWorldPositions();
    checkWhooshTram(
      'PLAYER',
      cabPos.cabAS,
      cabPos.cabBS,
      (cabPos.cabAX + cabPos.cabBX) * 0.5,
      engine.tram.speedMs
    );
    for (let i = 0; i < engine.aheadTrams.length; i++) {
      const a = engine.aheadTrams[i];
      if (Math.abs(a.s - listener.s) > 95) continue;
      checkWhooshTram(a.id, a.s, a.s - TRAM_LENGTH_M, a.lateralX ?? 0, a.speedMs);
    }
    for (let i = 0; i < engine.oppositeTrams.length; i++) {
      const o = engine.oppositeTrams[i];
      if (Math.abs(o.s - listener.s) > 95) continue;
      checkWhooshTram(o.id, o.s + TRAM_LENGTH_M, o.s, o.lateralX ?? -3.6, o.speedMs);
    }
  }

export function updateAiWalkingSpatialAudioImpl(engine: TramSimulationEngine) {
    if (engine.tram.controlMode !== 'WALKING') return;
    for (const opp of engine.oppositeTrams) {
      const isMoving = opp.speedMs > 0.4;
      const wasMoving = engine.aiTramWasMoving.get(opp.id) ?? false;
      const oppAudio = engine.getTramSpatialAudio(opp.s + TRAM_LENGTH_M, opp.s, opp.lateralX ?? -3.6, 85);
      if (oppAudio.gain > 0.03) {
        if (!wasMoving && isMoving) {
          audioEngine.playParkingBrakeRelease(oppAudio.gain, oppAudio.pan);
        } else if (wasMoving && !isMoving && opp.speedMs < 0.1) {
          audioEngine.playBrakeStopSqueak(oppAudio.gain, oppAudio.pan);
        }
      }
      engine.aiTramWasMoving.set(opp.id, isMoving);
    }
    for (const ahead of engine.aheadTrams) {
      const isMoving = ahead.speedMs > 0.4;
      const wasMoving = engine.aiTramWasMoving.get(ahead.id) ?? false;
      const aheadAudio = engine.getTramSpatialAudio(ahead.s, ahead.s - TRAM_LENGTH_M, ahead.lateralX ?? 0, 85);
      if (aheadAudio.gain > 0.03) {
        if (!wasMoving && isMoving) {
          audioEngine.playParkingBrakeRelease(aheadAudio.gain, aheadAudio.pan);
        } else if (wasMoving && !isMoving && ahead.speedMs < 0.1) {
          audioEngine.playBrakeStopSqueak(aheadAudio.gain, aheadAudio.pan);
        }
      }
      engine.aiTramWasMoving.set(ahead.id, isMoving);
    }
  }
