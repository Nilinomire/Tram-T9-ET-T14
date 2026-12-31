/**
 * Rôle : Fournit la géométrie voie/courbes/coordonnées des cabines, la résolution du terminus actif, le changement de cabine (A/B) et les vérifications de voie unique T14.
 * Lit : engine (tram, stations, segments, lineId, direction, playerShortTurnStationId), lineRegistry, t9LineData.
 * Modifie : engine.tram (activeCab, direction, onDepartureTrack, lateralX uniquement si keepAutopilot), engine.terminusSwitch, engine.originSwitch et les horaires de retour.
 * Ne doit pas : Téléporter la rame vers la voie opposée lors d'un changement manuel de cabine, ni dessiner ou appeler React.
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

export function isT14SingleTrackSectionOccupiedImpl(engine: TramSimulationEngine, section: 'NORTH' | 'SOUTH', forTramId: string) : boolean {
    if (!engine.isSingleTrack) return false;
    const cS = engine.stationById.get('couilly-saint-germain-quincy')?.s ?? 4300;
    const minS = section === 'NORTH' ? 18 : cS + 95;
    const maxS = section === 'NORTH' ? cS - 95 : engine.routeLengthM - 18;
    const tramLen = engine.getTramLengthM();
    const cabPos = engine.getCabWorldPositions();
    if (forTramId !== 'PLAYER') {
      const pMin = Math.min(cabPos.cabAS, cabPos.cabBS);
      const pMax = Math.max(cabPos.cabAS, cabPos.cabBS);
      if (pMax >= minS && pMin <= maxS) return true;
    }
    for (let i = 0; i < engine.aheadTrams.length; i++) {
      const a = engine.aheadTrams[i];
      if (a.id === forTramId) continue;
      if (a.s >= minS && a.s - tramLen <= maxS) return true;
    }
    for (let j = 0; j < engine.oppositeTrams.length; j++) {
      const o = engine.oppositeTrams[j];
      if (o.id === forTramId) continue;
      if (o.s + tramLen >= minS && o.s <= maxS) return true;
    }
    return false;
  }

export function getT14HalfCycleSecImpl(engine: TramSimulationEngine) : number {
    const hwSec = engine.getEffectiveHeadwayPhysicalSec();
    const firstDep = engine.stations[0]?.scheduledDepartureSec ?? 0;
    const lastArr = engine.stations[engine.stations.length - 1]?.scheduledArrivalSec ?? 826;
    const oneWaySec = Math.max(600, lastArr - firstDep);
    return Math.max(oneWaySec + 45, Math.round(hwSec * 0.5));
  }

export function computeT14TerminusDepSecImpl(engine: TramSimulationEngine, forDirection: 'TRACK1_FROM_ORIGIN' | 'TRACK2_FROM_TERMINUS', minLayoverSec = 25) : number {
    const now = engine.telemetry.simTimeSec;
    const halfCycleSec = engine.getT14HalfCycleSec();
    const anchorDepart =
      forDirection === 'TRACK1_FROM_ORIGIN'
        ? engine.lastTrack2DepartSimSec
        : engine.lastTrack1DepartSimSec;
    const schedSlot = anchorDepart + halfCycleSec;
    const earliestReady = now + Math.max(15, minLayoverSec);
    // Plafonne l'attente de retournement à ~3-4 min réelles pour tenir la régulation sans retenue excessive (15 min)
    const maxRegHold = now + Math.max(180, minLayoverSec + 60);
    const boundedSlot = Math.min(schedSlot, maxRegHold);
    return Math.max(earliestReady, Math.round(boundedSlot / 15) * 15);
  }

export function computePlayerReturnDepartureSecImpl(engine: TramSimulationEngine, isInTiroir: boolean) : number {
    const activeTerm = engine.getActiveTerminusStation();
    const isOriginTurn = engine.tram.activeCab === 'B' && engine.tram.s <= 45;
    const dirKey = isOriginTurn ? 'TRACK1_FROM_ORIGIN' : 'TRACK2_FROM_TERMINUS';
    const schedRef = isOriginTurn ? engine.stations[0]?.scheduledArrivalSec ?? 0 : activeTerm.scheduledArrivalSec;
    const arrDelay = engine.telemetry.simTimeSec - schedRef;
    const minLayover = engine.isSingleTrack ? 25 : isInTiroir ? 48 : 24;
    return engine.computeRegulatedDepartureSec(dirKey, arrDelay, activeTerm.s, minLayover);
  }

export function initReturnScheduleImpl(engine: TramSimulationEngine, baseDepSimSec: number) {
    const activeTerm = engine.getActiveTerminusStation();
    const termIdx = Math.max(
      0,
      engine.stations.findIndex((s) => s.id === activeTerm.id)
    );
    const arr = engine.stations.map(() => ({ arrivalSec: baseDepSimSec, departureSec: baseDepSimSec }));
    arr[termIdx] = { arrivalSec: baseDepSimSec, departureSec: baseDepSimSec };
    let cursor = baseDepSimSec;
    for (let i = termIdx - 1; i >= 0; i--) {
      const distM = Math.max(0, engine.stations[i + 1].s - engine.stations[i].s);
      const t14ForwardLeg = Math.max(
        60,
        engine.stations[i + 1].scheduledArrivalSec - engine.stations[i].scheduledDepartureSec
      );
      const travelSec =
        engine.lineId === 'T14' ? t14ForwardLeg : Math.round(distM / 8.2 + 12);
      cursor += travelSec;
      const arrivalSec = cursor;
      const dwell = i === 0 ? 0 : engine.stations[i].dwellSeconds;
      cursor += dwell;
      arr[i] = { arrivalSec, departureSec: cursor };
    }
    engine.returnSchedule = arr;
  }

export function isolateProvisionalCutOffImpl(engine: TramSimulationEngine, provTermS: number) {
    // Conserve visibles toutes les rames déjà présentes dans le tronçon interrompu (girouette "Sans voyageurs", noires sur PCC)
    for (const o of engine.oppositeTrams) {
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
    for (const a of engine.aheadTrams) {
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
    for (const st of engine.stations) {
      if (st.s > provTermS + 5) {
        st.platformPassengers = 0;
        st.oppositePlatformPassengers = 0;
        engine.refreshStationDynamicMeta(st);
      }
    }
  }

export function restoreLineTerminusSwitchGeometryImpl(engine: TramSimulationEngine) {
    const lineTerm = engine.getLineTerminusStation();
    const platStartS = lineTerm.s - 46;
    const isProv = Boolean(engine.pccRegulation.provisionalTerminusId);
    engine.terminusSwitch = {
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
    engine.terminusApproachRolled = isProv;
    engine.terminusSwitchNotified = false;
  }

export function restoreLineOriginSwitchGeometryImpl(engine: TramSimulationEngine) {
    const origSt = engine.stations[0];
    const origS = origSt ? origSt.s : 0;
    engine.originSwitch = {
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
    engine.originApproachRolled = false;
    engine.originSwitchNotified = false;
  }

export function resetIsolatedDoorsAtTerminusImpl(engine: TramSimulationEngine, notify = true) {
    const hadIsolated =
      engine.tram.isolatedLeftDoors.some(Boolean) ||
      engine.tram.isolatedRightDoors.some(Boolean) ||
      engine.tram.doorManualFixNeeded ||
      engine.tram.blockedDoorIndex !== null;
    if (!hadIsolated) return;
    const hadCondemned =
      engine.tram.isolatedLeftDoors.some(Boolean) ||
      engine.tram.isolatedRightDoors.some(Boolean);
    const doorCount = engine.getDoorCount();
    engine.tram.isolatedLeftDoors = Array(doorCount).fill(false);
    engine.tram.isolatedRightDoors = Array(doorCount).fill(false);
    engine.tram.blockedDoorIndex = null;
    engine.tram.blockedDoorSide = null;
    engine.tram.doorForceCloseNeeded = false;
    engine.tram.doorManualFixNeeded = false;
    engine.tram.doorManualPhase = 'NONE';
    engine.tram.forceCloseAttempts = 0;
    if (engine.activeIncident?.includes('Porte')) {
      engine.activeIncident = null;
    }
    if (notify && hadCondemned) {
      engine.pushToast(
        'Terminus : réinitialisation et déblocage de toutes les portes isolées.',
        'INFO'
      );
    }
  }

export function applyCabSwitchGeometryAndScheduleImpl(engine: TramSimulationEngine, targetCab: 'A' | 'B', keepAutopilot = false) {
    const cabPos = engine.getCabWorldPositions();
    const changed = engine.tram.activeCab !== targetCab;
    if (changed) {
      const prevCab = engine.tram.activeCab;
      const personalTpStForReset = engine.playerShortTurnStationId
        ? engine.stationById.get(engine.playerShortTurnStationId) ?? null
        : null;
      const activeTermForReset = engine.getActiveTerminusStation();
      const tramLen = engine.getTramLengthM();
      const atAnyTerminus =
        engine.tram.terminusPhase !== 'NONE' ||
        cabPos.cabAS >= activeTermForReset.s - 65 ||
        cabPos.cabBS <= 45 ||
        (personalTpStForReset !== null &&
          (Math.abs(cabPos.cabAS - personalTpStForReset.s) <= 85 ||
            Math.abs(cabPos.cabBS - (personalTpStForReset.s - tramLen)) <= 45));
      if (atAnyTerminus) {
        engine.resetIsolatedDoorsAtTerminus(true);
      }

      const prevLeft = [...engine.tram.doorLeftOpenings];
      const prevRight = [...engine.tram.doorRightOpenings];
      const prevLeftStates = [...engine.tram.doorLeftStates];
      const prevRightStates = [...engine.tram.doorRightStates];
      const prevLeftReqs = [...engine.tram.doorLeftRequests];
      const prevRightReqs = [...engine.tram.doorRightRequests];
      const prevLeftIdle = [...engine.doorLeftIdleTimers];
      const prevRightIdle = [...engine.doorRightIdleTimers];
      const prevLeftBusy = [...engine.doorLeftBusyTimers];
      const prevRightBusy = [...engine.doorRightBusyTimers];
      const prevIsoLeft = [...engine.tram.isolatedLeftDoors];
      const prevIsoRight = [...engine.tram.isolatedRightDoors];
      engine.tram.doorLeftOpenings = prevRight.reverse();
      engine.tram.doorRightOpenings = prevLeft.reverse();
      engine.tram.doorLeftStates = prevRightStates.reverse();
      engine.tram.doorRightStates = prevLeftStates.reverse();
      engine.tram.doorLeftRequests = prevRightReqs.reverse();
      engine.tram.doorRightRequests = prevLeftReqs.reverse();
      engine.doorLeftIdleTimers = prevRightIdle.reverse();
      engine.doorRightIdleTimers = prevLeftIdle.reverse();
      engine.doorLeftBusyTimers = prevRightBusy.reverse();
      engine.doorRightBusyTimers = prevLeftBusy.reverse();
      engine.tram.isolatedLeftDoors = prevIsoRight.reverse();
      engine.tram.isolatedRightDoors = prevIsoLeft.reverse();
      if (engine.tram.openSide === 'LEFT' || engine.tram.openSide === 'RIGHT') {
        engine.tram.openSide = engine.tram.openSide === 'LEFT' ? 'RIGHT' : 'LEFT';
      }
      if (engine.tram.authorizedSide === 'LEFT' || engine.tram.authorizedSide === 'RIGHT') {
        engine.tram.authorizedSide = engine.tram.authorizedSide === 'LEFT' ? 'RIGHT' : 'LEFT';
      }
      if (engine.tram.blockedDoorSide) {
        engine.tram.blockedDoorSide = engine.tram.blockedDoorSide === 'LEFT' ? 'RIGHT' : 'LEFT';
      }
      const wasPlayerTp = Boolean(engine.playerShortTurnStationId);
      const personalTpSt = engine.playerShortTurnStationId
        ? engine.stationById.get(engine.playerShortTurnStationId) ?? null
        : null;
      const turningAtCabATp =
        prevCab === 'A' &&
        personalTpSt !== null &&
        Math.abs(cabPos.cabAS - personalTpSt.s) <= 85;
      const turningAtCabBTp =
        prevCab === 'B' &&
        personalTpSt !== null &&
        Math.abs(cabPos.cabBS - (personalTpSt.s - tramLen)) <= 45;

      if (
        !engine.sandbox.aiPlayerTramAutopilot &&
        prevCab !== targetCab &&
        !engine.tram.serviceMode &&
        !engine.evacuatedEmptyRun
      ) {
        engine.tram.serviceMode = prevCab === 'A' ? 'COMMERCIAL_FWD' : 'COMMERCIAL_REV';
      }

      engine.tram.activeCab = targetCab;
      if (targetCab === 'B') {
        engine.tram.s = cabPos.cabBS;
        engine.tram.lateralX = engine.isSingleTrack ? 0 : cabPos.cabBX;
        engine.tram.tailLateralX = engine.isSingleTrack ? 0 : cabPos.cabAX;
      } else {
        engine.tram.s = cabPos.cabAS;
        engine.tram.lateralX = engine.isSingleTrack ? 0 : cabPos.cabAX;
        engine.tram.tailLateralX = engine.isSingleTrack ? 0 : cabPos.cabBX;
      }
      engine.prevTramS = engine.tram.s;

      engine.announcedApproachSet.clear();
      engine.announcedArrivalSet.clear();
      engine.departedAnnouncedSet.clear();
      engine.passedSwitchIds.clear();
      engine.exitSigArmedId = null;
      engine.exitSigElapsedSec = 0;
      engine.exitSigTimedOutId = null;
      engine.playerStoppedAtPlatformSec = 0;
      engine.terminusApproachRolled = false;
      engine.terminusSwitchNotified = false;
      engine.originApproachRolled = false;
      engine.originSwitchNotified = false;
      for (const ix of engine.intersections) {
        ix.violationLogged = false;
      }

      if (targetCab === 'B') {
        if (!engine.tram.serviceMode) {
          engine.evacuatedEmptyRun = false;
        }
        engine.returnServedIds.clear();
        const turnTerm =
          turningAtCabATp && personalTpSt ? personalTpSt : engine.getLineTerminusStation();
        const termIdx = Math.max(
          0,
          engine.stations.findIndex((s) => s.id === turnTerm.id)
        );
        if (turningAtCabATp) {
          engine.playerShortTurnStationId = null;
          engine.restoreLineTerminusSwitchGeometry();
        }
        if (engine.tram.s >= turnTerm.s - 65) {
          engine.nextStationIndex = termIdx;
          if (engine.tram.returnDepartureSimSec === null) {
            engine.tram.returnDepartureSimSec = turningAtCabATp
              ? engine.telemetry.simTimeSec + 18
              : engine.computePlayerReturnDepartureSec(engine.tram.terminusPhase === 'IN_TIROIR');
          }
          engine.initReturnSchedule(engine.tram.returnDepartureSimSec);
          if (!engine.isSingleTrack && engine.tram.terminusPhase === 'IN_TIROIR') {
            engine.tram.tiroirShuntOpen = engine.isTerminusTiroirBranchExitOpen(
              turnTerm.s,
              engine.tram.tiroirBranch ?? 1,
              'PLAYER'
            );
            if (engine.tram.powered) {
              engine.tram.terminusPhase = 'SHUNT_TO_DEPARTURE';
            }
          } else if (
            engine.isSingleTrack ||
            engine.tram.onDepartureTrack ||
            engine.tram.terminusPhase === 'AT_ARRIVAL_PLATFORM' ||
            engine.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM' ||
            engine.tram.terminusPhase === 'NONE'
          ) {
            // Ne jamais téléporter la rame sur la voie opposée lors d'un changement de cabine manuel
            if (keepAutopilot) {
              engine.tram.lateralX = engine.isSingleTrack ? 0 : -3.6;
              engine.tram.tailLateralX = engine.isSingleTrack ? 0 : -3.6;
              engine.tram.onDepartureTrack = false;
              if (turningAtCabATp && personalTpSt) {
                engine.tram.s = personalTpSt.s - tramLen;
                engine.prevTramS = engine.tram.s;
              }
            }
            const remPause = Math.max(
              0,
              Math.round(engine.tram.returnDepartureSimSec - engine.telemetry.simTimeSec)
            );
            engine.tram.departureCountdownSec = remPause;
            engine.tram.departureAuthorized = remPause <= 0;
            if (engine.tram.doorState === 'CLOSED' && engine.tram.doorsLocked && remPause <= 0) {
              engine.tram.terminusPhase = 'RETURN_READY';
              engine.returnServedIds.add(turnTerm.id);
              turnTerm.lastServedOppSimSec = engine.telemetry.simTimeSec;
            } else {
              engine.tram.terminusPhase = 'AT_DEPARTURE_PLATFORM';
            }
          }
        } else {
          let bestIdx = 0;
          for (let i = engine.stations.length - 1; i >= 0; i--) {
            if (engine.stations[i].s - tramLen <= engine.tram.s + 15) {
              bestIdx = i;
              break;
            }
          }
          engine.nextStationIndex = bestIdx;
          engine.initReturnSchedule(engine.telemetry.simTimeSec);
          engine.tram.terminusPhase = 'RETURN_READY';
          engine.tram.departureAuthorized = true;
          engine.tram.departureCountdownSec = null;
          engine.tram.onDepartureTrack = false;
        }
      } else {
        const now = engine.telemetry.simTimeSec;
        if (turningAtCabBTp && personalTpSt) {
          const tpIdx = Math.max(
            0,
            engine.stations.findIndex((s) => s.id === personalTpSt.id)
          );
          engine.playerShortTurnStationId = null;
          engine.restoreLineTerminusSwitchGeometry();
          engine.restoreLineOriginSwitchGeometry();
          // Conserver la position physique exacte lors d'un changement de cabine manuel
          if (keepAutopilot) {
            engine.tram.s = personalTpSt.s;
            engine.prevTramS = personalTpSt.s;
            engine.tram.lateralX = 0;
            engine.tram.tailLateralX = 0;
            engine.tram.onDepartureTrack = false;
          }
          for (let i = 0; i < engine.stations.length; i++) {
            engine.stations[i].served = i < tpIdx;
            engine.stations[i].actualArrivalSec = null;
            engine.stations[i].actualDepartureSec = null;
            engine.stations[i].stopErrorM = null;
          }
          const deltaTp = now - personalTpSt.scheduledDepartureSec;
          for (const st of engine.stations) {
            st.scheduledArrivalSec += deltaTp;
            st.scheduledDepartureSec += deltaTp;
          }
          engine.nextStationIndex = tpIdx;
          const prevRemTp =
            engine.tram.returnDepartureSimSec !== null
              ? Math.max(0, Math.round(engine.tram.returnDepartureSimSec - now))
              : 18;
          engine.tram.returnDepartureSimSec = engine.tram.returnDepartureSimSec ?? now + 18;
          engine.tram.departureCountdownSec = prevRemTp;
          engine.tram.departureAuthorized = prevRemTp <= 0;
          if (engine.tram.doorState === 'CLOSED' && engine.tram.doorsLocked && prevRemTp <= 0) {
            personalTpSt.served = true;
            engine.nextStationIndex = Math.min(engine.stations.length - 1, tpIdx + 1);
            engine.tram.terminusPhase = 'NONE';
          } else {
            engine.tram.terminusPhase = 'AT_DEPARTURE_PLATFORM';
          }
        } else if (engine.tram.s <= 45) {
          if (wasPlayerTp && personalTpSt && personalTpSt.order === 1) {
            engine.playerShortTurnStationId = null;
            engine.restoreLineOriginSwitchGeometry();
          }
          engine.nextStationIndex = 0;
          for (const st of engine.stations) {
            st.served = false;
            st.actualArrivalSec = null;
            st.actualDepartureSec = null;
            st.stopErrorM = null;
          }
          const deltaOrigin = now - (engine.stations[0]?.scheduledDepartureSec ?? 0);
          for (const st of engine.stations) {
            st.scheduledArrivalSec += deltaOrigin;
            st.scheduledDepartureSec += deltaOrigin;
          }
          if (engine.tram.returnDepartureSimSec === null) {
            engine.tram.returnDepartureSimSec = engine.computeRegulatedDepartureSec(
              'TRACK1_FROM_ORIGIN',
              0,
              engine.getLineTerminusS(),
              engine.isSingleTrack ? 25 : engine.tram.s <= -50 ? 40 : 18
            );
          }
          const remOrigin = Math.max(
            0,
            Math.round(engine.tram.returnDepartureSimSec - engine.telemetry.simTimeSec)
          );
          engine.tram.departureCountdownSec = remOrigin;
          engine.tram.departureAuthorized = remOrigin <= 0;
          if (!engine.isSingleTrack && engine.tram.s <= -50) {
            engine.tram.onDepartureTrack = false;
            engine.tram.tiroirShuntOpen = engine.isOriginTiroirBranchExitOpen(
              engine.tram.tiroirBranch ?? 1,
              'PLAYER'
            );
            engine.tram.terminusPhase = engine.tram.powered ? 'SHUNT_TO_DEPARTURE' : 'IN_TIROIR';
          } else {
            engine.tram.onDepartureTrack = false;
            if (engine.tram.doorState === 'CLOSED' && engine.tram.doorsLocked && remOrigin <= 0) {
              if (engine.stations[0]) engine.stations[0].served = true;
              engine.nextStationIndex = Math.min(engine.stations.length - 1, 1);
              engine.tram.terminusPhase = 'NONE';
            } else {
              engine.tram.terminusPhase = 'AT_DEPARTURE_PLATFORM';
            }
          }
        } else {
          let bestIdx = engine.stations.length - 1;
          for (let i = 0; i < engine.stations.length; i++) {
            if (engine.stations[i].s >= engine.tram.s - 15) {
              bestIdx = i;
              break;
            }
          }
          engine.nextStationIndex = bestIdx;
          engine.tram.terminusPhase = 'NONE';
          engine.tram.departureAuthorized = true;
          engine.tram.departureCountdownSec = null;
        }
      }

      if (keepAutopilot && engine.walk.insideTram && engine.walk.ridingTramId === 'PLAYER') {
        const afterCab = engine.getCabWorldPositions();
        engine.walk.s = afterCab.cabBS + (engine.walk.ridingRelS ?? 22);
        engine.walk.x = engine.getTramCenterXAtWorldS(engine.walk.s) + (engine.walk.ridingRelX ?? 0);
      }
      engine.sielCache.clear();
    }

    if (!keepAutopilot) {
      engine.playerRole = 'DRIVER';
      engine.sandbox.aiPlayerTramAutopilot = false;
      engine.tram.controlMode = 'DRIVING';
      engine.walk.insideTram = false;
      engine.walk.seated = false;
      engine.walk.seatKind = null;
      engine.walk.ridingTramId = null;
      engine.walk.moveForward = 0;
      engine.walk.moveStrafe = 0;
    }
  }

export function isCabSwitchBlockedByOrlyLockImpl(engine: TramSimulationEngine, targetCab: 'A' | 'B') : boolean {
    if (!engine.playerLockedToOrlyDepot || engine.isSingleTrack) return false;
    const depotCab: 'A' | 'B' = engine.direction === 'SOUTHBOUND' ? 'A' : 'B';
    return targetCab !== depotCab;
  }

export function switchToCabImpl(engine: TramSimulationEngine, targetCab: 'A' | 'B') {
    if (engine.isCabSwitchBlockedByOrlyLock(targetCab)) {
      engine.pushToast(
        'Fin de service : retournement vers Porte de Choisy désactivé — rentrez au dépôt d’Orly.',
        'WARNING'
      );
      return;
    }
    engine.applyCabSwitchGeometryAndSchedule(targetCab, false);
    engine.syncAudioStateNow(true);
    audioEngine.playSeatSwivel();
    const activeDestName = engine.getPlayerDestinationInfo().station.name;
    engine.pushToast(
      engine.tram.powered
        ? `Aux commandes en cabine ${targetCab} · SAEIV actualisé (Dir. ${activeDestName}).`
        : `Installé en cabine ${targetCab} · SAEIV actualisé (Dir. ${activeDestName}). Mettez le tram en marche.`,
      'INFO'
    );
  }

export function getLineTerminusStationImpl(engine: TramSimulationEngine) : RouteStation {
    if (engine.pccRegulation.provisionalTerminusId) {
      const prov = engine.stationById.get(engine.pccRegulation.provisionalTerminusId);
      if (prov) return prov;
    }
    return engine.stations[engine.stations.length - 1];
  }

export function getLineTerminusSImpl(engine: TramSimulationEngine) : number {
    return engine.pccRegulation.provisionalTerminusS ?? engine.routeLengthM;
  }

export function getActiveTerminusStationImpl(engine: TramSimulationEngine) : RouteStation {
    if (engine.tram.activeCab === 'A' && engine.playerShortTurnStationId && !engine.pccRegulation.provisionalTerminusId) {
      const playerTp = engine.stationById.get(engine.playerShortTurnStationId);
      if (playerTp) return playerTp;
    }
    return engine.getLineTerminusStation();
  }

export function getActiveTerminusSImpl(engine: TramSimulationEngine) : number {
    if (engine.tram.activeCab === 'A' && engine.playerShortTurnStationId && !engine.pccRegulation.provisionalTerminusId) {
      const playerTp = engine.stationById.get(engine.playerShortTurnStationId);
      if (playerTp) return playerTp.s;
    }
    return engine.getLineTerminusS();
  }

export function getCabWorldPositionsImpl(engine: TramSimulationEngine) {
    const tramLen = engine.getTramLengthM();
    if (engine.tram.activeCab === 'A') {
      return {
        cabAS: engine.tram.s,
        cabBS: engine.tram.s - tramLen,
        cabAX: engine.tram.lateralX,
        cabBX: engine.tram.tailLateralX,
      };
    }
    return {
      cabBS: engine.tram.s,
      cabAS: engine.tram.s + tramLen,
      cabBX: engine.tram.lateralX,
      cabAX: engine.tram.tailLateralX,
    };
  }

export function getTramCenterXAtWorldSImpl(engine: TramSimulationEngine, worldS: number) : number {
    const cabPos = engine.getCabWorldPositions();
    if (
      engine.direction === 'SOUTHBOUND' &&
      !engine.tram.onDepartureTrack &&
      worldS >= engine.routeLengthM + 168 &&
      (engine.orlyDepotSignal?.aspect === 'TO_DEPOT' || cabPos.cabAS > engine.routeLengthM + 168)
    ) {
      return evaluateOrlyDepotBranchX(worldS, engine.routeLengthM, 'SOUTHBOUND');
    }
    if (
      engine.direction === 'NORTHBOUND' &&
      !engine.tram.onDepartureTrack &&
      worldS <= -220 &&
      (engine.orlyDepotSignal?.aspect === 'TO_DEPOT' || cabPos.cabBS < -220)
    ) {
      return evaluateOrlyDepotBranchX(worldS, 0, 'NORTHBOUND');
    }
    if (engine.tram.tiroirBranch === 2) {
      if (worldS >= engine.routeLengthM + 48) {
        return evaluateTerminusTiroirBranchX(worldS, engine.routeLengthM, 2);
      }
      if (worldS <= -48) {
        return evaluateOriginTiroirBranchX(worldS, 0, 2);
      }
    }
    const t = Math.max(0, Math.min(1, (worldS - cabPos.cabBS) / Math.max(1, engine.getTramLengthM())));
    return cabPos.cabBX * (1 - t) + cabPos.cabAX * t;
  }

export function getAheadTramCenterXImpl(engine: TramSimulationEngine, ahead: AheadTram, worldS: number) : number {
    const phase = ahead.turnaroundPhase ?? 'NONE';
    if (
      engine.direction === 'SOUTHBOUND' &&
      (phase === 'TO_DEPOT' || worldS > engine.routeLengthM + 168)
    ) {
      return evaluateOrlyDepotBranchX(worldS, engine.routeLengthM, 'SOUTHBOUND');
    }
    if (
      engine.direction === 'NORTHBOUND' &&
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
    if ((ahead.tiroirBranch ?? 1) === 2 && worldS >= engine.routeLengthM + 48) {
      return evaluateTerminusTiroirBranchX(worldS, ahead.turnoutTargetS ?? engine.getLineTerminusS(), 2);
    }
    if (ahead.useDiagonalTurnout) {
      const targetS = ahead.turnoutTargetS ?? engine.getLineTerminusS();
      return evaluateDiagonalTurnoutX(worldS, targetS);
    }
    return 0;
  }

export function getOppositeTramCenterXImpl(engine: TramSimulationEngine, opp: OppositeTram, worldS: number) : number {
    const phase = opp.turnaroundPhase ?? 'NONE';
    if (engine.direction === 'NORTHBOUND' && (phase === 'TO_DEPOT' || worldS < -220)) {
      return evaluateOrlyDepotBranchX(worldS, 0, 'NORTHBOUND');
    }
    if (
      engine.direction === 'SOUTHBOUND' &&
      (phase === 'FROM_DEPOT' || phase === 'TO_DEPOT' || worldS > engine.routeLengthM + 168)
    ) {
      return evaluateOrlyDepotBranchX(worldS, engine.routeLengthM, 'SOUTHBOUND');
    }
    const activeTermS = opp.turnoutTargetS ?? engine.getLineTerminusS();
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
    return getOppositeTrackCenterOffsetAt(engine.stations, worldS);
  }

export function isTrack1OriginDepartureClearImpl(engine: TramSimulationEngine, excludeTramId?: string) : boolean {
    if (engine.isCrossoverDiagonalBusy(0, excludeTramId)) return false;
    const cabPos = engine.getCabWorldPositions();
    if (
      excludeTramId !== 'PLAYER' &&
      (((engine.tram.terminusPhase === 'SHUNT_TO_DEPARTURE' ||
        engine.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM') &&
        Math.max(cabPos.cabAS, cabPos.cabBS) >= -210 &&
        Math.min(cabPos.cabAS, cabPos.cabBS) <= 40) ||
        (engine.tram.onDepartureTrack && cabPos.cabAS >= -60 && cabPos.cabBS <= 40) ||
        (Math.abs(cabPos.cabAX) < 1.8 && cabPos.cabAS >= -58 && cabPos.cabBS <= 28) ||
        (Math.abs(cabPos.cabBX) < 1.8 && cabPos.cabBS <= 28 && cabPos.cabAS >= -58))
    ) {
      return false;
    }
    if (
      engine.aheadTrams.some(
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
      engine.oppositeTrams.some(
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

export function isOriginTiroirBranchOccupiedImpl(engine: TramSimulationEngine, branch: 1 | 2, excludeTramId?: string) : boolean {
    const cabPos = engine.getCabWorldPositions();
    if (
      excludeTramId !== 'PLAYER' &&
      !engine.tram.onDepartureTrack &&
      engine.tram.terminusPhase !== 'TO_DEPOT' &&
      (engine.tram.tiroirBranch ?? 1) === branch &&
      Math.min(cabPos.cabAS, cabPos.cabBS) <= -55 &&
      Math.max(cabPos.cabAS, cabPos.cabBS) >= -208
    ) {
      return true;
    }
    return engine.oppositeTrams.some(
      (o) =>
        o.id !== excludeTramId &&
        o.turnaroundPhase !== 'TO_DEPOT' &&
        (o.tiroirBranch ?? 1) === branch &&
        o.s <= -55 &&
        o.s + TRAM_LENGTH_M >= -208
    ) || engine.aheadTrams.some(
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

export function isOriginTiroirSlot1OccupiedImpl(engine: TramSimulationEngine, excludeTramId?: string) : boolean {
    return engine.isOriginTiroirBranchOccupied(1, excludeTramId);
  }

export function isOriginTiroirSlot2OccupiedImpl(engine: TramSimulationEngine, excludeTramId?: string) : boolean {
    return engine.isOriginTiroirBranchOccupied(2, excludeTramId);
  }

export function isOriginThroatBusyImpl(engine: TramSimulationEngine, excludeTramId?: string) : boolean {
    const cabPos = engine.getCabWorldPositions();
    if (excludeTramId !== 'PLAYER' && !engine.tram.onDepartureTrack && engine.tram.terminusPhase !== 'TO_DEPOT') {
      const enteringThroat = cabPos.cabBS < -57 && cabPos.cabAS > -142;
      const exitingThroat =
        engine.tram.terminusPhase === 'SHUNT_TO_DEPARTURE' && cabPos.cabAS >= -155 && cabPos.cabBS < -58;
      if (enteringThroat || exitingThroat) {
        return true;
      }
    }
    if (
      engine.oppositeTrams.some(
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
      engine.aheadTrams.some(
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

export function isTerminusTiroirBranchOccupiedImpl(engine: TramSimulationEngine, branch: 1 | 2, termS: number, excludeTramId?: string) : boolean {
    const cabPos = engine.getCabWorldPositions();
    if (
      excludeTramId !== 'PLAYER' &&
      !engine.tram.onDepartureTrack &&
      engine.tram.terminusPhase !== 'TO_DEPOT' &&
      (engine.tram.tiroirBranch ?? 1) === branch &&
      Math.max(cabPos.cabAS, cabPos.cabBS) >= termS + 10 &&
      Math.min(cabPos.cabAS, cabPos.cabBS) <= termS + 166
    ) {
      return true;
    }
    return engine.aheadTrams.some(
      (a) =>
        a.id !== excludeTramId &&
        !a.useDiagonalTurnout &&
        a.turnaroundPhase !== 'TO_DEPOT' &&
        (a.tiroirBranch ?? 1) === branch &&
        a.s >= termS + 10 &&
        a.s - TRAM_LENGTH_M <= termS + 166
    ) || engine.oppositeTrams.some(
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

export function getTerminusTiroirOccupantImpl(engine: TramSimulationEngine, termS: number, branch: 1 | 2) : { id: string; entrySimSec: number } | null {
    const cabPos = engine.getCabWorldPositions();
    if (
      !engine.tram.onDepartureTrack &&
      engine.tram.terminusPhase !== 'TO_DEPOT' &&
      (engine.tram.tiroirBranch ?? 1) === branch &&
      Math.max(cabPos.cabAS, cabPos.cabBS) >= termS + 10 &&
      Math.min(cabPos.cabAS, cabPos.cabBS) <= termS + 166
    ) {
      return { id: 'PLAYER', entrySimSec: engine.tram.tiroirEntrySimSec ?? 0 };
    }
    for (const a of engine.aheadTrams) {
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
    for (const o of engine.oppositeTrams) {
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

export function getOriginTiroirOccupantImpl(engine: TramSimulationEngine, branch: 1 | 2) : { id: string; entrySimSec: number } | null {
    const cabPos = engine.getCabWorldPositions();
    if (
      !engine.tram.onDepartureTrack &&
      engine.tram.terminusPhase !== 'TO_DEPOT' &&
      (engine.tram.tiroirBranch ?? 1) === branch &&
      Math.min(cabPos.cabAS, cabPos.cabBS) <= -55 &&
      Math.max(cabPos.cabAS, cabPos.cabBS) >= -208
    ) {
      return { id: 'PLAYER', entrySimSec: engine.tram.tiroirEntrySimSec ?? 0 };
    }
    for (const o of engine.oppositeTrams) {
      if (
        o.turnaroundPhase !== 'TO_DEPOT' &&
        (o.tiroirBranch ?? 1) === branch &&
        o.s <= -55 &&
        o.s + TRAM_LENGTH_M >= -208
      ) {
        return { id: o.id, entrySimSec: o.tiroirEntrySimSec ?? 0 };
      }
    }
    for (const a of engine.aheadTrams) {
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

export function isTerminusTiroirSlot1OccupiedImpl(engine: TramSimulationEngine, termS: number, excludeTramId?: string) : boolean {
    return engine.isTerminusTiroirBranchOccupied(1, termS, excludeTramId);
  }

export function isTerminusTiroirSlot2OccupiedImpl(engine: TramSimulationEngine, termS: number, excludeTramId?: string) : boolean {
    return engine.isTerminusTiroirBranchOccupied(2, termS, excludeTramId);
  }

export function isTerminusThroatBusyImpl(engine: TramSimulationEngine, termS: number, excludeTramId?: string) : boolean {
    const cabPos = engine.getCabWorldPositions();
    if (excludeTramId !== 'PLAYER' && !engine.tram.onDepartureTrack && engine.tram.terminusPhase !== 'TO_DEPOT') {
      const enteringThroat = cabPos.cabAS > termS + 11 && cabPos.cabBS < termS + 88;
      const exitingThroat =
        engine.tram.terminusPhase === 'SHUNT_TO_DEPARTURE' && cabPos.cabBS <= termS + 105 && cabPos.cabAS > termS + 4;
      if (enteringThroat || exitingThroat) {
        return true;
      }
    }
    if (
      engine.aheadTrams.some(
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
      engine.oppositeTrams.some(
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

export function isOriginTiroirClearImpl(engine: TramSimulationEngine, excludeTramId?: string) : boolean {
    return !engine.isOriginTiroirSlot1Occupied(excludeTramId) || !engine.isOriginTiroirSlot2Occupied(excludeTramId);
  }

export function isOriginCompletelyEmptyImpl(engine: TramSimulationEngine, excludeTramId?: string) : boolean {
    if (!engine.isTrack1OriginDepartureClear(excludeTramId)) return false;
    if (
      engine.isOriginTiroirSlot1Occupied(excludeTramId) ||
      engine.isOriginTiroirSlot2Occupied(excludeTramId) ||
      engine.isOriginThroatBusy(excludeTramId)
    ) {
      return false;
    }
    const cabPos = engine.getCabWorldPositions();
    if (
      excludeTramId !== 'PLAYER' &&
      engine.tram.terminusPhase !== 'TO_DEPOT' &&
      Math.min(cabPos.cabAS, cabPos.cabBS) <= 35 &&
      Math.max(cabPos.cabAS, cabPos.cabBS) >= -220
    ) {
      return false;
    }
    if (
      engine.oppositeTrams.some(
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
      engine.aheadTrams.some(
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

export function isOriginTiroirEntryOpenImpl(engine: TramSimulationEngine, excludeTramId = 'PLAYER') : boolean {
    return (
      !engine.isTrafficInterruptedAt(-55) &&
      engine.isOriginTiroirClear(excludeTramId) &&
      !engine.isOriginThroatBusy(excludeTramId)
    );
  }

export function isCrossoverDiagonalBusyImpl(engine: TramSimulationEngine, sCenter: number, excludeTramId?: string) : boolean {
    const cabPos = engine.getCabWorldPositions();
    if (excludeTramId !== 'PLAYER') {
      const playerMinS = Math.min(cabPos.cabAS, cabPos.cabBS);
      const playerMaxS = Math.max(cabPos.cabAS, cabPos.cabBS);
      const inDiagS = playerMaxS >= sCenter - 82 && playerMinS <= sCenter + 60;
      const inDiagX =
        (cabPos.cabAX < -0.25 && cabPos.cabAX > -3.35) ||
        (cabPos.cabBX < -0.25 && cabPos.cabBX > -3.35);
      if (inDiagS && (inDiagX || engine.tram.terminusPhase === 'SHUNT_TO_DEPARTURE')) {
        return true;
      }
      if (
        engine.tram.activeCab === 'A' &&
        engine.terminusSwitch?.aspect === 'ORANGE_DIAGONAL' &&
        Math.abs(engine.terminusSwitch.switchEndS - sCenter) < 12 &&
        engine.tram.s >= sCenter - 96 &&
        engine.tram.s <= sCenter + 5
      ) {
        return true;
      }
      if (
        engine.tram.activeCab === 'B' &&
        engine.originSwitch?.aspect === 'ORANGE_DIAGONAL' &&
        Math.abs(engine.originSwitch.switchEndS - sCenter) < 12 &&
        engine.tram.s <= sCenter + 76 &&
        engine.tram.s >= sCenter - 45
      ) {
        return true;
      }
    }
    if (
      engine.aheadTrams.some((a) => {
        if (a.id === excludeTramId || !a.useDiagonalTurnout) return false;
        const targetS = a.turnoutTargetS ?? engine.getLineTerminusS();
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
      engine.oppositeTrams.some((o) => {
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

export function isTrack1ProvisionalTurnClearImpl(engine: TramSimulationEngine, tpS: number, excludeTramId?: string) : boolean {
    if (engine.isTrafficInterruptedAt(tpS - 45)) return false;
    if (engine.isCrossoverDiagonalBusy(tpS, excludeTramId)) return false;
    const cabPos = engine.getCabWorldPositions();
    if (
      excludeTramId !== 'PLAYER' &&
      (Math.abs(cabPos.cabAX) < 1.8 ||
        Math.abs(cabPos.cabBX) < 1.8 ||
        engine.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM') &&
      Math.max(cabPos.cabAS, cabPos.cabBS) >= tpS - 62 &&
      Math.min(cabPos.cabAS, cabPos.cabBS) <= tpS + 25
    ) {
      return false;
    }
    if (
      engine.aheadTrams.some(
        (a) =>
          a.id !== excludeTramId &&
          Math.abs(engine.getAheadTramCenterX(a, a.s)) < 1.8 &&
          a.s >= tpS - 62 &&
          a.s - TRAM_LENGTH_M <= tpS + 25
      )
    ) {
      return false;
    }
    if (
      engine.oppositeTrams.some(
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

export function isTrack2TerminusDepartureClearImpl(engine: TramSimulationEngine, termS: number, excludeTramId?: string) : boolean {
    if (engine.isCrossoverDiagonalBusy(termS, excludeTramId)) return false;
    const cabPos = engine.getCabWorldPositions();
    if (
      excludeTramId !== 'PLAYER' &&
      (((engine.tram.terminusPhase === 'SHUNT_TO_DEPARTURE' ||
        engine.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM') &&
        Math.max(cabPos.cabAS, cabPos.cabBS) >= termS - 60 &&
        Math.min(cabPos.cabAS, cabPos.cabBS) <= termS + 166) ||
        ((engine.tram.onDepartureTrack || cabPos.cabAX < -1.8 || cabPos.cabBX < -1.8) &&
          Math.max(cabPos.cabAS, cabPos.cabBS) >= termS - 60 &&
          Math.min(cabPos.cabAS, cabPos.cabBS) <= termS + 45))
    ) {
      return false;
    }
    if (
      engine.oppositeTrams.some(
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
      engine.aheadTrams.some(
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

export function getCrossoverSignalsImpl(engine: TramSimulationEngine) : CrossoverSignalInfo[] {
    if (engine.isSingleTrack) return [];
    const crossoverSet = new Set<string>(PROVISIONAL_CROSSOVER_STATION_IDS);
    const termS = engine.getLineTerminusS();
    const list: CrossoverSignalInfo[] = [];

    for (const st of engine.stations) {
      if (!crossoverSet.has(st.id)) continue;
      const vo1SignalS = st.s - 96;
      const vo2SignalS = st.s + 76;

      let vo1ActiveId: string | undefined;
      if (
        engine.tram.activeCab === 'A' &&
        engine.terminusSwitch &&
        Math.abs(engine.terminusSwitch.switchEndS - st.s) < 12 &&
        engine.terminusSwitch.aspect === 'ORANGE_DIAGONAL' &&
        engine.tram.s >= st.s - 220 &&
        engine.tram.s <= st.s + 5
      ) {
        vo1ActiveId = 'PLAYER';
      } else {
        const aDiag = engine.aheadTrams.find(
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
        engine.tram.activeCab === 'B' &&
        engine.originSwitch &&
        Math.abs(engine.originSwitch.switchEndS - st.s) < 12 &&
        engine.originSwitch.aspect === 'ORANGE_DIAGONAL' &&
        engine.tram.s <= st.s + 220 &&
        engine.tram.s >= st.s - 45
      ) {
        vo2ActiveId = 'PLAYER';
      } else {
        const oDiag = engine.oppositeTrams.find(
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
        (engine.isTrafficInterruptedAt(st.s - 45) &&
          engine.interruptionUpstreamTpId !== st.id) ||
        (vo1DiagActive && !engine.isTrack2TerminusDepartureClear(st.s, vo1ActiveId));
      const vo2Blocked =
        (engine.isTrafficInterruptedAt(st.s - 45) &&
          engine.interruptionDownstreamTpId !== st.id) ||
        (vo2DiagActive && !engine.isTrack1ProvisionalTurnClear(st.s, vo2ActiveId));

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

export function isTerminusTiroirClearImpl(engine: TramSimulationEngine, termS: number, excludeTramId?: string) : boolean {
    return !engine.isTerminusTiroirSlot1Occupied(termS, excludeTramId) || !engine.isTerminusTiroirSlot2Occupied(termS, excludeTramId);
  }

export function isTerminusCompletelyEmptyImpl(engine: TramSimulationEngine, termS: number, excludeTramId?: string) : boolean {
    if (!engine.isTrack2TerminusDepartureClear(termS, excludeTramId)) return false;
    if (
      engine.isTerminusTiroirSlot1Occupied(termS, excludeTramId) ||
      engine.isTerminusTiroirSlot2Occupied(termS, excludeTramId) ||
      engine.isTerminusThroatBusy(termS, excludeTramId)
    ) {
      return false;
    }
    const cabPos = engine.getCabWorldPositions();
    if (
      excludeTramId !== 'PLAYER' &&
      engine.tram.terminusPhase !== 'TO_DEPOT' &&
      Math.max(cabPos.cabAS, cabPos.cabBS) >= termS - 55 &&
      Math.min(cabPos.cabAS, cabPos.cabBS) <= termS + 210
    ) {
      return false;
    }
    if (
      engine.aheadTrams.some(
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
      engine.oppositeTrams.some(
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

export function canTakeOrlyDiagonalTurnoutImpl(engine: TramSimulationEngine, forDirection: 'TRACK1_FROM_ORIGIN' | 'TRACK2_FROM_TERMINUS', termS: number, estArrSec: number, estDepSec: number, excludeTramId?: string) : boolean {
    const cabPos = engine.getCabWorldPositions();
    if (forDirection === 'TRACK2_FROM_TERMINUS') {
      if (!engine.isTrack2TerminusDepartureClear(termS, excludeTramId)) return false;
      const sw = engine.terminusSwitch;
      if (sw) {
        const bladesBusy =
          engine.aheadTrams.some(
            (a) =>
              a.id !== excludeTramId &&
              (a.turnaroundPhase ?? 'NONE') !== 'TO_DEPOT' &&
              a.s > sw.s - 2 &&
              a.s - TRAM_LENGTH_M < sw.switchEndS + 2
          ) ||
          (excludeTramId !== 'PLAYER' &&
            engine.tram.terminusPhase !== 'TO_DEPOT' &&
            Math.max(cabPos.cabAS, cabPos.cabBS) > sw.s - 2 &&
            Math.min(cabPos.cabAS, cabPos.cabBS) < sw.switchEndS + 2);
        if (bladesBusy) return false;
      }
      // Si une rame est déjà en tiroir/dépôt avec un départ imminent avant nous, on lui laisse le quai de départ
      const tiroirHasPriority =
        (excludeTramId !== 'PLAYER' &&
          !engine.tram.onDepartureTrack &&
          engine.tram.terminusPhase !== 'TO_DEPOT' &&
          engine.tram.s >= termS + 2 &&
          (engine.tram.returnDepartureSimSec ?? estArrSec) <= Math.max(estArrSec + 90, estDepSec - 25)) ||
        engine.aheadTrams.some(
          (a) =>
            a.id !== excludeTramId &&
            !a.retiringToOrlyDepot &&
            (a.turnaroundPhase === 'IN_TIROIR' || a.turnaroundPhase === 'SHUNT_TO_DEPARTURE') &&
            (a.returnDepartureSimSec ?? estArrSec) <= Math.max(estArrSec + 90, estDepSec - 25)
        ) ||
        engine.oppositeTrams.some(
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

    if (!engine.isTrack1OriginDepartureClear(excludeTramId)) return false;
    const sw = engine.originSwitch;
    if (sw) {
      const bladesBusy =
        engine.oppositeTrams.some(
          (o) =>
            o.id !== excludeTramId &&
            (o.turnaroundPhase ?? 'NONE') !== 'TO_DEPOT' &&
            o.s < sw.s + 2 &&
            o.s + TRAM_LENGTH_M > sw.switchEndS - 2
        ) ||
        (excludeTramId !== 'PLAYER' &&
          engine.tram.terminusPhase !== 'TO_DEPOT' &&
          Math.min(cabPos.cabAS, cabPos.cabBS) < sw.s + 2 &&
          Math.max(cabPos.cabAS, cabPos.cabBS) > sw.switchEndS - 2);
      if (bladesBusy) return false;
    }
    const tiroirHasPriority =
      (excludeTramId !== 'PLAYER' &&
        !engine.tram.onDepartureTrack &&
        engine.tram.terminusPhase !== 'TO_DEPOT' &&
        engine.tram.s <= -2 &&
        (engine.tram.returnDepartureSimSec ?? estArrSec) <= Math.max(estArrSec + 90, estDepSec - 25)) ||
      engine.oppositeTrams.some(
        (o) =>
          o.id !== excludeTramId &&
          !o.retiringToOrlyDepot &&
          (o.turnaroundPhase === 'IN_TIROIR' || o.turnaroundPhase === 'SHUNT_TO_DEPARTURE') &&
          (o.returnDepartureSimSec ?? estArrSec) <= Math.max(estArrSec + 90, estDepSec - 25)
      ) ||
      engine.aheadTrams.some(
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

export function shouldUseTerminusFastDiagonalImpl(engine: TramSimulationEngine, forDirection: 'TRACK1_FROM_ORIGIN' | 'TRACK2_FROM_TERMINUS', termS: number, estArrSec: number, excludeTramId?: string, retiringToDepot = false) : boolean {
    if (retiringToDepot) return false;

    const hwSec = engine.getEffectiveHeadwayPhysicalSec();
    const lastDep =
      forDirection === 'TRACK1_FROM_ORIGIN'
        ? engine.lastTrack1DepartSimSec
        : engine.lastTrack2DepartSimSec;
    const nextSlot =
      forDirection === 'TRACK1_FROM_ORIGIN'
        ? engine.nextTrack1SlotSimSec
        : engine.nextTrack2SlotSimSec;
    const estReadySec = estArrSec + 18;
    const estDepSec = Math.max(
      estReadySec,
      lastDep + hwSec,
      nextSlot > estArrSec - 30 ? nextSlot : 0
    );

    const isOrlyEnd =
      (forDirection === 'TRACK2_FROM_TERMINUS' &&
        engine.direction === 'SOUTHBOUND' &&
        termS === engine.routeLengthM) ||
      (forDirection === 'TRACK1_FROM_ORIGIN' && engine.direction === 'NORTHBOUND');

    if (isOrlyEnd) {
      if (!engine.canTakeOrlyDiagonalTurnout(forDirection, termS, estArrSec, estDepSec, excludeTramId)) {
        return false;
      }
      const orlyS = engine.routeLengthM;
      const anyReadyForOrlyDep =
        forDirection === 'TRACK2_FROM_TERMINUS'
          ? engine.oppositeTrams.some(
              (o) =>
                o.id !== excludeTramId &&
                !o.retiringToOrlyDepot &&
                (o.turnaroundPhase === 'AT_DEPARTURE_PLATFORM' ||
                  o.turnaroundPhase === 'SHUNT_TO_DEPARTURE' ||
                  o.turnaroundPhase === 'IN_TIROIR') &&
                o.s >= orlyS - 65
            )
          : engine.aheadTrams.some(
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
        estDepSec - estArrSec <= Math.max(engine.sandbox.fastClockEnabled ? 85 : 480, hwSec * 1.45) ||
        estArrSec - lastDep >= hwSec * 0.25
      );
    }

    const isTermEmpty =
      forDirection === 'TRACK2_FROM_TERMINUS'
        ? engine.isTerminusCompletelyEmpty(termS, excludeTramId)
        : engine.isOriginCompletelyEmpty(excludeTramId);
    if (!isTermEmpty) return false;

    return (
      estDepSec - estArrSec <= Math.max(engine.sandbox.fastClockEnabled ? 55 : 300, hwSec * 1.05) ||
      estArrSec - lastDep >= hwSec * 0.35
    );
  }

export function hasOrlyDepotLeadBusyImpl(engine: TramSimulationEngine) : boolean {
    const isDepotPhase = (phase?: string) =>
      phase === 'FROM_DEPOT' || phase === 'TO_DEPOT';
    if (isDepotPhase(engine.tram.terminusPhase)) return true;
    return (
      engine.oppositeTrams.some((o) => isDepotPhase(o.turnaroundPhase)) ||
      engine.aheadTrams.some((a) => isDepotPhase(a.turnaroundPhase))
    );
  }

export function computeOrlyDepotDepartureSlotImpl(engine: TramSimulationEngine, forDirection: 'TRACK1_FROM_ORIGIN' | 'TRACK2_FROM_TERMINUS') : number {
    const now = engine.telemetry.simTimeSec;
    const hwSec = engine.getEffectiveHeadwayPhysicalSec();
    const earliestReadySec = now + 125;
    const termS = engine.getLineTerminusS();
    const lastDep =
      forDirection === 'TRACK1_FROM_ORIGIN'
        ? engine.lastTrack1DepartSimSec
        : engine.lastTrack2DepartSimSec;
    const existingSlots: number[] = [];

    if (forDirection === 'TRACK1_FROM_ORIGIN') {
      for (const a of engine.aheadTrams) {
        if (a.retiringToOrlyDepot || a.turnaroundPhase === 'TO_DEPOT') continue;
        if (a.s <= 45 && a.returnDepartureSimSec && a.returnDepartureSimSec > now - 10) {
          existingSlots.push(a.returnDepartureSimSec);
        }
      }
      for (const o of engine.oppositeTrams) {
        if (o.retiringToOrlyDepot || o.turnaroundPhase === 'TO_DEPOT') continue;
        if (o.s <= 260 && o.returnDepartureSimSec && o.returnDepartureSimSec > now - 10) {
          existingSlots.push(o.returnDepartureSimSec);
        }
      }
      if (engine.tram.activeCab === 'A' && engine.tram.s <= 45 && engine.tram.returnDepartureSimSec && engine.tram.returnDepartureSimSec > now - 10) {
        existingSlots.push(engine.tram.returnDepartureSimSec);
      }
    } else {
      for (const o of engine.oppositeTrams) {
        if (o.retiringToOrlyDepot || o.turnaroundPhase === 'TO_DEPOT') continue;
        if (o.s >= termS - 65 && o.returnDepartureSimSec && o.returnDepartureSimSec > now - 10) {
          existingSlots.push(o.returnDepartureSimSec);
        }
      }
      for (const a of engine.aheadTrams) {
        if (a.retiringToOrlyDepot || a.turnaroundPhase === 'TO_DEPOT') continue;
        if (a.s >= termS - 260 && a.returnDepartureSimSec && a.returnDepartureSimSec > now - 10) {
          existingSlots.push(a.returnDepartureSimSec);
        }
      }
      if (engine.tram.s >= termS - 65 && engine.tram.returnDepartureSimSec && engine.tram.returnDepartureSimSec > now - 10) {
        existingSlots.push(engine.tram.returnDepartureSimSec);
      }
    }

    existingSlots.sort((x, y) => x - y);
    const minDepotStep = Math.max(engine.sandbox.fastClockEnabled ? 22 : 90, hwSec * 0.85);
    let cursor = Math.max(earliestReadySec, lastDep + minDepotStep);
    for (const s of existingSlots) {
      if (s - cursor >= hwSec * 0.72) {
        break;
      }
      cursor = Math.max(cursor, s + minDepotStep);
    }

    const baseSlot =
      forDirection === 'TRACK1_FROM_ORIGIN'
        ? engine.nextTrack1SlotSimSec
        : engine.nextTrack2SlotSimSec;
    if (existingSlots.length === 0) {
      cursor = Math.max(cursor, lastDep + hwSec, baseSlot);
    }
    const aligned = Math.max(earliestReadySec, Math.ceil(cursor / 15) * 15);
    if (forDirection === 'TRACK1_FROM_ORIGIN') {
      engine.nextTrack1SlotSimSec = Math.max(engine.nextTrack1SlotSimSec, aligned + hwSec);
    } else {
      engine.nextTrack2SlotSimSec = Math.max(engine.nextTrack2SlotSimSec, aligned + hwSec);
    }
    return aligned;
  }

export function isTerminusTiroirEntryOpenImpl(engine: TramSimulationEngine, termS: number, excludeTramId = 'PLAYER') : boolean {
    return (
      !engine.isTrafficInterruptedAt(termS + 5) &&
      engine.isTerminusTiroirClear(termS, excludeTramId) &&
      !engine.isTerminusThroatBusy(termS, excludeTramId)
    );
  }

export function getTerminusTiroirEntryAspectImpl(engine: TramSimulationEngine, termS: number, excludeTramId = 'PLAYER') : TerminusSwitchAspect {
    if (engine.isTrafficInterruptedAt(termS + 5)) return 'RED_HORIZONTAL';
    if (engine.isTerminusThroatBusy(termS, excludeTramId)) return 'RED_HORIZONTAL';
    const b1Occ = engine.isTerminusTiroirSlot1Occupied(termS, excludeTramId);
    const b2Occ = engine.isTerminusTiroirSlot2Occupied(termS, excludeTramId);
    const requiresBranch1 =
      (excludeTramId === 'PLAYER' &&
        (engine.playerLockedToOrlyDepot || engine.playerRoutedToOrlyDepot) &&
        engine.direction === 'SOUTHBOUND') ||
      (excludeTramId !== 'PLAYER' &&
        engine.direction === 'SOUTHBOUND' &&
        Boolean(engine.aheadTrams.find((a) => a.id === excludeTramId)?.retiringToOrlyDepot));
    if (requiresBranch1) {
      return b1Occ ? 'RED_HORIZONTAL' : 'GREEN_VERTICAL';
    }
    if (b1Occ && b2Occ) return 'RED_HORIZONTAL';
    if (!b1Occ) return 'GREEN_VERTICAL';
    return 'ORANGE_DIAGONAL';
  }

export function getOriginTiroirEntryAspectImpl(engine: TramSimulationEngine, excludeTramId = 'PLAYER') : TerminusSwitchAspect {
    if (engine.isTrafficInterruptedAt(-55)) return 'RED_HORIZONTAL';
    if (engine.isOriginThroatBusy(excludeTramId)) return 'RED_HORIZONTAL';
    const b1Occ = engine.isOriginTiroirSlot1Occupied(excludeTramId);
    const b2Occ = engine.isOriginTiroirSlot2Occupied(excludeTramId);
    const requiresBranch1 =
      (excludeTramId === 'PLAYER' &&
        (engine.playerLockedToOrlyDepot || engine.playerRoutedToOrlyDepot) &&
        engine.direction === 'NORTHBOUND') ||
      (excludeTramId !== 'PLAYER' &&
        engine.direction === 'NORTHBOUND' &&
        Boolean(engine.oppositeTrams.find((o) => o.id === excludeTramId)?.retiringToOrlyDepot));
    if (requiresBranch1) {
      return b1Occ ? 'RED_HORIZONTAL' : 'GREEN_VERTICAL';
    }
    if (b1Occ && b2Occ) return 'RED_HORIZONTAL';
    if (!b1Occ) return 'GREEN_VERTICAL';
    return 'ORANGE_DIAGONAL';
  }

export function hasTerminusArrivalBlockageImpl(engine: TramSimulationEngine, termS: number, excludeTramId?: string) : { onPlatform: boolean; inThroat: boolean } {
    const cabPos = engine.getCabWorldPositions();
    let onPlatform = false;
    let inThroat = false;
    if (
      excludeTramId !== 'PLAYER' &&
      !engine.tram.onDepartureTrack &&
      Math.abs(cabPos.cabAX) < 1.8 &&
      cabPos.cabAS >= termS - 46 &&
      cabPos.cabBS <= termS + 10
    ) {
      if (cabPos.cabAS > termS + 2) inThroat = true;
      else onPlatform = true;
    }
    for (const a of engine.aheadTrams) {
      if (a.id === excludeTramId || a.useDiagonalTurnout || a.turnaroundPhase === 'TO_DEPOT') continue;
      if (a.s >= termS - 46 && a.s - TRAM_LENGTH_M <= termS + 10) {
        if (a.s > termS + 2 && a.s <= termS + 12) inThroat = true;
        else if (a.s <= termS + 2) onPlatform = true;
      }
    }
    return { onPlatform, inThroat };
  }

export function hasOriginArrivalBlockageImpl(engine: TramSimulationEngine, excludeTramId?: string) : { onPlatform: boolean; inThroat: boolean } {
    const cabPos = engine.getCabWorldPositions();
    let onPlatform = false;
    let inThroat = false;
    if (
      excludeTramId !== 'PLAYER' &&
      !engine.tram.onDepartureTrack &&
      cabPos.cabBX < -1.8 &&
      cabPos.cabBS <= 2 &&
      cabPos.cabAS >= -56
    ) {
      if (cabPos.cabBS < -47) inThroat = true;
      else onPlatform = true;
    }
    for (const o of engine.oppositeTrams) {
      if (o.id === excludeTramId || o.useDiagonalTurnout || o.turnaroundPhase === 'TO_DEPOT') continue;
      if (o.s <= 2 && o.s + TRAM_LENGTH_M >= -56) {
        if (o.s < -47 && o.s >= -58) inThroat = true;
        else if (o.s >= -47) onPlatform = true;
      }
    }
    return { onPlatform, inThroat };
  }

export function isTerminusTiroirBranchExitOpenImpl(engine: TramSimulationEngine, termS: number, branch: 1 | 2, excludeTramId = 'PLAYER') : boolean {
    if (engine.isTrafficInterruptedAt(termS + 5)) return false;
    if (!engine.isTrack2TerminusDepartureClear(termS, excludeTramId)) return false;
    if (engine.isTerminusThroatBusy(termS, excludeTramId)) return false;
    const arr = engine.hasTerminusArrivalBlockage(termS, excludeTramId);
    if (arr.inThroat) return false;

    // Détection d'occupation globale des 2 tiroirs sans exclusion d'aucun tram
    const occ1 = engine.getTerminusTiroirOccupant(termS, 1);
    const occ2 = engine.getTerminusTiroirOccupant(termS, 2);

    if (occ1 && occ2 && occ1.id !== occ2.id) {
      // Les deux tiroirs sont pleins : priorité absolue FIFO à la rame arrivée en premier
      const priorityBranch: 1 | 2 = occ1.entrySimSec <= occ2.entrySimSec ? 1 : 2;
      if (branch !== priorityBranch) {
        return false;
      }
    }

    return true;
  }

export function isOriginTiroirBranchExitOpenImpl(engine: TramSimulationEngine, branch: 1 | 2, excludeTramId = 'PLAYER') : boolean {
    if (engine.isTrafficInterruptedAt(-55)) return false;
    if (!engine.isTrack1OriginDepartureClear(excludeTramId)) return false;
    if (engine.isOriginThroatBusy(excludeTramId)) return false;
    const arr = engine.hasOriginArrivalBlockage(excludeTramId);
    if (arr.inThroat) return false;

    // Détection d'occupation globale des 2 tiroirs sans exclusion d'aucun tram
    const occ1 = engine.getOriginTiroirOccupant(1);
    const occ2 = engine.getOriginTiroirOccupant(2);

    if (occ1 && occ2 && occ1.id !== occ2.id) {
      // Les deux tiroirs sont pleins : priorité absolue FIFO à la rame arrivée en premier
      const priorityBranch: 1 | 2 = occ1.entrySimSec <= occ2.entrySimSec ? 1 : 2;
      if (branch !== priorityBranch) {
        return false;
      }
    }

    return true;
  }

export function switchActiveCabFreeImpl(engine: TramSimulationEngine, targetCab: 'A' | 'B') {
    if (Math.abs(engine.tram.speedKmh) >= 1.2) {
      engine.pushToast('Immobilisez d’abord la rame (< 1 km/h) pour changer de cabine.', 'WARNING');
      return;
    }
    engine.switchToCab(targetCab);
  }
