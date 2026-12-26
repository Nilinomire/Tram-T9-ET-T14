export type T14BranchId = 'CRECY' | 'CHESSY';
export type EsblyTrackNumber = 1 | 2 | 3;

export const ESBLY_TRACK_1_X = -4.8; // MLV–Chessy (alternance arrivée/départ)
export const ESBLY_PLATFORM_1_X = -2.4; // Quai central 1 (entre Voie 1 et Voie 2)
export const ESBLY_TRACK_2_X = 0.0; // Crécy-la-Chapelle (monovoie entourée de 2 quais)
export const ESBLY_PLATFORM_2_X = 2.4; // Quai central 2 (entre Voie 2 et Voie 3)
export const ESBLY_TRACK_3_X = 4.8; // MLV–Chessy (alternance arrivée/départ)
export const ESBLY_PLATFORM_HALF_WIDTH_M = 1.08;
export const ESBLY_HUB_PLATFORM_LEN_M = 56;
export const ESBLY_CRECY_THROAT_M = 130;
export const ESBLY_MLV_THROAT_M = 140;

export const T14_CRECY_BRANCH_LEN_M = 9900;
export const T14_CHESSY_BRANCH_LEN_M = 9000;
export const T14_COUILLY_LOOP_M = 4300;
export const T14_COUILLY_LOOP_HALF_LEN_M = 75;

export const T14_CRECY_STATION_STOPS = [
  { id: 'esbly', name: 'Esbly', distanceM: 0, dwellSec: 28 },
  { id: 'montry-conde', name: 'Montry - Condé', distanceM: 1800, dwellSec: 18 },
  {
    id: 'couilly-saint-germain-quincy',
    name: 'Couilly - Saint-Germain - Quincy',
    distanceM: 4300,
    dwellSec: 24,
  },
  { id: 'villiers-montbarbin', name: 'Villiers - Montbarbin', distanceM: 7000, dwellSec: 18 },
  { id: 'crecy-la-chapelle', name: 'Crécy-la-Chapelle', distanceM: 9900, dwellSec: 32 },
] as const;

export const T14_CHESSY_STATION_STOPS = [
  { id: 'esbly', name: 'Esbly', distanceM: 0, dwellSec: 28 },
  { id: 'lesches-canal-chalifert', name: 'Lesches - Canal de Chalifert', distanceM: 1900, dwellSec: 18 },
  { id: 'coupvray-chateau', name: 'Coupvray - Château', distanceM: 3700, dwellSec: 20 },
  { id: 'chessy-bourg', name: 'Chessy - Bourg', distanceM: 5400, dwellSec: 20 },
  { id: 'val-deurope-serris', name: "Val d'Europe - Serris", distanceM: 7200, dwellSec: 26 },
  { id: 'marne-la-vallee-chessy', name: 'Marne-la-Vallée – Chessy', distanceM: 9000, dwellSec: 34 },
] as const;

export interface EsblyTrackAllocation {
  track: EsblyTrackNumber;
  nextMlvParity: 1 | 3;
  routeKind: 'CRECY_CENTER' | 'MLV_LEFT' | 'MLV_RIGHT';
  trackX: number;
}

export interface T14BranchTramState {
  id: string;
  ramId: string;
  branch: T14BranchId;
  /** Direction along the branch: away from Esbly toward outer terminus, or returning to Esbly. */
  direction: 'TO_TERMINUS' | 'TO_ESBLY';
  /** Distance from Esbly station center in meters (0 = Esbly hub). */
  distanceFromEsblyM: number;
  speedMs: number;
  dwellRemainingSec: number;
  stoppedAtStationId: string | null;
  /** Assigned Esbly track when near/at the hub (1/3 alternating for MLV, 2 for Crécy). */
  esblyTrack: EsblyTrackNumber;
  /** Passing-loop track offset on Crécy branch (-1/0/+1) for Couilly crossing visibility. */
  loopSide: 'MAIN' | 'LOOP';
  destination: string;
  passengers: number;
  isVirtualPlayerBranch?: boolean;
}

