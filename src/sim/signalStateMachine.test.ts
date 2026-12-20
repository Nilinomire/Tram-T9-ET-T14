import test from 'node:test';
import assert from 'node:assert/strict';
import {
  rollSignalDetectionRangeM,
  computeIntersectionWaitTimeSec,
  computeStationExitWaitTimeSec,
  getCarPhaseFromRemainingWait,
  isPreOpenExclamationActive,
  rollR25Sequence,
  rollSignalOpenDurationSec,
  getAutoCloseStage,
  evaluateDisruptionLevel,
} from './signalStateMachine';

test('distance de détection aléatoire entre 70 et 100 m inclus', () => {
  assert.equal(rollSignalDetectionRangeM(() => 0), 70);
  assert.equal(rollSignalDetectionRangeM(() => 0.999999), 100);
  const sample = rollSignalDetectionRangeM(() => 0.5);
  assert.ok(sample >= 70 && sample <= 100, `attendu 70..100, reçu ${sample}`);
  for (let i = 0; i < 200; i++) {
    const v = rollSignalDetectionRangeM();
    assert.ok(Number.isInteger(v) && v >= 70 && v <= 100);
  }
});

test('formule exacte waitTime intersection voiture', () => {
  assert.equal(computeIntersectionWaitTimeSec(1, 0), 11);
  assert.equal(computeIntersectionWaitTimeSec(0, 0), 12);
  assert.equal(computeIntersectionWaitTimeSec(7, 0), 5);
  assert.equal(computeIntersectionWaitTimeSec(15, 0), 5);
  // Régulation anti-avance > 120 s (+10 s)
  assert.equal(computeIntersectionWaitTimeSec(7, 120), 5);
  assert.equal(computeIntersectionWaitTimeSec(7, 121), 15);
  assert.equal(computeIntersectionWaitTimeSec(1, 180), 21);
});

test('transitions feux voiture et point d exclamation dans les 3 dernières secondes', () => {
  assert.equal(getCarPhaseFromRemainingWait(8), 'ROAD_GREEN');
  assert.equal(getCarPhaseFromRemainingWait(5.01), 'ROAD_GREEN');
  assert.equal(getCarPhaseFromRemainingWait(5.0), 'ROAD_AMBER');
  assert.equal(getCarPhaseFromRemainingWait(2.1), 'ROAD_AMBER');
  assert.equal(getCarPhaseFromRemainingWait(2.0), 'ALL_RED_CLEARANCE');
  assert.equal(getCarPhaseFromRemainingWait(0.1), 'ALL_RED_CLEARANCE');

  assert.equal(isPreOpenExclamationActive(3.5), false);
  assert.equal(isPreOpenExclamationActive(3.0), true);
  assert.equal(isPreOpenExclamationActive(0.5), true);
  assert.equal(isPreOpenExclamationActive(0), false);
});

test('séquence R25 : 85 % directe (2,5 s -> 3 s !) et 15 % différée (10 à 12 s)', () => {
  const direct = rollR25Sequence(() => 0.5);
  assert.equal(direct.isDelayedSync, false);
  assert.equal(direct.syncDelaySec, 0);
  assert.equal(direct.preExclDelaySec, 2.5);
  assert.equal(direct.exclDurationSec, 3.0);

  let call = 0;
  const seqLow = [0.05, 0];
  const delayedLow = rollR25Sequence(() => seqLow[call++]);
  assert.equal(delayedLow.isDelayedSync, true);
  assert.equal(delayedLow.syncDelaySec, 10);

  call = 0;
  const seqHigh = [0.1, 1];
  const delayedHigh = rollR25Sequence(() => seqHigh[call++]);
  assert.equal(delayedHigh.isDelayedSync, true);
  assert.equal(delayedHigh.syncDelaySec, 12);
});

