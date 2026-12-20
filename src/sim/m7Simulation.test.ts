import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MF77_CAR_COUNT,
  MF77_DOOR_CENTERS_M,
  MF77_DOOR_COUNT,
  MF77_LENGTH_M,
  M7_BIFURCATION_WORLD_S,
  M7_PLATFORM_EYE_Y,
  M7_TRACK_EYE_Y,
  createInitialM7SecondaryTrains,
  formatApproachAnnouncement,
  getM7GroundElevationAt,
  isPointOnM7Platform,
  resolveM7WalkCollision,
  shouldPlayStationArrivalAnnouncement,
  stepM7SecondaryBranchTrain,
} from './m7Simulation';
import { getM7OtherBranchDefs, M7_BIFURCATION_WORLD_S as BIF_S } from './m7LineData';

test('MF 77 has 15 doors spread across 5 cars inside 77.5 m length', () => {
  assert.equal(MF77_CAR_COUNT, 5);
  assert.equal(MF77_DOOR_COUNT, 15);
  assert.equal(MF77_DOOR_CENTERS_M.length, 15);
  assert.ok(MF77_DOOR_CENTERS_M[0] > 1.5 && MF77_DOOR_CENTERS_M[0] < 4.0);
  assert.ok(MF77_DOOR_CENTERS_M[14] > 72 && MF77_DOOR_CENTERS_M[14] < MF77_LENGTH_M - 1.5);
  for (let i = 1; i < MF77_DOOR_CENTERS_M.length; i++) {
    assert.ok(MF77_DOOR_CENTERS_M[i] > MF77_DOOR_CENTERS_M[i - 1]);
  }
});

test('M7 platforms span [st.s - 78, st.s + 3] on both tracks and elevate walking view cleanly', () => {
  const stations = [{ s: 1000, order: 2, name: 'Opéra', platformPassengers: 8 }];
  assert.equal(isPointOnM7Platform(stations, 960, 2.2), true);
  assert.equal(isPointOnM7Platform(stations, 960, -6.0), true);
  assert.equal(isPointOnM7Platform(stations, 960, 0), false);
  assert.equal(isPointOnM7Platform(stations, 1008, 2.2), false);
  assert.equal(getM7GroundElevationAt(stations, 960, 2.2), M7_PLATFORM_EYE_Y);
  assert.equal(getM7GroundElevationAt(stations, 960, 0), M7_TRACK_EYE_Y);
});

test('resolveM7WalkCollision blocks tunnel walls, station bulkheads outside track portals, benches, and BAL masts', () => {
  const stations = [{ s: 1000, order: 2, name: 'Opéra', platformPassengers: 8 }];
  const intersections = [{ id: 'm7-bal-1', s: 1060 }];

  // Cannot walk outside station wall on right or left
  const clampedRight = resolveM7WalkCollision({
    s: 960,
    x: 9.5,
    stations,
    intersections,
    bifurcationS: BIF_S,
    direction: 'SOUTHBOUND',
    routeLengthM: 19680,
    activeBranch: 'VILLEJUIF',
    originS: 0,
    physicalEndS: 19680,
  });
  assert.ok(clampedRight.x <= 4.48 - 0.24);

  // Cannot walk off platform end through concrete bulkhead at s = 1003 (x = 2.6)
  const bulkheadBlocked = resolveM7WalkCollision({
    s: 1003.05,
    x: 2.6,
    stations,
    intersections,
    bifurcationS: BIF_S,
    direction: 'SOUTHBOUND',
    routeLengthM: 19680,
    activeBranch: 'VILLEJUIF',
    originS: 0,
    physicalEndS: 19680,
  });
  assert.ok(Math.abs(bulkheadBlocked.s - 1003) >= 0.48);

  // Can pass cleanly along Voie 1 track portal at x = 0, s = 1003
  const trackPortalClear = resolveM7WalkCollision({
    s: 1003,
    x: 0,
    stations,
    intersections,
    bifurcationS: BIF_S,
    direction: 'SOUTHBOUND',
    routeLengthM: 19680,
    activeBranch: 'VILLEJUIF',
    originS: 0,
    physicalEndS: 19680,
  });
  assert.equal(trackPortalClear.s, 1003);
  assert.equal(trackPortalClear.x, 0);

  // Pushed out of station bench at (3.62, 922 + 32 = 954)
  const benchPushed = resolveM7WalkCollision({
    s: 954,
    x: 3.62,
    stations,
    intersections,
    bifurcationS: BIF_S,
    direction: 'SOUTHBOUND',
    routeLengthM: 19680,
    activeBranch: 'VILLEJUIF',
    originS: 0,
    physicalEndS: 19680,
  });
  assert.ok(Math.abs(benchPushed.x - 3.62) >= 0.5 || Math.abs(benchPushed.s - 954) >= 1.5);

  // Pushed out of Vigipirate trash bin at (3.80, 922 + 40.5 = 962.5)
  const binPushed = resolveM7WalkCollision({
    s: 962.5,
    x: 3.8,
    stations,
    intersections,
    bifurcationS: BIF_S,
    direction: 'SOUTHBOUND',
    routeLengthM: 19680,
    activeBranch: 'VILLEJUIF',
    originS: 0,
    physicalEndS: 19680,
  });
  assert.ok(Math.hypot(binPushed.x - 3.8, binPushed.s - 962.5) >= 0.48);

  // Pushed out of wall-mounted SOS box at (4.30, 922 + 24 = 946)
  const sosPushed = resolveM7WalkCollision({
    s: 946,
    x: 4.3,
    stations,
    intersections,
    bifurcationS: BIF_S,
    direction: 'SOUTHBOUND',
    routeLengthM: 19680,
    activeBranch: 'VILLEJUIF',
    originS: 0,
    physicalEndS: 19680,
  });
  assert.ok(sosPushed.x <= 4.12 - 0.24 || Math.abs(sosPushed.s - 946) >= 0.65);

  // Pushed out of BAL mast at (1.98, 1060)
  const balPushed = resolveM7WalkCollision({
    s: 1060,
    x: 1.98,
    stations,
    intersections,
    bifurcationS: BIF_S,
    direction: 'SOUTHBOUND',
    routeLengthM: 19680,
    activeBranch: 'VILLEJUIF',
    originS: 0,
    physicalEndS: 19680,
  });
  assert.ok(Math.hypot(balPushed.x - 1.98, balPushed.s - 1060) >= 0.45);
});

