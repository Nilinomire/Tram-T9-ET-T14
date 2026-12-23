import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CAREER_MISSIONS,
  RECYCLING_MISSION,
  createDefaultCareerProfile,
  isMissionUnlocked,
} from './careerData';
import {
  computeEcoDrivingSummary,
  computeLiveCareerScore,
  createCareerScoreState,
  finalizeCareerEvaluation,
  recordCollision,
  recordEarlyDeparture,
  recordEcoDrivingStep,
  recordFaultReset,
  recordHarshBrake,
  recordIncidentHandled,
  recordMissedGong,
  recordOverspeedStep,
  recordPreventiveAnnouncement,
  recordR17Infraction,
  recordSkippedStation,
  recordStationStopEvaluation,
  updateUnjustifiedDelayPenalty,
} from './careerScoring';

test('scoring starts at 100, keeps gong neutral, penalizes skipped stations and delays > 2 min', () => {
  const s = createCareerScoreState(false);
  assert.equal(computeLiveCareerScore(s), 100);

  // Security penalties
  recordR17Infraction(s, 10, 'R17 Cho');
  assert.equal(s.securityDelta, -50);
  assert.equal(s.safetyPenalty, 4);

  recordOverspeedStep(s, 8, 2.2, 12);
  assert.equal(s.securityDelta, -54);

  // Gong must NOT add or remove points
  recordMissedGong(s, 'R25', 15);
  assert.equal(s.securityDelta, -54);
  assert.equal(s.bonusXp, 0);

  // Comfort
  recordHarshBrake(s, 'FU', 20);
  recordStationStopEvaluation(s, 'Vitry', 0.35, true, 30, true);
  assert.equal(s.comfortDelta, -4); // -5 + 1

  // Precision & Punctuality
  assert.equal(s.precisionDelta, 3); // ±50cm
  recordStationStopEvaluation(s, 'Rouget', 8.2, false, 60);
  assert.equal(s.precisionDelta, -5); // +3 - 8
  recordEarlyDeparture(s, 'Rouget', 15, 70);
  assert.equal(s.precisionDelta, -15);
  // Saut d'arrêt
  recordSkippedStation(s, 'Carle - Darthé', 75);
  assert.equal(s.precisionDelta, -27); // -15 - 12
  // Retard ≤ 2 min : 0 pénalité
  updateUnjustifiedDelayPenalty(s, 120, false, 80);
  assert.equal(s.precisionDelta, -27);
  // Retard > 2 min justifié : 0 pénalité
  updateUnjustifiedDelayPenalty(s, 185, true, 90);
  assert.equal(s.precisionDelta, -27);
  // Retard 2m05 non justifié : -2 pt
  updateUnjustifiedDelayPenalty(s, 125, false, 95);
  assert.equal(s.precisionDelta, -29);
  // Retard 3m05 non justifié : -2 pt supplémentaire (-4 total)
  updateUnjustifiedDelayPenalty(s, 185, false, 100);
  assert.equal(s.precisionDelta, -31);

  // Procedures
  recordPreventiveAnnouncement(s, 'Fermeture portes', 100);
  recordIncidentHandled(s, 'Bagage suspect', 110);
  recordFaultReset(s, 'Disjoncteur', 120);
  assert.equal(s.proceduresDelta, 10); // +2 +5 +3
  assert.equal(s.bonusXp, 12 + 5 + 15 + 30 + 20);
});