test('fermeture auto entre 10 et 12 s incluant 3 s de ! et 3 s de disque', () => {
  assert.equal(rollSignalOpenDurationSec(() => 0), 10);
  assert.equal(rollSignalOpenDurationSec(() => 1), 12);

  // T = 10 s : 0..4 OPEN, 4..7 WARN_EXCL (!), 7..10 DISC, >=10 CLOSED
  assert.deepEqual(getAutoCloseStage(0, 10), { stage: 'OPEN', r17: 'VERTICAL', exclamationActive: false });
  assert.deepEqual(getAutoCloseStage(3.99, 10), { stage: 'OPEN', r17: 'VERTICAL', exclamationActive: false });
  assert.deepEqual(getAutoCloseStage(4.0, 10), { stage: 'WARN_EXCL', r17: 'VERTICAL', exclamationActive: true });
  assert.deepEqual(getAutoCloseStage(6.99, 10), { stage: 'WARN_EXCL', r17: 'VERTICAL', exclamationActive: true });
  assert.deepEqual(getAutoCloseStage(7.0, 10), { stage: 'DISC', r17: 'DISC', exclamationActive: false });
  assert.deepEqual(getAutoCloseStage(9.99, 10), { stage: 'DISC', r17: 'DISC', exclamationActive: false });
  assert.deepEqual(getAutoCloseStage(10.0, 10), { stage: 'CLOSED', r17: 'HORIZONTAL', exclamationActive: false });

  // T = 12 s : 0..6 OPEN, 6..9 WARN_EXCL, 9..12 DISC, >=12 CLOSED
  assert.deepEqual(getAutoCloseStage(5.9, 12), { stage: 'OPEN', r17: 'VERTICAL', exclamationActive: false });
  assert.deepEqual(getAutoCloseStage(6.0, 12), { stage: 'WARN_EXCL', r17: 'VERTICAL', exclamationActive: true });
  assert.deepEqual(getAutoCloseStage(9.0, 12), { stage: 'DISC', r17: 'DISC', exclamationActive: false });
  assert.deepEqual(getAutoCloseStage(12.0, 12), { stage: 'CLOSED', r17: 'HORIZONTAL', exclamationActive: false });
});

test('temporisation dédiée signal de sortie de station (8 s dont 3 s avec !)', () => {
  const wait = computeStationExitWaitTimeSec();
  assert.equal(wait, 8);
  assert.equal(isPreOpenExclamationActive(wait), false);
  assert.equal(isPreOpenExclamationActive(3.1), false);
  assert.equal(isPreOpenExclamationActive(3), true);
});

test('échelons de perturbation : nominal, Trafic perturbé (> 5 min), Trafic très perturbé (> 10 min)', () => {
  const base = {
    hwSec: 240,
    maxGapSec: 250,
    delayedCount: 0,
    maxTramDelaySec: 30,
    pccMode: 'NORMAL',
    hasHoldIncident: false,
    hasAccidentOrCollision: false,
  };
  assert.equal(evaluateDisruptionLevel(base).level, 'NONE');
  assert.equal(evaluateDisruptionLevel({ ...base, maxTramDelaySec: 300 }).level, 'NONE');
  assert.equal(evaluateDisruptionLevel({ ...base, maxTramDelaySec: 301 }).level, 'DISRUPTED');
  assert.equal(evaluateDisruptionLevel({ ...base, delayedCount: 1 }).level, 'DISRUPTED');
  assert.equal(evaluateDisruptionLevel({ ...base, maxGapSec: 390 }).level, 'DISRUPTED');
  assert.equal(evaluateDisruptionLevel({ ...base, pccMode: 'PROVISIONAL_TERMINUS' }).level, 'DISRUPTED');
  assert.equal(evaluateDisruptionLevel({ ...base, hasHoldIncident: true }).level, 'DISRUPTED');

  assert.equal(evaluateDisruptionLevel({ ...base, maxTramDelaySec: 600 }).level, 'DISRUPTED');
  assert.equal(evaluateDisruptionLevel({ ...base, maxTramDelaySec: 601 }).level, 'VERY_DISRUPTED');
  assert.equal(evaluateDisruptionLevel({ ...base, delayedCount: 3 }).level, 'VERY_DISRUPTED');
  assert.equal(evaluateDisruptionLevel({ ...base, maxGapSec: 540 }).level, 'VERY_DISRUPTED');
  assert.equal(evaluateDisruptionLevel({ ...base, pccMode: 'TRAFFIC_INTERRUPTED' }).level, 'VERY_DISRUPTED');
  assert.equal(evaluateDisruptionLevel({ ...base, hasAccidentOrCollision: true }).level, 'VERY_DISRUPTED');
});

