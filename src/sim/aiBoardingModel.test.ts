import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAiContinuousBoardStep,
  computeAiFullBoardDwellSec,
  evaluateAiDoorCloseBlock,
} from './aiBoardingModel';

test('computeAiFullBoardDwellSec prolonge l’arrêt pour les gros échanges voyageurs', () => {
  const small = computeAiFullBoardDwellSec({
    alighting: 4,
    boarding: 6,
    remainingPlatformPassengers: 0,
  });
  const heavy = computeAiFullBoardDwellSec({
    alighting: 35,
    boarding: 85,
    remainingPlatformPassengers: 20,
  });
  assert.ok(small >= 12.5, `small dwell should be >= 12.5s, got ${small}`);
  assert.ok(heavy >= 42, `heavy dwell should leave enough time to board, got ${heavy}`);
  assert.ok(heavy <= 55, `heavy dwell should stay capped <= 55s, got ${heavy}`);
});

test('computeAiContinuousBoardStep embarque jusqu’à pleine capacité sans dépasser maxPassengers', () => {
  const partial = computeAiContinuousBoardStep({
    currentPassengers: 295,
    maxPassengers: 300,
    availablePlatformPassengers: 18,
    dt: 1.0,
    ratePerSec: 12,
  });
  assert.equal(partial.boarded, 5);
  assert.equal(partial.nextPassengerCount, 300);
  assert.equal(partial.nextPlatformPassengers, 13);
  assert.equal(partial.isFull, true);

  const alreadyFull = computeAiContinuousBoardStep({
    currentPassengers: 300,
    maxPassengers: 300,
    availablePlatformPassengers: 12,
    dt: 0.5,
  });
  assert.equal(alreadyFull.boarded, 0);
  assert.equal(alreadyFull.isFull, true);
});

test('evaluateAiDoorCloseBlock réutilise la probabilité réaliste, respecte OFF et divise par 2 à chaque réouverture', () => {
  const disabled = evaluateAiDoorCloseBlock(
    {
      passengerCount: 290,
      maxPassengers: 300,
      platformPassengers: 35,
      doorOpenDurationSec: 6,
      reopenCountAtStop: 0,
      crowdLevel: 'HIGH',
      autoIncidentsEnabled: false,
      incidentFrequency: 'NORMAL',
    },
    () => 0
  );
  assert.equal(disabled.probability, 0);
  assert.equal(disabled.shouldBlock, false);

  const firstAttempt = evaluateAiDoorCloseBlock(
    {
      passengerCount: 280,
      maxPassengers: 300,
      platformPassengers: 30,
      doorOpenDurationSec: 7,
      reopenCountAtStop: 0,
      crowdLevel: 'HIGH',
      autoIncidentsEnabled: true,
      incidentFrequency: 'NORMAL',
    },
    () => 0.1
  );
  const secondAttempt = evaluateAiDoorCloseBlock(
    {
      passengerCount: 280,
      maxPassengers: 300,
      platformPassengers: 30,
      doorOpenDurationSec: 7,
      reopenCountAtStop: 1,
      crowdLevel: 'HIGH',
      autoIncidentsEnabled: true,
      incidentFrequency: 'NORMAL',
    },
    () => 0.99
  );
  assert.ok(firstAttempt.probability > 0.35 && firstAttempt.probability <= 0.8);
  assert.equal(firstAttempt.shouldBlock, true);
  assert.ok(
    Math.abs(secondAttempt.probability - firstAttempt.probability * 0.5) < 0.001,
    'la réouverture doit diviser le risque par 2'
  );
  assert.equal(secondAttempt.shouldBlock, false);
});
