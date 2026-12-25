/**
 * Rôle : Gère la grille horaire, l'heure de simulation, les retards/avances, le renouvellement dynamique des voyageurs à quai et le calcul des afficheurs SIEL/destinations.
 * Lit : engine (tram, stations, aheadTrams, oppositeTrams, startMinuteOfDay, sandbox), passengerDemandModel, signalStateMachine, collisionProcedure, lineRegistry, t9LineData.
 * Modifie : engine.stations (voyageurs en attente par sens, horaires), engine.sielCache, engine.telemetry (retards) et les annonces vocales de station.
 * Ne doit pas : Dessiner sur un canvas, appeler React ou modifier la vitesse physique du tramway.
 */
import type { TramSimulationEngine } from '../tramEngine';
import {
  getServiceModeDisplayLabel,
  isNoPassengersServiceMode,
} from '../collisionProcedure';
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
  computeArrivingPassengersPerTick,
  computeSeedPlatformPassengers,
  getPassengerDemandProfile,
} from '../passengerDemandModel';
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

export function computeHeadwayNeighborsImpl(engine: TramSimulationEngine, track: 1 | 2, selfId: string, selfS: number) : {
    gapFrontSec: number | null;
    gapFrontM: number;
    gapBackSec: number | null;
    leaderDelaySec: number;
  } {
    const cabPos = engine.getCabWorldPositions();
    let leaderS: number | null = null;
    let leaderDelaySec = 0;
    let followerS: number | null = null;

    if (track === 1) {
      for (const a of engine.aheadTrams) {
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
        !engine.evacuatedEmptyRun &&
        engine.tram.activeCab === 'A' &&
        Math.abs(cabPos.cabAX) < 1.8 &&
        (engine.tram.terminusPhase === 'NONE' || engine.tram.terminusPhase === 'RETURN_READY')
      ) {
        if (engine.tram.s > selfS) {
          if (leaderS === null || engine.tram.s < leaderS) {
            leaderS = engine.tram.s;
            leaderDelaySec = engine.computeRawPlayerScheduleDelaySec();
          }
        } else if (engine.tram.s < selfS) {
          if (followerS === null || engine.tram.s > followerS) {
            followerS = engine.tram.s;
          }
        }
      }
      const selfSched = getScheduledTimeAtPosition(engine.stations, selfS);
      const gapFrontSec =
        leaderS !== null
          ? Math.max(0, getScheduledTimeAtPosition(engine.stations, leaderS) - selfSched)
          : null;
      const gapBackSec =
        followerS !== null
          ? Math.max(0, selfSched - getScheduledTimeAtPosition(engine.stations, followerS))
          : null;
      const gapFrontM =
        leaderS !== null ? Math.max(0, leaderS - TRAM_LENGTH_M - selfS) : 99999;
      return { gapFrontSec, gapFrontM, gapBackSec, leaderDelaySec };
    }

    for (const o of engine.oppositeTrams) {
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
      !engine.evacuatedEmptyRun &&
      engine.tram.activeCab === 'B' &&
      cabPos.cabBX < -1.8 &&
      (engine.tram.terminusPhase === 'NONE' || engine.tram.terminusPhase === 'RETURN_READY')
    ) {
      if (engine.tram.s < selfS) {
        if (leaderS === null || engine.tram.s > leaderS) {
          leaderS = engine.tram.s;
          leaderDelaySec = engine.computeRawPlayerScheduleDelaySec();
        }
      } else if (engine.tram.s > selfS) {
        if (followerS === null || engine.tram.s < followerS) {
          followerS = engine.tram.s;
        }
      }
    }
    const selfElapsed = engine.getOppScheduleElapsedAt(selfS);
    const gapFrontSec =
      leaderS !== null
        ? Math.max(0, selfElapsed - engine.getOppScheduleElapsedAt(leaderS))
        : null;
    const gapBackSec =
      followerS !== null
        ? Math.max(0, engine.getOppScheduleElapsedAt(followerS) - selfElapsed)
        : null;
    const gapFrontM =
      leaderS !== null ? Math.max(0, selfS - (leaderS + TRAM_LENGTH_M)) : 99999;
    return { gapFrontSec, gapFrontM, gapBackSec, leaderDelaySec };
  }

export function roundDelayToMinuteSecImpl(engine: TramSimulationEngine, sec: number) : number {
    const rounded = Math.round(sec / 60) * 60;
    return rounded === 0 ? 0 : rounded;
  }

export function computeEffectiveSpacingDelaySecImpl(engine: TramSimulationEngine, rawDelaySec: number, gapFrontSec: number | null, hwSec: number) : number {
    if (gapFrontSec !== null && gapFrontSec > hwSec + 55) {
      return engine.roundDelayToMinuteSec(Math.max(rawDelaySec, gapFrontSec - hwSec));
    }
    return engine.roundDelayToMinuteSec(rawDelaySec);
  }

export function computeRawPlayerScheduleDelaySecImpl(engine: TramSimulationEngine) : number {
    if (engine.tram.activeCab === 'B') {
      const atDepartureWait =
        engine.tram.terminusPhase === 'IN_TIROIR' ||
        engine.tram.terminusPhase === 'SHUNT_TO_DEPARTURE' ||
        engine.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM';
      if (atDepartureWait && engine.tram.returnDepartureSimSec !== null) {
        return Math.round(engine.telemetry.simTimeSec - engine.tram.returnDepartureSimSec);
      }
      const atPlatform = engine.findPlatformAtTram();
      if (atPlatform) {
        const sched = engine.returnSchedule[atPlatform.order - 1];
        if (sched) {
          return Math.round(engine.telemetry.simTimeSec - sched.arrivalSec);
        }
      }
      const nextSt = engine.stations[engine.nextStationIndex];
      const nextSched = nextSt ? engine.returnSchedule[nextSt.order - 1] : undefined;
      if (nextSt && nextSched) {
        const targetS = nextSt.s - engine.getTramLengthM();
        const distLeft = Math.max(0, engine.tram.s - targetS);
        const estCruiseSpeed = Math.max(8.5, engine.tram.speedMs);
        const estEta = engine.telemetry.simTimeSec + distLeft / estCruiseSpeed;
        return Math.round(estEta - nextSched.arrivalSec);
      }
      if (engine.tram.returnDepartureSimSec !== null) {
        return Math.round(engine.telemetry.simTimeSec - engine.tram.returnDepartureSimSec);
      }
      return 0;
    }
    if (engine.evacuatedEmptyRun) {
      const term = engine.getActiveTerminusStation();
      const distLeft = Math.max(0, term.s - engine.tram.s);
      const estCruiseSpeed = Math.max(9.0, engine.tram.speedMs);
      return Math.round(engine.telemetry.simTimeSec + distLeft / estCruiseSpeed - term.scheduledArrivalSec);
    }
    if (engine.tram.activeCab === 'A' && (engine.tram.terminusPhase === 'FROM_DEPOT' || engine.tram.s < -10)) {
      return 0;
    }
    const atPlatform = engine.findPlatformAtTram();
    if (atPlatform) {
      return Math.round(engine.telemetry.simTimeSec + engine.playerScheduleShiftSec - atPlatform.scheduledArrivalSec);
    }
    const nextSt = engine.stations[engine.nextStationIndex];
    if (!nextSt) {
      return 0;
    }
    const distLeft = Math.max(0, nextSt.s - engine.tram.s);
    const estCruiseSpeed = Math.max(8.5, engine.tram.speedMs);
    const estEta = engine.telemetry.simTimeSec + engine.playerScheduleShiftSec + distLeft / estCruiseSpeed;
    return Math.round(estEta - nextSt.scheduledArrivalSec);
  }

