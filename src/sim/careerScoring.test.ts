import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CAREER_MISSIONS,
  RECYCLING_MISSION,
  createDefaultCareerProfile,
  isMissionUnlocked,
} from './careerData';
import {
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
} from './careerScoring';

test('scoring starts at 100 and applies all 4 criteria accurately', () => {
  const s = createCareerScoreState();
  assert.equal(computeLiveCareerScore(s), 100);

  // Security penalties
  recordR17Infraction(s, 10, 'R17 Cho');
  assert.equal(s.securityDelta, -50);
  assert.equal(s.safetyPenalty, 4);

  recordOverspeedStep(s, 8, 2.2, 12);
  assert.equal(s.securityDelta, -54);

  recordMissedGong(s, 'R25', 15);
  assert.equal(s.securityDelta, -57);

  // Comfort
  recordHarshBrake(s, 'FU', 20);
  recordStationStopEvaluation(s, 'Vitry', 0.35, true, 30);
  assert.equal(s.comfortDelta, -4); // -5 + 1

  // Precision & Punctuality
  assert.equal(s.precisionDelta, 3); // ±50cm
  recordStationStopEvaluation(s, 'Rouget', 8.2, false, 60);
  assert.equal(s.precisionDelta, -5); // +3 - 8
  recordEarlyDeparture(s, 'Rouget', 15, 70);
  assert.equal(s.precisionDelta, -15);
  updateUnjustifiedDelayPenalty(s, 125, true, 90); // justified -> 0 penalty
  assert.equal(s.precisionDelta, -15);
  updateUnjustifiedDelayPenalty(s, 125, false, 95); // 2 min -> -4
  assert.equal(s.precisionDelta, -19);

  // Procedures
  recordPreventiveAnnouncement(s, 'Fermeture portes', 100);
  recordIncidentHandled(s, 'Bagage suspect', 110);
  recordFaultReset(s, 'Disjoncteur', 120);
  assert.equal(s.proceduresDelta, 10); // +2 +5 +3
  assert.equal(s.bonusXp, 12 + 5 + 15 + 30 + 20);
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

  // Passing recycling cleanly restores 6 safety points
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
