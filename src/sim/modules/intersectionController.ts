/**
 * Rôle : Simule les feux R17, passages piétons R25, passages à niveau T14, aiguillages de tiroirs, signal de sortie dépôt Orly, croisement T3a et demandes de détection (boucle, gong, arrêt proche).
 * Lit : engine (tram, aheadTrams, oppositeTrams, intersections, terminusSwitch, originSwitch), signalStateMachine, t9LineData, lineRegistry, collisionProcedure.
 * Modifie : engine.intersections, engine.t3aTrams, engine.t3aSignalAspect, engine.terminusSwitch, engine.originSwitch, engine.orlyDepotSignal et engine.visibleIncidents (trafic routier).
 * Ne doit pas : Dessiner sur un canvas, appeler directement React ou coder en dur des positions de station hors des données de ligne.
 */
import type { TramSimulationEngine } from '../tramEngine';
import { shouldBlockStationExitR17 } from '../collisionProcedure';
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
  evaluateStationExitDirection,
  getAutoCloseStage,
  getCarPhaseFromRemainingWait,
  isPreOpenExclamationActive,
  shouldShowPreOpenExclamation,
  SIGNAL_OPEN_MIN_SEC,
  SIGNAL_OPEN_MAX_SEC,
  SIGNAL_CLOSE_TOTAL_SEC,
  STATION_ENTRY_DETECT_RANGE_M,
  STATION_ENTRY_EXCL_RANGE_M,
  SPACING_SWITCH_DETECT_RANGE_M,
  PRE_OPEN_EXCLAMATION_SEC,
  rollR17FaultMode,
  resolveR17DisplayAspect,
  evaluateR17FaultPassageRule,
  rollR25Sequence,
  rollSignalDetectionRangeM,
  rollSignalOpenDurationSec,
  shouldResetSignalOnRearClear,
} from '../signalStateMachine';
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
import { CROSSING_TRAFFIC_CONFIG, shouldCrossingCarWaitAtRed } from '../roadTrafficConfig';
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

export function getMaxTramAdvanceSecImpl(engine: TramSimulationEngine, ix: IntersectionState) : number {
    let maxAdv = 0;
    const isCabA = engine.tram.activeCab === 'A';
    const dist = isCabA ? ix.s - engine.tram.s : engine.tram.s - ix.s;
    if (dist >= -10 && dist <= Math.max(120, ix.loopRangeM + 20)) {
      const adv = -engine.computeCurrentDelaySeconds();
      if (adv > maxAdv) maxAdv = adv;
    }
    for (let i = 0; i < engine.aheadTrams.length; i++) {
      const a = engine.aheadTrams[i];
      const ad = ix.s - a.s;
      if (ad >= -10 && ad <= Math.max(120, ix.loopRangeM + 20)) {
        const adv = -(a.scheduleDelaySec ?? 0);
        if (adv > maxAdv) maxAdv = adv;
      }
    }
    for (let i = 0; i < engine.oppositeTrams.length; i++) {
      const o = engine.oppositeTrams[i];
      const od = o.s - ix.s;
      if (od >= -10 && od <= Math.max(120, ix.loopRangeM + 20)) {
        const adv = -(o.scheduleDelaySec ?? 0);
        if (adv > maxAdv) maxAdv = adv;
      }
    }
    return maxAdv;
  }

export function isTramAdvanceOver2MinImpl(engine: TramSimulationEngine, ix: IntersectionState) : boolean {
    return engine.getMaxTramAdvanceSec(ix) > 120;
  }

export function hasTramRearClearedCrossingImpl(engine: TramSimulationEngine, ix: IntersectionState) : boolean {
    const tramLen = engine.getTramLengthM();
    const isCabA = engine.tram.activeCab === 'A';
    const cabPos = engine.getCabWorldPositions();

    // Un signal de sortie de station sur voie double ne dépend que de la voie 1
    // et ne doit jamais être refermé par une rame déjà partie ou par la voie 2.
    if (ix.kind === 'STATION_EXIT' && !engine.isSingleTrack) {
      if (isCabA && !engine.tram.onDepartureTrack && Math.abs(cabPos.cabAX) < 1.8) {
        const exitLoopS = ix.s + ix.widthM * 0.5 + 2.0;
        const playerRearS = engine.tram.s - tramLen;
        if (engine.tram.s >= ix.s && playerRearS >= exitLoopS && playerRearS <= exitLoopS + 18) {
          return true;
        }
      }
      if (engine.exitSigArmedId === ix.id && isCabA && engine.tram.s < ix.s + 2) {
        return false;
      }
      for (let i = 0; i < engine.aheadTrams.length; i++) {
        const a = engine.aheadTrams[i];
        const exitLoopS = ix.s + ix.widthM * 0.5 + 2.0;
        const rearS = a.s - tramLen;
        if (a.s >= ix.s && rearS >= exitLoopS && rearS <= exitLoopS + 14) {
          return true;
        }
      }
      return false;
    }

    if (
      ix.kind === 'STATION_ENTRY' &&
      !engine.isSingleTrack &&
      engine.exitSigArmedId === ix.id &&
      !isCabA &&
      engine.tram.s > ix.s - 2
    ) {
      return false;
    }

    if (isCabA && !engine.tram.onDepartureTrack && Math.abs(cabPos.cabAX) < 1.8) {
      const exitLoopS = ix.s + ix.widthM * 0.5 + 2.0;
      const playerRearS = engine.tram.s - tramLen;
      if (engine.tram.s >= ix.s && playerRearS >= exitLoopS && playerRearS <= exitLoopS + 18) {
        return true;
      }
    } else if (!isCabA && (engine.isSingleTrack || engine.tram.lateralX < -1.8)) {
      const exitLoopS = ix.s - ix.widthM * 0.5 - 2.0;
      const playerRearS = engine.tram.s + tramLen;
      if (engine.tram.s <= ix.s && playerRearS <= exitLoopS && playerRearS >= exitLoopS - 18) {
        return true;
      }
    }

    // Ne pas laisser un autre tram couper un signal ouvert tant que le joueur est en approche active
    const playerWaitingBehind =
      (isCabA && engine.tram.s < ix.s && ix.s - engine.tram.s <= Math.max(40, ix.loopRangeM + 5)) ||
      (!isCabA && engine.tram.s > ix.s && engine.tram.s - ix.s <= Math.max(40, ix.loopRangeM + 5));
    if (playerWaitingBehind && !ix.timedOutAwaitingRedetect) {
      return false;
    }

    for (let i = 0; i < engine.aheadTrams.length; i++) {
      const a = engine.aheadTrams[i];
      const exitLoopS = ix.s + ix.widthM * 0.5 + 2.0;
      const rearS = a.s - tramLen;
      if (a.s >= ix.s && rearS >= exitLoopS && rearS <= exitLoopS + 14) {
        return true;
      }
    }

    for (let i = 0; i < engine.oppositeTrams.length; i++) {
      const o = engine.oppositeTrams[i];
      const exitLoopS = ix.s - ix.widthM * 0.5 - 2.0;
      const rearS = o.s + tramLen;
      if (o.s <= ix.s && rearS <= exitLoopS && rearS >= exitLoopS - 14) {
        return true;
      }
    }

    return false;
  }

export function forceSignalDetectionAtCabImpl(
  engine: TramSimulationEngine,
  ix: IntersectionState,
  isCabA: boolean,
  fromBot: boolean,
  sourceLabel?: string,
  triggerReason: 'GONG' | 'AUTO_CLOSE_STOP' = 'GONG'
) {
    ix.minRoadGreenLeft = Math.min(ix.minRoadGreenLeft, 0.8);
    if (isCabA) {
      ix.timedOutAwaitingRedetect = false;
      ix.loopTriggered = true;
      ix.sacDiamond = true;
      if (ix.kind === 'STATION_EXIT') {
        if (!fromBot) {
          engine.exitSigArmedId = ix.id;
          engine.exitSigTimedOutId = null;
          engine.exitSigElapsedSec = 0;
        }
        if (ix.phase === 'TRAM_CLOSING') {
          ix.phase = 'TRAM_ACTIVE';
          ix.r17 = 'VERTICAL';
          ix.openDurationSec = rollSignalOpenDurationSec();
          ix.tramActiveElapsed = 0;
          ix.sacDiamond = false;
          ix.sacExclamation = false;
          ix.sacExclamationActive = false;
        } else if (ix.phase === 'ROAD_GREEN' && (ix.diamondDuration == null || ix.diamondDuration <= 0)) {
          ix.diamondDuration = computeStationExitWaitTimeSec();
          ix.diamondElapsed = 0;
        }
      } else if (ix.kind === 'STATION_ENTRY' || ix.kind === 'SPACING_SWITCH') {
        if (ix.r17 === 'DISC') {
          ix.r17 = 'VERTICAL';
          ix.phase = 'TRAM_ACTIVE';
          ix.openDurationSec = rollSignalOpenDurationSec();
          ix.tramActiveElapsed = 0;
          ix.sacDiamond = false;
          ix.sacExclamation = false;
          ix.sacExclamationActive = false;
        } else if (ix.r17 === 'HORIZONTAL' && (ix.diamondDuration == null || ix.diamondDuration <= 0)) {
          ix.diamondDuration =
            ix.kind === 'STATION_ENTRY'
              ? computeStationEntryWaitTimeSec()
              : computeSpacingSwitchWaitTimeSec();
          ix.diamondElapsed = 0;
        }
      } else if (ix.phase === 'TRAM_CLOSING') {
        ix.phase = 'TRAM_ACTIVE';
        ix.r17 = 'VERTICAL';
        ix.openDurationSec = rollSignalOpenDurationSec();
        ix.tramActiveElapsed = 0;
        ix.sacDiamond = false;
        ix.sacExclamation = false;
        ix.sacExclamationActive = false;
      }
    } else {
      ix.timedOutAwaitingRedetectRev = false;
      ix.sacDiamondRev = true;
      if (ix.kind === 'STATION_ENTRY' || ix.kind === 'SPACING_SWITCH' || ix.kind === 'STATION_EXIT') {
        if (ix.r17Rev === 'DISC') {
          ix.r17Rev = 'VERTICAL';
          ix.phaseRev = 'TRAM_ACTIVE';
          ix.openDurationRevSec = rollSignalOpenDurationSec();
          ix.tramActiveRevElapsed = 0;
          ix.sacDiamondRev = false;
          ix.sacExclamationRev = false;
          ix.sacExclamationActiveRev = false;
        } else if (
          ix.r17Rev === 'HORIZONTAL' &&
          (ix.diamondDurationRev == null || ix.diamondDurationRev <= 0)
        ) {
          ix.diamondDurationRev =
            ix.kind === 'SPACING_SWITCH'
              ? computeSpacingSwitchWaitTimeSec()
              : computeStationEntryWaitTimeSec();
          ix.diamondElapsedRev = 0;
        }
      } else {
        ix.timedOutAwaitingRedetect = false;
        ix.loopTriggered = true;
      }
    }
    if (fromBot) {
      const gAudio = engine.getPointSpatialAudio(ix.s, isCabA ? 0 : -3.6, 110);
      if (gAudio.gain > 0.03) audioEngine.playGong(gAudio.gain, gAudio.pan);
      engine.logPccDecision(
        'RECOVERY',
        `Gong bot · détection forcée (${ix.name})`,
        `${sourceLabel ?? 'Rame IA'} a donné un coup de gong pour forcer le losange.`
      );
    } else {
      audioEngine.playSacDetectionPing();
      const aheadBlocked =
        isCabA &&
        ix.kind === 'STATION_EXIT' &&
        engine.aheadTrams.some((a) => a.s > ix.s + 2 && a.s <= ix.s + 95 && engine.getAheadTramCenterX(a, a.s) >= -1.8);
      if (aheadBlocked) {
        engine.pushToast(
          `Signal ${ix.name} : canton aval occupé — ouverture différée jusqu’au dégagement.`,
          'WARNING'
        );
      } else if (triggerReason === 'AUTO_CLOSE_STOP') {
        engine.pushToast(`Arrêt proche du signal ${ix.name} : détection forcée automatiquement.`, 'INFO');
      } else {
        engine.pushToast(`Détection forcée par gong au signal ${ix.name} — ouverture demandée !`, 'INFO');
      }
      engine.logPccDecision(
        triggerReason === 'AUTO_CLOSE_STOP' ? 'RECOVERY' : 'MANUAL',
        triggerReason === 'AUTO_CLOSE_STOP'
          ? `Détection auto à l’arrêt (${ix.name})`
          : `Détection forcée au gong (${ix.name})`,
        triggerReason === 'AUTO_CLOSE_STOP'
          ? 'Le tramway est resté immobilisé très proche du signal fermé ; la boucle SAC a été réactivée.'
          : 'Le conducteur a sonné le gong pour réactiver la boucle SAC / losange.'
      );
    }
  }