export function computeCurrentDelaySecondsImpl(engine: TramSimulationEngine) : number {
    const nowSec = engine.telemetry.simTimeSec;
    if (
      Math.abs(nowSec - engine.cachedPlayerDelaySimSec) < 1.5 &&
      Math.abs(engine.tram.s - engine.cachedPlayerDelayS) < 25 &&
      engine.tram.activeCab === engine.cachedPlayerDelayCab
    ) {
      return engine.cachedPlayerDelaySec;
    }
    const rawDelay = engine.computeRawPlayerScheduleDelaySec();
    let result: number;
    if (engine.evacuatedEmptyRun || engine.isSingleTrack) {
      result = engine.roundDelayToMinuteSec(rawDelay);
    } else if (engine.tram.activeCab === 'A' && (engine.tram.terminusPhase === 'FROM_DEPOT' || engine.tram.s < -10)) {
      result = 0;
    } else {
      const hwSec = engine.getEffectiveHeadwayPhysicalSec();
      const depHoleThresh = 55;
      if (engine.tram.terminusPhase === 'NONE' || engine.tram.terminusPhase === 'RETURN_READY') {
        const track: 1 | 2 = engine.tram.activeCab === 'B' ? 2 : 1;
        const { gapFrontSec } = engine.computeHeadwayNeighbors(track, 'PLAYER', engine.tram.s);
        const spacingExcessSec =
          gapFrontSec !== null && gapFrontSec > hwSec + depHoleThresh
            ? gapFrontSec - hwSec
            : -Infinity;
        result = engine.roundDelayToMinuteSec(Math.max(rawDelay, spacingExcessSec));
      } else if (
        engine.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM' ||
        engine.tram.terminusPhase === 'IN_TIROIR' ||
        engine.tram.terminusPhase === 'SHUNT_TO_DEPARTURE'
      ) {
        const lastDep =
          engine.tram.activeCab === 'B'
            ? engine.lastTrack2DepartSimSec
            : engine.lastTrack1DepartSimSec;
        const sinceLastDep = nowSec - lastDep;
        if (sinceLastDep > hwSec + depHoleThresh) {
          result = engine.roundDelayToMinuteSec(
            Math.max(rawDelay, sinceLastDep - hwSec)
          );
        } else {
          result = engine.roundDelayToMinuteSec(rawDelay);
        }
      } else {
        result = engine.roundDelayToMinuteSec(rawDelay);
      }
    }
    engine.cachedPlayerDelaySec = result;
    engine.cachedPlayerDelaySimSec = nowSec;
    engine.cachedPlayerDelayS = engine.tram.s;
    engine.cachedPlayerDelayCab = engine.tram.activeCab;
    return result;
  }

export function isPlayerNoPassengersImpl(engine: TramSimulationEngine) : boolean {
    const phase = engine.tram.terminusPhase ?? 'NONE';
    return Boolean(
      !engine.tram.powered ||
      isNoPassengersServiceMode(engine.tram.serviceMode) ||
      engine.evacuatedEmptyRun ||
      phase === 'SHUNT_TO_TIROIR' ||
      phase === 'IN_TIROIR' ||
      phase === 'TO_DEPOT' ||
      phase === 'FROM_DEPOT' ||
      engine.tram.damaged ||
      (engine.accidentRecovery?.active &&
        engine.accidentRecovery.involvingPlayer &&
        engine.accidentRecovery.step !== 'INSPECT_OUTSIDE' &&
        engine.accidentRecovery.step !== 'ASSESS_AND_EVACUATE')
    );
  }

export function getPlayerNoPassengersDisplayImpl(engine: TramSimulationEngine) : string | null {
    const manualLabel = getServiceModeDisplayLabel(engine.tram.serviceMode);
    if (manualLabel) return manualLabel;
    const phase = engine.tram.terminusPhase ?? 'NONE';
    if (!engine.tram.powered) return 'HORS SERVICE';
    if (engine.tram.damaged || (engine.accidentRecovery?.active && engine.accidentRecovery.involvingPlayer && engine.accidentRecovery.severity === 'SEVERE')) {
      return 'HORS SERVICE · DÉPÔT';
    }
    if (
      phase === 'TO_DEPOT' ||
      (engine.playerLockedToOrlyDepot && (phase === 'SHUNT_TO_TIROIR' || phase === 'IN_TIROIR'))
    ) {
      return 'SANS VOYAGEURS · DÉPÔT';
    }
    if (
      engine.evacuatedEmptyRun ||
      phase === 'FROM_DEPOT' ||
      phase === 'SHUNT_TO_TIROIR' ||
      phase === 'IN_TIROIR'
    ) {
      return 'SANS VOYAGEURS';
    }
    return null;
  }

export function isAiTramNoPassengersImpl(engine: TramSimulationEngine, ai: AheadTram | OppositeTram) : boolean {
    const phase = ai.turnaroundPhase ?? 'NONE';
    return Boolean(
      ai.inInterruptedZone ||
      ai.damaged ||
      phase === 'SHUNT_TO_TIROIR' ||
      phase === 'IN_TIROIR' ||
      phase === 'TO_DEPOT' ||
      phase === 'FROM_DEPOT' ||
      /sans voyageur|hors service/i.test(ai.destinationLabel ?? '')
    );
  }

export function getAiNoPassengersDisplayImpl(engine: TramSimulationEngine, ai: AheadTram | OppositeTram) : string | null {
    if (!engine.isAiTramNoPassengers(ai)) return null;
    const phase = ai.turnaroundPhase ?? 'NONE';
    if (ai.damaged) return 'HORS SERVICE';
    if (phase === 'TO_DEPOT') {
      return 'SANS VOYAGEURS · DÉPÔT';
    }
    if (phase === 'SHUNT_TO_TIROIR' || phase === 'IN_TIROIR') {
      return ai.retiringToOrlyDepot ? 'SANS VOYAGEURS · DÉPÔT' : 'SANS VOYAGEURS';
    }
    return 'SANS VOYAGEURS';
  }

export function getPlayerDestinationInfoImpl(engine: TramSimulationEngine) : {
    station: RouteStation;
    label: string;
    isShortTurn: boolean;
  } {
    if (engine.playerLockedToOrlyDepot && !engine.isSingleTrack) {
      const orlyDepotStation =
        engine.direction === 'SOUTHBOUND'
          ? engine.stations[engine.stations.length - 1]
          : engine.stations[0];
      return {
        station: orlyDepotStation,
        label: 'Dépôt d’Orly · Fin de service',
        isShortTurn: false,
      };
    }

    const manualMode = engine.tram.serviceMode;
    const useForward =
      manualMode === 'COMMERCIAL_FWD'
        ? true
        : manualMode === 'COMMERCIAL_REV'
          ? false
          : engine.tram.activeCab === 'A';

    if (useForward) {
      if (engine.playerShortTurnStationId) {
        const playerTp = engine.stationById.get(engine.playerShortTurnStationId);
        if (
          playerTp &&
          (engine.pccRegulation.provisionalTerminusS === null ||
            playerTp.s <= engine.pccRegulation.provisionalTerminusS)
        ) {
          return {
            station: playerTp,
            label: `Terminus prov. ${engine.getCanonicalStationDest(playerTp)}`,
            isShortTurn: true,
          };
        }
      }
      const lineTerm = engine.getLineTerminusStation();
      return {
        station: lineTerm,
        label: engine.getCanonicalForwardDest(),
        isShortTurn: Boolean(engine.pccRegulation.provisionalTerminusId),
      };
    }

    if (engine.playerShortTurnStationId) {
      const playerTp = engine.stationById.get(engine.playerShortTurnStationId);
      if (playerTp) {
        return {
          station: playerTp,
          label: `Terminus prov. ${engine.getCanonicalStationDest(playerTp)}`,
          isShortTurn: true,
        };
      }
    }
    const originSt = engine.stations[0];
    return {
      station: originSt,
      label: engine.getCanonicalReverseDest(),
      isShortTurn: false,
    };
  }