test('instructor mode applies stricter tolerances and doubles XP on pass', () => {
  const profile = createDefaultCareerProfile();
  const mission = CAREER_MISSIONS[0];

  const baseState = createCareerScoreState(false);
  recordStationStopEvaluation(baseState, 'Vitry', 0.4, true, 20);
  assert.equal(baseState.exactStops, 1);

  const instState = createCareerScoreState(true);
  // +2 km/h exceeds instructor +1 km/h tolerance
  recordOverspeedStep(instState, 2, 1.2, 10);
  assert.equal(instState.securityDelta, -3);
  // 0.40m misses instructor ±35cm exact stop
  recordStationStopEvaluation(instState, 'Vitry', 0.4, true, 20);
  assert.equal(instState.exactStops, 0);

  const cleanInst = createCareerScoreState(true);
  recordStationStopEvaluation(cleanInst, 'Rouget', 0.2, true, 40, true);
  const { evaluation } = finalizeCareerEvaluation(
    profile,
    mission,
    cleanInst,
    5.0,
    0,
    CAREER_MISSIONS
  );
  assert.equal(evaluation.instructorActive, true);
  assert.equal(evaluation.passed, true);
  assert.ok(evaluation.instructorBonusXp > 0);
  assert.equal(evaluation.xpEarned, evaluation.instructorBonusXp * 2);
});

test('eco-driving tracks consumed/regenerated kWh and rewards coasting', () => {
  const s = createCareerScoreState(false);
  // 20s traction at 80 kN, 10 m/s
  recordEcoDrivingStep(s, 80, 10, 0.7, false, 0, 20);
  // 30s coasting with regen
  recordEcoDrivingStep(s, 0, 8, 0, true, 1.8, 30);
  recordStationStopEvaluation(s, 'Vitry', 0.25, true, 55, true);

  const eco = computeEcoDrivingSummary(s);
  assert.ok(eco.energyConsumedKwh > 4);
  assert.ok(eco.energyRegeneratedKwh >= 1.5);
  assert.ok(eco.netEnergyKwh < eco.energyConsumedKwh);
  assert.equal(eco.coastingPct, 60);
  assert.ok(eco.ecoScorePct >= 75);
  assert.ok(eco.ecoXpBonus >= 25);
});

test('dropping safety points to 0 locks normal services and enforces recycling', () => {
  const profile = createDefaultCareerProfile();
  profile.safetyPoints = 4;
  const mission = CAREER_MISSIONS[0];
  const scoreState = createCareerScoreState();
  recordR17Infraction(scoreState, 30, 'R17');

  const { updatedProfile, evaluation } = finalizeCareerEvaluation(
    profile,
    mission,
    scoreState,
    4.5,
    0,
    CAREER_MISSIONS
  );
  assert.equal(updatedProfile.safetyPoints, 0);
  assert.equal(updatedProfile.recyclageRequired, true);
  assert.equal(evaluation.recyclageTriggered, true);
  assert.equal(isMissionUnlocked(CAREER_MISSIONS[0], updatedProfile), false);
  assert.equal(isMissionUnlocked(RECYCLING_MISSION, updatedProfile), true);

  const recycleState = createCareerScoreState();
  recordStationStopEvaluation(recycleState, 'Vitry', 0.2, true, 20);
  const res = finalizeCareerEvaluation(
    updatedProfile,
    RECYCLING_MISSION,
    recycleState,
    3.4,
    0,
    CAREER_MISSIONS
  );
  assert.equal(res.evaluation.recyclingPassed, true);
  assert.equal(res.updatedProfile.safetyPoints, 6);
  assert.equal(res.updatedProfile.recyclageRequired, false);
  assert.equal(isMissionUnlocked(CAREER_MISSIONS[0], res.updatedProfile), true);
});

test('collision and mission progression unlock T14 properly', () => {
  const profile = createDefaultCareerProfile();
  const s = createCareerScoreState();
  recordCollision(s, 'MODERATE', 50);
  assert.equal(computeLiveCareerScore(s), 30);
  assert.equal(s.safetyPenalty, 4);

  const m6 = CAREER_MISSIONS.find((m) => m.id === 't9-brouillard-incidents')!;
  const clean = createCareerScoreState();
  recordStationStopEvaluation(clean, 'Rouget', 0.3, true, 120);
  const { updatedProfile, evaluation } = finalizeCareerEvaluation(
    profile,
    m6,
    clean,
    6.1,
    1,
    CAREER_MISSIONS
  );
  assert.equal(evaluation.passed, true);
  assert.equal(evaluation.unlockedLine, 'T14');
  assert.ok(updatedProfile.unlockedLines.includes('T14'));
});
