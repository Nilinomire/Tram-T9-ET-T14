/**
 * Rôle : Fonctions pures partagées pour le décompte de départ sur les écrans PIS de salle et la prédiction du côté d'ouverture des portes à l'approche d'un aiguillage diagonal orange.
 * Lit : Aucune dépendance runtime vers le moteur.
 * Modifie : Aucun état (fonctions pures).
 * Ne doit pas : Importer audioEngine, React, le DOM ou muter des entités de simulation.
 */
import type { DoorSide, TerminusSwitchSignal } from './types';

export const IMMINENT_DEPARTURE_THRESHOLD_SEC = 30;

export interface SaloonDepartureLabelInput {
  isAtDeparturePlatform: boolean;
  returnDepartureSimSec?: number | null;
  departureCountdownSec?: number | null;
  simTimeSec: number;
}

/**
 * Retourne le libellé de départ pour l'écran d'information voyageurs en salle
 * uniquement lorsque la rame est à un terminus (provisoire ou non) sur le quai départ.
 */
export function formatSaloonPisDepartureLabel(
  input: SaloonDepartureLabelInput
): string | null {
  if (!input.isAtDeparturePlatform) return null;

  let remainingSec: number | null = null;
  if (
    typeof input.returnDepartureSimSec === 'number' &&
    Number.isFinite(input.returnDepartureSimSec)
  ) {
    remainingSec = Math.max(0, input.returnDepartureSimSec - input.simTimeSec);
  } else if (
    typeof input.departureCountdownSec === 'number' &&
    Number.isFinite(input.departureCountdownSec)
  ) {
    remainingSec = Math.max(0, input.departureCountdownSec);
  }

  if (remainingSec === null) return null;
  if (remainingSec <= IMMINENT_DEPARTURE_THRESHOLD_SEC) {
    return 'Départ imminent';
  }
  const minutes = Math.max(1, Math.ceil(remainingSec / 60));
  return `Départ dans ${minutes} min`;
}

export interface OrangeSwitchCheckInput {
  activeCab: 'A' | 'B';
  tramS: number;
  tramOnDepartureTrack: boolean;
  stationS: number;
  switchSignal: TerminusSwitchSignal | null | undefined;
}

/**
 * Indique si un aiguillage diagonal orange (\) situé en amont de la station cible
 * va dévier la rame vers la voie de départ avant l'arrêt à quai.
 */
export function isApproachingOrangeSwitchForStation(
  input: OrangeSwitchCheckInput
): boolean {
  const sw = input.switchSignal;
  if (!sw || sw.aspect !== 'ORANGE_DIAGONAL') return false;
  if (input.tramOnDepartureTrack) return false;

  if (input.activeCab === 'A') {
    const matchesStation = Math.abs(sw.switchEndS - input.stationS) <= 65;
    const aheadOfTram = input.tramS <= sw.switchEndS + 6 && sw.s - input.tramS <= 320;
    return matchesStation && aheadOfTram;
  }

  const matchesStation = Math.abs(sw.switchEndS - (input.stationS + 24)) <= 65;
  const aheadOfTram = input.tramS >= sw.switchEndS - 6 && input.tramS - sw.s <= 320;
  return matchesStation && aheadOfTram;
}

export interface ExpectedPlatformSideInput {
  activeCab: 'A' | 'B';
  currentLateralX: number;
  stationPlatformSide: DoorSide;
  willCrossDiagonalToDeparture: boolean;
}

/**
 * Calcule le côté d'ouverture des portes attendu pour une station en tenant compte
 * d'une déviation imminente sur un aiguillage diagonal orange.
 */
export function resolveExpectedPlatformSide(
  input: ExpectedPlatformSideInput
): DoorSide {
  const currentIsTrack2 = input.currentLateralX <= -1.8;
  const effectiveIsTrack2 = input.willCrossDiagonalToDeparture
    ? !currentIsTrack2
    : currentIsTrack2;

  if (effectiveIsTrack2) {
    return input.activeCab === 'A' ? 'LEFT' : 'RIGHT';
  }
  return input.activeCab === 'A' ? input.stationPlatformSide : 'LEFT';
}
