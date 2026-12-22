import {
  CareerGrade,
  CareerMissionDef,
  CareerProfile,
  CareerRankDef,
  CareerServiceRecord,
  MAX_SAFETY_POINTS,
  RECYCLING_PASS_SCORE,
  RECYCLING_RESTORE_POINTS,
  getNextRankForXp,
  getRankForXp,
} from './careerData';
import type { CollisionSeverity } from './collisionProcedure';
import type { LineId } from './types';

export type CareerCriterion = 'SECURITY' | 'COMFORT' | 'PRECISION' | 'PROCEDURES';

export interface CareerScoreEvent {
  id: number;
  criterion: CareerCriterion;
  label: string;
  scoreDelta: number;
  xpDelta: number;
  safetyDelta: number;
  simTimeSec: number;
}

export interface CareerScoreState {
  securityDelta: number;
  comfortDelta: number;
  precisionDelta: number;
  proceduresDelta: number;
  bonusXp: number;
  safetyPenalty: number;
  overspeedAccumSec: number;
  r17Infractions: number;
  collisions: number;
  missedGongs: number;
  harshBrakes: number;
  smoothStops: number;
  exactStops: number;
  offPlatformStops: number;
  earlyDepartures: number;
  unjustifiedDelayMinCharged: number;
  announcementsDone: number;
  incidentsHandled: number;
  faultResetsDone: number;
  events: CareerScoreEvent[];
  nextEventId: number;
}

export interface CareerEvaluationSummary {
  missionId: string;
  missionCode: string;
  missionTitle: string;
  lineId: LineId;
  totalScore: number; // 0..100
  grade: CareerGrade;
  passed: boolean;
  isRecycling: boolean;
  recyclingPassed: boolean;
  breakdown: {
    security: number;
    comfort: number;
    precision: number;
    procedures: number;
  };
  events: CareerScoreEvent[];
  xpEarned: number;
  previousXp: number;
  newXp: number;
  previousRank: CareerRankDef;
  newRank: CareerRankDef;
  rankedUp: boolean;
  previousSafetyPoints: number;
  newSafetyPoints: number;
  safetyDelta: number;
  recyclageTriggered: boolean;
  unlockedLine: LineId | null;
  newlyUnlockedMissions: string[];
  distanceKm: number;
  incidentsResolved: number;
}

export function createCareerScoreState(): CareerScoreState {
  return {
    securityDelta: 0,
    comfortDelta: 0,
    precisionDelta: 0,
    proceduresDelta: 0,
    bonusXp: 0,
    safetyPenalty: 0,
    overspeedAccumSec: 0,
    r17Infractions: 0,
    collisions: 0,
    missedGongs: 0,
    harshBrakes: 0,
    smoothStops: 0,
    exactStops: 0,
    offPlatformStops: 0,
    earlyDepartures: 0,
    unjustifiedDelayMinCharged: 0,
    announcementsDone: 0,
    incidentsHandled: 0,
    faultResetsDone: 0,
    events: [],
    nextEventId: 1,
  };
}

function pushEvent(
  state: CareerScoreState,
  criterion: CareerCriterion,
  label: string,
  scoreDelta: number,
  xpDelta: number,
  safetyDelta: number,
  simTimeSec: number
): void {
  if (criterion === 'SECURITY') state.securityDelta += scoreDelta;
  else if (criterion === 'COMFORT') state.comfortDelta += scoreDelta;
  else if (criterion === 'PRECISION') state.precisionDelta += scoreDelta;
  else state.proceduresDelta += scoreDelta;

  state.bonusXp += xpDelta;
  if (safetyDelta < 0) state.safetyPenalty += Math.abs(safetyDelta);

  state.events.push({
    id: state.nextEventId++,
    criterion,
    label,
    scoreDelta,
    xpDelta,
    safetyDelta,
    simTimeSec,
  });
}

export function recordR17Infraction(
  state: CareerScoreState,
  simTimeSec: number,
  signalName?: string
): void {
  state.r17Infractions += 1;
  pushEvent(
    state,
    'SECURITY',
    `Franchissement feu R17 / Carré rouge${signalName ? ` (${signalName})` : ''}`,
    -50,
    0,
    -4,
    simTimeSec
  );
}

