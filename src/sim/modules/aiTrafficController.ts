/**
 * Rôle : Gère la circulation, les arrêts, les portes et les retours en terminus des rames IA (sens aller et retour) ainsi que le trafic routier parallèle.
 * Lit : engine (tram, stations, intersections, pccRegulation, météo), constants, t9LineData, lineRegistry, signalStateMachine, doorBlockingModel, passengerManager, trafficManager, weatherManager.
 * Modifie : engine.aheadTrams, engine.oppositeTrams, engine.parallelCars, engine.stations (flux voyageurs IA), et le journal/événements audio.
 * Ne doit pas : Dessiner sur un canvas, manipuler le DOM/React ou modifier directement la physique de la rame du joueur.
 */
import type { TramSimulationEngine } from '../tramEngine';
import {
  computeAiContinuousBoardStep,
  computeAiFullBoardDwellSec,
  evaluateAiDoorCloseBlock,
} from '../aiBoardingModel';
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
import {
  PARALLEL_TRAFFIC_CONFIG,
  getParallelTrafficDensity,
  shouldParallelCarWaitAtIntersection,
} from '../roadTrafficConfig';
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

function formatAiConnSpeech(connections?: string[]): string {
  if (!connections || connections.length === 0) return '';
  return ` Correspondance : ${connections.join(', ')}.`;
}

function emitAiTramVoiceAnnouncement(
  engine: TramSimulationEngine,
  tramId: string,
  frontS: number,
  rearS: number,
  centerX: number,
  doorsOpen: boolean,
  text: string,
  forceRepeat = false
) {
  if (engine.sandbox.timeScale > 4) return;
  const insideThisTram = engine.walk.insideTram && engine.walk.ridingTramId === tramId;
  if (!insideThisTram) {
    if (engine.tram.controlMode !== 'WALKING' || engine.walk.insideTram || !doorsOpen) return;
    const minS = Math.min(frontS, rearS);
    const maxS = Math.max(frontS, rearS);
    const clampedS = Math.max(minS, Math.min(maxS, engine.walk.s));
    if (Math.hypot(clampedS - engine.walk.s, centerX - engine.walk.x) > 28) return;
  }
  audioEngine.speakAnnouncement(text, true, forceRepeat, 1.0, {
    kind: 'SALOON_PIS',
    tramId,
    worldS: (frontS + rearS) * 0.5,
    worldX: centerX,
    maxDistM: 28,
  });
}

function stepAiOpenBoarding(
  engine: TramSimulationEngine,
  tramId: string,
  isOpp: boolean,
  currentPax: number,
  maxPax: number,
  station: RouteStation | null | undefined,
  dt: number
): number {
  if (!station || dt <= 0 || currentPax >= maxPax) return currentPax;
  const avail = isOpp ? (station.oppositePlatformPassengers ?? 0) : station.platformPassengers;
  if (avail <= 0) return currentPax;
  const acc = (engine.aiBoardingAccumMap.get(tramId) ?? 0) + dt;
  if (acc < 0.08) {
    engine.aiBoardingAccumMap.set(tramId, acc);
    return currentPax;
  }
  const step = computeAiContinuousBoardStep({
    currentPassengers: currentPax,
    maxPassengers: maxPax,
    availablePlatformPassengers: avail,
    dt: acc,
    ratePerSec: 11.5,
  });
  engine.aiBoardingAccumMap.set(tramId, 0);
  if (step.boarded > 0) {
    if (isOpp) {
      station.oppositePlatformPassengers = step.nextPlatformPassengers;
    } else {
      station.platformPassengers = step.nextPlatformPassengers;
      engine.refreshStationDynamicMeta(station);
    }
  }
  return step.nextPassengerCount;
}

function tryAiDoorCloseBlock(
  engine: TramSimulationEngine,
  tramId: string,
  tramLabel: string,
  frontS: number,
  rearS: number,
  centerX: number,
  currentPax: number,
  maxPax: number,
  station: RouteStation | null | undefined,
  isOpp: boolean
): { blocked: boolean; reopenDelaySec: number; reason: string | null } {
  const platAvail = station
    ? isOpp
      ? (station.oppositePlatformPassengers ?? 0)
      : station.platformPassengers
    : 0;
  const openSec = engine.aiDoorOpenElapsedMap.get(tramId) ?? 12;
  const reopenCount = engine.aiDoorReopenCountMap.get(tramId) ?? 0;
  const outcome = evaluateAiDoorCloseBlock({
    passengerCount: currentPax,
    maxPassengers: maxPax,
    platformPassengers: platAvail,
    doorOpenDurationSec: openSec,
    reopenCountAtStop: reopenCount,
    crowdLevel: station?.crowdLevel ?? (platAvail >= 25 ? 'HIGH' : platAvail >= 12 ? 'MEDIUM' : 'LOW'),
    autoIncidentsEnabled: engine.sandbox.autoIncidentsEnabled,
    incidentFrequency: engine.sandbox.incidentFrequency ?? 'NORMAL',
    closingWarningAnnounced: true,
  });
  if (!outcome.shouldBlock) {
    return { blocked: false, reopenDelaySec: 0, reason: null };
  }
  engine.aiDoorReopenCountMap.set(tramId, reopenCount + 1);
  if (engine.sandbox.timeScale <= 20) {
    const sa = engine.getTramSpatialAudio(frontS, rearS, centerX, 75);
    if (sa.gain > 0.04) audioEngine.playDoorBlockedBeep(sa.gain, engine.sandbox.timeScale, sa.pan);
  }
  const reason =
    outcome.blockedDoorsCount > 1
      ? `Portes bloquées (${outcome.blockedDoorsCount}, ${Math.round(outcome.probability * 100)}%)`
      : `Porte bloquée (${Math.round(outcome.probability * 100)}%) : réouverture`;
  engine.notifyBotIncidentDecision(
    tramLabel,
    isOpp ? rearS : frontS,
    'Blocage porte IA',
    reason
  );
  return { blocked: true, reopenDelaySec: outcome.reopenDelaySec, reason };
}

export function updateAntiBugWatchdogImpl(engine: TramSimulationEngine, dt: number) {
    engine.antiBugCheckAccumSec += dt;
    if (engine.antiBugCheckAccumSec < 1.0) return;
    const elapsed = engine.antiBugCheckAccumSec;
    engine.antiBugCheckAccumSec = 0;

    if (engine.pccRegulation.mode === 'TRAFFIC_INTERRUPTED') return;

    const resetAiInPlace = (ai: AheadTram | OppositeTram, label: string) => {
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
      ai.antiBugStuckSec = 0;
      ai.alightBeforeBoardPending = false;
      ai.lastServedStationId = null;
      engine.sielCache.clear();
      engine.logPccDecision(
        'RECOVERY',
        `Anti-bug · Réinit. auto ${label}`,
        `Rame bloquée sans cause apparente pendant 8 min jeu : IA réinitialisée sur place.`
      );
    };

    const isBlockedBySignalAhead = (s: number, isAhead: boolean): boolean => {
      for (let i = 0; i < engine.intersections.length; i++) {
        const ix = engine.intersections[i];
        const dist = isAhead ? ix.s - s : s - ix.s;
        if (dist < -1.0 || dist > 26) continue;
        if ((ix.faultTimer ?? 0) > 0) return true;
        const aspect = isAhead ? ix.r17 : (ix.r17Rev ?? ix.r17);
        if (aspect === 'HORIZONTAL') return true;
      }
      return false;
    };

    const isBlockedByTramAhead = (
      s: number,
      x: number,
      selfId: string,
      isAhead: boolean
    ): boolean => {
      const playerRearGap = isAhead
        ? engine.tram.s - s
        : s - engine.tram.s;
      if (playerRearGap > 0 && playerRearGap < 68 && Math.abs(engine.tram.lateralX - x) < 2.2) {
        return true;
      }
      for (let i = 0; i < engine.aheadTrams.length; i++) {
        const o = engine.aheadTrams[i];
        if (o.id === selfId) continue;
        const gap = isAhead ? o.s - s : s - o.s;
        if (gap > 0 && gap < 68 && Math.abs((o.lateralX ?? 0) - x) < 2.2) return true;
      }
      for (let i = 0; i < engine.oppositeTrams.length; i++) {
        const o = engine.oppositeTrams[i];
        if (o.id === selfId) continue;
        const gap = isAhead ? o.s - s : s - o.s;
        if (gap > 0 && gap < 68 && Math.abs((o.lateralX ?? -3.6) - x) < 2.2) return true;
      }
      return false;
    };

    for (let i = 0; i < engine.aheadTrams.length; i++) {
      const a = engine.aheadTrams[i];
      if (
        a.speedMs >= 0.15 ||
        a.doorState !== 'CLOSED' ||
        (a.turnaroundPhase ?? 'NONE') !== 'NONE' ||
        a.damaged ||
        (a.delayTimer ?? 0) > 0 ||
        (a.plannedHoldSec ?? 0) > 0 ||
        a.inInterruptedZone ||
        engine.isTrafficInterruptedAt(a.s)
      ) {
        a.antiBugStuckSec = 0;
        continue;
      }
      if (
        isBlockedBySignalAhead(a.s, true) ||
        isBlockedByTramAhead(a.s, a.lateralX ?? 0, a.id, true)
      ) {
        a.antiBugStuckSec = 0;
        continue;
      }
      const nextStuck = (a.antiBugStuckSec ?? 0) + elapsed;
      if (nextStuck >= 480) {
        resetAiInPlace(a, a.id);
      } else {
        a.antiBugStuckSec = nextStuck;
      }
    }

    for (let i = 0; i < engine.oppositeTrams.length; i++) {
      const o = engine.oppositeTrams[i];
      if (
        o.speedMs >= 0.15 ||
        o.doorState !== 'CLOSED' ||
        (o.turnaroundPhase ?? 'NONE') !== 'NONE' ||
        o.damaged ||
        (o.delayTimer ?? 0) > 0 ||
        (o.plannedHoldSec ?? 0) > 0 ||
        o.inInterruptedZone ||
        engine.isTrafficInterruptedAt(o.s)
      ) {
        o.antiBugStuckSec = 0;
        continue;
      }
      if (
        isBlockedBySignalAhead(o.s, false) ||
        isBlockedByTramAhead(o.s, o.lateralX ?? -3.6, o.id, false)
      ) {
        o.antiBugStuckSec = 0;
        continue;
      }
      const nextStuck = (o.antiBugStuckSec ?? 0) + elapsed;
      if (nextStuck >= 480) {
        resetAiInPlace(o, o.id);
      } else {
        o.antiBugStuckSec = nextStuck;
      }
    }
  }

