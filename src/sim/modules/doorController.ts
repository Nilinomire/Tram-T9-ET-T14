/**
 * Rôle : Pilote l'ouverture, la fermeture, l'isolation, le verrouillage et le blocage réaliste des portes passagers et cabine (G1/D1).
 * Lit : engine (tram, stations, météo, nextStationIndex), doorBlockingModel, passengerManager, signalStateMachine, audioEngine, data/announcements.
 * Modifie : engine.tram (doorState, doorLeft/RightOpenings, doorLeft/RightStates, isolated*Doors, blockedDoor*, doorsLocked, passengerCount) et signaux de sortie de station.
 * Ne doit pas : Ouvrir ou déverrouiller les portes lorsque le tramway est en mouvement, ni dessiner ou appeler React directement.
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
  canArmStationExitSignal,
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
  CLOSING_WARNING_WINDOW_SEC,
  computeForcedCloseJamProbability,
} from '../doorBlockingModel';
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

export function handleStationPlatformDoorArrivalImpl(engine: TramSimulationEngine, platform: RouteStation) {
    const activeTerm = engine.getActiveTerminusStation();
    if (engine.evacuatedEmptyRun && platform.id !== activeTerm.id && engine.tram.passengerCount === 0) {
      engine.pushToast(
        `Rame évacuée (HLP) : poursuivez sans arrêt jusqu’à l’aiguillage de ${activeTerm.name}.`,
        'INFO'
      );
    }
    engine.serveStationArrival(platform);
    const isPlayerCabATp = engine.tram.activeCab === 'A' && platform.id === engine.playerShortTurnStationId;
    const isPlayerCabBTp = engine.tram.activeCab === 'B' && platform.id === engine.playerShortTurnStationId;
    const isFinalTerm =
      (engine.tram.activeCab === 'A' &&
        (platform.order === engine.stations.length ||
          platform.id === engine.pccRegulation.provisionalTerminusId ||
          isPlayerCabATp)) ||
      (engine.tram.activeCab === 'B' && (platform.order === 1 || isPlayerCabBTp));
    if (isFinalTerm) {
      if (engine.tram.onDepartureTrack) {
        engine.tram.terminusPhase = 'AT_DEPARTURE_PLATFORM';
        if (engine.tram.returnDepartureSimSec === null) {
          engine.tram.returnDepartureSimSec =
            isPlayerCabATp || isPlayerCabBTp
              ? engine.telemetry.simTimeSec + 18
              : engine.computePlayerReturnDepartureSec(false);
        }
        if (engine.tram.activeCab === 'A') {
          engine.initReturnSchedule(engine.tram.returnDepartureSimSec);
        }
        const remPause = Math.max(
          0,
          Math.round(engine.tram.returnDepartureSimSec - engine.telemetry.simTimeSec)
        );
        engine.tram.departureCountdownSec = remPause;
        engine.tram.departureAuthorized = remPause <= 0;
        if (engine.tram.activeCab === 'A') {
          if (engine.playerShortTurnStationId && platform.id === engine.playerShortTurnStationId) {
            engine.pushToast(
              'Quai de départ (TP) : réglez manuellement la direction / le mode sur le SAEIV avant de repartir.',
              'INFO'
            );
          } else {
            engine.pushToast(
              'Quai de départ (diagonale) : inversez de cabine et réglez manuellement la direction / le mode sur le SAEIV.',
              'INFO'
            );
          }
        } else {
          engine.pushToast('Terminus : pensez à régler manuellement la direction / le mode sur le SAEIV.', 'INFO');
        }
      } else {
        engine.tram.terminusPhase = engine.isSingleTrack ? 'AT_DEPARTURE_PLATFORM' : 'AT_ARRIVAL_PLATFORM';
        if (engine.tram.returnDepartureSimSec === null) {
          engine.tram.returnDepartureSimSec =
            isPlayerCabATp || isPlayerCabBTp
              ? engine.telemetry.simTimeSec + 18
              : engine.computePlayerReturnDepartureSec(!engine.isSingleTrack);
        }
        engine.pushToast('Terminus : pensez à régler manuellement la direction / le mode sur le SAEIV.', 'INFO');
      }
    }
  }

export function isSideAuthorizedImpl(engine: TramSimulationEngine, side: DoorSide) : boolean {
    return engine.tram.authorizedSide === side || engine.tram.authorizedSide === 'BOTH';
  }

export function getDoorDemandActiveImpl(engine: TramSimulationEngine, atStation: RouteStation | null) : boolean {
    if (!atStation) return false;
    const activeTermSt = engine.getActiveTerminusStation();
    const isArrivalTermStop =
      !engine.tram.onDepartureTrack &&
      ((atStation.id === activeTermSt.id && engine.tram.activeCab === 'A') ||
        ((atStation.order === 1 || atStation.id === engine.playerShortTurnStationId) &&
          engine.tram.activeCab === 'B'));
    if (engine.activeStopAlightLeft > 0) return true;
    return (
      !isArrivalTermStop &&
      !engine.isPlayerNoPassengers() &&
      atStation.platformPassengers > 0 &&
      engine.tram.passengerCount < engine.tram.maxPassengers
    );
  }

export function seedPassengerDoorButtonsImpl(engine: TramSimulationEngine, side: DoorSide, atStation: RouteStation | null) {
    if (!engine.getDoorDemandActive(atStation)) return;
    const iso = side === 'LEFT' ? engine.tram.isolatedLeftDoors : engine.tram.isolatedRightDoors;
    const states = side === 'LEFT' ? engine.tram.doorLeftStates : engine.tram.doorRightStates;
    const requests = side === 'LEFT' ? engine.tram.doorLeftRequests : engine.tram.doorRightRequests;
    const candidates: number[] = [];
    for (let d = 0; d < engine.getDoorCount(); d++) {
      if (!iso[d] && states[d] === 'CLOSED') {
        candidates.push(d);
      }
    }
    if (candidates.length === 0) return;
    const demandCount =
      engine.activeStopAlightLeft + (atStation ? Math.min(40, atStation.platformPassengers) : 0);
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
    engine.doorDemandCooldownSec = 0.25;
  }

export function handleAllDoorsClosedAndLockedImpl(engine: TramSimulationEngine, atStation: RouteStation | null) {
    const activeTermSt = engine.getActiveTerminusStation();
    if (!atStation) return;
    atStation.actualDepartureSec = engine.telemetry.simTimeSec;
    if (engine.tram.activeCab === 'B') {
      atStation.lastServedOppSimSec = engine.telemetry.simTimeSec;
      if (
        atStation.id === activeTermSt.id &&
        !engine.playerEarlyReliefDeparture &&
        engine.tram.terminusPhase !== 'AT_DEPARTURE_PLATFORM'
      ) {
        engine.lastTrack2DepartSimSec = engine.telemetry.simTimeSec;
      }
    } else {
      atStation.lastServedSimSec = engine.telemetry.simTimeSec;
      if (
        atStation.order === 1 &&
        !engine.playerEarlyReliefDeparture &&
        engine.tram.terminusPhase !== 'AT_DEPARTURE_PLATFORM'
      ) {
        engine.lastTrack1DepartSimSec = engine.telemetry.simTimeSec;
      }
    }
    engine.playerEarlyReliefDeparture = false;
    const isPlayerPersonalCabATp =
      engine.tram.activeCab === 'A' &&
      engine.playerShortTurnStationId !== null &&
      atStation.id === engine.playerShortTurnStationId &&
      engine.pccRegulation.provisionalTerminusId !== atStation.id;
    const isPlayerPersonalCabBTp =
      engine.tram.activeCab === 'B' &&
      engine.playerShortTurnStationId !== null &&
      atStation.id === engine.playerShortTurnStationId;

    if (engine.isSingleTrack) {
      const termName = activeTermSt.name;
      const origName = engine.stations[0]?.name ?? 'Esbly';
      if (atStation.id === activeTermSt.id && engine.tram.activeCab === 'A') {
        engine.tram.terminusPhase = 'AT_DEPARTURE_PLATFORM';
        engine.tram.onDepartureTrack = true;
        if (engine.tram.returnDepartureSimSec === null) {
          engine.tram.returnDepartureSimSec = engine.computePlayerReturnDepartureSec(false);
        }
        if (engine.sandbox.aiPlayerTramAutopilot) {
          engine.applyCabSwitchGeometryAndSchedule('B', true);
        } else {
          engine.pushToast(
            `Terminus ${termName} : retournement à quai. Éteignez la cabine (P) et passez en Cabine B pour repartir.`,
            'INFO'
          );
        }
        return;
      } else if (atStation.order === 1 && engine.tram.activeCab === 'B') {
        engine.tram.terminusPhase = 'AT_DEPARTURE_PLATFORM';
        engine.tram.onDepartureTrack = false;
        if (engine.tram.returnDepartureSimSec === null) {
          engine.tram.returnDepartureSimSec = engine.computePlayerReturnDepartureSec(false);
        }
        if (engine.sandbox.aiPlayerTramAutopilot) {
          engine.applyCabSwitchGeometryAndSchedule('A', true);
        } else {
          engine.pushToast(
            `Terminus ${origName} : retournement à quai. Éteignez la cabine (P) et passez en Cabine A pour repartir.`,
            'INFO'
          );
        }
        return;
      }
    }

    if (atStation.id === activeTermSt.id && engine.tram.activeCab === 'A') {
      if (!engine.tram.onDepartureTrack) {
        if (engine.playerLockedToOrlyDepot && engine.direction === 'SOUTHBOUND' && !engine.isSingleTrack) {
          engine.tram.tiroirBranch = 1;
          engine.tram.terminusPhase = 'SHUNT_TO_TIROIR';
          engine.tram.tiroirEntrySimSec = engine.telemetry.simTimeSec;
          engine.tram.tiroirShuntOpen = engine.isTerminusTiroirEntryOpen(activeTermSt.s, 'PLAYER');
          engine.tram.returnDepartureSimSec = null;
          engine.tram.departureCountdownSec = null;
          engine.tram.departureAuthorized = false;
          engine.evacuatedEmptyRun = true;
          engine.sielCache.clear();
          engine.pushToast(
            'Fin de service : aiguillage verrouillé Voie 1 directe vers le dépôt d’Orly (retournement désactivé).',
            'INFO'
          );
        } else if (isPlayerPersonalCabATp && atStation.order < engine.stations.length) {
          engine.tram.terminusPhase = 'AT_ARRIVAL_PLATFORM';
          if (engine.tram.returnDepartureSimSec === null) {
            engine.tram.returnDepartureSimSec = engine.telemetry.simTimeSec + 18;
          }
          engine.pushToast(
            `Terminus provisoire ${atStation.name} : éteignez le tram et passez en Cabine B pour repartir.`,
            'INFO'
          );
        } else {
          const entryAspect = engine.getTerminusTiroirEntryAspect(activeTermSt.s, 'PLAYER');
          engine.tram.tiroirBranch = entryAspect === 'ORANGE_DIAGONAL' ? 2 : 1;
          engine.tram.terminusPhase = 'SHUNT_TO_TIROIR';
          engine.tram.tiroirEntrySimSec = engine.telemetry.simTimeSec;
          engine.tram.tiroirShuntOpen = entryAspect !== 'RED_HORIZONTAL';
          if (engine.tram.returnDepartureSimSec === null) {
            engine.tram.returnDepartureSimSec = engine.computePlayerReturnDepartureSec(true);
          }
          engine.pushToast(
            engine.tram.tiroirBranch === 2
              ? 'Tiroir Voie 2 déviée ouvert — avancez dans la voie de rangement parallèle (+92 m).'
              : 'Tiroir Voie 1 directe ouvert — avancez tout droit jusqu’au repère TIROIR (+92 m).',
            'INFO'
          );
        }
      } else if (engine.sandbox.aiPlayerTramAutopilot) {
        engine.applyCabSwitchGeometryAndSchedule('B', true);
      }
    } else if ((atStation.order === 1 || isPlayerPersonalCabBTp) && engine.tram.activeCab === 'B') {
      if (!engine.tram.onDepartureTrack) {
        if (engine.playerLockedToOrlyDepot && engine.direction === 'NORTHBOUND' && !engine.isSingleTrack && atStation.order === 1) {
          engine.tram.tiroirBranch = 1;
          engine.tram.terminusPhase = 'SHUNT_TO_TIROIR';
          engine.tram.tiroirEntrySimSec = engine.telemetry.simTimeSec;
          engine.tram.tiroirShuntOpen = engine.isOriginTiroirEntryOpen('PLAYER');
          engine.tram.returnDepartureSimSec = null;
          engine.tram.departureCountdownSec = null;
          engine.tram.departureAuthorized = false;
          engine.evacuatedEmptyRun = true;
          engine.sielCache.clear();
          engine.pushToast(
            'Fin de service : aiguillage verrouillé Voie 1 directe vers le dépôt d’Orly (retournement désactivé).',
            'INFO'
          );
        } else if (isPlayerPersonalCabBTp && atStation.order > 1) {
          engine.tram.terminusPhase = 'AT_ARRIVAL_PLATFORM';
          if (engine.tram.returnDepartureSimSec === null) {
            engine.tram.returnDepartureSimSec = engine.telemetry.simTimeSec + 18;
          }
          engine.pushToast(
            `Terminus provisoire ${atStation.name} : éteignez le tram et passez en Cabine A pour repartir.`,
            'INFO'
          );
        } else {
          const entryAspect = engine.getOriginTiroirEntryAspect('PLAYER');
          engine.tram.tiroirBranch = entryAspect === 'ORANGE_DIAGONAL' ? 2 : 1;
          engine.tram.terminusPhase = 'SHUNT_TO_TIROIR';
          engine.tram.tiroirEntrySimSec = engine.telemetry.simTimeSec;
          engine.tram.tiroirShuntOpen = entryAspect !== 'RED_HORIZONTAL';
          if (engine.tram.returnDepartureSimSec === null) {
            engine.tram.returnDepartureSimSec = engine.computePlayerReturnDepartureSec(true);
          }
          engine.pushToast(
            engine.tram.tiroirBranch === 2
              ? 'Tiroir origine Voie 2 déviée ouvert — avancez jusqu’au repère TIROIR pour rebrousser.'
              : 'Tiroir origine Voie 1 directe ouvert — avancez jusqu’au repère TIROIR pour rebrousser.',
            'INFO'
          );
        }
      } else if (engine.sandbox.aiPlayerTramAutopilot) {
        engine.applyCabSwitchGeometryAndSchedule('A', true);
      }
    } else if (
      (engine.tram.activeCab === 'B' || engine.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM') &&
      engine.tram.departureAuthorized
    ) {
      if (engine.tram.activeCab === 'A' && atStation.order === 1) {
        atStation.served = true;
        engine.nextStationIndex = Math.min(engine.stations.length - 1, 1);
      } else if (engine.tram.activeCab === 'B' && atStation.id === activeTermSt.id) {
        engine.returnServedIds.add(atStation.id);
      }
      engine.tram.terminusPhase = engine.tram.activeCab === 'B' ? 'RETURN_READY' : 'NONE';
      engine.pushToast('Portes fermées & verrouillées — Départ autorisé !', 'INFO');
    }
  }

export function syncAggregateDoorStateImpl(engine: TramSimulationEngine, atStation: RouteStation | null) {
    let anyOpen = false;
    let anyOpening = false;
    let anyClosing = false;
    let leftActive = false;
    let rightActive = false;

    for (let d = 0; d < engine.getDoorCount(); d++) {
      const ls = engine.tram.doorLeftStates[d];
      const rs = engine.tram.doorRightStates[d];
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

    engine.tram.doorState = nextState;
    if (nextState === 'CLOSED') {
      engine.tram.openSide = null;
      engine.tram.doorCloseSlowed = false;
      if (engine.pendingLockOnClose && !engine.tram.doorsLocked && engine.tram.authorizedSide === null) {
        engine.tram.doorsLocked = true;
        engine.pendingLockOnClose = false;
        engine.tram.doorForceCloseNeeded = false;
        engine.tram.doorManualFixNeeded = false;
        engine.tram.doorManualPhase = 'NONE';
        engine.stationDoorFailCount = 0;
        engine.doorReopenCountAtStop = 0;
        engine.doorBlockReopenPhaseTimer = 0;
        engine.doorForcedPushTimer = 0;
        engine.doorForcedPushWillSucceed = false;
        engine.doorClosingWarningSimSec = -999;
        engine.doorBlockedGapByIdx = {};
        engine.tram.blockedDoorIndex = null;
        engine.tram.blockedDoorSide = null;
        engine.tram.blockedDoorIndices = [];
        engine.tram.doorBlockMode = 'NONE';
        engine.tram.forceCloseAttempts = 0;
        engine.handleAllDoorsClosedAndLocked(atStation);
      }
    } else {
      engine.tram.openSide =
        leftActive && rightActive
          ? 'BOTH'
          : leftActive
            ? 'LEFT'
            : rightActive
              ? 'RIGHT'
              : (engine.tram.authorizedSide ?? engine.tram.openSide);
    }
  }

export function armStationExitSignalForPlatformImpl(engine: TramSimulationEngine, platform: RouteStation | null) {
    const isCabA = engine.tram.activeCab === 'A';
    const targetKind = isCabA ? 'STATION_EXIT' : 'STATION_ENTRY';
    let exitIx = platform
      ? engine.intersections.find(
          (ix) => ix.kind === targetKind && ix.stationId === platform.id
        )
      : undefined;
    // Fallback si la rame s'est arrêtée légèrement trop loin pour findPlatformAtTram()
    if (!exitIx && !engine.tram.onDepartureTrack) {
      let bestDist = Infinity;
      for (const ix of engine.intersections) {
        if (ix.kind !== targetKind) continue;
        const d = isCabA ? ix.s - engine.tram.s : engine.tram.s - ix.s;
        const maxLook = isCabA ? 36 : 72;
        if (d >= -2 && d <= maxLook && d < bestDist) {
          bestDist = d;
          exitIx = ix;
        }
      }
    }
    if (!exitIx) return;
    engine.exitSigArmedId = exitIx.id;
    engine.exitSigElapsedSec = 0;
    if (engine.exitSigTimedOutId === exitIx.id) {
      engine.exitSigTimedOutId = null;
    }
    if (isCabA) {
      exitIx.timedOutAwaitingRedetect = false;
      // Si le signal est déjà armé et en cours de séquence dans ce sens, ne jamais le réinitialiser.
      if (!canArmStationExitSignal({ diamondActive: Boolean(exitIx.sacDiamond), aspect: exitIx.r17 })) {
        return;
      }
      exitIx.loopTriggered = true;
      exitIx.sacDiamond = true;
      exitIx.diamondDuration = computeStationExitWaitTimeSec();
      exitIx.diamondElapsed = 0;
    } else {
      exitIx.timedOutAwaitingRedetectRev = false;
      if (
        !canArmStationExitSignal({
          diamondActive: Boolean(exitIx.sacDiamondRev),
          aspect: exitIx.r17Rev ?? exitIx.r17,
        })
      ) {
        return;
      }
      exitIx.loopTriggered = true;
      exitIx.sacDiamondRev = true;
      exitIx.diamondDurationRev = computeStationExitWaitTimeSec();
      exitIx.diamondElapsedRev = 0;
    }
  }

export function beginSideClosingImpl(engine: TramSimulationEngine, side: DoorSide | 'BOTH', lockOnClose: boolean, forced = false) {
    const platform = engine.findPlatformAtTram();
    if (side === 'BOTH') {
      engine.tram.authorizedSide = null;
    }
    const wasForcedReclose =
      forced ||
      engine.tram.blockedDoorIndex !== null ||
      (engine.tram.blockedDoorIndices?.length ?? 0) > 0 ||
      engine.tram.doorForceCloseNeeded;
    if (wasForcedReclose) {
      engine.tram.blockedDoorIndex = null;
      engine.tram.blockedDoorSide = null;
      engine.tram.blockedDoorIndices = [];
      engine.tram.doorBlockMode = 'NONE';
      engine.tram.doorForceCloseNeeded = false;
      engine.blockedAutoClearTimer = 0;
      engine.doorBlockReopenPhaseTimer = 0;
      engine.doorForcedPushTimer = 0;
      engine.doorBlockedGapByIdx = {};
      engine.activeIncident = null;
      if (forced) {
        engine.telemetry.incidentsResolved += 1;
      }
    }
    const crowdStress = Math.max(
      engine.tram.passengerCount / Math.max(1, engine.tram.maxPassengers),
      platform ? platform.platformPassengers / 85 : 0
    );
    if (lockOnClose) {
      engine.pendingLockOnClose = true;
      // Le signal de sortie s'active uniquement sur demande normale de fermeture avec verrouillage (pas fermeture auto sans verrou)
      engine.armStationExitSignalForPlatform(platform);
    }
    engine.tram.doorCloseSlowed = !forced && crowdStress > 0.72;
    engine.tram.doorTimer = forced ? 2.2 : 6.0;
    const signalDelaySec = forced ? 0.55 : 2.0;

    let anyClosingStarted = false;
    const applySide = (s: DoorSide) => {
      const states = s === 'LEFT' ? engine.tram.doorLeftStates : engine.tram.doorRightStates;
      const requests = s === 'LEFT' ? engine.tram.doorLeftRequests : engine.tram.doorRightRequests;
      const idle = s === 'LEFT' ? engine.doorLeftIdleTimers : engine.doorRightIdleTimers;
      const sigDelay = s === 'LEFT' ? engine.doorCloseSignalDelayLeft : engine.doorCloseSignalDelayRight;
      for (let d = 0; d < engine.getDoorCount(); d++) {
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
      engine.tram.doorState = 'CLOSING';
      if (forced) {
        audioEngine.playHarshForceCloseSound(
          engine.getPlayerTramSpatialScale(100),
          engine.sandbox.timeScale
        );
      } else {
        audioEngine.playDoorChime(
          true,
          engine.getPlayerTramSpatialScale(95),
          engine.sandbox.timeScale
        );
      }
    }
    engine.syncAggregateDoorState(platform);
  }

export function beginDoorClosingImpl(engine: TramSimulationEngine, lockOnClose: boolean, forced = false) {
    engine.beginSideClosing(engine.tram.openSide ?? 'BOTH', lockOnClose, forced);
  }

export function setDoorOpenModeImpl(engine: TramSimulationEngine, mode: DoorOpenMode) {
    if (engine.tram.doorOpenMode === mode) return;
    engine.tram.doorOpenMode = mode;
    if (
      mode === 'AUTO' &&
      engine.tram.speedKmh <= 0.6 &&
      engine.tram.powered &&
      !engine.tram.doorsLocked &&
      engine.tram.authorizedSide !== null &&
      !engine.tram.doorManualFixNeeded
    ) {
      let openedAny = false;
      const openAllOnSide = (side: DoorSide) => {
        const iso = side === 'LEFT' ? engine.tram.isolatedLeftDoors : engine.tram.isolatedRightDoors;
        const states = side === 'LEFT' ? engine.tram.doorLeftStates : engine.tram.doorRightStates;
        const requests = side === 'LEFT' ? engine.tram.doorLeftRequests : engine.tram.doorRightRequests;
        const busy = side === 'LEFT' ? engine.doorLeftBusyTimers : engine.doorRightBusyTimers;
        const idle = side === 'LEFT' ? engine.doorLeftIdleTimers : engine.doorRightIdleTimers;
        const sigDelay = side === 'LEFT' ? engine.doorCloseSignalDelayLeft : engine.doorCloseSignalDelayRight;
        for (let d = 0; d < engine.getDoorCount(); d++) {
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
      if (engine.tram.authorizedSide === 'LEFT' || engine.tram.authorizedSide === 'BOTH') {
        openAllOnSide('LEFT');
      }
      if (engine.tram.authorizedSide === 'RIGHT' || engine.tram.authorizedSide === 'BOTH') {
        openAllOnSide('RIGHT');
      }
      if (openedAny) {
        engine.pendingLockOnClose = false;
        engine.tram.doorTimer = Math.max(engine.tram.doorTimer, 2.6);
        audioEngine.playDoorChime(false, engine.getPlayerTramSpatialScale(95), engine.sandbox.timeScale);
      }
      engine.syncAggregateDoorState(engine.findPlatformAtTram());
    } else if (
      mode === 'MANUAL' &&
      engine.tram.speedKmh <= 0.6 &&
      engine.tram.powered &&
      !engine.tram.doorsLocked &&
      engine.tram.authorizedSide !== null
    ) {
      const plat = engine.findPlatformAtTram();
      if (engine.tram.authorizedSide === 'LEFT' || engine.tram.authorizedSide === 'BOTH') {
        engine.seedPassengerDoorButtons('LEFT', plat);
      }
      if (engine.tram.authorizedSide === 'RIGHT' || engine.tram.authorizedSide === 'BOTH') {
        engine.seedPassengerDoorButtons('RIGHT', plat);
      }
    }
    engine.pushToast(
      mode === 'AUTO'
        ? 'Mode portes : Ouverture automatique de toutes les portes.'
        : 'Mode portes : Ouverture manuelle par les voyageurs (boutons).',
      'INFO'
    );
  }

export function toggleDoorOpenModeImpl(engine: TramSimulationEngine) {
    engine.setDoorOpenMode(engine.tram.doorOpenMode === 'AUTO' ? 'MANUAL' : 'AUTO');
  }

export function setDoorAutoCloseEnabledImpl(engine: TramSimulationEngine, enabled: boolean) {
    if (engine.tram.doorAutoCloseEnabled === enabled) return;
    engine.tram.doorAutoCloseEnabled = enabled;
    if (enabled) {
      for (let d = 0; d < engine.getDoorCount(); d++) {
        engine.doorLeftIdleTimers[d] = 0;
        engine.doorRightIdleTimers[d] = 0;
      }
      engine.pushToast(
        'Fermeture auto activée (ON) : chaque porte vide se referme seule sans verrouiller.',
        'INFO'
      );
    } else {
      engine.pushToast(
        'Fermeture auto désactivée (OFF) : les portes restent ouvertes jusqu’à commande conducteur.',
        'INFO'
      );
    }
  }

export function toggleDoorAutoCloseImpl(engine: TramSimulationEngine) {
    engine.setDoorAutoCloseEnabled(!engine.tram.doorAutoCloseEnabled);
  }

export function pressPassengerDoorButtonImpl(engine: TramSimulationEngine, side?: DoorSide, specificDoorIdx?: number) {
    if (engine.tram.doorsLocked) {
      engine.pushToast('Portes verrouillées : ouverture interdite par la cabine.', 'WARNING');
      return;
    }
    if (engine.tram.speedKmh > 0.8) {
      engine.pushToast('Ouverture interdite en circulation (> 0,5 km/h).', 'WARNING');
      return;
    }
    if (
      engine.accidentRecovery?.active &&
      engine.accidentRecovery.involvingPlayer &&
      engine.accidentRecovery.severity === 'SEVERE' &&
      !engine.accidentRecovery.power750vCut
    ) {
      engine.pushToast(
        'Ouverture interdite : attendez la coupure 750V et la neutralisation de voie par le PCC.',
        'CRITICAL'
      );
      return;
    }
    const platform = engine.findPlatformAtTram();
    const effSide: DoorSide =
      side ??
      (engine.tram.authorizedSide === 'LEFT' || engine.tram.authorizedSide === 'RIGHT'
        ? engine.tram.authorizedSide
        : platform
          ? engine.getPlatformSideForActiveCab(platform)
          : engine.tram.openSide === 'LEFT'
            ? 'LEFT'
            : engine.isSingleTrack && engine.tram.activeCab === 'B'
              ? 'LEFT'
              : 'RIGHT');
    const sideStates = effSide === 'LEFT' ? engine.tram.doorLeftStates : engine.tram.doorRightStates;
    const isoArr = effSide === 'LEFT' ? engine.tram.isolatedLeftDoors : engine.tram.isolatedRightDoors;
    const busy = effSide === 'LEFT' ? engine.doorLeftBusyTimers : engine.doorRightBusyTimers;
    const idle = effSide === 'LEFT' ? engine.doorLeftIdleTimers : engine.doorRightIdleTimers;
    const requests = effSide === 'LEFT' ? engine.tram.doorLeftRequests : engine.tram.doorRightRequests;
    const sigDelay = effSide === 'LEFT' ? engine.doorCloseSignalDelayLeft : engine.doorCloseSignalDelayRight;

    let anyOpened = false;
    for (let d = 0; d < engine.getDoorCount(); d++) {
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
      engine.tram.doorTimer = Math.max(engine.tram.doorTimer, 3.2);
      if (!engine.tram.authorizedSide) {
        engine.tram.authorizedSide = effSide;
      } else if (engine.tram.authorizedSide !== effSide) {
        engine.tram.authorizedSide = 'BOTH';
      }
      audioEngine.playSwitchClick(true);
      const chimeScale = engine.getPlayerTramSpatialScale(95);
      if (chimeScale > 0.02) audioEngine.playDoorChime(false, chimeScale, engine.sandbox.timeScale);
      engine.syncAggregateDoorState(platform);
      const sideWord = effSide === 'LEFT' ? 'gauche' : 'droite';
      const doorCode = specificDoorIdx !== undefined ? `${effSide === 'LEFT' ? 'G' : 'D'}${6 - specificDoorIdx}` : null;
      engine.pushToast(
        doorCode
          ? `Bouton porte ${doorCode} actionné · Ouverture de la porte (${sideWord}).`
          : `Bouton porte actionné · Ouverture des portes (${sideWord}).`,
        'INFO'
      );
    }
  }

export function lockDoorsImpl(engine: TramSimulationEngine) {
    if (engine.tram.doorState === 'CLOSED') {
      const platform = engine.findPlatformAtTram();
      engine.tram.doorsLocked = true;
      engine.tram.authorizedSide = null;
      engine.tram.openSide = null;
      engine.tram.doorTimer = 0;
      engine.pendingLockOnClose = false;
      engine.tram.blockedDoorIndex = null;
      engine.tram.blockedDoorSide = null;
      engine.tram.blockedDoorIndices = [];
      engine.tram.doorBlockMode = 'NONE';
      engine.tram.doorForceCloseNeeded = false;
      engine.tram.doorManualFixNeeded = false;
      engine.tram.doorManualPhase = 'NONE';
      engine.stationDoorFailCount = 0;
      engine.doorOpenDurationAtStopSec = 0;
      engine.doorReopenCountAtStop = 0;
      engine.doorBlockReopenPhaseTimer = 0;
      engine.doorForcedPushTimer = 0;
      engine.doorForcedPushWillSucceed = false;
      engine.doorClosingWarningSimSec = -999;
      engine.doorBlockedGapByIdx = {};
      engine.tram.forceCloseAttempts = 0;
      audioEngine.playSwitchClick(true);
      if (platform) {
        const isCabB = engine.tram.activeCab === 'B';
        const alreadyServed = isCabB ? engine.returnServedIds.has(platform.id) : platform.served;
        if (!alreadyServed && engine.tram.terminusPhase !== 'AT_ARRIVAL_PLATFORM' && engine.tram.terminusPhase !== 'AT_DEPARTURE_PLATFORM') {
          engine.serveStationArrival(platform);
        }
      }
      engine.armStationExitSignalForPlatform(platform);
      engine.handleAllDoorsClosedAndLocked(platform);
      engine.pushToast('Portes verrouillées — interdiction d’ouverture engagée.', 'INFO');
    }
  }

export function pressDoorSideImpl(engine: TramSimulationEngine, side: DoorSide) {
    if (engine.status !== 'RUNNING' || engine.tram.controlMode !== 'DRIVING') return;
    if (!engine.tram.powered) {
      engine.pushToast('Rame éteinte : rallumez le tram pour manœuvrer les portes.', 'WARNING');
      return;
    }
    if (engine.tram.speedKmh > 0.6) {
      engine.pushToast('Ouverture impossible en circulation (> 0,5 km/h).', 'WARNING');
      return;
    }
    // On autorise toujours le conducteur à rouvrir / refermer même si un blocage recommande une intervention manuelle

    // Si les portes sont fermées mais non verrouillées, le conducteur verrouille les portes pour interdire l'ouverture
    if (engine.tram.doorState === 'CLOSED' && !engine.tram.doorsLocked) {
      engine.lockDoors();
      return;
    }

    const platform = engine.findPlatformAtTram();
    const otherSide: DoorSide = side === 'LEFT' ? 'RIGHT' : 'LEFT';
    const isThisAuthorized = engine.isSideAuthorized(side);
    const otherAuthorized = engine.isSideAuthorized(otherSide);
    const sideStates = side === 'LEFT' ? engine.tram.doorLeftStates : engine.tram.doorRightStates;
    const otherStates = otherSide === 'LEFT' ? engine.tram.doorLeftStates : engine.tram.doorRightStates;
    const sideHasActive = sideStates.some((s) => s === 'OPEN' || s === 'OPENING');
    const otherHasActive = otherStates.some((s) => s === 'OPEN' || s === 'OPENING');

    // Si ce côté est déjà autorisé ou ouvert -> fermer & verrouiller
    if (
      isThisAuthorized ||
      sideHasActive
    ) {
      engine.tram.authorizedSide = otherAuthorized || otherHasActive ? otherSide : null;
      const shouldLock = engine.tram.authorizedSide === null;
      if (sideHasActive) {
        engine.beginSideClosing(side, shouldLock, false);
        engine.pushToast(
          shouldLock
            ? `Fermeture & verrouillage des portes (${side === 'LEFT' ? 'gauche' : 'droite'}).`
            : `Fermeture côté ${side === 'LEFT' ? 'GAUCHE' : 'DROIT'} (côté ${otherSide === 'LEFT' ? 'gauche' : 'droit'} encore autorisé).`,
          'INFO'
        );
      } else {
        if (shouldLock && !engine.tram.doorsLocked) {
          engine.tram.doorsLocked = true;
          engine.pendingLockOnClose = false;
          audioEngine.playSwitchClick(true);
          engine.armStationExitSignalForPlatform(platform);
          engine.handleAllDoorsClosedAndLocked(platform);
          engine.pushToast('Portes verrouillées — signal de sortie de station libéré.', 'INFO');
        }
        engine.syncAggregateDoorState(platform);
      }
      return;
    }

    const isoArr =
      side === 'LEFT' ? engine.tram.isolatedLeftDoors : engine.tram.isolatedRightDoors;
    if (isoArr.every(Boolean)) {
      engine.pushToast(
        `Toutes les portes côté ${side === 'LEFT' ? 'GAUCHE' : 'DROITE'} sont isolées manuellement.`,
        'WARNING'
      );
      return;
    }

    engine.tram.blockedDoorIndex = null;
    engine.tram.blockedDoorSide = null;
    engine.tram.blockedDoorIndices = [];
    engine.tram.doorBlockMode = 'NONE';
    engine.tram.doorForceCloseNeeded = false;
    engine.tram.doorCloseSlowed = false;
    engine.doorBlockReopenPhaseTimer = 0;
    engine.doorForcedPushTimer = 0;
    engine.doorBlockedGapByIdx = {};
    engine.tram.forceCloseAttempts = 0;
    engine.stationDoorFailCount = 0;
    engine.tram.doorsLocked = false;
    engine.pendingLockOnClose = false;
    engine.tram.authorizedSide = otherAuthorized || otherHasActive ? 'BOTH' : side;

    if (platform) {
      const expectedSide = engine.getPlatformSideForActiveCab(platform);
      if (side !== expectedSide) {
        engine.pushToast(
          `Attention : le quai de ${platform.name} est côté ${expectedSide === 'LEFT' ? 'GAUCHE' : 'DROITE'} !`,
          'WARNING'
        );
      }
      engine.handleStationPlatformDoorArrival(platform);
    }

    const requests = side === 'LEFT' ? engine.tram.doorLeftRequests : engine.tram.doorRightRequests;
    const busy = side === 'LEFT' ? engine.doorLeftBusyTimers : engine.doorRightBusyTimers;
    const idle = side === 'LEFT' ? engine.doorLeftIdleTimers : engine.doorRightIdleTimers;
    const sigDelay = side === 'LEFT' ? engine.doorCloseSignalDelayLeft : engine.doorCloseSignalDelayRight;

    if (engine.tram.doorOpenMode === 'AUTO') {
      for (let d = 0; d < engine.getDoorCount(); d++) {
        requests[d] = false;
        idle[d] = 0;
        sigDelay[d] = 0;
        if (!isoArr[d]) {
          sideStates[d] = 'OPENING';
          busy[d] = 1.25;
        }
      }
      engine.tram.doorTimer = 3.0;
      audioEngine.playDoorChime(false, engine.getPlayerTramSpatialScale(95), engine.sandbox.timeScale);
      engine.syncAggregateDoorState(platform);
    } else {
      // Ouverture manuelle par les voyageurs (boutons) : restent fermées jusqu'à appui bouton
      for (let d = 0; d < engine.getDoorCount(); d++) {
        requests[d] = false;
        idle[d] = 0;
      }
      engine.seedPassengerDoorButtons(side, platform);
      engine.syncAggregateDoorState(platform);
      engine.pushToast(
        `Ouverture ${side === 'LEFT' ? 'GAUCHE' : 'DROITE'} autorisée (mode boutons voyageurs).`,
        'INFO'
      );
    }
  }

export function forceOpenSideDoorsImpl(engine: TramSimulationEngine, preferredSide?: DoorSide) {
    if (engine.status !== 'RUNNING' || engine.tram.controlMode !== 'DRIVING') return;
    if (!engine.tram.powered) {
      engine.pushToast('Rame éteinte : rallumez le tram pour manœuvrer les portes.', 'WARNING');
      return;
    }
    if (engine.tram.speedKmh > 0.6) {
      engine.pushToast('Ouverture impossible en circulation (> 0,5 km/h).', 'WARNING');
      return;
    }
    const platform = engine.findPlatformAtTram();
    const side: DoorSide =
      preferredSide ??
      engine.tram.blockedDoorSide ??
      (engine.tram.openSide === 'LEFT' || engine.tram.openSide === 'RIGHT'
        ? engine.tram.openSide
        : platform
          ? engine.getPlatformSideForActiveCab(platform)
          : engine.isSingleTrack && engine.tram.activeCab === 'B'
            ? 'LEFT'
            : 'RIGHT');

    const hadActiveBlockOrJam =
      engine.tram.blockedDoorIndex !== null ||
      (engine.tram.blockedDoorIndices?.length ?? 0) > 0 ||
      engine.tram.doorBlockMode === 'JAMMED' ||
      engine.tram.doorBlockMode === 'BOUNCING' ||
      engine.tram.doorBlockMode === 'AUTO_RECLOSE' ||
      engine.tram.doorBlockMode === 'FORCED_TRYING';
    if (engine.tram.blockedDoorSide === side || engine.tram.blockedDoorSide === null || hadActiveBlockOrJam) {
      if (hadActiveBlockOrJam) {
        engine.doorReopenCountAtStop += 1;
      }
      engine.tram.blockedDoorIndex = null;
      engine.tram.blockedDoorSide = null;
      engine.tram.blockedDoorIndices = [];
      engine.tram.doorBlockMode = 'NONE';
      engine.tram.doorForceCloseNeeded = false;
      engine.tram.doorManualFixNeeded = false;
      engine.tram.doorManualPhase = 'NONE';
      engine.blockedAutoClearTimer = 0;
      engine.doorBlockReopenPhaseTimer = 0;
      engine.doorForcedPushTimer = 0;
      engine.doorForcedPushWillSucceed = false;
      engine.doorBlockedGapByIdx = {};
      engine.activeIncident = null;
    }
    engine.tram.doorCloseSlowed = false;
    engine.tram.doorsLocked = false;
    engine.pendingLockOnClose = false;
    engine.tram.authorizedSide = side;

    const states = side === 'LEFT' ? engine.tram.doorLeftStates : engine.tram.doorRightStates;
    const reqs = side === 'LEFT' ? engine.tram.doorLeftRequests : engine.tram.doorRightRequests;
    const idle = side === 'LEFT' ? engine.doorLeftIdleTimers : engine.doorRightIdleTimers;
    const sigDelay = side === 'LEFT' ? engine.doorCloseSignalDelayLeft : engine.doorCloseSignalDelayRight;
    const busy = side === 'LEFT' ? engine.doorLeftBusyTimers : engine.doorRightBusyTimers;
    const iso = side === 'LEFT' ? engine.tram.isolatedLeftDoors : engine.tram.isolatedRightDoors;

    for (let d = 0; d < engine.getDoorCount(); d++) {
      reqs[d] = false;
      idle[d] = 0;
      sigDelay[d] = 0;
      if (!iso[d]) {
        states[d] = 'OPENING';
        busy[d] = 1.25;
      }
    }
    engine.tram.doorTimer = 3.0;
    audioEngine.playDoorChime(false, engine.getPlayerTramSpatialScale(95), engine.sandbox.timeScale);
    const isoCount = iso.filter(Boolean).length;
    const sideLabel = side === 'LEFT' ? 'GAUCHE' : 'DROITE';
    engine.pushToast(
      isoCount > 0
        ? `Ouverture forcée côté ${sideLabel} (${isoCount} porte(s) isolée(s) restent condamnées).`
        : `Ouverture forcée de toutes les portes côté ${sideLabel}.`,
      'INFO'
    );
    if (platform) {
      engine.handleStationPlatformDoorArrival(platform);
    }
    engine.syncAggregateDoorState(platform);
  }

export function forceOpenAllDoorsImpl(engine: TramSimulationEngine) {
    engine.forceOpenSideDoors();
  }

export function autoCloseDoorsUnlockedImpl(engine: TramSimulationEngine) {
    if (engine.status !== 'RUNNING' || engine.tram.controlMode !== 'DRIVING') return;
    if (!engine.tram.powered) {
      engine.pushToast('Rame éteinte : impossible de commander la fermeture auto.', 'WARNING');
      return;
    }
    if (engine.tram.doorState !== 'OPEN' && engine.tram.doorState !== 'OPENING') {
      engine.pushToast('Les portes sont déjà fermées.', 'INFO');
      return;
    }
    const hasBlockedAuto =
      (engine.tram.blockedDoorIndices?.length ?? 0) > 0 ||
      engine.tram.blockedDoorIndex !== null ||
      engine.tram.doorBlockMode === 'JAMMED' ||
      engine.tram.doorManualFixNeeded;
    if (hasBlockedAuto) {
      audioEngine.playDoorBlockedBeep(engine.getPlayerTramSpatialScale(95), engine.sandbox.timeScale);
      engine.pushToast('Fermeture auto impossible : porte(s) bloquée(s).', 'WARNING');
      return;
    }

    const atStation = engine.findPlatformAtTram();
    if (engine.getDoorDemandActive(atStation) && engine.tram.stationDwellProgress < 0.85) {
      audioEngine.playDoorBlockedBeep(engine.getPlayerTramSpatialScale(95), engine.sandbox.timeScale);
      engine.pushToast(
        'Passage voyageurs en cours devant les cellules : fermeture automatique impossible tant qu’un voyageur passe.',
        'WARNING'
      );
      return;
    }

    engine.beginDoorClosing(false, false);
    engine.pushToast(
      'Fermeture automatique lancée (sans verrouillage — signal de sortie non activé).',
      'INFO'
    );
  }

export function forceCloseDoorsImpl(engine: TramSimulationEngine, fromAutopilot = false) {
    if (
      engine.status !== 'RUNNING' ||
      (engine.tram.controlMode !== 'DRIVING' && !engine.sandbox.aiPlayerTramAutopilot)
    ) {
      return;
    }
    if (!engine.tram.powered) {
      engine.pushToast('Rame éteinte : impossible de forcer la fermeture.', 'WARNING');
      return;
    }

    const atStation = engine.findPlatformAtTram();
    engine.tram.authorizedSide = null;
    engine.pendingLockOnClose = true;
    // Active le signal de sortie dès la demande de fermeture (même si une porte reste bloquée)
    engine.armStationExitSignalForPlatform(atStation);

    if (engine.tram.doorState === 'CLOSED') {
      if (!engine.tram.doorsLocked) {
        engine.tram.doorsLocked = true;
        engine.pendingLockOnClose = false;
        audioEngine.playSwitchClick(true);
        engine.handleAllDoorsClosedAndLocked(atStation);
        engine.pushToast('Portes verrouillées.', 'INFO');
      }
      return;
    }

    if (engine.tram.doorBlockMode === 'JAMMED') {
      // Une porte coincée après un forçage raté ne répond plus à la fermeture forcée
      audioEngine.playDoorBlockedBeep(engine.getPlayerTramSpatialScale(95), engine.sandbox.timeScale);
      return;
    }

    const activeBlockedList =
      engine.tram.blockedDoorIndices && engine.tram.blockedDoorIndices.length > 0
        ? engine.tram.blockedDoorIndices
        : engine.tram.blockedDoorIndex !== null
          ? [engine.tram.blockedDoorIndex]
          : [];

    if (activeBlockedList.length > 0 && engine.tram.blockedDoorSide) {
      // Si déjà en train de forcer, ignorer le double-appui sans rejeter ni rouvrir
      if (engine.tram.doorBlockMode === 'FORCED_TRYING') {
        return;
      }

      const bSide = engine.tram.blockedDoorSide;
      const bStates = bSide === 'LEFT' ? engine.tram.doorLeftStates : engine.tram.doorRightStates;
      const bOpenings =
        bSide === 'LEFT' ? engine.tram.doorLeftOpenings : engine.tram.doorRightOpenings;
      const bSigDelay =
        bSide === 'LEFT' ? engine.doorCloseSignalDelayLeft : engine.doorCloseSignalDelayRight;

      const activeTermSt = engine.getActiveTerminusStation();
      const isArrivalTermStop =
        atStation !== null &&
        !engine.tram.onDepartureTrack &&
        ((atStation.id === activeTermSt.id && engine.tram.activeCab === 'A') ||
          ((atStation.order === 1 || atStation.id === engine.playerShortTurnStationId) &&
            engine.tram.activeCab === 'B'));
      const noPaxModeNow =
        engine.tram.serviceMode === 'SANS_VOYAGEURS' ||
        engine.tram.serviceMode === 'HORS_SERVICE' ||
        engine.tram.serviceMode === 'DEPOT';
      const paxOnPlat =
        atStation && !isArrivalTermStop && !noPaxModeNow
          ? engine.tram.activeCab === 'B'
            ? (atStation.oppositePlatformPassengers ?? 0)
            : atStation.platformPassengers
          : 0;
      const closingWarnActive =
        engine.telemetry.simTimeSec - engine.doorClosingWarningSimSec <= CLOSING_WARNING_WINDOW_SEC;
      const jamProb =
        fromAutopilot
          ? 0
          : computeForcedCloseJamProbability({
              passengerCount: engine.tram.passengerCount,
              maxPassengers: engine.tram.maxPassengers,
              platformPassengers: paxOnPlat,
              doorOpenDurationSec: engine.doorOpenDurationAtStopSec,
              closingWarningAnnounced: closingWarnActive,
              reopenCountAtStop: engine.doorReopenCountAtStop,
              crowdLevel: atStation?.crowdLevel,
            });

      engine.doorForcedPushWillSucceed = Math.random() >= jamProb;
      engine.doorForcedPushTimer = 1.65;
      engine.doorBlockReopenPhaseTimer = 0;
      engine.blockedAutoClearTimer = 0;
      engine.tram.doorBlockMode = 'FORCED_TRYING';
      engine.tram.doorForceCloseNeeded = true;
      engine.tram.doorManualFixNeeded = false;
      engine.tram.doorManualPhase = 'NONE';
      engine.tram.forceCloseAttempts += 1;

      for (const idx of activeBlockedList) {
        const curGap = bOpenings[idx] ?? 0.46;
        engine.doorBlockedGapByIdx[idx] = Math.max(0.3, Math.min(0.62, curGap));
        bStates[idx] = 'CLOSING';
        bSigDelay[idx] = 0;
      }
      engine.tram.doorState = 'CLOSING';
      audioEngine.playDoorChime(true, engine.getPlayerTramSpatialScale(95), engine.sandbox.timeScale);
      engine.syncAggregateDoorState(atStation);
      return;
    }

    // Aucune porte bloquée : engagement immédiat de la fermeture forcée (aucun rejet aléatoire)
    engine.tram.doorManualFixNeeded = false;
    engine.tram.doorManualPhase = 'NONE';
    engine.tram.doorBlockMode = 'NONE';
    engine.tram.blockedDoorIndices = [];
    engine.tram.blockedDoorIndex = null;
    engine.tram.blockedDoorSide = null;
    engine.doorBlockedGapByIdx = {};
    engine.doorBlockReopenPhaseTimer = 0;
    engine.doorForcedPushTimer = 0;
    engine.beginSideClosing('BOTH', true, true);
  }

export function toggleDoorsImpl(engine: TramSimulationEngine, requestedSide?: DoorSide, fromAutopilot = false) {
    if (
      engine.status !== 'RUNNING' ||
      (engine.tram.controlMode !== 'DRIVING' && !(fromAutopilot && engine.sandbox.aiPlayerTramAutopilot))
    ) {
      return;
    }
    if (!engine.tram.powered) {
      engine.pushToast('Rame éteinte : rallumez le tram pour manœuvrer les portes.', 'WARNING');
      return;
    }
    if (engine.tram.speedKmh > 0.6) {
      engine.pushToast('Ouverture impossible en circulation (> 0,5 km/h).', 'WARNING');
      return;
    }

    const platform = engine.findPlatformAtTram();
    if (engine.tram.doorState === 'CLOSED') {
      if (!engine.tram.doorsLocked && (!requestedSide || fromAutopilot || engine.tram.authorizedSide === null)) {
        engine.tram.authorizedSide = null;
        engine.tram.doorsLocked = true;
        engine.pendingLockOnClose = false;
        audioEngine.playSwitchClick(true);
        engine.handleAllDoorsClosedAndLocked(platform);
        engine.pushToast('Portes verrouillées — signal de sortie libéré.', 'INFO');
        return;
      }
      const expectedSide = platform
        ? engine.getPlatformSideForActiveCab(platform)
        : engine.isSingleTrack && engine.tram.activeCab === 'B'
          ? 'LEFT'
          : 'RIGHT';
      const side = requestedSide ?? expectedSide;
      if (
        engine.accidentRecovery?.active &&
        engine.accidentRecovery.involvingPlayer &&
        engine.accidentRecovery.severity === 'SEVERE' &&
        !engine.accidentRecovery.power750vCut
      ) {
        engine.pushToast(
          'Portes verrouillées : attendez la coupure 750V et la neutralisation voie voisine par le PCC.',
          'CRITICAL'
        );
        return;
      }
      if (platform && side !== expectedSide && !fromAutopilot) {
        engine.pushToast(
          `Attention : le quai de ${platform.name} est à ${expectedSide === 'LEFT' ? 'GAUCHE' : 'DROITE'} !`,
          'WARNING'
        );
        return;
      }
      engine.tram.blockedDoorIndex = null;
      engine.tram.blockedDoorSide = null;
      engine.tram.blockedDoorIndices = [];
      engine.tram.doorBlockMode = 'NONE';
      engine.tram.doorForceCloseNeeded = false;
      engine.tram.doorCloseSlowed = false;
      engine.tram.forceCloseAttempts = 0;
      engine.stationDoorFailCount = 0;
      engine.doorBlockReopenPhaseTimer = 0;
      engine.doorForcedPushTimer = 0;
      engine.doorBlockedGapByIdx = {};
      engine.tram.doorsLocked = false;
      engine.pendingLockOnClose = false;
      engine.tram.authorizedSide = side;
      if (platform) {
        engine.handleStationPlatformDoorArrival(platform);
      }
      const sideStates = side === 'LEFT' ? engine.tram.doorLeftStates : engine.tram.doorRightStates;
      const iso = side === 'LEFT' ? engine.tram.isolatedLeftDoors : engine.tram.isolatedRightDoors;
      const reqs = side === 'LEFT' ? engine.tram.doorLeftRequests : engine.tram.doorRightRequests;
      const busy = side === 'LEFT' ? engine.doorLeftBusyTimers : engine.doorRightBusyTimers;
      const idle = side === 'LEFT' ? engine.doorLeftIdleTimers : engine.doorRightIdleTimers;
      if (fromAutopilot || engine.tram.doorOpenMode === 'AUTO') {
        for (let d = 0; d < engine.getDoorCount(); d++) {
          reqs[d] = false;
          idle[d] = 0;
          if (!iso[d]) {
            sideStates[d] = 'OPENING';
            busy[d] = 1.25;
          }
        }
        engine.tram.doorTimer = 3.0;
        audioEngine.playDoorChime(false, engine.getPlayerTramSpatialScale(95), engine.sandbox.timeScale);
      } else {
        for (let d = 0; d < engine.getDoorCount(); d++) {
          reqs[d] = false;
          idle[d] = 0;
        }
        engine.seedPassengerDoorButtons(side, platform);
      }
      engine.syncAggregateDoorState(platform);
    } else if (engine.tram.doorState === 'OPEN' || engine.tram.doorState === 'OPENING' || engine.tram.doorState === 'CLOSING') {
      if (engine.tram.doorBlockMode === 'JAMMED') {
        audioEngine.playDoorBlockedBeep(engine.getPlayerTramSpatialScale(95), engine.sandbox.timeScale);
        return;
      }
      if (engine.tram.doorManualFixNeeded && !fromAutopilot) {
        const doorCount = engine.getDoorCount();
        const doorNum = doorCount - (engine.tram.blockedDoorIndex ?? Math.min(2, doorCount - 1));
        const sideChar = (engine.tram.blockedDoorSide ?? 'RIGHT') === 'LEFT' ? 'G' : 'D';
        audioEngine.playDoorBlockedBeep(engine.getPlayerTramSpatialScale(95), engine.sandbox.timeScale);
        engine.pushToast(
          `Porte ${sideChar}${doorNum} bloquée : sortez de cabine (bouton Sortir) pour dégager et verrouiller au carré !`,
          'WARNING'
        );
        return;
      }
      const hasBlockedNow =
        (engine.tram.blockedDoorIndices?.length ?? 0) > 0 || engine.tram.blockedDoorIndex !== null;
      if (hasBlockedNow && engine.tram.blockedDoorSide) {
        // Bouton de fermeture NORMAL pendant un blocage : réouverture complète puis refermeture auto 1 s après
        const bSide = engine.tram.blockedDoorSide;
        const bList =
          engine.tram.blockedDoorIndices && engine.tram.blockedDoorIndices.length > 0
            ? engine.tram.blockedDoorIndices
            : [engine.tram.blockedDoorIndex!];
        const bStates = bSide === 'LEFT' ? engine.tram.doorLeftStates : engine.tram.doorRightStates;
        const bSigDelay =
          bSide === 'LEFT' ? engine.doorCloseSignalDelayLeft : engine.doorCloseSignalDelayRight;
        for (const idx of bList) {
          bStates[idx] = 'OPENING';
          bSigDelay[idx] = 0;
        }
        engine.tram.doorBlockMode = 'BOUNCING';
        engine.doorBlockReopenPhaseTimer = 0;
        engine.doorForcedPushTimer = 0;
        engine.pendingLockOnClose = true;
        engine.syncAggregateDoorState(platform);
        return;
      }
      engine.tram.authorizedSide = null;
      engine.beginSideClosing('BOTH', true, false);
    }
  }

export function toggleSingleCabDoorImpl(engine: TramSimulationEngine, side: DoorSide) {
  if (engine.status !== 'RUNNING' || engine.tram.controlMode !== 'DRIVING') return;
  if (Math.abs(engine.tram.speedKmh) > 0.8) {
    engine.pushToast('Ouverture impossible en circulation (> 0,8 km/h).', 'WARNING');
    return;
  }

  const cabDoorIdx = Math.max(0, engine.getDoorCount() - 1);
  const sideChar = side === 'LEFT' ? 'G' : 'D';
  const iso = side === 'LEFT' ? engine.tram.isolatedLeftDoors : engine.tram.isolatedRightDoors;
  if (iso[cabDoorIdx]) {
    engine.pushToast(`Porte ${sideChar}1 isolée : ouverture impossible.`, 'WARNING');
    return;
  }

  const states = side === 'LEFT' ? engine.tram.doorLeftStates : engine.tram.doorRightStates;
  const reqs = side === 'LEFT' ? engine.tram.doorLeftRequests : engine.tram.doorRightRequests;
  const idle = side === 'LEFT' ? engine.doorLeftIdleTimers : engine.doorRightIdleTimers;
  const sigDelay = side === 'LEFT' ? engine.doorCloseSignalDelayLeft : engine.doorCloseSignalDelayRight;
  const currentState = states[cabDoorIdx];
  const platform = engine.findPlatformAtTram();

  if (currentState === 'OPEN' || currentState === 'OPENING') {
    states[cabDoorIdx] = 'CLOSING';
    sigDelay[cabDoorIdx] = 0.25;
    reqs[cabDoorIdx] = false;
    idle[cabDoorIdx] = 0;

    let otherActive = false;
    for (let d = 0; d < engine.getDoorCount(); d++) {
      if (side === 'LEFT' && d === cabDoorIdx) continue;
      if (engine.tram.doorLeftStates[d] !== 'CLOSED' && engine.tram.doorLeftStates[d] !== 'CLOSING') {
        otherActive = true;
        break;
      }
      if (side === 'RIGHT' && d === cabDoorIdx) continue;
      if (engine.tram.doorRightStates[d] !== 'CLOSED' && engine.tram.doorRightStates[d] !== 'CLOSING') {
        otherActive = true;
        break;
      }
    }
    if (!otherActive && engine.tram.authorizedSide === null) {
      engine.pendingLockOnClose = true;
    }
    audioEngine.playSwitchClick(false);
    engine.pushToast(`Fermeture de la porte cabine ${sideChar}1.`, 'INFO');
  } else {
    states[cabDoorIdx] = 'OPENING';
    sigDelay[cabDoorIdx] = 0;
    reqs[cabDoorIdx] = false;
    idle[cabDoorIdx] = 0;
    engine.tram.doorsLocked = false;
    engine.pendingLockOnClose = false;

    const isSevereNoCut =
      engine.accidentRecovery?.active &&
      engine.accidentRecovery.involvingPlayer &&
      engine.accidentRecovery.severity === 'SEVERE' &&
      !engine.accidentRecovery.power750vCut;

    if (engine.tram.powered) {
      audioEngine.playDoorChime(false, engine.getPlayerTramSpatialScale(95), engine.sandbox.timeScale);
    } else {
      audioEngine.playCabDoor();
    }
    engine.pushToast(
      isSevereNoCut
        ? `Porte cabine ${sideChar}1 ouverte (prudence : 750V non coupé, surveillez la voie voisine).`
        : `Porte cabine ${sideChar}1 ouverte — vous pouvez sortir faire le tour.`,
      isSevereNoCut ? 'WARNING' : 'INFO'
    );
  }

  engine.syncAggregateDoorState(platform);
}

export function getAiTramDoorOpeningImpl(engine: TramSimulationEngine, doorState: TramState['doorState'], dwellTimer: number) : number {
    if (doorState === 'OPEN') return 1;
    if (doorState === 'CLOSED') return 0;
    if (doorState === 'OPENING') return Math.max(0.25, Math.min(1, 1 - Math.max(0, dwellTimer - 4.8) / 2.0));
    // 3 s d'avertisseur sonore portes ouvertes, puis 3 s de fermeture effective des vantaux
    if (dwellTimer > 3.0) return 1;
    return Math.max(0, Math.min(1, dwellTimer / 3.0));
  }

export function getFaultyDoorWorldPosImpl(engine: TramSimulationEngine) : {
    s: number;
    x: number;
    doorNumber: number;
    side: DoorSide;
  } | null {
    if (engine.tram.blockedDoorIndex === null || !engine.tram.blockedDoorSide) return null;
    const doorCentersFromCabB = engine.getDoorCentersFromCabB();
    const doorCount = engine.getDoorCount();
    const cabPos = engine.getCabWorldPositions();
    const idx = engine.tram.blockedDoorIndex;
    const worldArrayIdx = engine.tram.activeCab === 'A' ? idx : Math.max(0, doorCount - 1 - idx);
    const doorS =
      cabPos.cabBS +
      (doorCentersFromCabB[worldArrayIdx] ?? doorCentersFromCabB[Math.floor(doorCount / 2)] ?? 21.0);
    const centerX = engine.getTramCenterXAtWorldS(doorS);
    const side = engine.tram.blockedDoorSide;
    const worldSideSign =
      engine.tram.activeCab === 'A'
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

export function getPlatformSideForActiveCabImpl(engine: TramSimulationEngine, station: RouteStation) : DoorSide {
    if (engine.tram.lateralX <= -1.8) {
      return engine.tram.activeCab === 'A' ? 'LEFT' : 'RIGHT';
    }
    return engine.tram.activeCab === 'A' ? station.platformSide : 'LEFT';
  }