export function recordOverspeedStep(
  state: CareerScoreState,
  excessKmh: number,
  dtSec: number,
  simTimeSec: number
): void {
  if (excessKmh <= 3 || dtSec <= 0) return;
  const prevWholeSec = Math.floor(state.overspeedAccumSec);
  state.overspeedAccumSec += dtSec;
  const nextWholeSec = Math.floor(state.overspeedAccumSec);
  const deltaWholeSec = nextWholeSec - prevWholeSec;
  if (deltaWholeSec > 0) {
    const pts = -2 * deltaWholeSec;
    pushEvent(
      state,
      'SECURITY',
      `Excès de vitesse (+${Math.round(excessKmh)} km/h · ${deltaWholeSec}s)`,
      pts,
      0,
      0,
      simTimeSec
    );
  }
}

export function recordMissedGong(
  state: CareerScoreState,
  contextLabel: string,
  simTimeSec: number
): void {
  state.missedGongs += 1;
  pushEvent(
    state,
    'SECURITY',
    `Oubli du gong (${contextLabel})`,
    -3,
    0,
    0,
    simTimeSec
  );
}

export function recordCollision(
  state: CareerScoreState,
  severity: CollisionSeverity,
  simTimeSec: number
): void {
  state.collisions += 1;
  const penalty = severity === 'SEVERE' ? -100 : severity === 'MODERATE' ? -70 : -40;
  const safetyHit = severity === 'SEVERE' ? -6 : severity === 'MODERATE' ? -4 : -2;
  const label =
    severity === 'SEVERE'
      ? 'Collision forte'
      : severity === 'MODERATE'
        ? 'Collision moyenne'
        : 'Collision légère';
  pushEvent(state, 'SECURITY', label, penalty, 0, safetyHit, simTimeSec);
}

export function recordHarshBrake(
  state: CareerScoreState,
  reason: string,
  simTimeSec: number
): void {
  state.harshBrakes += 1;
  pushEvent(state, 'COMFORT', `Freinage brusque / FU (${reason})`, -5, 0, 0, simTimeSec);
}

export function recordStationStopEvaluation(
  state: CareerScoreState,
  stationName: string,
  stopErrorM: number | null,
  wasSmoothStop: boolean,
  simTimeSec: number
): void {
  if (wasSmoothStop) {
    state.smoothStops += 1;
    pushEvent(
      state,
      'COMFORT',
      `Arrêt doux dégressif (${stationName})`,
      1,
      5,
      0,
      simTimeSec
    );
  }
  if (stopErrorM !== null) {
    const absErr = Math.abs(stopErrorM);
    if (absErr <= 0.5) {
      state.exactStops += 1;
      pushEvent(
        state,
        'PRECISION',
        `Arrêt précis à ±50 cm (${stationName})`,
        3,
        12,
        0,
        simTimeSec
      );
    } else if (absErr > 6.0) {
      state.offPlatformStops += 1;
      pushEvent(
        state,
        'PRECISION',
        `Arrêt hors quai (${stationName} · ${absErr.toFixed(1)} m)`,
        -8,
        0,
        0,
        simTimeSec
      );
    }
  }
}

export function recordEarlyDeparture(
  state: CareerScoreState,
  stationName: string,
  secondsEarly: number,
  simTimeSec: number
): void {
  state.earlyDepartures += 1;
  pushEvent(
    state,
    'PRECISION',
    `Départ en avance (${stationName} · -${Math.round(secondsEarly)}s)`,
    -10,
    0,
    0,
    simTimeSec
  );
}

export function updateUnjustifiedDelayPenalty(
  state: CareerScoreState,
  delaySeconds: number,
  justifiedByPcc: boolean,
  simTimeSec: number
): void {
  if (justifiedByPcc || delaySeconds < 60) return;
  const wholeLateMin = Math.floor(delaySeconds / 60);
  if (wholeLateMin > state.unjustifiedDelayMinCharged) {
    const newlyCharged = wholeLateMin - state.unjustifiedDelayMinCharged;
    state.unjustifiedDelayMinCharged = wholeLateMin;
    pushEvent(
      state,
      'PRECISION',
      `Retard non justifié (${wholeLateMin} min)`,
      -2 * newlyCharged,
      0,
      0,
      simTimeSec
    );
  }
}