export function initParallelTrafficImpl(engine: TramSimulationEngine, _playerStartS: number) {
    engine.parallelCars = [];
    const density = getParallelTrafficDensity(engine.realismLevel);
    const span = Math.max(1200, engine.routeLengthM - 160);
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
      engine.parallelCars.push({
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

export function updateParallelTrafficImpl(engine: TramSimulationEngine, dt: number) {
    const cars = engine.parallelCars;
    const camS = engine.tram.controlMode === 'WALKING' ? engine.walk.s : engine.tram.s;
    engine.farParallelDtAccum += dt;
    const stepFar = engine.farParallelDtAccum >= 0.25;
    const farDt = stepFar ? engine.farParallelDtAccum : 0;
    if (stepFar) engine.farParallelDtAccum = 0;

    for (let i = 0; i < cars.length; i++) {
      const car = cars[i];
      const isFar = Math.abs(car.s - camS) > 360;
      if (isFar && !stepFar) continue;
      const effDt = isFar ? farDt : dt;

      let stopForIx = false;
      for (const ix of engine.intersections) {
        const d = (ix.s - car.s) * car.dir;
        if (
          shouldParallelCarWaitAtIntersection({
            ixKind: ix.kind,
            ixPhase: ix.phase,
            forwardDistM: d,
            isRoundabout: Boolean(ix.isRoundabout),
            roundaboutRadiusM: ix.roundaboutRadiusM,
          })
        ) {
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

      const cruiseSpd =
        car.type === 'BUS_RATP'
          ? PARALLEL_TRAFFIC_CONFIG.cruiseBusMs
          : car.type === 'VAN'
            ? PARALLEL_TRAFFIC_CONFIG.cruiseVanMs
            : PARALLEL_TRAFFIC_CONFIG.cruiseSedanMs;
      let targetSpd = stopForIx ? 0 : cruiseSpd;
      if (minLeadGap < PARALLEL_TRAFFIC_CONFIG.leadStopGapM) {
        targetSpd = 0;
      } else if (minLeadGap < PARALLEL_TRAFFIC_CONFIG.leadSlowGapM && leadCarSpeed !== null) {
        targetSpd = Math.min(targetSpd, Math.max(0, leadCarSpeed * 0.92));
      }

      car.braking = targetSpd < car.speedMs - 0.8 || (targetSpd === 0 && car.speedMs < 0.6);
      const accelRate = targetSpd < car.speedMs ? 4.4 : 2.3;
      car.speedMs += (targetSpd - car.speedMs) * Math.min(1, effDt * accelRate);
      if ((stopForIx || minLeadGap < PARALLEL_TRAFFIC_CONFIG.leadStopGapM) && car.speedMs < 0.25) {
        car.speedMs = 0;
      }
      car.s += car.dir * car.speedMs * effDt;

      if (car.s > engine.routeLengthM - 80) {
        car.s = 35;
      } else if (car.s < 35) {
        car.s = engine.routeLengthM - 80;
      }
    }
  }

export function initOppositeTramsImpl(engine: TramSimulationEngine, playerStartS: number) {
    const destLabel = engine.getCanonicalReverseDest();
    const headwaySec = engine.getEffectiveHeadwayPhysicalSec();
    const origDep = engine.stations[0]?.scheduledDepartureSec ?? 0;
    const termArr = engine.stations[engine.stations.length - 1]?.scheduledArrivalSec ?? 2400;
    const totalRunSec = Math.max(1200, termArr - origDep);
    engine.oppositeTrams = [];

    if (engine.isSingleTrack || engine.isFirstMorningDepotStart()) {
      return;
    }

    // Espacement temporel exact par 1×headway (décalé d'un demi-intervalle du sens Voie 1) sur toute la ligne
    for (let k = 0; k < 22; k++) {
      const elapsedSec = (k + 0.5) * headwaySec;
      if (elapsedSec > totalRunSec - 35) break;
      const track1RelTime = termArr - elapsedSec;
      const s = engine.getLinePositionForRelTime(track1RelTime);
      if (s === null || s < 90 || s > engine.routeLengthM - 135) continue;
      if (engine.oppositeTrams.some((o) => Math.abs(o.s - s) < 120)) continue;
      const progressFrac = Math.max(0, Math.min(1, (engine.routeLengthM - s) / engine.routeLengthM));
      engine.oppositeTrams.push({
        id: `opp-${engine.aiSeq++}`,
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
        lateralX: getOppositeTrackCenterOffsetAt(engine.stations, s),
        tailLateralX: getOppositeTrackCenterOffsetAt(engine.stations, s + TRAM_LENGTH_M),
        passengerCount: Math.min(265, Math.round(45 + progressFrac * 165 + (k % 3) * 12)),
        maxPassengers: 300,
        scheduleLeadSec: elapsedSec,
        scheduleDelaySec: 0,
      });
    }

    // Une rame prête au quai de départ Voie 2 au terminus aval pour assurer le tout premier créneau
    const termPlatS = engine.routeLengthM - TRAM_LENGTH_M;
    if (
      playerStartS < engine.routeLengthM - 140 &&
      !engine.oppositeTrams.some((o) => o.s >= termPlatS - 85)
    ) {
      const firstDep2 = Math.max(25, Math.round(headwaySec * 0.5));
      engine.oppositeTrams.push({
        id: `opp-${engine.aiSeq++}`,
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
        turnoutTargetS: engine.routeLengthM,
        lateralX: -3.6,
        tailLateralX: -3.6,
        passengerCount: 28,
        maxPassengers: 300,
        scheduleLeadSec: 0,
        scheduleDelaySec: 0,
      });
      engine.lastTrack2DepartSimSec = firstDep2 - headwaySec;
      engine.nextTrack2SlotSimSec = firstDep2 + headwaySec;
    } else {
      engine.lastTrack2DepartSimSec = -Math.round(headwaySec * 0.5);
      engine.nextTrack2SlotSimSec = Math.round(headwaySec * 0.5);
    }
  }

export function notifyBotIncidentDecisionImpl(engine: TramSimulationEngine, tramLabel: string, sPos: number, incidentTitle: string, choiceLabel: string) {
    if (Math.abs(sPos - engine.tram.s) > 360 || engine.aiIncidentCooldownSec > 0) return;
    engine.aiIncidentCooldownSec = 26;
    const msg = `PCC ${engine.lineId} · ${tramLabel} (${incidentTitle}) : choix IA → ${choiceLabel}`;
    engine.pccMessage = {
      id: engine.bannerSeq++,
      text: msg,
      expiresAt: engine.telemetry.simTimeSec + 7.0,
    };
    engine.pushToast(msg, 'INFO');
  }

export function rollBotStationIncidentImpl(engine: TramSimulationEngine, tramLabel: string, sPos: number, stationName: string, paxCount: number, platformPax: number, boarded: number, isHub: boolean) : {
    delayTimer: number;
    delayedReason: string | null;
    aiIncidentChoice: string | null;
    aiCautionSpeedKmh: number | null;
    aiCautionTimer: number;
  } {
    if (!engine.sandbox.autoIncidentsEnabled || (engine.sandbox.incidentFrequency ?? 'NORMAL') === 'OFF') {
      return {
        delayTimer: 0,
        delayedReason: null,
        aiIncidentChoice: null,
        aiCautionSpeedKmh: null,
        aiCautionTimer: 0,
      };
    }

    const incScale =
      engine.sandbox.incidentFrequency === 'HIGH'
        ? 1.9
        : engine.sandbox.incidentFrequency === 'LOW'
          ? 0.42
          : 1.0;
    // Les blocages de portes IA sont désormais évalués au moment exact de la fermeture
    // via evaluateAiDoorCloseBlock (avec durée réelle, foule restante et ÷2 après réouverture).
    const doorChance = 0;
    const roll = Math.random();
    const rareChance = (isHub && paxCount > 45 ? 0.004 : paxCount > 45 ? 0.0015 : 0) * incScale;
    if (roll < doorChance + rareChance) {
      if (Math.random() < 0.55) {
        // Malaise voyageur à bord : l'IA choisit secours à quai ou poursuite sous vigilance
        const waitSamu = Math.random() < 0.58;
        if (waitSamu) {
          const choiceLabel = 'Secours SAMU / Secouriste à quai';
          engine.notifyBotIncidentDecision(tramLabel, sPos, `Malaise à ${stationName}`, choiceLabel);
          return {
            delayTimer: 11 + Math.random() * 5,
            delayedReason: `Malaise voyageur (${stationName}) : prise en charge à quai`,
            aiIncidentChoice: choiceLabel,
            aiCautionSpeedKmh: null,
            aiCautionTimer: 0,
          };
        }
        const choiceLabel = 'Poursuite régulée sous vigilance (40 km/h)';
        engine.notifyBotIncidentDecision(tramLabel, sPos, `Malaise à ${stationName}`, choiceLabel);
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
        engine.notifyBotIncidentDecision(tramLabel, sPos, `Bagage oublié (${stationName})`, choiceLabel);
        return {
          delayTimer: 8 + Math.random() * 4,
          delayedReason: `Bagage oublié (${stationName}) : levée de doute à quai`,
          aiIncidentChoice: choiceLabel,
          aiCautionSpeedKmh: null,
          aiCautionTimer: 0,
        };
      }
      const choiceLabel = 'Appel salle & surveillance caméra (40 km/h)';
      engine.notifyBotIncidentDecision(tramLabel, sPos, `Bagage oublié (${stationName})`, choiceLabel);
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

export function resolveBotBlockedSituationImpl(engine: TramSimulationEngine, tramLabel: string, sPos: number, blockingIx: IntersectionState | null, blockingScene: VisibleIncidentScene | null) : {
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
        engine.notifyBotIncidentDecision(tramLabel, sPos, blockingScene.label, choice);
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
      engine.notifyBotIncidentDecision(tramLabel, sPos, blockingScene.label, choice);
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

    if (engine.openSignalStrandedIxId === blockingIx.id) {
      let honkedAny = false;
      for (const v of blockingIx.vehicles) {
        if (v.strandedOnRails) {
          v.honkedAt = true;
          honkedAny = true;
        }
      }
      if (!honkedAny) {
        engine.openSignalStrandedIxId = null;
        engine.openSignalStrandedHonks = 0;
      } else {
        const hAudio = engine.getPointSpatialAudio(blockingIx.s, 0, 140);
        if (hAudio.gain > 0.03) audioEngine.playHorn(hAudio.gain, hAudio.pan);
      }
      const choice = 'Klaxon prolongé — dégagement véhicule';
      engine.notifyBotIncidentDecision(tramLabel, sPos, `Voie engagée (${blockingIx.name})`, choice);
      return {
        delayTimerDelta: 0,
        aiIncidentChoice: choice,
        clearedWait: true,
      };
    }

    if (engine.blockingCarIxId === blockingIx.id) {
      engine.blockingCarTimer = Math.min(engine.blockingCarTimer, 0.8);
      const gAudio = engine.getPointSpatialAudio(blockingIx.s, 0, 110);
      if (gAudio.gain > 0.03) audioEngine.playGong(gAudio.gain, gAudio.pan);
      const choice = 'Gong préventif + appel PCC';
      engine.notifyBotIncidentDecision(tramLabel, sPos, `Gabarit engagé (${blockingIx.name})`, choice);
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
        engine.notifyBotIncidentDecision(tramLabel, sPos, `Signal HS (${blockingIx.name})`, choice);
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
      engine.notifyBotIncidentDecision(tramLabel, sPos, `Signal HS (${blockingIx.name})`, choice);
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

export function updateOppositeTramsImpl(engine: TramSimulationEngine, dt: number) {
    if (engine.isSingleTrack) {
      engine.oppositeTrams = [];
      return;
    }
    const isTrafficSuspendedGlobal = engine.pccRegulation.mode === 'TRAFFIC_INTERRUPTED';
    const isLineDisrupted =
      engine.pccRegulation.mode === 'DISRUPTED_ANNOUNCED' ||
      engine.pccRegulation.mode === 'PROVISIONAL_TERMINUS';
    const cabPos = engine.getCabWorldPositions();
    const origStation = engine.stations[0];
    const track1DestLabel = engine.getCanonicalForwardDest();
    const track2DestLabel = engine.getCanonicalReverseDest();
    const convertedToAheadIds = new Set<string>();
    const newlyConvertedAhead: AheadTram[] = [];

    const provTermS = engine.pccRegulation.provisionalTerminusS;
    let activeZoneNeedsOppReturn = false;
    if (provTermS !== null) {
      const activeTargetFleet = Math.max(
        4,
        Math.round(engine.getTargetTotalFleetCount() * (provTermS / Math.max(1, engine.routeLengthM)))
      );
      const activeNonInterrupted =
        (engine.tram.s <= provTermS + 25 ? 1 : 0) +
        engine.aheadTrams.filter(
          (a) => !a.inInterruptedZone && !a.retiringToOrlyDepot && (a.turnaroundPhase ?? 'NONE') !== 'TO_DEPOT'
        ).length +
        engine.oppositeTrams.filter(
          (o) => !o.inInterruptedZone && !o.retiringToOrlyDepot && (o.turnaroundPhase ?? 'NONE') !== 'TO_DEPOT'
        ).length;
      const activeTrack2Count = engine.oppositeTrams.filter(
        (o) => !o.inInterruptedZone && (o.turnaroundPhase ?? 'NONE') === 'NONE' && o.s <= provTermS + 2
      ).length;
      activeZoneNeedsOppReturn =
        activeNonInterrupted < activeTargetFleet ||
        activeTrack2Count < Math.max(2, Math.ceil(activeTargetFleet * 0.45));
    }

    for (let idx = 0; idx < engine.oppositeTrams.length; idx++) {
      const opp = engine.oppositeTrams[idx];
      const prevS = opp.s;
      const tramLabel = `Rame V2 #${opp.id.replace('opp-', '')}`;

      // Souffle Doppler & onde aérodynamique cabine au croisement d'une rame opposée (en poste de conduite)
      const relDistS = Math.abs(opp.s - engine.tram.s);
      if (engine.tram.controlMode === 'DRIVING') {
        if (relDistS < 12 && !engine.passedOppWhooshIds.has(opp.id)) {
          const combinedKmh = opp.speedMs * 3.6 + engine.tram.speedKmh;
          if (combinedKmh > 24 && Math.abs((opp.lateralX ?? -3.6) - engine.tram.lateralX) > 1.5) {
            engine.passedOppWhooshIds.add(opp.id);
            const oppLateral = opp.lateralX ?? -3.6;
            const pushSign = oppLateral < engine.tram.lateralX ? 1 : -1;
            const cabPan = Math.max(
              -0.9,
              Math.min(0.9, (oppLateral < engine.tram.lateralX ? -0.78 : 0.78) * (engine.tram.activeCab === 'B' ? -1 : 1))
            );
            audioEngine.playPassingTramWhoosh(combinedKmh, 1.0, cabPan);
            engine.oppPassShakeTimer = 0.55;
            engine.oppPassRollImpulse = pushSign * Math.min(0.014, (combinedKmh / 100) * 0.012);
            engine.rollVel += pushSign * 0.042;
          }
        } else if (relDistS > 65 && engine.passedOppWhooshIds.has(opp.id)) {
          engine.passedOppWhooshIds.delete(opp.id);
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
      const oppHwSec = engine.getEffectiveHeadwayPhysicalSec();
      const lastCalcOpp = engine.schedDelayCalcAtSec.get(opp.id) ?? -999;
      if (opp.scheduleDelaySec === undefined || Math.abs(engine.telemetry.simTimeSec - lastCalcOpp) >= 2.0) {
        engine.schedDelayCalcAtSec.set(opp.id, engine.telemetry.simTimeSec);
        if (phase === 'NONE') {
          const curOppSched =
            engine.telemetry.simTimeSec + (opp.scheduleLeadSec ?? 0) - engine.getOppScheduleElapsedAt(opp.s);
          const { gapFrontSec } = engine.computeHeadwayNeighbors(2, opp.id, opp.s);
          opp.scheduleDelaySec = engine.computeEffectiveSpacingDelaySec(
            curOppSched + (opp.delayTimer ?? 0),
            gapFrontSec,
            oppHwSec
          );
        } else if (opp.returnDepartureSimSec != null) {
          opp.scheduleDelaySec = engine.roundDelayToMinuteSec(
            Math.max(0, engine.telemetry.simTimeSec - opp.returnDepartureSimSec)
          );
        } else {
          opp.scheduleDelaySec = engine.roundDelayToMinuteSec(opp.delayTimer ?? 0);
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
      const oppTermS = opp.provisionalShortTurnS ?? opp.turnoutTargetS ?? engine.getLineTerminusS();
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
            const hwSecDep = engine.getEffectiveHeadwayPhysicalSec();
            const minSafeDep = engine.telemetry.simTimeSec + 16;
            const minAfterLastDep =
              engine.lastTrack2DepartSimSec +
              Math.max(90, hwSecDep * 0.65);
            const hasEarlierOppSlot = engine.oppositeTrams.some(
              (other) =>
                other !== opp &&
                other.s >= activeTermS - 75 &&
                other.returnDepartureSimSec != null &&
                other.returnDepartureSimSec > engine.telemetry.simTimeSec + 5
            );
            const existingTooFar =
              opp.returnDepartureSimSec != null &&
              !hasEarlierOppSlot &&
              opp.returnDepartureSimSec - engine.telemetry.simTimeSec >
                Math.max(hwSecDep * 1.75, 420);
            opp.returnDepartureSimSec =
              opp.returnDepartureSimSec != null && !existingTooFar
                ? Math.max(opp.returnDepartureSimSec, minSafeDep, minAfterLastDep)
                : engine.computeRegulatedDepartureSec(
                    'TRACK2_FROM_TERMINUS',
                    delayEst,
                    activeTermS,
                    16
                  );
            if (engine.lastTrack2RecoveryBatch && (opp.recoveryRegulationMode ?? 'NONE') === 'NONE') {
              opp.recoveryRegulationMode =
                engine.recoveryAssignSeq++ % 2 === 0 ? 'RECOVER_HOLD' : 'RECOVER_SLOW';
              opp.recoveryHoldStopsLeft = 2 + (engine.recoveryAssignSeq % 2);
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
          opp.lateralX = engine.getOppositeTramCenterX(opp, opp.s);
          opp.tailLateralX = engine.getOppositeTramCenterX(opp, opp.s + TRAM_LENGTH_M);
          continue;
        }

        if (phase === 'AT_DEPARTURE_PLATFORM') {
          // Attente au quai départ du terminus (embarquement + régulation SAEIV)
          opp.speedMs = 0;
          opp.braking = false;
          opp.lateralX = engine.getOppositeTramCenterX(opp, opp.s);
          opp.tailLateralX = engine.getOppositeTramCenterX(opp, opp.s + TRAM_LENGTH_M);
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
            engine.stations.find((st) => Math.abs(st.s - activeTermS) < 12) ??
            engine.getLineTerminusStation();
          const depDue = opp.returnDepartureSimSec ?? engine.telemetry.simTimeSec;
          const remainingRegSec = depDue - engine.telemetry.simTimeSec;

          if (opp.doorState === 'OPENING') {
            if (!Number.isFinite(opp.dwellTimer) || opp.dwellTimer > 11.5) opp.dwellTimer = 10.5;
            opp.dwellTimer -= dt;
            if (opp.dwellTimer <= 8.5) {
              opp.doorState = 'OPEN';
              if (!opp.alightBeforeBoardPending) {
                const freeCap = opp.maxPassengers ?? 300;
                const oppPlatCount = boardTermSt.oppositePlatformPassengers ?? 0;
                const fromPlat = Math.min(freeCap, oppPlatCount);
                boardTermSt.oppositePlatformPassengers = Math.max(0, oppPlatCount - fromPlat);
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
            engine.aiDoorOpenElapsedMap.set(
              opp.id,
              (engine.aiDoorOpenElapsedMap.get(opp.id) ?? 0) + dt
            );
            const oppMaxPaxDep = opp.maxPassengers ?? 300;
            if (opp.alightBeforeBoardPending) {
              if ((opp.turnaroundTimer ?? 0) > 4.6) {
                opp.passengerCount = Math.max(0, Math.round((opp.passengerCount ?? 0) - 95 * dt));
                continue;
              }
              opp.alightBeforeBoardPending = false;
              const oppPlatCount = boardTermSt.oppositePlatformPassengers ?? 0;
              const fromPlat = Math.min(oppMaxPaxDep, oppPlatCount);
              boardTermSt.oppositePlatformPassengers = Math.max(0, oppPlatCount - fromPlat);
              opp.passengerCount = Math.max(
                fromPlat,
                Math.min(oppMaxPaxDep, 28 + Math.floor(Math.random() * 42))
              );
            } else if (!engine.isAiTramNoPassengers(opp)) {
              opp.passengerCount = stepAiOpenBoarding(
                engine,
                opp.id,
                true,
                opp.passengerCount ?? 0,
                oppMaxPaxDep,
                boardTermSt,
                dt
              );
            }
            const oppDepOpenSec = engine.aiDoorOpenElapsedMap.get(opp.id) ?? 0;
            const oppStillBoardingDep =
              !engine.isAiTramNoPassengers(opp) &&
              (opp.passengerCount ?? 0) < oppMaxPaxDep &&
              (boardTermSt.oppositePlatformPassengers ?? 0) > 0 &&
              oppDepOpenSec < 55;
            if (
              engine.isTrafficInterruptedAt(opp.s) ||
              (opp.turnaroundTimer ?? 0) > 0 ||
              remainingRegSec > 6.0 ||
              oppStillBoardingDep
            ) {
              if (remainingRegSec > 12) {
                opp.delayedReason = 'Régulation SAEIV : attente horaire départ';
              }
              continue;
            }
            if (!engine.isAiTramNoPassengers(opp)) {
              const blk = tryAiDoorCloseBlock(
                engine,
                opp.id,
                `IA V2 #${opp.id.replace('opp-', '')}`,
                opp.s + TRAM_LENGTH_M,
                opp.s,
                opp.lateralX ?? -3.6,
                opp.passengerCount ?? 0,
                oppMaxPaxDep,
                boardTermSt,
                true
              );
              if (blk.blocked) {
                opp.turnaroundTimer = blk.reopenDelaySec;
                opp.delayedReason = blk.reason;
                continue;
              }
            }
            opp.delayedReason = null;
            opp.doorState = 'CLOSING';
            opp.dwellTimer = 6.0;
            if (engine.sandbox.timeScale <= 20) {
              const sa = engine.getTramSpatialAudio(opp.s + TRAM_LENGTH_M, opp.s, opp.lateralX ?? -3.6, 75);
              if (sa.gain > 0.04) audioEngine.playDoorChime(true, sa.gain, engine.sandbox.timeScale, sa.pan);
            }
            emitAiTramVoiceAnnouncement(
              engine,
              opp.id,
              opp.s + TRAM_LENGTH_M,
              opp.s,
              opp.lateralX ?? -3.6,
              true,
              'Attention à la fermeture automatique des portes, veuillez vous éloigner du seuil.',
              true
            );
            continue;
          }
          if (opp.doorState === 'CLOSING') {
            if (!Number.isFinite(opp.dwellTimer) || opp.dwellTimer > 6.5) opp.dwellTimer = 6.0;
            opp.dwellTimer -= dt;
            if (opp.dwellTimer <= 0) {
              opp.dwellTimer = 0;
              opp.doorState = 'CLOSED';
              engine.aiDoorOpenElapsedMap.delete(opp.id);
              engine.aiDoorReopenCountMap.delete(opp.id);
              engine.aiBoardingAccumMap.delete(opp.id);
            }
            continue;
          }
          // Portes fermées : vérifie que l'aval est dégagé avant de s'élancer en ligne
          if (!engine.isTrafficInterruptedAt(opp.s)) {
            if (!opp.damaged) opp.delayTimer = 0;
            opp.delayedReason = null;
            opp.closedStallSec = 0;
            opp.lastServedStationId = boardTermSt.id;
            boardTermSt.lastServedOppSimSec = engine.telemetry.simTimeSec;
            engine.lastTrack2DepartSimSec = engine.telemetry.simTimeSec;
            opp.turnaroundPhase = 'NONE';
            opp.useDiagonalTurnout = false;
            opp.turnoutTargetS = null;
            opp.returnDepartureSimSec = null;
            opp.scheduleLeadSec =
              engine.getOppScheduleElapsedAt(opp.s) - engine.telemetry.simTimeSec;
          }
          continue;
        }

        if (phase === 'AT_ARRIVAL_PLATFORM') {
          // Arrêt d'arrivée au terminus origine (s = -45) ou TP individuel Voie 2 : dépose complète de tous les voyageurs
          opp.speedMs = 0;
          opp.braking = false;
          opp.lateralX = engine.getOppositeTramCenterX(opp, opp.s);
          opp.tailLateralX = engine.getOppositeTramCenterX(opp, opp.s + TRAM_LENGTH_M);
          if (opp.returnDepartureSimSec === null || opp.returnDepartureSimSec === undefined) {
            if (opp.retiringToOrlyDepot && engine.direction === 'NORTHBOUND') {
              opp.returnDepartureSimSec = null;
            } else {
              const totalRunSec = engine.getOppScheduleElapsedAt(0);
              const oppDelayEst =
                engine.telemetry.simTimeSec + (opp.scheduleLeadSec ?? 0) - totalRunSec;
              opp.returnDepartureSimSec = oppHasPersonalTp
                ? engine.telemetry.simTimeSec + 16
                : engine.computeRegulatedDepartureSec(
                    'TRACK1_FROM_ORIGIN',
                    oppDelayEst,
                    engine.getLineTerminusS(),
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
              if (engine.sandbox.timeScale <= 20) {
                const sa = engine.getTramSpatialAudio(opp.s + TRAM_LENGTH_M, opp.s, opp.lateralX ?? -3.6, 75);
                if (sa.gain > 0.04) audioEngine.playDoorChime(true, sa.gain, engine.sandbox.timeScale, sa.pan);
              }
              emitAiTramVoiceAnnouncement(
                engine,
                opp.id,
                opp.s + TRAM_LENGTH_M,
                opp.s,
                opp.lateralX ?? -3.6,
                true,
                'Attention à la fermeture automatique des portes, veuillez vous éloigner du seuil.',
                true
              );
            } else if (opp.doorState === 'CLOSING' && opp.dwellTimer <= 0) {
              opp.dwellTimer = 0;
              opp.doorState = 'CLOSED';
            }
            continue;
          }
          if (opp.useDiagonalTurnout || oppHasPersonalTp) {
            // Déjà sur la voie de départ Voie 1 à [tpS - 45, tpS] ou [-45, 0] : conversion directe en rame montante
            const newId = `ahead-${engine.aiSeq++}`;
            if (engine.walk.insideTram && engine.walk.ridingTramId === opp.id) {
              engine.walk.ridingTramId = newId;
            }
            const nextNoseS = opp.s + TRAM_LENGTH_M;
            const depSec = oppHasPersonalTp
              ? engine.telemetry.simTimeSec + 14
              : opp.returnDepartureSimSec ??
                engine.computeRegulatedDepartureSec(
                  'TRACK1_FROM_ORIGIN',
                  opp.scheduleLeadSec ?? 0,
                  engine.getLineTerminusS(),
                  18
                );
            const isRec1 = !oppHasPersonalTp && engine.lastTrack1RecoveryBatch;
            const recMode1 = isRec1
              ? (engine.recoveryAssignSeq++ % 2 === 0 ? 'RECOVER_HOLD' : 'RECOVER_SLOW')
              : 'NONE';
            const recStops1 = isRec1 ? 2 + (engine.recoveryAssignSeq % 2) : 0;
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
                ? getScheduledTimeAtPosition(engine.stations, nextNoseS) - engine.telemetry.simTimeSec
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
          const slot1Busy = engine.isOriginTiroirSlot1Occupied(opp.id);
          const depotNeedsBranch1 = Boolean(opp.retiringToOrlyDepot && engine.direction === 'NORTHBOUND');
          if (engine.isOriginTiroirEntryOpen(opp.id) && (!depotNeedsBranch1 || !slot1Busy)) {
            opp.tiroirBranch = depotNeedsBranch1 || !slot1Busy ? 1 : 2;
            opp.turnaroundPhase = 'SHUNT_TO_TIROIR';
            opp.tiroirEntrySimSec = engine.telemetry.simTimeSec;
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
            engine.aheadTrams.some(
              (a) => a.turnaroundPhase === 'TO_DEPOT' && a.s >= activeTermS + 100 && a.s <= activeTermS + 430
            ) ||
            (engine.tram.terminusPhase === 'TO_DEPOT' && engine.tram.s >= activeTermS + 100);
          const outsideJunction = opp.s > activeTermS + 222;
          const entryBlocked =
            outsideJunction &&
            (engine.isTerminusTiroirSlot1Occupied(activeTermS, opp.id) ||
              engine.isTerminusThroatBusy(activeTermS, opp.id) ||
              retiringBlocking);
          const effTargetS = entryBlocked ? waitSpotS : tiroirTargetS;
          const dist = Math.max(0, opp.s - effTargetS);
          const shuntMaxMs = 5.2;
          if (!outsideJunction && !opp.tiroirEntrySimSec) {
            opp.tiroirEntrySimSec = engine.telemetry.simTimeSec;
          }
          if (!entryBlocked && dist <= 0.6) {
            opp.s = tiroirTargetS;
            opp.speedMs = 0;
            opp.braking = false;
            opp.turnaroundPhase = 'IN_TIROIR';
            opp.tiroirBranch = 1;
            opp.turnaroundTimer = 6.0;
            if (!opp.tiroirEntrySimSec) opp.tiroirEntrySimSec = engine.telemetry.simTimeSec;
            opp.delayedReason = null;
            engine.pushToast(`Rame ${opp.id} en tiroir 1 (inversion cabine & contrôle aiguille sortie).`, 'INFO');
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
          opp.lateralX = evaluateOrlyDepotBranchX(opp.s, engine.routeLengthM, 'SOUTHBOUND');
          opp.tailLateralX = evaluateOrlyDepotBranchX(opp.s + TRAM_LENGTH_M, engine.routeLengthM, 'SOUTHBOUND');
          continue;
        }

        if (phase === 'SHUNT_TO_TIROIR') {
          const branch = opp.tiroirBranch ?? 1;
          if (!opp.tiroirBranch) {
            opp.tiroirBranch = engine.isOriginTiroirSlot1Occupied(opp.id) ? 2 : 1;
          }
          const tiroirStopS = -200;
          let effStopS = tiroirStopS;
          if (opp.s > -57 && !engine.isOriginTiroirEntryOpen(opp.id)) {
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
            if (!opp.tiroirEntrySimSec) opp.tiroirEntrySimSec = engine.telemetry.simTimeSec;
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
          opp.lateralX = engine.getOppositeTramCenterX(opp, opp.s);
          opp.tailLateralX = engine.getOppositeTramCenterX(opp, opp.s + TRAM_LENGTH_M);
          continue;
        }

        if (phase === 'IN_TIROIR') {
          const branch = opp.tiroirBranch ?? 1;
          opp.speedMs = 0;
          opp.braking = false;
          opp.passengerCount = 0;
          opp.lateralX = engine.getOppositeTramCenterX(opp, opp.s);
          opp.tailLateralX = engine.getOppositeTramCenterX(opp, opp.s + TRAM_LENGTH_M);
          opp.turnaroundTimer = Math.max(0, (opp.turnaroundTimer ?? 0) - dt);

          // Si la rame est au terminus Orly (ex: issue du dépôt d'Orly en SOUTHBOUND)
          if (opp.s >= activeTermS - 40) {
            const occ1 = engine.getTerminusTiroirOccupant(activeTermS, 1);
            const occ2 = engine.getTerminusTiroirOccupant(activeTermS, 2);
            if (occ1 && occ2) {
              const prioBranch = occ1.entrySimSec <= occ2.entrySimSec ? 1 : 2;
              if (branch === prioBranch && (opp.turnaroundTimer ?? 0) > 1.5) {
                opp.turnaroundTimer = 1.5;
              }
            }
            if (
              opp.turnaroundTimer <= 0 &&
              engine.isTerminusTiroirBranchExitOpen(activeTermS, branch, opp.id)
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
          const origOcc1 = engine.getOriginTiroirOccupant(1);
          const origOcc2 = engine.getOriginTiroirOccupant(2);
          if (origOcc1 && origOcc2) {
            const prioBranch = origOcc1.entrySimSec <= origOcc2.entrySimSec ? 1 : 2;
            if (branch === prioBranch && (opp.turnaroundTimer ?? 0) > 1.5) {
              opp.turnaroundTimer = 1.5;
            }
          }

          if (opp.retiringToOrlyDepot && engine.direction === 'NORTHBOUND') {
            if (opp.turnaroundTimer <= 3.5 && branch === 1) {
              if (engine.walk.insideTram && engine.walk.ridingTramId === opp.id) {
                engine.walk.insideTram = false;
                engine.walk.ridingTramId = null;
                engine.walk.seated = false;
                engine.walk.seatKind = null;
                engine.walk.s = -15;
                engine.walk.x = -6.2;
                engine.walk.y = engine.getGroundElevationAt(engine.walk.s, engine.walk.x);
                engine.pushToast("Cette rame rentre au dépôt d'Orly — vous êtes descendu sur le quai.", 'INFO');
              }
              opp.turnaroundPhase = 'TO_DEPOT';
              opp.delayedReason = "Rentrée vers le dépôt d'Orly";
              opp.destinationLabel = 'Dépôt Orly · HLP';
            }
            continue;
          }
          if (
            opp.turnaroundTimer <= 0 &&
            engine.isOriginTiroirBranchExitOpen(branch, opp.id)
          ) {
            const newId = `ahead-${engine.aiSeq++}`;
            if (engine.walk.insideTram && engine.walk.ridingTramId === opp.id) {
              engine.walk.ridingTramId = newId;
            }
            const retDep1 =
              opp.returnDepartureSimSec ??
              engine.computeRegulatedDepartureSec(
                'TRACK1_FROM_ORIGIN',
                opp.scheduleLeadSec ?? 0,
                engine.getLineTerminusS(),
                22
              );
            const isRecTir1 = engine.lastTrack1RecoveryBatch;
            const recModeTir1 = isRecTir1
              ? (engine.recoveryAssignSeq++ % 2 === 0 ? 'RECOVER_HOLD' : 'RECOVER_SLOW')
              : 'NONE';
            const recStopsTir1 = isRecTir1 ? 2 + (engine.recoveryAssignSeq % 2) : 0;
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
            engine.logPccDecision(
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
        const isTrafficSuspendedHere = engine.isTrafficInterruptedAt(opp.s);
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
        const oppServedSt = opp.lastServedStationId
          ? (engine.stationById.get(opp.lastServedStationId) ?? null)
          : null;
        const oppMaxPaxStop = opp.maxPassengers ?? 300;
        if (opp.doorState === 'OPEN') {
          engine.aiDoorOpenElapsedMap.set(
            opp.id,
            (engine.aiDoorOpenElapsedMap.get(opp.id) ?? 0) + dt
          );
          if (!engine.isAiTramNoPassengers(opp)) {
            opp.passengerCount = stepAiOpenBoarding(
              engine,
              opp.id,
              true,
              opp.passengerCount ?? 0,
              oppMaxPaxStop,
              oppServedSt,
              dt
            );
          }
        }
        const oppOpenElapsed = engine.aiDoorOpenElapsedMap.get(opp.id) ?? 0;
        const oppStillHasDemand =
          !engine.isAiTramNoPassengers(opp) &&
          oppServedSt !== null &&
          (opp.passengerCount ?? 0) < oppMaxPaxStop &&
          (oppServedSt.oppositePlatformPassengers ?? 0) > 0 &&
          oppOpenElapsed < 55;
        if (opp.doorState === 'OPENING' && opp.dwellTimer <= 4.6) {
          opp.doorState = 'OPEN';
        } else if (opp.doorState === 'OPEN' && opp.dwellTimer <= 0) {
          if (oppStillHasDemand) {
            opp.dwellTimer = 0.8;
            continue;
          }
          if (prevOppDwell > 0 && !engine.isAiTramNoPassengers(opp)) {
            const blk = tryAiDoorCloseBlock(
              engine,
              opp.id,
              `IA V2 #${opp.id.replace('opp-', '')}`,
              opp.s + TRAM_LENGTH_M,
              opp.s,
              opp.lateralX ?? -3.6,
              opp.passengerCount ?? 95,
              oppMaxPaxStop,
              oppServedSt,
              true
            );
            if (blk.blocked) {
              opp.dwellTimer = blk.reopenDelaySec;
              opp.delayedReason = blk.reason;
              continue;
            }
          }
          opp.doorState = 'CLOSING';
          opp.dwellTimer = 6.0;
          if (engine.sandbox.timeScale <= 20) {
            const sa = engine.getTramSpatialAudio(opp.s + TRAM_LENGTH_M, opp.s, opp.lateralX ?? -3.6, 75);
            if (sa.gain > 0.04) audioEngine.playDoorChime(true, sa.gain, engine.sandbox.timeScale, sa.pan);
          }
          emitAiTramVoiceAnnouncement(
            engine,
            opp.id,
            opp.s + TRAM_LENGTH_M,
            opp.s,
            opp.lateralX ?? -3.6,
            true,
            'Attention à la fermeture automatique des portes, veuillez vous éloigner du seuil.',
            true
          );
        } else if (opp.doorState === 'CLOSING' && opp.dwellTimer <= 0) {
          opp.dwellTimer = 0;
          opp.doorState = 'CLOSED';
          opp.plannedHoldSec = 0;
          engine.aiDoorOpenElapsedMap.delete(opp.id);
          engine.aiDoorReopenCountMap.delete(opp.id);
          engine.aiBoardingAccumMap.delete(opp.id);
          if (
            opp.delayedReason?.startsWith('Régulation SAEIV') ||
            opp.delayedReason?.includes('blocage porte') ||
            opp.delayedReason?.includes('Porte bloquée') ||
            opp.delayedReason?.includes('Portes bloquées')
          ) {
            opp.delayedReason = null;
          }
        }
        continue;
      }

      const isTrafficSuspendedHere = engine.isTrafficInterruptedAt(opp.s);
      const approachingLocalStop =
        isTrafficSuspendedGlobal &&
        engine.interruptionZoneMaxS !== null &&
        opp.s > engine.interruptionZoneMaxS &&
        opp.s <= engine.interruptionZoneMaxS + 75 &&
        !(
          engine.interruptionDownstreamTpId !== null &&
          opp.shortTurnStationId === engine.interruptionDownstreamTpId
        );
      const interruptionStaging = isTrafficSuspendedHere || approachingLocalStop;
      if (interruptionStaging && (opp.turnaroundPhase ?? 'NONE') !== 'NONE') {
        opp.braking = opp.speedMs > 0.2;
        opp.speedMs = Math.max(0, opp.speedMs - 1.5 * dt);
        opp.s -= opp.speedMs * dt;
        opp.delayedReason = 'Trafic interrompu (PCC)';
        opp.lateralX = engine.getOppositeTramCenterX(opp, opp.s);
        opp.tailLateralX = engine.getOppositeTramCenterX(opp, opp.s + TRAM_LENGTH_M);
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
          engine.logPccDecision(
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
            opp.lateralX = engine.getOppositeTramCenterX(opp, opp.s);
            opp.tailLateralX = engine.getOppositeTramCenterX(opp, opp.s + TRAM_LENGTH_M);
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
      if (opp.retiringToOrlyDepot && engine.direction === 'NORTHBOUND') {
        opp.turnoutTargetS = 0;
        opp.useDiagonalTurnout = false;
      } else if (opp.provisionalShortTurnS != null && opp.provisionalShortTurnS > 0) {
        const oppTpS = opp.provisionalShortTurnS;
        if (opp.s <= oppTpS + 210 && opp.s > oppTpS + 24) {
          opp.turnoutTargetS = oppTpS;
          opp.useDiagonalTurnout = true;
        }
      } else if (engine.originSwitch && opp.s <= engine.originSwitch.s + 210 && opp.s > engine.originSwitch.switchStartS + 4) {
        opp.turnoutTargetS = 0;
        const estArrSec =
          engine.telemetry.simTimeSec + Math.max(0, (opp.s + 45) / Math.max(4, opp.speedMs || 7));
        opp.useDiagonalTurnout = engine.shouldUseTerminusFastDiagonal(
          'TRACK1_FROM_ORIGIN',
          0,
          estArrSec,
          opp.id,
          Boolean(opp.retiringToOrlyDepot && engine.direction === 'NORTHBOUND')
        );
      }

      // Auto-nettoyage du saut d'arrêt une fois la station dépassée (> 14 m)
      if (opp.skipNextStop && opp.skipTargetStationId) {
        const skipSt = engine.stationById.get(opp.skipTargetStationId);
        if (skipSt && opp.s < skipSt.s - 45 - 14) {
          opp.skipNextStop = false;
          opp.skipTargetStationId = null;
          opp.skipTargetStationName = null;
          engine.sielCache.clear();
        }
      }

      const oppMu = engine.weather.adhesionMu;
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
        const nearestIntSt = engine.findNearestStationAheadForInterruption(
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
        for (let i = engine.stations.length - 1; i >= 0; i--) {
          const st = engine.stations[i];
          const stopNoseS = st.s - 45;
          const isOppPersonalTp =
            opp.provisionalShortTurnS != null &&
            Math.abs(st.s - opp.provisionalShortTurnS) < 12;
          const isOppFinal = st.id === origStation.id || isOppPersonalTp;
          if (engine.isAiTramNoPassengers(opp) && !isOppFinal) continue;
          const isSkipped =
            ((opp.skipNextStop && opp.skipTargetStationId === st.id) ||
              engine.closedStationIds.has(st.id)) &&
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

      if (!engine.isAiTramNoPassengers(opp) && opp.speedMs > 0.5) {
        if (targetStationObj && targetStopS !== null) {
          const distToStop = opp.s - targetStopS;
          if (
            distToStop >= 35 &&
            distToStop <= 135 &&
            engine.aiVoiceApproachMap.get(opp.id) !== targetStationObj.id
          ) {
            engine.aiVoiceApproachMap.set(opp.id, targetStationObj.id);
            const isTermHere =
              targetStationObj.id === origStation.id ||
              (opp.provisionalShortTurnS != null &&
                Math.abs(targetStationObj.s - opp.provisionalShortTurnS) < 12);
            emitAiTramVoiceAnnouncement(
              engine,
              opp.id,
              opp.s + TRAM_LENGTH_M,
              opp.s,
              opp.lateralX ?? -3.6,
              false,
              `Arrivée prochaine à ${targetStationObj.name}.${isTermHere ? ' Terminus du tramway.' : formatAiConnSpeech(targetStationObj.connections)}`
            );
          }
        }
        if (opp.lastServedStationId && engine.aiVoiceDepartMap.get(opp.id) !== opp.lastServedStationId) {
          const servedSt = engine.stationById.get(opp.lastServedStationId);
          if (servedSt) {
            const servedStopNoseS = servedSt.s - TRAM_LENGTH_M;
            const distPast = servedStopNoseS - opp.s;
            if (distPast >= 50 && distPast <= 160) {
              const servedIdx = engine.stations.findIndex((s) => s.id === servedSt.id);
              const nextSt = servedIdx > 0 ? engine.stations[servedIdx - 1] : null;
              if (nextSt) {
                engine.aiVoiceDepartMap.set(opp.id, opp.lastServedStationId);
                emitAiTramVoiceAnnouncement(
                  engine,
                  opp.id,
                  opp.s + TRAM_LENGTH_M,
                  opp.s,
                  opp.lateralX ?? -3.6,
                  false,
                  `Direction ${opp.destinationLabel}. Prochain arrêt : ${nextSt.name}.${formatAiConnSpeech(nextSt.connections)}`
                );
              }
            }
          }
        }
      }

      // Arrêt devant carrefour / signal R17 voie 2, aiguillage origine, défaut signalisation ou incident
      let redIxStopS: number | null = null;
      let blockingIx: IntersectionState | null = null;
      let blockingScene: VisibleIncidentScene | null = null;
      for (let i = engine.intersections.length - 1; i >= 0; i--) {
        const ix = engine.intersections[i];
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
        const isRoadOrPed =
          ix.kind === 'INTERSECTION' || ix.kind === 'PEDESTRIAN' || ix.kind === 'PEDESTRIAN_R25';
        const stopLineS = ix.s + ix.widthM * 0.5 + 3.2;
        const distToStop = opp.s - stopLineS;
        if (distToStop < -0.35 || distToStop >= oppLookaheadM) continue;

        const hasFaultOverride =
          (ix.faultTimer ?? 0) > 0 &&
          (opp.aiCautionTimer ?? 0) > 0 &&
          opp.aiIncidentChoice === 'Ordre écrit PCC (20 km/h)';
        const ixFaultBlocking = (ix.faultTimer ?? 0) > 0 && !hasFaultOverride;
        const ixObstacleBlocking =
          engine.emergencyVehicleIxId === ix.id ||
          engine.blockingCarIxId === ix.id ||
          engine.openSignalStrandedIxId === ix.id;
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
        if (!engine.isTrack1ProvisionalTurnClear(opp.provisionalShortTurnS, opp.id)) {
          const cand = Math.min(opp.s, opp.provisionalShortTurnS + 78);
          if (redIxStopS === null || cand > redIxStopS) {
            redIxStopS = cand;
            blockingIx = null;
          }
        }
      } else if (engine.originSwitch && opp.s > engine.originSwitch.s + 2.5 && opp.s - engine.originSwitch.s < oppLookaheadM) {
        const diagBlocked = Boolean(opp.useDiagonalTurnout) && !engine.isTrack1OriginDepartureClear(opp.id);
        const arrivalPlatBusy =
          !opp.useDiagonalTurnout &&
          (engine.oppositeTrams.some(
            (other) =>
              other.id !== opp.id &&
              !other.useDiagonalTurnout &&
              other.turnaroundPhase !== 'TO_DEPOT' &&
              other.s <= 10 &&
              other.s + TRAM_LENGTH_M >= -48
          ) ||
            (!engine.tram.onDepartureTrack &&
              cabPos.cabBX < -1.8 &&
              cabPos.cabBS <= 10 &&
              cabPos.cabAS >= -48));
        if (engine.originSwitch.aspect === 'RED_HORIZONTAL' || diagBlocked || arrivalPlatBusy) {
          const cand = Math.min(opp.s, engine.originSwitch.s + 3.2);
          if (redIxStopS === null || cand > redIxStopS) {
            redIxStopS = cand;
            blockingIx = null;
          }
        }
      }
      for (const sc of engine.visibleIncidents) {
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
        const oppStOcc = engine.isTrack2StationPlatformOccupied(targetStationObj, opp.id);
        if (oppStOcc) {
          const entryStopS = engine.getInterruptionStationEntryStopS(2, targetStationObj);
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
        const hazStop = engine.getInterruptionTrackHazardStopS(2, opp.s, targetStopS, opp.id);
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
      for (let j = 0; j < engine.oppositeTrams.length; j++) {
        if (j === idx) continue;
        const other = engine.oppositeTrams[j];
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
        (engine.tram.activeCab === 'B' || engine.tram.onDepartureTrack) &&
        cabPos.cabBX < -1.8 &&
        cabPos.cabBS < opp.s + 2 &&
        opp.s - cabPos.cabBS < oppLookaheadM
      ) {
        const playerBackStop = Math.min(opp.s, cabPos.cabAS + 18);
        gapStopS = gapStopS === null ? playerBackStop : Math.max(gapStopS, playerBackStop);
      }

      // Limitation de vitesse + anticipation météo jusqu'à 420m + zone travaux + marche prudente IA
      let limitKmh = getSpeedLimitAt(engine.speedZones, opp.s);
      if (opp.s < 60) {
        limitKmh = Math.min(limitKmh, 20);
      }
      if (engine.workZone && opp.s >= engine.workZone.startS - 25 && opp.s <= engine.workZone.endS + 25) {
        limitKmh = Math.min(limitKmh, engine.workZone.limitKmh);
      }
      if (opp.aiCautionSpeedKmh && (opp.aiCautionTimer ?? 0) > 0) {
        limitKmh = Math.min(limitKmh, opp.aiCautionSpeedKmh);
      }
      const oppPaceCmd = opp.paceMode ?? (engine.pccFastTramIds.has(opp.id) ? 'CATCHUP' : 'NORMAL');
      if (oppPaceCmd === 'SLOW') {
        limitKmh = Math.min(limitKmh, 30);
      }
      let effLimitMs = limitKmh / 3.6;
      for (const z of engine.speedZones) {
        if (z.endS < opp.s && opp.s - z.endS < oppLookaheadM && z.limitKmh < limitKmh) {
          const dZone = opp.s - z.endS;
          const approachMs = Math.sqrt((z.limitKmh / 3.6) ** 2 + 2 * oppSafeDecel * dZone);
          effLimitMs = Math.min(effLimitMs, approachMs);
        }
      }
      if (engine.workZone && engine.workZone.endS < opp.s && opp.s - engine.workZone.endS < oppLookaheadM) {
        const dw = opp.s - engine.workZone.endS;
        const wzMs = Math.sqrt((engine.workZone.limitKmh / 3.6) ** 2 + 2 * oppSafeDecel * dw);
        effLimitMs = Math.min(effLimitMs, wzMs);
      }
      const headwaySecOpp = engine.getEffectiveHeadwayMinutes() * 60;
      const oppSchedElapsed = engine.telemetry.simTimeSec + (opp.scheduleLeadSec ?? 0);
      const oppSchedDelaySec = oppSchedElapsed - engine.getOppScheduleElapsedAt(opp.s);
      let oppLeaderGapM = 99999;
      let oppLeaderDelayed = false;
      for (let j = 0; j < engine.oppositeTrams.length; j++) {
        if (j === idx) continue;
        const other = engine.oppositeTrams[j];
        if ((other.turnaroundPhase ?? 'NONE') !== 'NONE') continue;
        if (other.s < opp.s) {
          const gM = Math.max(0, opp.s - (other.s + TRAM_LENGTH_M));
          if (gM < oppLeaderGapM) oppLeaderGapM = gM;
          if (opp.s - other.s <= 2600) {
            const otherDelay =
              engine.telemetry.simTimeSec +
              (other.scheduleLeadSec ?? 0) -
              engine.getOppScheduleElapsedAt(other.s);
            if ((other.delayTimer ?? 0) > 8 || otherDelay > headwaySecOpp * 0.45) {
              oppLeaderDelayed = true;
            }
          }
        }
      }
      if (engine.tram.activeCab === 'B' && cabPos.cabBX < -1.8 && cabPos.cabBS < opp.s) {
        const pg = Math.max(0, opp.s - cabPos.cabAS);
        if (pg < oppLeaderGapM) oppLeaderGapM = pg;
      }
      const idealSpacingOppM = Math.max(580, Math.min(3400, headwaySecOpp * 7.8));
      const oppRecMode = opp.recoveryRegulationMode ?? 'NONE';
      const oppRecStopsLeft = opp.recoveryHoldStopsLeft ?? 0;
      const oppPlatCrowded = targetStationObj
        ? (targetStationObj.oppositePlatformPassengers ?? 0) >= 34
        : false;
      if (oppRecMode !== 'NONE' && oppRecStopsLeft <= 1 && oppLeaderGapM >= idealSpacingOppM * 0.76) {
        opp.recoveryRegulationMode = 'NONE';
        opp.recoveryHoldStopsLeft = 0;
      }
      const oppCrowdCatchup =
        oppPaceCmd === 'CATCHUP' ||
        (oppPlatCrowded && oppSchedDelaySec >= -15) ||
        (oppRecMode !== 'NONE' && oppRecStopsLeft > 1) ||
        ((isLineDisrupted || engine.lineDisruption !== null) && oppLeaderDelayed && oppSchedDelaySec >= -15);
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
      if (oppPaceCmd === 'CATCHUP' || engine.pccFastTramIds.has(opp.id)) {
        oppPaceFactor = Math.max(oppPaceFactor, 1.06);
      }
      const aiStyleScale =
        engine.sandbox.aiDrivingStyle === 'SPORT'
          ? 1.09
          : engine.sandbox.aiDrivingStyle === 'ECO'
            ? 0.90
            : 1.0;
      let maxSpeedMs = effLimitMs * oppPaceFactor * aiStyleScale;
      if (oppPaceCmd !== 'CATCHUP' && !engine.pccFastTramIds.has(opp.id) && oppSchedDelaySec < -15) {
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
            (engine.openSignalStrandedIxId === blockingIx.id ||
              engine.blockingCarIxId === blockingIx.id ||
              (blockingIx.faultTimer ?? 0) > 0)));
      if (isStoppedAtSignalIncident) {
        opp.signalWaitSec = (opp.signalWaitSec ?? 0) + dt;
        const waitThresh = (blockingIx?.faultTimer ?? 0) > 0 ? 2.8 : 2.0;
        if (opp.signalWaitSec >= waitThresh) {
          const res = engine.resolveBotBlockedSituation(tramLabel, opp.s, blockingIx, blockingScene);
          if (res) {
            if (res.clearedWait) opp.signalWaitSec = 0;
            if (res.delayTimerDelta > 0) opp.delayTimer = res.delayTimerDelta;
            if (res.delayedReason !== undefined) opp.delayedReason = res.delayedReason;
            if (res.aiIncidentChoice !== undefined) opp.aiIncidentChoice = res.aiIncidentChoice;
            if (res.aiCautionSpeedKmh !== undefined) opp.aiCautionSpeedKmh = res.aiCautionSpeedKmh;
            if (res.aiCautionTimer !== undefined) opp.aiCautionTimer = res.aiCautionTimer;
          }
        }
      } else if (
        blockingIx !== null &&
        redIxStopS !== null &&
        opp.s - redIxStopS <= 2.4 &&
        opp.speedMs < 0.25 &&
        opp.doorState === 'CLOSED' &&
        blockingIx.r17Rev === 'HORIZONTAL' &&
        !(blockingIx.sacDiamondRev ?? blockingIx.sacDiamond) &&
        !engine.isTrafficInterruptedAt(blockingIx.s) &&
        (blockingIx.faultTimer ?? 0) <= 0
      ) {
        opp.signalWaitSec = (opp.signalWaitSec ?? 0) + dt;
        if (opp.signalWaitSec >= 4.5) {
          engine.forceSignalDetectionAtCab(blockingIx, false, true, tramLabel);
          opp.signalWaitSec = 0;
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
            opp.lateralX = engine.getOppositeTramCenterX(opp, opp.s);
            opp.tailLateralX = engine.getOppositeTramCenterX(opp, opp.s + TRAM_LENGTH_M);
            continue;
          }
          const prevSpdMs = opp.speedMs;
          opp.s = Math.max(targetStopS! - 4, Math.min(targetStopS!, opp.s));
          opp.speedMs = 0;
          opp.braking = false;
          opp.doorState = 'OPENING';
          opp.lastServedStationId = targetStationId;
          if (engine.sandbox.timeScale <= 20) {
            const sa = engine.getTramSpatialAudio(opp.s + TRAM_LENGTH_M, opp.s, opp.lateralX ?? -3.6, 75);
            if (sa.gain > 0.04) {
              if (prevSpdMs > 0.3 && engine.sandbox.timeScale <= 8) audioEngine.playBrakeStopSqueak(sa.gain * 0.7, sa.pan);
              audioEngine.playDoorChime(false, sa.gain, engine.sandbox.timeScale, sa.pan);
            }
          }

          const isOppTpHere =
            opp.provisionalShortTurnS != null &&
            Math.abs(targetStationObj!.s - opp.provisionalShortTurnS) < 12;
          const isOppFinalTerm = targetStationObj!.id === origStation.id;
          emitAiTramVoiceAnnouncement(
            engine,
            opp.id,
            opp.s + TRAM_LENGTH_M,
            opp.s,
            opp.lateralX ?? -3.6,
            true,
            isOppFinalTerm
              ? `Terminus ${targetStationObj!.name}. Tous les voyageurs sont invités à descendre. Merci d'avoir voyagé sur le réseau.`
              : isOppTpHere
                ? `Terminus provisoire ${targetStationObj!.name}. Tous les voyageurs sont invités à descendre.`
                : `${targetStationObj!.name}.${formatAiConnSpeech(targetStationObj!.connections)}`
          );
          if (targetStationObj!.id === origStation.id || isOppTpHere) {
            const totalRunSec =
              engine.stations.length > 0
                ? engine.stations[engine.stations.length - 1].scheduledArrivalSec
                : 2400;
            const diagReturnAtPlat = Boolean(
              !(opp.retiringToOrlyDepot && engine.direction === 'NORTHBOUND') &&
                (opp.useDiagonalTurnout || isOppTpHere)
            );
            if (diagReturnAtPlat) {
              // Retournement en diagonale : un seul arrêt pour descente puis montée sur place avant départ en sens inverse
              const newId = `ahead-${engine.aiSeq++}`;
              if (engine.walk.insideTram && engine.walk.ridingTramId === opp.id) {
                engine.walk.ridingTramId = newId;
              }
              const nextNoseS = opp.s + TRAM_LENGTH_M;
              const depSec = isOppTpHere
                ? engine.telemetry.simTimeSec + 16
                : engine.computeRegulatedDepartureSec(
                    'TRACK1_FROM_ORIGIN',
                    oppSchedElapsed - totalRunSec,
                    engine.getLineTerminusS(),
                    18
                  );
              const isRec1 = !isOppTpHere && engine.lastTrack1RecoveryBatch;
              const recMode1 = isRec1
                ? (engine.recoveryAssignSeq++ % 2 === 0 ? 'RECOVER_HOLD' : 'RECOVER_SLOW')
                : 'NONE';
              const recStops1 = isRec1 ? 2 + (engine.recoveryAssignSeq % 2) : 0;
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
                  ? getScheduledTimeAtPosition(engine.stations, nextNoseS) - engine.telemetry.simTimeSec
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
            opp.returnDepartureSimSec = opp.retiringToOrlyDepot && engine.direction === 'NORTHBOUND'
              ? null
              : isOppTpHere
                ? engine.telemetry.simTimeSec + 16
                : engine.computeRegulatedDepartureSec(
                    'TRACK1_FROM_ORIGIN',
                    oppSchedElapsed - totalRunSec,
                    engine.getLineTerminusS(),
                    52
                  );
          } else {
            targetStationObj!.lastServedOppSimSec = engine.telemetry.simTimeSec;
            const oppMaxPax = opp.maxPassengers ?? 300;
            const oppCurPax = opp.passengerCount ?? 95;
            const isHubOpp =
              targetStationObj!.connections.length > 0 || targetStationObj!.paxPer30Sec >= 7;
            const oppAlight = Math.min(
              oppCurPax,
              Math.round(oppCurPax * (isHubOpp ? 0.28 : 0.12))
            );
            const oppAfterAlight = oppCurPax - oppAlight;
            const oppPlatAvail = targetStationObj!.oppositePlatformPassengers ?? 0;
            const oppEstBoard = Math.min(Math.max(0, oppMaxPax - oppAfterAlight), oppPlatAvail);
            const oppRemAfter = Math.max(0, oppPlatAvail - oppEstBoard);
            // Dépose immédiate ; l'embarquement s'effectue en continu pendant l'ouverture jusqu'à plein
            opp.passengerCount = oppAfterAlight;
            engine.aiDoorOpenElapsedMap.set(opp.id, 0);
            engine.aiDoorReopenCountMap.set(opp.id, 0);
            engine.aiBoardingAccumMap.set(opp.id, 0);
            const basePaxDwell = computeAiFullBoardDwellSec({
              alighting: oppAlight,
              boarding: oppEstBoard,
              remainingPlatformPassengers: oppRemAfter,
              isCatchup: oppPaceCmd === 'CATCHUP' || oppSchedDelaySec > 22 || oppCrowdCatchup,
              isDisrupted: isLineDisrupted && oppSchedDelaySec <= 15,
            });
            const oppBoard = oppEstBoard;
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
            const minDwellOpp = Math.max(0, engine.sandbox.minStationDwellSec ?? 0);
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
            const incOutcome = engine.rollBotStationIncident(
              tramLabel,
              opp.s,
              targetStationObj!.name,
              opp.passengerCount ?? 95,
              targetStationObj!.oppositePlatformPassengers ?? 0,
              oppBoard,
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
          opp.lateralX = engine.getOppositeTramCenterX(opp, opp.s);
          opp.tailLateralX = engine.getOppositeTramCenterX(opp, opp.s + TRAM_LENGTH_M);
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
      opp.lateralX = engine.getOppositeTramCenterX(opp, opp.s);
      opp.tailLateralX = engine.getOppositeTramCenterX(opp, opp.s + TRAM_LENGTH_M);
    }

    if (convertedToAheadIds.size > 0) {
      engine.oppositeTrams = engine.oppositeTrams.filter((o) => !convertedToAheadIds.has(o.id));
    }
    if (newlyConvertedAhead.length > 0) {
      engine.aheadTrams.push(...newlyConvertedAhead);
    }
  }

export function initAheadTramsImpl(engine: TramSimulationEngine, playerStartS: number) {
    engine.aheadTrams = [];
    if (engine.isSingleTrack || engine.isFirstMorningDepotStart()) {
      return;
    }
    const destLabel = engine.getCanonicalForwardDest();
    const headwaySec = engine.getEffectiveHeadwayPhysicalSec();
    const origDep = engine.stations[0]?.scheduledDepartureSec ?? 0;

    // 1. Rames précédentes devant (+1×H .. +20×H) espacées exactement de headwaySec
    for (let k = 1; k <= 20; k++) {
      const leadSec = k * headwaySec;
      const schedS = engine.getLinePositionForRelTime(leadSec);
      if (schedS === null || schedS < Math.max(90, playerStartS + 85) || schedS > engine.routeLengthM - 90) {
        continue;
      }
      if (engine.aheadTrams.some((a) => Math.abs(a.s - schedS) < 110)) continue;
      const progressFrac = Math.max(0, Math.min(1, schedS / engine.routeLengthM));
      const initPax = Math.min(278, Math.round(92 + progressFrac * 172 + (k % 3) * 8));
      engine.aheadTrams.push({
        id: `ahead-${engine.aiSeq++}`,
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
      const schedS = engine.getLinePositionForRelTime(leadSec);
      if (schedS === null || schedS > playerStartS - 85) continue;
      if (schedS < 55) {
        justLeftOriginSlot = true;
        continue;
      }
      if (engine.aheadTrams.some((a) => Math.abs(a.s - schedS) < 110)) continue;
      placedBehind = true;
      lastOrigDepSec = Math.max(lastOrigDepSec, origDep - leadSec);
      const progressFrac = Math.max(0, Math.min(1, schedS / engine.routeLengthM));
      engine.aheadTrams.push({
        id: `ahead-${engine.aiSeq++}`,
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
      if (!engine.aheadTrams.some((a) => a.s <= 75)) {
        engine.aheadTrams.push({
          id: `ahead-${engine.aiSeq++}`,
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
      engine.lastTrack1DepartSimSec = refLastDep;
      engine.nextTrack1SlotSimSec = nextDep1 + headwaySec;
    } else {
      engine.lastTrack1DepartSimSec = 0;
      engine.nextTrack1SlotSimSec = headwaySec;
    }
  }

export function updateAheadTramsImpl(engine: TramSimulationEngine, dt: number) {
    if (engine.isSingleTrack) {
      engine.aheadTrams = [];
      return;
    }
    const isTrafficSuspendedGlobal = engine.pccRegulation.mode === 'TRAFFIC_INTERRUPTED';
    const isLineDisrupted =
      engine.pccRegulation.mode === 'DISRUPTED_ANNOUNCED' ||
      engine.pccRegulation.mode === 'PROVISIONAL_TERMINUS';
    const provTermS = engine.pccRegulation.provisionalTerminusS;
    const provTermId = engine.pccRegulation.provisionalTerminusId;
    const cabPos = engine.getCabWorldPositions();
    const headwayMin = engine.getEffectiveHeadwayMinutes();
    const headwaySec = engine.getEffectiveHeadwayPhysicalSec();
    const track1DestLabel = engine.getCanonicalForwardDest();
    const track2DestLabel = engine.getCanonicalReverseDest();

    const convertedToOppIds = new Set<string>();
    const newlyConvertedOpp: OppositeTram[] = [];

    for (let idx = 0; idx < engine.aheadTrams.length; idx++) {
      const ahead = engine.aheadTrams[idx];
      const aheadSchedTime = engine.telemetry.simTimeSec + ahead.scheduleLeadSec;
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
      const lastCalcAhead = engine.schedDelayCalcAtSec.get(ahead.id) ?? -999;
      if (ahead.scheduleDelaySec === undefined || Math.abs(engine.telemetry.simTimeSec - lastCalcAhead) >= 2.0) {
        engine.schedDelayCalcAtSec.set(ahead.id, engine.telemetry.simTimeSec);
        if (phase === 'NONE') {
          const curAheadSched = aheadSchedTime - getScheduledTimeAtPosition(engine.stations, ahead.s);
          const { gapFrontSec } = engine.computeHeadwayNeighbors(1, ahead.id, ahead.s);
          ahead.scheduleDelaySec = engine.computeEffectiveSpacingDelaySec(
            curAheadSched + ahead.delayTimer,
            gapFrontSec,
            headwaySec
          );
        } else if (ahead.returnDepartureSimSec != null) {
          ahead.scheduleDelaySec = engine.roundDelayToMinuteSec(
            Math.max(0, engine.telemetry.simTimeSec - ahead.returnDepartureSimSec)
          );
        } else {
          ahead.scheduleDelaySec = engine.roundDelayToMinuteSec(ahead.delayTimer);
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
            : (ahead.provisionalShortTurnS ?? ahead.turnoutTargetS ?? engine.routeLengthM);
      const targetTermSt =
        engine.stations.find((st) => Math.abs(st.s - targetTermS) < 12) ??
        engine.getLineTerminusStation();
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
            const hwSecDep = engine.getEffectiveHeadwayPhysicalSec();
            const minSafeDep = engine.telemetry.simTimeSec + 16;
            const minAfterLastDep =
              engine.lastTrack1DepartSimSec +
              Math.max(90, hwSecDep * 0.65);
            const hasEarlierAheadSlot = engine.aheadTrams.some(
              (other) =>
                other !== ahead &&
                other.s <= 40 &&
                other.returnDepartureSimSec != null &&
                other.returnDepartureSimSec > engine.telemetry.simTimeSec + 5
            );
            const existingTooFar =
              ahead.returnDepartureSimSec != null &&
              !hasEarlierAheadSlot &&
              ahead.returnDepartureSimSec - engine.telemetry.simTimeSec >
                Math.max(hwSecDep * 1.75, 420);
            ahead.returnDepartureSimSec =
              ahead.returnDepartureSimSec != null && !existingTooFar
                ? Math.max(ahead.returnDepartureSimSec, minSafeDep, minAfterLastDep)
                : engine.computeRegulatedDepartureSec(
                    'TRACK1_FROM_ORIGIN',
                    delayEst,
                    engine.getLineTerminusS(),
                    16
                  );
            if (engine.lastTrack1RecoveryBatch && (ahead.recoveryRegulationMode ?? 'NONE') === 'NONE') {
              ahead.recoveryRegulationMode =
                engine.recoveryAssignSeq++ % 2 === 0 ? 'RECOVER_HOLD' : 'RECOVER_SLOW';
              ahead.recoveryHoldStopsLeft = 2 + (engine.recoveryAssignSeq % 2);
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
          ahead.lateralX = engine.getAheadTramCenterX(ahead, ahead.s);
          ahead.tailLateralX = engine.getAheadTramCenterX(ahead, ahead.s - TRAM_LENGTH_M);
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
            engine.stations.find((st) => Math.abs(st.s - ahead.s) < 12) ?? engine.stations[0];
          const depDue = ahead.returnDepartureSimSec ?? engine.telemetry.simTimeSec;
          const remainingRegSec = depDue - engine.telemetry.simTimeSec;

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
                origSt.lastServedSimSec = engine.telemetry.simTimeSec;
                engine.refreshStationDynamicMeta(origSt);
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
            engine.aiDoorOpenElapsedMap.set(
              ahead.id,
              (engine.aiDoorOpenElapsedMap.get(ahead.id) ?? 0) + dt
            );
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
              origSt.lastServedSimSec = engine.telemetry.simTimeSec;
              engine.refreshStationDynamicMeta(origSt);
              if (ahead.passengerCount < 24) {
                ahead.passengerCount = Math.min(
                  ahead.maxPassengers,
                  ahead.passengerCount + 22 + Math.floor(Math.random() * 24)
                );
              }
            } else if (!engine.isAiTramNoPassengers(ahead)) {
              ahead.passengerCount = stepAiOpenBoarding(
                engine,
                ahead.id,
                false,
                ahead.passengerCount,
                ahead.maxPassengers,
                origSt,
                dt
              );
            }
            const aheadDepOpenSec = engine.aiDoorOpenElapsedMap.get(ahead.id) ?? 0;
            const aheadStillBoardingDep =
              !engine.isAiTramNoPassengers(ahead) &&
              ahead.passengerCount < ahead.maxPassengers &&
              origSt.platformPassengers > 0 &&
              aheadDepOpenSec < 55;
            if (
              engine.isTrafficInterruptedAt(ahead.s) ||
              (ahead.turnaroundTimer ?? 0) > 0 ||
              remainingRegSec > 6.0 ||
              aheadStillBoardingDep
            ) {
              if (remainingRegSec > 12) {
                ahead.delayedReason = 'Régulation SAEIV : attente horaire départ';
              }
              continue;
            }
            if (!engine.isAiTramNoPassengers(ahead)) {
              const blk = tryAiDoorCloseBlock(
                engine,
                ahead.id,
                `IA V1 #${ahead.id.replace('ahead-', '')}`,
                ahead.s,
                ahead.s - TRAM_LENGTH_M,
                ahead.lateralX ?? 0,
                ahead.passengerCount,
                ahead.maxPassengers,
                origSt,
                false
              );
              if (blk.blocked) {
                ahead.turnaroundTimer = blk.reopenDelaySec;
                ahead.delayedReason = blk.reason;
                continue;
              }
            }
            ahead.delayedReason = null;
            ahead.doorState = 'CLOSING';
            ahead.dwellTimer = 6.0;
            if (engine.sandbox.timeScale <= 20) {
              const sa = engine.getTramSpatialAudio(ahead.s, ahead.s - TRAM_LENGTH_M, ahead.lateralX ?? 0, 75);
              if (sa.gain > 0.04) audioEngine.playDoorChime(true, sa.gain, engine.sandbox.timeScale, sa.pan);
            }
            emitAiTramVoiceAnnouncement(
              engine,
              ahead.id,
              ahead.s,
              ahead.s - TRAM_LENGTH_M,
              ahead.lateralX ?? 0,
              true,
              'Attention à la fermeture automatique des portes, veuillez vous éloigner du seuil.',
              true
            );
            continue;
          }
          if (ahead.doorState === 'CLOSING') {
            if (!Number.isFinite(ahead.dwellTimer) || ahead.dwellTimer > 6.5) ahead.dwellTimer = 6.0;
            ahead.dwellTimer -= dt;
            if (ahead.dwellTimer <= 0) {
              ahead.dwellTimer = 0;
              ahead.doorState = 'CLOSED';
              engine.aiDoorOpenElapsedMap.delete(ahead.id);
              engine.aiDoorReopenCountMap.delete(ahead.id);
              engine.aiBoardingAccumMap.delete(ahead.id);
            }
            continue;
          }
          if (!engine.isTrafficInterruptedAt(ahead.s)) {
            if (!ahead.damaged) ahead.delayTimer = 0;
            ahead.delayedReason = null;
            ahead.closedStallSec = 0;
            ahead.lastServedStationId = origSt.id;
            origSt.lastServedSimSec = engine.telemetry.simTimeSec;
            if (origSt.order === 1) {
              engine.lastTrack1DepartSimSec = engine.telemetry.simTimeSec;
            }
            ahead.turnaroundPhase = 'NONE';
            ahead.useDiagonalTurnout = false;
            ahead.turnoutTargetS = null;
            ahead.returnDepartureSimSec = null;
            ahead.scheduleLeadSec =
              getScheduledTimeAtPosition(engine.stations, origSt.s) - engine.telemetry.simTimeSec;
          }
          continue;
        }

        if (phase === 'AT_ARRIVAL_PLATFORM') {
          // Arrivée au terminus (final ou provisoire) : dépose complète des voyageurs
          ahead.speedMs = 0;
          ahead.braking = false;
          ahead.lateralX = engine.getAheadTramCenterX(ahead, ahead.s);
          ahead.tailLateralX = engine.getAheadTramCenterX(ahead, ahead.s - TRAM_LENGTH_M);
          if (ahead.returnDepartureSimSec === null || ahead.returnDepartureSimSec === undefined) {
            if (ahead.retiringToOrlyDepot && engine.direction === 'SOUTHBOUND') {
              ahead.returnDepartureSimSec = null;
            } else {
              const delayEst =
                aheadSchedTime - targetTermSt.scheduledArrivalSec + ahead.delayTimer;
              ahead.returnDepartureSimSec = isProvisionalTerm
                ? engine.telemetry.simTimeSec + 16
                : engine.computeRegulatedDepartureSec(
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
              if (engine.sandbox.timeScale <= 20) {
                const sa = engine.getTramSpatialAudio(ahead.s, ahead.s - TRAM_LENGTH_M, ahead.lateralX ?? 0, 75);
                if (sa.gain > 0.04) audioEngine.playDoorChime(true, sa.gain, engine.sandbox.timeScale, sa.pan);
              }
              emitAiTramVoiceAnnouncement(
                engine,
                ahead.id,
                ahead.s,
                ahead.s - TRAM_LENGTH_M,
                ahead.lateralX ?? 0,
                true,
                'Attention à la fermeture automatique des portes, veuillez vous éloigner du seuil.',
                true
              );
            } else if (ahead.doorState === 'CLOSING' && ahead.dwellTimer <= 0) {
              ahead.dwellTimer = 0;
              ahead.doorState = 'CLOSED';
            }
            continue;
          }

          if (ahead.useDiagonalTurnout || isProvisionalTerm) {
            // Aiguillée en diagonale sur la voie de départ : conversion directe vers Voie 2
            const newId = `opp-${engine.aiSeq++}`;
            if (engine.walk.insideTram && engine.walk.ridingTramId === ahead.id) {
              engine.walk.ridingTramId = newId;
            }
            const delayEst =
              aheadSchedTime - targetTermSt.scheduledArrivalSec + ahead.delayTimer;
            const depSec =
              ahead.returnDepartureSimSec ??
              engine.computeRegulatedDepartureSec(
                'TRACK2_FROM_TERMINUS',
                delayEst,
                targetTermS,
                18
              );
            const isRec2 = engine.lastTrack2RecoveryBatch;
            const recMode2 = isRec2
              ? (engine.recoveryAssignSeq++ % 2 === 0 ? 'RECOVER_HOLD' : 'RECOVER_SLOW')
              : 'NONE';
            const recStops2 = isRec2 ? 2 + (engine.recoveryAssignSeq % 2) : 0;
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
          const slot1Busy = engine.isTerminusTiroirSlot1Occupied(targetTermS, ahead.id);
          const depotNeedsBranch1 = Boolean(ahead.retiringToOrlyDepot && engine.direction === 'SOUTHBOUND');
          if (engine.isTerminusTiroirEntryOpen(targetTermS, ahead.id) && (!depotNeedsBranch1 || !slot1Busy)) {
            ahead.tiroirBranch = depotNeedsBranch1 || !slot1Busy ? 1 : 2;
            ahead.turnaroundPhase = 'SHUNT_TO_TIROIR';
            ahead.tiroirEntrySimSec = engine.telemetry.simTimeSec;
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
            engine.oppositeTrams.some(
              (o) => o.turnaroundPhase === 'TO_DEPOT' && o.s <= -100 && o.s >= -430
            ) ||
            (engine.tram.terminusPhase === 'TO_DEPOT' && engine.tram.s <= -100);
          const outsideJunction = ahead.s < -274;
          const entryBlocked =
            outsideJunction &&
            (engine.isOriginTiroirSlot1Occupied(ahead.id) ||
              engine.isOriginThroatBusy(ahead.id) ||
              retiringBlocking);
          const effTargetS = entryBlocked ? waitSpotS : tiroirTargetS;
          const dist = Math.max(0, effTargetS - ahead.s);
          const shuntMaxMs = 5.2;
          if (!outsideJunction && !ahead.tiroirEntrySimSec) {
            ahead.tiroirEntrySimSec = engine.telemetry.simTimeSec;
          }
          if (!entryBlocked && dist <= 0.6) {
            ahead.s = tiroirTargetS;
            ahead.speedMs = 0;
            ahead.braking = false;
            ahead.turnaroundPhase = 'IN_TIROIR';
            ahead.tiroirBranch = 1;
            ahead.turnaroundTimer = 6.0;
            if (!ahead.tiroirEntrySimSec) ahead.tiroirEntrySimSec = engine.telemetry.simTimeSec;
            ahead.delayedReason = null;
            engine.pushToast(`Rame ${ahead.id} en tiroir 1 (inversion cabine & contrôle aiguille sortie).`, 'INFO');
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
            ahead.tiroirBranch = engine.isTerminusTiroirSlot1Occupied(targetTermS, ahead.id) ? 2 : 1;
          }
          const tiroirStopS = targetTermS + 148;
          let effStopS = tiroirStopS;
          if (ahead.s < targetTermS + 11 && !engine.isTerminusTiroirEntryOpen(targetTermS, ahead.id)) {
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
            if (!ahead.tiroirEntrySimSec) ahead.tiroirEntrySimSec = engine.telemetry.simTimeSec;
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
          ahead.lateralX = engine.getAheadTramCenterX(ahead, ahead.s);
          ahead.tailLateralX = engine.getAheadTramCenterX(ahead, ahead.s - TRAM_LENGTH_M);
          continue;
        }

        if (phase === 'IN_TIROIR') {
          const branch = ahead.tiroirBranch ?? 1;
          ahead.speedMs = 0;
          ahead.braking = false;
          ahead.passengerCount = 0;
          ahead.lateralX = engine.getAheadTramCenterX(ahead, ahead.s);
          ahead.tailLateralX = engine.getAheadTramCenterX(ahead, ahead.s - TRAM_LENGTH_M);
          ahead.turnaroundTimer = Math.max(0, (ahead.turnaroundTimer ?? 0) - dt);

          // Si la rame est au tiroir origine (ex: issue du dépôt en NORTHBOUND)
          if (ahead.s <= 15) {
            const occ1 = engine.getOriginTiroirOccupant(1);
            const occ2 = engine.getOriginTiroirOccupant(2);
            if (occ1 && occ2) {
              const prioBranch = occ1.entrySimSec <= occ2.entrySimSec ? 1 : 2;
              if (branch === prioBranch && (ahead.turnaroundTimer ?? 0) > 1.5) {
                ahead.turnaroundTimer = 1.5;
              }
            }
            if (
              ahead.turnaroundTimer <= 0 &&
              engine.isOriginTiroirBranchExitOpen(branch, ahead.id)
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
          const termOcc1 = engine.getTerminusTiroirOccupant(targetTermS, 1);
          const termOcc2 = engine.getTerminusTiroirOccupant(targetTermS, 2);
          if (termOcc1 && termOcc2) {
            const prioBranch = termOcc1.entrySimSec <= termOcc2.entrySimSec ? 1 : 2;
            if (branch === prioBranch && (ahead.turnaroundTimer ?? 0) > 1.5) {
              ahead.turnaroundTimer = 1.5;
            }
          }

          if (ahead.retiringToOrlyDepot && engine.direction === 'SOUTHBOUND') {
            if (ahead.turnaroundTimer <= 3.5 && branch === 1) {
              if (engine.walk.insideTram && engine.walk.ridingTramId === ahead.id) {
                engine.walk.insideTram = false;
                engine.walk.ridingTramId = null;
                engine.walk.seated = false;
                engine.walk.seatKind = null;
                engine.walk.s = engine.routeLengthM - 15;
                engine.walk.x = 2.6;
                engine.walk.y = engine.getGroundElevationAt(engine.walk.s, engine.walk.x);
                engine.pushToast("Cette rame rentre au dépôt d'Orly — vous êtes descendu sur le quai.", 'INFO');
              }
              ahead.turnaroundPhase = 'TO_DEPOT';
              ahead.delayedReason = "Rentrée vers le dépôt d'Orly";
              ahead.destinationLabel = 'Dépôt Orly · HLP';
            }
            continue;
          }
          if (
            ahead.turnaroundTimer <= 0 &&
            engine.isTerminusTiroirBranchExitOpen(targetTermS, branch, ahead.id)
          ) {
            const newId = `opp-${engine.aiSeq++}`;
            if (engine.walk.insideTram && engine.walk.ridingTramId === ahead.id) {
              engine.walk.ridingTramId = newId;
            }
            const delayEst =
              aheadSchedTime - targetTermSt.scheduledArrivalSec + ahead.delayTimer;
            const retDep2 =
              ahead.returnDepartureSimSec ??
              engine.computeRegulatedDepartureSec(
                'TRACK2_FROM_TERMINUS',
                delayEst,
                targetTermS,
                22
              );
            const isRecTir2 = engine.lastTrack2RecoveryBatch;
            const recModeTir2 = isRecTir2
              ? (engine.recoveryAssignSeq++ % 2 === 0 ? 'RECOVER_HOLD' : 'RECOVER_SLOW')
              : 'NONE';
            const recStopsTir2 = isRecTir2 ? 2 + (engine.recoveryAssignSeq % 2) : 0;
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
          const depotTargetS = engine.routeLengthM + 495;
          const dist = Math.max(0, depotTargetS - ahead.s);
          const depotMaxMs = 6.4;
          if (dist <= 0.8) {
            engine.logPccDecision(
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
          ahead.lateralX = evaluateOrlyDepotBranchX(ahead.s, engine.routeLengthM, 'SOUTHBOUND');
          ahead.tailLateralX = evaluateOrlyDepotBranchX(
            ahead.s - TRAM_LENGTH_M,
            engine.routeLengthM,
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

        const isTrafficSuspendedHere = engine.isTrafficInterruptedAt(ahead.s);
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
        const aheadServedSt = ahead.lastServedStationId
          ? (engine.stationById.get(ahead.lastServedStationId) ?? null)
          : null;
        if (ahead.doorState === 'OPEN') {
          engine.aiDoorOpenElapsedMap.set(
            ahead.id,
            (engine.aiDoorOpenElapsedMap.get(ahead.id) ?? 0) + dt
          );
          if (!engine.isAiTramNoPassengers(ahead)) {
            ahead.passengerCount = stepAiOpenBoarding(
              engine,
              ahead.id,
              false,
              ahead.passengerCount,
              ahead.maxPassengers,
              aheadServedSt,
              dt
            );
          }
        }
        const aheadOpenElapsed = engine.aiDoorOpenElapsedMap.get(ahead.id) ?? 0;
        const aheadStillHasDemand =
          !engine.isAiTramNoPassengers(ahead) &&
          aheadServedSt !== null &&
          ahead.passengerCount < ahead.maxPassengers &&
          aheadServedSt.platformPassengers > 0 &&
          aheadOpenElapsed < 55;
        if (ahead.doorState === 'OPENING' && ahead.dwellTimer <= 4.8) {
          ahead.doorState = 'OPEN';
        } else if (ahead.doorState === 'OPEN' && ahead.dwellTimer <= 0) {
          if (aheadStillHasDemand) {
            ahead.dwellTimer = 0.8;
            continue;
          }
          if (prevAheadDwell > 0 && !engine.isAiTramNoPassengers(ahead)) {
            const blk = tryAiDoorCloseBlock(
              engine,
              ahead.id,
              `IA V1 #${ahead.id.replace('ahead-', '')}`,
              ahead.s,
              ahead.s - TRAM_LENGTH_M,
              ahead.lateralX ?? 0,
              ahead.passengerCount,
              ahead.maxPassengers,
              aheadServedSt,
              false
            );
            if (blk.blocked) {
              ahead.dwellTimer = blk.reopenDelaySec;
              ahead.delayedReason = blk.reason;
              continue;
            }
          }
          ahead.doorState = 'CLOSING';
          ahead.dwellTimer = 6.0;
          if (engine.sandbox.timeScale <= 20) {
            const sa = engine.getTramSpatialAudio(ahead.s, ahead.s - TRAM_LENGTH_M, ahead.lateralX ?? 0, 75);
            if (sa.gain > 0.04) audioEngine.playDoorChime(true, sa.gain, engine.sandbox.timeScale, sa.pan);
          }
          emitAiTramVoiceAnnouncement(
            engine,
            ahead.id,
            ahead.s,
            ahead.s - TRAM_LENGTH_M,
            ahead.lateralX ?? 0,
            true,
            'Attention à la fermeture automatique des portes, veuillez vous éloigner du seuil.',
            true
          );
        } else if (ahead.doorState === 'CLOSING' && ahead.dwellTimer <= 0) {
          ahead.dwellTimer = 0;
          ahead.doorState = 'CLOSED';
          ahead.plannedHoldSec = 0;
          engine.aiDoorOpenElapsedMap.delete(ahead.id);
          engine.aiDoorReopenCountMap.delete(ahead.id);
          engine.aiBoardingAccumMap.delete(ahead.id);
          if (
            ahead.delayedReason?.startsWith('Régulation SAEIV') ||
            ahead.delayedReason?.includes('blocage porte') ||
            ahead.delayedReason?.includes('Porte bloquée') ||
            ahead.delayedReason?.includes('Portes bloquées')
          ) {
            ahead.delayedReason = null;
          }
        }
        continue;
      }

      const isTrafficSuspendedHere = engine.isTrafficInterruptedAt(ahead.s);
      const approachingLocalStop =
        isTrafficSuspendedGlobal &&
        engine.interruptionZoneMinS !== null &&
        ahead.s < engine.interruptionZoneMinS &&
        ahead.s >= engine.interruptionZoneMinS - 75 &&
        !(
          engine.interruptionUpstreamTpId !== null &&
          ahead.shortTurnStationId === engine.interruptionUpstreamTpId
        );
      const interruptionStaging = isTrafficSuspendedHere || approachingLocalStop;
      if (interruptionStaging && (ahead.turnaroundPhase ?? 'NONE') !== 'NONE') {
        ahead.braking = ahead.speedMs > 0.2;
        ahead.speedMs = Math.max(0, ahead.speedMs - 1.5 * dt);
        ahead.s += ahead.speedMs * dt;
        ahead.delayedReason = 'Trafic interrompu (PCC)';
        ahead.lateralX = engine.getAheadTramCenterX(ahead, ahead.s);
        ahead.tailLateralX = engine.getAheadTramCenterX(ahead, ahead.s - TRAM_LENGTH_M);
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
          ahead.lateralX = engine.getAheadTramCenterX(ahead, ahead.s);
          ahead.tailLateralX = engine.getAheadTramCenterX(ahead, ahead.s - TRAM_LENGTH_M);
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
      if (ahead.retiringToOrlyDepot && engine.direction === 'SOUTHBOUND') {
        ahead.turnoutTargetS = targetTermS;
        ahead.useDiagonalTurnout = false;
      } else if (ahead.s >= swS - 210 && ahead.s < swS - 4) {
        ahead.turnoutTargetS = targetTermS;
        if (isProvisionalTerm) {
          ahead.useDiagonalTurnout = true;
        } else {
          const estArrSec =
            engine.telemetry.simTimeSec +
            Math.max(0, (targetTermS - ahead.s) / Math.max(4, ahead.speedMs || 7));
          ahead.useDiagonalTurnout = engine.shouldUseTerminusFastDiagonal(
            'TRACK2_FROM_TERMINUS',
            targetTermS,
            estArrSec,
            ahead.id,
            Boolean(ahead.retiringToOrlyDepot && engine.direction === 'SOUTHBOUND')
          );
        }
      }

      // Auto-nettoyage du saut d'arrêt une fois la station dépassée (> 14 m)
      if (ahead.skipNextStop && ahead.skipTargetStationId) {
        const skipSt = engine.stationById.get(ahead.skipTargetStationId);
        if (skipSt && ahead.s > skipSt.s + 14) {
          ahead.skipNextStop = false;
          ahead.skipTargetStationId = null;
          ahead.skipTargetStationName = null;
          engine.sielCache.clear();
        }
      }

      const aheadMu = engine.weather.adhesionMu;
      const aheadSafeDecel = Math.max(0.46, Math.min(1.05, 0.30 + aheadMu * 3.1));
      const aheadMaxBrakeDecel = Math.max(0.76, Math.min(1.48, 0.56 + aheadMu * 3.8));
      const aheadAccelRate = Math.max(0.68, Math.min(0.95, 0.58 + aheadMu * 1.6));
      const aheadLookaheadM = 420;

      // Prochaine station devant la rame
      let targetStopS: number | null = null;
      let targetStation: RouteStation | null = null;
      if (interruptionStaging) {
        const nearestIntSt = engine.findNearestStationAheadForInterruption(1, ahead.s, targetTermS);
        if (nearestIntSt) {
          targetStopS = nearestIntSt.s;
          targetStation = nearestIntSt;
        }
      } else {
        for (let i = 0; i < engine.stations.length; i++) {
          const st = engine.stations[i];
          if (st.s > targetTermS + 2) break;
          if (engine.isAiTramNoPassengers(ahead) && st.id !== targetTermSt.id) continue;
          if (
            ((ahead.skipNextStop && ahead.skipTargetStationId === st.id) ||
              engine.closedStationIds.has(st.id)) &&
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

      if (!engine.isAiTramNoPassengers(ahead) && ahead.speedMs > 0.5) {
        if (targetStation && targetStopS !== null) {
          const distToStop = targetStopS - ahead.s;
          if (
            distToStop >= 35 &&
            distToStop <= 135 &&
            engine.aiVoiceApproachMap.get(ahead.id) !== targetStation.id
          ) {
            engine.aiVoiceApproachMap.set(ahead.id, targetStation.id);
            const isTermHere =
              targetStation.order === engine.stations.length ||
              targetStation.id === provTermId ||
              (ahead.provisionalShortTurnS != null &&
                Math.abs(targetStation.s - ahead.provisionalShortTurnS) < 12);
            emitAiTramVoiceAnnouncement(
              engine,
              ahead.id,
              ahead.s,
              ahead.s - TRAM_LENGTH_M,
              ahead.lateralX ?? 0,
              false,
              `Arrivée prochaine à ${targetStation.name}.${isTermHere ? ' Terminus du tramway.' : formatAiConnSpeech(targetStation.connections)}`
            );
          }
        }
        if (ahead.lastServedStationId && engine.aiVoiceDepartMap.get(ahead.id) !== ahead.lastServedStationId) {
          const servedSt = engine.stationById.get(ahead.lastServedStationId);
          if (servedSt) {
            const distPast = ahead.s - servedSt.s;
            if (distPast >= 50 && distPast <= 160) {
              const servedIdx = engine.stations.findIndex((s) => s.id === servedSt.id);
              const nextSt =
                servedIdx >= 0 && servedIdx < engine.stations.length - 1
                  ? engine.stations[servedIdx + 1]
                  : null;
              if (nextSt) {
                engine.aiVoiceDepartMap.set(ahead.id, ahead.lastServedStationId);
                emitAiTramVoiceAnnouncement(
                  engine,
                  ahead.id,
                  ahead.s,
                  ahead.s - TRAM_LENGTH_M,
                  ahead.lateralX ?? 0,
                  false,
                  `Direction ${ahead.destinationLabel}. Prochain arrêt : ${nextSt.name}.${formatAiConnSpeech(nextSt.connections)}`
                );
              }
            }
          }
        }
      }

      // Signaux R17 fermés, aiguillage terminus fermé ou véhicules/incidents devant la rame IA
      let redIxStopS: number | null = null;
      let blockingIx: IntersectionState | null = null;
      let blockingScene: VisibleIncidentScene | null = null;
      for (const ix of engine.intersections) {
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
          engine.emergencyVehicleIxId === ix.id ||
          engine.blockingCarIxId === ix.id ||
          engine.openSignalStrandedIxId === ix.id;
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
        const diagBlocked = Boolean(ahead.useDiagonalTurnout) && !engine.isTrack2TerminusDepartureClear(targetTermS, ahead.id);
        const arrivalPlatBusy =
          !ahead.useDiagonalTurnout &&
          (engine.aheadTrams.some(
            (other) =>
              other.id !== ahead.id &&
              !other.useDiagonalTurnout &&
              other.turnaroundPhase !== 'TO_DEPOT' &&
              other.s >= targetTermS - 48 &&
              other.s - TRAM_LENGTH_M <= targetTermS + 2
          ) ||
            (!engine.tram.onDepartureTrack &&
              Math.abs(cabPos.cabAX) < 1.8 &&
              engine.tram.s >= targetTermS - 48 &&
              cabPos.cabBS <= targetTermS + 2));
        const sharedSwitchRed =
          engine.terminusSwitch &&
          Math.abs(engine.terminusSwitch.s - swS) < 15 &&
          engine.terminusSwitch.aspect === 'RED_HORIZONTAL';
        if (sharedSwitchRed || diagBlocked || arrivalPlatBusy) {
          const cand = Math.max(ahead.s, swS - 3);
          if (redIxStopS === null || cand < redIxStopS) {
            redIxStopS = cand;
            blockingIx = null;
          }
        }
      }
      for (const sc of engine.visibleIncidents) {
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
        const aheadStOcc = engine.isTrack1StationPlatformOccupied(targetStation, ahead.id);
        if (aheadStOcc) {
          const entryStopS = engine.getInterruptionStationEntryStopS(1, targetStation);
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
        const hazStop = engine.getInterruptionTrackHazardStopS(1, ahead.s, targetStopS, ahead.id);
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
      for (let j = 0; j < engine.aheadTrams.length; j++) {
        if (j === idx) continue;
        const other = engine.aheadTrams[j];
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

      let limitKmh = getSpeedLimitAt(engine.speedZones, ahead.s);
      if (engine.workZone && ahead.s >= engine.workZone.startS - 25 && ahead.s <= engine.workZone.endS) {
        limitKmh = Math.min(limitKmh, engine.workZone.limitKmh);
      }
      if (ahead.aiCautionSpeedKmh && (ahead.aiCautionTimer ?? 0) > 0) {
        limitKmh = Math.min(limitKmh, ahead.aiCautionSpeedKmh);
      }
      const aheadPaceCmd = ahead.paceMode ?? (engine.pccFastTramIds.has(ahead.id) ? 'CATCHUP' : 'NORMAL');
      if (aheadPaceCmd === 'SLOW') {
        limitKmh = Math.min(limitKmh, 30);
      }
      let effLimitMs = limitKmh / 3.6;
      for (const z of engine.speedZones) {
        if (z.startS > ahead.s && z.startS - ahead.s < aheadLookaheadM && z.limitKmh < limitKmh) {
          const dZone = z.startS - ahead.s;
          const approachMs = Math.sqrt((z.limitKmh / 3.6) ** 2 + 2 * aheadSafeDecel * dZone);
          effLimitMs = Math.min(effLimitMs, approachMs);
        }
      }
      if (engine.workZone && engine.workZone.startS > ahead.s && engine.workZone.startS - ahead.s < aheadLookaheadM) {
        const dw = engine.workZone.startS - ahead.s;
        const wzMs = Math.sqrt((engine.workZone.limitKmh / 3.6) ** 2 + 2 * aheadSafeDecel * dw);
        effLimitMs = Math.min(effLimitMs, wzMs);
      }

      const aheadSchedDelaySec =
        aheadSchedTime - getScheduledTimeAtPosition(engine.stations, ahead.s);
      let aheadLeaderGapM = 99999;
      let aheadLeaderDelayed = false;
      for (let j = 0; j < engine.aheadTrams.length; j++) {
        if (j === idx) continue;
        const other = engine.aheadTrams[j];
        if ((other.turnaroundPhase ?? 'NONE') !== 'NONE') continue;
        if (other.s > ahead.s) {
          const gM = Math.max(0, other.s - TRAM_LENGTH_M - ahead.s);
          if (gM < aheadLeaderGapM) aheadLeaderGapM = gM;
          if (other.s - ahead.s <= 2600) {
            const otherDelay =
              engine.telemetry.simTimeSec +
              other.scheduleLeadSec -
              getScheduledTimeAtPosition(engine.stations, other.s);
            if (other.delayTimer > 8 || otherDelay > headwaySec * 0.45) {
              aheadLeaderDelayed = true;
            }
          }
        }
      }
      if (engine.tram.activeCab === 'A' && Math.abs(cabPos.cabBX) < 1.8 && cabPos.cabBS > ahead.s) {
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
        ((isLineDisrupted || engine.lineDisruption !== null) && aheadLeaderDelayed && aheadSchedDelaySec >= -15);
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
      if (aheadPaceCmd === 'CATCHUP' || engine.pccFastTramIds.has(ahead.id)) {
        aheadPaceFactor = Math.max(aheadPaceFactor, 1.06);
      }
      const aiStyleScale =
        engine.sandbox.aiDrivingStyle === 'SPORT'
          ? 1.09
          : engine.sandbox.aiDrivingStyle === 'ECO'
            ? 0.90
            : 1.0;
      let maxSpeedMs = effLimitMs * aheadPaceFactor * aiStyleScale;
      if (aheadPaceCmd !== 'CATCHUP' && !engine.pccFastTramIds.has(ahead.id) && aheadSchedDelaySec < -15) {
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
            (engine.openSignalStrandedIxId === blockingIx.id ||
              engine.blockingCarIxId === blockingIx.id ||
              (blockingIx.faultTimer ?? 0) > 0)));
      if (isStoppedAtSignalIncident) {
        ahead.signalWaitSec = (ahead.signalWaitSec ?? 0) + dt;
        const waitThresh = (blockingIx?.faultTimer ?? 0) > 0 ? 2.8 : 2.0;
        if (ahead.signalWaitSec >= waitThresh) {
          const res = engine.resolveBotBlockedSituation(tramLabel, ahead.s, blockingIx, blockingScene);
          if (res) {
            if (res.clearedWait) ahead.signalWaitSec = 0;
            if (res.delayTimerDelta > 0) ahead.delayTimer = res.delayTimerDelta;
            if (res.delayedReason !== undefined) ahead.delayedReason = res.delayedReason;
            if (res.aiIncidentChoice !== undefined) ahead.aiIncidentChoice = res.aiIncidentChoice;
            if (res.aiCautionSpeedKmh !== undefined) ahead.aiCautionSpeedKmh = res.aiCautionSpeedKmh;
            if (res.aiCautionTimer !== undefined) ahead.aiCautionTimer = res.aiCautionTimer;
          }
        }
      } else if (
        blockingIx !== null &&
        redIxStopS !== null &&
        redIxStopS - ahead.s <= 2.4 &&
        ahead.speedMs < 0.25 &&
        ahead.doorState === 'CLOSED' &&
        blockingIx.r17 === 'HORIZONTAL' &&
        !blockingIx.sacDiamond &&
        !engine.isTrafficInterruptedAt(blockingIx.s) &&
        (blockingIx.faultTimer ?? 0) <= 0
      ) {
        ahead.signalWaitSec = (ahead.signalWaitSec ?? 0) + dt;
        if (ahead.signalWaitSec >= 4.5) {
          engine.forceSignalDetectionAtCab(blockingIx, true, true, tramLabel);
          ahead.signalWaitSec = 0;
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
            ahead.lateralX = engine.getAheadTramCenterX(ahead, ahead.s);
            ahead.tailLateralX = engine.getAheadTramCenterX(ahead, ahead.s - TRAM_LENGTH_M);
            continue;
          }
          const prevSpdMs = ahead.speedMs;
          ahead.s = Math.min(targetStopS! + 4, Math.max(targetStopS!, ahead.s));
          ahead.speedMs = 0;
          ahead.braking = false;
          ahead.doorState = 'OPENING';
          ahead.lastServedStationId = targetStation!.id;
          if (engine.sandbox.timeScale <= 20) {
            const sa = engine.getTramSpatialAudio(ahead.s, ahead.s - TRAM_LENGTH_M, ahead.lateralX ?? 0, 75);
            if (sa.gain > 0.04) {
              if (prevSpdMs > 0.3 && engine.sandbox.timeScale <= 8) audioEngine.playBrakeStopSqueak(sa.gain * 0.7, sa.pan);
              audioEngine.playDoorChime(false, sa.gain, engine.sandbox.timeScale, sa.pan);
            }
          }

          const isAheadProvHere =
            targetStation!.id === provTermId ||
            (ahead.provisionalShortTurnS != null &&
              Math.abs(targetStation!.s - ahead.provisionalShortTurnS) < 12);
          const isAheadFinalTerm = targetStation!.order === engine.stations.length;
          const isFinal = isAheadFinalTerm || isAheadProvHere;
          emitAiTramVoiceAnnouncement(
            engine,
            ahead.id,
            ahead.s,
            ahead.s - TRAM_LENGTH_M,
            ahead.lateralX ?? 0,
            true,
            isAheadFinalTerm
              ? `Terminus ${targetStation!.name}. Tous les voyageurs sont invités à descendre. Merci d'avoir voyagé sur le réseau.`
              : isAheadProvHere
                ? `Terminus provisoire ${targetStation!.name}. Tous les voyageurs sont invités à descendre.`
                : `${targetStation!.name}.${formatAiConnSpeech(targetStation!.connections)}`
          );
          if (isFinal) {
            const diagReturnAtPlat = Boolean(
              !(ahead.retiringToOrlyDepot && engine.direction === 'SOUTHBOUND') &&
                (ahead.useDiagonalTurnout || isProvisionalTerm)
            );
            const delayEst = aheadSchedTime - targetStation!.scheduledArrivalSec + ahead.delayTimer;
            if (diagReturnAtPlat) {
              // Retournement en diagonale : un seul arrêt pour descente puis montée sur place avant départ en sens inverse
              const newId = `opp-${engine.aiSeq++}`;
              if (engine.walk.insideTram && engine.walk.ridingTramId === ahead.id) {
                engine.walk.ridingTramId = newId;
              }
              const depSec = isProvisionalTerm
                ? engine.telemetry.simTimeSec + 16
                : engine.computeRegulatedDepartureSec(
                    'TRACK2_FROM_TERMINUS',
                    delayEst,
                    targetStation!.s,
                    18
                  );
              const isRec2 = !isProvisionalTerm && engine.lastTrack2RecoveryBatch;
              const recMode2 = isRec2
                ? (engine.recoveryAssignSeq++ % 2 === 0 ? 'RECOVER_HOLD' : 'RECOVER_SLOW')
                : 'NONE';
              const recStops2 = isRec2 ? 2 + (engine.recoveryAssignSeq % 2) : 0;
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
              ? engine.telemetry.simTimeSec + 16
              : engine.computeRegulatedDepartureSec(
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
            const remPlatAfter = Math.max(0, targetStation!.platformPassengers - boarded);
            targetStation!.lastServedSimSec = engine.telemetry.simTimeSec;
            engine.refreshStationDynamicMeta(targetStation!);
            engine.aiDoorOpenElapsedMap.set(ahead.id, 0);
            engine.aiDoorReopenCountMap.set(ahead.id, 0);
            engine.aiBoardingAccumMap.set(ahead.id, 0);

            const isFastAhead = aheadPaceCmd === 'CATCHUP' || engine.pccFastTramIds.has(ahead.id);
            const baseDwell = computeAiFullBoardDwellSec({
              alighting,
              boarding: boarded,
              remainingPlatformPassengers: remPlatAfter,
              isCatchup: isFastAhead || aheadSchedDelaySec > 22 || aheadCrowdCatchup,
            });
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
            const minDwellAhead = Math.max(0, engine.sandbox.minStationDwellSec ?? 0);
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

            const incOutcome = engine.rollBotStationIncident(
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
          ahead.lateralX = engine.getAheadTramCenterX(ahead, ahead.s);
          ahead.tailLateralX = engine.getAheadTramCenterX(ahead, ahead.s - TRAM_LENGTH_M);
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
      ahead.lateralX = engine.getAheadTramCenterX(ahead, ahead.s);
      ahead.tailLateralX = engine.getAheadTramCenterX(ahead, ahead.s - TRAM_LENGTH_M);
    }

    if (convertedToOppIds.size > 0) {
      engine.aheadTrams = engine.aheadTrams.filter((a) => !convertedToOppIds.has(a.id));
    }
    if (newlyConvertedOpp.length > 0) {
      engine.oppositeTrams.push(...newlyConvertedOpp);
    }

    // Synthèse des incidents actifs (hors blocage porte joueur, sans immobilisation par proximité d'une autre rame)
    let closestGap: number | null = null;
    let closestReason: string | null = null;
    let closestDelaySec = 0;
    if (engine.tram.activeCab === 'A' && !engine.tram.onDepartureTrack) {
      for (const ahead of engine.aheadTrams) {
        if (
          Math.abs((ahead.lateralX ?? 0) - engine.tram.lateralX) < 1.8 &&
          ahead.s > engine.tram.s
        ) {
          const gap = ahead.s - TRAM_LENGTH_M - engine.tram.s;
          if (closestGap === null || gap < closestGap) {
            closestGap = gap;
            closestReason = ahead.delayedReason;
            closestDelaySec = ahead.delayTimer;
          }
        }
      }
    }

    const activeFaultIx = engine.intersections.find(
      (ix) =>
        (ix.faultTimer ?? 0) > 0 &&
        ix.s - engine.tram.s >= -2 &&
        ix.s - engine.tram.s < 160
    );

    if (engine.tram.blockedDoorIndex === null && !engine.tram.doorManualFixNeeded) {
      if (engine.pccRegulation.mode === 'TRAFFIC_INTERRUPTED') {
        const remSec = Math.ceil(engine.pccRegulation.interruptionRemainingSec);
        const remStr =
          remSec >= 60
            ? `~${Math.floor(remSec / 60)}m ${String(remSec % 60).padStart(2, '0')}s`
            : `${remSec} s`;
        engine.activeIncident = engine.isTrafficInterruptedAt(engine.tram.s)
          ? `TRAFIC INTERROMPU (PCC) : ${engine.pccRegulation.reason ?? 'Incident ligne'} · ${remStr}`
          : `TRAFIC INTERROMPU LOCALEMENT : ${engine.pccRegulation.reason ?? 'Incident secteur'} · ${remStr} (Votre secteur circule)`;
      } else if (engine.tram.passengerAlarmActive) {
        engine.activeIncident = 'Alarme voyageur : arrêtez la rame et acquittez (VACMA/PCC)';
      } else if (engine.openSignalStrandedIxId) {
        const sIx = engine.intersections.find((i) => i.id === engine.openSignalStrandedIxId);
        engine.activeIncident = `Véhicule immobilisé sur rails (${sIx?.name ?? 'carrefour'}) — Klaxonnez (H) !`;
      } else if (engine.emergencyVehicleIxId) {
        const eIx = engine.intersections.find((i) => i.id === engine.emergencyVehicleIxId);
        engine.activeIncident = `Véhicule prioritaire (SAMU/Pompiers) à ${eIx?.name ?? 'carrefour'}`;
      } else if (engine.blockingCarIxId) {
        const bIx = engine.intersections.find((i) => i.id === engine.blockingCarIxId);
        engine.activeIncident = `Véhicule empiète gabarit (${bIx?.name ?? 'carrefour'}) — Gong (G) / Klaxon (H)`;
      } else if (activeFaultIx) {
        engine.activeIncident = `Perturbation signalisation (${activeFaultIx.name}) — ${Math.ceil(activeFaultIx.faultTimer!)} s (Radio R)`;
      } else if (engine.pendingStationIntervention) {
        engine.activeIncident = `${engine.pendingStationIntervention.title} — Secours attendus à ${engine.pendingStationIntervention.stationName}`;
      } else if (engine.workZone && engine.tram.s >= engine.workZone.startS - 140 && engine.tram.s <= engine.workZone.endS) {
        engine.activeIncident = `Chantier voie (${engine.workZone.limitKmh} km/h max) : ${engine.workZone.reason}`;
      } else if (closestGap !== null && closestGap < 160 && closestReason) {
        engine.activeIncident = `${closestReason} (${Math.round(Math.max(0, closestGap))} m · ~${Math.ceil(closestDelaySec)} s)`;
      } else if (closestGap !== null && closestGap < 85) {
        engine.activeIncident = `Rame devant à ${Math.round(Math.max(0, closestGap))} m — Ralentissez`;
      } else if (engine.pccRegulation.mode === 'PROVISIONAL_TERMINUS') {
        engine.activeIncident = `Régulation PCC : Terminus provisoire à ${engine.pccRegulation.provisionalTerminusName}`;
      } else {
        engine.activeIncident = null;
      }
    }
  }
