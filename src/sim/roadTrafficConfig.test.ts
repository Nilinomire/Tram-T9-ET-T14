import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CROSSING_TRAFFIC_CONFIG,
  PARALLEL_TRAFFIC_CONFIG,
  getParallelTrafficDensity,
  shouldCrossingCarWaitAtRed,
  shouldParallelCarWaitAtIntersection,
} from './roadTrafficConfig';

test('road traffic density scales sharply upward across realism modes', () => {
  assert.ok(getParallelTrafficDensity('CALM') >= 50);
  assert.ok(getParallelTrafficDensity('NORMAL') >= 90);
  assert.ok(getParallelTrafficDensity('INTENSE') >= 130);
  assert.ok(CROSSING_TRAFFIC_CONFIG.maxVehiclesRegular >= 16);
  assert.ok(CROSSING_TRAFFIC_CONFIG.maxVehiclesRoundabout >= 22);
  assert.ok(CROSSING_TRAFFIC_CONFIG.despawnLateralM > CROSSING_TRAFFIC_CONFIG.spawnLateralM);
  assert.ok(PARALLEL_TRAFFIC_CONFIG.stopAheadMaxM >= 55);
});

test('crossing vehicles wait patiently at red and amber lights across long queues', () => {
  assert.equal(
    shouldCrossingCarWaitAtRed({
      roadIsGreen: false,
      roadIsAmber: false,
      distToStopLineM: 48,
      speedMs: 8,
      isLevelCrossing: false,
    }),
    true
  );
  assert.equal(
    shouldCrossingCarWaitAtRed({
      roadIsGreen: false,
      roadIsAmber: false,
      distToStopLineM: 1.5,
      speedMs: 0,
      isLevelCrossing: false,
    }),
    true
  );
  assert.equal(
    shouldCrossingCarWaitAtRed({
      roadIsGreen: true,
      roadIsAmber: false,
      distToStopLineM: 10,
      speedMs: 0,
      isLevelCrossing: false,
    }),
    false
  );
  // Amber commit exception only when very close at speed
  assert.equal(
    shouldCrossingCarWaitAtRed({
      roadIsGreen: false,
      roadIsAmber: true,
      distToStopLineM: 3.0,
      speedMs: 10,
      isLevelCrossing: false,
    }),
    false
  );
  assert.equal(
    shouldCrossingCarWaitAtRed({
      roadIsGreen: false,
      roadIsAmber: true,
      distToStopLineM: 18.0,
      speedMs: 10,
      isLevelCrossing: false,
    }),
    true
  );
});

test('parallel boulevard vehicles queue behind non-green intersections and roundabouts', () => {
  assert.equal(
    shouldParallelCarWaitAtIntersection({
      ixKind: 'INTERSECTION',
      ixPhase: 'ALL_RED_CLEARANCE',
      forwardDistM: 42,
      isRoundabout: false,
    }),
    true
  );
  assert.equal(
    shouldParallelCarWaitAtIntersection({
      ixKind: 'INTERSECTION',
      ixPhase: 'ROAD_GREEN',
      forwardDistM: 20,
      isRoundabout: false,
    }),
    false
  );
  assert.equal(
    shouldParallelCarWaitAtIntersection({
      ixKind: 'INTERSECTION',
      ixPhase: 'ROAD_AMBER',
      forwardDistM: 72,
      isRoundabout: true,
      roundaboutRadiusM: 38,
    }),
    true
  );
  assert.equal(
    shouldParallelCarWaitAtIntersection({
      ixKind: 'STATION_ENTRY',
      ixPhase: 'ALL_RED_CLEARANCE',
      forwardDistM: 20,
      isRoundabout: false,
    }),
    false
  );
});
