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
  rollR17FaultMode,
  resolveR17DisplayAspect,
  computeR17ClearanceSec,
  evaluateR17FaultPassageRule,
  computeSwitchSignalBarEndpoints,
  formatR17SignalPlaqueId,
  canArmStationExitSignal,
  evaluateStationExitDirection,
  shouldShowPreOpenExclamation,
  STATION_ENTRY_EXCL_RANGE_M,
} from './signalStateMachine';
import { getTunnelGeometryMetrics } from './immersionPhysics';
import { recalculateHeadwayDelaysForTrack } from './scheduleRecalc';
import { getPlayerSaeivDirectionStatus } from './collisionProcedure';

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
    assert.ok(sw >= 3.8 && sw <= 5.6, `espacement reçu ${sw}`);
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

test('fermeture auto raccourcie entre 8 et 10 s incluant 2,5 s de ! et 2,0 s de disque', () => {
  assert.equal(rollSignalOpenDurationSec(() => 0), 8);
  assert.equal(rollSignalOpenDurationSec(() => 1), 10);

  // T = 8 s : 0..3.5 OPEN, 3.5..6 WARN_EXCL (!), 6..8 DISC, >=8 CLOSED
  assert.deepEqual(getAutoCloseStage(0, 8), { stage: 'OPEN', r17: 'VERTICAL', exclamationActive: false });
  assert.deepEqual(getAutoCloseStage(3.49, 8), { stage: 'OPEN', r17: 'VERTICAL', exclamationActive: false });
  assert.deepEqual(getAutoCloseStage(3.5, 8), { stage: 'WARN_EXCL', r17: 'VERTICAL', exclamationActive: true });
  assert.deepEqual(getAutoCloseStage(5.99, 8), { stage: 'WARN_EXCL', r17: 'VERTICAL', exclamationActive: true });
  assert.deepEqual(getAutoCloseStage(6.0, 8), { stage: 'DISC', r17: 'DISC', exclamationActive: false });
  assert.deepEqual(getAutoCloseStage(7.99, 8), { stage: 'DISC', r17: 'DISC', exclamationActive: false });
  assert.deepEqual(getAutoCloseStage(8.0, 8), { stage: 'CLOSED', r17: 'HORIZONTAL', exclamationActive: false });

  // T = 10 s : 0..5.5 OPEN, 5.5..8 WARN_EXCL, 8..10 DISC, >=10 CLOSED
  assert.deepEqual(getAutoCloseStage(5.4, 10), { stage: 'OPEN', r17: 'VERTICAL', exclamationActive: false });
  assert.deepEqual(getAutoCloseStage(5.5, 10), { stage: 'WARN_EXCL', r17: 'VERTICAL', exclamationActive: true });
  assert.deepEqual(getAutoCloseStage(8.0, 10), { stage: 'DISC', r17: 'DISC', exclamationActive: false });
  assert.deepEqual(getAutoCloseStage(10.0, 10), { stage: 'CLOSED', r17: 'HORIZONTAL', exclamationActive: false });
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

test('modes dégradés R17 : disque clignotant et signal éteint + règles IISR/STRMTG', () => {
  assert.equal(rollR17FaultMode(() => 0.1), 'FLASHING_DISC');
  assert.equal(rollR17FaultMode(() => 0.8), 'DARK');

  assert.equal(resolveR17DisplayAspect('HORIZONTAL', 0, 'DARK'), 'HORIZONTAL');
  assert.equal(resolveR17DisplayAspect('HORIZONTAL', 10, 'FLASHING_DISC'), 'FLASHING_DISC');
  assert.equal(resolveR17DisplayAspect('HORIZONTAL', 10, 'DARK'), 'DARK');
  assert.equal(resolveR17DisplayAspect('HORIZONTAL', 10, null), 'FLASHING_DISC');

  // Disque clignotant : <= 10 km/h (tolérance 12) + feux de détresse, sans arrêt obligatoire
  assert.equal(
    evaluateR17FaultPassageRule({
      displayAspect: 'FLASHING_DISC',
      speedKmh: 9,
      hazardsOn: true,
      madeFullStop: false,
    }).compliant,
    true
  );
  const discTooFast = evaluateR17FaultPassageRule({
    displayAspect: 'FLASHING_DISC',
    speedKmh: 22,
    hazardsOn: false,
    madeFullStop: false,
  });
  assert.equal(discTooFast.compliant, false);
  assert.equal(discTooFast.requiresFullStop, false);
  assert.ok(discTooFast.reason?.includes('feux de détresse'));

  // Signal éteint : arrêt strict obligatoire + feux de détresse + <= 10 km/h
  assert.equal(
    evaluateR17FaultPassageRule({
      displayAspect: 'DARK',
      speedKmh: 8,
      hazardsOn: true,
      madeFullStop: true,
    }).compliant,
    true
  );
  const darkNoStop = evaluateR17FaultPassageRule({
    displayAspect: 'DARK',
    speedKmh: 8,
    hazardsOn: true,
    madeFullStop: false,
  });
  assert.equal(darkNoStop.compliant, false);
  assert.equal(darkNoStop.requiresFullStop, true);
  assert.ok(darkNoStop.reason?.includes('arrêt strict'));
});

test('temps de dégagement STRMTG à 10 m/s', () => {
  assert.equal(computeR17ClearanceSec(15, 45), 6.0);
  assert.equal(computeR17ClearanceSec(10, 42), 5.2);
});

test('orientation écran exacte des signaux d aiguillage T9 (Cabine A et Cabine B)', () => {
  // En Cabine A (faceDir=-1), +x monde = droite écran -> LEFT (\) a x1 < x0 et y1 > y0
  const cabALeft = computeSwitchSignalBarEndpoints(-1, 'LEFT', 1);
  assert.ok(cabALeft.x1 < cabALeft.x0 && cabALeft.y1 > cabALeft.y0);

  // En Cabine A (faceDir=-1), RIGHT (/) a x1 > x0 et y1 > y0
  const cabARight = computeSwitchSignalBarEndpoints(-1, 'RIGHT', 1);
  assert.ok(cabARight.x1 > cabARight.x0 && cabARight.y1 > cabARight.y0);

  // En Cabine B (faceDir=+1), +x monde = gauche écran -> LEFT (\) a x1 > x0 et y1 > y0
  const cabBLeft = computeSwitchSignalBarEndpoints(1, 'LEFT', 1);
  assert.ok(cabBLeft.x1 > cabBLeft.x0 && cabBLeft.y1 > cabBLeft.y0);

  // En Cabine B (faceDir=+1), RIGHT (/) a x1 < x0 et y1 > y0
  const cabBRight = computeSwitchSignalBarEndpoints(1, 'RIGHT', 1);
  assert.ok(cabBRight.x1 < cabBRight.x0 && cabBRight.y1 > cabBRight.y0);

  // Barre droite (|) et arrêt (—) invariantes
  assert.deepEqual(computeSwitchSignalBarEndpoints(-1, 'STRAIGHT', 1), { x0: 0, y0: -1, x1: 0, y1: 1 });
  assert.deepEqual(computeSwitchSignalBarEndpoints(1, 'STRAIGHT', 1), { x0: 0, y0: -1, x1: 0, y1: 1 });
  assert.deepEqual(computeSwitchSignalBarEndpoints(-1, 'STOP', 1), { x0: -1, y0: 0, x1: 1, y1: 0 });
  assert.deepEqual(computeSwitchSignalBarEndpoints(1, 'STOP', 1), { x0: -1, y0: 0, x1: 1, y1: 0 });
});

test('formatage déterministe des plaques d identification des mâts R17', () => {
  const c1 = formatR17SignalPlaqueId({ id: 'ix-test-1', kind: 'INTERSECTION' }, false);
  const c2 = formatR17SignalPlaqueId({ id: 'ix-test-1', kind: 'INTERSECTION' }, true);
  assert.match(c1, /^C-\d{2}\.1$/);
  assert.match(c2, /^C-\d{2}\.2$/);
  assert.match(formatR17SignalPlaqueId({ id: 'exit-1', kind: 'STATION_EXIT' }), /^S-\d{2}\.1$/);
  assert.match(formatR17SignalPlaqueId({ id: 'ent-1', kind: 'STATION_ENTRY' }), /^E-\d{2}\.1$/);
  assert.match(formatR17SignalPlaqueId({ id: 'r25-1', kind: 'PEDESTRIAN_R25' }), /^R25-\d{2}\.1$/);
  assert.match(formatR17SignalPlaqueId({ id: 'pn-1', kind: 'INTERSECTION', isLevelCrossing: true }), /^PN-\d{2}$/);
});

test('signaux de sortie de station : armement et mécanique strictement identiques dans les deux sens', () => {
  assert.equal(canArmStationExitSignal({ diamondActive: false, aspect: 'HORIZONTAL' }), true);
  assert.equal(canArmStationExitSignal({ diamondActive: true, aspect: 'HORIZONTAL' }), false);
  assert.equal(canArmStationExitSignal({ diamondActive: false, aspect: 'VERTICAL' }), false);
  assert.equal(canArmStationExitSignal({ diamondActive: false, aspect: 'DISC' }), false);

  const base = {
    playerAtExit: true,
    playerPassedExit: false,
    playerInActiveDirection: true,
    playerDistAhead: 12,
    playerSpeedKmh: 0,
    playerPowered: true,
    playerUnattendedParked: false,
    playerNoPax: false,
    playerNoPaxApproaching: false,
    playerDoorsOpenOrUnlocked: true,
    playerDoorClosingUnblocked: false,
    playerDoorsClosedLockedUnblocked: false,
    playerMovedSinceTimeout: false,
    aiAtExitExists: false,
    aiNoPaxApproaching: false,
    aiDwelling: false,
    aiReadyToDepart: false,
    aiTakesPrecedence: false,
    playerStoppedAtPlatformSec: 3,
    exitSigArmedHere: false,
    exitSigTimedOutHere: false,
    exitSigElapsedSec: 0,
    signalClosedAndIdle: true,
    inBox: false,
    ixInterrupted: false,
    dt: 0.5,
  };

  // Portes ouvertes non armé : bloqué à l'arrêt et pas de demande
  const dwelling = evaluateStationExitDirection(base);
  assert.equal(dwelling.blockingDwelling, true);
  assert.equal(dwelling.hasDemand, false);

  // Portes en fermeture propre + signal armé : demande active et maintien de la fenêtre d'ouverture
  const closing = evaluateStationExitDirection({
    ...base,
    exitSigArmedHere: true,
    playerDoorClosingUnblocked: true,
  });
  assert.equal(closing.blockingDwelling, false);
  assert.equal(closing.holdOpenWhileClosing, true);
  assert.equal(closing.hasDemand, true);

  // Expiration à 22 s puis réarmement automatique dès léger mouvement portes verrouillées
  const timedOut = evaluateStationExitDirection({
    ...base,
    exitSigArmedHere: true,
    playerDoorsOpenOrUnlocked: false,
    playerDoorsClosedLockedUnblocked: true,
    exitSigElapsedSec: 21.8,
  });
  assert.equal(timedOut.clearArmed, true);
  assert.equal(timedOut.setTimedOut, true);

  const rearmed = evaluateStationExitDirection({
    ...base,
    exitSigTimedOutHere: true,
    playerDoorsOpenOrUnlocked: false,
    playerDoorsClosedLockedUnblocked: true,
    playerMovedSinceTimeout: true,
  });
  assert.equal(rearmed.clearTimedOut, true);
  assert.equal(rearmed.setArmed, true);
  assert.equal(rearmed.hasDemand, true);
});

test('tunnels 3D : épaisseur non nulle et hitboxes alignées pour voie unique et double voie', () => {
  const tz = {
    id: 'test-tun',
    label: 'Tunnel test',
    startS: 1000,
    endS: 1200,
    kind: 'TUNNEL' as const,
    halfWidthM: 6.2,
    heightM: 5.6,
  };
  const doubleG = getTunnelGeometryMetrics(tz, false);
  assert.equal(doubleG.centerRefX, -1.8);
  assert.ok(doubleG.wallThick > 0.5);
  assert.ok(doubleG.roofThick > 0.5);
  assert.ok(doubleG.portalDepth > 1.0);
  assert.ok(doubleG.leftWall.maxX - doubleG.leftWall.minX > 0.5);
  assert.ok(doubleG.rightWall.maxX - doubleG.rightWall.minX > 0.5);
  assert.equal(doubleG.portalPiers.length, 4);

  const singleG = getTunnelGeometryMetrics(tz, true);
  assert.equal(singleG.centerRefX, 0);
  assert.equal(singleG.leftWall.minS, tz.startS);
  assert.equal(singleG.rightWall.maxS, tz.endS);
});

test('point d exclamation entrée de station : masqué tant que la rame est loin', () => {
  assert.equal(shouldShowPreOpenExclamation(2.0, STATION_ENTRY_EXCL_RANGE_M + 20, true), false);
  assert.equal(shouldShowPreOpenExclamation(2.0, STATION_ENTRY_EXCL_RANGE_M, true), true);
  assert.equal(shouldShowPreOpenExclamation(2.0, STATION_ENTRY_EXCL_RANGE_M + 20, false), true);
  assert.equal(shouldShowPreOpenExclamation(4.5, 40, true), false);
});

test('recalcul horaires SAEIV par intervalle : 3 min théoriques et trou de 5 min -> +2 min de retard', () => {
  const results = recalculateHeadwayDelaysForTrack(
    [
      { id: 'leader', schedPosSec: 900, currentDelaySec: 0 },
      { id: 'follower', schedPosSec: 600, currentDelaySec: 0 },
    ],
    180 // 3 min théoriques, écart constaté = 5 min (300 s) -> +120 s (+2 min)
  );
  const byId = new Map(results.map((r) => [r.id, r.newDelaySec]));
  assert.equal(byId.get('leader'), 0);
  assert.equal(byId.get('follower'), 120);

  // Avec un leader déjà en avance (-120 s), ancrage sur le leader pour ne pas propager d'avance artificielle
  const anchored = recalculateHeadwayDelaysForTrack(
    [
      { id: 'early', schedPosSec: 900, currentDelaySec: -120 },
      { id: 'next', schedPosSec: 600, currentDelaySec: 0 },
    ],
    180
  );
  const byIdAnchored = new Map(anchored.map((r) => [r.id, r.newDelaySec]));
  assert.equal(byIdAnchored.get('early'), -120);
  assert.equal(byIdAnchored.get('next'), 0);
});

test('statut direction SAEIV manuel : OK, SANS_VOYAGEURS et WRONG_DIRECTION', () => {
  assert.equal(getPlayerSaeivDirectionStatus({ serviceMode: 'COMMERCIAL_FWD', activeCab: 'A' }), 'OK');
  assert.equal(getPlayerSaeivDirectionStatus({ serviceMode: 'COMMERCIAL_REV', activeCab: 'B' }), 'OK');
  assert.equal(getPlayerSaeivDirectionStatus({ serviceMode: 'COMMERCIAL_FWD', activeCab: 'B' }), 'WRONG_DIRECTION');
  assert.equal(getPlayerSaeivDirectionStatus({ serviceMode: 'COMMERCIAL_REV', activeCab: 'A' }), 'WRONG_DIRECTION');
  assert.equal(getPlayerSaeivDirectionStatus({ serviceMode: 'SANS_VOYAGEURS', activeCab: 'A' }), 'NO_PASSENGERS');
  assert.equal(getPlayerSaeivDirectionStatus({ serviceMode: 'COMMERCIAL_FWD', activeCab: 'B', evacuatedEmptyRun: true }), 'NO_PASSENGERS');
  assert.equal(getPlayerSaeivDirectionStatus({ serviceMode: 'COMMERCIAL_FWD', activeCab: 'A', powered: false }), 'NO_PASSENGERS');
});
