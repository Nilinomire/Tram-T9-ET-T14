import type { CabEnd } from './types';

/** Realistic Alstom Citadis 405 / Dualis cab dimensions (meters) */
export const CAB_DEPTH_M = 2.50;
export const CAB_INTERIOR_HALF_W = 1.24; // 2.48 m interior width
export const CAB_DOOR_HALF_W = 0.34; // 0.68 m single sliding door opening
export const CAB_DOOR_SLIDE_MAX_M = 0.64; // slides rightward into pocket behind right wing
export const CAB_DOOR_ANIM_DURATION_S = 0.65; // smooth sliding duration
export const CAB_DOOR_PASSAGE_THRESHOLD = 0.65; // min opening fraction to walk through
export const CAB_WALL_HEIGHT_SOLID_M = 1.22; // solid lower composite bulkhead top (y in saloon local)
export const CAB_WALL_HEIGHT_TOP_M = 2.54; // ceiling height
export const CAB_FLOOR_Y_M = 0.36; // saloon floor level relative to ground
export const CAB_PLAYER_RADIUS_M = 0.17;
export const CAB_MIN_WALK_REL_S = 0.55;

/** Shared cab furniture layout offsets (meters from cab nose / bulkhead) */
export const CAB_DESK_OFFSET_FROM_NOSE_M = 0.56;
export const CAB_DESK_HALF_DEPTH_M = 0.28;
export const CAB_DESK_HALF_WIDTH_M = 1.12;
export const CAB_SEAT_OFFSET_FROM_BULKHEAD_M = 1.04;
export const CAB_SEAT_HALF_DEPTH_M = 0.26;
export const CAB_SEAT_HALF_WIDTH_M = 0.28;

export interface CabLocalBox {
  x0: number;
  x1: number;
  s0: number;
  s1: number;
  kind: 'DESK' | 'SEAT';
}

/** Returns exact local collision boxes for the driver desk (pupitre) and chair (chaise) in a cab */
export function getCabFurnitureBoxes(tramLen: number, cab: CabEnd): CabLocalBox[] {
  const sNose = cab === 'A' ? tramLen : 0;
  const sBulk = getCabBulkheadRelS(tramLen, cab);
  const dirSign = cab === 'A' ? 1 : -1;

  const sDeskCenter = sNose - dirSign * CAB_DESK_OFFSET_FROM_NOSE_M;
  const sSeatCenter = sBulk + dirSign * CAB_SEAT_OFFSET_FROM_BULKHEAD_M;

  return [
    {
      x0: -CAB_DESK_HALF_WIDTH_M,
      x1: CAB_DESK_HALF_WIDTH_M,
      s0: Math.min(sDeskCenter - CAB_DESK_HALF_DEPTH_M, sNose),
      s1: Math.max(sDeskCenter + CAB_DESK_HALF_DEPTH_M, sNose),
      kind: 'DESK',
    },
    {
      x0: -CAB_SEAT_HALF_WIDTH_M,
      x1: CAB_SEAT_HALF_WIDTH_M,
      s0: sSeatCenter - CAB_SEAT_HALF_DEPTH_M,
      s1: sSeatCenter + CAB_SEAT_HALF_DEPTH_M,
      kind: 'SEAT',
    },
  ];
}