export function updateIntersectionsImpl(engine: TramSimulationEngine, dt: number) {
    engine.signalFaultCooldownSec = Math.max(0, engine.signalFaultCooldownSec - dt);
    engine.openSignalStrandedCooldownSec = Math.max(0, engine.openSignalStrandedCooldownSec - dt);
    engine.emergencySirenCooldown = Math.max(0, engine.emergencySirenCooldown - dt);
    if (engine.emergencyVehicleIxId) {
      engine.emergencyVehicleTimer = Math.max(0, engine.emergencyVehicleTimer - dt);
      if (engine.emergencyVehicleTimer <= 0) {
        engine.emergencyVehicleIxId = null;
        engine.telemetry.incidentsResolved += 1;
        engine.pushToast('Véhicule prioritaire passé — reprise de priorité.', 'INFO');
      }
    }
    if (engine.blockingCarIxId) {
      engine.blockingCarTimer = Math.max(0, engine.blockingCarTimer - dt);
      if (engine.blockingCarTimer <= 0) {
        engine.blockingCarIxId = null;
        engine.telemetry.incidentsResolved += 1;
        engine.pushToast('Le véhicule a dégagé la traversée.', 'INFO');
      }
    }

    const isCabA = engine.tram.activeCab === 'A';
    const ixIncMult =
      engine.sandbox.incidentFrequency === 'OFF'
        ? 0
        : engine.sandbox.incidentFrequency === 'HIGH'
          ? 1.9
          : engine.sandbox.incidentFrequency === 'LOW'
            ? 0.42
            : 1.0;
    const faultChance =
      (engine.realismLevel === 'CALM' ? 0.0012 : engine.realismLevel === 'INTENSE' ? 0.011 : 0.004) *
      ixIncMult;
    const roadEventChance =
      (engine.realismLevel === 'CALM' ? 0.0012 : engine.realismLevel === 'INTENSE' ? 0.011 : 0.004) *
      ixIncMult;
    const strandedChance =
      (engine.realismLevel === 'CALM' ? 0.003 : engine.realismLevel === 'INTENSE' ? 0.016 : 0.007) *
      ixIncMult;

    const cabPos = engine.getCabWorldPositions();
    const camS = engine.tram.controlMode === 'WALKING' ? engine.walk.s : engine.tram.s;
    const activeTerm = engine.getActiveTerminusStation();
    const activeTermS = activeTerm.s;
    const playerDivertedToTermDep =
      isCabA && engine.tram.onDepartureTrack && engine.tram.s >= activeTermS - 95;
    const playerInTermTiroirShunt =
      !isCabA &&
      engine.tram.s >= activeTermS - 65 &&
      (engine.tram.terminusPhase === 'SHUNT_TO_DEPARTURE' ||
        engine.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM');
    const personalTpSt = engine.playerShortTurnStationId
      ? (engine.stationById.get(engine.playerShortTurnStationId) ?? null)
      : null;
    const diagOrigAnchorS =
      personalTpSt && personalTpSt.order > 1 && engine.tram.s >= personalTpSt.s - 62
        ? personalTpSt.s
        : 0;
    const playerDivertedToOrigDep =
      !isCabA &&
      engine.tram.onDepartureTrack &&
      engine.tram.s <= diagOrigAnchorS + 68 &&
      engine.tram.s >= diagOrigAnchorS - 62;

    engine.farVehicleDtAccum += dt;
    const runFarVehicles = engine.farVehicleDtAccum >= 0.35;
    const farVehDt = runFarVehicles ? engine.farVehicleDtAccum : 0;
    if (runFarVehicles) engine.farVehicleDtAccum = 0;

    for (let ixIdx = 0; ixIdx < engine.intersections.length; ixIdx++) {
      const ix = engine.intersections[ixIdx];
      if (engine.sandbox.timeScale >= CROSSING_TRAFFIC_CONFIG.fastTimeScaleCutoff && ix.kind === 'INTERSECTION' && !ix.isT3aCrossing && ix.vehicles.length > 0) {
        // Purge les véhicules routiers non immobilisés uniquement à très haute vitesse de simulation (>= x24)
        let hasNormalVeh = false;
        for (let vi = 0; vi < ix.vehicles.length; vi++) {
          if (!ix.vehicles[vi].strandedOnRails) {
            hasNormalVeh = true;
            break;
          }
        }
        if (hasNormalVeh) {
          ix.vehicles = ix.vehicles.filter((v) => Boolean(v.strandedOnRails || v.crashed));
        }
      }
      if (engine.openSignalStrandedIxId === ix.id && Math.abs(ix.s - engine.tram.s) > 260) {
        for (const v of ix.vehicles) {
          if (!v.crashed) v.strandedOnRails = false;
        }
        engine.openSignalStrandedIxId = null;
        engine.openSignalStrandedHonks = 0;
      }

      const dist = ix.s - engine.tram.s; // positive = ahead, negative = passed
      const prevDist = ix.s - engine.prevTramS;
      const signalDist = ix.widthM * 0.5 + 2.5; // Position physique du mât R17 avant le carrefour
      const isPureRailSignal =
        ix.kind === 'STATION_ENTRY' || ix.kind === 'SPACING_SWITCH';
      const isRoadOrPed =
        ix.kind === 'INTERSECTION' || ix.kind === 'PEDESTRIAN' || ix.kind === 'PEDESTRIAN_R25';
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
      const pureRailDetectRange =
        ix.kind === 'STATION_ENTRY'
          ? STATION_ENTRY_DETECT_RANGE_M
          : SPACING_SWITCH_DETECT_RANGE_M;
      const closeTriggerRange =
        ix.kind === 'STATION_EXIT'
          ? 20
          : ix.isLevelCrossing
            ? Math.max(165, ix.loopRangeM * 0.92)
            : isPureRailSignal
              ? Math.max(ix.loopRangeM, pureRailDetectRange)
              : ix.loopRangeM;
      const anticipatedRange =
        ix.kind === 'STATION_EXIT'
          ? 20
          : ix.isLevelCrossing
            ? Math.max(175, ix.loopRangeM)
            : isPureRailSignal
              ? Math.max(ix.loopRangeM, pureRailDetectRange)
              : ix.loopRangeM;

      const playerUnattendedParked =
        engine.tram.controlMode === 'WALKING' &&
        !engine.sandbox.aiPlayerTramAutopilot &&
        engine.tram.speedKmh < 0.5;
      const playerActiveApproachRange = playerUnattendedParked ? signalDist + 2 : anticipatedRange;
      const playerActiveTriggerRange = playerUnattendedParked ? signalDist + 2 : closeTriggerRange;

      // Anticipation multi-signaux : bornes de sortie alignées sur la boucle de dégagement arrière (44m)
      const tramLenPlayer = engine.getTramLengthM();
      const exitLoopOffset = ix.widthM * 0.5 + 2.0;
      const tailSpan = tramLenPlayer + exitLoopOffset;
      const loopLowBound = -(tailSpan - 0.1);
      const playerInApproach =
        isCabA &&
        !bypassTrack1ForDivertedPlayer &&
        dist <= playerActiveApproachRange &&
        dist >= loopLowBound;
      const playerCloseToTrigger =
        !bypassTrack1ForDivertedPlayer &&
        (ix.kind === 'STATION_EXIT'
          ? isCabA && ix.loopTriggered
          : isCabA &&
            dist <= playerActiveTriggerRange &&
            dist >= loopLowBound &&
            (ix.kind === 'INTERSECTION' ||
              ix.kind === 'PEDESTRIAN_R25' ||
              engine.tram.doorState === 'CLOSED' ||
              engine.tram.speedKmh > 0.5 ||
              dist < signalDist + 2));

      // Canton aval réel (48m au-delà du gabarit de traversée, ou sortie de quai pour STATION_ENTRY)
      const stationForEntry =
        ix.kind === 'STATION_ENTRY' && ix.stationId
          ? engine.stationById.get(ix.stationId)
          : undefined;
      const clearAheadLimit =
        stationForEntry !== undefined
          ? stationForEntry.s - 10
          : ix.s + ix.widthM * 0.5 + 48;
      const playerOccupiesDownstreamBlock =
        isCabA &&
        !engine.tram.onDepartureTrack &&
        Math.abs(cabPos.cabBX) < 1.8 &&
        engine.tram.s > ix.s + 6 &&
        cabPos.cabBS < clearAheadLimit;

      // Passages uniques O(N) sans allocation de closures sur aheadTrams et oppositeTrams
      const aheadApproachSpan =
        ix.kind === 'STATION_EXIT'
          ? 20
          : isPureRailSignal
            ? Math.max(ix.loopRangeM, pureRailDetectRange)
            : ix.loopRangeM;
      const aheadLowBound = loopLowBound;
      let aheadInApproach = false;
      let aheadBlockOccupied = playerOccupiesDownstreamBlock;
      let aheadInBox = false;
      let aheadRequestingTrack1 = false;
      let aheadJustPassed = false;
      let aheadWaitingAtStop = false;
      let aheadCloseMoving = false;
      for (let ai = 0; ai < engine.aheadTrams.length; ai++) {
        const a = engine.aheadTrams[ai];
        const ad = ix.s - a.s;
        if (ad > -tailSpan - 12 && ad < 170) {
          const cx = engine.getAheadTramCenterX(a, ix.s);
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
            if (engine.getAheadTramCenterX(a, a.s) > -1.8) {
              aheadBlockOccupied = true;
            }
          }
          if (!aheadJustPassed && a.s > ix.s + tramLenPlayer + 2 && a.s < ix.s + 65) {
            aheadJustPassed = true;
          }
        }
      }
      const blockOccupiedByAhead = aheadBlockOccupied;

      const cabBOnTrack2 = !isCabA && (engine.isSingleTrack || engine.tram.lateralX < -1.8);
      const clearRevLimit = ix.s - ix.widthM * 0.5 - 48;
      const cabBApproachDist =
        ix.kind === 'STATION_EXIT'
          ? 20
          : ix.isLevelCrossing
            ? Math.max(165, ix.loopRangeM * 0.92)
            : isPureRailSignal
              ? Math.max(ix.loopRangeM, pureRailDetectRange)
              : ix.loopRangeM;
      const cabBInOppApproach =
        cabBOnTrack2 &&
        !bypassTrack2TermExitForShunt &&
        !bypassTrack2OrigExitForDiag &&
        engine.tram.s - ix.s <= (playerUnattendedParked ? signalDist + 2 : cabBApproachDist) &&
        engine.tram.s - ix.s >= loopLowBound;

      let oppInApproach = false;
      let track2BlockOccupied =
        cabBOnTrack2 &&
        engine.tram.s < ix.s - 6 &&
        cabPos.cabAS > clearRevLimit;
      let track2OppApproaching = cabBInOppApproach;
      let oppInBox =
        cabBOnTrack2 &&
        !bypassTrack2TermExitForShunt &&
        !bypassTrack2OrigExitForDiag &&
        engine.tram.s - ix.s < signalDist - 0.3 &&
        engine.tram.s - ix.s >= -tailSpan;
      let oppAtPlatform: OppositeTram | undefined;
      let oppWaitingAtStop = false;
      let oppCloseMoving = false;
      const oppLowBound = loopLowBound;
      const isEntryForOpp = ix.kind === 'STATION_ENTRY';
      const oppApproachSpan =
        ix.kind === 'STATION_EXIT'
          ? 20
          : ix.loopRangeM;
      for (let oi = 0; oi < engine.oppositeTrams.length; oi++) {
        const o = engine.oppositeTrams[oi];
        const od = o.s - ix.s;
        if (od > -tailSpan - 12 && od < 170) {
          const movingOrClosing =
            o.doorState === 'CLOSED' || o.doorState === 'CLOSING' || o.speedMs > 0.4;
          if (
            !isPureRailSignal &&
            ix.kind !== 'STATION_EXIT' &&
            od <= oppApproachSpan &&
            od >= oppLowBound &&
            (movingOrClosing || od <= 28)
          ) {
            oppInApproach = true;
          }
          if (
            od <= Math.max(92, oppApproachSpan) &&
            od >= oppLowBound &&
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
            engine.getOppositeTramCenterX(o, o.s) < -1.8 &&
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
          engine.getOppositeTramCenterX(o, o.s) < -1.8
        ) {
          track2BlockOccupied = true;
        }
      }

      // Incident aléatoire plus rare (signalisation SAC, véhicule gênant ou SAMU/Pompiers)
      if (
        engine.sandbox.autoIncidentsEnabled &&
        engine.sandbox.timeScale < 12 &&
        isCabA &&
        !engine.faultCheckRolledIds.has(ix.id) &&
        (ix.kind === 'INTERSECTION' || ix.kind === 'STATION_ENTRY' || ix.kind === 'SPACING_SWITCH') &&
        dist > 30 &&
        dist < 105 &&
        !blockOccupiedByAhead
      ) {
        engine.faultCheckRolledIds.add(ix.id);
        if (engine.signalFaultCooldownSec <= 0) {
          const r = Math.random();
          if (r < faultChance) {
            engine.faultedSignalIds.add(ix.id);
            engine.signalFaultCooldownSec = engine.realismLevel === 'INTENSE' ? 180 : 280;
            ix.faultTimer = 5.5 + Math.random() * 4.0;
            ix.faultMode = rollR17FaultMode();
            ix.faultRuleWarned = false;
            ix.faultFullStopMade = false;
            ix.faultReason =
              ix.faultMode === 'DARK'
                ? 'Signal R17 éteint (perte alimentation armoire SLT)'
                : 'Signal R17 disque clignotant (dérangement carrefour)';
            ix.loopTriggered = ix.faultMode !== 'DARK';
            ix.sacDiamond = ix.faultMode !== 'DARK';
            engine.pushToast(
              ix.faultMode === 'DARK'
                ? `Signal R17 éteint (${ix.name}) : arrêt strict obligatoire, feux de détresse, ≤ 10 km/h.`
                : `Signal R17 disque clignotant (${ix.name}) : marche à vue ≤ 10 km/h et feux de détresse.`,
              'WARNING'
            );
          } else if (
            ix.kind === 'INTERSECTION' &&
            ix.phase === 'ROAD_GREEN' &&
            !engine.emergencyVehicleIxId &&
            !engine.blockingCarIxId &&
            !engine.openSignalStrandedIxId &&
            r < faultChance + roadEventChance
          ) {
            engine.signalFaultCooldownSec = 220;
            if (Math.random() < 0.5) {
              engine.emergencyVehicleIxId = ix.id;
              engine.emergencyVehicleTimer = 6.2;
              if (engine.emergencySirenCooldown <= 0) {
                engine.emergencySirenCooldown = 12;
                const sirenAudio = engine.getPointSpatialAudio(ix.s, 0, 130);
                if (sirenAudio.gain > 0.03) audioEngine.playEmergencySiren(sirenAudio.gain, sirenAudio.pan);
              }
              engine.pushToast(`Véhicule prioritaire SAMU/Pompiers à ${ix.name} — Priorité différée.`, 'WARNING');
            } else {
              engine.blockingCarIxId = ix.id;
              engine.blockingCarTimer = 11.5;
              engine.pushToast(`Voiture bloquée près du gabarit (${ix.name}) ! Actionnez le Gong (G) ou Klaxon (H).`, 'WARNING');
            }
          }
        }
      }

      // Nouvel incident rare : même à signal ouvert (VERTICAL), un véhicule reste immobilisé sur les rails -> il faut bien klaxonner !
      if (
        engine.sandbox.autoIncidentsEnabled &&
        engine.sandbox.timeScale < 12 &&
        isCabA &&
        ix.kind === 'INTERSECTION' &&
        ix.phase === 'TRAM_ACTIVE' &&
        ix.r17 === 'VERTICAL' &&
        dist > 45 &&
        dist < 155 &&
        !engine.strandedCheckRolledIds.has(ix.id) &&
        !engine.openSignalStrandedIxId &&
        !engine.emergencyVehicleIxId &&
        !engine.blockingCarIxId &&
        engine.openSignalStrandedCooldownSec <= 0
      ) {
        engine.strandedCheckRolledIds.add(ix.id);
        if (Math.random() < strandedChance) {
          engine.openSignalStrandedIxId = ix.id;
          engine.openSignalStrandedHonks = 0;
          engine.openSignalStrandedCooldownSec = engine.realismLevel === 'INTENSE' ? 130 : 220;
          const lane: 0 | 1 = Math.random() > 0.5 ? 0 : 1;
          ix.vehicles.push({
            id: `veh-strand-${engine.vehicleSeq++}`,
            lane,
            lateralPos: lane === 0 ? -0.35 : 0.35,
            speedMs: 0,
            maxSpeedMs: 12.8,
            lengthM: 4.4,
            color: CAR_COLORS[engine.vehicleSeq % CAR_COLORS.length],
            type: 'SEDAN',
            braking: true,
            honkedAt: false,
            strandedOnRails: true,
          });
          engine.pushToast(
            `Alerte voie (${ix.name}) : véhicule immobilisé sur les rails malgré le signal ouvert ! Klaxonnez (H) pour le faire dégager.`,
            'WARNING'
          );
        }
      }

      // Alerte visuelle si un véhicule reste immobilisé sur les rails (sans frein forcé)
      if (engine.openSignalStrandedIxId === ix.id && isCabA) {
        const stillOnRails = ix.vehicles.some(
          (v) => v.strandedOnRails && Math.abs(v.lateralPos) < 1.85
        );
        if (
          stillOnRails &&
          Math.abs(ix.s - engine.tram.s) < 9.5 &&
          engine.tram.speedKmh > 2 &&
          engine.obstacleWarnCooldownSec <= 0
        ) {
          engine.obstacleWarnCooldownSec = 3.0;
          engine.pushToast(
            `Véhicule engagé sur les rails (${ix.name}) — klaxonnez (H) pour dégager.`,
            'WARNING'
          );
        }
      }

      // Forçage manuel PCC d'un signal de station
      const stSigOverride = ix.stationId ? engine.stationSignalOverrides.get(ix.stationId) : undefined;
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
          (engine.sandbox.timeScale < 12 || ix.vehicles.some((v) => Boolean(v.strandedOnRails)))
        ) {
          engine.updateIntersectionVehicles(ix, dt);
        }
        continue;
      }
      if (stSigOverride === 'FORCE_OPEN') {
        ix.faultTimer = 0;
        ix.faultReason = null;
        ix.faultMode = null;
        ix.faultRuleWarned = false;
        ix.faultFullStopMade = false;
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
          (engine.sandbox.timeScale < 12 || ix.vehicles.some((v) => Boolean(v.strandedOnRails)))
        ) {
          engine.updateIntersectionVehicles(ix, dt);
        }
        continue;
      }

      const ixInterrupted = engine.isTrafficInterruptedAt(ix.s);
      const hazardNearIx = ixInterrupted && engine.hasInterruptionPhysicalHazardNear(ix.s, 42);
      if (
        engine.emergencyVehicleIxId === ix.id ||
        engine.blockingCarIxId === ix.id ||
        hazardNearIx ||
        (ixInterrupted &&
          engine.pccRegulation.interruptionHoldSignalId === ix.id &&
          engine.hasInterruptionPhysicalHazardNear(ix.s, 55))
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
          (engine.sandbox.timeScale < 12 || ix.vehicles.some((v) => Boolean(v.strandedOnRails)))
        ) {
          engine.updateIntersectionVehicles(ix, dt);
        }
        continue;
      }

      if ((ix.faultTimer ?? 0) > 0) {
        if (!ix.faultMode) {
          ix.faultMode = 'FLASHING_DISC';
        }
        const activeFaultMode = ix.faultMode;
        const playerApproachDist = isCabA ? dist : cabBOnTrack2 ? engine.tram.s - ix.s : Infinity;
        if (
          engine.tram.controlMode === 'DRIVING' &&
          playerApproachDist > signalDist - 1.5 &&
          playerApproachDist < signalDist + 95
        ) {
          if (Math.abs(engine.tram.speedKmh) < 0.8 && playerApproachDist <= signalDist + 24) {
            ix.faultFullStopMade = true;
          }
          if (!ix.faultRuleWarned) {
            ix.faultRuleWarned = true;
            engine.pushToast(
              activeFaultMode === 'DARK'
                ? `Signal R17 éteint (${ix.name}) : arrêt strict obligatoire, feux de détresse, puis ≤ 10 km/h.`
                : `Disque clignotant (${ix.name}) : marche à vue ≤ 10 km/h avec feux de détresse (sans arrêt obligatoire).`,
              'WARNING'
            );
          }
        }
        ix.faultTimer = Math.max(0, (ix.faultTimer ?? 0) - dt);
        ix.sacBlinkPhase = (ix.sacBlinkPhase + dt / 0.84) % 1;
        ix.r17 = 'HORIZONTAL';
        ix.r17Rev = 'HORIZONTAL';
        ix.phase = 'ROAD_GREEN';
        ix.sacDiamond = activeFaultMode !== 'DARK';
        ix.sacDiamondRev = activeFaultMode !== 'DARK';
        ix.sacExclamation = false;
        ix.sacExclamationRev = false;
        if (ix.faultTimer <= 0) {
          ix.faultReason = null;
          ix.faultMode = null;
          ix.faultRuleWarned = false;
          ix.faultFullStopMade = false;
          ix.minRoadGreenLeft = 0.25;
          if (engine.pccOverrideSignalId === ix.id) {
            engine.pccOverrideSignalId = null;
            engine.pccOverrideSignalMaxKmh = null;
          }
          engine.pushToast(`Signalisation rétablie (${ix.name}) — Passage imminent.`, 'INFO');
        }
        if (
          ix.kind === 'INTERSECTION' &&
          (engine.sandbox.timeScale < 12 || ix.vehicles.some((v) => Boolean(v.strandedOnRails)))
        ) {
          engine.updateIntersectionVehicles(ix, dt);
        }
        continue;
      }

      // Présence prolongée à l'arrêt très proche d'un signal fermé : détection automatique forcée (en complément du gong)
      const prevCloseCd = engine.signalCloseStopCooldownSec.get(ix.id) ?? 0;
      if (prevCloseCd > 0) {
        const nextCd = prevCloseCd - dt;
        if (nextCd <= 0) engine.signalCloseStopCooldownSec.delete(ix.id);
        else engine.signalCloseStopCooldownSec.set(ix.id, nextCd);
      }
      const isPlayerCabAActiveOnIx =
        isCabA &&
        !bypassTrack1ForDivertedPlayer &&
        (isRoadOrPed || (!engine.tram.onDepartureTrack && Math.abs(cabPos.cabAX) < 1.8));
      const isPlayerCabBActiveOnIx =
        cabBOnTrack2 && !bypassTrack2TermExitForShunt && !bypassTrack2OrigExitForDiag;
      const closeDirDist = isPlayerCabAActiveOnIx
        ? dist
        : isPlayerCabBActiveOnIx
          ? engine.tram.s - ix.s
          : Infinity;
      const closeActiveR17 = isPlayerCabAActiveOnIx ? ix.r17 : ix.r17Rev ?? ix.r17;
      const closeDownstreamBlocked = isPlayerCabAActiveOnIx
        ? blockOccupiedByAhead
        : track2BlockOccupied;
      const closeAlreadyCounting = isPlayerCabAActiveOnIx
        ? !ix.timedOutAwaitingRedetect && Boolean(ix.loopTriggered) && (ix.diamondDuration ?? 0) > 0
        : !ix.timedOutAwaitingRedetectRev && Boolean(ix.sacDiamondRev) && (ix.diamondDurationRev ?? 0) > 0;
      const closeDoorsReady =
        ix.kind !== 'STATION_EXIT' ||
        (engine.tram.doorState === 'CLOSED' &&
          engine.tram.doorsLocked &&
          engine.tram.blockedDoorIndex === null);

      const nearMainMast =
        closeDirDist >= signalDist - 3.5 && closeDirDist <= signalDist + 11.5;
      const rbEntranceDist = ix.isRoundabout ? (ix.roundaboutRadiusM ?? 38) + 3.5 : 0;
      const nearRoundaboutEntrance =
        Boolean(ix.isRoundabout) &&
        closeDirDist >= rbEntranceDist - 3.5 &&
        closeDirDist <= rbEntranceDist + 11.5;

      const eligibleForAutoCloseDetect =
        (isPlayerCabAActiveOnIx || isPlayerCabBActiveOnIx) &&
        engine.tram.controlMode === 'DRIVING' &&
        engine.tram.powered &&
        Math.abs(engine.tram.speedKmh) < 0.6 &&
        (nearMainMast || nearRoundaboutEntrance) &&
        closeActiveR17 === 'HORIZONTAL' &&
        closeDoorsReady &&
        !closeDownstreamBlocked &&
        !closeAlreadyCounting;

      if (eligibleForAutoCloseDetect) {
        if ((engine.signalCloseStopCooldownSec.get(ix.id) ?? 0) <= 0) {
          const stopElapsed = (engine.signalCloseStopSec.get(ix.id) ?? 0) + dt;
          if (stopElapsed >= 3.0) {
            engine.signalCloseStopSec.delete(ix.id);
            engine.signalCloseStopCooldownSec.set(ix.id, 10.0);
            forceSignalDetectionAtCabImpl(
              engine,
              ix,
              isPlayerCabAActiveOnIx,
              false,
              undefined,
              'AUTO_CLOSE_STOP'
            );
          } else {
            engine.signalCloseStopSec.set(ix.id, stopElapsed);
          }
        }
      } else if (engine.signalCloseStopSec.has(ix.id)) {
        engine.signalCloseStopSec.delete(ix.id);
      }

      // Présence effective dans le gabarit de franchissement (après la ligne de signal)
      const playerInBox =
        isCabA &&
        !bypassTrack1ForDivertedPlayer &&
        dist < signalDist - 0.3 &&
        dist >= -tailSpan;
      const anyTramCrossingSignalOrBox = playerInBox || aheadInBox || oppInBox;

      // Signaux purement ferroviaires (Entrée station & Espacement/Aiguillage) :
      // cantons Voie 1 et Voie 2 100 % indépendants — séquence SAC unifiée :
      //   Allumage : ◇ clignotant -> ◇ + ! (3 s) -> VERTICAL
      //   Fermeture auto : ! clignotant 4× (4 s) -> DISC (4 s) -> HORIZONTAL
      if (isPureRailSignal) {
        const wasExcl1Prev = Boolean(ix.sacExclamationActive);
        const wasExcl2Prev = Boolean(ix.sacExclamationActiveRev);
        const wasDiamond1Prev = Boolean(ix.sacDiamond);
        const wasDiamond2Prev = Boolean(ix.sacDiamondRev);

        ix.sacBlinkPhase = (ix.sacBlinkPhase + dt) % 1;

        const playerRequestingTrack1 =
          isCabA &&
          !bypassTrack1ForDivertedPlayer &&
          !playerUnattendedParked &&
          !engine.tram.onDepartureTrack &&
          Math.abs(cabPos.cabAX) < 2.2 &&
          dist <= pureRailDetectRange &&
          dist >= -6;
        const track1DemandActive = playerRequestingTrack1 || aheadRequestingTrack1;
        let singleTrackLocked = false;
        if (engine.isSingleTrack) {
          if (ix.id === 't14-out-esbly' || ix.id === 't14-blk-couilly-n') {
            singleTrackLocked = engine.isT14SingleTrackSectionOccupied('NORTH', playerInApproach ? 'PLAYER' : 'NONE');
          } else if (ix.id === 't14-blk-couilly-s' || ix.id === 't14-out-crecy-la-chapelle') {
            singleTrackLocked = engine.isT14SingleTrackSectionOccupied('SOUTH', playerInApproach ? 'PLAYER' : 'NONE');
          }
        }
        // Les signaux d'entrée de station se referment dès que la tête de la rame a franchi le mât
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
        const crossingTrack1 = playerInBox || aheadInBox;
        const closeMovingTrack1 =
          (playerRequestingTrack1 &&
            dist >= signalDist - 1 &&
            dist <= 52 &&
            (engine.tram.speedMs > 1.0 || dist <= 22)) ||
          aheadCloseMoving;

        // Réarmement automatique fiable (sans devoir sonner le gong sur un Canton/Aiguille ou à vitesse > x6)
        if (
          !track1DemandActive && !crossingTrack1 ||
          (ix.timedOutAwaitingRedetect &&
            !playerPassedEntryMast &&
            ((playerRequestingTrack1 && (engine.tram.speedMs > 0.6 || dist <= 65 || engine.sandbox.timeScale > 6)) ||
              aheadCloseMoving))
        ) {
          ix.timedOutAwaitingRedetect = false;
        }

        let sacDiamond1 = false;
        let sacExcl1 = false;
        let sacExclActive1 = false;
        const defaultOpenDur = (SIGNAL_OPEN_MIN_SEC + SIGNAL_OPEN_MAX_SEC) * 0.5;
        const holdBeforeCloseOffset = SIGNAL_CLOSE_TOTAL_SEC + 0.1;

        if (ix.r17 === 'VERTICAL' || ix.r17 === 'DISC') {
          sacDiamond1 = false;
          const forceCloseEntryOrHazard =
            playerPassedEntryMast ||
            hazardNearIx ||
            (!crossingTrack1 && (blockOccupiedByAhead || singleTrackLocked)) ||
            (!crossingTrack1 && ix.kind === 'STATION_ENTRY' && !track1DemandActive);
          const rearCleared1 =
            !crossingTrack1 && engine.hasTramRearClearedCrossing(ix) && !track1DemandActive;

          if (forceCloseEntryOrHazard || rearCleared1) {
            ix.r17 = 'HORIZONTAL';
            ix.phase = 'ROAD_GREEN';
            ix.tramActiveElapsed = 0;
            ix.diamondDuration = undefined;
            ix.diamondElapsed = undefined;
          } else {
            ix.tramActiveElapsed += dt;
            const openDur1 =
              ix.openDurationSec &&
              ix.openDurationSec >= SIGNAL_OPEN_MIN_SEC &&
              ix.openDurationSec <= SIGNAL_OPEN_MAX_SEC
                ? ix.openDurationSec
                : defaultOpenDur;
            if (
              (crossingTrack1 || closeMovingTrack1) &&
              ix.tramActiveElapsed >= Math.max(0, openDur1 - holdBeforeCloseOffset) &&
              ix.r17 === 'VERTICAL'
            ) {
              ix.tramActiveElapsed = Math.max(0, openDur1 - holdBeforeCloseOffset);
            }
            const closeStage1 = getAutoCloseStage(ix.tramActiveElapsed, openDur1);
            if (closeStage1.stage === 'OPEN') {
              ix.phase = 'TRAM_ACTIVE';
              ix.r17 = 'VERTICAL';
            } else if (closeStage1.stage === 'WARN_EXCL') {
              if (!wasExcl1Prev && !wasDiamond2Prev && !wasExcl2Prev) {
                ix.sacBlinkPhase = 0;
              }
              ix.phase = 'TRAM_ACTIVE';
              ix.r17 = 'VERTICAL';
              sacExclActive1 = true;
              sacExcl1 = ix.sacBlinkPhase < 0.5;
            } else if (closeStage1.stage === 'DISC') {
              if (ix.r17 !== 'DISC') {
                ix.discTriggerDist = isCabA ? ix.s - engine.tram.s : engine.tram.s - ix.s;
                ix.discTriggerSpeedKmh = engine.tram.speedKmh;
              }
              ix.phase = 'TRAM_CLOSING';
              ix.r17 = 'DISC';
            } else if (!crossingTrack1) {
              ix.phase = 'ROAD_GREEN';
              ix.r17 = 'HORIZONTAL';
              ix.tramActiveElapsed = 0;
              ix.timedOutAwaitingRedetect = true;
            }
          }
          ix.preOpenTimer = 0;
        } else if (canOpenTrack1 && !ix.timedOutAwaitingRedetect) {
          if (crossingTrack1) {
            ix.r17 = 'VERTICAL';
            ix.phase = 'TRAM_ACTIVE';
            ix.openDurationSec = rollSignalOpenDurationSec();
            ix.tramActiveElapsed = 0;
            ix.diamondDuration = undefined;
            ix.diamondElapsed = undefined;
            sacDiamond1 = false;
          } else {
            if (ix.diamondDuration == null || ix.diamondDuration <= 0) {
              ix.diamondDuration =
                ix.kind === 'STATION_ENTRY'
                  ? computeStationEntryWaitTimeSec()
                  : computeSpacingSwitchWaitTimeSec();
              ix.diamondElapsed = 0;
              if (!wasDiamond1Prev && !wasDiamond2Prev && !wasExcl2Prev) {
                ix.sacBlinkPhase = 0;
              }
            }
            ix.diamondElapsed = (ix.diamondElapsed ?? 0) + dt;
            // Entrée station : ◇ s'allume de loin (285 m), ! uniquement quand la rame se rapproche (<= 140 m)
            const nearestTrack1Dist = playerRequestingTrack1
              ? dist
              : aheadCloseMoving
                ? 40
                : 120;
            const rawRem1 = Math.max(0, ix.diamondDuration - ix.diamondElapsed);
            const holdForExclApproach =
              ix.kind === 'STATION_ENTRY' &&
              nearestTrack1Dist > STATION_ENTRY_EXCL_RANGE_M &&
              rawRem1 < PRE_OPEN_EXCLAMATION_SEC + 0.15;
            if (holdForExclApproach) {
              ix.diamondElapsed = Math.max(
                0,
                ix.diamondDuration - (PRE_OPEN_EXCLAMATION_SEC + 0.15)
              );
            }
            const rem1 = Math.max(0, ix.diamondDuration - ix.diamondElapsed);
            sacDiamond1 = true;
            const showExcl1 = shouldShowPreOpenExclamation(
              rem1,
              nearestTrack1Dist,
              ix.kind === 'STATION_ENTRY'
            );
            if (showExcl1 && !wasExcl1Prev && !wasExcl2Prev) {
              ix.sacBlinkPhase = 0;
            }
            sacExclActive1 = showExcl1;
            sacExcl1 = showExcl1 && ix.sacBlinkPhase < 0.5;
            ix.preOpenTimer = rem1;
            if (rem1 <= 0) {
              ix.r17 = 'VERTICAL';
              ix.phase = 'TRAM_ACTIVE';
              ix.openDurationSec = rollSignalOpenDurationSec();
              ix.tramActiveElapsed = 0;
              ix.diamondDuration = undefined;
              ix.diamondElapsed = undefined;
              sacDiamond1 = false;
              sacExcl1 = false;
              sacExclActive1 = false;
              ix.preOpenTimer = 0;
              if (isCabA && dist > -2 && dist < 110 && engine.tram.controlMode === 'DRIVING') {
                audioEngine.playSignalOpenChime();
              }
            }
          }
        } else {
          ix.diamondDuration = undefined;
          ix.diamondElapsed = undefined;
          ix.preOpenTimer = 0;
          ix.phase = 'ROAD_GREEN';
          if (track1DemandActive && !ix.timedOutAwaitingRedetect && !playerPassedEntryMast) {
            sacDiamond1 = true;
          }
        }

        // Voie 2 (sens retour -s) indépendante : même séquence SAC allumage + fermeture auto
        let sacDiamond2 = false;
        let sacExcl2 = false;
        let sacExclActive2 = false;
        const track2DemandActive = track2OppApproaching || cabBInOppApproach;
        if (
          (!track2DemandActive && !oppInBox) ||
          (ix.timedOutAwaitingRedetectRev &&
            ((cabBInOppApproach && (engine.tram.speedMs > 0.6 || engine.tram.s - ix.s <= 65 || engine.sandbox.timeScale > 6)) ||
              oppCloseMoving))
        ) {
          ix.timedOutAwaitingRedetectRev = false;
        }

        let oppAtPlatDwelling = false;
        let cabBReadyWaiting = false;
        let oppCrossingNow = oppInBox;
        let canOpenTrack2 = false;
        let waitIsEntryMinAllowed = false;
        let isTrack2StationExit = false;
        let holdExitOpenWhileClosingRev = false;

        if (ix.kind === 'STATION_ENTRY') {
          isTrack2StationExit = true;
          const stRev = ix.stationId ? engine.stationById.get(ix.stationId) : undefined;
          const cabBAtPlat =
            cabBOnTrack2 &&
            !engine.tram.onDepartureTrack &&
            engine.tram.s >= ix.s - 2 &&
            engine.tram.s <= ix.s + 68;
          const playerNoPaxRev = engine.isPlayerNoPassengers();
          const oppNoPax = oppAtPlatform !== undefined && engine.isAiTramNoPassengers(oppAtPlatform);
          let oppNoPaxApproaching = false;
          if (stRev) {
            for (let oi = 0; oi < engine.oppositeTrams.length; oi++) {
              const o = engine.oppositeTrams[oi];
              if (!engine.isAiTramNoPassengers(o)) continue;
              const od = o.s - ix.s;
              if (od >= -2 && od <= 115 && engine.getOppositeTramCenterX(o, o.s) < -1.8) {
                oppNoPaxApproaching = true;
                break;
              }
            }
          }
          const playerNoPaxApproachingRev =
            playerNoPaxRev &&
            cabBOnTrack2 &&
            !playerUnattendedParked &&
            engine.tram.powered &&
            engine.tram.s - ix.s >= -2 &&
            engine.tram.s - ix.s <= 115;
          const oppWaitingReg =
            oppAtPlatform !== undefined &&
            !oppNoPax &&
            oppAtPlatform.turnaroundPhase === 'AT_DEPARTURE_PLATFORM' &&
            (oppAtPlatform.returnDepartureSimSec ?? 0) > engine.telemetry.simTimeSec + 2.5;
          oppAtPlatDwelling =
            oppAtPlatform !== undefined &&
            !oppNoPax &&
            (oppAtPlatform.doorState === 'OPEN' ||
              oppAtPlatform.doorState === 'OPENING' ||
              (oppAtPlatform.delayTimer ?? 0) > 0 ||
              oppWaitingReg);
          const oppReadyToDepart =
            oppNoPaxApproaching ||
            (oppAtPlatform !== undefined &&
              (oppNoPax ||
                (!oppWaitingReg &&
                  (oppAtPlatform.delayTimer ?? 0) <= 0 &&
                  (oppAtPlatform.doorState === 'CLOSING' || oppAtPlatform.doorState === 'CLOSED'))));
          const revEval = evaluateStationExitDirection({
            playerAtExit: cabBAtPlat,
            playerPassedExit: engine.tram.s < ix.s - 2,
            playerInActiveDirection: cabBOnTrack2,
            playerDistAhead: engine.tram.s - ix.s,
            playerSpeedKmh: engine.tram.speedKmh,
            playerPowered: engine.tram.powered,
            playerUnattendedParked,
            playerNoPax: playerNoPaxRev,
            playerNoPaxApproaching: playerNoPaxApproachingRev,
            playerDoorsOpenOrUnlocked:
              engine.tram.doorState !== 'CLOSED' ||
              !engine.tram.doorsLocked ||
              engine.tram.authorizedSide !== null,
            playerDoorClosingUnblocked:
              engine.tram.doorState === 'CLOSING' && engine.tram.blockedDoorIndex === null,
            playerDoorsClosedLockedUnblocked:
              engine.tram.doorState === 'CLOSED' &&
              engine.tram.doorsLocked &&
              engine.tram.blockedDoorIndex === null,
            playerMovedSinceTimeout:
              engine.tram.speedKmh >= 0.8 || engine.exitSigTimeoutS - engine.tram.s >= 0.8,
            aiAtExitExists: oppAtPlatform !== undefined,
            aiNoPaxApproaching: oppNoPaxApproaching,
            aiDwelling: oppAtPlatDwelling,
            aiReadyToDepart: oppReadyToDepart,
            aiTakesPrecedence: Boolean(oppAtPlatform && engine.tram.s >= oppAtPlatform.s - 2),
            playerStoppedAtPlatformSec: engine.playerStoppedAtPlatformSec,
            exitSigArmedHere: engine.exitSigArmedId === ix.id,
            exitSigTimedOutHere: engine.exitSigTimedOutId === ix.id,
            exitSigElapsedSec: engine.exitSigElapsedSec,
            signalClosedAndIdle:
              ix.r17Rev === 'HORIZONTAL' && !ix.sacDiamondRev && !ix.sacExclamationActiveRev,
            inBox: oppInBox || (cabBOnTrack2 && Math.abs(engine.tram.s - ix.s) < ix.widthM * 0.5 + 3),
            ixInterrupted,
            dt,
          });
          if (revEval.clearArmed && engine.exitSigArmedId === ix.id) engine.exitSigArmedId = null;
          if (revEval.clearTimedOut && engine.exitSigTimedOutId === ix.id) engine.exitSigTimedOutId = null;
          if (revEval.setArmed) engine.exitSigArmedId = ix.id;
          if (revEval.setTimedOut) {
            engine.exitSigTimedOutId = ix.id;
            engine.exitSigTimeoutS = engine.tram.s;
          }
          if (cabBAtPlat || engine.exitSigArmedId === ix.id) {
            engine.exitSigElapsedSec = revEval.nextExitSigElapsedSec;
            engine.playerStoppedAtPlatformSec = revEval.nextPlayerStoppedAtPlatformSec;
          } else {
            engine.playerStoppedAtPlatformSec = revEval.nextPlayerStoppedAtPlatformSec;
          }
          holdExitOpenWhileClosingRev = revEval.holdOpenWhileClosing;
          cabBReadyWaiting = cabBAtPlat && revEval.playerReadyToDepart;
          oppCrossingNow = oppInBox || (cabBOnTrack2 && Math.abs(engine.tram.s - ix.s) < ix.widthM * 0.5 + 3);
          canOpenTrack2 =
            !ixInterrupted &&
            !hazardNearIx &&
            (!track2BlockOccupied || oppCrossingNow) &&
            !revEval.blockingDwelling &&
            (revEval.hasDemand || oppCrossingNow);
          if (revEval.blockingDwelling) {
            sacDiamond2 = false;
            sacExcl2 = false;
            sacExclActive2 = false;
            ix.diamondDurationRev = undefined;
            ix.diamondElapsedRev = undefined;
          } else if (revEval.playerReadyToDepart || oppReadyToDepart) {
            sacDiamond2 = true;
          } else if (revEval.shouldResetIdle) {
            sacDiamond2 = false;
            sacExcl2 = false;
            sacExclActive2 = false;
            ix.diamondDurationRev = undefined;
            ix.diamondElapsedRev = undefined;
          }
        } else {
          canOpenTrack2 =
            !hazardNearIx &&
            (track2DemandActive || oppInBox) &&
            (!track2BlockOccupied || oppInBox);
        }

        const closeMovingTrack2 =
          oppCloseMoving ||
          (cabBInOppApproach &&
            engine.tram.s - ix.s >= signalDist - 1 &&
            engine.tram.s - ix.s <= 52 &&
            (engine.tram.speedMs > 1.0 || engine.tram.s - ix.s <= 22));

        if (ix.r17Rev === 'VERTICAL' || ix.r17Rev === 'DISC') {
          // Règle réelle R17/SAC : le losange ◇ s'éteint IMMÉDIATEMENT dès l'ouverture (VERTICAL/DISC)
          sacDiamond2 = false;
          const revMustDrop =
            hazardNearIx ||
            (!oppCrossingNow && (track2BlockOccupied || (isTrack2StationExit && !canOpenTrack2)));
          if (revMustDrop) {
            ix.r17Rev = 'HORIZONTAL';
            ix.phaseRev = 'ROAD_GREEN';
            ix.tramActiveRevElapsed = 0;
            ix.diamondDurationRev = undefined;
            ix.diamondElapsedRev = undefined;
          } else {
            if (holdExitOpenWhileClosingRev) {
              ix.tramActiveRevElapsed = 0;
            } else {
              ix.tramActiveRevElapsed = (ix.tramActiveRevElapsed ?? 0) + dt;
            }
            const openDur2 =
              ix.openDurationRevSec &&
              ix.openDurationRevSec >= SIGNAL_OPEN_MIN_SEC &&
              ix.openDurationRevSec <= SIGNAL_OPEN_MAX_SEC
                ? ix.openDurationRevSec
                : defaultOpenDur;
            if (
              (oppCrossingNow || closeMovingTrack2) &&
              ix.tramActiveRevElapsed >= Math.max(0, openDur2 - holdBeforeCloseOffset) &&
              ix.r17Rev === 'VERTICAL'
            ) {
              ix.tramActiveRevElapsed = Math.max(0, openDur2 - holdBeforeCloseOffset);
            }
            const closeStage2 = getAutoCloseStage(ix.tramActiveRevElapsed, openDur2);
            if (closeStage2.stage === 'OPEN') {
              ix.phaseRev = 'TRAM_ACTIVE';
              ix.r17Rev = 'VERTICAL';
            } else if (closeStage2.stage === 'WARN_EXCL') {
              if (!wasExcl2Prev && !sacExclActive1 && !sacDiamond1) {
                ix.sacBlinkPhase = 0;
              }
              ix.phaseRev = 'TRAM_ACTIVE';
              ix.r17Rev = 'VERTICAL';
              sacExclActive2 = true;
              sacExcl2 = ix.sacBlinkPhase < 0.5;
            } else if (closeStage2.stage === 'DISC') {
              ix.phaseRev = 'TRAM_CLOSING';
              ix.r17Rev = 'DISC';
            } else if (!oppCrossingNow) {
              ix.phaseRev = 'ROAD_GREEN';
              ix.r17Rev = 'HORIZONTAL';
              ix.tramActiveRevElapsed = 0;
              ix.timedOutAwaitingRedetectRev = true;
            }
          }
          ix.preOpenRevTimer = 0;
        } else if (canOpenTrack2 && !ix.timedOutAwaitingRedetectRev) {
          if (oppCrossingNow) {
            ix.r17Rev = 'VERTICAL';
            ix.phaseRev = 'TRAM_ACTIVE';
            ix.openDurationRevSec = rollSignalOpenDurationSec();
            ix.tramActiveRevElapsed = 0;
            ix.diamondDurationRev = undefined;
            ix.diamondElapsedRev = undefined;
            sacDiamond2 = false;
          } else {
            if (ix.diamondDurationRev == null || ix.diamondDurationRev <= 0) {
              ix.diamondDurationRev = isTrack2StationExit
                ? computeStationExitWaitTimeSec()
                : waitIsEntryMinAllowed
                  ? computeStationEntryWaitTimeSec()
                  : computeSpacingSwitchWaitTimeSec();
              ix.diamondElapsedRev = 0;
              if (!wasDiamond2Prev && !sacDiamond1 && !sacExclActive1) {
                ix.sacBlinkPhase = 0;
              }
            }
            ix.diamondElapsedRev = (ix.diamondElapsedRev ?? 0) + dt;
            const rem2 = Math.max(0, ix.diamondDurationRev - ix.diamondElapsedRev);
            sacDiamond2 = true;
            const inLast3s2 = isPreOpenExclamationActive(rem2);
            if (inLast3s2 && !wasExcl2Prev && !sacExclActive1) {
              ix.sacBlinkPhase = 0;
            }
            sacExclActive2 = inLast3s2;
            sacExcl2 = inLast3s2 && ix.sacBlinkPhase < 0.5;
            ix.preOpenRevTimer = rem2;
            if (rem2 <= 0) {
              ix.r17Rev = 'VERTICAL';
              ix.phaseRev = 'TRAM_ACTIVE';
              ix.openDurationRevSec = rollSignalOpenDurationSec();
              ix.tramActiveRevElapsed = 0;
              ix.diamondDurationRev = undefined;
              ix.diamondElapsedRev = undefined;
              ix.timedOutAwaitingRedetectRev = false;
              if (isTrack2StationExit && engine.exitSigTimedOutId === ix.id) {
                engine.exitSigTimedOutId = null;
              }
              sacDiamond2 = false;
              sacExcl2 = false;
              sacExclActive2 = false;
              ix.preOpenRevTimer = 0;
              if (cabBOnTrack2 && engine.tram.s - ix.s > -2 && engine.tram.s - ix.s < 110 && engine.tram.controlMode === 'DRIVING') {
                audioEngine.playSignalOpenChime();
              }
            }
          }
        } else {
          ix.diamondDurationRev = undefined;
          ix.diamondElapsedRev = undefined;
          ix.preOpenRevTimer = 0;
          ix.phaseRev = 'ROAD_GREEN';
          if (ix.kind === 'STATION_ENTRY' && !isTrack2StationExit && track2OppApproaching) {
            sacDiamond2 = true;
          } else if (ix.kind === 'STATION_ENTRY' && cabBReadyWaiting) {
            sacDiamond2 = true;
          } else if (ix.kind !== 'STATION_ENTRY' && track2DemandActive && !ix.timedOutAwaitingRedetectRev) {
            sacDiamond2 = true;
          }
        }

        // Garantie stricte : aucun losange ◇ ne reste allumé une fois le signal ouvert (VERTICAL ou DISC)
        if (ix.r17 !== 'HORIZONTAL') {
          sacDiamond1 = false;
        }
        if (ix.r17Rev !== 'HORIZONTAL') {
          sacDiamond2 = false;
        }
        ix.loopTriggered = sacDiamond1 || sacDiamond2 || ix.r17 !== 'HORIZONTAL' || ix.r17Rev !== 'HORIZONTAL';
        ix.sacDiamond = sacDiamond1;
        ix.sacDiamondRev = sacDiamond2;
        ix.sacExclamation = sacExcl1;
        ix.sacExclamationRev = sacExcl2;
        ix.sacExclamationActive = sacExclActive1;
        ix.sacExclamationActiveRev = sacExclActive2;
      } else {
        const wasLoopTriggered = ix.loopTriggered;
        const wasExclamationActive = Boolean(ix.sacExclamationActive);

        let stationExitHasDemand = false;
        if (ix.kind === 'STATION_EXIT') {
          const st = ix.stationId
            ? engine.stationById.get(ix.stationId)
            : undefined;
          const playerAtExit =
            isCabA &&
            st !== undefined &&
            !engine.tram.onDepartureTrack &&
            Math.abs(cabPos.cabAX) < 1.8 &&
            engine.tram.s >= st.s - 32 &&
            engine.tram.s <= ix.s + 2;
          let aheadAtExit: AheadTram | undefined;
          if (st) {
            for (const a of engine.aheadTrams) {
              if (
                Math.abs(engine.getAheadTramCenterX(a, a.s)) < 1.8 &&
                a.s >= st.s - 24 &&
                a.s <= ix.s + 2
              ) {
                if (!aheadAtExit || a.s > aheadAtExit.s) {
                  aheadAtExit = a;
                }
              }
            }
          }

          const playerNoPax = engine.isPlayerNoPassengers();
          const aheadNoPax = aheadAtExit !== undefined && engine.isAiTramNoPassengers(aheadAtExit);
          let aheadNoPaxApproaching = false;
          if (st) {
            for (let ai = 0; ai < engine.aheadTrams.length; ai++) {
              const a = engine.aheadTrams[ai];
              if (!engine.isAiTramNoPassengers(a)) continue;
              const ad = ix.s - a.s;
              if (ad >= -2 && ad <= 115 && engine.getAheadTramCenterX(a, a.s) >= -1.8) {
                aheadNoPaxApproaching = true;
                break;
              }
            }
          }
          const playerNoPaxApproaching =
            playerNoPax &&
            isCabA &&
            !bypassTrack1ForDivertedPlayer &&
            !playerUnattendedParked &&
            engine.tram.powered &&
            dist >= -2 &&
            dist <= 115;
          const playerDoorsOpenOrUnlocked =
            engine.tram.doorState !== 'CLOSED' ||
            !engine.tram.doorsLocked ||
            engine.tram.authorizedSide !== null;
          const aheadWaitingReg =
            aheadAtExit !== undefined &&
            !aheadNoPax &&
            aheadAtExit.turnaroundPhase === 'AT_DEPARTURE_PLATFORM' &&
            (aheadAtExit.returnDepartureSimSec ?? 0) > engine.telemetry.simTimeSec + 2.5;
          const aheadDwelling =
            aheadAtExit !== undefined &&
            !aheadNoPax &&
            (aheadAtExit.doorState === 'OPEN' ||
              aheadAtExit.doorState === 'OPENING' ||
              aheadAtExit.delayTimer > 0 ||
              aheadWaitingReg);
          const aheadReadyToDepart =
            aheadNoPaxApproaching ||
            (aheadAtExit !== undefined &&
              (aheadNoPax ||
                (!aheadWaitingReg &&
                  aheadAtExit.delayTimer <= 0 &&
                  (aheadAtExit.doorState === 'CLOSING' || aheadAtExit.doorState === 'CLOSED'))));

          const fwdEval = evaluateStationExitDirection({
            playerAtExit,
            playerPassedExit: engine.tram.s > ix.s + 2,
            playerInActiveDirection: isCabA,
            playerDistAhead: dist,
            playerSpeedKmh: engine.tram.speedKmh,
            playerPowered: engine.tram.powered,
            playerUnattendedParked,
            playerNoPax,
            playerNoPaxApproaching,
            playerDoorsOpenOrUnlocked,
            playerDoorClosingUnblocked:
              engine.tram.doorState === 'CLOSING' && engine.tram.blockedDoorIndex === null,
            playerDoorsClosedLockedUnblocked:
              engine.tram.doorState === 'CLOSED' &&
              engine.tram.doorsLocked &&
              engine.tram.blockedDoorIndex === null,
            playerMovedSinceTimeout:
              engine.tram.speedKmh >= 0.8 || engine.tram.s - engine.exitSigTimeoutS >= 0.8,
            aiAtExitExists: aheadAtExit !== undefined,
            aiNoPaxApproaching: aheadNoPaxApproaching,
            aiDwelling: aheadDwelling,
            aiReadyToDepart: aheadReadyToDepart,
            aiTakesPrecedence: Boolean(aheadAtExit && engine.tram.s <= aheadAtExit.s + 2),
            playerStoppedAtPlatformSec: engine.playerStoppedAtPlatformSec,
            exitSigArmedHere: engine.exitSigArmedId === ix.id,
            exitSigTimedOutHere: engine.exitSigTimedOutId === ix.id,
            exitSigElapsedSec: engine.exitSigElapsedSec,
            signalClosedAndIdle:
              ix.phase === 'ROAD_GREEN' && !ix.sacDiamond && !ix.sacExclamationActive,
            inBox: playerInBox || aheadInBox,
            ixInterrupted,
            dt,
          });
          if (fwdEval.clearArmed && engine.exitSigArmedId === ix.id) engine.exitSigArmedId = null;
          if (fwdEval.clearTimedOut && engine.exitSigTimedOutId === ix.id) engine.exitSigTimedOutId = null;
          if (fwdEval.setArmed) engine.exitSigArmedId = ix.id;
          if (fwdEval.setTimedOut) {
            engine.exitSigTimedOutId = ix.id;
            engine.exitSigTimeoutS = engine.tram.s;
          }
          if (playerAtExit || engine.exitSigArmedId === ix.id) {
            engine.exitSigElapsedSec = fwdEval.nextExitSigElapsedSec;
          }
          engine.playerStoppedAtPlatformSec = fwdEval.nextPlayerStoppedAtPlatformSec;

          if (fwdEval.blockingDwelling) {
            ix.loopTriggered = false;
            ix.sacDiamond = false;
            ix.sacExclamation = false;
            ix.sacExclamationActive = false;
            if (ix.phase !== 'ROAD_GREEN') {
              ix.phase = 'ROAD_GREEN';
              ix.phaseTimer = 14;
            }
            ix.r17 = 'HORIZONTAL';
            ix.diamondDuration = undefined;
            ix.diamondElapsed = undefined;
            ix.minRoadGreenLeft = 0.6 + Math.random() * 1.4;
          } else if (fwdEval.playerReadyToDepart || aheadReadyToDepart) {
            if (!ix.loopTriggered) {
              ix.loopTriggered = true;
              ix.sacDiamond = true;
            }
          } else if (fwdEval.shouldResetIdle) {
            ix.loopTriggered = false;
            ix.sacDiamond = false;
            ix.sacExclamation = false;
            ix.sacExclamationActive = false;
            ix.diamondDuration = undefined;
            ix.diamondElapsed = undefined;
          }
          stationExitHasDemand =
            !ixInterrupted &&
            ix.loopTriggered &&
            (fwdEval.playerReadyToDepart || aheadReadyToDepart || playerInBox || aheadInBox);
        } else {
          if (
            engine.sandbox.timeScale > 6 &&
            ix.timedOutAwaitingRedetect &&
            (playerCloseToTrigger || aheadInApproach || cabBInOppApproach)
          ) {
            ix.timedOutAwaitingRedetect = false;
          }
          if (
            !ix.timedOutAwaitingRedetect &&
            (playerCloseToTrigger ||
              oppInApproach ||
              aheadInApproach ||
              cabBInOppApproach)
          ) {
            if (!ix.loopTriggered) {
              ix.loopTriggered = true;
              ix.sacDiamond = true;
            }
          }

          if (!playerInApproach && !oppInApproach && !aheadInApproach && !cabBInOppApproach && !anyTramCrossingSignalOrBox) {
            ix.loopTriggered = false;
            ix.timedOutAwaitingRedetect = false;
            ix.sacDiamond = false;
            ix.sacExclamation = false;
            ix.sacExclamationActive = false;
            ix.diamondDuration = undefined;
            ix.diamondElapsed = undefined;
            ix.r25SyncDelay = undefined;
            ix.r25PreExclTimer = undefined;
            ix.r25ExclTimer = undefined;
            ix.r25SafetyTimer = undefined;
            ix.r25Active = false;
          }
        }

        const playerActiveDirDist = isCabA ? dist : engine.tram.s - ix.s;
        if (
          !wasLoopTriggered &&
          ix.loopTriggered &&
          (isCabA || cabBOnTrack2) &&
          playerActiveDirDist > -1 &&
          playerActiveDirDist < Math.max(120, ix.loopRangeM + 20) &&
          engine.tram.controlMode === 'DRIVING'
        ) {
          audioEngine.playSacDetectionPing();
        }

        ix.phaseTimer -= dt;
        const blinkPeriod = 1.0;
        ix.sacBlinkPhase = (ix.sacBlinkPhase + dt / blinkPeriod) % 1;

        const rawTrack1Demand =
          ix.kind === 'STATION_EXIT'
            ? stationExitHasDemand || playerInBox || aheadInBox
            : playerCloseToTrigger || aheadInApproach;
        const track1Demand = !blockOccupiedByAhead && rawTrack1Demand;
        const track2Demand =
          ix.kind !== 'STATION_EXIT' &&
          !track2BlockOccupied &&
          (oppInApproach || cabBInOppApproach);

        const anyCloseMovingApproach =
          (track1Demand &&
            ((isCabA &&
              !bypassTrack1ForDivertedPlayer &&
              !playerUnattendedParked &&
              dist >= signalDist - 1 &&
              dist <= 52 &&
              (ix.kind === 'STATION_EXIT'
                ? engine.tram.speedMs > 1.0
                : engine.tram.speedMs > 1.0 || dist <= 22)) ||
              aheadCloseMoving)) ||
          (track2Demand && oppCloseMoving);

        // Compteur carGreenTimer continu en arrière-plan (sans modulo qui le ramènerait à 0)
        if (ix.phase === 'ROAD_GREEN' && !ix.loopTriggered) {
          ix.carGreenElapsed = Math.min(120, (ix.carGreenElapsed ?? 0) + dt);
        }

        // Gestion spécifique des traversées piétonnes isolées (PEDESTRIAN_R25)
        if (ix.kind === 'PEDESTRIAN_R25' && ix.phase === 'ROAD_GREEN') {
          if (ix.loopTriggered && (track1Demand || track2Demand)) {
            if (ix.r25SyncDelay == null) {
              const seq = rollR25Sequence();
              ix.r25SyncDelay = seq.syncDelaySec;
              ix.r25PreExclTimer = seq.preExclDelaySec;
              ix.r25ExclTimer = seq.exclDurationSec;
              // 85 % : STOP rouge piéton clignote dès la détection par losange.
              // 15 % : attente 10 à 12 s avant d'allumer le STOP piéton.
              ix.r25Active = !seq.isDelayedSync;
              if (!wasLoopTriggered) ix.sacBlinkPhase = 0;
            }
            if (ix.r25SyncDelay > 0) {
              ix.r25SyncDelay = Math.max(0, ix.r25SyncDelay - dt);
              ix.r25Active = false;
              ix.r17 = 'HORIZONTAL';
              ix.sacDiamond = true;
              ix.sacExclamation = false;
              ix.sacExclamationActive = false;
            } else {
              // Feu R25 actif : bonhomme rouge + STOP clignotants
              ix.r25Active = true;
              if ((ix.r25PreExclTimer ?? 0) > 0) {
                ix.r25PreExclTimer = Math.max(0, (ix.r25PreExclTimer ?? 0) - dt);
                ix.r17 = 'HORIZONTAL';
                ix.sacDiamond = true;
                ix.sacExclamation = false;
                ix.sacExclamationActive = false;
              } else if ((ix.r25ExclTimer ?? 0) > 0) {
                if (!wasExclamationActive) ix.sacBlinkPhase = 0;
                ix.r25ExclTimer = Math.max(0, (ix.r25ExclTimer ?? 0) - dt);
                ix.r17 = 'HORIZONTAL';
                ix.sacDiamond = true;
                ix.sacExclamationActive = true;
                ix.sacExclamation = ix.sacBlinkPhase < 0.5;
              } else {
                // Fin de séquence R25 : extinction du losange et !, ouverture R17 au VERTICAL
                ix.phase = 'TRAM_ACTIVE';
                ix.r17 = 'VERTICAL';
                ix.r17Rev = 'VERTICAL';
                ix.openDurationSec = rollSignalOpenDurationSec();
                ix.phaseTimer = ix.openDurationSec;
                ix.tramActiveElapsed = 0;
                ix.sacDiamond = false;
                ix.sacExclamation = false;
                ix.sacExclamationActive = false;
                ix.r25SyncDelay = undefined;
                ix.r25PreExclTimer = undefined;
                ix.r25ExclTimer = undefined;
                ix.r25SafetyTimer = undefined;
                if (
                  (isCabA || cabBOnTrack2) &&
                  playerActiveDirDist > -2 &&
                  playerActiveDirDist < Math.max(120, ix.loopRangeM + 20) &&
                  engine.tram.controlMode === 'DRIVING'
                ) {
                  audioEngine.playSignalOpenChime();
                }
              }
            }
          }
        }

        switch (ix.phase) {
          case 'ROAD_GREEN':
          case 'ROAD_AMBER':
          case 'ALL_RED_CLEARANCE': {
            if (ix.kind === 'PEDESTRIAN_R25') {
              ix.r17 = 'HORIZONTAL';
              ix.tramActiveElapsed = 0;
              if (ix.phaseTimer <= 0) ix.phaseTimer = 14;
              break;
            }

            if (ix.kind === 'INTERSECTION' || ix.kind === 'STATION_EXIT') {
              ix.r17 = 'HORIZONTAL';
              ix.tramActiveElapsed = 0;

              if (ix.loopTriggered && (track1Demand || track2Demand)) {
                if (ix.diamondDuration == null || ix.diamondDuration <= 0) {
                  ix.diamondDuration =
                    ix.kind === 'STATION_EXIT'
                      ? computeStationExitWaitTimeSec()
                      : computeIntersectionWaitTimeSec(
                          ix.carGreenElapsed ?? 0,
                          engine.getMaxTramAdvanceSec(ix)
                        );
                  ix.diamondElapsed = 0;
                  if (!wasLoopTriggered) ix.sacBlinkPhase = 0;
                }

                ix.diamondElapsed = (ix.diamondElapsed ?? 0) + dt;
                const remainingWait = Math.max(0, ix.diamondDuration - ix.diamondElapsed);

                // Phase des feux voiture pilotée exactement par remainingWait (hors signal de sortie de station)
                if (ix.kind === 'INTERSECTION') {
                  const nextCarPhase = getCarPhaseFromRemainingWait(remainingWait);
                  if (ix.phase !== nextCarPhase) {
                    ix.phase = nextCarPhase;
                    if (nextCarPhase === 'ALL_RED_CLEARANCE') {
                      ix.sacBlinkPhase = 0;
                    }
                  }
                } else {
                  ix.phase = remainingWait <= 2.0 ? 'ALL_RED_CLEARANCE' : 'ROAD_GREEN';
                }
                ix.phaseTimer = Math.max(0.1, remainingWait);

                // Losange (◇) clignotant pendant tout waitTime, point d'exclamation (!) pendant les 3 dernières secondes
                ix.sacDiamond = true;
                const inLast3s = isPreOpenExclamationActive(remainingWait);
                if (inLast3s && !wasExclamationActive) {
                  ix.sacBlinkPhase = 0;
                }
                ix.sacExclamationActive = inLast3s;
                ix.sacExclamation = inLast3s && ix.sacBlinkPhase < 0.5;

                // Garde de sécurité T3a si un tram T3a occupe le croisement
                let t3aBusy = false;
                if (ix.isT3aCrossing) {
                  for (let ti = 0; ti < engine.t3aTrams.length; ti++) {
                    if (engine.t3aTrams[ti].inCrossingBox) {
                      t3aBusy = true;
                      break;
                    }
                  }
                }
                const barrierReadyForR17 = !ix.isLevelCrossing || (ix.barrierCloseFrac ?? 0) >= 0.9;

                if ((remainingWait <= 0 || (anyTramCrossingSignalOrBox && ix.kind !== 'STATION_EXIT')) && !t3aBusy && barrierReadyForR17) {
                  // Fin de waitTime : extinction immédiate ◇ et !, ouverture du R17 au VERTICAL
                  ix.phase = 'TRAM_ACTIVE';
                  ix.r17 = 'VERTICAL';
                  if (isRoadOrPed) ix.r17Rev = 'VERTICAL';
                  ix.openDurationSec = rollSignalOpenDurationSec();
                  ix.phaseTimer = ix.openDurationSec;
                  ix.tramActiveElapsed = 0;
                  ix.sacDiamond = false;
                  ix.sacDiamondRev = false;
                  ix.sacExclamation = false;
                  ix.sacExclamationActive = false;
                  ix.diamondDuration = undefined;
                  ix.diamondElapsed = undefined;
                  ix.timedOutAwaitingRedetect = false;
                  if (ix.kind === 'STATION_EXIT' && engine.exitSigTimedOutId === ix.id) {
                    engine.exitSigTimedOutId = null;
                  }
                  if (
                    (isCabA || cabBOnTrack2) &&
                    playerActiveDirDist > -2 &&
                    playerActiveDirDist < Math.max(120, ix.loopRangeM + 20) &&
                    engine.tram.controlMode === 'DRIVING'
                  ) {
                    audioEngine.playSignalOpenChime();
                  }
                }
              } else {
                if (ix.loopTriggered && (rawTrack1Demand || oppInApproach || cabBInOppApproach)) {
                  // Canton aval occupé : maintien du losange sans relancer la séquence
                  ix.r17 = 'HORIZONTAL';
                  ix.sacDiamond = true;
                  ix.sacExclamation = false;
                  ix.sacExclamationActive = false;
                } else {
                  // Plus aucune demande active dans la boucle -> retour à ROAD_GREEN
                  if (ix.phase !== 'ROAD_GREEN') {
                    ix.phase = 'ROAD_GREEN';
                    ix.phaseTimer = 14;
                  }
                  ix.sacDiamond = false;
                  ix.sacExclamation = false;
                  ix.sacExclamationActive = false;
                  ix.diamondDuration = undefined;
                  ix.diamondElapsed = undefined;
                }
              }
            } else {
              // Traversée piétonne standard legacy (PEDESTRIAN)
              ix.r17 = 'HORIZONTAL';
              ix.tramActiveElapsed = 0;
              if (ix.loopTriggered && (track1Demand || track2Demand)) {
                if (ix.diamondDuration == null || ix.diamondDuration <= 0) {
                  ix.diamondDuration = computeIntersectionWaitTimeSec(ix.carGreenElapsed ?? 0, 0);
                  ix.diamondElapsed = 0;
                  if (!wasLoopTriggered) ix.sacBlinkPhase = 0;
                }
                ix.diamondElapsed = (ix.diamondElapsed ?? 0) + dt;
                const rem = Math.max(0, ix.diamondDuration - ix.diamondElapsed);
                ix.sacDiamond = true;
                const inLast3s = isPreOpenExclamationActive(rem);
                if (inLast3s && !wasExclamationActive) ix.sacBlinkPhase = 0;
                ix.sacExclamationActive = inLast3s;
                ix.sacExclamation = inLast3s && ix.sacBlinkPhase < 0.5;
                ix.phase = getCarPhaseFromRemainingWait(rem);
                if (rem <= 0) {
                  ix.phase = 'TRAM_ACTIVE';
                  ix.r17 = 'VERTICAL';
                  ix.r17Rev = 'VERTICAL';
                  ix.openDurationSec = rollSignalOpenDurationSec();
                  ix.phaseTimer = ix.openDurationSec;
                  ix.tramActiveElapsed = 0;
                  ix.sacDiamond = false;
                  ix.sacExclamation = false;
                  ix.sacExclamationActive = false;
                  ix.diamondDuration = undefined;
                  ix.diamondElapsed = undefined;
                }
              } else {
                ix.phase = 'ROAD_GREEN';
                ix.sacDiamond = false;
                ix.sacExclamation = false;
                ix.sacExclamationActive = false;
                ix.diamondDuration = undefined;
                ix.diamondElapsed = undefined;
              }
            }

            if (ix.phaseTimer <= 0) {
              ix.phaseTimer = 14;
            }
            break;
          }

          case 'TRAM_ACTIVE':
          case 'TRAM_CLOSING': {
            ix.sacDiamond = false;
            // Tant que les portes du joueur se referment normalement (sans blocage) devant un STATION_EXIT,
            // maintenir le compteur pour laisser la fenêtre d'ouverture complète une fois verrouillé ;
            // si une porte est bloquée, le cycle continue normalement sans se réinitialiser.
            const holdExitOpenWhileClosing =
              ix.kind === 'STATION_EXIT' &&
              isCabA &&
              engine.exitSigArmedId === ix.id &&
              engine.tram.doorState === 'CLOSING' &&
              engine.tram.blockedDoorIndex === null;
            if (holdExitOpenWhileClosing) {
              ix.tramActiveElapsed = 0;
            } else {
              ix.tramActiveElapsed += dt;
            }
            if (engine.openSignalStrandedIxId === ix.id) {
              ix.tramActiveElapsed = Math.min(ix.tramActiveElapsed, 2.0);
            }

            // Passage de l'arrière du tramway : retour DIRECT à l'horizontale uniquement si aucun autre tramway n'est en approche active
            const tramRearCleared = engine.hasTramRearClearedCrossing(ix);
            const resetOnRearClear = shouldResetSignalOnRearClear({
              rearCleared: tramRearCleared,
              anyTramInBox: anyTramCrossingSignalOrBox,
              track1Demand,
              track2Demand,
              anyCloseMovingApproach,
              timedOutAwaitingRedetect: Boolean(ix.timedOutAwaitingRedetect),
            });
            if (resetOnRearClear) {
              ix.phase = 'ROAD_GREEN';
              ix.r17 = 'HORIZONTAL';
              ix.r17Rev = 'HORIZONTAL';
              if (ix.kind === 'PEDESTRIAN_R25') ix.r25Active = false;
              ix.carGreenElapsed = 0;
              ix.phaseTimer = 14.0;
              ix.minRoadGreenLeft = 7.0;
              ix.loopTriggered = false;
              ix.timedOutAwaitingRedetect = false;
              ix.sacDiamond = false;
              ix.sacExclamation = false;
              ix.sacExclamationActive = false;
              ix.diamondDuration = undefined;
              ix.diamondElapsed = undefined;
              ix.r25SyncDelay = undefined;
              ix.r25PreExclTimer = undefined;
              ix.r25ExclTimer = undefined;
              ix.r25SafetyTimer = undefined;
              if (ix.kind === 'STATION_EXIT' && engine.exitSigArmedId === ix.id) {
                engine.exitSigArmedId = null;
              }
              break;
            }
            if (tramRearCleared && !anyTramCrossingSignalOrBox) {
              // Un autre tramway est encore en approche : garder le signal ouvert avec une fenêtre propre
              const openDurHold =
                ix.openDurationSec &&
                ix.openDurationSec >= SIGNAL_OPEN_MIN_SEC &&
                ix.openDurationSec <= SIGNAL_OPEN_MAX_SEC
                  ? ix.openDurationSec
                  : (SIGNAL_OPEN_MIN_SEC + SIGNAL_OPEN_MAX_SEC) * 0.5;
              ix.tramActiveElapsed = Math.min(
                ix.tramActiveElapsed,
                Math.max(0, openDurHold - (SIGNAL_CLOSE_TOTAL_SEC + 0.2))
              );
              ix.phase = 'TRAM_ACTIVE';
              ix.r17 = blockOccupiedByAhead ? 'HORIZONTAL' : 'VERTICAL';
              if (isRoadOrPed) {
                ix.r17Rev = track2BlockOccupied ? 'HORIZONTAL' : 'VERTICAL';
              }
            }

            const openDur =
              ix.openDurationSec &&
              ix.openDurationSec >= SIGNAL_OPEN_MIN_SEC &&
              ix.openDurationSec <= SIGNAL_OPEN_MAX_SEC
                ? ix.openDurationSec
                : (SIGNAL_OPEN_MIN_SEC + SIGNAL_OPEN_MAX_SEC) * 0.5;

            // Si un tram est en train de franchir activement le carrefour, maintien ouvert sans fermer dessus
            if (
              (anyTramCrossingSignalOrBox || anyCloseMovingApproach) &&
              ix.tramActiveElapsed >= Math.max(0, openDur - (SIGNAL_CLOSE_TOTAL_SEC + 0.1)) &&
              ix.phase === 'TRAM_ACTIVE'
            ) {
              ix.tramActiveElapsed = Math.max(0, openDur - (SIGNAL_CLOSE_TOTAL_SEC + 0.1));
            }

            // Fermeture automatique : ! clignotant 4× (4 s) + disque (4 s) avant fermeture
            const closeStage = getAutoCloseStage(ix.tramActiveElapsed, openDur);

            if (closeStage.stage === 'OPEN') {
              ix.phase = 'TRAM_ACTIVE';
              ix.r17 = blockOccupiedByAhead && !playerInBox && !aheadInBox ? 'HORIZONTAL' : 'VERTICAL';
              if (isRoadOrPed) {
                ix.r17Rev = track2BlockOccupied && !oppInBox ? 'HORIZONTAL' : 'VERTICAL';
              }
              ix.sacExclamationActive = false;
              ix.sacExclamation = false;
            } else if (closeStage.stage === 'WARN_EXCL') {
              ix.phase = 'TRAM_ACTIVE';
              ix.r17 = blockOccupiedByAhead && !playerInBox && !aheadInBox ? 'HORIZONTAL' : 'VERTICAL';
              if (isRoadOrPed) {
                ix.r17Rev = track2BlockOccupied && !oppInBox ? 'HORIZONTAL' : 'VERTICAL';
              }
              if (!ix.sacExclamationActive) {
                ix.sacExclamationActive = true;
                ix.sacBlinkPhase = 0;
                if (
                  !wasExclamationActive &&
                  isCabA &&
                  dist > -2 &&
                  dist < 110 &&
                  engine.tram.controlMode === 'DRIVING'
                ) {
                  audioEngine.playSignalWarningTone();
                }
              }
              ix.sacExclamation = ix.sacBlinkPhase < 0.5;
            } else if (closeStage.stage === 'DISC') {
              if (ix.phase !== 'TRAM_CLOSING') {
                ix.phase = 'TRAM_CLOSING';
                ix.discTriggerDist = isCabA ? ix.s - engine.tram.s : engine.tram.s - ix.s;
                ix.discTriggerSpeedKmh = engine.tram.speedKmh;
              }
              ix.r17 = blockOccupiedByAhead && !playerInBox && !aheadInBox ? 'HORIZONTAL' : 'DISC';
              if (isRoadOrPed) {
                ix.r17Rev = track2BlockOccupied && !oppInBox ? 'HORIZONTAL' : 'DISC';
              }
              ix.sacExclamationActive = false;
              ix.sacExclamation = false;
              ix.phaseTimer = Math.max(0.05, openDur - ix.tramActiveElapsed);
            } else if (!anyTramCrossingSignalOrBox) {
              // Expiration des 10–12 s sans passage : fermeture complète à l'horizontale, redemande requise (gong 2x ou redétection)
              ix.phase = 'ROAD_GREEN';
              ix.r17 = 'HORIZONTAL';
              ix.r17Rev = 'HORIZONTAL';
              if (ix.kind === 'PEDESTRIAN_R25') ix.r25Active = false;
              ix.carGreenElapsed = 0;
              ix.phaseTimer = 14.0;
              ix.minRoadGreenLeft = 7.0;
              ix.loopTriggered = false;
              ix.timedOutAwaitingRedetect = true;
              ix.sacDiamond = false;
              ix.sacExclamation = false;
              ix.sacExclamationActive = false;
              ix.diamondDuration = undefined;
              ix.diamondElapsed = undefined;
              ix.r25SyncDelay = undefined;
              ix.r25PreExclTimer = undefined;
              ix.r25ExclTimer = undefined;
              ix.r25SafetyTimer = undefined;
              if (ix.kind === 'STATION_EXIT' && engine.exitSigArmedId === ix.id) {
                engine.exitSigArmedId = null;
                engine.exitSigElapsedSec = 0;
                engine.exitSigTimedOutId = ix.id;
                engine.exitSigTimeoutS = engine.tram.s;
                engine.pushToast(
                  `Signal de sortie refermé (${ix.name} · aucun départ) — gong 2× ou nouvelle demande requise.`,
                  'WARNING'
                );
              }
            }
            break;
          }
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
          // Même séquence unifiée SAC/R17 : ◇ -> ◇+! (3 s) -> VERTICAL -> ! (4 s) -> DISC (4 s) -> HORIZONTAL.
          const wasRevDiamondPrev = Boolean(ix.sacDiamondRev);
          const wasRevExclPrev = Boolean(ix.sacExclamationActiveRev);
          const cabBPassedEntryRev =
            cabBOnTrack2 &&
            engine.tram.s - ix.s < signalDist - 2.0 &&
            engine.tram.s - ix.s > -tailSpan;
          const revBlocked =
            hazardNearIx ||
            cabBPassedEntryRev ||
            (!bypassTrack2TermExitForShunt && !bypassTrack2OrigExitForDiag && track2BlockOccupied && !oppInBox);
          const revDemand = !bypassTrack2TermExitForShunt && !bypassTrack2OrigExitForDiag && (track2OppApproaching || cabBInOppApproach);
          if (!revDemand && !oppInBox) {
            ix.timedOutAwaitingRedetectRev = false;
          }
          const closeMovingRev =
            oppCloseMoving ||
            (cabBInOppApproach &&
              engine.tram.s - ix.s >= signalDist - 1 &&
              engine.tram.s - ix.s <= 52 &&
              (engine.tram.speedMs > 1.0 || engine.tram.s - ix.s <= 22));

          let sacDiamRevExit = false;
          let sacExclRevExit = false;
          let sacExclActRevExit = false;

          if (revBlocked) {
            ix.r17Rev = 'HORIZONTAL';
            ix.phaseRev = 'ROAD_GREEN';
            ix.preOpenRevTimer = 0;
            ix.diamondDurationRev = undefined;
            ix.diamondElapsedRev = undefined;
            ix.tramActiveRevElapsed = 0;
          } else if (ix.r17Rev === 'VERTICAL' || ix.r17Rev === 'DISC') {
            if (!revDemand && !oppInBox) {
              ix.r17Rev = 'HORIZONTAL';
              ix.phaseRev = 'ROAD_GREEN';
              ix.tramActiveRevElapsed = 0;
            } else {
              ix.tramActiveRevElapsed = (ix.tramActiveRevElapsed ?? 0) + dt;
              const openDurRev =
                ix.openDurationRevSec && ix.openDurationRevSec >= 12 && ix.openDurationRevSec <= 14
                  ? ix.openDurationRevSec
                  : 13.0;
              if ((oppInBox || closeMovingRev) && ix.tramActiveRevElapsed >= openDurRev - 8.1 && ix.r17Rev === 'VERTICAL') {
                ix.tramActiveRevElapsed = openDurRev - 8.1;
              }
              const closeStRev = getAutoCloseStage(ix.tramActiveRevElapsed, openDurRev);
              if (closeStRev.stage === 'OPEN') {
                ix.r17Rev = 'VERTICAL';
                ix.phaseRev = 'TRAM_ACTIVE';
              } else if (closeStRev.stage === 'WARN_EXCL') {
                ix.r17Rev = 'VERTICAL';
                ix.phaseRev = 'TRAM_ACTIVE';
                sacExclActRevExit = true;
                sacExclRevExit = ix.sacBlinkPhase < 0.5;
              } else if (closeStRev.stage === 'DISC') {
                ix.r17Rev = 'DISC';
                ix.phaseRev = 'TRAM_CLOSING';
              } else if (!oppInBox) {
                ix.r17Rev = 'HORIZONTAL';
                ix.phaseRev = 'ROAD_GREEN';
                ix.tramActiveRevElapsed = 0;
                ix.timedOutAwaitingRedetectRev = true;
              }
            }
          } else if (revDemand && !ix.timedOutAwaitingRedetectRev) {
            if (oppInBox) {
              ix.r17Rev = 'VERTICAL';
              ix.phaseRev = 'TRAM_ACTIVE';
              ix.openDurationRevSec = rollSignalOpenDurationSec();
              ix.tramActiveRevElapsed = 0;
              ix.diamondDurationRev = undefined;
              ix.diamondElapsedRev = undefined;
            } else {
              if (ix.diamondDurationRev == null || ix.diamondDurationRev <= 0) {
                ix.diamondDurationRev = computeStationEntryWaitTimeSec();
                ix.diamondElapsedRev = 0;
                if (!wasRevDiamondPrev && !ix.sacDiamond && !ix.sacExclamationActive) {
                  ix.sacBlinkPhase = 0;
                }
              }
              ix.diamondElapsedRev = (ix.diamondElapsedRev ?? 0) + dt;
              const remRev = Math.max(0, ix.diamondDurationRev - ix.diamondElapsedRev);
              sacDiamRevExit = true;
              const inLast3sRev = isPreOpenExclamationActive(remRev);
              if (inLast3sRev && !wasRevExclPrev && !ix.sacExclamationActive) {
                ix.sacBlinkPhase = 0;
              }
              sacExclActRevExit = inLast3sRev;
              sacExclRevExit = inLast3sRev && ix.sacBlinkPhase < 0.5;
              ix.preOpenRevTimer = remRev;
              if (remRev <= 0) {
                ix.r17Rev = 'VERTICAL';
                ix.phaseRev = 'TRAM_ACTIVE';
                ix.openDurationRevSec = rollSignalOpenDurationSec();
                ix.tramActiveRevElapsed = 0;
                ix.diamondDurationRev = undefined;
                ix.diamondElapsedRev = undefined;
                sacDiamRevExit = false;
                sacExclRevExit = false;
                sacExclActRevExit = false;
                ix.preOpenRevTimer = 0;
              }
            }
          } else {
            ix.r17Rev = 'HORIZONTAL';
            ix.phaseRev = 'ROAD_GREEN';
            ix.preOpenRevTimer = 0;
            ix.diamondDurationRev = undefined;
            ix.diamondElapsedRev = undefined;
          }
          ix.sacDiamondRev = sacDiamRevExit;
          ix.sacExclamationRev = sacExclRevExit;
          ix.sacExclamationActiveRev = sacExclActRevExit;
        }
      }

      // Contrôle exact au droit du mât R17 (Voie 1 Cab A, ou Voie 2 Cab B)
      // Passage toléré sans arrêt d'urgence si le signal affiche ! sur le point de s'ouvrir (ALL_RED_CLEARANCE)
      const isAboutToOpen1 =
        ix.phase === 'ALL_RED_CLEARANCE' ||
        ((ix.sacExclamation || ix.sacExclamationActive) && ix.phase !== 'TRAM_CLOSING');
      const allowTrack1Check =
        !bypassTrack1ForDivertedPlayer &&
        (isRoadOrPed || (!engine.tram.onDepartureTrack && Math.abs(cabPos.cabAX) < 1.8));
      const justCrossedSignal =
        isCabA &&
        allowTrack1Check &&
        !ix.violationLogged &&
        prevDist >= signalDist - 0.8 &&
        dist < signalDist - 0.8 &&
        dist > -(ix.widthM + 8);
      if (justCrossedSignal) {
        if (ix.r17 === 'VERTICAL') {
          ix.violationLogged = true;
        } else if (ix.r17 === 'DISC') {
          ix.violationLogged = true;
          const trigDist = ix.discTriggerDist ?? 0;
          const trigSpd = ix.discTriggerSpeedKmh ?? engine.tram.speedKmh;
          // Tolérance réglementaire : aucune pénalité si le disque est franchi à <= 25 m ou > 25 km/h (distance d'arrêt d'urgence)
          const withinDiscTolerance = trigDist <= 25 || trigSpd > 25;
          if (!withinDiscTolerance) {
            engine.telemetry.r17Infractions += 1;
            engine.pushToast(
              `Franchissement disque R17 (${ix.name}) hors tolérance d'arrêt — infraction consignée.`,
              'WARNING'
            );
          }
        } else if (ix.r17 === 'HORIZONTAL' && isAboutToOpen1) {
          ix.violationLogged = true;
          ix.phase = 'TRAM_ACTIVE';
          ix.r17 = 'VERTICAL';
          if (isRoadOrPed) ix.r17Rev = 'VERTICAL';
          ix.openDurationSec = rollSignalOpenDurationSec();
          ix.phaseTimer = ix.openDurationSec;
          ix.tramActiveElapsed = 0;
          ix.preOpenTimer = 0;
          ix.sacDiamond = false;
          ix.sacExclamation = false;
          ix.sacExclamationActive = false;
        } else if (ix.r17 === 'HORIZONTAL' && engine.pccOverrideSignalId === ix.id) {
          ix.violationLogged = true;
          const maxKmh = engine.pccOverrideSignalMaxKmh ?? 20;
          if (engine.tram.speedKmh > maxKmh + 1) {
            engine.telemetry.r17Infractions += 1;
            engine.pushToast(
              `Franchissement à vue dépassé (${ix.name}) : ${Math.round(engine.tram.speedKmh)} km/h (max ${maxKmh} km/h).`,
              'WARNING'
            );
          } else {
            engine.pushToast(
              `Signal en panne franchi à vue à ${Math.round(engine.tram.speedKmh)} km/h (max ${maxKmh} km/h).`,
              'INFO'
            );
          }
          engine.pccOverrideSignalId = null;
          engine.pccOverrideSignalMaxKmh = null;
        } else if (ix.r17 === 'HORIZONTAL' && (ix.faultTimer ?? 0) > 0 && engine.pccOverrideSignalId !== ix.id) {
          ix.violationLogged = true;
          const dispFault = resolveR17DisplayAspect(ix.r17, ix.faultTimer, ix.faultMode);
          const check = evaluateR17FaultPassageRule({
            displayAspect: dispFault,
            speedKmh: engine.tram.speedKmh,
            hazardsOn: Boolean(engine.tram.hazardsOn),
            madeFullStop: Boolean(ix.faultFullStopMade),
          });
          if (!check.compliant) {
            engine.telemetry.r17Infractions += 1;
            engine.pushToast(
              `Franchissement dégradé non conforme (${ix.name}) : ${check.reason}.`,
              'WARNING'
            );
          } else {
            engine.pushToast(
              dispFault === 'DARK'
                ? `Signal éteint franchi conformément (${ix.name}) : arrêt + feux de détresse + ≤ 10 km/h.`
                : `Disque clignotant franchi conformément (${ix.name}) : feux de détresse + ≤ 10 km/h.`,
              'INFO'
            );
          }
        } else if (
          ix.r17 === 'HORIZONTAL' &&
          engine.pccOverrideSignalId !== ix.id &&
          engine.tram.speedKmh > 3
        ) {
          ix.violationLogged = true;
          engine.telemetry.r17Infractions += 1;
          engine.pushToast(`Franchissement feu R17 fermé (${ix.name}) — infraction consignée.`, 'WARNING');
        }
      }

      if (
        cabBOnTrack2 &&
        !bypassTrack2TermExitForShunt &&
        !bypassTrack2OrigExitForDiag &&
        engine.tram.speedKmh > 3
      ) {
        const revDist = engine.tram.s - ix.s;
        const prevRevDist = engine.prevTramS - ix.s;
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
          ix.openDurationSec = rollSignalOpenDurationSec();
          ix.openDurationRevSec = ix.openDurationSec;
          ix.phaseTimer = ix.openDurationSec;
          ix.tramActiveElapsed = 0;
          ix.tramActiveRevElapsed = 0;
          ix.preOpenRevTimer = 0;
          ix.sacDiamond = false;
          ix.sacDiamondRev = false;
          ix.sacExclamation = false;
          ix.sacExclamationRev = false;
          ix.sacExclamationActive = false;
        } else if (justCrossedRev && ix.r17Rev === 'HORIZONTAL' && engine.pccOverrideSignalId === ix.id) {
          ix.violationLogged = true;
          const maxKmh = engine.pccOverrideSignalMaxKmh ?? 20;
          if (engine.tram.speedKmh > maxKmh + 1) {
            engine.telemetry.r17Infractions += 1;
            engine.pushToast(
              `Franchissement à vue dépassé voie 2 (${ix.name}) : ${Math.round(engine.tram.speedKmh)} km/h (max ${maxKmh} km/h).`,
              'WARNING'
            );
          } else {
            engine.pushToast(
              `Signal voie 2 en panne franchi à vue à ${Math.round(engine.tram.speedKmh)} km/h (max ${maxKmh} km/h).`,
              'INFO'
            );
          }
          engine.pccOverrideSignalId = null;
          engine.pccOverrideSignalMaxKmh = null;
        } else if (justCrossedRev && ix.r17Rev === 'DISC') {
          ix.violationLogged = true;
          const trigDist = ix.discTriggerDist ?? 0;
          const trigSpd = ix.discTriggerSpeedKmh ?? engine.tram.speedKmh;
          const withinDiscTolerance = trigDist <= 25 || trigSpd > 25;
          if (!withinDiscTolerance) {
            engine.telemetry.r17Infractions += 1;
            engine.pushToast(
              `Franchissement disque R17 voie 2 (${ix.name}) hors tolérance d'arrêt — infraction consignée.`,
              'WARNING'
            );
          }
        } else if (justCrossedRev && ix.r17Rev === 'HORIZONTAL' && (ix.faultTimer ?? 0) > 0 && engine.pccOverrideSignalId !== ix.id) {
          ix.violationLogged = true;
          const dispFault = resolveR17DisplayAspect(ix.r17Rev, ix.faultTimer, ix.faultMode);
          const check = evaluateR17FaultPassageRule({
            displayAspect: dispFault,
            speedKmh: engine.tram.speedKmh,
            hazardsOn: Boolean(engine.tram.hazardsOn),
            madeFullStop: Boolean(ix.faultFullStopMade),
          });
          if (!check.compliant) {
            engine.telemetry.r17Infractions += 1;
            engine.pushToast(
              `Franchissement dégradé voie 2 non conforme (${ix.name}) : ${check.reason}.`,
              'WARNING'
            );
          } else {
            engine.pushToast(
              dispFault === 'DARK'
                ? `Signal éteint voie 2 franchi conformément (${ix.name}).`
                : `Disque clignotant voie 2 franchi conformément (${ix.name}).`,
              'INFO'
            );
          }
        } else if (justCrossedRev && ix.r17Rev === 'HORIZONTAL' && engine.pccOverrideSignalId !== ix.id) {
          ix.violationLogged = true;
          engine.telemetry.r17Infractions += 1;
          engine.pushToast(`Franchissement feu R17 voie 2 fermé (${ix.name}) — infraction consignée.`, 'WARNING');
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
        if (pnBellActive && engine.pnBellCooldown <= 0 && Math.abs(ix.s - camS) < 195) {
          engine.pnBellCooldown = 0.88;
          const bellAudio = engine.getPointSpatialAudio(ix.s, 0, 185);
          if (bellAudio.gain > 0.03) {
            audioEngine.playLevelCrossingBell(bellAudio.gain, bellAudio.pan);
          }
        }
      }

      // Tout le monde vit sur l'ensemble de la ligne (trafic routier maintenu jusqu'à x24 pour des files réalistes)
      if (engine.sandbox.timeScale < CROSSING_TRAFFIC_CONFIG.fastTimeScaleCutoff) {
        if (ix.kind === 'INTERSECTION' && !ix.isT3aCrossing) {
          const isNearVehUpdate =
            Math.abs(ix.s - camS) <= 320 ||
            aheadInApproach ||
            oppInApproach ||
            anyTramCrossingSignalOrBox;
          if (isNearVehUpdate) {
            engine.updateIntersectionVehicles(ix, dt);
          } else if (farVehDt > 0) {
            engine.updateIntersectionVehicles(ix, farVehDt);
          }
        } else if (ix.kind === 'PEDESTRIAN' || ix.kind === 'PEDESTRIAN_R25') {
          if (!ix.r25Active && ix.phase === 'ROAD_GREEN') {
            ix.pedestriansOffset = (ix.pedestriansOffset + dt * 1.35) % 10;
          }
        }
      } else if (
        ix.kind === 'INTERSECTION' &&
        !ix.isT3aCrossing &&
        ix.vehicles.some((v) => Boolean(v.strandedOnRails))
      ) {
        engine.updateIntersectionVehicles(ix, dt);
      }
    }
    if (engine.pnBellCooldown > 0) {
      engine.pnBellCooldown = Math.max(0, engine.pnBellCooldown - dt);
    }
  }

