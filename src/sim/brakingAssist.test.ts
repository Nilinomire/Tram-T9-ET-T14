import assert from 'node:assert/strict';
import test from 'node:test';
import { computeBrakingAssist } from './brakingAssist';

test('downhill slope lowers effective deceleration and target speed vs flat track', () => {
  const flat = computeBrakingAssist({
    distToStopM: 90,
    speedKmh: 42,
    speedLimitKmh: 70,
    gradePerMille: 0,
    lineId: 'M7',
    atPlatform: false,
    autoBrakeEnabled: false,
  });
  const downhill = computeBrakingAssist({
    distToStopM: 90,
    speedKmh: 42,
    speedLimitKmh: 70,
    gradePerMille: -35,
    lineId: 'M7',
    atPlatform: false,
    autoBrakeEnabled: false,
  });
  const uphill = computeBrakingAssist({
    distToStopM: 90,
    speedKmh: 42,
    speedLimitKmh: 70,
    gradePerMille: 35,
    lineId: 'M7',
    atPlatform: false,
    autoBrakeEnabled: false,
  });

  assert.ok(downhill.effectiveDecelMs2 < flat.effectiveDecelMs2, 'downhill should reduce effective deceleration');
  assert.ok(downhill.targetSpeedKmh < flat.targetSpeedKmh, 'downhill should recommend a lower target speed');
  assert.ok(uphill.effectiveDecelMs2 > flat.effectiveDecelMs2, 'uphill should increase effective deceleration');
  assert.ok(uphill.targetSpeedKmh > flat.targetSpeedKmh, 'uphill should allow a slightly higher target speed');
});

test('never forces automatic braking when autoBrakeEnabled is false', () => {
  const res = computeBrakingAssist({
    distToStopM: 18,
    speedKmh: 55,
    speedLimitKmh: 70,
    gradePerMille: -20,
    lineId: 'M7',
    atPlatform: false,
    autoBrakeEnabled: false,
  });

  assert.equal(res.status, 'TOO_LATE');
  assert.equal(res.autoBrakeCommand, 0);
  assert.match(res.label, /Trop tard/i);
});

test('computes smooth optional autoBrakeCommand when autoBrakeEnabled is true', () => {
  const gentle = computeBrakingAssist({
    distToStopM: 100,
    speedKmh: 50,
    speedLimitKmh: 70,
    gradePerMille: 0,
    lineId: 'T9',
    atPlatform: false,
    autoBrakeEnabled: true,
  });
  const hard = computeBrakingAssist({
    distToStopM: 25,
    speedKmh: 45,
    speedLimitKmh: 70,
    gradePerMille: 0,
    lineId: 'T9',
    atPlatform: false,
    autoBrakeEnabled: true,
  });

  assert.ok(gentle.autoBrakeCommand > 0 && gentle.autoBrakeCommand <= 0.95);
  assert.ok(hard.autoBrakeCommand > gentle.autoBrakeCommand);
});

test('reports clear French status labels across approach phases', () => {
  const far = computeBrakingAssist({
    distToStopM: 420,
    speedKmh: 60,
    speedLimitKmh: 70,
    gradePerMille: 0,
    lineId: 'M7',
    atPlatform: false,
    autoBrakeEnabled: false,
  });
  assert.equal(far.active, false);
  assert.equal(far.status, 'FAR');

  const gentleBrake = computeBrakingAssist({
    distToStopM: 80,
    speedKmh: 46,
    speedLimitKmh: 70,
    gradePerMille: 0,
    lineId: 'M7',
    atPlatform: false,
    autoBrakeEnabled: false,
  });
  assert.equal(gentleBrake.status, 'BRAKE_GENTLE');
  assert.match(gentleBrake.label, /Freine vers \d+ km\/h/);

  const closeOnPace = computeBrakingAssist({
    distToStopM: 12,
    speedKmh: 15,
    speedLimitKmh: 50,
    gradePerMille: 0,
    lineId: 'T14',
    atPlatform: false,
    autoBrakeEnabled: false,
  });
  assert.equal(closeOnPace.active, true);
  assert.match(closeOnPace.label, /Arrêt dans 12 m|Maintiens|Freine|Trop/);

  const overshot = computeBrakingAssist({
    distToStopM: -4.5,
    speedKmh: 8,
    speedLimitKmh: 50,
    gradePerMille: 0,
    lineId: 'T9',
    atPlatform: false,
    autoBrakeEnabled: false,
  });
  assert.equal(overshot.status, 'OVERSHOT');
  assert.match(overshot.label, /Dépassé/);

  const docked = computeBrakingAssist({
    distToStopM: 0.4,
    speedKmh: 0,
    speedLimitKmh: 50,
    gradePerMille: 0,
    lineId: 'M7',
    atPlatform: true,
    platformErrorM: -0.4,
    autoBrakeEnabled: false,
  });
  assert.equal(docked.status, 'STOPPED_OK');
  assert.match(docked.label, /Arrêt parfait/i);
});
