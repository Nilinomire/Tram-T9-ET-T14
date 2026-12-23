import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CAREER_MISSIONS,
  CareerMissionDef,
  CareerProfile,
} from '../sim/careerData';
import {
  CareerEvaluationSummary,
  CareerScoreState,
  computeLiveCareerScore,
  createCareerScoreState,
  finalizeCareerEvaluation,
  recordCollision,
  recordEarlyDeparture,
  recordEcoDrivingStep,
  recordFaultReset,
  recordHarshBrake,
  recordIncidentHandled,
  recordOverspeedStep,
  recordPreventiveAnnouncement,
  recordR17Infraction,
  recordSkippedStation,
  recordStationStopEvaluation,
  updateUnjustifiedDelayPenalty,
} from '../sim/careerScoring';
import { isNoPassengersServiceMode } from '../sim/collisionProcedure';
import { SimulationSnapshot } from '../sim/types';

export interface DepotChecklistState {
  pantograph: boolean;
  brakeTest: boolean;
  gong: boolean;
  saeiv: boolean;
}

const INITIAL_DEPOT_CHECKLIST: DepotChecklistState = {
  pantograph: false,
  brakeTest: false,
  gong: false,
  saeiv: false,
};

interface UseCareerTrackerOptions {
  mission: CareerMissionDef | null;
  profile: CareerProfile;
  snapshot: SimulationSnapshot;
  onCompleteEvaluation: (updatedProfile: CareerProfile, evaluation: CareerEvaluationSummary) => void;
  onTargetTerminusReached: () => void;
}

function rollInstructorActive(mission: CareerMissionDef | null): boolean {
  if (!mission || mission.isRecycling) return false;
  return Math.random() < 0.2;
}