export function recordPreventiveAnnouncement(
  state: CareerScoreState,
  label: string,
  simTimeSec: number
): void {
  state.announcementsDone += 1;
  pushEvent(state, 'PROCEDURES', label, 2, 15, 0, simTimeSec);
}

export function recordIncidentHandled(
  state: CareerScoreState,
  label: string,
  simTimeSec: number
): void {
  state.incidentsHandled += 1;
  pushEvent(state, 'PROCEDURES', `Procédure incident : ${label}`, 5, 30, 0, simTimeSec);
}

export function recordFaultReset(
  state: CareerScoreState,
  label: string,
  simTimeSec: number
): void {
  state.faultResetsDone += 1;
  pushEvent(state, 'PROCEDURES', `Réarmement / dépannage (${label})`, 3, 20, 0, simTimeSec);
}

export function computeLiveCareerScore(state: CareerScoreState): number {
  const raw =
    100 +
    state.securityDelta +
    state.comfortDelta +
    state.precisionDelta +
    state.proceduresDelta;
  return Math.max(0, Math.min(100, Math.round(raw)));
}

export function getGradeForScore(score: number): CareerGrade {
  if (score >= 90) return 'S';
  if (score >= 78) return 'A';
  if (score >= 62) return 'B';
  return 'C';
}

