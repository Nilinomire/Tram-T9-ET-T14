import assert from 'node:assert/strict';
import test from 'node:test';
import {
  TRACTION_START_DELAY_SEC,
  buildTunnelZonesForLine,
  classifyTrackSurface,
  computeAnnouncementAcoustics,
  computeCurveSquealProfile,
  computeDriverMicroMotion,
  computePassengerJoltLean,
  computeRollingBedProfile,
  computeTunnelFactor,
  findActiveTunnelZone,
  stepNeedleInertia,
  stepTractionEngagementDelay,
} from './immersionPhysics';

test('curve squeal peaks in tight curves at low speed and softens with rain', () => {
  const dryLow = computeCurveSquealProfile({ curvatureAbs: 0.0042, speedKmh: 12, rainIntensity: 0, s: 2.0 });
  const dryFast = computeCurveSquealProfile({ curvatureAbs: 0.0042, speedKmh: 58, rainIntensity: 0, s: 2.0 });
  const wetLow = computeCurveSquealProfile({ curvatureAbs: 0.0042, speedKmh: 12, rainIntensity: 1, s: 2.0 });
  const straight = computeCurveSquealProfile({ curvatureAbs: 0.0002, speedKmh: 15, rainIntensity: 0, s: 2.0 });

  assert.equal(straight.active, false);
  assert.equal(dryLow.active, true);
  assert.ok(dryLow.flangeGain > dryFast.flangeGain, 'squeal must be stronger at low speed than high speed');
  assert.ok(dryLow.flangeGain > wetLow.flangeGain, 'rain lubricates the rail and lowers squeal');
});

test('track surface classification and rolling bed noise vary clearly by surface', () => {
  assert.equal(classifyTrackSurface({ lineId: 'T9', grassTrack: true, scenery: 'SUBURB' }), 'GAZON');
  assert.equal(classifyTrackSurface({ lineId: 'T9', grassTrack: false, scenery: 'PARIS_HAUSSMANN' }), 'PAVE');
  assert.equal(classifyTrackSurface({ lineId: 'T14', grassTrack: false, scenery: 'FOREST_BRIE' }), 'BALLAST');
  assert.equal(classifyTrackSurface({ lineId: 'T14', grassTrack: false, scenery: 'FOREST_BRIE', inTunnel: true }), 'BETON');

  const gazon = computeRollingBedProfile('GAZON', 40);
  const ballast = computeRollingBedProfile('BALLAST', 40);
  const pave = computeRollingBedProfile('PAVE', 40);
  assert.ok(ballast.gain > gazon.gain);
  assert.notEqual(pave.filterFreqHz, ballast.filterFreqHz);
});

test('tunnel zones detect abrupt transition cleanly on both T14 and T9', () => {
  const t14Zones = buildTunnelZonesForLine('T14', 9900, 'T14-A');
  assert.ok(t14Zones.length >= 2);
  const z = t14Zones[0];
  assert.equal(findActiveTunnelZone(t14Zones, z.startS + 20)?.id, z.id);
  assert.equal(computeTunnelFactor(t14Zones, z.startS + 20), 1);
  assert.equal(computeTunnelFactor(t14Zones, z.startS - 50), 0);
  const mid = computeTunnelFactor(t14Zones, z.startS - 5, 10);
  assert.ok(mid > 0.4 && mid < 0.6);
  // Verify NORTHBOUND mirroring on T9
  const sbT9 = buildTunnelZonesForLine('T9', 15190, 'T14-A', 'SOUTHBOUND');
  const nbT9 = buildTunnelZonesForLine('T9', 15190, 'T14-A', 'NORTHBOUND');
  assert.equal(sbT9.length, nbT9.length);
  assert.equal(nbT9[0].startS, 15190 - sbT9[1].endS);
  assert.equal(nbT9[0].endS, 15190 - sbT9[1].startS);
});

