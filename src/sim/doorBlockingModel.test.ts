import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_DOOR_BLOCK_PROB,
  computeDoorBlockProbability,
  computeForcedCloseJamProbability,
  isClosingWarningAnnouncement,
  selectBlockedDoorIndices,
} from './doorBlockingModel';

test('plafonne la probabilité de blocage à 80 % maximum', () => {
  const prob = computeDoorBlockProbability({
    passengerCount: 310,
    maxPassengers: 300,
    platformPassengers: 90,
    doorOpenDurationSec: 1,
    closingWarningAnnounced: false,
    reopenCountAtStop: 0,
    crowdLevel: 'HIGH',
  });
  assert.equal(prob, MAX_DOOR_BLOCK_PROB);
});

test('augmente exponentiellement au-delà de 75-80 % de charge à bord', () => {
  const base = {
    maxPassengers: 300,
    platformPassengers: 5,
    doorOpenDurationSec: 12,
    closingWarningAnnounced: false,
    reopenCountAtStop: 0,
  };
  const p50 = computeDoorBlockProbability({ ...base, passengerCount: 150 });
  const p75 = computeDoorBlockProbability({ ...base, passengerCount: 225 });
  const p85 = computeDoorBlockProbability({ ...base, passengerCount: 255 });
  const p100 = computeDoorBlockProbability({ ...base, passengerCount: 300 });

  assert.ok(p75 - p50 < 0.05, 'croissance douce sous 75 %');
  assert.ok(p100 - p85 > p85 - p75, 'croissance exponentielle au-delà de 75-80 %');
  assert.ok(p100 > p75 + 0.25, 'forte hausse à 100 %');
});

test('prend en compte les voyageurs restant à quai et le temps d ouverture des portes', () => {
  const base = {
    passengerCount: 160,
    maxPassengers: 300,
    closingWarningAnnounced: false,
    reopenCountAtStop: 0,
  };
  const emptyPlat = computeDoorBlockProbability({
    ...base,
    platformPassengers: 0,
    doorOpenDurationSec: 10,
  });
  const crowdedPlat = computeDoorBlockProbability({
    ...base,
    platformPassengers: 35,
    doorOpenDurationSec: 10,
  });
  assert.ok(crowdedPlat > emptyPlat + 0.2, 'plus de monde à quai augmente fortement le risque');

  const tooFast = computeDoorBlockProbability({
    ...base,
    platformPassengers: 20,
    doorOpenDurationSec: 3,
  });
  const normalWait = computeDoorBlockProbability({
    ...base,
    platformPassengers: 20,
    doorOpenDurationSec: 10,
  });
  const longWait = computeDoorBlockProbability({
    ...base,
    platformPassengers: 20,
    doorOpenDurationSec: 18,
  });
  assert.ok(tooFast > normalWait + 0.15, 'fermeture < 8 s avec du monde pénalise fortement');
  assert.ok(longWait < normalWait, 'attendre >= 15 s réduit le risque');
});

test('l annonce préventive réduit légèrement le risque et chaque réouverture le divise par 2', () => {
  const base = {
    passengerCount: 240,
    maxPassengers: 300,
    platformPassengers: 18,
    doorOpenDurationSec: 9,
    reopenCountAtStop: 0,
  };
  const noWarn = computeDoorBlockProbability({ ...base, closingWarningAnnounced: false });
  const withWarn = computeDoorBlockProbability({ ...base, closingWarningAnnounced: true });
  assert.ok(withWarn < noWarn, 'l annonce préventive réduit le risque');
  assert.ok(withWarn > noWarn * 0.7, 'réduction légère seulement');

  const r0 = computeDoorBlockProbability({ ...base, closingWarningAnnounced: false, reopenCountAtStop: 0 });
  const r1 = computeDoorBlockProbability({ ...base, closingWarningAnnounced: false, reopenCountAtStop: 1 });
  const r2 = computeDoorBlockProbability({ ...base, closingWarningAnnounced: false, reopenCountAtStop: 2 });
  assert.ok(Math.abs(r1 - r0 * 0.5) < 1e-6);
  assert.ok(Math.abs(r2 - r0 * 0.25) < 1e-6);

  assert.equal(
    isClosingWarningAnnouncement('Attention à la fermeture automatique des portes, veuillez vous éloigner du seuil.'),
    true
  );
  assert.equal(isClosingWarningAnnouncement('Prochain arrêt : Les Saules.'), false);
});

test('sélectionne plusieurs portes bloquées sans toucher aux portes isolées', () => {
  let seq = 0;
  const rngSeq = [0.05, 0.05, 0.1, 0.2, 0.3];
  const picks = selectBlockedDoorIndices(
    6,
    [true, false, false, false, false, false],
    ['CLOSED', 'OPEN', 'OPEN', 'OPEN', 'OPEN', 'OPEN'],
    0.72,
    () => rngSeq[seq++ % rngSeq.length]
  );
  assert.ok(picks.length >= 2, 'plusieurs portes doivent pouvoir bloquer');
  assert.equal(picks.includes(0), false, 'la porte isolée ne doit pas être sélectionnée');

  const jamProb = computeForcedCloseJamProbability({
    passengerCount: 270,
    maxPassengers: 300,
    platformPassengers: 25,
    doorOpenDurationSec: 5,
    closingWarningAnnounced: false,
    reopenCountAtStop: 0,
  });
  assert.ok(jamProb > 0.2 && jamProb <= 0.65);
});