export function finalizeCareerEvaluation(
  profile: CareerProfile,
  mission: CareerMissionDef,
  scoreState: CareerScoreState,
  distanceKm: number,
  incidentsResolved: number,
  allMissions: CareerMissionDef[]
): { updatedProfile: CareerProfile; evaluation: CareerEvaluationSummary } {
  const totalScore = computeLiveCareerScore(scoreState);
  const grade = getGradeForScore(totalScore);
  const isRecycling = Boolean(mission.isRecycling);
  const recyclingPassed =
    isRecycling &&
    totalScore >= RECYCLING_PASS_SCORE &&
    scoreState.r17Infractions === 0 &&
    scoreState.collisions === 0;
  const passed = isRecycling ? recyclingPassed : totalScore >= 60 && scoreState.collisions === 0;

  const previousXp = profile.xp;
  const previousRank = getRankForXp(previousXp);
  const previousSafetyPoints = profile.safetyPoints;

  let xpEarned = 0;
  if (isRecycling) {
    xpEarned = recyclingPassed ? mission.xpReward : 25;
  } else if (passed) {
    const scoreFactor = 0.65 + (totalScore / 100) * 0.65;
    xpEarned = Math.round(mission.xpReward * scoreFactor + scoreState.bonusXp);
  } else {
    xpEarned = Math.round(mission.xpReward * 0.25 + scoreState.bonusXp * 0.5);
  }

  let newSafetyPoints: number;
  let safetyDelta: number;
  if (isRecycling) {
    if (recyclingPassed) {
      newSafetyPoints = Math.min(MAX_SAFETY_POINTS, Math.max(RECYCLING_RESTORE_POINTS, previousSafetyPoints + RECYCLING_RESTORE_POINTS));
      safetyDelta = newSafetyPoints - previousSafetyPoints;
    } else {
      newSafetyPoints = 0;
      safetyDelta = 0;
    }
  } else {
    // Récupération douce de +1 pt en cas de service irréprochable (S ou A sans faute sécurité)
    const cleanBonus = passed && scoreState.safetyPenalty === 0 && totalScore >= 82 ? 1 : 0;
    safetyDelta = -scoreState.safetyPenalty + cleanBonus;
    newSafetyPoints = Math.max(0, Math.min(MAX_SAFETY_POINTS, previousSafetyPoints + safetyDelta));
    safetyDelta = newSafetyPoints - previousSafetyPoints;
  }

  const newXp = previousXp + xpEarned;
  const newRank = getRankForXp(newXp);
  const rankedUp = newRank.level > previousRank.level;
  const recyclageTriggered = !isRecycling && newSafetyPoints <= 0;

  const completedSet = new Set(profile.completedMissionIds);
  const prevUnlockedMissionIds = new Set(
    allMissions
      .filter((m) => m.requiredMissionIds.every((id) => completedSet.has(id)))
      .map((m) => m.id)
  );
  if (!isRecycling && passed) {
    completedSet.add(mission.id);
  }

  const unlockedLines = new Set<LineId>(profile.unlockedLines);
  let unlockedLine: LineId | null = null;
  if (!isRecycling && passed && mission.unlocksLine && !unlockedLines.has(mission.unlocksLine)) {
    unlockedLines.add(mission.unlocksLine);
    unlockedLine = mission.unlocksLine;
  }
  if (newRank.level >= 3 && !unlockedLines.has('T14')) {
    unlockedLines.add('T14');
    unlockedLine = 'T14';
  }

  const newlyUnlockedMissions = allMissions
    .filter(
      (m) =>
        !prevUnlockedMissionIds.has(m.id) &&
        m.requiredMissionIds.every((id) => completedSet.has(id))
    )
    .map((m) => `${m.code} · ${m.title}`);

  const bestScores = { ...profile.bestScores };
  const bestGrades = { ...profile.bestGrades };
  if (!isRecycling) {
    if ((bestScores[mission.id] ?? -1) < totalScore) {
      bestScores[mission.id] = totalScore;
      bestGrades[mission.id] = grade;
    }
  }

  const record: CareerServiceRecord = {
    id: `${mission.id}-${Date.now()}`,
    missionId: mission.id,
    missionCode: mission.code,
    missionTitle: mission.title,
    lineId: mission.lineId,
    completedAtIso: new Date().toISOString(),
    score: totalScore,
    grade,
    xpEarned,
    safetyDelta,
    passed,
    isRecycling,
    r17Infractions: scoreState.r17Infractions,
    collisions: scoreState.collisions,
  };

  const updatedProfile: CareerProfile = {
    ...profile,
    xp: newXp,
    safetyPoints: newSafetyPoints,
    recyclageRequired: isRecycling ? !recyclingPassed : newSafetyPoints <= 0,
    completedMissionIds: Array.from(completedSet),
    bestScores,
    bestGrades,
    totalServices: profile.totalServices + 1,
    totalDistanceKm: Number((profile.totalDistanceKm + Math.max(0, distanceKm)).toFixed(2)),
    totalIncidentsResolved: profile.totalIncidentsResolved + Math.max(0, incidentsResolved),
    unlockedLines: Array.from(unlockedLines),
    history: [record, ...profile.history].slice(0, 15),
  };

  const evaluation: CareerEvaluationSummary = {
    missionId: mission.id,
    missionCode: mission.code,
    missionTitle: mission.title,
    lineId: mission.lineId,
    totalScore,
    grade,
    passed,
    isRecycling,
    recyclingPassed,
    breakdown: {
      security: scoreState.securityDelta,
      comfort: scoreState.comfortDelta,
      precision: scoreState.precisionDelta,
      procedures: scoreState.proceduresDelta,
    },
    events: [...scoreState.events],
    xpEarned,
    previousXp,
    newXp,
    previousRank,
    newRank,
    rankedUp,
    previousSafetyPoints,
    newSafetyPoints,
    safetyDelta,
    recyclageTriggered,
    unlockedLine,
    newlyUnlockedMissions,
    distanceKm,
    incidentsResolved,
  };

  return { updatedProfile, evaluation };
}

export function getXpProgressInfo(xp: number): {
  currentRank: CareerRankDef;
  nextRank: CareerRankDef | null;
  progressPct: number;
  xpToNext: number;
} {
  const currentRank = getRankForXp(xp);
  const nextRank = getNextRankForXp(xp);
  if (!nextRank) {
    return { currentRank, nextRank: null, progressPct: 100, xpToNext: 0 };
  }
  const span = Math.max(1, nextRank.minXp - currentRank.minXp);
  const done = Math.max(0, xp - currentRank.minXp);
  return {
    currentRank,
    nextRank,
    progressPct: Math.min(100, Math.round((done / span) * 100)),
    xpToNext: Math.max(0, nextRank.minXp - xp),
  };
}