test('announcement acoustics adapt echo by tunnel, platform, empty tram, and full tram', () => {
  const tunnel = computeAnnouncementAcoustics({ inTunnel: true, walkingOutside: false, passengerCount: 20, maxPassengers: 200 });
  const plat = computeAnnouncementAcoustics({ inTunnel: false, walkingOutside: true, passengerCount: 20, maxPassengers: 200 });
  const empty = computeAnnouncementAcoustics({ inTunnel: false, walkingOutside: false, passengerCount: 10, maxPassengers: 200 });
  const full = computeAnnouncementAcoustics({ inTunnel: false, walkingOutside: false, passengerCount: 180, maxPassengers: 200 });

  assert.equal(tunnel.env, 'TUNNEL');
  assert.equal(plat.env, 'OPEN_PLATFORM');
  assert.equal(empty.env, 'EMPTY_TRAM');
  assert.equal(full.env, 'FULL_TRAM');
  assert.ok(tunnel.echoMix > plat.echoMix);
  assert.ok(empty.echoMix > full.echoMix);
});

test('driver micro-motion amplifies under strong traction', () => {
  const idle = computeDriverMicroMotion({ timeSec: 1.1, throttleAbs: 0, speedKmh: 0 });
  const hard = computeDriverMicroMotion({ timeSec: 1.1, throttleAbs: 0.95, speedKmh: 45 });
  assert.ok(Math.abs(hard.leverJitterX) > Math.abs(idle.leverJitterX));
  assert.ok(Math.abs(hard.swayX) > Math.abs(idle.swayX));
});

test('speedometer needle inertia produces slight overshoot before settling', () => {
  let st = { value: 0, velocity: 0 };
  let maxVal = 0;
  for (let i = 0; i < 60; i++) {
    st = stepNeedleInertia(st, 50, 0.016);
    if (st.value > maxVal) maxVal = st.value;
  }
  assert.ok(maxVal > 50.2, `expected slight overshoot above 50, got ${maxVal}`);
  assert.ok(Math.abs(st.value - 50) < 2.0, `expected needle to settle near 50, got ${st.value}`);
});

test('standing passengers lean forward on hard braking and brace', () => {
  const calm = computePassengerJoltLean({ accelMs2: 0, curvatureAbs: 0, speedMs: 0, seed: 3 });
  const brake = computePassengerJoltLean({ accelMs2: -1.4, curvatureAbs: 0, speedMs: 12, seed: 3 });
  const curve = computePassengerJoltLean({ accelMs2: 0, curvatureAbs: 0.004, speedMs: 14, seed: 2 });

  assert.equal(calm.isBracing, false);
  assert.ok(brake.leanS > 0.1);
  assert.equal(brake.isBracing, true);
  assert.ok(Math.abs(curve.leanX) > 0.03);
});

test('traction start delay holds 1.5s only from neutral and never delays braking or mid-traction changes', () => {
  let st = { appliedThrottle: 0, delayRemainingSec: 0, engaging: false, wasInTraction: false };

  // Start traction from neutral -> delayed
  st = stepTractionEngagementDelay(st, 0.6, 0.1);
  assert.equal(st.engaging, true);
  assert.equal(st.appliedThrottle, 0);
  assert.ok(st.delayRemainingSec > 1.3 && st.delayRemainingSec <= TRACTION_START_DELAY_SEC);

  // Finish delay across realistic simulation ticks (safeDt clamps single ticks to 0.1s)
  for (let i = 0; i < 14; i++) {
    st = stepTractionEngagementDelay(st, 0.6, 0.1);
  }
  assert.equal(st.engaging, false);
  assert.equal(st.wasInTraction, true);
  assert.equal(st.appliedThrottle, 0.6);

  // Mid-traction re-acceleration -> IMMEDIATE (no delay!)
  st = stepTractionEngagementDelay(st, 0.95, 0.016);
  assert.equal(st.engaging, false);
  assert.equal(st.appliedThrottle, 0.95);

  // Braking at any time -> IMMEDIATE (no delay!)
  st = stepTractionEngagementDelay(st, -0.7, 0.016);
  assert.equal(st.engaging, false);
  assert.equal(st.appliedThrottle, -0.7);
});
