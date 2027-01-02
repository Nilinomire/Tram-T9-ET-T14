/**
 * Configuration et règles pures pour la circulation routière (carrefours traversants,
 * giratoires et voies parallèles) afin d'assurer un trafic dense, durable et patient aux feux.
 */

export const CROSSING_TRAFFIC_CONFIG = {
  maxVehiclesRegular: 16,
  maxVehiclesRoundabout: 22,
  spawnCooldownRegularBaseSec: 0.7,
  spawnCooldownRegularJitterSec: 0.9,
  spawnCooldownRoundaboutBaseSec: 0.65,
  spawnCooldownRoundaboutJitterSec: 0.85,
  spawnLateralM: 76,
  despawnLateralM: 92,
  spawnClearanceM: 8.6,
  queueGapM: 6.0,
  stopDetectSpanM: 62,
  stopDetectLevelCrossingM: 72,
  cruiseSedanMs: 10.6,
  cruiseBusMs: 8.6,
  initialSeedCarsRegular: 4,
  initialSeedCarsRoundabout: 5,
  fastTimeScaleCutoff: 24,
} as const;

export const PARALLEL_TRAFFIC_CONFIG = {
  densityCalm: 56,
  densityNormal: 96,
  densityIntense: 140,
  stopAheadMinM: 4,
  stopAheadMaxM: 60,
  roundaboutStopExtraM: 54,
  leadStopGapM: 9.0,
  leadSlowGapM: 20.5,
  cruiseSedanMs: 10.2,
  cruiseVanMs: 9.3,
  cruiseBusMs: 8.2,
  workerSyncRangeM: 460,
} as const;

export function getParallelTrafficDensity(realismLevel: string | undefined): number {
  if (realismLevel === 'CALM') return PARALLEL_TRAFFIC_CONFIG.densityCalm;
  if (realismLevel === 'INTENSE') return PARALLEL_TRAFFIC_CONFIG.densityIntense;
  return PARALLEL_TRAFFIC_CONFIG.densityNormal;
}

export function shouldCrossingCarWaitAtRed(params: {
  roadIsGreen: boolean;
  roadIsAmber: boolean;
  distToStopLineM: number;
  speedMs: number;
  isLevelCrossing: boolean;
  honkedAt?: boolean;
}): boolean {
  const { roadIsGreen, roadIsAmber, distToStopLineM, speedMs, isLevelCrossing, honkedAt } = params;
  if (roadIsGreen) return false;
  const detectSpan = isLevelCrossing
    ? CROSSING_TRAFFIC_CONFIG.stopDetectLevelCrossingM
    : CROSSING_TRAFFIC_CONFIG.stopDetectSpanM;
  if (distToStopLineM <= -0.3 || distToStopLineM >= detectSpan) return false;
  if (roadIsAmber && distToStopLineM < 4.5 && speedMs > 8 && !honkedAt) return false;
  return true;
}

export function shouldParallelCarWaitAtIntersection(params: {
  ixKind: string;
  ixPhase: string;
  forwardDistM: number;
  isRoundabout: boolean;
  roundaboutRadiusM?: number;
}): boolean {
  const { ixKind, ixPhase, forwardDistM, isRoundabout, roundaboutRadiusM } = params;
  if (ixKind !== 'INTERSECTION' || ixPhase === 'ROAD_GREEN') return false;
  if (isRoundabout) {
    const rbR = roundaboutRadiusM ?? 38;
    return (
      forwardDistM > rbR + 2 &&
      forwardDistM < rbR + PARALLEL_TRAFFIC_CONFIG.roundaboutStopExtraM
    );
  }
  return (
    forwardDistM > PARALLEL_TRAFFIC_CONFIG.stopAheadMinM &&
    forwardDistM < PARALLEL_TRAFFIC_CONFIG.stopAheadMaxM
  );
}