/** Smoothly ease 0..1 linear progress for realistic sliding door motion */
export function easeCabDoorSlide(progress: number): number {
  const t = Math.max(0, Math.min(1, progress));
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

/** Advance door opening value toward open (1) or closed (0) over dt seconds */
export function stepCabDoorOpening(current: number, isOpen: boolean, dt: number): number {
  if (!Number.isFinite(dt) || dt <= 0) return Math.max(0, Math.min(1, current));
  const rate = 1 / CAB_DOOR_ANIM_DURATION_S;
  const target = isOpen ? 1 : 0;
  if (Math.abs(current - target) <= rate * dt) return target;
  return current < target ? Math.min(1, current + rate * dt) : Math.max(0, current - rate * dt);
}

/** Bulkhead longitudinal coordinate in tram-local space [0 = Cab B nose .. tramLen = Cab A nose] */
export function getCabBulkheadRelS(tramLen: number, cab: CabEnd): number {
  return cab === 'B' ? CAB_DEPTH_M : tramLen - CAB_DEPTH_M;
}

export function isInsideCabZone(relS: number, tramLen: number, cab: CabEnd): boolean {
  if (cab === 'B') return relS <= CAB_DEPTH_M + 0.05;
  return relS >= tramLen - CAB_DEPTH_M - 0.05;
}

/**
 * Push player out of the driver desk (pupitre) and driver chair (chaise) inside Cab A & Cab B.
 */
export function resolveCabFurnitureCollision(
  relS: number,
  relX: number,
  tramLen: number,
  playerRadius = CAB_PLAYER_RADIUS_M
): { relS: number; relX: number; hitKind: 'DESK' | 'SEAT' | null } {
  let outS = relS;
  let outX = relX;
  let hitKind: 'DESK' | 'SEAT' | null = null;

  const cabs: CabEnd[] = ['B', 'A'];
  for (const cab of cabs) {
    if (!isInsideCabZone(outS, tramLen, cab)) continue;
    const boxes = getCabFurnitureBoxes(tramLen, cab);
    for (const box of boxes) {
      const minX = box.x0 - playerRadius;
      const maxX = box.x1 + playerRadius;
      const minS = box.s0 - playerRadius;
      const maxS = box.s1 + playerRadius;
      if (outX > minX && outX < maxX && outS > minS && outS < maxS) {
        const penLeft = outX - minX;
        const penRight = maxX - outX;
        const penBack = outS - minS;
        const penFront = maxS - outS;
        const minPen = Math.min(penLeft, penRight, penBack, penFront);
        if (minPen === penLeft) outX = minX;
        else if (minPen === penRight) outX = maxX;
        else if (minPen === penBack) outS = minS;
        else outS = maxS;
        hitKind = box.kind;
      }
    }
  }

  outX = Math.max(-(CAB_INTERIOR_HALF_W - 0.14), Math.min(CAB_INTERIOR_HALF_W - 0.14, outX));
  outS = Math.max(CAB_MIN_WALK_REL_S, Math.min(tramLen - CAB_MIN_WALK_REL_S, outS));
  return { relS: outS, relX: outX, hitKind };
}

/**
 * Resolve player movement across Cab B (relS = CAB_DEPTH_M) and Cab A (relS = tramLen - CAB_DEPTH_M)
 * bulkheads. Side wings are always solid. The center doorway blocks passage until opening >= threshold.
 */
export function resolveBulkheadCollision(
  prevRelS: number,
  nextRelS: number,
  nextRelX: number,
  tramLen: number,
  cabADoorOpening: number,
  cabBDoorOpening: number,
  playerRadius = CAB_PLAYER_RADIUS_M
): { relS: number; relX: number; blockedByClosedDoor: CabEnd | null } {
  let relS = Math.max(CAB_MIN_WALK_REL_S, Math.min(tramLen - CAB_MIN_WALK_REL_S, nextRelS));
  let relX = Math.max(-(CAB_INTERIOR_HALF_W - 0.14), Math.min(CAB_INTERIOR_HALF_W - 0.14, nextRelX));
  let blockedByClosedDoor: CabEnd | null = null;

  const checkBulkhead = (cab: CabEnd, doorOpening: number) => {
    const bS = getCabBulkheadRelS(tramLen, cab);
    const doorOpenEnough = doorOpening >= CAB_DOOR_PASSAGE_THRESHOLD;
    // Narrow doorway allowance slightly for player shoulder radius
    const inDoorway = Math.abs(relX) < CAB_DOOR_HALF_W - playerRadius * 0.65;
    if (doorOpenEnough && inDoorway) {
      return;
    }

    const halfThick = 0.07 + playerRadius;
    const crossedFromLow = prevRelS <= bS - halfThick && relS > bS - halfThick;
    const crossedFromHigh = prevRelS >= bS + halfThick && relS < bS + halfThick;
    const insideSlab = Math.abs(relS - bS) < halfThick;

    if (crossedFromLow) {
      relS = bS - halfThick;
      if (!doorOpenEnough && Math.abs(relX) <= CAB_DOOR_HALF_W + 0.12) {
        blockedByClosedDoor = cab;
      }
    } else if (crossedFromHigh) {
      relS = bS + halfThick;
      if (!doorOpenEnough && Math.abs(relX) <= CAB_DOOR_HALF_W + 0.12) {
        blockedByClosedDoor = cab;
      }
    } else if (insideSlab) {
      relS = prevRelS <= bS ? bS - halfThick : bS + halfThick;
      if (!doorOpenEnough && Math.abs(relX) <= CAB_DOOR_HALF_W + 0.12) {
        blockedByClosedDoor = cab;
      }
    }
  };

  checkBulkhead('B', cabBDoorOpening);
  checkBulkhead('A', cabADoorOpening);

  return { relS, relX, blockedByClosedDoor };
}

/** Check if player standing inside the tram is within reach of either cab sliding door */
export function findNearbyCabBulkheadDoor(
  relS: number,
  relX: number,
  tramLen: number
): { cab: CabEnd; distM: number } | null {
  const distA = Math.hypot(relS - getCabBulkheadRelS(tramLen, 'A'), relX);
  const distB = Math.hypot(relS - getCabBulkheadRelS(tramLen, 'B'), relX);
  const nearA = Math.abs(relS - getCabBulkheadRelS(tramLen, 'A')) <= 1.38 && Math.abs(relX) <= 0.85;
  const nearB = Math.abs(relS - getCabBulkheadRelS(tramLen, 'B')) <= 1.38 && Math.abs(relX) <= 0.85;

  if (nearA && (!nearB || distA <= distB)) {
    return { cab: 'A', distM: Math.round(distA * 10) / 10 };
  }
  if (nearB) {
    return { cab: 'B', distM: Math.round(distB * 10) / 10 };
  }
  return null;
}

/** Realistic spawn offset inside the active cab (behind driver chair, clear of desk and door) */
export function getCabStandSpawnRelS(tramLen: number, activeCab: CabEnd): number {
  return activeCab === 'A'
    ? tramLen - CAB_DEPTH_M + 0.44
    : CAB_DEPTH_M - 0.44;
}
