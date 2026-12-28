import test from 'node:test';
import assert from 'node:assert/strict';
import {
  rollSignalDetectionRangeM,
  computeIntersectionWaitTimeSec,
  computeStationExitWaitTimeSec,
  computeStationEntryWaitTimeSec,
  computeSpacingSwitchWaitTimeSec,
  getCarPhaseFromRemainingWait,
  isPreOpenExclamationActive,
  rollR25Sequence,
  rollSignalOpenDurationSec,
  getAutoCloseStage,
  evaluateDisruptionLevel,
  shouldResetSignalOnRearClear,
  resolveParallelVehicleFace,
  resolveScreenVehicleDir,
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

test('entrée de station : rare minimum de 3 s de losange ; espacement toujours > 3 s', () => {
  assert.equal(computeStationEntryWaitTimeSec(() => 0.05), 3.0);
  assert.equal(computeStationEntryWaitTimeSec(() => 0.119), 3.0);
  const normalEntry = computeStationEntryWaitTimeSec(() => 0.5);
  assert.ok(normalEntry >= 4.2 && normalEntry <= 6.8, `reçu ${normalEntry}`);

  for (let i = 0; i < 100; i++) {
    const sw = computeSpacingSwitchWaitTimeSec();
    assert.ok(sw >= 4.2 && sw <= 6.8, `espacement reçu ${sw}`);
  }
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

test('fermeture auto entre 12 et 14 s incluant 4 s de ! (4x) et 4 s de disque', () => {
  assert.equal(rollSignalOpenDurationSec(() => 0), 12);
  assert.equal(rollSignalOpenDurationSec(() => 1), 14);

  // T = 12 s : 0..4 OPEN, 4..8 WARN_EXCL (!), 8..12 DISC, >=12 CLOSED
  assert.deepEqual(getAutoCloseStage(0, 12), { stage: 'OPEN', r17: 'VERTICAL', exclamationActive: false });
  assert.deepEqual(getAutoCloseStage(3.99, 12), { stage: 'OPEN', r17: 'VERTICAL', exclamationActive: false });
  assert.deepEqual(getAutoCloseStage(4.0, 12), { stage: 'WARN_EXCL', r17: 'VERTICAL', exclamationActive: true });
  assert.deepEqual(getAutoCloseStage(7.99, 12), { stage: 'WARN_EXCL', r17: 'VERTICAL', exclamationActive: true });
  assert.deepEqual(getAutoCloseStage(8.0, 12), { stage: 'DISC', r17: 'DISC', exclamationActive: false });
  assert.deepEqual(getAutoCloseStage(11.99, 12), { stage: 'DISC', r17: 'DISC', exclamationActive: false });
  assert.deepEqual(getAutoCloseStage(12.0, 12), { stage: 'CLOSED', r17: 'HORIZONTAL', exclamationActive: false });

  // T = 14 s : 0..6 OPEN, 6..10 WARN_EXCL, 10..14 DISC, >=14 CLOSED
  assert.deepEqual(getAutoCloseStage(5.9, 14), { stage: 'OPEN', r17: 'VERTICAL', exclamationActive: false });
  assert.deepEqual(getAutoCloseStage(6.0, 14), { stage: 'WARN_EXCL', r17: 'VERTICAL', exclamationActive: true });
  assert.deepEqual(getAutoCloseStage(10.0, 14), { stage: 'DISC', r17: 'DISC', exclamationActive: false });
  assert.deepEqual(getAutoCloseStage(14.0, 14), { stage: 'CLOSED', r17: 'HORIZONTAL', exclamationActive: false });
});

test('temporisation dédiée signal de sortie de station (8 s dont 3 s avec !)', () => {
  const wait = computeStationExitWaitTimeSec();
  assert.equal(wait, 8);
  assert.equal(isPreOpenExclamationActive(wait), false);
  assert.equal(isPreOpenExclamationActive(3.1), false);
  assert.equal(isPreOpenExclamationActive(3), true);
});

test('échelons de perturbation : écart +4/+5 min et retard cumulé >10/>20 min', () => {
  const base = {
    hwSec: 240, // 4 min
    maxGapSec: 250,
    delayedCount: 0,
    maxTramDelaySec: 30,
    totalTramDelaySec: 120,
    pccMode: 'NORMAL',
    hasHoldIncident: false,
    hasAccidentOrCollision: false,
  };
  assert.equal(evaluateDisruptionLevel(base).level, 'NONE');
  // Un seul tram en retard de 6 min ne suffit plus si le cumul total <= 10 min
  assert.equal(evaluateDisruptionLevel({ ...base, delayedCount: 2, maxTramDelaySec: 360, totalTramDelaySec: 600 }).level, 'NONE');
  assert.equal(evaluateDisruptionLevel({ ...base, totalTramDelaySec: 601 }).level, 'DISRUPTED');
  // Trou de 8 min pour fréquence 4 min (diff = 240 s -> exact, > 240 s -> perturbé)
  assert.equal(evaluateDisruptionLevel({ ...base, maxGapSec: 480 }).level, 'NONE');
  assert.equal(evaluateDisruptionLevel({ ...base, maxGapSec: 481 }).level, 'DISRUPTED');
  // Fréquence 8 min (480 s) : > 12 min (720 s) perturbé, > 13 min (780 s) très perturbé
  assert.equal(evaluateDisruptionLevel({ ...base, hwSec: 480, maxGapSec: 720 }).level, 'NONE');
  assert.equal(evaluateDisruptionLevel({ ...base, hwSec: 480, maxGapSec: 721 }).level, 'DISRUPTED');
  assert.equal(evaluateDisruptionLevel({ ...base, hwSec: 480, maxGapSec: 780 }).level, 'DISRUPTED');
  assert.equal(evaluateDisruptionLevel({ ...base, hwSec: 480, maxGapSec: 781 }).level, 'VERY_DISRUPTED');
  assert.equal(evaluateDisruptionLevel({ ...base, pccMode: 'PROVISIONAL_TERMINUS' }).level, 'DISRUPTED');
  assert.equal(evaluateDisruptionLevel({ ...base, hasHoldIncident: true }).level, 'DISRUPTED');

  // Retard cumulé > 20 min (1200 s) -> Trafic très perturbé
  assert.equal(evaluateDisruptionLevel({ ...base, totalTramDelaySec: 1200 }).level, 'DISRUPTED');
  assert.equal(evaluateDisruptionLevel({ ...base, totalTramDelaySec: 1201 }).level, 'VERY_DISRUPTED');
  // Trou > +5 min (hw=240, > 540 s) -> Trafic très perturbé
  assert.equal(evaluateDisruptionLevel({ ...base, maxGapSec: 540 }).level, 'DISRUPTED');
  assert.equal(evaluateDisruptionLevel({ ...base, maxGapSec: 541 }).level, 'VERY_DISRUPTED');
  assert.equal(evaluateDisruptionLevel({ ...base, pccMode: 'TRAFFIC_INTERRUPTED' }).level, 'VERY_DISRUPTED');
  assert.equal(evaluateDisruptionLevel({ ...base, hasAccidentOrCollision: true }).level, 'VERY_DISRUPTED');
});

test('dégagement arrière : ne referme pas le signal au nez d un autre tram en approche', () => {
  // Aucun autre tram en demande : fermeture directe à HORIZONTAL
  assert.equal(
    shouldResetSignalOnRearClear({
      rearCleared: true,
      anyTramInBox: false,
      track1Demand: false,
      track2Demand: false,
      anyCloseMovingApproach: false,
      timedOutAwaitingRedetect: false,
    }),
    true
  );

  // Un tram en face dégage, mais le joueur (voie 1) est déjà en approche dans la boucle : maintien ouvert
  assert.equal(
    shouldResetSignalOnRearClear({
      rearCleared: true,
      anyTramInBox: false,
      track1Demand: true,
      track2Demand: false,
      anyCloseMovingApproach: false,
      timedOutAwaitingRedetect: false,
    }),
    false
  );

  // Approche proche en mouvement : jamais de fermeture brutale
  assert.equal(
    shouldResetSignalOnRearClear({
      rearCleared: true,
      anyTramInBox: false,
      track1Demand: false,
      track2Demand: false,
      anyCloseMovingApproach: true,
      timedOutAwaitingRedetect: true,
    }),
    false
  );
});

test('orientation des véhicules parallèles : face la plus proche et phares/feux rouges corrects dans les 2 sens', () => {
  // Véhicule en sens +1 devant la caméra (camS=0, s=20) : on voit l'arrière (s=18)
  const aheadSameDir = resolveParallelVehicleFace(20, 1, 4, 0);
  assert.equal(aheadSameDir.faceS, 18);
  assert.equal(aheadSameDir.seeingFront, false);

  // Véhicule en sens -1 devant la caméra (camS=0, s=20) : on voit l'avant (s=18)
  const aheadOppDir = resolveParallelVehicleFace(20, -1, 4, 0);
  assert.equal(aheadOppDir.faceS, 18);
  assert.equal(aheadOppDir.seeingFront, true);

  // Véhicule en sens -1 derrière la caméra (camS=40, s=20) : on voit l'arrière (s=22)
  const behindOppDir = resolveParallelVehicleFace(20, -1, 4, 40);
  assert.equal(behindOppDir.faceS, 22);
  assert.equal(behindOppDir.seeingFront, false);
});

test('orientation écran des véhicules transversaux : inversée correctement en Cabine B', () => {
  // Voiture roulant vers +x : droite en Cabine A (cosYaw=1), gauche en Cabine B (cosYaw=-1)
  assert.equal(resolveScreenVehicleDir(1, 0, 1, 0).faceSign, 1);
  assert.equal(resolveScreenVehicleDir(1, 0, -1, 0).faceSign, -1);

  // Voiture roulant vers -x : gauche en Cabine A, droite en Cabine B
  assert.equal(resolveScreenVehicleDir(-1, 0, 1, 0).faceSign, -1);
  assert.equal(resolveScreenVehicleDir(-1, 0, -1, 0).faceSign, 1);

  // Giratoire : voiture roulant vers +s vue de profil en marchant vers +x (sinYaw=1, cosYaw=0)
  const walkingRight = resolveScreenVehicleDir(0, 1, 0, 1);
  assert.equal(walkingRight.faceSign, -1);
  assert.equal(walkingRight.foreshorten, 1);
});
