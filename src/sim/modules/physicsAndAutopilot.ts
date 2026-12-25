/**
 * Rôle : Exécute la physique longitudinale du tramway (traction, freinage, adhérence, éco-conduite, mouvement cabine), le pilotage automatique et l'ordonnancement d'un pas de simulation conduite.
 * Lit : engine (tram, weather, segments, stations, intersections, aheadTrams, oppositeTrams), weatherManager, collisionProcedure, doorBlockingModel, t9LineData, lineRegistry.
 * Modifie : engine.tram (vitesse, position s, accélération, énergie kWh, patinage/enrayage), engine.cabMotion, engine.telemetry et déclenche les sous-mises à jour IA/feux/collisions.
 * Ne doit pas : Dessiner sur un canvas ni manipuler React ; attention : importe runtime nextStationConn depuis ../tramEngine (dépendance circulaire connue).
 */
import { nextStationConn, type TramSimulationEngine } from '../tramEngine';
import { evaluateStationPassThroughRules } from '../collisionProcedure';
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
  applyCruiseControlLimit,
  applyTouristLuggageRiskBoost,
  evaluatePowerSectionEntry,
  isSwitchFaultBlockingAhead,
  shouldTriggerKvbOverspeedWarning,
  stepPmrRampSystem,
  stepWindshieldFogLevel,
} from '../tramTrainSystems';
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
  computeDoorBlockProbability,
  selectBlockedDoorIndices,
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

