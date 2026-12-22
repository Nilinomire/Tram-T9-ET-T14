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
  recordFaultReset,
  recordHarshBrake,
  recordIncidentHandled,
  recordMissedGong,
  recordOverspeedStep,
  recordPreventiveAnnouncement,
  recordR17Infraction,
  recordStationStopEvaluation,
  updateUnjustifiedDelayPenalty,
} from '../sim/careerScoring';
import { SimulationSnapshot } from '../sim/types';

interface UseCareerTrackerOptions {
  mission: CareerMissionDef | null;
  profile: CareerProfile;
  snapshot: SimulationSnapshot;
  onCompleteEvaluation: (updatedProfile: CareerProfile, evaluation: CareerEvaluationSummary) => void;
  onTargetTerminusReached: () => void;
}

export function useCareerTracker({
  mission,
  profile,
  snapshot,
  onCompleteEvaluation,
  onTargetTerminusReached,
}: UseCareerTrackerOptions) {
  const scoreStateRef = useRef<CareerScoreState>(createCareerScoreState());
  const finalizedRef = useRef(false);
  const lastSimTimeRef = useRef(0);
  const lastR17CountRef = useRef(0);
  const lastEmergencyRef = useRef(false);
  const lastIncidentsResolvedRef = useRef(0);
  const lastCollisionKeyRef = useRef<string | null>(null);
  const lastDoorFixNeededRef = useRef(false);
  const servedStationIdsRef = useRef<Set<string>>(new Set());
  const departedStationIdsRef = useRef<Set<string>>(new Set());
  const approachMaxDecelRef = useRef(0);
  const lastGongTimeRef = useRef(-999);
  const missedGongKeysRef = useRef<Set<string>>(new Set());
  const lastAnnouncementKeyRef = useRef<string | null>(null);
  const [liveScore, setLiveScore] = useState(100);
  const [evaluation, setEvaluation] = useState<CareerEvaluationSummary | null>(null);

  const resetTracker = useCallback(() => {
    scoreStateRef.current = createCareerScoreState();
    finalizedRef.current = false;
    lastSimTimeRef.current = 0;
    lastR17CountRef.current = 0;
    lastEmergencyRef.current = false;
    lastIncidentsResolvedRef.current = 0;
    lastCollisionKeyRef.current = null;
    lastDoorFixNeededRef.current = false;
    servedStationIdsRef.current.clear();
    departedStationIdsRef.current.clear();
    approachMaxDecelRef.current = 0;
    lastGongTimeRef.current = -999;
    missedGongKeysRef.current.clear();
    lastAnnouncementKeyRef.current = null;
    setLiveScore(100);
    setEvaluation(null);
  }, []);

  const notifyGongPressed = useCallback(() => {
    lastGongTimeRef.current = lastSimTimeRef.current;
  }, []);

  const notifyAnnouncement = useCallback((label: string) => {
    if (!mission || finalizedRef.current) return;
    recordPreventiveAnnouncement(scoreStateRef.current, label, lastSimTimeRef.current);
    setLiveScore(computeLiveCareerScore(scoreStateRef.current));
  }, [mission]);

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
  }, [mission, onCompleteEvaluation, profile, snapshot.telemetry.distanceKm, snapshot.telemetry.incidentsResolved]);

  useEffect(() => {
    if (!mission || finalizedRef.current) return;
    if (snapshot.status === 'PAUSED' || snapshot.status === 'BRIEFING') return;

    const st = scoreStateRef.current;
    const simTime = snapshot.telemetry.simTimeSec;
    const dt = Math.max(0, Math.min(2.0, simTime - lastSimTimeRef.current));
    lastSimTimeRef.current = simTime;

    // 1. Infractions R17 / Carré rouge
    if (snapshot.telemetry.r17Infractions > lastR17CountRef.current) {
      const diff = snapshot.telemetry.r17Infractions - lastR17CountRef.current;
      for (let i = 0; i < diff; i++) {
        recordR17Infraction(st, simTime, snapshot.nextIntersection?.name);
      }
      lastR17CountRef.current = snapshot.telemetry.r17Infractions;
    }

    // 2. Excès de vitesse (> +3 km/h)
    const excess = snapshot.tram.speedKmh - snapshot.currentSpeedLimitKmh;
    if (excess > 3 && dt > 0 && snapshot.tram.controlMode === 'DRIVING') {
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

    // Suivi décélération à l'approche d'une station pour détecter arrêt doux dégressif
    if (snapshot.tram.speedMs > 0.2) {
      approachMaxDecelRef.current = Math.max(
        approachMaxDecelRef.current,
        Math.max(0, -snapshot.tram.accelMs2)
      );
    }

    // 5. Évaluation des arrêts et départs en station
    for (const station of snapshot.stations) {
      if (station.served && !servedStationIdsRef.current.has(station.id)) {
        servedStationIdsRef.current.add(station.id);
        const wasSmooth = approachMaxDecelRef.current > 0.25 && approachMaxDecelRef.current <= 1.25;
        recordStationStopEvaluation(st, station.name, station.stopErrorM, wasSmooth, simTime);
        approachMaxDecelRef.current = 0;

        // Fin automatique du service si terminus cible atteint et desservi
        if (station.id === mission.targetTerminusStationId && station.order > 1) {
          onTargetTerminusReached();
          finishNow();
          return;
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

    // 6. Retard non justifié (ignoré si incident/retenue/perturbation PCC)
    const justifiedByPcc =
      Boolean(snapshot.lineDisruption?.active) ||
      Boolean(snapshot.activeRadioIncident) ||
      snapshot.pccRegulation.holdUntilNotice ||
      snapshot.radioHoldRemainingSec > 0;
    updateUnjustifiedDelayPenalty(st, snapshot.delaySeconds, justifiedByPcc, simTime);

    // 7. Oubli du gong lors du passage à proximité d'un passage piéton / PN en alerte ou traversée HLP
    if (
      snapshot.nextIntersection &&
      snapshot.nextIntersection.distanceM >= 0 &&
      snapshot.nextIntersection.distanceM < 18 &&
      snapshot.tram.speedKmh > 12 &&
      (snapshot.nextIntersection.isLevelCrossing || /R25|piéton/i.test(snapshot.nextIntersection.name))
    ) {
      const gongKey = `gong-${snapshot.nextIntersection.name}`;
      if (!missedGongKeysRef.current.has(gongKey)) {
        missedGongKeysRef.current.add(gongKey);
        if (simTime - lastGongTimeRef.current > 12) {
          recordMissedGong(st, snapshot.nextIntersection.name, simTime);
        }
      }
    }

    // 8. Procédures : incidents résolus & réarmement défaut porte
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

    // 9. Annonces sonores préventives détectées via bannière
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
  }, [finishNow, mission, onTargetTerminusReached, snapshot]);

  return {
    liveScore,
    evaluation,
    resetTracker,
    notifyGongPressed,
    notifyAnnouncement,
    finishNow,
  };
}
