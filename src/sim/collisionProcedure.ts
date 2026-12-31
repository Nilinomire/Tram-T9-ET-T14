export type PlayerServiceMode =
  | 'COMMERCIAL_FWD'
  | 'COMMERCIAL_REV'
  | 'SANS_VOYAGEURS'
  | 'HORS_SERVICE'
  | 'DEPOT';

export type CollisionSeverity = 'LIGHT' | 'MODERATE' | 'SEVERE';

export type CollisionTargetKind = 'TRAM' | 'CAR' | 'HEAVY_VEHICLE';

export type CollisionImpactAngle = 'FRONT' | 'SIDE';

export interface CollisionDamageDetails {
  windshieldCracked: boolean;
  fairingTorn: boolean;
  bogieDerailed: boolean;
  fairingDented: boolean;
  headlightBroken: boolean;
  obstacleSensorDamaged: boolean;
  skirtScratched: boolean;
}

export interface CollisionProfile {
  severity: CollisionSeverity;
  label: string;
  shortLabel: string;
  damageSummary: string;
  damageDetails: CollisionDamageDetails;
  requires750vCut: boolean;
  requiresAdjacentTrackNeutralization: boolean;
  requiresHighVisVest: boolean;
  doorsLockedUntil750vCut: boolean;
  immobilizedPermanently: boolean;
  requiresOutsideInspection: boolean;
  constatTotalSec: number;
  maxSpeedAfterClearanceKmh: number;
  requiresNextStationDisembark: boolean;
  destinationKind: 'RELIEF_END' | 'SIDING_OR_DEPOT' | 'DEPOT_SMR';
  triggersPartialTrafficInterruption: boolean;
}

export function isNoPassengersServiceMode(mode: PlayerServiceMode | undefined): boolean {
  return mode === 'SANS_VOYAGEURS' || mode === 'HORS_SERVICE' || mode === 'DEPOT';
}

export function getServiceModeDisplayLabel(mode: PlayerServiceMode | undefined): string | null {
  switch (mode) {
    case 'SANS_VOYAGEURS':
      return 'SANS VOYAGEURS';
    case 'HORS_SERVICE':
      return 'HORS SERVICE';
    case 'DEPOT':
      return 'DÉPÔT';
    default:
      return null;
  }
}

export type PlayerSaeivDirectionStatus = 'OK' | 'NO_PASSENGERS' | 'WRONG_DIRECTION';

/**
 * Vérifie si le mode / sens réglé manuellement par le conducteur sur le SAEIV
 * correspond à la cabine active :
 * - NO_PASSENGERS : girouette Sans voyageurs / Hors service / Dépôt (pas d'embarquement, pas d'annonces auto).
 * - WRONG_DIRECTION : sens opposé sélectionné manuellement (SAEIV figé / erroné, pas d'annonces auto,
 *   mais les voyageurs continuent de monter normalement à quai).
 * - OK : service commercial cohérent avec la cabine active.
 */
export function getPlayerSaeivDirectionStatus(input: {
  serviceMode: PlayerServiceMode | undefined;
  activeCab: 'A' | 'B';
  evacuatedEmptyRun?: boolean;
  powered?: boolean;
}): PlayerSaeivDirectionStatus {
  if (input.powered === false || input.evacuatedEmptyRun || isNoPassengersServiceMode(input.serviceMode)) {
    return 'NO_PASSENGERS';
  }
  if (
    (input.serviceMode === 'COMMERCIAL_FWD' && input.activeCab === 'B') ||
    (input.serviceMode === 'COMMERCIAL_REV' && input.activeCab === 'A')
  ) {
    return 'WRONG_DIRECTION';
  }
  return 'OK';
}

export function classifyCollisionSeverity(input: {
  impactKmh: number;
  targetKind: CollisionTargetKind;
  impactAngle: CollisionImpactAngle;
}): CollisionSeverity {
  const speed = Math.max(0, input.impactKmh);
  if (speed >= 30) {
    return 'SEVERE';
  }
  if (input.targetKind === 'HEAVY_VEHICLE' && input.impactAngle === 'SIDE' && speed >= 10) {
    return 'SEVERE';
  }
  if (speed >= 15) {
    return 'MODERATE';
  }
  return 'LIGHT';
}