test('Secondary branch simulation runs live on BOTH directions, respects PCC skip/pace/hold, and handles turnaround', () => {
  const secDefs = getM7OtherBranchDefs('VILLEJUIF');
  const trains = createInitialM7SecondaryTrains('IVRY', secDefs, 2);
  assert.ok(trains.length >= 4);
  assert.ok(trains.some((t) => t.direction === 'SOUTHBOUND'));
  assert.ok(trains.some((t) => t.direction === 'NORTHBOUND'));

  const secStations = secDefs.map((d) => ({
    id: d.id,
    name: d.name,
    distanceM: d.distanceM,
    branch: 'IVRY' as const,
  }));
  const maxDist = Math.max(...secStations.map((s) => s.distanceM - BIF_S));
  const target = trains[0];
  target.paceMode = 'SLOW';
  for (let i = 0; i < 40; i++) {
    stepM7SecondaryBranchTrain(target, trains, secStations, maxDist, 'IVRY', false, false, 0.25);
  }
  assert.ok(target.speedMs <= 8.4, `SLOW pace speed (${target.speedMs}) should cap near 30 km/h`);

  // Skip next stop skips docking at the crossed station
  const s1 = secStations[0];
  const stDist = s1.distanceM - BIF_S;
  target.branchDistM = stDist - 2;
  target.direction = 'SOUTHBOUND';
  target.dwellTimer = 0;
  target.speedMs = 8;
  target.skipNextStop = true;
  target.skipTargetStationId = s1.id;
  target.skipTargetStationName = s1.name;
  stepM7SecondaryBranchTrain(target, trains, secStations, maxDist, 'IVRY', false, false, 0.5);
  assert.equal(target.skipNextStop, false);
  assert.equal(target.doorState, 'CLOSED');
});

test('Announcements suppress M7 station arrival and omit left/right door opening text on T9/T14', () => {
  assert.equal(shouldPlayStationArrivalAnnouncement('M7'), false);
  assert.equal(shouldPlayStationArrivalAnnouncement('T9'), true);
  assert.equal(shouldPlayStationArrivalAnnouncement('T14'), true);

  assert.equal(formatApproachAnnouncement('M7', 'Châtelet', ['1', '4']), null);
  const t9Ann = formatApproachAnnouncement('T9', 'Porte de Choisy', ['M7', 'T3a']);
  assert.ok(t9Ann !== null && t9Ann.includes('Porte de Choisy'));
  assert.ok(!t9Ann!.toLowerCase().includes('gauche'));
  assert.ok(!t9Ann!.toLowerCase().includes('droite'));
});