export interface EsblyHubSnapshot {
  v1Occupied: boolean;
  v2Occupied: boolean;
  v3Occupied: boolean;
  nextMlvTrack: 1 | 3;
  mlvEntrySwitchTarget: 1 | 3;
  crecySwitchAligned: boolean;
  lastAssignedTrackByBranch: {
    CRECY: 2;
    CHESSY: 1 | 3;
  };
}

export function getEsblyTrackX(track: EsblyTrackNumber): number {
  if (track === 1) return ESBLY_TRACK_1_X;
  if (track === 3) return ESBLY_TRACK_3_X;
  return ESBLY_TRACK_2_X;
}

/**
 * Allocates the Esbly hub platform track:
 * - Crécy single-track branch always uses Voie 2 (surrounded by Quai 1 & Quai 2).
 * - MLV–Chessy double-track branch alternates between Voie 1 and Voie 3 per arrival,
 *   falling back to the free outer track if the preferred one is occupied.
 */
export function allocateEsblyPlatformTrack(
  branch: T14BranchId,
  occupiedTracks: Partial<Record<EsblyTrackNumber, boolean>>,
  preferredMlvTrack: 1 | 3
): EsblyTrackAllocation {
  if (branch === 'CRECY') {
    return {
      track: 2,
      nextMlvParity: preferredMlvTrack,
      routeKind: 'CRECY_CENTER',
      trackX: ESBLY_TRACK_2_X,
    };
  }
  const otherMlv: 1 | 3 = preferredMlvTrack === 1 ? 3 : 1;
  const chosen: 1 | 3 = occupiedTracks[preferredMlvTrack] && !occupiedTracks[otherMlv]
    ? otherMlv
    : preferredMlvTrack;
  return {
    track: chosen,
    nextMlvParity: chosen === 1 ? 3 : 1,
    routeKind: chosen === 1 ? 'MLV_LEFT' : 'MLV_RIGHT',
    trackX: getEsblyTrackX(chosen),
  };
}

/** Computes lateral offset across the Esbly throat turnout fan for a given distance. */
export function computeEsblyThroatX(
  side: 'CRECY' | 'MLV',
  distanceFromEsblyM: number,
  targetTrack: EsblyTrackNumber,
  mlvMainlineSide: 'INBOUND' | 'OUTBOUND' = 'INBOUND'
): number {
  const targetX = getEsblyTrackX(targetTrack);
  const absD = Math.max(0, distanceFromEsblyM);
  if (absD <= 32) return targetX;

  if (side === 'CRECY') {
    if (absD >= ESBLY_CRECY_THROAT_M) return 0;
    const t = (absD - 32) / (ESBLY_CRECY_THROAT_M - 32);
    const s = t * t * (3 - 2 * t);
    return targetX * (1 - s);
  }

  // MLV double track at x = -2.2m (inbound/aller) and +2.2m (outbound/retour)
  const mainX = mlvMainlineSide === 'INBOUND' ? -2.2 : 2.2;
  if (absD >= ESBLY_MLV_THROAT_M) return mainX;
  const t = (absD - 32) / (ESBLY_MLV_THROAT_M - 32);
  const s = t * t * (3 - 2 * t);
  return targetX + (mainX - targetX) * s;
}