export function findPlatformAtTramImpl(engine: TramSimulationEngine) : RouteStation | null {
    const stations = engine.stations;
    const len = stations.length;
    if (len === 0) return null;
    const isCabB = engine.tram.activeCab === 'B';
    const queryS = isCabB ? engine.tram.s + engine.getTramLengthM() : engine.tram.s;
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

export function refreshStationDynamicMetaImpl(engine: TramSimulationEngine, st: RouteStation) {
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

export function seedInitialStationPassengersImpl(engine: TramSimulationEngine, startStationIdx: number) {
    const clockMult = engine.getClockMultiplier();
    const headwayClockSec = engine.getHeadwayMinutes() * 60;
    const headwayPhysicalSec = engine.getEffectiveHeadwayPhysicalSec();
    const hour = engine.getCurrentHourDecimal();
    const demandProfile = getPassengerDemandProfile(hour);
    const lastIdx = engine.stations.length - 1;

    for (let i = 0; i < engine.stations.length; i++) {
      const st = engine.stations[i];
      st.paxAccumOppTimerSec = st.paxAccumOppTimerSec ?? 0;

      // Temps écoulé depuis le passage du tram IA précédent sur cette station (Voie 1 & Voie 2)
      let bestGapSec = headwayPhysicalSec * (0.65 + (i % 3) * 0.12);
      for (const ahead of engine.aheadTrams) {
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
      for (const opp of engine.oppositeTrams) {
        if (opp.s <= oppStopS) {
          const distPast = oppStopS - opp.s;
          const timeSincePass = distPast / 7.2;
          if (timeSincePass < bestOppGapSec) {
            bestOppGapSec = timeSincePass;
          }
        }
      }

      // Direction 1 (Voie 1) : 0 sur le quai d'arrivée du terminus final
      if (i === lastIdx) {
        st.platformPassengers = 0;
        st.lastServedSimSec = -headwayPhysicalSec * 0.5;
      } else if (i === startStationIdx) {
        const intervals30s = Math.max(4, (headwayClockSec / 30) * 0.92);
        st.platformPassengers = Math.min(
          320,
          Math.round(st.paxPer30Sec * intervals30s * demandProfile.rateMultiplier)
        );
        st.lastServedSimSec = -headwayPhysicalSec;
      } else {
        st.platformPassengers = computeSeedPlatformPassengers(
          st.paxPer30Sec,
          bestGapSec,
          clockMult,
          hour,
          0.9 + Math.random() * 0.2,
          320
        );
        st.lastServedSimSec = -bestGapSec;
      }

      // Direction 2 (Voie 2) : 0 sur le quai d'arrivée du terminus origine
      if (i === 0) {
        st.oppositePlatformPassengers = 0;
        st.lastServedOppSimSec = -headwayPhysicalSec * 0.5;
      } else if (i === lastIdx) {
        const intervals30s = Math.max(4, (headwayClockSec / 30) * 0.9);
        st.oppositePlatformPassengers = Math.min(
          320,
          Math.round(st.paxPer30Sec * intervals30s * demandProfile.rateMultiplier)
        );
        st.lastServedOppSimSec = -headwayPhysicalSec;
      } else {
        st.oppositePlatformPassengers = computeSeedPlatformPassengers(
          st.paxPer30Sec,
          bestOppGapSec,
          clockMult,
          hour,
          0.9 + Math.random() * 0.2,
          320
        );
        st.lastServedOppSimSec = -bestOppGapSec;
      }

      engine.refreshStationDynamicMeta(st);
    }
  }

export function serveStationArrivalImpl(engine: TramSimulationEngine, station: RouteStation) {
    const activeTerm = engine.getActiveTerminusStation();
    const isCabB = engine.tram.activeCab === 'B';
    const isCabBTp = isCabB && station.id === engine.playerShortTurnStationId;
    const isArrivalTerminus =
      (station.id === activeTerm.id && !isCabB) || ((station.order === 1 || isCabBTp) && isCabB);
    const alreadyServed = isCabB ? engine.returnServedIds.has(station.id) : station.served;

    const isNoPaxMode = engine.isPlayerNoPassengers();
    if (isArrivalTerminus || isNoPaxMode) {
      engine.activeStopAlightLeft = Math.max(engine.activeStopAlightLeft, engine.tram.passengerCount);
      const isSingleStopDiag =
        !isNoPaxMode &&
        (engine.tram.onDepartureTrack ||
          isCabBTp ||
          (!isCabB && station.id === engine.playerShortTurnStationId));
      if (isSingleStopDiag) {
        if (isCabB) {
          if ((station.oppositePlatformPassengers ?? 0) < 14) {
            station.oppositePlatformPassengers = 18 + Math.floor(Math.random() * 18);
          }
        } else if (station.platformPassengers < 14) {
          station.platformPassengers = 18 + Math.floor(Math.random() * 18);
        }
      } else if (!isNoPaxMode) {
        if (isCabB) {
          station.oppositePlatformPassengers = 0;
        } else {
          station.platformPassengers = 0;
        }
      }
      engine.refreshStationDynamicMeta(station);
    }

    if (!alreadyServed) {
      engine.stationDoorFailCount = 0;
      if (isCabB) {
        engine.returnServedIds.add(station.id);
      } else {
        station.served = true;
      }
      station.actualArrivalSec = engine.telemetry.simTimeSec;
      const targetStopS = isCabB ? station.s - engine.getTramLengthM() : station.s;
      const errM = Math.round((engine.tram.s - targetStopS) * 10) / 10;
      station.stopErrorM = errM;
      engine.telemetry.stationsServed += 1;
      engine.telemetry.stopErrorSumM += Math.abs(errM);
      engine.telemetry.precisionStopsCount += 1;

      if (Math.abs(errM) <= 0.85 && station.order > 1 && station.id !== activeTerm.id) {
        engine.telemetry.comfortScore = Math.min(100, engine.telemetry.comfortScore + 1);
        if (engine.tram.controlMode === 'DRIVING') {
          audioEngine.playPrecisionStopChime();
        }
        engine.pushToast(`Arrêt précis à quai (±${Math.abs(errM).toFixed(1)} m) !`, 'INFO');
      }

      if (!isNoPaxMode) {
        const schedArr = isCabB
          ? (engine.returnSchedule[station.order - 1]?.arrivalSec ?? station.scheduledArrivalSec)
          : station.scheduledArrivalSec;
        const delta = engine.telemetry.simTimeSec - schedArr;
        if (delta > 35) {
          engine.telemetry.punctualityScore = Math.max(40, engine.telemetry.punctualityScore - 2.5);
        } else if (delta < -20) {
          engine.telemetry.punctualityScore = Math.max(50, engine.telemetry.punctualityScore - 1.5);
        }
      }

      // Descente réaliste selon la taille de station (ou totale au terminus d'arrivée final / provisoire / sans voyageurs)
      if (isArrivalTerminus || isNoPaxMode) {
        engine.activeStopAlightLeft = engine.tram.passengerCount;
      } else {
        const isMajorHub = station.connections.length > 0 || station.paxPer30Sec >= 7;
        const alightFrac = isMajorHub
          ? 0.24 + Math.random() * 0.14
          : 0.08 + Math.random() * 0.09;
        engine.activeStopAlightLeft = Math.min(
          engine.tram.passengerCount,
          Math.max(2, Math.round(engine.tram.passengerCount * alightFrac))
        );
      }
      engine.activeStopPaxFracAccum = 0;
    }

    if (!engine.announcedArrivalSet.has(station.id)) {
      engine.announcedArrivalSet.add(station.id);
      const isProvTerm =
        (!isCabB &&
          (station.id === engine.pccRegulation.provisionalTerminusId ||
            station.id === engine.playerShortTurnStationId)) ||
        isCabBTp;
      const isLast = isArrivalTerminus || isProvTerm;
      if (isLast) {
        let provWaitText = '';
        if (isProvTerm && engine.lineId !== 'T14') {
          const sielInfo = engine.getStationSielInfo(station.id);
          const nextArr =
            sielInfo.dir2Arrivals.find((a) => !a.delayed && a.etaMinutes > 0) ??
            sielInfo.dir1Arrivals.find((a) => !a.delayed && a.etaMinutes > 0);
          provWaitText = nextArr
            ? ` Prochain train dans ${nextArr.etaMinutes} min.`
            : ' Prochain train prochainement.';
        }
        engine.triggerAnnouncement(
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
        engine.triggerAnnouncement(`${station.name}.${corr}`, 'ARRIVAL');
      }
    }
  }

export function updateStationVoiceAnnouncementsImpl(engine: TramSimulationEngine) {
    if (
      engine.sandbox.timeScale >= 12 ||
      engine.sandbox.stationVoiceEnabled === false ||
      engine.tram.controlMode !== 'WALKING' ||
      engine.walk.insideTram
    ) {
      return;
    }
    let nearestSt: RouteStation | null = null;
    let minD = 85;
    for (let i = 0; i < engine.stations.length; i++) {
      const st = engine.stations[i];
      const d = Math.abs(st.s - 23 - engine.walk.s);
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
    const siel = engine.getStationSielInfo(nearestSt.id);
    const provName = engine.pccRegulation.provisionalTerminusName;
    const provId = engine.pccRegulation.provisionalTerminusId;
    const provSt = provId ? engine.stationById.get(provId) : undefined;
    const isProvActive =
      engine.pccRegulation.mode === 'PROVISIONAL_TERMINUS' && Boolean(provName && provSt);
    const disruptKey = `${engine.pccRegulation.mode}|${provId ?? ''}|${siel.lineDisruptionMessage ?? ''}`;
    let spokeProvOnChange = false;
    if (disruptKey !== engine.lastStationVoiceDisruptKey) {
      engine.lastStationVoiceDisruptKey = disruptKey;
      if (engine.pccRegulation.mode === 'TRAFFIC_INTERRUPTED') {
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
            engine.stationVoiceSpokenThresholds.set(`${nearestSt.id}:dir1`, nextEntry.etaMinutes);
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
      } else if (siel.lineDisruptionMessage && !engine.lineDisruption?.isRecovery) {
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
      if (engine.stationVoiceSpokenThresholds.get(mapKey) === eta) return;
      engine.stationVoiceSpokenThresholds.set(mapKey, eta);
      const minText = eta === 1 ? '1 minute' : `${eta} minutes`;
      const isTerminus = nearestSt!.order === 1 || nearestSt!.order === engine.stations.length;
      const phrase = provisionalLabel
        ? `Terminus provisoire ${provisionalLabel}, prochain train dans ${minText}.`
        : isTerminus
          ? `Départ direction ${label} dans ${minText}.`
          : `Direction ${label}, prochain tramway dans ${minText}.`;
      audioEngine.speakAnnouncement(phrase, true, false, 0.9, stationSource);
    };
    if (engine.isSingleTrack) {
      const nextSingle = siel.combinedArrivals?.[0];
      if (nextSingle) {
        checkDir('single', nextSingle.destinationLabel || siel.dir1Label, nextSingle);
      }
    } else {
      if (nearestSt.order < engine.stations.length) {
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

export function formatClockHhMmImpl(engine: TramSimulationEngine, simTimeSec: number) : string {
    const clockSec = engine.simSecToClockSec(simTimeSec);
    const totalSec =
      ((Math.round(engine.startMinuteOfDay * 60 + clockSec) % 86400) + 86400) % 86400;
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    return `${String(h).padStart(2, '0')}h${String(m).padStart(2, '0')}`;
  }

export function getCanonicalStationDestImpl(engine: TramSimulationEngine, st: RouteStation | undefined) : string {
    if (!st) {
      if (engine.lineId === 'T14') {
        return engine.direction === 'SOUTHBOUND' ? 'Crécy-la-Chapelle' : 'Esbly';
      }
      return engine.direction === 'SOUTHBOUND' ? "Aéroport d'Orly" : "Place d'Italie";
    }
    if (st.id === 'aeroport-orly-t4') return "Aéroport d'Orly";
    if (st.id === 'place-ditalie') return "Place d'Italie";
    if (st.id === 'porte-de-choisy') return 'Porte de Choisy';
    return st.name;
  }

export function getCanonicalForwardDestImpl(engine: TramSimulationEngine) : string {
    if (
      engine.pccRegulation.mode === 'PROVISIONAL_TERMINUS' &&
      engine.pccRegulation.provisionalTerminusName
    ) {
      return engine.pccRegulation.provisionalTerminusName;
    }
    return engine.getCanonicalStationDest(engine.getLineTerminusStation());
  }

export function getCanonicalReverseDestImpl(engine: TramSimulationEngine) : string {
    return engine.getCanonicalStationDest(engine.stations[0]);
  }

export function getOppScheduleElapsedAtImpl(engine: TramSimulationEngine, s: number) : number {
    const totalRunSec =
      engine.stations.length > 0
        ? engine.stations[engine.stations.length - 1].scheduledArrivalSec
        : 2400;
    return Math.max(0, totalRunSec - getScheduledTimeAtPosition(engine.stations, s));
  }

export function getSielClockLabelImpl(engine: TramSimulationEngine) : string {
    const totalSec =
      ((Math.round(engine.startMinuteOfDay * 60 + engine.telemetry.clockTimeSec) % 86400) + 86400) %
      86400;
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    return `${String(h).padStart(2, '0')}H${String(m).padStart(2, '0')}`;
  }

export function computeRegulatedDepartureSecImpl(engine: TramSimulationEngine, forDirection: 'TRACK1_FROM_ORIGIN' | 'TRACK2_FROM_TERMINUS', scheduleDelaySec: number, termS: number, minLayoverSec = 18) : number {
    if (engine.isSingleTrack) {
      return engine.computeT14TerminusDepSec(forDirection, minLayoverSec);
    }
    const now = engine.telemetry.simTimeSec;
    const headwaySec = engine.getEffectiveHeadwayPhysicalSec();
    const cabPos = engine.getCabWorldPositions();
    const earliestReadySec = now + Math.max(10, minLayoverSec);
    let gapM = 99999;
    let latestReservedSlotSec =
      forDirection === 'TRACK1_FROM_ORIGIN'
        ? engine.lastTrack1DepartSimSec
        : engine.lastTrack2DepartSimSec;

    if (forDirection === 'TRACK1_FROM_ORIGIN') {
      for (const a of engine.aheadTrams) {
        if ((a.turnaroundPhase ?? 'NONE') === 'NONE' && a.s > 25) {
          gapM = Math.min(gapM, a.s - TRAM_LENGTH_M);
        }
        if (a.returnDepartureSimSec && a.s <= 40) {
          latestReservedSlotSec = Math.max(latestReservedSlotSec, a.returnDepartureSimSec);
        }
      }
      for (const o of engine.oppositeTrams) {
        if (o.returnDepartureSimSec && o.s <= 40) {
          latestReservedSlotSec = Math.max(latestReservedSlotSec, o.returnDepartureSimSec);
        }
      }
      if (engine.tram.activeCab === 'A' && Math.abs(cabPos.cabAX) < 1.8 && engine.tram.s > 25) {
        gapM = Math.min(gapM, cabPos.cabBS);
      }
      if (engine.tram.returnDepartureSimSec && engine.tram.s <= 45) {
        latestReservedSlotSec = Math.max(latestReservedSlotSec, engine.tram.returnDepartureSimSec);
      }
    } else {
      for (const o of engine.oppositeTrams) {
        if ((o.turnaroundPhase ?? 'NONE') === 'NONE' && o.s < termS - 65) {
          gapM = Math.min(gapM, termS - 45 - (o.s + TRAM_LENGTH_M));
        }
        if (o.returnDepartureSimSec && o.s >= termS - 65) {
          latestReservedSlotSec = Math.max(latestReservedSlotSec, o.returnDepartureSimSec);
        }
      }
      for (const a of engine.aheadTrams) {
        if (a.returnDepartureSimSec && a.s >= termS - 65) {
          latestReservedSlotSec = Math.max(latestReservedSlotSec, a.returnDepartureSimSec);
        }
      }
      if (engine.tram.activeCab === 'B' && cabPos.cabBX < -1.8 && engine.tram.s < termS - 65) {
        gapM = Math.min(gapM, termS - 45 - cabPos.cabAS);
      }
      if (engine.tram.returnDepartureSimSec && engine.tram.s >= termS - 65) {
        latestReservedSlotSec = Math.max(latestReservedSlotSec, engine.tram.returnDepartureSimSec);
      }
    }

    const lastDepartSimSec =
      forDirection === 'TRACK1_FROM_ORIGIN'
        ? engine.lastTrack1DepartSimSec
        : engine.lastTrack2DepartSimSec;
    const estLeadGapSec = Math.min(Math.max(0, gapM) / 8.8, Math.max(0, now - lastDepartSimSec));
    const depStation =
      forDirection === 'TRACK1_FROM_ORIGIN'
        ? engine.stations[0]
        : engine.stations.find((st) => Math.abs(st.s - termS) < 15) ?? engine.getLineTerminusStation();
    let queuedCount = 0;
    if (forDirection === 'TRACK1_FROM_ORIGIN') {
      for (const a of engine.aheadTrams) {
        if (a.s <= 55 && a.turnaroundPhase && a.turnaroundPhase !== 'NONE') queuedCount++;
      }
      for (const o of engine.oppositeTrams) {
        if (o.s <= 260) queuedCount++;
      }
    } else {
      for (const o of engine.oppositeTrams) {
        if (o.s >= termS - 65 && o.turnaroundPhase && o.turnaroundPhase !== 'NONE') queuedCount++;
      }
      for (const a of engine.aheadTrams) {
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
      (engine.lineDisruption !== null && actualHoleSec >= Math.max(severeFloor, headwaySec * 1.6));
    const heavySurge = depStation ? depStation.platformPassengers >= 42 : false;
    const earlyReliefCooldownUntil =
      forDirection === 'TRACK1_FROM_ORIGIN'
        ? engine.track1EarlyReliefCooldownUntil
        : engine.track2EarlyReliefCooldownUntil;
    const recoveryCooldownUntil =
      forDirection === 'TRACK1_FROM_ORIGIN'
        ? engine.track1RecoveryCooldownUntil
        : engine.track2RecoveryCooldownUntil;
    const batchUsed =
      forDirection === 'TRACK1_FROM_ORIGIN'
        ? engine.track1RecoveryBatchUsed
        : engine.track2RecoveryBatchUsed;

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
        engine.track1RecoveryBatchUsed = nextBatchUsed >= 2 ? 0 : nextBatchUsed;
        if (nextBatchUsed >= 2) {
          engine.track1RecoveryCooldownUntil = now + headwaySec * 1.75;
        }
      } else {
        engine.track2RecoveryBatchUsed = nextBatchUsed >= 2 ? 0 : nextBatchUsed;
        if (nextBatchUsed >= 2) {
          engine.track2RecoveryCooldownUntil = now + headwaySec * 1.75;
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
        engine.lastTrack1RecoveryBatch = isTrailingRecovery;
        engine.nextTrack1SlotSimSec = roundedSlot + headwaySec;
      } else {
        engine.lastTrack2RecoveryBatch = isTrailingRecovery;
        engine.nextTrack2SlotSimSec = roundedSlot + headwaySec;
      }
      return roundedSlot;
    }

    // Règles 1 & 2 : Respect strict de la fréquence configurée, attente patiente à quai sans départs en chaîne
    if (!severeDelayOrHole) {
      if (forDirection === 'TRACK1_FROM_ORIGIN') {
        engine.track1RecoveryBatchUsed = 0;
      } else {
        engine.track2RecoveryBatchUsed = 0;
      }
    }

    const baseGridCursor =
      forDirection === 'TRACK1_FROM_ORIGIN' ? engine.nextTrack1SlotSimSec : engine.nextTrack2SlotSimSec;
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
      engine.lastTrack1RecoveryBatch = false;
      engine.nextTrack1SlotSimSec = alignedSlot + headwaySec;
    } else {
      engine.lastTrack2RecoveryBatch = false;
      engine.nextTrack2SlotSimSec = alignedSlot + headwaySec;
    }
    return alignedSlot;
  }

export function getLinePositionForRelTimeImpl(engine: TramSimulationEngine, relSec: number) : number | null {
    if (engine.stations.length < 2) return null;
    const minT = engine.stations[0].scheduledDepartureSec;
    const maxT = engine.stations[engine.stations.length - 1].scheduledArrivalSec;
    if (relSec < minT || relSec > maxT) return null;
    for (let i = 0; i < engine.stations.length - 1; i++) {
      const cur = engine.stations[i];
      const next = engine.stations[i + 1];
      if (relSec <= cur.scheduledDepartureSec) return cur.s;
      if (relSec <= next.scheduledArrivalSec) {
        const span = Math.max(1, next.scheduledArrivalSec - cur.scheduledDepartureSec);
        const frac = Math.max(0, Math.min(1, (relSec - cur.scheduledDepartureSec) / span));
        return cur.s + (next.s - cur.s) * frac;
      }
    }
    return engine.stations[engine.stations.length - 1].s;
  }

export function getTargetTotalFleetCountImpl(engine: TramSimulationEngine) : number {
    if (engine.isSingleTrack) return 1;
    const firstDep = engine.stations[0]?.scheduledDepartureSec ?? 0;
    const lastArr = engine.stations[engine.stations.length - 1]?.scheduledArrivalSec ?? 2400;
    const oneWaySec = Math.max(1200, lastArr - firstDep);
    const hwSec = Math.max(120, engine.getEffectiveHeadwayPhysicalSec());
    const totalCycleSec = oneWaySec * 2 + Math.max(420, hwSec * 1.8);
    return Math.max(8, Math.min(28, Math.ceil(totalCycleSec / hwSec)));
  }

export function updateStationPassengersImpl(engine: TramSimulationEngine, dt: number) {
    const hour = engine.getCurrentHourDecimal();
    const demandProfile = getPassengerDemandProfile(hour);
    const tickIntervalSec = demandProfile.tickIntervalSec;
    const headwaySec = engine.getEffectiveHeadwayPhysicalSec();
    const minRecentlyServedSec = Math.max(45, headwaySec * 0.28);
    const lineTerm = engine.getLineTerminusStation();
    const disruptionFactor =
      engine.pccRegulation.mode === 'TRAFFIC_INTERRUPTED' ||
      engine.pccRegulation.mode === 'DISRUPTED_ANNOUNCED'
        ? 1.25
        : 1.0;
    const demandMult = Math.max(0.25, Math.min(3.0, engine.sandbox.passengerDemandMultiplier ?? 1));
    const lastIdx = engine.stations.length - 1;

    for (let i = 0; i < engine.stations.length; i++) {
      const st = engine.stations[i];
      let metaDirty = false;

      // Direction 1 (Voie 1) : 0 sur le quai d'arrivée du terminus final
      if (i === lastIdx || st.id === lineTerm.id) {
        if (st.platformPassengers !== 0) {
          st.platformPassengers = 0;
          metaDirty = true;
        }
      } else {
        st.paxAccumTimerSec += dt;
        if (st.paxAccumTimerSec >= tickIntervalSec) {
          st.paxAccumTimerSec -= tickIntervalSec;
          const sinceServed = engine.telemetry.simTimeSec - st.lastServedSimSec;
          const aiCloseAhead = engine.aheadTrams.some(
            (a) => a.s < engine.routeLengthM - 100 && a.s >= st.s - 260 && a.s <= st.s + 110
          );
          const aiUpstreamPresent = engine.aheadTrams.some(
            (a) => a.s < engine.routeLengthM - 100 && a.s >= st.s - 1600 && a.s < st.s
          );
          let aiFactor = 1.0;
          if (aiCloseAhead || sinceServed < minRecentlyServedSec) {
            aiFactor = 0.25;
          } else if (!aiUpstreamPresent || sinceServed > headwaySec * 1.25) {
            aiFactor = 1.45;
          }

          const arrivingNow = computeArrivingPassengersPerTick({
            paxPer30Sec: st.paxPer30Sec,
            hourDecimal: hour,
            aiFactor,
            disruptionFactor,
            demandMultiplier: demandMult,
            jitter: 0.85 + Math.random() * 0.3,
          });
          if (arrivingNow > 0) {
            st.platformPassengers = Math.min(360, st.platformPassengers + arrivingNow);
            metaDirty = true;
          }
        }
      }

      // Direction 2 (Voie 2) : 0 sur le quai d'arrivée du terminus origine
      if (i === 0) {
        st.oppositePlatformPassengers = 0;
      } else {
        const oppTimer = (st.paxAccumOppTimerSec ?? 0) + dt;
        if (oppTimer >= tickIntervalSec) {
          st.paxAccumOppTimerSec = oppTimer - tickIntervalSec;
          const oppStopS = st.s - 45;
          const sinceServedOpp = engine.telemetry.simTimeSec - (st.lastServedOppSimSec ?? -headwaySec);
          const oppCloseAhead = engine.oppositeTrams.some(
            (o) => o.s > 100 && o.s <= oppStopS + 260 && o.s >= oppStopS - 110
          );
          const oppUpstreamPresent = engine.oppositeTrams.some(
            (o) => o.s > 100 && o.s <= oppStopS + 1600 && o.s > oppStopS
          );
          let aiOppFactor = 1.0;
          if (oppCloseAhead || sinceServedOpp < minRecentlyServedSec) {
            aiOppFactor = 0.25;
          } else if (!oppUpstreamPresent || sinceServedOpp > headwaySec * 1.25) {
            aiOppFactor = 1.45;
          }

          const arrivingOpp = computeArrivingPassengersPerTick({
            paxPer30Sec: st.paxPer30Sec,
            hourDecimal: hour,
            aiFactor: aiOppFactor,
            disruptionFactor,
            demandMultiplier: demandMult,
            jitter: 0.85 + Math.random() * 0.3,
          });
          if (arrivingOpp > 0) {
            st.oppositePlatformPassengers = Math.min(
              360,
              (st.oppositePlatformPassengers ?? 0) + arrivingOpp
            );
          }
        } else {
          st.paxAccumOppTimerSec = oppTimer;
        }
      }

      if (metaDirty) {
        engine.refreshStationDynamicMeta(st);
      }
    }
  }

export function getStationSielInfoImpl(engine: TramSimulationEngine, stationId: string) : StationSielInfo {
    const sielBucket = Math.floor(engine.telemetry.simTimeSec / 2);
    const disruptTag = engine.lineDisruption?.active
      ? engine.lineDisruption.isRecovery
        ? 2
        : engine.lineDisruption.level === 'VERY_DISRUPTED'
          ? 3
          : 1
      : 0;
    const st = engine.stationById.get(stationId) ?? engine.stations[0];
    const provTermS = engine.pccRegulation.provisionalTerminusS;
    const isBeyondProvisional = provTermS !== null && st.s > provTermS + 10;
    const isTrafficInterrupted = engine.isTrafficInterruptedAt(st.s);
    const isClosedStation = engine.closedStationIds.has(st.id);
    const stationIncidentLabel = engine.stationIncidents.get(st.id) ?? null;
    const interruptedZone = isBeyondProvisional || isTrafficInterrupted || isClosedStation;
    const svcMin = engine.getCurrentServiceMinuteContinuous();
    const isEndOfServiceTime = svcMin >= 1500;
    const sielKey = `${engine.sandbox.fastClockEnabled ? 1 : 0}|${engine.sandbox.headwayOverrideMin ?? 'auto'}|${engine.playerRole}|${engine.pccRegulation.mode}|${engine.pccRegulation.provisionalTerminusId ?? ''}|${engine.interruptionZoneMinS ?? 'none'}|${engine.interruptionZoneMaxS ?? 'none'}|${interruptedZone ? 1 : 0}|${isClosedStation ? 1 : 0}|${stationIncidentLabel ?? ''}|${engine.playerShortTurnStationId ?? ''}|${engine.playerSkipNextStop ? (engine.playerSkipTargetStationId ?? '') : ''}|${engine.playerPaceMode}|${engine.tram.activeCab}|${engine.tram.terminusPhase}|${Math.round(engine.tram.returnDepartureSimSec ?? 0)}|${Math.round(engine.pccRegulation.holdRemainingSec)}|${disruptTag}|${isEndOfServiceTime ? 1 : 0}|${engine.playerLockedToOrlyDepot ? 1 : 0}|${Math.round(engine.tram.s / 35)}`;
    const cachedSiel = engine.sielCache.get(stationId);
    if (cachedSiel && cachedSiel.bucket === sielBucket && cachedSiel.key === sielKey) {
      return cachedSiel.data;
    }

    const activeTerm = engine.getLineTerminusStation();
    const playerTpSt = engine.playerShortTurnStationId
      ? (engine.stationById.get(engine.playerShortTurnStationId) ?? null)
      : null;
    const playerDestLabel = engine.getPlayerDestinationInfo().label;
    const dir1Label = engine.getCanonicalForwardDest();
    const dir2Label = engine.getCanonicalReverseDest();
    const headwayMin = engine.getEffectiveHeadwayMinutes();
    const headwaySec = engine.getEffectiveHeadwayPhysicalSec();
    const now = engine.telemetry.simTimeSec;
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
        ? Math.max(0, engine.getOppScheduleElapsedAt(toS) - engine.getOppScheduleElapsedAt(fromS))
        : Math.max(0, getScheduledTimeAtPosition(engine.stations, toS) - getScheduledTimeAtPosition(engine.stations, fromS));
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

    if (engine.isSingleTrack) {
      const firstSt = engine.stations[0];
      const lastSt = engine.stations[engine.stations.length - 1];
      const termS = lastSt ? lastSt.s : engine.routeLengthM;
      const singleDir1Label = engine.getCanonicalStationDest(lastSt);
      const singleDir2Label = engine.getCanonicalStationDest(firstSt);
      const tramLen = engine.getTramLengthM();
      const halfCycleSec = engine.getT14HalfCycleSec();
      const firstDep = firstSt?.scheduledDepartureSec ?? 0;
      const lastArr = lastSt?.scheduledArrivalSec ?? 826;
      const oneWaySec = Math.max(600, lastArr - firstDep);
      const isOriginTerm = st.order === 1;
      const isEndTerm = st.order === engine.stations.length;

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
          ? Math.max(0, engine.getOppScheduleElapsedAt(toS) - engine.getOppScheduleElapsedAt(fromS))
          : Math.max(0, getScheduledTimeAtPosition(engine.stations, toS) - getScheduledTimeAtPosition(engine.stations, fromS));
        const kinSpeed = Math.max(5.5, Math.min(15.0, speedMs * 0.5 + 7.5));
        const kinSec = dist / kinSpeed;
        const blend = Math.min(1, dist / 250);
        return (kinSec * (1 - blend) + (schedSec > 0 ? schedSec : dist / 12.2) * blend) * paceScale;
      };

      const playerPlannedHold = engine.pccRegulation.holdUntilNotice
        ? Math.max(0, engine.pccRegulation.holdRemainingSec)
        : 0;
      const isPlayerPlannedPcc =
        engine.pccRegulation.holdUntilNotice &&
        isPlannedHoldReason(engine.pccRegulation.holdReason);
      const parkedExtraSec =
        engine.playerRole === 'DRIVER' &&
        engine.tram.controlMode === 'WALKING' &&
        !engine.sandbox.aiPlayerTramAutopilot &&
        engine.tram.speedMs < 0.25 &&
        !isPlayerPlannedPcc
          ? 60
          : 0;
      const playerPaceScale =
        engine.playerPaceMode === 'SLOW' ? 1.25 : engine.playerPaceMode === 'CATCHUP' ? 0.92 : 1.0;
      const curPlayerDelay = engine.computeCurrentDelaySeconds();
      const playerFaultDelayed =
        isTrafficInterrupted ||
        engine.radioIncidentHoldTimer > 0 ||
        engine.tram.blockedDoorIndex !== null ||
        engine.tram.doorManualFixNeeded ||
        engine.tram.passengerAlarmActive ||
        engine.playerClosedStallSec >= 25 ||
        (engine.pccRegulation.holdUntilNotice && !isPlayerPlannedPcc);
      const totalHoldSec =
        playerPlannedHold +
        engine.radioIncidentHoldTimer +
        parkedExtraSec;

      const combinedRaw: RawSielEntry[] = [];
      const oppStopS = st.s - tramLen;
      const isCabA = engine.tram.activeCab === 'A';

      let curDir: 1 | -1 = isCabA ? 1 : -1;
      let curS = engine.tram.s;
      let curSpeed = engine.tram.speedMs;
      let curLegDepAnchorSec = isCabA ? engine.lastTrack1DepartSimSec : engine.lastTrack2DepartSimSec;
      let waitingAtOriginDep = false;
      let waitingAtTermDep = false;

      if (isCabA) {
        if (engine.tram.s <= 25 && (engine.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM' || engine.tram.s <= 12)) {
          waitingAtOriginDep = true;
        } else if (engine.tram.s >= termS - 25 && engine.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM') {
          curDir = -1;
          curS = termS - tramLen;
          curSpeed = 0;
          waitingAtTermDep = true;
        }
      } else {
        if (
          engine.tram.s >= termS - tramLen - 25 &&
          (engine.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM' || engine.tram.s >= termS - tramLen - 12)
        ) {
          waitingAtTermDep = true;
        } else if (engine.tram.s <= 12 && engine.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM') {
          curDir = 1;
          curS = 0;
          curSpeed = 0;
          waitingAtOriginDep = true;
        }
      }

      let cursorTimeSec = now;
      if (waitingAtOriginDep) {
        const depOrigSec =
          engine.tram.returnDepartureSimSec ??
          (engine.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM'
            ? engine.computeT14TerminusDepSec('TRACK1_FROM_ORIGIN', 25)
            : now + (engine.tram.doorState === 'CLOSED' && engine.tram.doorsLocked ? 0 : 12));
        cursorTimeSec = Math.max(now, depOrigSec);
        curLegDepAnchorSec = depOrigSec;
      } else if (waitingAtTermDep) {
        const depTermSec =
          engine.tram.returnDepartureSimSec ??
          (engine.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM'
            ? engine.computeT14TerminusDepSec('TRACK2_FROM_TERMINUS', 25)
            : now + (engine.tram.doorState === 'CLOSED' && engine.tram.doorsLocked ? 0 : 12));
        cursorTimeSec = Math.max(now, depTermSec);
        curLegDepAnchorSec = depTermSec;
      }

      const clockMult = engine.getClockMultiplier();
      for (let leg = 0; leg < 8 && combinedRaw.length < 4; leg++) {
        if (leg > 0 && isEndOfServiceTime) {
          const legSvcMin = svcMin + (Math.max(0, cursorTimeSec - now) * clockMult) / 60;
          if (legSvcMin >= 1515) break;
        }
        const destLabel = curDir === 1 ? singleDir1Label : singleDir2Label;
        if (leg === 0) {
          if (curDir === 1) {
            if (isOriginTerm) {
              if (waitingAtOriginDep || engine.tram.s <= 12) {
                const depSec = waitingAtOriginDep
                  ? (engine.tram.returnDepartureSimSec ?? cursorTimeSec)
                  : now + (engine.tram.doorState === 'CLOSED' && engine.tram.doorsLocked ? 0 : 12);
                combinedRaw.push(
                  buildTerminusDepEntry(depSec, true, destLabel, 'PLAYER', playerFaultDelayed)
                );
              }
            } else if (!isEndTerm) {
              const atQuai =
                isCabA &&
                !waitingAtOriginDep &&
                Math.abs(st.s - engine.tram.s) <= 8 &&
                Math.abs(engine.tram.speedKmh) < 2.2;
              if (curS <= st.s + 3 || atQuai) {
                const dist = Math.max(0, st.s - curS);
                const approaching =
                  !atQuai &&
                  !waitingAtOriginDep &&
                  dist <= 185 &&
                  (engine.tram.speedMs > 1.0 || dist <= 45);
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
              if (waitingAtTermDep || engine.tram.s >= termS - tramLen - 12) {
                const depSec = waitingAtTermDep
                  ? (engine.tram.returnDepartureSimSec ?? cursorTimeSec)
                  : now + (engine.tram.doorState === 'CLOSED' && engine.tram.doorsLocked ? 0 : 12);
                combinedRaw.push(
                  buildTerminusDepEntry(depSec, true, destLabel, 'PLAYER', playerFaultDelayed)
                );
              }
            } else if (!isOriginTerm) {
              const atQuai =
                !isCabA &&
                !waitingAtTermDep &&
                Math.abs(oppStopS - engine.tram.s) <= 8 &&
                Math.abs(engine.tram.speedKmh) < 2.2;
              if (curS >= oppStopS - 3 || atQuai) {
                const dist = Math.max(0, curS - oppStopS);
                const approaching =
                  !atQuai &&
                  !waitingAtTermDep &&
                  dist <= 185 &&
                  (engine.tram.speedMs > 1.0 || dist <= 45);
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
                tramId: `${engine.t14MissionCode}-L${leg}`,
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
                tramId: `${engine.t14MissionCode}-L${leg}`,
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
        lineId: engine.lineId,
        clockLabel: engine.getSielClockLabel(),
        lineDisruptionMessage: isClosedStation
          ? `STATION FERMÉE · TRAMS SANS ARRÊT${stationIncidentLabel ? ` (${stationIncidentLabel})` : ''}`
          : stationIncidentLabel
            ? `${stationIncidentLabel} · Ralentissement possible`
            : engine.lineDisruption?.active
              ? engine.lineDisruption.message
              : null,
        interruptedZone,
        dir1Label: singleDir1Label,
        dir1Arrivals: t14Dir1Arrivals,
        dir1Stops: engine.stations.map((s) => s.name),
        dir1EndOfService: isEndOfServiceTime && t14Dir1Arrivals.length === 0,
        dir2Label: singleDir2Label,
        dir2Arrivals: t14Dir2Arrivals,
        dir2Stops: [...engine.stations].reverse().map((s) => s.name),
        dir2EndOfService: isEndOfServiceTime && t14Dir2Arrivals.length === 0,
        combinedArrivals,
        endOfService: t14EndOfService,
        endOfServiceMessage: t14EndOfService
          ? 'FIN DE SERVICE · DERNIER TRAIN PASSÉ'
          : isEndOfServiceTime
            ? 'FIN DE SERVICE · DERNIER TRAIN'
            : null,
      };
      engine.sielCache.set(stationId, { bucket: sielBucket, key: sielKey, data: singleResult });
      return singleResult;
    }

    const isOriginDep = st.order === 1;
    if (!isBeyondProvisional) {
      for (const a of engine.aheadTrams) {
        if (a.inInterruptedZone || engine.isAiTramNoPassengers(a)) continue;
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
              ? Math.max(now + 45, engine.lastTrack1DepartSimSec + headwaySec)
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
            now + a.scheduleLeadSec - getScheduledTimeAtPosition(engine.stations, a.s)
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
        engine.interruptionDownstreamTpId !== null && st.id === engine.interruptionDownstreamTpId;
      if (isOriginDep || isLocalDownstreamTp) {
        // Inclut aussi les rames Voie 2 en approche / retournement au terminus d'origine ou terminus provisoire aval
        let cursorDir1Slot = engine.lastTrack1DepartSimSec;
        for (const e of dir1Raw) {
          cursorDir1Slot = Math.max(cursorDir1Slot, now + e._etaSec);
        }
        const turningOpps = engine.oppositeTrams
          .filter((opp) => {
            if (opp.retiringToOrlyDepot || engine.isAiTramNoPassengers(opp)) return false;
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
        engine.tram.activeCab === 'A' && playerTpSt !== null && st.s > playerTpSt.s + 10;
      const playerSkipsDir1 =
        ((engine.playerSkipNextStop && engine.playerSkipTargetStationId === st.id) ||
          isClosedStation) &&
        !isOriginDep &&
        st.id !== playerTpSt?.id &&
        st.id !== activeTerm.id;
      const playerAtQuai1 =
        engine.tram.activeCab === 'A' &&
        Math.abs(st.s - engine.tram.s) <= 8 &&
        Math.abs(engine.tram.speedKmh) < 2.2;
      const playerOutOfServiceOrly =
        engine.playerLockedToOrlyDepot &&
        (engine.direction === 'NORTHBOUND' ||
          engine.tram.terminusPhase === 'TO_DEPOT' ||
          engine.tram.terminusPhase === 'IN_TIROIR' ||
          engine.tram.terminusPhase === 'SHUNT_TO_TIROIR');
      if (
        !playerBeyondTpDir1 &&
        !playerSkipsDir1 &&
        !playerOutOfServiceOrly &&
        engine.tram.activeCab === 'A' &&
        (engine.tram.s <= st.s + 3 || playerAtQuai1) &&
        !engine.isPlayerNoPassengers()
      ) {
        if (isOriginDep) {
          const depSec = engine.tram.returnDepartureSimSec ?? st.scheduledDepartureSec;
          dir1Raw.push(
            buildTerminusDepEntry(
              depSec,
              true,
              playerDestLabel,
              'PLAYER',
              engine.tram.blockedDoorIndex !== null ||
                engine.tram.doorManualFixNeeded ||
                engine.tram.passengerAlarmActive
            )
          );
        } else {
          const dist = Math.max(0, st.s - engine.tram.s);
          const approaching =
            !playerAtQuai1 && dist <= 185 && (engine.tram.speedMs > 1.0 || dist <= 45);
          const playerPlannedHold = engine.pccRegulation.holdUntilNotice
            ? Math.max(0, engine.pccRegulation.holdRemainingSec)
            : 0;
          const isPlayerPlannedPcc =
            engine.pccRegulation.holdUntilNotice &&
            isPlannedHoldReason(engine.pccRegulation.holdReason);
          const parkedExtraSec =
            engine.playerRole === 'DRIVER' &&
            engine.tram.controlMode === 'WALKING' &&
            !engine.sandbox.aiPlayerTramAutopilot &&
            engine.tram.speedMs < 0.25 &&
            !playerAtQuai1 &&
            !isPlayerPlannedPcc
              ? 60
              : 0;
          const playerPaceScale =
            engine.playerPaceMode === 'SLOW' ? 1.25 : engine.playerPaceMode === 'CATCHUP' ? 0.92 : 1.0;
          const travelEta = computeRouteEtaSec(
            engine.tram.s,
            st.s,
            false,
            engine.tram.speedMs,
            playerPaceScale
          );
          const etaSec =
            travelEta +
            playerPlannedHold +
            engine.radioIncidentHoldTimer +
            parkedExtraSec;
          const etaMin = toClockEtaMin(etaSec, playerAtQuai1, approaching);
          const curPlayerDelay = engine.computeCurrentDelaySeconds();
          const delayed =
            !playerAtQuai1 &&
            (isTrafficInterrupted ||
              engine.radioIncidentHoldTimer > 0 ||
              engine.tram.blockedDoorIndex !== null ||
              engine.tram.doorManualFixNeeded ||
              engine.tram.passengerAlarmActive ||
              engine.playerClosedStallSec >= 25 ||
              (engine.pccRegulation.holdUntilNotice && !isPlayerPlannedPcc) ||
              (curPlayerDelay >= 150 && !isPlayerPlannedPcc) ||
              (engine.playerRole === 'DRIVER' &&
                engine.tram.controlMode === 'WALKING' &&
                !engine.sandbox.aiPlayerTramAutopilot &&
                engine.tram.speedMs < 0.25 &&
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
          ? now - engine.lastTrack1DepartSimSec > headwaySec + 75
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
        engine.direction === 'NORTHBOUND'
          ? true
          : !engine.oppositeTrams.some(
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
            ? now - engine.lastTrack1DepartSimSec > headwaySec + 60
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
      for (const opp of engine.oppositeTrams) {
        if (opp.inInterruptedZone || engine.isAiTramNoPassengers(opp)) continue;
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
              engine.lastTrack2DepartSimSec + headwaySec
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
            now + (opp.scheduleLeadSec ?? 0) - engine.getOppScheduleElapsedAt(opp.s)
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
        engine.interruptionUpstreamTpId !== null && st.id === engine.interruptionUpstreamTpId;
      if (isTermDepPlatform || isLocalUpstreamTp) {
        // Inclut aussi les rames Voie 1 en train d'arriver ou de retourner au terminus (ou terminus provisoire amont)
        let cursorDir2Slot = engine.lastTrack2DepartSimSec;
        for (const e of dir2Raw) {
          cursorDir2Slot = Math.max(cursorDir2Slot, now + e._etaSec);
        }
        const turningAheads = engine.aheadTrams
          .filter((a) => {
            if (a.retiringToOrlyDepot || engine.isAiTramNoPassengers(a)) return false;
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
        engine.tram.activeCab === 'B' && playerTpSt !== null && st.s < playerTpSt.s - 10;
      const playerSkipsDir2 =
        ((engine.playerSkipNextStop && engine.playerSkipTargetStationId === st.id) ||
          isClosedStation) &&
        st.order > 1 &&
        st.id !== playerTpSt?.id;
      const playerLockedOutOfDir2 =
        engine.playerLockedToOrlyDepot &&
        (engine.direction === 'SOUTHBOUND' ||
          engine.tram.terminusPhase === 'TO_DEPOT' ||
          engine.tram.terminusPhase === 'IN_TIROIR' ||
          engine.tram.terminusPhase === 'SHUNT_TO_TIROIR');
      const playerAtTermDep =
        !playerLockedOutOfDir2 &&
        ((isTermDepPlatform &&
          (engine.tram.activeCab === 'B' || engine.tram.s >= activeTerm.s - 55) &&
          (engine.tram.s >= oppStopS - 12 || engine.tram.activeCab === 'A')) ||
          (playerTpSt !== null &&
            st.id === playerTpSt.id &&
            engine.tram.activeCab === 'A' &&
            (engine.tram.terminusPhase === 'AT_ARRIVAL_PLATFORM' ||
              engine.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM'))) &&
        !engine.isPlayerNoPassengers();
      if (playerAtTermDep) {
        const depSec =
          engine.tram.returnDepartureSimSec ??
          (engine.tram.departureCountdownSec !== null
            ? now + engine.tram.departureCountdownSec
            : Math.max(now + 45, engine.lastTrack2DepartSimSec + headwaySec));
        dir2Raw.push(
          buildTerminusDepEntry(
            depSec,
            true,
            engine.tram.activeCab === 'B' ? playerDestLabel : dir2Label,
            'PLAYER',
            engine.tram.blockedDoorIndex !== null ||
              engine.tram.doorManualFixNeeded ||
              engine.tram.passengerAlarmActive
          )
        );
      } else if (!playerLockedOutOfDir2) {
        const playerAtQuai2 =
          engine.tram.activeCab === 'B' &&
          Math.abs(engine.tram.s - oppStopS) <= 8 &&
          Math.abs(engine.tram.speedKmh) < 2.2;
        if (
          !playerBeyondTpDir2 &&
          !playerSkipsDir2 &&
          engine.tram.activeCab === 'B' &&
          (engine.tram.s >= oppStopS - 3 || playerAtQuai2) &&
          !engine.isPlayerNoPassengers()
        ) {
          const dist = Math.max(0, engine.tram.s - oppStopS);
          const approaching =
            !playerAtQuai2 && dist <= 185 && (engine.tram.speedMs > 1.0 || dist <= 45);
          const playerPlannedHold = engine.pccRegulation.holdUntilNotice
            ? Math.max(0, engine.pccRegulation.holdRemainingSec)
            : 0;
          const isPlayerPlannedPcc =
            engine.pccRegulation.holdUntilNotice &&
            isPlannedHoldReason(engine.pccRegulation.holdReason);
          const playerPaceScale =
            engine.playerPaceMode === 'SLOW' ? 1.25 : engine.playerPaceMode === 'CATCHUP' ? 0.92 : 1.0;
          const travelEta = computeRouteEtaSec(
            engine.tram.s,
            oppStopS,
            true,
            engine.tram.speedMs,
            playerPaceScale
          );
          const etaSec = travelEta + playerPlannedHold + engine.radioIncidentHoldTimer;
          const etaMin = toClockEtaMin(etaSec, playerAtQuai2, approaching);
          const curPlayerDelay = engine.computeCurrentDelaySeconds();
          const delayed =
            !playerAtQuai2 &&
            (isTrafficInterrupted ||
              engine.radioIncidentHoldTimer > 0 ||
              engine.playerClosedStallSec >= 25 ||
              (engine.pccRegulation.holdUntilNotice && !isPlayerPlannedPcc) ||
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
          ? now - engine.lastTrack2DepartSimSec > headwaySec + 75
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
        engine.direction === 'SOUTHBOUND'
          ? true
          : !engine.aheadTrams.some(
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
            ? now - engine.lastTrack2DepartSimSec > headwaySec + 60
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
      lineId: engine.lineId,
      clockLabel: engine.getSielClockLabel(),
      lineDisruptionMessage: isClosedStation
        ? `STATION FERMÉE · PAS D'ARRÊT${stationIncidentLabel ? ` (${stationIncidentLabel})` : ''}`
        : stationIncidentLabel
          ? `${stationIncidentLabel} · Régulation en cours`
          : engine.lineDisruption?.active
            ? engine.lineDisruption.message
            : null,
      interruptedZone,
      dir1Label,
      dir1Arrivals,
      dir1Stops: engine.stations.map((s) => s.name),
      dir1EndOfService,
      dir2Label,
      dir2Arrivals,
      dir2Stops: [...engine.stations].reverse().map((s) => s.name),
      dir2EndOfService,
      endOfService: sielEndOfService,
      endOfServiceMessage,
    };
    engine.sielCache.set(stationId, { bucket: sielBucket, key: sielKey, data: sielResult });
    return sielResult;
  }
