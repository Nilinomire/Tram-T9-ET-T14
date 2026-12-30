/**
 * Rôle : Gère les scènes d'incidents visibles, les incidents radio PCC, les détections/procédures de collision (3 niveaux) et le suivi de réparation/remorquage.
 * Lit : engine (tram, aheadTrams, oppositeTrams, intersections, walk), collisionProcedure, data/incidentCatalog, data/pccMessages, data/toastMessages, audioEngine.
 * Modifie : engine.visibleIncidents, engine.activeRadioIncident, engine.tram (état avarie/collision, scores), engine.telemetry, engine.pccRegulation et les toasts/logs.
 * Ne doit pas : Effectuer de rendu graphique ni contourner les contrôles d'état de sécurité sans passer par la procédure de collision.
 */
import type { TramSimulationEngine } from '../tramEngine';
import {
  classifyCollisionSeverity,
  getCollisionProfile,
  type CollisionImpactAngle,
  type CollisionTargetKind,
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

export function resolveRadioIncidentImpl(engine: TramSimulationEngine, optionId: string, fromAutopilot = false) {
    const inc = engine.activeRadioIncident;
    if (!inc) return;
    const opt = inc.options.find((o) => o.id === optionId);
    if (!opt) return;

    engine.activeRadioIncident = null;
    engine.telemetry.incidentsResolved += 1;

    // Temps réel intégral : aucun saut d'horloge (le décompte de l'incident s'écoule seconde par seconde).
    engine.nextRadioIncidentSimSec = Math.max(
      engine.nextRadioIncidentSimSec,
      engine.telemetry.simTimeSec + 290
    );

    engine.telemetry.comfortScore = Math.max(
      20,
      Math.min(100, engine.telemetry.comfortScore + opt.comfortDelta)
    );

    const atPlat = engine.findPlatformAtTram();
    const isStoppedAtStation = atPlat !== null && Math.abs(engine.tram.speedKmh) < 2.0;
    const isStationDeferredKind =
      (inc.kind === 'MALAISE_VOYAGEUR' && (opt.id === 'samu-quai' || opt.id === 'appel-medecin')) ||
      (inc.kind === 'COLIS_SUSPECT' && (opt.id === 'evacuer-quai' || opt.id === 'controle-cameras'));

    // Pour malaise voyageur / colis suspect hors station : on n'immobilise pas en pleine voie et on laisse le conducteur rouler jusqu'au prochain quai !
    if (opt.holdSec > 0 && !(isStationDeferredKind && !isStoppedAtStation)) {
      engine.radioIncidentHoldTimer = opt.holdSec;
      engine.radioIncidentHoldReason = opt.label;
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
      engine.radioIncidentSpeedCapKmh = opt.speedLimitCapKmh;
      engine.radioIncidentSpeedCapTimer = opt.speedCapDurationSec;
    }

    const termS = engine.getActiveTerminusS();
    const nextUpcomingSt =
      atPlat ??
      engine.stations.find((st) => st.s >= engine.tram.s + 12) ??
      engine.stations[engine.nextStationIndex] ??
      engine.stations[engine.stations.length - 1];

    // Déploiement visuel des intervenants et résolution concrète de l'obstacle selon le choix
    if (opt.id === 'interrompre-parcelle') {
      const durSec = 900 + Math.random() * 300;
      const centerS = engine.tram.s;
      const sectorLabel = atPlat?.name ?? nextUpcomingSt?.name ?? `Ligne ${engine.lineId}`;
      const side = engine.activeIncidentDoorTarget?.side ?? 'RIGHT';
      if (inc.kind === 'COLIS_SUSPECT') {
        engine.triggerLocalParcelleInterruption(
          `Bagage oublié · Parcelle ${sectorLabel}`,
          centerS,
          durSec,
          `Périmètre bagage oublié (${sectorLabel})`
        );
        engine.visibleIncidents.push({
          id: `resp-pol-${engine.bannerSeq++}`,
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
        if (atPlat && engine.tram.doorState === 'CLOSED' && !engine.tram.doorsLocked) {
          engine.toggleDoors(
            engine.getPlatformSideForActiveCab(atPlat),
            engine.sandbox.aiPlayerTramAutopilot
          );
        }
      } else if (inc.kind === 'MALAISE_VOYAGEUR') {
        engine.triggerLocalParcelleInterruption(
          `Malaise voyageur · Parcelle ${sectorLabel}`,
          centerS,
          durSec,
          `Secours SAMU (${sectorLabel})`
        );
        if (atPlat) {
          engine.visibleIncidents.push({
            id: `resp-samu-${engine.bannerSeq++}`,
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
          if (engine.tram.doorState === 'CLOSED' && !engine.tram.doorsLocked) {
            engine.toggleDoors(
              engine.getPlatformSideForActiveCab(atPlat),
              engine.sandbox.aiPlayerTramAutopilot
            );
          }
        }
      } else if (inc.kind === 'DEFAUT_PORTE') {
        engine.tram.doorManualFixNeeded = false;
        engine.tram.doorManualPhase = 'NONE';
        engine.blockedAutoClearTimer = 8;
        engine.triggerLocalParcelleInterruption(
          `Défaut porte en ligne · Parcelle ${sectorLabel}`,
          centerS,
          durSec,
          `Intervention maintenance (${sectorLabel})`
        );
      } else {
        engine.triggerLocalParcelleInterruption(
          `${inc.title} · Parcelle ${sectorLabel}`,
          centerS,
          durSec,
          `Zone sécurisée (${sectorLabel})`
        );
        if (inc.kind === 'SIGNAL_DEFAILLANT') {
          const targetIx =
            (engine.activeIncidentTargetIxId
              ? engine.intersections.find((ix) => ix.id === engine.activeIncidentTargetIxId)
              : undefined) ??
            engine.intersections.find((ix) => (ix.faultTimer ?? 0) > 0);
          if (targetIx) {
            targetIx.faultTimer = Math.min(targetIx.faultTimer ?? 60, 60);
          }
        } else if (inc.kind === 'ENCOMBREMENT_VOIE') {
          const vehScene = engine.visibleIncidents.find(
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
        const upName = engine.interruptionUpstreamTpId
          ? engine.stationById.get(engine.interruptionUpstreamTpId)?.name
          : null;
        const downName = engine.interruptionDownstreamTpId
          ? engine.stationById.get(engine.interruptionDownstreamTpId)?.name
          : null;
        const boundsMsg =
          upName && downName
            ? ` Le trafic reste assuré de part et d’autre via les terminus provisoires de ${upName} et ${downName}.`
            : upName
              ? ` Le service reste assuré jusqu’à ${upName}.`
              : downName
                ? ` Le service reste assuré depuis ${downName}.`
                : '';
        engine.triggerAnnouncement(
          `Mesdames et messieurs, en raison d’un incident sur notre rame, le trafic est momentanément interrompu sur cette section.${boundsMsg}`,
          'ALERT'
        );
      }
    } else if (inc.kind === 'ENCOMBREMENT_VOIE') {
      const vehScene = engine.visibleIncidents.find(
        (v) => v.incidentKind === 'ENCOMBREMENT_VOIE' && v.kind === 'BLOCKING_VEHICLE'
      );
      if (vehScene) {
        if (opt.id === 'police-municipale') {
          const dur = Math.max(8, opt.holdSec);
          vehScene.phase = 'CLEARING';
          vehScene.remainingSec = dur;
          vehScene.totalSec = dur;
          engine.visibleIncidents.push({
            id: `resp-pol-${engine.bannerSeq++}`,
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
      const bagScene = engine.visibleIncidents.find(
        (v) => v.incidentKind === 'COLIS_SUSPECT' && v.kind === 'SUSPECT_BAG'
      );
      const side = engine.activeIncidentDoorTarget?.side ?? 'RIGHT';
      if (opt.id === 'evacuer-quai' || opt.id === 'controle-cameras') {
        if (isStoppedAtStation && atPlat) {
          const dur = Math.max(8, opt.holdSec);
          if (bagScene) {
            bagScene.phase = 'CLEARING';
            bagScene.remainingSec = dur;
            bagScene.totalSec = dur;
          }
          if (opt.id === 'evacuer-quai') {
            engine.visibleIncidents.push({
              id: `resp-pol-${engine.bannerSeq++}`,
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
          engine.visibleIncidents.push({
            id: `resp-tech-${engine.bannerSeq++}`,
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
          if (engine.tram.doorState === 'CLOSED') {
            engine.toggleDoors(
              engine.getPlatformSideForActiveCab(atPlat),
              engine.sandbox.aiPlayerTramAutopilot
            );
          }
        } else if (nextUpcomingSt) {
          if (bagScene) {
            engine.visibleIncidents = engine.visibleIncidents.filter((v) => v.id !== bagScene.id);
          }
          engine.pendingStationIntervention = {
            incidentKind: 'COLIS_SUSPECT',
            stationId: nextUpcomingSt.id,
            stationName: nextUpcomingSt.name,
            holdSec: Math.max(7, opt.holdSec),
            optionId: opt.id,
            title: inc.title,
            outcomeText: opt.outcomeText,
            doorSide: engine.getPlatformSideForActiveCab(nextUpcomingSt),
          };
        }
      } else if (bagScene) {
        bagScene.phase = 'CLEARING';
        bagScene.remainingSec = 10;
        bagScene.totalSec = 10;
      }
    } else if (inc.kind === 'MALAISE_VOYAGEUR') {
      const paxScene = engine.visibleIncidents.find(
        (v) => v.incidentKind === 'MALAISE_VOYAGEUR' && v.kind === 'PAX_DISTRESS'
      );
      const side = engine.activeIncidentDoorTarget?.side ?? 'RIGHT';
      if (opt.id === 'samu-quai' || opt.id === 'appel-medecin') {
        if (isStoppedAtStation && atPlat) {
          const dur = Math.max(8, opt.holdSec);
          if (paxScene) {
            paxScene.phase = 'CLEARING';
            paxScene.remainingSec = dur;
            paxScene.totalSec = dur;
          }
          if (opt.id === 'samu-quai') {
            engine.visibleIncidents.push({
              id: `resp-samu-${engine.bannerSeq++}`,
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
          engine.visibleIncidents.push({
            id: `resp-med-${engine.bannerSeq++}`,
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
          if (engine.tram.doorState === 'CLOSED') {
            engine.toggleDoors(
              engine.getPlatformSideForActiveCab(atPlat),
              engine.sandbox.aiPlayerTramAutopilot
            );
          }
        } else if (nextUpcomingSt) {
          // Attente de l'arrêt complet à la prochaine station : aucune ambulance sur les rails, aucune retenue en pleine voie !
          if (paxScene) {
            engine.visibleIncidents = engine.visibleIncidents.filter((v) => v.id !== paxScene.id);
          }
          engine.pendingStationIntervention = {
            incidentKind: 'MALAISE_VOYAGEUR',
            stationId: nextUpcomingSt.id,
            stationName: nextUpcomingSt.name,
            holdSec: Math.max(8, opt.holdSec),
            optionId: opt.id,
            title: inc.title,
            outcomeText: opt.outcomeText,
            doorSide: engine.getPlatformSideForActiveCab(nextUpcomingSt),
          };
        }
      } else if (paxScene) {
        paxScene.phase = 'CLEARING';
        paxScene.remainingSec = 10;
        paxScene.totalSec = 10;
      }
    } else if (inc.kind === 'SIGNAL_DEFAILLANT') {
      const targetIx =
        (engine.activeIncidentTargetIxId
          ? engine.intersections.find((ix) => ix.id === engine.activeIncidentTargetIxId)
          : undefined) ??
        engine.intersections.find(
          (ix) => (ix.faultTimer ?? 0) > 0 && ix.s - engine.tram.s > -5 && ix.s - engine.tram.s < 260
        );
      if (targetIx) {
        if (opt.id === 'ordre-ecrit' || opt.id === 'marche-prudente') {
          engine.pccOverrideSignalId = targetIx.id;
          engine.pccOverrideSignalMaxKmh =
            opt.speedLimitCapKmh ?? (opt.id === 'marche-prudente' ? 40 : 20);
          targetIx.faultTimer = Math.max(targetIx.faultTimer ?? 0, 26);
          engine.pushToast(
            `Marche à vue autorisée : franchissez le signal ${targetIx.name} à moins de ${engine.pccOverrideSignalMaxKmh} km/h.`,
            'INFO'
          );
        } else if (opt.id === 'attente-reinit') {
          const dur = Math.max(8, opt.holdSec);
          targetIx.faultTimer = dur;
          engine.visibleIncidents.push({
            id: `resp-sig-${engine.bannerSeq++}`,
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
      const doorIdx = engine.activeIncidentDoorTarget?.index ?? 2;
      const doorSide = engine.activeIncidentDoorTarget?.side ?? 'RIGHT';
      if (opt.id === 'intervention-conducteur') {
        engine.tram.blockedDoorIndex = doorIdx;
        engine.tram.blockedDoorSide = doorSide;
        engine.tram.doorForceCloseNeeded = true;
        engine.tram.doorManualFixNeeded = true;
        engine.tram.doorManualPhase = 'KEY_ISOLATE';
        engine.blockedAutoClearTimer = 999999;
        engine.activeIncident = `Porte ${doorSide === 'LEFT' ? 'G' : 'D'}${6 - doorIdx} en défaut : sortez de cabine pour verrouiller au carré`;
      } else if (opt.id === 'isoler-porte' || opt.id === 'rearmement') {
        const dur = Math.max(4, opt.holdSec);
        engine.tram.doorManualFixNeeded = false;
        engine.tram.doorManualPhase = 'NONE';
        engine.blockedAutoClearTimer = dur;
        engine.visibleIncidents.push({
          id: `resp-door-${engine.bannerSeq++}`,
          incidentKind: 'DEFAUT_PORTE',
          kind: 'DOOR_TECH_INTERVENTION',
          s: atPlat ? atPlat.s - 25 : Math.min(termS - 60, engine.tram.s + 16),
          lateralX: atPlat ? (doorSide === 'LEFT' ? -5.1 : 1.7) : 2.3,
          label: opt.id === 'isoler-porte' ? 'Isolation porte n°4' : 'Réarmement capteur P4',
          phase: 'RESPONDER_ARRIVING',
          remainingSec: dur,
          totalSec: dur,
          doorIndex: doorIdx,
          side: doorSide,
        });
      } else {
        engine.tram.doorManualFixNeeded = false;
        engine.tram.doorManualPhase = 'NONE';
        engine.blockedAutoClearTimer = 2.5;
      }
    }

    // Terminus provisoire sélectionné : on ne fait PAS évacuer les voyageurs avant, annonce dédiée et poursuite normale du service jusqu'au terminus provisoire !
    let turnbackNotice = '';
    if (inc.kind === 'COLIS_SUSPECT' && opt.id === 'terminus-provisoire') {
      engine.evacuatedEmptyRun = false;
      const crossoverIds = ['porte-de-choisy', 'mairie-de-vitry', 'rouget-de-lisle', 'les-saules'];
      const candidate =
        engine.stations.find(
          (st) =>
            crossoverIds.includes(st.id) &&
            st.s - engine.tram.s >= 120 &&
            st.order < engine.stations.length
        ) ?? engine.stations[engine.stations.length - 1];

      if (candidate) {
        engine.pccProvisionalRolled = true;
        const provReason = 'un bagage oublié signalé sur la ligne';
        engine.pccRegulation = {
          ...engine.pccRegulation,
          mode: 'PROVISIONAL_TERMINUS',
          reason: `Terminus provisoire à ${candidate.name} (bagage oublié)`,
          provisionalTerminusId: candidate.id,
          provisionalTerminusName: candidate.name,
          provisionalTerminusS: candidate.s,
          disruptionAnnouncedCount: engine.pccRegulation.disruptionAnnouncedCount + 1,
        };

        const platStartS = candidate.s - 46;
        if (candidate.order < engine.stations.length) {
          candidate.platformPassengers = 0;
          engine.refreshStationDynamicMeta(candidate);
          engine.terminusSwitch = {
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
          engine.terminusApproachRolled = true;
          engine.terminusSwitchNotified = false;
          engine.telemetry.totalStations = candidate.order;
          engine.isolateProvisionalCutOff(candidate.s);
        }
        const provDest = engine.getCanonicalForwardDest();
        for (const a of engine.aheadTrams) {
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
        const provName = engine.pccRegulation.provisionalTerminusName ?? 'ce terminus';
        engine.triggerAnnouncement(
          `Mesdames et messieurs, ce tramway a pour terminus provisoire ${provName} en raison d’un bagage oublié signalé à bord. La desserte continue normalement jusqu’à ${provName}, où tous les voyageurs sont invités à descendre.`,
          'ALERT'
        );
      } else if (inc.kind === 'MALAISE_VOYAGEUR' || inc.kind === 'COLIS_SUSPECT') {
        const arrivalSuffix =
          engine.pendingStationIntervention && !isStoppedAtStation
            ? ` Prise en charge prévue à l’arrivée en station ${engine.pendingStationIntervention.stationName}.`
            : '';
        engine.triggerAnnouncement(`${opt.outcomeText}${arrivalSuffix}`, 'ALERT');
      }
    }

    // Retard réel calculé directement sur la nouvelle heure du jeu (simTimeSec déjà avancé)
    const projectedDelay = engine.computeCurrentDelaySeconds();
    const projectedLabel =
      projectedDelay <= -12
        ? `reste ${Math.floor(Math.abs(projectedDelay) / 60)}m${String(Math.abs(projectedDelay) % 60).padStart(2, '0')}s d’avance`
        : projectedDelay >= 12
          ? `retard ${Math.floor(projectedDelay / 60)}m${String(projectedDelay % 60).padStart(2, '0')}s`
          : 'à l’heure';

    const pccSuffix =
      engine.pendingStationIntervention && !isStoppedAtStation
        ? ` Poursuivez jusqu’à ${engine.pendingStationIntervention.stationName} : l’équipe attend à quai.`
        : turnbackNotice;
    if (!fromAutopilot) {
      engine.pccMessage = {
        id: engine.bannerSeq++,
        text: `PCC ${engine.lineId} · ${inc.title} : ${opt.outcomeText}${pccSuffix} (${projectedLabel})`,
        expiresAt: engine.telemetry.simTimeSec + 10,
      };
    }
    engine.activeIncident =
      opt.holdSec > 0 && !(isStationDeferredKind && !isStoppedAtStation)
        ? `${inc.title} (${Math.ceil(opt.holdSec)} s)`
        : engine.pendingStationIntervention
          ? `${inc.title} · Intervention à ${engine.pendingStationIntervention.stationName}`
          : engine.activeIncident;
    if (!fromAutopilot) {
      engine.pushToast(
        engine.pendingStationIntervention && !isStoppedAtStation
          ? `Décision enregistrée — poursuivez votre marche, secours à quai à ${engine.pendingStationIntervention.stationName}`
          : `Décision PCC : ${opt.label} (${projectedLabel})`,
        opt.comfortDelta < 0 ? 'WARNING' : 'INFO'
      );
      if (engine.tram.controlMode === 'DRIVING') {
        audioEngine.playRadioChirp(true);
      }
    }
  }

export function spawnBackgroundRadioIncidentImpl(engine: TramSimulationEngine, forcedKind?: BackgroundIncidentKind) {
    const atPlat = engine.findPlatformAtTram();
    const termS = engine.getActiveTerminusS();
    const targetObsIx =
      engine.intersections.find(
        (ix) =>
          ix.kind === 'INTERSECTION' &&
          ix.s - engine.tram.s >= 190 &&
          ix.s - engine.tram.s <= 480 &&
          ix.s < termS - 110
      ) ??
      (forcedKind === 'ENCOMBREMENT_VOIE'
        ? engine.intersections.find(
            (ix) => ix.kind === 'INTERSECTION' && ix.s > engine.tram.s + 25
          ) ?? engine.intersections.find((ix) => ix.kind === 'INTERSECTION')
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
          return atPlat !== null && engine.tram.speedKmh < 2.5 && !engine.tram.doorManualFixNeeded;
        }
        if (k === 'SIGNAL_DEFAILLANT') {
          return atPlat === null && engine.tram.s < termS - 260;
        }
        if (k === 'ENCOMBREMENT_VOIE') {
          return atPlat === null && Boolean(targetObsIx);
        }
        if (k === 'COLIS_SUSPECT' || k === 'MALAISE_VOYAGEUR') {
          return (
            engine.tram.passengerCount > 5 &&
            !engine.evacuatedEmptyRun &&
            !engine.pendingStationIntervention &&
            engine.pccRegulation.mode !== 'PROVISIONAL_TERMINUS'
          );
        }
        return true;
      });
      if (contextValid.length === 0) {
        engine.nextRadioIncidentSimSec = engine.telemetry.simTimeSec + 45;
        return;
      }

      const available = contextValid.filter((k) => !engine.usedIncidentKinds.has(k));
      const pool = available.length > 0 ? available : contextValid;
      const weightedPool = pool.map((k) => ({
        kind: k,
        weight: k === 'COLIS_SUSPECT' ? 0.28 : 1.0,
      }));
      const totalWeight = weightedPool.reduce((acc, item) => acc + item.weight, 0);
      let rollW = Math.random() * totalWeight;
      kind = weightedPool[0].kind;
      for (const item of weightedPool) {
        rollW -= item.weight;
        if (rollW <= 0) {
          kind = item.kind;
          break;
        }
      }
    }
    engine.usedIncidentKinds.add(kind);

    const nextSt = engine.stations[engine.nextStationIndex];
    const curSt =
      atPlat ??
      engine.stations[Math.max(0, engine.nextStationIndex - 1)] ??
      engine.stations[0];
    const stationContext = nextSt ? `${curSt.name} → ${nextSt.name}` : curSt.name;

    engine.activeIncidentTargetIxId = null;
    engine.activeIncidentDoorTarget = null;
    engine.activeIncidentPlatformS = null;

    const targetSt = atPlat ?? nextSt ?? curSt;
    let doorSide: DoorSide = engine.getPlatformSideForActiveCab(targetSt);
    let doorCount = engine.getDoorCount();
    let doorIdx = 3;
    let provCandidate: RouteStation | undefined;
    let targetIx: IntersectionState | undefined;
    let targetIxDistanceM = 0;
    let obsIx: IntersectionState | undefined;
    let obsIxDistanceM = 0;

    if (kind === 'COLIS_SUSPECT') {
      const crossoverIds = ['porte-de-choisy', 'mairie-de-vitry', 'rouget-de-lisle', 'les-saules'];
      provCandidate = engine.stations.find(
        (st) =>
          crossoverIds.includes(st.id) &&
          st.s - engine.tram.s >= 140 &&
          st.order < engine.stations.length
      );
      engine.activeIncidentPlatformS = targetSt.s;
      engine.activeIncidentDoorTarget = { index: 3, side: doorSide };
      if (atPlat && Math.abs(engine.tram.speedKmh) < 2) {
        engine.visibleIncidents.push({
          id: `inc-bag-${engine.bannerSeq}`,
          incidentKind: 'COLIS_SUSPECT',
          kind: 'SUSPECT_BAG',
          s: atPlat.s - 18,
          lateralX: doorSide === 'LEFT' ? -4.85 : 1.55,
          label: `Bagage oublié (${atPlat.name})`,
          phase: 'PROBLEM',
          remainingSec: 999,
          totalSec: 999,
          doorIndex: 3,
          side: doorSide,
        });
      }
    } else if (kind === 'MALAISE_VOYAGEUR') {
      engine.activeIncidentPlatformS = targetSt.s;
      engine.activeIncidentDoorTarget = { index: 3, side: doorSide };
      if (atPlat && Math.abs(engine.tram.speedKmh) < 2) {
        engine.visibleIncidents.push({
          id: `inc-pax-${engine.bannerSeq}`,
          incidentKind: 'MALAISE_VOYAGEUR',
          kind: 'PAX_DISTRESS',
          s: atPlat.s - 18,
          lateralX: doorSide === 'LEFT' ? -4.85 : 1.55,
          label: `Malaise voyageur (${atPlat.name})`,
          phase: 'PROBLEM',
          remainingSec: 999,
          totalSec: 999,
          doorIndex: 3,
          side: doorSide,
        });
      }
    } else if (kind === 'SIGNAL_DEFAILLANT') {
      targetIx =
        engine.intersections.find((ix) => ix.s - engine.tram.s > 85 && ix.s - engine.tram.s < 280) ??
        engine.intersections.find((ix) => ix.s - engine.tram.s > 35);
      if (targetIx) {
        engine.activeIncidentTargetIxId = targetIx.id;
        targetIx.faultTimer = 55;
        targetIx.faultMode = rollR17FaultMode();
        targetIx.faultRuleWarned = false;
        targetIx.faultFullStopMade = false;
        targetIx.faultReason =
          targetIx.faultMode === 'DARK'
            ? 'Signal R17 éteint (défaut alimentation armoire SLT)'
            : 'Signal R17 disque clignotant (défaut armoire SLT)';
        targetIx.r17 = 'HORIZONTAL';
        targetIx.phase = 'ROAD_GREEN';
        targetIx.loopTriggered = targetIx.faultMode !== 'DARK';
        targetIx.sacDiamond = targetIx.faultMode !== 'DARK';
        targetIxDistanceM = Math.max(10, Math.round(targetIx.s - engine.tram.s));
      }
    } else if (kind === 'DEFAUT_PORTE') {
      const currentSide: DoorSide =
        engine.tram.openSide === 'LEFT' || engine.tram.openSide === 'RIGHT'
          ? engine.tram.openSide
          : atPlat
            ? engine.getPlatformSideForActiveCab(atPlat)
            : nextSt
              ? engine.getPlatformSideForActiveCab(nextSt)
              : engine.isSingleTrack && engine.tram.activeCab === 'B'
                ? 'LEFT'
                : 'RIGHT';
      doorSide = atPlat ? engine.getPlatformSideForActiveCab(atPlat) : currentSide;
      doorCount = engine.getDoorCount();
      doorIdx = Math.min(2, doorCount - 1);
      engine.tram.blockedDoorIndex = doorIdx;
      engine.tram.blockedDoorSide = doorSide;
      engine.tram.doorForceCloseNeeded = true;
      engine.blockedAutoClearTimer = 999;
      engine.activeIncidentDoorTarget = { index: doorIdx, side: doorSide };
    } else {
      obsIx = targetObsIx!;
      obsIxDistanceM = Math.max(40, Math.round(obsIx.s - engine.tram.s));
      engine.activeIncidentTargetIxId = obsIx.id;
      engine.visibleIncidents.push({
        id: `inc-veh-${engine.bannerSeq}`,
        incidentKind: 'ENCOMBREMENT_VOIE',
        kind: 'BLOCKING_VEHICLE',
        s: obsIx.s,
        lateralX: 0.72,
        label: `Utilitaire bloqué (${obsIx.name})`,
        phase: 'PROBLEM',
        remainingSec: 999,
        totalSec: 999,
      });
    }

    const incident = buildBackgroundRadioIncident({
      bannerId: engine.bannerSeq++,
      lineId: engine.lineId,
      simTimeSec: engine.telemetry.simTimeSec,
      kind,
      stationContext,
      atPlatform: atPlat,
      targetStation: targetSt,
      doorSide,
      doorCount,
      doorIdx,
      provCandidate,
      targetIx,
      targetIxDistanceM,
      obsIx,
      obsIxDistanceM,
    });

    engine.activeRadioIncident = incident;
    if (engine.tram.controlMode === 'DRIVING') {
      audioEngine.playRadioChirp(false);
    }
    engine.pushToast(`APPEL RADIO PCC : ${incident.title} — Répondez sur le SAEIV`, 'WARNING');
  }

export function checkTramCollisionsImpl(engine: TramSimulationEngine) {
    if (engine.telemetry.elapsedRunSec < 3.0) return;

    const cabPos = engine.getCabWorldPositions();
    let playerMinS = Math.min(cabPos.cabBS, cabPos.cabAS);
    let playerMaxS = Math.max(cabPos.cabBS, cabPos.cabAS);
    const playerMidX = (engine.tram.lateralX + engine.tram.tailLateralX) * 0.5;
    const playerMovingPosS = engine.tram.activeCab === 'A';

    const shiftPlayerS = (deltaS: number) => {
      if (Math.abs(deltaS) < 1e-4) return;
      engine.tram.s += deltaS;
      engine.prevTramS = engine.tram.s;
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

    const findNextDisembarkStation = () => {
      const forward = engine.tram.activeCab === 'A';
      let best: RouteStation | null = null;
      let bestDist = Infinity;
      for (const st of engine.stations) {
        const d = forward ? st.s - engine.tram.s : engine.tram.s - st.s;
        if (d >= -15 && d < bestDist) {
          bestDist = d;
          best = st;
        }
      }
      return best;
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
      oppBEnd?: 'POS_S' | 'NEG_S',
      impactKmhOverride?: number
    ) => {
      engine.collisionCooldownSec = 10;
      const impactKmh = Math.max(
        0,
        Math.round(impactKmhOverride ?? Math.abs(engine.tram.speedKmh))
      );
      const severity = classifyCollisionSeverity({
        impactKmh,
        targetKind: 'TRAM',
        impactAngle: 'FRONT',
      });
      const profile = getCollisionProfile(severity);
      const durSec =
        severity === 'SEVERE'
          ? 960 + Math.random() * 420
          : severity === 'MODERATE'
            ? 360 + Math.random() * 180
            : 180 + Math.random() * 120;
      const isNearTerminus = contactS <= 95 || contactS >= engine.routeLengthM - 95;
      const isPartial =
        !isNearTerminus &&
        (severity !== 'SEVERE' || (!involvingPlayer && Math.random() < 0.65) || profile.triggersPartialTrafficInterruption);

      if (involvingPlayer) {
        engine.tram.damaged = severity !== 'LIGHT';
        engine.tram.damageSeverity = severity;
        engine.tram.damageDetails = { ...profile.damageDetails };
        engine.tram.hazardsOn = true;
        engine.tram.highVisVest = true;
        engine.tram.damagedWorldEnd = mergeDamagedEnd(
          engine.tram.damagedWorldEnd,
          playerEnd ?? (playerMovingPosS ? 'POS_S' : 'NEG_S')
        );
        engine.tram.speedMs = 0;
        engine.tram.speedKmh = 0;
        engine.tram.accelMs2 = 0;
        engine.tram.throttleCommand = 0;
        engine.tram.notch = 0;
        engine.telemetry.comfortScore = Math.max(
          10,
          engine.telemetry.comfortScore - (severity === 'SEVERE' ? 35 : severity === 'MODERATE' ? 20 : 8)
        );
        if (severity === 'SEVERE' || severity === 'MODERATE') {
          engine.triggerEmergencyBrake(`${profile.label} (${impactKmh} km/h) : ${summary}`);
        } else {
          engine.pushToast(`${profile.label} (${impactKmh} km/h) : arrêt immédiat et feux de détresse activés.`, 'WARNING');
        }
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
        ai.delayedReason = `${profile.label} — Secours / constat`;
        ai.delayTimer = durSec;
      };
      markAiDamaged(aheadA, aheadAEnd);
      markAiDamaged(aheadB, aheadBEnd);
      markAiDamaged(oppA, oppAEnd);
      markAiDamaged(oppB, oppBEnd);

      if (engine.sandbox.timeScale <= 8) {
        audioEngine.playCrashBoom(
          involvingPlayer ? (severity === 'SEVERE' ? 1.4 : severity === 'MODERATE' ? 1.0 : 0.6) : 0.85
        );
      }

      if (severity === 'SEVERE') {
        if (isPartial) {
          engine.interruptionZoneMinS = Math.max(-140, contactS - 650);
          engine.interruptionZoneMaxS = Math.min(engine.routeLengthM + 140, contactS + 650);
        } else {
          engine.interruptionZoneMinS = null;
          engine.interruptionZoneMaxS = null;
        }

        engine.interruptionResumeSimSec = engine.telemetry.simTimeSec + durSec;
        engine.pccRegulation = {
          ...engine.pccRegulation,
          mode: 'TRAFFIC_INTERRUPTED',
          reason: isPartial
            ? `${profile.label} · Interruption partielle (secteur 750V)`
            : `${profile.label} · Interruption totale`,
          interruptionRemainingSec: durSec,
          interruptionHoldSignalId: null,
          interruptionElements: [
            {
              id: `crash-bar-${engine.bannerSeq++}`,
              s: contactS,
              kind: 'ROAD_ACCIDENT',
              label: `${profile.label} trams · Secours SAMU/Pompiers`,
            },
          ],
          disruptionAnnouncedCount: engine.pccRegulation.disruptionAnnouncedCount + 1,
        };
      }

      if (severity !== 'LIGHT') {
        engine.visibleIncidents.push({
          id: `crash-debris-${engine.bannerSeq++}`,
          incidentKind: 'ENCOMBREMENT_VOIE',
          kind: 'CRASH_DEBRIS',
          s: contactS,
          lateralX: latX,
          label: severity === 'SEVERE' ? 'Débris collision forte' : 'Constat collision moyenne',
          phase: 'PROBLEM',
          remainingSec: durSec,
          totalSec: durSec,
        });
      }
      if (severity === 'SEVERE') {
        engine.visibleIncidents.push(
          {
            id: `crash-samu-${engine.bannerSeq++}`,
            incidentKind: 'MALAISE_VOYAGEUR',
            kind: 'SAMU_AMBULANCE',
            s: contactS - 6,
            lateralX: latX + 3.2,
            label: 'SAMU & Pompiers · Collision forte',
            phase: 'RESPONDER_ARRIVING',
            remainingSec: Math.min(240, durSec),
            totalSec: Math.min(240, durSec),
          },
          {
            id: `crash-pol-${engine.bannerSeq++}`,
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
      }

      const involvedAiIds: string[] = [];
      if (aheadA) involvedAiIds.push(aheadA.id);
      if (aheadB) involvedAiIds.push(aheadB.id);
      if (oppA) involvedAiIds.push(oppA.id);
      if (oppB) involvedAiIds.push(oppB.id);
      const nextDisembark = involvingPlayer ? findNextDisembarkStation() : null;
      const resumeClock = engine.formatClockHhMm(engine.telemetry.simTimeSec + durSec);

      engine.accidentRecovery = {
        active: true,
        kind: 'TRAM_COLLISION',
        summary: `${summary} (${impactKmh} km/h)`,
        contactS,
        contactX: latX,
        isPartial,
        involvingPlayer,
        step: involvingPlayer ? 'ASSESS_AND_EVACUATE' : 'CHOOSE_REMOVAL',
        passengersEvacuated: !involvingPlayer,
        removalMode: 'NONE',
        involvedAiIds,
        progressTimerSec: 0,
        progressTotalSec: 0,
        allowLowSpeedHlp: false,
        hlpMaxKmh: profile.maxSpeedAfterClearanceKmh,
        severity,
        impactKmh,
        damageDetails: { ...profile.damageDetails },
        pccCalled: !involvingPlayer,
        announcementMade: !involvingPlayer,
        power750vCut: false,
        adjacentTrackNeutralized: false,
        inspectionDone: !involvingPlayer,
        constatTimerSec: profile.constatTotalSec,
        constatTotalSec: profile.constatTotalSec,
        pccClearedToMove: false,
        nextStationDisembarkId: nextDisembark?.id ?? null,
        nextStationDisembarkName: nextDisembark?.name ?? null,
        passengersDisembarkedAtNextStation: false,
        targetDestinationLabel:
          severity === 'SEVERE'
            ? 'Relève conducteur · Fin de service'
            : severity === 'MODERATE'
              ? 'Prochain tiroir / garage (max 20 km/h)'
              : 'Dépôt SMR (vitesse normale)',
      };

      const crashMsg =
        severity === 'SEVERE'
          ? `${profile.label} (${impactKmh} km/h) · ${summary} ! Immobilisation totale — appelez le PCC, coupez le 750V et sortez en gilet [L].`
          : `${profile.label} (${impactKmh} km/h) · ${summary} ! Appelez le PCC, faites l’annonce micro et descendez constater [L] (reprise estimée ${resumeClock}).`;
      engine.pccMessage = {
        id: engine.bannerSeq++,
        text: crashMsg,
        expiresAt: engine.telemetry.simTimeSec + 12,
      };
      engine.pushToast(crashMsg, severity === 'LIGHT' ? 'WARNING' : 'CRITICAL');
      engine.logPccDecision('RECOVERY', `${profile.label} détectée`, crashMsg);
      if (severity === 'SEVERE') {
        engine.triggerAnnouncement(
          `Attention voyageurs : suite à un choc important, notre rame est immobilisée. Les portes restent verrouillées jusqu’à la coupure de sécurité électrique. Restez calmes.`,
          'ALERT'
        );
      }
    };

    let collisionTriggered = false;

    // 1. Joueur vs AheadTrams (Voie 1 / aiguilles) — barrière anti-traversée systématique + choc
    for (let i = 0; i < engine.aheadTrams.length; i++) {
      const a = engine.aheadTrams[i];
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
      const combinedSpeed = Math.abs(engine.tram.speedMs) + Math.abs(a.speedMs);
      const isFreshHit =
        !collisionTriggered &&
        engine.collisionCooldownSec <= 0 &&
        overlapS > 0.04 &&
        combinedSpeed > 0.6 &&
        !(engine.tram.damaged && a.damaged);

      // Immobilisation physique au contact exact (zéro chevauchement / zéro traversée)
      if (playerOnNegSide) {
        if (playerMovingPosS || a.damaged || engine.tram.speedMs >= a.speedMs) {
          shiftPlayerS(-overlapS);
        } else {
          a.s += overlapS;
        }
      } else {
        if (!a.damaged && (a.speedMs >= engine.tram.speedMs || engine.tram.damaged)) {
          a.s -= overlapS;
        } else {
          shiftPlayerS(overlapS);
        }
      }
      engine.tram.speedMs = 0;
      engine.tram.speedKmh = 0;
      engine.tram.accelMs2 = 0;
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
          aEnd,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          combinedSpeed * 3.6
        );
      }
    }

    // 2. Joueur vs OppositeTrams
    for (let i = 0; i < engine.oppositeTrams.length; i++) {
      const o = engine.oppositeTrams[i];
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
      const combinedSpeed = Math.abs(engine.tram.speedMs) + Math.abs(o.speedMs);
      const isFreshHit =
        !collisionTriggered &&
        engine.collisionCooldownSec <= 0 &&
        overlapS > 0.04 &&
        combinedSpeed > 0.6 &&
        !(engine.tram.damaged && o.damaged);

      if (playerOnNegSide) {
        if (!engine.tram.damaged && (playerMovingPosS || o.damaged || engine.tram.speedMs >= o.speedMs)) {
          shiftPlayerS(-overlapS);
        } else {
          o.s += overlapS;
        }
      } else {
        if (!engine.tram.damaged && (!playerMovingPosS || o.damaged || engine.tram.speedMs >= o.speedMs)) {
          shiftPlayerS(overlapS);
        } else {
          o.s -= overlapS;
        }
      }
      engine.tram.speedMs = 0;
      engine.tram.speedKmh = 0;
      engine.tram.accelMs2 = 0;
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
          oEnd,
          undefined,
          undefined,
          combinedSpeed * 3.6
        );
      }
    }

    // 3. AI Ahead vs Opposite (aiguillages / tiroirs / contre-sens)
    let deleteAheadIds: Set<string> | null = null;
    let deleteOppIds: Set<string> | null = null;
    for (let i = 0; i < engine.aheadTrams.length; i++) {
      const a = engine.aheadTrams[i];
      if (a.turnaroundPhase === 'TO_DEPOT' || a.turnaroundPhase === 'FROM_DEPOT') continue;
      if (deleteAheadIds?.has(a.id)) continue;
      const aMidX = ((a.lateralX ?? 0) + (a.tailLateralX ?? 0)) * 0.5;
      for (let j = 0; j < engine.oppositeTrams.length; j++) {
        const o = engine.oppositeTrams[j];
        if (o.turnaroundPhase === 'TO_DEPOT' || o.turnaroundPhase === 'FROM_DEPOT') continue;
        if (deleteOppIds?.has(o.id)) continue;
        const aMinS = a.s - TRAM_LENGTH_M;
        const aMaxS = a.s;
        const oMinS = o.s;
        const oMaxS = o.s + TRAM_LENGTH_M;
        const overlapS = Math.min(aMaxS, oMaxS) - Math.max(aMinS, oMinS);
        if (overlapS <= 0.005) continue;
        const oMidX = ((o.lateralX ?? -3.6) + (o.tailLateralX ?? -3.6)) * 0.5;
        if (Math.abs(aMidX - oMidX) >= 1.75) continue;

        // Anti-bug face-à-face hors manœuvre de retournement : supprimer la rame en contresens
        if (
          (a.turnaroundPhase ?? 'NONE') === 'NONE' &&
          (o.turnaroundPhase ?? 'NONE') === 'NONE'
        ) {
          const aWrong = Math.abs(a.lateralX ?? 0) > 1.8;
          const oWrong = Math.abs((o.lateralX ?? -3.6) + 3.6) > 1.8;
          const removeAhead = aWrong && !oWrong ? true : oWrong && !aWrong ? false : a.speedMs <= o.speedMs;
          if (removeAhead) {
            if (!deleteAheadIds) deleteAheadIds = new Set<string>();
            deleteAheadIds.add(a.id);
            engine.logPccDecision(
              'RECOVERY',
              'Anti-bug · Contresens supprimé',
              `Rame ${a.id} retirée automatiquement (face-à-face en contresens avec ${o.id}).`
            );
            engine.sielCache.clear();
            break;
          } else {
            if (!deleteOppIds) deleteOppIds = new Set<string>();
            deleteOppIds.add(o.id);
            engine.logPccDecision(
              'RECOVERY',
              'Anti-bug · Contresens supprimé',
              `Rame ${o.id} retirée automatiquement (face-à-face en contresens avec ${a.id}).`
            );
            engine.sielCache.clear();
            continue;
          }
        }

        const aOnNegSide = (aMinS + aMaxS) * 0.5 <= (oMinS + oMaxS) * 0.5;
        const aEnd: 'POS_S' | 'NEG_S' = aOnNegSide ? 'POS_S' : 'NEG_S';
        const oEnd: 'POS_S' | 'NEG_S' = aOnNegSide ? 'NEG_S' : 'POS_S';
        const contactS = aOnNegSide ? oMinS : aMinS;
        const combinedSpeed = Math.abs(a.speedMs) + Math.abs(o.speedMs);
        const isFreshHit =
          !collisionTriggered &&
          engine.collisionCooldownSec <= 0 &&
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
    if (deleteAheadIds) {
      engine.aheadTrams = engine.aheadTrams.filter((a) => !deleteAheadIds!.has(a.id));
    }
    if (deleteOppIds) {
      engine.oppositeTrams = engine.oppositeTrams.filter((o) => !deleteOppIds!.has(o.id));
    }

    // 4. AI Ahead vs Ahead (rattrapage sur Voie 1 : +s)
    for (let i = 0; i < engine.aheadTrams.length; i++) {
      const a = engine.aheadTrams[i];
      if (a.turnaroundPhase === 'TO_DEPOT' || a.turnaroundPhase === 'FROM_DEPOT') continue;
      const aMidX = ((a.lateralX ?? 0) + (a.tailLateralX ?? 0)) * 0.5;
      for (let j = i + 1; j < engine.aheadTrams.length; j++) {
        const b = engine.aheadTrams[j];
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
          engine.collisionCooldownSec <= 0 &&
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
    for (let i = 0; i < engine.oppositeTrams.length; i++) {
      const a = engine.oppositeTrams[i];
      if (a.turnaroundPhase === 'TO_DEPOT' || a.turnaroundPhase === 'FROM_DEPOT') continue;
      const aMidX = ((a.lateralX ?? -3.6) + (a.tailLateralX ?? -3.6)) * 0.5;
      for (let j = i + 1; j < engine.oppositeTrams.length; j++) {
        const b = engine.oppositeTrams[j];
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
          engine.collisionCooldownSec <= 0 &&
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

    // 6. Joueur vs véhicules routiers (hitboxes face & flancs) + trams T3a
    if (!collisionTriggered && engine.collisionCooldownSec <= 0) {
      engine.checkRoadVehicleCollisions(playerMinS, playerMaxS, playerMidX, playerMovingPosS);
    }
  }

export function checkRoadVehicleCollisionsImpl(engine: TramSimulationEngine, playerMinS: number, playerMaxS: number, playerMidX: number, playerMovingPosS: boolean) {
    const tramHalfW = 1.325;
    // Vérifier d'abord les véhicules routiers à chaque carrefour / rond-point
    for (let ixIdx = 0; ixIdx < engine.intersections.length; ixIdx++) {
      const ix = engine.intersections[ixIdx];
      if (ix.kind !== 'INTERSECTION' || ix.isT3aCrossing || ix.vehicles.length === 0) continue;
      if (ix.s < playerMinS - 55 || ix.s > playerMaxS + 55) continue;

      const rbR = ix.roundaboutRadiusM ?? 28;
      for (let vi = 0; vi < ix.vehicles.length; vi++) {
        const v = ix.vehicles[vi];
        if (v.crashed) continue;
        const isRoundaboutArm =
          ix.isRoundabout && (v.roundaboutPhase === 'APPROACH' || v.roundaboutPhase === 'EXIT');
        const isCirc = ix.isRoundabout && !isRoundaboutArm && v.roundaboutAngleRad !== undefined;
        const ang = v.roundaboutAngleRad ?? 0;
        const laneR = isCirc
          ? (v.roundaboutRingRadiusM ?? getRoundaboutLaneRadius(rbR, v.roundaboutLaneIdx ?? 0))
          : 0;
        const vx = isCirc ? ROUNDABOUT_CENTER_X + Math.cos(ang) * laneR : v.lateralPos;
        const vs = isRoundaboutArm
          ? ix.s + (v.roundaboutArmS ?? (v.lane === 0 ? -3.1 : 3.1))
          : isCirc
            ? ix.s + (v.roundaboutArmS ?? Math.sin(ang) * laneR)
            : ix.s + (v.lane === 0 ? -2.3 : 2.3);

        // Demi-emprise orientée du véhicule (exacte selon le type : voiture / van / bus)
        const vHalfL = Math.max(1.8, (v.lengthM || 4.4) * 0.5);
        const vHalfW = v.type === 'BUS' ? 1.25 : v.type === 'VAN' ? 1.05 : 0.92;
        const headRad = v.roundaboutHeadingRad ?? 0;
        const cosH = Math.abs(Math.cos(headRad));
        const sinH = Math.abs(Math.sin(headRad));
        const effHalfX = ix.isRoundabout ? vHalfL * cosH + vHalfW * sinH : vHalfL;
        const effHalfS = ix.isRoundabout ? vHalfL * sinH + vHalfW * cosH : vHalfW;

        const overlapX = Math.abs(vx - playerMidX) < tramHalfW + effHalfX;
        const overlapS = vs + effHalfS > playerMinS && vs - effHalfS < playerMaxS;
        if (!overlapX || !overlapS) continue;

        const relSpeed = Math.abs(engine.tram.speedMs) + Math.abs(v.speedMs);
        if (relSpeed < 0.65) continue;

        const isSideHit = vs > playerMinS + 2.5 && vs < playerMaxS - 2.5;
        const vehLabel =
          v.type === 'BUS'
            ? 'un bus'
            : v.type === 'VAN'
              ? 'un utilitaire'
              : v.type === 'SUV'
                ? 'un SUV'
                : 'une voiture';
        engine.triggerVehicleAccident(
          vs,
          vx,
          `${isSideHit ? 'Choc latéral' : 'Choc frontal'} avec ${vehLabel} (${ix.name})`,
          playerMovingPosS ? 'POS_S' : 'NEG_S',
          ix,
          v
        );
        return;
      }
    }

    // Vérifier aussi les rames T3a au croisement Bd Masséna / Porte de Choisy
    if (engine.t3aCrossingS !== null && engine.t3aTrams.length > 0) {
      if (engine.t3aCrossingS >= playerMinS - 25 && engine.t3aCrossingS <= playerMaxS + 25) {
        for (let ti = 0; ti < engine.t3aTrams.length; ti++) {
          const t = engine.t3aTrams[ti];
          const overlapX = Math.abs(t.x - playerMidX) < tramHalfW + 15.5;
          const overlapS = Math.abs(t.sTrack - (playerMinS + playerMaxS) * 0.5) < (playerMaxS - playerMinS) * 0.5 + 1.325;
          if (!overlapX || !overlapS) continue;
          if (Math.abs(engine.tram.speedMs) + Math.abs(t.speedMs) < 0.65) continue;
          t.speedMs = 0;
          t.braking = true;
          engine.triggerVehicleAccident(
            t.sTrack,
            t.x,
            'Collision croisement tram T3a (Porte de Choisy)',
            playerMovingPosS ? 'POS_S' : 'NEG_S',
            null,
            null
          );
          return;
        }
      }
    }
  }

export function triggerVehicleAccidentImpl(engine: TramSimulationEngine, contactS: number, contactX: number, summary: string, playerEnd: 'POS_S' | 'NEG_S', ix: IntersectionState | null, vehicle: RoadVehicle | null) {
    engine.collisionCooldownSec = 10;
    const vehKmh = vehicle ? Math.abs(vehicle.speedMs) * 3.6 : 0;
    const tramKmh = Math.abs(engine.tram.speedKmh);
    const impactKmh = Math.round(Math.max(tramKmh, vehKmh + (summary.toLowerCase().includes('latéral') ? 0 : tramKmh * 0.6)));
    const targetKind: CollisionTargetKind =
      vehicle?.type === 'BUS' || vehicle?.type === 'VAN'
        ? 'HEAVY_VEHICLE'
        : ix === null
          ? 'TRAM'
          : 'CAR';
    const impactAngle: CollisionImpactAngle = summary.toLowerCase().includes('latéral')
      ? 'SIDE'
      : 'FRONT';
    const severity = classifyCollisionSeverity({
      impactKmh,
      targetKind,
      impactAngle,
    });
    const profile = getCollisionProfile(severity);
    const isNearTerminus = contactS <= 95 || contactS >= engine.routeLengthM - 95;
    const isPartial = !isNearTerminus && severity === 'SEVERE';
    const durSec =
      severity === 'SEVERE'
        ? 900 + Math.random() * 360
        : severity === 'MODERATE'
          ? 360 + Math.random() * 180
          : 150 + Math.random() * 90;

    if (vehicle) {
      vehicle.speedMs = 0;
      vehicle.braking = true;
      vehicle.strandedOnRails = true;
      vehicle.crashed = true;
      vehicle.honkedAt = false;
    }

    engine.tram.damaged = severity !== 'LIGHT';
    engine.tram.damageSeverity = severity;
    engine.tram.damageDetails = { ...profile.damageDetails };
    engine.tram.hazardsOn = true;
    engine.tram.highVisVest = true;
    engine.tram.damagedWorldEnd =
      engine.tram.damagedWorldEnd === 'BOTH' ||
      (engine.tram.damagedWorldEnd && engine.tram.damagedWorldEnd !== playerEnd)
        ? 'BOTH'
        : playerEnd;
    engine.tram.speedMs = 0;
    engine.tram.speedKmh = 0;
    engine.tram.accelMs2 = 0;
    engine.tram.throttleCommand = 0;
    engine.tram.notch = 0;
    engine.telemetry.comfortScore = Math.max(
      10,
      engine.telemetry.comfortScore - (severity === 'SEVERE' ? 32 : severity === 'MODERATE' ? 18 : 6)
    );
    if (severity === 'SEVERE' || severity === 'MODERATE') {
      engine.triggerEmergencyBrake(`${profile.label} (${impactKmh} km/h) : ${summary}`);
    } else {
      engine.pushToast(`${profile.label} (${impactKmh} km/h) : arrêt immédiat et warnings activés.`, 'WARNING');
    }

    if (engine.sandbox.timeScale <= 8) {
      audioEngine.playCrashBoom(severity === 'SEVERE' ? 1.3 : severity === 'MODERATE' ? 0.95 : 0.55);
    }

    if (severity === 'SEVERE') {
      if (isPartial) {
        engine.triggerLocalParcelleInterruption(
          `Collision forte · ${ix?.name ?? 'Ligne'}`,
          contactS,
          durSec,
          `Accident & débris (${ix?.name ?? 'croisement'})`,
          summary
        );
      } else {
        engine.interruptionZoneMinS = null;
        engine.interruptionZoneMaxS = null;
        engine.interruptionUpstreamTpId = null;
        engine.interruptionDownstreamTpId = null;
        engine.interruptionResumeSimSec = engine.telemetry.simTimeSec + durSec;
        engine.pccRegulation = {
          ...engine.pccRegulation,
          mode: 'TRAFFIC_INTERRUPTED',
          reason: `${profile.label} · Interruption totale`,
          interruptionRemainingSec: durSec,
          interruptionHoldSignalId: null,
          interruptionElements: [
            {
              id: `acc-bar-${engine.bannerSeq++}`,
              s: contactS,
              kind: 'ROAD_ACCIDENT',
              label: `${summary} · Secours en cours`,
            },
          ],
          disruptionAnnouncedCount: engine.pccRegulation.disruptionAnnouncedCount + 1,
        };
      }
      engine.visibleIncidents.push(
        {
          id: `crash-debris-${engine.bannerSeq++}`,
          incidentKind: 'ENCOMBREMENT_VOIE',
          kind: 'CRASH_DEBRIS',
          s: contactS,
          lateralX: contactX * 0.5,
          label: `Débris · ${summary}`,
          phase: 'PROBLEM',
          remainingSec: durSec,
          totalSec: durSec,
        },
        {
          id: `crash-samu-${engine.bannerSeq++}`,
          incidentKind: 'MALAISE_VOYAGEUR',
          kind: 'SAMU_AMBULANCE',
          s: contactS - 7,
          lateralX: contactX + (contactX >= 0 ? 3.4 : -3.4),
          label: 'SAMU & Pompiers · Accident',
          phase: 'RESPONDER_ARRIVING',
          remainingSec: Math.min(240, durSec),
          totalSec: Math.min(240, durSec),
        },
        {
          id: `crash-pol-${engine.bannerSeq++}`,
          incidentKind: 'ENCOMBREMENT_VOIE',
          kind: 'POLICE_INTERVENTION',
          s: contactS + 7,
          lateralX: contactX - (contactX >= 0 ? 3.2 : -3.2),
          label: 'Périmètre Police · Constatation',
          phase: 'RESPONDER_ARRIVING',
          remainingSec: Math.min(240, durSec),
          totalSec: Math.min(240, durSec),
        }
      );
    } else if (severity === 'MODERATE') {
      engine.visibleIncidents.push({
        id: `crash-pol-${engine.bannerSeq++}`,
        incidentKind: 'ENCOMBREMENT_VOIE',
        kind: 'POLICE_INTERVENTION',
        s: contactS + 6,
        lateralX: contactX - (contactX >= 0 ? 2.8 : -2.8),
        label: 'Constat accident moyen',
        phase: 'RESPONDER_ARRIVING',
        remainingSec: Math.min(180, durSec),
        totalSec: Math.min(180, durSec),
      });
    }

    const forward = engine.tram.activeCab === 'A';
    let nextDisembark: RouteStation | null = null;
    let bestDist = Infinity;
    for (const st of engine.stations) {
      const d = forward ? st.s - engine.tram.s : engine.tram.s - st.s;
      if (d >= -15 && d < bestDist) {
        bestDist = d;
        nextDisembark = st;
      }
    }

    engine.accidentRecovery = {
      active: true,
      kind: 'VEHICLE_COLLISION',
      summary: `${summary} (${impactKmh} km/h)`,
      contactS,
      contactX,
      isPartial,
      involvingPlayer: true,
      step: 'ASSESS_AND_EVACUATE',
      passengersEvacuated: false,
      removalMode: 'NONE',
      involvedAiIds: [],
      progressTimerSec: 0,
      progressTotalSec: 0,
      allowLowSpeedHlp: false,
      hlpMaxKmh: profile.maxSpeedAfterClearanceKmh,
      severity,
      impactKmh,
      damageDetails: { ...profile.damageDetails },
      pccCalled: false,
      announcementMade: false,
      power750vCut: false,
      adjacentTrackNeutralized: false,
      inspectionDone: false,
      constatTimerSec: profile.constatTotalSec,
      constatTotalSec: profile.constatTotalSec,
      pccClearedToMove: false,
      nextStationDisembarkId: nextDisembark?.id ?? null,
      nextStationDisembarkName: nextDisembark?.name ?? null,
      passengersDisembarkedAtNextStation: false,
      targetDestinationLabel:
        severity === 'SEVERE'
          ? 'Relève conducteur · Fin de service'
          : severity === 'MODERATE'
            ? 'Prochain tiroir / garage (max 20 km/h)'
            : 'Dépôt SMR (vitesse normale)',
    };

    const resumeClock = engine.formatClockHhMm(engine.telemetry.simTimeSec + durSec);
    const msg =
      severity === 'SEVERE'
        ? `${profile.label} (${impactKmh} km/h) · ${summary} ! Immobilisation totale — appelez le PCC, demandez la coupure 750V et sortez en gilet [L].`
        : `${profile.label} (${impactKmh} km/h) · ${summary} ! Appelez le PCC, faites l’annonce micro puis constatez à l’extérieur [L] (reprise estimée ${resumeClock}).`;
    engine.pccMessage = {
      id: engine.bannerSeq++,
      text: msg,
      expiresAt: engine.telemetry.simTimeSec + 12,
    };
    engine.pushToast(msg, severity === 'LIGHT' ? 'WARNING' : 'CRITICAL');
    engine.logPccDecision('RECOVERY', `${profile.label} véhicule`, msg);
  }

export function callPccForCollisionImpl(engine: TramSimulationEngine) {
    const rec = engine.accidentRecovery;
    if (!rec || !rec.active) return;
    rec.pccCalled = true;
    const sev = rec.severity ?? 'MODERATE';
    const reply =
      sev === 'SEVERE'
        ? 'PCC Urgence : Collision grave enregistrée + bilan blessés transmis aux secours. Restez immobilisé. Coupure 750V et neutralisation voie voisine requises avant ouverture des portes.'
        : sev === 'MODERATE'
          ? 'PCC Régulation : Collision moyenne notée. Effectuez une annonce micro (voyageurs à bord), descendez en gilet [L] pour le constat, puis avancez à max 20 km/h jusqu’à la prochaine station.'
          : 'PCC Régulation : Touchette légère notée. Faites l’annonce, constatez rapidement en gilet [L], puis débarquez à la prochaine station avant retour dépôt SMR à vitesse normale.';
    engine.pccMessage = {
      id: engine.bannerSeq++,
      text: reply,
      expiresAt: engine.telemetry.simTimeSec + 12,
    };
    engine.pushToast(reply, sev === 'SEVERE' ? 'CRITICAL' : 'INFO');
    engine.logPccDecision('RECOVERY', `Appel PCC collision (${sev})`, reply);
  }

export function announceCollisionImpl(engine: TramSimulationEngine) {
    const rec = engine.accidentRecovery;
    if (!rec || !rec.active) return;
    rec.announcementMade = true;
    const sev = rec.severity ?? 'MODERATE';
    const text =
      sev === 'SEVERE'
        ? 'Attention voyageurs : suite à une collision, notre rame est immobilisée. Restez calmes, les portes restent fermées pour votre sécurité en attendant la coupure électrique.'
        : sev === 'MODERATE'
          ? 'Mesdames et messieurs, suite à un accrochage routier, nous sommes temporairement arrêtés le temps du constat. Veuillez rester à bord.'
          : 'Mesdames et messieurs, suite à un léger incident, notre rame repartira après vérification de sécurité et effectuera son terminus à la prochaine station.';
    engine.triggerAnnouncement(text, 'ALERT');
    engine.pushToast('Annonce micro envoyée aux voyageurs.', 'INFO');
  }

export function cut750vForCollisionImpl(engine: TramSimulationEngine) {
    const rec = engine.accidentRecovery;
    if (!rec || !rec.active || !rec.involvingPlayer) return;
    rec.power750vCut = true;
    rec.adjacentTrackNeutralized = true;
    engine.tram.powered = false;
    engine.tram.speedMs = 0;
    engine.tram.speedKmh = 0;
    engine.tram.throttleCommand = 0;
    engine.tram.notch = 0;
    const msg =
      'PCC Sécurité : Courant 750V coupé sur le secteur et voie voisine neutralisée. Vous pouvez sortir à pied [L] en gilet haute visibilité pour constater les dégâts.';
    engine.pccMessage = {
      id: engine.bannerSeq++,
      text: msg,
      expiresAt: engine.telemetry.simTimeSec + 12,
    };
    engine.pushToast(msg, 'WARNING');
    engine.logPccDecision('RECOVERY', 'Coupure 750V + neutralisation', rec.summary);
  }

export function completeCollisionInspectionImpl(engine: TramSimulationEngine) {
    const rec = engine.accidentRecovery;
    if (!rec || !rec.active) return;
    rec.inspectionDone = true;
    rec.constatTimerSec = 0;
    const sev = rec.severity ?? 'MODERATE';
    if (sev === 'SEVERE') {
      rec.pccClearedToMove = false;
      rec.allowLowSpeedHlp = false;
      if (engine.tram.passengerCount > 0 && !rec.passengersEvacuated) {
        rec.step = 'ASSESS_AND_EVACUATE';
        engine.pushToast(
          'Constat grave terminé : la rame est immobilisée. Évacuez les voyageurs sur le SAEIV avant l’arrivée de la dépanneuse rail-route.',
          'CRITICAL'
        );
      } else {
        rec.passengersEvacuated = true;
        rec.step = 'CHOOSE_REMOVAL';
        engine.pushToast(
          'Constat grave terminé : rame inapte à la traction. Demandez le remorquage par véhicule rail-route vers le dépôt SMR.',
          'CRITICAL'
        );
      }
      engine.logPccDecision('RECOVERY', 'Constat grave terminé · Attente remorquage', rec.summary);
      return;
    }
    rec.pccClearedToMove = true;
    rec.allowLowSpeedHlp = true;
    rec.hlpMaxKmh = sev === 'MODERATE' ? 20 : 35;
    engine.tram.isEmergencyBrake = false;
    engine.tram.doorsLocked = true;
    if (engine.tram.doorState !== 'CLOSED') {
      engine.beginDoorClosing(true, true);
    }
    if (engine.tram.passengerCount === 0) {
      rec.passengersDisembarkedAtNextStation = true;
      rec.step = 'CHOOSE_REMOVAL';
      engine.pushToast(
        'Constat terminé : rame vide. Choisissez sur le SAEIV la suite (repli tiroir, HLP dépôt ou remorquage rail-route).',
        'INFO'
      );
      engine.logPccDecision('RECOVERY', 'Constat terminé · Choix évacuation rame', rec.summary);
      return;
    }
    rec.step = 'DRIVE_TO_NEXT_STATION_HLP';
    const msg =
      sev === 'MODERATE'
        ? `Autorisation PCC : avancez à max 20 km/h jusqu’à ${rec.nextStationDisembarkName ?? 'la prochaine station'}, passez en Sans Voyageurs et débarquez tous les passagers.`
        : `Autorisation PCC : avancez à max 35 km/h jusqu’à ${rec.nextStationDisembarkName ?? 'la prochaine station'}, passez en Sans Voyageurs et débarquez tous les passagers.`;
    engine.pushToast(msg, 'INFO');
    engine.logPccDecision('RECOVERY', 'Autorisation reprise après constat', msg);
  }

export function finishCollisionMissionImpl(engine: TramSimulationEngine) {
    const rec = engine.accidentRecovery;
    if (rec?.severity === 'SEVERE' || rec?.step === 'DEPOT_ARRIVAL_SUMMARY') {
      engine.finishMissionNow();
      return;
    }
    engine.finalizeAccidentRecovery();
  }

export function startAccidentEvacuationImpl(engine: TramSimulationEngine) {
    const rec = engine.accidentRecovery;
    if (!rec || !rec.active) return;
    rec.passengersEvacuated = true;
    rec.step = 'CHOOSE_REMOVAL';
    if (rec.involvingPlayer) {
      engine.tram.passengerCount = 0;
      engine.evacuatedEmptyRun = true;
      if (engine.tram.doorState === 'CLOSED') {
        const atPlat = engine.findPlatformAtTram();
        const side = atPlat ? engine.getPlatformSideForActiveCab(atPlat) : 'RIGHT';
        engine.toggleDoors(side, true);
      }
      engine.triggerAnnouncement(
        'Attention voyageurs : évacuation de la rame suite à l’incident. Veuillez descendre calmement en vous éloignant de la chaussée.',
        'ALERT'
      );
      engine.pushToast(
        'Voyageurs évacués et périmètre sécurisé. Choisissez le retrait de la rame vers le dépôt ou une voie de garage.',
        'INFO'
      );
    }
    engine.logPccDecision('RECOVERY', 'Évacuation & sécurisation', `${rec.summary} — prêt pour retrait de rame.`);
  }

export function chooseAccidentRemovalImpl(engine: TramSimulationEngine, mode: 'HLP_DEPOT' | 'TOW_DEPOT' | 'SIDING_CLEAR') {
    const rec = engine.accidentRecovery;
    if (!rec || !rec.active) return;
    rec.removalMode = mode;

    // Remorquage rail-route en 3 phases réalistes : acheminement dépanneuse -> remorquage SMR -> nettoyage rails
    if (mode === 'TOW_DEPOT') {
      rec.step = 'TOW_DISPATCH';
      rec.progressTotalSec = 8;
      rec.progressTimerSec = 8;
      rec.allowLowSpeedHlp = false;
      rec.targetDestinationLabel = 'Remorquage rail-route vers le dépôt SMR';
      engine.tram.hazardsOn = true;
      engine.pushToast(
        'PCC : véhicule rail-route d’assistance en approche pour attelage et remorquage vers le dépôt SMR.',
        'INFO'
      );
      engine.logPccDecision('RECOVERY', 'Dépêche véhicule rail-route', rec.summary);
      return;
    }

    // HLP_DEPOT ou SIDING_CLEAR : autorise le conducteur à déplacer sa rame endommagée à vitesse réduite (aiguillages / Cab A ou B)
    rec.step = 'DRIVING_TO_DEPOT';
    rec.allowLowSpeedHlp = rec.involvingPlayer;
    rec.hlpMaxKmh = mode === 'HLP_DEPOT' ? 20 : 15;
    rec.targetDestinationLabel =
      mode === 'HLP_DEPOT'
        ? 'Acheminement HLP dégradé vers le dépôt SMR (max 20 km/h)'
        : 'Repli sur voie de tiroir / garage proche (max 15 km/h)';
    if (rec.involvingPlayer) {
      engine.tram.isEmergencyBrake = false;
      engine.tram.doorsLocked = true;
      engine.tram.hazardsOn = true;
      engine.setPlayerServiceMode(mode === 'HLP_DEPOT' ? 'DEPOT' : 'HORS_SERVICE');
      if (engine.tram.doorState !== 'CLOSED') {
        engine.beginDoorClosing(true, true);
      }
      if (mode === 'HLP_DEPOT') {
        engine.playerRoutedToOrlyDepot = true;
        engine.evacuatedEmptyRun = true;
        engine.pushToast(
          'Mode HLP dépôt autorisé (max 20 km/h, feux de détresse) ! Rejoignez le dépôt SMR pour établir le récapitulatif.',
          'INFO'
        );
      } else {
        engine.evacuatedEmptyRun = true;
        engine.pushToast(
          'Repli voie de garage / tiroir autorisé (max 15 km/h) ! Dégagez la ligne principale pour libérer le trafic.',
          'INFO'
        );
      }
    }
    engine.logPccDecision(
      'RECOVERY',
      mode === 'HLP_DEPOT' ? 'Acheminement HLP dépôt' : 'Repli voie de garage',
      `${rec.summary} — traction réduite max ${rec.hlpMaxKmh} km/h.`
    );
  }

export function cancelAccidentHlpModeImpl(engine: TramSimulationEngine) {
    const rec = engine.accidentRecovery;
    if (!rec || !rec.active) return;
    rec.allowLowSpeedHlp = false;
    rec.removalMode = 'NONE';
    rec.step = 'CHOOSE_REMOVAL';
    rec.progressTimerSec = 0;
    rec.progressTotalSec = 0;
    engine.pushToast('Retour au choix du mode de retrait de la rame.', 'INFO');
  }

export function completeAccidentClearanceImpl(engine: TramSimulationEngine) {
    const rec = engine.accidentRecovery;
    if (!rec || !rec.active) return;
    rec.step = 'CLEARING_DEBRIS';
    rec.progressTotalSec = 6;
    rec.progressTimerSec = 6;
    rec.allowLowSpeedHlp = false;
    engine.pushToast('Équipes en cours de dégagement des débris et nettoyage des rails...', 'INFO');
    engine.logPccDecision('RECOVERY', 'Dégagement des débris', rec.summary);
  }

export function finalizeAccidentRecoveryImpl(engine: TramSimulationEngine) {
    const rec = engine.accidentRecovery;
    if (!rec) return;

    // 1. Retirer les véhicules routiers accidentés
    for (const ix of engine.intersections) {
      if (ix.vehicles.some((v) => v.crashed)) {
        ix.vehicles = ix.vehicles.filter((v) => !v.crashed);
      }
    }

    // 2. Retirer proprement les rames IA impliquées (retrait dépôt)
    if (rec.involvedAiIds.length > 0) {
      const idSet = new Set(rec.involvedAiIds);
      engine.aheadTrams = engine.aheadTrams.filter((a) => !(a.damaged && idSet.has(a.id)));
      engine.oppositeTrams = engine.oppositeTrams.filter((o) => !(o.damaged && idSet.has(o.id)));
    }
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

    // 3. Si le joueur a été remorqué au dépôt, remettre une rame saine prête au dépôt / origine
    if (rec.involvingPlayer && rec.removalMode === 'TOW_DEPOT') {
      engine.tram.damaged = false;
      engine.tram.damagedWorldEnd = undefined;
      engine.tram.isEmergencyBrake = false;
      engine.tram.speedMs = 0;
      engine.tram.speedKmh = 0;
      engine.tram.throttleCommand = 0;
      engine.tram.notch = 0;
      engine.tram.passengerCount = 0;
      engine.evacuatedEmptyRun = false;
      engine.playerRoutedToOrlyDepot = false;
      const startSt = engine.stations[0];
      if (startSt) {
        engine.tram.activeCab = 'A';
        engine.tram.s = startSt.s;
        engine.prevTramS = startSt.s;
        engine.tram.lateralX = 0;
        engine.tram.tailLateralX = 0;
        engine.tram.onDepartureTrack = false;
        engine.tram.terminusPhase = 'NONE';
        engine.nextStationIndex = Math.min(1, engine.stations.length - 1);
      }
    } else if (rec.involvingPlayer && rec.removalMode === 'SIDING_CLEAR') {
      engine.tram.damaged = false;
      engine.tram.damagedWorldEnd = undefined;
      engine.tram.isEmergencyBrake = false;
    } else if (rec.involvingPlayer && rec.removalMode === 'HLP_DEPOT') {
      // Laisse le joueur terminer son HLP jusqu'au dépôt avec une rame saine une fois la zone dégagée
      engine.tram.damaged = false;
      engine.tram.damagedWorldEnd = undefined;
      engine.tram.isEmergencyBrake = false;
    }

    // 4. Nettoyer les débris et intervenants liés à la collision
    engine.visibleIncidents = engine.visibleIncidents.filter(
      (v) =>
        v.kind !== 'CRASH_DEBRIS' &&
        !v.id.startsWith('crash-samu-') &&
        !v.id.startsWith('crash-pol-')
    );

    // 5. Rétablir le trafic sur la parcelle ou toute la ligne
    engine.pccRegulation = {
      ...engine.pccRegulation,
      mode:
        engine.pccRegulation.disruptionAnnouncedCount > 0
          ? 'DISRUPTED_ANNOUNCED'
          : 'NORMAL',
      reason: null,
      interruptionRemainingSec: 0,
      interruptionHoldSignalId: null,
      interruptionElements: [],
    };
    engine.clearLocalInterruptionState();
    engine.interruptionResumeSimSec = null;
    if (engine.activeIncident?.startsWith('ACCIDENT') || engine.activeIncident?.startsWith('COLLISION') || engine.activeIncident?.startsWith('TRAFIC INTERROMPU')) {
      engine.activeIncident = null;
    }
    engine.accidentRecovery = null;
    engine.telemetry.incidentsResolved += 1;

    const resumeMsg = `PCC Régulation ${engine.lineId} : Voies dégagées et débris évacués — reprise progressive du trafic !`;
    engine.pccMessage = {
      id: engine.bannerSeq++,
      text: resumeMsg,
      expiresAt: engine.telemetry.simTimeSec + 9,
    };
    engine.pushToast(resumeMsg, 'INFO');
    engine.logPccDecision('RECOVERY', 'Trafic rétabli après accident', resumeMsg);
    engine.triggerAnnouncement(
      'Information voyageurs : les secours ont dégagé les voies. Le trafic reprend progressivement sur l’ensemble de la ligne.',
      'ALERT'
    );
  }

export function updateAccidentRecoveryImpl(engine: TramSimulationEngine, dt: number) {
    const rec = engine.accidentRecovery;
    if (!rec || !rec.active) return;

    if (rec.involvingPlayer) {
      engine.tram.highVisVest = true;
      if (engine.tram.controlMode === 'WALKING') {
        engine.walk.highVisVest = true;
      }

      // Constat extérieur accéléré par la vitesse de simulation quand le conducteur est sorti en gilet
      if (
        !rec.inspectionDone &&
        engine.tram.controlMode === 'WALKING' &&
        !engine.walk.insideTram &&
        Math.abs(engine.walk.s - rec.contactS) <= 65 &&
        (rec.severity !== 'SEVERE' || rec.power750vCut)
      ) {
        const rem = Math.max(0, (rec.constatTimerSec ?? 0) - dt);
        rec.constatTimerSec = rem;
        if (rem <= 0) {
          completeCollisionInspectionImpl(engine);
        }
      }

      // Suivi du débarquement intégral à la prochaine station (COLLISION MOYENNE / LÉGÈRE)
      if (rec.step === 'DRIVE_TO_NEXT_STATION_HLP' && !rec.passengersDisembarkedAtNextStation) {
        const atPlat = engine.findPlatformAtTram();
        if (
          atPlat &&
          engine.tram.speedKmh < 0.8 &&
          engine.isPlayerNoPassengers() &&
          engine.tram.passengerCount === 0 &&
          engine.tram.doorState !== 'OPEN'
        ) {
          rec.passengersDisembarkedAtNextStation = true;
          rec.step = 'CHOOSE_REMOVAL';
          const msg =
            'Débarquement terminé ! Choisissez le retrait de la rame : repli sur tiroir / garage, HLP dépôt SMR ou remorquage rail-route.';
          engine.pushToast(msg, 'INFO');
          engine.logPccDecision('RECOVERY', 'Débarquement post-collision OK', msg);
        }
      }
    }

    if (rec.step === 'TOW_DISPATCH') {
      rec.progressTimerSec = Math.max(0, rec.progressTimerSec - dt);
      if (rec.progressTimerSec <= 0) {
        rec.step = 'DRIVING_TO_DEPOT';
        rec.progressTotalSec = 14;
        rec.progressTimerSec = 14;
        engine.pushToast(
          'Véhicule rail-route attelé et freins isolés — remorquage progressif vers le dépôt SMR en cours…',
          'INFO'
        );
        engine.logPccDecision('RECOVERY', 'Attelage OK · Remorquage SMR', rec.summary);
      }
    } else if (rec.step === 'DRIVING_TO_DEPOT') {
      if (rec.removalMode === 'TOW_DEPOT') {
        rec.progressTimerSec = Math.max(0, rec.progressTimerSec - dt);
        if (rec.progressTimerSec <= 0) {
          engine.completeAccidentClearance();
        }
      } else if (rec.involvingPlayer && (rec.removalMode === 'HLP_DEPOT' || rec.removalMode === 'SIDING_CLEAR')) {
        const distCleared = Math.abs(engine.tram.s - rec.contactS);
        const thresh = rec.removalMode === 'HLP_DEPOT' ? 180 : 75;
        if (distCleared >= thresh || engine.tram.terminusPhase === 'TO_DEPOT') {
          engine.completeAccidentClearance();
        }
      }
    } else if (rec.step === 'CLEARING_DEBRIS') {
      rec.progressTimerSec = Math.max(0, rec.progressTimerSec - dt);
      if (rec.progressTimerSec <= 0) {
        if (rec.involvingPlayer) {
          rec.step = 'DEPOT_ARRIVAL_SUMMARY';
          rec.allowLowSpeedHlp = false;
          engine.tram.speedMs = 0;
          engine.tram.speedKmh = 0;
          engine.tram.throttleCommand = 0;
          engine.tram.notch = 0;
          const destLabel =
            rec.removalMode === 'SIDING_CLEAR'
              ? 'Voie de tiroir / garage atteinte'
              : 'Dépôt SMR atteint';
          rec.targetDestinationLabel = destLabel;
          engine.pushToast(
            `${destLabel} et voie principale libérée ! Ouvrez le récapitulatif final sur le SAEIV.`,
            'INFO'
          );
          engine.logPccDecision('RECOVERY', `${destLabel} · Prêt pour bilan`, rec.summary);
        } else {
          engine.finalizeAccidentRecovery();
        }
      }
    }
  }

export function updateVisibleIncidentsImpl(engine: TramSimulationEngine, dt: number) {
    const tickRate = engine.radioIncidentHoldTimer > 0 && engine.tram.speedKmh >= 1.5 ? 0.25 : 1.0;

    for (let i = engine.visibleIncidents.length - 1; i >= 0; i--) {
      const sc = engine.visibleIncidents[i];

      // Alerte visuelle si un véhicule utilitaire bloque encore le gabarit voie 1 (sans frein forcé)
      if (
        sc.kind === 'BLOCKING_VEHICLE' &&
        engine.tram.activeCab === 'A' &&
        Math.abs(sc.lateralX) < 1.85 &&
        sc.s - engine.tram.s > 0.5 &&
        sc.s - engine.tram.s < 9.5 &&
        engine.tram.speedKmh > 1 &&
        engine.obstacleWarnCooldownSec <= 0
      ) {
        engine.obstacleWarnCooldownSec = 3.0;
        engine.pushToast('Obstacle sur voie : véhicule utilitaire sur gabarit — klaxonnez (H).', 'WARNING');
      }

      if (sc.phase === 'PROBLEM') {
        if (sc.s < engine.tram.s - 65) {
          engine.visibleIncidents.splice(i, 1);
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
        engine.visibleIncidents.splice(i, 1);
      }
    }
  }