export function createInitialT14BranchFleet(): {
  trams: T14BranchTramState[];
  nextMlvTrack: 1 | 3;
} {
  return {
    nextMlvTrack: 3, // First incoming MLV tram already assigned Voie 1, next alternates to Voie 3
    trams: [
      // Branche Crécy-la-Chapelle (monovoie 25 kV avec croisement à Couilly)
      {
        id: 't14-crecy-1',
        ramId: 'U53701',
        branch: 'CRECY',
        direction: 'TO_TERMINUS',
        distanceFromEsblyM: 1200,
        speedMs: 16,
        dwellRemainingSec: 0,
        stoppedAtStationId: null,
        esblyTrack: 2,
        loopSide: 'MAIN',
        destination: 'Crécy-la-Chapelle',
        passengers: 38,
      },
      {
        id: 't14-crecy-2',
        ramId: 'U53704',
        branch: 'CRECY',
        direction: 'TO_ESBLY',
        distanceFromEsblyM: 6100,
        speedMs: 15,
        dwellRemainingSec: 0,
        stoppedAtStationId: null,
        esblyTrack: 2,
        loopSide: 'MAIN',
        destination: 'Esbly',
        passengers: 44,
      },
      // Branche Marne-la-Vallée – Chessy (double voie 750 V)
      {
        id: 't14-mlv-1',
        ramId: 'U53711',
        branch: 'CHESSY',
        direction: 'TO_TERMINUS',
        distanceFromEsblyM: 0,
        speedMs: 0,
        dwellRemainingSec: 18,
        stoppedAtStationId: 'esbly',
        esblyTrack: 1,
        loopSide: 'MAIN',
        destination: 'Marne-la-Vallée – Chessy',
        passengers: 62,
      },
      {
        id: 't14-mlv-2',
        ramId: 'U53714',
        branch: 'CHESSY',
        direction: 'TO_ESBLY',
        distanceFromEsblyM: 2800,
        speedMs: 15,
        dwellRemainingSec: 0,
        stoppedAtStationId: null,
        esblyTrack: 3,
        loopSide: 'MAIN',
        destination: 'Esbly',
        passengers: 71,
      },
      {
        id: 't14-mlv-3',
        ramId: 'U53719',
        branch: 'CHESSY',
        direction: 'TO_TERMINUS',
        distanceFromEsblyM: 6300,
        speedMs: 13.5,
        dwellRemainingSec: 0,
        stoppedAtStationId: null,
        esblyTrack: 1,
        loopSide: 'MAIN',
        destination: 'Marne-la-Vallée – Chessy',
        passengers: 89,
      },
    ],
  };
}

