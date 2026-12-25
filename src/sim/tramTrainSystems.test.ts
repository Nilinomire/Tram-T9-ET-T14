import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyCruiseControlLimit,
  applyTouristLuggageRiskBoost,
  computeShoulderStopOffsetM,
  evaluatePowerSectionEntry,
  getHornModeForVoltage,
  isSwitchFaultBlockingAhead,
  shouldTriggerKvbOverspeedWarning,
  stepPmrRampSystem,
  stepWindshieldFogLevel,
} from './tramTrainSystems';
import type { ManualSwitchFault, PowerSectionZone } from './types';

test('changeover 25kV <-> 750V trips DJ if wrong voltage or under traction', () => {
  const zone: PowerSectionZone = {
    id: 'chg-esbly',
    kind: 'CHANGEOVER_25KV_750V',
    startS: 1000,
    endS: 1045,
    signS: 960,
    fromVoltage: '25kV',
    toVoltage: '750V',
    label: 'Changement Esbly',
    triggeredThisPass: false,
  };

  // Wrong voltage
  const wrong = evaluatePowerSectionEntry({
    zone,
    throttleCommand: 0,
    currentVoltageMode: '25kV',
    speedKmh: 20,
  });
  assert.equal(wrong.tripped, true);
  assert.equal(wrong.arcTriggered, true);

  // Under traction despite matching voltage
  const traction = evaluatePowerSectionEntry({
    zone,
    throttleCommand: 0.4,
    currentVoltageMode: '750V',
    speedKmh: 20,
  });
  assert.equal(traction.tripped, true);

  // Clean coasting with matching voltage
  const clean = evaluatePowerSectionEntry({
    zone,
    throttleCommand: 0,
    currentVoltageMode: '750V',
    speedKmh: 20,
  });
  assert.equal(clean.tripped, false);
  assert.equal(clean.newVoltageMode, '750V');
});

test('SPT cut trips DJ when crossing under traction and clears when coasting', () => {
  const zone: PowerSectionZone = {
    id: 'spt-1',
    kind: 'SECTIONING_SPT',
    startS: 500,
    endS: 530,
    signS: 470,
    fromVoltage: '25kV',
    toVoltage: '25kV',
    label: 'SPT Couilly',
    triggeredThisPass: false,
  };
  assert.equal(
    evaluatePowerSectionEntry({
      zone,
      throttleCommand: 0.5,
      currentVoltageMode: '25kV',
      speedKmh: 40,
    }).tripped,
    true
  );
  assert.equal(
    evaluatePowerSectionEntry({
      zone,
      throttleCommand: 0,
      currentVoltageMode: '25kV',
      speedKmh: 40,
    }).tripped,
    false
  );
});

test('windshield fog builds in wet/icy weather and clears rapidly with defogger', () => {
  const fogged = stepWindshieldFogLevel({
    currentFog: 0.2,
    dt: 5,
    weather: 'ICE',
    hourDecimal: 6,
    defoggerOn: false,
  });
  assert.ok(fogged > 0.2);

  const cleared = stepWindshieldFogLevel({
    currentFog: fogged,
    dt: 3,
    weather: 'ICE',
    hourDecimal: 6,
    defoggerOn: true,
  });
  assert.ok(cleared < fogged);
});

test('PMR ramp deploys, boards wheelchair passenger, and locks departure until retracted', () => {
  let state = stepPmrRampSystem({
    rampState: 'DEPLOYING',
    rampProgress: 0,
    boardingActive: false,
    boardingProgress: 0,
    pmrWaiting: true,
    door1Open: true,
    dt: 2.0,
  });
  assert.equal(state.rampState, 'DEPLOYED');
  assert.equal(state.boardingActive, true);
  assert.equal(state.antiDepartureLock, true);

  state = stepPmrRampSystem({
    rampState: state.rampState,
    rampProgress: state.rampProgress,
    boardingActive: state.boardingActive,
    boardingProgress: state.boardingProgress,
    pmrWaiting: true,
    door1Open: true,
    dt: 5.0,
  });
  assert.equal(state.boardingJustCompleted, true);
  assert.equal(state.antiDepartureLock, true);

  state = stepPmrRampSystem({
    rampState: 'RETRACTING',
    rampProgress: 1,
    boardingActive: false,
    boardingProgress: 0,
    pmrWaiting: false,
    door1Open: true,
    dt: 2.0,
  });
  assert.equal(state.rampState, 'RETRACTED');
  assert.equal(state.antiDepartureLock, false);
});

test('manual switch fault blocks ahead until fixed', () => {
  const faults: ManualSwitchFault[] = [
    {
      id: 'sw-1',
      name: 'Esbly Nord',
      s: 200,
      lateralX: 1.5,
      stationId: 'esbly',
      targetBranch: 'CRECY',
      state: 'FAULTED',
    },
  ];
  assert.ok(isSwitchFaultBlockingAhead(faults, 190, 18));
  assert.equal(isSwitchFaultBlockingAhead(faults, 150, 18), null);
  faults[0].state = 'NORMAL';
  assert.equal(isSwitchFaultBlockingAhead(faults, 190, 18), null);
});

test('shoulder stop offset, tourist risk boost, VI limiter, horn mode & KVB warning', () => {
  assert.equal(computeShoulderStopOffsetM(100.45, 100), 0.45);
  assert.ok(applyTouristLuggageRiskBoost(0.1, true) > 0.1);
  assert.equal(applyTouristLuggageRiskBoost(0.1, false), 0.1);

  assert.equal(
    applyCruiseControlLimit({ cruiseKmh: 70, currentSpeedKmh: 70, requestedThrottle: 0.8 }),
    0
  );
  assert.ok(
    applyCruiseControlLimit({ cruiseKmh: 70, currentSpeedKmh: 75, requestedThrottle: 0.5 }) < 0
  );
  assert.equal(getHornModeForVoltage('25kV'), 'BI_TONE_SNCF');
  assert.equal(getHornModeForVoltage('750V'), 'TRAM_GONG');
  assert.equal(
    shouldTriggerKvbOverspeedWarning({ voltageMode: '25kV', speedKmh: 76, limitKmh: 70 }),
    true
  );
  assert.equal(
    shouldTriggerKvbOverspeedWarning({ voltageMode: '750V', speedKmh: 76, limitKmh: 70 }),
    false
  );
});