export function getCollisionProfile(severity: CollisionSeverity): CollisionProfile {
  if (severity === 'SEVERE') {
    return {
      severity: 'SEVERE',
      label: 'COLLISION FORTE',
      shortLabel: 'FORTE',
      damageSummary: 'Pare-brise fissuré · Carénage arraché · Bogie déraillé',
      damageDetails: {
        windshieldCracked: true,
        fairingTorn: true,
        bogieDerailed: true,
        fairingDented: true,
        headlightBroken: true,
        obstacleSensorDamaged: true,
        skirtScratched: true,
      },
      requires750vCut: true,
      requiresAdjacentTrackNeutralization: true,
      requiresHighVisVest: true,
      doorsLockedUntil750vCut: true,
      immobilizedPermanently: true,
      requiresOutsideInspection: true,
      constatTotalSec: 18,
      maxSpeedAfterClearanceKmh: 0,
      requiresNextStationDisembark: false,
      destinationKind: 'RELIEF_END',
      triggersPartialTrafficInterruption: true,
    };
  }
  if (severity === 'MODERATE') {
    return {
      severity: 'MODERATE',
      label: 'COLLISION MOYENNE',
      shortLabel: 'MOYENNE',
      damageSummary: 'Carénage enfoncé · Optique cassée · Capteur obstacle touché',
      damageDetails: {
        windshieldCracked: false,
        fairingTorn: false,
        bogieDerailed: false,
        fairingDented: true,
        headlightBroken: true,
        obstacleSensorDamaged: true,
        skirtScratched: true,
      },
      requires750vCut: false,
      requiresAdjacentTrackNeutralization: false,
      requiresHighVisVest: true,
      doorsLockedUntil750vCut: false,
      immobilizedPermanently: false,
      requiresOutsideInspection: true,
      constatTotalSec: 22,
      maxSpeedAfterClearanceKmh: 20,
      requiresNextStationDisembark: true,
      destinationKind: 'SIDING_OR_DEPOT',
      triggersPartialTrafficInterruption: false,
    };
  }
  return {
    severity: 'LIGHT',
    label: 'COLLISION LÉGÈRE',
    shortLabel: 'LÉGÈRE',
    damageSummary: 'Jupe avant rayée · Aucun organe de sécurité touché',
    damageDetails: {
      windshieldCracked: false,
      fairingTorn: false,
      bogieDerailed: false,
      fairingDented: false,
      headlightBroken: false,
      obstacleSensorDamaged: false,
      skirtScratched: true,
    },
    requires750vCut: false,
    requiresAdjacentTrackNeutralization: false,
    requiresHighVisVest: true,
    doorsLockedUntil750vCut: false,
    immobilizedPermanently: false,
    requiresOutsideInspection: true,
    constatTotalSec: 12,
    maxSpeedAfterClearanceKmh: 50,
    requiresNextStationDisembark: true,
    destinationKind: 'DEPOT_SMR',
    triggersPartialTrafficInterruption: false,
  };
}

/**
 * Determine whether the station-exit R17 signal must stay blocked at HORIZONTAL.
 * Crucially, a non-stopping HLP / HORS SERVICE / DÉPÔT tram passing at ~20 km/h
 * must NOT be blocked by the station exit R17 — blocking only applies if the tram
 * actually stopped at the platform (> 2 s) or has its doors open/unlocked.
 */
export function shouldBlockStationExitR17(input: {
  playerAtExit: boolean;
  playerReadyToDepart: boolean;
  playerDoorsOpenOrUnlocked: boolean;
  playerExitSigArmed: boolean;
  playerNoPax: boolean;
  playerStoppedAtPlatformSec: number;
  aheadAtExitExists: boolean;
  aheadTakesPrecedence: boolean;
  aheadDwelling: boolean;
}): boolean {
  if (input.playerAtExit && !input.aheadTakesPrecedence) {
    const actuallyStoppedAtPlatform = input.playerStoppedAtPlatformSec > 2.0;
    if (input.playerNoPax && !actuallyStoppedAtPlatform && !input.playerDoorsOpenOrUnlocked) {
      return false;
    }
    if (!input.playerReadyToDepart) {
      return actuallyStoppedAtPlatform || input.playerDoorsOpenOrUnlocked || !input.playerNoPax;
    }
    if (input.playerDoorsOpenOrUnlocked && !input.playerExitSigArmed && !input.playerNoPax) {
      return true;
    }
    return false;
  }
  if (input.aheadAtExitExists) {
    return input.aheadDwelling;
  }
  return false;
}

/**
 * Rules when a tram in SANS_VOYAGEURS, HORS_SERVICE or DEPOT traverses a station without stopping.
 */
export function evaluateStationPassThroughRules(input: {
  isNoPax: boolean;
  speedKmh: number;
  lastGongAgoSec: number;
  hasStoppedAtStation: boolean;
}): {
  overspeed: boolean;
  missingGong: boolean;
} {
  if (!input.isNoPax || input.hasStoppedAtStation || input.speedKmh < 1.5) {
    return { overspeed: false, missingGong: false };
  }
  return {
    overspeed: input.speedKmh > 21.5,
    missingGong: input.lastGongAgoSec > 18,
  };
}