export function stepT14BranchFleet(
  trams: T14BranchTramState[],
  nextMlvTrack: 1 | 3,
  dt: number
): { trams: T14BranchTramState[]; hub: EsblyHubSnapshot } {
  const safeDt = Math.max(0, Math.min(2.0, dt));
  let mlvParity: 1 | 3 = nextMlvTrack;
  const occupied: Partial<Record<EsblyTrackNumber, boolean>> = {};

  for (const tr of trams) {
    if (tr.distanceFromEsblyM <= 65) {
      occupied[tr.esblyTrack] = true;
    }
  }

  for (const tr of trams) {
    const stops = tr.branch === 'CRECY' ? T14_CRECY_STATION_STOPS : T14_CHESSY_STATION_STOPS;
    const maxLen = tr.branch === 'CRECY' ? T14_CRECY_BRANCH_LEN_M : T14_CHESSY_BRANCH_LEN_M;
    const cruiseMs = tr.branch === 'CRECY' ? 18.5 : 14.5;

    if (tr.dwellRemainingSec > 0) {
      tr.dwellRemainingSec = Math.max(0, tr.dwellRemainingSec - safeDt);
      tr.speedMs = 0;
      if (tr.dwellRemainingSec <= 0) {
        tr.stoppedAtStationId = null;
        if (tr.distanceFromEsblyM <= 5) {
          tr.direction = 'TO_TERMINUS';
          tr.destination = tr.branch === 'CRECY' ? 'Crécy-la-Chapelle' : 'Marne-la-Vallée – Chessy';
          occupied[tr.esblyTrack] = true;
        } else if (tr.distanceFromEsblyM >= maxLen - 5) {
          tr.direction = 'TO_ESBLY';
          tr.destination = 'Esbly';
        }
      }
      continue;
    }

    // Hold inside Couilly passing loop on CRECY single-track branch if an opposing tram is inside the same block
    let holdForCrossing = false;
    if (tr.branch === 'CRECY') {
      const nearCouilly = Math.abs(tr.distanceFromEsblyM - T14_COUILLY_LOOP_M) <= T14_COUILLY_LOOP_HALF_LEN_M;
      for (const other of trams) {
        if (other.id === tr.id || other.branch !== 'CRECY' || other.direction === tr.direction) continue;
        const oppAhead =
          (tr.direction === 'TO_TERMINUS' && other.distanceFromEsblyM > tr.distanceFromEsblyM && other.distanceFromEsblyM < tr.distanceFromEsblyM + 1900) ||
          (tr.direction === 'TO_ESBLY' && other.distanceFromEsblyM < tr.distanceFromEsblyM && other.distanceFromEsblyM > tr.distanceFromEsblyM - 1900);
        if (nearCouilly && oppAhead) {
          tr.loopSide = 'LOOP';
          if (Math.abs(other.distanceFromEsblyM - tr.distanceFromEsblyM) > 120) {
            holdForCrossing = true;
          }
        } else if (!nearCouilly) {
          tr.loopSide = 'MAIN';
        }
      }
    } else {
      tr.loopSide = 'MAIN';
    }

    // Headway check for same-branch same-direction trams
    let blockedByAhead = false;
    for (const other of trams) {
      if (other.id === tr.id || other.branch !== tr.branch || other.direction !== tr.direction) continue;
      const gap =
        tr.direction === 'TO_TERMINUS'
          ? other.distanceFromEsblyM - tr.distanceFromEsblyM
          : tr.distanceFromEsblyM - other.distanceFromEsblyM;
      if (gap > 0 && gap < 420) {
        blockedByAhead = true;
        break;
      }
    }

    const dirSign = tr.direction === 'TO_TERMINUS' ? 1 : -1;
    const prevD = tr.distanceFromEsblyM;
    const targetSpeed = holdForCrossing || blockedByAhead ? 0 : cruiseMs;
    const accel = targetSpeed > tr.speedMs ? 1.15 : 1.5;
    if (tr.speedMs < targetSpeed) tr.speedMs = Math.min(targetSpeed, tr.speedMs + accel * safeDt);
    else tr.speedMs = Math.max(targetSpeed, tr.speedMs - accel * safeDt);

    const nextD = Math.max(0, Math.min(maxLen, prevD + dirSign * tr.speedMs * safeDt));
    tr.distanceFromEsblyM = nextD;

    // Assign alternating Esbly platform track on approach to Esbly
    if (tr.direction === 'TO_ESBLY' && prevD > 260 && nextD <= 260) {
      const alloc = allocateEsblyPlatformTrack(tr.branch, occupied, mlvParity);
      tr.esblyTrack = alloc.track;
      mlvParity = alloc.nextMlvParity;
      occupied[alloc.track] = true;
    }

    // Detect station arrival
    for (const stop of stops) {
      const crossedForward = dirSign > 0 && prevD < stop.distanceM && nextD >= stop.distanceM;
      const crossedBackward = dirSign < 0 && prevD > stop.distanceM && nextD <= stop.distanceM;
      const reachedEnd =
        (dirSign > 0 && stop.distanceM === maxLen && nextD >= maxLen) ||
        (dirSign < 0 && stop.distanceM === 0 && nextD <= 0);
      if (crossedForward || crossedBackward || reachedEnd) {
        tr.distanceFromEsblyM = stop.distanceM;
        tr.speedMs = 0;
        tr.dwellRemainingSec = stop.dwellSec;
        tr.stoppedAtStationId = stop.id;
        tr.passengers = Math.max(12, Math.min(185, tr.passengers + Math.round((Math.sin(stop.distanceM + nextD) * 14))));
        if (stop.id === 'esbly') {
          const alloc = allocateEsblyPlatformTrack(tr.branch, occupied, mlvParity);
          tr.esblyTrack = alloc.track;
          mlvParity = alloc.nextMlvParity;
          occupied[alloc.track] = true;
        }
        break;
      }
    }
  }

  let v1Occupied = false;
  let v2Occupied = false;
  let v3Occupied = false;
  let lastMlvTrack: 1 | 3 = 1;
  for (const tr of trams) {
    if (tr.distanceFromEsblyM <= 65) {
      if (tr.esblyTrack === 1) v1Occupied = true;
      if (tr.esblyTrack === 2) v2Occupied = true;
      if (tr.esblyTrack === 3) v3Occupied = true;
    }
    if (tr.branch === 'CHESSY' && (tr.esblyTrack === 1 || tr.esblyTrack === 3)) {
      lastMlvTrack = tr.esblyTrack;
    }
  }

  return {
    trams,
    hub: {
      v1Occupied,
      v2Occupied,
      v3Occupied,
      nextMlvTrack: mlvParity,
      mlvEntrySwitchTarget: mlvParity,
      crecySwitchAligned: true,
      lastAssignedTrackByBranch: {
        CRECY: 2,
        CHESSY: lastMlvTrack,
      },
    },
  };
}