export function stepDrivingSimulationImpl(engine: TramSimulationEngine, dt: number, worldAiDt: number, tramAiDt: number, clockMult: number, isFastScale: boolean) {
    // 2b-bis. Pilote automatique optionnel sur la rame du joueur (en conduite ou en voyageur libre)
    if (engine.sandbox.aiPlayerTramAutopilot) {
      engine.updatePlayerTramAutopilot(dt);
    }

    // 2c. Accumulation dynamique des voyageurs sur tous les quais (découplée à 10 Hz max, sans impact IA)
    if (worldAiDt > 0) {
      engine.passengerTickAccum += worldAiDt * clockMult;
      if (engine.passengerTickAccum >= 0.1) {
        const paxDt = engine.passengerTickAccum;
        engine.passengerTickAccum = 0;
        engine.updateStationPassengers(paxDt);
      }
    }

    // 3. Door state machine, crowd dwell & passenger obstruction incident + auto-clear delay
    const atStation = engine.findPlatformAtTram();
    const activeTermSt = engine.getActiveTerminusStation();
    const isArrivalTermStop =
      atStation !== null &&
      !engine.tram.onDepartureTrack &&
      ((atStation.id === activeTermSt.id && engine.tram.activeCab === 'A') ||
        ((atStation.order === 1 || atStation.id === engine.playerShortTurnStationId) &&
          engine.tram.activeCab === 'B'));

    // Déclenchement d'une prise en charge en station différée (malaise / bagage) dès l'arrêt complet à quai
    if (
      engine.pendingStationIntervention &&
      atStation &&
      Math.abs(engine.tram.speedKmh) < 1.2
    ) {
      const pending = engine.pendingStationIntervention;
      const targetSt = engine.stations.find((s) => s.id === pending.stationId);
      if (atStation.id === pending.stationId || (targetSt && atStation.s >= targetSt.s)) {
        const side = engine.getPlatformSideForActiveCab(atStation);
        const dur = pending.holdSec;
        engine.pendingStationIntervention = null;
        engine.radioIncidentHoldTimer = dur;
        engine.radioIncidentHoldReason = `${pending.title} — prise en charge à ${atStation.name}`;
        if (engine.tram.doorState === 'CLOSED') {
          engine.toggleDoors(side, engine.sandbox.aiPlayerTramAutopilot);
        }
        if (pending.incidentKind === 'MALAISE_VOYAGEUR') {
          if (pending.optionId === 'samu-quai') {
            engine.visibleIncidents.push({
              id: `resp-samu-${engine.bannerSeq++}`,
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
          engine.visibleIncidents.push({
            id: `resp-med-${engine.bannerSeq++}`,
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
            engine.visibleIncidents.push({
              id: `resp-pol-${engine.bannerSeq++}`,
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
          engine.visibleIncidents.push({
            id: `resp-bag-${engine.bannerSeq++}`,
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
        if (engine.tram.controlMode === 'DRIVING') {
          audioEngine.playRadioChirp(false);
        }
        engine.pushToast(
          `Prise en charge en station ${atStation.name} (${Math.ceil(dur)} s) — secours présents à quai.`,
          'INFO'
        );
      }
    }

    // 3b-pre. Décompte des temporisateurs individuels des portes (busy / demande voyageurs / fermeture auto)
    if (engine.doorDemandCooldownSec > 0) {
      engine.doorDemandCooldownSec = Math.max(0, engine.doorDemandCooldownSec - dt);
    }
    if (engine.doorAutoChimeCooldownSec > 0) {
      engine.doorAutoChimeCooldownSec = Math.max(0, engine.doorAutoChimeCooldownSec - dt);
    }
    for (let d = 0; d < engine.getDoorCount(); d++) {
      if (engine.doorLeftBusyTimers[d] > 0) {
        engine.doorLeftBusyTimers[d] = Math.max(0, engine.doorLeftBusyTimers[d] - dt);
      }
      if (engine.doorRightBusyTimers[d] > 0) {
        engine.doorRightBusyTimers[d] = Math.max(0, engine.doorRightBusyTimers[d] - dt);
      }
    }

    // Demandes individuelles des voyageurs (boutons) lorsque le mode d'ouverture est MANUEL et le côté autorisé
    const doorDemandNow = engine.getDoorDemandActive(atStation);
    if (
      engine.tram.powered &&
      engine.tram.speedKmh <= 0.6 &&
      !engine.tram.doorsLocked &&
      engine.tram.authorizedSide !== null &&
      !engine.tram.doorManualFixNeeded &&
      !engine.pendingLockOnClose &&
      engine.tram.doorOpenMode === 'MANUAL' &&
      !engine.sandbox.aiPlayerTramAutopilot
    ) {
      if (doorDemandNow && engine.doorDemandCooldownSec <= 0) {
        engine.doorDemandCooldownSec = 0.75 + Math.random() * 0.75;
        const authSides: DoorSide[] =
          engine.tram.authorizedSide === 'BOTH' ? ['LEFT', 'RIGHT'] : [engine.tram.authorizedSide];
        for (const authSide of authSides) {
          const iso = authSide === 'LEFT' ? engine.tram.isolatedLeftDoors : engine.tram.isolatedRightDoors;
          const states = authSide === 'LEFT' ? engine.tram.doorLeftStates : engine.tram.doorRightStates;
          const reqs = authSide === 'LEFT' ? engine.tram.doorLeftRequests : engine.tram.doorRightRequests;
          const closedCands: number[] = [];
          for (let d = 0; d < engine.getDoorCount(); d++) {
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
        if (!engine.isSideAuthorized(side)) return;
        const iso = side === 'LEFT' ? engine.tram.isolatedLeftDoors : engine.tram.isolatedRightDoors;
        const states = side === 'LEFT' ? engine.tram.doorLeftStates : engine.tram.doorRightStates;
        const reqs = side === 'LEFT' ? engine.tram.doorLeftRequests : engine.tram.doorRightRequests;
        const busy = side === 'LEFT' ? engine.doorLeftBusyTimers : engine.doorRightBusyTimers;
        const idle = side === 'LEFT' ? engine.doorLeftIdleTimers : engine.doorRightIdleTimers;
        for (let d = 0; d < engine.getDoorCount(); d++) {
          if (reqs[d] && !iso[d] && (states[d] === 'CLOSED' || states[d] === 'CLOSING')) {
            states[d] = 'OPENING';
            reqs[d] = false;
            busy[d] = 1.45;
            idle[d] = 0;
            if (!chimePlayedNow && engine.doorAutoChimeCooldownSec <= 0) {
              chimePlayedNow = true;
              engine.doorAutoChimeCooldownSec = 1.2;
              audioEngine.playDoorChime(false, engine.getPlayerTramSpatialScale(95), engine.sandbox.timeScale);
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
    for (let d = 0; d < engine.getDoorCount(); d++) {
      if (!engine.tram.isolatedLeftDoors[d] && engine.tram.doorLeftOpenings[d] >= 0.55) {
        activeLeftDoors.push(d);
      }
      if (!engine.tram.isolatedRightDoors[d] && engine.tram.doorRightOpenings[d] >= 0.55) {
        activeRightDoors.push(d);
      }
    }
    const anyDoorPassable = activeLeftDoors.length > 0 || activeRightDoors.length > 0;
    const noPaxModeNow = engine.isPlayerNoPassengers();
    if (atStation && anyDoorPassable) {
      if (noPaxModeNow && engine.tram.passengerCount > 0 && engine.activeStopAlightLeft < engine.tram.passengerCount) {
        engine.activeStopAlightLeft = engine.tram.passengerCount;
      }
      const openFactor = Math.min(1, (activeLeftDoors.length + activeRightDoors.length) / 3);
      engine.activeStopPaxFracAccum += dt * (2.2 + 3.0 * openFactor);
      const stepPax = Math.floor(engine.activeStopPaxFracAccum);
      const platSideSign =
        (engine.tram.openSide === 'RIGHT' ? 1 : -1) * (engine.tram.activeCab === 'A' ? 1 : -1);
      if (stepPax > 0) {
        engine.activeStopPaxFracAccum -= stepPax;
        let movedNow = 0;
        let isBoarding = false;
        if (engine.activeStopAlightLeft > 0) {
          const alightNow = Math.min(engine.activeStopAlightLeft, stepPax, engine.tram.passengerCount);
          engine.activeStopAlightLeft -= alightNow;
          engine.tram.passengerCount = Math.max(0, engine.tram.passengerCount - alightNow);
          movedNow = alightNow;
        } else if (
          !isArrivalTermStop &&
          !noPaxModeNow &&
          (engine.tram.activeCab === 'B'
            ? (atStation.oppositePlatformPassengers ?? 0) > 0
            : atStation.platformPassengers > 0)
        ) {
          const freeCap = Math.max(0, engine.tram.maxPassengers - engine.tram.passengerCount);
          const isCabBPlat = engine.tram.activeCab === 'B';
          const availPlatPax = isCabBPlat
            ? (atStation.oppositePlatformPassengers ?? 0)
            : atStation.platformPassengers;
          if (freeCap > 0 && availPlatPax > 0) {
            const boardNow = Math.min(freeCap, availPlatPax, stepPax);
            engine.tram.passengerCount += boardNow;
            if (isCabBPlat) {
              atStation.oppositePlatformPassengers = Math.max(0, availPlatPax - boardNow);
              atStation.lastServedOppSimSec = engine.telemetry.simTimeSec;
            } else {
              atStation.platformPassengers -= boardNow;
              atStation.lastServedSimSec = engine.telemetry.simTimeSec;
              engine.refreshStationDynamicMeta(atStation);
            }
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
          const paxOnActivePlat =
            engine.tram.activeCab === 'B'
              ? (atStation.oppositePlatformPassengers ?? 0)
              : atStation.platformPassengers;
          const paxLeftAfter =
            engine.activeStopAlightLeft +
            (!isArrivalTermStop && !noPaxModeNow ? paxOnActivePlat : 0);
          if (paxLeftAfter > 0 || movedNow > 1) {
            markDoorActivity(activeLeftDoors, engine.doorLeftBusyTimers, engine.doorLeftIdleTimers);
            markDoorActivity(activeRightDoors, engine.doorRightBusyTimers, engine.doorRightIdleTimers);
          }
          // Roulis réaliste de caisse sur les suspensions secondaires lors de la montée / descente
          const weightDir = Math.random() < 0.36 ? -platSideSign : platSideSign;
          const amp = (0.0085 + Math.min(0.009, movedNow * 0.0032)) * (isBoarding ? 1.15 : 0.95);
          engine.paxRollTarget = weightDir * amp;
          engine.paxRollTimer = 0.65;
          engine.rollVel += weightDir * (0.045 + Math.random() * 0.035);
          engine.bounceVel -= (isBoarding ? 0.011 : -0.007) * Math.min(2.5, movedNow);
        }
      }
    }

    const activeBlockedList =
      engine.tram.blockedDoorIndices && engine.tram.blockedDoorIndices.length > 0
        ? engine.tram.blockedDoorIndices
        : engine.tram.blockedDoorIndex !== null
          ? [engine.tram.blockedDoorIndex]
          : [];
    const blockMode = engine.tram.doorBlockMode ?? 'NONE';

    if (activeBlockedList.length > 0 && engine.tram.blockedDoorSide) {
      const bSide = engine.tram.blockedDoorSide;
      const bOpenings = bSide === 'LEFT' ? engine.tram.doorLeftOpenings : engine.tram.doorRightOpenings;
      const bStates = bSide === 'LEFT' ? engine.tram.doorLeftStates : engine.tram.doorRightStates;
      const bSigDelay =
        bSide === 'LEFT' ? engine.doorCloseSignalDelayLeft : engine.doorCloseSignalDelayRight;

      if (blockMode === 'FORCED_TRYING') {
        engine.doorForcedPushTimer -= dt;
        if (engine.doorForcedPushTimer <= 0) {
          if (engine.doorForcedPushWillSucceed) {
            // Forçage réussi : les portes finissent de se fermer et se verrouillent
            for (const idx of activeBlockedList) {
              bStates[idx] = 'CLOSING';
              bSigDelay[idx] = 0;
            }
            engine.tram.blockedDoorIndex = null;
            engine.tram.blockedDoorSide = null;
            engine.tram.blockedDoorIndices = [];
            engine.tram.doorBlockMode = 'NONE';
            engine.tram.doorForceCloseNeeded = false;
            engine.doorBlockedGapByIdx = {};
            engine.activeIncident = null;
            engine.telemetry.incidentsResolved += 1;
          } else {
            // Échec du forçage : les portes se coincent sur leur position jusqu'à ouverture forcée manuelle
            engine.tram.doorBlockMode = 'JAMMED';
            engine.tram.doorForceCloseNeeded = true;
            engine.blockedAutoClearTimer = 0;
            for (const idx of activeBlockedList) {
              bStates[idx] = 'OPEN';
              bSigDelay[idx] = 0;
            }
            const doorCount = engine.getDoorCount();
            const sideChar = bSide === 'LEFT' ? 'G' : 'D';
            const labels = activeBlockedList.map((i) => `${sideChar}${doorCount - i}`).join(', ');
            engine.activeIncident =
              activeBlockedList.length > 1
                ? `Portes ${labels} bloquées`
                : `Porte ${labels} bloquée`;
            const beepScale = engine.getPlayerTramSpatialScale(95);
            if (beepScale > 0.02) audioEngine.playDoorBlockedBeep(beepScale, engine.sandbox.timeScale);
          }
        }
      } else if (blockMode === 'JAMMED') {
        // Les portes restent strictement figées à leur position de blocage (pas de réouverture ni refermeture auto)
        if (atStation) {
          engine.tram.stationDwellProgress = Math.min(
            1,
            engine.tram.stationDwellProgress + dt / Math.max(4, atStation.dwellSeconds)
          );
        }
      } else if (blockMode === 'BOUNCING') {
        // Fermeture normale bloquée : les portes se rouvrent entièrement puis se referment seules 1 s après
        let allFullyOpen = true;
        for (const idx of activeBlockedList) {
          if ((bOpenings[idx] ?? 0) < 0.99) {
            allFullyOpen = false;
            break;
          }
        }
        if (allFullyOpen) {
          engine.tram.doorBlockMode = 'AUTO_RECLOSE';
          engine.doorBlockReopenPhaseTimer = 1.0;
        }
      } else if (blockMode === 'AUTO_RECLOSE') {
        engine.doorBlockReopenPhaseTimer -= dt;
        if (engine.doorBlockReopenPhaseTimer <= 0) {
          // Chaque réouverture après blocage divise la probabilité par 2 sur le même arrêt
          engine.doorReopenCountAtStop += 1;
          engine.tram.blockedDoorIndex = null;
          engine.tram.blockedDoorSide = null;
          engine.tram.blockedDoorIndices = [];
          engine.tram.doorBlockMode = 'NONE';
          engine.tram.doorForceCloseNeeded = false;
          engine.blockedAutoClearTimer = 0;
          engine.doorBlockedGapByIdx = {};
          engine.activeIncident = null;
          engine.beginSideClosing('BOTH', engine.pendingLockOnClose, false);
        }
      } else if (!engine.tram.doorManualFixNeeded && engine.blockedAutoClearTimer > 0) {
        engine.blockedAutoClearTimer -= dt;
        if (engine.blockedAutoClearTimer <= 0) {
          engine.doorReopenCountAtStop += 1;
          engine.tram.blockedDoorIndex = null;
          engine.tram.blockedDoorSide = null;
          engine.tram.blockedDoorIndices = [];
          engine.tram.doorBlockMode = 'NONE';
          engine.tram.doorForceCloseNeeded = false;
          engine.blockedAutoClearTimer = 0;
          engine.doorBlockedGapByIdx = {};
          engine.activeIncident = null;
          engine.beginSideClosing('BOTH', engine.pendingLockOnClose, false);
        }
      }
      if (atStation && blockMode !== 'JAMMED') {
        engine.tram.stationDwellProgress = Math.min(
          1,
          engine.tram.stationDwellProgress + dt / Math.max(4, atStation.dwellSeconds)
        );
      }
    } else {
      if (engine.tram.doorState === 'OPENING') {
        engine.tram.doorTimer = Math.max(0, engine.tram.doorTimer - dt);
        if (engine.tram.doorTimer <= 0) {
          engine.tram.stationDwellProgress = Math.max(engine.tram.stationDwellProgress, 0.12);
        }
      }
      if (engine.tram.doorState === 'OPEN' || engine.tram.doorState === 'OPENING') {
        engine.doorOpenDurationAtStopSec += dt;
        if (atStation) {
          const activePlatPax =
            engine.tram.activeCab === 'B'
              ? (atStation.oppositePlatformPassengers ?? 0)
              : atStation.platformPassengers;
          const boardingDone =
            isArrivalTermStop || noPaxModeNow
              ? engine.activeStopAlightLeft <= 0
              : activePlatPax === 0 ||
                engine.tram.passengerCount >= engine.tram.maxPassengers;
          const speedMult = boardingDone ? 0.95 : 0.56;
          engine.tram.stationDwellProgress = Math.min(
            1,
            engine.tram.stationDwellProgress + (dt * speedMult) / Math.max(8, atStation.dwellSeconds)
          );
        } else {
          engine.tram.stationDwellProgress = 1;
        }
      } else if (engine.tram.doorState === 'CLOSED') {
        engine.doorOpenDurationAtStopSec = 0;
      }
      if (engine.tram.doorState === 'CLOSING') {
        const prevTimer = engine.tram.doorTimer;
        engine.tram.doorTimer = Math.max(0, engine.tram.doorTimer - dt);

        const canTriggerBlock =
          engine.pendingLockOnClose &&
          engine.sandbox.autoIncidentsEnabled &&
          prevTimer > 2.75 &&
          engine.tram.doorTimer <= 2.75 &&
          atStation &&
          atStation.id !== activeTermSt.id &&
          engine.tram.blockedDoorIndex === null &&
          !engine.tram.doorManualFixNeeded;

        if (canTriggerBlock && atStation) {
          const closingWarnActive =
            engine.telemetry.simTimeSec - engine.doorClosingWarningSimSec <=
            CLOSING_WARNING_WINDOW_SEC;
          const paxOnPlat =
            isArrivalTermStop || noPaxModeNow
              ? 0
              : engine.tram.activeCab === 'B'
                ? (atStation.oppositePlatformPassengers ?? 0)
                : atStation.platformPassengers;
          const baseBlockProb = computeDoorBlockProbability({
            passengerCount: engine.tram.passengerCount,
            maxPassengers: engine.tram.maxPassengers,
            platformPassengers: paxOnPlat,
            doorOpenDurationSec: engine.doorOpenDurationAtStopSec,
            closingWarningAnnounced: closingWarnActive,
            reopenCountAtStop: engine.doorReopenCountAtStop,
            crowdLevel: atStation.crowdLevel,
          });
          const blockProb = applyTouristLuggageRiskBoost(
            baseBlockProb,
            Boolean(atStation.hasTourists)
          );

          if (Math.random() < blockProb) {
            const blockedSide: DoorSide =
              engine.tram.openSide === 'LEFT' || engine.tram.openSide === 'RIGHT'
                ? engine.tram.openSide
                : engine.getPlatformSideForActiveCab(atStation);
            const isoList =
              blockedSide === 'LEFT'
                ? engine.tram.isolatedLeftDoors
                : engine.tram.isolatedRightDoors;
            const sideStates =
              blockedSide === 'LEFT'
                ? engine.tram.doorLeftStates
                : engine.tram.doorRightStates;
            const sideSigDelay =
              blockedSide === 'LEFT'
                ? engine.doorCloseSignalDelayLeft
                : engine.doorCloseSignalDelayRight;
            const sideOpenings =
              blockedSide === 'LEFT'
                ? engine.tram.doorLeftOpenings
                : engine.tram.doorRightOpenings;
            const doorCount = engine.getDoorCount();
            const picked = selectBlockedDoorIndices(doorCount, isoList, sideStates, blockProb);

            if (picked.length > 0) {
              engine.stationDoorFailCount += 1;
              engine.tram.blockedDoorIndices = picked;
              engine.tram.blockedDoorIndex = picked[0];
              engine.tram.blockedDoorSide = blockedSide;
              engine.tram.doorBlockMode = 'BOUNCING';
              engine.tram.doorForceCloseNeeded = true;
              engine.tram.doorManualFixNeeded = false;
              engine.tram.doorManualPhase = 'NONE';
              engine.doorBlockReopenPhaseTimer = 0;
              engine.blockedAutoClearTimer = 0;
              engine.doorBlockedGapByIdx = {};

              for (const idx of picked) {
                const gap = Math.max(0.36, Math.min(0.56, sideOpenings[idx] > 0.25 ? sideOpenings[idx] : 0.46));
                engine.doorBlockedGapByIdx[idx] = gap;
                sideStates[idx] = 'OPENING';
                sideSigDelay[idx] = 0;
              }
              engine.tram.doorState = 'OPENING';
              engine.tram.doorTimer = 0;

              const blockBeepScale = engine.getPlayerTramSpatialScale(95);
              if (blockBeepScale > 0.02) {
                audioEngine.playDoorBlockedBeep(blockBeepScale, engine.sandbox.timeScale);
              }
              const sideChar = blockedSide === 'LEFT' ? 'G' : 'D';
              const doorLabels = picked.map((i) => `${sideChar}${doorCount - i}`).join(', ');
              engine.activeIncident =
                picked.length > 1
                  ? `Portes ${doorLabels} bloquées`
                  : `Porte ${doorLabels} bloquée`;
              engine.pushToast(
                picked.length > 1
                  ? `Obstruction : portes ${doorLabels} bloquées.`
                  : `Obstruction : porte ${doorLabels} bloquée.`,
                'WARNING'
              );
            }
          }
        }
      }

      // Fermeture automatique individuelle par porte (sans verrouillage) lorsque l'interrupteur est ON
      if (
        engine.tram.doorAutoCloseEnabled &&
        engine.tram.powered &&
        !engine.pendingLockOnClose &&
        !engine.tram.doorManualFixNeeded &&
        !engine.sandbox.aiPlayerTramAutopilot
      ) {
        const autoCloseSide = (side: DoorSide) => {
          const states = side === 'LEFT' ? engine.tram.doorLeftStates : engine.tram.doorRightStates;
          const busy = side === 'LEFT' ? engine.doorLeftBusyTimers : engine.doorRightBusyTimers;
          const idle = side === 'LEFT' ? engine.doorLeftIdleTimers : engine.doorRightIdleTimers;
          const sigDelay = side === 'LEFT' ? engine.doorCloseSignalDelayLeft : engine.doorCloseSignalDelayRight;
          const delays = side === 'LEFT' ? engine.doorLeftAutoDelays : engine.doorRightAutoDelays;
          const iso = side === 'LEFT' ? engine.tram.isolatedLeftDoors : engine.tram.isolatedRightDoors;
          for (let d = 0; d < engine.getDoorCount(); d++) {
            if (iso[d] || states[d] !== 'OPEN') {
              idle[d] = 0;
              continue;
            }
            const isBlockedDoor =
              engine.tram.blockedDoorSide === side &&
              (engine.tram.blockedDoorIndex === d ||
                Boolean(engine.tram.blockedDoorIndices?.includes(d)));
            if (isBlockedDoor || busy[d] > 0) {
              idle[d] = 0;
              continue;
            }
            idle[d] += dt;
            if (idle[d] >= delays[d]) {
              states[d] = 'CLOSING';
              sigDelay[d] = 3.0;
              idle[d] = 0;
              engine.tram.doorsLocked = false;
              if (engine.doorAutoChimeCooldownSec <= 0) {
                engine.doorAutoChimeCooldownSec = 3.2;
                audioEngine.playDoorChime(true, engine.getPlayerTramSpatialScale(95), engine.sandbox.timeScale);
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
      engine.tram.returnDepartureSimSec !== null &&
      (engine.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM' ||
        engine.tram.terminusPhase === 'SHUNT_TO_DEPARTURE' ||
        engine.tram.terminusPhase === 'IN_TIROIR')
    ) {
      const remSec = Math.max(0, engine.tram.returnDepartureSimSec - engine.telemetry.simTimeSec);
      engine.tram.departureCountdownSec = remSec;
      if (
        engine.tram.powered &&
        !engine.tram.departureAuthorized &&
        remSec <= 0 &&
        engine.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM'
      ) {
        engine.tram.departureAuthorized = true;
        if (engine.tram.doorState === 'CLOSED' && engine.tram.doorsLocked) {
          if (engine.tram.activeCab === 'A' && engine.tram.s <= 20 && engine.stations[0]) {
            engine.stations[0].served = true;
            engine.stations[0].actualDepartureSec = engine.telemetry.simTimeSec;
            engine.nextStationIndex = Math.min(engine.stations.length - 1, 1);
            if (!engine.playerEarlyReliefDeparture) {
              engine.lastTrack1DepartSimSec = engine.telemetry.simTimeSec;
            }
            engine.playerEarlyReliefDeparture = false;
          } else if (engine.tram.activeCab === 'B') {
            const termStNow = engine.getActiveTerminusStation();
            if (engine.tram.s >= termStNow.s - 65) {
              engine.returnServedIds.add(termStNow.id);
              termStNow.lastServedOppSimSec = engine.telemetry.simTimeSec;
              if (!engine.playerEarlyReliefDeparture) {
                engine.lastTrack2DepartSimSec = engine.telemetry.simTimeSec;
              }
              engine.playerEarlyReliefDeparture = false;
            }
          }
          engine.tram.terminusPhase = engine.tram.activeCab === 'B' ? 'RETURN_READY' : 'NONE';
        }
        if (engine.tram.controlMode === 'DRIVING' && !engine.sandbox.aiPlayerTramAutopilot) {
          audioEngine.playSaeivDepartureBeep();
        }
        const destInfo = engine.getPlayerDestinationInfo();
        if (!engine.sandbox.aiPlayerTramAutopilot) {
          engine.triggerAnnouncement(
            engine.tram.doorState === 'CLOSED' && engine.tram.doorsLocked
              ? `Départ autorisé direction ${destInfo.station.name}. Vous pouvez engager la marche.`
              : `Départ autorisé direction ${destInfo.station.name}. Fermez les portes et engagez la marche.`,
            'DEPARTURE'
          );
        }
        engine.pushToast(
          engine.tram.doorState === 'CLOSED' && engine.tram.doorsLocked
            ? 'SAEIV : Heure de départ atteinte — Départ autorisé !'
            : 'SAEIV : Heure de départ atteinte ! Fermez les portes et démarrez.',
          'INFO'
        );
      }
    }

    // Animation indépendante de chacun des 12 vantaux doubles (3s signal sonore + 3s fermeture effective)
    const doorStaggers = [0.0, 0.08, 0.14, 0.05, 0.18, 0.11];
    const animBlockedList =
      engine.tram.blockedDoorIndices && engine.tram.blockedDoorIndices.length > 0
        ? engine.tram.blockedDoorIndices
        : engine.tram.blockedDoorIndex !== null
          ? [engine.tram.blockedDoorIndex]
          : [];
    const animBlockMode = engine.tram.doorBlockMode ?? 'NONE';
    const hasBlockedDoor = animBlockedList.length > 0 && engine.tram.blockedDoorSide !== null;
    const nowJitter = Math.sin(engine.telemetry.simTimeSec * 28) * 0.015;

    for (let d = 0; d < engine.getDoorCount(); d++) {
      const openRate = 0.42 - doorStaggers[d] * 0.14;
      const closeRate = (engine.tram.doorCloseSlowed ? 0.34 : 0.37) - doorStaggers[d] * 0.16;

      // Côté Gauche
      const isLeftBlocked =
        hasBlockedDoor && engine.tram.blockedDoorSide === 'LEFT' && animBlockedList.includes(d);
      if (engine.tram.isolatedLeftDoors[d]) {
        engine.tram.doorLeftOpenings[d] = 0;
        engine.tram.doorLeftStates[d] = 'CLOSED';
        engine.doorCloseSignalDelayLeft[d] = 0;
      } else if (isLeftBlocked) {
        engine.doorCloseSignalDelayLeft[d] = 0;
        const gapTarget = engine.doorBlockedGapByIdx[d] ?? 0.46;
        if (animBlockMode === 'BOUNCING' || animBlockMode === 'AUTO_RECLOSE') {
          engine.tram.doorLeftOpenings[d] = Math.min(1, engine.tram.doorLeftOpenings[d] + dt * (openRate * 1.45));
          engine.tram.doorLeftStates[d] = engine.tram.doorLeftOpenings[d] >= 0.99 ? 'OPEN' : 'OPENING';
        } else if (animBlockMode === 'FORCED_TRYING') {
          const cur = engine.tram.doorLeftOpenings[d];
          const next = cur > gapTarget ? Math.max(gapTarget, cur - dt * 0.6) : gapTarget;
          engine.tram.doorLeftOpenings[d] = Math.max(0.24, Math.min(0.68, next + nowJitter));
          engine.tram.doorLeftStates[d] = 'CLOSING';
        } else if (animBlockMode === 'JAMMED') {
          engine.tram.doorLeftOpenings[d] = gapTarget;
          engine.tram.doorLeftStates[d] = 'OPEN';
        } else {
          if (engine.tram.doorLeftOpenings[d] > 0.84) {
            engine.tram.doorLeftOpenings[d] = Math.max(0.84, engine.tram.doorLeftOpenings[d] - dt * closeRate);
          } else if (engine.tram.doorLeftOpenings[d] < 0.84) {
            engine.tram.doorLeftOpenings[d] = Math.min(0.84, engine.tram.doorLeftOpenings[d] + dt * openRate);
          }
          engine.tram.doorLeftStates[d] = 'OPEN';
        }
      } else {
        const ls = engine.tram.doorLeftStates[d];
        if (ls === 'OPENING') {
          engine.doorCloseSignalDelayLeft[d] = 0;
          engine.tram.doorLeftOpenings[d] = Math.min(1, engine.tram.doorLeftOpenings[d] + dt * openRate);
          if (engine.tram.doorLeftOpenings[d] >= 0.995) {
            engine.tram.doorLeftOpenings[d] = 1;
            engine.tram.doorLeftStates[d] = 'OPEN';
            engine.doorLeftIdleTimers[d] = 0;
          }
        } else if (ls === 'OPEN') {
          engine.doorCloseSignalDelayLeft[d] = 0;
          engine.tram.doorLeftOpenings[d] = 1;
        } else if (ls === 'CLOSING') {
          if (engine.doorCloseSignalDelayLeft[d] > 0) {
            engine.doorCloseSignalDelayLeft[d] = Math.max(0, engine.doorCloseSignalDelayLeft[d] - dt);
          } else {
            engine.tram.doorLeftOpenings[d] = Math.max(0, engine.tram.doorLeftOpenings[d] - dt * closeRate);
            if (engine.tram.doorLeftOpenings[d] <= 0.005) {
              engine.tram.doorLeftOpenings[d] = 0;
              engine.tram.doorLeftStates[d] = 'CLOSED';
              engine.tram.doorLeftRequests[d] = false;
              engine.doorLeftIdleTimers[d] = 0;
            }
          }
        } else {
          engine.doorCloseSignalDelayLeft[d] = 0;
          engine.tram.doorLeftOpenings[d] = 0;
        }
      }

      // Côté Droit
      const isRightBlocked =
        hasBlockedDoor && engine.tram.blockedDoorSide === 'RIGHT' && animBlockedList.includes(d);
      if (engine.tram.isolatedRightDoors[d]) {
        engine.tram.doorRightOpenings[d] = 0;
        engine.tram.doorRightStates[d] = 'CLOSED';
        engine.doorCloseSignalDelayRight[d] = 0;
      } else if (isRightBlocked) {
        engine.doorCloseSignalDelayRight[d] = 0;
        const gapTarget = engine.doorBlockedGapByIdx[d] ?? 0.46;
        if (animBlockMode === 'BOUNCING' || animBlockMode === 'AUTO_RECLOSE') {
          engine.tram.doorRightOpenings[d] = Math.min(1, engine.tram.doorRightOpenings[d] + dt * (openRate * 1.45));
          engine.tram.doorRightStates[d] = engine.tram.doorRightOpenings[d] >= 0.99 ? 'OPEN' : 'OPENING';
        } else if (animBlockMode === 'FORCED_TRYING') {
          const cur = engine.tram.doorRightOpenings[d];
          const next = cur > gapTarget ? Math.max(gapTarget, cur - dt * 0.6) : gapTarget;
          engine.tram.doorRightOpenings[d] = Math.max(0.24, Math.min(0.68, next + nowJitter));
          engine.tram.doorRightStates[d] = 'CLOSING';
        } else if (animBlockMode === 'JAMMED') {
          engine.tram.doorRightOpenings[d] = gapTarget;
          engine.tram.doorRightStates[d] = 'OPEN';
        } else {
          if (engine.tram.doorRightOpenings[d] > 0.84) {
            engine.tram.doorRightOpenings[d] = Math.max(0.84, engine.tram.doorRightOpenings[d] - dt * closeRate);
          } else if (engine.tram.doorRightOpenings[d] < 0.84) {
            engine.tram.doorRightOpenings[d] = Math.min(0.84, engine.tram.doorRightOpenings[d] + dt * openRate);
          }
          engine.tram.doorRightStates[d] = 'OPEN';
        }
      } else {
        const rs = engine.tram.doorRightStates[d];
        if (rs === 'OPENING') {
          engine.doorCloseSignalDelayRight[d] = 0;
          engine.tram.doorRightOpenings[d] = Math.min(1, engine.tram.doorRightOpenings[d] + dt * openRate);
          if (engine.tram.doorRightOpenings[d] >= 0.995) {
            engine.tram.doorRightOpenings[d] = 1;
            engine.tram.doorRightStates[d] = 'OPEN';
            engine.doorRightIdleTimers[d] = 0;
          }
        } else if (rs === 'OPEN') {
          engine.doorCloseSignalDelayRight[d] = 0;
          engine.tram.doorRightOpenings[d] = 1;
        } else if (rs === 'CLOSING') {
          if (engine.doorCloseSignalDelayRight[d] > 0) {
            engine.doorCloseSignalDelayRight[d] = Math.max(0, engine.doorCloseSignalDelayRight[d] - dt);
          } else {
            engine.tram.doorRightOpenings[d] = Math.max(0, engine.tram.doorRightOpenings[d] - dt * closeRate);
            if (engine.tram.doorRightOpenings[d] <= 0.005) {
              engine.tram.doorRightOpenings[d] = 0;
              engine.tram.doorRightStates[d] = 'CLOSED';
              engine.tram.doorRightRequests[d] = false;
              engine.doorRightIdleTimers[d] = 0;
            }
          }
        } else {
          engine.doorCloseSignalDelayRight[d] = 0;
          engine.tram.doorRightOpenings[d] = 0;
        }
      }
    }

    engine.syncAggregateDoorState(atStation);
    if (engine.tram.doorState === 'CLOSED') {
      engine.doorOpenDurationAtStopSec = 0;
    }

    // 4. Sanding reserve & effective adhesion
    if (engine.tram.sandingActive && engine.tram.speedMs > 0.2) {
      engine.tram.sandReservePct = Math.max(0, engine.tram.sandReservePct - dt * 2.8);
      if (engine.tram.sandReservePct <= 0) {
        engine.tram.sandingActive = false;
      }
    }
    const sandBonus = engine.tram.sandingActive && engine.tram.sandReservePct > 0 ? 0.075 : 0;
    engine.weather.effectiveMu = Math.min(0.30, engine.weather.adhesionMu + sandBonus);

    // 5. Physics & Wheel-Rail Adhesion
    const totalMass = EMPTY_MASS_KG + engine.tram.passengerCount * 70;
    const seg = getSceneryAt(engine.segments, engine.tram.s);
    const smoothGrade = getSmoothGradePerMilleAt(engine.segments, engine.tram.s);
    const gradeRatio = smoothGrade / 1000;
    const gradeForce = -totalMass * GRAVITY * gradeRatio * (engine.tram.activeCab === 'A' ? 1 : -1);

    const v = engine.tram.speedMs;
    const resistance = 1150 + 38 * v + 4.8 * v * v;

    let cmd = engine.tram.throttleCommand;
    const hlpActive = Boolean(
      engine.accidentRecovery?.active &&
        engine.accidentRecovery.allowLowSpeedHlp &&
        engine.accidentRecovery.severity !== 'SEVERE'
    );
    const severeImmobilized = Boolean(
      engine.accidentRecovery?.active &&
        engine.accidentRecovery.involvingPlayer &&
        engine.accidentRecovery.severity === 'SEVERE'
    );
    const damagedLocked = severeImmobilized || (engine.tram.damaged && !hlpActive);
    const pmrInterlockLocked = (engine.tram.pmrRampState ?? 'RETRACTED') !== 'RETRACTED';
    const djTripped = Boolean(engine.tram.djTripped);
    const switchFaultAhead =
      engine.lineId === 'T14' &&
      isSwitchFaultBlockingAhead(engine.manualSwitchFaults, engine.tram.s, 18) !== null;
    if ((!engine.tram.powered || damagedLocked || djTripped || pmrInterlockLocked || switchFaultAhead) && cmd > 0) {
      cmd = 0;
      if (switchFaultAhead && engine.tram.speedMs < 0.25 && engine.obstacleWarnCooldownSec <= 0) {
        engine.obstacleWarnCooldownSec = 6.0;
        engine.pushToast(
          'Aiguillage bloqué devant : descendez sur la voie [L] et manœuvrez le levier [E].',
          'WARNING'
        );
      }
    }
    if (engine.tram.doorState !== 'CLOSED' && cmd > 0) {
      cmd = 0;
    }
    if (!engine.tram.doorsLocked && cmd > 0) {
      cmd = 0;
    }
    // Limitation Vitesse Imposée (VI)
    cmd = applyCruiseControlLimit({
      cruiseKmh: engine.tram.cruiseControlKmh ?? null,
      currentSpeedKmh: engine.tram.speedMs * 3.6,
      requestedThrottle: cmd,
    });
    engine.obstacleWarnCooldownSec = Math.max(0, engine.obstacleWarnCooldownSec - dt);

    const canElectrical = engine.tram.powered && !djTripped;
    const speedKmhCur = v * 3.6;

    let targetForce = 0;
    let trackBrakesOn = false;
    let brakeMode: TramState['brakeMode'] = 'NONE';
    if (engine.tram.isEmergencyBrake) {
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

    const maxAdhesionForce = engine.weather.effectiveMu * totalMass * GRAVITY;
    engine.tram.isSlipping = false;
    engine.tram.isSliding = false;

    let appliedForce = targetForce;
    if (targetForce > maxAdhesionForce && v < 18) {
      engine.tram.isSlipping = true;
      appliedForce = maxAdhesionForce * 0.72;
    } else if (targetForce < -maxAdhesionForce && v > 0.4) {
      engine.tram.isSliding = true;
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

    const mechAudio = engine.getPlayerTramSpatialAudio(85);
    const mechSfxScale = mechAudio.gain;
    if (trackBrakesOn && !engine.wasTrackBrakesActive) {
      if (mechSfxScale > 0.02) audioEngine.playTrackBrakeClamp(mechSfxScale);
    }
    engine.wasTrackBrakesActive = trackBrakesOn;
    engine.tram.trackBrakesActive = trackBrakesOn;
    engine.tram.brakeMode = v <= 0.12 && !engine.tram.isEmergencyBrake ? 'NONE' : brakeMode;

    if (engine.tram.isSlipping && !engine.wasSlipping) {
      if (mechSfxScale > 0.02) audioEngine.playWheelSlipChirp(mechSfxScale, mechAudio.pan);
    }
    engine.wasSlipping = engine.tram.isSlipping;

    engine.tram.tractionForceKn = Math.round(appliedForce / 1000);

    // Récupération d'énergie au freinage
    if (canElectrical && brakeMode === 'REGEN' && v > 2) {
      const regenPowerKw = Math.min(540, (Math.abs(appliedForce) * v) / 1000 * 0.78);
      engine.tram.regenEnergyKwh =
        Math.round((engine.tram.regenEnergyKwh + (regenPowerKw * dt) / 3600) * 1000) / 1000;
    }

    let netForce = appliedForce + gradeForce - Math.sign(v) * resistance;
    const holdStandstill =
      damagedLocked ||
      (v <= 0.08 && appliedForce <= 0) ||
      (v < 0.28 && cmd <= 0 && !engine.tram.powered) ||
      (v < 0.28 && engine.tram.doorState !== 'CLOSED' && cmd <= 0) ||
      (v < 0.22 && cmd === 0);
    if (holdStandstill) {
      netForce = 0;
      engine.tram.speedMs = 0;
    }

    let nextAccel = holdStandstill ? 0 : netForce / totalMass;
    let nextSpeed = holdStandstill ? 0 : v + nextAccel * dt;
    if (damagedLocked || (nextSpeed <= 0.02 && appliedForce <= 0)) {
      nextSpeed = 0;
      nextAccel = 0;
    }
    const maxPhysicalSpeedMs = hlpActive
      ? (engine.accidentRecovery?.hlpMaxKmh ?? 20) / 3.6
      : 100 / 3.6;
    if (nextSpeed > maxPhysicalSpeedMs) {
      nextSpeed = maxPhysicalSpeedMs;
    }

    // Règle de passage sans arrêt en SANS VOYAGEURS / HORS SERVICE / DÉPÔT : <= 20 km/h + gong
    if (atStation && noPaxModeNow && nextSpeed * 3.6 > 1.5 && engine.tram.doorState === 'CLOSED') {
      const warnKey = `${atStation.id}-${engine.tram.activeCab}`;
      if (!engine.warnedStationPassIds.has(warnKey)) {
        const res = evaluateStationPassThroughRules({
          isNoPax: true,
          speedKmh: nextSpeed * 3.6,
          lastGongAgoSec: engine.telemetry.simTimeSec - engine.lastGongAtSimSec,
          hasStoppedAtStation: engine.playerStoppedAtPlatformSec > 2.0,
        });
        if (res.overspeed || res.missingGong) {
          engine.warnedStationPassIds.add(warnKey);
          const reasons: string[] = [];
          if (res.overspeed) reasons.push(`vitesse > 20 km/h (${Math.round(nextSpeed * 3.6)} km/h)`);
          if (res.missingGong) reasons.push('coup de gong [G] manquant');
          engine.pushToast(
            `Passage sans arrêt (${atStation.name}) : ${reasons.join(' et ')} !`,
            'WARNING'
          );
        }
      }
    }

    if (!engine.wasMoving && nextSpeed > 0.15 && engine.tram.powered) {
      if (mechSfxScale > 0.02) audioEngine.playParkingBrakeRelease(mechSfxScale, mechAudio.pan);
    } else if (engine.wasMoving && nextSpeed === 0 && v > 0.05) {
      if (mechSfxScale > 0.02) audioEngine.playBrakeStopSqueak(mechSfxScale, mechAudio.pan);
    }
    engine.wasMoving = nextSpeed > 0.12;

    engine.tram.coasting =
      Math.abs(cmd) < 0.03 && nextSpeed > 1.5 && canElectrical && !engine.tram.isEmergencyBrake;
    engine.tram.jerkMs3 = (nextAccel - engine.prevAccel) / dt;
    engine.prevAccel = nextAccel;
    engine.tram.accelMs2 = nextAccel;
    engine.tram.speedMs = nextSpeed;
    engine.tram.speedKmh = nextSpeed * 3.6;

    // Systèmes avancés Tram-Train T14 : désembuage, palette PMR, arc DJ, sectionnements / changement tension & KVB
    if ((engine.tram.djArcFlashTimer ?? 0) > 0) {
      engine.tram.djArcFlashTimer = Math.max(0, (engine.tram.djArcFlashTimer ?? 0) - dt);
    }
    engine.tram.windshieldFog = stepWindshieldFogLevel({
      currentFog: engine.tram.windshieldFog ?? 0,
      dt,
      weather: engine.weather.active,
      hourDecimal: engine.getCurrentHourDecimal(),
      defoggerOn: Boolean(engine.tram.defoggerOn),
    });
    const pmrDoorsOpen =
      engine.tram.doorState === 'OPEN' || engine.tram.doorState === 'OPENING';
    const pmrRes = stepPmrRampSystem({
      rampState: engine.tram.pmrRampState ?? 'RETRACTED',
      rampProgress: engine.tram.pmrRampProgress ?? 0,
      boardingActive: Boolean(engine.tram.pmrBoardingActive),
      boardingProgress: engine.tram.pmrBoardingProgress ?? 0,
      pmrWaiting: Boolean(atStation?.pmrWaiting && !atStation?.pmrBoardedThisStop && pmrDoorsOpen),
      door1Open: pmrDoorsOpen,
      dt,
    });
    engine.tram.pmrRampState = pmrRes.rampState;
    engine.tram.pmrRampProgress = pmrRes.rampProgress;
    engine.tram.pmrBoardingActive = pmrRes.boardingActive;
    engine.tram.pmrBoardingProgress = pmrRes.boardingProgress;
    if (pmrRes.boardingJustCompleted && atStation) {
      atStation.pmrWaiting = false;
      atStation.pmrBoardedThisStop = true;
      engine.tram.passengerCount = Math.min(
        engine.tram.maxPassengers,
        engine.tram.passengerCount + 1
      );
      engine.pushToast('Passager PMR embarqué — vous pouvez rentrer la palette.', 'INFO');
    }

    if (engine.lineId === 'T14') {
      const limitNowKmh = getSpeedLimitAt(engine.speedZones, engine.tram.s);
      engine.tram.kvbWarning = shouldTriggerKvbOverspeedWarning({
        voltageMode: engine.tram.voltageMode ?? '25kV',
        speedKmh: engine.tram.speedKmh,
        limitKmh: limitNowKmh,
      });
      // Détection des zones SPT / changement 25kV ↔ 750V
      for (const z of engine.powerSections) {
        const inside = engine.tram.s >= z.startS && engine.tram.s <= z.endS;
        if (!inside) {
          z.triggeredThisPass = false;
          continue;
        }
        if (z.triggeredThisPass) continue;
        z.triggeredThisPass = true;
        const evalRes = evaluatePowerSectionEntry({
          zone: z,
          throttleCommand: engine.tram.throttleCommand,
          currentVoltageMode: engine.tram.voltageMode ?? '25kV',
          speedKmh: engine.tram.speedKmh,
        });
        if (z.kind === 'CHANGEOVER_25KV_750V') {
          engine.tram.targetVoltageMode = evalRes.newTargetVoltageMode;
          if (!evalRes.tripped) {
            engine.pushToast(
              `Zone de changement de tension franchie (${evalRes.newVoltageMode === '25kV' ? '25 kV' : '750 V'}).`,
              'INFO'
            );
          }
        }
        if (evalRes.tripped) {
          engine.tram.djTripped = true;
          engine.tram.djTripReason = evalRes.reason;
          engine.tram.djArcFlashTimer = evalRes.arcTriggered ? 0.85 : 0;
          if (evalRes.arcTriggered) {
            const arcAudio = engine.getPlayerTramSpatialAudio(90);
            if (arcAudio.gain > 0.02) audioEngine.playWheelSlipChirp(arcAudio.gain, arcAudio.pan);
          }
          engine.pushToast(
            `DISJONCTEUR DÉCLENCHÉ : ${evalRes.reason ?? 'coupure traction'}. Mettez à 0 et réarmez le DJ.`,
            'CRITICAL'
          );
        }
      }
    } else {
      engine.tram.kvbWarning = false;
    }

    engine.prevTramS = engine.tram.s;
    const termS = engine.getActiveTerminusS();
    if (!engine.playerLockedToOrlyDepot) {
      if (engine.direction === 'SOUTHBOUND' && engine.tram.s < termS - 10) {
        engine.playerRoutedToOrlyDepot = false;
        engine.orlyDepotParkedNotified = false;
      } else if (engine.direction === 'NORTHBOUND' && engine.tram.s > 10) {
        engine.playerRoutedToOrlyDepot = false;
        engine.orlyDepotParkedNotified = false;
      }
    }

    if (engine.tram.activeCab === 'A') {
      const isOrlyTerminusSB = engine.direction === 'SOUTHBOUND' && termS === engine.routeLengthM;
      const isOrlyDepotOpen =
        isOrlyTerminusSB &&
        engine.orlyDepotSignal !== null &&
        (engine.orlyDepotSignal.aspect === 'TO_DEPOT' || engine.tram.s > termS + 168);
      const maxForwardS = engine.isSingleTrack
        ? termS + 20
        : !engine.tram.onDepartureTrack &&
          (engine.tram.terminusPhase === 'SHUNT_TO_TIROIR' ||
            engine.tram.terminusPhase === 'TO_DEPOT' ||
            engine.tram.s >= termS + 2)
          ? isOrlyDepotOpen
            ? termS + 512
            : termS + 156
          : termS + 8;
      engine.tram.s = Math.min(maxForwardS, engine.tram.s + nextSpeed * dt);
      if (engine.isSingleTrack) {
        engine.tram.lateralX = 0;
        engine.tram.tailLateralX = 0;
        engine.tram.onDepartureTrack = false;
        if (engine.tram.s >= termS + 19.5 && engine.tram.speedMs > 0.4) {
          engine.tram.speedMs = 0;
          engine.tram.speedKmh = 0;
          engine.pushToast(`Heurtoir de fin de voie (${engine.getActiveTerminusStation().name}).`, 'WARNING');
        }
      }
      engine.totalDistanceM += Math.max(0, engine.tram.s - engine.prevTramS);

      // Enchaînement aiguillage diagonal (30m avant début du quai) si signal Orange
      if (
        !engine.isSingleTrack &&
        !engine.tram.onDepartureTrack &&
        engine.terminusSwitch &&
        engine.terminusSwitch.aspect === 'ORANGE_DIAGONAL' &&
        engine.tram.s >= engine.terminusSwitch.switchStartS
      ) {
        engine.tram.onDepartureTrack = true;
      }

      if (
        engine.tram.terminusPhase === 'FROM_DEPOT' &&
        engine.tram.s >= -155
      ) {
        engine.tram.terminusPhase = 'SHUNT_TO_DEPARTURE';
      }

      if (
        (engine.tram.terminusPhase === 'SHUNT_TO_DEPARTURE' ||
          engine.tram.terminusPhase === 'FROM_DEPOT') &&
        Math.abs(engine.tram.s) <= 8 &&
        engine.tram.speedKmh < 0.5
      ) {
        engine.tram.terminusPhase = 'AT_DEPARTURE_PLATFORM';
        engine.tram.onDepartureTrack = false;
        engine.tram.lateralX = 0;
        engine.tram.tailLateralX = 0;
        engine.resetIsolatedDoorsAtTerminus(true);
        if (engine.tram.returnDepartureSimSec === null) {
          engine.tram.returnDepartureSimSec = engine.computePlayerReturnDepartureSec(false);
        }
        const remPauseA = Math.max(
          0,
          Math.round(engine.tram.returnDepartureSimSec - engine.telemetry.simTimeSec)
        );
        engine.tram.departureCountdownSec = remPauseA;
        engine.tram.departureAuthorized = remPauseA <= 0;
        engine.pushToast(
          'En place au quai de départ ! Ouvrez les portes pour embarquer.',
          'INFO'
        );
      } else if (
        engine.tram.s <= -40 &&
        (engine.tram.terminusPhase === 'FROM_DEPOT' ||
          engine.tram.terminusPhase === 'SHUNT_TO_DEPARTURE' ||
          engine.tram.terminusPhase === 'IN_TIROIR' ||
          engine.tram.terminusPhase === 'SHUNT_TO_TIROIR' ||
          engine.tram.lateralX < -0.5)
      ) {
        const evalOrigPlayerX = (ws: number): number => {
          if (ws <= -160) {
            return evaluateOrlyDepotBranchX(ws, 0, 'NORTHBOUND');
          }
          if ((engine.tram.tiroirBranch ?? 1) === 2 && ws <= -102 && !engine.tram.onDepartureTrack) {
            return evaluateOriginTiroirBranchX(ws, 0, 2);
          }
          return evaluateOriginTiroirCrossoverX(ws, 0);
        };
        engine.tram.lateralX = evalOrigPlayerX(engine.tram.s);
        engine.tram.tailLateralX = evalOrigPlayerX(engine.tram.s - TRAM_LENGTH_M);
      } else if (engine.tram.onDepartureTrack) {
        engine.tram.lateralX = evaluateDiagonalTurnoutX(engine.tram.s, termS);
        engine.tram.tailLateralX = evaluateDiagonalTurnoutX(engine.tram.s - TRAM_LENGTH_M, termS);
      } else if (isOrlyTerminusSB && engine.tram.s > termS + 168) {
        engine.tram.lateralX = evaluateOrlyDepotBranchX(engine.tram.s, engine.routeLengthM, 'SOUTHBOUND');
        engine.tram.tailLateralX = evaluateOrlyDepotBranchX(
          engine.tram.s - TRAM_LENGTH_M,
          engine.routeLengthM,
          'SOUTHBOUND'
        );
      } else if ((engine.tram.tiroirBranch ?? 1) === 2 && engine.tram.s >= termS + 48) {
        engine.tram.lateralX = evaluateTerminusTiroirBranchX(engine.tram.s, termS, 2);
        engine.tram.tailLateralX = evaluateTerminusTiroirBranchX(engine.tram.s - TRAM_LENGTH_M, termS, 2);
      } else {
        engine.tram.lateralX = 0;
        engine.tram.tailLateralX = 0;
      }
      if (engine.tram.s > 22 && engine.tram.s < termS - 80) {
        if (engine.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM') {
          engine.tram.terminusPhase = 'NONE';
          if (engine.stations[0] && (engine.isSingleTrack || !engine.stations[0].served)) {
            engine.stations[0].served = true;
            engine.stations[0].actualDepartureSec = engine.telemetry.simTimeSec;
            engine.telemetry.stationsServed = Math.max(engine.telemetry.stationsServed, 1);
            engine.nextStationIndex = Math.max(engine.nextStationIndex, Math.min(engine.stations.length - 1, 1));
            engine.lastTrack1DepartSimSec = engine.telemetry.simTimeSec;
          }
        }
        if (engine.tram.onDepartureTrack) {
          engine.tram.onDepartureTrack = false;
        }
        if (engine.tram.returnDepartureSimSec !== null || engine.tram.departureCountdownSec !== null) {
          engine.tram.returnDepartureSimSec = null;
          engine.tram.departureCountdownSec = null;
        }
      } else if (
        engine.tram.terminusPhase === 'NONE' &&
        (engine.tram.returnDepartureSimSec !== null || engine.tram.departureCountdownSec !== null)
      ) {
        engine.tram.returnDepartureSimSec = null;
        engine.tram.departureCountdownSec = null;
      }

      // Engagement sur la voie du dépôt d'Orly au-delà du tiroir 2 emplacements (hors voie unique)
      if (!engine.isSingleTrack) {
        if (!engine.tram.onDepartureTrack && isOrlyTerminusSB && engine.tram.s >= termS + 195) {
          if (engine.tram.terminusPhase !== 'TO_DEPOT') {
            engine.tram.terminusPhase = 'TO_DEPOT';
            engine.pushToast("Engagement sur la voie de rentrée au dépôt d'Orly.", 'INFO');
          }
          if (
            engine.tram.s >= termS + 460 &&
            engine.tram.speedKmh < 0.35 &&
            !engine.orlyDepotParkedNotified
          ) {
            engine.orlyDepotParkedNotified = true;
            engine.pushToast("Rame garée au dépôt d'Orly — vous pouvez terminer le service.", 'INFO');
          }
        } else if (
          !engine.tram.onDepartureTrack &&
          engine.tram.s >= termS + 70 &&
          engine.tram.s <= termS + 156 &&
          engine.tram.speedKmh < 0.35
        ) {
          if (engine.tram.terminusPhase !== 'IN_TIROIR') {
            engine.tram.terminusPhase = 'IN_TIROIR';
            engine.resetIsolatedDoorsAtTerminus(true);
            engine.pushToast(
              isOrlyDepotOpen
                ? 'Arrêté en tiroir Orly : poursuivez vers le dépôt ou changez de cabine.'
                : 'Arrêté en voie de rangement : éteignez tout le tram puis sortez du siège.',
              'INFO'
            );
          }
        }
        // Arrêt en heurtoir dépôt ou tiroir
        if (!engine.tram.onDepartureTrack && isOrlyDepotOpen) {
          if (engine.tram.s >= termS + 510 && engine.tram.speedKmh > 1) {
            engine.tram.speedMs = 0;
            engine.tram.speedKmh = 0;
            engine.pushToast('Fin de voie dépôt d’Orly (heurtoir).', 'WARNING');
          }
        } else if (
          !engine.tram.onDepartureTrack &&
          engine.tram.s >= termS + 155 &&
          engine.tram.speedKmh > 1
        ) {
          engine.tram.speedMs = 0;
          engine.tram.speedKmh = 0;
          engine.pushToast('Fin de voie de rangement (heurtoir).', 'WARNING');
        }
      }
    } else {
      // Conduite depuis la cabine B (sens retour : s décroît de façon continue sans réinitialiser la partie)
      const isOrlyOriginNB = engine.direction === 'NORTHBOUND';
      const isOrlyDepotOpenNB =
        isOrlyOriginNB &&
        !engine.tram.onDepartureTrack &&
        engine.orlyDepotSignal !== null &&
        (engine.orlyDepotSignal.aspect === 'TO_DEPOT' || engine.tram.s < -220);
      const minBackS = engine.isSingleTrack
        ? -58
        : engine.tram.terminusPhase === 'SHUNT_TO_TIROIR' ||
          engine.tram.terminusPhase === 'TO_DEPOT' ||
          engine.tram.s <= -50
          ? isOrlyDepotOpenNB
            ? -562
            : -208
          : -55;
      engine.tram.s = Math.max(minBackS, engine.tram.s - nextSpeed * dt);
      if (engine.isSingleTrack) {
        engine.tram.lateralX = 0;
        engine.tram.tailLateralX = 0;
        engine.tram.onDepartureTrack = false;
        if (engine.tram.s <= -57.5 && engine.tram.speedMs > 0.4) {
          engine.tram.speedMs = 0;
          engine.tram.speedKmh = 0;
          engine.pushToast(
            `Heurtoir de fin de voie (${engine.stations[0]?.name ?? 'Esbly'}).`,
            'WARNING'
          );
        }
      }
      engine.totalDistanceM += Math.max(0, engine.prevTramS - engine.tram.s);

      if (engine.isSingleTrack) {
        if (engine.tram.s < termS - 62 && engine.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM') {
          engine.tram.terminusPhase = 'RETURN_READY';
          const termStNow = engine.getActiveTerminusStation();
          engine.returnServedIds.add(termStNow.id);
          termStNow.lastServedOppSimSec = engine.telemetry.simTimeSec;
          engine.lastTrack2DepartSimSec = engine.telemetry.simTimeSec;
          engine.tram.returnDepartureSimSec = null;
          engine.tram.departureCountdownSec = null;
        }
      } else if (
        engine.tram.terminusPhase === 'SHUNT_TO_DEPARTURE' ||
        (engine.tram.s >= termS - 56 &&
          (engine.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM' ||
            engine.tram.terminusPhase === 'IN_TIROIR' ||
            engine.tram.terminusPhase === 'SHUNT_TO_TIROIR' ||
            engine.tram.s > termS - 40))
      ) {
        const evalTermPlayerX = (ws: number): number => {
          if ((engine.tram.tiroirBranch ?? 1) === 2 && ws >= termS + 48 && !engine.tram.onDepartureTrack) {
            return evaluateTerminusTiroirBranchX(ws, termS, 2);
          }
          return evaluateTiroirCrossoverX(ws, termS);
        };
        engine.tram.lateralX = evalTermPlayerX(engine.tram.s);
        engine.tram.tailLateralX = evalTermPlayerX(engine.tram.s + TRAM_LENGTH_M);
        if (engine.tram.terminusPhase === 'SHUNT_TO_DEPARTURE' && engine.tram.s <= termS + 6 && engine.tram.s > termS - 44) {
          engine.tram.onDepartureTrack = true;
        } else if (
          (engine.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM' || engine.tram.terminusPhase === 'RETURN_READY') &&
          engine.tram.s <= termS - 40
        ) {
          engine.tram.onDepartureTrack = false;
        }
        if (
          engine.tram.terminusPhase === 'SHUNT_TO_DEPARTURE' &&
          Math.abs(engine.tram.s - (termS - 45)) <= 10 &&
          engine.tram.speedKmh < 0.45
        ) {
          engine.tram.terminusPhase = 'AT_DEPARTURE_PLATFORM';
          engine.tram.onDepartureTrack = false;
          engine.resetIsolatedDoorsAtTerminus(true);
          if (engine.tram.returnDepartureSimSec === null) {
            engine.tram.returnDepartureSimSec = engine.computePlayerReturnDepartureSec(false);
            engine.initReturnSchedule(engine.tram.returnDepartureSimSec);
          }
          const remPause = Math.max(
            0,
            Math.round(engine.tram.returnDepartureSimSec - engine.telemetry.simTimeSec)
          );
          engine.tram.departureCountdownSec = remPause;
          engine.tram.departureAuthorized = remPause <= 0;
          engine.pushToast(
            'En place au quai de départ ! Ouvrez les portes à DROITE pour embarquer.',
            'INFO'
          );
        }
      } else {
        const personalTpSt = engine.playerShortTurnStationId
          ? (engine.stationById.get(engine.playerShortTurnStationId) ?? null)
          : null;
        const diagAnchorS =
          personalTpSt &&
          personalTpSt.order > 1 &&
          engine.tram.s <= personalTpSt.s + 65 &&
          engine.tram.s >= personalTpSt.s - 62
            ? personalTpSt.s
            : engine.tram.s <= 65
              ? 0
              : null;
        if (diagAnchorS !== null) {
          const switchMatchesAnchor =
            Math.abs((engine.originSwitch?.switchStartS ?? 54) - (diagAnchorS + 54)) < 10;
          if (
            switchMatchesAnchor &&
            engine.originSwitch?.aspect === 'ORANGE_DIAGONAL' &&
            engine.tram.s <= diagAnchorS + 54 &&
            !engine.tram.onDepartureTrack &&
            engine.tram.terminusPhase !== 'SHUNT_TO_TIROIR' &&
            engine.tram.terminusPhase !== 'TO_DEPOT'
          ) {
            engine.tram.onDepartureTrack = true;
          }
          if (engine.tram.onDepartureTrack) {
            engine.tram.lateralX = evaluateOriginDiagonalTurnoutX(engine.tram.s, diagAnchorS);
            engine.tram.tailLateralX = evaluateOriginDiagonalTurnoutX(engine.tram.s + TRAM_LENGTH_M, diagAnchorS);
          } else if (isOrlyOriginNB && diagAnchorS === 0 && engine.tram.s < -220) {
            engine.tram.lateralX = evaluateOrlyDepotBranchX(engine.tram.s, 0, 'NORTHBOUND');
            engine.tram.tailLateralX = evaluateOrlyDepotBranchX(
              engine.tram.s + TRAM_LENGTH_M,
              0,
              'NORTHBOUND'
            );
          } else if (diagAnchorS === 0 && (engine.tram.tiroirBranch ?? 1) === 2 && engine.tram.s <= -48) {
            engine.tram.lateralX = evaluateOriginTiroirBranchX(engine.tram.s, 0, 2);
            engine.tram.tailLateralX = evaluateOriginTiroirBranchX(engine.tram.s + TRAM_LENGTH_M, 0, 2);
          } else {
            engine.tram.lateralX = -3.6;
            engine.tram.tailLateralX = -3.6;
          }
          if (
            isOrlyOriginNB &&
            diagAnchorS === 0 &&
            !engine.tram.onDepartureTrack &&
            engine.tram.s <= -245
          ) {
            if (engine.tram.terminusPhase !== 'TO_DEPOT') {
              engine.tram.terminusPhase = 'TO_DEPOT';
              engine.pushToast("Engagement sur la voie de rentrée au dépôt d'Orly.", 'INFO');
            }
            if (
              engine.tram.s <= -510 &&
              engine.tram.speedKmh < 0.35 &&
              !engine.orlyDepotParkedNotified
            ) {
              engine.orlyDepotParkedNotified = true;
              engine.pushToast("Rame garée au dépôt d'Orly — vous pouvez terminer le service.", 'INFO');
            }
          } else if (
            diagAnchorS === 0 &&
            !engine.tram.onDepartureTrack &&
            engine.tram.s <= -132 &&
            engine.tram.s >= -208 &&
            engine.tram.speedKmh < 0.35
          ) {
            if (engine.tram.terminusPhase !== 'IN_TIROIR') {
              engine.tram.terminusPhase = 'IN_TIROIR';
              engine.pushToast(
                isOrlyDepotOpenNB
                  ? 'Arrêté en tiroir Orly : poursuivez vers le dépôt ou passez en Cabine A.'
                  : 'Arrêté en tiroir origine : passez en Cabine A pour repartir vers Orly.',
                'INFO'
              );
            }
          }
          if (diagAnchorS === 0 && !engine.tram.onDepartureTrack && isOrlyDepotOpenNB) {
            if (engine.tram.s <= -560 && engine.tram.speedKmh > 1) {
              engine.tram.speedMs = 0;
              engine.tram.speedKmh = 0;
              engine.pushToast('Fin de voie dépôt d’Orly (heurtoir).', 'WARNING');
            }
          } else if (
            diagAnchorS === 0 &&
            !engine.tram.onDepartureTrack &&
            engine.tram.s <= -207 &&
            engine.tram.speedKmh > 1
          ) {
            engine.tram.speedMs = 0;
            engine.tram.speedKmh = 0;
            engine.pushToast('Fin de tiroir origine (heurtoir).', 'WARNING');
          }
        } else {
          engine.tram.onDepartureTrack = false;
          if (engine.tram.terminusPhase !== 'RETURN_READY') {
            engine.tram.terminusPhase = 'RETURN_READY';
          }
          if (
            engine.tram.returnDepartureSimSec !== null ||
            engine.tram.departureCountdownSec !== null
          ) {
            engine.tram.returnDepartureSimSec = null;
            engine.tram.departureCountdownSec = null;
          }
          engine.tram.lateralX = -3.6;
          engine.tram.tailLateralX = -3.6;
        }
      }
    }

    // Suivi télémétrie D3.js (distance et temps d'arrêt en station)
    engine.telemetry.distanceKm = Math.round((engine.totalDistanceM / 1000) * 100) / 100;

    const currentStopPlatform = engine.findPlatformAtTram();
    if (currentStopPlatform && engine.tram.speedKmh < 0.8) {
      engine.telemetry.totalDwellSec += dt;
      const existingMetric = engine.stationMetricsMap.get(currentStopPlatform.id);
      const stopDelay = engine.computeCurrentDelaySeconds();
      if (existingMetric) {
        existingMetric.dwellSec += dt;
        existingMetric.delaySeconds = stopDelay;
      } else {
        engine.stationMetricsMap.set(currentStopPlatform.id, {
          stationId: currentStopPlatform.id,
          stationName: currentStopPlatform.name,
          order: currentStopPlatform.order,
          dwellSec: dt,
          delaySeconds: stopDelay,
        });
      }
    }

    if (engine.tram.speedKmh > engine.telemetry.maxSpeedReachedKmh) {
      engine.telemetry.maxSpeedReachedKmh = engine.tram.speedKmh;
    }

    if (!engine.tram.isEmergencyBrake && Math.abs(engine.tram.jerkMs3) > 3.2 && engine.tram.speedKmh > 3) {
      engine.telemetry.comfortScore = Math.max(30, engine.telemetry.comfortScore - dt * 3.5);
    }

    // 5b. Dynamique de caméra cabine (tangage accélération/freinage, roulis virage, cap aiguillage en diagonale & secousses)
    engine.updateCabMotionPhysics(dt, seg, nextSpeed, v, nextAccel);

    // 5c. Veille automatique VACMA (active > 3 km/h en conduite, désactivable en Bac à Sable)
    if (
      engine.sandbox.vacmaEnabled &&
      engine.tram.controlMode === 'DRIVING' &&
      engine.tram.powered &&
      engine.tram.speedKmh > 3 &&
      !engine.tram.isEmergencyBrake
    ) {
      engine.tram.vacmaTimerSec += dt;
      engine.vacmaBeepCooldown = Math.max(0, engine.vacmaBeepCooldown - dt);
      if (engine.tram.vacmaTimerSec >= 24) {
        engine.tram.vacmaWarning = true;
        engine.tram.vacmaAlarmSec = Math.min(5.5, engine.tram.vacmaTimerSec - 24);
        if (engine.vacmaBeepCooldown <= 0) {
          engine.vacmaBeepCooldown = engine.tram.vacmaAlarmSec > 3 ? 0.55 : 1.05;
          if (engine.tram.controlMode === 'DRIVING') {
            audioEngine.playVacmaWarning(engine.tram.vacmaAlarmSec > 3);
          }
        }
        if (engine.tram.vacmaTimerSec >= 29.5) {
          engine.telemetry.vacmaTrips += 1;
          engine.triggerEmergencyBrake('Veille automatique VACMA non acquittée');
          engine.resetVacma(false);
        }
      }
    } else {
      engine.resetVacma(false);
    }

    // 5d. Alarme voyageur vraiment rare en ligne (pondérée par dt, max 1 fois par trajet)
    const alarmRatePerSec =
      engine.realismLevel === 'INTENSE' ? 0.00028 : 0.00011;
    if (
      engine.sandbox.autoIncidentsEnabled &&
      !engine.passengerAlarmRolled &&
      engine.realismLevel !== 'CALM' &&
      engine.tram.activeCab === 'A' &&
      engine.tram.speedKmh > 25 &&
      engine.tram.passengerCount > 90 &&
      engine.telemetry.elapsedRunSec > 180 &&
      Math.random() < alarmRatePerSec * dt
    ) {
      engine.passengerAlarmRolled = true;
      engine.tram.passengerAlarmActive = true;
      if (engine.isPlayerInPlayerCabOrSaloon()) {
        audioEngine.playPassengerAlarmBuzzer();
      }
      engine.pushToast('Signal d’alarme voyageur déclenché ! Arrêtez-vous et contactez le PCC (R) ou VACMA.', 'CRITICAL');
    }

    // 5e. Incidents aléatoires en arrière-plan + scènes d'intervention visibles en 3D et caméra quai
    if (engine.radioIncidentHoldTimer > 0) {
      const holdTickRate = engine.tram.speedKmh < 1.5 ? 1.0 : 0.25;
      engine.radioIncidentHoldTimer = Math.max(0, engine.radioIncidentHoldTimer - dt * holdTickRate);
      if (engine.radioIncidentHoldTimer === 0) {
        engine.radioIncidentHoldReason = null;
        if (engine.activeIncident && !engine.tram.passengerAlarmActive && engine.tram.blockedDoorIndex === null) {
          engine.activeIncident = null;
        }
        engine.pushToast('Intervention terminée sur site — reprise de marche autorisée.', 'INFO');
      } else if (engine.radioIncidentHoldReason) {
        engine.activeIncident = `${engine.radioIncidentHoldReason} (${Math.ceil(engine.radioIncidentHoldTimer)} s)`;
      }
    }
    if (worldAiDt > 0) {
      engine.updateVisibleIncidents(worldAiDt);
    }

    if (engine.radioIncidentSpeedCapTimer > 0) {
      engine.radioIncidentSpeedCapTimer = Math.max(0, engine.radioIncidentSpeedCapTimer - dt);
      if (engine.radioIncidentSpeedCapTimer === 0) {
        engine.radioIncidentSpeedCapKmh = null;
      }
    }
    if (engine.activeRadioIncident) {
      if (engine.telemetry.simTimeSec >= engine.activeRadioIncident.expiresAtSimSec) {
        const fallbackOpt = engine.activeRadioIncident.options[1] ?? engine.activeRadioIncident.options[0];
        if (fallbackOpt) {
          engine.resolveRadioIncident(fallbackOpt.id);
        } else {
          engine.activeRadioIncident = null;
        }
      }
    } else if (
      engine.sandbox.autoIncidentsEnabled &&
      (engine.sandbox.incidentFrequency ?? 'NORMAL') !== 'OFF' &&
      engine.tram.powered &&
      engine.tram.activeCab === 'A' &&
      engine.tram.controlMode === 'DRIVING' &&
      engine.tram.terminusPhase === 'NONE' &&
      engine.telemetry.simTimeSec >= engine.nextRadioIncidentSimSec &&
      engine.telemetry.simTimeSec < 1200
    ) {
      const freqMult =
        engine.sandbox.incidentFrequency === 'HIGH'
          ? 0.55
          : engine.sandbox.incidentFrequency === 'LOW'
            ? 1.9
            : 1.0;
      const gap =
        (engine.realismLevel === 'INTENSE'
          ? 360 + Math.random() * 120
          : engine.realismLevel === 'CALM'
            ? 700 + Math.random() * 180
            : 540 + Math.random() * 160) * freqMult;
      engine.nextRadioIncidentSimSec = engine.telemetry.simTimeSec + gap;
      engine.spawnBackgroundRadioIncident();
    }

    // Speed limit enforcement (incluant zone de travaux temporaire à 25 km/h et consigne radio temporaire)
    let limitKmh = getSpeedLimitAt(engine.speedZones, engine.tram.s);
    if (engine.workZone && engine.tram.s >= engine.workZone.startS && engine.tram.s <= engine.workZone.endS) {
      limitKmh = Math.min(limitKmh, engine.workZone.limitKmh);
    }
    if (engine.radioIncidentSpeedCapKmh !== null) {
      limitKmh = Math.min(limitKmh, engine.radioIncidentSpeedCapKmh);
    }
    if (engine.playerPaceMode === 'SLOW') {
      limitKmh = Math.min(limitKmh, 30);
    }
    if (engine.tram.speedKmh > limitKmh + 4) {
      engine.overspeedAccum += dt;
      engine.telemetry.overspeedSeconds += dt;
      if (engine.tram.speedKmh > limitKmh + 14 && engine.obstacleWarnCooldownSec <= 0) {
        engine.obstacleWarnCooldownSec = 3.5;
        engine.pushToast(
          `Survitesse détectée (${Math.round(engine.tram.speedKmh)} / ${limitKmh} km/h) — ralentissez.`,
          'WARNING'
        );
      }
    }

    // 6. Station pointer & announcements (Cab A en ligne normale)
    if (engine.tram.activeCab === 'A') {
      while (
        engine.nextStationIndex < engine.stations.length - 1 &&
        (engine.tram.s > engine.stations[engine.nextStationIndex].s + 28 ||
          (engine.t14ExpressMode && engine.stations[engine.nextStationIndex].isSkippedExpress))
      ) {
        engine.nextStationIndex += 1;
      }

      const terminus = engine.getActiveTerminusStation();
      if (!engine.evacuatedEmptyRun) {
        for (let i = 0; i < engine.stations.length - 1; i++) {
          const st = engine.stations[i];
          if (
            st.served &&
            st.id !== terminus.id &&
            !engine.departedAnnouncedSet.has(st.id) &&
            engine.tram.s >= st.s + 50 &&
            engine.tram.s <= st.s + 160
          ) {
            engine.departedAnnouncedSet.add(st.id);
            const targetNext = engine.stations[i + 1];
            if (targetNext && terminus) {
              const corr =
                targetNext.connections.length > 0
                  ? ` Correspondance : ${nextStationConn(targetNext.connections)}.`
                  : '';
              engine.triggerAnnouncement(
                `Direction ${terminus.name}. Prochain arrêt : ${targetNext.name}.${corr}`,
                'DEPARTURE'
              );
            }
          }
        }
      }

      const upcomingStation = engine.stations[engine.nextStationIndex];
      if (upcomingStation) {
        const distToSt = upcomingStation.s - engine.tram.s;
        if (
          engine.playerSkipNextStop &&
          engine.playerSkipTargetStationId === upcomingStation.id &&
          engine.tram.s > upcomingStation.s + 14
        ) {
          engine.playerSkipNextStop = false;
          engine.playerSkipTargetStationId = null;
          engine.sielCache.clear();
        }
        const isSkippedHere =
          engine.playerSkipNextStop && engine.playerSkipTargetStationId === upcomingStation.id;
        if (distToSt > 35 && distToSt < 135 && !engine.announcedApproachSet.has(upcomingStation.id)) {
          engine.announcedApproachSet.add(upcomingStation.id);
          if (isSkippedHere) {
            engine.triggerAnnouncement(
              `Information voyageurs : cette rame ne s’arrêtera pas à ${upcomingStation.name}.`,
              'ALERT'
            );
          } else if (engine.evacuatedEmptyRun) {
            if (upcomingStation.id === terminus.id) {
              engine.triggerAnnouncement(
                `Approche de ${upcomingStation.name}, communication de demi-tour.`,
                'APPROACH'
              );
            }
          } else {
            const corr =
              upcomingStation.connections.length > 0
                ? ` Correspondance : ${upcomingStation.connections.join(', ')}.`
                : '';
            engine.triggerAnnouncement(
              `Arrivée prochaine à ${upcomingStation.name}.${corr}`,
              'APPROACH'
            );
          }
        }
      }
    } else {
      // Station pointer & annonces en Cabine B (sens retour -s vers Porte de Choisy)
      const tramLenB = engine.getTramLengthM();
      while (
        engine.nextStationIndex > 0 &&
        (engine.tram.s < engine.stations[engine.nextStationIndex].s - tramLenB - 28 ||
          (engine.t14ExpressMode && engine.stations[engine.nextStationIndex].isSkippedExpress))
      ) {
        engine.nextStationIndex -= 1;
      }
      const originTerm = engine.getPlayerDestinationInfo().station;
      for (let i = engine.stations.length - 1; i > 0; i--) {
        const st = engine.stations[i];
        const stopS = st.s - tramLenB;
        if (
          engine.returnServedIds.has(st.id) &&
          st.id !== originTerm.id &&
          !engine.departedAnnouncedSet.has(st.id) &&
          engine.tram.s <= stopS - 50 &&
          engine.tram.s >= stopS - 160
        ) {
          engine.departedAnnouncedSet.add(st.id);
          const targetNext = engine.stations[i - 1];
          if (targetNext && originTerm) {
            const corr =
              targetNext.connections.length > 0
                ? ` Correspondance : ${nextStationConn(targetNext.connections)}.`
                : '';
            engine.triggerAnnouncement(
              `Direction ${originTerm.name}. Prochain arrêt : ${targetNext.name}.${corr}`,
              'DEPARTURE'
            );
          }
        }
      }
      const upcomingStation = engine.stations[engine.nextStationIndex];
      if (upcomingStation && upcomingStation.order < engine.stations.length) {
        const distToSt = engine.tram.s - (upcomingStation.s - tramLenB);
        if (
          engine.playerSkipNextStop &&
          engine.playerSkipTargetStationId === upcomingStation.id &&
          engine.tram.s < upcomingStation.s - tramLenB - 14
        ) {
          engine.playerSkipNextStop = false;
          engine.playerSkipTargetStationId = null;
          engine.sielCache.clear();
        }
        const isSkippedHere =
          engine.playerSkipNextStop && engine.playerSkipTargetStationId === upcomingStation.id;
        if (distToSt > 35 && distToSt < 135 && !engine.announcedApproachSet.has(upcomingStation.id)) {
          engine.announcedApproachSet.add(upcomingStation.id);
          if (isSkippedHere) {
            engine.triggerAnnouncement(
              `Information voyageurs : cette rame ne s’arrêtera pas à ${upcomingStation.name}.`,
              'ALERT'
            );
          } else {
            const corr =
              upcomingStation.connections.length > 0
                ? ` Correspondance : ${upcomingStation.connections.join(', ')}.`
                : '';
            engine.triggerAnnouncement(
              `Arrivée prochaine à ${upcomingStation.name}.${corr}`,
              'APPROACH'
            );
          }
        }
      }
    }

    // Suivi d'immobilisation imprévue portes fermées en ligne (hors attente planifiée PCC/terminus)
    if (
      engine.tram.doorState === 'CLOSED' &&
      Math.abs(engine.tram.speedMs) < 0.25 &&
      engine.tram.terminusPhase === 'NONE' &&
      !engine.pccRegulation.holdUntilNotice &&
      engine.radioIncidentHoldTimer <= 0
    ) {
      engine.playerClosedStallSec += dt;
    } else {
      engine.playerClosedStallSec = 0;
    }

    // 7. Régulation autonome PCC, carrefours, circulation IA & trafic parallèle
    if (worldAiDt > 0) {
      engine.updatePccRegulation(worldAiDt);
      engine.updateIntersections(worldAiDt);
      engine.updateT3aCrossing(worldAiDt);
    }
    if (tramAiDt > 0) {
      engine.updateOppositeTrams(tramAiDt);
      engine.updateAheadTrams(tramAiDt);
    }
    if (!Number.isFinite(engine.tram.s)) engine.tram.s = engine.prevTramS || 0;
    if (!Number.isFinite(engine.tram.speedMs)) {
      engine.tram.speedMs = 0;
      engine.tram.speedKmh = 0;
    }
    if (!Number.isFinite(engine.tram.lateralX)) engine.tram.lateralX = 0;
    if (!Number.isFinite(engine.tram.tailLateralX)) engine.tram.tailLateralX = 0;
    engine.checkTramCollisions();

    // 7e. Update terminus and origin switch signals + Orly depot signal + tiroir switch signals
    engine.updateTerminusSwitch(dt);
    engine.updateOriginSwitch(dt);
    engine.updateOrlyDepotSignal();
    if (!isFastScale) {
      engine.updateAiWalkingSpatialAudio();
    }
    {
      const activeTermS = engine.getActiveTerminusS();
      const termEntryAspect = engine.getTerminusTiroirEntryAspect(activeTermS, 'PLAYER');
      if (engine.lastTerminusTiroirAspect !== termEntryAspect) {
        if (!isFastScale && engine.lastTerminusTiroirAspect !== null) {
          const swAudio = engine.getPointSpatialAudio(activeTermS + 52, 0, 75);
          if (swAudio.gain > 0.03) {
            audioEngine.playSwitchMotorThrow(Math.max(0.15, swAudio.gain), swAudio.pan);
          }
        }
        engine.lastTerminusTiroirAspect = termEntryAspect;
      }
      const origEntryAspect = engine.getOriginTiroirEntryAspect('PLAYER');
      if (engine.lastOriginTiroirAspect !== origEntryAspect) {
        if (!isFastScale && engine.lastOriginTiroirAspect !== null) {
          const swAudio = engine.getPointSpatialAudio(-106, 0, 75);
          if (swAudio.gain > 0.03) {
            audioEngine.playSwitchMotorThrow(Math.max(0.15, swAudio.gain), swAudio.pan);
          }
        }
        engine.lastOriginTiroirAspect = origEntryAspect;
      }

      if (engine.tram.s <= -40) {
        const branch = engine.tram.tiroirBranch ?? 1;
        const excludeSelfOrig =
          engine.tram.terminusPhase === 'IN_TIROIR' || engine.tram.terminusPhase === 'SHUNT_TO_DEPARTURE'
            ? 'PLAYER'
            : undefined;
        engine.tram.tiroirShuntOpen =
          engine.isOriginTiroirBranchExitOpen(branch, excludeSelfOrig) ||
          (engine.tram.activeCab === 'A' &&
            engine.tram.s > -144 &&
            engine.tram.s <= 6 &&
            engine.tram.terminusPhase === 'SHUNT_TO_DEPARTURE');

        if (branch === 2 && engine.tram.s <= -102 && !engine.tram.onDepartureTrack) {
          engine.tram.lateralX = evaluateOriginTiroirBranchX(engine.tram.s, 0, 2);
          engine.tram.tailLateralX = evaluateOriginTiroirBranchX(engine.tram.s + TRAM_LENGTH_M, 0, 2);
        }

        if (
          engine.tram.activeCab === 'B' &&
          !engine.tram.onDepartureTrack &&
          engine.prevTramS >= -57 &&
          engine.tram.s < -57
        ) {
          if (!engine.isOriginTiroirEntryOpen('PLAYER') && engine.tram.speedKmh > 2.5) {
            engine.telemetry.r17Infractions += 1;
            engine.pushToast('Franchissement signal entrée tiroir origine fermé (infraction consignée).', 'WARNING');
          }
          if (
            engine.tram.terminusPhase === 'NONE' ||
            engine.tram.terminusPhase === 'AT_ARRIVAL_PLATFORM'
          ) {
            engine.tram.tiroirBranch = origEntryAspect === 'ORANGE_DIAGONAL' ? 2 : 1;
            engine.tram.tiroirEntrySimSec = engine.tram.tiroirEntrySimSec ?? engine.telemetry.simTimeSec;
            engine.tram.terminusPhase = 'SHUNT_TO_TIROIR';
          }
        }

        const exitS = -144;
        if (
          engine.tram.activeCab === 'A' &&
          engine.prevTramS <= exitS &&
          engine.tram.s > exitS
        ) {
          if (!engine.tram.tiroirShuntOpen && engine.tram.speedKmh > 2.5) {
            engine.telemetry.r17Infractions += 1;
            engine.pushToast('Franchissement signal sortie tiroir origine fermé (infraction consignée).', 'WARNING');
          }
          if (engine.tram.terminusPhase === 'IN_TIROIR') {
            engine.tram.terminusPhase = 'SHUNT_TO_DEPARTURE';
            engine.tram.tiroirEntrySimSec = undefined;
          }
        }
      } else {
        const branch = engine.tram.tiroirBranch ?? 1;
        const excludeSelfTerm =
          engine.tram.terminusPhase === 'IN_TIROIR' || engine.tram.terminusPhase === 'SHUNT_TO_DEPARTURE'
            ? 'PLAYER'
            : undefined;
        engine.tram.tiroirShuntOpen =
          engine.isTerminusTiroirBranchExitOpen(activeTermS, branch, excludeSelfTerm) ||
          (engine.tram.activeCab === 'B' &&
            engine.tram.s < activeTermS + 90 &&
            engine.tram.terminusPhase === 'SHUNT_TO_DEPARTURE');

        if (branch === 2 && engine.tram.s >= activeTermS + 48 && !engine.tram.onDepartureTrack) {
          engine.tram.lateralX = evaluateTerminusTiroirBranchX(engine.tram.s, activeTermS, 2);
          engine.tram.tailLateralX = evaluateTerminusTiroirBranchX(engine.tram.s - TRAM_LENGTH_M, activeTermS, 2);
        }

        if (
          engine.tram.activeCab === 'A' &&
          !engine.tram.onDepartureTrack &&
          engine.prevTramS <= activeTermS + 11 &&
          engine.tram.s > activeTermS + 11
        ) {
          if (!engine.isTerminusTiroirEntryOpen(activeTermS, 'PLAYER') && engine.tram.speedKmh > 2.5) {
            engine.telemetry.r17Infractions += 1;
            engine.pushToast('Franchissement signal entrée tiroir fermé (infraction consignée).', 'WARNING');
          }
          if (
            engine.tram.terminusPhase === 'NONE' ||
            engine.tram.terminusPhase === 'AT_ARRIVAL_PLATFORM'
          ) {
            engine.tram.tiroirBranch = termEntryAspect === 'ORANGE_DIAGONAL' ? 2 : 1;
            engine.tram.tiroirEntrySimSec = engine.tram.tiroirEntrySimSec ?? engine.telemetry.simTimeSec;
            engine.tram.terminusPhase = 'SHUNT_TO_TIROIR';
          }
        }

        const exitS = activeTermS + 90;
        if (
          engine.tram.activeCab === 'B' &&
          engine.prevTramS >= exitS &&
          engine.tram.s < exitS
        ) {
          if (!engine.tram.tiroirShuntOpen && engine.tram.speedKmh > 2.5) {
            engine.telemetry.r17Infractions += 1;
            engine.pushToast('Franchissement signal sortie tiroir fermé (infraction consignée).', 'WARNING');
          }
          if (engine.tram.terminusPhase === 'IN_TIROIR') {
            engine.tram.terminusPhase = 'SHUNT_TO_DEPARTURE';
            engine.tram.tiroirEntrySimSec = undefined;
          }
        }
      }
    }

    // 7e-bis. Trafic routier parallèle continu le long des avenues (coupé aux vitesses rapides >= x12)
    if (worldAiDt > 0 && !isFastScale) {
      engine.updateParallelTraffic(worldAiDt);
    }

    // 7f. Vibrations & SFX synchronisés au franchissement d'aiguilles, croisements (T3a/voirie) et doubles voies
    if (!isFastScale) {
      if (engine.passedTrackFeatureS.size > 0) {
        for (const [k, sTrig] of engine.passedTrackFeatureS) {
          if (Math.abs(engine.tram.s - sTrig) > 55) {
            engine.passedTrackFeatureS.delete(k);
          }
        }
      }
      if (engine.tram.speedKmh > 0.5) {
        const turnoutAudio = engine.getPlayerTramSpatialAudio(78);
        const tryFeature = (
          key: string,
          featureS: number,
          windowM: number,
          amp: number,
          latSign: number,
          kind: 'SWITCH' | 'CROSSING' | 'DOUBLE_TRACK'
        ) => {
          if (!engine.passedTrackFeatureS.has(key) && Math.abs(engine.tram.s - featureS) < windowM) {
            engine.passedTrackFeatureS.set(key, featureS);
            engine.triggerTrackJolt(amp, latSign, kind, turnoutAudio.gain, turnoutAudio.pan);
          }
        };

        for (let i = 0; i < engine.intersections.length; i++) {
          const ix = engine.intersections[i];
          if (Math.abs(engine.tram.s - ix.s) > 8) continue;
          if (ix.hasSwitchIndicator) {
            tryFeature(`sw-${ix.id}`, ix.s, 3.0, 0.92, i % 2 === 0 ? 1 : -1, 'SWITCH');
          } else if (ix.isT3aCrossing) {
            tryFeature('t3a-cross', ix.s, 3.2, 1.25, 1, 'CROSSING');
          } else if (ix.kind === 'INTERSECTION') {
            tryFeature(`rd-${ix.id}`, ix.s, 2.4, 0.52, i % 2 === 0 ? -1 : 1, 'CROSSING');
          }
        }
        if (engine.terminusSwitch) {
          tryFeature('term-diag-in', engine.terminusSwitch.switchStartS, 3.0, 1.15, -1, 'DOUBLE_TRACK');
          if (engine.terminusSwitch.directToDeparture) {
            tryFeature('term-diag-out', engine.terminusSwitch.switchEndS, 3.0, 1.05, 1, 'DOUBLE_TRACK');
          }
        }
        if (engine.originSwitch) {
          tryFeature('orig-diag-in', engine.originSwitch.switchStartS, 3.0, 1.12, 1, 'DOUBLE_TRACK');
          if (engine.originSwitch.directToDeparture) {
            tryFeature('orig-diag-out', engine.originSwitch.switchEndS, 3.0, 1.02, -1, 'DOUBLE_TRACK');
          }
        }
        if (engine.tram.activeCab === 'B' && engine.playerShortTurnStationId) {
          const tpSt = engine.stationById.get(engine.playerShortTurnStationId);
          if (tpSt && tpSt.order > 1) {
            tryFeature(`tp-b-in-${tpSt.id}`, tpSt.s + 54, 3.0, 1.12, 1, 'DOUBLE_TRACK');
            tryFeature(`tp-b-out-${tpSt.id}`, tpSt.s + 24, 3.0, 1.02, -1, 'DOUBLE_TRACK');
          }
        }
        const activeTermS = engine.getActiveTerminusS();
        tryFeature('term-tiroir-in', activeTermS + 10, 3.0, 1.0, 1, 'DOUBLE_TRACK');
        tryFeature('term-tiroir-out', activeTermS + 40, 3.0, 1.08, -1, 'DOUBLE_TRACK');
        if (engine.tram.activeCab === 'B') {
          tryFeature('term-tiroir-plat', activeTermS + 6, 3.0, 1.0, 1, 'DOUBLE_TRACK');
        }
        if (engine.tram.activeCab === 'A') {
          tryFeature('orig-tiroir-out', -96, 3.0, 1.05, 1, 'DOUBLE_TRACK');
          tryFeature('orig-tiroir-plat', -60, 3.0, 1.0, -1, 'DOUBLE_TRACK');
        }
        const orlySwS = engine.direction === 'SOUTHBOUND' ? engine.routeLengthM + 168 : -220;
        tryFeature('orly-depot-sw', orlySwS, 3.0, 0.95, 1, 'SWITCH');
      }

      // 7f-bis. Souffle Doppler des rames passantes + annonces vocales de stations
      engine.updateWalkingListenerPassingWhoosh();
      engine.updateStationVoiceAnnouncements();

      // 7g. Annonces SAEIV automatisées d'ambiance intérieure (modulées par l'affluence)
      if (engine.tram.powered && engine.tram.controlMode !== 'WALKING') {
        engine.autoSaeivCooldownSec -= dt;
        if (
          engine.autoSaeivCooldownSec <= 0 &&
          engine.telemetry.simTimeSec - engine.lastAnnouncementSimSec > 13
        ) {
          const crowdRatio = Math.min(
            1,
            engine.tram.passengerCount / Math.max(1, engine.tram.maxPassengers)
          );
          engine.autoSaeivCooldownSec = 42 - crowdRatio * 14 + Math.random() * 18;
          if (engine.tram.passengerCount >= 12 || engine.tram.doorState !== 'CLOSED') {
            const saeivAmbientScale = 0.55 + crowdRatio * 0.45;
            const seq = engine.autoSaeivSeq++;
            let msg =
              'Pour votre confort et votre sécurité, merci de valider votre titre de transport à chaque montée.';
            if (engine.tram.doorState === 'OPEN') {
              msg =
                engine.tram.passengerCount >= 220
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
            engine.triggerAnnouncement(msg, 'APPROACH', saeivAmbientScale);
          }
        }
      }
    }

    // 8. Continuous Audio gérée dans update() après sous-pas bac à sable
  }

export function updatePlayerTramAutopilotImpl(engine: TramSimulationEngine, dt: number) {
    if (!engine.tram.powered) {
      engine.tram.powered = true;
      engine.tram.headlights = true;
    }
    if (engine.tram.isEmergencyBrake && engine.tram.speedKmh < 0.5) {
      engine.tram.isEmergencyBrake = false;
      engine.tram.emergencyReason = null;
    }
    if (engine.tram.doorManualFixNeeded) {
      engine.tram.doorManualFixNeeded = false;
      engine.tram.doorManualPhase = 'NONE';
      engine.tram.blockedDoorIndex = null;
      engine.tram.blockedDoorSide = null;
      engine.tram.doorForceCloseNeeded = false;
    }
    if (engine.tram.passengerAlarmActive && engine.tram.speedKmh < 1.0) {
      engine.tram.passengerAlarmActive = false;
    }
    // Conduite autonome T14 : gestion DJ, tension 25kV/750V, désembuage, palette PMR & défaut aiguillage
    if (engine.lineId === 'T14') {
      if ((engine.tram.windshieldFog ?? 0) > 0.35 && !engine.tram.defoggerOn) {
        engine.tram.defoggerOn = true;
      }
      if (engine.tram.djTripped) {
        engine.tram.throttleCommand = 0;
        engine.tram.notch = 0;
        engine.resetCircuitBreaker();
      }
      const dirSignAi = engine.tram.activeCab === 'A' ? 1 : -1;
      for (const z of engine.powerSections) {
        const distAhead = dirSignAi > 0 ? z.startS - engine.tram.s : engine.tram.s - z.endS;
        if (distAhead >= -4 && distAhead <= 38) {
          if (z.kind === 'CHANGEOVER_25KV_750V' && engine.tram.voltageMode !== z.toVoltage) {
            engine.tram.voltageMode = z.toVoltage;
            engine.tram.targetVoltageMode = z.toVoltage;
          }
          if (engine.tram.throttleCommand > 0 && engine.tram.speedKmh > 12) {
            engine.tram.throttleCommand = 0;
            engine.tram.notch = 0;
          }
        }
      }
      for (const sw of engine.manualSwitchFaults) {
        if (sw.state === 'FAULTED') {
          const distSw = dirSignAi > 0 ? sw.s - engine.tram.s : engine.tram.s - sw.s;
          if (distSw >= 0 && distSw <= 16 && engine.tram.speedKmh < 1.2) {
            engine.throwManualSwitch(sw.id);
          }
        }
      }
      const stAtAi = engine.findPlatformAtTram();
      if (stAtAi && stAtAi.pmrWaiting && !stAtAi.pmrBoardedThisStop && engine.tram.doorState === 'OPEN') {
        if ((engine.tram.pmrRampState ?? 'RETRACTED') === 'RETRACTED') {
          engine.togglePmrRamp();
        }
      } else if (
        (engine.tram.pmrRampState ?? 'RETRACTED') === 'DEPLOYED' &&
        !engine.tram.pmrBoardingActive
      ) {
        engine.togglePmrRamp();
      }
    }
    engine.resetVacma(false);

    // Réponse autonome du conducteur IA en cas d'appel radio PCC sur la rame joueur
    if (engine.activeRadioIncident) {
      engine.aiRadioDecisionTimer += dt;
      if (engine.aiRadioDecisionTimer >= 3.2) {
        engine.aiRadioDecisionTimer = 0;
        const opts = engine.activeRadioIncident.options;
        const chosen =
          opts.find((o) => o.id === 'ordre-ecrit' || o.id === 'marche-vue-gong' || o.id === 'rearmement' || o.id === 'appel-medecin' || o.id === 'controle-cameras') ??
          opts[1] ??
          opts[0];
        if (chosen) {
          engine.resolveRadioIncident(chosen.id);
        }
      }
    } else {
      engine.aiRadioDecisionTimer = 0;
    }

    // Dégagement autonome porte bloquée si pas d'intervention manuelle obligatoire
    if (engine.tram.blockedDoorIndex !== null && !engine.tram.doorManualFixNeeded) {
      if (engine.aiDriverDwellTimer <= 0) {
        engine.aiDriverDwellTimer = 4.2;
      } else {
        engine.aiDriverDwellTimer -= dt;
        if (engine.aiDriverDwellTimer <= 0) {
          engine.ringGong();
          engine.forceCloseDoors(true);
          engine.aiDriverDwellTimer = 3.5;
        }
      }
    }

    const isCabA = engine.tram.activeCab === 'A';
    const termS = engine.getActiveTerminusS();
    const activeTermSt = engine.getActiveTerminusStation();
    const origSt = engine.stations[0];
    const personalTpSt = engine.playerShortTurnStationId
      ? engine.stationById.get(engine.playerShortTurnStationId) ?? null
      : null;

    const playerInterruptedHere = engine.isTrafficInterruptedAt(engine.tram.s);
    const atPlatEarly = engine.findPlatformAtTram();
    if (engine.pccRegulation.holdUntilNotice) {
      engine.tram.throttleCommand = -0.55;
      engine.tram.notch = -2;
      return;
    }
    if (playerInterruptedHere) {
      if (
        (atPlatEarly && engine.tram.speedKmh < 1.8) ||
        engine.tram.doorState !== 'CLOSED' ||
        (engine.tram.terminusPhase !== 'NONE' && engine.tram.terminusPhase !== 'RETURN_READY')
      ) {
        engine.tram.throttleCommand = -0.55;
        engine.tram.notch = -2;
        if (atPlatEarly && engine.tram.speedKmh < 1.2 && engine.tram.doorState === 'CLOSED') {
          engine.toggleDoors(engine.getPlatformSideForActiveCab(atPlatEarly), true);
        }
        return;
      }
    }

    // 0. Sortie initiale du dépôt d'Orly (05h00, Cab A en s < -155)
    if (engine.tram.terminusPhase === 'FROM_DEPOT') {
      if (engine.tram.doorState !== 'CLOSED' || !engine.tram.doorsLocked) {
        engine.tram.throttleCommand = 0;
        engine.tram.notch = 0;
        if (engine.tram.doorState === 'CLOSED') {
          engine.lockDoors();
        } else if (engine.tram.doorState === 'CLOSING') {
          engine.pendingLockOnClose = true;
          engine.tram.authorizedSide = null;
        } else {
          engine.tram.authorizedSide = null;
          engine.beginSideClosing('BOTH', true, false);
        }
        return;
      }
      const depDist = Math.max(0, 0 - engine.tram.s);
      if (depDist <= 1.2) {
        engine.tram.speedMs = 0;
        engine.tram.speedKmh = 0;
        engine.tram.throttleCommand = 0;
        engine.tram.notch = 0;
      } else {
        const req = Math.sqrt(2 * 0.9 * depDist);
        if (engine.tram.speedMs > Math.min(5.2, req)) {
          engine.tram.throttleCommand = -0.45;
          engine.tram.notch = -2;
        } else {
          engine.tram.throttleCommand = 0.35;
          engine.tram.notch = 1;
        }
      }
      return;
    }

    // 1. Manœuvre vers l'un des 2 tiroirs parallèles (Branche 1 ou Branche 2 en dérivation Y)
    if (engine.tram.terminusPhase === 'SHUNT_TO_TIROIR') {
      if (engine.tram.doorState !== 'CLOSED' || !engine.tram.doorsLocked) {
        engine.tram.throttleCommand = 0;
        engine.tram.notch = 0;
        if (engine.tram.doorState === 'CLOSED') {
          engine.lockDoors();
        } else if (engine.tram.doorState === 'CLOSING') {
          engine.pendingLockOnClose = true;
          engine.tram.authorizedSide = null;
        } else {
          engine.tram.authorizedSide = null;
          engine.beginSideClosing('BOTH', true, false);
        }
        return;
      }
      const tiroirEntryBlocked = isCabA
        ? engine.tram.s <= termS + 11 && !engine.isTerminusTiroirEntryOpen(termS, 'PLAYER')
        : engine.tram.s >= -57 && !engine.isOriginTiroirEntryOpen('PLAYER');
      const desiredTiroirS = isCabA ? termS + 148 : -200;
      const tiroirDist = isCabA ? desiredTiroirS - engine.tram.s : engine.tram.s - desiredTiroirS;
      const stopTargetDist = tiroirEntryBlocked
        ? Math.max(0, isCabA ? termS + 5 - engine.tram.s : engine.tram.s - -52)
        : Math.max(0, tiroirDist);
      if (stopTargetDist <= 1.2) {
        engine.tram.speedMs = 0;
        engine.tram.speedKmh = 0;
        engine.tram.throttleCommand = 0;
        engine.tram.notch = 0;
      } else {
        const req = Math.sqrt(2 * 0.9 * stopTargetDist);
        if (engine.tram.speedMs > Math.min(5.2, req)) {
          engine.tram.throttleCommand = -0.45;
          engine.tram.notch = -2;
        } else {
          engine.tram.throttleCommand = 0.35;
          engine.tram.notch = 1;
        }
      }
      return;
    }

    // 2. Attente en tiroir parallèle -> changement de cabine autonome (sauf si verrouillé Dépôt d'Orly)
    if (engine.tram.terminusPhase === 'IN_TIROIR') {
      engine.tram.speedMs = 0;
      engine.tram.speedKmh = 0;
      engine.tram.throttleCommand = 0;
      engine.tram.notch = 0;
      if (engine.playerLockedToOrlyDepot || (engine.playerRoutedToOrlyDepot && !engine.isSingleTrack && ((engine.direction === 'SOUTHBOUND' && isCabA) || (engine.direction === 'NORTHBOUND' && !isCabA)))) {
        engine.evacuatedEmptyRun = true;
        engine.tram.returnDepartureSimSec = null;
        engine.tram.departureCountdownSec = null;
        engine.tram.departureAuthorized = false;
        engine.tram.terminusPhase = 'TO_DEPOT';
        return;
      }
      engine.aiDriverDwellTimer = Math.max(0, engine.aiDriverDwellTimer - dt);
      const branch = engine.tram.tiroirBranch ?? 1;
      const shuntClear = isCabA
        ? engine.isTerminusTiroirBranchExitOpen(engine.getLineTerminusS(), branch, 'PLAYER')
        : engine.isOriginTiroirBranchExitOpen(branch, 'PLAYER');
      if (engine.aiDriverDwellTimer <= 0 && shuntClear) {
        engine.applyCabSwitchGeometryAndSchedule(isCabA ? 'B' : 'A', true);
        engine.aiDriverDwellTimer = 6.0;
      }
      return;
    }

    // 2b. Rentrée directe au dépôt d'Orly en pilote automatique
    if (engine.tram.terminusPhase === 'TO_DEPOT') {
      if (engine.tram.doorState !== 'CLOSED' || !engine.tram.doorsLocked) {
        engine.tram.throttleCommand = 0;
        engine.tram.notch = 0;
        if (engine.tram.doorState === 'CLOSED') {
          engine.lockDoors();
        } else if (engine.tram.doorState === 'CLOSING') {
          engine.pendingLockOnClose = true;
          engine.tram.authorizedSide = null;
        } else {
          engine.tram.authorizedSide = null;
          engine.beginSideClosing('BOTH', true, false);
        }
        return;
      }
      const depotStopS = engine.direction === 'SOUTHBOUND' ? engine.routeLengthM + 485 : -535;
      const depotDist = isCabA ? depotStopS - engine.tram.s : engine.tram.s - depotStopS;
      const sigBlocked =
        engine.orlyDepotSignal !== null &&
        engine.orlyDepotSignal.aspect === 'CLOSED' &&
        (isCabA ? engine.tram.s < engine.routeLengthM + 168 : engine.tram.s > -220);
      if (sigBlocked || depotDist <= 1.2) {
        engine.tram.speedMs = 0;
        engine.tram.speedKmh = 0;
        engine.tram.throttleCommand = 0;
        engine.tram.notch = 0;
      } else {
        const req = Math.sqrt(2 * 0.85 * Math.max(0, depotDist));
        if (engine.tram.speedMs > Math.min(5.6, req)) {
          engine.tram.throttleCommand = -0.45;
          engine.tram.notch = -2;
        } else {
          engine.tram.throttleCommand = 0.35;
          engine.tram.notch = 1;
        }
      }
      return;
    }

    // 3. Reprise du quai de départ après tiroir (Cab B: -s vers termS - 45, Cab A: +s vers 0)
    if (engine.tram.terminusPhase === 'SHUNT_TO_DEPARTURE') {
      if (engine.tram.doorState !== 'CLOSED' || !engine.tram.doorsLocked) {
        engine.tram.throttleCommand = 0;
        engine.tram.notch = 0;
        if (engine.tram.doorState === 'CLOSED') {
          engine.lockDoors();
        } else if (engine.tram.doorState === 'CLOSING') {
          engine.pendingLockOnClose = true;
          engine.tram.authorizedSide = null;
        } else {
          engine.tram.authorizedSide = null;
          engine.beginSideClosing('BOTH', true, false);
        }
        return;
      }
      const branch = engine.tram.tiroirBranch ?? 1;
      const alreadyPassedExitSignal = isCabA
        ? engine.tram.s > -144
        : engine.tram.s < engine.getLineTerminusS() + 90;
      engine.tram.tiroirShuntOpen =
        alreadyPassedExitSignal ||
        (isCabA
          ? engine.isOriginTiroirBranchExitOpen(branch, 'PLAYER')
          : engine.isTerminusTiroirBranchExitOpen(engine.getLineTerminusS(), branch, 'PLAYER'));
      const depStopS = isCabA ? 0 : engine.getLineTerminusS() - 45;
      const depDist = isCabA ? depStopS - engine.tram.s : engine.tram.s - depStopS;
      if (!engine.tram.tiroirShuntOpen || depDist <= 1.2) {
        engine.tram.speedMs = 0;
        engine.tram.speedKmh = 0;
        engine.tram.throttleCommand = 0;
        engine.tram.notch = 0;
      } else {
        const req = Math.sqrt(2 * 0.9 * depDist);
        if (engine.tram.speedMs > Math.min(5.0, req)) {
          engine.tram.throttleCommand = -0.45;
          engine.tram.notch = -2;
        } else {
          engine.tram.throttleCommand = 0.35;
          engine.tram.notch = 1;
        }
      }
      return;
    }

    // 4. Fin de dépose à quai d'arrivée (terminus provisoire sans tiroir ou diagonal) -> ouverture/dépose/fermeture normale puis rebroussement
    if (engine.tram.terminusPhase === 'AT_ARRIVAL_PLATFORM') {
      engine.tram.speedMs = 0;
      engine.tram.speedKmh = 0;
      engine.tram.throttleCommand = 0;
      engine.tram.notch = 0;
      const arrPlat = engine.findPlatformAtTram();
      if (engine.tram.passengerCount > 0) {
        engine.activeStopAlightLeft = Math.max(engine.activeStopAlightLeft, engine.tram.passengerCount);
      }
      if (engine.tram.doorState === 'CLOSED' && engine.tram.passengerCount > 0 && arrPlat) {
        engine.toggleDoors(engine.getPlatformSideForActiveCab(arrPlat), true);
        engine.aiDriverDwellTimer = 4.5;
        return;
      }
      engine.aiDriverDwellTimer = Math.max(0, engine.aiDriverDwellTimer - dt);
      if (
        (engine.tram.doorState === 'OPEN' || engine.tram.doorState === 'OPENING') &&
        engine.tram.passengerCount === 0 &&
        engine.aiDriverDwellTimer <= 0
      ) {
        if (arrPlat) {
          engine.toggleDoors(engine.getPlatformSideForActiveCab(arrPlat), true);
        } else {
          engine.tram.authorizedSide = null;
          engine.beginSideClosing('BOTH', true, false);
        }
        return;
      }
      if (engine.tram.doorState === 'CLOSING') {
        engine.pendingLockOnClose = true;
        engine.tram.authorizedSide = null;
        return;
      }
      if (engine.tram.doorState === 'CLOSED') {
        if (!engine.tram.doorsLocked) {
          engine.lockDoors();
          return;
        }
        if (engine.tram.passengerCount === 0) {
          const targetOther = isCabA ? 'B' : 'A';
          engine.applyCabSwitchGeometryAndSchedule(targetOther, true);
          engine.aiDriverDwellTimer = 7.0;
          return;
        }
      }
      return;
    }

    // 5. Quai de départ (terminus ou TP) : ouverture, régulation SAEIV, fermeture normale + verrouillage puis départ
    if (engine.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM') {
      engine.tram.speedMs = 0;
      engine.tram.speedKmh = 0;
      engine.tram.throttleCommand = 0;
      engine.tram.notch = 0;

      if (
        isCabA &&
        ((engine.tram.onDepartureTrack && engine.tram.s >= termS - 65) ||
          (personalTpSt && Math.abs(engine.tram.s - personalTpSt.s) <= 22))
      ) {
        const platHere = engine.findPlatformAtTram();
        if (engine.tram.passengerCount > 0) {
          engine.activeStopAlightLeft = Math.max(engine.activeStopAlightLeft, engine.tram.passengerCount);
        }
        if (engine.tram.doorState === 'CLOSED' && platHere) {
          engine.toggleDoors(engine.getPlatformSideForActiveCab(platHere), true);
          engine.aiDriverDwellTimer = 5.5;
          return;
        }
        if (engine.tram.doorState === 'OPENING' || engine.tram.doorState === 'OPEN') {
          engine.applyCabSwitchGeometryAndSchedule('B', true);
          engine.aiDriverDwellTimer = engine.playerPaceMode === 'CATCHUP' ? 5.0 : 7.0;
          return;
        }
        if (engine.tram.doorState === 'CLOSING') {
          engine.pendingLockOnClose = true;
          engine.tram.authorizedSide = null;
          return;
        }
        return;
      }

      if (
        !isCabA &&
        ((personalTpSt && Math.abs(engine.tram.s - (personalTpSt.s - 45)) <= 22) ||
          (engine.tram.onDepartureTrack && engine.tram.s <= 15))
      ) {
        const platHere = engine.findPlatformAtTram();
        if (engine.tram.passengerCount > 0) {
          engine.activeStopAlightLeft = Math.max(engine.activeStopAlightLeft, engine.tram.passengerCount);
        }
        if (engine.tram.doorState === 'CLOSED' && platHere) {
          engine.toggleDoors(engine.getPlatformSideForActiveCab(platHere), true);
          engine.aiDriverDwellTimer = 5.5;
          return;
        }
        if (engine.tram.doorState === 'OPENING' || engine.tram.doorState === 'OPEN') {
          engine.applyCabSwitchGeometryAndSchedule('A', true);
          engine.aiDriverDwellTimer = engine.playerPaceMode === 'CATCHUP' ? 5.0 : 7.0;
          return;
        }
        if (engine.tram.doorState === 'CLOSING') {
          engine.pendingLockOnClose = true;
          engine.tram.authorizedSide = null;
          return;
        }
        return;
      }

      const depPlat = engine.findPlatformAtTram();
      const awayFromDeparturePlat =
        !depPlat &&
        ((isCabA && engine.tram.s > 16 && engine.tram.s < termS - 70) ||
          (!isCabA && engine.tram.s < termS - 62 && engine.tram.s > 16));
      if (awayFromDeparturePlat) {
        engine.tram.onDepartureTrack = false;
        engine.tram.terminusPhase = isCabA ? 'NONE' : 'RETURN_READY';
        engine.tram.returnDepartureSimSec = null;
        engine.tram.departureCountdownSec = null;
      } else {
        if (engine.tram.returnDepartureSimSec === null) {
          engine.tram.returnDepartureSimSec = engine.telemetry.simTimeSec;
        }
        const remDepSec = engine.tram.returnDepartureSimSec - engine.telemetry.simTimeSec;
        engine.aiDriverDwellTimer = Math.max(0, engine.aiDriverDwellTimer - dt);
        if (engine.activeStopAlightLeft > 0) {
          engine.aiDriverDwellTimer = Math.max(
            engine.aiDriverDwellTimer,
            engine.playerPaceMode === 'CATCHUP' ? 2.4 : 3.2
          );
        }

        if (engine.tram.doorState === 'CLOSING') {
          engine.pendingLockOnClose = true;
          engine.tram.authorizedSide = null;
          return;
        }

        if (engine.tram.doorState === 'CLOSED' && !engine.tram.doorsLocked) {
          engine.lockDoors();
          return;
        }

        if (
          engine.tram.doorState === 'CLOSED' &&
          !engine.tram.departureAuthorized &&
          remDepSec > 3.5 &&
          depPlat
        ) {
          engine.toggleDoors(engine.getPlatformSideForActiveCab(depPlat), true);
          engine.aiDriverDwellTimer = engine.playerPaceMode === 'CATCHUP' ? 4.5 : 7.0;
          return;
        }

        const depDemandActive =
          engine.getDoorDemandActive(depPlat) && engine.doorOpenDurationAtStopSec < 55;
        if (
          engine.tram.doorState === 'OPEN' &&
          engine.activeStopAlightLeft <= 0 &&
          !depDemandActive &&
          engine.aiDriverDwellTimer <= 0 &&
          (remDepSec <= 3.0 || engine.tram.departureAuthorized || remDepSec <= 0.5)
        ) {
          if (depPlat) {
            engine.toggleDoors(engine.getPlatformSideForActiveCab(depPlat), true);
          } else {
            engine.tram.authorizedSide = null;
            engine.beginSideClosing('BOTH', true, false);
          }
          return;
        }

        if (
          engine.tram.doorState === 'CLOSED' &&
          engine.tram.doorsLocked &&
          (engine.tram.departureAuthorized || remDepSec <= 1.5)
        ) {
          engine.tram.departureAuthorized = true;
          engine.tram.departureCountdownSec = 0;
          if (isCabA && engine.stations[0]) {
            engine.stations[0].served = true;
            engine.stations[0].actualDepartureSec = engine.telemetry.simTimeSec;
            engine.nextStationIndex = Math.min(engine.stations.length - 1, 1);
            engine.lastTrack1DepartSimSec = engine.telemetry.simTimeSec;
            engine.tram.terminusPhase = 'NONE';
          } else {
            if (depPlat) {
              engine.returnServedIds.add(depPlat.id);
              depPlat.lastServedOppSimSec = engine.telemetry.simTimeSec;
            } else if (engine.tram.s >= termS - 65) {
              engine.returnServedIds.add(activeTermSt.id);
              activeTermSt.lastServedOppSimSec = engine.telemetry.simTimeSec;
            }
            engine.lastTrack2DepartSimSec = engine.telemetry.simTimeSec;
            engine.tram.terminusPhase = 'RETURN_READY';
          }
        } else {
          return;
        }
      }
    }

    const atPlat = engine.findPlatformAtTram();
    if (atPlat && (engine.tram.doorState !== 'CLOSED' || !engine.tram.doorsLocked)) {
      engine.tram.throttleCommand = 0;
      engine.tram.notch = 0;
      engine.aiDriverDwellTimer = Math.max(0, engine.aiDriverDwellTimer - dt);
      const isTermPlat = isCabA
        ? atPlat.id === activeTermSt.id && engine.tram.passengerCount > 0
        : (atPlat.id === origSt.id || atPlat.id === personalTpSt?.id) && engine.tram.passengerCount > 0;
      if (isTermPlat) {
        engine.activeStopAlightLeft = Math.max(engine.activeStopAlightLeft, engine.tram.passengerCount);
      }
      const stillBoardingHere =
        engine.getDoorDemandActive(atPlat) && engine.doorOpenDurationAtStopSec < 55;
      if (
        (engine.tram.doorState === 'OPEN' || engine.tram.doorState === 'OPENING') &&
        engine.aiDriverDwellTimer <= 0 &&
        !isTermPlat &&
        !stillBoardingHere
      ) {
        engine.toggleDoors(engine.getPlatformSideForActiveCab(atPlat), true);
      } else if (engine.tram.doorState === 'CLOSING') {
        engine.pendingLockOnClose = true;
        engine.tram.authorizedSide = null;
      } else if (engine.tram.doorState === 'CLOSED' && !engine.tram.doorsLocked) {
        engine.lockDoors();
      }
      return;
    }
    if (!atPlat && (engine.tram.doorState !== 'CLOSED' || !engine.tram.doorsLocked)) {
      engine.tram.throttleCommand = 0;
      engine.tram.notch = 0;
      if (engine.tram.doorState === 'CLOSED') {
        engine.lockDoors();
      } else if (engine.tram.doorState === 'CLOSING') {
        engine.pendingLockOnClose = true;
        engine.tram.authorizedSide = null;
      } else if (engine.tram.blockedDoorIndex !== null || engine.tram.doorForceCloseNeeded) {
        engine.forceCloseDoors(true);
      } else {
        engine.tram.authorizedSide = null;
        engine.beginSideClosing('BOTH', true, false);
      }
      return;
    }

    // Prochaine station devant la rame joueur (Cab A sens +s, Cab B sens -s), en respectant Sauter arrêt & TP individuel
    // Ne jamais marquer une station comme desservie avant d'avoir quitté la zone de quai (±11.5 m)
    const tramLenAuto = engine.getTramLengthM();
    let nextStopS: number | null = null;
    let nextStopSt: RouteStation | null = null;
    const closedPastTol = 11.5;
    if (isCabA) {
      for (const st of engine.stations) {
        if (personalTpSt && st.s > personalTpSt.s + 2) break;
        if (st.s < engine.tram.s - closedPastTol && st.id !== activeTermSt.id) {
          st.served = true;
          continue;
        }
        const isSkipped =
          ((engine.playerSkipNextStop && engine.playerSkipTargetStationId === st.id) ||
            engine.closedStationIds.has(st.id)) &&
          st.id !== activeTermSt.id;
        if (
          st.order === 1 &&
          !st.served &&
          engine.tram.terminusPhase === 'NONE' &&
          engine.tram.departureAuthorized &&
          engine.tram.s >= -10 &&
          engine.tram.s <= 18
        ) {
          st.served = true;
          continue;
        }
        if (!st.served && !isSkipped && st.s >= engine.tram.s - closedPastTol) {
          nextStopS = st.s;
          nextStopSt = st;
          break;
        }
      }
    } else {
      for (let i = engine.stations.length - 1; i >= 0; i--) {
        const st = engine.stations[i];
        const stopS = st.s - tramLenAuto;
        if (personalTpSt && st.s < personalTpSt.s - 2) break;
        const isFinalB = st.id === origSt.id || st.id === personalTpSt?.id;
        if (stopS > engine.tram.s + closedPastTol && !isFinalB) {
          engine.returnServedIds.add(st.id);
          continue;
        }
        if (
          engine.tram.terminusPhase === 'RETURN_READY' &&
          st.id === activeTermSt.id &&
          engine.tram.s >= termS - 65
        ) {
          continue;
        }
        const isSkipped =
          ((engine.playerSkipNextStop && engine.playerSkipTargetStationId === st.id) ||
            engine.closedStationIds.has(st.id)) &&
          !isFinalB;
        if (!engine.returnServedIds.has(st.id) && !isSkipped && stopS <= engine.tram.s + closedPastTol) {
          nextStopS = stopS;
          nextStopSt = st;
          break;
        }
      }
    }

    if (playerInterruptedHere) {
      const intSt = engine.findNearestStationAheadForInterruption(
        isCabA ? 1 : 2,
        engine.tram.s,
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
    let blockingUndetectedIx: IntersectionState | null = null;
    const playerDivertedToTermDep =
      isCabA && engine.tram.onDepartureTrack && engine.tram.s >= termS - 95;
    const playerDepartingTermB =
      !isCabA && engine.tram.s >= termS - 65 && engine.tram.s <= termS + 20;
    const diagOrigAnchorS =
      personalTpSt && personalTpSt.order > 1 && engine.tram.s >= personalTpSt.s - 62
        ? personalTpSt.s
        : 0;
    const playerDivertedToOrigDep =
      !isCabA &&
      engine.tram.onDepartureTrack &&
      engine.tram.s <= diagOrigAnchorS + 68 &&
      engine.tram.s >= diagOrigAnchorS - 62;

    const autoLookaheadM = 400;
    for (const ix of engine.intersections) {
      if (isCabA) {
        const isTrack1TermRailSignal =
          (ix.kind === 'STATION_ENTRY' ||
            ix.kind === 'STATION_EXIT' ||
            ix.kind === 'SPACING_SWITCH') &&
          ix.s >= termS - 85 &&
          ix.s <= termS + 25;
        if (playerDivertedToTermDep && isTrack1TermRailSignal) continue;
        const lineS = ix.s - ix.widthM * 0.5 - 3.5;
        const distToLine = lineS - engine.tram.s;
        if (distToLine < -0.5 || distToLine >= autoLookaheadM) continue;

        const hasFaultOverride = (ix.faultTimer ?? 0) > 0 && engine.pccOverrideSignalId === ix.id;
        const carOnRails =
          ix.kind === 'INTERSECTION' &&
          ix.vehicles.some((v) => Math.abs(v.lateralPos) < 2.2 && (v.strandedOnRails || v.speedMs < 4.5));
        const discStop = ix.r17 === 'DISC' && (distToLine > 18 || engine.tram.speedMs < 5.5);
        const obstacleBlocking =
          engine.emergencyVehicleIxId === ix.id ||
          engine.blockingCarIxId === ix.id ||
          engine.openSignalStrandedIxId === ix.id;
        if (
          (ix.r17 === 'HORIZONTAL' && !hasFaultOverride) ||
          discStop ||
          carOnRails ||
          ((ix.faultTimer ?? 0) > 0 && !hasFaultOverride) ||
          obstacleBlocking
        ) {
          const cand = Math.max(engine.tram.s, lineS);
          if (redStopS === null || cand < redStopS) {
            redStopS = cand;
            blockingFaultIx = (ix.faultTimer ?? 0) > 0 && !hasFaultOverride ? ix : null;
            blockingObstacleIxId =
              engine.openSignalStrandedIxId === ix.id || engine.blockingCarIxId === ix.id ? ix.id : null;
            const notArmedExit =
              ix.kind === 'STATION_EXIT' && engine.exitSigArmedId !== ix.id;
            const undetectedHere =
              ix.r17 === 'HORIZONTAL' &&
              !hasFaultOverride &&
              !engine.isTrafficInterruptedAt(ix.s) &&
              (ix.faultTimer ?? 0) <= 0 &&
              (!ix.sacDiamond || !ix.loopTriggered || notArmedExit || Boolean(ix.timedOutAwaitingRedetect));
            blockingUndetectedIx = undetectedHere ? ix : null;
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
        const distToLine = engine.tram.s - stopLineS;
        if (distToLine < -0.5 || distToLine >= autoLookaheadM) continue;

        const hasFaultOverride = (ix.faultTimer ?? 0) > 0 && engine.pccOverrideSignalId === ix.id;
        const carOnRails =
          ix.kind === 'INTERSECTION' &&
          ix.vehicles.some(
            (v) =>
              v.lateralPos > -5.5 &&
              v.lateralPos < -1.7 &&
              (v.strandedOnRails || v.speedMs < 4.5)
          );
        const revAspect = ix.r17Rev ?? ix.r17;
        const discStop = revAspect === 'DISC' && (distToLine > 18 || engine.tram.speedMs < 5.5);
        const obstacleBlocking =
          engine.emergencyVehicleIxId === ix.id ||
          engine.blockingCarIxId === ix.id ||
          engine.openSignalStrandedIxId === ix.id;
        if (
          (revAspect === 'HORIZONTAL' && !hasFaultOverride) ||
          discStop ||
          carOnRails ||
          ((ix.faultTimer ?? 0) > 0 && !hasFaultOverride) ||
          obstacleBlocking
        ) {
          const cand = Math.min(engine.tram.s, stopLineS);
          if (redStopS === null || cand > redStopS) {
            redStopS = cand;
            blockingFaultIx = (ix.faultTimer ?? 0) > 0 && !hasFaultOverride ? ix : null;
            blockingObstacleIxId =
              engine.openSignalStrandedIxId === ix.id || engine.blockingCarIxId === ix.id ? ix.id : null;
            const revDiamond = ix.sacDiamondRev ?? ix.sacDiamond;
            const undetectedHere =
              revAspect === 'HORIZONTAL' &&
              !hasFaultOverride &&
              !engine.isTrafficInterruptedAt(ix.s) &&
              (ix.faultTimer ?? 0) <= 0 &&
              (!revDiamond || Boolean(ix.timedOutAwaitingRedetectRev));
            blockingUndetectedIx = undetectedHere ? ix : null;
          }
        }
      }
    }

    if (isCabA && engine.terminusSwitch && engine.terminusSwitch.aspect === 'RED_HORIZONTAL') {
      const swDist = engine.terminusSwitch.s - 3 - engine.tram.s;
      if (swDist >= -0.5 && swDist < autoLookaheadM) {
        redStopS = Math.min(redStopS ?? Infinity, Math.max(engine.tram.s, engine.terminusSwitch.s - 3));
      }
    }
    if (!isCabA && engine.originSwitch && engine.originSwitch.aspect === 'RED_HORIZONTAL') {
      const swDist = engine.tram.s - (engine.originSwitch.s + 3);
      if (swDist >= -0.5 && swDist < autoLookaheadM) {
        redStopS = Math.max(redStopS ?? -Infinity, Math.min(engine.tram.s, engine.originSwitch.s + 3));
      }
    }

    for (const sc of engine.visibleIncidents) {
      if (
        sc.kind === 'BLOCKING_VEHICLE' ||
        sc.kind === 'POLICE_INTERVENTION' ||
        sc.kind === 'SAMU_AMBULANCE'
      ) {
        if (isCabA && Math.abs(sc.lateralX) < 2.0) {
          const stopS = sc.s - 18;
          if (stopS >= engine.tram.s - 0.5 && stopS - engine.tram.s < autoLookaheadM) {
            redStopS = Math.min(redStopS ?? Infinity, Math.max(engine.tram.s, stopS));
          }
        } else if (!isCabA && sc.lateralX < -1.2 && sc.lateralX > -6.0) {
          const stopS = sc.s + 18;
          if (stopS <= engine.tram.s + 0.5 && engine.tram.s - stopS < autoLookaheadM) {
            redStopS = Math.max(redStopS ?? -Infinity, Math.min(engine.tram.s, stopS));
          }
        }
      }
    }

    if (isCabA) {
      for (const a of engine.aheadTrams) {
        if (
          Math.abs((a.lateralX ?? 0) - engine.tram.lateralX) < 1.8 &&
          a.s > engine.tram.s &&
          a.s - engine.tram.s < autoLookaheadM
        ) {
          redStopS = Math.min(redStopS ?? Infinity, Math.max(engine.tram.s, a.s - TRAM_LENGTH_M - 18));
        }
      }
    } else {
      for (const o of engine.oppositeTrams) {
        if (
          Math.abs((o.lateralX ?? -3.6) - engine.tram.lateralX) < 1.8 &&
          o.s < engine.tram.s &&
          engine.tram.s - o.s < autoLookaheadM
        ) {
          redStopS = Math.max(redStopS ?? -Infinity, Math.min(engine.tram.s, o.s + TRAM_LENGTH_M + 18));
        }
      }
    }

    if (playerInterruptedHere && nextStopSt && nextStopS !== null) {
      const intTrack: 1 | 2 = isCabA ? 1 : 2;
      const intOccupied =
        intTrack === 1
          ? engine.isTrack1StationPlatformOccupied(nextStopSt, 'PLAYER')
          : engine.isTrack2StationPlatformOccupied(nextStopSt, 'PLAYER');
      if (intOccupied) {
        const entryStop = engine.getInterruptionStationEntryStopS(intTrack, nextStopSt);
        if (isCabA && entryStop >= engine.tram.s - 1.5) {
          redStopS = Math.min(redStopS ?? Infinity, Math.max(engine.tram.s, entryStop));
        } else if (!isCabA && entryStop <= engine.tram.s + 1.5) {
          redStopS = Math.max(redStopS ?? -Infinity, Math.min(engine.tram.s, entryStop));
        }
      }
      const hazStop = engine.getInterruptionTrackHazardStopS(intTrack, engine.tram.s, nextStopS, 'PLAYER');
      if (hazStop !== null) {
        redStopS = isCabA
          ? Math.min(redStopS ?? Infinity, hazStop)
          : Math.max(redStopS ?? -Infinity, hazStop);
      }
    }

    // Actions autonomes de l'autopilote face aux obstacles & feux en défaut
    const distToRed =
      redStopS !== null ? (isCabA ? redStopS - engine.tram.s : engine.tram.s - redStopS) : 999;
    if (
      blockingObstacleIxId &&
      redStopS !== null &&
      distToRed < 32 &&
      engine.aiAutopilotHornCooldownSec <= 0
    ) {
      engine.aiAutopilotHornCooldownSec = 2.0;
      if (engine.openSignalStrandedIxId === blockingObstacleIxId) {
        engine.soundHorn();
      } else {
        engine.ringGong();
      }
    }
    if (
      blockingFaultIx &&
      redStopS !== null &&
      distToRed < 14 &&
      engine.tram.speedKmh < 1.0
    ) {
      engine.aiAutopilotFaultWaitSec += dt;
      if (engine.aiAutopilotFaultWaitSec >= 3.0) {
        engine.aiAutopilotFaultWaitSec = 0;
        engine.callPcc();
      }
    } else {
      engine.aiAutopilotFaultWaitSec = 0;
    }

    // Détection automatique par l'IA joueur devant un signal fermé qui ne la détecte pas (perte boucle, timeout, sortie station non armée)
    const doorsReadyForExit =
      blockingUndetectedIx?.kind !== 'STATION_EXIT' ||
      (engine.tram.doorState === 'CLOSED' && engine.tram.doorsLocked);
    if (
      blockingUndetectedIx &&
      doorsReadyForExit &&
      redStopS !== null &&
      distToRed < 16 &&
      Math.abs(engine.tram.speedKmh) < 1.0
    ) {
      engine.aiAutopilotSignalWaitSec += dt;
      if (engine.aiAutopilotSignalWaitSec >= 2.2) {
        engine.aiAutopilotSignalWaitSec = 0;
        if (engine.aiAutopilotHornCooldownSec <= 0) {
          engine.aiAutopilotHornCooldownSec = 2.0;
          engine.ringGong(true);
        }
        engine.forceSignalDetectionAtCab(blockingUndetectedIx, isCabA, false);
      }
    } else {
      engine.aiAutopilotSignalWaitSec = 0;
    }

    let targetStopS = nextStopS;
    if (redStopS !== null) {
      if (targetStopS === null || (isCabA ? redStopS < targetStopS : redStopS > targetStopS)) {
        targetStopS = redStopS;
      }
    }

    // Décélération sécurisée adaptée à l'adhérence météo (gel/neige, orage, pluie), sablière et pente
    const smoothGradeNow = getSmoothGradePerMilleAt(engine.segments, engine.tram.s);
    const gradeAccel = -GRAVITY * (smoothGradeNow / 1000) * (isCabA ? 1 : -1);
    const autoCanSand = engine.weather.adhesionMu < 0.145 && engine.tram.sandReservePct > 2;
    const expectedMu = Math.min(0.30, engine.weather.adhesionMu + (autoCanSand ? 0.068 : 0));
    const rawSafeDecel = Math.max(0.38, Math.min(0.84, 0.25 + expectedMu * 2.5));
    const effSafeDecel = Math.max(0.32, rawSafeDecel + Math.min(0, gradeAccel * 0.85));

    // Limitation actuelle + anticipation zones de vitesse / chantier jusqu'à 400 m + allure PCC
    let limitKmh = getSpeedLimitAt(engine.speedZones, engine.tram.s);
    if (engine.workZone && engine.tram.s >= engine.workZone.startS - 25 && engine.tram.s <= engine.workZone.endS) {
      limitKmh = Math.min(limitKmh, engine.workZone.limitKmh);
    }
    if (engine.radioIncidentSpeedCapKmh !== null) {
      limitKmh = Math.min(limitKmh, engine.radioIncidentSpeedCapKmh);
    }
    if (engine.playerPaceMode === 'SLOW') {
      limitKmh = Math.min(limitKmh, 30);
    }
    let upcomingLimitMs = limitKmh / 3.6;
    for (const z of engine.speedZones) {
      if (isCabA) {
        if (z.startS > engine.tram.s && z.startS - engine.tram.s < autoLookaheadM && z.limitKmh < limitKmh) {
          const dZone = z.startS - engine.tram.s;
          upcomingLimitMs = Math.min(
            upcomingLimitMs,
            Math.sqrt((z.limitKmh / 3.6) ** 2 + 2 * effSafeDecel * dZone)
          );
        }
      } else if (z.endS < engine.tram.s && engine.tram.s - z.endS < autoLookaheadM && z.limitKmh < limitKmh) {
        const dZone = engine.tram.s - z.endS;
        upcomingLimitMs = Math.min(
          upcomingLimitMs,
          Math.sqrt((z.limitKmh / 3.6) ** 2 + 2 * effSafeDecel * dZone)
        );
      }
    }
    if (engine.workZone) {
      if (isCabA && engine.workZone.startS > engine.tram.s && engine.workZone.startS - engine.tram.s < autoLookaheadM) {
        const dw = engine.workZone.startS - engine.tram.s;
        upcomingLimitMs = Math.min(
          upcomingLimitMs,
          Math.sqrt((engine.workZone.limitKmh / 3.6) ** 2 + 2 * effSafeDecel * dw)
        );
      } else if (!isCabA && engine.workZone.endS < engine.tram.s && engine.tram.s - engine.workZone.endS < autoLookaheadM) {
        const dw = engine.tram.s - engine.workZone.endS;
        upcomingLimitMs = Math.min(
          upcomingLimitMs,
          Math.sqrt((engine.workZone.limitKmh / 3.6) ** 2 + 2 * effSafeDecel * dw)
        );
      }
    }
    const paceFactor =
      engine.playerPaceMode === 'SLOW' ? 0.96 : engine.playerPaceMode === 'CATCHUP' ? 1.0 : 0.95;
    const maxCruiseMs = Math.min(
      engine.playerPaceMode === 'SLOW' ? 8.33 : 26.5,
      Math.min((limitKmh / 3.6) * paceFactor, upcomingLimitMs)
    );

    const totalMassAuto = EMPTY_MASS_KG + engine.tram.passengerCount * 70;
    const maxNoSlideBrakeCmd = Math.max(
      0.24,
      Math.min(0.92, (engine.weather.effectiveMu * totalMassAuto * GRAVITY * 0.9) / MAX_SERVICE_BRAKE_N)
    );

    if (targetStopS !== null) {
      const dist = Math.max(0, isCabA ? targetStopS - engine.tram.s : engine.tram.s - targetStopS);
      const isStationStop =
        nextStopS !== null && Math.abs(targetStopS - nextStopS) < 0.5 && nextStopSt !== null;
      const overshotInsidePlat =
        isStationStop &&
        nextStopSt !== null &&
        atPlat?.id === nextStopSt.id &&
        (isCabA ? engine.tram.s >= nextStopS! - 1.8 : engine.tram.s <= nextStopS! + 1.8);
      if (isStationStop && (dist <= 1.8 || overshotInsidePlat) && nextStopSt) {
        engine.tram.sandingActive = engine.weather.adhesionMu < 0.145 && engine.tram.speedMs > 0.6 && engine.tram.sandReservePct > 1;
        engine.tram.throttleCommand = overshotInsidePlat && engine.tram.speedKmh > 6 ? -0.88 : -Math.min(0.82, maxNoSlideBrakeCmd + 0.12);
        engine.tram.notch = -3;
        if (engine.tram.speedKmh < 1.2) {
          engine.tram.speedMs = 0;
          engine.tram.speedKmh = 0;
          engine.tram.sandingActive = false;
          engine.tram.throttleCommand = 0;
          engine.tram.notch = 0;
          engine.aiDriverDwellTimer = engine.playerPaceMode === 'CATCHUP' ? 4.8 : 7.5;
          if (engine.tram.doorState === 'CLOSED') {
            engine.toggleDoors(engine.getPlatformSideForActiveCab(nextStopSt), true);
          }
        }
        return;
      }
      if (!isStationStop && dist <= 2.2) {
        engine.tram.sandingActive = engine.weather.adhesionMu < 0.145 && engine.tram.speedMs > 0.6 && engine.tram.sandReservePct > 1;
        engine.tram.throttleCommand = -0.82;
        engine.tram.notch = -3;
        if (engine.tram.speedMs < 0.35) {
          engine.tram.speedMs = 0;
          engine.tram.speedKmh = 0;
          engine.tram.sandingActive = false;
          engine.tram.throttleCommand = 0;
          engine.tram.notch = 0;
        }
        return;
      }
      const reqSpeed = Math.sqrt(Math.max(0, 2 * effSafeDecel * Math.max(0, dist - 0.5)));
      if (engine.tram.speedMs > reqSpeed + 0.25 || engine.tram.speedMs > maxCruiseMs + 0.6) {
        const overspeedErr = Math.max(engine.tram.speedMs - reqSpeed, engine.tram.speedMs - maxCruiseMs);
        const urgentBrake = overspeedErr > 1.35 || (dist < 28 && engine.tram.speedMs > reqSpeed + 0.5);
        engine.tram.sandingActive =
          (engine.tram.isSliding || engine.weather.adhesionMu < 0.145) &&
          engine.tram.speedMs > 1.0 &&
          engine.tram.sandReservePct > 1;
        const desiredCmd = urgentBrake
          ? -Math.min(0.9, Math.max(0.68, maxNoSlideBrakeCmd + 0.14))
          : -Math.min(0.75, Math.max(0.32, maxNoSlideBrakeCmd * (overspeedErr > 0.7 ? 0.96 : 0.72)));
        engine.tram.throttleCommand = desiredCmd;
        engine.tram.notch = urgentBrake ? -3 : -2;
      } else if (engine.tram.speedMs < Math.min(maxCruiseMs, reqSpeed - 0.5)) {
        engine.tram.sandingActive = false;
        const lowAdhScale = engine.weather.adhesionMu < 0.10 ? 0.38 : 0.52;
        engine.tram.throttleCommand = lowAdhScale;
        engine.tram.notch = 2;
      } else {
        engine.tram.sandingActive = false;
        engine.tram.throttleCommand = 0;
        engine.tram.notch = 0;
      }
    } else if (engine.tram.speedMs > maxCruiseMs + 0.6) {
      engine.tram.sandingActive =
        (engine.tram.isSliding || engine.weather.adhesionMu < 0.145) &&
        engine.tram.speedMs > 1.5 &&
        engine.tram.sandReservePct > 1;
      engine.tram.throttleCommand = -Math.min(0.62, maxNoSlideBrakeCmd * 0.85);
      engine.tram.notch = -2;
    } else if (engine.tram.speedMs < maxCruiseMs - 0.7) {
      engine.tram.sandingActive = false;
      engine.tram.throttleCommand = engine.weather.adhesionMu < 0.10 ? 0.42 : 0.54;
      engine.tram.notch = 2;
    } else {
      engine.tram.sandingActive = false;
      engine.tram.throttleCommand = 0;
      engine.tram.notch = 0;
    }
  }

export function triggerTrackJoltImpl(engine: TramSimulationEngine, amp: number, latSign: number, kind: 'SWITCH' | 'CROSSING' | 'DOUBLE_TRACK', spatialScale: number, pan = 0) {
    if (spatialScale > 0.02) {
      audioEngine.playCrossingClack(engine.tram.speedKmh, kind, spatialScale, pan);
    }
    if (engine.tram.controlMode === 'WALKING') return;
    const speedFactor = Math.min(1.25, Math.max(0.45, engine.tram.speedMs / 10));
    const effAmp = amp * speedFactor;
    engine.trackJoltTimer = 0.16;
    engine.trackJoltAmp = effAmp;
    engine.trackJoltDir = latSign >= 0 ? 1 : -1;
    engine.bounceVel -= 0.125 * effAmp;
    engine.rollVel += engine.trackJoltDir * 0.048 * effAmp;
    engine.pitchVel += (engine.trackJoltDir > 0 ? 1 : -1) * 14 * effAmp;
  }

export function updateCabMotionPhysicsImpl(engine: TramSimulationEngine, dt: number, seg: TrackSegment, nextSpeed: number, prevSpeed: number, accel: number) {
    if (engine.tram.controlMode === 'WALKING') {
      engine.cabMotion = {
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

    const termS = engine.getActiveTerminusS();
    const isCabA = engine.tram.activeCab === 'A';
    const dirSign = isCabA ? 1 : -1;

    // 1. Cap local du rail en aiguillage diagonal (ou sortie tiroir terminus / origine)
    let turnoutSlope = 0;
    let turnoutCurvature = 0;
    if (
      isCabA &&
      engine.tram.s <= -40 &&
      (engine.tram.terminusPhase === 'SHUNT_TO_DEPARTURE' ||
        engine.tram.terminusPhase === 'IN_TIROIR' ||
        engine.tram.lateralX < -0.02 ||
        engine.tram.s <= -56)
    ) {
      const evalOrigX = (ws: number) =>
        (engine.tram.tiroirBranch ?? 1) === 2 && ws <= -102 && !engine.tram.onDepartureTrack
          ? evaluateOriginTiroirBranchX(ws, 0, 2)
          : evaluateOriginTiroirCrossoverX(ws, 0);
      const xm = evalOrigX(engine.tram.s - 0.6);
      const x0 = evalOrigX(engine.tram.s);
      const xp = evalOrigX(engine.tram.s + 0.6);
      turnoutSlope = (xp - xm) / 1.2;
      turnoutCurvature = (xp - 2 * x0 + xm) / 0.36;
    } else if (isCabA && engine.tram.onDepartureTrack && engine.tram.s >= termS - 78 && engine.tram.s <= termS - 44) {
      const xm = evaluateDiagonalTurnoutX(engine.tram.s - 0.6, termS);
      const x0 = evaluateDiagonalTurnoutX(engine.tram.s, termS);
      const xp = evaluateDiagonalTurnoutX(engine.tram.s + 0.6, termS);
      turnoutSlope = (xp - xm) / 1.2;
      turnoutCurvature = (xp - 2 * x0 + xm) / 0.36;
    } else if (!isCabA && (engine.tram.terminusPhase === 'SHUNT_TO_DEPARTURE' || engine.tram.s >= termS + 2)) {
      const evalTermX = (ws: number) =>
        (engine.tram.tiroirBranch ?? 1) === 2 && ws >= termS + 48 && !engine.tram.onDepartureTrack
          ? evaluateTerminusTiroirBranchX(ws, termS, 2)
          : evaluateTiroirCrossoverX(ws, termS);
      const xm = evalTermX(engine.tram.s - 0.6);
      const x0 = evalTermX(engine.tram.s);
      const xp = evalTermX(engine.tram.s + 0.6);
      turnoutSlope = (xp - xm) / 1.2;
      turnoutCurvature = (xp - 2 * x0 + xm) / 0.36;
    } else if (!isCabA && engine.tram.onDepartureTrack) {
      const personalTpSt = engine.playerShortTurnStationId
        ? (engine.stationById.get(engine.playerShortTurnStationId) ?? null)
        : null;
      const diagAnchorS =
        personalTpSt &&
        personalTpSt.order > 1 &&
        engine.tram.s >= personalTpSt.s + 18 &&
        engine.tram.s <= personalTpSt.s + 60
          ? personalTpSt.s
          : engine.tram.s >= 18 && engine.tram.s <= 60
            ? 0
            : null;
      if (diagAnchorS !== null) {
        const xm = evaluateOriginDiagonalTurnoutX(engine.tram.s - 0.6, diagAnchorS);
        const x0 = evaluateOriginDiagonalTurnoutX(engine.tram.s, diagAnchorS);
        const xp = evaluateOriginDiagonalTurnoutX(engine.tram.s + 0.6, diagAnchorS);
        turnoutSlope = (xp - xm) / 1.2;
        turnoutCurvature = (xp - 2 * x0 + xm) / 0.36;
      }
    } else if (
      isCabA &&
      engine.direction === 'SOUTHBOUND' &&
      !engine.tram.onDepartureTrack &&
      termS === engine.routeLengthM &&
      engine.tram.s >= termS + 166 &&
      engine.tram.s <= termS + 220 &&
      (engine.orlyDepotSignal?.aspect === 'TO_DEPOT' || engine.tram.s > termS + 168)
    ) {
      const xm = evaluateOrlyDepotBranchX(engine.tram.s - 0.6, engine.routeLengthM, 'SOUTHBOUND');
      const x0 = evaluateOrlyDepotBranchX(engine.tram.s, engine.routeLengthM, 'SOUTHBOUND');
      const xp = evaluateOrlyDepotBranchX(engine.tram.s + 0.6, engine.routeLengthM, 'SOUTHBOUND');
      turnoutSlope = (xp - xm) / 1.2;
      turnoutCurvature = (xp - 2 * x0 + xm) / 0.36;
    } else if (
      !isCabA &&
      engine.direction === 'NORTHBOUND' &&
      !engine.tram.onDepartureTrack &&
      engine.tram.s <= -218 &&
      engine.tram.s >= -272 &&
      (engine.orlyDepotSignal?.aspect === 'TO_DEPOT' || engine.tram.s < -220)
    ) {
      const xm = evaluateOrlyDepotBranchX(engine.tram.s - 0.6, 0, 'NORTHBOUND');
      const x0 = evaluateOrlyDepotBranchX(engine.tram.s, 0, 'NORTHBOUND');
      const xp = evaluateOrlyDepotBranchX(engine.tram.s + 0.6, 0, 'NORTHBOUND');
      turnoutSlope = (xp - xm) / 1.2;
      turnoutCurvature = (xp - 2 * x0 + xm) / 0.36;
    }

    const motionDt = Math.min(0.025, Math.max(0.001, dt));

    // Signe physique unifié (sans inversion en Cab B) pour suivre exactement l'arc du rail à la sortie du tiroir
    const targetYawRad = Math.atan(turnoutSlope) * 1.32;
    const yawAcc = (targetYawRad - engine.cabMotion.yawOffsetRad) * 28 - engine.yawVel * 8.6;
    engine.yawVel += yawAcc * motionDt;
    engine.cabMotion.yawOffsetRad += engine.yawVel * motionDt;

    // 2. Tangage suspension (accélération = cabrage léger / freinage = plongée / pente & sommet de rampe / rebond à l'arrêt)
    const smoothGradePerMille = getSmoothGradePerMilleAt(engine.segments, engine.tram.s);
    const effGradePerMille = smoothGradePerMille * dirSign;
    const gradeDelta = effGradePerMille - engine.prevEffGradePerMille;
    engine.prevEffGradePerMille = effGradePerMille;
    const gradePitchPx = Math.max(-9.5, Math.min(9.5, effGradePerMille * 0.22));
    const jerkDelta = accel - engine.prevAccel;
    const targetPitchPx = Math.max(-28, Math.min(28, accel * 17.5 + jerkDelta * 3.8 + gradePitchPx));
    if (prevSpeed > 0.35 && nextSpeed === 0) {
      // Coup de raquette réaliste des ressorts au blocage final
      engine.pitchVel += Math.min(62, Math.max(22, Math.abs(engine.prevAccel) * 32));
      engine.bounceVel -= 0.056;
    }
    const pitchSpring = (targetPitchPx - engine.cabMotion.pitchOffsetPx) * 32 - engine.pitchVel * 8.2;
    engine.pitchVel += pitchSpring * motionDt;
    engine.cabMotion.pitchOffsetPx += engine.pitchVel * motionDt;

    // 3. Roulis centrifuge en virage, aiguillage S-curve, souffle latéral croisement rame & vent, lacet haute vitesse
    engine.paxRollTimer = Math.max(0, engine.paxRollTimer - motionDt);
    if (engine.paxRollTimer <= 0) {
      engine.paxRollTarget *= Math.max(0, 1 - motionDt * 4.5);
    }
    engine.oppPassShakeTimer = Math.max(0, engine.oppPassShakeTimer - motionDt);
    if (engine.oppPassShakeTimer <= 0) {
      engine.oppPassRollImpulse *= Math.max(0, 1 - motionDt * 6.5);
    }
    if (engine.trackJoltTimer > 0) {
      engine.trackJoltTimer = Math.max(0, engine.trackJoltTimer - motionDt);
    }

    const tSway = engine.telemetry.elapsedRunSec;
    const paxSwayOsc =
      engine.paxRollTimer > 0
        ? engine.paxRollTarget + Math.sin(tSway * 3.8) * 0.0055 + Math.cos(tSway * 6.3) * 0.003
        : engine.tram.doorState === 'OPEN' && nextSpeed < 0.25 && engine.tram.passengerCount > 0
          ? Math.sin(tSway * 2.1) * 0.0022
          : 0;
    const speedRatio = Math.min(1, nextSpeed / 19);
    if (Math.abs(gradeDelta) > 0.25 && nextSpeed > 2) {
      engine.bounceVel -= Math.max(-0.042, Math.min(0.042, gradeDelta * 0.0014 * speedRatio));
    }
    const trackMicroWave =
      Math.sin(engine.tram.s * 0.095) * 0.45 +
      Math.cos(engine.tram.s * 0.23) * 0.35 +
      Math.sin(engine.tram.s * 0.51) * 0.2;
    const railHuntingRoll =
      nextSpeed > 4.5
        ? (Math.sin(engine.tram.s * 0.16) * 0.0024 +
            Math.cos(engine.tram.s * 0.068) * 0.0014 +
            trackMicroWave * 0.0013) *
          Math.min(1, (nextSpeed - 4.5) / 11)
        : 0;
    const windBuffetRoll =
      engine.weather.windStrength > 0.15 && nextSpeed > 3
        ? Math.sin(tSway * 1.45) * engine.weather.windStrength * (0.0018 + speedRatio * 0.0032)
        : 0;

    const turnoutLatSpeedSq = nextSpeed > 0.45 ? Math.max(nextSpeed * nextSpeed, nextSpeed * 9.5) : 0;
    const lateralAcc =
      seg.curvature * 1.55 * dirSign * nextSpeed * nextSpeed +
      turnoutCurvature * dirSign * 1.2 * turnoutLatSpeedSq;
    const targetRollRad = Math.max(
      -0.056,
      Math.min(
        0.056,
        -lateralAcc * 0.025 + paxSwayOsc + railHuntingRoll + windBuffetRoll + engine.oppPassRollImpulse
      )
    );
    const rollSpring = (targetRollRad - engine.cabMotion.rollRad) * 27 - engine.rollVel * 7.0;
    engine.rollVel += rollSpring * motionDt;
    engine.cabMotion.rollRad += engine.rollVel * motionDt;

    // 4. Micro-rebond vertical des bogies (joints rail 18m + irrégularités voie + roulage rapide)
    if (nextSpeed > 2.2 && Math.abs(engine.tram.s - engine.lastCamJointS) >= 18) {
      engine.lastCamJointS = engine.tram.s;
      engine.bounceVel -= Math.min(0.145, 0.036 + speedRatio * 0.085);
    }
    const trackIrregularityForce =
      nextSpeed > 3 ? trackMicroWave * (0.032 + speedRatio * 0.065) : 0;
    const bounceSpring =
      -engine.cabMotion.bounceY * 92 - engine.bounceVel * 11.2 + trackIrregularityForce;
    engine.bounceVel += bounceSpring * motionDt;
    engine.cabMotion.bounceY = Math.max(-0.105, Math.min(0.105, engine.cabMotion.bounceY + engine.bounceVel * motionDt));

    // 5. Vibration cabine dynamique : roulage + légère vibration continue en virage + brefs à-coups secs sur aiguilles/croisements
    const slideTremor = engine.tram.isSliding ? 2.8 : 0;
    const slipTremor = engine.tram.isSlipping ? 2.1 : 0;
    const trackBrakeTremor = engine.tram.trackBrakesActive && nextSpeed > 0.6 ? 2.4 : 0;
    const turnoutTremor = Math.abs(turnoutSlope) > 0.015 && nextSpeed > 0.8 ? 1.65 : 0;
    const passByTremor = engine.oppPassShakeTimer > 0 ? engine.oppPassShakeTimer * 4.5 : 0;
    const absCurv = Math.abs(seg.curvature) + Math.abs(turnoutCurvature) * 0.45;
    const curveVib =
      absCurv > 0.0005 && nextSpeed > 1.2
        ? Math.min(1, (absCurv - 0.0005) / 0.003) * Math.min(1, nextSpeed / 13.5)
        : 0;
    const roadHarmonic =
      speedRatio > 0.1
        ? speedRatio * (1.1 + 0.3 * Math.sin(engine.tram.s * 0.35) + 0.2 * Math.abs(trackMicroWave))
        : 0;
    const shake =
      roadHarmonic +
      curveVib * 1.35 +
      slideTremor +
      slipTremor +
      trackBrakeTremor +
      turnoutTremor +
      passByTremor +
      (engine.tram.isEmergencyBrake && nextSpeed > 1 ? 1.9 : 0);
    const tOsc = engine.telemetry.elapsedRunSec;
    const joltEnv = engine.trackJoltTimer > 0 ? engine.trackJoltTimer / 0.16 : 0;
    const joltX = joltEnv * Math.sin(joltEnv * Math.PI * 2.1) * 4.8 * engine.trackJoltAmp * engine.trackJoltDir;
    const joltY = -joltEnv * joltEnv * 4.4 * engine.trackJoltAmp;
    engine.cabMotion.shakeIntensity = Number.isFinite(shake) ? shake : 0;
    engine.cabMotion.cabSwayX =
      -engine.cabMotion.rollRad * 210 -
      engine.cabMotion.yawOffsetRad * 62 +
      (Math.sin(tOsc * 11.7) * 0.72 + Math.sin(tOsc * 23.4) * 0.28) * shake * 1.12 +
      Math.sin(tOsc * 27.5) * curveVib * 1.4 +
      joltX;
    engine.cabMotion.cabSwayY =
      engine.cabMotion.pitchOffsetPx * 0.34 +
      engine.cabMotion.bounceY * 112 +
      (Math.cos(tOsc * 14.9) * 0.74 + Math.sin(tOsc * 29.1) * 0.26) * shake * 0.86 +
      Math.cos(tOsc * 31.8) * curveVib * 0.95 +
      joltY;

    // Sécurité absolue contre NaN / infini pour empêcher tout écran noir ou blocage
    if (!Number.isFinite(engine.cabMotion.pitchOffsetPx)) { engine.cabMotion.pitchOffsetPx = 0; engine.pitchVel = 0; }
    if (!Number.isFinite(engine.cabMotion.rollRad)) { engine.cabMotion.rollRad = 0; engine.rollVel = 0; }
    if (!Number.isFinite(engine.cabMotion.yawOffsetRad)) { engine.cabMotion.yawOffsetRad = 0; engine.yawVel = 0; }
    if (!Number.isFinite(engine.cabMotion.bounceY)) { engine.cabMotion.bounceY = 0; engine.bounceVel = 0; }
    if (!Number.isFinite(engine.cabMotion.cabSwayX)) engine.cabMotion.cabSwayX = 0;
    if (!Number.isFinite(engine.cabMotion.cabSwayY)) engine.cabMotion.cabSwayY = 0;
    if (!Number.isFinite(engine.cabMotion.shakeIntensity)) engine.cabMotion.shakeIntensity = 0;
  }

export function initWorkZoneImpl(engine: TramSimulationEngine, playerStartS: number) {
    if (engine.realismLevel === 'CALM' || engine.workZoneRolled) {
      engine.workZone = null;
      return;
    }
    engine.workZoneRolled = true;
    // Zone de travaux réaliste sur un tronçon dégagé en aval du point de départ
    const minStart = Math.max(950, playerStartS + 680);
    const maxStart = engine.routeLengthM - 950;
    if (minStart >= maxStart) {
      engine.workZone = null;
      return;
    }
    const candidateS = minStart + Math.floor(Math.random() * Math.min(2800, maxStart - minStart));
    engine.workZone = {
      id: 'wz-1',
      startS: candidateS,
      endS: candidateS + 190,
      limitKmh: 25,
      reason: 'Intervention voie / entretien gazon RD5',
    };
  }

export function preparePlayerTramForAutopilotImpl(engine: TramSimulationEngine) {
    engine.tram.powered = true;
    engine.tram.headlights = true;
    engine.tram.throttleCommand = 0;
    engine.tram.notch = 0;
    engine.tram.doorManualFixNeeded = false;
    engine.tram.doorManualPhase = 'NONE';
    engine.tram.blockedDoorIndex = null;
    engine.tram.blockedDoorSide = null;
    engine.tram.doorForceCloseNeeded = false;
    engine.tram.forceCloseAttempts = 0;
    engine.tram.passengerAlarmActive = false;
    engine.tram.isEmergencyBrake = false;
    engine.tram.emergencyReason = null;
    engine.radioIncidentHoldTimer = 0;
    engine.radioIncidentHoldReason = null;
    engine.pccRegulation.holdUntilNotice = false;
    engine.pccRegulation.holdReason = null;
    engine.pccRegulation.holdRemainingSec = 0;
    engine.pendingLockOnClose = false;
    engine.playerClosedStallSec = 0;
    engine.aiAutopilotFaultWaitSec = 0;
    engine.resetVacma(false);

    if (engine.tram.doorState === 'CLOSED' && !engine.tram.doorsLocked) {
      engine.tram.doorsLocked = true;
      engine.tram.authorizedSide = null;
    }

    const isCabA = engine.tram.activeCab === 'A';
    const activeTermSt = engine.getActiveTerminusStation();
    const origSt = engine.stations[0];
    const personalTpSt = engine.playerShortTurnStationId
      ? engine.stationById.get(engine.playerShortTurnStationId) ?? null
      : null;
    const atPlat = engine.findPlatformAtTram();

    if (!atPlat) {
      engine.activeStopAlightLeft = 0;
    }

    if (
      engine.tram.terminusPhase === 'AT_DEPARTURE_PLATFORM' &&
      !atPlat &&
      ((isCabA &&
        engine.tram.s > 16 &&
        engine.tram.s < activeTermSt.s - 70 &&
        !(personalTpSt && Math.abs(engine.tram.s - personalTpSt.s) <= 16)) ||
        (!isCabA && engine.tram.s < activeTermSt.s - 62 && engine.tram.s > 16))
    ) {
      engine.tram.terminusPhase = isCabA ? 'NONE' : 'RETURN_READY';
      engine.tram.onDepartureTrack = false;
      engine.tram.returnDepartureSimSec = null;
      engine.tram.departureCountdownSec = null;
    }

    if (isCabA) {
      const passTol = engine.tram.doorState === 'CLOSED' ? 0.5 : 3.5;
      let bestIdx = 0;
      for (let i = 0; i < engine.stations.length; i++) {
        const st = engine.stations[i];
        if (st.s < engine.tram.s - passTol && st.id !== activeTermSt.id) {
          st.served = true;
          bestIdx = Math.min(engine.stations.length - 1, i + 1);
        }
      }
      if (
        atPlat &&
        engine.tram.doorState === 'CLOSED' &&
        engine.tram.doorsLocked &&
        atPlat.id !== activeTermSt.id &&
        engine.tram.terminusPhase !== 'AT_ARRIVAL_PLATFORM' &&
        engine.tram.terminusPhase !== 'AT_DEPARTURE_PLATFORM'
      ) {
        atPlat.served = true;
        bestIdx = Math.min(engine.stations.length - 1, atPlat.order);
      }
      engine.nextStationIndex = Math.max(engine.nextStationIndex, bestIdx);
    } else {
      const passTol = engine.tram.doorState === 'CLOSED' ? 0.5 : 3.5;
      let bestIdx = engine.stations.length - 1;
      for (let i = engine.stations.length - 1; i >= 0; i--) {
        const st = engine.stations[i];
        const stopS = st.s - 45;
        const isFinalB = st.id === origSt.id || st.id === personalTpSt?.id;
        if (stopS > engine.tram.s + passTol && !isFinalB) {
          engine.returnServedIds.add(st.id);
          bestIdx = Math.max(0, i - 1);
        }
      }
      if (
        atPlat &&
        engine.tram.doorState === 'CLOSED' &&
        engine.tram.doorsLocked &&
        atPlat.id !== origSt.id &&
        atPlat.id !== personalTpSt?.id &&
        engine.tram.terminusPhase !== 'AT_ARRIVAL_PLATFORM' &&
        engine.tram.terminusPhase !== 'AT_DEPARTURE_PLATFORM'
      ) {
        engine.returnServedIds.add(atPlat.id);
        bestIdx = Math.max(0, atPlat.order - 2);
      }
      engine.nextStationIndex = Math.min(engine.nextStationIndex, bestIdx);
    }

    if (atPlat && engine.tram.doorState !== 'CLOSED') {
      engine.aiDriverDwellTimer = Math.min(
        engine.aiDriverDwellTimer > 0 ? engine.aiDriverDwellTimer : 3.5,
        4.5
      );
    }
  }