export function useCareerTracker({
  mission,
  profile,
  snapshot,
  onCompleteEvaluation,
  onTargetTerminusReached,
}: UseCareerTrackerOptions) {
  const [instructorActive, setInstructorActive] = useState<boolean>(() =>
    rollInstructorActive(mission)
  );
  const scoreStateRef = useRef<CareerScoreState>(createCareerScoreState(instructorActive));
  const finalizedRef = useRef(false);
  const lastSimTimeRef = useRef(0);
  const lastR17CountRef = useRef(0);
  const lastEmergencyRef = useRef(false);
  const lastIncidentsResolvedRef = useRef(0);
  const lastCollisionKeyRef = useRef<string | null>(null);
  const lastDoorFixNeededRef = useRef(false);
  const lastRegenKwhRef = useRef(0);
  const servedStationIdsRef = useRef<Set<string>>(new Set());
  const departedStationIdsRef = useRef<Set<string>>(new Set());
  const approachedStationIdsRef = useRef<Set<string>>(new Set());
  const skippedStationIdsRef = useRef<Set<string>>(new Set());
  const startStationIdRef = useRef<string | null>(null);
  const approachMaxDecelRef = useRef(0);
  const coastedBeforeStopRef = useRef(false);
  const lastAnnouncementKeyRef = useRef<string | null>(null);
  const [liveScore, setLiveScore] = useState(100);
  const [evaluation, setEvaluation] = useState<CareerEvaluationSummary | null>(null);
  const [depotChecklist, setDepotChecklist] = useState<DepotChecklistState>(
    INITIAL_DEPOT_CHECKLIST
  );

  const isDepotMission = Boolean(mission?.startType === 'DEPOT' || mission?.startsFromDepot);
  const isReliefMission = Boolean(mission?.startType === 'RELIEF');
  const depotChecklistComplete =
    !isDepotMission ||
    (depotChecklist.pantograph &&
      depotChecklist.brakeTest &&
      depotChecklist.gong &&
      depotChecklist.saeiv);

  const resetTracker = useCallback(
    (nextMission?: CareerMissionDef | null) => {
      const target = nextMission !== undefined ? nextMission : mission;
      const hasInstructor = rollInstructorActive(target);
      setInstructorActive(hasInstructor);
      scoreStateRef.current = createCareerScoreState(hasInstructor);
      finalizedRef.current = false;
      lastSimTimeRef.current = 0;
      lastR17CountRef.current = 0;
      lastEmergencyRef.current = false;
      lastIncidentsResolvedRef.current = 0;
      lastCollisionKeyRef.current = null;
      lastDoorFixNeededRef.current = false;
      lastRegenKwhRef.current = 0;
      servedStationIdsRef.current.clear();
      departedStationIdsRef.current.clear();
      approachedStationIdsRef.current.clear();
      skippedStationIdsRef.current.clear();
      startStationIdRef.current = null;
      approachMaxDecelRef.current = 0;
      coastedBeforeStopRef.current = false;
      lastAnnouncementKeyRef.current = null;
      setDepotChecklist(INITIAL_DEPOT_CHECKLIST);
      setLiveScore(100);
      setEvaluation(null);
    },
    [mission]
  );

  const markDepotCheckItem = useCallback((key: keyof DepotChecklistState) => {
    setDepotChecklist((prev) => (prev[key] ? prev : { ...prev, [key]: true }));
  }, []);

  const notifyGongPressed = useCallback(() => {
    if (isDepotMission) {
      markDepotCheckItem('gong');
    }
  }, [isDepotMission, markDepotCheckItem]);

  const notifySaeivChecked = useCallback(() => {
    if (isDepotMission) {
      markDepotCheckItem('saeiv');
    }
  }, [isDepotMission, markDepotCheckItem]);

  const notifyAnnouncement = useCallback(
    (label: string) => {
      if (!mission || finalizedRef.current) return;
      recordPreventiveAnnouncement(scoreStateRef.current, label, lastSimTimeRef.current);
      setLiveScore(computeLiveCareerScore(scoreStateRef.current));
    },
    [mission]
  );

  const finishNow = useCallback(() => {
    if (!mission || finalizedRef.current) return;
    finalizedRef.current = true;
    const { updatedProfile, evaluation: evalSummary } = finalizeCareerEvaluation(
      profile,
      mission,
      scoreStateRef.current,
      snapshot.telemetry.distanceKm,
      snapshot.telemetry.incidentsResolved,
      CAREER_MISSIONS
    );
    setEvaluation(evalSummary);
    setLiveScore(evalSummary.totalScore);
    onCompleteEvaluation(updatedProfile, evalSummary);
  }, [
    mission,
    onCompleteEvaluation,
    profile,
    snapshot.telemetry.distanceKm,
    snapshot.telemetry.incidentsResolved,
  ]);

  useEffect(() => {
    if (!mission || finalizedRef.current) return;
    if (snapshot.status === 'PAUSED' || snapshot.status === 'BRIEFING') return;

    const st = scoreStateRef.current;
    const simTime = snapshot.telemetry.simTimeSec;
    const dt = Math.max(0, Math.min(2.0, simTime - lastSimTimeRef.current));
    lastSimTimeRef.current = simTime;

    // Auto-validation check-list dépôt par actions réelles
    if (isDepotMission) {
      if (snapshot.tram.powered && !depotChecklist.pantograph) {
        markDepotCheckItem('pantograph');
      }
      if (
        (snapshot.tram.notch < 0 ||
          snapshot.tram.throttleCommand < -0.15 ||
          snapshot.tram.isEmergencyBrake) &&
        !depotChecklist.brakeTest
      ) {
        markDepotCheckItem('brakeTest');
      }
    }

    // Mémoriser la station de départ pour ne jamais compter la gare initiale comme sautée
    if (startStationIdRef.current === null && snapshot.stations.length > 0) {
      const nearest = snapshot.stations.reduce((best, s) =>
        Math.abs(s.s - snapshot.tram.s) < Math.abs(best.s - snapshot.tram.s) ? s : best
      );
      startStationIdRef.current = nearest.id;
    }

    // 1. Infractions R17 / Carré rouge
    if (snapshot.telemetry.r17Infractions > lastR17CountRef.current) {
      const diff = snapshot.telemetry.r17Infractions - lastR17CountRef.current;
      for (let i = 0; i < diff; i++) {
        recordR17Infraction(st, simTime, snapshot.nextIntersection?.name);
      }
      lastR17CountRef.current = snapshot.telemetry.r17Infractions;
    }

    // 2. Excès de vitesse (tolérance +3 km/h, ou +1 km/h avec Instructeur)
    const excess = snapshot.tram.speedKmh - snapshot.currentSpeedLimitKmh;
    const speedTol = st.instructorActive ? 1 : 3;
    if (excess > speedTol && dt > 0 && snapshot.tram.controlMode === 'DRIVING') {
      recordOverspeedStep(st, excess, dt, simTime);
    }

    // 3. Collision
    const rec = snapshot.accidentRecovery;
    if (rec?.active && rec.involvingPlayer && rec.severity) {
      const key = `${rec.severity}-${Math.round(rec.contactS)}`;
      if (lastCollisionKeyRef.current !== key) {
        lastCollisionKeyRef.current = key;
        recordCollision(st, rec.severity, simTime);
      }
    }

    // 4. Freinage brusque / FU injustifié
    if (snapshot.tram.isEmergencyBrake && !lastEmergencyRef.current) {
      const reason = snapshot.tram.emergencyReason ?? 'Freinage d’urgence';
      if (!/accident|collision/i.test(reason)) {
        recordHarshBrake(st, reason, simTime);
      }
    }
    lastEmergencyRef.current = snapshot.tram.isEmergencyBrake;

    // 4b. Éco-conduite (énergie kWh consommée vs régénérée + marche sur l'erre)
    const curRegen = snapshot.tram.regenEnergyKwh ?? 0;
    const regenDelta = Math.max(0, curRegen - lastRegenKwhRef.current);
    lastRegenKwhRef.current = Math.max(lastRegenKwhRef.current, curRegen);
    if (dt > 0 && snapshot.tram.controlMode === 'DRIVING') {
      recordEcoDrivingStep(
        st,
        snapshot.tram.tractionForceKn,
        snapshot.tram.speedMs,
        snapshot.tram.throttleCommand,
        Boolean(snapshot.tram.coasting),
        regenDelta,
        dt
      );
      if (
        snapshot.tram.speedMs > 2.5 &&
        (snapshot.tram.coasting || Math.abs(snapshot.tram.throttleCommand) < 0.08)
      ) {
        coastedBeforeStopRef.current = true;
      }
    }

    // Suivi décélération à l'approche d'une station pour détecter arrêt doux dégressif
    if (snapshot.tram.speedMs > 0.2) {
      approachMaxDecelRef.current = Math.max(
        approachMaxDecelRef.current,
        Math.max(0, -snapshot.tram.accelMs2)
      );
    }

    // 5. Évaluation des arrêts, départs et sauts d'arrêt
    const isCommercialService = !isNoPassengersServiceMode(snapshot.tram.serviceMode);
    for (const station of snapshot.stations) {
      if (station.served && !servedStationIdsRef.current.has(station.id)) {
        servedStationIdsRef.current.add(station.id);
        const wasSmooth = approachMaxDecelRef.current > 0.25 && approachMaxDecelRef.current <= 1.25;
        recordStationStopEvaluation(
          st,
          station.name,
          station.stopErrorM,
          wasSmooth,
          simTime,
          coastedBeforeStopRef.current
        );
        approachMaxDecelRef.current = 0;
        coastedBeforeStopRef.current = false;

        // Fin automatique du service si terminus cible atteint et desservi
        if (station.id === mission.targetTerminusStationId && station.order > 1) {
          onTargetTerminusReached();
          finishNow();
          return;
        }
      }

      // Détection symétrique du saut d'arrêt (entré en zone puis ressorti > 65m sans desservir)
      if (
        isCommercialService &&
        station.id !== startStationIdRef.current &&
        station.id !== mission.targetTerminusStationId &&
        !station.served &&
        !servedStationIdsRef.current.has(station.id) &&
        !skippedStationIdsRef.current.has(station.id)
      ) {
        const dist = Math.abs(snapshot.tram.s - station.s);
        if (dist <= 22) {
          approachedStationIdsRef.current.add(station.id);
        } else if (dist > 65 && approachedStationIdsRef.current.has(station.id)) {
          skippedStationIdsRef.current.add(station.id);
          recordSkippedStation(st, station.name, simTime);
        }
      }

      if (
        station.actualDepartureSec !== null &&
        !departedStationIdsRef.current.has(station.id)
      ) {
        departedStationIdsRef.current.add(station.id);
        const earlySec = station.scheduledDepartureSec - station.actualDepartureSec;
        if (earlySec > 10) {
          recordEarlyDeparture(st, station.name, earlySec, simTime);
        }
      }
    }

    // 6. Retard non justifié (> 2 min, ignoré si incident/retenue/perturbation PCC)
    const justifiedByPcc =
      Boolean(snapshot.lineDisruption?.active) ||
      Boolean(snapshot.activeRadioIncident) ||
      snapshot.pccRegulation.holdUntilNotice ||
      snapshot.radioHoldRemainingSec > 0;
    updateUnjustifiedDelayPenalty(st, snapshot.delaySeconds, justifiedByPcc, simTime);

    // 7. Procédures : incidents résolus & réarmement défaut porte
    if (snapshot.telemetry.incidentsResolved > lastIncidentsResolvedRef.current) {
      const diff = snapshot.telemetry.incidentsResolved - lastIncidentsResolvedRef.current;
      for (let i = 0; i < diff; i++) {
        recordIncidentHandled(st, 'Gestion incident PCC / radio', simTime);
      }
      lastIncidentsResolvedRef.current = snapshot.telemetry.incidentsResolved;
    }

    if (lastDoorFixNeededRef.current && !snapshot.tram.doorManualFixNeeded) {
      recordFaultReset(st, 'Dégagement / isolation porte', simTime);
    }
    lastDoorFixNeededRef.current = snapshot.tram.doorManualFixNeeded;

    // 8. Annonces sonores préventives détectées via bannière
    if (snapshot.announcement) {
      const aKey = `${snapshot.announcement.id}`;
      if (lastAnnouncementKeyRef.current !== aKey) {
        lastAnnouncementKeyRef.current = aKey;
        const txt = snapshot.announcement.text.toLowerCase();
        if (txt.includes('fermeture') && txt.includes('porte')) {
          recordPreventiveAnnouncement(st, 'Annonce préventive fermeture portes', simTime);
        } else if (txt.includes('incident') || txt.includes('terminus')) {
          recordPreventiveAnnouncement(st, 'Annonce d’information voyageurs', simTime);
        }
      }
    }

    setLiveScore(computeLiveCareerScore(st));

    // Fin automatique si le moteur passe à FINISHED (ex. fin de ligne ou accident grave)
    if (snapshot.status === 'FINISHED') {
      finishNow();
    }
  }, [
    depotChecklist.brakeTest,
    depotChecklist.pantograph,
    finishNow,
    isDepotMission,
    markDepotCheckItem,
    mission,
    onTargetTerminusReached,
    snapshot,
  ]);

  return {
    liveScore,
    evaluation,
    instructorActive,
    isDepotMission,
    isReliefMission,
    depotChecklist,
    depotChecklistComplete,
    markDepotCheckItem,
    resetTracker,
    notifyGongPressed,
    notifySaeivChecked,
    notifyAnnouncement,
    finishNow,
  };
}