export function updateIntersectionVehiclesImpl(engine: TramSimulationEngine, ix: IntersectionState, dt: number) {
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
      const tramLenVeh = engine.getTramLengthM();
      const outerLaneR = getRoundaboutLaneRadius(rbRadius, 0);
      const halfSpanS = outerLaneR + 6.5;

      let tramNearRing = false;
      const pd = engine.tram.activeCab === 'A' ? ix.s - engine.tram.s : engine.tram.s - ix.s;
      const approachAheadM = roadIsGreen ? halfSpanS : 56;
      if (pd < approachAheadM && pd > -(tramLenVeh + halfSpanS)) {
        tramNearRing = true;
      }
      if (!tramNearRing) {
        for (let ai = 0; ai < engine.aheadTrams.length; ai++) {
          const a = engine.aheadTrams[ai];
          const ad = ix.s - a.s;
          if (ad < (roadIsGreen ? halfSpanS : 62) && ad > -(TRAM_LENGTH_M + halfSpanS)) {
            tramNearRing = true;
            break;
          }
        }
      }
      if (!tramNearRing) {
        for (let oi = 0; oi < engine.oppositeTrams.length; oi++) {
          const o = engine.oppositeTrams[oi];
          const od = o.s - ix.s;
          if (od < (roadIsGreen ? halfSpanS : 62) && od > -(TRAM_LENGTH_M + halfSpanS)) {
            tramNearRing = true;
            break;
          }
        }
      }

      ix.spawnCooldown -= dt;
      if (ix.spawnCooldown <= 0 && ix.vehicles.length < CROSSING_TRAFFIC_CONFIG.maxVehiclesRoundabout) {
        ix.spawnCooldown =
          CROSSING_TRAFFIC_CONFIG.spawnCooldownRoundaboutBaseSec +
          Math.random() * CROSSING_TRAFFIC_CONFIG.spawnCooldownRoundaboutJitterSec;
        const armSide: 1 | -1 = Math.random() > 0.5 ? 1 : -1;
        const laneIdx: 0 | 1 = Math.random() > 0.42 ? 0 : 1;
        const laneR = getRoundaboutLaneRadius(rbRadius, laneIdx);
        evaluateRoundaboutRampPoint(
          rbRadius,
          armSide,
          'APPROACH',
          laneR,
          0,
          engine.roundaboutScratchSample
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
            id: `veh-rb-${engine.vehicleSeq++}`,
            lane: armSide === 1 ? 1 : 0,
            lateralPos: engine.roundaboutScratchSample.x,
            roundaboutPhase: 'APPROACH',
            roundaboutArmSide: armSide,
            roundaboutArmS: engine.roundaboutScratchSample.sOff,
            roundaboutArmProgress: 0,
            roundaboutLaneIdx: laneIdx,
            roundaboutRingRadiusM: laneR,
            roundaboutRingDistM: 0,
            roundaboutAngleRad: armSide === 1 ? ROUNDABOUT_JOIN_ALPHA : Math.PI + ROUNDABOUT_JOIN_ALPHA,
            roundaboutHeadingRad: engine.roundaboutScratchSample.headingRad,
            speedMs: 8.6,
            maxSpeedMs: type === 'BUS' ? 8.2 : 10.2,
            lengthM: type === 'BUS' ? 9.0 : type === 'VAN' ? 5.0 : 4.2,
            color: CAR_COLORS[engine.vehicleSeq % CAR_COLORS.length],
            type,
            braking: false,
            honkedAt: false,
          });
        }
      }

      const sample = engine.roundaboutScratchSample;
      for (let i = ix.vehicles.length - 1; i >= 0; i--) {
        const veh = ix.vehicles[i];
        if (veh.crashed) {
          veh.speedMs = 0;
          veh.braking = true;
          continue;
        }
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
        if (!veh.forceClearRails) {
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
        } else if (xPos > 11.5 || xPos < -15.0 || Math.abs(sinA) <= 0.35) {
          veh.forceClearRails = false;
        }

        if (shouldStop) {
          veh.braking = true;
          veh.speedMs = Math.max(0, veh.speedMs - (veh.honkedAt ? 10.5 : 8.0) * dt);
        } else {
          veh.braking = false;
          veh.speedMs = Math.min(
            veh.maxSpeedMs,
            veh.speedMs + (insideRailsBox || veh.forceClearRails ? 7.0 : 3.3) * dt
          );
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

    // Amorçage initial de véhicules en approche pour que les carrefours soient immédiatement vivants
    if (ix.vehicles.length === 0) {
      const types: RoadVehicle['type'][] = ['SEDAN', 'SEDAN', 'SUV', 'VAN', 'BUS'];
      for (let sIdx = 0; sIdx < CROSSING_TRAFFIC_CONFIG.initialSeedCarsRegular; sIdx++) {
        const lane: 0 | 1 = sIdx % 2 === 0 ? 0 : 1;
        const slot = Math.floor(sIdx / 2);
        const startX =
          lane === 0
            ? -(18 + slot * 16 + Math.random() * 6)
            : 18 + slot * 16 + Math.random() * 6;
        const type = types[Math.floor(Math.random() * types.length)];
        ix.vehicles.push({
          id: `veh-${engine.vehicleSeq++}`,
          lane,
          lateralPos: startX,
          speedMs: roadIsGreen ? (type === 'BUS' ? 6.5 : 8.2) : 0,
          maxSpeedMs:
            type === 'BUS'
              ? CROSSING_TRAFFIC_CONFIG.cruiseBusMs
              : CROSSING_TRAFFIC_CONFIG.cruiseSedanMs,
          lengthM: type === 'BUS' ? 9.5 : type === 'VAN' ? 5.2 : 4.3,
          color: CAR_COLORS[engine.vehicleSeq % CAR_COLORS.length],
          type,
          braking: !roadIsGreen,
          honkedAt: false,
        });
      }
    }

    // Génération dense et continue de voitures/bus qui restent longtemps et forment de vraies files aux feux
    ix.spawnCooldown -= dt;
    if (ix.spawnCooldown <= 0 && ix.vehicles.length < CROSSING_TRAFFIC_CONFIG.maxVehiclesRegular) {
      ix.spawnCooldown =
        CROSSING_TRAFFIC_CONFIG.spawnCooldownRegularBaseSec +
        Math.random() * CROSSING_TRAFFIC_CONFIG.spawnCooldownRegularJitterSec;
      const lane: 0 | 1 = Math.random() > 0.5 ? 0 : 1;
      const spawnX =
        lane === 0 ? -CROSSING_TRAFFIC_CONFIG.spawnLateralM : CROSSING_TRAFFIC_CONFIG.spawnLateralM;
      const blocked = ix.vehicles.some(
        (v) => v.lane === lane && Math.abs(v.lateralPos - spawnX) < CROSSING_TRAFFIC_CONFIG.spawnClearanceM
      );
      if (!blocked) {
        const types: RoadVehicle['type'][] = ['SEDAN', 'SEDAN', 'SUV', 'VAN', 'BUS'];
        const type = types[Math.floor(Math.random() * types.length)];
        ix.vehicles.push({
          id: `veh-${engine.vehicleSeq++}`,
          lane,
          lateralPos: spawnX,
          speedMs: type === 'BUS' ? 7.8 : 9.4,
          maxSpeedMs:
            type === 'BUS'
              ? CROSSING_TRAFFIC_CONFIG.cruiseBusMs
              : CROSSING_TRAFFIC_CONFIG.cruiseSedanMs,
          lengthM: type === 'BUS' ? 9.5 : type === 'VAN' ? 5.2 : 4.3,
          color: CAR_COLORS[engine.vehicleSeq % CAR_COLORS.length],
          type,
          braking: false,
          honkedAt: false,
        });
      }
    }

    for (let i = ix.vehicles.length - 1; i >= 0; i--) {
      const veh = ix.vehicles[i];
      if (veh.crashed) {
        veh.speedMs = 0;
        veh.braking = true;
        continue;
      }
      const dir = veh.lane === 0 ? 1 : -1;

      // Véhicule immobilisé sur les rails malgré le signal R17 ouvert -> accélère et dégage uniquement après klaxon (H/G)
      if (veh.strandedOnRails) {
        if (!veh.honkedAt) {
          const creep =
            engine.openSignalStrandedIxId === ix.id && engine.openSignalStrandedHonks === 1;
          veh.braking = !creep;
          veh.speedMs = creep ? 2.4 : 0;
        } else {
          veh.braking = false;
          veh.speedMs = Math.min(veh.maxSpeedMs, veh.speedMs + 6.8 * dt);
        }
        veh.lateralPos += dir * veh.speedMs * dt;
        if (Math.abs(veh.lateralPos) > 5.5) {
          veh.strandedOnRails = false;
          if (engine.openSignalStrandedIxId === ix.id) {
            engine.openSignalStrandedIxId = null;
            engine.openSignalStrandedHonks = 0;
            engine.telemetry.incidentsResolved += 1;
            engine.pushToast(`Le véhicule a accéléré et libéré les rails (${ix.name}).`, 'INFO');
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

      // Check red/amber light or closing barrier before stop line (longue détection pour les files denses)
      if (
        shouldCrossingCarWaitAtRed({
          roadIsGreen,
          roadIsAmber,
          distToStopLineM: distToStopLine,
          speedMs: veh.speedMs,
          isLevelCrossing: Boolean(ix.isLevelCrossing),
          honkedAt: veh.honkedAt,
        })
      ) {
        shouldStop = true;
      }

      // Ne s'arrêter pour un tram pendant ROAD_GREEN que si une rame occupe physiquement la traversée ;
      // lorsque le feu voiture est fermé/orange, retenir dès qu'une rame approche ou traverse.
      const halfBoxClear = ix.widthM * 0.5 + 3.0;
      const tramLenVeh = engine.getTramLengthM();
      let tramNearBox = false;
      if (roadIsGreen) {
        const pd =
          engine.tram.activeCab === 'A' ? ix.s - engine.tram.s : engine.tram.s - ix.s;
        if (pd < halfBoxClear && pd > -(tramLenVeh + halfBoxClear)) {
          tramNearBox = true;
        }
        if (!tramNearBox) {
          for (let ai = 0; ai < engine.aheadTrams.length; ai++) {
            const ad = ix.s - engine.aheadTrams[ai].s;
            if (ad < halfBoxClear && ad > -(TRAM_LENGTH_M + halfBoxClear)) {
              tramNearBox = true;
              break;
            }
          }
        }
        if (!tramNearBox) {
          for (let oi = 0; oi < engine.oppositeTrams.length; oi++) {
            const od = engine.oppositeTrams[oi].s - ix.s;
            if (od < halfBoxClear && od > -(TRAM_LENGTH_M + halfBoxClear)) {
              tramNearBox = true;
              break;
            }
          }
        }
      } else {
        const pd =
          engine.tram.activeCab === 'A' ? ix.s - engine.tram.s : engine.tram.s - ix.s;
        if (pd < (ix.isLevelCrossing ? 150 : 42) && pd > -(tramLenVeh + 8)) {
          tramNearBox = true;
        }
        if (!tramNearBox) {
          for (let ai = 0; ai < engine.aheadTrams.length; ai++) {
            const a = engine.aheadTrams[ai];
            const ad = ix.s - a.s;
            if (ad <= 52 && ad >= -14 && (a.speedMs > 0.4 || ad <= 22)) {
              tramNearBox = true;
              break;
            }
          }
        }
        if (!tramNearBox) {
          for (let oi = 0; oi < engine.oppositeTrams.length; oi++) {
            const o = engine.oppositeTrams[oi];
            const od = o.s - ix.s;
            if (od <= 52 && od >= -14 && (o.speedMs > 0.4 || od <= 22)) {
              tramNearBox = true;
              break;
            }
          }
        }
      }

      const insideRailsBox = Math.abs(veh.lateralPos) < (ix.isLevelCrossing ? 3.5 : 7.2);
      if (veh.forceClearRails) {
        shouldStop = false;
        if (Math.abs(veh.lateralPos) > 12.0) {
          veh.forceClearRails = false;
        }
      } else {
        if (insideRailsBox) {
          // Véhicule engagé dans le gabarit des voies : accélère franchement pour libérer les voies sans bloquer les trams !
          shouldStop = false;
        } else if (tramNearBox && distToStopLine > -0.5 && distToStopLine < (ix.isLevelCrossing ? 34 : 22)) {
          shouldStop = true;
        }

        // Check car ahead in same lane (file serrée et réaliste derrière les feux rouges)
        for (let j = 0; j < ix.vehicles.length; j++) {
          if (i === j) continue;
          const other = ix.vehicles[j];
          if (other.lane !== veh.lane) continue;
          const gap = (other.lateralPos - veh.lateralPos) * dir - (other.lengthM + veh.lengthM) * 0.5;
          if (gap > 0 && gap < CROSSING_TRAFFIC_CONFIG.queueGapM && !insideRailsBox) {
            shouldStop = true;
            break;
          }
        }
      }

      if (shouldStop) {
        veh.braking = true;
        const decel = veh.honkedAt ? 11.5 : 8.2;
        veh.speedMs = Math.max(0, veh.speedMs - decel * dt);
      } else {
        veh.braking = false;
        veh.speedMs = Math.min(
          veh.maxSpeedMs,
          veh.speedMs + (insideRailsBox || veh.forceClearRails ? 7.2 : 3.2) * dt
        );
      }

      veh.lateralPos += dir * veh.speedMs * dt;

      if (Math.abs(veh.lateralPos) > CROSSING_TRAFFIC_CONFIG.despawnLateralM) {
        ix.vehicles.splice(i, 1);
      }
    }
  }

export function updateTerminusSwitchImpl(engine: TramSimulationEngine, _dt: number) {
    const sw = engine.terminusSwitch;
    if (!sw) return;

    sw.occupiedTimer = 0;
    const distSw = sw.s - engine.tram.s;
    const terminusSt = engine.getActiveTerminusStation();
    const activeTermS = engine.getActiveTerminusS();
    const delaySec = terminusSt
      ? Math.round(engine.telemetry.simTimeSec - terminusSt.scheduledArrivalSec)
      : 0;

    const hasPersonalTpA =
      engine.tram.activeCab === 'A' &&
      Boolean(engine.playerShortTurnStationId && terminusSt.id === engine.playerShortTurnStationId);
    const hasGlobalTp = engine.pccRegulation.mode === 'PROVISIONAL_TERMINUS';
    const playerApproaching =
      engine.tram.activeCab === 'A' && distSw > -20 && distSw < 220;

    if (!(engine.tram.activeCab === 'A' && distSw > -20 && distSw < 260)) {
      engine.terminusApproachRolled = false;
      engine.terminusSwitchNotified = false;
    }

    let aheadApproaching: AheadTram | undefined;
    for (const a of engine.aheadTrams) {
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
      engine.terminusApproachRolled = true;
      if (engine.playerLockedToOrlyDepot && engine.direction === 'SOUTHBOUND' && !engine.isSingleTrack) {
        sw.directToDeparture = false;
      } else if (engine.tram.onDepartureTrack && engine.tram.s >= sw.switchStartS) {
        sw.directToDeparture = true;
      } else if (hasPersonalTpA || hasGlobalTp) {
        sw.directToDeparture = true;
      } else {
        const estArrSec =
          engine.telemetry.simTimeSec +
          Math.max(0, (activeTermS - engine.tram.s) / Math.max(4, engine.tram.speedMs || 7));
        sw.directToDeparture = engine.shouldUseTerminusFastDiagonal(
          'TRACK2_FROM_TERMINUS',
          activeTermS,
          estArrSec,
          'PLAYER',
          engine.playerRoutedToOrlyDepot || engine.playerLockedToOrlyDepot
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
    const cabPos = engine.getCabWorldPositions();

    const bladesBusy =
      engine.aheadTrams.some(
        (a) =>
          (a.turnaroundPhase ?? 'NONE') !== 'TO_DEPOT' &&
          a.s > sw.s + 1 &&
          a.s - TRAM_LENGTH_M < sw.switchEndS - 1
      ) ||
      (!playerApproaching &&
        engine.tram.s > sw.s + 1 &&
        Math.min(cabPos.cabAS, cabPos.cabBS) < sw.switchEndS - 1 &&
        engine.tram.terminusPhase !== 'TO_DEPOT');

    const straightPlatBusy =
      !wantDiag &&
      (engine.aheadTrams.some(
        (a) =>
          a.id !== approachExcludeId &&
          !a.useDiagonalTurnout &&
          (a.turnaroundPhase ?? 'NONE') !== 'TO_DEPOT' &&
          a.s >= activeTermS - 46 &&
          a.s - TRAM_LENGTH_M < activeTermS + 2
      ) ||
        (!playerApproaching &&
          !engine.tram.onDepartureTrack &&
          engine.tram.terminusPhase !== 'TO_DEPOT' &&
          Math.abs(cabPos.cabAX) < 1.8 &&
          cabPos.cabAS >= activeTermS - 46 &&
          cabPos.cabBS < activeTermS + 2));

    const diagTargetBusy =
      wantDiag && !engine.isTrack2TerminusDepartureClear(activeTermS, approachExcludeId);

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
      (!engine.terminusSwitchNotified || prevAspect !== sw.aspect)
    ) {
      engine.terminusSwitchNotified = true;
      if (sw.aspect === 'ORANGE_DIAGONAL' || (prevAspect !== sw.aspect && sw.aspect === 'RED_HORIZONTAL')) {
        const swAudio = engine.getPointSpatialAudio(sw.s, 0, 75);
        if (swAudio.gain > 0.03) audioEngine.playSwitchMotorThrow(swAudio.gain, swAudio.pan);
      }
      if (sw.aspect === 'RED_HORIZONTAL') {
        engine.pushToast("Aiguillage terminus occupé — arrêt devant la barre rouge.", 'WARNING');
      } else if (sw.aspect === 'ORANGE_DIAGONAL') {
        engine.pushToast(
          'Signal aiguillage ORANGE : déviation 30m avant quai vers voie de départ.',
          'INFO'
        );
      } else {
        engine.pushToast('Signal aiguillage VERT : voie libre tout droit vers quai d’arrivée.', 'INFO');
      }
    }

    if (
      engine.tram.activeCab === 'A' &&
      !sw.violationLogged &&
      sw.aspect === 'RED_HORIZONTAL' &&
      distSw < -1.5 &&
      distSw > -12 &&
      engine.tram.speedKmh > 3
    ) {
      sw.violationLogged = true;
      engine.telemetry.r17Infractions += 1;
      engine.pushToast(`Franchissement aiguille terminus fermée (${sw.name}) — infraction consignée.`, 'WARNING');
    }
  }

export function updateOriginSwitchImpl(engine: TramSimulationEngine, _dt: number) {
    const sw = engine.originSwitch;
    if (!sw) return;

    sw.occupiedTimer = 0;

    const personalTpSt = engine.playerShortTurnStationId
      ? (engine.stationById.get(engine.playerShortTurnStationId) ?? null)
      : null;
    const isPlayerTpActive =
      engine.tram.activeCab === 'B' &&
      personalTpSt !== null &&
      personalTpSt.order > 1 &&
      Math.abs(sw.switchEndS - (personalTpSt.s + 24)) < 10;
    const anchorS = isPlayerTpActive && personalTpSt ? personalTpSt.s : 0;

    const distPlayerB = engine.tram.activeCab === 'B' ? engine.tram.s - sw.s : 9999;
    const playerApproachingOrigin =
      engine.tram.activeCab === 'B' && distPlayerB > -20 && distPlayerB < 220;
    if (!isPlayerTpActive && !(engine.tram.activeCab === 'B' && distPlayerB > -20 && distPlayerB < 260)) {
      engine.originApproachRolled = false;
      engine.originSwitchNotified = false;
    }

    let oppApproaching: OppositeTram | undefined;
    for (const o of engine.oppositeTrams) {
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

    const cabPos = engine.getCabWorldPositions();
    let wantDiag = Boolean(oppApproaching?.useDiagonalTurnout) && !oppApproaching?.retiringToOrlyDepot;
    if (playerApproachingOrigin) {
      engine.originApproachRolled = true;
      if (engine.playerLockedToOrlyDepot && engine.direction === 'NORTHBOUND' && !engine.isSingleTrack && anchorS === 0) {
        sw.directToDeparture = false;
      } else if (engine.tram.onDepartureTrack && engine.tram.s <= anchorS + 54) {
        sw.directToDeparture = true;
      } else if (isPlayerTpActive) {
        sw.directToDeparture = true;
      } else {
        const estArrSec =
          engine.telemetry.simTimeSec +
          Math.max(0, (engine.tram.s + 45) / Math.max(4, engine.tram.speedMs || 7));
        sw.directToDeparture = engine.shouldUseTerminusFastDiagonal(
          'TRACK1_FROM_ORIGIN',
          0,
          estArrSec,
          'PLAYER',
          engine.playerRoutedToOrlyDepot || engine.playerLockedToOrlyDepot
        );
      }
      wantDiag = sw.directToDeparture;
    } else {
      sw.directToDeparture = wantDiag;
    }

    const approachExcludeId = playerApproachingOrigin ? 'PLAYER' : oppApproaching?.id;
    const bladesBusy =
      engine.oppositeTrams.some(
        (o) =>
          (o.turnaroundPhase ?? 'NONE') !== 'TO_DEPOT' &&
          o.s <= sw.s - 1 &&
          o.s + TRAM_LENGTH_M >= sw.switchEndS + 1
      ) ||
      (!playerApproachingOrigin &&
        engine.tram.s < sw.s - 1 &&
        Math.max(cabPos.cabAS, cabPos.cabBS) >= sw.switchEndS + 1 &&
        engine.tram.terminusPhase !== 'TO_DEPOT');

    const straightPlatBusy =
      !wantDiag &&
      (engine.oppositeTrams.some(
        (o) =>
          o.id !== approachExcludeId &&
          (o.turnaroundPhase ?? 'NONE') !== 'TO_DEPOT' &&
          !o.useDiagonalTurnout &&
          o.s <= anchorS + 2 &&
          o.s + TRAM_LENGTH_M >= anchorS - 47
      ) ||
        (!playerApproachingOrigin &&
          !engine.tram.onDepartureTrack &&
          engine.tram.terminusPhase !== 'TO_DEPOT' &&
          cabPos.cabBX < -1.8 &&
          Math.min(cabPos.cabAS, cabPos.cabBS) <= anchorS + 2 &&
          Math.max(cabPos.cabAS, cabPos.cabBS) >= anchorS - 47));

    const prevAspect = sw.aspect;
    const diagBusy =
      wantDiag &&
      (isPlayerTpActive
        ? !engine.isTrack1ProvisionalTurnClear(anchorS, 'PLAYER')
        : !engine.isTrack1OriginDepartureClear(approachExcludeId));

    if (sw.occupiedTimer > 0 || bladesBusy || straightPlatBusy || diagBusy) {
      sw.aspect = 'RED_HORIZONTAL';
    } else {
      sw.aspect = wantDiag ? 'ORANGE_DIAGONAL' : 'GREEN_VERTICAL';
    }

    if (
      playerApproachingOrigin &&
      distPlayerB > 0 &&
      distPlayerB < 180 &&
      (!engine.originSwitchNotified || prevAspect !== sw.aspect)
    ) {
      engine.originSwitchNotified = true;
      if (sw.aspect === 'ORANGE_DIAGONAL' || (prevAspect !== sw.aspect && sw.aspect === 'RED_HORIZONTAL')) {
        const swAudio = engine.getPointSpatialAudio(sw.s, 0, 75);
        if (swAudio.gain > 0.03) audioEngine.playSwitchMotorThrow(swAudio.gain, swAudio.pan);
      }
      if (sw.aspect === 'RED_HORIZONTAL') {
        engine.pushToast('Aiguillage origine occupé — arrêt devant la barre rouge.', 'WARNING');
      } else if (sw.aspect === 'ORANGE_DIAGONAL') {
        engine.pushToast(
          'Signal aiguillage ORANGE : déviation directe vers voie de départ origine.',
          'INFO'
        );
      } else {
        engine.pushToast('Signal aiguillage VERT : arrivée directe puis tiroir origine.', 'INFO');
      }
    }

    if (
      engine.tram.activeCab === 'B' &&
      !sw.violationLogged &&
      sw.aspect === 'RED_HORIZONTAL' &&
      distPlayerB < -1.5 &&
      distPlayerB > -12 &&
      engine.tram.speedKmh > 3
    ) {
      sw.violationLogged = true;
      engine.telemetry.r17Infractions += 1;
      engine.pushToast(`Franchissement aiguille origine fermée (${sw.name}) — infraction consignée.`, 'WARNING');
    }
  }

export function updateOrlyDepotSignalImpl(engine: TramSimulationEngine) {
    if (!engine.orlyDepotSignal || engine.isSingleTrack) return;
    if (engine.direction === 'SOUTHBOUND') {
      const orlyS = engine.routeLengthM;
      const wantsDepot =
        engine.pccRegulation.provisionalTerminusS === null &&
        (engine.playerRoutedToOrlyDepot ||
          engine.tram.terminusPhase === 'TO_DEPOT' ||
          engine.aheadTrams.some(
            (a) =>
              a.retiringToOrlyDepot &&
              (a.turnaroundPhase === 'SHUNT_TO_TIROIR' ||
                a.turnaroundPhase === 'IN_TIROIR' ||
                a.turnaroundPhase === 'TO_DEPOT' ||
                a.s >= orlyS - 20)
          ));
      const depotThroatBusy =
        engine.aheadTrams.some(
          (a) =>
            a.turnaroundPhase === 'TO_DEPOT' &&
            a.s > orlyS + 158 &&
            a.s - TRAM_LENGTH_M < orlyS + 230
        ) ||
        engine.oppositeTrams.some(
          (o) =>
            o.turnaroundPhase === 'FROM_DEPOT' &&
            o.s > orlyS + 160 &&
            o.s <= orlyS + 235
        );
      engine.orlyDepotSignal.routedToDepot = wantsDepot;
      engine.orlyDepotSignal.aspect =
        wantsDepot && depotThroatBusy
          ? 'CLOSED'
          : wantsDepot
            ? 'TO_DEPOT'
            : 'TO_LINE';
    } else {
      const wantsDepot =
        engine.playerRoutedToOrlyDepot ||
        engine.tram.terminusPhase === 'TO_DEPOT' ||
        engine.oppositeTrams.some(
          (o) =>
            o.retiringToOrlyDepot &&
            (o.turnaroundPhase === 'SHUNT_TO_TIROIR' ||
              o.turnaroundPhase === 'IN_TIROIR' ||
              o.turnaroundPhase === 'TO_DEPOT' ||
              o.s <= 20)
        );
      const depotThroatBusy =
        engine.oppositeTrams.some(
          (o) =>
            o.turnaroundPhase === 'TO_DEPOT' &&
            o.s < -210 &&
            o.s + TRAM_LENGTH_M > -285
        ) ||
        engine.aheadTrams.some(
          (a) =>
            a.turnaroundPhase === 'FROM_DEPOT' &&
            a.s < -215 &&
            a.s >= -285
        );
      engine.orlyDepotSignal.routedToDepot = wantsDepot;
      engine.orlyDepotSignal.aspect =
        wantsDepot && depotThroatBusy
          ? 'CLOSED'
          : wantsDepot
            ? 'TO_DEPOT'
            : 'TO_LINE';
    }
  }

export function updateT3aCrossingImpl(engine: TramSimulationEngine, dt: number) {
    const ix = engine.intersections.find((i) => i.isT3aCrossing);
    if (!ix) {
      engine.t3aSignalAspect = 'VERTICAL';
      return;
    }
    engine.t3aCrossingS = ix.s;
    const viewS = engine.tram.controlMode === 'WALKING' ? engine.walk.s : engine.tram.s;
    if (Math.abs(viewS - ix.s) > 260) {
      engine.t3aSignalAspect = 'VERTICAL';
      return;
    }

    const T3A_LEN = 32;
    const cabPos = engine.getCabWorldPositions();
    const boxPad = ix.widthM * 0.5 + 4;
    const t9OccupiesBox =
      (cabPos.cabAS > ix.s - boxPad && cabPos.cabBS < ix.s + boxPad) ||
      engine.aheadTrams.some((a) => a.s > ix.s - boxPad && a.s - TRAM_LENGTH_M < ix.s + boxPad) ||
      engine.oppositeTrams.some((o) => o.s + TRAM_LENGTH_M > ix.s - boxPad && o.s < ix.s + boxPad);

    const t3aOpen =
      !t9OccupiesBox && (ix.phase === 'ROAD_GREEN' || engine.isTrafficInterruptedAt(ix.s));
    engine.t3aSignalAspect = t3aOpen ? 'VERTICAL' : 'HORIZONTAL';

    if (engine.lastT3aLogAspect !== engine.t3aSignalAspect) {
      const prevAspect = engine.lastT3aLogAspect;
      engine.lastT3aLogAspect = engine.t3aSignalAspect;
      if (prevAspect !== null && engine.t3aTrams.some((t) => Math.abs(t.x) < 42)) {
        engine.logPccDecision(
          'T3A',
          engine.t3aSignalAspect === 'HORIZONTAL'
            ? 'Enclenchement T3a fermé (priorité T9)'
            : 'Libération croisement T3a Bd Masséna',
          engine.t3aSignalAspect === 'HORIZONTAL'
            ? 'Signal R17 T3a fermé — passage sécurisé T9 sans conflit.'
            : 'T3a autorisé à franchir Porte de Choisy · Bd Masséna.'
        );
      }
    }

    engine.t3aSpawnCooldownSec -= dt;
    if (engine.t3aSpawnCooldownSec <= 0 && engine.t3aTrams.length < 3) {
      const t9HeadwaySec = Math.max(60, engine.getEffectiveHeadwayPhysicalSec());
      engine.t3aSpawnCooldownSec = t9HeadwaySec;
      const dir: 1 | -1 = Math.random() > 0.5 ? 1 : -1;
      const spawnX = dir === 1 ? -64 : 60;
      const clearSameDir = !engine.t3aTrams.some(
        (t) => t.dir === dir && Math.abs(t.x - spawnX) < 46
      );
      if (clearSameDir) {
        engine.t3aTrams.push({
          id: `t3a-${engine.t3aSeq++}`,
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

    for (let i = engine.t3aTrams.length - 1; i >= 0; i--) {
      const t = engine.t3aTrams[i];
      const maxSpeedMs = 8.4; // ~30 km/h sur carrefour Bd Masséna
      const stopLineX = t.dir === 1 ? -7.6 : 4.3;
      const beforeStopLine = t.dir === 1 ? t.x <= stopLineX + 0.6 : t.x >= stopLineX - 0.6;
      const leaderGap = engine.t3aTrams.reduce((minG, other) => {
        if (other.id === t.id || other.dir !== t.dir) return minG;
        const gap = t.dir === 1 ? other.x - T3A_LEN - t.x : t.x - (other.x + T3A_LEN);
        return gap > -2 && gap < minG ? gap : minG;
      }, 999);

      let targetStopDist = leaderGap < 42 ? Math.max(0, leaderGap - 8) : 999;
      if (engine.t3aSignalAspect === 'HORIZONTAL' && beforeStopLine) {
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
        engine.t3aTrams.splice(i, 1);
      }
    }
  }
