/**
 * Rôle : Orchestre le PCC (Poste de Commande Centralisé), l'IA de régulation, les interruptions locales, les terminus provisoires sélectifs, le saut d'arrêt et les consignes d'allure.
 * Lit : engine (tram, aheadTrams, oppositeTrams, stations, intersections, pccRegulation), trafficManager, passengerManager, weatherManager, signalStateMachine, data/pccMessages.
 * Modifie : engine.pccRegulation, engine.playerShortTurnStationId, engine.pendingPlayerPaceMode, engine.pccFastTramIds, engine.pccDecisionLog, engine.evacuatedEmptyRun et les messages PCC.
 * Ne doit pas : Dessiner, appeler l'interface React directement ni couper toute la ligne lors d'un simple retard isolé.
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
  recalculateHeadwayDelaysForTrack,
  type TramScheduleSample,
} from '../scheduleRecalc';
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
  rollR17FaultMode,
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

export function callPccImpl(engine: TramSimulationEngine, fromAutopilot = false) {
    if (engine.status !== 'RUNNING' || !engine.tram.powered) return;
    engine.resetVacma(false);
    if (!fromAutopilot) {
      audioEngine.playRadioChirp(true);
    }

    const faultAhead = engine.intersections.find(
      (ix) =>
        (ix.faultTimer ?? 0) > 0 &&
        ix.s - engine.tram.s >= -2 &&
        ix.s - engine.tram.s < 160
    );

    let reply = getPccNominalReply(engine.lineId);

    if (engine.tram.passengerAlarmActive) {
      if (engine.tram.speedKmh < 1) {
        engine.tram.passengerAlarmActive = false;
        engine.activeIncident = null;
        engine.telemetry.incidentsResolved += 1;
        reply = getPccPassengerAlarmReply(engine.lineId, true);
      } else {
        reply = getPccPassengerAlarmReply(engine.lineId, false);
      }
    } else if (engine.isTrafficInterruptedAt(engine.tram.s)) {
      const minsLeft = Math.max(1, Math.round(engine.pccRegulation.interruptionRemainingSec / 60));
      const nearestSt = engine.findNearestStationAheadForInterruption(
        engine.tram.activeCab === 'B' ? 2 : 1,
        engine.tram.s
      );
      reply = getPccInterruptionReply(engine.lineId, engine.pccRegulation.reason ?? undefined, minsLeft, nearestSt?.name);
    } else if (engine.pccRegulation.mode === 'TRAFFIC_INTERRUPTED') {
      const minsLeft = Math.max(1, Math.round(engine.pccRegulation.interruptionRemainingSec / 60));
      reply = getPccSectorInterruptionReply(engine.lineId, engine.pccRegulation.reason ?? undefined, minsLeft);
    } else if (engine.pccRegulation.mode === 'PROVISIONAL_TERMINUS') {
      reply = getPccProvisionalTerminusReply(engine.lineId, engine.pccRegulation.provisionalTerminusName ?? '');
    } else if (faultAhead) {
      engine.pccOverrideSignalId = faultAhead.id;
      faultAhead.faultTimer = Math.min(faultAhead.faultTimer ?? 3, 1.4);
      engine.telemetry.incidentsResolved += 1;
      reply = getPccSacFaultReply(engine.lineId, faultAhead.name);
    } else if (engine.blockingCarIxId) {
      const ix = engine.intersections.find((i) => i.id === engine.blockingCarIxId);
      engine.blockingCarTimer = Math.min(engine.blockingCarTimer, 1.5);
      reply = getPccBlockingCarReply(engine.lineId, ix?.name ?? 'carrefour');
    } else if (engine.emergencyVehicleIxId) {
      reply = getPccEmergencyVehicleReply(engine.lineId);
    } else if (engine.workZone && engine.tram.s >= engine.workZone.startS - 180 && engine.tram.s <= engine.workZone.endS) {
      reply = getPccWorkZoneReply(engine.lineId, engine.workZone.reason, engine.workZone.limitKmh);
    } else {
      const ahead = engine.aheadTrams.find((a) => a.s > engine.tram.s && a.s - engine.tram.s < 320);
      if (ahead) {
        const gap = Math.max(0, Math.round(ahead.s - engine.getTramLengthM() - engine.tram.s));
        reply = getPccSpacingAheadReply(engine.lineId, gap, Boolean(ahead.delayedReason));
      }
    }

    if (!fromAutopilot) {
      engine.pccMessage = {
        id: engine.bannerSeq++,
        text: reply,
        expiresAt: engine.telemetry.simTimeSec + 7.5,
      };
      engine.pushToast(reply, 'INFO');
      globalThis.setTimeout(() => {
        if (engine.status === 'RUNNING') audioEngine.playRadioChirp(false);
      }, 320);
    }
  }

export function requestSignalPriorityFromPccImpl(engine: TramSimulationEngine) {
    if (engine.status !== 'RUNNING' || !engine.tram.powered) return;
    audioEngine.playRadioChirp(true);
    if (engine.pccPriorityCooldown > 0) {
      const waitMsg = `PCC ${engine.lineId} : Demande déjà enregistrée, patientez ${Math.ceil(engine.pccPriorityCooldown)} s.`;
      engine.pccMessage = {
        id: engine.bannerSeq++,
        text: waitMsg,
        expiresAt: engine.telemetry.simTimeSec + 5.5,
      };
      engine.pushToast(waitMsg, 'INFO');
      return;
    }

    const nextIx = engine.intersections.find(
      (ix) => ix.s - engine.tram.s >= -2 && ix.s - engine.tram.s < 110 && ix.r17 === 'HORIZONTAL'
    );
    engine.pccPriorityCooldown = 20;

    let msg = `PCC ${engine.lineId} : Priorité feu vérifiée — aucun signal bloquant à proximité.`;
    if (nextIx) {
      nextIx.minRoadGreenLeft = Math.min(nextIx.minRoadGreenLeft, 0.8);
      nextIx.phaseTimer = Math.min(nextIx.phaseTimer, 0.9);
      nextIx.faultTimer = Math.min(nextIx.faultTimer ?? 0, 0.8);
      nextIx.sacDiamond = true;
      msg = `PCC ${engine.lineId} : Priorité accordée à ${nextIx.name} — ouverture R17 imminente.`;
    }
    engine.pccMessage = {
      id: engine.bannerSeq++,
      text: msg,
      expiresAt: engine.telemetry.simTimeSec + 6.5,
    };
    engine.pushToast(msg, 'INFO');
  }

export function reportCrowdToPccImpl(engine: TramSimulationEngine) {
    if (engine.status !== 'RUNNING' || !engine.tram.powered) return;
    audioEngine.playRadioChirp(true);
    const loadPct = Math.round((engine.tram.passengerCount / Math.max(1, engine.tram.maxPassengers)) * 100);
    const msg =
      loadPct >= 75
        ? `PCC ${engine.lineId} : Forte affluence notée (${engine.tram.passengerCount}/${engine.tram.maxPassengers} voy.). Renfort de régulation sur la ligne.`
        : `PCC ${engine.lineId} : Charge à bord enregistrée (${engine.tram.passengerCount}/${engine.tram.maxPassengers} voy., ${loadPct}%).`;
    engine.pccMessage = {
      id: engine.bannerSeq++,
      text: msg,
      expiresAt: engine.telemetry.simTimeSec + 6.5,
    };
    engine.pushToast(msg, 'INFO');
  }

export function acknowledgePccHoldImpl(engine: TramSimulationEngine) {
    if (engine.status !== 'RUNNING' || !engine.tram.powered) return;
    audioEngine.playRadioChirp(true);
    if (engine.pccRegulation.holdUntilNotice) {
      engine.pccRegulation.holdRemainingSec = Math.max(3, engine.pccRegulation.holdRemainingSec - 4);
      const msg = `PCC ${engine.lineId} : Arrêt confirmé — maintenez la rame immobilisée, autorisation de reprise imminente (~${Math.ceil(engine.pccRegulation.holdRemainingSec)} s).`;
      engine.pccMessage = {
        id: engine.bannerSeq++,
        text: msg,
        expiresAt: engine.telemetry.simTimeSec + 6,
      };
      engine.pushToast(msg, 'INFO');
      return;
    }
    if (engine.isTrafficInterruptedAt(engine.tram.s)) {
      if (engine.tram.speedKmh >= 1.5) {
        const stopFirstMsg =
          `PCC ${engine.lineId} : Rejoignez d’abord la station la plus proche (ou immobilisez la rame devant le signal d’entrée si la station est occupée).`;
        engine.pccMessage = {
          id: engine.bannerSeq++,
          text: stopFirstMsg,
          expiresAt: engine.telemetry.simTimeSec + 6,
        };
        engine.pushToast(stopFirstMsg, 'WARNING');
        return;
      }

      const remSec = Math.max(0, Math.ceil(engine.pccRegulation.interruptionRemainingSec));
      const remLabel =
        remSec >= 60
          ? `${Math.floor(remSec / 60)}m ${String(remSec % 60).padStart(2, '0')}s`
          : `${remSec} s`;
      const atSt = engine.findPlatformAtTram();
      const msg = atSt
        ? `PCC ${engine.lineId} : Stationnement confirmé à ${atSt.name} — attente de reprise (${remLabel} restantes).`
        : `PCC ${engine.lineId} : Arrêt confirmé devant le signal d’entrée — attente de libération / reprise (${remLabel} restantes).`;
      engine.pccMessage = {
        id: engine.bannerSeq++,
        text: msg,
        expiresAt: engine.telemetry.simTimeSec + 6,
      };
      engine.pushToast(msg, 'INFO');
      return;
    }
    engine.callPcc();
  }

export function isTrafficInterruptedAtImpl(engine: TramSimulationEngine, s: number) : boolean {
    if (engine.pccRegulation.mode !== 'TRAFFIC_INTERRUPTED') return false;
    if (engine.interruptionZoneMinS !== null && engine.interruptionZoneMaxS !== null) {
      return s >= engine.interruptionZoneMinS && s <= engine.interruptionZoneMaxS;
    }
    return true;
  }

export function getLocalBoundingCrossoversImpl(engine: TramSimulationEngine, centerS: number) : {
    upstreamTpSt: RouteStation | null;
    downstreamTpSt: RouteStation | null;
    minZone: number;
    maxZone: number;
  } {
    const crossoverSet = new Set<string>(PROVISIONAL_CROSSOVER_STATION_IDS);
    const crossoverPoints = engine.stations
      .filter((st, idx) => idx === 0 || idx === engine.stations.length - 1 || crossoverSet.has(st.id))
      .sort((a, b) => a.s - b.s);
    const upCand = [...crossoverPoints].reverse().find((st) => st.s <= centerS - 95) ?? null;
    const downCand = crossoverPoints.find((st) => st.s >= centerS + 95) ?? null;
    const upstreamTpSt =
      upCand && upCand.order > 1 && upCand.order < engine.stations.length ? upCand : null;
    const downstreamTpSt =
      downCand && downCand.order > 1 && downCand.order < engine.stations.length ? downCand : null;
    const minZone = upstreamTpSt ? upstreamTpSt.s + 32 : -120;
    const maxZone = downstreamTpSt ? downstreamTpSt.s - 62 : engine.routeLengthM + 120;
    return { upstreamTpSt, downstreamTpSt, minZone, maxZone };
  }

export function clearLocalInterruptionStateImpl(engine: TramSimulationEngine) {
    const hadLocalTp =
      engine.interruptionUpstreamTpId !== null || engine.interruptionDownstreamTpId !== null;
    const prevUpId = engine.interruptionUpstreamTpId;
    const prevDownId = engine.interruptionDownstreamTpId;
    engine.interruptionZoneMinS = null;
    engine.interruptionZoneMaxS = null;
    engine.interruptionUpstreamTpId = null;
    engine.interruptionDownstreamTpId = null;
    if (hadLocalTp) {
      const fullFwd = engine.getCanonicalForwardDest();
      const fullRev = engine.getCanonicalReverseDest();
      const termS = engine.getLineTerminusS();
      for (const a of engine.aheadTrams) {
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
      for (const o of engine.oppositeTrams) {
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
    engine.sielCache.clear();
  }

export function maintainLocalParcelleTurnbacksImpl(engine: TramSimulationEngine) {
    if (
      engine.isSingleTrack ||
      engine.pccRegulation.mode !== 'TRAFFIC_INTERRUPTED' ||
      engine.interruptionZoneMinS === null ||
      engine.interruptionZoneMaxS === null
    ) {
      return;
    }
    const minZone = engine.interruptionZoneMinS;
    const maxZone = engine.interruptionZoneMaxS;
    const upSt = engine.interruptionUpstreamTpId
      ? (engine.stationById.get(engine.interruptionUpstreamTpId) ?? null)
      : null;
    const downSt = engine.interruptionDownstreamTpId
      ? (engine.stationById.get(engine.interruptionDownstreamTpId) ?? null)
      : null;
    const fullFwd = engine.getCanonicalForwardDest();
    const fullRev = engine.getCanonicalReverseDest();

    for (const a of engine.aheadTrams) {
      if (a.retiringToOrlyDepot || (a.turnaroundPhase ?? 'NONE') !== 'NONE') continue;
      if (upSt && a.s < minZone) {
        const upLabel = `Terminus prov. ${engine.getCanonicalStationDest(upSt)}`;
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
      } else if (a.s > maxZone && a.shortTurnStationId === engine.interruptionUpstreamTpId) {
        a.provisionalShortTurnS = null;
        a.shortTurnStationId = null;
        a.shortTurnStationName = null;
        a.turnoutTargetS = engine.getLineTerminusS();
        a.useDiagonalTurnout = false;
        a.destinationLabel = fullFwd;
      }
    }

    for (const o of engine.oppositeTrams) {
      if (o.retiringToOrlyDepot || (o.turnaroundPhase ?? 'NONE') !== 'NONE') continue;
      if (downSt && o.s > maxZone) {
        const downLabel = `Terminus prov. ${engine.getCanonicalStationDest(downSt)}`;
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
      } else if (o.s < minZone && o.shortTurnStationId === engine.interruptionDownstreamTpId) {
        o.provisionalShortTurnS = null;
        o.shortTurnStationId = null;
        o.shortTurnStationName = null;
        o.turnoutTargetS = 0;
        o.useDiagonalTurnout = false;
        o.destinationLabel = fullRev;
      }
    }
  }

export function triggerLocalParcelleInterruptionImpl(engine: TramSimulationEngine, reasonTitle: string, centerS: number, durSec: number, barrierLabel?: string, logSummary?: string) {
    const { upstreamTpSt, downstreamTpSt, minZone, maxZone } =
      engine.getLocalBoundingCrossovers(centerS);
    engine.interruptionZoneMinS = minZone;
    engine.interruptionZoneMaxS = maxZone;
    engine.interruptionUpstreamTpId = upstreamTpSt?.id ?? null;
    engine.interruptionDownstreamTpId = downstreamTpSt?.id ?? null;
    engine.interruptionResumeSimSec = engine.telemetry.simTimeSec + durSec;
    const resumeClock = engine.formatClockHhMm(engine.interruptionResumeSimSec);

    const tpBoundsDesc = [
      upstreamTpSt ? `${upstreamTpSt.name} (Voie 1→2)` : null,
      downstreamTpSt ? `${downstreamTpSt.name} (Voie 2→1)` : null,
    ]
      .filter(Boolean)
      .join(' et ');

    engine.pccRegulation = {
      ...engine.pccRegulation,
      mode: 'TRAFFIC_INTERRUPTED',
      reason: reasonTitle,
      interruptionRemainingSec: durSec,
      interruptionHoldSignalId: null,
      interruptionElements: barrierLabel
        ? [
            {
              id: `local-bar-${engine.bannerSeq++}`,
              s: centerS + 14,
              kind: 'POLICE_BARRIER',
              label: barrierLabel,
            },
          ]
        : [],
      disruptionAnnouncedCount: engine.pccRegulation.disruptionAnnouncedCount + 1,
    };

    engine.maintainLocalParcelleTurnbacks();
    engine.sielCache.clear();
    engine.logPccDecision(
      'MANUAL',
      `Interruption locale · ${reasonTitle}`,
      logSummary ??
        `Parcelle fermée (${Math.round(minZone)}m–${Math.round(maxZone)}m) jusqu'à ${resumeClock}. Service maintenu de part et d'autre via retournement en diagonale${tpBoundsDesc ? ` à ${tpBoundsDesc}` : ''}.`
    );
  }

export function isTrack1StationPlatformOccupiedImpl(engine: TramSimulationEngine, st: RouteStation, excludeTramId?: string) : boolean {
    const cabPos = engine.getCabWorldPositions();
    if (
      excludeTramId !== 'PLAYER' &&
      !engine.tram.onDepartureTrack &&
      engine.tram.terminusPhase !== 'TO_DEPOT' &&
      Math.abs(cabPos.cabAX) < 1.8 &&
      cabPos.cabAS >= st.s - 46 &&
      cabPos.cabBS <= st.s + 12
    ) {
      return true;
    }
    return engine.aheadTrams.some(
      (a) =>
        a.id !== excludeTramId &&
        a.turnaroundPhase !== 'TO_DEPOT' &&
        Math.abs(engine.getAheadTramCenterX(a, a.s)) < 1.8 &&
        a.s >= st.s - 46 &&
        a.s - TRAM_LENGTH_M <= st.s + 12
    );
  }

export function isTrack2StationPlatformOccupiedImpl(engine: TramSimulationEngine, st: RouteStation, excludeTramId?: string) : boolean {
    const cabPos = engine.getCabWorldPositions();
    if (
      excludeTramId !== 'PLAYER' &&
      !engine.tram.onDepartureTrack &&
      engine.tram.terminusPhase !== 'TO_DEPOT' &&
      cabPos.cabBX < -1.8 &&
      cabPos.cabBS <= st.s + 12 &&
      cabPos.cabAS >= st.s - 48
    ) {
      return true;
    }
    return engine.oppositeTrams.some(
      (o) =>
        o.id !== excludeTramId &&
        o.turnaroundPhase !== 'TO_DEPOT' &&
        engine.getOppositeTramCenterX(o, o.s) < -1.8 &&
        o.s <= st.s + 12 &&
        o.s + TRAM_LENGTH_M >= st.s - 48
    );
  }

export function getInterruptionStationEntryStopSImpl(engine: TramSimulationEngine, track: 1 | 2, st: RouteStation) : number {
    if (track === 1) {
      const termSt = engine.getActiveTerminusStation();
      if (st.id === termSt.id || st.order === engine.stations.length) {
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

export function hasInterruptionPhysicalHazardNearImpl(engine: TramSimulationEngine, sCenter: number, spanM = 34) : boolean {
    for (const ie of engine.pccRegulation.interruptionElements) {
      if (Math.abs(ie.s - sCenter) <= spanM) return true;
    }
    for (const sc of engine.visibleIncidents) {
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
    for (const a of engine.aheadTrams) {
      if (a.damaged && a.s >= sCenter - spanM && a.s - TRAM_LENGTH_M <= sCenter + spanM) return true;
    }
    for (const o of engine.oppositeTrams) {
      if (o.damaged && o.s + TRAM_LENGTH_M >= sCenter - spanM && o.s <= sCenter + spanM) return true;
    }
    return false;
  }

export function getInterruptionTrackHazardStopSImpl(engine: TramSimulationEngine, track: 1 | 2, fromS: number, maxLimitS: number, excludeTramId?: string) : number | null {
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

    for (const ie of engine.pccRegulation.interruptionElements) {
      consider(track === 1 ? ie.s - 18 : ie.s + 18);
    }
    for (const sc of engine.visibleIncidents) {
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
    if (excludeTramId !== 'PLAYER' && engine.tram.damaged) {
      const cabPos = engine.getCabWorldPositions();
      const onTrack =
        track === 1
          ? Math.abs(engine.tram.lateralX) < 1.8
          : engine.tram.lateralX < -1.8;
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

export function findNearestStationAheadForInterruptionImpl(engine: TramSimulationEngine, track: 1 | 2, fromS: number, limitTermS?: number) : RouteStation | null {
    if (track === 1) {
      for (let i = 0; i < engine.stations.length; i++) {
        const st = engine.stations[i];
        if (limitTermS !== undefined && st.s > limitTermS + 2) break;
        if (st.s >= fromS - 2.5) return st;
      }
      return null;
    }
    for (let i = engine.stations.length - 1; i >= 0; i--) {
      const st = engine.stations[i];
      if (limitTermS !== undefined && st.s < limitTermS - 2) continue;
      if (st.s - 45 <= fromS + 2.5) return st;
    }
    return null;
  }

export function updatePccRegulationImpl(engine: TramSimulationEngine, dt: number) {
    if (engine.pccPriorityCooldown > 0) {
      engine.pccPriorityCooldown = Math.max(0, engine.pccPriorityCooldown - dt);
    }
    if (engine.pccMidlineHoldCooldown > 0) {
      engine.pccMidlineHoldCooldown = Math.max(0, engine.pccMidlineHoldCooldown - dt);
    }
    if (engine.orlyDepotCooldownSec > 0) {
      engine.orlyDepotCooldownSec = Math.max(0, engine.orlyDepotCooldownSec - dt);
    }
    if (engine.aiProvisionalCooldownSec > 0) {
      engine.aiProvisionalCooldownSec = Math.max(0, engine.aiProvisionalCooldownSec - dt);
    }

    // Gestion de l'ordre PCC "Arrêtez-vous et attendez jusqu'à nouvel ordre"
    if (engine.pccRegulation.holdUntilNotice) {
      // Le décompte s'écoule principalement une fois la rame arrêtée (ou en cours d'immobilisation)
      const tickRate = engine.tram.speedKmh < 1.5 ? 1.0 : 0.25;
      engine.pccRegulation.holdRemainingSec = Math.max(
        0,
        engine.pccRegulation.holdRemainingSec - dt * tickRate
      );
      if (engine.pccRegulation.holdRemainingSec <= 0) {
        engine.pccRegulation.holdUntilNotice = false;
        engine.pccRegulation.holdReason = null;
        engine.pccRegulation.holdRemainingSec = 0;
        const releaseMsg =
          `PCC Régulation ${engine.lineId} : Fin de retenue — vous pouvez reprendre votre marche.`;
        engine.pccMessage = {
          id: engine.bannerSeq++,
          text: releaseMsg,
          expiresAt: engine.telemetry.simTimeSec + 7.5,
        };
        engine.pushToast(releaseMsg, 'INFO');
        if (engine.tram.controlMode === 'DRIVING') {
          audioEngine.playRadioChirp(false);
          audioEngine.playSaeivDepartureBeep();
        }
      }
    }

    // Contrôle rapide anti-saturation des terminus (Règles 3 & 5)
    engine.pccSatReliefAccum += dt;
    if (engine.pccSatReliefAccum >= 1.5) {
      engine.pccSatReliefAccum = 0;
      if (engine.pccRegulation.mode !== 'TRAFFIC_INTERRUPTED') {
        engine.checkTerminusSaturationRelief(engine.telemetry.simTimeSec);
      }
    }

    // Régulation active PCC IA : lissage dynamique des intervalles (terminus & en ligne) + injection Orly + fin de service + TP IA rare
    engine.pccEqualizeAccum += dt;
    if (engine.pccEqualizeAccum >= 4.0) {
      engine.pccEqualizeAccum = 0;
      engine.updateEndOfServicePolicy();
      if (engine.pccRegulation.mode !== 'TRAFFIC_INTERRUPTED') {
        engine.equalizeHeadwaysWithPcc();
        engine.dispatchOrlyDepotTramIfNeeded();
        engine.assignRareAiProvisionalTerminusIfNeeded();
      }
    }

    // Détection automatique & fin de perturbation globale sur la ligne T9
    engine.lineDisruptionEvalAccum += dt;
    if (engine.lineDisruptionEvalAccum >= 2.0) {
      const stepSec = engine.lineDisruptionEvalAccum;
      engine.lineDisruptionEvalAccum = 0;
      const hwSec = engine.getEffectiveHeadwayPhysicalSec();
      const now = engine.telemetry.simTimeSec;
      const cabPos = engine.getCabWorldPositions();

      const t1Positions: number[] = [];
      for (const a of engine.aheadTrams) {
        if (!a.inInterruptedZone && (a.turnaroundPhase ?? 'NONE') === 'NONE') t1Positions.push(a.s);
      }
      if (engine.tram.activeCab === 'A' && Math.abs(cabPos.cabAX) < 1.8 && engine.tram.terminusPhase === 'NONE') {
        t1Positions.push(engine.tram.s);
      }
      t1Positions.sort((a, b) => a - b);

      const t2Positions: number[] = [];
      for (const o of engine.oppositeTrams) {
        if (!o.inInterruptedZone && (o.turnaroundPhase ?? 'NONE') === 'NONE') t2Positions.push(o.s);
      }
      if (engine.tram.activeCab === 'B' && cabPos.cabBX < -1.8 && (engine.tram.terminusPhase === 'NONE' || engine.tram.terminusPhase === 'RETURN_READY')) {
        t2Positions.push(engine.tram.s);
      }
      t2Positions.sort((a, b) => a - b);

      let maxGapSec = 0;
      if (!engine.isSingleTrack) {
        for (let i = 1; i < t1Positions.length; i++) {
          maxGapSec = Math.max(maxGapSec, (t1Positions[i] - t1Positions[i - 1]) / 8.8);
        }
        for (let i = 1; i < t2Positions.length; i++) {
          maxGapSec = Math.max(maxGapSec, (t2Positions[i] - t2Positions[i - 1]) / 8.8);
        }
        const activeTermS = engine.getLineTerminusS();
        if (t1Positions.length > 0) {
          maxGapSec = Math.max(maxGapSec, Math.min(t1Positions[0] / 8.8, Math.max(0, now - engine.lastTrack1DepartSimSec)));
        }
        if (t2Positions.length > 0) {
          maxGapSec = Math.max(maxGapSec, Math.min((activeTermS - t2Positions[t2Positions.length - 1]) / 8.8, Math.max(0, now - engine.lastTrack2DepartSimSec)));
        }
      }

      let delayedCount = 0;
      const playerDelaySec = Math.max(0, engine.computeCurrentDelaySeconds());
      let maxTramDelaySec = playerDelaySec;
      let totalTramDelaySec = playerDelaySec;
      if (playerDelaySec > DISRUPTION_DELAY_THRESHOLD_SEC) delayedCount += 1;
      for (const a of engine.aheadTrams) {
        if (a.inInterruptedZone || (a.turnaroundPhase ?? 'NONE') !== 'NONE') continue;
        const d = now + a.scheduleLeadSec - getScheduledTimeAtPosition(engine.stations, a.s) + a.delayTimer;
        const posD = Math.max(0, d);
        if (d > DISRUPTION_DELAY_THRESHOLD_SEC || a.delayTimer > 30 || (a.closedStallSec ?? 0) >= 35) delayedCount += 1;
        maxTramDelaySec = Math.max(maxTramDelaySec, posD);
        totalTramDelaySec += posD;
      }
      for (const o of engine.oppositeTrams) {
        if (o.inInterruptedZone || (o.turnaroundPhase ?? 'NONE') !== 'NONE') continue;
        const d = now + (o.scheduleLeadSec ?? 0) - engine.getOppScheduleElapsedAt(o.s) + (o.delayTimer ?? 0);
        const posD = Math.max(0, d);
        if (d > DISRUPTION_DELAY_THRESHOLD_SEC || (o.delayTimer ?? 0) > 30 || (o.closedStallSec ?? 0) >= 35) delayedCount += 1;
        maxTramDelaySec = Math.max(maxTramDelaySec, posD);
        totalTramDelaySec += posD;
      }

      const hasAccidentOrCollision =
        Boolean(engine.activeIncident?.startsWith('ACCIDENT')) ||
        Boolean(engine.activeIncident?.startsWith('COLLISION')) ||
        Boolean(engine.activeIncident?.startsWith('TRAFIC INTERROMPU'));
      const hasHoldIncident =
        Boolean(engine.pccRegulation.holdUntilNotice) ||
        engine.radioIncidentHoldTimer > 0;

      const evalRes = evaluateDisruptionLevel({
        hwSec,
        maxGapSec,
        delayedCount,
        maxTramDelaySec,
        totalTramDelaySec,
        pccMode: engine.pccRegulation.mode,
        hasHoldIncident,
        hasAccidentOrCollision,
      });

      const trafficHealthy =
        evalRes.level === 'NONE' &&
        maxGapSec <= hwSec + 180 &&
        totalTramDelaySec <= 480 &&
        !engine.activeRadioIncident;

      if (
        evalRes.level !== 'NONE' ||
        (engine.pccRegulation.mode === 'DISRUPTED_ANNOUNCED' && !trafficHealthy)
      ) {
        const effectiveLevel: DisruptionLevel =
          evalRes.level === 'NONE' ? 'DISRUPTED' : evalRes.level;
        const isVeryDisrupted = effectiveLevel === 'VERY_DISRUPTED';
        const levelLabel = isVeryDisrupted ? 'Trafic très perturbé' : 'Trafic perturbé';
        const escalated =
          engine.lineDisruptionPhase === 'ACTIVE' &&
          engine.lastLineDisruptionLevel === 'DISRUPTED' &&
          effectiveLevel === 'VERY_DISRUPTED';

        engine.lineDisruptionPhase = 'ACTIVE';
        engine.lineDisruptionStabilizedSec = 0;
        engine.lineDisruptionRecoverySec = 0;
        engine.lastLineDisruptionLevel = effectiveLevel;

        let etaSuffix = '';
        if (
          engine.pccRegulation.mode === 'TRAFFIC_INTERRUPTED' &&
          (engine.interruptionResumeSimSec !== null || engine.pccRegulation.interruptionRemainingSec > 0)
        ) {
          const resumeSec =
            engine.interruptionResumeSimSec ?? now + engine.pccRegulation.interruptionRemainingSec;
          etaSuffix = ` Retour à la normale prévu vers ${engine.formatClockHhMm(resumeSec)}.`;
        } else if (
          engine.pccRegulation.holdUntilNotice &&
          engine.pccRegulation.holdRemainingSec > 0
        ) {
          etaSuffix = ` Reprise estimée vers ${engine.formatClockHhMm(now + engine.pccRegulation.holdRemainingSec)}.`;
        } else if (engine.radioIncidentHoldTimer > 0) {
          etaSuffix = ` Reprise estimée vers ${engine.formatClockHhMm(now + engine.radioIncidentHoldTimer)}.`;
        }

        const disruptionMsg =
          engine.pccRegulation.mode === 'TRAFFIC_INTERRUPTED'
            ? `Trafic très perturbé (interruption) sur la ligne ${engine.lineId} (${engine.pccRegulation.reason ?? 'incident'}).${etaSuffix}`
            : isVeryDisrupted
              ? `Trafic très perturbé sur l’ensemble de la ligne ${engine.lineId} : d’importants écarts et retards affectent durablement la fréquence.${etaSuffix}`
              : `Trafic perturbé sur l’ensemble de la ligne ${engine.lineId} : des retards entraînent des temps d’attente irréguliers.${etaSuffix}`;

        engine.lineDisruption = {
          active: true,
          message: disruptionMsg,
          severity: isVeryDisrupted ? 'CRITICAL' : 'WARNING',
          level: effectiveLevel,
          levelLabel,
          maxGapSec: Math.round(maxGapSec),
          isRecovery: false,
        };
        if (!engine.lineDisruptionAnnounced || escalated) {
          engine.lineDisruptionAnnounced = true;
          const bannerMsg =
            `Info Trafic ${engine.lineId} : ${levelLabel} sur l’ensemble de la ligne — affichage ${engine.isSingleTrack ? 'Infogare' : 'SIEL'} activé en stations.`;
          engine.pccMessage = {
            id: engine.bannerSeq++,
            text: bannerMsg,
            expiresAt: now + 8.0,
          };
          engine.pushToast(bannerMsg, isVeryDisrupted ? 'CRITICAL' : 'WARNING');
          engine.logPccDecision(
            'RECOVERY',
            escalated ? 'Escalade : trafic très perturbé' : `Alerte ${levelLabel.toLowerCase()}`,
            `Écart max ~${Math.max(1, Math.round(maxGapSec / 60))} min · ${delayedCount} rame(s) en retard.`
          );
        }
      } else if (engine.lineDisruptionPhase === 'ACTIVE' && trafficHealthy) {
        engine.lineDisruptionStabilizedSec += stepSec;
        if (engine.lineDisruptionStabilizedSec >= 16.0) {
          if (engine.pccRegulation.mode === 'DISRUPTED_ANNOUNCED') {
            engine.pccRegulation.mode = 'NORMAL';
            engine.pccRegulation.reason = null;
            engine.pccRegulation.disruptionAnnouncedCount = 0;
            engine.pccSecondAnnounceDone = false;
          }
          engine.lastLineDisruptionLevel = 'NONE';
          engine.lineDisruptionPhase = 'RECOVERED_BANNER';
          engine.lineDisruptionRecoverySec = 120;
          const recoveryMsg = `Fin de perturbation sur la ligne ${engine.lineId} : trafic rétabli à la normale.`;
          engine.lineDisruption = {
            active: true,
            message: recoveryMsg,
            severity: 'WARNING',
            maxGapSec: Math.round(maxGapSec),
            isRecovery: true,
          };
          const bannerMsg =
            `Info Trafic ${engine.lineId} : Fin de perturbation — trafic rétabli à la normale sur l’ensemble de la ligne.`;
          engine.pccMessage = {
            id: engine.bannerSeq++,
            text: bannerMsg,
            expiresAt: now + 9.0,
          };
          engine.pushToast(bannerMsg, 'INFO');
          if (engine.tram.controlMode === 'DRIVING') {
            audioEngine.playRadioChirp(false);
          }
          engine.triggerAnnouncement(
            `Information trafic : la perturbation est terminée, le trafic est désormais rétabli à la normale sur l’ensemble de la ligne ${engine.lineId}.`,
            'ALERT'
          );
          engine.logPccDecision(
            'RECOVERY',
            `Fin de perturbation ${engine.lineId}`,
            engine.isSingleTrack
              ? 'Fréquences rétablies à la normale sur la voie unique.'
              : 'Fréquences rétablies à la normale sur Voie 1 et Voie 2.'
          );
        }
      } else if (engine.lineDisruptionPhase === 'RECOVERED_BANNER') {
        engine.lineDisruptionRecoverySec -= stepSec;
        if (engine.lineDisruptionRecoverySec <= 0) {
          engine.lineDisruptionPhase = 'NONE';
          engine.lastLineDisruptionLevel = 'NONE';
          engine.lineDisruption = null;
          engine.lineDisruptionAnnounced = false;
          engine.lineDisruptionStabilizedSec = 0;
        }
      }
    }

    // Procédure réaliste de retrait de rame et dégagement après accident / collision
    engine.updateAccidentRecovery(dt);

    // Watchdog anti-bug léger (1×/s sim) : réinitialise toute rame IA bloquée sans raison ≥ 8 min jeu
    engine.updateAntiBugWatchdog(dt);

    // Gestion d'une interruption temporaire de trafic en cours
    if (engine.pccRegulation.mode === 'TRAFFIC_INTERRUPTED') {
      if (engine.interruptionZoneMinS !== null && engine.interruptionZoneMaxS !== null) {
        engine.maintainLocalParcelleTurnbacks();
      }
      engine.pccRegulation.interruptionRemainingSec = Math.max(
        0,
        engine.pccRegulation.interruptionRemainingSec - dt
      );
      if (engine.pccRegulation.interruptionRemainingSec <= 0) {
        engine.pccRegulation.mode =
          engine.pccRegulation.disruptionAnnouncedCount > 0
            ? 'DISRUPTED_ANNOUNCED'
            : 'NORMAL';
        engine.pccRegulation.reason = null;
        engine.pccRegulation.interruptionHoldSignalId = null;
        engine.pccRegulation.interruptionElements = [];
        engine.clearLocalInterruptionState();
        engine.interruptionResumeSimSec = null;
        engine.tram.damaged = false;
        engine.tram.damagedWorldEnd = undefined;
        for (const a of engine.aheadTrams) {
          if (a.damaged) {
            a.damaged = false;
            a.damagedWorldEnd = undefined;
            a.delayTimer = 0;
            a.delayedReason = null;
          }
        }
        for (const o of engine.oppositeTrams) {
          if (o.damaged) {
            o.damaged = false;
            o.damagedWorldEnd = undefined;
            o.delayTimer = 0;
            o.delayedReason = null;
          }
        }
        engine.visibleIncidents = engine.visibleIncidents.filter((v) => v.kind !== 'CRASH_DEBRIS');
        for (const ix of engine.intersections) {
          if (ix.vehicles.some((v) => v.crashed)) {
            ix.vehicles = ix.vehicles.filter((v) => !v.crashed);
          }
        }
        engine.accidentRecovery = null;
        engine.radioIncidentSpeedCapKmh = null;
        engine.radioIncidentSpeedCapTimer = 0;
        if (engine.activeIncident?.startsWith('TRAFIC INTERROMPU')) {
          engine.activeIncident = null;
        }
        engine.telemetry.incidentsResolved += 1;
        const resumeMsg =
          `PCC Régulation ${engine.lineId} : Incident terminé — reprise progressive du trafic sur l’ensemble de la ligne !`;
        engine.pccMessage = {
          id: engine.bannerSeq++,
          text: resumeMsg,
          expiresAt: engine.telemetry.simTimeSec + 8,
        };
        engine.pushToast(resumeMsg, 'INFO');
        if (engine.tram.controlMode === 'DRIVING') {
          audioEngine.playRadioChirp(false);
        }
        engine.triggerAnnouncement(
          'Mesdames et messieurs, le trafic reprend progressivement sur la ligne. Nous vous remercions pour votre patience.',
          'ALERT'
        );
      }
      return;
    }


    engine.pccEvalAccum += dt;
    if (engine.pccEvalAccum < 4.0) return;
    engine.pccEvalAccum = 0;

    if (
      engine.isSingleTrack ||
      !engine.sandbox.autoIncidentsEnabled ||
      engine.tram.controlMode === 'WALKING' ||
      engine.tram.activeCab !== 'A' ||
      engine.tram.terminusPhase !== 'NONE'
    ) {
      return;
    }

    const currentDelaySec = engine.computeCurrentDelaySeconds();
    const minAheadDelayed = engine.aheadTrams.some(
      (a) => a.s > engine.tram.s && a.s - engine.tram.s < 850 && a.delayTimer > 6
    );
    const intenseMode = engine.realismLevel === 'INTENSE';

    // 1. Annonce officielle de perturbation PCC si retard important ou rame devant retenue
    const announceThresh = intenseMode ? 105 : 155;
    if (
      engine.pccRegulation.disruptionAnnouncedCount === 0 &&
      (currentDelaySec >= announceThresh || (minAheadDelayed && currentDelaySec >= 75))
    ) {
      engine.pccRegulation.disruptionAnnouncedCount = 1;
      if (engine.pccRegulation.mode === 'NORMAL') {
        engine.pccRegulation.mode = 'DISRUPTED_ANNOUNCED';
      }
      engine.pccRegulation.reason =
        'Forte affluence et retards cumulés sur la ligne';
      const pccText =
        `PCC Régulation ${engine.lineId} : Ligne fortement perturbée — annonce voyageurs diffusée, poursuivez avec prudence.`;
      engine.pccMessage = {
        id: engine.bannerSeq++,
        text: pccText,
        expiresAt: engine.telemetry.simTimeSec + 8.5,
      };
      if (engine.tram.controlMode === 'DRIVING') {
        audioEngine.playRadioChirp(true);
      }
      engine.pushToast(pccText, 'WARNING');
      engine.triggerAnnouncement(
        'Information trafic : en raison d’une forte affluence et d’incidents sur la ligne, le trafic est fortement perturbé. Nous vous prions de nous excuser pour la gêne occasionnée.',
        'ALERT'
      );
      return;
    }

    // 2. Interruption temporaire du trafic avec éléments physiques sur voie (rare, retard sévère)
    const interruptThresh = intenseMode ? 175 : 250;
    if (
      engine.realismLevel !== 'CALM' &&
      !engine.pccInterruptionRolled &&
      currentDelaySec >= interruptThresh &&
      engine.tram.speedKmh < 55
    ) {
      const targetIx = engine.intersections.find(
        (ix) =>
          (ix.kind === 'INTERSECTION' || ix.kind === 'PEDESTRIAN' || ix.kind === 'PEDESTRIAN_R25') &&
          ix.s - engine.tram.s > 190 &&
          ix.s - engine.tram.s < 460
      );
      if (targetIx) {
        engine.pccInterruptionRolled = true;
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
        engine.interruptionZoneMinS = null;
        engine.interruptionZoneMaxS = null;
        engine.interruptionResumeSimSec = engine.telemetry.simTimeSec + intDurationSec;
        const resumeClock = engine.formatClockHhMm(engine.interruptionResumeSimSec);
        engine.pccRegulation = {
          ...engine.pccRegulation,
          mode: 'TRAFFIC_INTERRUPTED',
          reason: reasonText,
          interruptionRemainingSec: intDurationSec,
          interruptionHoldSignalId: targetIx.id,
          interruptionElements: [elem],
          disruptionAnnouncedCount: engine.pccRegulation.disruptionAnnouncedCount + 1,
        };
        targetIx.phase = 'ROAD_GREEN';
        targetIx.r17 = 'HORIZONTAL';
        const msg = `PCC Régulation ${engine.lineId} : INTERRUPTION DE TRAFIC (${reasonText} à ${targetIx.name}) — retour à la normale estimé vers ${resumeClock}.`;
        engine.pccMessage = {
          id: engine.bannerSeq++,
          text: msg,
          expiresAt: engine.telemetry.simTimeSec + 10,
        };
        if (engine.tram.controlMode === 'DRIVING') {
          audioEngine.playRadioChirp(true);
        }
        engine.pushToast(msg, 'CRITICAL');
        engine.triggerAnnouncement(
          `Attention voyageurs : en raison d’un incident (${reasonText.toLowerCase()}), le trafic est momentanément interrompu. Retour à la normale estimé vers ${resumeClock}. Merci de patienter à bord.`,
          'ALERT'
        );
        return;
      }
    }

    // 2b. Ordre ponctuel du PCC : uniquement lorsque la rame est déjà arrêtée en STATION (jamais en pleine interstation)
    const atPlatHold = engine.findPlatformAtTram();
    const aheadClose = engine.aheadTrams.some(
      (a) => a.s > engine.tram.s && a.s - engine.tram.s < 240
    );
    if (
      !engine.pccHoldRolled &&
      !engine.pccRegulation.holdUntilNotice &&
      atPlatHold !== null &&
      engine.tram.speedKmh < 2.2 &&
      engine.telemetry.elapsedRunSec > 160 &&
      (aheadClose || currentDelaySec < -135 || (engine.realismLevel !== 'CALM' && Math.random() < 0.008))
    ) {
      engine.pccHoldRolled = true;
      const holdReason = aheadClose
        ? 'Régulation PCC : espacement rame précédente — retenue à quai'
        : currentDelaySec < -135
          ? 'Régulation PCC : avance horaire importante — retenue en station'
          : 'Régulation PCC : lissage fréquence en station';
      engine.pccRegulation.holdUntilNotice = true;
      engine.pccRegulation.holdReason = holdReason;
      engine.pccRegulation.holdRemainingSec = 14 + Math.random() * 8;
      const holdMsg = `PCC Régulation ${engine.lineId} (${atPlatHold.name}) : STOP — Restez à quai jusqu’à nouvel ordre (${holdReason}).`;
      engine.pccMessage = {
        id: engine.bannerSeq++,
        text: holdMsg,
        expiresAt: engine.telemetry.simTimeSec + 9,
      };
      if (engine.tram.controlMode === 'DRIVING') {
        audioEngine.playRadioChirp(true);
      }
      engine.pushToast(holdMsg, 'CRITICAL');
      return;
    }

    // 3. Décision sélective de Terminus Provisoire individuel (1 à 2 rames max, jamais toute la ligne)
    const provThresh = intenseMode ? 210 : 270;
    const activeIndividualTpCount =
      (engine.playerShortTurnStationId ? 1 : 0) +
      engine.aheadTrams.filter((a) => a.provisionalShortTurnS != null).length +
      engine.oppositeTrams.filter((o) => o.provisionalShortTurnS != null).length;
    if (
      !engine.pccProvisionalRolled &&
      currentDelaySec >= provThresh &&
      !engine.playerShortTurnStationId &&
      activeIndividualTpCount < 2 &&
      engine.pccRegulation.mode !== 'PROVISIONAL_TERMINUS'
    ) {
      const crossoverIds = ['porte-de-choisy', 'mairie-de-vitry', 'rouget-de-lisle', 'les-saules'];
      const candidate = engine.stations.find(
        (st) =>
          crossoverIds.includes(st.id) &&
          st.s - engine.tram.s >= 340 &&
          st.order <= engine.stations.length - 3
      );
      if (candidate) {
        engine.pccProvisionalRolled = true;
        engine.playerShortTurnStationId = candidate.id;
        const pccOrder = `PCC Régulation ${engine.lineId} : Retard important (+${Math.round(currentDelaySec / 60)} min) — seule votre rame est limitée en terminus provisoire à ${candidate.name}. Les autres rames poursuivent normalement.`;
        engine.pccMessage = {
          id: engine.bannerSeq++,
          text: pccOrder,
          expiresAt: engine.telemetry.simTimeSec + 11,
        };
        if (engine.tram.controlMode === 'DRIVING') {
          audioEngine.playRadioChirp(true);
        }
        engine.pushToast(pccOrder, 'CRITICAL');
        engine.logPccDecision(
          'PROVISIONAL',
          `TP individuel · Rame Joueur → ${candidate.name}`,
          `Retard +${Math.round(currentDelaySec / 60)} min : rame limitée (${activeIndividualTpCount + 1}/2 TP actifs) ; le reste de la ligne continue.`
        );
        engine.triggerAnnouncement(
          `Mesdames et messieurs, en raison de la régulation du trafic, cette rame aura exceptionnellement pour terminus ${candidate.name}. Les rames suivantes poursuivent jusqu’au terminus habituel.`,
          'ALERT'
        );
        engine.sielCache.clear();
      }
    } else if (
      !engine.pccSecondAnnounceDone &&
      currentDelaySec >= 145 &&
      engine.pccRegulation.disruptionAnnouncedCount === 1
    ) {
      engine.pccSecondAnnounceDone = true;
      engine.triggerAnnouncement(
        'Nous vous rappelons que le trafic reste très perturbé sur l’ensemble de la ligne. Merci de faciliter la montée et la descente aux portes.',
        'ALERT'
      );
    }
  }

export function checkTerminusSaturationReliefImpl(engine: TramSimulationEngine, now: number) {
    if (engine.isSingleTrack) return;
    const hwSec = engine.getEffectiveHeadwayPhysicalSec();
    const termS = engine.getLineTerminusS();
    const cabPos = engine.getCabWorldPositions();

    // 1. Terminus Origine (s ≈ 0, départs Voie 1)
    if (now >= engine.track1EarlyReliefCooldownUntil) {
      let leadAiDep: AheadTram | null = null;
      let leadPlayerDep = false;
      let minDepDue = Infinity;

      for (let i = 0; i < engine.aheadTrams.length; i++) {
        const a = engine.aheadTrams[i];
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
        !engine.evacuatedEmptyRun &&
        engine.tram.activeCab === 'A' &&
        engine.tram.s <= 25 &&
        engine.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM' &&
        !engine.tram.departureAuthorized &&
        engine.tram.returnDepartureSimSec !== null &&
        engine.tram.returnDepartureSimSec > now + 3 &&
        engine.tram.returnDepartureSimSec < minDepDue
      ) {
        leadPlayerDep = true;
        leadAiDep = null;
      }

      if (leadAiDep || leadPlayerDep) {
        const tiroirBusy =
          !engine.isOriginTiroirClear() ||
          engine.isOriginThroatBusy();

        const arrPlatBusy =
          engine.oppositeTrams.some((o) => o.turnaroundPhase === 'AT_ARRIVAL_PLATFORM' && o.s <= 15) ||
          (engine.tram.activeCab === 'B' &&
            !engine.tram.onDepartureTrack &&
            engine.tram.s <= 15 &&
            engine.tram.s >= -55 &&
            (engine.tram.terminusPhase === 'NONE' || engine.tram.terminusPhase === 'AT_ARRIVAL_PLATFORM') &&
            engine.tram.speedKmh < 1.5);

        const waitingBehind =
          engine.oppositeTrams.some(
            (o) => (o.turnaroundPhase ?? 'NONE') === 'NONE' && o.s > 5 && o.s <= 420
          ) ||
          (engine.tram.activeCab === 'B' &&
            !engine.tram.onDepartureTrack &&
            cabPos.cabBS > 5 &&
            cabPos.cabBS <= 420);

        if (tiroirBusy && arrPlatBusy && waitingBehind) {
          if (leadAiDep) {
            leadAiDep.returnDepartureSimSec = now;
            leadAiDep.turnaroundTimer = 0;
            leadAiDep.delayedReason = 'Départ anticipé anti-saturation terminus';
          } else if (leadPlayerDep) {
            engine.tram.returnDepartureSimSec = now;
            engine.tram.departureCountdownSec = 0;
            engine.tram.departureAuthorized = true;
            const msg =
              `PCC Régulation ${engine.lineId} : Terminus saturé — départ immédiat autorisé pour libérer la file.`;
            engine.pccMessage = { id: engine.bannerSeq++, text: msg, expiresAt: now + 8 };
            engine.pushToast(msg, 'INFO');
            if (engine.tram.controlMode === 'DRIVING') {
              audioEngine.playRadioChirp(false);
              audioEngine.playSaeivDepartureBeep();
            }
          }

          // Règle 5 : Verrou anti-enchaînement pour la rame suivante
          const minNextSlot = now + hwSec;
          engine.track1EarlyReliefCooldownUntil =
            now + Math.max(150, Math.round(hwSec * 0.85));
          engine.nextTrack1SlotSimSec = Math.max(engine.nextTrack1SlotSimSec, minNextSlot);
          for (const a of engine.aheadTrams) {
            if (a !== leadAiDep && a.s <= 30 && a.turnaroundPhase && a.turnaroundPhase !== 'NONE') {
              a.returnDepartureSimSec = Math.max(a.returnDepartureSimSec ?? 0, minNextSlot);
            }
          }
          for (const o of engine.oppositeTrams) {
            if (o.s <= 10 && o.turnaroundPhase && o.turnaroundPhase !== 'NONE') {
              o.returnDepartureSimSec = Math.max(o.returnDepartureSimSec ?? 0, minNextSlot);
            }
          }
          if (!leadPlayerDep && engine.tram.activeCab === 'A' && engine.tram.s <= 35 && engine.tram.returnDepartureSimSec !== null) {
            engine.tram.returnDepartureSimSec = Math.max(engine.tram.returnDepartureSimSec, minNextSlot);
          }
          engine.logPccDecision(
            'EQUALIZE',
            `Anti-saturation · ${engine.stations[0]?.name ?? 'Origine'}`,
            'Quais et tiroir pleins avec rame en attente : départ tête avancé, rame suivante maintenue à la fréquence.'
          );
        }
      }
    }

    // 2. Terminus Aval (s ≈ termS, départs Voie 2)
    if (now >= engine.track2EarlyReliefCooldownUntil) {
      let leadAiDep: OppositeTram | null = null;
      let leadPlayerDep = false;
      let minDepDue = Infinity;

      for (let i = 0; i < engine.oppositeTrams.length; i++) {
        const o = engine.oppositeTrams[i];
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
        !engine.evacuatedEmptyRun &&
        (engine.tram.activeCab === 'B' || engine.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM') &&
        engine.tram.s >= termS - 65 &&
        engine.tram.s <= termS + 10 &&
        !engine.tram.departureAuthorized &&
        engine.tram.returnDepartureSimSec !== null &&
        engine.tram.returnDepartureSimSec > now + 3 &&
        engine.tram.returnDepartureSimSec < minDepDue
      ) {
        leadPlayerDep = true;
        leadAiDep = null;
      }

      if (leadAiDep || leadPlayerDep) {
        const tiroirBusy =
          !engine.isTerminusTiroirClear(termS) ||
          engine.isTerminusThroatBusy(termS);

        const arrPlatBusy =
          engine.aheadTrams.some(
            (a) => a.turnaroundPhase === 'AT_ARRIVAL_PLATFORM' && a.s >= termS - 20
          ) ||
          (engine.tram.activeCab === 'A' &&
            !engine.tram.onDepartureTrack &&
            engine.tram.s >= termS - 20 &&
            engine.tram.s <= termS + 15 &&
            (engine.tram.terminusPhase === 'NONE' || engine.tram.terminusPhase === 'AT_ARRIVAL_PLATFORM') &&
            engine.tram.speedKmh < 1.5);

        const waitingBehind =
          engine.aheadTrams.some(
            (a) => (a.turnaroundPhase ?? 'NONE') === 'NONE' && a.s >= termS - 420 && a.s < termS - 18
          ) ||
          (engine.tram.activeCab === 'A' &&
            !engine.tram.onDepartureTrack &&
            cabPos.cabAS >= termS - 420 &&
            cabPos.cabAS < termS - 18);

        if (tiroirBusy && arrPlatBusy && waitingBehind) {
          if (leadAiDep) {
            leadAiDep.returnDepartureSimSec = now;
            leadAiDep.turnaroundTimer = 0;
            leadAiDep.delayedReason = 'Départ anticipé anti-saturation terminus';
          } else if (leadPlayerDep) {
            engine.tram.returnDepartureSimSec = now;
            engine.tram.departureCountdownSec = 0;
            engine.tram.departureAuthorized = true;
            engine.initReturnSchedule(now);
            const msg =
              `PCC Régulation ${engine.lineId} : Terminus saturé — départ immédiat autorisé pour libérer la file.`;
            engine.pccMessage = { id: engine.bannerSeq++, text: msg, expiresAt: now + 8 };
            engine.pushToast(msg, 'INFO');
            if (engine.tram.controlMode === 'DRIVING') {
              audioEngine.playRadioChirp(false);
              audioEngine.playSaeivDepartureBeep();
            }
          }

          // Règle 5 : Verrou anti-enchaînement pour la rame suivante
          const minNextSlot = now + hwSec;
          engine.track2EarlyReliefCooldownUntil =
            now + Math.max(150, Math.round(hwSec * 0.85));
          engine.nextTrack2SlotSimSec = Math.max(engine.nextTrack2SlotSimSec, minNextSlot);
          for (const o of engine.oppositeTrams) {
            if (o !== leadAiDep && o.s >= termS - 65 && o.turnaroundPhase && o.turnaroundPhase !== 'NONE') {
              o.returnDepartureSimSec = Math.max(o.returnDepartureSimSec ?? 0, minNextSlot);
            }
          }
          for (const a of engine.aheadTrams) {
            if (a.s >= termS - 25 && a.turnaroundPhase && a.turnaroundPhase !== 'NONE') {
              a.returnDepartureSimSec = Math.max(a.returnDepartureSimSec ?? 0, minNextSlot);
            }
          }
          if (
            !leadPlayerDep &&
            engine.tram.s >= termS - 65 &&
            engine.tram.returnDepartureSimSec !== null
          ) {
            engine.tram.returnDepartureSimSec = Math.max(engine.tram.returnDepartureSimSec, minNextSlot);
          }
          engine.logPccDecision(
            'EQUALIZE',
            `Anti-saturation · ${engine.getLineTerminusStation().name}`,
            'Quais et tiroir pleins avec rame en attente : départ tête avancé, rame suivante maintenue à la fréquence.'
          );
        }
      }
    }
  }

export function equalizeHeadwaysWithPccImpl(engine: TramSimulationEngine) {
    if (engine.isSingleTrack) return;
    const now = engine.telemetry.simTimeSec;
    const hwSec = engine.getEffectiveHeadwayPhysicalSec();
    const activeTermS = engine.getLineTerminusS();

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
          engine.logPccDecision(
            'EQUALIZE',
            `Lissage départ · ${termLabel}`,
            `Départ recalé à ${engine.formatClockHhMm(snapped)} pour résorber un trou aval.`
          );
        }
      }
    };

    // 1a. Terminus Origine (s = 0, départs Voie 1)
    const originQueue: SlotItem[] = [];
    for (const a of engine.aheadTrams) {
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
            engine.nextTrack1SlotSimSec = Math.max(engine.nextTrack1SlotSimSec, newDep + hwSec);
          },
        });
      }
    }
    for (const o of engine.oppositeTrams) {
      const p = o.turnaroundPhase ?? 'NONE';
      if (o.retiringToOrlyDepot || p === 'TO_DEPOT') continue;
      if (p === 'AT_ARRIVAL_PLATFORM' || p === 'SHUNT_TO_TIROIR' || p === 'IN_TIROIR') {
        const estReady =
          now + (p === 'IN_TIROIR' ? (o.turnaroundTimer ?? 15) + 22 : o.useDiagonalTurnout ? 20 : 52);
        originQueue.push({
          depSec: o.returnDepartureSimSec ?? Math.max(estReady, engine.lastTrack1DepartSimSec + hwSec),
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
      !engine.evacuatedEmptyRun &&
      engine.tram.activeCab === 'A' &&
      engine.tram.s <= 45 &&
      !engine.tram.departureAuthorized &&
      engine.tram.returnDepartureSimSec !== null
    ) {
      const pDep = engine.tram.returnDepartureSimSec;
      originQueue.push({
        depSec: pDep,
        adjustable: engine.tram.speedKmh < 1.5 && pDep - now > 15,
        apply: (newDep) => {
          engine.tram.returnDepartureSimSec = newDep;
          engine.tram.departureCountdownSec = Math.max(0, Math.round(newDep - now));
          engine.nextTrack1SlotSimSec = Math.max(engine.nextTrack1SlotSimSec, newDep + hwSec);
          const msg = `PCC Régulation ${engine.lineId} : Trou important en approche — votre départ est régulé à ${engine.formatClockHhMm(newDep)} pour lisser la fréquence.`;
          engine.pccMessage = { id: engine.bannerSeq++, text: msg, expiresAt: now + 9 };
          engine.pushToast(msg, 'INFO');
          if (engine.tram.controlMode === 'DRIVING') {
            audioEngine.playRadioChirp(false);
          }
        },
      });
    }
    equalizeTerminusQueue(originQueue, engine.lastTrack1DepartSimSec, engine.stations[0]?.name ?? 'Origine');

    // 1b. Terminus Aval (s = activeTermS, départs Voie 2)
    const termQueue: SlotItem[] = [];
    for (const o of engine.oppositeTrams) {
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
            engine.nextTrack2SlotSimSec = Math.max(engine.nextTrack2SlotSimSec, newDep + hwSec);
          },
        });
      }
    }
    for (const a of engine.aheadTrams) {
      const p = a.turnaroundPhase ?? 'NONE';
      if (a.retiringToOrlyDepot || p === 'TO_DEPOT') continue;
      if (p === 'AT_ARRIVAL_PLATFORM' || p === 'SHUNT_TO_TIROIR' || p === 'IN_TIROIR') {
        const estReady =
          now + (p === 'IN_TIROIR' ? (a.turnaroundTimer ?? 15) + 22 : a.useDiagonalTurnout ? 20 : 52);
        termQueue.push({
          depSec: a.returnDepartureSimSec ?? Math.max(estReady, engine.lastTrack2DepartSimSec + hwSec),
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
      !engine.evacuatedEmptyRun &&
      (engine.tram.activeCab === 'B' || engine.tram.terminusPhase === 'SHUNT_TO_DEPARTURE' || engine.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM') &&
      engine.tram.s >= activeTermS - 65 &&
      !engine.tram.departureAuthorized &&
      engine.tram.returnDepartureSimSec !== null
    ) {
      const pDep = engine.tram.returnDepartureSimSec;
      termQueue.push({
        depSec: pDep,
        adjustable: engine.tram.speedKmh < 1.5 && pDep - now > 15,
        apply: (newDep) => {
          engine.tram.returnDepartureSimSec = newDep;
          engine.tram.departureCountdownSec = Math.max(0, Math.round(newDep - now));
          engine.initReturnSchedule(newDep);
          engine.nextTrack2SlotSimSec = Math.max(engine.nextTrack2SlotSimSec, newDep + hwSec);
          const msg = `PCC Régulation ${engine.lineId} : Rame suivante très retardée — votre départ est lissé à ${engine.formatClockHhMm(newDep)} pour maintenir la fréquence.`;
          engine.pccMessage = { id: engine.bannerSeq++, text: msg, expiresAt: now + 9 };
          engine.pushToast(msg, 'INFO');
          if (engine.tram.controlMode === 'DRIVING') {
            audioEngine.playRadioChirp(false);
          }
        },
      });
    }
    equalizeTerminusQueue(termQueue, engine.lastTrack2DepartSimSec, engine.getLineTerminusStation().name);

    // 2. Régulation en ligne : si une rame arrêtée en station est collée à la précédente mais suivie d'un trou,
    // le PCC la retient le temps nécessaire pour recouper l'écart à parts égales.
    for (let i = 0; i < engine.aheadTrams.length; i++) {
      const a = engine.aheadTrams[i];
      if ((a.turnaroundPhase ?? 'NONE') !== 'NONE' || a.doorState === 'CLOSED' || (a.delayTimer ?? 0) > 0) {
        continue;
      }
      if (!a.lastServedStationId || a.lastPccHoldStationId === a.lastServedStationId) continue;

      let leaderS = activeTermS;
      let followerS = 0;
      for (const other of engine.aheadTrams) {
        if (other.id === a.id || (other.turnaroundPhase ?? 'NONE') !== 'NONE') continue;
        if (other.s > a.s && other.s < leaderS) leaderS = other.s;
        if (other.s < a.s && other.s > followerS) followerS = other.s;
      }
      const gapFrontSec = Math.max(0, getScheduledTimeAtPosition(engine.stations, leaderS) - getScheduledTimeAtPosition(engine.stations, a.s));
      const gapBackSec = Math.max(0, getScheduledTimeAtPosition(engine.stations, a.s) - getScheduledTimeAtPosition(engine.stations, followerS));
      if (gapFrontSec < hwSec * 0.52 && gapBackSec > Math.max(hwSec * 1.55, gapFrontSec * 2.4)) {
        const addHoldSec = Math.round(Math.max(25, Math.min(180, hwSec * 0.75, (gapBackSec - gapFrontSec) * 0.38)));
        a.lastPccHoldStationId = a.lastServedStationId;
        a.dwellTimer += addHoldSec;
        a.plannedHoldSec = (a.plannedHoldSec ?? 0) + addHoldSec;
        a.delayedReason = 'Régulation SAEIV : rééquilibrage fréquence';
      }
    }

    for (let i = 0; i < engine.oppositeTrams.length; i++) {
      const o = engine.oppositeTrams[i];
      if ((o.turnaroundPhase ?? 'NONE') !== 'NONE' || o.doorState === 'CLOSED' || (o.delayTimer ?? 0) > 0) {
        continue;
      }
      if (!o.lastServedStationId || o.lastPccHoldStationId === o.lastServedStationId) continue;

      let leaderS = 0;
      let followerS = activeTermS;
      for (const other of engine.oppositeTrams) {
        if (other.id === o.id || (other.turnaroundPhase ?? 'NONE') !== 'NONE') continue;
        if (other.s < o.s && other.s > leaderS) leaderS = other.s;
        if (other.s > o.s && other.s < followerS) followerS = other.s;
      }
      const oElapsed = engine.getOppScheduleElapsedAt(o.s);
      const gapFrontSec = Math.max(0, oElapsed - engine.getOppScheduleElapsedAt(leaderS));
      const gapBackSec = Math.max(0, engine.getOppScheduleElapsedAt(followerS) - oElapsed);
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
      engine.pccMidlineHoldCooldown <= 0 &&
      !engine.pccRegulation.holdUntilNotice &&
      (engine.tram.controlMode === 'DRIVING' || engine.sandbox.aiPlayerTramAutopilot) &&
      engine.tram.terminusPhase === 'NONE' &&
      engine.tram.speedKmh < 1.5 &&
      engine.telemetry.elapsedRunSec > 120
    ) {
      const atPlat = engine.findPlatformAtTram();
      if (atPlat && atPlat.order > 1 && atPlat.order < engine.stations.length - 1) {
        const hwCheckMin = hwSec;
        let gapFrontSec = 9999;
        let gapBackSec = 0;
        if (engine.tram.activeCab === 'A') {
          let leaderS = activeTermS;
          let followerS = 0;
          for (const a of engine.aheadTrams) {
            if ((a.turnaroundPhase ?? 'NONE') !== 'NONE') continue;
            if (a.s > engine.tram.s && a.s < leaderS) leaderS = a.s;
            if (a.s < engine.tram.s && a.s > followerS) followerS = a.s;
          }
          gapFrontSec = Math.max(0, getScheduledTimeAtPosition(engine.stations, leaderS) - getScheduledTimeAtPosition(engine.stations, engine.tram.s));
          gapBackSec = Math.max(0, getScheduledTimeAtPosition(engine.stations, engine.tram.s) - getScheduledTimeAtPosition(engine.stations, followerS));
        } else {
          let leaderS = 0;
          let followerS = activeTermS;
          for (const o of engine.oppositeTrams) {
            if ((o.turnaroundPhase ?? 'NONE') !== 'NONE') continue;
            if (o.s < engine.tram.s && o.s > leaderS) leaderS = o.s;
            if (o.s > engine.tram.s && o.s < followerS) followerS = o.s;
          }
          const curEl = engine.getOppScheduleElapsedAt(engine.tram.s);
          gapFrontSec = Math.max(0, curEl - engine.getOppScheduleElapsedAt(leaderS));
          gapBackSec = Math.max(0, engine.getOppScheduleElapsedAt(followerS) - curEl);
        }
        if (gapFrontSec < hwCheckMin * 0.5 && gapBackSec > Math.max(hwCheckMin * 1.65, gapFrontSec * 2.5)) {
          const holdSec = Math.round(Math.max(28, Math.min(95, (gapBackSec - gapFrontSec) * 0.34)));
          engine.pccMidlineHoldCooldown = 210;
          engine.pccRegulation.holdUntilNotice = true;
          engine.pccRegulation.holdReason = `Régulation PCC : trou d’intervalle en amont à ${atPlat.name}`;
          engine.pccRegulation.holdRemainingSec = holdSec;
          const holdMsg = `PCC Régulation ${engine.lineId} (${atPlat.name}) : Patientez ${holdSec} s à quai pour résorber le trou de desserte en amont.`;
          engine.pccMessage = { id: engine.bannerSeq++, text: holdMsg, expiresAt: now + 9 };
          engine.pushToast(holdMsg, 'INFO');
          if (engine.tram.controlMode === 'DRIVING') {
            audioEngine.playRadioChirp(false);
          }
          engine.logPccDecision(
            'HOLD',
            `Retenue régulation · ${atPlat.name}`,
            `Maintien à quai ${holdSec} s pour équilibrer les intervalles.`
          );
        }
      }
    }

    // 2b. Régulation automatique de l'allure (Rattraper si très en retard, 30 km/h si avance/rattrapage d'un bouchon, retour à Normal dès retour dans les temps)
    if (engine.pccAutoRegulationEnabled) {
      const applyAiPace = (
        tram: AheadTram | OppositeTram,
        tramLabel: string,
        mode: 'CATCHUP' | 'SLOW' | 'NORMAL',
        reasonLog: string
      ) => {
        tram.paceMode = mode;
        engine.paceAssignedAtSec.set(tram.id, now);
        if (mode === 'CATCHUP') {
          engine.pccFastTramIds.add(tram.id);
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
          engine.logPccDecision('EQUALIZE', `Rattrapage auto · ${tramLabel}`, reasonLog);
        } else if (mode === 'SLOW') {
          engine.pccFastTramIds.delete(tram.id);
          tram.aiCautionSpeedKmh = 30;
          tram.aiCautionTimer = 180;
          tram.recoveryRegulationMode = 'RECOVER_SLOW';
          tram.recoveryHoldStopsLeft = 2;
          engine.logPccDecision('EQUALIZE', `Marche 30 km/h · ${tramLabel}`, reasonLog);
        } else {
          engine.pccFastTramIds.delete(tram.id);
          if (tram.aiCautionSpeedKmh === 30) {
            tram.aiCautionSpeedKmh = null;
            tram.aiCautionTimer = 0;
          }
          tram.recoveryRegulationMode = 'NONE';
          tram.recoveryHoldStopsLeft = 0;
          engine.logPccDecision('RECOVERY', `Allure normale · ${tramLabel}`, reasonLog);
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
        if (tooEarlyOrBunched && (id !== 'PLAYER' || engine.telemetry.elapsedRunSec >= 60)) {
          return 'SLOW';
        }
        return null;
      };

      for (const a of engine.aheadTrams) {
        if ((a.turnaroundPhase ?? 'NONE') !== 'NONE') continue;
        const curPace = a.paceMode ?? (engine.pccFastTramIds.has(a.id) ? 'CATCHUP' : 'NORMAL');
        const sinceAssigned = now - (engine.paceAssignedAtSec.get(a.id) ?? -999);
        const { gapFrontSec, gapFrontM, gapBackSec, leaderDelaySec } =
          engine.computeHeadwayNeighbors(1, a.id, a.s);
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

      for (const o of engine.oppositeTrams) {
        if ((o.turnaroundPhase ?? 'NONE') !== 'NONE') continue;
        const curPace = o.paceMode ?? (engine.pccFastTramIds.has(o.id) ? 'CATCHUP' : 'NORMAL');
        const sinceAssigned = now - (engine.paceAssignedAtSec.get(o.id) ?? -999);
        const { gapFrontSec, gapFrontM, gapBackSec, leaderDelaySec } =
          engine.computeHeadwayNeighbors(2, o.id, o.s);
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
        !engine.evacuatedEmptyRun &&
        engine.pendingPlayerPaceMode === null &&
        (engine.tram.terminusPhase === 'NONE' || engine.tram.terminusPhase === 'RETURN_READY')
      ) {
        const pTrack: 1 | 2 = engine.tram.activeCab === 'B' ? 2 : 1;
        const { gapFrontSec, gapFrontM, gapBackSec, leaderDelaySec } =
          engine.computeHeadwayNeighbors(pTrack, 'PLAYER', engine.tram.s);
        const pDelay = engine.computeCurrentDelaySeconds();
        const sinceP = now - engine.playerPaceSetAtSimSec;
        const nextPlayerPace = evaluatePace(
          'PLAYER',
          engine.playerPaceMode,
          sinceP,
          pDelay,
          gapFrontSec,
          gapFrontM,
          gapBackSec,
          leaderDelaySec
        );
        if (nextPlayerPace) {
          engine.scheduleOrApplyPlayerPace(nextPlayerPace, 'AUTO', pDelay);
        }
      }
    }

    // 3. Réduction de fréquence / sur-dotation : envoi au dépôt d'Orly UNIQUEMENT sans créer de trou au départ d'Orly vers Place d'Italie
    const activeFleet =
      1 +
      engine.aheadTrams.filter((a) => !a.retiringToOrlyDepot && (a.turnaroundPhase ?? 'NONE') !== 'TO_DEPOT').length +
      engine.oppositeTrams.filter((o) => !o.retiringToOrlyDepot && (o.turnaroundPhase ?? 'NONE') !== 'TO_DEPOT').length;
    const targetFleet = engine.getTargetTotalFleetCount();
    const orlyS = engine.routeLengthM;
    const sinceOrlyDep =
      engine.direction === 'SOUTHBOUND'
        ? now - engine.lastTrack2DepartSimSec
        : now - engine.lastTrack1DepartSimSec;
    const orlyToPdiTrams =
      engine.direction === 'SOUTHBOUND'
        ? engine.oppositeTrams.filter((o) => !o.retiringToOrlyDepot && (o.turnaroundPhase ?? 'NONE') !== 'TO_DEPOT')
        : engine.aheadTrams.filter((a) => !a.retiringToOrlyDepot && (a.turnaroundPhase ?? 'NONE') !== 'TO_DEPOT');
    const orlyDirCount =
      orlyToPdiTrams.length +
      ((engine.direction === 'SOUTHBOUND' ? engine.tram.activeCab === 'B' : engine.tram.activeCab === 'A') &&
      !engine.playerRoutedToOrlyDepot &&
      engine.tram.terminusPhase !== 'TO_DEPOT'
        ? 1
        : 0);
    const hasReadyNotDepartedAtOrly =
      engine.direction === 'SOUTHBOUND'
        ? engine.oppositeTrams.some(
            (o) =>
              !o.retiringToOrlyDepot &&
              (o.turnaroundPhase === 'AT_DEPARTURE_PLATFORM' ||
                o.turnaroundPhase === 'SHUNT_TO_DEPARTURE' ||
                o.turnaroundPhase === 'IN_TIROIR' ||
                o.turnaroundPhase === 'FROM_DEPOT' ||
                o.s >= orlyS - 65)
          ) ||
          engine.aheadTrams.some(
            (a) => !a.retiringToOrlyDepot && a.turnaroundPhase !== 'TO_DEPOT' && a.s >= orlyS - 550
          ) ||
          (!engine.evacuatedEmptyRun && !engine.playerRoutedToOrlyDepot && engine.tram.s >= orlyS - 650)
        : engine.aheadTrams.some(
            (a) =>
              !a.retiringToOrlyDepot &&
              (a.turnaroundPhase === 'AT_DEPARTURE_PLATFORM' ||
                a.turnaroundPhase === 'SHUNT_TO_DEPARTURE' ||
                a.turnaroundPhase === 'IN_TIROIR' ||
                a.turnaroundPhase === 'FROM_DEPOT' ||
                a.s <= 65)
          ) ||
          engine.oppositeTrams.some(
            (o) => !o.retiringToOrlyDepot && o.turnaroundPhase !== 'TO_DEPOT' && o.s <= 550
          ) ||
          (!engine.evacuatedEmptyRun && !engine.playerRoutedToOrlyDepot && engine.tram.s <= 650);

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
      engine.pccRegulation.mode !== 'NORMAL' ||
      Boolean(engine.lineDisruption?.active && !engine.lineDisruption?.isRecovery) ||
      engine.aheadTrams.some((a) => (a.scheduleDelaySec ?? 0) > 90 || a.delayTimer > 8) ||
      engine.oppositeTrams.some((o) => (o.scheduleDelaySec ?? 0) > 90 || (o.delayTimer ?? 0) > 8) ||
      engine.computeCurrentDelaySeconds() > 90;

    const isEndOfServiceWindow = engine.getCurrentServiceMinuteContinuous() >= 1500;
    if (!isEndOfServiceWindow && (hasLineGapOrDelay || activeFleet <= targetFleet || orlyNeedsTrams)) {
      // Annuler toute rentrée au dépôt non encore engagée si la ligne ou Orly a besoin de rames (hors fin de service)
      for (const a of engine.aheadTrams) {
        if (
          a.retiringToOrlyDepot &&
          (a.turnaroundPhase ?? 'NONE') !== 'IN_TIROIR' &&
          (a.turnaroundPhase ?? 'NONE') !== 'TO_DEPOT'
        ) {
          a.retiringToOrlyDepot = false;
          a.destinationLabel = engine.getCanonicalForwardDest();
        }
      }
      for (const o of engine.oppositeTrams) {
        if (
          o.retiringToOrlyDepot &&
          (o.turnaroundPhase ?? 'NONE') !== 'IN_TIROIR' &&
          (o.turnaroundPhase ?? 'NONE') !== 'TO_DEPOT'
        ) {
          o.retiringToOrlyDepot = false;
          o.destinationLabel = engine.getCanonicalReverseDest();
        }
      }
    } else if (
      engine.pccRegulation.provisionalTerminusS === null &&
      activeFleet >= targetFleet + 2 &&
      sinceOrlyDep < hwSec * 0.60 &&
      orlyDirCount >= Math.floor(targetFleet * 0.5) &&
      maxOrlyDirGapSec <= hwSec * 1.25
    ) {
      let excess = Math.min(1, activeFleet - (targetFleet + 1));
      if (engine.direction === 'SOUTHBOUND') {
        const candidates = engine.aheadTrams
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
            engine.oppositeTrams.some(
              (o) =>
                !o.retiringToOrlyDepot &&
                (o.turnaroundPhase === 'AT_DEPARTURE_PLATFORM' ||
                  o.turnaroundPhase === 'SHUNT_TO_DEPARTURE' ||
                  o.turnaroundPhase === 'IN_TIROIR' ||
                  o.s >= orlyS - 65)
            ) ||
            engine.aheadTrams.some(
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
          engine.logPccDecision(
            'DEPOT',
            "Programme retrait dépôt d'Orly",
            `Rame excédentaire ${c.id} désignée pour rentrer au dépôt d'Orly (fréquence préservée).`
          );
        }
      } else {
        const candidates = engine.oppositeTrams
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
            engine.aheadTrams.some(
              (a) =>
                !a.retiringToOrlyDepot &&
                (a.turnaroundPhase === 'AT_DEPARTURE_PLATFORM' ||
                  a.turnaroundPhase === 'SHUNT_TO_DEPARTURE' ||
                  a.turnaroundPhase === 'IN_TIROIR' ||
                  a.s <= 65)
            ) ||
            engine.oppositeTrams.some(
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
          engine.logPccDecision(
            'DEPOT',
            "Programme retrait dépôt d'Orly",
            `Rame excédentaire ${c.id} désignée pour rentrer au dépôt d'Orly (fréquence préservée).`
          );
        }
      }
    }
  }

export function updateEndOfServicePolicyImpl(engine: TramSimulationEngine) {
    const svcMin = engine.getCurrentServiceMinuteContinuous();
    if (svcMin < 1500) return;

    if (!engine.endOfServiceAnnounced) {
      engine.endOfServiceAnnounced = true;
      engine.logPccDecision(
        'DEPOT',
        engine.isSingleTrack
          ? 'Fin de service · Dernier train'
          : 'Fin de service · Rentrée dépôt Orly',
        engine.isSingleTrack
          ? 'Derniers circulations de fin de service en cours (fin vers 01h30).'
          : 'Derniers départs vers 01h00 : rentrée progressive des rames vers le dépôt d’Orly (fin vers 01h30).'
      );
      engine.pushToast(
        engine.isSingleTrack
          ? 'Fin de service (01h00–01h30) : derniers trains en circulation.'
          : 'Fin de service (01h00–01h30) : derniers départs en cours, rentrée progressive au dépôt d’Orly.',
        'INFO'
      );
      engine.sielCache.clear();
    }

    if (engine.isSingleTrack || engine.pccRegulation.provisionalTerminusS !== null) return;

    if (engine.direction === 'SOUTHBOUND') {
      const orlyS = engine.routeLengthM;
      for (const a of engine.aheadTrams) {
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
        for (const o of engine.oppositeTrams) {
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
        (engine.tram.activeCab === 'A' && engine.tram.s >= orlyS - 650) ||
        (svcMin >= 1515 && engine.tram.s >= orlyS - 65);
      if (playerShouldLockOrlySB) {
        const justLocked = !engine.playerLockedToOrlyDepot;
        engine.playerLockedToOrlyDepot = true;
        engine.playerRoutedToOrlyDepot = true;
        engine.tram.returnDepartureSimSec = null;
        engine.tram.departureCountdownSec = null;
        engine.tram.departureAuthorized = false;
        if (engine.tram.s >= orlyS - 65 && engine.tram.terminusPhase !== 'NONE') {
          engine.evacuatedEmptyRun = true;
        }
        if (
          svcMin >= 1515 &&
          engine.tram.s >= orlyS - 65 &&
          (engine.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM' ||
            engine.tram.terminusPhase === 'SHUNT_TO_DEPARTURE')
        ) {
          if (engine.tram.activeCab !== 'A') {
            engine.applyCabSwitchGeometryAndSchedule('A', engine.sandbox.aiPlayerTramAutopilot);
          }
          engine.tram.onDepartureTrack = false;
          engine.tram.tiroirBranch = 1;
          engine.tram.terminusPhase = 'TO_DEPOT';
          engine.tram.returnDepartureSimSec = null;
          engine.tram.departureCountdownSec = null;
          engine.tram.departureAuthorized = false;
          engine.evacuatedEmptyRun = true;
          engine.sielCache.clear();
          engine.pushToast(
            'Fin de service : retournement vers Porte de Choisy désactivé — rentrez au dépôt d’Orly.',
            'INFO'
          );
        } else if (justLocked) {
          engine.sielCache.clear();
          engine.logPccDecision(
            'DEPOT',
            'Verrouillage Dépôt Orly · Rame Joueur',
            'Fin de service : aiguillage d’Orly verrouillé vers le dépôt, retournement commercial désactivé.'
          );
          engine.pushToast(
            'Fin de service : arrivée verrouillée vers le dépôt d’Orly (retournement désactivé).',
            'INFO'
          );
        }
      }
    } else {
      for (const o of engine.oppositeTrams) {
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
        for (const a of engine.aheadTrams) {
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
        (engine.tram.activeCab === 'B' && engine.tram.s <= 650) ||
        (svcMin >= 1515 && engine.tram.s <= 65);
      if (playerShouldLockOrlyNB) {
        const justLocked = !engine.playerLockedToOrlyDepot;
        engine.playerLockedToOrlyDepot = true;
        engine.playerRoutedToOrlyDepot = true;
        engine.tram.returnDepartureSimSec = null;
        engine.tram.departureCountdownSec = null;
        engine.tram.departureAuthorized = false;
        if (engine.tram.s <= 65 && engine.tram.terminusPhase !== 'NONE' && engine.tram.terminusPhase !== 'RETURN_READY') {
          engine.evacuatedEmptyRun = true;
        }
        if (
          svcMin >= 1515 &&
          engine.tram.s <= 65 &&
          (engine.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM' ||
            engine.tram.terminusPhase === 'SHUNT_TO_DEPARTURE')
        ) {
          if (engine.tram.activeCab !== 'B') {
            engine.applyCabSwitchGeometryAndSchedule('B', engine.sandbox.aiPlayerTramAutopilot);
          }
          engine.tram.onDepartureTrack = false;
          engine.tram.tiroirBranch = 1;
          engine.tram.terminusPhase = 'TO_DEPOT';
          engine.tram.returnDepartureSimSec = null;
          engine.tram.departureCountdownSec = null;
          engine.tram.departureAuthorized = false;
          engine.evacuatedEmptyRun = true;
          engine.sielCache.clear();
          engine.pushToast(
            'Fin de service : retournement vers Porte de Choisy désactivé — rentrez au dépôt d’Orly.',
            'INFO'
          );
        } else if (justLocked) {
          engine.sielCache.clear();
          engine.logPccDecision(
            'DEPOT',
            'Verrouillage Dépôt Orly · Rame Joueur',
            'Fin de service : aiguillage d’Orly verrouillé vers le dépôt, retournement commercial désactivé.'
          );
          engine.pushToast(
            'Fin de service : arrivée verrouillée vers le dépôt d’Orly (retournement désactivé).',
            'INFO'
          );
        }
      }
    }
    engine.updateOrlyDepotSignal();
  }

export function dispatchOrlyDepotTramIfNeededImpl(engine: TramSimulationEngine) {
    if (
      engine.isSingleTrack ||
      engine.orlyDepotCooldownSec > 0 ||
      engine.pccRegulation.provisionalTerminusS !== null ||
      engine.hasOrlyDepotLeadBusy() ||
      engine.getCurrentServiceMinuteContinuous() >= 1500
    ) {
      return;
    }
    const activeFleet =
      1 +
      engine.aheadTrams.filter((a) => !a.retiringToOrlyDepot && (a.turnaroundPhase ?? 'NONE') !== 'TO_DEPOT').length +
      engine.oppositeTrams.filter((o) => !o.retiringToOrlyDepot && (o.turnaroundPhase ?? 'NONE') !== 'TO_DEPOT').length;
    const totalPhysicalFleet = engine.aheadTrams.length + engine.oppositeTrams.length;
    const maxPhysicalFleet = 28;
    if (totalPhysicalFleet >= maxPhysicalFleet) return;

    const targetFleet = engine.getTargetTotalFleetCount();
    const now = engine.telemetry.simTimeSec;
    const hwSec = engine.getEffectiveHeadwayPhysicalSec();
    const sinceOrlyDep =
      engine.direction === 'SOUTHBOUND'
        ? now - engine.lastTrack2DepartSimSec
        : now - engine.lastTrack1DepartSimSec;
    const orlyDirCount =
      (engine.direction === 'SOUTHBOUND'
        ? engine.oppositeTrams.filter((o) => !o.retiringToOrlyDepot && (o.turnaroundPhase ?? 'NONE') !== 'TO_DEPOT').length
        : engine.aheadTrams.filter((a) => !a.retiringToOrlyDepot && (a.turnaroundPhase ?? 'NONE') !== 'TO_DEPOT').length);

    const needsScaleUp = activeFleet < targetFleet || orlyDirCount < Math.ceil(targetFleet * 0.45);
    const hasMajorOrlyHole = sinceOrlyDep > Math.max(hwSec * 1.30, 220);
    if (!needsScaleUp && !hasMajorOrlyHole && engine.orlyDepotDispatchesUsed >= 6) {
      return;
    }

    const morningRamp = engine.isFirstMorningDepotStart() && activeFleet < targetFleet;
    const minHoleSec = morningRamp
      ? Math.max(45, hwSec * 0.72)
      : needsScaleUp
        ? Math.max(hwSec * 0.65, 110)
        : Math.max(hwSec * 0.95, 165);

    if (engine.direction === 'SOUTHBOUND') {
      const orlyS = engine.routeLengthM;
      // Ne compter que les rames encore présentes/en retournement à Orly ou en approche (<850 m), PAS celles déjà parties vers Place d'Italie
      const hasReadyOrArrivingAtOrly =
        engine.oppositeTrams.some(
          (o) =>
            !o.retiringToOrlyDepot &&
            o.turnaroundPhase !== 'TO_DEPOT' &&
            ((o.turnaroundPhase ?? 'NONE') !== 'NONE' || o.s >= orlyS - 65)
        ) ||
        engine.aheadTrams.some(
          (a) =>
            !a.retiringToOrlyDepot &&
            a.turnaroundPhase !== 'TO_DEPOT' &&
            a.s >= orlyS - (needsScaleUp ? 500 : 820)
        ) ||
        (engine.tram.s >= orlyS - 820 && !engine.evacuatedEmptyRun && !engine.playerRoutedToOrlyDepot);
      if (
        !hasReadyOrArrivingAtOrly &&
        sinceOrlyDep > minHoleSec
      ) {
        if (!needsScaleUp) engine.orlyDepotDispatchesUsed += 1;
        engine.orlyDepotCooldownSec = morningRamp ? 35 : needsScaleUp ? 55 : 135;
        const depSec = engine.computeOrlyDepotDepartureSlot('TRACK2_FROM_TERMINUS');
        const destLabel = engine.getCanonicalReverseDest();
        const newId = `opp-orly-${engine.aiSeq++}`;
        const spawnS = orlyS + 440;
        engine.oppositeTrams.push({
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
        const msg = `PCC Régulation T9 : Rame de réserve sortie du dépôt d’Orly via le tiroir 1 (départ ${engine.formatClockHhMm(depSec)}).`;
        engine.pccMessage = { id: engine.bannerSeq++, text: msg, expiresAt: now + 9 };
        engine.pushToast(msg, 'INFO');
        if (engine.tram.controlMode === 'DRIVING') {
          audioEngine.playRadioChirp(false);
        }
        engine.logPccDecision(
          'DEPOT',
          "Injection dépôt d'Orly",
          `Rame ${newId} engagée depuis le dépôt d'Orly vers le tiroir 1 puis quai départ Voie 2 (départ ${engine.formatClockHhMm(depSec)}).`
        );
      }
    } else {
      const hasReadyOrArrivingAtOrly =
        engine.aheadTrams.some(
          (a) =>
            !a.retiringToOrlyDepot &&
            a.turnaroundPhase !== 'TO_DEPOT' &&
            ((a.turnaroundPhase ?? 'NONE') !== 'NONE' || a.s <= 65)
        ) ||
        engine.oppositeTrams.some(
          (o) =>
            !o.retiringToOrlyDepot &&
            o.turnaroundPhase !== 'TO_DEPOT' &&
            o.s <= (needsScaleUp ? 500 : 820)
        ) ||
        (engine.tram.s <= 820 && !engine.evacuatedEmptyRun && !engine.playerRoutedToOrlyDepot);
      if (
        !hasReadyOrArrivingAtOrly &&
        sinceOrlyDep > minHoleSec
      ) {
        if (!needsScaleUp) engine.orlyDepotDispatchesUsed += 1;
        engine.orlyDepotCooldownSec = morningRamp ? 35 : needsScaleUp ? 55 : 135;
        const depSec = engine.computeOrlyDepotDepartureSlot('TRACK1_FROM_ORIGIN');
        const destLabel = engine.getCanonicalForwardDest();
        const newId = `ahead-orly-${engine.aiSeq++}`;
        const spawnS = -480;
        engine.aheadTrams.push({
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
        const msg = `PCC Régulation T9 : Rame de réserve sortie du dépôt d’Orly via le tiroir 1 (départ ${engine.formatClockHhMm(depSec)}).`;
        engine.pccMessage = { id: engine.bannerSeq++, text: msg, expiresAt: now + 9 };
        engine.pushToast(msg, 'INFO');
        if (engine.tram.controlMode === 'DRIVING') {
          audioEngine.playRadioChirp(false);
        }
        engine.logPccDecision(
          'DEPOT',
          "Injection dépôt d'Orly",
          `Rame ${newId} engagée depuis le dépôt d'Orly vers le tiroir 1 puis quai départ Voie 1 (départ ${engine.formatClockHhMm(depSec)}).`
        );
      }
    }
  }

export function assignRareAiProvisionalTerminusIfNeededImpl(engine: TramSimulationEngine) {
    if (
      engine.isSingleTrack ||
      engine.aiProvisionalCooldownSec > 0 ||
      engine.pccRegulation.provisionalTerminusS !== null ||
      engine.aheadTrams.length < 3
    ) {
      return;
    }
    const MAX_ACTIVE_SHORT_TURNS = 2;
    const activeShortTurns =
      (engine.playerShortTurnStationId ? 1 : 0) +
      engine.aheadTrams.filter((t) => t.provisionalShortTurnS != null).length +
      engine.oppositeTrams.filter((t) => t.provisionalShortTurnS != null).length;
    if (activeShortTurns >= MAX_ACTIVE_SHORT_TURNS) {
      return;
    }

    const now = engine.telemetry.simTimeSec;
    const hwSec = engine.getEffectiveHeadwayPhysicalSec();
    const delayThresh = Math.max(240, hwSec * 1.25);
    const crossoverIds = ['porte-de-choisy', 'mairie-de-vitry', 'rouget-de-lisle', 'les-saules'];

    // Sélectionner en priorité la rame LA PLUS EN RETARD (1 ou 2 max, le reste continue jusqu'au terminus)
    const delayedCandidates = engine.aheadTrams
      .filter((a) => (a.turnaroundPhase ?? 'NONE') === 'NONE' && a.provisionalShortTurnS == null)
      .map((a) => ({
        tram: a,
        delaySec: now + a.scheduleLeadSec - getScheduledTimeAtPosition(engine.stations, a.s) + a.delayTimer,
      }))
      .filter((entry) => entry.delaySec >= delayThresh)
      .sort((x, y) => y.delaySec - x.delaySec);

    for (const { tram: a, delaySec: d } of delayedCandidates) {
      const candidate = engine.stations.find(
        (st) =>
          crossoverIds.includes(st.id) &&
          st.s - a.s >= 340 &&
          st.s - a.s <= 980
      );
      if (!candidate) continue;

      // Éviter d'affecter deux rames consécutives au même TP si une autre est déjà retournée là
      const sameTpAlreadyUsed = engine.aheadTrams.some(
        (other) => other.id !== a.id && other.shortTurnStationId === candidate.id
      );
      if (sameTpAlreadyUsed) continue;

      // Vérifie un trou marqué dans le sens opposé en aval de cette station
      const oppGapSec = engine.oppositeTrams
        .filter((o) => (o.turnaroundPhase ?? 'NONE') === 'NONE' && o.s >= candidate.s - 45)
        .reduce((minSec, o) => {
          const dt = engine.getOppScheduleElapsedAt(o.s) - engine.getOppScheduleElapsedAt(candidate.s - 45);
          return Math.min(minSec, Math.max(0, dt));
        }, 9999);
      if (oppGapSec >= Math.max(hwSec * 1.55, 400) && engine.isTrack2TerminusDepartureClear(candidate.s, a.id)) {
        engine.aiProvisionalCooldownSec = 360;
        a.provisionalShortTurnS = candidate.s;
        a.shortTurnStationId = candidate.id;
        a.shortTurnStationName = candidate.name;
        a.turnoutTargetS = candidate.s;
        a.useDiagonalTurnout = true;
        a.destinationLabel = `Terminus prov. ${engine.getCanonicalStationDest(candidate)}`;
        engine.logPccDecision(
          'PROVISIONAL',
          `TP sélectif IA · ${candidate.name}`,
          `Rame ${a.id} (+${Math.round(d / 60)} min) limitée seule (${activeShortTurns + 1}/${MAX_ACTIVE_SHORT_TURNS}) pour combler un trou de ${Math.round(oppGapSec / 60)} min Voie 2 ; les autres rames poursuivent.`
        );
        break;
      }
    }
  }

export function togglePccAutoRegulationImpl(engine: TramSimulationEngine, enabled?: boolean) {
    engine.pccAutoRegulationEnabled = enabled !== undefined ? enabled : !engine.pccAutoRegulationEnabled;
    engine.logPccDecision(
      'MANUAL',
      engine.pccAutoRegulationEnabled ? 'Régulation auto PCC activée' : 'Régulation auto PCC suspendue',
      engine.pccAutoRegulationEnabled
        ? 'Lissage dynamique et reprise automatique réactivés.'
        : 'Pilotage manuel exclusif depuis le pupitre PCC.'
    );
    engine.pushToast(
      engine.pccAutoRegulationEnabled
        ? 'Régulation automatique PCC réactivée.'
        : 'Régulation automatique PCC mise en pause.',
      'INFO'
    );
  }

export function logPccDecisionImpl(engine: TramSimulationEngine, category: PccDecisionCategory, title: string, detail: string) {
    const now = engine.telemetry.simTimeSec;
    const prev = engine.pccDecisionLog[0];
    if (
      prev &&
      prev.category === category &&
      prev.title === title &&
      prev.detail === detail &&
      Math.abs(now - prev.simTimeSec) < 12
    ) {
      return;
    }
    engine.pccDecisionLog.unshift({
      id: engine.pccDecisionSeq++,
      simTimeSec: now,
      clockLabel: engine.formatClockHhMm(now),
      category,
      title,
      detail,
    });
    if (engine.pccDecisionLog.length > 60) {
      engine.pccDecisionLog.length = 60;
    }
  }

export function pccManualDispatchOrlyImpl(engine: TramSimulationEngine) {
    const totalFleet = engine.aheadTrams.length + engine.oppositeTrams.length;
    if (totalFleet >= 34) {
      engine.pushToast('Parc en ligne complet (34 rames) — injection Orly différée.', 'WARNING');
      return;
    }
    if (engine.hasOrlyDepotLeadBusy()) {
      engine.pushToast("Voie de sortie du dépôt d'Orly déjà engagée — patientez avant la prochaine injection.", 'WARNING');
      return;
    }
    if (engine.direction === 'SOUTHBOUND') {
      const orlyS = engine.routeLengthM;
      const depSec = engine.computeOrlyDepotDepartureSlot('TRACK2_FROM_TERMINUS');
      const destLabel = engine.getCanonicalReverseDest();
      const newId = `opp-orly-depot-${engine.aiSeq++}`;
      // Apparition physique au faisceau du dépôt d'Orly (s = orlyS + 440)
      const spawnS = orlyS + 440;
      const initX = evaluateOrlyDepotBranchX(spawnS, orlyS, 'SOUTHBOUND');
      const tailX = evaluateOrlyDepotBranchX(spawnS + TRAM_LENGTH_M, orlyS, 'SOUTHBOUND');
      engine.oppositeTrams.push({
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
      engine.logPccDecision(
        'MANUAL',
        "Commande PCC : Sortie dépôt d'Orly",
        `Rame ${newId} engagée depuis le dépôt vers le tiroir 1 puis le quai départ (départ prévu SAEIV : ${engine.formatClockHhMm(depSec)}).`
      );
      engine.pushToast(
        `Rame ${newId} en sortie du dépôt d’Orly via le tiroir 1 · Départ quai à ${engine.formatClockHhMm(depSec)}.`,
        'INFO'
      );
    } else {
      const depSec = engine.computeOrlyDepotDepartureSlot('TRACK1_FROM_ORIGIN');
      const destLabel = engine.getCanonicalForwardDest();
      const newId = `ahead-orly-depot-${engine.aiSeq++}`;
      // En NORTHBOUND, le dépôt d'Orly est au raccordement origine (s = -480)
      const spawnS = -480;
      const initX = evaluateOrlyDepotBranchX(spawnS, 0, 'NORTHBOUND');
      const tailX = evaluateOrlyDepotBranchX(spawnS - TRAM_LENGTH_M, 0, 'NORTHBOUND');
      engine.aheadTrams.push({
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
      engine.logPccDecision(
        'MANUAL',
        "Commande PCC : Sortie dépôt d'Orly",
        `Rame ${newId} engagée depuis le dépôt vers le tiroir 1 puis le quai départ (départ prévu SAEIV : ${engine.formatClockHhMm(depSec)}).`
      );
      engine.pushToast(
        `Rame ${newId} en sortie du dépôt d’Orly via le tiroir 1 · Départ quai à ${engine.formatClockHhMm(depSec)}.`,
        'INFO'
      );
    }
    audioEngine.playRadioChirp(false);
  }

export function pccManualSetProvisionalTerminusImpl(engine: TramSimulationEngine, stationId: string | null) {
    if (!stationId) {
      if (engine.pccRegulation.provisionalTerminusId === null) return;
      const finalSt = engine.stations[engine.stations.length - 1];
      const finalPlatStartS = finalSt.s - 46;
      engine.pccRegulation = {
        ...engine.pccRegulation,
        mode: engine.lineDisruption?.active && !engine.lineDisruption.isRecovery ? 'DISRUPTED_ANNOUNCED' : 'NORMAL',
        reason: null,
        provisionalTerminusId: null,
        provisionalTerminusName: null,
        provisionalTerminusS: null,
      };
      engine.pccProvisionalRolled = false;
      engine.telemetry.totalStations = engine.stations.length;
      engine.terminusSwitch = {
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
      const fullDest = engine.getCanonicalForwardDest();
      const revDest = engine.getCanonicalReverseDest();
      for (const a of engine.aheadTrams) {
        a.inInterruptedZone = false;
        if (a.delayedReason === 'Zone interrompue · Sans voyageurs') {
          a.delayedReason = null;
        }
        if ((a.turnaroundPhase ?? 'NONE') === 'NONE') {
          a.destinationLabel = a.retiringToOrlyDepot ? 'Orly · Rentrée Dépôt' : fullDest;
        }
      }
      for (const o of engine.oppositeTrams) {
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
      engine.sielCache.clear();
      if (engine.activeIncident?.startsWith('Régulation PCC : Terminus provisoire')) {
        engine.activeIncident = null;
      }
      engine.logPccDecision(
        'MANUAL',
        'Levée terminus provisoire',
        `Desserte rétablie jusqu'au terminus ${finalSt.name}.`
      );
      engine.pushToast(`Terminus provisoire levé — desserte complète jusqu’à ${finalSt.name}.`, 'INFO');
      audioEngine.playRadioChirp(false);
      return;
    }

    const target = engine.stationById.get(stationId);
    if (!target || target.order >= engine.stations.length) return;
    if (target.s <= engine.tram.s + 60 && engine.tram.activeCab === 'A') {
      engine.pushToast(
        `Impossible d'activer un terminus provisoire derrière votre rame (${target.name}).`,
        'WARNING'
      );
      return;
    }
    engine.pccProvisionalRolled = true;
    target.platformPassengers = 0;
    engine.refreshStationDynamicMeta(target);
    engine.pccRegulation = {
      ...engine.pccRegulation,
      mode: 'PROVISIONAL_TERMINUS',
      reason: `Commande PCC manuelle : Terminus provisoire à ${target.name}`,
      provisionalTerminusId: target.id,
      provisionalTerminusName: target.name,
      provisionalTerminusS: target.s,
      disruptionAnnouncedCount: engine.pccRegulation.disruptionAnnouncedCount + 1,
    };
    const platStartS = target.s - 46;
    engine.terminusSwitch = {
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
    engine.terminusApproachRolled = true;
    engine.terminusSwitchNotified = false;
    engine.telemetry.totalStations = target.order;
    engine.isolateProvisionalCutOff(target.s);
    const provDest = engine.getCanonicalForwardDest();
    for (const a of engine.aheadTrams) {
      if (a.s <= target.s + 25) {
        a.destinationLabel = provDest;
      }
    }
    engine.logPccDecision(
      'MANUAL',
      `Commande PCC : TP ${target.name}`,
      `Terminus provisoire imposé à ${target.name} (coupure aval).`
    );
    engine.pushToast(`Terminus provisoire activé manuellement à ${target.name}.`, 'WARNING');
    const tpSiel = engine.getStationSielInfo(target.id);
    const tpNext =
      tpSiel.dir2Arrivals.find((a) => !a.delayed && a.etaMinutes > 0) ??
      tpSiel.dir1Arrivals.find((a) => !a.delayed && a.etaMinutes > 0);
    const tpWaitPhrase = tpNext
      ? `prochain train dans ${tpNext.etaMinutes === 1 ? '1 minute' : `${tpNext.etaMinutes} minutes`}`
      : 'prochain train prochainement';
    engine.triggerAnnouncement(
      `Terminus provisoire ${target.name}, ${tpWaitPhrase}.`,
      'ALERT'
    );
    audioEngine.playRadioChirp(true);
  }

export function pccManualForceEqualizeImpl(engine: TramSimulationEngine) {
    engine.equalizeHeadwaysWithPcc();
    engine.logPccDecision(
      'MANUAL',
      'Lissage général des intervalles',
      'Rééquilibrage forcé aux terminus et sur les rames groupées.'
    );
    engine.pushToast('Lissage PCC exécuté sur les départs et rames en ligne.', 'INFO');
    audioEngine.playRadioChirp(false);
  }

export function pccManualHoldOrReleaseTramImpl(engine: TramSimulationEngine, tramId: string, action: 'HOLD_60' | 'RELEASE') {
    const now = engine.telemetry.simTimeSec;
    if (tramId === 'PLAYER') {
      if (action === 'HOLD_60') {
        if (engine.tram.returnDepartureSimSec != null && engine.tram.terminusPhase !== 'NONE') {
          engine.tram.returnDepartureSimSec += 60;
          engine.tram.departureCountdownSec = Math.max(
            0,
            Math.round(engine.tram.returnDepartureSimSec - now)
          );
          engine.tram.departureAuthorized = false;
        } else {
          engine.pccRegulation.holdUntilNotice = true;
          engine.pccRegulation.holdReason = 'Ordre manuel PCC (+60 s)';
          engine.pccRegulation.holdRemainingSec += 60;
        }
        engine.logPccDecision('MANUAL', 'Retenue +60 s · Rame Joueur', 'Ordre d’attente appliqué depuis le panneau IA Régulation.');
        engine.pushToast('PCC Régulation : Retenue +60 s appliquée à votre rame.', 'WARNING');
      } else {
        engine.pccRegulation.holdUntilNotice = false;
        engine.pccRegulation.holdReason = null;
        engine.pccRegulation.holdRemainingSec = 0;
        if (engine.tram.returnDepartureSimSec != null && engine.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM') {
          engine.tram.returnDepartureSimSec = now;
          engine.tram.departureCountdownSec = 0;
          engine.tram.departureAuthorized = true;
        }
        engine.logPccDecision('MANUAL', 'Libération · Rame Joueur', 'Départ autorisé immédiatement.');
        engine.pushToast('PCC Régulation : Retenue levée sur votre rame.', 'INFO');
      }
      audioEngine.playRadioChirp(action === 'HOLD_60');
      return;
    }

    const ahead = engine.aheadTrams.find((a) => a.id === tramId);
    if (ahead) {
      if (action === 'HOLD_60') {
        if (ahead.returnDepartureSimSec != null && (ahead.turnaroundPhase ?? 'NONE') !== 'NONE') {
          ahead.returnDepartureSimSec += 60;
        } else {
          ahead.dwellTimer = Math.max(ahead.dwellTimer, 0) + 60;
        }
        ahead.plannedHoldSec = (ahead.plannedHoldSec ?? 0) + 60;
        ahead.delayedReason = 'Régulation PCC : retenue manuelle +60 s';
        engine.logPccDecision('MANUAL', `Retenue +60 s · ${ahead.id}`, 'Maintien en station/départ appliqué sur Voie 1.');
        engine.pushToast(`Rame ${ahead.id} retenue +60 s par le PCC.`, 'INFO');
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
        engine.logPccDecision('MANUAL', `Libération · ${ahead.id}`, 'Retenue et temporisation levées sur Voie 1.');
        engine.pushToast(`Rame ${ahead.id} libérée immédiatement.`, 'INFO');
      }
      return;
    }

    const opp = engine.oppositeTrams.find((o) => o.id === tramId);
    if (opp) {
      if (action === 'HOLD_60') {
        if (opp.returnDepartureSimSec != null && (opp.turnaroundPhase ?? 'NONE') !== 'NONE') {
          opp.returnDepartureSimSec += 60;
        } else {
          opp.dwellTimer = Math.max(opp.dwellTimer, 0) + 60;
        }
        opp.plannedHoldSec = (opp.plannedHoldSec ?? 0) + 60;
        opp.delayedReason = 'Régulation PCC : retenue manuelle +60 s';
        engine.logPccDecision('MANUAL', `Retenue +60 s · ${opp.id}`, 'Maintien en station/départ appliqué sur Voie 2.');
        engine.pushToast(`Rame ${opp.id} retenue +60 s par le PCC.`, 'INFO');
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
        engine.logPccDecision('MANUAL', `Libération · ${opp.id}`, 'Retenue et temporisation levées sur Voie 2.');
        engine.pushToast(`Rame ${opp.id} libérée immédiatement.`, 'INFO');
      }
    }
  }

export function dismissSaeivPaceNoticeImpl(engine: TramSimulationEngine) {
    engine.saeivPaceNotice = null;
  }

export function scheduleOrApplyPlayerPaceImpl(engine: TramSimulationEngine, mode: RegulationPaceMode, source: 'AUTO' | 'MANUAL', delayHintSec = 0) {
    const now = engine.telemetry.simTimeSec;
    if (mode === 'SLOW' || mode === 'CATCHUP') {
      if (engine.pendingPlayerPaceMode === mode) return;
      if (engine.playerPaceMode === mode && engine.pendingPlayerPaceMode === null) return;
      const currentSpeedKmh = Math.max(0, engine.tram.speedKmh);
      let applyDelaySec: number;
      if (mode === 'SLOW') {
        const speedDelta = Math.max(0, currentSpeedKmh - 30);
        // Temps de réaction + décélération réaliste (minimum 15 s, jusqu'à 45 s à haute vitesse)
        applyDelaySec = Math.round(Math.max(15, Math.min(45, 15 + speedDelta * 0.85)));
      } else {
        const lineLimit = getSpeedLimitAt(engine.speedZones, engine.tram.s);
        const targetKmh = Math.min(80, Math.max(35, lineLimit));
        const speedDelta = Math.max(0, targetKmh - currentSpeedKmh);
        applyDelaySec = Math.round(Math.max(10, Math.min(30, 10 + speedDelta * 0.45)));
      }
      const applyAt = now + applyDelaySec;
      engine.pendingPlayerPaceMode = mode;
      engine.pendingPlayerPaceApplyAtSimSec = applyAt;
      engine.playerPaceSetAtSimSec = now;
      if (mode === 'SLOW') {
        const msg =
          source === 'MANUAL'
            ? `Décision PCC : marche limitée à 30 km/h envoyée à votre rame. Préparez votre vitesse — application effective dans ${applyDelaySec} s.`
            : `Décision PCC : avance ou rapprochement détecté, limitation à 30 km/h envoyée. Application effective dans ${applyDelaySec} s.`;
        engine.saeivPaceNotice = {
          id: engine.saeivPaceNoticeSeq++,
          targetMode: 'SLOW',
          title: 'CONSIGNE PCC · MARCHE 30 KM/H',
          message: msg,
          issuedAtSimSec: now,
          applyAtSimSec: applyAt,
        };
        engine.logPccDecision(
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
        engine.saeivPaceNotice = {
          id: engine.saeivPaceNoticeSeq++,
          targetMode: 'CATCHUP',
          title: 'CONSIGNE PCC · RATTRAPAGE',
          message: msg,
          issuedAtSimSec: now,
          applyAtSimSec: applyAt,
        };
        engine.logPccDecision(
          source === 'MANUAL' ? 'MANUAL' : 'EQUALIZE',
          'Rattrapage · Rame Joueur',
          `Consigne Rattraper envoyée sur SAEIV PCC (application sous ${applyDelaySec} s).`
        );
      }
      if (engine.tram.controlMode === 'DRIVING' || source === 'MANUAL') {
        audioEngine.playRadioChirp(false);
      }
      engine.sielCache.clear();
      return;
    }

    if (engine.playerPaceMode === 'NORMAL' && engine.pendingPlayerPaceMode === null) return;
    engine.pendingPlayerPaceMode = null;
    engine.pendingPlayerPaceApplyAtSimSec = null;
    engine.playerPaceMode = 'NORMAL';
    engine.playerPaceSetAtSimSec = now;
    engine.pccFastTramIds.delete('PLAYER');
    engine.saeivPaceNotice = {
      id: engine.saeivPaceNoticeSeq++,
      targetMode: 'NORMAL',
      title: 'CONSIGNE PCC · ALLURE NORMALE',
      message:
        source === 'MANUAL'
          ? 'Décision PCC : restrictions d’allure levées, reprise de la marche nominale SAEIV.'
          : 'Rame revenue dans la tolérance horaire (~1 min) : restrictions 30 km/h / rattrapage levées.',
      issuedAtSimSec: now,
      applyAtSimSec: null,
    };
    engine.logPccDecision(
      source === 'MANUAL' ? 'MANUAL' : 'RECOVERY',
      'Allure normale · Rame Joueur',
      'Restrictions 30 km/h / rattrapage levées sur SAEIV PCC.'
    );
    if (engine.tram.controlMode === 'DRIVING' || source === 'MANUAL') {
      audioEngine.playRadioChirp(false);
    }
    engine.sielCache.clear();
  }

export function pccManualSendToOrlyDepotImpl(engine: TramSimulationEngine, tramId: string) {
    if (engine.pccRegulation.provisionalTerminusS !== null) {
      engine.pushToast('Impossible : terminus provisoire actif sur la ligne.', 'WARNING');
      return;
    }
    if (tramId === 'PLAYER') {
      if (engine.playerLockedToOrlyDepot && engine.playerRoutedToOrlyDepot) {
        engine.pushToast("Fin de service : rentrée au dépôt d’Orly verrouillée.", 'WARNING');
        return;
      }
      engine.playerRoutedToOrlyDepot = !engine.playerRoutedToOrlyDepot;
      engine.updateOrlyDepotSignal();
      if (engine.playerRoutedToOrlyDepot) {
        engine.logPccDecision(
          'MANUAL',
          "Itinéraire Dépôt Orly · Rame Joueur",
          "Signal dépôt d'Orly ouvert après le tiroir pour garage."
        );
        engine.pushToast("Rame Joueur dirigée vers le dépôt d'Orly après le tiroir.", 'INFO');
      } else {
        engine.logPccDecision(
          'MANUAL',
          "Annulation Dépôt Orly · Rame Joueur",
          "Rame maintenue en service commercial au terminus d'Orly."
        );
        engine.pushToast("Rentrée dépôt annulée pour votre rame.", 'INFO');
      }
      audioEngine.playRadioChirp(false);
      return;
    }

    const ahead = engine.aheadTrams.find((a) => a.id === tramId);
    if (ahead && engine.direction === 'SOUTHBOUND') {
      if (ahead.turnaroundPhase === 'TO_DEPOT') return;
      ahead.retiringToOrlyDepot = !ahead.retiringToOrlyDepot;
      ahead.useDiagonalTurnout = false;
      ahead.turnoutTargetS = engine.routeLengthM;
      ahead.destinationLabel = ahead.retiringToOrlyDepot
        ? 'Orly · Rentrée Dépôt'
        : engine.getCanonicalForwardDest();
      engine.updateOrlyDepotSignal();
      engine.sielCache.clear();
      engine.logPccDecision(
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

    const opp = engine.oppositeTrams.find((o) => o.id === tramId);
    if (opp && engine.direction === 'NORTHBOUND') {
      if (opp.turnaroundPhase === 'TO_DEPOT') return;
      opp.retiringToOrlyDepot = !opp.retiringToOrlyDepot;
      opp.useDiagonalTurnout = false;
      opp.turnoutTargetS = 0;
      opp.destinationLabel = opp.retiringToOrlyDepot
        ? 'Orly · Rentrée Dépôt'
        : engine.getCanonicalReverseDest();
      engine.updateOrlyDepotSignal();
      engine.sielCache.clear();
      engine.logPccDecision(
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

export function pccManualSetTramPaceImpl(engine: TramSimulationEngine, tramId: string, mode: 'CATCHUP' | 'SLOW' | 'NORMAL') {
    if (tramId === 'PLAYER') {
      engine.scheduleOrApplyPlayerPace(mode, 'MANUAL', engine.computeCurrentDelaySeconds());
      return;
    }

    const tram =
      engine.aheadTrams.find((a) => a.id === tramId) ??
      engine.oppositeTrams.find((o) => o.id === tramId);
    if (!tram) return;

    tram.paceMode = mode;
    engine.paceAssignedAtSec.set(tramId, engine.telemetry.simTimeSec);
    if (mode === 'SLOW') {
      engine.pccFastTramIds.delete(tramId);
      tram.aiCautionSpeedKmh = 30;
      tram.aiCautionTimer = 180;
      tram.recoveryRegulationMode = 'RECOVER_SLOW';
      tram.recoveryHoldStopsLeft = 3;
      engine.logPccDecision('MANUAL', `Ralentissement · ${tramId}`, 'Marche lente (30 km/h max) appliquée pour recréer de l’espace.');
      engine.pushToast(`Consigne marche lente appliquée à ${tramId}.`, 'INFO');
    } else if (mode === 'CATCHUP') {
      engine.pccFastTramIds.add(tramId);
      tram.aiCautionSpeedKmh = null;
      tram.aiCautionTimer = 0;
      tram.recoveryRegulationMode = 'NONE';
      tram.recoveryHoldStopsLeft = 0;
      tram.plannedHoldSec = 0;
      if (tram.doorState === 'OPEN' || tram.doorState === 'OPENING') {
        tram.dwellTimer = Math.min(tram.dwellTimer, 1.5);
      }
      engine.logPccDecision('MANUAL', `Rattrapage · ${tramId}`, 'Marche tendue et arrêts réduits ordonnés.');
      engine.pushToast(`Consigne de rattrapage horaire appliquée à ${tramId}.`, 'INFO');
    } else {
      engine.pccFastTramIds.delete(tramId);
      tram.aiCautionSpeedKmh = null;
      tram.aiCautionTimer = 0;
      tram.recoveryRegulationMode = 'NONE';
      tram.recoveryHoldStopsLeft = 0;
      engine.logPccDecision('MANUAL', `Allure normale · ${tramId}`, 'Rame replacée en marche nominale SAEIV.');
      engine.pushToast(`Allure nominale rétablie pour ${tramId}.`, 'INFO');
    }
    engine.sielCache.clear();
  }

export function pccDebugTramActionImpl(engine: TramSimulationEngine, tramId: string, action: PccTramDebugAction) {
    const now = engine.telemetry.simTimeSec;
    const isPlayer = tramId === 'PLAYER';
    const ahead = !isPlayer ? engine.aheadTrams.find((a) => a.id === tramId) : undefined;
    const opp = !isPlayer && !ahead ? engine.oppositeTrams.find((o) => o.id === tramId) : undefined;
    if (!isPlayer && !ahead && !opp) return;

    const resetPlayerDoorsClosedLocked = () => {
      engine.tram.doorLeftStates = ['CLOSED', 'CLOSED', 'CLOSED', 'CLOSED', 'CLOSED', 'CLOSED'];
      engine.tram.doorRightStates = ['CLOSED', 'CLOSED', 'CLOSED', 'CLOSED', 'CLOSED', 'CLOSED'];
      engine.tram.doorLeftOpenings = [0, 0, 0, 0, 0, 0];
      engine.tram.doorRightOpenings = [0, 0, 0, 0, 0, 0];
      engine.tram.doorLeftRequests = [false, false, false, false, false, false];
      engine.tram.doorRightRequests = [false, false, false, false, false, false];
      engine.tram.isolatedLeftDoors = [false, false, false, false, false, false];
      engine.tram.isolatedRightDoors = [false, false, false, false, false, false];
      engine.tram.doorState = 'CLOSED';
      engine.tram.openSide = null;
      engine.tram.authorizedSide = null;
      engine.tram.doorsLocked = true;
      engine.pendingLockOnClose = false;
      engine.tram.doorTimer = 0;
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
      engine.tram.forceCloseAttempts = 0;
      engine.stationDoorFailCount = 0;
      engine.blockedAutoClearTimer = 0;
      engine.activeStopAlightLeft = 0;
    };

    if (action === 'DELETE') {
      if (!isPlayer) {
        if (engine.walk.insideTram && engine.walk.ridingTramId === tramId) {
          engine.walk.insideTram = false;
          engine.walk.seated = false;
          engine.walk.seatKind = null;
          engine.walk.ridingTramId = null;
          const ws = ahead ? ahead.s - 10 : (opp ? opp.s + 10 : engine.walk.s);
          engine.walk.s = ws;
          engine.walk.x = ahead ? 2.4 : -6.2;
          engine.walk.y = engine.isPointOnConcretePlatform(engine.walk.s, engine.walk.x) ? 1.78 : 1.54;
        }
        if (ahead) {
          engine.aheadTrams = engine.aheadTrams.filter((a) => a.id !== tramId);
        } else if (opp) {
          engine.oppositeTrams = engine.oppositeTrams.filter((o) => o.id !== tramId);
        }
        engine.pccFastTramIds.delete(tramId);
        engine.sielCache.clear();
        engine.logPccDecision('MANUAL', `Debug · Suppression ${tramId}`, 'Rame IA supprimée du réseau.');
        engine.pushToast(`Debug : rame ${tramId} supprimée du réseau.`, 'INFO');
        return;
      }

      const donorAhead = engine.aheadTrams[0];
      const donorOpp = !donorAhead ? engine.oppositeTrams[0] : undefined;
      if (donorAhead || donorOpp) {
        const donorId = donorAhead ? donorAhead.id : donorOpp!.id;
        const prevCab = engine.tram.activeCab;
        engine.walk.ridingTramId = donorId;
        engine.takeControlOfRidingAiTram();
        if (prevCab === 'A') {
          engine.aheadTrams.pop();
        } else {
          engine.oppositeTrams.pop();
        }
        engine.sielCache.clear();
        engine.logPccDecision(
          'MANUAL',
          'Debug · Suppression Rame Joueur',
          `Ancienne rame supprimée — bascule automatique sur ${donorId}.`
        );
        engine.pushToast(`Debug : ancienne rame supprimée, prise de contrôle de ${donorId}.`, 'INFO');
      } else {
        engine.teleportTramToStation(0);
        resetPlayerDoorsClosedLocked();
        engine.tram.damaged = false;
        engine.tram.damagedWorldEnd = undefined;
        engine.sielCache.clear();
        engine.pushToast('Debug : rame joueur réinitialisée à l’origine (aucune autre rame active).', 'INFO');
      }
      return;
    }

    if (action === 'RESET_AI') {
      if (isPlayer) {
        resetPlayerDoorsClosedLocked();
        engine.tram.damaged = false;
        engine.tram.damagedWorldEnd = undefined;
        engine.activeIncident = null;
        engine.activeRadioIncident = null;
        engine.pendingStationIntervention = null;
        engine.preparePlayerTramForAutopilot();
        if (engine.playerRole === 'PASSENGER') {
          engine.sandbox.aiPlayerTramAutopilot = true;
        }
        engine.sielCache.clear();
        engine.logPccDecision('MANUAL', 'Debug · Réinit. IA Joueur', 'IA et séquences de conduite réinitialisées.');
        engine.pushToast('Debug : IA de votre rame réinitialisée.', 'INFO');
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
      ai.antiBugStuckSec = 0;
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
      engine.sielCache.clear();
      engine.logPccDecision('MANUAL', `Debug · Réinit. IA ${tramId}`, 'Timers, blocages et arrêts IA réinitialisés.');
      engine.pushToast(`Debug : IA de ${tramId} réinitialisée.`, 'INFO');
      return;
    }

    if (action === 'RESET_FULL') {
      if (isPlayer) {
        resetPlayerDoorsClosedLocked();
        engine.tram.powered = true;
        engine.tram.headlights = false;
        engine.tram.speedMs = 0;
        engine.tram.speedKmh = 0;
        engine.tram.throttleCommand = 0;
        engine.tram.notch = 0;
        engine.tram.isEmergencyBrake = false;
        engine.tram.emergencyReason = null;
        engine.tram.passengerAlarmActive = false;
        engine.tram.damaged = false;
        engine.tram.damagedWorldEnd = undefined;
        engine.tram.onDepartureTrack = false;
        engine.tram.terminusPhase = engine.tram.activeCab === 'B' ? 'RETURN_READY' : 'NONE';
        engine.tram.returnDepartureSimSec = null;
        engine.tram.departureCountdownSec = null;
        engine.tram.departureAuthorized = true;
        engine.tram.lateralX = engine.tram.activeCab === 'B' ? -3.6 : 0;
        engine.tram.tailLateralX = engine.tram.lateralX;
        engine.activeIncident = null;
        engine.activeRadioIncident = null;
        engine.pendingStationIntervention = null;
        engine.radioIncidentHoldTimer = 0;
        engine.radioIncidentHoldReason = null;
        engine.radioIncidentSpeedCapKmh = null;
        engine.radioIncidentSpeedCapTimer = 0;
        engine.playerPaceMode = 'NORMAL';
        engine.pendingPlayerPaceMode = null;
        engine.pendingPlayerPaceApplyAtSimSec = null;
        engine.saeivPaceNotice = null;
        engine.pccFastTramIds.delete('PLAYER');
        engine.playerSkipNextStop = false;
        engine.playerSkipTargetStationId = null;
        engine.playerShortTurnStationId = null;
        engine.playerRoutedToOrlyDepot = false;
        engine.playerLockedToOrlyDepot = false;
        engine.orlyDepotParkedNotified = false;
        engine.pccRegulation.holdUntilNotice = false;
        engine.pccRegulation.holdReason = null;
        engine.pccRegulation.holdRemainingSec = 0;
        engine.preparePlayerTramForAutopilot();
        engine.sielCache.clear();
        engine.logPccDecision(
          'MANUAL',
          'Debug · Réinit. complète Joueur',
          'Rame et toutes consignes de régulation remises à zéro.'
        );
        engine.pushToast('Debug : rame et régulations réinitialisées intégralement.', 'INFO');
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
      engine.pccFastTramIds.delete(tramId);
      if (ahead) {
        ahead.lateralX = 0;
        ahead.tailLateralX = 0;
        ahead.destinationLabel = engine.getCanonicalForwardDest();
        ahead.scheduleLeadSec = getScheduledTimeAtPosition(engine.stations, ahead.s) - now;
      } else if (opp) {
        opp.lateralX = -3.6;
        opp.tailLateralX = -3.6;
        opp.destinationLabel = engine.getCanonicalReverseDest();
        opp.scheduleLeadSec = engine.getOppScheduleElapsedAt(opp.s) - now;
      }
      engine.sielCache.clear();
      engine.logPccDecision(
        'MANUAL',
        `Debug · Réinit. complète ${tramId}`,
        'Rame, phase de retournement et toutes options de régulation réinitialisées.'
      );
      engine.pushToast(`Debug : ${tramId} + régulations réinitialisées à zéro.`, 'INFO');
      return;
    }

    if (action === 'FORCE_DEPART') {
      if (isPlayer) {
        resetPlayerDoorsClosedLocked();
        engine.tram.powered = true;
        engine.tram.isEmergencyBrake = false;
        engine.tram.emergencyReason = null;
        engine.radioIncidentHoldTimer = 0;
        engine.radioIncidentHoldReason = null;
        engine.pccRegulation.holdUntilNotice = false;
        engine.pccRegulation.holdReason = null;
        engine.pccRegulation.holdRemainingSec = 0;
        engine.tram.departureAuthorized = true;
        engine.tram.departureCountdownSec = 0;
        engine.tram.returnDepartureSimSec = now;
        const atPlat = engine.findPlatformAtTram();
        if (atPlat) {
          if (engine.tram.activeCab === 'A') {
            atPlat.served = true;
            engine.nextStationIndex = Math.max(engine.nextStationIndex, Math.min(engine.stations.length - 1, atPlat.order));
          } else {
            engine.returnServedIds.add(atPlat.id);
          }
        }
        engine.tram.onDepartureTrack = false;
        engine.tram.terminusPhase = engine.tram.activeCab === 'B' ? 'RETURN_READY' : 'NONE';
        engine.sielCache.clear();
        engine.pushToast('Debug : départ immédiat forcé pour votre rame.', 'INFO');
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
      engine.sielCache.clear();
      engine.pushToast(`Debug : départ immédiat forcé pour ${tramId}.`, 'INFO');
      return;
    }

    if (action === 'REPAIR_DOORS') {
      if (isPlayer) {
        resetPlayerDoorsClosedLocked();
        engine.tram.damaged = false;
        engine.tram.damagedWorldEnd = undefined;
        engine.tram.passengerAlarmActive = false;
        engine.activeIncident = null;
        engine.pushToast('Debug : caisse et toutes les portes réparées & verrouillées.', 'INFO');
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
      engine.pushToast(`Debug : portes et caisse de ${tramId} réparées.`, 'INFO');
      return;
    }

    if (action === 'REALIGN_TRACK') {
      if (isPlayer) {
        engine.tram.onDepartureTrack = false;
        if (engine.tram.activeCab === 'A') {
          engine.tram.lateralX = 0;
          engine.tram.tailLateralX = 0;
          if (engine.tram.s > 20 && engine.tram.s < engine.getActiveTerminusS() - 60) {
            engine.tram.terminusPhase = 'NONE';
          }
        } else {
          engine.tram.lateralX = -3.6;
          engine.tram.tailLateralX = -3.6;
          if (engine.tram.s > 45 && engine.tram.s < engine.getActiveTerminusS() - 60) {
            engine.tram.terminusPhase = 'RETURN_READY';
          }
        }
        engine.pushToast('Debug : géométrie voie de votre rame réalignée.', 'INFO');
        return;
      }
      if (ahead) {
        ahead.useDiagonalTurnout = false;
        ahead.lateralX = engine.getAheadTramCenterX(ahead, ahead.s);
        ahead.tailLateralX = engine.getAheadTramCenterX(ahead, ahead.s - TRAM_LENGTH_M);
      } else if (opp) {
        opp.useDiagonalTurnout = false;
        opp.lateralX = engine.getOppositeTramCenterX(opp, opp.s);
        opp.tailLateralX = engine.getOppositeTramCenterX(opp, opp.s + TRAM_LENGTH_M);
      }
      engine.pushToast(`Debug : trajectoire de ${tramId} réalignée sur voie.`, 'INFO');
      return;
    }

    if (action === 'TELEPORT_TO_TRAM') {
      if (isPlayer) {
        if (engine.playerRole === 'DRIVER') {
          if (engine.tram.controlMode !== 'DRIVING') {
            engine.switchToCab(engine.tram.activeCab);
          }
        } else {
          engine.tram.controlMode = 'WALKING';
          const tramLen = engine.getTramLengthM();
          const relS = tramLen * 0.5;
          const worldS = engine.tram.s - relS;
          engine.walk = {
            ...engine.walk,
            insideTram: true,
            seated: true,
            seatKind: 'TRAM_SEAT',
            ridingTramId: 'PLAYER',
            ridingRelS: relS,
            ridingRelX: 0.55,
            moveForward: 0,
            moveStrafe: 0,
            s: worldS,
            x: engine.tram.lateralX + 0.55,
            y: 2.04,
            yaw: engine.tram.activeCab === 'A' ? 0 : Math.PI,
            pitch: 0,
          };
        }
        engine.syncAudioStateNow(true);
        engine.pushToast('Caméra / joueur téléporté dans votre rame.', 'INFO');
        return;
      }

      const tramLen = engine.getTramLengthM();
      engine.tram.controlMode = 'WALKING';
      if (ahead) {
        const relS = tramLen - 6.5;
        const worldS = ahead.s - relS;
        const centerX = engine.getAheadTramCenterX(ahead, worldS);
        engine.walk = {
          ...engine.walk,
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
          y: 1.78,
          yaw: 0,
          pitch: 0,
        };
      } else if (opp) {
        const relS = 6.5;
        const worldS = opp.s + relS;
        const centerX = engine.getOppositeTramCenterX(opp, worldS);
        engine.walk = {
          ...engine.walk,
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
          y: 1.78,
          yaw: Math.PI,
          pitch: 0,
        };
      }
      engine.syncAudioStateNow(true);
      engine.pushToast(`Debug : caméra / joueur téléporté dans la rame ${tramId}.`, 'INFO');
    }
  }

export function pccDebugResetAllSignalsImpl(engine: TramSimulationEngine) {
    engine.faultedSignalIds.clear();
    engine.faultCheckRolledIds.clear();
    engine.strandedCheckRolledIds.clear();
    engine.stationSignalOverrides.clear();
    engine.openSignalStrandedIxId = null;
    engine.openSignalStrandedHonks = 0;
    engine.blockingCarIxId = null;
    engine.blockingCarTimer = 0;
    engine.emergencyVehicleIxId = null;
    engine.emergencyVehicleTimer = 0;
    engine.pccOverrideSignalId = null;
    engine.pccOverrideSignalMaxKmh = null;
    engine.exitSigArmedId = null;
    engine.exitSigElapsedSec = 0;
    engine.exitSigTimedOutId = null;
    engine.exitSigTimeoutS = 0;

    for (const ix of engine.intersections) {
      ix.faultTimer = 0;
      ix.faultReason = null;
      ix.faultMode = null;
      ix.faultRuleWarned = false;
      ix.faultFullStopMade = false;
      ix.violationLogged = false;
      ix.preOpenTimer = 0;
      ix.preOpenRevTimer = 0;
      ix.loopTriggered = false;
      ix.timedOutAwaitingRedetect = false;
      ix.sacDiamond = false;
      ix.sacDiamondRev = false;
      ix.sacExclamation = false;
      ix.sacExclamationRev = false;
      ix.sacExclamationActive = false;
      ix.diamondDuration = undefined;
      ix.diamondElapsed = undefined;
      ix.diamondDurationRev = undefined;
      ix.diamondElapsedRev = undefined;
      ix.openDurationSec = undefined;
      ix.openDurationRevSec = undefined;
      ix.tramActiveRevElapsed = 0;
      ix.phaseRev = 'ROAD_GREEN';
      ix.sacExclamationActiveRev = false;
      ix.timedOutAwaitingRedetectRev = false;
      ix.r25SyncDelay = undefined;
      ix.r25PreExclTimer = undefined;
      ix.r25ExclTimer = undefined;
      ix.r25SafetyTimer = undefined;
      ix.r25Active = false;
      ix.carGreenElapsed = 7.0;
      ix.minRoadGreenLeft = 0;
      if (ix.kind !== 'STATION_EXIT') {
        ix.loopRangeM = rollSignalDetectionRangeM();
      }
      ix.vehicles = ix.vehicles.filter((v) => !v.strandedOnRails);
      ix.phase = 'ROAD_GREEN';
      ix.phaseTimer = 14.0;
      ix.tramActiveElapsed = 0;
      ix.r17 = ix.isT3aCrossing ? 'VERTICAL' : 'HORIZONTAL';
      if (ix.r17Rev !== undefined) {
        ix.r17Rev = 'HORIZONTAL';
      }
      ix.barrierCloseFrac = 0;
    }

    // Réarme immédiatement le signal de sortie si la rame du joueur est prête à partir à quai
    if (
      engine.tram.activeCab === 'A' &&
      engine.tram.powered &&
      engine.tram.doorState === 'CLOSED' &&
      engine.tram.doorsLocked
    ) {
      engine.armStationExitSignalForPlatform(engine.findPlatformAtTram());
    }

    if (engine.terminusSwitch) {
      engine.terminusSwitch.occupiedTimer = 0;
      engine.terminusSwitch.violationLogged = false;
    }
    if (engine.originSwitch) {
      engine.originSwitch.occupiedTimer = 0;
      engine.originSwitch.violationLogged = false;
    }

    engine.updateIntersections(0.016);
    engine.updateTerminusSwitch(0);
    engine.updateOriginSwitch(0);
    engine.updateOrlyDepotSignal();
    engine.updateT3aCrossing(0);
    engine.sielCache.clear();
    engine.logPccDecision(
      'MANUAL',
      'Debug · Réinit. tous les signaux',
      'Signaux R17, SAC, R25, aiguillages, T3a et distances de détection (70–100 m) recalculés.'
    );
    engine.pushToast('Debug : tous les signaux ont été réinitialisés et recalculés.', 'INFO');
    audioEngine.playRadioChirp(false);
  }

export function pccDebugRecalculateAllSchedulesImpl(engine: TramSimulationEngine) {
  const hwSec = Math.max(60, engine.getEffectiveHeadwayPhysicalSec());
  const cabPos = engine.getCabWorldPositions();

  // --- Voie 1 (+s) ---
  const t1Samples: TramScheduleSample[] = [];
  for (const a of engine.aheadTrams) {
    if ((a.turnaroundPhase ?? 'NONE') !== 'NONE' && a.turnaroundPhase !== 'RETURN_READY') continue;
    t1Samples.push({
      id: a.id,
      schedPosSec: getScheduledTimeAtPosition(engine.stations, a.s),
      currentDelaySec: a.scheduleDelaySec ?? 0,
    });
  }
  const playerOnT1 =
    !engine.evacuatedEmptyRun &&
    engine.tram.activeCab === 'A' &&
    Math.abs(cabPos.cabAX) < 2.2 &&
    (engine.tram.terminusPhase === 'NONE' || engine.tram.terminusPhase === 'RETURN_READY');
  if (playerOnT1) {
    t1Samples.push({
      id: 'PLAYER',
      schedPosSec: getScheduledTimeAtPosition(engine.stations, engine.tram.s),
      currentDelaySec: engine.computeRawPlayerScheduleDelaySec(),
    });
  }

  // --- Voie 2 (-s) ---
  const t2Samples: TramScheduleSample[] = [];
  for (const o of engine.oppositeTrams) {
    if ((o.turnaroundPhase ?? 'NONE') !== 'NONE' && o.turnaroundPhase !== 'RETURN_READY') continue;
    t2Samples.push({
      id: o.id,
      schedPosSec: -engine.getOppScheduleElapsedAt(o.s),
      currentDelaySec: o.scheduleDelaySec ?? 0,
    });
  }
  const playerOnT2 =
    !engine.evacuatedEmptyRun &&
    engine.tram.activeCab === 'B' &&
    (engine.isSingleTrack || cabPos.cabBX < -1.8) &&
    (engine.tram.terminusPhase === 'NONE' || engine.tram.terminusPhase === 'RETURN_READY');
  if (playerOnT2) {
    t2Samples.push({
      id: 'PLAYER',
      schedPosSec: -engine.getOppScheduleElapsedAt(engine.tram.s),
      currentDelaySec: engine.computeRawPlayerScheduleDelaySec(),
    });
  }

  const t1Res = recalculateHeadwayDelaysForTrack(t1Samples, hwSec);
  const t2Res = recalculateHeadwayDelaysForTrack(t2Samples, hwSec);

  let updatedCount = 0;
  let adjustedCount = 0;
  const applyResults = (results: typeof t1Res, track: 1 | 2) => {
    for (const r of results) {
      updatedCount += 1;
      if (Math.abs(r.deltaFromOldSec) >= 60) adjustedCount += 1;
      if (r.id === 'PLAYER') {
        const rawPlayer = engine.computeRawPlayerScheduleDelaySec();
        if (track === 1) {
          engine.playerScheduleShiftSec += r.newDelaySec - rawPlayer;
        } else if (engine.tram.returnDepartureSimSec !== null) {
          engine.tram.returnDepartureSimSec -= r.newDelaySec - rawPlayer;
        }
        engine.cachedPlayerDelaySec = r.newDelaySec;
        engine.cachedPlayerDelaySimSec = engine.telemetry.simTimeSec;
        engine.cachedPlayerDelayS = engine.tram.s;
        engine.cachedPlayerDelayCab = engine.tram.activeCab;
      } else if (track === 1) {
        const tram = engine.aheadTrams.find((a) => a.id === r.id);
        if (tram) {
          tram.scheduleDelaySec = r.newDelaySec;
        }
      } else {
        const tram = engine.oppositeTrams.find((o) => o.id === r.id);
        if (tram) {
          tram.scheduleDelaySec = r.newDelaySec;
        }
      }
    }
  };

  applyResults(t1Res, 1);
  applyResults(t2Res, 2);
  engine.sielCache.clear();

  const hwMin = Math.round(hwSec / 60);
  engine.logPccDecision(
    'MANUAL',
    'Debug · Recalcul horaires SAEIV',
    `${updatedCount} rames recalculées sur fréquence ${hwMin} min (${adjustedCount} ajustées).`
  );
  engine.pushToast(
    `Horaires SAEIV recalculés : ${updatedCount} rames analysées (${adjustedCount} ajustées, fréq. ${hwMin} min).`,
    'INFO'
  );
  audioEngine.playRadioChirp(false);
}

export function pccManualSkipNextStopImpl(engine: TramSimulationEngine, tramId: string) {
    if (tramId === 'PLAYER') {
      if (engine.playerSkipNextStop) {
        engine.playerSkipNextStop = false;
        engine.playerSkipTargetStationId = null;
        engine.sielCache.clear();
        engine.logPccDecision('MANUAL', 'Annulation saut arrêt · Rame Joueur', 'Desserte normale rétablie.');
        engine.pushToast('Saut d’arrêt annulé sur votre rame.', 'INFO');
        audioEngine.playRadioChirp(false);
        return;
      }
      const activeTermSt = engine.getActiveTerminusStation();
      let nextSt: RouteStation | null = null;
      if (engine.tram.activeCab === 'A') {
        nextSt =
          engine.stations.find(
            (st) =>
              !st.served &&
              st.s > engine.tram.s - 2 &&
              st.id !== activeTermSt.id &&
              st.order < engine.stations.length
          ) ?? null;
      } else {
        for (let i = engine.stations.length - 1; i >= 0; i--) {
          const st = engine.stations[i];
          if (
            !engine.returnServedIds.has(st.id) &&
            st.s - 45 < engine.tram.s + 2 &&
            st.id !== activeTermSt.id &&
            st.order > 1
          ) {
            nextSt = st;
            break;
          }
        }
      }
      if (!nextSt) {
        engine.pushToast('Aucun arrêt intermédiaire à sauter avant le terminus.', 'WARNING');
        return;
      }
      engine.playerSkipNextStop = true;
      engine.playerSkipTargetStationId = nextSt.id;
      engine.sielCache.clear();
      engine.logPccDecision(
        'MANUAL',
        `Saut arrêt · Rame Joueur (${nextSt.name})`,
        `Arrêt à ${nextSt.name} supprimé sur ordre du PCC.`
      );
      engine.pushToast(`Ordre PCC : votre rame ne marquera pas l’arrêt à ${nextSt.name}.`, 'WARNING');
      engine.triggerAnnouncement(
        `Information voyageurs : sur ordre du poste de commandement, cette rame ne marquera pas l’arrêt à ${nextSt.name}.`,
        'ALERT'
      );
      audioEngine.playRadioChirp(true);
      return;
    }

    const ahead = engine.aheadTrams.find((a) => a.id === tramId);
    if (ahead) {
      if ((ahead.turnaroundPhase ?? 'NONE') !== 'NONE') {
        engine.pushToast(`Impossible : ${tramId} est en cours de retournement au terminus.`, 'WARNING');
        return;
      }
      if (ahead.skipNextStop) {
        ahead.skipNextStop = false;
        ahead.skipTargetStationId = null;
        ahead.skipTargetStationName = null;
        engine.sielCache.clear();
        engine.logPccDecision('MANUAL', `Annulation saut arrêt · ${tramId}`, 'Desserte normale rétablie sur Voie 1.');
        engine.pushToast(`Saut d’arrêt annulé sur ${tramId}.`, 'INFO');
        return;
      }
      const termS = ahead.provisionalShortTurnS ?? engine.getLineTerminusS();
      const nextSt =
        engine.stations.find(
          (st) =>
            st.id !== ahead.lastServedStationId &&
            st.s >= ahead.s - 2 &&
            st.s < termS - 12 &&
            st.order < engine.stations.length
        ) ?? null;
      if (!nextSt) {
        engine.pushToast(`Aucun arrêt intermédiaire à sauter devant ${tramId}.`, 'WARNING');
        return;
      }
      ahead.skipNextStop = true;
      ahead.skipTargetStationId = nextSt.id;
      ahead.skipTargetStationName = nextSt.name;
      engine.sielCache.clear();
      engine.logPccDecision(
        'MANUAL',
        `Saut arrêt · ${tramId} (${nextSt.name})`,
        `Passage sans arrêt à ${nextSt.name} ordonné sur Voie 1.`
      );
      engine.pushToast(`${tramId} ne marquera pas l’arrêt à ${nextSt.name}.`, 'INFO');
      audioEngine.playRadioChirp(false);
      return;
    }

    const opp = engine.oppositeTrams.find((o) => o.id === tramId);
    if (opp) {
      if ((opp.turnaroundPhase ?? 'NONE') !== 'NONE') {
        engine.pushToast(`Impossible : ${tramId} est en cours de retournement au terminus.`, 'WARNING');
        return;
      }
      if (opp.skipNextStop) {
        opp.skipNextStop = false;
        opp.skipTargetStationId = null;
        opp.skipTargetStationName = null;
        engine.sielCache.clear();
        engine.logPccDecision('MANUAL', `Annulation saut arrêt · ${tramId}`, 'Desserte normale rétablie sur Voie 2.');
        engine.pushToast(`Saut d’arrêt annulé sur ${tramId}.`, 'INFO');
        return;
      }
      const termS = opp.provisionalShortTurnS ?? 0;
      let nextSt: RouteStation | null = null;
      for (let i = engine.stations.length - 1; i >= 0; i--) {
        const st = engine.stations[i];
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
        engine.pushToast(`Aucun arrêt intermédiaire à sauter devant ${tramId}.`, 'WARNING');
        return;
      }
      opp.skipNextStop = true;
      opp.skipTargetStationId = nextSt.id;
      opp.skipTargetStationName = nextSt.name;
      engine.sielCache.clear();
      engine.logPccDecision(
        'MANUAL',
        `Saut arrêt · ${tramId} (${nextSt.name})`,
        `Passage sans arrêt à ${nextSt.name} ordonné sur Voie 2.`
      );
      engine.pushToast(`${tramId} ne marquera pas l’arrêt à ${nextSt.name}.`, 'INFO');
      audioEngine.playRadioChirp(false);
    }
  }

export function pccManualSetTramProvisionalTerminusImpl(engine: TramSimulationEngine, tramId: string, stationId: string | null) {
    if (tramId === 'PLAYER') {
      if (!stationId) {
        if (!engine.playerShortTurnStationId) return;
        engine.playerShortTurnStationId = null;
        const lineTermSt = engine.getLineTerminusStation();
        const platStartS = lineTermSt.s - 46;
        engine.terminusSwitch = {
          id: `term-sw-${lineTermSt.id}`,
          name: `Aiguille Terminus ${lineTermSt.name}`,
          s: platStartS - 50,
          switchStartS: platStartS - 30,
          switchEndS: platStartS,
          aspect: engine.pccRegulation.mode === 'PROVISIONAL_TERMINUS' ? 'ORANGE_DIAGONAL' : 'GREEN_VERTICAL',
          occupiedTimer: 0,
          directToDeparture: engine.pccRegulation.mode === 'PROVISIONAL_TERMINUS',
          violationLogged: false,
        };
        engine.terminusApproachRolled = engine.pccRegulation.mode === 'PROVISIONAL_TERMINUS';
        engine.restoreLineOriginSwitchGeometry();
        engine.telemetry.totalStations =
          engine.tram.activeCab === 'A'
            ? lineTermSt.order
            : engine.stations.length;
        engine.sielCache.clear();
        engine.logPccDecision(
          'MANUAL',
          'Levée TP individuel · Rame Joueur',
          `Rame replacée jusqu’au terminus ${lineTermSt.name}.`
        );
        engine.pushToast('Terminus provisoire individuel levé sur votre rame.', 'INFO');
        audioEngine.playRadioChirp(false);
        return;
      }

      const target = engine.stationById.get(stationId);
      if (!target) return;
      if (engine.tram.activeCab === 'A') {
        if (target.s <= engine.tram.s + 35 || target.order >= engine.stations.length) {
          engine.pushToast(
            `Impossible de placer un terminus provisoire derrière votre rame (${target.name}).`,
            'WARNING'
          );
          return;
        }
      } else {
        if (target.s - 45 >= engine.tram.s - 35 || target.order <= 1) {
          engine.pushToast(
            `Impossible de placer un terminus provisoire derrière votre rame (${target.name}).`,
            'WARNING'
          );
          return;
        }
      }

      engine.playerShortTurnStationId = target.id;
      if (engine.tram.activeCab === 'A') {
        const platStartS = target.s - 46;
        engine.terminusSwitch = {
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
        engine.terminusApproachRolled = true;
        engine.terminusSwitchNotified = false;
        engine.telemetry.totalStations = target.order;
      } else {
        engine.originSwitch = {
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
        engine.originApproachRolled = true;
        engine.originSwitchNotified = false;
        engine.telemetry.totalStations = Math.max(1, engine.stations.length - target.order + 1);
      }
      engine.sielCache.clear();
      engine.logPccDecision(
        'MANUAL',
        `TP individuel · Rame Joueur → ${target.name}`,
        `Retournement partiel programmé uniquement pour votre rame à ${target.name}.`
      );
      engine.pushToast(`Terminus provisoire individuel fixé à ${target.name} pour votre rame.`, 'WARNING');
      engine.triggerAnnouncement(
        `Information voyageurs : exceptionnellement, ce tramway a pour terminus ${target.name}.`,
        'ALERT'
      );
      audioEngine.playRadioChirp(true);
      return;
    }

    const ahead = engine.aheadTrams.find((a) => a.id === tramId);
    if (ahead) {
      if (!stationId) {
        ahead.shortTurnStationId = null;
        ahead.shortTurnStationName = null;
        ahead.provisionalShortTurnS = null;
        ahead.useDiagonalTurnout = false;
        ahead.turnoutTargetS = null;
        ahead.destinationLabel = engine.getCanonicalForwardDest();
        engine.sielCache.clear();
        engine.logPccDecision('MANUAL', `Levée TP individuel · ${tramId}`, 'Mission rétablie jusqu’au terminus normal.');
        engine.pushToast(`Terminus provisoire individuel annulé sur ${tramId}.`, 'INFO');
        audioEngine.playRadioChirp(false);
        return;
      }
      const target = engine.stationById.get(stationId);
      if (!target || target.s <= ahead.s + 25 || target.order >= engine.stations.length) {
        engine.pushToast(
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
      ahead.destinationLabel = `Terminus prov. ${engine.getCanonicalStationDest(target)}`;
      engine.sielCache.clear();
      engine.logPccDecision(
        'MANUAL',
        `TP individuel · ${tramId} → ${target.name}`,
        `Retournement partiel Voie 1→Voie 2 à ${target.name} uniquement pour ${tramId}.`
      );
      engine.pushToast(`TP individuel à ${target.name} appliqué à ${tramId}.`, 'INFO');
      audioEngine.playRadioChirp(true);
      return;
    }

    const opp = engine.oppositeTrams.find((o) => o.id === tramId);
    if (opp) {
      if (!stationId) {
        opp.shortTurnStationId = null;
        opp.shortTurnStationName = null;
        opp.provisionalShortTurnS = null;
        opp.useDiagonalTurnout = false;
        opp.turnoutTargetS = null;
        opp.destinationLabel = engine.getCanonicalReverseDest();
        engine.sielCache.clear();
        engine.logPccDecision('MANUAL', `Levée TP individuel · ${tramId}`, 'Mission rétablie jusqu’au terminus normal.');
        engine.pushToast(`Terminus provisoire individuel annulé sur ${tramId}.`, 'INFO');
        audioEngine.playRadioChirp(false);
        return;
      }
      const target = engine.stationById.get(stationId);
      if (!target || target.s - 45 >= opp.s - 25 || target.order <= 1) {
        engine.pushToast(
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
      opp.destinationLabel = `Terminus prov. ${engine.getCanonicalStationDest(target)}`;
      engine.sielCache.clear();
      engine.logPccDecision(
        'MANUAL',
        `TP individuel · ${tramId} → ${target.name}`,
        `Retournement partiel Voie 2→Voie 1 à ${target.name} uniquement pour ${tramId}.`
      );
      engine.pushToast(`TP individuel à ${target.name} appliqué à ${tramId}.`, 'INFO');
      audioEngine.playRadioChirp(true);
    }
  }

export function pccManualToggleLocalInterruptionImpl(engine: TramSimulationEngine) {
    if (
      engine.pccRegulation.mode === 'TRAFFIC_INTERRUPTED' &&
      engine.interruptionZoneMinS !== null &&
      engine.interruptionZoneMaxS !== null
    ) {
      engine.pccRegulation.mode = 'NORMAL';
      engine.pccRegulation.reason = null;
      engine.pccRegulation.interruptionRemainingSec = 0;
      engine.pccRegulation.interruptionHoldSignalId = null;
      engine.pccRegulation.interruptionElements = [];
      engine.clearLocalInterruptionState();
      engine.interruptionResumeSimSec = null;
      if (engine.activeIncident?.startsWith('TRAFIC INTERROMPU')) {
        engine.activeIncident = null;
      }
      engine.logPccDecision(
        'MANUAL',
        'Levée coupure locale parcelle',
        'Section réouverte et suppression des retournements provisoires.'
      );
      engine.pushToast('Coupure locale levée : reprise normale sur la section.', 'INFO');
      engine.triggerAnnouncement(
        `Information trafic : la circulation reprend normalement sur l’ensemble de la ligne ${engine.lineId}.`,
        'ALERT'
      );
      audioEngine.playRadioChirp(false);
    } else {
      const durSec = 900;
      const atPlat = engine.findPlatformAtTram();
      const nearSt =
        atPlat ??
        engine.stations.find((st) => st.s >= engine.tram.s - 25) ??
        engine.stations[0];
      const sectorLabel = nearSt?.name ?? `Ligne ${engine.lineId}`;
      engine.triggerLocalParcelleInterruption(
        `Coupure locale PCC · ${sectorLabel}`,
        engine.tram.s,
        durSec,
        `Zone coupée PCC (${sectorLabel})`
      );
      engine.pushToast(
        `Coupure locale activée sur la parcelle (${sectorLabel}). Retournements en diagonale engagés.`,
        'CRITICAL'
      );
      engine.triggerAnnouncement(
        `Attention voyageurs : suite à un incident sur cette section, le trafic est interrompu localement autour de ${sectorLabel}.`,
        'ALERT'
      );
      audioEngine.playRadioChirp(true);
    }
  }

export function pccToggleStationSectionInterruptionImpl(engine: TramSimulationEngine, stationId: string) {
    const st = engine.stationById.get(stationId);
    if (!st) return;

    const alreadyCutHere =
      engine.pccRegulation.mode === 'TRAFFIC_INTERRUPTED' &&
      engine.interruptionZoneMinS !== null &&
      engine.interruptionZoneMaxS !== null &&
      st.s >= engine.interruptionZoneMinS - 65 &&
      st.s <= engine.interruptionZoneMaxS + 65;

    if (alreadyCutHere) {
      engine.pccRegulation.mode = 'NORMAL';
      engine.pccRegulation.reason = null;
      engine.pccRegulation.interruptionRemainingSec = 0;
      engine.pccRegulation.interruptionHoldSignalId = null;
      engine.pccRegulation.interruptionElements = [];
      engine.clearLocalInterruptionState();
      engine.interruptionResumeSimSec = null;
      if (engine.activeIncident?.startsWith('TRAFIC INTERROMPU')) {
        engine.activeIncident = null;
      }
      engine.logPccDecision(
        'MANUAL',
        `Réouverture section · ${st.name}`,
        `Coupure partielle levée autour de ${st.name} ; reprise des liaisons normales.`
      );
      engine.pushToast(`Section autour de ${st.name} réouverte au trafic.`, 'INFO');
      engine.triggerAnnouncement(
        `Information trafic : la circulation reprend normalement autour de ${st.name} sur la ligne ${engine.lineId}.`,
        'ALERT'
      );
      audioEngine.playRadioChirp(false);
      return;
    }

    const durSec = 900;
    engine.triggerLocalParcelleInterruption(
      `Coupure partielle PCC · ${st.name}`,
      st.s,
      durSec,
      `Section fermée (${st.name})`
    );
    engine.pushToast(
      `Section interrompue autour de ${st.name} : retournements provisoires engagés de part et d’autre.`,
      'CRITICAL'
    );
    engine.triggerAnnouncement(
      `Attention voyageurs : le trafic est momentanément interrompu au secteur ${st.name}. Des terminus provisoires sont mis en place de part et d’autre.`,
      'ALERT'
    );
    audioEngine.playRadioChirp(true);
  }

export function pccSetStationClosedImpl(engine: TramSimulationEngine, stationId: string, closed?: boolean) {
    const st = engine.stationById.get(stationId);
    if (!st) return;
    const isFinalOrig = st.order === 1;
    const isFinalTerm = st.order === engine.stations.length;
    if (isFinalOrig || isFinalTerm) {
      engine.pushToast(
        `Impossible de fermer le terminus principal ${st.name} aux arrêts.`,
        'WARNING'
      );
      return;
    }
    const nextClosed = closed !== undefined ? closed : !engine.closedStationIds.has(stationId);
    if (nextClosed) {
      engine.closedStationIds.add(stationId);
      engine.logPccDecision(
        'MANUAL',
        `Fermeture station · ${st.name}`,
        'Passage sans arrêt de toutes les rames et affichage SIEL fermé.'
      );
      engine.pushToast(`Station ${st.name} fermée : passage sans arrêt des rames.`, 'WARNING');
      engine.triggerAnnouncement(
        `Information voyageurs : la station ${st.name} est temporairement fermée, aucun arrêt ne sera effectué.`,
        'ALERT'
      );
    } else {
      engine.closedStationIds.delete(stationId);
      engine.logPccDecision(
        'MANUAL',
        `Réouverture station · ${st.name}`,
        'Desserte commerciale normale rétablie.'
      );
      engine.pushToast(`Station ${st.name} réouverte à la desserte.`, 'INFO');
    }
    engine.sielCache.clear();
    audioEngine.playRadioChirp(nextClosed);
  }

export function pccStationHoldActionImpl(engine: TramSimulationEngine, stationId: string, action: 'HOLD_60' | 'RELEASE') {
    const st = engine.stationById.get(stationId);
    if (!st) return;
    let count = 0;

    if (Math.abs(engine.tram.s - st.s) <= 65 || Math.abs(engine.tram.s - (st.s - 45)) <= 65) {
      engine.pccManualHoldOrReleaseTram('PLAYER', action);
      count++;
    }
    for (const a of engine.aheadTrams) {
      if (Math.abs(a.s - st.s) <= 65) {
        engine.pccManualHoldOrReleaseTram(a.id, action);
        count++;
      }
    }
    for (const o of engine.oppositeTrams) {
      if (Math.abs(o.s - (st.s - 45)) <= 65 || Math.abs(o.s - st.s) <= 65) {
        engine.pccManualHoldOrReleaseTram(o.id, action);
        count++;
      }
    }

    if (action === 'HOLD_60') {
      engine.stationSignalOverrides.set(stationId, 'HOLD_RED');
      engine.logPccDecision(
        'MANUAL',
        `Retenue station · ${st.name}`,
        `Maintien à quai (+60 s) et signal de sortie maintenu fermé (${count} rame(s)).`
      );
      engine.pushToast(`Retenue +60 s et signal bloqué appliqués à ${st.name}.`, 'WARNING');
    } else {
      if (engine.stationSignalOverrides.get(stationId) === 'HOLD_RED') {
        engine.stationSignalOverrides.delete(stationId);
      }
      engine.logPccDecision(
        'MANUAL',
        `Libération station · ${st.name}`,
        `Retenues à quai et blocage signal levés (${count} rame(s)).`
      );
      engine.pushToast(`Libération des rames à ${st.name}.`, 'INFO');
    }
    engine.sielCache.clear();
    audioEngine.playRadioChirp(action === 'HOLD_60');
  }

export function pccStationSignalControlImpl(engine: TramSimulationEngine, stationId: string, mode: 'AUTO' | 'FORCE_OPEN' | 'HOLD_RED') {
    const st = engine.stationById.get(stationId);
    if (!st) return;
    if (mode === 'AUTO') {
      engine.stationSignalOverrides.delete(stationId);
      engine.logPccDecision(
        'MANUAL',
        `Signaux Auto · ${st.name}`,
        'Signalisation entrée/sortie de station remise en gestion automatique SAC.'
      );
      engine.pushToast(`Signaux de ${st.name} rétablis en mode automatique.`, 'INFO');
    } else if (mode === 'FORCE_OPEN') {
      engine.stationSignalOverrides.set(stationId, 'FORCE_OPEN');
      engine.logPccDecision(
        'MANUAL',
        `Ouverture forcée · ${st.name}`,
        'Signaux entrée/sortie de station forcés à voie libre.'
      );
      engine.pushToast(`Signaux de ${st.name} forcés au vert.`, 'INFO');
    } else {
      engine.stationSignalOverrides.set(stationId, 'HOLD_RED');
      engine.logPccDecision(
        'MANUAL',
        `Maintien rouge · ${st.name}`,
        'Signaux de protection maintenus fermés (barre horizontale) en station.'
      );
      engine.pushToast(`Signaux de ${st.name} maintenus fermés.`, 'WARNING');
    }
    engine.updateIntersections(0);
    engine.sielCache.clear();
    audioEngine.playRadioChirp(mode === 'HOLD_RED');
  }

export function pccStationCrowdActionImpl(
  engine: TramSimulationEngine,
  stationId: string,
  action: 'EVACUATE' | 'SURGE',
  direction: 'DIR1' | 'DIR2' | 'BOTH' = 'BOTH'
) {
    const st = engine.stationById.get(stationId);
    if (!st) return;
    const dir1Name = engine.getCanonicalForwardDest();
    const dir2Name = engine.getCanonicalReverseDest();
    const dirLabel =
      direction === 'DIR1'
        ? `dir. ${dir1Name}`
        : direction === 'DIR2'
          ? `dir. ${dir2Name}`
          : 'les 2 directions';
    const applyDir1 = direction === 'DIR1' || direction === 'BOTH';
    const applyDir2 = direction === 'DIR2' || direction === 'BOTH';

    if (action === 'EVACUATE') {
      if (applyDir1) st.platformPassengers = 0;
      if (applyDir2) st.oppositePlatformPassengers = 0;
      engine.refreshStationDynamicMeta(st);
      engine.logPccDecision(
        'MANUAL',
        `Évacuation quai · ${st.name}`,
        `Quai évacué (${dirLabel}) par les équipes d’exploitation.`
      );
      engine.pushToast(`Quai de ${st.name} évacué (${dirLabel}).`, 'INFO');
    } else {
      if (applyDir1) {
        st.platformPassengers = Math.min(360, (st.platformPassengers ?? 0) + 65);
      }
      if (applyDir2) {
        st.oppositePlatformPassengers = Math.min(360, (st.oppositePlatformPassengers ?? 0) + 65);
      }
      engine.refreshStationDynamicMeta(st);
      const countText = `${st.platformPassengers} / ${st.oppositePlatformPassengers ?? 0} voy.`;
      engine.logPccDecision(
        'MANUAL',
        `Affluence accrue · ${st.name}`,
        `+65 voyageurs ajoutés (${dirLabel}) → ${countText}`
      );
      engine.pushToast(
        `Affluence injectée à ${st.name} (${dirLabel}) : ${countText}`,
        'WARNING'
      );
    }
    engine.sielCache.clear();
  }

export function pccStationAnnouncementImpl(engine: TramSimulationEngine, stationId: string, preset: 'PERTURBATION' | 'RETARD' | 'EVACUATION' | 'NORMAL') {
    const st = engine.stationById.get(stationId);
    if (!st) return;
    let msg = '';
    if (preset === 'PERTURBATION') {
      msg = `Information station ${st.name} : suite à un incident d’exploitation, la circulation est perturbée sur la ligne ${engine.lineId}.`;
    } else if (preset === 'RETARD') {
      msg = `Annonce quai ${st.name} : des retards ponctuels sont à prévoir. Merci de votre patience.`;
    } else if (preset === 'EVACUATION') {
      msg = `Attention en station ${st.name} : nous vous demandons d’évacuer immédiatement les quais sur instruction du poste de commandement.`;
    } else {
      msg = `Information station ${st.name} : le trafic redevient normal sur la ligne ${engine.lineId}.`;
    }
    engine.triggerAnnouncement(msg, 'ALERT');
    const stSource: SpeechSourceSpec = {
      kind: 'STATION_PA',
      worldS: st.s,
      worldX: -5.4,
      maxDistM: 130,
    };
    audioEngine.speakAnnouncement(msg, true, false, 0.95, stSource);
    engine.logPccDecision('MANUAL', `Annonce quai · ${st.name}`, msg);
    engine.pushToast(`Annonce diffusée sur les quais de ${st.name}.`, 'INFO');
  }

export function pccStationIncidentActionImpl(engine: TramSimulationEngine, stationId: string, kind: 'BAGAGE_OUBLIE' | 'MALAISE_VOYAGEUR' | 'DEFAUT_SIGNAL' | 'CLEAR') {
    const st = engine.stationById.get(stationId);
    if (!st) return;
    if (kind === 'CLEAR') {
      engine.stationIncidents.delete(stationId);
      for (const ix of engine.intersections) {
        if (ix.stationId === stationId) {
          ix.faultTimer = 0;
          ix.faultReason = null;
          ix.faultMode = null;
          ix.faultRuleWarned = false;
          ix.faultFullStopMade = false;
        }
      }
      if (engine.stationSignalOverrides.get(stationId) === 'HOLD_RED') {
        engine.stationSignalOverrides.delete(stationId);
      }
      engine.visibleIncidents = engine.visibleIncidents.filter(
        (sc) => Math.abs(sc.s - st.s) > 45 || sc.kind === 'CRASH_DEBRIS'
      );
      engine.sielCache.clear();
      engine.logPccDecision('MANUAL', `Fin d’incident · ${st.name}`, 'Incident local levé en station.');
      engine.pushToast(`Incident levé en station ${st.name}.`, 'INFO');
      audioEngine.playRadioChirp(false);
      return;
    }

    if (kind === 'BAGAGE_OUBLIE') {
      engine.stationIncidents.set(stationId, 'Bagage oublié en station');
      engine.visibleIncidents.push({
        id: `st-inc-${engine.bannerSeq++}`,
        incidentKind: 'COLIS_SUSPECT',
        kind: 'POLICE_INTERVENTION',
        s: st.s + 6,
        lateralX: -5.2,
        phase: 'CLEARING',
        remainingSec: 240,
        totalSec: 240,
        label: `Périmètre sécurité · ${st.name}`,
      });
      engine.triggerLocalParcelleInterruption(
        `Bagage oublié · ${st.name}`,
        st.s,
        900,
        `Bagage suspect (${st.name})`
      );
      engine.pushToast(`Bagage oublié déclenché à ${st.name} : section interrompue.`, 'CRITICAL');
      engine.triggerAnnouncement(
        `Attention voyageurs : en raison d’un bagage oublié à ${st.name}, le trafic est interrompu dans ce secteur.`,
        'ALERT'
      );
    } else if (kind === 'MALAISE_VOYAGEUR') {
      engine.stationIncidents.set(stationId, 'Malaise voyageur · Secours sur quai');
      engine.visibleIncidents.push({
        id: `st-inc-${engine.bannerSeq++}`,
        incidentKind: 'MALAISE_VOYAGEUR',
        kind: 'SAMU_AMBULANCE',
        s: st.s - 4,
        lateralX: -5.2,
        phase: 'CLEARING',
        remainingSec: 120,
        totalSec: 120,
        label: `Secours SAMU · ${st.name}`,
      });
      engine.pccStationHoldAction(stationId, 'HOLD_60');
      engine.pushToast(`Malaise voyageur signalé à ${st.name} (secours sur quai).`, 'WARNING');
      engine.triggerAnnouncement(
        `Information trafic : intervention des secours pour un malaise voyageur en station ${st.name}.`,
        'ALERT'
      );
    } else if (kind === 'DEFAUT_SIGNAL') {
      engine.stationIncidents.set(stationId, 'Défaut signalisation en station');
      for (const ix of engine.intersections) {
        if (ix.stationId === stationId) {
          ix.faultTimer = 45;
          ix.faultMode = rollR17FaultMode();
          ix.faultRuleWarned = false;
          ix.faultFullStopMade = false;
          ix.faultReason =
            ix.faultMode === 'DARK'
              ? `Signal R17 éteint PCC (${st.name})`
              : `Disque clignotant PCC (${st.name})`;
        }
      }
      engine.pushToast(`Défaut de signalisation injecté à ${st.name} (45 s).`, 'WARNING');
    }
    engine.sielCache.clear();
    audioEngine.playRadioChirp(true);
  }

export function pccTramExtraActionImpl(engine: TramSimulationEngine, tramId: string, action: 'HOLD_30' | 'EVACUATE_HLP' | 'RADIO_CALL') {
    const now = engine.telemetry.simTimeSec;
    if (action === 'HOLD_30') {
      if (tramId === 'PLAYER') {
        if (engine.tram.returnDepartureSimSec != null && engine.tram.terminusPhase !== 'NONE') {
          engine.tram.returnDepartureSimSec += 30;
          engine.tram.departureCountdownSec = Math.max(
            0,
            Math.round(engine.tram.returnDepartureSimSec - now)
          );
        } else {
          engine.pccRegulation.holdUntilNotice = true;
          engine.pccRegulation.holdReason = 'Ordre manuel PCC (+30 s)';
          engine.pccRegulation.holdRemainingSec += 30;
        }
        engine.logPccDecision('MANUAL', 'Retenue +30 s · Rame Joueur', 'Temporisation courte appliquée.');
        engine.pushToast('PCC Régulation : Retenue +30 s appliquée à votre rame.', 'WARNING');
      } else {
        const ai =
          engine.aheadTrams.find((a) => a.id === tramId) ??
          engine.oppositeTrams.find((o) => o.id === tramId);
        if (ai) {
          if (ai.returnDepartureSimSec != null && (ai.turnaroundPhase ?? 'NONE') !== 'NONE') {
            ai.returnDepartureSimSec += 30;
          } else {
            ai.dwellTimer = Math.max(ai.dwellTimer, 0) + 30;
          }
          ai.plannedHoldSec = (ai.plannedHoldSec ?? 0) + 30;
          ai.delayedReason = 'Régulation PCC : retenue +30 s';
          engine.logPccDecision('MANUAL', `Retenue +30 s · ${tramId}`, 'Temporisation courte appliquée.');
          engine.pushToast(`Rame ${tramId} retenue +30 s par le PCC.`, 'INFO');
        }
      }
      audioEngine.playRadioChirp(true);
      return;
    }

    if (action === 'EVACUATE_HLP') {
      if (tramId === 'PLAYER') {
        engine.evacuatedEmptyRun = !engine.evacuatedEmptyRun;
        if (engine.evacuatedEmptyRun) {
          engine.tram.passengerCount = 0;
          engine.logPccDecision('MANUAL', 'Évacuation HLP · Rame Joueur', 'Rame vidée, mise en haut-le-pied (sans voyageurs).');
          engine.pushToast('Rame Joueur passée en HLP (évacuation voyageurs).', 'WARNING');
          engine.triggerAnnouncement(
            'Information voyageurs : ce tramway ne prend plus de voyageurs. Merci de descendre à quai.',
            'ALERT'
          );
        } else {
          engine.logPccDecision('MANUAL', 'Reprise commerciale · Rame Joueur', 'Rame replacée en service voyageurs.');
          engine.pushToast('Rame Joueur remise en service commercial.', 'INFO');
        }
      } else {
        const ai =
          engine.aheadTrams.find((a) => a.id === tramId) ??
          engine.oppositeTrams.find((o) => o.id === tramId);
        if (ai) {
          const makeHlp = ai.destinationLabel !== 'HLP · Sans voyageurs';
          if (makeHlp) {
            ai.passengerCount = 0;
            ai.destinationLabel = 'HLP · Sans voyageurs';
            ai.delayedReason = 'Rame évacuée HLP par PCC';
            engine.logPccDecision('MANUAL', `Évacuation HLP · ${tramId}`, 'Voyageurs débarqués, rame sans service commercial.');
            engine.pushToast(`${tramId} évacuée en haut-le-pied (HLP).`, 'WARNING');
          } else {
            ai.destinationLabel = engine.aheadTrams.some((a) => a.id === tramId)
              ? engine.getCanonicalForwardDest()
              : engine.getCanonicalReverseDest();
            ai.delayedReason = null;
            engine.logPccDecision('MANUAL', `Reprise commerciale · ${tramId}`, 'Rame remise en service voyageurs.');
            engine.pushToast(`${tramId} remise en service voyageurs.`, 'INFO');
          }
        }
      }
      engine.sielCache.clear();
      audioEngine.playRadioChirp(true);
      return;
    }

    if (action === 'RADIO_CALL') {
      if (tramId === 'PLAYER') {
        engine.callPcc(false);
      } else {
        engine.pccMessage = {
          id: engine.bannerSeq++,
          text: getPccRadioAckMessage(tramId),
          expiresAt: now + 7,
        };
        engine.logPccDecision('MANUAL', `Appel radio · ${tramId}`, 'Contrôle radio effectué avec le conducteur.');
        engine.pushToast(`Liaison radio établie avec ${tramId}.`, 'INFO');
        audioEngine.playRadioChirp(false);
      }
    }
  }

export function pccManualToggleTrafficInterruptionImpl(engine: TramSimulationEngine) {
    if (engine.pccRegulation.mode === 'TRAFFIC_INTERRUPTED') {
      engine.pccRegulation.mode = 'NORMAL';
      engine.pccRegulation.reason = null;
      engine.pccRegulation.interruptionRemainingSec = 0;
      engine.pccRegulation.interruptionHoldSignalId = null;
      engine.pccRegulation.interruptionElements = [];
      engine.clearLocalInterruptionState();
      engine.interruptionResumeSimSec = null;
      engine.tram.damaged = false;
      engine.tram.damagedWorldEnd = undefined;
      for (const a of engine.aheadTrams) { if (a.damaged) { a.damaged = false; a.damagedWorldEnd = undefined; a.delayTimer = 0; a.delayedReason = null; } }
      for (const o of engine.oppositeTrams) { if (o.damaged) { o.damaged = false; o.damagedWorldEnd = undefined; o.delayTimer = 0; o.delayedReason = null; } }
      engine.visibleIncidents = engine.visibleIncidents.filter((v) => v.kind !== 'CRASH_DEBRIS');
      if (engine.activeIncident?.startsWith('TRAFIC INTERROMPU')) {
        engine.activeIncident = null;
      }
      engine.logPccDecision('MANUAL', 'Reprise manuelle du trafic', 'Interruption générale levée par le régulateur PCC.');
      engine.pushToast('Reprise générale du trafic ordonnée par le PCC.', 'INFO');
      engine.triggerAnnouncement(`Information trafic : le trafic reprend progressivement sur l’ensemble de la ligne ${engine.lineId}.`, 'ALERT');
      audioEngine.playRadioChirp(false);
    } else {
      const durationSec = 1200;
      engine.clearLocalInterruptionState();
      engine.interruptionResumeSimSec = engine.telemetry.simTimeSec + durationSec;
      engine.pccRegulation = {
        ...engine.pccRegulation,
        mode: 'TRAFFIC_INTERRUPTED',
        reason: 'Interruption générale décidée depuis PCC',
        interruptionRemainingSec: durationSec,
        interruptionHoldSignalId: null,
        interruptionElements: [],
        disruptionAnnouncedCount: engine.pccRegulation.disruptionAnnouncedCount + 1,
      };
      engine.logPccDecision('MANUAL', `Interruption générale ${engine.lineId}`, 'Toutes les rames maintenues à l’arrêt en sécurité.');
      engine.pushToast(`Interruption générale du trafic ${engine.lineId} activée.`, 'CRITICAL');
      engine.triggerAnnouncement(`Attention voyageurs : le trafic est momentanément interrompu sur l’ensemble de la ligne ${engine.lineId}.`, 'ALERT');
      audioEngine.playRadioChirp(true);
    }
  }

export function pccManualClearDisruptionsImpl(engine: TramSimulationEngine) {
    engine.clearAllSandboxIncidents();
    engine.logPccDecision(
      'MANUAL',
      'Remise à zéro incidents',
      'Retenues, défauts signaux et messages de perturbation effacés.'
    );
  }
